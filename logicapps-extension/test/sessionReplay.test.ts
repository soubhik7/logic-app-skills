/**
 * Earlier build sessions can be opened again: when New ends a session, a snapshot of what it built
 * (workflows, steps, decisions, outline, documents without their text) is kept in the workspace's
 * storage; the token history marks the session as openable and the panel gets it read-only.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR } from './helpers';
import { SessionArchive, MAX_SNAPSHOTS, type SessionSnapshot } from '../src/builder/sessionArchive';
import type { SessionReplayView, SessionView } from '../src/shared/types';

const LLD = `# LLD — invoices to partner
## 4 Data flow
1. Receive the invoice from the Service Bus queue sbq-invoices (setting Invoice-SourceQueue), peek-lock.
2. POST it to the partner API (setting Invoice-ApiBaseUrl).`;

let root = '';
let storage = '';
let panel: any;
let nextId = 1;

async function api(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = nextId++;
    panel.send({ type: 'api', id, method, params });
    for (let i = 0; i < 400; i++) {
        const r = panel.posted.find((m: any) => m.type === 'apiResponse' && m.id === id);
        if (r) { if (r.error) { throw new Error(r.error); } return r.result; }
        await new Promise(res => setTimeout(res, 5));
    }
    throw new Error(`no response to ${method}`);
}

const snap = (id: string, savedAt: number): SessionSnapshot => ({
    v: 1, sessionId: id, savedAt, title: `wf-${id}`, settings: { profile: 'auto', projectName: 'LogicApp', workflowName: '', useSkeleton: true, autoAdvance: true, modelId: '' },
    documents: [], workflows: [{ name: `wf-${id}`, workflow: { definition: { triggers: { t: { type: 'Request' } }, actions: {} }, kind: 'Stateful' }, steps: [], current: true }],
    decisions: [], skillsSeen: [],
});

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-replay-'));
    storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-replay-storage-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('tokens.responseCache', false);
    __test.config.set('privacy.protectMyIdentity', false);
    __test.warningChoice = 'Start new session';
    __test.modelReply = (prompt: string) => prompt.includes('next step IS the trigger') ? JSON.stringify({ recommendations: [{
        kind: 'trigger', name: 'When_messages_are_available_in_a_queue', catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', title: 'Queue trigger',
        rationale: 'LLD 4 step 1', skillRules: ['TRG-01', 'TRG-02'], confidence: 'high',
        definition: { type: 'ServiceProvider', inputs: { parameters: { queueName: "@appsetting('Invoice-SourceQueue')" }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'peekLockQueueMessages', serviceProviderId: '/serviceProviders/serviceBus' } }, splitOn: '@triggerOutputs()?[\'body\']' },
    }] }) : JSON.stringify({
        summary: 'Invoices to a partner.', profile: 'A', profileReason: 'Service Bus source',
        workflows: [{ name: 'wf-Invoices', trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: '2', title: 'POST', container: 'Try', candidates: ['action.http'] }] }],
        openQuestions: [],
    });
    const globalStore = new Map<string, unknown>();
    const store = () => ({ store: globalStore, get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const ctx: any = {
        globalState: store(),
        secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
        subscriptions: [],
        extensionPath: path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension'),
        extensionUri: Uri.file(path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension')),
        storageUri: Uri.file(storage),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[__test.panels.length - 1];
    panel.send({ type: 'ready' });
});

after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(storage, { recursive: true, force: true });
});

test('archive: save, load, has; nothing kept without a storage folder; a broken file is not served', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-archive-'));
    try {
        const a = new SessionArchive(dir);
        assert.equal(a.enabled, true);
        assert.equal(a.save(snap('s-1', 1)), true);
        assert.equal(a.has('s-1'), true);
        assert.equal(a.load('s-1')!.title, 'wf-s-1');
        assert.equal(new SessionArchive(dir).has('s-1'), true, 'found again after a reload');
        fs.writeFileSync(path.join(dir, 's-2.json'), '{ not json');
        assert.equal(new SessionArchive(dir).load('s-2'), undefined);
        const off = new SessionArchive(undefined);
        assert.equal(off.enabled, false);
        assert.equal(off.save(snap('s-3', 1)), false);
        assert.equal(off.has('s-3'), false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('archive: the oldest snapshots go past the limit; clear removes them all', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-archive-'));
    try {
        const a = new SessionArchive(dir);
        for (let i = 0; i < MAX_SNAPSHOTS + 3; i++) { a.save(snap(`s-${i}`, 1000 + i)); }
        assert.equal(a.count, MAX_SNAPSHOTS);
        assert.equal(a.has('s-0'), false, 'the oldest went');
        assert.equal(a.has(`s-${MAX_SNAPSHOTS + 2}`), true, 'the newest stayed');
        assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.json')).length, MAX_SNAPSHOTS);
        a.clear();
        assert.equal(a.count, 0);
        assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.json')).length, 0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New keeps a snapshot of the finished session; the history marks it and the panel can open it', async () => {
    await api('init');
    await api('addPasted', { name: 'lld.md', text: LLD });
    await api('analyze');
    await api('startBuilding', { index: 0 });
    let s: SessionView;
    for (let i = 0; i < 200 && !(s = await api('init') as SessionView).pending; i++) { await new Promise(r => setTimeout(r, 10)); }
    assert.ok(s!.pending, s!.lastError);
    s = await api('accept', { index: 0 }) as SessionView;
    const builtId = s.sessionId;
    assert.ok('When_messages_are_available_in_a_queue' in (s.workflowJson.definition.triggers as object));
    assert.equal(s.tokenUsage.history!.sessions[0].snapshot, undefined, 'the current session is not a snapshot');

    await api('newSession');
    s = await api('init') as SessionView;
    const old = s.tokenUsage.history!.sessions.find(x => x.sessionId === builtId)!;
    assert.ok(old, 'the finished session is in the history');
    assert.equal(old.endedBy, 'new-session');
    assert.equal(old.snapshot, true, 'and it can be opened');

    const { replay } = await api('sessionReplay', { sessionId: builtId }) as { replay: SessionReplayView };
    assert.equal(replay.sessionId, builtId);
    assert.equal(replay.workflows.length, 1);
    const w = replay.workflows[0];
    assert.equal(w.current, true);
    assert.ok('When_messages_are_available_in_a_queue' in (w.workflowJson.definition.triggers as object), 'the workflow as it was built');
    assert.equal(w.triggerName, 'When_messages_are_available_in_a_queue');
    assert.ok(w.containers.some(c => c.id === '$root'), 'containers are recomputed for the canvas');
    assert.equal(w.steps.length, 1);
    assert.equal(w.steps[0].catalogId, 'trigger.serviceBus.queue.peekLock');
    assert.ok(replay.decisions.some(d => d.action === 'accepted'), 'the decision log');
    assert.equal(replay.analysis?.workflows[0].name, 'wf-Invoices', 'the LLD outline');
    assert.equal(replay.documents[0].name, 'lld.md');
    assert.equal(replay.record?.sessionId, builtId, 'its token numbers');

    // On disk: one file in the workspace storage, and no document text in it.
    const files = fs.readdirSync(path.join(storage, 'sessions'));
    assert.deepEqual(files, [`${builtId}.json`]);
    const raw = JSON.parse(fs.readFileSync(path.join(storage, 'sessions', files[0]), 'utf8'));
    assert.equal(raw.documents[0].text, undefined, 'the document text is never kept');
    assert.equal(raw.documents[0].path, undefined);

    // The live session is untouched by opening the old one.
    s = await api('init') as SessionView;
    assert.notEqual(s.sessionId, builtId);
    assert.deepEqual(Object.keys(s.workflowJson.definition.actions as object), []);
});

test('a session that is not kept says why; Clear history deletes the snapshots', async () => {
    await assert.rejects(api('sessionReplay', { sessionId: 's-unknown' }), /not kept in this workspace/);
    const s = await api('clearTokenHistory') as SessionView;
    assert.ok(s.tokenUsage.history!.sessions.every(x => !x.snapshot));
    assert.deepEqual(fs.readdirSync(path.join(storage, 'sessions')).filter(f => f.endsWith('.json')), []);
});
