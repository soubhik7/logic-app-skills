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
4.1 Run every night at 02:00 UTC.
4.2 Get the envelope from the partner API (global parameter Sample_ApiUrl), then set the summary. When there is a summary, set the output, otherwise set the notice.
4.3 When an activity fails, set the failure note and end the run as Failed with code SAMPLE_FAILED.`;

const STEPS = [
    { id: 'S1', title: 'Get envelope', container: '$root', candidates: ['action.webActivity'] },
    { id: 'S2', title: 'Set summary', container: '$root', candidates: ['action.setVariable'], dependsOn: ['S1'] },
    { id: 'S3', title: 'Has_Items: branch on a summary', container: '$root', candidates: ['action.ifCondition'], dependsOn: ['S2'] },
    { id: 'S4', title: 'Set output', container: 'Has_Items (true branch)', candidates: ['action.setVariable'] },
    { id: 'S5', title: 'Set notice', container: 'Has_Items (false branch)', candidates: ['action.setVariable'] },
    { id: 'S6', title: 'Set failure note', container: '$root', candidates: ['action.setVariable'], dependsOn: ['S3'] },
    { id: 'S7', title: 'Fail the run', container: '$root', candidates: ['action.fail'], dependsOn: ['S6'] },
];
const set = (variableName: string, value: string) => ({ type: 'SetVariable', typeProperties: { variableName, value } });
const FAIL = { name: 'Fail_Run', container: '$root', catalogId: 'action.fail', runAfter: { Set_Failure_Note: ['COMPLETED'] }, definition: { type: 'Fail', typeProperties: { message: "@variables('Note')", errorCode: 'SAMPLE_FAILED' } } };
const ANSWERS: Record<string, { name: string; container: string; catalogId: string; definition: unknown; runAfter?: Record<string, string[]> }> = {
    S1: { name: 'Get_Envelope', container: '$root', catalogId: 'action.webActivity', definition: { type: 'WebActivity', typeProperties: { url: '@pipeline().globalParameters.Sample_ApiUrl', method: 'GET' }, policy: { timeout: '0.00:10:00', retry: 2, retryIntervalInSeconds: 30 } } },
    S2: { name: 'Set_Summary', container: '$root', catalogId: 'action.setVariable', definition: set('Summary', "@string(activity('Get_Envelope').output.summary)") },
    S3: { name: 'Has_Items', container: '$root', catalogId: 'action.ifCondition', definition: { type: 'IfCondition', typeProperties: { expression: { value: "@greater(length(variables('Summary')), 0)", type: 'Expression' } }, actions: {}, else: { actions: {} } } },
    S4: { name: 'Set_Output', container: 'Has_Items', catalogId: 'action.setVariable', definition: set('Output', "@variables('Summary')") },
    S5: { name: 'Set_Notice', container: 'Has_Items#else', catalogId: 'action.setVariable', definition: set('Notice', "@string(activity('Get_Envelope').output.notice)") },
    S6: { name: 'Set_Failure_Note', container: '$root', catalogId: 'action.setVariable', runAfter: { Has_Items: ['FAILED', 'SKIPPED'] }, definition: set('Note', "@concat('Run ', pipeline().RunId, ' failed')") },
    S7: FAIL,
    // The step the tool adds itself when the design has no S7.
    'S1-F': FAIL,
};

let root = '';
let panel: any;
let nextId = 1;
/** Outline items asked for, one row per request, and the characters sent. */
let asked: string[][] = [];
let sent = 0;
/** False: the design forgets to end the failure path in a Fail activity. */
let withFail = true;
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
    const sched = lib().codeViewObject('trigger.schedule')!;
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Sample.', workflowPlan: { count: 1, reasoning: 'One trigger in Section 4.1.', sources: ['Section 4.1'] },
                workflows: [{ name: 'PL_Sample', origin: 'named', profile: 'A', profileReason: 'Scheduled batch', skeleton: 'standard.skeleton.profileA.batch',
                    trigger: { title: 'Nightly schedule', lldRef: 'Section 4.1', candidates: ['trigger.schedule'] },
                    steps: STEPS.filter(s => withFail || s.id !== 'S7').map(s => ({ ...s, lldRef: s.id > 'S5' ? 'Section 4.3' : 'Section 4.2' })) }],
                openQuestions: [],
            });
        }
        sent += prompt.length;
        if (prompt.includes('next step IS the trigger')) {
            asked.push(['TRIGGER']);
            return JSON.stringify({ recommendations: [{ kind: 'trigger', stepRef: 'TRIGGER', title: 'Trigger', rationale: 'LLD', confidence: 'high', name: sched.name, catalogId: 'trigger.schedule', definition: sched.value }] });
        }
        const at = prompt.lastIndexOf('=== NEXT PENDING OUTLINE ITEM');
        if (at < 0) { asked.push(['OTHER']); return JSON.stringify({ done: true, doneReason: 'All built.', recommendations: [] }); }
        const text = prompt.slice(at, prompt.indexOf('\n===', at + 5));
        const ids = [...text.matchAll(/^(S\d(?:-F)?): /gm)].map(m => m[1]).filter(id => ANSWERS[id]);
        asked.push(ids);
        return JSON.stringify({ recommendations: ids.map(id => ({
            kind: 'action', stepRef: id, title: id, rationale: 'LLD Section 4', confidence: 'high', ...ANSWERS[id],
            ...(ids.length > 1 && id === wrongInUnit ? { definition: set('Summary', "@string(activity('Ghost').output)") } : {}),
        })) });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'adf-extension');
    activate({
        globalState: mapStore(), workspaceState: mapStore(), subscriptions: [], extensionPath: ext, extensionUri: Uri.file(ext),
        secrets: { get: async () => undefined, store: async () => { /* */ }, delete: async () => { /* */ }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
    } as any);
    __test.commands.get('adfBuilder.open')!();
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
    assert.deepEqual(units.workflow.properties, single.workflow.properties, 'the same pipeline');
    const activities = units.workflow.properties.activities as any[];
    assert.deepEqual(activities.map(x => x.name), ['Get_Envelope', 'Set_Summary', 'Has_Items', 'Set_Failure_Note', 'Fail_Run']);
    assert.deepEqual(activities.at(-2).dependsOn, [{ activity: 'Has_Items', dependencyConditions: ['Failed', 'Skipped'] }], 'one handler behind the sequence');
    const branch = activities.find(x => x.name === 'Has_Items').typeProperties;
    assert.deepEqual(branch.ifTrueActivities.map((x: any) => x.name), ['Set_Output'], 'true branch');
    assert.deepEqual(branch.ifFalseActivities.map((x: any) => x.name), ['Set_Notice'], 'false branch');
    for (const v of ['Summary', 'Output', 'Notice', 'Note']) { assert.equal(units.workflow.properties.variables[v]?.type, 'String', `variable ${v} is declared by the tool`); }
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
        assert.equal(workflow.properties.activities.find((x: any) => x.name === 'Set_Summary').typeProperties.value.value, "@string(activity('Get_Envelope').output.summary)");
        assert.equal(view.autoRun!.results[0].usage!.extra, 1, 'counted as a repeated ask');
    } finally {
        wrongInUnit = undefined;
        __test.config.delete('build.repairFindings');
    }
});

test('a failure path without a Fail activity: the tool adds the step, so the run does not end as Succeeded', async () => {
    withFail = false;
    try {
        const a = await api('analyze', { fresh: true }) as SessionView;
        assert.ok(!a.analysis!.workflows[0].steps.some(x => x.id === 'S7' && !x.kept), a.lastError);
        const { workflow, view } = await build('auto');
        assert.deepEqual(asked.at(-1), ['S1-F'], JSON.stringify(asked));
        assert.equal(workflow.properties.activities.at(-1).type, 'Fail');
        assert.deepEqual(workflow.properties.activities.at(-1).dependsOn, [{ activity: 'Set_Failure_Note', dependencyConditions: ['Completed'] }]);
        assert.ok(!view.issues.some(i => i.rule === 'ERR-03'), JSON.stringify(view.issues));
        assert.match(view.analysis!.workflows[0].steps.find(x => x.id === 'S1-F')!.title, /End the run as Failed/);
    } finally { withFail = true; }
});
