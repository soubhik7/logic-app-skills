import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { renameAction, moveAction, parseWorkflowText, parseNodesText, findAction, clone, type WorkflowDoc, type JsonObject } from '../src/builder/workflowModel';
import { ObservationRecorder } from '../src/learning/recorder';
import { criterionTargets } from '../src/shared/judgeTargets';
import type { AcceptedStep } from '../src/shared/types';

function wf(): WorkflowDoc {
    return clone({
        definition: {
            $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
            contentVersion: '1.0.0.0',
            triggers: { Recurrence: { type: 'Recurrence', recurrence: { frequency: 'Hour', interval: 1 } } },
            actions: {
                Try: {
                    type: 'Scope',
                    actions: {
                        Get_Item: { type: 'Http', inputs: { method: 'GET', uri: "@appsetting('Api-Url')" }, runAfter: {} },
                        Compose_Body: { type: 'Compose', inputs: "@activity('Get_Item').output", runAfter: { Get_Item: ['SUCCEEDED'] } },
                        Upsert_Item: { type: 'ServiceProvider', inputs: { parameters: { item: "@{activity('Compose_Body').output}" }, serviceProviderConfiguration: { connectionName: 'Cosmos', operationId: 'CreateOrUpdateDocument', serviceProviderId: '/serviceProviders/AzureCosmosDB' } }, runAfter: { Compose_Body: ['SUCCEEDED'] } },
                    },
                    runAfter: {},
                },
                Catch: { type: 'Scope', actions: {}, runAfter: { Try: ['FAILED', 'TIMEDOUT'] } },
            },
            outputs: {},
        },
        kind: 'Stateful',
    } as unknown as WorkflowDoc);
}

function step(p: Partial<AcceptedStep>): AcceptedStep {
    return { seq: 1, name: 'X', kind: 'action', mode: 'add', type: 'Http', containerId: 'Try', title: 'step', rationale: '', todos: [], assumptions: [], source: 'builder', edited: false, at: 1, ...p };
}

function session(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.data.phase = 'build';
    s.data.workflow = wf();
    s.data.cursor = 'Try';
    s.data.steps = [
        step({ seq: 1, name: 'Recurrence', kind: 'trigger', type: 'Recurrence', containerId: '', catalogId: 'trigger.recurrence', stepRef: 'TRIGGER' }),
        step({ seq: 2, name: 'Get_Item', catalogId: 'action.http', stepRef: 'S1' }),
        step({ seq: 3, name: 'Upsert_Item', type: 'ServiceProvider', catalogId: 'op.azureCosmosDB.CreateOrUpdateDocument', stepRef: 'S3' }),
    ];
    return s;
}

const action = (s: BuilderSession, n: string) => findAction(s.data.workflow.definition, n)?.action as JsonObject | undefined;

// ── workflowModel ───────────────────────────────────────────────────────────

test('renameAction keeps the order and rewrites runAfter and expression references', () => {
    const doc = wf();
    const name = renameAction(doc, 'Compose_Body', 'Compose Customer');
    assert.equal(name, 'Compose_Customer');
    const loc = findAction(doc.definition, 'Compose_Customer')!;
    assert.deepEqual(Object.keys(loc.siblings), ['Get_Item', 'Compose_Customer', 'Upsert_Item']);
    assert.deepEqual(findAction(doc.definition, 'Upsert_Item')!.action.runAfter, { Compose_Customer: ['SUCCEEDED'] });
    assert.equal(JSON.stringify(findAction(doc.definition, 'Upsert_Item')!.action.inputs).includes("activity('Compose_Customer')"), true);
    assert.equal(renameAction(doc, 'Get_Item', 'Upsert_Item'), 'Upsert_Item_2', 'names stay unique');
});

test('parseWorkflowText takes workflow.json or its definition and rejects broken ones', () => {
    const full = wf();
    assert.equal(parseWorkflowText(JSON.stringify(full), 'x').kind, 'Stateful');
    const bare = parseWorkflowText(JSON.stringify(full.definition), 'Stateless');
    assert.equal(bare.kind, 'Stateless');
    assert.ok(findAction(bare.definition, 'Upsert_Item'));
    const two = clone(full);
    (two.definition.triggers as JsonObject).Other = { type: 'Request' };
    assert.throws(() => parseWorkflowText(JSON.stringify(two)), /at most one trigger/);
    const untyped = clone(full);
    delete ((untyped.definition.actions as JsonObject).Catch as JsonObject).type;
    assert.throws(() => parseWorkflowText(JSON.stringify(untyped)), /needs a "type".*Catch/);
    const dup = clone(full);
    ((dup.definition.actions as JsonObject).Catch as JsonObject).actions = { Get_Item: { type: 'Compose', inputs: 1 } };
    assert.throws(() => parseWorkflowText(JSON.stringify(dup)), /unique.*Get_Item/);
    assert.throws(() => parseWorkflowText('{ nope'), /Not valid JSON/);
    assert.throws(() => parseWorkflowText('{"foo": 1}'), /No pipeline definition/);
});

test('parseNodesText takes a named definition, actions by name, or a designer code-view copy', () => {
    assert.deepEqual(parseNodesText('{"type":"Compose","inputs":1}', 'Compose_It').map(x => x.name), ['Compose_It']);
    assert.throws(() => parseNodesText('{"type":"Compose","inputs":1}'), /name/);
    assert.deepEqual(parseNodesText('{"A":{"type":"Compose"},"B":{"type":"Compose"}}').map(x => x.name), ['A', 'B']);
    assert.deepEqual(parseNodesText('"Copied": { "type": "Compose", "inputs": 2 },').map(x => x.name), ['Copied']);
    assert.throws(() => parseNodesText('{"A":{"type":"Compose"},"B":3}'), /Paste one action/);
});

// ── session: edit one node ──────────────────────────────────────────────────

test('editNode replaces the definition, keeps runAfter and marks the step edited; undo reverts', () => {
    const s = session();
    const def = { type: 'Http', inputs: { method: 'GET', uri: "@appsetting('Api-Url')", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } } };
    const c = s.editNode('Compose_Body', JSON.stringify({ type: 'Compose', inputs: "@activity('Get_Item').output.value" }));
    assert.deepEqual(action(s, 'Compose_Body')!.runAfter, { Get_Item: ['SUCCEEDED'] });
    assert.equal(c.step, undefined, 'not an accepted step');
    const r = s.editNode('Get_Item', JSON.stringify(def, null, 2));
    assert.equal(r.name, 'Get_Item');
    assert.deepEqual(r.after!.inputs, def.inputs);
    assert.equal(r.before!.runAfter, undefined, 'own shape only');
    assert.equal(s.data.steps.find(x => x.name === 'Get_Item')!.edited, true);
    assert.deepEqual(action(s, 'Get_Item')!.runAfter, {});
    assert.equal(s.data.decisions.at(-1)!.action, 'edited');
    s.undo();
    assert.equal((action(s, 'Get_Item')!.inputs as JsonObject).retryPolicy, undefined);
});

test('editNode renames everywhere, follows the cursor and accepts { "Name": { … } }', () => {
    const s = session();
    const r = s.editNode('Try', JSON.stringify({ Scope_Try: { type: 'Scope' } }), 'Try');
    assert.equal(r.name, 'Scope_Try');
    assert.equal(r.renamedFrom, 'Try');
    assert.equal(s.data.cursor, 'Scope_Try');
    assert.deepEqual(action(s, 'Catch')!.runAfter, { Scope_Try: ['FAILED', 'TIMEDOUT'] });
    assert.ok(action(s, 'Get_Item'), 'children are kept when the JSON omits them');
    s.editNode('Get_Item', JSON.stringify(action(s, 'Get_Item')), 'Get_Customers');
    assert.equal(s.data.steps.find(x => x.stepRef === 'S1')!.name, 'Get_Customers');
    assert.equal(action(s, 'Compose_Body')!.inputs, "@activity('Get_Customers').output");
});

test('editNode leaves the workflow untouched when the JSON is wrong', () => {
    const s = session();
    const before = JSON.stringify(s.data.workflow);
    assert.throws(() => s.editNode('Get_Item', '{ "type": '), /not valid/);
    assert.throws(() => s.editNode('Get_Item', '{ "inputs": {} }'), /"type"/);
    assert.throws(() => s.editNode('Compose_Body', JSON.stringify({ type: 'Compose', runAfter: { Nope: ['SUCCEEDED'] } })), /runAfter names "Nope"/);
    assert.throws(() => s.editNode('Catch', JSON.stringify({ type: 'Scope', actions: { Get_Item: { type: 'Compose' } } })), /unique/);
    assert.throws(() => s.editNode('Gone', '{}'), /no longer/);
    assert.equal(JSON.stringify(s.data.workflow), before);
    assert.equal(s.data.history.length, 0);
});

test('editNode changes and renames the trigger', () => {
    const s = session();
    const r = s.editNode('Recurrence', JSON.stringify({ type: 'Recurrence', recurrence: { frequency: 'Minute', interval: 5 } }), 'Every_5_minutes');
    assert.equal(r.kind, 'trigger');
    assert.deepEqual(Object.keys(s.data.workflow.definition.triggers as JsonObject), ['Every_5_minutes']);
    assert.equal(s.data.steps.find(x => x.kind === 'trigger')!.name, 'Every_5_minutes');
});

// ── session: add from JSON ──────────────────────────────────────────────────

test('addNodes wires pasted actions after the last step and records them as the user\'s', () => {
    const s = session();
    const out = s.addNodes('Try', JSON.stringify({ Log_Done: { type: 'Compose', inputs: 'done' }, Log_Again: { type: 'Compose', inputs: 'again' } }));
    assert.deepEqual(out.map(x => x.name), ['Log_Done', 'Log_Again']);
    assert.deepEqual(action(s, 'Log_Done')!.runAfter, { Upsert_Item: ['SUCCEEDED'] });
    assert.deepEqual(action(s, 'Log_Again')!.runAfter, { Log_Done: ['SUCCEEDED'] });
    assert.equal(s.data.steps.at(-1)!.source, 'user');
    assert.equal(s.data.lastAdded, 'Log_Again');
    assert.throws(() => s.addNodes('Catch', JSON.stringify({ Wrap: { type: 'Scope', actions: { Get_Item: { type: 'Compose' } } } })), /unique/);
    assert.equal(action(s, 'Wrap'), undefined);
});

test('setInsertAt aims pasted steps at the picked connector; stale anchors are dropped', () => {
    const s = session();
    assert.equal(s.setInsertAt({ container: 'Try', mode: 'first' }), true);
    s.addNodes('Try', JSON.stringify({ Log_First: { type: 'Compose', inputs: 1 } }));
    assert.deepEqual(action(s, 'Log_First')!.runAfter, {});
    assert.deepEqual(action(s, 'Get_Item')!.runAfter, { Log_First: ['SUCCEEDED'] });
    assert.equal(s.setInsertAt({ container: 'Try', mode: 'parallel', anchor: 'Compose_Body' }), true);
    s.addNodes('Try', JSON.stringify({ Log_Side: { type: 'Compose', inputs: 2 } }));
    assert.deepEqual(action(s, 'Log_Side')!.runAfter, { Get_Item: ['SUCCEEDED'] }, 'same runAfter as its sibling');
    assert.equal(s.setInsertAt({ container: 'Try', mode: 'after', anchor: 'Nope' }), false);
    assert.equal(s.setInsertAt({ container: 'Nowhere', mode: 'first' }), false);
    s.setInsertAt({ container: 'Try', mode: 'after', anchor: 'Upsert_Item' });
    s.data.insertAt = { container: 'Try', mode: 'after', anchor: 'Gone' };
    assert.equal(s.insertAt(), undefined);
    assert.equal(s.data.insertAt, undefined);
    s.setInsertAt({ container: 'Try', mode: 'first' });
    s.setCursor('Catch');
    assert.equal(s.insertAt(), undefined, 'moving the cursor clears the picked connector');
});

// ── drag and drop: moveAction / moveStep ────────────────────────────────────

test('moveAction: a step moves after another and the gap closes', () => {
    const doc = wf();
    assert.ok(moveAction(doc, 'Get_Item', 'Try', { mode: 'after', with: ['Compose_Body'] }));
    assert.deepEqual(findAction(doc.definition, 'Compose_Body')!.action.runAfter, {});
    assert.deepEqual(findAction(doc.definition, 'Get_Item')!.action.runAfter, { Compose_Body: ['SUCCEEDED'] });
    assert.deepEqual(findAction(doc.definition, 'Upsert_Item')!.action.runAfter, { Get_Item: ['SUCCEEDED'] });
});

test('moveAction: first, parallel and into another scope', () => {
    const doc = wf();
    assert.ok(moveAction(doc, 'Upsert_Item', 'Try', { mode: 'first', with: [] }));
    assert.deepEqual(findAction(doc.definition, 'Upsert_Item')!.action.runAfter, {});
    assert.deepEqual(findAction(doc.definition, 'Get_Item')!.action.runAfter, { Upsert_Item: ['SUCCEEDED'] });
    assert.ok(moveAction(doc, 'Compose_Body', 'Try', { mode: 'parallel', with: ['Upsert_Item'] }));
    assert.deepEqual(findAction(doc.definition, 'Compose_Body')!.action.runAfter, {}, 'same runAfter as its sibling');
    assert.ok(moveAction(doc, 'Get_Item', 'Catch', { mode: 'first', with: [] }));
    const loc = findAction(doc.definition, 'Get_Item')!;
    assert.equal(loc.containerId, 'Catch');
    assert.deepEqual(loc.action.runAfter, {});
});

test('moveAction: a scope moves with its steps; never into itself; a no-op drop changes nothing', () => {
    const moved = wf();
    assert.ok(moveAction(moved, 'Catch', 'Try', { mode: 'after', with: ['Upsert_Item'] }), 'a scope can be dropped into another');
    assert.equal(findAction(moved.definition, 'Catch')!.containerId, 'Try');
    assert.deepEqual(findAction(moved.definition, 'Catch')!.action.runAfter, { Upsert_Item: ['SUCCEEDED'] });
    const doc = wf();
    const before = JSON.stringify(doc.definition);
    assert.equal(moveAction(doc, 'Try', 'Try', { mode: 'first', with: [] }), undefined, 'not into itself');
    assert.equal(moveAction(doc, 'Try', 'Try', { mode: 'after', with: ['Get_Item'] }), undefined, 'not into its own steps');
    assert.equal(moveAction(doc, 'Compose_Body', 'Try', { mode: 'after', with: ['Get_Item'] }), undefined, 'already there');
    assert.equal(moveAction(doc, 'Nope', 'Try', { mode: 'first', with: [] }), undefined);
    assert.equal(moveAction(doc, 'Get_Item', 'Gone', { mode: 'first', with: [] }), undefined);
    assert.equal(moveAction(doc, 'Get_Item', 'Try', { mode: 'after', with: ['Missing'] }), undefined);
    assert.equal(JSON.stringify(doc.definition), before, 'the workflow is untouched');
});

test('moveStep records the move, keeps the step\'s history and can be undone', () => {
    const s = session();
    s.moveStep('Upsert_Item', { container: 'Try', mode: 'first' });
    assert.deepEqual(action(s, 'Get_Item')!.runAfter, { Upsert_Item: ['SUCCEEDED'] });
    assert.equal(s.data.lastAdded, 'Upsert_Item');
    assert.equal(s.data.steps.find(x => x.name === 'Upsert_Item')!.catalogId, 'op.azureCosmosDB.CreateOrUpdateDocument');
    assert.throws(() => s.moveStep('Recurrence', { container: 'Try', mode: 'first' }), /trigger/);
    assert.throws(() => s.moveStep('Get_Item', { container: 'Try', mode: 'after', anchor: 'Gone' }), /no longer exists/);
    assert.equal(s.undo(), true);
    assert.deepEqual(action(s, 'Get_Item')!.runAfter, {});
});

test('addNodes "$trigger" sets the trigger and completes the outline trigger', () => {
    const s = new BuilderSession(newSessionData());
    s.data.phase = 'build';
    s.addNodes('$trigger', JSON.stringify({ type: 'Request', kind: 'Http' }), 'When_a_request_arrives');
    assert.deepEqual(Object.keys(s.data.workflow.definition.triggers as JsonObject), ['When_a_request_arrives']);
    assert.equal(s.data.steps[0].kind, 'trigger');
});

// ── session: replace the whole workflow ─────────────────────────────────────

test('replaceWorkflow reports changes; steps follow renamed actions; new actions are the user\'s', () => {
    const s = session();
    const next = wf();
    const tryActs = ((next.definition.actions as JsonObject).Try as JsonObject).actions as JsonObject;
    (tryActs.Get_Item as JsonObject).inputs = { method: 'GET', uri: "@appsetting('Api-Url')", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } };
    // Upsert_Item renamed (same type + operation), Compose_Body removed, a new action added.
    const upsert = tryActs.Upsert_Item as JsonObject;
    delete tryActs.Upsert_Item;
    delete tryActs.Compose_Body;
    tryActs.Upsert_Customer_Document = { ...upsert, runAfter: { Get_Item: ['SUCCEEDED'] } };
    ((next.definition.actions as JsonObject).Catch as JsonObject).actions = { Terminate_Failed: { type: 'Terminate', inputs: { runStatus: 'Failed' }, runAfter: {} } };

    const c = s.replaceWorkflow(JSON.stringify(next));
    assert.deepEqual(c.changed.map(x => x.name).sort(), ['Get_Item', 'Upsert_Customer_Document']);
    assert.equal(c.changed.find(x => x.name === 'Upsert_Customer_Document')!.renamedFrom, 'Upsert_Item');
    assert.deepEqual(c.removed.map(x => x.name), ['Compose_Body']);
    assert.deepEqual(c.added.map(x => x.name), ['Terminate_Failed']);
    assert.equal(s.data.steps.find(x => x.stepRef === 'S3')!.name, 'Upsert_Customer_Document');
    assert.equal(s.data.steps.find(x => x.stepRef === 'S1')!.edited, true);
    assert.equal(s.data.steps.find(x => x.name === 'Terminate_Failed')!.source, 'user');
    assert.equal(s.data.decisions.at(-1)!.action, 'replaced');
    s.undo();
    assert.ok(action(s, 'Compose_Body'));
});

// ── learning: corrections as observations ───────────────────────────────────

test('corrections become sanitised observations only when they can be attributed', () => {
    const r = new ObservationRecorder();
    const http = { type: 'Http', inputs: { method: 'GET', retryPolicy: { type: 'none' } } };
    const fixed = { type: 'Http', inputs: { method: 'GET', retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } } };
    assert.equal(r.corrected({ kind: 'action', catalogId: 'action.http', title: 'GET' }, http, http, { grounded: true }), false, 'no change');
    assert.equal(r.corrected({ kind: 'action', title: 'Compose' }, { type: 'Compose', inputs: 1 }, { type: 'Compose', inputs: 2 }, { grounded: false }), false, 'built-in without a catalog entry');
    assert.equal(r.corrected({ kind: 'action', catalogId: 'action.http', title: 'GET' }, http, fixed, { grounded: true, note: 'retry per Profile A' }), true);
    const e = r.pending[0] as any;
    assert.equal(e.outcome, 'edited');
    assert.equal(e.catalogId, 'action.http');
    assert.deepEqual(e.edits, [{ path: 'inputs.retryPolicy', change: 'changed', value: fixed.inputs.retryPolicy }]);
    assert.equal(r.added({ type: 'Compose', inputs: 1 }, 'Compose'), false);
    assert.equal(r.added({ type: 'ServiceProvider', inputs: { serviceProviderConfiguration: { operationId: 'sendMessage' } } }, 'Send'), true);
    assert.equal((r.pending[1] as any).operationId, 'sendMessage');
});

// ── judge findings → nodes ──────────────────────────────────────────────────

test('criterionTargets maps outline ids, JSON pointers and plain names to nodes', () => {
    const def = wf().definition;
    const steps = [{ name: 'Get_Item', stepRef: 'S1' }, { name: 'Recurrence', stepRef: 'TRIGGER' }];
    const ctx = { judge: 'product' as const, triggerName: 'Recurrence', steps };
    assert.deepEqual(criterionTargets(def, { id: 'TRIGGER', evidence: '/definition/triggers/Recurrence and 4' }, ctx), ['Recurrence']);
    assert.deepEqual(criterionTargets(def, { id: 's1', evidence: 'Section 4, step 2' }, ctx), ['Get_Item']);
    // The judge skipped the Try scope in its pointer — the deepest existing name still wins.
    assert.deepEqual(criterionTargets(def, { id: 'SEC', evidence: '/definition/actions/Upsert_Item/inputs/parameters/item, /definition/actions/Try/actions/Get_Item/inputs/headers/<TODO:CRM key>' }, { ...ctx, judge: 'llm' }), ['Upsert_Item', 'Get_Item']);
    assert.deepEqual(criterionTargets(def, { id: 'NAME', evidence: 'Compose_Body does not follow standards-project' }, { ...ctx, judge: 'llm' }), ['Compose_Body']);
    assert.deepEqual(criterionTargets(def, { id: 'PERF', evidence: 'host.json concurrency' }, { ...ctx, judge: 'llm' }), []);
});
