/**
 * Placeholders for protected values and the in-memory map behind them.
 *
 *   [PII:EMAIL-01]            personal data (LBO-12)
 *   [SECRET:PASSWORD-01]      credentials
 *   [CONFIDENTIAL:HOST-01]    client-confidential values (hosts, IPs, tenant ids, client names)
 *   [CONFIDENTIAL:TERM-01]    a configured sensitive term — numbered by its position in the setting
 *   [HIDDEN:PASSWORD-01]      a value of the current workflow.json that stays on this machine
 *
 * The same value always gets the same placeholder within one vault. A vault lives in memory only:
 * it is never persisted, logged or sent anywhere, and is the only way back to an original value.
 */
import { CATEGORY_NAMESPACE } from './rules';

export const PLACEHOLDER_RX = /\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):[A-Z][A-Z0-9-]*?-\d{2,}\]/g;
export const PLACEHOLDER_ONLY = /^\s*\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):[A-Z][A-Z0-9-]*?-\d{2,}\]\s*$/;
/** Any protected-value placeholder (for warnings on model output). */
export const ANY_PLACEHOLDER = /\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):[A-Z][A-Z0-9-]*?-\d{2,}\]/;

export function isPlaceholder(v: string): boolean { return PLACEHOLDER_ONLY.test(v); }

interface Entry { value: string; raw: unknown; origins: Set<string> }

/** Categories whose values are the same whatever their case (names, mailboxes, logins). */
const CASELESS = new Set(['PERSON', 'CLIENT', 'EMAIL', 'USERNAME']);
/** Categories the egress guard looks for by value (see knownValues). */
const TRIPWIRE = new Set(['PERSON', 'CLIENT', 'EMAIL', 'USERNAME', 'PHONE', 'NATIONAL-ID', 'BANK', 'CARD', 'ADDRESS', 'ID', 'DOB']);

export class PlaceholderVault {
    private readonly byKey = new Map<string, string>();
    private readonly byPlaceholder = new Map<string, Entry>();
    private readonly counters = new Map<string, number>();

    /** `hidden`: every placeholder uses the HIDDEN namespace (values of the engineer's own workflow). */
    constructor(private readonly hidden = false) {}

    get size(): number { return this.byPlaceholder.size; }

    /** Starts numbering after the placeholders already in `text`, so new ones never collide with them. */
    seed(text: string): void {
        for (const m of text.matchAll(/\[(PII|SECRET|CONFIDENTIAL|HIDDEN):([A-Z][A-Z0-9-]*?)-(\d{2,})\]/g)) {
            const key = `${m[1]}:${m[2]}`;
            this.counters.set(key, Math.max(this.counters.get(key) ?? 0, Number(m[3])));
        }
    }

    private ns(cat: string): string {
        if (cat === 'TERM') { return 'CONFIDENTIAL'; }
        return this.hidden ? 'HIDDEN' : CATEGORY_NAMESPACE[cat] ?? 'PII';
    }

    /** The placeholder for `value` of category `cat` (allocating one on first use). */
    take(cat: string, value: string, origin?: string, raw: unknown = value): string {
        const ns = this.ns(cat);
        // "amit kumar" on a label line and "Amit Kumar" in a sentence are one person: one placeholder.
        const k = `${ns}|${cat}|${CASELESS.has(cat) ? value.toLowerCase() : value}`;
        let ph = this.byKey.get(k);
        if (!ph) {
            const ck = `${ns}:${cat}`;
            const n = (this.counters.get(ck) ?? 0) + 1;
            this.counters.set(ck, n);
            ph = `[${ns}:${cat}-${String(n).padStart(2, '0')}]`;
            this.byKey.set(k, ph);
            this.byPlaceholder.set(ph, { value, raw, origins: new Set() });
        }
        if (origin !== undefined) { this.byPlaceholder.get(ph)!.origins.add(origin); }
        return ph;
    }

    /** A placeholder with a fixed number (configured terms keep their setting position). */
    fixed(cat: string, n: number, value: string): string {
        const ph = `[${this.ns(cat)}:${cat}-${String(n).padStart(2, '0')}]`;
        if (!this.byPlaceholder.has(ph)) { this.byPlaceholder.set(ph, { value, raw: value, origins: new Set() }); }
        return ph;
    }

    /** The original value of a placeholder (re-identification by a person; never sent anywhere). */
    valueOf(placeholder: string): string | undefined {
        const v = this.byPlaceholder.get(placeholder)?.value;
        return typeof v === 'string' ? v : undefined;
    }

    /**
     * Values already protected in this vault that are distinctive enough to look for anywhere (the egress
     * guard's tripwire): personal data and client names of several words, or with a digit or "@". A single
     * word ("Grant") is left out — it could be an ordinary word in skill text.
     */
    knownValues(): Array<{ value: string; placeholder: string }> {
        const out: Array<{ value: string; placeholder: string }> = [];
        for (const [placeholder, e] of this.byPlaceholder) {
            const cat = /^\[(?:PII|CONFIDENTIAL|HIDDEN):([A-Z][A-Z0-9-]*?)-\d{2,}\]$/.exec(placeholder)?.[1] ?? '';
            if (!TRIPWIRE.has(cat) || typeof e.value !== 'string') { continue; }
            const v = e.value.trim();
            if (v.length >= 5 && v.length <= 120 && (/\s/.test(v) || /[\d@]/.test(v))) { out.push({ value: v, placeholder }); }
        }
        return out.sort((a, b) => b.value.length - a.value.length);
    }

    /**
     * Resolver for restore(): only HIDDEN values that came from `origin` (the same action) are
     * given back, so a model cannot move a hidden value into another action.
     */
    resolver(origin?: string): Resolver {
        return (ph: string) => {
            const e = this.byPlaceholder.get(ph);
            if (!e || !ph.startsWith('[HIDDEN:')) { return undefined; }
            return origin !== undefined && e.origins.has(origin) ? e : undefined;
        };
    }
}

export type Resolver = (placeholder: string) => { value: string; raw: unknown } | undefined;

/** Resolver for configured sensitive terms: [CONFIDENTIAL:TERM-NN] → the term at position NN. */
export function termResolver(terms: readonly string[]): Resolver {
    const list = normalizeTerms(terms);
    return (ph: string) => {
        const m = /^\[CONFIDENTIAL:TERM-(\d{2,})\]$/.exec(ph);
        const t = m ? list[Number(m[1]) - 1] : undefined;
        return t ? { value: t, raw: t } : undefined;
    };
}

export function combine(...rs: Resolver[]): Resolver {
    return ph => { for (const r of rs) { const v = r(ph); if (v) { return v; } } return undefined; };
}

/** Configured terms, trimmed and de-duplicated in setting order (their numbering is their position). */
export function normalizeTerms(terms: readonly unknown[] | undefined): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const t of terms ?? []) {
        if (typeof t !== 'string') { continue; }
        const v = t.trim();
        if (v.length < 2 || v.length > 120 || seen.has(v.toLowerCase())) { continue; }
        seen.add(v.toLowerCase());
        out.push(v);
    }
    return out;
}

/** Puts back the values the resolver knows; every other placeholder stays as it is. */
export function restoreText(text: string, r: Resolver): string {
    return text.replace(PLACEHOLDER_RX, ph => r(ph)?.value ?? ph);
}

/** Deep restore of a JSON value; a string that is exactly one placeholder gets the original typed value back. */
export function restoreDeep<T>(v: T, r: Resolver, depth = 0): T {
    if (depth > 60) { return v; }
    if (typeof v === 'string') {
        if (PLACEHOLDER_ONLY.test(v)) { const e = r(v.trim()); if (e) { return e.raw as T; } }
        return (v.includes('[') ? restoreText(v, r) : v) as unknown as T;
    }
    if (Array.isArray(v)) { return v.map(x => restoreDeep(x, r, depth + 1)) as unknown as T; }
    if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) { out[restoreText(k, r)] = restoreDeep(x, r, depth + 1); }
        return out as T;
    }
    return v;
}

/**
 * Restores placeholders in a streamed answer: a placeholder cut between two chunks is held back
 * until it is complete.
 */
export class StreamRestorer {
    private buf = '';
    constructor(private readonly r: Resolver) {}

    push(chunk: string): string {
        this.buf += chunk;
        const cut = this.buf.lastIndexOf('[');
        let emit: string;
        if (cut >= 0 && !this.buf.slice(cut).includes(']') && this.buf.length - cut < 64) {
            emit = this.buf.slice(0, cut);
            this.buf = this.buf.slice(cut);
        } else {
            emit = this.buf;
            this.buf = '';
        }
        return restoreText(emit, this.r);
    }

    flush(): string {
        const rest = restoreText(this.buf, this.r);
        this.buf = '';
        return rest;
    }
}
