/** The tool chooses between a step's catalog candidates (build.chooseEntryByRule), and more steps are built without the AI. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { chooseCandidate, words } from '../src/builder/candidateChoice';
import { ruleStep, type RuleStepInput } from '../src/builder/ruleStep';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis } from '../src/ai/prompts';
import type { ContainerView, LldFact, OutlineWorkflow, OutlineStep } from '../src/shared/types';

const SB = ['trigger.serviceBus.queue.peekLock', 'trigger.serviceBus.queue.peekLock.batch', 'trigger.serviceBus.topic.peekLock'];
const fact = (key: string, value: string, over: Partial<LldFact> = {}): LldFact => ({ id: 'F1', key, value, scope: 'global', verified: true, ...over });
const choose = (candidates: string[], text: string, facts: LldFact[] = []) => chooseCandidate({ lib: lib(), candidates, text, facts });

test('words: lower case stems without stop words; camelCase and ids split', () => {
    assert.deepEqual([...words('Receive orders in Batches from the topicSubscription')].sort(), ['batch', 'order', 'receive', 'subscription', 'topic']);
});

test('chooseCandidate: decides only on clear evidence', () => {
    assert.equal(choose(SB, 'Receive the order from the Service Bus topic subscription')?.id, 'trigger.serviceBus.topic.peekLock');
    assert.equal(choose(SB, 'Receive orders from the queue in batches of 50')?.id, 'trigger.serviceBus.queue.peekLock.batch');
    assert.equal(choose(['trigger.request', 'trigger.recurrence'], 'Partner calls the API and waits for the answer')?.id, 'trigger.request', 'decision table TRG-DT-choose wording');
    assert.equal(choose(['action.compose', 'action.parseJson'], 'Parse the order JSON')?.id, 'action.parseJson');
    assert.equal(choose(SB, 'Receive the order'), undefined, 'nothing distinctive');
    assert.equal(choose(['action.compose', 'action.parseJson'], 'Build the payload'), undefined);
    assert.equal(choose(['action.wait'], 'Wait'), undefined, 'one candidate: nothing to choose');
    assert.equal(choose(['action.compose', 'pattern.P1'], 'Parse JSON in parallel'), undefined, 'a pattern needs the AI');
});

test('chooseCandidate: fact parameters decide; when facts and words disagree nothing is decided', () => {
    const send = ['op.serviceBus.sendMessage', 'op.serviceBus.sendMessages'];
    const c = choose(send, 'Send the order', [fact('orders.target', 'Orders-Out', { param: 'entityName' })]);
    assert.equal(c?.id, 'op.serviceBus.sendMessage');
    assert.match(c!.reason, /only op\.serviceBus\.sendMessage has the parameters the LLD facts give \(entityname\)/);
    assert.equal(choose(send, 'Send the order', [fact('x', 'y', { param: 'entityName', verified: false })]), undefined, 'unverified facts do not count');
    // Facts point at the queue trigger (queueName), the words at the topic one.
    const queueParam = (lib().getEntry('trigger.serviceBus.queue.peekLock')!.parameters ?? []).map(p => String(p.name))[0];
    assert.equal(choose(['trigger.serviceBus.queue.peekLock', 'trigger.serviceBus.topic.peekLock'], 'Read from the topic subscription', [fact('q', 'Q', { param: queueParam })]), undefined);
    // Words that fit both ("receive" is only the queue entry's, "topic" only the topic entry's) decide nothing: the facts do.
    assert.equal(choose(['trigger.serviceBus.queue.peekLock', 'trigger.serviceBus.topic.peekLock'], 'Receive from the topic subscription', [fact('q', 'Q', { param: queueParam })])?.id, 'trigger.serviceBus.queue.peekLock');
});

// ── More rule-built steps ───────────────────────────────────────────────────

const containers: ContainerView[] = [{ id: '$root', label: 'workflow', depth: 0, actions: [] }, { id: 'Try', label: 'Try', depth: 1, owner: 'Try', actions: [] }];
const wf = (steps: OutlineStep[], trigger: Partial<OutlineWorkflow['trigger']> = {}): OutlineWorkflow =>
    ({ name: 'wf-A', trigger: { title: 'Queue', candidates: [], status: 'done', ...trigger }, steps } as unknown as OutlineWorkflow);
const st = (id: string, title: string, over: Partial<OutlineStep> = {}): OutlineStep => ({ id, title, candidates: [], status: 'pending', ...over } as OutlineStep);
const waitFacts = (step = 'S3') => [
    fact('retry.delayCount', '5', { id: 'F1', scope: 'wf-A', step, param: 'interval.count' }),
    fact('retry.delayUnit', 'Minute', { id: 'F2', step, param: 'interval.unit' }),
];
const input = (outline: OutlineWorkflow, facts: LldFact[], over: Partial<RuleStepInput> = {}): RuleStepInput => ({ lib: lib(), outline, facts, containers, cursor: 'Try', ...over });

test('rule step: several candidates — built when the tool can choose one (and only with the switch on)', () => {
    const o = wf([st('S3', 'Wait five minutes before the retry', { candidates: ['action.wait', 'action.compose'], container: 'Try' })]);
    const r = ruleStep(input(o, waitFacts(), { choose: true }))!;
    assert.equal(r.catalogId, 'action.wait');
    assert.match(r.rationale, /chosen by the tool: only action\.wait has the parameters the LLD facts give/);
    assert.equal(ruleStep(input(o, waitFacts())), undefined, 'switch off: a choice is the AI\'s');
});

test('rule step: a step that only follows the step before it is built; a branch is not', () => {
    const seq = wf([st('S2', 'Log', { status: 'done' }), st('S3', 'Wait before retry', { candidates: ['action.wait'], container: 'Try', dependsOn: ['S2'] })]);
    assert.equal(ruleStep(input(seq, waitFacts()))?.catalogId, 'action.wait');
    const branch = wf([st('S1', 'A', { status: 'done' }), st('S2', 'B', { status: 'done' }), st('S3', 'Wait before retry', { candidates: ['action.wait'], container: 'Try', dependsOn: ['S1'] })]);
    assert.equal(ruleStep(input(branch, waitFacts())), undefined, 'depends on a step that is not the one before it');
});

test('rule step: the trigger is built from verified facts too — unless a setting needs a judgment', () => {
    const o = (candidates: string[]) => wf([st('S1', 'Next')], { title: 'Partner posts the order', candidates, status: 'pending' });
    const r = ruleStep(input(o(['trigger.request']), [fact('api.method', 'POST', { step: 'TRIGGER', param: 'method' })]))!;
    assert.ok(r, 'built');
    assert.deepEqual([r.kind, r.catalogId, r.stepRef, r.container], ['trigger', 'trigger.request', 'TRIGGER', undefined]);
    assert.deepEqual(r.slots?.parameters, { method: 'POST' });
    assert.equal(ruleStep(input(o(['trigger.request']), [fact('api.method', 'POST', { step: 'S1', param: 'method' })])), undefined, 'a fact of another step');
    // Recurrence: its concurrency setting ("1 unless every run is idempotent") is a judgment, so the AI is asked.
    assert.equal(ruleStep(input(o(['trigger.recurrence']), [
        fact('schedule.frequency', 'Hour', { step: 'TRIGGER', param: 'frequency' }), fact('schedule.interval', '1', { id: 'F2', step: 'TRIGGER', param: 'interval' }),
    ])), undefined);
});

test('session: with the switch, the AI is shown only the entry the tool chose; Refine shows them all', () => {
    const LLD = '# LLD\n## 4\n1. Receive orders from the Service Bus topic subscription orders-sub.';
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'x', profile: 'A',
        workflows: [{ name: 'wf-A', trigger: { title: 'Receive orders from the Service Bus topic subscription', lldRef: '4', candidates: SB }, steps: [{ id: '2', title: 'Next', candidates: ['action.compose'] }] }],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm', LLD));
    s.startBuilding(lib(), 0);
    assert.deepEqual(s.candidateIds(lib(), undefined, true), ['trigger.serviceBus.topic.peekLock']);
    assert.ok(s.candidateIds(lib(), undefined, false).length >= 3, 'switch off: every candidate');
    assert.ok(s.candidateIds(lib(), 'use the queue', true).length >= 3, 'Refine: every candidate');
});
