/**
 * "Learn from this workflow": one engineer's actual workflow, pasted over the generated one, is learned
 * by the agent (policy checks + eval gate as always) and goes to a review branch — never merged by the
 * run, never published directly. Real `git` against a local bare repository stands in for GitHub.
 */
import { test, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { makeHub, RETRY_FIXED, RETRY_PROPOSAL, batch, decision, httpDefinition } from './learningHelpers';
import { FolderHub } from '../src/learning/hub';
import { GitCliHub } from '../src/learning/gitCliHub';
import { runLearning } from '../src/learning/learner';
import { readCatalogEntry } from '../src/learning/operations';

const tmp: string[] = [];
after(() => { for (const d of tmp) { fs.rmSync(d, { recursive: true, force: true }); } });

/** The pasted workflow changed the HTTP retry policy of a catalog-grounded step: one correction, one user. */
const oneCorrection = () => batch('inst-solo00000000', [decision({ outcome: 'edited', type: 'Http', edits: [{ path: 'inputs.retryPolicy', change: 'changed', value: RETRY_FIXED }], acceptedShape: httpDefinition(RETRY_FIXED) })]);
/** A judge finding in the same batch: the shared loop's business, never learned from one workflow. */
const judgeFinding = () => ({ kind: 'build' as const, at: Date.parse('2026-11-20T10:00:00Z'), steps: 3, edited: 1, ungrounded: 0, todos: 0, issues: [], judges: [{ judge: 'llm' as const, verdict: 'fail' as const, failed: ['IDEM'] }] });

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const version = (dir: string) => fs.readFileSync(path.join(dir, 'VERSION'), 'utf8').trim();

test('directed run on a folder hub: one user is enough to propose, but nothing goes live — the owners decide', async () => {
    const hubDir = makeHub();
    tmp.push(hubDir);
    const before = version(hubDir);
    const prompts: string[] = [];
    const b = oneCorrection();
    (b.events as unknown[]).push(judgeFinding());
    const r = await runLearning({ hub: new FolderHub(hubDir), complete: async p => { prompts.push(p); return RETRY_PROPOSAL; }, model: 'fake', holder: 'inst-solo00000000', directed: { batches: [b] } });
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.directed, true);
    const drift = r.clusters.find(c => c.kind === 'catalog-drift')!;
    assert.equal(drift.eligible, true, 'one user, one correction: eligible in a directed run');
    assert.equal(drift.distinctUsers, 1);
    assert.match(r.clusters.find(c => c.kind === 'judge-finding')!.reason!, /shared observations only/);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /SOURCE: ONE engineer's actual, working workflow/);
    assert.equal(r.proposals[0].status, 'pending-owner');
    assert.match(r.proposals[0].statusReason!, /no review branches/);
    assert.equal(r.branch, undefined);
    assert.equal(version(hubDir), before, 'the shared skills did not change');
    assert.notDeepEqual(readCatalogEntry(hubDir, 'action.http')!.codeView.HTTP_get_nextPageUrl.inputs.retryPolicy, RETRY_FIXED);
    assert.ok(fs.existsSync(path.join(hubDir, 'learning', 'proposals', `${r.proposals[0].proposal}.md`)), 'kept for the owners');
    assert.ok(!fs.existsSync(path.join(hubDir, 'learning', 'state.json')), 'the shared loop state is not touched');
    assert.ok(!fs.existsSync(path.join(hubDir, 'learning', 'lease.json')), 'no lease taken');
});

test('directed run on a Git-login hub: the eval-gated change is pushed to a new learning branch; the published branch is untouched', async () => {
    // The hub repository on "GitHub": the skills repo content committed to main of a bare repository.
    const hubDir = makeHub();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-learnwf-'));
    tmp.push(hubDir, root);
    const remote = path.join(root, 'remotes', 'contoso', 'skills.git');
    fs.mkdirSync(remote, { recursive: true });
    git(remote, 'init', '--bare', '--quiet');
    git(hubDir, 'init', '--quiet', '-b', 'main');
    git(hubDir, 'add', '-A');
    git(hubDir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'skills');
    git(hubDir, 'push', '--quiet', remote, 'main:main');
    const mainBefore = git(remote, 'rev-parse', 'refs/heads/main').toString().trim();
    const base = version(hubDir);

    const hub = new GitCliHub({ repository: 'contoso/skills', branch: 'main', cacheDir: path.join(root, 'cache'), urlBase: `file:///${path.join(root, 'remotes').replace(/\\/g, '/')}` });
    const keep = { ...process.env };
    const cfg = path.join(root, 'gitconfig-empty');
    fs.writeFileSync(cfg, '');
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test Engineer', GIT_AUTHOR_EMAIL: 'engineer@example.com', GIT_COMMITTER_NAME: 'Test Engineer', GIT_COMMITTER_EMAIL: 'engineer@example.com' });
    let r;
    try {
        r = await runLearning({ hub, complete: async () => RETRY_PROPOSAL, model: 'fake', holder: 'inst-solo00000000', directed: { batches: [oneCorrection()] } });
    } finally {
        for (const k of Object.keys(process.env)) { if (!(k in keep)) { delete process.env[k]; } }
        Object.assign(process.env, keep);
    }
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.proposals[0].status, 'applied', JSON.stringify(r.proposals));
    assert.equal(r.release, undefined, 'not released: it waits for review');
    assert.match(r.branch!, /^learning\/\d+\.\d+\.\d+-from-workflow-[0-9a-f]{4}$/);
    assert.match(r.note!, /review branch/);
    assert.equal(git(remote, 'rev-parse', 'refs/heads/main').toString().trim(), mainBefore, 'main is untouched');
    const show = (rel: string) => git(remote, 'show', `refs/heads/${r.branch}:${rel}`).toString();
    assert.notEqual(show('VERSION').trim(), base, 'the branch carries the next version');
    assert.equal(show('VERSION').trim(), r.version);
    const entries = JSON.parse(show('skills/logicapps-catalog/assets/catalog/actions.json'));
    const http = (Array.isArray(entries) ? entries : entries.entries).find((e: { id: string }) => e.id === 'action.http');
    assert.deepEqual(http.codeView.HTTP_get_nextPageUrl.inputs.retryPolicy, RETRY_FIXED);
    assert.match(show('CHANGELOG.md'), /Learned from an engineer's actual workflow/);
    assert.match(show(`learning/proposals/${r.proposals[0].proposal}.md`), /Eval gate/);
    assert.match(git(remote, 'log', '-1', '--format=%B', `refs/heads/${r.branch}`).toString(), /one user never changes the shared skills alone/);
});
