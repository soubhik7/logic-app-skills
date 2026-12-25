/**
 * A prompt split at its stability boundary, so providers can cache the part that repeats.
 *
 *   stable  — identical byte for byte on every recommend call of one workflow build: core rules,
 *             governance + LLD-routed skill rules, catalog index, task and output contract, and
 *             (when it is sent whole) the LLD. Claude caches it with `cache_control`; Gemini and
 *             the OpenAI models behind Copilot reuse an identical prefix automatically.
 *   dynamic — what changes per step: outline status, workflow JSON, candidate shapes, LLD excerpts.
 *
 * Backends that take one string send `stable + dynamic`, so the text the model reads is the same
 * whichever provider runs it. No vscode import.
 */
import { guardText, type PrivacyOptions } from '../security/protect';
import { PlaceholderVault } from '../security/vault';
export interface Prompt {
    stable: string;
    dynamic: string;
}

export type PromptInput = string | Prompt;

export function isPrompt(p: PromptInput): p is Prompt {
    return typeof p === 'object' && p !== null && typeof (p as Prompt).stable === 'string';
}

/** The whole prompt as one string (stable prefix first). */
export function promptText(p: PromptInput): string {
    return isPrompt(p) ? p.stable + p.dynamic : p;
}

/** Appends text after the dynamic part — e.g. the "answer with JSON only" retry — keeping the cached prefix. */
export function appendToPrompt(p: PromptInput, extra: string): PromptInput {
    return isPrompt(p) ? { stable: p.stable, dynamic: p.dynamic + extra } : p + extra;
}

/** Token usage a backend reports for one call (zero / undefined when the provider does not say). */
export interface CallUsage {
    inputTokens?: number;
    outputTokens?: number;
    /** Prompt tokens served from the provider's prompt cache. */
    cacheReadTokens?: number;
    /** Prompt tokens written to the provider's prompt cache. */
    cacheWriteTokens?: number;
    /** 'provider' = the engine's billing report (default); 'tokenizer' = counted locally (Copilot countTokens). */
    source?: 'provider' | 'tokenizer';
    /** What the engine itself says the call cost, in USD (Claude Code, IBM Bob). */
    costUsd?: number;
    /** The model that answered, when the engine was asked for by a short name ("sonnet"). */
    model?: string;
}

/** Two usage reports of one call (an answer and its repair) as one. The cost is known only when both have one. */
export function addUsage(a: CallUsage | undefined, b: CallUsage): CallUsage {
    const sum = (k: 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens') => (a?.[k] ?? 0) + (b[k] ?? 0);
    const costUsd = b.costUsd === undefined || (a && a.costUsd === undefined) ? undefined : (a?.costUsd ?? 0) + b.costUsd;
    const model = b.model ?? a?.model;
    return {
        inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cacheReadTokens: sum('cacheReadTokens'), cacheWriteTokens: sum('cacheWriteTokens'),
        source: b.source === 'tokenizer' || a?.source === 'tokenizer' ? 'tokenizer' : 'provider',
        ...(costUsd !== undefined ? { costUsd } : {}),
        ...(model ? { model } : {}),
    };
}

/**
 * The last privacy check on a finished prompt, right before it is sent to any engine (src/security/
 * protect.ts, mode guard): credentials, checksummed ids, e-mails, phones, IP / MAC addresses and the
 * configured sensitive terms that are still in it are replaced. Both halves share one numbering and
 * the stable half never depends on the dynamic one, so the cacheable prefix stays byte-identical.
 */
export function guardPrompt(p: PromptInput, privacy: PrivacyOptions = {}, known: readonly KnownValue[] = []): { prompt: PromptInput; counts: Record<string, number>; total: number } {
    const vault = new PlaceholderVault();
    const one = (t: string) => {
        const r = guardText(t, privacy, vault);
        const w = tripwire(r.text, known);
        if (w.n) { r.counts.KNOWN = (r.counts.KNOWN ?? 0) + w.n; }
        return { text: w.text, counts: r.counts, total: r.total + w.n };
    };
    if (!isPrompt(p)) {
        const r = one(p);
        return { prompt: r.text, counts: r.counts, total: r.total };
    }
    const s = one(p.stable);
    const d = one(p.dynamic);
    const counts: Record<string, number> = { ...s.counts };
    for (const [k, v] of Object.entries(d.counts)) { counts[k] = (counts[k] ?? 0) + v; }
    return { prompt: { stable: s.text, dynamic: d.text }, counts, total: s.total + d.total };
}

/** A value the session already protected, and its placeholder (PlaceholderVault.knownValues). */
export interface KnownValue { value: string; placeholder: string }

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Tripwire: a value the session already protected somewhere (a name found in a table, an e-mail in the
 * LLD) that turns up unprotected anywhere in a prompt — typed feedback, a pasted answer, a restored name
 * — gets the same placeholder. Exact values only, so governed skill text is never touched.
 */
export function tripwire(text: string, known: readonly KnownValue[]): { text: string; n: number } {
    let n = 0;
    for (const k of known) {
        const body = k.value.split(/\s+/).map(escapeRx).join('\\s+');
        const rx = new RegExp(`(?<![\\p{L}\\p{N}_@.-])${body}(?![\\p{L}\\p{N}_@-])`, 'giu');
        text = text.replace(rx, () => { n++; return k.placeholder; });
    }
    return { text, n };
}
