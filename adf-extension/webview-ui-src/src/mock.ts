/**
 * Dev-only mock host: renders the UI outside VS Code (vite dev server / screenshots).
 * Pick a screen with the URL hash: #setup, #outline, #build (default), #thinking, #done, #parallel, #designer (every card type).
 * Never loaded inside VS Code — api.ts only imports it when acquireVsCodeApi is missing.
 */
import type { SessionView, SkillsView, Recommendation, SkillUsageView, ThemeId, LanguageCode, LearningView, TokenUsageView, TokenCallView, TokenSectionView } from '@shared/types';

const skills: SkillsView = {
    ok: true, root: '~/.vscode/globalStorage/adf-pipeline-builder/skills-cache/3.0.2-9f3c2a1b7e/skills', source: 'managed' as const, version: '3.0.2', skillCount: 59, entryCount: 417, triggerCount: 9, actionCount: 62,
    // As the host reads them from catalog standard.profiles.
    profiles: [
        { id: 'A', summary: 'Batch load on a schedule · failure path to audit and Fail · audit table', aspects: { triggers: 'Schedule, tumbling window, storage events', failurePath: 'Audit on failure, then Fail', settings: 'global parameters per environment + Key Vault' } },
        { id: 'B', summary: 'Orchestrator of child pipelines · Execute Pipeline with wait on completion', aspects: { triggers: 'Schedule or a parent pipeline', failurePath: 'Audit on failure of any child, then Fail', logging: 'run id of the parent passed to every child' } },
    ],
};
const models = [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', family: '', vendor: 'claude', maxInputTokens: 1000000 }, { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', family: '', vendor: 'claude', maxInputTokens: 1000000 }, { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', family: '', vendor: 'claude', maxInputTokens: 1000000 }];

const now = Date.now();

const gateChecks = (fail?: string) => ['lint', 'security', 'evals', 'selftest', 'activation', 'golden', 'golden-rebuild', 'prompts', 'scope', 'reach', 'replay'].map(id => ({
    id, title: id, passed: id !== fail, regressions: id === fail ? ['after the change action.webActivity policy.retry is 9, users converged on 3'] : [],
    detail: id === 'activation' ? '52/59 skills pass' : id === 'prompts' ? '1,114,316 → 1,114,402 tokens over 148 prompts (+0.01%)' : undefined,
}));
const learning: LearningView = {
    hub: { kind: 'github', label: 'github.com/contoso/integration-skills (main)', configured: true, connected: true, needsSignIn: false },
    managed: true,
    skills: { version: '3.0.2', syncedAt: now - 7 * 60_000, warnings: [], skillCount: 59, entryCount: 423 },
    sync: { running: false, lastAt: now - 7 * 60_000, intervalMinutes: 30 },
    sharing: { enabled: true, pendingEvents: 5, outbox: 0, uploaded: 14, lastUploadAt: now - 26 * 60_000 },
    judgeOnSave: true,
    judging: false,
    judges: [
        { judge: 'product', verdict: 'pass', criteria: [{ id: 'TRIGGER', pass: true, evidence: '/definition/triggers/TR_Invoice_Daily (4 step 1)' }, { id: '2', pass: true, evidence: '/definition/actions/Lookup_New_Invoices/typeProperties/source reads only the rows changed after the watermark of the last good run; with no new row the pipeline still ends well and leaves the watermark as it is (4 step 2)' }, { id: '3b', pass: true, evidence: '/definition/actions/Post_Invoice_To_Partner_Api (4 step 3)' }, { id: 'E1', pass: true, evidence: '/definition/actions/Log_Failure (7)' }], schemaErrors: [], at: now },
        { judge: 'llm', verdict: 'fail', criteria: [{ id: 'ERR', pass: true, evidence: '/definition/actions/Log_Failure runAfter FAILED, SKIPPED, then Fail (REL-01)' }, { id: 'IDEM', pass: false, evidence: 'no idempotency key on the partner POST: the watermark is saved only after the call, so a rerun after a failure in between sends the same invoices to the partner twice and creates a second invoice there (REL-03)' }, { id: 'SEC', pass: true, evidence: 'subscription key from Key Vault, secure input on (SEC-01)' }, { id: 'OBS', pass: true, evidence: 'audit row at start, end and failure (OBS-01)' }, { id: 'PERF', pass: true, evidence: 'copy uses 4 parallel copies (PERF-01)' }, { id: 'NAME', pass: true, evidence: 'names follow standards-project' }, { id: 'MAINT', pass: true, evidence: 'global parameters in all 5 environment files' }], schemaErrors: [], at: now },
    ],
    agent: {
        runner: 'any-client', autoRun: true, running: false, canRun: true,
        lastRun: {
            runId: 'run-1', startedAt: new Date(now - 3 * 3600_000).toISOString(), endedAt: new Date(now - 3 * 3600_000 + 41_000).toISOString(), runner: 'inst-8d2f…', model: 'copilot/claude-opus-5-5', skillsVersion: '3.0.1',
            batchesAnalyzed: 63, newBatches: 7, release: '3.0.2', usage: { calls: 3, promptChars: 71_800, inputTokens: 17_950, outputTokens: 1_460 },
            clusters: [
                { key: 'catalog-drift:action.webActivity:policy.retry', kind: 'catalog-drift', title: 'Users set "policy.retry" on action.webActivity', support: 11, distinctUsers: 6, rate: 0.73, eligible: false, reason: 'already applied (SP-20261127-learned-web-retry)' },
                { key: 'catalog-gap:SynapseSparkJob', kind: 'catalog-gap', title: 'Uncatalogued Spark job definition activity accepted by users', support: 5, distinctUsers: 3, rate: 1, eligible: true },
                { key: 'judge-finding:llm:IDEM', kind: 'judge-finding', title: 'The llm judge keeps failing IDEM', support: 4, distinctUsers: 3, rate: 0.31, eligible: true },
                { key: 'catalog-rejected:action.executePipeline', kind: 'catalog-rejected', title: 'Users reject action.executePipeline (and take action.webActivity)', support: 2, distinctUsers: 1, rate: 0.67, eligible: false, reason: 'support 2 < 3' },
            ],
            proposals: [{ proposal: 'SP-20261128-learned-spark-job-a1f3', title: 'Catalog: Spark job definition activity (documentedUnverified)', status: 'applied' }, { proposal: 'SP-20261128-learned-idempotency-77c0', title: 'Error handling: idempotency note for pipelines that post to an API', status: 'pending-owner' }],
        },
    },
    policy: { approval: 'auto', minSupport: 3, minDistinctUsers: 2, maxAutoRisk: 'medium', protectedSkills: ['governance-*', 'quality-gates', 'adf-validate'], runEveryBatches: 3, rollbackOnRegression: true, allowedOperations: [] },
    proposals: [
        { proposal: 'SP-20261128-learned-spark-job-a1f3', title: 'Catalog: Spark job definition activity (documentedUnverified)', status: 'applied', createdAt: new Date(now - 3 * 3600_000).toISOString(), kind: 'catalog-gap', signal: 'Uncatalogued Spark job definition activity accepted by users', support: 5, distinctUsers: 3, risk: 'medium', release: '3.0.2', operations: ['catalog.addEntry activities.json', 'evals.addActivation adf-activities-external'], gate: { passed: true, checks: gateChecks() } },
        { proposal: 'SP-20261128-learned-idempotency-77c0', title: 'Error handling: idempotency note for pipelines that post to an API', status: 'pending-owner', statusReason: 'risk high is above the automatic limit medium', createdAt: new Date(now - 3 * 3600_000).toISOString(), kind: 'judge-finding', signal: 'The llm judge keeps failing IDEM', support: 4, distinctUsers: 3, risk: 'high', operations: ['rules.addRule adf-error-handling'], gate: { passed: true, checks: gateChecks() } },
        { proposal: 'SP-20261127-learned-web-retry-0b9e', title: 'Web activity: Profile A retry (3 times, every 60 seconds)', status: 'applied', createdAt: new Date(now - 26 * 3600_000).toISOString(), kind: 'catalog-drift', signal: 'Users set "policy.retry" on action.webActivity', support: 9, distinctUsers: 5, risk: 'medium', release: '3.0.1', operations: ['catalog.setField action.webActivity shape.policy.retry', 'evals.addActivation adf-activities-external'], gate: { passed: true, checks: gateChecks() } },
        { proposal: 'SP-20261127-learned-web-retry-5d21', title: 'Web activity: 9 retries', status: 'rejected-by-gate', statusReason: 'replay: after the change action.webActivity policy.retry differs from what users converged on', createdAt: new Date(now - 27 * 3600_000).toISOString(), kind: 'catalog-drift', signal: 'Users set "policy.retry" on action.webActivity', support: 6, distinctUsers: 4, risk: 'medium', operations: ['catalog.setField action.webActivity shape.policy.retry'], gate: { passed: false, checks: [...gateChecks('replay'), { id: 'newer', title: 'An eval of a newer hub', passed: true, regressions: [] }] } },
    ],
    releases: [
        { version: '3.0.2', date: '2026-11-28', lines: ['Catalog: Spark job definition activity (documentedUnverified) — 5 observations from 3 users (SP-20261128-learned-spark-job-a1f3).'] },
        { version: '3.0.1', date: '2026-11-27', lines: ['Web activity: Profile A retry (3 times, every 60 seconds) — 9 observations from 5 users (SP-20261127-learned-web-retry-0b9e).'] },
    ],
    installId: 'inst-8d2f04c1',
};
const use = (skill: string, file: string, purpose: string, item?: string) => ({ skill, file, purpose, item, at: now });
const recUses = [
    use('standards-project', 'standards-project/assets/rules.json', 'skill rules → prompt', '20 rules + 2 decision tables'),
    use('governance-grounding', 'governance-grounding/assets/rules.json', 'skill rules → prompt', '12 rules'),
    use('adf-catalog', 'adf-catalog/assets/catalog/activities.json', 'catalog shape → prompt', 'action.storedProcedure'),
    use('adf-catalog', 'adf-catalog/assets/catalog/activities.json', 'catalog shape → prompt', 'action.fail'),
    use('adf-catalog', 'adf-catalog/assets/catalog/patterns.json', 'catalog shape → prompt', 'pattern.incremental.watermark'),
    use('adf-catalog', 'adf-catalog/assets/catalog/expressions.json', 'catalog index → prompt', 'index of 27 trigger/activity entries'),
    use('adf-error-handling', 'adf-error-handling/assets/rules.json', 'skill rules → prompt', '13 rules + 2 decision tables'),
    use('adf-activities-data', 'adf-activities-data/assets/rules.json', 'skill rules → prompt', '11 rules'),
    use('adf-catalog', 'adf-catalog/assets/catalog/activities.json', 'ground recommendation (tier)', 'action.storedProcedure'),
];
const skillUsage: SkillUsageView = {
    activities: [
        { id: 'a9', kind: 'recommend', label: 'Recommend 4: Save the watermark', status: 'done', startedAt: now - 20000, endedAt: now - 4000, detail: 'Save_Watermark / Log_Partner_Rejection', uses: recUses },
        { id: 'checks', kind: 'checks', label: 'Built-in checks (live)', status: 'done', startedAt: now - 60000, uses: [use('governance-grounding', 'governance-grounding/assets/verified-registry.json', 'evidence registry (checks)')] },
        { id: 'a7', kind: 'tool', label: '#adfCatalog incremental watermark', status: 'done', startedAt: now - 90000, uses: [use('adf-catalog', 'adf-catalog/assets/index.json', 'catalog search', 'search: incremental watermark')] },
        { id: 'a5', kind: 'recommend', label: 'Recommend 3b: POST the invoice', status: 'done', startedAt: now - 180000, uses: recUses.slice(0, 4) },
        { id: 'a2', kind: 'analyze', label: 'LLD analysis', status: 'done', startedAt: now - 400000, detail: '1 pipeline(s), 3 open question(s)', uses: [use('orchestration-lld-build', 'orchestration-lld-build/assets/rules.json', 'decision table → prompt', 'LBO-DT-sections'), use('adf-triggers', 'adf-triggers/assets/rules.json', 'decision table → prompt', 'TRG-DT-choose'), ...recUses.slice(0, 2)] },
    ],
    skills: [
        { skill: 'adf-catalog', count: 14, lastAt: now - 4000, files: [
            { file: 'adf-catalog/assets/catalog/activities.json', count: 6, lastAt: now - 4000, items: [{ item: 'action.storedProcedure', count: 3 }, { item: 'action.fail', count: 2 }] },
            { file: 'adf-catalog/assets/catalog/triggers.json', count: 3, lastAt: now - 300000, items: [{ item: 'trigger.schedule', count: 3 }] },
            { file: 'adf-catalog/assets/catalog/expressions.json', count: 4, lastAt: now - 4000, items: [{ item: 'expr.pattern.dateRange', count: 2 }, { item: 'expr.pattern.nullSafe', count: 1 }] },
            { file: 'adf-catalog/assets/index.json', count: 1, lastAt: now - 90000, items: [{ item: 'search: incremental watermark', count: 1 }] },
        ] },
        { skill: 'standards-project', count: 5, lastAt: now - 4000, files: [{ file: 'standards-project/assets/rules.json', count: 5, lastAt: now - 4000, items: [{ item: '20 rules + 2 decision tables', count: 5 }] }] },
        { skill: 'governance-grounding', count: 9, lastAt: now - 4000, files: [{ file: 'governance-grounding/assets/rules.json', count: 5, lastAt: now - 4000, items: [] }, { file: 'governance-grounding/assets/verified-registry.json', count: 4, lastAt: now - 60000, items: [] }] },
        { skill: 'adf-error-handling', count: 2, lastAt: now - 4000, files: [{ file: 'adf-error-handling/assets/rules.json', count: 2, lastAt: now - 4000, items: [] }] },
        { skill: 'orchestration-lld-build', count: 1, lastAt: now - 400000, files: [{ file: 'orchestration-lld-build/assets/rules.json', count: 1, lastAt: now - 400000, items: [{ item: 'LBO-DT-sections', count: 1 }] }] },
    ],
    totalReads: 31,
    seen: { skills: ['governance-grounding', 'adf-activities-data', 'adf-catalog', 'adf-error-handling', 'adf-triggers', 'standards-project'], entries: 6, readSkills: 6, readEntries: 9 },
};

// Token tracker: a Claude build with the stable prefix served from the prompt cache.
function sec(id: string, title: string, tokens: number, stable: boolean): TokenSectionView { return { id, title, chars: tokens * 3, tokens, stable }; }
const recSections = (lld: number, wf: number): TokenSectionView[] => [
    sec('core', 'Core rules', 410, true), sec('governance', 'Governance rules', 2180, true), sec('routedSkills', 'Skills routed from the LLD', 3330, true),
    sec('guidelines', 'Project guidelines', 1400, true), sec('guidelineMap', 'Guideline map', 260, true),
    sec('catalogIndex', 'Catalog index', 1240, true), sec('profile', 'Profile', 60, true), sec('task', 'Task', 780, true), sec('output', 'Output contract', 420, true),
    sec('documents', 'Documents (whole)', lld, true), sec('stepSkills', 'Step skills', 600, false), sec('catalogShapes', 'Catalog shapes (codeView)', 1650, false),
    sec('outline', 'Outline', 520, false), sec('questions', 'Questions and answers', 140, false), sec('decisions', 'Decisions log', 210, false),
    sec('containers', 'Containers', 90, false), sec('workflowJson', 'Pipeline JSON', wf, false), sec('instruction', 'Instruction', 60, false),
];
function recCall(id: string, label: string, ago: number, wf: number, read: boolean, cost: number, extra: Partial<TokenCallView> = {}): TokenCallView {
    const sections = recSections(2600, wf);
    const input = sections.reduce((n, x) => n + x.tokens, 0);
    const stable = sections.filter(x => x.stable).reduce((n, x) => n + x.tokens, 0);
    return {
        id, kind: 'recommend', label, provider: 'claude', model: 'claude-opus-5-5', status: 'done', startedAt: now - ago, endedAt: now - ago + 14000,
        promptChars: input * 3, stableChars: stable * 3, inputTokens: input, outputTokens: 1450, cacheReadTokens: read ? stable : undefined, cacheWriteTokens: read ? undefined : stable,
        source: 'provider', lldMode: 'full', sections, costUsd: cost, priceBasis: 'api', ...extra,
    };
}
const tokenCalls: TokenCallView[] = [
    recCall('t6', 'Recommend 4: Save the watermark', 20000, 1900, true, 0.0518),
    recCall('t5', 'Recommend 3b: POST the invoice', 180000, 1500, true, 0.0503),
    { ...recCall('t4', 'Recommend the trigger', 300000, 300, false, 0), fromCache: true, cacheWriteTokens: undefined, costUsd: 0, outputTokens: 1200 },
    recCall('t3', 'Recommend the trigger', 360000, 300, false, 0.1229),
    {
        id: 't2', kind: 'analyze', label: 'LLD analysis', provider: 'claude', model: 'claude-opus-5-5', status: 'done', startedAt: now - 400000, endedAt: now - 370000,
        promptChars: 46200, stableChars: 0, inputTokens: 15400, outputTokens: 3200, source: 'provider', sections: [
            sec('core', 'Core rules', 410, false), sec('governance', 'Governance rules', 2180, false), sec('intake', 'LLD intake rules', 1400, false), sec('decisionTables', 'Decision tables', 900, false),
            sec('catalogIndex', 'Catalog index', 2100, false), sec('task', 'Task', 520, false), sec('documents', 'Documents (whole)', 7600, false), sec('output', 'Output contract', 290, false),
        ], costUsd: 0.1256, priceBasis: 'api',
    },
];
const tokenUsage: TokenUsageView = {
    session: { id: 's1', startedAt: Date.now() - 42 * 60_000 },
    history: {
        since: Date.now() - 6 * 86_400_000,
        allTime: { requests: 23, localHits: 4, inputTokens: 412_000, outputTokens: 38_600, cacheReadTokens: 160_000, cacheWriteTokens: 52_000, savedTokens: 61_000, estimated: false, costUsd: 2.4185, savedUsd: 0.31, unpricedCalls: 0 },
        sessions: [
            { id: 'cur', sessionId: 's1', title: 'PL_Finance_Send_Invoice', project: 'DataFactory', workspace: 'integration-ais', startedAt: Date.now() - 42 * 60_000, current: true, totals: { requests: 4, localHits: 1, inputTokens: 63_400, outputTokens: 7_550, cacheReadTokens: 22_040, cacheWriteTokens: 11_020, savedTokens: 14_420, estimated: false, costUsd: 0.3506, savedUsd: 0.0868, unpricedCalls: 0 }, engines: ['claude/claude-opus-5-5'], calls: 5, skillsSeen: 6, entriesSeen: 6, steps: 2 },
            { id: 'old1', sessionId: 's0', snapshot: true, title: 'PL_Sales_Load_Customer', project: 'DataFactory', workspace: 'integration-ais', startedAt: Date.now() - 2 * 86_400_000, endedAt: Date.now() - 2 * 86_400_000 + 95 * 60_000, endedBy: 'new-session', totals: { requests: 19, localHits: 3, inputTokens: 348_600, outputTokens: 31_050, cacheReadTokens: 137_960, cacheWriteTokens: 40_980, savedTokens: 46_580, estimated: false, costUsd: 2.0679, savedUsd: 0.2232, unpricedCalls: 0 }, engines: ['claude/claude-opus-5-5', 'copilot/gpt-5'], calls: 22, skillsSeen: 11, entriesSeen: 19, steps: 9 },
        ],
    },
    calls: tokenCalls,
    totals: { requests: 4, localHits: 1, inputTokens: 15400 + 3 * 16000, outputTokens: 3200 + 3 * 1450, cacheReadTokens: 2 * 11020, cacheWriteTokens: 11020, savedTokens: 14420, estimated: false, costUsd: 0.3506, savedUsd: 0.0868, unpricedCalls: 0 },
    byKind: [
        { kind: 'recommend', requests: 3, localHits: 1, inputTokens: 48000, outputTokens: 4350, costUsd: 0.225 },
        { kind: 'analyze', requests: 1, localHits: 0, inputTokens: 15400, outputTokens: 3200, costUsd: 0.1256 },
    ],
    forecast: {
        provider: 'claude', model: 'claude-opus-5-5', contextWindow: 1_000_000, remainingSteps: 4, assumesPrefixCache: true,
        next: { tokens: 16100, outputTokens: 1450, costUsd: 0.0523, cachedShare: 0.68 },
        remaining: { tokens: 64400, outputTokens: 5800, costUsd: 0.2092 },
        total: { tokens: 15400 + 3200 + 3 * 17450 + 4 * 17550, costUsd: 0.5598 },
        price: { input: 4, output: 20, cacheRead: 0.2, basis: 'api', key: 'claude-opus-5-5', asOf: '2026-11' },
    },
};

const ds = (referenceName: string) => ({ referenceName, type: 'DatasetReference' });
const sqlService = { referenceName: 'LS_AzureSql_Finance', type: 'LinkedServiceReference' };
const policy = { timeout: '0.01:00:00', retry: 2, retryIntervalInSeconds: 60 };

const definition = {
    parameters: { WindowEnd: { type: 'String' } },
    variables: { PartnerStatus: { type: 'String', defaultValue: '' } },
    triggers: { TR_Invoice_Daily: { type: 'ScheduleTrigger', typeProperties: { recurrence: { frequency: 'Day', interval: 1, startTime: '2026-12-01T04:00:00Z', timeZone: 'UTC' } } } },
    actions: {
        Get_Watermark: { type: 'Lookup', policy, typeProperties: { source: { type: 'AzureSqlSource', sqlReaderQuery: "SELECT LastValue FROM etl.Watermark WHERE Entity = 'Invoice'" }, dataset: ds('DS_Sql_Watermark'), firstRowOnly: true }, runAfter: {} },
        Lookup_New_Invoices: { type: 'Lookup', policy, typeProperties: { source: { type: 'AzureSqlSource', sqlReaderQuery: "SELECT COUNT(*) AS Rows FROM fin.Invoice WHERE ModifiedAt > '@{activity('Get_Watermark').output.firstRow.LastValue}'" }, dataset: ds('DS_Sql_Invoice'), firstRowOnly: true }, runAfter: { Get_Watermark: ['SUCCEEDED'] } },
        Copy_Invoices_To_Lake: { type: 'Copy', policy, typeProperties: { source: { type: 'AzureSqlSource' }, sink: { type: 'JsonSink' }, parallelCopies: 4 }, inputs: [ds('DS_Sql_Invoice')], outputs: [ds('DS_Lake_Invoice_Json')], runAfter: { Lookup_New_Invoices: ['SUCCEEDED'] } },
        Post_Invoice_To_Partner_Api: { type: 'WebActivity', policy: { ...policy, secureInput: true }, typeProperties: { method: 'POST', url: '@{pipeline().globalParameters.PartnerApiBaseUrl}/<TODO:partner path>', headers: { 'Content-Type': 'application/json' }, body: "@{json(concat('{\"path\":\"', activity('Copy_Invoices_To_Lake').output.dataWritten, '\"}'))}" }, runAfter: { Copy_Invoices_To_Lake: ['SUCCEEDED'] } },
        Log_Failure: { type: 'SqlServerStoredProcedure', policy, linkedServiceName: sqlService, typeProperties: { storedProcedureName: 'etl.usp_LogFailure', storedProcedureParameters: { RunId: { value: '@pipeline().RunId', type: 'String' } } }, runAfter: { Post_Invoice_To_Partner_Api: ['FAILED', 'SKIPPED'] } },
        Fail_Run: { type: 'Fail', typeProperties: { message: "@concat('Invoice load failed: ', pipeline().RunId)", errorCode: 'INVOICE_LOAD' }, runAfter: { Log_Failure: ['SUCCEEDED'] } },
    },
};

const complete: Recommendation = {
    id: 'r9-0', kind: 'action', mode: 'add', name: 'Save_Watermark', container: '$root', containerLabel: 'Pipeline (top level)',
    catalogId: 'action.storedProcedure', catalogTitle: 'Stored procedure', tier: 'verifiedInRepo', grounded: true,
    title: 'Save the new watermark after the partner call',
    rationale: 'LLD 4 step 4: the watermark moves only once the partner API accepted the invoices. pattern.incremental.watermark orders it load → post → save, so a failed run is repeated from the old value. The procedure name comes from the LLD; the linked service is the one Get_Watermark uses.',
    lldRef: '4 step 4', stepRef: '4',
    definition: { type: 'SqlServerStoredProcedure', policy, linkedServiceName: sqlService, typeProperties: { storedProcedureName: 'etl.usp_SaveWatermark', storedProcedureParameters: { Entity: { value: 'Invoice', type: 'String' }, LastValue: { value: '@pipeline().parameters.WindowEnd', type: 'String' } } } },
    placement: { mode: 'after', with: ['Post_Invoice_To_Partner_Api'] }, previewWiring: { Save_Watermark: { Post_Invoice_To_Partner_Api: ['SUCCEEDED'] } },
    appSettings: ['PartnerApiBaseUrl'], connections: ['LS_AzureSql_Finance'], todos: [], assumptions: [], skillRules: ['R4', 'INC-02', 'GEN-06'], confidence: 'high', warnings: [],
};
const rejection: Recommendation = {
    ...complete, id: 'r9-1', name: 'Log_Partner_Rejection', title: 'Log the rejection instead when the partner refuses (4xx)',
    rationale: 'If the LLD error matrix treats a 4xx from the partner as final, log the refused invoices and keep the old watermark instead of saving it (pattern.incremental.watermark).', confidence: 'medium', tier: 'verifiedInRepo',
    definition: { type: 'SqlServerStoredProcedure', policy, linkedServiceName: sqlService, typeProperties: { storedProcedureName: 'etl.usp_LogRejection', storedProcedureParameters: { Reason: { value: '<TODO:reason text from the LLD error matrix>', type: 'String' } } } },
    previewWiring: { Log_Partner_Rejection: { Post_Invoice_To_Partner_Api: ['SUCCEEDED'] } },
    todos: ['<TODO:reason text from the LLD error matrix>'], warnings: ['Open question Q2 (error matrix) is unanswered — the reason text is a TODO'],
};

function base(): SessionView {
    return {
        sessionId: 's-mock', phase: 'build', skills,
        ai: {
            provider: 'claude', model: 'claude-opus-5-5', modelLabel: 'Claude Opus 5.5', ready: true, models,
            providers: [
                { id: 'copilot', label: 'GitHub Copilot', needsKey: false, configured: true },
                { id: 'claude', label: 'Anthropic Claude', needsKey: true, configured: true },
                { id: 'claude-cli', label: 'Claude (signed in on this computer)', needsKey: false, configured: false },
                { id: 'watsonx', label: 'IBM watsonx', needsKey: true, configured: false },
                { id: 'bob', label: 'IBM Bob', needsKey: true, configured: false },
                { id: 'gemini', label: 'Google Gemini', needsKey: true, configured: false },
            ],
            modelByProvider: { claude: 'claude-opus-5-5' },
            watsonx: { projectId: '', region: 'us-south', regions: ['us-south', 'eu-de', 'eu-gb', 'jp-tok', 'au-syd', 'ca-tor'] },
            bob: { teamId: '' },
            claudeCli: { state: 'unknown' },
        },
        skillUsage,
        skillGrades: [
            { skill: 'adf-triggers', title: 'Azure Data Factory triggers', grade: 'A', score: 94, quality: 96, effectiveness: 92, evidence: 7, outcomes: { accepted: 6, edited: 1 }, notes: [] },
            { skill: 'standards-project', title: 'Project standards', grade: 'A', score: 91, quality: 93, effectiveness: 89, evidence: 11, outcomes: { accepted: 9, refined: 1, judgePass: 1 }, notes: ['no nfr eval'] },
            { skill: 'adf-catalog', title: 'Azure Data Factory catalog', grade: 'B', score: 86, quality: 88, effectiveness: 84, evidence: 14, outcomes: { accepted: 11, edited: 2, skipped: 1 }, notes: ['25 of 417 catalog entries unverified'] },
            { skill: 'adf-error-handling', title: 'Error handling', grade: 'C', score: 74, quality: 86, effectiveness: 63, evidence: 6, outcomes: { accepted: 2, refined: 2, judgeFail: 2 }, notes: [] },
            { skill: 'design-migration', title: 'Migration design', grade: 'D', score: 64, quality: 64, evidence: 0, outcomes: {}, notes: ['status proposed, not approved', 'no product / nfr / rubric / fixtures eval', 'no decision tables'] },
        ],
        tokenUsage,
        guidelines: {
            enabled: true, refreshing: false, restricted: false, credentialHosts: ['contoso.atlassian.net'], totalChars: 18420,
            sources: [
                { id: 'g1', url: 'https://contoso.atlassian.net/wiki/spaces/INT/pages/123456/Integration+standards', title: 'Integration standards', kind: 'confluence', priority: 'must', host: 'contoso.atlassian.net', status: 'ok', chars: 12800, sections: 14, redactions: 2, fetchedAt: now - 3_600_000, hasCredential: true },
                { id: 'g2', url: 'https://github.com/contoso/integration-platform/wiki/Naming-conventions', title: 'Naming conventions', kind: 'githubWiki', priority: 'high', host: 'raw.githubusercontent.com', status: 'ok', chars: 5620, sections: 6, redactions: 0, fetchedAt: now - 3_600_000, hasCredential: false },
                { id: 'g3', url: 'https://dev.azure.com/contoso/Integration/_wiki/wikis/Integration.wiki/42/Error-policy', title: 'Error policy', kind: 'adoWiki', priority: 'normal', host: 'dev.azure.com', status: 'error', error: 'Access denied (401) — add credentials for dev.azure.com in Settings ▸ Project guidelines', hasCredential: false },
            ],
        },
        prefs: { theme: (new URLSearchParams(location.search).get('theme') as ThemeId) || 'auto', accent: new URLSearchParams(location.search).get('accent') || 'azure', language: (new URLSearchParams(location.search).get('lang') as LanguageCode) || 'en' },
        buildControls: { slimPrompt: true, repairFindings: true, stepTemplates: true, prepareAhead: true, ruleSteps: true, chooseEntryByRule: true, factReferences: false, strictValues: false, autoFix: true, autoReview: false },
        vscodeLanguage: 'en',
        extensionVersion: '0.2.0',
        settings: { profile: 'auto', projectName: 'DataFactory', workflowName: 'PL_Finance_Send_Invoice', useSkeleton: true, autoAdvance: true, modelId: 'claude-opus-5-5' },
        documents: [
            { id: 'd1', name: 'LLD-I004512-Invoice-to-Partner-v1.3.docx', role: 'lld', chars: 48210, redactions: { PERSON: 4, EMAIL: 2 }, redactedTotal: 6, preview: '# 1 Document control\nAuthor: [PII:PERSON-01]\n…\n# 4 Data flow\n1. Every day at 04:00 UTC read the invoices changed since the last run…', sha256: 'ab12' },
            { id: 'd2', name: 'Invoice-mapping-sheet.csv', role: 'supporting', chars: 6120, redactions: {}, redactedTotal: 0, preview: 'Source,Target,Rule\ninvoiceNumber,documentId,copy', sha256: 'cd34' },
        ],
        analysis: {
            summary: 'Loads the invoices that changed since the last run from Azure SQL to the data lake and sends them to the partner billing API; the watermark moves only after the partner accepted them, and failures are written to the audit table.',
            profile: 'A', profileReason: 'Batch load on a schedule with an audit table (LLD 3, 7).',
            workflows: [{
                name: 'PL_Finance_Send_Invoice', title: 'Changed invoices to the partner API', lldRef: '3', summary: 'One run a day for all changed invoices.',
                profile: 'A', profileReason: 'Batch load on a schedule with an audit table (LLD 3, 7).', skeletonId: 'standard.skeleton.profileA.batch',
                trigger: { title: 'Schedule, every day at 04:00 UTC', lldRef: '4 step 1', candidates: ['trigger.schedule'], status: 'done' },
                steps: [
                    { id: '2', title: 'Look up the invoices changed since the watermark', lldRef: '4 step 2', container: '$root', candidates: ['action.lookup'], status: 'done' },
                    { id: '3', title: 'Copy the invoices to the data lake', lldRef: '4 step 3', container: '$root', candidates: ['action.copy'], status: 'done' },
                    { id: '3b', title: 'POST the invoices to the partner API', lldRef: '4 step 3', container: '$root', candidates: ['action.webActivity'], status: 'done',
                        template: { why: 'Delivers the invoices; the watermark is saved only after this succeeds.', inputs: [{ name: 'invoice files', kind: 'step', ref: '3' }, { name: 'access token', kind: 'missing', ref: 'Get_Partner_Token' }], outputs: ['status code'], onError: 'Retry twice, then write the audit row and fail the run.', sources: ['4 step 3', '5', '7'] } },
                    { id: '4', title: 'Save the watermark', lldRef: '4 step 4', container: '$root', candidates: ['action.storedProcedure'], status: 'pending' },
                    { id: 'E1', title: 'Write the failure to the audit table', lldRef: '7 error matrix', container: '$root', candidates: ['action.storedProcedure'], status: 'pending' },
                    { id: 'E2', title: 'End the run as Failed', lldRef: '7', container: '$root', candidates: ['action.fail'], status: 'pending' },
                ],
            }],
            components: [{ name: 'Partner Billing API', role: 'Receives the invoices', usedBy: ['PL_Finance_Send_Invoice'], how: 'POST from a Web activity', known: false, questionId: 'C1' }],
            openQuestions: [
                { id: 'C1', severity: 'BLOCKER', kind: 'component', component: 'Partner Billing API', question: 'How do the pipelines call it, and what does it answer?' },
                { id: 'Q1', severity: 'MAJOR', question: 'Partner API resource path for invoice creation?', lldRef: '5', proposedDefault: '/invoices' },
                { id: 'Q2', severity: 'MAJOR', question: 'Which partner HTTP status codes are final (no retry)?', lldRef: '7', proposedDefault: '400 to 499 are final: the partner refused the invoices, so the refusal is logged at once with reason PartnerRejected. 5xx, a timeout or no status code count as unavailable: 2 retries every 60 seconds, then the run fails with reason PartnerUnavailable.' },
                { id: 'Q3', severity: 'MINOR', question: 'Parallel copies for the invoice load?', proposedDefault: '4 (catalog default)', answer: '4' },
            ],
            appSettings: ['PartnerApiBaseUrl', 'LakeContainer'], connections: ['connection.azureSqlDatabase', 'connection.adlsGen2'], modelId: 'claude-sonnet-4.5', at: Date.now(),
        },
        activeWorkflowIndex: 0,
        workflowJson: { definition: definition as never, kind: 'Pipeline' },
        triggerName: 'TR_Invoice_Daily',
        containers: [
            { id: '$root', label: 'Pipeline (top level)', depth: 0, actions: ['Get_Watermark', 'Lookup_New_Invoices', 'Copy_Invoices_To_Lake', 'Post_Invoice_To_Partner_Api', 'Log_Failure', 'Fail_Run'] },
        ],
        cursor: '$root',
        steps: [
            { seq: 1, name: 'TR_Invoice_Daily', kind: 'trigger', mode: 'add', type: 'ScheduleTrigger', containerId: '', catalogId: 'trigger.schedule', tier: 'verifiedInRepo', lldRef: '4 step 1', stepRef: 'TRIGGER', title: 'Daily schedule', rationale: 'LLD 4 step 1; TRG-02 time zone.', todos: [], assumptions: [], source: 'builder', edited: false, at: Date.now() - 300000 },
            { seq: 2, name: 'Lookup_New_Invoices', kind: 'action', mode: 'add', type: 'Lookup', containerId: '$root', catalogId: 'action.lookup', tier: 'verifiedInRepo', lldRef: '4 step 2', stepRef: '2', title: 'Look up', rationale: 'LLD 4 step 2.', todos: [], assumptions: [], source: 'builder', edited: false, at: Date.now() - 240000 },
            { seq: 3, name: 'Copy_Invoices_To_Lake', kind: 'action', mode: 'add', type: 'Copy', containerId: '$root', catalogId: 'action.copy', tier: 'verifiedInRepo', lldRef: '4 step 3', stepRef: '3', title: 'Copy', rationale: 'LLD 4 step 3.', todos: [], assumptions: [], source: 'builder', edited: false, at: Date.now() - 180000 },
            { seq: 4, name: 'Post_Invoice_To_Partner_Api', kind: 'action', mode: 'add', type: 'WebActivity', containerId: '$root', catalogId: 'action.webActivity', tier: 'verifiedInRepo', lldRef: '4 step 3', stepRef: '3b', title: 'POST', rationale: 'LLD 4 step 3; R6 retry.', todos: ['<TODO:partner path>'], assumptions: [], source: 'builder', edited: true, at: Date.now() - 60000 },
        ],
        decisions: [
            { at: Date.now() - 400000, action: 'accepted', subject: 'Skeleton standard.skeleton.profileA.batch', detail: 'Pipeline started from the catalog skeleton' },
            { at: Date.now() - 300000, action: 'accepted', subject: 'Trigger TR_Invoice_Daily', detail: 'primary; catalog trigger.schedule' },
            { at: Date.now() - 200000, action: 'answered', subject: 'Q3', detail: '4' },
            { at: Date.now() - 60000, action: 'accepted', subject: 'Action Post_Invoice_To_Partner_Api', detail: 'primary; catalog action.webActivity; edited before accepting' },
        ],
        pending: { requestId: 'r9', recommendations: [complete, rejection], done: false, source: 'builder', at: Date.now() },
        issues: [
            { severity: 'warning', message: 'Get_Watermark has no failure path of its own: a failure there reaches Log_Failure only through the skipped steps after it', target: 'Get_Watermark', rule: 'ERR-06' },
            { severity: 'info', message: '1 <TODO:…> placeholder(s) to resolve before deployment', rule: 'GEN-05' },
        ],
        saveAsNewVersion: false,
        now: Date.now(),
        canUndo: true,
        canRedo: false,
        canResumeBuild: true,
        lastAdded: 'Post_Invoice_To_Partner_Api',
        learning,
        judgesStale: false,
        projectWorkflows: [
            { name: 'PL_Partner_Get_Token', current: false, path: 'DataFactory/pipeline/PL_Partner_Get_Token', version: 1, unsaved: false, verdict: 'pass' },
            { name: 'PL_Finance_Send_Invoice', current: true, path: 'DataFactory/pipeline/PL_Finance_Send_Invoice', version: 2, unsaved: true, verdict: 'needs-human' },
            { name: 'PL_Finance_Check_Status', current: false, path: 'DataFactory/pipeline/PL_Finance_Check_Status', version: 3, unsaved: false },
        ],
    };
}

/** #designer: every ADF card — If Condition, Switch, ForEach, Until, Web, Fail — with success, failure and completion links. */
function designerScreen(s: SessionView): SessionView {
    const web = (url: string, runAfter: Record<string, string[]> = {}, method = 'POST') => ({ type: 'WebActivity', policy: { retry: 2 }, typeProperties: { method, url, headers: { 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '@item()' } : {}) }, runAfter });
    const designer = {
        parameters: { order: { type: 'String' } },
        variables: { Status: { type: 'String' }, Unknown: { type: 'Array' }, Channel: { type: 'String' } },
        triggers: { TR_Order_Hourly: { type: 'ScheduleTrigger', typeProperties: { recurrence: { frequency: 'Hour', interval: 1, startTime: '2026-12-01T00:00:00Z', timeZone: 'UTC' } } } },
        actions: {
            Initialize_status: { type: 'SetVariable', typeProperties: { variableName: 'Status', value: 'received' }, runAfter: {} },
            Lookup_Order: { type: 'Lookup', typeProperties: { source: { type: 'AzureSqlSource', sqlReaderQuery: 'SELECT * FROM sales.[Order]' }, dataset: ds('DS_Sql_Order'), firstRowOnly: false }, runAfter: { Initialize_status: ['SUCCEEDED'] } },
            Check_Order_Type: {
                type: 'IfCondition', typeProperties: { expression: "@equals(activity('Lookup_Order').output.value[0].channel, 'B2B')" }, runAfter: { Lookup_Order: ['SUCCEEDED'] },
                actions: {
                    Copy_B2B_Order: { type: 'Copy', description: 'Copies the order lines as they are.', typeProperties: { source: { type: 'AzureSqlSource' }, sink: { type: 'ParquetSink' } }, inputs: [ds('DS_Sql_Order')], outputs: [ds('DS_Lake_Order')], runAfter: {} },
                    Post_To_ERP: web('@{pipeline().globalParameters.ErpBaseUrl}/orders', { Copy_B2B_Order: ['SUCCEEDED'] }),
                },
                else: { actions: { Set_Retail_Order: { type: 'SetVariable', typeProperties: { variableName: 'Channel', value: 'retail' }, runAfter: {} } } },
            },
            For_each_line: {
                type: 'ForEach', typeProperties: { items: "@activity('Lookup_Order').output.value", isSequential: false, batchCount: 10 }, runAfter: { Check_Order_Type: ['SUCCEEDED'] },
                actions: {
                    Route_By_Warehouse: {
                        type: 'Switch', typeProperties: { on: '@item().warehouse' }, runAfter: {},
                        cases: {
                            North: { actions: { Send_To_North: web('@{pipeline().globalParameters.NorthUrl}/<TODO:path>') } },
                            South: { actions: { Archive_South: { type: 'Copy', typeProperties: { source: { type: 'AzureSqlSource' }, sink: { type: 'ParquetSink' } }, runAfter: {} } } },
                        },
                        default: { actions: { Log_Unknown_Warehouse: { type: 'AppendVariable', typeProperties: { variableName: 'Unknown', value: '@item()' }, runAfter: {} } } },
                    },
                },
            },
            Until_confirmed: {
                type: 'Until', typeProperties: { expression: "@equals(variables('Status'), 'confirmed')", timeout: '0.01:00:00' }, runAfter: { For_each_line: ['SUCCEEDED'] },
                actions: {
                    Get_Status: { ...web('@{pipeline().globalParameters.ErpBaseUrl}/status', {}, 'GET'), state: 'Inactive', onInactiveMarkAs: 'Succeeded' },
                    Delay: { type: 'Wait', typeProperties: { waitTimeInSeconds: 30 }, runAfter: { Get_Status: ['SUCCEEDED'] } },
                },
            },
            Notify_Done: web('@pipeline().globalParameters.NotifyUrl', { Until_confirmed: ['SUCCEEDED'] }),
            Log_Failure: { type: 'SqlServerStoredProcedure', description: 'Writes the audit row of a failed run.', policy: { secureInput: true }, linkedServiceName: sqlService, typeProperties: { storedProcedureName: 'etl.usp_LogFailure' }, runAfter: { Until_confirmed: ['FAILED', 'SKIPPED'] } },
            Fail_Run: { type: 'Fail', typeProperties: { message: 'Order sync failed', errorCode: '500' }, runAfter: { Log_Failure: ['COMPLETED'] } },
        },
    };
    const c = (id: string, label: string, depth: number, actions: string[], owner?: string, ownerType?: string) => ({ id, label, depth, actions, owner, ownerType });
    return {
        ...s, pending: undefined, triggerName: 'TR_Order_Hourly', cursor: '$root', steps: [], issues: [], lastAdded: undefined,
        settings: { ...s.settings, workflowName: 'PL_Sales_Sync_Order' },
        workflowJson: { ...s.workflowJson, definition: designer as never },
        containers: [
            c('$root', 'Pipeline (top level)', 0, ['Initialize_status', 'Lookup_Order', 'Check_Order_Type', 'For_each_line', 'Until_confirmed', 'Notify_Done', 'Log_Failure', 'Fail_Run']),
            c('Check_Order_Type', 'Check_Order_Type · True', 1, ['Copy_B2B_Order', 'Post_To_ERP'], 'Check_Order_Type', 'IfCondition'),
            c('Check_Order_Type#else', 'Check_Order_Type · False', 1, ['Set_Retail_Order'], 'Check_Order_Type', 'IfCondition'),
            c('For_each_line', 'For_each_line', 1, ['Route_By_Warehouse'], 'For_each_line', 'ForEach'),
            c('Route_By_Warehouse#case:North', 'Route_By_Warehouse · North', 2, ['Send_To_North'], 'Route_By_Warehouse', 'Switch'),
            c('Route_By_Warehouse#case:South', 'Route_By_Warehouse · South', 2, ['Archive_South'], 'Route_By_Warehouse', 'Switch'),
            c('Route_By_Warehouse#default', 'Route_By_Warehouse · Default', 2, ['Log_Unknown_Warehouse'], 'Route_By_Warehouse', 'Switch'),
            c('Until_confirmed', 'Until_confirmed', 1, ['Get_Status', 'Delay'], 'Until_confirmed', 'Until'),
        ],
    };
}

function mockEditNode(s: SessionView, params: Record<string, unknown>): { s: SessionView; name: string } {
    type O = Record<string, unknown>;
    const isO = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v);
    const def = JSON.parse(JSON.stringify(s.workflowJson.definition)) as O;
    const name = String(params.name);
    const target = String(params.newName || name).trim();
    const next = JSON.parse(String(params.definitionText)) as O;
    if (!isO(next) || typeof next.type !== 'string') { throw new Error('The JSON must be an object with a "type"'); }
    let holder: O | undefined = isO(def.triggers) && name in def.triggers ? def.triggers : undefined;
    const walk = (acts: unknown) => {
        if (holder || !isO(acts)) { return; }
        if (name in acts) { holder = acts; return; }
        for (const a of Object.values(acts)) {
            if (!isO(a)) { continue; }
            walk(a.actions);
            if (isO(a.else)) { walk(a.else.actions); }
            if (isO(a.cases)) { for (const c of Object.values(a.cases)) { if (isO(c)) { walk(c.actions); } } }
            if (isO(a.default)) { walk(a.default.actions); }
        }
    };
    walk(def.actions);
    if (!holder) { throw new Error(`"${name}" is no longer in the pipeline`); }
    const h: O = holder;
    const cur = h[name] as O;
    const trigger = h === def.triggers;
    if (!trigger && !('runAfter' in next)) { next.runAfter = cur.runAfter ?? {}; }
    for (const k of ['actions', 'else', 'cases', 'default']) { if (next[k] === undefined && cur[k] !== undefined) { next[k] = cur[k]; } }
    if (target !== name && target in h) { throw new Error(`Names must be unique across the pipeline — used twice: ${target}`); }
    const entries = Object.entries(h).map(([k, v]) => (k === name ? [target, next] as const : [k, v] as const));
    for (const k of Object.keys(h)) { delete h[k]; }
    for (const [k, v] of entries) { h[k] = v; }
    if (target !== name) {
        for (const v of Object.values(h)) {
            if (isO(v) && isO(v.runAfter) && name in v.runAfter) {
                v.runAfter = Object.fromEntries(Object.entries(v.runAfter).map(([k, x]) => [k === name ? target : k, x]));
            }
        }
    }
    // A renamed Switch case (same position, new key) renames its container.
    const oldCases = isO(cur.cases) ? Object.keys(cur.cases) : [];
    const newCases = isO(next.cases) ? Object.keys(next.cases) : [];
    const caseMap = new Map(oldCases.length === newCases.length ? oldCases.map((k, i) => [k, newCases[i]] as const) : []);
    const rid = (id: string) => {
        const m = /^(.*)#case:(.*)$/s.exec(id);
        if (m && m[1] === name && caseMap.has(m[2])) { return `${target}#case:${caseMap.get(m[2])}`; }
        return id === name ? target : id.startsWith(`${name}#`) ? target + id.slice(name.length) : id;
    };
    return {
        name: target,
        s: {
            ...s, judgesStale: true, saved: undefined,
            triggerName: s.triggerName === name ? target : s.triggerName,
            workflowJson: { ...s.workflowJson, definition: def as never },
            containers: s.containers.map(c => ({ ...c, id: rid(c.id), owner: c.owner === name ? target : c.owner, actions: c.actions.map(a => (a === name ? target : a)) })),
        },
    };
}

export function createMockHost(push: (s: SessionView) => void): (method: string, params: Record<string, unknown>) => Promise<unknown> {
    let s = base();
    const screen = location.hash.replace('#', '') || 'build';
    if (screen === 'setup') { s = { ...s, phase: 'setup', analysis: undefined, pending: undefined }; }
    if (screen === 'outline') { s = { ...s, phase: 'outline', pending: undefined }; }
    if (screen === 'thinking') {
        const running = { id: 'a10', kind: 'recommend' as const, label: 'Recommend E1: Write the failure to the audit table', status: 'running' as const, startedAt: Date.now(), uses: recUses.slice(0, 7) };
        const tokRunning: TokenCallView = { ...recCall('t7', 'Recommend E1: Write the failure to the audit table', 0, 2100, false, 0), status: 'running', endedAt: undefined, outputTokens: undefined, cacheWriteTokens: undefined, costUsd: undefined, startedAt: Date.now() };
        s = { ...s, pending: undefined, busy: { kind: 'recommend', text: 'Claude Opus 5.5 (Anthropic Claude) is applying 7 skill reads (3 catalog shapes) — ≈16,300 prompt tokens, 68% cacheable…', startedAt: Date.now() }, skillUsage: { ...s.skillUsage, runningId: 'a10', activities: [running, ...s.skillUsage.activities] }, tokenUsage: { ...s.tokenUsage, runningId: 't7', calls: [tokRunning, ...s.tokenUsage.calls] } };
    }
    if (screen === 'saved') { s = { ...s, pending: undefined, saved: { workflowPath: 'DataFactory/pipeline/PL_Finance_Send_Invoice.json', reportPath: 'DataFactory/GENERATION-REPORT-PL_Finance_Send_Invoice.md', created: ['DataFactory/pipeline/PL_Finance_Send_Invoice.json', 'DataFactory/GENERATION-REPORT-PL_Finance_Send_Invoice.md'], skipped: ['DataFactory/linkedService/LS_AzureSql_Finance.json'], at: Date.now(), version: 2, archived: 'DataFactory.versions/PL_Finance_Send_Invoice/v1' } }; }
    if (screen === 'parallel') {
        // Fan-out after the lookup (copy + post ∥ archive), the next step joins both branches; the failure path stays at the POST.
        const d = JSON.parse(JSON.stringify(s.workflowJson.definition));
        d.actions.Archive_Invoice_To_Blob = { type: 'Copy', policy, typeProperties: { source: { type: 'AzureSqlSource' }, sink: { type: 'ParquetSink' } }, inputs: [ds('DS_Sql_Invoice')], outputs: [ds('DS_Blob_Invoice_Archive')], runAfter: { Lookup_New_Invoices: ['SUCCEEDED'] } };
        delete d.actions.Log_Failure;
        delete d.actions.Fail_Run;
        const joins = ['Post_Invoice_To_Partner_Api', 'Archive_Invoice_To_Blob'];
        const join: Recommendation = { ...complete, id: 'rp-0', title: 'Save the watermark after both branches', placement: { mode: 'join', with: joins },
            previewWiring: { Save_Watermark: { Post_Invoice_To_Partner_Api: ['SUCCEEDED'], Archive_Invoice_To_Blob: ['SUCCEEDED'] } } };
        s = { ...s, workflowJson: { ...s.workflowJson, definition: d },
            containers: s.containers.map(c => (c.id === '$root' ? { ...c, actions: ['Get_Watermark', 'Lookup_New_Invoices', 'Copy_Invoices_To_Lake', 'Archive_Invoice_To_Blob', 'Post_Invoice_To_Partner_Api'], openEnds: ['Archive_Invoice_To_Blob', 'Post_Invoice_To_Partner_Api'] } : c)),
            pending: { requestId: 'rp', recommendations: [join], done: false, source: 'builder', at: Date.now() } };
    }
    if (screen === 'auto') {
        // A full auto build half-way: one workflow saved, the second being built.
        s = { ...s, pending: undefined, now: Date.now(),
            busy: { kind: 'recommend', text: 'Claude Sonnet (latest) (Claude (signed in on this computer)) is applying 15 skill reads (9 catalog shapes) — ≈20,873 prompt tokens, 55% cacheable…', startedAt: Date.now() - 21_000,
                steps: [{ id: '4', title: 'Save the watermark' }, { id: 'E1', title: 'Write the failure to the audit table with the reason' }] },
            settings: { ...s.settings, buildMode: 'auto' },
            autoRun: { running: true, total: 2, index: 1, workflow: 'PL_Finance_Send_Invoice', step: 4, startedAt: Date.now() - 90_000, live: { done: 4, total: 7, phase: 'build' },
                results: [
                    { workflow: 'PL_Partner_Get_Token', profile: 'B', steps: 5, todos: 1, errors: 0, saved: 'DataFactory/pipeline/PL_Partner_Get_Token.json', report: 'DataFactory/GENERATION-REPORT-PL_Partner_Get_Token.md' },
                    { workflow: 'PL_Finance_Send_Invoice', profile: 'A', steps: 4, todos: 1, errors: 0 },
                ] } };
    }
    if (screen === 'opened') {
        // Another workflow of the project opened on the canvas from the switcher.
        s = { ...s, pending: undefined, settings: { ...s.settings, workflowName: 'PL_Finance_Check_Status' },
            projectWorkflows: s.projectWorkflows.map(w => ({ ...w, current: w.name === 'PL_Finance_Check_Status' })),
            saved: { workflowPath: 'DataFactory/pipeline/PL_Finance_Check_Status.json', reportPath: 'DataFactory/GENERATION-REPORT-PL_Finance_Check_Status.md', created: [], skipped: [], at: Date.now(), version: 3, opened: true } };
    }
    if (screen === 'learnwf') {
        // The engineer pasted the actual workflow with "Learn from it": pushed to a review branch.
        s = { ...s, pending: undefined, learning: { ...s.learning, fromWorkflow: {
            workflow: 'PL_Finance_Send_Invoice', running: false, startedAt: Date.now() - 95_000, endedAt: Date.now() - 2_000, signals: 2,
            proposals: [
                { title: 'Stored procedure: pass the watermark as a typed parameter', status: 'applied' },
                { title: 'Web activity: retry 4 times (the R6 default)', status: 'no-change', statusReason: 'Value specific to one integration — no change.' },
            ],
            branch: 'learning/4.2.2-from-workflow-a1b2', url: 'https://github.com/contoso/integration-skills/compare/main...learning/4.2.2-from-workflow-a1b2?expand=1', version: '4.2.2',
        } } };
    }
    if (screen === 'settings-learning' && new URLSearchParams(location.search).get('hub') === 'new') {
        // A new GitHub hub with one user: no policy file yet, and nothing the agent may act on.
        const sig = (kind: string, title: string, support: number, reason: string) => ({ key: `${kind}:${title}`, kind, title, support, distinctUsers: 1, rate: 0.5, eligible: false, reason });
        const calibration = 'no calibration result (evals/judges/calibration/result.json) — label a calibration set and run the calibration first';
        const judged = ['PERF', 'ERR', 'IDEM', 'MAINT', 'NAME', 'SEC'].map(c => sig('judge-finding', `The llm judge keeps failing ${c}`, 3, `judge findings count only after the judge is calibrated against human labels (JDG-06): ${calibration}`));
        s = { ...s, learning: { ...s.learning,
            hub: { ...s.learning.hub, kind: 'github', label: 'github.com/contoso/adf-skills (main)', via: 'vscode', account: 'octo-dev' },
            policy: { ...s.learning.policy!, builtIn: true },
            agent: { ...s.learning.agent, lastRun: { ...s.learning.agent.lastRun!, release: undefined, batchesAnalyzed: 6, proposals: [], usage: { calls: 0, promptChars: 0 }, harness: { judgeCalibration: `not calibrated — ${calibration}` },
                clusters: [...judged, sig('catalog-drift', 'Users set "policy.retry" on action.webActivity', 1, 'support 1 < 3'), sig('catalog-drift', 'Users set "typeProperties.headers" on action.webActivity', 3, '1 user(s) < 2')] } } } };
    }
    if (screen === 'designer') { s = designerScreen(s); }
    if (screen === 'done') { s = { ...s, pending: { requestId: 'rd', recommendations: [], done: true, doneReason: 'Every LLD step is implemented; a failure is logged and ends the run as Failed, as the error matrix requires.', source: 'builder', at: Date.now() } }; }
    push(s);
    return async (method, params) => {
        if (method === 'dismiss' || method === 'skip') { s = { ...s, pending: undefined }; }
        if (method === 'cancel' && s.autoRun?.running) { s = { ...s, busy: undefined, autoRun: { ...s.autoRun, running: false, endedAt: Date.now(), stoppedReason: 'Stopped', results: s.autoRun.results.map(r => (r.saved ? r : { ...r, stopped: 'Stopped' })) } }; }
        if (method === 'dismissAutoRun') { s = { ...s, autoRun: undefined }; }
        if (method === 'backToSetup') { s = { ...s, phase: 'setup' }; }
        if (method === 'backToOutline') { s = { ...s, phase: 'outline' }; }
        if (method === 'backToBuild') { s = { ...s, phase: 'build' }; }
        if (method === 'setCursor') { s = { ...s, cursor: String(params.container), insertAt: undefined }; }
        if ((method === 'answerQuestion' || method === 'answerQuestions') && s.analysis) {
            const given = method === 'answerQuestion' ? { [String(params.id)]: params.answer } : params.answers as Record<string, unknown>;
            s = { ...s, analysis: { ...s.analysis, openQuestions: s.analysis.openQuestions.map(q => (q.id in given ? { ...q, answer: String(given[q.id]) || undefined } : q)) } };
        }
        if (method === 'approveTemplates' && s.analysis) { s = { ...s, analysis: { ...s.analysis, workflows: s.analysis.workflows.map(w => w.name === params.workflow ? { ...w, templatesApproved: true } : w) } }; }
        if (method === 'recommend') { ((window as unknown as { __asked?: unknown[] }).__asked ??= []).push({ ...params, insertAt: s.insertAt }); }
        if (method === 'moveStep') { ((window as unknown as { __moves?: unknown[] }).__moves ??= []).push(params); }
        if (method === 'setInsertAt') {
            const p = params as { container: string; mode: 'first' | 'after' | 'parallel'; anchor?: string };
            s = { ...s, cursor: p.container, insertAt: { container: p.container, mode: p.mode, anchor: p.anchor } };
        }
        if (method === 'updateSettings') { s = { ...s, settings: { ...s.settings, ...(params as object) } }; }
        if (method === 'setPrefs') { s = { ...s, prefs: { ...s.prefs, ...(params as object) } }; }
        if (method === 'buildSetting') { const p = params as { key: string; value: boolean }; s = { ...s, buildControls: { ...s.buildControls, [p.key]: p.value === true } }; }
        if (method === 'readClipboard') { return { text: '' }; }
        if (method === 'setNote' || method === 'removeNote') {
            const def = JSON.parse(JSON.stringify(s.workflowJson.definition)) as Record<string, unknown>;
            const meta = (def.metadata ??= {}) as Record<string, Record<string, Record<string, unknown>> | undefined>;
            const notes = (meta.notes ??= {});
            const id = String(params.id || `note-${Object.keys(notes).length + 1}`);
            if (method === 'removeNote') { delete notes[id]; if (!Object.keys(notes).length) { delete def.metadata; } }
            else {
                const old = (notes[id] ?? { content: '', color: '#FFFBCC', metadata: { position: { x: 0, y: 0 }, width: 200, height: 140 } }) as { content: string; color: string; metadata: { position: { x: number; y: number }; width: number; height: number } };
                notes[id] = {
                    content: typeof params.content === 'string' ? params.content : old.content,
                    color: typeof params.color === 'string' ? params.color : old.color,
                    metadata: { position: { x: typeof params.x === 'number' ? params.x : old.metadata.position.x, y: typeof params.y === 'number' ? params.y : old.metadata.position.y }, width: typeof params.width === 'number' ? params.width : old.metadata.width, height: old.metadata.height },
                };
            }
            s = { ...s, workflowJson: { ...s.workflowJson, definition: def as SessionView['workflowJson']['definition'] } };
            setTimeout(() => push(s), 16);
            return method === 'setNote' ? { id } : s;
        }
        if (method === 'removeStep') { ((window as unknown as { __removed?: unknown[] }).__removed ??= []).push({ names: [params.name] }); }
        if (method === 'removeSteps') { ((window as unknown as { __removed?: unknown[] }).__removed ??= []).push(params); }
        if (method === 'editPipeline') {
            // Like ADF Studio's own panes: only the keys given change.
            const def = JSON.parse(JSON.stringify(s.workflowJson.definition)) as Record<string, unknown>;
            for (const [key, v] of Object.entries(params)) {
                const value = key === 'parameters' || key === 'variables'
                    ? Object.fromEntries((v as { name: string; type: string; defaultValue?: unknown }[]).map(({ name, ...d }) => [name, d]))
                    : v;
                if (value === null || value === '' || (Array.isArray(value) && !value.length)) { delete def[key]; } else if (value !== undefined) { def[key] = value; }
            }
            s = { ...s, workflowJson: { ...s.workflowJson, definition: def as SessionView['workflowJson']['definition'] } };
        }
        if (method === 'editNode') {
            const r = mockEditNode(s, params);
            s = r.s;
            // Like the host: the answer first, the new state a moment later.
            setTimeout(() => push(s), 16);
            return { name: r.name };
        }
        if (method === 'addNodes') { ((window as unknown as { __added?: unknown[] }).__added ??= []).push(params); return { names: [String(params.name || 'Pasted_Action')] }; }
        if (method === 'replaceWorkflow') {
            const learning = params.learn === true;
            s = { ...s, judgesStale: true, learning: learning ? { ...s.learning, fromWorkflow: { workflow: s.settings.workflowName, running: true, progress: 'Proposing a skill change…', startedAt: Date.now(), signals: 1, proposals: [] } } : s.learning };
            push(s);
            return { changed: 1, removed: 0, added: 0, shared: 1, judging: params.judge === true, learning, learnSignals: learning ? 1 : 0 };
        }
        if (method === 'openWorkflow') {
            const name = String(params.name);
            const w = s.projectWorkflows.find(x => x.name === name);
            s = { ...s, settings: { ...s.settings, workflowName: name }, pending: undefined,
                projectWorkflows: s.projectWorkflows.map(x => ({ ...x, current: x.name === name })),
                saved: w?.unsaved ? undefined : { workflowPath: `${w?.path ?? name}.json`, reportPath: `DataFactory/GENERATION-REPORT-${name}.md`, created: [], skipped: [], at: Date.now(), version: w?.version ?? 1, opened: true } };
        }
        if (method === 'learningDismissFromWorkflow') { s = { ...s, learning: { ...s.learning, fromWorkflow: undefined } }; }
        if (method === 'learningOpenBranch') { return { ok: true }; }
        if (method === 'aiSelect' && params.activate !== false) { s = { ...s, ai: { ...s.ai, provider: params.provider as never } }; }
        if (method === 'aiListModels') { return { models: s.ai.provider === params.provider ? models : params.provider === 'claude-cli' && s.ai.claudeCli.state === 'ready' ? [{ id: 'sonnet', name: 'Claude Sonnet (latest)', family: '', vendor: 'claude-cli', maxInputTokens: 200000 }] : [] }; }
        if (method === 'aiCheckClaudeCode') { s = { ...s, ai: { ...s.ai, claudeCli: { state: 'ready', account: 'plan', plan: 'pro' }, providers: s.ai.providers.map(p => p.id === 'claude-cli' ? { ...p, configured: true } : p) } }; }
        if (method === 'aiValidate') { return { ok: true }; }
        if (method === 'resetSkillGrades') { s = { ...s, skillGrades: s.skillGrades.map(g => ({ ...g, effectiveness: undefined, evidence: 0, outcomes: {}, score: g.quality })) }; }
        if (method === 'guidelinesSetPriority') { s = { ...s, guidelines: { ...s.guidelines, sources: s.guidelines.sources.map(x => (x.url === params.url ? { ...x, priority: params.priority as typeof x.priority } : x)) } }; }
        // An earlier session (view only): the mock replays the current canvas as if it were that session's.
        if (method === 'sessionReplay') {
            const rec = s.tokenUsage.history?.sessions.find(x => x.sessionId === params.sessionId && !x.current);
            if (!rec) { throw new Error('This session is not kept in this workspace — it was built in another workspace, or before sessions were saved.'); }
            return { replay: {
                sessionId: rec.sessionId, title: rec.title, project: rec.project, workspace: rec.workspace, savedAt: rec.endedAt ?? Date.now(),
                settings: s.settings, documents: s.documents, analysis: s.analysis, decisions: s.decisions, skillsSeen: s.skillUsage.seen.skills, record: rec,
                workflows: [
                    { name: rec.title, current: true, workflowJson: s.workflowJson, containers: s.containers, triggerName: s.triggerName, steps: s.steps, saved: { workflowPath: `DataFactory/pipeline/${rec.title}.json`, reportPath: '', created: [], skipped: [], at: Date.now(), version: 2 }, judges: s.learning.judges },
                    { name: 'PL_Sales_Retry_Customer', current: false, workflowJson: s.workflowJson, containers: s.containers, triggerName: s.triggerName, steps: s.steps.slice(0, 2) },
                ],
            } };
        }
        if (method === 'openReplayJson') { return { ok: true }; }
        if (method === 'clearTokenHistory') { s = { ...s, tokenUsage: { ...s.tokenUsage, history: s.tokenUsage.history && { ...s.tokenUsage.history, sessions: s.tokenUsage.history.sessions.filter(x => x.current) } } }; }
        if (method === 'clearTokenUsage') { s = { ...s, tokenUsage: { calls: [], totals: { ...s.tokenUsage.totals, requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, savedTokens: 0, costUsd: 0, savedUsd: 0, unpricedCalls: 0 }, byKind: [], forecast: { ...s.tokenUsage.forecast!, next: undefined, remaining: undefined, total: undefined } } }; }
        push(s);
        return s;
    };
}
