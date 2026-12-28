import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    BobBackend, BOB_MODEL, BOB_NOT_FOUND, BOB_TOOL_GROUPS, bobArgs, bobEnv, bobUsage, explainFailure, invocation, locateBob, parseBobOutput, runProcess, scrub,
    type RunRequest, type RunResult,
} from '../src/ai/bob';

const KEY = 'bob-key-0123456789abcdef';
const ok = (text: string, stats: Record<string, unknown> = { input_tokens: 120, output_tokens: 8, cache_read_tokens: 40, cache_write_tokens: 0 }) =>
    JSON.stringify({ type: 'result', timestamp: '2026-12-16T10:00:00Z', status: 'success', stats, last_message: text });
const result = (stdout: string, extra: Partial<RunResult> = {}): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false, cancelled: false, truncated: false, ...extra });

/** A backend whose runner records the request instead of starting a process. */
function fakeBackend(reply: (r: RunRequest) => RunResult, opts = { maxCost: 5 }) {
    const seen: Array<RunRequest & { entries: string[] }> = [];
    const backend = new BobBackend(() => ({ executable: '', ...opts }), async r => {
        seen.push({ ...r, entries: fs.readdirSync(r.cwd) });
        return reply(r);
    }, () => (process.platform === 'win32' ? 'C:\\tools\\bob.exe' : '/usr/local/bin/bob'));
    return { backend, seen };
}

test('bob: every tool group, MCP and subagents are off; ask mode, turn and cost caps; never trusted, license never accepted', () => {
    const args = bobArgs('/tmp/lab-bob-x', 5);
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    assert.equal(args[0], 'run');
    assert.equal(at('--format'), 'json');
    assert.equal(at('--mode'), 'ask');
    assert.deepEqual(at('--disable-tool-groups').split(',').sort(), [...BOB_TOOL_GROUPS].sort());
    for (const g of ['read', 'edit', 'execute', 'browser', 'mcp', 'skill', 'todo', 'subagent', 'mode']) { assert.ok(BOB_TOOL_GROUPS.includes(g as never), `${g} is disabled`); }
    assert.ok(args.includes('--disable-mcp'));
    assert.ok(args.includes('--disable-subagents'));
    assert.ok(args.includes('--command-security'));
    assert.equal(at('--max-turns'), '3');
    assert.equal(at('--max-cost'), '5');
    assert.equal(at('--workspace'), '/tmp/lab-bob-x');
    assert.equal(at('--config-dir'), '/tmp/lab-bob-x');
    assert.ok(!args.includes('--trust'), 'the folder is never marked trusted');
    assert.ok(!args.includes('--accept-license'), 'the IBM license is never accepted for the user');
    assert.ok(!args.includes('--team-id'));
    assert.equal(bobArgs('/w', 1000)[bobArgs('/w', 1000).indexOf('--max-cost') + 1], '100', 'the cap is clamped');
    assert.deepEqual(bobArgs('/w', 5, 'team-42').slice(-2), ['--team-id', 'team-42']);
    assert.throws(() => bobArgs('/w', 5, 'team 42 & calc'), /Team ID may only contain/);
});

test('bob: the child gets an allow-listed environment plus BOB_API_KEY — no other secret of the extension host', () => {
    const env = bobEnv(KEY, { PATH: '/usr/bin', Path: 'C:\\Windows', HOME: '/home/u', https_proxy: 'http://proxy:8080', ANTHROPIC_API_KEY: 'sk-ant-x', GITHUB_TOKEN: 'ghp_x', NODE_OPTIONS: '--require evil.js', ELECTRON_RUN_AS_NODE: '1', VSCODE_IPC_HOOK: 'x', BOB_API_KEY: 'stale' });
    assert.equal(env.BOB_API_KEY, KEY);
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.Path, 'C:\\Windows');
    assert.equal(env.https_proxy, 'http://proxy:8080', 'corporate proxies keep working');
    for (const k of ['ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'VSCODE_IPC_HOOK']) { assert.equal(env[k], undefined, `${k} is not passed`); }
});

test('bob: locating the executable — user path checked, relative PATH entries skipped, npm folder fallback', () => {
    const files = new Set(['C:\\npm-global\\bob.cmd', 'C:\\Users\\u\\AppData\\Roaming\\npm\\bob.cmd', 'C:\\tools\\bob.exe', 'bob.exe', '/opt/bob/bin/bob']);
    const exists = (p: string) => files.has(p);
    assert.equal(locateBob('', { PATH: 'bin;.;C:\\npm-global' }, 'win32', exists), 'C:\\npm-global\\bob.cmd');
    assert.equal(locateBob('', { Path: '.;C:\\empty', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', exists), 'C:\\Users\\u\\AppData\\Roaming\\npm\\bob.cmd');
    assert.equal(locateBob('', { PATH: 'C:\\empty' }, 'win32', exists), undefined);
    assert.equal(locateBob('', { PATH: 'relative/bin:/opt/bob/bin' }, 'linux', exists), '/opt/bob/bin/bob');
    assert.equal(locateBob('C:\\tools\\BOB.EXE', {}, 'win32', p => p.toLowerCase() === 'c:\\tools\\bob.exe'), 'C:\\tools\\BOB.EXE');
    assert.throws(() => locateBob('bob.exe', {}, 'win32', exists), /full path/);
    assert.throws(() => locateBob('C:\\tools\\calc.exe', {}, 'win32', exists), /full path/, 'only an executable named bob is accepted');
    assert.throws(() => locateBob('/usr/bin/python3', {}, 'linux', exists), /full path/);
});

test('bob: a .exe starts directly; an npm bob.cmd shim goes through cmd.exe with quoted, checked arguments', () => {
    assert.deepEqual(invocation('C:\\tools\\bob.exe', ['run', '--mode', 'ask'], {}, 'win32'), { command: 'C:\\tools\\bob.exe', args: ['run', '--mode', 'ask'], verbatim: false });
    assert.deepEqual(invocation('/usr/local/bin/bob', ['run'], {}, 'linux'), { command: '/usr/local/bin/bob', args: ['run'], verbatim: false });
    const inv = invocation('C:\\Program Files\\nodejs\\bob.cmd', ['run', '--disable-tool-groups', 'read,edit', '--workspace', 'C:\\Temp\\lab-bob-1'], { SystemRoot: 'C:\\Windows' }, 'win32');
    assert.equal(inv.command, 'C:\\Windows\\System32\\cmd.exe');
    assert.equal(inv.verbatim, true);
    assert.deepEqual(inv.args, ['/d', '/s', '/c', '""C:\\Program Files\\nodejs\\bob.cmd" run --disable-tool-groups "read,edit" --workspace C:\\Temp\\lab-bob-1"']);
    for (const bad of ['C:\\Temp\\a&calc', 'C:\\Temp\\%PATH%', 'C:\\Temp\\a"b', 'C:\\Temp\\a|b', 'x\ny']) {
        assert.throws(() => invocation('C:\\npm\\bob.cmd', ['run', '--workspace', bad], {}, 'win32'), /cannot be started safely/, bad);
    }
});

test('bob: the json result is found in clean, logged or pretty-printed output', () => {
    assert.equal(parseBobOutput(ok('{"a":1}'))!.text, '{"a":1}');
    assert.equal(parseBobOutput(`starting…\r\nwarn: x\r\n${ok('B')}\r\n`)!.text, 'B');
    assert.equal(parseBobOutput(`log\n${JSON.stringify(JSON.parse(ok('C')), null, 2)}\n`)!.text, 'C');
    assert.equal(parseBobOutput(`${ok('D')}\ntrailing log line`)!.text, 'D');
    assert.equal(parseBobOutput('{"type":"message","text":"no result"}'), undefined);
    assert.equal(parseBobOutput('Error: not signed in'), undefined);
    assert.deepEqual(bobUsage({ input_tokens: 10, output_tokens: 2, cache_read_tokens: 5, cache_write_tokens: -1 }), { inputTokens: 10, outputTokens: 2, cacheReadTokens: 5, cacheWriteTokens: 0 });
    assert.equal(bobUsage({ input_tokens: 10, session_costs: 0.12 }).costUsd, 0.06, 'Bobcoins at 0.50 USD');
    assert.ok(!('costUsd' in bobUsage({ session_costs: 'x' })), 'no made-up cost');
});

test('bob: failures are explained without the key, the temp folder or the home folder', () => {
    const ws = path.join(os.tmpdir(), 'lab-bob-abc');
    const r = (stderr: string, extra: Partial<RunResult> = {}) => explainFailure(result('', { code: 1, stderr, ...extra }), KEY, ws, 300_000);
    assert.match(r(`401 Unauthorized: invalid API key ${KEY}`), /rejected the API key/);
    assert.doesNotMatch(r(`401 Unauthorized: invalid API key ${KEY}`), new RegExp(KEY));
    assert.match(r('You must accept the license agreement'), /run `bob` once in a terminal/);
    assert.match(r('team id is required for general keys'), /Team ID/);
    assert.match(r(`failed in ${ws}`), /<temp>/);
    assert.match(r('', { error: Object.assign(new Error('spawn bob ENOENT'), { code: 'ENOENT' }) }), /was not found/);
    assert.match(r('', { timedOut: true }), /within 300 s/);
    assert.equal(r('', { cancelled: true }), 'Cancelled');
    assert.equal(scrub(`${os.homedir()}${path.sep}x`, KEY), `~${path.sep}x`);
});

test('bob: the prompt goes on stdin, the key only in the environment, Bob works in an empty temp folder removed afterwards', async () => {
    const { backend, seen } = fakeBackend(() => result(ok('{"step":"ok"}')));
    let usage: unknown;
    const prompt = { stable: 'RULES: answer JSON. ', dynamic: 'NOW: recommend the trigger' };
    const text = await backend.complete(prompt, { apiKey: KEY, teamId: 'team-7' }, BOB_MODEL, { onUsage: u => { usage = u; } });
    assert.equal(text, '{"step":"ok"}');
    assert.deepEqual(usage, { inputTokens: 120, outputTokens: 8, cacheReadTokens: 40, cacheWriteTokens: 0 });
    const r = seen[0];
    assert.equal(r.input, 'RULES: answer JSON. NOW: recommend the trigger', 'whole prompt on stdin');
    const line = [r.command, ...r.args].join(' ');
    assert.ok(!line.includes(KEY), 'the key is never on the command line');
    assert.ok(!line.includes('recommend the trigger'), 'the prompt is never on the command line');
    assert.equal(r.env.BOB_API_KEY, KEY);
    assert.deepEqual(r.entries, [], 'the workspace Bob sees is empty');
    assert.match(path.basename(r.cwd), /^lab-bob-/);
    assert.equal(r.args[r.args.indexOf('--workspace') + 1], r.cwd);
    assert.equal(r.args[r.args.indexOf('--team-id') + 1], 'team-7');
    assert.equal(fs.existsSync(r.cwd), false, 'the temp folder is deleted afterwards');
});

test('bob: a stopped run, an empty answer, attachments, a bad team id, a missing CLI and cancellation are refused clearly', async () => {
    const stopped = fakeBackend(() => result(JSON.stringify({ type: 'result', status: 'error', stats: {}, last_message: 'Cost limit reached' }), { code: 1 }));
    await assert.rejects(stopped.backend.complete('p', { apiKey: KEY }, BOB_MODEL), /IBM Bob stopped: Cost limit reached.*maxCostPerCall \(now 5 Bobcoins\)/);
    const empty = fakeBackend(() => result(ok('  ')));
    await assert.rejects(empty.backend.complete('p', { apiKey: KEY }, BOB_MODEL), /empty response/);
    const png = { name: 'd.png', mime: 'image/png', data: new Uint8Array([1, 2, 3]) };
    await assert.rejects(empty.backend.complete('p', { apiKey: KEY }, BOB_MODEL, { attachments: [png] }), /text-only/);
    await assert.rejects(empty.backend.complete('p', { apiKey: KEY, teamId: 'a b' }, BOB_MODEL), /Team ID may only contain/);
    const missing = new BobBackend(() => ({ maxCost: 5 }), async () => result(''), () => undefined);
    await assert.rejects(missing.complete('p', { apiKey: KEY }, BOB_MODEL), new RegExp(BOB_NOT_FOUND.slice(0, 30).replace(/[()]/g, '\\$&')));
    const ctl = new AbortController();
    ctl.abort();
    await assert.rejects(empty.backend.complete('p', { apiKey: KEY }, BOB_MODEL, { signal: ctl.signal }), /Cancelled/);
    assert.equal(empty.seen.length, 1, 'nothing was started for the refused calls');
});

test('bob: test connection sends one short prompt with at most 1 Bobcoin; models are auto-routed', async () => {
    const { backend, seen } = fakeBackend(() => result(ok('OK')), { maxCost: 5 });
    assert.deepEqual(await backend.validate({ apiKey: KEY }), { ok: true });
    assert.equal(seen[0].args[seen[0].args.indexOf('--max-cost') + 1], '1');
    assert.match(seen[0].input, /OK/);
    assert.deepEqual(await backend.validate({ apiKey: '' }), { ok: false, error: 'API key is empty' });
    const bad = fakeBackend(() => result('', { code: 1, stderr: `Error: 401 invalid api key ${KEY}` }));
    const v = await bad.backend.validate({ apiKey: KEY });
    assert.equal(v.ok, false);
    assert.match(v.error!, /rejected the API key/);
    assert.doesNotMatch(v.error!, new RegExp(KEY));
    assert.deepEqual((await backend.listModels({ apiKey: KEY })).map(m => m.id), [BOB_MODEL]);
    assert.deepEqual(await backend.listModels({ apiKey: '' }), []);
});

/** A stand-in `bob` that reports what it received: arguments, environment, working folder and stdin. */
function fakeBobCli(): { exe: string; dir: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-fakebob-'));
    const script = `
const fs = require('fs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
    if (input === 'HANG') { setTimeout(() => undefined, 120000); return; }
    const report = {
        argv: process.argv.slice(2),
        key: process.env.BOB_API_KEY,
        leaked: Object.keys(process.env).filter(k => /LAB_TEST_SECRET/i.test(k)),
        cwd: process.cwd(),
        entries: fs.readdirSync(process.cwd()),
        input,
    };
    process.stdout.write('bob: starting\\n' + JSON.stringify({ type: 'result', status: 'success', stats: { input_tokens: 3, output_tokens: 1 }, last_message: JSON.stringify(report) }) + '\\n');
});`;
    if (process.platform === 'win32') {
        fs.writeFileSync(path.join(dir, 'fakebob.js'), script);
        const exe = path.join(dir, 'bob.cmd');
        fs.writeFileSync(exe, `@"${process.execPath}" "%~dp0fakebob.js" %*\r\n`);
        return { exe, dir };
    }
    const exe = path.join(dir, 'bob');
    fs.writeFileSync(exe, `#!${process.execPath}\n${script}`, { mode: 0o755 });
    return { exe, dir };
}

test('bob end to end: a real process gets the locked-down arguments, the key and the prompt — and nothing else', async () => {
    const fake = fakeBobCli();
    process.env.LAB_TEST_SECRET_TOKEN = 'must-not-leak';
    try {
        const backend = new BobBackend(() => ({ executable: fake.exe, maxCost: 2 }), runProcess, c => c);
        const prompt = 'Line one with "quotes" & ampersands | pipes %PATH%\nline two ✓';
        const report = JSON.parse(await backend.complete(prompt, { apiKey: KEY, teamId: 'team-9' }, BOB_MODEL));
        assert.equal(report.input, prompt, 'stdin carries the prompt byte for byte');
        assert.equal(report.key, KEY);
        assert.deepEqual(report.leaked, [], 'other variables of the extension host are not passed');
        assert.deepEqual(report.entries, [], 'Bob starts in an empty folder');
        const at = (flag: string) => report.argv[report.argv.indexOf(flag) + 1];
        assert.equal(at('--disable-tool-groups'), BOB_TOOL_GROUPS.join(','));
        assert.ok(report.argv.includes('--disable-mcp') && report.argv.includes('--disable-subagents'));
        assert.equal(at('--mode'), 'ask');
        assert.equal(at('--max-cost'), '2');
        assert.equal(at('--team-id'), 'team-9');
        assert.equal(path.basename(at('--workspace')), path.basename(report.cwd));
        assert.ok(!report.argv.join(' ').includes(KEY));
        assert.equal(fs.existsSync(at('--workspace')), false, 'the temp folder is gone');
    } finally {
        delete process.env.LAB_TEST_SECRET_TOKEN;
        fs.rmSync(fake.dir, { recursive: true, force: true });
    }
});

test('bob end to end: cancelling kills the running process', async () => {
    const fake = fakeBobCli();
    try {
        const backend = new BobBackend(() => ({ executable: fake.exe, maxCost: 2 }), runProcess, c => c);
        const ctl = new AbortController();
        const started = Date.now();
        setTimeout(() => ctl.abort(), 500);
        await assert.rejects(backend.complete('HANG', { apiKey: KEY }, BOB_MODEL, { signal: ctl.signal }), /Cancelled/);
        assert.ok(Date.now() - started < 20_000, 'returned promptly after cancel');
    } finally {
        fs.rmSync(fake.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
});
