/**
 * Self-improvement harness, command line (npm run harness -- <command>). The same code the learning gate
 * runs, for people and CI: measure the skills against the golden cases, compare two skills folders,
 * sign golden cases off, and check / run the judge calibration. No AI call; no vscode import.
 * (At the repo root the same commands run for both products: npm run harness -- logicapps <command>, adf <command>.)
 *
 *   status                                   where the skills stand, and what a person can do next
 *   gate [--base-ref <git ref> | --base d] [--cand d] [--max-growth n]
 *                                            every eval of the learning gate for a change made by hand: the skills of
 *                                            --root (or --cand) against those of the last commit (or --base); exit 1 on
 *                                            any regression
 *   prompts [--json f]                       size of the build prompts, and mandatory rules that fit none of them
 *   prompts baseline                         accept the sizes: evals/baseline-prompts.json
 *   prompts check [--max-growth n]           now vs that file (exit 1 when they grew or a mandatory rule fell out; CI)
 *   findings [--learning d] [--json]         what the evidence says should get better, and who can act on it
 *
 *   golden status                            every case and what its review is worth
 *   golden rebuild [--json f]                rebuild every golden workflow with the skills of --root
 *   golden compare --base d --cand d         candidate vs baseline (exit 1 on any regression)
 *   golden baseline                          store the current rebuild as evals/baseline-rebuild.json
 *   golden check                             current rebuild vs evals/baseline-rebuild.json (exit 1 on regression; CI)
 *   golden review <id> --by "<name>" [--on yyyy-mm-dd]   a person signs a case off
 *   golden revoke <id>                       withdraw a sign-off
 *   golden add <id> --lld f --project d [--title t] [--pattern p]   new (unreviewed) case from a saved project
 *   calibration status [--judge-model m]     do judge findings count? (JDG-06)
 *   calibration scaffold <case>              labels.json with pass:null for a person to fill in
 *   calibration run --verdicts d --blind-map f --judge-model m --judge-family f --builder-family f [--write]
 *   redact-lld (--integration <id> [--repo d] | --lld f --out d) [--allow f] [--terms f] [--map-out f]
 *                                            LBO-12 gate without PowerShell: lld-redacted.md + pii-report.json
 *                                            (exit 0 nothing found, 1 redacted, 2 bad input)
 *
 *   skills build                             render every SKILL.md + references, regenerate index.json and
 *                                            skills-manifest.json, then lint and security-scan (exit 1 on findings)
 *   skills check                             lint and security-scan only (exit 1 on findings)
 *
 * --root defaults to $SKILLS_REPO or the central skills repo next to the extension.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { SKILLS_REPO } from './domain';
import { lintSkills, securityScan } from './lint';
import { renderSkillInPlace } from './skillMd';
import { writeCatalogIndex, writeManifest } from './derived';
import { compareGoldenRebuild, measureGoldenRebuild, rebuildMarkdown, type GoldenRebuildReport } from './goldenRebuild';
import { addGoldenCase, goldenReadiness, listGoldenCases, revokeReview, signOffCase } from './goldenCases';
import { calibrationState, runCalibration, scaffoldLabels } from './calibration';
import { findings, type Finding } from './findings';
import { measureAsync, runGateAsync } from './gate';
import { FolderHub, normalizePolicy, otherNames } from './hub';
import { listFiles, rmrf, tryReadJson, writeFileAtomic } from './fsutil';
import { approxTokens, checkPromptBaseline, measurePrompts, promptBaseline, PROMPT_MODES, type PromptBaseline, type PromptReport } from './promptBudget';
import type { LearningPolicy, ObservationBatch } from './types';
import { redactLldFile } from '../docs/redactLld';

const BASELINE = 'evals/baseline-rebuild.json';
const PROMPT_BASELINE = 'evals/baseline-prompts.json';

interface Args { _: string[]; flags: Record<string, string | true>; multi: Record<string, string[]> }

/** Every option, and whether a value follows it. A mistyped option is an error: ignored, it would check something else than was asked for. */
const VALUES = ['root', 'base', 'base-ref', 'cand', 'max-growth', 'learning', 'judge-model', 'by', 'on', 'lld', 'project', 'title', 'pattern', 'verdicts', 'blind-map', 'judge-family', 'builder-family', 'integration', 'repo', 'out', 'allow', 'terms', 'map-out'];
const SWITCHES = ['help', 'write'];
/** --json names a file for a report that is also printed, and stands alone where the output itself is the JSON. */
const EITHER = ['json'];

function parse(argv: string[]): Args {
    const out: Args = { _: [], flags: {}, multi: {} };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) { out._.push(a); continue; }
        const eq = a.indexOf('=');
        const k = eq < 0 ? a.slice(2) : a.slice(2, eq);
        if (![...VALUES, ...SWITCHES, ...EITHER].includes(k)) { throw new Error(`Unknown option --${k} (try: help)`); }
        const next = eq >= 0 ? a.slice(eq + 1) : !SWITCHES.includes(k) && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : undefined;
        if (!next && VALUES.includes(k)) { throw new Error(`--${k} needs a value`); }
        out.flags[k] = next || true;
        if (next) { (out.multi[k] ??= []).push(next); }
    }
    return out;
}

const str = (a: Args, k: string): string | undefined => (typeof a.flags[k] === 'string' ? a.flags[k] as string : undefined);
/** The file a report is also written to, if one was named. */
const jsonFile = (a: Args): string | undefined => {
    if (a.flags.json === true) { throw new Error('--json needs a file name here'); }
    return str(a, 'json');
};
const need = (a: Args, k: string): string => {
    const v = str(a, k);
    if (!v) { throw new Error(`--${k} is required`); }
    return v;
};

function defaultRoot(): string {
    if (process.env.SKILLS_REPO) { return path.resolve(process.env.SKILLS_REPO); }
    return path.resolve(__dirname, '..', '..', SKILLS_REPO);
}

function policyOf(root: string): LearningPolicy {
    return normalizePolicy(tryReadJson<Partial<LearningPolicy>>(path.join(root, 'learning', 'policy.json')));
}

const at = (root: string, rel: string) => path.join(root, ...rel.split('/'));
const thousands = (n: number) => Math.round(n).toLocaleString('en-US');

/** The learning allowance of the policy, or what the person typed (a release by hand may cost more, but not unnoticed). */
function growthLimit(a: Args, root: string): number {
    const typed = str(a, 'max-growth');
    if (typed === undefined) { return policyOf(root).maxPromptGrowthPct; }
    const n = Number(typed);
    if (!Number.isFinite(n) || n < 0) { throw new Error(`--max-growth is a percentage, e.g. --max-growth 5 (got "${typed}")`); }
    return n;
}

/** Writes the skills folder as it was at a git ref, under the name it had there, into `dest`. The index and the working tree stay as they are. */
function skillsAt(root: string, ref: string, dest: string): void {
    if (ref.startsWith('-')) { throw new Error(`Not a git ref: ${ref}`); }
    const index = `${dest}.index`;
    const git = (cwd: string, args: string[]) => {
        try { return execFileSync('git', args, { cwd, env: { ...process.env, GIT_INDEX_FILE: index }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).toString().trim(); }
        catch (e) { throw new Error(`git ${args[0]}: ${String((e as { stderr?: Buffer }).stderr ?? (e as Error).message).trim().split('\n')[0]}`); }
    };
    const top = git(root, ['rev-parse', '--show-toplevel']);
    const folder = git(root, ['rev-parse', '--show-prefix']).replace(/\/$/, '');
    const there = (f: string) => { try { return !!git(top, ['rev-parse', '--verify', '--quiet', `${ref}:${f}`]); } catch { return false; } };
    git(top, ['read-tree', `${ref}:${[folder, ...otherNames(folder)].find(there) ?? folder}`]);
    git(top, ['checkout-index', '--all', '--force', `--prefix=${dest}${path.sep}`]);
}

/** Files that differ between two skills folders (run results left out). */
function changedFiles(base: string, cand: string): string[] {
    const list = (root: string) => ['skills', 'evals', 'tests/validator'].flatMap(d => (fs.existsSync(at(root, d)) ? listFiles(at(root, d), { base: root }) : [])).filter(f => !f.startsWith('evals/results/'));
    const b = new Set(list(base));
    const c = new Set(list(cand));
    const same = (f: string) => b.has(f) && c.has(f) && fs.readFileSync(at(base, f)).equals(fs.readFileSync(at(cand, f)));
    return [...new Set([...b, ...c])].filter(f => !same(f)).sort();
}

/** Every eval of the learning gate for two skills folders. What needs a learned signal (scope, reach, replay) does not apply. */
async function gateCommand(a: Args, root: string): Promise<number> {
    const cand = path.resolve(str(a, 'cand') ?? root);
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-gate-'));
    try {
        let base = str(a, 'base') ? path.resolve(str(a, 'base')!) : '';
        const ref = str(a, 'base-ref') ?? 'HEAD';
        if (!base) { base = path.join(work, 'base'); fs.mkdirSync(base); skillsAt(cand, ref, base); }
        const changed = changedFiles(base, cand);
        console.log(`# Eval gate — ${cand}\n\nagainst ${str(a, 'base') ? base : `the skills of ${ref}`}: ${changed.length} file(s) differ\n`);
        if (!changed.length) { console.log('PASS — nothing to check'); return 0; }
        const baseline = await measureAsync(base);
        const committedActivation = tryReadJson<{ skills: Record<string, never> }>(at(base, 'evals/baseline-activation.json'));
        // The limit of the skills before the change: a change cannot raise the limit it is measured with.
        const limitPct = growthLimit(a, base);
        const { measurement, ...gate } = await runGateAsync({ baseline, candRoot: cand, changedFiles: changed, committedActivation, evidenceRoot: base, allowance: { limitPct, usedPct: 0 } });
        for (const c of gate.checks) {
            console.log(`${c.passed ? 'pass' : 'FAIL'}  ${c.title}${c.detail ? ` — ${c.detail}` : ''}`);
            for (const r of c.regressions) { console.log(`        - ${r}`); }
        }
        const unseen = (measurement?.prompts.hidden ?? []).map(h => ({ skill: h.skill, ids: h.ids.filter(id => !baseline.prompts.hidden.some(b => b.skill === h.skill && b.ids.includes(id))) })).filter(h => h.ids.length);
        for (const h of unseen) { console.log(`note  ${h.skill}: ${h.ids.join(', ')} fit${h.ids.length === 1 ? 's' : ''} no build prompt — people and agents that read SKILL.md see it, the builder's model does not`); }
        console.log(gate.passed ? '\nPASS — no regression' : `\nFAIL — ${gate.checks.filter(c => !c.passed).map(c => c.id).join(', ')}`);
        return gate.passed ? 0 : 1;
    } finally { rmrf(work); }
}

function promptsText(r: PromptReport): string {
    const steps = Math.max(1, r.rows.filter(x => x.mode === 'full').reduce((n, x) => n + x.steps, 0));
    const what: Record<string, string> = { analysis: 'once per design', full: 'a step, engine with a prompt cache', slim: 'a plain step on such an engine', 'per-step': 'a plain step, engine without a cache' };
    const each = (m: (typeof PROMPT_MODES)[number]) => (m === 'analysis' ? r.rows.find(x => x.mode === m)?.chars ?? 0 : r.chars[m] / steps);
    return [
        `# Build prompts — skills ${r.skillsVersion}`, '',
        'Average prompt over the steps of the golden workflows. The design document is not counted.', '',
        '| Prompt | Characters | ≈ tokens | When |', '|---|---|---|---|',
        ...PROMPT_MODES.filter(m => each(m) > 0).map(m => `| ${m} | ${thousands(each(m))} | ${thousands(approxTokens(each(m)))} | ${what[m]} |`), '',
        ...(r.note ? [r.note, ''] : []),
        ...(r.hidden.length
            ? ['Mandatory rules and tables that fit no build prompt (the model never sees them):', '', ...r.hidden.map(h => `- ${h.skill}: ${h.ids.join(', ')} — ${thousands(h.chars)} characters of text, ${thousands(h.slot.maxChars)} shown (${h.slot.where})`), '']
            : ['Every mandatory rule of a skill that build prompts show fits one of them.', '']),
    ].join('\n');
}

/** Observation batches of a learning folder: the hub's own, or a copy of its data branch. */
async function observationsIn(dir: string): Promise<ObservationBatch[]> {
    const hub = new FolderHub(path.dirname(path.resolve(dir)));
    if (path.basename(path.resolve(dir)) !== 'learning') { throw new Error(`--learning is the hub's "learning" folder (got ${dir})`); }
    return hub.readObservations(await hub.listObservations());
}

function findingsText(list: Finding[]): string {
    const head: Record<Finding['owner'], string> = { code: "The extension's code", 'skill-owners': 'The skill owners', person: 'A person' };
    const lines: string[] = [];
    for (const owner of ['code', 'skill-owners', 'person'] as const) {
        const own = list.filter(f => f.owner === owner);
        if (!own.length) { continue; }
        lines.push(`## ${head[owner]}`, '');
        for (const f of own) { lines.push(`- ${f.id}: ${f.title}`, ...f.evidence.map(e => `    ${e}`), `    → ${f.next}`); }
        lines.push('');
    }
    return lines.length ? lines.join('\n') : 'Nothing found.';
}

function printComparison(base: GoldenRebuildReport, cand: GoldenRebuildReport, label: string): number {
    const c = compareGoldenRebuild(base, cand);
    console.log(`# Golden rebuild: ${label}`, '\n');
    console.log(c.summary, '\n');
    if (c.improvements.length) { console.log('Improvements:'); for (const x of c.improvements) { console.log(`  + ${x}`); } console.log(''); }
    if (c.regressions.length) { console.log('Regressions:'); for (const x of c.regressions) { console.log(`  - ${x}`); } console.log(''); }
    console.log(c.regressions.length ? `FAIL — ${c.regressions.length} regression(s)` : 'PASS — no regression');
    return c.regressions.length ? 1 : 0;
}

/**
 * LBO-12 gate. Relative paths are taken from where the command was typed (npm runs scripts in the
 * package folder and passes the caller's folder as INIT_CWD). Prints counts per category, never values.
 */
function redactLldCommand(a: Args): number {
    const base = process.env.INIT_CWD || process.cwd();
    const abs = (p: string) => path.resolve(base, p);
    const integration = str(a, 'integration');
    let lld = str(a, 'lld');
    let out = str(a, 'out');
    if (integration) {
        if (!/^[A-Za-z0-9._-]+$/.test(integration)) { throw new Error(`bad integration id '${integration}'`); }
        const dir = path.join(abs(str(a, 'repo') ?? '.'), 'docs', 'integrations', integration);
        lld ??= path.join(dir, 'lld', 'lld.md');
        out ??= dir;
    }
    if (!lld) { throw new Error('give --integration <id> or --lld <file> --out <dir>'); }
    const lldAbs = abs(lld);
    const outAbs = abs(out ?? path.dirname(lldAbs));
    const allow = str(a, 'allow') ? abs(str(a, 'allow')!) : path.join(outAbs, 'pii-allow.json');
    // Terms default to a file next to the original LLD (lld/), which the read guard keeps from the agent.
    const terms = str(a, 'terms') ? abs(str(a, 'terms')!) : path.join(path.dirname(lldAbs), 'confidential-terms.txt');
    const { report } = redactLldFile({ lld: lldAbs, outDir: outAbs, allowFile: allow, termsFile: terms, mapOut: str(a, 'map-out') ? abs(str(a, 'map-out')!) : undefined });
    const rel = path.relative(base, path.join(outAbs, 'lld-redacted.md'));
    console.log(`LLD redaction: ${report.total} occurrence(s) -> ${rel.startsWith('..') ? path.join(outAbs, 'lld-redacted.md') : rel}`);
    for (const [k, v] of Object.entries(report.categories)) { console.log(`  ${k.padEnd(12)} ${String(v.occurrences).padStart(4)} occurrence(s), ${String(v.distinctValues).padStart(3)} distinct`); }
    if (report.pictures) { console.log(`  ${report.pictures} picture(s) inside the document left out (not described).`); }
    if (report.sensitiveTerms) { console.log(`  ${report.sensitiveTerms} confidential term(s) applied.`); }
    if (str(a, 'map-out')) { console.log('Re-identification map written (outside the repository; keep it private, delete it when done).'); }
    console.log('Report: pii-report.json (no values). Every later stage reads lld-redacted.md, never the original.');
    return report.total ? 1 : 0;
}

export async function main(argv: string[]): Promise<number> {
    const a = parse(argv);
    const root = path.resolve(str(a, 'root') ?? defaultRoot());
    const [area, cmd, arg] = a._;
    if (!area || area === 'help' || a.flags.help) {
        console.log([
            'npm run harness -- <command> [--root <central skills repo>]',
            '  status                                   where the skills stand, and what a person can do next',
            '  gate [--base-ref <git ref> | --base <dir>] [--cand <dir>] [--max-growth <pct>]',
            '                                           every eval of the learning gate for a change made by hand (default: against the last commit)',
            '  prompts [--json f] | baseline | check    size of the build prompts, mandatory rules that fit none',
            '  findings [--learning <dir>] [--json]     what the evidence says should get better, and who can act on it',
            '  skills build | check                     render SKILL.md and the index, lint and security scan',
            '  golden status | rebuild [--json f] | baseline | check',
            '  golden compare --base <dir> --cand <dir> exit 1 on any regression',
            '  golden review <id> --by "<name>" [--on yyyy-mm-dd]   a person signs a case off',
            '  golden revoke <id>',
            '  golden add <id> --lld <file> --project <dir> [--title t] [--pattern p]',
            '  calibration status [--judge-model m] | scaffold <case>',
            '  calibration run --verdicts d --blind-map f --judge-model m --judge-family f --builder-family f [--write]',
            '  redact-lld (--integration <id> [--repo d] | --lld <file> --out <dir>) [--allow f] [--terms f] [--map-out f]',
        ].join('\n'));
        return 0;
    }
    if (area === 'status') {
        const r = goldenReadiness(root);
        const cal = calibrationState(root, str(a, 'judge-model'));
        const p = policyOf(root);
        const m = measureGoldenRebuild(root);
        console.log(`# Self-improvement harness — ${root}`, '');
        console.log(`Golden cases: ${r.cases} (${r.reviewed} signed off, ${r.stale} stale, ${r.unreviewed} unreviewed${r.noCriteria.length ? `, ${r.noCriteria.length} without acceptance criteria` : ''}) · policy needs ${p.minReviewedGolden} signed off before learned changes publish themselves → ${r.reviewed >= p.minReviewedGolden ? 'auto-publish allowed' : 'owners decide every change'}`);
        console.log(`Judge calibration: ${cal.ok ? cal.reason : `NOT calibrated — ${cal.reason} → judge findings do not feed learning`}`);
        const t = m.totals;
        console.log(m.cases.length ? `Golden rebuild (skills ${m.skillsVersion}): structure ${t.structuralMatchPct}% · values ${t.valueMatchPct}% · built from catalog ${t.assembled}/${t.nodes} · invented ${t.inventedLiterals} · TODOs ${t.todos} · validator errors ${t.validatorErrors}` : `Golden rebuild: ${m.note}`);
        const prompts = measurePrompts(root, { rebuild: m });
        const steps = Math.max(1, prompts.rows.filter(x => x.mode === 'full').reduce((n, x) => n + x.steps, 0));
        const hidden = prompts.hidden.reduce((n, h) => n + h.ids.length, 0);
        console.log(`Build prompts (design not counted): analysis ≈ ${thousands(approxTokens(prompts.chars.analysis / Math.max(1, m.totals.cases)))} tokens · a step ≈ ${(['full', 'slim', 'per-step'] as const).map(x => `${thousands(approxTokens(prompts.chars[x] / steps))} ${x}`).join(', ')}${hidden ? ` · ${hidden} mandatory rules of ${prompts.hidden.length} skills fit no prompt` : ''}`);
        for (const [file, cmdName] of [[BASELINE, 'golden baseline'], [PROMPT_BASELINE, 'prompts baseline']]) {
            const b = tryReadJson<{ skillsVersion?: string }>(at(root, file));
            console.log(b ? `Committed ${file}: skills ${b.skillsVersion}` : `No committed ${file} — run: ${cmdName}`);
        }
        const open = findings(root, p, { batches: await observationsIn(str(a, 'learning') ?? path.join(root, 'learning')) });
        const next = open.filter(f => f.owner === 'person');
        console.log(`\nTo improve: ${open.filter(f => f.owner === 'code').length} for the code, ${open.filter(f => f.owner === 'skill-owners').length} for the skill owners (findings lists them)`);
        for (const f of next) { console.log(`Needs a person: ${f.title}. ${f.next}`); }
        return 0;
    }
    if (area === 'gate') { return gateCommand(a, root); }
    if (area === 'prompts') {
        const r = measurePrompts(root);
        const file = at(root, PROMPT_BASELINE);
        if (cmd === 'baseline') {
            writeFileAtomic(file, JSON.stringify(promptBaseline(r), null, 2) + '\n');
            console.log(`Stored ${PROMPT_BASELINE} (skills ${r.skillsVersion}). Commit it with the change that moved the numbers, and say what the extra text buys.`);
            return 0;
        }
        if (cmd === 'check') {
            const b = tryReadJson<PromptBaseline>(file);
            if (!b) { console.log(`No ${PROMPT_BASELINE} — run "prompts baseline" first.`); return 2; }
            const c = checkPromptBaseline(b, promptBaseline(r), growthLimit(a, root));
            console.log(`# Build prompts: now vs ${PROMPT_BASELINE} (${b.skillsVersion})\n\n${c.summary}`);
            for (const x of c.notes) { console.log(`note  ${x}`); }
            for (const x of c.problems) { console.log(`FAIL  ${x}`); }
            console.log(c.problems.length ? `\nFAIL — ${c.problems.length} problem(s)` : '\nPASS');
            return c.problems.length ? 1 : 0;
        }
        if (cmd) { throw new Error('prompts | prompts baseline | prompts check'); }
        const out = jsonFile(a);
        console.log(promptsText(r));
        if (out) { writeFileAtomic(path.resolve(out), JSON.stringify(promptBaseline(r), null, 2) + '\n'); }
        return 0;
    }
    if (area === 'findings') {
        const list = findings(root, policyOf(root), { batches: await observationsIn(str(a, 'learning') ?? path.join(root, 'learning')) });
        console.log(a.flags.json ? JSON.stringify(list, null, 2) : `# What should get better — ${root}\n\n${findingsText(list)}`);
        return 0;
    }
    if (area === 'golden') {
        if (cmd === 'status' || !cmd) {
            for (const c of listGoldenCases(root)) {
                console.log(`${c.id.padEnd(14)} ${c.review.padEnd(10)} ${c.workflows.length} workflow(s)  ${c.criteria ? `${c.criteria} acceptance criteria` : 'no acceptance criteria'}  ${c.reviewedBy ? `${c.reviewedBy} ${c.reviewedOn}` : ''}${c.reviewNote ? `  — ${c.reviewNote}` : ''}`);
            }
            const r = goldenReadiness(root);
            console.log(`\n${r.reviewed}/${r.cases} signed off (policy: ${policyOf(root).minReviewedGolden}).`);
            return 0;
        }
        if (cmd === 'rebuild') {
            const out = jsonFile(a);
            const r = measureGoldenRebuild(root);
            console.log(rebuildMarkdown(r));
            if (out) { writeFileAtomic(path.resolve(out), JSON.stringify(r, null, 2) + '\n'); }
            return 0;
        }
        if (cmd === 'compare') {
            const base = path.resolve(need(a, 'base'));
            const cand = path.resolve(need(a, 'cand'));
            return printComparison(measureGoldenRebuild(base), measureGoldenRebuild(cand, { evidenceRoot: base }), `${cand} vs ${base}`);
        }
        if (cmd === 'baseline') {
            const r = measureGoldenRebuild(root);
            writeFileAtomic(path.join(root, ...BASELINE.split('/')), JSON.stringify(r, null, 2) + '\n');
            console.log(`Stored ${BASELINE} (skills ${r.skillsVersion}): ${compareGoldenRebuild(r, r).summary}`);
            console.log('Commit it with the change that moved the numbers, and justify every number that got worse.');
            return 0;
        }
        if (cmd === 'check') {
            const b = tryReadJson<GoldenRebuildReport>(path.join(root, ...BASELINE.split('/')));
            if (!b) { console.log(`No ${BASELINE} — run "golden baseline" first.`); return 2; }
            return printComparison(b, measureGoldenRebuild(root), `skills now vs ${BASELINE} (${b.skillsVersion})`);
        }
        if (cmd === 'review') {
            if (!arg) { throw new Error('golden review <id> --by "<name>"'); }
            const c = signOffCase(root, arg, need(a, 'by'), str(a, 'on'));
            console.log(`${c.id}: signed off by ${c.reviewedBy} on ${c.reviewedOn} (hash ${c.contentHash.slice(0, 12)}). A later change to expected/, the LLD or acceptance.json makes this review stale.`);
            if (!c.criteria) { console.log('It has no acceptance criteria: the sign-off says that expected/ is right, and nothing checks the design itself. Write them (acceptance.json) and sign it off again.'); }
            return 0;
        }
        if (cmd === 'revoke') {
            if (!arg) { throw new Error('golden revoke <id>'); }
            revokeReview(root, arg);
            console.log(`${arg}: back to baseline-unreviewed.`);
            return 0;
        }
        if (cmd === 'add') {
            if (!arg) { throw new Error('golden add <id> --lld <file> --project <dir>'); }
            const c = addGoldenCase(root, { id: arg, title: str(a, 'title'), lldFile: path.resolve(need(a, 'lld')), projectDir: path.resolve(need(a, 'project')), patterns: a.multi.pattern });
            console.log(`Added ${c.id} with ${c.workflows.length} workflow(s), unreviewed. Check expected/ against the LLD (masked or synthetic data only), then: golden review ${c.id} --by "<name>"`);
            return 0;
        }
    }
    if (area === 'redact-lld') { return redactLldCommand(a); }
    if (area === 'skills') {
        if (cmd === 'build') {
            const skillsDir = path.join(root, 'skills');
            for (const d of fs.readdirSync(skillsDir).filter(n => fs.existsSync(path.join(skillsDir, n, 'assets', 'rules.json')))) {
                const changed = renderSkillInPlace(path.join(skillsDir, d));
                if (changed.length) { console.log(`rendered ${d}: ${changed.join(', ')}`); }
            }
            console.log(writeCatalogIndex(root) ? 'index.json regenerated' : 'index.json unchanged');
            const m = writeManifest(root);
            console.log(`skills-manifest.json: ${m.fileCount} files, tree hash ${m.treeHash.slice(0, 12)}`);
        } else if (cmd !== 'check') { throw new Error('skills build | skills check'); }
        const findings = [...lintSkills(root), ...securityScan(root)];
        for (const f of findings) { console.log(f); }
        console.log(findings.length ? `FAIL — ${findings.length} finding(s)` : 'PASS — lint and security scan clean');
        return findings.length ? 1 : 0;
    }
    if (area === 'calibration') {
        if (cmd === 'status' || !cmd) {
            const s = calibrationState(root, str(a, 'judge-model'));
            console.log(`Calibration: ${s.ok ? 'OK' : 'NOT valid'} — ${s.reason}`);
            return s.ok ? 0 : 3;
        }
        if (cmd === 'scaffold') {
            if (!arg) { throw new Error('calibration scaffold <case>'); }
            console.log(`Wrote ${scaffoldLabels(root, arg)} — a person sets pass true/false per criterion and labelledBy.`);
            return 0;
        }
        if (cmd === 'run') {
            const { result, problems } = runCalibration(root, {
                verdictsDir: path.resolve(need(a, 'verdicts')), blindMapFile: path.resolve(need(a, 'blind-map')),
                judgeModel: need(a, 'judge-model'), judgeFamily: need(a, 'judge-family'), builderFamily: need(a, 'builder-family'), write: a.flags.write === true,
            });
            if (problems.length || !result) { for (const p of problems) { console.log(`ERROR ${p}`); } return 2; }
            console.log(`pass_agreement ${result.pass_agreement}, fail_agreement ${result.fail_agreement} on ${result.cases} case(s), ${result.criteria} criteria.`);
            for (const p of result.setProblems) { console.log(`- set problem: ${p}`); }
            for (const d of result.disagreements) { console.log(`- disagreement ${d.case}/${d.criterion}: human ${d.label}, judge ${d.judge}`); }
            console.log(result.calibrated ? 'CALIBRATED' : 'NOT CALIBRATED — the judge findings do not count');
            return result.calibrated ? 0 : 1;
        }
    }
    throw new Error(`Unknown command: ${a._.join(' ')} (try: help)`);
}

if (require.main === module) {
    main(process.argv.slice(2)).then(code => { process.exitCode = code; }, (e: Error) => { console.error(`ERROR ${e.message}`); process.exitCode = 2; });
}
