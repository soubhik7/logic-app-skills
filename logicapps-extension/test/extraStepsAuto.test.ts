/**
 * Through the extension host: a model that keeps proposing "Error Handling Scope" inside Scope-Catch
 * (as small models do once the outline is used up) can no longer grow nested Scope-Catch_2_3_4…
 * scopes. When the outline is decided and the error handling is in place the workflow completes
 * without asking the AI again.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR, lib } from './helpers';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD — Order status
## 4 Data flow
4.1 wf-status: an HTTP request asks for the order status; GET it from the partner API (Order-ApiBaseUrl) and respond.`;

let root = '';
let panel: any;
let nextId = 1;
/** Recommend prompts sent after the outline step was built. */
let afterOutline = 0;

async function api(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = nextId++;
    panel.send({ type: 'api', id, method, params });
    for (let i = 0; i < 2000; i++) {
        const r = panel.posted.find((m: any) => m.type === 'apiResponse' && m.id === id);
        if (r) { if (r.error) { throw new Error(r.error); } return r.result; }
        await new Promise(res => setTimeout(res, 5));
    }
    throw new Error(`no response to ${method}`);
}

async function waitFor(pred: (s: SessionView) => boolean, what: string): Promise<SessionView> {
    let s: SessionView | undefined;
    for (let i = 0; i < 1000; i++) {
        s = await api('init') as SessionView;
        if (pred(s)) { return s; }
        await new Promise(res => setTimeout(res, 10));
    }
    throw new Error(`timed out waiting for ${what}: ${JSON.stringify(s?.autoRun)} ${s?.lastError ?? ''}`);
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-extra-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('learning.judgeOnSave', false);
    __test.config.set('tokens.responseCache', false);
    __test.warningChoice = 'Build automatically';
    const request = lib().codeViewObject('trigger.request')!;
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Order status.',
                workflowPlan: { count: 1, reasoning: 'One trigger in Section 4.1.', sources: ['Section 4.1'] },
                workflows: [{
                    name: 'wf-status', origin: 'named', profile: 'B', profileReason: 'HTTP request', skeleton: 'standard.skeleton.profileB.http',
                    trigger: { title: 'HTTP request', lldRef: 'Section 4.1', candidates: ['trigger.request'] },
                    steps: [{ id: 'S1', title: 'GET status', lldRef: 'Section 4.1', container: 'Scope-Try', candidates: ['action.http'] }],
                }],
                openQuestions: [],
            });
        }
        if (prompt.includes('next step IS the trigger')) {
            return JSON.stringify({ recommendations: [{ kind: 'trigger', stepRef: 'TRIGGER', name: request.name, catalogId: 'trigger.request', definition: request.value, title: 'Trigger', rationale: 'LLD Section 4.1', confidence: 'high' }] });
        }
        if (!prompt.includes('"Get_Order_Status"')) {
            return JSON.stringify({ recommendations: [{
                kind: 'action', name: 'Get_Order_Status', container: 'Scope-Try', catalogId: 'action.http', stepRef: 'S1', title: 'GET status', rationale: 'LLD Section 4.1', confidence: 'high',
                definition: { type: 'Http', inputs: { method: 'GET', uri: "@{appsetting('Order-ApiBaseUrl')}/orders", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } } },
            }] });
        }
        // The runaway answer from the bug report: never "done", always one more catch scope.
        afterOutline++;
        return JSON.stringify({ recommendations: [{
            kind: 'action', name: 'Scope-Catch_2', container: 'Scope-Catch', catalogId: 'action.scope', stepRef: 'S3', title: 'Error Handling Scope',
            rationale: 'To handle errors that occur in the Try scope (LLD section 4).', confidence: 'high', definition: { type: 'Scope', actions: {} },
        }] });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const secrets = new Map<string, string>();
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension');
    const ctx: any = {
        globalState: mapStore(),
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
        subscriptions: [],
        extensionPath: ext,
        extensionUri: Uri.file(ext),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('full auto completes after the outline without asking the AI for more scopes', async () => {
    await api('addPasted', { name: 'lld.md', text: LLD });
    const a = await api('analyze') as SessionView;
    assert.equal(a.analysis?.workflows.length, 1, a.lastError);

    await api('autoBuild', { index: 0 });
    const s = await waitFor(x => !!x.autoRun && !x.autoRun.running, 'auto run end');
    const run = s.autoRun!;
    assert.equal(run.stoppedReason, undefined, JSON.stringify(run));
    assert.equal(run.results[0].steps, 2, 'the trigger and the one outline step — nothing more');
    assert.equal(afterOutline, 0, 'no AI call once the outline was decided (Scope-Catch already holds Response_-_Error)');

    const savedPath = run.results[0].saved!;
    const saved = JSON.parse(fs.readFileSync(path.isAbsolute(savedPath) ? savedPath : path.join(root, savedPath), 'utf8'));
    const names = Object.keys(saved.definition.actions);
    assert.deepEqual(names.sort(), ['Scope-Catch', 'Scope-Try']);
    assert.deepEqual(Object.keys(saved.definition.actions['Scope-Catch'].actions), ['Response_-_Error'], 'no nested Scope-Catch_2…');
});

test('step by step: an explicit request after completion that only offers another catch scope ends as "done"', async () => {
    // A Refine text still reaches the AI; its runaway scope is left out and the step reports the workflow complete.
    const before = afterOutline;
    await api('recommend', { feedback: 'anything else?' });
    const s = await waitFor(x => !x.busy && afterOutline > before && (!!x.pending || !!x.lastError), 'recommend end');
    assert.equal(afterOutline, before + 1, 'the engineer\'s own question is still sent');
    assert.equal(s.lastError, undefined);
    assert.equal(s.pending?.done, true, JSON.stringify(s.pending));
    assert.equal(s.pending?.recommendations.length, 0);
    assert.match(s.pending?.doneReason ?? '', /OUTLINE-EXTRA/);
});
