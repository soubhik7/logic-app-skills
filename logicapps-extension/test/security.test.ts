/**
 * Security regressions: hostile shared-hub data (release records, observation batches, proposal
 * files), model output that tries path traversal, files outside the workspace, and Restricted Mode.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR } from './helpers';
import { makeHub, retryDriftBatches } from './learningHelpers';
import { checkOperation, applyOperations } from '../src/learning/operations';
import { analyze, cleanBatch, filterBatches } from '../src/learning/analyzer';
import { FolderHub, readProposals } from '../src/learning/hub';
import { runLearning } from '../src/learning/learner';
import { copyTree, writeFileAtomic } from '../src/learning/fsutil';
import { DEFAULT_POLICY, type Cluster, type ReleaseRecord } from '../src/learning/types';
import type { SessionView } from '../src/shared/types';

const cluster: Cluster = { key: 'regression:3.0.1', kind: 'regression', target: { release: '3.0.1' }, title: 't', support: 3, distinctUsers: 2, rate: 1, evidence: [] };

test('a release record with traversal paths can never be rolled back onto the disk', () => {
    const hub = makeHub();
    const outside = path.join(os.tmpdir(), `pwned-${Date.now()}.json`);
    try {
        const evil: ReleaseRecord = { version: '3.0.1', parent: '3.0.0', createdAt: '', createdBy: 'learning-agent', proposals: [], targets: ['action.http'], files: [{ path: `skills/../../../../../../../..${outside}`, before: '{"x":1}', afterHash: '' }] };
        const ctx = { root: hub, policy: DEFAULT_POLICY, proposalId: 'SP-x', cluster, releases: [evil] };
        assert.match(checkOperation({ op: 'release.revert', release: '3.0.1' }, ctx).join(), /unsafe or malformed/);
        assert.throws(() => applyOperations([{ op: 'release.revert', release: '3.0.1' }], ctx), /unsafe release path/);
        assert.equal(fs.existsSync(outside), false);
    } finally { fs.rmSync(hub, { recursive: true, force: true }); }
});

test('model output cannot use skill names as paths', () => {
    const ctx = { root: path.dirname(SKILLS_DIR), policy: DEFAULT_POLICY, proposalId: 'SP-x', cluster: { ...cluster, kind: 'rule-finding' as const, target: { skill: 'logicapps-triggers' } }, releases: [] };
    assert.match(checkOperation({ op: 'rules.addNote', skill: '../skills/logicapps-triggers', text: 'A note that is long enough.' }, ctx).join(), /not a skill name/);
    assert.match(checkOperation({ op: 'evals.addActivation', skill: 'logicapps-triggers', kind: 'should_not', prompt: 'Which trigger for a queue?', belongsTo: '../../x' }, ctx).join(), /unknown skill/);
    assert.match(checkOperation({ op: 'catalog.addEntry', file: '../../evil.json', entry: { id: 'action.x.y', kind: 'action', title: 'X', summary: 'Xyz', codeView: { type: 'Http' } } }, ctx).join(), /does not exist/);
});

test('hostile or malformed observation batches are dropped field by field, never crash analysis', () => {
    assert.equal(cleanBatch(null), undefined);
    assert.equal(cleanBatch({ schemaVersion: 1, installId: '../../x', createdAt: '2026-11-20T00:00:00Z', events: [] }), undefined);
    const hostile = {
        schemaVersion: 1, id: 'obs-x', installId: 'inst-evil00000000', createdAt: '2026-11-20T10:00:00.000Z', skillsVersion: { toString: 1 },
        events: [
            { kind: 'decision', outcome: 'edited', catalogId: 'action.http', edits: 'not-an-array', skillRules: [1, 2, 'R6'], warnings: 'x' },
            { kind: 'decision', outcome: 'delete-everything' },
            { kind: 'build', issues: [null, { severity: 'error', message: { x: 1 } }], judges: 'x' },
            { kind: 'gap', query: 42 },
            'garbage',
        ],
    };
    const b = cleanBatch(hostile)!;
    assert.equal(b.skillsVersion, '0.0.0');
    assert.equal(b.events.length, 2);
    const kept = filterBatches([hostile as never, ...retryDriftBatches()], { now: Date.parse('2026-11-21T00:00:00Z'), retentionDays: 180, maxBatchesPerUserPerDay: 20 });
    assert.equal(kept.length, 4);
    assert.doesNotThrow(() => analyze(kept, { catalogHas: () => true, catalogValue: () => undefined, ruleOwner: () => undefined, releases: [{ version: '3.0.1', parent: '3.0.0', targets: ['action.http'] } as ReleaseRecord] }));
});

test('a learning run survives broken hub files (state, proposals, releases, observations)', async () => {
    const hubDir = makeHub();
    try {
        const hub = new FolderHub(hubDir);
        for (const b of retryDriftBatches()) { await hub.putObservation(b); }
        writeFileAtomic(path.join(hubDir, 'learning/observations/2026-11/broken.json'), '{not json');
        writeFileAtomic(path.join(hubDir, 'learning/observations/2026-11/huge.json'), JSON.stringify({ pad: 'x'.repeat(3 * 1024 * 1024) }));
        writeFileAtomic(path.join(hubDir, 'learning/state.json'), '{"processed":"nope","handled":[1,2]}');
        writeFileAtomic(path.join(hubDir, 'learning/releases/9.9.9.json'), '{"version":"9.9.9","targets":"x"}');
        writeFileAtomic(path.join(hubDir, 'learning/proposals/SP-bad.json'), '{"proposal":"SP-bad","cluster":{}}');
        assert.deepEqual(readProposals(hubDir).map(p => p.proposal), []);
        const r = await runLearning({ hub, complete: async () => ({ decision: 'no-change', title: 'x', problem: '', rationale: 'noise', risk: 'low', operations: [] }), model: 'fake', holder: 'h', force: true });
        assert.equal(r.error, undefined, r.error);
        assert.equal(r.batchesAnalyzed, 3);
    } finally { fs.rmSync(hubDir, { recursive: true, force: true }); }
});

// ── controller: workspace boundary and Restricted Mode ──────────────────────

let root = '';
let panel: any;
let nextId = 1;
async function api(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = nextId++;
    panel.send({ type: 'api', id, method, params });
    for (let i = 0; i < 2000; i++) {
        const r = panel.posted.find((m: any) => m.type === 'apiResponse' && m.id === id);
        if (r) { if (r.error) { throw new Error(r.error); } return r.result; }
        await new Promise(res => setTimeout(res, 5));
    }
    throw new Error(`no response to ${method}`);
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-sec-'));
    copyTree(SKILLS_DIR, path.join(root, '.github', 'skills'));
    fs.writeFileSync(path.join(root, 'notes.md'), '# inside the workspace');
    __test.workspaceRoot = root;
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'logicapps-extension');
    activate({
        globalState: mapStore(), workspaceState: mapStore(), subscriptions: [], extensionPath: ext, extensionUri: Uri.file(ext),
        globalStorageUri: Uri.file(fs.mkdtempSync(path.join(os.tmpdir(), 'lab-sec-st-'))), extension: { packageJSON: { version: '0.3.0' } },
        secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() { /* */ } }) },
    } as any);
    __test.commands.get('logicAppBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('openFile only opens files inside the workspace', async () => {
    await api('openFile', { path: 'notes.md' });
    await assert.rejects(api('openFile', { path: '/etc/hosts' }), /not found in the workspace/);
    await assert.rejects(api('openFile', { path: '../../../../etc/hosts' }), /not found in the workspace/);
});

test('Restricted Mode: skills shipped in the workspace are not used and no script runs', async () => {
    let s = await api('init') as SessionView;
    assert.equal(s.skills.source, 'workspace');
    __test.trusted = false;
    s = await api('reloadSkills');
    assert.equal(s.skills.source, 'bundled');
    assert.doesNotMatch(s.skills.root, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    __test.trusted = true;
    s = await api('reloadSkills');
    assert.equal(s.skills.source, 'workspace');
});

test('unknown API methods and settings are refused', async () => {
    await assert.rejects(api('evalThis', { code: 'process.exit(1)' }), /Unknown method/);
    await assert.rejects(api('learningSetting', { key: 'hub.folder', value: true }), /Unknown learning setting/);
});
