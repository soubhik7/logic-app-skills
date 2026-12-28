/**
 * Geometry of the ADF Studio canvas: how big an activity card is, where it sits (left to right in the
 * order activities run), where its four dependency handles are and how a link runs between two cards.
 * Plain functions, no DOM — see test/studioLayout.test.ts.
 */
export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The handles on a card's right edge, from top to bottom. */
export const CONDITIONS = ['SKIPPED', 'SUCCEEDED', 'FAILED', 'COMPLETED'] as const;
export type Condition = (typeof CONDITIONS)[number];

export const CARD_W = 200;
export const CONT_W = 236;
export const CARD_H = 72;
/** One "Activities" / "True" / "False" panel, and one Switch case row, inside a container card. */
export const PANEL_H = 64;
export const ROW_H = 28;
export const CONT_PAD = 8;
export const HANDLE = 16;
const SLOT = HANDLE + 1;
export const GAP_X = 84;
export const GAP_Y = 40;
export const MARGIN = 48;

export interface Size { w: number; h: number }
export interface Placed extends Size { name: string; x: number; y: number }
export interface Link { from: string; to: string; cond: Condition }
export interface Point { x: number; y: number }

/** A container's own places for activities, in the order its card shows them. */
export interface Panel { cid: string; kind: 'activities' | 'true' | 'false' | 'default' | 'case'; label?: string }

export function panelsOf(name: string, a: Obj | undefined): Panel[] {
    switch (String(a?.type ?? '').toLowerCase()) {
        case 'foreach': case 'until': return [{ cid: name, kind: 'activities' }];
        case 'ifcondition': return [{ cid: name, kind: 'true' }, { cid: `${name}#else`, kind: 'false' }];
        case 'switch': return [
            { cid: `${name}#default`, kind: 'default' },
            ...Object.keys(isObj(a!.cases) ? a!.cases : {}).map(c => ({ cid: `${name}#case:${c}`, kind: 'case' as const, label: c })),
        ];
        default: return [];
    }
}

export function sizeOf(name: string, a: Obj | undefined, collapsed = false): Size {
    const panels = panelsOf(name, a);
    if (!panels.length) { return { w: CARD_W, h: CARD_H }; }
    if (collapsed) { return { w: CONT_W, h: CARD_H }; }
    const row = String(a!.type).toLowerCase() === 'switch' ? ROW_H : PANEL_H;
    return { w: CONT_W, h: CARD_H + panels.length * row + CONT_PAD };
}

/** Every activity by name, and the activity that holds it. */
export function collectActions(def: unknown): { actions: Map<string, Obj>; parent: Map<string, string> } {
    const actions = new Map<string, Obj>();
    const parent = new Map<string, string>();
    const walk = (acts: unknown, owner?: string) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            actions.set(n, a);
            if (owner) { parent.set(n, owner); }
            walk(a.actions, n);
            if (isObj(a.else)) { walk(a.else.actions, n); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions, n); } } }
            if (isObj(a.default)) { walk(a.default.actions, n); }
        }
    };
    if (isObj(def)) { walk(def.actions); }
    return { actions, parent };
}

export const runAfterOf = (a: Obj | undefined): Obj => (a && isObj(a.runAfter) ? a.runAfter : {});

/** The conditions of one dependency, as the four ADF knows (plain success when none is readable). */
export function conditionsOf(v: unknown): Condition[] {
    const list = Array.isArray(v) ? v.map(x => String(x).toUpperCase()) : [];
    const out = CONDITIONS.filter(c => list.includes(c));
    return out.length ? out : ['SUCCEEDED'];
}

export function linksOf(order: string[], get: (n: string) => Obj | undefined): Link[] {
    const here = new Set(order);
    return order.flatMap(to => Object.entries(runAfterOf(get(to)))
        .filter(([from]) => here.has(from) && from !== to)
        .flatMap(([from, conds]) => conditionsOf(conds).map(cond => ({ from, to, cond }))));
}

/** `from` already waits (directly or not) for `to`: a link from → to would close a circle. */
export function wouldCycle(from: string, to: string, get: (n: string) => Obj | undefined): boolean {
    const seen = new Set<string>();
    const visit = (n: string): boolean => {
        if (n === to) { return true; }
        if (seen.has(n)) { return false; }
        seen.add(n);
        return Object.keys(runAfterOf(get(n))).some(visit);
    };
    return visit(from);
}

/** Topological order with the recommended activity put in by its preview wiring (ties keep the given order). */
export function withGhost(order: string[], ghost: string, get: (n: string) => Obj | undefined): string[] {
    const all = [...order, ghost];
    const indeg = new Map(all.map(n => [n, Object.keys(runAfterOf(get(n))).filter(p => all.includes(p)).length]));
    const out: string[] = [];
    const ready = all.filter(n => indeg.get(n) === 0);
    while (ready.length) {
        const n = ready.shift()!;
        out.push(n);
        for (const m of all) {
            if (Object.keys(runAfterOf(get(m))).includes(n)) {
                indeg.set(m, indeg.get(m)! - 1);
                if (indeg.get(m) === 0) { ready.push(m); ready.sort((x, y) => all.indexOf(x) - all.indexOf(y)); }
            }
        }
    }
    return out.length === all.length ? out : all;
}

/**
 * Left-to-right layout of one scope: a card sits one column right of the last activity it follows and
 * level with it (stacked below its siblings, never over them). `moved` holds cards the user dragged.
 */
export function layout(order: string[], get: (n: string) => Obj | undefined, size: (n: string) => Size, moved: ReadonlyMap<string, Point> = new Map()): { placed: Map<string, Placed>; w: number; h: number } {
    const here = new Set(order);
    const preds = new Map(order.map(n => [n, Object.keys(runAfterOf(get(n))).filter(p => here.has(p) && p !== n)]));
    const col = new Map<string, number>();
    const visit = (n: string, stack: Set<string>): number => {
        const known = col.get(n);
        if (known !== undefined) { return known; }
        if (stack.has(n)) { return 0; }
        stack.add(n);
        const c = Math.max(-1, ...preds.get(n)!.map(p => visit(p, stack))) + 1;
        stack.delete(n);
        col.set(n, c);
        return c;
    };
    for (const n of order) { visit(n, new Set()); }
    const cols = Math.max(-1, ...col.values()) + 1;
    const placed = new Map<string, Placed>();
    let x = MARGIN;
    let rootY = 0;
    for (let c = 0; c < cols; c++) {
        const members = order.filter(n => col.get(n) === c);
        const wanted = members.map(n => {
            const h = size(n).h;
            const ps = preds.get(n)!.filter(p => placed.has(p));
            if (!ps.length) { const y = rootY; rootY += h + GAP_Y; return { n, y }; }
            const mid = ps.reduce((sum, p) => sum + placed.get(p)!.y + placed.get(p)!.h / 2, 0) / ps.length;
            return { n, y: mid - h / 2 };
        });
        wanted.sort((a, b) => a.y - b.y);
        let bottom = -Infinity;
        for (const { n, y } of wanted) {
            const s = size(n);
            const top = Math.max(y, bottom + GAP_Y);
            placed.set(n, { name: n, x, y: top, ...s });
            bottom = top + s.h;
        }
        x += Math.max(CARD_W, ...members.map(n => size(n).w)) + GAP_X;
    }
    // The topmost card sits at the margin; nothing is above it.
    const minY = Math.min(0, ...[...placed.values()].map(p => p.y));
    for (const p of placed.values()) { p.y = p.y - minY + MARGIN; }
    for (const [n, at] of moved) { const p = placed.get(n); if (p) { p.x = Math.max(0, at.x); p.y = Math.max(0, at.y); } }
    const all = [...placed.values()];
    return { placed, w: Math.max(0, ...all.map(p => p.x + p.w)) + MARGIN + HANDLE, h: Math.max(0, ...all.map(p => p.y + p.h)) + MARGIN + 32 };
}

/** The middle of a handle, measured from the top of a card of height `h`. */
export const slotY = (h: number, cond: Condition): number => h / 2 + (CONDITIONS.indexOf(cond) - 1.5) * SLOT;
/** Where links end on a card: level with the success handle, so a plain sequence is a straight line. */
export const entryY = (h: number): number => slotY(h, 'SUCCEEDED');

/** A line through the points with rounded corners. */
function rounded(pts: Point[], radius = 8): string {
    let d = `M${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
        const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
        const inLen = Math.hypot(b.x - a.x, b.y - a.y);
        const outLen = Math.hypot(c.x - b.x, c.y - b.y);
        const r = Math.min(radius, inLen / 2, outLen / 2);
        if (r < 0.5) { d += ` L${b.x} ${b.y}`; continue; }
        d += ` L${b.x - ((b.x - a.x) / inLen) * r} ${b.y - ((b.y - a.y) / inLen) * r} Q${b.x} ${b.y} ${b.x + ((c.x - b.x) / outLen) * r} ${b.y + ((c.y - b.y) / outLen) * r}`;
    }
    const end = pts[pts.length - 1];
    return `${d} L${end.x} ${end.y}`;
}

/** The elbow connector between two points, and the spot on it where its "+" sits. */
export function linkPath(from: Point, to: Point): { d: string; mid: Point } {
    if (to.x > from.x + 20) {
        if (Math.abs(to.y - from.y) < 1) { return { d: `M${from.x} ${from.y} L${to.x} ${to.y}`, mid: { x: (from.x + to.x) / 2, y: from.y } }; }
        const x = from.x + Math.min((GAP_X - HANDLE) / 2, (to.x - from.x) / 2);
        return { d: rounded([from, { x, y: from.y }, { x, y: to.y }, to]), mid: { x, y: (from.y + to.y) / 2 } };
    }
    // The next card was dragged to the left of this one: around and back.
    const y = Math.abs(to.y - from.y) < 60 ? Math.max(from.y, to.y) + 70 : (from.y + to.y) / 2;
    return { d: rounded([from, { x: from.x + 18, y: from.y }, { x: from.x + 18, y }, { x: to.x - 20, y }, { x: to.x - 20, y: to.y }, to]), mid: { x: (from.x + to.x) / 2, y } };
}
