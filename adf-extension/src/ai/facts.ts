/**
 * The LLD fact sheet: the concrete values a build needs (queue and topic names, setting names,
 * schedules, retry counts, endpoints …) as the analysis read them, each with the LLD section and a
 * short quote it comes from.
 *
 * A fact counts as verified only when its quote is really in the documents and holds the value
 * (checked here, in code). Unverified facts are shown with a question mark and are never used to
 * build a step without the AI. Every analysis makes a new version; a diff tells what changed.
 * Pure logic (no vscode import).
 */
import type { LldFact } from '../shared/types';
import { asString } from './jsonExtract';

export const MAX_FACTS = 120;
const FACTS_PROMPT_CHARS = 3_500;

/** Lower case, one space between words, typographic quotes and dashes made plain. */
export function normalizeForMatch(s: string): string {
    return s.toLowerCase()
        .replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"').replace(/[–—−]/g, '-')
        .replace(/[*_`#>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** True when the documents hold the quote and the quote (or the documents) hold the value. */
export function verifyFact(value: string, quote: string | undefined, docsNorm: string): boolean {
    const v = normalizeForMatch(value);
    if (!v) { return false; }
    const q = quote ? normalizeForMatch(quote) : '';
    if (q.length >= 8 && docsNorm.includes(q)) {
        return q.includes(v) || (v.length >= 3 && docsNorm.includes(v));
    }
    // No usable quote: a distinctive value written verbatim in the documents still counts.
    return v.length >= 6 && /[a-z]/.test(v) && docsNorm.includes(v);
}

/**
 * A table row the analysis gave as one value: "CorrelationId, string, messageId of the message" for
 * "| CorrelationId | string | messageId of the message |". The value is what the row is about, its first cell; the
 * other cells are detail. Taken as it was, a reference to the fact would write the whole row as the variable's name.
 */
function fromRow(value: string, quote: string | undefined, docsNorm: string): { value: string; detail: string } | undefined {
    if (!quote?.includes('|') || !docsNorm.includes(normalizeForMatch(quote))) { return undefined; }
    const [first, ...rest] = quote.split('|').map(c => c.replace(/[`*]/g, '').trim()).filter(Boolean);
    const name = /^[`"']?([A-Za-z][\w.-]{3,79})[`"']?\s*[,;:=(|]/.exec(value)?.[1];
    return name && rest.length && first.toLowerCase() === name.toLowerCase() ? { value: first, detail: rest.join(' | ') } : undefined;
}

/**
 * Facts from the analysis answer. `scopes`: workflow names of the outline (any other scope becomes
 * "global"); `steps`: outline step ids per workflow (a fact's step must be one of them or TRIGGER).
 */
export function parseFacts(raw: unknown, docsText: string, scopes: string[], steps: Record<string, string[]> = {}): LldFact[] {
    const list = Array.isArray(raw) ? raw : [];
    const docsNorm = normalizeForMatch(docsText);
    const byScope = new Map(scopes.map(s => [s.toLowerCase(), s]));
    const out: LldFact[] = [];
    const seen = new Set<string>();
    for (const f of list.slice(0, MAX_FACTS * 2) as any[]) {
        if (!f || typeof f !== 'object') { continue; }
        const key = asString(f.key, 80).trim();
        let value = typeof f.value === 'string' ? f.value.trim().slice(0, 300) : typeof f.value === 'number' || typeof f.value === 'boolean' ? String(f.value) : '';
        if (!key || !value) { continue; }
        // A protected value never becomes a fact: it would be copied into definitions.
        if (/\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):/.test(value)) { continue; }
        const scope = byScope.get(asString(f.scope, 120).toLowerCase()) ?? 'global';
        const id = `${scope.toLowerCase()}|${key.toLowerCase()}`;
        if (seen.has(id)) { continue; }
        seen.add(id);
        const quote = asString(f.quote, 300).trim() || undefined;
        const stepRaw = asString(f.step, 40).trim();
        const stepOk = stepRaw && (stepRaw.toUpperCase() === 'TRIGGER' || (steps[scope] ?? []).includes(stepRaw));
        const param = asString(f.param, 80).trim();
        let verified = verifyFact(value, quote, docsNorm);
        const row = verified ? undefined : fromRow(value, quote, docsNorm);
        if (row) { value = row.value; verified = true; }
        out.push({
            id: `F${out.length + 1}`,
            key,
            value,
            scope,
            ...(stepOk ? { step: stepRaw.toUpperCase() === 'TRIGGER' ? 'TRIGGER' : stepRaw } : {}),
            ...(param && /^[A-Za-z_][\w.[\]-]{0,79}$/.test(param) ? { param } : {}),
            ...(asString(f.lldRef, 200).trim() ? { lldRef: asString(f.lldRef, 200).trim() } : {}),
            ...(quote ? { quote } : {}),
            ...(row ? { detail: row.detail } : {}),
            verified,
        });
        if (out.length >= MAX_FACTS) { break; }
    }
    return out;
}

export interface FactDiff { added: LldFact[]; changed: Array<{ before: LldFact; after: LldFact }>; removed: LldFact[] }

const factKey = (f: LldFact) => `${f.scope.toLowerCase()}|${f.key.toLowerCase()}`;

/** What changed between two fact sheets (by scope + key). */
export function diffFacts(before: LldFact[] = [], after: LldFact[] = []): FactDiff {
    const old = new Map(before.map(f => [factKey(f), f]));
    const now = new Map(after.map(f => [factKey(f), f]));
    const added: LldFact[] = [];
    const changed: FactDiff['changed'] = [];
    for (const [k, f] of now) {
        const o = old.get(k);
        if (!o) { added.push(f); } else if (normalizeForMatch(o.value) !== normalizeForMatch(f.value)) { changed.push({ before: o, after: f }); }
    }
    const removed = [...old.entries()].filter(([k]) => !now.has(k)).map(([, f]) => f);
    return { added, changed, removed };
}

/** Gives every fact the version it last changed in: unchanged facts keep theirs, new / changed ones get `version`. */
export function versionFacts(before: LldFact[] | undefined, after: LldFact[], version: number): LldFact[] {
    const old = new Map((before ?? []).map(f => [factKey(f), f]));
    return after.map(f => {
        const o = old.get(factKey(f));
        const same = o && normalizeForMatch(o.value) === normalizeForMatch(f.value);
        return { ...f, version: same ? o!.version ?? version : version };
    });
}

/** The facts of one workflow (its own and the global ones) for a prompt: verified first, unverified marked. */
/** `withIds`: each line starts with the fact's id ([F12]), for fact references (build.factReferences). */
export function factsText(facts: LldFact[] | undefined, workflow?: string, withIds = false): string {
    const list = (facts ?? []).filter(f => f.scope === 'global' || (workflow && f.scope.toLowerCase() === workflow.toLowerCase()));
    if (!list.length) { return ''; }
    const lines: string[] = [];
    let used = 0;
    for (const f of [...list].sort((a, b) => Number(b.verified) - Number(a.verified))) {
        const line = `- ${withIds ? `[${f.id}] ` : ''}${f.key} = ${f.value}${f.detail ? ` — the row says: ${f.detail}` : ''}${f.step ? ` [step ${f.step}${f.param ? `, parameter ${f.param}` : ''}]` : ''}${f.lldRef ? ` (${f.lldRef})` : ''}${f.verified ? '' : ' (UNVERIFIED: not found in the LLD as quoted — confirm before use)'}`;
        if (used + line.length > FACTS_PROMPT_CHARS) { lines.push(`- … ${list.length - lines.length} more facts`); break; }
        lines.push(line);
        used += line.length + 1;
    }
    return lines.join('\n');
}

/**
 * The facts as one workflow has to read them. A fact of the whole design can be pinned to no step but TRIGGER, and every
 * workflow then reads the pin as its own: the queue one workflow is triggered by landed on the HTTP trigger of the
 * workflow beside it, as a value that trigger lacks (FACT-MISSING), and out of sight of the step that sends to the queue.
 *
 * So such a pin counts only where the trigger `takes` the parameter (undefined: not known, it stays). Elsewhere a
 * parameter the catalog has (`known`) is a fact for every step of the workflow, and any other name (a recovery time,
 * the lock duration of a queue) is information beside the trigger, not a value of it.
 */
export function pinnedFacts(facts: LldFact[] | undefined, takes: (param: string) => boolean | undefined, known: (param: string) => boolean): LldFact[] | undefined {
    return facts?.map(f => {
        if (f.scope !== 'global' || f.step !== 'TRIGGER' || !f.param || takes(f.param) !== false) { return f; }
        const { step, param, ...rest } = f;
        return known(param) ? { ...rest, param } : { ...rest, step };
    });
}

/** Verified facts that give a value for a catalog parameter of one outline step. */
export function stepFacts(facts: LldFact[] | undefined, workflow: string, step: string): LldFact[] {
    return (facts ?? []).filter(f => f.verified && f.step === step && !!f.param && (f.scope === 'global' || f.scope.toLowerCase() === workflow.toLowerCase()));
}
