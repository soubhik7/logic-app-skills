/**
 * Build units: groups of connected outline steps that one AI request can answer together (full auto build).
 *
 * Every request resends the rules, the LLD and the workflow, so the number of requests decides what a build
 * costs. A unit is derived in code from the outline — no AI call, nothing about a specific workflow:
 *   - consecutive pending steps that go into the same container, at most MAX_UNIT_STEPS;
 *   - the children of a container the unit itself creates, when all of them still fit (otherwise the
 *     container's children are the next unit, and the container exists by then);
 *   - a step that is stale, has no buildable catalog candidate, waits for an answer or goes into a container
 *     nothing explains is a unit of its own: it is recommended on its own, as in the step-by-step build.
 *
 * It also translates the container names an outline uses. The analysis writes them from the LLD
 * ("Check_Rows (true branch)", "For each table"), while the pipeline knows container ids
 * ("Check_Rows", "Check_Rows#else"). Pure logic (no vscode import).
 */
import type { ContainerView, OpenQuestion, OutlineStep, OutlineWorkflow } from '../shared/types';
import { ROOT } from './workflowModel';

export const MAX_UNIT_STEPS = 8;

const BRANCHING = ['action.ifCondition', 'action.switch'];
const CONTAINER_ENTRIES = new Set([...BRANCHING, 'action.forEach', 'action.until']);

/** Where a step goes: a container the workflow has, or one that a pending outline step will create. */
export interface StepPlace {
    /** Container id in the workflow. */
    id?: string;
    /** The pending outline step that creates the container. */
    by?: string;
    /** Branch of an If / Switch: '' = its own actions (True), 'else', 'default' or 'case:<name>'. */
    branch: string;
}

export interface PlaceContext {
    containers: Array<Pick<ContainerView, 'id' | 'label' | 'owner'>>;
    /** Outline step id → the action that implements it. */
    stepActions: Record<string, string>;
}

export interface BuildUnit {
    steps: OutlineStep[];
    /** Set when the unit is one step that has to be recommended on its own, and why. */
    alone?: string;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** "Check_Rows (true branch)" → base "Check_Rows", branch ''; undefined when the name names no branch. */
export function splitBranch(name: string): { base: string; branch: string } | undefined {
    if (name.length > 300) { return undefined; }
    const branchOf = (t: string): string | undefined => {
        const s = t.trim();
        const c = /^case\s*[:=]?\s*["']?(.+?)["']?$/i.exec(s);
        if (c) { return `case:${c[1]}`; }
        if (/\b(?:false|else|otherwise)\b|^no\b/i.test(s)) { return 'else'; }
        if (/\bdefault\b/i.test(s)) { return 'default'; }
        return /\b(?:true|then)\b|^yes\b/i.test(s) ? '' : undefined;
    };
    const forms = [
        /^(.+?)\s*[([{]\s*([^()[\]{}]+?)\s*[)\]}]\s*$/,
        /^(.+?)\s*(?:▸|›|»|>|#|\/|:|\s[-–—]\s)\s*(.+)$/,
        /^(.+?)[\s_]+((?:if[\s_]+)?(?:true|false|else|then)(?:[\s_]+(?:branch|path|side|actions))?)$/i,
    ];
    for (const re of forms) {
        const m = re.exec(name.trim());
        const branch = m ? branchOf(m[2]) : undefined;
        if (m && branch !== undefined) { return { base: m[1].trim(), branch }; }
    }
    const of = /^(?:the\s+)?((?:if\s+)?(?:true|false|else|then)(?:\s+(?:branch|path|side))?)\s+(?:of|in)\s+(.+)$/i.exec(name.trim());
    const branch = of ? branchOf(of[1]) : undefined;
    return of && branch !== undefined ? { base: of[2].trim(), branch } : undefined;
}

const containerId = (action: string, branch: string) => (branch ? `${action}#${branch}` : action);
const isContainerStep = (s: OutlineStep, ids: Iterable<string>) => { const set = new Set(ids); return s.candidates.some(c => set.has(c)); };

/** The container an outline step goes into, or undefined when its name cannot be explained (or it has none). */
export function placeOf(o: OutlineWorkflow, step: OutlineStep, ctx: PlaceContext): StepPlace | undefined {
    const name = step.container?.trim();
    if (!name) { return undefined; }
    const k = key(name);
    if (name === ROOT || ['root', 'toplevel', 'pipeline', 'pipelineroot', 'pipelinetoplevel', 'workflow', 'main'].includes(k)) { return { id: ROOT, branch: '' }; }
    const direct = ctx.containers.find(c => c.id === name) ?? ctx.containers.find(c => key(c.id) === k || key(c.label) === k);
    if (direct) { return { id: direct.id, branch: '' }; }
    const at = o.steps.findIndex(s => s.id === step.id);
    const before = o.steps.slice(0, at < 0 ? o.steps.length : at).reverse();
    /** The container a step has created, or will create. A skipped step creates none. */
    const made = (s: OutlineStep, branch: string): StepPlace | undefined => {
        const action = ctx.stepActions[s.id];
        if (action) {
            const id = containerId(action, branch);
            return ctx.containers.some(c => c.id === id) || branch.startsWith('case:') ? { id, branch } : undefined;
        }
        return s.status === 'pending' ? { by: s.id, branch } : undefined;
    };
    const named = (base: string, kinds: Iterable<string>) => {
        const b = key(base);
        // "S3#else": the If / loop that outline step S3 creates.
        const byId = before.find(s => key(s.id) === b && isContainerStep(s, kinds));
        return byId ? byId : b.length < 4 ? undefined : before.find(s => isContainerStep(s, kinds) && (key(s.title).includes(b) || (ctx.stepActions[s.id] && key(ctx.stepActions[s.id]) === b)));
    };
    const split = splitBranch(name);
    if (split) {
        const owner = ctx.containers.find(c => c.owner && key(c.owner) === key(split.base) && c.id === containerId(c.owner, split.branch) && ctx.containers.some(x => x.id === `${c.owner}#else` || x.id.startsWith(`${c.owner}#case:`)));
        if (owner) { return { id: owner.id, branch: split.branch }; }
        // "For_Each_Table (If true branch)": the If the outline puts in that loop before this step.
        const s = named(split.base, BRANCHING) ?? before.find(x => isContainerStep(x, BRANCHING) && !!x.container && key(x.container) === key(split.base));
        return s ? made(s, split.branch) : undefined;
    }
    const s = named(name, CONTAINER_ENTRIES);
    return s ? made(s, '') : undefined;
}

export interface UnitContext extends PlaceContext {
    /** True when the step's candidates hold an entry an action can be built from. */
    buildable?: (s: OutlineStep) => boolean;
    /** Outline steps that wait for an answer (see blockedSteps). */
    blocked?: ReadonlySet<string>;
}

/** Steps an unanswered question stops: a blocker or a missing building block asked for that very step. */
export function blockedSteps(questions: OpenQuestion[] | undefined, workflow: string): Set<string> {
    return new Set((questions ?? []).filter(q => !q.answer && !!q.step && (!q.workflow || q.workflow === workflow) && (q.severity === 'BLOCKER' || q.kind === 'gap')).map(q => q.step!));
}

/** All pending steps of the outline as units, in order; every pending step is in exactly one unit. */
export function deriveUnits(o: OutlineWorkflow, ctx: UnitContext, max = MAX_UNIT_STEPS): BuildUnit[] {
    const pending = o.steps.filter(s => s.status === 'pending');
    const places = new Map(pending.map(s => [s.id, placeOf(o, s, ctx)] as const));
    const why = (s: OutlineStep): string | undefined =>
        s.stale ? 'the LLD changed under it'
            : !s.candidates.length || (ctx.buildable && !ctx.buildable(s)) ? 'no catalog entry was chosen for it'
                : ctx.blocked?.has(s.id) ? 'it waits for an answer'
                    : s.container?.trim() && !places.get(s.id) ? `its container "${s.container}" is not in the workflow`
                        : undefined;
    const keyOf = (p: StepPlace | undefined) => (!p ? '' : p.id ?? `${p.by}|${p.branch}`);
    const units: BuildUnit[] = [];
    let unit: BuildUnit | undefined;
    let home = '';
    for (let i = 0; i < pending.length; i++) {
        const s = pending[i];
        const reason = why(s);
        if (reason) { units.push({ steps: [s], alone: reason }); unit = undefined; continue; }
        const p = places.get(s.id);
        // No container in the outline: it follows the step before it.
        const k = p ? keyOf(p) : home;
        const mine = unit ? new Set(unit.steps.map(x => x.id)) : new Set<string>();
        let fits = !!unit && unit.steps.length < max && (k === home || !p);
        if (unit && !fits && p?.by && mine.has(p.by)) {
            // Children of a container this unit creates: all of them or none, so the container is never half asked for.
            let run = 0;
            const makers = new Set(mine);
            for (let j = i; j < pending.length; j++) {
                const q = places.get(pending[j].id);
                if (!q?.by || !makers.has(q.by) || why(pending[j])) { break; }
                makers.add(pending[j].id);
                run++;
            }
            fits = unit.steps.length + run <= max;
        }
        if (unit && fits) { unit.steps.push(s); continue; }
        unit = { steps: [s] };
        home = k;
        units.push(unit);
    }
    return units;
}

/**
 * The steps that depend on `id`, directly or through another one: by the outline's dependsOn, by a template
 * input that comes from it, or because their prepared answer (`items`, by step id) names its action.
 */
export function dependentSteps(o: OutlineWorkflow, id: string, action?: string, items: Record<string, unknown> = {}): Set<string> {
    const found = new Set<string>([id.toLowerCase()]);
    const names = new Map<string, string>(action ? [[id.toLowerCase(), action]] : []);
    const itemOf = new Map(Object.entries(items).map(([k, v]) => [k.toLowerCase(), v]));
    for (const [k, v] of itemOf) { const n = (v as { name?: unknown } | undefined)?.name; if (typeof n === 'string' && n && !names.has(k)) { names.set(k, n); } }
    // Outline order: what a step depends on comes before it, so one pass follows a whole chain.
    for (const s of o.steps) {
        const me = s.id.toLowerCase();
        if (found.has(me)) { continue; }
        const text = itemOf.has(me) ? JSON.stringify(itemOf.get(me)) : '';
        const reads = [...found].some(f => { const n = names.get(f); return !!n && text.includes(`'${n}'`); });
        if (reads || s.dependsOn?.some(d => found.has(d.toLowerCase())) || s.template?.inputs.some(i => i.kind === 'step' && found.has((i.ref ?? '').toLowerCase()))) { found.add(me); }
    }
    found.delete(id.toLowerCase());
    return found;
}

/** The next unit to build, or undefined when nothing is pending. */
export function nextUnit(o: OutlineWorkflow | undefined, ctx: UnitContext): BuildUnit | undefined {
    return o ? deriveUnits(o, ctx)[0] : undefined;
}

/**
 * The container of a unit's step as the AI is told: the id the workflow has, or — for a container that another
 * item of the same request creates — how to write it from that item's name.
 */
export function placeText(p: StepPlace | undefined): string | undefined {
    if (!p) { return undefined; }
    if (p.id) { return p.id; }
    return `"<name of your ${p.by} item>${p.branch ? `#${p.branch}` : ''}"${p.branch === 'else' ? ' (its False branch)' : ''}`;
}

/** Replaces an action's name everywhere another planned item refers to it (expressions, container, placement, runAfter). */
export function renameReferences<T>(item: T, from: string, to: string): T {
    if (from === to) { return item; }
    const quoted = new RegExp(`\\(\\s*'${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "''")}'\\s*\\)`, 'g');
    const walk = (v: unknown): unknown => {
        if (typeof v === 'string') {
            if (v === from) { return to; }
            if (v.startsWith(`${from}#`)) { return to + v.slice(from.length); }
            return v.replace(quoted, () => `('${to.replace(/'/g, "''")}')`);
        }
        if (Array.isArray(v)) { return v.map(walk); }
        if (v && typeof v === 'object') { return Object.fromEntries(Object.entries(v).map(([k, x]) => [k === from ? to : k, walk(x)])); }
        return v;
    };
    return walk(item) as T;
}
