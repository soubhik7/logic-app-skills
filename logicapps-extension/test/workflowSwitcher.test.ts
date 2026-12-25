/**
 * Several workflows in one session: the canvas holds one, the others stay reachable from the workflow
 * switcher — with their steps (catalog provenance), unsaved changes and judge verdicts — and a workflow
 * built in another session is opened from the project. "Learn from it" on a pasted actual workflow sends
 * the correction to the learning agent at once (a folder hub keeps the change for the owners).
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR } from './helpers';
import { makeHub, httpDefinition, RETRY_FIXED, RETRY_PROPOSAL } from './learningHelpers';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD — Partner
## 4 Data flow
4.1 wf-partner-sync: receive the message from the Service Bus queue (setting Partner-SourceQueue), peek-lock, GET the next page from the partner API.
4.2 wf-partner-status: an HTTP request asks for the status; respond.`;

let root = '';
let hubDir = '';
let storage = '';
let panel: any;
let controller: any;
let nextId = 1;
const agentPrompts: string[] = [];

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

async function waitFor(pred: (s: SessionView) => boolean, what: string, seconds = 120): Promise<SessionView> {
    const end = Date.now() + seconds * 1000;
    let s: SessionView | undefined;
    while (Date.now() < end) {
        s = await api('init') as SessionView;
        if (pred(s)) { return s; }
        await new Promise(res => setTimeout(res, 50));
    }
    throw new Error(`timed out waiting for ${what}: ${s?.lastError ?? ''} ${JSON.stringify(s?.learning.fromWorkflow ?? s?.pending ?? '').slice(0, 800)}`);
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-switch-ws-'));
    storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-switch-storage-'));
    hubDir = makeHub();
    __test.workspaceRoot = root;
    __test.config.set('hub.kind', 'folder');
    __test.config.set('hub.folder', hubDir);
    // The shared agent stays out of it: only the run started by "learn from it".
    __test.config.set('learning.runAgent', false);
    const lib = require('../src/skills/skillsLibrary').SkillsLibrary.load(SKILLS_DIR, 'workspace');
    const peek = lib.codeViewObject('trigger.serviceBus.queue.peekLock');
    const request = lib.codeViewObject('trigger.request');
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('You are the skills learning agent')) { agentPrompts.push(prompt); return JSON.stringify(RETRY_PROPOSAL); }
        if (prompt.includes('You are the PRODUCT judge')) {
            return JSON.stringify({ judge: 'product', integration: 'wf', verdict: 'pass', criteria: [{ id: 'TRIGGER', pass: true, evidence: '/definition/triggers (4.1)' }] });
        }
        if (prompt.includes('LLM (engineering-quality) judge')) {
            return JSON.stringify({ judge: 'llm', integration: 'wf', verdict: 'fail', criteria: [{ id: 'IDEM', pass: false, evidence: 'no duplicate detection (REL-03)' }] });
        }
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Partner.',
                workflowPlan: { count: 2, reasoning: 'Two triggers in 4.1 and 4.2.', sources: ['4.1', '4.2'] },
                workflows: [
                    { name: 'wf-partner-sync', origin: 'named', profile: 'A', trigger: { title: 'Queue peek-lock', lldRef: '4.1', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: '2', title: 'GET next page', lldRef: '4.1', container: 'Try', candidates: ['action.http'] }] },
                    { name: 'wf-partner-status', origin: 'named', profile: 'B', trigger: { title: 'HTTP request', lldRef: '4.2', candidates: ['trigger.request'] }, steps: [] },
                ],
                openQuestions: [],
            });
        }
        const status = prompt.includes('NEXT single step of wf-partner-status');
        if (prompt.includes('next step IS the trigger')) {
            const t = status ? { name: request.name, catalogId: 'trigger.request', definition: request.value } : { name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', definition: peek.value };
            return JSON.stringify({ recommendations: [{ kind: 'trigger', stepRef: 'TRIGGER', title: 'Trigger', rationale: 'LLD 4', confidence: 'high', ...t }] });
        }
        if (!status && !prompt.includes('"Get_Next_Page"')) {
            return JSON.stringify({ recommendations: [{ kind: 'action', name: 'Get_Next_Page', container: 'Try', catalogId: 'action.http', stepRef: '2', title: 'GET next page', rationale: 'LLD 4.1', definition: httpDefinition() }] });
        }
        return JSON.stringify({ done: true, doneReason: 'All LLD steps are built.', recommendations: [] });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const secrets = new Map<string, string>();
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension');
    const ctx: any = {
        globalState: mapStore(),
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '1.0.2' } },
        subscriptions: [],
        extensionPath: ext,
        extensionUri: Uri.file(ext),
        globalStorageUri: Uri.file(storage),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    process.env.LOGICAPP_BUILDER_TEST = '1';
    controller = activate({ ...ctx, extensionMode: 3 } as any)?.controller;
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => {
    for (const d of [root, hubDir]) { fs.rmSync(d, { recursive: true, force: true }); }
    try { require('../src/learning/fsutil').rmrf(storage); } catch { /* */ }
});

const names = (s: SessionView) => s.projectWorkflows.map(w => `${w.name}${w.current ? '*' : ''}${w.unsaved ? ' (unsaved)' : ''}`);

test('every workflow of the session and of the project can be opened on the canvas: steps, unsaved changes and judges come back', async () => {
    await waitFor(x => x.skills.source === 'managed', 'managed skills');
    await api('addPasted', { name: 'lld.md', text: LLD });
    const a = await api('analyze') as SessionView;
    assert.equal(a.analysis?.workflows.length, 2, a.lastError);
    const project = a.settings.projectName;

    // Build and save the first workflow step by step; the judges run on save.
    await api('startBuilding', { index: 0 });
    await waitFor(x => x.pending?.recommendations[0]?.kind === 'trigger', 'trigger');
    await api('accept', { index: 0 });
    await waitFor(x => x.pending?.recommendations[0]?.name === 'Get_Next_Page', 'http step');
    await api('accept', { index: 0 });
    await waitFor(x => !!x.pending?.done, 'done');
    await api('save');
    let s = await waitFor(x => !!x.saved && !x.learning.judging && x.learning.judges.length === 2, 'saved and judged');
    assert.deepEqual(names(s), ['wf-partner-sync*']);

    // The second workflow takes the canvas without a "replace?" question; the first one stays in the switcher.
    const asked = __test.messages.length;
    await api('startBuilding', { index: 1 });
    s = await api('init') as SessionView;
    assert.ok(!__test.messages.slice(asked).some(m => /Start building again/.test(m)), 'another workflow: nothing is replaced, nothing to confirm');
    assert.equal(s.settings.workflowName, 'wf-partner-status');
    assert.equal(s.learning.judges.length, 0, 'the verdicts belong to the other workflow');
    await waitFor(x => x.pending?.recommendations[0]?.kind === 'trigger', 'status trigger');
    s = await api('accept', { index: 0 }) as SessionView;
    assert.deepEqual(names(s), ['wf-partner-status* (unsaved)', 'wf-partner-sync']);
    const sync = s.projectWorkflows.find(w => w.name === 'wf-partner-sync')!;
    assert.equal(sync.path!.split(path.sep).join('/'), `src/${project}/wf-partner-sync/workflow.json`);
    assert.equal(sync.version, 1);
    assert.equal(sync.verdict, 'fail', 'its judges are kept with it');

    // Back to the first: as it was saved, with its steps' catalog provenance and its judges.
    s = await api('openWorkflow', { name: 'wf-partner-sync' }) as SessionView;
    assert.equal(s.settings.workflowName, 'wf-partner-sync');
    assert.equal(s.phase, 'build');
    assert.ok(s.saved && !s.saved.opened, 'still the saved build of this session');
    assert.equal(s.steps.find(x => x.name === 'Get_Next_Page')!.catalogId, 'action.http');
    assert.equal(s.learning.judges.length, 2);
    assert.equal(s.judgesStale, false);
    assert.deepEqual(names(s), ['wf-partner-status (unsaved)', 'wf-partner-sync*']);

    // An unsaved correction survives switching away and back.
    const def = httpDefinition();
    (def.inputs as any).method = 'POST';
    await api('editNode', { name: 'Get_Next_Page', definitionText: JSON.stringify(def) });
    await api('openWorkflow', { name: 'wf-partner-status' });
    s = await api('openWorkflow', { name: 'wf-partner-sync' }) as SessionView;
    assert.equal(s.saved, undefined);
    assert.equal(s.saveAsNewVersion, true, 'Save makes it the new version');
    assert.equal(s.judgesStale, true);
    assert.match(JSON.stringify(s.workflowJson), /"method":"POST"/);

    // A workflow built in another session: read from the project, linked to the catalog, with its saved verdicts.
    const hand = path.join(root, 'src', project, 'wf-hand');
    fs.mkdirSync(hand, { recursive: true });
    fs.writeFileSync(path.join(hand, 'workflow.json'), JSON.stringify({ definition: { $schema: 'x', contentVersion: '1.0.0.0', triggers: { manual: { type: 'Request', kind: 'Http', inputs: {} } }, actions: { Compose_Note: { type: 'Compose', inputs: 'x', runAfter: {} } }, outputs: {} }, kind: 'Stateful' }));
    fs.writeFileSync(path.join(root, 'src', project, 'JUDGE-wf-hand.json'), JSON.stringify({ verdicts: [{ judge: 'product', verdict: 'pass', criteria: [{ id: 'TRIGGER', pass: true, evidence: '/definition/triggers/manual' }], schemaErrors: [], at: 1 }] }));
    await new Promise(res => setTimeout(res, 2100));   // the folder list is re-read every 2 s
    s = await api('init') as SessionView;
    assert.ok(s.projectWorkflows.some(w => w.name === 'wf-hand' && !w.current));
    s = await api('openWorkflow', { name: 'wf-hand' }) as SessionView;
    assert.equal(s.settings.workflowName, 'wf-hand');
    assert.equal(s.saved?.opened, true);
    assert.equal(s.saved?.version, 1);
    assert.equal(s.steps.find(x => x.name === 'manual')!.catalogId, 'trigger.request', 'grounded: exactly one catalog trigger has this shape');
    assert.equal(s.learning.judges.length, 1);
    assert.equal(s.judgesStale, false);
    assert.equal(s.activeWorkflowIndex, -1, 'not an outline workflow');

    // Building an outline workflow from here does not take the opened workflow's name.
    assert.ok(!__test.messages.slice(asked).some(m => /Start building again/.test(m)));

    await assert.rejects(api('openWorkflow', { name: '../outside' }), /Not a workflow name/);
    await assert.rejects(api('openWorkflow', { name: 'wf-nope' }), /not in the project/);
});

test('"learn from it": the pasted actual workflow goes to the learning agent at once; a folder hub keeps the change for the owners', async () => {
    let s = await api('openWorkflow', { name: 'wf-partner-sync' }) as SessionView;
    const hubVersion = fs.readFileSync(path.join(hubDir, 'VERSION'), 'utf8').trim();
    // The actual workflow: the HTTP call uses the Profile A business retry.
    const doc = JSON.parse(JSON.stringify(s.workflowJson));
    doc.definition.actions.Try.actions.Get_Next_Page = { ...httpDefinition(RETRY_FIXED), runAfter: doc.definition.actions.Try.actions.Get_Next_Page.runAfter };
    const r = await api('replaceWorkflow', { text: JSON.stringify(doc), learn: true });
    assert.equal(r.learning, true);
    assert.ok(r.learnSignals >= 1);
    s = await waitFor(x => !!x.learning.fromWorkflow && !x.learning.fromWorkflow.running, 'learning from the workflow', 240);
    const lw = s.learning.fromWorkflow!;
    assert.equal(lw.error, undefined, lw.error);
    assert.equal(lw.workflow, 'wf-partner-sync');
    assert.equal(lw.kept, true, 'a folder hub has no review branches');
    assert.equal(lw.branch, undefined);
    assert.equal(lw.proposals[0].status, 'pending-owner', JSON.stringify(lw.proposals));
    assert.ok(agentPrompts.some(p => p.includes('SOURCE: ONE engineer\'s actual, working workflow')));
    assert.equal(fs.readFileSync(path.join(hubDir, 'VERSION'), 'utf8').trim(), hubVersion, 'nothing went live');

    // Nothing to learn: only a built-in action changed.
    const doc2 = JSON.parse(JSON.stringify((await api('init') as SessionView).workflowJson));
    doc2.definition.actions.Try.actions.Compose_Extra = { type: 'Compose', inputs: 'x', runAfter: { Get_Next_Page: ['Succeeded'] } };
    const r2 = await api('replaceWorkflow', { text: JSON.stringify(doc2), learn: true });
    assert.equal(r2.learning, false);
    assert.equal(r2.learnSignals, 0);

    s = await api('learningDismissFromWorkflow') as SessionView;
    assert.equal(s.learning.fromWorkflow, undefined);
    await assert.rejects(api('learningOpenBranch'), /no pull request page/);

    // Without a hub there is nowhere to push to.
    __test.config.set('hub.kind', 'none');
    await assert.rejects(api('replaceWorkflow', { text: JSON.stringify(doc), learn: true }), /Connect the skills hub first/);
});

test('designer commands: redo through the API, discard goes back to the saved workflow (undoable), unit test cases never overwrite', async () => {
    let s = await api('openWorkflow', { name: 'wf-hand' }) as SessionView;
    assert.equal(s.settings.workflowName, 'wf-hand');
    assert.equal(s.canRedo, false);
    await assert.rejects(api('discard'), /no unsaved changes/, 'a workflow that equals the saved one has nothing to discard');

    // Change the workflow, undo it, redo it.
    const doc = JSON.parse(JSON.stringify(s.workflowJson));
    doc.definition.actions.Compose_Note.inputs = 'changed';
    await api('replaceWorkflow', { text: JSON.stringify(doc) });
    s = await api('init') as SessionView;
    assert.equal(s.saved, undefined);
    assert.equal(s.canUndo, true);
    s = await api('undo') as SessionView;
    assert.equal(s.canRedo, true);
    assert.match(JSON.stringify(s.workflowJson), /"inputs":"x"/);
    s = await api('redo') as SessionView;
    assert.equal(s.canRedo, false);
    assert.match(JSON.stringify(s.workflowJson), /"inputs":"changed"/);

    // Discard asks first; "no" changes nothing.
    __test.warningChoice = undefined;
    s = await api('discard') as SessionView;
    assert.match(JSON.stringify(s.workflowJson), /"inputs":"changed"/, 'declined: unchanged');
    // Confirmed: back to what is on disk, shown as saved, and Undo brings the discarded change back.
    __test.warningChoice = 'Discard changes';
    s = await api('discard') as SessionView;
    __test.warningChoice = undefined;
    assert.match(JSON.stringify(s.workflowJson), /"inputs":"x"/);
    assert.ok(s.saved?.opened, 'it is the saved workflow again');
    s = await api('undo') as SessionView;
    assert.match(JSON.stringify(s.workflowJson), /"inputs":"changed"/);

    // Unit test cases: written under docs/test, a second request never overwrites the first.
    const first = await api('unitTestCases');
    assert.equal(first.path.split(path.sep).join('/'), 'docs/test/wf-hand.unit-test-cases.md');
    const file = path.join(root, first.path);
    fs.writeFileSync(file, 'MY EDITS');
    const second = await api('unitTestCases');
    assert.equal(second.path.split(path.sep).join('/'), 'docs/test/wf-hand.unit-test-cases-2.md');
    assert.equal(fs.readFileSync(file, 'utf8'), 'MY EDITS', 'the first file is untouched (UT-01)');
    assert.match(fs.readFileSync(path.join(root, second.path), 'utf8'), /\| TC01 \| manual \| Happy path \|/);
});

test('fix all: one call fills every <TODO:…> in the workflow and is undone in one step', async () => {
    let s = await api('openWorkflow', { name: 'wf-hand' }) as SessionView;
    const doc = JSON.parse(JSON.stringify(s.workflowJson));
    doc.definition.actions.Compose_Note.inputs = 'queue <TODO:queue name> / <TODO:queue name> / <TODO:path>';
    await api('replaceWorkflow', { text: JSON.stringify(doc) });
    const r = await api('fixAll', { todos: { '<TODO:queue name>': 'orders', '<TODO:path>': '  ' }, questions: {} });
    assert.equal(r.todos, 2, 'both occurrences of the same placeholder');
    s = await api('init') as SessionView;
    assert.match(JSON.stringify(s.workflowJson), /queue orders \/ orders \/ <TODO:path>/, 'the blank answer stays open');
    s = await api('undo') as SessionView;
    assert.match(JSON.stringify(s.workflowJson), /queue <TODO:queue name> \/ <TODO:queue name>/, 'one undo restores them all');
});

test('switching workflow while a step is being recommended stops that call and opens the other workflow', async () => {
    let s = await api('openWorkflow', { name: 'wf-hand' }) as SessionView;
    const other = s.projectWorkflows.find(w => !w.current)?.name;
    assert.ok(other, 'another workflow to switch to');
    // A running "recommend": busy until the test's token is cancelled — as the AI call is.
    assert.ok(controller, 'the test hook returns the controller');
    let stopped = false;
    const done = controller.run('recommend', 'Choosing S2…', (token: any) => new Promise<void>(res => { token.onCancellationRequested(() => { stopped = true; res(); }); }));
    await new Promise(r => setTimeout(r, 20));
    s = await api('openWorkflow', { name: other! }) as SessionView;
    await done;
    assert.equal(stopped, true, 'the running call was cancelled');
    assert.equal(s.settings.workflowName, other);
});
