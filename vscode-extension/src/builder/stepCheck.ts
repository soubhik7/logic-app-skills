/**
 * Per-step semantic check (A-3): what can be said about ONE recommended definition before the engineer
 * sees it, without the whole workflow being valid yet.
 *
 *   - expressions that cannot parse (unbalanced quotes / brackets, unknown functions);
 *   - references to an action that is not in the workflow (body('X'), outputs('X'), actions('X'),
 *     result('X'), items('X')) — the usual way a model invents a step name;
 *   - variables('X') for a variable no InitializeVariable declares.
 *
 * Pure and deterministic: the same findings go to the engineer as warnings and, when a repair is
 * allowed, to one bounded repair call (see `repairPrompt`).
 */
import { type JsonObject, type WorkflowDoc, collectStrings, isObject, triggersOf, walkActions } from './workflowModel';
import { checkExpression, expressionsIn } from './validate';
import type { VerifiedRegistry } from '../skills/skillsLibrary';
import { replaceLeaves } from './valueControl';

export interface StepFinding {
    kind: 'expression' | 'reference' | 'variable';
    message: string;
}

const REFS = /\b(body|outputs|actions|result|items)\(\s*'((?:[^']|'')+)'\s*\)/g;
const VARS = /\bvariables\(\s*'((?:[^']|'')+)'\s*\)/g;

/** Names an expression may refer to: every action of the workflow and every declared variable. */
export function knownNames(doc: WorkflowDoc): { actions: Set<string>; variables: Set<string> } {
    const actions = new Set<string>();
    const variables = new Set<string>();
    const collect = (def: JsonObject) => {
        walkActions(def, (name, a) => {
            actions.add(name.toLowerCase());
            if (String(a.type ?? '').toLowerCase() === 'initializevariable' && isObject(a.inputs) && Array.isArray(a.inputs.variables)) {
                for (const v of a.inputs.variables) { if (isObject(v) && typeof v.name === 'string') { variables.add(v.name.toLowerCase()); } }
            }
        });
    };
    collect(doc.definition);
    for (const t of Object.keys(triggersOf(doc.definition))) { actions.add(t.toLowerCase()); }
    return { actions, variables };
}

type Known = { actions: Set<string>; variables: Set<string> };

/** Names a definition may refer to: the workflow's, its own name, the variables and children it declares. */
function knownFor(definition: JsonObject, doc: WorkflowDoc, own: { name: string }): Known {
    const known = knownNames(doc);
    known.actions.add(own.name.toLowerCase());
    if (String(definition.type ?? '').toLowerCase() === 'initializevariable' && isObject(definition.inputs) && Array.isArray(definition.inputs.variables)) {
        for (const v of definition.inputs.variables) { if (isObject(v) && typeof v.name === 'string') { known.variables.add(v.name.toLowerCase()); } }
    }
    // Children of a container recommendation (the prompt asks for empty ones, but a model may add some).
    const inner: JsonObject = { actions: isObject(definition.actions) ? definition.actions : {} };
    walkActions(inner, n => known.actions.add(n.toLowerCase()));
    return known;
}

const functionsOf = (reg: VerifiedRegistry | undefined) => reg?.expressionFunctions?.coreWdl ? new Set(reg.expressionFunctions.coreWdl.map(f => f.toLowerCase())) : undefined;

/** Findings of one string value. */
function stringFindings(s: string, known: Known, fns: Set<string> | undefined): StepFinding[] {
    const out: StepFinding[] = [];
    for (const e of expressionsIn(s)) {
        for (const p of checkExpression(e, fns)) { out.push({ kind: 'expression', message: `Expression: ${p}` }); }
        for (const m of e.matchAll(REFS)) {
            const name = m[2].replace(/''/g, "'");
            if (!known.actions.has(name.toLowerCase())) { out.push({ kind: 'reference', message: `${m[1]}('${name}') refers to an action that is not in the workflow` }); }
        }
        for (const m of e.matchAll(VARS)) {
            const name = m[1].replace(/''/g, "'");
            if (!known.variables.has(name.toLowerCase())) { out.push({ kind: 'variable', message: `variables('${name}') — no Initialize variable declares "${name}"` }); }
        }
    }
    return out;
}

/** Findings for one recommended definition (`own` = its own name and the variables it declares are known too). */
export function checkStepDefinition(definition: JsonObject, doc: WorkflowDoc, reg: VerifiedRegistry | undefined, own: { name: string }): StepFinding[] {
    const out: StepFinding[] = [];
    const seen = new Set<string>();
    const known = knownFor(definition, doc, own);
    const fns = functionsOf(reg);
    for (const s of collectStrings(definition)) {
        for (const f of stringFindings(s, known, fns)) { if (!seen.has(f.message)) { seen.add(f.message); out.push(f); } }
    }
    return out;
}

/**
 * Strict mode: every value whose expression has a finding (cannot parse, refers to an action or variable
 * that does not exist) becomes <TODO:fix …>. Returns the findings replaced. Run after the repair call.
 */
export function todoFindings(definition: JsonObject, doc: WorkflowDoc, reg: VerifiedRegistry | undefined, own: { name: string }): string[] {
    const known = knownFor(definition, doc, own);
    const fns = functionsOf(reg);
    return replaceLeaves(definition, s => { const f = stringFindings(s, known, fns)[0]; return f ? `fix: ${f.message}` : undefined; })
        .map(r => r.replace(/^fix: /, ''));
}

/** What the repair call is told: the recommendation, the findings, and the only names it may use. */
export function repairRequest(rec: { name: string; definition: JsonObject }, findings: StepFinding[], doc: WorkflowDoc): string {
    const names = knownNames(doc);
    return `You fix ONE problem list in ONE Logic Apps action definition. Change only what the findings name; keep "type", the operation identity (serviceProviderConfiguration) and every other value exactly as it is. Never invent an action name, a variable or a value: use only the names below, and when none fits write "<TODO:what is missing>".

ACTION NAME: ${rec.name}
FINDINGS:
${findings.map(f => `- ${f.message}`).join('\n')}
ACTIONS IN THE WORKFLOW (the only ones an expression may refer to): ${[...names.actions].join(', ') || 'none'}
VARIABLES DECLARED: ${[...names.variables].join(', ') || 'none'}
DEFINITION:
${JSON.stringify(rec.definition)}

Return ONLY a JSON object: {"definition": { …the corrected definition… }}`;
}

/**
 * The repaired definition is used only when it is the same kind of step (same type and operation
 * identity) and has strictly fewer findings than before.
 */
export function acceptRepair(before: JsonObject, after: unknown, doc: WorkflowDoc, reg: VerifiedRegistry | undefined, name: string, findingsBefore: number): JsonObject | undefined {
    const def = isObject(after) && isObject((after as JsonObject).definition) ? (after as JsonObject).definition as JsonObject : undefined;
    if (!def) { return undefined; }
    const spc = (d: JsonObject) => isObject(d.inputs) && isObject(d.inputs.serviceProviderConfiguration) ? JSON.stringify([d.inputs.serviceProviderConfiguration.operationId, d.inputs.serviceProviderConfiguration.serviceProviderId]) : '';
    if (String(def.type ?? '').toLowerCase() !== String(before.type ?? '').toLowerCase() || spc(def) !== spc(before)) { return undefined; }
    return checkStepDefinition(def, doc, reg, { name }).length < findingsBefore ? def : undefined;
}

/** The parts of a recommendation the repair loop reads and changes. */
export interface RepairTarget {
    name: string;
    mode?: 'add' | 'update';
    targetAction?: string;
    definition: JsonObject;
    warnings: string[];
    assumptions: string[];
}

export interface RepairOptions {
    /** Repair calls for the whole request (one per recommendation at most). */
    maxCalls: number;
    /** True once the request was cancelled: no further call is made. */
    cancelled?: () => boolean;
    log?: (line: string) => void;
    /** Hides values that must not leave this machine before a definition is sent, and puts them back in the answer. */
    protect?: (name: string, definition: JsonObject) => { definition: JsonObject; restore: <T>(v: T) => T };
}

/**
 * A-3: one bounded repair call for each recommendation whose definition has expression / reference /
 * variable findings, at most `maxCalls` in all. `ask` sends the request (only that step, its findings and
 * the names it may use — no LLD, no catalog) and returns the parsed JSON answer. The answer is used only
 * when `acceptRepair` takes it; runAfter is never taken from it (the session wires runAfter from the
 * placement). A failed call leaves the recommendation as it was, with its findings as warnings; a
 * cancellation is rethrown. Returns the number of calls made.
 */
export async function repairRecommendations(recs: RepairTarget[], doc: WorkflowDoc, reg: VerifiedRegistry | undefined, ask: (request: string, label: string) => Promise<unknown>, opts: RepairOptions): Promise<number> {
    let calls = 0;
    for (const r of recs) {
        if (calls >= opts.maxCalls || opts.cancelled?.()) { break; }
        // The name the step has in the workflow: an update keeps the name of the action it changes.
        const own = r.mode === 'update' && r.targetAction ? r.targetAction : r.name;
        const findings = checkStepDefinition(r.definition, doc, reg, { name: own });
        if (!findings.length) { continue; }
        calls++;
        const n = `${findings.length} finding${findings.length > 1 ? 's' : ''}`;
        try {
            const safe = opts.protect?.(own, r.definition) ?? { definition: r.definition, restore: <T>(v: T) => v };
            const answer = await ask(repairRequest({ name: own, definition: safe.definition }, findings, doc), `Fix ${own} (${n})`);
            const fixed = acceptRepair(r.definition, safe.restore(answer), doc, reg, own, findings.length);
            if (!fixed) { opts.log?.(`${own}: repair call did not improve the definition — findings kept as warnings`); continue; }
            delete fixed.runAfter;
            r.definition = fixed;
            const left = checkStepDefinition(fixed, doc, reg, { name: own }).map(f => f.message);
            const kept = r.warnings.filter(w => !findings.some(f => f.message === w));
            r.warnings = [...kept, ...left.filter(w => !kept.includes(w))];
            r.assumptions.push(`The definition was corrected once by a repair call (${n})`);
            opts.log?.(`${own}: ${findings.length} finding(s) → ${left.length} after one repair call`);
        } catch (e) {
            if ((e as Error)?.message === 'Cancelled' || opts.cancelled?.()) { throw e; }
            opts.log?.(`${own}: repair call failed (${(e as Error).message}) — findings kept as warnings`);
        }
    }
    return calls;
}
