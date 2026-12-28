/**
 * BuilderController — owns the skills library (with its live usage tracker), the AI engine
 * (Copilot / Claude / watsonx / Bob / Gemini), the UI preferences and the build session. Shared by the
 * builder panel, the @adf chat participant and the Language Model tools.
 * Every state change fires `onDidChange`; the panel re-renders from `view()`.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import { SkillsLibrary, workspaceSkillsCandidates, isSkillsFolder } from './skills/skillsLibrary';
import { bundledSkillsDir } from './skills/skillsPack';
import { SkillUsageTracker, type ActivityKind } from './skills/usageTracker';
import { SessionArchive, hasContent, type SessionSnapshot } from './builder/sessionArchive';
import { BuilderSession, newSessionData, newId, safeFolderName, LONG_ANSWER_CHARS, type NormalizeExtras, type SessionData, type WorkflowChanges, type PipelinePatch } from './builder/session';
import { ObservationRecorder } from './learning/recorder';
import { validateWorkflow, type Issue } from './builder/validate';
import { catalogIssues } from './builder/catalogCheck';
import { buildReport, VERIFIED } from './builder/report';
import { factIssues, factsForStep } from './builder/factCheck';
import { dependentSteps, placeText, renameReferences } from './builder/units';
import { correctionRequest, readCorrection } from './builder/stepFix';
import { factIndex } from './builder/valueControl';
import { archiveLiveVersion, liveVersion, planPaths, projectConfigFiles, readPipelineText, writeProject, writeReport, WorkflowExistsError, type ProjectConfigFile, type WritePlan } from './builder/projectWriter';
import { applyConfigChanges, describeConfigChanges, planConfigChanges, type ConfigChange } from './builder/configMerge';
import { readDocumentInput, supportedExtensions, type DocumentInput, type PendingImage } from './docs/documentReader';
import { stripImageMetadata } from './docs/imageMeta';
import { modelTier, tierPolicy, PROBE_PROMPT, scoreProbe, probeSummary, type ProbeResult } from './ai/modelTier';
import { knownNames, repairRecommendations, type RepairTarget } from './builder/stepCheck';
import { buildAnalyzePrompt, buildRecommendPrompt, isPlainStep, isPlainUnit, checkWorkflowCoverage, parseAnalysis, parseRecommendations, nextPendingStep, languageName, analyzePromptTruncates, buildAnalyzePlanPrompt, buildAnalyzeWorkflowPrompt, buildDeltaAnalyzePrompt, mergeStagedAnalysis, templatesFor, type AnalyzeInput, type RawRecommendation } from './ai/prompts';
import { carryOverProgress, changeView, diffFingerprints, fingerprintDocs, mergeAnalysis } from './builder/changeTracking';
import { diffFacts, versionFacts } from './ai/facts';
import { describedBlock, notReadBlock, pdfTranscriptionPrompt, pictureTranscriptionPrompt, replaceImageMarkers } from './ai/describe';
import { PROVIDER_IDS } from './ai/backends';
import { AiEngine, completeJsonCached, describeUsage, effortFor, usageOfError, promptCacheTtl, type JsonCallOptions, type JsonCallResult, type LlmClient } from './ai/engine';
import { RECOMMEND_SCHEMA, judgeSchema } from './ai/structured';
import { TEMPLATE_REPAIR_ANSWER, analysisSchema } from './ai/analysisSchema';
import { FIXABLE, applyTemplateRepair, checkTemplates, hasTemplates, templateItems, templateQuestions, templateRepairPrompt } from './ai/templateCheck';
import type { StepTemplate } from './shared/stepTemplate';
import { coverageText, duplicateQuestions, gapQuestions, lldCoverage } from './builder/coverage';
import { checkProject, STAGE_TITLE } from './builder/projectCheck';
import { connectionKeysFor, conventionsText, scanConventions, settingsFilesText, type ProjectConventions } from './builder/conventions';
import { ruleStep } from './builder/ruleStep';
import { compactWorkflow, summarizeWorkflow, summaryNote } from './builder/workflowSummary';
import { resolvePrice } from './ai/pricing';
import { TokenTracker, buildUsageText } from './ai/tokenTracker';
import { TokenHistory } from './ai/tokenHistory';
import { SkillGradeBook, gradeSkills, ruleIdsIn, skillQuality, type GradeOutcome, type Quality } from './skills/skillGrades';
import { ResponseCache } from './ai/responseCache';
import { chooseLldMode, renderSections, sectionsAskedFor, selectSections, splitSections, type ContextDoc, type DocSection, type LldContextSetting } from './ai/lldContext';
import { GuidelinesService } from './guidelinesService';
import { pickGuidelines, GUIDELINE_BUDGET } from './ai/prompts';
import { promptText, type CallUsage, type PromptInput } from './ai/prompt';
import { triggerName, serializeWorkflow, findAction, triggersOf, isObject, parseWorkflowText, type JsonObject, type WorkflowDoc } from './builder/workflowModel';
import { withoutNotes } from './shared/notes';
import { unitTestCasesMarkdown } from './builder/unitTestMatrix';
import { applyTodoAnswers } from './shared/fixAll';
import { LearningService } from './learningService';
import { privacyOptions } from './security/privacyConfig';
import { normalizeTerms } from './security/vault';
import { describeCounts, protectJson } from './security/protect';
import { type PlaceholderVault, combine, restoreDeep, restoreText, termResolver } from './security/vault';
import { buildJudgePrompt, parseVerdict, type JudgeKind } from './learning/judge';
import type { BuildControlsView, BusyView, SessionView, SkillsView, DocRole, Recommendation, UiPrefs, ProviderId, ThemeId, LanguageCode, JudgeView, TokenCallKind, AutoRunView, OutlineWorkflow, OutlineStep, ProjectWorkflowView, Analysis, BuildUsageView, LldChangeView, CatalogDriftView, TokenSessionView, SessionReplayView } from './shared/types';

const STATE_KEY = 'adfBuilder.session.v1';
/** Setting keys the Build controls toggles write, by field. */
const BUILD_CONTROL_KEYS: Record<keyof BuildControlsView, string> = {
    slimPrompt: 'tokens.slimPrompt',
    repairFindings: 'build.repairFindings',
    stepTemplates: 'build.stepTemplates',
    prepareAhead: 'build.prepareAhead',
    ruleSteps: 'build.ruleSteps',
    chooseEntryByRule: 'build.chooseEntryByRule',
    factReferences: 'build.factReferences',
    strictValues: 'build.strictValues',
    autoFix: 'build.autoFix',
    autoReview: 'build.autoReview',
};

/** Workflows outlined at the same time in staged analysis (pass 2); small, to stay under provider rate limits. */
const PASS2_PARALLEL = 3;
/** Webview calls allowed while a full auto build runs (they read, stop it, or change appearance only). */
const AUTO_RUN_SAFE = new Set(['init', 'cancel', 'copy', 'showOutput', 'clearError', 'setPrefs', 'openFile', 'openSkillFile', 'readClipboard', 'aiListModels', 'aiValidate', 'aiCheckClaudeCode', 'learningOpenSettings', 'learningOpenPending', 'learningOpenPolicy', 'learningOpenBranch', 'learningDismissFromWorkflow', 'openWorkflow']);
/** A workflow folder name the builder writes (and the only names openWorkflow accepts). */
const WORKFLOW_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const PREFS_KEY = 'adfBuilder.prefs.v1';
/** Workspace-relative pipeline file → skills version it was saved with (workspace state). */
const SAVED_SKILLS_KEY = 'adfBuilder.savedSkills.v1';
const TOKENS_KEY = 'adfBuilder.tokens.v1';
/** Token use of every build session (global state: this machine, all workspaces). */
const TOKEN_HISTORY_KEY = 'adfBuilder.tokenHistory.v1';
/** Skill grading evidence (global state: this machine, all workspaces). */
const SKILL_GRADES_KEY = 'adfBuilder.skillGrades.v1';
const THEMES: ThemeId[] = ['auto', 'dark', 'midnight', 'dark-cool', 'dark-warm', 'glass-dark', 'light', 'light-cool', 'light-warm', 'glass-light', 'light-studio', 'dark-studio'];
const LANGUAGES: Array<LanguageCode | 'auto'> = ['auto', 'en', 'zh-CN', 'zh-TW', 'es', 'fr', 'de', 'ja', 'ko', 'pt-BR', 'ar'];
const ACCENTS = ['azure', 'indigo', 'violet', 'blue', 'cyan', 'emerald', 'orange', 'rose', 'ink'];

type AgentDecision = { resolve: (text: string) => void };

export class BuilderController implements vscode.Disposable {
    private lib: SkillsLibrary | undefined;
    private skillsError: string | undefined;
    public readonly ai: AiEngine;
    public readonly usage = new SkillUsageTracker();
    /** Live token consumption per AI call (the token counterpart of the skills tracker). */
    public readonly tokens = new TokenTracker();
    /** Token use of earlier build sessions. */
    private tokenHistory: TokenHistory;
    /** Snapshots of finished sessions in this workspace, so they can be opened again (view only). */
    private sessionArchive: SessionArchive;
    /** Build evidence for skill grades, and each skill's content quality (per library load). */
    private gradeBook: SkillGradeBook;
    private qualityCache = new Map<string, Quality>();
    /** Workflows whose judge findings already count in the grades (re-judging the same one adds nothing). */
    private gradedJudgements = new Set<string>();
    private prefs: UiPrefs;
    private session: BuilderSession;
    private busy: BusyView | undefined;
    private cts: vscode.CancellationTokenSource | undefined;
    private issues: Issue[] = [];
    private validatedJson = '';
    private lastError: string | undefined;
    /** Workflow JSON the judges last ran on (their verdicts are stale once it differs). */
    private judgedJson = '';
    /** Last build observation recorded — one per distinct workflow, plus once more if judged later. */
    private recordedBuild: { json: string; judged: boolean } | undefined;
    private persistTimer: NodeJS.Timeout | undefined;
    private readonly agentWaiters = new Map<string, AgentDecision>();
    public readonly learning: LearningService;
    /** Local answers to identical prompts (all engines, Copilot included) — token saver. */
    private readonly responseCache: ResponseCache;
    /**
     * Transcriptions of pictures / PDFs: the AI's text is not protected yet when it comes back (the
     * document protection runs after), so it is kept in memory only — never written to disk.
     */
    private readonly describeCache = new ResponseCache(undefined);
    /** The team's wiki / Confluence / web pages, used as project constraints beside the skills. */
    public readonly guidelines: GuidelinesService;
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    private readonly disposables: vscode.Disposable[] = [];
    public readonly onDidChange = this.changeEmitter.event;
    public readonly output = vscode.window.createOutputChannel('ADF Pipeline Builder');
    /** Set by extension.ts so chat/tools can bring the panel up. */
    public revealPanel: () => void = () => undefined;

    constructor(private readonly context: vscode.ExtensionContext, fetchImpl?: typeof fetch) {
        const saved = context.workspaceState.get<SessionData>(STATE_KEY);
        this.session = new BuilderSession(saved && saved.sessionId ? { ...saved, history: [], pending: saved.pending?.source === 'copilot-agent' ? undefined : saved.pending } : newSessionData(this.defaultProject()));
        const p = context.globalState.get<Partial<UiPrefs>>(PREFS_KEY) ?? {};
        this.prefs = {
            theme: p.theme && THEMES.includes(p.theme) ? p.theme : 'auto',
            accent: typeof p.accent === 'string' && (ACCENTS.includes(p.accent) || /^#[0-9a-f]{6}$/i.test(p.accent)) ? p.accent : 'azure',
            language: p.language && LANGUAGES.includes(p.language) ? p.language : 'auto',
        };
        this.usage.onChange = () => this.changeEmitter.fire();
        this.tokens.restore(context.workspaceState.get(TOKENS_KEY));
        this.tokenHistory = new TokenHistory(context.globalState.get(TOKEN_HISTORY_KEY));
        // Workspace storage only, like the response cache: a snapshot holds this workspace's workflows and outline.
        this.sessionArchive = new SessionArchive(context.storageUri ? path.join(context.storageUri.fsPath, 'sessions') : undefined);
        this.gradeBook = new SkillGradeBook(context.globalState.get(SKILL_GRADES_KEY));
        // The token numbers belong to one build session. Numbers from before sessions were tracked are
        // adopted; numbers of a different session (an earlier window) are archived, then this one starts at zero.
        if (!this.tokens.sessionId) { this.tokens.sessionId = this.session.data.sessionId; }
        else if (this.tokens.sessionId !== this.session.data.sessionId) {
            this.archiveTokens('restored', { title: 'Earlier session' });
            this.tokens.startSession(this.session.data.sessionId);
        }
        this.tokens.onChange = () => { this.changeEmitter.fire(); this.persist(); };
        this.tokens.pricer = (provider, model) => {
            const req = Number(this.config().get<number>('tokens.copilotRequestPrice', 0)) || 0;
            return {
                price: resolvePrice(provider, model, this.config().get<Record<string, unknown>>('tokens.prices', {}) ?? {}),
                requestPrice: req > 0 ? req : undefined,
                ttl: provider === 'claude' ? promptCacheTtl() : provider === 'claude-cli' ? '1h' : 'off',
            };
        };
        this.tokens.priceOpenCalls();
        // Workspace storage only: answers hold workspace data, so without a workspace they stay in memory.
        this.responseCache = new ResponseCache(context.storageUri?.fsPath);
        // Picture / PDF transcriptions an older version stored on disk hold unprotected document text.
        this.responseCache.purgeKind('describe');
        this.ai = new AiEngine(context, () => this.changeEmitter.fire(), fetchImpl, l => this.output.appendLine(l));
        // Tripwire: whatever the documents and typed text of this session had protected stays protected in every prompt.
        this.ai.setKnownValues(() => this.session.vault.knownValues());
        this.guidelines = new GuidelinesService(context, { onChange: () => this.changeEmitter.fire(), log: l => this.output.appendLine(l), fetchImpl });
        this.learning = new LearningService(context, {
            onChange: () => this.changeEmitter.fire(),
            log: l => this.output.appendLine(l),
            reloadSkills: () => { this.loadSkills(); this.changed(false); },
            model: async () => {
                const client = await this.ai.client();
                return {
                    model: `${client.provider}/${client.modelId}`,
                    // The run reports what it cost: also a call that failed after the engine had answered.
                    complete: async (prompt, onUsage) => {
                        try {
                            const res = await this.trackedJson('learning', 'Skills learning agent', client, prompt, undefined);
                            if (res.usage) { onUsage?.(res.usage); }
                            return res.value;
                        } catch (e) {
                            const spent = usageOfError(e);
                            if (spent) { onUsage?.(spent); }
                            throw e;
                        }
                    },
                };
            },
            fetchImpl,
        });
        this.loadSkills();
        this.disposables.push(
            vscode.lm.onDidChangeChatModels(() => { void this.ai.refresh(); }),
            vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('adfBuilder.skillsPath')) { this.loadSkills(); this.changed(); } }),
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('adfBuilder.privacy') || e.affectsConfiguration('adfBuilder.piiAllowList')) { this.reprotectDocuments(); }
            }),
            vscode.workspace.onDidGrantWorkspaceTrust(() => { this.loadSkills(); this.changed(); }),
            this.output,
        );
        void this.ai.refresh();
        void this.guidelines.refresh(false);
        this.revalidate();
        this.learning.start();
    }

    dispose(): void {
        this.cts?.cancel();
        for (const w of this.agentWaiters.values()) { w.resolve('The builder panel was closed before the user decided.'); }
        this.persistNow();
        this.learning.dispose();
        this.guidelines.dispose();
        this.disposables.forEach(d => d.dispose());
        this.changeEmitter.dispose();
    }

    // ── Accessors used by chat + tools ─────────────────────────────────────

    public get skills(): SkillsLibrary | undefined { return this.lib; }
    public get current(): BuilderSession { return this.session; }

    /** Runs synchronous skill reads as one tracked activity (chat, tools). */
    public trackSkills<T>(kind: ActivityKind, label: string, fn: () => T): T {
        return this.usage.run(kind, label, fn);
    }

    private config() { return vscode.workspace.getConfiguration('adfBuilder'); }

    /** The local response cache, unless `adfBuilder.tokens.responseCache` is off. */
    private cacheIfEnabled(): ResponseCache | undefined {
        return this.config().get<boolean>('tokens.responseCache', true) ? this.responseCache : undefined;
    }

    /**
     * One AI call, tracked live by the token tracker (prompt sections before sending; tokens,
     * provider cache reads/writes and local-cache hits when it returns).
     */
    private async trackedJson(kind: TokenCallKind, label: string, client: LlmClient, prompt: PromptInput, token: vscode.CancellationToken | undefined, opts: JsonCallOptions & { lldMode?: 'full' | 'relevant' } = {}): Promise<JsonCallResult> {
        const call = this.tokens.begin(kind, label, client, prompt, { lldMode: opts.lldMode, purpose: opts.kind });
        try {
            const res = await completeJsonCached(client, prompt, token, opts);
            this.tokens.end(call, res);
            return res;
        } catch (e) {
            const msg = (e as Error)?.message ?? String(e);
            this.tokens.fail(call, msg === 'Cancelled' ? 'cancelled' : 'error', msg, usageOfError(e));
            throw e;
        }
    }

    /** A guideline section went into a prompt: shown in the skills tracker like a skill read. */
    private recordGuideline(s: DocSection): void {
        this.usage.record({ skill: 'project-guidelines', file: `project-guidelines/${s.doc}`, item: s.path, purpose: 'project guideline → prompt' });
    }

    /** Guideline sections that match a free-text question (@adf chat). */
    public chatGuidelines(question: string): DocSection[] {
        const picked = pickGuidelines(splitSections(this.guidelines.docs()), question, GUIDELINE_BUDGET.chat);
        for (const g of picked) { this.recordGuideline(g); }
        return picked;
    }

    public clearResponseCache(): void {
        const n = this.responseCache.stats().entries + this.describeCache.stats().entries;
        this.responseCache.clear();
        this.describeCache.clear();
        this.output.appendLine(`[cache] cleared ${n} stored AI answer(s)`);
    }
    private defaultProject(): string { return this.config().get<string>('defaultProjectName') || 'DataFactory'; }
    private workspaceRoot(): string | undefined { return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath; }

    /** UI language actually in effect ('auto' → VS Code's display language). */
    private uiLanguage(): string {
        if (this.prefs.language !== 'auto') { return this.prefs.language; }
        return vscode.env.language || 'en';
    }

    // ── Skills ─────────────────────────────────────────────────────────────

    public loadSkills(): void {
        this.findSkills();
        try { this.checkCatalogDrift(); } catch (e) { this.output.appendLine(`[skills] drift check failed: ${(e as Error).message}`); }
    }

    /** Dropped-rule reports already logged (one line per skill and set of ids). */
    private readonly droppedLogged = new Set<string>();

    private findSkills(): void {
        this.lib = undefined;
        this.skillsError = undefined;
        this.validatedJson = '';
        const tried: string[] = [];
        const attempt = (dir: string, source: 'setting' | 'workspace' | 'bundled' | 'managed'): boolean => {
            tried.push(dir);
            if (!isSkillsFolder(dir)) { return false; }
            try {
                this.lib = SkillsLibrary.load(dir, source);
                this.lib.onUse = u => this.usage.record(u);
                this.lib.onRulesDropped = (skill, ids) => { const k = `${skill}:${ids.join(',')}`; if (!this.droppedLogged.has(k)) { this.droppedLogged.add(k); this.output.appendLine(`[skills] ${skill}: rules left out of the prompt to fit its size cap — ${ids.slice(0, 12).join(', ')}${ids.length > 12 ? ` and ${ids.length - 12} more` : ''}`); } };
                this.usage.isEntry = id => !!this.lib?.entryFile(id);
                this.qualityCache.clear();
                return true;
            } catch (e) {
                this.skillsError = (e as Error).message;
                return false;
            }
        };
        // Managed mode: the shared hub is the only authority — local copies and skillsPath are ignored.
        if (this.learning.hubConfigured()) {
            const managed = this.learning.managedSkillsDir();
            if (managed && attempt(managed, 'managed')) { return; }
            if (attempt(bundledSkillsDir(this.context), 'bundled')) { return; }
            this.skillsError = this.skillsError ?? 'Waiting for the skills hub — see Settings ▸ Learning';
            return;
        }
        // Restricted Mode: skills shipped inside an untrusted workspace are never used (they steer the AI and the checks).
        const trusted = vscode.workspace.isTrusted !== false;
        const configured = (this.config().get<string>('skillsPath') || '').trim();
        if (configured && (trusted || path.isAbsolute(configured))) {
            const root = this.workspaceRoot();
            const abs = path.isAbsolute(configured) ? configured : root ? path.join(root, configured) : configured;
            if (attempt(abs, 'setting')) { return; }
            this.skillsError = `Configured skills folder "${configured}" has no adf-catalog/assets/index.json`;
        }
        for (const f of trusted ? vscode.workspace.workspaceFolders ?? [] : []) {
            for (const c of workspaceSkillsCandidates(f.uri.fsPath)) { if (attempt(c, 'workspace')) { return; } }
        }
        if (attempt(bundledSkillsDir(this.context), 'bundled')) { return; }
        this.skillsError = this.skillsError ?? `No skills folder found (looked in: ${tried.join(', ')})`;
    }

    private skillsView(): SkillsView {
        const lib = this.lib;
        if (lib) {
            // Profiles as the skills define them — the UI has no profile of its own.
            return { ...lib.summary(), profiles: lib.profiles().map(p => ({ id: p.id, summary: lib.profileSummary(p.id), aspects: lib.profileBuildAspects(p.id) })) };
        }
        return { ok: false, root: '', source: 'bundled', version: '', skillCount: 0, entryCount: 0, triggerCount: 0, actionCount: 0, error: this.skillsError };
    }

    public async selectSkillsFolder(): Promise<void> {
        const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Use as skills folder', title: 'Select the folder that contains adf-catalog/' });
        if (!pick?.[0]) { return; }
        if (!isSkillsFolder(pick[0].fsPath)) {
            void vscode.window.showErrorMessage('That folder has no adf-catalog/assets/index.json — pick the skills folder (e.g. .github/skills or adf-skills/skills).');
            return;
        }
        await this.config().update('skillsPath', pick[0].fsPath, vscode.ConfigurationTarget.Workspace);
        this.loadSkills();
        this.changed();
    }

    /** Opens a skills file (relative to the skills root) read-only in the editor. */
    private async openSkillFile(rel: string): Promise<void> {
        if (rel.startsWith('guidelines/')) {
            // A project guideline page: its cached, PII-redacted text, read-only.
            const text = this.guidelines.textByTitle(rel.slice('guidelines/'.length));
            if (text === undefined) { throw new Error('That guideline page is not cached — refresh the project guidelines'); }
            const doc = await vscode.workspace.openTextDocument({ content: text, language: 'markdown' });
            await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
            return;
        }
        if (!this.lib) { throw new Error('Skills are not loaded'); }
        const abs = path.resolve(this.lib.root, rel);
        const inside = path.relative(this.lib.root, abs);
        if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || !fs.existsSync(abs)) { throw new Error('File not found in the skills folder'); }
        await vscode.window.showTextDocument(vscode.Uri.file(abs), { viewColumn: vscode.ViewColumn.Beside, preview: true });
        // Skills are governed: never editable from the builder (GOV-11); managed copies are read-only on disk too.
        try { await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession'); } catch { /* older VS Code */ }
    }

    /** A catalog search with no hit (chat /catalog) — a possible catalog gap. */
    public recordGap(query: string): void {
        if (this.learning.recording) { this.learning.recorder.gap(query); this.changeEmitter.fire(); }
    }

    private observationMeta() {
        const ai = this.ai.view();
        return {
            extensionVersion: String(this.context.extension?.packageJSON?.version ?? ''),
            skillsVersion: this.lib?.version ?? 'unknown',
            provider: ai.provider,
            model: ai.model,
            profile: this.session.effectiveProfile(),
        };
    }

    // ── State / view ───────────────────────────────────────────────────────

    /** Built-in checks — re-run (and tracked) only when the workflow actually changed. */
    private revalidate(): void {
        const d = this.session.data;
        if (d.phase !== 'build') { this.issues = []; this.validatedJson = ''; return; }
        // While outline steps are open one of them may still be the failure path; after the last one every failure must end the run as Failed.
        const outline = this.session.outline;
        const failurePath = !outline ? 'warning' : nextPendingStep(outline) ? 'off' : 'error';
        const json = `${failurePath}|${JSON.stringify(d.workflow)}`;
        if (json === this.validatedJson) { return; }
        this.validatedJson = json;
        this.issues = this.usage.run('checks', 'Built-in checks (live)', () => {
            const base = validateWorkflow(d.workflow, this.lib?.registry, { failurePath });
            // Catalog conformance and references to actions / variables the workflow does not have.
            const steps = Object.fromEntries(d.steps.map(s => [s.name, s.catalogId]));
            const extra = catalogIssues(this.lib, d.workflow, steps).filter(i => !base.some(b => b.target === i.target && b.message === i.message));
            // Values that contradict a verified LLD fact for the step they were built for (FACT-CONFLICT).
            const facts = factIssues(d.workflow, d.steps, factIndex(this.session.facts(this.lib), d.settings.workflowName).values(), d.analysis?.appSettings);
            return [...base, ...extra, ...facts];
        }, 'checks');
    }

    private changed(persist = true): void {
        this.revalidate();
        if (persist) { this.persist(); }
        this.changeEmitter.fire();
    }

    private persist(): void {
        if (this.persistTimer) { clearTimeout(this.persistTimer); }
        this.persistTimer = setTimeout(() => this.persistNow(), 400);
    }

    private persistNow(): void {
        if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = undefined; }
        const { history: _h, redo: _r, ...rest } = this.session.data;
        void this.context.workspaceState.update(STATE_KEY, { ...rest, history: [], redo: [] });
        void this.context.workspaceState.update(TOKENS_KEY, this.tokens.snapshot());
    }

    /** What the token history says about the current build session. */
    private sessionMeta(seen = this.usage.view().seen): { title: string; project?: string; workspace?: string; skillsSeen: number; entriesSeen: number; steps: number } {
        const d = this.session.data;
        const title = d.settings.workflowName || d.analysis?.workflows[d.activeWorkflowIndex]?.name || d.analysis?.workflows[0]?.name
            || d.documents.find(x => x.role === 'lld')?.name || 'Build session';
        const workspace = vscode.workspace.name ?? vscode.workspace.workspaceFolders?.[0]?.name;
        return { title, project: d.settings.projectName || undefined, ...(workspace ? { workspace } : {}), skillsSeen: seen.skills.length, entriesSeen: seen.entries, steps: d.steps.length };
    }

    /** Archives the current session's token numbers (when there are any) in the token history. */
    private archiveTokens(endedBy: 'new-session' | 'cleared' | 'restored', meta?: Partial<ReturnType<BuilderController['sessionMeta']>>): void {
        if (!this.tokens.hasActivity) { return; }
        // A session that ends for good keeps a snapshot, so it can be opened again from the history.
        if (endedBy === 'new-session') { this.snapshotSession(); }
        this.tokenHistory.add(this.tokens.sessionRecord({ ...this.sessionMeta(), ...meta }), endedBy);
        void this.context.globalState.update(TOKEN_HISTORY_KEY, this.tokenHistory.snapshot());
    }

    /** Saves what the session built (every workflow, its steps, decisions, outline, documents) to the archive. */
    private snapshotSession(): boolean {
        if (!this.sessionArchive.enabled) { return false; }
        const d = this.session.data;
        const meta = this.sessionMeta();
        const currentName = d.settings.workflowName || d.analysis?.workflows[d.activeWorkflowIndex]?.name || d.openedName || meta.title;
        const workflows: SessionSnapshot['workflows'] = [];
        if (hasContent(d.workflow)) {
            workflows.push({ name: currentName, workflow: d.workflow, steps: d.steps, saved: d.saved, judges: this.learning.judges.length ? this.learning.judges : undefined, current: true });
        }
        for (const [name, b] of Object.entries(d.shelf ?? {})) {
            if (name !== currentName && hasContent(b.workflow)) { workflows.push({ name, workflow: b.workflow, steps: b.steps, saved: b.saved, judges: b.judges, current: false }); }
        }
        if (!workflows.length && !d.analysis) { return false; }
        return this.sessionArchive.save({
            v: 1, sessionId: d.sessionId, savedAt: Date.now(), title: meta.title, project: meta.project, workspace: meta.workspace,
            settings: d.settings,
            // Never the document text: the redacted preview the panel already shows is enough to recognise them.
            documents: d.documents.map(({ text: _t, path: _p, ...rest }) => rest),
            analysis: d.analysis ? { ...d.analysis, lldFingerprint: undefined } : undefined,
            workflows,
            decisions: d.decisions,
            skillsSeen: this.usage.view().seen.skills,
        });
    }

    /** The token history, each session marked when its snapshot can be opened here. */
    private historyView(current?: TokenSessionView) {
        const h = this.tokenHistory.view(current);
        return { ...h, sessions: h.sessions.map(x => (!x.current && this.sessionArchive.has(x.sessionId) ? { ...x, snapshot: true } : x)) };
    }

    /** An earlier session, read-only, for the panel (containers recomputed from each workflow). */
    public sessionReplay(sessionId: string): SessionReplayView {
        const snap = this.sessionArchive.load(sessionId);
        if (!snap) { throw new Error('This session is not kept in this workspace — it was built in another workspace, or before sessions were saved.'); }
        const record = this.tokenHistory.view().sessions.find(x => x.sessionId === sessionId);
        return {
            sessionId: snap.sessionId, title: snap.title, project: snap.project, workspace: snap.workspace, savedAt: snap.savedAt,
            settings: snap.settings, documents: snap.documents, analysis: snap.analysis, decisions: snap.decisions, skillsSeen: snap.skillsSeen,
            ...(record ? { record } : {}),
            workflows: snap.workflows.map(w => {
                const view = new BuilderSession({ ...newSessionData(snap.project), workflow: w.workflow });
                return {
                    name: w.name, current: w.current, steps: w.steps, saved: w.saved, judges: w.judges,
                    workflowJson: { definition: w.workflow.definition as SessionReplayView['workflows'][number]['workflowJson']['definition'], kind: w.workflow.kind },
                    containers: view.containers(),
                    triggerName: triggerName(w.workflow),
                };
            }),
        };
    }

    /** Skills that shaped a step: owners of the rules it applied and of its catalog entry. */
    private skillsOf(x: { skillRules?: string[]; catalogId?: string }): string[] {
        const lib = this.lib;
        if (!lib) { return []; }
        const out = new Set<string>();
        for (const r of x.skillRules ?? []) { const sk = lib.skillOfRule(r); if (sk) { out.add(sk); } }
        if (x.catalogId && lib.entryFile(x.catalogId)) {
            out.add('adf-catalog');
            for (const sk of lib.skillsForEntries([x.catalogId], 6)) { out.add(sk); }
        }
        return [...out];
    }

    /** Skill grading evidence from one decision (recorded whether or not the learning loop is on). */
    private grade(x: { skillRules?: string[]; catalogId?: string } | undefined, outcome: GradeOutcome): void {
        const skills = x ? this.skillsOf(x) : [];
        if (!skills.length) { return; }
        this.gradeBook.record(skills, outcome);
        void this.context.globalState.update(SKILL_GRADES_KEY, this.gradeBook.snapshot());
    }

    /** Judge findings that cite a skill's rule count for (pass) or against (fail) that skill. */
    private gradeJudges(verdicts: JudgeView[]): void {
        for (const v of verdicts) {
            for (const c of v.criteria) {
                const rules = ruleIdsIn(`${c.id} ${c.evidence} ${c.note ?? ''}`);
                if (rules.length) { this.grade({ skillRules: rules }, c.pass ? 'judgePass' : 'judgeFail'); }
            }
        }
    }

    public resetSkillGrades(): void {
        this.gradeBook.clear();
        void this.context.globalState.update(SKILL_GRADES_KEY, this.gradeBook.snapshot());
        this.changeEmitter.fire();
    }

    private skillGrades() {
        const lib = this.lib;
        if (!lib) { return []; }
        return gradeSkills(lib, this.gradeBook, name => {
            let q = this.qualityCache.get(name);
            if (!q) { q = skillQuality(lib, name); this.qualityCache.set(name, q); }
            return q;
        });
    }

    public clearTokenHistory(): void {
        this.tokenHistory.clear();
        this.sessionArchive.clear();
        void this.context.globalState.update(TOKEN_HISTORY_KEY, this.tokenHistory.snapshot());
        this.changeEmitter.fire();
    }

    public getHistorySessions(): TokenSessionView[] {
        const skillUsage = this.usage.view();
        const currentRecord = this.tokens.sessionRecord(this.sessionMeta(skillUsage.seen));
        return this.historyView(this.tokens.hasActivity ? currentRecord : undefined).sessions;
    }

    public view(): SessionView {
        const d = this.session.data;
        const ai = this.ai.view();
        const skillUsage = this.usage.view();
        const tokenUsage = this.tokens.view({ provider: ai.provider, model: ai.model, contextWindow: ai.models.find(m => m.id === ai.model)?.maxInputTokens || undefined, remainingSteps: this.remainingRequests() });
        tokenUsage.history = this.historyView(this.tokens.sessionRecord(this.sessionMeta(skillUsage.seen)));
        return {
            sessionId: d.sessionId,
            phase: d.phase,
            skills: this.skillsView(),
            ai,
            skillUsage,
            skillGrades: this.skillGrades(),
            guidelines: this.guidelines.view(text => splitSections([{ name: 'g', role: 'supporting', text }]).length),
            tokenUsage,
            prefs: { ...this.prefs },
            buildControls: this.buildControls(),
            vscodeLanguage: vscode.env.language || 'en',
            extensionVersion: String(this.context.extension?.packageJSON?.version ?? ''),
            settings: { ...d.settings, modelId: ai.model },
            documents: d.documents.map(({ text: _t, path: _p, ...rest }, i) => ({ ...rest, aiLabel: this.session.promptDocs()[i]?.label })),
            // The section fingerprint is for change tracking here; the panel never needs it.
            analysis: d.analysis ? { ...d.analysis, lldFingerprint: undefined } : undefined,
            lldChanges: this.lldChanges(),
            catalogDrift: this.catalogDrift,
            activeWorkflowIndex: d.activeWorkflowIndex,
            workflowJson: { definition: d.workflow.definition as SessionView['workflowJson']['definition'], kind: d.workflow.kind },
            triggerName: triggerName(d.workflow),
            containers: this.session.containers(),
            cursor: d.cursor,
            insertAt: this.session.insertAt(),
            steps: d.steps,
            decisions: d.decisions.slice(-120),
            pending: d.pending,
            busy: this.busy,
            now: Date.now(),
            issues: this.issues,
            saved: d.saved,
            saveAsNewVersion: this.saveTargetTaken(),
            canUndo: d.history.length > 0,
            canRedo: (d.redo?.length ?? 0) > 0,
            canResumeBuild: this.session.hasBuild,
            autoRun: this.autoRunView(),
            lastError: this.lastError,
            lastAdded: d.lastAdded,
            learning: this.learning.view(),
            judgesStale: this.learning.judges.length > 0 && this.judgedJson !== JSON.stringify(d.workflow),
            projectWorkflows: this.projectWorkflows(),
        };
    }

    // ── Several workflows: switch the canvas between them ─────────────────

    private planFor(name: string) {
        const root = this.workspaceRoot();
        if (!root) { throw new Error('Open a workspace folder first — the workflows are written into it.'); }
        return planPaths(root, this.config().get<string>('outputRoot') || 'src', this.session.data.settings.projectName, name);
    }

    /** Workflow folders of the project on disk (re-read at most every 2 s, and after a save or switch). */
    private diskCache: { key: string; at: number; names: string[] } | undefined;
    private projectFolders(): string[] {
        let projectDir: string;
        try { projectDir = this.planFor('x').projectDir; } catch { return []; }
        if (this.diskCache?.key === projectDir && Date.now() - this.diskCache.at < 2000) { return this.diskCache.names; }
        let names: string[] = [];
        try {
            names = fs.readdirSync(path.join(projectDir, 'pipeline'), { withFileTypes: true })
                .filter(e => e.isFile() && /\.json$/i.test(e.name) && WORKFLOW_NAME.test(e.name.replace(/\.json$/i, '')))
                .map(e => e.name.replace(/\.json$/i, '')).sort((a, b) => a.localeCompare(b));
        } catch { /* no project yet */ }
        this.diskCache = { key: projectDir, at: Date.now(), names };
        return names;
    }

    /** The workflows the canvas can switch to: in the project, on the shelf (this session) and the one on the canvas. */
    private projectWorkflows(): ProjectWorkflowView[] {
        const d = this.session.data;
        if (d.phase !== 'build' && !this.session.hasBuild) { return []; }
        const root = this.workspaceRoot() ?? '';
        const worst = (js: JudgeView[] | undefined) => js?.length ? (js.some(j => j.verdict === 'fail') ? 'fail' : js.some(j => j.verdict === 'needs-human') ? 'needs-human' : 'pass') : undefined;
        const out = new Map<string, ProjectWorkflowView>();
        for (const name of this.projectFolders()) {
            let plan;
            try { plan = this.planFor(name); } catch { continue; }
            out.set(name, { name, current: false, path: path.relative(root, plan.workflowFile), version: liveVersion(plan), unsaved: false });
        }
        for (const [name, b] of Object.entries(d.shelf ?? {})) {
            const x = out.get(name) ?? { name, current: false, unsaved: false };
            out.set(name, { ...x, unsaved: !b.saved, verdict: worst(b.judges) });
        }
        const cur = d.settings.workflowName;
        if (cur && this.session.hasBuild) {
            const x = out.get(cur) ?? { name: cur, current: true, unsaved: false };
            out.set(cur, { ...x, current: true, unsaved: !d.saved, verdict: worst(this.learning.judges) });
        }
        return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
    }

    /**
     * The switcher's entry: while a step is being recommended, or a full auto build runs, the running AI call is
     * stopped first (a full auto build after a confirmation) — the unfinished workflow goes on the shelf with its
     * steps and comes back as it was left. Saving, analysis and judging are not interrupted.
     */
    public async switchWorkflow(name: string): Promise<void> {
        const running = this.autoRunning;
        if (!running && (!this.busy || this.busy.kind !== 'recommend')) { this.openWorkflow(name); return; }
        if (running) {
            const ok = await vscode.window.showWarningMessage(
                'Stop the full auto build and open another workflow?',
                { modal: true, detail: 'The step being built is stopped. The workflow on the canvas stays in the workflow switcher with the steps built so far, and you can continue it step by step.' },
                'Stop and open');
            if (ok !== 'Stop and open') { return; }
        }
        this.cancel();
        // The stopped call ends by itself; the canvas is only touched after it has.
        for (let i = 0; i < 300 && (this.autoRunning || this.busy); i++) { await new Promise(r => setTimeout(r, 100)); }
        if (this.autoRunning || this.busy) { throw new Error('The running step did not stop in time — try again in a moment'); }
        this.openWorkflow(name);
    }

    /** Keeps the workflow on the canvas — with its judges — on the shelf before another takes its place. */
    private shelveCanvas(): void {
        this.session.shelve({ judges: this.learning.judges, judgedJson: this.judgedJson });
        this.learning.judges = [];
        this.judgedJson = '';
        this.diskCache = undefined;
    }

    /** The one catalog entry (trigger, action or connector operation) a node read from disk has the shape of. */
    private groundNode(kind: 'trigger' | 'action', def: JsonObject): { catalogId: string; tier?: string } | undefined {
        const lib = this.lib;
        const type = typeof def.type === 'string' ? def.type.toLowerCase() : '';
        if (!lib || !type) { return undefined; }
        const kinds = kind === 'trigger' ? ['trigger'] : ['action', 'connectorOperation'];
        const hits = lib.entriesOfKind(...kinds).filter(e => {
            const v = lib.codeViewObject(e.id, 'ground an opened workflow')?.value;
            return !!v && typeof v.type === 'string' && v.type.toLowerCase() === type;
        });
        return hits.length === 1 ? { catalogId: hits[0].id, tier: lib.tierOf(hits[0].id) } : undefined;
    }

    /**
     * Puts another workflow of the project on the canvas, to judge, correct (paste the actual workflow) or
     * save as a new version. The one on the canvas goes on the shelf first — unsaved changes, steps and judge
     * verdicts included — so nothing is lost. A shelved workflow comes back as it was (its steps keep their
     * catalog provenance); one only on disk is read from the project with its judge verdicts (JUDGE-<wf>.json).
     */
    public openWorkflow(name: string): void {
        const d = this.session.data;
        if (this.autoRunning) { throw new Error('A full auto build is running — press Stop first'); }
        if (this.busy) { throw new Error(`Busy: ${this.busy.text}`); }
        if (this.learning.judging) { throw new Error('The judges are still running on this workflow — wait for them, then switch'); }
        name = name.trim();
        if (!WORKFLOW_NAME.test(name)) { throw new Error('Not a workflow name'); }
        if (name === d.settings.workflowName && this.session.hasBuild) { this.session.resumeBuild(); this.changed(); return; }
        const plan = this.workspaceRoot() ? this.planFor(name) : undefined;
        const onDisk = plan ? readPipelineText(plan) : undefined;
        const shelved = d.shelf?.[name];
        if (onDisk === undefined && !shelved) { throw new Error(`${name} is not in the project`); }
        const outlineIndex = d.analysis?.workflows.findIndex(w => safeFolderName(w.name) === name) ?? -1;
        const sameAsDisk = (doc: WorkflowDoc) => {
            try { return onDisk !== undefined && JSON.stringify(JSON.parse(onDisk)) === JSON.stringify(JSON.parse(serializeWorkflow(doc))); } catch { return false; }
        };
        this.shelveCanvas();
        if (shelved && (!shelved.saved || sameAsDisk(shelved.workflow))) {
            // Work in progress, or exactly what is on disk: as it was left.
            const saved = shelved.saved && fs.existsSync(shelved.saved.workflowPath) ? shelved.saved : undefined;
            this.session.openBuild(name, { ...shelved, saved, activeWorkflowIndex: outlineIndex >= 0 ? outlineIndex : shelved.activeWorkflowIndex }, shelved.saved ? 'as saved' : 'with its unsaved changes');
            this.learning.judges = shelved.judges ?? [];
            this.judgedJson = shelved.judgedJson ?? '';
        } else {
            const doc = parseWorkflowText(onDisk!, 'Pipeline');
            const steps = this.session.stepsFromWorkflow(doc, (kind, def) => this.groundNode(kind, def));
            const mtime = fs.statSync(plan!.workflowFile).mtimeMs;
            this.session.openBuild(name, {
                workflow: doc, steps, activeWorkflowIndex: outlineIndex,
                saved: { workflowPath: plan!.workflowFile, reportPath: plan!.reportFile, created: [], skipped: [], at: mtime, version: liveVersion(plan!), opened: true },
            }, `from ${path.relative(this.workspaceRoot() ?? '', plan!.workflowFile)}${shelved ? ' (changed on disk since it was built here)' : ''}`);
            // The verdicts saved with this version, when they are about it.
            const j = tryReadJudges(plan!.judgeFile);
            // (Judged after this version was written — not before a hand edit of the pipeline file.)
            if (j.length && fs.statSync(plan!.judgeFile).mtimeMs + 1000 >= mtime) {
                this.learning.judges = j;
                this.judgedJson = JSON.stringify(doc);
            }
        }
        this.lastError = undefined;
        this.output.appendLine(`[build] opened ${name} on the canvas`);
        this.changed();
    }

    /**
     * Recommend requests still needed for the active workflow: one per pending outline item (the one
     * on screen is already answered) plus the final completeness check. 0 without an outline.
     */
    private remainingRequests(): number {
        const d = this.session.data;
        const o = this.session.outline;
        if (!o || d.pending?.done) { return 0; }
        const pending = (o.trigger.status === 'pending' ? 1 : 0) + o.steps.filter(s => s.status === 'pending').length;
        return d.pending?.source === 'builder' ? pending : pending + 1;
    }

    private setBusy(kind: BusyView['kind'], text: string, steps?: BusyView['steps']): void {
        this.busy = { kind, text, startedAt: Date.now(), ...(steps?.length ? { steps } : {}) };
        this.changeEmitter.fire();
    }

    private progress(text: string): void {
        if (this.busy) { this.busy = { ...this.busy, text }; this.changeEmitter.fire(); }
    }

    private async run<T>(kind: BusyView['kind'], text: string, fn: (token: vscode.CancellationToken) => Promise<T>, steps?: BusyView['steps']): Promise<T | undefined> {
        if (this.busy) { throw new Error(`Busy: ${this.busy.text}`); }
        this.cts = new vscode.CancellationTokenSource();
        this.lastError = undefined;
        this.setBusy(kind, text, steps);
        try {
            return await fn(this.cts.token);
        } catch (e) {
            const msg = (e as Error).message ?? String(e);
            if (msg !== 'Cancelled') { this.lastError = msg; }
            return undefined;
        } finally {
            this.busy = undefined;
            this.cts.dispose();
            this.cts = undefined;
            this.changed();
        }
    }

    /** Stops the running AI call — and a full auto build, which then stops before the next step. */
    public cancel(): void { this.autoCts?.cancel(); this.cts?.cancel(); }

    // ── Preferences ────────────────────────────────────────────────────────

    private setPrefs(p: Partial<UiPrefs>): void {
        if (p.theme && THEMES.includes(p.theme)) { this.prefs.theme = p.theme; }
        if (typeof p.accent === 'string' && (ACCENTS.includes(p.accent) || /^#[0-9a-f]{6}$/i.test(p.accent))) { this.prefs.accent = p.accent; }
        if (p.language && LANGUAGES.includes(p.language)) { this.prefs.language = p.language; }
        void this.context.globalState.update(PREFS_KEY, this.prefs);
        this.changeEmitter.fire();
    }

    // ── Documents ──────────────────────────────────────────────────────────

    /**
     * Reads a file (any supported format), has the AI read its pictures / PDF when the engineer
     * agrees, and adds it — protected — to the session.
     */
    public async addDocumentFromFile(file: string, role?: DocRole): Promise<void> {
        const input = readDocumentInput(file);
        const name = path.basename(file);
        const { text, notes } = await this.readPictures(name, input);
        const existing = this.session.data.documents.find(d => d.path === file);
        if (existing) { this.session.removeDocument(existing.id); }
        const doc = this.session.addDocument(name, text, role, privacyOptions(), file, { source: input.source, notes });
        this.logProtected(doc);
        for (const n of notes) { this.output.appendLine(`[documents] ${doc.name}: ${n}`); }
        this.changed();
    }

    /**
     * adfBuilder.documents.readImages: "never" at any level wins; "always" counts only in the user's own
     * settings, so a repository's .vscode/settings.json cannot switch off the question before pictures and
     * PDFs (which cannot be protected) leave the machine.
     */
    private readImagesMode(): 'ask' | 'always' | 'never' {
        const i = this.config().inspect<string>('documents.readImages');
        if (!i) { return 'ask'; }
        if ([i.globalValue, i.workspaceValue, i.workspaceFolderValue].includes('never')) { return 'never'; }
        return i.globalValue === 'always' ? 'always' : 'ask';
    }

    /** "Read pictures without asking" for the rest of this VS Code session, per engine. */
    private pictureConsent = new Set<string>();

    /**
     * Replaces the picture / PDF markers of a read document with the AI's transcription (or a
     * "not read" note). Pictures cannot be protected before they are sent, so the engineer is asked
     * first unless adfBuilder.documents.readImages is "always"; "never" skips them.
     */
    private async readPictures(docName: string, input: DocumentInput): Promise<{ text: string; notes: string[] }> {
        const notes = [...input.notes];
        if (!input.images.length) { return { text: input.text, notes }; }
        const pdf = input.kind === 'pdf';
        const what = pdf ? 'This PDF' : input.images.length === 1 ? (input.kind === 'picture' ? 'This picture' : '1 picture') : `${input.images.length} pictures`;
        const done = new Map<string, string>();
        const reasons = new Map<string, string>();
        let skipAll: string | undefined;
        let client: LlmClient | undefined;
        const mode = this.readImagesMode();
        if (mode === 'never') {
            skipAll = 'reading pictures with the AI is turned off (setting adfBuilder.documents.readImages)';
        } else {
            try { client = await this.ai.client(); } catch (e) { skipAll = `no AI engine is ready — ${(e as Error).message}`; }
        }
        if (client && !skipAll) {
            const readable = input.images.filter(i => !client!.canRead(i));
            for (const i of input.images) { const why = client.canRead(i); if (why) { reasons.set(i.id, why); } }
            if (!readable.length) {
                skipAll = reasons.get(input.images[0].id);
            } else if (mode !== 'always' && !this.pictureConsent.has(client.provider)) {
                const inDoc = input.kind === 'picture' || pdf ? '' : ` in ${docName}`;
                const choice = await vscode.window.showWarningMessage(
                    `${what}${inDoc} can be read by ${client.label} to get the diagram's boxes, arrows and labels.`,
                    { modal: true, detail: `${pdf ? 'The PDF is' : 'Pictures are'} sent as ${pdf ? 'it is' : 'they are'}: names, hosts or other values shown in ${pdf ? 'it' : 'them'} cannot be hidden before sending (the text the AI writes back is protected before it is stored or used). Diagrams saved as .drawio, .vsdx, draw.io PNG/SVG or PowerPoint shapes are read on this machine without the AI.\n\nSet adfBuilder.documents.readImages to "always" (in your user settings) or "never" to stop this question.` },
                    'Read with AI', 'Read with AI — don\'t ask again this session', 'Skip');
                if (choice === 'Read with AI — don\'t ask again this session') { this.pictureConsent.add(client.provider); }
                else if (choice !== 'Read with AI') { skipAll = 'skipped — you chose not to send it to the AI'; }
            }
            if (!skipAll) {
                const c = client;
                await this.run('describe', `Reading ${what.toLowerCase()}${pdf ? '' : ` in ${docName}`} with ${c.label}…`, async token => {
                    let n = 0;
                    for (const img of readable) {
                        n++;
                        if (token.isCancellationRequested) { reasons.set(img.id, 'cancelled'); continue; }
                        this.progress(pdf ? `${c.label} is reading ${img.name}…` : `${c.label} is reading picture ${n} of ${readable.length} (${img.name})…`);
                        try { done.set(img.id, await this.describeAttachment(c, docName, img, token)); }
                        catch (e) { reasons.set(img.id, (e as Error).message === 'Cancelled' ? 'cancelled' : (e as Error).message); }
                    }
                });
            }
        }
        const byId = new Map<string, string>();
        for (const img of input.images) {
            const t = done.get(img.id);
            if (t !== undefined) { byId.set(img.id, pdf ? t : describedBlock(img.name, t, client?.label ?? 'AI')); }
        }
        const notRead = input.images.filter(i => !byId.has(i.id));
        // A picture or PDF on its own has nothing else to read: say why instead of adding an empty document.
        if ((input.kind === 'picture' || pdf) && notRead.length) {
            throw new Error(`${docName} was not added: ${skipAll ?? reasons.get(notRead[0].id) ?? 'it could not be read'}${pdf ? '' : ' — or add the diagram as .drawio / .vsdx'}`);
        }
        const text = replaceImageMarkers(input.text, byId, id => {
            const img = input.images.find(i => i.id === id);
            return notReadBlock(img?.name ?? id, skipAll ?? reasons.get(id) ?? 'not read');
        });
        if (byId.size) { notes.push(pdf ? `transcribed by ${client?.label ?? 'the AI'} — check names and values against the PDF` : `${byId.size} picture(s) described by ${client?.label ?? 'the AI'} — check the labels`); }
        if (notRead.length) { notes.push(`${notRead.length} picture(s) not read: ${skipAll ?? [...new Set(notRead.map(i => reasons.get(i.id) ?? 'not read'))].join('; ')}`); }
        return { text: pdf ? `[Transcribed from the PDF ${docName} by ${client?.label ?? 'AI'} — values may be misread]\n${text}` : text, notes };
    }

    /** One picture / PDF → text, through the response cache and the token tracker. */
    private async describeAttachment(client: LlmClient, _docName: string, img: PendingImage, token: vscode.CancellationToken): Promise<string> {
        // No file name reaches the AI (they carry client, project and people names): neutral names only.
        const prompt = img.mime === 'application/pdf' ? pdfTranscriptionPrompt('attachment.pdf') : pictureTranscriptionPrompt(`${img.id}${path.extname(img.name).toLowerCase()}`);
        const sha = createHash('sha256').update(img.data).digest('hex');
        const cache = this.cacheIfEnabled() ? this.describeCache : undefined;
        const key = ResponseCache.key('describe', client.provider, client.modelId, `${prompt}\n${img.mime}:${sha}`);
        const call = this.tokens.begin('describe', `Read ${img.name}`, client, prompt);
        const hit = cache?.get(key, prompt.length);
        if (hit !== undefined) {
            this.tokens.end(call, { fromCache: true, answerChars: hit.length });
            this.output.appendLine(`[describe] ${img.name}: answered from the local response cache`);
            return hit;
        }
        let usage: CallUsage | undefined;
        try {
            // What the picture shows is sent (the engineer agreed); what it hides (EXIF GPS, author, embedded XML) is not.
            const sent = img.mime === 'application/pdf' ? img : { ...img, data: stripImageMetadata(img.data, img.mime) };
            const answer = await client.describe(prompt, [sent], token, u => { usage = u; });
            this.tokens.end(call, { fromCache: false, usage, answerChars: answer.length });
            this.output.appendLine(`[describe] ${img.name} (${(img.data.length / 1024).toFixed(0)} KB ${img.mime}) — ${client.provider}/${client.modelId}: ${answer.length} chars`);
            cache?.set(key, 'describe', answer);
            return answer;
        } catch (e) {
            const msg = (e as Error)?.message ?? String(e);
            this.tokens.fail(call, msg === 'Cancelled' ? 'cancelled' : 'error', msg, usage);
            throw e;
        }
    }

    public async pickDocuments(role: DocRole): Promise<void> {
        const picks = await vscode.window.showOpenDialog({
            canSelectMany: true,
            openLabel: role === 'lld' ? 'Add LLD / documents' : 'Add documents',
            title: role === 'lld'
                ? 'Select the LLD and any supporting documents, diagrams or screenshots (Word, PDF, draw.io, Visio, PowerPoint, Excel, PNG/JPEG, Markdown, text) — several files at once'
                : 'Add supporting documents (diagrams, screenshots, mapping sheets, samples, HLD…) — several files at once',
            filters: { 'Documents and diagrams': supportedExtensions(), 'All files': ['*'] },
            defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
        });
        const files = picks ?? [];
        // With no LLD yet, one of the picked files is the LLD (the one named like it, else the first
        // document that is not a picture); the rest support it.
        const isPicture = (f: vscode.Uri) => /\.(png|jpe?g|gif|webp|svg)$/i.test(f.fsPath);
        const lldFile = role === 'lld' && files.length
            ? (files.find(f => /(^|[^a-z])lld([^a-z]|$)|low[\s_-]?level/i.test(path.basename(f.fsPath))) ?? files.find(f => !isPicture(f)) ?? files[0])
            : undefined;
        const errors: string[] = [];
        // The LLD goes first so every other file is added after it, as supporting.
        for (const p of lldFile ? [lldFile, ...files.filter(f => f !== lldFile)] : files) {
            try { await this.addDocumentFromFile(p.fsPath, role === 'lld' ? (p === lldFile ? 'lld' : 'supporting') : role); } catch (e) { errors.push(`${path.basename(p.fsPath)}: ${(e as Error).message}`); }
        }
        if (errors.length) { void vscode.window.showErrorMessage(errors.join('\n')); }
    }

    /**
     * The engineer's sample for a component question (an existing workflow, an action, a payload,
     * code): read like any document and kept as "Sample — <component>: <file>".
     */
    public async attachSample(questionId: string): Promise<void> {
        const q = this.session.data.analysis?.openQuestions.find(x => x.id === questionId);
        if (!q) { throw new Error('That question is no longer open — run Analyze again'); }
        const picks = await vscode.window.showOpenDialog({
            canSelectMany: false,
            openLabel: 'Attach sample',
            title: `Sample for ${q.component ?? q.id}: an existing pipeline.json, an activity, a payload or a script it calls`,
            filters: { 'Samples': ['json', 'txt', 'md', 'liquid', 'xml', 'xslt', 'cs', 'ps1', 'js', 'ts', 'py', 'yaml', 'yml', ...supportedExtensions()], 'All files': ['*'] },
            defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
        });
        const file = picks?.[0]?.fsPath;
        if (!file) { return; }
        // Code files are read as text, never run.
        const input = /\.(cs|ps1|js|ts|py)$/i.test(file)
            ? { text: fs.readFileSync(file, 'utf8'), images: [], notes: [], kind: 'text' as const, source: 'code' }
            : readDocumentInput(file);
        const { text, notes } = await this.readPictures(path.basename(file), input);
        const doc = this.session.attachSample(questionId, path.basename(file), text, privacyOptions(), file, { source: input.source, notes });
        this.logProtected(doc);
        this.output.appendLine(`[documents] sample for ${q.component ?? q.id}: ${doc.name} (${doc.chars} chars)`);
        this.changed();
    }

    /** An answer: a long one (pasted workflow / code) is kept as a sample document instead. */
    public answerQuestion(id: string, answer: string): void {
        const q = this.session.data.analysis?.openQuestions.find(x => x.id === id);
        if (!q) { return; }
        if (answer.length > LONG_ANSWER_CHARS) {
            if (answer.length > 2_000_000) { throw new Error('The answer is larger than 2 MB — attach it as a file instead'); }
            const doc = this.session.attachSample(id, 'pasted answer', answer, privacyOptions());
            this.logProtected(doc);
            this.session.answerQuestion(id, `See the sample "${doc.name}" (${doc.chars.toLocaleString('en-US')} characters).`);
        } else {
            this.session.answerQuestion(id, answer);
        }
        // What was prepared without this answer is asked for again.
        if (this.planned) {
            const items = q.step ? this.planned.items.filter(x => x.stepRef?.toLowerCase() !== q.step!.toLowerCase()) : [];
            this.planned = items.length ? { ...this.planned, items } : undefined;
        }
        this.changed();
    }

    // ── Analyze / build ────────────────────────────────────────────────────

    private async requireReady(): Promise<{ lib: SkillsLibrary; client: LlmClient }> {
        if (!this.lib) { throw new Error(`Skills are not loaded: ${this.skillsError ?? 'unknown error'}. Use "Select Skills Folder…".`); }
        return { lib: this.lib, client: await this.ai.client() };
    }

    /** Configured terms the stored documents were protected with (their TERM-NN numbers are positions in it). */
    private protectedTerms = normalizeTerms(privacyOptions().sensitiveTerms);

    /** Re-protects the stored documents with the current privacy settings. */
    private reprotectDocuments(): void {
        const old = this.protectedTerms;
        const privacy = privacyOptions();
        const next = normalizeTerms(privacy.sensitiveTerms);
        // A term that moved or was removed: map its old placeholders back first, so numbering never goes stale.
        const moved = old.some((t, i) => next[i] !== t);
        const n = this.session.reprotect(privacy, moved ? t => restoreText(t, termResolver(old)) : undefined);
        this.protectedTerms = next;
        if (n) { this.output.appendLine(`[privacy] ${n} more value(s) hidden in the documents after the privacy settings changed.`); }
        this.changed();
    }

    /** "Hide a word": adds it to adfBuilder.privacy.sensitiveTerms and protects every document again. */
    public async hideTerm(term: string): Promise<void> {
        const t = term.trim();
        if (t.length < 2 || t.length > 120) { throw new Error('Enter the word or name to hide (2–120 characters)'); }
        const current = normalizeTerms(this.config().get<string[]>('privacy.sensitiveTerms') ?? []);
        if (!current.some(x => x.toLowerCase() === t.toLowerCase())) {
            const target = vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
            await this.config().update('privacy.sensitiveTerms', [...current, t], target);
        }
        this.reprotectDocuments();
    }

    /** Value-free note of what was protected in a document. */
    private logProtected(doc: { name: string; redactions: Record<string, number>; redactedTotal: number }): void {
        if (doc.redactedTotal) {
            this.output.appendLine(`[privacy] ${doc.name}: ${doc.redactedTotal} sensitive value(s) replaced before any text reaches the AI (${describeCounts(doc.redactions)}) — personal data (LBO-12), credentials and client-confidential values.`);
        }
    }

    /**
     * The current workflow as the AI may see it: every sensitive value replaced by a [HIDDEN:…]
     * placeholder that remembers the trigger / action it came from (restored locally, into that
     * action only, when the model repeats it). Configured terms become [CONFIDENTIAL:TERM-NN].
     */
    public protectedWorkflow(): { doc: WorkflowDoc; json: string; vault: PlaceholderVault } {
        const d = this.session.data;
        // Sticky notes are for the people reading the canvas: they never go to a model.
        const definition = withoutNotes(d.workflow.definition);
        const r = protectJson({ definition, kind: d.workflow.kind }, { ...privacyOptions(), hidden: true });
        if (r.total) { this.output.appendLine(`[privacy] pipeline: ${r.total} value(s) kept on this machine as [HIDDEN:…] (${describeCounts(r.counts)})`); }
        return { doc: { ...d.workflow, ...r.value }, json: JSON.stringify(r.value), vault: r.vault };
    }

    /**
     * Analyzes the documents into the outline. `fresh` (Re-analyze) always asks the model: a cached
     * answer to the same documents would give back the very outline the engineer asked to redo.
     */
    public async analyze(opts: { fresh?: boolean } = {}): Promise<void> {
        if (!this.session.data.documents.some(d => d.role === 'lld')) { throw new Error('Add the LLD first'); }
        const { lib, client } = await this.requireReady();
        await this.run('analyze', `Reading the LLD with ${client.label}…`, async token => {
            const activity = this.usage.begin('analyze', 'LLD analysis');
            try {
                const input = await this.analyzeInput(lib, client);
                const model = `${client.provider}/${client.modelId}`;
                const prompt = this.usage.within(activity, () => buildAnalyzePrompt(input));
                // The documents as the model read them (protected): every fact's quote is checked against this text.
                const readText = input.docs.map(x => `${x.name}\n${x.text}`).join('\n\n');
                let raw: unknown;
                let mode: NonNullable<Analysis['mode']> = 'single';
                let failed: string[] = [];
                if (analyzePromptTruncates(prompt) && this.config().get<boolean>('analysis.staged', true)) {
                    // Too large for one request: the workflows first, then one request per workflow — instead of cutting the documents off.
                    ({ raw, failed } = await this.usage.within(activity, () => this.stagedAnalysis(input, client, token, !!opts.fresh)));
                    mode = 'staged';
                } else {
                    this.output.appendLine(`[analyze] ${model}, prompt ${prompt.length} chars`);
                    this.progress(`${client.label} is mapping LLD sections to triggers and actions…`);
                    const res = await this.trackedJson('analyze', 'LLD analysis', client, prompt, token, {
                        cache: this.cacheIfEnabled(), kind: 'analyze', refresh: !!opts.fresh, schema: analysisSchema('analyze', !!input.templates),
                        cacheIf: v => parseAnalysis(v, lib, model).workflows.length > 0,
                    });
                    this.output.appendLine(`[analyze] ${describeUsage(res, prompt.length)}`);
                    raw = res.value;
                }
                const privacy = privacyOptions();
                // Configured sensitive terms come back as [CONFIDENTIAL:TERM-NN]; put the real names back locally.
                const parsed = this.usage.within(activity, () => parseAnalysis(raw, lib, model, readText));
                const checked = await this.checkStepTemplates(lib, client, parsed, raw, splitSections(input.docs), token);
                const analysis = restoreDeep(checked, termResolver(privacy.sensitiveTerms ?? []));
                if (!analysis.workflows.length) { throw new Error('No workflow found in the LLD. Check the document, or skip analysis and build directly.'); }
                // A workflow the documents name but the outline left out is asked about, never dropped silently.
                const docsText = restoreText(this.session.promptDocs().map(x => `${x.name}\n${x.text}`).join('\n\n'), termResolver(privacy.sensitiveTerms ?? []));
                const coverage = checkWorkflowCoverage(analysis, docsText);
                analysis.openQuestions.push(...coverage);
                const ids = new Set(analysis.openQuestions.map(q => q.id));
                for (const name of failed) {
                    let k = 1;
                    while (ids.has(`A${k}`)) { k++; }
                    ids.add(`A${k}`);
                    analysis.openQuestions.push({ id: `A${k}`, severity: 'MAJOR', workflow: name, question: `The outline of workflow "${name}" is incomplete: the documents were analyzed in parts and the part for this workflow failed. Press Re-analyze to try again, or build its steps one at a time.` });
                }
                const final = this.usage.within(activity, () => this.enrichAnalysis(lib, analysis, mode));
                this.session.setAnalysis(final);
                const unknown = (final.components ?? []).filter(c => !c.known);
                const gaps = final.openQuestions.filter(q => q.kind === 'gap').length;
                const summary = `${final.workflows.length} workflow(s), ${final.openQuestions.length} open question(s)${unknown.length ? `, ${unknown.length} component(s) to describe` : ''}${gaps ? `, ${gaps} step(s) without a catalog building block` : ''}${final.facts?.length ? `, ${final.facts.filter(f => f.verified).length}/${final.facts.length} facts verified` : ''}`;
                this.usage.end(activity, 'done', summary);
                this.output.appendLine(`[analyze] ${summary}${mode === 'staged' ? ' (analyzed in parts)' : ''}`);
                if (final.workflowPlan) { this.output.appendLine(`[analyze] workflow plan: ${final.workflowPlan.reasoning.replace(/\s+/g, ' ').slice(0, 600)}`); }
                for (const c of final.components ?? []) { this.output.appendLine(`[analyze] component ${c.name}: ${c.known ? `known as ${c.knownAs}` : `unknown — question ${c.questionId}`}`); }
                if (coverage.length) { this.output.appendLine(`[analyze] ${coverage.length} workflow name(s) in the documents are not in the outline: ${coverage.map(q => q.lldRef).join(', ')}`); }
                if (final.coverage?.uncovered.length) { this.output.appendLine(`[analyze] ${coverageText(final.coverage)}`); }
            } catch (e) {
                this.usage.end(activity, (e as Error).message === 'Cancelled' ? 'cancelled' : 'error', (e as Error).message);
                throw e;
            }
        });
    }

    /** What every analysis prompt is built from: the documents, the guidelines and the answers given so far. */
    private async analyzeInput(lib: SkillsLibrary, client: LlmClient): Promise<AnalyzeInput> {
        const budget = Math.min(client.budgetChars, this.config().get<number>('maxDocumentChars', 120000) + 60000);
        const profile = this.session.data.settings.profile === 'auto' ? undefined : this.session.data.settings.profile;
        this.progress('Reading the project guidelines…');
        await this.guidelines.ensureReady();
        const docs = this.session.promptDocs();
        const lldText = docs.filter(x => x.role === 'lld').map(x => x.text).join('\n\n');
        // Answers from an earlier pass go back in (protected like everything the engineer types).
        const privacy = privacyOptions();
        const answers = this.session.givenAnswers().map(a => ({ ...a, question: this.session.protect(a.question, privacy), answer: this.session.protect(a.answer, privacy) }));
        return {
            lib, docs, profile, budgetChars: budget, language: languageName(this.uiLanguage()),
            guidelines: pickGuidelines(splitSections(this.guidelines.docs()), lldText.slice(0, 30_000), GUIDELINE_BUDGET.analyze),
            onGuideline: g => this.recordGuideline(g),
            answers,
            templates: this.templatesWanted(client),
        };
    }

    /** Whether the analysis writes step templates (build.stepTemplates). A small model gets the shorter answer it can finish. */
    private templatesWanted(client: LlmClient): boolean {
        if (!this.stepTemplates()) { return false; }
        if (modelTier(client.modelId) !== 'lean') { return true; }
        this.output.appendLine(`[analyze] ${client.label} is a small model: no step templates — the steps are built from the LLD as before. Analyze with a larger model to get them.`);
        return false;
    }

    private stepTemplates(): boolean { return this.config().get<boolean>('build.stepTemplates', true) !== false; }

    /**
     * The step templates checked in code (templateCheck.ts): mistakes of the answer go back to the AI once, in one
     * small request for all steps; what is still open, and what the LLD does not say, becomes a question.
     */
    private async checkStepTemplates(lib: SkillsLibrary, client: LlmClient, parsed: Analysis, raw: unknown, sections: DocSection[], token: vscode.CancellationToken): Promise<Analysis> {
        if (!this.stepTemplates()) { return parsed; }
        const report = checkTemplates(lib, parsed, sections, raw);
        for (const i of report.other.slice(0, 10)) { this.output.appendLine(`[analyze] answer format: ${i.path || 'answer'} — ${i.message}`); }
        const steps = parsed.workflows.flatMap(w => templateItems(w));
        const written = steps.filter(x => x.template).length;
        if (!written) { return parsed; }
        let analysis = parsed;
        let findings = report.findings;
        const wrong = findings.filter(f => FIXABLE.has(f.kind));
        this.output.appendLine(`[analyze] step templates: ${written} of ${steps.length}; ${wrong.length} mistake(s), ${findings.length - wrong.length} gap(s) in the LLD`);
        for (const f of findings.slice(0, 40)) { this.output.appendLine(`[analyze]   ${f.workflow} ${f.step}: ${f.kind} — ${f.message}`); }
        const request = templateRepairPrompt(lib, parsed, findings, sections);
        if (request) {
            this.progress(`${client.label} is correcting ${wrong.length} mistake(s) in the step templates…`);
            try {
                const r = await this.trackedJson('analyze', 'Correct step templates', client, request, token, { cache: this.cacheIfEnabled(), kind: 'analyze-templates', schema: TEMPLATE_REPAIR_ANSWER.json });
                const fixed = applyTemplateRepair(lib, parsed, r.value, findings, sections);
                analysis = fixed.analysis;
                findings = fixed.findings;
                this.output.appendLine(`[analyze] step templates: ${fixed.fixed} step(s) corrected, ${findings.length} finding(s) left; ${describeUsage(r, request.length)}`);
            } catch (e) {
                if ((e as Error)?.message === 'Cancelled' || token.isCancellationRequested) { throw e; }
                this.output.appendLine(`[analyze] the step templates could not be corrected (${(e as Error).message}) — the findings become questions`);
            }
        }
        return { ...analysis, openQuestions: [...analysis.openQuestions, ...templateQuestions(analysis, findings)] };
    }

    /** The engineer has read a workflow's step templates. */
    public approveTemplates(workflow: string): void {
        const w = this.session.data.analysis?.workflows.find(x => x.name === workflow);
        if (!w) { throw new Error(`No pipeline "${workflow}" in the outline`); }
        if (!hasTemplates(w)) { throw new Error(`${workflow} has no step templates`); }
        w.templatesApproved = true;
        this.session.log('accepted', `Step templates of ${workflow} approved`);
        this.changed();
    }

    /** What a person should know before a build starts from templates nobody has approved; undefined when there is nothing to say. */
    private unapproved(workflows: OutlineWorkflow[]): string | undefined {
        const list = this.stepTemplates() ? workflows.filter(w => hasTemplates(w) && !w.templatesApproved) : [];
        if (!list.length) { return undefined; }
        const open = (this.session.data.analysis?.openQuestions ?? []).filter(q => q.kind === 'template' && !q.answer && !q.sampleDocId && list.some(w => w.name === q.workflow)).length;
        return `The step templates of ${list.map(w => w.name).join(', ')} are not approved yet${open ? ` (${open} open question${open === 1 ? '' : 's'} about them)` : ''}. Every step is built from its template: read them in the outline first, or approve them now.`;
    }

    /**
     * Staged analysis of documents too large for one request: pass 1 decides the workflows from the
     * section map and the sections that decide them; pass 2 outlines each workflow from its own
     * sections (the rules are the stable prefix, read from the provider's cache after pass 1). A
     * workflow whose pass 2 fails keeps its pass-1 entry and is named in `failed`.
     */
    private async stagedAnalysis(input: AnalyzeInput, client: LlmClient, token: vscode.CancellationToken, fresh: boolean): Promise<{ raw: unknown; failed: string[] }> {
        const sections = splitSections(input.docs);
        const cache = this.cacheIfEnabled();
        const listed = (v: unknown): Array<Record<string, unknown>> => {
            const w = v && typeof v === 'object' ? (v as Record<string, unknown>).workflows : undefined;
            return Array.isArray(w) ? w.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];
        };
        const planPrompt = buildAnalyzePlanPrompt({ ...input, sections });
        const planChars = promptText(planPrompt).length;
        this.output.appendLine(`[analyze] ${client.provider}/${client.modelId}: the documents do not fit one request — analyzing in parts; pass 1 prompt ${planChars} chars`);
        this.progress(`The documents are too large for one request — ${client.label} is deciding the workflows (pass 1)…`);
        const plan = await this.trackedJson('analyze', 'LLD analysis — pass 1 (workflows)', client, planPrompt, token, {
            cache, kind: 'analyze-plan', refresh: fresh, schema: analysisSchema('plan', false), cacheIf: v => listed(v).length > 0,
        });
        this.output.appendLine(`[analyze] pass 1: ${describeUsage(plan, planChars)}`);
        const planned = listed(plan.value).slice(0, 20);
        const names = planned.map((w, i) => (typeof w.name === 'string' && w.name.trim() ? w.name.trim() : `workflow ${i + 1}`));
        const parts: Array<unknown | undefined> = [];
        const failed: string[] = [];
        // The workflows are outlined independently of each other, so up to PASS2_PARALLEL run at a time
        // (the order of `parts` is kept; the shared prefix is already in the provider's cache after pass 1).
        let done = 0;
        const outline = async (i: number): Promise<void> => {
            if (token.isCancellationRequested) { throw new Error('Cancelled'); }
            this.progress(`${client.label} is outlining ${names[i]} (pass 2, ${done}/${planned.length} done)…`);
            // The guidelines were recorded with pass 1; the same ones go into every pass.
            const prompt = buildAnalyzeWorkflowPrompt({ ...input, onGuideline: undefined, sections, workflow: planned[i], others: names.filter((_, k) => k !== i) });
            try {
                const res = await this.trackedJson('analyze', `LLD analysis — pass 2 (${names[i]})`, client, prompt, token, {
                    cache, kind: 'analyze-workflow', refresh: fresh, schema: analysisSchema('analyze', !!input.templates), cacheIf: v => listed(v).length > 0,
                });
                this.output.appendLine(`[analyze] pass 2 ${names[i]}: ${describeUsage(res, promptText(prompt).length)}`);
                parts[i] = res.value;
            } catch (e) {
                if ((e as Error)?.message === 'Cancelled' || token.isCancellationRequested) { throw e; }
                this.output.appendLine(`[analyze] pass 2 for ${names[i]} failed (${(e as Error).message}) — it keeps its pass-1 entry without steps`);
                parts[i] = undefined;
                failed.push(names[i]);
            }
            done++;
        };
        let next = 0;
        const worker = async (): Promise<void> => { while (next < planned.length) { await outline(next++); } };
        const results = await Promise.allSettled(Array.from({ length: Math.min(PASS2_PARALLEL, planned.length) }, worker));
        const cancelled = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (cancelled) { throw cancelled.reason; }
        return { raw: mergeStagedAnalysis(plan.value, parts), failed };
    }

    /**
     * What code adds to a new analysis: the accepted work of the earlier outline carried over, fact
     * versions, questions for steps no catalog entry fits, LLD coverage and the documents'
     * fingerprint (change tracking).
     */
    private enrichAnalysis(lib: SkillsLibrary, fresh: Analysis, mode: NonNullable<Analysis['mode']>): Analysis {
        const prev = this.session.data.analysis;
        const docs = this.trackedDocs();
        const fingerprint = fingerprintDocs(docs);
        let a = fresh;
        if (prev) {
            const changes = prev.lldFingerprint ? diffFingerprints(prev.lldFingerprint, fingerprint) : [];
            a = carryOverProgress(prev, fresh, changes);
            if (a !== fresh) { this.output.appendLine(`[analyze] accepted work of the earlier outline is kept${changes.length ? ` (${changes.length} document section(s) changed — affected accepted steps are marked for review)` : ''}`); }
        }
        if (a.facts?.length) {
            const diff = diffFacts(prev?.facts, a.facts);
            const moved = diff.added.length + diff.changed.length + diff.removed.length > 0;
            const version = prev?.facts?.length ? (prev.factsVersion ?? 1) + (moved ? 1 : 0) : 1;
            a = { ...a, facts: versionFacts(prev?.facts, a.facts, version), factsVersion: version };
            if (prev?.facts?.length && moved) { this.output.appendLine(`[analyze] fact sheet v${version}: ${diff.added.length} new, ${diff.changed.length} changed, ${diff.removed.length} gone`); }
        }
        return {
            ...a,
            openQuestions: [...a.openQuestions, ...gapQuestions(lib, a), ...duplicateQuestions(a, docs)],
            coverage: restoreDeep(lldCoverage(docs, a), termResolver(privacyOptions().sensitiveTerms ?? [])),
            lldFingerprint: fingerprint,
            mode,
        };
    }

    /** The documents as the prompts carry them (protected), without samples attached as answers (those are answers, not the design). */
    private trackedDocs(): ContextDoc[] {
        const samples = new Set((this.session.data.analysis?.openQuestions ?? []).map(q => q.sampleDocId).filter((x): x is string => !!x));
        return this.session.data.documents.filter(d => !samples.has(d.id)).map(d => ({ name: d.name, role: d.role, text: d.text }));
    }

    private lldChangeMemo: { key: string; view?: LldChangeView } | undefined;

    /** How the documents changed since the outline was made (computed again only when the documents or the outline change). */
    private lldChanges(): LldChangeView | undefined {
        const a = this.session.data.analysis;
        if (!a?.lldFingerprint) { return undefined; }
        const key = JSON.stringify([a.at, a.lldFingerprint.at, this.session.data.documents.map(d => [d.id, d.role, d.sha256, d.text.length]), (a.openQuestions ?? []).map(q => q.sampleDocId ?? '')]);
        if (this.lldChangeMemo?.key === key) { return this.lldChangeMemo.view; }
        let view: LldChangeView | undefined;
        try {
            const changes = diffFingerprints(a.lldFingerprint, fingerprintDocs(this.trackedDocs()));
            view = changeView(a, changes, a.lldFingerprint.sections.length);
            if (view) { view = restoreDeep(view, termResolver(privacyOptions().sensitiveTerms ?? [])); }
        } catch (e) {
            this.output.appendLine(`[lld] change check failed: ${(e as Error).message}`);
        }
        this.lldChangeMemo = { key, view };
        return view;
    }

    /** The engineer reviewed an item marked by an LLD change (a step, or the whole workflow without `step`). */
    public clearStale(workflow: string, step?: string): void {
        const w = this.session.data.analysis?.workflows.find(x => x.name === workflow);
        if (!w) { throw new Error(`No pipeline "${workflow}" in the outline`); }
        if (step) {
            const s = w.steps.find(x => x.id === step);
            if (!s) { throw new Error(`No step ${step} in ${workflow}`); }
            delete s.stale;
        } else {
            delete w.stale;
        }
        this.session.log('accepted', `Reviewed after the LLD change: ${workflow}${step ? ` ${step}` : ''}`);
        this.changed();
    }

    /**
     * After the documents changed: 'delta' reads only the changed sections again and updates the
     * workflows they affect (accepted work is kept, affected steps are marked for review); 'full'
     * analyzes everything again (accepted work is still carried over); 'keep' takes the documents
     * as they are without asking the AI. Without a mode the suggestion of the change check is used.
     */
    public async reanalyzeChanges(mode?: 'delta' | 'full' | 'keep'): Promise<void> {
        const prev = this.session.data.analysis;
        if (!prev) { throw new Error('Analyze the LLD first'); }
        if (!prev.lldFingerprint) { return this.analyze({ fresh: true }); }
        const docs = this.trackedDocs();
        const now = fingerprintDocs(docs);
        const changes = diffFingerprints(prev.lldFingerprint, now);
        const view = changeView(prev, changes, prev.lldFingerprint.sections.length);
        if (mode === 'keep') {
            this.session.updateAnalysis({ ...prev, lldFingerprint: now, coverage: restoreDeep(lldCoverage(docs, prev), termResolver(privacyOptions().sensitiveTerms ?? [])) });
            this.session.log('accepted', 'LLD changes taken as they are', view ? `${view.changed.length} section(s); the outline was not analyzed again` : 'no change');
            this.changed();
            return;
        }
        if (!view) { throw new Error('The documents have not changed since the outline was made'); }
        if ((mode ?? view.suggest) === 'full') { return this.analyze({ fresh: true }); }
        const { lib, client } = await this.requireReady();
        let needFull = false;
        await this.run('analyze', `Reading the changed LLD sections with ${client.label}…`, async token => {
            const activity = this.usage.begin('analyze', 'LLD delta analysis');
            try {
                const input = await this.analyzeInput(lib, client);
                const model = `${client.provider}/${client.modelId}`;
                const sections = splitSections(input.docs);
                const edited = new Set(changes.filter(c => c.change !== 'removed').map(c => `${c.doc}\n${c.path}`));
                const changed = sections.filter(s => edited.has(`${s.doc}\n${s.path}`));
                // More changed text than one request holds: the full analysis (staged when needed) is the safe way.
                if (changed.reduce((n, s) => n + s.text.length, 0) > input.budgetChars * 0.6) {
                    this.output.appendLine('[analyze] the changed sections are too large for a delta update — analyzing everything again');
                    this.usage.end(activity, 'done', 'too large for a delta — full analysis');
                    needFull = true;
                    return;
                }
                const affected = new Set(view.affected.map(x => x.workflow.toLowerCase()));
                const previous = prev.workflows.filter(w => affected.has(w.name.toLowerCase()));
                const prompt = this.usage.within(activity, () => buildDeltaAnalyzePrompt({
                    ...input, sections, changed,
                    removed: changes.filter(c => c.change === 'removed').map(c => `${this.session.docLabel(c.doc)} › ${c.path}`),
                    previous, allWorkflows: prev.workflows.map(w => w.name),
                }));
                this.output.appendLine(`[analyze] delta: ${view.changed.length} changed section(s), ${previous.length} affected workflow(s), prompt ${promptText(prompt).length} chars`);
                this.progress(`${client.label} is updating the outline for the changed sections…`);
                const res = await this.trackedJson('analyze', 'LLD delta analysis', client, prompt, token, {
                    cache: this.cacheIfEnabled(), kind: 'analyze-delta', schema: analysisSchema('delta', !!input.templates),
                    cacheIf: v => !!v && typeof v === 'object' && Array.isArray((v as Record<string, unknown>).workflows),
                });
                this.output.appendLine(`[analyze] ${describeUsage(res, promptText(prompt).length)}`);
                const privacy = privacyOptions();
                const back = termResolver(privacy.sensitiveTerms ?? []);
                const readText = input.docs.map(x => `${x.name}\n${x.text}`).join('\n\n');
                const delta = parseAnalysis(res.value, lib, model, readText, prev.workflows);
                // Components the delta does not repeat still count as known to the templates.
                const known = [...(delta.components ?? []), ...(prev.components ?? [])];
                const { components: _all, ...checkedDelta } = await this.checkStepTemplates(lib, client, { ...delta, components: known }, res.value, sections, token);
                const parsed = restoreDeep(checkedDelta, back);
                const rawRemoved = (res.value as Record<string, unknown> | undefined)?.removedWorkflows;
                const removedWorkflows = (Array.isArray(rawRemoved) ? rawRemoved : []).filter((x): x is string => typeof x === 'string').map(x => restoreText(x, back));
                let merged = mergeAnalysis(prev, { workflows: parsed.workflows, facts: parsed.facts, openQuestions: parsed.openQuestions, removedWorkflows }, view, changes, now);
                merged = { ...merged, openQuestions: [...merged.openQuestions, ...gapQuestions(lib, merged), ...duplicateQuestions(merged, docs)] };
                merged.coverage = restoreDeep(lldCoverage(docs, merged), back);
                this.session.updateAnalysis(merged);
                const stale = merged.workflows.reduce((n, w) => n + w.steps.filter(s => s.stale).length + (w.stale ? 1 : 0), 0);
                const summary = `${parsed.workflows.length} workflow(s) updated, ${removedWorkflows.length} no longer described, ${stale} item(s) to review`;
                this.session.log('accepted', 'Outline updated for the LLD changes', summary);
                this.usage.end(activity, 'done', summary);
                this.output.appendLine(`[analyze] delta: ${summary}`);
            } catch (e) {
                this.usage.end(activity, (e as Error).message === 'Cancelled' ? 'cancelled' : 'error', (e as Error).message);
                throw e;
            }
        });
        // Decided inside the delta run, which must end before another analysis can start.
        if (needFull) { await this.analyze({ fresh: true }); }
    }

    public startBuilding(index: number): void {
        // The workflow on the canvas stays reachable from the workflow switcher.
        if (this.session.hasBuild) { this.shelveCanvas(); }
        this.forgetPrepared();
        this.usage.run('start', 'Start building (skeleton)', () => this.session.startBuilding(this.lib, index));
        this.changed();
        if (this.session.data.settings.autoAdvance && this.ai.isReady()) { this.recommendInBackground(); }
    }

    // ── Full auto build ────────────────────────────────────────────────────

    private autoCts: vscode.CancellationTokenSource | undefined;
    private autoRun: AutoRunView | undefined;

    public get autoRunning(): boolean { return !!this.autoRun?.running; }

    /** The run with its last workflow is being saved (and judged): every step is decided. */
    private autoSaving = false;

    /** The run as it is right now: the counts of the workflow being built are read from the canvas, not kept until it ends. */
    private autoRunView(): AutoRunView | undefined {
        const run = this.autoRun;
        if (!run) { return undefined; }
        const results = run.results.map(r => ({ ...r }));
        if (!run.running) { return { ...run, results }; }
        const now = results[results.length - 1];
        if (now && !now.saved && !now.stopped) {
            const steps = this.session.data.steps;
            now.steps = steps.length;
            now.todos = steps.reduce((k, x) => k + x.todos.length, 0);
        }
        const o = this.session.outline;
        const items = now && o ? [o.trigger, ...o.steps] : [];
        const phase = !this.autoSaving ? 'build' : this.learning.judging ? 'judge' : 'save';
        return { ...run, results, live: { done: items.filter(x => x.status !== 'pending').length, total: items.length, phase } };
    }

    /**
     * Full auto: builds each chosen outline workflow without stopping — recommend, accept the primary
     * recommendation, repeat until the AI says the workflow is complete — then saves it (create-only,
     * a free "-vN" name when it exists) and moves on. Stops on Stop, an error or the step limit; the
     * unfinished workflow stays on the canvas to continue step by step.
     */
    public async autoBuild(indices: number[]): Promise<AutoRunView | undefined> {
        const list = await this.prepareAutoBuild(indices);
        return list ? this.runAutoBuild(list) : undefined;
    }

    /** Checks and the one confirmation of a full auto build; the outline indices to build, or undefined when declined. */
    public async prepareAutoBuild(indices: number[]): Promise<number[] | undefined> {
        if (this.autoRunning) { throw new Error('A full auto build is already running'); }
        if (this.busy) { throw new Error(`Busy: ${this.busy.text}`); }
        const a = this.session.data.analysis;
        if (!a || !a.workflows.length) { throw new Error('Analyze the LLD first — full auto builds the workflows of the outline'); }
        const list = Array.from(new Set(indices)).filter(i => Number.isInteger(i) && i >= 0 && i < a.workflows.length);
        if (!list.length) { throw new Error('No workflow to build'); }
        if (!this.workspaceRoot()) { throw new Error('Open a workspace folder first — full auto saves every workflow into it.'); }
        await this.requireReady();

        // The confirmations step by step asks for, asked once for the whole run.
        const s = this.session;
        const open = (a.openQuestions ?? []).filter(q => !q.answer && !q.sampleDocId && (q.severity === 'BLOCKER' || q.kind === 'component' || q.kind === 'workflow'));
        const resumes = !!this.reviewStop && this.reviewStop.workflow === s.outline?.name && list.some(i => a.workflows[i].name === this.reviewStop!.workflow);
        const unsaved = !resumes && s.hasBuild && !s.data.saved && (s.data.steps.length > 0 || !!triggerName(s.data.workflow));
        const notApproved = this.unapproved(list.map(i => a.workflows[i]));
        if (open.length || unsaved || notApproved) {
            const lines = [
                notApproved ?? '',
                open.length ? `${open.length} question${open.length === 1 ? ' is' : 's are'} unanswered — those parts become <TODO:…> values.` : '',
                unsaved ? `The workflow on the canvas (${s.data.steps.length} step${s.data.steps.length === 1 ? '' : 's'}, not saved) is replaced.` : '',
            ].filter(Boolean);
            const ok = await vscode.window.showWarningMessage(
                `Build ${list.length} workflow${list.length === 1 ? '' : 's'} automatically?`,
                { modal: true, detail: `${lines.join('\n')}\nEach workflow takes the primary recommendation at every step and is saved without asking. A workflow that exists gets a new version: the current one is kept in the project's .versions folder, not deleted.` },
                'Build automatically');
            if (ok !== 'Build automatically') { return undefined; }
            if (notApproved) { for (const i of list) { const w = a.workflows[i]; if (hasTemplates(w) && !w.templatesApproved) { this.approveTemplates(w.name); } } }
        }
        return list;
    }

    /** The full auto run itself (after prepareAutoBuild). The run is visible in view().autoRun from the first line. */
    public async runAutoBuild(list: number[]): Promise<AutoRunView> {
        if (this.autoRunning) { throw new Error('A full auto build is already running'); }
        const s = this.session;
        const a = s.data.analysis;
        if (!a || list.some(i => !a.workflows[i])) { throw new Error('The outline changed — analyze again'); }
        const cts = new vscode.CancellationTokenSource();
        this.autoCts = cts;
        // A workflow stopped for review is continued first (it is the one on the canvas).
        const stopped = this.reviewStop ? list.findIndex(i => a.workflows[i].name === this.reviewStop!.workflow) : -1;
        if (stopped > 0) { list = [list[stopped], ...list.filter((_, k) => k !== stopped)]; }
        const run: AutoRunView = { running: true, total: list.length, index: 0, step: 0, results: [], startedAt: Date.now() };
        this.autoRun = run;
        this.lastError = undefined;
        this.output.appendLine(`[auto] full auto build of ${list.length} workflow(s): ${list.map(i => a.workflows[i].name).join(', ')}`);
        this.changed(false);
        try {
            for (let n = 0; n < list.length && !run.stoppedReason; n++) {
                const idx = list[n];
                const w = a.workflows[idx];
                run.index = n;
                run.workflow = w.name;
                run.step = 0;
                // Several workflows: each is saved under its own outline name (not the previous one's
                // "-v2"). One workflow keeps a name the engineer chose, as Start building does.
                // The previous workflow (saved and judged) stays reachable from the workflow switcher.
                // After a stop for review the workflow on the canvas is continued, not started again.
                const resume = this.reviewStop?.workflow === w.name && s.hasBuild && !s.data.saved && s.outline?.name === w.name;
                this.reviewStop = undefined;
                if (resume) {
                    this.output.appendLine(`[auto] ${w.name}: continuing the workflow on the canvas after the review stop`);
                } else {
                    if (s.hasBuild) { this.shelveCanvas(); }
                    if (list.length > 1) { s.data.settings.workflowName = ''; }
                    this.usage.run('start', `Full auto: start ${w.name}`, () => s.startBuilding(this.lib, idx));
                }
                const profile = s.effectiveProfile();
                const result: AutoRunView['results'][number] = { workflow: w.name, profile, steps: 0, todos: 0, errors: 0 };
                run.results.push(result);
                s.log('accepted', `Full auto build of ${w.name}`, `profile ${profile ?? 'none'}${w.profileReason ? ` — ${w.profileReason}` : ''}`);
                this.output.appendLine(`[auto] ${n + 1}/${list.length} ${w.name} — profile ${profile ?? 'none'}`);
                this.changed();

                const before = this.recommendUsage();
                const stop = await this.autoSteps(w, run, cts.token);
                const used = this.recommendUsage();
                result.usage = Object.fromEntries(Object.entries(used).map(([k, v]) => [k, Math.max(0, v - before[k as keyof BuildUsageView])])) as unknown as BuildUsageView;
                result.steps = s.data.steps.length;
                result.todos = s.data.steps.reduce((k, x) => k + x.todos.length, 0);
                result.unverified = s.data.steps.filter(x => !x.tier || !VERIFIED.has(x.tier)).length;
                result.skipped = (s.outline?.steps ?? []).filter(x => x.status === 'skipped').length;
                this.revalidate();
                result.errors = this.issues.filter(i => i.severity === 'error').length;
                result.warnings = this.issues.filter(i => i.severity === 'warning').length;
                this.output.appendLine(`[auto] ${w.name}: ${buildUsageText(result.usage)}; ${result.steps} step(s), ${result.todos} TODO(s), ${result.errors} error(s)`);
                if (stop) {
                    result.stopped = stop;
                    run.stoppedReason = stop === 'Stopped' ? 'Stopped' : `${w.name}: ${stop}`;
                    break;
                }
                this.autoSaving = true;
                this.changed(false);
                try { await this.save({ auto: true }); } finally { this.autoSaving = false; }
                const saved = s.data.saved;
                if (this.lastError || !saved) {
                    result.stopped = `not saved: ${this.lastError ?? 'nothing was written'}`;
                    run.stoppedReason = `${w.name}: ${result.stopped}`;
                    break;
                }
                const root = this.workspaceRoot() ?? '';
                result.saved = path.relative(root, saved.workflowPath);
                result.report = path.relative(root, saved.reportPath);
                this.output.appendLine(`[auto] ${w.name} saved to ${result.saved} — ${result.steps} step(s), ${result.todos} TODO(s), ${result.errors} error(s), ${result.unverified} not on a verified catalog entry, ${result.skipped} outline item(s) skipped`);
                if (cts.token.isCancellationRequested) { run.stoppedReason = 'Stopped'; }
            }
        } catch (e) {
            const msg = (e as Error).message ?? String(e);
            run.stoppedReason = msg;
            const last = run.results[run.results.length - 1];
            if (last && !last.saved && !last.stopped) { last.stopped = msg; }
        } finally {
            run.running = false;
            run.endedAt = Date.now();
            run.workflow = undefined;
            this.autoCts = undefined;
            cts.dispose();
            const saved = run.results.filter(r => r.saved).length;
            this.output.appendLine(`[auto] done — ${saved}/${run.total} saved${run.stoppedReason ? `; stopped: ${run.stoppedReason}` : ''}`);
            this.changed();
        }
        return run;
    }

    /** Requests that repeated, repaired or corrected an answer, in this session (see BuildUsageView). */
    private extraRequests = 0;
    /** What the recommendations of this session took so far: a build is the difference of two readings. */
    private recommendUsage(): BuildUsageView {
        const k = this.tokens.view().byKind.find(x => x.kind === 'recommend');
        return { requests: k?.requests ?? 0, extra: this.extraRequests, localHits: k?.localHits ?? 0, inputTokens: k?.inputTokens ?? 0, outputTokens: k?.outputTokens ?? 0 };
    }

    /** The answers of a unit request, waiting to be checked and added one at a time (full auto). */
    private planned: { items: RawRecommendation[]; extras: NormalizeExtras } | undefined;
    /** Outline steps that had their turn in a unit request and did not fit: recommended on their own. */
    private readonly single = new Set<string>();
    /** An item that did not fit, and the name it had: what the step is called in the end replaces it in the rest of the unit. */
    private misfit: { step: string; name: string } | undefined;
    /** Sections a step's answer said it could not see ("<TODO:see LLD …>"): quoted when it is recommended again. */
    private readonly wantedSections = new Map<string, DocSection[]>();

    /**
     * Whether full auto asks for the connected steps of a unit in one request
     * (`adfBuilder.build.planFirst`): 'auto' on every model but the small ones, 'always', or 'off'.
     */
    private unitsWanted(client: LlmClient): boolean {
        const v = this.config().get<string>('build.planFirst', 'auto');
        return v === 'always' || (v !== 'off' && modelTier(client.modelId) !== 'lean');
    }

    /** The steps of the next unit request: fewer than two and nothing is gained, the per-step request is used. */
    private unitStepsNow(lib: SkillsLibrary): OutlineStep[] {
        const unit = this.session.nextUnit(lib);
        if (!unit || unit.alone) { return []; }
        const stop = unit.steps.findIndex(s => this.single.has(s.id));
        const steps = stop < 0 ? unit.steps : unit.steps.slice(0, stop);
        return steps.length >= 2 ? steps : [];
    }

    /** Warnings that mean a planned item does not fit the workflow as it is now (it is then recommended on its own). */
    private static readonly PLAN_MISFIT = /does not exist|is not in |refers to an activity that is not|the pipeline does not declare|No valid sibling|Replaces the current trigger|not in the skills catalog|replaced by a TODO|written as a TODO|\((?:REF-ORDER|FACT-CONFLICT|DUPLICATE)\)/;
    /**
     * Check findings the tool corrects before a step is used (build.autoFix): a read out of order, a value that
     * contradicts an LLD fact, a duplicate activity, a user property the LLD asks for. An unknown activity or variable has its own repair call
     * (repairFindings), and a cycle cannot be built: runAfter is wired by the tool from the placement.
     */
    private static readonly AUTO_FIX = /\((?:REF-ORDER|FACT-CONFLICT|DUPLICATE|USER-PROPERTY)\)/;

    /** Why a recommendation should be looked at by a person before it is accepted (build.autoReview), or undefined. */
    private static reviewReason(r: Recommendation): string | undefined {
        if (!r.grounded) { return 'it is not built on a catalog entry'; }
        if (!r.tier || !VERIFIED.has(r.tier)) { return `it is built on a ${r.tier ?? 'not verified'} catalog entry (never seen in a real project)`; }
        const f = r.warnings.find(w => BuilderController.AUTO_FIX.test(w) || w.includes('(OUTLINE-EXTRA)'));
        return f ? f : undefined;
    }

    /** Set when full auto stopped for review: the next run continues that workflow from the canvas instead of starting it again. */
    private reviewStop: { workflow: string } | undefined;

    /**
     * The planned item of the next outline step, checked against the workflow as it is now. Undefined when there is
     * none or it does not fit: that step is then recommended on its own, and the other items of the unit stay.
     */
    private async takePlanned(lib: SkillsLibrary, token: vscode.CancellationToken, tag: string): Promise<{ rec: Recommendation; name: string } | undefined> {
        const p = this.planned;
        const next = nextPendingStep(this.session.outline);
        if (!p || next?.kind !== 'step' || !next.id) { return undefined; }
        const i = p.items.findIndex(x => x.stepRef?.toLowerCase() === next.id!.toLowerCase());
        const [found] = i < 0 ? [] : p.items.splice(i, 1);
        if (!p.items.length) { this.planned = undefined; }
        this.single.add(next.id);
        if (!found) { this.extraRequests++; this.output.appendLine(`[${tag}] unit: the answer has no item for ${next.id} — recommending it on its own`); return undefined; }
        // The outline decides the container: the AI's name for one that this unit created may differ from the action's.
        const container = this.session.stepContainer(next.id);
        const item = container ? { ...found, container } : found;
        const dropped: string[] = [];
        const recs = this.session.normalizeRecommendations(lib, [item], newId('p'), { ...p.extras, dropped });
        const client = await this.ai.routineClient() ?? await this.ai.client();
        await this.repairFindings(recs, client, token, 1);
        await this.correctStep(lib, recs, client, token, p.extras);
        if (token.isCancellationRequested) { return undefined; }
        const misfit = recs[0]?.warnings.find(x => BuilderController.PLAN_MISFIT.test(x))
            ?? (recs[0] && this.autoRunning && this.buildControls().autoReview ? BuilderController.reviewReason(recs[0]) : undefined);
        if (recs.length !== 1 || misfit) {
            this.output.appendLine(`[${tag}] unit: ${next.id} ${misfit ? `does not fit (${misfit})` : dropped[0] ?? 'could not be built'} — recommending it on its own, the rest of the unit stays`);
            this.misfit = { step: next.id, name: found.name };
            this.extraRequests++;
            return undefined;
        }
        return { rec: recs[0], name: found.name };
    }

    /** Full auto: the planned item of the next step, accepted when it fits. */
    private async acceptPlanned(lib: SkillsLibrary, token: vscode.CancellationToken): Promise<boolean> {
        const got = await this.takePlanned(lib, token, 'auto');
        if (!got) { return false; }
        this.session.setPending({ requestId: got.rec.id.replace(/-\d+$/, ''), recommendations: [got.rec], done: false, source: 'builder', at: Date.now() });
        this.renamePlanned(got.name, this.session.accept(0).name);
        return true;
    }

    // ── Steps prepared ahead (step by step) ────────────────────────────────

    /** The build the prepared steps belong to: another workflow or a new analysis starts without any. */
    private preparedFor: string | undefined;
    /** The engineer chose the container for the next step: it is recommended on its own, for that place. */
    private cursorPicked = false;
    /** The prepared step the engineer is looking at, under the name the AI gave it. */
    private shown: { step: string; name: string } | undefined;

    private forgetPrepared(): void {
        this.planned = undefined;
        this.misfit = undefined;
        this.shown = undefined;
        this.preparedFor = undefined;
        this.cursorPicked = false;
        this.single.clear();
        this.wantedSections.clear();
    }

    /**
     * Step by step (build.prepareAhead): the next step from an earlier request, or one request for the next steps of
     * the unit, of which the first is shown. Every step is still checked against the workflow as it is and decided
     * one at a time. Undefined = recommend the next step on its own, as before.
     */
    private async recommendPrepared(): Promise<Recommendation[] | undefined> {
        const d = this.session.data;
        const o = this.session.outline;
        if (this.autoRunning || d.phase !== 'build' || !o || !triggerName(d.workflow) || d.pending?.source === 'copilot-agent') { return undefined; }
        if (!this.config().get<boolean>('build.prepareAhead', true)) { return undefined; }
        const key = JSON.stringify([d.sessionId, o.name, d.analysis?.at ?? 0]);
        if (this.preparedFor !== key) { this.forgetPrepared(); this.preparedFor = key; }
        const { lib, client } = await this.requireReady();
        const next = nextPendingStep(o);
        // A place picked on the canvas is for this one step: the prepared ones were placed without it.
        if (next?.kind !== 'step' || !next.id || this.session.insertAt() || this.cursorPicked || !this.unitsWanted(client)) { return undefined; }
        const has = (id: string) => !!this.planned?.items.some(x => x.stepRef?.toLowerCase() === id.toLowerCase());
        if (!has(next.id)) {
            if (this.single.has(next.id)) { return undefined; }
            // Only what is not prepared yet: after a change these are the steps that depended on it.
            const unit = this.unitStepsNow(lib);
            const stop = unit.findIndex(s => has(s.id));
            const steps = stop < 0 ? unit : unit.slice(0, stop);
            if (steps.length < 2) { return undefined; }
            const built = this.ruleBuilt(lib, newId('r'));
            if (built) { this.changed(); return built; }
            const kept = this.planned?.items ?? [];
            this.planned = undefined;
            this.output.appendLine(`[recommend] ${steps.map(s => s.id).join(', ')} in one request — shown one at a time`);
            const answered = await this.recommendNow(undefined, { plan: steps });
            const planned = this.planned as { items: RawRecommendation[]; extras: NormalizeExtras } | undefined;
            if (!answered && !this.lastError) { return []; } // stopped
            if (this.lastError) { this.output.appendLine(`[recommend] the request for several steps failed (${this.lastError}) — asking for ${next.id} on its own`); this.lastError = undefined; }
            const got = new Set((planned?.items ?? []).map(x => x.stepRef?.toLowerCase()));
            for (const s of steps) { if (!got.has(s.id.toLowerCase())) { this.single.add(s.id); } }
            if (planned) { planned.items.push(...kept); }
            if (!has(next.id)) { return undefined; }
        }
        let stopped = false;
        const recs = await this.run('recommend', `Checking ${next.id}: ${next.title}…`, async token => {
            const got = await this.takePlanned(lib, token, 'recommend');
            stopped = token.isCancellationRequested;
            if (!got || stopped) { return undefined; }
            const left = (this.planned as { items: RawRecommendation[] } | undefined)?.items.length ?? 0;
            this.shown = { step: next.id!, name: got.name };
            this.session.setPending({ requestId: got.rec.id.replace(/-\d+$/, ''), recommendations: [got.rec], done: false, source: 'builder', at: Date.now(), prepared: { left } });
            this.output.appendLine(`[recommend] ${next.id}: ${got.rec.name} — prepared by an earlier request, ${left} more ready`);
            return [got.rec];
        });
        return stopped ? [] : recs;
    }

    /** After a decision step by step: the prepared steps follow the new name, and those that depended on a changed or refused step are dropped. */
    private settlePrepared(step: string | undefined, how: { name?: string; changed: boolean }): void {
        const shown = this.shown;
        const missed = this.misfit;
        this.shown = undefined;
        this.cursorPicked = false;
        if (!this.planned || !step) { return; }
        const was = shown?.step.toLowerCase() === step.toLowerCase() ? shown.name : missed?.step.toLowerCase() === step.toLowerCase() ? missed.name : undefined;
        if (missed && missed.step.toLowerCase() === step.toLowerCase()) { this.misfit = undefined; }
        const o = this.session.outline;
        if (how.changed && o) {
            const items = this.planned.items;
            const gone = dependentSteps(o, step, was, Object.fromEntries(items.filter(x => x.stepRef).map(x => [x.stepRef!, x])));
            const kept = items.filter(x => !gone.has((x.stepRef ?? '').toLowerCase()));
            if (kept.length < items.length) { this.output.appendLine(`[recommend] ${step} changed: ${items.length - kept.length} prepared step(s) that depend on it are asked for again, ${kept.length} kept`); }
            this.planned = kept.length ? { ...this.planned, items: kept } : undefined;
        }
        if (was && how.name) { this.renamePlanned(was, how.name); }
    }

    /** The planned items that refer to an action by the name the AI gave it, after the workflow named it `to`. */
    private renamePlanned(from: string, to: string): void {
        if (this.planned && from !== to) { this.planned.items = this.planned.items.map(x => renameReferences(x, from, to)); }
    }

    /** Recommend → accept the primary until the AI reports the workflow complete. Returns why it stopped early. */
    private async autoSteps(w: OutlineWorkflow, run: AutoRunView, token: vscode.CancellationToken): Promise<string | undefined> {
        this.forgetPrepared();
        // Room for every outline step, the containers they go in and the completeness check.
        const cap = Math.min(60, Math.max(12, (w.steps.length + 1) * 2 + 6));
        try {
            for (;;) {
                if (token.isCancellationRequested) { return 'Stopped'; }
                if (run.step >= cap) { return `step limit (${cap}) reached before the AI reported the workflow complete`; }
                if (this.lib && triggerName(this.session.data.workflow)) {
                    this.closeOpenPaths();
                    // One request per unit of connected steps; whatever does not fit is recommended on its own below.
                    if (!this.planned) {
                        const steps = this.unitStepsNow(this.lib);
                        if (steps.length && this.unitsWanted(await this.ai.client())) {
                            const built = this.ruleBuilt(this.lib, newId('r'));
                            if (built) { this.session.accept(0); run.step++; this.changed(); continue; }
                            this.output.appendLine(`[auto] unit: ${steps.map(s => s.id).join(', ')} in one request`);
                            await this.recommend(undefined, { plan: steps });
                            if (token.isCancellationRequested) { return 'Stopped'; }
                            if (this.lastError) { this.output.appendLine(`[auto] unit request failed (${this.lastError}) — continuing step by step`); this.lastError = undefined; }
                            // Nothing usable came back: these steps are not asked for together again.
                            if (!this.planned) { for (const s of steps) { this.single.add(s.id); } }
                        }
                    }
                    if (this.planned && await this.acceptPlanned(this.lib, token)) {
                        run.step++;
                        this.changed();
                        continue;
                    }
                    if (token.isCancellationRequested) { return 'Stopped'; }
                }
                this.lastError = undefined;
                await this.recommend();
                if (token.isCancellationRequested) { return 'Stopped'; }
                if (this.lastError) { return this.lastError; }
                const pending = this.session.data.pending;
                if (!pending) { return 'no recommendation came back'; }
                if (pending.done) { return undefined; }
                if (!pending.recommendations.length) {
                    // No catalog entry fits: the step is skipped (its gap question stays open) instead of an improvised definition.
                    if (!pending.gap || pending.gap.step === 'TRIGGER') { return pending.gap ? `no catalog trigger fits: ${pending.gap.reason}` : 'no recommendation came back'; }
                    if (!pending.gap.step) {
                        // Every outline item is decided: there is no step to skip, so asking again gives the same answer.
                        this.output.appendLine(`[auto] ${w.name}: every outline item is decided and nothing in the catalog fits what is left (${pending.gap.reason}) — finished, noted as an open question`);
                        this.session.noteOpenEnd(w.name, pending.gap.reason);
                        this.session.skip(`every outline item is decided; no catalog building block fits what is left: ${pending.gap.reason}`);
                        return undefined;
                    }
                    this.output.appendLine(`[auto] ${w.name} ${pending.gap.step}: no catalog building block fits — skipped (${pending.gap.reason})`);
                    this.session.skip(`no catalog building block fits: ${pending.gap.reason}`);
                    run.step++;
                    this.changed();
                    continue;
                }
                const rec = pending.recommendations[0];
                // build.autoReview: a step a person should see first is left on the canvas and the run stops.
                const why = this.buildControls().autoReview ? BuilderController.reviewReason(rec) : undefined;
                if (why) {
                    this.reviewStop = { workflow: w.name };
                    return `stopped for review at "${rec.name}" because ${why} — accept, refine or skip it, then build the rest automatically`;
                }
                // The primary recommendation, as Accept would take it — but no grade or learning
                // signal: nobody chose it.
                const name = this.session.accept(0).name;
                const was = this.misfit as { step: string; name: string } | undefined;
                if (was && was.step.toLowerCase() === rec.stepRef?.toLowerCase()) { this.renamePlanned(was.name, name); this.misfit = undefined; }
                run.step++;
                this.changed();
            }
        } finally {
            this.planned = undefined;
        }
    }

    /** Fire-and-forget recommend (auto-advance, webview button): errors surface in the UI. */
    private recommendInBackground(feedback?: string): void {
        this.recommend(feedback).catch((e: Error) => {
            this.lastError = e.message ?? String(e);
            this.changed(false);
        });
    }

    /**
     * Asks the AI engine for the next step and shows it as the pending recommendation. With
     * build.prepareAhead the steps after it are prepared by the same request and shown when their turn comes.
     */
    public async recommend(feedback?: string, opts: { plan?: OutlineStep[] } = {}): Promise<Recommendation[] | undefined> {
        if (!feedback && !opts.plan) {
            this.closeOpenPaths();
            const ready = await this.recommendPrepared();
            if (ready) { return ready; }
        }
        return this.recommendNow(feedback, opts);
    }

    /** After the last outline step: a failure that would leave the run Succeeded gets its Fail step (ERR-03). */
    private closeOpenPaths(): void {
        if (!this.lib || this.session.data.phase !== 'build') { return; }
        const added = this.session.addFailureSteps(this.lib);
        if (added.length) {
            this.output.appendLine(`[build] a failure would leave the run Succeeded (ERR-03) — added ${added.map(s => `${s.id} "${s.title}"`).join('; ')}`);
            this.changed();
        }
    }

    /**
     * One request to the AI engine: for the next step (shown as the pending recommendation) or, with `opts.plan`
     * (the steps of a unit), for those outline items together — the answers are then kept in `planned`, nothing
     * is shown or accepted here.
     */
    private async recommendNow(feedback?: string, opts: { plan?: OutlineStep[] } = {}): Promise<Recommendation[] | undefined> {
        const d = this.session.data;
        if (d.phase !== 'build') { throw new Error('Start building a workflow first'); }
        // A pending proposal from the Copilot agent is answered with the feedback instead.
        if (d.pending?.source === 'copilot-agent' && feedback) {
            this.resolveAgent(d.pending.requestId, `The user asked you to change the proposal: ${feedback}`);
            this.session.setPending(undefined);
            this.changed();
            return undefined;
        }
        const { lib, client } = await this.requireReady();
        if (feedback && d.pending?.source === 'builder' && d.pending.recommendations[0]) { this.grade(d.pending.recommendations[0], 'refined'); }
        if (feedback && d.pending?.source === 'builder' && d.pending.recommendations[0] && this.learning.recording) {
            this.learning.recorder.decision('refined', d.pending.recommendations[0], { note: feedback });
        }
        const next = nextPendingStep(this.session.outline);
        const plan = opts.plan?.length ? opts.plan : undefined;
        const label = plan ? `outline items ${plan.map(s => s.id).join(', ')}` : !triggerName(d.workflow) ? 'the trigger' : next ? `${next.id ?? 'next step'}: ${next.title}` : 'the next step';
        const asked = plan ?? (next ? [next] : []);
        return this.run('recommend', `Choosing ${label}…`, async token => {
            const activity = this.usage.begin('recommend', `${plan ? 'Plan' : 'Recommend'} ${label}`);
            try {
                const requestId = newId('r');
                // Outline decided and error handling in place: the workflow is complete — no AI call that
                // could only invent more (an engineer's Refine text still asks the AI).
                const finished = !plan && !feedback ? this.session.outlineFinished() : undefined;
                if (finished) {
                    this.session.setPending({ requestId, recommendations: [], done: true, doneReason: finished, source: 'builder', at: Date.now(), noAi: true });
                    this.output.appendLine(`[recommend] ${label}: workflow complete without an AI call — ${finished}`);
                    this.usage.end(activity, 'done', 'workflow complete (no AI call)');
                    return [];
                }
                // Every outline item is decided and the AI already said nothing fits this very workflow: not asked again.
                const atEnd = !plan && !feedback ? this.nothingLeft : undefined;
                if (atEnd && atEnd.key === this.endState()) {
                    const doneReason = `Every outline item is decided and no catalog entry fits what is left: ${atEnd.reason}`;
                    this.session.noteOpenEnd(this.session.outline!.name, atEnd.reason);
                    this.session.setPending({ requestId, recommendations: [], done: true, doneReason, source: 'builder', at: Date.now(), noAi: true });
                    this.output.appendLine(`[recommend] ${label}: not asked again — ${doneReason}`);
                    this.usage.end(activity, 'done', 'nothing left to add (no AI call)');
                    return [];
                }
                await this.guidelines.ensureReady();
                const ctx = this.session.buildContext(lib, { version: this.guidelines.version(), docs: this.guidelines.docs() });
                const lldSetting = this.config().get<LldContextSetting>('tokens.lldContext', 'auto');
                const maxDocs = this.config().get<number>('maxDocumentChars', 120000);
                // A cached whole LLD only when it is cheaper for this workflow than fresh sections per step:
                // its outline steps + trigger + error handling + the final "done" call.
                const costHint = client.cachesPrefix && this.session.outline
                    ? { expectedSteps: this.session.outline.steps.length + 4, cacheWriteFactor: client.provider === 'claude' && promptCacheTtl() === '5m' ? 1.25 : 2 }
                    : undefined;
                const templates = this.stepTemplates() ? templatesFor(this.session.outline, plan) : undefined;
                const lldMode = chooseLldMode(['auto', 'full', 'relevant'].includes(lldSetting) ? lldSetting : 'auto', ctx.docsChars, client.cachesPrefix, !!this.session.outline, maxDocs, costHint);
                if (ctx.fresh) {
                    this.output.appendLine(`[skills] routed from the LLD for this build: ${ctx.routed.map(r => `${r.name} (${r.reasons.join('; ')})`).join(', ') || 'none'}`);
                }
                // Nothing the engineer typed or built reaches the model unprotected.
                const privacy = privacyOptions();
                const conventions = this.projectConventions();
                const connectionKeys = (sp: string | undefined, managed: boolean | undefined) => connectionKeysFor(conventions, sp, !!managed);
                const outlineName = this.session.outline?.name;
                const gapOf = (reason: string, need?: string) => {
                    const step = next?.kind === 'trigger' ? 'TRIGGER' : next?.id;
                    const q = d.analysis?.openQuestions.find(x => x.kind === 'gap' && x.workflow === outlineName && x.step === step);
                    return { reason, ...(need ? { need } : {}), ...(step ? { step } : {}), ...(q ? { questionId: q.id } : {}) };
                };

                if (!plan && !feedback) {
                    const built = this.usage.within(activity, () => this.ruleBuilt(lib, requestId));
                    if (built) { this.usage.end(activity, 'done', `${built[0].name} (no AI call)`); return built; }
                }

                const wf = this.protectedWorkflow();
                const safeFeedback = feedback ? this.session.protect(feedback, privacy) : undefined;
                const safeQuestions = (d.analysis?.openQuestions ?? []).map(q => (q.answer ? { ...q, answer: this.session.protect(q.answer, privacy) } : q));
                const safeDecisions = d.decisions.map(x => (x.detail ? { ...x, detail: this.session.protect(x.detail, privacy) } : x));
                // A large workflow goes out shortened: the actions this step touches stay whole.
                const shortened = this.config().get<boolean>('tokens.summarizeWorkflow', true)
                    ? templates && !feedback ? compactWorkflow(wf.doc, this.templateActions(templates.map(t => t.template))) : summarizeWorkflow(wf.doc, this.fullActions(feedback, plan ? plan[0].id : next?.id))
                    : { json: wf.json, summarized: [] };
                const slotMode = this.config().get<boolean>('build.catalogAssembly', true);
                // Value control: fact references in the answer and strict values (both off unless switched on).
                const valueControl = this.valueControl();
                // Slim tier (T-1): a plain step is sent without the catalog id list and with the situational rules
                // left out; when the answer does not stay within the candidates, the full prompt is sent instead.
                const tier = tierPolicy(modelTier(client.modelId));
                if (tier.hint && !this.tierHinted.has(client.modelId)) { this.tierHinted.add(client.modelId); this.output.appendLine(`[ai] ${client.label}: ${tier.hint}`); }
                const slimState = [d.sessionId, outlineName, next?.id ?? next?.kind, d.steps.length, d.decisions.length].join('|');
                const slimWanted = tier.slim && this.config().get<boolean>('tokens.slimPrompt', true)
                    && (plan ? isPlainUnit(lib, plan) : isPlainStep(lib, this.session.outline, { feedback }))
                    // The slim prompt already found no answer for this step as it is now: not asked twice.
                    && this.slimMiss !== slimState;
                let wantSections = next?.id && !plan ? this.wantedSections.get(next.id) : undefined;
                let shownSections: DocSection[] = [];
                const planPlaces = plan ? Object.fromEntries(Object.entries(this.session.unitPlaces(plan)).map(([k, v]) => [k, placeText(v) ?? ''])) : undefined;
                const buildFor = (slim: boolean, narrow = true, only?: string[]) => this.usage.within(activity, () => {
                    const ids = only ?? (plan ? this.session.planCandidateIds(lib, plan) : this.session.candidateIds(lib, feedback, valueControl.choose && narrow));
                    const budget = Math.min(client.budgetChars, this.config().get<number>('maxDocumentChars', 120000) + 90000);
                    return {
                        candidateIds: ids,
                        prompt: buildRecommendPrompt({
                            slim,
                            lib,
                            docs: this.session.promptDocs(),
                            profile: this.session.effectiveProfile(),
                            workflowName: d.settings.workflowName,
                            // Compact JSON: the model reads structure, not indentation (~40% fewer characters).
                            workflowJson: shortened.json,
                            workflowNote: summaryNote(shortened.summarized) || undefined,
                            hasTrigger: !!triggerName(d.workflow),
                            containers: this.session.containers(),
                            cursor: d.cursor,
                            outline: this.session.outline,
                            openQuestions: safeQuestions,
                            decisions: safeDecisions,
                            feedback: safeFeedback,
                            candidateIds: ids,
                            budgetChars: budget,
                            language: languageName(this.uiLanguage()),
                            routedSkills: ctx.routed.map(r => r.name),
                            stepActions: this.session.stepActions(),
                            guidelines: ctx.guidelines,
                            onGuideline: g => this.recordGuideline(g),
                            lldMode,
                            sections: ctx.sections,
                            analysis: d.analysis,
                            components: d.analysis?.components,
                            samples: this.session.componentSamples(),
                            slotMode,
                            facts: this.session.facts(lib),
                            conventions: conventionsText(conventions) || undefined,
                            // No provider prompt cache (Copilot, Gemini, watsonx, Bob): every character is paid on every
                            // step, so the skill rules are chosen per step instead of for the whole build.
                            perStepRules: !client.cachesPrefix,
                            planSteps: plan,
                            planPlaces,
                            wantSections,
                            onSections: x => { shownSections = x; },
                            factRefs: valueControl.factRefs,
                            templates: !!templates,
                            triggerId: d.steps.find(s => s.kind === 'trigger')?.catalogId,
                        }),
                    };
                });
                const chosen = !plan && valueControl.choose ? this.session.chosenCandidate(lib, feedback) : undefined;
                if (chosen) { this.output.appendLine(`[recommend] ${label}: the tool chose ${chosen.id} — ${chosen.reason} (Refine shows every candidate)`); }
                let slim = slimWanted;
                let { prompt, candidateIds } = buildFor(slim);
                let promptChars = promptText(prompt).length;
                this.output.appendLine(`[recommend] ${label} — ${client.provider}/${client.modelId} — catalog: ${candidateIds.join(', ')} — ${slim ? 'SLIM ' : ''}prompt ${promptChars} chars (stable prefix ${prompt.stable.length}${client.cachesPrefix ? ', provider-cached' : ''}, per-step ${prompt.dynamic.length}), LLD ${lldMode}${shortened.summarized.length ? `, ${shortened.summarized.length} action(s) shortened` : ''}`);
                this.progress(`${client.label} is applying ${activity.uses.length} skill reads (${candidateIds.length} catalog shapes) — ≈${Math.round(promptChars / 3).toLocaleString('en-US')} prompt tokens${client.cachesPrefix ? `, ${Math.round((100 * prompt.stable.length) / Math.max(1, promptChars))}% cacheable` : ''}…`);
                const routine = await this.ai.routineClient();
                const ask = async () => {
                    const r = await this.trackedJson('recommend', `${plan ? 'Plan' : 'Recommend'} ${label}${slim ? ' (slim)' : ''}`, client, prompt, token, {
                        lldMode,
                        cache: this.cacheIfEnabled(), kind: plan ? 'recommend-plan' : 'recommend',
                        cacheIf: v => { const x = parseRecommendations(v, plan ? plan.length : 3); return x.done || x.items.length > 0 || !!x.noneFits; },
                        schema: RECOMMEND_SCHEMA, structuredKind: 'recommend', effort: effortFor('recommend'),
                        ...(routine ? { repairClient: routine } : {}),
                    });
                    this.output.appendLine(`[recommend] ${describeUsage(r, promptChars)}${r.repaired ? ` (JSON ${r.repaired === 'local' ? 'fixed locally' : r.repaired === 'call' ? 'fixed by a small repair call' : 'asked again'})` : ''}`);
                    return r;
                };
                let res = await ask();
                const rebuild = (slimNow: boolean, narrow: boolean, only?: string[]) => {
                    this.extraRequests++;
                    slim = slimNow;
                    ({ prompt, candidateIds } = buildFor(slimNow, narrow, only));
                    promptChars = promptText(prompt).length;
                    this.output.appendLine(`[recommend] ${label} — ${slimNow ? 'SLIM ' : 'full '}prompt ${promptChars} chars (stable prefix ${prompt.stable.length}, per-step ${prompt.dynamic.length})`);
                };
                if (slim && !plan) {
                    const outsideOf = (v: ReturnType<typeof parseRecommendations>) => v.items.filter(it => !it.catalogId || !candidateIds.includes(it.catalogId));
                    let first = parseRecommendations(res.value, 3);
                    // The answer names a real entry that was not among the candidates: that entry's shape on the slim prompt is all that is missing.
                    const named = first.noneFits ? undefined : outsideOf(first).map(it => it.catalogId).find((id): id is string => !!id && !!lib.getEntry(id));
                    if (named) {
                        this.output.appendLine(`[recommend] ${label}: the answer uses ${named}, which was not among the candidates — asking again with that entry`);
                        rebuild(true, true, [named]);
                        res = await ask();
                        first = parseRecommendations(res.value, 3);
                    }
                    const outside = outsideOf(first).length > 0;
                    if (first.noneFits || outside || (!first.items.length && !first.done)) {
                        this.output.appendLine(`[recommend] ${label}: the slim prompt did not give an answer within its candidates (${first.noneFits ? 'noneFits' : outside ? 'an entry outside the candidates' : 'no recommendation'}) — asking again with the full prompt`);
                        this.slimMiss = slimState;
                        rebuild(false, false);
                        res = await ask();
                    }
                }
                // A value in a section that was not quoted: ask once more with that section, never leave it a TODO unseen.
                if (lldMode === 'relevant' && !plan && !wantSections) {
                    const missing = sectionsAskedFor(parseRecommendations(res.value, 3).items, ctx.sections, shownSections);
                    if (missing.length) {
                        this.output.appendLine(`[recommend] ${label}: the answer needs LLD section ${missing.slice(0, 3).map(x => `"${x.path}"`).join(', ')} — asking again with it`);
                        wantSections = missing;
                        rebuild(slim, slim);
                        res = await ask();
                    }
                }
                const parsed = this.restoreRecommendations(parseRecommendations(res.value, plan ? plan.length : 3), wf.vault, privacy.sensitiveTerms ?? []);
                const extras = {
                    connectionKeys,
                    factRefs: valueControl.factRefs,
                    strict: valueControl.strict,
                    // Text a value may legitimately come from besides the documents, answers, facts and workflow.
                    corpus: [...(privacy.sensitiveTerms ?? []), conventionsText(conventions), ...this.catalogValues(lib, candidateIds), feedback ?? ''],
                };
                if (plan) {
                    // Each planned item is checked against the workflow as it is when its turn comes (autoSteps). An item on an
                    // entry that was not shown, or with a value in an LLD section that was not quoted, is asked for on its own.
                    const byId = new Map(plan.map(s => [s.id.toLowerCase(), s]));
                    const seen = new Set<string>();
                    const items = parsed.items.filter(it => {
                        const step = it.kind === 'action' && it.mode === 'add' && it.stepRef ? byId.get(it.stepRef.toLowerCase()) : undefined;
                        if (!step || seen.has(step.id)) { return false; }
                        const missing = lldMode === 'relevant' ? sectionsAskedFor(it, ctx.sections, shownSections) : [];
                        if (missing.length) { this.wantedSections.set(step.id, missing); return false; }
                        if (slim && (!it.catalogId || !candidateIds.includes(it.catalogId))) { return false; }
                        seen.add(step.id);
                        return true;
                    });
                    this.planned = items.length ? { items, extras } : undefined;
                    this.usage.end(activity, 'done', `${items.length} of ${plan.length} item(s) planned`);
                    this.output.appendLine(`[recommend] unit: ${items.length} of ${plan.length} item(s) usable`);
                    return [];
                }
                const dropped: string[] = [];
                const recs = this.usage.within(activity, () => this.session.normalizeRecommendations(lib, parsed.items, requestId, { ...extras, dropped, strictReferencesLater: true }));
                for (const r of recs) {
                    if (r.mode === 'update' && r.targetAction && shortened.summarized.includes(r.targetAction)) {
                        r.warnings.push(`"${r.targetAction}" was shown shortened to the AI — check that the update keeps everything (or Refine naming "${r.targetAction}" to show it in full)`);
                    }
                }
                await this.repairFindings(recs, routine ?? client, token, tier.repairCalls);
                await this.correctStep(lib, recs, routine ?? client, token, { ...extras, strictReferencesLater: true });
                if (valueControl.strict) { this.session.applyStrictReferences(lib, recs); }
                for (const x of dropped) { this.output.appendLine(`[recommend] left out: ${x}`); }
                const gap = parsed.noneFits ? gapOf(parsed.noneFits.reason, parsed.noneFits.need) : undefined;
                // Every outline item decided and the only answers were extras the checks left out: complete.
                if (!recs.length && !parsed.done && !gap && dropped.length && dropped.every(x => x.includes('(OUTLINE-EXTRA)'))) {
                    parsed.done = true;
                    parsed.doneReason = `Every outline item is decided; the only suggestion was left out — ${dropped[0]}`;
                }
                if (!recs.length && !parsed.done && !gap) {
                    throw new Error(`No usable recommendation came back${dropped.length ? ` (${dropped[0]})` : ''} — try "Refine" with a hint, or another model.`);
                }
                const notes = [parsed.notes, ...dropped.map(x => `Left out: ${x}`)].filter(Boolean).join('\n') || undefined;
                this.session.setPending({ requestId, recommendations: recs, done: parsed.done, doneReason: parsed.doneReason, notes, source: 'builder', feedback, at: Date.now(), ...(res.fromCache ? { fromCache: true } : {}), ...(gap ? { gap } : {}) });
                if (gap && !gap.step) { const key = this.endState(); this.nothingLeft = key ? { key, reason: gap.reason } : undefined; }
                if (gap) { this.output.appendLine(`[recommend] ${label}: no catalog entry fits — ${gap.reason}${gap.need ? ` (needs: ${gap.need})` : ''}`); }
                this.usage.end(activity, 'done', parsed.done ? 'workflow complete' : recs.length ? recs.map(r => r.name).join(' / ') : 'no catalog entry fits');
                return recs;
            } catch (e) {
                this.usage.end(activity, (e as Error).message === 'Cancelled' ? 'cancelled' : 'error', (e as Error).message);
                throw e;
            }
        }, asked.map(x => ({ ...(x.id ? { id: x.id } : {}), title: x.title })));
    }

    /** The finished outline (in its exact state) for which the AI found no catalog entry for what is left. */
    private nothingLeft: { key: string; reason: string } | undefined;

    /** Identifies the workflow as it is once every outline item is decided; undefined while one is open (or without an outline). */
    private endState(): string | undefined {
        const o = this.session.outline;
        if (!o || nextPendingStep(o)) { return undefined; }
        const d = this.session.data;
        return JSON.stringify([d.sessionId, d.analysis?.at, d.documents.map(x => x.id), o.name, d.workflow.definition, (d.analysis?.openQuestions ?? []).filter(q => q.answer).map(q => [q.id, q.answer])]);
    }

    /** The outline step (in its exact state) whose slim request gave no usable answer: a retry goes straight to the full prompt. */
    private slimMiss: string | undefined;

    /**
     * build.ruleSteps: the plainest outline step (one catalog entry, every required value a verified LLD fact)
     * is built without an AI call and set as the pending recommendation — but only when every check of a normal
     * recommendation passes; any warning or TODO and the AI is asked, as before.
     */
    private ruleBuilt(lib: SkillsLibrary, requestId: string): Recommendation[] | undefined {
        if (!this.config().get<boolean>('build.ruleSteps', true)) { return undefined; }
        const d = this.session.data;
        const next = nextPendingStep(this.session.outline);
        const label = next?.kind === 'step' ? `${next.id ?? 'next step'}: ${next.title}` : 'the trigger';
        const conventions = this.projectConventions();
        const connectionKeys = (sp: string | undefined, managed: boolean | undefined) => connectionKeysFor(conventions, sp, !!managed);
        const raw = ruleStep({
            lib, outline: this.session.outline, facts: this.session.facts(lib), containers: this.session.containers(), cursor: d.cursor,
            actionStyle: conventions?.actionStyle, connectionKeys, choose: this.valueControl().choose,
        });
        if (!raw) { return undefined; }
        const recs = this.session.normalizeRecommendations(lib, [raw], requestId, { connectionKeys, corpus: [...(privacyOptions().sensitiveTerms ?? []), conventionsText(conventions)] });
        const r = recs[0];
        if (recs.length === 1 && !r.warnings.length && !r.todos.length) {
            r.builtBy = 'rule';
            this.session.setPending({ requestId, recommendations: recs, done: false, source: 'builder', at: Date.now(), noAi: true });
            this.output.appendLine(`[recommend] ${label} — built without an AI call from ${r.catalogId} and verified LLD facts`);
            return recs;
        }
        this.output.appendLine(`[recommend] ${label} — a rule-built step had findings (${[...r?.warnings ?? [], ...r?.todos ?? []].slice(0, 2).join('; ') || 'none built'}); asking the AI`);
        return undefined;
    }

    /** Settings → Build controls: the switches as they are now (defaults as in package.json). */
    private buildControls(): BuildControlsView {
        const c = this.config();
        return {
            slimPrompt: c.get<boolean>('tokens.slimPrompt', true) !== false,
            repairFindings: c.get<boolean>('build.repairFindings', true) !== false,
            stepTemplates: this.stepTemplates(),
            prepareAhead: c.get<boolean>('build.prepareAhead', true) !== false,
            ruleSteps: c.get<boolean>('build.ruleSteps', true) !== false,
            chooseEntryByRule: c.get<boolean>('build.chooseEntryByRule', true) !== false,
            factReferences: c.get<boolean>('build.factReferences', false) === true,
            strictValues: c.get<boolean>('build.strictValues', false) === true,
            autoFix: c.get<boolean>('build.autoFix', true) !== false,
            autoReview: c.get<boolean>('build.autoReview', false) === true,
        };
    }

    /** The two value-control switches (build.factReferences, build.strictValues). */
    private valueControl(): { factRefs: boolean; strict: boolean; choose: boolean } {
        return {
            factRefs: this.config().get<boolean>('build.factReferences', false) === true,
            strict: this.config().get<boolean>('build.strictValues', false) === true,
            choose: this.config().get<boolean>('build.chooseEntryByRule', true) !== false,
        };
    }

    /** Models whose tier hint was already logged (once per model). */
    private readonly tierHinted = new Set<string>();

    /**
     * Test connection, part 2 (M-2): the selected model's class and one tiny format request. Best effort — a
     * key that is typed but not saved yet, or any failure, only leaves the note out.
     */
    private async probeConnection(p: ProviderId): Promise<string | undefined> {
        try {
            if (this.ai.provider !== p) { return undefined; }
            const client = await this.ai.client();
            const tier = modelTier(client.modelId);
            let result: ProbeResult | undefined;
            try { result = scoreProbe(await client.complete(PROBE_PROMPT, undefined, true, undefined, { effort: 'low' })); } catch { /* the class alone is still useful */ }
            const line = probeSummary(tier, result);
            this.output.appendLine(`[ai] ${client.label}: ${line}`);
            return line;
        } catch { return undefined; }
    }

    /**
     * A-3: one bounded repair call per recommendation with findings (at most `maxCalls` per request), to the
     * routine model when one is set. The loop and its acceptance rules are in builder/stepCheck.ts.
     */
    private async repairFindings(recs: Recommendation[], client: LlmClient, token: vscode.CancellationToken, maxCalls = 2): Promise<void> {
        if (!this.config().get<boolean>('build.repairFindings', true)) { return; }
        await repairRecommendations(recs as unknown as RepairTarget[], this.session.data.workflow, this.lib?.registry,
            (request, label) => this.smallCall(label, client, request, token),
            { maxCalls, cancelled: () => token.isCancellationRequested, log: line => this.output.appendLine(`[recommend] ${line}`), protect: (name, def) => this.protectStep(name, def) });
    }

    /** A repair / correction request: only the step and its findings. Its tokens are logged like those of a recommendation. */
    private async smallCall(label: string, client: LlmClient, request: string, token: vscode.CancellationToken): Promise<unknown> {
        this.extraRequests++;
        this.progress(`${client.label}: ${label}…`);
        const r = await this.trackedJson('recommend', label, client, request, token, { kind: 'repair-step', effort: effortFor('repair') });
        this.output.appendLine(`[recommend] ${label}: ${describeUsage(r, request.length)}`);
        return r.value;
    }

    /** A step's definition as it may leave this machine, and how to put the hidden values back into the answer. */
    private protectStep(name: string, definition: JsonObject): { definition: JsonObject; restore: <T>(v: T) => T } {
        const privacy = privacyOptions();
        const r = protectJson({ actions: { [name]: definition } }, { ...privacy, hidden: true });
        const back = combine(termResolver(privacy.sensitiveTerms ?? []), r.vault.resolver(name));
        return { definition: (r.value.actions as Record<string, JsonObject>)[name], restore: v => restoreDeep(v, back) };
    }

    /**
     * build.autoFix: one small request (stepFix.ts) when the primary recommendation still reads out of order,
     * contradicts an LLD fact or repeats the action beside it. Used only when it leaves fewer such findings.
     */
    private async correctStep(lib: SkillsLibrary, recs: Recommendation[], client: LlmClient, token: vscode.CancellationToken, extras: NormalizeExtras): Promise<void> {
        const rec = recs[0];
        const counts = (w: string) => BuilderController.AUTO_FIX.test(w);
        const findings = rec?.warnings.filter(counts) ?? [];
        if (!rec || rec.mode !== 'add' || !findings.length || !this.buildControls().autoFix || token.isCancellationRequested) { return; }
        const d = this.session.data;
        const def = d.workflow.definition;
        const step = this.session.outline?.steps.find(s => s.id.toLowerCase() === rec.stepRef?.toLowerCase());
        const names = knownNames(d.workflow);
        const safe = this.protectStep(rec.name, rec.definition as JsonObject);
        const here = this.session.containers().find(c => c.id === rec.container);
        const sections = splitSections(this.session.promptDocs());
        const picked = step ? selectSections(sections, { lldRef: step.lldRef, text: `${step.title} ${step.notes ?? ''}` }, 3_000) : [];
        const request = correctionRequest({
            workflow: d.settings.workflowName,
            ...(step ? { step: { id: step.id, title: step.title, notes: step.notes } } : {}),
            name: rec.name, container: rec.containerLabel, definition: safe.definition, placement: rec.placement, findings,
            siblings: (here?.actions ?? []).map(n => { const a = findAction(def, n)?.action; return { name: n, type: String(a?.type ?? ''), runAfter: Object.keys(isObject(a?.runAfter) ? a!.runAfter : {}) }; }),
            facts: factsForStep(factIndex(this.session.facts(lib), d.settings.workflowName).values(), rec.kind, rec.stepRef).map(f => `${f.param} = ${f.value}`),
            actions: [...names.actions], variables: [...names.variables],
            lld: picked.length ? renderSections(picked) : undefined,
        });
        const n = `${findings.length} check finding${findings.length > 1 ? 's' : ''}`;
        try {
            const answer = readCorrection(safe.restore(await this.smallCall(`Correct ${rec.name} (${n})`, client, request, token)), rec.definition as JsonObject);
            const again = answer && this.session.corrected(lib, rec, answer, counts, extras);
            if (again) {
                again.assumptions.push(`Corrected once by a small request (${n})`);
                recs[0] = again;
                this.output.appendLine(`[recommend] ${rec.name}: corrected — ${again.warnings.filter(counts).length} of ${n} left`);
            } else {
                this.output.appendLine(`[recommend] ${rec.name}: the correction did not remove the findings — keeping the first answer with its warnings`);
            }
        } catch (e) {
            if ((e as Error)?.message === 'Cancelled' || token.isCancellationRequested) { throw e; }
            this.output.appendLine(`[recommend] ${rec.name}: the correction request failed (${(e as Error).message}) — keeping the first answer with its warnings`);
        }
    }

    /**
     * Names the engineer's Azure Data Factory project already uses (connections, app settings, action naming
     * style) — read once per workflow build, so the stable prompt prefix stays the same on every step.
     */
    private conventionsMemo: { key: string; value: ProjectConventions } | undefined;
    private projectConventions(): ProjectConventions | undefined {
        let projectDir: string;
        try { projectDir = this.planFor('x').projectDir; } catch { return undefined; }
        const d = this.session.data;
        const key = JSON.stringify([projectDir, d.settings.workflowName, this.session.outline?.name ?? '', d.sessionId]);
        if (this.conventionsMemo?.key === key) { return this.conventionsMemo.value; }
        let value: ProjectConventions;
        try {
            // The workflow being built is left out: its own saved version must not count as the project's convention.
            value = scanConventions(projectDir, d.settings.workflowName);
        } catch (e) {
            this.output.appendLine(`[conventions] could not read the project (${(e as Error).message}) — none used`);
            value = { connections: [], appSettings: [], workflows: [] };
        }
        this.conventionsMemo = { key, value };
        return value;
    }

    /** Actions the recommend prompt shows whole even when the workflow is shortened. */
    private fullActions(feedback: string | undefined, stepId: string | undefined): string[] {
        const d = this.session.data;
        const containers = this.session.containers();
        const here = containers.find(c => c.id === d.cursor);
        const keep = new Set<string>([...(here?.actions ?? []), ...(here?.owner ? [here.owner] : [])]);
        const last = d.steps[d.steps.length - 1];
        if (last) { keep.add(last.name); }
        const actions = this.session.stepActions();
        for (const dep of this.session.outline?.steps.find(s => s.id === stepId)?.dependsOn ?? []) { if (actions[dep]) { keep.add(actions[dep]); } }
        if (feedback) {
            const text = feedback.toLowerCase();
            for (const c of containers) { for (const a of c.actions) { if (a.length >= 3 && text.includes(a.toLowerCase())) { keep.add(a); } } }
        }
        return [...keep];
    }

    /** The actions a templated request needs in full: those its steps read from, and what they follow on the canvas. */
    private templateActions(templates: StepTemplate[]): string[] {
        const built = new Map(Object.entries(this.session.stepActions()).map(([id, name]) => [id.toLowerCase(), name]));
        const keep = new Set<string>();
        for (const t of templates) { for (const i of t.inputs) { const a = i.kind === 'step' ? built.get((i.ref ?? '').toLowerCase()) : undefined; if (a) { keep.add(a); } } }
        const d = this.session.data;
        const here = this.session.containers().find(c => c.id === d.cursor);
        for (const a of [here?.owner, here?.actions[here.actions.length - 1], d.steps[d.steps.length - 1]?.name]) { if (a) { keep.add(a); } }
        return [...keep];
    }

    /** Values the catalog itself gives for the candidate entries (allowed values, defaults, project standards). */
    private catalogValues(lib: SkillsLibrary, ids: string[]): string[] {
        const out: string[] = [];
        for (const id of ids) {
            const params = (lib.getEntry(id) as { parameters?: unknown } | undefined)?.parameters;
            for (const p of Array.isArray(params) ? params as Array<Record<string, unknown>> : []) {
                for (const v of [p.allowed, p.default, p.projectStandard]) {
                    if (v !== undefined && v !== null) { out.push(typeof v === 'string' ? v : JSON.stringify(v)); }
                }
            }
        }
        return out;
    }

    /**
     * Local re-identification of a model answer: [HIDDEN:…] values go back only into the action they
     * came from (a model cannot move a hidden value into another action), configured terms go back
     * everywhere. Every other placeholder stays and is flagged by the checks.
     */
    private restoreRecommendations<T extends { items: RawRecommendation[]; notes?: string; doneReason?: string }>(parsed: T, vault: PlaceholderVault, terms: readonly string[]): T {
        const t = termResolver(terms);
        return {
            ...parsed,
            notes: parsed.notes ? restoreText(parsed.notes, t) : parsed.notes,
            doneReason: parsed.doneReason ? restoreText(parsed.doneReason, t) : parsed.doneReason,
            items: parsed.items.map(it => restoreDeep(it, combine(t, vault.resolver(it.mode === 'update' && it.targetAction ? it.targetAction : it.name)))),
        };
    }

    // ── Decisions ──────────────────────────────────────────────────────────

    public accept(index: number, edits?: { definitionText?: string; name?: string; container?: string }): void {
        const pending = this.session.data.pending;
        const step = this.session.accept(index, edits);
        const rec = pending?.recommendations[index];
        this.settlePrepared(rec?.stepRef, { name: step.name, changed: !!step.edited || index > 0 || !pending?.prepared });
        this.grade(rec, step.edited ? 'edited' : index > 0 ? 'alternative' : 'accepted');
        if (rec && this.learning.recording) {
            const def = this.session.data.workflow.definition;
            const accepted = step.kind === 'trigger' ? triggersOf(def)[step.name] : findAction(def, step.name)?.action;
            const clean = isObject(accepted) ? { ...accepted } : accepted;
            if (isObject(clean)) { delete clean.runAfter; }
            this.learning.recorder.decision(index > 0 ? 'alternative' : 'accepted', rec, { primary: pending!.recommendations[0], accepted: clean });
        }
        if (pending?.source === 'copilot-agent') {
            this.resolveAgent(pending.requestId, `The user ACCEPTED it${step.edited ? ' after editing it' : ''}: ${step.kind} "${step.name}" (${step.type}) is now in the workflow${step.containerId ? ` in ${step.containerId}` : ''}. Propose the next step when ready.`);
        }
        this.changed();
        if (this.session.data.settings.autoAdvance && pending?.source !== 'copilot-agent' && this.ai.isReady()) { this.recommendInBackground(); }
    }

    public skip(reason?: string): void {
        const pending = this.session.data.pending;
        this.grade(pending?.recommendations[0], 'skipped');
        if (pending?.recommendations[0] && this.learning.recording) { this.learning.recorder.decision('skipped', pending.recommendations[0], { note: reason }); }
        this.settlePrepared(pending?.recommendations[0]?.stepRef, { changed: true });
        this.session.skip(reason);
        if (pending?.source === 'copilot-agent') { this.resolveAgent(pending.requestId, `The user SKIPPED this step${reason ? `: ${reason}` : ''}. Do not propose it again.`); }
        this.changed();
        if (this.session.data.settings.autoAdvance && pending?.source !== 'copilot-agent' && this.ai.isReady()) { this.recommendInBackground(); }
    }

    public dismiss(): void {
        const pending = this.session.data.pending;
        this.session.dismiss();
        if (pending?.source === 'copilot-agent') { this.resolveAgent(pending.requestId, 'The user DISMISSED the proposal without deciding. Ask them what they want instead.'); }
        this.changed();
    }

    /** The vault of the last workflow draft given to the Copilot agent (for its [HIDDEN:…] values). */
    private agentVault: PlaceholderVault | undefined;

    /** The workflow as the Copilot agent may see it (#adfDraft). */
    public workflowForAgent(): string {
        const w = this.protectedWorkflow();
        this.agentVault = w.vault;
        return serializeWorkflow(w.doc);
    }

    /** Called by the proposeStep tool: shows the agent's step in the panel and waits for the user. */
    public async proposeFromAgent(proposed: RawRecommendation, token: vscode.CancellationToken): Promise<string> {
        // Hidden values go back only into the action they came from; configured terms everywhere.
        const vault = this.agentVault;
        const raw = restoreDeep(proposed, combine(termResolver(privacyOptions().sensitiveTerms ?? []), vault ? vault.resolver(proposed.name) : () => undefined));
        const d = this.session.data;
        if (d.phase !== 'build') { return 'The ADF Pipeline Builder has no workflow being built. Ask the user to open the builder (@adf /build) and start building first.'; }
        if (this.busy) { return `The builder is busy (${this.busy.text}). Try again in a moment.`; }
        if (this.autoRunning) { return 'The builder is running a full auto build and takes every step itself. Do not propose steps; tell the user to press Stop in the panel first if they want to build step by step.'; }
        if (d.pending?.source === 'copilot-agent') { this.resolveAgent(d.pending.requestId, 'Superseded by a newer proposal.'); }
        const requestId = newId('a');
        const dropped: string[] = [];
        const recs = this.usage.run('tool', `Agent proposal: ${raw.name}`, () => this.session.normalizeRecommendations(this.lib, [raw], requestId, { strict: this.valueControl().strict, keepExtras: true, dropped }));
        if (!recs.length) { return `The step was not shown: ${dropped[0] ?? 'it could not be built'}. Correct it and propose it again.`; }
        this.session.setPending({ requestId, recommendations: recs, done: false, source: 'copilot-agent', at: Date.now() });
        this.changed();
        this.revealPanel();
        const rec = recs[0];
        const warnings = rec.warnings.length ? ` Checks: ${rec.warnings.join('; ')}.` : '';
        return new Promise<string>(resolve => {
            this.agentWaiters.set(requestId, { resolve });
            token.onCancellationRequested(() => {
                if (this.agentWaiters.delete(requestId)) {
                    if (this.session.data.pending?.requestId === requestId) { this.session.setPending(undefined); this.changed(); }
                    resolve('Cancelled.');
                }
            });
        }).then(decision => `Shown to the user in the ADF Pipeline Builder as ${rec.kind} "${rec.name}" → ${rec.containerLabel} (catalog ${rec.catalogId ?? 'none'}, tier ${rec.tier ?? 'none'}).${warnings}\n${decision}`);
    }

    private resolveAgent(requestId: string, text: string): void {
        const w = this.agentWaiters.get(requestId);
        if (w) { this.agentWaiters.delete(requestId); w.resolve(text); }
    }

    // ── Save / validate ────────────────────────────────────────────────────

    /** The canvas is not saved and its workflow exists on disk: Save makes it the new live version. */
    private saveTargetTaken(): boolean {
        const d = this.session.data;
        const root = this.workspaceRoot();
        if (d.phase !== 'build' || d.saved || !root) { return false; }
        try { return fs.existsSync(planPaths(root, this.config().get<string>('outputRoot') || 'src', d.settings.projectName, d.settings.workflowName || 'pl-new-pipeline').workflowFile); }
        catch { return false; }
    }

    /**
     * Writes the workflow. The project keeps one live version per workflow (every workflow folder is
     * deployed and runs): when the workflow exists, its live version — with its report and judge
     * verdicts — moves to <project>.versions/<workflow>/v<N> and this one takes its place. Nothing is
     * deleted. Step by step asks first (or saves under another name); full auto (opts.auto) does it
     * itself and opens no editor. A canvas that is already saved is not written again.
     */
    public async save(opts: { auto?: boolean } = {}): Promise<void> {
        const d = this.session.data;
        const root = this.workspaceRoot();
        if (!root) { throw new Error('Open a workspace folder first — the workflow is written into it.'); }
        if (!triggerName(d.workflow)) { throw new Error('Add a trigger before saving'); }
        const rel = (f: string) => path.relative(root, f);
        // Every change on the canvas clears d.saved, so a saved canvas is exactly what is on disk.
        if (!opts.auto && d.saved && fs.existsSync(d.saved.workflowPath)) {
            void vscode.window.showInformationMessage(`Already saved as ${rel(d.saved.workflowPath)}${d.saved.version ? ` (version ${d.saved.version})` : ''}. Change the workflow to save a new version.`);
            return;
        }
        const outputRoot = this.config().get<string>('outputRoot') || 'src';
        const planFor = (name: string) => planPaths(root, outputRoot, d.settings.projectName, name);
        let wfName = d.settings.workflowName || 'pl-new-pipeline';
        let plan = planFor(wfName);
        let newVersion = fs.existsSync(plan.workflowFile);
        if (newVersion && !opts.auto) {
            const keep = rel(path.join(plan.versionsDir, `v${liveVersion(plan)}`));
            const choice = await vscode.window.showWarningMessage(
                `${wfName} already exists. Save this as its new version?`,
                { modal: true, detail: `The current version, with its generation report and judge verdicts, moves to ${keep}. It is kept there but no longer deployed. Nothing is deleted.` },
                'Save new version', 'Save under another name');
            if (choice === 'Save under another name') {
                const next = await vscode.window.showInputBox({
                    title: 'Save as another workflow',
                    prompt: 'Name of the new workflow (a new folder in the project):',
                    value: wfName,
                    validateInput: v => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(v.trim()) ? 'Use letters, digits, . _ -'
                        : fs.existsSync(planFor(v.trim()).workflowFile) ? 'This workflow exists too — choose another name, or save as its new version' : undefined,
                });
                if (!next || fs.existsSync(planFor(next.trim()).workflowFile)) { return; }
                wfName = next.trim();
                plan = planFor(wfName);
                newVersion = false;
            } else if (choice !== 'Save new version') {
                return;
            }
        }
        await this.run('save', 'Writing the pipeline files and the generation report…', async () => {
            d.settings.workflowName = wfName;
            const profile = this.session.effectiveProfile();
            const ai = this.ai.view();
            const res = this.usage.run('save', `Save ${wfName}`, () => {
                const archived = newVersion ? archiveLiveVersion(plan) : undefined;
                let r: { created: string[]; skipped: string[] };
                try { r = writeProject(plan, d.workflow, this.lib, profile); }
                catch (e) { archived?.restore(); if (e instanceof WorkflowExistsError) { throw new Error(e.message); } throw e; }
                const version = liveVersion(plan);
                const projectCheck = checkProject(plan.projectDir, this.lib?.registry, { pipeline: wfName });
                const report = buildReport({
                    projectCheck,
                    data: d,
                    issues: this.issues,
                    skills: { version: this.lib?.version ?? 'unknown', source: this.lib?.source ?? 'none', root: this.lib ? (path.relative(root, this.lib.root).startsWith('..') ? this.lib.root : rel(this.lib.root)) : '' },
                    modelId: `${ai.provider}/${ai.model}`,
                    workflowPath: rel(plan.workflowFile),
                    created: r.created.map(rel),
                    skipped: r.skipped.map(rel),
                    skillUsage: this.usage.view(),
                    version: { number: version, earlier: version > 1 ? rel(plan.versionsDir) : undefined },
                });
                writeReport(plan, report);
                return { ...r, version, projectCheck, archived: archived ? rel(archived.dir) : undefined };
            });
            d.saved = { workflowPath: plan.workflowFile, reportPath: plan.reportFile, created: res.created.map(rel), skipped: res.skipped.map(rel), at: Date.now(), version: res.version, archived: res.archived, ...(this.lib ? { skillsVersion: this.lib.version } : {}) };
            this.pinSkillsVersion(rel(plan.workflowFile));
            this.diskCache = undefined;
            const outline = this.session.outline;
            if (outline) { outline.savedPath = rel(plan.workflowFile); }
            for (const s of res.projectCheck.stages) {
                this.output.appendLine(`[save] check ${STAGE_TITLE[s.stage].toLowerCase()}: ${s.names.length} file(s), ${s.issues.filter(i => i.severity === 'error').length} error(s), ${s.issues.filter(i => i.severity === 'warning').length} warning(s)`);
                for (const i of s.issues.filter(x => x.severity !== 'info')) { this.output.appendLine(`[save]   ${i.severity}: ${i.name} ${i.message}`); }
            }
            if (res.archived) { this.output.appendLine(`[save] ${wfName}: version ${res.version} is live; the previous version moved to ${res.archived}`); }
            this.session.log('accepted', `Saved ${rel(plan.workflowFile)}${res.version > 1 ? ` (version ${res.version})` : ''}`, `${res.created.length} file(s) created${res.archived ? `; previous version kept in ${res.archived}` : ''}${opts.auto ? ' (full auto)' : ''}`);
            // A finished full auto run that saved nothing is history once the engineer saves by hand.
            if (!opts.auto && this.autoRun && !this.autoRun.running && !this.autoRun.results.some(r => r.saved)) { this.autoRun = undefined; }
            if (!opts.auto) {
                const doc = await vscode.workspace.openTextDocument(plan.workflowFile);
                await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
            }
        });
        // Full auto waits for the judges: they read the workflow on the canvas, which the next build replaces.
        if (d.saved) {
            // Existing project files (written by an earlier save or by hand) are never changed silently:
            // what this workflow still needs in them is offered (step by step) or only reported (full auto).
            const saved = plan;
            if (opts.auto) { this.reportConfigChanges(saved); } else { void this.offerConfigMerge(saved).catch((e: Error) => this.output.appendLine(`[save] project files: ${e.message}`)); }
            if (opts.auto) { await this.afterSave(); } else { void this.afterSave(); }
        }
    }

    // ── Project files and skills versions ──────────────────────────────────

    /** Changes the project's existing host.json / connections.json / settings files would need for this workflow. */
    private configChangesFor(plan: WritePlan): { files: ProjectConfigFile[]; changes: ConfigChange[] } {
        const files = projectConfigFiles(plan, this.session.data.workflow, this.lib, this.session.effectiveProfile());
        return { files, changes: planConfigChanges(files) };
    }

    /** Full auto: what the project files lack is written to the output channel only — nothing is changed. */
    private reportConfigChanges(plan: WritePlan): void {
        try {
            const { changes } = this.configChangesFor(plan);
            const root = plan.workspaceRoot;
            for (const line of describeConfigChanges(changes, f => path.relative(root, f))) { this.output.appendLine(`[save] project files (unchanged): ${line}`); }
            if (changes.some(c => c.add.length)) { this.output.appendLine('[save] use "Merge project files" in the builder to add the missing entries (each file is backed up first).'); }
        } catch (e) {
            this.output.appendLine(`[save] project files: ${(e as Error).message}`);
        }
    }

    /**
     * Offers the entries this workflow needs in the project's existing files (a connection the
     * connections.json lacks, app settings): Add, or Show changes (a diff) first. Different values
     * are never changed, only reported; every written file is backed up first.
     */
    private async offerConfigMerge(plan: WritePlan, askedByUser = false): Promise<void> {
        const { files, changes } = this.configChangesFor(plan);
        const root = plan.workspaceRoot;
        const rel = (f: string) => path.relative(root, f);
        for (const line of describeConfigChanges(changes, rel)) { this.output.appendLine(`[save] project files: ${line}`); }
        const adds = changes.filter(c => c.add.length && c.merged);
        if (!adds.length) {
            if (askedByUser) { void vscode.window.showInformationMessage(changes.length ? 'The project files have every entry this workflow needs; different values are listed in the output and left as they are.' : 'The project files have every entry this workflow needs.'); }
            return;
        }
        const what = adds.map(c => `${path.basename(c.file)} (${c.add.map(a => a.path).slice(0, 3).join(', ')}${c.add.length > 3 ? ', …' : ''})`).join('; ');
        let choice = await vscode.window.showInformationMessage(`The project files lack entries this workflow uses: ${what}. Add them? Each file is backed up first.`, 'Add', 'Show changes');
        if (choice === 'Show changes') {
            for (const c of adds) {
                const right = await vscode.workspace.openTextDocument({ content: c.merged!, language: 'json' });
                await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(c.file), right.uri, `${path.basename(c.file)} ↔ with the entries ${this.session.data.settings.workflowName} needs`);
            }
            choice = await vscode.window.showInformationMessage('Add the entries shown to the project files? Each file is backed up first.', 'Add');
        }
        if (choice !== 'Add') { return; }
        const res = applyConfigChanges(plan, files);
        if (!res.written.length) { return; }
        this.output.appendLine(`[save] added the missing entries to ${res.written.map(rel).join(', ')} — backups in ${rel(res.backupDir)}`);
        this.session.log('accepted', 'Project files updated', `${res.written.map(rel).join(', ')} (backups in ${rel(res.backupDir)})`);
        this.changed(false);
    }

    /** "Merge project files": the offer for the saved workflow on the canvas. */
    public async mergeConfig(): Promise<void> {
        const d = this.session.data;
        const root = this.workspaceRoot();
        if (!root || !d.saved) { throw new Error('Save the workflow first'); }
        await this.offerConfigMerge(planPaths(root, this.config().get<string>('outputRoot') || 'src', d.settings.projectName, path.basename(d.saved.workflowPath, '.json')), true);
    }

    /** Remembers which skills version a saved workflow was built and checked with (this workspace). */
    private pinSkillsVersion(relPath: string): void {
        if (!this.lib) { return; }
        const map = { ...(this.context.workspaceState.get<Record<string, string>>(SAVED_SKILLS_KEY) ?? {}), [relPath]: this.lib.version };
        void this.context.workspaceState.update(SAVED_SKILLS_KEY, map);
        if (this.catalogDrift) {
            const workflows = this.catalogDrift.workflows.filter(w => w.path !== relPath);
            this.catalogDrift = workflows.length ? { ...this.catalogDrift, workflows } : undefined;
        }
    }

    private catalogDrift: CatalogDriftView | undefined;

    /**
     * Saved workflows of this workspace that were built with another skills version are checked
     * again with the loaded one (built-in checks and catalog conformance) — so a catalog change that
     * affects them is seen, not found at deployment. Nothing is changed in them.
     */
    private checkCatalogDrift(): void {
        this.catalogDrift = undefined;
        const lib = this.lib;
        const root = this.workspaceRoot();
        if (!lib || !root) { return; }
        const map = this.context.workspaceState.get<Record<string, string>>(SAVED_SKILLS_KEY) ?? {};
        const old = Object.entries(map).filter(([, v]) => typeof v === 'string' && v && v !== lib.version).slice(0, 30);
        if (!old.length) { return; }
        const workflows: CatalogDriftView['workflows'] = [];
        for (const [relPath, version] of old) {
            const abs = path.resolve(root, relPath);
            const inside = path.relative(root, abs);
            if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || !fs.existsSync(abs)) { continue; }
            try {
                const doc = parseWorkflowText(fs.readFileSync(abs, 'utf8'));
                const base = validateWorkflow(doc, lib.registry);
                const issues = [...base, ...catalogIssues(lib, doc).filter(i => !base.some(b => b.target === i.target && b.message === i.message))];
                workflows.push({ name: path.basename(abs, '.json'), path: relPath, version, errors: issues.filter(i => i.severity === 'error').length, warnings: issues.filter(i => i.severity === 'warning').length });
            } catch (e) {
                this.output.appendLine(`[skills] ${relPath}: not checked (${(e as Error).message})`);
            }
        }
        if (!workflows.length) { return; }
        this.catalogDrift = { from: [...new Set(workflows.map(w => w.version))], to: lib.version, workflows };
        this.output.appendLine(`[skills] ${workflows.length} saved workflow(s) were built with skills ${this.catalogDrift.from.join(', ')} — checked again with ${lib.version}: ${workflows.map(w => `${w.name} ${w.errors} error(s), ${w.warnings} warning(s)`).join('; ')}`);
    }

    /** The engineer has seen the re-check: the saved workflows count as checked with the loaded skills. */
    public acknowledgeCatalogDrift(): void {
        const drift = this.catalogDrift;
        if (!drift || !this.lib) { return; }
        const map = { ...(this.context.workspaceState.get<Record<string, string>>(SAVED_SKILLS_KEY) ?? {}) };
        for (const w of drift.workflows) { map[w.path] = this.lib.version; }
        void this.context.workspaceState.update(SAVED_SKILLS_KEY, map);
        this.catalogDrift = undefined;
        this.changed(false);
    }

    /** After a save: judges (if on), then the build observation goes to the shared learning loop. */
    private async afterSave(): Promise<void> {
        let judges: JudgeView[] = [];
        if (this.config().get<boolean>('learning.judgeOnSave', true) && this.ai.isReady() && this.lib) {
            try { judges = await this.judge(); } catch (e) { this.output.appendLine(`[judge] ${(e as Error).message}`); }
        }
        this.recordBuild(judges);
        try { await this.learning.submit(this.observationMeta()); } catch (e) { this.output.appendLine(`[learning] ${(e as Error).message}`); }
    }

    /**
     * Build observation (validator findings + judge verdicts) for the learning loop. Re-judging the same
     * workflow adds nothing; judging it after it was recorded unjudged adds only the verdicts.
     */
    private recordBuild(judges: JudgeView[]): boolean {
        if (!this.learning.recording) { return false; }
        const d = this.session.data;
        const json = JSON.stringify(d.workflow);
        const seen = this.recordedBuild?.json === json;
        if (seen && (this.recordedBuild!.judged || !judges.length)) { return false; }
        this.learning.recorder.build({
            steps: d.steps.length,
            edited: d.steps.filter(s => s.edited).length,
            ungrounded: d.steps.filter(s => !s.catalogId).length,
            todos: d.steps.reduce((n, s) => n + s.todos.length, 0),
            issues: seen ? [] : this.issues.map(i => ({ severity: i.severity, rule: i.rule, message: i.message })),
            judges: judges.map(j => ({ judge: j.judge, verdict: j.verdict, failed: j.criteria.filter(c => !c.pass).map(c => c.id) })),
        });
        this.recordedBuild = { json, judged: judges.length > 0 };
        return true;
    }

    private submitObservations(): void {
        this.learning.submit(this.observationMeta()).catch((e: Error) => this.output.appendLine(`[learning] ${e.message}`));
    }

    // ── Hand edits (judges card, inspector, workflow.json tab, canvas slots) ──

    private requireEditable(): void {
        if (this.session.data.phase !== 'build') { throw new Error('Start building a workflow first'); }
        if (this.busy) { throw new Error(`Busy: ${this.busy.text}`); }
        if (this.autoRunning) { throw new Error('A full auto build is running — press Stop first'); }
    }

    /**
     * Hand corrections → observations: edits of catalog-grounded steps (or connector operations),
     * accepted steps the user removed, and connector operations added by hand. Skills change only
     * when the learning agent sees the same signal from enough users (learning policy) — or, for
     * "learn from this workflow" (its own recorder), after review of the branch it pushes.
     */
    private recordChanges(c: WorkflowChanges, note?: string, r: ObservationRecorder | undefined = this.learning.recording ? this.learning.recorder : undefined): number {
        if (!r) { return 0; }
        let n = 0;
        for (const x of c.changed) {
            if (!x.step || !x.before || !x.after) { continue; }
            const grounded = !!x.step.catalogId && !!this.lib?.getEntry(x.step.catalogId);
            if (r.corrected(x.step, x.before, x.after, { grounded, note })) { n++; }
        }
        for (const x of c.removed) { if (x.step && x.step.source !== 'user') { r.removed(x.step); n++; } }
        for (const x of c.added) { if (x.kind === 'action' && x.after && r.added(x.after, x.name, note)) { n++; } }
        return n;
    }

    public editNode(name: string, definitionText: string, newName?: string, note?: string): string {
        this.requireEditable();
        const c = this.session.editNode(name, definitionText, newName);
        this.renamePlanned(name, c.name);
        this.recordChanges({ changed: [c], removed: [], added: [] }, note);
        this.changed();
        return c.name;
    }

    /**
     * "Fix all": the answers to the <TODO:…> placeholders (placeholder → value) go into every step that holds
     * them, and the answers to open questions are saved — one undoable edit. A blank answer changes nothing.
     */
    public fixAll(todos: Record<string, string>, questions: Record<string, string>): { todos: number; questions: number } {
        this.requireEditable();
        const doc = this.session.data.workflow;
        const r = applyTodoAnswers(doc, todos);
        if (r.replaced) { this.replaceWorkflow(serializeWorkflow(r.value), { note: 'Filled in <TODO:…> placeholders' }); }
        let answered = 0;
        for (const [id, answer] of Object.entries(questions)) {
            if (typeof answer === 'string' && answer.trim()) { this.answerQuestion(id, answer.trim()); answered++; }
        }
        return { todos: r.replaced, questions: answered };
    }

    public addNodes(container: string, text: string, name?: string): string[] {
        this.requireEditable();
        const added = this.session.addNodes(container, text, name);
        this.recordChanges({ changed: [], removed: [], added });
        this.changed();
        return added.map(a => a.name);
    }

    /**
     * Pasted / edited workflow.json replaces the canvas; corrections are shared, then (optionally) judged.
     * learn: the pasted workflow is the actual one — its differences from the generated one go to the
     * learning agent now, which pushes the eval-gated skill change to a new review branch of the hub.
     */
    public replaceWorkflow(text: string, opts: { note?: string; judge?: boolean; learn?: boolean } = {}): { changed: number; removed: number; added: number; shared: number; judging: boolean; learning: boolean; learnSignals: number } {
        this.requireEditable();
        if (text.length > 5_000_000) { throw new Error('The workflow JSON is larger than 5 MB'); }
        if (opts.learn && !this.learning.hubConfigured()) { throw new Error('Connect the skills hub first (Settings ▸ Learning): the learned change is pushed to a review branch of it.'); }
        const c = this.session.replaceWorkflow(text);
        const shared = this.recordChanges(c, opts.note);
        let learnSignals = 0;
        if (opts.learn) {
            // Its own recorder (sanitised the same way, LRN-03): the run learns from this correction only.
            const rec = new ObservationRecorder(() => privacyOptions());
            learnSignals = this.recordChanges(c, opts.note, rec);
            const batch = learnSignals ? rec.take({ ...this.observationMeta(), installId: this.learning.installId }) : undefined;
            if (batch) {
                const name = this.session.data.settings.workflowName || 'workflow';
                this.output.appendLine(`[learning] learning from ${name}: ${learnSignals} correction(s)`);
                void this.learning.learnFromWorkflow(batch, name);
            }
        }
        this.changed();
        const judging = !!opts.judge && this.ai.isReady() && !!this.lib && !this.learning.judging && !!triggerName(this.session.data.workflow);
        if (judging) {
            void this.judge()
                .then(v => { this.recordBuild(v); })
                .catch((e: Error) => { this.lastError = e.message; this.changed(false); })
                .finally(() => this.submitObservations());
        } else if (shared) {
            this.submitObservations();
        }
        return { changed: c.changed.length, removed: c.removed.length, added: c.added.length, shared, judging, learning: learnSignals > 0, learnSignals };
    }

    /**
     * Writes the unit-test case matrix of the workflow on the canvas to docs/test/ (skill adf-unit-testing,
     * UT-09: shown before any test code is written) and opens it. An existing file is never overwritten (UT-01):
     * the next free name is used.
     */
    public async createUnitTestCases(): Promise<string> {
        const d = this.session.data;
        if (d.phase !== 'build' || !triggerName(d.workflow)) { throw new Error('Build the workflow first — the test cases are derived from its trigger and actions'); }
        const root = this.workspaceRoot();
        if (!root) { throw new Error('Open a workspace folder first — the test cases are written into it.'); }
        const name = d.settings.workflowName || 'pl-new-pipeline';
        if (!WORKFLOW_NAME.test(name)) { throw new Error('Not a workflow name'); }
        const dir = path.join(root, 'docs', 'test');
        fs.mkdirSync(dir, { recursive: true });
        let file = path.join(dir, `${name}.unit-test-cases.md`);
        for (let n = 2; fs.existsSync(file); n++) { file = path.join(dir, `${name}.unit-test-cases-${n}.md`); }
        fs.writeFileSync(file, unitTestCasesMarkdown(name, d.workflow), { flag: 'wx' });
        this.session.log('accepted', `Unit test cases ${path.relative(root, file)}`, 'Case matrix derived from the workflow');
        this.changed(false);
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file), { viewColumn: vscode.ViewColumn.Beside, preview: false });
        return path.relative(root, file);
    }

    /** The saved workflow Discard goes back to; throws when there are no changes to discard or nothing saved. */
    private discardPlan(): WritePlan {
        this.requireEditable();
        const d = this.session.data;
        if (d.saved) { throw new Error('There are no unsaved changes to discard'); }
        const plan = this.planFor(d.settings.workflowName || 'pl-new-pipeline');
        if (!fs.existsSync(plan.workflowFile)) { throw new Error('This workflow is not saved in the project yet, so there is nothing to go back to'); }
        return plan;
    }

    /**
     * Puts the canvas back to the workflow saved in the project (the designer's "Discard"). Undo brings the
     * discarded changes back. Not a correction of the generated workflow, so nothing goes to the learning loop.
     */
    public discardChanges(): void {
        const plan = this.discardPlan();
        const d = this.session.data;
        this.session.replaceWorkflow(readPipelineText(plan) ?? '');
        d.saved = { workflowPath: plan.workflowFile, reportPath: plan.reportFile, created: [], skipped: [], at: fs.statSync(plan.workflowFile).mtimeMs, version: liveVersion(plan), opened: true };
        this.session.log('replaced', 'Discarded changes', 'Back to the saved workflow');
        this.changed();
    }

    /** Runs the product and LLM judges (quality-judging) on the current workflow. Advisory (JDG-08). */
    public async judge(): Promise<JudgeView[]> {
        const { lib, client } = await this.requireReady();
        const d = this.session.data;
        if (this.learning.judging) { throw new Error('The judges are already running'); }
        this.learning.judging = true;
        this.learning.judges = [];
        this.judgedJson = JSON.stringify(d.workflow);
        this.changed(false);
        const out: JudgeView[] = [];
        const safeWorkflow = serializeWorkflow(this.protectedWorkflow().doc);
        const lldDocs = this.session.promptDocs().filter(x => x.role === 'lld');
        // The judges answer a checklist with evidence: a cheaper routine model may answer them
        // (adfBuilder.ai.routineModel); when it fails, the main model answers, as before.
        const routine = await this.ai.routineClient();
        // LLD coverage of the outline was checked in code at analysis time: the product judge takes it as given.
        const preChecked = coverageText(d.analysis?.coverage);
        // The quality judge is asked whether every setting is in every environment file: read from the saved project.
        const settingsFiles = d.saved ? settingsFilesText(this.planFor(d.settings.workflowName || 'pl-new-pipeline').projectDir, d.workflow.definition) : '';
        const privacy = privacyOptions();
        const answers = (d.analysis?.openQuestions ?? []).filter(q => q.answer?.trim() && (!q.workflow || q.workflow === d.settings.workflowName || q.workflow === this.session.outline?.name))
            .map(q => ({ id: q.id, question: this.session.protect(q.question, privacy), answer: this.session.protect(q.answer!, privacy) }));
        try {
            // The two judges read the same workflow and do not depend on each other: they run in parallel
            // (the wait is the slower one, not the sum). A failure is raised after both have settled.
            const kinds: JudgeKind[] = ['product', 'llm'];
            const verdicts: Array<JudgeView | undefined> = [];
            const runJudge = async (kind: JudgeKind): Promise<void> => {
                const label = `${kind === 'product' ? 'Product' : 'LLM'} judge`;
                const activity = this.usage.begin('judge', label);
                try {
                    const prompt = this.usage.within(activity, () => buildJudgePrompt(kind, {
                        lib,
                        workflowName: d.settings.workflowName,
                        workflowJson: safeWorkflow,
                        lldText: lldDocs.map(x => x.text).join('\n\n'),
                        lldSections: splitSections(lldDocs),
                        appSettings: d.analysis?.appSettings,
                        connections: d.analysis?.connections,
                        outline: this.session.outline,
                        issues: this.issues,
                        language: languageName(this.uiLanguage()) ?? 'English',
                        // Fits both models, so the main model can take the same prompt when the routine one fails.
                        budgetChars: routine ? Math.min(routine.budgetChars, client.budgetChars) : client.budgetChars,
                        preChecked: (kind === 'product' ? preChecked : settingsFiles) || undefined,
                        answers,
                    }));
                    // Saving the same workflow again (or pressing Judge twice) is answered from the local
                    // cache: the prompt holds the workflow, the LLD and the findings, so any change asks again.
                    const opts: JsonCallOptions = {
                        cache: this.cacheIfEnabled(), kind: `judge-${kind}`,
                        cacheIf: raw => parseVerdict(raw, kind).criteria.length > 0,
                        schema: judgeSchema(kind), structuredKind: 'judge', effort: effortFor('judge'),
                    };
                    let used = routine ?? client;
                    let res: JsonCallResult;
                    try {
                        res = await this.trackedJson('judge', label, used, prompt, undefined, opts);
                    } catch (e) {
                        if (!routine || (e as Error)?.message === 'Cancelled') { throw e; }
                        this.output.appendLine(`[judge] ${kind}: the routine model ${routine.label} failed (${(e as Error).message}) — ${client.label} answers`);
                        used = client;
                        res = await this.trackedJson('judge', label, client, prompt, undefined, opts);
                    }
                    this.output.appendLine(`[judge] ${kind}: ${used === client ? '' : `${used.label}: `}${describeUsage(res, prompt.length)}${res.repaired ? ` (JSON ${res.repaired === 'local' ? 'fixed locally' : res.repaired === 'call' ? 'fixed by a repair call' : 'asked again'})` : ''}`);
                    const v = restoreDeep(parseVerdict(res.value, kind, `${used.provider}/${used.modelId}`), termResolver(privacyOptions().sensitiveTerms ?? []));
                    verdicts[kinds.indexOf(kind)] = v;
                    this.learning.judges = verdicts.filter((x): x is JudgeView => !!x);
                    const failed = v.criteria.filter(c => !c.pass);
                    this.output.appendLine(`[judge] ${kind}: ${v.verdict} — ${v.criteria.length - failed.length} of ${v.criteria.length} criteria passed${failed.length ? `; not passed: ${failed.map(c => c.id).join(', ')}` : ''}`);
                    this.usage.end(activity, 'done', `${v.verdict} — ${v.criteria.filter(c => c.pass).length}/${v.criteria.length} criteria`);
                    this.changed(false);
                } catch (e) {
                    this.usage.end(activity, 'error', (e as Error).message);
                    throw e;
                }
            };
            const settled = await Promise.allSettled(kinds.map(runJudge));
            const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
            if (failure) { throw failure.reason; }
            out.push(...verdicts.filter((x): x is JudgeView => !!x));
            const judged = createHash('sha256').update(this.judgedJson).digest('hex');
            if (!this.gradedJudgements.has(judged)) { this.gradedJudgements.add(judged); this.gradeJudges(out); }
            // The canvas is exactly the live version on disk (and unchanged since the judging began): its verdicts go next to it.
            const saved = d.saved;
            if (saved && JSON.stringify(d.workflow) === this.judgedJson) {
                const file = path.join(path.dirname(saved.reportPath), `JUDGE-${d.settings.workflowName}.json`);
                const text = JSON.stringify({ note: 'Advisory judges (quality-judging, JDG-08): the person decides at Gate B.', verdicts: out }, null, 2) + '\n';
                // Created with 'wx' (fails on any existing entry, a dangling link included — never follows one); judging
                // the same version again replaces only a regular file (earlier versions keep theirs in .versions).
                try { fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' }); }
                catch (e) {
                    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') { throw e; }
                    if (fs.lstatSync(file).isFile()) { fs.writeFileSync(file, text, { encoding: 'utf8' }); }
                }
            }
            return out;
        } finally {
            this.learning.judging = false;
            this.changed(false);
        }
    }

    /** Validator scripts the person approved in this session (workspace-supplied skills only). */
    private readonly trustedValidators = new Set<string>();

    public async runSkillsValidator(): Promise<void> {
        const saved = this.session.data.saved;
        if (!saved) { throw new Error('Save the workflow first'); }
        if (!this.lib) { throw new Error('Skills are not loaded'); }
        if (vscode.workspace.isTrusted === false) { throw new Error('The workspace is in Restricted Mode — trust it to run the PowerShell validator. The built-in checks still apply.'); }
        const script = path.join(this.lib.root, 'adf-validate', 'scripts', 'validate-adf.ps1');
        if (!fs.existsSync(script)) { throw new Error('The skills have no adf-validate/scripts/validate-adf.ps1'); }
        // A script that comes from the workspace (a skills folder in the repo or in its settings) is code from whoever
        // wrote that repo: run it only after the person has seen where it is. Bundled and hub-managed skills are governed.
        if ((this.lib.source === 'setting' || this.lib.source === 'workspace') && !this.trustedValidators.has(script)) {
            const ok = await vscode.window.showWarningMessage(
                `Run the PowerShell script from this workspace's skills folder?\n\n${script}\n\nIt runs with your permissions. Read it first if you do not know who wrote it.`,
                { modal: true }, 'Run script');
            if (ok !== 'Run script') { throw new Error('The validator was not run (the script was not approved)'); }
            this.trustedValidators.add(script);
        }
        const projectDir = path.dirname(path.dirname(saved.workflowPath));
        this.usage.run('checks', 'adf-validate (pwsh)', () => this.usage.record({ skill: 'adf-validate', file: 'adf-validate/scripts/validate-adf.ps1', purpose: 'project validator' }));
        await this.run('validate', 'Running adf-validate (pwsh)…', () => new Promise<void>((resolve, reject) => {
            execFile('pwsh', ['-NoProfile', '-File', script, '-Root', projectDir], { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
                this.output.appendLine(`\n[validate-adf.ps1] -Root ${projectDir}`);
                this.output.appendLine(stdout);
                if (stderr) { this.output.appendLine(stderr); }
                this.output.show(true);
                const code = (err as NodeJS.ErrnoException & { code?: number | string })?.code;
                if (code === 'ENOENT') { reject(new Error('PowerShell 7 (pwsh) was not found on PATH — install it to run the skills validator. The built-in checks in the Checks tab still apply.')); return; }
                if (err && typeof code !== 'number') { reject(new Error(`validate-adf.ps1 failed to run: ${err.message}`)); return; }
                this.session.log(code ? 'dismissed' : 'accepted', 'Skills validator', code ? `exit ${code} — errors found, see the Output panel` : 'exit 0 — no errors');
                if (code) { void vscode.window.showWarningMessage('adf-validate found errors — see Output ▸ ADF Pipeline Builder.'); }
                else { void vscode.window.showInformationMessage('adf-validate: 0 errors.'); }
                resolve();
            });
        }));
    }

    public newSession(): void {
        if (this.autoRunning) { throw new Error('A full auto build is running — press Stop first'); }
        this.autoRun = undefined;
        this.cts?.cancel();
        this.learning.setMeta(this.observationMeta());
        this.learning.flushToOutbox();
        void this.learning.uploadOutbox();
        for (const id of Array.from(this.agentWaiters.keys())) { this.resolveAgent(id, 'The user started a new build session.'); }
        // The finished session goes to the token history; the trackers start again at zero.
        this.archiveTokens('new-session');
        this.session = new BuilderSession(newSessionData(this.defaultProject()));
        this.tokens.startSession(this.session.data.sessionId);
        this.usage.reset();
        this.learning.judges = [];
        this.judgedJson = '';
        this.diskCache = undefined;
        this.lastError = undefined;
        this.changed();
    }

    // ── Webview API router ─────────────────────────────────────────────────

    public async handleApi(method: string, p: Record<string, unknown> = {}): Promise<unknown> {
        const s = this.session;
        const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');
        const provider = (): ProviderId => {
            const v = str('provider');
            return PROVIDER_IDS.find(x => x === v) ?? this.ai.provider;
        };
        // teamId keeps '' (it clears the stored Bob team id); the other fields treat '' as "not given".
        const keyInput = () => ({ apiKey: str('apiKey') || undefined, projectId: str('projectId') || undefined, region: str('region') || undefined, teamId: typeof p.teamId === 'string' ? p.teamId : undefined });
        // A full auto build owns the session until it ends: only reading, Stop and appearance go through.
        if (this.autoRunning && !AUTO_RUN_SAFE.has(method)) { throw new Error('A full auto build is running — press Stop first'); }
        switch (method) {
            case 'init': await this.ai.refresh(); return this.view();
            case 'pickDocuments': await this.pickDocuments(p.role === 'supporting' ? 'supporting' : 'lld'); return this.view();
            case 'addPasted': {
                const text = str('text');
                if (text.length > 2_000_000) { throw new Error('Pasted text is larger than 2 MB'); }
                this.logProtected(s.addDocument(str('name') || 'Pasted text', text, p.role === 'supporting' ? 'supporting' : undefined, privacyOptions()));
                this.changed();
                return this.view();
            }
            case 'removeDocument': s.removeDocument(str('id')); this.changed(); return this.view();
            case 'privacyHideTerm': await this.hideTerm(str('term')); return this.view();
            case 'setDocumentRole': s.setDocumentRole(str('id'), p.role === 'lld' ? 'lld' : 'supporting'); this.changed(); return this.view();
            case 'updateSettings': {
                // modelId from older UIs selects the model of the active provider.
                if (typeof p.modelId === 'string' && p.modelId) { this.ai.select(this.ai.provider, p.modelId); }
                // A profile must be one the skills define (or 'auto'); anything else is ignored.
                const settings: Record<string, unknown> = { ...p };
                if (typeof settings.profile === 'string' && settings.profile !== 'auto' && !this.lib?.profile(settings.profile)) { delete settings.profile; }
                s.updateSettings(settings as never);
                this.changed();
                return this.view();
            }
            case 'analyze': await this.analyze({ fresh: p.fresh === true }); return this.view();
            // After an LLD change: 'delta' (changed sections only), 'full', or 'keep' (take the documents as they are).
            case 'reanalyzeChanges': {
                const m = str('mode');
                await this.reanalyzeChanges(m === 'delta' || m === 'full' || m === 'keep' ? m : undefined);
                return this.view();
            }
            case 'approveTemplates': this.approveTemplates(str('workflow')); return this.view();
            case 'clearStale': this.clearStale(str('workflow'), str('step') || undefined); return this.view();
            case 'mergeConfig': await this.mergeConfig(); return this.view();
            case 'acknowledgeCatalogDrift': this.acknowledgeCatalogDrift(); return this.view();
            case 'cancel': this.cancel(); return this.view();
            case 'backToSetup': s.data.phase = 'setup'; this.changed(); return this.view();
            case 'backToOutline': if (s.data.analysis) { s.data.phase = 'outline'; this.changed(); } return this.view();
            case 'backToBuild': if (s.resumeBuild()) { this.changed(); } return this.view();
            case 'selectWorkflow': {
                const i = Number(p.index);
                if (s.data.analysis && Number.isInteger(i) && i >= 0 && i < s.data.analysis.workflows.length) { s.data.activeWorkflowIndex = i; this.changed(); }
                return this.view();
            }
            case 'answerQuestion': this.answerQuestion(str('id'), str('answer')); return this.view();
            case 'answerQuestions': {
                for (const [id, answer] of Object.entries(p.answers && typeof p.answers === 'object' ? p.answers as Record<string, unknown> : {})) {
                    if (typeof answer === 'string' && answer.trim()) { this.answerQuestion(id, answer.trim()); }
                }
                return this.view();
            }
            case 'attachSample': await this.attachSample(str('id')); return this.view();
            case 'startBuilding': {
                // Unanswered component / workflow / BLOCKER questions: the build would fill them with <TODO>s.
                const open = (s.data.analysis?.openQuestions ?? []).filter(q => !q.answer && !q.sampleDocId && (q.severity === 'BLOCKER' || q.kind === 'component' || q.kind === 'workflow'));
                if (open.length) {
                    const comps = open.filter(q => q.kind === 'component').map(q => q.component ?? q.id);
                    const ok = await vscode.window.showWarningMessage(
                        `${open.length} question${open.length === 1 ? '' : 's'} to answer before building${comps.length ? ` — including how the workflows call ${comps.slice(0, 3).join(', ')}${comps.length > 3 ? '…' : ''}` : ''}.`,
                        { modal: true, detail: 'Answer them (or attach a sample) and press Analyze again for the best outline. Build anyway and the unanswered parts become <TODO:…> values.' },
                        'Build anyway');
                    if (ok !== 'Build anyway') { return this.view(); }
                }
                const toApprove = s.data.analysis?.workflows[typeof p.index === 'number' ? p.index : -1];
                const why = toApprove ? this.unapproved([toApprove]) : undefined;
                if (toApprove && why) {
                    const ok = await vscode.window.showWarningMessage(`Build ${toApprove.name} from step templates that are not approved?`, { modal: true, detail: why }, 'Approve and build');
                    if (ok !== 'Approve and build') { return this.view(); }
                    this.approveTemplates(toApprove.name);
                }
                // Starting the same workflow again replaces it — ask first (webviews cannot confirm). Another
                // workflow takes the canvas without asking: this one stays in the workflow switcher.
                const index = typeof p.index === 'number' ? p.index : -1;
                if (s.hasBuild && (s.data.steps.length > 0 || triggerName(s.data.workflow)) && s.startTargetName(index) === s.data.settings.workflowName) {
                    const n = s.data.steps.length;
                    const ok = await vscode.window.showWarningMessage(
                        `Start building again? The workflow on the canvas (${n} accepted step${n === 1 ? '' : 's'}${s.data.saved ? '' : ', not saved'}) is replaced. Use "Back to the workflow" to keep it.`,
                        { modal: true }, 'Start over');
                    if (ok !== 'Start over') { return this.view(); }
                }
                this.startBuilding(index);
                return this.view();
            }
            case 'autoBuild': {
                // { all: true } = every outline workflow not saved yet (all of them when every one is); { index } = one.
                const ws = s.data.analysis?.workflows ?? [];
                let list: number[];
                if (typeof p.index === 'number') { list = [p.index]; }
                else {
                    const unsaved = ws.map((_, i) => i).filter(i => !ws[i].savedPath);
                    list = unsaved.length ? unsaved : ws.map((_, i) => i);
                }
                const go = await this.prepareAutoBuild(list);
                if (go) {
                    this.runAutoBuild(go).catch((e: Error) => { this.lastError = e.message ?? String(e); this.changed(false); });
                }
                return this.view();
            }
            case 'dismissAutoRun': if (!this.autoRunning) { this.autoRun = undefined; this.changed(false); } return this.view();
            case 'recommend': this.recommendInBackground(str('feedback') || undefined); return this.view();
            case 'accept': this.accept(Number(p.index) || 0, { definitionText: typeof p.definitionText === 'string' ? p.definitionText : undefined, name: str('name') || undefined, container: str('container') || undefined }); return this.view();
            case 'skip': this.skip(str('reason') || undefined); return this.view();
            case 'dismiss': this.dismiss(); return this.view();
            case 'setCursor': if (!s.setCursor(str('container'))) { throw new Error('That container no longer exists'); } this.cursorPicked = true; this.changed(); return this.view();
            case 'setInsertAt': {
                const mode = str('mode');
                if (mode !== 'first' && mode !== 'after' && mode !== 'parallel') { throw new Error('Unknown insertion point'); }
                if (!s.setInsertAt({ container: str('container'), mode, anchor: str('anchor') || undefined })) { throw new Error('That place on the canvas no longer exists'); }
                this.changed();
                return this.view();
            }
            case 'moveStep': {
                const mode = str('mode');
                if (mode !== 'first' && mode !== 'after' && mode !== 'parallel') { throw new Error('Unknown insertion point'); }
                s.moveStep(str('name'), { container: str('container'), mode, anchor: str('anchor') || undefined });
                this.changed();
                return this.view();
            }
            case 'removeStep': {
                const step = [...s.data.steps].reverse().find(x => x.name === str('name'));
                s.removeStep(str('name'));
                if (step && step.source !== 'user') { this.grade(step, 'removed'); }
                if (step && this.learning.recording) { this.learning.recorder.removed(step); }
                this.changed();
                return this.view();
            }
            case 'removeSteps': {
                const names = Array.isArray(p.names) ? p.names.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
                for (const step of s.removeSteps(names)) {
                    if (step.source !== 'user') { this.grade(step, 'removed'); }
                    if (this.learning.recording) { this.learning.recorder.removed(step); }
                }
                this.changed();
                return this.view();
            }
            case 'setNote': {
                const num = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : undefined);
                const id = s.setNote(str('id') || undefined, {
                    content: typeof p.content === 'string' ? p.content : undefined,
                    color: str('color') || undefined,
                    x: num('x'), y: num('y'), width: num('width'),
                });
                this.changed();
                return { id };
            }
            case 'removeNote': s.removeNote(str('id')); this.changed(); return this.view();
            case 'undo': s.undo(); this.changed(); return this.view();
            case 'redo': s.redo(); this.changed(); return this.view();
            case 'unitTestCases': return { path: await this.createUnitTestCases() };
            case 'discard': {
                this.discardPlan();   // nothing to discard: say so before asking
                const ok = await vscode.window.showWarningMessage(
                    `Discard the changes made since ${s.data.settings.workflowName || 'the workflow'} was last saved?`,
                    { modal: true, detail: 'The canvas goes back to the saved workflow. Undo brings the changes back.' }, 'Discard changes');
                if (ok === 'Discard changes') { this.discardChanges(); }
                return this.view();
            }
            case 'save': await this.save(); return this.view();
            case 'runSkillsValidator': await this.runSkillsValidator(); return this.view();
            case 'openFile': {
                // Only files inside the workspace (the saved workflow, report, judges) — never an arbitrary path.
                const f = str('path');
                const root = this.workspaceRoot();
                if (!root) { throw new Error('No workspace folder is open'); }
                const abs = path.resolve(root, f);
                const rel = path.relative(root, abs);
                if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) { throw new Error('File not found in the workspace'); }
                await vscode.window.showTextDocument(vscode.Uri.file(abs), { viewColumn: vscode.ViewColumn.Beside, preview: false });
                return this.view();
            }
            case 'openSkillFile': await this.openSkillFile(str('file')); return { ok: true };
            case 'clearSkillUsage': this.usage.reset(); return this.view();
            case 'clearTokenUsage': this.archiveTokens('cleared'); this.tokens.reset(); return this.view();
            case 'clearTokenHistory': this.clearTokenHistory(); return this.view();
            // Wrapped: a result with a top-level sessionId is taken by the panel as a new session state.
            case 'sessionReplay': return { replay: this.sessionReplay(str('sessionId')) };
            case 'openReplayJson': {
                // A workflow of an earlier session, as an unsaved JSON document beside the panel (nothing is written).
                const w = this.sessionReplay(str('sessionId')).workflows.find(x => x.name === str('name'));
                if (!w) { throw new Error('Workflow not found in that session'); }
                const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(w.workflowJson, null, 2), language: 'json' });
                await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
                return { ok: true };
            }
            case 'resetSkillGrades': this.resetSkillGrades(); return this.view();
            case 'guidelinesAdd': await this.guidelines.addSource(str('url'), str('title') || undefined, str('priority') || undefined); return this.view();
            case 'guidelinesSetPriority': await this.guidelines.setPriority(str('url'), str('priority')); return this.view();
            case 'guidelinesRemove': await this.guidelines.removeSource(str('url')); return this.view();
            case 'guidelinesRefresh': await this.guidelines.refresh(true); return this.view();
            case 'guidelinesEnable': await this.guidelines.setEnabled(p.enabled === true); return this.view();
            case 'guidelinesSaveCredential': await this.guidelines.saveCredential(str('host'), { user: str('user') || undefined, token: str('token') }); return this.view();
            case 'guidelinesForgetCredential': await this.guidelines.forgetCredential(str('host')); return this.view();
            case 'copy': await vscode.env.clipboard.writeText(str('text')); return { ok: true };
            // Goes through the command so the user confirms in a native modal when work would be lost.
            case 'newSession': await vscode.commands.executeCommand('adfBuilder.newSession'); return this.view();
            case 'selectSkillsFolder': await this.selectSkillsFolder(); return this.view();
            case 'reloadSkills': this.loadSkills(); this.changed(); return this.view();
            case 'showOutput': this.output.show(true); return { ok: true };
            case 'clearError': this.lastError = undefined; this.changed(false); return this.view();
            // ── Settings: appearance / language ──
            case 'setPrefs': this.setPrefs(p as Partial<UiPrefs>); return this.view();
            // ── Settings: AI engine ──
            case 'aiSelect': this.ai.select(provider(), typeof p.model === 'string' ? p.model : undefined, p.activate !== false); return this.view();
            case 'aiSaveKey': await this.ai.saveKey(provider(), keyInput()); return this.view();
            case 'aiForgetKey': await this.ai.forgetKey(provider()); return this.view();
            case 'aiValidate': {
                const r = await this.ai.validate(provider(), keyInput());
                return r.ok ? { ...r, note: await this.probeConnection(provider()) } : r;
            }
            case 'aiCheckClaudeCode': await this.ai.checkClaudeCli(); return this.view();
            case 'aiListModels': return { models: await this.ai.listModels(provider(), keyInput()) };
            // ── Settings: learning (shared skills hub) ──
            case 'learningSync': await this.learning.syncNow(p.force === true); return this.view();
            case 'learningRun': {
                const r = await this.learning.runAgent(true);
                if (r?.error) { throw new Error(r.error); }
                return this.view();
            }
            case 'learningStop': this.learning.stopAgent(); return this.view();
            case 'learningCreateHub': await this.learning.createFolderHub(); return this.view();
            case 'learningConnectGitHub': await this.learning.connectGitHub(); return this.view();
            case 'learningChooseAccount': await this.learning.chooseGitHubAccount(); return this.view();
            // The finder: hubs found automatically, else GitHub account ▸ repository (VS Code's own GitHub sign-in).
            case 'learningSetupHub': await this.learning.setupHub(); return this.view();
            // The webview only asks: the hub used is the one the extension itself found in the workspace.
            case 'learningUseDetected': await this.learning.useDetectedHub(); return this.view();
            case 'learningOpenSettings': await this.learning.openHubSettings(); return { ok: true };
            case 'learningOpenPending': await this.learning.openPending(); return { ok: true };
            case 'learningOpenPolicy': await this.learning.openPolicy(); return { ok: true };
            case 'buildSetting': {
                const field = str('key') as keyof BuildControlsView;
                if (!Object.prototype.hasOwnProperty.call(BUILD_CONTROL_KEYS, field)) { throw new Error('Unknown build setting'); }
                await this.config().update(BUILD_CONTROL_KEYS[field], p.value === true, vscode.ConfigurationTarget.Global);
                return this.view();
            }
            case 'learningSetting': {
                const key = str('key');
                if (key !== 'learning.shareObservations' && key !== 'learning.judgeOnSave' && key !== 'learning.runAgent') { throw new Error('Unknown learning setting'); }
                await this.learning.setSetting(key, p.value === true);
                return this.view();
            }
            case 'judge': if (this.recordBuild(await this.judge())) { this.submitObservations(); } return this.view();
            case 'editNode': return { name: this.editNode(str('name'), str('definitionText'), str('newName') || undefined, str('note') || undefined) };
            case 'editPipeline': {
                this.requireEditable();
                const { parameters, variables, concurrency, description, annotations } = p as PipelinePatch;
                s.editPipeline({ parameters, variables, concurrency, description, annotations });
                this.changed();
                return this.view();
            }
            case 'fixAll': {
                const rec = (v: unknown): Record<string, string> => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v as Record<string, unknown> : {}).filter(([, x]) => typeof x === 'string') as Array<[string, string]>);
                return this.fixAll(rec(p.todos), rec(p.questions));
            }
            case 'addNodes': return { names: this.addNodes(str('container'), str('text'), str('name') || undefined) };
            case 'replaceWorkflow': return this.replaceWorkflow(str('text'), { note: str('note') || undefined, judge: p.judge === true, learn: p.learn === true });
            case 'openWorkflow': await this.switchWorkflow(str('name')); return this.view();
            case 'learningOpenBranch': await this.learning.openFromWorkflowLink(); return { ok: true };
            case 'learningDismissFromWorkflow': this.learning.dismissFromWorkflow(); return this.view();
            case 'readClipboard': return { text: (await vscode.env.clipboard.readText()).slice(0, 5_000_000) };
            default: throw new Error(`Unknown method ${method}`);
        }
    }
}

/** Judge verdicts saved next to a workflow (JUDGE-<wf>.json) — workspace content: only well-formed verdicts, capped. */
function tryReadJudges(file: string): JudgeView[] {
    let raw: unknown;
    try {
        if (!fs.existsSync(file) || fs.statSync(file).size > 2_000_000) { return []; }
        raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { return []; }
    const list = isObject(raw) && Array.isArray((raw as JsonObject).verdicts) ? (raw as JsonObject).verdicts as unknown[] : [];
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
    return list.filter(isObject).slice(0, 4).flatMap(v => {
        const judge = v.judge === 'product' || v.judge === 'llm' ? v.judge : undefined;
        const verdict = v.verdict === 'pass' || v.verdict === 'fail' || v.verdict === 'needs-human' ? v.verdict : undefined;
        if (!judge || !verdict || !Array.isArray(v.criteria)) { return []; }
        return [{
            judge, verdict,
            criteria: (v.criteria as unknown[]).filter(isObject).slice(0, 40).map(c => ({ id: str(c.id, 40), pass: c.pass === true, evidence: str(c.evidence, 2000), ...(typeof c.note === 'string' ? { note: str(c.note, 1000) } : {}) })),
            schemaErrors: Array.isArray(v.schemaErrors) ? (v.schemaErrors as unknown[]).map(e => str(e, 300)).filter(Boolean).slice(0, 10) : [],
            ...(typeof v.model === 'string' ? { model: str(v.model, 120) } : {}),
            at: typeof v.at === 'number' ? v.at : 0,
        } satisfies JudgeView];
    });
}
