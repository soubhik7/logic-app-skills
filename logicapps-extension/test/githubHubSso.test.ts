/**
 * GitHub hub behind SAML single sign-on: a token not yet authorised for the organization gets a clear,
 * actionable error that carries GitHub's own authorisation link (never a link to another site).
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { stubFetch } from './helpers';
import { fake } from './fakeCreds';
import { GitHubHub, SsoRequiredError, ssoUrl } from '../src/learning/hub';

// Fictional organization; the request id is generated at run time (fakeCreds), so no credential-shaped
// literal is committed for the secret scanner to flag.
const ORG = 'contoso';
const AUTH_LINK = `https://github.com/orgs/${ORG}/sso?authorization_request=${fake.ssoRequest}`;
const SAML_MESSAGE = `Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization. To access this repository, visit ${AUTH_LINK} and try your request again.`;
/** Any non-empty string: the stubbed GitHub never checks it. */
const TOKEN = async () => 'test-session';

function hubAnswering(headers: Record<string, string>): GitHubHub {
    const net = stubFetch(() => new Response(JSON.stringify({ message: SAML_MESSAGE }), { status: 403, headers: { 'content-type': 'application/json', ...headers } }));
    return new GitHubHub({ repository: `${ORG}/skills`, path: 'integration-skills', token: TOKEN, fetchImpl: net.fetch });
}

test('a SAML-protected organization gives an SSO error with GitHub\'s link from the X-GitHub-SSO header', async () => {
    const hub = hubAnswering({ 'x-github-sso': `required; url=${AUTH_LINK}` });
    await assert.rejects(hub.manifest(), (e: unknown) => {
        assert.ok(e instanceof SsoRequiredError);
        assert.equal(e.url, AUTH_LINK);
        assert.match(e.message, new RegExp(`${ORG} organization did not accept this GitHub account`));
        assert.match(e.message, /Choose GitHub account/);
        assert.doesNotMatch(e.message, /authorization_request/);   // the status line stays short
        return true;
    });
});

test('without the header the link is taken from the message, and only a github.com link is ever used', () => {
    assert.equal(ssoUrl('', SAML_MESSAGE), AUTH_LINK);
    assert.equal(ssoUrl('required; url=https://evil.example/sso?x=1', ''), undefined);
    assert.equal(new SsoRequiredError(ORG, undefined).url, undefined);
});

test('an ordinary 403 stays an ordinary error', async () => {
    const net = stubFetch(() => new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), { status: 403, headers: { 'content-type': 'application/json' } }));
    const hub = new GitHubHub({ repository: `${ORG}/skills`, token: TOKEN, fetchImpl: net.fetch });
    await assert.rejects(hub.manifest(), (e: unknown) => !(e instanceof SsoRequiredError) && /403 Resource not accessible/.test((e as Error).message));
});
