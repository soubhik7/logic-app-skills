/**
 * How the designer arranges the activities of one container (the pipeline, a ForEach, a case …).
 * Pure: no React and no DOM.
 *
 * A chain is a column and a fan-out is lanes side by side that close where they join (pattern P1).
 * Data Factory has no Try / Catch scope: a failure path hangs off the activity it watches. So an
 * activity that does not run after success gets a lane of its own beside the path that goes on.
 */

/** runAfter entries of one activity: predecessor → conditions (SUCCEEDED, FAILED, SKIPPED, COMPLETED). */
export type RunAfterOf = (name: string) => Record<string, unknown>;

export interface Lane {
    blocks: Block[];
    /** The lane runs on into what is drawn below the fork: the join, or the "+" that ends the container. */
    out: boolean;
}
export type Block =
    | { kind: 'node'; name: string }
    /** `main`: the lane that is the path after success; the container's closing "+" sits at its end. */
    | { kind: 'par'; lanes: Lane[]; main?: number; /** lanes that run after success (drawn first) */ ok: number };

export interface Layout {
    blocks: Block[];
    /** Paths that could not be drawn at the activity they follow (they watch several): lanes of their own at the end. */
    handlers: Block[][];
}

const statuses = (v: unknown): string[] => (Array.isArray(v) ? v.map(x => String(x).toUpperCase()) : []);
/** The dependency lets the run go on after success (Completed includes it). */
export const onSuccess = (v: unknown): boolean => statuses(v).some(x => x === 'SUCCEEDED' || x === 'COMPLETED');

/** The activities a run of blocks starts with / ends with (a fork has one of each per lane). */
export const startsOf = (blocks: Block[]): string[] => { const b = blocks[0]; return !b ? [] : b.kind === 'node' ? [b.name] : b.lanes.flatMap(l => startsOf(l.blocks)); };
export const endsOf = (blocks: Block[]): string[] => { const b = blocks[blocks.length - 1]; return !b ? [] : b.kind === 'node' ? [b.name] : b.lanes.flatMap(l => endsOf(l.blocks)); };
/** The ends that run on into what is drawn below (a dead-end failure lane does not). */
export const openEnds = (blocks: Block[]): string[] => { const b = blocks[blocks.length - 1]; return !b ? [] : b.kind === 'node' ? [b.name] : b.lanes.filter(l => l.out).flatMap(l => openEnds(l.blocks)); };
export const lastNode = (blocks: Block[]): string | undefined => { const b = blocks[blocks.length - 1]; return b?.kind === 'node' ? b.name : undefined; };

interface Chain { blocks: Block[]; join?: string }

/** Series-parallel arrangement of `names` over the edges `edge` lets through; undefined when the graph is not series-parallel. */
function arrange(names: string[], runAfter: RunAfterOf, edge: (v: unknown) => boolean, main: boolean): { blocks: Block[]; placed: Set<string> } | undefined {
    const inSet = new Set(names);
    const all = new Map(names.map(n => [n, Object.entries(runAfter(n)).filter(([p]) => inSet.has(p) && p !== n)]));
    const preds = new Map(names.map(n => [n, all.get(n)!.filter(([, v]) => edge(v)).map(([p]) => p)]));
    const good = (from: string, to: string) => onSuccess(runAfter(to)[from]);
    const placed = new Set<string>();
    let ok = true;

    /** From `start` to its end, or to the activity where it meets other lanes. `path`: the way after success, which ends in the "+". */
    const chain = (start: string, path: boolean): Chain => {
        const blocks: Block[] = [];
        let cur: string | undefined = start;
        while (cur && ok) {
            if (placed.has(cur)) { ok = false; break; }
            blocks.push({ kind: 'node', name: cur });
            placed.add(cur);
            const at: string = cur;
            const next = names.filter(m => preds.get(m)!.includes(at));
            if (!next.length) { return { blocks }; }
            if (next.length === 1 && (good(at, next[0]) || !path)) {
                if (preds.get(next[0])!.length > 1) { return { blocks, join: next[0] }; }
                cur = next[0];
                continue;
            }
            const f = fork(next.filter(m => good(at, m)), next.filter(m => !good(at, m)), path);
            if (!f) { ok = false; break; }
            blocks.push(f.block);
            if (!f.join) { return { blocks }; }
            if (!preds.get(f.join)!.every(p => placed.has(p))) { return { blocks, join: f.join }; }
            cur = f.join;
            path = f.path;
        }
        return { blocks };
    };
    const fork = (good: string[], bad: string[], path: boolean): { block: Block; join?: string; path: boolean } | undefined => {
        const okLanes = good.map(n => chain(n, path && good.length === 1));
        const badLanes = bad.map(n => chain(n, false));
        // Nothing runs after success yet: an empty lane keeps the place of the next activity.
        if (path && !good.length) { okLanes.push({ blocks: [] }); }
        const lanes = [...okLanes, ...badLanes];
        const joins = [...new Set(lanes.map(l => l.join).filter((x): x is string => !!x))];
        if (!ok || joins.length > 1) { return undefined; }
        const joined = okLanes.some(l => !!l.join);
        // One way after success that does not join: the closing "+" belongs at its end, not under the fork.
        const mainLane = path && okLanes.length === 1 && !joined ? 0 : undefined;
        return {
            block: {
                kind: 'par', ok: okLanes.length, ...(mainLane === undefined ? {} : { main: mainLane }),
                lanes: lanes.map((l, i) => ({ blocks: l.blocks, out: joins.length ? !!l.join : i < okLanes.length && mainLane === undefined })),
            },
            join: joins[0], path: path && joined,
        };
    };

    // Roots: no predecessor at all in this container (an activity that only follows a failure is not one).
    const roots = names.filter(n => all.get(n)!.length === 0);
    let blocks: Block[] = [];
    if (roots.length === 1) {
        const c = chain(roots[0], main);
        blocks = c.blocks;
        if (c.join) { ok = false; }
    } else if (roots.length > 1) {
        const f = fork(roots, [], main);
        if (!f) { return undefined; }
        blocks = [f.block];
        if (f.join && ok) { blocks.push(...chain(f.join, f.path).blocks); }
    }
    return ok ? { blocks, placed } : undefined;
}

/**
 * Arranges one container. Every failure path is drawn at its activity when the graph allows it; if not,
 * the path after success is drawn and the rest become `handlers`. Undefined when even that is not
 * series-parallel: the caller then falls back to a plain list.
 */
export function layout(names: string[], runAfter: RunAfterOf): Layout | undefined {
    const whole = arrange(names, runAfter, () => true, true);
    if (whole && whole.placed.size === names.length) { return { blocks: whole.blocks, handlers: [] }; }
    const success = arrange(names, runAfter, onSuccess, true);
    if (!success) { return undefined; }
    let rest = names.filter(n => !success.placed.has(n));
    const handlers: Block[][] = [];
    while (rest.length) {
        // The first path of the rest: its start and everything that only follows it.
        const left = rest;
        const start = left.find(n => !Object.keys(runAfter(n)).some(p => p !== n && left.includes(p))) ?? left[0];
        const group = new Set([start]);
        for (let grew = true; grew;) {
            grew = false;
            for (const n of left) {
                const inside = Object.keys(runAfter(n)).filter(p => left.includes(p));
                if (!group.has(n) && inside.length && inside.every(p => group.has(p))) { group.add(n); grew = true; }
            }
        }
        const members = left.filter(n => group.has(n));
        const a = arrange(members, runAfter, () => true, false);
        handlers.push(a && a.placed.size === members.length ? a.blocks : members.map(name => ({ kind: 'node' as const, name })));
        rest = left.filter(n => !group.has(n));
    }
    return { blocks: success.blocks, handlers };
}
