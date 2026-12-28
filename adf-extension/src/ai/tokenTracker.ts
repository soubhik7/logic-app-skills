/**
 * Live tracker of AI token consumption — the token counterpart of the skills tracker.
 *
 * Every AI call (LLD analysis, each recommendation, judges, the learning agent, @adf chat) is
 * one entry: which engine and model, how large the prompt was and which prompt sections took the
 * tokens (governance rules, routed skills, catalog shapes, LLD, workflow JSON…), how much of it the
 * provider served from its prompt cache, and whether the local response cache answered it
 * without sending anything. Session totals sit on top.
 *
 * Numbers come from the provider's usage report (Claude, Gemini, watsonx), from Copilot's own
 * tokenizer (`countTokens`), or — when neither is available — an estimate of 3 characters per
 * token, flagged as such. Pure — no vscode import.
 */
import type { BuildUsageView, TokenCallKind, TokenCallView, TokenForecastView, TokenSectionView, TokenSessionView, TokenTotalsView, TokenUsageView } from '../shared/types';
import { type CallUsage, type PromptInput, isPrompt, promptText } from './prompt';
import { type ResolvedPrice, PRICES_AS_OF, costUsd } from './pricing';

/** What a model costs, as the controller resolves it from the settings. */
export interface PriceInfo {
    price?: ResolvedPrice;
    /** USD per request for GitHub Copilot (adfBuilder.tokens.copilotRequestPrice), when set. */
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
    [/^(CURRENT pipeline |CURRENT .*workflow\.json|WORKFLOW BEING BUILT)/, 'workflowJson', 'Pipeline JSON'],
    [/^ENGINEER FEEDBACK/, 'feedback', 'Engineer feedback'],
];

/** The judges' prompts have headings of their own (learning/judge.ts); used only when a prompt has no "=== TITLE ===". */
const PLAIN_HEADINGS = /^(RULES \(skill|RUBRIC:|NAMING STANDARD \(|NFR CATALOGUE:|VERDICT SCHEMA \(|REQUIREMENTS \(LLD|LLD \(personal data|DESIGN CONTEXT \(|DECISIONS OF THE ENGINEER \(|CHECKED BY THE TOOL IN CODE \(|BUILT-IN CHECK FINDINGS:|pipeline JSON:)/gm;
const PLAIN_SECTIONS: Array<[string, string, string]> = [
    ['RULES', 'governance', 'Governance rules'], ['RUBRIC', 'other', 'Judge rubric'], ['NAMING', 'other', 'Naming standard'], ['NFR', 'other', 'Quality catalogue'],
    ['VERDICT', 'output', 'Output contract'], ['REQUIREMENTS', 'outline', 'Outline'], ['LLD', 'documents', 'Documents (whole)'], ['DESIGN', 'lldSections', 'LLD sections for this step'],
    ['DECISIONS', 'questions', 'Questions and answers'], ['CHECKED', 'other', 'Checked in code'], ['BUILT-IN', 'other', 'Built-in check findings'], ['pipeline JSON', 'workflowJson', 'Pipeline JSON'],
];

function classify(title: string): { id: string; title: string } {
    const hit = SECTIONS.find(([re]) => re.test(title));
    return hit ? { id: hit[1], title: hit[2] } : { id: 'other', title: title.slice(0, 80) };
}

/**
 * Splits a prompt at its "=== TITLE ===" headers into sections (same-id sections of one part are
 * merged), or at the judges' own headings. Text before the first header is the core rules; a prompt without any is one
 * 'whole' section (it cannot be split, so it is not reported as "other").
 * `tokens` is filled in proportionally to `totalTokens`.
 */
export function promptSections(prompt: PromptInput, totalTokens?: number): TokenSectionView[] {
    const parts: Array<{ text: string; stable: boolean }> = isPrompt(prompt) ? [{ text: prompt.stable, stable: true }, { text: prompt.dynamic, stable: false }] : [{ text: prompt, stable: false }];
    const marked = /^=== (.+?) ===[ \t]*$/gm;
    const has = (rx: RegExp) => parts.some(part => new RegExp(rx.source, 'm').test(part.text));
    const plain = !has(marked) && has(PLAIN_HEADINGS);
    const header = plain ? PLAIN_HEADINGS : marked;
    const sectioned = plain || has(marked);
    const out: TokenSectionView[] = [];
    const add = (id: string, title: string, chars: number, stable: boolean) => {
        if (chars <= 0) { return; }
        const same = out.find(x => x.id === id && x.stable === stable && (id !== 'other' || x.title === title));
        if (same) { same.chars += chars; } else { out.push({ id, title, chars, tokens: 0, stable }); }
    };
    parts.forEach((part, pi) => {
        if (!sectioned) { add('whole', 'Whole prompt', part.text.trim() ? part.text.length : 0, part.stable); return; }
        const heads = [...part.text.matchAll(header)];
        const firstAt = heads.length ? heads[0].index! : part.text.length;
        const pre = part.text.slice(0, firstAt);
        if (pre.trim()) { add(pi === 0 && heads.length ? 'core' : 'other', pi === 0 && heads.length ? 'Core rules' : 'Prompt', pre.length, part.stable); }
        heads.forEach((h, i) => {
            const end = i + 1 < heads.length ? heads[i + 1].index! : part.text.length;
            const own = plain ? PLAIN_SECTIONS.find(([start]) => h[1].startsWith(start)) : undefined;
            const c = own ? { id: own[1], title: own[2] } : classify(h[1].trim());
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
    return { requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, savedTokens: 0, estimated: false, costUsd: 0, savedUsd: 0, unpricedCalls: 0, unpricedHits: 0 };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

type KindTotals = TokenUsageView['byKind'][number];

/** Per-activity totals recomputed from a call list (snapshots from before they were kept). */
function kindsOf(calls: TokenCallView[]): Map<TokenCallKind, KindTotals> {
    const kinds = new Map<TokenCallKind, KindTotals>();
    for (const c of calls) {
        if (c.status === 'running') { continue; }
        const sent = !c.fromCache && (c.status === 'done' || c.source !== 'estimate');
        if (!c.fromCache && !sent) { continue; }
        const k = kinds.get(c.kind) ?? { kind: c.kind, requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
        if (c.fromCache) { k.localHits++; } else {
            k.requests++;
            k.inputTokens += c.inputTokens;
            k.outputTokens += c.outputTokens ?? 0;
            k.costUsd += c.costUsd ?? 0;
        }
        kinds.set(c.kind, k);
    }
    return kinds;
}

/** Only one-step recommendations size the next step (not plan-first batches nor repair calls). */
const isStepCall = (c: TokenCallView) => c.kind === 'recommend' && c.status === 'done' && !c.fromCache && (c.purpose === undefined || c.purpose === 'recommend');

export interface TokenSnapshot {
    v: 1; calls: TokenCallView[]; totals: TokenTotalsView; seq: number; sessionId?: string; startedAt?: number;
    /** Kept apart from `calls`: the call list holds only the latest MAX_CALLS calls. */
    byKind?: KindTotals[];
    engines?: string[];
}

export interface CallResult {
    fromCache: boolean;
    usage?: CallUsage;
    /** Characters of the answer (output estimate when the engine reports no usage). */
    answerChars?: number;
}

/** One log line for what building a workflow took. */
export function buildUsageText(u: BuildUsageView): string {
    const n = (x: number) => x.toLocaleString('en-US');
    return `${n(u.requests)} AI request(s)${u.extra ? ` (${n(u.extra)} of the asks repeated or corrected an answer)` : ''}, ${n(u.localHits)} answered from the local cache, ${n(u.inputTokens)} input + ${n(u.outputTokens)} output tokens`;
}

export class TokenTracker {
    private calls: TokenCallView[] = [];
    private totals: TokenTotalsView = zeroTotals();
    /** Per activity and engines used, for the whole session (the call list is capped at MAX_CALLS). */
    private kinds = new Map<TokenCallKind, KindTotals>();
    private engines = new Set<string>();
    private seq = 0;
    /** The build session the numbers belong to. */
    public sessionId = '';
    public startedAt = Date.now();
    /** Called after every change (the controller re-renders the panel). */
    public onChange: () => void = () => undefined;
    /** Prices per engine + model (set by the controller from the settings; none in tests). */
    public pricer: (provider: string, model: string) => PriceInfo = () => ({ ttl: 'off' });

    /** Starts a call: the prompt size and its sections are known before anything is sent. */
    begin(kind: TokenCallKind, label: string, engine: { provider: string; modelId: string }, prompt: PromptInput, extra: { lldMode?: 'full' | 'relevant'; purpose?: string } = {}): TokenCallView {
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
            ...(extra.purpose ? { purpose: extra.purpose } : {}),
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
                : pr.price ? costUsd(pr.price, { inputTokens: call.inputTokens, outputTokens: call.outputTokens ?? 0 }, pr.ttl) : undefined;
            // No price: nothing is known about the dollars saved (not "$0 saved").
            if (avoided === undefined) { this.totals.unpricedHits = (this.totals.unpricedHits ?? 0) + 1; } else { this.totals.savedUsd += avoided; }
            call.costUsd = 0;
            this.kindTotals(call.kind).localHits++;
        } else {
            this.applyUsage(call, r.usage, r.answerChars);
            this.countSent(call, r.usage?.costUsd);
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
            this.countSent(call, usage.costUsd);
        }
        this.onChange();
    }

    private kindTotals(kind: TokenCallKind): KindTotals {
        let k = this.kinds.get(kind);
        if (!k) { k = { kind, requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }; this.kinds.set(kind, k); }
        return k;
    }

    /** A request that reached the engine: session, per-activity and engine totals. */
    private countSent(call: TokenCallView, reportedUsd?: number): void {
        this.totals.requests++;
        this.priceCall(call, reportedUsd);
        const k = this.kindTotals(call.kind);
        k.requests++;
        k.inputTokens += call.inputTokens;
        k.outputTokens += call.outputTokens ?? 0;
        k.costUsd += call.costUsd ?? 0;
        this.engines.add(`${call.provider}/${call.model}`);
    }

    /** The price of the model asked for: the engineer's own first, then that of the model that answered. */
    private priceInfo(provider: string, model: string, answeredBy?: string): PriceInfo {
        const asked = this.pricer(provider, model);
        if (!answeredBy || asked.price?.basis === 'custom') { return asked; }
        const real = this.pricer(provider, answeredBy);
        return real.price ? real : asked;
    }

    /**
     * Calls recorded without a price that have one now (a price added in the settings, a newer price list): their
     * cost goes into the totals. Called once the pricer is set, after the numbers of an earlier window were read.
     */
    priceOpenCalls(): void {
        for (const c of this.calls) {
            if (c.costUsd !== undefined || c.fromCache || !(c.status === 'done' || (c.status !== 'running' && c.source !== 'estimate')) || this.totals.unpricedCalls <= 0) { continue; }
            this.totals.unpricedCalls--;
            this.priceCall(c);
            this.kindTotals(c.kind).costUsd += c.costUsd ?? 0;
        }
    }

    private priceCall(call: TokenCallView, reportedUsd?: number): void {
        const pr = this.priceInfo(call.provider, call.model, call.answeredBy);
        if (call.provider === 'copilot' && pr.requestPrice) {
            call.costUsd = pr.requestPrice;
            call.priceBasis = 'request';
        } else if (reportedUsd !== undefined && pr.price?.basis !== 'custom') {
            call.costUsd = reportedUsd;
            call.priceBasis = 'reported';
        } else if (pr.price) {
            const read = call.cacheReadTokens ?? 0;
            const write = call.cacheWriteTokens ?? 0;
            call.costUsd = costUsd(pr.price, { inputTokens: Math.max(0, call.inputTokens - read - write), outputTokens: call.outputTokens ?? 0, cacheReadTokens: read, cacheWriteTokens: write }, pr.ttl);
            call.priceBasis = pr.price.basis;
        }
        if (call.costUsd === undefined) { this.totals.unpricedCalls++; } else { this.totals.costUsd += call.costUsd; }
    }

    private applyUsage(call: TokenCallView, u: CallUsage | undefined, answerChars: number | undefined): void {
        if (u?.model && u.model !== call.model) { call.answeredBy = u.model; }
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
        this.kinds.clear();
        this.engines.clear();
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
            engines: [...this.engines],
            calls: done.length,
        };
    }

    view(forecast?: ForecastInput): TokenUsageView {
        return {
            session: { id: this.sessionId, startedAt: this.startedAt },
            calls: this.calls.map(c => ({ ...c, sections: c.sections.map(s => ({ ...s })) })),
            runningId: this.calls.find(c => c.status === 'running')?.id,
            totals: { ...this.totals },
            byKind: [...this.kinds.values()].map(k => ({ ...k })).sort((a, b) => b.inputTokens - a.inputTokens),
            ...(forecast ? { forecast: this.forecast(forecast) } : {}),
        };
    }

    /**
     * Next step and rest of the build for the active engine, from the latest one-step recommend calls
     * (the same model's when there are any). With Claude prompt caching on, the stable prefix is
     * assumed to be served from the cache (a warm cache: steps less than the TTL apart). With no
     * request left there is no next step: remaining is zero and the total is the session's.
     */
    forecast(f: ForecastInput): TokenForecastView {
        const answeredBy = this.calls.find(c => c.provider === f.provider && c.model === f.model && c.answeredBy)?.answeredBy;
        const pr = this.priceInfo(f.provider, f.model, answeredBy);
        const assumesPrefixCache = (f.provider === 'claude' || f.provider === 'claude-cli') && pr.ttl !== 'off';
        const out: TokenForecastView = {
            provider: f.provider,
            model: f.model,
            ...(answeredBy ? { answeredBy } : {}),
            ...(f.contextWindow ? { contextWindow: f.contextWindow } : {}),
            remainingSteps: Math.max(0, f.remainingSteps),
            assumesPrefixCache,
            ...(pr.price ? { price: { input: pr.price.input, output: pr.price.output, cacheRead: pr.price.cacheRead, basis: pr.price.basis, key: pr.price.key, asOf: PRICES_AS_OF } } : {}),
            ...(f.provider === 'copilot' && pr.requestPrice ? { requestPriceUsd: pr.requestPrice } : {}),
        };
        const recent = this.calls.filter(isStepCall);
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
        // An engine that says what a call cost knows better than tokens × price.
        const reported = basis.flatMap(c => (c.provider === f.provider && c.priceBasis === 'reported' && c.costUsd !== undefined ? [c.costUsd] : []));
        const useReported = reported.length === basis.length && pr.price?.basis !== 'custom';
        if (useReported) { out.reportedCost = true; }
        const stepCost = f.provider === 'copilot' && pr.requestPrice ? pr.requestPrice
            : useReported ? mean(reported)
            : pr.price && outputs.length ? costUsd(pr.price, { inputTokens: tokens - cached, outputTokens, cacheReadTokens: cached }, pr.ttl) : undefined;
        const n = out.remainingSteps;
        if (n > 0) { out.next = { tokens, outputTokens, cachedShare: assumesPrefixCache ? stableShare : 0, ...(stepCost !== undefined ? { costUsd: stepCost } : {}) }; }
        out.remaining = { tokens: tokens * n, outputTokens: outputTokens * n, ...(stepCost !== undefined || n === 0 ? { costUsd: (stepCost ?? 0) * n } : {}) };
        // Nothing left: the total is what the session spent, priced when every sent call was.
        const priced = (stepCost !== undefined || n === 0) && this.totals.unpricedCalls === 0;
        out.total = {
            tokens: this.totals.inputTokens + this.totals.outputTokens + (tokens + outputTokens) * n,
            ...(priced ? { costUsd: this.totals.costUsd + (stepCost ?? 0) * n } : {}),
        };
        return out;
    }

    /** For workspace persistence: totals and recent calls survive a window reload. */
    snapshot(): TokenSnapshot {
        return { v: 1, calls: this.calls.filter(c => c.status !== 'running'), totals: { ...this.totals }, seq: this.seq, sessionId: this.sessionId, startedAt: this.startedAt, byKind: [...this.kinds.values()].map(k => ({ ...k })), engines: [...this.engines] };
    }

    restore(s: unknown): void {
        const x = s as Partial<TokenSnapshot> | undefined;
        if (!x || x.v !== 1 || !Array.isArray(x.calls) || !x.totals || typeof x.totals !== 'object') { return; }
        this.calls = x.calls.filter(c => c && typeof c.id === 'string' && Array.isArray(c.sections)).slice(0, MAX_CALLS);
        this.totals = { ...zeroTotals(), ...x.totals };
        this.seq = typeof x.seq === 'number' ? x.seq : this.calls.length;
        this.sessionId = typeof x.sessionId === 'string' ? x.sessionId : '';
        this.startedAt = typeof x.startedAt === 'number' ? x.startedAt : Math.min(Date.now(), ...this.calls.map(c => c.startedAt));
        this.kinds = Array.isArray(x.byKind)
            ? new Map(x.byKind.filter(k => k && typeof k.kind === 'string').map(k => [k.kind, { kind: k.kind, requests: finite(k.requests), localHits: finite(k.localHits), inputTokens: finite(k.inputTokens), outputTokens: finite(k.outputTokens), costUsd: finite(k.costUsd) }]))
            : kindsOf(this.calls);
        this.engines = new Set(Array.isArray(x.engines) ? x.engines.filter((e): e is string => typeof e === 'string')
            : this.calls.filter(c => !c.fromCache && c.status !== 'running').map(c => `${c.provider}/${c.model}`));
    }
}
