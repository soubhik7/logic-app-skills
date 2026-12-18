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
}

/**
 * The last privacy check on a finished prompt, right before it is sent to any engine (src/security/
 * protect.ts, mode guard): credentials, checksummed ids, e-mails, phones, IP / MAC addresses and the
 * configured sensitive terms that are still in it are replaced. Both halves share one numbering and
 * the stable half never depends on the dynamic one, so the cacheable prefix stays byte-identical.
 */
export function guardPrompt(p: PromptInput, privacy: PrivacyOptions = {}): { prompt: PromptInput; counts: Record<string, number>; total: number } {
    const vault = new PlaceholderVault();
    if (!isPrompt(p)) {
        const r = guardText(p, privacy, vault);
        return { prompt: r.text, counts: r.counts, total: r.total };
    }
    const s = guardText(p.stable, privacy, vault);
    const d = guardText(p.dynamic, privacy, vault);
    const counts: Record<string, number> = { ...s.counts };
    for (const [k, v] of Object.entries(d.counts)) { counts[k] = (counts[k] ?? 0) + v; }
    return { prompt: { stable: s.text, dynamic: d.text }, counts, total: s.total + d.total };
}
