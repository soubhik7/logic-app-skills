/**
 * Claude through the Claude Code command line that is already installed and signed in on this machine — the
 * documented way to run it from another program (`claude -p`, https://code.claude.com/docs/en/headless).
 * No key is entered here, and the extension never reads, stores or passes on the sign-in: the unmodified
 * program does its own authentication. Only the kind of sign-in is looked at (`claude auth status`): the
 * account's e-mail and organization are dropped as soon as they are parsed.
 *
 * Claude Code is a coding agent and the builder only needs text back, so every call is locked down like Bob's:
 *  - no tools at all (`--tools ""`), no MCP servers, skills or commands; hooks, plugins and CLAUDE.md are off
 *    (`--safe-mode`); anything that would ask for permission is denied; the session is not saved;
 *  - it works in a new, empty, private temporary folder that is deleted afterwards: it never sees the workspace;
 *  - the prompt goes in on stdin and the fixed part through a file in that folder, never on the command line;
 *  - an allow-listed environment: API keys and tokens of the extension host are not passed, so a call is never
 *    billed to a key the engineer did not choose here (the "Anthropic Claude" engine is the one with a key).
 *
 * The fixed part of a prompt is the system prompt, which Claude Code caches: the next step reads it from there.
 *
 * Which sign-ins may be used is decided by `planAllowed` (src/shared/buildKind.ts).
 * Free of `vscode` so it can be unit tested.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { type Backend, type CompleteOptions, type Credentials, type Effort, type ModelInfo, MODEL_PATTERN, attachmentSupport } from './backends';
import { type Invocation, type RunResult, type Runner, baseEnv, cliInvocation, isFile, locateCli, runProcess, scrub, tail } from './cli';
import { type CallUsage, type PromptInput, isPrompt } from './prompt';
import type { ClaudeCliView } from '../shared/types';

export const CLAUDE_CLI_DEFAULT_MODEL = 'sonnet';
/** The names Claude Code itself resolves to the newest model the account may use (on every provider). */
const MODELS: ModelInfo[] = [
    { id: 'sonnet', label: 'Claude Sonnet (latest)', maxInputTokens: 200_000 },
    { id: 'opus', label: 'Claude Opus (latest)', maxInputTokens: 200_000 },
    { id: 'haiku', label: 'Claude Haiku (latest)', maxInputTokens: 200_000 },
];
const CALL_TIMEOUT_MS = 600_000;
const VALIDATE_TIMEOUT_MS = 90_000;
const STATUS_TIMEOUT_MS = 20_000;
/** How long a sign-in check is trusted. */
const STATUS_TTL_MS = 60_000;
/** Replaces Claude Code's own (long) system prompt when a request has no fixed part. */
const PLAIN_SYSTEM = 'Answer the request exactly as it is written. Return only what it asks for.';

export const CLAUDE_CLI_NOT_FOUND = 'Claude Code was not found on this machine — install the Claude Code extension or command line, restart VS Code, or set logicAppBuilder.claudeCode.path in your user settings';
export const CLAUDE_CLI_SIGNED_OUT = 'Claude Code is not signed in — sign in once in the Claude Code extension, or run `claude` in a terminal, then try again';
export const CLAUDE_CLI_PLAN_BLOCKED = 'Claude Code is signed in with a claude.ai plan. Anthropic does not allow other products to use a plan sign-in, so this package does not. Add an API key under "Anthropic Claude", or sign Claude Code in with an API account or a cloud provider';

export interface ClaudeCliOptions {
    /** Absolute path of claude / claude.exe / claude.cmd from the user (machine) settings; empty = look for it. */
    executable?: string;
    /** Folder of the program the Claude Code extension brings along, when that extension is installed. */
    extensionDir?: string;
    /** Whether a claude.ai plan sign-in may be used: the personal build only. */
    planAllowed: boolean;
}

/** The fixed arguments: the prompt is never one of them. */
export function claudeArgs(model: string, effort: Effort, systemFile?: string): string[] {
    if (!MODEL_PATTERN.test(model)) { throw new Error('Invalid model identifier'); }
    return [
        '-p', '--output-format', 'json', '--model', model, '--effort', effort,
        '--tools', '', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands',
        '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
        // The user's own settings may hold how they reach Claude (a cloud provider); a project's never count.
        '--setting-sources', 'user', '--no-session-persistence',
        ...(systemFile ? ['--system-prompt-file', systemFile] : ['--system-prompt', PLAIN_SYSTEM]),
    ];
}

const CLOUD_SWITCH = /^CLAUDE_CODE_USE_[A-Z_]+$/;
const CLOUD_ENV = /^(AWS_[A-Z0-9_]+|GOOGLE_APPLICATION_CREDENTIALS|CLOUDSDK_CONFIG|CLOUD_ML_REGION|GOOGLE_CLOUD_PROJECT|VERTEX_REGION_[A-Z0-9_]+|ANTHROPIC_(BEDROCK|VERTEX|FOUNDRY)_[A-Z0-9_]+)$/;

/** The allow-listed environment, where Claude Code keeps its settings, and a cloud provider's variables only when one is switched on. */
export function claudeEnv(from: NodeJS.ProcessEnv = process.env): Record<string, string> {
    const env = baseEnv(from);
    const add = (rx: RegExp) => { for (const [k, v] of Object.entries(from)) { if (v && rx.test(k)) { env[k] = v; } } };
    add(/^CLAUDE_CONFIG_DIR$/);
    add(CLOUD_SWITCH);
    if (Object.keys(env).some(k => CLOUD_SWITCH.test(k))) { add(CLOUD_ENV); }
    env.NO_COLOR = '1';
    return env;
}

/** PATH first, then the installer's own folder, then the program inside the Claude Code extension. */
export function locateClaude(o: Pick<ClaudeCliOptions, 'executable' | 'extensionDir'>, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = isFile, home = os.homedir()): string | undefined {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const dirs = [P.join(home, '.local', 'bin'), ...(o.extensionDir ? [P.join(o.extensionDir, 'resources', 'native-binary')] : [])];
    return locateCli({ name: 'claude', setting: 'logicAppBuilder.claudeCode.path', configured: o.executable, dirs }, env, platform, exists);
}

/**
 * What kind of sign-in `claude auth status --json` reports. Only clearly recognised API and cloud accounts count
 * as such; everything else that is signed in is taken for a plan, so an unknown kind is never let through.
 */
export function readSignIn(stdout: string, planAllowed: boolean): ClaudeCliView | undefined {
    let d: Record<string, unknown>;
    try { d = JSON.parse(stdout.trim()) as Record<string, unknown>; } catch { return undefined; }
    if (!d || typeof d !== 'object' || typeof d.loggedIn !== 'boolean') { return undefined; }
    if (!d.loggedIn) { return { state: 'signedOut' }; }
    const method = String(d.authMethod ?? '');
    const provider = String(d.apiProvider ?? '');
    if (method === 'third_party' && provider && provider !== 'firstParty') { return { state: 'ready', account: 'cloud' }; }
    if (/^(api_key|console)/.test(method) && !d.subscriptionType) { return { state: 'ready', account: 'api' }; }
    const plan = typeof d.subscriptionType === 'string' && /^[a-z][a-z0-9_ -]{0,30}$/i.test(d.subscriptionType) ? d.subscriptionType : undefined;
    return { state: planAllowed ? 'ready' : 'planBlocked', account: 'plan', ...(plan ? { plan } : {}) };
}

/** Why a sign-in cannot be used, or undefined when it can. */
export function signInProblem(v: ClaudeCliView): string | undefined {
    switch (v.state) {
        case 'ready': return undefined;
        case 'missing': return CLAUDE_CLI_NOT_FOUND;
        case 'planBlocked': return CLAUDE_CLI_PLAN_BLOCKED;
        case 'signedOut': return CLAUDE_CLI_SIGNED_OUT;
        default: return 'Claude Code has not been checked yet — open Settings → AI engine';
    }
}

export interface ClaudeResult { text: string; failed: boolean; usage: CallUsage }

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** The model that answered: Claude Code lists every model of a run, a small helper call included; the answer is the dearest. */
function answeredBy(modelUsage: unknown): string | undefined {
    if (!modelUsage || typeof modelUsage !== 'object') { return undefined; }
    const [top] = Object.entries(modelUsage as Record<string, { costUSD?: unknown; canonicalModel?: unknown } | undefined>).sort((a, b) => count(b[1]?.costUSD) - count(a[1]?.costUSD));
    const id = top && (typeof top[1]?.canonicalModel === 'string' ? top[1].canonicalModel : top[0]);
    return id && MODEL_PATTERN.test(id) ? id : undefined;
}

/** The `--output-format json` result object. */
export function parseClaudeOutput(stdout: string): ClaudeResult | undefined {
    for (const s of [stdout.trim(), ...stdout.split(/\r?\n/).reverse().map(l => l.trim())]) {
        if (!s.startsWith('{')) { continue; }
        try {
            const d = JSON.parse(s);
            if (d?.type !== 'result') { continue; }
            const u = d.usage ?? {};
            const cost = d.total_cost_usd;
            const model = answeredBy(d.modelUsage);
            return {
                text: typeof d.result === 'string' ? d.result : '',
                // A failed sign-in or a reached limit is reported as is_error with subtype "success".
                failed: d.is_error === true || (typeof d.subtype === 'string' && d.subtype !== 'success'),
                usage: {
                    inputTokens: count(u.input_tokens), outputTokens: count(u.output_tokens), cacheReadTokens: count(u.cache_read_input_tokens), cacheWriteTokens: count(u.cache_creation_input_tokens),
                    ...(typeof cost === 'number' && Number.isFinite(cost) && cost > 0 ? { costUsd: cost } : {}),
                    ...(model ? { model } : {}),
                },
            };
        } catch { /* not the result line */ }
    }
    return undefined;
}

/** Why a run gave no answer, in words the engineer can act on. */
export function explainClaudeFailure(r: RunResult, said: string, workspace: string, timeoutMs: number): string {
    if (r.cancelled) { return 'Cancelled'; }
    if (r.error?.code === 'ENOENT') { return CLAUDE_CLI_NOT_FOUND; }
    if (r.timedOut) { return `Claude Code did not answer within ${Math.round(timeoutMs / 1000)} s`; }
    if (r.truncated) { return 'Claude Code returned more than 16 MB of output — stopped'; }
    const detail = scrub(said || tail(r.stderr) || tail(r.stdout) || r.error?.message || '', '', workspace);
    if (/not logged in|\/login|sign(ed)? in again|authentication_(error|failed)|\b401\b/i.test(detail)) { return CLAUDE_CLI_SIGNED_OUT; }
    if (/unknown option/i.test(detail)) { return `This version of Claude Code is too old for the builder — update it, then try again (${detail})`; }
    if (/\blimit\b/i.test(detail)) { return `Claude reached a usage limit: ${detail}`; }
    return `Claude Code gave no answer${detail ? ` (${detail})` : r.code !== null ? ` (exit code ${r.code})` : ''}`;
}

export class ClaudeCliBackend implements Backend {
    private last: { at: number; view: ClaudeCliView } | undefined;
    private checking: Promise<ClaudeCliView> | undefined;

    constructor(
        private readonly options: () => ClaudeCliOptions,
        private readonly runner: Runner = runProcess,
        private readonly locate: (o: ClaudeCliOptions) => string | undefined = o => locateClaude(o),
    ) {}

    private start(exe: string, args: string[], env: Record<string, string>): Invocation {
        return cliInvocation(exe, args, { label: 'Claude Code', hint: 'set logicAppBuilder.claudeCode.path to claude.exe, or move the temporary folder' }, env);
    }

    /** The sign-in as last checked, without starting anything. */
    get signInView(): ClaudeCliView { return this.last?.view ?? { state: 'unknown' }; }

    /** Checks the sign-in (at most once a minute unless `fresh`). No request to the AI is made. */
    async signIn(fresh = false): Promise<ClaudeCliView> {
        if (!fresh && this.last && Date.now() - this.last.at < STATUS_TTL_MS) { return this.last.view; }
        this.checking ??= this.check().then(view => { this.last = { at: Date.now(), view }; return view; }).finally(() => { this.checking = undefined; });
        return this.checking;
    }

    private async check(): Promise<ClaudeCliView> {
        const o = this.options();
        const exe = this.locate(o);
        if (!exe) { return { state: 'missing' }; }
        const env = claudeEnv();
        const r = await this.runner({ ...this.start(exe, ['auth', 'status', '--json'], env), cwd: os.tmpdir(), env, input: '', timeoutMs: STATUS_TIMEOUT_MS });
        // No readable answer (a very old version, a blocked program): not usable, and never taken for a sign-in.
        return readSignIn(r.stdout, o.planAllowed) ?? { state: r.error?.code === 'ENOENT' ? 'missing' : 'signedOut' };
    }

    private async run(prompt: PromptInput, model: string, o: { effort: Effort; timeoutMs: number; signal?: AbortSignal }): Promise<ClaudeResult> {
        const args = (file?: string) => claudeArgs(model, o.effort, file);
        args(); // an invalid model id fails before anything is started
        const stop = () => { if (o.signal?.aborted) { throw new Error('Cancelled'); } };
        stop();
        const problem = signInProblem(await this.signIn());
        if (problem) { throw new Error(problem); }
        stop();
        const exe = this.locate(this.options());
        if (!exe) { throw new Error(CLAUDE_CLI_NOT_FOUND); }
        // mkdtemp makes the folder readable by this user only.
        const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lab-claude-'));
        try {
            const split = isPrompt(prompt) && prompt.stable.trim() && prompt.dynamic.trim() ? prompt : undefined;
            let file: string | undefined;
            if (split) {
                file = path.join(dir, 'instructions.txt');
                await fs.promises.writeFile(file, split.stable, { encoding: 'utf8', mode: 0o600 });
            }
            const input = split ? split.dynamic : isPrompt(prompt) ? prompt.stable + prompt.dynamic : prompt;
            const env = claudeEnv();
            const r = await this.runner({ ...this.start(exe, args(file), env), cwd: dir, env, input, timeoutMs: o.timeoutMs, signal: o.signal });
            if (r.cancelled || o.signal?.aborted) { throw new Error('Cancelled'); }
            const res = parseClaudeOutput(r.stdout);
            if (!res || res.failed || !res.text.trim()) {
                const why = explainClaudeFailure(r, res?.text ?? '', dir, o.timeoutMs);
                if (why === CLAUDE_CLI_SIGNED_OUT) { this.last = { at: Date.now(), view: { state: 'signedOut' } }; }
                throw new Error(why);
            }
            return res;
        } finally {
            await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined);
        }
    }

    /** Checks the sign-in anew and sends one short prompt. */
    async validate(): Promise<{ ok: boolean; error?: string }> {
        try {
            const problem = signInProblem(await this.signIn(true));
            if (problem) { return { ok: false, error: problem }; }
            await this.run('Reply with the single word OK.', CLAUDE_CLI_DEFAULT_MODEL, { effort: 'low', timeoutMs: VALIDATE_TIMEOUT_MS });
            return { ok: true };
        } catch (e) {
            return { ok: false, error: (e as Error).message };
        }
    }

    async listModels(): Promise<ModelInfo[]> {
        return (await this.signIn()).state === 'ready' ? MODELS.map(m => ({ ...m })) : [];
    }

    async complete(prompt: PromptInput, _c: Credentials, model: string, opts: CompleteOptions = {}): Promise<string> {
        if (opts.attachments?.length) { throw new Error(attachmentSupport('claude-cli', opts.attachments[0])!); }
        const r = await this.run(prompt, model, { effort: opts.effort ?? 'high', timeoutMs: CALL_TIMEOUT_MS, signal: opts.signal });
        opts.onUsage?.(r.usage);
        return r.text;
    }
}
