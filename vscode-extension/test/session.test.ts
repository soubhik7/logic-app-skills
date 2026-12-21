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

const LLD = `# LLD — Invoice queue to partner API
Author: Jane Doe
## 4 Data flow
1. Receive the invoice from Service Bus queue (setting Invoice-SourceQueue).
2. POST the invoice to the partner API (Invoice-ApiBaseUrl).
3. Complete the message.`;

function analysisJson() {
    return {
        summary: 'Moves invoices from a queue to a partner API.',
        profile: 'A',
        workflows: [{
            name: 'wf-SolacetoPartner-Invoice',
            trigger: { title: 'Peek-lock queue', lldRef: '4 step 1', candidates: ['trigger.serviceBus.queue.peekLock', 'trigger.made.up'] },
            steps: [
                { id: '2', title: 'POST invoice to partner', lldRef: '4 step 2', container: 'Try', candidates: ['action.http'] },
                { id: '3', title: 'Complete the message', lldRef: '4 step 3', container: 'Try', candidates: ['op.serviceBus.completeQueueMessageV2'] },
            ],
        }],
        openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Partner API path?' }],
    };
}

function started(): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(analysisJson(), lib(), 'test-model'));
    s.startBuilding(lib(), 0);
    return s;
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
    assert.deepEqual(a.workflows[0].trigger.candidates, ['trigger.serviceBus.queue.peekLock']);
    assert.equal(a.openQuestions[0].severity, 'MAJOR');
});

test('start building uses the Profile A skeleton without its trigger and points the cursor at Try', () => {
    const s = started();
    assert.equal(s.data.phase, 'build');
    assert.equal(s.data.settings.workflowName, 'wf-SolacetoPartner-Invoice');
    assert.equal(s.data.cursor, 'Try');
    assert.deepEqual(s.data.workflow.definition.triggers, {});
    assert.equal(nextPendingStep(s.outline)!.kind, 'trigger');
});

test('candidate ids: all triggers first, then the next outline step', () => {
    const s = started();
    const ids = s.candidateIds(lib());
    assert.equal(ids[0], 'trigger.serviceBus.queue.peekLock');
    assert.ok(ids.every(id => id.startsWith('trigger.')));
});

test('full loop: trigger → action → skip → undo → remove', () => {
    const s = started();
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    const raw = parseRecommendations({ recommendations: [{ kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', title: 'Queue trigger', rationale: 'LLD 4 step 1, TRG-02', definition: peek.value }] });
    s.setPending({ requestId: 'r1', recommendations: s.normalizeRecommendations(lib(), raw.items, 'r1'), done: false, source: 'builder', at: 0 });
    assert.equal(s.data.pending!.recommendations[0].tier, 'verifiedInRepo');
    assert.equal(s.data.pending!.recommendations[0].grounded, true);
    s.accept(0);
    assert.equal(s.outline!.trigger.status, 'done');
    assert.ok((s.data.workflow.definition.triggers as JsonObject)[peek.name!]);

    // Action wrapped in its name (some models do that) + an alternative without a catalog id.
    const raw2 = parseRecommendations({
        recommendations: [
            { kind: 'action', name: 'Post_Invoice_To_Partner', container: 'Try', catalogId: 'action.http', stepRef: '2', definition: { Post_Invoice_To_Partner: { type: 'Http', inputs: { method: 'POST', uri: "@{appsetting('Invoice-ApiBaseUrl')}/<TODO:path>", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } } } } },
            { kind: 'action', name: 'Post Invoice Alt', definition: { type: 'Http', inputs: {} } },
        ],
    });
    const recs = s.normalizeRecommendations(lib(), raw2.items, 'r2');
    assert.equal(recs[0].definition.type, 'Http');
    assert.deepEqual(recs[0].appSettings, ['Invoice-ApiBaseUrl']);
    assert.ok(recs[0].todos.includes('<TODO:path>'));
    assert.equal(recs[1].grounded, false);
    assert.ok(recs[1].warnings.some(w => /UNVERIFIED/.test(w)));
    assert.equal(recs[1].name, 'Post_Invoice_Alt');
    s.setPending({ requestId: 'r2', recommendations: recs, done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.outline!.steps[0].status, 'done');
    assert.equal(s.data.steps.length, 2);

    s.setPending({ requestId: 'r3', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Complete', stepRef: '3', definition: { type: 'Compose', inputs: 1 } }] }).items, 'r3'), done: false, source: 'builder', at: 0 });
    s.skip('handled by a shared workflow');
    assert.equal(s.outline!.steps[1].status, 'skipped');
    assert.ok(s.data.decisions.some(d => d.action === 'skipped' && d.detail === 'handled by a shared workflow'));

    assert.equal(s.undo(), true);
    assert.equal(s.data.steps.length, 1);
    assert.equal(s.outline!.steps[0].status, 'pending');

    s.removeStep(peek.name!);
    assert.deepEqual(s.data.workflow.definition.triggers, {});
    assert.equal(s.outline!.trigger.status, 'pending');
});

test('edited JSON is validated on accept', () => {
    const s = started();
    s.setPending({ requestId: 'r', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'X', definition: { type: 'Compose', inputs: 1 } }] }).items, 'r'), done: false, source: 'builder', at: 0 });
    assert.throws(() => s.accept(0, { definitionText: '{ nope' }), /not valid/);
    assert.throws(() => s.accept(0, { definitionText: '{"inputs": 1}' }), /"type"/);
    const step = s.accept(0, { definitionText: '{"type":"Compose","inputs":2}', name: 'Compose Two' });
    assert.equal(step.name, 'Compose_Two');
    assert.equal(step.edited, true);
});

test('container step moves the cursor inside it', () => {
    const s = started();
    s.setPending({ requestId: 'r', recommendations: s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'For_each_Line', definition: { type: 'Foreach', foreach: "@coalesce(body('x'), json('[]'))", actions: {} } }] }).items, 'r'), done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.data.cursor, 'For_each_Line');
});

test('recommend prompt carries skills, catalog shapes, outline and cursor', () => {
    const s = started();
    const prompt = promptText(buildRecommendPrompt({
        lib: lib(), docs: s.promptDocs(), profile: 'A', workflowName: s.data.settings.workflowName, workflowJson: serializeWorkflow(s.data.workflow),
        hasTrigger: false, containers: s.containers(), cursor: s.data.cursor, outline: s.outline, nextStepId: undefined,
        openQuestions: s.data.analysis!.openQuestions, decisions: s.data.decisions, candidateIds: s.candidateIds(lib()), budgetChars: 200_000,
    }));
    assert.match(prompt, /GRD-\d+ \[must/);
    assert.match(prompt, /peekLockQueueMessagesV2/);
    assert.match(prompt, /Try {3}<== CURSOR/);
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

test('project writer is create-only and scaffolds Profile A files from the catalog', () => {
    const s = started();
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    const raw = parseRecommendations({ recommendations: [{ kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', definition: peek.value }] });
    s.setPending({ requestId: 'r', recommendations: s.normalizeRecommendations(lib(), raw.items, 'r'), done: false, source: 'builder', at: 0 });
    s.accept(0);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-ws-'));
    try {
        const plan = planPaths(root, 'src', 'LogicApp', s.data.settings.workflowName);
        const res = writeProject(plan, s.data.workflow, lib(), 'A');
        const names = res.created.map(f => path.basename(f));
        assert.ok(names.includes('workflow.json'));
        assert.ok(names.includes('host.json'));
        assert.ok(names.includes('connections.json'));
        assert.ok(names.includes('Devsettings.json') && names.includes('DRsettings.json'));
        const dev = JSON.parse(fs.readFileSync(path.join(plan.projectDir, 'Devsettings.json'), 'utf8')) as Array<{ name: string; value: string }>;
        assert.ok(dev.find(x => x.name === 'serviceBus_connectionString')!.value.startsWith('@Microsoft.KeyVault('));
        assert.throws(() => writeProject(plan, s.data.workflow, lib(), 'A'), WorkflowExistsError);
        assert.throws(() => planPaths(root, '../outside', 'p', 'wf'), /inside the workspace/);

        const report = buildReport({ data: s.data, issues: validateWorkflow(s.data.workflow, lib().registry), skills: { version: lib().version, source: 'workspace', root: 'skills' }, workflowPath: 'src/LogicApp/x/workflow.json', created: [], skipped: [] });
        assert.match(report, /## Traceability/);
        assert.match(report, /trigger\.serviceBus\.queue\.peekLock/);
        assert.match(report, /sha256/);
        assert.doesNotMatch(report, /Jane Doe/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('A-2: for an assemblable entry the catalog values win over a model-written definition', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    const raw = parseRecommendations({ recommendations: [{
        kind: 'action', name: 'Send_Order', catalogId: 'op.serviceBus.sendMessage', title: 'Send', rationale: 'LLD 4',
        parameters: { entityName: "@appsetting('Orders-TargetQueue')", message: { contentData: "@body('Map_Order')" } },
        definition: { type: 'ServiceProvider', inputs: { serviceProviderConfiguration: { operationId: 'sendMessages', serviceProviderId: '/serviceProviders/wrong', connectionName: 'serviceBus' } } },
    }] }).items;
    assert.ok(raw[0].definition && raw[0].slots, 'both are parsed');
    const [rec] = s.normalizeRecommendations(lib(), raw, 'r');
    const d = rec.definition as any;
    assert.equal(rec.builtBy, 'catalog');
    assert.equal(d.inputs.serviceProviderConfiguration.operationId, 'sendMessage');
    assert.equal(d.inputs.serviceProviderConfiguration.serviceProviderId, '/serviceProviders/serviceBus');
    assert.ok(rec.assumptions.some(a => /definition written by the model was ignored/.test(a)));
    // No catalog values: the definition is used as before.
    const [r2] = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'C', definition: { type: 'Compose', inputs: 1 } }] }).items, 'r2');
    assert.equal(r2.builtBy, 'model');
});
