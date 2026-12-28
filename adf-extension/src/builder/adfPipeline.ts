/**
 * Boundary between the builder's in-memory model and the Azure Data Factory JSON files.
 *
 * Inside the builder a pipeline is a definition { parameters, variables, actions, triggers } where
 * `actions` is a map keyed by activity name, every activity carries `runAfter` ({ "<Prev>": ["SUCCEEDED"] })
 * and a container activity keeps its children beside its own properties:
 *   IfCondition  actions (True branch) · else.actions (False branch)
 *   ForEach      actions
 *   Until        actions
 *   Switch       cases.<value>.actions · default.actions
 * Azure Data Factory stores the same pipeline as properties.activities (an array), `dependsOn`
 * ([{ activity, dependencyConditions }]) and children under typeProperties. This module converts both
 * ways, so the canvas, the checks and the AI keep working on one simple shape while the files in the
 * project are what ADF Studio / ADF Git integration read and deploy.
 * Pure — no vscode import.
 */
import type { Json, JsonObject } from './workflowModel';

const isObj = (v: unknown): v is JsonObject => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Internal status → ADF dependency condition. */
const TO_ADF: Record<string, string> = { SUCCEEDED: 'Succeeded', FAILED: 'Failed', SKIPPED: 'Skipped', COMPLETED: 'Completed', TIMEDOUT: 'Failed' };
const FROM_ADF: Record<string, string> = { succeeded: 'SUCCEEDED', failed: 'FAILED', skipped: 'SKIPPED', completed: 'COMPLETED' };

/**
 * Inside the builder an expression is a plain string that starts with "@" ("@pipeline().parameters.X");
 * the ADF file stores it as { "value": "@…", "type": "Expression" }. Inside bodies and headers text stays as it is:
 * ADF reads "@{…}" in it as string interpolation. A body or a header that is one expression as a whole
 * ("@activity('X').output.value") is an Expression object, as ADF Studio exports it.
 */
const KEEP_PLAIN = new Set(['body', 'headers', 'userProperties']);
const isWholeExpression = (v: unknown): v is string => typeof v === 'string' && /^@(?![@{])/.test(v);
const isExpressionObject = (v: unknown): v is JsonObject => isObj(v) && Object.keys(v).length === 2 && v.type === 'Expression' && typeof v.value === 'string';

function wrapExpressions(v: Json, key?: string): Json {
    if (typeof v === 'string') { return v.startsWith('@') ? { value: v, type: 'Expression' } : v; }
    if (Array.isArray(v)) { return v.map(x => wrapExpressions(x, key)); }
    if (isObj(v)) {
        if (isExpressionObject(v)) { return v; }
        const out: JsonObject = {};
        for (const [k, x] of Object.entries(v)) { out[k] = KEEP_PLAIN.has(k) ? wrapWhole(x as Json, k) : wrapExpressions(x as Json, k); }
        return out;
    }
    return v;
}

/** A body, or one header, that is an expression as a whole. Everything else in them stays text. */
function wrapWhole(v: Json, key: string): Json {
    if (key === 'body') { return isWholeExpression(v) ? { value: v, type: 'Expression' } : v; }
    if (key !== 'headers' || !isObj(v)) { return v; }
    return Object.fromEntries(Object.entries(v).map(([h, x]) => [h, isWholeExpression(x) ? { value: x, type: 'Expression' } : (x as Json)]));
}

function unwrapExpressions(v: Json): Json {
    if (Array.isArray(v)) { return v.map(unwrapExpressions); }
    if (isObj(v)) {
        if (isExpressionObject(v)) { return v.value as string; }
        const out: JsonObject = {};
        for (const [k, x] of Object.entries(v)) { out[k] = unwrapExpressions(x as Json); }
        return out;
    }
    return v;
}

/** Types whose children the builder keeps in `actions` / `else` / `cases` / `default`. */
const CONTAINERS = new Set(['ifcondition', 'foreach', 'until', 'switch']);

function dependsOnOf(runAfter: unknown): Json[] {
    if (!isObj(runAfter)) { return []; }
    return Object.entries(runAfter).map(([activity, st]) => {
        const conditions = [...new Set((Array.isArray(st) ? st : [st]).map(s => TO_ADF[String(s).toUpperCase()] ?? 'Succeeded'))];
        return { activity, dependencyConditions: conditions.length ? conditions : ['Succeeded'] };
    });
}

function runAfterOf(dependsOn: unknown): JsonObject {
    const out: JsonObject = {};
    for (const d of Array.isArray(dependsOn) ? dependsOn : []) {
        if (!isObj(d) || typeof d.activity !== 'string') { continue; }
        const conds = (Array.isArray(d.dependencyConditions) ? d.dependencyConditions : ['Succeeded']).map(c => FROM_ADF[String(c).toLowerCase()] ?? 'SUCCEEDED');
        out[d.activity] = [...new Set(conds)];
    }
    return out;
}

function activitiesOf(actions: unknown): Json[] {
    if (!isObj(actions)) { return []; }
    return Object.entries(actions).filter(([, a]) => isObj(a)).map(([name, a]) => activityToAdf(name, a as JsonObject));
}

function activityToAdf(name: string, a: JsonObject): JsonObject {
    const { runAfter, actions, else: elseBlock, cases, default: dflt, typeProperties, ...rest } = a;
    const type = String(a.type ?? '');
    const tp: JsonObject = isObj(typeProperties) ? clone(typeProperties) : {};
    if (type.toLowerCase() === 'ifcondition') {
        tp.ifTrueActivities = activitiesOf(actions);
        const fals = activitiesOf(isObj(elseBlock) ? elseBlock.actions : undefined);
        if (fals.length) { tp.ifFalseActivities = fals; }
    } else if (type.toLowerCase() === 'foreach' || type.toLowerCase() === 'until') {
        tp.activities = activitiesOf(actions);
    } else if (type.toLowerCase() === 'switch') {
        tp.cases = Object.entries(isObj(cases) ? cases : {}).map(([value, body]) => ({ value, activities: activitiesOf(isObj(body) ? body.actions : undefined) }));
        const d = activitiesOf(isObj(dflt) ? dflt.actions : undefined);
        if (d.length) { tp.defaultActivities = d; }
    } else if (CONTAINERS.has(type.toLowerCase())) {
        tp.activities = activitiesOf(actions);
    }
    const wrapped = wrapExpressions({ ...(rest as JsonObject), ...(Object.keys(tp).length || type ? { typeProperties: tp } : {}) }) as JsonObject;
    const out: JsonObject = { name, ...wrapped };
    out.dependsOn = dependsOnOf(runAfter);
    // Key order as ADF Studio writes it: name, type, dependsOn, policy, userProperties, typeProperties, …
    const order = ['name', 'description', 'type', 'dependsOn', 'policy', 'userProperties', 'typeProperties', 'inputs', 'outputs'];
    const sorted: JsonObject = {};
    for (const k of order) { if (out[k] !== undefined) { sorted[k] = out[k]; } }
    for (const k of Object.keys(out)) { if (sorted[k] === undefined) { sorted[k] = out[k]; } }
    return sorted;
}

function mapOf(list: unknown): JsonObject {
    const out: JsonObject = {};
    for (const a of Array.isArray(list) ? list : []) {
        if (!isObj(a) || typeof a.name !== 'string') { continue; }
        out[a.name] = activityFromAdf(a);
    }
    return out;
}

function activityFromAdf(a: JsonObject): JsonObject {
    const { name: _name, dependsOn, typeProperties, ...rest } = a;
    void _name;
    const out: JsonObject = { ...(unwrapExpressions(rest as JsonObject) as JsonObject) };
    const tp: JsonObject = isObj(typeProperties) ? clone(unwrapExpressions(typeProperties) as JsonObject) : {};
    const type = String(a.type ?? '').toLowerCase();
    if (type === 'ifcondition') {
        out.actions = mapOf(tp.ifTrueActivities);
        delete tp.ifTrueActivities;
        if (Array.isArray(tp.ifFalseActivities) && tp.ifFalseActivities.length) { out.else = { actions: mapOf(tp.ifFalseActivities) }; }
        delete tp.ifFalseActivities;
    } else if (type === 'foreach' || type === 'until') {
        out.actions = mapOf(tp.activities);
        delete tp.activities;
    } else if (type === 'switch') {
        const cases: JsonObject = {};
        for (const c of Array.isArray(tp.cases) ? tp.cases : []) {
            if (isObj(c) && c.value !== undefined) { cases[String(c.value)] = { actions: mapOf(c.activities) }; }
        }
        out.cases = cases;
        if (Array.isArray(tp.defaultActivities) && tp.defaultActivities.length) { out.default = { actions: mapOf(tp.defaultActivities) }; }
        delete tp.cases;
        delete tp.defaultActivities;
    }
    if (Object.keys(tp).length) { out.typeProperties = tp; }
    out.runAfter = runAfterOf(dependsOn);
    return out;
}

/** ADF pipeline file content ({ name, properties }) for a builder definition. */
export function toAdfPipeline(pipelineName: string, definition: JsonObject): JsonObject {
    const properties: JsonObject = {
        ...(typeof definition.description === 'string' && definition.description ? { description: definition.description } : {}),
        activities: activitiesOf(definition.actions),
        ...(isObj(definition.parameters) && Object.keys(definition.parameters).length ? { parameters: clone(definition.parameters) } : {}),
        ...(isObj(definition.variables) && Object.keys(definition.variables).length ? { variables: clone(definition.variables) } : {}),
        ...(definition.concurrency !== undefined ? { concurrency: definition.concurrency } : {}),
        annotations: Array.isArray(definition.annotations) ? clone(definition.annotations) : [],
    };
    if (isObj(definition.folder)) { properties.folder = clone(definition.folder); }
    return { name: pipelineName, properties };
}

/** ADF trigger file content for a builder trigger, bound to the pipeline. */
export function toAdfTrigger(triggerName: string, trigger: JsonObject, pipelineName: string): JsonObject {
    const { typeProperties, parameters, type, ...rest } = trigger;
    const properties: JsonObject = {
        annotations: [],
        runtimeState: 'Stopped',
        pipelines: [{ pipelineReference: { referenceName: pipelineName, type: 'PipelineReference' }, ...(isObj(parameters) ? { parameters: clone(parameters) } : {}) }],
        type: String(type ?? ''),
        ...(isObj(typeProperties) ? { typeProperties: clone(typeProperties) } : {}),
        ...(rest as JsonObject),
    };
    return { name: triggerName, properties };
}

/** Builder definition from an ADF pipeline file ({ name, properties: { activities, … } }). */
export function fromAdfPipeline(raw: JsonObject): { name: string; definition: JsonObject } {
    const p = isObj(raw.properties) ? raw.properties : raw;
    const definition: JsonObject = {
        parameters: isObj(p.parameters) ? clone(p.parameters) : {},
        variables: isObj(p.variables) ? clone(p.variables) : {},
        actions: mapOf(p.activities),
        triggers: {},
    };
    if (typeof p.description === 'string' && p.description) { definition.description = p.description; }
    if (Array.isArray(p.annotations) && p.annotations.length) { definition.annotations = clone(p.annotations); }
    if (p.concurrency !== undefined) { definition.concurrency = p.concurrency as Json; }
    if (isObj(p.folder)) { definition.folder = clone(p.folder); }
    return { name: typeof raw.name === 'string' ? raw.name : '', definition };
}

/** The builder trigger of an ADF trigger file, and the pipelines it starts. */
export function fromAdfTrigger(raw: JsonObject): { name: string; trigger: JsonObject; pipelines: string[] } | undefined {
    const p = isObj(raw.properties) ? raw.properties : undefined;
    if (!p || typeof p.type !== 'string') { return undefined; }
    const pipelines: string[] = [];
    let parameters: JsonObject | undefined;
    for (const x of Array.isArray(p.pipelines) ? p.pipelines : []) {
        const ref = isObj(x) && isObj(x.pipelineReference) ? x.pipelineReference.referenceName : undefined;
        if (typeof ref === 'string') { pipelines.push(ref); if (!parameters && isObj((x as JsonObject).parameters)) { parameters = (x as JsonObject).parameters as JsonObject; } }
    }
    const { annotations: _a, runtimeState: _r, pipelines: _p, type, typeProperties, ...rest } = p;
    void _a; void _r; void _p;
    const trigger: JsonObject = { type, ...(isObj(typeProperties) ? { typeProperties: clone(typeProperties) } : {}), ...(parameters ? { parameters: clone(parameters) } : {}), ...(rest as JsonObject) };
    return { name: typeof raw.name === 'string' ? raw.name : '', trigger, pipelines };
}

/** True for text/JSON that is an ADF pipeline file (properties.activities) rather than a builder definition. */
export function isAdfPipeline(raw: unknown): raw is JsonObject {
    return isObj(raw) && isObj(raw.properties) && Array.isArray((raw.properties as JsonObject).activities);
}
