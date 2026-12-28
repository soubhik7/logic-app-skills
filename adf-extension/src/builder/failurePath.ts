/**
 * What happens when an activity fails (skill rules ERR-01, ERR-03 and ERR-06), worked out in code.
 *
 * Azure Data Factory has no Try / Catch scope: the failure path is a dependency condition, and the run is Succeeded
 * when every activity at its end succeeded; an activity that was skipped counts as the one before it
 * (https://learn.microsoft.com/azure/data-factory/tutorial-pipeline-failure-error-handling). So a handler that only
 * writes a log makes a failed load look like a good one, and a handler that waits for two activities to fail never
 * runs, because dependencies on several activities are an AND. Neither shows in the pipeline JSON.
 *
 *   failureGaps     — every top-level activity is made to fail once: who notices, and how does the run end
 *   deadHandlers    — handlers no single failure ever starts
 *   failureSteps    — the outline steps that end a failure path in a Fail activity
 *   failureViewText — for a step that handles a failure: what it can run after, and how the error is read
 * Pure logic (no vscode import).
 */
import type { OutlineStep, OutlineWorkflow } from '../shared/types';
import type { SkillsLibrary } from '../skills/skillsLibrary';
import { type JsonObject, type WorkflowDoc, ROOT, childContainers, isLoggerCall, isObject, orderSiblings } from './workflowModel';

type Status = 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

/** Activities that only work inside the run: they do not fail for a reason a handler has to report. */
const INTERNAL = /^(?:setvariable|appendvariable|wait|filter|fail)$/;
const typeOf = (a: unknown) => (isObject(a) ? String(a.type ?? '').toLowerCase() : '');

const topOf = (doc: WorkflowDoc): JsonObject => (isObject(doc.definition.actions) ? doc.definition.actions : {});
const children = (a: JsonObject) => childContainers('', a).flatMap(([, actions]) => Object.entries(actions).filter((e): e is [string, JsonObject] => isObject(e[1])));

/** The activity calls something outside the run, or holds one that does. */
function canFail(a: JsonObject): boolean {
    const kids = children(a);
    return childContainers('', a).length ? kids.some(([, x]) => canFail(x)) : !INTERNAL.test(typeOf(a));
}

/** A Fail activity, or a container with one inside (an If on a list of errors): it can end the run as Failed. */
const endsFailed = (a: unknown): boolean => isObject(a) && (typeOf(a) === 'fail' || children(a).some(([, x]) => endsFailed(x)));

const dependsOn = (a: unknown, siblings: JsonObject): Array<[string, string[]]> =>
    (isObject(a) && isObject(a.runAfter) ? Object.entries(a.runAfter) : []).filter(([p]) => isObject(siblings[p]))
        .map(([p, st]) => [p, (Array.isArray(st) ? st : [st]).map(s => String(s).toUpperCase())]);

/** Status of every sibling when `failing` fails (nothing fails without it). */
function run(siblings: JsonObject, failing?: string): Map<string, Status> {
    const out = new Map<string, Status>();
    for (const n of orderSiblings(siblings)) {
        // Conditions on one activity are an OR, dependencies on several activities an AND.
        const starts = dependsOn(siblings[n], siblings).every(([p, wanted]) => {
            const was = out.get(p) ?? 'SKIPPED';
            return wanted.includes(was) || (wanted.includes('COMPLETED') && was !== 'SKIPPED');
        });
        out.set(n, !starts ? 'SKIPPED' : n === failing || typeOf(siblings[n]) === 'fail' ? 'FAILED' : 'SUCCEEDED');
    }
    return out;
}

/** How the run ends: Succeeded when the last activities did; for a skipped one the activities before it count. */
function succeeded(siblings: JsonObject, st: Map<string, Status>): boolean {
    const followed = new Set(Object.values(siblings).flatMap(a => dependsOn(a, siblings).map(([p]) => p)));
    const ok = (n: string, seen: ReadonlySet<string>): boolean => {
        const s = st.get(n);
        if (s !== 'SKIPPED' || seen.has(n)) { return s === 'SUCCEEDED'; }
        const before = dependsOn(siblings[n], siblings);
        return before.length > 0 && before.every(([p]) => ok(p, new Set([...seen, n])));
    };
    return [...st.keys()].filter(n => !followed.has(n)).every(n => ok(n, new Set()));
}

export interface FailureGap {
    /** The activity whose failure is not handled as the rules ask. */
    activity: string;
    /**
     * 'masked' = the run ends as Succeeded although it failed; 'unseen' = no handler runs (the run is Failed);
     * 'noFail' = a handler runs and the run is Failed, but no Fail activity gives the message and error code.
     */
    kind: 'masked' | 'unseen' | 'noFail';
    /** The last activities of the failure path that ran (empty when none did). */
    ends: string[];
}

/** The activities at the top level whose failure ends the wrong way. Containers count as one activity. */
export function failureGaps(doc: WorkflowDoc): FailureGap[] {
    const top = topOf(doc);
    const normal = run(top);
    return orderSiblings(top).flatMap((n): FailureGap[] => {
        const a = top[n];
        // One with a Fail activity inside is the end of a failure path itself: it gives its own message and code.
        if (normal.get(n) !== 'SUCCEEDED' || !isObject(a) || isLoggerCall(n, a) || !canFail(a) || endsFailed(a)) { return []; }
        const st = run(top, n);
        const handlers = [...st.keys()].filter(x => st.get(x) !== 'SKIPPED' && normal.get(x) === 'SKIPPED');
        // What ran after the failure, also on the normal path (an If after the last child that fails the run on errors).
        const after = [...st.keys()].filter(x => x !== n && st.get(x) !== 'SKIPPED' && follows(top, x, n));
        if (after.some(x => endsFailed(top[x]))) { return []; }
        const ends = handlers.filter(x => !handlers.some(y => dependsOn(top[y], top).some(([p]) => p === x)));
        return succeeded(top, st) ? [{ activity: n, kind: 'masked', ends }] : [{ activity: n, kind: handlers.length ? 'noFail' : 'unseen', ends }];
    });
}

/** True when `name` runs after `first`, directly or through others. */
function follows(siblings: JsonObject, name: string, first: string, seen = new Set<string>()): boolean {
    if (seen.has(name)) { return false; }
    seen.add(name);
    return dependsOn(siblings[name], siblings).some(([p]) => p === first || follows(siblings, p, first, seen));
}

/** Handlers that wait for several activities to fail: no single failure starts them. */
export function deadHandlers(doc: WorkflowDoc): Array<{ handler: string; waitsFor: string[] }> {
    const top = topOf(doc);
    const names = Object.keys(top).filter(n => isObject(top[n]));
    return names.flatMap(handler => {
        const waitsFor = dependsOn(top[handler], top).filter(([, st]) => st.length === 1 && st[0] === 'FAILED').map(([p]) => p);
        return waitsFor.length > 1 && !names.some(n => run(top, n).get(handler) !== 'SKIPPED') ? [{ handler, waitsFor }] : [];
    });
}

const quote = (names: string[]) => names.map(n => `'${n}'`).join(', ');

/** One sentence per gap that needs its own place on the canvas, for the checks. */
export function gapText(g: FailureGap): string {
    return g.kind === 'masked'
        ? `When '${g.activity}' fails, the run still ends as Succeeded${g.ends.length ? `: ${quote(g.ends)} handles the failure and no Fail activity follows` : ''} — end the failure path with a Fail activity (ERR-03)`
        : g.kind === 'noFail'
            ? `When '${g.activity}' fails, ${quote(g.ends)} runs but no Fail activity sets the message and error code (ERR-03)`
            : `When '${g.activity}' fails, no failure handler runs (ERR-06)`;
}

/** The LLD wants the pipeline to go on after this failure: no Fail step is added for it. */
const GOES_ON = /\b(?:continue[sd]?|carry on|carries on|goes on|proceeds?|ignored?|tolerated?|skip(?:s|ped)? (?:the|this|that|and)|(?:does|do|must|should) not (?:fail|stop))\b/i;
const MARK = 'Added by the tool:';

/**
 * Outline steps that end a failure path in a Fail activity where the run would end as Succeeded. What the LLD says
 * about the failure comes from the step that built the activity (its notes and "on error"). A step that was added
 * before (built, open or skipped) is not added again.
 */
export function failureSteps(lib: SkillsLibrary, doc: WorkflowDoc, o: OutlineWorkflow, stepActions: Record<string, string>): OutlineStep[] {
    if (!lib.getEntry('action.fail')) { return []; }
    const out: OutlineStep[] = [];
    const ended = new Set<string>();
    for (const g of failureGaps(doc)) {
        if (g.kind !== 'masked') { continue; }
        const from = o.steps.find(s => stepActions[s.id] === g.activity);
        const id = `${from?.id ?? g.activity}-F`;
        const path = g.ends.join('|');
        // Several activities can share one handler: its end is closed once.
        if (o.steps.some(s => s.id === id) || (path && ended.has(path))) { continue; }
        const says = [from?.template?.onError, from?.notes].filter(Boolean).join(' ');
        if (GOES_ON.test(says)) { continue; }
        ended.add(path);
        const runAfter = Object.fromEntries(g.ends.length ? g.ends.map(e => [e, ['COMPLETED']]) : [[g.activity, ['FAILED']]]);
        const handler = o.steps.find(s => stepActions[s.id] === g.ends[0]);
        out.push({
            id, title: `End the run as Failed when "${from?.title ?? g.activity}" fails`, container: ROOT, status: 'pending', candidates: ['action.fail'],
            ...(from?.lldRef ? { lldRef: from.lldRef } : {}),
            ...(handler ? { dependsOn: [handler.id] } : from ? { dependsOn: [from.id] } : {}),
            notes: `${MARK} the run would end as Succeeded here (ERR-03). Give "runAfter": ${JSON.stringify(runAfter)} and read the message from @activity('${g.activity}').error.message. ${says || 'The LLD gives no error code: use a stable, readable one.'}`.slice(0, 1_500),
            ...(from?.template ? { template: { why: `A failure of ${from.id} must end the run as Failed, not as Succeeded.`, inputs: [{ name: 'Error message of the failed activity', kind: 'step' as const, ref: from.id }], outputs: [], sources: from.template.sources } } : {}),
        });
    }
    return out;
}

const HANDLES = /\bfail(?:s|ed|ure|ures)?\b|\berror(?:s)?\b|\bexception\b|\balert\b/i;

/** True for a step that belongs to a failure path: a Fail activity, or one the design describes that way. */
export const handlesFailure = (s: { title?: string; candidates?: string[] }): boolean => !!s.candidates?.includes('action.fail') || HANDLES.test(s.title ?? '');

/** For a step on the failure path: what it can run after and what the dependencies mean. Empty without activities. */
export function failureViewText(doc: WorkflowDoc): string {
    const top = topOf(doc);
    const normal = run(top);
    const main = orderSiblings(top).filter(n => normal.get(n) === 'SUCCEEDED' && isObject(top[n]) && !isLoggerCall(n, top[n]) && canFail(top[n] as JsonObject));
    if (!main.length) { return ''; }
    const open = failureGaps(doc);
    const inner = main.filter(n => childContainers(n, top[n] as JsonObject).length);
    return [
        `- Activities that can fail, in order: ${main.join(', ')}.${open.length ? ` Not handled yet: ${open.map(g => g.activity).join(', ')}.` : ''}`,
        '- "runAfter" on several activities is an AND: FAILED on two of them runs only when both fail, which a sequence never does. For one handler behind a sequence use its last activity with ["FAILED", "SKIPPED"]; parallel branches need a handler each.',
        '- The error text is @activity(\'<name>\').error.message of an activity the handler runs after. The last activity of the path is a Fail activity, after the log with COMPLETED; without it the run can end as Succeeded.',
        ...(inner.length ? [`- ${inner.join(', ')} hold${inner.length === 1 ? 's' : ''} other activities: a handler outside depends on the container, not on an activity inside it.`] : []),
    ].join('\n');
}
