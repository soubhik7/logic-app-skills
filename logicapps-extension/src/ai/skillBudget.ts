/**
 * How much room every build prompt gives a skill's rules. The prompt builders (prompts.ts) and the learning
 * gate (learning/promptBudget.ts) read the same numbers: rule text beyond its room is never shown to the
 * model, so a learned rule that does not fit teaches nothing, and one that fits by pushing another out
 * makes the builder forget. Raising a number here costs tokens on every step of every build.
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import { GOVERNANCE_SKILLS, routable } from './skillRouter';

export interface SkillSlot {
    /** Which prompts show the skill, for messages. */
    where: string;
    maxChars: number;
    includeDecisionTables: boolean;
}

/** In every prompt: the analysis and each step. */
export const GOVERNANCE_SLOTS = {
    'standards-project': { where: 'every prompt', maxChars: 3_500, includeDecisionTables: true },
    'governance-grounding': { where: 'every prompt', maxChars: 3_000, includeDecisionTables: false },
} satisfies Record<string, SkillSlot>;

/** Only in the LLD analysis. */
export const INTAKE_SLOTS = {
    'orchestration-lld-build': { where: 'the LLD analysis', maxChars: 3_000, includeDecisionTables: false },
    'design-intake': { where: 'the LLD analysis', maxChars: 1_200, includeDecisionTables: false },
} satisfies Record<string, SkillSlot>;

/** Topic skills chosen from the LLD for the whole build, in rank order (engines with a prompt cache). */
export const ROUTED_BUDGET = { total: 10_000, each: 2_800, min: 1_000, skills: 5 };
/** Skills of one step, on an engine without a prompt cache: every character is paid on every step. */
export const STEP_BUDGET = { total: 6_000, each: 2_400, min: 1_000, skills: 3 };
/** The same when one request covers several steps. */
export const UNIT_BUDGET = { total: 10_000, each: 2_400, min: 1_000, skills: 5 };
/** Skills of a step's catalog entries that the routed set does not hold. */
export const EXTRA_BUDGET = { each: 1_800, skills: 2 };

/** Entry kinds an outline step can name as its candidate: their skills travel with the step. */
const STEP_KINDS = ['trigger', 'action', 'connectorOperation', 'pattern'];

/** Where a build shows this skill's rules, roomiest first. Empty: no build prompt ever shows them. */
export function skillSlots(lib: SkillsLibrary, name: string): SkillSlot[] {
    if (!lib.getSkill(name)) { return []; }
    const fixed: SkillSlot | undefined = (GOVERNANCE_SLOTS as Record<string, SkillSlot>)[name];
    if (fixed) { return [fixed]; }
    const out: SkillSlot[] = [];
    const intake: SkillSlot | undefined = (INTAKE_SLOTS as Record<string, SkillSlot>)[name];
    if (intake) { out.push(intake); }
    if (routable(name)) { out.push({ where: 'a build whose LLD needs the skill', maxChars: ROUTED_BUDGET.each, includeDecisionTables: true }); }
    if (!GOVERNANCE_SKILLS.has(name) && lib.entriesOfKind(...STEP_KINDS).some(e => e.skills?.includes(name))) {
        out.push({ where: 'a step on an engine without a prompt cache', maxChars: STEP_BUDGET.each, includeDecisionTables: true });
        out.push({ where: 'a step whose catalog entry names the skill', maxChars: EXTRA_BUDGET.each, includeDecisionTables: true });
    }
    return out.sort((a, b) => b.maxChars - a.maxChars);
}
