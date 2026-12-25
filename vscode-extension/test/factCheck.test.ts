/** LLD facts against the steps built for them (builder/factCheck.ts): FACT-CONFLICT and FACT-MISSING. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { factFindings, factIssues, factsForStep } from '../src/builder/factCheck';
import type { LldFact } from '../src/shared/types';

const fact = (id: string, key: string, value: string, step: string, param: string, verified = true): LldFact =>
    ({ id, key, value, scope: 'global', step, param, verified, quote: value });

const FACTS = [
    fact('F1', 'orders.sourceQueue', 'orders-in', 'TRIGGER', 'queueName'),
    fact('F2', 'partner.method', 'POST', 'S1', 'method'),
    fact('F3', 'partner.retries', '3', 'S1', 'retryPolicy.count'),
    fact('F4', 'partner.timeout', '5 minutes', 'S1', 'timeout'),
    fact('F5', 'partner.path', '/v1/orders', 'S1', 'uri', false),
];

test('factsForStep: verified facts with a parameter, for the trigger or the step id', () => {
    assert.deepEqual(factsForStep(FACTS, 'trigger', undefined).map(f => f.id), ['F1']);
    assert.deepEqual(factsForStep(FACTS, 'action', 's1').map(f => f.id), ['F2', 'F3', 'F4'], 'unverified F5 is not used');
    assert.deepEqual(factsForStep(FACTS, 'action', undefined), []);
});

test('factFindings: a literal that contradicts the fact is a conflict; matches, expressions and prose are not', () => {
    const s1 = factsForStep(FACTS, 'action', 'S1');
    const wrong = factFindings({ type: 'Http', inputs: { method: 'GET', uri: "@{appsetting('Base')}/x", retryPolicy: { type: 'fixed', count: 5 } } }, s1);
    assert.deepEqual(wrong.filter(f => f.kind === 'conflict').map(f => f.fact), ['F2', 'F3']);
    assert.match(wrong[0].message, /LLD fact F2 says partner\.method = "POST", but "method" is "GET" \(FACT-CONFLICT\)/);
    assert.deepEqual(wrong.filter(f => f.kind === 'missing').map(f => f.fact), ['F4'], 'timeout is not set: missing, not a conflict');

    const right = factFindings({ type: 'Http', inputs: { method: 'post', timeout: 'PT5M', retryPolicy: { count: 3 } } }, s1);
    assert.deepEqual(right, [], 'case-insensitive match, numbers by value, prose (5 minutes) never compared');

    const open = factFindings({ type: 'Http', inputs: { method: "@{parameters('M')}", retryPolicy: { count: '<TODO:retries>' }, timeout: '{{F4}}' } }, s1);
    assert.deepEqual(open, [], 'expressions, TODOs and fact references cannot be compared');

    const trig = factsForStep(FACTS, 'trigger', undefined);
    assert.equal(factFindings({ type: 'ServiceProvider', inputs: { parameters: { queueName: 'orders-out' } } }, trig)[0]?.kind, 'conflict');
    assert.deepEqual(factFindings({ type: 'ServiceProvider', inputs: { parameters: { queueName: "@appsetting('Orders-SourceQueue')" } } }, trig), []);
});

test('factIssues: the step built last for an outline item is checked; conflicts are warnings, missing is information', () => {
    const doc: any = {
        kind: 'Stateful',
        definition: {
            triggers: { When_messages_arrive: { type: 'ServiceProvider', inputs: { parameters: { queueName: 'orders-out' } } } },
            actions: { Try: { type: 'Scope', actions: { Post_Order: { type: 'Http', inputs: { method: 'GET', retryPolicy: { count: 3 } } } } } },
        },
    };
    const steps = [
        { name: 'When_messages_arrive', kind: 'trigger' as const, stepRef: 'TRIGGER' },
        { name: 'Old_Post', kind: 'action' as const, stepRef: 'S1' },
        { name: 'Post_Order', kind: 'action' as const, stepRef: 'S1' },
    ];
    const issues = factIssues(doc, steps, FACTS);
    assert.deepEqual(issues.map(i => [i.severity, i.rule, i.target]).sort(), [
        ['info', 'FACT-MISSING', 'Post_Order'],
        ['warning', 'FACT-CONFLICT', 'Post_Order'],
        ['warning', 'FACT-CONFLICT', 'When_messages_arrive'],
    ]);
    assert.deepEqual(factIssues(doc, steps, []), []);
});

test('factFindings: matches boolean literals and dotted path parameters accurately', () => {
    const boolFacts = [
        fact('F10', 'config.enabled', 'true', 'S2', 'inputs.parameters.enabled'),
        fact('F11', 'retry.count', '5', 'S2', 'retryPolicy.count'),
    ];
    const s2 = factsForStep(boolFacts, 'action', 'S2');
    const good = factFindings({ type: 'Http', inputs: { parameters: { enabled: true }, retryPolicy: { count: 5 } } }, s2);
    assert.deepEqual(good, []);

    const bad = factFindings({ type: 'Http', inputs: { parameters: { enabled: false }, retryPolicy: { count: 1 } } }, s2);
    assert.equal(bad.length, 2);
    assert.equal(bad[0].kind, 'conflict');
    assert.equal(bad[1].kind, 'conflict');
});
