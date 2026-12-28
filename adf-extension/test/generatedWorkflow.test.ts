/**
 * What a generated pipeline got wrong although the tool reported no error: a fact reference left in a header name, a
 * failure path that ends the run as Succeeded, a limit from an LLD section no step cites, a value the tool asked for
 * although the LLD gives it, and a step of an earlier outline built a second time.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { lib } from './helpers';
import { buildAnalyzePrompt, buildRecommendPrompt, parseAnalysis, type RecommendContext } from '../src/ai/prompts';
import { splitSections, uncitedSections } from '../src/ai/lldContext';
import { promptText } from '../src/ai/prompt';
import { checkTemplates } from '../src/ai/templateCheck';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { carryOverProgress } from '../src/builder/changeTracking';
import { factFindings, factIssues } from '../src/builder/factCheck';
import { assemble, assemblyPlan, checkAgainstEntry, rebuildFromDefinition } from '../src/builder/assemble';
import { settingsFilesText } from '../src/builder/conventions';
import { deadHandlers, failureGaps, failureSteps, failureViewText, gapText } from '../src/builder/failurePath';
import { duplicateQuestions } from '../src/builder/coverage';
import { placeOf } from '../src/builder/units';
import { validateWorkflow } from '../src/builder/validate';
import { factIndex, newFactUse, openFactRefs, resolveFactRefs } from '../src/builder/valueControl';
import type { WorkflowDoc } from '../src/builder/workflowModel';
import { buildJudgePrompt } from '../src/learning/judge';
import type { LldFact } from '../src/shared/types';

const LLD = `# 1. Purpose
Orders go to the lake.
# 2. Trigger
Schedule, every day at 02:00 UTC.
# 3. Data flow
1. Check that the control table has rows. If there are none, end the run as Failed with code NO_TABLES.
2. Copy the orders to the raw zone with the batch id from global parameter Order_BatchId.
3. Post the result to the status API.
# 4. Variables
ErrorText, string: the message of the failed activity.
# 5. Volumetrics
Pipeline concurrency: 10 runs.
# 6. Mapping
${'Field mapping line that no step of this test needs.\n'.repeat(200)}`;
const SECTIONS = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);

const template = (over: object = {}) => ({ why: 'Needed.', inputs: [], outputs: [], sources: ['3'], ...over });
const ANSWER = {
    summary: 'Orders to the lake.', profile: 'A', openQuestions: [], appSettings: ['Order_BatchId', 'Status_Url'], connections: ['linkedService.azureSql'],
    workflows: [{
        name: 'PL_Orders', profile: 'A',
        trigger: { title: 'Nightly', lldRef: 'Section 2', candidates: ['trigger.schedule'], template: template({ sources: ['2'] }) },
        steps: [
            { id: 'S1', title: 'Check the control table', lldRef: 'Section 3', container: '$root', candidates: ['action.ifCondition'], template: template({ inputs: [{ name: 'rows', kind: 'trigger' }], onError: 'End the run as Failed with code NO_TABLES.' }) },
            { id: 'S2', title: 'Copy the orders', lldRef: 'Section 3', container: '$root', candidates: ['action.copy'], template: template({ inputs: [{ name: 'orders table', kind: 'fixed', ref: 'dbo.Orders' }], onError: 'Error code COPY_FAILED.' }) },
            { id: 'S3', title: 'Post the status', lldRef: 'Section 3', container: '$root', candidates: ['action.webActivity'], template: template({ inputs: [{ name: 'status url', kind: 'setting', ref: 'Status_Url' }, { name: 'method', kind: 'fixed', ref: 'POST' }] }) },
        ],
    }],
};
const analysis = () => parseAnalysis(ANSWER, lib(), 'm', LLD);
const fact = (id: string, value: string, step: string, param: string): LldFact => ({ id, key: `k.${id}`, value, scope: 'global', step, param, verified: true, quote: value });

const after = (deps: Record<string, string[]> | string, ...status: string[]) => ({ runAfter: typeof deps === 'string' ? { [deps]: status.length ? status : ['SUCCEEDED'] } : deps });
const copy = (run: object = { runAfter: {} }) => ({ type: 'Copy', typeProperties: { source: { type: 'AzureSqlSource' }, sink: { type: 'ParquetSink' } }, policy: { timeout: '0.02:00:00', retry: 3, retryIntervalInSeconds: 30 }, ...run });
const web = (run: object = { runAfter: {} }) => ({ type: 'WebActivity', typeProperties: { url: '@pipeline().globalParameters.Status_Url', method: 'POST', body: '{}' }, policy: { timeout: '0.00:01:00', retry: 0, retryIntervalInSeconds: 30 }, ...run });
const set = (variableName: string, value: string, run: object = { runAfter: {} }) => ({ type: 'SetVariable', typeProperties: { variableName, value }, ...run });
const fail = (run: object = { runAfter: {} }) => ({ type: 'Fail', typeProperties: { message: 'Load failed', errorCode: 'LOAD_FAILED' }, ...run });
const flow = (actions: object): WorkflowDoc => ({ kind: 'Pipeline', definition: { parameters: {}, variables: { ErrorText: { type: 'String' } }, triggers: {}, actions } as never });

test('a fact reference in a property name is replaced too, and one that is left is an error', () => {
    const facts = factIndex([fact('F1', 'x-batch-id', 'S3', 'headers'), fact('F2', 'Order_BatchId', 'S3', 'headers')], 'PL_Orders');
    const use = newFactUse();
    const out = resolveFactRefs({ headers: { '{{F1}}': '@pipeline().globalParameters.{{F2}}', 'x-{{F9}}': '1' } }, facts, use);
    assert.equal((out.headers as Record<string, string>)['x-batch-id'], '@pipeline().globalParameters.Order_BatchId');
    assert.deepEqual(use.unknown, ['F9'], 'an unknown id in a name is reported like any other');
    assert.deepEqual(openFactRefs({ a: { '{{F12}}': 1 }, b: 'x {{ F3 }}' }), ['F12', 'F3']);
    const doc = flow({ Post: { ...web(), typeProperties: { ...web().typeProperties, headers: { '{{F12}}': 'x' } } } });
    assert.ok(validateWorkflow(doc, lib().registry).some(i => i.severity === 'error' && i.rule === 'FACT-REF' && i.message.includes('{{F12}}')));
});

test('failure path: a failed activity ends the run as Failed, and somebody says why', () => {
    const gaps = (actions: object) => failureGaps(flow(actions)).map(g => `${g.kind} ${g.activity}${g.ends.length ? ` (${g.ends})` : ''}`);
    assert.deepEqual(gaps({ Copy: copy() }), ['unseen Copy'], 'the run fails, but nothing handles it');
    assert.deepEqual(gaps({ Copy: copy(), Log: set('ErrorText', 'x', after('Copy', 'FAILED')) }), ['masked Copy (Log)'], 'handler only: the run is Succeeded');
    assert.deepEqual(gaps({ Copy: copy(), Post: web(after('Copy')), Log: set('ErrorText', 'x', after('Copy', 'FAILED')) }).filter(x => x.includes('Copy')), ['masked Copy (Log)'].map(x => x.replace('masked', 'noFail')), 'a success branch beside it is skipped: the run is Failed without a message');
    assert.deepEqual(gaps({ Copy: copy(), Log: set('ErrorText', 'x', after('Copy', 'FAILED')), Stop: fail(after('Log', 'COMPLETED')) }), []);
    // One handler behind a sequence sees the failure of every activity before it.
    const sequence = { Copy: copy(), Post: web(after('Copy')), Log: set('ErrorText', 'x', after('Post', 'FAILED', 'SKIPPED')), Stop: fail(after('Log', 'COMPLETED')) };
    assert.deepEqual(gaps(sequence), []);
    assert.deepEqual(gaps({ ...sequence, Log: set('ErrorText', 'x', after('Post', 'FAILED')) }), ['unseen Copy'], 'a copy that fails skips the post: its handler never starts');
    // An If on a list of failed children ends the run itself.
    assert.deepEqual(gaps({ Each: { type: 'ForEach', typeProperties: {}, actions: { Copy: copy() }, runAfter: {} }, Any: { type: 'IfCondition', typeProperties: {}, actions: { Stop: fail() }, else: { actions: {} }, ...after('Each', 'COMPLETED') } }), []);
    assert.deepEqual(gaps({ Note: set('ErrorText', 'x') }), [], 'nothing here calls out of the run');
    assert.match(gapText({ activity: 'Copy', kind: 'masked', ends: ['Log'] }), /still ends as Succeeded.*'Log'.*\(ERR-03\)/);
});

test('failure path: a handler that waits for two failures never runs', () => {
    const doc = flow({ A: copy(), B: copy(), Log: web(after({ A: ['FAILED'], B: ['FAILED'] })) });
    assert.deepEqual(deadHandlers(doc), [{ handler: 'Log', waitsFor: ['A', 'B'] }]);
    assert.deepEqual(deadHandlers(flow({ A: copy(), LogA: web(after('A', 'FAILED')) })), []);
    const rules = (d: WorkflowDoc, failurePath?: 'off' | 'warning' | 'error') => validateWorkflow(d, lib().registry, { failurePath }).filter(i => /^ERR-0[136]$/.test(i.rule ?? '')).map(i => `${i.severity} ${i.rule} ${i.target}`);
    assert.ok(rules(doc).some(x => x.endsWith('ERR-01 Log')), rules(doc).join(' | '));
    const masked = flow({ Copy: copy(), Log: set('ErrorText', 'x', after('Copy', 'FAILED')) });
    assert.deepEqual([rules(masked, 'error'), rules(masked)], [['error ERR-03 Copy'], ['warning ERR-03 Copy']]);
    assert.ok(!rules(masked, 'off').some(x => x.includes('ERR-03')), 'not while steps are still open');
});

function built(doc: WorkflowDoc, names: Record<string, string>): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(analysis());
    s.startBuilding(lib(), 0);
    s.data.workflow = doc;
    s.outline!.trigger.status = 'done';
    for (const x of s.outline!.steps) { x.status = 'done'; }
    s.data.steps = Object.entries(names).map(([stepRef, name]) => ({ name, stepRef, kind: 'action', todos: [] })) as never;
    return s;
}

test('a failure path that masks the failure gets its Fail step, with what the LLD says about it', () => {
    const doc = () => flow({ Copy_Orders: copy(), Log_Failure: web(after('Copy_Orders', 'FAILED')) });
    const s = built(doc(), { S2: 'Copy_Orders', S3: 'Log_Failure' });
    const added = s.addFailureSteps(lib());
    assert.deepEqual(added.map(x => [x.id, x.container, x.candidates, x.dependsOn]), [['S2-F', '$root', ['action.fail'], ['S3']]]);
    assert.match(added[0].notes!, /"runAfter": \{"Log_Failure":\["COMPLETED"\]\}.*@activity\('Copy_Orders'\)\.error\.message.*COPY_FAILED/);
    assert.deepEqual(added[0].template!.sources, ['3'], 'the sections the step was read from');
    assert.deepEqual(s.addFailureSteps(lib()), [], 'not while it is open');
    for (const x of s.outline!.steps) { if (x.status === 'pending') { x.status = 'skipped'; } }
    assert.deepEqual(s.addFailureSteps(lib()), [], 'and not again when the engineer skipped it');

    // The LLD wants the pipeline to go on: no Fail step is made up.
    const o = built(doc(), {}).outline!;
    o.steps[1].template = undefined;
    o.steps[1].notes = 'When the copy fails, log it and continue with the next table.';
    assert.deepEqual(failureSteps(lib(), doc(), o, { S2: 'Copy_Orders' }), []);
    // A run that already ends as Failed needs no step.
    assert.deepEqual(failureSteps(lib(), flow({ Copy_Orders: copy() }), analysis().workflows[0], { S2: 'Copy_Orders' }), []);
});

test('the step that handles a failure is told what it can run after', () => {
    const text = failureViewText(flow({ Copy: copy(), Each: { type: 'ForEach', typeProperties: {}, actions: { Inner: web() }, ...after('Copy') } }));
    assert.match(text, /Activities that can fail, in order: Copy, Each\. Not handled yet: Copy, Each/);
    assert.match(text, /is an AND/);
    assert.match(text, /Each holds other activities: a handler outside depends on the container/);
    assert.equal(failureViewText(flow({ Note: set('ErrorText', 'x') })), '');
});

test('a container can be named by the outline step that creates it', () => {
    const o = analysis().workflows[0];
    const ctx = { containers: [{ id: '$root', label: 'Pipeline' }, { id: 'Check', label: 'Check', owner: 'Check' }, { id: 'Check#else', label: 'Check - False', owner: 'Check' }], stepActions: { S1: 'Check' } };
    const at = (container: string) => placeOf(o, { ...o.steps[1], container }, ctx)?.id;
    assert.deepEqual([at('S1#else'), at('S1')], ['Check#else', 'Check']);
    assert.deepEqual(placeOf(o, { ...o.steps[1], container: 'S1#else' }, { ...ctx, stepActions: {} }), { by: 'S1', branch: 'else' }, 'also before it is built');
});

function prompt(over: Partial<RecommendContext> = {}, status: 'pending' | 'done' = 'pending'): { text: string; shown: string[] } {
    const s = new BuilderSession(newSessionData('DataFactory'));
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
    assert.ok(t.text.includes('Pipeline concurrency: 10 runs.'), t.shown.join(' | '));
    assert.ok(t.shown.includes('2. Trigger') && t.shown.includes('5. Volumetrics') && t.shown.includes('4. Variables'));
    assert.ok(!t.shown.includes('1. Purpose'), 'front matter is not a requirement');
    assert.ok(!t.shown.some(x => x.startsWith('6.')), 'a long section that does not fit the step stays out');
    assert.ok(!t.text.includes('WHAT THE TRIGGER GIVES'), 'there is no trigger yet');
    const step = prompt({}, 'done').text;
    assert.match(step, /WHAT THE TRIGGER GIVES[\s\S]{0,140}@trigger\(\)\.scheduledTime/);
    assert.ok(!step.includes('"userProperties" is a setting'), 'the rule comes only with a design that asks for one');
    assert.ok(prompt({ docs: [{ name: 'lld.md', role: 'lld', text: 'User property on the copy: SourceTable.' }] }).text.includes('"userProperties" is a setting'));
    const two = splitSections([{ name: 'l.md', role: 'lld', text: '# 3. Pipeline PL_Orders\nRuns: 10.\n# 4. Pipeline PL_Invoices\nRuns: 20.\n# 5. Limits\nAll: 30.' }]);
    assert.deepEqual(uncitedSections(['Section 9'], two, 'PL_Orders').map(x => x.path.slice(0, 1)), ['3', '5'], 'another pipeline keeps its own section');
    assert.deepEqual(uncitedSections(['Section 2', '3'], SECTIONS).map(x => x.path.slice(0, 1)).filter((x, i, a) => a.indexOf(x) === i), ['4', '5', '6']);
});

test('recommend: a step on the failure path gets the failure view, another one does not', () => {
    const with_ = (title: string) => {
        const a = JSON.parse(JSON.stringify(ANSWER));
        a.workflows[0].steps = [{ ...a.workflows[0].steps[2], id: 'S9', title }];
        const s = new BuilderSession(newSessionData('DataFactory'));
        s.setAnalysis(parseAnalysis(a, lib(), 'm', LLD));
        s.startBuilding(lib(), 0);
        s.outline!.trigger.status = 'done';
        return prompt({ outline: s.outline, workflowJson: JSON.stringify(flow({ Copy_Orders: copy() })) }, 'done').text;
    };
    assert.match(with_('Report the failure of the copy'), /=== FAILURE PATH[^\n]*\n- Activities that can fail, in order: Copy_Orders/);
    assert.ok(!with_('Post the status').includes('=== FAILURE PATH'));
});

test('template check: a value the LLD gives under another word is not asked for', () => {
    const findings = (candidates: string[], inputs: object[], title = 'Step') => {
        const raw = JSON.parse(JSON.stringify(ANSWER));
        raw.workflows[0].steps = [{ id: 'S1', title, lldRef: 'Section 3', container: '$root', candidates, template: template({ inputs }) }];
        return checkTemplates(lib(), parseAnalysis(raw, lib(), 'm', LLD), SECTIONS).findings.filter(f => f.step === 'S1' && f.kind === 'missing').map(f => f.message);
    };
    assert.deepEqual(findings(['action.webActivity'], [{ name: 'endpoint', kind: 'setting', ref: 'Status_Url' }, { name: 'method', kind: 'fixed', ref: 'POST' }]), []);
    assert.deepEqual(findings(['action.webActivity'], [{ name: 'endpoint', kind: 'setting', ref: 'Status_Url' }], 'POST the status'), [], 'the title gives the method');
    assert.deepEqual(findings(['action.setVariable'], [{ name: 'Error message of the copy', kind: 'missing', ref: 'Copy_Orders' }]), [], 'the platform gives the error of a failed activity');
    assert.deepEqual(findings(['action.setVariable'], []), [], 'a variable is named by the pipeline');
    assert.match(findings(['action.setVariable'], [{ name: 'list of partners', kind: 'missing', ref: 'partner table' }])[0], /no step creates it/);
    assert.match(findings(['action.webActivity'], [{ name: 'orders', kind: 'trigger' }])[0], /needs url, method/);
});

test('fact check: a global parameter another fact names is no conflict, a value inside the parameter is not missing', () => {
    const facts = [fact('F1', 'Status_Url', 'S3', 'url'), fact('F2', 'Order_ApiUrl', 'S3', 'url')];
    const known = ['Status_Url', 'Order_ApiUrl', 'Other_Url'];
    const call = (name: string) => ({ type: 'WebActivity', typeProperties: { url: `@pipeline().globalParameters.${name}` } });
    assert.deepEqual(factFindings(call('Status_Url'), facts, known), []);
    assert.equal(factFindings(call('Other_Url'), facts, known).length, 2, 'a parameter no fact names is still a conflict');
    assert.deepEqual(factFindings({ type: 'WebActivity', typeProperties: { headers: { 'x-batch-id': '1' } } }, [fact('F3', 'x-batch-id', 'S3', 'headers')]), []);
});

test('a step only an earlier outline had is not built again', () => {
    const old = analysis();
    old.workflows[0].steps.push({ id: 'S9', title: 'Copy the orders twice', container: '$root', candidates: ['action.copy'], status: 'done' });
    for (const s of old.workflows[0].steps) { s.status = 'done'; }
    const merged = carryOverProgress(old, analysis(), []);
    assert.ok(merged.workflows[0].steps.some(s => s.id === 'S9' && s.kept), 'kept while its activity is in the pipeline');
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.setAnalysis(merged);
    s.startBuilding(lib(), 0);
    assert.deepEqual(s.outline!.steps.map(x => [x.id, x.status, x.stale]), ['S1', 'S2', 'S3'].map(id => [id, 'pending', undefined]));
});

test('a variable a step sets is declared by the tool, once and with the type of its value', () => {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.setAnalysis(analysis());
    s.startBuilding(lib(), 0);
    const add = (name: string, definition: object) => {
        const [r] = s.normalizeRecommendations(lib(), [{ kind: 'action', mode: 'add', name, container: '$root', title: name, rationale: 'Section 4', definition, appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high' } as never], 'r');
        s.setPending({ requestId: 'r', recommendations: [r], done: false, source: 'builder', at: 1 });
        s.accept(0);
        return r;
    };
    const first = add('Set_Business_Key', set('BusinessKey', 'x'));
    assert.ok(first.assumptions.some(x => /BusinessKey/.test(x)), 'and that is said before it is accepted');
    assert.ok(!first.warnings.some(x => /BusinessKey/.test(x)), first.warnings.join(' | '));
    add('Add_Table', { type: 'AppendVariable', typeProperties: { variableName: 'Tables', value: 'a' } });
    add('Set_Again', set('businesskey', 'y'));
    const variables = s.data.workflow.definition.variables as Record<string, { type: string }>;
    assert.equal(variables.BusinessKey.type, 'String');
    assert.equal(variables.Tables.type, 'Array');
    assert.equal(Object.keys(variables).filter(k => k.toLowerCase() === 'businesskey').length, 1);
    assert.deepEqual(validateWorkflow(s.data.workflow, lib().registry, { failurePath: 'off' }).filter(i => i.severity === 'error'), []);
});

test('the quality judge gets what the design decided; the requirements stay with the product judge', () => {
    const base = { lib: lib(), workflowName: 'PL_Orders', workflowJson: '{}', lldText: LLD, lldSections: SECTIONS, issues: [], language: 'English', budgetChars: 120_000, appSettings: ['Order_BatchId'], connections: ['linkedService.azureSql'] };
    const llm = buildJudgePrompt('llm', base);
    for (const part of ['DESIGN CONTEXT', 'Pipeline concurrency: 10 runs.', 'Order_BatchId', 'You still judge the build']) { assert.ok(llm.includes(part), part); }
    assert.match(llm, /NAMING STANDARD[\s\S]*Activity naming: Verb_Noun_With_Underscores/, 'the rubric asks about it');
    assert.ok(!buildJudgePrompt('product', base).includes('NAMING STANDARD'));
    assert.ok(llm.length < buildJudgePrompt('product', base).length, 'only the sections about quality of a long LLD');
    assert.ok(!buildJudgePrompt('product', base).includes('DESIGN CONTEXT'));
});

test('the analysis is asked for the steps of the failure path, the variables and the limits', () => {
    const p = buildAnalyzePrompt({ lib: lib(), docs: [{ name: 'lld.md', role: 'lld', text: LLD }], budgetChars: 200_000, templates: true });
    for (const part of ['#else', 'Variables are declared at the pipeline by the tool', 'concurrency', 'action.fail', 'never how to build it']) { assert.ok(p.includes(part), part); }
});

test('user properties: every activity can hold them, a trigger cannot, and what the LLD asks for is checked', () => {
    const plan = assemblyPlan(lib(), 'action.webActivity');
    assert.ok(typeof plan === 'object');
    const base = { url: '@pipeline().globalParameters.Status_Url', method: 'POST', policy: { timeout: '0.00:01:00', retry: 0 } };
    const list = [{ name: 'SourceTable', value: '@item().TableName' }];
    const r = assemble(plan, { parameters: base, settings: { userProperties: { SourceTable: '@item().TableName' } } });
    assert.deepEqual([r.definition.userProperties, r.warnings], [list, []]);
    const bad = assemble(plan, { parameters: base, settings: { userProperties: 'SourceTable' } });
    assert.ok(!('userProperties' in bad.definition) && bad.warnings.some(w => /needs names and values/.test(w)));
    const rebuilt = rebuildFromDefinition(plan, r.definition);
    assert.deepEqual([rebuilt.lost, rebuilt.result?.definition.userProperties], [[], list], 'and a definition keeps them when it is built again');
    const trigger = assemblyPlan(lib(), 'trigger.schedule');
    assert.ok(typeof trigger === 'object');
    assert.ok(assemble(trigger, { parameters: { frequency: 'Day', interval: 1 }, settings: { userProperties: { A: 'x' } } }).warnings.some(w => /a trigger has no user properties/.test(w)));

    const rule = (userProperties: unknown) => validateWorkflow(flow({ Copy: { ...copy(), userProperties } }), lib().registry, { failurePath: 'off' }).filter(i => /user propert/i.test(i.message)).map(i => i.severity);
    assert.deepEqual([rule(list), rule({ SourceTable: 'x' }), rule(Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, value: 'x' })))], [[], ['error'], ['warning']]);

    const wanted: LldFact = { id: 'F9', key: 'copy.userProperty', value: 'SourceTable', scope: 'global', step: 'S2', verified: true, quote: 'User property on the copy: SourceTable.', lldRef: 'Section 7' };
    const issues = (actions: object, steps = [{ name: 'Copy', kind: 'action' as const, stepRef: 'S2' }]) => factIssues(flow(actions), steps, [wanted]).map(i => `${i.severity} ${i.message}`);
    assert.deepEqual(issues({ Copy: copy() }), ['warning The LLD asks for the user property "SourceTable" (Section 7), and no activity has it (FACT-MISSING)']);
    assert.deepEqual([issues({ Copy: { ...copy(), userProperties: list } }), issues({ Copy: copy() }, [])], [[], []], 'not when it is there, and not before the step is built');
});

test('user property: listed as a list whatever form the answer used, and asked for when it is left out', () => {
    const a = analysis();
    a.facts = [{ id: 'F1', key: 'copy.userProperty', value: 'SourceTable', scope: 'global', step: 'S3', verified: true, quote: 'User property on the copy: SourceTable.' }];
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(a);
    s.startBuilding(lib(), 0);
    s.outline!.trigger.status = 'done';
    const node = (over: object, catalogId?: string) => s.normalizeRecommendations(lib(), [{ kind: 'action', mode: 'add', name: 'Post_Status', container: '$root', ...(catalogId ? { catalogId } : {}), stepRef: 'S3', title: 'T', rationale: 'r', definition: { ...web(), ...over }, appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high' } as never], 'r')[0];
    const missing = (r: { warnings: string[] }) => r.warnings.filter(w => w.includes('(USER-PROPERTY)')).length;
    assert.equal(missing(node({}, 'action.webActivity')), 1);
    for (const id of ['action.webActivity', undefined]) {
        const r = node({ userProperties: { SourceTable: "@activity('Copy').output.rowsCopied" } }, id);
        assert.deepEqual([missing(r), r.definition.userProperties], [0, [{ name: 'SourceTable', value: "@activity('Copy').output.rowsCopied" }]], id ?? 'without a catalog entry');
    }
});

test('checks: no alarm for what the platform names or for a value the step works out', () => {
    const plan = assemblyPlan(lib(), 'action.fail');
    assert.ok(typeof plan === 'object');
    const r = assemble(plan, { parameters: { message: "@concat('Load failed: ', activity('Copy_Orders').error.message)", errorCode: 'COPY_FAILED' } });
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(checkAgainstEntry(lib(), 'action.fail', r.definition).filter(f => f.rule === 'CAT-SAMPLE'), []);
    const code = set('ErrorText', "@if(equals(1, 2), 'NO_TABLES', 'COPY_FAILED')");
    assert.deepEqual(factFindings(code, [fact('F1', 'NO_TABLES', 'S8', 'errorCode')]), []);
    assert.equal(factFindings(code, [fact('F2', 'TABLES', 'S8', 'errorCode')]).length, 1, 'only the whole value counts');
});

test('reruns: the engineer is asked once when a second run could load something twice', () => {
    const docs = (extra = '') => [{ name: 'lld.md', role: 'lld' as const, text: `${LLD}\n${extra}` }];
    const a = analysis();
    const [q, ...more] = duplicateQuestions(a, docs());
    assert.deepEqual([q.id, q.severity, q.workflow, more.length], ['D1', 'MAJOR', 'PL_Orders', 0]);
    assert.match(q.question, /step S2 "Copy the orders"/);
    assert.deepEqual(duplicateQuestions({ ...a, openQuestions: [q] }, docs()), [], 'not twice');
    assert.equal(duplicateQuestions({ ...a, openQuestions: [{ id: 'C2', severity: 'MAJOR', question: 'Does the dataset already exist?' }] }, docs()).length, 1);
    assert.deepEqual(duplicateQuestions(a, docs('A re-run overwrites the folder of the day.')), [], 'the LLD says it');
    a.workflows[0].steps = a.workflows[0].steps.filter(x => x.id === 'S1');
    assert.deepEqual(duplicateQuestions(a, docs()), [], 'nothing is loaded');
});

test('the judges get the decisions of the engineer and what the global parameter files hold', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-settings-'));
    try {
        const def = flow({ Post: web(), Copy: { ...copy(), typeProperties: { batch: '@pipeline().globalParameters.Order_BatchId' } } }).definition;
        assert.equal(settingsFilesText(dir, def), '', 'a project without such files');
        fs.mkdirSync(path.join(dir, 'globalParameters'));
        const file = (name: string, rows: Record<string, string>) => fs.writeFileSync(path.join(dir, 'globalParameters', `${name}.json`), JSON.stringify({ name, properties: Object.fromEntries(Object.entries(rows).map(([k, value]) => [k, { type: 'string', value }])) }));
        file('Factory', { Status_Url: 'secret-value', Order_BatchId: '<TODO:x>' });
        const all = settingsFilesText(dir, def);
        assert.equal(all, 'Global parameters the pipeline reads: Order_BatchId, Status_Url. Each is in the global parameter file Factory. 1 still holds a placeholder value that the team fills in.');
        assert.ok(!all.includes('secret-value'));
        file('Factory', { Status_Url: 'v' });
        assert.match(settingsFilesText(dir, def), /Not in the global parameter file Factory: Order_BatchId\./);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const p = buildJudgePrompt('llm', { lib: lib(), workflowName: 'PL_Orders', workflowJson: '{}', lldText: LLD, issues: [], language: 'English', budgetChars: 120_000, answers: [{ id: 'D1', question: 'What prevents duplicates?', answer: 'The folder of the day is overwritten.' }] });
    assert.match(p, /DECISIONS OF THE ENGINEER[\s\S]*D1 What prevents duplicates\? → The folder of the day is overwritten/);
});

test('components: a storage account or a vault is no unknown component, an API is', () => {
    const component = (name: string, question = '') => ({ name, role: 'r', usedBy: ['PL_Orders'], how: '', known: false, question, severity: 'MAJOR' });
    const read = (...components: object[]) => parseAnalysis({ ...ANSWER, components }, lib(), 'm', LLD);
    const a = read(component('Blob storage'), component('Key Vault kv-integration'), component('Partner Billing API'));
    assert.deepEqual(a.components!.map(c => c.known), [true, true, false]);
    assert.deepEqual(a.openQuestions.map(q => q.component), ['Partner Billing API']);
    assert.equal(read(component('Key Vault kv-integration', 'Which secret holds the key?')).openQuestions[0].question, 'Which secret holds the key?', 'a question of the analysis stays');
});
