/**
 * Loads the governed integration skills (the folder that contains `adf-catalog/`) and
 * answers the questions the builder and the Copilot agent ask of them:
 *   - catalog entries (exact codeView shapes, parameters, standards, verification tier)
 *   - skill rules (must / mustNot / should), decision tables and checklists from assets/rules.json
 *   - the evidence registry (governance-grounding/assets/verified-registry.json) used by validation
 *
 * Pure Node — no `vscode` import — so it can be unit tested against the real skills folder.
 * The skills are READ-ONLY: nothing here ever writes into the skills folder.
 */
import * as fs from 'fs';
import * as path from 'path';
import { SOFT_WEIGHT, Vocabulary, extraCovered, identifierParts, queryExtras, tokenize } from '../shared/retrieval';

export { tokenize };

export type Tier = 'verifiedInRepo' | 'coreWdl' | 'documentedUnverified' | 'skillGuidance' | string;

export interface CatalogIndexEntry {
    id: string;
    kind: string;
    title: string;
    file: string;
    tags: string[];
    profiles: string[];
    tier: Tier;
    skills: string[];
}

export interface CatalogEntry {
    id: string;
    kind: string;
    title: string;
    summary?: string;
    tags?: string[];
    profiles?: string[];
    verification?: { tier?: Tier; evidence?: string[]; verifyBeforeUse?: boolean };
    skills?: string[];
    related?: string[];
    about?: Record<string, unknown>;
    parameters?: Array<Record<string, unknown>>;
    settings?: { applicable?: string[]; projectDefaults?: Record<string, unknown>; designerSections?: string[] };
    codeView?: unknown;
    codeViewNote?: string;
    examples?: Array<{ id?: string; title?: string; profile?: string; code?: unknown; notes?: string }>;
    standards?: string[];
    projectStandard?: string;
    signature?: string;
    returns?: string;
    example?: string;
    pitfalls?: string[];
    rows?: unknown[];
    [key: string]: unknown;
}

export interface SkillRule { id: string; level: string; text: string; appliesTo?: unknown; profiles?: string[] }
export interface DecisionTable { id: string; title?: string; rows?: Array<Record<string, unknown>> }

export interface SkillRules {
    name: string;
    title?: string;
    description?: string;
    summary?: string;
    status?: string;
    phase?: string;
    profiles?: string[];
    whenToUse?: string[];
    loadFirst?: string[];
    related?: string[];
    next?: string[];
    contract?: { provides?: string[]; modes?: string[]; entrypoint?: string };
    rules?: SkillRule[];
    decisionTables?: DecisionTable[];
    checklist?: Array<{ id: string; text: string }>;
    procedure?: unknown[];
    [key: string]: unknown;
}

export interface VerifiedRegistry {
    actionTypes?: { verifiedInRepo?: string[]; coreWdl?: string[]; documentedUnverified?: string[] };
    triggerTypes?: { verifiedInRepo?: string[]; coreWdl?: string[]; documentedUnverified?: string[] };
    linkedServiceTypes?: { verifiedInRepo?: string[]; coreWdl?: string[]; documentedUnverified?: string[] };
    datasetTypes?: { verifiedInRepo?: string[]; coreWdl?: string[]; documentedUnverified?: string[] };
    serviceProviderOperations?: {
        verifiedInRepo?: Array<{ serviceProviderId: string; operationId: string }>;
        documentedUnverified?: Array<{ serviceProviderId: string; operationId: string }>;
    };
    liquidKinds?: { verifiedInRepo?: string[]; documentedUnverified?: string[] };
    expressionFunctions?: { coreWdl?: string[] };
}

export type SkillsSource = 'setting' | 'workspace' | 'bundled' | 'managed';

export interface SkillsSummary {
    ok: boolean;
    root: string;
    source: SkillsSource;
    version: string;
    skillCount: number;
    entryCount: number;
    triggerCount: number;
    actionCount: number;
    error?: string;
}

const MAX_FILE_BYTES = 8 * 1024 * 1024;

function readJson<T>(file: string): T {
    const stat = fs.statSync(file);
    if (stat.size > MAX_FILE_BYTES) { throw new Error(`${path.basename(file)} is larger than 8 MB`); }
    // Strip a UTF-8 BOM — PowerShell-generated JSON often carries one.
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) as T;
}

/** True when `dir` looks like a skills folder (has the catalog index). */
export function isSkillsFolder(dir: string): boolean {
    try {
        return fs.statSync(path.join(dir, 'adf-catalog', 'assets', 'index.json')).isFile();
    } catch {
        return false;
    }
}

/** Candidate skills folders inside a workspace folder, most authoritative first. */
export function workspaceSkillsCandidates(workspaceRoot: string): string[] {
    return [
        path.join(workspaceRoot, '.github', 'skills'),          // governed, synced copy in a project repo
        path.join(workspaceRoot, 'adf-skills', 'skills'),       // the central skills repo
        path.join(workspaceRoot, 'skills'),
        path.join(workspaceRoot, '.claude', 'skills'),
    ];
}

/** One searchable field of a catalog entry: its weight, exact tokens and identifier parts. */
interface SearchField { weight: number; exact: Set<string>; parts: Set<string> }

/** A read of the skills, reported to the live usage tracker. */
export interface SkillUseEvent { skill: string; file: string; item?: string; purpose: string }

const CATALOG_SKILL = 'adf-catalog';
const REGISTRY_FILE = 'governance-grounding/assets/verified-registry.json';
const ASSETS_FILE = 'standards-shared-assets/assets/assets.json';

/** A reusable asset the team already runs (logger, crypto API, lookup service, …) — names only, no secrets. */
export interface SharedAsset {
    id: string;
    title: string;
    kind?: string;
    summary?: string;
    status?: string;
    provides?: string[];
    invocation?: { type?: string; method?: string; uriSetting?: string; authentication?: { type?: string; secretSettings?: string[] }; [k: string]: unknown };
    settings?: string[];
    secretSettings?: string[];
    notes?: string[];
}

// How a rule and a decision table look in a prompt. Used to write them and, by the learning gate, to find
// them again in a finished prompt (learning/promptBudget.ts): one format, so the check cannot go blind.
export const ruleLine = (r: { id: string; level: string; text: string }): string => `- ${r.id} [${r.level}] ${r.text}`;
export const tableLine = (dt: { id: string; title?: string }): string => `Decision table ${dt.id}${dt.title ? ` (${dt.title})` : ''}:`;
export const tableRowLine = (row: Record<string, unknown>): string => `  - ${Object.entries(row).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('; ')}`;

export class SkillsLibrary {
    private readonly entries = new Map<string, CatalogEntry>();
    /** entry id -> catalog file, relative to the skills root (for the usage tracker). */
    private readonly entryFiles = new Map<string, string>();
    /** Receives every read of the skills (set by the controller; no-op in tests). */
    public onUse: (e: SkillUseEvent) => void = () => undefined;
    private readonly skills = new Map<string, SkillRules>();
    private indexEntries: CatalogIndexEntry[] = [];
    private registryData: VerifiedRegistry | undefined;
    private assets: SharedAsset[] = [];
    private profileCache: ProfileDef[] | undefined;
    public version = 'unknown';

    private constructor(public readonly root: string, public readonly source: SkillsSource) {}

    /** Loads a skills folder. Throws with a readable message when the folder is not a skills folder. */
    public static load(root: string, source: SkillsSource): SkillsLibrary {
        if (!isSkillsFolder(root)) {
            throw new Error(`"${root}" is not a skills folder (adf-catalog/assets/index.json not found)`);
        }
        const lib = new SkillsLibrary(root, source);
        const catalogDir = path.join(root, 'adf-catalog', 'assets');
        const index = readJson<{ skillsVersion?: string; files?: Record<string, string>; entries?: CatalogIndexEntry[] }>(path.join(catalogDir, 'index.json'));
        lib.version = typeof index.skillsVersion === 'string' ? index.skillsVersion : 'unknown';
        lib.indexEntries = Array.isArray(index.entries) ? index.entries : [];

        // Catalog files: prefer the list in index.json, else every catalog/*.json.
        const files = new Set<string>(Object.values(index.files ?? {}));
        if (files.size === 0) {
            const dir = path.join(catalogDir, 'catalog');
            for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
                if (f.endsWith('.json')) { files.add(`catalog/${f}`); }
            }
        }
        for (const rel of files) {
            const file = path.join(catalogDir, rel);
            if (!fs.existsSync(file)) { continue; }
            const data = readJson<{ entries?: CatalogEntry[] }>(file);
            for (const e of data.entries ?? []) {
                if (e && typeof e.id === 'string') {
                    lib.entries.set(e.id, e);
                    lib.entryFiles.set(e.id, `${CATALOG_SKILL}/assets/${rel}`);
                }
            }
        }

        // Skills: every <skill>/assets/rules.json (the single source of truth since 3.0.0).
        for (const name of fs.readdirSync(root)) {
            const rulesFile = path.join(root, name, 'assets', 'rules.json');
            if (!fs.existsSync(rulesFile)) { continue; }
            try {
                const rules = readJson<SkillRules>(rulesFile);
                lib.skills.set(rules.name || name, { ...rules, name: rules.name || name });
            } catch {
                // A malformed skill must not take the whole library down; it is simply not offered.
            }
        }

        const registryFile = path.join(root, 'governance-grounding', 'assets', 'verified-registry.json');
        if (fs.existsSync(registryFile)) {
            try { lib.registryData = readJson<VerifiedRegistry>(registryFile); } catch { /* validation falls back to warnings */ }
        }
        const assetsFile = path.join(root, ...ASSETS_FILE.split('/'));
        if (fs.existsSync(assetsFile)) {
            try {
                const data = readJson<{ assets?: SharedAsset[] }>(assetsFile);
                lib.assets = (Array.isArray(data.assets) ? data.assets : []).filter(a => a && typeof a.id === 'string' && typeof a.title === 'string');
            } catch { /* no shared assets: components are asked about instead */ }
        }
        return lib;
    }

    /** Reusable assets from standards-shared-assets (names and how they are called; never secret values). */
    public sharedAssets(purpose?: string): SharedAsset[] {
        if (purpose && this.assets.length) { this.onUse({ skill: 'standards-shared-assets', file: ASSETS_FILE, item: `${this.assets.length} assets`, purpose }); }
        return this.assets;
    }

    /**
     * What the skills already know about shared components, one line each: HTTP endpoints from the
     * catalog (common logger, …) and the shared-asset registry. The analyzer matches the components
     * a design mentions against this list and asks only about the rest.
     */
    public knownComponentsText(): string {
        const lines: string[] = [];
        for (const e of this.entriesOfKind('httpEndpoint')) {
            this.useEntry(e.id, 'known components → prompt');
            lines.push(`${e.id} | ${e.title}${e.summary ? ` — ${String(e.summary).slice(0, 200)}` : ''}`);
        }
        for (const p of this.entriesOfKind('pattern')) {
            if (!/logger|log|token|auth|lookup|error|retry/i.test(`${p.id} ${p.title}`)) { continue; }
            this.useEntry(p.id, 'known components → prompt');
            lines.push(`${p.id} | ${p.title}`);
        }
        for (const a of this.sharedAssets('known components → prompt')) {
            const inv = a.invocation;
            const how = inv ? [inv.type, inv.method, inv.uriSetting ? `URL setting ${inv.uriSetting}` : '', inv.authentication?.type ? `auth ${inv.authentication.type}` : ''].filter(Boolean).join(' ') : '';
            lines.push(`${a.id} | ${a.title}${a.summary ? ` — ${a.summary.slice(0, 200)}` : ''}${how ? ` [${how}]` : ''}${a.status && a.status !== 'verified' ? ` (${a.status})` : ''}`);
        }
        return lines.join('\n');
    }

    public get registry(): VerifiedRegistry | undefined {
        if (this.registryData) { this.onUse({ skill: 'governance-grounding', file: REGISTRY_FILE, purpose: 'evidence registry (checks)' }); }
        return this.registryData;
    }

    /** Catalog file (relative to the skills root) that holds an entry. */
    public entryFile(id: string): string | undefined {
        return this.entryFiles.get(id);
    }

    private useEntry(id: string, purpose: string): void {
        const file = this.entryFiles.get(id);
        if (file) { this.onUse({ skill: CATALOG_SKILL, file, item: id, purpose }); }
    }

    private useRules(name: string, item: string, purpose: string): void {
        this.onUse({ skill: name, file: `${name}/assets/rules.json`, item, purpose });
    }

    public summary(): SkillsSummary {
        let triggers = 0, actions = 0;
        for (const e of this.entries.values()) {
            if (e.kind === 'trigger') { triggers++; }
            else if (e.kind === 'action' || e.kind === 'connectorOperation') { actions++; }
        }
        return {
            ok: true,
            root: this.root,
            source: this.source,
            version: this.version,
            skillCount: this.skills.size,
            entryCount: this.entries.size,
            triggerCount: triggers,
            actionCount: actions,
        };
    }

    /** Looks an entry up; pass `purpose` to report the read to the usage tracker. */
    public getEntry(id: string, purpose?: string): CatalogEntry | undefined {
        const e = this.entries.get(id);
        if (e && purpose) { this.useEntry(id, purpose); }
        return e;
    }

    public getSkill(name: string): SkillRules | undefined {
        return this.skills.get(name);
    }

    public skillNames(): string[] {
        return Array.from(this.skills.keys()).sort();
    }

    public listSkills(): Array<{ name: string; title: string; phase: string; status: string }> {
        return this.skillNames().map(n => {
            const s = this.skills.get(n)!;
            return { name: n, title: String(s.title ?? ''), phase: String(s.phase ?? ''), status: String(s.status ?? '') };
        });
    }

    public entriesOfKind(...kinds: string[]): CatalogEntry[] {
        const set = new Set(kinds);
        return Array.from(this.entries.values()).filter(e => set.has(e.kind));
    }

    public tierOf(id: string | undefined | null): Tier | undefined {
        if (!id) { return undefined; }
        const e = this.entries.get(id);
        return e?.verification?.tier ?? this.indexEntries.find(x => x.id === id)?.tier;
    }

    /**
     * Keyword search over id, title, tags, summary and skills. Simple weighted token overlap:
     * good enough to shortlist catalog entries for a prompt or a chat answer.
     */
    public search(query: string, opts: { kinds?: string[]; limit?: number; profile?: string } = {}): Array<{ entry: CatalogEntry; score: number }> {
        const q = tokenize(query);
        if (q.length === 0) { return []; }
        const kinds = opts.kinds && opts.kinds.length ? new Set(opts.kinds) : undefined;
        const results: Array<{ entry: CatalogEntry; score: number }> = [];
        const exactId = query.trim();
        const index = this.searchIndex();
        // Soft layer (stems, identifier parts, joined words, synonyms, spelling): it only adds, and
        // only for a query word a field does not contain as written.
        const unique = [...new Set(q)];
        const expansions = new Map(unique.map(t => [t, index.vocab.expand(t)]));
        const extras = queryExtras(query, new Set(unique)).filter(x => index.vocab.has(x.term));
        for (const { entry: e, fields } of index.rows) {
            if (kinds && !kinds.has(e.kind)) { continue; }
            let score = 0;
            if (e.id === exactId) { score += 100; }
            const [idField, titleField, tagField, summaryField] = fields;
            for (const t of q) {
                if (idField.exact.has(t)) { score += 4; }
                if (titleField.exact.has(t)) { score += 3; }
                if (tagField.exact.has(t)) { score += 3; }
                if (summaryField.exact.has(t)) { score += 1; }
            }
            // A synonym or close spelling only strengthens an entry that matches otherwise (exactly,
            // by stem or by identifier part); it never brings in an entry on its own.
            let qualified = score > 0;
            for (const f of fields) {
                for (const t of unique) {
                    if (f.exact.has(t)) { continue; }
                    let best = 0;
                    if (f.parts.has(t)) { best = SOFT_WEIGHT.part; qualified = true; }
                    for (const x of expansions.get(t) ?? []) {
                        if (!f.exact.has(x.word) && !f.parts.has(x.word)) { continue; }
                        if (x.weight > best) { best = x.weight; }
                        if (x.relation === 'stem') { qualified = true; }
                    }
                    score += f.weight * best;
                }
                for (const x of extras) {
                    if (!extraCovered(x, t => f.exact.has(t)) && (f.exact.has(x.term) || f.parts.has(x.term))) { score += f.weight * SOFT_WEIGHT[x.relation]; qualified = true; }
                }
            }
            if (!qualified || score === 0) { continue; }
            if (opts.profile && e.profiles && !e.profiles.includes(opts.profile)) { score *= 0.6; }
            const tier = e.verification?.tier;
            if (tier === 'verifiedInRepo') { score *= 1.15; }
            results.push({ entry: e, score });
        }
        results.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
        this.onUse({ skill: CATALOG_SKILL, file: `${CATALOG_SKILL}/assets/index.json`, item: `search: ${query.slice(0, 60)}`, purpose: 'catalog search' });
        return results.slice(0, opts.limit ?? 10);
    }

    private searchCache?: { size: number; rows: Array<{ entry: CatalogEntry; fields: SearchField[] }>; vocab: Vocabulary };

    /** Search fields of every entry (id 4, title 3, tags 3, summary 1) and their vocabulary, built once: entries change only at load. */
    private searchIndex(): NonNullable<SkillsLibrary['searchCache']> {
        if (this.searchCache?.size === this.entries.size) { return this.searchCache; }
        const field = (weight: number, texts: string[]): SearchField => ({
            weight,
            exact: new Set(texts.flatMap(t => tokenize(t))),
            parts: new Set(texts.flatMap(t => identifierParts(t))),
        });
        const rows = [...this.entries.values()].map(entry => ({
            entry,
            fields: [field(4, [entry.id]), field(3, [entry.title ?? '']), field(3, entry.tags ?? []), field(1, [entry.summary ?? ''])],
        }));
        const words = new Set<string>();
        for (const r of rows) { for (const f of r.fields) { for (const w of f.exact) { words.add(w); } for (const w of f.parts) { words.add(w); } } }
        this.searchCache = { size: this.entries.size, rows, vocab: new Vocabulary(words) };
        return this.searchCache;
    }

    /** "id | title | tier" lines for the given kinds — the compact menu Copilot chooses from. */
    public compactIndex(kinds: string[], profile?: string): string {
        const set = new Set(kinds);
        const lines: string[] = [];
        const files = new Map<string, number>();
        for (const e of this.entries.values()) {
            if (!set.has(e.kind)) { continue; }
            if (profile && e.profiles && e.profiles.length && !e.profiles.includes(profile)) { continue; }
            lines.push(`${e.id} | ${e.title} | ${e.verification?.tier ?? 'unknown'}`);
            const f = this.entryFiles.get(e.id);
            if (f) { files.set(f, (files.get(f) ?? 0) + 1); }
        }
        for (const [file, n] of files) { this.onUse({ skill: CATALOG_SKILL, file, item: `index of ${n} ${kinds.join('/')} entries`, purpose: 'catalog index → prompt' }); }
        return lines.join('\n');
    }

    /**
     * A catalog entry trimmed for a prompt: everything Copilot needs to copy the shape
     * (codeView, parameters, defaults, standards, tier), without evidence lists and with
     * at most `maxExamples` examples.
     */
    public entryForPrompt(id: string, maxExamples = 1): Record<string, unknown> | undefined {
        const e = this.entries.get(id);
        if (!e) { return undefined; }
        this.useEntry(id, 'catalog shape → prompt');
        const out: Record<string, unknown> = {
            id: e.id,
            kind: e.kind,
            title: e.title,
            tier: e.verification?.tier ?? 'unknown',
        };
        if (e.verification?.verifyBeforeUse) { out.verifyBeforeUse = true; }
        if (e.summary) { out.summary = e.summary; }
        if (Array.isArray(e.parameters) && e.parameters.length) {
            out.parameters = e.parameters.map(p => {
                const keep: Record<string, unknown> = {};
                for (const k of ['name', 'path', 'type', 'required', 'description', 'allowed', 'example', 'projectStandard', 'default']) {
                    if (p[k] !== undefined) { keep[k] = p[k]; }
                }
                return keep;
            });
        }
        if (e.settings?.projectDefaults) { out.projectDefaults = e.settings.projectDefaults; }
        if (e.settings?.applicable) { out.applicableSettings = e.settings.applicable; }
        if (e.standards?.length) { out.standards = e.standards; }
        if (e.projectStandard) { out.projectStandard = e.projectStandard; }
        if (e.codeView !== undefined) { out.codeView = e.codeView; }
        if (e.codeViewNote) { out.codeViewNote = e.codeViewNote; }
        if (e.signature) { out.signature = e.signature; }
        if (e.example) { out.example = e.example; }
        if (Array.isArray(e.examples) && e.examples.length && maxExamples > 0) {
            out.examples = e.examples.slice(0, maxExamples).map(x => ({ title: x.title, profile: x.profile, code: x.code, notes: x.notes }));
        }
        if (e.related?.length) { out.related = e.related; }
        return out;
    }

    /** The first workflow object inside a codeView ({ "Name": { type: ... } } or { type: ... }). */
    public codeViewObject(id: string, purpose = 'catalog shape → check'): { name?: string; value: Record<string, unknown> } | undefined {
        const cv = this.entries.get(id)?.codeView;
        if (cv !== undefined) { this.useEntry(id, purpose); }
        if (!cv || typeof cv !== 'object' || Array.isArray(cv)) { return undefined; }
        const obj = cv as Record<string, unknown>;
        if (typeof obj.type === 'string') { return { value: obj }; }
        const keys = Object.keys(obj);
        if (keys.length === 1 && obj[keys[0]] && typeof obj[keys[0]] === 'object') {
            return { name: keys[0], value: obj[keys[0]] as Record<string, unknown> };
        }
        return undefined;
    }

    /** Called when a skill's rules do not all fit the character cap: the skill and the ids left out. */
    public onRulesDropped: (skill: string, ids: string[]) => void = () => undefined;

    /**
     * A skill's rules (and optionally its decision tables) as prompt text. When they exceed
     * `maxChars`, whole items are left out — never cut in the middle — in this order of
     * importance: must / mustNot rules, decision tables, should rules, the rest. What stays keeps
     * its original order, and the ids left out are named at the end and reported (`onRulesDropped`).
     * Text looks like "TRG-01 [must] Exactly one trigger…".
     */
    public skillRulesText(name: string, opts: { maxChars?: number; includeDecisionTables?: boolean; profile?: string } = {}): string {
        const s = this.skills.get(name);
        if (!s) { return ''; }
        this.useRules(name, opts.includeDecisionTables && s.decisionTables?.length ? `${s.rules?.length ?? 0} rules + ${s.decisionTables.length} decision tables` : `${s.rules?.length ?? 0} rules`, 'skill rules → prompt');
        const maxChars = opts.maxChars ?? 4000;
        const head = `### Skill ${s.name}${s.title ? ` — ${s.title}` : ''}`;
        // Items in their original order: each rule is one line, each decision table one block.
        const items: Array<{ id: string; text: string; rank: number }> = [];
        for (const r of s.rules ?? []) {
            if (opts.profile && Array.isArray(r.profiles) && r.profiles.length && !r.profiles.includes(opts.profile)) { continue; }
            items.push({ id: r.id, text: ruleLine(r), rank: r.level === 'must' || r.level === 'mustNot' ? 0 : r.level === 'should' ? 2 : 3 });
        }
        if (opts.includeDecisionTables) {
            for (const dt of s.decisionTables ?? []) {
                items.push({ id: dt.id, text: [tableLine(dt), ...(dt.rows ?? []).map(tableRowLine)].join('\n'), rank: 1 });
            }
        }
        const whole = [head, ...items.map(i => i.text)].join('\n');
        if (whole.length <= maxChars) { return whole; }
        const keep = new Set<number>();
        let used = head.length;
        // Importance by importance: a smaller item may still fit after a larger one of the same
        // importance was left out, but nothing less important is kept once something more
        // important had to go.
        const NOTE = 60;
        let blocked = false;
        for (const rank of [...new Set(items.map(i => i.rank))].sort((a, b) => a - b)) {
            if (blocked) { break; }
            items.forEach((it, i) => {
                if (it.rank !== rank) { return; }
                const cost = it.text.length + 1;
                if (used + cost + NOTE <= maxChars) { keep.add(i); used += cost; } else { blocked = true; }
            });
        }
        const left = items.filter((_, i) => !keep.has(i)).map(i => i.id);
        this.onRulesDropped(name, left);
        const shown = left.slice(0, 12).join(', ') + (left.length > 12 ? ` and ${left.length - 12} more` : '');
        return [head, ...items.filter((_, i) => keep.has(i)).map(i => i.text), `  …(left out to save space: ${shown})`].join('\n');
    }

    /** Rows of one decision table as prompt lines ("- k: v | k: v"), reported to the tracker. */
    public decisionTableText(skill: string, id: string): string {
        const dt = this.skills.get(skill)?.decisionTables?.find(d => d.id === id);
        if (!dt) { return ''; }
        this.useRules(skill, id, 'decision table → prompt');
        return (dt.rows ?? []).map(r => `- ${Object.entries(r).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' | ')}`).join('\n');
    }

    /** Markdown view of a skill for chat / tools. */
    public skillMarkdown(name: string): string {
        const s = this.skills.get(name);
        if (!s) { return `Skill \`${name}\` not found. Available: ${this.skillNames().join(', ')}`; }
        this.useRules(name, 'whole skill', 'skill → chat / agent');
        const out: string[] = [`## ${s.name} — ${s.title ?? ''}`, '', String(s.summary ?? s.description ?? '')];
        if (s.whenToUse?.length) { out.push('', '**When to use**', ...s.whenToUse.map(w => `- ${w}`)); }
        if (s.loadFirst?.length) { out.push('', `**Load first:** ${s.loadFirst.map(x => `\`${x}\``).join(', ')}`); }
        if (s.rules?.length) { out.push('', '**Rules**', ...s.rules.map(r => `- **${r.id}** \`${r.level}\` — ${r.text}`)); }
        for (const dt of s.decisionTables ?? []) {
            const rows = dt.rows ?? [];
            if (!rows.length) { continue; }
            const cols = Object.keys(rows[0]);
            out.push('', `**${dt.id}** ${dt.title ?? ''}`, `| ${cols.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`);
            for (const row of rows) { out.push(`| ${cols.map(c => String(typeof row[c] === 'string' ? row[c] : JSON.stringify(row[c] ?? '')).replace(/\|/g, '\\|')).join(' | ')} |`); }
        }
        if (s.checklist?.length) { out.push('', '**Checklist**', ...s.checklist.map(c => `- [ ] ${c.id} ${c.text}`)); }
        return out.join('\n');
    }

    /** Text of a file inside one skill (references/*.md, assets/*.json), reported to the tracker. */
    public skillFileText(skill: string, rel: string, purpose: string, maxChars = 20_000): string {
        const dir = path.join(this.root, skill);
        const abs = path.resolve(dir, ...rel.split('/'));
        if (!abs.startsWith(dir + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) { return ''; }
        this.onUse({ skill, file: `${skill}/${rel}`, purpose });
        const t = fs.readFileSync(abs, 'utf8').replace(/^﻿/, '');
        return t.length > maxChars ? t.slice(0, maxChars) + '\n…(truncated)' : t;
    }

    /** Skills named by the given catalog entries (their `skills` field), deduplicated, in order. */
    /** Catalog entries that name this skill (or every entry, for the catalog skill itself). */
    public entriesOfSkill(name: string): CatalogEntry[] {
        if (name === CATALOG_SKILL) { return Array.from(this.entries.values()); }
        return Array.from(this.entries.values()).filter(e => e.skills?.includes(name));
    }

    /** Eval files a skill ships (evals/activation.json, product.json, nfr.json, rubric.md, fixtures/). */
    public skillEvals(name: string): string[] {
        const dir = path.join(this.root, name, 'evals');
        try { return fs.readdirSync(dir).filter(f => f !== 'README.md'); } catch { return []; }
    }

    /** The skill a rule, decision table or checklist id belongs to ("TRG-02" → adf-triggers). */
    public skillOfRule(id: string): string | undefined {
        if (!this.ruleIndex) {
            this.ruleIndex = new Map();
            for (const [name, s] of this.skills) {
                for (const x of [...(s.rules ?? []), ...(s.decisionTables ?? []), ...(s.checklist ?? [])]) {
                    if (x && typeof x.id === 'string' && !this.ruleIndex.has(x.id)) { this.ruleIndex.set(x.id, name); }
                }
            }
        }
        return this.ruleIndex.get(id.trim());
    }
    private ruleIndex: Map<string, string> | undefined;

    public skillsForEntries(ids: string[], limit = 4): string[] {
        const out: string[] = [];
        for (const id of ids) {
            for (const s of this.entries.get(id)?.skills ?? []) {
                if (!out.includes(s) && this.skills.has(s)) { out.push(s); }
                if (out.length >= limit) { return out; }
            }
        }
        return out;
    }

    /** A workflow skeleton from the catalog (standard.skeleton.*), deep-copied. */
    /**
     * The application profiles, read from the skills — never hard-coded: ids and aspects from the
     * catalog entry standard.profiles (or the standards-project STD-DT-profiles table), skeletons
     * from standard.skeleton.* entries, error handling from the error-handling patterns of each
     * profile. A new profile in the skills appears here (and in the UI and prompts) by itself.
     */
    public profiles(): ProfileDef[] {
        if (this.profileCache) { return this.profileCache; }
        const table = this.entries.get(PROFILES_ENTRY) as (CatalogEntry & { rows?: Array<Record<string, unknown>> }) | undefined;
        let rows = Array.isArray(table?.rows) ? table!.rows! : [];
        if (!rows.length) { rows = (this.skills.get('standards-project')?.decisionTables?.find(d => d.id === PROFILES_TABLE)?.rows ?? []) as Array<Record<string, unknown>>; }
        const ids = new Set<string>();
        for (const r of rows) { for (const k of Object.keys(r)) { if (k !== 'aspect' && /^[A-Za-z0-9._-]{1,40}$/.test(k)) { ids.add(k); } } }
        // No table: whatever profiles the catalog entries are tagged with.
        if (!ids.size) { for (const e of this.entries.values()) { for (const p of e.profiles ?? []) { if (/^[A-Za-z0-9._-]{1,40}$/.test(p)) { ids.add(p); } } } }
        // Profiles are known by their id and aspects only: the names of the reference apps the
        // skills were written from are not a description of a profile, so they are not used.
        const tagged = (e: CatalogEntry, tag: RegExp) => (e.tags ?? []).some(t => tag.test(t)) || tag.test(e.id);
        this.profileCache = [...ids].sort().map(id => {
            const aspects: Record<string, string> = {};
            for (const r of rows) {
                const v = r[id];
                if (typeof r.aspect === 'string' && v !== undefined && v !== null && String(v).trim()) { aspects[r.aspect] = String(v); }
            }
            const skeletons = this.entriesOfKind('standard')
                .filter(e => e.id.startsWith('standard.skeleton.') && (e.profiles ?? []).includes(id) && isObj((e.codeView as Record<string, unknown> | undefined)?.definition))
                .map(e => {
                    const def = (e.codeView as { definition: { actions?: Record<string, unknown> } }).definition;
                    return { id: e.id, title: e.title, actions: Object.keys(def.actions ?? {}) };
                });
            const errorPatterns = this.entriesOfKind('pattern')
                .filter(e => (e.profiles ?? []).includes(id) && tagged(e, /error-?handling/i))
                // The profile's own error-handling pattern first, shared ones after.
                .sort((a, b) => Number(!/errorhandling/i.test(a.id)) - Number(!/errorhandling/i.test(b.id)) || (a.profiles?.length ?? 0) - (b.profiles?.length ?? 0))
                .map(e => e.id);
            return { id, aspects, skeletons, errorPatterns };
        });
        return this.profileCache;
    }

    public profile(id: string | undefined): ProfileDef | undefined {
        return id ? this.profiles().find(p => p.id === id) : undefined;
    }

    /**
     * The aspects that say how a profile builds, for people to read: without the rows that only
     * point at the reference apps the skills were written from (their folder, their workflows).
     */
    public profileBuildAspects(id: string): Record<string, string> {
        const p = this.profile(id);
        if (!p) { return {}; }
        return Object.fromEntries(Object.entries(p.aspects).filter(([k]) => !REFERENCE_ASPECT.test(k)));
    }

    /** "triggers · scopes" — a profile in one line, from its aspects. */
    public profileSummary(id: string): string {
        const p = this.profile(id);
        if (!p) { return ''; }
        return [p.aspects.triggers, p.aspects.scopes, p.aspects.logging && !/^none/i.test(p.aspects.logging) ? p.aspects.logging : ''].filter(Boolean).join(' · ');
    }

    /**
     * The workflow skeleton of a profile: `preferredId` when it belongs to the profile, else the
     * profile's first skeleton. Kind comes from the skeleton (or the profile's "kind" aspect).
     */
    public skeleton(profile: string, preferredId?: string): { id: string; definition: Record<string, unknown>; kind: string } | undefined {
        const p = this.profile(profile);
        if (!p?.skeletons.length) { return undefined; }
        const id = p.skeletons.find(s => s.id === preferredId)?.id ?? p.skeletons[0].id;
        const cv = this.entries.get(id)?.codeView as { definition?: Record<string, unknown>; kind?: string } | undefined;
        if (!cv?.definition) { return undefined; }
        this.useEntry(id, 'workflow skeleton');
        return JSON.parse(JSON.stringify({ id, definition: cv.definition, kind: cv.kind ?? this.profileKind(profile) }));
    }

    /** Kind of a profile's definition ("Pipeline"), from its skeleton or its "kind" aspect. */
    public profileKind(profile: string | undefined): string {
        const p = this.profile(profile);
        const sk = p?.skeletons[0] ? (this.entries.get(p.skeletons[0].id)?.codeView as { kind?: string } | undefined)?.kind : undefined;
        return sk ?? /^\s*(pipeline)/i.exec(p?.aspects.kind ?? '')?.[1] ?? 'Pipeline';
    }
}

const PROFILES_ENTRY = 'standard.profiles';
const PROFILES_TABLE = 'STD-DT-profiles';
/** standard.profiles rows about the reference apps themselves (where they live, which workflows), not about building. */
const REFERENCE_ASPECT = /^(root|reference\b)/i;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** An application profile as the skills define it. */
export interface ProfileDef {
    id: string;
    /** aspect → value for this profile (triggers, scopes, catch ends with, naming, kind, settings, …). */
    aspects: Record<string, string>;
    skeletons: Array<{ id: string; title: string; actions: string[] }>;
    /** Error-handling pattern ids of this profile. */
    errorPatterns: string[];
}
