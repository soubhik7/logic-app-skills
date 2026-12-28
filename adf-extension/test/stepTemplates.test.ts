/**
 * Step templates: one definition for type, format and check; the links between steps are checked in code; a
 * recommendation gets its template and the sections it cites instead of the whole LLD. Uses docs/sample-lld-adf.md.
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
import { chooseLldMode, citedSections, sectionOverhead, selectSections, renderSections, splitSections, SMALL_DOCS_UNCACHED_CHARS } from '../src/ai/lldContext';
import { promptText } from '../src/ai/prompt';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { compactWorkflow } from '../src/builder/workflowSummary';
import { ruleStep } from '../src/builder/ruleStep';
import { dependentSteps } from '../src/builder/units';
import type { Analysis, LldFact } from '../src/shared/types';

const LLD = fs.readFileSync(path.resolve(SKILLS_DIR, '..', '..', 'docs', 'sample-lld-adf.md'), 'utf8');
const SECTIONS = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);

const tpl = (over: Partial<StepTemplate> = {}): StepTemplate => ({ why: 'Needed.', inputs: [], outputs: [], sources: ['Pipeline 1'], ...over });
const PL = 'PL_Sales_Orders_Load';
const NOTIFY = tpl({
    why: 'Tells the support team which tables failed.',
    inputs: [{ name: 'failed tables', kind: 'step', ref: '3' }, { name: 'access token', kind: 'missing', ref: 'Get_Notify_Token' }, { name: 'url', kind: 'setting', ref: 'NotifyUrl' }, { name: 'method', kind: 'fixed', ref: 'POST' }],
    outputs: ['status code'], onError: 'The run fails all the same, with code LOAD_FAILED.', sources: ['Pipeline 1', '12', '17'],
});

function answer(over: { notify?: unknown; notifyCandidates?: string[] } = {}) {
    return {
        summary: 'Sales orders to the lake.', profile: 'B', openQuestions: [], appSettings: [], connections: [],
        workflows: [{
            name: PL,
            trigger: { title: 'Daily schedule', lldRef: 'Pipeline 1 step 1', candidates: ['trigger.schedule'], template: tpl({ inputs: [{ name: 'time zone', kind: 'fixed', ref: 'UTC' }] }) },
            steps: [
                { id: '3', title: 'Load each table', lldRef: 'Pipeline 1 step 3', container: '$root', candidates: ['action.forEach'], template: tpl({ inputs: [{ name: 'items', kind: 'trigger' }], outputs: ['failed tables'] }) },
                { id: '4', title: 'Notify the support team', lldRef: 'Pipeline 1 step 4', container: '$root', candidates: over.notifyCandidates ?? ['action.webActivity'], template: over.notify ?? NOTIFY },
            ],
        }],
        facts: [
            { key: 'copy.retry', value: 'Retry 3', scope: PL, step: '4', param: 'policy.retry', lldRef: 'Pipeline 2 step 1', quote: 'Retry 3, interval 30 seconds' },
            { key: 'loop.batchCount', value: '5', scope: PL, step: '3', param: 'batchCount', quote: 'Run in parallel, batch count 5' },
        ],
    };
}
const parse = (raw: unknown): Analysis => parseAnalysis(raw, lib(), 'm', LLD);

function started(raw: unknown = answer()): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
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
        openQuestions: d.analysis!.openQuestions, decisions: [], candidateIds: ['action.webActivity'], budgetChars: 300_000, routedSkills: bc.routed.map(r => r.name),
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
    assert.match(on, /action\.webActivity: url\*, method\*/);
    assert.ok(!/template = one per|CATALOG PARAMETERS/.test(off));
    assert.ok(on.length - off.length < 8_000, `${on.length - off.length} more characters, once per analysis`);
    // Staged: the rules are the cached prefix, so they must be the same in both passes.
    const staged = { ...p, templates: true, sections: SECTIONS };
    const one = buildAnalyzePlanPrompt(staged);
    const two = buildAnalyzeWorkflowPrompt({ ...staged, workflow: { name: 'PL_a' }, others: [] });
    assert.equal(one.stable, two.stable);
    assert.ok(!one.dynamic.includes('template = one per') && two.dynamic.includes('template = one per'));
});

test('check: a good template has only the gaps of the LLD — the token nothing creates', () => {
    const raw = answer();
    const a = parse(raw);
    const { findings, other } = checkTemplates(lib(), a, SECTIONS, raw);
    assert.deepEqual(other, []);
    assert.deepEqual(findings.map(f => [f.step, f.kind]), [['4', 'missing']], JSON.stringify(findings));
    assert.match(findings[0].message, /access token.*Get_Notify_Token.*no step creates it/);
    assert.equal(templateRepairPrompt(lib(), a, findings, SECTIONS), undefined, 'a gap of the LLD is no mistake: nothing to ask the AI again');
    const [q, ...rest] = templateQuestions(a, findings);
    assert.equal(rest.length, 0);
    assert.deepEqual([q.kind, q.workflow, q.step, q.severity], ['template', PL, '4', 'MAJOR']);
    // Not asked twice when the analysis already asks about it.
    assert.deepEqual(templateQuestions({ ...a, openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Which step creates Get_Notify_Token?' }] }, findings), []);
});

test('check: wrong links, sections, catalog ids and types are found and corrected once', () => {
    const raw = answer({
        notifyCandidates: ['action.webPost'],
        notify: { why: 'Post.', inputs: [{ name: 'failed tables', kind: 'step', ref: '9' }, { name: 'x', kind: 'component', ref: 'Token Service' }, { name: 'y', kind: 'somewhere' }], outputs: 'status', sources: ['Section 99'] },
    });
    const a = parse(raw);
    const { findings } = checkTemplates(lib(), a, SECTIONS, raw);
    const four = findings.filter(f => f.step === '4');
    const all = four.map(f => `${f.kind}: ${f.message}`).join('\n');
    for (const want of [/catalog: catalog id "action\.webPost" does not exist/, /link: input "failed tables" comes from step "9", which does not exist/, /link: input "x" comes from component "Token Service"/, /source: the documents have no section "Section 99"/, /format: template\.outputs: expected a list/, /format: template\.inputs\[2\]\.kind: expected one of/]) { assert.match(all, want); }
    assert.equal(findings.filter(f => f.step !== '4').length, 0, 'the other steps are fine');
    const request = templateRepairPrompt(lib(), a, findings, SECTIONS)!;
    assert.match(request, /CATALOG IDS[^]*\naction\.webActivity \|/);
    assert.ok(request.includes('Notify_Failure'), 'quotes the LLD of the step');
    assert.ok(request.length < 25_000, String(request.length));
    const good = applyTemplateRepair(lib(), a, { steps: [{ workflow: PL, step: '4', candidates: ['action.webActivity'], template: NOTIFY }] }, findings, SECTIONS);
    assert.equal(good.fixed, 1);
    assert.deepEqual(good.analysis.workflows[0].steps[1].candidates, ['action.webActivity']);
    assert.deepEqual(good.findings.map(f => f.kind), ['missing'], 'the open token stays open');
    assert.deepEqual(a.workflows[0].steps[1].candidates, [], 'the input is not changed');
    const useless = applyTemplateRepair(lib(), a, { steps: [{ workflow: PL, step: '3', candidates: ['action.setVariable'], template: NOTIFY }, 'nonsense'] }, findings, SECTIONS);
    assert.equal(useless.fixed, 0, 'a step that was not wrong is left alone');
    assert.equal(templateQuestions(a, useless.findings).length, 1, 'what is left is one question for the step');
});

test('check: an input may not come from a later step, and a missing name or address is a question', () => {
    const raw = answer({ notify: tpl({ inputs: [{ name: 'x', kind: 'step', ref: '4' }] }) });
    const { findings } = checkTemplates(lib(), parse(raw), SECTIONS, raw);
    assert.match(findings.map(f => f.message).join('\n'), /which is not before this step/);
    assert.match(findings.map(f => f.message).join('\n'), /action\.webActivity needs url, method, and the LLD gives no value/);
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
    assert.deepEqual(names(['Pipeline 1 step 4']), ['Pipeline 1: `PL_Sales_Or']);
    assert.deepEqual(names(['12']), ['12. Security & Connectiv']);
    assert.deepEqual(names(['13.2']), ['13.2 Lookup output used ']);
    assert.deepEqual(names(['Section 99']), []);
    const budget = 3_000;
    assert.ok(renderSections(selectSections(SECTIONS, { text: 'orders table copy' }, budget, sectionOverhead)).length <= budget, 'the headers count too');
});

test('recommend: the template and its sections replace the LLD, with every guard still there', () => {
    const s = started();
    const before = buildRecommendPrompt(ctx(s));
    const now = buildRecommendPrompt(ctx(s, { templates: true }));
    const text = promptText(now);
    assert.match(now.dynamic, /STEP TEMPLATE/);
    assert.match(now.dynamic, /needs: failed tables from 3/);
    assert.match(now.dynamic, /access token: the LLD does not say where it comes from/);
    for (const part of ['Notify_Failure', 'System-assigned managed identity', 'TC_SAL_03']) { assert.ok(text.includes(part), `cited section with ${part}`); }
    assert.ok(!text.includes('Snappy compression'), 'the other pipeline is not quoted');
    for (const guard of ['NON-NEGOTIABLE', '<TODO:', 'SKILL RULES', 'CATALOG ENTRIES', 'Never invent']) { assert.ok(text.includes(guard), guard); }
    assert.ok(text.length < promptText(before).length - 1_000, `${text.length} against ${promptText(before).length}`);
    // Only this step's facts, once.
    assert.equal(text.split('copy.retry').length - 1, 1);
    assert.ok(!text.includes('loop.batchCount'), 'the facts of another step stay out');
    // Refine: the engineer may mean something the template missed, so the whole LLD is searched again.
    let shown: string[] = [];
    buildRecommendPrompt(ctx(s, { templates: true, feedback: 'use the layout of the target folders', onSections: x => { shown = x.map(y => y.path); } }));
    assert.ok(shown.some(x => /Target layout/.test(x)), shown.join(' | '));
});

test('recommend: with a prompt cache the stable prefix is the same with and without a template', () => {
    const s = started();
    const cached = { perStepRules: false, lldMode: 'full' as const, slim: false };
    assert.equal(buildRecommendPrompt(ctx(s, { ...cached, templates: true })).stable, buildRecommendPrompt(ctx(s, cached)).stable);
    assert.equal(chooseLldMode('auto', LLD.length, true, true, 120_000), 'full', 'Claude: the cached LLD is cheaper than fresh sections');
    // A short LLD goes whole with a template too: a limit or a variable stated once for the workflow is cited by no step.
    assert.equal(chooseLldMode('auto', SMALL_DOCS_UNCACHED_CHARS, false, true, 120_000), 'full');
    assert.equal(chooseLldMode('auto', SMALL_DOCS_UNCACHED_CHARS + 1, false, true, 120_000), 'relevant');
});

test('compact pipeline: structure and variables of everything, the details of what the step reads', () => {
    const big = (n: number) => ({ type: 'WebActivity', typeProperties: { method: 'POST', url: `https://x/${n}`, body: 'b'.repeat(900) }, runAfter: {} });
    const doc = { kind: 'Pipeline', definition: { variables: { CorrelationId: { type: 'String' } }, triggers: { T: { type: 'ScheduleTrigger' } }, actions: {
        A: big(1), B: big(2), C: big(3), If1: { type: 'IfCondition', typeProperties: { expression: '@true' }, actions: { D: big(4) }, else: { actions: { E: big(5) } } },
    } } };
    const r = compactWorkflow(doc, ['b']);
    const d = JSON.parse(r.json).definition;
    assert.equal(d.actions.A.typeProperties, '[shortened]');
    assert.equal(d.actions.B.typeProperties.url, 'https://x/2', 'kept: the step reads it');
    assert.deepEqual(d.variables, { CorrelationId: { type: 'String' } });
    assert.equal(d.actions.If1.else.actions.E.type, 'WebActivity');
    assert.deepEqual(r.summarized, ['A', 'C', 'D', 'E'], 'named, so an update of one of them is flagged');
    assert.equal(compactWorkflow({ definition: { actions: { A: big(1) } } }, []).summarized.length, 0, 'a small pipeline stays whole');
});

test('a step that reads another step is never built without the AI', () => {
    const fact = (id: string, param: string, value: string): LldFact => ({ id, key: param, value, scope: 'PL_a', step: 'S1', param, verified: true });
    const make = (template?: StepTemplate) => ruleStep({
        lib: lib(), cursor: '$root', containers: [{ id: '$root', label: 'Pipeline', depth: 0, actions: [] }],
        outline: { name: 'PL_a', trigger: { title: 'Schedule', candidates: [], status: 'done' }, steps: [{ id: 'S1', title: 'Wait before retry', container: '$root', candidates: ['action.wait'], status: 'pending', ...(template ? { template } : {}) }] },
        facts: [fact('F1', 'waitTimeInSeconds', '300')],
    });
    assert.ok(make(), 'as before without a template');
    assert.ok(make(tpl({ inputs: [{ name: 'delay', kind: 'fixed', ref: '300' }] })), 'every stated value is a fact');
    assert.equal(make(tpl({ inputs: [{ name: 'retry-after header', kind: 'step', ref: 'S0' }] })), undefined);
    assert.equal(make(tpl({ inputs: [{ name: 'delay', kind: 'missing' }] })), undefined);
    assert.equal(make(tpl({ inputs: ['a', 'b', 'c'].map(name => ({ name, kind: 'fixed' as const })) })), undefined, 'a stated value is not on the fact sheet');
    assert.equal(make(tpl({ onError: 'Retry 5 times.' })), undefined);
});

test('dependent steps: by the outline, by a template input and by what the prepared answer reads', () => {
    const step = (id: string, over = {}) => ({ id, title: id, candidates: [], status: 'pending' as const, ...over });
    const o = { name: 'w', trigger: { title: 't', candidates: [], status: 'done' as const }, steps: [step('S1'), step('S2', { template: tpl({ inputs: [{ name: 'a', kind: 'step', ref: 's1' }] }) }), step('S3', { dependsOn: ['S2'] }), step('S4'), step('S5')] };
    assert.deepEqual([...dependentSteps(o, 'S1', 'Get_Token', { S4: { name: 'Post', definition: { typeProperties: { body: "@activity('Get_Token').output" } } }, S5: { name: 'Log', definition: { inputs: 'x' } } })], ['s2', 's3', 's4']);
});

test('template type: what the check reads is what the outline holds', () => {
    const t: StepTemplate = STEP_TEMPLATE.read(NOTIFY, '', []);
    assert.deepEqual(t, NOTIFY);
});
