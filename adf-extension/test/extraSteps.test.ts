/**
 * Once every outline item is decided the builder stops: no runaway failure handlers nested one
 * inside the other, no repeated activities, no stacked name suffixes, no invented outline step ids.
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
4.1 Run every night at 02:00 UTC.
4.2 GET the order status from the partner API (Orders_ApiBaseUrl).`;

const GET = {
    type: 'WebActivity',
    typeProperties: { url: "@concat(pipeline().globalParameters.Orders_ApiBaseUrl, '/orders')", method: 'GET' },
    policy: { retry: 3, retryIntervalInSeconds: 10, timeout: '0.00:10:00' },
};
const HANDLER = { type: 'IfCondition', typeProperties: { expression: { value: '@true', type: 'Expression' } }, actions: {}, else: { actions: {} } };
const FAIL = { type: 'Fail', typeProperties: { message: 'Pipeline failed', errorCode: '500' } };

function skeleton(p: 'A' | 'B'): WorkflowDoc {
    const s = lib().skeleton(p)!;
    return { definition: JSON.parse(JSON.stringify(s.definition)) as JsonObject, kind: s.kind };
}

/** Profile A pipeline, one outline step. */
function oneStepSession(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Order status.',
        profile: 'A',
        workflows: [{
            name: 'PL_Status', profile: 'A', skeleton: 'standard.skeleton.profileA.batch',
            trigger: { title: 'Nightly schedule', lldRef: '4.1', candidates: ['trigger.schedule'] },
            steps: [{ id: 'S1', title: 'GET status', lldRef: '4.2', candidates: ['action.webActivity'] }],
        }],
        openQuestions: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    return s;
}

/** Profile A pipeline, two outline steps that look alike. */
function twoStepSession(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Orders.',
        profile: 'A',
        workflows: [{
            name: 'PL_Orders', profile: 'A',
            trigger: { title: 'Nightly schedule', lldRef: '4.1', candidates: ['trigger.schedule'] },
            steps: [
                { id: '2', title: 'GET order', lldRef: '4.2', candidates: ['action.webActivity'] },
                { id: '3', title: 'GET order again for audit', lldRef: '4.2', candidates: ['action.webActivity'] },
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

/** The pipeline with its trigger, its one outline step and a failure handler holding a Fail activity built: every outline item decided. */
function finishedPipeline(): BuilderSession {
    const s = oneStepSession();
    takeTrigger(s, 'trigger.schedule');
    take(s, { kind: 'action', name: 'Get_Order_Status', catalogId: 'action.webActivity', stepRef: 'S1', definition: GET });
    take(s, { kind: 'action', name: 'On_Failure', runAfter: { Get_Order_Status: ['FAILED'] }, definition: HANDLER });
    take(s, { kind: 'action', name: 'Fail_Run', container: 'On_Failure', definition: FAIL });
    return s;
}

// ── Names ───────────────────────────────────────────────────────────────────

test('uniqueName counts on an existing suffix instead of stacking another one', () => {
    const wf = skeleton('B');
    insertAction(wf, '$root', 'On_Failure_2', { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } });
    const def = wf.definition;
    insertAction(wf, '$root', 'On_Failure', { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } });
    assert.equal(uniqueName(def, 'On_Failure'), 'On_Failure_3', 'On_Failure and On_Failure_2 are taken');
    assert.equal(uniqueName(def, 'On_Failure_2'), 'On_Failure_3', 'not On_Failure_2_2');
    assert.equal(uniqueName(def, 'On_Failure_2_3'), 'On_Failure_2_3', 'a free name is kept as it is');
    insertAction(wf, '$root', 'On_Failure_2_3', { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } });
    assert.equal(uniqueName(def, 'On_Failure_2_3'), 'On_Failure_4', 'a suffix chain collapses to one counter');
    insertAction(wf, '$root', 'Load_2024', { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } });
    assert.equal(uniqueName(def, 'Load_2024'), 'Load_2024_2', 'a 4-digit number is part of the name, not a counter');
});

// ── Error handling ─────────────────────────────────────────────────────────

test('failure handlers are found by their FAILED / COMPLETED runAfter, and "complete" means none is an empty container', () => {
    const a = skeleton('A');
    assert.deepEqual(catchScopes(a.definition), [], 'the profile A skeleton has no handler yet');
    assert.equal(errorHandlingComplete(a.definition), false);
    insertAction(a, '$root', 'Copy_Orders', { type: 'Copy', typeProperties: {} });
    insertAction(a, '$root', 'Fail_On_Error', FAIL, { Copy_Orders: ['FAILED'] });
    assert.deepEqual(catchScopes(a.definition), ['Fail_On_Error']);
    assert.equal(errorHandlingComplete(a.definition), true);

    // A container handler under another name counts too, but not while it is empty.
    const wf: WorkflowDoc = { kind: 'Pipeline', definition: { triggers: {}, actions: {
        Main: { type: 'Copy', typeProperties: {}, runAfter: {} },
        On_Error: { type: 'IfCondition', actions: {}, else: { actions: {} }, runAfter: { Main: ['COMPLETED'] } },
    } } };
    assert.deepEqual(catchScopes(wf.definition), ['On_Error']);
    assert.equal(errorHandlingComplete(wf.definition), false);
    insertAction(wf, 'On_Error', 'Fail_Inside', FAIL);
    assert.equal(errorHandlingComplete(wf.definition), true);
    assert.equal(errorHandlingComplete({ triggers: {}, actions: { Main: { type: 'Copy', typeProperties: {} } } }), false, 'no handler at all is not complete');
});

test('isInsideCatch follows nested containers up to the failure handler', () => {
    const wf = skeleton('B');
    insertAction(wf, '$root', 'Main', { type: 'Copy', typeProperties: {} });
    insertAction(wf, '$root', 'On_Failure', HANDLER, { Main: ['FAILED'] });
    insertAction(wf, 'On_Failure', 'Inner', { type: 'ForEach', typeProperties: {}, actions: {} });
    assert.equal(isInsideCatch(wf.definition, 'On_Failure'), true);
    assert.equal(isInsideCatch(wf.definition, 'Inner'), true);
    assert.equal(isInsideCatch(wf.definition, 'On_Failure#else'), true);
    assert.equal(isInsideCatch(wf.definition, 'Main'), false);
    assert.equal(isInsideCatch(wf.definition, '$root'), false);
});

// ── Duplicates ────────────────────────────────────────────────────────────

test('duplicateOf finds the same configuration whatever its runAfter, key order or description', () => {
    const wf = skeleton('B');
    insertAction(wf, '$root', 'Get_Order_Status', GET);
    const same = { policy: { timeout: '0.00:10:00', retryIntervalInSeconds: 10, retry: 3 }, typeProperties: { method: 'GET', url: GET.typeProperties.url }, type: 'WebActivity', runAfter: { Other: ['SUCCEEDED'] }, description: 'again' };
    assert.equal(duplicateOf(wf.definition, same), 'Get_Order_Status');
    assert.equal(duplicateOf(wf.definition, same, 'Get_Order_Status'), undefined, 'the activity being updated is not its own duplicate');
    assert.equal(duplicateOf(wf.definition, { ...GET, typeProperties: { ...GET.typeProperties, method: 'POST' } }), undefined);
    assert.equal(duplicateOf(wf.definition, { type: 'ForEach', typeProperties: {}, actions: {} }), undefined, 'containers have no configuration to compare');
});

// ── Session: when the pipeline is finished ─────────────────────────────────

test('outlineFinished: only when the trigger and every outline item are decided and error handling is in place', () => {
    const s = oneStepSession();
    assert.equal(s.outlineFinished(), undefined, 'trigger still open');
    takeTrigger(s, 'trigger.schedule');
    assert.equal(s.outlineFinished(), undefined, 'S1 still open');
    take(s, { kind: 'action', name: 'Get_Order_Status', catalogId: 'action.webActivity', stepRef: 'S1', definition: GET });
    assert.equal(s.outlineFinished(), undefined, 'the outline is decided but there is no failure handler — the AI is still asked for it');
    take(s, { kind: 'action', name: 'Fail_On_Error', runAfter: { Get_Order_Status: ['FAILED'] }, definition: FAIL });
    assert.match(s.outlineFinished() ?? '', /Every outline item is decided.*Fail_On_Error/);

    // Two skipped steps: only the handler is missing.
    const q = twoStepSession();
    takeTrigger(q, 'trigger.schedule');
    for (const ref of ['2', '3']) {
        q.setPending({ requestId: 'r', recommendations: offer(q, [{ kind: 'action', name: `Step_${ref}`, stepRef: ref, definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } }]).recs, done: false, source: 'builder', at: 0 });
        q.skip('not needed');
    }
    assert.equal(q.outlineFinished(), undefined, 'no failure handler');
    take(q, { kind: 'action', name: 'On_Failure', definition: FAIL });
    assert.ok(q.outlineFinished());
});

// ── Session: invented step ids ─────────────────────────────────────────────

test('a step id the outline does not have is ignored with a warning', () => {
    const s = oneStepSession();
    takeTrigger(s, 'trigger.schedule');
    const { recs } = offer(s, [{ kind: 'action', name: 'Get_Order_Status', catalogId: 'action.webActivity', stepRef: 'S3', definition: GET }]);
    assert.equal(recs[0].stepRef, undefined);
    assert.ok(recs[0].warnings.some(w => /"S3" is not in the outline \(S1\).*OUTLINE-REF/.test(w)), recs[0].warnings.join('\n'));
    // Still the next pending item: accepting it decides S1.
    s.setPending({ requestId: 'r', recommendations: recs, done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.outline!.steps[0].status, 'done');
});

// ── Session: extra steps after the outline is decided ──────────────────────

test('another container inside the failure handler is left out once every outline item is decided', () => {
    const s = finishedPipeline();
    const { recs, dropped } = offer(s, [{ kind: 'action', name: 'Inner_Loop', container: 'On_Failure', stepRef: 'S3', title: 'Error loop', definition: { type: 'ForEach', typeProperties: {}, actions: {} } }]);
    assert.equal(recs.length, 0);
    assert.match(dropped[0], /no open outline step asks for it and it would nest another ForEach inside the error handling \(On_Failure\) \(OUTLINE-EXTRA\)/);
    assert.ok(!('Inner_Loop' in (((s.data.workflow.definition.actions as JsonObject).On_Failure as JsonObject).actions as object)));
});

test('a repeat of an existing activity is left out once every outline item is decided', () => {
    const s = finishedPipeline();
    const { recs, dropped } = offer(s, [{ kind: 'action', name: 'Get_Order_Status_Again', catalogId: 'action.webActivity', definition: GET }]);
    assert.equal(recs.length, 0);
    assert.match(dropped[0], /it repeats "Get_Order_Status" \(OUTLINE-EXTRA\)/);
});

test('re-proposing an outline step that is already done counts as an extra step', () => {
    const s = finishedPipeline();
    const { recs, dropped } = offer(s, [{ kind: 'action', name: 'Get_Order_Status', catalogId: 'action.webActivity', stepRef: 'S1', definition: GET }]);
    assert.equal(recs.length, 0);
    assert.match(dropped[0], /OUTLINE-EXTRA/);
});

test('an extra container elsewhere is kept with a warning, and accepting it does not move the cursor inside', () => {
    const s = finishedPipeline();
    assert.equal(s.data.cursor, '$root');
    const { recs } = offer(s, [{ kind: 'action', name: 'Get_Order_Status', container: '$root', definition: { type: 'ForEach', typeProperties: {}, actions: {} } }]);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].name, 'Get_Order_Status_2');
    assert.ok(recs[0].warnings.some(w => /implements no open outline step.*OUTLINE-EXTRA/.test(w)), recs[0].warnings.join('\n'));
    s.setPending({ requestId: 'r', recommendations: recs, done: false, source: 'builder', at: 0 });
    s.accept(0);
    assert.equal(s.data.cursor, '$root', 'an extra container never becomes the place for the next step');
});

test('a container an outline step asks for still moves the cursor inside it', () => {
    const s = oneStepSession();
    takeTrigger(s, 'trigger.schedule');
    take(s, { kind: 'action', name: 'For_each_Order', stepRef: 'S1', definition: { type: 'ForEach', typeProperties: { items: { value: "@pipeline().parameters.Orders", type: 'Expression' } }, actions: {} } });
    assert.equal(s.data.cursor, 'For_each_Order');
});

test('a duplicate while outline items are open is kept but flagged (DUPLICATE)', () => {
    const q = twoStepSession();
    takeTrigger(q, 'trigger.schedule');
    take(q, { kind: 'action', name: 'Get_Order', catalogId: 'action.webActivity', stepRef: '2', definition: GET });
    const { recs } = offer(q, [{ kind: 'action', name: 'Get_Order_Audit', catalogId: 'action.webActivity', stepRef: '3', definition: GET }]);
    assert.equal(recs.length, 1);
    assert.ok(recs[0].warnings.some(w => /Same configuration as the existing action "Get_Order".*\(DUPLICATE\)/.test(w)), recs[0].warnings.join('\n'));
});

test('a step the user asked for (Copilot agent) is flagged, not left out', () => {
    const s = finishedPipeline();
    const dropped: string[] = [];
    const recs = s.normalizeRecommendations(lib(), parseRecommendations({ recommendations: [
        { kind: 'action', name: 'Inner_Loop', container: 'On_Failure', definition: { type: 'ForEach', typeProperties: {}, actions: {} } },
    ] }).items, 'a', { keepExtras: true, dropped });
    assert.equal(recs.length, 1);
    assert.deepEqual(dropped, []);
    assert.ok(recs[0].warnings.some(w => /nest another ForEach inside the error handling.*OUTLINE-EXTRA/.test(w)), recs[0].warnings.join('\n'));
});
