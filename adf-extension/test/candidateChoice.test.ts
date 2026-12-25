/** The tool chooses between a step's catalog candidates (build.chooseEntryByRule), and more steps are built without the AI. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { chooseCandidate, words } from '../src/builder/candidateChoice';
import { ruleStep, type RuleStepInput } from '../src/builder/ruleStep';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { parseAnalysis } from '../src/ai/prompts';
import type { ContainerView, LldFact, OutlineWorkflow, OutlineStep } from '../src/shared/types';

const TR = ['trigger.schedule', 'trigger.tumblingWindow', 'trigger.blobEvent'];
const fact = (key: string, value: string, over: Partial<LldFact> = {}): LldFact => ({ id: 'F1', key, value, scope: 'global', verified: true, ...over });
const choose = (candidates: string[], text: string, facts: LldFact[] = []) => chooseCandidate({ lib: lib(), candidates, text, facts });

test('words: lower case stems without stop words; camelCase and ids split', () => {
    assert.deepEqual([...words('Receive orders in Batches from the topicSubscription')].sort(), ['batch', 'order', 'receive', 'subscription', 'topic']);
});

test('chooseCandidate: decides only on clear evidence', () => {
    assert.equal(choose(TR, 'Start the pipeline when a file arrives in the blob container')?.id, 'trigger.blobEvent');
    assert.equal(choose(TR, 'Backfill the past windows, with a retry per window')?.id, 'trigger.tumblingWindow');
    assert.equal(choose(['trigger.schedule', 'trigger.customEvent'], 'Run every day at 02:00')?.id, 'trigger.schedule');
    assert.equal(choose(['action.webActivity', 'action.webHook'], 'Wait for the approval callback')?.id, 'action.webHook');
    assert.equal(choose(['action.setVariable', 'action.appendVariable'], 'Append the id to the list')?.id, 'action.appendVariable');
    assert.equal(choose(TR, 'Start the pipeline'), undefined, 'nothing distinctive');
    assert.equal(choose(['action.setVariable', 'action.appendVariable'], 'Build the payload'), undefined);
    assert.equal(choose(['action.wait'], 'Wait'), undefined, 'one candidate: nothing to choose');
    assert.equal(choose(['action.wait', 'pattern.errorHandling.batch'], 'Wait in parallel'), undefined, 'a pattern needs the AI');
});

test('chooseCandidate: fact parameters decide; when facts and words disagree nothing is decided', () => {
    const web = ['action.webActivity', 'action.webHook'];
    const c = choose(web, 'Call the endpoint', [fact('hook.timeout', '01:00:00', { param: 'timeout' })]);
    assert.equal(c?.id, 'action.webHook');
    assert.match(c!.reason, /only action\.webHook has the parameters the LLD facts give \(timeout\)/);
    assert.equal(choose(web, 'Call the endpoint', [fact('x', 'y', { param: 'timeout', verified: false })]), undefined, 'unverified facts do not count');
    // Facts point at the WebHook (timeout), the words at the Web activity (REST).
    assert.equal(choose(web, 'Call the REST api', [fact('t', '01:00:00', { param: 'timeout' })]), undefined);
    // Words that fit both ("rest" is only the Web activity's, "callback" only the WebHook's) decide nothing: the facts do.
    assert.equal(choose(web, 'Call the REST api and wait for the callback', [fact('t', '01:00:00', { param: 'timeout' })])?.id, 'action.webHook');
});

// ── More rule-built steps ───────────────────────────────────────────────────

const containers: ContainerView[] = [{ id: '$root', label: 'Pipeline (top level)', depth: 0, actions: [] }];
const wf = (steps: OutlineStep[], trigger: Partial<OutlineWorkflow['trigger']> = {}): OutlineWorkflow =>
    ({ name: 'PL_A', trigger: { title: 'Daily', candidates: [], status: 'done', ...trigger }, steps } as unknown as OutlineWorkflow);
const st = (id: string, title: string, over: Partial<OutlineStep> = {}): OutlineStep => ({ id, title, candidates: [], status: 'pending', ...over } as OutlineStep);
const waitFacts = (step = 'S3') => [fact('retry.delaySeconds', '300', { id: 'F1', scope: 'PL_A', step, param: 'waitTimeInSeconds' })];
const input = (outline: OutlineWorkflow, facts: LldFact[], over: Partial<RuleStepInput> = {}): RuleStepInput => ({ lib: lib(), outline, facts, containers, cursor: '$root', ...over });

test('rule step: several candidates — built when the tool can choose one (and only with the switch on)', () => {
    const o = wf([st('S3', 'Wait five minutes before the retry', { candidates: ['action.wait', 'action.setVariable'], container: '$root' })]);
    const r = ruleStep(input(o, waitFacts(), { choose: true }))!;
    assert.equal(r.catalogId, 'action.wait');
    assert.match(r.rationale, /chosen by the tool: only action\.wait has the parameters the LLD facts give/);
    assert.equal(ruleStep(input(o, waitFacts())), undefined, 'switch off: a choice is the AI\'s');
});

test('rule step: a step that only follows the step before it is built; a branch is not', () => {
    const seq = wf([st('S2', 'Log', { status: 'done' }), st('S3', 'Wait before retry', { candidates: ['action.wait'], container: '$root', dependsOn: ['S2'] })]);
    assert.equal(ruleStep(input(seq, waitFacts()))?.catalogId, 'action.wait');
    const branch = wf([st('S1', 'A', { status: 'done' }), st('S2', 'B', { status: 'done' }), st('S3', 'Wait before retry', { candidates: ['action.wait'], container: '$root', dependsOn: ['S1'] })]);
    assert.equal(ruleStep(input(branch, waitFacts())), undefined, 'depends on a step that is not the one before it');
});

test('rule step: the trigger is built from verified facts too — unless a required setting is missing', () => {
    const o = (candidates: string[]) => wf([st('S1', 'Next')], { title: 'Run every day at two', candidates, status: 'pending' });
    const sched = [
        fact('schedule.frequency', 'Day', { step: 'TRIGGER', param: 'frequency' }),
        fact('schedule.interval', '1', { id: 'F2', step: 'TRIGGER', param: 'interval' }),
        fact('schedule.startTime', '2026-01-01T02:00:00Z', { id: 'F3', step: 'TRIGGER', param: 'startTime' }),
        fact('schedule.timeZone', 'UTC', { id: 'F4', step: 'TRIGGER', param: 'timeZone' }),
    ];
    const r = ruleStep(input(o(['trigger.schedule']), sched))!;
    assert.ok(r, 'built');
    assert.deepEqual([r.kind, r.catalogId, r.stepRef, r.container], ['trigger', 'trigger.schedule', 'TRIGGER', undefined]);
    assert.equal((r.slots?.parameters as any).frequency, 'Day');
    assert.equal(ruleStep(input(o(['trigger.schedule']), sched.map(f => ({ ...f, step: 'S1' })))), undefined, 'a fact of another step');
    // A tumbling window needs more than a frequency: the AI is asked.
    assert.equal(ruleStep(input(o(['trigger.tumblingWindow']), [fact('w.frequency', 'Hour', { step: 'TRIGGER', param: 'frequency' })])), undefined);
});

test('session: with the switch, the AI is shown only the entry the tool chose; Refine shows them all', () => {
    const LLD = '# LLD\n## 4\n1. Start the pipeline when a file arrives in the blob container landing.';
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'x', profile: 'A',
        workflows: [{ name: 'PL_A', trigger: { title: 'Start the pipeline when a file arrives in the blob container', lldRef: '4', candidates: TR }, steps: [{ id: '2', title: 'Next', candidates: ['action.wait'] }] }],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm', LLD));
    s.startBuilding(lib(), 0);
    assert.deepEqual(s.candidateIds(lib(), undefined, true), ['trigger.blobEvent']);
    assert.ok(s.candidateIds(lib(), undefined, false).length >= 3, 'switch off: every candidate');
    assert.ok(s.candidateIds(lib(), 'use the schedule', true).length >= 3, 'Refine: every candidate');
});
