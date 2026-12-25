/** Facts of the whole design pinned to TRIGGER: every workflow reads them, only the trigger that takes the value has it. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, type RawRecommendation } from '../src/ai/prompts';
import { stepFacts } from '../src/ai/facts';

const LLD = `# LLD - Orders
1. wf-Receive takes the order over HTTP (path /orders) and sends it to the queue sbq-orders-in.
2. wf-Process is triggered by the queue sbq-orders-in and posts the order.
The lock duration of the queue is 5 mins. The recovery time objective is 15min.`;

const fact = (key: string, value: string, param: string, quote: string) => ({ key, value, scope: 'global', step: 'TRIGGER', param, quote });

/** Two workflows of one design; the active one is started. */
function started(index: number): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Orders.', profile: 'A',
        workflows: [
            { name: 'wf-Receive', trigger: { title: 'HTTP request', lldRef: '1', candidates: ['trigger.request'] }, steps: [{ id: 'S1', title: 'Send the order to the queue', lldRef: '1', container: 'Try', candidates: ['op.serviceBus.sendMessage'] }] },
            { name: 'wf-Process', trigger: { title: 'Queue', lldRef: '2', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: 'S1', title: 'POST the order', lldRef: '2', container: 'Try', candidates: ['action.http'] }] },
        ],
        facts: [
            fact('orders.queue', 'sbq-orders-in', 'queueName', 'triggered by the queue sbq-orders-in'),
            fact('orders.path', '/orders', 'relativePath', 'over HTTP (path /orders)'),
            fact('orders.lockDuration', '5 mins', 'lockDuration', 'The lock duration of the queue is 5 mins'),
            fact('nfr.rto', '15min', 'rto', 'The recovery time objective is 15min'),
        ],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm', LLD));
    s.startBuilding(lib(), index);
    return s;
}
const trigger = (catalogId: string, definition: Record<string, unknown>): RawRecommendation => ({
    kind: 'trigger', mode: 'add', name: 'Start', title: 'Start', catalogId, definition, stepRef: 'TRIGGER',
    rationale: '', appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high',
});
const factWarnings = (s: BuilderSession, r: RawRecommendation) => s.normalizeRecommendations(lib(), [r], 'r1')[0].warnings.filter(w => /\(FACT-/.test(w));

const HTTP = { type: 'Request', kind: 'Http', inputs: { schema: {} } };
const QUEUE = (queueName: string) => ({ type: 'ServiceProvider', inputs: { parameters: { queueName }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'peekLockQueueMessagesV2', serviceProviderId: '/serviceProviders/serviceBus' } } });

test('a trigger is not told that it lacks values that only the trigger of another workflow can hold', () => {
    const w = factWarnings(started(0), trigger('trigger.request', HTTP));
    assert.equal(w.length, 1, w.join('\n'));
    // The path is a value this trigger can hold and does not: that is still said.
    assert.match(w[0], /orders\.path = "\/orders"\) is for "relativePath", which this step does not set \(FACT-MISSING\)/);
});

test('where the trigger takes the value, it is compared as before', () => {
    assert.deepEqual(factWarnings(started(1), trigger('trigger.serviceBus.queue.peekLock', QUEUE('sbq-orders-in'))), []);
    assert.match(factWarnings(started(1), trigger('trigger.serviceBus.queue.peekLock', QUEUE('sbq-other'))).join('\n'), /orders\.queue = "sbq-orders-in", but "queueName" is "sbq-other" \(FACT-CONFLICT\)/);
});

test('the queue is a fact for every step of the workflow beside it; what no entry takes stays information', () => {
    const facts = started(0).facts(lib())!;
    const of = (key: string) => facts.find(f => f.key === key)!;
    assert.deepEqual([of('orders.queue').step, of('orders.queue').param], [undefined, 'queueName'], 'the step that sends to the queue gets it too');
    assert.deepEqual([of('nfr.rto').step, of('nfr.rto').param], ['TRIGGER', undefined]);
    assert.deepEqual(stepFacts(facts, 'wf-Receive', 'TRIGGER').map(f => f.key), ['orders.path']);
    assert.deepEqual(stepFacts(started(1).facts(lib()), 'wf-Process', 'TRIGGER').map(f => f.key), ['orders.queue']);
    // The fact sheet itself is not changed: other workflows, the page and the next analysis read it as it was.
    const s = started(0);
    s.facts(lib());
    assert.ok(s.data.analysis!.facts!.every(f => f.step === 'TRIGGER' && !!f.param));
});
