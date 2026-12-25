/** Facts of the whole design pinned to TRIGGER: every pipeline reads them, only the trigger that takes the value has it. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis, type RawRecommendation } from '../src/ai/prompts';
import { stepFacts } from '../src/ai/facts';
import { factIssues } from '../src/builder/factCheck';
import { factIndex } from '../src/builder/valueControl';

const LLD = `# LLD - Orders
1. pl-Import runs every day and copies the orders.
2. pl-Load starts when a file arrives under /landing/orders/ and loads it.
The recovery time objective is 15min. The time zone is UTC.`;

const fact = (key: string, value: string, param: string, quote: string) => ({ key, value, scope: 'global', step: 'TRIGGER', param, quote });

/** Two pipelines of one design; the active one is started. */
function started(index: number): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Orders.', profile: 'A',
        workflows: [
            { name: 'pl-Import', trigger: { title: 'Daily', lldRef: '1', candidates: ['trigger.schedule'] }, steps: [{ id: 'S1', title: 'Copy the orders', lldRef: '1', candidates: ['action.copy'] }] },
            { name: 'pl-Load', trigger: { title: 'File arrives', lldRef: '2', candidates: ['trigger.blobEvent'] }, steps: [{ id: 'S1', title: 'Load the file', lldRef: '2', candidates: ['action.copy'] }] },
        ],
        facts: [
            fact('orders.folder', '/landing/orders/', 'blobPathBeginsWith', 'arrives under /landing/orders/'),
            fact('schedule.timeZone', 'UTC', 'timeZone', 'The time zone is UTC'),
            fact('nfr.rto', '15min', 'rto', 'The recovery time objective is 15min'),
        ],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm', LLD));
    s.startBuilding(lib(), index);
    return s;
}
const trigger = (catalogId: string, definition: Record<string, unknown>): RawRecommendation => ({
    kind: 'trigger', mode: 'add', name: 'Start', title: 'Start', catalogId, definition, stepRef: 'TRIGGER',
    rationale: '', appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high',
});
/** What the problem list says about the facts once the trigger is built. */
function problems(s: BuilderSession, r: RawRecommendation): string[] {
    s.setPending({ requestId: 'r1', recommendations: s.normalizeRecommendations(lib(), [r], 'r1'), done: false, source: 'builder', at: 0 });
    s.accept(0);
    return factIssues(s.data.workflow, s.data.steps, factIndex(s.facts(lib()), s.data.settings.workflowName).values()).map(i => i.message);
}

const DAILY = { type: 'ScheduleTrigger', typeProperties: { recurrence: { frequency: 'Day', interval: 1 } } };
const FILE = (blobPathBeginsWith: string) => ({ type: 'BlobEventsTrigger', typeProperties: { scope: '@pipeline().globalParameters.scope', events: ['Microsoft.Storage.BlobCreated'], blobPathBeginsWith } });

test('a trigger is not told that it lacks values that only the trigger of another pipeline can hold', () => {
    const found = problems(started(0), trigger('trigger.schedule', DAILY));
    assert.equal(found.length, 1, found.join('\n'));
    // The time zone is a value this trigger can hold and does not: that is still said.
    assert.match(found[0], /schedule\.timeZone = "UTC"\) is for "timeZone", which this step does not set \(FACT-MISSING\)/);
});

test('where the trigger takes the value, it is compared as before', () => {
    assert.deepEqual(problems(started(1), trigger('trigger.blobEvent', FILE('/landing/orders/'))), []);
    assert.match(problems(started(1), trigger('trigger.blobEvent', FILE('/landing/invoices/'))).join('\n'), /orders\.folder = "\/landing\/orders\/", but "blobPathBeginsWith" is "\/landing\/invoices\/" \(FACT-CONFLICT\)/);
});

test('the folder is a fact for every step of the pipeline beside it; what no entry takes stays information', () => {
    const facts = started(0).facts(lib())!;
    const of = (key: string) => facts.find(f => f.key === key)!;
    assert.deepEqual([of('orders.folder').step, of('orders.folder').param], [undefined, 'blobPathBeginsWith']);
    assert.deepEqual([of('nfr.rto').step, of('nfr.rto').param], ['TRIGGER', undefined]);
    assert.deepEqual(stepFacts(facts, 'pl-Import', 'TRIGGER').map(f => f.key), ['schedule.timeZone']);
    assert.deepEqual(stepFacts(started(1).facts(lib()), 'pl-Load', 'TRIGGER').map(f => f.key), ['orders.folder']);
});
