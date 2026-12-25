/**
 * Records what the user does with each recommendation as observation events (the learning loop's
 * input). Everything is sanitised here (LRN-03) before it is stored or shared: only shapes,
 * catalog ids, rule ids, outcomes and redacted notes — never document text.
 */
import { randomBytes } from 'crypto';
import { sanitizeText, sanitizeValue, withoutDesignValues } from './sanitize';
import type { PrivacyOptions } from '../security/protect';
import type { BuildEvent, DecisionEvent, ObservationBatch, ObservationEvent, Outcome } from './types';
import type { Recommendation } from '../shared/types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export interface Edit { path: string; change: 'added' | 'changed' | 'removed'; value?: unknown }

/**
 * Structural diff recommended → accepted. Small objects (≤ 6 keys) below depth 2 that changed in
 * several places are reported as one edit of the whole object ("inputs.retryPolicy" = {...}).
 */
export function diffShapes(a: unknown, b: unknown, prefix = '', depth = 0, out: Edit[] = []): Edit[] {
    if (out.length >= 30 || depth > 8) { return out; }
    if (isObj(a) && isObj(b)) {
        const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
        const differing = keys.filter(k => stable(a[k]) !== stable(b[k]));
        if (!differing.length) { return out; }
        if (depth >= 2 && differing.length > 1 && keys.length <= 6) {
            out.push({ path: prefix, change: 'changed', value: b });
            return out;
        }
        for (const k of differing) {
            const p = prefix ? `${prefix}.${k}` : k;
            if (!(k in a)) { out.push({ path: p, change: 'added', value: b[k] }); }
            else if (!(k in b)) { out.push({ path: p, change: 'removed' }); }
            else { diffShapes(a[k], b[k], p, depth + 1, out); }
        }
        return out;
    }
    if (stable(a) !== stable(b)) { out.push({ path: prefix, change: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed', value: b }); }
    return out;
}

function operationIdOf(def: unknown): string | undefined {
    const spc = isObj(def) && isObj(def.inputs) && isObj((def.inputs as Obj).serviceProviderConfiguration) ? (def.inputs as Obj).serviceProviderConfiguration as Obj : undefined;
    return typeof spc?.operationId === 'string' ? spc.operationId : undefined;
}

export class ObservationRecorder {
    private events: ObservationEvent[] = [];
    constructor(private readonly allowList: () => PrivacyOptions | string[] = () => []) {}

    get count(): number { return this.events.length; }
    get pending(): ObservationEvent[] { return [...this.events]; }

    private push(e: ObservationEvent): void {
        this.events.push(e);
        if (this.events.length > 400) { this.events.shift(); }
    }

    /** A decision on a recommendation. `accepted` is the definition that went into the workflow. */
    decision(outcome: Exclude<Outcome, 'edited'> | 'edited', rec: Recommendation, opts: { primary?: Recommendation; accepted?: unknown; note?: string } = {}): void {
        const allow = this.allowList();
        let out: Outcome = outcome;
        let edits: Edit[] | undefined;
        if ((outcome === 'accepted' || outcome === 'alternative') && opts.accepted !== undefined) {
            const d = diffShapes(rec.definition, opts.accepted).filter(e => !/^runAfter\b/.test(e.path));
            if (d.length) { out = 'edited'; edits = d; }
        }
        const finalDef = opts.accepted ?? rec.definition;
        const e: DecisionEvent = {
            kind: 'decision',
            at: Date.now(),
            outcome: out,
            stepKind: rec.kind,
            catalogId: rec.grounded ? rec.catalogId : undefined,
            primaryCatalogId: opts.primary && opts.primary !== rec && opts.primary.grounded ? opts.primary.catalogId : undefined,
            tier: rec.tier,
            type: isObj(finalDef) && typeof finalDef.type === 'string' ? finalDef.type : undefined,
            operationId: operationIdOf(finalDef),
            skillRules: rec.skillRules.slice(0, 20),
            warnings: rec.warnings.map(w => sanitizeText(w, allow)).slice(0, 10),
            title: sanitizeText(rec.title, allow).slice(0, 160),
            ...(edits ? { edits: sanitizeValue(edits, allow) } : {}),
            ...((out === 'edited' || !rec.grounded) && opts.accepted !== undefined ? { acceptedShape: sanitizeValue(opts.accepted, allow) } : {}),
            ...(opts.note ? { note: sanitizeText(opts.note, allow).slice(0, 500) } : {}),
        };
        // An alternative is recorded against the primary (that is what users turned down).
        if (outcome === 'alternative' && !e.primaryCatalogId && opts.primary?.grounded) { e.primaryCatalogId = opts.primary.catalogId; }
        this.push(e);
    }

    /** An accepted step the user removed again. */
    removed(step: { kind: 'trigger' | 'action'; catalogId?: string; tier?: string; type: string; title: string }): void {
        this.push({
            kind: 'decision', at: Date.now(), outcome: 'removed', stepKind: step.kind, catalogId: step.catalogId, primaryCatalogId: step.catalogId,
            tier: step.tier, type: step.type, skillRules: [], warnings: [], title: sanitizeText(step.title, this.allowList()).slice(0, 160),
        });
    }

    /**
     * The user corrected a node already in the workflow (by hand or by pasting workflow.json). For a
     * catalog-grounded step this is the same signal as editing a recommendation before accepting it.
     * Returns false when the shapes do not differ, or when there is nothing to attribute the change to
     * (no catalog entry and no connector operation — a built-in action would read as a false catalog gap).
     */
    corrected(step: { kind: 'trigger' | 'action'; catalogId?: string; tier?: string; title: string }, before: unknown, after: unknown, opts: { grounded: boolean; note?: string }): boolean {
        const edits = diffShapes(before, after).filter(e => !/^runAfter\b/.test(e.path));
        if (!edits.length || (!opts.grounded && !operationIdOf(after))) { return false; }
        const allow = this.allowList();
        this.push({
            kind: 'decision', at: Date.now(), outcome: 'edited', stepKind: step.kind,
            catalogId: opts.grounded ? step.catalogId : undefined, tier: step.tier,
            type: isObj(after) && typeof after.type === 'string' ? after.type : undefined, operationId: operationIdOf(after),
            skillRules: [], warnings: [], title: sanitizeText(step.title, allow).slice(0, 160),
            edits: sanitizeValue(edits, allow), acceptedShape: sanitizeValue(after, allow),
            ...(opts.note ? { note: sanitizeText(opts.note, allow).slice(0, 500) } : {}),
        });
        return true;
    }

    /** A connector operation the user added by hand — a candidate catalog gap. */
    added(def: unknown, title: string, note?: string): boolean {
        const operationId = operationIdOf(def);
        if (!operationId || !isObj(def) || typeof def.type !== 'string') { return false; }
        const allow = this.allowList();
        this.push({
            kind: 'decision', at: Date.now(), outcome: 'accepted', stepKind: 'action', type: def.type, operationId,
            skillRules: [], warnings: [], title: sanitizeText(title, allow).slice(0, 160), acceptedShape: sanitizeValue(def, allow),
            ...(note ? { note: sanitizeText(note, allow).slice(0, 500) } : {}),
        });
        return true;
    }

    build(b: Omit<BuildEvent, 'kind' | 'at'>): void {
        const allow = this.allowList();
        this.push({ kind: 'build', at: Date.now(), ...b, issues: b.issues.slice(0, 60).map(i => ({ ...i, message: sanitizeText(withoutDesignValues(i.rule, i.message), allow).slice(0, 300) })) });
    }

    gap(query: string): void {
        this.push({ kind: 'gap', at: Date.now(), query: sanitizeText(query, this.allowList()).slice(0, 200) });
    }

    /** Takes the recorded events as one batch (and clears them). */
    take(meta: Omit<ObservationBatch, 'schemaVersion' | 'id' | 'createdAt' | 'events'>): ObservationBatch | undefined {
        if (!this.events.length) { return undefined; }
        const batch: ObservationBatch = {
            schemaVersion: 1,
            id: `obs-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`,
            createdAt: new Date().toISOString(),
            ...meta,
            events: this.events,
        };
        this.events = [];
        return batch;
    }

    restore(events: ObservationEvent[]): void { this.events = [...events, ...this.events].slice(-400); }
}
