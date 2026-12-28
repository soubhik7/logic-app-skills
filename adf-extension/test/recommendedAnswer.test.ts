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
import { userPropertyFacts, userPropertyFinding } from '../src/builder/factCheck';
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
    assert.match(ask('Sales notebook on Databricks')!, /notebook activity on its linked service/);
    assert.match(ask('usp_LogLoad')!, /Stored procedure activity/);
    const api = ask('Warehouse REST API through APIM', { how: 'POST {Order_ApiBaseUrl}/v1/orders, body from the lookup.' })!;
    assert.match(api, /^Web activity through APIM/);
    assert.match(api, /The documents say: POST \{Order_ApiBaseUrl\}\/v1\/orders, body from the lookup\. Any 2xx is a success and the response body is not used/);
    assert.match(ask('Token API')!, /uses the response as the documents describe/);
    assert.match(ask('Pricing engine')!, /only as the documents describe it/);
    assert.ok(![api, ask('Token API')!].some(x => /https?:\/\//.test(x)));
});

test('questions the tool asks itself have a recommendation, the scope of the project has not', () => {
    assert.match(recommendedAnswer(q({ id: 'D1', kind: 'fact', question: 'What prevents duplicates: …?' }))!, /overwritten before it is loaded, or merged on the business key/);
    assert.equal(recommendedAnswer(q({ kind: 'template', question: 'PL_A step 6 "POST the order": action.webActivity needs method, and the LLD gives no value.' })), 'POST');
    assert.match(recommendedAnswer(q({ kind: 'template', question: 'PL_A step 6 "Post it": no retry count' }))!, /stays open as a TODO/);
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
    workflows: [{ name: 'PL_Order', profile: 'A', trigger: { title: 'Nightly', candidates: ['trigger.schedule'] }, steps: [{ id: '6', title: 'POST the order to the warehouse', container: '$root', candidates: ['action.webActivity'],
        template: { why: 'Delivers it.', inputs: [{ name: 'API base URL', kind: 'setting', ref: 'Order_ApiBaseUrl' }], outputs: [], sources: ['4'] } }] }],
    components: [{ name: 'Warehouse API', role: 'Takes the orders', usedBy: ['PL_Order'], known: false, question: 'What does it answer?', severity: 'MAJOR', proposedDefault: 'Assumed: zebra2xx means accepted.' }],
};

test('analysis: the recommended answer of a component is asked for and kept, and is no known value until it is accepted', () => {
    const prompt = buildAnalyzePrompt({ lib: lib(), docs: [{ name: 'l.md', role: 'lld', text: 'x' }], budgetChars: 200_000 });
    assert.match(prompt, /With every such question give "proposedDefault"/);
    assert.match(prompt, /what is a success and what an error/);
    assert.deepEqual(analysisIssues(ANSWER).filter(i => i.path.startsWith('components')), []);
    const a = parseAnalysis(ANSWER, lib(), 'm');
    const c1 = a.openQuestions.find(x => x.kind === 'component')!;
    assert.equal(c1.proposedDefault, 'Assumed: zebra2xx means accepted.');
    const s = new BuilderSession(newSessionData('DataFactory'));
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

test('user property: the name is found with its value beside it or in the key', () => {
    const fact = (key: string, value: string): LldFact => ({ id: 'F1', key, value, scope: 'global', step: 'S1', verified: true, quote: 'User property on the copy: SourceTable = the table name.', version: 1 } as LldFact);
    for (const f of [fact('copy.userProperty', 'SourceTable = the table name'), fact('copy.userProperty', 'SourceTable'), fact('userProperty.SourceTable', 'the table name')]) {
        assert.deepEqual(userPropertyFacts([f]).map(x => x.name), ['SourceTable'], f.value);
        assert.match(userPropertyFinding({ type: 'Copy' }, [f], 'action', 'S1')!, /"SourceTable".*\(USER-PROPERTY\)/);
        assert.equal(userPropertyFinding({ type: 'Copy', userProperties: [{ name: 'SourceTable', value: '@item().TableName' }] }, [f], 'action', 'S1'), undefined);
        assert.equal(userPropertyFinding({ type: 'ScheduleTrigger' }, [f], 'trigger', 'TRIGGER'), undefined, 'a trigger has none');
    }
    assert.deepEqual(userPropertyFacts([fact('copy.userProperty', 'the name of the table')]), []);
});

test('the quality judge gets the naming standard of the skills', () => {
    const p = buildJudgePrompt('llm', { lib: lib(), workflowName: 'PL_Order', workflowJson: '{}', lldText: '', issues: [], language: 'English', budgetChars: 60_000 });
    assert.match(p, /NAMING STANDARD[\s\S]*pipeline[\s\S]*activit/i);
});

test('a component the documents describe fully is not asked about, one with a gap is', () => {
    const how = 'Web activity, POST {Order_ApiBaseUrl}/v1/orders, key header from Key Vault';
    const parse = (over: object) => parseAnalysis({ ...ANSWER, components: [{ ...ANSWER.components[0], ...over }] }, lib(), 'm');
    const done = parse({ question: '', how });
    assert.deepEqual([done.openQuestions.length, done.components![0].known, done.components![0].knownAs], [0, true, 'described in the documents']);
    assert.equal(parse({ question: '', how: '' }).openQuestions[0].kind, 'component', 'nothing says how it is called');
    assert.equal(parse({ question: undefined, how }).openQuestions[0].kind, 'component', 'left out is not the same as nothing to ask');
    assert.equal(parse({ how }).openQuestions[0].question, 'What does it answer?');
});
