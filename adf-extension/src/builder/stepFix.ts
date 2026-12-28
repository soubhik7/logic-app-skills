/**
 * The correction request (adfBuilder.build.autoFix): when a recommended step still reads an action out of
 * order, contradicts a verified LLD fact or repeats the action beside it after the tool's own corrections, the
 * AI is asked once more — with only that step, its findings, the names it may use and the LLD text for it, not
 * the whole build prompt. The answer is checked like any other and used only when it has fewer findings.
 * Pure logic (no vscode import).
 */
import { type JsonObject, isObject } from './workflowModel';
import type { PlacementView } from '../shared/types';

export interface CorrectionInput {
    workflow: string;
    /** The outline item the step implements. */
    step?: { id: string; title: string; notes?: string };
    name: string;
    container: string;
    /** The actions already in that container, in order. */
    siblings: Array<{ name: string; type: string; runAfter: string[] }>;
    /** The definition (values that must not leave this machine already replaced). */
    definition: JsonObject;
    placement?: PlacementView;
    findings: string[];
    /** Verified LLD facts of the step, as "parameter = value". */
    facts: string[];
    actions: string[];
    variables: string[];
    /** The LLD text for this step (protected), when there is any. */
    lld?: string;
}

export function correctionRequest(p: CorrectionInput): string {
    const siblings = p.siblings.map(s => `- ${s.name} (${s.type})${s.runAfter.length ? ` after ${s.runAfter.join(', ')}` : ' first'}`).join('\n');
    return `You correct ONE step of the Azure Data Factory pipeline ${p.workflow}. Correct exactly what the findings name — the placement, the activity it reads or the value — and leave everything else as it is: the "type" (also of a source and sink), the dataset and linked service references and every other value. Never invent an activity name, a variable or a value: use only what is below, and "<TODO:what is missing>" when nothing fits.

=== CHECK FINDINGS ON YOUR LAST ANSWER FOR THIS STEP ===
${p.findings.map(f => `- ${f}`).join('\n')}

STEP: ${p.step ? `${p.step.id}: ${p.step.title}${p.step.notes ? ` — ${p.step.notes}` : ''}` : p.name}
ACTIVITY NAME: ${p.name}
CONTAINER: ${p.container}, which holds:
${siblings || '- nothing yet'}
PLACEMENT NOW: ${p.placement ? JSON.stringify(p.placement) : 'at the end of the container'}
DEFINITION:
${JSON.stringify(p.definition)}
${p.facts.length ? `LLD FACTS FOR THIS STEP (checked against the documents): ${p.facts.join('; ')}\n` : ''}ACTIVITIES IN THE PIPELINE (the only ones an expression may read): ${p.actions.join(', ') || 'none'}
VARIABLES DECLARED: ${p.variables.join(', ') || 'none'}
${p.lld ? `LLD TEXT FOR THIS STEP (sensitive values protected):\n${p.lld}\n` : ''}
Return ONLY a JSON object: {"definition": { …the corrected definition… }, "placement": {"mode": "append" | "after" | "parallel" | "join", "with": ["sibling activity"]} — only when the placement changes}`;
}

/** What makes it the same kind of step: its type and, for a copy, the types it reads from and writes to. */
const identity = (d: JsonObject) => {
    const tp = isObject(d.typeProperties) ? d.typeProperties : {};
    const typeOf = (v: unknown) => (isObject(v) ? String(v.type ?? '').toLowerCase() : '');
    return JSON.stringify([String(d.type ?? '').toLowerCase(), typeOf(tp.source), typeOf(tp.sink)]);
};

/** The corrected definition and placement of an answer, when it is still the same kind of step. */
export function readCorrection(answer: unknown, before: JsonObject): { definition: JsonObject; placement?: PlacementView } | undefined {
    if (!isObject(answer) || !isObject(answer.definition)) { return undefined; }
    const definition = answer.definition;
    if (identity(definition) !== identity(before)) { return undefined; }
    const p = isObject(answer.placement) ? answer.placement : undefined;
    const names = (Array.isArray(p?.with) ? p!.with : typeof p?.with === 'string' ? [p.with] : []).filter((x): x is string => typeof x === 'string').slice(0, 10);
    const mode = p?.mode === 'after' || p?.mode === 'parallel' || p?.mode === 'join' ? p.mode : undefined;
    return { definition, ...(mode && names.length ? { placement: { mode, with: names } } : {}) };
}
