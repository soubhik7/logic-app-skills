/**
 * Claude through the Claude Code command line: locked down to text, the sign-in never read or passed on, a claude.ai
 * plan only in the personal build. The end-to-end part starts a stand-in `claude`; no test uses the real one.
 */
import { test, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    ClaudeCliBackend, CLAUDE_CLI_NOT_FOUND, CLAUDE_CLI_PLAN_BLOCKED, CLAUDE_CLI_SIGNED_OUT,
    claudeArgs, claudeEnv, explainClaudeFailure, locateClaude, parseClaudeOutput, readSignIn,
} from '../src/ai/claudeCli';
import type { RunRequest, RunResult } from '../src/ai/cli';
import { AiEngine } from '../src/ai/engine';
import { PERSONAL_BUILD } from '../src/shared/buildKind';

const PLAN = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'pro', email: 'jane@example.com', orgName: 'Example Org' };
const KEYED = { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' };
const CLOUD = { loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' };
const answer = (result: string, over: object = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, usage: { input_tokens: 2, cache_creation_input_tokens: 549, cache_read_input_tokens: 15328, output_tokens: 9 }, ...over });
const done = (stdout: string, extra: Partial<RunResult> = {}): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false, cancelled: false, truncated: false, ...extra });

function backend(status: object, reply: (r: RunRequest) => RunResult = () => done(answer('{"a":1}')), planAllowed = true) {
    const seen: Array<RunRequest & { files: Record<string, string>; mode?: number }> = [];
    let checks = 0;
    const b = new ClaudeCliBackend(() => ({ planAllowed }), async r => {
        if (r.args.includes('status')) { checks++; return done(JSON.stringify(status)); }
        const files = Object.fromEntries(fs.readdirSync(r.cwd).map(f => [f, fs.readFileSync(path.join(r.cwd, f), 'utf8')]));
        seen.push({ ...r, files, mode: fs.statSync(r.cwd).mode & 0o777 });
        return reply(r);
    }, () => (process.platform === 'win32' ? 'C:\\tools\\claude.exe' : '/usr/local/bin/claude'));
    return { b, seen, checks: () => checks };
}
const creds = { apiKey: '' };

test('claude cli: no tools, MCP servers, skills, hooks or saved session; only the user\'s own settings', () => {
    const args = claudeArgs('sonnet', 'high', '/tmp/x/instructions.txt');
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    assert.equal(at('--tools'), '', 'no tool at all');
    assert.equal(at('--output-format'), 'json');
    assert.equal(at('--permission-mode'), 'dontAsk');
    assert.equal(at('--permission-prompts'), 'none');
    assert.equal(at('--setting-sources'), 'user', 'settings of a project never count');
    assert.equal(at('--system-prompt-file'), '/tmp/x/instructions.txt');
    for (const f of ['-p', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) { assert.ok(args.includes(f), f); }
    assert.ok(!args.some(a => /dangerously|bypass|allowedTools|add-dir/i.test(a)));
    assert.throws(() => claudeArgs('--dangerously-skip-permissions', 'high'), /Invalid model/);
});

test('claude cli: keys and tokens of the extension host are not passed; cloud variables only for a cloud provider', () => {
    const host = { PATH: '/usr/bin', HOME: '/home/u', CLAUDE_CONFIG_DIR: '/home/u/.c', ANTHROPIC_API_KEY: 'made-up-key', ANTHROPIC_AUTH_TOKEN: 'made-up', CLAUDE_CODE_OAUTH_TOKEN: 'made-up', GITHUB_TOKEN: 'made-up', NODE_OPTIONS: '--require x', CLAUDECODE: '1', AWS_REGION: 'us-east-1', AWS_SECRET_ACCESS_KEY: 'made-up' };
    const env = claudeEnv(host);
    assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CONFIG_DIR', 'HOME', 'NO_COLOR', 'PATH']);
    const cloud = claudeEnv({ ...host, CLAUDE_CODE_USE_BEDROCK: '1' });
    assert.equal(cloud.AWS_REGION, 'us-east-1');
    assert.equal(cloud.ANTHROPIC_API_KEY, undefined);
    assert.equal(cloud.GITHUB_TOKEN, undefined);
});

test('claude cli: found on PATH, then in the installer\'s folder, then inside the Claude Code extension', () => {
    const find = (files: string[], o: object = {}, p = '/usr/bin:bin') => locateClaude({ extensionDir: '/ext/anthropic.claude-code', ...o }, { PATH: p }, 'linux', f => files.includes(f), '/home/u');
    const inExt = '/ext/anthropic.claude-code/resources/native-binary/claude';
    assert.equal(find(['/usr/bin/claude', '/home/u/.local/bin/claude', inExt]), '/usr/bin/claude');
    assert.equal(find(['/home/u/.local/bin/claude', inExt]), '/home/u/.local/bin/claude');
    assert.equal(find([inExt]), inExt);
    assert.equal(find(['bin/claude']), undefined, 'a relative PATH entry is skipped');
    assert.throws(() => find([], { executable: '/usr/bin/python3' }), /claudeCode\.path must be the full path of claude/);
});

test('claude cli: which sign-ins may be used — a plan only when allowed, an unknown kind counts as a plan', () => {
    const read = (d: object, allowed: boolean) => readSignIn(JSON.stringify(d), allowed)!;
    assert.deepEqual(read(PLAN, true), { state: 'ready', account: 'plan', plan: 'pro' }, 'no e-mail, no organization');
    assert.deepEqual(read(PLAN, false), { state: 'planBlocked', account: 'plan', plan: 'pro' });
    assert.deepEqual(read(KEYED, false), { state: 'ready', account: 'api' });
    assert.deepEqual(read(CLOUD, false), { state: 'ready', account: 'cloud' });
    assert.equal(read({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' }, false).state, 'planBlocked');
    assert.equal(read({ loggedIn: true, authMethod: 'something_new' }, false).state, 'planBlocked');
    assert.equal(read({ ...KEYED, subscriptionType: 'max' }, false).state, 'planBlocked');
    assert.equal(read({ loggedIn: false, authMethod: 'none' }, true).state, 'signedOut');
    assert.equal(readSignIn('not json', true), undefined);
    assert.equal(PERSONAL_BUILD, false, 'every build is the shareable one unless package:personal says otherwise');
});

test('claude cli: the fixed part is the cached system prompt, the rest goes in on stdin, the folder is private and removed', async () => {
    const { b, seen, checks } = backend(PLAN);
    let usage: unknown;
    const text = await b.complete({ stable: 'RULES of the build', dynamic: 'STEP S1' }, creds, 'sonnet', { effort: 'low', onUsage: u => { usage = u; } });
    assert.equal(text, '{"a":1}');
    const r = seen[0];
    assert.deepEqual(r.files, { 'instructions.txt': 'RULES of the build' });
    assert.equal(r.input, 'STEP S1');
    assert.ok(!r.args.join(' ').includes('RULES') && !r.args.join(' ').includes('STEP'), 'nothing of the prompt on the command line');
    assert.equal(r.args[r.args.indexOf('--effort') + 1], 'low');
    if (process.platform !== 'win32') { assert.equal(r.mode, 0o700); }
    assert.ok(!fs.existsSync(r.cwd), 'removed afterwards');
    assert.deepEqual(usage, { inputTokens: 2, outputTokens: 9, cacheReadTokens: 15328, cacheWriteTokens: 549 });
    await b.complete('just text', creds, 'opus');
    assert.deepEqual([seen[1].input, seen[1].files, seen[1].args.includes('--system-prompt')], ['just text', {}, true]);
    assert.equal(checks(), 1, 'the sign-in is not checked again for every request');
});

test('claude cli: a plan sign-in sends nothing in a shareable build', async () => {
    const { b, seen } = backend(PLAN, undefined, false);
    await assert.rejects(b.complete('x', creds, 'sonnet'), (e: Error) => e.message === CLAUDE_CLI_PLAN_BLOCKED);
    assert.deepEqual(await b.validate(), { ok: false, error: CLAUDE_CLI_PLAN_BLOCKED });
    assert.deepEqual(await b.listModels(), []);
    assert.equal(seen.length, 0);
    const ok = backend(CLOUD, undefined, false);
    assert.equal(await ok.b.complete('x', creds, 'sonnet'), '{"a":1}');
    assert.deepEqual((await ok.b.listModels()).map(m => m.id), ['sonnet', 'opus', 'haiku']);
});

test('claude cli: failures say what to do, without folders or account data', async () => {
    const why = (r: Partial<RunResult>, said = '') => explainClaudeFailure(done('', { code: 1, ...r }), said, '/tmp/lab-claude-x', 600_000);
    assert.equal(why({}, 'Not logged in · Please run /login'), CLAUDE_CLI_SIGNED_OUT);
    assert.match(why({}, "You've hit your session limit · resets 5pm"), /usage limit: You've hit your session limit · resets 5pm/);
    assert.match(why({ stderr: "error: unknown option '--safe-mode'" }), /too old .* update it/);
    assert.equal(why({ timedOut: true }), 'Claude Code did not answer within 600 s');
    assert.equal(why({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) }), CLAUDE_CLI_NOT_FOUND);
    assert.ok(!why({ stderr: `failed in /tmp/lab-claude-x and ${os.homedir()}/a` }).includes(os.homedir()));
    // is_error comes with subtype "success": it must never be taken for the answer.
    const { b } = backend(PLAN, () => done(answer('Not logged in · Please run /login', { is_error: true }), { code: 1 }));
    await assert.rejects(b.complete('x', creds, 'sonnet'), (e: Error) => e.message === CLAUDE_CLI_SIGNED_OUT);
    assert.equal(b.signInView.state, 'signedOut', 'Settings shows it too');
    assert.equal(parseClaudeOutput(`warning\n${answer('B')}\n`)!.text, 'B');
    // A small helper call of Claude Code is part of the cost, but not the model that answered.
    const priced = parseClaudeOutput(answer('C', { total_cost_usd: 0.0035008, modelUsage: { 'claude-haiku-5-5': { costUSD: 0.0001288 }, 'claude-sonnet-5-5': { costUSD: 0.003372, canonicalModel: 'claude-sonnet-5-5' } } }))!.usage;
    assert.deepEqual([priced.costUsd, priced.model], [0.0035008, 'claude-sonnet-5-5']);
    assert.ok(!('costUsd' in parseClaudeOutput(answer('D'))!.usage), 'an older version reports none');
    assert.equal(parseClaudeOutput('{"type":"system"}'), undefined);
    const stop = new AbortController(); stop.abort();
    await assert.rejects(backend(PLAN).b.complete('x', creds, 'sonnet', { signal: stop.signal }), /^Error: Cancelled$/);
});

// ── Through the engine, with a real process ──
let dir = '';
const PATH0 = process.env.PATH;
before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-fake-claude-'));
    fs.writeFileSync(path.join(dir, 'claude'), `#!${process.execPath}
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
if (a[0] === 'auth') { process.stdout.write(fs.readFileSync(path.join(${JSON.stringify(dir)}, 'status.json'), 'utf8')); process.exit(0); }
const file = a[a.indexOf('--system-prompt-file') + 1];
const input = fs.readFileSync(0, 'utf8');
const said = { model: a[a.indexOf('--model') + 1], system: a.includes('--system-prompt-file') ? fs.readFileSync(file, 'utf8') : '', input, key: process.env.ANTHROPIC_API_KEY || '', folder: fs.readdirSync('.') };
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(said), usage: { input_tokens: 3, output_tokens: 5 } }));
`, { mode: 0o755 });
});
after(() => { process.env.PATH = PATH0; fs.rmSync(dir, { recursive: true, force: true }); });

test('claude cli: end to end through the engine — nothing is started until it is used, no key is asked for', { skip: process.platform === 'win32' }, async () => {
    process.env.PATH = `${dir}${path.delimiter}${PATH0}`;
    process.env.ANTHROPIC_API_KEY = 'made-up-key-of-the-host';
    try {
        const state = new Map<string, unknown>();
        const context: any = { globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } }, secrets: { get: async () => undefined, store: async () => { throw new Error('nothing to store'); }, delete: async () => undefined } };
        const ai = new AiEngine(context, () => undefined);
        const tile = () => ai.view().providers.find(p => p.id === 'claude-cli')!;
        fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify(PLAN));
        await ai.refresh();
        assert.equal(ai.view().claudeCli.state, 'unknown', 'not started for somebody who does not use it');
        await ai.checkClaudeCli();
        assert.deepEqual([ai.view().claudeCli.state, tile().configured, tile().needsKey], ['planBlocked', false, false], 'this is the shareable build');
        ai.select('claude-cli');
        assert.match(ai.view().reason ?? '', /does not allow other products to use a plan sign-in/);
        await assert.rejects((await ai.client()).complete('x'), /plan sign-in/);
        assert.ok(!JSON.stringify(ai.view()).includes('jane@example.com'), 'the account never reaches the webview');

        fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify(KEYED));
        await ai.checkClaudeCli();
        assert.deepEqual([ai.view().ready, ai.view().model, tile().configured], [true, 'sonnet', true]);
        assert.deepEqual((await ai.listModels('claude-cli')).map(m => m.id), ['sonnet', 'opus', 'haiku']);
        const client = await ai.client();
        assert.deepEqual([client.provider, client.cachesPrefix, client.schemas], ['claude-cli', true, false]);
        const said = JSON.parse(await client.complete({ stable: 'RULES', dynamic: 'STEP mail joe@acme.io' }, undefined, true));
        assert.deepEqual([said.model, said.system, said.folder, said.key], ['sonnet', 'RULES', ['instructions.txt'], '']);
        assert.ok(said.input.startsWith('STEP mail ') && !said.input.includes('joe@acme.io'), 'the privacy guard runs before it');
        assert.match(client.canRead({ mime: 'image/png', data: new Uint8Array(1) }) ?? '', /text-only/);
        assert.deepEqual(await ai.validate('claude-cli'), { ok: true });
    } finally { process.env.PATH = PATH0; delete process.env.ANTHROPIC_API_KEY; }
});
