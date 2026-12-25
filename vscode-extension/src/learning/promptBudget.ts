/**
 * What the model really sees, measured without an AI call.
 *
 * The skills may hold any amount of text; the build prompts may not (ai/skillBudget.ts). So a skills change
 * can be valid, pass every other check and still make the builder worse: a rule that does not fit teaches
 * nothing, a rule that fits by pushing another one out makes the builder forget, and text that adds up makes
 * every step of every build dearer. Two checks of the learning gate rest on this file:
 *
 *   prompts   the prompts for building every golden workflow are put together with both skills folders, for
 *             every kind of engine: each must / mustNot rule and decision table they showed is still shown, and
 *             they did not grow by more than the hub policy allows (maxPromptGrowthPct)
 *   reach     what a change adds is visible in a build prompt at all
 *
 * The prompts come from the builder's own code (ai/prompts.ts), so what is measured here is what is sent.
 * The design document is left out of the numbers: it is the same before and after.
 */
import * as fs from 'fs';
import * as path from 'path';
import { ruleLine, SkillsLibrary, tableLine, tableRowLine } from '../skills/skillsLibrary';
import { skillSlots, type SkillSlot } from '../ai/skillBudget';
import { buildAnalyzePrompt, buildRecommendPrompt, parseAnalysis, type RecommendContext } from '../ai/prompts';
import { promptText } from '../ai/prompt';
import { routeSkills } from '../ai/skillRouter';
import { assemblyPlan } from '../builder/assemble';
import { BuilderSession, newSessionData } from '../builder/session';
import { isObject, type JsonObject } from '../builder/workflowModel';
import type { Profile } from '../shared/types';
import { CATALOG_SKILL, readGoldenWorkflow } from './domain';
import { readText } from './fsutil';
import { listGoldenCases } from './goldenCases';
import { candidateEntries, rebuildDefinition, type GoldenRebuildReport } from './goldenRebuild';
import type { Operation } from './types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * analysis   the LLD analysis (once per design)
 * full       a step on an engine with a prompt cache
 * slim       a plain step on such an engine
 * per-step   a plain step on an engine without one: the skills are chosen per step
 */
export type PromptMode = 'analysis' | 'full' | 'slim' | 'per-step';
export const PROMPT_MODES: PromptMode[] = ['analysis', 'full', 'slim', 'per-step'];

/** A golden workflow as the analysis would outline it: its steps, each with the catalog entries that fit it. */
export interface GoldenOutline {
    at: string;
    profile?: string;
    /** The design as the builder reads it (sensitive values replaced): the skills of the build are chosen from it. */
    lld: string;
    trigger: { title: string; candidates: string[] };
    steps: Array<{ title: string; candidates: string[] }>;
}

export interface PromptRow {
    /** "case/workflow · step" */
    at: string;
    mode: PromptMode;
    /** Golden steps that need the same catalog entries, and so the same prompt. */
    steps: number;
    /** Characters without the design document. */
    chars: number;
    /** Rules and decision tables the prompt shows ("skill ID"). */
    shown: Set<string>;
}

export interface PromptItem { skill: string; id: string; /** A must / mustNot rule or a decision table. */ firm: boolean }

export interface PromptReport {
    skillsVersion: string;
    outlines: GoldenOutline[];
    rows: PromptRow[];
    items: Map<string, PromptItem>;
    /** Characters to build every golden workflow step by step, per kind of prompt. */
    chars: Record<PromptMode, number>;
    /** Mandatory rules and tables that fit no build prompt. */
    hidden: HiddenRules[];
    note?: string;
}

export interface HiddenRules {
    skill: string;
    ids: string[];
    /** Characters of all its rules and tables, and the roomiest prompt that shows the skill. */
    chars: number;
    slot: SkillSlot;
}

/** Characters per token: a rule of thumb, for people. Nothing is decided on it. */
export const approxTokens = (chars: number): number => Math.round(chars / 4);

const noChars = (): Record<PromptMode, number> => ({ analysis: 0, full: 0, slim: 0, 'per-step': 0 });
/** Stands for the design document, which is the same for both sides. */
const DOC = 'Design document.';

// ── what a prompt shows ──────────────────────────────────────────────────────

const firstLine = (s: string) => s.split('\n', 1)[0];

/** Every rule and decision table of the skills, by the first line it has in a prompt. */
function itemLines(lib: SkillsLibrary): { byLine: Map<string, string>; items: Map<string, PromptItem> } {
    const byLine = new Map<string, string>();
    const items = new Map<string, PromptItem>();
    for (const skill of lib.skillNames()) {
        const s = lib.getSkill(skill)!;
        const add = (id: string, line: string, firm: boolean) => { const key = `${skill} ${id}`; byLine.set(firstLine(line), key); items.set(key, { skill, id, firm }); };
        for (const r of s.rules ?? []) { add(r.id, ruleLine(r), r.level === 'must' || r.level === 'mustNot'); }
        for (const t of s.decisionTables ?? []) { add(t.id, tableLine(t), true); }
    }
    return { byLine, items };
}

function shownIn(text: string, byLine: Map<string, string>): Set<string> {
    const out = new Set<string>();
    for (const line of text.split('\n')) { const key = byLine.get(line); if (key) { out.add(key); } }
    return out;
}

// ── the golden workflows as outlines ─────────────────────────────────────────

/** The profile whose skeleton the workflow was built from: the one with most of its actions in it. */
function profileOf(lib: SkillsLibrary, names: Set<string>): string | undefined {
    let best: { id: string; hits: number } | undefined;
    for (const p of lib.profiles()) {
        const hits = Math.max(0, ...p.skeletons.map(s => s.actions.filter(a => names.has(a)).length));
        if (hits && (!best || hits > best.hits)) { best = { id: p.id, hits }; }
    }
    return best?.id;
}

/** The document text a build works with: read in the way the builder reads every design. */
function designText(file: string): string {
    const s = new BuilderSession(newSessionData());
    s.addDocument('lld.md', readText(file), undefined, []);
    return s.promptDocs().map(d => d.text).join('\n\n');
}

/** `rebuild`: the golden rebuild with the same skills, when it was already made. */
export function goldenOutlines(root: string, lib: SkillsLibrary, rebuild?: GoldenRebuildReport): GoldenOutline[] {
    const out: GoldenOutline[] = [];
    for (const c of listGoldenCases(root)) {
        const lld = c.lld ? designText(c.lld) : '';
        const rebuilt = rebuild?.cases.find(x => x.id === c.id);
        for (const name of c.workflows) {
            const def = readGoldenWorkflow(c.expectedDir, name)?.definition;
            if (!isObject(def)) { continue; }
            // The entry that reproduces the step best comes first, as an analysis that read the design well would put it.
            const nodes = rebuilt?.workflows.find(w => w.name === name)?.nodes ?? rebuildDefinition(lib, def as JsonObject).nodes;
            const candidates = (kind: 'trigger' | 'action', key: string, node: JsonObject) =>
                [...new Set([nodes[key]?.entryId, ...candidateEntries(lib, kind, node)].filter((x): x is string => !!x))].slice(0, 3);
            const title = (s: string) => s.replace(/_/g, ' ');
            const [t] = Object.entries(isObject(def.triggers) ? def.triggers : {}).filter((x): x is [string, JsonObject] => isObject(x[1]));
            const steps: GoldenOutline['steps'] = [];
            const walk = (actions: unknown): void => {
                for (const [k, a] of Object.entries(isObject(actions) ? actions : {})) {
                    if (!isObject(a)) { continue; }
                    steps.push({ title: title(k), candidates: candidates('action', k, a) });
                    walk(a.actions);
                    if (isObject(a.else)) { walk(a.else.actions); }
                    for (const x of Object.values(isObject(a.cases) ? a.cases : {})) { if (isObject(x)) { walk(x.actions); } }
                    if (isObject(a.default)) { walk(a.default.actions); }
                }
            };
            walk(def.actions);
            out.push({
                at: `${c.id}/${name}`, profile: profileOf(lib, new Set(Object.keys(nodes))), lld,
                trigger: { title: t ? title(t[0]) : 'Trigger', candidates: t ? candidates('trigger', t[0], t[1]) : [] }, steps,
            });
        }
    }
    return out;
}

// ── measuring a skills root ──────────────────────────────────────────────────

const hasSkills = (root: string) => fs.existsSync(path.join(root, 'skills', CATALOG_SKILL, 'assets', 'index.json'));

/** The parts of a build that do not change from step to step. */
function buildOf(lib: SkillsLibrary, o: GoldenOutline): Omit<RecommendContext, 'candidateIds'> & { routedSkills: string[] } {
    const s = new BuilderSession(newSessionData());
    s.setAnalysis(parseAnalysis({
        summary: o.at, ...(o.profile ? { profile: o.profile } : {}),
        workflows: [{ name: o.at.split('/').pop(), trigger: { ...o.trigger, lldRef: '' }, steps: o.steps.map((x, i) => ({ id: `S${i + 1}`, lldRef: '', ...x })) }],
        openQuestions: [], appSettings: [], connections: [],
    }, lib, 'measure'));
    s.startBuilding(lib, 0);
    // The skills are chosen from the real design; the prompt is measured without it.
    const routedSkills = routeSkills(lib, o.lld, s.data.analysis).map(r => r.name);
    const d = s.data;
    return {
        lib, docs: [{ name: 'lld.md', role: 'lld', text: DOC }], profile: s.effectiveProfile() as Profile | undefined, workflowName: d.settings.workflowName,
        workflowJson: '{}', hasTrigger: false, containers: s.containers(), cursor: d.cursor, outline: s.outline, openQuestions: [], decisions: [],
        budgetChars: 300_000, routedSkills, lldMode: 'full', sections: [], slotMode: true,
    };
}

/** The prompts of one workflow: one per distinct set of catalog entries, for every kind of engine. */
function workflowRows(lib: SkillsLibrary, o: GoldenOutline, byLine: Map<string, string>): PromptRow[] {
    const base = buildOf(lib, o);
    const groups = new Map<string, { title: string; index: number; steps: number; candidates: string[] }>();
    [o.trigger, ...o.steps].forEach((x, index) => {
        // Entries this skills folder does not have (a rolled-back one) cannot be shown.
        const candidates = x.candidates.filter(id => !!lib.getEntry(id));
        const key = `${index === 0 ? 'trigger' : 'step'} ${candidates.join(' ')}`;
        const g = groups.get(key);
        if (g) { g.steps++; } else { groups.set(key, { title: x.title, index, steps: 1, candidates }); }
    });
    const rows: PromptRow[] = [];
    for (const g of groups.values()) {
        const outline = base.outline && {
            ...base.outline, trigger: { ...base.outline.trigger, status: g.index ? 'done' as const : 'pending' as const },
            steps: base.outline.steps.map((s, i) => ({ ...s, status: i + 1 < g.index ? 'done' as const : 'pending' as const })),
        };
        for (const [mode, extra] of [['full', {}], ['slim', { slim: true }], ['per-step', { slim: true, perStepRules: true }]] as Array<[PromptMode, Partial<RecommendContext>]>) {
            const text = promptText(buildRecommendPrompt({ ...base, outline, hasTrigger: g.index > 0, candidateIds: g.candidates, ...extra }));
            rows.push({ at: `${o.at} · ${g.title}`, mode, steps: g.steps, chars: text.length, shown: shownIn(text, byLine) });
        }
    }
    return rows;
}

/** The analysis prompt with these skills (the design document left out). */
function analysisText(lib: SkillsLibrary): string {
    // Step templates list every entry's parameters: the larger form, where the product has it.
    const withTemplates = { templates: true };
    return promptText(buildAnalyzePrompt({ lib, docs: [{ name: 'lld.md', role: 'lld', text: DOC }], budgetChars: 300_000, ...withTemplates }));
}

/**
 * Puts together the prompts that build every golden workflow with the skills of `root`.
 * `outlines`: those of the skills this one is compared with, so both sides build the same steps.
 */
export function measurePrompts(root: string, opts: { outlines?: GoldenOutline[]; rebuild?: GoldenRebuildReport } = {}): PromptReport {
    const empty = (note: string): PromptReport => ({ skillsVersion: 'unknown', outlines: [], rows: [], items: new Map(), chars: noChars(), hidden: [], note });
    if (!hasSkills(root)) { return empty(`no skills folder (skills/${CATALOG_SKILL}) — prompts not measured`); }
    let lib: SkillsLibrary;
    try { lib = SkillsLibrary.load(path.join(root, 'skills'), 'managed'); } catch (e) { return empty(`skills could not be loaded: ${(e as Error).message}`); }
    const { byLine, items } = itemLines(lib);
    const outlines = opts.outlines ?? goldenOutlines(root, lib, opts.rebuild);
    const analysis = analysisText(lib);
    const cases = new Set(outlines.map(o => o.at.split('/')[0])).size;
    const rows: PromptRow[] = [{ at: 'design analysis', mode: 'analysis', steps: Math.max(1, cases), chars: analysis.length, shown: shownIn(analysis, byLine) }];
    for (const o of outlines) { rows.push(...workflowRows(lib, o, byLine)); }
    const chars = noChars();
    for (const r of rows) { chars[r.mode] += r.chars * r.steps; }
    return { skillsVersion: lib.version, outlines, rows, items, chars, hidden: hiddenRules(lib), ...(outlines.length ? {} : { note: 'no golden cases (evals/golden) — only the analysis prompt was measured' }) };
}

// ── comparing two reports (the gate) ─────────────────────────────────────────

export interface PromptComparison {
    /** must / mustNot rules and decision tables that prompts showed before and no longer show. */
    lost: string[];
    /** should rules pushed out: a trade a person can accept, so it is listed and not refused. */
    traded: string[];
    /** Growth of the kind of prompt that grew most, in percent (negative: every kind got smaller). */
    growthPct: number;
    before: Record<PromptMode, number>;
    after: Record<PromptMode, number>;
    summary: string;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const signed = (n: number) => `${n >= 0 ? '+' : ''}${n}`;

export function comparePrompts(base: PromptReport, cand: PromptReport): PromptComparison {
    const candRows = new Map(cand.rows.map(r => [`${r.mode}|${r.at}`, r]));
    const gone = new Map<string, { rows: number; first: PromptRow }>();
    const comparable = new Map<string, number>();
    for (const b of base.rows) {
        const c = candRows.get(`${b.mode}|${b.at}`);
        if (!c) { continue; }
        for (const key of b.shown) {
            // A rule that left the skills was taken away on purpose (a roll-back): the other checks judge that.
            if (!cand.items.has(key)) { continue; }
            comparable.set(key, (comparable.get(key) ?? 0) + 1);
            if (c.shown.has(key)) { continue; }
            const g = gone.get(key);
            if (g) { g.rows++; } else { gone.set(key, { rows: 1, first: b }); }
        }
    }
    // One line per skill and strength, not one per rule.
    const say = (firm: boolean): string[] => {
        const bySkill = new Map<string, Array<{ id: string; rows: number; first: PromptRow; of: number }>>();
        for (const [key, g] of gone) {
            const item = base.items.get(key)!;
            if (item.firm !== firm) { continue; }
            const list = bySkill.get(item.skill) ?? [];
            list.push({ id: item.id, rows: g.rows, first: g.first, of: comparable.get(key)! });
            bySkill.set(item.skill, list);
        }
        return [...bySkill.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([skill, list]) => {
            const worst = list.reduce((a, b) => (b.rows > a.rows ? b : a));
            const ids = list.map(x => x.id).sort();
            return `${skill} ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ` and ${ids.length - 8} more` : ''} no longer shown to the model in ${worst.rows} of ${worst.of} build prompts (e.g. ${worst.first.at}, ${worst.first.mode})`;
        });
    };
    const growth = PROMPT_MODES.filter(m => base.chars[m] > 0).map(m => (100 * (cand.chars[m] - base.chars[m])) / base.chars[m]);
    const growthPct = growth.length ? round2(Math.max(...growth)) : 0;
    const parts = PROMPT_MODES.filter(m => base.chars[m] > 0 && base.chars[m] !== cand.chars[m]).map(m => `${m} ${signed(round2((100 * (cand.chars[m] - base.chars[m])) / base.chars[m]))}%`);
    return {
        lost: say(true), traded: say(false), growthPct, before: base.chars, after: cand.chars,
        summary: base.note && !base.rows.length ? base.note : parts.length ? `prompt size: ${parts.join(', ')}` : 'prompt size unchanged',
    };
}

/** What the learned releases already added, and what the hub policy allows (learner.ts promptAllowance). */
export interface PromptAllowance {
    limitPct: number;
    /** Growth of the learned releases since the last version a person released. */
    usedPct: number;
    since?: string;
}

/** The text of a refusal for growth, or undefined when it is within the allowance. */
export function growthProblem(c: PromptComparison, a: PromptAllowance): string | undefined {
    if (c.growthPct <= 0) { return undefined; }
    const total = round2(((1 + a.usedPct / 100) * (1 + c.growthPct / 100) - 1) * 100);
    if (total <= a.limitPct) { return undefined; }
    return `the build prompts grow by ${c.growthPct}%${a.usedPct ? ` (${total}% with the learned releases since ${a.since ?? 'the last release by a person'})` : ''}; learned changes may add ${a.limitPct}% in all (policy maxPromptGrowthPct) — shorten or reword existing text instead of adding to it`;
}

// ── does a change reach the model? ───────────────────────────────────────────

const visible = (lib: SkillsLibrary, skill: string, lines: string[], analysis: string): SkillSlot[] => {
    const at = skillSlots(lib, skill).filter(s => { const shown = new Set(lib.skillRulesText(skill, s).split('\n')); return lines.some(l => shown.has(firstLine(l))); });
    return at.length || !lines.some(l => analysis.includes(firstLine(l))) ? at : [{ where: 'the LLD analysis', maxChars: 0, includeDecisionTables: true }];
};

/** Everything of a catalog entry that the model or the tool uses: its prompt form, how it is assembled, how it is found. */
function entryView(lib: SkillsLibrary, id: string): string | undefined {
    const e = lib.getEntry(id);
    if (!e) { return undefined; }
    const plan = assemblyPlan(lib, id);
    return JSON.stringify([lib.entryForPrompt(id), typeof plan === 'object' ? plan : null, e.tags ?? []]);
}

export interface ChangeReach {
    /** Operations whose text the model will see, each with where. */
    reaches: string[];
    /** Rule and table edits that would be written and never shown. */
    unseen: string[];
    /** Kept for people and agents that read the skill files (notes, anti-patterns, catalog fields no prompt has). */
    filesOnly: string[];
}

/** Room of a skill in its roomiest build prompt: what fits, and how much of it is taken by text that ranks at least as high. */
export function skillRoom(lib: SkillsLibrary, skill: string): { slot: SkillSlot; used: number; left: number; hidden: string[] } | undefined {
    const [slot] = skillSlots(lib, skill);
    if (!slot) { return undefined; }
    const hidden: string[] = [];
    const prev = lib.onRulesDropped;
    lib.onRulesDropped = (_s, ids) => { hidden.push(...ids); };
    try {
        const used = lib.skillRulesText(skill, slot).length;
        return { slot, used, left: hidden.length ? 0 : Math.max(0, slot.maxChars - used), hidden };
    } finally { lib.onRulesDropped = prev; }
}

/** `cand`: the skills with the operations applied; `base`: the skills before. */
export function changeReach(baseRoot: string, candRoot: string, ops: Operation[]): ChangeReach {
    const out: ChangeReach = { reaches: [], unseen: [], filesOnly: [] };
    const base = SkillsLibrary.load(path.join(baseRoot, 'skills'), 'managed');
    const cand = SkillsLibrary.load(path.join(candRoot, 'skills'), 'managed');
    let analysis: string | undefined;
    const seen = (what: string, skill: string, lines: string[]) => {
        const at = visible(cand, skill, lines, analysis ??= analysisText(cand));
        if (at.length) { out.reaches.push(`${what}: ${[...new Set(at.map(s => s.where))].join('; ')}`); return; }
        const room = skillRoom(cand, skill);
        out.unseen.push(room
            ? `${what} would never be shown to the model: ${skill} has ${room.slot.maxChars.toLocaleString('en-US')} characters in ${room.slot.where} and what ranks before it already fills them — reword an existing rule so that it covers the case, or change the catalog entry`
            : `${what} would never be shown to the model: no build prompt holds ${skill}`);
    };
    for (const op of ops) {
        switch (op.op) {
            case 'rules.addRule': {
                const r = (cand.getSkill(op.skill)?.rules ?? []).filter(x => x.text === op.text && x.level === op.level).pop();
                seen(`the new rule ${r?.id ?? ''} of ${op.skill}`.replace('  ', ' '), op.skill, r ? [ruleLine(r)] : []);
                break;
            }
            case 'rules.editRule': {
                const r = cand.getSkill(op.skill)?.rules?.find(x => x.id === op.id);
                if (op.text === undefined) { out.filesOnly.push(`the reason of ${op.id} (${op.skill})`); break; }
                seen(`the new text of ${op.id} (${op.skill})`, op.skill, r ? [ruleLine(r)] : []);
                break;
            }
            case 'rules.addDecisionRow': {
                const rows = cand.getSkill(op.skill)?.decisionTables?.find(t => t.id === op.table)?.rows ?? [];
                const row = rows[rows.length - 1];
                // The analysis writes the tables it holds with " | " between the columns (decisionTableText).
                const asList = row ? cand.decisionTableText(op.skill, op.table).split('\n').pop()! : '';
                seen(`the new row of ${op.table} (${op.skill})`, op.skill, row ? [tableRowLine(row), asList] : []);
                break;
            }
            case 'catalog.setField':
                if (entryView(base, op.id) !== entryView(cand, op.id)) { out.reaches.push(`${op.id} ${op.path}: a step that uses the entry`); } else { out.filesOnly.push(`${op.path} of ${op.id}`); }
                break;
            case 'catalog.addEntry': {
                const id = String((op.entry as Obj).id);
                if (entryView(cand, id)) { out.reaches.push(`${id}: a step that needs it`); }
                break;
            }
            case 'rules.addNote': out.filesOnly.push(`a note in ${op.skill}`); break;
            case 'rules.addAntiPattern': out.filesOnly.push(`an anti-pattern in ${op.skill}`); break;
            case 'release.revert': out.reaches.push(`the text before ${op.release}`); break;
            // A new eval case is a test, not a lesson.
            case 'evals.addActivation': break;
        }
    }
    return out;
}

/** The refusals of the `reach` check (empty = something the model or the tool uses changes, and no rule edit is lost). */
export function reachProblems(r: ChangeReach): string[] {
    if (r.unseen.length) { return r.unseen; }
    if (r.reaches.length) { return []; }
    return [r.filesOnly.length
        ? `nothing the builder shows the model or builds from would change (${r.filesOnly.join(', ')}): the recommendations the observations are about would stay the same — change the catalog entry, or reword a rule`
        : 'the change only adds an eval case: the recommendations the observations are about would stay the same'];
}

// ── must rules the builder never sees ────────────────────────────────────────

/** Per skill that build prompts show: its must / mustNot rules and tables that do not fit even its roomiest prompt. */
export function hiddenRules(lib: SkillsLibrary): HiddenRules[] {
    const { items } = itemLines(lib);
    return lib.skillNames().flatMap(skill => {
        const room = skillRoom(lib, skill);
        const ids = (room?.hidden ?? []).filter(id => items.get(`${skill} ${id}`)?.firm);
        return room && ids.length ? [{ skill, ids, chars: lib.skillRulesText(skill, { ...room.slot, maxChars: Number.MAX_SAFE_INTEGER }).length, slot: room.slot }] : [];
    });
}

// ── the committed baseline (evals/baseline-prompts.json) ─────────────────────

type StepMode = Exclude<PromptMode, 'analysis'>;

/**
 * Prompt sizes as they were accepted, for CI: a change of the skills or of the builder's code that makes the prompts
 * grow, or pushes a mandatory rule out of them, does not go unnoticed. The learning gate does not use it: it measures
 * both sides with the same code.
 */
export interface PromptBaseline {
    what: string;
    skillsVersion: string;
    analysis: number;
    workflows: Record<string, { steps: number } & Record<StepMode, number>>;
    /** Mandatory rules that fitted no prompt when the baseline was taken, by skill. */
    hidden: Record<string, string[]>;
}

const STEP_MODES = PROMPT_MODES.filter((m): m is StepMode => m !== 'analysis');

export function promptBaseline(r: PromptReport): PromptBaseline {
    const workflows: PromptBaseline['workflows'] = {};
    for (const row of r.rows) {
        if (row.mode === 'analysis') { continue; }
        const w = workflows[row.at.split(' · ')[0]] ??= { steps: 0, full: 0, slim: 0, 'per-step': 0 };
        w[row.mode] += row.chars * row.steps;
        if (row.mode === 'full') { w.steps += row.steps; }
    }
    return {
        what: 'Characters of the prompts that build the golden workflows (design document not counted, about 4 per token), and the mandatory rules that fit none of them. Written by: npm run harness -- prompts baseline',
        skillsVersion: r.skillsVersion,
        analysis: r.rows.find(x => x.mode === 'analysis')?.chars ?? 0,
        workflows,
        hidden: Object.fromEntries(r.hidden.map(h => [h.skill, [...h.ids].sort()])),
    };
}

/** The prompts now against the committed baseline. Totals are compared over the golden workflows both have. */
export function checkPromptBaseline(base: PromptBaseline, now: PromptBaseline, limitPct: number): { problems: string[]; notes: string[]; summary: string } {
    const problems: string[] = [];
    const notes: string[] = [];
    const same = Object.keys(now.workflows).filter(k => base.workflows?.[k]?.steps === now.workflows[k].steps);
    const other = [...new Set([...Object.keys(base.workflows ?? {}), ...Object.keys(now.workflows)])].filter(k => !same.includes(k)).sort();
    if (other.length) { notes.push(`not compared, the golden workflow is new, changed or gone: ${other.join(', ')} — refresh the baseline (prompts baseline)`); }
    const sizes: string[] = [];
    const compare = (mode: PromptMode, before: number, after: number) => {
        if (!before) { return; }
        const pct = round2((100 * (after - before)) / before);
        if (pct) { sizes.push(`${mode} ${signed(pct)}%`); }
        if (pct > limitPct) {
            problems.push(`the ${mode} prompts grew by ${pct}% (${before.toLocaleString('en-US')} → ${after.toLocaleString('en-US')} characters, about ${approxTokens(after - before).toLocaleString('en-US')} tokens more); the limit is ${limitPct}% — shorten them, or accept the new size with "prompts baseline" and say in the commit what it buys`);
        }
    };
    compare('analysis', base.analysis, now.analysis);
    for (const m of STEP_MODES) { compare(m, same.reduce((n, k) => n + base.workflows[k][m], 0), same.reduce((n, k) => n + now.workflows[k][m], 0)); }
    for (const [skill, ids] of Object.entries(now.hidden)) {
        const fresh = ids.filter(id => !(base.hidden?.[skill] ?? []).includes(id));
        if (fresh.length) { problems.push(`${skill}: ${fresh.join(', ')} fit${fresh.length === 1 ? 's' : ''} no build prompt any more — a mandatory rule the model never sees`); }
    }
    for (const [skill, ids] of Object.entries(base.hidden ?? {})) {
        const shown = ids.filter(id => !(now.hidden[skill] ?? []).includes(id));
        if (shown.length) { notes.push(`${skill}: ${shown.join(', ')} left the list of rules no prompt shows`); }
    }
    return { problems, notes, summary: sizes.length ? `prompt size against the baseline: ${sizes.join(', ')}` : 'prompt size as in the baseline' };
}
