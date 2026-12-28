/**
 * What the configuration pane knows about an activity, after ADF Studio: the tabs of its type and the
 * fields on each (as paths into the activity's JSON), which general settings it supports, and its
 * description and documentation page. Plain data and helpers; the editors live in fields.tsx.
 */
import type { Key } from '../../i18n/en';

export type Obj = Record<string, unknown>;
export type Path = Array<string | number>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
export const clone = <V>(v: V): V => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as V);

/** Keys that hold a container's children: the panel never sends them (the host keeps them). */
export const CHILD_KEYS = ['actions', 'else', 'cases', 'default'] as const;
export function ownPart(a: Obj, keepCases = false): Obj {
    const o: Obj = {};
    for (const [k, v] of Object.entries(a)) {
        if ((CHILD_KEYS as readonly string[]).includes(k) && !(keepCases && k === 'cases')) { continue; }
        o[k] = v;
    }
    return clone(o);
}

export function getAt(o: unknown, path: Path): unknown {
    let cur: unknown = o;
    for (const p of path) {
        if (Array.isArray(cur) && typeof p === 'number') { cur = cur[p]; continue; }
        if (!isObj(cur)) { return undefined; }
        cur = cur[String(p)];
    }
    return cur;
}

/** Sets a value in place (objects created on the way); undefined deletes it and empties above it. */
export function setAt(root: Obj, path: Path, value: unknown): Obj {
    if (!path.length) { return root; }
    const chain: unknown[] = [root];
    let cur: unknown = root;
    for (let i = 0; i < path.length - 1; i++) {
        const p = path[i];
        const holder = cur as Obj & unknown[];
        let next = Array.isArray(holder) ? holder[p as number] : (holder as Obj)[String(p)];
        if (!isObj(next) && !Array.isArray(next)) {
            if (value === undefined) { return root; }
            next = typeof path[i + 1] === 'number' ? [] : {};
            if (Array.isArray(holder)) { holder[p as number] = next; } else { (holder as Obj)[String(p)] = next; }
        }
        chain.push(next);
        cur = next;
    }
    const last = path[path.length - 1];
    if (value === undefined) {
        if (Array.isArray(cur)) { (cur as unknown[]).splice(last as number, 1); } else { delete (cur as Obj)[String(last)]; }
        // Remove objects left empty on the way up (never the root).
        for (let i = chain.length - 1; i > 0; i--) {
            const node = chain[i];
            if (isObj(node) && Object.keys(node).length === 0) {
                const parent = chain[i - 1];
                if (isObj(parent)) { delete parent[String(path[i - 1])]; }
            } else { break; }
        }
    } else if (Array.isArray(cur)) { (cur as unknown[])[last as number] = value; } else { (cur as Obj)[String(last)] = value; }
    return root;
}

// ── Parameters (the fields ADF Studio shows, by tab) ────────────────────────────────────────────

export type Editor = 'token' | 'text' | 'number' | 'select' | 'dict' | 'any' | 'json' | 'bool' | 'ref' | 'rows' | 'varname' | 'weekdays' | 'list';
/** What a reference field points to; its "type" is written with the name. */
export type RefType = 'DatasetReference' | 'LinkedServiceReference' | 'DataFlowReference' | 'PipelineReference';
/** The tabs of the configuration pane between General and User properties. */
export type SpecTab = 'settings' | 'source' | 'sink' | 'mapping' | 'logging' | 'parameters' | 'service';

export interface ParamSpec {
    id: string;
    path: Path;
    label: Key;
    editor: Editor;
    /** The tab it is on ('settings' without one). */
    tab?: SpecTab;
    required?: boolean;
    /** Under "Advanced", which is closed until it is opened or holds a value. */
    advanced?: boolean;
    options?: Array<{ value: string; label?: Key }>;
    /** A select that also keeps a value outside its options (HTTP methods, expressions). */
    custom?: boolean;
    ref?: RefType;
    info?: Key;
    placeholder?: Key;
    when?: (def: Obj) => boolean;
    multiline?: boolean;
}

const METHODS = ['GET', 'PUT', 'POST', 'PATCH', 'DELETE'].map(value => ({ value }));
const FREQ = (['Minute', 'Hour', 'Day', 'Week', 'Month'] as const).map(u => ({ value: u, label: `p.unit.${u}` as Key }));
const TP = (...k: string[]): Path => ['typeProperties', ...k];
const dataset = (tab?: SpecTab, label: Key = 'adf.dataset', path: Path = TP('dataset')): ParamSpec => ({ id: `dataset-${path.join('.')}`, path, label, editor: 'ref', ref: 'DatasetReference', required: true, tab });
/** The store settings and every property without a field of its own, as JSON. */
const rest = (k: string, label: Key, tab?: SpecTab): ParamSpec => ({ id: `${k}Json`, path: TP(k), label, editor: 'json', advanced: true, tab });
const isSql = (k: 'source' | 'sink') => (d: Obj) => /sql|synapse|oracle|postgre|db2/i.test(String(getAt(d, TP(k, 'type')) ?? ''));
const querySpec = (tab?: SpecTab): ParamSpec => ({ id: 'query', path: TP('source', 'sqlReaderQuery'), label: 'adf.query', editor: 'token', multiline: true, tab, when: isSql('source') });
const REST_METHOD_BODY = (d: Obj) => String(getAt(d, TP('method')) ?? '').toUpperCase() !== 'GET' || getAt(d, TP('body')) !== undefined;

const webParams = (): ParamSpec[] => [
    { id: 'url', path: TP('url'), label: 'adf.url', editor: 'token', required: true },
    { id: 'method', path: TP('method'), label: 'p.method', editor: 'select', required: true, options: METHODS, custom: true },
    { id: 'body', path: TP('body'), label: 'p.body', editor: 'any', multiline: true, when: REST_METHOD_BODY },
    { id: 'authentication', path: TP('authentication'), label: 'p.authentication', editor: 'json', advanced: true },
    { id: 'headers', path: TP('headers'), label: 'p.headers', editor: 'dict' },
];

/** Activities that name their linked service themselves: the label of that field and its tab. */
const SERVICE: Record<string, { label: Key; tab?: SpecTab }> = {
    azurefunctionactivity: { label: 'adf.functionService' },
    sqlserverstoredprocedure: { label: 'adf.linkedService' },
    script: { label: 'adf.linkedService' },
    databricksnotebook: { label: 'adf.databricksService', tab: 'service' },
    databrickssparkjar: { label: 'adf.databricksService', tab: 'service' },
    databrickssparkpython: { label: 'adf.databricksService', tab: 'service' },
};

/**
 * The fields of an ADF trigger/activity, in ADF Studio's order, as typeProperties paths. undefined = not
 * covered here: the generic editor of every typeProperties entry.
 */
export function paramSpecs(type: string): ParamSpec[] | undefined {
    const lt = type.toLowerCase();
    const own = specsOf(lt);
    const svc = SERVICE[lt];
    return svc && own ? [{ id: 'linkedService', path: ['linkedServiceName'], label: svc.label, editor: 'ref', ref: 'LinkedServiceReference', required: true, tab: svc.tab }, ...own] : own;
}

function specsOf(lt: string): ParamSpec[] | undefined {
    switch (lt) {
        case 'scheduletrigger': return [
            { id: 'startTime', path: TP('recurrence', 'startTime'), label: 'p.startTime', editor: 'text', placeholder: 'p.ph.startTime' },
            { id: 'timeZone', path: TP('recurrence', 'timeZone'), label: 'p.timeZone', editor: 'text' },
            { id: 'interval', path: TP('recurrence', 'interval'), label: 'adf.every', editor: 'number', required: true },
            { id: 'frequency', path: TP('recurrence', 'frequency'), label: 'p.frequency', editor: 'select', required: true, options: FREQ },
            { id: 'endTime', path: TP('recurrence', 'endTime'), label: 'adf.endTime', editor: 'text', advanced: true },
            { id: 'weekDays', path: TP('recurrence', 'schedule', 'weekDays'), label: 'p.weekDays', editor: 'weekdays', advanced: true },
            { id: 'hours', path: TP('recurrence', 'schedule', 'hours'), label: 'p.hours', editor: 'list', advanced: true, placeholder: 'p.ph.hours' },
            { id: 'minutes', path: TP('recurrence', 'schedule', 'minutes'), label: 'p.minutes', editor: 'list', advanced: true, placeholder: 'p.ph.minutes' },
        ];
        case 'tumblingwindowtrigger': return [
            { id: 'startTime', path: TP('startTime'), label: 'p.startTime', editor: 'text', required: true, placeholder: 'p.ph.startTime' },
            { id: 'interval', path: TP('interval'), label: 'adf.every', editor: 'number', required: true },
            { id: 'frequency', path: TP('frequency'), label: 'p.frequency', editor: 'select', required: true, options: [{ value: 'Minute', label: 'p.unit.Minute' }, { value: 'Hour', label: 'p.unit.Hour' }, { value: 'Month', label: 'p.unit.Month' }] },
            { id: 'maxConcurrency', path: TP('maxConcurrency'), label: 'adf.maxConcurrency', editor: 'number', required: true },
            { id: 'endTime', path: TP('endTime'), label: 'adf.endTime', editor: 'text', advanced: true },
            { id: 'delay', path: TP('delay'), label: 'adf.delay', editor: 'text', advanced: true },
            { id: 'retryPolicy', path: TP('retryPolicy'), label: 'adf.retryPolicy', editor: 'json', advanced: true },
        ];
        case 'blobeventstrigger': return [
            { id: 'scope', path: TP('scope'), label: 'adf.scope', editor: 'text', required: true },
            { id: 'begins', path: TP('blobPathBeginsWith'), label: 'adf.pathBegins', editor: 'text' },
            { id: 'ends', path: TP('blobPathEndsWith'), label: 'adf.pathEnds', editor: 'text' },
            { id: 'events', path: TP('events'), label: 'adf.events', editor: 'rows', required: true, options: ['Microsoft.Storage.BlobCreated', 'Microsoft.Storage.BlobDeleted'].map(value => ({ value })) },
            { id: 'ignoreEmpty', path: TP('ignoreEmptyBlobs'), label: 'adf.ignoreEmpty', editor: 'bool' },
        ];
        case 'customeventstrigger': return [
            { id: 'scope', path: TP('scope'), label: 'adf.scope', editor: 'text', required: true },
            { id: 'begins', path: TP('subjectBeginsWith'), label: 'adf.subjectBegins', editor: 'text' },
            { id: 'ends', path: TP('subjectEndsWith'), label: 'adf.subjectEnds', editor: 'text' },
            { id: 'events', path: TP('events'), label: 'adf.events', editor: 'json', required: true },
        ];
        case 'foreach': return [
            { id: 'sequential', path: TP('isSequential'), label: 'adf.sequential', editor: 'bool' },
            { id: 'batchCount', path: TP('batchCount'), label: 'adf.batchCount', editor: 'number', when: d => getAt(d, TP('isSequential')) !== true },
            { id: 'items', path: TP('items'), label: 'adf.items', editor: 'token', required: true },
        ];
        // The expression of these two is on the Activities tab, above the cases, as in ADF Studio.
        case 'ifcondition': case 'switch': return [];
        case 'until': return [
            { id: 'expression', path: TP('expression'), label: 'adf.expression', editor: 'token', required: true, multiline: true },
            { id: 'timeout', path: TP('timeout'), label: 'p.timeout', editor: 'text', placeholder: 'adf.ph.timeout' },
        ];
        case 'wait': return [{ id: 'seconds', path: TP('waitTimeInSeconds'), label: 'adf.waitSeconds', editor: 'number', required: true }];
        case 'setvariable': case 'appendvariable': return [
            { id: 'name', path: TP('variableName'), label: 'p.name', editor: 'varname', required: true },
            { id: 'value', path: TP('value'), label: 'p.value', editor: 'any', required: true },
        ];
        case 'fail': return [
            { id: 'message', path: TP('message'), label: 'adf.failMessage', editor: 'token', required: true },
            { id: 'errorCode', path: TP('errorCode'), label: 'adf.errorCode', editor: 'token', required: true },
        ];
        case 'executepipeline': return [
            { id: 'pipeline', path: TP('pipeline'), label: 'adf.invokedPipeline', editor: 'ref', ref: 'PipelineReference', required: true },
            { id: 'wait', path: TP('waitOnCompletion'), label: 'adf.waitOnCompletion', editor: 'bool' },
            { id: 'parameters', path: TP('parameters'), label: 'adf.parameters', editor: 'dict' },
        ];
        case 'webactivity': return webParams();
        case 'webhook': return [...webParams(), { id: 'timeout', path: TP('timeout'), label: 'p.timeout', editor: 'text', placeholder: 'adf.ph.timeout' }];
        case 'azurefunctionactivity': return [
            { id: 'functionName', path: TP('functionName'), label: 'adf.functionName', editor: 'token', required: true },
            { id: 'method', path: TP('method'), label: 'p.method', editor: 'select', required: true, options: METHODS, custom: true },
            { id: 'headers', path: TP('headers'), label: 'p.headers', editor: 'dict' },
            { id: 'body', path: TP('body'), label: 'p.body', editor: 'any', multiline: true, when: REST_METHOD_BODY },
        ];
        case 'filter': return [
            { id: 'items', path: TP('items'), label: 'adf.items', editor: 'token', required: true },
            { id: 'condition', path: TP('condition'), label: 'adf.filterCondition', editor: 'token', required: true, multiline: true },
        ];
        case 'lookup': return [
            dataset(undefined, 'adf.sourceDataset'),
            { id: 'firstRow', path: TP('firstRowOnly'), label: 'adf.firstRowOnly', editor: 'bool' },
            { ...querySpec(), required: false },
            rest('source', 'adf.sourceJson'),
        ];
        case 'getmetadata': return [
            dataset(),
            { id: 'fieldList', path: TP('fieldList'), label: 'adf.fieldList', editor: 'rows', required: true, options: ['childItems', 'columnCount', 'contentMD5', 'created', 'exists', 'itemName', 'itemType', 'lastModified', 'size', 'structure'].map(value => ({ value })) },
            rest('storeSettings', 'adf.storeSettings'),
        ];
        case 'delete': return [
            dataset('source'),
            { id: 'recursive', path: TP('recursive'), label: 'adf.recursive', editor: 'bool', tab: 'source' },
            rest('storeSettings', 'adf.storeSettings', 'source'),
            { id: 'logging', path: TP('enableLogging'), label: 'adf.logging', editor: 'bool', tab: 'logging' },
            { id: 'logSettings', path: TP('logStorageSettings'), label: 'adf.logSettings', editor: 'json', tab: 'logging', when: d => getAt(d, TP('enableLogging')) === true },
        ];
        case 'validation': return [
            dataset(),
            { id: 'timeout', path: TP('timeout'), label: 'p.timeout', editor: 'text', placeholder: 'adf.ph.timeout' },
            { id: 'sleep', path: TP('sleep'), label: 'adf.sleep', editor: 'number' },
            { id: 'minimumSize', path: TP('minimumSize'), label: 'adf.minSize', editor: 'number' },
        ];
        case 'copy': return [
            dataset('source', 'adf.sourceDataset', ['inputs', 0]),
            { id: 'sourceType', path: TP('source', 'type'), label: 'adf.sourceType', editor: 'text', required: true, tab: 'source' },
            querySpec('source'),
            rest('source', 'adf.sourceJson', 'source'),
            dataset('sink', 'adf.sinkDataset', ['outputs', 0]),
            { id: 'sinkType', path: TP('sink', 'type'), label: 'adf.sinkType', editor: 'text', required: true, tab: 'sink' },
            { id: 'preCopyScript', path: TP('sink', 'preCopyScript'), label: 'adf.preCopyScript', editor: 'token', multiline: true, tab: 'sink', when: isSql('sink') },
            rest('sink', 'adf.sinkJson', 'sink'),
            { id: 'translator', path: TP('translator'), label: 'adf.translator', editor: 'json', tab: 'mapping' },
            { id: 'diu', path: TP('dataIntegrationUnits'), label: 'adf.diu', editor: 'number', placeholder: 'adf.ph.auto' },
            { id: 'parallelCopies', path: TP('parallelCopies'), label: 'adf.parallelCopies', editor: 'number' },
            { id: 'consistency', path: TP('validateDataConsistency'), label: 'adf.consistency', editor: 'bool' },
            { id: 'faultTolerance', path: TP('enableSkipIncompatibleRow'), label: 'adf.faultTolerance', editor: 'bool' },
            { id: 'staging', path: TP('enableStaging'), label: 'adf.staging', editor: 'bool' },
            { id: 'stagingSettings', path: TP('stagingSettings'), label: 'adf.stagingSettings', editor: 'json', when: d => getAt(d, TP('enableStaging')) === true },
        ];
        case 'sqlserverstoredprocedure': return [
            { id: 'proc', path: TP('storedProcedureName'), label: 'adf.storedProc', editor: 'token', required: true },
            { id: 'params', path: TP('storedProcedureParameters'), label: 'adf.spParams', editor: 'json' },
        ];
        case 'script': return [
            { id: 'scripts', path: TP('scripts'), label: 'adf.scripts', editor: 'json', required: true },
            { id: 'scriptTimeout', path: TP('scriptBlockExecutionTimeout'), label: 'adf.scriptTimeout', editor: 'text', placeholder: 'adf.ph.timeout', advanced: true },
        ];
        case 'databricksnotebook': return [
            { id: 'notebook', path: TP('notebookPath'), label: 'adf.notebookPath', editor: 'token', required: true },
            { id: 'base', path: TP('baseParameters'), label: 'adf.baseParameters', editor: 'dict' },
            { id: 'libraries', path: TP('libraries'), label: 'adf.libraries', editor: 'json', advanced: true },
        ];
        case 'databrickssparkjar': return [
            { id: 'mainClass', path: TP('mainClassName'), label: 'adf.mainClass', editor: 'token', required: true },
            { id: 'params', path: TP('parameters'), label: 'adf.parameters', editor: 'json' },
            { id: 'libraries', path: TP('libraries'), label: 'adf.libraries', editor: 'json', advanced: true },
        ];
        case 'databrickssparkpython': return [
            { id: 'pythonFile', path: TP('pythonFile'), label: 'adf.pythonFile', editor: 'token', required: true },
            { id: 'params', path: TP('parameters'), label: 'adf.parameters', editor: 'json' },
            { id: 'libraries', path: TP('libraries'), label: 'adf.libraries', editor: 'json', advanced: true },
        ];
        case 'executedataflow': return [
            { id: 'dataflow', path: TP('dataflow'), label: 'adf.dataflow', editor: 'ref', ref: 'DataFlowReference', required: true },
            { id: 'computeType', path: TP('compute', 'computeType'), label: 'adf.computeType', editor: 'select', custom: true, options: ['General', 'MemoryOptimized'].map(value => ({ value })) },
            { id: 'coreCount', path: TP('compute', 'coreCount'), label: 'adf.coreCount', editor: 'number' },
            { id: 'staging', path: TP('staging'), label: 'adf.stagingSettings', editor: 'json', advanced: true },
            { id: 'dfParams', path: TP('dataflow', 'parameters'), label: 'adf.parameters', editor: 'json', tab: 'parameters' },
        ];
        default: return undefined;
    }
}

/** "Switch" and "If Condition": the expression that picks the case. */
export const branchSpec = (lt: string): ParamSpec | undefined => (lt === 'ifcondition' || lt === 'switch'
    ? { id: 'expression', path: TP(lt === 'switch' ? 'on' : 'expression'), label: 'adf.expression', editor: 'token', required: true, multiline: true } : undefined);

/** The fields to draw: those of the type, or one per typeProperties entry when the type has no list above. */
export function specsFor(type: string, def: Obj): ParamSpec[] {
    const specs = paramSpecs(type);
    if (specs) { return specs.filter(s => !s.when || s.when(def)); }
    const tp = def.typeProperties;
    return isObj(tp) ? Object.entries(tp).map(([key, value]) => ({ id: key, path: TP(key), label: key as Key, editor: genericEditor(value) })) : [];
}
/** An entry without a field of its own: its editor follows the value. */
const genericEditor = (value: unknown): Editor => (typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'bool'
    : isObj(value) && Object.values(value).every(v => ['string', 'number', 'boolean'].includes(typeof v)) ? 'dict' : isObj(value) || Array.isArray(value) ? 'json' : 'any');

/** Nothing was given for a field Data Factory needs. */
export function isMissing(spec: ParamSpec, def: Obj): boolean {
    if (!spec.required) { return false; }
    const v = getAt(def, spec.path);
    if (spec.editor === 'ref') { return !(isObj(v) && v.referenceName); }
    return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
}

// ── Tabs of the configuration pane ──────────────────────────────────────────────────────────────

export type CfgTab = 'general' | SpecTab | 'activities' | 'user';
const CONTAINERS = new Set(['foreach', 'ifcondition', 'switch', 'until']);
/** The tabs ADF Studio gives an activity of this type, in its order. */
export function tabsOf(type: string): CfgTab[] {
    const lt = type.toLowerCase();
    const own = paramSpecs(type)?.map(s => s.tab ?? 'settings') ?? ['settings' as const];
    const order: SpecTab[] = ['source', 'sink', 'mapping', 'logging', 'service', 'settings', 'parameters'];
    return ['general', ...order.filter(t => own.includes(t)), ...(CONTAINERS.has(lt) ? ['activities' as const] : []), 'user'];
}

// ── Declared values ────────────────────────────────────────────────────────────────────────────

/** The default value as its type asks for; an Error says why it is not one. */
export function defaultOf(type: string, text: string): unknown | Error {
    if (!text.trim()) { return undefined; }
    switch (type.toLowerCase()) {
        case 'int': return /^-?\d+$/.test(text.trim()) ? Number(text) : new Error('int');
        case 'float': return Number.isFinite(Number(text)) ? Number(text) : new Error('float');
        case 'bool': case 'boolean': return /^(true|false)$/i.test(text.trim()) ? text.trim().toLowerCase() === 'true' : new Error('bool');
        case 'array': case 'object': {
            try {
                const v = JSON.parse(text) as unknown;
                return (type.toLowerCase() === 'array' ? Array.isArray(v) : isObj(v)) ? v : new Error(type);
            } catch { return new Error(type); }
        }
        default: return text;
    }
}

// ── Settings support ────────────────────────────────────────────────────────────────────────────

export interface SettingSupport { timeout: boolean; retry: boolean; secure: boolean }

/** Control activities have no execution policy; variable activities carry only the secure flags. */
const NO_POLICY = new Set(['foreach', 'ifcondition', 'switch', 'until', 'fail', 'wait']);
const SECURE_ONLY = new Set(['setvariable', 'appendvariable']);

export function settingSupport(type: string): SettingSupport {
    const t = type.toLowerCase();
    const policy = !NO_POLICY.has(t);
    return { timeout: policy && !SECURE_ONLY.has(t), retry: policy && !SECURE_ONLY.has(t), secure: policy };
}

// ── Description and documentation ───────────────────────────────────────────────────────────────

const DOCS = 'https://learn.microsoft.com/azure/data-factory/';
export interface OpInfo { connector: Key | string; note?: Key; docs?: string; builtIn: boolean }

const CONTROL = 'Control flow';
export function opInfo(type: string): OpInfo {
    const t = type.toLowerCase();
    const o = (connector: string, note: Key | undefined, docs: string): OpInfo => ({ connector, note, docs: `${DOCS}${docs}`, builtIn: true });
    switch (t) {
        case 'copy': return o('Data movement', 'adf.n.copy', 'copy-activity-overview');
        case 'executedataflow': return o('Data transformation', 'adf.n.dataflow', 'control-flow-execute-data-flow-activity');
        case 'lookup': return o('General', 'adf.n.lookup', 'control-flow-lookup-activity');
        case 'getmetadata': return o('General', 'adf.n.getmetadata', 'control-flow-get-metadata-activity');
        case 'delete': return o('General', 'adf.n.delete', 'delete-activity');
        case 'validation': return o(CONTROL, 'adf.n.validation', 'control-flow-validation-activity');
        case 'filter': return o(CONTROL, 'adf.n.filter', 'control-flow-filter-activity');
        case 'foreach': return o(CONTROL, 'adf.n.foreach', 'control-flow-for-each-activity');
        case 'ifcondition': return o(CONTROL, 'adf.n.ifcondition', 'control-flow-if-condition-activity');
        case 'switch': return o(CONTROL, 'adf.n.switch', 'control-flow-switch-activity');
        case 'until': return o(CONTROL, 'adf.n.until', 'control-flow-until-activity');
        case 'wait': return o(CONTROL, 'adf.n.wait', 'control-flow-wait-activity');
        case 'fail': return o(CONTROL, 'adf.n.fail', 'control-flow-fail-activity');
        case 'setvariable': return o('Variables', 'adf.n.setvariable', 'control-flow-set-variable-activity');
        case 'appendvariable': return o('Variables', 'adf.n.appendvariable', 'control-flow-append-variable-activity');
        case 'executepipeline': return o(CONTROL, 'adf.n.executepipeline', 'control-flow-execute-pipeline-activity');
        case 'webactivity': return o('General', 'adf.n.webactivity', 'control-flow-web-activity');
        case 'webhook': return o('General', 'adf.n.webhook', 'control-flow-webhook-activity');
        case 'azurefunctionactivity': return o('Azure Function', 'adf.n.function', 'control-flow-azure-function-activity');
        case 'sqlserverstoredprocedure': return o('Data transformation', 'adf.n.storedProc', 'transform-data-using-stored-procedure');
        case 'script': return o('General', 'adf.n.script', 'transform-data-using-script');
        case 'databricksnotebook': return o('Databricks', undefined, 'transform-data-databricks-notebook');
        case 'scheduletrigger': return o('Trigger', 'adf.n.schedule', 'concepts-pipeline-execution-triggers');
        case 'tumblingwindowtrigger': return o('Trigger', 'adf.n.tumbling', 'how-to-create-tumbling-window-trigger');
        case 'blobeventstrigger': return o('Trigger', 'adf.n.blobEvents', 'how-to-create-event-trigger');
        case 'customeventstrigger': return o('Trigger', 'adf.n.customEvents', 'how-to-create-custom-event-trigger');
        default: return { connector: type, builtIn: false };
    }
}

// ── Expressions ─────────────────────────────────────────────────────────────────────────────────

/** Dynamic content: the whole value is an expression ("@…"), or text with "@{…}" in it. */
export const hasTokens = (v: string) => /^@(?![@{])/.test(v) || /(^|[^@])@\{/.test(v);

// ── Values typed into fields ────────────────────────────────────────────────────────────────────

/** Text → value of the same kind as before: numbers and booleans stay typed, JSON text becomes JSON. */
export function looseValue(text: string, previous: unknown): unknown {
    const s = text.trim();
    if (typeof previous === 'number' && /^-?\d+(\.\d+)?$/.test(s)) { return Number(s); }
    if (typeof previous === 'boolean' && (s === 'true' || s === 'false')) { return s === 'true'; }
    if ((isObj(previous) || Array.isArray(previous) || previous === undefined) && /^[[{]/.test(s)) {
        try { return JSON.parse(s); } catch { /* keep the text */ }
    }
    return text;
}

export const asText = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2));

/** "containerName" → "Container name", for a property without a label of its own. */
export const humanize = (key: string) => {
    const s = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
    return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : key;
};
