/**
 * Build units, the small correction request and the lossless rebuild. All data is made up.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { MAX_UNIT_STEPS, blockedSteps, deriveUnits, placeOf, placeText, renameReferences, splitBranch, type PlaceContext } from '../src/builder/units';
import { correctionRequest, readCorrection } from '../src/builder/stepFix';
import { assemblyPlan, rebuildFromDefinition, type AssemblyPlan } from '../src/builder/assemble';
import { repairRecommendations } from '../src/builder/stepCheck';
import type { OutlineStep, OutlineWorkflow } from '../src/shared/types';

const step = (id: string, container: string | undefined, entry: string, title = `Step ${id}`, extra: Partial<OutlineStep> = {}): OutlineStep =>
    ({ id, title, container, candidates: entry ? [entry] : [], status: 'pending', ...extra }) as OutlineStep;

const outline = (steps: OutlineStep[]): OutlineWorkflow => ({ name: 'wf-sample', trigger: { title: 't', candidates: [], status: 'accepted' }, steps }) as unknown as OutlineWorkflow;
const base: PlaceContext = { containers: [{ id: '$root', label: 'Workflow' }, { id: 'Try', label: 'Try' }, { id: 'Catch', label: 'Catch' }] as PlaceContext['containers'], stepActions: {} };

/** Try with a branch, both sides filled, then Catch with a branch of its own. */
const sample = () => outline([
    step('S1', 'Try', 'action.setVariable'), step('S2', 'Try', 'action.setVariable'), step('S3', 'Try', 'action.http'),
    step('S4', 'Try', 'action.compose'), step('S5', 'Try', 'action.http'), step('S6', 'Try', 'action.if', 'HasTargets: branch on at least one target'),
    step('S7', 'Try (If true branch)', 'action.setVariable'), step('S8', 'Try (If true branch)', 'action.xslt'), step('S9', 'Try (If true branch)', 'action.setVariable'),
    step('S10', 'Try (If true branch)', 'action.compose'), step('S11', 'Try (If true branch)', 'action.http'), step('S12', 'Try (If true branch)', 'action.compose'),
    step('S13', 'Try (If false branch)', 'action.http'), step('S14', 'Try (If false branch)', 'action.terminate'),
    step('S15', 'Catch', 'action.query'), step('S16', 'Catch', 'action.select'), step('S17', 'Catch', 'action.if', 'IsRecoverable'),
    step('S18', 'Catch (If false branch)', 'action.compose'), step('S19', 'Catch (If true branch)', 'action.compose'), step('S20', 'Catch', 'action.terminate'),
]);

test('splitBranch: the ways an outline names a branch', () => {
    assert.deepEqual(splitBranch('Try (If true branch)'), { base: 'Try', branch: '' });
    assert.deepEqual(splitBranch('Try (If false branch)'), { base: 'Try', branch: 'else' });
    assert.deepEqual(splitBranch('HasTargets - false'), { base: 'HasTargets', branch: 'else' });
    assert.deepEqual(splitBranch('Route (case: orders)'), { base: 'Route', branch: 'case:orders' });
    assert.equal(splitBranch('Try'), undefined);
    assert.equal(splitBranch('Catch'), undefined);
});

test('deriveUnits: every pending step is in exactly one unit, in order, and no unit is too large', () => {
    const o = sample();
    const units = deriveUnits(o, base);
    assert.deepEqual(units.flatMap(u => u.steps.map(s => s.id)), o.steps.map(s => s.id));
    assert.ok(units.every(u => u.steps.length <= MAX_UNIT_STEPS));
    assert.ok(units.every(u => !u.alone), JSON.stringify(units.map(u => u.alone)));
    assert.ok(units.length <= 6, `far fewer requests than ${o.steps.length} steps: ${units.map(u => u.steps.map(s => s.id).join(',')).join(' | ')}`);
    assert.deepEqual(units[0].steps.map(s => s.id), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
});

test('deriveUnits: a blocked, stale, unbuildable or unexplained step is asked for on its own', () => {
    const o = outline([
        step('S1', 'Try', 'action.compose'), step('S2', 'Try', 'action.compose'), step('S3', 'Try', ''), step('S4', 'Somewhere else', 'action.compose'),
        step('S5', 'Try', 'action.compose', 'x', { stale: 'the LLD changed' }), step('S6', 'Try', 'action.compose'), step('S7', 'Try', 'action.compose', 'done', { status: 'done' }),
    ]);
    const blocked = blockedSteps([{ id: 'Q1', severity: 'BLOCKER', question: '?', step: 'S6', workflow: 'wf-sample' }, { id: 'Q2', severity: 'BLOCKER', question: '?', step: 'S1', workflow: 'wf-sample', answer: 'yes' }] as never, 'wf-sample');
    assert.deepEqual([...blocked], ['S6'], 'an answered question blocks nothing');
    const units = deriveUnits(o, { ...base, blocked });
    assert.deepEqual(units.map(u => u.steps.map(s => s.id)), [['S1', 'S2'], ['S3'], ['S4'], ['S5'], ['S6']]);
    assert.deepEqual(units.map(u => !!u.alone), [false, true, true, true, true]);
});

test('placeOf: a branch is the real container once the If exists, and the item that creates it before that', () => {
    const o = sample();
    const s13 = o.steps.find(s => s.id === 'S13')!;
    assert.deepEqual(placeOf(o, s13, base), { by: 'S6', branch: 'else' });
    assert.match(placeText(placeOf(o, s13, base))!, /<name of your S6 item>#else/);
    o.steps.find(s => s.id === 'S6')!.status = 'done';
    const built: PlaceContext = { containers: [...base.containers, { id: 'HasTargets', label: 'HasTargets', owner: 'HasTargets' }, { id: 'HasTargets#else', label: 'HasTargets else', owner: 'HasTargets' }] as PlaceContext['containers'], stepActions: { S6: 'HasTargets' } };
    assert.equal(placeOf(o, s13, built)?.id, 'HasTargets#else');
    assert.equal(placeOf(o, o.steps.find(s => s.id === 'S7')!, built)?.id, 'HasTargets');
});

test('renameReferences: expressions, containers and keys follow the new name; other text does not', () => {
    const item = { container: 'Check#else', runAfter: { Check: ['SUCCEEDED'] }, definition: { inputs: "@{body('Check')?['id']}", note: 'Check the order', other: "@body('Check_2')" } };
    assert.deepEqual(renameReferences(item, 'Check', 'Check_1'), {
        container: 'Check_1#else', runAfter: { Check_1: ['SUCCEEDED'] }, definition: { inputs: "@{body('Check_1')?['id']}", note: 'Check the order', other: "@body('Check_2')" },
    });
});

test('correction: a small request with the finding; the answer counts only for the same kind of step', () => {
    const before = { type: 'Http', inputs: { method: 'POST', uri: 'https://example.test' } };
    const text = correctionRequest({
        workflow: 'wf-sample', step: { id: 'S3', title: 'Post' }, name: 'Post', container: 'Try', siblings: [{ name: 'Set_A', type: 'SetVariable', runAfter: [] }],
        definition: before, findings: ['Reads "Later" (REF-ORDER)'], facts: ['method = POST'], actions: ['Set_A'], variables: ['A'],
    });
    assert.match(text, /REF-ORDER/);
    assert.match(text, /ACTIONS IN THE WORKFLOW[^\n]*Set_A/);
    assert.ok(text.length < 3_000, `${text.length} chars`);
    assert.deepEqual(readCorrection({ definition: before, placement: { mode: 'after', with: ['Set_A'] } }, before)?.placement, { mode: 'after', with: ['Set_A'] });
    assert.equal(readCorrection({ definition: { type: 'Compose', inputs: 1 } }, before), undefined, 'another type');
    assert.equal(readCorrection('nonsense', before), undefined);
});

test('rebuild from the catalog happens only when nothing is lost', () => {
    const p = assemblyPlan(lib(), 'op.serviceBus.sendMessage') as AssemblyPlan;
    assert.equal(typeof p, 'object');
    const def = { type: 'ServiceProvider', inputs: {
        parameters: { entityName: "@appsetting('Sample-Queue')", message: { contentData: "@body('Build')", contentType: 'application/json' } },
        serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'sendMessage', serviceProviderId: '/serviceProviders/serviceBus' },
    } };
    assert.deepEqual(rebuildFromDefinition(p, def as never).lost, []);
    assert.ok(rebuildFromDefinition(p, def as never).result);
    const extra = rebuildFromDefinition(p, { ...def, trackedProperties: { orderId: "@body('Build')?['id']" } } as never);
    assert.equal(extra.result, undefined, 'kept as the model wrote it');
    assert.ok(extra.lost.some(x => x.startsWith('trackedProperties')), extra.lost.join(', '));
    const other = { ...def, inputs: { ...def.inputs, serviceProviderConfiguration: { ...def.inputs.serviceProviderConfiguration, operationId: 'somethingElse' } } };
    assert.equal(rebuildFromDefinition(p, other as never).result, undefined, 'another operation is never rebuilt');
});

test('repair: hidden values are masked in the request and put back into the answer', async () => {
    const doc = { kind: 'Stateful', definition: { triggers: {}, actions: { Build: { type: 'Compose', inputs: 1, runAfter: {} } } } } as never;
    const rec = { name: 'Post', kind: 'action', mode: 'add', definition: { type: 'Compose', inputs: { a: 'HIDDEN-VALUE', b: "@body('Ghost')" } }, warnings: ["body('Ghost') refers to an action that is not in the workflow"], assumptions: [], todos: [] };
    let sent = '';
    await repairRecommendations([rec] as never, doc, lib().registry, async request => {
        sent = request;
        return { definition: { type: 'Compose', inputs: { a: '[MASK]', b: "@body('Build')" } } };
    }, {
        maxCalls: 1,
        protect: (_n: string, d: unknown) => ({ definition: JSON.parse(JSON.stringify(d).replace('HIDDEN-VALUE', '[MASK]')), restore: (v: unknown) => JSON.parse(JSON.stringify(v).replace('[MASK]', 'HIDDEN-VALUE')) }),
    } as never);
    assert.ok(sent, 'one request was made');
    assert.doesNotMatch(sent, /HIDDEN-VALUE/);
    assert.deepEqual(rec.definition.inputs, { a: 'HIDDEN-VALUE', b: "@body('Build')" });
});
