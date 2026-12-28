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

const outline = (steps: OutlineStep[]): OutlineWorkflow => ({ name: 'PL_Sample', trigger: { title: 't', candidates: [], status: 'accepted' }, steps }) as unknown as OutlineWorkflow;
const base: PlaceContext = { containers: [{ id: '$root', label: 'Pipeline (top level)' }] as PlaceContext['containers'], stepActions: {} };

/** A sequence with a branch, both sides filled, then a loop with a branch of its own. */
const sample = () => outline([
    step('S1', '$root', 'action.setVariable'), step('S2', '$root', 'action.setVariable'), step('S3', '$root', 'action.lookup'),
    step('S4', 'Pipeline', 'action.setVariable'), step('S5', '$root', 'action.webActivity'), step('S6', '$root', 'action.ifCondition', 'HasTargets: branch on at least one target'),
    step('S7', 'HasTargets (true branch)', 'action.setVariable'), step('S8', 'HasTargets (true branch)', 'action.copy'), step('S9', 'HasTargets (true branch)', 'action.setVariable'),
    step('S10', 'HasTargets (true branch)', 'action.setVariable'), step('S11', 'HasTargets (true branch)', 'action.webActivity'), step('S12', 'HasTargets (true branch)', 'action.setVariable'),
    step('S13', 'HasTargets (false branch)', 'action.webActivity'), step('S14', 'HasTargets (false branch)', 'action.fail'),
    step('S15', '$root', 'action.filter'), step('S16', '$root', 'action.setVariable'), step('S17', '$root', 'action.forEach', 'Load_Tables: for each table'),
    step('S18', 'Load_Tables', 'action.copy'), step('S19', 'Load_Tables', 'action.storedProcedure'), step('S20', '$root', 'action.fail'),
]);

test('splitBranch: the ways an outline names a branch', () => {
    assert.deepEqual(splitBranch('Check_Rows (true branch)'), { base: 'Check_Rows', branch: '' });
    assert.deepEqual(splitBranch('Check_Rows (If false branch)'), { base: 'Check_Rows', branch: 'else' });
    assert.deepEqual(splitBranch('HasTargets - false'), { base: 'HasTargets', branch: 'else' });
    assert.deepEqual(splitBranch('Route (case: orders)'), { base: 'Route', branch: 'case:orders' });
    assert.equal(splitBranch('$root'), undefined);
    assert.equal(splitBranch('Load_Tables'), undefined);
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
        step('S1', '$root', 'action.setVariable'), step('S2', '$root', 'action.setVariable'), step('S3', '$root', ''), step('S4', 'Somewhere else', 'action.setVariable'),
        step('S5', '$root', 'action.setVariable', 'x', { stale: 'the LLD changed' }), step('S6', '$root', 'action.setVariable'), step('S7', '$root', 'action.setVariable', 'done', { status: 'done' }),
    ]);
    const blocked = blockedSteps([{ id: 'Q1', severity: 'BLOCKER', question: '?', step: 'S6', workflow: 'PL_Sample' }, { id: 'Q2', severity: 'BLOCKER', question: '?', step: 'S1', workflow: 'PL_Sample', answer: 'yes' }] as never, 'PL_Sample');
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
    const item = { container: 'Check#else', runAfter: { Check: ['SUCCEEDED'] }, definition: { value: "@{activity('Check').output.id}", note: 'Check the order', other: "@activity('Check_2').output" } };
    assert.deepEqual(renameReferences(item, 'Check', 'Check_1'), {
        container: 'Check_1#else', runAfter: { Check_1: ['SUCCEEDED'] }, definition: { value: "@{activity('Check_1').output.id}", note: 'Check the order', other: "@activity('Check_2').output" },
    });
});

test('correction: a small request with the finding; the answer counts only for the same kind of step', () => {
    const before = { type: 'WebActivity', typeProperties: { method: 'POST', url: 'https://example.test' } };
    const text = correctionRequest({
        workflow: 'PL_Sample', step: { id: 'S3', title: 'Post' }, name: 'Post', container: '$root', siblings: [{ name: 'Set_A', type: 'SetVariable', runAfter: [] }],
        definition: before, findings: ['Reads "Later" (REF-ORDER)'], facts: ['method = POST'], actions: ['Set_A'], variables: ['A'],
    });
    assert.match(text, /REF-ORDER/);
    assert.match(text, /ACTIVITIES IN THE PIPELINE[^\n]*Set_A/);
    assert.ok(text.length < 3_000, `${text.length} chars`);
    assert.deepEqual(readCorrection({ definition: before, placement: { mode: 'after', with: ['Set_A'] } }, before)?.placement, { mode: 'after', with: ['Set_A'] });
    assert.equal(readCorrection({ definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } }, before), undefined, 'another type');
    assert.equal(readCorrection('nonsense', before), undefined);
});

test('correction: another source or sink is another step, another table or name is not', () => {
    const copy = (source: string, table: string) => ({ type: 'Copy', typeProperties: { source: { type: source, sqlReaderQuery: `SELECT * FROM ${table}` }, sink: { type: 'ParquetSink' } }, inputs: [{ referenceName: `DS_${table}`, type: 'DatasetReference' }] });
    assert.equal(readCorrection({ definition: copy('AzureSqlSource', 'Lines') }, copy('AzureSqlSource', 'Orders'))?.definition.type, 'Copy');
    assert.equal(readCorrection({ definition: copy('OracleSource', 'Orders') }, copy('AzureSqlSource', 'Orders')), undefined);
});

test('rebuild from the catalog happens only when nothing is lost', () => {
    const p = assemblyPlan(lib(), 'action.webActivity') as AssemblyPlan;
    assert.equal(typeof p, 'object');
    const def = { type: 'WebActivity', typeProperties: { url: '@pipeline().globalParameters.Sample_Url', method: 'POST', body: { id: "@activity('Build').output.id" } }, policy: { timeout: '0.00:10:00', retry: 2, retryIntervalInSeconds: 30 } };
    assert.deepEqual(rebuildFromDefinition(p, def as never).lost, []);
    assert.ok(rebuildFromDefinition(p, def as never).result);
    const via = rebuildFromDefinition(p, { ...def, typeProperties: { ...def.typeProperties, connectVia: { referenceName: 'IR_Self', type: 'IntegrationRuntimeReference' } } } as never);
    assert.deepEqual(via.lost, [], 'the integration runtime is part of the catalog entry');
    assert.match(JSON.stringify(via.result), /"referenceName":"IR_Self"/);
    const extra = rebuildFromDefinition(p, { ...def, typeProperties: { ...def.typeProperties, turnOffAsync: true } } as never);
    assert.equal(extra.result, undefined, 'kept as the model wrote it');
    assert.ok(extra.lost.some(x => x.includes('turnOffAsync')), extra.lost.join(', '));
    assert.equal(rebuildFromDefinition(p, { ...def, type: 'WebHook' } as never).result, undefined, 'another type is never rebuilt');
});

test('repair: hidden values are masked in the request and put back into the answer', async () => {
    const set = (value: string) => ({ type: 'SetVariable', typeProperties: { variableName: 'A', value } });
    const doc = { kind: 'Pipeline', definition: { variables: { A: { type: 'String' } }, triggers: {}, actions: { Build: { ...set('x'), runAfter: {} } } } } as never;
    const rec = { name: 'Post', kind: 'action', mode: 'add', definition: set("@concat('HIDDEN-VALUE', activity('Ghost').output)"), warnings: ["activity('Ghost') refers to an activity that is not in the pipeline"], assumptions: [], todos: [] };
    let sent = '';
    await repairRecommendations([rec] as never, doc, lib().registry, async request => {
        sent = request;
        return { definition: set("@concat('[MASK]', activity('Build').output)") };
    }, {
        maxCalls: 1,
        protect: (_n: string, d: unknown) => ({ definition: JSON.parse(JSON.stringify(d).replace('HIDDEN-VALUE', '[MASK]')), restore: (v: unknown) => JSON.parse(JSON.stringify(v).replace('[MASK]', 'HIDDEN-VALUE')) }),
    } as never);
    assert.ok(sent, 'one request was made');
    assert.doesNotMatch(sent, /HIDDEN-VALUE/);
    assert.equal(rec.definition.typeProperties.value, "@concat('HIDDEN-VALUE', activity('Build').output)");
});
