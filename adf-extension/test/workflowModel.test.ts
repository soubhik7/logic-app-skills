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

const wait = (n = 1): JsonObject => ({ type: 'Wait', typeProperties: { waitTimeInSeconds: n } });

test('first activity in an empty pipeline runs after {}', () => {
    const wf = emptyWorkflow();
    const r = insertAction(wf, '$root', 'Wait_A', wait());
    assert.deepEqual(r.runAfter, {});
});

test('appends after the success tail (GEN-06)', () => {
    const wf = skeleton('A');
    insertAction(wf, '$root', 'Lookup_Config', { type: 'Lookup', typeProperties: {} });
    const r = insertAction(wf, '$root', 'Copy_Orders', { type: 'Copy', typeProperties: {} });
    assert.deepEqual(r.runAfter, { Lookup_Config: ['SUCCEEDED'] });
});

test('root success tail ignores a failure handler', () => {
    const wf = skeleton('A');
    insertAction(wf, '$root', 'Lookup_Config', { type: 'Lookup', typeProperties: {} });
    insertAction(wf, '$root', 'Copy_Orders', { type: 'Copy', typeProperties: {} });
    insertAction(wf, '$root', 'Audit_Log_Failure', { type: 'SqlServerStoredProcedure', typeProperties: {} }, { Copy_Orders: ['FAILED'] });
    assert.deepEqual(((wf.definition.actions as JsonObject).Audit_Log_Failure as JsonObject).runAfter, { Copy_Orders: ['FAILED'] });
    assert.equal(successTail(wf.definition.actions as JsonObject), 'Copy_Orders');
});

test('Profile B: inserts before the terminal Fail activity', () => {
    const wf = skeleton('B');
    assert.equal(defaultCursor(wf), '$root');
    insertAction(wf, '$root', 'Get_Rows', { type: 'Lookup', typeProperties: {} });
    insertAction(wf, '$root', 'Fail_Run', { type: 'Fail', typeProperties: { message: 'x', errorCode: '500' } });
    const top = getContainer(wf.definition, '$root')!;
    assert.deepEqual((top.Fail_Run as JsonObject).runAfter, { Get_Rows: ['SUCCEEDED'] });
    const r = insertAction(wf, '$root', 'Shape_Result', wait());
    assert.deepEqual(r.runAfter, { Get_Rows: ['SUCCEEDED'] });
    assert.deepEqual((top.Fail_Run as JsonObject).runAfter, { Shape_Result: ['SUCCEEDED'] });
    assert.deepEqual(orderSiblings(top), ['Get_Rows', 'Shape_Result', 'Fail_Run']);
});

test('runAfter hint inserts between existing activities', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'A', wait(1));
    insertAction(wf, '$root', 'C', wait(3));
    insertAction(wf, '$root', 'B', wait(2), { A: ['SUCCEEDED'] });
    assert.deepEqual(orderSiblings(wf.definition.actions as JsonObject), ['A', 'B', 'C']);
    assert.deepEqual(((wf.definition.actions as JsonObject).C as JsonObject).runAfter, { B: ['SUCCEEDED'] });
});

test('runAfter hint with non-sibling keys falls back to append', () => {
    const wf = skeleton('A');
    insertAction(wf, '$root', 'One', wait(1));
    const r = insertAction(wf, '$root', 'Two', wait(2), { Nope: ['SUCCEEDED'] });
    assert.deepEqual(r.runAfter, { One: ['SUCCEEDED'] });
});

test('remove re-wires successors to the removed activity predecessors', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'A', wait(1));
    insertAction(wf, '$root', 'B', wait(2));
    insertAction(wf, '$root', 'C', wait(3));
    assert.equal(removeAction(wf, 'B'), true);
    assert.deepEqual(((wf.definition.actions as JsonObject).C as JsonObject).runAfter, { A: ['SUCCEEDED'] });
});

test('IfCondition containers expose true and else branches; else is created on insert', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'Check_Status', { type: 'IfCondition', typeProperties: { expression: { value: '@true', type: 'Expression' } }, actions: {} });
    const ids = listContainers(wf.definition).map(c => c.id);
    assert.deepEqual(ids, ['$root', 'Check_Status', 'Check_Status#else']);
    insertAction(wf, 'Check_Status#else', 'Log_Failure', wait());
    assert.ok(findAction(wf.definition, 'Log_Failure'));
    assert.equal(findAction(wf.definition, 'Log_Failure')!.containerId, 'Check_Status#else');
});

test('Switch containers expose their cases and the default', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'Route', { type: 'Switch', typeProperties: { on: '@pipeline().parameters.Kind' }, cases: { North: { actions: {} } }, default: { actions: {} } });
    const ids = listContainers(wf.definition).map(c => c.id);
    assert.deepEqual(ids, ['$root', 'Route#case:North', 'Route#default']);
    insertAction(wf, 'Route#case:North', 'Wait_North', wait());
    assert.equal(findAction(wf.definition, 'Wait_North')!.containerId, 'Route#case:North');
});

test('names are sanitized and unique across the pipeline', () => {
    assert.equal(sanitizeName("Send 'order'. now"), 'Send_order_now');
    assert.equal(sanitizeName('x'.repeat(100)).length, 55);
    const wf = skeleton('A');
    insertAction(wf, '$root', 'Wait_Once', wait());
    assert.equal(uniqueName(wf.definition, 'Wait_Once'), 'Wait_Once_2');
    const r = insertAction(wf, '$root', 'Wait_Once', wait(2));
    assert.equal(r.name, 'Wait_Once_2');
});

test('setTrigger keeps exactly one trigger', () => {
    const wf = emptyWorkflow();
    setTrigger(wf, 'TR_A', { type: 'ScheduleTrigger', typeProperties: { recurrence: {} } });
    setTrigger(wf, 'TR_B', { type: 'BlobEventsTrigger', typeProperties: {} });
    assert.deepEqual(Object.keys(wf.definition.triggers as JsonObject), ['TR_B']);
});

test('update keeps runAfter and children', () => {
    const wf = skeleton('A');
    insertAction(wf, '$root', 'Loop', { type: 'ForEach', typeProperties: { items: '@pipeline().parameters.X' }, actions: {} });
    insertAction(wf, 'Loop', 'Wait_In_Loop', wait());
    assert.equal(updateAction(wf, 'Loop', { type: 'ForEach', typeProperties: { items: '@pipeline().parameters.Y', isSequential: true } }), true);
    const loop = (wf.definition.actions as JsonObject).Loop as JsonObject;
    assert.deepEqual(loop.runAfter, {});
    assert.equal((loop.typeProperties as JsonObject).items, '@pipeline().parameters.Y');
    assert.ok((loop.actions as JsonObject).Wait_In_Loop);
});

test('serialization uses 4-space indent and type-first key order', () => {
    const wf = emptyWorkflow();
    insertAction(wf, '$root', 'A', { typeProperties: { waitTimeInSeconds: 1 }, policy: {}, type: 'Wait' });
    const text = serializeWorkflow(wf);
    assert.match(text, /\n {4}"definition"/);
    assert.match(text, /"A": \{\s+"type": "Wait",/);
});

test('scanners find global parameters, TODOs and linked services / datasets', () => {
    const v = {
        typeProperties: { url: "@concat(pipeline().globalParameters.apiBaseUrl, '/x')", q: '<TODO:queue name>' },
        inputs: [{ referenceName: 'DS_Source', type: 'DatasetReference' }],
        linkedServiceName: { referenceName: 'LS_Blob', type: 'LinkedServiceReference' },
    };
    assert.deepEqual(findAppSettings(v), ['apiBaseUrl']);
    assert.deepEqual(findTodos(v), ['<TODO:queue name>']);
    assert.deepEqual(findConnections(v), ['dataset:DS_Source', 'LS_Blob']);
});

test('audit stored procedure is a side branch: business steps never chain after it (LOG-14)', () => {
    const wf = emptyWorkflow();
    const audit = (m: string): JsonObject => ({ type: 'SqlServerStoredProcedure', typeProperties: { storedProcedureName: 'audit.Log', storedProcedureParameters: { Message: { value: m } } } });
    insertAction(wf, '$root', 'Set_CorrelationId', { type: 'SetVariable', typeProperties: { variableName: 'c', value: '1' } });
    insertAction(wf, '$root', 'Audit_Log_Start', audit('start'));
    insertAction(wf, '$root', 'Copy_Orders', { type: 'Copy', typeProperties: {} });
    insertAction(wf, '$root', 'Audit_Log_Complete', audit('complete'));
    const a = wf.definition.actions as JsonObject;
    assert.deepEqual((a.Audit_Log_Start as JsonObject).runAfter, { Set_CorrelationId: ['SUCCEEDED'] });
    assert.deepEqual((a.Copy_Orders as JsonObject).runAfter, { Set_CorrelationId: ['SUCCEEDED'] });
    assert.deepEqual((a.Audit_Log_Complete as JsonObject).runAfter, { Copy_Orders: ['SUCCEEDED'] });
});
