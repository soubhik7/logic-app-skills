/**
 * Self-improvement harness: the golden rebuild gate (golden workflows rebuilt through the catalog
 * assembly with the candidate skills), tamper-evident golden sign-off, the judge calibration rule
 * (JDG-06) and what the learning loop does with them.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { REPO_DIR, NEXT_VERSION, makeHub, retryDriftBatches, RETRY_PROPOSAL, batch, decision } from './learningHelpers';
import { compareGoldenRebuild, compareStructure, dice, measureGoldenRebuild } from '../src/learning/goldenRebuild';
import { addGoldenCase, goldenReadiness, listGoldenCases, revokeReview, signOffCase } from '../src/learning/goldenCases';
import { calibrationState, judgeInputsSha, runCalibration, scaffoldLabels } from '../src/learning/calibration';
import { measureAsync, runGateAsync } from '../src/learning/gate';
import { FolderHub, type PublishRequest, type PublishResult } from '../src/learning/hub';
import { runLearning } from '../src/learning/learner';
import { copyTree, writeFileAtomic } from '../src/learning/fsutil';
import type { ObservationBatch } from '../src/learning/types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Edits one catalog entry of a hub / repo copy in place. */
function editEntry(root: string, id: string, edit: (e: Obj) => void): void {
    const dir = path.join(root, 'skills', 'adf-catalog', 'assets', 'catalog');
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.json'))) {
        const file = path.join(dir, f);
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        const e = (data.entries ?? []).find((x: Obj) => x.id === id);
        if (e) { edit(e); fs.writeFileSync(file, JSON.stringify(data, null, 2)); return; }
    }
    throw new Error(`catalog entry ${id} not found`);
}

const copyOf = (root: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-cand-')); copyTree(root, d); return d; };
const rm = (...dirs: string[]) => { for (const d of dirs) { fs.rmSync(d, { recursive: true, force: true }); } };
/** The Wait entry no longer says type Wait, so no golden Wait step can be built from it. */
const breakWait = (e: Obj) => { e.codeView.Wait_Before_Poll.type = 'Delay'; };

test('golden rebuild: the current skills rebuild every golden workflow through the catalog assembly', () => {
    const r = measureGoldenRebuild(REPO_DIR);
    assert.equal(r.note, undefined);
    assert.ok(r.cases.length >= 2, 'the repo has golden cases');
    for (const c of r.cases) {
        assert.equal(c.error, undefined, c.error);
        assert.equal(c.workflows.length, listGoldenCases(REPO_DIR).find(x => x.id === c.id)!.workflows.length);
    }
    const t = r.totals;
    // Most steps are built from catalog entries (the rest — scopes, steps without an entry — are written by the model).
    assert.ok(t.assembled / t.nodes > 0.8, `${t.assembled}/${t.nodes} built from the catalog`);
    assert.ok(t.structuralMatchPct >= 99 && t.valueMatchPct >= 95, JSON.stringify(t));
    // The same skills never regress against themselves.
    const same = compareGoldenRebuild(r, measureGoldenRebuild(REPO_DIR, { evidenceRoot: REPO_DIR }));
    assert.deepEqual(same.regressions, []);
    assert.deepEqual(same.improvements, []);
});

test('structure score is the Compare-WorkflowStructure.ps1 formula', () => {
    assert.equal(dice([], []), 1);
    assert.equal(dice(['a', 'a', 'b'], ['a', 'b', 'b']), 2 * 2 / 6);
    const wf = { definition: { triggers: { T: { type: 'Request', kind: 'Http' } }, actions: { A: { type: 'Compose', inputs: "@appsetting('X')" }, B: { type: 'Compose', inputs: 1, runAfter: { A: ['SUCCEEDED'] } } } } };
    assert.equal(compareStructure(wf, wf).pct, 100);
    const rewired = JSON.parse(JSON.stringify(wf));
    rewired.definition.actions.B.runAfter = { A: ['FAILED'] };
    const s = compareStructure(wf, rewired);
    assert.equal(s.components.runAfterEdges, 0);
    assert.equal(s.pct, 75); // runAfter weighs 25 of 100
});

test('golden rebuild gate: a catalog change that breaks a golden step fails and names the step', async () => {
    const hub = makeHub();
    const cand = copyOf(hub);
    try {
        editEntry(cand, 'action.wait', breakWait);
        const base = measureGoldenRebuild(hub);
        const c = compareGoldenRebuild(base, measureGoldenRebuild(cand, { evidenceRoot: hub }));
        assert.ok(c.regressions.some(x => /Wait_Before_Status: no longer built from the catalog \(was action\.wait\)/.test(x)), c.regressions.join('\n'));
        // Through the gate: the check fails, the other checks are unaffected by the rebuild.
        const gate = await runGateAsync({ baseline: await measureAsync(hub), candRoot: cand, changedFiles: [], evidenceRoot: hub });
        const g = gate.checks.find(x => x.id === 'golden-rebuild')!;
        assert.equal(g.passed, false);
        assert.equal(gate.passed, false);
        assert.match(g.detail!, /built from catalog \d+ → \d+\/\d+/);
        assert.ok(gate.golden!.after.assembled < gate.golden!.before.assembled);
    } finally { rm(hub, cand); }
});

test('golden rebuild gate: a learned default that injects an invented value is refused (evidence = baseline skills)', () => {
    const hub = makeHub();
    const cand = copyOf(hub);
    try {
        // The golden Get_Order_Status call has no body: a default now lands in its rebuild.
        editEntry(cand, 'action.webActivity', e => { e.parameters.find((p: Obj) => p.name === 'body').default = 'https://invented-partner.example.net/api/v9'; });
        const c = compareGoldenRebuild(measureGoldenRebuild(hub), measureGoldenRebuild(cand, { evidenceRoot: hub }));
        assert.ok(c.regressions.some(x => /invented literal .*value https:\/\/invented-partner\.example\.net\/api\/v9/.test(x)), c.regressions.join('\n'));
        assert.ok(c.regressions.some(x => /Get_Order_Status: reproduces 100% → \d+% .*added typeProperties\.body/.test(x)), c.regressions.join('\n'));
        // Measured against its own text the value would look grounded: that is why the baseline is the evidence.
        const selfGrounded = compareGoldenRebuild(measureGoldenRebuild(hub), measureGoldenRebuild(cand));
        assert.ok(!selfGrounded.regressions.some(x => /invented literal/.test(x)));
    } finally { rm(hub, cand); }
});

test('golden rebuild gate: an improvement is measured and reported, not just the absence of regressions', () => {
    const broken = copyOf(REPO_DIR);
    try {
        editEntry(broken, 'action.wait', breakWait);
        const c = compareGoldenRebuild(measureGoldenRebuild(broken), measureGoldenRebuild(REPO_DIR, { evidenceRoot: broken }));
        assert.deepEqual(c.regressions, []);
        assert.ok(c.improvements.some(x => /now built from catalog entry action\.wait/.test(x)), c.improvements.join('\n'));
        assert.ok(c.after.assembled > c.before.assembled);
        assert.match(c.summary, /built from catalog (\d+) → (\d+)\//);
    } finally { rm(broken); }
});

test('golden sign-off: a named person, a hash of what was reviewed, stale after an edit', () => {
    const root = copyOf(REPO_DIR);
    try {
        assert.equal(goldenReadiness(root).reviewed, 0);
        assert.throws(() => signOffCase(root, 'ADF-GC-002', '  '), /name of the person/);
        const c = signOffCase(root, 'ADF-GC-002', 'Test Reviewer', '2026-12-19');
        assert.equal(c.review, 'reviewed');
        assert.equal(c.reviewedBy, 'Test Reviewer');
        assert.equal(goldenReadiness(root).reviewed, 1);
        // Marking a case reviewed by hand, without a name, does not count.
        const other = path.join(root, 'evals/golden/ADF-GC-001/case.json');
        writeFileAtomic(other, JSON.stringify({ ...JSON.parse(fs.readFileSync(other, 'utf8')), reviewStatus: 'reviewed' }, null, 4));
        assert.equal(listGoldenCases(root).find(x => x.id === 'ADF-GC-001')!.review, 'unreviewed');
        // Editing the expected output after the sign-off makes the review stale.
        const wf = path.join(root, 'evals/golden/ADF-GC-002/expected/pipeline/PL_Load_Tables.json');
        fs.appendFileSync(wf, '\n');
        const after = listGoldenCases(root).find(x => x.id === 'ADF-GC-002')!;
        assert.equal(after.review, 'stale');
        assert.match(after.reviewNote!, /changed after Test Reviewer signed it off/);
        revokeReview(root, 'ADF-GC-002');
        assert.equal(listGoldenCases(root).find(x => x.id === 'ADF-GC-002')!.review, 'unreviewed');
    } finally { rm(root); }
});

test('a golden case can be added from a saved project; it starts unreviewed and is rebuilt', () => {
    const root = copyOf(REPO_DIR);
    try {
        const c = addGoldenCase(root, { id: 'T-001', title: 'copy', lldFile: path.join(root, 'evals/golden/ADF-GC-002/input/lld.md'), projectDir: path.join(root, 'evals/golden/ADF-GC-002/expected') });
        assert.equal(c.review, 'unreviewed');
        assert.deepEqual(c.workflows, ['PL_Child_LoadTable', 'PL_Load_Tables']);
        assert.throws(() => addGoldenCase(root, { id: 'T-001', lldFile: c.lld!, projectDir: c.expectedDir }), /already exists/);
        const r = measureGoldenRebuild(root);
        const t = r.cases.find(x => x.id === 'T-001')!;
        assert.deepEqual(t.metrics, r.cases.find(x => x.id === 'ADF-GC-002')!.metrics);
    } finally { rm(root); }
});

/** A calibration set of `n` cases with 4 labelled criteria each, and the judge's verdicts. */
function calibrationSet(root: string, n: number, judge: (caseIdx: number, crit: number, label: boolean) => boolean): { verdicts: string; blindMap: string } {
    const verdicts = path.join(root, 'out', 'verdicts');
    const items: Obj = {};
    for (let i = 0; i < n; i++) {
        const id = `cal-${i}`;
        const labels = [0, 1, 2, 3].map(k => ({ id: `ACC-0${k + 1}`, pass: !(i % 2 === 1 && k < 2), note: 'x' }));
        writeFileAtomic(path.join(root, 'evals/judges/calibration/cases', id, 'labels.json'), JSON.stringify({ schemaVersion: 1, id, labelledBy: 'Test Labeller', labelledOn: '2026-12-19', criteria: labels }));
        writeFileAtomic(path.join(root, 'evals/judges/calibration/cases', id, 'acceptance.json'), JSON.stringify({ requirements: labels.map(l => ({ id: l.id })) }));
        const crit = labels.map((l, k) => { const pass = judge(i, k, l.pass); return { id: l.id, pass, evidence: 'seen', ...(pass ? {} : { attribution: 'gap' }) }; });
        writeFileAtomic(path.join(verdicts, `P${i}.json`), JSON.stringify({ judge: 'outer', verdict: crit.some(c => !c.pass) ? 'fail' : 'pass', criteria: crit }));
        items[`P${i}`] = { case: id };
    }
    const blindMap = path.join(root, 'out', 'blind-map.json');
    writeFileAtomic(blindMap, JSON.stringify({ items }));
    return { verdicts, blindMap };
}

test('judge calibration: agreement with human labels, a different model family, stale when its inputs change', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-'));
    try {
        assert.match(calibrationState(root).reason, /no calibration result/);
        const opts = { judgeModel: 'judge-1', judgeFamily: 'other', builderFamily: 'anthropic', minCases: 4, minCriteria: 16, minPerLabel: 4 };
        // A judge that passes everything does not calibrate (fail agreement 0).
        let set = calibrationSet(root, 4, () => true);
        let r = runCalibration(root, { ...opts, verdictsDir: set.verdicts, blindMapFile: set.blindMap });
        assert.equal(r.result!.calibrated, false);
        assert.equal(r.result!.fail_agreement, 0);
        // A judge that agrees with the people does.
        set = calibrationSet(root, 4, (_i, _k, label) => label);
        r = runCalibration(root, { ...opts, verdictsDir: set.verdicts, blindMapFile: set.blindMap, write: true });
        assert.equal(r.result!.calibrated, true, JSON.stringify(r.result));
        assert.equal(r.result!.inputsSha, judgeInputsSha(root));
        assert.equal(calibrationState(root).ok, true);
        assert.match(calibrationState(root, 'another-model').reason, /calibrated judge model is 'judge-1'/);
        // Same family as the builder is refused outright.
        assert.match(runCalibration(root, { ...opts, judgeFamily: 'anthropic', verdictsDir: set.verdicts, blindMapFile: set.blindMap }).problems[0], /different model family/);
        // A changed label makes the stored result stale.
        fs.appendFileSync(path.join(root, 'evals/judges/calibration/cases/cal-0/labels.json'), '\n');
        assert.match(calibrationState(root).reason, /stale/);
        // Labels are a person's: a scaffold has pass null, and null labels are refused.
        fs.mkdirSync(path.join(root, 'evals/judges/calibration/cases/cal-new'), { recursive: true });
        writeFileAtomic(path.join(root, 'evals/judges/calibration/cases/cal-new/acceptance.json'), JSON.stringify({ requirements: [{ id: 'ACC-01' }] }));
        const lf = scaffoldLabels(root, 'cal-new');
        assert.equal(JSON.parse(fs.readFileSync(lf, 'utf8')).criteria[0].pass, null);
        assert.throws(() => scaffoldLabels(root, 'cal-new'), /never overwritten/);
        writeFileAtomic(lf, JSON.stringify({ ...JSON.parse(fs.readFileSync(lf, 'utf8')), labelledBy: 'Someone' }));
        assert.match(runCalibration(root, { ...opts, verdictsDir: set.verdicts, blindMapFile: set.blindMap }).problems[0], /pass true or false/);
    } finally { rm(root); }
});

/** Builds where the product judge keeps failing the same criteria, from three users: one a skill holds, one of the case itself. */
function judgeBatches(): ObservationBatch[] {
    const build = (at: number) => ({ kind: 'build', at, steps: 8, edited: 0, ungrounded: 0, todos: 0, issues: [], judges: [{ judge: 'product', verdict: 'fail', failed: ['ACC-02', 'ERR'] }] }) as never;
    return ['inst-jjjjjjjjjj01', 'inst-jjjjjjjjjj02', 'inst-jjjjjjjjjj03'].map((id, i) => batch(id, [build(Date.parse('2026-11-20T10:00:00Z') + i)]));
}

test('learning loop: an uncalibrated judge never changes the skills; a calibrated one may (JDG-06)', async () => {
    const hubDir = makeHub();
    const hub = new FolderHub(hubDir);
    try {
        for (const b of judgeBatches()) { await hub.putObservation(b); }
        const asked: string[] = [];
        const complete = async (p: string) => { asked.push(p); return { decision: 'no-change', title: 'n', problem: '', rationale: 'nothing to change', risk: 'low', operations: [] }; };
        let r = await runLearning({ hub, complete, model: 'fake', holder: 'h', force: true });
        let j = r.clusters.find(c => c.key === 'judge-finding:product:ERR')!;
        assert.ok(j, JSON.stringify(r.clusters));
        assert.equal(j.eligible, false);
        assert.match(j.reason!, /calibrated against human labels \(JDG-06\)/);
        assert.equal(asked.filter(p => p.includes('judge-finding')).length, 0);
        assert.match(r.harness!.judgeCalibration, /not calibrated/);

        // A stored, current calibration result (as Test-JudgeCalibration.ps1 writes it) lets the signal through.
        writeFileAtomic(path.join(hubDir, 'evals/judges/calibration/result.json'), JSON.stringify({
            schemaVersion: 1, date: '2026-12-19', calibrated: true, pass_agreement: 0.95, fail_agreement: 0.92, criteria: 24, cases: 4,
            judgeModel: 'judge-1', judgeFamily: 'other', builderFamily: 'anthropic', inputsSha: judgeInputsSha(hubDir),
        }));
        r = await runLearning({ hub, complete, model: 'fake', holder: 'h', force: true });
        j = r.clusters.find(c => c.key === 'judge-finding:product:ERR')!;
        assert.equal(j.eligible, true, j.reason);
        assert.equal(asked.filter(p => p.includes('judge-finding')).length, 1);
        // An acceptance criterion of one case is not guidance a skill holds: no AI call for it.
        const own = r.clusters.find(c => c.key === 'judge-finding:product:ACC-02')!;
        assert.deepEqual([own.eligible, own.owner], [false, 'skill-owners'], own.reason);
        assert.match(r.harness!.judgeCalibration, /^calibrated/);
    } finally { rm(hubDir); }
});

test('learning loop: without enough signed-off golden cases a passing change waits for an owner', async () => {
    const hubDir = makeHub({ minReviewedGolden: 1 });
    const hub = new FolderHub(hubDir);
    try {
        for (const b of retryDriftBatches()) { await hub.putObservation(b); }
        let r = await runLearning({ hub, complete: async () => RETRY_PROPOSAL, model: 'fake', holder: 'h', force: true });
        const p = r.proposals[0];
        assert.equal(p.status, 'pending-owner', JSON.stringify(r.proposals));
        assert.match(p.statusReason!, /only 0 golden case\(s\) signed off by a person — the hub policy needs 1/);
        assert.equal(r.release, undefined);
        // The proposal still carries the measured before / after numbers for the owner.
        const md = fs.readFileSync(path.join(hubDir, 'learning/proposals', `${p.proposal}.md`), 'utf8');
        assert.match(md, /## Before \/ after — golden rebuild/);
        assert.match(md, /\| Steps built from the catalog \| \d+\/\d+ \| \d+\/\d+ \|/);

        // A person signs a case off in the hub: the next passing change publishes itself.
        signOffCase(hubDir, 'ADF-GC-002', 'Test Reviewer', '2026-12-19');
        for (const b of retryDriftBatches()) { await hub.putObservation(b); }
        r = await runLearning({ hub, complete: async () => RETRY_PROPOSAL, model: 'fake', holder: 'h', force: true });
        assert.equal(r.release, NEXT_VERSION, JSON.stringify(r.proposals));
        assert.equal(r.harness!.reviewedGolden, 1);
        assert.match(r.harness!.golden!, /1 reviewed/);
        const rel = JSON.parse(fs.readFileSync(path.join(hubDir, `learning/releases/${NEXT_VERSION}.json`), 'utf8'));
        assert.equal(rel.golden.before.reviewed, 1);
    } finally { rm(hubDir); }
});

test('learning loop on GitHub: a change that waits for an owner is a review branch with a pull request, never merged by the run', async () => {
    const hubDir = makeHub({ minReviewedGolden: 1 });
    const published: PublishRequest[] = [];
    // The shared data in a folder, publishing as GitHubHub does it for a request that must not be merged.
    class BranchHub extends FolderHub {
        override readonly kind = 'github' as never;
        override async publish(req: PublishRequest): Promise<PublishResult> {
            published.push(req);
            return req.auto ? { merged: true, version: req.version } : { merged: false, branch: req.branch, pullRequest: 'https://github.com/org/skills/pull/9', note: 'Waiting for the skill owners to review the pull request' };
        }
    }
    const hub = new BranchHub(hubDir);
    try {
        for (const b of retryDriftBatches()) { await hub.putObservation(b); }
        const r = await runLearning({ hub, complete: async () => RETRY_PROPOSAL, model: 'fake', holder: 'h', force: true });
        assert.equal(r.error, undefined, r.error);
        assert.equal(published.length, 1, JSON.stringify(r.proposals));
        assert.equal(published[0].auto, false, 'no automatic merge');
        assert.match(published[0].branch, /^learning\/\d+\.\d+\.\d+-[0-9a-f]{4}$/);
        assert.match(published[0].body, /Every eval passed\. A skill owner decides: only 0 golden case\(s\) signed off by a person/);
        assert.ok(published[0].files['skills/adf-catalog/assets/catalog/activities.json'], 'the branch carries the change itself');
        assert.equal(r.branch, published[0].branch);
        assert.equal(r.pullRequest, 'https://github.com/org/skills/pull/9');
        assert.equal(r.release, undefined, 'not released');
        assert.equal(r.proposals[0].status, 'pending-owner');
        assert.match(r.proposals[0].statusReason!, /signed off by a person .* pushed to the review branch learning\//);
        // The same signal does not open a second pull request while this one waits.
        const again = await runLearning({ hub, complete: async () => RETRY_PROPOSAL, model: 'fake', holder: 'h', force: true });
        assert.equal(published.length, 1);
        assert.match(again.clusters.find(c => c.kind === 'catalog-drift')!.reason!, /already pending-owner/);
    } finally { rm(hubDir); }
});

test('learning loop: a learned change every older check passes is stopped by the golden rebuild', async () => {
    // Three users turn off async on the WebActivity. Learning it into the catalog shape adds a leaf no
    // parameter explains, so the entry can no longer be built from parameters: every golden WebActivity step would
    // fall back to model-written JSON. Lint, security, evals, selftest, activation, the static golden check,
    // scope and replay all pass this change; under the default policy it would have published itself.
    const hubDir = makeHub();
    const hub = new FolderHub(hubDir);
    const edited = () => decision({ outcome: 'edited', catalogId: 'action.webActivity', type: 'WebActivity', title: 'Call partner API', edits: [{ path: 'typeProperties.turnOffAsync', change: 'added', value: true }] });
    const proposal = { decision: 'change', title: 'WebActivity: turn off async', problem: 'Users add turnOffAsync to every call.', rationale: '4 observations from 3 users.', risk: 'low',
        operations: [{ op: 'catalog.setField', id: 'action.webActivity', path: 'shape.typeProperties.turnOffAsync', value: true, reason: 'users converged on it' }] };
    try {
        for (const b of [batch('inst-ssssssssss01', [edited(), edited()]), batch('inst-ssssssssss02', [edited()]), batch('inst-ssssssssss03', [edited()])]) { await hub.putObservation(b); }
        const r = await runLearning({ hub, complete: async () => proposal, model: 'fake', holder: 'h', force: true });
        assert.equal(r.proposals[0].status, 'rejected-by-gate', JSON.stringify(r.proposals));
        assert.match(r.proposals[0].statusReason!, /^golden-rebuild: .*(Post_Orders|Get_Order_Status).*no longer built from the catalog \(was action\.webActivity\)/);
        const rec = JSON.parse(fs.readFileSync(path.join(hubDir, 'learning/proposals', `${r.proposals[0].proposal}.json`), 'utf8'));
        assert.deepEqual(rec.gate.checks.filter((c: Obj) => !c.passed).map((c: Obj) => c.id), ['golden-rebuild']);
        // Every Web activity of the golden cases loses its catalog entry, and nothing else does.
        const golden = path.join(hubDir, 'evals/golden');
        const web = listGoldenCases(hubDir).flatMap(c => {
            const dir = path.join(golden, c.id, 'expected/pipeline');
            return fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').match(/"type":\s*"WebActivity"/g) ?? []);
        }).length;
        assert.ok(web >= 2, `${web} Web activities`);
        assert.equal(rec.gate.golden.after.assembled, rec.gate.golden.before.assembled - web);
        assert.equal(r.release, undefined);
    } finally { rm(hubDir); }
});
