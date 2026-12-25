/**
 * End to end: no personal, secret or client-confidential value reaches the model — through the LLD,
 * a hand-edited workflow, refine feedback, answers, the @logicapp chat or the Copilot agent tools —
 * while the build keeps working: names come back locally and hidden workflow values return only
 * into the action they came from.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri, CancellationTokenSource, lm } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR, lib } from './helpers';
import type { SessionView } from '../src/shared/types';
import { fake, head } from './fakeCreds';

const LLD = `# LLD — Globex invoices to partner (wf-GlobexToPartner-Invoice)
Client: Globex Corporation
Author: Jane Doe
Contact: jane.doe@globex.com, +44 20 7946 0123
Source system: Teta Payroll
wb34ab8756
pan card : 12344
 567392323
## 4 Data flow
1. Receive the invoice from the Service Bus queue sbq-invoices (setting Invoice-SourceQueue), peek-lock.
   Connection: Endpoint=sb://globex-prod.servicebus.windows.net/;SharedAccessKeyName=root;SharedAccessKey=${fake.sbKey}
2. POST it to https://api.globex-partner.com/v2/invoices (setting Invoice-ApiBaseUrl).
   SFTP password: ${fake.pwSummer}  Tenant ID: 72f988bf-86f1-41af-91ab-2d7cd011db47  Firewall 10.192.2.9
   Token: ${fake.jwt}`;

/** Must never appear in anything sent to a model. */
const NEVER = ['Globex', 'globex', 'Jane Doe', 'jane.doe@globex.com', '7946 0123', 'wb34ab8756', '12344', '567392323',
    fake.sbKey, fake.pwSummer, '72f988bf-86f1-41af-91ab-2d7cd011db47', '10.192.2.9',
    head(fake.jwt.split('.')[2]), fake.pwSecret, fake.apiPw, 'ops.lead@acme.io', head(fake.anthropic, 17), 'Raj Patel'];

let root = '';
let panel: any;
let nextId = 1;
let trigger = '';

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

async function waitFor(pred: (s: SessionView) => boolean, what: string): Promise<SessionView> {
    for (let i = 0; i < 300; i++) {
        const s = await api('init') as SessionView;
        if (pred(s)) { return s; }
        await new Promise(res => setTimeout(res, 10));
    }
    throw new Error(`timed out waiting for ${what}`);
}

function assertNothingLeaked(where: string): void {
    for (const p of __test.prompts) {
        for (const v of NEVER) { assert.ok(!p.includes(v), `${where}: "${v}" reached the model`); }
    }
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-privacy-'));
    __test.workspaceRoot = root;
    __test.prompts.length = 0;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('privacy.sensitiveTerms', ['Globex']);
    __test.config.set('privacy.protectMyIdentity', false);
    __test.config.set('tokens.responseCache', false);
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    trigger = peek.name ?? '';
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('produce a BUILD OUTLINE')) {
            // The model keeps the client-name placeholder in the workflow name, as the rules allow.
            return JSON.stringify({
                summary: 'Invoices to a partner.', profile: 'A', profileReason: 'Service Bus source',
                workflows: [{ name: 'wf-[CONFIDENTIAL:TERM-01]ToPartner-Invoice', trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'] },
                    steps: [{ id: '2', title: 'POST invoice', container: 'Try', candidates: ['action.http'] }] }],
                openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Which credentials?' }],
            });
        }
        if (prompt.includes('next step IS the trigger')) {
            return JSON.stringify({ recommendations: [{ kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', title: 'Queue trigger', rationale: 'TRG-02', definition: peek.value, confidence: 'high' }] });
        }
        const hidden = /\[HIDDEN:PASSWORD-\d{2}\]/.exec(prompt)?.[0];
        if (hidden) {
            const def = JSON.parse(JSON.stringify(peek.value));
            def.inputs.parameters = { ...(def.inputs.parameters ?? {}), password: hidden };
            return JSON.stringify({ recommendations: [
                // Repeats the trigger: its own hidden value must come back.
                { kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', title: 'Keep trigger', rationale: 'x', definition: def },
                // Tries to move the hidden value into another action: it must stay hidden.
                { kind: 'action', name: 'Leak_It', container: 'Try', catalogId: 'action.compose', title: 'Leak', rationale: 'x', definition: { type: 'Compose', inputs: hidden } },
            ] });
        }
        return JSON.stringify({ done: true, doneReason: 'done', recommendations: [] });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const ctx: any = {
        globalState: mapStore(),
        secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
        subscriptions: [],
        extensionPath: path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension'),
        extensionUri: Uri.file(path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension')),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[__test.panels.length - 1];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('the stored and previewed LLD holds no sensitive value, the build values stay', async () => {
    const s = await api('addPasted', { name: 'lld.md', text: LLD }) as SessionView;
    const d = s.documents[0];
    for (const v of NEVER) { assert.ok(!d.preview.includes(v), `preview shows "${v}"`); }
    for (const keep of ['sbq-invoices', 'Invoice-SourceQueue', 'Invoice-ApiBaseUrl', 'Teta Payroll', '/v2/invoices', 'servicebus.windows.net']) {
        assert.ok(d.preview.includes(keep), `lost "${keep}"`);
    }
    assert.ok(d.redactedTotal >= 14, String(d.redactedTotal));
});

test('analysis: nothing sensitive is sent and the client name comes back locally', async () => {
    const s = await api('analyze') as SessionView;
    assertNothingLeaked('analyze');
    assert.equal(s.analysis!.workflows[0].name, 'wf-GlobexToPartner-Invoice');
});

test('hand-edited secrets, feedback and answers never reach the model; hidden values return only to their own action', async () => {
    await api('startBuilding', { index: 0 });
    await waitFor(x => !!x.pending, 'trigger recommendation');
    await api('accept', { index: 0 });
    let s = await waitFor(x => !!x.triggerName && !x.busy, 'trigger accepted');
    const def = JSON.parse(JSON.stringify((s.workflowJson.definition as any).triggers[trigger]));
    def.inputs.parameters = { ...(def.inputs.parameters ?? {}), password: fake.pwSecret };
    await api('editNode', { name: trigger, definitionText: JSON.stringify(def) });
    await api('answerQuestion', { id: 'Q1', answer: `use password ${fake.apiPw} and mail ops.lead@acme.io` });
    await api('recommend', { feedback: `ask Raj Patel; key ${fake.anthropic}` });
    s = await waitFor(x => x.pending?.recommendations.length === 2, 'recommendations with hidden values');
    assertNothingLeaked('recommend');
    const [keep, leak] = s.pending!.recommendations;
    assert.ok(JSON.stringify(keep.definition).includes(fake.pwSecret), 'the trigger got its own value back');
    assert.ok(!JSON.stringify(leak.definition).includes(fake.pwSecret), 'a hidden value never moves to another action');
    assert.match(JSON.stringify(leak.definition), /\[HIDDEN:PASSWORD-\d{2}\]/);
    assert.ok(leak.warnings.some(w => /protected/.test(w)), leak.warnings.join('; '));
    await api('dismiss');
});

test('the Copilot agent draft and the @logicapp chat are protected too', async () => {
    const draft = await __test.tools.get('logicAppBuilder_getWorkflowDraft').invoke({ input: {} }, new CancellationTokenSource().token);
    const text = draft.content[0].value as string;
    assert.ok(!text.includes(fake.pwSecret) && !/Globex/i.test(text));
    assert.match(text, /\[HIDDEN:PASSWORD-\d{2}\]/);

    const [model] = await lm.selectChatModels();
    const chunks: string[] = [];
    __test.modelReply = () => 'Use an app setting for [CONFIDENTIAL:TERM-01] — never the password itself.';
    const stream = { markdown: (x: string) => chunks.push(x), progress: () => undefined, button: () => undefined };
    await __test.participants.get('logicAppBuilder.agent').handler({ prompt: `Is ${fake.pwSummer} ok as the SFTP password for Globex at sftp.globex-partner.com?`, references: [], model }, {}, stream, new CancellationTokenSource().token);
    assertNothingLeaked('chat');
    assert.match(chunks.join(''), /app setting for Globex/, 'the configured term is restored in the streamed answer');
});

test('Hide a word protects it in every stored document at once', async () => {
    const s = await api('privacyHideTerm', { term: 'Teta' }) as SessionView;
    assert.ok(!s.documents[0].preview.includes('Teta'));
    assert.match(s.documents[0].preview, /\[CONFIDENTIAL:TERM-02\] Payroll/);
    assert.deepEqual(__test.config.get('privacy.sensitiveTerms'), ['Globex', 'Teta']);
});
