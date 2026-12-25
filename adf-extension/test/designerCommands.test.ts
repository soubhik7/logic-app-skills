/**
 * Designer-style commands: Redo (and a new change ending the redo branch) and the unit-test case matrix.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, parseRecommendations } from '../src/ai/prompts';
import { collectTodoItems, applyTodoAnswers, suggestQuestionValue } from '../src/shared/fixAll';
import { deriveUnitTestCases, unitTestCasesMarkdown } from '../src/builder/unitTestMatrix';
import { parseWorkflowText, type JsonObject } from '../src/builder/workflowModel';

const LLD = `# LLD — Orders to partner API
## 4 Data flow
1. Run every day at 02:00 UTC.
2. POST the orders to the partner API (global parameter Orders_ApiBaseUrl).`;

function started(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'x', profile: 'A',
        workflows: [{ name: 'PL_a', trigger: { title: 'Daily', lldRef: '4', candidates: ['trigger.schedule'] }, steps: [{ id: '2', title: 'POST', lldRef: '4', container: '$root', candidates: ['action.webActivity'] }] }],
        openQuestions: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    return s;
}

function acceptCompose(s: BuilderSession, name: string): void {
    // Distinct inputs: identical copies past the outline are left out as duplicates (OUTLINE-EXTRA).
    const raw = parseRecommendations({ recommendations: [{ kind: 'action', name, definition: { type: 'SetVariable', typeProperties: { variableName: 'v', value: name } } }] });
    s.setPending({ requestId: `r-${name}`, recommendations: s.normalizeRecommendations(lib(), raw.items, `r-${name}`), done: false, source: 'builder', at: 0 });
    s.accept(0);
}

const actionNames = (s: BuilderSession) => Object.keys((s.data.workflow.definition.actions as JsonObject) ?? {});

test('redo brings back what undo reverted, and a new change ends the redo branch', () => {
    const s = started();
    assert.equal(s.redo(), false, 'nothing to redo yet');
    acceptCompose(s, 'First');
    acceptCompose(s, 'Second');
    assert.deepEqual(actionNames(s), ['First', 'Second']);

    assert.equal(s.undo(), true);
    assert.deepEqual(actionNames(s), ['First']);
    assert.equal(s.data.redo!.length, 1);

    assert.equal(s.redo(), true);
    assert.deepEqual(actionNames(s), ['First', 'Second']);
    assert.equal(s.data.redo!.length, 0);
    assert.equal(s.data.history.length > 0, true, 'and it can be undone again');
    assert.equal(s.redo(), false);

    // Undo twice, then a different change: the undone steps cannot come back.
    s.undo();
    s.undo();
    assert.equal(s.data.redo!.length, 2);
    acceptCompose(s, 'Other');
    assert.equal(s.data.redo!.length, 0);
    assert.equal(s.redo(), false);
    assert.deepEqual(actionNames(s), ['Other']);
});

test('the unit-test matrix covers every branch, loop and outbound call, and lists a missing failure handler', () => {
    const doc = parseWorkflowText(JSON.stringify({
        definition: {
            triggers: { TR_Daily: { type: 'ScheduleTrigger', typeProperties: {} } },
            actions: {
                Check: { type: 'IfCondition', typeProperties: { expression: { value: '@true', type: 'Expression' } }, runAfter: {}, actions: { Call_A: { type: 'WebActivity', typeProperties: {}, runAfter: {} } }, else: { actions: {} } },
                Route: { type: 'Switch', typeProperties: { on: '@x' }, runAfter: { Check: ['SUCCEEDED'] }, cases: { North: { actions: {} }, South: { actions: {} } }, default: { actions: {} } },
                Each: { type: 'ForEach', typeProperties: { items: '@y' }, runAfter: { Route: ['SUCCEEDED'] }, actions: {} },
            },
        },
        kind: 'Pipeline',
    }));
    const rows = deriveUnitTestCases(doc);
    const scenarios = rows.map(r => `${r.target}: ${r.scenario}`);
    for (const want of ['TR_Daily: Happy path', 'Check: Condition true', 'Check: Condition false', 'Route: Switch case North', 'Route: Switch case South', 'Route: Switch default', 'Each: Loop over an empty array', 'Call_A: Outbound call fails']) {
        assert.ok(scenarios.includes(want), `missing case "${want}" in ${scenarios.join(' | ')}`);
    }
    assert.ok(rows.some(r => r.target === 'Failure handler' && /no activity that runs on failure/.test(r.expected)), 'an uncovered failure path is listed');
    assert.deepEqual(rows.map(r => r.id), rows.map((_, i) => `TC${String(i + 1).padStart(2, '0')}`), 'ids run TC01, TC02, …');
    const md = unitTestCasesMarkdown('PL_a', doc);
    assert.match(md, /^# Unit test cases — PL_a/);
    assert.match(md, /\| TC01 \| TR_Daily \| Happy path \|/);
});

test('with a failure handler an outbound failure expects the handler to run', () => {
    const doc = parseWorkflowText(JSON.stringify({
        definition: {
            triggers: { TR_Daily: { type: 'ScheduleTrigger', typeProperties: {} } },
            actions: {
                Post: { type: 'WebActivity', typeProperties: {}, runAfter: {} },
                On_Failure: { type: 'Fail', typeProperties: { message: 'x', errorCode: 'E1' }, runAfter: { Post: ['FAILED'] } },
            },
        },
    }));
    const rows = deriveUnitTestCases(doc);
    const failed = rows.find(r => r.target === 'Post')!;
    assert.match(failed.expected, /On_Failure runs/);
    assert.ok(!rows.some(r => /no activity that runs on failure/.test(r.expected)));
});

test('fix all: placeholders are listed with their steps and replaced everywhere; blank answers stay open', () => {
    const def = {
        triggers: { When_a_message_arrives: { type: 'ServiceProvider', inputs: { queueName: '<TODO:queue name>' } } },
        actions: {
            Try: { type: 'Scope', actions: { Post: { type: 'Http', inputs: { uri: '@{appsetting(\'Api\')}/<TODO:path>', queries: { q: '<TODO:queue name>' } } } } },
            Catch: { type: 'Scope', runAfter: { Try: ['FAILED'] }, actions: {} },
        },
    };
    const items = collectTodoItems(def);
    assert.deepEqual(items.map(i => i.what), ['queue name', 'path']);
    assert.deepEqual(items[0].steps, ['When_a_message_arrives', 'Post'], 'the same placeholder in two steps is asked once');
    assert.deepEqual(items[1].steps, ['Post']);
    assert.equal(items.some(i => i.steps.includes('Try')), false, 'a scope does not own its children’s placeholders');

    const r = applyTodoAnswers(def, { '<TODO:queue name>': ' orders ', '<TODO:path>': '   ', 'not a placeholder': 'x' });
    assert.equal(r.replaced, 2);
    assert.equal(JSON.stringify(r.value).includes('<TODO:queue name>'), false);
    assert.match(JSON.stringify(r.value), /"queueName":"orders"/);
    assert.match(JSON.stringify(r.value), /<TODO:path>/, 'a blank answer leaves the placeholder');
    assert.match(JSON.stringify(def), /<TODO:queue name>/, 'the input is not changed');
});

test('fix all: recommends a value for method, relative endpoint and payload schema placeholders', () => {
    const def = {
        triggers: { When_an_HTTP_request_is_received: { type: 'Request', kind: 'Http', inputs: { method: '<TODO:HTTP method from Q2>', relativePath: '<TODO:relative request endpoint from Q2>', schema: '<TODO:request payload schema or JSON example from Q3>' } } },
        actions: { Name: { type: 'Compose', inputs: '<TODO:queue name>' } },
    };
    const by = Object.fromEntries(collectTodoItems(def).map(i => [i.what, i.suggestion]));
    assert.equal(by['HTTP method from Q2'], 'POST');
    assert.equal(by['relative request endpoint from Q2'], '/');
    assert.equal(by['request payload schema or JSON example from Q3'], '{"type":"object","properties":{}}');
    assert.equal(by['queue name'], undefined, 'no recommendation is invented for unknown values');
});

test('open questions: the AI default wins, a TODO marker is replaced by a rule-based value, unknown stays empty', () => {
    assert.equal(suggestQuestionValue('Concurrency?', '10'), '10');
    assert.match(suggestQuestionValue('What is the workflow name?', '<TODO:engineer to confirm>')!, /^PL_/);
    assert.equal(suggestQuestionValue('What delay duration should the workflow use?'), '5 minutes');
    assert.equal(suggestQuestionValue('Which partner owns this?'), undefined);
});

// ── Sticky notes, multi-select delete, copy → paste ──

import { notesOf, withoutNotes, DEFAULT_NOTE_COLOR, DEFAULT_NOTE_SIZE } from '../src/shared/notes';

test('sticky notes live in definition.metadata.notes, are undoable, and leave foreign metadata alone', () => {
    const s = started();
    (s.data.workflow.definition as JsonObject).metadata = { owner: 'team-a', notes: { legacy: 'free text' } };
    const id = s.setNote(undefined, { content: 'Check the **retry** policy', x: 120.4, y: -30 });
    const n = notesOf(s.data.workflow.definition)[id];
    assert.equal(n.content, 'Check the **retry** policy');
    assert.equal(n.color, DEFAULT_NOTE_COLOR);
    assert.deepEqual(n.metadata, { position: { x: 120, y: -30 }, width: DEFAULT_NOTE_SIZE.width, height: DEFAULT_NOTE_SIZE.height });

    s.setNote(id, { color: '#CCE5FF', width: 320 });
    assert.equal(notesOf(s.data.workflow.definition)[id].color, '#CCE5FF');
    assert.equal(notesOf(s.data.workflow.definition)[id].metadata.width, 320);
    assert.equal(notesOf(s.data.workflow.definition)[id].content, 'Check the **retry** policy', 'a patch keeps the other fields');

    const meta = s.data.workflow.definition.metadata as JsonObject;
    assert.equal(meta.owner, 'team-a');
    assert.equal((meta.notes as JsonObject).legacy, 'free text', 'an entry that is not a note is not touched');

    assert.throws(() => s.setNote(id, { color: 'red' }), /colour/);
    assert.throws(() => s.setNote('nope', { content: 'x' }), /no longer exists/);
    assert.throws(() => s.setNote(id, { content: 'x'.repeat(5001) }), /5000/);

    s.removeNote(id);
    assert.equal(id in notesOf(s.data.workflow.definition), false);
    assert.equal((meta.notes as JsonObject).legacy, 'free text');
    assert.ok(s.undo(), 'removing a note can be undone');
    assert.ok(id in notesOf(s.data.workflow.definition));
});

test('removing the last note leaves no empty metadata behind', () => {
    const s = started();
    const id = s.setNote(undefined, { content: 'x' });
    s.removeNote(id);
    assert.equal('metadata' in s.data.workflow.definition, false);
});

test('notes never go to a model: withoutNotes drops well-formed notes and keeps everything else', () => {
    const def = { actions: {}, metadata: { owner: 'a', notes: { n1: { content: 'secret client name', color: '#FFFBCC', metadata: {} }, legacy: 'kept' } } };
    const out = withoutNotes(def);
    assert.deepEqual(out.metadata, { owner: 'a', notes: { legacy: 'kept' } });
    assert.ok(JSON.stringify(def).includes('secret client name'), 'the original is not changed');
    assert.equal(JSON.stringify(out).includes('secret client name'), false);
    const only = withoutNotes({ actions: {}, metadata: { notes: { n1: { content: 'x' } } } });
    assert.equal('metadata' in only, false);
    const none = { actions: {} };
    assert.equal(withoutNotes(none), none);
});

test('removeSteps deletes several steps in one undoable change', () => {
    const s = started();
    acceptCompose(s, 'First');
    acceptCompose(s, 'Second');
    acceptCompose(s, 'Third');
    const before = s.data.history.length;
    s.removeSteps(['First', 'Third', 'Missing']);
    assert.deepEqual(actionNames(s), ['Second']);
    assert.equal(s.data.history.length, before + 1, 'one undo step for all of them');
    assert.ok(s.undo());
    assert.deepEqual(actionNames(s), ['First', 'Second', 'Third']);
});

test('a copied selection (JSON by name, no runAfter) pastes as new, correctly wired steps', () => {
    const s = started();
    acceptCompose(s, 'First');
    acceptCompose(s, 'Second');
    const copied = JSON.stringify({ First: { type: 'SetVariable', typeProperties: { variableName: 'v', value: 'First' } }, Second: { type: 'SetVariable', typeProperties: { variableName: 'v', value: 'Second' } } });
    s.addNodes('$root', copied);
    // Names stay unique: the clones are suffixed, and each runs after the previous step.
    assert.deepEqual(actionNames(s), ['First', 'Second', 'First_2', 'Second_2']);
    const acts = s.data.workflow.definition.actions as JsonObject;
    const ra = (n: string) => Object.keys((acts[n] as JsonObject).runAfter as JsonObject);
    assert.deepEqual(ra('First_2'), ['Second']);
});
