/** Value control: fact references (build.factReferences) and strict values (build.strictValues). */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { factIndex, newFactUse, resolveFactRefs, replaceLeaves, todoLiterals } from '../src/builder/valueControl';
import { todoFindings } from '../src/builder/stepCheck';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { buildRecommendPrompt, parseAnalysis, parseRecommendations } from '../src/ai/prompts';
import { promptText } from '../src/ai/prompt';
import type { LldFact } from '../src/shared/types';

const fact = (id: string, key: string, value: string, more: Partial<LldFact> = {}): LldFact => ({ id, key, value, scope: 'global', verified: true, ...more });

test('resolveFactRefs: whole values, references inside text and expressions, the object form; unknown ids become TODOs', () => {
    const facts = factIndex([fact('F1', 'orders.queue', 'Orders-In'), fact('F2', 'partner.name', "O'Brien"), fact('F3', 'other.wf', 'x', { scope: 'wf-Other' })], 'wf-Orders');
    const use = newFactUse();
    const out = resolveFactRefs({ a: '{{F1}}', b: "@appsetting('{{F2}}')", c: 'Queue {{ F1 }} of {{F2}}', d: { fact: 'F1' }, e: ['{{F9}}', 3], f: '{{F3}}' }, facts, use);
    assert.deepEqual(out, {
        a: 'Orders-In',
        b: "@appsetting('O''Brien')",
        c: "Queue Orders-In of O'Brien",
        d: 'Orders-In',
        e: ['<TODO:fact F9 is not in the fact sheet>', 3],
        f: '<TODO:fact F3 is not in the fact sheet>',
    }, 'a fact of another workflow is not visible');
    assert.deepEqual(use, { used: ['F1', 'F2'], unknown: ['F9', 'F3'], unverified: [] });
});

test('resolveFactRefs: an unverified fact is used with a note, and becomes a TODO in strict mode', () => {
    const facts = factIndex([fact('F4', 'api.url', 'https://p.example.com/x', { verified: false })], 'wf');
    const loose = newFactUse();
    assert.equal(resolveFactRefs('{{F4}}', facts, loose), 'https://p.example.com/x');
    assert.deepEqual(loose.unverified, ['F4']);
    const strict = newFactUse();
    assert.match(resolveFactRefs('{{F4}}', facts, strict, true), /^<TODO:confirm F4 api\.url = https:\/\/p\.example\.com\/x \(not in the LLD word for word\)>$/);
    assert.deepEqual(strict.used, []);
});

test('strict helpers: only value leaves are replaced; type, identity, children and runAfter are never touched', () => {
    const def: any = { type: 'Invented-Queue', runAfter: { 'Invented-Queue': ['Succeeded'] }, inputs: { parameters: { entityName: 'Invented-Queue', n: 3 }, serviceProviderConfiguration: { operationId: 'Invented-Queue' } }, actions: { X: { type: 'Compose', inputs: 'Invented-Queue' } } };
    assert.deepEqual(todoLiterals(def, ['Invented-Queue']), ['Invented-Queue']);
    assert.equal(def.inputs.parameters.entityName, '<TODO:confirm "Invented-Queue" — no source has this value>');
    assert.equal(def.inputs.parameters.n, 3);
    assert.equal(def.type, 'Invented-Queue');
    assert.deepEqual(def.runAfter, { 'Invented-Queue': ['Succeeded'] });
    assert.equal(def.inputs.serviceProviderConfiguration.operationId, 'Invented-Queue');
    assert.equal(def.actions.X.inputs, 'Invented-Queue');
    assert.deepEqual(replaceLeaves({ a: 'x<y>' } as any, () => 'a <b> reason'), ['a <b> reason']);
});

test('todoFindings: an expression with a broken reference becomes a TODO; good expressions stay', () => {
    const doc: any = { kind: 'Stateful', definition: { triggers: { manual: { type: 'Request', kind: 'Http', inputs: {} } }, actions: { Parse: { type: 'ParseJson', inputs: {}, runAfter: {} } } } };
    const def: any = { type: 'Compose', inputs: { ok: "@body('Parse')?['id']", bad: "@body('Ghost')", v: "@variables('nope')" } };
    const replaced = todoFindings(def, doc, lib().registry, { name: 'C' });
    assert.equal(replaced.length, 2);
    assert.equal(def.inputs.ok, "@body('Parse')?['id']");
    assert.equal(def.inputs.bad, "<TODO:fix: body('Ghost') refers to an action that is not in the workflow>");
    assert.match(def.inputs.v, /^<TODO:fix: variables\('nope'\)/);
});

const LLD = `# LLD — Orders
## 4 Data flow
1. Receive the order from the Service Bus queue Orders-In (peek-lock).
2. Send the order to the Service Bus queue Orders-Out.`;

function session(): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Orders.', profile: 'A',
        workflows: [{ name: 'wf-Orders', trigger: { title: 'Queue', lldRef: '4 step 1', candidates: ['trigger.serviceBus.queue.peekLock'] },
            steps: [{ id: '2', title: 'Send order', lldRef: '4 step 2', candidates: ['op.serviceBus.sendMessage'] }] }],
        facts: [
            { key: 'orders.targetQueue', value: 'Orders-Out', scope: 'wf-Orders', step: '2', param: 'entityName', quote: 'Send the order to the Service Bus queue Orders-Out' },
            { key: 'orders.partner', value: 'Contoso-Partner', scope: 'wf-Orders', quote: 'the partner is Contoso-Partner' },
        ],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm', LLD));
    s.startBuilding(lib(), 0);
    return s;
}

const send = (parameters: Record<string, unknown>) => parseRecommendations({ recommendations: [{
    kind: 'action', name: 'Send_Order', catalogId: 'op.serviceBus.sendMessage', title: 'Send', rationale: 'LLD 4',
    parameters: { message: { contentData: "@triggerBody()?['contentData']" }, ...parameters },
}] }).items;

test('session: fact references are filled in from the fact sheet only when the switch is on', () => {
    const s = session();
    const facts = s.data.analysis!.facts!;
    assert.deepEqual(facts.map(f => [f.id, f.verified]), [['F1', true], ['F2', false]]);
    const [on] = s.normalizeRecommendations(lib(), send({ entityName: '{{F1}}' }), 'r', { factRefs: true });
    assert.equal((on.definition as any).inputs.parameters.entityName, 'Orders-Out');
    assert.ok(on.assumptions.includes('Values from the LLD fact sheet: F1'));
    const [off] = s.normalizeRecommendations(lib(), send({ entityName: '{{F1}}' }), 'r2');
    assert.equal((off.definition as any).inputs.parameters.entityName, '{{F1}}', 'switch off: nothing is replaced');
    const [unverified] = s.normalizeRecommendations(lib(), send({ entityName: '{{F2}}' }), 'r3', { factRefs: true });
    assert.ok(unverified.warnings.some(w => /Fact F2 is UNVERIFIED .*confirm the value/.test(w)));
});

test('session: strict values turn an invented value and an unverified fact into TODOs; off keeps them as warnings', () => {
    const s = session();
    const [loose] = s.normalizeRecommendations(lib(), send({ entityName: 'Invented-Queue-77' }), 'a');
    assert.equal((loose.definition as any).inputs.parameters.entityName, 'Invented-Queue-77');
    assert.ok(loose.warnings.some(w => /"Invented-Queue-77" is not in the LLD/.test(w)));
    const [strict] = s.normalizeRecommendations(lib(), send({ entityName: 'Invented-Queue-77' }), 'b', { strict: true });
    assert.match((strict.definition as any).inputs.parameters.entityName, /^<TODO:confirm "Invented-Queue-77"/);
    assert.ok(strict.todos.some(t => t.includes('Invented-Queue-77')), 'the TODO is in the step\'s list');
    assert.ok(strict.warnings.some(w => /^Strict values: .*replaced by a TODO$/.test(w)));
    assert.ok(!strict.warnings.some(w => /is not in the LLD/.test(w)));
    const [both] = s.normalizeRecommendations(lib(), send({ entityName: '{{F2}}' }), 'c', { strict: true, factRefs: true });
    assert.match((both.definition as any).inputs.parameters.entityName, /^<TODO:confirm F2 /);
    // A value the LLD has is kept in strict mode.
    const [ok] = s.normalizeRecommendations(lib(), send({ entityName: 'Orders-Out' }), 'd', { strict: true });
    assert.equal((ok.definition as any).inputs.parameters.entityName, 'Orders-Out');
});

test('session: strict references wait for the repair call when asked to (applyStrictReferences)', () => {
    const s = session();
    const raw = () => parseRecommendations({ recommendations: [{ kind: 'action', name: 'C', definition: { type: 'Compose', inputs: "@body('Ghost')" } }] }).items;
    const [later] = s.normalizeRecommendations(lib(), raw(), 'a', { strict: true, strictReferencesLater: true });
    assert.equal((later.definition as any).inputs, "@body('Ghost')", 'left for the repair call');
    s.applyStrictReferences(lib(), [later]);
    assert.match((later.definition as any).inputs, /^<TODO:fix: body\('Ghost'\)/);
    assert.ok(later.todos.length === 1 && later.warnings.some(w => /^Strict values: .*replaced by a TODO$/.test(w)));
    assert.ok(!later.warnings.includes("body('Ghost') refers to an action that is not in the workflow"));
    const [now] = s.normalizeRecommendations(lib(), raw(), 'b', { strict: true });
    assert.match((now.definition as any).inputs, /^<TODO:fix: /);
});

test('prompt: fact ids and the reference rule only when the switch is on', () => {
    const s = session();
    const d = s.data; const bc = s.buildContext(lib());
    const ctx = {
        lib: lib(), docs: s.promptDocs(), profile: s.effectiveProfile(), workflowName: d.settings.workflowName,
        workflowJson: JSON.stringify({ definition: d.workflow.definition, kind: d.workflow.kind }), hasTrigger: false,
        containers: s.containers(), cursor: d.cursor, outline: s.outline, openQuestions: [], decisions: [],
        candidateIds: s.candidateIds(lib()), budgetChars: 300_000, routedSkills: bc.routed.map(r => r.name), lldMode: 'full' as const,
        sections: bc.sections, analysis: d.analysis, facts: d.analysis?.facts, slotMode: true,
    };
    const off = promptText(buildRecommendPrompt(ctx));
    const on = promptText(buildRecommendPrompt({ ...ctx, factRefs: true }));
    assert.ok(!off.includes('[F1]') && !off.includes('FACT REFERENCES'));
    assert.ok(on.includes('[F1] orders.targetQueue = Orders-Out'));
    assert.ok(on.includes('FACT REFERENCES'));
    assert.ok(on.length - off.length < 800, `the rule is small: ${on.length - off.length}`);
});

test('session: a value that contradicts the verified LLD fact for the step is flagged on the recommendation (FACT-CONFLICT)', () => {
    const s = session();
    const rec = (entityName: string) => parseRecommendations({ recommendations: [{
        kind: 'action', name: 'Send_Order', catalogId: 'op.serviceBus.sendMessage', stepRef: '2', title: 'Send', rationale: 'LLD 4',
        parameters: { message: { contentData: "@triggerBody()?['contentData']" }, entityName },
    }] }).items;
    const [wrong] = s.normalizeRecommendations(lib(), rec('Orders-Archive'), 'r1');
    assert.ok(wrong.warnings.some(w => /LLD fact F1 says orders\.targetQueue = "Orders-Out", but "entityName" is "Orders-Archive" \(FACT-CONFLICT\)/.test(w)), wrong.warnings.join(' | '));
    const [right] = s.normalizeRecommendations(lib(), rec('Orders-Out'), 'r2');
    assert.ok(!right.warnings.some(w => /FACT-CONFLICT/.test(w)));
    const [setting] = s.normalizeRecommendations(lib(), rec("@appsetting('Orders-TargetQueue')"), 'r3');
    assert.ok(!setting.warnings.some(w => /FACT-CONFLICT/.test(w)), 'an app setting cannot be compared');
});
