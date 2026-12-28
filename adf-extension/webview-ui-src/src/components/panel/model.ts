/**
 * What the node panel knows about an operation, after the Azure Logic Apps designer (LogicAppsUX):
 * the parameters each built-in operation shows (its manifest), which settings it supports, its
 * connector and description for the About tab, and how expressions read as tokens. Plain data and
 * helpers; the editors live in fields.tsx, condition.tsx and the tab files.
 */
import type { Key } from '../../i18n';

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

// ── operationOptions ("DisableAsyncPattern, SuppressWorkflowHeaders") ─────────────────────────

const optionList = (def: Obj) => String(def.operationOptions ?? '').split(',').map(x => x.trim()).filter(Boolean);
export const hasOption = (def: Obj, opt: string) => optionList(def).some(x => x.toLowerCase() === opt.toLowerCase());
export function setOption(def: Obj, opt: string, on: boolean): void {
    const list = optionList(def).filter(x => x.toLowerCase() !== opt.toLowerCase());
    if (on) { list.push(opt); }
    if (list.length) { def.operationOptions = list.join(', '); } else { delete def.operationOptions; }
}

// ── Parameters (the manifest's inputs) ──────────────────────────────────────────────────────────

export type Editor =
    | 'token' | 'text' | 'number' | 'select' | 'dict' | 'any' | 'json' | 'code' | 'schema'
    | 'condition' | 'variables' | 'varname' | 'weekdays' | 'readonly' | 'list';

export interface ParamSpec {
    id: string;
    path: Path;
    label: Key;
    editor: Editor;
    required?: boolean;
    /** Shown on request, under "Advanced parameters" (the manifest's conditional visibility). */
    advanced?: boolean;
    options?: Array<{ value: string; label?: Key }>;
    /** A select that also keeps a value outside its options (HTTP methods, expressions). */
    custom?: boolean;
    info?: Key;
    placeholder?: Key;
    /** Value put in when the field is first given one (e.g. a new variable's type). */
    when?: (def: Obj) => boolean;
    multiline?: boolean;
}

const METHODS = ['GET', 'PUT', 'POST', 'PATCH', 'DELETE'].map(value => ({ value }));
const FREQ = (['Minute', 'Hour', 'Day', 'Week', 'Month'] as const).map(u => ({ value: u, label: `p.unit.${u}` as Key }));
const TP = (...k: string[]): Path => ['typeProperties', ...k];
const datasetRef = (): ParamSpec => ({ id: 'dataset', path: TP('dataset', 'referenceName'), label: 'adf.dataset', editor: 'text', required: true });

const webParams = (): ParamSpec[] => [
    { id: 'url', path: TP('url'), label: 'adf.url', editor: 'token', required: true },
    { id: 'method', path: TP('method'), label: 'p.method', editor: 'select', required: true, options: METHODS, custom: true },
    { id: 'headers', path: TP('headers'), label: 'p.headers', editor: 'dict' },
    { id: 'body', path: TP('body'), label: 'p.body', editor: 'any', multiline: true },
    { id: 'authentication', path: TP('authentication'), label: 'p.authentication', editor: 'json', advanced: true },
];

/**
 * The parameters shown for an ADF trigger/activity, in order, as typeProperties paths. 'none' = nothing
 * to set; undefined = not covered here: the generic editor of every typeProperties entry.
 */
export function paramSpecs(type: string, _def: Obj, _isTrigger: boolean): ParamSpec[] | 'none' | undefined {
    switch (type.toLowerCase()) {
        case 'scheduletrigger': return [
            { id: 'frequency', path: TP('recurrence', 'frequency'), label: 'p.frequency', editor: 'select', required: true, options: FREQ },
            { id: 'interval', path: TP('recurrence', 'interval'), label: 'p.interval', editor: 'number', required: true },
            { id: 'startTime', path: TP('recurrence', 'startTime'), label: 'p.startTime', editor: 'text', placeholder: 'p.ph.startTime' },
            { id: 'endTime', path: TP('recurrence', 'endTime'), label: 'adf.endTime', editor: 'text', advanced: true },
            { id: 'timeZone', path: TP('recurrence', 'timeZone'), label: 'p.timeZone', editor: 'text', advanced: true },
            { id: 'weekDays', path: TP('recurrence', 'schedule', 'weekDays'), label: 'p.weekDays', editor: 'weekdays', advanced: true },
            { id: 'hours', path: TP('recurrence', 'schedule', 'hours'), label: 'p.hours', editor: 'list', advanced: true, placeholder: 'p.ph.hours' },
            { id: 'minutes', path: TP('recurrence', 'schedule', 'minutes'), label: 'p.minutes', editor: 'list', advanced: true, placeholder: 'p.ph.minutes' },
        ];
        case 'tumblingwindowtrigger': return [
            { id: 'frequency', path: TP('frequency'), label: 'p.frequency', editor: 'select', required: true, options: [{ value: 'Minute', label: 'p.unit.Minute' }, { value: 'Hour', label: 'p.unit.Hour' }, { value: 'Month', label: 'p.unit.Month' }] },
            { id: 'interval', path: TP('interval'), label: 'p.interval', editor: 'number', required: true },
            { id: 'startTime', path: TP('startTime'), label: 'p.startTime', editor: 'text', required: true, placeholder: 'p.ph.startTime' },
            { id: 'endTime', path: TP('endTime'), label: 'adf.endTime', editor: 'text', advanced: true },
            { id: 'delay', path: TP('delay'), label: 'adf.delay', editor: 'text', advanced: true },
            { id: 'maxConcurrency', path: TP('maxConcurrency'), label: 'adf.maxConcurrency', editor: 'number', required: true },
            { id: 'retryPolicy', path: TP('retryPolicy'), label: 'adf.retryPolicy', editor: 'json', advanced: true },
        ];
        case 'blobeventstrigger': return [
            { id: 'scope', path: TP('scope'), label: 'adf.scope', editor: 'text', required: true },
            { id: 'events', path: TP('events'), label: 'adf.events', editor: 'json', required: true },
            { id: 'begins', path: TP('blobPathBeginsWith'), label: 'adf.pathBegins', editor: 'text' },
            { id: 'ends', path: TP('blobPathEndsWith'), label: 'adf.pathEnds', editor: 'text' },
            { id: 'ignoreEmpty', path: TP('ignoreEmptyBlobs'), label: 'adf.ignoreEmpty', editor: 'any', advanced: true },
        ];
        case 'customeventstrigger': return [
            { id: 'scope', path: TP('scope'), label: 'adf.scope', editor: 'text', required: true },
            { id: 'events', path: TP('events'), label: 'adf.events', editor: 'json', required: true },
            { id: 'begins', path: TP('subjectBeginsWith'), label: 'adf.subjectBegins', editor: 'text' },
            { id: 'ends', path: TP('subjectEndsWith'), label: 'adf.subjectEnds', editor: 'text' },
        ];
        case 'foreach': return [
            { id: 'items', path: TP('items'), label: 'adf.items', editor: 'token', required: true },
            { id: 'sequential', path: TP('isSequential'), label: 'adf.sequential', editor: 'any' },
            { id: 'batchCount', path: TP('batchCount'), label: 'adf.batchCount', editor: 'number', advanced: true },
        ];
        case 'ifcondition': return [{ id: 'expression', path: TP('expression'), label: 'p.condition', editor: 'token', required: true, multiline: true }];
        case 'switch': return [{ id: 'on', path: TP('on'), label: 'p.on', editor: 'token', required: true }];
        case 'until': return [
            { id: 'expression', path: TP('expression'), label: 'p.loopUntil', editor: 'token', required: true, multiline: true },
            { id: 'timeout', path: TP('timeout'), label: 'p.timeout', editor: 'text', placeholder: 'adf.ph.timeout' },
        ];
        case 'wait': return [{ id: 'seconds', path: TP('waitTimeInSeconds'), label: 'adf.waitSeconds', editor: 'number', required: true }];
        case 'setvariable': case 'appendvariable': return [
            { id: 'name', path: TP('variableName'), label: 'adf.variableName', editor: 'varname', required: true },
            { id: 'value', path: TP('value'), label: 'p.value', editor: 'any', required: true },
        ];
        case 'fail': return [
            { id: 'message', path: TP('message'), label: 'p.message', editor: 'token', required: true },
            { id: 'errorCode', path: TP('errorCode'), label: 'adf.errorCode', editor: 'token', required: true },
        ];
        case 'executepipeline': return [
            { id: 'pipeline', path: TP('pipeline', 'referenceName'), label: 'adf.pipeline', editor: 'text', required: true },
            { id: 'parameters', path: TP('parameters'), label: 'adf.parameters', editor: 'dict' },
            { id: 'wait', path: TP('waitOnCompletion'), label: 'adf.waitOnCompletion', editor: 'any' },
        ];
        case 'webactivity': return webParams();
        case 'webhook': return [...webParams().filter(p => p.id !== 'authentication'), { id: 'timeout', path: TP('timeout'), label: 'p.timeout', editor: 'text', placeholder: 'adf.ph.timeout' }, ...webParams().filter(p => p.id === 'authentication')];
        case 'azurefunctionactivity': return [
            { id: 'functionName', path: TP('functionName'), label: 'adf.functionName', editor: 'token', required: true },
            { id: 'method', path: TP('method'), label: 'p.method', editor: 'select', required: true, options: METHODS, custom: true },
            { id: 'headers', path: TP('headers'), label: 'p.headers', editor: 'dict' },
            { id: 'body', path: TP('body'), label: 'p.body', editor: 'any', multiline: true },
        ];
        case 'filter': return [
            { id: 'items', path: TP('items'), label: 'adf.items', editor: 'token', required: true },
            { id: 'condition', path: TP('condition'), label: 'p.condition', editor: 'token', required: true, multiline: true },
        ];
        case 'lookup': return [
            datasetRef(),
            { id: 'source', path: TP('source'), label: 'adf.source', editor: 'json', required: true },
            { id: 'firstRow', path: TP('firstRowOnly'), label: 'adf.firstRowOnly', editor: 'any' },
        ];
        case 'getmetadata': return [
            datasetRef(),
            { id: 'fieldList', path: TP('fieldList'), label: 'adf.fieldList', editor: 'json', required: true },
        ];
        case 'delete': return [
            datasetRef(),
            { id: 'recursive', path: TP('recursive'), label: 'adf.recursive', editor: 'any' },
            { id: 'logging', path: TP('enableLogging'), label: 'adf.logging', editor: 'any', advanced: true },
        ];
        case 'validation': return [
            datasetRef(),
            { id: 'timeout', path: TP('timeout'), label: 'p.timeout', editor: 'text', placeholder: 'adf.ph.timeout' },
            { id: 'sleep', path: TP('sleep'), label: 'adf.sleep', editor: 'number' },
            { id: 'minimumSize', path: TP('minimumSize'), label: 'adf.minSize', editor: 'number', advanced: true },
        ];
        case 'copy': return [
            { id: 'source', path: TP('source'), label: 'adf.source', editor: 'json', required: true },
            { id: 'sink', path: TP('sink'), label: 'adf.sink', editor: 'json', required: true },
            { id: 'translator', path: TP('translator'), label: 'adf.translator', editor: 'json', advanced: true },
            { id: 'staging', path: TP('enableStaging'), label: 'adf.staging', editor: 'any', advanced: true },
        ];
        case 'sqlserverstoredprocedure': return [
            { id: 'proc', path: TP('storedProcedureName'), label: 'adf.storedProc', editor: 'token', required: true },
            { id: 'params', path: TP('storedProcedureParameters'), label: 'adf.spParams', editor: 'json' },
        ];
        case 'executedataflow': return [
            { id: 'dataflow', path: TP('dataflow', 'referenceName'), label: 'adf.dataflow', editor: 'text', required: true },
            { id: 'compute', path: TP('compute'), label: 'adf.compute', editor: 'json', advanced: true },
        ];
        default: return undefined;
    }
}

// ── Settings support (the manifests' settings, or the designer's defaults without one) ──────────

export interface SettingSupport {
    /** The activity can be deactivated (state / onInactiveMarkAs). */
    state: boolean;
    userProperties: boolean;
    timeout: boolean;
    retry: boolean;
    runAfter: boolean;
    secureInputs: boolean;
    secureOutputs: boolean;
}

/** Control activities have no execution policy; variable activities carry only the secure flags. */
const NO_POLICY = new Set(['foreach', 'ifcondition', 'switch', 'until', 'fail', 'wait']);
const SECURE_ONLY = new Set(['setvariable', 'appendvariable']);

export function settingSupport(type: string, _def: Obj, isTrigger: boolean): SettingSupport {
    const t = type.toLowerCase();
    const policy = !isTrigger && !NO_POLICY.has(t);
    return {
        state: !isTrigger,
        userProperties: !isTrigger,
        timeout: policy && !SECURE_ONLY.has(t),
        retry: policy && !SECURE_ONLY.has(t),
        runAfter: !isTrigger,
        secureInputs: policy,
        secureOutputs: policy,
    };
}

// ── About: connector, operation note, documentation ─────────────────────────────────────────────

const DOCS = 'https://learn.microsoft.com/azure/data-factory/';
export interface OpInfo { connector: Key | string; note?: Key; docs?: string; builtIn: boolean }

const CONTROL = 'Control flow';
export function opInfo(type: string, _def: Obj): OpInfo {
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

// ── Expressions as tokens ───────────────────────────────────────────────────────────────────────

/** An expression token: its label, the type that gives icon and colour, and the step it reads (src; TRIGGER_SRC for the trigger). */
export interface TokenPart { kind: 'token'; label: string; type: string; expr: string; src?: string }
/** src of a trigger token ("/" cannot be in a step name). */
export const TRIGGER_SRC = '/trigger';
export type Part = { kind: 'text'; text: string } | TokenPart;

/** Index after the `}` closing the `@{` at `start` (quotes respected), or -1. */
function closeBrace(s: string, start: number): number {
    let depth = 0;
    let quote = false;
    for (let i = start; i < s.length; i++) {
        const c = s[i];
        if (quote) { if (c === '\'') { if (s[i + 1] === '\'') { i++; } else { quote = false; } } continue; }
        if (c === '\'') { quote = true; } else if (c === '{') { depth++; } else if (c === '}') { depth--; if (depth === 0) { return i + 1; } }
    }
    return -1;
}

const lastProp = (rest: string): string | undefined => {
    const props = [...rest.matchAll(/\[\s*'((?:[^']|'')*)'\s*\]|\.([A-Za-z_][\w]*)/g)].map(m => m[1] ?? m[2]);
    return props[props.length - 1];
};

/** What a token stands for: the step it reads (its type gives icon and colour) and a short label. */
export function classify(expr: string, typeOf: (name: string) => string | undefined, triggerType: string): TokenPart {
    const e = expr.trim();
    let m = /^activity\(\s*'((?:[^']|'')+)'\s*\)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: typeOf(m[1]) ?? 'Copy', label: lastProp(m[2]) ?? 'Output', src: m[1] }; }
    m = /^trigger\(\s*\)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: triggerType, label: lastProp(m[1]) ?? 'Trigger', src: TRIGGER_SRC }; }
    m = /^variables\(\s*'((?:[^']|'')+)'\s*\)$/.exec(e);
    if (m) { return { kind: 'token', expr, type: 'SetVariable', label: m[1] }; }
    m = /^item\(\s*\)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: '$item', label: lastProp(m[1]) ?? 'Current item' }; }
    m = /^pipeline\(\)\.(?:globalParameters|parameters)\.(\w+)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: '$parameter', label: m[1] }; }
    const fn = /^([A-Za-z_]\w*)\(/.exec(e)?.[1];
    return { kind: 'token', expr, type: '$fx', label: fn ? `${fn}(…)` : e };
}

/** Splits a value into text and expression tokens ("@body('X')", "a @{variables('v')} b"). */
export function parts(value: string, typeOf: (name: string) => string | undefined, triggerType: string): Part[] {
    if (/^@(?![@{])/.test(value)) { return [classify(value.slice(1), typeOf, triggerType)]; }
    const out: Part[] = [];
    let i = 0;
    while (i < value.length) {
        const at = value.indexOf('@{', i);
        if (at < 0) { out.push({ kind: 'text', text: value.slice(i) }); break; }
        if (at > 0 && value[at - 1] === '@') { out.push({ kind: 'text', text: value.slice(i, at + 2) }); i = at + 2; continue; }
        const end = closeBrace(value, at + 1);
        if (end < 0) { out.push({ kind: 'text', text: value.slice(i) }); break; }
        if (at > i) { out.push({ kind: 'text', text: value.slice(i, at) }); }
        out.push(classify(value.slice(at + 2, end - 1), typeOf, triggerType));
        i = end;
    }
    return out.filter(p => p.kind === 'token' || p.text);
}

export const hasTokens = (v: string) => /^@(?![@{])/.test(v) || /(^|[^@])@\{/.test(v);

/** Brand colour of a token's source (pipeline parameters, loop items and expressions). */
export const TOKEN_BRAND: Record<string, string> = { $parameter: '#916F6F', $item: '#486991', $fx: '#AD008C' };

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

/** "containerName" → "Container name" (connector parameters have no manifest here). */
export const humanize = (key: string) => {
    const s = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
    return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : key;
};

/** JSON schema from a sample payload ("Use sample payload to generate schema"). */
export function schemaFrom(sample: unknown): Obj {
    if (Array.isArray(sample)) { return { type: 'array', items: sample.length ? schemaFrom(sample[0]) : {} }; }
    if (isObj(sample)) {
        const properties: Obj = {};
        for (const [k, v] of Object.entries(sample)) { properties[k] = schemaFrom(v); }
        return { type: 'object', properties };
    }
    if (typeof sample === 'number') { return { type: Number.isInteger(sample) ? 'integer' : 'number' }; }
    if (typeof sample === 'boolean') { return { type: 'boolean' }; }
    if (sample === null) { return {}; }
    return { type: 'string' };
}
