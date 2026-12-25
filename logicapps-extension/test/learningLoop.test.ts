/**
 * The learning loop's economy and honesty, the same file for both builders (npm run harness -- parity):
 * no AI call for what no skill edit can change, an error is not a verdict, nothing is dropped silently and a
 * refused proposal is corrected once. What the model sees of a lesson: promptBudget.test.ts.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { batch, decision, makeHub, NEXT_VERSION, REPO_DIR, RETRY_PROPOSAL, retryDriftBatches } from './learningHelpers';
import { SkillsLibrary } from '../src/skills/skillsLibrary';
import { skillSlots } from '../src/ai/skillBudget';
import { FINDING_SKILL } from '../src/learning/domain';
import { FolderHub, normalizePolicy } from '../src/learning/hub';
import { learningDue, promptAllowance, runLearning } from '../src/learning/learner';
import { DEFAULT_POLICY, type LearningPolicy, type ObservationBatch, type ReleaseRecord } from '../src/learning/types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const USERS = ['inst-aaaaaaaaaaaa', 'inst-bbbbbbbbbbbb', 'inst-cccccccccccc'];
/** Three users whose saved builds keep the same finding. */
const findings = (rule: string, message: string): ObservationBatch[] => USERS.map(u =>
    batch(u, [{ kind: 'build', at: Date.parse('2026-11-20T10:00:00Z'), steps: 4, edited: 0, ungrounded: 0, todos: 0, issues: [{ severity: 'warning', rule, message }] } as never]));
const NO_CHANGE = { decision: 'no-change', title: 'noise', problem: '', rationale: 'project-specific', risk: 'low', operations: [] };

async function withHub(policy: Partial<LearningPolicy>, batches: ObservationBatch[], fn: (hub: FolderHub, dir: string) => Promise<void>): Promise<void> {
    const dir = makeHub(policy);
    try {
        const hub = new FolderHub(dir);
        for (const b of batches) { await hub.putObservation(b); }
        await fn(hub, dir);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const run = (hub: FolderHub, complete: Parameters<typeof runLearning>[0]['complete']) => runLearning({ hub, complete, model: 'fake/model', holder: 'inst-learner', force: true });

const lib = () => SkillsLibrary.load(path.join(REPO_DIR, 'skills'), 'managed');

// ── no call without a use ───────────────────────────────────────────────────

test('a finding no skill edit can resolve costs no AI call and names who has to act', async () => {
    const l = lib();
    // A skill that no build prompt ever shows, and one of its rules.
    const unseen = l.skillNames().find(n => !skillSlots(l, n).length && !/^(governance-|quality-gates)/.test(n) && !/-(catalog|validate)$/.test(n) && l.getSkill(n)?.rules?.length)!;
    assert.ok(unseen, 'the skills hold guidance no build prompt shows');
    const unseenRule = l.getSkill(unseen)!.rules![0].id;
    const all = [...findings('FACT-CONFLICT', "'Step': LLD fact F1 says orders.queue"), ...findings('REF-ORDER', "'Compose' reads 'Get_Order', which is not on its runAfter path"), ...findings(unseenRule, 'something about it')];
    await withHub({ maxChangesPerRun: 9 }, all, async hub => {
        const prompts: string[] = [];
        const r = await run(hub, async p => { prompts.push(p); return NO_CHANGE; });
        assert.equal(r.error, undefined);
        const by = (rule: string) => r.clusters.find(c => c.key.startsWith(`rule-finding:${rule}`))!;
        assert.deepEqual([by('FACT-CONFLICT').eligible, by('FACT-CONFLICT').owner], [false, 'code']);
        assert.match(by('FACT-CONFLICT').reason!, /no skill holds FACT-CONFLICT/);
        assert.deepEqual([by(unseenRule).eligible, by(unseenRule).owner], [false, 'skill-owners']);
        assert.match(by(unseenRule).reason!, new RegExp(`no build prompt shows ${unseen}`));
        // Where the lesson can be taught, the model is asked — with that skill to change.
        assert.equal(by('REF-ORDER').eligible, true, by('REF-ORDER').reason);
        assert.equal(prompts.length, 1);
        assert.ok(prompts[0].includes(`### Skill ${FINDING_SKILL.REF}`) && /ROOM: [\d,]+ of [\d,]+ characters left|ROOM: full/.test(prompts[0]));
        assert.deepEqual({ calls: r.usage!.calls, failed: r.usage!.failed, repairs: r.usage!.repairs }, { calls: 1, failed: 0, repairs: 0 });
        assert.equal(r.usage!.promptChars, prompts[0].length);
    });
});

// ── an error is not a verdict ───────────────────────────────────────────────

test('a failed AI call is tried again on the next run, and not for ever', async () => {
    await withHub({}, retryDriftBatches(), async hub => {
        let calls = 0;
        const down = async () => { calls++; throw new Error('429 rate limit'); };
        const policy = await hub.policy();
        for (let i = 1; i <= 3; i++) {
            const r = await run(hub, down);
            assert.equal(r.proposals[0].status, 'error');
            assert.equal(r.usage!.failed, 1);
            assert.equal(calls, i, `run ${i} asks again`);
            // The signal waits for the next run, not for new observations.
            const due = await learningDue(hub, policy);
            assert.deepEqual([due.due, /left from the last run/.test(due.reason)], i < 3 ? [true, true] : [false, false], due.reason);
        }
        const r = await run(hub, down);
        assert.equal(calls, 3, 'the fourth run makes no call');
        assert.match(r.clusters.find(c => c.kind === 'catalog-drift')!.reason!, /last 3 runs ended in an error \(429 rate limit\)/);
        // More evidence brings it back, and a working model settles it.
        for (const b of retryDriftBatches()) { await hub.putObservation(b); }
        assert.equal((await run(hub, async () => NO_CHANGE)).proposals[0].status, 'no-change');
        const state = await hub.readState();
        assert.deepEqual([state.open, Object.values(state.handled)[0].tries], [undefined, undefined]);
    });
});

test('signals over the limit of a run are reported and taken by the next one', async () => {
    await withHub({ maxChangesPerRun: 1 }, [...retryDriftBatches(), ...findings('REF-ORDER', "'A' reads 'B', which is not on its runAfter path")], async hub => {
        const asked: string[] = [];
        const complete = async (p: string) => { asked.push(/^- key: (\S+?:)/m.exec(p)![1]); return NO_CHANGE; };
        const r = await run(hub, complete);
        const left = r.clusters.filter(c => c.deferred);
        assert.equal(left.length, 1);
        assert.match(left[0].reason!, /left for the next run/);
        assert.equal((await learningDue(hub, await hub.policy())).due, true);
        const r2 = await run(hub, complete);
        assert.equal(r2.clusters.filter(c => c.deferred).length, 0);
        assert.deepEqual([...asked].sort(), ['catalog-drift:', 'rule-finding:'], 'each signal was asked about once');
        assert.equal((await learningDue(hub, await hub.policy())).due, false);
    });
});

// ── one correction ──────────────────────────────────────────────────────────

const WRONG = { ...RETRY_PROPOSAL, operations: [{ ...(RETRY_PROPOSAL.operations[0] as Obj), value: { type: 'exponential', count: 9 } }] };

test('a refused proposal goes back to the model once with the findings; what it cost is in the report', async () => {
    await withHub({}, retryDriftBatches(), async (hub, dir) => {
        const prompts: string[] = [];
        const r = await run(hub, async (p, onUsage) => {
            prompts.push(p);
            onUsage?.({ inputTokens: 1000, outputTokens: 50, cacheReadTokens: prompts.length > 1 ? 900 : 0 });
            return prompts.length === 1 ? WRONG : RETRY_PROPOSAL;
        });
        assert.equal(r.release, NEXT_VERSION, JSON.stringify(r.proposals));
        assert.equal(prompts.length, 2);
        assert.ok(prompts[1].startsWith(prompts[0]), 'the first prompt stays as it was, so a prompt cache serves it');
        assert.match(prompts[1].slice(prompts[0].length), /YOUR ANSWER WAS REFUSED[\s\S]*The observed signal is resolved: after the change/);
        assert.deepEqual(r.usage, { calls: 2, failed: 0, repairs: 1, promptChars: prompts[0].length + prompts[1].length, inputTokens: 2000, outputTokens: 100, cachedTokens: 900 });
        const id = r.proposals.find(p => p.status === 'applied')!.proposal;
        const rec = JSON.parse(fs.readFileSync(path.join(dir, 'learning/proposals', `${id}.json`), 'utf8'));
        assert.equal(rec.refused.length, 1);
        assert.match(rec.refused[0].reason, /replay/);
        const md = fs.readFileSync(path.join(dir, 'learning/proposals', `${id}.md`), 'utf8');
        assert.match(md, /## Refused before/);
        assert.match(md, /## Before \/ after — what the model reads[\s\S]*\| per-step \| \d+ \| \d+ \| [+-]\d+ \|/);
        // What the release added is kept with it: the next learned releases share the same allowance.
        const rel = JSON.parse(fs.readFileSync(path.join(dir, `learning/releases/${NEXT_VERSION}.json`), 'utf8')) as ReleaseRecord;
        assert.equal(typeof rel.prompts!.growthPct, 'number');
        assert.equal(promptAllowance(DEFAULT_POLICY, [rel], NEXT_VERSION).usedPct, rel.prompts!.growthPct);
    });
});

test('maxRepairs 0 asks once; the reason of a refusal is told when the signal comes back', async () => {
    await withHub({ maxRepairs: 0 }, retryDriftBatches(), async hub => {
        const prompts: string[] = [];
        const wrong = async (p: string) => { prompts.push(p); return WRONG; };
        const r = await run(hub, wrong);
        assert.deepEqual([r.proposals[0].status, prompts.length, r.usage!.repairs], ['rejected-by-gate', 1, 0]);
        assert.ok(!prompts[0].includes('EARLIER ATTEMPT'));
        // A refusal is a verdict: the same evidence is not tried again, and the next run has nothing left to do.
        assert.equal((await run(hub, wrong)).usage!.calls, 0);
        for (const b of retryDriftBatches()) { await hub.putObservation(b); }
        await run(hub, wrong);
        assert.equal(prompts.length, 2);
        assert.match(prompts[1], /EARLIER ATTEMPT: a proposal for this signal was refused on skills [\d.]+: replay: after the change/);
    });
});

test('the new policy fields are read with their limits, and an older policy file keeps working', () => {
    const old = normalizePolicy({ approval: 'owner' });
    assert.deepEqual([old.maxPromptGrowthPct, old.maxRepairs], [DEFAULT_POLICY.maxPromptGrowthPct, DEFAULT_POLICY.maxRepairs]);
    const p = (x: Obj) => { const n = normalizePolicy(x as never); return [n.maxPromptGrowthPct, n.maxRepairs]; };
    assert.deepEqual(p({ maxPromptGrowthPct: 0, maxRepairs: 0 }), [0, 0]);
    assert.deepEqual(p({ maxPromptGrowthPct: -1, maxRepairs: 99 }), [3, 3]);
    assert.deepEqual(p({ maxPromptGrowthPct: 'lots', maxRepairs: null }), [3, 1]);
});

// One user's builds never move the shared skills, whatever the kind of signal.
test('findings of one user stay below the threshold', async () => {
    const one = findings('REF-ORDER', "'A' reads 'B'").map(b => ({ ...b, installId: USERS[0] }));
    await withHub({}, [...one, batch(USERS[1], [decision({})])], async hub => {
        const r = await run(hub, async () => { throw new Error('must not be asked'); });
        assert.match(r.clusters.find(c => c.key.startsWith('rule-finding:REF-ORDER'))!.reason!, /1 user\(s\) < 2/);
        assert.equal(r.usage!.calls, 0);
    });
});
