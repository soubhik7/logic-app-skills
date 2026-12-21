import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import {
    type WorkflowDoc, type JsonObject, emptyWorkflow, insertAction, removeAction, setTrigger, listContainers, successTail,
    orderSiblings, getContainer, findAction, sanitizeName, uniqueName, defaultCursor, updateAction, serializeWorkflow, findAppSettings, findTodos, findConnections,
} from '../src/builder/workflowModel';

function skeleton(p: 'A' | 'B'): WorkflowDoc {
    const s = lib().skeleton(p)!;
    return { definition: s.definition as JsonObject, kind: s.kind };
}

test('first action in an empty container runs after {}', () => {
    const wf = emptyWorkflow();
    const r = insertAction(wf, '$root', 'Compose_A', { type: 'Compose', inputs: 'x' });
    assert.deepEqual(r.runAfter, {});
});

test('appends after the success tail (GEN-06)', () => {
    const wf = skeleton('A');
    insertAction(wf, 'Try', 'Parse_Message', { type: 'ParseJson', inputs: {} });
    const r = insertAction(wf, 'Try', 'Call_Api', { type: 'Http', inputs: {} });
    assert.deepEqual(r.runAfter, { Parse_Message: ['SUCCEEDED'] });
});

test('root success tail ignores the Catch error branch', () => {
    const wf = skeleton('A');
    assert.equal(successTail(wf.definition.actions as JsonObject), 'Try');
});

test('Profile B: inserts before the terminal Response', () => {
    const wf = skeleton('B');
    assert.equal(defaultCursor(wf), 'Scope-Try');
    const r = insertAction(wf, 'Scope-Try', 'Get_Rows', { type: 'Compose', inputs: 1 });
    const tryActions = getContainer(wf.definition, 'Scope-Try')!;
    assert.deepEqual(r.runAfter, {});
    assert.deepEqual((tryActions['Response_-_Done'] as JsonObject).runAfter, { Get_Rows: ['SUCCEEDED'] });
    insertAction(wf, 'Scope-Try', 'Shape_Result', { type: 'Compose', inputs: 2 });
    assert.deepEqual(orderSiblings(tryActions), ['Get_Rows', 'Shape_Result', 'Response_-_Done']);
});

test('runAfter hint inserts between existing actions', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'A', { type: 'Compose', inputs: 1 });
    insertAction(wf, '$root', 'C', { type: 'Compose', inputs: 3 });
    insertAction(wf, '$root', 'B', { type: 'Compose', inputs: 2 }, { A: ['SUCCEEDED'] });
    assert.deepEqual(orderSiblings(wf.definition.actions as JsonObject), ['A', 'B', 'C']);
    assert.deepEqual(((wf.definition.actions as JsonObject).C as JsonObject).runAfter, { B: ['SUCCEEDED'] });
});

test('runAfter hint with non-sibling keys falls back to append', () => {
    const wf = skeleton('A');
    insertAction(wf, 'Try', 'One', { type: 'Compose', inputs: 1 });
    const r = insertAction(wf, 'Try', 'Two', { type: 'Compose', inputs: 2 }, { Nope: ['SUCCEEDED'] });
    assert.deepEqual(r.runAfter, { One: ['SUCCEEDED'] });
});

test('remove re-wires successors to the removed action predecessors', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'A', { type: 'Compose', inputs: 1 });
    insertAction(wf, '$root', 'B', { type: 'Compose', inputs: 2 });
    insertAction(wf, '$root', 'C', { type: 'Compose', inputs: 3 });
    assert.equal(removeAction(wf, 'B'), true);
    assert.deepEqual(((wf.definition.actions as JsonObject).C as JsonObject).runAfter, { A: ['SUCCEEDED'] });
});

test('If containers expose true and else branches; else is created on insert', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'Check_Status', { type: 'If', expression: { and: [] }, actions: {} });
    const ids = listContainers(wf.definition).map(c => c.id);
    assert.deepEqual(ids, ['$root', 'Check_Status', 'Check_Status#else']);
    insertAction(wf, 'Check_Status#else', 'Log_Failure', { type: 'Compose', inputs: 'x' });
    assert.ok(findAction(wf.definition, 'Log_Failure'));
    assert.equal(findAction(wf.definition, 'Log_Failure')!.containerId, 'Check_Status#else');
});

test('names are sanitized and unique across the workflow', () => {
    assert.equal(sanitizeName("Send 'order'. now"), 'Send_order_now');
    assert.equal(sanitizeName('x'.repeat(100)).length, 80);
    const wf = skeleton('A');
    insertAction(wf, 'Try', 'Compose', { type: 'Compose', inputs: 1 });
    assert.equal(uniqueName(wf.definition, 'Compose'), 'Compose_2');
    const r = insertAction(wf, 'Try', 'Compose', { type: 'Compose', inputs: 2 });
    assert.equal(r.name, 'Compose_2');
});

test('setTrigger keeps exactly one trigger', () => {
    const wf = emptyWorkflow();
    setTrigger(wf, 'When_A', { type: 'Request', kind: 'Http' });
    setTrigger(wf, 'When_B', { type: 'Recurrence', recurrence: {} });
    assert.deepEqual(Object.keys(wf.definition.triggers as JsonObject), ['When_B']);
});

test('update keeps runAfter and children', () => {
    const wf = skeleton('A');
    assert.equal(updateAction(wf, 'Initialize_variables', { type: 'InitializeVariable', inputs: { variables: [{ name: 'x', type: 'string', value: '' }] } }), true);
    const iv = (wf.definition.actions as JsonObject).Initialize_variables as JsonObject;
    assert.deepEqual(iv.runAfter, {});
    assert.equal(((iv.inputs as JsonObject).variables as unknown[]).length, 1);
});

test('serialization uses 4-space indent and type-first key order', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'A', { inputs: 1, runtimeConfiguration: {}, type: 'Compose' });
    const text = serializeWorkflow(wf);
    assert.match(text, /\n {4}"definition"/);
    assert.match(text, /"A": \{\s+"type": "Compose",\s+"inputs": 1,\s+"runAfter": \{\},\s+"runtimeConfiguration"/);
});

test('scanners find settings, TODOs and connections', () => {
    const v = { inputs: { uri: "@concat(appsetting('Api-BaseUrl'), '/x')", q: '<TODO:queue name>', serviceProviderConfiguration: { connectionName: 'serviceBus' } } };
    assert.deepEqual(findAppSettings(v), ['Api-BaseUrl']);
    assert.deepEqual(findTodos(v), ['<TODO:queue name>']);
    assert.deepEqual(findConnections(v), ['serviceBus']);
});

test('logger Http call is a side branch: business steps never chain after it (LOG-14)', () => {
    const wf = emptyWorkflow();
    const logger = (m: string) => ({ type: 'Http', inputs: { method: 'POST', uri: "@appsetting('loggerApimURL')", body: m } });
    insertAction(wf, '$root', 'Set_CorrelationId', { type: 'SetVariable', inputs: { name: 'c', value: '1' } });
    insertAction(wf, '$root', 'Calling_Logger_Function_Inbound_Start', logger('start'));
    insertAction(wf, '$root', 'Send_Order', { type: 'ServiceProvider', inputs: {} });
    insertAction(wf, '$root', 'Calling_Logger_Function_Inbound_Complete', logger('complete'));
    const a = wf.definition.actions as JsonObject;
    assert.deepEqual((a.Calling_Logger_Function_Inbound_Start as JsonObject).runAfter, { Set_CorrelationId: ['SUCCEEDED'] });
    assert.deepEqual((a.Send_Order as JsonObject).runAfter, { Set_CorrelationId: ['SUCCEEDED'] });
    assert.deepEqual((a.Calling_Logger_Function_Inbound_Complete as JsonObject).runAfter, { Send_Order: ['SUCCEEDED'] });
});
