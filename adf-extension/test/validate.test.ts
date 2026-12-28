import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { validateWorkflow, expressionsIn, checkExpression } from '../src/builder/validate';
import { type WorkflowDoc, type JsonObject, insertAction, setTrigger } from '../src/builder/workflowModel';

function skeletonA(): WorkflowDoc {
    const s = lib().skeleton('A')!;
    return { definition: s.definition as JsonObject, kind: s.kind };
}

const POLICY = { timeout: '0.00:05:00', retry: 2, retryIntervalInSeconds: 30, secureOutput: false, secureInput: false };

test('expression extraction handles whole and interpolated expressions', () => {
    assert.deepEqual(expressionsIn("@pipeline().parameters.RunDate"), ['pipeline().parameters.RunDate']);
    assert.deepEqual(expressionsIn("id-@{guid()}-@{utcNow('yyyy')}"), ['guid()', "utcNow('yyyy')"]);
    assert.deepEqual(expressionsIn('@@literal'), []);
});

test('expression checks catch unknown functions and unbalanced parens', () => {
    const known = new Set(lib().registry!.expressionFunctions!.coreWdl!.map(f => f.toLowerCase()));
    assert.deepEqual(checkExpression("concat('a', 'b')", known), []);
    assert.ok(checkExpression('madeUpFn(1)', known).some(p => p.includes("unknown function 'madeUpFn'")));
    assert.ok(checkExpression("concat('a'", known).some(p => p.includes('parentheses')));
    assert.deepEqual(checkExpression("concat('it''s (fine)')", known), []);
});

test('a well-formed Profile A pipeline has no errors', () => {
    const wf = skeletonA();
    const sched = lib().codeViewObject('trigger.schedule')!;
    setTrigger(wf, sched.name!, sched.value as JsonObject);
    insertAction(wf, '$root', 'Call_Orders_Api', { type: 'WebActivity', policy: POLICY, typeProperties: { method: 'GET', url: "@concat(pipeline().globalParameters.apiBaseUrl, '/v1/orders')" } });
    insertAction(wf, '$root', 'Audit_Log_Failure', { type: 'SqlServerStoredProcedure', policy: POLICY, typeProperties: { storedProcedureName: 'audit.LogRun' }, runAfter: { Call_Orders_Api: ['FAILED'] } });
    const issues = validateWorkflow(wf, lib().registry);
    assert.deepEqual(issues.filter(i => i.severity === 'error'), []);
});

test('flags the classic mistakes', () => {
    const wf = skeletonA();
    insertAction(wf, '$root', 'Copy_Orders', { type: 'Copy', policy: POLICY, typeProperties: { source: { type: 'AzureSqlSource' } } });
    insertAction(wf, '$root', 'Call_Api', { type: 'WebActivity', policy: POLICY, typeProperties: { method: 'GET', url: 'https://partner.example.com/api', headers: { 'Ocp-Apim-Subscription-Key': 'abc123' } } });
    insertAction(wf, '$root', 'Set_Late', { type: 'SetVariable', typeProperties: { variableName: 'NotDeclared', value: '@fooBar(1)' } });
    insertAction(wf, '$root', 'Loop_Outer', { type: 'ForEach', typeProperties: { items: '@pipeline().parameters.Items', isSequential: true }, actions: {} });
    insertAction(wf, 'Loop_Outer', 'Loop_Inner', { type: 'ForEach', typeProperties: { items: '@pipeline().parameters.Items', isSequential: true }, actions: {} });
    const msgs = validateWorkflow(wf, lib().registry).filter(i => i.severity === 'error').map(i => i.message).join('\n');
    assert.match(msgs, /needs an input and an output dataset/);
    assert.match(msgs, /url is hard-coded/);
    assert.match(msgs, /header 'Ocp-Apim-Subscription-Key' is a literal/);
    assert.match(msgs, /unknown function 'fooBar'/);
    assert.match(msgs, /does not declare/);
    assert.match(msgs, /does not allow ForEach\/Until inside ForEach\/Until/);
});

test('a tumbling window trigger without maxConcurrency and a missing failure handler are warned about', () => {
    const wf = skeletonA();
    setTrigger(wf, 'TR_Window', { type: 'TumblingWindowTrigger', typeProperties: { frequency: 'Hour', interval: 1, startTime: '2025-01-01T00:00:00Z', timeZone: 'UTC' } });
    insertAction(wf, '$root', 'Wait_A_Bit', { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } });
    const issues = validateWorkflow(wf, lib().registry);
    assert.ok(issues.some(i => i.severity === 'warning' && /maxConcurrency/.test(i.message)));
    assert.ok(issues.some(i => i.severity === 'warning' && /No failure handler/.test(i.message)));
});

test('A-8: a valid ADF type the registry lacks is a warning; an invented type is still an error', () => {
    const reg: any = { triggerTypes: { coreWdl: ['ScheduleTrigger'] }, actionTypes: { coreWdl: ['Wait'] } };
    const doc = (t: string) => ({ definition: { parameters: {}, variables: {}, triggers: {}, actions: { A: { type: t, typeProperties: {}, runAfter: {} } } }, kind: 'Pipeline' });
    const msgs = (t: string) => validateWorkflow(doc(t) as any, reg).filter(i => /activity type/.test(i.message));
    assert.deepEqual(msgs('Copy').map(i => i.severity), ['warning']);
    assert.deepEqual(msgs('FooBar').map(i => i.severity), ['error']);
});

test('a setting that holds an object where one value belongs is an error', () => {
    const doc = (policy: unknown) => ({ kind: 'Pipeline', definition: { parameters: {}, variables: {}, triggers: {}, actions: { Post_Order: { type: 'WebActivity', typeProperties: { url: '@pipeline().globalParameters.Order_Url', method: 'GET' }, policy, runAfter: {} } } } }) as unknown as WorkflowDoc;
    const found = (policy: unknown) => validateWorkflow(doc(policy), lib().registry).filter(i => /policy\./.test(i.message)).map(i => [i.severity, i.target]);
    assert.deepEqual(found({ timeout: { timeout: '0.00:10:00' }, retry: 1 }), [['error', 'Post_Order']]);
    assert.deepEqual(found({ timeout: '0.00:10:00', retry: 1 }), []);
    assert.deepEqual(found({ timeout: { value: '@pipeline().parameters.Timeout', type: 'Expression' }, retry: 1 }), [], 'an expression object is one value');
});
