/**
 * Hand corrections end to end: a step accepted as recommended is corrected afterwards (judges card /
 * inspector editor); judging shares the correction with the hub; together with two other users the
 * learning agent publishes a skills release. A pasted workflow.json is applied and judged.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR } from './helpers';
import { NEXT_VERSION, makeHub, retryDriftBatches, httpDefinition, RETRY_FIXED, RETRY_PROPOSAL } from './learningHelpers';
import { FolderHub } from '../src/learning/hub';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD — Partner sync
## 4 Data flow
1. Receive the message from the Service Bus queue (setting Partner-SourceQueue), peek-lock.
2. GET the next page from the partner API.`;

let root = '';
let hubDir = '';
let storage = '';
let panel: any;
let nextId = 1;

async function api(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = nextId++;
    panel.send({ type: 'api', id, method, params });
    for (let i = 0; i < 4000; i++) {
        const r = panel.posted.find((m: any) => m.type === 'apiResponse' && m.id === id);
        if (r) { if (r.error) { throw new Error(r.error); } return r.result; }
        await new Promise(res => setTimeout(res, 10));
    }
    throw new Error(`no response to ${method}`);
}

async function waitFor(pred: (s: SessionView) => boolean, what: string, seconds = 240): Promise<SessionView> {
    const end = Date.now() + seconds * 1000;
    let s: SessionView | undefined;
    while (Date.now() < end) {
        s = await api('init') as SessionView;
        if (pred(s)) { return s; }
        await new Promise(res => setTimeout(res, 50));
    }
    throw new Error(`timed out waiting for ${what}: ${JSON.stringify(s?.learning).slice(0, 1500)}`);
}

before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-edit-ws-'));
    storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-edit-storage-'));
    hubDir = makeHub({ runEveryBatches: 1, minMinutesBetweenRuns: 0 });
    const hub = new FolderHub(hubDir);
    const [, b, c] = retryDriftBatches();
    for (const x of [b, c]) { x.events = x.events.filter(e => e.kind === 'decision' && e.outcome === 'edited').slice(0, 1); await hub.putObservation(x); }

    __test.workspaceRoot = root;
    __test.config.set('hub.kind', 'folder');
    __test.config.set('hub.folder', hubDir);
    const peek = (() => { const lib = require('../src/skills/skillsLibrary').SkillsLibrary.load(SKILLS_DIR, 'workspace'); return lib.codeViewObject('trigger.serviceBus.queue.peekLock'); })();
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('You are the skills learning agent')) { return JSON.stringify(RETRY_PROPOSAL); }
        if (prompt.includes('You are the PRODUCT judge')) {
            return JSON.stringify({ judge: 'product', integration: 'wf-partner-sync', verdict: 'pass', criteria: [{ id: 'TRIGGER', pass: true, evidence: '/definition/triggers (4 step 1)' }, { id: '2', pass: true, evidence: '/definition/actions/Try/actions/Get_Next_Page (4 step 2)' }] });
        }
        if (prompt.includes('LLM (engineering-quality) judge')) {
            return JSON.stringify({ judge: 'llm', integration: 'wf-partner-sync', verdict: 'fail', criteria: [{ id: 'ERR', pass: true, evidence: '/definition/actions/Catch' }, { id: 'IDEM', pass: false, evidence: 'no duplicate detection (REL-03)' }] });
        }
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Partner paging sync.', profile: 'A', profileReason: 'Service Bus source',
                workflows: [{ name: 'wf-partner-sync', trigger: { title: 'Queue peek-lock', lldRef: '4 step 1', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: '2', title: 'GET next page', lldRef: '4 step 2', container: 'Try', candidates: ['action.http'] }] }],
                openQuestions: [],
            });
        }
        if (prompt.includes('next step IS the trigger')) {
            return JSON.stringify({ recommendations: [{ kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', title: 'Queue trigger', rationale: 'LLD 4 step 1', definition: peek.value, confidence: 'high' }] });
        }
        if (!prompt.includes('"Get_Next_Page"')) {
            return JSON.stringify({ recommendations: [{ kind: 'action', name: 'Get_Next_Page', container: 'Try', catalogId: 'action.http', stepRef: '2', title: 'GET next page', rationale: 'LLD 4 step 2', definition: httpDefinition() }] });
        }
        return JSON.stringify({ done: true, doneReason: 'All LLD steps are built.', recommendations: [] });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const secrets = new Map<string, string>();
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension');
    const ctx: any = {
        globalState: mapStore(),
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '1.0.1' } },
        subscriptions: [],
        extensionPath: ext,
        extensionUri: Uri.file(ext),
        globalStorageUri: Uri.file(storage),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => {
    for (const d of [root, hubDir]) { fs.rmSync(d, { recursive: true, force: true }); }
    try { require('../src/learning/fsutil').rmrf(storage); } catch { /* */ }
});

test('a step corrected after accepting is shared when judged, and the agent learns from it', async () => {
    await waitFor(x => x.skills.source === 'managed', 'managed skills');
    await api('addPasted', { name: 'lld.md', text: LLD });
    await api('analyze');
    await api('startBuilding', { index: 0 });
    await waitFor(x => x.pending?.recommendations[0]?.kind === 'trigger', 'trigger');
    await api('accept', { index: 0 });
    await waitFor(x => x.pending?.recommendations[0]?.name === 'Get_Next_Page', 'http step');
    await api('accept', { index: 0 });
    await waitFor(x => !!x.pending?.done, 'done');

    // The judges card / inspector editor: the user fixes the retry policy afterwards.
    const r = await api('editNode', { name: 'Get_Next_Page', definitionText: JSON.stringify(httpDefinition(RETRY_FIXED), null, 2), note: 'Profile A business retry' });
    assert.equal(r.name, 'Get_Next_Page');
    let s = await api('init') as SessionView;
    assert.equal(s.steps.find(x => x.name === 'Get_Next_Page')!.edited, true);
    assert.equal(s.learning.sharing.pendingEvents, 3, 'trigger accepted, http accepted, http corrected');

    // Judging (without saving) shares the correction and the verdicts.
    s = await api('judge') as SessionView;
    assert.equal(s.learning.judges.length, 2);
    assert.equal(s.judgesStale, false);
    await waitFor(x => x.learning.sharing.uploaded >= 1, 'upload');
    const obsDir = path.join(hubDir, 'learning', 'observations');
    const mine = fs.readdirSync(obsDir).flatMap(m => fs.readdirSync(path.join(obsDir, m)).map(f => fs.readFileSync(path.join(obsDir, m, f), 'utf8'))).filter(t => t.includes(s.learning.installId));
    const events = mine.flatMap(t => JSON.parse(t).events);
    const edit = events.find((e: any) => e.kind === 'decision' && e.outcome === 'edited');
    assert.equal(edit.catalogId, 'action.http');
    assert.deepEqual(edit.edits, [{ path: 'inputs.retryPolicy', change: 'changed', value: RETRY_FIXED }]);
    assert.equal(edit.note, 'Profile A business retry');
    assert.deepEqual(events.find((e: any) => e.kind === 'build').judges.find((j: any) => j.judge === 'llm').failed, ['IDEM']);

    // Judging the same workflow again shares nothing new.
    const shared = (x: SessionView) => x.learning.sharing.uploaded + x.learning.sharing.outbox;
    const settled = await waitFor(x => x.learning.sharing.outbox === 0, 'outbox empty');
    await api('judge');
    await new Promise(res => setTimeout(res, 300));
    assert.equal(shared(await api('init') as SessionView), shared(settled));

    // Three users agree → the agent publishes the next patch version and the next recommendation uses it.
    const s3 = await waitFor(x => x.skills.version === NEXT_VERSION && !x.learning.agent.running, 'learned release');
    assert.ok(s3.learning.proposals.some(p => p.status === 'applied' && p.operations.some(o => o.startsWith('catalog.setField action.http'))));
    const lib = require('../src/skills/skillsLibrary').SkillsLibrary.load(s3.skills.root, 'managed');
    assert.deepEqual(lib.codeViewObject('action.http').value.inputs.retryPolicy, RETRY_FIXED);
});

test('a pasted workflow.json is applied, then judged; the verdicts go stale on the next edit', async () => {
    const s0 = await api('init') as SessionView;
    const doc = JSON.parse(JSON.stringify(s0.workflowJson));
    const tryActs = doc.definition.actions.Try.actions;
    tryActs.Get_Partner_Page = tryActs.Get_Next_Page;
    delete tryActs.Get_Next_Page;
    const r = await api('replaceWorkflow', { text: JSON.stringify(doc), judge: true });
    assert.deepEqual([r.changed, r.removed, r.added, r.judging], [1, 0, 0, true]);
    const s = await waitFor(x => !x.learning.judging && x.learning.judges.length === 2, 'judges after paste', 60);
    assert.equal(s.judgesStale, false);
    assert.equal(s.steps.find(x => x.stepRef === '2')!.name, 'Get_Partner_Page');
    assert.equal(s.decisions.at(-1)!.action, 'replaced');

    await api('editNode', { name: 'Get_Partner_Page', definitionText: JSON.stringify(httpDefinition(RETRY_FIXED)), newName: 'Get_Partner_Page' });
    assert.equal((await api('init') as SessionView).judgesStale, false, 'same JSON → still current');
    const def = httpDefinition(RETRY_FIXED);
    (def.inputs as any).method = 'POST';
    await api('editNode', { name: 'Get_Partner_Page', definitionText: JSON.stringify(def) });
    assert.equal((await api('init') as SessionView).judgesStale, true);
    await assert.rejects(api('replaceWorkflow', { text: '{"definition": {"triggers": {"A": {"type":"Request"}, "B": {"type":"Request"}}}}' }), /exactly one trigger/);
});
