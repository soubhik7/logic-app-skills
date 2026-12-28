/**
 * What a pipeline uses, read from its definition: the datasets, linked services, data flows, pipelines and
 * global parameters its activities name, each with those activities. Factory Resources, the Related tab and
 * the reference fields show it. Pure (unit tested).
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export type ResourceKind = 'datasets' | 'linkedServices' | 'dataflows' | 'pipelines' | 'globals';
export interface Use { name: string; steps: string[] }
const KIND: Record<string, ResourceKind> = { DatasetReference: 'datasets', LinkedServiceReference: 'linkedServices', DataFlowReference: 'dataflows', PipelineReference: 'pipelines' };

/** Every trigger and activity at every level, with its name. */
export function eachNode(def: Obj, visit: (name: string, node: Obj, trigger: boolean) => void): void {
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            visit(n, a, false);
            walk(a.actions);
            if (isObj(a.else)) { walk(a.else.actions); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(a.default)) { walk(a.default.actions); }
        }
    };
    if (isObj(def.triggers)) { for (const [n, tr] of Object.entries(def.triggers)) { if (isObj(tr)) { visit(n, tr, true); } } }
    walk(def.actions);
}

export function resourcesOf(def: Obj): Record<ResourceKind, Use[]> {
    const found: Record<ResourceKind, Map<string, Use>> = { datasets: new Map(), linkedServices: new Map(), dataflows: new Map(), pipelines: new Map(), globals: new Map() };
    const note = (kind: ResourceKind, name: string, step: string) => {
        const u = found[kind].get(name) ?? { name, steps: [] };
        if (!u.steps.includes(step)) { u.steps.push(step); }
        found[kind].set(name, u);
    };
    const scan = (v: unknown, step: string): void => {
        if (typeof v === 'string') { for (const m of v.matchAll(/pipeline\(\)\.globalParameters\.(\w+)/gi)) { note('globals', m[1], step); } return; }
        if (Array.isArray(v)) { v.forEach(x => scan(x, step)); return; }
        if (!isObj(v)) { return; }
        const kind = typeof v.type === 'string' ? KIND[v.type] : undefined;
        if (kind && typeof v.referenceName === 'string' && v.referenceName) { note(kind, v.referenceName, step); }
        for (const [k, x] of Object.entries(v)) { if (!CHILDREN.has(k)) { scan(x, step); } }
    };
    eachNode(def, (name, node) => scan(node, name));
    const list = (m: Map<string, Use>) => [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { datasets: list(found.datasets), linkedServices: list(found.linkedServices), dataflows: list(found.dataflows), pipelines: list(found.pipelines), globals: list(found.globals) };
}
/** Held activities are visited on their own. */
const CHILDREN = new Set(['actions', 'else', 'cases', 'default']);

/**
 * The activities whose output an activity can read: those it runs after, directly or not, and the same for
 * every container it sits in.
 */
export function activitiesBefore(def: Obj, name: string): string[] {
    const out: string[] = [];
    const holderOf = new Map<string, Obj>();
    const ownerOf = new Map<string, string>();
    const walk = (acts: unknown, owner?: string) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            holderOf.set(n, acts);
            if (owner) { ownerOf.set(n, owner); }
            if (!isObj(a)) { continue; }
            walk(a.actions, n);
            if (isObj(a.else)) { walk(a.else.actions, n); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions, n); } } }
            if (isObj(a.default)) { walk(a.default.actions, n); }
        }
    };
    walk(def.actions);
    for (let cur: string | undefined = name; cur; cur = ownerOf.get(cur)) {
        const holder = holderOf.get(cur);
        const queue = [cur];
        while (queue.length) {
            const a = holder?.[queue.shift()!];
            for (const p of Object.keys(isObj(a) && isObj(a.runAfter) ? a.runAfter : {})) { if (p !== name && !out.includes(p) && holder && p in holder) { out.push(p); queue.push(p); } }
        }
    }
    return out;
}

/** Inside a ForEach, at any depth: @item() has a value. */
export function insideLoop(def: Obj, name: string): boolean {
    let found = false;
    eachNode(def, (_n, node) => {
        if (String(node.type).toLowerCase() === 'foreach' && isObj(node.actions)) { eachNode({ actions: node.actions }, n => { if (n === name) { found = true; } }); }
    });
    return found;
}
