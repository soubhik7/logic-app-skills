/**
 * Live token tracker: prompt sections, provider / tokenizer / estimated usage, local-cache savings,
 * dollar pricing (built-in Anthropic list prices, custom prices, Copilot request price) and the
 * forecast for the rest of the build.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { TokenTracker, promptSections, estimateTokens, type PriceInfo } from '../src/ai/tokenTracker';
import { TokenHistory } from '../src/ai/tokenHistory';
import { resolvePrice, costUsd, BUILT_IN_PRICES } from '../src/ai/pricing';
import { addUsage } from '../src/ai/prompt';
import { buildJudgePrompt } from '../src/learning/judge';
import { lib } from './helpers';

const PROMPT = {
    stable: 'You are the build agent.\n=== SKILL RULES ===\nGRD-01 …\n=== BUILD SKILL RULES (chosen from the LLD) ===\nERR-01 …\n=== CATALOG IDS you may cite (id | title | tier) ===\naction.http | HTTP | verifiedInRepo\n=== TASK ===\nRecommend.\n=== OUTPUT ===\n{}\n',
    dynamic: '\n=== CATALOG ENTRIES — exact shapes to copy ===\n[{"id":"action.http"}]\n=== CURRENT wf-x/workflow.json ===\n{"definition":{}}\n=== NOW ===\nGo.',
};
const claude = { provider: 'claude', modelId: 'claude-opus-5-5' };
const claudePricer = (ttl: PriceInfo['ttl'] = '1h') => (provider: string, model: string): PriceInfo => ({ price: resolvePrice(provider, model), ttl });

test('prompt sections: classified, split into the cacheable prefix and the per-step part, tokens proportional', () => {
    const secs = promptSections(PROMPT, 1000);
    const ids = secs.map(s => `${s.id}:${s.stable ? 'S' : 'D'}`);
    assert.deepEqual(ids, ['core:S', 'governance:S', 'routedSkills:S', 'catalogIndex:S', 'task:S', 'output:S', 'catalogShapes:D', 'workflowJson:D', 'instruction:D']);
    assert.equal(secs.reduce((n, s) => n + s.tokens, 0) >= 995, true);
    assert.equal(promptSections('no headers at all').length, 1);
    assert.equal(promptSections('no headers at all')[0].id, 'whole', 'a prompt with no headers is not "other" (shown as "Feedback & other 100%")');
    assert.deepEqual(promptSections({ stable: 'rules, no headers', dynamic: 'step, no headers' }).map(x => x.id), ['whole', 'whole']);
    assert.deepEqual(promptSections({ stable: '=== SKILL RULES ===\nx', dynamic: 'no header here' }).map(x => x.id), ['governance', 'other'], 'a sectioned prompt keeps "other" for its unnamed text');
    assert.equal(estimateTokens(3000), 1000);
});

test('pricing: built-in Anthropic list prices, Copilot API-equivalent, custom override, longest prefix', () => {
    const opus = resolvePrice('claude', 'claude-opus-5-5')!;
    assert.deepEqual([opus.input, opus.output, opus.cacheRead, opus.basis], [4, 20, 0.2, 'api']);
    assert.equal(costUsd(opus, { inputTokens: 1_000_000, outputTokens: 0 }), 4);
    assert.equal(costUsd(opus, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }), 0.2);
    assert.equal(costUsd(opus, { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }, '1h'), 8);
    assert.equal(costUsd(opus, { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }, '5m'), 5);
    assert.equal(resolvePrice('claude', 'claude-fable-5-2')!.cacheRead, 0.2);
    assert.equal(resolvePrice('claude', 'claude-opus-5')!.input, 5, 'claude-opus-5 is not claude-opus-5-5');
    const viaCopilot = resolvePrice('copilot', 'claude-sonnet-4.6')!;
    assert.deepEqual([viaCopilot.key, viaCopilot.basis], ['claude-sonnet-4-6', 'apiEquivalent']);
    assert.equal(resolvePrice('gemini', 'gemini-2.5-flash'), undefined, 'no unverified built-in prices');
    const custom = { 'gemini-2.5': { input: 0.3, output: 2.5 }, 'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 }, broken: { input: 'x' } };
    assert.equal(resolvePrice('gemini', 'gemini-2.5-flash', custom)!.input, 0.3);
    assert.equal(resolvePrice('gemini', 'gemini-2.5-flash-lite-preview', custom)!.input, 0.1, 'longest prefix wins');
    assert.equal(resolvePrice('claude', 'claude-opus-5-5', { 'claude-opus-5-5': { input: 3, output: 15 } })!.basis, 'custom');
    assert.ok(Object.keys(BUILT_IN_PRICES).every(k => k.startsWith('claude-')));
});

test('tracker: live call, provider usage with cache reads, cost and totals', () => {
    const tr = new TokenTracker();
    tr.pricer = claudePricer();
    let changes = 0;
    tr.onChange = () => { changes++; };
    const call = tr.begin('recommend', 'Recommend S2', claude, PROMPT, { lldMode: 'full' });
    let v = tr.view();
    assert.equal(v.runningId, call.id);
    assert.equal(v.calls[0].status, 'running');
    assert.equal(v.calls[0].source, 'estimate');
    tr.end(call, { fromCache: false, usage: { inputTokens: 500, cacheReadTokens: 9000, cacheWriteTokens: 0, outputTokens: 1200 } });
    v = tr.view();
    const c = v.calls[0];
    assert.deepEqual([c.status, c.inputTokens, c.cacheReadTokens, c.outputTokens, c.source], ['done', 9500, 9000, 1200, 'provider']);
    // 500 × $4 + 9,000 × $0.20 + 1,200 × $20 per 1M
    assert.ok(Math.abs(c.costUsd! - (500 * 4 + 9000 * 0.2 + 1200 * 20) / 1e6) < 1e-12);
    assert.equal(c.priceBasis, 'api');
    assert.equal(c.sections.reduce((n, s) => n + s.tokens, 0) >= 9490, true, 'sections rescaled to the reported total');
    assert.deepEqual([v.totals.requests, v.totals.inputTokens, v.totals.cacheReadTokens, v.totals.estimated], [1, 9500, 9000, false]);
    assert.ok(changes >= 2);
});

test('tracker: local-cache hits save tokens and dollars; failures count only with reported usage; estimates are flagged', () => {
    const tr = new TokenTracker();
    tr.pricer = claudePricer();
    const hit = tr.begin('analyze', 'LLD analysis', claude, 'x'.repeat(30_000));
    tr.end(hit, { fromCache: true, answerChars: 3000 });
    let v = tr.view();
    assert.deepEqual([v.totals.localHits, v.totals.requests, v.totals.savedTokens, v.totals.inputTokens], [1, 0, 10_000, 0]);
    assert.ok(Math.abs(v.totals.savedUsd - (10_000 * 4 + 1000 * 20) / 1e6) < 1e-12);
    assert.equal(v.calls[0].fromCache, true);
    const cancelled = tr.begin('recommend', 'R', claude, 'abc');
    tr.fail(cancelled, 'cancelled', 'Cancelled');
    const failed = tr.begin('recommend', 'R2', claude, 'abc');
    tr.fail(failed, 'error', 'not JSON', { inputTokens: 300, outputTokens: 50 });
    v = tr.view();
    assert.equal(v.totals.requests, 1, 'the failed call with usage counts, the cancelled one does not');
    assert.equal(v.totals.inputTokens, 300);
    const copilot = tr.begin('recommend', 'R3', { provider: 'copilot', modelId: 'gpt-x' }, 'y'.repeat(900));
    tr.end(copilot, { fromCache: false, answerChars: 600 });
    v = tr.view();
    assert.equal(v.calls[0].source, 'estimate');
    assert.equal(v.calls[0].costUsd, undefined, 'no price for gpt-x');
    assert.deepEqual([v.totals.estimated, v.totals.unpricedCalls], [true, 1]);
    const counted = tr.begin('chat', 'chat', { provider: 'copilot', modelId: 'gpt-x' }, 'z');
    tr.end(counted, { fromCache: false, usage: { inputTokens: 42, outputTokens: 7, source: 'tokenizer' } });
    assert.equal(tr.view().calls[0].source, 'tokenizer');
});

test('forecast: next step and the rest of the build from this model\'s latest recommendations', () => {
    const tr = new TokenTracker();
    tr.pricer = claudePricer();
    assert.equal(tr.view({ provider: 'claude', model: 'claude-opus-5-5', remainingSteps: 5 }).forecast!.next, undefined, 'nothing to forecast from yet');
    for (const read of [9000, 9000]) {
        const c = tr.begin('recommend', 'R', claude, PROMPT);
        tr.end(c, { fromCache: false, usage: { inputTokens: 1000, cacheReadTokens: read, outputTokens: 1500 } });
    }
    const f = tr.view({ provider: 'claude', model: 'claude-opus-5-5', contextWindow: 1_000_000, remainingSteps: 5 }).forecast!;
    assert.equal(f.contextWindow, 1_000_000);
    assert.equal(f.next!.tokens, 10_000);
    assert.equal(f.next!.outputTokens, 1500);
    assert.equal(f.assumesPrefixCache, true);
    const share = PROMPT.stable.length / (PROMPT.stable.length + PROMPT.dynamic.length);
    const cached = Math.round(10_000 * share);
    const step = ((10_000 - cached) * 4 + cached * 0.2 + 1500 * 20) / 1e6;
    assert.ok(Math.abs(f.next!.costUsd! - step) < 1e-12);
    assert.ok(Math.abs(f.remaining!.costUsd! - step * 5) < 1e-12);
    assert.equal(f.remaining!.tokens, 50_000);
    assert.equal(f.total!.tokens, 2 * (10_000 + 1500) + 5 * (10_000 + 1500));
    assert.equal(f.price!.basis, 'api');
    // Caching off: everything at the input price.
    tr.pricer = claudePricer('off');
    const noCache = tr.view({ provider: 'claude', model: 'claude-opus-5-5', remainingSteps: 1 }).forecast!;
    assert.equal(noCache.assumesPrefixCache, false);
    assert.ok(Math.abs(noCache.next!.costUsd! - (10_000 * 4 + 1500 * 20) / 1e6) < 1e-12);
    // Copilot with a request price: dollars per request.
    tr.pricer = () => ({ requestPrice: 0.04, ttl: 'off' });
    const cop = tr.view({ provider: 'copilot', model: 'gpt-x', remainingSteps: 3 }).forecast!;
    assert.deepEqual([cop.requestPriceUsd, cop.next!.costUsd, cop.remaining!.costUsd], [0.04, 0.04, 0.04 * 3]);
});

test('forecast: a call with no known output size is not given an invented one', () => {
    const tr = new TokenTracker();
    tr.pricer = claudePricer();
    const c = tr.begin('recommend', 'R', claude, PROMPT);
    tr.end(c, { fromCache: false, usage: { inputTokens: 1000, cacheReadTokens: 9000 } });
    c.outputTokens = undefined;
    const f = tr.view({ provider: 'claude', model: 'claude-opus-5-5', remainingSteps: 2 }).forecast!;
    assert.equal(f.next!.outputTokens, 0);
    assert.equal(f.next!.costUsd, undefined, 'no dollars from a missing output size');
    assert.equal(f.total!.costUsd, undefined);
});

test('tracker survives a reload (snapshot / restore) and clears', () => {
    const tr = new TokenTracker();
    const c = tr.begin('recommend', 'R', claude, PROMPT);
    tr.end(c, { fromCache: false, usage: { inputTokens: 100, outputTokens: 10 } });
    tr.begin('recommend', 'running', claude, PROMPT);
    const snap = JSON.parse(JSON.stringify(tr.snapshot()));
    assert.equal(snap.calls.length, 1, 'running calls are not persisted');
    const tr2 = new TokenTracker();
    tr2.restore(snap);
    assert.equal(tr2.view().totals.inputTokens, 100);
    tr2.restore({ v: 2 });
    assert.equal(tr2.view().calls.length, 1, 'an unknown snapshot is ignored');
    tr2.reset();
    assert.deepEqual([tr2.view().calls.length, tr2.view().totals.requests], [0, 0]);
});

test('sessions: a new build session starts at zero, the finished one goes to the history with all-session totals', () => {
    const tr = new TokenTracker();
    const h = new TokenHistory();
    tr.startSession('s1');
    const c = tr.begin('recommend', 'Recommend S1', { provider: 'claude', modelId: 'claude-opus-5-5' }, 'x'.repeat(3000));
    tr.end(c, { fromCache: false, usage: { inputTokens: 1000, outputTokens: 200 } });
    assert.ok(tr.hasActivity);
    h.add(tr.sessionRecord({ title: 'wf-A', project: 'DataFactory', workspace: 'ws', skillsSeen: 4, entriesSeen: 6, steps: 2 }), 'new-session');
    tr.startSession('s2');
    assert.equal(tr.hasActivity, false);
    assert.equal(tr.view().totals.inputTokens, 0);
    assert.equal(tr.view().calls.length, 0);
    assert.equal(tr.view().session?.id, 's2');
    const c2 = tr.begin('analyze', 'LLD', { provider: 'copilot', modelId: 'gpt-5' }, 'y'.repeat(300));
    tr.end(c2, { fromCache: false, usage: { inputTokens: 100, outputTokens: 50 } });
    const v = h.view(tr.sessionRecord({ title: 'wf-B' }));
    assert.equal(v.sessions.length, 2);
    assert.equal(v.sessions[0].current, true);
    assert.equal(v.sessions[0].title, 'wf-B');
    assert.deepEqual(v.sessions[1].engines, ['claude/claude-opus-5-5']);
    assert.equal(v.sessions[1].endedBy, 'new-session');
    assert.equal(v.sessions[1].skillsSeen, 4);
    assert.equal(v.allTime.inputTokens, 1100);
    assert.equal(v.allTime.outputTokens, 250);
    assert.equal(v.allTime.requests, 2);
});

test('sessions: the tracker remembers its session across a reload; stored history is sanitised', () => {
    const tr = new TokenTracker();
    tr.startSession('s9');
    const c = tr.begin('analyze', 'LLD', { provider: 'copilot', modelId: 'gpt-5' }, 'z'.repeat(300));
    tr.end(c, { fromCache: false, usage: { inputTokens: 100, outputTokens: 10 } });
    const back = new TokenTracker();
    back.restore(JSON.parse(JSON.stringify(tr.snapshot())));
    assert.equal(back.sessionId, 's9');
    assert.equal(back.startedAt, tr.startedAt);
    assert.equal(back.view().totals.inputTokens, 100);
    const h = new TokenHistory({ v: 1, sessions: [
        { id: 'ok', sessionId: 's1', title: 'wf', startedAt: 1, totals: { inputTokens: 5, costUsd: 'x', estimated: 1 }, engines: ['a/b', 3], calls: 2 },
        { id: 'broken' },
        'garbage',
    ] });
    assert.equal(h.count, 1);
    const r = h.view().sessions[0];
    assert.equal(r.totals.inputTokens, 5);
    assert.equal(r.totals.costUsd, 0);
    assert.equal(r.totals.estimated, true);
    assert.deepEqual(r.engines, ['a/b']);
    h.clear();
    assert.equal(h.view().sessions.length, 0);
});

test('local-cache hits on a model with no price save tokens, not "$0"', () => {
    const tr = new TokenTracker();
    tr.pricer = () => ({ ttl: 'off' });
    const hit = tr.begin('judge', 'LLM judge', { provider: 'copilot', modelId: 'auto' }, 'x'.repeat(3000));
    tr.end(hit, { fromCache: true, answerChars: 300 });
    const x = tr.view().totals;
    assert.deepEqual([x.localHits, x.savedTokens, x.savedUsd, x.unpricedHits], [1, 1000, 0, 1]);
    tr.pricer = claudePricer();
    const priced = tr.begin('analyze', 'LLD', claude, 'y'.repeat(3000));
    tr.end(priced, { fromCache: true, answerChars: 0 });
    const y = tr.view().totals;
    assert.ok(y.savedUsd > 0);
    assert.equal(y.unpricedHits, 1, 'the priced hit is in savedUsd, the unpriced one is counted apart');
});

test('by activity and engines cover the whole session, not only the latest 60 calls', () => {
    const tr = new TokenTracker();
    const old = tr.begin('analyze', 'LLD', { provider: 'claude', modelId: 'claude-opus-5-5' }, 'a');
    tr.end(old, { fromCache: false, usage: { inputTokens: 5000, outputTokens: 500 } });
    for (let i = 0; i < 70; i++) {
        const c = tr.begin('recommend', `R${i}`, { provider: 'copilot', modelId: 'auto' }, 'b');
        tr.end(c, { fromCache: false, usage: { inputTokens: 100, outputTokens: 10, source: 'tokenizer' } });
    }
    const hit = tr.begin('judge', 'J', { provider: 'copilot', modelId: 'auto' }, 'c');
    tr.end(hit, { fromCache: true, answerChars: 3 });
    const cancelled = tr.begin('judge', 'J2', { provider: 'copilot', modelId: 'auto' }, 'c');
    tr.fail(cancelled, 'cancelled', 'Cancelled');
    const v = tr.view();
    assert.equal(v.calls.length, 60, 'the call list is capped');
    const sum = (f: (k: typeof v.byKind[number]) => number) => v.byKind.reduce((n, k) => n + f(k), 0);
    assert.equal(sum(k => k.requests), v.totals.requests);
    assert.equal(sum(k => k.localHits), v.totals.localHits);
    assert.equal(sum(k => k.inputTokens), v.totals.inputTokens);
    assert.equal(v.byKind.find(k => k.kind === 'analyze')!.inputTokens, 5000, 'an activity that left the call list still counts');
    assert.deepEqual(tr.sessionRecord({ title: 'x' }).engines.sort(), ['claude/claude-opus-5-5', 'copilot/auto']);
    // Survives a reload; an older snapshot (no byKind) is rebuilt from its calls.
    const back = new TokenTracker();
    back.restore(JSON.parse(JSON.stringify(tr.snapshot())));
    assert.deepEqual(back.view().byKind, v.byKind);
    assert.deepEqual(back.sessionRecord({ title: 'x' }).engines.sort(), ['claude/claude-opus-5-5', 'copilot/auto']);
    const legacy = JSON.parse(JSON.stringify(tr.snapshot()));
    delete legacy.byKind; delete legacy.engines;
    const old2 = new TokenTracker();
    old2.restore(legacy);
    assert.equal(old2.view().byKind.find(k => k.kind === 'recommend')!.requests, 58, 'rebuilt from the 58 recommendations still in the list');
    tr.reset();
    assert.deepEqual([tr.view().byKind.length, tr.sessionRecord({ title: 'x' }).engines.length], [0, 0]);
});

test('forecast: no "next step" when nothing is left; the total is then the session', () => {
    const tr = new TokenTracker();
    tr.pricer = claudePricer();
    const c = tr.begin('recommend', 'R', claude, PROMPT);
    tr.end(c, { fromCache: false, usage: { inputTokens: 1000, outputTokens: 100 } });
    const done = tr.view({ provider: 'claude', model: 'claude-opus-5-5', remainingSteps: 0 }).forecast!;
    assert.equal(done.next, undefined);
    assert.deepEqual([done.remaining!.tokens, done.remaining!.outputTokens, done.remaining!.costUsd], [0, 0, 0]);
    assert.equal(done.total!.tokens, 1100);
    assert.ok(Math.abs(done.total!.costUsd! - c.costUsd!) < 1e-12, 'every call priced: the session cost');
    // A model with no price: the total has no dollars (the panel shows "—", not "$0").
    const cop = new TokenTracker();
    const k = cop.begin('recommend', 'R', { provider: 'copilot', modelId: 'auto' }, PROMPT);
    cop.end(k, { fromCache: false, usage: { inputTokens: 1000, outputTokens: 100, source: 'tokenizer' } });
    const f = cop.view({ provider: 'copilot', model: 'auto', remainingSteps: 0 }).forecast!;
    assert.equal(f.next, undefined);
    assert.equal(f.total!.costUsd, undefined);
    assert.equal(cop.view({ provider: 'copilot', model: 'auto', remainingSteps: 2 }).forecast!.total!.costUsd, undefined);
});

test('forecast: plan-first batches and repair calls do not size the next step', () => {
    const tr = new TokenTracker();
    tr.pricer = claudePricer();
    const step = tr.begin('recommend', 'Recommend S2', claude, PROMPT, { purpose: 'recommend' });
    tr.end(step, { fromCache: false, usage: { inputTokens: 10_000, outputTokens: 1500 } });
    const plan = tr.begin('recommend', 'Plan outline items 3, 4, 5', claude, PROMPT, { purpose: 'recommend-plan' });
    tr.end(plan, { fromCache: false, usage: { inputTokens: 30_000, outputTokens: 9000 } });
    const repair = tr.begin('recommend', 'Repair S2', claude, 'fix', { purpose: 'repair-step' });
    tr.end(repair, { fromCache: false, usage: { inputTokens: 800, outputTokens: 120 } });
    const f = tr.view({ provider: 'claude', model: 'claude-opus-5-5', remainingSteps: 3 }).forecast!;
    assert.deepEqual([f.next!.tokens, f.next!.outputTokens], [10_000, 1500]);
    assert.equal(tr.view().byKind.find(k => k.kind === 'recommend')!.requests, 3, 'they still count as spent');
});

const realPrices = (custom: Record<string, unknown> = {}) => (provider: string, model: string): PriceInfo => ({ price: resolvePrice(provider, model, custom), ttl: provider === 'claude-cli' ? '1h' : 'off' });

test('Claude Code: the cost it reports is shown, the short name is priced as the model that answered', () => {
    assert.equal(resolvePrice('claude-cli', 'sonnet')!.key, 'claude-sonnet-5-6', 'before the first call');
    assert.equal(resolvePrice('copilot', 'sonnet'), undefined, 'a short name means nothing to other engines');
    const tr = new TokenTracker();
    tr.pricer = realPrices();
    const cli = { provider: 'claude-cli', modelId: 'sonnet' };
    tr.end(tr.begin('recommend', 'S1', cli, 'x'.repeat(300)), { fromCache: false, usage: { inputTokens: 100, outputTokens: 10, costUsd: 0.02, model: 'claude-sonnet-5-5' } });
    const v = tr.view({ provider: 'claude-cli', model: 'sonnet', remainingSteps: 2 });
    assert.deepEqual([v.calls[0].costUsd, v.calls[0].priceBasis, v.calls[0].answeredBy], [0.02, 'reported', 'claude-sonnet-5-5']);
    assert.deepEqual([v.totals.costUsd, v.totals.unpricedCalls, v.byKind[0].costUsd], [0.02, 0, 0.02]);
    assert.deepEqual([v.forecast!.price!.key, v.forecast!.answeredBy, v.forecast!.reportedCost], ['claude-sonnet-5-5', 'claude-sonnet-5-5', true]);
    assert.ok(Math.abs(v.forecast!.remaining!.costUsd! - 0.04) < 1e-9 && Math.abs(v.forecast!.total!.costUsd! - 0.06) < 1e-9);
    // An older version without a cost: tokens at list price. The engineer's own price wins over everything.
    tr.end(tr.begin('judge', 'J', cli, 'x'), { fromCache: false, usage: { inputTokens: 1_000_000, outputTokens: 0 } });
    assert.equal(tr.view().calls[0].costUsd, 2);
    tr.pricer = realPrices({ sonnet: { input: 1, output: 1 } });
    tr.end(tr.begin('judge', 'J', cli, 'x'), { fromCache: false, usage: { inputTokens: 1_000_000, outputTokens: 0, costUsd: 9, model: 'claude-sonnet-5-5' } });
    assert.deepEqual([tr.view().calls[0].costUsd, tr.view().calls[0].priceBasis], [1, 'custom']);
});

test('IBM Bob: no model and no price, but the cost it reports, in the forecast too', () => {
    const tr = new TokenTracker();
    tr.pricer = realPrices();
    const bob = { provider: 'bob', modelId: 'auto' };
    for (const costUsd of [0.1, 0.3]) { tr.end(tr.begin('recommend', 'S', bob, 'x'), { fromCache: false, usage: { inputTokens: 100, outputTokens: 10, costUsd } }); }
    const v = tr.view({ provider: 'bob', model: 'auto', remainingSteps: 1 });
    assert.ok(Math.abs(v.totals.costUsd - 0.4) < 1e-9 && v.totals.unpricedCalls === 0);
    assert.ok(Math.abs(v.forecast!.next!.costUsd! - 0.2) < 1e-9 && Math.abs(v.forecast!.total!.costUsd! - 0.6) < 1e-9);
    tr.end(tr.begin('recommend', 'S', bob, 'x'), { fromCache: false, usage: { inputTokens: 100, outputTokens: 10 } });
    assert.deepEqual([tr.view().calls[0].costUsd, tr.view().totals.unpricedCalls], [undefined, 1], 'nothing reported: nothing made up');
});

test('calls recorded without a price get one when it is known, once', () => {
    const old = new TokenTracker();
    const cli = { provider: 'claude-cli', modelId: 'sonnet' };
    for (let i = 0; i < 2; i++) { old.end(old.begin('judge', 'J', cli, 'x'), { fromCache: false, usage: { inputTokens: 500_000, outputTokens: 0 } }); }
    old.end(old.begin('judge', 'J', { provider: 'bob', modelId: 'auto' }, 'x'), { fromCache: false, usage: { inputTokens: 5, outputTokens: 1 } });
    assert.equal(old.view().totals.unpricedCalls, 3);
    const tr = new TokenTracker();
    tr.restore(JSON.parse(JSON.stringify(old.snapshot())));
    tr.pricer = realPrices();
    tr.priceOpenCalls();
    tr.priceOpenCalls();
    const v = tr.view();
    assert.deepEqual([v.totals.costUsd, v.totals.unpricedCalls, v.byKind[0].costUsd], [2, 1, 2]);
});

test('usage of an answer and its repair: tokens add up, a cost only when both have one', () => {
    const a = addUsage(undefined, { inputTokens: 10, costUsd: 0.1, model: 'm1' });
    assert.deepEqual([a.inputTokens, a.costUsd, a.model, a.source], [10, 0.1, 'm1', 'provider']);
    assert.ok(Math.abs(addUsage(a, { inputTokens: 5, costUsd: 0.2 }).costUsd! - 0.3) < 1e-9);
    assert.equal(addUsage(a, { inputTokens: 5 }).costUsd, undefined);
});

test('a judge prompt is split at its own headings', () => {
    const p = buildJudgePrompt('llm', { lib: lib(), workflowName: 'PL_Order', workflowJson: '{"definition":{}}', lldText: '# 1 Limits\nTrigger concurrency: 10.', issues: [], language: 'English', budgetChars: 60_000, answers: [{ id: 'Q1', question: 'Timeout?', answer: 'PT1M' }] });
    const s = promptSections(p, 1000);
    for (const id of ['core', 'governance', 'output', 'questions', 'workflowJson']) { assert.ok(s.some(x => x.id === id), id); }
    assert.ok(s.some(x => x.title === 'Judge rubric') && !s.some(x => x.id === 'whole'));
    assert.equal(s.reduce((n, x) => n + x.chars, 0), p.length);
});
