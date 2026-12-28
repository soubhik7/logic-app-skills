/**
 * The second view of the pipeline ("ADF Studio" in the view switch), drawn after the ADF Studio authoring canvas: activities are grey cards with
 * the activity type in a darker header strip, laid out left to right in the order they run. A
 * dependency leaves the right edge of the activity it follows through a coloured handle — green on
 * success, red on failure, blue on completion, grey on skip — and ends in an arrow on the next card.
 * ForEach, Until, If Condition and Switch hold their own activities: a row on the card opens them
 * (a breadcrumb leads back), as the ADF Studio does. Pan & zoom come from Viewport.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Sparkles, Plus, Trash2, Check, X, Braces, Search, Copy, ClipboardPaste, Pencil, ChevronRight, ListPlus, Code2 } from 'lucide-react';
import type { SessionView, JsonObj, Recommendation, IssueView } from '@shared/types';
import { act, call, toast } from '../api';
import { NotesLayer } from './NodeNotes';
import { adfGlyph, adfLabel, cx } from '../util';
import { useT, type T, type Key } from '../i18n';
import { Viewport, type ViewportFocus, type ViewportReveal } from './Viewport';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const CONTAINER_TYPES = new Set(['foreach', 'until', 'ifcondition', 'switch']);

/** Dependency conditions, in the order the ADF Studio stacks their handles on a card's right edge. */
const CONDITIONS = ['SUCCEEDED', 'FAILED', 'COMPLETED', 'SKIPPED'] as const;
type Condition = (typeof CONDITIONS)[number];

const CARD_W = 214;
const CARD_H = 66;
const ROW_H = 22;
const GAP_X = 92;
const GAP_Y = 34;
const MARGIN = 48;

interface Ctx {
    t: T;
    s: SessionView;
    scope: string;
    selected?: string;
    onSelect: (name?: string) => void;
    issuesFor: (name: string) => IssueView[];
    ghost?: Recommendation;
    count: (cid: string) => number;
    open: (cid: string) => void;
    /** Steps picked together with Ctrl/⌘ or Shift + click (copy or delete them as one). */
    multi: Set<string>;
    /** A modifier click picks / unpicks `name`; returns true when it did (the click is then not a plain selection). */
    pick: (name: string, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => boolean;
    menu?: string;
    setMenu: (name?: string) => void;
    /** View only (an earlier session): no delete, insert, add or notes. */
    readOnly?: boolean;
}

/** Every action by name, and the activity that holds it. */
function collectActions(def: JsonObj): { actions: Map<string, Obj>; parent: Map<string, string> } {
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
    walk(def.actions);
    return { actions, parent };
}

const runAfterOf = (a: Obj | undefined): Record<string, unknown> => (a && isObj(a.runAfter) ? a.runAfter : {});

/** The conditions of one dependency, as the four ADF knows (plain success when none is readable). */
function conditionsOf(v: unknown): Condition[] {
    const list = Array.isArray(v) ? v.map(x => String(x).toUpperCase()) : [];
    const out = CONDITIONS.filter(c => list.includes(c));
    return out.length ? out : ['SUCCEEDED'];
}

function todoCount(a: unknown): number {
    return (JSON.stringify(a).match(/<TODO:/g) ?? []).length;
}

/** The scope rows a container card shows ("Activities (3)", "True activities (1)" …), each opening its own canvas. */
function scopeRows(t: T, name: string, a: Obj, count: (cid: string) => number): Array<{ cid: string; label: string }> {
    const lt = String(a.type ?? '').toLowerCase();
    if (lt === 'ifcondition') {
        return [
            { cid: name, label: t('adf.scopeTrue', { n: count(name) }) },
            { cid: `${name}#else`, label: t('adf.scopeFalse', { n: count(`${name}#else`) }) },
        ];
    }
    if (lt === 'switch') {
        const cases = isObj(a.cases) ? Object.keys(a.cases) : [];
        return [
            ...cases.map(c => ({ cid: `${name}#case:${c}`, label: t('adf.scopeCase', { name: c, n: count(`${name}#case:${c}`) }) })),
            { cid: `${name}#default`, label: t('adf.scopeDefault', { n: count(`${name}#default`) }) },
        ];
    }
    if (CONTAINER_TYPES.has(lt)) { return [{ cid: name, label: t('adf.scopeActivities', { n: count(name) }) }]; }
    return [];
}

const heightOf = (t: T, name: string, a: Obj | undefined, count: (cid: string) => number): number => (a ? CARD_H + scopeRows(t, name, a, count).length * ROW_H : CARD_H);

interface Placed { name: string; x: number; y: number; h: number }
interface Link { from: string; to: string; cond: Condition }

/**
 * Left-to-right layout of one scope: a card sits one column right of the last activity it follows,
 * and level with the activity it follows (stacked below its siblings, never over them).
 */
function layout(order: string[], get: (n: string) => Obj | undefined, hOf: (n: string) => number): { placed: Map<string, Placed>; links: Link[]; w: number; h: number } {
    const inSet = new Set(order);
    const preds = new Map(order.map(n => [n, Object.keys(runAfterOf(get(n))).filter(p => inSet.has(p) && p !== n)]));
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
    const cols = Math.max(0, ...order.map(n => col.get(n)!)) + 1;
    const placed = new Map<string, Placed>();
    let rootY = 0;
    for (let c = 0; c < cols; c++) {
        const members = order.filter(n => col.get(n) === c);
        const wanted = members.map(n => {
            const ps = preds.get(n)!.filter(p => placed.has(p));
            if (!ps.length) { const y = rootY; rootY += hOf(n) + GAP_Y; return { n, y }; }
            const mid = ps.reduce((sum, p) => sum + placed.get(p)!.y + placed.get(p)!.h / 2, 0) / ps.length;
            return { n, y: mid - hOf(n) / 2 };
        });
        wanted.sort((a, b) => a.y - b.y);
        let bottom = -Infinity;
        for (const { n, y } of wanted) {
            const h = hOf(n);
            const top = Math.max(y, bottom + GAP_Y);
            placed.set(n, { name: n, x: c * (CARD_W + GAP_X), y: top, h });
            bottom = top + h;
        }
    }
    // Shift everything down so the topmost card sits at the margin; nothing is above it.
    const minY = Math.min(0, ...[...placed.values()].map(p => p.y));
    for (const p of placed.values()) { p.y = p.y - minY + MARGIN; p.x += MARGIN; }
    const links: Link[] = [];
    for (const n of order) {
        for (const p of preds.get(n)!) { for (const cond of conditionsOf(runAfterOf(get(n))[p])) { links.push({ from: p, to: n, cond }); } }
    }
    const w = Math.max(...[...placed.values()].map(p => p.x + CARD_W), 0) + MARGIN;
    const h = Math.max(...[...placed.values()].map(p => p.y + p.h), 0) + MARGIN + 28;
    return { placed, links, w, h };
}

/** Topological order with the ghost inserted by its preview wiring (ties keep the given order). */
function withGhost(order: string[], ghost: string, get: (n: string) => Obj | undefined): string[] {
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

/** Enter / Space select a card, Delete removes it (Undo brings it back). */
function cardKeys(ctx: Ctx, name: string, selected: boolean) {
    return (e: KeyboardEvent<HTMLElement>) => {
        if (e.target !== e.currentTarget) { return; }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.onSelect(selected ? undefined : name); }
        if (e.key === 'Delete' && !ctx.readOnly) {
            e.preventDefault();
            // A multi-selection that includes this card goes together (one Undo brings it back).
            if (ctx.multi.has(name) && ctx.multi.size > 1) { void act('removeSteps', { names: [...ctx.multi] }); } else { void act('removeStep', { name }); }
            ctx.onSelect(undefined);
        }
    };
}

/** The "+" under a card: puts the next recommended step after it or beside it, or pastes a copied one. */
function AddMenu({ ctx, name }: { ctx: Ctx; name: string }) {
    const t = ctx.t;
    const ref = useRef<HTMLDivElement>(null);
    const open = ctx.menu === name;
    const picked = ctx.s.insertAt;
    const active = !!picked && picked.container === ctx.scope && picked.anchor === name && (picked.mode === 'after' || picked.mode === 'parallel');
    useEffect(() => {
        if (!open) { return; }
        const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { ctx.setMenu(undefined); } };
        const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { ctx.setMenu(undefined); } };
        document.addEventListener('pointerdown', away, true);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    const pick = (mode: 'after' | 'parallel') => { ctx.setMenu(undefined); void act('setInsertAt', { container: ctx.scope, mode, anchor: name }); };
    const paste = async () => {
        ctx.setMenu(undefined);
        try {
            const { text } = await call<{ text: string }>('readClipboard');
            if (!text.trim()) { toast(t('canvas.pasteEmpty'), 'error'); return; }
            if (!(await act('setInsertAt', { container: ctx.scope, mode: 'after', anchor: name }))) { return; }
            const r = await call<{ names: string[] }>('addNodes', { container: ctx.scope, text });
            toast(t('edit.added', { names: r.names.join(', ') }));
        } catch (e) { toast((e as Error).message, 'error'); }
    };
    const label = t('adf.addMenu', { name });
    return (
        <div className="adf-add" ref={ref} data-no-pan>
            <button className={cx('adf-tool', active && 'on')} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label}
                onClick={e => { e.stopPropagation(); ctx.setMenu(open ? undefined : name); }}><Plus size={14} /></button>
            {open && (
                <div className="plus-menu" role="menu">
                    <button role="menuitem" onClick={e => { e.stopPropagation(); pick('after'); }}><Plus size={13} />{t('canvas.insert.action')}</button>
                    <button role="menuitem" onClick={e => { e.stopPropagation(); pick('parallel'); }}><ListPlus size={13} />{t('adf.addParallel')}</button>
                    <button role="menuitem" onClick={e => { e.stopPropagation(); void paste(); }}><ClipboardPaste size={13} />{t('canvas.insert.paste')}</button>
                </div>
            )}
        </div>
    );
}

function ActivityCard({ name, a, at, ctx }: { name: string; a: Obj; at: Placed; ctx: Ctx }) {
    const t = ctx.t;
    const type = String(a.type ?? '');
    const errors = ctx.issuesFor(name).filter(i => i.severity === 'error').length;
    const todos = todoCount(a);
    const step = ctx.s.steps.find(x => x.name === name);
    const updating = ctx.ghost?.mode === 'update' && ctx.ghost.targetAction === name;
    const selected = ctx.selected === name;
    const rows = scopeRows(t, name, a, ctx.count);
    const picked = ctx.s.insertAt;
    const next = !!picked && picked.container === ctx.scope && picked.anchor === name && (picked.mode === 'after' || picked.mode === 'parallel');
    return (
        <div data-node={name} role="group" tabIndex={0} aria-label={`${name} (${type})`}
            className={cx('node', 'adf-node', selected && 'selected', ctx.multi.has(name) && 'multi', ctx.s.lastAdded === name && 'new', errors > 0 && 'has-error', updating && 'updating')}
            style={{ left: at.x, top: at.y, width: CARD_W, height: at.h }}
            onClick={e => { e.stopPropagation(); if (ctx.pick(name, e)) { return; } ctx.onSelect(selected ? undefined : name); }}
            onKeyDown={cardKeys(ctx, name, selected)}
            title={step?.rationale || undefined}>
            <div className="adf-head">
                <span className="adf-type">{adfLabel(type)}</span>
                {step?.catalogId && <span className="adf-cat mono" dir="ltr">{step.catalogId}</span>}
            </div>
            <div className="adf-body">
                <span className="adf-glyph">{adfGlyph(type)}</span>
                <span className="adf-name" dir="ltr">{name}</span>
            </div>
            {rows.map(r => (
                <button key={r.cid} className="adf-scope" data-no-pan title={t('adf.openScope', { name })} aria-label={`${r.label} — ${t('adf.openScope', { name })}`}
                    onClick={e => { e.stopPropagation(); ctx.open(r.cid); }}>
                    <span>{r.label}</span><Pencil size={12} />
                </button>
            ))}
            {(todos > 0 || errors > 0 || updating) && (
                <div className="adf-flags">
                    {todos > 0 && <span className="todo-tag">{t('canvas.todo', { n: todos })}</span>}
                    {errors > 0 && <span className="ra-tag">{t('canvas.errors', { n: errors })}</span>}
                    {updating && <span className="pill accent">{t('canvas.willUpdate')}</span>}
                </div>
            )}
            {next && <div className="adf-next" role="note">{t('canvas.nextHere')}</div>}
            {!ctx.readOnly && (
                <div className="adf-tools" data-no-pan onClick={e => e.stopPropagation()}>
                    <button className="adf-tool danger" title={t('canvas.remove', { name })} aria-label={t('canvas.remove', { name })}
                        onClick={e => { e.stopPropagation(); void act('removeStep', { name }); ctx.onSelect(undefined); }}><Trash2 size={14} /></button>
                    <button className="adf-tool" title={t('adf.openCode', { name })} aria-label={t('adf.openCode', { name })}
                        onClick={e => { e.stopPropagation(); ctx.onSelect(name); }}><Code2 size={14} /></button>
                    <AddMenu ctx={ctx} name={name} />
                </div>
            )}
        </div>
    );
}

function GhostCard({ rec, at, t }: { rec: Recommendation; at: Placed; t: T }) {
    const type = String(rec.definition.type ?? '');
    return (
        <div className="node adf-node ghost" title={t('canvas.ghostTitle')} style={{ left: at.x, top: at.y, width: CARD_W, height: at.h }}>
            <div className="adf-head"><span className="adf-type">{adfLabel(type)}</span><span className="adf-cat"><Sparkles size={10} /> {t('canvas.recommended')}</span></div>
            <div className="adf-body">
                <span className="adf-glyph">{adfGlyph(type)}</span>
                <span className="adf-name" dir="ltr">{rec.name}</span>
            </div>
            <div className="adf-ghost-actions" data-no-pan>
                <button className="btn ghost icon" title={t('canvas.accept')} aria-label={t('canvas.accept')} onClick={e => { e.stopPropagation(); void act('accept', { index: 0 }); }}><Check size={14} /></button>
                <button className="btn ghost icon" title={t('canvas.dismiss')} aria-label={t('canvas.dismiss')} onClick={e => { e.stopPropagation(); void act('dismiss'); }}><X size={14} /></button>
            </div>
        </div>
    );
}

/** The elbow connector of one dependency, from a handle on the right edge of `from` to the left edge of `to`. */
function linkPath(sx: number, sy: number, tx: number, ty: number): string {
    if (tx <= sx + 4 || Math.abs(ty - sy) < 1) { return `M${sx} ${sy} H${tx}`; }
    const mx = sx + Math.min(GAP_X / 2, (tx - sx) / 2);
    const r = Math.min(8, Math.abs(ty - sy) / 2, (tx - sx) / 4);
    const d = ty > sy ? 1 : -1;
    return `M${sx} ${sy} H${mx - r} Q${mx} ${sy} ${mx} ${sy + d * r} V${ty - d * r} Q${mx} ${ty} ${mx + r} ${ty} H${tx}`;
}

export function StudioCanvas({ s, selected, onSelect, onAddJson, onSearch, focus, readOnly }: { s: SessionView; selected?: string; onSelect: (n?: string) => void; onAddJson?: (containerId: string) => void; onSearch?: () => void; focus?: ViewportFocus; readOnly?: boolean }) {
    const t = useT();
    const def = s.workflowJson.definition;
    const { actions, parent } = useMemo(() => collectActions(def), [def]);
    const byContainer = useMemo(() => new Map(s.containers.map(c => [c.id, c.actions])), [s.containers]);
    const issuesByTarget = useMemo(() => {
        const m = new Map<string, IssueView[]>();
        for (const i of s.issues) { if (i.target) { m.set(i.target, [...(m.get(i.target) ?? []), i]); } }
        return m;
    }, [s.issues]);
    const ghost = s.pending && !s.pending.done ? s.pending.recommendations[0] : undefined;
    const wfKey = s.settings.workflowName || 'pipeline';

    // The activities on show: the pipeline, or the inside of a ForEach / Until / If Condition / Switch (breadcrumb to go back).
    const containerOf = (name: string | undefined): string | undefined => {
        if (!name) { return undefined; }
        for (const [id, list] of byContainer) { if (list.includes(name)) { return id; } }
        return undefined;
    };
    const pathTo = (cid: string | undefined): string[] => {
        const out: string[] = [];
        let cur = cid;
        for (let guard = 0; cur && guard < 40; guard++) {
            out.unshift(cur);
            if (cur === '$root') { break; }
            cur = containerOf(cur.split('#')[0]);
        }
        return out[0] === '$root' ? out : ['$root'];
    };
    const [pathRaw, setPath] = useState<string[]>(['$root']);
    useEffect(() => { setPath(['$root']); }, [wfKey]);
    const path = pathRaw.filter((c, i) => (i === 0 ? c === '$root' : byContainer.has(c)));
    if (!path.length) { path.push('$root'); }
    const scope = path[path.length - 1];
    // A step to show (judge finding, step just added, the next recommendation) opens the scope it sits in.
    useEffect(() => { if (focus) { setPath(pathTo(containerOf(focus.name))); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (s.lastAdded) { setPath(pathTo(containerOf(s.lastAdded))); } }, [s.lastAdded]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!ghost) { return; }
        setPath(pathTo(ghost.mode === 'update' ? containerOf(ghost.targetAction) : ghost.kind === 'action' ? ghost.container : undefined));
    }, [s.pending?.requestId]); // eslint-disable-line react-hooks/exhaustive-deps

    // Multi-selection (Ctrl/⌘ or Shift + click): copy or delete several steps at once. Names that left the pipeline drop out.
    const triggersNow = isObj(def.triggers) ? def.triggers : {};
    const [multiRaw, setMultiRaw] = useState<Set<string>>(new Set());
    const multi = useMemo(() => new Set([...multiRaw].filter(n => actions.has(n) || n in triggersNow)), [multiRaw, actions, triggersNow]);
    const [noteEdit, setNoteEdit] = useState<string>();
    const [menu, setMenu] = useState<string>();
    useEffect(() => { setMultiRaw(new Set()); }, [wfKey]);
    const pick: Ctx['pick'] = (name, e) => {
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) { if (multi.size) { setMultiRaw(new Set()); } return false; }
        const next = new Set(multi);
        // The first modifier click keeps the step that was already open as part of the selection.
        if (!next.size && selected && selected !== name && (actions.has(selected) || selected in triggersNow)) { next.add(selected); }
        if (!next.delete(name)) { next.add(name); }
        setMultiRaw(next);
        onSelect(undefined);
        return true;
    };
    const copyMulti = () => {
        // The trigger cannot go into a container, and wiring (runAfter) is made again where the steps are pasted.
        const out: Record<string, unknown> = {};
        for (const n of multi) {
            const a = actions.get(n);
            if (!a) { continue; }
            // A step inside a selected scope is copied with that scope, not twice.
            let inside = false;
            for (let p = parent.get(n); p; p = parent.get(p)) { if (multi.has(p)) { inside = true; break; } }
            if (inside) { continue; }
            const { runAfter: _ra, ...rest } = a;
            out[n] = rest;
        }
        const names = Object.keys(out);
        if (!names.length) { toast(t('multi.noneCopyable'), 'error'); return; }
        void call('copy', { text: JSON.stringify(out, null, 2) }).then(() => toast(t('multi.copied', { n: names.length })));
    };
    const deleteMulti = () => { if (readOnly) { return; } void act('removeSteps', { names: [...multi] }); setMultiRaw(new Set()); onSelect(undefined); };
    useEffect(() => {
        if (!multi.size) { return; }
        const onKey = (e: globalThis.KeyboardEvent) => {
            if (e.defaultPrevented || e.altKey) { return; }
            const el = e.target as HTMLElement | null;
            if (el?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('.dialog, .drawer')) { return; }
            if (e.key === 'Escape') { e.preventDefault(); setMultiRaw(new Set()); }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); copyMulti(); }
            else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteMulti(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [multi]);

    const count = (cid: string) => byContainer.get(cid)?.length ?? 0;
    const ctx: Ctx = {
        t, s, scope, selected, onSelect, ghost, multi, pick, readOnly, menu, setMenu,
        count, open: cid => { setMenu(undefined); setPath(pathTo(cid)); },
        issuesFor: n => issuesByTarget.get(n) ?? [],
    };

    // This scope's activities (and the recommended one, wired as its preview says).
    const base = byContainer.get(scope) ?? [];
    const g = ghost && ghost.kind === 'action' && ghost.mode === 'add' && ghost.container === scope ? ghost : undefined;
    const wiring = g?.previewWiring;
    const get = (n: string): Obj | undefined => {
        if (g && n === g.name) { return { ...g.definition, runAfter: wiring?.[n] ?? (g.runAfter ?? {}) }; }
        const a = actions.get(n);
        return a && wiring?.[n] ? { ...a, runAfter: wiring[n] } : a;
    };
    const order = g ? (wiring ? withGhost(base, g.name, get) : [...base, g.name]) : base;
    const lay = layout(order, get, n => heightOf(t, n, get(n), count));

    const linkEls: ReactNode[] = [];
    const handleEls: ReactNode[] = [];
    const outgoing = new Map<string, Condition[]>();
    for (const l of lay.links) { outgoing.set(l.from, CONDITIONS.filter(c => c === l.cond || (outgoing.get(l.from) ?? []).includes(c))); }
    const hot = (n: string) => !!selected && n === selected;
    lay.links.forEach((l, i) => {
        const a = lay.placed.get(l.from);
        const b = lay.placed.get(l.to);
        const conds = outgoing.get(l.from) ?? [l.cond];
        if (!a || !b) { return; }
        const sy = a.y + (a.h * (conds.indexOf(l.cond) + 1)) / (conds.length + 1);
        const sx = a.x + CARD_W;
        const said = t(`adf.handle.${l.cond}` as Key);
        linkEls.push(
            <path key={`l${i}`} className={cx('adf-link', `c-${l.cond}`, (hot(l.from) || hot(l.to)) && 'hl', ghost && (l.from === g?.name || l.to === g?.name) && 'ghosted')}
                d={linkPath(sx, sy, b.x - 1, b.y + b.h / 2)} markerEnd={`url(#adf-arrow-${l.cond})`}><title>{`${l.from} → ${l.to} · ${said}`}</title></path>,
        );
    });
    for (const [from, conds] of outgoing) {
        const a = lay.placed.get(from);
        if (!a) { continue; }
        conds.forEach((c, i) => {
            const cy = a.y + (a.h * (i + 1)) / (conds.length + 1);
            handleEls.push(<span key={`${from}|${c}`} className={cx('adf-handle', `c-${c}`)} style={{ left: a.x + CARD_W - 5, top: cy - 5 }} title={t(`adf.handle.${c}` as Key)} />);
        });
    }

    const reveal: ViewportReveal | undefined = ghost
        ? { key: `g:${s.pending?.requestId}:${ghost.name}`, selector: ghost.mode === 'update' && ghost.targetAction ? `[data-node="${CSS.escape(ghost.targetAction)}"]` : '.node.ghost' }
        : s.lastAdded ? { key: `a:${s.lastAdded}`, selector: `[data-node="${CSS.escape(s.lastAdded)}"]` } : undefined;
    const names = path.map((cid, i) => {
        if (i === 0) { return t('adf.crumbRoot', { name: wfKey }); }
        const [owner, branch] = cid.split('#');
        if (!branch) { return owner; }
        return `${owner} · ${branch === 'else' ? t('canvas.false') : branch === 'default' ? t('canvas.default') : branch.replace(/^case:/, '')}`;
    });
    const cursorHere = s.cursor === scope && !s.insertAt;
    const empty = order.length === 0;

    return (
        <Viewport t={t} start resetKey={`${wfKey}|${scope}`} focus={focus} reveal={reveal} onBackground={() => { setMenu(undefined); onSelect(undefined); if (multi.size) { setMultiRaw(new Set()); } }}
            onAddNote={readOnly ? undefined : at => { void call<{ id: string }>('setNote', { x: at.x, y: at.y }).then(r => setNoteEdit(r.id)).catch(e => toast((e as Error).message, 'error')); }}
            overlay={<>
                <nav className="adf-crumbs" aria-label={t('adf.crumbRoot', { name: wfKey })} data-no-pan>
                    {names.map((n, i) => (
                        <span key={i} className="adf-crumb-wrap">
                            {i > 0 && <ChevronRight size={12} aria-hidden="true" />}
                            {i === names.length - 1
                                ? <span className="adf-crumb here" aria-current="page">{n}</span>
                                : <button className="adf-crumb" onClick={() => setPath(path.slice(0, i + 1))}>{n}</button>}
                        </span>
                    ))}
                    {!readOnly && (cursorHere
                        ? <span className="adf-crumb-add on" role="note"><Sparkles size={12} />{t('canvas.nextHere')}</span>
                        : <button className="adf-crumb-add" onClick={() => void act('setCursor', { container: scope })} title={t('canvas.addHereTitle')}><Plus size={12} />{t('canvas.addHere')}</button>)}
                    {!readOnly && onAddJson && <button className="adf-crumb-add" onClick={() => onAddJson(scope)} title={t('canvas.addJson')} aria-label={t('canvas.addJson')}><Braces size={12} /></button>}
                </nav>
                {ghost?.kind === 'trigger' && (
                    <div className="adf-trigger-ghost" data-no-pan title={t('canvas.ghostTitle')}>
                        <Sparkles size={13} /><span>{t('canvas.trigger')}: <b dir="ltr">{ghost.name}</b></span>
                        <button className="btn ghost icon" title={t('canvas.accept')} aria-label={t('canvas.accept')} onClick={() => void act('accept', { index: 0 })}><Check size={14} /></button>
                        <button className="btn ghost icon" title={t('canvas.dismiss')} aria-label={t('canvas.dismiss')} onClick={() => void act('dismiss')}><X size={14} /></button>
                    </div>
                )}
                {multi.size > 0 && (
                    <div className="multi-bar" role="toolbar" aria-label={t('multi.label')} data-no-pan>
                        <span className="multi-count">{t('multi.selected', { n: multi.size })}</span>
                        <button className="btn sm ghost" onClick={copyMulti} title={`${t('multi.copy')} (Ctrl+C)`}><Copy size={13} />{t('multi.copy')}</button>
                        {!readOnly && <button className="btn sm ghost danger" onClick={deleteMulti} title={`${t('multi.delete')} (Delete)`}><Trash2 size={13} />{t('multi.delete')}</button>}
                        <button className="btn sm ghost icon" onClick={() => setMultiRaw(new Set())} aria-label={t('multi.clear')} title={`${t('multi.clear')} (Esc)`}><X size={13} /></button>
                    </div>
                )}
            </>}
            controls={onSearch ? <button className="d-ctl" onClick={onSearch} aria-label={t('canvas.search')} title={t('canvas.search')}><Search size={14} /></button> : undefined}>
            <div className="adf-stage" style={{ width: Math.max(lay.w, 520), height: Math.max(lay.h, 220) }}>
                <svg className="adf-links" width={Math.max(lay.w, 520)} height={Math.max(lay.h, 220)} aria-hidden="true">
                    <defs>
                        {CONDITIONS.map(c => (
                            <marker key={c} id={`adf-arrow-${c}`} className={`c-${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
                                <path d="M1 1 L9 5 L1 9 Z" />
                            </marker>
                        ))}
                    </defs>
                    {linkEls}
                </svg>
                {order.map(n => {
                    const at = lay.placed.get(n);
                    if (!at) { return null; }
                    if (g && n === g.name) { return <GhostCard key={n} rec={g} at={at} t={t} />; }
                    const a = actions.get(n);
                    return a ? <ActivityCard key={n} name={n} a={a} at={at} ctx={ctx} /> : null;
                })}
                {handleEls}
                {empty && (
                    <div className="adf-empty" data-no-pan>
                        <div className="adf-empty-title">{scope === '$root' ? t('adf.emptyPipeline') : t('adf.emptyScope')}</div>
                        <div className="adf-empty-hint">{t('adf.emptyHint')}</div>
                    </div>
                )}
            </div>
            {!readOnly && <NotesLayer s={s} editId={noteEdit} />}
        </Viewport>
    );
}
