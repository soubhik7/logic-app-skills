/**
 * The skills folder of this builder was called integration-skills until 2026-12-25. What still uses that name keeps
 * working: the settings of a hub, what was collected on its data branch, a clone used as a folder hub, a workspace, and
 * the comparison with an older commit.
 */
import { afterEach, test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { __test, Uri } from './mocks/vscode';
import { json, stubFetch, writeTarGz } from './helpers';
import { batch, decision } from './learningHelpers';
import { FORMER_SKILLS_REPOS, SKILLS_REPO } from '../src/learning/domain';
import { otherNames } from '../src/learning/hub';
import { main } from '../src/learning/harnessCli';
import { LearningService } from '../src/learningService';
import { workspaceSkillsCandidates } from '../src/skills/skillsLibrary';

const [OLD] = FORMER_SKILLS_REPOS;
const NEW = SKILLS_REPO;
const API = 'https://api.github.com/repos/contoso/builders';

const dirs: string[] = [];
const temp = (prefix: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); dirs.push(d); return d; };
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** The published files of a hub in a folder of its repository. */
const published = (folder: string): Record<string, string> => ({
    [`${folder}/VERSION`]: '4.2.0\n', [`${folder}/skills-manifest.json`]: '{"version":"4.2.0","treeHash":"t42"}',
    [`${folder}/skills/logicapps-catalog/assets/index.json`]: '{"skills":[],"entries":[]}',
});

/** GitHub with a published branch and the data branch, both { path: text }; what is written lands in the data branch. */
function gitHub(main: Record<string, string>, data: Record<string, string> = {}) {
    return stubFetch(r => {
        const u = new URL(r.url);
        const at = decodeURIComponent(u.pathname.slice(new URL(API).pathname.length));
        if (at.startsWith('/git/ref/heads/')) { return json({ object: { sha: at.endsWith('/main') ? 'main1' : 'data1' } }); }
        if (at === '/tarball/main1') { return new Response(writeTarGz(Object.entries(main).map(([p, text]) => ({ path: `contoso-builders-main1/${p}`, data: new TextEncoder().encode(text) })))); }
        if (at === '/git/trees/skills-learning') { return json({ tree: Object.keys(data).map(p => ({ type: 'blob', path: p, sha: `blob:${p}` })) }); }
        if (at.startsWith('/git/blobs/blob:')) { return new Response(data[at.slice('/git/blobs/blob:'.length)]); }
        if (at.startsWith('/contents/')) {
            const p = at.slice('/contents/'.length);
            if (r.method === 'PUT') { data[p] = Buffer.from(r.body.content, 'base64').toString('utf8'); return json({ content: {} }, 201); }
            const text = (u.searchParams.get('ref') === 'main' ? main : data)[p];
            if (text !== undefined) { return r.headers.accept.includes('raw') ? new Response(text) : json({ sha: `blob:${p}`, content: Buffer.from(text).toString('base64') }); }
        }
        return json({ message: 'Not Found' }, 404);
    });
}

const services: LearningService[] = [];
function service(settings: Record<string, unknown>, fetchImpl: typeof fetch) {
    const state = new Map<string, unknown>();
    const context = { globalStorageUri: Uri.file(temp('lab-renamed-')), globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } } };
    __test.githubToken = 'session-test';
    for (const [k, v] of Object.entries({ 'learning.runAgent': false, ...settings })) { __test.config.set(k, v); }
    let reloadedWith: string | undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc: LearningService = new LearningService(context as any, { onChange: () => undefined, log: () => undefined, reloadSkills: () => { reloadedWith = svc.managedSkillsDir(); }, model: async () => { throw new Error('no model'); }, fetchImpl });
    services.push(svc);
    return { svc, reloadedWith: () => reloadedWith };
}
const GITHUB = { 'hub.kind': 'github', 'hub.repository': 'contoso/builders' };

afterEach(() => {
    for (const s of services.splice(0)) { s.dispose(); }
    for (const d of dirs.splice(0)) { fs.rmSync(d, { recursive: true, force: true }); }
    for (const k of ['hub.kind', 'hub.repository', 'hub.path', 'hub.folder', 'learning.runAgent']) { __test.config.delete(k); }
    __test.githubToken = undefined;
    __test.messages.length = 0;
});

test('the other names of the skills folder: only for a folder that has one of them, wherever it is', () => {
    assert.deepEqual([OLD, NEW], ['integration-skills', 'logicapps-skills']);
    assert.deepEqual(otherNames(OLD), [NEW]);
    assert.deepEqual(otherNames(`platform/${NEW}`), [`platform/${OLD}`]);
    for (const f of ['', 'hub', `my-${OLD}`, `${OLD}/skills`]) { assert.deepEqual(otherNames(f), [], f); }
});

test('the folder was renamed in the hub\'s repository: the setting follows, once, and the skills stay the managed ones', async () => {
    for (const [from, to] of [[OLD, NEW], [NEW, OLD]]) {
        const net = gitHub({ ...published(to), 'adf-skills/skills-manifest.json': '{}', 'README.md': '#' });
        const { svc, reloadedWith } = service({ ...GITHUB, 'hub.path': from }, net.fetch);
        await svc.syncNow();
        assert.equal(__test.config.get('hub.path'), to);
        const v = svc.view().hub;
        assert.deepEqual([v.connected, v.error, v.label], [true, undefined, `github.com/contoso/builders/${to} (main)`]);
        assert.ok(reloadedWith()?.endsWith('skills'), 'the builder loaded the skills after the hub was found again');
        assert.equal(__test.messages.filter(m => m.includes(from) && m.includes(to)).length, 1, __test.messages.join('\n'));

        const calls = net.calls.length;
        await svc.syncNow();
        assert.equal(net.calls.slice(calls).filter(c => c.url.includes('/tarball/')).length, 0, 'found: nothing is looked up or downloaded again');
        __test.messages.length = 0;
    }
});

test('a sync that fails for another reason, or a hub that is in neither folder, leaves the setting alone', async () => {
    const there = gitHub({ ...published(OLD), ...published(NEW), [`${OLD}/skills/logicapps-catalog/assets/index.json`]: '' });
    const broken = stubFetch(r => (r.url.includes('/tarball/') ? json({ message: 'try later' }, 502) : there.fetch(r.url, { method: r.method, headers: r.headers })));
    const offline = (async () => { throw new Error('getaddrinfo ENOTFOUND api.github.com'); }) as unknown as typeof fetch;
    for (const [what, fetchImpl] of [['the folder is there', broken.fetch], ['no network', offline], ['no hub at all', gitHub({ 'README.md': '#' }).fetch]] as const) {
        const { svc } = service({ ...GITHUB, 'hub.path': OLD }, fetchImpl);
        await svc.syncNow();
        assert.equal(__test.config.get('hub.path'), OLD, what);
        assert.ok(svc.view().hub.error, what);
        assert.deepEqual(__test.messages, [], what);
    }
});

test('what was collected on the data branch under the old name still counts; new data goes to the folder in use', async () => {
    const before = batch('inst-aaaaaaaaaaaa', [decision({})]);
    const data: Record<string, string> = {
        [`${OLD}/learning/observations/2026-11/before.json`]: JSON.stringify(before),
        [`${OLD}/learning/state.json`]: JSON.stringify({ schemaVersion: 1, processed: ['obs-1'], handled: {} }),
        [`${OLD}/learning/runs/20261120100000-aaaaaa.json`]: JSON.stringify({ runId: 'run-aaaaaa', startedAt: '2026-11-20T10:00:00Z' }),
        'adf-skills/learning/observations/2026-11/other.json': '{}',
    };
    const { svc } = service({ ...GITHUB, 'hub.path': NEW }, gitHub(published(NEW), data).fetch);
    const hub = svc.hub()!;
    assert.deepEqual(await hub.listObservations(), ['learning/observations/2026-11/before.json']);
    assert.deepEqual((await hub.readObservations(await hub.listObservations())).map(b => b.id), [before.id]);
    assert.deepEqual((await hub.readState()).processed, ['obs-1'], 'nothing is learned from twice');
    assert.deepEqual((await hub.listRuns(5)).map(r => r.runId), ['run-aaaaaa']);

    await hub.putObservation(batch('inst-bbbbbbbbbbbb', [decision({})]));
    await hub.writeState({ ...await hub.readState(), processed: ['obs-1', before.id] });
    assert.equal(Object.keys(data).filter(p => p.startsWith(`${NEW}/learning/observations/`)).length, 1);
    assert.equal((await hub.listObservations()).length, 2);
    assert.deepEqual((await hub.readState()).processed, ['obs-1', before.id], 'the folder in use wins');
});

test('a clone used as a folder hub: the setting follows the folder on disk', async () => {
    const clone = temp('lab-clone-');
    for (const [f, text] of Object.entries(published(NEW))) { write(path.join(clone, f), text); }
    fs.mkdirSync(path.join(clone, OLD, 'node_modules'), { recursive: true });   // what git leaves behind
    const { svc } = service({ 'hub.kind': 'folder', 'hub.folder': path.join(clone, OLD) }, stubFetch(() => json({}, 500)).fetch);
    await svc.syncNow();
    assert.equal(path.normalize(String(__test.config.get('hub.folder'))), path.join(clone, NEW));
    assert.equal(svc.view().hub.error, undefined);
});

test('in a workspace the new folder comes first, a clone from before the rename still works', () => {
    const at = workspaceSkillsCandidates('/ws').map(c => path.relative('/ws', c).split(path.sep).join('/'));
    assert.deepEqual(at.slice(0, 3), ['.github/skills', `${NEW}/skills`, `${OLD}/skills`]);
});

test('the gate compares with a commit from before the rename: the move itself is no change of the skills', async () => {
    const repo = temp('lab-renamed-repo-');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    write(path.join(repo, OLD, 'skills', 'demo', 'SKILL.md'), '# demo\n');
    write(path.join(repo, 'README.md'), '#\n');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'before');
    fs.renameSync(path.join(repo, OLD), path.join(repo, NEW));
    const gate = async (...args: string[]) => {
        const lines: string[] = [];
        const log = console.log;
        console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
        try { return { code: await main(['gate', ...args, '--root', path.join(repo, NEW)]), out: lines.join('\n') }; } finally { console.log = log; }
    };
    const now = await gate();
    assert.match(now.out, /against the skills of HEAD: 0 file\(s\) differ/);
    assert.equal(now.code, 0);
    git('add', '-A');
    git('commit', '-q', '-m', 'rename');
    assert.match((await gate('--base-ref', 'HEAD~1')).out, /against the skills of HEAD~1: 0 file\(s\) differ/);
    assert.match((await gate()).out, /against the skills of HEAD: 0 file\(s\) differ/);
});
