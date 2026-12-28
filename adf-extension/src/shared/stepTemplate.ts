/**
 * The step template: what the analysis writes down about one outline step after reading the whole LLD once,
 * so that a recommendation needs only this, the LLD sections it cites and the step's catalog entries.
 *
 * The values of a step are not in here: they are the facts of the fact sheet with the step's id (LldFact),
 * each with the LLD quote it was read from. One definition for the type, the answer format and the check.
 */
import { type Infer, list, object, oneOf, optional, text } from './schema';

/** Where a step gets something it needs. */
export const INPUT_KINDS = ['trigger', 'step', 'setting', 'component', 'fixed', 'missing'] as const;

export const STEP_INPUT = object({
    /** What is needed: "list of tables", "watermark". */
    name: text(120),
    /** trigger | step (ref = its id) | setting (ref = global or pipeline parameter) | component (ref = its name) | fixed (written in the LLD) | missing (the LLD does not say). */
    kind: oneOf(INPUT_KINDS, 'missing'),
    ref: optional(text(160)),
});

export const STEP_TEMPLATE = object({
    /** Why the step exists: what would be wrong without it. */
    why: text(400),
    inputs: list(STEP_INPUT, 12),
    /** What later steps use from it: "rows copied", "new watermark". */
    outputs: list(text(160), 8),
    /** What the LLD says happens when it fails. */
    onError: optional(text(400)),
    /** Every LLD section that holds something about the step, not only the main one. */
    sources: list(text(200), 8),
});

export type StepInput = Infer<typeof STEP_INPUT>;
export type StepTemplate = Infer<typeof STEP_TEMPLATE>;

/** One input in words: "list of tables from S1 (activity Lookup_Tables)". */
export function inputText(i: StepInput, stepActions: Record<string, string> = {}): string {
    switch (i.kind) {
        case 'trigger': return `${i.name} from the trigger`;
        case 'step': return `${i.name} from ${i.ref ?? 'an earlier step'}${i.ref && stepActions[i.ref] ? ` (activity ${stepActions[i.ref]})` : ''}`;
        case 'setting': return `${i.name} from parameter${i.ref ? ` ${i.ref}` : ''}`;
        case 'component': return `${i.name} from component ${i.ref ?? '(not named)'}`;
        case 'fixed': return `${i.name}: written in the LLD${i.ref ? ` (${i.ref})` : ''}`;
        case 'missing': return `${i.name}: the LLD does not say where it comes from`;
    }
}
