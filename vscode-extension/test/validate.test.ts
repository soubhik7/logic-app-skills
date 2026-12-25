import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { validateWorkflow, expressionsIn, checkExpression } from '../src/builder/validate';
import { type WorkflowDoc, type JsonObject, insertAction, setTrigger } from '../src/builder/workflowModel';

function skeletonA(): WorkflowDoc {
    const s = lib().skeleton('A')!;
    return { definition: s.definition as JsonObject, kind: s.kind };
}

test('expression extraction handles whole and interpolated expressions', () => {
    assert.deepEqual(expressionsIn("@triggerBody()?['id']"), ["triggerBody()?['id']"]);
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

test('a well-formed Profile A workflow has no errors', () => {
    const wf = skeletonA();
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    setTrigger(wf, peek.name!, peek.value as JsonObject);
    insertAction(wf, 'Try', 'Post_Order', { type: 'Http', inputs: { method: 'POST', uri: "@{appsetting('Order-ApiUrl')}", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } } });
    insertAction(wf, 'Catch', 'Terminate_Failed', { type: 'Terminate', inputs: { runStatus: 'Failed' } });
    const issues = validateWorkflow(wf, lib().registry);
    assert.deepEqual(issues.filter(i => i.severity === 'error'), []);
});

test('flags the classic mistakes', () => {
    const wf = skeletonA();
    setTrigger(wf, 'When_messages_are_available', {
        type: 'ServiceProvider',
        inputs: { parameters: { queueName: 'orders' }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'peekLockQueueMessagesV2', serviceProviderId: '/serviceProviders/serviceBus' } },
    });
    insertAction(wf, 'Try', 'Call_Api', { type: 'Http', inputs: { method: 'GET', uri: 'https://partner.example.com/api', headers: { 'Ocp-Apim-Subscription-Key': 'abc123' } } });
    insertAction(wf, 'Try', 'Bad_Expr', { type: 'Compose', inputs: '@fooBar(1)' });
    insertAction(wf, 'Try', 'Init_Late', { type: 'InitializeVariable', inputs: { variables: [] } });
    const msgs = validateWorkflow(wf, lib().registry).filter(i => i.severity === 'error').map(i => i.message).join('\n');
    assert.match(msgs, /missing splitOn/);
    assert.match(msgs, /missing an explicit retryPolicy/);
    assert.match(msgs, /uri is hard-coded/);
    assert.match(msgs, /header 'Ocp-Apim-Subscription-Key' is a literal/);
    assert.match(msgs, /unknown function 'fooBar'/);
    assert.match(msgs, /must be at the top level/);
});

test('HTTP trigger without a Response is an error', () => {
    const wf = skeletonA();
    setTrigger(wf, 'When_an_HTTP_request_is_received', { type: 'Request', kind: 'Http' });
    const issues = validateWorkflow(wf, lib().registry);
    assert.ok(issues.some(i => i.severity === 'error' && /no Response action/.test(i.message)));
});

test('A-8: a valid WDL type the registry lacks is a warning; an invented type is still an error', () => {
    const reg: any = { triggerTypes: { verifiedInRepo: ['Request'] }, actionTypes: { verifiedInRepo: ['Compose'] } };
    const doc = (t: string) => ({ definition: { triggers: { manual: { type: 'Request', kind: 'Http' } }, actions: { A: { type: t, inputs: {}, runAfter: {} } } }, kind: 'Stateful' });
    const msgs = (t: string) => validateWorkflow(doc(t) as any, reg).filter(i => /action type/.test(i.message));
    assert.deepEqual(msgs('Switch').map(i => i.severity), ['warning']);
    assert.deepEqual(msgs('FooBar').map(i => i.severity), ['error']);
});

test('a setting that holds an object where one value belongs is an error', () => {
    const wf = skeletonA();
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    setTrigger(wf, peek.name!, peek.value as JsonObject);
    const http = (limit: unknown) => ({ type: 'Http', limit, inputs: { method: 'POST', uri: "@{appsetting('Order-ApiUrl')}", retryPolicy: { type: 'none' } } }) as JsonObject;
    insertAction(wf, 'Try', 'Post_Order', http({ timeout: { limit: { timeout: 'PT1M' } } }));
    const found = (d: WorkflowDoc) => validateWorkflow(d, lib().registry).filter(i => i.message.includes('limit.timeout'));
    assert.deepEqual(found(wf).map(i => [i.severity, i.target]), [['error', 'Post_Order']]);
    const ok = skeletonA();
    setTrigger(ok, peek.name!, peek.value as JsonObject);
    insertAction(ok, 'Try', 'Post_Order', http({ timeout: 'PT1M' }));
    assert.deepEqual(found(ok), []);
});
