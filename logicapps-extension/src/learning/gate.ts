/**
 * The eval gate every learned change must pass before it can reach other users. Everything here is
 * deterministic — the model proposes, the evals decide. The current skills (baseline) and the
 * changed copy (candidate) are measured the same way and only NEW findings fail the gate, so known
 * drift in the central repo never blocks learning and nothing the change breaks slips through.
 *
 *   lint        rules.json / catalog consistency + SKILL.md render agreement (Test-SkillsLint subset)
 *   security    injection / unsafe commands / secrets / weakened anchor rules (Test-SkillsSecurity)
 *   evals       eval files consistent with the rules (skill_evals.py check)
 *   selftest    graders still PASS on good fixtures and FAIL on bad ones (skill_evals.py selftest)
 *   activation  no skill gets picked worse by > 0.1 (offline TF-IDF proxy, CI rule)
 *   golden      the golden cases' expected workflows raise no new validator findings
 *   golden-rebuild  every golden workflow is rebuilt through the catalog assembly with the candidate skills:
 *               structure match, values reproduced, steps built from the catalog, invented literals, TODOs and
 *               validator errors must not get worse than the same rebuild with the current skills (goldenRebuild.ts)
 *   prompts     the prompts that build the golden workflows still show every mandatory rule they showed, and learned
 *               text adds no more to them than the hub policy allows (promptBudget.ts)
 *   scope       every edit targets what the observations are about
 *   reach       the edit is visible to the model or used by the tool — text no build prompt shows changes nothing
 *   replay      the observed signal is actually resolved by the change
 */
import * as fs from 'fs';
import * as path from 'path';
import { CATALOG_SKILL, DEFAULT_KIND, goldenWorkflowFile, readGoldenWorkflow } from './domain';
import { readJson, tick } from './fsutil';
import { lintSkills, securityScan } from './lint';
import { activation, activationRegressions, checkEvals, selftest, type ActivationReport } from './evals';
import { readCatalogEntry, resolveEntryPath } from './operations';
import { getAtPath } from './jsonSplice';
import { validateWorkflow } from '../builder/validate';
import type { VerifiedRegistry } from '../skills/skillsLibrary';
import type { Cluster, GateCheck, GateResult, Operation } from './types';
import { listGoldenCases } from './goldenCases';
import { compareGoldenRebuild, measureGoldenRebuild, type GoldenRebuildReport } from './goldenRebuild';
import { changeReach, comparePrompts, growthProblem, measurePrompts, reachProblems, type GoldenOutline, type PromptAllowance, type PromptReport } from './promptBudget';
import { DEFAULT_POLICY } from './types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Measurement {
    lint: string[];
    security: string[];
    evals: string[];
    selftest: string[];
    activation: ActivationReport;
    golden: string[];
    goldenRebuild: GoldenRebuildReport;
    prompts: PromptReport;
}

export function goldenFindings(root: string): string[] {
    const out: string[] = [];
    const reg = fs.existsSync(path.join(root, 'skills/governance-grounding/assets/verified-registry.json'))
        ? readJson<VerifiedRegistry>(path.join(root, 'skills/governance-grounding/assets/verified-registry.json')) : undefined;
    for (const c of listGoldenCases(root)) {
        for (const wf of c.workflows) {
            const rel = `${path.basename(c.dir)}/expected/${goldenWorkflowFile(wf)}`;
            const doc = readGoldenWorkflow(c.expectedDir, wf);
            if (!doc) { out.push(`${rel}: invalid JSON`); continue; }
            for (const i of validateWorkflow({ definition: doc.definition ?? {}, kind: doc.kind ?? DEFAULT_KIND }, reg)) {
                if (i.severity === 'info') { continue; }
                out.push(`${rel}: ${i.severity} ${i.rule ?? ''} ${i.message}`);
            }
        }
    }
    return out;
}

/**
 * Measures a skills repo in steps that let the event loop run in between (the extension host stays responsive).
 * `outlines`: the golden steps of the baseline, so that a candidate's prompts are put together for the same steps.
 */
export async function measureAsync(root: string, opts: { evidenceRoot?: string; outlines?: GoldenOutline[] } = {}): Promise<Measurement> {
    const lint = lintSkills(root); await tick();
    const security = securityScan(root); await tick();
    const evals = checkEvals(root); await tick();
    const st = selftest(root).filter(r => !r.ok).map(r => `${r.skill} ${r.caseId} ${r.kind}: ${r.pass} pass, ${r.fail} fail`); await tick();
    const act = activation(root); await tick();
    const golden = goldenFindings(root); await tick();
    const goldenRebuild = measureGoldenRebuild(root, opts); await tick();
    const prompts = measurePrompts(root, { outlines: opts.outlines, rebuild: goldenRebuild }); await tick();
    return { lint, security, evals, selftest: st, activation: act, golden, goldenRebuild, prompts };
}

const newOnes = (base: string[], cand: string[]) => { const b = new Set(base); return cand.filter(x => !b.has(x)); };

function check(id: string, title: string, regressions: string[], detail?: string): GateCheck {
    return { id, title, passed: regressions.length === 0, regressions: regressions.slice(0, 40), detail };
}

/** Skills a cluster may legitimately change (its catalog entry's skills + the named skill). */
export function allowedSkills(root: string, cluster: Cluster): Set<string> {
    const out = new Set<string>();
    if (cluster.target.skill) { out.add(cluster.target.skill); }
    if (cluster.target.catalogId) {
        out.add(CATALOG_SKILL);
        for (const s of readCatalogEntry(root, cluster.target.catalogId)?.skills ?? []) { out.add(s); }
    }
    if (cluster.kind === 'catalog-gap') { out.add(CATALOG_SKILL); }
    return out;
}

export function scopeCheck(root: string, cluster: Cluster, ops: Operation[]): GateCheck {
    const skills = allowedSkills(root, cluster);
    const bad: string[] = [];
    for (const op of ops) {
        if (op.op === 'release.revert') { if (cluster.kind !== 'regression' || op.release !== cluster.target.release) { bad.push(`revert of ${op.release} is not what the observations are about`); } continue; }
        if (op.op === 'catalog.setField') { if (cluster.target.catalogId !== op.id) { bad.push(`changes ${op.id}, but the observations are about ${cluster.target.catalogId ?? cluster.target.path}`); } continue; }
        if (op.op === 'catalog.addEntry') { if (cluster.kind !== 'catalog-gap') { bad.push('new catalog entries are only learned from catalog gaps'); } continue; }
        if (!skills.has(op.skill)) { bad.push(`${op.op} on ${op.skill} — outside the skills this signal is about (${[...skills].join(', ') || 'none'})`); }
    }
    return check('scope', 'Edits target what the observations are about', bad);
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/** Does the candidate actually resolve the observed signal? */
export function replayCheck(candRoot: string, cluster: Cluster, ops: Operation[]): GateCheck {
    const problems: string[] = [];
    if (cluster.kind === 'catalog-drift' && cluster.target.catalogId && cluster.target.path) {
        const entry = readCatalogEntry(candRoot, cluster.target.catalogId);
        if (!entry) { problems.push(`${cluster.target.catalogId} disappeared`); }
        else {
            const v = getAtPath(entry, resolveEntryPath(entry, `shape.${cluster.target.path}`));
            const want = cluster.consensus as Obj | undefined;
            const ok = want && typeof want === 'object' && (want as Obj).remove === true && Object.keys(want).length === 1 ? v === undefined : stable(v) === stable(want);
            if (!ok) { problems.push(`after the change ${cluster.target.catalogId} ${cluster.target.path} is ${JSON.stringify(v)?.slice(0, 120)}, users converged on ${JSON.stringify(want)?.slice(0, 120)}`); }
        }
    } else if (cluster.kind === 'catalog-gap') {
        const added = ops.filter((o): o is Extract<Operation, { op: 'catalog.addEntry' }> => o.op === 'catalog.addEntry');
        if (!added.length) { problems.push('a catalog gap is resolved by adding the observed shape as an entry'); }
        const [type, op] = String(cluster.target.path ?? '').split('/');
        for (const a of added) {
            const e = readCatalogEntry(candRoot, String((a.entry as Obj).id));
            const cv = e?.codeView as Obj | undefined;
            const shape = cv && typeof cv.type === 'string' ? cv : cv && Object.keys(cv).length === 1 ? cv[Object.keys(cv)[0]] : undefined;
            if (!shape || String(shape.type).toLowerCase() !== type.toLowerCase()) { problems.push(`new entry ${(a.entry as Obj).id} does not have the observed type ${type}`); }
            const sop = shape?.inputs?.serviceProviderConfiguration?.operationId;
            if (op && sop !== op) { problems.push(`new entry ${(a.entry as Obj).id} does not use the observed operationId ${op}`); }
        }
    } else if (cluster.kind === 'regression') {
        if (!ops.some(o => o.op === 'release.revert')) { problems.push('a regression is resolved by reverting the release'); }
    } else if (!ops.length) {
        problems.push('no operation');
    }
    return check('replay', 'The observed signal is resolved', problems);
}

/** Runs every gate check of a candidate against a baseline measurement. */
type GateOptions = {
    baseline: Measurement; candRoot: string; cluster?: Cluster; ops?: Operation[]; changedFiles: string[]; committedActivation?: { skills: Record<string, Obj> };
    /**
     * The skills before the change. Their text counts as literal evidence in the golden rebuild (a candidate cannot
     * ground its own invented value), and `reach` compares with them.
     */
    evidenceRoot?: string;
    /** How much learned text may add to the build prompts, and what earlier learned releases already used. */
    allowance?: PromptAllowance;
};

export async function runGateAsync(opts: GateOptions): Promise<GateResult & { measurement?: Measurement }> {
    return compareGate(opts, await measureAsync(opts.candRoot, { evidenceRoot: opts.evidenceRoot, outlines: opts.baseline.prompts.outlines }));
}

function compareGate(opts: GateOptions, cand: Measurement): GateResult & { measurement?: Measurement } {
    const b = opts.baseline;
    const checks: GateCheck[] = [
        check('lint', 'Skills lint + SKILL.md render (Test-SkillsLint)', newOnes(b.lint, cand.lint)),
        check('security', 'Security scan (Test-SkillsSecurity)', newOnes(b.security, cand.security)),
        check('evals', 'Eval files consistent (skill_evals check)', newOnes(b.evals, cand.evals)),
        check('selftest', 'Graders on good/bad fixtures (skill_evals selftest)', newOnes(b.selftest, cand.selftest)),
        check('activation', 'Skill activation (no regression > 0.1)', [
            ...activationRegressions(b.activation, cand.activation),
            ...(opts.committedActivation ? activationRegressions(opts.committedActivation as never, cand.activation).filter(x => !activationRegressions(opts.committedActivation as never, b.activation).includes(x)) : []),
        ], `${Object.values(cand.activation.skills).filter(r => r.pass).length}/${Object.keys(cand.activation.skills).length} skills pass`),
        check('golden', 'Golden cases: no new validator findings', newOnes(b.golden, cand.golden)),
    ];
    const g = compareGoldenRebuild(b.goldenRebuild, cand.goldenRebuild);
    checks.push({ ...check('golden-rebuild', 'Golden cases rebuilt with the candidate skills: no regression', g.regressions, g.summary), improvements: g.improvements.slice(0, 40) });
    const p = comparePrompts(b.prompts, cand.prompts);
    const grows = growthProblem(p, opts.allowance ?? { limitPct: DEFAULT_POLICY.maxPromptGrowthPct, usedPct: 0 });
    checks.push(check('prompts', 'Build prompts: no mandatory rule pushed out, size within the limit', [...p.lost, ...(grows ? [grows] : [])],
        [p.summary, ...p.traded.map(x => `makes room by leaving out: ${x}`)].join('; ')));
    if (opts.cluster && opts.ops) {
        checks.push(scopeCheck(opts.candRoot, opts.cluster, opts.ops));
        if (opts.evidenceRoot) {
            const r = changeReach(opts.evidenceRoot, opts.candRoot, opts.ops);
            checks.push(check('reach', 'The change reaches the model or the tool', reachProblems(r), [r.reaches.join('; '), r.filesOnly.length ? `for readers of the skill files only: ${r.filesOnly.join(', ')}` : ''].filter(Boolean).join(' · ') || undefined));
        }
        checks.push(replayCheck(opts.candRoot, opts.cluster, opts.ops));
    }
    return {
        passed: checks.every(c => c.passed), checks, changedFiles: opts.changedFiles, measurement: cand,
        golden: { before: g.before, after: g.after, summary: g.summary, improvements: g.improvements.length, regressions: g.regressions.length },
        prompts: { before: p.before, after: p.after, growthPct: p.growthPct, summary: p.summary },
    };
}
