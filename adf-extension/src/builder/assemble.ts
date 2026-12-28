/**
 * Catalog slot filling: a trigger / action is built from its catalog entry instead of being written
 * by the model. The structure — type, kind, operation identity and where each value goes — comes
 * from the skills; the model gives only VALUES ("parameters" and "settings").
 *
 * Safety rules (the catalog codeViews hold real values from reference projects):
 *  - codeView values are never copied, except the operation identity (type, kind, serviceProviderId,
 *    operationId) that is the same for every use of the entry.
 *  - An entry is assemblable only when every leaf of its codeView is explained by a parameter, an
 *    applicable setting, the operation identity or the connection. Any other entry is written by
 *    the model as before (free-form) and checked against the catalog afterwards.
 *  - A required parameter without a value becomes "<TODO:name>" — never a sample, never a guess.
 *
 * Pure logic (no vscode import).
 */
import type { CatalogEntry, SkillsLibrary } from '../skills/skillsLibrary';
import { type Json, type JsonObject, ROOT, ancestorsOf, clone, collectStrings, isObject, isContainerType, walkActions, triggersOf } from './workflowModel';

export interface Slot {
    /** Parameter name as the catalog gives it ("method", "variables[].name"). */
    name: string;
    /** Where the value goes ("inputs.method", "inputs.variables[].name"). */
    path: string;
    type?: string;
    required: boolean;
    allowed?: unknown[];
    default?: unknown;
    projectStandard?: string;
    example?: unknown;
    description?: string;
    /** What the catalog codeView shows at this path — a value from a reference project, never copied. */
    sample?: unknown;
    /** Fields of each item when the value is a list of objects inside a list item. */
    itemFields?: Slot[];
}

export interface SettingSlot {
    id: string;
    /** Where the setting goes ("inputs.retryPolicy", "runtimeConfiguration.concurrency.runs"). */
    path: string;
    /** Named shapes of the setting (catalog `json.shapes`). */
    shapes?: Record<string, unknown>;
    /** The entry's project default for it (human text from the catalog). */
    projectDefault?: string;
    /** The catalog's reference shape uses this setting; the name of the shape it matches, or '' when none does. */
    reference?: string;
    /**
     * The shape that IS the project default — only when the default is one exact value, with no
     * condition ("@triggerOutputs()?['body']" → perMessage). Applied when the answer does not mention
     * the setting; a shape is a generic catalog value, never a reference-project sample.
     */
    defaultShape?: string;
}

export interface ArraySlot {
    /** Name the model uses for the list ("variables"). */
    root: string;
    /** Where the list goes ("inputs.variables"). */
    path: string;
    fields: Slot[];
}

export interface AssemblyPlan {
    entryId: string;
    entryKind: string;
    type: string;
    kind?: string;
    /** Leaves fixed by the entry for every use (operation identity). */
    identity: Array<{ path: string; value: Json }>;
    /** Where the connection name goes, its catalog default and the provider it is for. */
    connection?: { path: string; defaultKey: string; serviceProviderId?: string; managed?: boolean };
    slots: Slot[];
    arrays: ArraySlot[];
    settings: SettingSlot[];
    /** Top-level objects the shape always has (e.g. "inputs"). */
    objects: string[];
}

export interface SlotAnswer {
    parameters?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    connection?: string;
}

export interface AssembleResult {
    definition: JsonObject;
    warnings: string[];
    /** Parameter names that got a value from the answer. */
    filled: string[];
    /** Required parameters left as <TODO:…>. */
    missing: string[];
    /** Settings set to their project default because the answer did not mention them ("splitOn = perMessage"). */
    defaults: string[];
}

/** Children of containers and wiring: never part of a catalog shape that is copied. */
const STRUCTURAL_ROOTS = ['runAfter', 'actions', 'else', 'cases', 'default'];
const SEGMENT = /^[A-Za-z_$][\w$-]*(\[\])?$/;
const SP_CONFIG = 'inputs.serviceProviderConfiguration';
const MANAGED_REF = 'inputs.host.connection.referenceName';

const isExpression = (v: unknown) => typeof v === 'string' && /^\s*@/.test(v);
const isTodo = (v: unknown) => typeof v === 'string' && /<TODO:[^>]*>/.test(v);
const isProtected = (v: unknown) => typeof v === 'string' && /\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):/.test(v);
const isOpen = (v: unknown) => isExpression(v) || isTodo(v) || isProtected(v);

function validPath(p: string): boolean {
    const segs = p.split('.');
    return segs.length > 0 && segs.every(s => SEGMENT.test(s)) && segs.filter(s => s.endsWith('[]')).length <= 2 && !segs[segs.length - 1].endsWith('[]');
}

/** Every leaf of a JSON value as a path ("inputs.variables[].name"); arrays of objects are walked with []. */
export function leafPaths(v: unknown, prefix = '', out: Array<{ path: string; value: unknown }> = []): Array<{ path: string; value: unknown }> {
    if (isObject(v)) {
        const keys = Object.keys(v);
        if (!keys.length && prefix) { out.push({ path: prefix, value: v }); }
        for (const k of keys) { leafPaths(v[k], prefix ? `${prefix}.${k}` : k, out); }
    } else if (Array.isArray(v) && v.length && v.every(isObject)) {
        for (const x of v) { leafPaths(x, `${prefix}[]`, out); }
    } else if (prefix) {
        out.push({ path: prefix, value: v });
    }
    return out;
}

/** The value at a dotted path (no arrays), or undefined. */
export function getAt(obj: unknown, path: string): unknown {
    let cur: unknown = obj;
    for (const seg of path.split('.')) {
        if (!isObject(cur) || !(seg in cur)) { return undefined; }
        cur = cur[seg];
    }
    return cur;
}

/** Sets a value at a dotted path (no arrays), creating objects on the way. */
export function setAt(obj: JsonObject, path: string, value: Json): void {
    const segs = path.split('.');
    let cur: JsonObject = obj;
    for (const seg of segs.slice(0, -1)) {
        if (!isObject(cur[seg])) { cur[seg] = {}; }
        cur = cur[seg] as JsonObject;
    }
    cur[segs[segs.length - 1]] = value;
}

function deepMerge(target: JsonObject, src: JsonObject): void {
    for (const [k, v] of Object.entries(src)) {
        if (isObject(v) && isObject(target[k])) { deepMerge(target[k] as JsonObject, v); }
        else { target[k] = clone(v); }
    }
}

const covers = (p: string, leaf: string) => leaf === p || leaf.startsWith(`${p}.`) || leaf.startsWith(`${p}[`);

/** The path a setting writes: the first token of the catalog's `json.path` ("limit (Until)" → "limit"). */
export function settingPath(entry: CatalogEntry | undefined): string | undefined {
    const raw = isObject(entry?.json) ? (entry!.json as JsonObject).path : undefined;
    if (typeof raw !== 'string') { return undefined; }
    const first = raw.trim().split(/[\s(+]/)[0];
    return first && validPath(first) ? first : undefined;
}

/** The part of a setting path that a codeView leaf is covered by (runtimeConfiguration.x.y → runtimeConfiguration.x). */
function settingCover(path: string): string {
    const segs = path.split('.');
    return segs[0] === 'runtimeConfiguration' && segs.length > 2 ? segs.slice(0, 2).join('.') : path;
}

function codeViewValue(entry: CatalogEntry): JsonObject | undefined {
    const cv = entry.codeView;
    if (isObject(cv)) {
        if (typeof cv.type === 'string') { return cv; }
        const keys = Object.keys(cv);
        const shapes = keys.map(k => cv[k]).filter((v): v is JsonObject => isObject(v) && typeof v.type === 'string');
        // One named shape; or several of one type (Scope-Try / Scope-Catch): the first one stands for the type.
        if (shapes.length === keys.length && keys.length > 0 && shapes.every(v => String(v.type).toLowerCase() === String(shapes[0].type).toLowerCase())) { return shapes[0]; }
    }
    return undefined;
}

/**
 * The shape of a connector operation the catalog documents without a codeView: its identity
 * (provider id, operation id) is in `about`, the rest is the same for every built-in service
 * provider operation. Nothing is taken from a sample — there is none.
 */
function derivedShape(entry: CatalogEntry): JsonObject | undefined {
    if (entry.kind !== 'connectorOperation' || !isObject(entry.about)) { return undefined; }
    const a = entry.about as JsonObject;
    if (a.type !== 'ServiceProvider' || typeof a.serviceProviderId !== 'string' || typeof a.operationId !== 'string') { return undefined; }
    const key = a.serviceProviderId.split('/').filter(Boolean).pop() ?? 'connection';
    return { type: 'ServiceProvider', inputs: { parameters: {}, serviceProviderConfiguration: { connectionName: key, operationId: a.operationId, serviceProviderId: a.serviceProviderId } } };
}

/** The shape an entry is assembled from: its codeView, else the one derived from `about`. */
function shapeOf(entry: CatalogEntry): { cv: JsonObject; derived: boolean } | undefined {
    const cv = codeViewValue(entry);
    if (cv) { return { cv, derived: false }; }
    const d = derivedShape(entry);
    return d ? { cv: d, derived: true } : undefined;
}

/** Where a parameter's value goes: its catalog path, else — for a service provider operation — inputs.parameters.<name>. */
function paramPath(p: Record<string, unknown>, cv: JsonObject): string {
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    const path = typeof p.path === 'string' ? p.path.trim() : '';
    if (path) { return path; }
    return name && String(cv.type).toLowerCase() === 'serviceprovider' && /^[A-Za-z_$][\w$-]*$/.test(name) ? `inputs.parameters.${name}` : '';
}

function sampleAt(cv: JsonObject, path: string): unknown {
    const [head, tail] = splitAtList(path);
    if (tail === undefined) { return getAt(cv, path); }
    const list = getAt(cv, head);
    return Array.isArray(list) && isObject(list[0]) ? sampleAt(list[0], tail) : undefined;
}

/** "inputs.variables[].name" → ["inputs.variables", "name"]; the second part keeps a list inside the list ("b[].c"). */
function splitAtList(path: string): [string, string | undefined] {
    const i = path.indexOf('[].');
    return i < 0 ? [path, undefined] : [path.slice(0, i), path.slice(i + 3)];
}

const planCache = new WeakMap<SkillsLibrary, Map<string, AssemblyPlan | string>>();

const nameCache = new WeakMap<SkillsLibrary, Map<string, Set<string>>>();

/** The names an entry gives its values: its parameters, its settings and every property of its shape, in lower case. */
export function valueNames(lib: SkillsLibrary, entryId: string): Set<string> {
    let cache = nameCache.get(lib);
    if (!cache) { cache = new Map(); nameCache.set(lib, cache); }
    const hit = cache.get(entryId);
    if (hit) { return hit; }
    const names = new Set<string>();
    const add = (path: unknown) => { for (const s of typeof path === 'string' ? path.split('.') : []) { names.add(s.replace(/\[\]$/, '').trim().toLowerCase()); } };
    const entry = lib.getEntry(entryId);
    for (const p of Array.isArray(entry?.parameters) ? entry.parameters : []) { add(p.name); add(p.path); }
    for (const id of entry?.settings?.applicable ?? []) { add(id.replace(/^setting\./, '')); add(settingPath(lib.getEntry(id))); }
    const shape = entry && shapeOf(entry);
    for (const l of shape ? leafPaths(shape.cv) : []) { add(l.path); }
    cache.set(entryId, names);
    return names;
}

const parameterCache = new WeakMap<SkillsLibrary, Set<string>>();

/** Every parameter name of the catalog's triggers and actions, in lower case. */
export function catalogParameters(lib: SkillsLibrary): Set<string> {
    let all = parameterCache.get(lib);
    if (!all) {
        all = new Set(lib.entriesOfKind('trigger', 'action', 'connectorOperation').flatMap(e => (Array.isArray(e.parameters) ? e.parameters : [])
            .map(p => (typeof p.name === 'string' ? p.name.trim().split('.').pop()!.replace(/\[\]$/, '').toLowerCase() : '')).filter(Boolean)));
        parameterCache.set(lib, all);
    }
    return all;
}

/**
 * How to assemble a catalog entry from values, or why it cannot be (a string): the entry is not a
 * trigger / action, has no codeView or parameters, or its codeView has a leaf nothing explains.
 */
export function assemblyPlan(lib: SkillsLibrary, entryId: string): AssemblyPlan | string {
    let cache = planCache.get(lib);
    if (!cache) { cache = new Map(); planCache.set(lib, cache); }
    const hit = cache.get(entryId);
    if (hit !== undefined) { return hit; }
    const plan = computePlan(lib, entryId);
    cache.set(entryId, plan);
    return plan;
}

function computePlan(lib: SkillsLibrary, entryId: string): AssemblyPlan | string {
    const entry = lib.getEntry(entryId);
    if (!entry) { return 'not in the catalog'; }
    if (!['trigger', 'action', 'connectorOperation'].includes(entry.kind)) { return `${entry.kind} entries are not built from parameters`; }
    const shape = shapeOf(entry);
    if (!shape) { return 'no codeView shape'; }
    const cv = shape.cv;
    const params = Array.isArray(entry.parameters) ? entry.parameters : [];
    if (!params.length) { return 'no parameters in the catalog'; }
    const slots: Slot[] = [];
    const arrays = new Map<string, ArraySlot>();
    for (const p of params) {
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        const path = paramPath(p, cv);
        const root = path.split('.')[0];
        // Switch cases carry values of their own (case names and literals): written by the model.
        if (root === 'cases') { return `parameter "${name}" holds the switch cases`; }
        // A container's children (actions, else, default) come as later steps — not values.
        if (STRUCTURAL_ROOTS.includes(root)) { continue; }
        if (!name || !path || !validPath(path)) { return `parameter "${name || '?'}" has no usable path`; }
        const slot: Slot = {
            name, path, required: p.required === true,
            ...(typeof p.type === 'string' ? { type: p.type } : {}),
            ...(Array.isArray(p.allowed) && p.allowed.length ? { allowed: p.allowed } : {}),
            ...(p.default !== undefined ? { default: p.default } : {}),
            ...(typeof p.projectStandard === 'string' ? { projectStandard: p.projectStandard } : {}),
            ...(p.example !== undefined ? { example: p.example } : {}),
            ...(typeof p.description === 'string' ? { description: p.description } : {}),
        };
        const sample = sampleAt(cv, path);
        if (sample !== undefined) { slot.sample = sample; }
        if (path.includes('[]')) {
            const [head, field] = splitAtList(path) as [string, string];
            const root = head.split('.').pop()!;
            const arr = arrays.get(head) ?? { root, path: head, fields: [] };
            const [list, inner] = splitAtList(field);
            if (inner === undefined) {
                arr.fields.push({ ...slot, name: field });
            } else {
                // A list inside each item: one field that takes a list of objects, with its own fields.
                let f = arr.fields.find(x => x.name === list);
                if (!f) { f = { name: list, path: `${head}[].${list}`, type: 'array of objects', required: false, itemFields: [] }; arr.fields.push(f); }
                f.required = f.required || slot.required;
                (f.itemFields ??= []).push({ ...slot, name: inner });
            }
            arrays.set(head, arr);
        } else {
            slots.push(slot);
        }
    }
    const settings: SettingSlot[] = [];
    const defaults = entry.settings?.projectDefaults ?? {};
    for (const id of entry.settings?.applicable ?? []) {
        if (id === 'setting.runAfter') { continue; }
        const se = lib.getEntry(id);
        const sp = settingPath(se);
        if (!sp || STRUCTURAL_ROOTS.includes(sp.split('.')[0])) { continue; }
        const short = id.replace(/^setting\./, '').split('.')[0];
        const shapes = isObject((se!.json as JsonObject | undefined)?.shapes) ? (se!.json as JsonObject).shapes as Record<string, unknown> : undefined;
        const pd = defaults[short] ?? defaults[id];
        const slot: SettingSlot = { id, path: sp, ...(shapes ? { shapes } : {}), ...(typeof pd === 'string' ? { projectDefault: pd } : {}) };
        const cover = settingCover(sp);
        if (leafPaths(cv).some(l => covers(cover, l.path))) {
            const ref = Object.entries(shapes ?? {}).find(([, v]) => isObject(v) && jsonEq(getAt(shapeRoot(v, sp), cover), getAt(cv, cover)));
            slot.reference = ref ? ref[0] : '';
        }
        if (typeof pd === 'string' && shapes) {
            const exact = Object.entries(shapes).filter(([, v]) => {
                const at = isObject(v) ? getAt(shapeRoot(v, sp), sp) : undefined;
                return (typeof at === 'string' || typeof at === 'number') && String(at).trim() === pd.trim();
            });
            if (exact.length === 1) { slot.defaultShape = exact[0][0]; }
        }
        settings.push(slot);
    }
    const identity: AssemblyPlan['identity'] = [];
    let connection: AssemblyPlan['connection'];
    const spc = getAt(cv, SP_CONFIG);
    if (isObject(spc)) {
        for (const k of ['operationId', 'serviceProviderId']) {
            if (typeof spc[k] === 'string') { identity.push({ path: `${SP_CONFIG}.${k}`, value: spc[k] as string }); }
        }
        if (typeof spc.connectionName === 'string') {
            connection = { path: `${SP_CONFIG}.connectionName`, defaultKey: spc.connectionName, ...(typeof spc.serviceProviderId === 'string' ? { serviceProviderId: spc.serviceProviderId } : {}) };
        }
    }
    const managedRef = getAt(cv, MANAGED_REF);
    if (typeof managedRef === 'string') { connection = { path: MANAGED_REF, defaultKey: managedRef, managed: true }; }

    const covered = [...slots.map(s => s.path), ...[...arrays.values()].flatMap(a => a.fields.map(f => `${a.path}[].${f.name}`)), ...settings.map(s => settingCover(s.path))];
    const identityPaths = new Set(identity.map(i => i.path));
    for (const leaf of leafPaths(cv)) {
        const p = leaf.path;
        if (p === 'type' || p === 'kind' || identityPaths.has(p) || p === connection?.path) { continue; }
        if (STRUCTURAL_ROOTS.some(r => covers(r, p))) { continue; }
        if (covered.some(c => covers(c, p))) { continue; }
        if (isObject(leaf.value) && !Object.keys(leaf.value).length) { continue; }
        // An empty string in a sample ("triggerCondition": "") holds no value to account for.
        if (leaf.value === '') { continue; }
        return `codeView value at ${p} is not described by a parameter or setting`;
    }
    const objects = ['typeProperties', 'inputs', 'policy'].filter(k => isObject(cv[k]));
    return {
        entryId: entry.id,
        entryKind: entry.kind,
        type: cv.type as string,
        ...(typeof cv.kind === 'string' ? { kind: cv.kind } : {}),
        identity,
        ...(connection ? { connection } : {}),
        slots,
        arrays: [...arrays.values()],
        settings,
        objects,
    };
}

/** The entry as the model sees it in slot mode: what to give values for — no codeView (its values are samples). */
export function slotEntryForPrompt(lib: SkillsLibrary, plan: AssemblyPlan): Record<string, unknown> {
    const e = lib.getEntry(plan.entryId);
    const param = (s: Slot): Record<string, unknown> => {
        const o: Record<string, unknown> = { name: s.name, type: s.type ?? 'any', required: s.required };
        if (s.allowed) { o.allowed = s.allowed; }
        if (s.default !== undefined) { o.default = s.default; }
        if (s.projectStandard) { o.projectStandard = s.projectStandard; }
        if (s.example !== undefined) { o.example = s.example; }
        if (s.description) { o.description = s.description; }
        if (s.itemFields) { o.itemFields = s.itemFields.map(param); }
        return o;
    };
    return {
        id: plan.entryId,
        kind: plan.entryKind,
        title: e?.title,
        tier: e?.verification?.tier ?? 'unknown',
        ...(e?.verification?.verifyBeforeUse ? { verifyBeforeUse: true } : {}),
        ...(e?.summary ? { summary: e.summary } : {}),
        answerWith: 'parameters',
        type: plan.type,
        parameters: [
            ...plan.slots.map(param),
            ...plan.arrays.map(a => ({ name: a.root, type: 'array of objects', required: a.fields.some(f => f.required), itemFields: a.fields.map(param) })),
        ],
        ...(plan.settings.length ? {
            settings: plan.settings.map(s => ({
                path: s.path,
                ...(s.shapes ? { shapes: shapeValues(s) } : {}),
                ...(s.projectDefault ? { projectDefault: s.projectDefault } : {}),
                // Which settings the reference uses — not its values, which are a project's choices.
                ...(s.reference !== undefined ? { usedByReference: true } : {}),
                ...(s.defaultShape ? { appliedWhenOmitted: s.defaultShape } : {}),
            })),
        } : {}),
        ...(plan.connection ? { connection: plan.connection.defaultKey } : {}),
        ...(e?.standards?.length ? { standards: e.standards } : {}),
    };
}

function normName(s: string): string { return s.toLowerCase().replace(/[^a-z0-9]/g, ''); }

/** Coerces a model value to the parameter's type where that is unambiguous; reports what does not fit. */
function fitValue(slot: Slot, value: unknown, entryId: string, warnings: string[]): Json {
    let v = value as Json;
    if (isOpen(v)) { return v; }
    const t = (slot.type ?? '').toLowerCase();
    if (typeof v === 'string' && /^integer|^number|^float/.test(t) && /^-?\d+(\.\d+)?$/.test(v.trim())) { v = Number(v.trim()); }
    if (typeof v === 'string' && /^boolean/.test(t) && /^(true|false)$/i.test(v.trim())) { v = v.trim().toLowerCase() === 'true'; }
    if (slot.allowed && (typeof v === 'string' || typeof v === 'number')) {
        const exact = slot.allowed.find(a => a === v);
        const loose = exact === undefined && typeof v === 'string' ? slot.allowed.find(a => typeof a === 'string' && a.toLowerCase() === (v as string).toLowerCase()) : undefined;
        if (loose !== undefined) { v = loose as Json; }
        else if (exact === undefined) { warnings.push(`${slot.name} = ${JSON.stringify(v)} is not one of ${slot.allowed.map(a => JSON.stringify(a)).join(', ')} (catalog ${entryId})`); }
    }
    if (/^(integer|number|float)$/.test(t) && typeof v !== 'number') { warnings.push(`${slot.name} should be a number (catalog ${entryId})`); }
    if (/^boolean$/.test(t) && typeof v !== 'boolean') { warnings.push(`${slot.name} should be true or false (catalog ${entryId})`); }
    return v;
}

const jsonEq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the platform itself calls the data of a trigger or a run (a window, a file name, the run id): the same in every pipeline, so not a sample. */
const PLATFORM_VALUE = /^@\{?\s*(?:trigger\(\)\.(?:scheduledTime|startTime|outputs\.(?:windowStartTime|windowEndTime|body\.(?:fileName|folderPath)))|triggerBody\(\)\.(?:fileName|folderPath)|pipeline\(\)\.(?:RunId|Pipeline|DataFactory|TriggerName|TriggerId|TriggerTime|TriggerType|GroupId))\s*\}?$/i;

/** True when a catalog sample value is specific enough that seeing it again means it was copied. */
export function distinctiveSample(v: unknown): boolean {
    if (typeof v === 'string') {
        if (isTodo(v) || /^<[^<>]+>$/.test(v.trim())) { return false; }
        const t = v.trim();
        if (t.length < 8 || !/[A-Za-z]/.test(t)) { return false; }
        // Generic expressions every workflow uses are not samples.
        if (/^@\{?\s*(triggerBody|triggerOutputs|trigger|workflow|utcNow|guid|item|items)\(\)[^a-z]*\}?$/i.test(t)) { return false; }
        if (PLATFORM_VALUE.test(t)) { return false; }
        if (/^(application|text)\/[\w.+-]+$/i.test(t)) { return false; }
        return true;
    }
    if (isObject(v) || Array.isArray(v)) { return collectStrings(v).some(distinctiveSample) && JSON.stringify(v).length >= 20; }
    return false;
}

/** A sample value the catalog shows that is not also the documented default, standard, example or allowed value. */
function isPureSample(slot: Slot): boolean {
    const s = slot.sample;
    if (s === undefined || !distinctiveSample(s)) { return false; }
    if (slot.default !== undefined && jsonEq(slot.default, s)) { return false; }
    if (slot.example !== undefined && jsonEq(slot.example, s)) { return false; }
    if (slot.allowed?.some(a => jsonEq(a, s))) { return false; }
    if (typeof s === 'string' && slot.projectStandard && slot.projectStandard.includes(s)) { return false; }
    return true;
}

/** A setting shape as a fragment of the definition: root fragments as they are, value shapes put at the setting path. */
function shapeRoot(shape: unknown, path: string): JsonObject {
    const root = path.split('.')[0];
    if (isObject(shape) && Object.keys(shape).length === 1 && root in shape && root !== 'inputs') { return shape; }
    const out: JsonObject = {};
    setAt(out, path, clone(shape as Json));
    return out;
}

/**
 * Puts a setting's value at its path. The catalog shows most settings as a fragment of the definition
 * ({"limit": {"timeout": "PT25S"}} for limit.timeout), so an answer may repeat the path, or the end of it, around
 * its value. Only the part that is not there yet is added; otherwise the path would be in the definition twice.
 */
function placeSetting(def: JsonObject, path: string, value: Json): void {
    const segs = path.split('.');
    const from = segs.findIndex((_, i) => getAt(value, segs.slice(i).join('.')) !== undefined);
    if (from < 0) { setAt(def, path, clone(value)); return; }
    // Under "inputs" only the value itself: what stands next to it there are parameters, not this setting.
    if (segs[0] === 'inputs') { setAt(def, path, clone(getAt(value, segs.slice(from).join('.')) as Json)); return; }
    const own = value as JsonObject;
    const fragment: JsonObject = {};
    if (from === 0) { fragment[segs[0]] = own[segs[0]]; } else { setAt(fragment, segs.slice(0, from).join('.'), own); }
    deepMerge(def, fragment);
}

/** A setting's shapes as the values that go at its path; a shape that sets more than that path stays a fragment. */
function shapeValues(s: SettingSlot): Record<string, unknown> {
    return Object.fromEntries(Object.entries(s.shapes ?? {}).map(([name, shape]) => {
        const root = isObject(shape) ? shapeRoot(shape, s.path) : undefined;
        const at = root && leafPaths(root).every(l => covers(s.path, l.path)) ? getAt(root, s.path) : undefined;
        return [name, at ?? shape];
    }));
}

/** Puts a named shape of a setting into the definition; false when the shape means "leave it out". */
function applyShape(def: JsonObject, s: SettingSlot, shapeName: string): boolean {
    const shape = s.shapes?.[shapeName];
    if (shape === undefined || typeof shape === 'string') { return false; }
    deepMerge(def, shapeRoot(shape, s.path));
    return true;
}

/**
 * User properties belong to every activity, whatever its entry lists: without a place for them the model could only
 * report that "the catalog shape cannot hold" what the LLD asks for.
 */
const USER_PROPERTIES: SettingSlot = { id: 'setting.userProperties', path: 'userProperties' };

/** User properties as Azure Data Factory stores them, from names and values ({"Table": "@…"}) or the list itself. */
export function userPropertyList(v: unknown): JsonObject[] | undefined {
    if (isObject(v) && Object.keys(v).length === 1 && isObject(v.userProperties)) { return userPropertyList(v.userProperties); }
    if (isObject(v) && Object.keys(v).length === 1 && Array.isArray(v.userProperties)) { return userPropertyList(v.userProperties); }
    const list = Array.isArray(v) ? v : isObject(v) ? Object.entries(v).map(([name, value]) => ({ name, value })) : [];
    const ok = list.filter((p): p is JsonObject => isObject(p) && typeof p.name === 'string' && !!p.name.trim() && p.value !== undefined && p.value !== null).map(p => ({ name: p.name, value: p.value }));
    return ok.length && ok.length === list.length ? ok : undefined;
}

/** The parts of an activity's policy: an answer may give one of them on its own ("retry": 3). */
const POLICY_PARTS = ['timeout', 'retry', 'retryIntervalInSeconds', 'secureInput', 'secureOutput'];

/**
 * The answer with every value where its entry has a place for it. In Azure Data Factory the policy of an activity is
 * one parameter that holds an object, and user properties are a setting; an answer may give "policy" as a setting,
 * "policy.retry" or "retry" alone, or the object with its own name around it. Without this the value would be left
 * out and the activity would get <TODO:policy>.
 */
function placedAnswer(plan: AssemblyPlan, answer: SlotAnswer): { params: Record<string, unknown>; settings: Record<string, unknown> } {
    const params = { ...(isObject(answer.parameters) ? answer.parameters as Record<string, unknown> : {}) };
    const settings = { ...(isObject(answer.settings) ? answer.settings as Record<string, unknown> : {}) };
    const own = new Set([...plan.slots, ...plan.settings].flatMap(s => ['name' in s ? s.name : s.id, s.path, s.path.split('.').pop() ?? s.path]).map(normName));
    for (const slot of plan.slots.filter(s => s.path === 'policy' && s.name === s.path && !plan.settings.some(x => x.path.startsWith('policy')))) {
        const parts: Record<string, unknown> = {};
        for (const from of [settings, params]) {
            for (const [k, v] of Object.entries(from)) {
                const part = POLICY_PARTS.find(p => normName(k) === normName(`${slot.name}.${p}`) || (normName(k) === normName(p) && !own.has(normName(p))));
                if (part) { parts[part] = isObject(v) && part in v ? v[part] : v; delete from[k]; }
                else if (from === settings && normName(k) === normName(slot.name)) {
                    if (isObject(v)) { Object.assign(parts, isObject(v[slot.name]) ? v[slot.name] : v); } else { params[slot.name] ??= v; }
                    delete from[k];
                }
            }
        }
        const given = params[slot.name];
        const whole = isObject(given) && Object.keys(given).length === 1 && isObject(given[slot.name]) ? given[slot.name] : given;
        if (Object.keys(parts).length && (whole === undefined || isObject(whole))) { params[slot.name] = { ...parts, ...(whole as JsonObject | undefined) }; }
        else if (whole !== given) { params[slot.name] = whole; }
    }
    const props = Object.keys(params).find(k => normName(k) === 'userproperties');
    if (props && !own.has('userproperties')) { settings.userProperties ??= params[props]; delete params[props]; }
    return { params, settings };
}

const settingName = (s: SettingSlot) => s.id.replace(/^setting\./, '');

function resolveSetting(plan: AssemblyPlan, key: string): SettingSlot | undefined {
    const k = key.trim();
    const n = normName(k);
    const hit = plan.settings.find(s => s.path === k || s.id === k)
        ?? plan.settings.find(s => normName(s.id.replace(/^setting\./, '')) === n || normName(s.path.split('.').pop() ?? '') === n || normName(s.path) === n);
    if (hit) { return hit; }
    // The short name the catalog's project defaults use ("concurrency" for setting.concurrency.trigger), when only one setting has it.
    const short = plan.settings.filter(s => normName(s.id.replace(/^setting\./, '').split('.')[0]) === n);
    if (short.length === 1) { return short[0]; }
    return n === 'userproperties' || n === 'settinguserproperties' ? USER_PROPERTIES : undefined;
}

/** The items of a list parameter, from the model's values; without values, one item of TODOs when a field is required. */
function buildItems(root: string, fields: Slot[], value: unknown, entryId: string, warnings: string[], missing: string[]): JsonObject[] {
    const list = isObject(value) ? [value] : value;
    if (!Array.isArray(list) || !list.length) {
        const required = fields.filter(f => f.required);
        if (!required.length) { return []; }
        const item: JsonObject = {};
        for (const f of required) {
            if (f.itemFields) { setAt(item, f.name, buildItems(`${root}[].${f.name}`, f.itemFields, undefined, entryId, warnings, missing)); continue; }
            setAt(item, f.name, `<TODO:${f.name}>`);
            missing.push(`${root}[].${f.name}`);
        }
        return [item];
    }
    return list.slice(0, 50).map(raw => {
        const src = isObject(raw) ? raw : {};
        const item: JsonObject = {};
        const known = new Set<string>();
        for (const f of fields) {
            const top = f.name.split('.')[0];
            const key = Object.keys(src).find(k => k === f.name || normName(k) === normName(f.name));
            known.add(key ?? top);
            let v: unknown = key !== undefined ? src[key] : getAt(src, f.name);
            if (f.itemFields) {
                const inner = buildItems(`${root}[].${f.name}`, f.itemFields, v, entryId, warnings, missing);
                if (inner.length && (v !== undefined || f.required)) { setAt(item, f.name, inner); }
                continue;
            }
            if (v === null || v === undefined) {
                if (f.default !== undefined) { v = clone(f.default); }
                else if (f.required) { missing.push(`${root}[].${f.name}`); v = `<TODO:${f.name}>`; }
                else { continue; }
            }
            setAt(item, f.name, fitValue(f, v, entryId, warnings));
        }
        const extra = Object.keys(src).filter(k => !known.has(k));
        if (extra.length) { warnings.push(`${root}[] field(s) ${extra.join(', ')} are not in catalog ${entryId} — left out`); }
        return item;
    });
}

/**
 * Builds the trigger / action from the model's values. Never copies a codeView value except the
 * operation identity; a required parameter the answer does not give becomes "<TODO:name>".
 * `connectionKeys`: connection names that may be used for this entry (project + catalog default).
 */
export function assemble(plan: AssemblyPlan, answer: SlotAnswer, opts: { connectionKeys?: string[] } = {}): AssembleResult {
    const warnings: string[] = [];
    const filled: string[] = [];
    const missing: string[] = [];
    const defaults: string[] = [];
    /** Settings the answer decided (by setting or by a parameter at the same path). */
    const decided = new Set<string>();
    const def: JsonObject = { type: plan.type };
    if (plan.kind) { def.kind = plan.kind; }
    for (const k of plan.objects) { def[k] = {}; }
    for (const i of plan.identity) { setAt(def, i.path, clone(i.value)); }
    if (plan.connection) {
        const allowed = new Set([plan.connection.defaultKey, ...(opts.connectionKeys ?? [])]);
        const given = typeof answer.connection === 'string' ? answer.connection.trim() : '';
        const key = given && allowed.has(given) ? given : (opts.connectionKeys?.[0] ?? plan.connection.defaultKey);
        if (given && !allowed.has(given)) { warnings.push(`Connection "${given}" is not defined for ${plan.entryId} — "${key}" used`); }
        setAt(def, plan.connection.path, key);
    }
    const { params, settings: givenSettings } = placedAnswer(plan, answer);
    const used = new Set<string>();
    const lookup = (name: string, path: string): unknown => {
        for (const k of [name, path, path.split('.').pop() ?? name]) {
            if (k in params) { used.add(k); return params[k]; }
        }
        const n = normName(name);
        const k2 = Object.keys(params).find(x => normName(x) === n);
        if (k2) { used.add(k2); return params[k2]; }
        return undefined;
    };
    for (const s of plan.slots) {
        let v = lookup(s.name, s.path);
        // A parameter that is also a setting (Http retryPolicy) may be given by the setting's shape name.
        const asSetting = plan.settings.find(x => x.path === s.path);
        if (asSetting && typeof v === 'string' && asSetting.shapes && v.trim() in asSetting.shapes) {
            decided.add(asSetting.id);
            filled.push(s.name);
            if (!applyShape(def, asSetting, v.trim()) && s.required) { warnings.push(`${s.name} "${v.trim()}" leaves it out, but catalog ${plan.entryId} requires it`); }
            continue;
        }
        if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) {
            // Left to the settings below when the answer gives it there.
            if (asSetting && Object.keys(givenSettings).some(k => resolveSetting(plan, k)?.id === asSetting.id)) { continue; }
            // A default the answer did not decide is said (LBO-03): "UTC" may not be the time zone the LLD means.
            if (s.default !== undefined) { v = clone(s.default); if (s.required) { defaults.push(`${s.name} = ${JSON.stringify(s.default)} (catalog default)`); } }
            else if (s.required) { missing.push(s.name); v = `<TODO:${s.name}>`; }
            else { continue; }
        } else {
            filled.push(s.name);
            if (asSetting) { decided.add(asSetting.id); }
            if (isPureSample(s) && jsonEq(v, s.sample)) { warnings.push(`${s.name} is the catalog's sample value (${JSON.stringify(s.sample).slice(0, 60)}) — replace it with the value from the LLD`); }
        }
        setAt(def, s.path, fitValue(s, v, plan.entryId, warnings));
    }
    for (const a of plan.arrays) {
        const list = lookup(a.root, a.path);
        const items = buildItems(a.root, a.fields, list, plan.entryId, warnings, missing);
        if ((Array.isArray(list) && list.length) || isObject(list)) { filled.push(a.root); }
        if (items.length) { setAt(def, a.path, items); }
    }
    const unknown = Object.keys(params).filter(k => !used.has(k));
    if (unknown.length) { warnings.push(`Parameter(s) ${unknown.join(', ')} are not in catalog ${plan.entryId} — left out (add them by hand if the LLD needs them)`); }

    for (const [key, value] of Object.entries(givenSettings)) {
        const s = resolveSetting(plan, key);
        if (!s) { warnings.push(`Setting "${key}" does not apply to ${plan.entryId} — left out`); continue; }
        decided.add(s.id);
        if (value === null || value === undefined) { continue; } // explicitly left out
        if (s.path === USER_PROPERTIES.path) {
            const list = plan.entryKind === 'trigger' ? undefined : userPropertyList(value);
            if (list) { setAt(def, s.path, list); }
            else { warnings.push(plan.entryKind === 'trigger' ? `Setting "${key}" is for activities: a trigger has no user properties — left out` : `Setting "${key}" needs names and values ({"SourceTable": "@…"}) — left out`); }
            continue;
        }
        const shape = typeof value === 'string' && s.shapes && value in s.shapes ? s.shapes[value] : undefined;
        if (typeof shape === 'string') { continue; } // e.g. "omit retryPolicy entirely"
        placeSetting(def, s.path, (shape ?? value) as Json);
    }
    // Settings the answer did not mention: an unconditional project default is applied; one the
    // catalog's reference shape uses is pointed out (it may matter — e.g. concurrency).
    for (const s of plan.settings) {
        if (decided.has(s.id)) { continue; }
        if (s.defaultShape && applyShape(def, s, s.defaultShape)) { defaults.push(`${settingName(s)} = ${s.defaultShape} (project default)`); continue; }
        if (s.reference !== undefined) {
            warnings.push(`Setting ${settingName(s)} is in the catalog's reference shape${s.reference ? ` ("${s.reference}")` : ''} but was not given${s.projectDefault ? ` — project default: ${s.projectDefault}` : ''}`);
        }
    }
    applyInvariants(def);
    return { definition: def, warnings, filled, missing, defaults };
}

/**
 * Extracts slot values (parameters, settings, connection) from a free-form definition
 * according to an AssemblyPlan so that the definition can be deterministically re-assembled.
 */
export function slotsFromDefinition(plan: AssemblyPlan, def: JsonObject): SlotAnswer | undefined {
    if (!isObject(def)) { return undefined; }
    const parameters: Record<string, unknown> = {};
    for (const s of plan.slots) {
        const v = getAt(def, s.path);
        if (v !== undefined) {
            parameters[s.name] = v;
        }
    }
    for (const a of plan.arrays) {
        const list = getAt(def, a.path);
        if (Array.isArray(list)) {
            const items: JsonObject[] = [];
            for (const item of list) {
                if (isObject(item)) {
                    const row: JsonObject = {};
                    for (const f of a.fields) {
                        const val = getAt(item, f.name);
                        if (val !== undefined) { row[f.name] = val as Json; }
                    }
                    items.push(row);
                }
            }
            if (items.length) { parameters[a.root] = items; }
        }
    }
    const settings: Record<string, unknown> = {};
    for (const s of plan.settings) {
        const v = getAt(def, s.path);
        if (v !== undefined) { settings[s.id] = v; }
    }
    if (Array.isArray(def.userProperties) && def.userProperties.length) { settings[USER_PROPERTIES.id] = def.userProperties; }
    let connection: string | undefined;
    if (plan.connection) {
        const c = getAt(def, plan.connection.path);
        if (typeof c === 'string' && c.trim()) { connection = c.trim(); }
    }
    return Object.keys(parameters).length || Object.keys(settings).length || connection
        ? { ...(Object.keys(parameters).length ? { parameters } : {}), ...(Object.keys(settings).length ? { settings } : {}), ...(connection ? { connection } : {}) }
        : undefined;
}

/**
 * What a definition has that `rebuilt` does not: paths that are missing, fewer than before (list items) or
 * hold another value. The parts the catalog decides (type, operation identity, connection), the wiring and
 * empty objects do not count. Empty = the rebuild kept everything.
 */
export function lostInRebuild(plan: AssemblyPlan, original: JsonObject, rebuilt: JsonObject): string[] {
    const own = new Set(['type', 'kind', plan.connection?.path ?? '', ...plan.identity.map(i => i.path)]);
    const count = (def: JsonObject) => {
        const out = new Map<string, string[]>();
        for (const l of leafPaths(def)) {
            if (own.has(l.path) || covers('runAfter', l.path) || (isObject(l.value) && !Object.keys(l.value).length)) { continue; }
            const v = typeof l.value === 'object' ? JSON.stringify(l.value) : String(l.value).trim().toLowerCase();
            out.set(l.path, [...(out.get(l.path) ?? []), v]);
        }
        return out;
    };
    const has = count(rebuilt);
    return [...count(original)].filter(([path, values]) => {
        const kept = [...(has.get(path) ?? [])];
        return values.some(v => {
            const i = kept.indexOf(v);
            if (i < 0) { return true; }
            kept.splice(i, 1);
            return false;
        });
    }).map(([path]) => path);
}

/**
 * A model-written definition built again from its catalog entry, so the type, the operation identity and the
 * connection come from the catalog. Only when nothing is lost: a definition with a property the entry does
 * not describe is what the model must send for such a property, and is kept as written (`lost` names it).
 */
export function rebuildFromDefinition(plan: AssemblyPlan, def: JsonObject, opts: { connectionKeys?: string[] } = {}): { result?: AssembleResult; lost: string[] } {
    if (String(def.type ?? '').toLowerCase() !== plan.type.toLowerCase()) { return { lost: ['type'] }; }
    const changed = plan.identity.filter(i => { const v = getAt(def, i.path); return v !== undefined && v !== i.value; }).map(i => i.path);
    if (changed.length) { return { lost: changed }; }
    const slots = slotsFromDefinition(plan, def);
    if (!slots) { return { lost: [] }; }
    const result = assemble(plan, slots, opts);
    const lost = lostInRebuild(plan, def, result.definition);
    return lost.length ? { lost } : { result, lost };
}

/**
 * Generic Azure Data Factory invariants that hold for every pipeline (not project choices): containers own
 * an "actions" object, an IfCondition its "else" branch, a Switch its "cases" and "default".
 */
export function applyInvariants(def: JsonObject): JsonObject {
    const t = String(def.type ?? '').toLowerCase();
    if (!isContainerType(t)) { return def; }
    if (t === 'switch') {
        if (!isObject(def.cases)) { def.cases = {}; }
        if (!isObject(def.default)) { def.default = { actions: {} }; }
        else if (!isObject((def.default as JsonObject).actions)) { (def.default as JsonObject).actions = {}; }
        return def;
    }
    if (!isObject(def.actions)) { def.actions = {}; }
    if (t === 'ifcondition') {
        if (!isObject(def.else)) { def.else = { actions: {} }; }
        else if (!isObject((def.else as JsonObject).actions)) { (def.else as JsonObject).actions = {}; }
    }
    return def;
}

// ── Checks of any trigger / action against its catalog entry ─────────────────

export interface CatalogFinding { severity: 'error' | 'warning' | 'info'; message: string; rule: string }

/**
 * Compares a definition (written by the model, by hand or assembled) with its catalog entry:
 * operation identity, allowed values, required parameters, values copied from the catalog sample.
 */
export function checkAgainstEntry(lib: SkillsLibrary, entryId: string, def: JsonObject): CatalogFinding[] {
    const out: CatalogFinding[] = [];
    const entry = lib.getEntry(entryId);
    const shape = entry ? shapeOf(entry) : undefined;
    const cv = shape?.cv;
    if (!entry || !cv) { return out; }
    const spcCv = getAt(cv, SP_CONFIG);
    const spcDef = getAt(def, SP_CONFIG);
    if (isObject(spcCv) && isObject(spcDef)) {
        for (const k of ['serviceProviderId', 'operationId']) {
            if (typeof spcCv[k] === 'string' && typeof spcDef[k] === 'string' && spcCv[k] !== spcDef[k]) {
                out.push({ severity: 'warning', message: `${k} "${spcDef[k]}" differs from catalog ${entryId} ("${spcCv[k]}")`, rule: 'CAT-ID' });
            }
        }
    }
    for (const p of Array.isArray(entry.parameters) ? entry.parameters : []) {
        const name = typeof p.name === 'string' ? p.name : '';
        const path = paramPath(p, cv);
        if (!name || !path || !validPath(path) || path.includes('[]')) { continue; }
        const v = getAt(def, path);
        const sample = getAt(cv, path);
        if (v === undefined) {
            // Only paths the catalog shape itself shows are known to be right; Http retryPolicy has its own validator rule.
            if (p.required === true && sample !== undefined) {
                out.push({ severity: 'warning', message: `Required parameter ${name} (${path}) is missing — catalog ${entryId}`, rule: 'CAT-REQ' });
            }
            continue;
        }
        if (Array.isArray(p.allowed) && p.allowed.length && (typeof v === 'string' || typeof v === 'number') && !isOpen(v)
            && !p.allowed.some(a => a === v || (typeof a === 'string' && typeof v === 'string' && a.toLowerCase() === v.toLowerCase()))) {
            out.push({ severity: 'warning', message: `${name} = ${JSON.stringify(v)} is not one of ${p.allowed.map(a => JSON.stringify(a)).join(', ')} — catalog ${entryId}`, rule: 'CAT-ALLOWED' });
        }
        const slot: Slot = { name, path, required: p.required === true, sample, ...(p.default !== undefined ? { default: p.default } : {}), ...(p.example !== undefined ? { example: p.example } : {}), ...(Array.isArray(p.allowed) ? { allowed: p.allowed } : {}), ...(typeof p.projectStandard === 'string' ? { projectStandard: p.projectStandard } : {}) };
        if (isPureSample(slot) && jsonEq(v, sample)) {
            out.push({ severity: 'warning', message: `${name} is the catalog's sample value ${JSON.stringify(sample).slice(0, 60)} (catalog ${entryId}) — use the value from the LLD`, rule: 'CAT-SAMPLE' });
        }
    }
    // A pattern's codeView is a contract (e.g. the Common Logger body): copying it is the point, so it has no
    // reference-project names to flag.
    if (entry.kind === 'pattern') { return out; }
    // Distinctive strings of the sample that turn up anywhere in the definition (names of the reference project).
    const documented = new Set<string>();
    for (const p of Array.isArray(entry.parameters) ? entry.parameters : []) {
        for (const k of ['default', 'example', 'projectStandard', 'allowed']) { for (const s of collectStrings(p[k])) { documented.add(s); } }
    }
    const samples = new Set(leafPaths(cv).filter(l => !STRUCTURAL_ROOTS.some(r => covers(r, l.path)) && l.path !== 'type' && l.path !== 'kind' && !l.path.startsWith(SP_CONFIG))
        .map(l => l.value).filter((x): x is string => typeof x === 'string' && distinctiveSample(x) && !documented.has(x) && !/appsetting\(/i.test(x)));
    const reported = new Set(out.filter(f => f.rule === 'CAT-SAMPLE').map(f => f.message));
    for (const s of collectStrings({ ...def, runAfter: undefined, actions: undefined, else: undefined, cases: undefined, default: undefined })) {
        if (samples.has(s) && ![...reported].some(m => m.includes(JSON.stringify(s).slice(0, 40)))) {
            out.push({ severity: 'warning', message: `"${s.slice(0, 60)}" comes from the catalog sample of ${entryId} (a reference project) — use the value from the LLD`, rule: 'CAT-SAMPLE' });
            samples.delete(s);
        }
    }
    return out;
}

/** The catalog entry a definition most likely comes from (exact type + operation), when exactly one fits. */
export function entryForNode(lib: SkillsLibrary, kind: 'trigger' | 'action', def: JsonObject): string | undefined {
    const type = String(def.type ?? '').toLowerCase();
    if (!type) { return undefined; }
    const spc = getAt(def, SP_CONFIG);
    const op = isObject(spc) && typeof spc.operationId === 'string' ? spc.operationId : undefined;
    const sp = isObject(spc) && typeof spc.serviceProviderId === 'string' ? spc.serviceProviderId : undefined;
    const kinds = kind === 'trigger' ? ['trigger'] : ['action', 'connectorOperation'];
    const hits: string[] = [];
    for (const e of lib.entriesOfKind(...kinds)) {
        const cv = codeViewValue(e);
        if (!cv || String(cv.type).toLowerCase() !== type) { continue; }
        const cspc = getAt(cv, SP_CONFIG);
        if (op || isObject(cspc)) {
            if (!isObject(cspc) || cspc.operationId !== op || (sp && cspc.serviceProviderId !== sp)) { continue; }
        }
        hits.push(e.id);
        if (hits.length > 1 && !op) { return undefined; }
    }
    return hits.length === 1 ? hits[0] : undefined;
}

// ── References between actions ───────────────────────────────────────────────

const REF_FUNCS = /\b(activity)\s*\(\s*'((?:[^']|'')+)'\s*\)/g;
const VAR_FUNC = /\bvariables\s*\(\s*'((?:[^']|'')+)'\s*\)/g;
const norm = (n: string) => n.replace(/''/g, "'").replace(/\s+/g, '_').toLowerCase();

/**
 * Expressions that name an activity (activity('X').output…) or a variable that the pipeline does not
 * have. Azure Data Factory rejects the pipeline when it is published ("activity 'X' referenced by … is not defined").
 */
export function missingReferences(definition: JsonObject): Array<{ from: string; name: string; what: 'action' | 'variable' }> {
    const names = new Set<string>();
    const variables = new Set<string>();
    const nodes: Array<[string, JsonObject]> = [];
    for (const [n, t] of Object.entries(triggersOf(clone(definition)))) { if (isObject(t)) { names.add(norm(n)); nodes.push([n, t]); } }
    walkActions(definition, (n, a) => {
        names.add(norm(n));
        nodes.push([n, a]);
    });
    if (isObject(definition.variables)) { for (const v of Object.keys(definition.variables)) { variables.add(norm(v)); } }
    const out: Array<{ from: string; name: string; what: 'action' | 'variable' }> = [];
    const seen = new Set<string>();
    for (const [n, node] of nodes) {
        const own = { ...node, actions: undefined, else: undefined, cases: undefined, default: undefined };
        for (const s of collectStrings(own)) {
            if (!s.includes('@') || isProtected(s) || s.includes('<TODO:')) { continue; }
            for (const m of s.matchAll(REF_FUNCS)) {
                const ref = m[2];
                if (names.has(norm(ref)) || /<|\[/.test(ref)) { continue; }
                const key = `a|${n}|${norm(ref)}`;
                if (!seen.has(key)) { seen.add(key); out.push({ from: n, name: ref.replace(/''/g, "'"), what: 'action' }); }
            }
            for (const m of s.matchAll(VAR_FUNC)) {
                const ref = m[1];
                if (variables.has(norm(ref)) || /<|\[/.test(ref)) { continue; }
                const key = `v|${n}|${norm(ref)}`;
                if (!seen.has(key)) { seen.add(key); out.push({ from: n, name: ref.replace(/''/g, "'"), what: 'variable' }); }
            }
        }
    }
    return out;
}

/** Functions that read another activity's result. */
const ORDER_FUNCS = /\b(activity)\s*\(\s*'((?:[^']|'')+)'\s*\)/g;

/**
 * Expressions that read an action which exists but is not on the reader's runAfter path: it is downstream
 * of the reader or on a parallel branch, so its result may not be there when the reader runs (a usual
 * model mistake when a step is written before its place in the workflow is known). Actions are compared
 * where their containers meet: a reader inside a Scope may read anything that runs before the Scope, and
 * an action may read one inside a container that finished before it. A container reading its own
 * children (Until's condition, a Scope's result) and triggers are never reported. Pure; no AI call.
 */
export function outOfOrderReferences(definition: JsonObject): Array<{ from: string; name: string }> {
    // norm name → raw name, container id and siblings; container id → the action that owns it.
    const where = new Map<string, { name: string; cid: string; siblings: JsonObject; node: JsonObject }>();
    walkActions(definition, (n, a, cid, siblings) => { if (!where.has(norm(n))) { where.set(norm(n), { name: n, cid, siblings, node: a }); } });
    const ownerOf = (cid: string) => cid === ROOT ? undefined : where.get(norm(cid.split('#')[0]));
    /** The action and every container around it, innermost first. */
    const chain = (key: string) => {
        const out: Array<{ name: string; cid: string; siblings: JsonObject }> = [];
        for (let w = where.get(key); w && out.length < 40; w = ownerOf(w.cid)) { out.push(w); }
        return out;
    };
    const anc = new Map<string, Set<string>>();
    const ancestors = (cid: string, siblings: JsonObject, name: string) => {
        const k = `${cid}|${name}`;
        if (!anc.has(k)) { anc.set(k, ancestorsOf(siblings, name)); }
        return anc.get(k)!;
    };
    const out: Array<{ from: string; name: string }> = [];
    const seen = new Set<string>();
    for (const [key, w] of where) {
        const own = { ...w.node, actions: undefined, else: undefined, cases: undefined, default: undefined };
        const reader = chain(key);
        for (const s of collectStrings(own)) {
            if (!s.includes('@') || isProtected(s) || s.includes('<TODO:')) { continue; }
            for (const m of s.matchAll(ORDER_FUNCS)) {
                const ref = norm(m[2]);
                if (/<|\[/.test(ref) || !where.has(ref) || seen.has(`${key}|${ref}`)) { continue; }
                const read = chain(ref);
                // The first container both chains share, and the action of each chain in it.
                let ok = true;
                for (const z of reader) {
                    const x = read.find(r => r.cid === z.cid);
                    if (!x) { continue; }
                    ok = x.name === z.name || ancestors(z.cid, z.siblings, z.name).has(x.name);
                    break;
                }
                if (!ok) { seen.add(`${key}|${ref}`); out.push({ from: w.name, name: where.get(ref)!.name }); }
            }
        }
    }
    return out;
}

// ── Values the sources do not support (possible guesses) ─────────────────────

/** Parameter names whose literal values must come from the documents (entity and endpoint names). */
const ENTITY_KEYS = /^(tableName|table|schema|container|containerName|fileSystem|folderPath|filePath|fileName|directory|path|uri|url|endpoint|host|server|database|databaseName|collection|collectionName|bucket|storedProcedureName|notebookPath|relativeUrl)$/i;

/**
 * Literal values in a definition that look like names or endpoints (not expressions, settings or
 * placeholders) and that no source has: not in the documents, the answers, the facts, the catalog or
 * the workflow. `corpus` is that text, lower-cased; a value found in it is supported.
 */
export function unsupportedLiterals(def: JsonObject, corpus: string): string[] {
    const out = new Set<string>();
    const visit = (v: unknown, key: string, depth: number) => {
        if (depth > 12 || out.size >= 8) { return; }
        if (Array.isArray(v)) { v.forEach(x => visit(x, key, depth + 1)); return; }
        if (isObject(v)) {
            for (const [k, x] of Object.entries(v)) {
                if (['runAfter', 'actions', 'else', 'cases', 'default', 'type', 'kind', 'referenceName', 'policy', 'userProperties'].includes(k)) { continue; }
                visit(x, k, depth + 1);
            }
            return;
        }
        if (typeof v !== 'string') { return; }
        const s = v.trim();
        if (s.length < 4 || s.length > 300 || isOpen(s) || s.includes('@{') || /^<[^<>]+>$/.test(s)) { return; }
        const urlish = /^https?:\/\//i.test(s) || /^[\w-]+(\.[\w-]+){2,}(\/|$)/.test(s);
        if (!urlish && !ENTITY_KEYS.test(key)) { return; }
        if (!urlish && /\s/.test(s) && s.split(/\s+/).length > 3) { return; }
        const probe = urlish ? s.replace(/^https?:\/\//i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase() : s.toLowerCase();
        if (!probe || corpus.includes(probe)) { return; }
        out.add(s);
    };
    visit(def, '', 0);
    return [...out];
}
