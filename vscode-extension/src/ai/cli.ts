/**
 * Running an AI vendor's own command line as a text engine (IBM Bob, Claude): find the program, start it
 * without a shell and with an allow-listed environment, feed the prompt on stdin, cap the output, and kill the
 * process tree on cancel or timeout. What each engine turns off is in bob.ts / claudeCli.ts.
 * Free of `vscode` so it can be unit tested.
 */
import { spawn, execFile, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { sanitizeError } from './backends';

const MAX_STDOUT = 16 * 1024 * 1024;
const MAX_STDERR = 64 * 1024;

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

/** What a CLI needs to start (paths, profile, locale, proxy, CA certificates) and nothing else. */
const ENV_PASS = new Set([
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
    'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USER', 'LOGNAME',
    'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES',
    'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME',
    'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]);

/** Allow-listed copy of the environment: no secret of the extension host (tokens, NODE_OPTIONS, VS Code internals) goes along. */
export function baseEnv(from: NodeJS.ProcessEnv = process.env): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(from)) {
        if (typeof v === 'string' && ENV_PASS.has(k.toUpperCase())) { env[k] = v; }
    }
    return env;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string {
    const k = Object.keys(env).find(x => x.toUpperCase() === name);
    return (k && env[k]) || '';
}

export const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

export interface CliName {
    /** Program name without extension. */
    name: string;
    /** The setting that holds a configured path, for the error text. */
    setting: string;
    configured?: string;
    /** Absolute folders searched after PATH. */
    dirs?: string[];
}

/**
 * The executable: the user's configured path (absolute, with the expected name), else the first match in the
 * absolute PATH entries, else the extra folders, else npm's default global folder on Windows. Relative PATH
 * entries (".") are skipped so a file in some folder cannot pose as the CLI.
 */
export function locateCli(c: CliName, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = isFile): string | undefined {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const names = platform === 'win32' ? [`${c.name}.exe`, `${c.name}.cmd`] : [c.name];
    const given = (c.configured ?? '').trim();
    if (given) {
        const base = platform === 'win32' ? P.basename(given).toLowerCase() : P.basename(given);
        if (!P.isAbsolute(given) || !names.includes(base)) { throw new Error(`${c.setting} must be the full path of ${names.join(' or ')}`); }
        return exists(given) ? given : undefined;
    }
    const dirs = [...envValue(env, 'PATH').split(P.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')), ...(c.dirs ?? [])].filter(d => d && P.isAbsolute(d));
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

export interface Invocation { command: string; args: string[]; verbatim: boolean }

/**
 * How to start the CLI. A .exe or a POSIX executable is spawned directly. Node will not spawn a .cmd
 * without a shell, so an npm `.cmd` shim runs through cmd.exe: then every argument must be free of
 * the characters cmd interprets (quotes, %, !, ^, &, |, <, >, line breaks); none of ours carry them.
 */
export function cliInvocation(executable: string, args: string[], who: { label: string; hint: string }, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Invocation {
    if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(executable)) { return { command: executable, args, verbatim: false }; }
    for (const a of [executable, ...args]) {
        if (/["%!^&|<>\r\n\0]/.test(a)) { throw new Error(`${who.label} cannot be started safely from this path (it contains characters the Windows command shell interprets) — ${who.hint}`); }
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
    // The CLI may exit before reading everything (not signed in): ignore the broken pipe, the exit tells why.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(r.input, 'utf8');
    if (r.signal?.aborted) { onAbort(); }
});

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

export function tail(text: string): string {
    return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-3).join(' ');
}
