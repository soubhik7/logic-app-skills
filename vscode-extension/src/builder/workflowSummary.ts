/**
 * A shorter workflow.json for the recommend prompt once the workflow grows large: it goes out on
 * every step (it changes every step, so no prompt cache holds it).
 *
 * The structure stays whole — every action, its type, runAfter, containers and children, and every
 * small property (expressions, foreach inputs, a short body). Only large properties of actions the
 * step does not touch (a Parse JSON schema, a long HTTP body, mapping inputs) are shortened to a
 * note naming their keys. Shown in full: the trigger, the actions in the container the step goes
 * into, the actions the next step depends on and any action named in the engineer's feedback.
 * Below the threshold nothing changes.
 * Pure logic (no vscode import).
 */
import { isObject, type JsonObject } from './workflowModel';

type Json = JsonObject[string];

export const SUMMARY_THRESHOLD = 16_000;
/** A property up to this many characters (as JSON) is always kept. */
const SMALL = 160;
const STRUCTURAL = new Set(['type', 'kind', 'runAfter', 'actions', 'else', 'cases', 'default']);

export interface WorkflowSummary {
    json: string;
    /** Actions with shortened properties (they must not be updated from this view). */
    summarized: string[];
}

function describe(v: unknown): string {
    if (isObject(v)) {
        const keys = Object.keys(v);
        return `object with ${keys.slice(0, 8).join(', ')}${keys.length > 8 ? ', …' : ''}`;
    }
    if (Array.isArray(v)) { return `list of ${v.length}`; }
    return typeof v;
}

function shortenActions(actions: Json, keep: Set<string>, out: string[]): Json {
    if (!isObject(actions)) { return actions; }
    const res: JsonObject = {};
    for (const [name, a] of Object.entries(actions)) {
        res[name] = isObject(a) ? shortenAction(name, a, keep, out) : a;
    }
    return res;
}

/** A branch object (an If's else, a Switch case or default) with its actions shortened. */
function shortenBranch(v: Json, keep: Set<string>, out: string[]): Json {
    if (!isObject(v)) { return v; }
    return isObject(v.actions) ? { ...v, actions: shortenActions(v.actions, keep, out) } : v;
}

function shortenAction(name: string, a: JsonObject, keep: Set<string>, out: string[]): JsonObject {
    const full = keep.has(name.toLowerCase());
    const res: JsonObject = {};
    let cut = false;
    for (const [k, v] of Object.entries(a)) {
        if (k === 'actions') { res[k] = shortenActions(v, keep, out); continue; }
        if (k === 'else' || k === 'default') { res[k] = shortenBranch(v, keep, out); continue; }
        if (k === 'cases' && isObject(v)) {
            const cases: JsonObject = {};
            for (const [cn, c] of Object.entries(v)) { cases[cn] = shortenBranch(c, keep, out); }
            res[k] = cases;
            continue;
        }
        if (full || STRUCTURAL.has(k)) { res[k] = v; continue; }
        const text = JSON.stringify(v) ?? '';
        if (text.length <= SMALL) { res[k] = v; continue; }
        res[k] = `[shortened: ${describe(v)} — ${text.length} characters]`;
        cut = true;
    }
    if (cut) { out.push(name); }
    return res;
}

export const COMPACT_THRESHOLD = 3_000;

function compactBranch(v: Json, keep: Set<string>, out: string[]): Json {
    return isObject(v) && isObject(v.actions) ? { ...v, actions: compactActions(v.actions, keep, out) } : v;
}

function compactActions(actions: Json, keep: Set<string>, out: string[]): Json {
    if (!isObject(actions)) { return actions; }
    const res: JsonObject = {};
    for (const [name, a] of Object.entries(actions)) {
        if (!isObject(a)) { res[name] = a; continue; }
        // Variables are read by name anywhere in the workflow; a kept action is one the step works with.
        const full = keep.has(name.toLowerCase()) || a.type === 'InitializeVariable';
        const r: JsonObject = {};
        let cut = false;
        for (const [k, v] of Object.entries(a)) {
            if (k === 'actions') { r[k] = compactActions(v, keep, out); }
            else if (k === 'else' || k === 'default') { r[k] = compactBranch(v, keep, out); }
            else if (k === 'cases' && isObject(v)) { r[k] = Object.fromEntries(Object.entries(v).map(([c, x]) => [c, compactBranch(x, keep, out)])); }
            else if (full || STRUCTURAL.has(k) || (JSON.stringify(v) ?? '').length <= COMPACT_SMALL) { r[k] = v; }
            else { r[k] = '[shortened]'; cut = true; }
        }
        if (cut) { out.push(name); }
        res[name] = r;
    }
    return res;
}

/** In the compact view a property longer than this is only named. */
const COMPACT_SMALL = 40;

/**
 * The workflow for a step that has a template: the structure of everything (names, types, runAfter, containers),
 * every variable, and in full only the trigger and the actions in `keep` — those the template says the step reads
 * from and the one it follows. Whole below COMPACT_THRESHOLD characters.
 */
export function compactWorkflow(doc: { definition: unknown; kind?: unknown }, keep: string[], threshold = COMPACT_THRESHOLD): WorkflowSummary {
    const whole = JSON.stringify(doc);
    const def = doc.definition;
    if (whole.length <= threshold || !isObject(def) || !isObject(def.actions)) { return { json: whole, summarized: [] }; }
    const summarized: string[] = [];
    const definition = { ...def, actions: compactActions(def.actions, new Set(keep.map(k => k.toLowerCase())), summarized) };
    return { json: JSON.stringify({ ...doc, definition }), summarized };
}

/**
 * The workflow as JSON text for the prompt: whole below `threshold` characters, else with large
 * properties of untouched actions shortened. `keep`: action names shown in full (any case).
 */
export function summarizeWorkflow(doc: { definition: unknown; kind?: unknown }, keep: string[], threshold = SUMMARY_THRESHOLD): WorkflowSummary {
    const whole = JSON.stringify(doc);
    if (whole.length <= threshold || !isObject(doc.definition)) { return { json: whole, summarized: [] }; }
    const keepSet = new Set(keep.map(k => k.toLowerCase()));
    const summarized: string[] = [];
    const def = doc.definition as JsonObject;
    const definition: JsonObject = isObject(def.actions) ? { ...def, actions: shortenActions(def.actions, keepSet, summarized) } : def;
    const json = JSON.stringify({ ...doc, definition });
    // Nothing worth shortening (one huge kept action): the whole JSON, exactly as before.
    return json.length < whole.length * 0.9 ? { json, summarized } : { json: whole, summarized: [] };
}

/** The note that goes with a shortened workflow in the prompt. */
export function summaryNote(summarized: string[]): string {
    if (!summarized.length) { return ''; }
    const names = summarized.slice(0, 30).map(n => `"${n}"`).join(', ');
    return `large properties of ${summarized.length} action(s) are shortened to save space ([shortened: …]): ${names}${summarized.length > 30 ? ', …' : ''}. Do not give mode "update" for a shortened action — say in "notes" which one you need; the engineer asks again naming it, and it is then shown in full.`;
}
