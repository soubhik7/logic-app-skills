/**
 * End to end: the header numbers belong to the current build session — skills / entries seen by the
 * AI and token use start at zero with New — while the token history keeps every session.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { activate } from '../src/extension';
import { SKILLS_DIR, lib } from './helpers';
import type { SessionView } from '../src/shared/types';

const LLD = `# LLD — invoices to partner
## 4 Data flow
1. Every night at 02:00 UTC start the pipeline (schedule trigger).
2. POST the invoices to the partner API (global parameter Invoice_ApiBaseUrl).`;

let root = '';
let panel: any;
let nextId = 1;
const globalStore = new Map<string, unknown>();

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

before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-sessions-'));
    __test.workspaceRoot = root;
    __test.config.set('skillsPath', SKILLS_DIR);
    __test.config.set('tokens.responseCache', false);
    __test.config.set('privacy.protectMyIdentity', false);
    __test.warningChoice = 'Start new session';
    const sched = lib().codeViewObject('trigger.schedule')!;
    __test.modelReply = (prompt: string) => prompt.includes('next step IS the trigger') ? JSON.stringify({ recommendations: [{
        kind: 'trigger', name: sched.name, catalogId: 'trigger.schedule', stepRef: 'TRIGGER', title: 'Nightly schedule',
        rationale: 'LLD 4 step 1', skillRules: ['TRG-01', 'TRG-02'], confidence: 'high',
        definition: sched.value,
    }] }) : JSON.stringify({
        summary: 'Invoices to a partner.', profile: 'A', profileReason: 'Scheduled batch',
        workflows: [{ name: 'PL_Invoices', trigger: { title: 'Nightly schedule', candidates: ['trigger.schedule'] }, steps: [{ id: '2', title: 'POST', container: '$root', candidates: ['action.webActivity'] }] }],
        openQuestions: [],
    });
    const store = () => ({ store: globalStore, get(k: string, d?: unknown) { return this.store.has(k) ? this.store.get(k) : d; }, async update(k: string, v: unknown) { this.store.set(k, v); }, keys() { return [...this.store.keys()]; } });
    const ctx: any = {
        globalState: store(),
        secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose() { /* */ } }) },
        extension: { packageJSON: { version: '9.9.9' } },
        subscriptions: [],
        extensionPath: path.resolve(SKILLS_DIR, '..', '..', 'adf-extension'),
        extensionUri: Uri.file(path.resolve(SKILLS_DIR, '..', '..', 'adf-extension')),
        workspaceState: { store: new Map(), get(k: string) { return this.store.get(k); }, async update(k: string, v: unknown) { this.store.set(k, v); } },
    };
    activate(ctx);
    __test.commands.get('adfBuilder.open')!();
    panel = __test.panels[__test.panels.length - 1];
    panel.send({ type: 'ready' });
});

after(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('the header counts what the AI saw in this session, out of the whole library', async () => {
    let s = await api('init') as SessionView;
    assert.deepEqual(s.skillUsage.seen, { skills: [], entries: 0, readSkills: 0, readEntries: 0 });
    await api('addPasted', { name: 'lld.md', text: LLD });
    s = await api('analyze') as SessionView;
    const seen = s.skillUsage.seen;
    assert.ok(seen.skills.length > 0 && seen.skills.length < s.skills.skillCount, `${seen.skills.length} of ${s.skills.skillCount}`);
    assert.ok(seen.skills.includes('standards-project') && seen.skills.includes('governance-grounding'), seen.skills.join(','));
    assert.ok(s.tokenUsage.totals.inputTokens > 0);
    assert.equal(s.tokenUsage.history!.sessions.length, 1);
    assert.equal(s.tokenUsage.history!.sessions[0].current, true);
});

test('New starts the session at zero tokens and zero skills seen; the history keeps the finished one', async () => {
    const before = await api('init') as SessionView;
    const spent = before.tokenUsage.totals.inputTokens;
    await api('newSession');
    let s = await api('init') as SessionView;
    assert.equal(s.tokenUsage.totals.inputTokens, 0);
    assert.equal(s.tokenUsage.totals.requests, 0);
    assert.equal(s.tokenUsage.calls.length, 0);
    assert.equal(s.tokenUsage.session?.id, s.sessionId);
    assert.deepEqual(s.skillUsage.seen, { skills: [], entries: 0, readSkills: 0, readEntries: 0 });
    const h = s.tokenUsage.history!;
    assert.equal(h.sessions.length, 2);
    assert.equal(h.sessions[1].title, 'PL_Invoices');
    assert.equal(h.sessions[1].endedBy, 'new-session');
    assert.equal(h.sessions[1].totals.inputTokens, spent);
    assert.ok((h.sessions[1].skillsSeen ?? 0) > 0);
    assert.equal(h.allTime.inputTokens, spent);

    await api('addPasted', { name: 'lld2.md', text: LLD });
    s = await api('analyze') as SessionView;
    assert.equal(s.tokenUsage.history!.allTime.inputTokens, spent + s.tokenUsage.totals.inputTokens, 'all sessions = earlier + this one');
    assert.ok(globalStore.has('adfBuilder.tokenHistory.v1'), 'the history is kept in global state');

    s = await api('clearTokenHistory') as SessionView;
    assert.equal(s.tokenUsage.history!.sessions.length, 1);
    assert.equal(s.tokenUsage.history!.sessions[0].current, true);
});

test('skill grades: every skill is graded; accepting a step adds build evidence to the skills that shaped it', async () => {
    let s = await api('init') as SessionView;
    assert.equal(s.skillGrades.length, s.skills.skillCount);
    const before = s.skillGrades.find(g => g.skill === 'adf-triggers')!;
    await api('startBuilding', { index: 0 });
    for (let i = 0; i < 200 && !(s = await api('init') as SessionView).pending; i++) { await new Promise(r => setTimeout(r, 10)); }
    assert.ok(s.pending, s.lastError);
    s = await api('accept', { index: 0 }) as SessionView;
    const after = s.skillGrades.find(g => g.skill === 'adf-triggers')!;
    assert.equal(after.evidence, before.evidence + 1);
    assert.equal(after.outcomes.accepted, (before.outcomes.accepted ?? 0) + 1);
    assert.ok(s.skillGrades.find(g => g.skill === 'adf-catalog')!.evidence >= 1, 'the catalog shape counts too');
    s = await api('resetSkillGrades') as SessionView;
    assert.equal(s.skillGrades.find(g => g.skill === 'adf-triggers')!.evidence, 0);
});

test('guideline priority: set on add, changed later, kept in the setting', async () => {
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'standards.md'), '# Standards\n## Logging\nAlways log the correlation id.');
    let s = await api('guidelinesAdd', { url: 'docs/standards.md', title: 'Standards', priority: 'must' }) as SessionView;
    assert.equal(s.guidelines.sources[0].priority, 'must');
    assert.deepEqual(__test.config.get('guidelines.sources'), [{ url: 'docs/standards.md', title: 'Standards', priority: 'must' }]);
    s = await api('guidelinesSetPriority', { url: 'docs/standards.md', priority: 'low' }) as SessionView;
    assert.equal(s.guidelines.sources[0].priority, 'low');
    s = await api('guidelinesSetPriority', { url: 'docs/standards.md', priority: 'normal' }) as SessionView;
    assert.deepEqual(__test.config.get('guidelines.sources'), [{ url: 'docs/standards.md', title: 'Standards' }], 'normal is the default and not stored');
    await assert.rejects(api('guidelinesSetPriority', { url: 'docs/standards.md', priority: 'urgent' }), /Unknown priority/);
});
