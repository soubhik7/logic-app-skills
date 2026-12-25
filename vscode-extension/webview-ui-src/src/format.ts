/** Number formatting for the token tracker (pure — unit tested from the extension's node tests). */

/** 12.9K / 1.2M — auto-compact token counts. */
export function compact(n: number | undefined): string {
    const v = Math.max(0, Math.round(n ?? 0));
    if (v < 1000) { return String(v); }
    if (v < 1_000_000) { return `${parseFloat((v / 1000).toFixed(v < 10_000 ? 1 : 0))}K`; }
    return `${parseFloat((v / 1_000_000).toFixed(v < 10_000_000 ? 2 : 1))}M`;
}

/** Tokens of a few calls: what the engine reported, or an estimate from the characters sent (about 4 per token), marked "≈". */
export function spentTokens(u: { promptChars: number; inputTokens?: number; outputTokens?: number }): string {
    const reported = (u.inputTokens ?? 0) + (u.outputTokens ?? 0);
    return reported ? compact(reported) : `≈${compact(u.promptChars / 4)}`;
}

/**
 * Dollars, down to fractions of a cent: $12.34 · $0.0518 · $0.0001 · $0.000012.
 * Under $1 four decimals (a hundredth of a cent); under $0.0001 two significant digits,
 * so a single cheap call never shows as $0.
 */
export function usd(x: number | undefined): string {
    if (x === undefined || !Number.isFinite(x) || x < 0) { return '—'; }
    if (x === 0) { return '$0'; }
    if (x >= 1) { return `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
    if (x >= 0.0001) { return `$${x.toFixed(4)}`; }
    if (x < 0.000001) { return '<$0.000001'; }
    return `$${Number(x.toPrecision(2)).toFixed(-Math.floor(Math.log10(x)) + 1)}`;
}

/**
 * What was spent, without claiming more than is known: "—" when every call sent had no price (a
 * "$0" would say it was free), "≥ $x" when only some had, the plain amount when all did.
 */
export function usdSpent(costUsd: number, unpricedCalls: number): string {
    if (!unpricedCalls) { return usd(costUsd); }
    return costUsd > 0 ? `≥ ${usd(costUsd)}` : '—';
}

/**
 * What the local cache saved in dollars, or undefined when nothing priced was saved (hits on a
 * model with no price would otherwise read "$0 saved"); "≥ $x" when some hits had no price.
 */
export function usdSaved(savedUsd: number, unpricedHits = 0): string | undefined {
    if (!(savedUsd > 0)) { return undefined; }
    return unpricedHits ? `≥ ${usd(savedUsd)}` : usd(savedUsd);
}

/** A per-1M-token price: 4 → "4", 0.2 → "0.20", 0.025 → "0.025". */
export function rate(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(n < 0.1 ? 3 : 2);
}
