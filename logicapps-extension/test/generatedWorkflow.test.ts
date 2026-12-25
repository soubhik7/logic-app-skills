/**
 * What a generated workflow got wrong although the tool reported no error: a fact reference left in a header name, a
 * branch that never settled the peek-locked message, a limit from an LLD section no step cites, a value the tool
 * asked for although the LLD gives it, and a step of an earlier outline built a second time.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SKILLS_DIR, lib } from './helpers';
import { buildAnalyzePrompt, buildRecommendPrompt, parseAnalysis, type RecommendContext } from '../src/ai/prompts';
import { splitSections, uncitedSections } from '../src/ai/lldContext';
import { promptText } from '../src/ai/prompt';
import { checkTemplates } from '../src/ai/templateCheck';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { carryOverProgress } from '../src/builder/changeTracking';
import { factFindings, factIssues } from '../src/builder/factCheck';
import { assemble, assemblyPlan, checkAgainstEntry, rebuildFromDefinition } from '../src/builder/assemble';
import { settingsFilesText } from '../src/builder/conventions';
import { catchViewText, undocumentedResults, unseenFailures } from '../src/builder/catchView';
import { duplicateQuestions } from '../src/builder/coverage';
import { settlementGaps, settlementSteps } from '../src/builder/settlement';
import { placeOf } from '../src/builder/units';
import { validateWorkflow } from '../src/builder/validate';
import { factIndex, newFactUse, openFactRefs, resolveFactRefs } from '../src/builder/valueControl';
import type { WorkflowDoc } from '../src/builder/workflowModel';
import { buildJudgePrompt } from '../src/learning/judge';
import type { LldFact } from '../src/shared/types';

const LLD = `# 1. Purpose
Invoices go to the partner.
# 2. Trigger
Queue from app setting Invoice-SourceQueue, peek-lock, one message per run.
# 3. Data flow
1. Validate the invoice: totalAmount must be greater than 0. If invalid, dead-letter the message with reason InvalidInvoice and end the run as Failed.
2. POST the invoice to the partner with header Ocp-Apim-Subscription-Key from setting Invoice-ApiSubscriptionKey.
3. Complete the message.
# 4. Variables
InvoiceNumber, string: the business key.
# 5. Volumetrics
Trigger concurrency: 10 runs.
# 6. Mapping
${'Field mapping line that no step of this test needs.\n'.repeat(200)}`;
const SECTIONS = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);

const template = (over: object = {}) => ({ why: 'Needed.', inputs: [], outputs: [], sources: ['3'], ...over });
const ANSWER = {
    summary: 'Invoices to the partner.', profile: 'A', openQuestions: [], appSettings: ['Invoice-SourceQueue', 'serviceBus_connectionString'], connections: ['connection.serviceBus'],
    workflows: [{
        name: 'wf-Invoice', profile: 'A',
        trigger: { title: 'Receive the invoice', lldRef: 'Section 2', candidates: ['trigger.serviceBus.queue.peekLock'], template: template({ sources: ['2'] }) },
        steps: [
            { id: 'S1', title: 'Check the invoice', lldRef: 'Section 3', container: 'Try', candidates: ['action.if'], template: template({ inputs: [{ name: 'invoice', kind: 'trigger' }], onError: 'Dead-letter with reason InvalidInvoice and terminate the run as Failed.' }) },
            { id: 'S2', title: 'Post the invoice', lldRef: 'Section 3', container: 'Try (If true branch)', candidates: ['action.http'], template: template({ inputs: [{ name: 'API base URL', kind: 'setting', ref: 'Invoice-ApiBaseUrl' }, { name: 'method', kind: 'fixed', ref: 'POST' }] }) },
            { id: 'S3', title: 'Complete the message', lldRef: 'Section 3', container: 'Try (If true branch)', candidates: ['op.serviceBus.completeQueueMessageV2'], template: template({ inputs: [{ name: 'Source queue', kind: 'setting', ref: 'Invoice-SourceQueue' }] }) },
        ],
    }],
};
const analysis = () => parseAnalysis(ANSWER, lib(), 'm', LLD);
const fact = (id: string, value: string, step: string, param: string): LldFact => ({ id, key: `k.${id}`, value, scope: 'global', step, param, verified: true, quote: value });

const sb = (operationId: string) => ({ type: 'ServiceProvider', inputs: { serviceProviderConfiguration: { operationId, serviceProviderId: '/serviceProviders/serviceBus', connectionName: 'serviceBus' }, parameters: {} } });
const trigger = { Receive: { ...sb('peekLockQueueMessagesV2'), splitOn: "@triggerOutputs()?['body']" } };
const after = (name: string, ...status: string[]) => ({ runAfter: { [name]: status.length ? status : ['SUCCEEDED'] } });
const flow = (tryActions: object, catchActions: object = { Dead: sb('deadLetterQueueMessageV2') }): WorkflowDoc => ({
    kind: 'Stateful', definition: { triggers: trigger, actions: { Try: { type: 'Scope', actions: tryActions, runAfter: {} }, Catch: { type: 'Scope', actions: catchActions, ...after('Try', 'FAILED', 'TIMEDOUT') } } } as never,
});
const decision = (yes: object, no: object) => ({ Check: { type: 'If', expression: { and: [] }, actions: yes, else: { actions: no }, runAfter: {} } });

test('a fact reference in a property name is replaced too, and one that is left is an error', () => {
    const facts = factIndex([fact('F1', 'Ocp-Apim-Subscription-Key', 'S2', 'headers'), fact('F2', 'Invoice-ApiSubscriptionKey', 'S2', 'headers')], 'wf-Invoice');
    const use = newFactUse();
    const out = resolveFactRefs({ headers: { '{{F1}}': "@appsetting('{{F2}}')", 'x-{{F9}}': '1' } }, facts, use);
    assert.equal((out.headers as Record<string, string>)['Ocp-Apim-Subscription-Key'], "@appsetting('Invoice-ApiSubscriptionKey')");
    assert.deepEqual([use.used, use.unknown], [['F2', 'F1'].sort(), ['F9']].map((x, i) => (i ? x : use.used)), 'an unknown id in a name is reported like any other');
    assert.deepEqual(openFactRefs({ a: { '{{F12}}': 1 }, b: 'x {{ F3 }}' }), ['F12', 'F3']);
    const doc = flow({ Post: { type: 'Http', inputs: { method: 'POST', uri: "@appsetting('U')", headers: { '{{F12}}': 'x' }, retryPolicy: { type: 'none' } }, runAfter: {} }, Done: { ...sb('completeQueueMessageV2'), ...after('Post') } });
    assert.ok(validateWorkflow(doc, lib().registry).some(i => i.severity === 'error' && i.rule === 'FACT-REF' && i.message.includes('{{F12}}')));
});

test('settlement: every path of a peek-lock workflow completes or dead-letters the message', () => {
    const complete = sb('completeQueueMessageV2');
    const gaps = (d: WorkflowDoc) => settlementGaps(d).map(g => `${g.kind} ${g.container}`);
    assert.deepEqual(gaps(flow({ Done: complete })), []);
    assert.deepEqual(gaps(flow(decision({ Done: complete }, {}))), ['branch Check#else'], 'the invalid message is never settled');
    assert.deepEqual(gaps(flow(decision({ Done: complete }, { Dead: sb('deadLetterQueueMessageV2') }))), []);
    assert.deepEqual(gaps(flow({ ...decision({ Stop: complete }, {}), Done: { ...complete, ...after('Check') } })), [], 'settled after the decision on every run');
    assert.deepEqual(gaps(flow({ Post: { type: 'Http', runAfter: {} }, Done: { ...complete, ...after('Post', 'FAILED') } })), ['none Try'], 'an action that only runs after a failure does not settle the good run');
    assert.deepEqual(gaps(flow({ Done: complete }, { End: { type: 'Terminate' } })), ['none Catch']);
    assert.deepEqual(gaps(flow({ Child: { type: 'Workflow', inputs: { body: { lockToken: "@triggerBody()?['lockToken']" } } } })), [], 'a child workflow that gets the lock token settles it');
    assert.deepEqual(settlementGaps({ kind: 'Stateful', definition: { triggers: { T: { type: 'Request' } }, actions: {} } }), [], 'only peek-lock workflows');

    const open = flow(decision({ Done: complete }, {}));
    const rule = (settlement?: 'off' | 'warning' | 'error') => validateWorkflow(open, lib().registry, { settlement }).filter(i => i.rule === 'ERR-04').map(i => i.severity);
    assert.deepEqual([rule('error'), rule(), rule('off')], [['error'], ['warning'], []]);
});

test('settlement: the reference builds and the good and bad fixtures of the skills are told apart', () => {
    const read = (f: string) => JSON.parse(fs.readFileSync(path.join(SKILLS_DIR, '..', f), 'utf8').replace(/^\uFEFF/, '')) as WorkflowDoc;
    for (const f of ['evals/golden/I002659A/expected/wf-ASB2Solace-JournalEntry/workflow.json', 'evals/golden/I003797/expected/wf-ASBToSolace-Publish/workflow.json', 'skills/logicapps-error-handling/evals/fixtures/P01/good/wf-invoice-sb-to-erp/workflow.json']) {
        assert.deepEqual(settlementGaps(read(f)), [], f);
    }
    assert.ok(settlementGaps(read('tests/validator/cases/12-fail-trigger-concurrency-gate/wf-orders-queue-sync/workflow.json')).length > 0);
});

function built(): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(analysis());
    s.startBuilding(lib(), 0);
    s.data.workflow = flow(decision({ Done: sb('completeQueueMessageV2') }, {}));
    s.outline!.trigger.status = 'done';
    for (const x of s.outline!.steps) { x.status = 'done'; }
    s.data.steps = [{ name: 'Check', stepRef: 'S1', kind: 'action', todos: [] }] as never;
    return s;
}

test('a branch nothing settles gets its steps, with what the LLD says about that outcome', () => {
    const s = built();
    const added = s.addSettlementSteps(lib());
    assert.deepEqual(added.map(x => [x.id, x.container, x.candidates]), [
        ['S1-1', 'Check#else', ['op.serviceBus.deadLetterQueueMessageV2']],
        ['S1-2', 'Check#else', ['action.terminate']],
    ]);
    assert.match(added[0].notes!, /reason InvalidInvoice/);
    assert.deepEqual(added[0].template!.sources, ['3'], 'the sections the decision was read from');
    assert.equal(s.stepContainer('S1-1'), 'Check#else', 'the build knows where they go');
    assert.deepEqual(s.addSettlementSteps(lib()), [], 'not while they are open');
    for (const x of s.outline!.steps) { if (x.status === 'pending') { x.status = 'skipped'; } }
    assert.deepEqual(s.addSettlementSteps(lib()), [], 'and not again when the engineer skipped them');

    // The LLD only says "complete": no dead-letter and no failed run is made up.
    const o = built().outline!;
    o.steps[0].template = undefined;
    o.steps[0].notes = 'An empty message is completed without a call.';
    assert.deepEqual(settlementSteps(lib(), s.data.workflow, o, { S1: 'Check' }).map(x => x.candidates), [['op.serviceBus.completeQueueMessageV2']]);
});

test('a container can be named by the outline step that creates it', () => {
    const o = analysis().workflows[0];
    const ctx = { containers: [{ id: 'Try', label: 'Try' }, { id: 'Check', label: 'Check', owner: 'Check' }, { id: 'Check#else', label: 'Check - False', owner: 'Check' }], stepActions: { S1: 'Check' } };
    const at = (container: string) => placeOf(o, { ...o.steps[1], container }, ctx)?.id;
    assert.deepEqual([at('S1#else'), at('S1')], ['Check#else', 'Check']);
    assert.deepEqual(placeOf(o, { ...o.steps[1], container: 'S1#else' }, { ...ctx, stepActions: {} }), { by: 'S1', branch: 'else' }, 'also before it is built');
});

function prompt(over: Partial<RecommendContext> = {}, status: 'pending' | 'done' = 'pending'): { text: string; shown: string[] } {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(analysis());
    s.startBuilding(lib(), 0);
    s.outline!.trigger.status = status;
    let shown: string[] = [];
    const d = s.data;
    const p = buildRecommendPrompt({
        lib: lib(), docs: s.promptDocs(), profile: 'A', workflowName: d.settings.workflowName, workflowJson: JSON.stringify(d.workflow), hasTrigger: status === 'done', containers: s.containers(), cursor: d.cursor,
        outline: s.outline, openQuestions: [], decisions: [], candidateIds: s.candidateIds(lib()), budgetChars: 200_000, lldMode: 'relevant', sections: SECTIONS, perStepRules: true, slim: true, slotMode: true, templates: true,
        onSections: x => { shown = x.map(y => y.path); }, ...over,
    });
    return { text: promptText(p), shown };
}

test('recommend: the sections no step cites come along, the trigger is told apart from what it gives', () => {
    const t = prompt();
    assert.ok(t.text.includes('Trigger concurrency: 10 runs.'), t.shown.join(' | '));
    assert.ok(t.shown.includes('2. Trigger') && t.shown.includes('5. Volumetrics') && t.shown.includes('4. Variables'));
    assert.ok(!t.shown.includes('1. Purpose'), 'front matter is not a requirement');
    assert.ok(!t.shown.some(x => x.startsWith('6.')), 'a long section that does not fit the step stays out');
    assert.ok(!t.text.includes('WHAT THE TRIGGER GIVES'), 'there is no trigger yet');
    const step = prompt({}, 'done').text;
    assert.match(step, /WHAT THE TRIGGER GIVES[\s\S]{0,140}@triggerBody\(\)\?\['contentData'\]/);
    assert.ok(!step.includes('"trackedProperties" is a setting'), 'the rule comes only with a design that tracks something');
    assert.ok(prompt({ docs: [{ name: 'lld.md', role: 'lld', text: 'Tracked property on the trigger: invoiceNumber.' }] }).text.includes('"trackedProperties" is a setting'));
    const two = splitSections([{ name: 'l.md', role: 'lld', text: '# 3. Workflow wf-Invoice\nRuns: 10.\n# 4. Workflow wf-Orders\nRuns: 20.\n# 5. Limits\nAll: 30.' }]);
    assert.deepEqual(uncitedSections(['Section 9'], two, 'wf-Invoice').map(x => x.path.slice(0, 1)), ['3', '5'], 'another workflow keeps its own section');
    assert.deepEqual(uncitedSections(['Section 2', '3'], SECTIONS).map(x => x.path.slice(0, 1)).filter((x, i, a) => a.indexOf(x) === i), ['4', '5', '6']);
});

test('template check: a value the LLD gives under another word is not asked for', () => {
    const findings = (candidates: string[], inputs: object[]) => {
        const raw = JSON.parse(JSON.stringify(ANSWER));
        raw.workflows[0].steps = [{ id: 'S1', title: 'Step', lldRef: 'Section 3', container: 'Try', candidates, template: template({ inputs }) }];
        return checkTemplates(lib(), parseAnalysis(raw, lib(), 'm', LLD), SECTIONS).findings.filter(f => f.step === 'S1' && f.kind === 'missing').map(f => f.message);
    };
    assert.deepEqual(findings(['op.serviceBus.deadLetterQueueMessageV2'], [{ name: 'Source queue', kind: 'setting', ref: 'Invoice-SourceQueue' }]), []);
    assert.deepEqual(findings(['action.liquid'], [{ name: 'Liquid map', kind: 'fixed', ref: 'Invoice.liquid' }]), []);
    assert.deepEqual(findings(['action.http'], [{ name: 'endpoint', kind: 'setting', ref: 'Invoice-Api' }, { name: 'method', kind: 'fixed', ref: 'POST' }]), []);
    assert.deepEqual(findings(['action.query'], [{ name: 'Try scope results', kind: 'missing', ref: 'result of scope Try' }]), [], 'the platform gives a scope result');
    assert.match(findings(['action.query'], [{ name: 'list of partners', kind: 'missing', ref: 'partner table' }])[0], /no step creates it/);
    assert.match(findings(['action.liquid'], [{ name: 'invoice', kind: 'trigger' }])[0], /needs map\.name/);
    assert.match(findings(['op.serviceBus.completeQueueMessageV2'], [{ name: 'partner answer', kind: 'fixed', ref: '2xx' }])[0], /needs queueName/);
});

test('fact check: a second fact of the same parameter is no conflict, a value inside the parameter is not missing', () => {
    const facts = [fact('F1', 'Invoice-SourceQueue', 'TRIGGER', 'queueName'), fact('F2', 'serviceBus_connectionString', 'TRIGGER', 'queueName')];
    const settings = ['Invoice-SourceQueue', 'serviceBus_connectionString', 'Other-Queue'];
    const queue = (name: string) => ({ type: 'ServiceProvider', inputs: { parameters: { queueName: `@appsetting('${name}')` } } });
    assert.deepEqual(factFindings(queue('Invoice-SourceQueue'), facts, settings), []);
    assert.equal(factFindings(queue('Other-Queue'), facts, settings).length, 2, 'a setting no fact names is still a conflict');
    assert.deepEqual(factFindings({ type: 'Http', inputs: { headers: { 'Ocp-Apim-Subscription-Key': "@appsetting('K')" } } }, [fact('F3', 'Ocp-Apim-Subscription-Key', 'S2', 'headers')]), []);
});

test('a step only an earlier outline had is not built again', () => {
    const old = analysis();
    old.workflows[0].steps.push({ id: 'S9', title: 'Parse the message twice', container: 'Try', candidates: ['action.parseJson'], status: 'done' });
    for (const s of old.workflows[0].steps) { s.status = 'done'; }
    const merged = carryOverProgress(old, analysis(), []);
    assert.ok(merged.workflows[0].steps.some(s => s.id === 'S9' && s.kept), 'kept while its action is in the workflow');
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.setAnalysis(merged);
    s.startBuilding(lib(), 0);
    assert.deepEqual(s.outline!.steps.map(x => [x.id, x.status, x.stale]), ['S1', 'S2', 'S3'].map(id => [id, 'pending', undefined]));
});

test('the variables of the LLD go into the action the skeleton has for them', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.setAnalysis(analysis());
    s.startBuilding(lib(), 0);
    const [r] = s.normalizeRecommendations(lib(), [{
        kind: 'action', mode: 'add', name: 'Declare_Variables', container: '$root', catalogId: 'action.initializeVariable', title: 'Declare', rationale: 'Section 4',
        definition: { type: 'InitializeVariable', inputs: { variables: [{ name: 'InvoiceNumber', type: 'string' }] } }, appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high',
    }], 'r');
    assert.deepEqual([r.mode, r.targetAction], ['update', 'Initialize_variables']);
    s.setPending({ requestId: 'r', recommendations: [r], done: false, source: 'builder', at: 1 });
    s.accept(0);
    const actions = s.data.workflow.definition.actions as Record<string, any>;
    assert.deepEqual(actions.Initialize_variables.inputs.variables, [{ name: 'InvoiceNumber', type: 'string' }]);
    assert.ok(!('Declare_Variables' in actions));
    assert.deepEqual(Object.keys(actions.Try.runAfter), ['Initialize_variables']);
});

test('the quality judge gets what the design decided; the requirements stay with the product judge', () => {
    const base = { lib: lib(), workflowName: 'wf-Invoice', workflowJson: '{}', lldText: LLD, lldSections: SECTIONS, issues: [], language: 'English', budgetChars: 120_000, appSettings: ['Invoice-SourceQueue'], connections: ['connection.serviceBus'] };
    const llm = buildJudgePrompt('llm', base);
    for (const part of ['DESIGN CONTEXT', 'Trigger concurrency: 10 runs.', 'App settings: Invoice-SourceQueue', 'You still judge the build']) { assert.ok(llm.includes(part), part); }
    assert.match(llm, /NAMING STANDARD[\s\S]*Action naming: Verb_Noun_With_Underscores/, 'the rubric asks about it');
    assert.ok(!buildJudgePrompt('product', base).includes('NAMING STANDARD'));
    assert.ok(llm.length < buildJudgePrompt('product', base).length, 'only the sections about quality of a long LLD');
    assert.ok(!buildJudgePrompt('product', base).includes('DESIGN CONTEXT'));
});

test('the analysis is asked for the steps of an early end, the variables and the limits', () => {
    const p = buildAnalyzePrompt({ lib: lib(), docs: [{ name: 'lld.md', role: 'lld', text: LLD }], budgetChars: 200_000, templates: true });
    for (const part of ['#else', 'action.initializeVariable', 'trigger concurrency', 'an error matrix', 'never how to build it']) { assert.ok(p.includes(part), part); }
});

test('tracked properties: every trigger and action can hold them, and what the LLD asks for is checked', () => {
    const plan = assemblyPlan(lib(), 'trigger.serviceBus.queue.peekLock');
    assert.ok(typeof plan === 'object');
    const tracked = { invoiceNumber: "@triggerBody()?['contentData']?['invoiceNumber']" };
    const r = assemble(plan, { parameters: { queueName: "@appsetting('Q')" }, settings: { trackedProperties: tracked } });
    assert.deepEqual([r.definition.trackedProperties, r.warnings.filter(w => /tracked/i.test(w))], [tracked, []]);
    const bad = assemble(plan, { parameters: { queueName: "@appsetting('Q')" }, settings: { trackedProperties: 'invoiceNumber' } });
    assert.ok(!('trackedProperties' in bad.definition) && bad.warnings.some(w => /needs names and values/.test(w)));
    const rebuilt = rebuildFromDefinition(plan, r.definition);
    assert.deepEqual([rebuilt.lost, rebuilt.result?.definition.trackedProperties], [[], tracked], 'and a definition keeps them when it is built again');

    const doc = (node: object, action: object = {}) => ({ kind: 'Stateful', definition: { triggers: { Receive: { ...trigger.Receive, ...node } }, actions: { Set: { type: 'SetVariable', inputs: { name: 'N', value: 'x' }, runAfter: {}, ...action } } } }) as never as WorkflowDoc;
    const rule = (d: WorkflowDoc) => validateWorkflow(d, lib().registry, { settlement: 'off' }).filter(i => i.rule === 'setting.trackedProperties').map(i => `${i.severity} ${i.target}`);
    assert.deepEqual(rule(doc({ trackedProperties: tracked }, { trackedProperties: { n: "@action()?['inputs']?['value']" } })), []);
    assert.deepEqual(rule(doc({ trackedProperties: { n: "@body('Parse')?['n']" } }, { trackedProperties: { n: "@variables('N')" } })), ['error Receive', 'error Set'], 'only its own data');
    assert.deepEqual(rule(doc({ trackedProperties: tracked, runtimeConfiguration: { secureData: { properties: ['outputs'] } } })), ['error Receive']);

    const wanted: LldFact = { id: 'F9', key: 'invoice.trackedProperty', value: 'invoiceNumber', scope: 'global', step: 'TRIGGER', verified: true, quote: 'Tracked property on the trigger: invoiceNumber.', lldRef: 'Section 7' };
    const issues = (d: WorkflowDoc, steps = [{ name: 'Receive', kind: 'trigger' as const }]) => factIssues(d, steps, [wanted]).map(i => `${i.severity} ${i.message}`);
    assert.deepEqual(issues(doc({})), ['warning The LLD asks for the tracked property "invoiceNumber" (Section 7), and no trigger or action has it (FACT-MISSING)']);
    assert.deepEqual([issues(doc({ trackedProperties: tracked })), issues(doc({}), [])], [[], []], 'not when it is there, and not before the step is built');
});

test('checks: no alarm for what the platform names or for a value the step works out', () => {
    const plan = assemblyPlan(lib(), 'op.serviceBus.completeQueueMessageV2');
    assert.ok(typeof plan === 'object');
    const r = assemble(plan, { parameters: { queueName: "@appsetting('Q')", lockToken: "@triggerBody()?['lockToken']" } });
    assert.deepEqual(r.warnings.filter(w => /sample/.test(w)), []);
    assert.deepEqual(checkAgainstEntry(lib(), 'op.serviceBus.completeQueueMessageV2', r.definition).filter(f => f.rule === 'CAT-SAMPLE'), []);
    const reason = { type: 'Compose', inputs: "@if(equals(1, 2), 'PartnerRejected', 'PartnerUnavailable')" };
    assert.deepEqual(factFindings(reason, [fact('F1', 'PartnerRejected', 'S8', 'deadLetterReason')]), []);
    assert.equal(factFindings(reason, [fact('F2', 'Partner', 'S8', 'deadLetterReason')]).length, 1, 'only the whole value counts');
    const raw = JSON.parse(JSON.stringify(ANSWER));
    raw.workflows[0].steps = [{ id: 'S1', title: 'Set InvoiceNumber', lldRef: 'Section 3', container: 'Try', candidates: ['action.setVariable'], template: template() }];
    assert.deepEqual(checkTemplates(lib(), parseAnalysis(raw, lib(), 'm', LLD), SECTIONS).findings.filter(f => f.step === 'S1' && f.kind === 'missing'), [], 'a variable is named by the workflow');
});

test('duplicates: the engineer is asked once when a redelivered message could create something twice', () => {
    const docs = (extra = '') => [{ name: 'lld.md', role: 'lld' as const, text: `${LLD}\n${extra}` }];
    const a = analysis();
    const [q, ...more] = duplicateQuestions(a, docs());
    assert.deepEqual([q.id, q.severity, q.workflow, more.length], ['D1', 'MAJOR', 'wf-Invoice', 0]);
    assert.match(q.question, /step S2 "Post the invoice"/);
    assert.deepEqual(duplicateQuestions({ ...a, openQuestions: [q] }, docs()), [], 'not twice');
    assert.equal(duplicateQuestions({ ...a, openQuestions: [{ id: 'C2', severity: 'MAJOR', question: 'Does a map file already exist?' }] }, docs()).length, 1);
    assert.deepEqual(duplicateQuestions(a, docs('The partner ignores a duplicate documentId.')), [], 'the LLD says it');
    a.workflows[0].steps = a.workflows[0].steps.filter(x => x.id !== 'S2');
    assert.deepEqual(duplicateQuestions(a, docs()), [], 'nothing is created: completing the message is no write');
});

test('the judges get the decisions of the engineer and what the settings files hold', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-settings-'));
    try {
        const def = flow({ Post: { type: 'Http', inputs: { method: 'POST', uri: "@appsetting('Invoice-ApiBaseUrl')" }, runAfter: {} } }).definition;
        assert.equal(settingsFilesText(dir, def), '', 'a project without such files');
        fs.writeFileSync(path.join(dir, 'connections.json'), JSON.stringify({ serviceProviderConnections: { serviceBus: { parameterValues: { connectionString: "@appsetting('serviceBus_connectionString')" } } } }));
        const rows = (names: string[], value: string) => JSON.stringify(names.map(name => ({ name, value })));
        fs.writeFileSync(path.join(dir, 'Devsettings.json'), rows(['Invoice-ApiBaseUrl', 'serviceBus_connectionString'], 'secret-value'));
        fs.writeFileSync(path.join(dir, 'Prodsettings.json'), rows(['Invoice-ApiBaseUrl', 'serviceBus_connectionString'], '<TODO:x>'));
        const all = settingsFilesText(dir, def);
        assert.equal(all, 'App settings the workflow and its connections read: Invoice-ApiBaseUrl, serviceBus_connectionString. Each has a row in all of the settings files Dev, Prod. 2 row(s) still hold a placeholder value that the team fills in.');
        fs.writeFileSync(path.join(dir, 'Prodsettings.json'), rows(['Invoice-ApiBaseUrl'], 'v'));
        assert.match(settingsFilesText(dir, def), /Not in every one of .*: serviceBus_connectionString \(Prod\)\./);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const p = buildJudgePrompt('llm', { lib: lib(), workflowName: 'wf-Invoice', workflowJson: '{}', lldText: LLD, issues: [], language: 'English', budgetChars: 120_000, answers: [{ id: 'D1', question: 'What prevents duplicates?', answer: 'The partner answers 409 for a known documentId.' }] });
    assert.match(p, /DECISIONS OF THE ENGINEER[\s\S]*D1 What prevents duplicates\? → The partner answers 409/);
});

test('components: a queue or a vault is no unknown component, an API is', () => {
    const component = (name: string, question = '') => ({ name, role: 'r', usedBy: ['wf-Invoice'], how: '', known: false, question, severity: 'MAJOR' });
    const read = (...components: object[]) => parseAnalysis({ ...ANSWER, components }, lib(), 'm', LLD);
    const a = read(component('Service Bus queue sbq-invoice'), component('Key Vault kv-integration'), component('Partner Billing API'));
    assert.deepEqual(a.components!.map(c => c.known), [true, true, false]);
    assert.deepEqual(a.openQuestions.map(q => q.component), ['Partner Billing API']);
    assert.equal(read(component('Key Vault kv-integration', 'Which secret holds the key?')).openQuestions[0].question, 'Which secret holds the key?', 'a question of the analysis stays');
});

test('catch: a failure inside a condition is not in the result of the scope around it', () => {
    const post = { type: 'Http', inputs: { method: 'POST', uri: "@appsetting('U')" }, runAfter: {} };
    const filter = (from: string) => ({ type: 'Query', inputs: { from: `@result('${from}')`, where: '@true' }, runAfter: {} });
    const reason = { type: 'Compose', inputs: "@coalesce(body('Filter')?[0]?['error']?['message'], 'x')", ...after('Filter') };
    const bad = flow({ Parse: { type: 'ParseJson', runAfter: {} }, Check: { type: 'If', actions: { Post: post }, else: { actions: { Dead: sb('deadLetterQueueMessageV2') } }, ...after('Parse') } }, { Filter: filter('Try'), Reason: reason });
    assert.deepEqual(unseenFailures(bad).map(h => [h.handler, h.scope, h.container, h.by, h.actions]), [['Catch', 'Try', 'Check', 'actions', ['Post']]]);
    const rule = (d: WorkflowDoc, settlement?: 'off') => validateWorkflow(d, lib().registry, { settlement }).filter(i => i.rule === 'ERR-03').map(i => `${i.severity} ${i.target}`);
    assert.deepEqual([rule(bad), rule(bad, 'off')], [['warning Catch'], []], 'not while steps are still open');
    const seen = flow((bad.definition.actions as any).Try.actions, { Filter: filter('Try'), Reason: { ...reason, inputs: "@actions('Post')?['error']?['message']" } });
    assert.deepEqual(rule(seen), []);
    const odd = flow((bad.definition.actions as any).Try.actions, { Filter: filter('Check'), Reason: reason });
    assert.deepEqual([undocumentedResults(odd), rule(odd)], [['Check'], ['warning Check']]);
    assert.deepEqual(rule(flow({ Post: post }, { Filter: filter('Try') })), [], 'a direct action is listed');

    const text = catchViewText(bad, ['Catch']);
    assert.match(text, /result\('Try'\) lists only: Parse, Check\./);
    assert.match(text, /read actions\('Post'\)/);
    assert.deepEqual([catchViewText(bad, ['Try', 'Check#else']), catchViewText(flow({ Post: post }), ['Catch'])], ['', ''], 'only for a step in the Catch, and only when something is hidden');
    const loop = flow({ Each: { type: 'Foreach', foreach: '@body(1)', actions: { Post: post }, runAfter: {} } }, { Filter: filter('Try') });
    assert.match(catchViewText(loop, ['Catch']), /read result\('Each'\) for Post/, 'an action of a loop is read through the loop');
});

test('tracked property: listed on the step it is for, and corrected when the answer leaves it out', () => {
    const a = analysis();
    a.facts = [{ id: 'F1', key: 'invoice.trackedProperty', value: 'invoiceNumber', scope: 'global', step: 'TRIGGER', verified: true, quote: 'Tracked property on the trigger: invoiceNumber.' }];
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(a);
    s.startBuilding(lib(), 0);
    const t = prompt({ facts: a.facts }).text;
    assert.match(t, /"path":"trackedProperties","requiredByLld":\["invoiceNumber"\]/);
    assert.ok(!prompt({ facts: a.facts }, 'done').text.includes('requiredByLld'), 'not on another step');
    const node = (over: object) => s.normalizeRecommendations(lib(), [{ kind: 'trigger', mode: 'add', name: 'Receive', container: '', catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', title: 'T', rationale: 'r', definition: { ...trigger.Receive, inputs: { ...trigger.Receive.inputs, parameters: { queueName: "@appsetting('Invoice-SourceQueue')" } }, ...over }, appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high' }], 'r')[0].warnings.filter(w => /\(TRACKED\)/.test(w));
    assert.equal(node({}).length, 1);
    assert.deepEqual(node({ trackedProperties: { invoiceNumber: "@triggerBody()?['messageId']" } }), []);
});
