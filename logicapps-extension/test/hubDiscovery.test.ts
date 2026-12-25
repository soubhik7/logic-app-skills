/**
 * Finding the skills hub on GitHub: local hints (settings, the workspace's Git remotes, a hub checkout on disk),
 * the hub check on GitHub, and the Configure flow — hubs found automatically, else GitHub account ▸ repository.
 * Only VS Code's own GitHub sign-in is used: silent sessions while looking, consent only for the account picked.
 */
import { test, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { stubFetch, json, writeTarGz } from './helpers';
import { fake } from './fakeCreds';
import { GitHubDiscovery, gitCloneOf, localHubHints, localHubPaths, parseGitConfigRemotes, parseGitHubRemote, rankRepos } from '../src/learning/hubDiscovery';
import { SsoRequiredError } from '../src/learning/hub';
import { LearningService } from '../src/learningService';

const enc = (s: string) => new TextEncoder().encode(s);
const tmp = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const write = (file: string, content = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };

// ── Local hints ─────────────────────────────────────────────────────────────

test('GitHub remotes are recognised in every URL form; other hosts, look-alikes and bad names are not', () => {
    for (const u of ['https://github.com/contoso/skills.git', 'https://github.com/contoso/skills', 'https://someone@github.com/contoso/skills.git/',
        'git@github.com:contoso/skills.git', 'ssh://git@github.com/contoso/skills.git', 'ssh://git@github.com:22/contoso/skills', 'HTTPS://GitHub.com/contoso/skills']) {
        assert.equal(parseGitHubRemote(u), 'contoso/skills', u);
    }
    for (const u of ['https://github.com.evil.example/contoso/skills', 'https://evil.example/github.com/contoso/skills', 'https://gitlab.com/contoso/skills',
        'https://github.com/contoso', 'https://github.com/contoso/skills/tree/main', 'https://github.com/-bad/skills', 'https://github.com/contoso/..', 'file:///github.com/contoso/skills', '']) {
        assert.equal(parseGitHubRemote(u), undefined, u);
    }
});

test('remotes are read from .git/config (origin first), walking up from a sub-folder and through a worktree .git file', () => {
    const config = '[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@github.com:central/integration-skills.git\n[remote "origin"]\n\turl = https://github.com/me/integration-skills.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n';
    assert.deepEqual(parseGitConfigRemotes(config).map(r => r.name), ['upstream', 'origin']);

    const clone = tmp('lab-clone-');
    write(path.join(clone, '.git', 'config'), config);
    write(path.join(clone, 'src', 'deep', 'file.txt'));
    const c = gitCloneOf(path.join(clone, 'src', 'deep'));
    assert.equal(c?.top, clone);
    assert.deepEqual(c?.repositories, ['me/integration-skills', 'central/integration-skills']);

    // A worktree: .git is a file naming its git dir, whose commondir holds the shared config.
    const wt = tmp('lab-wt-');
    write(path.join(clone, '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
    write(path.join(wt, '.git'), `gitdir: ${path.join(clone, '.git', 'worktrees', 'wt')}\n`);
    assert.deepEqual(gitCloneOf(wt)?.repositories, ['me/integration-skills', 'central/integration-skills']);

    // An oversized config is not read.
    const big = tmp('lab-big-');
    write(path.join(big, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/a/b\n${'#'.repeat(300 * 1024)}\n`);
    assert.deepEqual(gitCloneOf(big)?.repositories, []);
    for (const d of [clone, wt, big]) { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a hub checkout on disk is found at the root, in a sub-folder or as the opened folder; the settings come first', () => {
    const clone = tmp('lab-local-');
    write(path.join(clone, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/contoso/logic-app-skills.git\n');
    write(path.join(clone, 'integration-skills', 'skills-manifest.json'), '{}');
    write(path.join(clone, 'integration-skills', 'skills', 'logicapps-catalog', 'SKILL.md'), '# catalog');
    write(path.join(clone, '.github', 'skills', 'b', 'SKILL.md'), '# no manifest: not a hub');
    write(path.join(clone, 'node_modules', 'x', 'skills-manifest.json'), '{}');
    assert.deepEqual(localHubPaths(clone), ['integration-skills']);
    assert.deepEqual(localHubPaths(clone, path.join(clone, 'integration-skills')), ['integration-skills']);

    const hints = localHubHints({ settings: { repository: 'central/skills', branch: 'release', path: 'hub' }, folders: [path.join(clone, 'integration-skills')] });
    assert.deepEqual(hints.map(h => [h.repository, h.path, h.source, !!h.localCheckout]), [
        ['central/skills', 'hub', 'settings', false],
        ['contoso/logic-app-skills', 'integration-skills', 'workspace', true],
    ]);
    // A malformed repository or folder in the settings is ignored, never used in a URL.
    assert.deepEqual(localHubHints({ settings: { repository: '../../etc' }, folders: [] }), []);
    assert.deepEqual(localHubHints({ settings: { repository: 'a/b', path: '../x' }, folders: [] }), []);
    fs.rmSync(clone, { recursive: true, force: true });
});

// ── A fake GitHub: who may read what ────────────────────────────────────────

interface FakeRepo { full: string; files: string[]; readers: string[]; private?: boolean; branch?: string; pushedAt?: string; description?: string }

function fakeGitHub(repos: FakeRepo[], tokens: Record<string, string>, opts: { ssoHiddenFor?: string[]; samlFor?: string[] } = {}) {
    const net = stubFetch(r => {
        const u = new URL(r.url);
        assert.equal(u.origin, 'https://api.github.com', `a request left api.github.com: ${r.url}`);
        const who = Object.entries(tokens).find(([, t]) => r.headers.authorization === `Bearer ${t}`)?.[0];
        if (!who) { return json({ message: 'Bad credentials' }, 401); }
        if (opts.samlFor?.includes(who)) {
            const link = `https://github.com/orgs/contoso/sso?authorization_request=${fake.ssoRequest}`;
            return new Response(JSON.stringify({ message: `Resource protected by organization SAML enforcement. visit ${link}` }), { status: 403, headers: { 'content-type': 'application/json', 'x-github-sso': `required; url=${link}` } });
        }
        const visible = repos.filter(x => x.readers.includes(who));
        const api = (x: FakeRepo) => ({ full_name: x.full, private: !!x.private, default_branch: x.branch ?? 'main', pushed_at: x.pushedAt ?? '2026-01-01T00:00:00Z', description: x.description ?? null, archived: false });
        if (u.pathname === '/user/repos') {
            const page = Number(u.searchParams.get('page') ?? 1);
            const headers: Record<string, string> = { 'content-type': 'application/json' };
            if (opts.ssoHiddenFor?.includes(who)) { headers['x-github-sso'] = 'partial-results; organizations=123'; }
            return new Response(JSON.stringify(visible.slice((page - 1) * 100, page * 100).map(api)), { status: 200, headers });
        }
        const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(u.pathname);
        const repo = m && visible.find(x => x.full.toLowerCase() === `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`.toLowerCase());
        if (!m || !repo) { return json({ message: 'Not Found' }, 404); }
        const rest = m[3] ?? '';
        if (!rest) { return json(api(repo)); }
        if (rest === '/contents' || rest.startsWith('/contents/')) {
            if ((u.searchParams.get('ref') ?? repo.branch ?? 'main') !== (repo.branch ?? 'main')) { return json({ message: 'No commit found for the ref' }, 404); }
            const p = decodeURIComponent(rest.slice('/contents'.length).replace(/^\//, ''));
            if (repo.files.includes(p)) { return new Response(p.endsWith('skills-manifest.json') ? '{"treeHash":"t1","files":{}}' : 'x', { status: 200 }); }
            const prefix = p ? `${p}/` : '';
            const kids = new Map<string, string>();
            for (const f of repo.files.filter(f => f.startsWith(prefix))) {
                const [head, ...tail] = f.slice(prefix.length).split('/');
                kids.set(head, tail.length ? 'dir' : 'file');
            }
            return kids.size ? json([...kids].map(([name, type]) => ({ name, type, path: `${prefix}${name}` }))) : json({ message: 'Not Found' }, 404);
        }
        if (rest === `/git/ref/heads/${repo.branch ?? 'main'}`) { return json({ object: { sha: 'abc' } }); }
        if (rest === '/tarball/abc') {
            const top = `${repo.full.replace('/', '-')}-abc`;
            return new Response(writeTarGz(repo.files.map(f => ({ path: `${top}/${f}`, data: enc(f.endsWith('VERSION') ? '4.2.0\n' : f.endsWith('index.json') ? '{"skills":[],"entries":[]}' : 'x') }))), { status: 200 });
        }
        return json({ message: `unexpected ${r.method} ${u.pathname}` }, 500);
    });
    return net;
}

/** A published hub's files, at `sub` ('' = the repository root). */
const hubFiles = (sub: string) => ['skills-manifest.json', 'VERSION', 'skills/logicapps-catalog/assets/index.json', 'skills/logicapps-catalog/SKILL.md'].map(f => (sub ? `${sub}/${f}` : f));

// ── GitHub checks ───────────────────────────────────────────────────────────

test('findHub finds the hub at the root, in a folder named like one, or where the settings say; a skills/ folder alone is not a hub', async () => {
    const net = fakeGitHub([
        { full: 'contoso/skills', files: hubFiles(''), readers: ['me'] },
        { full: 'contoso/logic-app-skills', files: [...hubFiles('integration-skills'), 'README.md', 'logicapps-extension/package.json'], readers: ['me'], branch: 'develop' },
        { full: 'contoso/deep', files: [...hubFiles('platform/hub'), 'README.md'], readers: ['me'] },
        { full: 'contoso/app', files: ['.github/skills/x/SKILL.md', 'skills/y/SKILL.md', 'src/index.ts'], readers: ['me'] },
    ], { me: 'session-me' });
    const d = new GitHubDiscovery({ token: 'session-me', fetchImpl: net.fetch });
    const root = await d.findHub('contoso/skills');
    assert.ok(root.found);
    assert.deepEqual(root.location, { repository: 'contoso/skills', branch: 'main', path: '' });
    const sub = await d.findHub('contoso/logic-app-skills');
    assert.ok(sub.found);
    assert.deepEqual(sub.location, { repository: 'contoso/logic-app-skills', branch: 'develop', path: 'integration-skills' });
    // The settings say "main" (the default) but the repository's branch is develop: develop is used.
    const other = await d.findHub('contoso/logic-app-skills', { branch: 'main' });
    assert.ok(other.found && other.location.branch === 'develop' && other.location.path === 'integration-skills');
    const deep = await d.findHub('contoso/deep', { path: 'platform/hub' });
    assert.ok(deep.found && deep.location.path === 'platform/hub');
    assert.deepEqual(await d.findHub('contoso/app').then(r => r.found ? 'found' : r.reason), 'not-a-hub');
    assert.equal(await d.findHub('contoso/secret').then(r => r.found ? 'found' : r.reason), 'no-access');
    assert.ok(net.calls.every(c => c.headers.authorization === 'Bearer session-me' && c.method === 'GET'), 'read-only calls with this account only');
});

test('a SAML-protected organization gives the SSO error; a redirect off api.github.com is refused; bad names never reach GitHub', async () => {
    const saml = fakeGitHub([{ full: 'contoso/skills', files: hubFiles(''), readers: ['me'] }], { me: 'session-me' }, { samlFor: ['me'] });
    await assert.rejects(new GitHubDiscovery({ token: 'session-me', fetchImpl: saml.fetch }).findHub('contoso/skills'), (e: unknown) => e instanceof SsoRequiredError && e.org === 'contoso');

    const moved = (async () => { const r = json({ full_name: 'contoso/skills' }); Object.defineProperty(r, 'url', { value: 'https://evil.example/repos/contoso/skills' }); return r; }) as unknown as typeof fetch;
    await assert.rejects(new GitHubDiscovery({ token: 't', fetchImpl: moved }).repo('contoso/skills'), /unexpected address/);

    const none = stubFetch(() => json({}, 500));
    await assert.rejects(new GitHubDiscovery({ token: 't', fetchImpl: none.fetch }).findHub('../../user'), /Not a GitHub repository/);
    assert.equal(none.calls.length, 0);
});

test('listRepos pages through the account\'s repositories, drops malformed names and reports SSO-hidden organizations', async () => {
    const many: FakeRepo[] = Array.from({ length: 105 }, (_, i) => ({ full: `me/repo-${String(i).padStart(3, '0')}`, files: [], readers: ['me'], pushedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z` }));
    const net = fakeGitHub([...many, { full: 'me/skills-hub', files: hubFiles(''), readers: ['me'], pushedAt: '2020-01-01T00:00:00Z' }], { me: 'session-me' }, { ssoHiddenFor: ['me'] });
    const d = new GitHubDiscovery({ token: 'session-me', fetchImpl: net.fetch });
    const all = await d.listRepos(500);
    assert.equal(all.repos.length, 106);
    assert.equal(all.more, false);
    assert.equal(all.ssoHidden, true);
    assert.equal(net.calls.filter(c => c.url.includes('/user/repos')).length, 2);
    // Named like a hub first, however old.
    assert.equal(rankRepos(all.repos)[0].fullName, 'me/skills-hub');
    const capped = await d.listRepos(100);
    assert.equal(capped.repos.length, 100);
    assert.equal(capped.more, true);
});

// ── The Configure flow ──────────────────────────────────────────────────────

const created: Array<{ svc: LearningService; dirs: string[] }> = [];
afterEach(() => {
    for (const c of created.splice(0)) { c.svc.dispose(); for (const d of c.dirs) { fs.rmSync(d, { recursive: true, force: true }); } }
    for (const k of ['hub.kind', 'hub.folder', 'hub.repository', 'hub.branch', 'hub.path', 'hub.account', 'learning.runAgent']) { __test.config.delete(k); }
    __test.githubAccounts = undefined;
    __test.signInAccount = undefined;
    __test.ungranted.clear();
    __test.consentAsked.length = 0;
    __test.quickPicks.length = 0;
    __test.quickPickAnswers.length = 0;
    __test.inputBoxValue = undefined;
    __test.workspaceRoot = '';
    __test.trusted = true;
    __test.messages.length = 0;
});

function service(fetchImpl: typeof fetch, dirs: string[] = []) {
    const storage = tmp('lab-find-');
    const state = new Map<string, unknown>();
    const context = { globalStorageUri: Uri.file(storage), globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } } };
    __test.config.set('learning.runAgent', false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc = new LearningService(context as any, { onChange: () => undefined, log: () => undefined, reloadSkills: () => undefined, model: async () => { throw new Error('no model'); }, fetchImpl });
    created.push({ svc, dirs: [storage, ...dirs] });
    return svc;
}

/** A workspace that is a clone of contoso/logic-app-skills with the hub checked out in integration-skills/. */
function workspaceClone(repo = 'contoso/logic-app-skills'): string {
    const ws = tmp('lab-ws-');
    write(path.join(ws, '.git', 'config'), `[remote "origin"]\n\turl = git@github.com:${repo}.git\n`);
    for (const f of hubFiles('integration-skills')) { write(path.join(ws, ...f.split('/')), 'x'); }
    return ws;
}

const pickLabel = (re: RegExp) => (items: Array<{ label: string; kind?: number }>) => items.find(i => i.kind !== -1 && re.test(i.label));
const ORG = { label: 'octo_contoso', token: 'session-org' };
const PERSONAL = { label: 'octo-personal', token: 'session-personal' };

test('the broken folder hub: the card shows the hub found in the workspace\'s GitHub clone, and "Use it" connects it with an account that can open it', async () => {
    const ws = workspaceClone();
    __test.workspaceRoot = ws;
    __test.config.set('hub.kind', 'folder');
    __test.config.set('hub.folder', '/nowhere/test');
    __test.githubAccounts = [PERSONAL, ORG];
    const net = fakeGitHub([{ full: 'contoso/logic-app-skills', files: [...hubFiles('integration-skills'), 'README.md'], readers: [ORG.label] }], { [ORG.label]: ORG.token, [PERSONAL.label]: PERSONAL.token });
    const svc = service(net.fetch, [ws]);
    await svc.syncNow(true);
    let v = svc.view();
    assert.match(v.hub.error ?? '', /not a skills hub/);
    assert.deepEqual(v.hub.detected, { repository: 'contoso/logic-app-skills', path: 'integration-skills', source: 'workspace' });

    await svc.useDetectedHub();
    assert.equal(__test.quickPicks.length, 0, 'found and applied without a menu');
    assert.deepEqual(['hub.kind', 'hub.repository', 'hub.branch', 'hub.path', 'hub.account'].map(k => __test.config.get(k)), ['github', 'contoso/logic-app-skills', 'main', 'integration-skills', ORG.label]);
    assert.deepEqual(__test.consentAsked, [], 'only sessions VS Code already granted were used');
    v = svc.view();
    assert.equal(v.hub.error, undefined, String(v.hub.error));
    assert.equal(v.skills?.version, '4.2.0');
    assert.equal(v.hub.detected, undefined);
});

test('an untrusted workspace never suggests its own repository: nothing found, so the account list comes first', async () => {
    // A repository name the account scan would not probe: only the workspace hint could point at it.
    const ws = workspaceClone('contoso/payments-app');
    __test.workspaceRoot = ws;
    __test.trusted = false;
    __test.githubAccounts = [ORG];
    const net = fakeGitHub([{ full: 'contoso/payments-app', files: hubFiles('integration-skills'), readers: [ORG.label] }], { [ORG.label]: ORG.token });
    const svc = service(net.fetch, [ws]);
    assert.equal(svc.view().hub.detected, undefined);
    await svc.setupHub();   // the account list is dismissed
    assert.equal(__test.quickPicks.length, 1);
    assert.match(__test.quickPicks[0].options.title, /GitHub account/);
    assert.match(__test.quickPicks[0].options.placeHolder, /No skills hub was found automatically/);
    assert.ok(!net.calls.some(c => c.url.includes('/repos/contoso/payments-app')), 'the workspace remote was not probed');
    assert.equal(__test.config.get('hub.kind'), undefined);
});

test('nothing found: GitHub account ▸ that account\'s repositories (hub-like names first); a repository without a hub keeps the list open', async () => {
    __test.githubAccounts = [PERSONAL, ORG];
    __test.ungranted.add(ORG.label);   // signed in to VS Code (e.g. for Copilot) but never used by this extension
    const net = fakeGitHub([
        { full: 'contoso/payments', files: ['src/a.ts'], readers: [ORG.label], pushedAt: '2026-12-01T00:00:00Z' },
        { full: 'contoso/integration-skills', files: hubFiles(''), readers: [ORG.label], private: true, pushedAt: '2025-01-01T00:00:00Z' },
        { full: 'octo-personal/dotfiles', files: ['x'], readers: [PERSONAL.label] },
    ], { [ORG.label]: ORG.token, [PERSONAL.label]: PERSONAL.token });
    const svc = service(net.fetch);
    __test.quickPickAnswers.push(
        pickLabel(new RegExp(ORG.label)),                 // account
        pickLabel(/contoso\/payments/),                   // not a hub → warning, list again
        pickLabel(/contoso\/integration-skills/),         // the hub
    );
    await svc.setupHub();
    assert.deepEqual(__test.consentAsked, [ORG.label], 'consent asked once, for the account picked');
    const [accounts, repos, again] = __test.quickPicks;
    assert.deepEqual(accounts.items.filter((i: { kind?: number }) => i.kind !== -1).map((i: { label: string }) => i.label).slice(0, 3), [`$(github) ${PERSONAL.label}`, `$(github) ${ORG.label}`, '$(add) Sign in with another GitHub account…']);
    const labels = repos.items.map((i: { label: string }) => i.label);
    assert.ok(labels.indexOf('$(lock) contoso/integration-skills') < labels.indexOf('$(repo) contoso/payments'), 'hub-like names first');
    assert.ok(!labels.some((l: string) => l.includes('dotfiles')), 'only the picked account\'s repositories');
    assert.ok(again, 'the repository list came back after a repository without a hub');
    assert.ok(__test.messages.some(m => /contoso\/payments has no skills hub/.test(m)));
    // The hub is the repository root: an empty hub.path (clearing any folder saved before).
    assert.deepEqual(['hub.kind', 'hub.repository', 'hub.path', 'hub.account'].map(k => __test.config.get(k)), ['github', 'contoso/integration-skills', '', ORG.label]);
    assert.ok(net.calls.filter(c => c.url.includes('/repos/contoso/')).every(c => c.headers.authorization === `Bearer ${ORG.token}`), 'the picked account\'s sign-in checked its repositories');
});

test('hubs in an account\'s repositories are found silently and offered, with the account choice still available', async () => {
    __test.githubAccounts = [ORG];
    const net = fakeGitHub([{ full: 'contoso/skills-hub', files: hubFiles(''), readers: [ORG.label] }], { [ORG.label]: ORG.token });
    const svc = service(net.fetch);
    __test.quickPickAnswers.push(items => items.find((i: { label: string }) => /contoso\/skills-hub/.test(i.label)));
    await svc.setupHub();
    const menu = __test.quickPicks[0];
    assert.equal(menu.options.title, 'Skills hub');
    assert.ok(menu.items.some((i: { label: string }) => /Choose a GitHub account and repository/.test(i.label)));
    assert.ok(menu.items.some((i: { detail?: string }) => i.detail === 'In the repositories of this GitHub account'));
    assert.equal(__test.config.get('hub.repository'), 'contoso/skills-hub');
    assert.equal(__test.config.get('hub.kind'), 'github');
});

test('"Enter owner/repo…" checks the name before anything is sent, and "Another GitHub account…" goes back to the accounts', async () => {
    __test.githubAccounts = [PERSONAL, ORG];
    // Not named like a hub, so only typing its name finds it.
    const net = fakeGitHub([{ full: 'contoso/payments-flows', files: hubFiles('integration-skills'), readers: [ORG.label] }], { [ORG.label]: ORG.token, [PERSONAL.label]: PERSONAL.token });
    const svc = service(net.fetch);
    let typed = 0;
    __test.quickPickAnswers.push(
        pickLabel(new RegExp(PERSONAL.label)),
        pickLabel(/Another GitHub account/),
        pickLabel(new RegExp(ORG.label)),
        items => { typed++; __test.inputBoxValue = '../../user'; return pickLabel(/Enter owner\/repo/)(items); },
        items => { typed++; __test.inputBoxValue = 'contoso/payments-flows'; return pickLabel(/Enter owner\/repo/)(items); },
    );
    await svc.setupHub();
    assert.equal(typed, 2);
    assert.ok(!net.calls.some(c => c.url.includes('..') || c.url.includes('/user/../')), 'the malformed name never reached GitHub');
    assert.deepEqual(['hub.repository', 'hub.path', 'hub.account'].map(k => __test.config.get(k)), ['contoso/payments-flows', 'integration-skills', ORG.label]);
});
