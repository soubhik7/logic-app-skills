/**
 * Types shared by the extension host and the webview (imported by both builds).
 * The host owns the session; the webview renders `SessionView` snapshots and sends API calls.
 */
import type { StepTemplate } from './stepTemplate';

/** An application profile id as the skills define it (catalog standard.profiles), e.g. "A" or "B". */
export type Profile = string;
/** 'auto' = the AI decides per workflow from the LLD; otherwise a profile id that applies to every workflow. */
export type ProfileChoice = 'auto' | Profile;
/** 'step' = the engineer decides every step; 'auto' = every workflow is built and saved without stopping. */
export type BuildMode = 'step' | 'auto';
export type DocRole = 'lld' | 'supporting';
export type StepStatus = 'pending' | 'done' | 'skipped';
export type Confidence = 'high' | 'medium' | 'low';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };
export type JsonObj = { [k: string]: JsonValue };

export interface SkillsView {
    ok: boolean;
    root: string;
    /** managed = the read-only, hash-verified copy synced from the shared skills hub. */
    source: 'setting' | 'workspace' | 'bundled' | 'managed';
    version: string;
    skillCount: number;
    entryCount: number;
    triggerCount: number;
    actionCount: number;
    error?: string;
    /** The application profiles the skills define (empty when the skills are not loaded). */
    profiles?: ProfileView[];
}

export interface ProfileView {
    id: string;
    /** One line from the skills: triggers · scopes · logging. */
    summary: string;
    /** How the profile builds, from the skills (tooltip) — without the reference-app rows. */
    aspects: Record<string, string>;
}

/** Full auto build: progress and what came out of each workflow. */
/** The AI use of one workflow build. `extra` = requests that repeated, repaired or corrected an earlier answer. */
export interface BuildUsageView { requests: number; extra: number; localHits: number; inputTokens: number; outputTokens: number }

export interface AutoRunView {
    running: boolean;
    total: number;
    /** Position (0-based) of the workflow being built. */
    index: number;
    workflow?: string;
    /** Steps accepted in the current workflow. */
    step: number;
    /** One row per workflow started: saved = workspace-relative workflow.json; stopped = why it was not finished. */
    /**
     * unverified = accepted steps not built on a verifiedInRepo / coreWdl catalog entry (the report's UNVERIFIED
     * list: what a person checks first at Gate B); skipped = outline items left out because no catalog entry fits.
     * usage = what building the workflow took (recommendations, repairs and corrections; not the analysis or judges).
     */
    results: Array<{ workflow: string; profile?: string; steps: number; todos: number; errors: number; warnings?: number; unverified?: number; skipped?: number; saved?: string; report?: string; stopped?: string; usage?: BuildUsageView }>;
    startedAt: number;
    endedAt?: number;
    stoppedReason?: string;
    /** Where the workflow being built is now; only while running (made for each view). */
    live?: {
        /** Outline items decided (the trigger is one), of all. Items added while building count too. */
        done: number;
        total: number;
        phase: 'build' | 'save' | 'judge';
    };
}

export interface ModelView {
    id: string;
    name: string;
    family: string;
    vendor: string;
    maxInputTokens: number;
}

// ── AI engines (same set as the Liquid Template Debugger) ───────────────────

export type ProviderId = 'copilot' | 'claude' | 'claude-cli' | 'watsonx' | 'bob' | 'gemini';

export interface ProviderStatusView {
    id: ProviderId;
    label: string;
    needsKey: boolean;
    /** Copilot: models available. Claude Code: installed, with a sign-in that may be used. Others: a key is stored (and, for watsonx, a project id). */
    configured: boolean;
}

export interface AiView {
    provider: ProviderId;
    /** Selected model id for the active provider ('' = provider default / not chosen). */
    model: string;
    modelLabel: string;
    /** True when the active provider can be called (configured and a model is known). */
    ready: boolean;
    /** Why it is not ready (shown in the UI). */
    reason?: string;
    providers: ProviderStatusView[];
    /** Cached model list of the active provider (refreshed from Settings). */
    models: ModelView[];
    modelByProvider: Partial<Record<ProviderId, string>>;
    watsonx: { projectId: string; region: string; regions: string[] };
    /** IBM Bob: the team a key with Scope = General runs under ('' = none, an Inference key). */
    bob: { teamId: string };
    /** Claude Code on this machine, as last checked ('unknown' until its settings page is opened or it is the active engine). */
    claudeCli: ClaudeCliView;
}

export interface ClaudeCliView {
    state: 'unknown' | 'missing' | 'signedOut' | 'planBlocked' | 'ready';
    /** What the sign-in is billed to; never who is signed in. */
    account?: 'plan' | 'api' | 'cloud';
    /** Name of the claude.ai plan, e.g. 'pro'. */
    plan?: string;
}

// ── UI preferences (theme, accent, language) ────────────────────────────────

export type ThemeId = 'auto' | 'dark' | 'midnight' | 'dark-cool' | 'dark-warm' | 'glass-dark' | 'light' | 'light-cool' | 'light-warm' | 'glass-light' | 'light-studio' | 'dark-studio';
export type LanguageCode = 'en' | 'zh-CN' | 'zh-TW' | 'es' | 'fr' | 'de' | 'ja' | 'ko' | 'pt-BR' | 'ar';

export interface UiPrefs {
    theme: ThemeId;
    /** Preset accent id (indigo, violet, …) or a custom "#rrggbb". */
    accent: string;
    /** 'auto' follows VS Code's display language. */
    language: LanguageCode | 'auto';
}

// ── Live skills usage tracker ───────────────────────────────────────────────

export interface SkillUseView {
    skill: string;
    /** File relative to the skills root, e.g. logicapps-catalog/assets/catalog/triggers.json */
    file: string;
    /** Entry id, rule set or decision table used from that file. */
    item?: string;
    purpose: string;
    at: number;
}

export interface SkillActivityView {
    id: string;
    kind: 'analyze' | 'recommend' | 'checks' | 'save' | 'start' | 'chat' | 'tool' | 'judge';
    label: string;
    status: 'running' | 'done' | 'error' | 'cancelled';
    startedAt: number;
    endedAt?: number;
    detail?: string;
    uses: SkillUseView[];
}

/** One governed skill's grade: content quality combined with how well it worked in real builds. */
export interface SkillGradeView {
    skill: string;
    title?: string;
    grade: 'A' | 'B' | 'C' | 'D' | 'F';
    /** 0–100, combined. */
    score: number;
    /** 0–100 from the skill's own content (status, evals, rules, entry verification). */
    quality: number;
    /** 0–100 from build outcomes; absent without evidence. */
    effectiveness?: number;
    /** Decisions and judge findings counted. */
    evidence: number;
    outcomes: Partial<Record<'accepted' | 'alternative' | 'edited' | 'refined' | 'skipped' | 'removed' | 'judgePass' | 'judgeFail', number>>;
    /** Why the quality is not 100 (English; shown as is). */
    notes: string[];
}

export interface SkillUsageView {
    /** Newest first. */
    activities: SkillActivityView[];
    /** Totals per skill, most recently used first. */
    skills: Array<{
        skill: string;
        count: number;
        lastAt: number;
        files: Array<{ file: string; count: number; lastAt: number; items: Array<{ item: string; count: number }> }>;
    }>;
    runningId?: string;
    totalReads: number;
    /** This build session, live: what went into an AI request (prompts, @logicapp chat, Copilot agent tools). */
    seen: {
        /** Distinct governed skills whose rules, tables or entries the AI received. */
        skills: string[];
        /** Distinct catalog entries whose shape the AI received. */
        entries: number;
        /** Read in total in this session, local checks included. */
        readSkills: number;
        readEntries: number;
    };
}

/** One prompt section of an AI call, e.g. governance rules, routed skills, workflow JSON. */
export interface TokenSectionView {
    /** Stable id for known sections (UI translates it), e.g. 'governance', 'workflowJson'; 'other' otherwise; 'whole' for a prompt with no section headers at all. */
    id: string;
    /** English title as it appears in the prompt. */
    title: string;
    chars: number;
    tokens: number;
    /** Part of the stable (provider-cacheable) prefix. */
    stable: boolean;
}

export type TokenCallKind = 'analyze' | 'recommend' | 'judge' | 'chat' | 'learning' | 'describe';

/** One AI call as the live token tracker shows it. */
export interface TokenCallView {
    id: string;
    kind: TokenCallKind;
    label: string;
    provider: string;
    model: string;
    status: 'running' | 'done' | 'error' | 'cancelled';
    startedAt: number;
    endedAt?: number;
    /** Answered from the local response cache — nothing was sent. */
    fromCache?: boolean;
    promptChars: number;
    /** Characters of the stable (cacheable) prefix. */
    stableChars: number;
    /** Prompt tokens: the provider's count, Copilot's tokenizer, or an estimate (chars / 3). */
    inputTokens: number;
    outputTokens?: number;
    /** Prompt tokens served from the provider's prompt cache (Claude, Gemini). */
    cacheReadTokens?: number;
    /** Prompt tokens written to the provider's prompt cache (Claude). */
    cacheWriteTokens?: number;
    /** Where the numbers come from. */
    source: 'provider' | 'tokenizer' | 'estimate';
    lldMode?: 'full' | 'relevant';
    /** What the call is for within its kind (e.g. recommend, recommend-plan, repair-step): only one-step recommendations feed the forecast. */
    purpose?: string;
    sections: TokenSectionView[];
    detail?: string;
    /** USD for this call (undefined = no price known for the model). */
    costUsd?: number;
    priceBasis?: TokenPriceBasis;
    /** The model that answered, when `model` is a short name the engine resolves itself ("sonnet"). */
    answeredBy?: string;
}

/**
 * 'api' = the provider's API list price; 'apiEquivalent' = what the same tokens cost at API list
 * prices (GitHub Copilot bills by plan); 'custom' = logicAppBuilder.tokens.prices;
 * 'request' = logicAppBuilder.tokens.copilotRequestPrice per request; 'reported' = the engine's own
 * figure (Claude Code: at API list prices; IBM Bob: Bobcoins).
 */
export type TokenPriceBasis = 'api' | 'apiEquivalent' | 'custom' | 'request' | 'reported';

export interface TokenTotalsView {
    /** Requests actually sent to an AI engine. */
    requests: number;
    /** Requests answered by the local response cache instead. */
    localHits: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    /** Prompt tokens not sent thanks to the local response cache (estimate). */
    savedTokens: number;
    /** Some numbers are estimates (the engine reported no usage). */
    estimated: boolean;
    /** USD of the priced calls. */
    costUsd: number;
    /** USD the local response cache avoided (estimate, priced calls only). */
    savedUsd: number;
    /** Sent calls with no known price (their cost is not in costUsd). */
    unpricedCalls: number;
    /** Local-cache hits with no known price (their saving is not in savedUsd); absent in older records. */
    unpricedHits?: number;
}

/** Forecast for the active engine, like Copilot Chat's context meter plus the rest of the build. */
export interface TokenForecastView {
    provider: string;
    model: string;
    /** The model behind a short name ("sonnet"), from the latest call. */
    answeredBy?: string;
    /** The dollars are what the engine reported for the latest steps, not tokens × price. */
    reportedCost?: boolean;
    /** The model's input context window in tokens, when known. */
    contextWindow?: number;
    /** The next recommend call, from the latest recommend calls of this build. */
    next?: { tokens: number; outputTokens: number; costUsd?: number; cachedShare: number };
    /** Outline items still to build (+1 for the final completeness check). */
    remainingSteps: number;
    remaining?: { tokens: number; outputTokens: number; costUsd?: number };
    /** Spent in this session so far + the remaining forecast. */
    total?: { tokens: number; costUsd?: number };
    price?: { input: number; output: number; cacheRead: number; basis: TokenPriceBasis; key: string; asOf: string };
    /** Per-request price (Copilot premium requests), when configured. */
    requestPriceUsd?: number;
    /** True when the forecast assumes the provider serves the stable prefix from its cache. */
    assumesPrefixCache: boolean;
}

/** One build session in the token history (the current one is included, flagged `current`). */
export interface TokenSessionView {
    id: string;
    sessionId: string;
    /** Workflow / LLD the session built. */
    title: string;
    project?: string;
    workspace?: string;
    startedAt: number;
    endedAt?: number;
    current?: boolean;
    /** Why it was closed: a new build session, Clear in the tracker, or found from an earlier window. */
    endedBy?: 'new-session' | 'cleared' | 'restored';
    totals: TokenTotalsView;
    /** "provider/model" of every engine used. */
    engines: string[];
    calls: number;
    skillsSeen?: number;
    entriesSeen?: number;
    steps?: number;
    /** A snapshot of this session is kept in this workspace: it can be opened (view only, not stored in the history). */
    snapshot?: boolean;
}

/** One workflow of an earlier session, as it was when the session ended. */
export interface SessionReplayWorkflow {
    name: string;
    workflowJson: { definition: JsonObj; kind: string };
    containers: ContainerView[];
    triggerName?: string;
    steps: AcceptedStep[];
    saved?: SavedView;
    judges?: JudgeView[];
    /** It was on the canvas when the session ended. */
    current: boolean;
}

/** An earlier build session, opened read-only from the token history (or the sidebar). */
export interface SessionReplayView {
    sessionId: string;
    title: string;
    project?: string;
    workspace?: string;
    savedAt: number;
    settings: SettingsView;
    documents: DocView[];
    analysis?: Analysis;
    workflows: SessionReplayWorkflow[];
    decisions: DecisionEntry[];
    skillsSeen: string[];
    /** Its token numbers, from the history. */
    record?: TokenSessionView;
}

export interface TokenHistoryView {
    /** Newest first; the current session first. */
    sessions: TokenSessionView[];
    /** Every session, the current one included. */
    allTime: TokenTotalsView;
    since?: number;
}

export interface TokenUsageView {
    /** The current build session (token counts start at zero with every new session). */
    session?: { id: string; startedAt: number };
    history?: TokenHistoryView;
    /** Newest first. */
    calls: TokenCallView[];
    runningId?: string;
    totals: TokenTotalsView;
    byKind: Array<{ kind: TokenCallKind; requests: number; localHits: number; inputTokens: number; outputTokens: number; costUsd: number }>;
    forecast?: TokenForecastView;
}

export interface DocView {
    id: string;
    name: string;
    role: DocRole;
    chars: number;
    /** Redacted personal-data values per category (never the values). */
    redactions: Record<string, number>;
    redactedTotal: number;
    preview: string;
    sha256: string;
    /** Format it was read from ("Word", "draw.io", "picture", "PDF", …). */
    source?: string;
    /** What the AI calls this document ("Document 2 (LLD, Word)"): its file name is never sent. */
    aiLabel?: string;
    /** What was read from it and what was skipped (pictures described, pictures not read, …). */
    notes?: string[];
    /** A sample the user attached for a component ("Sample — <component>"). */
    sampleFor?: string;
}

export interface OutlineStep {
    id: string;
    title: string;
    lldRef?: string;
    container?: string;
    candidates: string[];
    notes?: string;
    status: StepStatus;
    /**
     * Earlier step ids (or "TRIGGER") this step needs — from the LLD. Absent = the previous step
     * (plain sequence). Steps with the same dependsOn that do not depend on each other can run
     * in parallel (pattern P1).
     */
    dependsOn?: string[];
    /** The LLD changed in a section this step comes from (why) — review it; accepted work is kept. */
    stale?: string;
    /** Only in the outline for the action it built: a new analysis no longer lists it. Left out when the build starts again. */
    kept?: boolean;
    /** What the analysis wrote down about the step: why, inputs, outputs, error handling, LLD sections. */
    template?: StepTemplate;
}

export interface OutlineWorkflow {
    name: string;
    title?: string;
    summary?: string;
    lldRef?: string;
    trigger: { title: string; lldRef?: string; candidates: string[]; status: StepStatus; template?: StepTemplate };
    steps: OutlineStep[];
    /** The engineer has read and approved this workflow's step templates (a new analysis asks again). */
    templatesApproved?: boolean;
    /** 'named' = the documents name this workflow; 'implied' = the AI added it (e.g. a token or retry workflow the flow needs). */
    origin?: 'named' | 'implied';
    /** Where in the documents (section, diagram, table) this workflow comes from, or why it is needed. */
    evidence?: string;
    /** This workflow's profile (decided per workflow: one LLD can mix queue-driven and HTTP workflows). */
    profile?: Profile;
    profileReason?: string;
    /** The profile skeleton this workflow starts from (catalog standard.skeleton.* id). */
    skeletonId?: string;
    /** Workspace-relative workflow.json this outline workflow was last saved to (full auto skips it). */
    savedPath?: string;
    /** The LLD changed in a section this workflow comes from (why) — review it. */
    stale?: string;
}

/** A concrete value the build needs, as the analysis read it from the LLD. */
export interface LldFact {
    id: string;
    /** "<subject>.<property>", e.g. "orders.sourceQueue", "schedule.frequency". */
    key: string;
    value: string;
    /** "global" or the workflow name it belongs to. */
    scope: string;
    /** Outline step it is for (step id or "TRIGGER"), when obvious. */
    step?: string;
    /** Catalog parameter of that step it fills, when obvious. */
    param?: string;
    lldRef?: string;
    /** Short quote from the LLD that holds the value. */
    quote?: string;
    /** The other cells of the table row the value was read from ("string | messageId of the message"): never put in, only shown. */
    detail?: string;
    /** The quote was found in the documents and holds the value (checked in code, not by the AI). */
    verified: boolean;
    /** Fact-sheet version this value was last changed in. */
    version?: number;
}

/** One LLD section as it was when the outline was made (change tracking). */
export interface SectionPrint {
    doc: string;
    /** Heading path ("4. Data flow › 4.2 Mapping"). */
    path: string;
    /** Section numbers of the heading path ("4", "4.2"). */
    numbers: string[];
    hash: string;
    chars: number;
    /** Bottom-k sketch of the section's word shingles (finds an edited section that moved). */
    sketch?: number[];
}

export interface LldFingerprint {
    at: number;
    sections: SectionPrint[];
}

/** How the documents changed since the outline was made, and what it affects. */
export interface LldChangeView {
    changed: Array<{ path: string; doc: string; change: 'changed' | 'added' | 'removed' }>;
    affected: Array<{ workflow: string; trigger: boolean; steps: string[] }>;
    /** Share of the sections that changed (0..1). */
    ratio: number;
    /** 'delta' = only the changed sections need a new look; 'full' = so much changed that a full analysis is better. */
    suggest: 'delta' | 'full';
}

/** Requirement sections of the LLD and whether the outline covers them. */
export interface CoverageView {
    total: number;
    covered: number;
    uncovered: Array<{ doc: string; path: string }>;
}

export interface OpenQuestion {
    id: string;
    severity: 'BLOCKER' | 'MAJOR' | 'MINOR';
    question: string;
    lldRef?: string;
    proposedDefault?: string;
    answer?: string;
    /**
     * 'component' = what a shared component is and how workflows call it; 'workflow' = how many / which workflows;
     * 'gap' = no catalog building block fits a step; 'change' = the LLD changed under accepted work;
     * 'template' = something a step template needs is missing or wrong.
     */
    kind?: 'fact' | 'component' | 'workflow' | 'gap' | 'change' | 'template';
    /** The component a 'component' question is about. */
    component?: string;
    /** Workflow and outline step a 'gap' or 'template' question is about. */
    workflow?: string;
    step?: string;
    /** A sample document the user attached as the answer. */
    sampleDocId?: string;
    sampleName?: string;
}

/** A shared service / framework the workflows call (logger, token service, lookup API, …). */
export interface ComponentView {
    name: string;
    /** What it is for, as the documents say. */
    role?: string;
    /** Workflow names that call it. */
    usedBy: string[];
    /** How the documents say it is called (HTTP via APIM, child workflow, connector, …). */
    how?: string;
    /** True when the integration skills already describe it. */
    known: boolean;
    /** Catalog entry / shared asset id that describes it. */
    knownAs?: string;
    /** The question asking the user about it (unknown components). */
    questionId?: string;
}

export interface WorkflowPlan {
    count: number;
    /** Why this many workflows (one per trigger / flow direction / reusable service, …). */
    reasoning: string;
    /** Documents / diagrams the decision is based on. */
    sources: string[];
}

export interface Analysis {
    summary: string;
    profile?: Profile;
    profileReason?: string;
    workflows: OutlineWorkflow[];
    openQuestions: OpenQuestion[];
    appSettings: string[];
    connections: string[];
    modelId: string;
    at: number;
    /** How many workflows and why. */
    workflowPlan?: WorkflowPlan;
    /** Shared components the workflows call, known or to ask about. */
    components?: ComponentView[];
    /** Values the build needs, read from the LLD with the quote they come from. */
    facts?: LldFact[];
    /** Version of the fact sheet (1 = first analysis; every analysis of changed documents adds one). */
    factsVersion?: number;
    /** The documents' sections as they were for this outline (change tracking). */
    lldFingerprint?: LldFingerprint;
    /** Requirement sections of the LLD the outline covers. */
    coverage?: CoverageView;
    /** 'single' = one call; 'staged' = plan + one call per workflow (documents too big for one request); 'delta' = updated after an LLD change. */
    mode?: 'single' | 'staged' | 'delta';
}

export interface Recommendation {
    id: string;
    kind: 'trigger' | 'action';
    mode: 'add' | 'update';
    name: string;
    targetAction?: string;
    container: string;
    containerLabel: string;
    runAfter?: Record<string, string[]>;
    /** Parallel branch / join / insert-after placement (absent = append in sequence). */
    placement?: PlacementView;
    /**
     * Dry run of the insert, for the canvas preview: the new action's runAfter (under its name) and
     * the runAfter of every sibling the insert re-wires.
     */
    previewWiring?: Record<string, Record<string, string[]>>;
    catalogId?: string;
    catalogTitle?: string;
    /** Verification tier from the catalog — never from the model. */
    tier?: string;
    /** True when catalogId resolves to a catalog entry. */
    grounded: boolean;
    title: string;
    rationale: string;
    lldRef?: string;
    stepRef?: string;
    definition: JsonObj;
    appSettings: string[];
    connections: string[];
    todos: string[];
    assumptions: string[];
    skillRules: string[];
    confidence: Confidence;
    /** Post-checks by the host (type mismatch with catalog, dropped runAfter, …). */
    warnings: string[];
    /**
     * Who wrote the definition: 'catalog' = assembled from the catalog entry with the AI's values,
     * 'model' = written by the AI, 'rule' = built without an AI call (every value from the catalog, facts and answers).
     */
    builtBy?: 'catalog' | 'model' | 'rule';
}

export interface PendingRecommendation {
    requestId: string;
    recommendations: Recommendation[];
    done: boolean;
    doneReason?: string;
    notes?: string;
    source: 'builder' | 'copilot-agent';
    feedback?: string;
    at: number;
    /** Answered from the local response cache (identical prompt, same model) — no tokens used. */
    fromCache?: boolean;
    /** No catalog entry fits the step (a catalog gap): why, what is needed, and the question asked. */
    gap?: { reason: string; need?: string; questionId?: string; step?: string };
    /** Built without an AI call. */
    noAi?: boolean;
    /** Came with an earlier request that prepared several steps; how many more of them are ready. */
    prepared?: { left: number };
}

export interface AcceptedStep {
    seq: number;
    name: string;
    kind: 'trigger' | 'action';
    mode: 'add' | 'update';
    type: string;
    containerId: string;
    catalogId?: string;
    tier?: string;
    lldRef?: string;
    stepRef?: string;
    title: string;
    rationale: string;
    todos: string[];
    assumptions: string[];
    /** 'user': added by hand from JSON (canvas slot or a pasted workflow.json). */
    source: 'builder' | 'copilot-agent' | 'user';
    edited: boolean;
    at: number;
    /** Skill rule ids the recommendation applied (skill grading). */
    skillRules?: string[];
    /** Who wrote the definition (see Recommendation.builtBy). */
    builtBy?: 'catalog' | 'model' | 'rule';
}

export interface DecisionEntry {
    at: number;
    action: 'accepted' | 'skipped' | 'refined' | 'removed' | 'dismissed' | 'undone' | 'answered' | 'edited' | 'added' | 'replaced';
    subject: string;
    detail?: string;
}

export interface ContainerView {
    id: string;
    label: string;
    depth: number;
    owner?: string;
    ownerType?: string;
    actions: string[];
    /** Ends of parallel branches still open (≥ 2): the next appended step joins them. */
    openEnds?: string[];
}

/** One configured project-guideline page (Settings ▸ Project guidelines). */
export interface GuidelineSourceView {
    id: string;
    url: string;
    title: string;
    kind: 'confluence' | 'githubWiki' | 'github' | 'adoWiki' | 'web' | 'file';
    /** How strongly the agent applies the page: must (always sent, binding) › high › normal › low (background). */
    priority: 'must' | 'high' | 'normal' | 'low';
    /** Host its credentials belong to ('' for workspace files). */
    host: string;
    /** ok = fetched; stale = the last refresh failed, the earlier copy is used; error = never fetched. */
    status: 'ok' | 'stale' | 'error' | 'pending';
    chars?: number;
    sections?: number;
    /** PII values replaced before the text was stored. */
    redactions?: number;
    fetchedAt?: number;
    error?: string;
    hasCredential: boolean;
}

export interface GuidelinesView {
    enabled: boolean;
    refreshing: boolean;
    /** Restricted Mode: only user-level sources, no workspace files. */
    restricted: boolean;
    sources: GuidelineSourceView[];
    credentialHosts: string[];
    totalChars: number;
}

/** Where a recommended action goes relative to its siblings (pattern P1 fan-out / fan-in). */
export interface PlacementView { mode: 'append' | 'after' | 'parallel' | 'join' | 'first'; with: string[] }

/**
 * The connector the engineer picked with its "+" (as in the designer): the next step goes first in
 * the container, right after `anchor`, or in parallel with `anchor`.
 */
export interface InsertAtView { container: string; mode: 'first' | 'after' | 'parallel'; anchor?: string }

export interface IssueView {
    severity: 'error' | 'warning' | 'info';
    message: string;
    target?: string;
    rule?: string;
}

export interface SettingsView {
    profile: ProfileChoice;
    projectName: string;
    workflowName: string;
    useSkeleton: boolean;
    autoAdvance: boolean;
    modelId: string;
    /** Step by step (default) or full auto. */
    buildMode?: BuildMode;
}

export interface SavedView {
    workflowPath: string;
    reportPath: string;
    created: string[];
    skipped: string[];
    at: number;
    /** Version of this workflow that is now live (1 = first save). */
    version?: number;
    /** Workspace-relative folder the previous live version was moved to (not deployed, nothing deleted). */
    archived?: string;
    /** Opened from the project as it is on disk (not written in this session). */
    opened?: boolean;
    /** Skills catalog version the workflow was built and checked with. */
    skillsVersion?: string;
}

/** Saved workflows built with another skills version, re-checked against the loaded one. */
export interface CatalogDriftView {
    from: string[];
    to: string;
    workflows: Array<{ name: string; path: string; version: string; errors: number; warnings: number }>;
}

export type Phase = 'setup' | 'outline' | 'build';

export interface BusyView {
    kind: 'analyze' | 'recommend' | 'save' | 'validate' | 'load' | 'describe';
    text: string;
    startedAt: number;
    /** The outline items the running request is for. */
    steps?: Array<{ id?: string; title: string }>;
}

/** The build and token switches shown in Settings → Build controls (VS Code settings logicAppBuilder.*). */
export interface BuildControlsView {
    slimPrompt: boolean;
    repairFindings: boolean;
    /** The analysis writes a template per step, and a step is built from it (build.stepTemplates). */
    stepTemplates: boolean;
    /** Step by step: one request prepares the next steps, shown one at a time (build.prepareAhead). */
    prepareAhead: boolean;
    ruleSteps: boolean;
    chooseEntryByRule: boolean;
    factReferences: boolean;
    strictValues: boolean;
    /** Full auto: one correction request when a step reads out of order or contradicts an LLD fact (build.autoFix). */
    autoFix: boolean;
    /** Full auto: stop before a step that is not on a verified catalog entry or still has such a finding (build.autoReview). */
    autoReview: boolean;
}

export interface SessionView {
    sessionId: string;
    phase: Phase;
    skills: SkillsView;
    /** Active AI engine, its models and the status of every provider. */
    ai: AiView;
    /** Live record of which skills / files are being used. */
    skillUsage: SkillUsageView;
    /** Every skill's grade, best first (empty without a library). */
    skillGrades: SkillGradeView[];
    tokenUsage: TokenUsageView;
    guidelines: GuidelinesView;
    prefs: UiPrefs;
    buildControls: BuildControlsView;
    /** VS Code display language (for language 'auto'). */
    vscodeLanguage: string;
    extensionVersion: string;
    settings: SettingsView;
    documents: DocView[];
    analysis?: Analysis;
    activeWorkflowIndex: number;
    workflowJson: { definition: JsonObj; kind: string };
    triggerName?: string;
    containers: ContainerView[];
    cursor: string;
    /** Set when the next step was aimed at one connector ("+" between two cards); absent = the end of the cursor container. */
    insertAt?: InsertAtView;
    steps: AcceptedStep[];
    decisions: DecisionEntry[];
    pending?: PendingRecommendation;
    busy?: BusyView;
    /** The extension's clock when this view was made: it may run on another computer than the panel (SSH, WSL, containers). */
    now: number;
    issues: IssueView[];
    /** Set while the canvas is exactly what was saved (every change clears it). */
    saved?: SavedView;
    /** Not saved, and the workflow exists on disk: Save makes this its new live version (the current one is kept in <project>.versions). */
    saveAsNewVersion: boolean;
    canUndo: boolean;
    canRedo: boolean;
    /** A workflow exists that the user can go back to (Stepper / "Back to the workflow"). */
    canResumeBuild: boolean;
    /** Full auto build in progress or just finished. */
    autoRun?: AutoRunView;
    lastError?: string;
    /** Name of the last step added — the canvas animates it in. */
    lastAdded?: string;
    /** Shared skills hub, observations, judges and the learning agent. */
    learning: LearningView;
    /** The workflow changed since the judges last ran. */
    judgesStale: boolean;
    /** Workflows of the project and of this session, for the canvas switcher (the current one included). */
    projectWorkflows: ProjectWorkflowView[];
    /** The documents changed since the outline was made (absent = unchanged or no outline). */
    lldChanges?: LldChangeView;
    /** Saved workflows that were built with another skills version and were re-checked. */
    catalogDrift?: CatalogDriftView;
}

/** One workflow the canvas can switch to. */
export interface ProjectWorkflowView {
    name: string;
    /** On the canvas now. */
    current: boolean;
    /** Workspace-relative workflow.json when the workflow is in the project. */
    path?: string;
    /** Live version (1 = first save). */
    version?: number;
    /** Has changes that are only in this session (not saved). */
    unsaved: boolean;
    /** Worst judge verdict known for it. */
    verdict?: 'pass' | 'fail' | 'needs-human';
}

// ── Judges and the shared learning loop ─────────────────────────────────────

export interface JudgeView {
    judge: 'product' | 'llm';
    verdict: 'pass' | 'fail' | 'needs-human';
    criteria: Array<{ id: string; pass: boolean; evidence: string; note?: string }>;
    schemaErrors: string[];
    model?: string;
    at: number;
}

export type LearningProposalStatus = 'applied' | 'pending-owner' | 'rejected-by-policy' | 'rejected-by-gate' | 'no-change' | 'error';

export interface LearningProposalView {
    proposal: string;
    title: string;
    status: LearningProposalStatus;
    statusReason?: string;
    createdAt: string;
    kind: string;
    signal: string;
    support: number;
    distinctUsers: number;
    risk?: string;
    release?: string;
    pullRequest?: string;
    operations: string[];
    gate?: { passed: boolean; checks: Array<{ id: string; title: string; passed: boolean; regressions: string[]; detail?: string }> };
}

export interface LearningRunView {
    runId: string;
    startedAt: string;
    endedAt: string;
    runner: string;
    model: string;
    skillsVersion: string;
    batchesAnalyzed: number;
    newBatches: number;
    clusters: Array<{ key: string; kind: string; title: string; support: number; distinctUsers: number; rate: number; eligible: boolean; reason?: string;
        /** No skill edit can help: who has to act (the extension's maintainers, or the skill owners). */
        owner?: 'code' | 'skill-owners' }>;
    proposals: Array<{ proposal: string; title: string; status: LearningProposalStatus; statusReason?: string }>;
    release?: string;
    pullRequest?: string;
    /** Branch of the hub the change was pushed to (review branch). */
    branch?: string;
    /** What the run could trust: the judge calibration, in words ("not calibrated — …" when it does not count). */
    harness?: { judgeCalibration: string };
    /** AI use of the run. Tokens are missing when the engine reports none: the characters sent are always there. */
    usage?: { calls: number; promptChars: number; inputTokens?: number; outputTokens?: number };
    error?: string;
}

/**
 * "Learn from this workflow": the actual workflow pasted over the generated one, learned by the agent
 * and pushed to a review branch of the hub (never merged by the extension).
 * url: the page to open the pull request; kept: the hub has no branches, so the change stays a proposal.
 */
export interface LearnFromWorkflowView {
    workflow: string;
    running: boolean;
    progress?: string;
    startedAt: number;
    endedAt?: number;
    /** Corrections taken from the workflow (observation events). */
    signals: number;
    proposals: Array<{ title: string; status: LearningProposalStatus; statusReason?: string }>;
    branch?: string;
    url?: string;
    /** Version the branch would publish when merged. */
    version?: string;
    note?: string;
    kept?: boolean;
    error?: string;
}

export interface LearningView {
    /**
     * ssoRequired: the organization's SAML SSO refused the GitHub account in use — the card offers "Choose GitHub account".
     * account: the GitHub login the hub is reached with.
     * via: 'vscode' = VS Code's GitHub sign-in (full learning loop); 'git' = the user's Git login (download-only).
     */
    /** detected: a hub checkout found in a GitHub clone of the workspace (or of the hub folder) while the hub is not connected; "Use it" connects it. */
    hub: { kind: 'none' | 'folder' | 'github'; label: string; configured: boolean; connected: boolean; needsSignIn: boolean; error?: string; ssoRequired?: boolean; account?: string; via?: 'vscode' | 'git'; detected?: { repository: string; path: string; source: 'workspace' | 'folder' } };
    /** Skills come from the hub: read-only, verified, changed only by the learning agent. */
    managed: boolean;
    /** skillCount / entryCount: skill folders and catalog entries in the synced copy (from logicapps-catalog/assets/index.json). */
    skills?: { version: string; syncedAt: number; warnings: string[]; restoredAt?: number; restored?: string[]; skillCount?: number; entryCount?: number };
    sync: { running: boolean; lastAt?: number; lastError?: string; intervalMinutes: number };
    sharing: { enabled: boolean; pendingEvents: number; outbox: number; uploaded: number; lastUploadAt?: number; lastError?: string };
    judgeOnSave: boolean;
    judging: boolean;
    judges: JudgeView[];
    /** The last "learn from this workflow" run of this window. */
    fromWorkflow?: LearnFromWorkflowView;
    agent: { runner: 'any-client' | 'none'; autoRun: boolean; running: boolean; progress?: string; canRun: boolean; reason?: string; lastRun?: LearningRunView };
    policy?: { approval: 'auto' | 'owner'; minSupport: number; minDistinctUsers: number; maxAutoRisk: string; protectedSkills: string[]; runEveryBatches: number; rollbackOnRegression: boolean; allowedOperations: string[];
        /** The hub has no learning/policy.json: these are the built-in values. */
        builtIn?: boolean };
    proposals: LearningProposalView[];
    releases: Array<{ version: string; date: string; lines: string[] }>;
    installId: string;
}

/** Host → webview messages. */
export type HostMessage =
    | { type: 'apiResponse'; id: number; result?: unknown; error?: string }
    | { type: 'state'; state: SessionView }
    | { type: 'progress'; text: string }
    | { type: 'toast'; level: 'info' | 'warning' | 'error'; text: string }
    | { type: 'ui'; open: 'settings' | 'skills' | 'tokens'; tab?: 'appearance' | 'ai' | 'guidelines' | 'learning' | 'language' | 'about' }
    | { type: 'ui'; open: 'session'; sessionId: string };
