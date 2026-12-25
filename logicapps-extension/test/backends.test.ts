import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { ClaudeBackend, GeminiBackend, WatsonxBackend, sanitizeError } from '../src/ai/backends';
import { anthropicSse, stubFetch, json, sse, CLAUDE_MODEL_JSON } from './helpers';

function claudeRoute(reply: () => Response) {
    return stubFetch(r => {
        if (r.url.includes('/v1/models/')) { return json(CLAUDE_MODEL_JSON); }
        if (r.url.includes('/v1/models')) { return json({ data: [CLAUDE_MODEL_JSON, { ...CLAUDE_MODEL_JSON, id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-haiku-5-5' }); }
        if (r.url.includes('/v1/messages')) { return reply(); }
        return json({ error: 'unexpected ' + r.url }, 404);
    });
}

test('Claude: streams with adaptive thinking, high effort and server-side fallbacks', async () => {
    const s = claudeRoute(() => sse(anthropicSse('{"ok":true}')));
    const b = new ClaudeBackend(s.fetch);
    const text = await b.complete('hello', { apiKey: 'sk-ant-test' }, 'claude-opus-5-5');
    assert.equal(text, '{"ok":true}');
    const msg = s.calls.find(c => c.url.includes('/v1/messages'))!;
    assert.equal(msg.body.model, 'claude-opus-5-5');
    assert.equal(msg.body.max_tokens, 64000);
    assert.equal(msg.body.stream, true);
    assert.deepEqual(msg.body.thinking, { type: 'adaptive' });
    assert.deepEqual(msg.body.output_config, { effort: 'high' });
    assert.equal(msg.body.fallbacks, 'default');
    assert.match(msg.headers['anthropic-beta'] ?? '', /server-side-fallback-2026-07-01/);
    // SDK 1.x sends the key as a bearer credential (older SDKs used x-api-key).
    assert.ok(msg.headers['x-api-key'] === 'sk-ant-test' || msg.headers.authorization === 'Bearer sk-ant-test');
});

test('Claude: models list carries display names and context windows', async () => {
    const s = claudeRoute(() => sse(anthropicSse('x')));
    const models = await new ClaudeBackend(s.fetch).listModels({ apiKey: 'sk-ant-test' });
    assert.deepEqual(models.map(m => m.id), ['claude-opus-5-5', 'claude-haiku-5-5']);
    assert.equal(models[0].label, 'Claude Opus 5.5');
    assert.equal(models[0].maxInputTokens, 1_000_000);
});

test('Claude: a refusal becomes a clear error with its category', async () => {
    const s = claudeRoute(() => sse(anthropicSse('', { stopReason: 'refusal', category: 'cyber' })));
    await assert.rejects(new ClaudeBackend(s.fetch).complete('x', { apiKey: 'k' }, 'claude-opus-5-5'), /declined this request \(cyber\)/);
});

test('Claude: a rejected key is reported without leaking it', async () => {
    const s = stubFetch(() => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401));
    const r = await new ClaudeBackend(s.fetch).validate({ apiKey: 'sk-ant-secret' });
    assert.equal(r.ok, false);
    assert.match(r.error!, /rejected \(401\)/);
    assert.doesNotMatch(r.error!, /sk-ant-secret/);
});

test('Claude: cancellation aborts the request', async () => {
    const s = claudeRoute(() => sse(anthropicSse('late')));
    const ctl = new AbortController();
    ctl.abort();
    await assert.rejects(new ClaudeBackend(s.fetch).complete('x', { apiKey: 'k' }, 'claude-opus-5-5', { signal: ctl.signal }), /Cancelled/);
});

test('Gemini: lists generateContent models and asks for JSON output', async () => {
    const s = stubFetch(r => {
        if (r.method === 'GET') {
            return json({ models: [
                { name: 'models/gemini-3-flash', displayName: 'Gemini 3 Flash', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] },
                { name: 'models/text-embedding-9', supportedGenerationMethods: ['embedContent'] },
            ] });
        }
        return json({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }] });
    });
    const g = new GeminiBackend(s.fetch);
    const models = await g.listModels({ apiKey: 'AIzaTest' });
    assert.deepEqual(models.map(m => m.id), ['gemini-3-flash']);
    assert.equal(await g.complete('p', { apiKey: 'AIzaTest' }, 'gemini-3-flash', { json: true }), '{"a":1}');
    const post = s.calls.find(c => c.method === 'POST')!;
    assert.match(post.url, /gemini-3-flash:generateContent$/);
    assert.equal(post.body.generationConfig.responseMimeType, 'application/json');
    assert.equal(post.headers['x-goog-api-key'], 'AIzaTest');
});

test('Gemini: continues after MAX_TOKENS', async () => {
    let n = 0;
    const s = stubFetch(() => json({ candidates: [{ content: { parts: [{ text: n++ === 0 ? '{"a":' : '1}' }] }, finishReason: n === 1 ? 'MAX_TOKENS' : 'STOP' }] }));
    assert.equal(await new GeminiBackend(s.fetch).complete('p', { apiKey: 'k' }, 'gemini-3-flash'), '{"a":1}');
    assert.equal(s.calls.length, 2);
});

test('watsonx: IAM token exchange, project-scoped generation, region whitelist', async () => {
    const s = stubFetch(r => {
        if (r.url.startsWith('https://iam.cloud.ibm.com')) { return json({ access_token: 'tok', expires_in: 3600 }); }
        return json({ results: [{ generated_text: '{"b":2}', stop_reason: 'eos_token' }] });
    });
    const w = new WatsonxBackend(s.fetch);
    await assert.rejects(w.complete('p', { apiKey: 'k' }, 'ibm/granite-4-instruct'), /Project ID is required/);
    const out = await w.complete('p', { apiKey: 'k', projectId: 'proj-1', region: 'evil.example.com' }, 'ibm/granite-4-instruct');
    assert.equal(out, '{"b":2}');
    const gen = s.calls.find(c => c.url.includes('/ml/v1/text/generation'))!;
    assert.match(gen.url, /^https:\/\/us-south\.ml\.cloud\.ibm\.com\//);
    assert.equal(gen.body.project_id, 'proj-1');
    assert.equal(gen.headers.authorization, 'Bearer tok');
});

test('error text never carries keys or long ids', () => {
    assert.equal(sanitizeError('bad key sk-ant-abc123 for models/gemini-x id 0123456789abcdef0123456789abcdef'), 'bad key [key] for model id ID');
});
