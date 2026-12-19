/**
 * Once every outline item is decided the builder stops: no runaway error-handling scopes nested one
 * inside the other, no repeated actions, no stacked name suffixes, no invented outline step ids.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, parseRecommendations } from '../src/ai/prompts';
import {
    type JsonObject, type WorkflowDoc, uniqueName, catchScopes, isInsideCatch, errorHandlingComplete, duplicateOf, insertAction,
} from '../src/builder/workflowModel';

const LLD = `# LLD — Order status
## 4 Data flow
4.1 An HTTP request asks for the order status.
4.2 GET it from the partner API (Order-ApiBaseUrl) and respond.`;

const GET = { type: 'Http', inputs: { method: 'GET', uri: "@{appsetting('Order-ApiBaseUrl')}/orders", retryPolicy: { type: 'fixed', count: 3, interval: 'PT10S' } } };

function skeleton(p: 'A' | 'B'): WorkflowDoc {
    const s = lib().skeleton(p)!;
    return { definition: JSON.parse(JSON.stringify(s.definition)) as JsonObject, kind: s.kind };
}

/** Profile B (HTTP): its skeleton's Scope-Catch already holds Response_-_Error. One outline step. */
function httpSession(): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Order status.',
        profile: 'B',
        workflows: [{
            name: 'wf-status', profile: 'B', skeleton: 'standard.skeleton.profileB.http',
            trigger: { title: 'HTTP request', lldRef: '4.1', candidates: ['trigger.request'] },
            steps: [{ id: 'S1', title: 'GET status', lldRef: '4.2', container: 'Scope-Try', candidates: ['action.http'] }],
        }],
        openQuestions: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    return s;
}

/** Profile A (Service Bus): its skeleton's Catch is empty. Two outline steps. */
function queueSession(): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Orders.',
        profile: 'A',
        workflows: [{
            name: 'wf-orders', profile: 'A',
            trigger: { title: 'Peek-lock queue', lldRef: '4.1', candidates: ['trigger.serviceBus.queue.peekLock'] },
            steps: [
                { id: '2', title: 'GET order', lldRef: '4.2', container: 'Try', candidates: ['action.http'] },
                { id: '3', title: 'GET order again for audit', lldRef: '4.2', container: 'Try', candidates: ['action.http'] },
            ],
        }],
        openQuestions: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    return s;
}

function offer(s: BuilderSession, items: unknown[]) {
    const dropped: string[] = [];
    const recs = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: items }).items, 'r', { dropped });
    return { recs, dropped };
}

function take(s: BuilderSession, item: Record<string, unknown>) {
    const { recs, dropped } = offer(s, [item]);
    assert.equal(recs.length, 1, `not left out: ${dropped.join('; ')}`);
    s.setPending({ requestId: 'r', recommendations: recs, done: false, source: 'builder', at: 0 });
    return s.accept(0);
}

function takeTrigger(s: BuilderSession, id: string) {
    const t = lib().codeViewObject(id)!;
    return take(s, { kind: 'trigger', name: t.name, catalogId: id, stepRef: 'TRIGGER', definition: t.value });
}

/** The HTTP workflow with its trigger and its one outline step built: every outline item decided. */
function finishedHttp(): BuilderSession {
    const s = httpSession();
    takeTrigger(s, 'trigger.request');
    take(s, { kind: 'action', name: 'Get_Order_Status', container: 'Scope-Try', catalogId: 'action.http', stepRef: 'S1', definition: GET });
    return s;
}

// ── Names ───────────────────────────────────────────────────────────────────

test('uniqueName counts on an existing suffix instead of stacking another one', () => {
    const wf = skeleton('B');
    insertAction(wf, '$root', 'Scope-Catch_2', { type: 'Scope', actions: {} });
    const def = wf.definition;
    assert.equal(uniqueName(def, 'Scope-Catch'), 'Scope-Catch_3', 'Scope-Catch and Scope-Catch_2 are taken');
    assert.equal(uniqueName(def, 'Scope-Catch_2'), 'Scope-Catch_3', 'not Scope-Catch_2_2');
    assert.equal(uniqueName(def, 'Scope-Catch_2_3'), 'Scope-Catch_2_3', 'a free name is kept as it is');
    insertAction(wf, '$root', 'Scope-Catch_2_3', { type: 'Scope', actions: {} });
    assert.equal(uniqueName(def, 'Scope-Catch_2_3'), 'Scope-Catch_4', 'a suffix chain collapses to one counter');
    assert.equal(uniqueName(def, 'Response_-_Error'), 'Response_-_Error_2');
    insertAction(wf, '$root', 'Load_2024', { type: 'Compose', inputs: 1 });
    assert.equal(uniqueName(def, 'Load_2024'), 'Load_2024_2', 'a 4-digit number is part of the name, not a counter');
});

// ── Error handling ─────────────────────────────────────────────────────────

test('catch scopes are found by their FAILED / TIMEDOUT runAfter, and "complete" means none is empty', () => {
    const a = skeleton('A');
    assert.deepEqual(catchScopes(a.definition), ['Catch']);
    assert.equal(errorHandlingComplete(a.definition), false, 'the profile A Catch starts empty');
    insertAction(a, 'Catch', 'Terminate_Failed', { type: 'Terminate', inputs: { runStatus: 'Failed' } });
    assert.equal(errorHandlingComplete(a.definition), true);

    const b = skeleton('B');
    assert.deepEqual(catchScopes(b.definition), ['Scope-Catch']);
    assert.equal(errorHandlingComplete(b.definition), true, 'the profile B Scope-Catch holds Response_-_Error');

    // A scope under another name that handles a failure counts too.
    const wf: WorkflowDoc = { kind: 'Stateful', definition: { triggers: {}, actions: {
        Main: { type: 'Scope', actions: {}, runAfter: {} },
        On_Error: { type: 'Scope', actions: {}, runAfter: { Main: ['TIMEDOUT'] } },
    } } };
    assert.deepEqual(catchScopes(wf.definition), ['On_Error']);
    assert.equal(errorHandlingComplete(wf.definition), false);
    assert.equal(errorHandlingComplete({ triggers: {}, actions: { Main: { type: 'Scope', actions: { X: { type: 'Compose', inputs: 1 } } } } }), false, 'no catch scope at all is not complete');
});

test('isInsideCatch follows nested containers up to the catch scope', () => {
    const wf = skeleton('B');
    insertAction(wf, 'Scope-Catch', 'Inner', { type: 'Scope', actions: {} });
    insertAction(wf, 'Inner', 'Check', { type: 'If', expression: { and: [] }, actions: {}, else: { actions: {} } });
    assert.equal(isInsideCatch(wf.definition, 'Scope-Catch'), true);
    assert.equal(isInsideCatch(wf.definition, 'Inner'), true);
    assert.equal(isInsideCatch(wf.definition, 'Check#else'), true);
    assert.equal(isInsideCatch(wf.definition, 'Scope-Try'), false);
    assert.equal(isInsideCatch(wf.definition, '$root'), false);
});

// ── Duplicates ────────────────────────────────────────────────────────────

test('duplicateOf finds the same configuration whatever its runAfter, key order or description', () => {
    const wf = skeleton('B');
    insertAction(wf, 'Scope-Try', 'Get_Order_Status', GET);
    const same = { inputs: { retryPolicy: { interval: 'PT10S', count: 3, type: 'fixed' }, uri: GET.inputs.uri, method: 'GET' }, type: 'Http', runAfter: { Other: ['SUCCEEDED'] }, description: 'again' };
    assert.equal(duplicateOf(wf.definition, same), 'Get_Order_Status');
    assert.equal(duplicateOf(wf.definition, same, 'Get_Order_Status'), undefined, 'the action being updated is not its own duplicate');
    assert.equal(duplicateOf(wf.definition, { ...GET, inputs: { ...GET.inputs, method: 'POST' } }), undefined);
    assert.equal(duplicateOf(wf.definition, { type: 'Scope', actions: {} }), undefined, 'containers have no configuration to compare');
});

// ── Session: when the workflow is finished ─────────────────────────────────

test('outlineFinished: only when the trigger and every outline item are decided and error handling is in place', () => {
    const s = httpSession();
    assert.equal(s.outlineFinished(), undefined, 'trigger still open');
    takeTrigger(s, 'trigger.request');
    assert.equal(s.outlineFinished(), undefined, 'S1 still open');
    take(s, { kind: 'action', name: 'Get_Order_Status', container: 'Scope-Try', catalogId: 'action.http', stepRef: 'S1', definition: GET });
    assert.match(s.outlineFinished() ?? '', /Every outline item is decided.*Scope-Catch/);

    // Profile A: the outline is decided but the Catch is still empty — the AI is still asked for it.
    const q = queueSession();
    takeTrigger(q, 'trigger.serviceBus.queue.peekLock');
    for (const ref of ['2', '3']) {
        q.setPending({ requestId: 'r', recommendations: offer(q, [{ kind: 'action', name: `Step_${ref}`, stepRef: ref, definition: { type: 'Compose', inputs: ref } }]).recs, done: false, source: 'builder', at: 0 });
        q.skip('not needed');
    }
    assert.equal(q.outlineFinished(), undefined, 'empty Catch');
    take(q, { kind: 'action', name: 'Terminate_Failed', container: 'Catch', definition: { type: 'Terminate', inputs: { runStatus: 'Failed' } } });
    assert.ok(q.outlineFinished());
});

// ── Session: invented step ids ─────────────────────────────────────────────

test('a step id the outline does not have is ignored with a warning', () => {
    const s = httpSession();
    takeTrigger(s, 'trigger.request');
    const { recs } = offer(s, [{ kind: 'action', name: 'Get_Order_Status', container: 'Scope-Try', catalogId: 'action.http', stepRef: 'S3', definition: GET }]);
    assert.equal(recs[0].stepRef, undefined);
    assert.ok(recs[0].warnings.some(w => /"S3" is not in the outline \(S1\).*OUTLINE-REF/.test(w)), recs[0].warnings.join('\n'));
    // Still the next pending item: accepting it decides S1.
    s.setPending({ requestId: 'r', recommendations: recs, done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.outline!.steps[0].status, 'done');
});

// ── Session: extra steps after the outline is decided ──────────────────────

test('another scope inside the error handling is left out once every outline item is decided', () => {
    const s = finishedHttp();
    const { recs, dropped } = offer(s, [{ kind: 'action', name: 'Scope-Catch_2', container: 'Scope-Catch', catalogId: 'action.scope', stepRef: 'S3', title: 'Error Handling Scope', definition: { type: 'Scope', actions: {} } }]);
    assert.equal(recs.length, 0);
    assert.match(dropped[0], /no open outline step asks for it and it would nest another Scope inside the error handling \(Scope-Catch\) \(OUTLINE-EXTRA\)/);
    assert.ok(!('Scope-Catch_2' in (s.data.workflow.definition.actions as JsonObject)));
});

test('a repeat of an existing action is left out once every outline item is decided', () => {
    const s = finishedHttp();
    const { recs, dropped } = offer(s, [{ kind: 'action', name: 'Get_Order_Status_Again', container: 'Scope-Try', catalogId: 'action.http', definition: GET }]);
    assert.equal(recs.length, 0);
    assert.match(dropped[0], /it repeats "Get_Order_Status" \(OUTLINE-EXTRA\)/);
});

test('re-proposing an outline step that is already done counts as an extra step', () => {
    const s = finishedHttp();
    const { recs, dropped } = offer(s, [{ kind: 'action', name: 'Get_Order_Status', container: 'Scope-Try', catalogId: 'action.http', stepRef: 'S1', definition: GET }]);
    assert.equal(recs.length, 0);
    assert.match(dropped[0], /OUTLINE-EXTRA/);
});

test('an extra container elsewhere is kept with a warning, and accepting it does not move the cursor inside', () => {
    const s = finishedHttp();
    assert.equal(s.data.cursor, 'Scope-Try');
    const { recs } = offer(s, [{ kind: 'action', name: 'Scope-Catch', container: '$root', definition: { type: 'Scope', actions: {} } }]);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].name, 'Scope-Catch_2');
    assert.ok(recs[0].warnings.some(w => /implements no open outline step.*OUTLINE-EXTRA/.test(w)), recs[0].warnings.join('\n'));
    s.setPending({ requestId: 'r', recommendations: recs, done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.data.cursor, 'Scope-Try', 'an extra container never becomes the place for the next step');
});

test('a container an outline step asks for still moves the cursor inside it', () => {
    const s = httpSession();
    takeTrigger(s, 'trigger.request');
    take(s, { kind: 'action', name: 'For_each_Order', container: 'Scope-Try', stepRef: 'S1', definition: { type: 'Foreach', foreach: "@coalesce(body('x'), json('[]'))", actions: {} } });
    assert.equal(s.data.cursor, 'For_each_Order');
});

test('a duplicate while outline items are open is kept but flagged (DUPLICATE)', () => {
    const q = queueSession();
    takeTrigger(q, 'trigger.serviceBus.queue.peekLock');
    take(q, { kind: 'action', name: 'Get_Order', container: 'Try', catalogId: 'action.http', stepRef: '2', definition: GET });
    const { recs } = offer(q, [{ kind: 'action', name: 'Get_Order_Audit', container: 'Try', catalogId: 'action.http', stepRef: '3', definition: GET }]);
    assert.equal(recs.length, 1);
    assert.ok(recs[0].warnings.some(w => /Same configuration as the existing action "Get_Order".*\(DUPLICATE\)/.test(w)), recs[0].warnings.join('\n'));
});

test('a step the user asked for (Copilot agent) is flagged, not left out', () => {
    const s = finishedHttp();
    const dropped: string[] = [];
    const recs = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [
        { kind: 'action', name: 'Inner_Scope', container: 'Scope-Catch', definition: { type: 'Scope', actions: {} } },
    ] }).items, 'a', { keepExtras: true, dropped });
    assert.equal(recs.length, 1);
    assert.deepEqual(dropped, []);
    assert.ok(recs[0].warnings.some(w => /nest another Scope inside the error handling.*OUTLINE-EXTRA/.test(w)), recs[0].warnings.join('\n'));
});
