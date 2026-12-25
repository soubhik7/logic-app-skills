/**
 * Data model of the shared learning loop:
 *   observations (what users did with each recommendation) → clusters (repeated signals across users)
 *   → proposals (the agent's constrained skill edits) → gate (evals) → release (new skills version).
 */
import { VALIDATE_SKILL } from './domain';

// ── Observations (written by every client, sanitised — LRN-03) ──────────────

export type Outcome = 'accepted' | 'alternative' | 'edited' | 'skipped' | 'refined' | 'removed';

export interface DecisionEvent {
    kind: 'decision';
    at: number;
    outcome: Outcome;
    stepKind: 'trigger' | 'action';
    /** Catalog entry of the recommendation the user acted on. */
    catalogId?: string;
    /** Catalog entry of the primary recommendation (differs when an alternative was taken). */
    primaryCatalogId?: string;
    tier?: string;
    type?: string;
    operationId?: string;
    skillRules: string[];
    /** Grounding warnings the host attached (type / operationId mismatch, unknown id…). */
    warnings: string[];
    /** JSON paths the user changed before accepting, with the value they kept (sanitised). */
    edits?: Array<{ path: string; change: 'added' | 'changed' | 'removed'; value?: unknown }>;
    /** Accepted definition (sanitised) — only for edited or ungrounded steps. */
    acceptedShape?: unknown;
    /** Refine feedback / skip reason (sanitised). */
    note?: string;
    title?: string;
}

export interface BuildEvent {
    kind: 'build';
    at: number;
    steps: number;
    edited: number;
    ungrounded: number;
    todos: number;
    /** Validator findings on the saved workflow (rule id + message, sanitised). */
    issues: Array<{ severity: string; rule?: string; message: string }>;
    /** Judge verdicts (quality-judging): failed criteria ids per judge. */
    judges?: Array<{ judge: string; verdict: string; failed: string[] }>;
}

export interface GapEvent {
    kind: 'gap';
    at: number;
    /** A catalog search with no hit (chat /catalog), sanitised. */
    query: string;
}

export type ObservationEvent = DecisionEvent | BuildEvent | GapEvent;

export interface ObservationBatch {
    schemaVersion: 1;
    id: string;
    /** Random per-installation id (never a user identity); distinct ids = distinct users. */
    installId: string;
    extensionVersion: string;
    skillsVersion: string;
    skillsTreeHash?: string;
    provider: string;
    model: string;
    profile?: string;
    createdAt: string;
    events: ObservationEvent[];
}

// ── Policy (owned by the skills owners, lives in the hub: learning/policy.json) ──

export type Risk = 'low' | 'medium' | 'high';

export interface LearningPolicy {
    schemaVersion: 1;
    /** auto: the agent publishes a change once every eval passes. owner: it opens a proposal for the owners. */
    approval: 'auto' | 'owner';
    /** Observations that must back a signal before the agent acts on it. */
    minSupport: number;
    /** Distinct installations behind those observations (one user can never force a change). */
    minDistinctUsers: number;
    maxChangesPerRun: number;
    /** Highest risk the agent may publish without an owner. */
    maxAutoRisk: Risk;
    allowedOperations: string[];
    /** Skills (globs) the agent may never change. */
    protectedSkills: string[];
    /** any-client: whichever client holds the hub lease runs the agent. none: only CI / an owner runs it. */
    runner: 'any-client' | 'none';
    /** New observation batches before the next run. */
    runEveryBatches: number;
    minMinutesBetweenRuns: number;
    observationRetentionDays: number;
    /** Roll a learned change back when it makes outcomes worse. */
    rollbackOnRegression: boolean;
    /** Per-installation cap on batches counted per day (flood protection). */
    maxBatchesPerUserPerDay: number;
    /**
     * Golden cases a named person signed off (evals/golden, goldenCases.ts) before a learned change may
     * publish itself. With fewer, every passing change waits for a skill owner: the gate can only prove
     * "no regression" against unreviewed cases, not "better".
     */
    minReviewedGolden: number;
    /**
     * How much learned changes may add to the build prompts, in percent, all learned releases together since a
     * person last released the skills (promptBudget.ts). What the skills say costs tokens on every step of every
     * build; beyond the limit a lesson has to replace text instead of adding to it. 0 = learned text never adds.
     */
    maxPromptGrowthPct: number;
    /** Times the agent may correct a proposal the checks refused, told why, before the signal is left alone (0-3). */
    maxRepairs: number;
}

export const DEFAULT_POLICY: LearningPolicy = {
    schemaVersion: 1,
    approval: 'auto',
    minSupport: 3,
    minDistinctUsers: 2,
    maxChangesPerRun: 3,
    maxAutoRisk: 'medium',
    allowedOperations: ['catalog.setField', 'catalog.addEntry', 'rules.addRule', 'rules.editRule', 'rules.addNote', 'rules.addDecisionRow', 'rules.addAntiPattern', 'evals.addActivation', 'release.revert'],
    protectedSkills: ['governance-*', 'quality-gates', VALIDATE_SKILL],
    runner: 'any-client',
    runEveryBatches: 3,
    minMinutesBetweenRuns: 30,
    observationRetentionDays: 180,
    rollbackOnRegression: true,
    maxBatchesPerUserPerDay: 20,
    minReviewedGolden: 5,
    maxPromptGrowthPct: 3,
    maxRepairs: 1,
};

// ── Clusters (deterministic analysis) ───────────────────────────────────────

export type ClusterKind = 'catalog-drift' | 'catalog-rejected' | 'catalog-gap' | 'grounding' | 'rule-finding' | 'judge-finding' | 'regression';

export interface ClusterEvidence {
    batchId: string;
    installId: string;
    at: number;
    skillsVersion: string;
    summary: string;
    detail?: unknown;
}

export interface Cluster {
    /** Stable key, e.g. "catalog-drift:action.http:inputs.retryPolicy". */
    key: string;
    kind: ClusterKind;
    /** Catalog entry or skill the signal points at. */
    target: { catalogId?: string; skill?: string; ruleId?: string; path?: string; release?: string };
    title: string;
    support: number;
    distinctUsers: number;
    /** Share of the target's observations that carry the signal (0..1). */
    rate: number;
    /** The value users converged on (catalog drift). */
    consensus?: unknown;
    evidence: ClusterEvidence[];
}

// ── Proposals ───────────────────────────────────────────────────────────────

export type Operation =
    | { op: 'catalog.setField'; id: string; path: string; value: unknown; reason?: string }
    | { op: 'catalog.addEntry'; file: string; entry: Record<string, unknown>; reason?: string }
    | { op: 'rules.addRule'; skill: string; level: string; text: string; why?: string; reason?: string }
    | { op: 'rules.editRule'; skill: string; id: string; text?: string; why?: string; reason?: string }
    | { op: 'rules.addNote'; skill: string; at?: string; text: string; reason?: string }
    | { op: 'rules.addDecisionRow'; skill: string; table: string; row: Record<string, unknown>; reason?: string }
    | { op: 'rules.addAntiPattern'; skill: string; row: Record<string, unknown>; reason?: string }
    | { op: 'evals.addActivation'; skill: string; kind: 'should' | 'should_not'; prompt: string; belongsTo?: string; reason?: string }
    | { op: 'release.revert'; release: string; reason?: string };

export interface ProposalDraft {
    decision: 'change' | 'no-change';
    title: string;
    problem: string;
    rationale: string;
    risk: Risk;
    operations: Operation[];
}

export interface GateCheck {
    id: string;
    title: string;
    passed: boolean;
    /** Findings the candidate introduced (absent in the baseline). */
    regressions: string[];
    detail?: string;
    /** What the candidate made better (golden rebuild), shown next to the regressions. */
    improvements?: string[];
}

/** Golden rebuild totals (goldenRebuild.ts CaseMetrics + case counts): the before / after numbers of a change. */
export interface GoldenTotals {
    cases: number;
    reviewed: number;
    nodes: number;
    assembled: number;
    assembledPct: number;
    structuralMatchPct: number;
    valueMatchPct: number;
    inventedLiterals: number;
    todos: number;
    validatorErrors: number;
    catalogFindings: number;
}

export interface GateResult {
    passed: boolean;
    checks: GateCheck[];
    changedFiles: string[];
    /** Golden rebuild with the current skills (before) and the candidate (after). */
    golden?: { before: GoldenTotals; after: GoldenTotals; summary: string; improvements: number; regressions: number };
    /** Characters of the prompts that build the golden workflows (without the design), per kind of prompt. */
    prompts?: PromptEffect;
}

/** What a change does to the size of the build prompts (promptBudget.ts): kind of prompt → characters. */
export interface PromptEffect { before: Record<string, number>; after: Record<string, number>; growthPct: number; summary: string }

export type ProposalStatus = 'applied' | 'pending-owner' | 'rejected-by-policy' | 'rejected-by-gate' | 'no-change' | 'error';

export interface ProposalRecord {
    proposal: string;
    type: 'LEARNED';
    createdBy: 'learning-agent';
    createdAt: string;
    model: string;
    status: ProposalStatus;
    statusReason?: string;
    cluster: Omit<Cluster, 'evidence'> & { evidence: Array<Omit<ClusterEvidence, 'detail'>> };
    draft?: ProposalDraft;
    gate?: GateResult;
    /** Earlier answers of the model in this run, and why the checks refused them (policy.maxRepairs). */
    refused?: Array<{ operations: Operation[]; reason: string }>;
    release?: string;
    /** GitHub hub: the pull request that carries the change. */
    pullRequest?: string;
}

// ── Releases ────────────────────────────────────────────────────────────────

export interface ReleaseRecord {
    version: string;
    parent: string;
    createdAt: string;
    createdBy: 'learning-agent';
    proposals: string[];
    /** Every changed governed file with its content before the change (null = new file) — enables rollback. */
    files: Array<{ path: string; before: string | null; afterHash: string }>;
    /** Catalog ids / skills the change touched — the regression watch compares outcomes on these. */
    targets: string[];
    revertOf?: string;
    /** Golden rebuild before and after the release (the measured effect of the change). */
    golden?: { before: GoldenTotals; after: GoldenTotals; summary: string };
    /** What the release added to the build prompts: learned releases share one allowance (policy.maxPromptGrowthPct). */
    prompts?: PromptEffect;
}

// ── Learner run report ──────────────────────────────────────────────────────

export interface LearningRunReport {
    runId: string;
    startedAt: string;
    endedAt: string;
    runner: string;
    model: string;
    skillsVersion: string;
    batchesAnalyzed: number;
    newBatches: number;
    clusters: Array<Pick<Cluster, 'key' | 'kind' | 'title' | 'support' | 'distinctUsers' | 'rate'> & {
        eligible: boolean;
        reason?: string;
        /** Eligible, but over the run's limit (maxChangesPerRun): the next run takes it. */
        deferred?: boolean;
        /** Users keep running into it and no skill edit can help: who has to act instead. */
        owner?: 'code' | 'skill-owners';
    }>;
    proposals: Array<{ proposal: string; title: string; status: ProposalStatus; statusReason?: string }>;
    release?: string;
    pullRequest?: string;
    /** Review branch the change was pushed to (merged by the skill owners, never by the run). */
    branch?: string;
    /** Version the change publishes once it is merged. */
    version?: string;
    note?: string;
    /** Learned from one engineer's own workflow (not from the shared observations). */
    directed?: boolean;
    /** What the run could trust: reviewed golden cases and the judge calibration (JDG-06). */
    harness?: { goldenCases: number; reviewedGolden: number; staleGolden: number; judgeCalibration: string; golden?: string; prompts?: string };
    /** What the run itself cost. */
    usage?: LearningUsage;
    error?: string;
}

/** AI use of one learning run. Tokens are there when the engine reports them; characters always are. */
export interface LearningUsage {
    calls: number;
    /** Calls that ended in an error. */
    failed: number;
    /** Proposals the model corrected after a refusal. */
    repairs: number;
    promptChars: number;
    inputTokens?: number;
    outputTokens?: number;
    /** Input tokens the provider served from its cache. */
    cachedTokens?: number;
}

export interface LearnerState {
    schemaVersion: 1;
    /** Observation batch files already counted for a run trigger. */
    processed: string[];
    lastRunAt?: string;
    /**
     * Cluster key → what happened the last time (so a signal is not re-proposed every run). `reason`: why it was
     * refused, told to the model when the signal comes back. `tries`: runs in a row that ended in an error.
     */
    handled: Record<string, { status: ProposalStatus; proposal: string; skillsVersion: string; support: number; at: string; reason?: string; tries?: number }>;
    /** Signals the last run left for the next one: over its limit, or stopped by an error. */
    open?: number;
}
