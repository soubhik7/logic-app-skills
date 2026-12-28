/**
 * In-memory model of an Azure Data Factory pipeline and the edits the builder makes to it.
 * (The files in the project are the ADF JSON — see adfPipeline.ts for the conversion; "action" in
 * this module is an ADF activity and `runAfter` is its `dependsOn`.)
 *
 * Containers — the places a step can be added — are addressed by a string id:
 *   "$root"              definition.actions
 *   "<Activity>"         <Activity>.actions          (ForEach, Until, and the TRUE branch of an IfCondition)
 *   "<Activity>#else"    <Activity>.else.actions     (IfCondition: False branch)
 *   "<Activity>#case:<c>" <Activity>.cases[c].actions (Switch)
 *   "<Activity>#default" <Activity>.default.actions  (Switch)
 * Activity names are unique across the whole pipeline (standard.naming.activities), so an activity
 * name is enough to find its container.
 *
 * runAfter wiring follows skill rule GEN-06: the first activity in a container runs after {}, every
 * later one after its predecessor; a step appended to a container whose success chain ends in a
 * Fail activity is inserted BEFORE that terminal activity.
 */

import { toAdfPipeline, toAdfTrigger, fromAdfPipeline, isAdfPipeline } from './adfPipeline';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type JsonObject = { [k: string]: Json };
export type RunAfter = Record<string, string[]>;

export interface WorkflowDoc {
    definition: JsonObject;
    kind: string;
}

export const ROOT = '$root';
/** ADF dependency conditions (Succeeded, Failed, Skipped, Completed), upper-cased inside the builder. */
export const RUN_AFTER_STATUSES = ['SUCCEEDED', 'FAILED', 'SKIPPED', 'COMPLETED'];
const TERMINAL_TYPES = new Set(['fail']);

/**
 * An audit/logging activity (pattern.logging.audit): a Web activity to the audit service, a stored procedure
 * named Audit_* / Logger_*, or a call of a shared logging pipeline (PL_…_Logger, PL_…_Audit_Log). It is a side branch (LOG-14): it runs in
 * parallel with the business flow, so it is never the tail a business step chains after and never an
 * open parallel branch a later step has to join.
 */
export function isLoggerCall(name: string, a: unknown): boolean {
    if (!isObject(a)) { return false; }
    const type = String(a.type ?? '').toLowerCase();
    const tp = isObject(a.typeProperties) ? (a.typeProperties as JsonObject) : {};
    if (type === 'executepipeline') { return isObject(tp.pipeline) && /(?:logger|logging|audit_?log)$/i.test(String(tp.pipeline.referenceName ?? '')); }
    if (type !== 'webactivity' && type !== 'sqlserverstoredprocedure') { return false; }
    const url = typeof tp.url === 'string' ? tp.url : isObject(tp.url) ? String((tp.url as JsonObject).value ?? '') : '';
    return /audit_?log|loggerUrl|logger_url/i.test(url) || /(audit|logger)_/i.test(name);
}
const NAME_MAX = 55;

export interface ContainerInfo {
    id: string;
    label: string;
    depth: number;
    /** Action that owns the container (undefined for $root). */
    owner?: string;
    ownerType?: string;
    /** Names of the actions directly in this container, in execution order. */
    actions: string[];
    /** Ends of parallel branches still open (≥ 2): the next appended step joins them. */
    openEnds?: string[];
}

/** Where a new action goes relative to its siblings (pattern P1 fan-out / fan-in). */
export type PlacementMode = 'append' | 'after' | 'parallel' | 'join' | 'first';
export interface Placement { mode: PlacementMode; with: string[] }

export interface ActionLocation {
    name: string;
    containerId: string;
    action: JsonObject;
    siblings: JsonObject;
}

export function emptyWorkflow(kind = 'Pipeline'): WorkflowDoc {
    return {
        definition: {
            parameters: {},
            variables: {},
            actions: {},
            triggers: {},
        },
        kind,
    };
}

export function isObject(v: unknown): v is JsonObject {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function clone<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
}

/** Makes a valid, readable activity name: Verb_Noun_With_Underscores, letters/digits/_/-, at most 55 chars (ADF limit). */
export function sanitizeName(raw: string): string {
    let n = String(raw ?? '').trim()
        .replace(/[.'"]/g, '')
        .replace(/\s+/g, '_')
        .replace(/[^A-Za-z0-9_\-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');
    if (!n) { n = 'Activity'; }
    return n.slice(0, NAME_MAX);
}

function actionsOf(def: JsonObject): JsonObject {
    if (!isObject(def.actions)) { def.actions = {}; }
    return def.actions as JsonObject;
}

export function triggersOf(def: JsonObject): JsonObject {
    if (!isObject(def.triggers)) { def.triggers = {}; }
    return def.triggers as JsonObject;
}

/** The child containers an action owns, as [containerId, actionsObject, label] (creating none). */
export function childContainers(name: string, action: JsonObject): Array<[string, JsonObject, string]> {
    const out: Array<[string, JsonObject, string]> = [];
    const type = String(action.type ?? '').toLowerCase();
    if (type === 'ifcondition') {
        out.push([name, isObject(action.actions) ? action.actions : {}, `${name} ▸ True`]);
        const elseBlock = isObject(action.else) ? action.else : undefined;
        out.push([`${name}#else`, elseBlock && isObject(elseBlock.actions) ? elseBlock.actions : {}, `${name} ▸ False`]);
    } else if (type === 'switch') {
        const cases = isObject(action.cases) ? action.cases : {};
        for (const [c, body] of Object.entries(cases)) {
            out.push([`${name}#case:${c}`, isObject(body) && isObject(body.actions) ? body.actions : {}, `${name} ▸ ${c}`]);
        }
        const def = isObject(action.default) ? action.default : undefined;
        out.push([`${name}#default`, def && isObject(def.actions) ? def.actions : {}, `${name} ▸ Default`]);
    } else if (type === 'foreach' || type === 'until' || isObject(action.actions)) {
        out.push([name, isObject(action.actions) ? action.actions : {}, name]);
    }
    return out;
}

export function isContainerType(type: string): boolean {
    return ['foreach', 'until', 'ifcondition', 'switch'].includes(type.toLowerCase());
}

/** Visits every action: (name, action, containerId, siblings, depth). */
export function walkActions(def: JsonObject, visit: (name: string, action: JsonObject, containerId: string, siblings: JsonObject, depth: number) => void): void {
    const recurse = (actions: JsonObject, containerId: string, depth: number) => {
        for (const [name, a] of Object.entries(actions)) {
            if (!isObject(a)) { continue; }
            visit(name, a, containerId, actions, depth);
            for (const [cid, child] of childContainers(name, a)) { recurse(child, cid, depth + 1); }
        }
    };
    recurse(actionsOf(def), ROOT, 0);
}

export function allActionNames(def: JsonObject): string[] {
    const names: string[] = [];
    walkActions(def, n => names.push(n));
    return names;
}

export function findAction(def: JsonObject, name: string): ActionLocation | undefined {
    let found: ActionLocation | undefined;
    walkActions(def, (n, a, cid, siblings) => {
        if (!found && n === name) { found = { name: n, containerId: cid, action: a, siblings }; }
    });
    return found;
}

/** Returns the actions object for a container id, creating the else/case/default block when needed. */
export function getContainer(def: JsonObject, containerId: string, create = true): JsonObject | undefined {
    if (!containerId || containerId === ROOT) { return actionsOf(def); }
    const hash = containerId.indexOf('#');
    const owner = hash >= 0 ? containerId.slice(0, hash) : containerId;
    const branch = hash >= 0 ? containerId.slice(hash + 1) : '';
    const loc = findAction(def, owner);
    if (!loc) { return undefined; }
    const a = loc.action;
    const type = String(a.type ?? '').toLowerCase();
    if (!branch) {
        if (!isContainerType(type) && !isObject(a.actions)) { return undefined; }
        if (!isObject(a.actions)) { if (!create) { return undefined; } a.actions = {}; }
        return a.actions as JsonObject;
    }
    if (branch === 'else' && type === 'ifcondition') {
        if (!isObject(a.else)) { if (!create) { return undefined; } a.else = { actions: {} }; }
        const e = a.else as JsonObject;
        if (!isObject(e.actions)) { e.actions = {}; }
        return e.actions as JsonObject;
    }
    if (branch === 'default' && type === 'switch') {
        if (!isObject(a.default)) { if (!create) { return undefined; } a.default = { actions: {} }; }
        const d = a.default as JsonObject;
        if (!isObject(d.actions)) { d.actions = {}; }
        return d.actions as JsonObject;
    }
    if (branch.startsWith('case:') && type === 'switch') {
        const c = branch.slice(5);
        if (!isObject(a.cases)) { if (!create) { return undefined; } a.cases = {}; }
        const cases = a.cases as JsonObject;
        if (!isObject(cases[c])) { if (!create) { return undefined; } cases[c] = { actions: {} }; }
        const body = cases[c] as JsonObject;
        if (!isObject(body.actions)) { body.actions = {}; }
        return body.actions as JsonObject;
    }
    return undefined;
}

function runAfterOf(a: JsonObject): RunAfter {
    return isObject(a.runAfter) ? (a.runAfter as unknown as RunAfter) : {};
}

function hasSuccess(statuses: unknown): boolean {
    return Array.isArray(statuses) && statuses.some(s => String(s).toUpperCase() === 'SUCCEEDED');
}

/** Sibling names in execution order: topological over runAfter, ties broken by insertion order. */
export function orderSiblings(siblings: JsonObject): string[] {
    const names = Object.keys(siblings).filter(n => isObject(siblings[n]));
    const indeg = new Map<string, number>();
    const succ = new Map<string, string[]>();
    for (const n of names) { indeg.set(n, 0); succ.set(n, []); }
    for (const n of names) {
        for (const p of Object.keys(runAfterOf(siblings[n] as JsonObject))) {
            if (!indeg.has(p)) { continue; }
            indeg.set(n, (indeg.get(n) ?? 0) + 1);
            succ.get(p)!.push(n);
        }
    }
    const order: string[] = [];
    const ready = names.filter(n => indeg.get(n) === 0);
    const pos = new Map(names.map((n, i) => [n, i]));
    while (ready.length) {
        ready.sort((a, b) => pos.get(a)! - pos.get(b)!);
        const n = ready.shift()!;
        order.push(n);
        for (const s of succ.get(n)!) {
            indeg.set(s, indeg.get(s)! - 1);
            if (indeg.get(s) === 0) { ready.push(s); }
        }
    }
    // Cycles: append whatever is left in insertion order so nothing disappears from the view.
    for (const n of names) { if (!order.includes(n)) { order.push(n); } }
    return order;
}

/**
 * The last activity on the container's success chain: start from activities that run after nothing and
 * follow SUCCEEDED edges. Failure handlers (an activity that runs after a FAILED one) are not on the chain.
 */
export function successTail(siblings: JsonObject): string | undefined {
    const order = orderSiblings(siblings);
    if (order.length === 0) { return undefined; }
    const onChain = new Set<string>();
    for (const n of order) {
        const ra = runAfterOf(siblings[n] as JsonObject);
        const preds = Object.keys(ra).filter(p => p in siblings);
        if (preds.length === 0) { onChain.add(n); continue; }
        if (preds.some(p => onChain.has(p) && hasSuccess(ra[p]))) { onChain.add(n); }
    }
    let tail: string | undefined;
    for (const n of order) {
        if (!onChain.has(n) || isLoggerCall(n, siblings[n])) { continue; }
        const hasSuccessor = order.some(m => {
            const ra = runAfterOf(siblings[m] as JsonObject);
            return onChain.has(m) && m !== n && !isLoggerCall(m, siblings[m]) && hasSuccess(ra[n]);
        });
        if (!hasSuccessor) { tail = n; }
    }
    return tail ?? order[order.length - 1];
}

export function listContainers(def: JsonObject): ContainerInfo[] {
    const info = (siblings: JsonObject) => {
        const ends = successEnds(siblings);
        return { actions: orderSiblings(siblings), ...(ends.length > 1 ? { openEnds: ends } : {}) };
    };
    const out: ContainerInfo[] = [{ id: ROOT, label: 'Pipeline (top level)', depth: 0, ...info(actionsOf(def)) }];
    walkActions(def, (name, a, _cid, _s, depth) => {
        for (const [cid, child, label] of childContainers(name, a)) {
            out.push({ id: cid, label, depth: depth + 1, owner: name, ownerType: String(a.type ?? ''), ...info(child) });
        }
    });
    return out;
}

/** The actions reached when everything before them succeeded (a Catch scope is not one of them), in execution order. */
export function successChain(siblings: JsonObject): Set<string> {
    const onChain = new Set<string>();
    for (const n of orderSiblings(siblings)) {
        const ra = runAfterOf(siblings[n] as JsonObject);
        const preds = Object.keys(ra).filter(p => p in siblings);
        if (preds.length === 0 || preds.some(p => onChain.has(p) && hasSuccess(ra[p]))) { onChain.add(n); }
    }
    return onChain;
}

/**
 * Every end of the success chain: actions reached on success (or starting the container) that no
 * other action follows on success. One end = a sequence; several = parallel branches still open.
 * Actions that only run on failure (a Catch scope) are not on the success chain.
 */
export function successEnds(siblings: JsonObject): string[] {
    const order = orderSiblings(siblings);
    const onChain = successChain(siblings);
    return order.filter(n => onChain.has(n) && !isLoggerCall(n, siblings[n]) && !order.some(m => m !== n && onChain.has(m) && !isLoggerCall(m, siblings[m]) && hasSuccess(runAfterOf(siblings[m] as JsonObject)[n])));
}

/** All siblings `name` runs after, directly or through other siblings (any status). */
export function ancestorsOf(siblings: JsonObject, name: string): Set<string> {
    const seen = new Set<string>();
    const stack = [name];
    while (stack.length) {
        const n = stack.pop()!;
        const a = siblings[n];
        if (!isObject(a)) { continue; }
        for (const p of Object.keys(runAfterOf(a))) {
            if (p in siblings && !seen.has(p)) { seen.add(p); stack.push(p); }
        }
    }
    return seen;
}

/**
 * Makes `name` unique across the workflow by suffixing _2, _3… A name that already ends in counter
 * suffixes is counted on, not suffixed again: "Scope-Catch_2" taken → "Scope-Catch_3", never
 * "Scope-Catch_2_2" (a chain like "Scope-Catch_2_3" collapses to "Scope-Catch_4").
 */
export function uniqueName(def: JsonObject, name: string, ignore?: string): string {
    const taken = new Set(allActionNames(def).filter(n => n !== ignore));
    for (const t of Object.keys(triggersOf(def))) { if (t !== ignore) { taken.add(t); } }
    if (!taken.has(name)) { return name; }
    // Counters are 1-3 digits; a longer number (a year, an id) is part of the name.
    const m = /^(.+?)((?:_\d{1,3})+)$/.exec(name);
    const base = m ? m[1] : name;
    const start = m ? Math.max(2, Number(m[2].slice(m[2].lastIndexOf('_') + 1)) + 1) : 2;
    for (let i = start; i < start + 1000; i++) {
        const suffix = `_${i}`;
        const candidate = base.slice(0, NAME_MAX - suffix.length) + suffix;
        if (!taken.has(candidate)) { return candidate; }
    }
    return `${base.slice(0, NAME_MAX - 9)}_${Date.now().toString(36)}`;
}

const CATCH_NAMES = ['Catch', 'On_Failure', 'Handle_Failure'];

/**
 * Failure handlers: top-level activities that run after a sibling FAILED (or COMPLETED), or one of
 * the skeleton's catch names. ADF has no Scope activity — the failure path is a dependency condition.
 */
export function catchScopes(def: JsonObject): string[] {
    const top = actionsOf(def);
    return Object.entries(top).filter(([n, a]) => {
        if (!isObject(a)) { return false; }
        if (CATCH_NAMES.includes(n)) { return true; }
        return Object.entries(runAfterOf(a)).some(([p, st]) => p in top && (Array.isArray(st) ? st : []).some(s => /^(FAILED|COMPLETED)$/i.test(String(s))));
    }).map(([n]) => n);
}

/** True when `containerId` is a failure handler or lies anywhere inside one. */
export function isInsideCatch(def: JsonObject, containerId: string): boolean {
    const catches = new Set(catchScopes(def));
    let id = containerId;
    for (let guard = 0; id && id !== ROOT && guard < 100; guard++) {
        const owner = id.includes('#') ? id.slice(0, id.indexOf('#')) : id;
        if (catches.has(owner)) { return true; }
        const loc = findAction(def, owner);
        if (!loc) { return false; }
        id = loc.containerId;
    }
    return false;
}

/** Error handling is in place: the pipeline has a failure handler and none of its container handlers is empty. */
export function errorHandlingComplete(def: JsonObject): boolean {
    const top = actionsOf(def);
    const catches = catchScopes(def);
    return catches.length > 0 && catches.every(n => {
        const a = top[n];
        if (!isObject(a)) { return false; }
        return !isContainerType(String(a.type ?? '')) || (isObject(a.actions) && Object.keys(a.actions).length > 0);
    });
}

/** Stable text of a value with object keys sorted (key order never makes two definitions differ). */
function canonical(v: unknown): string {
    if (Array.isArray(v)) { return `[${v.map(canonical).join(',')}]`; }
    if (isObject(v)) { return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`; }
    return JSON.stringify(v ?? null);
}

/** What an action does, without where it sits: no runAfter, description or tracking metadata. */
function configSignature(a: JsonObject): string {
    const { runAfter: _r, description: _d, metadata: _m, trackedProperties: _t, ...rest } = a;
    return canonical(rest);
}

/**
 * The existing action with exactly the same configuration as `action` (type, inputs, settings —
 * not its runAfter or description), or undefined. Containers are left out: an empty Scope / If
 * has no configuration to compare. `ignore` = the action being updated.
 */
export function duplicateOf(def: JsonObject, action: JsonObject, ignore?: string): string | undefined {
    if (isContainerType(String(action.type ?? '')) || isObject(action.actions)) { return undefined; }
    const sig = configSignature(action);
    let found: string | undefined;
    walkActions(def, (n, a) => {
        if (!found && n !== ignore && !isContainerType(String(a.type ?? '')) && configSignature(a) === sig) { found = n; }
    });
    return found;
}

function normalizeRunAfter(raw: unknown, siblings: JsonObject, self: string): RunAfter | undefined {
    if (!isObject(raw)) { return undefined; }
    const out: RunAfter = {};
    for (const [k, v] of Object.entries(raw)) {
        if (k === self || !(k in siblings)) { continue; }
        const statuses = (Array.isArray(v) ? v : [v]).map(s => String(s).toUpperCase()).filter(s => RUN_AFTER_STATUSES.includes(s));
        out[k] = statuses.length ? statuses : ['SUCCEEDED'];
    }
    return Object.keys(out).length ? out : undefined;
}

export interface InsertResult {
    name: string;
    containerId: string;
    runAfter: RunAfter;
    /** Human-readable notes about wiring decisions (shown in the decision log). */
    notes: string[];
}

/**
 * Adds an action to a container.
 *  - `runAfterHint` (from the recommendation) is honoured when every key is a sibling; a successor
 *    that already ran after that predecessor on success is re-pointed to the new action, so the
 *    step is INSERTED rather than forking a parallel branch.
 *  - otherwise the action is appended after the container's success tail, or inserted before the
 *    tail when the tail is a Response/Terminate.
 */
/**
 * Adds an action to a container and wires runAfter (GEN-06):
 *  - append (default): after the end of the success chain, before a trailing Response/Terminate;
 *    when parallel branches are open, the new action joins all of them (fan-in);
 *  - first: the first step of the container — the steps that started it now run after the new action;
 *  - after X: inserted right after X — X's success successors now run after the new action;
 *  - parallel with X: same runAfter as X, nothing re-wired — a new branch beside X (P1 fan-out);
 *  - join A, B…: runs after all of them on success; a Response/Terminate that followed one of
 *    them now follows the join.
 * An explicit runAfter (e.g. FAILED/TIMEDOUT) without a placement keeps the "after" behaviour.
 */
export function insertAction(doc: WorkflowDoc, containerId: string, rawName: string, action: JsonObject, runAfterHint?: unknown, placement?: Placement): InsertResult {
    const def = doc.definition;
    const notes: string[] = [];
    let cid = containerId || ROOT;
    let siblings = getContainer(def, cid);
    if (!siblings) {
        notes.push(`Container "${cid}" not found; added at the top level.`);
        cid = ROOT;
        siblings = getContainer(def, ROOT)!;
    }
    const name = uniqueName(def, sanitizeName(rawName));
    if (name !== rawName) { notes.push(`Named "${name}" (requested "${rawName}").`); }
    const a = clone(action);
    delete a.runAfter;
    const anchors = (placement?.with ?? []).filter(x => x !== name && x in siblings && isObject(siblings[x]));

    if (placement?.mode === 'first') {
        // The connector under the trigger / a scope header: the steps that started the container follow the new one.
        const starts = Object.entries(siblings).filter(([, sa]) => isObject(sa) && !Object.keys(runAfterOf(sa)).some(k => k in siblings)).map(([n]) => n);
        for (const s of starts) { (siblings[s] as JsonObject).runAfter = { [name]: ['SUCCEEDED'] }; }
        if (starts.length) { notes.push(`Inserted first — ${starts.map(x => `"${x}"`).join(', ')} now run${starts.length === 1 ? 's' : ''} after "${name}".`); }
        a.runAfter = {} as unknown as Json;
        siblings[name] = orderKeys(a);
        return { name, containerId: cid, runAfter: {}, notes };
    }
    if (placement?.mode === 'parallel' && anchors.length) {
        const runAfter = clone(runAfterOf(siblings[anchors[0]] as JsonObject));
        notes.push(`Runs in parallel with "${anchors[0]}" (same runAfter — pattern P1).`);
        a.runAfter = runAfter as unknown as Json;
        siblings[name] = orderKeys(a);
        return { name, containerId: cid, runAfter, notes };
    }
    if (placement?.mode === 'join' && anchors.length) {
        const runAfter: RunAfter = Object.fromEntries(anchors.map(x => [x, ['SUCCEEDED']]));
        for (const [sib, sa] of Object.entries(siblings)) {
            if (!isObject(sa) || !TERMINAL_TYPES.has(String(sa.type ?? '').toLowerCase())) { continue; }
            const ra = runAfterOf(sa);
            if (anchors.some(x => hasSuccess(ra[x]))) {
                sa.runAfter = { [name]: ['SUCCEEDED'] };
                notes.push(`"${sib}" now runs after "${name}" (${sa.type} stays last).`);
            }
        }
        notes.push(`Joins ${anchors.map(x => `"${x}"`).join(' + ')} (fan-in — pattern P1).`);
        a.runAfter = runAfter as unknown as Json;
        siblings[name] = orderKeys(a);
        return { name, containerId: cid, runAfter, notes };
    }
    const hint = placement?.mode === 'after' && anchors.length && !isObject(runAfterHint) ? { [anchors[0]]: ['SUCCEEDED'] } : runAfterHint;

    let runAfter = normalizeRunAfter(hint, siblings, name);
    if (runAfter) {
        // Re-point success successors of the chosen predecessors to the new action (insertion).
        for (const [pred, statuses] of Object.entries(runAfter)) {
            if (!statuses.includes('SUCCEEDED')) { continue; }
            for (const [sib, sa] of Object.entries(siblings)) {
                if (!isObject(sa)) { continue; }
                const ra = runAfterOf(sa);
                if (sib !== name && hasSuccess(ra[pred])) {
                    const moved = ra[pred];
                    delete ra[pred];
                    ra[name] = moved;
                    sa.runAfter = ra as unknown as Json;
                    notes.push(`"${sib}" now runs after "${name}".`);
                }
            }
        }
    } else {
        const ends = successEnds(siblings);
        const open = ends.filter(e => !TERMINAL_TYPES.has(String((siblings[e] as JsonObject).type ?? '').toLowerCase()));
        const tail = open.length > 1 ? undefined : successTail(siblings);
        // A logger call is a side branch (LOG-14): it hangs off the business chain and nothing is re-pointed after it.
        const logger = isLoggerCall(name, a);
        if (open.length > 1) {
            // Parallel branches are open: the next step waits for all of them.
            runAfter = Object.fromEntries(open.map(e => [e, ['SUCCEEDED']]));
            notes.push(`Joins the parallel branches ${open.map(e => `"${e}"`).join(' + ')}.`);
            for (const e of ends.filter(x => !open.includes(x))) {
                if (logger) { continue; }
                (siblings[e] as JsonObject).runAfter = { [name]: ['SUCCEEDED'] };
                notes.push(`Inserted before "${e}" (it stays last).`);
            }
        } else if (!tail) {
            runAfter = {};
        } else {
            const tailAction = siblings[tail] as JsonObject;
            const tailType = String(tailAction.type ?? '').toLowerCase();
            if (TERMINAL_TYPES.has(tailType)) {
                runAfter = clone(runAfterOf(tailAction));
                if (logger) {
                    notes.push(`Logger runs in parallel with "${tail}" (LOG-14).`);
                } else {
                    tailAction.runAfter = { [name]: ['SUCCEEDED'] };
                    notes.push(`Inserted before "${tail}" (${tailAction.type} stays last).`);
                }
            } else {
                runAfter = { [tail]: ['SUCCEEDED'] };
            }
        }
    }
    a.runAfter = runAfter as unknown as Json;
    siblings[name] = orderKeys(a);
    return { name, containerId: cid, runAfter, notes };
}

/** Replaces an existing action's body, keeping its runAfter and (unless given) its child actions. */
export function updateAction(doc: WorkflowDoc, name: string, action: JsonObject): boolean {
    const loc = findAction(doc.definition, name);
    if (!loc) { return false; }
    const next = clone(action);
    next.runAfter = loc.action.runAfter ?? {};
    for (const k of ['actions', 'else', 'cases', 'default']) {
        if (next[k] === undefined && loc.action[k] !== undefined) { next[k] = loc.action[k]; }
    }
    loc.siblings[name] = orderKeys(next);
    return true;
}

/** Removes an action; its successors inherit its runAfter so the chain stays connected. */
export function removeAction(doc: WorkflowDoc, name: string): boolean {
    const loc = findAction(doc.definition, name);
    if (!loc) { return false; }
    const inherited = runAfterOf(loc.action);
    delete loc.siblings[name];
    for (const sa of Object.values(loc.siblings)) {
        if (!isObject(sa)) { continue; }
        const ra = runAfterOf(sa);
        if (!(name in ra)) { continue; }
        delete ra[name];
        for (const [p, st] of Object.entries(inherited)) { if (!(p in ra)) { ra[p] = st; } }
        sa.runAfter = ra as unknown as Json;
    }
    return true;
}

/**
 * Moves an action (with everything inside it) to another connector — drag and drop on the canvas.
 * The step leaves its place like a removal (its successors inherit its runAfter, so the chain stays
 * connected) and is inserted at `placement` in `containerId`; its runAfter becomes that place's.
 * Returns the insert result, or undefined — with the workflow unchanged — when the move is not
 * possible (the step, the container or the anchor is missing, the target lies inside the step
 * itself, or the step would stay exactly where it is).
 */
export function moveAction(doc: WorkflowDoc, name: string, containerId: string, placement: Placement): InsertResult | undefined {
    const loc = findAction(doc.definition, name);
    if (!loc) { return undefined; }
    // Not into itself, one of its branches or a scope nested in it.
    const inside = new Set<string>();
    walkActions({ actions: { [name]: loc.action } } as unknown as JsonObject, n => inside.add(n));
    if (inside.has(containerId.split('#')[0])) { return undefined; }
    const target = getContainer(doc.definition, containerId, false);
    if (!target) { return undefined; }
    if (placement.mode !== 'first' && placement.with.length === 0) { return undefined; }
    for (const w of placement.with) { if (w === name || !isObject(target[w])) { return undefined; } }
    // Dropped right where it is: after its only predecessor.
    const own = Object.keys(runAfterOf(loc.action));
    if (target === loc.siblings && placement.mode === 'after' && own.length === 1 && own[0] === placement.with[0]) { return undefined; }
    const before = clone(doc.definition);
    const moved = clone(loc.action);
    removeAction(doc, name);
    const res = insertAction(doc, containerId, name, moved, undefined, placement);
    if (res.name !== name) { doc.definition = before; return undefined; }
    return res;
}

const REF_FUNCTIONS = ['activity'];

function mapStrings(v: Json, f: (s: string) => string): Json {
    if (typeof v === 'string') { return f(v); }
    if (Array.isArray(v)) { return v.map(x => mapStrings(x, f)); }
    if (isObject(v)) { for (const k of Object.keys(v)) { v[k] = mapStrings(v[k], f); } }
    return v;
}

/**
 * Renames an action and every reference to it: sibling runAfter keys and expressions such as
 * activity('Old').output. Keeps the sibling order. Returns the final (sanitised, unique) name.
 */
export function renameAction(doc: WorkflowDoc, oldName: string, rawNew: string): string {
    const loc = findAction(doc.definition, oldName);
    if (!loc) { throw new Error(`"${oldName}" not found`); }
    const name = uniqueName(doc.definition, sanitizeName(rawNew), oldName);
    if (name === oldName) { return name; }
    const entries = Object.entries(loc.siblings);
    for (const k of Object.keys(loc.siblings)) { delete loc.siblings[k]; }
    for (const [k, v] of entries) { loc.siblings[k === oldName ? name : k] = v; }
    for (const sa of Object.values(loc.siblings)) {
        if (!isObject(sa) || !isObject(sa.runAfter) || !(oldName in sa.runAfter)) { continue; }
        sa.runAfter = Object.fromEntries(Object.entries(sa.runAfter).map(([k, v]) => [k === oldName ? name : k, v]));
    }
    const esc = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`\\b(${REF_FUNCTIONS.join('|')})(\\(\\s*')${esc}('\\s*\\))`, 'g');
    mapStrings(doc.definition, s => (s.includes(oldName) ? s.replace(rx, `$1$2${name}$3`) : s));
    return name;
}

/** Sets THE trigger (a pipeline has at most one trigger here — TRG-01). Returns the final trigger name. */
export function setTrigger(doc: WorkflowDoc, rawName: string, trigger: JsonObject): string {
    const def = doc.definition;
    const name = uniqueName(def, sanitizeName(rawName), Object.keys(triggersOf(def))[0]);
    const t = clone(trigger);
    delete t.runAfter;
    def.triggers = { [name]: orderKeys(t) };
    return name;
}

export function removeTrigger(doc: WorkflowDoc): void {
    doc.definition.triggers = {};
}

export function triggerName(doc: WorkflowDoc): string | undefined {
    return Object.keys(triggersOf(doc.definition))[0];
}

const KEY_ORDER = ['type', 'description', 'policy', 'userProperties', 'typeProperties', 'inputs', 'outputs', 'actions', 'else', 'cases', 'default', 'runAfter'];

/** Key order used by the generator (5i): type, policy, typeProperties, children, runAfter; others after. */
export function orderKeys(a: JsonObject): JsonObject {
    const out: JsonObject = {};
    for (const k of KEY_ORDER) { if (a[k] !== undefined) { out[k] = a[k]; } }
    for (const k of Object.keys(a)) { if (out[k] === undefined && a[k] !== undefined) { out[k] = a[k]; } }
    return out;
}

/** The builder's own JSON of the pipeline (what the Code view and the AI see): 4-space indent. */
export function serializeWorkflow(doc: WorkflowDoc): string {
    return JSON.stringify({ definition: doc.definition, kind: doc.kind }, null, 4) + '\n';
}

/** The pipeline file as ADF Studio / ADF Git integration read it (pipeline/<name>.json): 4-space indent. */
export function serializeAdfPipeline(doc: WorkflowDoc, pipelineName: string): string {
    return JSON.stringify(toAdfPipeline(pipelineName, doc.definition), null, 4) + '\n';
}

/** The trigger file (trigger/<name>.json) for the pipeline's trigger, or undefined when it has none. */
export function serializeAdfTrigger(doc: WorkflowDoc, pipelineName: string): { name: string; text: string } | undefined {
    const name = Object.keys(triggersOf(doc.definition))[0];
    const t = name ? triggersOf(doc.definition)[name] : undefined;
    if (!name || !isObject(t)) { return undefined; }
    return { name, text: JSON.stringify(toAdfTrigger(name, t, pipelineName), null, 4) + '\n' };
}

function parseJsonText(text: string): unknown {
    try { return JSON.parse(text); } catch (e) { throw new Error(`Not valid JSON: ${(e as Error).message}`); }
}

/** Names used more than once across the trigger and all actions (they must be unique). */
export function duplicateNames(def: JsonObject): string[] {
    const seen = new Set<string>();
    const dup = new Set<string>();
    for (const n of [...Object.keys(triggersOf(def)), ...allActionNames(def)]) { if (seen.has(n)) { dup.add(n); } seen.add(n); }
    return [...dup];
}

/**
 * Pasted pipeline text → a checked pipeline: an ADF pipeline file ({ name, properties: { activities } }),
 * the builder's own JSON ({ definition, kind }) or just its definition. Every trigger and activity needs a
 * "type", names must be unique, at most one trigger.
 */
export function parseWorkflowText(text: string, fallbackKind = 'Pipeline'): WorkflowDoc {
    const raw = parseJsonText(text);
    if (!isObject(raw)) { throw new Error('The pipeline JSON must be an object'); }
    if (isAdfPipeline(raw)) { raw.definition = fromAdfPipeline(raw).definition; }
    const def = isObject(raw.definition) ? raw.definition : isObject(raw.actions) || isObject(raw.triggers) ? raw : undefined;
    if (!def) { throw new Error('No pipeline definition found — paste the ADF pipeline JSON ({ "name": …, "properties": { "activities": … } }) or the builder JSON ({ "definition": … })'); }
    const doc: WorkflowDoc = { definition: clone(def), kind: isObject(raw.definition) && typeof raw.kind === 'string' && raw.kind ? raw.kind : fallbackKind };
    const triggers = triggersOf(doc.definition);
    actionsOf(doc.definition);
    if (Object.keys(triggers).length > 1) { throw new Error(`A pipeline has at most one trigger here (TRG-01) — found ${Object.keys(triggers).join(', ')}`); }
    const bad: string[] = [];
    for (const [n, t] of Object.entries(triggers)) { if (!isObject(t) || typeof t.type !== 'string') { bad.push(`trigger "${n}"`); } }
    const checkActions = (acts: unknown) => {
        if (!isObject(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObject(a) || typeof a.type !== 'string') { bad.push(`activity "${n}"`); continue; }
            for (const [, child] of childContainers(n, a)) { checkActions(child); }
        }
    };
    checkActions(doc.definition.actions);
    if (bad.length) { throw new Error(`Every trigger and activity needs a "type" — missing in ${bad.slice(0, 5).join(', ')}`); }
    const dup = duplicateNames(doc.definition);
    if (dup.length) { throw new Error(`Names must be unique across the pipeline — used twice: ${dup.slice(0, 5).join(', ')}`); }
    return doc;
}

/**
 * Pasted action text → named definitions: one definition ({ "type": … }, named by `name`), actions
 * by name ({ "A": { "type": … }, "B": … }), or a designer code-view copy without the outer braces.
 */
export function parseNodesText(text: string, name?: string): Array<{ name: string; definition: JsonObject }> {
    const t = text.trim();
    let raw: unknown;
    try { raw = JSON.parse(t); } catch (e) {
        try { raw = JSON.parse(`{${t.replace(/,\s*$/, '')}}`); } catch { throw new Error(`Not valid JSON: ${(e as Error).message}`); }
    }
    if (!isObject(raw)) { throw new Error('Paste an action object'); }
    if (typeof raw.type === 'string') {
        if (!name?.trim()) { throw new Error('Give the action a name (or paste it as { "Name": { "type": … } })'); }
        return [{ name: name.trim(), definition: raw }];
    }
    const out = Object.entries(raw).filter((e): e is [string, JsonObject] => isObject(e[1]) && typeof e[1].type === 'string').map(([n, d]) => ({ name: n, definition: d }));
    if (!out.length || out.length !== Object.keys(raw).length) { throw new Error('Paste one action ({ "type": … }) or actions by name ({ "Name": { "type": … } })'); }
    return out;
}

/** Default container for the next step: the top level of the pipeline (ADF has no Try scope). */
export function defaultCursor(_doc: WorkflowDoc): string {
    return ROOT;
}

// ── Scanning helpers (used for the report, validation and recommendation post-processing) ──

export function collectStrings(v: unknown, out: string[] = []): string[] {
    if (typeof v === 'string') { out.push(v); }
    else if (Array.isArray(v)) { for (const x of v) { collectStrings(x, out); } }
    else if (isObject(v)) { for (const [k, x] of Object.entries(v)) { out.push(k); collectStrings(x, out); } }
    return out;
}

export function findTodos(v: unknown): string[] {
    const set = new Set<string>();
    for (const s of collectStrings(v)) {
        for (const m of s.matchAll(/<TODO:[^>]*>/g)) { set.add(m[0]); }
    }
    return Array.from(set);
}

/** Global parameters the pipeline reads (`pipeline().globalParameters.<name>`): the per-environment values of the factory. */
export function findAppSettings(v: unknown): string[] {
    const set = new Set<string>();
    for (const s of collectStrings(v)) {
        for (const m of s.matchAll(/pipeline\(\)\.globalParameters\.([A-Za-z_][\w]*)/gi)) { set.add(m[1]); }
    }
    return Array.from(set);
}

/**
 * Linked services and datasets the pipeline references ({ referenceName, type: 'LinkedServiceReference' |
 * 'DatasetReference' }): linked services by name, datasets as "dataset:<name>".
 */
export function findConnections(v: unknown): string[] {
    const set = new Set<string>();
    const visit = (x: unknown) => {
        if (Array.isArray(x)) { x.forEach(visit); return; }
        if (!isObject(x)) { return; }
        if (typeof x.referenceName === 'string' && !x.referenceName.startsWith('<TODO')) {
            if (x.type === 'LinkedServiceReference') { set.add(x.referenceName); }
            else if (x.type === 'DatasetReference') { set.add(`dataset:${x.referenceName}`); }
        }
        for (const y of Object.values(x)) { visit(y); }
    };
    visit(v);
    return Array.from(set);
}

const VARIABLE_WRITERS = new Set(['setvariable', 'appendvariable']);

/** Variables an activity (and everything nested in it) writes. */
export function writtenVariables(action: unknown): string[] {
    const out = new Set<string>();
    const visit = (a: unknown) => {
        if (!isObject(a)) { return; }
        if (VARIABLE_WRITERS.has(String(a.type ?? '').toLowerCase()) && isObject(a.typeProperties) && typeof a.typeProperties.variableName === 'string') { out.add(a.typeProperties.variableName); }
        for (const k of ['actions', 'else', 'cases', 'default']) {
            const c = a[k];
            if (!isObject(c)) { continue; }
            if (k === 'actions') { for (const x of Object.values(c)) { visit(x); } }
            else if (k === 'cases') { for (const cs of Object.values(c)) { if (isObject(cs)) { for (const x of Object.values(isObject(cs.actions) ? cs.actions : {})) { visit(x); } } } }
            else if (isObject(c.actions)) { for (const x of Object.values(c.actions)) { visit(x); } }
        }
    };
    visit(action);
    return [...out];
}

/** Expressions whose result is true or false. */
const BOOLEAN = /^@(?:bool|equals|not|and|or|greater|greaterOrEquals|less|lessOrEquals|contains|empty|startswith|endswith)\(/i;
const ARRAY = /^@(?:array|createArray|split|union|intersection|skip|take|range)\(/i;

/**
 * The variable a Set variable / Append variable activity writes and the pipeline does not declare, with the type its
 * value shows (Azure Data Factory has String, Boolean and Array). Undefined when it is declared, open or the return value.
 */
export function undeclaredVariable(doc: WorkflowDoc, definition: JsonObject): { name: string; type: 'String' | 'Boolean' | 'Array' } | undefined {
    const tp = isObject(definition.typeProperties) ? definition.typeProperties : {};
    const name = tp.variableName;
    const type = String(definition.type ?? '').toLowerCase();
    if (!VARIABLE_WRITERS.has(type) || typeof name !== 'string' || !/^[A-Za-z_][\w -]*$/.test(name) || /^pipelineReturnValue$/i.test(name)) { return undefined; }
    const vars = isObject(doc.definition.variables) ? doc.definition.variables : {};
    if (Object.keys(vars).some(v => v.toLowerCase() === name.toLowerCase())) { return undefined; }
    const v = tp.value;
    if (type === 'appendvariable' || Array.isArray(v) || (typeof v === 'string' && ARRAY.test(v))) { return { name, type: 'Array' }; }
    return { name, type: typeof v === 'boolean' || (typeof v === 'string' && BOOLEAN.test(v)) ? 'Boolean' : 'String' };
}

/** The declared name of a variable the activity writes with other capitals ("businesskey" for BusinessKey), so that one name is used throughout. */
export function sameVariable(doc: WorkflowDoc, definition: JsonObject): string | undefined {
    const name = isObject(definition.typeProperties) ? definition.typeProperties.variableName : undefined;
    const vars = isObject(doc.definition.variables) ? Object.keys(doc.definition.variables) : [];
    if (!VARIABLE_WRITERS.has(String(definition.type ?? '').toLowerCase()) || typeof name !== 'string' || vars.includes(name)) { return undefined; }
    return vars.find(v => v.toLowerCase() === name.toLowerCase());
}

/** Declares that variable at the pipeline (standard.variables). Returns what was added. */
export function declareVariable(doc: WorkflowDoc, definition: JsonObject): { name: string; type: string } | undefined {
    const v = undeclaredVariable(doc, definition);
    if (!v) { return undefined; }
    if (!isObject(doc.definition.variables)) { doc.definition.variables = {}; }
    (doc.definition.variables as JsonObject)[v.name] = { type: v.type };
    return v;
}
