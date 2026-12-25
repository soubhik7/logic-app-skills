/**
 * GitHub skills hub with several GitHub accounts signed in to VS Code (a personal one and the organization one).
 * The hub uses VS Code's own sign-in only: when the organization's SAML SSO refuses the default account, an
 * account already signed in that can read the hub is used instead — silently, existing sessions only — and an
 * account chosen in the settings is never swapped for another one.
 */
import { test, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { __test, Uri } from './mocks/vscode';
import { stubFetch, json, writeTarGz } from './helpers';
import { fake } from './fakeCreds';
import { LearningService } from '../src/learningService';

const ORG = 'contoso';
// Session strings only (the stubbed GitHub compares them); not credential-shaped.
const PERSONAL = { label: 'octo-personal', token: 'session-personal' };
const ORG_ACCOUNT = { label: `octo_${ORG}`, token: 'session-org' };
const enc = (s: string) => new TextEncoder().encode(s);

/** A private repo of the organization: only the organization account may read it; others get the SAML answer. */
function orgGitHub() {
    const tgz = writeTarGz([
        { path: `${ORG}-skills-abc/VERSION`, data: enc('9.9.9\n') },
        { path: `${ORG}-skills-abc/skills/logicapps-catalog/assets/index.json`, data: enc('{"entries":[]}') },
    ]);
    return stubFetch(r => {
        const auth = r.headers.authorization ?? '';
        if (auth !== `Bearer ${ORG_ACCOUNT.token}`) {
            if (!auth) { return json({ message: 'Not Found' }, 404); }
            const link = `https://github.com/orgs/${ORG}/sso?authorization_request=${fake.ssoRequest}`;
            return new Response(JSON.stringify({ message: `Resource protected by organization SAML enforcement. visit ${link}` }), { status: 403, headers: { 'content-type': 'application/json', 'x-github-sso': `required; url=${link}` } });
        }
        const u = r.url.replace('https://api.github.com', '');
        if (u.startsWith(`/repos/${ORG}/skills/contents/skills-manifest.json`)) { return new Response('{"treeHash":"t1","files":{}}', { status: 200 }); }
        if (u.startsWith(`/repos/${ORG}/skills/contents/`)) { return json({ message: 'Not Found' }, 404); }
        if (u === `/repos/${ORG}/skills/git/ref/heads/main`) { return json({ object: { sha: 'abc' } }); }
        if (u === `/repos/${ORG}/skills/tarball/abc`) { return new Response(tgz, { status: 200 }); }
        return json({ message: `unexpected ${r.method} ${u}` }, 500);
    });
}

function service(fetchImpl: typeof fetch) {
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-acct-'));
    const state = new Map<string, unknown>();
    const context = { globalStorageUri: Uri.file(storage), globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc = new LearningService(context as any, { onChange: () => undefined, log: () => undefined, reloadSkills: () => undefined, model: async () => { throw new Error('no model'); }, fetchImpl });
    return { svc, storage };
}

const created: Array<{ svc: LearningService; storage: string }> = [];
afterEach(() => {
    for (const c of created.splice(0)) { c.svc.dispose(); fs.rmSync(c.storage, { recursive: true, force: true }); }
    for (const k of ['hub.kind', 'hub.repository', 'hub.account', 'learning.shareObservations', 'learning.runAgent']) { __test.config.delete(k); }
    __test.githubAccounts = undefined;
});

function githubHub(account?: string) {
    __test.config.set('hub.kind', 'github');
    __test.config.set('hub.repository', `${ORG}/skills`);
    __test.config.set('learning.runAgent', false);
    if (account) { __test.config.set('hub.account', account); }
}

test('the SAML-refused default account is replaced by the organization account already signed in to VS Code', async () => {
    __test.githubAccounts = [PERSONAL, ORG_ACCOUNT];   // personal is VS Code's default
    githubHub();
    const net = orgGitHub();
    const c = service(net.fetch); created.push(c);
    await c.svc.syncNow(true);
    assert.equal(__test.config.get('hub.account'), ORG_ACCOUNT.label, 'the organization account is remembered');
    const v = c.svc.view();
    assert.equal(v.hub.error, undefined, String(v.hub.error));
    assert.equal(v.hub.account, ORG_ACCOUNT.label);
    assert.equal(v.skills?.version, '9.9.9');
    // Only sessions VS Code already had were used: the two accounts' own tokens, nothing else.
    const sent = new Set(net.calls.map(x => x.headers.authorization).filter(Boolean));
    assert.deepEqual([...sent].sort(), [`Bearer ${ORG_ACCOUNT.token}`, `Bearer ${PERSONAL.token}`].sort());
});

test('with only a refused account the card says so and offers the account choice', async () => {
    __test.githubAccounts = [PERSONAL];
    githubHub();
    const c = service(orgGitHub().fetch); created.push(c);
    await c.svc.syncNow(true);
    const v = c.svc.view();
    assert.equal(v.hub.ssoRequired, true);
    assert.match(v.hub.error ?? '', /did not accept this GitHub account/);
    assert.doesNotMatch(v.hub.error ?? '', /authorization_request/);
    assert.equal(__test.config.get('hub.account'), undefined);
});

test('an account chosen in the settings that is not signed in to VS Code is never swapped for another one', async () => {
    __test.githubAccounts = [PERSONAL];
    githubHub(ORG_ACCOUNT.label);
    const net = orgGitHub();
    const c = service(net.fetch); created.push(c);
    await c.svc.syncNow(true);
    assert.equal(net.calls.filter(x => x.headers.authorization).length, 0, 'no other account\'s token was sent');
    assert.equal(c.svc.view().hub.needsSignIn, true);
});
