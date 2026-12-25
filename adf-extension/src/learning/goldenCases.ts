/**
 * Golden cases (evals/golden/<id>/) and their human review. A case counts as ground truth only when a
 * named person signed it off AND nothing a reviewer looked at changed since: the sign-off stores a hash
 * of expected/, the LLD and acceptance.json, so a later edit makes the review "stale" instead of
 * silently keeping the "reviewed" label. Cases that were never signed off still guard against
 * regressions, but they measure agreement with an earlier build, not accuracy.
 *
 * Same layout as tools/eval/New-GoldenCase.ps1 (case.json fields are only added, never renamed).
 * Pure logic (no vscode import).
 */
import * as fs from 'fs';
import * as path from 'path';
import { copyProject, PROJECT_LAYOUT, projectWorkflows } from './domain';
import { listFiles, normHashText, readJson, stringifyLike, tryReadJson, writeFileAtomic } from './fsutil';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type ReviewState = 'reviewed' | 'stale' | 'unreviewed';

export interface GoldenCase {
    id: string;
    dir: string;
    title: string;
    patterns: string[];
    /** Absolute path of the LLD, when the case has one. */
    lld?: string;
    /** Absolute path of answers.json (answered questions count as evidence), when present. */
    answers?: string;
    expectedDir: string;
    /** The golden workflows under expected/ (domain.ts: how a project is laid out). */
    workflows: string[];
    reviewStatus: string;
    reviewedBy?: string;
    reviewedOn?: string;
    reviewHash?: string;
    /** What the review is worth now. */
    review: ReviewState;
    reviewNote?: string;
    /** Hash of what a reviewer signs off (expected/, the LLD, acceptance.json). */
    contentHash: string;
    /** Acceptance criteria written for the design: without them nothing says that the expected files meet it. */
    criteria: number;
}

export interface GoldenReadiness {
    cases: number;
    workflows: number;
    reviewed: number;
    stale: number;
    unreviewed: number;
    /** Case ids per state, for messages. */
    ids: Record<ReviewState, string[]>;
    /** Cases without one acceptance criterion. */
    noCriteria: string[];
}

const TODAY = () => new Date().toISOString().slice(0, 10);
const goldenDir = (root: string) => path.join(root, 'evals', 'golden');
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Hash of everything a reviewer signs off: expected/, the LLD and acceptance.json (CRLF-normalised, BOM-free). */
export function caseContentHash(dir: string, c: Obj): string {
    const rels: string[] = [];
    const expected = path.join(dir, typeof c.expected === 'string' ? c.expected : 'expected');
    for (const rel of listFiles(expected)) { rels.push(`expected/${rel}`); }
    for (const f of [typeof c.lld === 'string' ? c.lld : 'input/lld.md', typeof c.acceptance === 'string' ? c.acceptance : 'acceptance.json']) {
        if (fs.existsSync(path.join(dir, f))) { rels.push(f.split(path.sep).join('/')); }
    }
    rels.sort();
    const lines = rels.map(rel => {
        const file = rel.startsWith('expected/') ? path.join(expected, ...rel.slice('expected/'.length).split('/')) : path.join(dir, ...rel.split('/'));
        return `${rel}:${normHashText(fs.readFileSync(file).toString('utf8').replace(/^\uFEFF/, ''))}`;
    });
    return normHashText(lines.join('\n'));
}

function reviewOf(c: Obj, hash: string): { review: ReviewState; note?: string } {
    if (c.reviewStatus !== 'reviewed') { return { review: 'unreviewed' }; }
    if (!nonEmpty(c.reviewedBy) || !nonEmpty(c.reviewedOn)) { return { review: 'unreviewed', note: 'marked reviewed without reviewedBy / reviewedOn — a named person must sign it off' }; }
    if (!nonEmpty(c.reviewHash)) { return { review: 'reviewed', note: 'signed off before review hashes existed — sign it off again so later edits are detected' }; }
    if (c.reviewHash !== hash) { return { review: 'stale', note: `expected/, the LLD or acceptance.json changed after ${c.reviewedBy} signed it off on ${c.reviewedOn}` }; }
    return { review: 'reviewed' };
}

/** Rows of acceptance.json that name a requirement and its outcome. A row still as in the template ("<what the LLD requires>") is none. */
function criteriaIn(dir: string, c: Obj): number {
    const rows = tryReadJson<Obj>(path.join(dir, typeof c.acceptance === 'string' ? c.acceptance : 'acceptance.json'))?.requirements;
    const written = (v: unknown) => nonEmpty(v) && !/^\s*<[^<>]*>\s*$/.test(v);
    return (Array.isArray(rows) ? rows as Obj[] : []).filter(r => written(r?.requirement) && written(r?.expected)).length;
}

/** Every golden case of a central repo / hub root (folders starting with "_" are templates). */
export function listGoldenCases(root: string): GoldenCase[] {
    const g = goldenDir(root);
    if (!fs.existsSync(g)) { return []; }
    const out: GoldenCase[] = [];
    for (const id of fs.readdirSync(g).sort()) {
        const dir = path.join(g, id);
        if (id.startsWith('_') || id.startsWith('.') || !fs.statSync(dir).isDirectory()) { continue; }
        const c = tryReadJson<Obj>(path.join(dir, 'case.json'));
        if (!c) { continue; }
        const expectedDir = path.join(dir, typeof c.expected === 'string' ? c.expected : 'expected');
        const workflows = projectWorkflows(expectedDir);
        const lld = path.join(dir, typeof c.lld === 'string' ? c.lld : 'input/lld.md');
        const answers = typeof c.answers === 'string' ? path.join(dir, c.answers) : undefined;
        const contentHash = caseContentHash(dir, c);
        const r = reviewOf(c, contentHash);
        out.push({
            id: typeof c.id === 'string' && c.id ? c.id : id,
            dir, expectedDir, workflows, contentHash, criteria: criteriaIn(dir, c),
            title: typeof c.title === 'string' ? c.title : id,
            patterns: Array.isArray(c.patterns) ? c.patterns.map(String) : [],
            lld: fs.existsSync(lld) ? lld : undefined,
            answers: answers && fs.existsSync(answers) ? answers : undefined,
            reviewStatus: typeof c.reviewStatus === 'string' ? c.reviewStatus : 'baseline-unreviewed',
            reviewedBy: nonEmpty(c.reviewedBy) ? c.reviewedBy : undefined,
            reviewedOn: nonEmpty(c.reviewedOn) ? c.reviewedOn : undefined,
            reviewHash: nonEmpty(c.reviewHash) ? c.reviewHash : undefined,
            review: r.review,
            reviewNote: r.note,
        });
    }
    return out;
}

export function goldenReadiness(root: string, cases = listGoldenCases(root)): GoldenReadiness {
    const ids: Record<ReviewState, string[]> = { reviewed: [], stale: [], unreviewed: [] };
    for (const c of cases) { ids[c.review].push(c.id); }
    return {
        cases: cases.length, workflows: cases.reduce((n, c) => n + c.workflows.length, 0),
        reviewed: ids.reviewed.length, stale: ids.stale.length, unreviewed: ids.unreviewed.length, ids,
        noCriteria: cases.filter(c => !c.criteria).map(c => c.id),
    };
}

/**
 * A named person signs a case off: reviewStatus "reviewed", reviewedBy, reviewedOn and the hash of
 * what they reviewed. Only a person may call this (the CLI requires --by); the learning agent never does.
 */
export function signOffCase(root: string, id: string, by: string, on = TODAY()): GoldenCase {
    if (!nonEmpty(by)) { throw new Error('A sign-off needs the name of the person who reviewed the case (--by)'); }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) { throw new Error(`Review date must be yyyy-mm-dd (got "${on}")`); }
    const dir = path.join(goldenDir(root), id);
    const file = path.join(dir, 'case.json');
    if (!fs.existsSync(file)) { throw new Error(`No golden case "${id}" under ${goldenDir(root)}`); }
    const text = fs.readFileSync(file, 'utf8');
    const c = readJson<Obj>(file);
    const hash = caseContentHash(dir, c);
    const next = { ...c, reviewStatus: 'reviewed', reviewedBy: by.trim(), reviewedOn: on, reviewHash: hash };
    writeFileAtomic(file, stringifyLike(text, next));
    const found = listGoldenCases(root).find(x => x.id === (c.id ?? id));
    if (!found) { throw new Error(`Golden case "${id}" could not be read back`); }
    return found;
}

/** Withdraws a sign-off (the case goes back to baseline-unreviewed). */
export function revokeReview(root: string, id: string): void {
    const file = path.join(goldenDir(root), id, 'case.json');
    if (!fs.existsSync(file)) { throw new Error(`No golden case "${id}"`); }
    const text = fs.readFileSync(file, 'utf8');
    const c = readJson<Obj>(file);
    writeFileAtomic(file, stringifyLike(text, { ...c, reviewStatus: 'baseline-unreviewed', reviewedBy: null, reviewedOn: null, reviewHash: null }));
}

/**
 * Adds a golden case from a saved project (the workflows that actually work, e.g. the one
 * fixed and deployed by hand) and the LLD it implements. The case starts unreviewed: a person signs
 * it off after comparing expected/ with the LLD. Masked or synthetic data only — the case is shared.
 */
export function addGoldenCase(root: string, opts: { id: string; title?: string; lldFile: string; projectDir: string; patterns?: string[]; workflows?: string[] }): GoldenCase {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(opts.id)) { throw new Error(`Case id "${opts.id}" may hold letters, digits, ".", "_" and "-" only`); }
    const dir = path.join(goldenDir(root), opts.id);
    if (fs.existsSync(dir)) { throw new Error(`Golden case "${opts.id}" already exists`); }
    if (!fs.existsSync(opts.lldFile)) { throw new Error(`LLD not found: ${opts.lldFile}`); }
    if (!fs.existsSync(opts.projectDir)) { throw new Error(`Project folder not found: ${opts.projectDir}`); }
    const wfs = projectWorkflows(opts.projectDir).filter(n => !opts.workflows?.length || opts.workflows.includes(n));
    if (!wfs.length) { throw new Error(`No ${PROJECT_LAYOUT} in ${opts.projectDir}`); }
    copyProject(opts.projectDir, wfs, path.join(dir, 'expected'));
    writeFileAtomic(path.join(dir, 'input', 'lld.md'), fs.readFileSync(opts.lldFile));
    const tpl = tryReadJson<Obj>(path.join(goldenDir(root), '_template', 'acceptance.json'));
    writeFileAtomic(path.join(dir, 'acceptance.json'), JSON.stringify({ ...(tpl ?? { schemaVersion: 1, requirements: [] }), case: opts.id, reviewStatus: 'draft', reviewedBy: null, reviewedOn: null }, null, 4) + '\n');
    const c = {
        id: opts.id, title: opts.title ?? opts.id, patterns: opts.patterns ?? [],
        lld: 'input/lld.md', answers: null, expected: 'expected', acceptance: 'acceptance.json', workflows: wfs,
        reviewStatus: 'baseline-unreviewed', reviewedBy: null, reviewedOn: null, createdOn: TODAY(),
    };
    writeFileAtomic(path.join(dir, 'case.json'), JSON.stringify(c, null, 4) + '\n');
    return listGoldenCases(root).find(x => x.id === opts.id)!;
}
