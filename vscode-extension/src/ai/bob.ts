/**
 * IBM Bob as an AI engine, through the Bob Shell CLI. IBM documents no HTTP inference API for Bob;
 * the documented programmatic interface is `bob run` with the key in BOB_API_KEY
 * (https://bob.ibm.com/docs/shell/getting-started/start-bobshell-non-interactive).
 *
 * Bob is a coding agent, and `bob run` pre-approves every tool. The builder only needs text back,
 * so every call is locked down:
 *  - every tool group is off (read, edit, execute, browser, mcp, skill, todo, subagent, mode), and so
 *    are MCP servers and subagents; ask mode, a turn limit and a Bobcoin spend cap per call;
 *  - Bob works in a new, empty, private temporary folder (workspace, working directory and config
 *    folder) that is deleted afterwards: it never sees the open workspace, its skills or its modes;
 *  - that folder is never marked trusted, and the IBM license is never accepted on the user's behalf;
 *  - the prompt goes in on stdin, never on the command line (other processes can read that);
 *  - the key goes only into BOB_API_KEY of an allow-listed environment: none of the extension host's
 *    other variables (tokens, NODE_OPTIONS, VS Code internals) reach Bob;
 *  - no shell: an npm `bob.cmd` shim runs through cmd.exe with fixed, checked arguments only;
 *  - the process tree is killed on cancel or timeout, output is size-capped, and error text never
 *    carries the key, the temporary folder or the home folder.
 * Free of `vscode` so it can be unit tested.
 */
import { spawn, execFile, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { type Backend, type CompleteOptions, type Credentials, type ModelInfo, MODEL_PATTERN, attachmentSupport, sanitizeError } from './backends';
import { type CallUsage, type PromptInput, promptText } from './prompt';

/** Every tool group Bob Shell documents (bob.ibm.com/docs/shell/core-concepts/tools): all of them are disabled. */
export const BOB_TOOL_GROUPS = ['read', 'edit', 'execute', 'browser', 'mcp', 'skill', 'todo', 'subagent', 'mode'] as const;
/** Bob chooses the model itself; there is no documented model flag. */
export const BOB_MODEL = 'auto';
export const BOB_MODEL_LABEL = 'Auto-routed by IBM Bob';
/** Team ids go on the command line, so only plain id characters are accepted. */
export const TEAM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const TEAM_ID_ERROR = 'Team ID may only contain letters, digits, ".", "_" and "-"';
export const BOB_DEFAULT_MAX_COST = 5;
const MIN_COST = 0.1;
const MAX_COST = 100;
/** With every tool off, one turn answers; a little slack for Bob's own bookkeeping. */
const MAX_TURNS = 3;
const CALL_TIMEOUT_MS = 300_000;
const VALIDATE_TIMEOUT_MS = 90_000;
const MAX_STDOUT = 16 * 1024 * 1024;
const MAX_STDERR = 64 * 1024;

export const BOB_NOT_FOUND = 'IBM Bob Shell (bob) was not found on this machine — install it (bob.ibm.com/docs/shell), restart VS Code, or set logicAppBuilder.bob.path in your user settings';

export interface BobOptions {
    /** Absolute path of bob / bob.exe / bob.cmd from the user (machine) settings; empty = look on PATH. */
    executable?: string;
    /** Bobcoin cap per call (1 Bobcoin = 0.50 USD). */
    maxCost: number;
}

export interface RunRequest {
    command: string;
    args: string[];
    /** Pass args to cmd.exe exactly as built (they are pre-quoted and checked). */
    verbatim: boolean;
    cwd: string;
    env: Record<string, string>;
    /** Written to stdin, then stdin is closed. */
    input: string;
    timeoutMs: number;
    signal?: AbortSignal;
}

export interface RunResult {
    code: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    cancelled: boolean;
    truncated: boolean;
    error?: NodeJS.ErrnoException;
}

export type Runner = (r: RunRequest) => Promise<RunResult>;

const clampCost = (v: number) => (Number.isFinite(v) ? Math.min(MAX_COST, Math.max(MIN_COST, v)) : BOB_DEFAULT_MAX_COST);

/** The fixed `bob run` arguments: the prompt is never one of them (it goes on stdin). */
export function bobArgs(workspace: string, maxCost: number, teamId?: string): string[] {
    const args = [
        'run', '--format', 'json', '--mode', 'ask',
        '--disable-tool-groups', BOB_TOOL_GROUPS.join(','), '--disable-mcp', '--disable-subagents', '--command-security',
        '--max-turns', String(MAX_TURNS), '--max-cost', String(clampCost(maxCost)),
        '--workspace', workspace, '--config-dir', workspace, '--log-level', 'error',
    ];
    if (teamId) {
        if (!TEAM_ID_PATTERN.test(teamId)) { throw new Error(TEAM_ID_ERROR); }
        args.push('--team-id', teamId);
    }
    return args;
}

/** What Bob needs to start (paths, profile, locale, proxy, CA certificates) and nothing else. */
const ENV_PASS = new Set([
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
    'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USER', 'LOGNAME',
    'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES',
    'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME',
    'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]);

/** Allow-listed copy of the environment plus the key: no other secret of the extension host goes to Bob. */
export function bobEnv(apiKey: string, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(from)) {
        if (typeof v === 'string' && ENV_PASS.has(k.toUpperCase())) { env[k] = v; }
    }
    env.BOB_API_KEY = apiKey;
    env.NO_COLOR = '1';
    return env;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string {
    const k = Object.keys(env).find(x => x.toUpperCase() === name);
    return (k && env[k]) || '';
}

const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/**
 * The Bob executable: the user's configured path (absolute, named bob / bob.exe / bob.cmd), else the
 * first match in the absolute PATH entries, else npm's default global folder on Windows. Relative
 * PATH entries (".") are skipped so a file in some folder cannot pose as Bob.
 */
export function locateBob(configured: string | undefined, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = isFile): string | undefined {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const names = platform === 'win32' ? ['bob.exe', 'bob.cmd'] : ['bob'];
    const given = (configured ?? '').trim();
    if (given) {
        const base = platform === 'win32' ? P.basename(given).toLowerCase() : P.basename(given);
        if (!P.isAbsolute(given) || !names.includes(base)) { throw new Error(`logicAppBuilder.bob.path must be the full path of ${names.join(' or ')}`); }
        return exists(given) ? given : undefined;
    }
    const dirs = envValue(env, 'PATH').split(P.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(d => d && P.isAbsolute(d));
    const appData = envValue(env, 'APPDATA');
    if (platform === 'win32' && appData && P.isAbsolute(appData)) { dirs.push(P.join(appData, 'npm')); }
    for (const d of dirs) {
        for (const n of names) {
            const f = P.join(d, n);
            if (exists(f)) { return f; }
        }
    }
    return undefined;
}

/**
 * How to start Bob. A .exe or a POSIX executable is spawned directly. Node will not spawn a .cmd
 * without a shell, so an npm `bob.cmd` shim runs through cmd.exe: then every argument must be free of
 * the characters cmd interprets (quotes, %, !, ^, &, |, <, >, line breaks); none of ours carry them.
 */
export function invocation(executable: string, args: string[], env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): { command: string; args: string[]; verbatim: boolean } {
    if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(executable)) { return { command: executable, args, verbatim: false }; }
    for (const a of [executable, ...args]) {
        if (/["%!^&|<>\r\n\0]/.test(a)) { throw new Error('IBM Bob cannot be started safely from this path (it contains characters the Windows command shell interprets) — set logicAppBuilder.bob.path to bob.exe, or move the temporary folder'); }
    }
    const line = [executable, ...args].map(a => (a === '' || /[\s,;=()]/.test(a) ? `"${a}"` : a)).join(' ');
    const root = envValue(env, 'SYSTEMROOT');
    const cmd = path.win32.join(root && path.win32.isAbsolute(root) ? root : 'C:\\Windows', 'System32', 'cmd.exe');
    return { command: cmd, args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
}

function killTree(child: ChildProcess): void {
    if (child.pid === undefined || child.exitCode !== null) { return; }
    if (process.platform === 'win32') {
        // cmd.exe → node: kill the whole tree, not only the shim.
        const root = process.env.SystemRoot && path.win32.isAbsolute(process.env.SystemRoot) ? process.env.SystemRoot : 'C:\\Windows';
        execFile(path.win32.join(root, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
    } else {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }
}

/** Spawns without a shell, feeds stdin, caps output, and kills the tree on cancel / timeout. */
export const runProcess: Runner = r => new Promise(resolve => {
    let child: ChildProcess;
    try {
        child = spawn(r.command, r.args, { cwd: r.cwd, env: r.env, shell: false, windowsHide: true, windowsVerbatimArguments: r.verbatim, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
        resolve({ code: null, stdout: '', stderr: '', timedOut: false, cancelled: false, truncated: false, error: e as NodeJS.ErrnoException });
        return;
    }
    const out: Buffer[] = [];
    let outLen = 0;
    let err = '';
    let timedOut = false;
    let cancelled = false;
    let truncated = false;
    let settled = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, r.timeoutMs);
    const onAbort = () => { cancelled = true; killTree(child); };
    r.signal?.addEventListener('abort', onAbort);
    const finish = (code: number | null, error?: NodeJS.ErrnoException) => {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        r.signal?.removeEventListener('abort', onAbort);
        resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: err, timedOut, cancelled, truncated, error });
    };
    child.on('error', e => finish(null, e as NodeJS.ErrnoException));
    child.on('close', code => finish(code));
    child.stdout?.on('data', (b: Buffer) => {
        if (truncated) { return; }
        if (outLen + b.length > MAX_STDOUT) { truncated = true; killTree(child); return; }
        out.push(b);
        outLen += b.length;
    });
    child.stderr?.on('data', (b: Buffer) => { if (err.length < MAX_STDERR) { err += b.toString('utf8').slice(0, MAX_STDERR - err.length); } });
    // Bob may exit before reading everything (bad key): ignore the broken pipe, the exit tells why.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(r.input, 'utf8');
    if (r.signal?.aborted) { onAbort(); }
});

export interface BobResult { status: string; text: string; stats: Record<string, unknown> }

/** The `--format json` result object: `{ type: "result", status, last_message, stats }`, wherever it sits in stdout. */
export function parseBobOutput(stdout: string): BobResult | undefined {
    const read = (s: string): BobResult | undefined => {
        try {
            const d = JSON.parse(s);
            if (d && typeof d === 'object' && d.type === 'result') {
                return { status: String(d.status ?? ''), text: typeof d.last_message === 'string' ? d.last_message : '', stats: d.stats && typeof d.stats === 'object' ? d.stats : {} };
            }
        } catch { /* not JSON */ }
        return undefined;
    };
    const whole = read(stdout.trim());
    if (whole) { return whole; }
    const starts = [0];
    for (const m of stdout.matchAll(/\r?\n/g)) { starts.push(m.index! + m[0].length); }
    // Last line first: a pretty-printed object after log lines, or a one-line object followed by more output.
    for (let i = starts.length - 1; i >= 0; i--) {
        const line = stdout.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : stdout.length);
        if (!line.trimStart().startsWith('{')) { continue; }
        const hit = read(stdout.slice(starts[i]).trim()) ?? read(line.trim());
        if (hit) { return hit; }
    }
    return undefined;
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function bobUsage(stats: Record<string, unknown>): CallUsage {
    return { inputTokens: count(stats.input_tokens), outputTokens: count(stats.output_tokens), cacheReadTokens: count(stats.cache_read_tokens), cacheWriteTokens: count(stats.cache_write_tokens) };
}

/** Error text for the UI: no key, no temporary folder, no home folder, short. */
export function scrub(text: string, apiKey: string, workspace?: string): string {
    let s = String(text ?? '');
    if (apiKey && apiKey.length >= 6) { s = s.split(apiKey).join('[key]'); }
    if (workspace) { s = s.split(workspace).join('<temp>'); }
    const home = os.homedir();
    if (home && home.length > 3) { s = s.split(home).join('~'); }
    s = sanitizeError(s).replace(/\s+/g, ' ').trim();
    return s.length > 300 ? `${s.slice(0, 297)}…` : s;
}

function tail(text: string): string {
    return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-3).join(' ');
}

/** Why a run produced no result object, in words the engineer can act on. */
export function explainFailure(r: RunResult, apiKey: string, workspace: string, timeoutMs: number): string {
    if (r.cancelled) { return 'Cancelled'; }
    if (r.error?.code === 'ENOENT') { return BOB_NOT_FOUND; }
    if (r.timedOut) { return `IBM Bob did not answer within ${Math.round(timeoutMs / 1000)} s`; }
    if (r.truncated) { return 'IBM Bob returned more than 16 MB of output — stopped'; }
    const detail = scrub(tail(r.stderr) || tail(r.stdout) || r.error?.message || '', apiKey, workspace);
    const say = (why: string) => (detail ? `${why} (${detail})` : why);
    if (/licen[cs]e/i.test(detail)) { return say('IBM Bob needs its license accepted — run `bob` once in a terminal and accept the IBM license, then try again'); }
    if (/team/i.test(detail)) { return say('IBM Bob needs a Team ID for a key with Scope = General — add it in Settings → AI engine, or use a key with Scope = Inference'); }
    if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden|api[ _-]?key|authenticat/i.test(detail)) { return say('IBM Bob rejected the API key — check it at bob.ibm.com (API keys)'); }
    return say(`IBM Bob exited without an answer${r.code !== null ? ` (exit code ${r.code})` : ''}`);
}

export class BobBackend implements Backend {
    constructor(
        private readonly options: () => BobOptions,
        private readonly runner: Runner = runProcess,
        private readonly locate: (configured?: string) => string | undefined = c => locateBob(c),
    ) {}

    private async run(input: string, c: Credentials, o: { timeoutMs: number; maxCost: number; signal?: AbortSignal }): Promise<{ text: string; usage: CallUsage }> {
        if (o.signal?.aborted) { throw new Error('Cancelled'); }
        if (!c.apiKey) { throw new Error('API key is empty'); }
        const teamId = (c.teamId ?? '').trim();
        if (teamId && !TEAM_ID_PATTERN.test(teamId)) { throw new Error(TEAM_ID_ERROR); }
        const exe = this.locate(this.options().executable);
        if (!exe) { throw new Error(BOB_NOT_FOUND); }
        const made = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lab-bob-'));
        // %TEMP% can be an 8.3 short path (C:\Users\NAME~1\...): Bob's file watcher asserts on a path
        // that differs from the real one, so hand it the resolved long path.
        let dir = made;
        try { dir = fs.realpathSync.native(made); } catch { /* keep the path as created */ }
        try {
            const env = bobEnv(c.apiKey);
            const inv = invocation(exe, bobArgs(dir, o.maxCost, teamId || undefined), env);
            const r = await this.runner({ ...inv, cwd: dir, env, input, timeoutMs: o.timeoutMs, signal: o.signal });
            if (r.cancelled || o.signal?.aborted) { throw new Error('Cancelled'); }
            const res = parseBobOutput(r.stdout);
            if (!res) { throw new Error(explainFailure(r, c.apiKey, dir, o.timeoutMs)); }
            if (res.status !== 'success') {
                const why = scrub(res.text || tail(r.stderr), c.apiKey, dir);
                throw new Error(`IBM Bob stopped${why ? `: ${why}` : ''} — if a limit was reached, raise logicAppBuilder.bob.maxCostPerCall (now ${clampCost(o.maxCost)} Bobcoins)`);
            }
            if (!res.text.trim()) { throw new Error('IBM Bob returned an empty response'); }
            return { text: res.text, usage: bobUsage(res.stats) };
        } finally {
            await fs.promises.rm(made, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined);
        }
    }

    /** Sends one short prompt: proves the CLI, the key and the team together (a small Bobcoin charge). */
    async validate(c: Credentials): Promise<{ ok: boolean; error?: string }> {
        if (!c.apiKey) { return { ok: false, error: 'API key is empty' }; }
        try {
            await this.run('Reply with the single word OK.', c, { timeoutMs: VALIDATE_TIMEOUT_MS, maxCost: Math.min(1, this.options().maxCost) });
            return { ok: true };
        } catch (e) {
            return { ok: false, error: (e as Error).message };
        }
    }

    async listModels(c: Credentials): Promise<ModelInfo[]> {
        return c.apiKey ? [{ id: BOB_MODEL, label: BOB_MODEL_LABEL }] : [];
    }

    async complete(prompt: PromptInput, c: Credentials, model: string, opts: CompleteOptions = {}): Promise<string> {
        if (!MODEL_PATTERN.test(model)) { throw new Error('Invalid model identifier'); }
        if (opts.attachments?.length) { throw new Error(attachmentSupport('bob', opts.attachments[0])!); }
        const r = await this.run(promptText(prompt), c, { timeoutMs: CALL_TIMEOUT_MS, maxCost: this.options().maxCost, signal: opts.signal });
        opts.onUsage?.(r.usage);
        return r.text;
    }
}
