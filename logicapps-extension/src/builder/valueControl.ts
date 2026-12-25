/**
 * Value control: how much of a step's values the model decides.
 *
 *   Fact references (logicAppBuilder.build.factReferences): the model writes {{F12}} for a value of the
 *   LLD fact sheet and the tool puts in the value the analysis read (its quote checked in code). The model
 *   chooses WHICH fact; it never retypes the text.
 *
 *   Strict values (logicAppBuilder.build.strictValues): a value no source has (not in the LLD, the answers,
 *   the facts, the catalog or the workflow), a fact whose quote was not found, and an expression that
 *   refers to an action or variable that does not exist are replaced by <TODO:…> instead of being shown
 *   as a warning: an invented value can never reach the workflow.
 *
 * Pure (no vscode import).
 */
import type { LldFact } from '../shared/types';
import { isObject, type JsonObject } from './workflowModel';

const REF = /\{\{\s*(F\d{1,3})\s*\}\}/g;
const WHOLE_REF = /^\{\{\s*(F\d{1,3})\s*\}\}$/;

/** Text safe inside <TODO:…> (no angle brackets, one line, short). */
export function todoText(s: string, max = 120): string {
    const t = s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** The facts a step of `workflow` may cite: the global ones and the workflow's own, by id. */
export function factIndex(facts: LldFact[] | undefined, workflow: string): Map<string, LldFact> {
    const w = workflow.toLowerCase();
    return new Map((facts ?? []).filter(f => f.scope === 'global' || f.scope.toLowerCase() === w).map(f => [f.id.toUpperCase(), f]));
}

/** Fact references still in a definition, as a value or a property name: the tool should have replaced every one. */
export function openFactRefs(v: unknown): string[] {
    return [...new Set([...JSON.stringify(v ?? null).matchAll(REF)].map(m => m[1].toUpperCase()))];
}

export interface FactUse {
    /** Fact ids put in. */
    used: string[];
    /** Ids the fact sheet does not have (became a TODO). */
    unknown: string[];
    /** Unverified facts put in (strict: became a TODO). */
    unverified: string[];
}

export const newFactUse = (): FactUse => ({ used: [], unknown: [], unverified: [] });

/**
 * Replaces fact references in a value: {{F12}} inside any string, in a property name (an HTTP header is one:
 * {"{{F12}}": "…"}), and an object {"fact": "F12"} as a whole value. Inside an expression ("@…") a single quote of the value is doubled. An unknown id, and with
 * `strict` an unverified fact, becomes a <TODO:…>.
 */
export function resolveFactRefs<T>(v: T, facts: Map<string, LldFact>, use: FactUse, strict = false): T {
    const valueOf = (rawId: string, inExpression: boolean): string => {
        const id = rawId.toUpperCase();
        const f = facts.get(id);
        if (!f) { if (!use.unknown.includes(id)) { use.unknown.push(id); } return `<TODO:fact ${id} is not in the fact sheet>`; }
        if (!f.verified) {
            if (!use.unverified.includes(id)) { use.unverified.push(id); }
            if (strict) { return `<TODO:confirm ${id} ${todoText(`${f.key} = ${f.value}`, 90)} (not in the LLD word for word)>`; }
        }
        if (!use.used.includes(id)) { use.used.push(id); }
        return inExpression ? f.value.replace(/'/g, "''") : f.value;
    };
    const walk = (x: unknown): unknown => {
        if (typeof x === 'string') {
            if (!x.includes('{{')) { return x; }
            const whole = WHOLE_REF.exec(x.trim());
            if (whole) { return valueOf(whole[1], false); }
            const inExpression = x.trimStart().startsWith('@');
            return x.replace(REF, (_m, id: string) => valueOf(id, inExpression));
        }
        if (Array.isArray(x)) { return x.map(walk); }
        if (isObject(x)) {
            const keys = Object.keys(x);
            if (keys.length === 1 && keys[0] === 'fact' && typeof x.fact === 'string' && /^F\d{1,3}$/i.test(x.fact.trim())) { return valueOf(x.fact.trim(), false); }
            const out: JsonObject = {};
            for (const k of keys) { out[k.includes('{{') ? k.replace(REF, (_m, id: string) => valueOf(id, false)) : k] = walk(x[k]) as JsonObject[string]; }
            return out;
        }
        return x;
    };
    return walk(v) as T;
}

/** Keys whose values are structure, not values (never replaced by strict mode). */
const STRUCTURE_KEYS = new Set(['runAfter', 'type', 'kind', 'serviceProviderConfiguration', 'actions', 'else', 'cases', 'default']);

/**
 * Strict mode: every string leaf for which `bad` returns a reason becomes <TODO:reason>. Returns the
 * reasons used, in order. Structure (type, operation identity, children, runAfter) is never touched.
 */
export function replaceLeaves(def: JsonObject, bad: (s: string) => string | undefined): string[] {
    const reasons: string[] = [];
    const walk = (x: unknown, depth: number): unknown => {
        if (depth > 14) { return x; }
        if (typeof x === 'string') {
            const why = bad(x);
            if (!why) { return x; }
            if (!reasons.includes(why)) { reasons.push(why); }
            return `<TODO:${todoText(why)}>`;
        }
        if (Array.isArray(x)) { return x.map(y => walk(y, depth + 1)); }
        if (isObject(x)) {
            for (const k of Object.keys(x)) { if (!STRUCTURE_KEYS.has(k)) { x[k] = walk(x[k], depth + 1) as JsonObject[string]; } }
        }
        return x;
    };
    walk(def, 0);
    return reasons;
}

/** Strict mode: the literals no source has (from unsupportedLiterals) become TODOs. */
export function todoLiterals(def: JsonObject, literals: string[]): string[] {
    if (!literals.length) { return []; }
    const set = new Set(literals);
    replaceLeaves(def, s => set.has(s.trim()) ? `confirm "${s.trim().slice(0, 60)}" — no source has this value` : undefined);
    return literals;
}
