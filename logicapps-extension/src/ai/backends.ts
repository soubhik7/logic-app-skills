/**
 * Key-based AI backends — Anthropic Claude, Google Gemini and IBM watsonx — ported from the
 * Liquid Template Debugger's aiProvider.ts and kept free of `vscode` so they can be unit tested.
 * GitHub Copilot (no key, VS Code Language Model API) lives in copilot.ts; IBM Bob (key, Bob Shell
 * CLI run as a locked-down text engine) lives in bob.ts; Claude through the Claude Code command line (no
 * key, its own sign-in) in claudeCli.ts.
 *
 * Every backend: validate(credentials), listModels(credentials), complete(prompt, …, signal).
 * Errors are rewritten into short user-facing messages without account/session ids.
 */
import Anthropic from '@anthropic-ai/sdk';
import { type CallUsage, type PromptInput, isPrompt, promptText } from './prompt';
import { geminiSchema } from './structured';

export type ProviderId = 'copilot' | 'claude' | 'claude-cli' | 'gemini' | 'watsonx' | 'bob';
export const PROVIDER_IDS: ProviderId[] = ['copilot', 'claude', 'claude-cli', 'watsonx', 'bob', 'gemini'];
export const PROVIDER_LABELS: Record<ProviderId, string> = {
    copilot: 'GitHub Copilot',
    claude: 'Anthropic Claude',
    'claude-cli': 'Claude (signed in on this computer)',
    watsonx: 'IBM watsonx',
    bob: 'IBM Bob',
    gemini: 'Google Gemini',
};
export const KEYLESS: ReadonlySet<ProviderId> = new Set(['copilot', 'claude-cli']);

export interface Credentials {
    apiKey: string;
    /** watsonx only — the project the calls are scoped to. */
    projectId?: string;
    /** watsonx only — IBM Cloud region, e.g. "us-south". */
    region?: string;
    /** IBM Bob only — the team a key with Scope = General runs under (an Inference key needs none). */
    teamId?: string;
}

export interface ModelInfo {
    id: string;
    label: string;
    maxInputTokens?: number;
}

/** Provider prompt caching of the stable prefix (Claude `cache_control`); 'off' sends no marker. */
export type PromptCacheTtl = '5m' | '1h' | 'off';

export interface CompleteOptions {
    /** Ask the backend for a JSON-only answer where it supports that. */
    json?: boolean;
    signal?: AbortSignal;
    /** Claude: cache the stable prefix of a split prompt with this TTL (default 'off'). */
    cacheTtl?: PromptCacheTtl;
    /** Receives the token usage the provider reports (cache reads / writes included). */
    onUsage?: (u: CallUsage) => void;
    /** Pictures / PDF the model reads together with the prompt (check `attachmentSupport` first). */
    attachments?: Attachment[];
    /** Claude: reasoning effort for this call (default 'high'). Other engines ignore it. */
    effort?: Effort;
    /**
     * JSON schema the answer must follow (Claude output_config.format, Gemini responseSchema). An engine
     * that rejects the schema is asked again without it, and not given one again for that model.
     */
    schema?: Record<string, unknown>;
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** A picture or a PDF sent to the model with the prompt. Pictures cannot be redacted. */
export interface Attachment { name: string; mime: string; data: Uint8Array }

export const ATTACHMENT_IMAGE_MIMES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MB = 1024 * 1024;
/** Request limits of the providers (base64 adds a third, so the raw limits are lower). */
const CLAUDE_IMAGE_MAX = 5 * MB;
const CLAUDE_PDF_MAX = 24 * MB;
const GEMINI_INLINE_MAX = 14 * MB;

/** Why `provider` cannot read this picture / PDF, or undefined when it can. */
export function attachmentSupport(provider: ProviderId, a: Pick<Attachment, 'mime' | 'data'>): string | undefined {
    const pdf = a.mime === 'application/pdf';
    if (!pdf && !ATTACHMENT_IMAGE_MIMES.has(a.mime)) { return `${a.mime} cannot be read by the AI — save it as PNG or JPEG`; }
    const size = `${(a.data.length / MB).toFixed(1)} MB`;
    switch (provider) {
        case 'watsonx':
            return pdf
                ? 'IBM watsonx reads text only — export the PDF to Word (.docx), or switch the AI engine to Claude or Gemini'
                : 'IBM watsonx reads text only — switch the AI engine to Claude, Gemini or Copilot to read pictures, or add the diagram as .drawio / .vsdx';
        case 'bob':
            // Bob runs with every tool off, in an empty folder: it is given text only.
            return pdf
                ? 'IBM Bob runs text-only here — export the PDF to Word (.docx), or switch the AI engine to Claude or Gemini'
                : 'IBM Bob runs text-only here — switch the AI engine to Claude, Gemini or Copilot to read pictures, or add the diagram as .drawio / .vsdx';
        case 'claude-cli':
            // Claude Code runs with every tool off, in an empty folder: it is given text only.
            return pdf
                ? 'Claude Code runs text-only here — export the PDF to Word (.docx), or switch the AI engine to Anthropic Claude (API key) or Gemini'
                : 'Claude Code runs text-only here — switch the AI engine to Anthropic Claude (API key), Gemini or Copilot to read pictures, or add the diagram as .drawio / .vsdx';
        case 'copilot':
            return pdf ? 'GitHub Copilot cannot read PDF — export it to Word (.docx), or switch the AI engine to Claude or Gemini' : undefined;
        case 'claude':
            if (!pdf && a.data.length > CLAUDE_IMAGE_MAX) { return `the picture is ${size}; Claude reads pictures up to 5 MB — save it smaller (PNG/JPEG)`; }
            if (pdf && a.data.length > CLAUDE_PDF_MAX) { return `the PDF is ${size}; Claude reads PDFs up to 24 MB — split it or export to Word (.docx)`; }
            return undefined;
        case 'gemini':
            return a.data.length > GEMINI_INLINE_MAX ? `the file is ${size}; Gemini reads attachments up to 14 MB here — save it smaller` : undefined;
        default:
            return 'this AI engine cannot read pictures';
    }
}

const base64 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');

export interface Backend {
    validate(c: Credentials): Promise<{ ok: boolean; error?: string }>;
    listModels(c: Credentials): Promise<ModelInfo[]>;
    complete(prompt: PromptInput, c: Credentials, model: string, opts?: CompleteOptions): Promise<string>;
}

/** Model ids may carry a namespace ("ibm/granite-3-8b-instruct"); anything else is rejected. */
export const MODEL_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._/:-]{0,127}$/;
const LIGHT_TIMEOUT_MS = 15_000;
const ROUND_TIMEOUT_MS = 180_000;
const MAX_CONTINUATIONS = 2;

export function sanitizeError(message: string): string {
    return String(message ?? '')
        .replace(/models\/[a-zA-Z0-9-._]+/g, 'model')
        .replace(/[a-f0-9]{24,}/gi, 'ID')
        .replace(/(sk-ant-|AIza)[\w-]+/g, '[key]')
        .trim();
}

async function readJson(r: Response): Promise<any> {
    try { return await r.json(); } catch { return null; }
}

function describeFetchError(err: any, timeoutMs: number): string {
    if (err?.name === 'AbortError') { return `request timed out or was cancelled (${Math.round(timeoutMs / 1000)}s)`; }
    const code = err?.cause?.code ?? err?.code;
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') { return 'could not reach the AI service (DNS failed — offline or behind a proxy?)'; }
    if (code === 'ECONNREFUSED' || code === 'ECONNRESET') { return 'the connection to the AI service was refused or reset'; }
    return err?.message ?? 'unknown network error';
}

/** AbortSignal that fires on the caller's signal or after `ms`. */
function timeoutSignal(ms: number, outer?: AbortSignal): { signal: AbortSignal; done: () => void } {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    const onAbort = () => ctl.abort();
    outer?.addEventListener('abort', onAbort);
    if (outer?.aborted) { ctl.abort(); }
    return { signal: ctl.signal, done: () => { clearTimeout(timer); outer?.removeEventListener('abort', onAbort); } };
}

function cancelled(signal?: AbortSignal): Error | undefined {
    return signal?.aborted ? new Error('Cancelled') : undefined;
}

// ── Anthropic Claude ─────────────────────────────────────────────────────────

export const CLAUDE_DEFAULT_MODEL = 'claude-opus-5-5';
/** Models that accept server-side `fallbacks: "default"` (re-run on refusal inside the same call). */
const CLAUDE_FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
/** Streaming keeps a large output budget clear of HTTP timeouts. */
const CLAUDE_MAX_TOKENS = 64_000;

/** One rejected schema must not switch off the others: the analysis format is much larger than a recommendation's. */
const schemaKey = (model: string, schema: Record<string, unknown> | undefined): string => `${model}\n${JSON.stringify(schema ?? null)}`;

export class ClaudeBackend implements Backend {
    private clients = new Map<string, Anthropic>();
    private caps = new Map<string, { adaptive: boolean; effort: boolean; maxInput?: number }>();

    /** `fetchImpl` lets tests stub the network. */
    constructor(private readonly fetchImpl?: typeof fetch) {}

    private client(apiKey: string): Anthropic {
        let c = this.clients.get(apiKey);
        if (!c) {
            c = new Anthropic({ apiKey, maxRetries: 2, timeout: ROUND_TIMEOUT_MS * 3, ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}) });
            this.clients.set(apiKey, c);
        }
        return c;
    }

    private describe(err: unknown): string {
        if (err instanceof Anthropic.AuthenticationError) { return 'the API key was rejected (401) — check it in the Anthropic Console'; }
        if (err instanceof Anthropic.PermissionDeniedError) { return 'this key has no access to that model (403)'; }
        if (err instanceof Anthropic.NotFoundError) { return 'model not found (404) — pick another model in Settings'; }
        if (err instanceof Anthropic.RateLimitError) { return 'rate limited (429) — wait a moment and try again'; }
        if (err instanceof Anthropic.APIConnectionTimeoutError) { return 'the request timed out'; }
        if (err instanceof Anthropic.APIUserAbortError) { return 'Cancelled'; }
        if (err instanceof Anthropic.APIConnectionError) { return 'could not reach api.anthropic.com — offline or behind a proxy?'; }
        if (err instanceof Anthropic.APIError) { return `API error ${err.status ?? ''}: ${err.message}`.trim(); }
        return (err as Error)?.message ?? 'unknown error';
    }

    async validate(c: Credentials) {
        if (!c.apiKey) { return { ok: false, error: 'API key is empty' }; }
        try {
            await this.client(c.apiKey).models.list({ limit: 1 });
            return { ok: true };
        } catch (e) {
            return { ok: false, error: sanitizeError(this.describe(e)) };
        }
    }

    async listModels(c: Credentials): Promise<ModelInfo[]> {
        if (!c.apiKey) { return []; }
        const out: ModelInfo[] = [];
        // Auto-paginates; newest models first.
        for await (const m of this.client(c.apiKey).models.list({ limit: 100 })) {
            if (!MODEL_PATTERN.test(m.id)) { continue; }
            const caps = (m as any).capabilities;
            const maxInput = typeof (m as any).max_input_tokens === 'number' ? (m as any).max_input_tokens : undefined;
            this.caps.set(m.id, { adaptive: !!caps?.thinking?.types?.adaptive?.supported, effort: !!caps?.effort?.supported, maxInput });
            out.push({ id: m.id, label: m.display_name || m.id, maxInputTokens: maxInput });
            if (out.length >= 100) { break; }
        }
        return out;
    }

    /** Capabilities from the Models API, so only supported parameters are sent. */
    private async capabilities(client: Anthropic, model: string) {
        const cached = this.caps.get(model);
        if (cached) { return cached; }
        try {
            const m: any = await client.models.retrieve(model);
            const caps = {
                adaptive: !!m?.capabilities?.thinking?.types?.adaptive?.supported,
                effort: !!m?.capabilities?.effort?.supported,
                maxInput: typeof m?.max_input_tokens === 'number' ? m.max_input_tokens : undefined,
            };
            this.caps.set(model, caps);
            return caps;
        } catch {
            return { adaptive: false, effort: false };
        }
    }

    async maxInputTokens(c: Credentials, model: string): Promise<number | undefined> {
        return (await this.capabilities(this.client(c.apiKey), model)).maxInput;
    }

    /** Schemas a model rejected (output_config.format): that kind of request is asked without one from then on. */
    private readonly noSchema = new Set<string>();

    async complete(prompt: PromptInput, c: Credentials, model: string, opts: CompleteOptions = {}): Promise<string> {
        if (!MODEL_PATTERN.test(model)) { throw new Error('Invalid model identifier'); }
        const client = this.client(c.apiKey);
        try {
            const caps = await this.capabilities(client, model);
            const send = (schema: Record<string, unknown> | undefined) => {
                // Workflow design is precision work: 'high' unless the caller asks for less (repair, judge).
                const outputConfig: Record<string, unknown> = {
                    ...(caps.effort ? { effort: opts.effort ?? 'high' } : {}),
                    ...(schema ? { format: { type: 'json_schema', schema } } : {}),
                };
                return client.beta.messages.stream({
                    model,
                    max_tokens: CLAUDE_MAX_TOKENS,
                    ...(caps.adaptive ? { thinking: { type: 'adaptive' as const } } : {}),
                    ...(Object.keys(outputConfig).length ? { output_config: outputConfig as any } : {}),
                    // On a safety-classifier decline, the API retries on a suitable model in the same call.
                    ...(CLAUDE_FALLBACK_MODELS.has(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
                    messages: [{ role: 'user', content: claudeContent(prompt, opts.cacheTtl ?? 'off', opts.attachments) }],
                }, { signal: opts.signal }).finalMessage();
            };
            const schema = opts.schema && !this.noSchema.has(schemaKey(model, opts.schema)) ? opts.schema : undefined;
            let message: Awaited<ReturnType<typeof send>>;
            try {
                message = await send(schema);
            } catch (e) {
                // A schema the API cannot use (too complex, unsupported keyword, model without structured
                // outputs): ask again with the prompt's JSON contract only, and remember it for this model and schema.
                if (!schema || !(e instanceof Anthropic.BadRequestError) || !/output_config|format|schema|json/i.test(e.message ?? '')) { throw e; }
                this.noSchema.add(schemaKey(model, opts.schema));
                message = await send(undefined);
            }
            const u = message.usage;
            opts.onUsage?.({ inputTokens: u?.input_tokens ?? undefined, outputTokens: u?.output_tokens ?? undefined, cacheReadTokens: u?.cache_read_input_tokens ?? 0, cacheWriteTokens: u?.cache_creation_input_tokens ?? 0 });
            if (message.stop_reason === 'refusal') {
                const category = message.stop_details?.category;
                throw new Error(`Claude declined this request${category ? ` (${category})` : ''}. Rephrase the guidance or try another model.`);
            }
            const text = message.content.map(b => (b.type === 'text' ? b.text : '')).join('');
            if (!text.trim()) { throw new Error('Claude returned an empty response'); }
            if (message.stop_reason === 'max_tokens') { throw new Error('Claude hit the output limit before finishing — refine with a narrower request'); }
            return text;
        } catch (e) {
            if (cancelled(opts.signal) || e instanceof Anthropic.APIUserAbortError) { throw new Error('Cancelled'); }
            const msg = e instanceof Anthropic.APIError ? this.describe(e) : ((e as Error)?.message ?? 'unknown error');
            throw new Error(sanitizeError(msg));
        }
    }
}

/**
 * User content for Claude: a split prompt becomes two text blocks with a cache breakpoint after
 * the stable prefix (rules, routed skills, catalog index, task, and the LLD when sent whole), so
 * every later step of the build reads that prefix from the prompt cache (0.05–0.1× input price).
 * A plain string, an empty prefix or caching 'off' is sent exactly as before.
 * Attachments (pictures, PDF) go first, then the text — the order Claude reads them best in.
 */
export function claudeContent(prompt: PromptInput, ttl: PromptCacheTtl, attachments?: Attachment[]): string | Anthropic.Beta.BetaContentBlockParam[] {
    const files = attachments?.length ? claudeAttachmentBlocks(attachments) : [];
    if (!isPrompt(prompt) || ttl === 'off' || !prompt.stable.trim()) {
        return files.length ? [...files, { type: 'text', text: promptText(prompt) }] : promptText(prompt);
    }
    const blocks: Anthropic.Beta.BetaContentBlockParam[] = [
        ...files,
        { type: 'text', text: prompt.stable, cache_control: ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' } },
    ];
    if (prompt.dynamic.trim()) { blocks.push({ type: 'text', text: prompt.dynamic }); }
    return blocks;
}

/** Claude content blocks for pictures (image) and PDF (document), base64-encoded. */
export function claudeAttachmentBlocks(attachments: Attachment[]): Anthropic.Beta.BetaContentBlockParam[] {
    return attachments.map((a): Anthropic.Beta.BetaContentBlockParam => a.mime === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64(a.data) }, title: a.name.slice(0, 200) }
        : { type: 'image', source: { type: 'base64', media_type: a.mime as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp', data: base64(a.data) } });
}

/** Gemini request parts for pictures / PDF (inline base64). */
export function geminiAttachmentParts(attachments: Attachment[]): Array<Record<string, unknown>> {
    return attachments.map(a => ({ inline_data: { mime_type: a.mime, data: base64(a.data) } }));
}

// ── Google Gemini ────────────────────────────────────────────────────────────

export class GeminiBackend implements Backend {
    private static readonly BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
    /** Models that rejected a responseSchema: asked with JSON mode only from then on. */
    private readonly noSchema = new Set<string>();
    constructor(private readonly fetchImpl: typeof fetch = fetch) {}

    async validate(c: Credentials) {
        if (!c.apiKey) { return { ok: false, error: 'API key is empty' }; }
        const t = timeoutSignal(LIGHT_TIMEOUT_MS);
        try {
            const r = await this.fetchImpl(GeminiBackend.BASE, { headers: { 'x-goog-api-key': c.apiKey }, signal: t.signal });
            if (r.ok) { return { ok: true }; }
            const d = await readJson(r);
            return { ok: false, error: sanitizeError(d?.error?.message || '') || `HTTP ${r.status}` };
        } catch (e) {
            return { ok: false, error: `Connection failed: ${describeFetchError(e, LIGHT_TIMEOUT_MS)}` };
        } finally { t.done(); }
    }

    async listModels(c: Credentials): Promise<ModelInfo[]> {
        if (!c.apiKey) { return []; }
        const t = timeoutSignal(LIGHT_TIMEOUT_MS);
        try {
            const r = await this.fetchImpl(`${GeminiBackend.BASE}?pageSize=200`, { headers: { 'x-goog-api-key': c.apiKey }, signal: t.signal });
            if (!r.ok) { return []; }
            const d = await readJson(r);
            return (Array.isArray(d?.models) ? d.models : [])
                .filter((m: any) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
                .map((m: any) => ({ id: String(m.name ?? '').replace(/^models\//, ''), label: String(m.displayName ?? m.name ?? ''), maxInputTokens: typeof m.inputTokenLimit === 'number' ? m.inputTokenLimit : undefined }))
                .filter((m: ModelInfo) => MODEL_PATTERN.test(m.id));
        } catch { return []; } finally { t.done(); }
    }

    async complete(prompt: PromptInput, c: Credentials, model: string, opts: CompleteOptions = {}): Promise<string> {
        if (!MODEL_PATTERN.test(model)) { throw new Error('Invalid model identifier'); }
        const url = `${GeminiBackend.BASE}/${encodeURIComponent(model)}:generateContent`;
        // Stable prefix first: Gemini 2.5+ implicit caching discounts a repeated prefix automatically.
        const history: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [{ role: 'user', parts: [...geminiAttachmentParts(opts.attachments ?? []), { text: promptText(prompt) }] }];
        const usage: CallUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
        let full = '';
        let schema = opts.json && opts.schema && !this.noSchema.has(schemaKey(model, opts.schema)) ? geminiSchema(opts.schema) : undefined;
        for (let round = 0; round <= MAX_CONTINUATIONS; round++) {
            const t = timeoutSignal(ROUND_TIMEOUT_MS, opts.signal);
            let r: Response;
            const body = (withSchema: boolean) => JSON.stringify({
                contents: history,
                generationConfig: { temperature: 0.2, maxOutputTokens: 16384, ...(opts.json && round === 0 ? { responseMimeType: 'application/json', ...(withSchema && schema ? { responseSchema: schema } : {}) } : {}) },
            });
            try {
                r = await this.fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.apiKey }, body: body(true), signal: t.signal });
            } catch (e) {
                t.done();
                throw cancelled(opts.signal) ?? new Error(sanitizeError(describeFetchError(e, ROUND_TIMEOUT_MS)));
            }
            let d = await readJson(r);
            if (!r.ok && r.status === 400 && schema && round === 0 && /schema|responseSchema|generation_config|generationConfig/i.test(String(d?.error?.message ?? ''))) {
                // The model or the API version cannot use this schema: ask again without it, and not again for this model and schema.
                this.noSchema.add(schemaKey(model, opts.schema));
                schema = undefined;
                try {
                    r = await this.fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.apiKey }, body: body(false), signal: t.signal });
                } catch (e) {
                    t.done();
                    throw cancelled(opts.signal) ?? new Error(sanitizeError(describeFetchError(e, ROUND_TIMEOUT_MS)));
                }
                d = await readJson(r);
            }
            t.done();
            if (!r.ok) { throw new Error(sanitizeError(d?.error?.message || '') || `HTTP ${r.status}`); }
            if (d?.promptFeedback?.blockReason) { throw new Error(`blocked by the provider's safety filter (${String(d.promptFeedback.blockReason)})`); }
            const um = d?.usageMetadata;
            if (um) {
                // promptTokenCount includes the implicitly cached part; report it separately.
                const cachedTok = Number(um.cachedContentTokenCount) || 0;
                usage.inputTokens! += Math.max(0, (Number(um.promptTokenCount) || 0) - cachedTok);
                usage.outputTokens! += Number(um.candidatesTokenCount) || 0;
                usage.cacheReadTokens! += cachedTok;
            }
            const cand = d?.candidates?.[0];
            const chunk = (Array.isArray(cand?.content?.parts) ? cand.content.parts : []).map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
            const finish = String(cand?.finishReason ?? 'STOP');
            if (!chunk && ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT'].includes(finish)) { throw new Error(`the response was withheld by the provider (${finish})`); }
            full += chunk;
            if (finish !== 'MAX_TOKENS') { break; }
            history.push({ role: 'model', parts: [{ text: chunk }] }, { role: 'user', parts: [{ text: 'Continue exactly where you stopped. Output only the continuation.' }] });
        }
        if (!full.trim()) { throw new Error('Gemini returned an empty response'); }
        opts.onUsage?.(usage);
        return full;
    }
}

// ── IBM watsonx.ai ───────────────────────────────────────────────────────────

export const WATSONX_REGIONS = ['us-south', 'eu-de', 'eu-gb', 'jp-tok', 'au-syd', 'ca-tor'];

export class WatsonxBackend implements Backend {
    private static readonly IAM = 'https://iam.cloud.ibm.com/identity/token';
    private static readonly VERSION = '2024-05-31';
    private tokens = new Map<string, { token: string; expiresAt: number }>();
    private limits = new Map<string, number>();
    constructor(private readonly fetchImpl: typeof fetch = fetch) {}

    /** Region is used to build a URL, so only whitelisted values are accepted. */
    private base(region?: string): string {
        return `https://${region && WATSONX_REGIONS.includes(region) ? region : 'us-south'}.ml.cloud.ibm.com`;
    }

    private async token(apiKey: string, signal?: AbortSignal): Promise<string> {
        const cached = this.tokens.get(apiKey);
        if (cached && cached.expiresAt - 60_000 > Date.now()) { return cached.token; }
        const t = timeoutSignal(LIGHT_TIMEOUT_MS, signal);
        try {
            const r = await this.fetchImpl(WatsonxBackend.IAM, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
                body: new URLSearchParams({ grant_type: 'urn:ibm:params:oauth:grant-type:apikey', apikey: apiKey }),
                signal: t.signal,
            });
            const d = await readJson(r);
            if (!r.ok || typeof d?.access_token !== 'string') { throw new Error(sanitizeError(d?.errorMessage || d?.error_description || '') || `HTTP ${r.status}`); }
            this.tokens.set(apiKey, { token: d.access_token, expiresAt: Date.now() + (typeof d.expires_in === 'number' ? d.expires_in * 1000 : 3_600_000) });
            return d.access_token;
        } finally { t.done(); }
    }

    async validate(c: Credentials) {
        if (!c.apiKey) { return { ok: false, error: 'API key is empty' }; }
        if (!c.projectId) { return { ok: false, error: 'Project ID is required' }; }
        try {
            await this.token(c.apiKey);
            return { ok: true };
        } catch (e) {
            return { ok: false, error: sanitizeError(describeFetchError(e, LIGHT_TIMEOUT_MS)) || 'Connection failed' };
        }
    }

    async listModels(c: Credentials): Promise<ModelInfo[]> {
        if (!c.apiKey) { return []; }
        const t = timeoutSignal(LIGHT_TIMEOUT_MS);
        try {
            const tok = await this.token(c.apiKey);
            const r = await this.fetchImpl(`${this.base(c.region)}/ml/v1/foundation_model_specs?version=${WatsonxBackend.VERSION}&limit=200&filters=function_text_generation`, { headers: { Authorization: `Bearer ${tok}` }, signal: t.signal });
            if (!r.ok) { return []; }
            const d = await readJson(r);
            const models: ModelInfo[] = (Array.isArray(d?.resources) ? d.resources : [])
                .map((m: any) => ({ id: String(m?.model_id ?? ''), label: String(m?.label ?? m?.model_id ?? ''), maxInputTokens: typeof m?.model_limits?.max_sequence_length === 'number' ? m.model_limits.max_sequence_length : undefined }))
                .filter((m: ModelInfo) => MODEL_PATTERN.test(m.id));
            for (const m of models) { if (m.maxInputTokens) { this.limits.set(m.id, m.maxInputTokens); } }
            // IBM Granite first (the default choice), then everything else.
            return [...models.filter(m => m.id.startsWith('ibm/granite')), ...models.filter(m => !m.id.startsWith('ibm/granite'))].slice(0, 100);
        } catch { return []; } finally { t.done(); }
    }

    maxInputTokens(model: string): number | undefined { return this.limits.get(model); }

    async complete(input: PromptInput, c: Credentials, model: string, opts: CompleteOptions = {}): Promise<string> {
        if (!MODEL_PATTERN.test(model)) { throw new Error('Invalid model identifier'); }
        if (!c.projectId) { throw new Error('watsonx Project ID is required — add it in Settings → AI engine'); }
        if (opts.attachments?.length) { throw new Error(attachmentSupport('watsonx', opts.attachments[0])!); }
        const url = `${this.base(c.region)}/ml/v1/text/generation?version=${WatsonxBackend.VERSION}`;
        const prompt = promptText(input);
        let running = prompt;
        let full = '';
        const usage: CallUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
        const tok = await this.token(c.apiKey, opts.signal);
        for (let round = 0; round <= MAX_CONTINUATIONS; round++) {
            const t = timeoutSignal(ROUND_TIMEOUT_MS, opts.signal);
            let r: Response;
            try {
                r = await this.fetchImpl(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
                    body: JSON.stringify({ input: running, model_id: model, project_id: c.projectId, parameters: { decoding_method: 'greedy', max_new_tokens: 8192, repetition_penalty: 1 } }),
                    signal: t.signal,
                });
            } catch (e) {
                throw cancelled(opts.signal) ?? new Error(sanitizeError(describeFetchError(e, ROUND_TIMEOUT_MS)));
            } finally { t.done(); }
            const d = await readJson(r);
            if (!r.ok) { throw new Error(sanitizeError(d?.errors?.[0]?.message || d?.message || '') || `HTTP ${r.status}`); }
            const g = d?.results?.[0];
            usage.inputTokens! += Number(g?.input_token_count) || 0;
            usage.outputTokens! += Number(g?.generated_token_count) || 0;
            full += String(g?.generated_text ?? '');
            if (g?.stop_reason !== 'max_tokens') { break; }
            // text/generation is single-shot: continue by growing the prompt with what was produced.
            running = `${prompt}${full}`;
        }
        if (!full.trim()) { throw new Error('watsonx returned an empty response'); }
        if (usage.inputTokens) { opts.onUsage?.(usage); }
        return full;
    }
}
