/**
 * Every open question comes with a recommended answer in full. It is a proposal: the build does not see the one of a
 * component before the engineer accepts it, and "use all" leaves out what has to be confirmed on its own.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { bulkAnswers, recommendedAnswer } from '../src/shared/recommendedAnswer';
import { buildAnalyzePrompt, parseAnalysis } from '../src/ai/prompts';
import { analysisIssues } from '../src/ai/analysisSchema';
import { checkTemplates } from '../src/ai/templateCheck';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { trackedFacts, trackedFinding } from '../src/builder/factCheck';
import { buildJudgePrompt } from '../src/learning/judge';
import type { ComponentView, LldFact, OpenQuestion } from '../src/shared/types';

const q = (over: Partial<OpenQuestion>): OpenQuestion => ({ id: 'Q1', severity: 'MAJOR', question: 'What is it?', ...over });
const comp = (name: string, over: Partial<ComponentView> = {}): { components: ComponentView[] } => ({ components: [{ name, usedBy: [], known: false, questionId: 'C1', ...over }] });
const ask = (name: string, over: Partial<ComponentView> = {}) => recommendedAnswer(q({ id: 'C1', kind: 'component', component: name }), comp(name, over));

test('the answer of the analysis wins, a TODO is none', () => {
    assert.equal(recommendedAnswer(q({ proposedDefault: ' /invoices ' })), '/invoices');
    assert.equal(recommendedAnswer(q({ proposedDefault: '<TODO:ask>' })), undefined);
    assert.equal(recommendedAnswer(q({ kind: 'component', component: 'X API', proposedDefault: 'As in Section 4.' })), 'As in Section 4.');
});

test('a component without one gets an answer that fits what it is and invents no address', () => {
    assert.match(ask('Order-Warehouse.liquid')!, /Maps folder of the Logic App/);
    const api = ask('Warehouse REST API through APIM', { how: 'POST {Order-ApiBaseUrl}/v1/orders, body from the Liquid map.' })!;
    assert.match(api, /^Plain HTTP action through APIM/);
    assert.match(api, /The documents say: POST \{Order-ApiBaseUrl\}\/v1\/orders, body from the Liquid map\. Any 2xx is a success and the response body is not used/);
    assert.match(ask('Token API')!, /uses the response as the documents describe/);
    assert.match(ask('Pricing engine')!, /only as the documents describe it/);
    assert.ok(![api, ask('Token API')!].some(x => /https?:\/\//.test(x)));
});

test('questions the tool asks itself have a recommendation, the scope of the project has not', () => {
    assert.match(recommendedAnswer(q({ id: 'D1', kind: 'fact', question: 'What prevents duplicates: …?' }))!, /treats the business key as unique/);
    assert.equal(recommendedAnswer(q({ kind: 'template', question: 'wf-A step 6 "POST the order": action.http needs method, and the LLD gives no value.' })), 'POST');
    assert.match(recommendedAnswer(q({ kind: 'template', question: 'wf-A step 6 "Post it": no retry count' }))!, /stays open as a TODO/);
    assert.equal(recommendedAnswer(q({ kind: 'change' })), 'Keep it.');
    assert.equal(recommendedAnswer(q({ kind: 'workflow', question: 'Should it be built here?' })), undefined);
});

test('use all: not the blockers, not what is answered, not a text with a part to fill in', () => {
    const list = [
        q({ id: 'C1', severity: 'BLOCKER', kind: 'component', component: 'X API' }),
        q({ id: 'Q1', proposedDefault: '/invoices' }), q({ id: 'Q2', proposedDefault: '10', answer: '5' }), q({ id: 'Q3', proposedDefault: '10', sampleDocId: 'd' }),
        q({ id: 'Q4', question: 'What is the workflow name?' }), q({ id: 'Q5', question: 'Who owns it?' }),
        q({ id: 'G1', kind: 'gap', proposedDefault: 'A generic action with <TODO> values' }),
    ];
    assert.deepEqual(Object.keys(bulkAnswers(list)), ['Q1', 'G1']);
});

const ANSWER = {
    summary: 'Orders.', profile: 'A', openQuestions: [], appSettings: [], connections: [],
    workflows: [{ name: 'wf-Order', profile: 'A', trigger: { title: 'Receive', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: '6', title: 'POST the order to the warehouse', container: 'Try', candidates: ['action.http'],
        template: { why: 'Delivers it.', inputs: [{ name: 'API base URL', kind: 'setting', ref: 'Order-ApiBaseUrl' }], outputs: [], sources: ['4'] } }] }],
    components: [{ name: 'Warehouse API', role: 'Takes the orders', usedBy: ['wf-Order'], known: false, question: 'What does it answer?', severity: 'MAJOR', proposedDefault: 'Assumed: zebra2xx means accepted.' }],
};

test('analysis: the recommended answer of a component is asked for and kept, and is no known value until it is accepted', () => {
    const prompt = buildAnalyzePrompt({ lib: lib(), docs: [{ name: 'l.md', role: 'lld', text: 'x' }], budgetChars: 200_000 });
    assert.match(prompt, /With every such question give "proposedDefault"/);
    assert.match(prompt, /FAILS and the Catch handles it \(BIA-06\)/);
    assert.deepEqual(analysisIssues(ANSWER).filter(i => i.path.startsWith('components')), []);
    const a = parseAnalysis(ANSWER, lib(), 'm');
    const c1 = a.openQuestions.find(x => x.kind === 'component')!;
    assert.equal(c1.proposedDefault, 'Assumed: zebra2xx means accepted.');
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.setAnalysis(a);
    assert.ok(!s.sourceCorpus().includes('zebra2xx'));
    s.answerQuestion(c1.id, c1.proposedDefault!);
    assert.ok(s.sourceCorpus().includes('zebra2xx'));
});

test('template check: a title that says POST gives the method', () => {
    const missing = (title: string) => {
        const a = parseAnalysis({ ...ANSWER, workflows: [{ ...ANSWER.workflows[0], steps: [{ ...ANSWER.workflows[0].steps[0], title }] }] }, lib(), 'm');
        return checkTemplates(lib(), a, []).findings.filter(f => f.kind === 'missing').map(f => f.message).join();
    };
    assert.ok(!missing('POST the order to the warehouse').includes('method'));
    assert.match(missing('Send the order to the warehouse'), /needs method/);
});

test('tracked property: the name is found with its value beside it or in the key', () => {
    const fact = (key: string, value: string): LldFact => ({ id: 'F1', key, value, scope: 'global', step: 'TRIGGER', verified: true, quote: 'Tracked property on the trigger: orderNumber = messageId of the message.', version: 1 } as LldFact);
    for (const f of [fact('trigger.trackedProperty', 'orderNumber = messageId of the message'), fact('trigger.trackedProperty', 'orderNumber'), fact('trackedProperty.orderNumber', 'messageId of the message')]) {
        assert.deepEqual(trackedFacts([f]).map(x => x.name), ['orderNumber'], f.value);
        assert.match(trackedFinding({ type: 'ServiceProvider' }, [f], 'trigger', 'TRIGGER')!, /"orderNumber"/);
        assert.equal(trackedFinding({ type: 'ServiceProvider', trackedProperties: { orderNumber: "@triggerBody()?['messageId']" } }, [f], 'trigger', 'TRIGGER'), undefined);
    }
    assert.deepEqual(trackedFacts([fact('trigger.trackedProperty', 'the number of the order')]), []);
});

test('the quality judge knows the names the skeleton of the project gives', () => {
    const p = buildJudgePrompt('llm', { lib: lib(), workflowName: 'wf-Order', workflowJson: '{}', lldText: '', issues: [], language: 'English', budgetChars: 60_000 });
    assert.match(p, /used exactly as written: Initialize_variables, Try, Catch/);
});

test('a component the documents describe fully is not asked about, one with a gap is', () => {
    const how = 'Plain HTTP action, POST {Order-ApiBaseUrl}/v1/orders, key header from Order-ApiSubscriptionKey';
    const parse = (over: object) => parseAnalysis({ ...ANSWER, components: [{ ...ANSWER.components[0], ...over }] }, lib(), 'm');
    const done = parse({ question: '', how });
    assert.deepEqual([done.openQuestions.length, done.components![0].known, done.components![0].knownAs], [0, true, 'described in the documents']);
    assert.equal(parse({ question: '', how: '' }).openQuestions[0].kind, 'component', 'nothing says how it is called');
    assert.equal(parse({ question: undefined, how }).openQuestions[0].kind, 'component', 'left out is not the same as nothing to ask');
    assert.equal(parse({ how }).openQuestions[0].question, 'What does it answer?');
});
