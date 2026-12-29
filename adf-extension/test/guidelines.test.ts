/**
 * Project guideline pages: link recognition (GitHub wiki / file, Confluence Cloud + DC, Azure
 * DevOps wiki, web, workspace file), credentials sent only to their own host, https only, no
 * redirect to another host, size cap, parsing — and how the pages reach the prompts in
 * token-saving form (build sections in the cached prefix, step sections per step).
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { stubFetch, json, lib } from './helpers';
import { resolveGuideline, fetchGuideline, parseSources, guidelineId, type Credential } from '../src/docs/guidelines';
import { splitSections } from '../src/ai/lldContext';
import { buildRecommendPrompt, buildAnalyzePrompt, buildChatPrompt, pickGuidelines, parseAnalysis, GUIDELINE_BUDGET } from '../src/ai/prompts';
import { promptSections } from '../src/ai/tokenTracker';
import { BuilderSession, newSessionData } from '../src/builder/session';

test('links are recognised and turned into the right fetch', () => {
    assert.deepEqual(resolveGuideline('https://github.com/contoso/platform/wiki/Naming-conventions'), { kind: 'githubWiki', target: 'https://raw.githubusercontent.com/wiki/contoso/platform/Naming-conventions.md', host: 'raw.githubusercontent.com', format: 'auto' });
    assert.equal(resolveGuideline('https://github.com/contoso/platform/wiki').target, 'https://raw.githubusercontent.com/wiki/contoso/platform/Home.md');
    assert.equal(resolveGuideline('https://github.com/contoso/platform/blob/main/docs/std.md').target, 'https://raw.githubusercontent.com/contoso/platform/main/docs/std.md');
    const cloud = resolveGuideline('https://contoso.atlassian.net/wiki/spaces/INT/pages/123456/Integration+standards');
    assert.deepEqual([cloud.kind, cloud.target, cloud.host], ['confluence', 'https://contoso.atlassian.net/wiki/rest/api/content/123456?expand=body.storage', 'contoso.atlassian.net']);
    assert.equal(resolveGuideline('https://wiki.contoso.com/confluence/pages/viewpage.action?pageId=77').target, 'https://wiki.contoso.com/confluence/rest/api/content/77?expand=body.storage');
    const dc = resolveGuideline('https://confluence.contoso.com/display/INT/Error+policy');
    assert.equal(dc.format, 'confluenceSearch');
    assert.match(dc.target, /rest\/api\/content\?spaceKey=INT&title=Error%20policy&expand=body\.storage$/);
    assert.throws(() => resolveGuideline('https://contoso.atlassian.net/wiki/spaces/INT/overview'), /no page id/);
    const ado = resolveGuideline('https://dev.azure.com/contoso/Integration/_wiki/wikis/Integration.wiki/42/Error-policy');
    assert.deepEqual([ado.kind, ado.target], ['adoWiki', 'https://dev.azure.com/contoso/Integration/_apis/wiki/wikis/Integration.wiki/pages/42?includeContent=true&api-version=7.1']);
    assert.equal(resolveGuideline('https://example.org/standards.html').kind, 'web');
    assert.equal(resolveGuideline('docs/standards.md').kind, 'file');
    assert.throws(() => resolveGuideline('http://example.org/x'), /Only https/);
    assert.throws(() => resolveGuideline('https://user:secret@example.org/x'), /credentials/);
    assert.deepEqual(parseSources(['a', { url: 'a' }, { url: ' b ', title: ' B ' }, 7, { title: 'no url' }]).map(s => [s.url, s.title]), [['a', undefined], ['b', 'B']]);
    assert.equal(guidelineId('x'), guidelineId('x'));
});

const creds = (map: Record<string, Credential>) => async (host: string) => map[host];

test('Confluence page: storage format to text; Basic auth only to its own host', async () => {
    const page = { title: 'Integration standards', body: { storage: { value: '<h2>Naming</h2><p>Workflows are named <strong>wf-&lt;Source&gt;to&lt;Target&gt;</strong>.</p><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">json</ac:parameter><ac:plain-text-body><![CDATA[{"retryPolicy":{"type":"exponential"}}]]></ac:plain-text-body></ac:structured-macro><table><tr><th>Env</th><th>Suffix</th></tr><tr><td>Prod</td><td>-prd</td></tr></table>' } } };
    const s = stubFetch(() => json(page));
    const got = await fetchGuideline({ url: 'https://contoso.atlassian.net/wiki/spaces/INT/pages/123456/X' }, { fetchImpl: s.fetch, credential: creds({ 'contoso.atlassian.net': { user: 'me@contoso.com', token: 'tok' }, 'other.host': { token: 'nope' } }) });
    assert.equal(got.title, 'Integration standards');
    assert.match(got.text, /## Naming/);
    assert.match(got.text, /wf-<Source>to<Target>/);
    assert.match(got.text, /"retryPolicy":\{"type":"exponential"\}/);
    assert.match(got.text, /Prod \| -prd/);
    assert.equal(s.calls[0].headers.authorization, `Basic ${Buffer.from('me@contoso.com:tok').toString('base64')}`);
    assert.equal(s.calls[0].headers.accept, 'application/json');
});

test('GitHub gets the VS Code GitHub token, never another host\'s credential; Azure DevOps uses its PAT', async () => {
    const s = stubFetch(() => new Response('# Naming\nUse PascalCase.', { status: 200, headers: { 'content-type': 'text/plain' } }));
    const got = await fetchGuideline({ url: 'https://github.com/contoso/platform/wiki/Naming' }, { fetchImpl: s.fetch, credential: creds({ 'contoso.atlassian.net': { token: 'x' } }), githubToken: async () => 'gho_123' });
    assert.equal(got.title, 'Naming');
    assert.equal(s.calls[0].headers.authorization, 'Bearer gho_123');
    const web = stubFetch(() => new Response('<html><head><title>Std</title></head><body><nav>menu</nav><main><h1>Rules</h1><p>Use Key Vault.</p></main></body></html>', { headers: { 'content-type': 'text/html' } }));
    const w = await fetchGuideline({ url: 'https://example.org/std' }, { fetchImpl: web.fetch, credential: creds({}), githubToken: async () => 'gho_123' });
    assert.equal(web.calls[0].headers.authorization, undefined, 'the GitHub token stays with GitHub');
    assert.deepEqual([w.title, w.text.includes('menu'), w.text.includes('Use Key Vault.')], ['Std', false, true]);
    const ado = stubFetch(() => json({ path: '/Error-policy', content: '# Errors\nDead-letter after 3 retries.' }));
    const a = await fetchGuideline({ url: 'https://dev.azure.com/contoso/Integration/_wiki/wikis/Integration.wiki/42/Error-policy' }, { fetchImpl: ado.fetch, credential: creds({ 'dev.azure.com': { token: 'pat' } }) });
    assert.equal(a.title, 'Error-policy');
    assert.match(a.text, /Dead-letter after 3 retries/);
    assert.equal(ado.calls[0].headers.authorization, `Basic ${Buffer.from(':pat').toString('base64')}`);
});

test('redirects: same host followed, another host refused (credentials never leave); errors are readable', async () => {
    let n = 0;
    const same = stubFetch(() => (n++ === 0 ? new Response('', { status: 302, headers: { location: '/wiki/rest/api/content/9?expand=body.storage' } }) : json({ title: 'T', body: { storage: { value: '<p>ok</p>' } } })));
    assert.equal((await fetchGuideline({ url: 'https://contoso.atlassian.net/wiki/pages/viewpage.action?pageId=1' }, { fetchImpl: same.fetch, credential: creds({}) })).title, 'T');
    assert.equal(same.calls.length, 2);
    const away = stubFetch(r => (r.url.includes('contoso') ? new Response('', { status: 302, headers: { location: 'https://login.evil.example/sso' } }) : json({})));
    await assert.rejects(fetchGuideline({ url: 'https://contoso.atlassian.net/wiki/spaces/A/pages/5/x' }, { fetchImpl: away.fetch, credential: creds({ 'contoso.atlassian.net': { token: 't' } }) }), /redirects to login\.evil\.example — not followed/);
    assert.equal(away.calls.length, 1, 'nothing was sent to the other host');
    await assert.rejects(fetchGuideline({ url: 'https://example.org/p' }, { fetchImpl: stubFetch(() => new Response('no', { status: 401 })).fetch, credential: creds({}) }), /Access denied \(401\) — add credentials for example\.org/);
    await assert.rejects(fetchGuideline({ url: 'https://example.org/p' }, { fetchImpl: stubFetch(() => new Response('x', { headers: { 'content-length': String(4 * 1024 * 1024) } })).fetch, credential: creds({}) }), /larger than 3 MB/);
    await assert.rejects(fetchGuideline({ url: 'https://contoso.atlassian.net/wiki/spaces/A/pages/5/x' }, { fetchImpl: stubFetch(() => new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } })).fetch, credential: creds({}) }), /did not answer with JSON/);
});

/** Guideline pages: the HTTP rules concern every build; a long section about unrelated SFTP polling does not. */
const GUIDE = `# Integration standards
## Naming
Workflows must be named wf-<Source>to<Target>-<Entity>. Actions use Verb_Noun.
## HTTP calls
Every HTTP action must use an exponential retry policy (count 4, interval PT15S) and a 120 s timeout.
## Logging
Each workflow must log the business key as a tracked property.
## SFTP polling
${'SFTP folders are polled every five minutes by the platform team; the folder layout is described in the SFTP runbook. '.repeat(120)}
## Service Bus settlement
Dead-letter with reason and description; never abandon a message.`;

test('pick: small guideline sets go whole; large ones by relevance, constraints first', () => {
    const secs = splitSections([{ name: 'Integration standards', role: 'supporting', text: GUIDE }]);
    assert.equal(pickGuidelines(secs.slice(0, 3), 'anything', 6000).length, 3, 'small → whole');
    const picked = pickGuidelines(secs, 'POST the invoice to the partner HTTP API with retry', 3000);
    assert.ok(picked.some(s => s.path === 'HTTP calls'));
    assert.ok(!picked.some(s => s.path === 'SFTP polling'), picked.map(s => s.path).join(' | '));
    assert.ok(picked.reduce((n, s) => n + s.text.length, 0) <= 3000);
});

test('recommend prompt: build guidelines in the cached prefix (stable across steps), step guidelines per step, tracked', () => {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.addDocument('lld.md', '# LLD\n## 4 Data flow\n1. Receive from Service Bus.\n2. POST the invoice to the partner HTTP API.\n3. Complete the message.', undefined, []);
    s.setAnalysis(parseAnalysis({
        summary: 'Invoices to a partner API.', profile: 'A',
        workflows: [{ name: 'wf-Inv', trigger: { title: 'Queue', candidates: ['trigger.serviceBus.queue.peekLock'] }, steps: [
            { id: 'S1', title: 'POST the invoice to the partner HTTP API', container: 'Try', candidates: ['action.http'] },
            { id: 'S2', title: 'Dead-letter on failure', container: 'Catch', candidates: ['op.serviceBus.deadLetterQueueMessageV2'] },
        ] }], openQuestions: [],
    }, lib(), 'm'));
    s.startBuilding(lib(), 0);
    const docs = [{ name: 'Integration standards', role: 'supporting' as const, text: GUIDE }];
    const bc = s.buildContext(lib(), { version: 'v1', docs });
    assert.ok(bc.guidelines.stable.length > 0 && bc.guidelines.stable.reduce((n, x) => n + x.text.length, 0) <= GUIDELINE_BUDGET.build);
    assert.equal(s.buildContext(lib(), { version: 'v1', docs }).fresh, false);
    assert.equal(s.buildContext(lib(), { version: 'v2', docs }).fresh, true, 'new guideline text → recomputed');
    const used: string[] = [];
    const ctx = (cursor: string) => ({
        lib: lib(), docs: s.promptDocs(), profile: 'A' as const, workflowName: 'wf-Inv', workflowJson: '{}', hasTrigger: true, containers: s.containers(), cursor,
        outline: s.outline, openQuestions: [], decisions: [], candidateIds: s.candidateIds(lib()), budgetChars: 300_000,
        guidelines: bc.guidelines, onGuideline: (g: { path: string }) => used.push(g.path),
    });
    const p1 = buildRecommendPrompt(ctx('Try'));
    const p2 = buildRecommendPrompt(ctx('Catch'));
    assert.equal(p1.stable, p2.stable, 'guidelines do not break the cached prefix');
    assert.match(p1.stable, /=== PROJECT GUIDELINES \(team pages, sensitive values protected — sections for this build\) ===/);
    assert.match(p1.stable, /never override the governed skills/);
    assert.match(p1.stable, /exponential retry policy/);
    assert.ok(p1.stable.indexOf('BUILD SKILL RULES') < p1.stable.indexOf('PROJECT GUIDELINES'), 'beside the skills, after them');
    assert.ok(!p1.stable.includes('folder layout is described in the SFTP runbook'), 'unrelated long section is not sent whole');
    assert.match(p1.stable, /GUIDELINE MAP/);
    assert.ok(used.includes('HTTP calls'));
    const ids = promptSections(p1).map(x => x.id);
    assert.ok(ids.includes('guidelines') && ids.includes('guidelineMap'), ids.join(','));
    // Analysis: guidelines that concern the LLD.
    const a = buildAnalyzePrompt({ lib: lib(), docs: s.promptDocs(), budgetChars: 120_000, guidelines: pickGuidelines(bc.guidelines.sections, s.promptDocs()[0].text, GUIDELINE_BUDGET.analyze) });
    assert.match(a, /PROJECT GUIDELINES \(team pages, sensitive values protected — sections that concern this LLD\)/);
});

test('priority: must pages always go in (with extra room), low pages give way, the prompt tags them and states the conflict order', () => {
    const page = (name: string, priority: 'must' | 'high' | 'normal' | 'low', topics: string[]) =>
        ({ name, role: 'supporting' as const, priority, text: topics.map(t => `## ${t}\n${`${t} rule text. `.repeat(60)}`).join('\n\n') });
    const secs = splitSections([
        page('Logging standard', 'must', ['Correlation ids', 'Log levels']),
        page('Team wiki', 'normal', ['HTTP retry policy', 'Service Bus sessions', 'Naming of queues', 'Deploy pipeline']),
        page('Old notes', 'low', ['HTTP retry policy history']),
    ]);
    const picked = pickGuidelines(secs, 'POST the invoice to the partner HTTP API with retry policy', 4000);
    const docs = picked.map(s => s.doc);
    assert.ok(docs.filter(d => d === 'Logging standard').length === 2, 'both must sections are sent although they do not match the step');
    assert.ok(picked.some(s => s.path === 'HTTP retry policy' && s.doc === 'Team wiki'), 'the relevant normal section is sent');
    assert.ok(docs.indexOf('Logging standard') < docs.indexOf('Team wiki'), 'must pages come first');
    const normalOnly = pickGuidelines(secs.filter(s => s.doc !== 'Logging standard'), 'POST the invoice to the partner HTTP API with retry policy', 2500);
    assert.equal(normalOnly[0]?.doc, 'Team wiki', 'at equal relevance a low page gives way to a normal one');

    const p = buildChatPrompt({ lib: lib(), question: 'retry?', entryIds: [], skills: [], guidelines: picked });
    assert.match(p, /<<<GUIDELINE \[MUST FOLLOW\] Logging standard › Correlation ids/);
    assert.match(p, /When two pages disagree, follow the higher priority/);
    assert.doesNotMatch(buildChatPrompt({ lib: lib(), question: 'retry?', entryIds: [], skills: [], guidelines: normalOnly.map(s => ({ ...s, priority: undefined })) }), /page priorities/, 'no priority text without priorities');

    assert.deepEqual(parseSources([{ url: 'https://x.test/a', priority: 'must' }, { url: 'https://x.test/b', priority: 'bogus' }, { url: 'https://x.test/c', priority: 'normal' }, 'https://x.test/d']),
        [{ url: 'https://x.test/a', priority: 'must' }, { url: 'https://x.test/b' }, { url: 'https://x.test/c' }, { url: 'https://x.test/d' }]);
});
