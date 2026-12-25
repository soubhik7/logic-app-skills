/**
 * P0-1 / P0-3: measurement and guard.
 *
 *  - Golden pipelines (adf-skills/evals/golden/<case>/expected): for every trigger and action, how many
 *    map to a catalog entry, how many of those the tool can build from parameters, and how many findings the
 *    catalog / reference checks raise. These numbers can only improve; a drop fails the test.
 *  - Prompt sizes: the slim and the full prompt for the same step, and each static section, stay under a cap.
 *    A change that makes the prompt larger must update the cap here on purpose.
 *
 * Set EVAL_REPORT=1 to print the numbers.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { lib } from './helpers';
import { assemblyPlan, entryForNode, checkAgainstEntry, missingReferences, outOfOrderReferences } from '../src/builder/assemble';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { buildRecommendPrompt, parseAnalysis, type RecommendContext } from '../src/ai/prompts';
import { promptText } from '../src/ai/prompt';
import { validateWorkflow } from '../src/builder/validate';
import { triggersOf, walkActions, isObject } from '../src/builder/workflowModel';
import { readGoldenPipeline } from '../src/learning/goldenRebuild';

const GOLDEN = path.resolve(process.cwd(), '..', 'adf-skills', 'evals', 'golden');

interface Counts { nodes: number; mapped: number; assemblable: number; findings: number; unknownTypes: number; missingRefs: number; orderRefs: number }

function measureCase(id: string): Counts {
    const l = lib();
    const c: Counts = { nodes: 0, mapped: 0, assemblable: 0, findings: 0, unknownTypes: 0, missingRefs: 0, orderRefs: 0 };
    const expected = path.join(GOLDEN, id, 'expected');
    const pipelines = path.join(expected, 'pipeline');
    for (const f of fs.existsSync(pipelines) ? fs.readdirSync(pipelines).filter(n => n.endsWith('.json')).sort() : []) {
        const doc = readGoldenPipeline(expected, f.replace(/\.json$/, ''))!;
        const visit = (kind: 'trigger' | 'action', node: Record<string, unknown>) => {
            c.nodes++;
            const entry = entryForNode(l, kind, node as never);
            if (!entry) { return; }
            c.mapped++;
            if (typeof assemblyPlan(l, entry) === 'object') { c.assemblable++; }
            c.findings += checkAgainstEntry(l, entry, node as never).filter(f => f.rule !== 'CAT-SAMPLE').length;
        };
        for (const t of Object.values(triggersOf(doc.definition))) { if (isObject(t)) { visit('trigger', t); } }
        walkActions(doc.definition, (_n, a) => visit('action', a));
        c.missingRefs += missingReferences(doc.definition).length;
        c.orderRefs += outOfOrderReferences(doc.definition).length;
        c.unknownTypes += validateWorkflow(doc as never, l.registry).filter(i => i.severity === 'error' && /unknown (action|trigger)? ?type|unknown type/.test(i.message)).length;
    }
    return c;
}

// Floors measured when the harness was added (accuracy-and-token-plan.md, Results). They may only go up.
// L-1: every case under evals/golden is measured (the golden-case command adds an accepted build); a
// case without a floor yet must still have no unknown types or dangling references — add its floor here.
const FLOORS: Record<string, { mapped: number; assemblable: number }> = { 'ADF-GC-001': { mapped: 6, assemblable: 6 }, 'ADF-GC-002': { mapped: 6, assemblable: 6 } };
const CASES = fs.readdirSync(GOLDEN, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith('_') && fs.existsSync(path.join(GOLDEN, d.name, 'expected')))
    .map(d => d.name).sort();

test('eval: every case with a floor is still in evals/golden', () => {
    for (const id of Object.keys(FLOORS)) { assert.ok(CASES.includes(id), `golden case ${id} is missing`); }
});

for (const id of CASES) {
    test(`eval: golden ${id} — catalog mapping and assemblability do not regress; no unknown types, dangling or out-of-order references`, () => {
        const c = measureCase(id);
        if (process.env.EVAL_REPORT) { console.log(`EVAL ${id} ${JSON.stringify(c)}`); }
        assert.ok(c.nodes > 0, 'the case has workflows');
        const floor = FLOORS[id] ?? { mapped: 0, assemblable: 0 };
        assert.ok(c.mapped >= floor.mapped, `mapped to a catalog entry: ${c.mapped} < ${floor.mapped}`);
        assert.ok(c.assemblable >= floor.assemblable, `assemblable: ${c.assemblable} < ${floor.assemblable}`);
        assert.equal(c.unknownTypes, 0, 'no unknown action / trigger types in the golden builds');
        assert.equal(c.missingRefs, 0, 'no dangling action / variable references in the golden builds');
        assert.equal(c.orderRefs, 0, 'no expression reads an action that is not on its runAfter path (REF-ORDER)');
    });
}

// ── Prompt-size guard ────────────────────────────────────────────────────────

const LLD = `# LLD — Nightly invoices to partner API
## 4 Data flow
1. Every night at 02:00 UTC start the pipeline (schedule trigger).
2. POST the invoices to the partner API (global parameter Invoice_ApiBaseUrl), retry 3 times.
3. Wait 30 seconds.`;

function plainStepContext(): RecommendContext {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Invoices to the partner API.', profile: 'A',
        workflows: [{ name: 'PL_Invoice', trigger: { title: 'Nightly schedule', lldRef: '4 step 1', candidates: ['trigger.schedule'] },
            steps: [{ id: '2', title: 'POST invoice', lldRef: '4 step 2', container: '$root', candidates: ['action.webActivity'] }] }],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    const d = s.data; const bc = s.buildContext(lib());
    return {
        lib: lib(), docs: s.promptDocs(), profile: s.effectiveProfile(), workflowName: d.settings.workflowName,
        workflowJson: JSON.stringify({ definition: d.workflow.definition, kind: d.workflow.kind }), hasTrigger: false,
        containers: s.containers(), cursor: d.cursor, outline: s.outline, openQuestions: [], decisions: [],
        candidateIds: s.candidateIds(lib()), budgetChars: 300_000, routedSkills: bc.routed.map(r => r.name), lldMode: 'full',
        sections: bc.sections, analysis: d.analysis, slotMode: true,
    };
}

/** Section sizes of a prompt part, by title. */
function sizes(text: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const p of text.split(/\n(?==== )/)) { out[p.split('\n')[0].replace(/^=+ /, '').replace(/ =+$/, '').slice(0, 40)] = p.length; }
    return out;
}

// Caps are the sizes at the time of writing plus about 8% — a prompt that grows must raise them on purpose.
const CAPS = { fullTotal: 42_000, slimTotal: 35_000, slimPerStepRulesTotal: 28_000, governance: 6_800, taskStable: 3_800, outputContract: 1_700, routedBuild: 10_500, catalogEntries: 5_000 };

test('prompt size guard: the tiers and their static sections stay under their caps', () => {
    const c = plainStepContext();
    const full = buildRecommendPrompt(c), slim = buildRecommendPrompt({ ...c, slim: true }), slimPer = buildRecommendPrompt({ ...c, slim: true, perStepRules: true });
    const report = { full: promptText(full).length, slim: promptText(slim).length, slimPerStep: promptText(slimPer).length, stable: sizes(slim.stable), dynamic: sizes(slim.dynamic) };
    if (process.env.EVAL_REPORT) { console.log(`EVAL prompt ${JSON.stringify(report)}`); }
    assert.ok(report.full <= CAPS.fullTotal, `full prompt ${report.full} > ${CAPS.fullTotal}`);
    assert.ok(report.slim <= CAPS.slimTotal, `slim prompt ${report.slim} > ${CAPS.slimTotal}`);
    assert.ok(report.slimPerStep <= CAPS.slimPerStepRulesTotal, `slim + per-step rules ${report.slimPerStep} > ${CAPS.slimPerStepRulesTotal}`);
    assert.ok(report.slim < report.full, 'slim is smaller than full');
    const st = report.stable;
    assert.ok((st['SKILL RULES'] ?? 0) <= CAPS.governance, `governance ${st['SKILL RULES']} > ${CAPS.governance}`);
    assert.ok((st['TASK'] ?? 0) <= CAPS.taskStable, `task ${st['TASK']} > ${CAPS.taskStable}`);
    assert.ok((st['OUTPUT'] ?? 0) <= CAPS.outputContract, `output ${st['OUTPUT']} > ${CAPS.outputContract}`);
    const routed = Object.entries(st).find(([k]) => k.startsWith('BUILD SKILL RULES'))?.[1] ?? 0;
    assert.ok(routed <= CAPS.routedBuild, `build skill rules ${routed} > ${CAPS.routedBuild}`);
    const entries = Object.entries(report.dynamic).find(([k]) => k.startsWith('CATALOG ENTRIES'))?.[1] ?? 0;
    assert.ok(entries <= CAPS.catalogEntries, `catalog entries ${entries} > ${CAPS.catalogEntries}`);
});
