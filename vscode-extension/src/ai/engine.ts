/**
 * AI engine selection — the Liquid Template Debugger's provider set plus IBM Bob:
 * GitHub Copilot (VS Code Language Model API, no key), Anthropic Claude, IBM watsonx, IBM Bob
 * (Bob Shell CLI, locked down to text only — see bob.ts), Google Gemini, and Claude through the Claude Code
 * command line with its own sign-in (no key, locked down the same way — see claudeCli.ts).
 * The active provider and the model chosen per provider live in globalState; API keys, the
 * watsonx project id and the Bob team id live in VS Code SecretStorage and keys never reach the webview.
 */
import * as vscode from 'vscode';
import type { AiView, ModelView, ProviderId } from '../shared/types';
import {
    ClaudeBackend, GeminiBackend, WatsonxBackend, CLAUDE_DEFAULT_MODEL, KEYLESS, MODEL_PATTERN, PROVIDER_IDS, PROVIDER_LABELS, WATSONX_REGIONS,
    attachmentSupport, type Attachment, type Backend, type Credentials, type Effort, type ModelInfo, type PromptCacheTtl,
} from './backends';
import { repairJsonLocally, repairPrompt, outputContract, looksTruncated, normalizeStructured, PLAIN_SCHEMA_NOTE, STRUCTURED_NOTE, type StructuredKind } from './structured';
import { BobBackend, BOB_DEFAULT_MAX_COST, TEAM_ID_ERROR, TEAM_ID_PATTERN, type BobOptions } from './bob';
import { ClaudeCliBackend, CLAUDE_CLI_DEFAULT_MODEL, signInProblem, type ClaudeCliOptions } from './claudeCli';
import { PERSONAL_BUILD } from '../shared/buildKind';
import { completeStructured, listCopilotModels, chooseModel, promptBudgetChars, completeText, completeWithPictures, copilotPictureSupport, countTokensSafe, unavailableMessage } from './copilot';
import { extractJsonObject } from './jsonExtract';
import { type CallUsage, type KnownValue, type PromptInput, appendToPrompt, guardPrompt, promptText } from './prompt';
import { privacyOptions } from '../security/privacyConfig';
import { describeCounts } from '../security/protect';
import { ResponseCache } from './responseCache';

const STATE_KEY = 'logicAppBuilder.ai.v1';
const SECRET: Record<Exclude<ProviderId, 'copilot' | 'claude-cli'>, string> = {
    claude: 'logicAppBuilder.claude-api-key',
    gemini: 'logicAppBuilder.gemini-api-key',
    watsonx: 'logicAppBuilder.watsonx-api-key',
    bob: 'logicAppBuilder.bob-api-key',
};
const WATSONX_PROJECT = 'logicAppBuilder.watsonx-project-id';
const BOB_TEAM = 'logicAppBuilder.bob-team-id';
/** The webview shows a stored key as this mask; sending it back means "keep the stored key". */
export const KEY_MASK = '••••••••';
const PROMPT_CAP_CHARS = 360_000;

/** What the Settings ▸ AI engine form sends with a key. `teamId: ''` clears the Bob team id. */
export interface KeyInput { apiKey?: string; projectId?: string; region?: string; teamId?: string }

/**
 * Bob's executable and spend cap come from the user's own settings only: a repository's
 * .vscode/settings.json must not be able to point Bob at another program or raise the cap.
 * (Both settings are also machine / application scoped in package.json.)
 */
function bobOptions(): BobOptions {
    const cfg = vscode.workspace.getConfiguration('logicAppBuilder');
    const exe = cfg.inspect<string>('bob.path')?.globalValue;
    const cost = cfg.inspect<number>('bob.maxCostPerCall')?.globalValue;
    return { executable: typeof exe === 'string' ? exe : '', maxCost: typeof cost === 'number' ? cost : BOB_DEFAULT_MAX_COST };
}

/**
 * Where Claude Code is: the user's own setting only (a repository must not choose the program), else PATH, else the
 * program inside the installed Claude Code extension.
 */
function claudeCliOptions(): ClaudeCliOptions {
    const exe = vscode.workspace.getConfiguration('logicAppBuilder').inspect<string>('claudeCode.path')?.globalValue;
    return {
        executable: typeof exe === 'string' ? exe : '',
        extensionDir: vscode.extensions?.getExtension?.('anthropic.claude-code')?.extensionPath,
        planAllowed: PERSONAL_BUILD,
    };
}

interface AiState {
    provider: ProviderId;
    modelByProvider: Partial<Record<ProviderId, string>>;
    watsonxRegion: string;
}

/** What analyze / recommend call: one model of one provider. */
export interface LlmClient {
    provider: ProviderId;
    modelId: string;
    label: string;
    /** Characters of prompt this model can take. */
    budgetChars: number;
    /**
     * True when the provider caches the stable prompt prefix on request (Claude `cache_control`):
     * a long prefix is then cheap to repeat, so the whole LLD can stay in it.
     */
    cachesPrefix: boolean;
    /** True when the engine can be given a JSON schema the answer must follow (Claude, Gemini). */
    schemas?: boolean;
    complete(prompt: PromptInput, token?: vscode.CancellationToken, json?: boolean, onUsage?: (u: CallUsage) => void, call?: CallOptions): Promise<string>;
    /** Why this model cannot read the picture / PDF, or undefined when it can. */
    canRead(a: Pick<Attachment, 'mime' | 'data'>): string | undefined;
    /** Reads pictures / a PDF with a text prompt (diagram transcription). Pictures are sent as they are. */
    describe(prompt: string, attachments: Attachment[], token?: vscode.CancellationToken, onUsage?: (u: CallUsage) => void): Promise<string>;
}

/** Per-call options an engine may honour (others ignore them). */
export interface CallOptions {
    /** Claude reasoning effort for this call. */
    effort?: Effort;
    /** JSON schema for the answer (Claude, Gemini). */
    schema?: Record<string, unknown>;
}

/** Kinds of AI call, for the effort table. */
export type EffortCall = 'analyze' | 'recommend' | 'judge' | 'chat' | 'learning' | 'describe' | 'repair';

/**
 * Claude effort for a kind of call, from `logicAppBuilder.ai.effort`. 'auto' keeps every design
 * call (analysis, recommendations, skill proposals, pictures) at 'high', as before, and uses less
 * only where depth adds little: the judge (a checklist with evidence) 'medium', JSON repair 'low'.
 * One kind always gets the same effort, and the cheaper kinds never share a cached prompt prefix
 * with the design calls, so the provider's prompt cache is not disturbed.
 */
export function effortFor(kind: EffortCall, setting?: string): Effort {
    const v = setting ?? vscode.workspace.getConfiguration('logicAppBuilder').get<string>('ai.effort', 'auto');
    if (kind === 'repair') { return 'low'; }
    if (v === 'low' || v === 'medium' || v === 'high' || v === 'xhigh' || v === 'max') { return v; }
    return kind === 'judge' ? 'medium' : 'high';
}

/**
 * The cheaper model for routine calls (JSON repair, the judge) of a provider, from
 * `logicAppBuilder.ai.routineModel` ({"claude": "claude-haiku-5-5"}, …). User settings only: a
 * repository must not be able to switch the engineer's key to another model.
 */
export function routineModelFor(p: ProviderId): string | undefined {
    const v = vscode.workspace.getConfiguration('logicAppBuilder').inspect<Record<string, unknown>>('ai.routineModel')?.globalValue;
    const id = v && typeof v === 'object' ? v[p] : undefined;
    return typeof id === 'string' && MODEL_PATTERN.test(id.trim()) ? id.trim() : undefined;
}

/** Whether answers may be schema-enforced (`logicAppBuilder.ai.structuredOutput`, default on). */
export function structuredOutputEnabled(): boolean {
    return vscode.workspace.getConfiguration('logicAppBuilder').get<boolean>('ai.structuredOutput', true) !== false;
}

/** Provider prompt-cache TTL from `logicAppBuilder.tokens.promptCache` (default 1h — engineers review between steps). */
export function promptCacheTtl(): PromptCacheTtl {
    const v = vscode.workspace.getConfiguration('logicAppBuilder').get<string>('tokens.promptCache', '1h');
    return v === '5m' || v === 'off' ? v : '1h';
}

function toSignal(token?: vscode.CancellationToken): { signal: AbortSignal; dispose: () => void } {
    const ctl = new AbortController();
    const d = token?.onCancellationRequested(() => ctl.abort());
    if (token?.isCancellationRequested) { ctl.abort(); }
    return { signal: ctl.signal, dispose: () => d?.dispose() };
}

function budgetFromTokens(tokens: number | undefined, reserveOutput = 0): number {
    const t = tokens && tokens > 0 ? tokens : 32_000;
    return Math.max(8_000, Math.min(PROMPT_CAP_CHARS, Math.floor(Math.max(4_000, t - reserveOutput) * 3 * 0.9)));
}

/** Preferred model from a fresh list (same choices as the Liquid debugger). */
function preferredModel(p: ProviderId, models: ModelInfo[]): string | undefined {
    const ids = models.map(m => m.id);
    switch (p) {
        case 'claude-cli': return ids.find(x => x === CLAUDE_CLI_DEFAULT_MODEL) ?? ids[0];
        case 'claude': return ids.find(x => x === CLAUDE_DEFAULT_MODEL) ?? ids.find(x => x.startsWith('claude-opus')) ?? ids[0];
        case 'gemini': return ids.find(x => /flash/i.test(x) && !/lite|thinking|exp|preview|image|tts|audio/i.test(x)) ?? ids.find(x => /flash/i.test(x)) ?? ids[0];
        case 'watsonx': return ids.find(x => x.includes('granite') && x.includes('instruct')) ?? ids[0];
        default: return ids[0];
    }
}

export class AiEngine {
    private readonly backends: Record<Exclude<ProviderId, 'copilot'>, Backend>;
    private readonly claude: ClaudeBackend;
    private readonly watsonxBackend: WatsonxBackend;
    private readonly claudeCli: ClaudeCliBackend;
    private copilot: vscode.LanguageModelChat[] = [];
    private readonly cache = new Map<ProviderId, ModelInfo[]>();
    private configured: Record<ProviderId, boolean> = { copilot: false, claude: false, 'claude-cli': false, watsonx: false, bob: false, gemini: false };
    private watsonxProject = '';
    private bobTeam = '';
    private state: AiState;

    constructor(private readonly context: vscode.ExtensionContext, private readonly onChange: () => void, fetchImpl?: typeof fetch, private readonly log: (line: string) => void = () => undefined) {
        this.claude = new ClaudeBackend(fetchImpl);
        this.watsonxBackend = new WatsonxBackend(fetchImpl);
        this.claudeCli = new ClaudeCliBackend(claudeCliOptions);
        this.backends = { claude: this.claude, 'claude-cli': this.claudeCli, gemini: new GeminiBackend(fetchImpl), watsonx: this.watsonxBackend, bob: new BobBackend(bobOptions) };
        const saved = context.globalState.get<AiState>(STATE_KEY);
        this.state = {
            provider: saved?.provider && PROVIDER_IDS.includes(saved.provider) ? saved.provider : 'copilot',
            modelByProvider: saved?.modelByProvider ?? {},
            watsonxRegion: saved?.watsonxRegion && WATSONX_REGIONS.includes(saved.watsonxRegion) ? saved.watsonxRegion : 'us-south',
        };
    }

    get provider(): ProviderId { return this.state.provider; }

    private save(): void {
        void this.context.globalState.update(STATE_KEY, this.state);
        this.onChange();
    }

    /** Re-reads Copilot models and which keys are stored. */
    async refresh(): Promise<void> {
        this.copilot = await listCopilotModels();
        this.cache.set('copilot', this.copilot.map(m => ({ id: m.id, label: m.name, maxInputTokens: m.maxInputTokens })));
        const [claude, gemini, watsonx, project, bob, team] = await Promise.all([
            this.context.secrets.get(SECRET.claude), this.context.secrets.get(SECRET.gemini),
            this.context.secrets.get(SECRET.watsonx), this.context.secrets.get(WATSONX_PROJECT),
            this.context.secrets.get(SECRET.bob), this.context.secrets.get(BOB_TEAM),
        ]);
        this.watsonxProject = project ?? '';
        this.bobTeam = team ?? '';
        // Claude Code is only started for those who use it: here when it is the active engine, else from its settings page.
        if (this.state.provider === 'claude-cli') { await this.claudeCli.signIn(); }
        this.configured = { copilot: this.copilot.length > 0, claude: !!claude, 'claude-cli': this.claudeCli.signInView.state === 'ready', gemini: !!gemini, watsonx: !!watsonx && !!project, bob: !!bob };
        this.onChange();
    }

    /** Looks for Claude Code and its sign-in (Settings → AI engine). Makes no request to the AI. */
    async checkClaudeCli(): Promise<void> {
        await this.claudeCli.signIn(true);
        await this.refresh();
    }

    private async credentials(p: ProviderId, override?: KeyInput): Promise<Credentials> {
        if (p === 'copilot' || p === 'claude-cli') { return { apiKey: '' }; }
        const given = override?.apiKey && override.apiKey !== KEY_MASK ? override.apiKey.trim() : '';
        const apiKey = given || (await this.context.secrets.get(SECRET[p])) || '';
        if (p === 'bob') {
            // The form's value wins, even when empty (testing an Inference key without the stored team id).
            return { apiKey, teamId: override?.teamId !== undefined ? override.teamId.trim() : (await this.context.secrets.get(BOB_TEAM)) || '' };
        }
        if (p !== 'watsonx') { return { apiKey }; }
        return {
            apiKey,
            projectId: (override?.projectId ?? '').trim() || (await this.context.secrets.get(WATSONX_PROJECT)) || '',
            region: override?.region && WATSONX_REGIONS.includes(override.region) ? override.region : this.state.watsonxRegion,
        };
    }

    private selectedModel(p: ProviderId): string {
        const chosen = this.state.modelByProvider[p];
        if (chosen) { return chosen; }
        if (p === 'copilot') {
            const pref = vscode.workspace.getConfiguration('logicAppBuilder').get<string>('preferredModel');
            return chooseModel(this.copilot, undefined, pref)?.id ?? '';
        }
        if (p === 'claude') { return CLAUDE_DEFAULT_MODEL; }
        if (p === 'claude-cli') { return CLAUDE_CLI_DEFAULT_MODEL; }
        return preferredModel(p, this.cache.get(p) ?? []) ?? '';
    }

    isReady(): boolean {
        const p = this.state.provider;
        return this.configured[p] && (p !== 'copilot' || this.copilot.length > 0);
    }

    view(): AiView {
        const p = this.state.provider;
        const model = this.selectedModel(p);
        const models: ModelView[] = (this.cache.get(p) ?? []).map(m => ({ id: m.id, name: m.label, family: '', vendor: p, maxInputTokens: m.maxInputTokens ?? 0 }));
        const label = models.find(m => m.id === model)?.name ?? model;
        let reason: string | undefined;
        if (!this.configured[p]) {
            reason = p === 'copilot' ? unavailableMessage() : p === 'claude-cli' ? signInProblem(this.claudeCli.signInView) : p === 'watsonx' ? 'Add the IBM Cloud API key and the watsonx project id in Settings → AI engine.' : `Add your ${PROVIDER_LABELS[p]} API key in Settings → AI engine.`;
        } else if (!model) {
            reason = 'Choose a model in Settings → AI engine.';
        }
        return {
            provider: p,
            model,
            modelLabel: label,
            ready: !reason,
            reason,
            providers: PROVIDER_IDS.map(id => ({ id, label: PROVIDER_LABELS[id], needsKey: !KEYLESS.has(id), configured: this.configured[id] })),
            models,
            modelByProvider: { ...this.state.modelByProvider },
            watsonx: { projectId: this.watsonxProject, region: this.state.watsonxRegion, regions: WATSONX_REGIONS },
            bob: { teamId: this.bobTeam },
            claudeCli: this.claudeCli.signInView,
        };
    }

    /** Chooses the model of a provider; `activate` (default) also makes it the active engine. */
    select(p: ProviderId, model?: string, activate = true): void {
        if (!PROVIDER_IDS.includes(p)) { throw new Error(`Unknown provider ${p}`); }
        if (activate) { this.state.provider = p; }
        if (model !== undefined) {
            if (model && !/^[a-zA-Z0-9][a-zA-Z0-9._/:-]{0,127}$/.test(model)) { throw new Error('Invalid model id'); }
            this.state.modelByProvider = { ...this.state.modelByProvider, [p]: model || undefined };
        }
        this.save();
    }

    async saveKey(p: ProviderId, input: KeyInput): Promise<void> {
        if (p === 'copilot' || p === 'claude-cli') { return; }
        const key = input.apiKey && input.apiKey !== KEY_MASK ? input.apiKey.trim() : '';
        if (!key && !(await this.context.secrets.get(SECRET[p]))) { throw new Error('API key is required'); }
        const team = (input.teamId ?? '').trim();
        if (p === 'bob' && team && !TEAM_ID_PATTERN.test(team)) { throw new Error(TEAM_ID_ERROR); }
        if (key) { await this.context.secrets.store(SECRET[p], key); }
        if (p === 'watsonx') {
            if (input.projectId?.trim()) { await this.context.secrets.store(WATSONX_PROJECT, input.projectId.trim()); }
            if (input.region && WATSONX_REGIONS.includes(input.region)) { this.state.watsonxRegion = input.region; void this.context.globalState.update(STATE_KEY, this.state); }
        }
        if (p === 'bob' && input.teamId !== undefined) {
            if (team) { await this.context.secrets.store(BOB_TEAM, team); } else { await this.context.secrets.delete(BOB_TEAM); }
        }
        this.cache.delete(p);
        await this.refresh();
    }

    async forgetKey(p: ProviderId): Promise<void> {
        if (p === 'copilot' || p === 'claude-cli') { return; }
        await this.context.secrets.delete(SECRET[p]);
        if (p === 'watsonx') { await this.context.secrets.delete(WATSONX_PROJECT); }
        if (p === 'bob') { await this.context.secrets.delete(BOB_TEAM); }
        this.cache.delete(p);
        await this.refresh();
    }

    async validate(p: ProviderId, input?: KeyInput): Promise<{ ok: boolean; error?: string }> {
        if (p === 'copilot') {
            await this.refresh();
            return this.copilot.length ? { ok: true } : { ok: false, error: unavailableMessage() };
        }
        const r = await this.backends[p].validate(await this.credentials(p, input));
        // The test looked at the sign-in anew: what Settings shows follows it.
        if (p === 'claude-cli') { await this.refresh(); }
        return r;
    }

    async listModels(p: ProviderId, input?: KeyInput): Promise<ModelView[]> {
        let list: ModelInfo[];
        if (p === 'copilot') {
            await this.refresh();
            list = this.cache.get('copilot') ?? [];
        } else {
            const c = await this.credentials(p, input);
            list = c.apiKey || KEYLESS.has(p) ? await this.backends[p].listModels(c) : [];
            this.cache.set(p, list);
            // Keep the saved choice when it still exists; otherwise preselect the preferred model.
            const saved = this.state.modelByProvider[p];
            if (list.length && (!saved || !list.some(m => m.id === saved))) {
                const pref = preferredModel(p, list);
                if (pref) { this.state.modelByProvider = { ...this.state.modelByProvider, [p]: pref }; void this.context.globalState.update(STATE_KEY, this.state); }
            }
            this.onChange();
        }
        return list.map(m => ({ id: m.id, name: m.label, family: '', vendor: p, maxInputTokens: m.maxInputTokens ?? 0 }));
    }

    /**
     * Egress guard: every prompt, from every code path, is checked once more right before it leaves
     * for any provider. Only counts are logged — never a value.
     */
    /** Values the current session already protected (the egress guard's tripwire); set by the controller. */
    private knownValues: () => readonly KnownValue[] = () => [];
    setKnownValues(fn: () => readonly KnownValue[]): void { this.knownValues = fn; }

    private guard(prompt: PromptInput, provider: ProviderId): PromptInput {
        const g = guardPrompt(prompt, privacyOptions(), this.knownValues());
        if (g.total) { this.log(`[privacy] ${provider}: ${g.total} sensitive value(s) caught by the egress guard and replaced before sending (${describeCounts(g.counts)})`); }
        return g.prompt;
    }

    /**
     * The routine-call client (`logicAppBuilder.ai.routineModel` for the active provider), or
     * undefined when none is set, it is the main model, or it is not available — callers then use
     * the main client, exactly as before.
     */
    async routineClient(): Promise<LlmClient | undefined> {
        const p = this.state.provider;
        const id = routineModelFor(p);
        if (!id || id === this.selectedModel(p)) { return undefined; }
        try {
            return await this.client(id);
        } catch (e) {
            this.log(`[ai] routine model ${id} is not available (${(e as Error).message}) — the main model answers routine calls`);
            return undefined;
        }
    }

    /**
     * The client for the active provider + model (or `modelOverride` of the same provider — the
     * routine model); throws a user-facing error when not ready.
     */
    async client(modelOverride?: string): Promise<LlmClient> {
        const p = this.state.provider;
        if (p === 'copilot') {
            if (!this.copilot.length) { this.copilot = await listCopilotModels(); }
            const model = modelOverride
                // A routine model must exist as named: never fall back to another (maybe dearer) model.
                ? this.copilot.find(m => m.id === modelOverride) ?? this.copilot.find(m => m.family === modelOverride)
                : chooseModel(this.copilot, this.state.modelByProvider.copilot, vscode.workspace.getConfiguration('logicAppBuilder').get<string>('preferredModel'));
            if (!model) { throw new Error(modelOverride ? `GitHub Copilot has no model "${modelOverride}"` : unavailableMessage()); }
            const structuredCopilot = vscode.workspace.getConfiguration('logicAppBuilder').get<boolean>('ai.copilotStructuredOutput', false) === true;
            return {
                provider: p, modelId: model.id, label: `${model.name} (GitHub Copilot)`, budgetChars: promptBudgetChars(model),
                // The Copilot extension API takes no cache markers; the stable prefix goes first so models
                // with automatic prefix caching can reuse it, and the local response cache saves repeats.
                cachesPrefix: false,
                // Opt-in spike (M-3): the answer as a forced tool call; falls back to plain text when the model makes none.
                schemas: structuredCopilot,
                complete: async (prompt, token, _json, onUsage, call) => {
                    const text = promptText(this.guard(prompt, p));
                    // Copilot reports no usage: count with the model's own tokenizer, in parallel with the request.
                    const counting = onUsage ? countTokensSafe(model, text, token) : undefined;
                    let answer: string | undefined;
                    if (structuredCopilot && call?.schema) {
                        try { answer = await completeStructured(model, text, call.schema, token); }
                        catch (e) { if ((e as Error)?.message === 'Cancelled') { throw e; } this.log(`[ai] Copilot structured output failed (${(e as Error).message}) — plain text is used`); }
                    }
                    answer ??= await completeText(model, text, token);
                    if (onUsage && counting) {
                        const [input, output] = await Promise.all([counting, countTokensSafe(model, answer, token)]);
                        if (input !== undefined) { onUsage({ inputTokens: input, outputTokens: output, source: 'tokenizer' }); }
                    }
                    return answer;
                },
                canRead: a => attachmentSupport('copilot', a) ?? copilotPictureSupport(model),
                describe: async (prompt, attachments, token, onUsage) => {
                    for (const a of attachments) {
                        const why = attachmentSupport('copilot', a) ?? copilotPictureSupport(model);
                        if (why) { throw new Error(why); }
                    }
                    const text = promptText(this.guard(prompt, p));
                    const answer = await completeWithPictures(model, text, attachments, token);
                    if (onUsage) {
                        const output = await countTokensSafe(model, answer, token);
                        if (output !== undefined) { onUsage({ outputTokens: output, source: 'tokenizer' }); }
                    }
                    return answer;
                },
            };
        }
        const creds = await this.credentials(p);
        if (!creds.apiKey && !KEYLESS.has(p)) { throw new Error(`${PROVIDER_LABELS[p]} is not set up — add the API key in Settings → AI engine.`); }
        if (p === 'watsonx' && !creds.projectId) { throw new Error('IBM watsonx needs a project id — add it in Settings → AI engine.'); }
        let modelId = modelOverride ?? this.selectedModel(p);
        if (!modelId) {
            await this.listModels(p);
            modelId = this.selectedModel(p);
        }
        if (!modelId) { throw new Error(`No ${PROVIDER_LABELS[p]} model is available for this key.`); }
        if (modelOverride && !MODEL_PATTERN.test(modelOverride)) { throw new Error('Invalid model id'); }
        let maxInput = (this.cache.get(p) ?? []).find(m => m.id === modelId)?.maxInputTokens;
        if (p === 'claude' && !maxInput) { maxInput = await this.claude.maxInputTokens(creds, modelId).catch(() => undefined); }
        if (p === 'watsonx' && !maxInput) { maxInput = this.watsonxBackend.maxInputTokens(modelId); }
        const backend = this.backends[p];
        // Claude Code caches the fixed part itself; there is no setting for it on its command line.
        const cacheTtl: PromptCacheTtl = p === 'claude' ? promptCacheTtl() : p === 'claude-cli' ? '1h' : 'off';
        return {
            provider: p,
            modelId,
            label: `${(this.cache.get(p) ?? []).find(m => m.id === modelId)?.label ?? modelId} (${PROVIDER_LABELS[p]})`,
            budgetChars: budgetFromTokens(maxInput, p === 'watsonx' ? 8_192 : 0),
            cachesPrefix: cacheTtl !== 'off',
            schemas: p === 'claude' || p === 'gemini',
            complete: async (prompt, token, json, onUsage, call) => {
                const s = toSignal(token);
                try {
                    return await backend.complete(this.guard(prompt, p), creds, modelId, { json, signal: s.signal, cacheTtl, onUsage, effort: call?.effort, schema: json ? call?.schema : undefined });
                } catch (e) {
                    const msg = (e as Error).message ?? String(e);
                    throw new Error(msg === 'Cancelled' ? 'Cancelled' : `${PROVIDER_LABELS[p]} request failed: ${msg}`);
                } finally { s.dispose(); }
            },
            canRead: a => attachmentSupport(p, a),
            describe: async (prompt, attachments, token, onUsage) => {
                for (const a of attachments) {
                    const why = attachmentSupport(p, a);
                    if (why) { throw new Error(why); }
                }
                const s = toSignal(token);
                try {
                    return await backend.complete(this.guard(prompt, p), creds, modelId, { signal: s.signal, onUsage, attachments });
                } catch (e) {
                    const msg = (e as Error).message ?? String(e);
                    throw new Error(msg === 'Cancelled' ? 'Cancelled' : `${PROVIDER_LABELS[p]} request failed: ${msg}`);
                } finally { s.dispose(); }
            },
        };
    }
}

export interface JsonCallResult {
    value: unknown;
    /** Answered from the local response cache — no request was sent. */
    fromCache: boolean;
    /** Usage the provider reported, summed over the call and its JSON retry. */
    usage?: CallUsage;
    /** Characters of the (last) answer. */
    answerChars?: number;
    /** How a broken JSON answer was made usable: fixed locally, by the small repair call, or by asking again. */
    repaired?: 'local' | 'call' | 'retry';
}

/** A failed call carries the usage reported before it failed (e.g. two answers that were not JSON). */
export function usageOfError(e: unknown): CallUsage | undefined {
    return (e as { callUsage?: CallUsage } | undefined)?.callUsage;
}

export interface JsonCallOptions {
    /** Local response cache; omitted = always ask the model. */
    cache?: ResponseCache;
    /** Cache namespace, e.g. 'analyze' or 'recommend'. */
    kind?: string;
    /**
     * Store the answer only when this returns true — an answer the builder cannot use (no workflow,
     * no usable step) must not be replayed when the engineer simply asks again.
     */
    cacheIf?: (value: unknown) => boolean;
    /** Ask the model even when the cache holds an answer (Re-analyze); the new answer replaces it. */
    refresh?: boolean;
    /**
     * JSON schema for the answer, used on engines that enforce one (Claude, Gemini) unless
     * `logicAppBuilder.ai.structuredOutput` is off. Other engines keep the prompt's JSON contract.
     */
    schema?: Record<string, unknown>;
    /** Turns a schema-shaped answer back into the prompt's shape (cached answers too). */
    structuredKind?: StructuredKind;
    /** Claude effort for this call (see effortFor). */
    effort?: Effort;
    /** Client for the small JSON-repair call (the routine model); default: the same client. */
    repairClient?: LlmClient;
}

const RETRY_NOTE = '\n\nYour previous answer was not a valid JSON object. Return ONLY the JSON object described in OUTPUT — no prose, no code fences.';
const RETRY_CUT_NOTE = '\n\nYour previous answer was not a valid JSON object: it stopped before the end. Return ONLY the JSON object described in OUTPUT, kept short — no prose, no code fences, nothing repeated.';

function parseJson(text: string): { value: unknown; local: boolean } | undefined {
    try { return { value: extractJsonObject(text), local: false }; } catch { /* try the local repair */ }
    const v = repairJsonLocally(text);
    return v === undefined ? undefined : { value: v, local: true };
}

/** Length of the JSON part without whitespace: a syntax-only repair keeps it nearly the same. */
function jsonCore(text: string): number {
    const a = text.indexOf('{');
    const b = text.lastIndexOf('}');
    return (a >= 0 && b > a ? text.slice(a, b + 1) : text).replace(/\s+/g, '').length;
}

/**
 * The small repair call: only the broken answer and its contract go out, at low effort, to the
 * routine model when one is set. Used only for a complete answer that looks like JSON (prose or a
 * cut-off answer gets the full retry, as before). A "repair" that changes the size of the content
 * noticeably is discarded — it rewrote instead of fixing — and the full retry follows.
 */
async function repairByCall(broken: string, prompt: PromptInput, client: LlmClient, opts: JsonCallOptions, token: vscode.CancellationToken | undefined, onUsage: (u: CallUsage) => void): Promise<{ value: unknown; text: string } | undefined> {
    if (!broken.includes('{') || looksTruncated(broken)) { return undefined; }
    const contract = outputContract(promptText(prompt)) ?? (opts.schema ? JSON.stringify(opts.schema) : undefined);
    const request = repairPrompt(broken, contract);
    if (!request) { return undefined; }
    let text: string;
    try {
        text = await (opts.repairClient ?? client).complete(request, token, true, onUsage, { effort: effortFor('repair') });
    } catch (e) {
        if ((e as Error)?.message === 'Cancelled' || token?.isCancellationRequested) { throw e; }
        return undefined;
    }
    const parsed = parseJson(text);
    if (!parsed) { return undefined; }
    const ratio = JSON.stringify(parsed.value).length / Math.max(1, jsonCore(broken));
    return ratio >= 0.8 && ratio <= 1.25 ? { value: parsed.value, text } : undefined;
}

/**
 * Sends the prompt and parses a JSON object. A broken answer is fixed locally when it can be (no
 * cost), else by a small repair call that sends only the answer and the contract, else — as
 * before — by asking once more for JSON only (the retry keeps the stable prefix, so a cached prefix
 * is read again, not re-written). With `opts.schema`, engines that enforce schemas always return
 * the right shape. With `opts.cache`, an identical earlier prompt to the same model is answered locally.
 */
export async function completeJsonCached(client: LlmClient, prompt: PromptInput, token?: vscode.CancellationToken, opts: JsonCallOptions = {}): Promise<JsonCallResult> {
    const text = promptText(prompt);
    const finish = (v: unknown) => (opts.structuredKind ? normalizeStructured(opts.structuredKind, v) : v);
    const key = opts.cache ? ResponseCache.key(opts.kind ?? 'json', client.provider, client.modelId, text) : '';
    if (opts.cache && !opts.refresh) {
        const hit = opts.cache.get(key, text.length);
        if (hit !== undefined) {
            try { return { value: finish(extractJsonObject(hit)), fromCache: true, answerChars: hit.length }; } catch { /* unusable entry: ask the model */ }
        }
    }
    const useSchema = !!(opts.schema && client.schemas && structuredOutputEnabled());
    const call: CallOptions = { effort: opts.effort, schema: useSchema ? opts.schema : undefined };
    // How to fill the JSON-text fields of the schema; after the cached prefix, so the prefix is unchanged.
    const sent = useSchema ? appendToPrompt(prompt, `\n\n${opts.structuredKind ? STRUCTURED_NOTE : PLAIN_SCHEMA_NOTE}`) : prompt;
    let usage: CallUsage | undefined;
    const onUsage = (u: CallUsage) => {
        usage = {
            inputTokens: (usage?.inputTokens ?? 0) + (u.inputTokens ?? 0),
            outputTokens: (usage?.outputTokens ?? 0) + (u.outputTokens ?? 0),
            cacheReadTokens: (usage?.cacheReadTokens ?? 0) + (u.cacheReadTokens ?? 0),
            cacheWriteTokens: (usage?.cacheWriteTokens ?? 0) + (u.cacheWriteTokens ?? 0),
            source: u.source === 'tokenizer' || usage?.source === 'tokenizer' ? 'tokenizer' : 'provider',
        };
    };
    let answer: string;
    let value: unknown;
    /** What is cached: the answer as sent, or the repaired JSON when the answer itself does not parse. */
    let stored: string;
    let repaired: JsonCallResult['repaired'];
    try {
        answer = await client.complete(sent, token, true, onUsage, call);
        stored = answer;
        let parsed = parseJson(answer);
        if (parsed?.local) { repaired = 'local'; stored = JSON.stringify(parsed.value); }
        if (!parsed) {
            const fixed = await repairByCall(answer, prompt, client, opts, token, onUsage);
            if (fixed) { parsed = { value: fixed.value, local: false }; repaired = 'call'; stored = JSON.stringify(fixed.value); }
        }
        if (!parsed) {
            const retry = appendToPrompt(sent, looksTruncated(answer) ? RETRY_CUT_NOTE : RETRY_NOTE);
            answer = await client.complete(retry, token, true, onUsage, call);
            parsed = parseJson(answer);
            if (!parsed) { extractJsonObject(answer); throw new Error('The model did not return a JSON object.'); } // throws the parser's own message first
            repaired = 'retry';
            stored = parsed.local ? JSON.stringify(parsed.value) : answer;
        }
        value = finish(parsed.value);
    } catch (e) {
        if (usage && e && typeof e === 'object') { (e as { callUsage?: CallUsage }).callUsage = usage; }
        throw e;
    }
    if (opts.cache && (!opts.cacheIf || opts.cacheIf(value))) { opts.cache.set(key, opts.kind ?? 'json', stored); }
    return { value, fromCache: false, usage, answerChars: answer.length, ...(repaired ? { repaired } : {}) };
}

/** One line for the output channel: what the provider billed, or that nothing was sent. */
export function describeUsage(r: Pick<JsonCallResult, 'fromCache' | 'usage'>, promptChars: number): string {
    if (r.fromCache) { return `answered from the local response cache — no request sent (~${Math.round(promptChars / 3).toLocaleString('en-US')} prompt tokens saved)`; }
    const u = r.usage;
    if (!u) { return `~${Math.round(promptChars / 3).toLocaleString('en-US')} prompt tokens (estimate; the provider reports no usage)`; }
    const total = (u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
    const read = u.cacheReadTokens ?? 0;
    return `input ${total.toLocaleString('en-US')} tokens (cache read ${read.toLocaleString('en-US')}${total ? ` = ${Math.round((100 * read) / total)}%` : ''}, cache write ${(u.cacheWriteTokens ?? 0).toLocaleString('en-US')}, uncached ${(u.inputTokens ?? 0).toLocaleString('en-US')}), output ${(u.outputTokens ?? 0).toLocaleString('en-US')}`;
}
