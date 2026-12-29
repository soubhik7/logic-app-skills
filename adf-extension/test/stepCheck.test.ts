/** A-3: the per-step semantic check and the bounded repair acceptance rule. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { checkStepDefinition, acceptRepair, repairRequest, repairRecommendations } from '../src/builder/stepCheck';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseRecommendations } from '../src/ai/prompts';
import type { WorkflowDoc } from '../src/builder/workflowModel';

const doc: WorkflowDoc = { kind: 'Pipeline', definition: {
    parameters: {}, variables: { correlationId: { type: 'String' } },
    triggers: { TR_Daily: { type: 'ScheduleTrigger', typeProperties: { recurrence: { frequency: 'Day', interval: 1 } } } },
    actions: {
        Init: { type: 'SetVariable', typeProperties: { variableName: 'correlationId', value: 'x' }, runAfter: {} },
        Parse_Order: { type: 'WebActivity', typeProperties: { url: '@pipeline().globalParameters.Orders_ApiBaseUrl', method: 'GET' }, runAfter: { Init: ['SUCCEEDED'] } },
    },
} } as any;
const reg = () => lib().registry;
const setVar = (value: unknown, extra: Record<string, unknown> = {}) => ({ type: 'SetVariable', typeProperties: { variableName: 'correlationId', value }, ...extra }) as any;

test('stepCheck: known activities and variables are fine', () => {
    const d = setVar("@concat(activity('Parse_Order').output.id, '-', variables('correlationId'), '-', pipeline().parameters.X)");
    assert.deepEqual(checkStepDefinition(d, doc, reg(), { name: 'Set_Id' }), []);
});

test('stepCheck: an invented activity, an undeclared variable and a broken expression are findings', () => {
    const d = { type: 'Wait', typeProperties: { a: "@activity('Parse_Orderr').output", b: "@variables('nope')", c: "@concat('a', activity('Parse_Order').output.id", d: "@frobnicate('x')" } } as any;
    const f = checkStepDefinition(d, doc, reg(), { name: 'Wait_X' });
    const text = f.map(x => x.message).join('\n');
    assert.match(text, /activity\('Parse_Orderr'\) refers to an activity that is not in the pipeline/);
    assert.match(text, /variables\('nope'\)/);
    assert.match(text, /unbalanced parentheses/);
    assert.match(text, /unknown function 'frobnicate'/);
    assert.deepEqual(new Set(f.map(x => x.kind)), new Set(['reference', 'variable', 'expression']));
});

test('stepCheck: a step may refer to itself by name; a plain value has no findings', () => {
    assert.deepEqual(checkStepDefinition({ type: 'Wait', typeProperties: { waitTimeInSeconds: "@activity('Self').output.n" } } as any, doc, reg(), { name: 'Self' }), []);
    assert.deepEqual(checkStepDefinition(setVar('total'), doc, reg(), { name: 'Set_Total' }), []);
});

test('stepCheck: findings reach the recommendation as warnings', () => {
    const s = new BuilderSession(newSessionData('DataFactory'));
    const [rec] = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Set_X', definition: setVar("@activity('Ghost').output.id") }] }).items, 'r');
    assert.ok(rec.warnings.some(w => /activity\('Ghost'\) refers to an activity that is not in the pipeline/.test(w)));
});

test('acceptRepair: only the same type, with fewer findings', () => {
    const before = { type: 'WebActivity', typeProperties: { url: "@activity('Ghost').output.u", method: 'GET' } } as any;
    const n = checkStepDefinition(before, doc, reg(), { name: 'S' }).length;
    assert.equal(n, 1);
    const good = { definition: { ...before, typeProperties: { ...before.typeProperties, url: "@activity('Parse_Order').output.u" } } };
    assert.ok(acceptRepair(before, good, doc, reg(), 'S', n));
    assert.equal(acceptRepair(before, { definition: before }, doc, reg(), 'S', n), undefined, 'no better');
    assert.equal(acceptRepair(before, { definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } }, doc, reg(), 'S', n), undefined, 'type changed');
    assert.equal(acceptRepair(before, 'nonsense', doc, reg(), 'S', n), undefined);
});

test('repairRequest: carries only the step, the findings and the known names', () => {
    const t = repairRequest({ name: 'S', definition: setVar("@activity('Ghost').output.id") }, [{ kind: 'reference', message: "activity('Ghost') refers to an activity that is not in the pipeline" }], doc);
    assert.match(t, /parse_order/);
    assert.match(t, /correlationid/);
    assert.ok(t.length < 1_500, `small: ${t.length}`);
});

test('repairRecommendations: a better answer replaces the definition (never its runAfter); the call budget, update names and failures are respected', async () => {
    const ghost = (extra: Record<string, unknown> = {}) => setVar("@activity('Ghost').output.id", extra);
    const msg = "activity('Ghost') refers to an activity that is not in the pipeline";
    const rec = (name: string, more: Record<string, unknown> = {}) => ({ name, definition: ghost(), warnings: [msg, 'other warning'], assumptions: [] as string[], ...more }) as any;
    const fixedAnswer = { definition: setVar("@activity('Parse_Order').output.id", { runAfter: { Ghost: ['SUCCEEDED'] } }) };
    const asked: string[] = [];
    const a = rec('Set_A'), clean = { name: 'Clean', definition: setVar('1'), warnings: [], assumptions: [] } as any, b = rec('Set_B'), c = rec('Set_C');
    const calls = await repairRecommendations([a, clean, b, c], doc, reg(), async (_req, label) => { asked.push(label); return fixedAnswer; }, { maxCalls: 2 });
    assert.equal(calls, 2, 'at most maxCalls; a step without findings costs nothing');
    assert.deepEqual(asked, ['Fix Set_A (1 finding)', 'Fix Set_B (1 finding)']);
    assert.equal(a.definition.typeProperties.value, "@activity('Parse_Order').output.id");
    assert.equal(a.definition.runAfter, undefined, 'runAfter is wired by the session, never taken from the repair answer');
    assert.deepEqual(a.warnings, ['other warning']);
    assert.ok(a.assumptions.some((x: string) => /corrected once by a repair call/.test(x)));
    assert.equal(c.definition.typeProperties.value, "@activity('Ghost').output.id", 'over the budget: unchanged');
    // An update is checked, asked and accepted under the name of the action it changes.
    const self = { name: 'New_Name', mode: 'update', targetAction: 'Parse_Order', definition: setVar("@concat(activity('Parse_Order').output.id, activity('Ghost').output.id)"), warnings: [], assumptions: [] } as any;
    const labels: string[] = [];
    await repairRecommendations([self], doc, reg(), async (_r, label) => { labels.push(label); return { definition: setVar("@activity('Parse_Order').output.id") }; }, { maxCalls: 1 });
    assert.deepEqual(labels, ['Fix Parse_Order (1 finding)']);
    assert.equal(self.definition.typeProperties.value, "@activity('Parse_Order').output.id");
    // A failed call keeps the findings; a cancellation is rethrown.
    const d = rec('Set_D');
    await repairRecommendations([d], doc, reg(), async () => { throw new Error('rate limited'); }, { maxCalls: 1 });
    assert.deepEqual(d.warnings, [msg, 'other warning']);
    await assert.rejects(repairRecommendations([rec('E')], doc, reg(), async () => { throw new Error('Cancelled'); }, { maxCalls: 1 }), /Cancelled/);
});
