/**
 * Token saver: stable/dynamic prompt split (provider prompt caching), LLD section retrieval,
 * LLD-first skill routing, the local response cache and provider usage reporting.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { lib, stubFetch, json, sse, anthropicSse, CLAUDE_MODEL_JSON } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { buildRecommendPrompt, parseAnalysis, parseRecommendations, type RecommendContext } from '../src/ai/prompts';
import { promptText, appendToPrompt, type Prompt, type PromptInput, type CallUsage } from '../src/ai/prompt';
import { splitSections, selectSections, sectionMap, sectionNumbers, sectionBudget, sectionsAskedFor, chooseLldMode, SMALL_DOCS_CHARS, SMALL_DOCS_UNCACHED_CHARS } from '../src/ai/lldContext';
import { buildJudgePrompt, judgeLldText, JUDGE_LLD_CHARS } from '../src/learning/judge';
import { routeSkills, stepExtraSkills, GOVERNANCE_SKILLS } from '../src/ai/skillRouter';
import { ResponseCache } from '../src/ai/responseCache';
import { ClaudeBackend, GeminiBackend, claudeContent } from '../src/ai/backends';
import { completeJsonCached, describeUsage, type LlmClient } from '../src/ai/engine';

const SMALL_LLD = `# LLD — Invoice queue to partner API
## 4 Data flow
1. Receive the invoice from Service Bus queue (setting Invoice-SourceQueue), peek-lock.
2. POST the invoice to the partner API (Invoice-ApiBaseUrl), retry 3 times.
3. Complete the message; on failure dead-letter it and terminate.`;

/** A large LLD: 24 filler sections plus the one the HTTP step implements (7). */
function bigLld(): string {
    const filler = (i: number) => `## ${i}. Filler topic ${i}\n${Array.from({ length: 40 }, (_, k) => `Paragraph ${k} about warehouse pallets, forklift rota ${i}-${k} and canteen menus.`).join('\n')}`;
    const parts = ['# LLD — Invoice to partner'];
    for (let i = 1; i <= 25; i++) {
        parts.push(i === 7
            ? '## 7. Partner API call\nPOST each invoice to the partner billing endpoint Invoice-ApiBaseUrl path /invoices with header X-Partner-Key from Key Vault. Retry 3 times, fixed interval PT10S. HTTP 409 means duplicate: log and complete.'
            : filler(i));
    }
    return parts.join('\n\n');
}

function analysisFor(stepRef: string) {
    return {
        summary: 'Invoices from a Service Bus queue to the partner billing API.', profile: 'A',
        workflows: [{
            name: 'wf-SolacetoPartner-Invoice',
            trigger: { title: 'Peek-lock queue', lldRef: '4 step 1', candidates: ['trigger.serviceBus.queue.peekLock'] },
            steps: [
                { id: '2', title: 'POST invoice to partner', lldRef: stepRef, container: 'Try', candidates: ['action.http'], notes: 'Invoice-ApiBaseUrl /invoices, retry 3' },
                { id: '3', title: 'Complete the message', lldRef: '4 step 3', container: 'Try', candidates: ['op.serviceBus.completeQueueMessageV2'] },
            ],
        }],
        openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Partner API path?' }, { id: 'Q2', severity: 'MINOR', question: 'Action title casing?' }],
        appSettings: ['Invoice-ApiBaseUrl'], connections: ['connection.serviceBus'],
    };
}

function session(lld: string, stepRef = '4 step 2'): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', lld, undefined, []);
    s.setAnalysis(parseAnalysis(analysisFor(stepRef), lib(), 'test-model'));
    s.startBuilding(lib(), 0);
    return s;
}

function ctxOf(s: BuilderSession, over: Partial<RecommendContext> = {}): RecommendContext {
    const d = s.data;
    const bc = s.buildContext(lib());
    return {
        lib: lib(), docs: s.promptDocs(), profile: s.effectiveProfile(), workflowName: d.settings.workflowName,
        workflowJson: JSON.stringify({ definition: d.workflow.definition, kind: d.workflow.kind }),
        hasTrigger: false, containers: s.containers(), cursor: d.cursor, outline: s.outline,
        openQuestions: d.analysis?.openQuestions ?? [], decisions: d.decisions, candidateIds: s.candidateIds(lib()), budgetChars: 300_000,
        routedSkills: bc.routed.map(r => r.name), lldMode: 'full', sections: bc.sections, analysis: d.analysis,
        ...over,
    };
}

function acceptTrigger(s: BuilderSession): void {
    const peek = lib().codeViewObject('trigger.serviceBus.queue.peekLock')!;
    const raw = parseRecommendations({ recommendations: [{ kind: 'trigger', name: peek.name, catalogId: 'trigger.serviceBus.queue.peekLock', stepRef: 'TRIGGER', definition: peek.value }] }).items;
    s.setPending({ requestId: 'r1', recommendations: s.normalizeRecommendations(lib(), raw, 'r1'), done: false, source: 'builder', at: 0 });
    s.accept(0);
}

// ── Prompt split ─────────────────────────────────────────────────────────────

test('stable prefix is byte-identical across steps; only the per-step part changes', () => {
    const s = session(SMALL_LLD);
    const p1 = buildRecommendPrompt(ctxOf(s));
    acceptTrigger(s);
    const p2 = buildRecommendPrompt(ctxOf(s, { hasTrigger: true }));
    assert.equal(p1.stable, p2.stable, 'the cached prefix must not change between steps');
    assert.notEqual(p1.dynamic, p2.dynamic);
    // Anti-hallucination content is in every request.
    for (const p of [p1, p2]) {
        assert.match(p.stable, /GRD-\d+ \[must/);
        assert.match(p.stable, /Never invent operationIds/);
        assert.match(p.stable, /CATALOG IDS you may cite/);
        assert.match(p.stable, /=== OUTPUT ===/);
        assert.match(p.dynamic, /CATALOG ENTRIES — exact shapes to copy \(codeView\)/);
        assert.match(p.dynamic, /=== NOW ===/);
    }
    assert.match(p1.dynamic, /next step IS the trigger/);
    assert.doesNotMatch(p2.dynamic, /next step IS the trigger/);
    // Whole small LLD in the stable prefix; per-step shapes, workflow JSON and feedback are not.
    assert.match(p1.stable, /DOCUMENTS \(sensitive values protected\)[\s\S]*Invoice-SourceQueue/);
    assert.doesNotMatch(p1.stable, /CURRENT wf-/);
    assert.match(p2.dynamic, /CURRENT wf-SolacetoPartner-Invoice\/workflow\.json/);
});

test('mechanical cuts: compact catalog JSON, no governance duplicates, MINOR questions summarized', () => {
    const s = session(SMALL_LLD);
    const p = buildRecommendPrompt(ctxOf(s));
    const entries = /=== CATALOG ENTRIES[^\n]*\n(.*)\n/.exec(p.dynamic)![1];
    assert.ok(entries.startsWith('[{"id":'), 'catalog entries are compact JSON');
    assert.doesNotMatch(p.dynamic, /### Skill standards-project/, 'governance skills are not repeated as topic skills');
    assert.equal(p.stable.split('### Skill standards-project').length, 2, 'standards-project appears once');
    assert.match(p.dynamic, /Q1 \[MAJOR\] Partner API path\?/);
    assert.doesNotMatch(p.dynamic, /Action title casing/);
    assert.match(p.dynamic, /1 MINOR cosmetic question not listed/);
});

test('relevant LLD mode: section map in the prefix, the step\'s own section quoted per step, far fewer characters', () => {
    const s = session(bigLld(), '7');
    acceptTrigger(s);
    const full = buildRecommendPrompt(ctxOf(s, { hasTrigger: true, lldMode: 'full' }));
    const rel = buildRecommendPrompt(ctxOf(s, { hasTrigger: true, lldMode: 'relevant' }));
    assert.match(rel.stable, /LLD MAP[\s\S]*7\. Partner API call/);
    assert.match(rel.stable, /LLD DIGEST[\s\S]*App settings the LLD implies: Invoice-ApiBaseUrl/);
    assert.match(rel.stable, /never guessed/);
    assert.match(rel.dynamic, /LLD SECTIONS FOR THIS STEP[\s\S]*X-Partner-Key from Key Vault/);
    assert.doesNotMatch(rel.stable, /canteen menus/, 'filler sections are not sent whole');
    const fullChars = promptText(full).length;
    const relChars = promptText(rel).length;
    assert.ok(relChars < fullChars * 0.6, `relevant ${relChars} vs full ${fullChars}`);
});

test('LLD mode: auto sends small or provider-cached documents whole, large ones by section', () => {
    assert.equal(chooseLldMode('auto', SMALL_DOCS_CHARS, true, true), 'full');
    assert.equal(chooseLldMode('auto', SMALL_DOCS_UNCACHED_CHARS, false, true), 'full');
    assert.equal(chooseLldMode('auto', SMALL_DOCS_UNCACHED_CHARS + 1, false, true), 'relevant', 'no cache: the documents would be paid on every call');
    assert.deepEqual([sectionBudget(true), sectionBudget(false), sectionBudget(false, 3), sectionBudget(false, 20)], [18_000, 8_000, 11_000, 18_000]);
    assert.equal(chooseLldMode('auto', 200_000, true, true), 'full', 'Claude caches the prefix: the whole LLD is cheaper than fresh excerpts');
    assert.equal(chooseLldMode('relevant', 1_000, true, true), 'relevant');
    assert.equal(chooseLldMode('relevant', 200_000, false, false), 'full', 'no outline: the steps come from the whole LLD');
    assert.equal(chooseLldMode('full', 200_000, false, true), 'full');
    assert.equal(chooseLldMode('auto', 200_000, true, true, 120_000), 'relevant', 'too large to send whole even with caching: sections lose nothing');
    assert.equal(chooseLldMode('auto', 100_000, true, true, 120_000), 'full');
});

// ── Sections ─────────────────────────────────────────────────────────────────

test('sections follow headings with breadcrumbs; long sections are chunked', () => {
    const text = `# Title\nintro\n## 4 Data flow\nflow text\n### 4.2 Mapping\nmap text\n## 5 Errors\n${'error line\n'.repeat(1200)}`;
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text }], 3000);
    assert.equal(secs[0].path, 'Title');
    assert.equal(secs[1].path, '4 Data flow');
    assert.equal(secs[2].path, '4 Data flow › 4.2 Mapping');
    const errs = secs.filter(x => x.path === '5 Errors');
    assert.ok(errs.length > 1 && errs.every(x => x.text.length <= 3000 + 40), 'chunked');
    assert.match(errs[1].text, /^## 5 Errors \(continued\)/);
    assert.match(sectionMap(secs), /- lld\.md › 4 Data flow › 4\.2 Mapping \(\d+ chars\)/);
    assert.equal(sectionMap(secs).split('5 Errors').length, 2, 'chunks are one map line');
});

test('section selection: lldRef wins, then vocabulary; output is in document order and within budget', () => {
    assert.deepEqual(sectionNumbers('4 step 2'), ['4']);
    assert.deepEqual(sectionNumbers('Section 4.2.1 mapping'), ['4.2.1']);
    assert.deepEqual(sectionNumbers('4.2 Mapping'), ['4.2']);
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text: bigLld() }]);
    const byRef = selectSections(secs, { lldRef: '7', text: 'something unrelated' }, 5_000);
    assert.deepEqual(byRef.map(x => x.path), ['7. Partner API call'], 'only the referenced section');
    // Output is in document order, so the title section (it says "partner" too) may come first.
    const byWords = selectSections(secs, { text: 'X-Partner-Key partner billing endpoint' }, 5_000).map(x => x.path);
    assert.ok(byWords.includes('7. Partner API call'), byWords.join(' | '));
    assert.ok(!byWords.some(p => p.includes('Filler')), byWords.join(' | '));
    const many = selectSections(secs, { text: 'warehouse pallets forklift' }, 9_000);
    assert.ok(many.reduce((n, x) => n + x.text.length, 0) <= 9_000);
    assert.deepEqual(many.map(x => x.order), [...many.map(x => x.order)].sort((a, b) => a - b));
});

// ── Skill routing ────────────────────────────────────────────────────────────

test('skills are routed from the LLD and the outline, deterministically, without governance duplicates', () => {
    const s = session(SMALL_LLD);
    const a = s.data.analysis;
    const r1 = routeSkills(lib(), SMALL_LLD, a).map(x => x.name);
    const r2 = routeSkills(lib(), SMALL_LLD, a).map(x => x.name);
    assert.deepEqual(r1, r2);
    assert.ok(r1.length > 0 && r1.length <= 6, r1.join(','));
    assert.ok(r1.includes('logicapps-error-handling'), 'every workflow gets the failure-path skill');
    assert.ok(r1.every(n => !GOVERNANCE_SKILLS.has(n) && lib().getSkill(n)), r1.join(','));
    assert.ok(r1.some(n => ['logicapps-http-api', 'logicapps-actions-connector', 'logicapps-expressions'].includes(n)), r1.join(','));
    // A Liquid LLD routes the Liquid skill even before any analysis.
    const liquid = routeSkills(lib(), 'Map the order with a Liquid template. Liquid map OrderToSap.liquid. Use liquid filters.', undefined).map(x => x.name);
    assert.ok(liquid.includes('logicapps-transform-liquid'), liquid.join(','));
    // Per-step extras never repeat routed or governance skills.
    const extras = stepExtraSkills(lib(), ['trigger.serviceBus.queue.peekLock', 'action.http'], r1, 2);
    assert.ok(extras.every(x => !r1.includes(x) && !GOVERNANCE_SKILLS.has(x)), extras.join(','));
});

test('build context is computed once per documents + analysis and recomputed when they change', () => {
    const s = session(SMALL_LLD);
    assert.equal(s.buildContext(lib()).fresh, true);
    assert.equal(s.buildContext(lib()).fresh, false);
    s.addDocument('map.csv', 'source,target\nInvoiceId,id', undefined, []);
    assert.equal(s.buildContext(lib()).fresh, true);
});

// ── Provider prompt caching ──────────────────────────────────────────────────

test('Claude content: cache breakpoint after the stable prefix; strings and "off" are unchanged', () => {
    const p: Prompt = { stable: 'RULES', dynamic: 'STEP' };
    assert.deepEqual(claudeContent(p, '1h'), [{ type: 'text', text: 'RULES', cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: 'STEP' }]);
    assert.deepEqual(claudeContent(p, '5m'), [{ type: 'text', text: 'RULES', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'STEP' }]);
    assert.equal(claudeContent(p, 'off'), 'RULESSTEP');
    assert.equal(claudeContent('plain', '1h'), 'plain');
    assert.deepEqual(claudeContent({ stable: 'RULES', dynamic: '' }, '1h'), [{ type: 'text', text: 'RULES', cache_control: { type: 'ephemeral', ttl: '1h' } }]);
    assert.deepEqual(appendToPrompt(p, ' retry'), { stable: 'RULES', dynamic: 'STEP retry' });
});

test('Claude: sends the cache marker and reports cache reads and writes', async () => {
    const s = stubFetch(r => {
        if (r.url.includes('/v1/models/')) { return json(CLAUDE_MODEL_JSON); }
        return sse(anthropicSse('{"ok":true}', { usage: { input_tokens: 120, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 } }));
    });
    let usage: CallUsage | undefined;
    await new ClaudeBackend(s.fetch).complete({ stable: 'S'.repeat(50), dynamic: 'D' }, { apiKey: 'k' }, 'claude-opus-5-5', { cacheTtl: '1h', onUsage: u => { usage = u; } });
    const body = s.calls.find(c => c.url.includes('/v1/messages'))!.body;
    assert.deepEqual(body.messages[0].content[0].cache_control, { type: 'ephemeral', ttl: '1h' });
    assert.equal(usage?.cacheReadTokens, 9000);
    assert.equal(usage?.inputTokens, 120);
    assert.match(describeUsage({ fromCache: false, usage }, 0), /cache read 9,000 = 99%/);
});

test('Gemini: stable prefix first, implicit cache hits reported separately', async () => {
    const s = stubFetch(() => json({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5000, cachedContentTokenCount: 4000, candidatesTokenCount: 30 } }));
    let usage: CallUsage | undefined;
    await new GeminiBackend(s.fetch).complete({ stable: 'RULES ', dynamic: 'STEP' }, { apiKey: 'k' }, 'gemini-2.5-flash', { json: true, onUsage: u => { usage = u; } });
    assert.equal(s.calls[0].body.contents[0].parts[0].text, 'RULES STEP');
    assert.deepEqual(usage, { inputTokens: 1000, outputTokens: 30, cacheReadTokens: 4000, cacheWriteTokens: 0 });
});

// ── Local response cache ─────────────────────────────────────────────────────

function fakeClient(replies: string[]): LlmClient & { prompts: PromptInput[] } {
    const prompts: PromptInput[] = [];
    return {
        provider: 'copilot', modelId: 'gpt-test', label: 'test', budgetChars: 100_000, cachesPrefix: false, prompts,
        complete: async (p: PromptInput) => { prompts.push(p); return replies.shift() ?? '{"late":true}'; },
        canRead: () => undefined,
        describe: async () => '',
    };
}

test('response cache: an identical prompt to the same model is answered locally (Copilot included)', async () => {
    const cache = new ResponseCache(undefined);
    const client = fakeClient(['{"n":1}', '{"n":2}']);
    const p: Prompt = { stable: 'RULES', dynamic: 'STEP 1' };
    const a = await completeJsonCached(client, p, undefined, { cache, kind: 'recommend' });
    const b = await completeJsonCached(client, p, undefined, { cache, kind: 'recommend' });
    assert.deepEqual([a.value, a.fromCache], [{ n: 1 }, false]);
    assert.deepEqual([b.value, b.fromCache], [{ n: 1 }, true]);
    assert.equal(client.prompts.length, 1, 'the second call sent nothing');
    const c = await completeJsonCached(client, { stable: 'RULES', dynamic: 'STEP 2' }, undefined, { cache, kind: 'recommend' });
    assert.deepEqual([c.value, c.fromCache], [{ n: 2 }, false], 'any change in the prompt asks the model');
    const other = { ...fakeClient(['{"n":3}']), modelId: 'other-model' };
    assert.equal((await completeJsonCached(other, p, undefined, { cache, kind: 'recommend' })).fromCache, false, 'another model asks again');
    assert.equal(cache.stats().hits, 1);
    assert.match(describeUsage(b, 3000), /no request sent \(~1,000 prompt tokens saved\)/);
});

test('response cache: an unusable answer is not stored, so asking again goes to the model', async () => {
    const cache = new ResponseCache(undefined);
    const client = fakeClient(['{"recommendations":[]}', '{"recommendations":[{"kind":"action","name":"A","definition":{"type":"Compose","inputs":1}}]}']);
    const p: Prompt = { stable: 'RULES', dynamic: 'STEP' };
    const usable = (v: unknown) => { const r = parseRecommendations(v); return r.done || r.items.length > 0; };
    const a = await completeJsonCached(client, p, undefined, { cache, kind: 'recommend', cacheIf: usable });
    assert.equal(a.fromCache, false);
    const b = await completeJsonCached(client, p, undefined, { cache, kind: 'recommend', cacheIf: usable });
    assert.equal(b.fromCache, false, 'the empty answer was not replayed');
    assert.equal(parseRecommendations(b.value).items.length, 1);
    const c = await completeJsonCached(client, p, undefined, { cache, kind: 'recommend', cacheIf: usable });
    assert.equal(c.fromCache, true, 'the usable answer is');
});

test('response cache: refresh (Re-analyze) always asks the model and stores the new answer', async () => {
    const cache = new ResponseCache(undefined);
    const client = fakeClient(['{"n":1}', '{"n":2}']);
    const p: Prompt = { stable: 'RULES', dynamic: 'LLD' };
    await completeJsonCached(client, p, undefined, { cache, kind: 'analyze' });
    const again = await completeJsonCached(client, p, undefined, { cache, kind: 'analyze', refresh: true });
    assert.deepEqual([again.value, again.fromCache], [{ n: 2 }, false], 'the same prompt went to the model again');
    const later = await completeJsonCached(client, p, undefined, { cache, kind: 'analyze' });
    assert.deepEqual([later.value, later.fromCache], [{ n: 2 }, true], 'the fresh answer replaced the old one');
});

test('relevant mode never exceeds a small model budget', () => {
    const s = session(bigLld(), '7');
    acceptTrigger(s);
    const p = buildRecommendPrompt(ctxOf(s, { hasTrigger: true, lldMode: 'relevant', budgetChars: 60_000 }));
    assert.ok(promptText(p).length <= 60_000, `${promptText(p).length}`);
    assert.match(p.dynamic, /X-Partner-Key/, 'the referenced section still fits');
});

test('response cache: invalid JSON is retried on the same cached prefix and never stored', async () => {
    const cache = new ResponseCache(undefined);
    const client = fakeClient(['not json', '{"ok":true}']);
    const p: Prompt = { stable: 'RULES', dynamic: 'STEP' };
    const r = await completeJsonCached(client, p, undefined, { cache, kind: 'recommend' });
    assert.deepEqual(r.value, { ok: true });
    const retry = client.prompts[1] as Prompt;
    assert.equal(retry.stable, 'RULES', 'retry keeps the stable prefix');
    assert.match(retry.dynamic, /not a valid JSON object/);
    const bad = fakeClient(['nope', 'still nope']);
    await assert.rejects(completeJsonCached(bad, { stable: 'X', dynamic: 'Y' }, undefined, { cache, kind: 'recommend' }));
    assert.equal(cache.stats().entries, 1, 'only the valid answer was stored');
});

test('response cache: persists hashed keys to disk, expires, prunes and clears', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-cache-'));
    let now = 1_000;
    const opts = { now: () => now, ttlMs: 10_000, maxEntries: 2 };
    const c1 = new ResponseCache(dir, opts);
    const k = (i: number) => ResponseCache.key('recommend', 'copilot', 'm', `prompt ${i}`);
    c1.set(k(1), 'recommend', '{"a":1}');
    const file = path.join(dir, 'ai-response-cache.json');
    assert.ok(fs.existsSync(file));
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /prompt 1/, 'the prompt text is not stored');
    const c2 = new ResponseCache(dir, opts);
    assert.equal(c2.get(k(1)), '{"a":1}', 'survives a reload');
    now += 1; c2.set(k(2), 'recommend', '{"a":2}');
    now += 1; c2.set(k(3), 'recommend', '{"a":3}');
    assert.equal(c2.stats().entries, 2, 'pruned to maxEntries');
    now += 20_000;
    assert.equal(c2.get(k(3)), undefined, 'expired');
    c2.clear();
    assert.ok(!fs.existsSync(file));
    fs.writeFileSync(file, '{corrupt');
    assert.equal(new ResponseCache(dir, opts).stats().entries, 0, 'a corrupt file is an empty cache');
});

// ── Cost-based LLD mode, judge LLD budget, trigger shapes ───────────────────

test('LLD mode with a cost hint: a cached whole LLD only when it is cheaper than sections for the workflow', () => {
    const oneHour = (steps: number) => ({ expectedSteps: steps, cacheWriteFactor: 2 });
    assert.equal(chooseLldMode('auto', 100_000, true, true, 120_000, oneHour(12)), 'relevant', '100k LLD, 12 steps: writing it costs more than the sections it saves');
    assert.equal(chooseLldMode('auto', 100_000, true, true, 120_000, oneHour(40)), 'full', 'a long build pays the write back');
    assert.equal(chooseLldMode('auto', 40_000, true, true, 120_000, oneHour(12)), 'full', 'a mid-size LLD is cheaper whole');
    assert.equal(chooseLldMode('auto', 60_000, true, true, 120_000, { expectedSteps: 12, cacheWriteFactor: 1.25 }), 'full', 'the 5-minute cache writes cheaper');
    assert.equal(chooseLldMode('auto', 60_000, false, true, 120_000, oneHour(12)), 'relevant', 'no provider cache: sections');
    assert.equal(chooseLldMode('auto', SMALL_DOCS_CHARS, true, true, 120_000, oneHour(1)), 'full', 'small documents always go whole');
    assert.equal(chooseLldMode('full', 100_000, true, true, 120_000, oneHour(12)), 'full', 'the setting still wins');
});

test('product judge: a long LLD goes as the sections the outline refers to, not the whole context window', () => {
    const lld = bigLld();
    const s = session(lld, '7');
    const docs = s.promptDocs().filter(d => d.role === 'lld');
    const base = { lib: lib(), workflowName: 'wf-x', workflowJson: '{}', lldText: docs.map(d => d.text).join('\n\n'), outline: s.outline, issues: [], language: 'English', budgetChars: 345_600 };
    const whole = buildJudgePrompt('product', base);
    const picked = buildJudgePrompt('product', { ...base, lldSections: splitSections(docs), maxLldChars: 8_000 });
    assert.match(picked, /X-Partner-Key from Key Vault/, 'the section a requirement refers to is quoted');
    assert.match(picked, /LLD MAP — every section/);
    assert.ok(picked.length < whole.length, `sections ${picked.length} vs whole ${whole.length}`);
    // Without an override the default cap applies, far below the model window it used to fill.
    const big = 'x'.repeat(300_000);
    const capped = buildJudgePrompt('product', { ...base, lldText: big });
    assert.ok(capped.length < JUDGE_LLD_CHARS + 30_000, `capped at ${capped.length}`);
    assert.equal(judgeLldText({ lldText: 'short LLD' }, 1_000), 'short LLD', 'a short LLD goes whole');
    const quality = buildJudgePrompt('llm', { ...base, lldSections: splitSections(docs) });
    assert.ok(quality.length < picked.length + 4_000 && quality.length < whole.length - 10_000, `the engineering judge reads a few sections only (${quality.length} vs ${picked.length} and ${whole.length})`);
});

test('trigger step: the outline\'s trigger shapes and close alternatives, not every trigger', () => {
    const s = session(SMALL_LLD);
    const ids = s.candidateIds(lib());
    assert.equal(ids[0], 'trigger.serviceBus.queue.peekLock');
    assert.ok(ids.length <= 5, `${ids.length} trigger shapes`);
    assert.ok(ids.every(id => id.startsWith('trigger.')));
    // No outline (analysis skipped): every trigger shape, as before.
    const bare = new BuilderSession(newSessionData('LogicApp'));
    bare.addDocument('lld.md', SMALL_LLD, undefined, []);
    bare.startBuilding(lib(), -1);
    assert.ok(bare.candidateIds(lib()).length > 5);
});

test('sectionsAskedFor: a section the answer names and was not shown is returned; shown or unknown ones are not', () => {
    const sections = splitSections([{ name: 'lld.md', role: 'lld', text: bigLld() } as never]);
    const api = sections.find(s => /Partner API call/.test(s.path))!;
    assert.ok(api, 'the section exists');
    const answer = { definition: { inputs: { uri: '<TODO:see LLD Section 7>' } } };
    assert.deepEqual(sectionsAskedFor(answer, sections, []).map(s => s.order), [api.order]);
    assert.deepEqual(sectionsAskedFor(answer, sections, [api]), [], 'already shown');
    assert.deepEqual(sectionsAskedFor({ uri: '<TODO:see LLD Section 99>' }, sections, []), [], 'no such section');
    assert.deepEqual(sectionsAskedFor({ uri: '<TODO:partner url>' }, sections, []), [], 'an ordinary TODO asks for nothing');
});
