/**
 * Step templates: one definition for type, format and check; the links between steps are checked in code; a
 * recommendation gets its template and the sections it cites instead of the whole LLD. Uses docs/sample-lld.md.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { SKILLS_DIR, lib } from './helpers';
import { type Infer, type ShapeIssue, integer, list, object, oneOf, optional, text } from '../src/shared/schema';
import { STEP_TEMPLATE, type StepTemplate } from '../src/shared/stepTemplate';
import { analysisIssues, analysisSchema } from '../src/ai/analysisSchema';
import { applyTemplateRepair, checkTemplates, templateQuestions, templateRepairPrompt } from '../src/ai/templateCheck';
import { buildAnalyzePlanPrompt, buildAnalyzePrompt, buildAnalyzeWorkflowPrompt, buildRecommendPrompt, parseAnalysis, templatesFor, type RecommendContext } from '../src/ai/prompts';
import { chooseLldMode, citedSections, sectionOverhead, selectSections, renderSections, splitSections, SMALL_DOCS_TEMPLATE_CHARS } from '../src/ai/lldContext';
import { promptText } from '../src/ai/prompt';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { compactWorkflow } from '../src/builder/workflowSummary';
import { ruleStep } from '../src/builder/ruleStep';
import { dependentSteps } from '../src/builder/units';
import type { Analysis, LldFact } from '../src/shared/types';

const LLD = fs.readFileSync(path.resolve(SKILLS_DIR, '..', '..', 'docs', 'sample-lld.md'), 'utf8');
const SECTIONS = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);

const tpl = (over: Partial<StepTemplate> = {}): StepTemplate => ({ why: 'Needed.', inputs: [], outputs: [], sources: ['Workflow 2'], ...over });
const POST = tpl({
    why: 'Delivers the order to SAP.',
    inputs: [{ name: 'order XML', kind: 'step', ref: '6' }, { name: 'access token', kind: 'missing', ref: 'Get_SAP_OAuth_Token' }, { name: 'uri', kind: 'setting', ref: 'SAP_S4HANA_OrderApi_Url' }, { name: 'method', kind: 'fixed', ref: 'POST' }],
    outputs: ['status code'], onError: 'Retry 3 times every 10 seconds, then abandon the message.', sources: ['Workflow 2 step 7', '12', '17.1'],
});

function answer(over: { post?: unknown; postCandidates?: string[] } = {}) {
    return {
        summary: 'Sales orders to SAP.', profile: 'A', openQuestions: [], appSettings: [], connections: [],
        workflows: [{
            name: 'wf-OrdersToSAP-Process',
            trigger: { title: 'Service Bus queue', lldRef: 'Workflow 2 step 1', candidates: ['trigger.serviceBus.queue.peekLock'], template: tpl({ inputs: [{ name: 'queue name', kind: 'setting', ref: 'Orders_ServiceBus_QueueName' }] }) },
            steps: [
                { id: '6', title: 'Transform canonical to SAP XML', lldRef: 'Workflow 2 step 6', container: 'Try', candidates: ['action.xslt'], template: tpl({ inputs: [{ name: 'content', kind: 'trigger' }, { name: 'map name', kind: 'fixed', ref: 'CanonicalToSapOrder.xslt' }], outputs: ['order XML'] }) },
                { id: '7', title: 'Post order to SAP S/4HANA', lldRef: 'Workflow 2 step 7', container: 'Try', candidates: over.postCandidates ?? ['action.http'], template: over.post ?? POST },
            ],
        }],
        facts: [
            { key: 'sap.retry', value: 'Fixed interval 3 retries', scope: 'wf-OrdersToSAP-Process', step: '7', param: 'retryPolicy', lldRef: 'Workflow 2 step 7', quote: 'Retry Policy: Fixed interval 3 retries, count: 3' },
            { key: 'map.name', value: 'CanonicalToSapOrder.xslt', scope: 'wf-OrdersToSAP-Process', step: '6', param: 'mapName', quote: 'XSLT Transform (CanonicalToSapOrder.xslt)' },
        ],
    };
}
const parse = (raw: unknown): Analysis => parseAnalysis(raw, lib(), 'm', LLD);

function started(raw: unknown = answer()): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parse(raw));
    s.startBuilding(lib(), 0);
    s.outline!.trigger.status = 'done';
    s.outline!.steps[0].status = 'done';
    return s;
}
function ctx(s: BuilderSession, over: Partial<RecommendContext> = {}): RecommendContext {
    const d = s.data; const bc = s.buildContext(lib());
    return {
        lib: lib(), docs: s.promptDocs(), profile: s.effectiveProfile(), workflowName: d.settings.workflowName, hasTrigger: true,
        workflowJson: JSON.stringify({ definition: d.workflow.definition, kind: d.workflow.kind }), containers: s.containers(), cursor: d.cursor, outline: s.outline,
        openQuestions: d.analysis!.openQuestions, decisions: [], candidateIds: ['action.http'], budgetChars: 300_000, routedSkills: bc.routed.map(r => r.name),
        lldMode: 'relevant', sections: bc.sections, analysis: d.analysis, slotMode: true, facts: d.analysis!.facts, perStepRules: true, slim: true, ...over,
    };
}

test('schema: the type, the format and the check come from one definition', () => {
    const SHAPE = object({ name: text(10), kind: oneOf(['a', 'b'], 'a'), tags: list(text(5), 2), note: optional(text(20)), n: integer() });
    // Compile-time: a wrong type here fails the type check.
    const value: Infer<typeof SHAPE> = { name: 'x', kind: 'b', tags: ['t'], n: 1 };
    const kind: 'a' | 'b' = value.kind;
    assert.equal(kind, 'b');
    const json = SHAPE.json as { required: string[]; additionalProperties: boolean; properties: Record<string, any> };
    assert.deepEqual(json.required, ['name', 'kind', 'tags', 'note', 'n'], 'every property is required for schema-enforced engines');
    assert.equal(json.additionalProperties, false);
    assert.deepEqual(json.properties.kind.enum, ['a', 'b']);
    const issues: ShapeIssue[] = [];
    assert.deepEqual(SHAPE.read({ name: 5, kind: 'B', tags: ['1', '2', '3'], note: '', n: '4', extra: true }, '', issues), { name: '5', kind: 'b', tags: ['1', '2'], n: 4 });
    assert.deepEqual(issues.map(i => i.path), ['tags'], 'only the cut list is worth a word');
    const wrong: ShapeIssue[] = [];
    SHAPE.read({ kind: 'c', tags: 'x' }, 'item', wrong);
    assert.deepEqual(wrong.map(i => i.path), ['item.name', 'item.kind', 'item.tags', 'item.n'], 'a missing optional value is no issue');
    const none: ShapeIssue[] = [];
    SHAPE.read('text', 'item', none);
    assert.equal(none.length, 1, 'one issue, not one per property');
});

test('analysis format: templates only when they are asked for, every object closed', () => {
    const has = (x: unknown) => JSON.stringify(x).includes('"template"');
    assert.ok(has(analysisSchema('analyze', true)) && has(analysisSchema('delta', true)));
    assert.ok(!has(analysisSchema('analyze', false)) && !has(analysisSchema('plan', true)), 'pass 1 has no steps yet');
    assert.ok(JSON.stringify(analysisSchema('delta', true)).includes('removedWorkflows'));
    const walk = (x: any): void => {
        if (!x || typeof x !== 'object') { return; }
        if (x.type === 'object') { assert.equal(x.additionalProperties, false); assert.deepEqual(x.required, Object.keys(x.properties)); }
        for (const v of Object.values(x)) { walk(v); }
    };
    walk(analysisSchema('analyze', true));
    assert.deepEqual(analysisIssues(answer()), [], 'a good answer has no issues');
});

test('analysis prompt: asks for templates and names the catalog parameters', () => {
    const p = { lib: lib(), docs: [{ name: 'lld.md', role: 'lld' as const, text: LLD }], budgetChars: 200_000 };
    const on = buildAnalyzePrompt({ ...p, templates: true });
    const off = buildAnalyzePrompt(p);
    assert.match(on, /template = one per trigger and per step/);
    assert.match(on, /action\.http: method\*, uri\*/);
    assert.ok(!/template = one per|CATALOG PARAMETERS/.test(off));
    assert.ok(on.length - off.length < 8_000, `${on.length - off.length} more characters, once per analysis`);
    // Staged: the rules are the cached prefix, so they must be the same in both passes.
    const staged = { ...p, templates: true, sections: SECTIONS };
    const one = buildAnalyzePlanPrompt(staged);
    const two = buildAnalyzeWorkflowPrompt({ ...staged, workflow: { name: 'wf-a' }, others: [] });
    assert.equal(one.stable, two.stable);
    assert.ok(!one.dynamic.includes('template = one per') && two.dynamic.includes('template = one per'));
});

test('check: a good template has only the gaps of the LLD — the token nothing creates', () => {
    const raw = answer();
    const a = parse(raw);
    const { findings, other } = checkTemplates(lib(), a, SECTIONS, raw);
    assert.deepEqual(other, []);
    assert.deepEqual(findings.map(f => [f.step, f.kind]), [['7', 'missing']], JSON.stringify(findings));
    assert.match(findings[0].message, /access token.*Get_SAP_OAuth_Token.*no step creates it/);
    assert.equal(templateRepairPrompt(lib(), a, findings, SECTIONS), undefined, 'a gap of the LLD is no mistake: nothing to ask the AI again');
    const [q, ...rest] = templateQuestions(a, findings);
    assert.equal(rest.length, 0);
    assert.deepEqual([q.kind, q.workflow, q.step, q.severity], ['template', 'wf-OrdersToSAP-Process', '7', 'MAJOR']);
    // Not asked twice when the analysis already asks about it.
    assert.deepEqual(templateQuestions({ ...a, openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Which step creates Get_SAP_OAuth_Token?' }] }, findings), []);
});

test('check: wrong links, sections, catalog ids and types are found and corrected once', () => {
    const raw = answer({
        postCandidates: ['action.httpPost'],
        post: { why: 'Post.', inputs: [{ name: 'order XML', kind: 'step', ref: '9' }, { name: 'x', kind: 'component', ref: 'Token Service' }, { name: 'y', kind: 'somewhere' }], outputs: 'status', sources: ['Section 99'] },
    });
    const a = parse(raw);
    const { findings } = checkTemplates(lib(), a, SECTIONS, raw);
    const seven = findings.filter(f => f.step === '7');
    const all = seven.map(f => `${f.kind}: ${f.message}`).join('\n');
    for (const want of [/catalog: catalog id "action\.httpPost" does not exist/, /link: input "order XML" comes from step "9", which does not exist/, /link: input "x" comes from component "Token Service"/, /source: the documents have no section "Section 99"/, /format: template\.outputs: expected a list/, /format: template\.inputs\[2\]\.kind: expected one of/]) { assert.match(all, want); }
    assert.equal(findings.filter(f => f.step !== '7').length, 0, 'the other steps are fine');
    const request = templateRepairPrompt(lib(), a, findings, SECTIONS)!;
    assert.match(request, /CATALOG IDS[^]*\naction\.http \|/);
    assert.ok(request.includes('Post_Order_to_SAP_S4HANA'), 'quotes the LLD of the step');
    assert.ok(request.length < 25_000, String(request.length));
    const good = applyTemplateRepair(lib(), a, { steps: [{ workflow: 'wf-OrdersToSAP-Process', step: '7', candidates: ['action.http'], template: POST }] }, findings, SECTIONS);
    assert.equal(good.fixed, 1);
    assert.deepEqual(good.analysis.workflows[0].steps[1].candidates, ['action.http']);
    assert.deepEqual(good.findings.map(f => f.kind), ['missing'], 'the open token stays open');
    assert.deepEqual(a.workflows[0].steps[1].candidates, [], 'the input is not changed');
    const useless = applyTemplateRepair(lib(), a, { steps: [{ workflow: 'wf-OrdersToSAP-Process', step: '6', candidates: ['action.compose'], template: POST }, 'nonsense'] }, findings, SECTIONS);
    assert.equal(useless.fixed, 0, 'a step that was not wrong is left alone');
    assert.equal(templateQuestions(a, useless.findings).length, 1, 'what is left is one question for the step');
});

test('check: an input may not come from a later step, and a missing name or address is a question', () => {
    const raw = answer({ post: tpl({ inputs: [{ name: 'x', kind: 'step', ref: '7' }] }) });
    const { findings } = checkTemplates(lib(), parse(raw), SECTIONS, raw);
    assert.match(findings.map(f => f.message).join('\n'), /which is not before this step/);
    assert.match(findings.map(f => f.message).join('\n'), /action\.http needs method, uri, and the LLD gives no value/);
});

test('check: an outline without templates (older session, small model) has nothing to report', () => {
    const raw = answer();
    for (const x of [raw.workflows[0].trigger, ...raw.workflows[0].steps] as Array<{ template?: unknown }>) { delete x.template; }
    const a = parse(raw);
    assert.deepEqual(checkTemplates(lib(), a, SECTIONS, raw).findings, []);
    assert.equal(templatesFor(a.workflows[0]), undefined);
});

test('cited sections: by number, by heading and by how a heading starts', () => {
    const names = (refs: string[]) => citedSections(refs, SECTIONS).map(s => s.path.split(' › ').pop()!.slice(0, 24));
    assert.deepEqual(names(['Workflow 2 step 7']), ['Workflow 2: `wf-OrdersTo']);
    assert.deepEqual(names(['12']), ['12. Security & Connectiv']);
    assert.deepEqual(names(['17.1']), ['17.1 Unit & Integration ']);
    assert.deepEqual(names(['Section 99']), []);
    const budget = 3_000;
    assert.ok(renderSections(selectSections(SECTIONS, { text: 'order SAP queue' }, budget, sectionOverhead)).length <= budget, 'the headers count too');
});

test('recommend: the template and its sections replace the LLD, with every guard still there', () => {
    const s = started();
    const before = buildRecommendPrompt(ctx(s));
    const now = buildRecommendPrompt(ctx(s, { templates: true }));
    const text = promptText(now);
    assert.match(now.dynamic, /STEP TEMPLATE/);
    assert.match(now.dynamic, /needs: order XML from 6/);
    assert.match(now.dynamic, /access token: the LLD does not say where it comes from/);
    for (const part of ['Post_Order_to_SAP_S4HANA', 'OAuth 2.0 (Client Credentials Flow)', 'TC_ORD_03']) { assert.ok(text.includes(part), `cited section with ${part}`); }
    assert.ok(!text.includes('wf-OrdersInbound-Receive` (HTTP Trigger -> Service Bus)\n'), 'the other workflow is not quoted');
    assert.ok(!text.includes('Left-pad with zeros'), 'the mapping is not cited by this step');
    for (const guard of ['NON-NEGOTIABLE', '<TODO:', 'SKILL RULES', 'CATALOG ENTRIES', 'Never invent operationIds']) { assert.ok(text.includes(guard), guard); }
    assert.ok(text.length < promptText(before).length - 3_000, `${text.length} against ${promptText(before).length}`);
    // Only this step's facts, once.
    assert.equal(text.split('Fixed interval 3 retries').length - 1 - (LLD.split('Fixed interval 3 retries').length - 1), 1);
    assert.ok(!text.includes('map.name = '), 'the facts of another step stay out');
    // Refine: the engineer may mean something the template missed, so the whole LLD is searched again.
    let shown: string[] = [];
    buildRecommendPrompt(ctx(s, { templates: true, feedback: 'left-pad the item number as in the data mapping', onSections: x => { shown = x.map(y => y.path); } }));
    assert.ok(shown.some(x => /Data Mapping/.test(x)), shown.join(' | '));
});

test('recommend: with a prompt cache the stable prefix is the same with and without a template', () => {
    const s = started();
    const cached = { perStepRules: false, lldMode: 'full' as const, slim: false };
    assert.equal(buildRecommendPrompt(ctx(s, { ...cached, templates: true })).stable, buildRecommendPrompt(ctx(s, cached)).stable);
    assert.equal(chooseLldMode('auto', LLD.length, true, true, 120_000, undefined, true), 'full', 'Claude: the cached LLD is cheaper than fresh sections');
    assert.equal(chooseLldMode('auto', SMALL_DOCS_TEMPLATE_CHARS + 1, false, true, 120_000, undefined, true), 'relevant');
    assert.equal(chooseLldMode('auto', SMALL_DOCS_TEMPLATE_CHARS + 1, false, true, 120_000), 'full');
});

test('compact workflow: structure and variables of everything, the details of what the step reads', () => {
    const big = (n: number) => ({ type: 'Http', inputs: { method: 'POST', uri: `https://x/${n}`, body: 'b'.repeat(900) }, runAfter: {} });
    const doc = { kind: 'Stateful', definition: { triggers: { T: { type: 'Request' } }, actions: {
        Vars: { type: 'InitializeVariable', inputs: { variables: [{ name: 'CorrelationId', type: 'string', value: 'v'.repeat(60) }] } },
        Try: { type: 'Scope', actions: { A: big(1), B: big(2), C: big(3), If1: { type: 'If', expression: { and: [] }, actions: { D: big(4) }, else: { actions: { E: big(5) } } } } },
    } } };
    const r = compactWorkflow(doc, ['b']);
    const d = JSON.parse(r.json).definition.actions;
    assert.equal(d.Try.actions.A.inputs, '[shortened]');
    assert.equal(d.Try.actions.B.inputs.uri, 'https://x/2', 'kept: the step reads it');
    assert.equal(d.Vars.inputs.variables[0].name, 'CorrelationId');
    assert.equal(d.Try.actions.If1.else.actions.E.type, 'Http');
    assert.deepEqual(r.summarized, ['A', 'C', 'D', 'E'], 'named, so an update of one of them is flagged');
    assert.equal(compactWorkflow({ definition: { actions: { A: big(1) } } }, []).summarized.length, 0, 'a small workflow stays whole');
});

test('a step that reads another step is never built without the AI', () => {
    const fact = (id: string, param: string, value: string): LldFact => ({ id, key: param, value, scope: 'wf-a', step: 'S1', param, verified: true });
    const make = (template?: StepTemplate) => ruleStep({
        lib: lib(), cursor: 'Try', containers: [{ id: 'Try', label: 'Try', depth: 1, owner: 'Try', actions: [] }],
        outline: { name: 'wf-a', trigger: { title: 'Queue', candidates: [], status: 'done' }, steps: [{ id: 'S1', title: 'Wait before retry', container: 'Try', candidates: ['action.wait'], status: 'pending', ...(template ? { template } : {}) }] },
        facts: [fact('F1', 'interval.count', '5'), fact('F2', 'interval.unit', 'Minute')],
    });
    assert.ok(make(), 'as before without a template');
    assert.ok(make(tpl({ inputs: [{ name: 'delay', kind: 'fixed', ref: '5 minutes' }] })), 'every stated value is a fact');
    assert.equal(make(tpl({ inputs: [{ name: 'retry-after header', kind: 'step', ref: 'S0' }] })), undefined);
    assert.equal(make(tpl({ inputs: [{ name: 'delay', kind: 'missing' }] })), undefined);
    assert.equal(make(tpl({ inputs: ['a', 'b', 'c'].map(name => ({ name, kind: 'fixed' as const })) })), undefined, 'a stated value is not on the fact sheet');
    assert.equal(make(tpl({ onError: 'Retry 5 times.' })), undefined);
});

test('dependent steps: by the outline, by a template input and by what the prepared answer reads', () => {
    const step = (id: string, over = {}) => ({ id, title: id, candidates: [], status: 'pending' as const, ...over });
    const o = { name: 'w', trigger: { title: 't', candidates: [], status: 'done' as const }, steps: [step('S1'), step('S2', { template: tpl({ inputs: [{ name: 'a', kind: 'step', ref: 's1' }] }) }), step('S3', { dependsOn: ['S2'] }), step('S4'), step('S5')] };
    assert.deepEqual([...dependentSteps(o, 'S1', 'Get_Token', { S4: { name: 'Post', definition: { inputs: "@body('Get_Token')" } }, S5: { name: 'Log', definition: { inputs: 'x' } } })], ['s2', 's3', 's4']);
});

test('template type: what the check reads is what the outline holds', () => {
    const t: StepTemplate = STEP_TEMPLATE.read(POST, '', []);
    assert.deepEqual(t, POST);
});
