/**
 * Dev-only mock host: renders the UI outside VS Code (vite dev server / screenshots).
 * Pick a screen with the URL hash: #setup, #outline, #build (default), #thinking, #done, #parallel, #designer (every card type).
 * Never loaded inside VS Code — api.ts only imports it when acquireVsCodeApi is missing.
 */
import type { SessionView, SkillsView, Recommendation, SkillUsageView, ThemeId, LanguageCode, LearningView, TokenUsageView, TokenCallView, TokenSectionView } from '@shared/types';

const skills: SkillsView = {
    ok: true, root: '~/.vscode/globalStorage/logicapp-workflow-builder/skills-cache/3.0.2-9f3c2a1b7e/skills', source: 'managed' as const, version: '3.0.2', skillCount: 59, entryCount: 417, triggerCount: 9, actionCount: 62,
    // As the host reads them from catalog standard.profiles.
    profiles: [
        { id: 'A', summary: 'Service Bus peek-lock, SFTP · Try / Catch · Common Azure Logger (or Datadog by decision)', aspects: { triggers: 'Service Bus peek-lock, SFTP', scopes: 'Try / Catch', kind: 'stateful', settings: '*settings.json per env + Key Vault' } },
        { id: 'B', summary: 'HTTP Request, Recurrence (parent fan-out) · Scope-Try / Scope-Catch', aspects: { triggers: 'HTTP Request, Recurrence (parent fan-out)', scopes: 'Scope-Try / Scope-Catch', kind: 'Stateful (case-insensitive)', logging: 'none today (run history only) - open question' } },
    ],
};
const models = [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', family: '', vendor: 'claude', maxInputTokens: 1000000 }, { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', family: '', vendor: 'claude', maxInputTokens: 1000000 }, { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', family: '', vendor: 'claude', maxInputTokens: 1000000 }];

const now = Date.now();

const gateChecks = (fail?: string) => ['lint', 'security', 'evals', 'selftest', 'activation', 'golden', 'golden-rebuild', 'prompts', 'scope', 'reach', 'replay'].map(id => ({
    id, title: id, passed: id !== fail, regressions: id === fail ? ['after the change action.http inputs.retryPolicy is {"type":"exponential","count":9}, users converged on {"type":"fixed","count":3,"interval":"PT10S"}'] : [],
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
        { judge: 'product', verdict: 'pass', criteria: [{ id: 'TRIGGER', pass: true, evidence: '/definition/triggers/When_messages_are_available (4 step 1)' }, { id: '2', pass: true, evidence: '/definition/actions/Try/actions/Parse_Invoice_Message/inputs/schema validates the message against the invoice schema of the LLD before any mapping; an invalid message fails the Try scope and is handled by Catch (4 step 2)' }, { id: '3b', pass: true, evidence: '/definition/actions/Try/actions/Post_Invoice_To_Partner_Api (4 step 3)' }, { id: 'E1', pass: true, evidence: '/definition/actions/Catch/actions/Dead-letter_the_message (7)' }], schemaErrors: [], at: now },
        { judge: 'llm', verdict: 'fail', criteria: [{ id: 'ERR', pass: true, evidence: '/definition/actions/Catch runAfter FAILED, TIMEDOUT (REL-01)' }, { id: 'IDEM', pass: false, evidence: 'no duplicate detection before the partner POST: no idempotency key header and no lookup of the message id before the call, so a redelivered message is sent to the partner twice and creates a second invoice there (REL-03)' }, { id: 'SEC', pass: true, evidence: 'subscription key from @appsetting (SEC-01)' }, { id: 'OBS', pass: true, evidence: 'Common Logger Received/Delivered/Error (OBS-01)' }, { id: 'PERF', pass: true, evidence: 'concurrency.runs 10 ≤ host 100 (PERF-01)' }, { id: 'NAME', pass: true, evidence: 'names follow standards-project' }, { id: 'MAINT', pass: true, evidence: 'settings in all 5 env files' }], schemaErrors: [], at: now },
    ],
    agent: {
        runner: 'any-client', autoRun: true, running: false, canRun: true,
        lastRun: {
            runId: 'run-1', startedAt: new Date(now - 3 * 3600_000).toISOString(), endedAt: new Date(now - 3 * 3600_000 + 41_000).toISOString(), runner: 'inst-8d2f…', model: 'copilot/claude-opus-5-5', skillsVersion: '3.0.1',
            batchesAnalyzed: 63, newBatches: 7, release: '3.0.2', usage: { calls: 3, promptChars: 71_800, inputTokens: 17_950, outputTokens: 1_460 },
            clusters: [
                { key: 'catalog-drift:action.http:inputs.retryPolicy', kind: 'catalog-drift', title: 'Users set "inputs.retryPolicy" on action.http', support: 11, distinctUsers: 6, rate: 0.73, eligible: false, reason: 'already applied (SP-20261127-learned-http-retry)' },
                { key: 'catalog-gap:ServiceProvider:sendMessages', kind: 'catalog-gap', title: 'Uncatalogued ServiceProvider sendMessages accepted by users', support: 5, distinctUsers: 3, rate: 1, eligible: true },
                { key: 'judge-finding:llm:IDEM', kind: 'judge-finding', title: 'The llm judge keeps failing IDEM', support: 4, distinctUsers: 3, rate: 0.31, eligible: true },
                { key: 'catalog-rejected:action.workflow', kind: 'catalog-rejected', title: 'Users reject action.workflow (and take action.http)', support: 2, distinctUsers: 1, rate: 0.67, eligible: false, reason: 'support 2 < 3' },
            ],
            proposals: [{ proposal: 'SP-20261128-learned-sb-send-a1f3', title: 'Catalog: Service Bus send messages (documentedUnverified)', status: 'applied' }, { proposal: 'SP-20261128-learned-idempotency-77c0', title: 'Error handling: duplicate-detection note for peek-lock consumers', status: 'pending-owner' }],
        },
    },
    policy: { approval: 'auto', minSupport: 3, minDistinctUsers: 2, maxAutoRisk: 'medium', protectedSkills: ['governance-*', 'quality-gates', 'logicapps-validate'], runEveryBatches: 3, rollbackOnRegression: true, allowedOperations: [] },
    proposals: [
        { proposal: 'SP-20261128-learned-sb-send-a1f3', title: 'Catalog: Service Bus send messages (documentedUnverified)', status: 'applied', createdAt: new Date(now - 3 * 3600_000).toISOString(), kind: 'catalog-gap', signal: 'Uncatalogued ServiceProvider sendMessages accepted by users', support: 5, distinctUsers: 3, risk: 'medium', release: '3.0.2', operations: ['catalog.addEntry connectors.json', 'evals.addActivation logicapps-actions-connector'], gate: { passed: true, checks: gateChecks() } },
        { proposal: 'SP-20261128-learned-idempotency-77c0', title: 'Error handling: duplicate-detection note for peek-lock consumers', status: 'pending-owner', statusReason: 'risk high is above the automatic limit medium', createdAt: new Date(now - 3 * 3600_000).toISOString(), kind: 'judge-finding', signal: 'The llm judge keeps failing IDEM', support: 4, distinctUsers: 3, risk: 'high', operations: ['rules.addRule logicapps-error-handling'], gate: { passed: true, checks: gateChecks() } },
        { proposal: 'SP-20261127-learned-http-retry-0b9e', title: 'HTTP shape: Profile A business retry (fixed 3 x PT10S)', status: 'applied', createdAt: new Date(now - 26 * 3600_000).toISOString(), kind: 'catalog-drift', signal: 'Users set "inputs.retryPolicy" on action.http', support: 9, distinctUsers: 5, risk: 'medium', release: '3.0.1', operations: ['catalog.setField action.http shape.inputs.retryPolicy', 'evals.addActivation logicapps-actions-builtin'], gate: { passed: true, checks: gateChecks() } },
        { proposal: 'SP-20261127-learned-http-retry-5d21', title: 'HTTP shape: exponential retry', status: 'rejected-by-gate', statusReason: 'replay: after the change action.http inputs.retryPolicy differs from what users converged on', createdAt: new Date(now - 27 * 3600_000).toISOString(), kind: 'catalog-drift', signal: 'Users set "inputs.retryPolicy" on action.http', support: 6, distinctUsers: 4, risk: 'medium', operations: ['catalog.setField action.http shape.inputs.retryPolicy'], gate: { passed: false, checks: [...gateChecks('replay'), { id: 'newer', title: 'An eval of a newer hub', passed: true, regressions: [] }] } },
    ],
    releases: [
        { version: '3.0.2', date: '2026-11-28', lines: ['Catalog: Service Bus send messages (documentedUnverified) — 5 observations from 3 users (SP-20261128-learned-sb-send-a1f3).'] },
        { version: '3.0.1', date: '2026-11-27', lines: ['HTTP shape: Profile A business retry (fixed 3 x PT10S) — 9 observations from 5 users (SP-20261127-learned-http-retry-0b9e).'] },
    ],
    installId: 'inst-8d2f04c1',
};
const use = (skill: string, file: string, purpose: string, item?: string) => ({ skill, file, purpose, item, at: now });
const recUses = [
    use('standards-project', 'standards-project/assets/rules.json', 'skill rules → prompt', '20 rules + 2 decision tables'),
    use('governance-grounding', 'governance-grounding/assets/rules.json', 'skill rules → prompt', '12 rules'),
    use('logicapps-catalog', 'logicapps-catalog/assets/catalog/connectors.json', 'catalog shape → prompt', 'op.serviceBus.completeQueueMessageV2'),
    use('logicapps-catalog', 'logicapps-catalog/assets/catalog/connectors.json', 'catalog shape → prompt', 'op.serviceBus.deadLetterQueueMessageV2'),
    use('logicapps-catalog', 'logicapps-catalog/assets/catalog/patterns.json', 'catalog shape → prompt', 'pattern.sbDisposition'),
    use('logicapps-catalog', 'logicapps-catalog/assets/catalog/actions.json', 'catalog index → prompt', 'index of 21 trigger/action/connectorOperation entries'),
    use('logicapps-error-handling', 'logicapps-error-handling/assets/rules.json', 'skill rules → prompt', '13 rules + 2 decision tables'),
    use('logicapps-actions-connector', 'logicapps-actions-connector/assets/rules.json', 'skill rules → prompt', '11 rules'),
    use('logicapps-catalog', 'logicapps-catalog/assets/catalog/connectors.json', 'ground recommendation (tier)', 'op.serviceBus.completeQueueMessageV2'),
];
const skillUsage: SkillUsageView = {
    activities: [
        { id: 'a9', kind: 'recommend', label: 'Recommend 4: Complete the message', status: 'done', startedAt: now - 20000, endedAt: now - 4000, detail: 'Complete_the_message_in_a_queue / Dead-letter_on_partner_rejection', uses: recUses },
        { id: 'checks', kind: 'checks', label: 'Built-in checks (live)', status: 'done', startedAt: now - 60000, uses: [use('governance-grounding', 'governance-grounding/assets/verified-registry.json', 'evidence registry (checks)')] },
        { id: 'a7', kind: 'tool', label: '#logicappCatalog service bus dead letter', status: 'done', startedAt: now - 90000, uses: [use('logicapps-catalog', 'logicapps-catalog/assets/index.json', 'catalog search', 'search: service bus dead letter')] },
        { id: 'a5', kind: 'recommend', label: 'Recommend 3b: POST the invoice', status: 'done', startedAt: now - 180000, uses: recUses.slice(0, 4) },
        { id: 'a2', kind: 'analyze', label: 'LLD analysis', status: 'done', startedAt: now - 400000, detail: '1 workflow(s), 3 open question(s)', uses: [use('orchestration-lld-build', 'orchestration-lld-build/assets/rules.json', 'decision table → prompt', 'LBO-DT-sections'), use('logicapps-triggers', 'logicapps-triggers/assets/rules.json', 'decision table → prompt', 'TRG-DT-choose'), ...recUses.slice(0, 2)] },
    ],
    skills: [
        { skill: 'logicapps-catalog', count: 14, lastAt: now - 4000, files: [
            { file: 'logicapps-catalog/assets/catalog/connectors.json', count: 6, lastAt: now - 4000, items: [{ item: 'op.serviceBus.completeQueueMessageV2', count: 3 }, { item: 'op.serviceBus.deadLetterQueueMessageV2', count: 2 }] },
            { file: 'logicapps-catalog/assets/catalog/triggers.json', count: 3, lastAt: now - 300000, items: [{ item: 'trigger.serviceBus.queue.peekLock', count: 3 }] },
            { file: 'logicapps-catalog/assets/catalog/actions.json', count: 4, lastAt: now - 4000, items: [{ item: 'action.http', count: 2 }, { item: 'action.liquid', count: 1 }] },
            { file: 'logicapps-catalog/assets/index.json', count: 1, lastAt: now - 90000, items: [{ item: 'search: service bus dead letter', count: 1 }] },
        ] },
        { skill: 'standards-project', count: 5, lastAt: now - 4000, files: [{ file: 'standards-project/assets/rules.json', count: 5, lastAt: now - 4000, items: [{ item: '20 rules + 2 decision tables', count: 5 }] }] },
        { skill: 'governance-grounding', count: 9, lastAt: now - 4000, files: [{ file: 'governance-grounding/assets/rules.json', count: 5, lastAt: now - 4000, items: [] }, { file: 'governance-grounding/assets/verified-registry.json', count: 4, lastAt: now - 60000, items: [] }] },
        { skill: 'logicapps-error-handling', count: 2, lastAt: now - 4000, files: [{ file: 'logicapps-error-handling/assets/rules.json', count: 2, lastAt: now - 4000, items: [] }] },
        { skill: 'orchestration-lld-build', count: 1, lastAt: now - 400000, files: [{ file: 'orchestration-lld-build/assets/rules.json', count: 1, lastAt: now - 400000, items: [{ item: 'LBO-DT-sections', count: 1 }] }] },
    ],
    totalReads: 31,
    seen: { skills: ['governance-grounding', 'logicapps-actions-connector', 'logicapps-catalog', 'logicapps-error-handling', 'logicapps-triggers', 'standards-project'], entries: 6, readSkills: 6, readEntries: 9 },
};

// Token tracker: a Claude build with the stable prefix served from the prompt cache.
function sec(id: string, title: string, tokens: number, stable: boolean): TokenSectionView { return { id, title, chars: tokens * 3, tokens, stable }; }
const recSections = (lld: number, wf: number): TokenSectionView[] => [
    sec('core', 'Core rules', 410, true), sec('governance', 'Governance rules', 2180, true), sec('routedSkills', 'Skills routed from the LLD', 3330, true),
    sec('guidelines', 'Project guidelines', 1400, true), sec('guidelineMap', 'Guideline map', 260, true),
    sec('catalogIndex', 'Catalog index', 1240, true), sec('profile', 'Profile', 60, true), sec('task', 'Task', 780, true), sec('output', 'Output contract', 420, true),
    sec('documents', 'Documents (whole)', lld, true), sec('stepSkills', 'Step skills', 600, false), sec('catalogShapes', 'Catalog shapes (codeView)', 1650, false),
    sec('outline', 'Outline', 520, false), sec('questions', 'Questions and answers', 140, false), sec('decisions', 'Decisions log', 210, false),
    sec('containers', 'Containers', 90, false), sec('workflowJson', 'Workflow JSON', wf, false), sec('instruction', 'Instruction', 60, false),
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
    recCall('t6', 'Recommend 4: Complete the message', 20000, 1900, true, 0.0518),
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
            { id: 'cur', sessionId: 's1', title: 'wf-SolacetoPartner-Invoice', project: 'LogicApp', workspace: 'integration-ais', startedAt: Date.now() - 42 * 60_000, current: true, totals: { requests: 4, localHits: 1, inputTokens: 63_400, outputTokens: 7_550, cacheReadTokens: 22_040, cacheWriteTokens: 11_020, savedTokens: 14_420, estimated: false, costUsd: 0.3506, savedUsd: 0.0868, unpricedCalls: 0 }, engines: ['claude/claude-opus-5-5'], calls: 5, skillsSeen: 6, entriesSeen: 6, steps: 2 },
            { id: 'old1', sessionId: 's0', snapshot: true, title: 'wf-CRM-Customer-Sync', project: 'LogicApp', workspace: 'integration-ais', startedAt: Date.now() - 2 * 86_400_000, endedAt: Date.now() - 2 * 86_400_000 + 95 * 60_000, endedBy: 'new-session', totals: { requests: 19, localHits: 3, inputTokens: 348_600, outputTokens: 31_050, cacheReadTokens: 137_960, cacheWriteTokens: 40_980, savedTokens: 46_580, estimated: false, costUsd: 2.0679, savedUsd: 0.2232, unpricedCalls: 0 }, engines: ['claude/claude-opus-5-5', 'copilot/gpt-5'], calls: 22, skillsSeen: 11, entriesSeen: 19, steps: 9 },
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

const peek = {
    type: 'ServiceProvider',
    inputs: { parameters: { queueName: "@appsetting('Invoice-SourceQueue')" }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'peekLockQueueMessagesV2', serviceProviderId: '/serviceProviders/serviceBus' } },
    splitOn: "@triggerOutputs()?['body']",
    runtimeConfiguration: { concurrency: { runs: 10 } },
};

const definition = {
    $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
    contentVersion: '1.0.0.0',
    triggers: { 'When_messages_are_available_in_a_queue_(peek-lock)': peek },
    actions: {
        Initialize_variables: { type: 'InitializeVariable', inputs: { variables: [{ name: 'PartnerResponseCode', type: 'integer', value: 0 }] }, runAfter: {} },
        Try: {
            type: 'Scope',
            actions: {
                Parse_Invoice_Message: { type: 'ParseJson', inputs: { content: "@triggerBody()?['contentData']", schema: { type: 'object' } }, runAfter: {} },
                Transform_Invoice_To_Partner: { type: 'Liquid', kind: 'JsonToJson', inputs: { content: "@body('Parse_Invoice_Message')", map: { source: 'LogicApp', name: 'Invoice-ToPartner.liquid' } }, runAfter: { Parse_Invoice_Message: ['SUCCEEDED'] } },
                Post_Invoice_To_Partner_Api: { type: 'Http', inputs: { method: 'POST', uri: "@{appsetting('Invoice-ApiBaseUrl')}/<TODO:partner path>", headers: { 'Ocp-Apim-Subscription-Key': "@{appsetting('Invoice-ApiSubscriptionKey')}" }, body: "@body('Transform_Invoice_To_Partner')", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } }, runAfter: { Transform_Invoice_To_Partner: ['SUCCEEDED'] } },
            },
            runAfter: { Initialize_variables: ['SUCCEEDED'] },
        },
        Catch: { type: 'Scope', actions: {}, runAfter: { Try: ['FAILED', 'TIMEDOUT'] } },
    },
    outputs: {},
};

const complete: Recommendation = {
    id: 'r9-0', kind: 'action', mode: 'add', name: 'Complete_the_message_in_a_queue', container: 'Try', containerLabel: 'Try',
    catalogId: 'op.serviceBus.completeQueueMessageV2', catalogTitle: 'Complete message (queue)', tier: 'verifiedInRepo', grounded: true,
    title: 'Complete the Service Bus message after the partner call',
    rationale: 'LLD 4 step 4: the message is settled once the partner API accepted the invoice. Profile A rule R4 pairs every peek-lock trigger with Complete on success; pattern.sbDisposition orders it side effect → Complete → logger. Lock token and queue come from the trigger and the Invoice-SourceQueue setting.',
    lldRef: '4 step 4', stepRef: '4',
    definition: { type: 'ServiceProvider', inputs: { parameters: { queueName: "@appsetting('Invoice-SourceQueue')", lockToken: "@triggerBody()?['lockToken']" }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'completeQueueMessageV2', serviceProviderId: '/serviceProviders/serviceBus' } } },
    appSettings: ['Invoice-SourceQueue'], connections: ['serviceBus'], todos: [], assumptions: [], skillRules: ['R4', 'TRG-02', 'GEN-06'], confidence: 'high', warnings: [],
};
const deadLetter: Recommendation = {
    ...complete, id: 'r9-1', name: 'Dead-letter_on_partner_rejection', container: 'Try', catalogId: 'op.serviceBus.deadLetterQueueMessageV2', title: 'Dead-letter instead when the partner rejects (4xx)',
    rationale: 'If the LLD error matrix treats a 4xx from the partner as non-retryable, dead-letter the message in Try instead of completing it (pattern.sbDisposition).', confidence: 'medium', tier: 'verifiedInRepo',
    definition: { type: 'ServiceProvider', inputs: { parameters: { queueName: "@appsetting('Invoice-SourceQueue')", lockToken: "@triggerBody()?['lockToken']", deadLetterReason: '<TODO:reason text from the LLD error matrix>' }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'deadLetterQueueMessageV2', serviceProviderId: '/serviceProviders/serviceBus' } } },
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
            { skill: 'logicapps-triggers', title: 'Logic Apps triggers', grade: 'A', score: 94, quality: 96, effectiveness: 92, evidence: 7, outcomes: { accepted: 6, edited: 1 }, notes: [] },
            { skill: 'standards-project', title: 'Project standards', grade: 'A', score: 91, quality: 93, effectiveness: 89, evidence: 11, outcomes: { accepted: 9, refined: 1, judgePass: 1 }, notes: ['no nfr eval'] },
            { skill: 'logicapps-catalog', title: 'Logic Apps catalog', grade: 'B', score: 86, quality: 88, effectiveness: 84, evidence: 14, outcomes: { accepted: 11, edited: 2, skipped: 1 }, notes: ['25 of 417 catalog entries unverified'] },
            { skill: 'logicapps-error-handling', title: 'Error handling', grade: 'C', score: 74, quality: 86, effectiveness: 63, evidence: 6, outcomes: { accepted: 2, refined: 2, judgeFail: 2 }, notes: [] },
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
        prefs: { theme: (new URLSearchParams(location.search).get('theme') as ThemeId) || 'auto', accent: new URLSearchParams(location.search).get('accent') || 'indigo', language: (new URLSearchParams(location.search).get('lang') as LanguageCode) || 'en' },
        buildControls: { slimPrompt: true, repairFindings: true, stepTemplates: true, prepareAhead: true, ruleSteps: true, chooseEntryByRule: true, factReferences: false, strictValues: false, autoFix: true, autoReview: false },
        vscodeLanguage: 'en',
        extensionVersion: '0.2.0',
        settings: { profile: 'auto', projectName: 'LogicApp', workflowName: 'wf-SolacetoPartner-Invoice', useSkeleton: true, autoAdvance: true, modelId: 'claude-opus-5-5' },
        documents: [
            { id: 'd1', name: 'LLD-I004512-Invoice-to-Partner-v1.3.docx', role: 'lld', chars: 48210, redactions: { PERSON: 4, EMAIL: 2 }, redactedTotal: 6, preview: '# 1 Document control\nAuthor: [PII:PERSON-01]\n…\n# 4 Data flow\n1. Receive the invoice from the Service Bus queue sbq-invoice-…', sha256: 'ab12' },
            { id: 'd2', name: 'Invoice-mapping-sheet.csv', role: 'supporting', chars: 6120, redactions: {}, redactedTotal: 0, preview: 'Source,Target,Rule\ninvoiceNumber,documentId,copy', sha256: 'cd34' },
        ],
        analysis: {
            summary: 'Receives invoices published by Solace on a Service Bus queue, transforms them with a Liquid map and posts them to the partner billing API through APIM; failures are dead-lettered and logged to the Common Logger.',
            profile: 'A', profileReason: 'Service Bus peek-lock source and Common Logger (LLD 3, 7).',
            workflows: [{
                name: 'wf-SolacetoPartner-Invoice', title: 'Invoice queue to partner API', lldRef: '3', summary: 'One run per invoice message.',
                profile: 'A', profileReason: 'Service Bus peek-lock source and Common Logger (LLD 3, 7).', skeletonId: 'standard.skeleton.profileA',
                trigger: { title: 'Service Bus queue, peek-lock', lldRef: '4 step 1', candidates: ['trigger.serviceBus.queue.peekLock'], status: 'done' },
                steps: [
                    { id: '2', title: 'Parse the invoice message', lldRef: '4 step 2', container: 'Try', candidates: ['action.parseJson'], status: 'done' },
                    { id: '3', title: 'Transform invoice to the partner format (Liquid)', lldRef: '4 step 3', container: 'Try', candidates: ['action.liquid'], status: 'done' },
                    { id: '3b', title: 'POST the invoice to the partner API (APIM)', lldRef: '4 step 3', container: 'Try', candidates: ['action.http'], status: 'done',
                        template: { why: 'Delivers the invoice; the message is completed only after this succeeds.', inputs: [{ name: 'partner invoice', kind: 'step', ref: '3' }, { name: 'access token', kind: 'missing', ref: 'Get_Partner_Token' }], outputs: ['status code'], onError: 'Retry 3 times, then dead-letter.', sources: ['4 step 3', '5', '7'] } },
                    { id: '4', title: 'Complete the message', lldRef: '4 step 4', container: 'Try', candidates: ['op.serviceBus.completeQueueMessageV2'], status: 'pending' },
                    { id: 'E1', title: 'Dead-letter the message', lldRef: '7 error matrix', container: 'Catch', candidates: ['op.serviceBus.deadLetterQueueMessageV2'], status: 'pending' },
                    { id: 'E2', title: 'Terminate the run as Failed', lldRef: '7', container: 'Catch', candidates: ['action.terminate'], status: 'pending' },
                ],
            }],
            components: [{ name: 'Partner Billing API', role: 'Receives the invoices', usedBy: ['wf-SolacetoPartner-Invoice'], how: 'POST through APIM', known: false, questionId: 'C1' }],
            openQuestions: [
                { id: 'C1', severity: 'BLOCKER', kind: 'component', component: 'Partner Billing API', question: 'How do the workflows call it, and what does it answer?' },
                { id: 'Q1', severity: 'MAJOR', question: 'Partner API resource path for invoice creation?', lldRef: '5', proposedDefault: '/invoices' },
                { id: 'Q2', severity: 'MAJOR', question: 'Which partner HTTP status codes are non-retryable (dead-letter immediately)?', lldRef: '7', proposedDefault: '400 to 499 are not retried: the partner refused the invoice, so the message is dead-lettered at once with reason PartnerRejected. 5xx, a timeout or no status code count as unavailable: 3 retries every 10 seconds, then dead-letter with reason PartnerUnavailable.' },
                { id: 'Q3', severity: 'MINOR', question: 'Concurrency for the queue trigger?', proposedDefault: '10 (catalog default)', answer: '10' },
            ],
            appSettings: ['Invoice-SourceQueue', 'Invoice-ApiBaseUrl', 'Invoice-ApiSubscriptionKey'], connections: ['connection.serviceBus'], modelId: 'claude-sonnet-4.5', at: Date.now(),
        },
        activeWorkflowIndex: 0,
        workflowJson: { definition: definition as never, kind: 'stateful' },
        triggerName: 'When_messages_are_available_in_a_queue_(peek-lock)',
        containers: [
            { id: '$root', label: 'Workflow (top level)', depth: 0, actions: ['Initialize_variables', 'Try', 'Catch'] },
            { id: 'Try', label: 'Try', depth: 1, owner: 'Try', ownerType: 'Scope', actions: ['Parse_Invoice_Message', 'Transform_Invoice_To_Partner', 'Post_Invoice_To_Partner_Api'] },
            { id: 'Catch', label: 'Catch', depth: 1, owner: 'Catch', ownerType: 'Scope', actions: [] },
        ],
        cursor: 'Try',
        steps: [
            { seq: 1, name: 'When_messages_are_available_in_a_queue_(peek-lock)', kind: 'trigger', mode: 'add', type: 'ServiceProvider', containerId: '', catalogId: 'trigger.serviceBus.queue.peekLock', tier: 'verifiedInRepo', lldRef: '4 step 1', stepRef: 'TRIGGER', title: 'Queue trigger', rationale: 'LLD 4 step 1; TRG-02 splitOn.', todos: [], assumptions: [], source: 'builder', edited: false, at: Date.now() - 300000 },
            { seq: 2, name: 'Parse_Invoice_Message', kind: 'action', mode: 'add', type: 'ParseJson', containerId: 'Try', catalogId: 'action.parseJson', tier: 'verifiedInRepo', lldRef: '4 step 2', stepRef: '2', title: 'Parse', rationale: 'LLD 4 step 2.', todos: [], assumptions: [], source: 'builder', edited: false, at: Date.now() - 240000 },
            { seq: 3, name: 'Transform_Invoice_To_Partner', kind: 'action', mode: 'add', type: 'Liquid', containerId: 'Try', catalogId: 'action.liquid', tier: 'verifiedInRepo', lldRef: '4 step 3', stepRef: '3', title: 'Liquid', rationale: 'LLD 4 step 3.', todos: [], assumptions: [], source: 'builder', edited: false, at: Date.now() - 180000 },
            { seq: 4, name: 'Post_Invoice_To_Partner_Api', kind: 'action', mode: 'add', type: 'Http', containerId: 'Try', catalogId: 'action.http', tier: 'verifiedInRepo', lldRef: '4 step 3', stepRef: '3b', title: 'POST', rationale: 'LLD 4 step 3; R6 retry.', todos: ['<TODO:partner path>'], assumptions: [], source: 'builder', edited: true, at: Date.now() - 60000 },
        ],
        decisions: [
            { at: Date.now() - 400000, action: 'accepted', subject: 'Skeleton standard.skeleton.profileA', detail: 'Workflow started from the catalog skeleton' },
            { at: Date.now() - 300000, action: 'accepted', subject: 'Trigger When_messages_are_available_in_a_queue_(peek-lock)', detail: 'primary; catalog trigger.serviceBus.queue.peekLock' },
            { at: Date.now() - 200000, action: 'answered', subject: 'Q3', detail: '10' },
            { at: Date.now() - 60000, action: 'accepted', subject: 'Action Post_Invoice_To_Partner_Api', detail: 'primary; catalog action.http; edited before accepting' },
        ],
        pending: { requestId: 'r9', recommendations: [complete, deadLetter], done: false, source: 'builder', at: Date.now() },
        issues: [
            { severity: 'warning', message: 'Catch has no Terminate action (HTTP workflows may use a Response instead)', target: 'Catch', rule: 'pattern.terminateInCatch' },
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
            { name: 'wf-get-partner-token', current: false, path: 'src/LogicApp/wf-get-partner-token', version: 1, unsaved: false, verdict: 'pass' },
            { name: 'wf-SolacetoPartner-Invoice', current: true, path: 'src/LogicApp/wf-SolacetoPartner-Invoice', version: 2, unsaved: true, verdict: 'needs-human' },
            { name: 'wf-partner-invoice-status', current: false, path: 'src/LogicApp/wf-partner-invoice-status', version: 3, unsaved: false },
        ],
    };
}

/** #designer: every card the designer draws — Condition, Switch, For each, Until, Try / Catch and a failure path. */
function designerScreen(s: SessionView): SessionView {
    const http = (uri: string, runAfter: Record<string, string[]> = {}) => ({ type: 'Http', inputs: { method: 'POST', uri }, runAfter });
    const definition = {
        $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
        contentVersion: '1.0.0.0',
        triggers: { manual: { type: 'Request', kind: 'Http', inputs: { schema: {} } } },
        actions: {
            Initialize_status: { type: 'InitializeVariable', inputs: { variables: [{ name: 'Status', type: 'string', value: 'received' }] }, runAfter: {} },
            Try: {
                type: 'Scope', runAfter: { Initialize_status: ['SUCCEEDED'] },
                actions: {
                    Parse_Order: { type: 'ParseJson', inputs: { content: '@triggerBody()', schema: {} }, runAfter: {} },
                    Check_Order_Type: {
                        type: 'If', expression: { and: [{ equals: ["@body('Parse_Order')?['channel']", 'B2B'] }] }, runAfter: { Parse_Order: ['SUCCEEDED'] },
                        actions: {
                            Transform_B2B_Order: { type: 'Liquid', kind: 'JsonToJson', inputs: { content: "@body('Parse_Order')", map: { source: 'LogicApp', name: 'Order-ToErp.liquid' } }, runAfter: {} },
                            Post_To_ERP: http("@{appsetting('Erp-BaseUrl')}/orders", { Transform_B2B_Order: ['SUCCEEDED'] }),
                        },
                        else: { actions: { Compose_Retail_Order: { type: 'Compose', inputs: "@body('Parse_Order')", runAfter: {} } } },
                    },
                    For_each_line: {
                        type: 'Foreach', foreach: "@body('Parse_Order')?['lines']", runAfter: { Check_Order_Type: ['SUCCEEDED'] },
                        actions: {
                            Route_By_Warehouse: {
                                type: 'Switch', expression: "@items('For_each_line')?['warehouse']", runAfter: {},
                                cases: {
                                    North: { case: 'N', actions: { Send_To_North: http("@{appsetting('North-Url')}/<TODO:path>") } },
                                    South: { case: 'S', actions: { Archive_South: { type: 'ServiceProvider', inputs: { parameters: {}, serviceProviderConfiguration: { connectionName: 'AzureBlob', operationId: 'uploadBlob', serviceProviderId: '/serviceProviders/AzureBlob' } }, runAfter: {} } } },
                                },
                                default: { actions: { Log_Unknown_Warehouse: { type: 'AppendToArrayVariable', inputs: { name: 'Unknown', value: "@items('For_each_line')" }, runAfter: {} } } },
                            },
                        },
                    },
                    Until_confirmed: {
                        type: 'Until', expression: "@equals(variables('Status'), 'confirmed')", limit: { count: 10, timeout: 'PT1H' }, runAfter: { For_each_line: ['SUCCEEDED'] },
                        actions: {
                            Get_Status: { type: 'Http', inputs: { method: 'GET', uri: "@{appsetting('Erp-BaseUrl')}/status" }, runAfter: {}, runtimeConfiguration: { staticResult: { name: 'Get_Status0', staticResultOptions: 'Enabled' } } },
                            Delay: { type: 'Wait', inputs: { interval: { count: 30, unit: 'Second' } }, runAfter: { Get_Status: ['SUCCEEDED'] } },
                        },
                    },
                    Respond_OK: { type: 'Response', kind: 'Http', inputs: { statusCode: 202 }, runAfter: { Until_confirmed: ['SUCCEEDED'] } },
                },
            },
            Catch: {
                type: 'Scope', runAfter: { Try: ['FAILED', 'TIMEDOUT'] }, description: 'Runs when Try fails or times out.',
                actions: {
                    Respond_Error: { type: 'Response', kind: 'Http', inputs: { statusCode: 500 }, runAfter: {}, description: 'Tell the caller the order was not processed.', runtimeConfiguration: { secureData: { properties: ['outputs'] } } },
                    Terminate_Run: { type: 'Terminate', inputs: { runStatus: 'Failed' }, runAfter: { Respond_Error: ['SUCCEEDED'] } },
                },
            },
        },
        outputs: {},
    };
    const c = (id: string, label: string, depth: number, actions: string[], owner?: string, ownerType?: string) => ({ id, label, depth, actions, ...(owner ? { owner, ownerType } : {}) });
    return {
        ...s, pending: undefined, triggerName: 'manual', cursor: 'Catch', steps: [], issues: [],
        settings: { ...s.settings, workflowName: 'wf-order-sync' },
        workflowJson: { ...s.workflowJson, definition },
        containers: [
            c('$root', 'Workflow (top level)', 0, ['Initialize_status', 'Try', 'Catch']),
            c('Try', 'Try', 1, ['Parse_Order', 'Check_Order_Type', 'For_each_line', 'Until_confirmed', 'Respond_OK'], 'Try', 'Scope'),
            c('Check_Order_Type', 'Check_Order_Type · True', 2, ['Transform_B2B_Order', 'Post_To_ERP'], 'Check_Order_Type', 'If'),
            c('Check_Order_Type#else', 'Check_Order_Type · False', 2, ['Compose_Retail_Order'], 'Check_Order_Type', 'If'),
            c('For_each_line', 'For_each_line', 2, ['Route_By_Warehouse'], 'For_each_line', 'Foreach'),
            c('Route_By_Warehouse#case:North', 'Route_By_Warehouse · North', 3, ['Send_To_North'], 'Route_By_Warehouse', 'Switch'),
            c('Route_By_Warehouse#case:South', 'Route_By_Warehouse · South', 3, ['Archive_South'], 'Route_By_Warehouse', 'Switch'),
            c('Route_By_Warehouse#default', 'Route_By_Warehouse · Default', 3, ['Log_Unknown_Warehouse'], 'Route_By_Warehouse', 'Switch'),
            c('Until_confirmed', 'Until_confirmed', 2, ['Get_Status', 'Delay'], 'Until_confirmed', 'Until'),
            c('Catch', 'Catch', 1, ['Respond_Error', 'Terminate_Run'], 'Catch', 'Scope'),
        ],
    };
}

/**
 * The host's editNode, simplified: replaces a trigger's or action's own definition (children and
 * runAfter kept when left out), renaming it in place (sibling runAfter and the containers follow).
 */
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
    if (!holder) { throw new Error(`"${name}" is no longer in the workflow`); }
    const h: O = holder;
    const cur = h[name] as O;
    const trigger = h === def.triggers;
    if (!trigger && !('runAfter' in next)) { next.runAfter = cur.runAfter ?? {}; }
    for (const k of ['actions', 'else', 'cases', 'default']) { if (next[k] === undefined && cur[k] !== undefined) { next[k] = cur[k]; } }
    if (target !== name && target in h) { throw new Error(`Names must be unique across the workflow — used twice: ${target}`); }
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
        const running = { id: 'a10', kind: 'recommend' as const, label: 'Recommend E1: Dead-letter the message', status: 'running' as const, startedAt: Date.now(), uses: recUses.slice(0, 7) };
        const tokRunning: TokenCallView = { ...recCall('t7', 'Recommend E1: Dead-letter the message', 0, 2100, false, 0), status: 'running', endedAt: undefined, outputTokens: undefined, cacheWriteTokens: undefined, costUsd: undefined, startedAt: Date.now() };
        s = { ...s, pending: undefined, busy: { kind: 'recommend', text: 'Claude Opus 5.5 (Anthropic Claude) is applying 7 skill reads (3 catalog shapes) — ≈16,300 prompt tokens, 68% cacheable…', startedAt: Date.now() }, skillUsage: { ...s.skillUsage, runningId: 'a10', activities: [running, ...s.skillUsage.activities] }, tokenUsage: { ...s.tokenUsage, runningId: 't7', calls: [tokRunning, ...s.tokenUsage.calls] } };
    }
    if (screen === 'saved') { s = { ...s, pending: undefined, saved: { workflowPath: 'src/LogicApp/wf-SolacetoPartner-Invoice/workflow.json', reportPath: 'src/LogicApp/GENERATION-REPORT-wf-SolacetoPartner-Invoice.md', created: ['src/LogicApp/wf-SolacetoPartner-Invoice/workflow.json', 'src/LogicApp/GENERATION-REPORT-wf-SolacetoPartner-Invoice.md'], skipped: ['src/LogicApp/host.json'], at: Date.now(), version: 2, archived: 'src/LogicApp.versions/wf-SolacetoPartner-Invoice/v1' } }; }
    if (screen === 'parallel') {
        // Fan-out after Parse (transform + post ∥ archive), the next step joins both branches.
        const d = JSON.parse(JSON.stringify(s.workflowJson.definition));
        d.actions.Try.actions.Archive_Invoice_To_Blob = { type: 'ServiceProvider', inputs: { parameters: { containerName: "@appsetting('Invoice-ArchiveContainer')", blobName: "@{triggerBody()?['messageId']}.json", content: "@triggerBody()?['contentData']" }, serviceProviderConfiguration: { connectionName: 'AzureBlob', operationId: 'uploadBlob', serviceProviderId: '/serviceProviders/AzureBlob' } }, runAfter: { Parse_Invoice_Message: ['SUCCEEDED'] } };
        const join: Recommendation = { ...complete, id: 'rp-0', title: 'Complete the message after both branches', placement: { mode: 'join', with: ['Post_Invoice_To_Partner_Api', 'Archive_Invoice_To_Blob'] },
            previewWiring: { Complete_the_message_in_a_queue: { Post_Invoice_To_Partner_Api: ['SUCCEEDED'], Archive_Invoice_To_Blob: ['SUCCEEDED'] } } };
        s = { ...s, workflowJson: { ...s.workflowJson, definition: d },
            containers: s.containers.map(c => (c.id === 'Try' ? { ...c, actions: ['Parse_Invoice_Message', 'Transform_Invoice_To_Partner', 'Archive_Invoice_To_Blob', 'Post_Invoice_To_Partner_Api'], openEnds: ['Archive_Invoice_To_Blob', 'Post_Invoice_To_Partner_Api'] } : c)),
            pending: { requestId: 'rp', recommendations: [join], done: false, source: 'builder', at: Date.now() } };
    }
    if (screen === 'auto') {
        // A full auto build half-way: one workflow saved, the second being built.
        s = { ...s, pending: undefined, now: Date.now(),
            busy: { kind: 'recommend', text: 'Claude Sonnet (latest) (Claude (signed in on this computer)) is applying 15 skill reads (9 catalog shapes) — ≈20,873 prompt tokens, 55% cacheable…', startedAt: Date.now() - 21_000,
                steps: [{ id: '4', title: 'Complete the message' }, { id: 'E1', title: 'Dead-letter the message with the reason of the failed step' }] },
            settings: { ...s.settings, buildMode: 'auto' },
            autoRun: { running: true, total: 2, index: 1, workflow: 'wf-SolacetoPartner-Invoice', step: 4, startedAt: Date.now() - 90_000, live: { done: 4, total: 7, phase: 'build' },
                results: [
                    { workflow: 'wf-get-partner-token', profile: 'B', steps: 5, todos: 1, errors: 0, saved: 'src/LogicApp/wf-get-partner-token/workflow.json', report: 'src/LogicApp/GENERATION-REPORT-wf-get-partner-token.md' },
                    { workflow: 'wf-SolacetoPartner-Invoice', profile: 'A', steps: 4, todos: 1, errors: 0 },
                ] } };
    }
    if (screen === 'opened') {
        // Another workflow of the project opened on the canvas from the switcher.
        s = { ...s, pending: undefined, settings: { ...s.settings, workflowName: 'wf-partner-invoice-status' },
            projectWorkflows: s.projectWorkflows.map(w => ({ ...w, current: w.name === 'wf-partner-invoice-status' })),
            saved: { workflowPath: 'src/LogicApp/wf-partner-invoice-status/workflow.json', reportPath: 'src/LogicApp/GENERATION-REPORT-wf-partner-invoice-status.md', created: [], skipped: [], at: Date.now(), version: 3, opened: true } };
    }
    if (screen === 'learnwf') {
        // The engineer pasted the actual workflow with "Learn from it": pushed to a review branch.
        s = { ...s, pending: undefined, learning: { ...s.learning, fromWorkflow: {
            workflow: 'wf-SolacetoPartner-Invoice', running: false, startedAt: Date.now() - 95_000, endedAt: Date.now() - 2_000, signals: 2,
            proposals: [
                { title: 'Service Bus complete: use completeQueueMessageV2 with the lock token from the trigger', status: 'applied' },
                { title: 'HTTP to APIM: retry policy exponential, 4 attempts (the R6 default)', status: 'no-change', statusReason: 'Value specific to one integration — no change.' },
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
            hub: { ...s.learning.hub, kind: 'github', label: 'github.com/contoso/integration-skills (main)', via: 'vscode', account: 'octo-dev' },
            policy: { ...s.learning.policy!, builtIn: true },
            agent: { ...s.learning.agent, lastRun: { ...s.learning.agent.lastRun!, release: undefined, batchesAnalyzed: 6, proposals: [], usage: { calls: 0, promptChars: 0 }, harness: { judgeCalibration: `not calibrated — ${calibration}` },
                clusters: [...judged, sig('catalog-drift', 'Users set "inputs.retryPolicy" on action.http', 1, 'support 1 < 3'), sig('catalog-drift', 'Users set "inputs.headers" on action.http', 3, '1 user(s) < 2')] } } } };
    }
    if (screen === 'designer') { s = designerScreen(s); }
    if (screen === 'done') { s = { ...s, pending: { requestId: 'rd', recommendations: [], done: true, doneReason: 'Every LLD step is implemented and Catch dead-letters and terminates as the error matrix requires.', source: 'builder', at: Date.now() } }; }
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
        if (method === 'removeSteps') { ((window as unknown as { __removed?: unknown[] }).__removed ??= []).push(params); }
        if (method === 'editNode') {
            const r = mockEditNode(s, params);
            s = r.s;
            // Like the host: the answer first, the new state a moment later.
            setTimeout(() => push(s), 16);
            return { name: r.name };
        }
        if (method === 'addNodes') { return { names: [String(params.name || 'Pasted_Action')] }; }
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
                saved: w?.unsaved ? undefined : { workflowPath: `${w?.path ?? name}/workflow.json`, reportPath: `src/LogicApp/GENERATION-REPORT-${name}.md`, created: [], skipped: [], at: Date.now(), version: w?.version ?? 1, opened: true } };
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
                    { name: rec.title, current: true, workflowJson: s.workflowJson, containers: s.containers, triggerName: s.triggerName, steps: s.steps, saved: { workflowPath: `src/LogicApp/${rec.title}/workflow.json`, reportPath: '', created: [], skipped: [], at: Date.now(), version: 2 }, judges: s.learning.judges },
                    { name: 'wf-CRM-Customer-Retry', current: false, workflowJson: s.workflowJson, containers: s.containers, triggerName: s.triggerName, steps: s.steps.slice(0, 2) },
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
