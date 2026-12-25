/**
 * Peek-lock settlement (skill rules ERR-04 and COND-06): a workflow that starts with a peek-locked Service Bus
 * message completes or dead-letters that message on every path. A path that does neither ends "Succeeded" while
 * the broker delivers the same message again until its delivery count is used up.
 *
 *   settlementGaps    — the paths that end without settling the message, found in code
 *   settlementSteps   — the outline steps that close a gap in a branch of a decision: "invalid → dead-letter with
 *                       this reason, end as Failed" is often only a remark on the check itself in the LLD, so the
 *                       analysis has no step for it
 * Pure logic (no vscode import).
 */
import type { OutlineStep, OutlineWorkflow } from '../shared/types';
import type { SkillsLibrary } from '../skills/skillsLibrary';
import { type JsonObject, type WorkflowDoc, childContainers, isObject, successChain, triggersOf } from './workflowModel';

export interface SettlementGap {
    /** Container id of the path ("Validate_Invoice#else", "Catch"). */
    container: string;
    /** The path in words: "Validate_Invoice ▸ False". */
    label: string;
    /** The action that owns the container. */
    owner: string;
    /** 'branch' = one outcome of a decision whose other outcomes settle; 'none' = nothing on the whole path settles. */
    kind: 'branch' | 'none';
}

const SETTLE_OPERATION = /^(?:complete|deadLetter|abandon|defer)\w*Message/i;
const SETTLE_PATH = /\/messages\/(?:complete|deadletter|abandon|defer)/i;

/** True when the workflow starts with a peek-locked Service Bus message (built-in or managed connector). */
export function startsPeekLocked(doc: WorkflowDoc): boolean {
    return Object.values(triggersOf(doc.definition)).some(t => {
        const inputs = isObject(t) && isObject(t.inputs) ? t.inputs : {};
        const spc = isObject(inputs.serviceProviderConfiguration) ? inputs.serviceProviderConfiguration : {};
        return /peekLock/i.test(String(spc.operationId ?? '')) || /\/messages\/(?:batch\/)?(?:head\/)?peek/i.test(typeof inputs.path === 'string' ? inputs.path : '');
    });
}

/** The action settles the message itself, or hands its lock token to a workflow or API that does. */
function settles(a: JsonObject): boolean {
    const inputs = isObject(a.inputs) ? a.inputs : {};
    const spc = isObject(inputs.serviceProviderConfiguration) ? inputs.serviceProviderConfiguration : undefined;
    if (spc) { return SETTLE_OPERATION.test(String(spc.operationId ?? '')); }
    if (typeof inputs.path === 'string' && SETTLE_PATH.test(inputs.path)) { return true; }
    return ['workflow', 'http', 'function'].includes(String(a.type ?? '').toLowerCase()) && /lockToken/i.test(JSON.stringify(inputs));
}

interface Outcome { all: boolean; some: boolean; gaps: SettlementGap[] }

function ofAction(name: string, a: JsonObject): Outcome {
    if (settles(a)) { return { all: true, some: true, gaps: [] }; }
    const kids = childContainers(name, a).map(([id, actions, label]) => ({ id, label, r: ofSiblings(actions, true) }));
    if (!kids.length) { return { all: false, some: false, gaps: [] }; }
    const some = kids.some(k => k.r.some);
    const all = kids.every(k => k.r.all);
    const gaps = !some || all ? [] : kids.filter(k => !k.r.all).flatMap(k => (k.r.gaps.length ? k.r.gaps : [{ container: k.id, label: k.label, owner: name, kind: 'branch' as const }]));
    return { all, some, gaps };
}

/** `onSuccess`: only the actions reached when everything before them succeeded (a Catch runs its actions after failures too). */
function ofSiblings(siblings: JsonObject, onSuccess: boolean): Outcome {
    const names = onSuccess ? [...successChain(siblings)] : Object.keys(siblings);
    const each = names.filter(n => isObject(siblings[n])).map(n => ofAction(n, siblings[n] as JsonObject));
    const all = each.some(x => x.all);
    return { all, some: each.some(x => x.some), gaps: all ? [] : each.flatMap(x => x.gaps) };
}

/** The paths of a peek-lock workflow that end without completing or dead-lettering the message (none for any other trigger). */
export function settlementGaps(doc: WorkflowDoc): SettlementGap[] {
    if (!startsPeekLocked(doc)) { return []; }
    const top = isObject(doc.definition.actions) ? doc.definition.actions : {};
    const chain = successChain(top);
    const out: SettlementGap[] = [];
    const main = ofSiblings(top, true);
    if (!main.all) {
        const owner = ['Try', 'Scope-Try', 'Scope_Try'].find(n => isObject(top[n])) ?? '$root';
        out.push(...(main.gaps.length ? main.gaps : [{ container: owner, label: owner === '$root' ? 'the workflow' : owner, owner, kind: 'none' as const }]));
    }
    // What runs after a failure (the Catch scopes) has to settle the message too.
    for (const [n, a] of Object.entries(top)) {
        if (chain.has(n) || !isObject(a) || !isObject(a.actions)) { continue; }
        const r = ofSiblings(a.actions, false);
        if (!r.all) { out.push(...(r.gaps.length ? r.gaps : [{ container: n, label: n, owner: n, kind: 'none' as const }])); }
    }
    return out;
}

/** One sentence per gap, for the checks. */
export function gapText(g: SettlementGap): string {
    return g.kind === 'branch'
        ? `'${g.label}' ends without completing or dead-lettering the message: the run succeeds and the broker delivers the message again (ERR-04)`
        : `Nothing in '${g.label}' completes or dead-letters the message on every run (ERR-04)`;
}

/** The settlement entries that belong to the trigger's kind of message: queue, topic subscription or session. */
function settleEntries(doc: WorkflowDoc, lib: SkillsLibrary): { deadLetter?: string; complete?: string } {
    const op = JSON.stringify(triggersOf(doc.definition));
    const pick = (verb: 'deadLetter' | 'complete') => {
        const ids = /session/i.test(op) ? [`op.serviceBus.${verb}MessageInSession`] : /topic/i.test(op) ? [`op.serviceBus.${verb}TopicMessageV2`] : [`op.serviceBus.${verb}QueueMessageV2`];
        return ids.find(id => !!lib.getEntry(id));
    };
    return { deadLetter: pick('deadLetter'), complete: pick('complete') };
}

/**
 * Outline steps that settle the message in every branch nothing settles yet. What the LLD says about that outcome is
 * taken from the step that makes the decision (its notes and "on error"), so the reason and the end of the run come
 * from the design, not from here. A gap that already got its steps (built, open or skipped) is left alone.
 */
export function settlementSteps(lib: SkillsLibrary, doc: WorkflowDoc, o: OutlineWorkflow, stepActions: Record<string, string>): OutlineStep[] {
    const entries = settleEntries(doc, lib);
    const out: OutlineStep[] = [];
    for (const g of settlementGaps(doc)) {
        if (g.kind !== 'branch' || o.steps.some(s => s.container === g.container)) { continue; }
        const from = o.steps.find(s => stepActions[s.id] === g.owner);
        const says = [from?.template?.onError, from?.notes].filter(Boolean).join(' ');
        const dead = /dead-?\s?letter/i.test(says);
        const done = /\bcomplete(?:s|d)?\b/i.test(says);
        const candidates = (dead && !done ? [entries.deadLetter] : done && !dead ? [entries.complete] : [entries.deadLetter, entries.complete]).filter((x): x is string => !!x);
        if (!candidates.length) { continue; }
        const base = from?.id ?? g.owner;
        const ids = new Set([...o.steps, ...out].map(s => s.id));
        const idOf = (n: number) => { let id = `${base}-${n}`; while (ids.has(id)) { id = `${base}-${++n}`; } ids.add(id); return id; };
        const settle = idOf(1);
        const common = { ...(from?.lldRef ? { lldRef: from.lldRef } : {}), container: g.container, status: 'pending' as const };
        const template = (why: string, inputs: NonNullable<OutlineStep['template']>['inputs']) => (from?.template ? { template: { why, inputs, outputs: [], sources: from.template.sources } } : {});
        const outcome = says || 'The LLD does not say how this outcome ends.';
        out.push({
            ...common, id: settle, candidates,
            title: `Settle the message when "${from?.title ?? g.owner}" ends in ${g.label.split('▸').pop()!.trim()}`,
            notes: `Added by the tool: this branch has no action that completes or dead-letters the message (ERR-04). ${outcome}`.slice(0, 1_500),
            ...template(`This outcome of ${from?.id ?? g.owner} must settle the message too. ${outcome}`.slice(0, 400), [{ name: 'Message lock token', kind: 'trigger', ref: 'TRIGGER' }]),
        });
        if (/\bterminat|\bfail/i.test(says) && lib.getEntry('action.terminate')) {
            out.push({
                ...common, id: idOf(2), candidates: ['action.terminate'], dependsOn: [settle],
                title: `End the run after "${from?.title ?? g.owner}" ends in ${g.label.split('▸').pop()!.trim()}`,
                notes: `Added by the tool: the run must not end as Succeeded here. ${outcome}`.slice(0, 1_500),
                ...template(`Ends the run the way the LLD says for this outcome. ${outcome}`.slice(0, 400), [{ name: 'Settled message', kind: 'step', ref: settle }]),
            });
        }
    }
    return out;
}
