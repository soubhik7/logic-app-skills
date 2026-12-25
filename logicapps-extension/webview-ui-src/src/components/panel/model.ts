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
const UNITS = (['Second', 'Minute', 'Hour', 'Day', 'Week', 'Month'] as const).map(u => ({ value: u, label: `p.unit.${u}` as Key }));
const RUN_STATUS = (['Failed', 'Cancelled', 'Succeeded'] as const).map(v => ({ value: v, label: `p.rs.${v}` as Key }));

const httpParams = (base: Path = ['inputs']): ParamSpec[] => [
    { id: 'uri', path: [...base, 'uri'], label: 'p.uri', editor: 'token', required: true },
    { id: 'method', path: [...base, 'method'], label: 'p.method', editor: 'select', required: true, options: METHODS, custom: true },
    { id: 'headers', path: [...base, 'headers'], label: 'p.headers', editor: 'dict' },
    { id: 'queries', path: [...base, 'queries'], label: 'p.queries', editor: 'dict' },
    { id: 'body', path: [...base, 'body'], label: 'p.body', editor: 'any', multiline: true },
    { id: 'cookie', path: [...base, 'cookie'], label: 'p.cookie', editor: 'token', advanced: true },
    { id: 'authentication', path: [...base, 'authentication'], label: 'p.authentication', editor: 'json', advanced: true },
];

const recurrenceParams = (): ParamSpec[] => [
    { id: 'interval', path: ['recurrence', 'interval'], label: 'p.interval', editor: 'number', required: true },
    { id: 'frequency', path: ['recurrence', 'frequency'], label: 'p.frequency', editor: 'select', required: true, options: UNITS },
    { id: 'timeZone', path: ['recurrence', 'timeZone'], label: 'p.timeZone', editor: 'text', advanced: true },
    { id: 'startTime', path: ['recurrence', 'startTime'], label: 'p.startTime', editor: 'text', advanced: true, placeholder: 'p.ph.startTime' },
    { id: 'weekDays', path: ['recurrence', 'schedule', 'weekDays'], label: 'p.weekDays', editor: 'weekdays', advanced: true },
    { id: 'hours', path: ['recurrence', 'schedule', 'hours'], label: 'p.hours', editor: 'list', advanced: true, placeholder: 'p.ph.hours' },
    { id: 'minutes', path: ['recurrence', 'schedule', 'minutes'], label: 'p.minutes', editor: 'list', advanced: true, placeholder: 'p.ph.minutes' },
];

/**
 * The parameters the designer shows for a built-in operation, in its order. 'none' = the operation
 * has nothing to set (a Scope); undefined = not a known built-in: the generic editor of `inputs`.
 */
export function paramSpecs(type: string, def: Obj, isTrigger: boolean): ParamSpec[] | 'none' | undefined {
    const t = type.toLowerCase();
    switch (t) {
        case 'request': return [
            { id: 'url', path: [], label: 'p.httpUrl', editor: 'readonly', placeholder: 'p.httpUrlPending' },
            { id: 'schema', path: ['inputs', 'schema'], label: 'p.requestSchema', editor: 'schema' },
            { id: 'method', path: ['inputs', 'method'], label: 'p.method', editor: 'select', options: METHODS, custom: true, advanced: true },
            { id: 'relativePath', path: ['inputs', 'relativePath'], label: 'p.relativePath', editor: 'token', advanced: true },
        ];
        case 'recurrence': return recurrenceParams();
        case 'http': return isTrigger ? [...httpParams(), ...recurrenceParams()] : httpParams();
        case 'response': return [
            { id: 'statusCode', path: ['inputs', 'statusCode'], label: 'p.statusCode', editor: 'token', required: true },
            { id: 'headers', path: ['inputs', 'headers'], label: 'p.headers', editor: 'dict' },
            { id: 'body', path: ['inputs', 'body'], label: 'p.body', editor: 'any', multiline: true },
            { id: 'schema', path: ['inputs', 'schema'], label: 'p.responseSchema', editor: 'schema', advanced: true },
        ];
        case 'compose': return [{ id: 'inputs', path: ['inputs'], label: 'p.inputs', editor: 'any', required: true, multiline: true }];
        case 'parsejson': return [
            { id: 'content', path: ['inputs', 'content'], label: 'p.content', editor: 'token', required: true },
            { id: 'schema', path: ['inputs', 'schema'], label: 'p.schema', editor: 'schema', required: true },
        ];
        case 'query': return [
            { id: 'from', path: ['inputs', 'from'], label: 'p.from', editor: 'token', required: true },
            { id: 'where', path: ['inputs', 'where'], label: 'p.filter', editor: 'token', required: true },
        ];
        case 'select': return [
            { id: 'from', path: ['inputs', 'from'], label: 'p.from', editor: 'token', required: true },
            { id: 'select', path: ['inputs', 'select'], label: 'p.map', editor: isObj(getAt(def, ['inputs', 'select'])) || getAt(def, ['inputs', 'select']) === undefined ? 'dict' : 'any', required: true },
        ];
        case 'join': return [
            { id: 'from', path: ['inputs', 'from'], label: 'p.from', editor: 'token', required: true },
            { id: 'joinWith', path: ['inputs', 'joinWith'], label: 'p.joinWith', editor: 'token', required: true },
        ];
        case 'table': return [
            { id: 'from', path: ['inputs', 'from'], label: 'p.from', editor: 'token', required: true },
            { id: 'format', path: ['inputs', 'format'], label: 'p.format', editor: 'select', required: true, options: [{ value: 'CSV' }, { value: 'HTML' }] },
            { id: 'columns', path: ['inputs', 'columns'], label: 'p.columns', editor: 'json', advanced: true },
        ];
        case 'if': return [{ id: 'expression', path: ['expression'], label: 'p.condition', editor: 'condition', required: true }];
        case 'until': return [
            { id: 'expression', path: ['expression'], label: 'p.loopUntil', editor: 'condition', required: true },
            { id: 'count', path: ['limit', 'count'], label: 'p.count', editor: 'number', required: true },
            { id: 'timeout', path: ['limit', 'timeout'], label: 'p.timeout', editor: 'text', required: true, placeholder: 'p.ph.duration' },
        ];
        case 'foreach': return [{ id: 'foreach', path: ['foreach'], label: 'p.foreach', editor: 'token', required: true }];
        case 'switch': return [{ id: 'on', path: ['expression'], label: 'p.on', editor: 'token', required: true }];
        case 'scope': return 'none';
        case 'terminate': return [
            { id: 'runStatus', path: ['inputs', 'runStatus'], label: 'p.status', editor: 'select', required: true, options: RUN_STATUS },
            { id: 'code', path: ['inputs', 'runError', 'code'], label: 'p.code', editor: 'token', when: d => getAt(d, ['inputs', 'runStatus']) === 'Failed' },
            { id: 'message', path: ['inputs', 'runError', 'message'], label: 'p.message', editor: 'token', when: d => getAt(d, ['inputs', 'runStatus']) === 'Failed' },
        ];
        case 'wait':
            if (isObj(getAt(def, ['inputs', 'until']))) { return [{ id: 'timestamp', path: ['inputs', 'until', 'timestamp'], label: 'p.timestamp', editor: 'token', required: true }]; }
            return [
                { id: 'count', path: ['inputs', 'interval', 'count'], label: 'p.count', editor: 'number', required: true },
                { id: 'unit', path: ['inputs', 'interval', 'unit'], label: 'p.unit', editor: 'select', required: true, options: UNITS },
            ];
        case 'initializevariable': return [{ id: 'variables', path: ['inputs', 'variables'], label: 'p.variables', editor: 'variables', required: true }];
        case 'setvariable': case 'incrementvariable': case 'decrementvariable':
        case 'appendtoarrayvariable': case 'appendtostringvariable': return [
            { id: 'name', path: ['inputs', 'name'], label: 'p.name', editor: 'varname', required: true },
            { id: 'value', path: ['inputs', 'value'], label: 'p.value', editor: 'any', required: t === 'setvariable' || t.startsWith('append') },
        ];
        case 'javascriptcode': return [
            { id: 'code', path: ['inputs', 'code'], label: 'p.code', editor: 'code', required: true },
            { id: 'deps', path: ['inputs', 'explicitDependencies'], label: 'p.dependencies', editor: 'json', advanced: true },
        ];
        case 'liquid': return [
            { id: 'content', path: ['inputs', 'content'], label: 'p.content', editor: 'token', required: true },
            { id: 'map', path: ['inputs', 'map', 'name'], label: 'p.mapName', editor: 'token', required: true },
            { id: 'source', path: ['inputs', 'map', 'source'], label: 'p.mapSource', editor: 'select', options: [{ value: 'LogicApp' }, { value: 'IntegrationAccount' }], advanced: true },
        ];
        case 'xslt': return [
            { id: 'content', path: ['inputs', 'content'], label: 'p.content', editor: 'token', required: true },
            { id: 'map', path: ['inputs', 'integrationAccount', 'map', 'name'], label: 'p.mapName', editor: 'token', required: true },
            { id: 'params', path: ['inputs', 'xsltParameters'], label: 'p.mapParameters', editor: 'dict', advanced: true },
            { id: 'options', path: ['inputs', 'transformOptions'], label: 'p.transformOptions', editor: 'select', options: [{ value: 'ApplyXsltOutputAttributes' }], advanced: true },
        ];
        case 'xmlvalidation': return [
            { id: 'content', path: ['inputs', 'content'], label: 'p.content', editor: 'token', required: true },
            { id: 'schema', path: ['inputs', 'integrationAccount', 'schema', 'name'], label: 'p.schemaName', editor: 'token', required: true },
        ];
        case 'workflow': return [
            { id: 'workflow', path: ['inputs', 'host', 'workflow', 'id'], label: 'p.workflow', editor: 'token', required: true },
            { id: 'trigger', path: ['inputs', 'host', 'triggerName'], label: 'p.triggerName', editor: 'token', required: true },
            { id: 'body', path: ['inputs', 'body'], label: 'p.body', editor: 'any', multiline: true },
            { id: 'headers', path: ['inputs', 'headers'], label: 'p.headers', editor: 'dict', advanced: true },
        ];
        default: return undefined;
    }
}

// ── Settings support (the manifests' settings, or the designer's defaults without one) ──────────

export interface SettingSupport {
    timeout: boolean;
    concurrency: 'action' | 'trigger' | false;
    splitOn: boolean;
    conditions: boolean;
    schemaValidation: boolean;
    decompression: boolean;
    asyncPattern: boolean;
    asyncResponse: boolean;
    requestTimeout: boolean;
    suppressHeaders: boolean;
    suppressHeadersOnResponse: boolean;
    paging: boolean;
    chunking: boolean;
    retry: boolean;
    runAfter: boolean;
    secureInputs: boolean;
    secureOutputs: boolean;
    secureErrors: boolean;
    trackingId: boolean;
    trackedProperties: boolean;
}

const SECURE = new Set(['http', 'httpwebhook', 'compose', 'parsejson', 'query', 'select', 'join', 'table', 'response', 'request',
    'wait', 'javascriptcode', 'function', 'invokefunction', 'workflow', 'liquid', 'xslt', 'xmlvalidation', 'apiconnection', 'apiconnectionwebhook',
    'apiconnectionnotification', 'serviceprovider', 'apimanagement', 'flatfileencoding', 'flatfiledecoding', 'integrationaccountartifactlookup']);
const NO_OUTPUTS = new Set(['response', 'wait']);
const RETRY = new Set(['http', 'httpwebhook', 'apiconnection', 'apiconnectionwebhook', 'function', 'workflow', 'serviceprovider', 'apimanagement', 'invokefunction']);
const TIMEOUT = new Set(['http', 'httpwebhook', 'apiconnection', 'apiconnectionwebhook', 'function', 'workflow']);
const NO_TRACKED = new Set(['appendtoarrayvariable', 'appendtostringvariable']);

export function settingSupport(type: string, def: Obj, isTrigger: boolean): SettingSupport {
    const t = type.toLowerCase();
    const action = !isTrigger;
    return {
        timeout: action && TIMEOUT.has(t),
        concurrency: action ? (t === 'foreach' ? 'action' : false) : 'trigger',
        splitOn: isTrigger && def.splitOn !== undefined,
        conditions: isTrigger,
        schemaValidation: isTrigger && t === 'request',
        decompression: action && (t === 'http' || t === 'apiconnection'),
        asyncPattern: action && (t === 'http' || t === 'apiconnection' || t === 'workflow' || t === 'function'),
        asyncResponse: action && t === 'response',
        requestTimeout: action && t === 'http',
        suppressHeaders: action && t === 'http',
        suppressHeadersOnResponse: isTrigger && t === 'request',
        paging: action && (t === 'http' || getAt(def, ['runtimeConfiguration', 'paginationPolicy']) !== undefined),
        chunking: action && t === 'http',
        retry: RETRY.has(t) && !(isTrigger && (t === 'request' || t === 'recurrence')),
        runAfter: action,
        secureInputs: SECURE.has(t),
        secureOutputs: SECURE.has(t) && !NO_OUTPUTS.has(t),
        secureErrors: action && (t === 'http' || t === 'httpwebhook' || t === 'apiconnectionwebhook'),
        trackingId: isTrigger,
        trackedProperties: action && !NO_TRACKED.has(t),
    };
}

// ── About: connector, operation note, documentation ─────────────────────────────────────────────

const DOCS = 'https://learn.microsoft.com/azure/';
export interface OpInfo { connector: Key | string; note?: Key; docs?: string; builtIn: boolean }

const SERVICE_PROVIDERS: Record<string, string> = {
    azureblob: 'Azure Blob Storage', azurefile: 'Azure File Storage', azuretables: 'Azure Table Storage', azurequeues: 'Azure Queues',
    servicebus: 'Service Bus', eventhub: 'Event Hubs', sql: 'SQL Server', keyvault: 'Azure Key Vault', ftp: 'FTP', sftp: 'SFTP',
    smtp: 'SMTP', cosmosdb: 'Azure Cosmos DB', mq: 'IBM MQ', db2: 'IBM DB2', eventgridpublisher: 'Event Grid Publisher',
};

export function opInfo(type: string, def: Obj): OpInfo {
    const t = type.toLowerCase();
    const b = (connector: Key, note?: Key, docs?: string): OpInfo => ({ connector, note, docs: docs && `${DOCS}${docs}`, builtIn: true });
    switch (t) {
        case 'request': return b('about.c.request', 'about.n.request', 'connectors/connectors-native-reqres');
        case 'response': return b('about.c.request', 'about.n.response', 'connectors/connectors-native-reqres');
        case 'http': return b('about.c.http', 'about.n.http', 'connectors/connectors-native-http');
        case 'httpwebhook': return b('about.c.http', 'about.n.httpWebhook', 'connectors/connectors-native-webhook');
        case 'recurrence': return b('about.c.schedule', 'about.n.recurrence', 'connectors/connectors-native-recurrence');
        case 'wait': return b('about.c.schedule', isObj(getAt(def, ['inputs', 'until'])) ? 'about.n.delayUntil' : 'about.n.delay', 'connectors/connectors-native-delay');
        case 'if': return b('about.c.control', 'about.n.if', 'logic-apps/logic-apps-control-flow-conditional-statement');
        case 'switch': return b('about.c.control', 'about.n.switch', 'logic-apps/logic-apps-control-flow-switch-statement');
        case 'foreach': return b('about.c.control', 'about.n.foreach', 'logic-apps/logic-apps-control-flow-loops');
        case 'until': return b('about.c.control', 'about.n.until', 'logic-apps/logic-apps-control-flow-loops');
        case 'scope': return b('about.c.control', 'about.n.scope', 'logic-apps/logic-apps-control-flow-run-steps-group-scopes');
        case 'terminate': return b('about.c.control', 'about.n.terminate', 'logic-apps/logic-apps-workflow-actions-triggers#terminate-action');
        case 'initializevariable': return b('about.c.variables', 'about.n.initVar', 'logic-apps/logic-apps-create-variables-store-values');
        case 'setvariable': return b('about.c.variables', 'about.n.setVar', 'logic-apps/logic-apps-create-variables-store-values');
        case 'incrementvariable': case 'decrementvariable': return b('about.c.variables', 'about.n.incVar', 'logic-apps/logic-apps-create-variables-store-values');
        case 'appendtoarrayvariable': case 'appendtostringvariable': return b('about.c.variables', 'about.n.appendVar', 'logic-apps/logic-apps-create-variables-store-values');
        case 'compose': return b('about.c.data', 'about.n.compose', 'logic-apps/logic-apps-perform-data-operations');
        case 'parsejson': return b('about.c.data', 'about.n.parseJson', 'logic-apps/logic-apps-perform-data-operations');
        case 'query': return b('about.c.data', 'about.n.query', 'logic-apps/logic-apps-perform-data-operations');
        case 'select': return b('about.c.data', 'about.n.select', 'logic-apps/logic-apps-perform-data-operations');
        case 'join': return b('about.c.data', 'about.n.join', 'logic-apps/logic-apps-perform-data-operations');
        case 'table': return b('about.c.data', 'about.n.table', 'logic-apps/logic-apps-perform-data-operations');
        case 'javascriptcode': return b('about.c.inlineCode', 'about.n.code', 'logic-apps/logic-apps-add-run-inline-code');
        case 'liquid': return b('about.c.liquid', 'about.n.liquid', 'logic-apps/logic-apps-enterprise-integration-liquid-transform');
        case 'xslt': case 'xmlvalidation': return b('about.c.xml', t === 'xslt' ? 'about.n.xslt' : 'about.n.xmlValidation', 'logic-apps/logic-apps-enterprise-integration-transform');
        case 'function': case 'invokefunction': return b('about.c.functions', 'about.n.function', 'logic-apps/logic-apps-azure-functions');
        case 'workflow': return b('about.c.workflow', 'about.n.workflow', 'logic-apps/logic-apps-http-endpoint');
        case 'serviceprovider': {
            const id = String(getAt(def, ['inputs', 'serviceProviderConfiguration', 'serviceProviderId']) ?? '');
            const key = id.split('/').pop()?.toLowerCase() ?? '';
            return { connector: SERVICE_PROVIDERS[key] ?? (key || 'Service provider'), builtIn: true };
        }
        case 'apiconnection': case 'apiconnectionwebhook': case 'apiconnectionnotification': {
            const ref = getAt(def, ['inputs', 'host', 'connection', 'referenceName']) ?? getAt(def, ['inputs', 'host', 'connection', 'name']);
            const name = String(ref ?? '').replace(/^@parameters\('\$connections'\)\['([^']+)'\]\['connectionId'\]$/, '$1');
            return { connector: name || type, builtIn: false };
        }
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
    let m = /^(body|outputs|actions|actionBody|actionOutputs)\(\s*'((?:[^']|'')+)'\s*\)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: typeOf(m[2]) ?? 'Compose', label: lastProp(m[3]) ?? (m[1] === 'outputs' ? 'Outputs' : 'Body'), src: m[2] }; }
    m = /^trigger(Body|Outputs)\(\s*\)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: triggerType, label: lastProp(m[2]) ?? m[1], src: TRIGGER_SRC }; }
    m = /^variables\(\s*'((?:[^']|'')+)'\s*\)$/.exec(e);
    if (m) { return { kind: 'token', expr, type: 'InitializeVariable', label: m[1] }; }
    m = /^(?:items\(\s*'(?:[^']|'')+'\s*\)|item\(\s*\))(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: '$item', label: lastProp(m[1]) ?? 'Current item' }; }
    m = /^parameters\(\s*'((?:[^']|'')+)'\s*\)(.*)$/s.exec(e);
    if (m) { return { kind: 'token', expr, type: '$parameter', label: lastProp(m[2]) ?? m[1] }; }
    m = /^appsetting\(\s*'((?:[^']|'')+)'\s*\)$/.exec(e);
    if (m) { return { kind: 'token', expr, type: '$appsetting', label: m[1] }; }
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

/** Brand colour of a token's source (workflow parameters, loop items and expressions as in the designer; an app setting is an expression there). */
export const TOKEN_BRAND: Record<string, string> = { $parameter: '#916F6F', $item: '#486991', $appsetting: '#AD008C', $fx: '#AD008C' };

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
