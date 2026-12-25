/**
 * Settings ▸ Learning on a GitHub hub without learning/policy.json: "Open the hub policy" must not lead to
 * GitHub's 404 page. The file is offered on a new review branch with a pull request — only after the engineer
 * picked the values, never merged by the extension — and the page says what really holds the signals back.
 */
import { test, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { stubFetch, json, type Recorded } from './helpers';
import { LearningService } from '../src/learningService';
import { signalBlocks } from '../src/shared/learningBlocks';
import type { LearningRunView, LearningView } from '../src/shared/types';

const API = 'https://api.github.com/repos/contoso/skills';
const PAGE = 'https://github.com/contoso/skills';

/** The hub on GitHub. policy: its published file; prs: open pull requests; readOnly: the account may not write. */
function gitHub(o: { policy?: string; prs?: unknown[]; readOnly?: boolean } = {}) {
    return stubFetch((r: Recorded) => {
        const u = r.url.replace(API, '');
        if (r.method === 'GET') {
            if (u.startsWith('/contents/integration-skills/learning/policy.json?ref=main')) { return o.policy === undefined ? json({ message: 'Not Found' }, 404) : new Response(o.policy, { status: 200 }); }
            if (u.startsWith('/pulls?state=open&base=main')) { return json(o.prs ?? []); }
            if (u === '/git/ref/heads/main') { return json({ object: { sha: 'abc123' } }); }
            if (u === '/git/commits/abc123') { return json({ tree: { sha: 'tree0' } }); }
            return json({ message: 'Not Found' }, 404);
        }
        if (o.readOnly) { return json({ message: 'Not Found' }, 404); }
        if (u === '/git/blobs') { return json({ sha: 'blob1' }, 201); }
        if (u === '/git/trees') { return json({ sha: 'tree1' }, 201); }
        if (u === '/git/commits') { return json({ sha: 'commit1' }, 201); }
        if (u === '/git/refs') { return json({ ref: r.body.ref }, 201); }
        if (u === '/pulls') { return json({ number: 8, node_id: 'PR_8', html_url: `${PAGE}/pull/8` }, 201); }
        if (u === '/issues/8/labels') { return json([], 200); }
        return json({ message: `unexpected ${r.method} ${u}` }, 500);
    });
}

const created: Array<{ svc: LearningService; storage: string }> = [];
function service(fetchImpl: typeof fetch): LearningService {
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-policy-'));
    const state = new Map<string, unknown>();
    const context = { globalStorageUri: Uri.file(storage), globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } } };
    __test.githubToken = 'session-test';
    for (const [k, v] of Object.entries({ 'hub.kind': 'github', 'hub.repository': 'contoso/skills', 'hub.path': 'integration-skills', 'learning.runAgent': false })) { __test.config.set(k, v); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc = new LearningService(context as any, { onChange: () => undefined, log: () => undefined, reloadSkills: () => undefined, model: async () => { throw new Error('no model'); }, fetchImpl });
    created.push({ svc, storage });
    return svc;
}
afterEach(() => {
    for (const c of created.splice(0)) { c.svc.dispose(); fs.rmSync(c.storage, { recursive: true, force: true }); }
    for (const k of ['hub.kind', 'hub.repository', 'hub.path', 'learning.runAgent']) { __test.config.delete(k); }
    __test.githubToken = undefined;
    __test.openedExternal.length = 0; __test.quickPicks.length = 0; __test.quickPickAnswers.length = 0; __test.messages.length = 0;
});
const writes = (net: { calls: Recorded[] }) => net.calls.filter(c => c.method !== 'GET');

test('no policy file: it is created on a new review branch with a pull request — no 404 page, no merge', async () => {
    const net = gitHub();
    const svc = service(net.fetch);
    __test.quickPickAnswers.push(items => items.find(i => /Only I use this hub/.test(i.label)));
    await svc.openPolicy();

    assert.deepEqual(__test.openedExternal, [`${PAGE}/pull/8`], 'the pull request opens, not the missing file');
    const ref = writes(net).find(c => c.url.endsWith('/git/refs'))!.body.ref;
    assert.match(ref, /^refs\/heads\/learning\/policy-[0-9a-f]{6}$/);
    assert.deepEqual(writes(net).find(c => c.url.endsWith('/git/trees'))!.body.tree.map((t: { path: string }) => t.path), ['integration-skills/learning/policy.json']);
    const file = JSON.parse(Buffer.from(writes(net).find(c => c.url.endsWith('/git/blobs'))!.body.content, 'base64').toString('utf8'));
    assert.equal(file.minDistinctUsers, 1);
    assert.equal(file.minSupport, 2);
    assert.equal(file.minReviewedGolden, 5, 'the other values stay as they were in force');
    assert.ok(file.protectedSkills.includes('governance-*'));
    assert.equal(writes(net).find(c => c.url.endsWith('/pulls'))!.body.base, 'main');
    assert.ok(!net.calls.some(c => /graphql|\/merge$/.test(c.url)), 'never merged by the extension');
});

test('no policy file: the values in force can be written as they are; closing the choice writes nothing', async () => {
    let net = gitHub();
    __test.quickPickAnswers.push(items => items[0]);
    await service(net.fetch).openPolicy();
    const file = JSON.parse(Buffer.from(writes(net).find(c => c.url.endsWith('/git/blobs'))!.body.content, 'base64').toString('utf8'));
    assert.equal(`${file.minSupport}/${file.minDistinctUsers}`, '3/2');

    net = gitHub();
    __test.openedExternal.length = 0;
    __test.quickPickAnswers.push(() => undefined);
    await service(net.fetch).openPolicy();
    assert.deepEqual(writes(net), []);
    assert.deepEqual(__test.openedExternal, []);
});

test('a policy pull request that still waits is opened again instead of a second one', async () => {
    const pr = (ref: string, repo: string, n: number) => ({ html_url: `${PAGE}/pull/${n}`, head: { ref, repo: { full_name: repo } } });
    const net = gitHub({ prs: [pr('feature/x', 'contoso/skills', 1), pr('learning/policy-abcdef', 'someone/fork', 2), pr('learning/policy-abcdef', 'contoso/skills', 3)] });
    await service(net.fetch).openPolicy();
    assert.deepEqual(__test.openedExternal, [`${PAGE}/pull/3`], 'the one of the hub itself, not of a fork');
    assert.equal(__test.quickPicks.length, 0);
    assert.deepEqual(writes(net), []);
});

test('a published policy file opens as before, and its values are not called built-in', async () => {
    const net = gitHub({ policy: '\uFEFF{"minDistinctUsers":1,"minSupport":2}' });
    const svc = service(net.fetch);
    await svc.openPolicy();
    assert.deepEqual(__test.openedExternal, [`${PAGE}/blob/main/integration-skills/learning/policy.json`]);
    assert.equal((await svc.policy())!.minDistinctUsers, 1);
    assert.equal(svc.view().policy!.builtIn, false);

    const without = service(gitHub().fetch);
    await without.policy();
    assert.equal(without.view().policy!.builtIn, true);
});

test('an account that may only read gets the reason, not a bare 404', async () => {
    const net = gitHub({ readOnly: true });
    __test.quickPickAnswers.push(items => items[0]);
    await assert.rejects(service(net.fetch).openPolicy(), /can read contoso\/skills but not write to it \(GitHub answers 404\).*Ask a hub owner for write access/);
    assert.deepEqual(__test.openedExternal, []);
});

test('the page names what the signals wait for: a calibration, more builds, or more users', () => {
    const policy = { approval: 'auto', minSupport: 3, minDistinctUsers: 2, maxAutoRisk: 'medium', protectedSkills: [], runEveryBatches: 3, rollbackOnRegression: true, allowedOperations: [] } as LearningView['policy'];
    const sig = (kind: string, support: number, distinctUsers: number, eligible = false) => ({ key: `${kind}${support}`, kind, title: kind, support, distinctUsers, rate: 1, eligible });
    const run = (clusters: LearningRunView['clusters'], judgeCalibration = 'not calibrated — no calibration result'): LearningRunView =>
        ({ runId: 'r', startedAt: '', endedAt: '', runner: '', model: '', skillsVersion: '', batchesAnalyzed: 6, newBatches: 0, clusters, proposals: [], harness: { judgeCalibration } });
    // One user, judge findings and one-time signals: another number of users would change nothing.
    assert.deepEqual(signalBlocks(run([sig('judge-finding', 4, 1), sig('judge-finding', 1, 1), sig('catalog-drift', 1, 1)]), policy), { calibration: 2, support: 1, users: 0, other: 0 });
    assert.deepEqual(signalBlocks(run([sig('catalog-drift', 3, 1), sig('catalog-drift', 5, 2)]), policy), { calibration: 0, support: 0, users: 1, other: 1 });
    // A calibrated judge's findings are ordinary signals; an older run without the field counts as not calibrated.
    assert.deepEqual(signalBlocks(run([sig('judge-finding', 4, 1)], 'calibrated (judge-1, pass 0.95 / fail 0.92, 2026-12-19)'), policy), { calibration: 0, support: 0, users: 1, other: 0 });
    assert.equal(signalBlocks({ ...run([sig('judge-finding', 4, 1)]), harness: undefined }, policy)!.calibration, 1);
    assert.equal(signalBlocks(run([sig('catalog-drift', 3, 2, true)]), policy), undefined, 'acted on: nothing to explain');
    assert.equal(signalBlocks({ ...run([sig('catalog-drift', 1, 1)]), error: 'x' }, policy), undefined);
});
