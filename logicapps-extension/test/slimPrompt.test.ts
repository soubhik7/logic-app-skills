/** T-1: the slim prompt tier for plain steps — smaller, still carries every guard against invention. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { buildRecommendPrompt, isPlainStep, parseAnalysis, type RecommendContext } from '../src/ai/prompts';
import { promptText } from '../src/ai/prompt';

const LLD = `# LLD — Invoice queue to partner API
## 4 Data flow
1. Receive the invoice from Service Bus queue (setting Invoice-SourceQueue), peek-lock.
2. POST the invoice to the partner API (Invoice-ApiBaseUrl), retry 3 times.
3. Complete the message.`;

function started(): BuilderSession {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Invoices to the partner API.', profile: 'A',
        workflows: [{ name: 'wf-Invoice', trigger: { title: 'Queue', lldRef: '4 step 1', candidates: ['trigger.serviceBus.queue.peekLock'] },
            steps: [{ id: '2', title: 'POST invoice', lldRef: '4 step 2', container: 'Try', candidates: ['action.http'] }] }],
        openQuestions: [], appSettings: [], connections: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    return s;
}

function ctx(s: BuilderSession, over: Partial<RecommendContext> = {}): RecommendContext {
    const d = s.data; const bc = s.buildContext(lib());
    return {
        lib: lib(), docs: s.promptDocs(), profile: s.effectiveProfile(), workflowName: d.settings.workflowName,
        workflowJson: JSON.stringify({ definition: d.workflow.definition, kind: d.workflow.kind }), hasTrigger: false,
        containers: s.containers(), cursor: d.cursor, outline: s.outline, openQuestions: [], decisions: [],
        candidateIds: s.candidateIds(lib()), budgetChars: 300_000, routedSkills: bc.routed.map(r => r.name), lldMode: 'full',
        sections: bc.sections, analysis: d.analysis, slotMode: true, ...over,
    };
}

test('slim prompt: smaller, keeps the governance rules, the TODO rule and the candidate shapes', () => {
    const s = started();
    const full = buildRecommendPrompt(ctx(s));
    const slim = buildRecommendPrompt(ctx(s, { slim: true }));
    const slimPer = buildRecommendPrompt(ctx(s, { slim: true, perStepRules: true }));
    const f = promptText(full).length, m = promptText(slim).length;
    assert.ok(m < f - 3_000, `slim ${m} should be well below full ${f}`);
    assert.ok(promptText(slimPer).length < f * 0.75, 'slim + per-step rules saves at least a quarter');
    for (const guard of ['NON-NEGOTIABLE', '<TODO:', 'SKILL RULES', 'CATALOG ENTRIES', 'Never invent operationIds']) {
        assert.ok(promptText(slim).includes(guard), `slim prompt keeps: ${guard}`);
    }
    assert.ok(!slim.stable.includes('CATALOG IDS you may cite'), 'the id list is only in the full prompt');
    assert.ok(full.stable.includes('CATALOG IDS you may cite'));
    assert.match(promptText(slim), /noneFits/);
    // The step's own candidates are still shown.
    assert.match(slim.dynamic, /trigger\.serviceBus\.queue\.peekLock/);
});

test('slim prompt: situational rules come back when the step needs them', () => {
    const s = started();
    const plain = buildRecommendPrompt(ctx(s, { slim: true }));
    assert.ok(!promptText(plain).includes('Logger Http calls'), 'no logger rule for a plain step');
    const withLogger = buildRecommendPrompt(ctx(s, { slim: true, components: [{ name: 'Common Logger', role: 'logging', usedBy: ['wf-Invoice'], known: true, knownAs: 'pattern.logging.commonLogger' } as any] }));
    assert.ok(withLogger.dynamic.includes('Logger Http calls'), 'logger rule in the per-step part');
    assert.ok(withLogger.dynamic.includes('A step that calls a shared component'));
    assert.ok(withLogger.dynamic.includes('Placement (GEN-06'));
    // The stable prefix is the same for every slim step of a build (cache-friendly).
    assert.equal(withLogger.stable.includes('Logger Http calls'), false);
});

test('isPlainStep: catalog candidates and no refine / plan', () => {
    const s = started();
    assert.equal(isPlainStep(lib(), s.outline), true);
    assert.equal(isPlainStep(lib(), s.outline, { feedback: 'use another' }), false);
    assert.equal(isPlainStep(lib(), s.outline, { plan: true }), false);
    assert.equal(isPlainStep(lib(), undefined), false);
    assert.equal(isPlainStep(lib(), { ...s.outline!, trigger: { ...s.outline!.trigger, candidates: [] } }), false);
    assert.equal(isPlainStep(lib(), { ...s.outline!, trigger: { ...s.outline!.trigger, candidates: ['pattern.P1'] } }), false);
});

test('T-2: one recommendation by default; alternatives are asked for only when refining', () => {
    const s = started();
    const plain = buildRecommendPrompt(ctx(s));
    assert.match(plain.stable, /Give ONE recommendation/);
    assert.ok(!promptText(plain).includes('The engineer is refining'));
    const refine = buildRecommendPrompt(ctx(s, { feedback: 'use Compose instead' }));
    assert.match(refine.dynamic, /The engineer is refining: .*alternatives/);
    assert.equal(refine.stable, buildRecommendPrompt(ctx(s)).stable, 'Refine keeps the cached prefix');
});

test('A-5: with an outline, a passing keyword does not outrank a skill the steps use', async () => {
    const { routeSkills } = await import('../src/ai/skillRouter');
    const s = started();
    const text = `${LLD}\nThe mapping, the transformation and the mapping rules are kept elsewhere. See the mapping sheet and the transform notes.`;
    const withOutline = routeSkills(lib(), text, s.data.analysis);
    const noOutline = routeSkills(lib(), text, undefined);
    const score = (r: Array<{ name: string; score: number }>, n: string) => r.find(x => x.name === n)?.score ?? 0;
    assert.ok(score(withOutline, 'logicapps-transforms') < score(noOutline, 'logicapps-transforms'), 'the passing keyword counts less');
    const top = withOutline.slice(0, 3).map(x => x.name);
    assert.ok(!top.includes('logicapps-transforms'), `transforms not in the top 3: ${top.join(', ')}`);
});

test('S-3: a step that only follows the step before it can be planned; branches and joins cannot', async () => {
    const { isSequentialStep } = await import('../src/ai/prompts');
    const st = (id: string, dependsOn?: string[]) => ({ id, title: id, candidates: ['action.compose'], status: 'pending' as const, ...(dependsOn ? { dependsOn } : {}) });
    const o = (steps: any[]) => ({ name: 'w', trigger: { title: 't', candidates: [], status: 'done' }, steps }) as any;
    const lin = o([st('S1', ['TRIGGER']), st('S2', ['S1']), st('S3', ['S2']), st('S4')]);
    for (const s of lin.steps) { assert.equal(isSequentialStep(lin, s), true, s.id); }
    const fan = o([st('S1', ['TRIGGER']), st('S2', ['S1']), st('S3', ['S1']), st('S4', ['S2', 'S3'])]);
    assert.equal(isSequentialStep(fan, fan.steps[0]), true);
    assert.equal(isSequentialStep(fan, fan.steps[1]), false, 'S2 and S3 share their dependency (parallel)');
    assert.equal(isSequentialStep(fan, fan.steps[2]), false);
    assert.equal(isSequentialStep(fan, fan.steps[3]), false, 'join');
    const skip = o([st('S1'), st('S2'), st('S3', ['S1'])]);
    assert.equal(isSequentialStep(skip, skip.steps[2]), false, 'depends on an earlier step, not the previous one');
});
