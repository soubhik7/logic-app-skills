import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, parseRecommendations, buildRecommendPrompt, buildAnalyzePrompt, nextPendingStep } from '../src/ai/prompts';
import { extractJsonObject } from '../src/ai/jsonExtract';
import { promptText } from '../src/ai/prompt';
import { planPaths, writeProject, WorkflowExistsError } from '../src/builder/projectWriter';
import { buildReport } from '../src/builder/report';
import { validateWorkflow } from '../src/builder/validate';
import { serializeWorkflow, type JsonObject } from '../src/builder/workflowModel';

const LLD = `# LLD — Orders ingestion to the lake
Author: Jane Doe
## 4 Data flow
1. Run every night at 02:00 UTC (schedule trigger).
2. Copy the orders table to the lake (global parameter Orders_ApiBaseUrl).
3. Write the audit row.`;

function analysisJson() {
    return {
        summary: 'Moves orders from a database to the lake.',
        profile: 'A',
        workflows: [{
            name: 'PL_Orders_Ingest',
            trigger: { title: 'Nightly schedule', lldRef: '4 step 1', candidates: ['trigger.schedule', 'trigger.made.up'] },
            steps: [
                { id: '2', title: 'Copy orders to the lake', lldRef: '4 step 2', candidates: ['action.copy'] },
                { id: '3', title: 'Write the audit row', lldRef: '4 step 3', candidates: ['action.storedProcedure'] },
            ],
        }],
        openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Which source table?' }],
    };
}

function started(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(analysisJson(), lib(), 'test-model'));
    s.startBuilding(lib(), 0);
    return s;
}

function scheduleTrigger(s: BuilderSession) {
    const sched = lib().codeViewObject('trigger.schedule')!;
    const raw = parseRecommendations({ recommendations: [{ kind: 'trigger', name: sched.name, catalogId: 'trigger.schedule', stepRef: 'TRIGGER', title: 'Nightly trigger', rationale: 'LLD 4 step 1, TRG-01', definition: sched.value }] });
    s.setPending({ requestId: 'r1', recommendations: s.normalizeRecommendations(lib(), raw.items, 'r1'), done: false, source: 'builder', at: 0 });
    return sched;
}

test('documents are PII-redacted on the way in and the first one is the LLD', () => {
    const s = new BuilderSession(newSessionData());
    const d = s.addDocument('lld.md', LLD, undefined, []);
    assert.equal(d.role, 'lld');
    assert.equal(d.redactions.PERSON, 1);
    assert.doesNotMatch(s.promptDocs()[0].text, /Jane Doe/);
    assert.equal(s.addDocument('map.csv', 'a,b', undefined, []).role, 'supporting');
});

test('analysis drops catalog ids that do not exist', () => {
    const a = parseAnalysis(analysisJson(), lib(), 'm');
    assert.deepEqual(a.workflows[0].trigger.candidates, ['trigger.schedule']);
    assert.equal(a.openQuestions[0].severity, 'MAJOR');
});

test('start building uses the Profile A skeleton without a trigger and points the cursor at the pipeline root', () => {
    const s = started();
    assert.equal(s.data.phase, 'build');
    assert.equal(s.data.settings.workflowName, 'PL_Orders_Ingest');
    assert.equal(s.data.cursor, '$root');
    assert.deepEqual(s.data.workflow.definition.triggers, {});
    assert.equal(nextPendingStep(s.outline)!.kind, 'trigger');
});

test('candidate ids: all triggers first, then the next outline step', () => {
    const s = started();
    const ids = s.candidateIds(lib());
    assert.equal(ids[0], 'trigger.schedule');
    assert.ok(ids.every(id => id.startsWith('trigger.')));
});

test('full loop: trigger → action → skip → undo → remove', () => {
    const s = started();
    const sched = scheduleTrigger(s);
    assert.equal(s.data.pending!.recommendations[0].tier, 'coreWdl');
    assert.equal(s.data.pending!.recommendations[0].grounded, true);
    s.accept(0);
    assert.equal(s.outline!.trigger.status, 'done');
    assert.ok((s.data.workflow.definition.triggers as JsonObject)[sched.name!]);

    // Action wrapped in its name (some models do that) + an alternative without a catalog id.
    const raw2 = parseRecommendations({
        recommendations: [
            { kind: 'action', name: 'Call_Orders_Api', catalogId: 'action.webActivity', stepRef: '2', definition: { Call_Orders_Api: { type: 'WebActivity', typeProperties: { method: 'POST', url: "@concat(pipeline().globalParameters.Orders_ApiBaseUrl, '/<TODO:path>')" } } } },
            { kind: 'action', name: 'Call Orders Alt', definition: { type: 'WebActivity', typeProperties: {} } },
        ],
    });
    const recs = s.normalizeRecommendations(lib(), raw2.items, 'r2');
    assert.equal(recs[0].definition.type, 'WebActivity');
    assert.deepEqual(recs[0].appSettings, ['Orders_ApiBaseUrl']);
    assert.ok(recs[0].todos.includes('<TODO:path>'));
    assert.equal(recs[1].grounded, false);
    assert.ok(recs[1].warnings.some(w => /UNVERIFIED/.test(w)));
    assert.equal(recs[1].name, 'Call_Orders_Alt');
    s.setPending({ requestId: 'r2', recommendations: recs, done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.outline!.steps[0].status, 'done');
    assert.equal(s.data.steps.length, 2);

    s.setPending({ requestId: 'r3', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Audit', stepRef: '3', definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } }] }).items, 'r3'), done: false, source: 'builder', at: 0 });
    s.skip('handled by a shared pipeline');
    assert.equal(s.outline!.steps[1].status, 'skipped');
    assert.ok(s.data.decisions.some(d => d.action === 'skipped' && d.detail === 'handled by a shared pipeline'));

    assert.equal(s.undo(), true);
    assert.equal(s.data.steps.length, 1);
    assert.equal(s.outline!.steps[0].status, 'pending');

    s.removeStep(sched.name!);
    assert.deepEqual(s.data.workflow.definition.triggers, {});
    assert.equal(s.outline!.trigger.status, 'pending');
});

test('edited JSON is validated on accept', () => {
    const s = started();
    s.setPending({ requestId: 'r', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'X', definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } }] }).items, 'r'), done: false, source: 'builder', at: 0 });
    assert.throws(() => s.accept(0, { definitionText: '{ nope' }), /not valid/);
    assert.throws(() => s.accept(0, { definitionText: '{"typeProperties": {}}' }), /"type"/);
    const step = s.accept(0, { definitionText: '{"type":"Wait","typeProperties":{"waitTimeInSeconds":2}}', name: 'Wait Two' });
    assert.equal(step.name, 'Wait_Two');
    assert.equal(step.edited, true);
});

test('container step moves the cursor inside it', () => {
    const s = started();
    s.setPending({ requestId: 'r', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'For_Each_Table', definition: { type: 'ForEach', typeProperties: { items: "@activity('Lookup_Tables').output.value", activities: [] }, actions: {} } }] }).items, 'r'), done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.data.cursor, 'For_Each_Table');
});

test('recommend prompt carries skills, catalog shapes, outline and cursor', () => {
    const s = started();
    const prompt = promptText(buildRecommendPrompt({
        lib: lib(), docs: s.promptDocs(), profile: 'A', workflowName: s.data.settings.workflowName, workflowJson: serializeWorkflow(s.data.workflow),
        hasTrigger: false, containers: s.containers(), cursor: s.data.cursor, outline: s.outline, nextStepId: undefined,
        openQuestions: s.data.analysis!.openQuestions, decisions: s.data.decisions, candidateIds: s.candidateIds(lib()), budgetChars: 200_000,
    }));
    assert.match(prompt, /GRD-\d+ \[must/);
    assert.match(prompt, /ScheduleTrigger/);
    assert.match(prompt, /\$root {3}<== CURSOR/);
    assert.match(prompt, /next step IS the trigger/);
    assert.doesNotMatch(prompt, /Jane Doe/);
});

test('analyze prompt fits the budget by truncating documents', () => {
    const big = { name: 'lld.md', role: 'lld' as const, text: 'x'.repeat(500_000) };
    const p = buildAnalyzePrompt({ lib: lib(), docs: [big], budgetChars: 120_000 });
    assert.ok(p.length < 130_000, `prompt ${p.length}`);
    assert.match(p, /truncated/);
});

test('JSON extraction survives fences, prose and trailing commas', () => {
    assert.deepEqual(extractJsonObject('Here you go:\n```json\n{"a": [1, 2,],}\n```'), { a: [1, 2] });
    assert.deepEqual(extractJsonObject('prefix {"b": "}"} suffix'), { b: '}' });
    assert.throws(() => extractJsonObject('no json'));
});

test('project writer is create-only and writes the pipeline, trigger and global parameters from the catalog', () => {
    const s = started();
    scheduleTrigger(s);
    s.accept(0);
    s.setPending({ requestId: 'r2', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Call_Orders_Api', catalogId: 'action.webActivity', stepRef: '2', definition: { type: 'WebActivity', typeProperties: { method: 'GET', url: "@concat(pipeline().globalParameters.Orders_ApiBaseUrl, '/v1/orders')" } } }] }).items, 'r2'), done: false, source: 'builder', at: 0 });
    s.accept(0);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adf-ws-'));
    try {
        const plan = planPaths(root, 'src', 'DataFactory', s.data.settings.workflowName);
        const res = writeProject(plan, s.data.workflow, lib(), 'A');
        const rel = res.created.map(f => path.relative(plan.projectDir, f).replace(/\\/g, '/'));
        assert.ok(rel.includes('pipeline/PL_Orders_Ingest.json'), rel.join(','));
        assert.ok(rel.some(f => /^trigger\/.+\.json$/.test(f)), rel.join(','));
        assert.ok(rel.includes('globalParameters/DataFactory.json'), rel.join(','));
        const gp = JSON.parse(fs.readFileSync(path.join(plan.projectDir, 'globalParameters', 'DataFactory.json'), 'utf8'));
        assert.ok(gp.properties.Orders_ApiBaseUrl, 'the global parameter the pipeline reads is listed');
        const pl = JSON.parse(fs.readFileSync(plan.workflowFile, 'utf8'));
        assert.equal(pl.name, 'PL_Orders_Ingest');
        assert.ok(pl.properties.activities.some((a: { name: string }) => a.name === 'Call_Orders_Api'));
        assert.throws(() => writeProject(plan, s.data.workflow, lib(), 'A'), WorkflowExistsError);
        assert.throws(() => planPaths(root, '../outside', 'p', 'wf'), /inside the workspace/);

        const report = buildReport({ data: s.data, issues: validateWorkflow(s.data.workflow, lib().registry), skills: { version: lib().version, source: 'workspace', root: 'skills' }, workflowPath: 'src/DataFactory/pipeline/PL_Orders_Ingest.json', created: [], skipped: [] });
        assert.match(report, /## Traceability/);
        assert.match(report, /trigger\.schedule/);
        assert.match(report, /sha256/);
        assert.doesNotMatch(report, /Jane Doe/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('A-2: for an assemblable entry the catalog values win over a model-written definition', () => {
    const s = new BuilderSession(newSessionData('DataFactory'));
    const raw = parseRecommendations({ recommendations: [{
        kind: 'action', name: 'Call_Orders_Api', catalogId: 'action.webActivity', title: 'Call', rationale: 'LLD 4',
        parameters: { url: "@concat(pipeline().globalParameters.Orders_ApiBaseUrl, '/v1/orders')", method: 'POST' },
        definition: { type: 'SomethingElse', typeProperties: { url: 'https://wrong.example', method: 'GET' } },
    }] }).items;
    assert.ok(raw[0].definition && raw[0].slots, 'both are parsed');
    const [rec] = s.normalizeRecommendations(lib(), raw, 'r');
    const d = rec.definition as any;
    assert.equal(rec.builtBy, 'catalog');
    assert.equal(d.type, 'WebActivity');
    assert.equal(d.typeProperties.method, 'POST');
    assert.match(d.typeProperties.url, /globalParameters\.Orders_ApiBaseUrl/);
    assert.ok(rec.assumptions.some(a => /definition written by the model was ignored/.test(a)));
    // No catalog values: the definition is used as before.
    const [r2] = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'C', definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } }] }).items, 'r2');
    assert.equal(r2.builtBy, 'model');
});
