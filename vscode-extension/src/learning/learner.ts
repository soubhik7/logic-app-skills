/**
 * The skills learning agent (outer loop). One run:
 *   1. takes the hub lease (one learner at a time, across all users)
 *   2. reads the shared observations (retention window, per-user flood cap)
 *   3. checks out the published skills + evals and finds clusters of repeated signals (analyzer)
 *   4. for each eligible cluster asks the model for the smallest skill edit (proposer)
 *   5. checks it against the policy and governance (operations), applies it to a copy and runs the
 *      eval gate against the current skills (gate) — only changes that pass every eval survive; the gate
 *      rebuilds every golden workflow with the changed skills and refuses any measured regression
 *      (goldenRebuild), and the before / after numbers travel with the proposal
 *   6. publishes passing changes as a new skills version (VERSION, CHANGELOG, AUDIT-LOG, proposal
 *      records, rollback record, index.json, skills-manifest.json) — or, in owner mode / above the
 *      risk limit, leaves them for the skill owners: on GitHub as a review branch with a pull request
 *      that is never merged automatically, in a folder hub as a proposal
 *   7. records the run and releases the lease
 * Nobody edits the skills by hand on this path: a user only contributes observations.
 * What the loop may trust is explicit: judge findings count only after the judge is calibrated against
 * human labels (JDG-06, calibration.ts), and a change publishes itself only when enough golden cases
 * were signed off by a person (policy.minReviewedGolden, goldenCases.ts) — otherwise an owner decides.
 *
 * Directed run ("learn from this workflow", deps.directed): steps 3-5 on one engineer's own correction —
 * the actual workflow pasted over the generated one — and the result goes to a new review branch only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { copyTreeAsync, mkTemp, normHashText, openJournal, rmrf, tick, tryReadJson, writeFileAtomic, type JournalHandle } from './fsutil';
import { bumpPatch, readVersion, writeCatalogIndex, writeManifest } from './derived';
import { renderSkillInPlace } from './skillMd';
import { analyze, cleanBatch, filterBatches, minRate } from './analyzer';
import { applyOperations, assessRisk, checkOperation, isProtectedSkill, readCatalogEntry, resolveEntryPath, riskRank } from './operations';
import { getAtPath } from './jsonSplice';
import { measureAsync, runGateAsync, type Measurement } from './gate';
import { buildProposalPrompt, parseProposal } from './proposer';
import { readReleases, type Hub } from './hub';
import { calibrationState } from './calibration';
import { goldenReadiness } from './goldenCases';
import type { Cluster, LearnerState, LearningPolicy, LearningRunReport, ObservationBatch, ProposalRecord, ReleaseRecord } from './types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface LearnerDeps {
    hub: Hub;
    /** The model call: prompt → parsed JSON object. */
    complete: (prompt: string) => Promise<unknown>;
    model: string;
    /** Who runs it (installation id or "ci"). */
    holder: string;
    now?: () => number;
    log?: (line: string) => void;
    progress?: (text: string) => void;
    cancelled?: () => boolean;
    /** Ignore the "due" check (owner / CI / "Run now"). Never bypasses the policy or the gate. */
    force?: boolean;
    /**
     * Learn from one engineer's own correction — the actual workflow pasted over the generated one — instead
     * of the hub's shared observations. One user can never force a change (LearningPolicy.minDistinctUsers),
     * so the support thresholds give way to review: the change only goes to a new review branch (never
     * merged here), and a hub without branches (folder) keeps it as a proposal for the skill owners. The
     * protected skills, the governance checks and the eval gate apply as always; nothing of the shared
     * loop's state is read or written.
     */
    directed?: { batches: ObservationBatch[] };
}

/** Signals one workflow can show: the shapes it really uses (drift from the catalog) and connector operations the catalog lacks. */
const DIRECTED_KINDS = new Set<Cluster['kind']>(['catalog-drift', 'catalog-gap']);

const LEASE_MS = 30 * 60_000;
/** Source files a release may change (derived files are regenerated, never rolled back). */
const SOURCE_FILE = /^(skills\/[^/]+\/assets\/rules\.json|skills\/logicapps-catalog\/assets\/catalog\/[^/]+\.json|skills\/[^/]+\/evals\/.+\.json)$/;

export async function learningDue(hub: Hub, policy: LearningPolicy, now = Date.now()): Promise<{ due: boolean; newBatches: number; reason: string }> {
    if (policy.runner === 'none') { return { due: false, newBatches: 0, reason: 'the hub policy runs the learning agent outside the clients (runner: none)' }; }
    const state = await hub.readState();
    const names = await hub.listObservations();
    const seen = new Set(state.processed);
    const fresh = names.filter(n => !seen.has(n)).length;
    if (fresh < policy.runEveryBatches) { return { due: false, newBatches: fresh, reason: `${fresh}/${policy.runEveryBatches} new observation batches` }; }
    if (state.lastRunAt && now - Date.parse(state.lastRunAt) < policy.minMinutesBetweenRuns * 60_000) { return { due: false, newBatches: fresh, reason: 'ran recently' }; }
    return { due: true, newBatches: fresh, reason: `${fresh} new observation batches` };
}

function proposalId(now: number, title: string): string {
    const d = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'learned';
    return `SP-${d}-learned-${slug}-${randomBytes(2).toString('hex')}`;
}

/** Skill that owns a rule id, from the rule id prefixes of every skill. */
function ruleOwnerMap(root: string): (id: string) => string | undefined {
    const map = new Map<string, string>();
    for (const d of fs.readdirSync(path.join(root, 'skills'))) {
        const s = tryReadJson<Obj>(path.join(root, 'skills', d, 'assets', 'rules.json'));
        for (const r of s?.rules ?? []) {
            map.set(String(r.id), d);
            const m = /^([A-Z]+)-/.exec(String(r.id));
            if (m && !map.has(`prefix:${m[1]}`)) { map.set(`prefix:${m[1]}`, d); }
        }
    }
    return id => map.get(id) ?? map.get(`prefix:${/^([A-Z]+)/.exec(id)?.[1] ?? ''}`);
}

/** Re-renders SKILL.md for every skill whose rules.json changed, then index.json; returns every file written. */
function regenerate(root: string, changed: string[]): string[] {
    const out = new Set(changed);
    const skills = new Set(changed.map(f => /^skills\/([^/]+)\/assets\/rules\.json$/.exec(f)?.[1]).filter((x): x is string => !!x));
    for (const s of skills) { for (const rel of renderSkillInPlace(path.join(root, 'skills', s))) { out.add(`skills/${s}/${rel}`); } }
    if (writeCatalogIndex(root)) { out.add('skills/logicapps-catalog/assets/index.json'); }
    return [...out].sort();
}

export function proposalMarkdown(p: ProposalRecord): string {
    const d = p.draft;
    const lines = [
        `# ${p.proposal} — ${d?.title ?? p.cluster.title}`, '',
        `- Type: LEARNED (automated skill learning)`,
        `- Created: ${p.createdAt} by the learning agent (${p.model})`,
        `- Status: **${p.status}**${p.statusReason ? ` — ${p.statusReason}` : ''}`,
        ...(p.release ? [`- Release: ${p.release}`] : []),
        ...(p.pullRequest ? [`- Pull request: ${p.pullRequest}`] : []),
        '', '## Signal', '',
        `${p.cluster.title} (${p.cluster.kind}, key \`${p.cluster.key}\`)`, '',
        `Support: ${p.cluster.support} observations from ${p.cluster.distinctUsers} users (${Math.round(p.cluster.rate * 100)}% of observations on the target).`, '',
        ...(p.cluster.evidence.length ? ['| When | Skills version | User | Observation |', '|---|---|---|---|', ...p.cluster.evidence.map(e => `| ${new Date(e.at).toISOString().slice(0, 10)} | ${e.skillsVersion} | ${e.installId.slice(0, 6)} | ${e.summary.replace(/\|/g, '\\|')} |`), ''] : []),
    ];
    if (d) {
        lines.push('## Problem', '', d.problem || '-', '', '## Change', '', d.rationale || '-', '', `Risk: ${d.risk}`, '');
        if (d.operations.length) { lines.push('```json', JSON.stringify(d.operations, null, 2), '```', ''); }
    }
    if (p.gate) {
        lines.push('## Eval gate', '', `Result: **${p.gate.passed ? 'PASS' : 'FAIL'}**`, '', '| Check | Result | New findings |', '|---|---|---|');
        for (const c of p.gate.checks) { lines.push(`| ${c.title} | ${c.passed ? 'pass' : '**fail**'} | ${c.regressions.slice(0, 5).map(r => r.replace(/\|/g, '\\|')).join('<br>') || '-'} |`); }
        lines.push('');
        if (p.gate.changedFiles.length) { lines.push('Files: ' + p.gate.changedFiles.map(f => `\`${f}\``).join(', '), ''); }
        lines.push(...goldenMarkdown(p.gate));
    }
    lines.push('Evidence is sanitised (LRN-03): no secrets, URLs, tenant ids or personal data leave the users\' machines.', '');
    return lines.join('\n');
}

/** The before / after numbers of the golden rebuild (current skills vs this change). */
export function goldenMarkdown(gate: NonNullable<ProposalRecord['gate']>): string[] {
    const g = gate.golden;
    if (!g || !g.before.cases) { return []; }
    const b = g.before;
    const a = g.after;
    const row = (label: string, x: string | number, y: string | number) => `| ${label} | ${x} | ${y} |${x === y ? '' : ' ◀'}`;
    const improvements = gate.checks.find(c => c.id === 'golden-rebuild')?.improvements ?? [];
    return [
        '## Before / after — golden rebuild', '',
        `Every golden workflow rebuilt through the catalog assembly, with the current skills (before) and with this change (after). ${b.cases} case(s), ${b.reviewed} signed off by a person${b.reviewed < b.cases ? ' — against unreviewed cases the numbers show agreement with an earlier build, not accuracy' : ''}.`, '',
        '| Measure | Before | After |', '|---|---|---|',
        row('Structure match %', b.structuralMatchPct, a.structuralMatchPct),
        row('Golden values reproduced %', b.valueMatchPct, a.valueMatchPct),
        row('Steps built from the catalog', `${b.assembled}/${b.nodes}`, `${a.assembled}/${a.nodes}`),
        row('Invented literals', b.inventedLiterals, a.inventedLiterals),
        row('TODOs', b.todos, a.todos),
        row('Validator errors', b.validatorErrors, a.validatorErrors),
        '',
        ...(improvements.length ? ['Improvements:', '', ...improvements.slice(0, 10).map(x => `- ${x}`), ''] : []),
    ];
}

function slimCluster(c: Cluster): ProposalRecord['cluster'] {
    return { ...c, evidence: c.evidence.map(({ detail: _d, ...rest }) => rest) };
}

export async function runLearning(deps: LearnerDeps): Promise<LearningRunReport> {
    const now = deps.now ?? Date.now;
    const log = deps.log ?? (() => undefined);
    const progress = deps.progress ?? (() => undefined);
    const hub = deps.hub;
    const started = new Date(now()).toISOString();
    const report: LearningRunReport = {
        runId: `run-${now().toString(36)}-${randomBytes(3).toString('hex')}`, startedAt: started, endedAt: started,
        runner: deps.holder, model: deps.model, skillsVersion: '', batchesAnalyzed: 0, newBatches: 0, clusters: [], proposals: [],
    };
    const directed = deps.directed;
    if (directed) { report.directed = true; }
    const policy = await hub.policy();
    if (policy.runner === 'none' && !deps.force) { report.error = 'The hub policy does not let clients run the learning agent (runner: none)'; return report; }
    // A directed run touches none of the shared state, and its branch name is its own: no lease.
    if (!directed && !(await hub.acquireLease(deps.holder, LEASE_MS))) { report.error = 'Another learning run holds the hub lease'; return report; }
    const work = mkTemp('skills-learn-');
    let runJournal: JournalHandle | undefined;
    try {
        let state: LearnerState;
        let inWindow: string[] = [];
        let batches: ObservationBatch[];
        if (directed) {
            progress('Reading the corrections in your workflow…');
            state = { schemaVersion: 1, processed: [], handled: {} };
            batches = directed.batches.map(cleanBatch).filter((b): b is ObservationBatch => !!b);
            report.newBatches = batches.length;
        } else {
            progress('Reading shared observations…');
            state = await hub.readState();
            const names = await hub.listObservations();
            const cutoffMonth = new Date(now() - policy.observationRetentionDays * 86_400_000).toISOString().slice(0, 7);
            inWindow = names.filter(n => (/observations\/(\d{4}-\d{2})\//.exec(n)?.[1] ?? '9999') >= cutoffMonth);
            const seen = new Set(state.processed);
            report.newBatches = inWindow.filter(n => !seen.has(n)).length;
            batches = filterBatches(await hub.readObservations(inWindow), { now: now(), retentionDays: policy.observationRetentionDays, maxBatchesPerUserPerDay: policy.maxBatchesPerUserPerDay });
        }
        report.batchesAnalyzed = batches.length;

        progress('Checking out the published skills and evals…');
        const base = path.join(work, 'base');
        const co = await hub.checkout(base, 'full');
        const version = readVersion(base);
        report.skillsVersion = version;
        const releases: ReleaseRecord[] = readReleases(base);
        const calibration = calibrationState(base);
        const readiness = goldenReadiness(base);
        report.harness = { goldenCases: readiness.cases, reviewedGolden: readiness.reviewed, staleGolden: readiness.stale, judgeCalibration: calibration.ok ? calibration.reason : `not calibrated — ${calibration.reason}` };

        const clusters = analyze(batches, {
            catalogHas: id => !!readCatalogEntry(base, id),
            catalogValue: (id, p) => {
                const e = readCatalogEntry(base, id);
                if (!e) { return undefined; }
                try { return getAtPath(e, resolveEntryPath(e, `shape.${p}`)); } catch { return undefined; }
            },
            ruleOwner: ruleOwnerMap(base),
            releases,
        });
        const eligible: Cluster[] = [];
        for (const c of clusters) {
            let reason: string | undefined;
            const prev = state.handled[c.key];
            if (directed) {
                // Support thresholds give way to review (the branch); what one workflow cannot show is left to the shared loop.
                if (!DIRECTED_KINDS.has(c.kind)) { reason = 'learned from the shared observations only'; }
                else if (c.target.skill && isProtectedSkill(policy, c.target.skill)) { reason = `${c.target.skill} is protected`; }
            }
            // JDG-06: an uncalibrated judge's opinion never changes the skills, however often it repeats.
            else if (c.kind === 'judge-finding' && !calibration.ok) { reason = `judge findings count only after the judge is calibrated against human labels (JDG-06): ${calibration.reason}`; }
            else if (c.support < policy.minSupport) { reason = `support ${c.support} < ${policy.minSupport}`; }
            else if (c.distinctUsers < policy.minDistinctUsers) { reason = `${c.distinctUsers} user(s) < ${policy.minDistinctUsers}`; }
            else if (c.rate < minRate(c.kind)) { reason = `rate ${Math.round(c.rate * 100)}% below ${Math.round(minRate(c.kind) * 100)}%`; }
            else if (c.kind === 'regression' && !policy.rollbackOnRegression) { reason = 'rollback is off in the policy'; }
            else if (c.target.skill && isProtectedSkill(policy, c.target.skill)) { reason = `${c.target.skill} is protected`; }
            else if (prev && prev.skillsVersion === version && c.support < prev.support + policy.minSupport) { reason = `already ${prev.status} (${prev.proposal})`; }
            report.clusters.push({ key: c.key, kind: c.kind, title: c.title, support: c.support, distinctUsers: c.distinctUsers, rate: Math.round(c.rate * 100) / 100, eligible: !reason, reason });
            if (!reason) { eligible.push(c); }
        }
        log(`[learn] ${batches.length} batches, ${clusters.length} clusters, ${eligible.length} eligible`);

        const records: ProposalRecord[] = [];
        const cand = path.join(work, 'cand');
        let applied: Array<{ record: ProposalRecord; targets: string[] }> = [];
        // Changes that passed every eval but need an owner's decision, with the reason.
        const forOwner = new Map<ProposalRecord, string>();
        if (eligible.length) {
            progress('Measuring the current skills (lint, security, evals, activation, golden cases)…');
            const baseline = await measureAsync(base);
            let current: Measurement = baseline;
            const committedActivation = tryReadJson<{ skills: Record<string, Obj> }>(path.join(base, 'evals', 'baseline-activation.json'));
            await copyTreeAsync(base, cand);
            // Everything written to the candidate from here on (exact publish file list).
            runJournal = openJournal(cand);
            const journal0 = runJournal;
            let n = 0;
            for (const cluster of eligible.slice(0, policy.maxChangesPerRun)) {
                if (deps.cancelled?.()) { break; }
                n++;
                progress(`Proposal ${n}: ${cluster.title}`);
                const record: ProposalRecord = {
                    proposal: proposalId(now(), cluster.title), type: 'LEARNED', createdBy: 'learning-agent', createdAt: new Date(now()).toISOString(),
                    model: deps.model, status: 'no-change', cluster: slimCluster(cluster),
                };
                records.push(record);
                try {
                    const draft = parseProposal(await deps.complete(buildProposalPrompt(cand, cluster, policy, { oneWorkflow: !!directed })));
                    record.draft = draft;
                    record.proposal = proposalId(now(), draft.title || cluster.title);
                    if (draft.decision === 'no-change') { record.statusReason = draft.rationale.slice(0, 300) || 'the model found no change warranted'; continue; }
                    const ctx = { root: cand, policy, proposalId: record.proposal, cluster, releases };
                    const violations = draft.operations.flatMap(op => checkOperation(op, ctx));
                    if (violations.length) { record.status = 'rejected-by-policy'; record.statusReason = violations.slice(0, 5).join('; '); continue; }
                    const risk = assessRisk(draft.operations, draft.risk);
                    draft.risk = risk;
                    progress(`Proposal ${n}: running the eval gate…`);
                    // Applied in place on the candidate; the journal undoes it if the change is not kept.
                    const journal = openJournal(cand);
                    let keep = false;
                    try {
                        const { targets, changed } = applyOperations(draft.operations, { ...ctx, root: cand });
                        regenerate(cand, changed);
                        const changedFiles = journal.changed();
                        await tick();
                        const { measurement, ...gate } = await runGateAsync({ baseline: current, candRoot: cand, cluster, ops: draft.operations, changedFiles, committedActivation, evidenceRoot: base });
                        await tick();
                        record.gate = gate;
                        // (A directed change always goes to a review branch: the owners decide there, whatever its risk.)
                        const needsOwner = directed ? undefined
                            : policy.approval === 'owner' ? 'the hub policy requires owner approval'
                                : riskRank(risk) > riskRank(policy.maxAutoRisk) ? `risk ${risk} is above the automatic limit ${policy.maxAutoRisk}`
                                    : readiness.reviewed < policy.minReviewedGolden ? `only ${readiness.reviewed} golden case(s) signed off by a person — the hub policy needs ${policy.minReviewedGolden} before a learned change publishes itself, so a skill owner decides (sign cases off: npm run harness -- golden review <id> --by "<name>")`
                                        : undefined;
                        if (!gate.passed) {
                            record.status = 'rejected-by-gate';
                            record.statusReason = gate.checks.filter(c => !c.passed).map(c => `${c.id}: ${c.regressions[0] ?? 'failed'}`).join('; ').slice(0, 500);
                        } else if (needsOwner && hub.kind !== 'github') {
                            // No branches here: the change stays a proposal until an owner decides.
                            record.status = 'pending-owner';
                            record.statusReason = needsOwner;
                        } else {
                            // On GitHub the owners decide on a review branch: a pull request that is never merged automatically.
                            if (needsOwner) { forOwner.set(record, needsOwner); }
                            record.status = 'applied';
                            current = measurement ?? await measureAsync(cand, { evidenceRoot: base });
                            applied.push({ record, targets });
                            keep = true;
                        }
                    } finally {
                        if (keep) { journal.close(); } else { journal.rollback(); }
                    }
                } catch (e) {
                    record.status = 'error';
                    record.statusReason = (e as Error).message.slice(0, 400);
                }
            }

            if (applied.length && directed && hub.kind !== 'github') {
                // A folder hub has no branches: the change would be live for everyone at once. The owners decide.
                for (const a of applied) { a.record.status = 'pending-owner'; a.record.statusReason = 'learned from one workflow — this hub has no review branches, so the skill owners decide'; }
                report.note = 'This hub has no review branches: the change is kept as a proposal for the skill owners';
                applied = [];
            }
            if (applied.length) {
                progress(directed || forOwner.size ? 'Pushing the change to a new learning branch for review…' : 'Publishing the new skills version…');
                await tick();
                const newVersion = bumpPatch(version);
                const day = new Date(now()).toISOString().slice(0, 10);
                const sourceChanges = [...new Set(applied.flatMap(a => a.record.gate?.changedFiles ?? []))].filter(f => SOURCE_FILE.test(f)).sort();
                const release: ReleaseRecord = {
                    version: newVersion, parent: version, createdAt: new Date(now()).toISOString(), createdBy: 'learning-agent',
                    proposals: applied.map(a => a.record.proposal),
                    files: sourceChanges.map(f => {
                        const before = path.join(base, ...f.split('/'));
                        const after = path.join(cand, ...f.split('/'));
                        return { path: f, before: fs.existsSync(before) ? fs.readFileSync(before, 'utf8') : null, afterHash: fs.existsSync(after) ? normHashText(fs.readFileSync(after, 'utf8')) : '' };
                    }),
                    targets: [...new Set(applied.flatMap(a => a.targets))].sort(),
                };
                const revert = applied.flatMap(a => a.record.draft?.operations ?? []).find(o => o.op === 'release.revert');
                if (revert?.op === 'release.revert') { release.revertOf = revert.release; }
                for (const a of applied) { a.record.release = newVersion; }
                writeFileAtomic(path.join(cand, 'VERSION'), newVersion + '\n');
                prependChangelog(cand, newVersion, day, applied.map(a => a.record), !!directed);
                appendAuditLog(cand, newVersion, day, applied.map(a => a.record), release);
                writeFileAtomic(path.join(cand, 'learning', 'releases', `${newVersion}.json`), JSON.stringify(release, null, 2) + '\n');
                writeCatalogIndex(cand);
                writeManifest(cand);
                // Final cumulative gate against what is published now.
                await tick();
                const changedNow = journal0.changed();
                const final = await runGateAsync({ baseline, candRoot: cand, changedFiles: changedNow, committedActivation, evidenceRoot: base });
                if (!final.passed) {
                    for (const a of applied) { a.record.status = 'rejected-by-gate'; a.record.statusReason = 'the combined change failed the final gate'; a.record.release = undefined; }
                    applied = [];
                } else {
                    if (final.golden) {
                        // The measured effect of the release, kept with its rollback record.
                        release.golden = { before: final.golden.before, after: final.golden.after, summary: final.golden.summary };
                        report.harness = { ...report.harness!, golden: final.golden.summary };
                        writeFileAtomic(path.join(cand, 'learning', 'releases', `${newVersion}.json`), JSON.stringify(release, null, 2) + '\n');
                    }
                    for (const a of applied) { writeFileAtomic(path.join(cand, 'learning', 'proposals', `${a.record.proposal}.json`), JSON.stringify(a.record, null, 2) + '\n'); writeFileAtomic(path.join(cand, 'learning', 'proposals', `${a.record.proposal}.md`), proposalMarkdown(a.record)); }
                    writeManifest(cand);
                    const files: Record<string, string | null> = {};
                    for (const f of journal0.changed()) {
                        const p = path.join(cand, ...f.split('/'));
                        files[f] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
                    }
                    const title = applied.length === 1 ? `skills ${newVersion}: ${applied[0].record.draft?.title ?? 'learned change'}` : `skills ${newVersion}: ${applied.length} learned changes`;
                    const branch = `learning/${newVersion}-${directed ? 'from-workflow-' : ''}${applied[0].record.proposal.slice(-4)}`;
                    const res = await hub.publish({
                        files, baseVersion: version, baseRef: co.ref, version: newVersion, title,
                        body: (directed ? 'Learned from one engineer\'s actual workflow (pasted over the generated one). Review it and merge it after validation — one user never changes the shared skills alone.\n\n'
                            : forOwner.size ? `Every eval passed. A skill owner decides: ${[...new Set(forOwner.values())].join('; ')}. Review it and merge it after validation.\n\n` : '')
                            + applied.map(a => proposalMarkdown(a.record)).join('\n---\n'),
                        branch, auto: !directed && !forOwner.size,
                    });
                    report.release = res.merged ? newVersion : undefined;
                    report.version = newVersion;
                    report.pullRequest = res.pullRequest;
                    report.branch = res.branch ?? (res.merged ? undefined : branch);
                    report.note = res.note;
                    for (const a of applied) {
                        a.record.pullRequest = res.pullRequest;
                        if (!res.merged) { a.record.statusReason = res.note; }
                        // One pull request for the run: with a change for the owners in it, all of it waits for them.
                        if (forOwner.size && !res.merged) {
                            a.record.status = 'pending-owner';
                            a.record.statusReason = `${forOwner.get(a.record) ?? 'in one pull request with a change a skill owner decides on'} — pushed to the review branch ${report.branch ?? branch}`;
                        }
                    }
                    log(`[learn] ${res.merged ? 'published' : 'proposed'} ${newVersion}${report.branch ? ` on ${report.branch}` : ''}${res.pullRequest ? ` (${res.pullRequest})` : ''}${res.note ? ` — ${res.note}` : ''}`);
                }
            }
        }

        // Proposals that were not published go to the data area for the owners and the run history.
        for (const r of records) {
            if (r.status !== 'applied' || !applied.some(a => a.record === r)) {
                // A directed run on a hub without a data area (Git login) still reports them here.
                try { await hub.writeProposal(r, proposalMarkdown(r)); } catch (e) { if (!directed) { throw e; } }
            }
            report.proposals.push({ proposal: r.proposal, title: r.draft?.title ?? r.cluster.title, status: r.status, statusReason: r.statusReason });
            state.handled[r.cluster.key] = { status: r.status, proposal: r.proposal, skillsVersion: version, support: r.cluster.support, at: new Date(now()).toISOString() };
        }
        // The shared loop's state counts shared observations only.
        if (!directed) {
            state.processed = inWindow;
            state.lastRunAt = new Date(now()).toISOString();
            await hub.writeState(state);
        }
    } catch (e) {
        report.error = (e as Error).message;
        log(`[learn] error: ${report.error}`);
    } finally {
        runJournal?.close();
        report.endedAt = new Date(now()).toISOString();
        try { await hub.writeRun(report); } catch { /* the report is still returned */ }
        if (!directed) { await hub.releaseLease(deps.holder); }
        rmrf(work);
    }
    return report;
}

function prependChangelog(root: string, version: string, day: string, recs: ProposalRecord[], oneWorkflow = false): void {
    const f = path.join(root, 'CHANGELOG.md');
    const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '# Changelog\n';
    const entry = [`## ${version} - ${day}`, '', oneWorkflow
        ? 'Learned from an engineer\'s actual workflow (automated skill learning; every change passed the eval gate and was reviewed before it was merged):'
        : 'Learned from use (automated skill learning; every change passed the eval gate):', '',
        ...recs.map(r => `- ${r.draft?.title ?? r.cluster.title} — ${oneWorkflow ? `${r.cluster.support} correction(s) in one workflow` : `${r.cluster.support} observations from ${r.cluster.distinctUsers} users`} (\`${r.proposal}\`).`), '', ''].join('\n');
    const at = cur.indexOf('\n## ');
    writeFileAtomic(f, at >= 0 ? cur.slice(0, at + 1) + entry + cur.slice(at + 1) : `${cur.replace(/\s*$/, '')}\n\n${entry}`);
}

function appendAuditLog(root: string, version: string, day: string, recs: ProposalRecord[], release: ReleaseRecord): void {
    const f = path.join(root, 'docs', 'governance', 'AUDIT-LOG.md');
    if (!fs.existsSync(f)) { return; }
    const cur = fs.readFileSync(f, 'utf8').replace(/\s*$/, '\n');
    const rows = recs.map(r => {
        const files = (r.gate?.changedFiles ?? []).filter(x => SOURCE_FILE.test(x)).join(', ') || '-';
        const event = release.revertOf ? 'ROLLBACK' : 'MODIFY';
        return `| ${day} | ${version} | ${event} | ${files} | ${r.proposal} | learning-agent (eval gate) | ${(r.draft?.title ?? r.cluster.title).replace(/\|/g, '/')}; ${r.cluster.support} observations from ${r.cluster.distinctUsers} users |`;
    });
    writeFileAtomic(f, cur + rows.join('\n') + '\n');
}

