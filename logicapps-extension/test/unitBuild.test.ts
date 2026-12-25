/**
 * Full auto build in units, through the extension host: connected steps are answered by one request, the result
 * is the same workflow as step by step, and one item that does not fit is asked for alone. All data is made up.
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

const LLD = `# LLD — Sample
## 4 Data flow
4.1 Receive the item from the Service Bus queue (setting Sample-SourceQueue), peek-lock.
4.2 Build the envelope, then the summary. When there are items, build the output, otherwise build the notice.
4.3 On failure build the failure note.`;

const STEPS = [
    { id: 'S1', title: 'Build envelope', container: 'Try', candidates: ['action.compose'] },
    { id: 'S2', title: 'Build summary', container: 'Try', candidates: ['action.compose'], dependsOn: ['S1'] },
    { id: 'S3', title: 'Has_Items: branch on at least one item', container: 'Try', candidates: ['action.if'], dependsOn: ['S2'] },
    { id: 'S4', title: 'Build output', container: 'Try (If true branch)', candidates: ['action.compose'] },
    { id: 'S5', title: 'Build notice', container: 'Try (If false branch)', candidates: ['action.compose'] },
    { id: 'S6', title: 'Build failure note', container: 'Catch', candidates: ['action.compose'] },
];
const compose = (inputs: string) => ({ type: 'Compose', inputs });
const ANSWERS: Record<string, { name: string; container: string; catalogId: string; definition: unknown }> = {
    S1: { name: 'Build_Envelope', container: 'Try', catalogId: 'action.compose', definition: compose('@triggerBody()') },
    S2: { name: 'Build_Summary', container: 'Try', catalogId: 'action.compose', definition: compose("@outputs('Build_Envelope')") },
    S3: { name: 'Has_Items', container: 'Try', catalogId: 'action.if', definition: { type: 'If', expression: { and: [{ not: { equals: ["@outputs('Build_Summary')", ''] } }] }, actions: {}, else: { actions: {} } } },
    S4: { name: 'Build_Output', container: 'Has_Items', catalogId: 'action.compose', definition: compose("@outputs('Build_Summary')") },
    S5: { name: 'Build_Notice', container: 'Has_Items#else', catalogId: 'action.compose', definition: compose("@outputs('Build_Envelope')") },
    S6: { name: 'Build_Failure_Note', container: 'Catch', catalogId: 'action.compose', definition: compose("@result('Try')") },
};

let root = '';
let panel: any;
let nextId = 1;
/** Outline items asked for, one row per request, and the characters sent. */
let asked: string[][] = [];
let sent = 0;
/** An item the unit answer gets wrong. */
let wrongInUnit: string | undefined;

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

async function build(planFirst: 'auto' | 'off'): Promise<{ view: SessionView; workflow: any }> {
    asked = [];
    sent = 0;
    __test.config.set('build.planFirst', planFirst);
    await api('autoBuild', { index: 0 });
    for (let i = 0; i < 1000; i++) {
        const s = await api('init') as SessionView;
        if (s.autoRun && !s.autoRun.running) {
            assert.equal(s.autoRun.stoppedReason, undefined, JSON.stringify(s.autoRun));
            return { view: s, workflow: JSON.parse(fs.readFileSync(path.join(root, s.autoRun.results[0].saved!), 'utf8')) };
        }
        await new Promise(res => setTimeout(res, 10));
    }
    throw new Error('the run did not end');
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-unit-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('learning.judgeOnSave', false);
    __test.config.set('tokens.responseCache', false);
    __test.warningChoice = 'Build automatically';
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Sample.', workflowPlan: { count: 1, reasoning: 'One trigger in Section 4.1.', sources: ['Section 4.1'] },
                workflows: [{ name: 'wf-sample', origin: 'named', profile: 'A', profileReason: 'Service Bus queue source', skeleton: 'standard.skeleton.profileA',
                    trigger: { title: 'Queue peek-lock', lldRef: 'Section 4.1', candidates: ['trigger.serviceBus.queue.peekLock'] },
                    steps: STEPS.map(s => ({ ...s, lldRef: s.id === 'S6' ? 'Section 4.3' : 'Section 4.2' })) }],
                openQuestions: [],
            });
        }
        sent += prompt.length;
        if (prompt.includes('next step IS the trigger')) {
            asked.push(['TRIGGER']);
            return JSON.stringify({ recommendations: [{ kind: 'trigger', stepRef: 'TRIGGER', title: 'Trigger', rationale: 'LLD', confidence: 'high', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', definition: peek.value }] });
        }
        const at = prompt.lastIndexOf('=== NEXT PENDING OUTLINE ITEM');
        if (at < 0) { asked.push(['OTHER']); return JSON.stringify({ done: true, doneReason: 'All built.', recommendations: [] }); }
        const text = prompt.slice(at, prompt.indexOf('\n===', at + 5));
        const ids = STEPS.map(s => s.id).filter(id => new RegExp(`(?:^|\\W)${id}\\W[^\\n]*${STEPS.find(s => s.id === id)!.title.slice(0, 9)}`, 'm').test(text));
        asked.push(ids);
        return JSON.stringify({ recommendations: ids.map(id => ({
            kind: 'action', stepRef: id, title: id, rationale: 'LLD Section 4', confidence: 'high', ...ANSWERS[id],
            ...(ids.length > 1 && id === wrongInUnit ? { definition: compose("@outputs('Ghost')") } : {}),
        })) });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension');
    activate({
        globalState: mapStore(), workspaceState: mapStore(), subscriptions: [], extensionPath: ext, extensionUri: Uri.file(ext),
        secrets: { get: async () => undefined, store: async () => { /* */ }, delete: async () => { /* */ }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
    } as any);
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('units: fewer requests and characters than step by step, the same workflow', async t => {
    await api('addPasted', { name: 'lld.md', text: LLD });
    const a = await api('analyze') as SessionView;
    assert.equal(a.analysis?.workflows[0].steps.length, STEPS.length, a.lastError);
    const single = await build('off');
    const one = { asked, sent };
    assert.ok(one.asked.every(x => x.length === 1), `step by step: ${JSON.stringify(one.asked)}`);
    const units = await build('auto');
    t.diagnostic(`step by step ${one.asked.length} requests, ${one.sent} characters; units ${asked.length} requests, ${sent} characters: ${JSON.stringify(asked)}`);
    assert.ok(asked.length < one.asked.length, JSON.stringify(asked));
    assert.ok(sent < one.sent, `${sent} < ${one.sent}`);
    assert.deepEqual(units.workflow.definition, single.workflow.definition, 'the same workflow');
    const branch = units.workflow.definition.actions.Try.actions.Has_Items;
    assert.ok(branch.actions.Build_Output, 'true branch');
    assert.ok(branch.else.actions.Build_Notice, 'false branch');
    assert.ok(units.workflow.definition.actions.Catch.actions.Build_Failure_Note, 'Catch');
    const used = units.view.autoRun!.results[0].usage!;
    assert.equal(used.requests, asked.length, 'the build total counts every request');
    assert.ok(used.inputTokens > 0 && used.extra === 0, JSON.stringify(used));
});

test('units: an item that does not fit is asked for alone; the rest of the unit is kept', async () => {
    wrongInUnit = 'S2';
    __test.config.set('build.repairFindings', false);
    try {
        const { workflow, view } = await build('auto');
        assert.deepEqual(asked.filter(x => x.includes('S2')).at(-1), ['S2'], JSON.stringify(asked));
        assert.equal(asked.filter(x => x.includes('S1')).length, 1, 'S1 was not asked for again');
        assert.equal(asked.filter(x => x.includes('S3')).length, 1, 'S3 was not asked for again');
        assert.equal(workflow.definition.actions.Try.actions.Build_Summary.inputs, "@outputs('Build_Envelope')");
        assert.equal(view.autoRun!.results[0].usage!.extra, 1, 'counted as a repeated ask');
    } finally {
        wrongInUnit = undefined;
        __test.config.delete('build.repairFindings');
    }
});
