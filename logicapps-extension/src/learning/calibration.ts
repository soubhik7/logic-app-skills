/**
 * Judge calibration (decision D8, rule JDG-06), TypeScript port of tools/learn/OuterLoopLib.ps1
 * (Get-JudgeInputsSha, Get-CalibrationState, Test-VerdictShape) and tools/learn/Test-JudgeCalibration.ps1.
 * A judge's findings count only after it agreed with human labels on >= 90% of criteria (pass AND fail
 * agreement), on a labelled set of real near-misses, with a judge from another model family than the
 * builder — and only while nothing it depends on changed since (the stored inputsSha).
 *
 * The learning loop uses calibrationState() to decide whether judge-finding clusters may become skill
 * changes. Labels come from people: nothing here writes or guesses a label.
 * Pure logic (no vscode import).
 */
import * as fs from 'fs';
import * as path from 'path';
import { listFiles, normHashText, ordinal, readJson, readText, tryReadJson, writeFileAtomic } from './fsutil';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const MIN_AGREEMENT = 0.9;
export const CHECK_TYPES = ['static', 'policy-lint', 'sandbox', 'judge', 'test'];
const RESULT = 'evals/judges/calibration/result.json';
const CASES = 'evals/judges/calibration/cases';

const fileSha = (file: string) => normHashText(readText(file).replace(/^\uFEFF/, ''));

/** Hash of everything the judge's scores depend on (same inputs and format as Get-JudgeInputsSha). */
export function judgeInputsSha(root: string): string {
    const rels: string[] = [];
    for (const f of ['agents/outer-judge.agent.md', 'skills/quality-judging/assets/verdict.schema.json']) {
        if (fs.existsSync(path.join(root, ...f.split('/')))) { rels.push(f); }
    }
    for (const d of ['skills/quality-judging/references', CASES]) {
        const p = path.join(root, ...d.split('/'));
        if (fs.existsSync(p)) { for (const rel of listFiles(p)) { rels.push(`${d}/${rel}`); } }
    }
    rels.sort(ordinal);
    return normHashText(rels.map(r => `${r}:${fileSha(path.join(root, ...r.split('/')))}`).join('\n'));
}

export interface CalibrationState {
    ok: boolean;
    reason: string;
    passAgreement?: number;
    failAgreement?: number;
    judgeModel?: string;
    date?: string;
    cases?: number;
    criteria?: number;
}

/** Do the judge's findings count? (Get-CalibrationState; the judge model is checked when it is known.) */
export function calibrationState(root: string, judgeModel?: string): CalibrationState {
    const p = path.join(root, ...RESULT.split('/'));
    if (!fs.existsSync(p)) { return { ok: false, reason: `no calibration result (${RESULT}) — label a calibration set and run the calibration first` }; }
    const r = tryReadJson<Obj>(p);
    if (!r) { return { ok: false, reason: 'calibration result is not valid JSON' }; }
    const st: CalibrationState = {
        ok: false, reason: '',
        passAgreement: typeof r.pass_agreement === 'number' ? r.pass_agreement : undefined,
        failAgreement: typeof r.fail_agreement === 'number' ? r.fail_agreement : undefined,
        judgeModel: typeof r.judgeModel === 'string' ? r.judgeModel : undefined,
        date: typeof r.date === 'string' ? r.date : undefined,
        cases: typeof r.cases === 'number' ? r.cases : undefined,
        criteria: typeof r.criteria === 'number' ? r.criteria : undefined,
    };
    if (r.calibrated !== true) { st.reason = 'the last calibration run did not pass'; }
    else if (st.passAgreement === undefined || st.passAgreement < MIN_AGREEMENT) { st.reason = `pass_agreement ${st.passAgreement} is below ${MIN_AGREEMENT}`; }
    else if (st.failAgreement === undefined || st.failAgreement < MIN_AGREEMENT) { st.reason = `fail_agreement ${st.failAgreement} is below ${MIN_AGREEMENT} (a judge that passes everything must not count)`; }
    else if (String(r.inputsSha ?? '') !== judgeInputsSha(root)) { st.reason = 'calibration is stale: the judge agent, rubric references, verdict schema or calibration set changed since it ran'; }
    else if (!r.judgeFamily || !r.builderFamily || r.judgeFamily === r.builderFamily) { st.reason = 'judge and builder must come from different model families'; }
    else if (judgeModel && st.judgeModel !== judgeModel) { st.reason = `calibrated judge model is '${st.judgeModel}', this run used '${judgeModel}'`; }
    else { st.ok = true; st.reason = `calibrated (${st.judgeModel}, pass ${st.passAgreement} / fail ${st.failAgreement}, ${st.date})`; }
    return st;
}

/** Shape problems of a judge verdict (Test-VerdictShape). */
export function verdictShapeProblems(v: Obj | undefined, expectJudge = 'outer'): string[] {
    const p: string[] = [];
    if (!v || typeof v !== 'object') { return ['empty verdict']; }
    if (v.judge !== expectJudge) { p.push(`judge must be '${expectJudge}' (got '${v.judge}')`); }
    if (!['pass', 'fail', 'needs-human'].includes(v.verdict)) { p.push(`verdict must be pass | fail | needs-human (got '${v.verdict}')`); }
    const crit: Obj[] = Array.isArray(v.criteria) ? v.criteria : [];
    if (!crit.length) { p.push('criteria[] is empty'); }
    const seen = new Set<string>();
    for (const c of crit) {
        const id = String(c?.id ?? '');
        if (!id) { p.push('a criterion has no id'); continue; }
        if (seen.has(id)) { p.push(`duplicate criterion id ${id}`); }
        seen.add(id);
        if (typeof c.pass !== 'boolean') { p.push(`criterion ${id}: pass must be true or false`); }
        if (!String(c.evidence ?? '').trim()) { p.push(`criterion ${id}: evidence is empty`); }
        if (c.check && !CHECK_TYPES.includes(c.check)) { p.push(`criterion ${id}: unknown check '${c.check}'`); }
        if (c.pass === false && !String(c.attribution ?? '').trim()) { p.push(`criterion ${id}: failed but has no attribution (<skill>/<rule-id> or gap)`); }
    }
    if (v.verdict === 'pass' && crit.some(c => c?.pass === false)) { p.push('verdict is pass but a criterion failed'); }
    if (v.verdict === 'fail' && crit.length && !crit.some(c => c?.pass === false)) { p.push('verdict is fail but no criterion failed'); }
    return p;
}

export interface CalibrationRunOptions {
    verdictsDir: string;
    blindMapFile: string;
    judgeModel: string;
    judgeFamily: string;
    builderFamily: string;
    minCases?: number;
    minCriteria?: number;
    minPerLabel?: number;
    write?: boolean;
    today?: string;
}

/** Compares judge verdicts with the human labels (Test-JudgeCalibration.ps1); optionally stores result.json. */
export function runCalibration(root: string, o: CalibrationRunOptions): { result?: Obj; problems: string[] } {
    const problems: string[] = [];
    if (!o.judgeModel || !o.judgeFamily || !o.builderFamily) { return { problems: ['judge model, judge family and builder family are required'] }; }
    if (o.judgeFamily === o.builderFamily) { return { problems: [`judge and builder are both '${o.judgeFamily}'; the judge must be a different model family (JDG-06)`] }; }
    const casesDir = path.join(root, ...CASES.split('/'));
    if (!fs.existsSync(casesDir)) { return { problems: [`no calibration set at ${CASES} (see evals/judges/calibration/README.md)`] }; }
    const map = tryReadJson<Obj>(o.blindMapFile);
    if (!map || typeof map.items !== 'object') { return { problems: ['blind map is missing or has no items'] }; }
    const labelToCase = new Map<string, string>();
    for (const [label, v] of Object.entries(map.items as Record<string, Obj>)) { labelToCase.set(String(v?.case), label); }
    let total = 0; let agree = 0; let failTotal = 0; let failAgree = 0; let passTotal = 0; let cases = 0; let good = 0; let bad = 0;
    const disagreements: Obj[] = [];
    for (const id of fs.readdirSync(casesDir).sort()) {
        const dir = path.join(casesDir, id);
        if (!fs.statSync(dir).isDirectory()) { continue; }
        const labels = tryReadJson<Obj>(path.join(dir, 'labels.json'));
        if (!labels) { problems.push(`${id}: labels.json missing`); continue; }
        if (!String(labels.labelledBy ?? '').trim()) { problems.push(`${id}: labelledBy is empty - the labels must come from a named person`); continue; }
        const crit: Obj[] = Array.isArray(labels.criteria) ? labels.criteria : [];
        if (!crit.length) { problems.push(`${id}: no labelled criteria`); continue; }
        if (crit.some(c => typeof c.pass !== 'boolean')) { problems.push(`${id}: every criterion needs pass true or false (a person decides it)`); continue; }
        cases++;
        if (crit.some(c => c.pass === false)) { bad++; } else { good++; }
        let verdict: Obj | undefined;
        let why = '';
        const label = labelToCase.get(id);
        if (!label) { why = 'not in blind-map (packet was not prepared)'; }
        else {
            const vp = path.join(o.verdictsDir, `${label}.json`);
            if (!fs.existsSync(vp)) { why = 'no verdict file'; }
            else {
                try { verdict = readJson<Obj>(vp); } catch { why = 'verdict is not valid JSON'; }
                if (verdict) {
                    const shape = verdictShapeProblems(verdict);
                    if (shape.length) { why = `invalid verdict: ${shape[0]}`; verdict = undefined; }
                    else if (verdict.verdict === 'needs-human') { why = 'verdict is needs-human'; verdict = undefined; }
                }
            }
        }
        for (const c of crit) {
            total++;
            if (c.pass === true) { passTotal++; } else { failTotal++; }
            const j = verdict ? (verdict.criteria as Obj[]).find(x => String(x.id) === String(c.id)) : undefined;
            if (j && j.pass === c.pass) { agree++; if (c.pass === false) { failAgree++; } }
            else { disagreements.push({ case: id, criterion: String(c.id), label: c.pass, judge: j ? String(j.pass) : why || 'criterion not answered' }); }
        }
    }
    if (problems.length) { return { problems }; }
    const minCases = o.minCases ?? 4; const minCriteria = o.minCriteria ?? 20; const minPerLabel = o.minPerLabel ?? 5;
    const passAgreement = total ? Math.round((agree / total) * 10000) / 10000 : 0;
    const failAgreement = failTotal ? Math.round((failAgree / failTotal) * 10000) / 10000 : 0;
    const setProblems: string[] = [];
    if (cases < minCases) { setProblems.push(`only ${cases} labelled case(s), need ${minCases}`); }
    if (!good || !bad) { setProblems.push('the set needs at least one good build (all criteria pass) and one bad build (some criterion fails)'); }
    if (total < minCriteria) { setProblems.push(`only ${total} labelled criteria, need ${minCriteria}`); }
    if (passTotal < minPerLabel || failTotal < minPerLabel) { setProblems.push(`need at least ${minPerLabel} criteria labelled pass and ${minPerLabel} labelled fail (have ${passTotal} / ${failTotal})`); }
    const calibrated = !setProblems.length && passAgreement >= MIN_AGREEMENT && failAgreement >= MIN_AGREEMENT;
    const version = fs.existsSync(path.join(root, 'VERSION')) ? readText(path.join(root, 'VERSION')).trim() : '0.0.0';
    const result = {
        schemaVersion: 1, date: o.today ?? new Date().toISOString().slice(0, 10), calibrated,
        pass_agreement: passAgreement, fail_agreement: failAgreement, criteria: total, cases,
        judgeModel: o.judgeModel, judgeFamily: o.judgeFamily, builderFamily: o.builderFamily,
        skillsVersion: version, inputsSha: judgeInputsSha(root), setProblems, disagreements,
    };
    if (o.write) { writeFileAtomic(path.join(root, ...RESULT.split('/')), JSON.stringify(result, null, 2) + '\n'); }
    return { result, problems: [] };
}

/**
 * Scaffolds labels.json for a calibration case from its acceptance.json: every criterion with pass null
 * and an empty note. A person fills in pass true/false and labelledBy; runCalibration refuses nulls.
 */
export function scaffoldLabels(root: string, caseId: string): string {
    const dir = path.join(root, ...CASES.split('/'), caseId);
    const acc = tryReadJson<Obj>(path.join(dir, 'acceptance.json'));
    if (!acc) { throw new Error(`${CASES}/${caseId}/acceptance.json not found`); }
    const file = path.join(dir, 'labels.json');
    if (fs.existsSync(file)) { throw new Error(`${CASES}/${caseId}/labels.json already exists — it holds human labels and is never overwritten`); }
    const reqs: Obj[] = Array.isArray(acc.requirements) ? acc.requirements : Array.isArray(acc.criteria) ? acc.criteria : [];
    const labels = { schemaVersion: 1, id: caseId, labelledBy: '', labelledOn: '', criteria: reqs.map(r => ({ id: String(r.id), pass: null, note: '' })) };
    writeFileAtomic(file, JSON.stringify(labels, null, 2) + '\n');
    return file;
}
