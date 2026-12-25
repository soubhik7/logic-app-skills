/**
 * Hybrid lexical retrieval: deterministic and local, with no embeddings and no model call.
 *
 * The exact-token scorers (BM25 over LLD sections in lldContext, the weighted catalog search in
 * skillsLibrary) miss a section or entry that says the same thing in other words. This module is
 * the soft layer they add on top. It applies only to a query word that is NOT in the section or
 * entry as written, and always at a reduced weight:
 * - stem: the same Porter stem ("orders" / "ordering" / "ordered");
 * - part: a part of a mixed-case identifier ("SalesOrderQueue" → sales, order, queue);
 * - join: two adjacent query words written as one ("service bus" → servicebus, "for each" → foreach);
 * - synonym: a word from the same integration-vocabulary group ("mail" / "email" / "smtp");
 * - spelling: close spelling by character trigrams ("acknowledgement" / "acknowledgment").
 * An exact match always counts in full; the soft layer only adds to it.
 * Pure: no vscode import.
 */

const TOKEN_SPLIT = /[^a-z0-9]+/;
const STOP_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'from', 'by', 'is', 'are', 'be', 'it', 'this', 'that', 'as', 'at', 'into', 'when', 'then', 'each', 'every', 'use', 'using']);

/** Lower-case word tokens without stop words (the exact-match vocabulary of every scorer). */
export function tokenize(text: string): string[] {
    return text.toLowerCase().split(TOKEN_SPLIT).filter(t => t.length > 1 && !STOP_WORDS.has(t));
}

export type SoftRelation = 'stem' | 'part' | 'join' | 'synonym' | 'spelling';

/** Weight of a soft match relative to an exact match of the same word (1). */
export const SOFT_WEIGHT: Readonly<Record<SoftRelation, number>> = { stem: 0.6, part: 0.6, join: 0.6, synonym: 0.35, spelling: 0.3 };

// ── Porter stemmer (M. F. Porter, 1980; the reference algorithm, steps 1a–5b) ──

const STEP2: Record<string, string> = {
    ational: 'ate', tional: 'tion', enci: 'ence', anci: 'ance', izer: 'ize', bli: 'ble', alli: 'al', entli: 'ent', eli: 'e', ousli: 'ous',
    ization: 'ize', ation: 'ate', ator: 'ate', alism: 'al', iveness: 'ive', fulness: 'ful', ousness: 'ous', aliti: 'al', iviti: 'ive', biliti: 'ble', logi: 'log',
};
const STEP3: Record<string, string> = { icate: 'ic', ative: '', alize: 'al', iciti: 'ic', ical: 'ic', ful: '', ness: '' };
const CONS = '[^aeiou]';
const VOWEL = '[aeiouy]';
const CONS_SEQ = `${CONS}[^aeiouy]*`;
const VOWEL_SEQ = `${VOWEL}[aeiou]*`;
/** measure > 0: [C]VC… */
const M_GT0 = new RegExp(`^(${CONS_SEQ})?${VOWEL_SEQ}${CONS_SEQ}`);
/** measure = 1: [C]VC[V] */
const M_EQ1 = new RegExp(`^(${CONS_SEQ})?${VOWEL_SEQ}${CONS_SEQ}(${VOWEL_SEQ})?$`);
/** measure > 1: [C]VCVC… */
const M_GT1 = new RegExp(`^(${CONS_SEQ})?${VOWEL_SEQ}${CONS_SEQ}${VOWEL_SEQ}${CONS_SEQ}`);
const HAS_VOWEL = new RegExp(`^(${CONS_SEQ})?${VOWEL}`);
const CVC_END = new RegExp(`^${CONS_SEQ}${VOWEL}[^aeiouwxy]$`);
const STEP1A_SSES_IES = /^(.+?)(ss|i)es$/;
const STEP1A_S = /^(.+?)([^s])s$/;
const STEP1B_EED = /^(.+?)eed$/;
const STEP1B_ED_ING = /^(.+?)(ed|ing)$/;
const STEP1C_Y = /^(.+?)y$/;
const STEP2_RE = /^(.+?)(ational|tional|enci|anci|izer|bli|alli|entli|eli|ousli|ization|ation|ator|alism|iveness|fulness|ousness|aliti|iviti|biliti|logi)$/;
const STEP3_RE = /^(.+?)(icate|ative|alize|iciti|ical|ful|ness)$/;
const STEP4_RE = /^(.+?)(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/;
const STEP4_ION = /^(.+?)(s|t)(ion)$/;
const STEP5_E = /^(.+?)e$/;

/** The Porter stem of one lower-case word. */
export function porterStem(word: string): string {
    if (word.length < 3) { return word; }
    const firstY = word[0] === 'y';
    let w = firstY ? `Y${word.slice(1)}` : word;

    const a1 = STEP1A_SSES_IES.exec(w);
    if (a1) { w = a1[1] + a1[2]; } else {
        const a2 = STEP1A_S.exec(w);
        if (a2) { w = a2[1] + a2[2]; }
    }

    const b1 = STEP1B_EED.exec(w);
    if (b1) {
        if (M_GT0.test(b1[1])) { w = w.slice(0, -1); }
    } else {
        const b2 = STEP1B_ED_ING.exec(w);
        if (b2 && HAS_VOWEL.test(b2[1])) {
            w = b2[1];
            if (/(at|bl|iz)$/.test(w)) { w += 'e'; }
            else if (/([^aeiouylsz])\1$/.test(w)) { w = w.slice(0, -1); }
            else if (CVC_END.test(w)) { w += 'e'; }
        }
    }

    const c = STEP1C_Y.exec(w);
    if (c && HAS_VOWEL.test(c[1])) { w = `${c[1]}i`; }

    const s2 = STEP2_RE.exec(w);
    if (s2 && M_GT0.test(s2[1])) { w = s2[1] + STEP2[s2[2]]; }

    const s3 = STEP3_RE.exec(w);
    if (s3 && M_GT0.test(s3[1])) { w = s3[1] + STEP3[s3[2]]; }

    const s4 = STEP4_RE.exec(w);
    if (s4) {
        if (M_GT1.test(s4[1])) { w = s4[1]; }
    } else {
        const ion = STEP4_ION.exec(w);
        if (ion && M_GT1.test(ion[1] + ion[2])) { w = ion[1] + ion[2]; }
    }

    const e = STEP5_E.exec(w);
    if (e && (M_GT1.test(e[1]) || (M_EQ1.test(e[1]) && !CVC_END.test(e[1])))) { w = e[1]; }
    if (/ll$/.test(w) && M_GT1.test(w)) { w = w.slice(0, -1); }

    return firstY ? `y${w.slice(1)}` : w;
}

const STEM_CACHE = new Map<string, string>();

/** Stem of a token; words with digits ("office365", "v2") are kept as written. */
export function stem(token: string): string {
    let s = STEM_CACHE.get(token);
    if (s === undefined) {
        s = /\d/.test(token) ? token : porterStem(token);
        if (STEM_CACHE.size >= 50_000) { STEM_CACHE.clear(); }
        STEM_CACHE.set(token, s);
    }
    return s;
}

// ── Integration vocabulary ──

/**
 * Words an LLD and the catalog use for the same thing. Kept narrow on purpose: a synonym only
 * adds a third of an exact match, and only where the exact word is missing.
 */
const SYNONYM_GROUPS: readonly string[][] = [
    ['email', 'mail', 'smtp', 'outlook', 'office365'],
    ['message', 'msg'],
    ['http', 'https', 'rest', 'restful'],
    ['endpoint', 'url', 'uri'],
    ['sftp', 'ftp', 'ftps'],
    ['transform', 'transformation', 'map', 'mapping', 'convert', 'conversion', 'xslt', 'liquid'],
    ['validate', 'validation', 'verify', 'verification'],
    ['error', 'failure', 'fail', 'exception', 'fault'],
    ['retry', 'reattempt'],
    ['schedule', 'recurrence', 'timer', 'cron', 'periodic', 'daily', 'hourly', 'nightly', 'weekly'],
    ['loop', 'foreach', 'iterate', 'iteration'],
    ['condition', 'conditional', 'branch', 'decision'],
    ['parse', 'deserialize', 'deserialise'],
    ['lookup', 'query', 'retrieve', 'fetch'],
    ['insert', 'upsert'],
    ['delete', 'remove', 'purge'],
    ['update', 'modify', 'patch'],
    ['sql', 'database', 'db'],
    ['cosmos', 'cosmosdb', 'documentdb'],
    ['keyvault', 'vault'],
    ['notification', 'notify', 'alert'],
    ['log', 'trace', 'telemetry'],
    ['acknowledge', 'ack'],
    ['deadletter', 'dlq', 'poison'],
    ['csv', 'flatfile', 'delimited'],
    ['receive', 'consume', 'listen', 'subscribe', 'poll'],
    ['send', 'publish', 'emit'],
    ['call', 'invoke'],
    ['response', 'reply'],
    ['batch', 'bulk'],
    ['split', 'debatch'],
    ['aggregate', 'merge', 'combine'],
    ['encrypt', 'encryption', 'cipher'],
    ['decrypt', 'decryption', 'decipher'],
    ['terminate', 'abort'],
    ['wait', 'delay', 'pause', 'sleep'],
    ['variable', 'var'],
    ['apim', 'apimanagement'],
    ['msi', 'managedidentity'],
    ['servicebus', 'asb'],
];

let synonymIndex: Map<string, string[]> | undefined;

/** Stems in the same vocabulary group as `s` (never `s` itself). */
export function synonymStems(s: string): string[] {
    if (!synonymIndex) {
        const idx = new Map<string, Set<string>>();
        for (const group of SYNONYM_GROUPS) {
            const stems = [...new Set(group.map(stem))];
            for (const a of stems) {
                const set = idx.get(a) ?? new Set<string>();
                for (const b of stems) { if (b !== a) { set.add(b); } }
                idx.set(a, set);
            }
        }
        synonymIndex = new Map([...idx].map(([k, v]) => [k, [...v].sort()]));
    }
    return synonymIndex.get(s) ?? [];
}

// ── Identifier parts, adjacent-word joins and trigrams ──

const WORDS = /[A-Za-z][A-Za-z0-9]*/g;
const MIXED_CASE = /[a-z][A-Z]|[A-Z]{2}[a-z]|[a-zA-Z]\d|\d[a-zA-Z]/;

/** Parts of one identifier: "SalesOrderQueue" → sales, order, queue; "completeQueueMessageV2" → …, message, v2. */
export function splitIdentifier(word: string): string[] {
    return word
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .toLowerCase()
        .split(' ')
        .filter(p => p.length > 1 && !STOP_WORDS.has(p));
}

/** Parts of every mixed-case identifier in the text (words already in one case give none). */
export function identifierParts(text: string): string[] {
    const out: string[] = [];
    for (const m of text.matchAll(WORDS)) {
        if (!MIXED_CASE.test(m[0])) { continue; }
        const parts = splitIdentifier(m[0]);
        if (parts.length > 1) { out.push(...parts); }
    }
    return out;
}

/** A soft-only query term, with the query tokens it stands for (it does not count where they all match). */
export interface QueryExtra { term: string; relation: 'part' | 'join'; from: string[] }

/** Identifier parts of the query's mixed-case words, and adjacent words written as one. */
export function queryExtras(raw: string, tokens: ReadonlySet<string>): QueryExtra[] {
    const out = new Map<string, QueryExtra>();
    const add = (term: string, relation: QueryExtra['relation'], from: string[]) => {
        if (tokens.has(term) || out.has(term)) { return; }
        out.set(term, { term, relation, from });
    };
    for (const m of raw.matchAll(WORDS)) {
        if (!MIXED_CASE.test(m[0])) { continue; }
        const parts = splitIdentifier(m[0]);
        if (parts.length > 1) { for (const p of parts) { add(p, 'part', [m[0].toLowerCase()]); } }
    }
    const words = raw.toLowerCase().split(TOKEN_SPLIT).filter(w => w.length > 1);
    for (let i = 0; i + 1 < words.length; i++) {
        const joined = words[i] + words[i + 1];
        if (joined.length >= 6) { add(joined, 'join', [words[i], words[i + 1]].filter(w => tokens.has(w))); }
    }
    return [...out.values()];
}

/** Whether a document's own tokens already cover the extra (all the words it stands for are there). */
export function extraCovered(x: QueryExtra, has: (token: string) => boolean): boolean {
    return x.from.length > 0 && x.from.every(has);
}

const MIN_SPELLING = 6;
const SPELLING_DICE = 0.72;
const MAX_EXPANSIONS = 12;

function trigrams(word: string): Set<string> {
    const p = ` ${word} `;
    const out = new Set<string>();
    for (let i = 0; i + 3 <= p.length; i++) { out.add(p.slice(i, i + 3)); }
    return out;
}

/** Dice coefficient of the padded character trigrams of two words (1 = same trigrams). */
export function trigramSimilarity(a: string, b: string): number {
    const ta = trigrams(a);
    const tb = trigrams(b);
    let shared = 0;
    for (const t of ta) { if (tb.has(t)) { shared++; } }
    return (2 * shared) / (ta.size + tb.size);
}

/** A corpus word that counts softly for a query word. */
export interface Expansion { word: string; relation: SoftRelation; weight: number }

const RELATION_ORDER: Record<SoftRelation, number> = { stem: 0, part: 1, join: 2, synonym: 3, spelling: 4 };

/**
 * The words of one corpus (LLD sections, catalog entries), indexed for soft matching: by stem,
 * and by character trigram for words of six letters or more without digits.
 */
export class Vocabulary {
    private readonly words: Set<string>;
    private readonly byStem = new Map<string, string[]>();
    private readonly byTrigram = new Map<string, string[]>();
    private readonly trigramCount = new Map<string, number>();
    private readonly cache = new Map<string, Expansion[]>();

    constructor(words: Iterable<string>) {
        this.words = new Set(words);
        for (const w of this.words) {
            const s = stem(w);
            const list = this.byStem.get(s);
            if (list) { list.push(w); } else { this.byStem.set(s, [w]); }
            if (w.length >= MIN_SPELLING && !/\d/.test(w)) {
                const tri = trigrams(w);
                this.trigramCount.set(w, tri.size);
                for (const t of tri) {
                    const posting = this.byTrigram.get(t);
                    if (posting) { posting.push(w); } else { this.byTrigram.set(t, [w]); }
                }
            }
        }
    }

    public has(word: string): boolean { return this.words.has(word); }

    /**
     * Words of this corpus that count softly for `term`, strongest relation per word, at most 12
     * (strongest first, then alphabetical). Never `term` itself: that is an exact match.
     */
    public expand(term: string): Expansion[] {
        const hit = this.cache.get(term);
        if (hit) { return hit; }
        const out = new Map<string, Expansion>();
        const put = (word: string, relation: SoftRelation) => {
            if (word === term) { return; }
            const cur = out.get(word);
            if (!cur || RELATION_ORDER[relation] < RELATION_ORDER[cur.relation]) { out.set(word, { word, relation, weight: SOFT_WEIGHT[relation] }); }
        };
        const s = stem(term);
        for (const w of this.byStem.get(s) ?? []) { put(w, 'stem'); }
        for (const other of synonymStems(s)) { for (const w of this.byStem.get(other) ?? []) { put(w, 'synonym'); } }
        if (term.length >= MIN_SPELLING && !/\d/.test(term)) {
            const tri = trigrams(term);
            const shared = new Map<string, number>();
            for (const t of tri) { for (const w of this.byTrigram.get(t) ?? []) { shared.set(w, (shared.get(w) ?? 0) + 1); } }
            for (const [w, n] of shared) {
                if (Math.abs(w.length - term.length) > 3) { continue; }
                if ((2 * n) / (tri.size + (this.trigramCount.get(w) ?? tri.size)) >= SPELLING_DICE) { put(w, 'spelling'); }
            }
        }
        const list = [...out.values()]
            .sort((a, b) => b.weight - a.weight || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
            .slice(0, MAX_EXPANSIONS);
        if (this.cache.size >= 5_000) { this.cache.clear(); }
        this.cache.set(term, list);
        return list;
    }
}
