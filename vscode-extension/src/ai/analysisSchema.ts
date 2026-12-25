/**
 * The analysis answer as one definition: the format enforced on Claude and Gemini, and the check of the
 * answer of every engine (analysisIssues). `parseAnalysis` (prompts.ts) still turns the answer into the
 * session's Analysis; this says what was wrong with it, so nothing is dropped or defaulted silently.
 * Pure logic (no vscode import).
 */
import { type Infer, type JsonSchema, type ShapeIssue, flag, integer, list, object, oneOf, optional, text } from '../shared/schema';
import { STEP_TEMPLATE } from '../shared/stepTemplate';

const SEVERITY = ['BLOCKER', 'MAJOR', 'MINOR'] as const;

const TRIGGER = { title: text(300), lldRef: optional(text(200)), candidates: list(text(200), 5) };

const STEP = {
    id: text(40),
    title: text(300),
    lldRef: optional(text(200)),
    container: optional(text(120)),
    candidates: list(text(200), 5),
    notes: optional(text(1_500)),
    dependsOn: optional(list(text(40), 10)),
};
const TEMPLATE = { template: optional(STEP_TEMPLATE) };

const WORKFLOW = {
    name: text(120),
    title: optional(text(300)),
    summary: optional(text(1_500)),
    lldRef: optional(text(200)),
    origin: optional(oneOf(['named', 'implied'], 'named')),
    evidence: optional(text(600)),
    profile: optional(text(40)),
    profileReason: optional(text(600)),
    skeleton: optional(text(200)),
};
const WITH_TEMPLATES = { ...WORKFLOW, trigger: object({ ...TRIGGER, ...TEMPLATE }), steps: list(object({ ...STEP, ...TEMPLATE }), 80) };
/** Without step templates (build.stepTemplates off, or a small model): the model is not asked for them. */
const PLAIN = { ...WORKFLOW, trigger: object(TRIGGER), steps: list(object(STEP), 80) };
/** Pass 1 of a staged analysis names the LLD sections of each workflow; its steps come in pass 2. */
const SECTIONS = { sections: list(text(200), 60) };
const REMOVED = { removedWorkflows: optional(list(text(120), 20)) };

const COMPONENT = object({
    name: text(160),
    role: optional(text(400)),
    usedBy: optional(list(text(120), 20)),
    how: optional(text(400)),
    known: optional(flag()),
    knownAs: optional(text(200)),
    question: optional(text(1_000)),
    proposedDefault: optional(text(1_000)),
    severity: optional(oneOf(SEVERITY, 'MAJOR')),
});

const QUESTION = object({ id: optional(text(20)), severity: oneOf(SEVERITY, 'MAJOR'), question: text(1_000), lldRef: optional(text(200)), proposedDefault: optional(text(500)) });

const FACT = object({ key: text(80), value: text(300), scope: optional(text(120)), step: optional(text(40)), param: optional(text(80)), lldRef: optional(text(200)), quote: optional(text(300)) });

const TOP = {
    summary: optional(text(2_000)),
    profile: optional(text(40)),
    profileReason: optional(text(1_000)),
    workflowPlan: optional(object({ count: integer(), reasoning: text(2_000), sources: list(text(200), 12) })),
    components: optional(list(COMPONENT, 30)),
    openQuestions: optional(list(QUESTION, 60)),
    appSettings: optional(list(text(200), 100)),
    connections: optional(list(text(200), 30)),
    facts: optional(list(FACT, 160)),
};

/** The whole outline with its templates (a template may be missing: templateCheck reports it). */
export const ANALYSIS_ANSWER = object({ ...TOP, workflows: list(object(WITH_TEMPLATES), 20) });

/** The answer of the template repair request (templateCheck.ts). */
export const TEMPLATE_REPAIR_ANSWER = object({
    steps: list(object({ workflow: text(120), step: text(40), candidates: list(text(200), 5), template: STEP_TEMPLATE }), 60),
});
export type TemplateRepair = Infer<typeof TEMPLATE_REPAIR_ANSWER>;

const both = (extra: { workflow?: typeof SECTIONS; top?: typeof REMOVED } = {}) => ({
    templates: object({ ...TOP, ...extra.top, workflows: list(object({ ...WITH_TEMPLATES, ...extra.workflow }), 20) }).json,
    plain: object({ ...TOP, ...extra.top, workflows: list(object({ ...PLAIN, ...extra.workflow }), 20) }).json,
});
const SCHEMAS = { analyze: both(), delta: both({ top: REMOVED }), plan: both({ workflow: SECTIONS }) };

/**
 * The format to enforce: 'analyze' = the whole outline (also pass 2 of a staged analysis), 'plan' = pass 1,
 * 'delta' = after an LLD change (with the workflows the documents no longer describe).
 */
export function analysisSchema(kind: keyof typeof SCHEMAS, templates: boolean): JsonSchema {
    return SCHEMAS[kind][templates && kind !== 'plan' ? 'templates' : 'plain'];
}

/** What is wrong with an analysis answer, by place. Empty when it has the agreed format. */
export function analysisIssues(raw: unknown): ShapeIssue[] {
    const issues: ShapeIssue[] = [];
    ANALYSIS_ANSWER.read(raw, '', issues);
    return issues;
}
