/**
 * The "smart builder" layer: the LLD fact sheet, change tracking and progress carry-over,
 * coverage and catalog-gap questions, project conventions, additive project-file merge,
 * rule-built steps, workflow shortening, structured outputs and the session hooks they use.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { lib } from './helpers';
import type { Analysis, ContainerView, LldChangeView, LldFact, OutlineStep, OutlineWorkflow } from '../src/shared/types';
import type { ContextDoc } from '../src/ai/lldContext';
import { diffFacts, factsText, parseFacts, stepFacts, verifyFact, versionFacts, normalizeForMatch } from '../src/ai/facts';
import { carryOverProgress, changeView, diffFingerprints, fingerprintDocs, hasProgress, mergeAnalysis } from '../src/builder/changeTracking';
import { coverageText, gapQuestions, lldCoverage } from '../src/builder/coverage';
import { applyConfigChanges, describeConfigChanges, planConfigChanges } from '../src/builder/configMerge';
import { connectionKeysFor, conventionsText, scanConventions } from '../src/builder/conventions';
import { planPaths, type ProjectConfigFile } from '../src/builder/projectWriter';
import { actionNameFrom, ruleStep, type RuleStepInput } from '../src/builder/ruleStep';
import { summarizeWorkflow, summaryNote } from '../src/builder/workflowSummary';
import { RECOMMEND_SCHEMA, geminiSchema, judgeSchema, looksTruncated, normalizeStructured, repairJsonLocally } from '../src/ai/structured';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, parseRecommendations } from '../src/ai/prompts';

const step = (id: string, title: string, over: Partial<OutlineStep> = {}): OutlineStep => ({ id, title, candidates: [], status: 'pending', ...over });
const workflow = (name: string, steps: OutlineStep[], over: Partial<OutlineWorkflow> = {}): OutlineWorkflow => ({
    name, trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'], status: 'pending' }, steps, ...over,
});
const analysis = (workflows: OutlineWorkflow[], over: Partial<Analysis> = {}): Analysis => ({ summary: 's', workflows, openQuestions: [], appSettings: [], connections: [], modelId: 'm', at: 1, ...over });
const fact = (key: string, value: string, over: Partial<LldFact> = {}): LldFact => ({ id: 'F0', key, value, scope: 'global', verified: true, ...over });
const docs = (text: string): ContextDoc[] => [{ name: 'lld.md', role: 'lld', text }];

// ── Facts ────────────────────────────────────────────────────────────────────

const LLD = `# LLD — Invoice queue to partner API
## 4 Data flow
1. Receive the invoice from Service Bus queue (setting Invoice-SourceQueue), peek-lock.
2. POST the invoice to the partner API (Invoice-ApiBaseUrl), retry 3 times.
3. Complete the message; on failure dead-letter it and terminate.`;

test('facts: a value counts as checked only when the documents hold its quote and the quote (or the documents) the value', () => {
    const d = normalizeForMatch(LLD);
    assert.equal(verifyFact('Invoice-SourceQueue', 'Receive the invoice from Service Bus queue (setting Invoice-SourceQueue)', d), true);
    assert.equal(verifyFact('3', 'retry 3 times', d), true);
    assert.equal(verifyFact('PT30S', 'retry 3 times', d), false, 'quote found, value not in it nor in the documents');
    assert.equal(verifyFact('Orders-Queue', 'Read from Orders-Queue', d), false, 'quote not in the documents');
    assert.equal(verifyFact('Invoice-ApiBaseUrl', undefined, d), true, 'a distinctive value written verbatim');
    assert.equal(verifyFact('3', undefined, d), false, 'a short value without a quote proves nothing');
});

test('facts: parsed in code — scopes, duplicates, protected values, steps and parameters; the model\'s own "verified" is ignored', () => {
    const facts = parseFacts([
        { key: 'invoice.sourceQueue', value: 'Invoice-SourceQueue', scope: 'wf-inv', step: 'trigger', param: 'queueName', lldRef: '4 step 1', quote: 'Receive the invoice from Service Bus queue (setting Invoice-SourceQueue)', verified: false },
        { key: 'invoice.sourceQueue', value: 'dup', scope: 'WF-INV' },
        { key: 'api.retryCount', value: 3, scope: 'unknown-wf', step: '9', quote: 'retry 3 times', verified: true },
        { key: 'partner.key', value: '[SECRET:KEY-01]' },
        { key: '', value: 'x' },
        { key: 'bad.param', value: 'Orders-Queue', param: 'not a param!', quote: 'nowhere', verified: true },
    ], LLD, ['wf-Inv'], { 'wf-Inv': ['2', '3'] });
    assert.deepEqual(facts.map(f => [f.id, f.key, f.value, f.scope, f.step, f.param, f.verified]), [
        ['F1', 'invoice.sourceQueue', 'Invoice-SourceQueue', 'wf-Inv', 'TRIGGER', 'queueName', true],
        ['F2', 'api.retryCount', '3', 'global', undefined, undefined, true],
        ['F3', 'bad.param', 'Orders-Queue', 'global', undefined, undefined, false],
    ]);
});

test('facts: a table row given as one value becomes its first cell, with the other cells as detail', () => {
    const doc = `## 5 Variables
| Name | Type | Value |
| --- | --- | --- |
| CorrelationId | string | messageId of the message |

| Setting | Use | Key Vault |
| Order-ApiSubscriptionKey | APIM subscription key | Yes |

| Condition | Reason |
| orderNumber is empty | InvalidOrder |`;
    const facts = parseFacts([
        { key: 'variables.CorrelationId', value: 'CorrelationId, string, messageId of the message', step: '2', param: 'name', quote: '| CorrelationId | string | messageId of the message |' },
        { key: 'vars.correlationId', value: 'CorrelationId (string) = messageId of the message', quote: 'CorrelationId | string | messageId of the message' },
        { key: 'settings.key', value: 'Order-ApiSubscriptionKey, Key Vault reference', quote: '| Order-ApiSubscriptionKey | APIM subscription key | Yes |' },
        // Verbatim: as before. Another cell than the first, a row the documents do not have, no table row: still unverified.
        { key: 'variables.source', value: 'messageId of the message', quote: '| CorrelationId | string | messageId of the message |' },
        { key: 'error.reason', value: 'InvalidOrder, run Failed', quote: '| orderNumber is empty | InvalidOrder |' },
        { key: 'variables.invented', value: 'RunId, string, the id of the run', quote: '| RunId | string | the id of the run |' },
        { key: 'variables.prose', value: 'CorrelationId, string, from the message', quote: 'CorrelationId string messageId of the message' },
    ], doc, ['wf-A'], { 'wf-A': ['2'] });
    assert.deepEqual(facts.map(f => [f.value, f.detail, f.verified]), [
        ['CorrelationId', 'string | messageId of the message', true],
        ['CorrelationId', 'string | messageId of the message', true],
        ['Order-ApiSubscriptionKey', 'APIM subscription key | Yes', true],
        ['messageId of the message', undefined, true],
        ['InvalidOrder, run Failed', undefined, false],
        ['RunId, string, the id of the run', undefined, false],
        ['CorrelationId, string, from the message', undefined, false],
    ]);
    assert.ok(factsText(facts, 'wf-A', true).includes('[F1] variables.CorrelationId = CorrelationId — the row says: string | messageId of the message'));
});

test('facts: versions, diff, prompt text and the facts a rule step may use', () => {
    const before = [fact('a', '1', { version: 1 }), fact('b', '2', { version: 1 })];
    const after = [fact('a', '1'), fact('b', '3'), fact('c', '4')];
    const d = diffFacts(before, after);
    assert.deepEqual([d.added.map(f => f.key), d.changed.map(c => c.after.key), d.removed.map(f => f.key)], [['c'], ['b'], []]);
    assert.deepEqual(versionFacts(before, after, 2).map(f => [f.key, f.version]), [['a', 1], ['b', 2], ['c', 2]]);
    const list = [
        fact('wf.unchecked', 'X', { scope: 'wf-A', verified: false }),
        fact('wf.queue', 'orders-in', { scope: 'wf-A', step: 'TRIGGER', param: 'queueName' }),
        fact('other.queue', 'nope', { scope: 'wf-B', step: 'TRIGGER', param: 'queueName' }),
        fact('global.retry', '3'),
    ];
    const text = factsText(list, 'wf-A');
    assert.ok(text.indexOf('wf.queue') < text.indexOf('wf.unchecked'), 'checked values first');
    assert.match(text, /wf\.unchecked = X \(UNVERIFIED/);
    assert.ok(!text.includes('other.queue'), 'another workflow\'s facts stay out');
    assert.deepEqual(stepFacts(list, 'wf-A', 'TRIGGER').map(f => f.key), ['wf.queue']);
});

// ── Change tracking ──────────────────────────────────────────────────────────

const BASE = ['# LLD', '## 1 Intro', 'Intro text here for the readers.', '## 2 Receive', 'Receive orders from the queue Orders-In every minute.', '## 3 Send', 'Send each order to the partner API.'].join('\n');
const changesOf = (a: string, b: string) => diffFingerprints(fingerprintDocs(docs(a)), fingerprintDocs(docs(b))).map(c => `${c.change}:${c.path}`);

test('change tracking: edits, moves, additions and removals; renumbered placeholders are not an edit', () => {
    assert.deepEqual(changesOf(BASE, BASE), []);
    assert.deepEqual(changesOf(BASE, BASE.replace('every minute', 'every five minutes')), ['changed:2 Receive']);
    const moved = ['# LLD', '## 1 Intro', 'Intro text here for the readers.', '## 3 Send', 'Send each order to the partner API.', '## 2 Receive', 'Receive orders from the queue Orders-In every minute.'].join('\n');
    assert.deepEqual(changesOf(BASE, moved), [], 'same text in another place is not a change');
    const swapped = BASE.replace('## 3 Send\nSend each order to the partner API.', '## 4 Archive\nArchive the payload to blob storage.');
    assert.deepEqual(changesOf(BASE, swapped).sort(), ['added:4 Archive', 'removed:3 Send']);
    assert.deepEqual(changesOf(BASE.replace('Orders-In', '[PII:QUEUE-01]'), BASE.replace('Orders-In', '[PII:QUEUE-02]')), []);
});

test('change tracking: what a change touches (steps, trigger, facts) and when a full analysis is suggested', () => {
    const a = analysis([workflow('wf-A', [step('S1', 'Send to partner', { lldRef: 'Section 3' }), step('S2', 'Log', { lldRef: 'Section 5' })], {
        trigger: { title: 'Queue', lldRef: '2', candidates: [], status: 'done' },
    })], { facts: [fact('log.level', 'Info', { scope: 'wf-A', step: 'S2', lldRef: 'Section 2' })] });
    const before = fingerprintDocs(docs(BASE));
    const one = changeView(a, diffFingerprints(before, fingerprintDocs(docs(BASE.replace('every minute', 'every hour')))), before.sections.length)!;
    assert.deepEqual(one.affected, [{ workflow: 'wf-A', trigger: true, steps: ['S2'] }], 'a fact from the changed section affects its step');
    assert.equal(one.suggest, 'delta');
    const all = BASE.replace('Intro text', 'New intro').replace('every minute', 'hourly').replace('partner API', 'partner gateway');
    const many = changeView(a, diffFingerprints(before, fingerprintDocs(docs(all))), before.sections.length)!;
    assert.equal(many.suggest, 'full');
    assert.equal(changeView(a, [], 4), undefined);
});

test('a new full analysis keeps accepted work: statuses carried, changed steps marked, dropped workflows kept and asked about', () => {
    const fresh0 = analysis([workflow('wf-A', [step('S1', 'Send to partner')])]);
    const untouched = analysis([workflow('wf-A', [step('S1', 'Send to partner')])]);
    assert.equal(carryOverProgress(untouched, fresh0, []), fresh0, 'no progress: the new analysis as it is');

    const old = analysis([
        workflow('wf-A', [
            step('S1', 'Send to partner', { lldRef: 'Section 3', status: 'done' }),
            step('S2', 'Map order', { lldRef: 'Section 2', status: 'done' }),
            step('S3', 'Old pending step', { status: 'pending' }),
        ], { trigger: { title: 'Queue', lldRef: '1', candidates: [], status: 'done' }, savedPath: 'src/p/wf-A/workflow.json' }),
        workflow('wf-B', [step('S1', 'Notify', { status: 'done' })]),
    ]);
    const fresh = analysis([workflow('wf-A', [
        step('S1', 'Send to partner', { lldRef: 'Section 3' }),
        step('S2', 'Map order', { lldRef: 'Section 2' }),
        step('S4', 'Archive'),
    ], { trigger: { title: 'Queue', lldRef: '1', candidates: [], status: 'pending' } })], { openQuestions: [{ id: 'X1', severity: 'MINOR', question: 'taken id' }] });
    const changes = diffFingerprints(fingerprintDocs(docs(BASE)), fingerprintDocs(docs(BASE.replace('every minute', 'every hour'))));
    const out = carryOverProgress(old, fresh, changes);
    const a = out.workflows[0];
    assert.equal(a.savedPath, 'src/p/wf-A/workflow.json');
    assert.equal(a.trigger.status, 'done');
    assert.equal(a.stale, undefined, 'the trigger is unchanged');
    assert.deepEqual(a.steps.map(s => [s.id, s.status, !!s.stale]), [['S1', 'done', false], ['S2', 'done', true], ['S4', 'pending', false]]);
    assert.match(a.steps[1].stale!, /^LLD changed \(2 Receive\)/);
    const b = out.workflows.find(w => w.name === 'wf-B')!;
    assert.match(b.stale!, /no longer lists this workflow/);
    const q = out.openQuestions.find(x => x.kind === 'change')!;
    assert.deepEqual([q.id, q.severity, q.workflow], ['X2', 'MAJOR', 'wf-B']);
    assert.equal(hasProgress(b), true);
});

test('a delta update merges only what changed: untouched workflows identical, removed ones marked, facts versioned, questions renumbered', () => {
    const wfB = workflow('wf-B', [step('S1', 'Untouched')]);
    const old = analysis([
        workflow('wf-A', [step('S1', 'Send to partner', { status: 'done', lldRef: 'Section 4' })], { trigger: { title: 'Queue', candidates: [], status: 'done' } }),
        wfB,
        workflow('wf-C', [step('S1', 'Gone')]),
    ], {
        openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Partner API path?' }],
        facts: [fact('a', '1', { id: 'F1', version: 1 }), fact('b', '2', { id: 'F2', scope: 'wf-A', version: 1 })],
        factsVersion: 1,
    });
    const view: LldChangeView = { changed: [{ path: '4 Data flow', doc: 'lld.md', change: 'changed' }], affected: [], ratio: 0.2, suggest: 'delta' };
    const changes = [{ path: '4 Data flow', doc: 'lld.md', change: 'changed' as const, numbers: ['4'], chars: 100 }];
    const merged = mergeAnalysis(old, {
        workflows: [workflow('wf-A', [step('S1', 'Send to partner', { lldRef: 'Section 4' }), step('S2', 'Log the result')])],
        facts: [fact('b', '3', { scope: 'wf-A' })],
        openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Partner API path?' }, { id: 'Q1', severity: 'MINOR', question: 'New thing?' }],
        removedWorkflows: ['wf-C'],
    }, view, changes, { at: 7, sections: [] });
    assert.equal(merged.workflows[1], wfB, 'a workflow the change does not touch is the same object');
    assert.match(merged.workflows[2].stale!, /no longer describes this workflow/);
    assert.deepEqual(merged.workflows[0].steps.map(s => [s.id, s.status, !!s.stale]), [['S1', 'done', true], ['S2', 'pending', false]]);
    assert.deepEqual(merged.facts!.map(f => [f.id, f.key, f.value, f.version]), [['F1', 'a', '1', 1], ['F2', 'b', '3', 2]]);
    assert.equal(merged.factsVersion, 2);
    assert.deepEqual(merged.openQuestions.map(q => q.id), ['Q1', 'D1', 'X1']);
    assert.deepEqual([merged.mode, merged.lldFingerprint?.at], ['delta', 7]);
});

// ── Coverage and gaps ────────────────────────────────────────────────────────

const long = (s: string) => `${s} ${'This paragraph states what the integration must do in detail. '.repeat(4)}`;
const COV = ['# LLD', '## 1 Introduction', long('Why this document exists.'), '## 2 Receive orders', long('Orders arrive on the queue.'),
    '## 3 Map to partner format', long('Map the order.'), '## 4 Error handling', long('Dead-letter failures.'), '## 5 Glossary', long('Terms.'), '## 6 Notes', 'Short.'].join('\n');

test('coverage: requirement sections the outline refers to; front matter and short notes do not count', () => {
    const a = analysis([workflow('wf-A', [step('S1', 'Map', { lldRef: '3 step 1' })], { lldRef: 'Section 2', trigger: { title: 'Queue', lldRef: '2', candidates: [], status: 'pending' } })]);
    const c = lldCoverage(docs(COV), a);
    assert.deepEqual([c.total, c.covered, c.uncovered], [3, 2, [{ doc: 'lld.md', path: '4 Error handling' }]]);
    assert.equal(coverageText(c), '2 of 3 requirement sections of the LLD are referenced by the outline. Not referenced: 4 Error handling.');
    const withFact = lldCoverage(docs(COV), { ...a, facts: [fact('dlq.reason', 'x', { lldRef: 'Section 4' })] });
    assert.deepEqual([withFact.covered, withFact.uncovered.length], [3, 0]);
    assert.equal(coverageText(undefined), '');
});

test('gap gate: a step with no catalog block becomes one question; component steps and asked ones are left out', () => {
    const a = analysis([workflow('wf-A', [step('S1', 'Call the Acme Logger'), step('S2', 'Send a fax to the warehouse'), step('S3', 'Compose', { candidates: ['action.compose'] })], { profile: 'A' })], {
        openQuestions: [{ id: 'G1', severity: 'MINOR', question: 'taken id' }],
        components: [{ name: 'Acme Logger', usedBy: ['wf-A'], known: false }],
    });
    const qs = gapQuestions(lib(), a);
    assert.equal(qs.length, 1);
    assert.deepEqual([qs[0].id, qs[0].severity, qs[0].kind, qs[0].workflow, qs[0].step], ['G2', 'MAJOR', 'gap', 'wf-A', 'S2']);
    assert.equal(gapQuestions(lib(), { ...a, openQuestions: [...a.openQuestions, ...qs] }).length, 0, 'asked once');
});

// ── Project files ────────────────────────────────────────────────────────────

test('project files: only missing entries are added, existing values never change; BOM, line ends and indentation kept; backup first', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
    try {
        const plan = planPaths(root, 'src', 'proj', 'wf-A');
        fs.mkdirSync(plan.projectDir, { recursive: true });
        const host = path.join(plan.projectDir, 'host.json');
        fs.writeFileSync(host, '﻿{\r\n    "version": "2.0",\r\n    "extensionBundle": {\r\n        "id": "Microsoft.Azure.Functions.ExtensionBundle.Workflows"\r\n    }\r\n}\r\n');
        const conns = path.join(plan.projectDir, 'connections.json');
        fs.writeFileSync(conns, JSON.stringify({ serviceProviderConnections: { serviceBus: { serviceProvider: { id: '/serviceProviders/serviceBus' }, parameterValues: { connectionString: "@appsetting('Mine')" } } } }, null, 2));
        const settings = path.join(plan.projectDir, 'cloud.settings.json');
        fs.writeFileSync(settings, JSON.stringify([{ name: 'Orders-Queue', value: 'q1', slotSetting: false }], null, 2));
        const broken = path.join(plan.projectDir, 'dev.settings.json');
        fs.writeFileSync(broken, '{ not json');
        const files: ProjectConfigFile[] = [
            { file: host, kind: 'host', indent: 2, value: { version: '3.0', extensionBundle: { id: 'Microsoft.Azure.Functions.ExtensionBundle.Workflows', version: '[1.*, 2.0.0)' }, extensions: { workflow: { settings: { 'Runtime.Backend.Action.MaximumWaitingRunsCount': 100 } } } } },
            { file: conns, kind: 'connections', indent: 2, value: { serviceProviderConnections: { serviceBus: { serviceProvider: { id: '/serviceProviders/serviceBus' }, parameterValues: { connectionString: "@appsetting('serviceBus_connectionString')" } }, sftp: { serviceProvider: { id: '/serviceProviders/Sftp' } } } } },
            { file: settings, kind: 'settings', indent: 2, value: [{ name: 'orders-queue', value: 'other', slotSetting: false }, { name: 'Partner-BaseUrl', value: '', slotSetting: false }] },
            { file: broken, kind: 'settings', indent: 2, value: [] },
            { file: path.join(plan.projectDir, 'missing.json'), kind: 'host', indent: 2, value: { a: 1 } },
        ];
        const plans = planConfigChanges(files);
        assert.equal(plans.length, 4, 'a missing file is created by the writer, not merged');
        const [h, c, st, bad] = plans;
        assert.deepEqual(h.add.map(x => x.path), ['extensionBundle.version', 'extensions']);
        assert.deepEqual(h.conflicts, [{ path: 'version', existing: '2.0', wanted: '3.0' }]);
        assert.ok(h.merged!.startsWith('﻿{\r\n    "version": "2.0"'), 'BOM, CRLF, 4-space indent and the existing value kept');
        assert.ok(h.merged!.endsWith('}\r\n'));
        assert.deepEqual([c.add.map(x => x.path), c.conflicts], [['serviceProviderConnections.sftp'], []], 'an existing connection is the project\'s own: not compared');
        assert.deepEqual(st.add.map(x => x.path), ['Partner-BaseUrl'], 'setting names match without case');
        assert.match(bad.error!, /not readable as JSON/);
        assert.match(describeConfigChanges(plans, f => path.basename(f)).join('\n'), /host\.json: add extensionBundle\.version, extensions; 1 different value\(s\) left as they are \(version\)/);
        const before = fs.readFileSync(host, 'utf8');
        const res = applyConfigChanges(plan, files, new Date('2026-12-17T10:00:00Z'));
        assert.equal(res.backupDir, path.join(root, 'src', 'proj.versions', '_config', '2026-12-17T10-00-00-000Z'));
        assert.deepEqual(res.written.map(f => path.basename(f)).sort(), ['cloud.settings.json', 'connections.json', 'host.json']);
        assert.equal(fs.readFileSync(path.join(res.backupDir, 'host.json'), 'utf8'), before, 'backed up first');
        assert.equal(fs.readFileSync(host, 'utf8'), h.merged);
        assert.equal(fs.readFileSync(broken, 'utf8'), '{ not json', 'a broken file is left alone');
        assert.equal(JSON.parse(fs.readFileSync(conns, 'utf8')).serviceProviderConnections.serviceBus.parameterValues.connectionString, "@appsetting('Mine')");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('conventions: connection and setting names of the project (never a value), its workflows and action naming', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-'));
    try {
        const w = (rel: string, v: unknown) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), JSON.stringify(v)); };
        w('connections.json', { serviceProviderConnections: { 'sb-orders': { serviceProvider: { id: '/serviceProviders/serviceBus' } }, 'sftp-main': { serviceProvider: { id: '/serviceProviders/Sftp' } } }, managedApiConnections: { office365: {} } });
        w('local.settings.json', { IsEncrypted: false, Values: { AzureWebJobsStorage: 'UseDevelopmentStorage=true', 'Orders-Queue': 'super-secret-value', FUNCTIONS_WORKER_RUNTIME: 'node' } });
        w('cloud.settings.json', [{ name: 'Partner-BaseUrl', value: 'https://partner.example' }]);
        w('wf-one/workflow.json', { definition: { triggers: { Receive_Order: { type: 'Request' } }, actions: {
            Parse_Order: { type: 'Compose', inputs: "@appsetting('Partner-ApiKey')" }, Send_To_Partner: { type: 'Http' }, Log_Result: { type: 'Compose' },
        } }, kind: 'Stateful' });
        w('wf-current/workflow.json', { definition: { actions: { Own: { type: 'Compose', inputs: "@appsetting('Current-Only')" } } } });
        const c = scanConventions(root, 'wf-current');
        assert.deepEqual(c.connections.map(x => x.key), ['sb-orders', 'sftp-main', 'office365']);
        assert.deepEqual(c.appSettings, ['Orders-Queue', 'Partner-ApiKey', 'Partner-BaseUrl']);
        assert.deepEqual(c.workflows, ['wf-one']);
        assert.equal(c.actionStyle, 'Snake_Case');
        assert.deepEqual(connectionKeysFor(c, '/serviceProviders/serviceBus'), ['sb-orders']);
        assert.deepEqual(connectionKeysFor(c, undefined, true), ['office365']);
        const text = conventionsText(c);
        assert.match(text, /sb-orders \(\/serviceProviders\/serviceBus\)/);
        assert.ok(!text.includes('super-secret-value') && !text.includes('partner.example'), 'names only');
        assert.equal(conventionsText(scanConventions(path.join(root, 'nope'))), '');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ── Rule-built steps ─────────────────────────────────────────────────────────

test('action names follow the project style', () => {
    assert.equal(actionNameFrom('Wait before retry'), 'Wait_Before_Retry');
    assert.equal(actionNameFrom('Wait before retry', 'PascalCase'), 'WaitBeforeRetry');
    assert.equal(actionNameFrom('Wait before retry', 'camelCase'), 'waitBeforeRetry');
    assert.equal(actionNameFrom('Wait before retry', 'kebab-case'), 'wait-before-retry');
    assert.equal(actionNameFrom('3 retries'), 'Step_3_Retries');
    assert.equal(actionNameFrom('—'), 'New_Action');
});

test('rule step: built without the AI only from checked LLD facts for a single-candidate step; anything else goes to the AI', () => {
    const containers: ContainerView[] = [{ id: '$root', label: 'workflow', depth: 0, actions: [] }, { id: 'Try', label: 'Try', depth: 1, owner: 'Try', actions: [] }];
    const base = (over: Partial<OutlineStep> = {}, facts?: LldFact[], trigger: 'done' | 'pending' = 'done'): RuleStepInput => ({
        lib: lib(),
        outline: workflow('wf-A', [step('S3', 'Wait before retry', { candidates: ['action.wait'], container: 'Try', lldRef: '4.3', ...over })], { trigger: { title: 'Queue', candidates: [], status: trigger } }),
        facts: facts ?? [
            fact('retry.delayCount', '5', { id: 'F1', scope: 'wf-A', step: 'S3', param: 'interval.count', lldRef: '4.3' }),
            fact('retry.delayUnit', 'Minute', { id: 'F2', step: 'S3', param: 'interval.unit', lldRef: '4.3' }),
        ],
        containers,
        cursor: 'Try',
    });
    const r = ruleStep(base())!;
    assert.ok(r, 'built');
    assert.deepEqual([r.kind, r.mode, r.name, r.container, r.catalogId, r.stepRef, r.confidence], ['action', 'add', 'Wait_Before_Retry', 'Try', 'action.wait', 'S3', 'high']);
    assert.deepEqual(r.slots?.parameters, { 'interval.count': 5, 'interval.unit': 'Minute' });
    assert.match(r.rationale, /^Built without an AI call: catalog entry action\.wait/);
    assert.equal(ruleStep(base({}, undefined, 'pending')), undefined, 'trigger first');
    assert.equal(ruleStep(base({ stale: 'LLD changed' })), undefined, 'a step marked for review');
    assert.equal(ruleStep(base({ candidates: ['action.wait', 'action.until'] })), undefined, 'a choice to make');
    assert.equal(ruleStep(base({ dependsOn: ['S1', 'S2'] })), undefined, 'LLD branching');
    assert.equal(ruleStep(base({ container: 'Catch' })), undefined, 'another container than the cursor');
    assert.equal(ruleStep(base({}, [fact('retry.delayCount', '5', { scope: 'wf-A', step: 'S3', param: 'interval.count' })])), undefined, 'a required value missing');
    assert.equal(ruleStep(base({}, [
        fact('retry.delayCount', '5', { scope: 'wf-A', step: 'S3', param: 'interval.count' }),
        fact('retry.delayUnit', 'Minute', { step: 'S3', param: 'interval.unit', verified: false }),
    ])), undefined, 'an unchecked value');
    assert.equal(ruleStep(base({}, [
        fact('retry.delayCount', '5', { scope: 'wf-A', step: 'S3', param: 'interval.count' }),
        fact('retry.delayUnit', 'Fortnight', { step: 'S3', param: 'interval.unit' }),
    ])), undefined, 'a value the catalog does not allow');
});

// ── Workflow shortening ──────────────────────────────────────────────────────

const big = (n: number) => ({ type: 'object', properties: Object.fromEntries(Array.from({ length: n }, (_, i) => [`field${i}`, { type: 'string', description: 'A long description of the field' }])) });

test('workflow shortening: structure kept, large properties of untouched actions shortened, kept actions whole; small workflows unchanged', () => {
    const doc = { definition: { triggers: { manual: { type: 'Request', kind: 'Http', inputs: { schema: big(5) } } }, actions: {
        Parse_Order: { type: 'ParseJson', inputs: { content: '@triggerBody()', schema: big(30) }, runAfter: {} },
        Try: { type: 'Scope', actions: { Map_Order: { type: 'Compose', inputs: big(30), runAfter: {} } }, runAfter: { Parse_Order: ['Succeeded'] } },
        Small: { type: 'Compose', inputs: 'x', runAfter: { Try: ['Succeeded'] } },
    } }, kind: 'Stateful' };
    const whole = JSON.stringify(doc);
    assert.deepEqual(summarizeWorkflow(doc, [], 100_000), { json: whole, summarized: [] }, 'below the threshold: exactly as before');
    const s = summarizeWorkflow(doc, [], 2_000);
    assert.deepEqual(s.summarized, ['Parse_Order', 'Map_Order']);
    const d = JSON.parse(s.json).definition;
    assert.match(d.actions.Parse_Order.inputs, /^\[shortened: object with content, schema — \d+ characters\]$/);
    assert.deepEqual(d.actions.Parse_Order.runAfter, {});
    assert.deepEqual(d.actions.Try.runAfter, { Parse_Order: ['Succeeded'] });
    assert.match(d.actions.Try.actions.Map_Order.inputs, /^\[shortened: object with type, properties/);
    assert.equal(d.actions.Small.inputs, 'x');
    assert.deepEqual(d.triggers.manual.inputs.schema, big(5), 'the trigger is never shortened');
    assert.deepEqual(summarizeWorkflow(doc, ['parse_order'], 2_000).summarized, ['Map_Order'], 'kept actions (any case) are whole');
    const one = { definition: { actions: { Parse_Order: { type: 'ParseJson', inputs: { schema: big(30) } } } } };
    assert.deepEqual(summarizeWorkflow(one, ['Parse_Order'], 100), { json: JSON.stringify(one), summarized: [] }, 'nothing worth shortening');
    assert.match(summaryNote(['A', 'B']), /"A", "B"\. Do not give mode "update" for a shortened action/);
    assert.equal(summaryNote([]), '');
});

// ── Structured outputs ───────────────────────────────────────────────────────

test('structured outputs: strict schemas, the answer back in the prompt\'s shape, the Gemini dialect, local repair', () => {
    const j = judgeSchema('llm') as { properties: Record<string, any> };
    assert.deepEqual(j.properties.judge.enum, ['llm']);
    const crit = j.properties.criteria.items;
    assert.equal(crit.additionalProperties, false);
    assert.deepEqual(crit.required, ['id', 'pass', 'evidence', 'check', 'note']);
    assert.deepEqual(crit.properties.check.enum, ['static', 'policy-lint', 'sandbox', 'judge', 'test']);
    const r = RECOMMEND_SCHEMA as { additionalProperties: boolean; required: string[]; properties: Record<string, unknown> };
    assert.equal(r.additionalProperties, false);
    assert.deepEqual(r.required, Object.keys(r.properties), 'every field required ("" or [] = does not apply)');
    const n = normalizeStructured('recommend', {
        done: false, doneReason: '', notes: '', noneFits: { reason: '', need: '' },
        recommendations: [{
            kind: 'action', mode: 'add', name: 'Send', targetAction: '', container: 'Try', placement: { mode: 'append', with: [] }, runAfterJson: '', catalogId: 'op.serviceBus.sendMessage', stepRef: '2',
            title: 't', rationale: 'r', lldRef: '', connection: '', definitionJson: '', appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high', settings: [],
            parameters: [{ name: 'entityName', valueJson: '"@appsetting(\'Q\')"' }, { name: 'message', valueJson: '{"contentData":"@body(\'Map\')"}' }],
        }],
    }) as { noneFits?: unknown; doneReason?: unknown; recommendations: Array<Record<string, unknown>> };
    assert.equal(n.noneFits, undefined);
    assert.equal(n.doneReason, undefined);
    const rec = n.recommendations[0];
    assert.deepEqual(rec.parameters, { entityName: "@appsetting('Q')", message: { contentData: "@body('Map')" } });
    for (const k of ['targetAction', 'lldRef', 'connection', 'placement', 'definition', 'definitionJson', 'runAfterJson', 'settings']) { assert.ok(!(k in rec), k); }
    const g = geminiSchema(RECOMMEND_SCHEMA) as Record<string, unknown>;
    assert.equal(g.type, 'OBJECT');
    assert.equal(g.additionalProperties, undefined);
    assert.deepEqual(g.propertyOrdering, ['done', 'doneReason', 'notes', 'noneFits', 'recommendations']);
    assert.deepEqual(repairJsonLocally('```json\n{"a": True, // note\n "b": "line one\nline two", "c": None}\n```'), { a: true, b: 'line one\nline two', c: null });
    assert.equal(repairJsonLocally('{"a": "cut off'), undefined, 'a cut-off answer is never closed');
    assert.equal(looksTruncated('{"a": [1, 2'), true);
    assert.equal(looksTruncated('{"a": 1} trailing'), false);
    assert.equal(parseRecommendations({ recommendations: Array.from({ length: 15 }, (_, i) => ({ kind: 'action', name: `A${i}`, definition: { type: 'Compose' } })) }, 20).items.length, 12, 'a plan answer: at most 12');
    assert.equal(parseRecommendations({ recommendations: Array.from({ length: 5 }, (_, i) => ({ kind: 'action', name: `A${i}`, definition: { type: 'Compose' } })) }).items.length, 3);
});

// ── Session hooks ────────────────────────────────────────────────────────────

test('session: skipping a catalog gap skips its step and clears its change mark; a new analysis keeps the workflow being built', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', '# LLD\n## 4 Data flow\n1. Receive.\n2. Fax the warehouse.\n3. Complete.', undefined, []);
    s.setAnalysis(parseAnalysis({ summary: 's', profile: 'A', workflows: [
        { name: 'wf-A', trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: '2', title: 'Fax the warehouse', candidates: [] }, { id: '3', title: 'Complete', candidates: ['op.serviceBus.completeQueueMessageV2'] }] },
        { name: 'wf-B', trigger: { title: 'Timer', candidates: ['trigger.recurrence'] }, steps: [] },
    ], openQuestions: [] }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    const o = s.outline!;
    o.steps[0].stale = 'LLD changed (4 Data flow)';
    s.data.pending = { requestId: 'r1', recommendations: [], done: false, source: 'builder', at: 0, gap: { reason: 'No catalog entry sends a fax', step: '2' } };
    s.skip('not needed');
    assert.deepEqual([o.steps[0].status, o.steps[0].stale, o.steps[1].status, s.data.pending], ['skipped', undefined, 'pending', undefined]);
    const a = s.data.analysis!;
    s.updateAnalysis({ ...a, workflows: [a.workflows[1], a.workflows[0]] });
    assert.equal(s.outline?.name, 'wf-A');
    assert.deepEqual(s.planCandidateIds(lib(), [{ candidates: ['action.compose', 'no.such.entry'] }, { candidates: ['action.compose', 'action.http'] }]), ['action.compose', 'action.http']);
});
