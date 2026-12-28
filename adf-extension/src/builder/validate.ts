/**
 * Pipeline-level checks for Azure Data Factory (skills/adf-validate).
 * Evidence tiers come from governance-grounding/assets/verified-registry.json, so "UNVERIFIED" here
 * means the same thing in the report, the canvas and the skills: a type or operation the registry has
 * no repo/designer evidence for yet.
 */
import type { VerifiedRegistry } from '../skills/skillsLibrary';
import { getAt } from './assemble';
import { deadHandlers, failureGaps, gapText } from './failurePath';
import { openFactRefs } from './valueControl';
import {
    type JsonObject, type WorkflowDoc, isObject, walkActions, triggersOf, collectStrings, findTodos, RUN_AFTER_STATUSES,
    ancestorsOf, successEnds, writtenVariables, errorHandlingComplete,
} from './workflowModel';

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
    severity: Severity;
    message: string;
    /** Activity or trigger the issue is about (lets the UI select it). */
    target?: string;
    /** Validator rule this mirrors, for traceability. */
    rule?: string;
}

/** Settings of a trigger or activity that hold one value: an object there (a path written twice) is not a valid definition. */
const SINGLE_VALUES = [
    'policy.timeout', 'policy.retry', 'policy.retryIntervalInSeconds', 'policy.secureInput', 'policy.secureOutput',
    'typeProperties.isSequential', 'typeProperties.batchCount', 'typeProperties.firstRowOnly', 'typeProperties.waitOnCompletion',
    'typeProperties.waitTimeInSeconds', 'typeProperties.maxConcurrency', 'typeProperties.variableName',
];

const lower = (xs: string[] | undefined) => (xs ?? []).map(x => x.toLowerCase());

/**
 * Activity / trigger types of Azure Data Factory that the registry may not list yet. One of these is a
 * gap in the registry, not a hallucination, so it is a warning.
 */
const ADF_ACTIVITY_TYPES = new Set(['copy', 'lookup', 'getmetadata', 'delete', 'validation', 'filter', 'foreach', 'ifcondition', 'switch', 'until', 'wait', 'fail', 'setvariable', 'appendvariable', 'executepipeline', 'webactivity', 'webhook', 'azurefunctionactivity', 'sqlserverstoredprocedure', 'script', 'executedataflow', 'databricksnotebook', 'databricksspark', 'databrickssparkpython', 'hdinsighthive', 'hdinsightspark', 'synapsenotebook', 'sparkjob', 'synapsespark', 'custom', 'azuremlexecutepipeline', 'azuredatalakeanalyticsu-sql', 'executessispackage']);
const ADF_TRIGGER_TYPES = new Set(['scheduletrigger', 'tumblingwindowtrigger', 'blobeventstrigger', 'customeventstrigger']);

/** Activity types that call out and should carry an explicit policy (timeout / retry). */
const POLICY_TYPES = new Set(['copy', 'lookup', 'getmetadata', 'delete', 'webactivity', 'azurefunctionactivity', 'sqlserverstoredprocedure', 'script', 'executedataflow', 'databricksnotebook', 'synapsenotebook', 'validation']);

/** Expression strings of a JSON string value: whole '@expr' and '@{expr}' segments. */
export function expressionsIn(s: string): string[] {
    if (!s.includes('@') || s.startsWith('@@')) { return []; }
    if (s.startsWith('@') && !s.startsWith('@{')) { return [s.slice(1)]; }
    const out: string[] = [];
    let i = 0;
    while (i < s.length) {
        if (s[i] === '@' && s[i + 1] === '@') { i += 2; continue; }
        if (s[i] === '@' && s[i + 1] === '{') {
            let j = i + 2, inStr = false, depth = 1;
            for (; j < s.length; j++) {
                const ch = s[j];
                if (inStr) { if (ch === "'") { if (s[j + 1] === "'") { j++; } else { inStr = false; } } }
                else if (ch === "'") { inStr = true; }
                else if (ch === '{') { depth++; }
                else if (ch === '}') { depth--; if (depth === 0) { break; } }
            }
            if (depth !== 0) { out.push('<<UNTERMINATED>>' + s.slice(i + 2)); return out; }
            out.push(s.slice(i + 2, j));
            i = j + 1;
            continue;
        }
        i++;
    }
    return out;
}

/** Balanced quotes/parens/brackets and known function names (validator EXP-01). */
export function checkExpression(expr: string, known: Set<string> | undefined): string[] {
    const problems: string[] = [];
    if (expr.startsWith('<<UNTERMINATED>>')) { return [`unterminated @{ … } in: ${expr.slice(16, 80)}`]; }
    let paren = 0, bracket = 0, inStr = false;
    for (let i = 0; i < expr.length; i++) {
        const ch = expr[i];
        if (inStr) { if (ch === "'") { if (expr[i + 1] === "'") { i++; } else { inStr = false; } } continue; }
        if (ch === "'") { inStr = true; }
        else if (ch === '(') { paren++; }
        else if (ch === ')') { paren--; }
        else if (ch === '[') { bracket++; }
        else if (ch === ']') { bracket--; }
        if (paren < 0 || bracket < 0) { break; }
    }
    if (inStr) { problems.push(`unbalanced quotes in: ${expr.slice(0, 80)}`); }
    if (paren !== 0) { problems.push(`unbalanced parentheses in: ${expr.slice(0, 80)}`); }
    if (bracket !== 0) { problems.push(`unbalanced brackets in: ${expr.slice(0, 80)}`); }
    if (known && known.size) {
        // Function names = identifiers directly followed by "(" outside string literals.
        const stripped = expr.replace(/'(?:[^']|'')*'/g, "''");
        for (const m of stripped.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
            if (!known.has(m[1].toLowerCase())) { problems.push(`unknown function '${m[1]}' in: ${expr.slice(0, 80)}`); }
        }
    }
    return problems;
}

function hasCycle(siblings: JsonObject): string | undefined {
    const state = new Map<string, number>();
    let found: string | undefined;
    const visit = (n: string) => {
        if (found) { return; }
        state.set(n, 1);
        const a = siblings[n];
        const ra = isObject(a) && isObject(a.runAfter) ? Object.keys(a.runAfter) : [];
        for (const p of ra) {
            if (!(p in siblings)) { continue; }
            if (state.get(p) === 1) { found = `${p} -> ${n}`; return; }
            if (!state.get(p)) { visit(p); }
        }
        state.set(n, 2);
    };
    for (const n of Object.keys(siblings)) { if (!state.get(n)) { visit(n); } }
    return found;
}

const tp = (a: JsonObject): JsonObject => (isObject(a.typeProperties) ? a.typeProperties : {});
/** A literal (not an expression, not a <TODO:…>) string. */
const isLiteral = (v: unknown): v is string => typeof v === 'string' && !v.includes('@') && !v.includes('<TODO:');
/** The string of a plain value or of an { value, type: 'Expression' } object. */
const textOf = (v: unknown): string => (typeof v === 'string' ? v : isObject(v) && typeof v.value === 'string' ? v.value : '');

/** A Web activity that reads a secret from the Key Vault REST API: a vault host or its managed identity resource, and a /secrets path. */
function readsSecret(a: JsonObject): boolean {
    if (String(a.type ?? '').toLowerCase() !== 'webactivity') { return false; }
    const p = tp(a);
    const url = textOf(p.url);
    const resource = isObject(p.authentication) ? textOf(p.authentication.resource) : '';
    return /secrets\//i.test(url) && /vault\.azure\.net/i.test(`${url} ${resource}`);
}

export interface ValidateOptions {
    requireFailureHandler?: boolean;
    /**
     * How a failure that leaves the run Succeeded counts (ERR-03): 'off' while outline steps are still open (the
     * failure path may be one of them), 'error' for a finished build; a warning otherwise.
     */
    failurePath?: 'off' | 'warning' | 'error';
}

export function validateWorkflow(doc: WorkflowDoc, reg: VerifiedRegistry | undefined, opts: ValidateOptions = {}): Issue[] {
    const issues: Issue[] = [];
    const err = (message: string, target?: string, rule?: string) => issues.push({ severity: 'error', message, target, rule });
    const warn = (message: string, target?: string, rule?: string) => issues.push({ severity: 'warning', message, target, rule });
    const info = (message: string, target?: string, rule?: string) => issues.push({ severity: 'info', message, target, rule });
    const def = doc.definition;
    const checkSingleValues = (name: string, node: JsonObject) => {
        for (const path of SINGLE_VALUES) {
            const v = getAt(node, path);
            if (typeof v === 'object' && v !== null && !(isObject(v) && v.type === 'Expression')) { err(`'${name}' has ${JSON.stringify(v).slice(0, 80)} at ${path}, where a single value belongs`, name); }
        }
    };

    // ── Trigger ──
    const triggers = triggersOf(def);
    const tNames = Object.keys(triggers);
    if (tNames.length > 1) { err(`The builder writes one trigger per pipeline (found ${tNames.length})`, undefined, 'TRG-01'); }
    if (tNames.length === 0) { info('No trigger: the pipeline runs only when started by hand, by another pipeline (Execute Pipeline) or by the API', undefined, 'TRG-01'); }
    const knownTriggerTypes = new Set([...lower(reg?.triggerTypes?.verifiedInRepo), ...lower(reg?.triggerTypes?.coreWdl)]);
    for (const tn of tNames) {
        const t = triggers[tn];
        if (!isObject(t)) { err(`Trigger '${tn}' is not an object`, tn); continue; }
        checkSingleValues(tn, t);
        const type = String(t.type ?? '');
        const lt = type.toLowerCase();
        if (reg && knownTriggerTypes.size && !knownTriggerTypes.has(lt)) {
            if (ADF_TRIGGER_TYPES.has(lt)) { warn(`Trigger '${tn}' has type '${type}', a valid type that is not in verified-registry.json yet — needs designer-export/repo evidence`, tn); }
            else { err(`Trigger '${tn}' has unknown type '${type}' (not in verified-registry.json)`, tn); }
        }
        const props = tp(t);
        if (lt === 'scheduletrigger' || lt === 'tumblingwindowtrigger') {
            const rec = isObject(props.recurrence) ? props.recurrence : props;
            if (!rec.timeZone) { warn(`${type} '${tn}' has no timeZone (use UTC)`, tn, 'TRG-04'); }
            if (!rec.startTime) { warn(`${type} '${tn}' has no startTime`, tn, 'TRG-04'); }
        }
        if (lt === 'tumblingwindowtrigger') {
            const mc = props.maxConcurrency;
            if (mc === undefined) { warn(`Tumbling window trigger '${tn}' has no maxConcurrency`, tn, 'TRG-05'); }
        }
    }

    // ── Activities ──
    const knownActionTypes = new Set([...lower(reg?.actionTypes?.verifiedInRepo), ...lower(reg?.actionTypes?.coreWdl), ...lower(reg?.actionTypes?.documentedUnverified)]);
    const unverifiedActionTypes = new Set(lower(reg?.actionTypes?.documentedUnverified));
    const names: string[] = [];
    const secretReaders = new Set<string>();
    walkActions(def, (n, a) => { if (readsSecret(a)) { secretReaders.add(n); } });
    const containers = new Map<string, JsonObject>();
    const declaredVars = new Set(Object.keys(isObject(def.variables) ? def.variables : {}));
    walkActions(def, (name, a, containerId, siblings) => {
        names.push(name);
        containers.set(containerId, siblings);
        const owner = containerId === '$root' ? undefined : containerId.split('#')[0];
        const type = String(a.type ?? '');
        const lt = type.toLowerCase();
        if (!type) { err(`'${name}' has no type`, name); return; }
        if (name.length > 55) { err(`Activity name longer than 55 characters: ${name}`, name, 'standard.naming.activities'); }
        if (/[.'"%&\\:/+?#*<>]/.test(name)) { err(`Activity name '${name}' contains a character ADF does not allow (. ' " % & \\ : / + ? # * < >)`, name, 'standard.naming.activities'); }

        if (reg && knownActionTypes.size) {
            if (unverifiedActionTypes.has(lt)) { warn(`UNVERIFIED activity type '${type}' ('${name}') — needs designer-export/repo evidence`, name); }
            else if (!knownActionTypes.has(lt)) {
                if (ADF_ACTIVITY_TYPES.has(lt)) { warn(`'${name}' has activity type '${type}', a valid type that is not in verified-registry.json yet — needs designer-export/repo evidence`, name); }
                else { err(`'${name}' has unknown activity type '${type}' (not in verified-registry.json)`, name); }
            }
        }

        const ra = isObject(a.runAfter) ? a.runAfter : {};
        for (const [p, st] of Object.entries(ra)) {
            if (!(p in siblings)) { err(`'${name}' depends on '${p}', which is not an activity in the same container`, name, 'GEN-06'); }
            for (const s of Array.isArray(st) ? st : []) {
                if (!RUN_AFTER_STATUSES.includes(String(s).toUpperCase())) { err(`'${name}' has invalid dependency condition '${s}' (use Succeeded, Failed, Skipped or Completed)`, name); }
            }
        }

        checkSingleValues(name, a);

        const props = tp(a);
        if (POLICY_TYPES.has(lt) && !isObject(a.policy)) {
            warn(`${type} '${name}' has no explicit policy (timeout and retry) — the default timeout is 12 hours`, name, 'ACT-01');
        } else if (isObject(a.policy) && a.policy.timeout === '7.00:00:00') {
            warn(`${type} '${name}' keeps the 7-day timeout — set one that fits the job`, name, 'ACT-01');
        }

        if (lt === 'copy') {
            const ins = Array.isArray(a.inputs) ? a.inputs : [];
            const outs = Array.isArray(a.outputs) ? a.outputs : [];
            if (!ins.length || !outs.length) { err(`Copy '${name}' needs an input and an output dataset reference`, name, 'ACT-02'); }
            if (!isObject(props.source) || !isObject(props.sink)) { err(`Copy '${name}' needs typeProperties.source and typeProperties.sink`, name, 'ACT-02'); }
            if (isObject(props.source) && isObject(props.sink) && props.enableStaging === undefined && props.parallelCopies === undefined && props.dataIntegrationUnits === undefined) {
                info(`Copy '${name}' uses the default parallelism and DIU — set them only when the volume needs it`, name, 'ACT-03');
            }
        }
        if (lt === 'webactivity') {
            const url = props.url;
            if (isLiteral(textOf(url)) && textOf(url) && !/<TODO:/.test(textOf(url))) {
                err(`WebActivity '${name}' url is hard-coded — take it from a global parameter or pipeline parameter`, name, 'ACT-04');
            }
            if (isObject(props.headers)) {
                for (const [h, v] of Object.entries(props.headers)) {
                    if (/key|authorization|secret|token/i.test(h) && isLiteral(v)) {
                        err(`WebActivity '${name}' header '${h}' is a literal — read the secret from Key Vault (a WebActivity on the vault) or use managed identity authentication`, name, 'ACT-05');
                    }
                }
            }
            if (isObject(props.authentication) && textOf((props.authentication as JsonObject).password) && isLiteral(textOf((props.authentication as JsonObject).password))) {
                err(`WebActivity '${name}' authentication password is a literal — use Key Vault or managed identity`, name, 'ACT-05');
            }
        }
        if (lt === 'webactivity') {
            const policy: JsonObject = isObject(a.policy) ? a.policy : {};
            if (readsSecret(a) && policy.secureOutput !== true) { warn(`WebActivity '${name}' reads a secret from Key Vault without secureOutput — the value is shown in the run history`, name, 'ACT-15'); }
            // The activity that uses what a Key Vault call returned.
            const sources = collectStrings({ headers: props.headers ?? null, body: props.body ?? null, authentication: props.authentication ?? null }).flatMap(s => [...s.matchAll(/\bactivity\s*\(\s*'((?:[^']|'')+)'\s*\)\.output/gi)].map(m => m[1].replace(/''/g, "'")));
            const secret = sources.find(s => secretReaders.has(s));
            if (secret && policy.secureInput !== true) { warn(`WebActivity '${name}' sends the secret of '${secret}' without secureInput — the value is shown in the run history`, name, 'ACT-15'); }
        }
        if (lt === 'executepipeline') {
            const ref = isObject(props.pipeline) ? props.pipeline : undefined;
            if (!ref || typeof ref.referenceName !== 'string') { err(`ExecutePipeline '${name}' needs typeProperties.pipeline.referenceName`, name, 'ACT-06'); }
            if (props.waitOnCompletion === undefined) { warn(`ExecutePipeline '${name}' does not say waitOnCompletion — set true when later steps need its result`, name, 'ACT-06'); }
        }
        if (lt === 'lookup' && props.firstRowOnly === undefined) { info(`Lookup '${name}' does not set firstRowOnly (default true) — set false to get a set (max 5000 rows / 4 MB)`, name, 'ACT-07'); }
        if (lt === 'foreach') {
            if (props.items === undefined) { err(`ForEach '${name}' needs typeProperties.items`, name, 'LOOP-02'); }
            if (props.isSequential === undefined && props.batchCount === undefined) { warn(`ForEach '${name}' does not set isSequential or batchCount (the default runs up to 20 iterations in parallel)`, name, 'LOOP-04'); }
            if (typeof props.batchCount === 'number' && props.batchCount > 50) { err(`ForEach '${name}' batchCount ${props.batchCount} is above the maximum of 50`, name, 'LOOP-04'); }
        }
        if (lt === 'until') {
            if (props.expression === undefined) { err(`Until '${name}' needs typeProperties.expression`, name, 'LOOP-10'); }
            if (!props.timeout) { err(`Until '${name}' must set typeProperties.timeout (the default is 7 days)`, name, 'LOOP-10'); }
        }
        if (lt === 'ifcondition' && props.expression === undefined) { err(`IfCondition '${name}' needs typeProperties.expression`, name, 'COND-01'); }
        if (lt === 'switch') {
            if (props.on === undefined) { err(`Switch '${name}' needs typeProperties.on`, name, 'COND-02'); }
            if (!a.default) { warn(`Switch '${name}' has no default`, name, 'COND-02'); }
        }
        if (lt === 'setvariable' || lt === 'appendvariable') {
            const vn = props.variableName;
            if (typeof vn === 'string' && !declaredVars.has(vn) && !/^pipelineReturnValue$/i.test(vn)) { err(`${type} '${name}' sets variable '${vn}', which the pipeline does not declare`, name, 'VAR-01'); }
        }
        if (lt === 'fail' && (!props.message || !props.errorCode)) { warn(`Fail '${name}' should set both message and errorCode`, name, 'ERR-03'); }
        // Nesting limits (ADF): ForEach/Until cannot hold ForEach/Until; If/Switch cannot hold If/Switch.
        if (owner) {
            const ownerAction = siblingsOwner(def, owner);
            const ot = String(ownerAction?.type ?? '').toLowerCase();
            if ((ot === 'foreach' || ot === 'until') && (lt === 'foreach' || lt === 'until')) {
                err(`${type} '${name}' is inside ${ownerAction?.type} '${owner}' — ADF does not allow ForEach/Until inside ForEach/Until; move it to a child pipeline (ExecutePipeline)`, name, 'LOOP-14');
            }
            if ((ot === 'ifcondition' || ot === 'switch') && (lt === 'ifcondition' || lt === 'switch')) {
                err(`${type} '${name}' is inside ${ownerAction?.type} '${owner}' — ADF does not allow If/Switch inside If/Switch; move it to a child pipeline (ExecutePipeline)`, name, 'COND-03');
            }
            if (ot === 'foreach' && (lt === 'setvariable' || lt === 'appendvariable') && ownerAction && tp(ownerAction).isSequential !== true) {
                warn(`${type} '${name}' sets a pipeline variable inside the parallel ForEach '${owner}' — iterations overwrite each other; set isSequential true`, name, 'LOOP-05');
            }
        }
    });

    const seen = new Set<string>();
    for (const n of names) {
        if (seen.has(n)) { err(`Duplicate activity name '${n}'`, n); }
        seen.add(n);
    }
    for (const [cid, siblings] of containers) {
        const cyc = hasCycle(siblings);
        if (cyc) { err(`Dependency cycle in ${cid === '$root' ? 'the top level' : `'${cid}'`}: ${cyc}`); continue; }
        const where = cid === '$root' ? 'the top level' : `'${cid}'`;
        const sibNames = Object.keys(siblings).filter(n => isObject(siblings[n]));
        const anc = new Map(sibNames.map(n => [n, ancestorsOf(siblings, n)]));
        const parallel = (a: string, b: string) => a !== b && !anc.get(a)!.has(b) && !anc.get(b)!.has(a);
        // CPX-03: two parallel branches never write the same variable (race).
        const writes = new Map(sibNames.map(n => [n, writtenVariables(siblings[n])]));
        const reported = new Set<string>();
        for (const a of sibNames) {
            for (const b of sibNames) {
                if (a >= b || !parallel(a, b)) { continue; }
                for (const v of writes.get(a)!.filter(x => writes.get(b)!.includes(x))) {
                    const key = `${v}|${[a, b].sort().join('|')}`;
                    if (reported.has(key)) { continue; }
                    reported.add(key);
                    err(`Variable '${v}' is set in two parallel branches ('${a}' and '${b}') in ${where} — a race (CPX-03)`, b, 'CPX-03');
                }
            }
        }
        // A Fail activity ends the run: it must not cut off a parallel branch that is still running.
        const ends = successEnds(siblings);
        for (const t of ends.filter(n => String((siblings[n] as JsonObject).type ?? '').toLowerCase() === 'fail')) {
            const still = ends.filter(e => e !== t && parallel(e, t));
            if (still.length) { warn(`'${t}' can run before the parallel branch ending at ${still.map(x => `'${x}'`).join(', ')} finishes in ${where} — join the branches first (pattern P1)`, t, 'pattern.P1'); }
        }
    }

    // ── Failure handling ──
    if (opts.requireFailureHandler !== false && names.length && !errorHandlingComplete(def)) {
        warn(`No failure handler: add an activity that runs after a Failed dependency (an audit/alert call, a stored procedure or a Fail activity) so a failure is reported`, undefined, 'ERR-01');
    }
    if (opts.failurePath !== 'off' && opts.requireFailureHandler !== false && errorHandlingComplete(def)) {
        const gaps = failureGaps(doc);
        for (const g of gaps.filter(x => x.kind !== 'unseen')) { (opts.failurePath === 'error' && g.kind === 'masked' ? err : warn)(gapText(g), g.activity, 'ERR-03'); }
        const unseen = gaps.filter(x => x.kind === 'unseen').map(x => x.activity);
        if (unseen.length) { warn(unseen.length === 1 ? gapText({ activity: unseen[0], kind: 'unseen', ends: [] }) : `No failure handler runs when one of these fails: ${unseen.map(n => `'${n}'`).join(', ')} (ERR-06)`, unseen[0], 'ERR-06'); }
        for (const h of deadHandlers(doc)) { warn(`'${h.handler}' runs only when ${h.waitsFor.map(n => `'${n}'`).join(' and ')} all fail, because dependencies are an AND — give each its own handler, or use the last one with Failed and Skipped (ERR-01)`, h.handler, 'ERR-01'); }
    }

    // ── Expressions (EXP-01) ──
    const known = reg?.expressionFunctions?.coreWdl ? new Set(reg.expressionFunctions.coreWdl.map(f => f.toLowerCase())) : undefined;
    const exprProblems = new Set<string>();
    for (const s of collectStrings(def)) {
        for (const e of expressionsIn(s)) {
            for (const p of checkExpression(e, known)) { exprProblems.add(p); }
        }
    }
    for (const p of Array.from(exprProblems).slice(0, 25)) { err(`Expression: ${p}`, undefined, 'EXP-01'); }

    // A fact reference is the tool's own notation: one that is still here would be deployed as text.
    const refs = openFactRefs(def);
    if (refs.length) { err(`Fact reference ${refs.map(r => `{{${r}}}`).join(', ')} was not replaced by its value`, undefined, 'FACT-REF'); }

    // ── User properties: a list of names and values on an activity, five at most (Azure Data Factory monitoring) ──
    walkActions(def, (name, a) => {
        const up = a.userProperties;
        if (up === undefined) { return; }
        if (!Array.isArray(up) || up.some(p => !isObject(p) || typeof p.name !== 'string' || p.value === undefined)) { err(`User properties of '${name}' must be a list of { "name", "value" }`, name, 'setting.userProperties'); return; }
        if (up.length > 5) { warn(`'${name}' has ${up.length} user properties — Microsoft documents five at most`, name, 'setting.userProperties'); }
    });

    const todos = findTodos(def);
    if (todos.length) { info(`${todos.length} <TODO:…> placeholder(s) to resolve before deployment`, undefined, 'GEN-05'); }
    return issues;
}

/** The activity named `owner` anywhere in the pipeline. */
function siblingsOwner(def: JsonObject, owner: string): JsonObject | undefined {
    let found: JsonObject | undefined;
    walkActions(def, (n, a) => { if (!found && n === owner) { found = a; } });
    return found;
}
