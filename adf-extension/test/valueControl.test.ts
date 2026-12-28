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
    const facts = factIndex([fact('F1', 'orders.container', 'orders-in'), fact('F2', 'partner.name', "O'Brien"), fact('F3', 'other.pl', 'x', { scope: 'PL_Other' })], 'PL_Orders');
    const use = newFactUse();
    const out = resolveFactRefs({ a: '{{F1}}', b: "@concat('{{F2}}')", c: 'Container {{ F1 }} of {{F2}}', d: { fact: 'F1' }, e: ['{{F9}}', 3], f: '{{F3}}' }, facts, use);
    assert.deepEqual(out, {
        a: 'orders-in',
        b: "@concat('O''Brien')",
        c: "Container orders-in of O'Brien",
        d: 'orders-in',
        e: ['<TODO:fact F9 is not in the fact sheet>', 3],
        f: '<TODO:fact F3 is not in the fact sheet>',
    }, 'a fact of another pipeline is not visible');
    assert.deepEqual(use, { used: ['F1', 'F2'], unknown: ['F9', 'F3'], unverified: [] });
});

test('resolveFactRefs: an unverified fact is used with a note, and becomes a TODO in strict mode', () => {
    const facts = factIndex([fact('F4', 'api.url', 'https://p.example.com/x', { verified: false })], 'PL');
    const loose = newFactUse();
    assert.equal(resolveFactRefs('{{F4}}', facts, loose), 'https://p.example.com/x');
    assert.deepEqual(loose.unverified, ['F4']);
    const strict = newFactUse();
    assert.match(resolveFactRefs('{{F4}}', facts, strict, true), /^<TODO:confirm F4 api\.url = https:\/\/p\.example\.com\/x \(not in the LLD word for word\)>$/);
    assert.deepEqual(strict.used, []);
});

test('strict helpers: only value leaves are replaced; type, children and runAfter are never touched', () => {
    const def: any = { type: 'Invented-Queue', runAfter: { 'Invented-Queue': ['SUCCEEDED'] }, typeProperties: { url: 'Invented-Queue', n: 3 }, actions: { X: { type: 'Wait', typeProperties: { note: 'Invented-Queue' } } } };
    assert.deepEqual(todoLiterals(def, ['Invented-Queue']), ['Invented-Queue']);
    assert.equal(def.typeProperties.url, '<TODO:confirm "Invented-Queue" — no source has this value>');
    assert.equal(def.typeProperties.n, 3);
    assert.equal(def.type, 'Invented-Queue');
    assert.deepEqual(def.runAfter, { 'Invented-Queue': ['SUCCEEDED'] });
    assert.equal(def.actions.X.typeProperties.note, 'Invented-Queue', 'children are not touched');
    assert.deepEqual(replaceLeaves({ a: 'x<y>' } as any, () => 'a <b> reason'), ['a <b> reason']);
});

test('todoFindings: an expression with a broken reference becomes a TODO; good expressions stay', () => {
    const doc: any = { kind: 'Pipeline', definition: { triggers: {}, actions: { Parse: { type: 'WebActivity', typeProperties: {}, runAfter: {} } } } };
    const def: any = { type: 'Wait', typeProperties: { ok: "@activity('Parse').output.id", bad: "@activity('Ghost').output.id", v: "@variables('nope')" } };
    const replaced = todoFindings(def, doc, lib().registry, { name: 'C' });
    assert.equal(replaced.length, 2);
    assert.equal(def.typeProperties.ok, "@activity('Parse').output.id");
    assert.equal(def.typeProperties.bad, "<TODO:fix: activity('Ghost') refers to an activity that is not in the pipeline>");
    assert.match(def.typeProperties.v, /^<TODO:fix: variables\('nope'\)/);
});

const LLD = `# LLD — Orders
## 4 Data flow
1. Run every day at 02:00 UTC.
2. Post the order to https://orders.example.com/out.`;

function session(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Orders.', profile: 'A',
        workflows: [{ name: 'PL_Orders', trigger: { title: 'Daily', lldRef: '4 step 1', candidates: ['trigger.schedule'] },
            steps: [{ id: '2', title: 'Post order', lldRef: '4 step 2', candidates: ['action.webActivity'] }] }],
        facts: [
            { key: 'orders.targetUrl', value: 'https://orders.example.com/out', scope: 'PL_Orders', step: '2', param: 'url', quote: 'Post the order to https://orders.example.com/out' },
            { key: 'orders.partner', value: 'Contoso-Partner', scope: 'PL_Orders', quote: 'the partner is Contoso-Partner' },
        ],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm', LLD));
    s.startBuilding(lib(), 0);
    return s;
}

const post = (parameters: Record<string, unknown>) => parseRecommendations({ recommendations: [{
    kind: 'action', name: 'Post_Order', catalogId: 'action.webActivity', title: 'Post', rationale: 'LLD 4',
    parameters: { method: 'POST', ...parameters },
}] }).items;
const url = (r: any) => r.definition.typeProperties.url;

test('session: fact references are filled in from the fact sheet only when the switch is on', () => {
    const s = session();
    const facts = s.data.analysis!.facts!;
    assert.deepEqual(facts.map(f => [f.id, f.verified]), [['F1', true], ['F2', false]]);
    const [on] = s.normalizeRecommendations(lib(), post({ url: '{{F1}}' }), 'r', { factRefs: true });
    assert.equal(url(on), 'https://orders.example.com/out');
    assert.ok(on.assumptions.includes('Values from the LLD fact sheet: F1'));
    const [off] = s.normalizeRecommendations(lib(), post({ url: '{{F1}}' }), 'r2');
    assert.equal(url(off), '{{F1}}', 'switch off: nothing is replaced');
    const [unverified] = s.normalizeRecommendations(lib(), post({ url: '{{F2}}' }), 'r3', { factRefs: true });
    assert.ok(unverified.warnings.some(w => /Fact F2 is UNVERIFIED .*confirm the value/.test(w)));
});

test('session: strict values turn an invented value and an unverified fact into TODOs; off keeps them as warnings', () => {
    const s = session();
    const [loose] = s.normalizeRecommendations(lib(), post({ url: 'https://invented.example.com/x' }), 'a');
    assert.equal(url(loose), 'https://invented.example.com/x');
    assert.ok(loose.warnings.some(w => /"https:\/\/invented\.example\.com\/x" is not in the LLD/.test(w)), loose.warnings.join(' | '));
    const [strict] = s.normalizeRecommendations(lib(), post({ url: 'https://invented.example.com/x' }), 'b', { strict: true });
    assert.match(url(strict), /^<TODO:confirm "https:\/\/invented\.example\.com\/x"/);
    assert.ok(strict.todos.some(t => t.includes('invented.example.com')), 'the TODO is in the step\'s list');
    assert.ok(strict.warnings.some(w => /^Strict values: .*replaced by a TODO$/.test(w)));
    assert.ok(!strict.warnings.some(w => /is not in the LLD/.test(w)));
    const [both] = s.normalizeRecommendations(lib(), post({ url: '{{F2}}' }), 'c', { strict: true, factRefs: true });
    assert.match(url(both), /^<TODO:confirm F2 /);
    // A value the LLD has is kept in strict mode.
    const [ok] = s.normalizeRecommendations(lib(), post({ url: 'https://orders.example.com/out' }), 'd', { strict: true });
    assert.equal(url(ok), 'https://orders.example.com/out');
});

test('session: strict references wait for the repair call when asked to (applyStrictReferences)', () => {
    const s = session();
    const raw = () => parseRecommendations({ recommendations: [{ kind: 'action', name: 'C', definition: { type: 'SetVariable', typeProperties: { variableName: 'v', value: "@activity('Ghost').output.id" } } }] }).items;
    const val = (r: any) => r.definition.typeProperties.value;
    const [later] = s.normalizeRecommendations(lib(), raw(), 'a', { strict: true, strictReferencesLater: true });
    assert.equal(val(later), "@activity('Ghost').output.id", 'left for the repair call');
    s.applyStrictReferences(lib(), [later]);
    assert.match(val(later), /^<TODO:fix: activity\('Ghost'\)/);
    assert.ok(later.todos.length === 1 && later.warnings.some(w => /^Strict values: .*replaced by a TODO$/.test(w)));
    assert.ok(!later.warnings.includes("activity('Ghost') refers to an activity that is not in the pipeline"));
    const [now] = s.normalizeRecommendations(lib(), raw(), 'b', { strict: true });
    assert.match(val(now), /^<TODO:fix: /);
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
    assert.ok(on.includes('[F1] orders.targetUrl = https://orders.example.com/out'));
    assert.ok(on.includes('FACT REFERENCES'));
    assert.ok(on.length - off.length < 800, `the rule is small: ${on.length - off.length}`);
});

test('session: a value that contradicts the verified LLD fact for the step is flagged on the recommendation (FACT-CONFLICT)', () => {
    const s = session();
    const rec = (u: string) => parseRecommendations({ recommendations: [{
        kind: 'action', name: 'Post_Order', catalogId: 'action.webActivity', stepRef: '2', title: 'Post', rationale: 'LLD 4',
        parameters: { method: 'POST', url: u },
    }] }).items;
    const [wrong] = s.normalizeRecommendations(lib(), rec('https://orders.example.com/archive'), 'r1');
    assert.ok(wrong.warnings.some(w => /LLD fact F1 says orders\.targetUrl = "https:\/\/orders\.example\.com\/out", but "url" is "https:\/\/orders\.example\.com\/archive" \(FACT-CONFLICT\)/.test(w)), wrong.warnings.join(' | '));
    const [right] = s.normalizeRecommendations(lib(), rec('https://orders.example.com/out'), 'r2');
    assert.ok(!right.warnings.some(w => /FACT-CONFLICT/.test(w)));
    const [setting] = s.normalizeRecommendations(lib(), rec("@concat(pipeline().globalParameters.Orders_ApiBaseUrl, '/archive')"), 'r3');
    assert.ok(!setting.warnings.some(w => /FACT-CONFLICT/.test(w)), 'an expression cannot be compared');
});
