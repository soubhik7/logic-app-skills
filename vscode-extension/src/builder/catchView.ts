/**
 * What a Catch can see. result('Try') lists only the direct actions of the scope: when the call sits inside a
 * condition, its failure shows as the condition with "An action failed. No dependent actions succeeded.", which the
 * usual filter drops. The Catch then runs, but with an empty error and the wrong reason.
 *
 * result() is documented for Scope, For each and Until; an action inside an If or a Switch is read with
 * actions('<name>') (https://learn.microsoft.com/azure/logic-apps/expression-functions-reference#result).
 * Pure logic (no vscode import).
 */
import { type JsonObject, type WorkflowDoc, childContainers, collectStrings, findAction, isLoggerCall, isObject, successChain } from './workflowModel';

/** Actions that hold, build or end something in the run itself: they do not fail for reasons a Catch has to tell apart. */
const INTERNAL = /^(?:compose|initializevariable|setvariable|append\w*|increment\w*|decrement\w*|terminate|response|wait|query|select|join|table|if|switch|scope|foreach|until)$/;
const LOOKS_IN = /^(?:scope|foreach|until)$/;
const typeOf = (a: unknown) => (isObject(a) ? String(a.type ?? '').toLowerCase() : '');

export interface HiddenFailure {
    /** The scope whose result is read ("Try"). */
    scope: string;
    /** The container inside it. */
    container: string;
    /** How the container's actions are read: result('<container>') or actions('<name>'). */
    by: 'result' | 'actions';
    /** Actions inside it that can fail. */
    actions: string[];
}

/** Every action below `a` that can fail, in any depth. Loggers and message settlement are left out: they do not decide the reason. */
function failing(a: JsonObject): string[] {
    const own = (n: string, x: JsonObject) => !INTERNAL.test(typeOf(x)) && !isLoggerCall(n, x) && !/"operationId":"(?:deadLetter|abandon|complete)/i.test(JSON.stringify(x.inputs ?? ''));
    return childContainers('', a).flatMap(([, actions]) => Object.entries(actions).flatMap(([n, x]) => (isObject(x) ? [...(own(n, x) ? [n] : []), ...failing(x)] : [])));
}

/** The containers directly in `scope` with actions that can fail, which result('<scope>') does not list. */
export function hiddenIn(doc: WorkflowDoc, scope: string): HiddenFailure[] {
    const s = findAction(doc.definition, scope)?.action;
    if (!s || !LOOKS_IN.test(typeOf(s)) || !isObject(s.actions)) { return []; }
    return Object.entries(s.actions).filter((e): e is [string, JsonObject] => isObject(e[1]))
        .map(([container, a]) => ({ scope, container, by: LOOKS_IN.test(typeOf(a)) ? 'result' as const : 'actions' as const, actions: failing(a) }))
        .filter(h => h.actions.length);
}

/** The scopes at the top that run after a failure, with the scopes whose failure starts them. */
function catches(doc: WorkflowDoc): Array<{ name: string; action: JsonObject; of: string[] }> {
    const top = isObject(doc.definition.actions) ? doc.definition.actions : {};
    const chain = successChain(top);
    return Object.entries(top).filter((e): e is [string, JsonObject] => isObject(e[1]) && isObject(e[1].actions) && !chain.has(e[0]))
        .map(([name, action]) => ({ name, action, of: Object.keys(isObject(action.runAfter) ? action.runAfter : {}) }));
}

const reads = (texts: string[], fn: string, name: string) => texts.some(t => t.replace(/''/g, "'").includes(`${fn}('${name}')`));

/** Failures no Catch reads although it reads the result of the scope around them. */
export function unseenFailures(doc: WorkflowDoc): Array<HiddenFailure & { handler: string }> {
    return catches(doc).flatMap(c => {
        const texts = collectStrings(c.action);
        return c.of.filter(s => reads(texts, 'result', s)).flatMap(s => hiddenIn(doc, s))
            .filter(h => !reads(texts, 'result', h.container) && !h.actions.some(n => reads(texts, 'actions', n) || reads(texts, 'outputs', n) || reads(texts, 'body', n)))
            .map(h => ({ ...h, handler: c.name }));
    });
}

export function unseenText(h: HiddenFailure & { handler: string }): string {
    const how = h.by === 'result' ? `result('${h.container}')` : `actions('${h.actions[0]}')`;
    return `'${h.handler}' reads result('${h.scope}'), which lists only the direct actions of '${h.scope}': a failure of ${h.actions.slice(0, 4).join(', ')} inside '${h.container}' is not in it, so its error and reason are lost. Read ${how} as well (ERR-03)`;
}

/** Conditions and switches read with result('…'), which is documented for Scope, For each and Until only. */
export function undocumentedResults(doc: WorkflowDoc): string[] {
    const names = new Set(collectStrings(doc.definition).flatMap(t => [...t.matchAll(/(?<![A-Za-z])result\(\s*'((?:[^']|'')+)'\s*\)/g)].map(m => m[1].replace(/''/g, "'"))));
    return [...names].filter(n => /^(?:if|switch)$/.test(typeOf(findAction(doc.definition, n)?.action)));
}

/** For a step in a Catch: which failures result('Try') lists and how the others are read. Empty for any other place. */
export function catchViewText(doc: WorkflowDoc, containers: string[]): string {
    const inside = (c: { name: string; action: JsonObject }) => containers.some(id => { const at = id.split('#')[0]; return at === c.name || !!findAction({ actions: c.action.actions } as JsonObject, at); });
    return catches(doc).filter(inside).flatMap(c => c.of).filter((s, i, all) => all.indexOf(s) === i).flatMap(scope => {
        const hidden = hiddenIn(doc, scope);
        const s = findAction(doc.definition, scope)?.action;
        if (!hidden.length || !s) { return []; }
        return [
            `- result('${scope}') lists only: ${Object.keys(isObject(s.actions) ? s.actions : {}).join(', ')}.`,
            ...hidden.map(h => (h.by === 'result'
                ? `- A failure inside ${h.container} is not in it: read result('${h.container}') for ${h.actions.join(', ')}.`
                : `- A failure inside ${h.container} is not in it (it shows as ${h.container} with "No dependent actions succeeded", which the usual filter drops), and result() is not documented for a condition or switch: read ${h.actions.map(n => `actions('${n}')`).join(', ')} — ?['status'], ?['error']?['message'], ?['outputs']?['statusCode'].`)),
        ];
    }).join('\n');
}
