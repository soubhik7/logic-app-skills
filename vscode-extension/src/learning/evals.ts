/**
 * TypeScript port of integration-skills/tools/eval/skill_evals.py (decision D6): the per-skill evals
 * the learning gate runs on every proposed change — `check` (eval files consistent with the rules),
 * `activation` (offline TF-IDF proxy: does the right skill still get picked?) and `selftest`
 * (deterministic graders PASS on fixtures/<case>/good and FAIL on fixtures/<case>/bad).
 * Graders that need pwsh / bicep / a model (validator, bicep_build, exit_code, judge) report "skipped".
 */
import * as fs from 'fs';
import * as path from 'path';
import { fnmatchCase, globToRegExp, listFiles, readJson } from './fsutil';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const GRADERS = new Set(['file_exists', 'file_absent', 'json_path', 'regex', 'regex_count', 'regex_order', 'settings_parity',
    'setting_value', 'xml_wellformed', 'json_parses', 'validator', 'bicep_build', 'trigger_concurrency_within_host',
    'same_as_fixture', 'exit_code', 'judge']);
export const NFR_IDS = new Set(['REL-01', 'REL-02', 'REL-03', 'SEC-01', 'SEC-02', 'PERF-01', 'PERF-02', 'OBS-01', 'COST-01']);
const STOP = new Set(('a an the and or of to in on for with from by is are be this that it as at use when using into via per not no do does '
    + 'how what which i we you my our me need want please help make create add build write set up new can should must').split(' '));

/** Skill names (folders with assets/rules.json) under <root>/skills, sorted. */
export function skillNames(root: string): string[] {
    const d = path.join(root, 'skills');
    return fs.readdirSync(d).filter(n => fs.existsSync(path.join(d, n, 'assets', 'rules.json'))).sort();
}

/** Python regex → JS: a leading inline (?i) becomes the i flag. */
export function pyRegex(pattern: string, flags = ''): RegExp {
    let p = pattern;
    let f = flags;
    const m = /^\(\?([aiLmsux]+)\)/.exec(p);
    if (m) {
        p = p.slice(m[0].length);
        if (m[1].includes('i') && !f.includes('i')) { f += 'i'; }
        if (m[1].includes('m') && !f.includes('m')) { f += 'm'; }
        if (m[1].includes('s') && !f.includes('s')) { f += 's'; }
    }
    return new RegExp(p.replace(/\(\?P</g, '(?<').replace(/\\Z/g, '$'), f);
}

// ── activation (offline proxy) ──────────────────────────────────────────────

export function tokens(text: string): string[] {
    const t = text.replace(/([a-z])([A-Z])/g, '$1 $2');
    const out: string[] = [];
    for (let w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (STOP.has(w) || w.length < 2) { continue; }
        if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) { w = w.slice(0, -1); }
        out.push(w);
    }
    return out;
}

function counter(ws: string[]): Map<string, number> {
    const c = new Map<string, number>();
    for (const w of ws) { c.set(w, (c.get(w) ?? 0) + 1); }
    return c;
}

function norm(v: Map<string, number>): Map<string, number> {
    let s = 0;
    for (const x of v.values()) { s += x * x; }
    s = Math.sqrt(s) || 1;
    const out = new Map<string, number>();
    for (const [k, x] of v) { out.set(k, x / s); }
    return out;
}

export class TfIdfIndex {
    readonly names: string[];
    private readonly idf = new Map<string, number>();
    private readonly vec = new Map<string, Map<string, number>>();
    constructor(docs: Record<string, string>) {
        this.names = Object.keys(docs);
        const tf = new Map(this.names.map(n => [n, counter(tokens(docs[n]))] as const));
        const df = new Map<string, number>();
        for (const c of tf.values()) { for (const w of c.keys()) { df.set(w, (df.get(w) ?? 0) + 1); } }
        const N = this.names.length;
        for (const [w, d] of df) { this.idf.set(w, Math.log((N + 1) / (d + 0.5))); }
        for (const n of this.names) {
            const v = new Map<string, number>();
            for (const [w, c] of tf.get(n)!) { v.set(w, (1 + Math.log(c)) * this.idf.get(w)!); }
            this.vec.set(n, norm(v));
        }
    }
    /** [score, name] sorted like Python's sorted(reverse=True) on tuples. */
    query(text: string): Array<[number, string]> {
        const q = counter(tokens(text));
        const raw = new Map<string, number>();
        for (const [w, c] of q) { raw.set(w, (1 + Math.log(c)) * (this.idf.get(w) ?? Math.log(this.names.length + 1))); }
        const qv = norm(raw);
        const scores: Array<[number, string]> = this.names.map(n => {
            let s = 0;
            for (const [w, x] of this.vec.get(n)!) { s += (qv.get(w) ?? 0) * x; }
            return [s, n];
        });
        return scores.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    }
    sim(a: string, b: string): number {
        const va = this.vec.get(a)!, vb = this.vec.get(b)!;
        let s = 0;
        for (const [w, x] of va) { s += x * (vb.get(w) ?? 0); }
        return s;
    }
}

function skillDoc(root: string, n: string): string {
    const s = readJson<Obj>(path.join(root, 'skills', n, 'assets', 'rules.json'));
    return `${n.replace(/-/g, ' ')} ${s.title ?? ''} ${s.description}`;
}

export interface ActivationRow { shouldPickRate: number; shouldNotPickRate: number; pass: boolean; missed?: string[]; falsePicks?: string[]; error?: string }
export interface ActivationReport { mode: string; skills: Record<string, ActivationRow> }

const round3 = (x: number) => Math.round(x * 1000) / 1000;

export function activation(root: string): ActivationReport {
    const names = skillNames(root);
    const idx = new TfIdfIndex(Object.fromEntries(names.map(n => [n, skillDoc(root, n)])));
    const report: ActivationReport = { mode: 'offline-tfidf-proxy', skills: {} };
    for (const n of names) {
        const p = path.join(root, 'skills', n, 'evals', 'activation.json');
        if (!fs.existsSync(p)) { report.skills[n] = { shouldPickRate: 0, shouldNotPickRate: 0, pass: false, error: 'no evals/activation.json' }; continue; }
        const a = readJson<Obj>(p);
        const th = a.thresholds ?? {};
        let hit = 0;
        const missed: string[] = [];
        for (const c of a.should ?? []) {
            const rank = idx.query(c.prompt).map(x => x[1]);
            if (rank.slice(0, 3).includes(n)) { hit++; } else { missed.push(c.id); }
        }
        let fp = 0;
        const fps: string[] = [];
        for (const c of a.should_not ?? []) {
            if (idx.query(c.prompt)[0][1] === n) { fp++; fps.push(c.id); }
        }
        const sr = hit / Math.max(1, (a.should ?? []).length);
        const fr = fp / Math.max(1, (a.should_not ?? []).length);
        const ok = sr >= (th.shouldPickRate ?? 0.8) && fr <= (th.shouldNotPickRate ?? 0.2);
        report.skills[n] = { shouldPickRate: round3(sr), shouldNotPickRate: round3(fr), pass: ok, missed, falsePicks: fps };
    }
    return report;
}

/** Skills whose activation got worse by > 0.1 (the CI rule against evals/baseline-activation.json). */
export function activationRegressions(base: ActivationReport | { skills: Record<string, Partial<ActivationRow>> }, cur: ActivationReport): string[] {
    const out: string[] = [];
    for (const [n, r] of Object.entries(cur.skills)) {
        const b = base.skills[n];
        if (!b || r.error || b.error || b.shouldPickRate === undefined || b.shouldNotPickRate === undefined) { continue; }
        if (r.shouldPickRate < b.shouldPickRate - 0.1 || r.shouldNotPickRate > b.shouldNotPickRate + 0.1) {
            out.push(`${n}: pick ${b.shouldPickRate}->${r.shouldPickRate}, false pick ${b.shouldNotPickRate}->${r.shouldNotPickRate}`);
        }
    }
    return out;
}

// ── graders ─────────────────────────────────────────────────────────────────

let listCache: { dir: string; files: string[] } | undefined;
function globFiles(cand: string, pattern: string): string[] {
    const rx = globToRegExp(pattern);
    if (listCache?.dir !== cand) { listCache = { dir: cand, files: listFiles(cand) }; }
    return listCache.files.filter(r => rx.test(r)).map(r => path.join(cand, ...r.split('/')));
}

const readText = (p: string) => fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
const loadJson = (p: string) => JSON.parse(readText(p)) as unknown;

/** Dotted path walk with fnmatch segments, '*' = any key / item, '**' = any depth. */
export function walk(obj: unknown, segs: string[]): unknown[] {
    if (!segs.length) { return [obj]; }
    const [s, ...rest] = segs;
    const out: unknown[] = [];
    if (s === '**') {
        out.push(...walk(obj, rest));
        const kids = Array.isArray(obj) ? obj : obj && typeof obj === 'object' ? Object.values(obj as Obj) : [];
        for (const k of kids) { out.push(...walk(k, segs)); }
        return out;
    }
    if (Array.isArray(obj)) {
        obj.forEach((v, i) => { if (s === '*' || s === String(i)) { out.push(...walk(v, rest)); } });
    } else if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj as Obj)) { if (fnmatchCase(k, s)) { out.push(...walk(v, rest)); } }
    }
    return out;
}

const flat = (vals: unknown[]) => vals.flatMap(v => (Array.isArray(v) ? v : [v]));
const pyS = (v: unknown) => (typeof v === 'string' ? v : v === true ? 'True' : v === false ? 'False' : v === null ? 'None' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function opCheck(g: Obj, vals: unknown[]): [boolean, string] {
    const op = g.op ?? 'exists';
    const want = g.value;
    const ci = g.ignoreCase ?? true;
    const nrm = (x: unknown) => (ci ? pyS(x).toLowerCase() : pyS(x));
    const count = () => (g.flatten ? flat(vals).length : vals.length === 1 && vals[0] && typeof vals[0] === 'object' ? (Array.isArray(vals[0]) ? vals[0].length : Object.keys(vals[0] as Obj).length) : vals.length);
    switch (op) {
        case 'exists': return [vals.length > 0, `${vals.length} match(es)`];
        case 'absent': return [vals.length === 0, `${vals.length} match(es)`];
        case 'count_eq': { const n = count(); return [n === want, `count ${n}`]; }
        case 'count_gte': { const n = count(); return [n >= want, `count ${n}`]; }
        case 'equals': return [vals.length > 0 && vals.every(v => nrm(v) === nrm(want)), `values ${JSON.stringify(vals.slice(0, 3))}`];
        case 'any_equals': return [flat(vals).some(v => nrm(v) === nrm(want)), `values ${JSON.stringify(flat(vals).slice(0, 5))}`];
        case 'contains_all': {
            const have = new Set(flat(vals).map(nrm));
            const miss = (want as unknown[]).filter(w => !have.has(nrm(w)));
            return [!miss.length && vals.length > 0, miss.length ? `missing ${JSON.stringify(miss)}` : 'all present'];
        }
        case 'regex': { const rx = pyRegex(want, ci ? 'i' : ''); return [vals.length > 0 && vals.every(v => rx.test(pyS(v))), `values ${JSON.stringify(vals.slice(0, 3))}`]; }
        case 'all_strings_regex': {
            const rx = pyRegex(want);
            const strs = flat(vals).filter((v): v is string => typeof v === 'string');
            const bad = strs.filter(v => !rx.test(v));
            return [strs.length > 0 && !bad.length, bad.length ? `not matching: ${JSON.stringify(bad.slice(0, 3))}` : `${strs.length} ok`];
        }
        case 'keys_regex': {
            const rx = pyRegex(want, ci ? 'i' : '');
            const keys = vals.filter(v => v && typeof v === 'object' && !Array.isArray(v)).flatMap(v => Object.keys(v as Obj));
            return [keys.some(k => rx.test(k)), `keys ${JSON.stringify(keys.slice(0, 8))}`];
        }
        case 'lte': return [vals.length > 0 && vals.every(v => Number(v) <= Number(want)), `values ${JSON.stringify(vals)}`];
        case 'gte': return [vals.length > 0 && vals.every(v => Number(v) >= Number(want)), `values ${JSON.stringify(vals)}`];
        default: return [false, `unknown op ${op}`];
    }
}

export interface GradeResult { id: string; type: string; rule?: string; nfr?: string; pass: boolean | null; detail: string }

function gradeOne(g: Obj, cand: string, skillDir: string): [boolean | null, string] {
    const t = g.type;
    switch (t) {
        case 'judge': return [null, 'judge criterion - graded by product-judge / llm-judge'];
        case 'validator': return [null, 'skipped: pwsh validator (run in central CI)'];
        case 'bicep_build': return [null, 'skipped: bicep (run in central CI)'];
        case 'exit_code': return [null, 'exit_code is evaluated by the tools command'];
        case 'file_exists': { const fs_ = globFiles(cand, g.path); return [fs_.length > 0, `${fs_.length} file(s)`]; }
        case 'file_absent': { const fs_ = globFiles(cand, g.path); return [fs_.length === 0, `${fs_.length} file(s)`]; }
        case 'regex': case 'regex_count': case 'regex_order': {
            const fs_ = globFiles(cand, g.path);
            if (!fs_.length) { return g.expect === 'nomatch' ? [true, 'no files (nothing to forbid)'] : [false, `no file ${g.path}`]; }
            const text = fs_.map(readText).join('\n');
            const fl = 'm' + (g.ignoreCase ? 'i' : '');
            if (t === 'regex') {
                const hit = pyRegex(g.pattern, fl).exec(text);
                if ((g.expect ?? 'match') === 'nomatch') { return [!hit, hit ? `found: ${hit[0].slice(0, 60)}` : 'not found']; }
                return [!!hit, hit ? 'found' : 'not found'];
            }
            if (t === 'regex_count') {
                const n = (text.match(pyRegex(g.pattern, fl + 'g')) ?? []).length;
                return [n >= (g.min ?? 1) && n <= (g.max ?? 1e9), `${n} match(es)`];
            }
            const pos: number[] = [];
            for (const p of g.patterns) {
                const m = pyRegex(p, fl).exec(text);
                if (!m) { return [false, `missing /${p}/`]; }
                pos.push(m.index);
            }
            return [pos.every((x, i) => i === 0 || pos[i - 1] <= x), `order ${JSON.stringify(pos)}`];
        }
        case 'json_path': {
            const fs_ = globFiles(cand, g.path);
            if (!fs_.length) { return [false, `no file ${g.path}`]; }
            const vals: unknown[] = [];
            for (const p of fs_) {
                try { vals.push(...walk(loadJson(p), String(g.jsonPath).split('.'))); }
                catch (e) { return [false, `${path.relative(cand, p)} invalid JSON: ${(e as Error).message}`]; }
            }
            return opCheck(g, vals);
        }
        case 'json_parses': {
            const bad = globFiles(cand, g.path).filter(p => { try { loadJson(p); return false; } catch { return true; } }).map(p => path.relative(cand, p));
            return [!bad.length, bad.length ? `invalid: ${JSON.stringify(bad)}` : 'ok'];
        }
        case 'xml_wellformed': {
            const fs_ = globFiles(cand, g.path);
            const bad = fs_.filter(p => !xmlWellFormed(readText(p))).map(p => path.relative(cand, p));
            return [fs_.length > 0 && !bad.length, bad.length ? bad.join('; ') : `${fs_.length} file(s)`];
        }
        case 'settings_parity': {
            const sets = new Map<string, Set<string>>();
            for (const p of globFiles(cand, g.path ?? '*settings.json')) {
                const d = loadJson(p) as Obj;
                sets.set(path.basename(p), new Set(Array.isArray(d) ? d.map((x: Obj) => x.name) : Object.keys(d.Values ?? {})));
            }
            if (sets.size < (g.minFiles ?? 5)) { return [false, `${sets.size} settings file(s), need ${g.minFiles ?? 5}`]; }
            const all = new Set<string>();
            for (const s of sets.values()) { for (const k of s) { all.add(k); } }
            const diff: Record<string, string[]> = {};
            for (const [f, s] of sets) { const miss = [...all].filter(k => !s.has(k)).sort(); if (miss.length) { diff[f] = miss; } }
            return [!Object.keys(diff).length, Object.keys(diff).length ? `missing keys ${JSON.stringify(diff)}` : `${sets.size} files, ${all.size} keys each`];
        }
        case 'setting_value': {
            const fs_ = globFiles(cand, g.path ?? '*settings.json');
            const bad: string[] = [];
            let seen = 0;
            for (const p of fs_) {
                const d = loadJson(p) as Obj;
                const items: Obj[] = Array.isArray(d) ? d : Object.entries(d.Values ?? {}).map(([name, value]) => ({ name, value }));
                const hit = items.filter(x => x.name === g.name);
                if (!hit.length) { bad.push(`${path.basename(p)}: missing`); continue; }
                seen++;
                if (!pyRegex(g.regex).test(pyS(hit[0].value ?? ''))) { bad.push(`${path.basename(p)}: ${pyS(hit[0].value).slice(0, 50)}`); }
            }
            return [fs_.length > 0 && !bad.length, bad.length ? bad.join('; ') : `${seen} file(s) ok`];
        }
        case 'trigger_concurrency_within_host': {
            const hosts = globFiles(cand, '**/host.json');
            if (!hosts.length) { return [false, 'no host.json']; }
            let mx: unknown;
            for (const v of walk(loadJson(hosts[0]), ['**', '*MaximumRunConcurrency'])) { mx = v; }
            const runs: unknown[] = [];
            for (const p of globFiles(cand, '**/workflow.json')) { runs.push(...walk(loadJson(p), 'definition.triggers.*.runtimeConfiguration.concurrency.runs'.split('.'))); }
            if (mx === undefined) { return [false, 'host.json has no Runtime.Trigger.MaximumRunConcurrency']; }
            const bad = runs.filter(r => Math.trunc(Number(r)) > Math.trunc(Number(mx)));
            return [!bad.length, `max ${pyS(mx)}, trigger runs ${JSON.stringify(runs)}`];
        }
        case 'same_as_fixture': {
            const a = path.join(cand, g.path);
            const b = path.join(skillDir, 'evals', g.fixture);
            if (!fs.existsSync(a)) { return [false, 'file missing']; }
            const same = readText(a).replace(/\r\n/g, '\n') === readText(b).replace(/\r\n/g, '\n');
            return [same, same ? 'unchanged' : 'CHANGED'];
        }
        default: return [false, `unknown grader ${t}`];
    }
}

/** Tag balance check (minidom stand-in): every element closes, one root, no stray text outside. */
function xmlWellFormed(text: string): boolean {
    const body = text.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
    const stack: string[] = [];
    let roots = 0;
    const rx = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(body))) {
        const between = body.slice(last, m.index);
        if (/[<>]/.test(between)) { return false; }
        if (!stack.length && between.trim()) { return false; }
        last = rx.lastIndex;
        if (m[1]) {
            if (stack.pop() !== m[2]) { return false; }
        } else if (!m[4]) {
            if (!stack.length) { roots++; }
            stack.push(m[2]);
        } else if (!stack.length) { roots++; }
    }
    return !stack.length && roots === 1 && !body.slice(last).trim();
}

export function runGraders(graders: Obj[], cand: string, skillDir: string): GradeResult[] {
    listCache = undefined;
    return graders.map(g => {
        let res: [boolean | null, string];
        try { res = gradeOne(g, cand, skillDir); } catch (e) { res = [false, `grader error: ${(e as Error).message}`]; }
        return { id: g.id ?? g.type, type: g.type, rule: g.rule, nfr: g.nfr, pass: res[0], detail: res[1] };
    });
}

function caseMap(root: string, skill: string): Map<string, Obj> {
    const d = path.join(root, 'skills', skill, 'evals');
    const cases = new Map<string, Obj>();
    for (const f of ['product.json', 'nfr.json']) {
        const p = path.join(d, f);
        if (fs.existsSync(p)) { for (const c of readJson<Obj>(p).cases ?? []) { cases.set(c.id, c); } }
    }
    return cases;
}

function nfrGradersFor(root: string, skill: string, caseId: string): Obj[] {
    const p = path.join(root, 'skills', skill, 'evals', 'nfr.json');
    if (!fs.existsSync(p)) { return []; }
    const out: Obj[] = [];
    for (const c of readJson<Obj>(p).cases ?? []) {
        if ((c.appliesTo ?? []).includes(caseId)) { for (const g of c.graders ?? []) { out.push({ ...g, nfr: c.nfr }); } }
    }
    return out;
}

export interface SelftestRow { skill: string; caseId: string; kind: 'good' | 'bad'; ok: boolean; pass: number; fail: number; skipped: number }

export function selftest(root: string): SelftestRow[] {
    const rows: SelftestRow[] = [];
    for (const n of skillNames(root)) {
        const sd = path.join(root, 'skills', n);
        for (const c of caseMap(root, n).values()) {
            for (const kind of ['good', 'bad'] as const) {
                const fx = path.join(sd, 'evals', 'fixtures', c.id, kind);
                if (!fs.existsSync(fx) || !fs.statSync(fx).isDirectory()) { continue; }
                const res = runGraders([...(c.graders ?? []), ...nfrGradersFor(root, n, c.id)], fx, sd);
                const pass = res.filter(r => r.pass === true).length;
                const fail = res.filter(r => r.pass === false).length;
                const skipped = res.length - pass - fail;
                rows.push({ skill: n, caseId: c.id, kind, ok: kind === 'good' ? fail === 0 : fail > 0, pass, fail, skipped });
            }
        }
    }
    return rows;
}

/** `check`: every skills/*\/evals/*.json is consistent with the skill's rules (returns error lines). */
export function checkEvals(root: string): string[] {
    const errs: string[] = [];
    const names = skillNames(root);
    for (const n of names) {
        const sd = path.join(root, 'skills', n);
        const ed = path.join(sd, 'evals');
        if (!fs.existsSync(path.join(ed, 'activation.json'))) { errs.push(`${n}: evals/activation.json missing`); continue; }
        const rules = readJson<Obj>(path.join(sd, 'assets', 'rules.json'));
        const ruleIds = new Set<string>([...(rules.rules ?? []).map((r: Obj) => r.id), ...(rules.checklist ?? []).map((c: Obj) => c.id)]);
        const a = readJson<Obj>(path.join(ed, 'activation.json'));
        if (a.skill !== n) { errs.push(`${n}: activation.json skill is ${a.skill}`); }
        if ((a.should ?? []).length < 5 || (a.should_not ?? []).length < 5) { errs.push(`${n}: activation needs >= 5 should and >= 5 should_not prompts`); }
        const ids = [...(a.should ?? []), ...(a.should_not ?? [])].map((c: Obj) => c.id);
        if (ids.length !== new Set(ids).size) { errs.push(`${n}: duplicate activation ids`); }
        for (const c of a.should_not ?? []) {
            if (c.belongsTo && !names.includes(c.belongsTo)) { errs.push(`${n}: should_not ${c.id} belongsTo unknown skill ${c.belongsTo}`); }
        }
        for (const f of ['product.json', 'nfr.json']) {
            const p = path.join(ed, f);
            if (!fs.existsSync(p)) { continue; }
            const d = readJson<Obj>(p);
            if (d.skill !== n) { errs.push(`${n}/${f}: skill is ${d.skill}`); }
            for (const c of d.cases ?? []) {
                for (const r of c.rules ?? []) { if (!ruleIds.has(r)) { errs.push(`${n}/${f} ${c.id}: unknown rule ${r}`); } }
                if (f === 'nfr.json' && !NFR_IDS.has(c.nfr)) { errs.push(`${n}/${f} ${c.id}: unknown NFR id ${c.nfr}`); }
                if (c.mode === 'tool' && !c.command) { errs.push(`${n}/${f} ${c.id}: tool case without command`); }
                for (const g of c.graders ?? []) {
                    if (!GRADERS.has(g.type)) { errs.push(`${n}/${f} ${c.id}: unknown grader ${g.type}`); }
                    if (g.rule && !ruleIds.has(g.rule)) { errs.push(`${n}/${f} ${c.id}: grader cites unknown rule ${g.rule}`); }
                    if (g.type === 'same_as_fixture' && !fs.existsSync(path.join(ed, g.fixture))) { errs.push(`${n}/${f} ${c.id}: fixture ${g.fixture} missing`); }
                    if (g.pattern !== undefined) { try { pyRegex(g.pattern); } catch (e) { errs.push(`${n}/${f} ${c.id}: bad regex ${g.pattern}: ${(e as Error).message}`); } }
                }
                for (const x of c.inputs ?? []) {
                    if (!fs.existsSync(path.join(sd, x)) && !fs.existsSync(path.join(root, x))) { errs.push(`${n}/${f} ${c.id}: input ${x} missing`); }
                }
            }
            if (f === 'product.json' && !fs.existsSync(path.join(ed, 'rubric.md'))) { errs.push(`${n}: product.json without rubric.md`); }
        }
    }
    return errs;
}
