/**
 * Workflow-level checks ported from skills/logicapps-validate/scripts/validate-logicapp.ps1
 * (the PowerShell validator stays the authority — run it on the saved project when pwsh exists).
 * Evidence tiers come from governance-grounding/assets/verified-registry.json, exactly like the
 * PowerShell validator, so "UNVERIFIED" here means the same thing as there.
 */
import type { VerifiedRegistry } from '../skills/skillsLibrary';
import { getAt } from './assemble';
import { gapText, settlementGaps } from './settlement';
import { openFactRefs } from './valueControl';
import { undocumentedResults, unseenFailures, unseenText } from './catchView';
import {
    type JsonObject, type WorkflowDoc, isObject, walkActions, triggersOf, collectStrings, findTodos, RUN_AFTER_STATUSES,
    ancestorsOf, successEnds, writtenVariables,
} from './workflowModel';

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
    severity: Severity;
    message: string;
    /** Action or trigger the issue is about (lets the UI select it). */
    target?: string;
    /** Validator rule this mirrors, for traceability. */
    rule?: string;
}

/** Settings of a trigger or action that hold one value: an object there (a path written twice) is not a valid definition. */
const SINGLE_VALUES = [
    'limit.timeout', 'limit.count', 'operationOptions', 'splitOn', 'runtimeConfiguration.concurrency.runs', 'runtimeConfiguration.concurrency.repetitions',
    'runtimeConfiguration.concurrency.maximumWaitingRuns', 'runtimeConfiguration.contentTransfer.transferMode',
    'runtimeConfiguration.paginationPolicy.minimumItemCount', 'correlation.clientTrackingId',
];

const lower = (xs: string[] | undefined) => (xs ?? []).map(x => x.toLowerCase());

/**
 * Action / trigger types of the Workflow Definition Language (and the Standard built-ins) that the registry
 * may not list yet. One of these is a gap in the registry, not a hallucination, so it is a warning.
 */
const WDL_ACTION_TYPES = new Set(['apiconnection', 'apiconnectionwebhook', 'appendtoarrayvariable', 'appendtostringvariable', 'compose', 'decrementvariable', 'foreach', 'function', 'http', 'httpwebhook', 'if', 'incrementvariable', 'initializevariable', 'join', 'parsejson', 'query', 'response', 'scope', 'select', 'serviceprovider', 'setvariable', 'switch', 'table', 'terminate', 'until', 'wait', 'workflow', 'xslt', 'liquid', 'xmlvalidation', 'flatfiledecoding', 'flatfileencoding', 'csharpscriptcode', 'javascriptcode', 'agent']);
const WDL_TRIGGER_TYPES = new Set(['request', 'recurrence', 'http', 'httpwebhook', 'apiconnection', 'apiconnectionnotification', 'apiconnectionwebhook', 'serviceprovider', 'workflow', 'slidingwindow']);

function opTier(reg: VerifiedRegistry | undefined, spId: string, opId: string): 'verified' | 'unverified' | 'unknown' | 'skip' {
    if (!reg?.serviceProviderOperations) { return 'skip'; }
    const match = (o: { serviceProviderId: string; operationId: string }) => o.serviceProviderId === spId && o.operationId === opId;
    if ((reg.serviceProviderOperations.verifiedInRepo ?? []).some(match)) { return 'verified'; }
    if ((reg.serviceProviderOperations.documentedUnverified ?? []).some(match)) { return 'unverified'; }
    return 'unknown';
}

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

/** Balanced quotes/parens/brackets and known function names (validator B-407). */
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

export interface ValidateOptions {
    requireTryCatch?: boolean;
    /**
     * How a peek-lock path that settles nothing counts (ERR-04): 'off' while outline steps are still open (the
     * settlement may be one of them), 'error' for a finished build; a warning otherwise.
     */
    settlement?: 'off' | 'warning' | 'error';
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
            if (typeof v === 'object' && v !== null) { err(`'${name}' has ${JSON.stringify(v).slice(0, 80)} at ${path}, where a single value belongs`, name); }
        }
    };

    if (!['stateful', 'stateless'].includes(String(doc.kind).toLowerCase())) { err(`'kind' must be Stateful or Stateless (is '${doc.kind}')`); }

    // ── Trigger ──
    const triggers = triggersOf(def);
    const tNames = Object.keys(triggers);
    if (tNames.length !== 1) { err(`A workflow must have exactly one trigger (found ${tNames.length})`, undefined, 'TRG-01'); }
    const knownTriggerTypes = new Set([...lower(reg?.triggerTypes?.verifiedInRepo), ...lower(reg?.triggerTypes?.coreWdl)]);
    let isHttp = false;
    for (const tn of tNames) {
        const t = triggers[tn];
        if (!isObject(t)) { err(`Trigger '${tn}' is not an object`, tn); continue; }
        checkSingleValues(tn, t);
        const type = String(t.type ?? '');
        if (type.toLowerCase() === 'request') { isHttp = true; }
        if (reg && knownTriggerTypes.size && !knownTriggerTypes.has(type.toLowerCase())) {
            if (WDL_TRIGGER_TYPES.has(type.toLowerCase())) { warn(`Trigger '${tn}' has type '${type}', a valid type that is not in verified-registry.json yet — needs designer-export/repo evidence`, tn); }
            else { err(`Trigger '${tn}' has unknown type '${type}' (not in verified-registry.json)`, tn); }
        }
        const inputs = isObject(t.inputs) ? t.inputs : {};
        const spc = isObject(inputs.serviceProviderConfiguration) ? inputs.serviceProviderConfiguration : undefined;
        const params = isObject(inputs.parameters) ? inputs.parameters : {};
        const isBatch = params.maxMessageCount !== undefined;
        if (spc && /peekLock/i.test(String(spc.operationId ?? '')) && !t.splitOn && !isBatch) {
            err(`Peek-lock trigger '${tn}' is missing splitOn (or maxMessageCount for a batch trigger)`, tn, 'TRG-02');
        }
        if (isBatch) { warn(`UNVERIFIED trigger parameter 'maxMessageCount' on '${tn}' — confirm with a designer export`, tn); }
        if (spc) {
            const tier = opTier(reg, String(spc.serviceProviderId ?? ''), String(spc.operationId ?? ''));
            if (tier === 'unverified') { warn(`UNVERIFIED operation '${spc.operationId}' on trigger '${tn}' — needs repo/designer evidence`, tn); }
            if (tier === 'unknown') { warn(`UNKNOWN operation '${spc.operationId}' (${spc.serviceProviderId}) on trigger '${tn}' — not in verified-registry.json`, tn); }
        }
        if (type.toLowerCase() === 'recurrence') {
            const rec = isObject(t.recurrence) ? t.recurrence : {};
            if (!rec.timeZone) { warn(`Recurrence trigger '${tn}' has no timeZone (use UTC)`, tn); }
        }
    }

    // ── Actions ──
    const knownActionTypes = new Set([...lower(reg?.actionTypes?.verifiedInRepo), ...lower(reg?.actionTypes?.coreWdl), ...lower(reg?.actionTypes?.documentedUnverified)]);
    const unverifiedActionTypes = new Set(lower(reg?.actionTypes?.documentedUnverified));
    const names: string[] = [];
    let responseCount = 0;
    const containers = new Map<string, JsonObject>();

    walkActions(def, (name, a, containerId, siblings) => {
        names.push(name);
        containers.set(containerId, siblings);
        const type = String(a.type ?? '');
        const lt = type.toLowerCase();
        if (!type) { err(`'${name}' has no type`, name); return; }
        if (lt === 'response') { responseCount++; }
        if (name.length > 80) { err(`Action name longer than 80 characters: ${name}`, name, 'standard.naming.actions'); }
        if (/[.'"]/.test(name)) { err(`Action name '${name}' contains . ' or "`, name, 'standard.naming.actions'); }

        if (reg && knownActionTypes.size) {
            if (unverifiedActionTypes.has(lt)) { warn(`UNVERIFIED action type '${type}' ('${name}') — needs designer-export/repo evidence`, name); }
            else if (!knownActionTypes.has(lt)) {
                if (WDL_ACTION_TYPES.has(lt)) { warn(`'${name}' has action type '${type}', a valid type that is not in verified-registry.json yet — needs designer-export/repo evidence`, name); }
                else { err(`'${name}' has unknown action type '${type}' (not in verified-registry.json)`, name); }
            }
        }

        const ra = isObject(a.runAfter) ? a.runAfter : {};
        for (const [p, st] of Object.entries(ra)) {
            if (!(p in siblings)) { err(`'${name}' runs after '${p}', which is not an action in the same scope`, name, 'GEN-06'); }
            for (const s of Array.isArray(st) ? st : []) {
                if (!RUN_AFTER_STATUSES.includes(String(s).toUpperCase())) { err(`'${name}' has invalid runAfter status '${s}'`, name); }
            }
        }

        checkSingleValues(name, a);

        const inputs = isObject(a.inputs) ? a.inputs : {};
        if (lt === 'initializevariable' && containerId !== '$root') { err(`InitializeVariable '${name}' must be at the top level`, name); }
        if (lt === 'initializevariable' && opts.settlement !== 'off' && Array.isArray(inputs.variables) && !inputs.variables.length) {
            warn(`InitializeVariable '${name}' declares no variable — add the variables the workflow uses, or remove the action`, name);
        }
        if (lt === 'http') {
            if (!inputs.retryPolicy) { err(`Http '${name}' is missing an explicit retryPolicy`, name, 'R6'); }
            if (typeof inputs.uri === 'string' && !/appsetting\(|variables\(|parameters\(|body\(|outputs\(|<TODO:/i.test(inputs.uri)) {
                err(`Http '${name}' uri is hard-coded — take it from an app setting`, name);
            }
            if (isObject(inputs.headers)) {
                for (const [h, v] of Object.entries(inputs.headers)) {
                    if (/key|authorization|secret/i.test(h) && !String(v).includes('@') && !String(v).includes('<TODO:')) {
                        err(`Http '${name}' header '${h}' is a literal — use appsetting() or a token from a prior action`, name);
                    }
                }
            }
        }
        const spc = isObject(inputs.serviceProviderConfiguration) ? inputs.serviceProviderConfiguration : undefined;
        if (spc) {
            const tier = opTier(reg, String(spc.serviceProviderId ?? ''), String(spc.operationId ?? ''));
            if (tier === 'unverified') { warn(`UNVERIFIED operation '${spc.operationId}' in '${name}' — needs repo/designer evidence`, name); }
            if (tier === 'unknown') { warn(`UNKNOWN operation '${spc.operationId}' (${spc.serviceProviderId}) in '${name}' — not in verified-registry.json`, name); }
            const params = isObject(inputs.parameters) ? inputs.parameters : {};
            for (const [pk, pv] of Object.entries(params)) {
                if (['containerName', 'databaseId', 'containerId', 'tableName', 'queueName'].includes(pk) && typeof pv === 'string' && !pv.includes('@') && !pv.includes('<TODO:')) {
                    warn(`'${name}' parameter '${pk}' is a literal ('${pv}') — use appsetting()`, name);
                }
            }
        }
        if (lt === 'liquid') {
            const kind = String(a.kind ?? '');
            if (lower(reg?.liquidKinds?.documentedUnverified).includes(kind.toLowerCase())) { warn(`UNVERIFIED Liquid kind '${kind}' in '${name}'`, name); }
            else if (reg?.liquidKinds && !lower(reg.liquidKinds.verifiedInRepo).includes(kind.toLowerCase())) { err(`Liquid '${name}' has invalid kind '${kind}'`, name); }
        }
        if ((lt === 'liquid' || lt === 'xslt') && !/transform/i.test(name)) {
            warn(`${type} action '${name}' should contain 'Transform' (Catch treats it as non-recoverable)`, name, 'standard.naming.actions');
        }
        if (lt === 'foreach' && !/coalesce\(/.test(String(a.foreach ?? ''))) { warn(`Foreach '${name}' source is not wrapped in coalesce(...)`, name); }
        if (lt === 'until') {
            const limit = isObject(a.limit) ? a.limit : {};
            if (!limit.count || !limit.timeout) { err(`Until '${name}' must set limit.count and limit.timeout`, name); }
        }
        if (lt === 'switch' && !a.default) { warn(`Switch '${name}' has no default`, name); }
        if (lt === 'if' && !a.else) { warn(`If '${name}' has no else branch`, name); }
    });

    const seen = new Set<string>();
    for (const n of names) {
        if (seen.has(n)) { err(`Duplicate action name '${n}'`, n); }
        seen.add(n);
    }
    for (const [cid, siblings] of containers) {
        const cyc = hasCycle(siblings);
        if (cyc) { err(`runAfter cycle in ${cid === '$root' ? 'the top level' : `'${cid}'`}: ${cyc}`); continue; }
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
        // A Response / Terminate must not finish the run while another branch is still running.
        const ends = successEnds(siblings);
        for (const t of ends.filter(n => ['response', 'terminate'].includes(String((siblings[n] as JsonObject).type ?? '').toLowerCase()))) {
            const still = ends.filter(e => e !== t && parallel(e, t));
            if (still.length) { warn(`'${t}' can run before the parallel branch ending at ${still.map(x => `'${x}'`).join(', ')} finishes in ${where} — join the branches first (pattern P1)`, t, 'pattern.P1'); }
        }
    }

    // ── Structure: Try / Catch (validator) ──
    const top = isObject(def.actions) ? def.actions : {};
    const tryName = ['Try', 'Scope-Try', 'Scope_Try'].find(n => isObject(top[n]));
    const catchName = ['Catch', 'Scope-Catch', 'Scope_Catch'].find(n => isObject(top[n]));
    if (opts.requireTryCatch !== false) {
        if (!tryName) { warn(`No top-level 'Try' (or 'Scope-Try') scope — the project validator requires one`, undefined, 'standard.skeleton'); }
        else if (!catchName) { warn(`No top-level 'Catch' (or 'Scope-Catch') scope after '${tryName}'`, tryName, 'standard.skeleton'); }
        else {
            const c = top[catchName] as JsonObject;
            const ra = isObject(c.runAfter) ? c.runAfter : {};
            const st = Array.isArray(ra[tryName]) ? (ra[tryName] as string[]).map(s => s.toUpperCase()) : undefined;
            if (!st) { err(`${catchName} must run after ${tryName}`, catchName); }
            else if (!st.includes('FAILED')) { err(`${catchName} must run after ${tryName} with FAILED`, catchName); }
            else if (!st.includes('TIMEDOUT')) { (isHttp ? warn : err)(`${catchName} should also run after ${tryName} TIMEDOUT`, catchName); }
            let hasTerminate = false, hasResponse = false;
            walkActions({ actions: (c.actions ?? {}) } as JsonObject, (_n, a) => {
                const t = String(a.type ?? '').toLowerCase();
                if (t === 'terminate') { hasTerminate = true; }
                if (t === 'response') { hasResponse = true; }
            });
            if (!hasTerminate && !(isHttp && hasResponse)) {
                warn(`${catchName} has no Terminate action (HTTP workflows may use a Response instead)`, catchName, 'pattern.terminateInCatch');
            }
        }
    }
    if (isHttp && responseCount === 0) { err('HTTP-triggered workflow has no Response action (the caller would time out)', tNames[0], 'TRG/HTTP'); }

    // ── Expressions (B-407) ──
    const known = reg?.expressionFunctions?.coreWdl ? new Set(reg.expressionFunctions.coreWdl.map(f => f.toLowerCase())) : undefined;
    const exprProblems = new Set<string>();
    for (const s of collectStrings(def)) {
        for (const e of expressionsIn(s)) {
            for (const p of checkExpression(e, known)) { exprProblems.add(p); }
        }
    }
    for (const p of Array.from(exprProblems).slice(0, 25)) { err(`Expression: ${p}`, undefined, 'B-407'); }

    // A fact reference is the tool's own notation: one that is still here would be deployed as text.
    const refs = openFactRefs(def);
    if (refs.length) { err(`Fact reference ${refs.map(r => `{{${r}}}`).join(', ')} was not replaced by its value`, undefined, 'FACT-REF'); }

    // ── Tracked properties: only the step's own data, never on a secured step (Azure Monitor tracking rules) ──
    const tracked = (name: string, node: JsonObject, foreign: RegExp, own: string) => {
        if (!isObject(node.trackedProperties)) { return; }
        const other = collectStrings(node.trackedProperties).map(s => foreign.exec(s)?.[1]).find(Boolean);
        if (other) { err(`Tracked property of '${name}' uses ${other}(…): it can only read ${own}`, name, 'setting.trackedProperties'); }
        if (isObject(node.runtimeConfiguration) && isObject(node.runtimeConfiguration.secureData)) { err(`'${name}' has secured inputs or outputs, so it cannot have tracked properties`, name, 'setting.trackedProperties'); }
    };
    for (const tn of tNames) { if (isObject(triggers[tn])) { tracked(tn, triggers[tn] as JsonObject, /(?<![A-Za-z])(body|outputs|actions?|variables)\(/, 'the trigger itself: triggerBody(), triggerOutputs()'); } }
    walkActions(def, (name, a) => tracked(name, a, /(?<![A-Za-z])(body|outputs|actions|variables|triggerBody|triggerOutputs|trigger)\(/, 'the action itself: action()'));

    if (opts.settlement !== 'off') {
        for (const g of settlementGaps(doc)) { (opts.settlement === 'error' ? err : warn)(gapText(g), g.owner === '$root' ? undefined : g.owner, 'ERR-04'); }
        for (const h of unseenFailures(doc)) { warn(unseenText(h), h.handler, 'ERR-03'); }
    }

    for (const n of undocumentedResults(doc)) { warn(`result('${n}') reads a condition or switch: Microsoft documents result() for Scope, For each and Until only — read its actions with actions('<name>')`, n, 'ERR-03'); }

    const todos = findTodos(def);
    if (todos.length) { info(`${todos.length} <TODO:…> placeholder(s) to resolve before deployment`, undefined, 'GEN-05'); }
    return issues;
}
