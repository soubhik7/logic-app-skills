/**
 * Profiles come from the skills (no profile is hardcoded in the extension), are decided per
 * workflow, and the full auto build mode builds and saves every outline workflow without stopping.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR, lib } from './helpers';
import { parseAnalysis, profileText } from '../src/ai/prompts';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { planPaths, writeProject } from '../src/builder/projectWriter';
import type { SessionView } from '../src/shared/types';

// â”€â”€ Profiles from the skills â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

test('profiles, their names, skeletons, kinds and error patterns come from the skills', () => {
    const l = lib();
    const ps = l.profiles();
    assert.deepEqual(ps.map(p => p.id), ['A', 'B']);
    assert.ok(Object.keys(ps[0].aspects).length >= 5, 'every aspect row of the table');
    assert.ok(!('name' in ps[0]), 'no profile name taken from the catalog title');
    const shown = JSON.stringify(ps.map(p => [l.profileSummary(p.id), l.profileBuildAspects(p.id)]));
    assert.doesNotMatch(shown, /Mars EDI|StarterKit|SolacetoMarsSFTP|Logic App/i);
    assert.ok(l.profileBuildAspects('A').triggers && !('root' in l.profileBuildAspects('A')) && !('reference workflow' in l.profileBuildAspects('A')));
    assert.ok(ps[0].skeletons.some(s => s.id === 'standard.skeleton.profileA.batch'));
    assert.ok(ps[1].skeletons.some(s => s.id === 'standard.skeleton.profileB.orchestrator'));
    assert.equal(l.profileKind('A'), 'Pipeline');
    assert.equal(l.profileKind('B'), 'Pipeline');
    assert.ok(ps[0].errorPatterns.length > 0 && ps[1].errorPatterns.length > 0);
    assert.ok(ps[0].errorPatterns.includes('pattern.errorHandling.batch') && !ps[1].errorPatterns.includes('pattern.errorHandling.batch'), 'the batch pattern is profile A only');
    assert.match(l.profileSummary('A'), /\S/);
    assert.equal(l.profile('Z'), undefined);
    assert.equal(l.skeleton('A')?.id, 'standard.skeleton.profileA.batch');
    assert.equal(l.skeleton('B', 'standard.skeleton.profileA.batch')?.id, 'standard.skeleton.profileB.orchestrator', 'another profile\'s skeleton is not taken');
    // The prompt text is built from the same data, labelled by id only.
    assert.match(profileText(l, 'A'), /^Profile A:\n {2}- /);
    assert.doesNotMatch(profileText(l, undefined), /Profile [AB] \(/);
    assert.match(profileText(l, undefined), /Profile B:/);
});

test('analysis: a profile per workflow, validated against the skills', () => {
    const a = parseAnalysis({
        summary: 's',
        workflows: [
            { name: 'PL_batch', profile: 'A', profileReason: 'Scheduled batch', skeleton: 'standard.skeleton.profileA.batch', trigger: { title: 'q', candidates: [] }, steps: [] },
            { name: 'PL_master', profile: 'B', profileReason: 'Orchestrator', skeleton: 'standard.skeleton.profileA.batch', trigger: { title: 'h', candidates: [] }, steps: [] },
            { name: 'PL_master2', profile: 'B', trigger: { title: 'h', candidates: [] }, steps: [] },
            { name: 'PL_odd', profile: 'Z', trigger: { title: 'x', candidates: [] }, steps: [] },
        ],
        openQuestions: [],
    }, lib(), 'm');
    assert.deepEqual(a.workflows.map(w => w.profile), ['A', 'B', 'B', undefined]);
    assert.equal(a.workflows[0].profileReason, 'Scheduled batch');
    assert.equal(a.workflows[0].skeletonId, 'standard.skeleton.profileA.batch');
    assert.notEqual(a.workflows[1].skeletonId, 'standard.skeleton.profileA.batch', 'a skeleton of another profile is dropped');
    assert.equal(a.profile, 'B', 'overall profile = the most common one');
});

test('starting a workflow uses its own profile: kind, skeleton and error patterns', () => {
    const l = lib();
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.setAnalysis(parseAnalysis({
        summary: 's',
        workflows: [
            { name: 'PL_batch', profile: 'A', trigger: { title: 'q', candidates: [] }, steps: [] },
            { name: 'PL_master', profile: 'B', trigger: { title: 'h', candidates: [] }, steps: [] },
        ],
        openQuestions: [],
    }, l, 'm'));
    s.startBuilding(l, 1);
    assert.equal(s.effectiveProfile(), 'B');
    assert.equal(s.data.workflow.kind, 'Pipeline');
    assert.ok('FailedChildren' in (s.data.workflow.definition.variables as object), 'the orchestrator skeleton');
    s.startBuilding(l, 0);
    assert.equal(s.effectiveProfile(), 'A');
    assert.equal(s.data.workflow.kind, 'Pipeline');
    assert.ok('WindowStart' in (s.data.workflow.definition.parameters as object), 'the batch skeleton');
    // The engineer's choice wins over the outline.
    s.updateSettings({ profile: 'B' });
    assert.equal(s.effectiveProfile(), 'B');
    s.updateSettings({ profile: 'not a profile!' } as never);
    assert.equal(s.data.settings.profile, 'B', 'an invalid id is ignored');
    s.updateSettings({ buildMode: 'auto' });
    assert.equal(s.data.settings.buildMode, 'auto');
});

test('global parameters are written for a pipeline that reads them, as the profile\'s "settings" aspect says', () => {
    const l = lib();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-prof-'));
    try {
        const wf = { definition: { triggers: {}, actions: { a: { type: 'SetVariable', typeProperties: { variableName: 'V', value: "@pipeline().globalParameters.Partner_BaseUrl" } } } }, kind: 'Pipeline' } as never;
        writeProject(planPaths(dir, 'src', 'P', 'PL_a'), wf, l, 'A');
        assert.match(l.profile('A')!.aspects.settings ?? '', /global parameters per environment/i, 'the skills ask for it');
        const file = path.join(dir, 'src', 'P', 'globalParameters', 'P.json');
        assert.ok(fs.existsSync(file));
        assert.ok('Partner_BaseUrl' in JSON.parse(fs.readFileSync(file, 'utf8')).properties);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// â”€â”€ Full auto build through the extension host â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const LLD = `# LLD - Orders
## 4 Data flow
4.1 PL_Orders_One: every night at 02:00 UTC, POST the orders to the partner API (global parameter Order_ApiBaseUrl), then check them.
4.2 PL_Orders_Two: every hour, GET the order status from the partner API.`;

const WEB = (method: string, name: string) => ({ type: 'WebActivity', typeProperties: { url: `@concat(pipeline().globalParameters.Order_ApiBaseUrl, '/${name}')`, method, ...(method === 'POST' ? { body: '{}' } : {}) }, policy: { retry: 3, retryIntervalInSeconds: 10, timeout: '0.00:10:00' } });

let root = '';
let panel: any;
let nextId = 1;
let failSecond = false;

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

async function waitFor(pred: (s: SessionView) => boolean, what: string): Promise<SessionView> {
    let s: SessionView | undefined;
    for (let i = 0; i < 1000; i++) {
        s = await api('init') as SessionView;
        if (pred(s)) { return s; }
        await new Promise(res => setTimeout(res, 10));
    }
    throw new Error(`timed out waiting for ${what}: ${JSON.stringify(s?.autoRun)} ${s?.lastError ?? ''}`);
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-auto-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('learning.judgeOnSave', false);
    __test.warningChoice = 'Build automatically';
    const l = lib();
    const sched = l.codeViewObject('trigger.schedule')!;
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Orders.',
                workflowPlan: { count: 2, reasoning: 'Two triggers in Section 4.1 and Section 4.2.', sources: ['Section 4.1', 'Section 4.2'] },
                workflows: [
                    { name: 'PL_Orders_One', origin: 'named', profile: 'A', profileReason: 'Scheduled batch', skeleton: 'standard.skeleton.profileA.batch',
                        trigger: { title: 'Nightly schedule', lldRef: 'Section 4.1', candidates: ['trigger.schedule'] },
                        steps: [
                            { id: '1', title: 'POST orders', lldRef: 'Section 4.1', candidates: ['action.webActivity'] },
                            { id: '2', title: 'Check orders', lldRef: 'Section 4.1', candidates: ['action.webActivity'] },
                        ] },
                    { name: 'PL_Orders_Two', origin: 'named', profile: 'B', profileReason: 'Orchestrator', skeleton: 'standard.skeleton.profileB.orchestrator',
                        trigger: { title: 'Hourly schedule', lldRef: 'Section 4.2', candidates: ['trigger.schedule'] },
                        steps: [{ id: '1', title: 'GET status', lldRef: 'Section 4.2', candidates: ['action.webActivity'] }] },
                ],
                openQuestions: [],
            });
        }
        // Which pipeline is being built.
        const b = prompt.includes('NEXT single step of PL_Orders_Two');
        if (b && failSecond) { return '{}'; }
        if (prompt.includes('next step IS the trigger')) {
            return JSON.stringify({ recommendations: [{ kind: 'trigger', name: b ? 'TR_Hourly_Status' : sched.name, stepRef: 'TRIGGER', catalogId: 'trigger.schedule', definition: sched.value, title: 'Trigger', rationale: 'LLD Section 4', confidence: 'high' }] });
        }
        const step = b ? { name: 'Get_Order_Status', ref: '1', method: 'GET', path: 'status' }
            : !prompt.includes('"Post_Order"') ? { name: 'Post_Order', ref: '1', method: 'POST', path: 'orders' }
            : { name: 'Check_Order', ref: '2', method: 'GET', path: 'orders/check' };
        if (!prompt.includes(`"${step.name}"`)) {
            return JSON.stringify({ recommendations: [
                { kind: 'action', name: step.name, catalogId: 'action.webActivity', stepRef: step.ref, title: step.name, rationale: 'LLD Section 4', definition: WEB(step.method, step.path) },
                { kind: 'action', name: 'Alternative_Not_Taken', catalogId: 'action.executePipeline', title: 'Alternative', rationale: 'child pipeline', definition: { type: 'ExecutePipeline', typeProperties: { pipeline: { referenceName: 'PL_Child', type: 'PipelineReference' }, waitOnCompletion: true } } },
            ] });
        }
        return JSON.stringify({ done: true, doneReason: 'All LLD steps are built.', recommendations: [] });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const secrets = new Map<string, string>();
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'adf-extension');
    const ctx: any = {
        globalState: mapStore(),
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
        subscriptions: [],
        extensionPath: ext,
        extensionUri: Uri.file(ext),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('adfBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('the panel lists the profiles of the skills and accepts only those', async () => {
    const s = await api('init') as SessionView;
    assert.deepEqual(s.skills.profiles?.map(p => p.id), ['A', 'B']);
    assert.ok(s.skills.profiles!.every(p => p.summary.length > 0 && Object.keys(p.aspects).length > 0));
    assert.doesNotMatch(JSON.stringify(s.skills.profiles), /Mars EDI|StarterKit|SolacetoMarsSFTP/i, 'no reference-app names in the panel');
    let v = await api('updateSettings', { profile: 'Z' }) as SessionView;
    assert.equal(v.settings.profile, 'auto', 'a profile the skills do not define is ignored');
    v = await api('updateSettings', { profile: 'B', buildMode: 'auto' }) as SessionView;
    assert.equal(v.settings.profile, 'B');
    assert.equal(v.settings.buildMode, 'auto');
    v = await api('updateSettings', { profile: 'auto' }) as SessionView;
    assert.equal(v.settings.profile, 'auto');
});

test('full auto builds and saves every workflow, each with its own profile, keeping an existing version', async () => {
    await api('addPasted', { name: 'lld.md', text: LLD });
    const a = await api('analyze') as SessionView;
    assert.equal(a.analysis?.workflows.length, 2, a.lastError);
    assert.deepEqual(a.analysis!.workflows.map(w => w.profile), ['A', 'B']);
    const project = a.settings.projectName;
    // PL_Orders_One exists already: full auto makes the build its new version and keeps the old one, unchanged, in <project>.versions.
    const existing = path.join(root, 'src', project, 'pipeline', 'PL_Orders_One.json');
    fs.mkdirSync(path.dirname(existing), { recursive: true });
    fs.writeFileSync(existing, '{"hand":"made"}');

    __test.modelDelay = 50; // long enough for the panel to be told of every step
    __test.config.set('learning.judgeOnSave', true);
    const started = await api('autoBuild', { all: true }) as SessionView;
    assert.ok(started.autoRun, 'the run is visible at once');
    const s = await waitFor(x => !!x.autoRun && !x.autoRun.running, 'auto run end');
    __test.modelDelay = 0;
    __test.config.set('learning.judgeOnSave', false);
    const run = s.autoRun!;
    assert.equal(run.stoppedReason, undefined, JSON.stringify(run));
    assert.equal(run.total, 2);
    assert.deepEqual(run.results.map(r => r.profile), ['A', 'B']);
    assert.deepEqual(run.results.map(r => r.saved?.split(path.sep).join('/')), [`src/${project}/pipeline/PL_Orders_One.json`, `src/${project}/pipeline/PL_Orders_Two.json`]);
    assert.deepEqual(run.results.map(r => r.steps), [3, 2], JSON.stringify(run.results));
    assert.ok(run.results.every(r => r.unverified === 0 && r.skipped === 0), 'every step is on a catalog entry and nothing was skipped: nothing to check first');
    assert.equal(fs.readFileSync(path.join(root, 'src', `${project}.versions`, 'PL_Orders_One', 'v1', 'pipeline', 'PL_Orders_One.json'), 'utf8'), '{"hand":"made"}', 'the earlier version is kept, not deleted');
    assert.deepEqual(fs.readdirSync(path.join(root, 'src', project, 'pipeline')).sort(), ['PL_Orders_One.json', 'PL_Orders_Two.json'], 'one live file per pipeline');

    const one = JSON.parse(fs.readFileSync(existing, 'utf8'));
    const two = JSON.parse(fs.readFileSync(path.join(root, 'src', project, 'pipeline', 'PL_Orders_Two.json'), 'utf8'));
    assert.deepEqual(one.properties.activities.map((a: any) => a.name), ['Post_Order', 'Check_Order'], 'primary taken, in sequence');
    assert.deepEqual(two.properties.activities.map((a: any) => a.name), ['Get_Order_Status'], 'primary taken');
    assert.ok(!JSON.stringify(one).includes('Alternative_Not_Taken'));
    assert.ok(fs.existsSync(path.join(root, 'src', project, 'GENERATION-REPORT-PL_Orders_Two.md')));
    assert.ok(!__test.messages.some(m => /Build \d+ workflows? automatically/.test(m)), 'nothing to confirm: no open questions, nothing unsaved');

    // The panel could follow it: steps decided of all, the row of the running workflow, what each request is for, the judges.
    const seen: SessionView[] = panel.posted.filter((m: any) => m.type === 'state' || m.type === 'apiResponse').map((m: any) => m.state ?? m.result).filter((x: any) => x?.autoRun?.running);
    assert.ok(seen.length && seen.every(x => x.autoRun!.live && x.now > 0));
    for (const [wf, total] of [['PL_Orders_One', 3], ['PL_Orders_Two', 2]] as const) {
        const mine = seen.filter(x => x.autoRun!.workflow === wf && x.autoRun!.live!.total);
        assert.deepEqual([...new Set(mine.map(x => x.autoRun!.live!.done))], Array.from({ length: total + 1 }, (_, i) => i), `${wf}: trigger and steps, one after the other`);
        assert.ok(mine.every(x => x.autoRun!.live!.total === total && x.autoRun!.results[x.autoRun!.index].steps === x.autoRun!.live!.done), 'the row counts along');
        assert.ok(mine.some(x => x.autoRun!.live!.phase === 'judge' && x.autoRun!.live!.done === total), 'the judges after the last step are shown as such');
    }
    assert.deepEqual([...new Set(seen.flatMap(x => (x.busy?.steps ?? []).map(q => `${q.id ?? 'trigger'} ${q.title}`)))], ['trigger Nightly schedule', '1 POST orders', '2 Check orders', 'trigger Hourly schedule', '1 GET status']);
    assert.equal(run.live, undefined, 'a finished run has no live progress');

    // Saved outline workflows are marked; "all" builds them again only when every one is saved.
    assert.deepEqual(s.analysis!.workflows.map(w => w.savedPath?.split(path.sep).join('/')), [`src/${project}/pipeline/PL_Orders_One.json`, `src/${project}/pipeline/PL_Orders_Two.json`]);
    const d = await api('dismissAutoRun') as SessionView;
    assert.equal(d.autoRun, undefined);
});

test('full auto stops on an error and keeps the unfinished workflow on the canvas', async () => {
    failSecond = true;
    // Otherwise the token saver answers the same prompts from the first run locally.
    __test.config.set('tokens.responseCache', false);
    await api('autoBuild', { index: 1 });
    const s = await waitFor(x => !!x.autoRun && !x.autoRun.running, 'auto run end');
    const run = s.autoRun!;
    assert.match(run.stoppedReason ?? '', /PL_Orders_Two/);
    assert.equal(run.results[0].saved, undefined);
    assert.ok(run.results[0].stopped);
    assert.equal(s.phase, 'build', 'the canvas stays for step by step');
    // The other calls work again once the run is over.
    const v = await api('updateSettings', { buildMode: 'step' }) as SessionView;
    assert.equal(v.settings.buildMode, 'step');
    failSecond = false;
});

test('full auto asks once to correct an activity that repeats the one before it; with review on it stops before an ungrounded step and then continues the same workflow', async () => {
    const base = __test.modelReply;
    const l = lib();
    const check = (right: boolean) => JSON.stringify({ recommendations: [
        { kind: 'action', name: 'Check_Order', stepRef: '2', title: 'Check', rationale: 'LLD Section 4', confidence: 'high', catalogId: 'action.webActivity',
            definition: right ? { ...WEB('GET', 'orders/check'), typeProperties: { url: "@concat(pipeline().globalParameters.Order_ApiBaseUrl, '/check/', activity('Post_Order').output.id)", method: 'GET' } } : WEB('POST', 'orders') },
    ] });
    const post = JSON.stringify({ recommendations: [
        { kind: 'action', name: 'Post_Order', stepRef: '1', title: 'Post', rationale: 'LLD Section 4', confidence: 'high', definition: WEB('POST', 'orders') },
    ] });
    let mode: 'duplicate' | 'ungrounded' = 'duplicate';
    let corrections = 0;
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('CHECK FINDINGS ON YOUR LAST ANSWER')) {
            corrections++;
            assert.match(prompt, /Same configuration as the existing action "Post_Order".*\(DUPLICATE\)/, 'the correction names the finding');
            assert.match(prompt, /ACTIVITY NAME: Check_Order/);
            assert.ok(prompt.length < 4_000, `a small request, not the build prompt (${prompt.length} chars)`);
            return JSON.stringify({ definition: JSON.parse(check(true)).recommendations[0].definition });
        }
        const wfOne = prompt.includes('NEXT single step of PL_Orders_One') && !prompt.includes('next step IS the trigger');
        if (!wfOne) { return base(prompt); }
        if (mode === 'ungrounded' && !prompt.includes('"Post_Order"')) { return post; }
        if (!prompt.includes('"Post_Order"') || prompt.includes('"Check_Order"')) { return base(prompt); }
        // The POST once more instead of the check.
        return mode === 'duplicate' ? check(false) : base(prompt);
    };
    try {
        assert.ok(l.skeleton('A'));
        __test.config.set('build.planFirst', 'off');   // one request per step, so the mock below sees "NEXT single step of …"
        await api('autoBuild', { index: 0 });
        let s = await waitFor(x => !!x.autoRun && !x.autoRun.running, 'auto run end');
        assert.equal(s.autoRun!.stoppedReason, undefined, JSON.stringify(s.autoRun));
        assert.equal(corrections, 1, 'one correction request');
        const saved = JSON.parse(fs.readFileSync(path.join(root, s.autoRun!.results[0].saved!), 'utf8'));
        const checkAct = saved.properties.activities.find((a: any) => a.name === 'Check_Order');
        assert.deepEqual(checkAct.dependsOn.map((d: any) => d.activity), ['Post_Order'], 'the corrected answer was taken: it runs after the activity it reads');

        // Review on: a step not built on a catalog entry stops the run before it is accepted.
        __test.config.set('build.autoReview', true);
        __test.config.set('build.ruleSteps', false);   // otherwise the tool builds step 1 itself from the catalog entry
        mode = 'ungrounded';
        await api('autoBuild', { index: 0 });
        s = await waitFor(x => !!x.autoRun && !x.autoRun.running, 'review stop');
        assert.match(s.autoRun!.stoppedReason ?? '', /stopped for review at "Post_Order" because it is not built on a catalog entry/, JSON.stringify(s.autoRun));
        assert.equal(s.pending?.recommendations[0]?.name, 'Post_Order', 'the step waits on the canvas');
        assert.equal(s.autoRun!.results[0].saved, undefined);
        // The engineer accepts it; the next run continues this workflow instead of starting it again.
        await api('accept', { index: 0 });
        await api('autoBuild', { index: 0 });
        s = await waitFor(x => !!x.autoRun && !x.autoRun.running, 'resumed run end');
        assert.equal(s.autoRun!.stoppedReason, undefined, JSON.stringify(s.autoRun));
        assert.ok(s.autoRun!.results[0].saved, 'saved after the review');
        assert.equal(s.autoRun!.results[0].unverified, 1, 'the accepted ungrounded step is counted for Gate B');
    } finally {
        __test.modelReply = base;
        __test.config.delete('build.autoReview');
        __test.config.delete('build.ruleSteps');
        __test.config.delete('build.planFirst');
    }
});
