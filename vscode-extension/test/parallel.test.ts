/**
 * Parallel flows (pattern P1 fan-out / fan-in): placement wiring, joins, the checks that guard
 * them (CPX-03 variable race, Response before a branch ends), LLD dependencies in the outline and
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
    return { definition: s.definition as JsonObject, kind: s.kind };
}
const ra = (wf: WorkflowDoc, cid: string, n: string) => (getContainer(wf.definition, cid)![n] as JsonObject).runAfter;

test('parallel placement: same runAfter as the sibling, nothing re-wired; the next append joins both branches', () => {
    const wf = skeleton('A');
    insertAction(wf, 'Try', 'Parse', { type: 'ParseJson', inputs: {} });
    insertAction(wf, 'Try', 'Post_Invoice', { type: 'Http', inputs: {} });
    const p = insertAction(wf, 'Try', 'Archive_Invoice', { type: 'Compose', inputs: 1 }, undefined, { mode: 'parallel', with: ['Post_Invoice'] });
    assert.deepEqual(p.runAfter, { Parse: ['SUCCEEDED'] });
    assert.deepEqual(ra(wf, 'Try', 'Post_Invoice'), { Parse: ['SUCCEEDED'] }, 'the sibling keeps its place');
    assert.match(p.notes.join(' '), /parallel/);
    const tryActs = getContainer(wf.definition, 'Try')!;
    assert.deepEqual(successEnds(tryActs).sort(), ['Archive_Invoice', 'Post_Invoice']);
    assert.deepEqual(listContainers(wf.definition).find(c => c.id === 'Try')!.openEnds!.sort(), ['Archive_Invoice', 'Post_Invoice']);
    const j = insertAction(wf, 'Try', 'Complete_Message', { type: 'Compose', inputs: 2 });
    assert.deepEqual(j.runAfter, { Post_Invoice: ['SUCCEEDED'], Archive_Invoice: ['SUCCEEDED'] }, 'fan-in');
    assert.deepEqual(successEnds(tryActs), ['Complete_Message']);
    assert.equal(listContainers(wf.definition).find(c => c.id === 'Try')!.openEnds, undefined);
    assert.ok(ancestorsOf(tryActs, 'Complete_Message').has('Parse'));
    // The root keeps its Try → Catch (FAILED) shape: Catch is never a branch end.
    assert.deepEqual(successEnds(wf.definition.actions as JsonObject), ['Try']);
});

test('first placement: the new action leads the container and the old start actions run after it', () => {
    const wf = skeleton('A');
    insertAction(wf, 'Try', 'Parse', { type: 'ParseJson', inputs: {} });
    const f = insertAction(wf, 'Try', 'Log_Start', { type: 'Compose', inputs: 0 }, undefined, { mode: 'first', with: [] });
    assert.deepEqual(f.runAfter, {});
    assert.deepEqual(ra(wf, 'Try', 'Parse'), { Log_Start: ['SUCCEEDED'] });
});

test('join placement re-points a trailing Response; "after" still inserts in sequence', () => {
    const wf = skeleton('B');
    insertAction(wf, 'Scope-Try', 'Get_Order', { type: 'Http', inputs: {} });
    insertAction(wf, 'Scope-Try', 'Get_Stock', { type: 'Http', inputs: {} }, undefined, { mode: 'parallel', with: ['Get_Order'] });
    const j = insertAction(wf, 'Scope-Try', 'Merge', { type: 'Compose', inputs: 1 }, undefined, { mode: 'join', with: ['Get_Order', 'Get_Stock'] });
    assert.deepEqual(j.runAfter, { Get_Order: ['SUCCEEDED'], Get_Stock: ['SUCCEEDED'] });
    assert.deepEqual(ra(wf, 'Scope-Try', 'Response_-_Done'), { Merge: ['SUCCEEDED'] }, 'the Response stays last');
    const a = insertAction(wf, 'Scope-Try', 'Log_Order', { type: 'Compose', inputs: 2 }, undefined, { mode: 'after', with: ['Get_Order'] });
    assert.deepEqual(a.runAfter, { Get_Order: ['SUCCEEDED'] });
    assert.deepEqual(ra(wf, 'Scope-Try', 'Merge'), { Log_Order: ['SUCCEEDED'], Get_Stock: ['SUCCEEDED'] }, 'Merge now waits for the inserted step');
    // An unknown anchor falls back to a plain append.
    const f = insertAction(wf, 'Scope-Try', 'Final', { type: 'Compose', inputs: 3 }, undefined, { mode: 'parallel', with: ['Nope'] });
    assert.deepEqual(f.runAfter, { Merge: ['SUCCEEDED'] });
});

test('checks: variables set in two parallel branches (CPX-03) and a Response that can end the run early', () => {
    const wf = skeleton('B');
    const setVar = (v: string) => ({ type: 'SetVariable', inputs: { name: v, value: 1 } });
    insertAction(wf, 'Scope-Try', 'Set_A', setVar('Status'));
    insertAction(wf, 'Scope-Try', 'Set_B', { type: 'Scope', actions: { Inner_Set: setVar('Status') } }, undefined, { mode: 'parallel', with: ['Set_A'] });
    let issues = validateWorkflow(wf, lib().registry);
    assert.ok(issues.some(i => i.rule === 'CPX-03' && i.severity === 'error' && /'Status'/.test(i.message)), JSON.stringify(issues.filter(i => i.rule === 'CPX-03')));
    assert.deepEqual(writtenVariables(getContainer(wf.definition, 'Scope-Try')!.Set_B), ['Status']);
    // In sequence the same variable is fine.
    const seq = skeleton('B');
    insertAction(seq, 'Scope-Try', 'Set_A', setVar('Status'));
    insertAction(seq, 'Scope-Try', 'Set_B', setVar('Status'));
    assert.ok(!validateWorkflow(seq, lib().registry).some(i => i.rule === 'CPX-03'));
    // A Response beside an open branch can end the run before it finishes.
    const early = skeleton('B');
    insertAction(early, 'Scope-Try', 'Slow_Call', { type: 'Http', inputs: {} }, undefined, { mode: 'parallel', with: ['Response_-_Done'] });
    issues = validateWorkflow(early, lib().registry);
    assert.ok(issues.some(i => i.rule === 'pattern.P1' && i.target === 'Response_-_Done'), JSON.stringify(issues.map(i => i.message)));
});

const LLD = `# LLD — Invoice
## 4 Data flow
1. Receive the invoice from the queue.
2. Parse it.
3. In parallel: post it to the partner API and archive it to blob storage.
4. When both are done, complete the message.`;

function analysis() {
    return {
        summary: 'Invoices to the partner, archived in parallel.', profile: 'A',
        workflows: [{
            name: 'wf-Invoice',
            trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'] },
            steps: [
                { id: 'S1', title: 'Parse the invoice', container: 'Try', candidates: ['action.parseJson'] },
                { id: 'S2', title: 'Post to the partner', container: 'Try', candidates: ['action.http'], dependsOn: ['S1'] },
                { id: 'S3', title: 'Archive to blob', container: 'Try', candidates: ['action.compose'], dependsOn: ['S1', 'S9', 'S3'] },
                { id: 'S4', title: 'Complete the message', container: 'Try', candidates: ['op.serviceBus.completeQueueMessageV2'], dependsOn: ['S2', 'S3'] },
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

    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(a);
    s.startBuilding(lib(), 0);
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    accept(s, { kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', definition: peek.value });
    accept(s, { kind: 'action', name: 'Parse_Invoice', stepRef: 'S1', definition: { type: 'ParseJson', inputs: {} } });
    accept(s, { kind: 'action', name: 'Post_Invoice', stepRef: 'S2', definition: { type: 'Http', inputs: {} } });

    // S3: parallel with the action built for S2 (same dependsOn).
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
    assert.match(prompt.stable, /pattern\.sbDisposition/);
    assert.match(prompt.dynamic, /Placement: the LLD runs S3 in parallel with S2 .*placement parallel with "Post_Invoice"/);
    assert.match(prompt.dynamic, /S2: Post to the partner .*\{after S1\} → Post_Invoice/);
    assert.ok(text.includes('"placement"'));

    const step = accept(s, { kind: 'action', name: 'Archive_Invoice', stepRef: 'S3', placement: { mode: 'parallel', with: 'Post_Invoice' }, definition: { type: 'Compose', inputs: 1 } });
    assert.equal(step.name, 'Archive_Invoice');
    const tryActs = getContainer(s.data.workflow.definition, 'Try')!;
    assert.deepEqual((tryActs.Archive_Invoice as JsonObject).runAfter, { Parse_Invoice: ['SUCCEEDED'] });
    assert.deepEqual(s.containers().find(c => c.id === 'Try')!.openEnds!.sort(), ['Archive_Invoice', 'Post_Invoice']);

    // S4: join both branches.
    assert.deepEqual(placementHint(s.outline, 'S4', s.stepActions())?.placement, { mode: 'join', with: ['Post_Invoice', 'Archive_Invoice'] });
    const recs = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [{ kind: 'action', name: 'Complete', stepRef: 'S4', definition: { type: 'Compose', inputs: 2 } }] }).items, 'r4');
    assert.deepEqual(recs[0].previewWiring, { Complete: { Post_Invoice: ['SUCCEEDED'], Archive_Invoice: ['SUCCEEDED'] } }, 'a plain append previews the fan-in');
});

test('recommendation checks: bad anchors are reported, a parallel Response and a variable race are flagged', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(analysis(), lib(), 'm'));
    s.startBuilding(lib(), 0);
    accept(s, { kind: 'action', name: 'Set_Status', definition: { type: 'SetVariable', inputs: { name: 'Status', value: 'a' } } });
    const raw = parseRecommendations({ recommendations: [
        { kind: 'action', name: 'Set_Again', placement: { mode: 'parallel', with: ['Set_Status'] }, definition: { type: 'SetVariable', inputs: { name: 'Status', value: 'b' } } },
        { kind: 'action', name: 'X', placement: { mode: 'join', with: ['Ghost_1', 'Ghost_2'] }, definition: { type: 'Compose', inputs: 1 } },
        { kind: 'action', name: 'Y', placement: { mode: 'append' }, definition: { type: 'Compose', inputs: 1 } },
    ] }).items;
    assert.equal(raw[2].placement, undefined, 'append is the default');
    const recs = s.normalizeRecommendations(lib(), raw, 'r');
    assert.ok(recs[0].warnings.some(w => /CPX-03/.test(w)), recs[0].warnings.join(' | '));
    assert.equal(recs[1].placement, undefined);
    assert.ok(recs[1].warnings.some(w => /not in Try/.test(w)) && recs[1].warnings.some(w => /appended in sequence/.test(w)));
});

test('recommendation checks: a step is placed after the sibling it reads; a read no placement can fix is flagged (REF-ORDER)', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(analysis(), lib(), 'm'));
    s.startBuilding(lib(), 0);
    accept(s, { kind: 'action', name: 'Get_Order', definition: { type: 'Compose', inputs: 1 } });
    accept(s, { kind: 'action', name: 'Map_Order', definition: { type: 'Compose', inputs: "@outputs('Get_Order')" } });
    const raw = parseRecommendations({ recommendations: [
        { kind: 'action', name: 'Send_Order', placement: { mode: 'parallel', with: ['Map_Order'] }, definition: { type: 'Compose', inputs: "@outputs('Map_Order')" } },
        { kind: 'action', name: 'Log_Order', definition: { type: 'Compose', inputs: "@outputs('Map_Order')" } },
        { kind: 'action', name: 'Early', container: 'Try', definition: { type: 'Compose', inputs: "@result('Catch')" } },
    ] }).items;
    const recs = s.normalizeRecommendations(lib(), raw, 'r');
    assert.deepEqual(recs[0].placement, { mode: 'after', with: ['Map_Order'] }, 'beside the action it reads → after it');
    assert.deepEqual(recs[0].previewWiring?.Send_Order, { Map_Order: ['SUCCEEDED'] });
    assert.ok(recs[0].assumptions.some(x => /Placed after "Map_Order" by the tool/.test(x)));
    assert.ok(!recs[0].warnings.some(w => /REF-ORDER/.test(w)), recs[0].warnings.join(' | '));
    assert.ok(!recs[1].warnings.some(w => /REF-ORDER/.test(w)), 'appended after Map_Order: nothing to report');
    assert.equal(recs[1].placement, undefined, 'already right: left alone');
    assert.ok(recs[2].warnings.some(w => /Reads "Catch".*\(REF-ORDER\)/.test(w)), 'Catch runs after Try: no place in Try fits');
});
