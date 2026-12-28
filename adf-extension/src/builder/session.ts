/**
 * The build session: documents → (optional) LLD outline → workflow built one recommended step at a
 * time. Pure logic (no vscode import) so it can be unit tested; the controller adds Copilot calls,
 * dialogs, persistence and file output on top.
 */
import { checkStepDefinition, todoFindings } from './stepCheck';
import { factIndex, newFactUse, resolveFactRefs, todoLiterals } from './valueControl';
import { chooseCandidate, type CandidateChoice } from './candidateChoice';
import { pinnedFacts, stepFacts } from '../ai/facts';
import { createHash, randomBytes } from 'crypto';
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type {
    AcceptedStep, Analysis, DecisionEntry, DocRole, DocView, LldFact, OutlineStep, OutlineWorkflow, PendingRecommendation, Phase,
    Profile, Recommendation, SavedView, SettingsView, ContainerView, JudgeView, InsertAtView,
} from '../shared/types';
import { redactDocument } from '../docs/redact';
import { plainText } from '../shared/plainText';
import { protectText, type PrivacyOptions } from '../security/protect';
import { PlaceholderVault, ANY_PLACEHOLDER } from '../security/vault';
import { type RawRecommendation, placementHint, nextPendingStep, pickGuidelines, GUIDELINE_BUDGET } from '../ai/prompts';
import { splitSections, type ContextDoc, type DocSection } from '../ai/lldContext';
import { routeSkills, type RoutedSkill } from '../ai/skillRouter';
import { factFindings, factsForStep, userPropertyFinding } from './factCheck';
import { failureSteps, handlesFailure } from './failurePath';
import { blockedSteps, nextUnit, placeOf, type BuildUnit, type PlaceContext, type StepPlace } from './units';
import { assemblyPlan, assemble, catalogParameters, valueNames, rebuildFromDefinition, applyInvariants, checkAgainstEntry, unsupportedLiterals, leafPaths, getAt, outOfOrderReferences, userPropertyList, type AssemblyPlan, type AssembleResult } from './assemble';
import {
    type Json, type JsonObject, type WorkflowDoc, type Placement, ROOT, clone, emptyWorkflow, listContainers, insertAction, updateAction, removeAction, moveAction,
    setTrigger, removeTrigger, triggerName, findAction, defaultCursor, sanitizeName, uniqueName, isContainerType, isObject,
    findTodos, findAppSettings, findConnections, serializeWorkflow, ancestorsOf, writtenVariables,
    renameAction, parseWorkflowText, parseNodesText, duplicateNames, triggersOf, walkActions, orderKeys,
    catchScopes, isInsideCatch, errorHandlingComplete, duplicateOf, undeclaredVariable, declareVariable, sameVariable,
} from './workflowModel';
import { notesOf, DEFAULT_NOTE_COLOR, DEFAULT_NOTE_SIZE, type Note } from '../shared/notes';

/** A trigger or action the user changed by hand — `before`/`after` exclude runAfter and child actions. */
export interface NodeChange {
    name: string;
    kind: 'trigger' | 'action';
    before?: JsonObject;
    after?: JsonObject;
    /** The accepted step behind the node (none for skeleton actions). */
    step?: AcceptedStep;
    renamedFrom?: string;
}

export interface WorkflowChanges { changed: NodeChange[]; removed: NodeChange[]; added: NodeChange[] }

/** One pipeline parameter or variable as the Parameters / Variables tab edits it. */
export interface PipelineDeclaration { name: string; type: string; defaultValue?: Json }
/** The pipeline's own properties; a key that is left out stays as it is, concurrency null removes the limit. */
export interface PipelinePatch {
    parameters?: PipelineDeclaration[];
    variables?: PipelineDeclaration[];
    concurrency?: number | null;
    description?: string;
    annotations?: string[];
}
/** As Data Factory writes them. */
const PARAMETER_TYPES = ['string', 'int', 'float', 'bool', 'array', 'object', 'secureString'] as const;
const VARIABLE_TYPES = ['String', 'Boolean', 'Array'] as const;

const CHILD_KEYS = ['runAfter', 'actions', 'else', 'cases', 'default'];

/** The node's own shape: what a correction of it changed, without wiring and nested actions. */
export function ownShape(node: JsonObject): JsonObject {
    const out = clone(node);
    for (const k of CHILD_KEYS) { delete out[k]; }
    return out;
}

function operationIdOf(def: JsonObject): string {
    const tp = isObject(def.typeProperties) ? def.typeProperties as JsonObject : undefined;
    const ref = tp && isObject(tp.pipeline) ? (tp.pipeline as JsonObject).referenceName : undefined;
    return typeof ref === 'string' ? ref : '';
}

function nodesOf(doc: WorkflowDoc): Map<string, { kind: 'trigger' | 'action'; node: JsonObject }> {
    const m = new Map<string, { kind: 'trigger' | 'action'; node: JsonObject }>();
    for (const [n, t] of Object.entries(triggersOf(doc.definition))) { if (isObject(t)) { m.set(n, { kind: 'trigger', node: t }); } }
    walkActions(doc.definition, (n, a) => m.set(n, { kind: 'action', node: a }));
    return m;
}

export interface SessionDoc extends DocView {
    /** PII-redacted text — the only text that is ever sent to Copilot. */
    text: string;
    path?: string;
}

interface Snapshot {
    workflow: WorkflowDoc;
    steps: AcceptedStep[];
    cursor: string;
    outline?: OutlineWorkflow;
    lastAdded?: string;
}

export interface SessionData {
    sessionId: string;
    phase: Phase;
    settings: SettingsView;
    documents: SessionDoc[];
    analysis?: Analysis;
    activeWorkflowIndex: number;
    workflow: WorkflowDoc;
    cursor: string;
    /** The connector "+" the engineer picked: where the next step goes inside `cursor` (cleared once used or stale). */
    insertAt?: InsertAtView;
    steps: AcceptedStep[];
    decisions: DecisionEntry[];
    pending?: PendingRecommendation;
    history: Snapshot[];
    /** Undone changes that Redo can bring back; any new change clears it. */
    redo?: Snapshot[];
    saved?: SavedView;
    seq: number;
    lastAdded?: string;
    /** A workflow is being built (survives going back to Documents / Outline). */
    buildStarted?: boolean;
    /**
     * Workflows built or opened in this session while another one is on the canvas, by workflow name: their
     * accepted steps (catalog provenance for the learning loop), unsaved changes and judge verdicts.
     */
    shelf?: Record<string, ShelvedBuild>;
    /** Name of the workflow last opened from the switcher (not a name the engineer typed for a new build). */
    openedName?: string;
}

export interface ShelvedBuild {
    workflow: WorkflowDoc;
    steps: AcceptedStep[];
    cursor: string;
    activeWorkflowIndex: number;
    saved?: SavedView;
    judges?: JudgeView[];
    /** Workflow JSON the judges ran on (they are stale when it differs). */
    judgedJson?: string;
    at: number;
}

/** Workflows kept on the shelf at most (the oldest go first). */
const MAX_SHELF = 24;

const MAX_HISTORY = 60;
/** LLD + supporting documents + diagrams + component samples. */
export const MAX_DOCS = 30;
const PREVIEW_CHARS = 1600;
/** Answers longer than this are kept as a sample document instead (controller). */
export const LONG_ANSWER_CHARS = 1500;

const normQuestion = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function newId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

export function defaultSettings(projectName = 'DataFactory'): SettingsView {
    return { profile: 'auto', projectName, workflowName: '', useSkeleton: true, autoAdvance: true, modelId: '' };
}

export function newSessionData(projectName?: string): SessionData {
    const wf = emptyWorkflow();
    return {
        sessionId: newId('s'),
        phase: 'setup',
        settings: defaultSettings(projectName),
        documents: [],
        activeWorkflowIndex: -1,
        workflow: wf,
        cursor: ROOT,
        steps: [],
        decisions: [],
        history: [],
        seq: 0,
    };
}

const SECRET_NAME = /(key|secret|password|pwd|connectionstring|token|sas|credential)/i;
export function looksSecret(settingName: string): boolean {
    return SECRET_NAME.test(settingName.replace(/[_\-.]/g, ''));
}

/** What normalizeRecommendations may use besides the session itself. */
export interface NormalizeExtras {
    /** Connection names allowed for a provider (the project's own first, then the catalog default). */
    connectionKeys?: (serviceProviderId: string | undefined, managed: boolean | undefined) => string[];
    /** More source text a literal value may come from (configured terms, conventions, catalog shapes, feedback). */
    corpus?: string[];
    /** False = skip the "value no source has" check (e.g. a proposal the engineer typed). */
    checkLiterals?: boolean;
    /** Collects why a recommendation was left out (catalog values that could not be built, an extra step). */
    dropped?: string[];
    /**
     * A step the user asked for (the Copilot agent's proposal): an extra step after the outline is
     * decided is flagged (OUTLINE-EXTRA) instead of left out.
     */
    keepExtras?: boolean;
    /** Fact references ({{F12}}) in the answer are replaced by the fact sheet's values (build.factReferences). */
    factRefs?: boolean;
    /**
     * Strict values (build.strictValues): values no source has and unverified facts become <TODO:…>, and so
     * do expressions with findings — unless `strictReferencesLater` (the caller runs a repair call first and
     * then `applyStrictReferences`).
     */
    strict?: boolean;
    strictReferencesLater?: boolean;
}

/** The warning for a value strict mode replaced (also read by plan-first as "does not fit"). */
export function strictNote(what: string): string {
    return `Strict values: ${what} — replaced by a TODO`;
}

/** True for {} and for objects that hold only empty objects ({ "actions": {} }). */
function emptyTree(v: unknown): boolean {
    return isObject(v) && Object.values(v).every(emptyTree);
}

/** Removes empty child containers (actions, else, cases, default) from an update. */
function stripEmptyChildren(def: JsonObject): void {
    for (const k of CHILD_KEYS) { if (k !== 'runAfter' && emptyTree(def[k])) { delete def[k]; } }
}

/** Named list items ("name") of `before` that `after` no longer has, by path. */
function droppedNamed(before: unknown, after: unknown, path: string): string[] {
    const named = (xs: unknown[]) => xs.map(x => (isObject(x) && typeof x.name === 'string' ? x.name : undefined));
    if (Array.isArray(before)) {
        const now = new Set(Array.isArray(after) ? named(after).filter(Boolean) : []);
        return named(before).filter((n): n is string => !!n && !now.has(n)).map(n => `${path} item "${n}"`);
    }
    if (!isObject(before)) { return []; }
    return Object.entries(before).flatMap(([k, v]) => (CHILD_KEYS.includes(k) ? [] : droppedNamed(v, isObject(after) ? after[k] : undefined, path ? `${path}.${k}` : k)));
}

/** What an update removes from an action's own shape (no wiring, no children): leaves and named list items. */
function removedLeaves(before: JsonObject, after: JsonObject): string[] {
    const now = new Set(leafPaths(ownShape(after)).map(l => l.path));
    const leaves = [...new Set(leafPaths(ownShape(before)).map(l => l.path))].filter(p => !now.has(p) && !p.startsWith('metadata'));
    return [...leaves, ...droppedNamed(before, after, '')];
}

/**
 * An update built from catalog values replaces lists whole; items of the current action's lists
 * that the answer did not repeat (matched by "name") are kept, so e.g. adding one variable never
 * drops the others.
 */
function keepListedItems(plan: AssemblyPlan, current: JsonObject, next: JsonObject): string[] {
    const notes: string[] = [];
    for (const a of plan.arrays) {
        const was = getAt(current, a.path);
        const now = getAt(next, a.path);
        if (!Array.isArray(was) || !Array.isArray(now)) { continue; }
        const named = (x: unknown) => (isObject(x) && typeof x.name === 'string' ? x.name.toLowerCase() : undefined);
        const listed = new Set(now.map(named).filter(Boolean));
        const kept = was.filter(x => { const n = named(x); return n && !listed.has(n); });
        if (kept.length) {
            now.unshift(...clone(kept));
            notes.push(`Kept ${kept.length} existing ${a.root} item(s) the update did not repeat (${kept.map(named).join(', ')})`);
        }
    }
    return notes;
}

/** What the token saver derives once per build from the documents and the analysis. */
export interface BuildContext {
    /** Topic skills routed from the LLD (stable for the whole build → cached prompt prefix). */
    routed: RoutedSkill[];
    /** The documents split at their headings, for per-step LLD sections. */
    sections: DocSection[];
    /** Total characters of all documents. */
    docsChars: number;
    /** Project guideline sections, and the ones chosen for this build (stable prompt prefix). */
    guidelines: { sections: DocSection[]; stable: DocSection[] };
    /** True when this call computed it (first use, or documents / analysis / skills changed). */
    fresh: boolean;
}

/** "Document 2 (LLD, Word)": what prompts call a document instead of its file name. */
function docLabel(d: Pick<SessionDoc, 'role' | 'source'>, i: number): string {
    return `Document ${i + 1} (${d.role === 'lld' ? 'LLD' : 'supporting'}${d.source ? `, ${d.source}` : ''})`;
}

export class BuilderSession {
    private ctxMemo: { key: string; value: Omit<BuildContext, 'fresh'> } | undefined;
    /**
     * Placeholder numbering for everything this session protects (documents, feedback, answers):
     * the same value gets the same placeholder in every document. In memory only — never persisted.
     */
    private vaultInstance: PlaceholderVault | undefined;

    constructor(public data: SessionData) {}

    /**
     * Routed skills + document sections, computed once and reused on every step (deterministic, so
     * a reload recomputes the same values and the provider's cached prefix still matches).
     */
    public buildContext(lib: SkillsLibrary, guidelines?: { version: string; docs: ContextDoc[] }): BuildContext {
        const docs = this.data.documents;
        const key = JSON.stringify([lib.root, lib.version, this.data.analysis?.at ?? 0, docs.map(d => [d.id, d.role, d.chars, d.sha256]), guidelines?.version ?? '']);
        if (this.ctxMemo?.key === key) { return { ...this.ctxMemo.value, fresh: false }; }
        const promptDocs = this.promptDocs();
        const lldText = promptDocs.map(d => d.text).join('\n\n');
        const gSections = splitSections(guidelines?.docs ?? []);
        // The build's vocabulary: LLD, analysis summary and every outline step title.
        const a = this.data.analysis;
        const buildQuery = [lldText.slice(0, 30_000), a?.summary, ...(a?.workflows ?? []).flatMap(w => [w.title, w.trigger.title, ...w.steps.map(s => `${s.title} ${s.notes ?? ''}`)])].filter(Boolean).join(' ');
        const value = {
            routed: routeSkills(lib, lldText, this.data.analysis),
            sections: splitSections(promptDocs),
            docsChars: promptDocs.reduce((n, d) => n + d.text.length, 0),
            guidelines: { sections: gSections, stable: pickGuidelines(gSections, buildQuery, GUIDELINE_BUDGET.build) },
        };
        this.ctxMemo = { key, value };
        return { ...value, fresh: true };
    }

    // ── Documents ──────────────────────────────────────────────────────────

    /** The session's placeholder vault (seeded from the documents restored from workspace state). */
    public get vault(): PlaceholderVault {
        if (!this.vaultInstance) {
            this.vaultInstance = new PlaceholderVault();
            for (const d of this.data.documents) { this.vaultInstance.seed(d.text); }
        }
        return this.vaultInstance;
    }

    /**
     * Free text the engineer types (feedback, answers, notes) as the AI may see it: personal data,
     * credentials and confidential values replaced, with the same placeholders as the documents.
     */
    public protect(text: string, privacy: PrivacyOptions | string[] = []): string {
        if (!text) { return text; }
        return protectText(text, { ...(Array.isArray(privacy) ? { allowList: privacy } : privacy), vault: this.vault }).text;
    }

    /**
     * Protects the stored documents again (after a word was hidden or the privacy settings changed).
     * Placeholders already in them are kept; returns how many more values were replaced.
     */
    public reprotect(privacy: PrivacyOptions, before?: (text: string) => string): number {
        let n = 0;
        for (const d of this.data.documents) {
            const r = protectText(before ? before(d.text) : d.text, { ...privacy, vault: this.vault });
            if (r.text === d.text) { continue; }
            n += r.total;
            d.text = r.text;
            d.chars = r.text.length;
            d.preview = r.text.slice(0, PREVIEW_CHARS);
            for (const [k, v] of Object.entries(r.counts)) { d.redactions[k] = (d.redactions[k] ?? 0) + v; }
            d.redactedTotal += r.total;
        }
        this.ctxMemo = undefined;
        return n;
    }

    /**
     * Adds a document. Only its protected text is kept: personal data (LBO-12), credentials and
     * client-confidential values are replaced before anything is stored, shown or sent.
     */
    public addDocument(name: string, rawText: string, role: DocRole | undefined, privacy: PrivacyOptions | string[], filePath?: string, extra: { source?: string; notes?: string[]; sampleFor?: string } = {}): SessionDoc {
        if (this.data.documents.length >= MAX_DOCS) { throw new Error(`At most ${MAX_DOCS} documents per session`); }
        const text = plainText(rawText.replace(/\r\n/g, '\n')).trim();
        const opts = Array.isArray(privacy) ? { allowList: privacy } : privacy;
        // The file name is in every prompt ("<<<DOCUMENT name"): it is protected like the text
        // ("LLD_Jane.Doe@corp.com.docx", a configured client name, the engineer's own name).
        name = redactDocument(plainText(name), opts, this.vault).text;
        if (!text) { throw new Error(`${name} has no text`); }
        const red = redactDocument(text, opts, this.vault);
        const doc: SessionDoc = {
            id: newId('d'),
            name: name.slice(0, 200),
            role: role ?? (this.data.documents.some(d => d.role === 'lld') ? 'supporting' : 'lld'),
            chars: red.text.length,
            redactions: red.counts,
            redactedTotal: red.total,
            preview: red.text.slice(0, PREVIEW_CHARS),
            sha256: createHash('sha256').update(text).digest('hex'),
            text: red.text,
            path: filePath,
            ...(extra.source ? { source: extra.source.slice(0, 40) } : {}),
            ...(extra.notes?.length ? { notes: extra.notes.slice(0, 20).map(n => n.slice(0, 300)) } : {}),
            ...(extra.sampleFor ? { sampleFor: extra.sampleFor.slice(0, 160) } : {}),
        };
        this.data.documents.push(doc);
        return doc;
    }

    public removeDocument(id: string): void {
        this.data.documents = this.data.documents.filter(d => d.id !== id);
        for (const q of this.data.analysis?.openQuestions ?? []) {
            if (q.sampleDocId === id) { q.sampleDocId = undefined; q.sampleName = undefined; }
        }
    }

    /**
     * Attaches a sample (workflow action, payload, code) as the answer to a component question: it is
     * kept as a protected supporting document "Sample — <component>: <name>" that the analysis and
     * every step of the build read. Replaces an earlier sample of the same question.
     */
    public attachSample(questionId: string, name: string, rawText: string, privacy: PrivacyOptions | string[], filePath?: string, extra: { source?: string; notes?: string[] } = {}): SessionDoc {
        const q = this.data.analysis?.openQuestions.find(x => x.id === questionId);
        if (!q) { throw new Error('That question is no longer open — run Analyze again'); }
        const component = q.component || q.question.slice(0, 80);
        const old = q.sampleDocId;
        if (old) { this.data.documents = this.data.documents.filter(d => d.id !== old); }
        const doc = this.addDocument(`Sample — ${component}: ${name}`, rawText, 'supporting', privacy, filePath, { ...extra, sampleFor: component });
        q.sampleDocId = doc.id;
        q.sampleName = doc.name;
        this.log('answered', questionId, `sample attached: ${name.slice(0, 120)}`);
        return doc;
    }

    /** Samples attached for components, as the prompts quote them (protected text). */
    public componentSamples(): Array<{ component: string; name: string; text: string }> {
        // The AI sees the document label, never the sample's file name.
        return this.data.documents.map((d, i) => ({ d, i })).filter(x => x.d.sampleFor)
            .map(({ d, i }) => ({ component: d.sampleFor!, name: docLabel(d, i), text: d.text }));
    }

    /** Answers (and samples) of the current analysis, for the next analysis of the same documents. */
    public givenAnswers(): Array<{ question: string; answer: string; component?: string; sample?: string }> {
        return (this.data.analysis?.openQuestions ?? [])
            .filter(q => q.answer || q.sampleName)
            .map(q => ({ question: q.question, answer: q.answer ?? '', ...(q.component ? { component: q.component } : {}), ...(q.sampleName ? { sample: q.sampleDocId ? this.labelById(q.sampleDocId) : 'a supporting document' } : {}) }));
    }

    private labelById(id: string): string {
        const i = this.data.documents.findIndex(d => d.id === id);
        return i < 0 ? 'a supporting document' : docLabel(this.data.documents[i], i);
    }

    public setDocumentRole(id: string, role: DocRole): void {
        const d = this.data.documents.find(x => x.id === id);
        if (d) { d.role = role; }
    }

    public promptDocs(): Array<{ name: string; role: DocRole; text: string; label: string }> {
        return this.data.documents.map((d, i) => ({ name: d.name, role: d.role, text: d.text, label: docLabel(d, i) }));
    }

    /** The prompt label of a document by its (protected) name; documents no longer in the session have none. */
    public docLabel(name: string): string {
        const i = this.data.documents.findIndex(d => d.name === name);
        return i < 0 ? 'a removed document' : docLabel(this.data.documents[i], i);
    }

    // ── Settings / profile ─────────────────────────────────────────────────

    public updateSettings(patch: Partial<SettingsView>): void {
        const s = this.data.settings;
        // Any profile id the skills define (the controller checks it against the loaded skills).
        if (typeof patch.profile === 'string' && (patch.profile === 'auto' || /^[A-Za-z0-9._-]{1,40}$/.test(patch.profile))) { s.profile = patch.profile; }
        if (patch.buildMode === 'step' || patch.buildMode === 'auto') { s.buildMode = patch.buildMode; }
        if (typeof patch.projectName === 'string') { s.projectName = safeFolderName(patch.projectName) || s.projectName; }
        if (typeof patch.workflowName === 'string') { s.workflowName = safeFolderName(patch.workflowName); }
        if (typeof patch.useSkeleton === 'boolean') { s.useSkeleton = patch.useSkeleton; }
        if (typeof patch.autoAdvance === 'boolean') { s.autoAdvance = patch.autoAdvance; }
        if (typeof patch.modelId === 'string') { s.modelId = patch.modelId.slice(0, 200); }
    }

    /**
     * The profile of the workflow being built: the engineer's choice when set, else the one the
     * analysis decided for this workflow, else the analysis' overall profile.
     */
    public effectiveProfile(): Profile | undefined {
        const p = this.data.settings.profile;
        if (p && p !== 'auto') { return p; }
        return this.outline?.profile ?? this.data.analysis?.profile;
    }

    // ── Analysis / outline ─────────────────────────────────────────────────

    public setAnalysis(a: Analysis): void {
        // Answers and samples of the previous analysis stay with the same question (same component,
        // same named workflow, or same wording), so analysing again never loses what the engineer said.
        const prev = this.data.analysis?.openQuestions ?? [];
        if (prev.length) {
            const docIds = new Set(this.data.documents.map(d => d.id));
            for (const q of a.openQuestions) {
                const match = prev.find(p => (p.answer || p.sampleDocId) && (
                    (q.component && p.component && q.component.toLowerCase() === p.component.toLowerCase())
                    || (q.kind === 'workflow' && p.kind === 'workflow' && !!q.lldRef && q.lldRef === p.lldRef)
                    || normQuestion(q.question) === normQuestion(p.question)));
                if (!match) { continue; }
                if (match.answer && !q.answer) { q.answer = match.answer; }
                if (match.sampleDocId && docIds.has(match.sampleDocId) && !q.sampleDocId) { q.sampleDocId = match.sampleDocId; q.sampleName = match.sampleName; }
            }
        }
        this.data.analysis = a;
        this.data.phase = 'outline';
        this.data.activeWorkflowIndex = a.workflows.length ? 0 : -1;
        if (!this.data.settings.workflowName && a.workflows[0]) { this.data.settings.workflowName = safeFolderName(a.workflows[0].name); }
    }

    /**
     * The outline updated in place after an LLD change (delta analysis, or "keep the documents as
     * they are"): the phase, the workflow being built and every answer stay as they were.
     */
    public updateAnalysis(a: Analysis): void {
        const d = this.data;
        const current = this.outline?.name.toLowerCase();
        d.analysis = a;
        const i = current ? a.workflows.findIndex(w => w.name.toLowerCase() === current) : -1;
        d.activeWorkflowIndex = i >= 0 ? i : d.activeWorkflowIndex < a.workflows.length ? d.activeWorkflowIndex : (a.workflows.length ? 0 : -1);
    }

    public get outline(): OutlineWorkflow | undefined {
        const i = this.data.activeWorkflowIndex;
        return i >= 0 ? this.data.analysis?.workflows[i] : undefined;
    }

    /**
     * The LLD facts as the workflow being built has to read them (ai/facts.ts, pinnedFacts). What its trigger takes is
     * known from the entry it was built from, before that from its candidates.
     */
    public facts(lib: SkillsLibrary | undefined): LldFact[] | undefined {
        const all = this.data.analysis?.facts;
        const o = this.outline;
        if (!lib || !o || !all?.length) { return all; }
        const built = this.data.steps.filter(s => s.kind === 'trigger').pop()?.catalogId;
        const names = (built ? [built] : o.trigger.candidates).map(id => valueNames(lib, id)).filter(n => n.size);
        const last = (p: string) => p.trim().split('.').pop()!.replace(/\[\]$/, '').toLowerCase();
        return pinnedFacts(all, p => (names.length ? names.some(n => n.has(last(p))) : undefined), p => catalogParameters(lib).has(last(p)));
    }

    public answerQuestion(id: string, answer: string): void {
        const q = this.data.analysis?.openQuestions.find(x => x.id === id);
        if (!q) { return; }
        q.answer = answer.trim().slice(0, 2000) || undefined;
        this.log('answered', id, q.answer ? q.answer.slice(0, 200) : 'cleared');
    }

    // ── Build lifecycle ────────────────────────────────────────────────────

    /**
     * The name startBuilding(workflowIndex) builds under: the outline name, unless the engineer chose one of
     * their own — a name that already belongs to a saved or opened workflow is not a choice for the next one.
     */
    public startTargetName(workflowIndex: number): string {
        const d = this.data;
        const name = d.settings.workflowName;
        const outline = d.analysis && workflowIndex >= 0 ? d.analysis.workflows[workflowIndex] : undefined;
        const taken = !!d.saved || (!!name && d.openedName === name) || d.analysis?.workflows.some(w => safeFolderName(w.name) === name);
        if (outline && (!name || taken)) { return safeFolderName(outline.name); }
        return name || 'pl-new-pipeline';
    }

    /** Starts (or restarts) building one workflow; `workflowIndex` -1 = no outline. */
    public startBuilding(lib: SkillsLibrary | undefined, workflowIndex: number): void {
        const d = this.data;
        d.activeWorkflowIndex = d.analysis && workflowIndex >= 0 && workflowIndex < d.analysis.workflows.length ? workflowIndex : -1;
        const outline = this.outline;
        if (outline) {
            d.settings.workflowName = this.startTargetName(d.activeWorkflowIndex);
            outline.trigger.status = 'pending';
            // The build starts from nothing: a step an earlier outline had, kept only for the action it built, is not built again.
            outline.steps = outline.steps.filter(s => !s.kept);
            for (const s of outline.steps) { s.status = 'pending'; delete s.stale; }
        }
        if (!d.settings.workflowName) { d.settings.workflowName = 'pl-new-pipeline'; }
        const profile = this.effectiveProfile();
        // Kind and skeleton come from the profile as the skills define it.
        let wf = emptyWorkflow(lib && profile ? lib.profileKind(profile) : 'Pipeline');
        d.decisions = [];
        if (d.settings.useSkeleton && profile && lib) {
            const sk = lib.skeleton(profile, outline?.skeletonId);
            if (sk) {
                wf = { definition: sk.definition as JsonObject, kind: sk.kind };
                // The trigger is chosen step by step — start without the skeleton's trigger.
                wf.definition.triggers = {};
                this.log('accepted', `Skeleton ${sk.id}`, `Workflow started from the catalog skeleton of profile ${profile} (standards-project)`);
            } else {
                this.log('dismissed', 'Skeleton', `The skills define no skeleton for profile ${profile} — started from an empty workflow`);
            }
        } else if (d.settings.useSkeleton && !profile) {
            this.log('dismissed', 'Skeleton', 'No profile chosen yet — started from an empty workflow');
        }
        d.workflow = wf;
        d.cursor = defaultCursor(wf);
        d.insertAt = undefined;
        d.steps = [];
        d.history = [];
        d.redo = [];
        d.pending = undefined;
        d.saved = undefined;
        d.lastAdded = undefined;
        d.phase = 'build';
        d.buildStarted = true;
    }

    /** True when there is a workflow to go back to (from Documents or the LLD outline). */
    public get hasBuild(): boolean {
        const d = this.data;
        return !!d.buildStarted || d.steps.length > 0 || !!triggerName(d.workflow);
    }

    /** Returns to the workflow being built without changing it. */
    public resumeBuild(): boolean {
        if (!this.hasBuild) { return false; }
        this.data.phase = 'build';
        return true;
    }

    // ── Several workflows: the canvas holds one, the shelf the others ─────

    /**
     * Puts the workflow on the canvas on the shelf — steps, unsaved changes and judge verdicts — so another
     * can take its place. Returns its name, or undefined when there is nothing to keep.
     */
    public shelve(judging: { judges?: JudgeView[]; judgedJson?: string } = {}): string | undefined {
        const d = this.data;
        const name = d.settings.workflowName;
        if (!name || !d.buildStarted || (!d.steps.length && !triggerName(d.workflow))) { return undefined; }
        const shelf: Record<string, ShelvedBuild> = { ...(d.shelf ?? {}) };
        shelf[name] = {
            workflow: clone(d.workflow), steps: clone(d.steps), cursor: d.cursor, activeWorkflowIndex: d.activeWorkflowIndex,
            ...(d.saved ? { saved: { ...d.saved } } : {}),
            ...(judging.judges?.length ? { judges: clone(judging.judges), judgedJson: judging.judgedJson } : {}),
            at: Date.now(),
        };
        for (const old of Object.keys(shelf).sort((a, b) => shelf[b].at - shelf[a].at).slice(MAX_SHELF)) { delete shelf[old]; }
        d.shelf = shelf;
        return name;
    }

    /** Puts a workflow on the canvas (taken off the shelf, or read from the project) under its own name. */
    public openBuild(name: string, b: { workflow: WorkflowDoc; steps: AcceptedStep[]; cursor?: string; saved?: SavedView; activeWorkflowIndex: number }, how: string): void {
        const d = this.data;
        d.settings.workflowName = name;
        d.openedName = name;
        d.workflow = b.workflow;
        d.steps = b.steps;
        d.activeWorkflowIndex = d.analysis && b.activeWorkflowIndex >= 0 && b.activeWorkflowIndex < d.analysis.workflows.length ? b.activeWorkflowIndex : -1;
        d.cursor = b.cursor && listContainers(b.workflow.definition).some(c => c.id === b.cursor) ? b.cursor : defaultCursor(b.workflow);
        d.insertAt = undefined;
        d.history = [];
        d.redo = [];
        d.pending = undefined;
        d.lastAdded = undefined;
        d.saved = b.saved;
        d.phase = 'build';
        d.buildStarted = true;
        if (d.shelf?.[name]) { const { [name]: _gone, ...rest } = d.shelf; d.shelf = rest; }
        this.log('accepted', `Opened ${name}`, how);
    }

    /**
     * Steps for a workflow read from the project (it was built in another session): one per trigger and
     * action, linked to its catalog entry when `ground` finds exactly one — so corrections of it still
     * teach the skills — and marked as the user's (removing one is no signal against the catalog).
     */
    public stepsFromWorkflow(doc: WorkflowDoc, ground: (kind: 'trigger' | 'action', def: JsonObject) => { catalogId: string; tier?: string } | undefined): AcceptedStep[] {
        const steps: AcceptedStep[] = [];
        const add = (name: string, kind: 'trigger' | 'action', def: JsonObject, containerId: string) => {
            const g = ground(kind, def);
            steps.push({
                ...this.userStep(name, kind, def, containerId),
                rationale: 'Opened from the project',
                ...(g ? { catalogId: g.catalogId, ...(g.tier ? { tier: g.tier } : {}) } : {}),
            });
        };
        for (const [n, t] of Object.entries(triggersOf(doc.definition))) { if (isObject(t)) { add(n, 'trigger', t, ''); } }
        walkActions(doc.definition, (n, a) => add(n, 'action', a, findAction(doc.definition, n)?.containerId ?? ''));
        return steps;
    }

    /** Sets where the next step goes. Branch containers (If ▸ False, Switch ▸ Default) are created on first insert. */
    public setCursor(containerId: string): boolean {
        if (!this.containers().some(c => c.id === containerId)) { return false; }
        this.data.cursor = containerId;
        this.data.insertAt = undefined;
        return true;
    }

    /**
     * Aims the next step at one connector of the canvas (its "+"): first in a container, right after a
     * step, or in parallel with a step — as in the ADF Studio. Also moves the cursor there.
     */
    public setInsertAt(at: InsertAtView): boolean {
        const c = this.containers().find(x => x.id === at.container);
        if (!c) { return false; }
        if (at.mode !== 'first' && !(at.anchor && c.actions.includes(at.anchor))) { return false; }
        this.data.cursor = at.container;
        this.data.insertAt = { container: at.container, mode: at.mode, ...(at.mode === 'first' ? {} : { anchor: at.anchor }) };
        this.replacePending();
        return true;
    }

    /**
     * A recommendation already on the canvas moves to the picked connector: its container, placement and
     * preview wiring are worked out again (a dry run of the insert), as when it was first checked.
     */
    private replacePending(): void {
        const p = this.data.pending;
        const picked = this.pickedPlacement();
        if (!p || p.done || !picked) { return; }
        const containers = this.containers();
        for (const rec of p.recommendations) {
            if (rec.kind !== 'action' || rec.mode !== 'add') { continue; }
            const label = containers.find(c => c.id === picked.container)?.label ?? picked.container;
            rec.container = picked.container;
            rec.containerLabel = label;
            rec.runAfter = undefined;
            rec.placement = picked.placement;
            rec.previewWiring = undefined;
            rec.warnings = rec.warnings.filter(w => !/^(Container |Placement |No valid sibling|runAfter )/.test(w));
            try {
                const probe = clone(this.data.workflow);
                const before = listContainers(probe.definition).find(c => c.id === picked.container)?.actions ?? [];
                const res = insertAction(probe, picked.container, rec.name, clone(rec.definition) as JsonObject, undefined, picked.placement);
                const wiring: Record<string, Record<string, string[]>> = { [res.name]: res.runAfter };
                for (const n of before) {
                    const was = findAction(this.data.workflow.definition, n)?.action.runAfter;
                    const now = findAction(probe.definition, n)?.action.runAfter;
                    if (JSON.stringify(was ?? {}) !== JSON.stringify(now ?? {})) { wiring[n] = (now ?? {}) as Record<string, string[]>; }
                }
                rec.previewWiring = wiring;
            } catch { /* preview only */ }
        }
    }

    /** The picked connector while it still exists (an undo, a removal or a rename can make it stale). */
    public insertAt(): InsertAtView | undefined {
        const at = this.data.insertAt;
        if (!at) { return undefined; }
        const c = this.containers().find(x => x.id === at.container);
        if (!c || (at.mode !== 'first' && !(at.anchor && c.actions.includes(at.anchor)))) { this.data.insertAt = undefined; return undefined; }
        return at;
    }

    /** The placement of the picked connector, for a new action. */
    private pickedPlacement(): { container: string; placement: Placement } | undefined {
        const at = this.insertAt();
        if (!at) { return undefined; }
        return { container: at.container, placement: { mode: at.mode, with: at.mode === 'first' ? [] : [at.anchor!] } };
    }

    public containers(): ContainerView[] {
        return listContainers(this.data.workflow.definition);
    }

    // ── Recommendations ────────────────────────────────────────────────────

    /**
     * The tool's choice between the next outline item's candidates (build.chooseEntryByRule), or undefined
     * when the evidence does not clearly point to one (see candidateChoice). Never when refining.
     */
    public chosenCandidate(lib: SkillsLibrary, feedback?: string): CandidateChoice | undefined {
        const o = this.outline;
        if (!o || feedback) { return undefined; }
        const trigger = !triggerName(this.data.workflow) && o.trigger.status === 'pending';
        const next = trigger ? undefined : o.steps.find(s => s.status === 'pending');
        const item = trigger ? { id: 'TRIGGER', title: o.trigger.title, notes: '', candidates: o.trigger.candidates } : next && { id: next.id, title: next.title, notes: next.notes ?? '', candidates: next.candidates };
        if (!item) { return undefined; }
        return chooseCandidate({ lib, candidates: item.candidates, text: `${item.title} ${item.notes}`, facts: stepFacts(this.facts(lib), o.name, item.id) });
    }

    /**
     * The entries one outline step needs: the candidates the analysis chose for it, plus only the patterns that
     * step has a use for — the audit contract for an audit or log call, one condition shape for an If, the loop shape for
     * a loop, the fan-out shape for a branch and the profile's error-handling pattern for a step of the failure path.
     * No look-alikes from a text search: an unrelated operation next to the right one costs tokens on every call
     * and invites the wrong choice. Empty when the analysis chose no trigger, action or operation for the step.
     */
    private focusedIds(lib: SkillsLibrary, step: { id?: string; title?: string; notes?: string; container?: string; candidates: string[] }, own: string[] = step.candidates): string[] {
        const ids = [...new Set(own)].filter(id => !!lib.getEntry(id));
        if (!ids.some(id => ['trigger', 'action', 'connectorOperation'].includes(lib.getEntry(id)!.kind))) { return []; }
        const add = (id?: string) => { if (id && lib.getEntry(id) && !ids.includes(id)) { ids.push(id); } };
        const profile = this.effectiveProfile();
        const text = `${step.title ?? ''} ${step.notes ?? ''}`;
        const best = (query: string, kinds: string[]) => lib.search(query, { kinds, limit: 1, profile })[0]?.entry.id;
        const branching = placementHint(this.outline, step.id, this.stepActions())?.placement?.mode;
        if (branching === 'parallel' || branching === 'join') { add('pattern.P1'); }
        const logs = ids.some(id => ['action.webActivity', 'action.storedProcedure', 'action.script'].includes(id)) && /\b(?:audit|log(?:s|ger|ging)?)\b/i.test(text.replace(/_/g, ' '));
        if (logs) { add('pattern.logging.audit'); }
        if (handlesFailure(step)) { add((profile ? lib.profile(profile)?.errorPatterns ?? [] : []).find(id => !!lib.getEntry(id)) ?? 'pattern.errorHandling.common'); }
        else if (ids.includes('action.ifCondition')) { add(best(text, ['conditionPattern'])); }
        else if (ids.includes('action.until') || ids.includes('action.forEach')) { add(best(text, ['loopPattern'])); }
        return ids;
    }

    /**
     * Catalog entries to put in the recommend prompt (exact shapes the model copies). `choose` (the normal
     * request): only what the step needs — the one entry the tool chose, or the analysis' candidates with the
     * patterns they need. Refine, a step without candidates and the fallback after "none fits" search wider.
     */
    public candidateIds(lib: SkillsLibrary, feedback?: string, choose = false): string[] {
        const chosen = choose ? this.chosenCandidate(lib, feedback) : undefined;
        if (choose && !feedback) {
            const item = nextPendingStep(this.outline);
            if (item?.kind === 'trigger' && !triggerName(this.data.workflow)) {
                const own = chosen ? [chosen.id] : item.candidates.filter(id => !!lib.getEntry(id));
                if (own.length) { return own.slice(0, 5); }
            } else if (item?.kind === 'step' && triggerName(this.data.workflow)) {
                const own = this.focusedIds(lib, item, chosen ? [chosen.id] : item.candidates);
                if (own.length) { return own.slice(0, 8); }
            }
        }
        if (chosen) { return [chosen.id]; }
        const ids: string[] = [];
        const add = (id?: string) => { if (id && lib.getEntry(id) && !ids.includes(id)) { ids.push(id); } };
        const profile = this.effectiveProfile();
        if (!triggerName(this.data.workflow)) {
            for (const id of this.outline?.trigger.candidates ?? []) { add(id); }
            if (ids.length && this.outline) {
                // The analysis already chose the trigger: its shapes plus the closest alternatives,
                // not every trigger in the catalog (the CATALOG IDS list still names them all).
                const query = [this.outline.trigger.title, this.outline.trigger.lldRef, feedback].filter(Boolean).join(' ');
                for (const r of lib.search(query, { kinds: ['trigger'], limit: 3, profile })) { add(r.entry.id); }
                return ids.slice(0, 5);
            }
            for (const e of lib.entriesOfKind('trigger')) { add(e.id); }
            return ids.slice(0, 10);
        }
        const next = this.outline?.steps.find(s => s.status === 'pending');
        for (const id of next?.candidates ?? []) { add(id); }
        // Parallel branches in the LLD or on the canvas: the fan-out / fan-in shape (pattern P1).
        const branching = placementHint(this.outline, next?.id, this.stepActions())?.placement?.mode;
        if (branching === 'parallel' || branching === 'join' || this.containers().find(c => c.id === this.data.cursor)?.openEnds) { add('pattern.P1'); }
        const query = [next?.title, next?.notes, feedback].filter(Boolean).join(' ');
        if (query) {
            for (const r of lib.search(query, { kinds: ['action', 'connectorOperation'], limit: 4, profile })) { add(r.entry.id); }
            for (const r of lib.search(query, { kinds: ['pattern', 'loopPattern', 'conditionPattern'], limit: 2, profile })) { add(r.entry.id); }
        }
        const cursor = this.data.cursor.toLowerCase();
        if (cursor.includes('catch')) {
            // The profile's error-handling patterns, as the skills tag them.
            for (const id of (profile ? lib.profile(profile)?.errorPatterns ?? [] : []).slice(0, 2)) { add(id); }
        }
        if (ids.length < 3) {
            for (const r of lib.search('copy lookup foreach ifcondition web setvariable', { kinds: ['action'], limit: 4 })) { add(r.entry.id); }
        }
        return ids.slice(0, 8);
    }

    private placeContext(): PlaceContext {
        return { containers: this.containers(), stepActions: this.stepActions() };
    }

    /** The container (id) the outline puts a step in, when the workflow has it: "Try (If true branch)" → the If in Try. */
    public stepContainer(stepId: string | undefined): string | undefined {
        const o = this.outline;
        const s = stepId ? o?.steps.find(x => x.id.toLowerCase() === stepId.toLowerCase()) : undefined;
        return o && s ? placeOf(o, s, this.placeContext())?.id : undefined;
    }

    /** The next unit of the outline: the steps one request can answer together (see units.ts). */
    public nextUnit(lib: SkillsLibrary): BuildUnit | undefined {
        const o = this.outline;
        return nextUnit(o, {
            ...this.placeContext(),
            buildable: s => s.candidates.some(id => ['action', 'connectorOperation'].includes(lib.getEntry(id)?.kind ?? '')),
            blocked: blockedSteps(this.data.analysis?.openQuestions, o?.name ?? ''),
        });
    }

    /** Where each step of a unit goes, by outline step id. */
    public unitPlaces(steps: OutlineStep[]): Record<string, StepPlace> {
        const o = this.outline;
        const ctx = this.placeContext();
        const out: Record<string, StepPlace> = {};
        for (const s of o ? steps : []) { const p = placeOf(o!, s, ctx); if (p) { out[s.id] = p; } }
        return out;
    }

    /** Catalog entries for a request that covers several outline steps: what each of them needs, once. */
    public planCandidateIds(lib: SkillsLibrary, steps: Array<{ id?: string; title?: string; notes?: string; container?: string; candidates: string[] }>): string[] {
        const own = steps.flatMap(s => s.candidates.filter(id => !!lib.getEntry(id)));
        // The steps' own entries first: they are never the ones cut.
        return [...new Set([...own, ...steps.flatMap(s => this.focusedIds(lib, s))])].slice(0, 20);
    }

    /** Outline step id → name of the accepted action that implements it. */
    public stepActions(): Record<string, string> {
        const out: Record<string, string> = {};
        for (const s of this.data.steps) { if (s.stepRef) { out[s.stepRef] = s.name; } }
        return out;
    }

    /**
     * Text a literal value in a definition may come from: the documents, the answers, the facts, the
     * workflow and `extra` (terms, conventions, catalog shapes, feedback) — lower-cased.
     */
    public sourceCorpus(extra: string[] = []): string {
        const a = this.data.analysis;
        return [
            ...this.data.documents.map(d => d.text),
            ...(a?.openQuestions ?? []).map(q => `${q.answer ?? ''} ${q.kind === 'component' ? '' : q.proposedDefault ?? ''}`),
            ...(a?.facts ?? []).map(f => f.value),
            ...(a?.appSettings ?? []),
            JSON.stringify(this.data.workflow.definition),
            ...extra,
        ].join('\n').toLowerCase();
    }

    /**
     * Turns raw model output into checked recommendations (catalog tier, placement, warnings).
     * Catalog values (slot mode) are built into the definition from the catalog entry; every
     * definition is checked against its entry and for values no source has.
     */
    public normalizeRecommendations(lib: SkillsLibrary | undefined, raw: RawRecommendation[], requestId: string, extra: NormalizeExtras = {}): Recommendation[] {
        const def = this.data.workflow.definition;
        const containers = this.containers();
        const currentTrigger = triggerName(this.data.workflow);
        let corpus: string | undefined;
        const out: Recommendation[] = [];
        const facts = extra.factRefs ? factIndex(this.data.analysis?.facts, this.data.settings.workflowName) : undefined;
        raw.forEach((r0, i) => {
            const warnings: string[] = [];
            const assumptions = [...r0.assumptions];
            // Fact references: the model named a fact, the tool puts in the value the analysis read.
            let r = r0;
            if (facts) {
                const use = newFactUse();
                r = { ...r0, ...(r0.slots ? { slots: resolveFactRefs(r0.slots, facts, use, extra.strict) } : {}), ...(r0.definition ? { definition: resolveFactRefs(r0.definition, facts, use, extra.strict) } : {}) };
                if (use.used.length) { assumptions.push(`Values from the LLD fact sheet: ${use.used.join(', ')}`); }
                if (use.unknown.length) { warnings.push(`Fact reference ${use.unknown.join(', ')} is not in the fact sheet — written as a TODO`); }
                const said = <T extends string | undefined>(t: T): T => (t ? resolveFactRefs(t, facts, newFactUse()) : t) as T;
                r = { ...r, name: said(r.name), title: said(r.title), rationale: said(r.rationale), todos: r.todos.map(said) };
                assumptions.forEach((x, k) => { assumptions[k] = said(x); });
                if (use.unverified.length) { warnings.push(`Fact ${use.unverified.join(', ')} is UNVERIFIED (its quote was not found in the LLD)${extra.strict ? ' — written as a TODO' : ' — confirm the value'}`); }
            }
            // A step id the outline does not have (the model invented "S3") is ignored, not shown as an outline step.
            const o = this.outline;
            const ref = r.stepRef;
            if (o && ref && ref.toUpperCase() !== 'TRIGGER' && !o.steps.some(s => s.id.toLowerCase() === ref.toLowerCase())) {
                warnings.push(`Step "${ref}" is not in the outline (${o.steps.map(s => s.id).join(', ') || 'it has no steps'}) — the reference was ignored (OUTLINE-REF)`);
                r = { ...r, stepRef: undefined };
            }
            // An extra step: there is an outline and the step implements none of its open items.
            const refStep = o && r.stepRef ? o.steps.find(s => s.id.toLowerCase() === r.stepRef!.toLowerCase()) : undefined;
            const extraStep = !!o && r.stepRef?.toUpperCase() !== 'TRIGGER'
                && (refStep ? refStep.status !== 'pending' : !o.steps.some(s => s.status === 'pending'));
            let builtBy: Recommendation['builtBy'] = 'model';
            let definition: JsonObject;
            let plan: AssemblyPlan | undefined;
            const planOrWhy = lib && r.catalogId ? assemblyPlan(lib, r.catalogId) : 'no catalog entry';
            const connectionKeys = typeof planOrWhy === 'object' ? extra.connectionKeys?.(planOrWhy.connection?.serviceProviderId, planOrWhy.connection?.managed) ?? [] : [];
            // For an assemblable entry the catalog values win over a model-written definition (the type, the
            // operation identity and the connection are then right by construction); an "update" uses its definition when it has one.
            let built: AssembleResult | undefined;
            if (typeof planOrWhy === 'object' && r.slots && (r.mode !== 'update' || !r.definition)) {
                plan = planOrWhy;
                built = assemble(plan, r.slots, { connectionKeys });
                if (r.definition) { assumptions.push('A definition written by the model was ignored: the step was built from the catalog values'); }
            } else if (typeof planOrWhy === 'object' && r.definition && r.mode !== 'update') {
                // Only a definition: built again from the entry when that keeps every property and value.
                const again = rebuildFromDefinition(planOrWhy, r.definition as JsonObject, { connectionKeys });
                if (again.result) { plan = planOrWhy; built = again.result; }
                else if (again.lost.length) { assumptions.push(`Kept as the model wrote it: catalog ${planOrWhy.entryId} does not describe ${again.lost.slice(0, 6).join(', ')}${again.lost.length > 6 ? ` and ${again.lost.length - 6} more` : ''}`); }
            }
            if (built) {
                definition = built.definition;
                builtBy = 'catalog';
                warnings.push(...built.warnings);
                assumptions.push(...built.defaults.map(x => `ASSUMED-DEFAULT ${x}`));
            } else if (r.definition) {
                definition = clone(r.definition) as JsonObject;
            } else {
                extra.dropped?.push(`"${r.name}": catalog values for ${r.catalogId ?? 'no entry'} could not be built (${typeof planOrWhy === 'string' ? planOrWhy : 'no values'})`);
                return;
            }
            delete definition.runAfter;
            // Names and values are what a model writes; Azure Data Factory stores a list.
            const userProps = r.kind === 'action' && definition.userProperties !== undefined && !Array.isArray(definition.userProperties) ? userPropertyList(definition.userProperties) : undefined;
            if (userProps) { definition.userProperties = userProps; }
            const entry = r.catalogId ? lib?.getEntry(r.catalogId, 'ground recommendation (tier)') : undefined;
            if (r.catalogId && !entry) { warnings.push(`catalogId "${r.catalogId}" is not in the skills catalog — UNVERIFIED (governance-grounding)`); }
            if (!r.catalogId) { warnings.push('Not linked to a catalog entry — UNVERIFIED (governance-grounding)'); }
            if (entry && lib) {
                const cv = lib.codeViewObject(entry.id);
                const cvType = cv && typeof cv.value.type === 'string' ? cv.value.type : undefined;
                if (cvType && typeof definition.type === 'string' && cvType.toLowerCase() !== definition.type.toLowerCase()) {
                    warnings.push(`Type "${definition.type}" differs from the catalog shape "${cvType}" of ${entry.id}`);
                }
                if (r.kind === 'trigger' && entry.kind !== 'trigger') { warnings.push(`${entry.id} is not a trigger entry`); }
                if (entry.verification?.verifyBeforeUse) { warnings.push(`${entry.id} is marked verifyBeforeUse — confirm with a designer export`); }
                // Allowed values, required parameters, values copied from the catalog's reference project
                // (the operationId check above already covers that identity).
                for (const f of checkAgainstEntry(lib, entry.id, definition)) {
                    if (f.rule === 'CAT-ID' && f.message.startsWith('operationId')) { continue; }
                    if (!warnings.includes(f.message)) { warnings.push(f.message); }
                }
            }
            // Expressions that cannot parse, references to actions or variables that do not exist (A-3).
            const own = { name: r.mode === 'update' && r.targetAction ? r.targetAction : r.name };
            if (extra.strict && !extra.strictReferencesLater) {
                for (const m of todoFindings(definition, this.data.workflow, lib?.registry, own)) { warnings.push(strictNote(m)); }
            }
            for (const f of checkStepDefinition(definition, this.data.workflow, lib?.registry, own)) {
                if (!warnings.includes(f.message)) { warnings.push(f.message); }
            }
            if (extra.checkLiterals !== false) {
                corpus ??= this.sourceCorpus(extra.corpus);
                const literals = unsupportedLiterals(definition, corpus);
                if (extra.strict) {
                    for (const v of todoLiterals(definition, literals)) { warnings.push(strictNote(`"${v.slice(0, 80)}" — no source has this value (not in the LLD, the answers, the facts or the catalog)`)); }
                } else {
                    for (const v of literals) {
                        warnings.push(`"${v.slice(0, 80)}" is not in the LLD, the answers, the facts or the catalog — check that it is not invented (governance-grounding)`);
                    }
                }
            }
            // FACT-CONFLICT: a value that contradicts the verified LLD fact for this step's parameter; FACT-MISSING:
            // the LLD gives a value for a parameter the step does not set.
            for (const f of factFindings(definition, factsForStep(factIndex(this.facts(lib), this.data.settings.workflowName).values(), r.kind, r.stepRef), this.data.analysis?.appSettings)) {
                if (!warnings.includes(f.message)) { warnings.push(f.message); }
            }
            const userProperty = userPropertyFinding(definition, factIndex(this.data.analysis?.facts, this.data.settings.workflowName).values(), r.kind, r.stepRef);
            if (userProperty) { warnings.push(userProperty); }
            const text = JSON.stringify(definition);
            if (text.includes('[PII:')) { warnings.push('Contains a redacted [PII:…] placeholder — replace it with a pipeline or global parameter (LBO-12)'); }
            if (/\[(?:SECRET|CONFIDENTIAL|HIDDEN):/.test(text) && ANY_PLACEHOLDER.test(text)) { warnings.push('Contains a protected [SECRET / CONFIDENTIAL / HIDDEN:…] placeholder — the real value never left this machine; use a global parameter or a Key Vault reference in the linked service instead'); }

            let kind = r.kind;
            if (kind === 'action' && typeof definition.type === 'string' && ['scheduletrigger', 'tumblingwindowtrigger', 'blobeventstrigger', 'customeventstrigger'].includes(definition.type.toLowerCase())) { kind = 'trigger'; }
            let mode = r.mode;
            let name = sanitizeName(r.name);
            let container = '';
            let targetAction: string | undefined;
            let runAfter: Record<string, string[]> | undefined;
            let placement: Recommendation['placement'];
            let previewWiring: Record<string, Record<string, string[]>> | undefined;

            // A variable is declared once, at the pipeline (standard.variables): the tool does it when the step is accepted.
            const same = kind === 'action' ? sameVariable(this.data.workflow, definition) : undefined;
            if (same) { (definition.typeProperties as JsonObject).variableName = same; }
            const undeclared = kind === 'action' ? undeclaredVariable(this.data.workflow, definition) : undefined;
            if (undeclared) { assumptions.push(`Variable "${undeclared.name}" (${undeclared.type}) is declared at the pipeline with this step`); }

            if (kind === 'trigger') {
                mode = 'add';
                if (currentTrigger) { warnings.push(`Replaces the current trigger "${currentTrigger}" (the builder holds one trigger per pipeline — TRG-01)`); }
                name = uniqueName(def, name, currentTrigger);
            } else {
                if (mode === 'update') {
                    const loc = r.targetAction ? findAction(def, r.targetAction) : findAction(def, name);
                    if (loc) {
                        targetAction = loc.name;
                        name = loc.name;
                        container = loc.containerId;
                        // Children of a container come as their own steps: an empty "actions" / "else" in an
                        // update must not replace the ones the container already has (updateAction keeps them).
                        stripEmptyChildren(definition);
                        if (plan) { warnings.push(...keepListedItems(plan, loc.action, definition)); }
                        const gone = removedLeaves(loc.action, definition);
                        if (gone.length) { warnings.push(`This update removes ${gone.slice(0, 5).join(', ')}${gone.length > 5 ? ` and ${gone.length - 5} more` : ''} from "${loc.name}" — check that nothing needed is lost`); }
                    } else {
                        warnings.push(`"${r.targetAction ?? name}" does not exist — will be added as a new action`);
                        mode = 'add';
                    }
                }
                if (mode === 'add') {
                    // A new container owns its (empty) children objects: actions, an If's else, a Switch's cases / default.
                    applyInvariants(definition);
                    const picked = this.pickedPlacement();
                    const asked = r.container && containers.some(c => c.id === r.container) ? r.container : undefined;
                    // No such container: the outline's own place for the step, before the cursor.
                    const planned = asked ? undefined : this.stepContainer(r.stepRef);
                    container = asked ?? planned ?? this.data.cursor;
                    if (picked) { container = picked.container; }
                    else if (r.container && container !== r.container && !planned) { warnings.push(`Container "${r.container}" does not exist — placed in "${container}"`); }
                    const unique = uniqueName(def, name);
                    if (unique !== name) { warnings.push(`"${name}" already exists — will be named "${unique}"`); name = unique; }
                    // The same action again: same type, inputs and settings as one already in the workflow.
                    // The same configuration in another branch or scope is normal when the LLD asks for it there (complete the
                    // message on the success and on the error path); only a repeat beside the original is one.
                    const same = duplicateOf(def, definition);
                    const wanted = !!same && !extraStep && refStep?.status === 'pending' && !!r.catalogId && refStep.candidates.includes(r.catalogId) && findAction(def, same)?.containerId !== container;
                    const dup = wanted ? undefined : same;
                    if (dup) { warnings.push(`Same configuration as the existing action "${dup}" — this adds a duplicate (DUPLICATE)`); }
                    if (extraStep) {
                        // Every outline item is decided: a repeat, or another container inside the error handling, is never what the LLD asks for.
                        const isContainer = isContainerType(String(definition.type ?? ''));
                        const why = dup ? `it repeats "${dup}"`
                            : isContainer && isInsideCatch(def, container) ? `it would nest another ${String(definition.type)} inside the error handling (${container})`
                            : undefined;
                        if (why && extra.keepExtras) {
                            warnings.push(`No open outline step asks for this and ${why} (OUTLINE-EXTRA)`);
                        } else if (why) {
                            extra.dropped?.push(`"${name}": no open outline step asks for it and ${why} (OUTLINE-EXTRA)`);
                            return;
                        } else if (isContainer) { warnings.push(`New ${String(definition.type)} "${name}" implements no open outline step — check that the LLD asks for it (OUTLINE-EXTRA)`); }
                    }
                    if (!picked && isObject(r.runAfter)) {
                        const siblings = containers.find(c => c.id === container)?.actions ?? [];
                        const kept: Record<string, string[]> = {};
                        for (const [k, v] of Object.entries(r.runAfter as Record<string, unknown>)) {
                            if (siblings.includes(k)) { kept[k] = (Array.isArray(v) ? v : [v]).map(s => String(s).toUpperCase()); }
                            else { warnings.push(`runAfter "${k}" is not in ${container} — appended at the end instead`); }
                        }
                        runAfter = Object.keys(kept).length ? kept : undefined;
                    }
                    if (picked) {
                        placement = picked.placement;
                    } else if (r.placement) {
                        const siblings = containers.find(c => c.id === container)?.actions ?? [];
                        const anchors = r.placement.with.filter(x => siblings.includes(x));
                        const lost = r.placement.with.filter(x => !siblings.includes(x));
                        if (lost.length) { warnings.push(`Placement "${r.placement.mode}" names ${lost.map(x => `"${x}"`).join(', ')}, not in ${container}`); }
                        if (anchors.length) {
                            placement = { mode: r.placement.mode, with: r.placement.mode === 'join' ? anchors : anchors.slice(0, 1) };
                        } else {
                            warnings.push(`No valid sibling for the "${r.placement.mode}" placement — appended in sequence instead`);
                        }
                    }
                    // No usable placement in the answer: the LLD's own branches and joins decide, and an action the step
                    // reads runs before it. Wiring is the tool's work, so neither needs another AI call.
                    if (!picked && !runAfter) {
                        const found = this.placementFor(definition, container, name, placement, r.stepRef);
                        if (found) { placement = found.placement; assumptions.push(found.note); }
                    }
                    if (placement?.mode === 'parallel') {
                        const t = String(definition.type ?? '').toLowerCase();
                        if (t === 'fail') { warnings.push(`A ${definition.type} activity should run after every branch, not in parallel (CPX-04)`); }
                        const v = writtenVariables(definition);
                        const clash = v.filter(x => branchWrites(def, container, placement!.with[0]).includes(x));
                        if (clash.length) { warnings.push(`Sets variable ${clash.join(', ')} that the parallel branch "${placement.with[0]}" also sets — race (CPX-03)`); }
                    }
                    // Dry run of the insert: the exact runAfter the canvas previews.
                    try {
                        const probe = clone(this.data.workflow);
                        const before = listContainers(probe.definition).find(c => c.id === container)?.actions ?? [];
                        const res = insertAction(probe, container, name, definition, runAfter, placement);
                        previewWiring = { [res.name]: res.runAfter };
                        for (const n of before) {
                            const was = findAction(def, n)?.action.runAfter;
                            const now = findAction(probe.definition, n)?.action.runAfter;
                            if (JSON.stringify(was ?? {}) !== JSON.stringify(now ?? {})) { previewWiring[n] = (now ?? {}) as Record<string, string[]>; }
                        }
                        // REF-ORDER: an action it reads that would not run before it at this place.
                        for (const o of outOfOrderReferences(probe.definition).filter(x => x.from === res.name)) {
                            warnings.push(`Reads "${o.name}", which is not on this step's runAfter path where it would be placed — place it after "${o.name}" or read another action (REF-ORDER)`);
                        }
                    } catch { /* preview only */ }
                }
            }
            const todos = unique([...findTodos(definition), ...r.todos]);
            out.push({
                id: `${requestId}-${i}`,
                kind,
                mode,
                name,
                targetAction,
                container,
                containerLabel: kind === 'trigger' ? 'Trigger' : (containers.find(c => c.id === container)?.label ?? container),
                runAfter,
                ...(placement ? { placement } : {}),
                ...(previewWiring ? { previewWiring } : {}),
                catalogId: entry?.id ?? r.catalogId,
                catalogTitle: entry?.title,
                tier: entry?.verification?.tier,
                grounded: !!entry,
                title: r.title || name,
                rationale: r.rationale,
                lldRef: r.lldRef,
                stepRef: r.stepRef,
                definition: definition as Recommendation['definition'],
                appSettings: unique([...findAppSettings(definition), ...r.appSettings]),
                connections: unique([...findConnections(definition), ...r.connections]),
                todos,
                assumptions,
                skillRules: r.skillRules,
                confidence: r.confidence,
                warnings,
                builtBy,
            });
        });
        return out;
    }

    /**
     * A recommendation with a corrected definition / placement, checked again from scratch. Undefined when the
     * correction does not leave fewer of the findings `counts` selects, or adds other warnings.
     */
    public corrected(lib: SkillsLibrary | undefined, rec: Recommendation, change: { definition: JsonObject; placement?: Placement }, counts: (warning: string) => boolean, extra: NormalizeExtras = {}): Recommendation | undefined {
        const raw: RawRecommendation = {
            kind: rec.kind, mode: rec.mode, name: rec.name, container: rec.container, catalogId: rec.catalogId, stepRef: rec.stepRef,
            title: rec.title, rationale: rec.rationale, lldRef: rec.lldRef, definition: change.definition,
            ...(rec.targetAction ? { targetAction: rec.targetAction } : {}),
            ...(change.placement ?? (rec.placement && rec.placement.mode !== 'first' ? rec.placement : undefined) ? { placement: (change.placement ?? rec.placement) as RawRecommendation['placement'] } : {}),
            appSettings: [], connections: [], todos: [], assumptions: rec.assumptions, skillRules: rec.skillRules, confidence: rec.confidence,
        };
        const again = this.normalizeRecommendations(lib, [raw], rec.id.replace(/-\d+$/, ''), { ...extra, factRefs: false })[0];
        if (!again) { return undefined; }
        const n = (r: Recommendation, f: (w: string) => boolean) => r.warnings.filter(f).length;
        if (n(again, counts) >= n(rec, counts) || n(again, w => !counts(w)) > n(rec, w => !counts(w))) { return undefined; }
        return { ...again, id: rec.id, builtBy: rec.builtBy, assumptions: [...new Set([...rec.assumptions, ...again.assumptions])] };
    }

    /**
     * The placement the tool can work out itself for a new action in `container`, or undefined when the given one
     * (or a plain append) is already right:
     *   1. the answer gave none and the LLD puts the step beside or after several built steps (placementHint);
     *   2. where the step would go, something it reads does not run before it — it is placed after what it reads.
     * A placement is only returned when, tried on a copy, no read is left out of order.
     */
    private placementFor(definition: JsonObject, container: string, name: string, given: Placement | undefined, stepRef: string | undefined): { placement: Placement; note: string } | undefined {
        const def = this.data.workflow.definition;
        const siblings = listContainers(def).find(c => c.id === container)?.actions ?? [];
        if (!siblings.length) { return undefined; }
        const known = new Set(outOfOrderReferences(def).map(x => `${x.from}|${x.name}`));
        /** Reads that would be out of order with this placement: of the new action, and any the insert would break. */
        const broken = (p: Placement | undefined): string[] | undefined => {
            try {
                const probe = clone(this.data.workflow);
                const res = insertAction(probe, container, name, definition, undefined, p);
                return outOfOrderReferences(probe.definition).filter(x => x.from === res.name || !known.has(`${x.from}|${x.name}`)).map(x => x.name);
            } catch { return undefined; }
        };
        const type = String(definition.type ?? '').toLowerCase();
        if (!given) {
            const hint = placementHint(this.outline, this.outline?.steps.find(s => s.id.toLowerCase() === stepRef?.toLowerCase())?.id, this.stepActions())?.placement;
            const fits = !!hint && hint.with.length > 0 && hint.with.every(x => siblings.includes(x))
                && (hint.mode === 'join' || (hint.mode === 'parallel' && type !== 'fail'));
            if (hint && fits && broken(hint)?.length === 0) {
                return { placement: hint, note: `Placed ${hint.mode === 'join' ? 'after' : 'in parallel with'} ${hint.with.map(x => `"${x}"`).join(' and ')} as the LLD's step order says` };
            }
        }
        const out = broken(given);
        if (!out?.length) { return undefined; }
        // The sibling in this container that is, or holds, each action read out of order.
        const holders = new Set<string>();
        for (const read of out) {
            let loc = findAction(def, read);
            while (loc && loc.containerId !== container) { loc = loc.containerId === ROOT ? undefined : findAction(def, loc.containerId.split('#')[0]); }
            if (!loc) { return undefined; }
            holders.add(loc.name);
        }
        const names = [...holders];
        const tries: Placement[] = [...names.map((n): Placement => ({ mode: 'after', with: [n] })), ...(names.length > 1 ? [{ mode: 'join', with: names } as Placement] : [])];
        const fit = tries.find(p => broken(p)?.length === 0);
        return fit ? { placement: fit, note: `Placed after ${fit.with.map(x => `"${x}"`).join(' and ')} by the tool: the step reads its result` } : undefined;
    }

    /**
     * Strict values, after the repair call: expressions that still have findings become <TODO:fix …>; their
     * warnings say so and the TODOs join the recommendation's list.
     */
    public applyStrictReferences(lib: SkillsLibrary | undefined, recs: Recommendation[]): void {
        for (const r of recs) {
            const def = r.definition as JsonObject;
            const own = { name: r.mode === 'update' && r.targetAction ? r.targetAction : r.name };
            const replaced = todoFindings(def, this.data.workflow, lib?.registry, own);
            if (!replaced.length) { continue; }
            r.warnings = [...r.warnings.filter(w => !replaced.includes(w)), ...replaced.map(strictNote)];
            r.todos = unique([...findTodos(def), ...r.todos]);
        }
    }

    public setPending(p: PendingRecommendation | undefined): void {
        this.data.pending = p;
        if (p?.feedback) { this.log('refined', 'Recommendation', p.feedback.slice(0, 300)); }
    }

    // ── Decisions on a recommendation ──────────────────────────────────────

    /**
     * Accepts recommendation `index` of the pending set. `edited` (from the UI) may replace the
     * definition JSON, the name or the container. Returns the final step name.
     */
    public accept(index: number, edited?: { definitionText?: string; name?: string; container?: string }): AcceptedStep {
        const p = this.data.pending;
        const rec = p?.recommendations[index];
        if (!p || !rec) { throw new Error('There is no recommendation to accept'); }
        let definition = rec.definition as JsonObject;
        let isEdited = false;
        if (edited?.definitionText !== undefined && edited.definitionText.trim() !== JSON.stringify(rec.definition, null, 2).trim()) {
            let parsed: unknown;
            try { parsed = JSON.parse(edited.definitionText); } catch (e) { throw new Error(`The edited JSON is not valid: ${(e as Error).message}`); }
            if (!isObject(parsed) || typeof parsed.type !== 'string') { throw new Error('The edited JSON must be an object with a "type"'); }
            definition = parsed;
            isEdited = true;
        }
        const name = edited?.name && edited.name.trim() && edited.name !== rec.name ? sanitizeName(edited.name) : rec.name;
        if (name !== rec.name) { isEdited = true; }
        const container = edited?.container && edited.container !== rec.container ? edited.container : rec.container;

        this.snapshot();
        const wf = this.data.workflow;
        let finalName = name;
        let containerId = container;
        const notes: string[] = [];
        const known = rec.kind === 'trigger' ? undefined : sameVariable(wf, definition);
        if (known) { (definition.typeProperties as JsonObject).variableName = known; }
        const declared = rec.kind === 'trigger' ? undefined : declareVariable(wf, definition);
        if (declared) { notes.push(`variable "${declared.name}" (${declared.type}) declared at the pipeline`); }
        if (rec.kind === 'trigger') {
            finalName = setTrigger(wf, name, definition);
            containerId = '';
        } else if (rec.mode === 'update' && rec.targetAction) {
            if (!updateAction(wf, rec.targetAction, definition)) { this.data.history.pop(); throw new Error(`"${rec.targetAction}" no longer exists`); }
            finalName = rec.targetAction;
        } else {
            const res = insertAction(wf, container || this.data.cursor, name, definition, rec.runAfter, rec.placement);
            this.data.insertAt = undefined;
            finalName = res.name;
            containerId = res.containerId;
            notes.push(...res.notes);
        }

        const step: AcceptedStep = {
            seq: ++this.data.seq,
            name: finalName,
            kind: rec.kind,
            mode: rec.mode,
            type: String(definition.type ?? ''),
            containerId,
            catalogId: rec.catalogId,
            tier: rec.tier,
            lldRef: rec.lldRef,
            stepRef: rec.stepRef,
            title: rec.title,
            rationale: rec.rationale,
            todos: unique([...findTodos(definition), ...rec.todos]),
            assumptions: rec.assumptions,
            source: p.source,
            edited: isEdited,
            at: Date.now(),
            ...(rec.skillRules.length ? { skillRules: rec.skillRules.slice(0, 20) } : {}),
            ...(rec.builtBy ? { builtBy: rec.builtBy } : {}),
        };
        this.data.steps.push(step);
        const implemented = this.markOutline(rec.kind, rec.stepRef, 'done');
        this.log('accepted', `${rec.kind === 'trigger' ? 'Trigger' : 'Action'} ${finalName}`,
            [index > 0 ? `alternative ${index}` : 'primary', rec.catalogId ? `catalog ${rec.catalogId}` : 'no catalog entry', isEdited ? 'edited before accepting' : '', ...notes].filter(Boolean).join('; '));

        // Container steps (Scope / If / Foreach / Until / Switch): the next step usually goes inside —
        // but only for a container an outline item asked for. An extra one (every item already decided)
        // leaves the cursor where it is, so extra steps can never nest one inside the other.
        if (rec.kind === 'action' && rec.mode === 'add' && isContainerType(step.type) && (implemented || !this.outline)) {
            this.data.cursor = finalName;
        }
        this.data.pending = undefined;
        this.data.lastAdded = finalName;
        this.data.saved = undefined;
        return step;
    }

    public skip(reason?: string): void {
        const rec = this.data.pending?.recommendations[0];
        // No recommendation because no catalog entry fits: the step the gap is about is the one skipped.
        const gapStep = !rec ? this.data.pending?.gap?.step : undefined;
        const subject = rec ? `${rec.kind === 'trigger' ? 'Trigger' : 'Step'} ${rec.stepRef ?? rec.name}` : gapStep ? (gapStep === 'TRIGGER' ? 'Trigger' : `Step ${gapStep}`) : 'Next step';
        if (rec) { this.markOutline(rec.kind, rec.stepRef ?? this.outline?.steps.find(s => s.status === 'pending')?.id, 'skipped'); }
        else if (gapStep) { this.markOutline(gapStep === 'TRIGGER' ? 'trigger' : 'action', gapStep === 'TRIGGER' ? undefined : gapStep, 'skipped'); }
        this.log('skipped', subject, reason?.trim() || undefined);
        this.data.pending = undefined;
    }

    /** Every outline item is decided but the AI named something no catalog entry fits: kept as a question, asked once per workflow. */
    public noteOpenEnd(workflow: string, reason: string): void {
        const qs = this.data.analysis?.openQuestions;
        if (!qs || qs.some(q => q.kind === 'gap' && q.workflow === workflow && !q.step)) { return; }
        let k = 1;
        while (qs.some(q => q.id === `E${k}`)) { k++; }
        qs.push({ id: `E${k}`, severity: 'MAJOR', kind: 'gap', workflow, question: `Every outline step of ${workflow} is decided, but no catalog entry fits what the AI says is left: ${reason.slice(0, 600)} Add it by hand if the design needs it.` });
    }

    /**
     * Every outline item is decided, but a failure would still leave the run Succeeded: the Fail steps that end those
     * paths are added to the outline (see failurePath.ts). Returns what was added.
     */
    public addFailureSteps(lib: SkillsLibrary): OutlineStep[] {
        const o = this.outline;
        if (!o || !o.steps.length || nextPendingStep(o)) { return []; }
        const added = failureSteps(lib, this.data.workflow, o, this.stepActions());
        if (added.length) {
            o.steps.push(...added);
            this.log('added', added.map(s => s.id).join(', '), 'outline steps: a failure would have left the run Succeeded (ERR-03)');
        }
        return added;
    }

    public dismiss(): void {
        if (this.data.pending) { this.log('dismissed', 'Recommendation', this.data.pending.recommendations[0]?.name); }
        this.data.pending = undefined;
    }

    public removeStep(name: string): void {
        this.snapshot();
        const wf = this.data.workflow;
        const isTrigger = name === triggerName(wf);
        const ok = isTrigger ? (removeTrigger(wf), true) : removeAction(wf, name);
        if (!ok) { this.data.history.pop(); throw new Error(`"${name}" not found`); }
        const step = [...this.data.steps].reverse().find(s => s.name === name);
        if (step) {
            this.markOutline(step.kind, step.stepRef, 'pending');
            this.data.steps = this.data.steps.filter(s => s !== step);
        } else if (isTrigger) {
            this.markOutline('trigger', undefined, 'pending');
        }
        if (!this.containers().some(c => c.id === this.data.cursor)) { this.data.cursor = defaultCursor(wf); }
        this.log('removed', name);
        this.data.saved = undefined;
    }

    /**
     * Removes several steps at once (a multi-selection on the canvas). A step inside a selected scope goes
     * with the scope. One Undo brings them all back. Returns the accepted steps that were removed.
     */
    public removeSteps(names: string[]): AcceptedStep[] {
        const removed: AcceptedStep[] = [];
        let count = 0;
        for (const n of [...new Set(names)]) {
            const wf = this.data.workflow;
            if (n !== triggerName(wf) && !findAction(wf.definition, n)) { continue; }
            const step = [...this.data.steps].reverse().find(s => s.name === n);
            this.removeStep(n);
            count++;
            if (step) { removed.push(step); }
        }
        // Each removal took its own snapshot: keep the first (the state before any of them).
        if (count > 1) { this.data.history.splice(this.data.history.length - (count - 1), count - 1); }
        return removed;
    }

    // ── Sticky notes (definition.metadata.notes, as the ADF Studio keeps them) ──

    /**
     * Creates a note (`id` undefined) or changes one: its text, colour, position or width. Returns the id.
     * Other entries under `metadata.notes`, and the rest of `metadata`, are left as they are.
     */
    public setNote(id: string | undefined, patch: { content?: string; color?: string; x?: number; y?: number; width?: number }): string {
        const finite = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : undefined);
        if (patch.content !== undefined && (typeof patch.content !== 'string' || patch.content.length > 5000)) { throw new Error('A note holds at most 5000 characters'); }
        if (patch.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(patch.color)) { throw new Error('The note colour must be like #FFFBCC'); }
        const wf = this.data.workflow;
        const existing = id ? notesOf(wf.definition)[id] : undefined;
        if (id && !existing) { throw new Error('That note no longer exists'); }
        const noteId = id ?? `note-${randomBytes(4).toString('hex')}`;
        const base: Note = existing ?? { content: '', color: DEFAULT_NOTE_COLOR, metadata: { position: { x: 0, y: 0 }, width: DEFAULT_NOTE_SIZE.width, height: DEFAULT_NOTE_SIZE.height } };
        const next: Note = {
            content: patch.content ?? base.content,
            color: patch.color ?? base.color,
            metadata: {
                position: { x: finite(patch.x, -100000, 100000) ?? base.metadata.position.x, y: finite(patch.y, -100000, 100000) ?? base.metadata.position.y },
                width: finite(patch.width, 120, 1200) ?? base.metadata.width,
                height: base.metadata.height,
            },
        };
        this.snapshot();
        const def = wf.definition;
        const meta = isObject(def.metadata) ? def.metadata : (def.metadata = {});
        const notes = isObject(meta.notes) ? meta.notes : (meta.notes = {});
        notes[noteId] = next as unknown as JsonObject;
        this.data.saved = undefined;
        if (!id) { this.log('added', `Note ${noteId}`, 'sticky note'); }
        return noteId;
    }

    public removeNote(id: string): void {
        const def = this.data.workflow.definition;
        const meta = isObject(def.metadata) ? def.metadata : undefined;
        const notes = meta && isObject(meta.notes) ? meta.notes : undefined;
        if (!meta || !notes || !(id in notes)) { throw new Error('That note no longer exists'); }
        this.snapshot();
        delete notes[id];
        // Leave no empty shells behind in workflow.json.
        if (!Object.keys(notes).length) { delete meta.notes; }
        if (!Object.keys(meta).length) { delete def.metadata; }
        this.data.saved = undefined;
        this.log('removed', `Note ${id}`);
    }

    /**
     * Drag and drop on the canvas: moves a step (with its inner steps) to a connector — first in a
     * container, right after a step, or in parallel with a step. The steps that followed it close the
     * gap. Throws when the place is not valid; the workflow stays as it was.
     */
    public moveStep(name: string, at: InsertAtView): void {
        if (name === triggerName(this.data.workflow)) { throw new Error('The trigger cannot be moved'); }
        const c = this.containers().find(x => x.id === at.container);
        if (!c) { throw new Error('That place on the canvas no longer exists'); }
        if (at.mode !== 'first' && !(at.anchor && c.actions.includes(at.anchor))) { throw new Error('That place on the canvas no longer exists'); }
        const wf = clone(this.data.workflow);
        const res = moveAction(wf, name, at.container, { mode: at.mode, with: at.mode === 'first' ? [] : [at.anchor!] });
        if (!res) { throw new Error(`"${name}" cannot be moved there`); }
        const dup = duplicateNames(wf.definition);
        if (dup.length) { throw new Error(`Names must be unique across the workflow — used twice: ${dup.slice(0, 5).join(', ')}`); }
        this.snapshot();
        this.data.workflow = wf;
        for (const s of this.data.steps) { if (s.name === name) { s.containerId = res.containerId; } }
        this.data.cursor = this.containers().some(x => x.id === res.containerId) ? res.containerId : defaultCursor(wf);
        this.data.insertAt = undefined;
        this.data.lastAdded = name;
        this.data.saved = undefined;
        this.log('edited', name, `moved to ${this.containers().find(x => x.id === res.containerId)?.label ?? res.containerId}`);
    }

    /**
     * What ADF Studio edits on the pipeline itself: parameters, variables, concurrency, description and
     * annotations. Only the keys given change, as one undoable edit; the activities and a pending
     * recommendation stay as they are.
     */
    public editPipeline(patch: PipelinePatch): void {
        const def = clone(this.data.workflow.definition);
        const set = (key: string, value: Json | undefined) => { if (value === undefined) { delete def[key]; } else { def[key] = value; } };
        const declared = (what: 'parameter' | 'variable', list: unknown, types: readonly string[]): JsonObject => {
            if (!Array.isArray(list)) { throw new Error(`The ${what}s must be a list`); }
            const old = isObject(def[`${what}s`]) ? def[`${what}s`] as JsonObject : {};
            const out: JsonObject = {};
            const seen = new Set<string>();
            for (const x of list as PipelineDeclaration[]) {
                const name = String(x?.name ?? '').trim();
                if (!/^[A-Za-z_][A-Za-z0-9_]{0,259}$/.test(name)) { throw new Error(`"${name}" is not a valid ${what} name: letters, digits and _, not starting with a digit`); }
                if (seen.has(name.toLowerCase())) { throw new Error(`There are two ${what}s named "${name}"`); }
                seen.add(name.toLowerCase());
                // A type the pipeline already has stays, however it is spelled.
                const had = isObject(old[name]) ? String((old[name] as JsonObject).type ?? '') : '';
                const given = String(x.type ?? '');
                const type = had && had.toLowerCase() === given.toLowerCase() ? had : types.find(t => t.toLowerCase() === given.toLowerCase());
                if (!type) { throw new Error(`"${name}" needs one of the types ${types.join(', ')}`); }
                const { type: _t, defaultValue: _d, ...rest } = isObject(old[name]) ? old[name] as JsonObject : {};
                void _t; void _d;
                out[name] = { type, ...(x.defaultValue !== undefined && x.defaultValue !== '' ? { defaultValue: clone(x.defaultValue) } : {}), ...rest };
            }
            return out;
        };
        if (patch.parameters !== undefined) { set('parameters', declared('parameter', patch.parameters, PARAMETER_TYPES)); }
        if (patch.variables !== undefined) { set('variables', declared('variable', patch.variables, VARIABLE_TYPES)); }
        if (patch.concurrency !== undefined) {
            const n = patch.concurrency;
            if (n !== null && !(Number.isInteger(n) && n >= 1)) { throw new Error('Concurrency is a whole number, 1 or more'); }
            set('concurrency', n ?? undefined);
        }
        if (patch.description !== undefined) { set('description', String(patch.description).trim().slice(0, 5000) || undefined); }
        if (patch.annotations !== undefined) {
            const list = (Array.isArray(patch.annotations) ? patch.annotations : []).map(x => String(x).trim()).filter(Boolean);
            set('annotations', list.length ? [...new Set(list)] : undefined);
        }
        if (JSON.stringify(def) === JSON.stringify(this.data.workflow.definition)) { return; }
        this.snapshot();
        this.data.workflow = { ...this.data.workflow, definition: def };
        this.data.saved = undefined;
        this.log('edited', 'Pipeline', `${Object.keys(patch).join(', ')} changed by hand`);
    }

    // ── Hand edits (inspector, judges card, workflow.json tab, canvas slot) ──

    /**
     * Replaces a trigger's or action's definition with the user's JSON, optionally renaming it (every
     * runAfter and expression reference follows). A definition without runAfter keeps the current
     * wiring; a container without actions/else/cases/default keeps its children. Nothing changes
     * when the JSON is invalid.
     */
    public editNode(name: string, definitionText: string, newName?: string): NodeChange {
        const wf = clone(this.data.workflow);
        const isTrigger = name === triggerName(wf);
        const loc = isTrigger ? undefined : findAction(wf.definition, name);
        if (!isTrigger && !loc) { throw new Error(`"${name}" is no longer in the workflow`); }
        let parsed: unknown;
        try { parsed = JSON.parse(definitionText); } catch (e) { throw new Error(`The JSON is not valid: ${(e as Error).message}`); }
        // { "Name": { "type": … } } — e.g. copied from the designer's code view.
        if (isObject(parsed) && typeof parsed.type !== 'string') {
            const keys = Object.keys(parsed);
            const inner = keys.length === 1 ? parsed[keys[0]] : undefined;
            if (isObject(inner) && typeof inner.type === 'string') {
                if (!newName || newName === name) { newName = keys[0]; }
                parsed = inner;
            }
        }
        if (!isObject(parsed) || typeof parsed.type !== 'string') { throw new Error('The JSON must be an object with a "type"'); }
        const def = parsed;
        const before = clone(isTrigger ? triggersOf(wf.definition)[name] as JsonObject : loc!.action);
        const target = newName?.trim() || name;

        let finalName = name;
        if (isTrigger) {
            finalName = setTrigger(wf, target, def);
        } else {
            if ('runAfter' in def) {
                if (!isObject(def.runAfter)) { throw new Error('"runAfter" must be an object'); }
                const unknown = Object.keys(def.runAfter).filter(k => k === name || !(k in loc!.siblings));
                if (unknown.length) { throw new Error(`runAfter names ${unknown.map(k => `"${k}"`).join(', ')} — not another action in the same container`); }
            }
            if (target !== name) { finalName = renameAction(wf, name, target); }
            const cur = findAction(wf.definition, finalName)!;
            const next = clone(def);
            if (!('runAfter' in def)) { next.runAfter = cur.action.runAfter ?? {}; }
            for (const k of ['actions', 'else', 'cases', 'default']) {
                if (next[k] === undefined && cur.action[k] !== undefined) { next[k] = cur.action[k]; }
            }
            cur.siblings[finalName] = orderKeys(next);
        }
        const dup = duplicateNames(wf.definition);
        if (dup.length) { throw new Error(`Names must be unique across the workflow — used twice: ${dup.slice(0, 5).join(', ')}`); }

        this.snapshot();
        this.data.workflow = wf;
        const renamed = finalName !== name;
        if (renamed) { this.followRename(name, finalName); }
        const after = isTrigger ? triggersOf(wf.definition)[finalName] as JsonObject : findAction(wf.definition, finalName)!.action;
        const step = [...this.data.steps].reverse().find(s => s.name === finalName);
        if (step) { this.markEdited(step, before, after); }
        if (renamed && this.data.pending && !this.data.pending.done) { this.data.pending = undefined; }
        this.data.saved = undefined;
        this.log('edited', `${isTrigger ? 'Trigger' : 'Action'} ${finalName}`, renamed ? `renamed from ${name}` : 'JSON edited by hand');
        return { name: finalName, kind: isTrigger ? 'trigger' : 'action', before: ownShape(before), after: ownShape(after), step, ...(renamed ? { renamedFrom: name } : {}) };
    }

    /**
     * Adds actions pasted as JSON into a container (runAfter wired like a recommended step unless the
     * JSON names siblings), or sets the trigger when `containerId` is "$trigger".
     */
    public addNodes(containerId: string, text: string, name?: string): NodeChange[] {
        const nodes = parseNodesText(text, name);
        const wf = clone(this.data.workflow);
        const added: Array<{ name: string; kind: 'trigger' | 'action'; containerId: string; def: JsonObject }> = [];
        if (containerId === '$trigger') {
            if (nodes.length !== 1) { throw new Error('Paste exactly one trigger'); }
            added.push({ name: setTrigger(wf, nodes[0].name, nodes[0].definition), kind: 'trigger', containerId: '', def: nodes[0].definition });
        } else {
            const cid = this.containers().some(c => c.id === containerId) ? containerId : this.data.cursor;
            const picked = this.pickedPlacement();
            const here = picked && picked.container === cid ? picked.placement : undefined;
            let anchor = here;
            for (const n of nodes) {
                const ra = isObject(n.definition.runAfter) && Object.keys(n.definition.runAfter).length ? n.definition.runAfter : undefined;
                const res = insertAction(wf, cid, n.name, n.definition, ra, ra ? undefined : anchor);
                // Several pasted steps: the next one follows the one just added (a sequence), not the same anchor again.
                if (anchor) { anchor = { mode: 'after', with: [res.name] }; }
                added.push({ name: res.name, kind: 'action', containerId: res.containerId, def: n.definition });
            }
        }
        const dup = duplicateNames(wf.definition);
        if (dup.length) { throw new Error(`Names must be unique across the workflow — used twice: ${dup.slice(0, 5).join(', ')}`); }

        this.snapshot();
        this.data.workflow = wf;
        const out: NodeChange[] = [];
        for (const a of added) {
            const step = this.userStep(a.name, a.kind, a.def, a.containerId);
            if (a.kind === 'trigger') {
                this.data.steps = this.data.steps.filter(s => s.kind !== 'trigger');
                this.markOutline('trigger', undefined, 'done');
            }
            this.data.steps.push(step);
            out.push({ name: a.name, kind: a.kind, after: ownShape(a.def), step });
        }
        this.data.lastAdded = added[added.length - 1]?.name;
        this.data.insertAt = undefined;
        this.data.saved = undefined;
        this.log('added', added.map(a => a.name).join(', '), 'from JSON');
        return out;
    }

    /**
     * Replaces the whole workflow with pasted workflow.json. Accepted steps follow their action by
     * name; an action that disappeared while one of the same type (and operation) appeared counts as
     * renamed. Returns what changed, for the learning loop.
     */
    public replaceWorkflow(text: string): WorkflowChanges {
        const next = parseWorkflowText(text, this.data.workflow.kind);
        const prev = nodesOf(this.data.workflow);
        const now = nodesOf(next);
        const same = (a: JsonObject, b: JsonObject) => JSON.stringify(orderKeys(ownShape(a))) === JSON.stringify(orderKeys(ownShape(b)));
        const sig = (n: { kind: string; node: JsonObject }) => `${n.kind}|${String(n.node.type ?? '').toLowerCase()}|${operationIdOf(n.node)}`;
        const gone = [...prev.keys()].filter(n => !now.has(n));
        const fresh = [...now.keys()].filter(n => !prev.has(n));
        const renames = new Map<string, string>();
        for (const old of gone) {
            const o = prev.get(old)!;
            // The one trigger is the same node whatever its name; actions pair by type + operation.
            const match = fresh.find(n => !Array.from(renames.values()).includes(n) && (o.kind === 'trigger' ? now.get(n)!.kind === 'trigger' : sig(now.get(n)!) === sig(o)));
            if (match) { renames.set(old, match); }
        }

        const changes: WorkflowChanges = { changed: [], removed: [], added: [] };
        this.snapshot();
        const steps: AcceptedStep[] = [];
        for (const step of this.data.steps) {
            const oldName = step.name;
            const newName = now.has(oldName) ? oldName : renames.get(oldName);
            const was = prev.get(oldName);
            if (!newName) { changes.removed.push({ name: oldName, kind: step.kind, before: was && ownShape(was.node), step }); continue; }
            const node = now.get(newName)!.node;
            const renamed = newName !== oldName;
            step.name = newName;
            if (was && (!same(was.node, node) || renamed)) {
                this.markEdited(step, was.node, node);
                changes.changed.push({ name: newName, kind: step.kind, before: ownShape(was.node), after: ownShape(node), step, ...(renamed ? { renamedFrom: oldName } : {}) });
            }
            steps.push(step);
        }
        const stepNames = new Set(steps.map(s => s.name));
        // Skeleton actions (no accepted step) that changed or went away.
        for (const [n, p] of prev) {
            if (this.data.steps.some(s => s.name === n) || stepNames.has(renames.get(n) ?? n)) { continue; }
            const target = now.get(renames.get(n) ?? n);
            if (!target) { changes.removed.push({ name: n, kind: p.kind, before: ownShape(p.node) }); }
            else if (!same(p.node, target.node)) { changes.changed.push({ name: renames.get(n) ?? n, kind: p.kind, before: ownShape(p.node), after: ownShape(target.node), ...(renames.has(n) ? { renamedFrom: n } : {}) }); }
        }
        const renamedTo = new Set(renames.values());
        for (const n of fresh) {
            if (renamedTo.has(n)) { continue; }
            const x = now.get(n)!;
            const loc = x.kind === 'action' ? findAction(next.definition, n) : undefined;
            const step = this.userStep(n, x.kind, x.node, loc?.containerId ?? '');
            steps.push(step);
            changes.added.push({ name: n, kind: x.kind, after: ownShape(x.node), step });
        }

        this.data.workflow = next;
        this.data.steps = steps;
        if (!this.containers().some(c => c.id === this.data.cursor)) { this.data.cursor = defaultCursor(next); }
        this.data.pending = undefined;
        this.data.lastAdded = undefined;
        this.data.saved = undefined;
        this.log('replaced', 'pipeline JSON', `${changes.changed.length} changed, ${changes.removed.length} removed, ${changes.added.length} added`);
        return changes;
    }

    private userStep(name: string, kind: 'trigger' | 'action', def: JsonObject, containerId: string): AcceptedStep {
        return {
            seq: ++this.data.seq, name, kind, mode: 'add', type: String(def.type ?? ''), containerId, title: name,
            rationale: 'Added from JSON by the user', todos: findTodos(def), assumptions: [], source: 'user', edited: false, at: Date.now(),
        };
    }

    private markEdited(step: AcceptedStep, before: JsonObject, after: JsonObject): void {
        const oldPlaceholders = new Set(findTodos(before));
        step.edited = true;
        step.type = String(after.type ?? step.type);
        step.todos = unique([...findTodos(ownShape(after)), ...step.todos.filter(t => !oldPlaceholders.has(t))]);
    }

    /** Keeps steps, the cursor and the last-added marker on a renamed action. */
    private followRename(from: string, to: string): void {
        for (const s of this.data.steps) { if (s.name === from) { s.name = to; } }
        const c = this.data.cursor;
        if (c === from || c.startsWith(`${from}#`)) { this.data.cursor = to + c.slice(from.length); }
        if (this.data.lastAdded === from) { this.data.lastAdded = to; }
    }

    public undo(): boolean {
        const snap = this.data.history.pop();
        if (!snap) { return false; }
        (this.data.redo ??= []).push(this.capture());
        this.restore(snap);
        this.log('undone', 'Last change');
        return true;
    }

    /** Brings back the change the last Undo reverted. */
    public redo(): boolean {
        const snap = this.data.redo?.pop();
        if (!snap) { return false; }
        this.data.history.push(this.capture());
        this.restore(snap);
        this.log('replaced', 'Redo', 'Last undone change');
        return true;
    }

    private restore(snap: Snapshot): void {
        this.data.workflow = snap.workflow;
        this.data.steps = snap.steps;
        this.data.cursor = snap.cursor;
        this.data.lastAdded = snap.lastAdded;
        if (snap.outline && this.data.analysis && this.data.activeWorkflowIndex >= 0) {
            this.data.analysis.workflows[this.data.activeWorkflowIndex] = snap.outline;
        }
        this.data.pending = undefined;
        this.data.saved = undefined;
    }

    private capture(): Snapshot {
        return {
            workflow: clone(this.data.workflow),
            steps: clone(this.data.steps),
            cursor: this.data.cursor,
            outline: this.outline ? clone(this.outline) : undefined,
            lastAdded: this.data.lastAdded,
        };
    }

    private snapshot(): void {
        this.data.history.push(this.capture());
        this.data.redo = [];
        if (this.data.history.length > MAX_HISTORY) { this.data.history.shift(); }
    }

    /** Marks the outline item a step implements. True when an open (pending) item was decided by it. */
    private markOutline(kind: 'trigger' | 'action', stepRef: string | undefined, status: 'done' | 'skipped' | 'pending'): boolean {
        const o = this.outline;
        if (!o) { return false; }
        if (kind === 'trigger' || stepRef?.toUpperCase() === 'TRIGGER') {
            const was = o.trigger.status;
            o.trigger.status = status;
            // Built again after an LLD change: the change marker has been dealt with.
            if (status !== 'pending' && o.stale?.endsWith('the trigger changed')) { delete o.stale; }
            return was === 'pending';
        }
        const s = stepRef ? o.steps.find(x => x.id.toLowerCase() === stepRef.toLowerCase()) : undefined;
        if (s) {
            const was = s.status;
            s.status = status;
            if (status !== 'pending') { delete s.stale; }
            return was === 'pending';
        }
        if (status !== 'pending') {
            // No (valid) stepRef: the step implements the next pending outline item.
            const next = o.steps.find(x => x.status === 'pending');
            if (next) { next.status = status; return true; }
        }
        return false;
    }

    /**
     * Why the workflow is complete without asking the AI, or undefined: there is an outline, the
     * trigger is built, every outline item is decided and every catch scope holds its error handling.
     */
    public outlineFinished(): string | undefined {
        const o = this.outline;
        if (!o || o.trigger.status === 'pending' || !triggerName(this.data.workflow)) { return undefined; }
        if (o.steps.some(s => s.status === 'pending')) { return undefined; }
        const def = this.data.workflow.definition;
        if (!errorHandlingComplete(def)) { return undefined; }
        return `Every outline item is decided (${o.steps.length} step${o.steps.length === 1 ? '' : 's'}) and the error handling is in place (${catchScopes(def).join(', ')}) — nothing is left to add.`;
    }

    public log(action: DecisionEntry['action'], subject: string, detail?: string): void {
        this.data.decisions.push({ at: Date.now(), action, subject, detail });
        if (this.data.decisions.length > 300) { this.data.decisions.shift(); }
    }

    public workflowText(): string {
        return serializeWorkflow(this.data.workflow);
    }
}

/** Variables written by the branch `anchor` belongs to: the anchor and every sibling chained after it. */
function branchWrites(def: JsonObject, containerId: string, anchor: string): string[] {
    const c = listContainers(def).find(x => x.id === containerId);
    const loc = findAction(def, anchor);
    if (!c || !loc) { return []; }
    const siblings = loc.siblings;
    const branch = c.actions.filter(n => n === anchor || ancestorsOf(siblings, n).has(anchor));
    return [...new Set(branch.flatMap(n => writtenVariables(siblings[n])))];
}

export function safeFolderName(s: string): string {
    return String(s ?? '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/^\.+/, '').slice(0, 100);
}

function unique(xs: string[]): string[] {
    return Array.from(new Set(xs.filter(Boolean)));
}
