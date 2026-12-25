/**
 * An outline step built without an AI call (logicAppBuilder.build.ruleSteps, on by default).
 *
 * Only for a plain case: the next outline item (the trigger or a step) has one catalog candidate that is
 * built from parameters — or several, of which the tool can choose one from the evidence (candidateChoice,
 * logicAppBuilder.build.chooseEntryByRule) — a step has no LLD branching (no dependencies, or only the step
 * before it) and goes into the container the cursor is on, and every required parameter has a VERIFIED fact
 * of the LLD (its quote was found in the documents) — nothing from a reference project, a guess or a skill
 * default. The caller still runs every check of a normal recommendation and asks the AI instead on any
 * warning or TODO.
 *
 * What this cannot know: anything the LLD says about the step beyond the fact sheet. That is why it
 * is only for the plainest case, the rationale says how the step was made, and Refine asks the AI.
 * Pure logic (no vscode import).
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type { ContainerView, LldFact, OutlineWorkflow } from '../shared/types';
import type { RawRecommendation } from '../ai/prompts';
import { assemble, assemblyPlan } from './assemble';
import { stepFacts } from '../ai/facts';
import { isSequentialStep } from '../ai/prompts';
import { chooseCandidate } from './candidateChoice';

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
    /** Choose between several candidates from the evidence (build.chooseEntryByRule). */
    choose?: boolean;
}

/** The rule-built recommendation for the next outline step, or undefined when the AI must decide. */
export function ruleStep(p: RuleStepInput): RawRecommendation | undefined {
    const o = p.outline;
    if (!o) { return undefined; }
    // The trigger first; then the next pending step.
    const isTrigger = o.trigger.status === 'pending';
    const step = isTrigger ? undefined : o.steps.find(s => s.status === 'pending');
    const item = isTrigger
        ? { id: 'TRIGGER', title: o.trigger.title, candidates: o.trigger.candidates, notes: undefined as string | undefined, lldRef: o.trigger.lldRef }
        : step && { id: step.id, title: step.title, candidates: step.candidates, notes: step.notes, lldRef: step.lldRef };
    if (!item || !item.candidates.length) { return undefined; }
    const template = isTrigger ? o.trigger.template : step?.template;
    if (step && (step.stale || (step.dependsOn?.length && !isSequentialStep(o, step)))) { return undefined; }
    const cursor = p.containers.find(c => c.id === p.cursor);
    if (step) {
        if (!cursor) { return undefined; }
        if (step.container && step.container !== '$root' && ![cursor.id, cursor.label, cursor.owner].some(x => x && x.toLowerCase() === step.container!.toLowerCase())) { return undefined; }
        if (step.container === '$root' && cursor.depth > 0) { return undefined; }
    }
    const facts = stepFacts(p.facts, o.name, item.id);
    // A fact from a table row: what the other cells say about the step needs the AI's reading.
    if (facts.some(f => f.detail)) { return undefined; }
    // The template says the step uses more than the values on the fact sheet: that needs the AI's reading.
    if (template) {
        const other = template.inputs.filter(i => i.kind === 'step' || i.kind === 'component' || i.kind === 'missing' || (i.kind === 'trigger' && !isTrigger));
        const stated = template.inputs.filter(i => i.kind === 'fixed' || i.kind === 'setting').length;
        const retry = /\bretr(?:y|ies)/i.test(template.onError ?? '') && !facts.some(f => /retry/i.test(f.param ?? ''));
        if (other.length || stated > facts.length || retry) { return undefined; }
    }
    let entryId = item.candidates[0];
    let chosen: string | undefined;
    if (item.candidates.length > 1) {
        const c = p.choose ? chooseCandidate({ lib: p.lib, candidates: item.candidates, text: `${item.title} ${item.notes ?? ''}`, facts }) : undefined;
        if (!c) { return undefined; }
        entryId = c.id;
        chosen = c.reason;
    }
    const plan = assemblyPlan(p.lib, entryId);
    if (typeof plan !== 'object' || (plan.entryKind === 'trigger') !== isTrigger) { return undefined; }
    // Lists (variables, headers …) need the step's own reading of the LLD.
    if (plan.arrays.some(a => a.fields.some(f => f.required))) { return undefined; }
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
        kind: isTrigger ? 'trigger' : 'action',
        mode: 'add',
        name: actionNameFrom(item.title, p.actionStyle),
        ...(cursor && !isTrigger ? { container: cursor.id } : {}),
        catalogId: plan.entryId,
        stepRef: item.id,
        title: item.title,
        rationale: `Built without an AI call: catalog entry ${plan.entryId}${chosen ? ` (chosen by the tool: ${chosen})` : ''} with the values the LLD states (${used.map(f => `${f.key} — ${f.lldRef ?? 'LLD'}`).join('; ')}). The AI did not read the LLD section for this ${isTrigger ? 'trigger' : 'step'} — use Refine if it says more.`,
        ...(item.lldRef ? { lldRef: item.lldRef } : {}),
        slots: { parameters },
        appSettings: [],
        connections: [],
        todos: [],
        assumptions: used.map(f => `${f.param} = ${f.value} (fact ${f.id}, quote checked against the LLD)`),
        skillRules: [],
        confidence: 'high',
    };
}
