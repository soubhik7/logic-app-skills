/**
 * Skills hub read through the user's own Git login (download-only): runs real `git` against a local bare
 * repository standing in for GitHub — no network, no token anywhere.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { GitCliHub } from '../src/learning/gitCliHub';

let root = '';
let base = '';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const put = (dir: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-gitcli-'));
    const remote = path.join(root, 'remotes', 'contoso', 'skills.git');
    fs.mkdirSync(remote, { recursive: true });
    git(remote, 'init', '--bare', '--quiet');
    const work = path.join(root, 'work');
    fs.mkdirSync(work);
    git(work, 'init', '--quiet', '-b', 'main');
    put(work, 'integration-skills/VERSION', '4.2.0\n');
    put(work, 'integration-skills/skills-manifest.json', '{"version":"4.2.0","treeHash":"t42","files":{}}');
    put(work, 'integration-skills/skills/logicapps-catalog/assets/index.json', '{"entries":[]}');
    put(work, 'integration-skills/skills/logicapps-catalog/evals/rubric.md', '# rubric');
    put(work, 'company-inputs/notes.md', 'not part of the skills');
    git(work, 'add', '-A');
    git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'skills');
    git(work, 'push', '--quiet', remote, 'main:main');
    base = `file:///${path.join(root, 'remotes').replace(/\\/g, '/')}`;
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

const hub = (over: Partial<ConstructorParameters<typeof GitCliHub>[0]> = {}) =>
    new GitCliHub({ repository: 'contoso/skills', branch: 'main', path: 'integration-skills', cacheDir: path.join(root, `cache-${Math.random().toString(36).slice(2)}`), urlBase: base, ...over });

test('downloads the published skills folder only, through git, and reads the manifest and policy', async () => {
    const h = hub();
    assert.match(h.label, /contoso\/skills\/integration-skills \(main\) via Git/);
    assert.equal((await h.manifest())?.treeHash, 't42');
    const dest = path.join(root, 'out-light');
    const co = await h.checkout(dest, 'light');
    assert.equal(co.version, '4.2.0');
    assert.match(co.ref, /^[0-9a-f]{40}$/);
    assert.ok(fs.existsSync(path.join(dest, 'skills', 'logicapps-catalog', 'assets', 'index.json')));
    assert.ok(!fs.existsSync(path.join(dest, 'skills', 'logicapps-catalog', 'evals')), 'a light checkout has no evals');
    assert.ok(!fs.existsSync(path.join(dest, 'company-inputs')) && !fs.existsSync(path.join(dest, 'notes.md')), 'nothing outside the skills folder');
    assert.equal((await h.policy()).approval, 'auto');   // no policy file: the defaults
});

test('download-only for the shared loop: no observations, state, lease or proposals are written', async () => {
    const h = hub();
    await assert.rejects(h.putObservation(), /download-only/);
    await assert.rejects(h.writeState(), /download-only/);
    await assert.rejects(h.writeProposal(), /download-only/);
    assert.equal(await h.acquireLease(), false);
    assert.deepEqual(await h.listObservations(), []);
});

/** A commit identity and an empty global config for git (the user's own config — signing, hooks — stays out of the test). */
function withGitIdentity<T>(fn: () => Promise<T>): Promise<T> {
    const keep = { ...process.env };
    const cfg = path.join(root, 'gitconfig-empty');
    fs.writeFileSync(cfg, '');
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test Engineer', GIT_AUTHOR_EMAIL: 'engineer@example.com', GIT_COMMITTER_NAME: 'Test Engineer', GIT_COMMITTER_EMAIL: 'engineer@example.com' });
    return fn().finally(() => { for (const k of Object.keys(process.env)) { if (!(k in keep)) { delete process.env[k]; } } Object.assign(process.env, keep); });
}

test('a learned change is pushed as a new review branch on top of the published commit — never to the published branch', async () => {
    const remote = path.join(root, 'remotes', 'contoso', 'skills.git');
    const h = hub();
    const co = await h.checkout(path.join(root, 'out-pub'), 'full');
    const mainBefore = git(remote, 'rev-parse', 'refs/heads/main').toString().trim();
    const req = {
        files: { 'VERSION': '4.2.1\n', 'skills/logicapps-catalog/assets/catalog/actions.json': '{"entries":[{"id":"action.http"}]}\n', 'skills/logicapps-catalog/evals/rubric.md': null },
        baseVersion: '4.2.0', baseRef: co.ref, version: '4.2.1', title: 'skills 4.2.1: learned change', body: 'Learned from one workflow.', branch: 'learning/4.2.1-from-workflow-ab12', auto: true,
    };
    const res = await withGitIdentity(() => h.publish(req));
    assert.equal(res.merged, false, 'never merged, even when asked to');
    assert.equal(res.branch, 'learning/4.2.1-from-workflow-ab12');
    assert.equal(res.pullRequest, undefined, 'no GitHub page for a local test remote');
    assert.equal(git(remote, 'rev-parse', 'refs/heads/main').toString().trim(), mainBefore, 'the published branch is untouched');
    const show = (rel: string) => git(remote, 'show', `refs/heads/learning/4.2.1-from-workflow-ab12:integration-skills/${rel}`).toString();
    assert.equal(show('VERSION'), '4.2.1\n');
    assert.match(show('skills/logicapps-catalog/assets/catalog/actions.json'), /action\.http/);
    assert.throws(() => show('skills/logicapps-catalog/evals/rubric.md'), 'a deleted file is gone on the branch');
    assert.equal(git(remote, 'show', 'refs/heads/learning/4.2.1-from-workflow-ab12:company-inputs/notes.md').toString(), 'not part of the skills', 'the rest of the repository is kept');
    assert.equal(git(remote, 'rev-parse', 'refs/heads/learning/4.2.1-from-workflow-ab12^').toString().trim(), co.ref, 'built on the published commit');
    assert.match(git(remote, 'log', '-1', '--format=%an <%ae>|%s', 'refs/heads/learning/4.2.1-from-workflow-ab12').toString(), /^Test Engineer <engineer@example\.com>\|skills 4\.2\.1: learned change/);

    // Only learning/… branches, never the published one; no path outside the skills folder.
    await assert.rejects(withGitIdentity(() => h.publish({ ...req, branch: 'main' })), /Not a learning branch/);
    await assert.rejects(withGitIdentity(() => h.publish({ ...req, branch: 'feature/x' })), /Not a learning branch/);
    await assert.rejects(withGitIdentity(() => h.publish({ ...req, branch: 'learning/x2', files: { '../company-inputs/notes.md': 'x' } })), /unsafe file path/);
    await assert.rejects(withGitIdentity(() => h.publish({ ...req, branch: 'learning/x3', files: { 'skills/./a.json': 'x' } })), /unsafe file path/);
    assert.throws(() => git(remote, 'rev-parse', '--verify', 'refs/heads/learning/x2'), 'nothing pushed for a refused change');
});

test('the policy file: missing on the published branch, created on a review branch, found again there', async () => {
    const remote = path.join(root, 'remotes', 'contoso', 'skills.git');
    const h = hub();
    assert.equal(await h.policyFile(), undefined, 'the hub has no policy file');
    assert.equal((await h.policy()).minDistinctUsers, 2, 'the built-in values are in force');
    const res = await withGitIdentity(() => h.publish({ files: { 'learning/policy.json': '{"minDistinctUsers":1}\n' }, version: '', title: 'Learning policy of the skills hub', body: 'x', branch: 'learning/policy-ab12cd', auto: false }));
    assert.equal(res.branch, 'learning/policy-ab12cd');
    assert.equal(git(remote, 'show', 'refs/heads/learning/policy-ab12cd:integration-skills/learning/policy.json').toString(), '{"minDistinctUsers":1}\n');
    assert.equal(git(remote, 'show', 'refs/heads/learning/policy-ab12cd:integration-skills/VERSION').toString(), '4.2.0\n', 'built on what is published');
    assert.equal(await hub().policyFile(), undefined, 'the published branch does not have it before the merge');
    assert.equal(await h.openReview('learning/policy-'), undefined, 'no GitHub page for a local test remote');
    assert.equal(await h.openReview('--upload-pack=x'), undefined, 'only learning/ branches are looked up');
});

test('a missing branch gives a clear message', async () => {
    await assert.rejects(hub({ branch: 'nope' }).manifest(), /Branch nope not found in contoso\/skills/);
});

test('settings that could inject git options or escape the repository are refused', () => {
    for (const bad of [{ repository: 'contoso/../x' }, { repository: '-c/x' }, { repository: 'contoso/-x' }, { branch: '--upload-pack=x' }, { branch: 'a..b' }, { path: '../outside' }, { path: '-x' }, { account: 'bad name' }, { account: 'a@b' }]) {
        assert.throws(() => hub(bad), Error, JSON.stringify(bad));
    }
});
