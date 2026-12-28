/**
 * Parallel flows (pattern P1 fan-out / fan-in): placement wiring, joins, the checks that guard
 * them (CPX-03 variable race, a Fail activity beside an open branch), LLD dependencies in the outline and
 * what the recommend prompt tells the model.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import {
    type WorkflowDoc, type JsonObject, insertAction, getContainer, successEnds, listContainers, ancestorsOf, writtenVariables,
} from '../src/builder/workflowModel';
import { validateWorkflow } from '../src/builder/validate';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, parseRecommendations, buildRecommendPrompt, placementHint } from '../src/ai/prompts';
import { promptText } from '../src/ai/prompt';

function skeleton(p: 'A' | 'B'): WorkflowDoc {
    const s = lib().skeleton(p)!;
    return { definition: JSON.parse(JSON.stringify(s.definition)) as JsonObject, kind: s.kind };
}
const ra = (wf: WorkflowDoc, cid: string, n: string) => (getContainer(wf.definition, cid)![n] as JsonObject).runAfter;
const WAIT = (n: number) => ({ type: 'Wait', typeProperties: { waitTimeInSeconds: n } });
const WEB = { type: 'WebActivity', typeProperties: { url: 'https://example.org/x', method: 'GET' } };
const FAIL = { type: 'Fail', typeProperties: { message: 'failed', errorCode: '500' } };

test('parallel placement: same runAfter as the sibling, nothing re-wired; the next append joins both branches', () => {
    const wf = skeleton('A');
    insertAction(wf, '$root', 'Fetch', WEB);
    insertAction(wf, '$root', 'Post_Invoice', WEB);
    const p = insertAction(wf, '$root', 'Archive_Invoice', WAIT(1), undefined, { mode: 'parallel', with: ['Post_Invoice'] });
    assert.deepEqual(p.runAfter, { Fetch: ['SUCCEEDED'] });
    assert.deepEqual(ra(wf, '$root', 'Post_Invoice'), { Fetch: ['SUCCEEDED'] }, 'the sibling keeps its place');
    assert.match(p.notes.join(' '), /parallel/);
    const top = getContainer(wf.definition, '$root')!;
    assert.deepEqual(successEnds(top).sort(), ['Archive_Invoice', 'Post_Invoice']);
    assert.deepEqual(listContainers(wf.definition).find(c => c.id === '$root')!.openEnds!.sort(), ['Archive_Invoice', 'Post_Invoice']);
    const j = insertAction(wf, '$root', 'Record_Completion', WAIT(2));
    assert.deepEqual(j.runAfter, { Post_Invoice: ['SUCCEEDED'], Archive_Invoice: ['SUCCEEDED'] }, 'fan-in');
    assert.deepEqual(successEnds(top), ['Record_Completion']);
    assert.equal(listContainers(wf.definition).find(c => c.id === '$root')!.openEnds, undefined);
    assert.ok(ancestorsOf(top, 'Record_Completion').has('Fetch'));
    // A failure handler hangs on FAILED only: it is never a branch end.
    insertAction(wf, '$root', 'On_Failure', FAIL, { Record_Completion: ['FAILED'] });
    assert.deepEqual(successEnds(top), ['Record_Completion']);
});

test('first placement: the new activity leads the container and the old start activities run after it', () => {
    const wf = skeleton('A');
    insertAction(wf, '$root', 'Fetch', WEB);
    const f = insertAction(wf, '$root', 'Log_Start', WAIT(0), undefined, { mode: 'first', with: [] });
    assert.deepEqual(f.runAfter, {});
    assert.deepEqual(ra(wf, '$root', 'Fetch'), { Log_Start: ['SUCCEEDED'] });
});

test('join placement re-points a trailing Fail; "after" still inserts in sequence', () => {
    const wf = skeleton('B');
    insertAction(wf, '$root', 'Get_Order', WEB);
    insertAction(wf, '$root', 'Fail_Done', FAIL);
    insertAction(wf, '$root', 'Get_Stock', WEB, undefined, { mode: 'parallel', with: ['Get_Order'] });
    const j = insertAction(wf, '$root', 'Merge', WAIT(1), undefined, { mode: 'join', with: ['Get_Order', 'Get_Stock'] });
    assert.deepEqual(j.runAfter, { Get_Order: ['SUCCEEDED'], Get_Stock: ['SUCCEEDED'] });
    assert.deepEqual(ra(wf, '$root', 'Fail_Done'), { Merge: ['SUCCEEDED'] }, 'the Fail activity stays last');
    const a = insertAction(wf, '$root', 'Log_Order', WAIT(2), undefined, { mode: 'after', with: ['Get_Order'] });
    assert.deepEqual(a.runAfter, { Get_Order: ['SUCCEEDED'] });
    assert.deepEqual(ra(wf, '$root', 'Merge'), { Log_Order: ['SUCCEEDED'], Get_Stock: ['SUCCEEDED'] }, 'Merge now waits for the inserted step');
    // An unknown anchor falls back to a plain append.
    const f = insertAction(wf, '$root', 'Final', WAIT(3), undefined, { mode: 'parallel', with: ['Nope'] });
    assert.deepEqual(f.runAfter, { Merge: ['SUCCEEDED'] });
});

test('checks: variables set in two parallel branches (CPX-03) and a Fail activity that can end the run early', () => {
    const wf = skeleton('B');
    const setVar = (v: string) => ({ type: 'SetVariable', typeProperties: { variableName: v, value: 'x' } });
    insertAction(wf, '$root', 'Set_A', setVar('Status'));
    insertAction(wf, '$root', 'Loop_B', { type: 'ForEach', typeProperties: { items: { value: '@createArray(1)', type: 'Expression' } }, actions: { Inner_Set: setVar('Status') } }, undefined, { mode: 'parallel', with: ['Set_A'] });
    let issues = validateWorkflow(wf, lib().registry);
    assert.ok(issues.some(i => i.rule === 'CPX-03' && i.severity === 'error' && /'Status'/.test(i.message)), JSON.stringify(issues.filter(i => i.rule === 'CPX-03')));
    assert.deepEqual(writtenVariables(getContainer(wf.definition, '$root')!.Loop_B), ['Status']);
    // In sequence the same variable is fine.
    const seq = skeleton('B');
    insertAction(seq, '$root', 'Set_A', setVar('Status'));
    insertAction(seq, '$root', 'Set_B', setVar('Status'));
    assert.ok(!validateWorkflow(seq, lib().registry).some(i => i.rule === 'CPX-03'));
    // A Fail activity beside an open branch can end the run before it finishes.
    const early = skeleton('B');
    insertAction(early, '$root', 'Fail_Done', FAIL);
    insertAction(early, '$root', 'Slow_Call', WEB, undefined, { mode: 'parallel', with: ['Fail_Done'] });
    issues = validateWorkflow(early, lib().registry);
    assert.ok(issues.some(i => i.rule === 'pattern.P1' && i.target === 'Fail_Done'), JSON.stringify(issues.map(i => i.message)));
});

const LLD = `# LLD — Invoice
## 4 Data flow
1. Run every night at 02:00 UTC.
2. Fetch the invoice.
3. In parallel: post it to the partner API and archive it to the lake.
4. When both are done, record the completion.`;

function analysis() {
    return {
        summary: 'Invoices to the partner, archived in parallel.', profile: 'A',
        workflows: [{
            name: 'PL_Invoice',
            trigger: { title: 'Nightly schedule', candidates: ['trigger.schedule'] },
            steps: [
                { id: 'S1', title: 'Fetch the invoice', candidates: ['action.webActivity'] },
                { id: 'S2', title: 'Post to the partner', candidates: ['action.webActivity'], dependsOn: ['S1'] },
                { id: 'S3', title: 'Archive to the lake', candidates: ['action.copy'], dependsOn: ['S1', 'S9', 'S3'] },
                { id: 'S4', title: 'Record the completion', candidates: ['action.storedProcedure'], dependsOn: ['S2', 'S3'] },
            ],
        }],
        openQuestions: [],
    };
}

function accept(s: BuilderSession, raw: Record<string, unknown>) {
    const items = parseRecommendations({ recommendations: [raw] }).items;
    s.setPending({ requestId: 'r', recommendations: s.normalizeRecommendations(lib(), items, 'r'), done: false, source: 'builder', at: 0 });
    return s.accept(0);
}

test('the outline keeps only real dependencies; the next step gets a parallel / join placement hint', () => {
    const a = parseAnalysis(analysis(), lib(), 'm');
    const steps = a.workflows[0].steps;
    assert.equal(steps[0].dependsOn, undefined);
    assert.deepEqual(steps[2].dependsOn, ['S1'], 'unknown, later and self references are dropped');
    assert.deepEqual(steps[3].dependsOn, ['S2', 'S3']);

    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(a);
    s.startBuilding(lib(), 0);
    const sched = lib().codeViewObject('trigger.schedule')!;
    accept(s, { kind: 'trigger', name: sched.name, catalogId: 'trigger.schedule', stepRef: 'TRIGGER', definition: sched.value });
    accept(s, { kind: 'action', name: 'Fetch_Invoice', stepRef: 'S1', definition: WEB });
    accept(s, { kind: 'action', name: 'Post_Invoice', stepRef: 'S2', definition: { ...WEB, typeProperties: { url: 'https://example.org/post', method: 'POST' } } });

    // S3: parallel with the activity built for S2 (same dependsOn).
    const hint = placementHint(s.outline, 'S3', s.stepActions());
    assert.deepEqual(hint?.placement, { mode: 'parallel', with: ['Post_Invoice'] });
    assert.ok(s.candidateIds(lib()).includes('pattern.P1'), 'the fan-out shape is offered');
    const d = s.data;
    const prompt = buildRecommendPrompt({
        lib: lib(), docs: s.promptDocs(), profile: 'A', workflowName: d.settings.workflowName, workflowJson: JSON.stringify(d.workflow),
        hasTrigger: true, containers: s.containers(), cursor: d.cursor, outline: s.outline, openQuestions: [], decisions: d.decisions,
        candidateIds: s.candidateIds(lib()), budgetChars: 300_000, stepActions: s.stepActions(),
    });
    const text = promptText(prompt);
    assert.match(prompt.stable, /"mode":"parallel","with":\["<sibling>"\]/);
    assert.match(prompt.stable, /CPX-03/);
    assert.match(prompt.dynamic, /Placement: the LLD runs S3 in parallel with S2 .*placement parallel with "Post_Invoice"/);
    assert.match(prompt.dynamic, /S2: Post to the partner .*\{after S1\} → Post_Invoice/);
    assert.ok(text.includes('"placement"'));

    const step = accept(s, { kind: 'action', name: 'Archive_Invoice', stepRef: 'S3', placement: { mode: 'parallel', with: 'Post_Invoice' }, definition: WAIT(1) });
    assert.equal(step.name, 'Archive_Invoice');
    const top = getContainer(s.data.workflow.definition, '$root')!;
    assert.deepEqual((top.Archive_Invoice as JsonObject).runAfter, { Fetch_Invoice: ['SUCCEEDED'] });
    assert.deepEqual(s.containers().find(c => c.id === '$root')!.openEnds!.sort(), ['Archive_Invoice', 'Post_Invoice']);

    // S4: join both branches.
    assert.deepEqual(placementHint(s.outline, 'S4', s.stepActions())?.placement, { mode: 'join', with: ['Post_Invoice', 'Archive_Invoice'] });
    const recs = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Complete', stepRef: 'S4', definition: WAIT(2) }] }).items, 'r4');
    assert.deepEqual(recs[0].previewWiring, { Complete: { Post_Invoice: ['SUCCEEDED'], Archive_Invoice: ['SUCCEEDED'] } }, 'a plain append previews the fan-in');
});

test('recommendation checks: bad anchors are reported and a variable race is flagged', () => {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(analysis(), lib(), 'm'));
    s.startBuilding(lib(), 0);
    const setVar = (v: string, value: string) => ({ type: 'SetVariable', typeProperties: { variableName: v, value } });
    accept(s, { kind: 'action', name: 'Set_Status', definition: setVar('Status', 'a') });
    const raw = parseRecommendations({ recommendations: [
        { kind: 'action', name: 'Set_Again', placement: { mode: 'parallel', with: ['Set_Status'] }, definition: setVar('Status', 'b') },
        { kind: 'action', name: 'X', placement: { mode: 'join', with: ['Ghost_1', 'Ghost_2'] }, definition: WAIT(1) },
        { kind: 'action', name: 'Y', placement: { mode: 'append' }, definition: WAIT(1) },
    ] }).items;
    assert.equal(raw[2].placement, undefined, 'append is the default');
    const recs = s.normalizeRecommendations(lib(), raw, 'r');
    assert.ok(recs[0].warnings.some(w => /CPX-03/.test(w)), recs[0].warnings.join(' | '));
    assert.equal(recs[1].placement, undefined);
    assert.ok(recs[1].warnings.some(w => /not in \$root/.test(w)) && recs[1].warnings.some(w => /appended in sequence/.test(w)), recs[1].warnings.join(' | '));
});

test('recommendation checks: a step is placed after the sibling it reads; a read no placement can fix is flagged (REF-ORDER)', () => {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(analysis(), lib(), 'm'));
    s.startBuilding(lib(), 0);
    const read = (from: string) => ({ type: 'SetVariable', typeProperties: { variableName: 'Out', value: `@string(activity('${from}').output)` } });
    accept(s, { kind: 'action', name: 'Get_Order', definition: WAIT(1) });
    accept(s, { kind: 'action', name: 'Map_Order', definition: read('Get_Order') });
    const raw = parseRecommendations({ recommendations: [
        { kind: 'action', name: 'Send_Order', placement: { mode: 'parallel', with: ['Map_Order'] }, definition: read('Map_Order') },
        { kind: 'action', name: 'Log_Order', definition: read('Map_Order') },
    ] }).items;
    const recs = s.normalizeRecommendations(lib(), raw, 'r');
    assert.deepEqual(recs[0].placement, { mode: 'after', with: ['Map_Order'] }, 'beside the action it reads → after it');
    assert.deepEqual(recs[0].previewWiring?.Send_Order, { Map_Order: ['SUCCEEDED'] });
    assert.ok(recs[0].assumptions.some(x => /Placed after "Map_Order" by the tool/.test(x)));
    assert.ok(!recs[0].warnings.some(w => /REF-ORDER/.test(w)), recs[0].warnings.join(' | '));
    assert.ok(!recs[1].warnings.some(w => /REF-ORDER/.test(w)), 'appended after Map_Order: nothing to report');
    assert.equal(recs[1].placement, undefined, 'already right: left alone');
    // An activity inside a loop that reads what runs after the loop: no place in the loop fits.
    accept(s, { kind: 'action', name: 'Each_Line', definition: { type: 'ForEach', typeProperties: { items: { value: "@activity('Get_Order').output", type: 'Expression' }, isSequential: true }, actions: {} } });
    accept(s, { kind: 'action', name: 'Close_Order', container: '$root', definition: WAIT(1) });
    const [inLoop] = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Send_Line', container: 'Each_Line', definition: read('Close_Order') }] }).items, 'r2');
    assert.equal(inLoop.container, 'Each_Line');
    assert.ok(inLoop.warnings.some(w => /Reads "Close_Order".*\(REF-ORDER\)/.test(w)), inLoop.warnings.join(' | '));
});
