/**
 * Dollar estimates for the token tracker and its forecast.
 *
 * Built in: Anthropic's API list prices (USD per million tokens, Claude API reference as of
 * 2026-12). Cache reads are a fraction of the input price (0.025× Fable 5.1/5.2, 0.05× Opus and Sonnet
 * 5.5 / 5.6, 0.1× elsewhere); cache writes are 1.25× (5-minute TTL) or 2× (1-hour TTL).
 * Everything else — Gemini, watsonx, the models behind GitHub Copilot, contract prices — comes from
 * the `logicAppBuilder.tokens.prices` setting, which also overrides the built-ins.
 *
 * GitHub Copilot is billed by plan (AI credits or premium requests), not by API token prices: for a
 * Copilot model that matches a price, the figure is labelled an API list-price equivalent. So is Claude
 * Code's: a claude.ai plan is not billed per request. Claude Code and IBM Bob report a cost themselves;
 * it wins over this table (tokenTracker.ts).
 * Pure — no vscode import.
 */

/** USD per 1M tokens. */
export interface ModelPrice {
    input: number;
    output: number;
    /** Cache read; default 0.1 × input. */
    cacheRead?: number;
    /** Cache write; default 1.25 × input (5-minute TTL) or 2 × input (1-hour TTL). */
    cacheWrite?: number;
}

export type PriceBasis = 'api' | 'apiEquivalent' | 'custom';

export interface ResolvedPrice extends Required<Omit<ModelPrice, 'cacheWrite'>> {
    cacheWrite5m: number;
    cacheWrite1h: number;
    basis: PriceBasis;
    /** The table key that matched, e.g. "claude-opus-5-5". */
    key: string;
}

export const PRICES_AS_OF = '2026-12';

const p = (input: number, output: number, readFactor = 0.1): ModelPrice => ({ input, output, cacheRead: Math.round(input * readFactor * 1000) / 1000 });

/** Anthropic API list prices (Claude API reference, cached 2026-12-10). Longest matching key wins. */
export const BUILT_IN_PRICES: Record<string, ModelPrice> = {
    'claude-fable-5-2': p(8, 40, 0.025),
    'claude-mythos-5-2': p(8, 40, 0.025),
    'claude-fable-5-1': p(10, 50, 0.025),
    'claude-mythos-5-1': p(10, 50, 0.025),
    'claude-fable-5': p(10, 50),
    'claude-opus-5-6': p(4, 20, 0.05),
    'claude-opus-5-5': p(4, 20, 0.05),
    'claude-opus-5': p(5, 25),
    'claude-opus-4-8': p(5, 25),
    'claude-opus-4-7': p(5, 25),
    'claude-opus-4-6': p(5, 25),
    'claude-sonnet-5-6': p(2, 10, 0.05),
    'claude-sonnet-5-5': p(2, 10, 0.05),
    'claude-sonnet-5': p(2, 10),
    'claude-sonnet-4-6': p(3, 15),
    // Haiku 5.5: prompts up to 100K tokens (the builder's prompts stay far below that).
    'claude-haiku-5-5': p(0.1, 0.5),
    'claude-haiku-4-5': p(1, 5),
};

/** Claude Code's short names stand for the newest model of the family. */
const NEWEST: Record<string, string> = { fable: 'claude-fable-5-2', opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' };

/** "claude-sonnet-4.6" (Copilot) and "claude-sonnet-4-6" (API) are the same key. */
function norm(id: string): string {
    return id.toLowerCase().replace(/\./g, '-').replace(/^.*\//, '');
}

function valid(x: unknown): x is ModelPrice {
    const o = x as ModelPrice;
    const num = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
    return !!o && typeof o === 'object' && typeof o.input === 'number' && typeof o.output === 'number' && o.input >= 0 && o.output >= 0 && num(o.cacheRead) && num(o.cacheWrite);
}

/**
 * The price for one model: the user's table first (exact id, then the longest matching prefix),
 * then the built-in Anthropic prices. Undefined when nothing matches.
 */
export function resolvePrice(provider: string, model: string, custom: Record<string, unknown> = {}): ResolvedPrice | undefined {
    const asked = norm(model);
    const pick = (table: Record<string, unknown>, id: string): [string, ModelPrice] | undefined => {
        let best: [string, ModelPrice] | undefined;
        for (const [k, v] of Object.entries(table)) {
            const key = norm(k);
            if (!key || !valid(v)) { continue; }
            if ((id === key || id.startsWith(key)) && (!best || key.length > norm(best[0]).length)) { best = [k, v]; }
        }
        return best;
    };
    const mine = pick(custom, asked);
    const hit = mine ?? pick(BUILT_IN_PRICES, provider === 'claude-cli' ? NEWEST[asked] ?? asked : asked);
    if (!hit) { return undefined; }
    const [key, v] = hit;
    return {
        key,
        input: v.input,
        output: v.output,
        cacheRead: v.cacheRead ?? v.input * 0.1,
        cacheWrite5m: v.cacheWrite ?? v.input * 1.25,
        cacheWrite1h: v.cacheWrite ?? v.input * 2,
        basis: mine ? 'custom' : provider === 'claude' ? 'api' : 'apiEquivalent',
    };
}

export interface CostInput {
    /** Uncached prompt tokens. */
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
}

/** USD for one call. `ttl` decides the cache-write price. */
export function costUsd(price: ResolvedPrice, u: CostInput, ttl: '5m' | '1h' | 'off' = '1h'): number {
    const write = ttl === '5m' ? price.cacheWrite5m : price.cacheWrite1h;
    return ((u.inputTokens * price.input) + (u.outputTokens * price.output) + ((u.cacheReadTokens ?? 0) * price.cacheRead) + ((u.cacheWriteTokens ?? 0) * write)) / 1_000_000;
}
