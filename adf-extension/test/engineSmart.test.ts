/**
 * Engine options of the smart builder: reasoning effort per kind of call, the user-only routine
 * model, schema-enforced answers, and the JSON repair chain (local fix → small repair call with a
 * size guard → the full retry, as before).
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { __test } from './mocks/vscode';
import { CLAUDE_MODEL_JSON, anthropicSse, json, sse, stubFetch } from './helpers';
import { ClaudeBackend, GeminiBackend } from '../src/ai/backends';
import { completeJsonCached, effortFor, routineModelFor, type CallOptions, type LlmClient } from '../src/ai/engine';
import { promptText } from '../src/ai/prompt';
import { RECOMMEND_SCHEMA } from '../src/ai/structured';

interface Sent { prompt: string; call?: CallOptions }

/** A model that returns the given answers in order and records what it was sent. */
function fake(answers: string[], over: Partial<LlmClient> = {}): LlmClient & { calls: Sent[] } {
    const calls: Sent[] = [];
    return {
        provider: 'claude', modelId: 'claude-test', label: 'Claude test', budgetChars: 100_000, cachesPrefix: true,
        canRead: () => undefined, describe: async () => '',
        ...over,
        calls,
        async complete(prompt, _token, _json, onUsage, call) {
            calls.push({ prompt: promptText(prompt), call });
            onUsage?.({ inputTokens: 100, outputTokens: 20, source: 'provider' });
            const a = answers.shift();
            if (a === undefined) { throw new Error('unexpected call'); }
            return a;
        },
    };
}

test('effort: auto keeps design calls at high, the judge at medium, repair always low; an explicit setting applies', () => {
    assert.equal(effortFor('analyze', 'auto'), 'high');
    assert.equal(effortFor('recommend', 'auto'), 'high');
    assert.equal(effortFor('learning', 'auto'), 'high');
    assert.equal(effortFor('judge', 'auto'), 'medium');
    assert.equal(effortFor('repair', 'max'), 'low');
    assert.equal(effortFor('judge', 'xhigh'), 'xhigh');
    assert.equal(effortFor('chat', 'nonsense'), 'high');
    __test.config.set('ai.effort', 'medium');
    try { assert.equal(effortFor('analyze'), 'medium'); } finally { __test.config.delete('ai.effort'); }
    assert.equal(effortFor('analyze'), 'high', 'default: auto');
});

test('routine model: a workspace value is ignored (a repository must not switch the engineer\'s key to another model)', () => {
    __test.config.set('ai.routineModel', { claude: 'claude-haiku-5-5' });
    try { assert.equal(routineModelFor('claude'), undefined); } finally { __test.config.delete('ai.routineModel'); }
});

test('JSON answers: a near-JSON answer is fixed locally, at no cost', async () => {
    const c = fake(['```json\n{"a": True, "b": None}\n```']);
    const r = await completeJsonCached(c, 'PROMPT');
    assert.deepEqual([r.value, r.repaired, c.calls.length], [{ a: true, b: null }, 'local', 1]);
});

test('JSON answers: a broken answer is fixed by the small repair call (routine model, low effort) when the fix keeps its size', async () => {
    const main = fake(['{"a": 1 "b": 2}']);
    const repair = fake(['{"a": 1, "b": 2}'], { modelId: 'claude-routine-test' });
    const r = await completeJsonCached(main, 'SECRET-LLD-TEXT\n=== OUTPUT ===\n{"a": <number>, "b": <number>}', undefined, { repairClient: repair });
    assert.deepEqual([r.value, r.repaired, main.calls.length, repair.calls.length], [{ a: 1, b: 2 }, 'call', 1, 1]);
    assert.equal(repair.calls[0].call?.effort, 'low');
    assert.ok(repair.calls[0].prompt.includes('{"a": 1 "b": 2}') && repair.calls[0].prompt.includes('"a": <number>'), 'the answer and its contract');
    assert.ok(!repair.calls[0].prompt.includes('SECRET-LLD-TEXT'), 'none of the original prompt');
    assert.equal(r.usage?.inputTokens, 200, 'usage of both calls');
});

test('JSON answers: a "repair" that rewrites the content is discarded, and the full retry follows', async () => {
    const main = fake(['{"a": 1 "b": 2}', '{"a": 1, "b": 2}']);
    const repair = fake(['{"a": 1, "b": 2, "c": "a much longer rewritten answer that is not a syntax fix at all"}']);
    const r = await completeJsonCached(main, 'PROMPT', undefined, { repairClient: repair });
    assert.deepEqual([r.value, r.repaired, main.calls.length, repair.calls.length], [{ a: 1, b: 2 }, 'retry', 2, 1]);
    assert.match(main.calls[1].prompt, /Your previous answer was not a valid JSON object\. Return ONLY/);
});

test('JSON answers: a cut-off answer is never repaired or closed — asked again, shorter', async () => {
    const main = fake(['{"a": [1, 2', '{"a": [1, 2]}']);
    const repair = fake([]);
    const r = await completeJsonCached(main, 'PROMPT', undefined, { repairClient: repair });
    assert.deepEqual([r.value, r.repaired, repair.calls.length], [{ a: [1, 2] }, 'retry', 0]);
    assert.match(main.calls[1].prompt, /it stopped before the end/);
});

test('JSON answers: a schema goes only to engines that enforce one, with its note after the cached prefix; the setting turns it off', async () => {
    const answer = JSON.stringify({ done: false, doneReason: '', notes: '', noneFits: { reason: '', need: '' }, recommendations: [] });
    const c = fake([answer, answer], { schemas: true });
    const r = await completeJsonCached(c, { stable: 'STABLE PREFIX ', dynamic: 'STEP' }, undefined, { schema: RECOMMEND_SCHEMA, structuredKind: 'recommend', effort: 'high' });
    assert.equal(c.calls[0].call?.schema, RECOMMEND_SCHEMA);
    assert.equal(c.calls[0].call?.effort, 'high');
    assert.match(c.calls[0].prompt, /^STABLE PREFIX STEP\n\nThe answer format is enforced/);
    assert.deepEqual(r.value, { done: false, recommendations: [] }, 'back in the prompt\'s shape');
    __test.config.set('ai.structuredOutput', false);
    try {
        await completeJsonCached(c, 'PROMPT', undefined, { schema: RECOMMEND_SCHEMA });
        assert.equal(c.calls[1].call?.schema, undefined);
        assert.ok(!c.calls[1].prompt.includes('The answer format is enforced'));
    } finally { __test.config.delete('ai.structuredOutput'); }
    const plain = fake([answer], { schemas: false });
    await completeJsonCached(plain, 'PROMPT', undefined, { schema: RECOMMEND_SCHEMA });
    assert.equal(plain.calls[0].call?.schema, undefined, 'Copilot and other engines keep the prompt\'s JSON contract');
});

// ── Engines that refuse the schema: asked again without it, never a failed step ──

const SMALL_SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };

test('Claude: the schema rides in output_config with the effort; a 400 about the schema is asked again without it, then not sent again', async () => {
    const s = stubFetch(r => {
        if (r.url.includes('/v1/models/')) { return json(CLAUDE_MODEL_JSON); }
        if (r.body?.output_config?.format) {
            return json({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format.schema: too many properties' } }, 400);
        }
        return sse(anthropicSse('{"ok":true}'));
    });
    const claude = new ClaudeBackend(s.fetch);
    const sent = () => s.calls.filter(c => c.url.includes('/v1/messages')).map(c => c.body.output_config);
    assert.equal(await claude.complete('PROMPT', { apiKey: 'k' }, 'claude-opus-5-5', { schema: SMALL_SCHEMA, effort: 'low' }), '{"ok":true}');
    assert.deepEqual(sent(), [{ effort: 'low', format: { type: 'json_schema', schema: SMALL_SCHEMA } }, { effort: 'low' }]);
    await claude.complete('PROMPT', { apiKey: 'k' }, 'claude-opus-5-5', { schema: SMALL_SCHEMA });
    assert.deepEqual(sent()[2], { effort: 'high' }, 'remembered for this model; effort defaults to high');
});

test('Claude: a 400 that is not about the schema is reported, not retried', async () => {
    const s = stubFetch(r => r.url.includes('/v1/models/')
        ? json(CLAUDE_MODEL_JSON)
        : json({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 1200000 tokens > 1000000 maximum' } }, 400));
    await assert.rejects(new ClaudeBackend(s.fetch).complete('PROMPT', { apiKey: 'k' }, 'claude-opus-5-5', { schema: SMALL_SCHEMA }), /prompt is too long/);
    assert.equal(s.calls.filter(c => c.url.includes('/v1/messages')).length, 1);
});

test('Gemini: responseSchema with JSON mode; a 400 about the schema is asked again in JSON mode only, then not sent again', async () => {
    const s = stubFetch(r => r.body?.generationConfig?.responseSchema
        ? json({ error: { code: 400, message: 'Invalid JSON payload received. Unknown name "foo" at \'generation_config.response_schema\'' } }, 400)
        : json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }] }));
    const gemini = new GeminiBackend(s.fetch);
    assert.equal(await gemini.complete('PROMPT', { apiKey: 'k' }, 'gemini-2.5-flash', { json: true, schema: SMALL_SCHEMA }), '{"ok":true}');
    assert.equal(s.calls.length, 2);
    assert.ok(s.calls[0].body.generationConfig.responseSchema, 'first ask: with the schema');
    assert.deepEqual([s.calls[1].body.generationConfig.responseSchema, s.calls[1].body.generationConfig.responseMimeType], [undefined, 'application/json']);
    await gemini.complete('PROMPT', { apiKey: 'k' }, 'gemini-2.5-flash', { json: true, schema: SMALL_SCHEMA });
    assert.equal(s.calls.length, 3);
    assert.equal(s.calls[2].body.generationConfig.responseSchema, undefined, 'remembered for this model');
});
