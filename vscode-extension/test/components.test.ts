/**
 * Deciding how many workflows to build and asking up front about the components the workflows
 * call (e.g. a logger the skills do not know), with samples carried into every step.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { buildAnalyzePrompt, buildRecommendPrompt, checkWorkflowCoverage, parseAnalysis, workflowNamesIn } from '../src/ai/prompts';
import { attachmentSupport, claudeContent, geminiAttachmentParts } from '../src/ai/backends';
import { promptText } from '../src/ai/prompt';

const LLD = `# 4.1.2 Inspection Lot Request
SAP sends the inspection lot to Service Bus queue sbq-inspection-lot. wf-process-inspection-lot-req maps it and publishes it to Solace.
Every error is logged with the Mars AIS Common Logger. The response comes back on IBM MQ and wf-receive-inspection-lot-res forwards it.`;

function raw() {
    return {
        summary: 'Inspection lot request and response between SAP and LIMS.',
        profile: 'A',
        workflowPlan: { count: 9, reasoning: 'Request and response use different channels.', sources: ['4.1.2', 'architecture diagram'] },
        workflows: [
            { name: 'wf-process-inspection-lot-req', origin: 'named', evidence: '4.1.2', trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [{ id: 'S1', title: 'Publish to Solace', candidates: ['action.http'] }] },
            { name: 'wf-get-solace-token', origin: 'implied', evidence: 'Solace needs an OAuth token', trigger: { title: 'Child workflow', candidates: [] }, steps: [] },
            { name: 'wf-weird', origin: 'guess', trigger: { title: 'x', candidates: [] }, steps: [] },
        ],
        components: [
            { name: 'Mars AIS Common Logger', role: 'error logging', usedBy: ['wf-process-inspection-lot-req'], known: true, knownAs: 'endpoint.commonLogger' },
            { name: 'BAI Lookup', usedBy: ['wf-process-inspection-lot-req'], known: true, knownAs: 'made.up.id' },
            { name: 'Solace token service', role: 'OAuth tokens', usedBy: ['wf-get-solace-token'], known: false, question: 'How is the Solace token obtained?', severity: 'BLOCKER' },
            { name: 'solace token service', known: false },
        ],
        openQuestions: [{ id: 'Q1', severity: 'MAJOR', question: 'Which Solace topic?' }, { id: 'C1', severity: 'MINOR', question: 'Model used C1 already' }],
    };
}

test('analysis: workflow plan, origin / evidence, and only real ids count as known components', () => {
    const a = parseAnalysis(raw(), lib(), 'm');
    assert.equal(a.workflowPlan?.count, 3, 'count follows the workflows actually listed');
    assert.equal(a.workflowPlan?.reasoning, 'Request and response use different channels.');
    assert.deepEqual(a.workflowPlan?.sources, ['4.1.2', 'architecture diagram']);
    assert.equal(a.workflows[0].origin, 'named');
    assert.equal(a.workflows[1].origin, 'implied');
    assert.equal(a.workflows[1].evidence, 'Solace needs an OAuth token');
    assert.equal(a.workflows[2].origin, undefined);

    const comps = a.components!;
    assert.equal(comps.length, 3, 'duplicates (case-insensitive) dropped');
    assert.deepEqual(comps.map(c => [c.name, c.known]), [['Mars AIS Common Logger', true], ['BAI Lookup', false], ['Solace token service', false]]);
    assert.equal(comps[0].knownAs, 'endpoint.commonLogger');

    // Unknown components become component questions, asked first, with ids that do not clash.
    const cq = a.openQuestions.filter(q => q.kind === 'component');
    assert.deepEqual(cq.map(q => q.component), ['BAI Lookup', 'Solace token service']);
    assert.deepEqual(cq.map(q => q.id), ['C2', 'C3']);
    assert.equal(a.openQuestions[0].kind, 'component');
    assert.match(cq[0].question, /BAI Lookup.*sample/s, 'default question asks for a sample');
    assert.equal(cq[1].question, 'How is the Solace token obtained?');
    assert.equal(cq[0].severity, 'BLOCKER');
    assert.equal(comps[1].questionId, 'C2');
});

test('workflow names in the documents that the outline left out become questions', () => {
    assert.deepEqual(workflowNamesIn('use wf-a-b, then wf-receive-inspection-lot-res. Not xwf-no or wf-.'), ['wf-a-b', 'wf-receive-inspection-lot-res']);
    const a = parseAnalysis(raw(), lib(), 'm');
    const qs = checkWorkflowCoverage(a, LLD);
    assert.equal(qs.length, 1);
    assert.equal(qs[0].kind, 'workflow');
    assert.equal(qs[0].lldRef, 'wf-receive-inspection-lot-res');
    assert.match(qs[0].question, /no workflow for it/);
    assert.deepEqual(checkWorkflowCoverage({ ...a, openQuestions: [...a.openQuestions, ...qs] }, LLD).map(q => q.lldRef), [], 'asked once');
});

test('analyze prompt: diagrams, workflow count, known components and earlier answers', () => {
    const p = buildAnalyzePrompt({
        lib: lib(), docs: [{ name: 'lld.md', role: 'lld', text: LLD }], budgetChars: 200_000,
        answers: [{ question: 'What is BAI Lookup?', answer: 'APIM API, setting baiLookupUrl', component: 'BAI Lookup', sample: 'Document 2 (supporting)' }],
    });
    assert.match(p, /=== DIAGRAMS ===/);
    assert.match(p, /HOW MANY workflows/);
    assert.match(p, /KNOWN COMPONENTS/);
    assert.match(p, /endpoint\.commonLogger/);
    assert.match(p, /asset\.mars-global-logger-incidents/, 'shared assets are known components');
    assert.match(p, /ANSWERS ALREADY GIVEN[\s\S]*\[component BAI Lookup\] What is BAI Lookup\?\n  → ANSWER: APIM API, setting baiLookupUrl \(sample attached as Document 2 \(supporting\)\)/);
    assert.match(p, /"workflowPlan"/);
    assert.match(p, /"components"/);
});

test('session: samples are protected documents linked to their question; answers survive a new analysis', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(raw(), lib(), 'm'));
    const q = s.data.analysis!.openQuestions.find(x => x.component === 'BAI Lookup')!;
    s.answerQuestion(q.id, 'HTTP GET through APIM, setting baiLookupUrl');
    const doc = s.attachSample(q.id, 'lookup-action.json', '{"type":"Http","inputs":{"uri":"@appsetting(\'baiLookupUrl\')","headers":{"Ocp-Apim-Subscription-Key":"abcd1234secretvalue9876"}}}', []);
    assert.equal(doc.role, 'supporting');
    assert.equal(doc.sampleFor, 'BAI Lookup');
    assert.match(doc.name, /^Sample — BAI Lookup: lookup-action\.json$/);
    assert.equal(q.sampleDocId, doc.id);
    assert.deepEqual(s.componentSamples().map(x => x.component), ['BAI Lookup']);
    // Prompts name the sample by its document label, never by its file name.
    assert.deepEqual(s.givenAnswers().map(a => [a.component, a.sample]), [['BAI Lookup', 'Document 2 (supporting)']]);
    assert.deepEqual(s.componentSamples().map(x => x.name), ['Document 2 (supporting)']);

    // A second sample replaces the first.
    const doc2 = s.attachSample(q.id, 'v2.json', '{"type":"Http"}', []);
    assert.equal(s.data.documents.filter(d => d.sampleFor).length, 1);
    assert.equal(q.sampleDocId, doc2.id);

    // Analyse again: a new question about the same component keeps the answer and the sample.
    const again = raw();
    again.components[1].question = 'Reworded: how is BAI Lookup called?';
    s.setAnalysis(parseAnalysis(again, lib(), 'm'));
    const q2 = s.data.analysis!.openQuestions.find(x => x.component === 'BAI Lookup')!;
    assert.equal(q2.answer, 'HTTP GET through APIM, setting baiLookupUrl');
    assert.equal(q2.sampleDocId, doc2.id);

    s.removeDocument(doc2.id);
    assert.equal(q2.sampleDocId, undefined);
    assert.equal(q2.sampleName, undefined);
});

test('recommend prompt: components with answers and the matching sample; rule for unverified samples', () => {
    const s = new BuilderSession(newSessionData('LogicApp'));
    s.addDocument('lld.md', LLD, undefined, []);
    s.setAnalysis(parseAnalysis(raw(), lib(), 'm'));
    const q = s.data.analysis!.openQuestions.find(x => x.component === 'BAI Lookup')!;
    s.answerQuestion(q.id, 'GET via APIM');
    s.attachSample(q.id, 'lookup.json', '{"type":"Http","inputs":{"method":"GET"}}', []);
    s.startBuilding(lib(), 0);
    const p = buildRecommendPrompt({
        lib: lib(), docs: s.promptDocs(), profile: 'A', workflowName: 'wf-process-inspection-lot-req', workflowJson: '{}', hasTrigger: false,
        containers: s.containers(), cursor: s.data.cursor, outline: s.outline, openQuestions: s.data.analysis!.openQuestions, decisions: [],
        candidateIds: [], budgetChars: 200_000, components: s.data.analysis!.components, samples: s.componentSamples(),
    });
    const text = promptText(p);
    assert.match(text, /SHARED COMPONENTS[\s\S]*Mars AIS Common Logger[^\n]*known to the skills as endpoint\.commonLogger/);
    assert.match(text, /BAI Lookup[^\n]*described by the engineer \(UNVERIFIED by the catalog\)\n  ENGINEER: GET via APIM/);
    assert.match(text, /Solace token service[^\n]*UNKNOWN — not answered/);
    assert.match(text, /<<<SAMPLE for BAI Lookup — "Document 2 \(supporting\)"\n\{"type":"Http"/);
    assert.match(text, /SAMPLE: attached — see SAMPLE for BAI Lookup/);
    assert.doesNotMatch(text, /lookup\.json|lld\.md/, 'no file name reaches the prompt');
    assert.match(p.stable, /UNVERIFIED sample: <component>/, 'the rule sits in the cached prefix');
    assert.doesNotMatch(p.stable, /GET via APIM/, 'answers stay out of the cached prefix');
});

test('attachments: Claude image / document blocks, Gemini inline data, and who can read what', () => {
    const png = { name: 'a.png', mime: 'image/png', data: new Uint8Array([1, 2, 3]) };
    const pdf = { name: 'lld.pdf', mime: 'application/pdf', data: new Uint8Array([37, 80, 68, 70]) };
    const blocks = claudeContent('Describe it', 'off', [png, pdf]) as any[];
    assert.equal(blocks[0].type, 'image');
    assert.deepEqual(blocks[0].source, { type: 'base64', media_type: 'image/png', data: 'AQID' });
    assert.equal(blocks[1].type, 'document');
    assert.equal(blocks[1].source.media_type, 'application/pdf');
    assert.equal(blocks[2].type, 'text');
    assert.equal(claudeContent('plain', 'off'), 'plain', 'no attachments: unchanged');
    assert.deepEqual(geminiAttachmentParts([png]), [{ inline_data: { mime_type: 'image/png', data: 'AQID' } }]);

    assert.equal(attachmentSupport('claude', png), undefined);
    assert.equal(attachmentSupport('claude', pdf), undefined);
    assert.equal(attachmentSupport('gemini', pdf), undefined);
    assert.equal(attachmentSupport('copilot', png), undefined);
    assert.match(attachmentSupport('copilot', pdf)!, /cannot read PDF/);
    assert.match(attachmentSupport('watsonx', png)!, /text only/);
    assert.match(attachmentSupport('claude', { mime: 'image/png', data: new Uint8Array(6 * 1024 * 1024) })!, /up to 5 MB/);
    assert.match(attachmentSupport('claude', { mime: 'image/bmp', data: png.data })!, /PNG or JPEG/);
});
