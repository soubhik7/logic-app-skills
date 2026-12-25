/**
 * One live version per pipeline: every pipeline file of an Azure Data Factory project is deployed,
 * so a new version moves the live one (with its trigger, report and judge verdicts) to
 * <project>.versions/<pipeline>/v<N> beside the project. Nothing is deleted; a failure moves it back.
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

/** Writes a live version the way a save does: pipeline file, report, judge verdicts. */
function writeLive(plan: ReturnType<typeof planPaths>, tag: string): void {
    fs.mkdirSync(plan.workflowDir, { recursive: true });
    fs.writeFileSync(plan.workflowFile, `{"tag":"${tag}"}`);
    fs.writeFileSync(plan.reportFile, `report ${tag}`);
    fs.writeFileSync(plan.judgeFile, `{"judge":"${tag}"}`);
}

test('the versions folder sits beside the project, so it is not deployed with it', () => {
    const plan = planPaths('/ws', 'src', 'DataFactory', 'wf-orders');
    assert.equal(plan.versionsDir, path.join(path.resolve('/ws'), 'src', 'DataFactory.versions', 'wf-orders'));
    assert.equal(plan.judgeFile, path.join(path.resolve('/ws'), 'src', 'DataFactory', 'JUDGE-wf-orders.json'));
});

test('a new version moves the live one with its report and judge verdicts; numbering continues', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'DataFactory', 'wf-orders');
        assert.equal(liveVersion(plan), 1, 'the first save is version 1');
        writeLive(plan, 'one');

        const a = archiveLiveVersion(plan);
        assert.equal(a.version, 1);
        assert.equal(a.dir, path.join(plan.versionsDir, 'v1'));
        assert.equal(fs.readFileSync(path.join(a.dir, 'pipeline', 'wf-orders.json'), 'utf8'), '{"tag":"one"}');
        assert.equal(fs.readFileSync(path.join(a.dir, 'GENERATION-REPORT.md'), 'utf8'), 'report one');
        assert.equal(fs.readFileSync(path.join(a.dir, 'JUDGE.json'), 'utf8'), '{"judge":"one"}');
        assert.ok(!fs.existsSync(plan.workflowFile) && !fs.existsSync(plan.reportFile) && !fs.existsSync(plan.judgeFile), 'the live place is free');
        assert.equal(liveVersion(plan), 2);

        writeLive(plan, 'two');
        assert.equal(archiveLiveVersion(plan).version, 2);
        assert.deepEqual(keptVersions(plan), [1, 2]);
        assert.equal(liveVersion(plan), 3);
        assert.equal(fs.readFileSync(path.join(plan.versionsDir, 'v1', 'pipeline', 'wf-orders.json'), 'utf8'), '{"tag":"one"}', 'earlier versions stay as they were');
    } finally { w.done(); }
});

test('a pipeline without a report or judge verdicts (made by hand) is kept too', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'DataFactory', 'wf-hand');
        fs.mkdirSync(plan.workflowDir, { recursive: true });
        fs.writeFileSync(plan.workflowFile, '{"hand":"made"}');
        const a = archiveLiveVersion(plan);
        assert.deepEqual(fs.readdirSync(a.dir), ['pipeline']);
        assert.equal(fs.readFileSync(path.join(a.dir, 'pipeline', 'wf-hand.json'), 'utf8'), '{"hand":"made"}');
    } finally { w.done(); }
});

test('restore moves everything back when the new version cannot be written', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'DataFactory', 'wf-orders');
        writeLive(plan, 'one');
        archiveLiveVersion(plan).restore();
        assert.equal(fs.readFileSync(plan.workflowFile, 'utf8'), '{"tag":"one"}');
        assert.equal(fs.readFileSync(plan.reportFile, 'utf8'), 'report one');
        assert.equal(fs.readFileSync(plan.judgeFile, 'utf8'), '{"judge":"one"}');
        assert.deepEqual(keptVersions(plan), [], 'no empty version left behind');
    } finally { w.done(); }
});

test('the trigger that starts the pipeline moves with it; other pipelines\' triggers stay', () => {
    const w = workspace();
    try {
        const plan = planPaths(w.root, 'src', 'DataFactory', 'wf-orders');
        writeLive(plan, 'one');
        const trig = (n: string, p: string) => JSON.stringify({ name: n, properties: { type: 'ScheduleTrigger', typeProperties: {}, pipelines: [{ pipelineReference: { referenceName: p, type: 'PipelineReference' } }] } });
        fs.mkdirSync(plan.triggerDir, { recursive: true });
        fs.writeFileSync(path.join(plan.triggerDir, 'TR_orders.json'), trig('TR_orders', 'wf-orders'));
        fs.writeFileSync(path.join(plan.triggerDir, 'TR_other.json'), trig('TR_other', 'wf-other'));
        const a = archiveLiveVersion(plan);
        assert.ok(fs.existsSync(path.join(a.dir, 'trigger', 'TR_orders.json')));
        assert.ok(!fs.existsSync(path.join(plan.triggerDir, 'TR_orders.json')));
        assert.ok(fs.existsSync(path.join(plan.triggerDir, 'TR_other.json')));
        a.restore();
        assert.ok(fs.existsSync(path.join(plan.triggerDir, 'TR_orders.json')));
    } finally { w.done(); }
});
