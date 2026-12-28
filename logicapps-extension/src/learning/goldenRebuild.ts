/**
 * Golden rebuild: every golden workflow is built again, step by step, through the extension's own
 * catalog assembly (assemblyPlan + assemble) with a given skills folder: the current skills for the
 * baseline, the changed copy for a candidate. The values each step needs are read from the golden
 * workflow, as a model that read the LLD perfectly would give them, so a difference between the two
 * rebuilds comes from the skills change and nothing else.
 *
 *   structuralMatchPct  Compare-WorkflowStructure.ps1 (trigger, action kinds, names, runAfter, connections, settings)
 *   valueMatchPct       per step built from the catalog: how much of the golden step it reproduces (leaf Dice)
 *   assembled           steps the catalog can build (the rest is written by the model, copied as it is)
 *   inventedLiterals    Test-LiteralProvenance.ps1 strict categories + entity / URL values no source has
 *   todos / validator   <TODO:…> left in the rebuild, validator errors
 *
 * The evidence for literals is the case LLD, its answers and the BASELINE skills text, so a candidate
 * cannot make its own invented value look grounded by adding it to the skills.
 * Deterministic, no AI call, no vscode import.
 */
import * as fs from 'fs';
import * as path from 'path';
import { SkillsLibrary } from '../skills/skillsLibrary';
import { assemble, assemblyPlan, checkAgainstEntry, getAt, leafPaths, unsupportedLiterals, type AssemblyPlan, type SlotAnswer } from '../builder/assemble';
import { clone, isObject, type Json, type JsonObject } from '../builder/workflowModel';
import { validateWorkflow } from '../builder/validate';
import { CATALOG_SKILL, DEFAULT_KIND, goldenWorkflowFile, projectStages, readGoldenWorkflow } from './domain';
import { listFiles, readText, tryReadJson } from './fsutil';
import { goldenReadiness, listGoldenCases, type GoldenCase, type GoldenReadiness, type ReviewState } from './goldenCases';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const STRUCTURAL = ['runAfter', 'actions', 'else', 'cases', 'default'];
const SP_CONFIG = 'inputs.serviceProviderConfiguration';
/** Compare-WorkflowStructure.ps1 component weights. */
export const STRUCTURE_WEIGHTS: Record<string, number> = { trigger: 15, actionKinds: 30, actionNames: 15, runAfterEdges: 25, connections: 10, settings: 5 };

export interface NodeResult {
    kind: 'trigger' | 'action';
    mode: 'assembled' | 'free-form';
    entryId?: string;
    /** Free-form steps: what the catalog would have to build (type, and the operation of a connector). */
    type?: string;
    /** 0..1: share of the golden step's leaves the rebuild reproduces (1 for a free-form step). */
    fidelity: number;
    todos: number;
    /** A few leaves the rebuild lost / added compared with the golden step. */
    lost?: string[];
    added?: string[];
}

export interface WorkflowRebuild {
    name: string;
    structuralMatchPct: number;
    components: Record<string, number>;
    nodes: Record<string, NodeResult>;
}

export interface CaseMetrics {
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

export interface CaseRebuild {
    id: string;
    title: string;
    review: ReviewState;
    workflows: WorkflowRebuild[];
    metrics: CaseMetrics;
    invented: string[];
    validatorErrors: string[];
    catalogFindings: string[];
    /** Resources of the project checked before the workflows, in their fixed order (domain.ts); left out when there are none. */
    stages?: Array<{ stage: string; files: number; errors: number }>;
    error?: string;
}

export interface GoldenRebuildReport {
    skillsVersion: string;
    cases: CaseRebuild[];
    totals: CaseMetrics & { cases: number; reviewed: number };
    readiness: GoldenReadiness;
    note?: string;
}

// ── small helpers ────────────────────────────────────────────────────────────

const round1 = (x: number) => Math.round(x * 10) / 10;
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/** A step without its wiring and child steps. */
function own(node: JsonObject): JsonObject {
    const o: JsonObject = {};
    for (const [k, v] of Object.entries(node)) { if (!STRUCTURAL.includes(k)) { o[k] = v; } }
    return o;
}

/** Dice coefficient over multisets (two empty sets = 1), as Compare-WorkflowStructure.ps1. */
export function dice(a: string[], b: string[]): number {
    if (!a.length && !b.length) { return 1; }
    const cnt = new Map<string, number>();
    for (const x of a) { cnt.set(x, (cnt.get(x) ?? 0) + 1); }
    let common = 0;
    for (const y of b) { const n = cnt.get(y) ?? 0; if (n > 0) { common++; cnt.set(y, n - 1); } }
    return (2 * common) / (a.length + b.length);
}

const leaves = (v: JsonObject) => leafPaths(v).map(l => `${l.path}=${stable(l.value)}`);

function leafDiff(expected: JsonObject, actual: JsonObject): { fidelity: number; lost: string[]; added: string[] } {
    const e = leaves(expected);
    const a = leaves(actual);
    const as = new Set(a);
    const es = new Set(e);
    const short = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}…` : s);
    return { fidelity: dice(e, a), lost: e.filter(x => !as.has(x)).slice(0, 4).map(short), added: a.filter(x => !es.has(x)).slice(0, 4).map(short) };
}

const countTodos = (v: unknown): number => (JSON.stringify(v ?? null).match(/<TODO:[^>]*>/g) ?? []).length;

// ── which catalog entries could have built a step ────────────────────────────

export function candidateEntries(lib: SkillsLibrary, kind: 'trigger' | 'action', node: JsonObject): string[] {
    const type = String(node.type ?? '').toLowerCase();
    if (!type) { return []; }
    const spc = getAt(node, SP_CONFIG);
    const op = isObject(spc) && typeof spc.operationId === 'string' ? spc.operationId : undefined;
    const sp = isObject(spc) && typeof spc.serviceProviderId === 'string' ? spc.serviceProviderId : undefined;
    const kinds = kind === 'trigger' ? ['trigger'] : ['action', 'connectorOperation'];
    const out: string[] = [];
    for (const e of lib.entriesOfKind(...kinds)) {
        const cv = lib.codeViewObject(e.id, 'golden rebuild')?.value;
        if (!cv || String(cv.type ?? '').toLowerCase() !== type) { continue; }
        const cspc = getAt(cv, SP_CONFIG);
        if (op || isObject(cspc)) {
            if (!isObject(cspc) || cspc.operationId !== op) { continue; }
            if (sp && typeof cspc.serviceProviderId === 'string' && cspc.serviceProviderId !== sp) { continue; }
        }
        out.push(e.id);
    }
    return out.sort();
}

/** The values a perfect model would give for this entry: read from the golden step at the entry's own paths. */
export function answerFromNode(plan: AssemblyPlan, node: JsonObject): { answer: SlotAnswer; connectionKeys: string[] } {
    const parameters: Record<string, unknown> = {};
    for (const s of plan.slots) {
        const v = getAt(node, s.path);
        if (v !== undefined) { parameters[s.name] = clone(v as Json); }
    }
    for (const a of plan.arrays) {
        const v = getAt(node, a.path);
        if (Array.isArray(v)) { parameters[a.root] = clone(v as Json); }
    }
    const settings: Record<string, unknown> = {};
    for (const s of plan.settings) {
        if (plan.slots.some(x => x.path === s.path)) { continue; }
        const v = getAt(node, s.path);
        // A setting the golden step does not have is not mentioned: the catalog's project default applies,
        // as it does when a model leaves it out.
        if (v !== undefined) { settings[s.id] = clone(v as Json); }
    }
    const conn = plan.connection ? getAt(node, plan.connection.path) : undefined;
    const answer: SlotAnswer = { parameters, settings };
    if (typeof conn === 'string' && conn) { answer.connection = conn; }
    return { answer, connectionKeys: typeof conn === 'string' && conn ? [conn] : [] };
}

/** Rebuilds one step with the library: the best-fitting assemblable entry, else the step as the model wrote it. */
function rebuildNode(lib: SkillsLibrary, kind: 'trigger' | 'action', node: JsonObject, findings: string[], where: string): { def: JsonObject; result: NodeResult } {
    const golden = own(node);
    let best: { id: string; def: JsonObject; score: number; warnings: number } | undefined;
    const ids = candidateEntries(lib, kind, node);
    for (const id of ids) {
        const plan = assemblyPlan(lib, id);
        if (typeof plan === 'string') { continue; }
        const { answer, connectionKeys } = answerFromNode(plan, node);
        let res;
        try { res = assemble(plan, answer, { connectionKeys }); } catch { continue; }
        const def = own(res.definition);
        const score = dice(leaves(golden), leaves(def));
        if (!best || score > best.score || (score === best.score && res.warnings.length < best.warnings)) {
            best = { id, def, score, warnings: res.warnings.length };
        }
    }
    if (best && best.score > 0) {
        const d = leafDiff(golden, best.def);
        return {
            def: best.def,
            result: { kind, mode: 'assembled', entryId: best.id, fidelity: d.fidelity, todos: countTodos(best.def), ...(d.lost.length ? { lost: d.lost } : {}), ...(d.added.length ? { added: d.added } : {}) },
        };
    }
    // Written by the model: the skills only check it (as the extension does after a free-form step).
    if (ids.length === 1) {
        for (const f of checkAgainstEntry(lib, ids[0], golden)) { findings.push(`${where}: ${f.rule} ${f.message}`); }
    }
    const op = getAt(node, `${SP_CONFIG}.operationId`);
    const type = `${String(node.type ?? '')}${typeof op === 'string' ? ` ${op}` : ''}`;
    return { def: clone(golden), result: { kind, mode: 'free-form', ...(ids.length === 1 ? { entryId: ids[0] } : {}), ...(type ? { type } : {}), fidelity: 1, todos: countTodos(golden) } };
}

/** Rebuilds a whole definition (containers recursively), keeping the golden wiring. */
export function rebuildDefinition(lib: SkillsLibrary, definition: JsonObject, findings: string[] = [], prefix = ''): { definition: JsonObject; nodes: Record<string, NodeResult> } {
    const nodes: Record<string, NodeResult> = {};
    const out: JsonObject = clone(definition);
    const triggers: JsonObject = {};
    for (const [name, t] of Object.entries(isObject(definition.triggers) ? definition.triggers : {})) {
        if (!isObject(t)) { continue; }
        const r = rebuildNode(lib, 'trigger', t, findings, `${prefix}${name}`);
        nodes[name] = r.result;
        triggers[name] = r.def;
    }
    out.triggers = triggers;
    const walk = (actions: JsonObject): JsonObject => {
        const res: JsonObject = {};
        for (const [name, a] of Object.entries(actions)) {
            if (!isObject(a)) { continue; }
            const r = rebuildNode(lib, 'action', a, findings, `${prefix}${name}`);
            nodes[name] = r.result;
            const def: JsonObject = { ...r.def };
            for (const k of ['actions', 'else', 'cases', 'default'] as const) { delete def[k]; }
            if (isObject(a.runAfter)) { def.runAfter = clone(a.runAfter); }
            if (isObject(a.actions)) { def.actions = walk(a.actions); }
            if (isObject(a.else)) { def.else = { ...clone(a.else), actions: walk(isObject(a.else.actions) ? a.else.actions : {}) }; }
            if (isObject(a.cases)) {
                const cases: JsonObject = {};
                for (const [cn, c] of Object.entries(a.cases)) {
                    if (isObject(c)) { cases[cn] = { ...clone(c), actions: walk(isObject(c.actions) ? c.actions : {}) }; }
                }
                def.cases = cases;
            }
            if (isObject(a.default)) { def.default = { ...clone(a.default), actions: walk(isObject(a.default.actions) ? a.default.actions : {}) }; }
            res[name] = def;
        }
        return res;
    };
    out.actions = walk(isObject(definition.actions) ? definition.actions : {});
    return { definition: out, nodes };
}

// ── Compare-WorkflowStructure.ps1 (workflow level) ───────────────────────────

function allActions(actions: unknown, list: Array<[string, JsonObject]>): void {
    if (!isObject(actions)) { return; }
    for (const [name, n] of Object.entries(actions)) {
        if (!isObject(n)) { continue; }
        list.push([name, n]);
        if (isObject(n.actions)) { allActions(n.actions, list); }
        if (isObject(n.else) && isObject(n.else.actions)) { allActions(n.else.actions, list); }
        if (isObject(n.cases)) { for (const c of Object.values(n.cases)) { if (isObject(c)) { allActions(c.actions, list); } } }
        if (isObject(n.default) && isObject(n.default.actions)) { allActions(n.default.actions, list); }
    }
}

export function workflowStructure(doc: Obj): Record<string, string[]> {
    const def: Obj = isObject(doc?.definition) ? doc.definition : {};
    const trig: string[] = [];
    const conns: string[] = [];
    for (const t of Object.values(isObject(def.triggers) ? def.triggers : {})) {
        const sp = isObject(t) ? getAt(t, SP_CONFIG) : undefined;
        trig.push(`${isObject(t) ? t.type ?? '' : ''}|${isObject(sp) ? sp.operationId ?? '' : ''}`);
        if (isObject(sp) && sp.connectionName) { conns.push(String(sp.connectionName)); }
    }
    const list: Array<[string, JsonObject]> = [];
    allActions(def.actions, list);
    const kinds: string[] = [];
    const names: string[] = [];
    const edges: string[] = [];
    for (const [name, n] of list) {
        const sp = getAt(n, SP_CONFIG);
        kinds.push(`${n.type ?? ''}|${n.kind ?? ''}|${isObject(sp) ? sp.operationId ?? '' : ''}`);
        names.push(name);
        if (isObject(sp) && sp.connectionName) { conns.push(String(sp.connectionName)); }
        if (isObject(n.runAfter)) {
            for (const [r, st] of Object.entries(n.runAfter)) { edges.push(`${r}->${name}:${(Array.isArray(st) ? st.map(String) : [String(st)]).sort().join(',')}`); }
        }
    }
    const raw = JSON.stringify(doc);
    const settings = [...new Set([...raw.matchAll(/appsetting\('([^']+)'\)/g)].map(m => m[1]))].sort();
    return { trigger: trig, actionKinds: kinds, actionNames: names, runAfterEdges: edges, connections: [...new Set(conns)].sort(), settings };
}

export function compareStructure(expected: Obj, actual: Obj): { pct: number; components: Record<string, number> } {
    const e = workflowStructure(expected);
    const a = workflowStructure(actual);
    let total = 0;
    let wsum = 0;
    const components: Record<string, number> = {};
    for (const [k, w] of Object.entries(STRUCTURE_WEIGHTS)) {
        const s = dice(e[k], a[k]);
        components[k] = round1(s * 100);
        total += s * w;
        wsum += w;
    }
    return { pct: round1((100 * total) / wsum), components };
}

// ── Test-LiteralProvenance.ps1 (strict categories, workflow level) ───────────

/** Lower-cased text of every skills / catalog JSON outside evals (the SKILL source of the provenance check). */
export function skillsEvidenceText(skillsRoot: string): string {
    const parts: string[] = [];
    for (const rel of listFiles(skillsRoot, { skip: r => /(^|\/)evals(\/|$)/.test(r) })) {
        if (!rel.endsWith('.json') || rel.endsWith('/index.json') || rel === 'index.json') { continue; }
        try { parts.push(readText(path.join(skillsRoot, ...rel.split('/'))).toLowerCase()); } catch { /* unreadable: no evidence */ }
    }
    return parts.join('\n');
}

function answersText(file: string | undefined): string {
    if (!file) { return ''; }
    const j = tryReadJson<Obj>(file);
    if (!j) { return ''; }
    const rows: Obj[] = Array.isArray(j.questions) ? j.questions : Array.isArray(j.answers) ? j.answers : Array.isArray(j) ? j : [];
    return rows.filter(q => q && typeof q === 'object' && (q.status === undefined || ['answered', 'assumed'].includes(String(q.status))))
        .map(q => `${q.answer ?? ''} ${q.proposedDefault ?? ''}`).join('\n').toLowerCase();
}

/** Literals of a rebuilt workflow that trace to no source: setting, map and connection names, entity / URL values. */
export function inventedLiterals(folder: string, doc: Obj, evidence: string): string[] {
    const out = new Set<string>();
    const seen = new Set<string>();
    const add = (cat: string, value: string) => {
        if (!value || value.length < 3 || /<TODO:|^@/.test(value)) { return; }
        const key = `${cat}|${value}`;
        if (seen.has(key)) { return; }
        seen.add(key);
        if (!evidence.includes(value.toLowerCase())) { out.add(`${cat} ${value}`); }
    };
    add('folder', folder);
    const def: Obj = isObject(doc?.definition) ? doc.definition : {};
    const raw = JSON.stringify(doc);
    for (const m of raw.matchAll(/appsetting\('([^']+)'\)/g)) { add('setting', m[1]); }
    const nodes: JsonObject[] = Object.values(isObject(def.triggers) ? def.triggers : {}).filter(isObject) as JsonObject[];
    const list: Array<[string, JsonObject]> = [];
    allActions(def.actions, list);
    nodes.push(...list.map(([, n]) => n));
    for (const n of nodes) {
        const t = String(n.type ?? '').toLowerCase();
        const map = getAt(n, 'inputs.map.name');
        if ((t === 'liquid' || t === 'xslt') && typeof map === 'string') { add('map', map); }
        const conn = getAt(n, `${SP_CONFIG}.connectionName`) ?? getAt(n, 'inputs.host.connection.referenceName');
        if (typeof conn === 'string') { add('connection', conn); }
        for (const v of unsupportedLiterals(own(n), evidence)) { add('value', v); }
    }
    return [...out].sort();
}

// ── measuring a skills root ──────────────────────────────────────────────────

const zero = (): CaseMetrics => ({ nodes: 0, assembled: 0, assembledPct: 0, structuralMatchPct: 0, valueMatchPct: 0, inventedLiterals: 0, todos: 0, validatorErrors: 0, catalogFindings: 0 });

function caseMetrics(workflows: WorkflowRebuild[], invented: string[], validatorErrors: string[], catalogFindings: string[]): CaseMetrics {
    const all = workflows.flatMap(w => Object.values(w.nodes));
    const asm = all.filter(n => n.mode === 'assembled');
    return {
        nodes: all.length,
        assembled: asm.length,
        assembledPct: all.length ? round1((100 * asm.length) / all.length) : 0,
        structuralMatchPct: workflows.length ? round1(workflows.reduce((s, w) => s + w.structuralMatchPct, 0) / workflows.length) : 0,
        valueMatchPct: asm.length ? round1((100 * asm.reduce((s, n) => s + n.fidelity, 0)) / asm.length) : 0,
        inventedLiterals: invented.length,
        todos: all.reduce((s, n) => s + n.todos, 0),
        validatorErrors: validatorErrors.length,
        catalogFindings: catalogFindings.length,
    };
}

/** Rebuilds one golden case with the library. */
export function rebuildCase(lib: SkillsLibrary, c: GoldenCase, skillsEvidence: string): CaseRebuild {
    const workflows: WorkflowRebuild[] = [];
    const invented: string[] = [];
    const validatorErrors: string[] = [];
    const catalogFindings: string[] = [];
    const checked = { stages: [] as NonNullable<CaseRebuild['stages']> };
    const stages = () => (checked.stages.length ? checked : {});
    try {
        for (const s of projectStages(c.expectedDir, lib.registry)) {
            checked.stages.push({ stage: s.stage, files: s.files, errors: s.errors.length });
            validatorErrors.push(...s.errors.map(e => `${s.stage}: ${e}`));
        }
        const lld = c.lld ? readText(c.lld).toLowerCase() : '';
        const evidence = `${lld}\n${answersText(c.answers)}\n${skillsEvidence}`;
        for (const wf of c.workflows) {
            const doc = readGoldenWorkflow(c.expectedDir, wf);
            if (!doc || !isObject(doc.definition)) { validatorErrors.push(`${wf}: expected/${goldenWorkflowFile(wf)} is not a valid workflow`); continue; }
            const { definition, nodes } = rebuildDefinition(lib, doc.definition as JsonObject, catalogFindings, `${wf}/`);
            const rebuilt = { ...doc, definition };
            const s = compareStructure(doc, rebuilt);
            workflows.push({ name: wf, structuralMatchPct: s.pct, components: s.components, nodes });
            for (const lit of inventedLiterals(wf, rebuilt, evidence)) { invented.push(`${wf}: ${lit}`); }
            for (const i of validateWorkflow({ definition, kind: typeof doc.kind === 'string' ? doc.kind : DEFAULT_KIND }, lib.registry)) {
                if (i.severity === 'error') { validatorErrors.push(`${wf}: ${i.rule ?? ''} ${i.message}`.replace(/\s+/g, ' ').trim()); }
            }
        }
        return { id: c.id, title: c.title, review: c.review, workflows, invented, validatorErrors, catalogFindings, ...stages(), metrics: caseMetrics(workflows, invented, validatorErrors, catalogFindings) };
    } catch (e) {
        return { id: c.id, title: c.title, review: c.review, workflows, invented, validatorErrors, catalogFindings, ...stages(), metrics: zero(), error: (e as Error).message.slice(0, 300) };
    }
}

/**
 * Rebuilds every golden case of a hub / central repo root (root/skills + root/evals/golden).
 * `evidenceRoot` names the skills whose text counts as literal evidence (the baseline's when a candidate is measured).
 */
export function measureGoldenRebuild(root: string, opts: { evidenceRoot?: string } = {}): GoldenRebuildReport {
    const cases = listGoldenCases(root);
    const readiness = goldenReadiness(root, cases);
    const empty = (note: string): GoldenRebuildReport => ({ skillsVersion: 'unknown', cases: [], totals: { ...zero(), cases: 0, reviewed: 0 }, readiness, note });
    const skillsRoot = path.join(root, 'skills');
    if (!fs.existsSync(path.join(skillsRoot, CATALOG_SKILL, 'assets', 'index.json'))) { return empty(`no skills folder (skills/${CATALOG_SKILL}) — golden rebuild skipped`); }
    if (!cases.length) { return empty('no golden cases (evals/golden) — golden rebuild skipped'); }
    let lib: SkillsLibrary;
    try { lib = SkillsLibrary.load(skillsRoot, 'managed'); } catch (e) { return empty(`skills could not be loaded: ${(e as Error).message}`); }
    const evidence = skillsEvidenceText(path.join(opts.evidenceRoot ?? root, 'skills'));
    const results = cases.map(c => rebuildCase(lib, c, evidence));
    const wfs = results.flatMap(r => r.workflows);
    const t = caseMetrics(wfs, results.flatMap(r => r.invented), results.flatMap(r => r.validatorErrors), results.flatMap(r => r.catalogFindings));
    return { skillsVersion: lib.version, cases: results, totals: { ...t, cases: results.length, reviewed: results.filter(r => r.review === 'reviewed').length }, readiness };
}

// ── comparing two rebuilds (the gate) ────────────────────────────────────────

export interface GoldenComparison {
    regressions: string[];
    improvements: string[];
    /** One line: what moved, baseline → candidate. */
    summary: string;
    before: GoldenRebuildReport['totals'];
    after: GoldenRebuildReport['totals'];
}

const EPS_PCT = 0.05;
const EPS_FID = 0.005;

/** What a candidate rebuild lost or gained against the baseline rebuild. Every case guards against regressions; reviewed cases also measure accuracy. */
export function compareGoldenRebuild(base: GoldenRebuildReport, cand: GoldenRebuildReport): GoldenComparison {
    const regressions: string[] = [];
    const improvements: string[] = [];
    const byId = new Map(cand.cases.map(c => [c.id, c]));
    for (const b of base.cases) {
        const c = byId.get(b.id);
        const tag = `${b.id}${b.review === 'reviewed' ? '' : ' (unreviewed)'}`;
        if (!c) { regressions.push(`${tag}: no longer rebuilt`); continue; }
        if (c.error && !b.error) { regressions.push(`${tag}: rebuild failed — ${c.error}`); continue; }
        const cw = new Map(c.workflows.map(w => [w.name, w]));
        for (const bw of b.workflows) {
            const w = cw.get(bw.name);
            if (!w) { regressions.push(`${tag}/${bw.name}: workflow no longer rebuilt`); continue; }
            if (w.structuralMatchPct < bw.structuralMatchPct - EPS_PCT) {
                const worse = Object.keys(bw.components).filter(k => (w.components[k] ?? 0) < bw.components[k]).map(k => `${k} ${bw.components[k]} → ${w.components[k]}`);
                regressions.push(`${tag}/${bw.name}: structure ${bw.structuralMatchPct}% → ${w.structuralMatchPct}% (${worse.join(', ')})`);
            } else if (w.structuralMatchPct > bw.structuralMatchPct + EPS_PCT) {
                improvements.push(`${tag}/${bw.name}: structure ${bw.structuralMatchPct}% → ${w.structuralMatchPct}%`);
            }
            for (const [name, bn] of Object.entries(bw.nodes)) {
                const n = w.nodes[name];
                const at = `${tag}/${bw.name}/${name}`;
                if (!n) { regressions.push(`${at}: step missing from the rebuild`); continue; }
                if (bn.mode === 'assembled' && n.mode !== 'assembled') {
                    regressions.push(`${at}: no longer built from the catalog (was ${bn.entryId}) — the model would have to write it`);
                    continue;
                }
                if (bn.mode !== 'assembled' && n.mode === 'assembled') {
                    improvements.push(`${at}: now built from catalog entry ${n.entryId} (${Math.round(n.fidelity * 100)}% of the golden step)`);
                    continue;
                }
                if (n.mode === 'assembled') {
                    if (n.fidelity < bn.fidelity - EPS_FID) {
                        const what = [...(n.lost ?? []).filter(x => !(bn.lost ?? []).includes(x)).map(x => `lost ${x}`), ...(n.added ?? []).filter(x => !(bn.added ?? []).includes(x)).map(x => `added ${x}`)].slice(0, 2);
                        regressions.push(`${at}: reproduces ${Math.round(bn.fidelity * 100)}% → ${Math.round(n.fidelity * 100)}% of the golden step via ${n.entryId}${what.length ? ` (${what.join('; ')})` : ''}`);
                    } else if (n.fidelity > bn.fidelity + EPS_FID) {
                        improvements.push(`${at}: reproduces ${Math.round(bn.fidelity * 100)}% → ${Math.round(n.fidelity * 100)}% of the golden step via ${n.entryId}`);
                    }
                }
                if (n.todos > bn.todos) { regressions.push(`${at}: ${n.todos - bn.todos} more <TODO:…> (a value the catalog now asks for that the golden step does not have)`); }
                else if (n.todos < bn.todos) { improvements.push(`${at}: ${bn.todos - n.todos} fewer <TODO:…>`); }
            }
        }
        const bi = new Set(b.invented);
        const ci = new Set(c.invented);
        for (const x of c.invented) { if (!bi.has(x)) { regressions.push(`${tag}: invented literal ${x}`); } }
        for (const x of b.invented) { if (!ci.has(x)) { improvements.push(`${tag}: no longer invents ${x}`); } }
        const bv = new Set(b.validatorErrors);
        const cv = new Set(c.validatorErrors);
        for (const x of c.validatorErrors) { if (!bv.has(x)) { regressions.push(`${tag}: validator error ${x}`); } }
        for (const x of b.validatorErrors) { if (!cv.has(x)) { improvements.push(`${tag}: validator error gone: ${x}`); } }
    }
    const a = base.totals;
    const z = cand.totals;
    const arrow = (x: number, y: number, unit = '') => (x === y ? `${x}${unit}` : `${x}${unit} → ${y}${unit}`);
    const summary = base.cases.length
        ? `${base.cases.length} case(s), ${a.reviewed} reviewed · structure ${arrow(a.structuralMatchPct, z.structuralMatchPct, '%')} · values ${arrow(a.valueMatchPct, z.valueMatchPct, '%')} · built from catalog ${arrow(a.assembled, z.assembled)}/${a.nodes} · invented ${arrow(a.inventedLiterals, z.inventedLiterals)} · TODOs ${arrow(a.todos, z.todos)} · validator errors ${arrow(a.validatorErrors, z.validatorErrors)}`
        : (base.note ?? 'no golden cases');
    return { regressions, improvements, summary, before: a, after: z };
}

/** Markdown table of a rebuild (CLI and reports). */
export function rebuildMarkdown(r: GoldenRebuildReport): string {
    const lines = [`# Golden rebuild — skills ${r.skillsVersion}`, ''];
    if (r.note) { lines.push(r.note, ''); }
    lines.push(`Golden cases: ${r.readiness.cases} (${r.readiness.reviewed} reviewed, ${r.readiness.stale} stale, ${r.readiness.unreviewed} unreviewed), ${r.readiness.workflows} workflows.`, '');
    if (!r.cases.length) { return lines.join('\n'); }
    lines.push('| Case | Review | Structure % | Values % | Built from catalog | Invented | TODOs | Validator errors |', '|---|---|---|---|---|---|---|---|');
    for (const c of r.cases) {
        const m = c.metrics;
        lines.push(`| ${c.id} | ${c.review} | ${m.structuralMatchPct} | ${m.valueMatchPct} | ${m.assembled}/${m.nodes} | ${m.inventedLiterals} | ${m.todos} | ${m.validatorErrors} |${c.error ? ` error: ${c.error}` : ''}`);
    }
    const t = r.totals;
    lines.push(`| **all** | ${t.reviewed}/${t.cases} | ${t.structuralMatchPct} | ${t.valueMatchPct} | ${t.assembled}/${t.nodes} | ${t.inventedLiterals} | ${t.todos} | ${t.validatorErrors} |`, '');
    for (const c of r.cases.filter(x => x.stages?.length)) { lines.push(`${c.id}: ${c.stages!.map(s => `${s.stage} ${s.errors ? `${s.errors} error(s)` : s.files ? 'ok' : 'none'}`).join(' → ')}`, ''); }
    lines.push('Numbers against unreviewed cases show agreement with an earlier build, not accuracy (evals/README.md).', '');
    return lines.join('\n');
}
