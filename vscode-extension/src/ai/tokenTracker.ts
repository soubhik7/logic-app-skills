/**
 * Live tracker of AI token consumption — the token counterpart of the skills tracker.
 *
 * Every AI call (LLD analysis, each recommendation, judges, the learning agent, @logicapp chat) is
 * one entry: which engine and model, how large the prompt was and which prompt sections took the
 * tokens (governance rules, routed skills, catalog shapes, LLD, workflow JSON…), how much of it the
 * provider served from its prompt cache, and whether the local response cache answered it
 * without sending anything. Session totals sit on top.
 *
 * Numbers come from the provider's usage report (Claude, Gemini, watsonx), from Copilot's own
 * tokenizer (`countTokens`), or — when neither is available — an estimate of 3 characters per
 * token, flagged as such. Pure — no vscode import.
 */
import type { TokenCallKind, TokenCallView, TokenForecastView, TokenSectionView, TokenSessionView, TokenTotalsView, TokenUsageView } from '../shared/types';
import { type CallUsage, type PromptInput, isPrompt, promptText } from './prompt';
import { type ResolvedPrice, PRICES_AS_OF, costUsd } from './pricing';

/** What a model costs, as the controller resolves it from the settings. */
export interface PriceInfo {
    price?: ResolvedPrice;
    /** USD per request for GitHub Copilot (logicAppBuilder.tokens.copilotRequestPrice), when set. */
    requestPrice?: number;
    /** Claude prompt-cache TTL in effect (decides the cache-write price). */
    ttl: '5m' | '1h' | 'off';
}

/** The engine the forecast is for, and how much of the build is left. */
export interface ForecastInput {
    provider: string;
    model: string;
    contextWindow?: number;
    remainingSteps: number;
}

const MAX_CALLS = 60;
/** The extension's own budget heuristic (see engine.budgetFromTokens). */
export const CHARS_PER_TOKEN = 3;

export function estimateTokens(chars: number): number {
    return Math.max(0, Math.round(chars / CHARS_PER_TOKEN));
}

/** Known prompt sections → stable id + English title (the webview translates the id). */
const SECTIONS: Array<[RegExp, string, string]> = [
    [/^SKILL RULES$/, 'governance', 'Governance rules'],
    [/^PROJECT GUIDELINES FOR THIS STEP/, 'stepGuidelines', 'Project guidelines for this step'],
    [/^PROJECT GUIDELINES/, 'guidelines', 'Project guidelines'],
    [/^GUIDELINE MAP/, 'guidelineMap', 'Guideline map'],
    [/^BUILD SKILL RULES/, 'routedSkills', 'Skills routed from the LLD'],
    [/^(STEP SKILL RULES|TOPIC SKILL RULES|RELEVANT SKILLS)/, 'stepSkills', 'Step skills'],
    [/^LLD INTAKE RULES/, 'intake', 'LLD intake rules'],
    [/^(HOW LLD SECTIONS MAP|WHICH TRIGGER)/, 'decisionTables', 'Decision tables'],
    [/^(CATALOG IDS|OTHER CATALOG IDS|CATALOG —)/, 'catalogIndex', 'Catalog index'],
    [/^(CATALOG ENTRIES|RELEVANT CATALOG ENTRIES)/, 'catalogShapes', 'Catalog shapes (codeView)'],
    [/^PROFILES?\b/, 'profile', 'Profile'],
    [/^TASK$/, 'task', 'Task'],
    [/^OUTPUT$/, 'output', 'Output contract'],
    [/^LANGUAGE$/, 'language', 'Language'],
    [/^(NOW|QUESTION)$/, 'instruction', 'Instruction'],
    [/^DOCUMENTS/, 'documents', 'Documents (whole)'],
    [/^LLD DIGEST/, 'lldDigest', 'LLD digest'],
    [/^LLD MAP/, 'lldMap', 'LLD section map'],
    [/^LLD SECTIONS FOR THIS STEP/, 'lldSections', 'LLD sections for this step'],
    [/^(BUILD OUTLINE|NEXT PENDING OUTLINE ITEM)/, 'outline', 'Outline'],
    [/^(ANSWERS THE ENGINEER GAVE|OPEN QUESTIONS)/, 'questions', 'Questions and answers'],
    [/^ENGINEER DECISIONS/, 'decisions', 'Decisions log'],
    [/^CONTAINERS/, 'containers', 'Containers'],
    [/^(CURRENT .*workflow\.json|WORKFLOW BEING BUILT)/, 'workflowJson', 'Workflow JSON'],
    [/^ENGINEER FEEDBACK/, 'feedback', 'Engineer feedback'],
];

function classify(title: string): { id: string; title: string } {
    const hit = SECTIONS.find(([re]) => re.test(title));
    return hit ? { id: hit[1], title: hit[2] } : { id: 'other', title: title.slice(0, 80) };
}

/**
 * Splits a prompt at its "=== TITLE ===" headers into sections (same-id sections of one part are
 * merged). Text before the first header is the core rules; a prompt without headers is one section.
 * `tokens` is filled in proportionally to `totalTokens`.
 */
export function promptSections(prompt: PromptInput, totalTokens?: number): TokenSectionView[] {
    const parts: Array<{ text: string; stable: boolean }> = isPrompt(prompt) ? [{ text: prompt.stable, stable: true }, { text: prompt.dynamic, stable: false }] : [{ text: prompt, stable: false }];
    const out: TokenSectionView[] = [];
    const add = (id: string, title: string, chars: number, stable: boolean) => {
        if (chars <= 0) { return; }
        const same = out.find(x => x.id === id && x.stable === stable && (id !== 'other' || x.title === title));
        if (same) { same.chars += chars; } else { out.push({ id, title, chars, tokens: 0, stable }); }
    };
    parts.forEach((part, pi) => {
        const heads = [...part.text.matchAll(/^=== (.+?) ===[ \t]*$/gm)];
        const firstAt = heads.length ? heads[0].index! : part.text.length;
        const pre = part.text.slice(0, firstAt);
        if (pre.trim()) { add(pi === 0 && heads.length ? 'core' : 'other', pi === 0 && heads.length ? 'Core rules' : 'Prompt', pre.length, part.stable); }
        heads.forEach((h, i) => {
            const end = i + 1 < heads.length ? heads[i + 1].index! : part.text.length;
            const c = classify(h[1].trim());
            add(c.id, c.title, end - h.index!, part.stable);
        });
    });
    scaleTokens(out, totalTokens ?? estimateTokens(out.reduce((n, s) => n + s.chars, 0)));
    return out;
}

function scaleTokens(sections: TokenSectionView[], total: number): void {
    const chars = sections.reduce((n, s) => n + s.chars, 0) || 1;
    for (const s of sections) { s.tokens = Math.round((s.chars / chars) * total); }
}

function zeroTotals(): TokenTotalsView {
    return { requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, savedTokens: 0, estimated: false, costUsd: 0, savedUsd: 0, unpricedCalls: 0 };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export interface TokenSnapshot { v: 1; calls: TokenCallView[]; totals: TokenTotalsView; seq: number; sessionId?: string; startedAt?: number }

export interface CallResult {
    fromCache: boolean;
    usage?: CallUsage;
    /** Characters of the answer (output estimate when the engine reports no usage). */
    answerChars?: number;
}

export class TokenTracker {
    private calls: TokenCallView[] = [];
    private totals: TokenTotalsView = zeroTotals();
    private seq = 0;
    /** The build session the numbers belong to. */
    public sessionId = '';
    public startedAt = Date.now();
    /** Called after every change (the controller re-renders the panel). */
    public onChange: () => void = () => undefined;
    /** Prices per engine + model (set by the controller from the settings; none in tests). */
    public pricer: (provider: string, model: string) => PriceInfo = () => ({ ttl: 'off' });

    /** Starts a call: the prompt size and its sections are known before anything is sent. */
    begin(kind: TokenCallKind, label: string, engine: { provider: string; modelId: string }, prompt: PromptInput, extra: { lldMode?: 'full' | 'relevant' } = {}): TokenCallView {
        const text = promptText(prompt);
        const call: TokenCallView = {
            id: `t${++this.seq}`,
            kind,
            label: label.slice(0, 160),
            provider: engine.provider,
            model: engine.modelId,
            status: 'running',
            startedAt: Date.now(),
            promptChars: text.length,
            stableChars: isPrompt(prompt) ? prompt.stable.length : 0,
            inputTokens: estimateTokens(text.length),
            source: 'estimate',
            ...(extra.lldMode ? { lldMode: extra.lldMode } : {}),
            sections: promptSections(prompt),
        };
        this.calls.unshift(call);
        if (this.calls.length > MAX_CALLS) { this.calls.length = MAX_CALLS; }
        this.onChange();
        return call;
    }

    /** The call finished: record what the engine reported (or what the local cache saved). */
    end(call: TokenCallView, r: CallResult, detail?: string): void {
        call.status = 'done';
        call.endedAt = Date.now();
        if (detail) { call.detail = detail.slice(0, 300); }
        if (r.fromCache) {
            call.fromCache = true;
            call.outputTokens = r.answerChars !== undefined ? estimateTokens(r.answerChars) : undefined;
            this.totals.localHits++;
            this.totals.savedTokens += call.inputTokens;
            const pr = this.pricer(call.provider, call.model);
            const avoided = call.provider === 'copilot' && pr.requestPrice ? pr.requestPrice
                : pr.price ? costUsd(pr.price, { inputTokens: call.inputTokens, outputTokens: call.outputTokens ?? 0 }, pr.ttl) : 0;
            this.totals.savedUsd += avoided;
            call.costUsd = 0;
        } else {
            this.applyUsage(call, r.usage, r.answerChars);
            this.totals.requests++;
            this.priceCall(call);
        }
        this.onChange();
    }

    /** The call failed or was cancelled; tokens count only when the engine reported usage for it. */
    fail(call: TokenCallView, status: 'error' | 'cancelled', detail?: string, usage?: CallUsage): void {
        call.status = status;
        call.endedAt = Date.now();
        if (detail) { call.detail = detail.slice(0, 300); }
        if (usage && ((usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)) > 0) {
            this.applyUsage(call, usage, undefined);
            this.totals.requests++;
            this.priceCall(call);
        }
        this.onChange();
    }

    private priceCall(call: TokenCallView): void {
        const pr = this.pricer(call.provider, call.model);
        if (call.provider === 'copilot' && pr.requestPrice) {
            call.costUsd = pr.requestPrice;
            call.priceBasis = 'request';
        } else if (pr.price) {
            const read = call.cacheReadTokens ?? 0;
            const write = call.cacheWriteTokens ?? 0;
            call.costUsd = costUsd(pr.price, { inputTokens: Math.max(0, call.inputTokens - read - write), outputTokens: call.outputTokens ?? 0, cacheReadTokens: read, cacheWriteTokens: write }, pr.ttl);
            call.priceBasis = pr.price.basis;
        }
        if (call.costUsd === undefined) { this.totals.unpricedCalls++; } else { this.totals.costUsd += call.costUsd; }
    }

    private applyUsage(call: TokenCallView, u: CallUsage | undefined, answerChars: number | undefined): void {
        const reported = u && ((u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0)) > 0;
        if (reported) {
            call.inputTokens = (u!.inputTokens ?? 0) + (u!.cacheReadTokens ?? 0) + (u!.cacheWriteTokens ?? 0);
            call.cacheReadTokens = u!.cacheReadTokens || undefined;
            call.cacheWriteTokens = u!.cacheWriteTokens || undefined;
            call.source = u!.source === 'tokenizer' ? 'tokenizer' : 'provider';
            scaleTokens(call.sections, call.inputTokens);
        } else {
            this.totals.estimated = true;
        }
        call.outputTokens = u?.outputTokens !== undefined && reported ? u.outputTokens : answerChars !== undefined ? estimateTokens(answerChars) : undefined;
        if (!reported || u?.outputTokens === undefined) { this.totals.estimated = true; }
        this.totals.inputTokens += call.inputTokens;
        this.totals.outputTokens += call.outputTokens ?? 0;
        this.totals.cacheReadTokens += call.cacheReadTokens ?? 0;
        this.totals.cacheWriteTokens += call.cacheWriteTokens ?? 0;
    }

    reset(): void {
        this.calls = this.calls.filter(c => c.status === 'running');
        this.totals = zeroTotals();
        this.startedAt = Date.now();
        this.onChange();
    }

    /** A new build session: everything starts again at zero (archive the old one first — see TokenHistory). */
    startSession(sessionId: string): void {
        this.sessionId = sessionId;
        this.reset();
    }

    /** Anything recorded in this session (a sent request, a local-cache answer or a finished call)? */
    get hasActivity(): boolean {
        return this.totals.requests + this.totals.localHits > 0 || this.calls.some(c => c.status !== 'running');
    }

    /** The current session's numbers as a history record. */
    sessionRecord(meta: { title: string; project?: string; workspace?: string; skillsSeen?: number; entriesSeen?: number; steps?: number }): TokenSessionView {
        const done = this.calls.filter(c => c.status !== 'running');
        return {
            id: `${this.sessionId || 'session'}-${this.startedAt.toString(36)}`,
            sessionId: this.sessionId,
            ...meta,
            startedAt: Math.min(this.startedAt, ...done.map(c => c.startedAt)),
            totals: { ...this.totals },
            engines: [...new Set(done.filter(c => !c.fromCache).map(c => `${c.provider}/${c.model}`))],
            calls: done.length,
        };
    }

    view(forecast?: ForecastInput): TokenUsageView {
        const kinds = new Map<TokenCallKind, { kind: TokenCallKind; requests: number; localHits: number; inputTokens: number; outputTokens: number; costUsd: number }>();
        for (const c of this.calls) {
            if (c.status === 'running') { continue; }
            const k = kinds.get(c.kind) ?? { kind: c.kind, requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
            if (c.fromCache) { k.localHits++; } else if (c.status === 'done' || c.source !== 'estimate') {
                k.requests++;
                k.inputTokens += c.inputTokens;
                k.outputTokens += c.outputTokens ?? 0;
                k.costUsd += c.costUsd ?? 0;
            }
            kinds.set(c.kind, k);
        }
        return {
            session: { id: this.sessionId, startedAt: this.startedAt },
            calls: this.calls.map(c => ({ ...c, sections: c.sections.map(s => ({ ...s })) })),
            runningId: this.calls.find(c => c.status === 'running')?.id,
            totals: { ...this.totals },
            byKind: [...kinds.values()].sort((a, b) => b.inputTokens - a.inputTokens),
            ...(forecast ? { forecast: this.forecast(forecast) } : {}),
        };
    }

    /**
     * Next step and rest of the build for the active engine, from the latest recommend calls (the
     * same model's when there are any). With Claude prompt caching on, the stable prefix is
     * assumed to be served from the cache (a warm cache: steps less than the TTL apart).
     */
    forecast(f: ForecastInput): TokenForecastView {
        const pr = this.pricer(f.provider, f.model);
        const assumesPrefixCache = f.provider === 'claude' && pr.ttl !== 'off';
        const out: TokenForecastView = {
            provider: f.provider,
            model: f.model,
            ...(f.contextWindow ? { contextWindow: f.contextWindow } : {}),
            remainingSteps: Math.max(0, f.remainingSteps),
            assumesPrefixCache,
            ...(pr.price ? { price: { input: pr.price.input, output: pr.price.output, cacheRead: pr.price.cacheRead, basis: pr.price.basis, key: pr.price.key, asOf: PRICES_AS_OF } } : {}),
            ...(f.provider === 'copilot' && pr.requestPrice ? { requestPriceUsd: pr.requestPrice } : {}),
        };
        const recent = this.calls.filter(c => c.kind === 'recommend' && c.status === 'done' && !c.fromCache);
        const same = recent.filter(c => c.provider === f.provider && c.model === f.model);
        const basis = (same.length ? same : recent).slice(0, 3);
        if (!basis.length) { return out; }
        const tokens = Math.round(mean(basis.map(c => c.inputTokens)));
        // Only calls that have an output count; no made-up size for the others.
        const outputs = basis.flatMap(c => (c.outputTokens === undefined ? [] : [c.outputTokens]));
        const outputTokens = Math.round(mean(outputs));
        const stableShare = mean(basis.map(c => (c.promptChars ? c.stableChars / c.promptChars : 0)));
        const cached = assumesPrefixCache ? Math.round(tokens * stableShare) : 0;
        // With no known output size the dollars would be too low, so none are shown.
        const stepCost = f.provider === 'copilot' && pr.requestPrice ? pr.requestPrice
            : pr.price && outputs.length ? costUsd(pr.price, { inputTokens: tokens - cached, outputTokens, cacheReadTokens: cached }, pr.ttl) : undefined;
        out.next = { tokens, outputTokens, cachedShare: assumesPrefixCache ? stableShare : 0, ...(stepCost !== undefined ? { costUsd: stepCost } : {}) };
        const n = out.remainingSteps;
        out.remaining = { tokens: tokens * n, outputTokens: outputTokens * n, ...(stepCost !== undefined ? { costUsd: stepCost * n } : {}) };
        const priced = stepCost !== undefined && this.totals.unpricedCalls === 0;
        out.total = {
            tokens: this.totals.inputTokens + this.totals.outputTokens + (tokens + outputTokens) * n,
            ...(priced ? { costUsd: this.totals.costUsd + stepCost! * n } : {}),
        };
        return out;
    }

    /** For workspace persistence: totals and recent calls survive a window reload. */
    snapshot(): TokenSnapshot {
        return { v: 1, calls: this.calls.filter(c => c.status !== 'running'), totals: { ...this.totals }, seq: this.seq, sessionId: this.sessionId, startedAt: this.startedAt };
    }

    restore(s: unknown): void {
        const x = s as Partial<TokenSnapshot> | undefined;
        if (!x || x.v !== 1 || !Array.isArray(x.calls) || !x.totals || typeof x.totals !== 'object') { return; }
        this.calls = x.calls.filter(c => c && typeof c.id === 'string' && Array.isArray(c.sections)).slice(0, MAX_CALLS);
        this.totals = { ...zeroTotals(), ...x.totals };
        this.seq = typeof x.seq === 'number' ? x.seq : this.calls.length;
        this.sessionId = typeof x.sessionId === 'string' ? x.sessionId : '';
        this.startedAt = typeof x.startedAt === 'number' ? x.startedAt : Math.min(Date.now(), ...this.calls.map(c => c.startedAt));
    }
}
