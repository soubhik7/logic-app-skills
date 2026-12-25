/** M-1 / M-2: model capability tiers and the Copilot default model. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { modelTier, tierPolicy } from '../src/ai/modelTier';
import { chooseModel } from '../src/ai/copilot';

test('modelTier: small models are lean, flagship ones strong, the rest standard', () => {
    const t = (id: string, fam = '') => modelTier(id, fam);
    for (const id of ['gpt-4o-mini', 'gpt-4.1-mini', 'claude-haiku-4-5', 'gemini-2.0-flash-lite', 'llama-3-8b-instruct', 'granite-3-8b-instruct', 'o4-mini', 'phi-3-mini', 'gpt-5-nano']) { assert.equal(t(id), 'lean', id); }
    for (const id of ['claude-opus-4-5', 'claude-sonnet-4-5', 'gpt-5', 'gpt-4.1', 'gpt-4o', 'o3', 'gemini-2.5-pro', 'llama-3.1-70b-instruct', 'granite-34b-code-instruct']) { assert.equal(t(id), 'strong', id); }
    for (const id of ['gemini-2.0-flash', 'mistral-medium', 'something-new', '']) { assert.equal(t(id), 'standard', id); }
});

test('tierPolicy: lean models never get the slim prompt and get more repairs plus a hint', () => {
    assert.equal(tierPolicy('lean').slim, false);
    assert.ok(tierPolicy('lean').repairCalls > tierPolicy('strong').repairCalls);
    assert.ok(tierPolicy('lean').hint);
    assert.equal(tierPolicy('strong').slim, true);
    assert.equal(tierPolicy('strong').hint, undefined);
});

test('chooseModel: the default is the most capable model, not the first listed; a setting still wins', () => {
    const m = (id: string, max = 100_000) => ({ id, family: id, name: id, vendor: 'copilot', maxInputTokens: max }) as any;
    const list = [m('gpt-4o-mini'), m('claude-sonnet-4-5', 200_000), m('gpt-4.1', 128_000)];
    assert.equal(chooseModel(list)?.id, 'claude-sonnet-4-5');
    assert.equal(chooseModel(list, undefined, 'gpt-4o-mini')?.id, 'gpt-4o-mini');
    assert.equal(chooseModel(list, 'gpt-4.1', 'gpt-4o-mini')?.id, 'gpt-4.1');
    assert.equal(chooseModel([]), undefined);
    assert.equal(chooseModel([m('gpt-4o-mini'), m('gpt-5-mini')])?.id, 'gpt-4o-mini', 'equal tier: the first (larger window, then listed order)');
});

test('M-2 probe: a model that follows the format passes; sloppy answers are scored down', async () => {
    const { scoreProbe, probeSummary } = await import('../src/ai/modelTier');
    assert.equal(scoreProbe('{"sum": 12, "id": "ACTION.COMPOSE", "todo": "<TODO:endpoint>", "list": [1,2,3]}').passed, 4);
    const fenced = scoreProbe('```json\n{"sum": 12, "id": "ACTION.COMPOSE", "todo": "<TODO:endpoint>", "list": [1,2,3]}\n```');
    assert.equal(fenced.passed, 3);
    assert.match(fenced.notes.join(), /code fences/);
    const bad = scoreProbe('{"sum": 13, "id": "action.compose", "todo": "TODO", "list": [3,2,1]}');
    assert.equal(bad.passed, 1);
    assert.equal(scoreProbe('I think the sum is 12').passed, 0);
    assert.match(probeSummary('lean', bad), /Model class: lean\. Format check 1\/4/);
    assert.match(probeSummary('strong', { passed: 4, total: 4, notes: [] }), /Format check passed\.$/);
});

test('M-3 spike: the tool input is read from the response stream; no tool call gives undefined', async () => {
    const { toolInputOf } = await import('../src/ai/copilot');
    assert.equal(toolInputOf([{ value: 'text' }, { name: 'answer', callId: 'c', input: { done: false, recommendations: [] } }]), '{"done":false,"recommendations":[]}');
    assert.equal(toolInputOf([{ value: 'only text' }]), undefined);
    assert.equal(toolInputOf([{ name: 'other', input: {} }]), undefined);
    assert.equal(toolInputOf([]), undefined);
});
