/**
 * Templates and prepared steps through the extension host: a wrong template is corrected once, the templates are
 * approved once, one request prepares several steps that are decided one at a time, a change asks again only for
 * what depends on it, and a finished outline is not asked about again. All data is made up.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR, lib } from './helpers';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD — Sample
## 4 Data flow
4.1 Run every night at 02:00 UTC with the batch size of the pipeline parameter.
4.2 Set the envelope, then the summary from the envelope, then the label, then the note from the summary.
## 5 Security
The caller sends a partner token.
## 6 Volumes
${'The volume table is long and no step needs it. '.repeat(200)}`;

const input = (name: string, kind: string, ref = '') => ({ name, kind, ref });
const template = (inputs: unknown[], over = {}) => ({ why: 'Part of the message.', inputs, outputs: ['text'], onError: '', sources: ['4'], ...over });
const set = (variableName: string, value: string) => ({ type: 'SetVariable', typeProperties: { variableName, value } });
const STEPS = [
    { id: 'S1', title: 'Set envelope', inputs: [input('item', 'trigger')], definition: set('Envelope', "@concat('Run ', pipeline().RunId)") },
    { id: 'S2', title: 'Set summary', inputs: [input('envelope', 'step', 'S1')], definition: set('Summary', "@string(activity('Set_Envelope').output)") },
    { id: 'S3', title: 'Set label', inputs: [input('item', 'trigger')], definition: set('Label', '@pipeline().Pipeline') },
    { id: 'S4', title: 'Set note', inputs: [input('summary', 'step', 'S2')], definition: set('Note', "@string(activity('Set_Summary').output)") },
];
const actionName = (title: string) => title.split(' ').map(w => w[0].toUpperCase() + w.slice(1)).join('_');

let root = '';
let panel: any;
let nextId = 1;
/** Outline items asked for, one row per recommend request; 'REPAIR' for a template correction, 'END' without an open item. */
let asked: string[][] = [];
let prompts: string[] = [];
/** Templates as the analysis writes them. */
let badLink = false;
let missingToken = false;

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
/** The view once the background recommendation has ended. */
async function settled(): Promise<SessionView> {
    for (let i = 0; i < 1000; i++) {
        await new Promise(res => setTimeout(res, 5));
        const s = await api('init') as SessionView;
        if (!s.busy && !s.autoRun?.running) { return s; }
    }
    throw new Error('still busy');
}
const proposed = (s: SessionView) => s.pending?.recommendations[0]?.stepRef ?? (s.pending?.done ? 'DONE' : s.pending?.gap ? 'GAP' : s.lastError ?? 'NONE');

async function analyzed(): Promise<SessionView> {
    asked = [];
    prompts = [];
    const a = await api('analyze', { fresh: true }) as SessionView;
    assert.ok(a.analysis, a.lastError);
    return a;
}
/** Starts PL_Sample and accepts its trigger; the first step is then on screen. */
async function atFirstStep(): Promise<SessionView> {
    await api('startBuilding', { index: 0 });
    let s = await settled();
    assert.equal(proposed(s), 'TRIGGER', s.lastError);
    asked = [];
    await api('accept', { index: 0 });
    s = await settled();
    return s;
}

before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-ahead-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('learning.judgeOnSave', false);
    __test.config.set('tokens.responseCache', false);
    const sched = lib().codeViewObject('trigger.schedule')!;
    __test.modelReply = (prompt: string) => {
        prompts.push(prompt);
        if (prompt.startsWith('You wrote step templates')) {
            asked.push(['REPAIR']);
            return JSON.stringify({ steps: [{ workflow: 'PL_Sample', step: 'S2', candidates: ['action.setVariable'], template: template(STEPS[1].inputs) }] });
        }
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return JSON.stringify({
                summary: 'Sample.', workflowPlan: { count: 1, reasoning: 'One trigger.', sources: ['4'] },
                workflows: [{ name: 'PL_Sample', origin: 'named', profile: 'A', profileReason: 'Batch', skeleton: 'standard.skeleton.profileA.batch',
                    trigger: { title: 'Nightly schedule', lldRef: '4', candidates: ['trigger.schedule'], template: template([input('frequency', 'fixed', 'Day'), input('interval', 'fixed', '1'), input('start time', 'fixed', '02:00'), input('time zone', 'fixed', 'UTC')]) },
                    steps: STEPS.map(s => ({ id: s.id, title: s.title, lldRef: '4', container: '$root', candidates: ['action.setVariable'],
                        template: template(s.id === 'S2' && badLink ? [input('envelope', 'step', 'S9')] : s.id === 'S3' && missingToken ? [input('partner token', 'missing', 'Get_Partner_Token')] : s.inputs) })) }],
                openQuestions: [],
            });
        }
        if (prompt.includes('next step IS the trigger')) {
            asked.push(['TRIGGER']);
            return JSON.stringify({ recommendations: [{ kind: 'trigger', stepRef: 'TRIGGER', title: 'Trigger', rationale: 'LLD', confidence: 'high', name: sched.name, catalogId: 'trigger.schedule', definition: sched.value }] });
        }
        const at = prompt.lastIndexOf('=== NEXT PENDING OUTLINE ITEM');
        const text = at < 0 ? '' : prompt.slice(at, prompt.indexOf('\n===', at + 5));
        const ids = STEPS.filter(s => new RegExp(`(?:^|\\W)${s.id}: ${s.title}`, 'm').test(text)).map(s => s.id);
        asked.push(ids.length ? ids : ['END']);
        if (!ids.length) { return JSON.stringify({ noneFits: { reason: 'No entry writes the audit record.' }, recommendations: [] }); }
        const canvas = prompt.slice(prompt.lastIndexOf('=== CURRENT '));
        return JSON.stringify({ recommendations: STEPS.filter(s => ids.includes(s.id)).map(s => ({
            kind: 'action', stepRef: s.id, title: s.title, rationale: 'LLD 4', confidence: 'high', container: '$root', catalogId: 'action.setVariable', name: actionName(s.title),
            // A single request sees what the envelope is called now.
            definition: canvas.includes('Set_Wrapper') ? JSON.parse(JSON.stringify(s.definition).replace('Set_Envelope', 'Set_Wrapper')) : s.definition,
        })) });
    };
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; }, setKeysForSync() { /* */ } });
    const ext = path.resolve(SKILLS_DIR, '..', '..', 'adf-extension');
    activate({
        globalState: mapStore(), workspaceState: mapStore(), subscriptions: [], extensionPath: ext, extensionUri: Uri.file(ext),
        secrets: { get: async () => undefined, store: async () => { /* */ }, delete: async () => { /* */ }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
    } as any);
    __test.commands.get('adfBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
    await api('addPasted', { name: 'lld.md', text: LLD });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('a wrong link in a template goes back to the AI once; a gap of the LLD becomes a question', async () => {
    badLink = true;
    missingToken = true;
    const s = await analyzed();
    assert.deepEqual(asked, [['REPAIR']], 'one small request for the mistakes');
    assert.match(prompts[1], /S2 — input "envelope" comes from step "S9", which does not exist/);
    assert.ok(!prompts[1].includes('partner token'), 'a gap is not a mistake');
    const w = s.analysis!.workflows[0];
    assert.equal(w.steps[1].template?.inputs[0].ref, 'S1', 'corrected');
    const q = s.analysis!.openQuestions.filter(x => x.kind === 'template');
    assert.deepEqual(q.map(x => x.step), ['S3']);
    assert.match(q[0].question, /partner token.*Get_Partner_Token/);
    badLink = false;
    missingToken = false;
});

test('the templates are approved once, before the first build', async () => {
    let s = await analyzed();
    assert.deepEqual(asked, [], 'good templates: no second request');
    __test.warningChoice = undefined;
    s = await api('startBuilding', { index: 0 });
    assert.equal(s.phase, 'outline', 'not approved: nothing is built');
    s = await api('approveTemplates', { workflow: 'PL_Sample' });
    assert.equal(s.analysis!.workflows[0].templatesApproved, true);
    s = await api('startBuilding', { index: 0 });
    assert.equal(s.phase, 'build', 'approved in the outline: no question');
    await settled();
    __test.warningChoice = 'Start over';
});

test('step by step: one request prepares the steps, each is decided on its own and gets only its LLD sections', async () => {
    let s = await atFirstStep();
    assert.deepEqual(asked, [['S1', 'S2', 'S3', 'S4']], 'one request');
    assert.equal(proposed(s), 'S1');
    assert.deepEqual(s.pending?.prepared, { left: 3 });
    assert.equal(s.steps.length, 1, 'only the trigger is in the workflow: nothing is accepted for the engineer');
    const p = prompts[prompts.length - 1];
    assert.ok(p.includes('STEP TEMPLATES') && p.includes('Set the envelope, then the summary'));
    assert.ok(!p.includes('The volume table is long'), 'a long section no template cites stays out');
    for (const id of ['S2', 'S3', 'S4']) {
        await api('accept', { index: 0 });
        s = await settled();
        assert.equal(proposed(s), id);
        assert.deepEqual(s.pending!.recommendations[0].warnings, [], id);
    }
    assert.equal(asked.length, 1, 'no further request');
});

test('step by step: another name is followed, an edit asks again only for what depends on the step', async () => {
    let s = await atFirstStep();
    await api('accept', { index: 0, name: 'Set_Wrapper' });
    s = await settled();
    assert.equal(proposed(s), 'S2');
    assert.ok(JSON.stringify(s.pending!.recommendations[0].definition).includes('Set_Wrapper'), JSON.stringify(s.pending!.recommendations[0].definition));
    // S2 and S4 read what the edited step makes; S3 does not.
    assert.deepEqual(asked.slice(1).flat().filter(x => x === 'S3'), [], `S3 is not asked for again: ${JSON.stringify(asked)}`);
    await api('skip', {});
    s = await settled();
    assert.equal(proposed(s), 'S3');
    assert.ok(s.pending?.prepared, `S3 is still the prepared one: ${JSON.stringify(asked)}`);
});

test('step by step: off, or a place picked on the canvas, asks for one step', async () => {
    __test.config.set('build.prepareAhead', false);
    let s = await atFirstStep();
    assert.deepEqual(asked, [['S1']]);
    assert.equal(s.pending?.prepared, undefined);
    __test.config.set('build.prepareAhead', true);
    s = await atFirstStep();
    await api('setCursor', { container: '$root' });
    await api('dismiss');
    asked = [];
    await api('recommend');
    s = await settled();
    assert.deepEqual(asked, [['S1']], 'for that place, on its own');
    assert.equal(s.pending?.prepared, undefined);
});

test('a finished outline: "nothing fits" is asked once step by step, and full auto ends and saves', async () => {
    let s = await atFirstStep();
    for (let i = 0; i < STEPS.length; i++) { await api('accept', { index: 0 }); s = await settled(); }
    assert.equal(proposed(s), 'GAP');
    const n = asked.filter(x => x[0] === 'END').length;
    assert.equal(n, 1, JSON.stringify(asked));
    await api('skip', {});
    s = await settled();
    assert.equal(proposed(s), 'DONE', s.lastError);
    await api('recommend');
    s = await settled();
    assert.equal(asked.filter(x => x[0] === 'END').length, 1, 'not asked again for the same workflow');

    asked = [];
    __test.warningChoice = 'Build automatically';
    await api('autoBuild', { index: 0 });
    s = await settled();
    assert.equal(s.autoRun?.stoppedReason, undefined, JSON.stringify(s.autoRun));
    assert.ok(s.autoRun?.results[0].saved, 'saved');
    assert.equal(asked.filter(x => x[0] === 'END').length, 0, 'the same workflow again: the answer is known');
    const openEnds = (v: SessionView) => v.analysis!.openQuestions.filter(q => q.kind === 'gap' && /audit record/.test(q.question)).length;
    assert.equal(openEnds(s), 1, 'kept as an open question');

    await analyzed();
    await api('autoBuild', { index: 0 });
    s = await settled();
    assert.ok(s.autoRun?.results[0].saved, JSON.stringify(s.autoRun));
    assert.equal(asked.filter(x => x[0] === 'END').length, 1, `a new analysis is asked about again, once: ${JSON.stringify(asked)}`);
    assert.equal(openEnds(s), 1);
});
