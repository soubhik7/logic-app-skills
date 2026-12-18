/**
 * An outline step built without an AI call (logicAppBuilder.build.ruleSteps, on by default).
 *
 * Only for the plainest case: the next outline step (not the trigger) has exactly one catalog
 * candidate that is built from parameters, no LLD branching (dependsOn), goes into the container
 * the cursor is on, and every required parameter has a VERIFIED fact of the LLD (its quote was found
 * in the documents) — nothing from a reference project, a guess or a skill default. The caller still
 * runs every check of a normal recommendation and asks the AI instead on any warning or TODO.
 *
 * What this cannot know: anything the LLD says about the step beyond the fact sheet. That is why it
 * is off by default and the rationale says how the step was made.
 * Pure logic (no vscode import).
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type { ContainerView, LldFact, OutlineWorkflow } from '../shared/types';
import type { RawRecommendation } from '../ai/prompts';
import { assemble, assemblyPlan } from './assemble';
import { stepFacts } from '../ai/facts';

export type ActionStyle = 'Snake_Case' | 'PascalCase' | 'camelCase' | 'kebab-case';

/** An action name from a step title in the project's style (Snake_Case when none is clear). */
export function actionNameFrom(title: string, style: ActionStyle = 'Snake_Case'): string {
    const words = title.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (!words.length) { return 'New_Action'; }
    const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
    let name: string;
    switch (style) {
        case 'PascalCase': name = words.map(cap).join(''); break;
        case 'camelCase': name = words.map((w, i) => (i ? cap(w) : w.charAt(0).toLowerCase() + w.slice(1))).join(''); break;
        case 'kebab-case': name = words.map(w => w.toLowerCase()).join('-'); break;
        default: name = words.map(cap).join('_');
    }
    return /^[A-Za-z]/.test(name) ? name.slice(0, 80) : `Step_${name}`.slice(0, 80);
}

export interface RuleStepInput {
    lib: SkillsLibrary;
    outline: OutlineWorkflow | undefined;
    facts: LldFact[] | undefined;
    containers: ContainerView[];
    cursor: string;
    actionStyle?: ActionStyle;
    connectionKeys?: (serviceProviderId: string | undefined, managed: boolean | undefined) => string[];
}

/** The rule-built recommendation for the next outline step, or undefined when the AI must decide. */
export function ruleStep(p: RuleStepInput): RawRecommendation | undefined {
    const o = p.outline;
    if (!o || o.trigger.status === 'pending') { return undefined; }
    const step = o.steps.find(s => s.status === 'pending');
    if (!step || step.stale || step.candidates.length !== 1 || step.dependsOn?.length) { return undefined; }
    const cursor = p.containers.find(c => c.id === p.cursor);
    if (!cursor) { return undefined; }
    if (step.container && step.container !== '$root' && ![cursor.id, cursor.label, cursor.owner].some(x => x && x.toLowerCase() === step.container!.toLowerCase())) { return undefined; }
    if (step.container === '$root' && cursor.depth > 0) { return undefined; }
    const plan = assemblyPlan(p.lib, step.candidates[0]);
    if (typeof plan !== 'object' || plan.entryKind === 'trigger') { return undefined; }
    // Lists (variables, headers …) need the step's own reading of the LLD.
    if (plan.arrays.some(a => a.fields.some(f => f.required))) { return undefined; }
    const facts = stepFacts(p.facts, o.name, step.id);
    const parameters: Record<string, unknown> = {};
    const used: LldFact[] = [];
    for (const s of plan.slots) {
        const f = facts.find(x => x.param!.toLowerCase() === s.name.toLowerCase());
        if (f) {
            if (s.allowed && !s.allowed.some(a => String(a).toLowerCase() === f.value.toLowerCase())) { return undefined; }
            parameters[s.name] = s.type === 'integer' || s.type === 'number' ? (Number.isFinite(Number(f.value)) ? Number(f.value) : f.value) : f.value;
            used.push(f);
        } else if (s.required) {
            return undefined;
        }
    }
    if (!used.length) { return undefined; }
    const built = assemble(plan, { parameters }, { connectionKeys: p.connectionKeys?.(plan.connection?.serviceProviderId, plan.connection?.managed) ?? [] });
    if (built.warnings.length || built.missing.length || JSON.stringify(built.definition).includes('<TODO')) { return undefined; }
    return {
        kind: 'action',
        mode: 'add',
        name: actionNameFrom(step.title, p.actionStyle),
        container: cursor.id,
        catalogId: plan.entryId,
        stepRef: step.id,
        title: step.title,
        rationale: `Built without an AI call: catalog entry ${plan.entryId} with the values the LLD states (${used.map(f => `${f.key} — ${f.lldRef ?? 'LLD'}`).join('; ')}). The AI did not read the LLD section for this step — use Refine if it says more.`,
        ...(step.lldRef ? { lldRef: step.lldRef } : {}),
        slots: { parameters },
        appSettings: [],
        connections: [],
        todos: [],
        assumptions: used.map(f => `${f.param} = ${f.value} (fact ${f.id}, quote checked against the LLD)`),
        skillRules: [],
        confidence: 'high',
    };
}
