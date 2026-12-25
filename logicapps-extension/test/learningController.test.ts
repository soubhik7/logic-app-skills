/**
 * The extension end to end with a shared skills hub: the user's skills are the hub's managed copy;
 * building and saving a workflow records sanitised observations and runs the judges; the upload
 * lets the learning agent (on this client, with its AI engine) turn the shared signal into an
 * eval-gated skills release — which this client then syncs back. Local edits are restored.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri, CancellationTokenSource } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR } from './helpers';
import { BASE_VERSION, NEXT_VERSION, makeHub, retryDriftBatches, httpDefinition, RETRY_FIXED, RETRY_PROPOSAL } from './learningHelpers';
import { FolderHub } from '../src/learning/hub';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD I004600 — Partner sync
Author: Jane Doe
Contact: jane.doe@acme-corp.com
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
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-learn-ws-'));
    storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-learn-storage-'));
    hubDir = makeHub({ runEveryBatches: 1, minMinutesBetweenRuns: 0 });
    // Two other users already made the same change to the HTTP shape.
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
            return JSON.stringify({ judge: 'llm', integration: 'wf-partner-sync', verdict: 'fail', criteria: [{ id: 'ERR', pass: true, evidence: '/definition/actions/Catch' }, { id: 'IDEM', pass: false, evidence: 'no duplicate detection (REL-03)' }, { id: 'OBS', pass: true, evidence: '' }] });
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
        extension: { packageJSON: { version: '0.3.0' } },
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
    try { require('../src/skills/secureCache').wipeSessionWork(); } catch { /* */ }
});

test('with a hub configured the skills are the managed, read-only copy', async () => {
    const s = await waitFor(x => x.skills.source === 'managed', 'managed skills');
    assert.equal(s.skills.version, BASE_VERSION);
    assert.equal(s.learning.managed, true);
    assert.equal(s.learning.hub.kind, 'folder');
    assert.equal(s.learning.sharing.enabled, true);
    assert.equal(s.learning.policy!.approval, 'auto');
    assert.ok(s.learning.policy!.protectedSkills.includes('governance-*'));
    // Encryption at rest: the managed skills are decrypted into a temp work dir, never left in the
    // extension's data folder — which now holds only the encrypted mirror (wiped plaintext on exit).
    assert.ok(!s.skills.root.startsWith(storage), s.skills.root);
    assert.ok(s.skills.root.startsWith(os.tmpdir()), s.skills.root);
    assert.ok(fs.existsSync(path.join(storage, 'skills-cache.enc')), 'encrypted mirror present in storage');
    assert.ok(!fs.existsSync(path.join(storage, 'skills-cache')), 'no plaintext skills-cache in storage');
});

test('using the builder shares sanitised observations; the agent learns; this client gets the new skills', async () => {
    await api('addPasted', { name: 'lld.md', text: LLD });
    await api('analyze');
    await api('startBuilding', { index: 0 });
    await waitFor(x => !!x.pending && x.pending.recommendations[0]?.kind === 'trigger', 'trigger');
    await api('accept', { index: 0 });
    const s1 = await waitFor(x => !!x.pending && x.pending.recommendations[0]?.name === 'Get_Next_Page', 'http step');
    assert.deepEqual(s1.pending!.recommendations[0].definition.inputs, httpDefinition().inputs as never);
    // The user fixes the retry policy before accepting (the Profile A standard).
    await api('accept', { index: 0, definitionText: JSON.stringify(httpDefinition(RETRY_FIXED), null, 2) });
    await waitFor(x => !!x.pending?.done, 'done');
    assert.equal((await api('init') as SessionView).learning.sharing.pendingEvents, 2);

    // A catalog miss in chat is a possible gap.
    const participant = __test.participants.get('logicAppBuilder.agent');
    const chunks: string[] = [];
    await participant.handler({ command: 'catalog', prompt: 'zzqx frobnicator', references: [], model: undefined }, {}, { markdown: (t: string) => chunks.push(t), progress: () => undefined, button: () => undefined }, new CancellationTokenSource().token);
    assert.match(chunks.join(''), /recorded for the shared learning loop/);

    const saved = await api('save') as SessionView;
    assert.ok(saved.saved, saved.lastError);

    // Judges ran on the saved build (advisory) and were written next to the report.
    const sj = await waitFor(x => x.learning.judges.length === 2 && !x.learning.judging, 'judges');
    assert.equal(sj.learning.judges[0].verdict, 'pass');
    assert.equal(sj.learning.judges[1].verdict, 'fail');
    assert.equal(sj.learning.judges[1].criteria.find(c => c.id === 'OBS')!.pass, false, 'no evidence = fail (JDG-02)');
    assert.ok(fs.existsSync(path.join(root, 'src', 'LogicApp', 'JUDGE-wf-partner-sync.json')));

    // The observation reached the hub — sanitised.
    const s2 = await waitFor(x => x.learning.sharing.uploaded >= 1, 'upload');
    assert.equal(s2.learning.sharing.outbox, 0);
    const obsDir = path.join(hubDir, 'learning', 'observations');
    const mine = fs.readdirSync(obsDir).flatMap(m => fs.readdirSync(path.join(obsDir, m)).map(f => fs.readFileSync(path.join(obsDir, m, f), 'utf8'))).filter(t => t.includes(s2.learning.installId));
    assert.equal(mine.length, 1);
    const batch = JSON.parse(mine[0]);
    const edit = batch.events.find((e: any) => e.kind === 'decision' && e.outcome === 'edited');
    assert.deepEqual(edit.edits, [{ path: 'inputs.retryPolicy', change: 'changed', value: RETRY_FIXED }]);
    assert.ok(batch.events.some((e: any) => e.kind === 'gap'));
    const build = batch.events.find((e: any) => e.kind === 'build');
    assert.deepEqual(build.judges.find((j: any) => j.judge === 'llm').failed.sort(), ['IDEM', 'OBS']);
    assert.doesNotMatch(mine[0], /Jane Doe|jane\.doe|acme-corp|Partner-SourceQueue page/);

    // Three users now agree → the agent (this client, its AI engine) publishes the next patch version and the client syncs it.
    const s3 = await waitFor(x => x.skills.version === NEXT_VERSION && !x.learning.agent.running, 'learned release');
    assert.equal(s3.skills.source, 'managed');
    assert.equal(s3.learning.agent.lastRun!.release, NEXT_VERSION);
    // What the run cost, as the engine reports it.
    assert.equal(s3.learning.agent.lastRun!.usage!.calls, 1);
    assert.ok(s3.learning.agent.lastRun!.usage!.inputTokens! > 0 && s3.learning.agent.lastRun!.usage!.outputTokens! > 0, JSON.stringify(s3.learning.agent.lastRun!.usage));
    assert.equal(s3.learning.releases[0].version, NEXT_VERSION);
    assert.match(s3.learning.releases[0].lines[0], /retry/i);
    const p = s3.learning.proposals.find(x => x.status === 'applied')!;
    assert.equal(p.gate!.passed, true);
    assert.ok(p.operations.some(o => o.startsWith('catalog.setField action.http')));
    assert.equal(fs.readFileSync(path.join(hubDir, 'VERSION'), 'utf8').trim(), NEXT_VERSION);
    // The next recommendation uses the learned shape.
    const lib = require('../src/skills/skillsLibrary').SkillsLibrary.load(s3.skills.root, 'managed');
    assert.deepEqual(lib.codeViewObject('action.http').value.inputs.retryPolicy, RETRY_FIXED);
});

test('a local edit of the managed skills is detected and the published copy restored', async () => {
    const s = await api('init') as SessionView;
    const f = path.join(s.skills.root, 'logicapps-triggers', 'assets', 'rules.json');
    fs.chmodSync(f, 0o644);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"must"', '"should"'));
    await api('reloadSkills');
    const r = await waitFor(x => x.skills.source === 'managed' && !!x.learning.skills?.restored?.length && !x.learning.sync.running, 'restore');
    assert.match(r.learning.skills!.restored![0], /logicapps-triggers\/assets\/rules\.json/);
    assert.doesNotMatch(fs.readFileSync(path.join(r.skills.root, 'logicapps-triggers', 'assets', 'rules.json'), 'utf8'), /^$/);
    assert.equal(r.skills.version, NEXT_VERSION);
    assert.ok(__test.messages.some(m => /changed locally/.test(m)));
});

test('switching the hub off loads unmanaged skills again', async () => {
    const cfg = require('./mocks/vscode').workspace.getConfiguration('logicAppBuilder');
    await cfg.update('hub.kind', 'none');
    const s = await waitFor(x => x.skills.source !== 'managed', 'unmanaged skills', 30);
    assert.equal(s.learning.managed, false);
    await cfg.update('hub.kind', 'folder');
    await waitFor(x => x.skills.source === 'managed', 'managed again', 60);
});

test('sharing can be turned off; nothing is recorded then', async () => {
    let s = await api('learningSetting', { key: 'learning.shareObservations', value: false }) as SessionView;
    assert.equal(s.learning.sharing.enabled, false);
    __test.warningChoice = 'Start new session';
    await api('newSession');
    s = await api('init') as SessionView;
    assert.equal(s.learning.sharing.pendingEvents, 0);
    await assert.rejects(api('learningSetting', { key: 'skillsPath', value: true }), /Unknown learning setting/);
});
