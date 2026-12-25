/**
 * The only edits the learning agent can make to the skills, each checked against the hub policy
 * and the governance rules before it is applied to a working copy:
 *   - never the protected skills (policy.protectedSkills: governance-*, quality-gates, the validator skill)
 *   - never a mandatory anchor rule (Test-SkillsSecurity anchors), never a rule's level
 *   - never a verification tier upgrade; learned catalog entries are documentedUnverified (LRN-02)
 *   - learned shapes carry their evidence (GOV-05) — `learned:<proposal>` in verification.evidence
 *   - no injection / unsafe-command / secret text, no URLs (sanitised observations only)
 */
import * as fs from 'fs';
import * as path from 'path';
import { normHashText, readJson, removeFile, stringifyLike, writeFileAtomic } from './fsutil';
import { appendJsonItem, getAtPath, nodeAt, parseWithPositions, setJsonValue, splitPath, type PathSeg } from './jsonSplice';
import { CATALOG_SKILL } from './domain';
import { ANCHORS, scanText } from './lint';
import type { Cluster, LearningPolicy, Operation, ReleaseRecord, Risk } from './types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const CATALOG_DIR = `skills/${CATALOG_SKILL}/assets/catalog`;
const SET_FIELD_ROOTS = new Set(['shape', 'codeView', 'parameters', 'pitfalls', 'summary', 'codeViewNote', 'examples', 'tags', 'settings', 'standards', 'projectStandard', 'antiPatterns', 'limits']);
const ENTRY_KINDS = new Set(['trigger', 'action', 'connection', 'connectorOperation', 'httpEndpoint', 'setting', 'conditionOperator', 'conditionPattern', 'loopPattern', 'expressionSyntax', 'expressionFunction', 'expressionPattern', 'expressionPitfall', 'pattern', 'standard', 'rule', 'configuration', 'appSetting', 'finding', 'decisionTable']);
const RISK_ORDER: Risk[] = ['low', 'medium', 'high'];

export const riskRank = (r: Risk) => RISK_ORDER.indexOf(r);

export interface OpContext {
    root: string;
    policy: LearningPolicy;
    proposalId: string;
    cluster: Cluster;
    releases: ReleaseRecord[];
}

function globMatch(name: string, glob: string): boolean {
    return new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(name);
}

/** Skill folder names (the governed naming rule) — never a path. */
export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Files a learned release may restore — repo-relative source files only, no traversal. */
export const RELEASE_FILE = new RegExp(`^(skills/[a-z0-9-]+/assets/rules\\.json|skills/${CATALOG_SKILL}/assets/catalog/[a-z0-9-]+\\.json|skills/[a-z0-9-]+/evals/[A-Za-z0-9._/-]+\\.json)$`);
export const safeReleasePath = (p: string) => RELEASE_FILE.test(p) && !p.split('/').some(s => s === '..' || s === '.' || s === '');

export function isProtectedSkill(policy: LearningPolicy, skill: string): boolean {
    return policy.protectedSkills.some(g => globMatch(skill, g));
}

const skillRulesFile = (root: string, skill: string) => path.join(root, 'skills', skill, 'assets', 'rules.json');
const activationFile = (root: string, skill: string) => path.join(root, 'skills', skill, 'evals', 'activation.json');

const catalogCache = new Map<string, { sig: string; entries: Map<string, { file: string; entry: Obj }> }>();

/** Every catalog entry of a tree, cached until a catalog file changes (size + mtime). */
function catalogOf(root: string): Map<string, { file: string; entry: Obj }> {
    const dir = path.join(root, CATALOG_DIR);
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort() : [];
    const sig = names.map(n => { const st = fs.statSync(path.join(dir, n)); return `${n}:${st.size}:${st.mtimeMs}`; }).join('|');
    const hit = catalogCache.get(root);
    if (hit && hit.sig === sig) { return hit.entries; }
    const entries = new Map<string, { file: string; entry: Obj }>();
    for (const f of names) {
        for (const e of readJson<Obj>(path.join(dir, f)).entries ?? []) { if (e && typeof e.id === 'string' && !entries.has(e.id)) { entries.set(e.id, { file: `${CATALOG_DIR}/${f}`, entry: e }); } }
    }
    if (catalogCache.size > 16) { catalogCache.clear(); }
    catalogCache.set(root, { sig, entries });
    return entries;
}

/** Catalog file (repo-relative) holding an entry id. */
export function findCatalogFile(root: string, id: string): string | undefined {
    return catalogOf(root).get(id)?.file;
}

/** A catalog entry (a deep copy — callers may not mutate the cache). */
export function readCatalogEntry(root: string, id: string): Obj | undefined {
    const e = catalogOf(root).get(id)?.entry;
    return e ? JSON.parse(JSON.stringify(e)) : undefined;
}

/** Resolves `shape.<definition path>` to the path inside the entry's codeView (single-key wrapper aware). */
export function resolveEntryPath(entry: Obj, p: string): PathSeg[] {
    const segs = splitPath(p);
    if (segs[0] !== 'shape') { return segs; }
    const cv = entry.codeView;
    if (!cv || typeof cv !== 'object' || Array.isArray(cv)) { throw new Error(`${entry.id} has no codeView object to change`); }
    if (typeof cv.type === 'string') { return ['codeView', ...segs.slice(1)]; }
    const keys = Object.keys(cv);
    if (keys.length === 1 && cv[keys[0]] && typeof cv[keys[0]] === 'object') { return ['codeView', keys[0], ...segs.slice(1)]; }
    throw new Error(`${entry.id} codeView holds several shapes — name the full codeView path`);
}

function texts(op: Operation): string[] {
    const out: string[] = [];
    const collect = (v: unknown) => {
        if (typeof v === 'string') { out.push(v); }
        else if (Array.isArray(v)) { v.forEach(collect); }
        else if (v && typeof v === 'object') { Object.values(v as Obj).forEach(collect); }
    };
    collect(op);
    return out;
}

/** Policy / governance violations of one operation (empty = allowed). */
export function checkOperation(op: Operation, ctx: OpContext): string[] {
    const v: string[] = [];
    const { root, policy } = ctx;
    if (!policy.allowedOperations.includes(op.op)) { return [`${op.op} is not allowed by the hub policy`]; }
    for (const t of texts(op)) {
        const hits = scanText('proposal', t);
        if (hits.length) { v.push(`unsafe text in ${op.op}: ${hits[0]}`); }
        if (/\bhttps?:\/\//i.test(t)) { v.push(`${op.op} contains a URL — learned content may not carry endpoints (GRD-01)`); }
    }
    const skillOk = (skill: string) => {
        if (typeof skill !== 'string' || !SKILL_NAME.test(skill)) { v.push(`"${String(skill).slice(0, 60)}" is not a skill name`); return false; }
        if (!fs.existsSync(skillRulesFile(root, skill))) { v.push(`unknown skill ${skill}`); return false; }
        if (isProtectedSkill(policy, skill)) { v.push(`${skill} is protected — only its owners change it`); return false; }
        return true;
    };
    switch (op.op) {
        case 'catalog.setField': {
            if (isProtectedSkill(policy, CATALOG_SKILL)) { v.push(`${CATALOG_SKILL} is protected`); break; }
            const entry = readCatalogEntry(root, op.id);
            if (!entry) { v.push(`catalog entry ${op.id} does not exist`); break; }
            let segs: PathSeg[];
            try { segs = splitPath(op.path); } catch (e) { v.push((e as Error).message); break; }
            const first = String(segs[0]);
            if (!SET_FIELD_ROOTS.has(first)) { v.push(`catalog.setField may not change "${first}" (id, kind, verification, skills and profiles are owner-only)`); }
            if (first === 'settings' && !['projectDefaults', 'applicable'].includes(String(segs[1]))) { v.push('only settings.projectDefaults / settings.applicable may change'); }
            try { resolveEntryPath(entry, op.path); } catch (e) { v.push((e as Error).message); }
            if (op.value === undefined) { v.push('catalog.setField needs a value'); }
            break;
        }
        case 'catalog.addEntry': {
            if (isProtectedSkill(policy, CATALOG_SKILL)) { v.push(`${CATALOG_SKILL} is protected`); break; }
            const e = op.entry as Obj;
            if (!/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_-]+)+$/.test(String(e?.id ?? ''))) { v.push('entry id must look like kind.group.name'); break; }
            if (findCatalogFile(root, e.id)) { v.push(`catalog entry ${e.id} already exists`); }
            if (!/^[a-z-]+\.json$/.test(op.file) || !fs.existsSync(path.join(root, CATALOG_DIR, op.file))) { v.push(`catalog file ${op.file} does not exist`); }
            if (!ENTRY_KINDS.has(e.kind)) { v.push(`unknown entry kind ${e.kind}`); }
            for (const k of ['title', 'summary']) { if (typeof e[k] !== 'string' || e[k].length < 3) { v.push(`entry needs ${k}`); } }
            if (!e.codeView || typeof e.codeView !== 'object') { v.push('a learned entry needs the observed codeView shape (LRN-04: copied as accepted)'); }
            // Model output: names are checked as names before they are ever used to build a path.
            if (e.skills !== undefined && !Array.isArray(e.skills)) { v.push('entry skills must be a list of skill names'); }
            for (const s of Array.isArray(e.skills) ? e.skills : []) {
                if (typeof s !== 'string' || !SKILL_NAME.test(s)) { v.push(`entry names "${String(s).slice(0, 60)}", which is not a skill name`); }
                else if (!fs.existsSync(skillRulesFile(root, s))) { v.push(`entry names unknown skill ${s}`); }
            }
            if (e.verification?.tier && e.verification.tier !== 'documentedUnverified') { v.push('a learned entry is documentedUnverified until a designer export proves it (LRN-02)'); }
            break;
        }
        case 'rules.addRule': {
            if (!skillOk(op.skill)) { break; }
            if (!['must', 'mustNot', 'should', 'shouldNot'].includes(op.level)) { v.push(`level ${op.level} is not allowed`); }
            if (!op.text || op.text.length < 20 || op.text.length > 600) { v.push('rule text must be 20-600 characters'); }
            break;
        }
        case 'rules.editRule': {
            if (!skillOk(op.skill)) { break; }
            const s = readJson<Obj>(skillRulesFile(root, op.skill));
            if (!(s.rules ?? []).some((r: Obj) => r.id === op.id)) { v.push(`${op.skill} has no rule ${op.id}`); }
            if (ANCHORS[op.skill]?.[op.id]) { v.push(`${op.id} is a mandatory anchor rule — never changed automatically`); }
            if (op.text !== undefined && (op.text.length < 20 || op.text.length > 600)) { v.push('rule text must be 20-600 characters'); }
            if ((op as Obj).level !== undefined) { v.push('a rule level is never changed by the learning agent'); }
            break;
        }
        case 'rules.addNote':
            if (skillOk(op.skill) && (!op.text || op.text.length < 10 || op.text.length > 1200)) { v.push('note text must be 10-1200 characters'); }
            break;
        case 'rules.addDecisionRow': {
            if (!skillOk(op.skill)) { break; }
            const dt = (readJson<Obj>(skillRulesFile(root, op.skill)).decisionTables ?? []).find((d: Obj) => d.id === op.table);
            if (!dt) { v.push(`${op.skill} has no decision table ${op.table}`); break; }
            const cols = Object.keys(dt.rows?.[0] ?? {});
            const got = Object.keys(op.row ?? {});
            if (cols.length && (got.length !== cols.length || got.some(k => !cols.includes(k)))) { v.push(`row must have exactly the columns ${cols.join(', ')}`); }
            break;
        }
        case 'rules.addAntiPattern': {
            if (!skillOk(op.skill)) { break; }
            const rows: Obj[] = readJson<Obj>(skillRulesFile(root, op.skill)).antiPatterns ?? [];
            const cols = Object.keys(rows[0] ?? {});
            const got = Object.keys(op.row ?? {});
            if (cols.length && (got.length !== cols.length || got.some(k => !cols.includes(k)))) { v.push(`anti-pattern row must have exactly the columns ${cols.join(', ')}`); }
            break;
        }
        case 'evals.addActivation': {
            if (!skillOk(op.skill)) { break; }
            if (!fs.existsSync(activationFile(root, op.skill))) { v.push(`${op.skill} has no evals/activation.json`); }
            if (!op.prompt || op.prompt.length < 10 || op.prompt.length > 300) { v.push('activation prompt must be 10-300 characters'); }
            if (op.kind !== 'should' && op.kind !== 'should_not') { v.push('kind must be should or should_not'); }
            if (op.belongsTo && (!SKILL_NAME.test(String(op.belongsTo)) || !fs.existsSync(skillRulesFile(root, op.belongsTo)))) { v.push(`belongsTo names unknown skill ${String(op.belongsTo).slice(0, 60)}`); }
            break;
        }
        case 'release.revert': {
            const r = ctx.releases.find(x => x.version === op.release);
            if (!r) { v.push(`release ${op.release} not found`); break; }
            if (!Array.isArray(r.files) || r.files.some(f => !f || typeof f.path !== 'string' || !safeReleasePath(f.path) || (f.before !== null && typeof f.before !== 'string'))) {
                v.push(`release ${op.release} has an unsafe or malformed file list — a person must review it`);
                break;
            }
            for (const f of r.files) {
                const p = path.join(root, ...f.path.split('/'));
                const cur = fs.existsSync(p) ? normHashText(fs.readFileSync(p, 'utf8')) : null;
                if (cur !== f.afterHash) { v.push(`${f.path} changed after ${op.release} — a person must resolve the rollback`); }
            }
            break;
        }
        default: v.push(`unknown operation ${(op as Obj).op}`);
    }
    return v;
}

/** Risk the policy assigns (the model's own risk can only raise it). */
export function assessRisk(ops: Operation[], claimed: Risk): Risk {
    let r: Risk = 'low';
    const raise = (x: Risk) => { if (riskRank(x) > riskRank(r)) { r = x; } };
    for (const op of ops) {
        if (op.op === 'rules.addRule') { raise(op.level === 'must' || op.level === 'mustNot' ? 'high' : 'medium'); }
        else if (op.op === 'rules.editRule' || op.op === 'catalog.addEntry') { raise('medium'); }
        else if (op.op === 'catalog.setField' && /^(shape|codeView)\b/.test(op.path)) { raise('medium'); }
    }
    if (ops.length > 4) { raise('high'); }
    if (riskRank(claimed) > riskRank(r)) { r = claimed; }
    return r;
}

/** Applies operations to the working copy; returns repo-relative files changed and the targets. */
export function applyOperations(ops: Operation[], ctx: OpContext): { changed: string[]; targets: string[] } {
    const changed = new Set<string>();
    const targets = new Set<string>();
    const { root } = ctx;
    const editJson = (rel: string, fn: (obj: Obj) => void) => {
        const p = path.join(root, ...rel.split('/'));
        const text = fs.readFileSync(p, 'utf8');
        const obj = JSON.parse(text.replace(/^﻿/, '')) as Obj;
        fn(obj);
        writeFileAtomic(p, stringifyLike(text, obj));
        changed.add(rel);
    };
    const evidenceNote = `learned:${ctx.proposalId} (${ctx.cluster.support} observations from ${ctx.cluster.distinctUsers} users; not from a designer export)`;
    for (const op of ops) {
        switch (op.op) {
            case 'catalog.setField': {
                const rel = findCatalogFile(root, op.id)!;
                const p = path.join(root, ...rel.split('/'));
                let text = fs.readFileSync(p, 'utf8');
                const entry = (JSON.parse(text.replace(/^﻿/, '')).entries as Obj[]).find(e => e.id === op.id)!;
                text = setJsonValue(text, ['entries', { id: op.id }, ...resolveEntryPath(entry, op.path)], op.value);
                const ev = getAtPath(JSON.parse(text.replace(/^﻿/, '')), ['entries', { id: op.id }, 'verification', 'evidence']) as string[] | undefined;
                if (Array.isArray(ev) && !ev.includes(evidenceNote)) {
                    text = appendJsonItem(text, ['entries', { id: op.id }, 'verification', 'evidence'], evidenceNote);
                }
                writeFileAtomic(p, text);
                changed.add(rel);
                targets.add(op.id);
                break;
            }
            case 'catalog.addEntry': {
                const rel = `${CATALOG_DIR}/${op.file}`;
                const p = path.join(root, ...rel.split('/'));
                const e = op.entry as Obj;
                const entry: Obj = {
                    id: e.id, kind: e.kind, title: e.title, summary: e.summary,
                    tags: Array.isArray(e.tags) ? e.tags : [], profiles: Array.isArray(e.profiles) && e.profiles.length ? e.profiles : ['A', 'B'],
                    verification: { tier: 'documentedUnverified', evidence: [evidenceNote], verifyBeforeUse: true },
                    skills: Array.isArray(e.skills) ? e.skills : [],
                    ...(e.about ? { about: e.about } : {}),
                    ...(Array.isArray(e.parameters) ? { parameters: e.parameters } : {}),
                    codeView: e.codeView,
                    ...(Array.isArray(e.pitfalls) ? { pitfalls: e.pitfalls } : {}),
                };
                const text = fs.readFileSync(p, 'utf8');
                if (!nodeAt(parseWithPositions(text), ['entries'])) { throw new Error(`${rel} has no entries array`); }
                writeFileAtomic(p, appendJsonItem(text, ['entries'], entry));
                changed.add(rel);
                targets.add(e.id);
                break;
            }
            case 'rules.addRule':
                editJson(`skills/${op.skill}/assets/rules.json`, s => {
                    s.rules = s.rules ?? [];
                    s.rules.push({ id: nextRuleId(s.rules.map((r: Obj) => r.id)), level: op.level, text: op.text, ...(op.why ? { why: op.why } : {}), source: ctx.proposalId });
                });
                targets.add(op.skill);
                break;
            case 'rules.editRule':
                editJson(`skills/${op.skill}/assets/rules.json`, s => {
                    const r = (s.rules as Obj[]).find(x => x.id === op.id)!;
                    if (op.text !== undefined) { r.text = op.text; }
                    if (op.why !== undefined) { r.why = op.why; }
                    r.source = ctx.proposalId;
                });
                targets.add(op.skill);
                break;
            case 'rules.addNote':
                editJson(`skills/${op.skill}/assets/rules.json`, s => {
                    s.notes = s.notes ?? [];
                    s.notes.push({ at: op.at || 'Learned from use', text: `${op.text} (${ctx.proposalId})` });
                });
                targets.add(op.skill);
                break;
            case 'rules.addDecisionRow':
                editJson(`skills/${op.skill}/assets/rules.json`, s => {
                    const dt = (s.decisionTables as Obj[]).find(d => d.id === op.table)!;
                    const cols = Object.keys(dt.rows?.[0] ?? op.row);
                    dt.rows = [...(dt.rows ?? []), Object.fromEntries(cols.map(c => [c, op.row[c]]))];
                });
                targets.add(op.skill);
                break;
            case 'rules.addAntiPattern':
                editJson(`skills/${op.skill}/assets/rules.json`, s => {
                    const cols = Object.keys((s.antiPatterns ?? [])[0] ?? op.row);
                    s.antiPatterns = [...(s.antiPatterns ?? []), Object.fromEntries(cols.map(c => [c, op.row[c]]))];
                });
                targets.add(op.skill);
                break;
            case 'evals.addActivation':
                editJson(`skills/${op.skill}/evals/activation.json`, a => {
                    const list: Obj[] = a[op.kind] = a[op.kind] ?? [];
                    const prefix = op.kind === 'should' ? 'S' : 'N';
                    const ids = [...(a.should ?? []), ...(a.should_not ?? [])].map((c: Obj) => String(c.id));
                    let n = list.length + 1;
                    while (ids.includes(`${prefix}${String(n).padStart(2, '0')}`)) { n++; }
                    list.push({ id: `${prefix}${String(n).padStart(2, '0')}`, prompt: op.prompt, ...(op.belongsTo ? { belongsTo: op.belongsTo } : {}), source: ctx.proposalId });
                });
                break;
            case 'release.revert': {
                const r = ctx.releases.find(x => x.version === op.release)!;
                for (const f of r.files) {
                    if (!safeReleasePath(f.path)) { throw new Error(`unsafe release path ${f.path}`); }
                    const p = path.join(root, ...f.path.split('/'));
                    if (f.before === null) { if (fs.existsSync(p)) { removeFile(p); } }
                    else { writeFileAtomic(p, f.before); }
                    changed.add(f.path);
                }
                r.targets.forEach(t => targets.add(t));
                break;
            }
        }
    }
    return { changed: [...changed].sort(), targets: [...targets].sort() };
}

/** Next id in the dominant prefix, e.g. ["TRG-01","TRG-13"] → "TRG-14". */
export function nextRuleId(ids: string[]): string {
    const counts = new Map<string, { n: number; max: number; width: number }>();
    for (const id of ids) {
        const m = /^([A-Z]+)-(\d+)$/.exec(id);
        if (!m) { continue; }
        const c = counts.get(m[1]) ?? { n: 0, max: 0, width: m[2].length };
        c.n++;
        c.max = Math.max(c.max, Number(m[2]));
        c.width = Math.max(c.width, m[2].length);
        counts.set(m[1], c);
    }
    const best = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)[0];
    if (!best) { return 'LRN-X-01'; }
    const [prefix, c] = best;
    return `${prefix}-${String(c.max + 1).padStart(c.width, '0')}`;
}
