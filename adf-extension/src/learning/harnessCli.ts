/**
 * Self-improvement harness, command line (npm run harness -- <command>). The same code the learning gate
 * runs, for people and CI: measure the skills against the golden cases, compare two skills folders,
 * sign golden cases off, and check / run the judge calibration. No AI call; no vscode import.
 *
 *   status                                   golden readiness, judge calibration, rebuild totals, policy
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
 * --root defaults to $SKILLS_REPO or ../adf-skills next to the extension.
 */
import * as path from 'path';
import { compareGoldenRebuild, measureGoldenRebuild, rebuildMarkdown, type GoldenRebuildReport } from './goldenRebuild';
import { addGoldenCase, goldenReadiness, listGoldenCases, revokeReview, signOffCase } from './goldenCases';
import { calibrationState, runCalibration, scaffoldLabels } from './calibration';
import { normalizePolicy } from './hub';
import { tryReadJson, writeFileAtomic } from './fsutil';
import type { LearningPolicy } from './types';
import { redactLldFile } from '../docs/redactLld';
import * as fs from 'fs';
import { lintSkills, securityScan } from './lint';
import { renderSkillInPlace } from './skillMd';
import { writeCatalogIndex, writeManifest } from './derived';

const BASELINE = 'evals/baseline-rebuild.json';

interface Args { _: string[]; flags: Record<string, string | true>; multi: Record<string, string[]> }

function parse(argv: string[]): Args {
    const out: Args = { _: [], flags: {}, multi: {} };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith('--')) {
            const k = a.slice(2);
            const v = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
            out.flags[k] = v;
            if (typeof v === 'string') { (out.multi[k] ??= []).push(v); }
        } else { out._.push(a); }
    }
    return out;
}

const str = (a: Args, k: string): string | undefined => (typeof a.flags[k] === 'string' ? a.flags[k] as string : undefined);
const need = (a: Args, k: string): string => {
    const v = str(a, k);
    if (!v) { throw new Error(`--${k} is required`); }
    return v;
};

function defaultRoot(): string {
    if (process.env.SKILLS_REPO) { return path.resolve(process.env.SKILLS_REPO); }
    return path.resolve(__dirname, '..', '..', 'adf-skills');
}

function policyOf(root: string): LearningPolicy {
    return normalizePolicy(tryReadJson<Partial<LearningPolicy>>(path.join(root, 'learning', 'policy.json')));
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

export function main(argv: string[]): number {
    const a = parse(argv);
    const root = path.resolve(str(a, 'root') ?? defaultRoot());
    const [area, cmd, arg] = a._;
    if (!area || area === 'help' || a.flags.help) {
        console.log([
            'npm run harness -- <command> [--root <central skills repo>]',
            '  status                                   golden readiness, judge calibration, rebuild totals, policy',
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
        console.log(`Golden cases: ${r.cases} (${r.reviewed} signed off, ${r.stale} stale, ${r.unreviewed} unreviewed) · policy needs ${p.minReviewedGolden} signed off before learned changes publish themselves → ${r.reviewed >= p.minReviewedGolden ? 'auto-publish allowed' : 'owners decide every change'}`);
        console.log(`Judge calibration: ${cal.ok ? cal.reason : `NOT calibrated — ${cal.reason} → judge findings do not feed learning`}`);
        const t = m.totals;
        console.log(m.cases.length ? `Golden rebuild (skills ${m.skillsVersion}): structure ${t.structuralMatchPct}% · values ${t.valueMatchPct}% · built from catalog ${t.assembled}/${t.nodes} · invented ${t.inventedLiterals} · TODOs ${t.todos} · validator errors ${t.validatorErrors}` : `Golden rebuild: ${m.note}`);
        const b = tryReadJson<GoldenRebuildReport>(path.join(root, ...BASELINE.split('/')));
        console.log(b ? `Committed rebuild baseline: skills ${b.skillsVersion}` : `No committed rebuild baseline (${BASELINE}) — run: golden baseline`);
        return 0;
    }
    if (area === 'golden') {
        if (cmd === 'status' || !cmd) {
            for (const c of listGoldenCases(root)) {
                console.log(`${c.id.padEnd(14)} ${c.review.padEnd(10)} ${c.workflows.length} workflow(s)  ${c.reviewedBy ? `${c.reviewedBy} ${c.reviewedOn}` : ''}${c.reviewNote ? `  — ${c.reviewNote}` : ''}`);
            }
            const r = goldenReadiness(root);
            console.log(`\n${r.reviewed}/${r.cases} signed off (policy: ${policyOf(root).minReviewedGolden}).`);
            return 0;
        }
        if (cmd === 'rebuild') {
            const r = measureGoldenRebuild(root);
            console.log(rebuildMarkdown(r));
            const out = str(a, 'json');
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
    try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`ERROR ${(e as Error).message}`); process.exitCode = 2; }
}
