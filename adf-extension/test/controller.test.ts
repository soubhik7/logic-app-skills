/**
 * End-to-end test of the extension host against the in-memory vscode mock and a fake Copilot
 * model: activate → open panel → add LLD (PII redacted) → analyze → recommend/accept loop
 * (auto-advance) → done → save (create-only) → agent tool round trip → chat /catalog.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri, CancellationTokenSource } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR, lib, stubFetch, json, sse, anthropicSse, CLAUDE_MODEL_JSON } from './helpers';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD I004512 — Nightly invoices to partner API
Author: Jane Doe
Contact: jane.doe@acme-corp.com
## 4 Data flow
1. Run every night at 02:00 UTC (schedule trigger).
2. POST the invoices to the partner API (global parameter Invoice_ApiBaseUrl), path /invoices.`;

const PIPELINE = 'PL_Invoice_To_Partner';
const WEB_POST = { type: 'WebActivity', typeProperties: { url: "@concat(pipeline().globalParameters.Invoice_ApiBaseUrl, '/invoices')", method: 'POST', body: '{}' }, policy: { retry: 3, retryIntervalInSeconds: 10, timeout: '0.00:10:00' } };

let root = '';
let panel: any;
let nextId = 1;
let claudeCalls: Array<{ url: string; body: any }> = [];

async function api(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = nextId++;
    panel.send({ type: 'api', id, method, params });
    for (let i = 0; i < 400; i++) {
        const r = panel.posted.find((m: any) => m.type === 'apiResponse' && m.id === id);
        if (r) { if (r.error) { throw new Error(r.error); } return r.result; }
        await new Promise(res => setTimeout(res, 5));
    }
    throw new Error(`no response to ${method}`);
}

async function waitFor(pred: (s: SessionView) => boolean, what: string): Promise<SessionView> {
    for (let i = 0; i < 200; i++) {
        const s = await api('init') as SessionView;
        if (pred(s)) { return s; }
        await new Promise(res => setTimeout(res, 10));
    }
    throw new Error(`timed out waiting for ${what}`);
}

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-e2e-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    const sched = lib().codeViewObject('trigger.schedule')!;
    __test.modelReply = (prompt: string) => {
        if (prompt.includes('produce a BUILD OUTLINE')) {
            return 'Here is the outline:\n```json\n' + JSON.stringify({
                summary: 'Nightly invoices to a partner API.', profile: 'A', profileReason: 'Scheduled batch',
                workflows: [{
                    name: PIPELINE,
                    trigger: { title: 'Nightly schedule', lldRef: '4 step 1', candidates: ['trigger.schedule'] },
                    steps: [{ id: '2', title: 'POST invoices', lldRef: '4 step 2', candidates: ['action.webActivity'] }],
                }],
                openQuestions: [{ id: 'Q1', severity: 'MINOR', question: 'Concurrency?' }],
            }) + '\n```';
        }
        if (prompt.includes('next step IS the trigger')) {
            return JSON.stringify({ recommendations: [{ kind: 'trigger', name: sched.name, catalogId: 'trigger.schedule', stepRef: 'TRIGGER', title: 'Nightly trigger', rationale: 'LLD 4 step 1 (TRG-01)', definition: sched.value, confidence: 'high' }] });
        }
        if (!prompt.includes('Post_Invoice_To_Partner')) {
            return JSON.stringify({ recommendations: [
                { kind: 'action', name: 'Post_Invoice_To_Partner', catalogId: 'action.webActivity', stepRef: '2', title: 'POST invoices', rationale: 'LLD 4 step 2',
                    definition: WEB_POST },
                { kind: 'action', name: 'Call_Partner_Via_Pipeline', catalogId: 'action.executePipeline', title: 'Alternative', rationale: 'child pipeline', definition: { type: 'ExecutePipeline', typeProperties: { pipeline: { referenceName: 'PL_Child', type: 'PipelineReference' }, waitOnCompletion: true } } },
            ] });
        }
        return JSON.stringify({ done: true, doneReason: 'All LLD steps are built.', recommendations: [] });
    };
    // Claude goes through the real Anthropic SDK against this stubbed network.
    const net = stubFetch(r => {
        if (r.url.includes('api.anthropic.com/v1/models/')) { return json(CLAUDE_MODEL_JSON); }
        if (r.url.includes('api.anthropic.com/v1/models')) { return json({ data: [CLAUDE_MODEL_JSON], has_more: false, first_id: 'claude-opus-5-5', last_id: 'claude-opus-5-5' }); }
        if (r.url.includes('api.anthropic.com/v1/messages')) {
            const content = r.body?.messages?.[0]?.content;
            const prompt = Array.isArray(content) ? content.map((b: any) => String(b?.text ?? '')).join('') : String(content ?? '');
            return sse(anthropicSse(__test.modelReply(prompt)));
        }
        return json({ error: 'unexpected' }, 404);
    });
    claudeCalls = net.calls;
    (globalThis as any).fetch = net.fetch;
    const mapStore = () => ({ store: new Map<string, unknown>(), get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const secrets = new Map<string, string>();
    const ctx: any = {
        globalState: mapStore(),
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); }, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
        subscriptions: [],
        extensionPath: path.resolve(SKILLS_DIR, '..', '..', 'adf-extension'),
        extensionUri: Uri.file(path.resolve(SKILLS_DIR, '..', '..', 'adf-extension')),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('adfBuilder.open')!();
    panel = __test.panels[0];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('panel html carries a nonce CSP and the bundled webview', () => {
    assert.match(panel.webview.html, /Content-Security-Policy/);
    assert.match(panel.webview.html, /script-src 'nonce-[0-9a-f]{32}'/);
    assert.match(panel.webview.html, /media[\\/]webview[\\/]assets[\\/]index\.js/);   // mock Uri uses the OS separator
});

test('session starts with skills loaded and a Copilot model', async () => {
    const s = await api('init') as SessionView;
    assert.equal(s.skills.ok, true);
    assert.equal(s.skills.source, 'setting');
    assert.equal(s.ai.provider, 'copilot');
    assert.equal(s.ai.ready, true);
    assert.equal(s.ai.model, 'fake-copilot');
    assert.equal(s.extensionVersion, '9.9.9');
    assert.deepEqual(s.prefs, { theme: 'auto', accent: 'azure', language: 'auto' });
});

test('LLD is redacted, analyzed and built step by step to done, then saved', async () => {
    let s = await api('addPasted', { name: 'lld.md', text: LLD }) as SessionView;
    assert.equal(s.documents[0].role, 'lld');
    assert.ok(s.documents[0].redactedTotal >= 2);

    s = await api('analyze');
    assert.equal(s.phase, 'outline');
    assert.equal(s.analysis!.workflows[0].name, PIPELINE);
    assert.ok(__test.prompts.every(p => !p.includes('jane.doe@acme-corp.com') && !p.includes('Jane Doe')), 'PII reached the model');

    await api('startBuilding', { index: 0 });
    s = await waitFor(x => !!x.pending, 'trigger recommendation');
    assert.equal(s.pending!.recommendations[0].kind, 'trigger');
    assert.equal(s.pending!.recommendations[0].tier, 'coreWdl');
    assert.equal(s.cursor, '$root');

    await api('accept', { index: 0 });
    s = await waitFor(x => !!x.pending && x.pending.recommendations[0]?.kind === 'action', 'action recommendation');
    assert.equal(s.pending!.recommendations.length, 2);
    assert.equal(s.pending!.recommendations[0].containerLabel, 'Pipeline (top level)');
    assert.ok(s.triggerName);

    await api('accept', { index: 0 });
    s = await waitFor(x => !!x.pending?.done, 'done');
    assert.equal(s.steps.length, 2);
    assert.equal(s.analysis!.workflows[0].steps[0].status, 'done');
    // The model says "done", but nothing in this outline handles a failed POST: the run fails, and that is reported.
    assert.deepEqual(s.issues.filter(i => i.severity === 'error'), []);
    assert.ok(s.issues.some(i => i.severity === 'warning' && /^ERR-0/.test(i.rule ?? '')), JSON.stringify(s.issues));

    s = await api('save');
    assert.ok(s.saved, s.lastError);
    const wfFile = path.join(root, 'src', 'DataFactory', 'pipeline', `${PIPELINE}.json`);
    const wf = JSON.parse(fs.readFileSync(wfFile, 'utf8'));
    assert.equal(wf.name, PIPELINE);
    assert.ok(wf.properties.activities.some((a: any) => a.name === 'Post_Invoice_To_Partner'));
    assert.ok(fs.existsSync(path.join(root, 'src', 'DataFactory', 'trigger', 'TR_Daily_0200_UTC.json')));
    assert.ok(fs.existsSync(path.join(root, 'src', 'DataFactory', 'globalParameters', 'DataFactory.json')));
    const report = fs.readFileSync(path.join(root, 'src', 'DataFactory', `GENERATION-REPORT-${PIPELINE}.md`), 'utf8');
    assert.match(report, /Post_Invoice_To_Partner/);
    assert.doesNotMatch(report, /jane\.doe@acme-corp\.com|Jane Doe/);
});

test('after completion the user can go back to Documents / Outline and return to the workflow', async () => {
    let s = await api('init') as SessionView;
    const steps = s.steps.length;
    assert.ok(steps >= 2 && s.saved);
    s = await api('backToOutline');
    assert.equal(s.phase, 'outline');
    assert.equal(s.canResumeBuild, true);
    s = await api('backToSetup');
    assert.equal(s.phase, 'setup');
    s = await api('backToBuild');
    assert.equal(s.phase, 'build');
    assert.equal(s.steps.length, steps, 'nothing lost');
    assert.ok(s.saved);
    // "Start building" on the outline asks before replacing the workflow; cancelling keeps it.
    await api('backToOutline');
    __test.warningChoice = undefined;
    s = await api('startBuilding', { index: 0 });
    assert.equal(s.phase, 'outline');
    assert.equal(s.steps.length, steps);
    assert.ok(__test.messages.some(m => /Start building again\?/.test(m)));
    s = await api('backToBuild');
    assert.equal(s.phase, 'build');
});

test('one live version per workflow: a new version moves the live one to <project>.versions; nothing is deleted', async () => {
    const dir = path.join(root, 'src', 'DataFactory');
    const wfFile = path.join(dir, 'pipeline', `${PIPELINE}.json`);
    const kept = path.join(root, 'src', 'DataFactory.versions', PIPELINE);
    fs.writeFileSync(wfFile, '{"marker":true}');
    // Unchanged since it was saved: nothing is written and nothing is asked.
    __test.messages.length = 0;
    __test.warningChoice = 'Save new version';
    let s = await api('save') as SessionView;
    assert.ok(s.saved);
    assert.ok(__test.messages.some(m => /Already saved/.test(m)));
    assert.ok(!__test.messages.some(m => /Save this as its new version/.test(m)));
    assert.ok(!fs.existsSync(kept));
    // Changed: the button says "new version"; saving moves the live one to v1 and takes its place.
    s = await api('undo') as SessionView;
    assert.equal(s.saved, undefined);
    assert.equal(s.saveAsNewVersion, true);
    s = await api('save') as SessionView;
    assert.ok(__test.messages.some(m => new RegExp(`${PIPELINE} already exists\\. Save this as its new version`).test(m)));
    assert.equal(fs.readFileSync(path.join(kept, 'v1', 'pipeline', `${PIPELINE}.json`), 'utf8'), '{"marker":true}', 'the previous version is kept as it was');
    assert.ok(fs.existsSync(path.join(kept, 'v1', 'GENERATION-REPORT.md')), 'with its report');
    assert.notEqual(fs.readFileSync(wfFile, 'utf8'), '{"marker":true}', 'the new version is live');
    assert.equal(s.settings.workflowName, PIPELINE, 'the name stays clean');
    assert.equal(s.saved?.version, 2);
    assert.equal(s.saved?.archived?.split(path.sep).join('/'), `src/DataFactory.versions/${PIPELINE}/v1`);
    assert.match(fs.readFileSync(path.join(dir, `GENERATION-REPORT-${PIPELINE}.md`), 'utf8'), new RegExp(`\\| Version \\| 2 \\(earlier versions, not deployed: \`src[\\\\/]DataFactory\\.versions[\\\\/]${PIPELINE}\`\\) \\|`));
    assert.deepEqual(fs.readdirSync(path.join(dir, 'pipeline')), [`${PIPELINE}.json`], 'one live pipeline file in the project');
    // Cancelling writes nothing.
    await api('addNodes', { container: '', text: '{"type":"Wait","typeProperties":{"waitTimeInSeconds":5}}', name: 'Wait_Note' });
    __test.warningChoice = undefined;
    s = await api('save') as SessionView;
    assert.equal(s.saved, undefined);
    assert.deepEqual(fs.readdirSync(kept), ['v1']);
    // "Save under another name" makes a separate workflow and keeps the live one as it is.
    __test.warningChoice = 'Save under another name';
    __test.inputBoxValue = 'PL_Invoice_To_Partner_copy';
    s = await api('save') as SessionView;
    assert.ok(fs.existsSync(path.join(dir, 'pipeline', 'PL_Invoice_To_Partner_copy.json')));
    assert.equal(s.settings.workflowName, 'PL_Invoice_To_Partner_copy');
    assert.equal(s.saved?.version, 1);
    assert.deepEqual(fs.readdirSync(kept), ['v1'], 'nothing moved');
    __test.warningChoice = undefined;
    __test.inputBoxValue = undefined;
});

test('Copilot agent tool: proposal waits for the user decision in the panel', async () => {
    await api('dismiss');
    const tool = __test.tools.get('adfBuilder_proposeStep');
    const cts = new CancellationTokenSource();
    const result: Promise<any> = tool.invoke({ input: { kind: 'action', name: 'Wait Audit', catalogId: 'action.wait', title: 'Audit', rationale: 'test', definition: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 } } } }, cts.token);
    const s = await waitFor(x => x.pending?.source === 'copilot-agent', 'agent proposal');
    assert.equal(s.pending!.recommendations[0].name, 'Wait_Audit');
    await api('accept', { index: 0 });
    const text = (await result).content[0].value as string;
    assert.match(text, /ACCEPTED/);
    assert.match(text, /Wait_Audit/);
});

test('catalog tool and @adf /catalog answer from the skills', async () => {
    const tool = __test.tools.get('adfBuilder_searchCatalog');
    const r = await tool.invoke({ input: { query: 'nightly schedule trigger', kind: 'trigger' } }, new CancellationTokenSource().token);
    assert.match(r.content[0].value, /^trigger\.schedule/);

    const chunks: string[] = [];
    const stream = { markdown: (s: string) => chunks.push(s), progress: () => undefined, button: () => undefined };
    const participant = __test.participants.get('adfBuilder.agent');
    await participant.handler({ command: 'catalog', prompt: 'http retry', references: [], model: undefined }, {}, stream, new CancellationTokenSource().token);
    assert.match(chunks.join(''), /action\.webActivity/);
});

test('live tracker shows which skills and files each step used', async () => {
    const s = await api('init') as SessionView;
    const u = s.skillUsage;
    const kinds = u.activities.map(a => a.kind);
    assert.ok(kinds.includes('analyze') && kinds.includes('recommend') && kinds.includes('checks') && kinds.includes('save'), kinds.join(','));
    const rec = u.activities.find(a => a.kind === 'recommend' && a.label.includes('trigger'))!;
    assert.equal(rec.status, 'done');
    const files = rec.uses.map(x => x.file);
    assert.ok(files.includes('adf-catalog/assets/catalog/triggers.json'));
    assert.ok(files.includes('standards-project/assets/rules.json'));
    assert.ok(files.includes('governance-grounding/assets/rules.json'));
    assert.ok(rec.uses.some(x => x.item === 'trigger.schedule' && x.purpose === 'ground recommendation (tier)'));
    const checks = u.activities.find(a => a.kind === 'checks')!;
    assert.ok(checks.uses.some(x => x.file === 'governance-grounding/assets/verified-registry.json'));
    assert.ok(u.activities.some(a => a.kind === 'tool'), 'agent tool calls are tracked');
    assert.ok(u.skills.find(x => x.skill === 'adf-catalog')!.files.length >= 2);
    const report = fs.readFileSync(path.join(root, 'src', 'DataFactory', `GENERATION-REPORT-${PIPELINE}.md`), 'utf8');
    assert.match(report, /## Skills used/);
});

test('settings: theme, accent and language are stored and validated', async () => {
    let s = await api('setPrefs', { theme: 'midnight', accent: '#ff8800', language: 'ja' }) as SessionView;
    assert.deepEqual(s.prefs, { theme: 'midnight', accent: '#ff8800', language: 'ja' });
    s = await api('setPrefs', { theme: 'neon', accent: 'javascript:1', language: 'xx' });
    assert.deepEqual(s.prefs, { theme: 'midnight', accent: '#ff8800', language: 'ja' }, 'invalid values are ignored');
});

test('settings: switching the AI engine to Claude uses the stored key and the chosen model', async () => {
    let s = await api('aiSelect', { provider: 'claude' }) as SessionView;
    assert.equal(s.ai.provider, 'claude');
    assert.equal(s.ai.ready, false);
    assert.match(s.ai.reason!, /API key/);
    const v = await api('aiValidate', { provider: 'claude', apiKey: 'sk-ant-e2e' }) as { ok: boolean };
    assert.equal(v.ok, true);
    s = await api('aiSaveKey', { provider: 'claude', apiKey: 'sk-ant-e2e' });
    assert.equal(s.ai.ready, true);
    assert.equal(s.ai.model, 'claude-opus-5-5');
    assert.ok(!JSON.stringify(s).includes('sk-ant-e2e'), 'the key never reaches the webview');
    const models = await api('aiListModels', { provider: 'claude' }) as { models: Array<{ id: string }> };
    assert.deepEqual(models.models.map(m => m.id), ['claude-opus-5-5']);

    // A recommendation now goes to Claude (Japanese UI → human text requested in Japanese).
    await api('dismiss');
    const before = claudeCalls.filter(c => c.url.includes('/v1/messages')).length;
    await api('recommend', { feedback: 'check error handling' });
    s = await waitFor(x => !x.busy && (!!x.pending || !!x.lastError), 'claude recommendation');
    assert.equal(s.lastError, undefined);
    const sent = claudeCalls.filter(c => c.url.includes('/v1/messages'));
    assert.equal(sent.length, before + 1);
    const body = sent[sent.length - 1].body;
    assert.equal(body.model, 'claude-opus-5-5');
    assert.equal(body.fallbacks, 'default');
    // Split prompt: the stable prefix carries a 1-hour cache breakpoint, the per-step part does not.
    const blocks = body.messages[0].content as Array<{ type: string; text: string; cache_control?: { type: string; ttl?: string } }>;
    assert.ok(Array.isArray(blocks) && blocks.length === 2, 'two text blocks');
    assert.deepEqual(blocks[0].cache_control, { type: 'ephemeral', ttl: '1h' });
    assert.equal(blocks[1].cache_control, undefined);
    assert.match(blocks[0].text, /=== OUTPUT ===/);
    assert.match(blocks[0].text, /in Japanese/);
    assert.match(blocks[1].text, /ENGINEER FEEDBACK[\s\S]*check error handling/);
    assert.match(blocks[1].text, /=== NOW ===/);

    s = await api('aiForgetKey', { provider: 'claude' });
    assert.equal(s.ai.ready, false);
    await api('aiSelect', { provider: 'copilot' });
});

test('settings: IBM Bob stores its key and team id in secret storage; a bad team id is refused, an empty one clears it', async () => {
    let s = await api('init') as SessionView;
    const bob = s.ai.providers.find(p => p.id === 'bob')!;
    assert.deepEqual({ label: bob.label, needsKey: bob.needsKey, configured: bob.configured }, { label: 'IBM Bob', needsKey: true, configured: false });
    await assert.rejects(api('aiSaveKey', { provider: 'bob', apiKey: 'bob-e2e-key-123', teamId: 'team 1 & calc' }), /Team ID may only contain/);
    s = await api('init') as SessionView;
    assert.equal(s.ai.providers.find(p => p.id === 'bob')!.configured, false, 'nothing is stored after a refused save');
    s = await api('aiSaveKey', { provider: 'bob', apiKey: 'bob-e2e-key-123', teamId: 'team-1' });
    assert.equal(s.ai.providers.find(p => p.id === 'bob')!.configured, true);
    assert.equal(s.ai.bob.teamId, 'team-1');
    assert.ok(!JSON.stringify(s).includes('bob-e2e-key-123'), 'the key never reaches the webview');
    const models = await api('aiListModels', { provider: 'bob' }) as { models: Array<{ id: string }> };
    assert.deepEqual(models.models.map(m => m.id), ['auto']);
    s = await api('aiSaveKey', { provider: 'bob', apiKey: '••••••••', teamId: '' });
    assert.equal(s.ai.bob.teamId, '', 'an empty team id clears it (Inference key)');
    assert.equal(s.ai.providers.find(p => p.id === 'bob')!.configured, true, 'the stored key is kept');
    s = await api('aiForgetKey', { provider: 'bob' });
    assert.equal(s.ai.providers.find(p => p.id === 'bob')!.configured, false);
});

test('commands open the settings and the skills tracker in the panel', async () => {
    const before = panel.posted.length;
    await __test.commands.get('adfBuilder.selectAiEngine')!();
    await __test.commands.get('adfBuilder.showSkillsTracker')!();
    const ui = panel.posted.slice(before).filter((m: any) => m.type === 'ui');
    assert.deepEqual(ui, [{ type: 'ui', open: 'settings', tab: 'ai' }, { type: 'ui', open: 'skills' }]);
});

test('token saver: an identical analysis is answered from the local response cache — no model call', async () => {
    await api('setPrefs', { language: 'auto' });
    await api('aiSelect', { provider: 'copilot' });
    const seen: string[] = [];
    const orig = __test.modelReply;
    __test.modelReply = (p: string) => { seen.push(p); return orig(p); };
    try {
        const before = __test.messages.length;
        const s = await api('analyze') as SessionView;
        assert.equal(s.lastError, undefined);
        assert.equal(seen.length, 0, 'no request was sent to the model');
        assert.ok(s.analysis!.workflows.length > 0);
        assert.ok(__test.messages.slice(before).some(m => /answered from the local response cache/.test(m)), __test.messages.slice(before).join('\n'));
        // The command empties the cache; the next identical analysis asks the model again.
        await __test.commands.get('adfBuilder.clearAiCache')!();
        await api('analyze');
        assert.equal(seen.length, 1);
        // The token tracker saw every call: Copilot counts come from the model's tokenizer.
        const v = await api('init') as SessionView;
        const tu = v.tokenUsage;
        assert.ok(tu.totals.localHits >= 1, 'the local-cache hit is tracked');
        assert.ok(tu.totals.savedTokens > 0);
        assert.ok(tu.calls.some(c => c.kind === 'recommend' && c.source === 'tokenizer' && c.sections.some(x => x.id === 'governance')), 'recommend calls with sections');
        assert.ok(tu.calls.some(c => c.provider === 'claude' && c.costUsd !== undefined && c.priceBasis === 'api'), 'the Claude call is priced');
        assert.ok(tu.forecast && tu.forecast.provider === 'copilot');
        assert.equal(tu.forecast!.price, undefined, 'no price for the fake Copilot model');
    } finally {
        __test.modelReply = orig;
    }
});

test('project guidelines: a workspace page is read, PII-redacted, cited beside the skills and tracked', async () => {
    await api('setPrefs', { language: 'auto' });
    await api('aiSelect', { provider: 'copilot' });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'integration-standards.md'), '# Integration standards\n## HTTP calls\nEvery HTTP action must use an exponential retry policy.\n## Contacts\nAsk ops.lead@contoso-example.com before changing a queue.\n');
    __test.config.set('guidelines.sources', ['docs/integration-standards.md']);
    await __test.commands.get('adfBuilder.refreshGuidelines')!();
    let s = await api('init') as SessionView;
    const g = s.guidelines.sources[0];
    assert.equal(g.status, 'ok', g.error);
    assert.equal(g.kind, 'file');
    assert.ok((g.redactions ?? 0) >= 1, 'the e-mail address was redacted');
    const before = __test.prompts.length;
    s = await api('analyze') as SessionView;
    assert.equal(s.lastError, undefined);
    const prompt = __test.prompts.slice(before).join('\n');
    assert.match(prompt, /PROJECT GUIDELINES/);
    assert.match(prompt, /exponential retry policy/);
    assert.doesNotMatch(prompt, /ops\.lead@contoso-example\.com/);
    assert.ok(s.skillUsage.skills.some(x => x.skill === 'project-guidelines'), 'shown in the skills tracker');
    // Removing the page takes it out of the next prompt.
    s = await api('guidelinesRemove', { url: 'docs/integration-standards.md' }) as SessionView;
    assert.equal(s.guidelines.sources.length, 0);
    __test.config.delete('guidelines.sources');
});

test('Settings → Build controls: the switches show the VS Code settings and write them; unknown keys are refused', async () => {
    let s = await api('init') as SessionView;
    assert.deepEqual(s.buildControls, { slimPrompt: true, repairFindings: true, stepTemplates: true, prepareAhead: true, ruleSteps: true, chooseEntryByRule: true, factReferences: false, strictValues: false, autoFix: true, autoReview: false }, 'package.json defaults');
    s = await api('buildSetting', { key: 'strictValues', value: true }) as SessionView;
    assert.equal(s.buildControls.strictValues, true);
    assert.equal(__test.config.get('build.strictValues'), true);
    s = await api('buildSetting', { key: 'factReferences', value: true }) as SessionView;
    s = await api('buildSetting', { key: 'chooseEntryByRule', value: false }) as SessionView;
    assert.deepEqual([s.buildControls.factReferences, s.buildControls.chooseEntryByRule], [true, false]);
    await assert.rejects(api('buildSetting', { key: 'skillsPath', value: true }), /Unknown build setting/);
    await assert.rejects(api('buildSetting', { key: '__proto__', value: true }), /Unknown build setting/);
    for (const k of ['build.strictValues', 'build.factReferences', 'build.chooseEntryByRule']) { __test.config.delete(k); }
});
