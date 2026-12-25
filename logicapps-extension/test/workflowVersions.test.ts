/**
 * One live version per workflow: every workflow folder of a Logic App project is deployed and runs,
 * so a new version moves the live one (with its report and judge verdicts) to
 * <project>.versions/<workflow>/v<N> beside the project. Nothing is deleted; a failure moves it back.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { archiveLiveVersion, keptVersions, liveVersion, planPaths } from '../src/builder/projectWriter';

function workspace(): { root: string; done: () => void } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-versions-'));
    return { root, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** Writes a live version the way a save does: workflow.json, report, judge verdicts. */
function writeLive(plan: ReturnType<typeof planPaths>, tag: string): void {
    fs.mkdirSync(plan.workflowDir, { recursive: true });
    fs.writeFileSync(plan.workflowFile, `{"tag":"${tag}"}`);
    fs.writeFileSync(plan.reportFile, `report ${tag}`);
    fs.writeFileSync(plan.judgeFile, `{"judge":"${tag}"}`);
}

test('the versions folder sits beside the project, so it is not deployed with it', () => {
    const plan = planPaths('/ws', 'src', 'LogicApp', 'wf-orders');
    assert.equal(plan.versionsDir, path.join(path.resolve('/ws'), 'src', 'LogicApp.versions', 'wf-orders'));
    assert.equal(plan.judgeFile, path.join(path.resolve('/ws'), 'src', 'LogicApp', 'JUDGE-wf-orders.json'));
});

test('a new version moves the live one with its report and judge verdicts; numbering continues', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'LogicApp', 'wf-orders');
        assert.equal(liveVersion(plan), 1, 'the first save is version 1');
        writeLive(plan, 'one');

        const a = archiveLiveVersion(plan);
        assert.equal(a.version, 1);
        assert.equal(a.dir, path.join(plan.versionsDir, 'v1'));
        assert.equal(fs.readFileSync(path.join(a.dir, 'workflow.json'), 'utf8'), '{"tag":"one"}');
        assert.equal(fs.readFileSync(path.join(a.dir, 'GENERATION-REPORT.md'), 'utf8'), 'report one');
        assert.equal(fs.readFileSync(path.join(a.dir, 'JUDGE.json'), 'utf8'), '{"judge":"one"}');
        assert.ok(!fs.existsSync(plan.workflowFile) && !fs.existsSync(plan.reportFile) && !fs.existsSync(plan.judgeFile), 'the live place is free');
        assert.equal(liveVersion(plan), 2);

        writeLive(plan, 'two');
        assert.equal(archiveLiveVersion(plan).version, 2);
        assert.deepEqual(keptVersions(plan), [1, 2]);
        assert.equal(liveVersion(plan), 3);
        assert.equal(fs.readFileSync(path.join(plan.versionsDir, 'v1', 'workflow.json'), 'utf8'), '{"tag":"one"}', 'earlier versions stay as they were');
    } finally { w.done(); }
});

test('a workflow without a report or judge verdicts (made by hand) is kept too', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'LogicApp', 'wf-hand');
        fs.mkdirSync(plan.workflowDir, { recursive: true });
        fs.writeFileSync(plan.workflowFile, '{"hand":"made"}');
        const a = archiveLiveVersion(plan);
        assert.deepEqual(fs.readdirSync(a.dir), ['workflow.json']);
        assert.equal(fs.readFileSync(path.join(a.dir, 'workflow.json'), 'utf8'), '{"hand":"made"}');
    } finally { w.done(); }
});

test('restore moves everything back when the new version cannot be written', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'LogicApp', 'wf-orders');
        writeLive(plan, 'one');
        archiveLiveVersion(plan).restore();
        assert.equal(fs.readFileSync(plan.workflowFile, 'utf8'), '{"tag":"one"}');
        assert.equal(fs.readFileSync(plan.reportFile, 'utf8'), 'report one');
        assert.equal(fs.readFileSync(plan.judgeFile, 'utf8'), '{"judge":"one"}');
        assert.deepEqual(keptVersions(plan), [], 'no empty version left behind');
    } finally { w.done(); }
});

test('a name clash inside the workflow folder stops before anything moves', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'LogicApp', 'wf-orders');
        writeLive(plan, 'one');
        fs.writeFileSync(path.join(plan.workflowDir, 'GENERATION-REPORT.md'), 'a file of the workflow folder');
        assert.throws(() => archiveLiveVersion(plan), /nothing was written/);
        assert.ok(fs.existsSync(plan.workflowFile) && fs.existsSync(plan.reportFile));
        assert.ok(!fs.existsSync(plan.versionsDir));
    } finally { w.done(); }
});
