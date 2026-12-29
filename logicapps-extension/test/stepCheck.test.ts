/** A-3: the per-step semantic check and the bounded repair acceptance rule. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { checkStepDefinition, acceptRepair, repairRequest, repairRecommendations } from '../src/builder/stepCheck';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseRecommendations } from '../src/ai/prompts';
import type { WorkflowDoc } from '../src/builder/workflowModel';

const doc: WorkflowDoc = { kind: 'Stateful', definition: {
    contentVersion: '1.0.0.0', $schema: 'x',
    triggers: { When_a_message_is_received: { type: 'Request', kind: 'Http', inputs: {} } },
    actions: {
        Init: { type: 'InitializeVariable', inputs: { variables: [{ name: 'correlationId', type: 'string' }] }, runAfter: {} },
        Parse_Order: { type: 'ParseJson', inputs: { content: '@triggerBody()', schema: {} }, runAfter: { Init: ['Succeeded'] } },
    },
} } as any;
const reg = () => lib().registry;

test('stepCheck: known actions, variables and triggers are fine', () => {
    const d = { type: 'Compose', inputs: "@{body('Parse_Order')?['id']}-@{variables('correlationId')}-@{triggerBody()?['x']}-@{outputs('When_a_message_is_received')}" } as any;
    assert.deepEqual(checkStepDefinition(d, doc, reg(), { name: 'Compose_Id' }), []);
});

test('stepCheck: an invented action, an undeclared variable and a broken expression are findings', () => {
    const d = { type: 'Compose', inputs: { a: "@body('Parse_Orderr')", b: "@variables('nope')", c: "@concat('a', body('Parse_Order')", d: "@frobnicate('x')" } } as any;
    const f = checkStepDefinition(d, doc, reg(), { name: 'Compose_X' });
    const text = f.map(x => x.message).join('\n');
    assert.match(text, /body\('Parse_Orderr'\) refers to an action that is not in the workflow/);
    assert.match(text, /variables\('nope'\)/);
    assert.match(text, /unbalanced parentheses/);
    assert.match(text, /unknown function 'frobnicate'/);
    assert.deepEqual(new Set(f.map(x => x.kind)), new Set(['reference', 'variable', 'expression']));
});

test('stepCheck: an InitializeVariable declares its own variables; a step may refer to itself by name', () => {
    const d = { type: 'InitializeVariable', inputs: { variables: [{ name: 'total', type: 'integer', value: "@add(1, 2)" }] } } as any;
    assert.deepEqual(checkStepDefinition(d, doc, reg(), { name: 'Init_Total' }), []);
});

test('stepCheck: findings reach the recommendation as warnings', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    const [rec] = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Compose_X', definition: { type: 'Compose', inputs: "@body('Ghost')" } }] }).items, 'r');
    assert.ok(rec.warnings.some(w => /body\('Ghost'\) refers to an action that is not in the workflow/.test(w)));
});

test('acceptRepair: only the same type + operation identity, with fewer findings', () => {
    const before = { type: 'ServiceProvider', inputs: { serviceProviderConfiguration: { operationId: 'sendMessage', serviceProviderId: '/serviceProviders/serviceBus' }, parameters: { m: "@body('Ghost')" } } } as any;
    const n = checkStepDefinition(before, doc, reg(), { name: 'S' }).length;
    assert.equal(n, 1);
    const good = { definition: { ...before, inputs: { ...before.inputs, parameters: { m: "@body('Parse_Order')" } } } };
    assert.ok(acceptRepair(before, good, doc, reg(), 'S', n));
    const otherOp = { definition: { ...good.definition, inputs: { ...good.definition.inputs, serviceProviderConfiguration: { operationId: 'other', serviceProviderId: '/serviceProviders/serviceBus' } } } };
    assert.equal(acceptRepair(before, otherOp, doc, reg(), 'S', n), undefined, 'identity changed');
    assert.equal(acceptRepair(before, { definition: before }, doc, reg(), 'S', n), undefined, 'no better');
    assert.equal(acceptRepair(before, { definition: { type: 'Compose', inputs: 1 } }, doc, reg(), 'S', n), undefined, 'type changed');
    assert.equal(acceptRepair(before, 'nonsense', doc, reg(), 'S', n), undefined);
});

test('repairRequest: carries only the step, the findings and the known names', () => {
    const t = repairRequest({ name: 'S', definition: { type: 'Compose', inputs: "@body('Ghost')" } }, [{ kind: 'reference', message: "body('Ghost') refers to an action that is not in the workflow" }], doc);
    assert.match(t, /parse_order/);
    assert.match(t, /correlationid/);
    assert.ok(t.length < 1_500, `small: ${t.length}`);
});

test('repairRecommendations: a better answer replaces the definition (never its runAfter); the call budget, update names and failures are respected', async () => {
    const ghost = (extra: Record<string, unknown> = {}) => ({ type: 'Compose', inputs: "@body('Ghost')", ...extra }) as any;
    const msg = "body('Ghost') refers to an action that is not in the workflow";
    const rec = (name: string, more: Record<string, unknown> = {}) => ({ name, definition: ghost(), warnings: [msg, 'other warning'], assumptions: [] as string[], ...more }) as any;
    const fixedAnswer = { definition: { type: 'Compose', inputs: "@body('Parse_Order')", runAfter: { Ghost: ['Succeeded'] } } };
    const asked: string[] = [];
    const a = rec('Compose_A'), clean = { name: 'Clean', definition: { type: 'Compose', inputs: 1 }, warnings: [], assumptions: [] } as any, b = rec('Compose_B'), c = rec('Compose_C');
    const calls = await repairRecommendations([a, clean, b, c], doc, reg(), async (_req, label) => { asked.push(label); return fixedAnswer; }, { maxCalls: 2 });
    assert.equal(calls, 2, 'at most maxCalls; a step without findings costs nothing');
    assert.deepEqual(asked, ['Fix Compose_A (1 finding)', 'Fix Compose_B (1 finding)']);
    assert.equal(a.definition.inputs, "@body('Parse_Order')");
    assert.equal(a.definition.runAfter, undefined, 'runAfter is wired by the session, never taken from the repair answer');
    assert.deepEqual(a.warnings, ['other warning']);
    assert.ok(a.assumptions.some((x: string) => /corrected once by a repair call/.test(x)));
    assert.equal(c.definition.inputs, "@body('Ghost')", 'over the budget: unchanged');
    // An update is checked, asked and accepted under the name of the action it changes.
    const self = { name: 'New_Name', mode: 'update', targetAction: 'Parse_Order', definition: { type: 'Compose', inputs: "@{body('Parse_Order')}@{body('Ghost')}" }, warnings: [], assumptions: [] } as any;
    const labels: string[] = [];
    await repairRecommendations([self], doc, reg(), async (_r, label) => { labels.push(label); return { definition: { type: 'Compose', inputs: "@{body('Parse_Order')}" } }; }, { maxCalls: 1 });
    assert.deepEqual(labels, ['Fix Parse_Order (1 finding)']);
    assert.equal(self.definition.inputs, "@{body('Parse_Order')}");
    // A failed call keeps the findings; a cancellation is rethrown.
    const d = rec('Compose_D');
    await repairRecommendations([d], doc, reg(), async () => { throw new Error('rate limited'); }, { maxCalls: 1 });
    assert.deepEqual(d.warnings, [msg, 'other warning']);
    await assert.rejects(repairRecommendations([rec('E')], doc, reg(), async () => { throw new Error('Cancelled'); }, { maxCalls: 1 }), /Cancelled/);
});
