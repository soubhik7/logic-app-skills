/**
 * The pipeline designer, the same as the Logic App Builder's: cards with the activity's brand colour,
 * ForEach / Until / If Condition / Switch as coloured header cards over a graph container (collapsible),
 * True/False and case cards, arrowed connectors (dashed, with dependency lights, when an activity runs
 * on something else than success), fork/join bars for parallel branches and a "+" where the next
 * activity goes — on a pan & zoom stage with controls and a minimap (Viewport).
 *
 * One thing differs, because Data Factory differs: there is no Try / Catch scope. An activity that runs
 * on a failure hangs off the activity it watches, so it is drawn as a lane of its own beside the path
 * that goes on after success (see `layout`). The left-to-right canvas of ADF Studio is StudioCanvas.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Sparkles, Plus, Trash2, Zap, Check, X, Split, Braces, ChevronDown, ChevronUp, ChevronsDownUp, ChevronsUpDown, ListPlus, Ban, Search, Copy, ClipboardPaste } from 'lucide-react';
import type { SessionView, JsonObj, Recommendation, IssueView } from '@shared/types';
import { act, call, toast } from '../api';
import { NotesLayer } from './NodeNotes';
import { typeIcon, typeBrand, adfLabel, cx, FluentIcon, connectionOf, isSecureInOut, isInactive } from '../util';
import type { FluentId } from '../icons/logicapps';
import { useT, type T, type Key } from '../i18n';
import { layout, openEnds, startsOf, type Block } from '../canvasLayout';
import { Viewport, type ViewportFocus, type ViewportReveal } from './Viewport';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const CONTAINER_TYPES = new Set(['foreach', 'until', 'ifcondition', 'switch']);
const TERMINAL = new Set(['fail']);
/** Dependency lights, one per ADF condition. */
const LIGHTS = ['SUCCEEDED', 'COMPLETED', 'SKIPPED', 'FAILED'] as const;
/** Collapsed containers per pipeline, kept while the webview lives (the build view remounts on every visit). */
const collapsedByWorkflow = new Map<string, Set<string>>();

const brandStyle = (brand: string) => ({ '--brand': brand }) as CSSProperties;

interface Ctx {
    t: T;
    s: SessionView;
    actions: Map<string, Obj>;
    order: (cid: string) => string[];
    selected?: string;
    onSelect: (name?: string) => void;
    issuesFor: (name: string) => IssueView[];
    ghost?: Recommendation;
    onAddJson?: (containerId: string) => void;
    collapsed: Set<string>;
    toggle: (name: string) => void;
    /** Steps picked together with Ctrl/⌘ or Shift + click (copy or delete them as one). */
    multi: Set<string>;
    /** A modifier click picks / unpicks `name`; returns true when it did (the click is then not a plain selection). */
    pick: (name: string, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => boolean;
    /** The step being dragged to another connector, and the drop zone under the pointer. */
    drag?: { name: string; inside: Set<string> };
    dragOver?: string;
    startDrag: (name: string, e: ReactPointerEvent) => void;
    /** View only (an earlier session): no delete, move, insert, add or notes. */
    readOnly?: boolean;
}

/** The names of an action and of every action inside it (a scope moves with its steps). */
function namesWithin(name: string, a: Obj): Set<string> {
    const out = new Set<string>([name]);
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [n, x] of Object.entries(acts)) {
            if (!isObj(x)) { continue; }
            out.add(n);
            walk(x.actions);
            if (isObj(x.else)) { walk(x.else.actions); }
            if (isObj(x.cases)) { for (const c of Object.values(x.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(x.default)) { walk(x.default.actions); }
        }
    };
    walk(a.actions);
    if (isObj(a.else)) { walk(a.else.actions); }
    if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
    if (isObj(a.default)) { walk(a.default.actions); }
    return out;
}

/** Every action by name, and the scope each one sits in. */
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

/** Types of every action inside a scope (all levels), in order. */
function typesInside(a: Obj): string[] {
    const out: string[] = [];
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const x of Object.values(acts)) {
            if (!isObj(x)) { continue; }
            out.push(String(x.type ?? ''));
            walk(x.actions);
            if (isObj(x.else)) { walk(x.else.actions); }
            if (isObj(x.cases)) { for (const c of Object.values(x.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(x.default)) { walk(x.default.actions); }
        }
    };
    walk(a.actions);
    if (isObj(a.else)) { walk(a.else.actions); }
    if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
    if (isObj(a.default)) { walk(a.default.actions); }
    return out;
}

const runAfterOf = (a: Obj | undefined): Record<string, unknown> => (a && isObj(a.runAfter) ? a.runAfter : {});
/** A new activity put here goes between the two (the host moves the followers on success only). */
const afterSuccess = (v: unknown) => Array.isArray(v) && v.some(x => String(x).toUpperCase() === 'SUCCEEDED');

/** runAfter entries that are not plain SUCCEEDED, e.g. "Copy_Orders: FAILED, SKIPPED". */
function nonSuccessRunAfter(a: Obj): string | undefined {
    const parts = nonSuccess(a).map(([k, st]) => `${k}: ${st.join(', ')}`);
    return parts.length ? parts.join(' · ') : undefined;
}
/** The short card tag for a non-success run-after ("On failure"); the full list is the tooltip and the connector's lights. */
function shortRunAfter(t: T, a: Obj | undefined): string {
    const st = nonSuccess(a).flatMap(([, x]) => x);
    return t(st.includes('FAILED') ? 'canvas.onFail' : st.every(x => x === 'COMPLETED') ? 'adf.handle.COMPLETED' : st.every(x => x === 'SKIPPED') ? 'adf.handle.SKIPPED' : 'canvas.onOther');
}
function nonSuccess(a: Obj | undefined): Array<[string, string[]]> {
    return Object.entries(runAfterOf(a))
        .map(([k, v]): [string, string[]] => [k, Array.isArray(v) ? v.map(x => String(x).toUpperCase()) : []])
        .filter(([, st]) => st.length > 0 && !(st.length === 1 && st[0] === 'SUCCEEDED'));
}

function todoCount(a: unknown): number {
    return (JSON.stringify(a).match(/<TODO:/g) ?? []).length;
}

/** The step name with line-break chances after "_" (names have no spaces), for the designer's wrapped titles. */
function breakable(name: string): ReactNode {
    const parts = name.split(/(?<=_)/);
    return parts.length < 2 ? name : parts.map((p, i) => <Fragment key={i}>{i > 0 && <wbr />}{p}</Fragment>);
}

/** Enter / Space select a card, Delete removes it (Undo brings it back) — as on the designer's cards. */
function cardKeys(ctx: Ctx, name: string) {
    return (e: KeyboardEvent<HTMLElement>) => {
        if (e.target !== e.currentTarget) { return; }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.onSelect(ctx.selected === name ? undefined : name); }
        if (e.key === 'Delete' && !ctx.readOnly) {
            e.preventDefault();
            // A multi-selection that includes this card goes together (one Undo brings it back).
            if (ctx.multi.has(name) && ctx.multi.size > 1) { void act('removeSteps', { names: [...ctx.multi] }); } else { void act('removeStep', { name }); }
            ctx.onSelect(undefined);
        }
    };
}

function RunAfterLights({ t, source, statuses }: { t: T; source: string; statuses: string[] }) {
    const said = statuses.map(st => ((LIGHTS as readonly string[]).includes(st) ? t(`canvas.status.${st}` as Key) : st.toLowerCase()));
    const label = t('canvas.runAfter', { name: source, statuses: said.join(', ') });
    return (
        <span className="ra-lights" role="img" aria-label={label} title={label} data-no-pan>
            {LIGHTS.map(st => <i key={st} className={cx('ra-dot', statuses.includes(st) && `on ${st.toLowerCase()}`)} />)}
        </span>
    );
}

const Cap = () => <svg className="edge-cap" width="10" height="7" viewBox="0 0 10 7" aria-hidden="true"><path d="M0.5 0.5 L5 6.5 L9.5 0.5 Z" /></svg>;

interface Badge { key: string; icon: FluentId; title: string; content: string; active: boolean }

/**
 * The card-footer badges, in the designer's order: Inactive (the activity is deactivated), Description,
 * dataset or linked service (or "required"), Secure input or output. Container header cards show the
 * first two only.
 */
function cardBadges(t: T, a: Obj, scope: boolean): Badge[] {
    const out: Badge[] = [];
    if (isInactive(a)) { out.push({ key: 'inactive', icon: 'beaker', title: t('badge.inactive'), content: t('badge.inactiveTip'), active: true }); }
    const desc = typeof a.description === 'string' ? a.description.trim() : '';
    if (desc) { out.push({ key: 'description', icon: 'comment', title: t('badge.description'), content: desc, active: true }); }
    if (scope) { return out; }
    const conn = connectionOf(String(a.type ?? ''), a);
    if (conn !== undefined) {
        const title = conn ? t('badge.connection') : t('badge.connectionRequired');
        out.push({ key: 'connection', icon: 'linkMultiple', title, content: conn || title, active: !!conn });
    }
    if (isSecureInOut(a)) { out.push({ key: 'secure', icon: 'lockClosed', title: t('badge.secure'), content: t('badge.secureTip'), active: true }); }
    return out;
}

/** The badges as the designer draws them: a glyph with "<card> <title>: <content>" as its tooltip. */
function BadgeIcons({ name, badges }: { name: string; badges: Badge[] }) {
    return (
        <span className="card-badges">
            {badges.map(b => {
                const label = b.active ? `${name} ${b.title}: ${b.content}` : b.title;
                return <span key={b.key} className={cx('card-badge', b.active ? 'active' : 'inactive')} data-badge={b.key} role="img" aria-label={label} title={label}><FluentIcon id={b.icon} size={12} /></span>;
            })}
        </span>
    );
}

/** Where the "+" of a connector puts the next step: first in the container, or right after `anchor`. */
interface InsertPoint { container: string; mode: 'first' | 'after'; anchor?: string }

/**
 * The "+" in the middle of a connector, as in the designer: opens "Add an action" (here) and
 * "Add a parallel branch" (beside the step the connector leads to). The choice aims the next
 * recommended step at this connector (`setInsertAt`); the "+" then stays lit.
 */
function InsertButton({ ctx, at, from, to }: { ctx: Ctx; at: InsertPoint; from?: string; to?: string }) {
    const t = ctx.t;
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const picked = ctx.s.insertAt;
    const active = !!picked && picked.container === at.container && (
        (picked.mode === 'parallel' && !!to && picked.anchor === to)
        || (picked.mode === at.mode && (at.mode === 'first' || picked.anchor === at.anchor)));
    useEffect(() => {
        if (!open) { return; }
        const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); } };
        const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); } };
        document.addEventListener('pointerdown', away, true);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
    }, [open]);
    const pick = (mode: 'first' | 'after' | 'parallel') => {
        setOpen(false);
        void act('setInsertAt', { container: at.container, mode, anchor: mode === 'parallel' ? to : at.anchor });
    };
    /** Pastes the copied action(s) (JSON on the clipboard) at this connector. */
    const paste = async (mode: 'first' | 'after' | 'parallel') => {
        setOpen(false);
        try {
            const { text } = await call<{ text: string }>('readClipboard');
            if (!text.trim()) { toast(t('canvas.pasteEmpty'), 'error'); return; }
            if (!(await act('setInsertAt', { container: at.container, mode, anchor: mode === 'parallel' ? to : at.anchor }))) { return; }
            const r = await call<{ names: string[] }>('addNodes', { container: at.container, text });
            toast(t('edit.added', { names: r.names.join(', ') }));
        } catch (e) { toast((e as Error).message, 'error'); }
    };
    const label = active ? t('canvas.nextHere')
        : from && to ? t('canvas.insert.between', { parent: from, child: to })
        : from ? t('canvas.insert.after', { parent: from })
        : t('canvas.insert.title');
    return (
        <div className={cx('edge-plus', open && 'open', active && 'active')} ref={ref} data-no-pan>
            <button className="plus" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label}
                onClick={e => { e.stopPropagation(); setOpen(o => !o); }}><Plus size={14} /></button>
            {active && !open && <span className="insert-note" role="note">{t('canvas.nextHere')}</span>}
            {open && (
                <div className="plus-menu" role="menu">
                    <button role="menuitem" onClick={e => { e.stopPropagation(); pick(at.mode); }}><Plus size={13} />{t('canvas.insert.action')}</button>
                    {to && <button role="menuitem" onClick={e => { e.stopPropagation(); pick('parallel'); }}><ListPlus size={13} />{t('canvas.insert.parallel')}</button>}
                    <button role="menuitem" onClick={e => { e.stopPropagation(); void paste(at.mode); }}><ClipboardPaste size={13} />{t('canvas.insert.paste')}</button>
                </div>
            )}
        </div>
    );
}

/**
 * A connector down to the next card: arrow-capped, dashed with dependency lights when it does not run on
 * success, a "+" to insert a step. `before`: the card an activity put here ends up in front of (null: none).
 */
function Edge({ ctx, from, to, ra, arrow = true, at, lit, before = to }: { ctx: Ctx; from?: string; to?: string; ra?: [string, string[]]; arrow?: boolean; at?: InsertPoint; lit?: boolean; before?: string | null }) {
    // Lit: the connector belongs to the selected step (it leaves or enters it), also through a fork or join bar.
    const hl = !!lit || (!!ctx.selected && (ctx.selected === from || ctx.selected === to));
    // While a step is dragged, a connector is a drop zone (a dashed box with a "+", as in the designer) —
    // or, where the step would stay where it is or end up inside itself, a "blocked" marker.
    const dropKey = at ? `${at.container}|${at.mode}|${at.anchor ?? ''}` : '';
    const canDrop = !!at && !!ctx.drag && ctx.drag.name !== at.anchor && ctx.drag.name !== before && !ctx.drag.inside.has(at.container.split('#')[0]);
    return (
        <div className={cx('edge', !arrow && 'plain', ra && 'dashed', hl && 'hl', at && 'has-plus')}>
            {arrow && <Cap />}
            {at && ctx.drag && (canDrop
                ? <div className={cx('edge-drop', ctx.dragOver === dropKey && 'over')} data-drop={dropKey} data-container={at.container} data-mode={at.mode} data-anchor={at.anchor ?? ''}><Plus size={14} strokeWidth={3} /></div>
                : <div className="edge-drop block" aria-hidden><Ban size={14} /></div>)}
            {at && !ctx.readOnly && <InsertButton ctx={ctx} at={at} from={from} to={before ?? undefined} />}
            {ra && <RunAfterLights t={ctx.t} source={ra[0]} statuses={ra[1]} />}
        </div>
    );
}

function NodeCard({ name, a, ctx, kind = 'action' }: { name: string; a: Obj; ctx: Ctx; kind?: 'action' | 'trigger' }) {
    const t = ctx.t;
    const type = String(a.type ?? '');
    const errors = ctx.issuesFor(name).filter(i => i.severity === 'error').length;
    const todos = todoCount(a);
    const ra = kind === 'action' ? nonSuccessRunAfter(a) : undefined;
    const step = ctx.s.steps.find(x => x.name === name);
    const updating = ctx.ghost?.mode === 'update' && ctx.ghost.targetAction === name;
    const selected = ctx.selected === name;
    const badges = cardBadges(t, a, false);
    return (
        <div data-node={name} role="group" tabIndex={0} aria-label={`${kind === 'trigger' ? `${t('canvas.trigger')}: ` : ''}${name} (${adfLabel(type)})`}
            className={cx('node', kind === 'trigger' && 'trigger', selected && 'selected', ctx.multi.has(name) && 'multi', ctx.s.lastAdded === name && 'new', errors > 0 && 'has-error', updating && 'updating', ctx.drag?.name === name && 'drag-src')}
            style={brandStyle(typeBrand(type, a))}
            {...(kind === 'action' ? { 'data-no-pan': true, onPointerDown: (e: ReactPointerEvent) => ctx.startDrag(name, e) } : {})}
            onClick={e => { e.stopPropagation(); if (ctx.pick(name, e)) { return; } ctx.onSelect(selected ? undefined : name); }}
            onKeyDown={cardKeys(ctx, name)}
            title={step?.rationale || undefined}>
            <div className="node-main">
                <div className="node-icon">{typeIcon(type, 14, a)}</div>
                <div className="node-title" dir="ltr">{breakable(name)}</div>
                {!ctx.readOnly && <button className="node-del" title={t('canvas.remove', { name })} aria-label={t('canvas.remove', { name })}
                    onClick={e => { e.stopPropagation(); void act('removeStep', { name }); ctx.onSelect(undefined); }}><Trash2 size={13} /></button>}
            </div>
            <div className="node-type">
                <span>{kind === 'trigger' ? `${t('canvas.trigger')} · ` : ''}{adfLabel(type)}</span>
                {step?.catalogId && <span className="mono node-cat" dir="ltr">{step.catalogId}</span>}
            </div>
            {badges.length > 0 && <BadgeIcons name={name} badges={badges} />}
            {(ra || todos > 0 || errors > 0 || updating) && (
                <div className="node-badges">
                    {ra && <span className="ra-tag" title={t('canvas.after', { x: ra })}>{shortRunAfter(t, a)}</span>}
                    {todos > 0 && <span className="todo-tag">{t('canvas.todo', { n: todos })}</span>}
                    {errors > 0 && <span className="ra-tag">{t('canvas.errors', { n: errors })}</span>}
                    {updating && <span className="pill accent">{t('canvas.willUpdate')}</span>}
                </div>
            )}
        </div>
    );
}

function GhostNode({ rec, t }: { rec: Recommendation; t: T }) {
    const type = String(rec.definition.type ?? '');
    return (
        <div className="node ghost" title={t('canvas.ghostTitle')} style={brandStyle(typeBrand(type, rec.definition))}>
            <div className="node-main">
                <div className="node-icon">{typeIcon(type, 14, rec.definition)}</div>
                <div className="node-title" dir="ltr">{breakable(rec.name)}</div>
                <div className="ghost-actions">
                    <button className="btn ghost icon" title={t('canvas.accept')} aria-label={t('canvas.accept')} onClick={() => void act('accept', { index: 0 })}><Check size={14} /></button>
                    <button className="btn ghost icon" title={t('canvas.dismiss')} aria-label={t('canvas.dismiss')} onClick={() => void act('dismiss')}><X size={14} /></button>
                </div>
            </div>
            <div className="node-type"><Sparkles size={11} />{t('canvas.recommended')} · {adfLabel(type)}</div>
        </div>
    );
}

/** End of a container: a stub and the "+" that puts the next recommended step here (and add-from-JSON). */
function Leaf({ cid, ctx, tail, lit }: { cid: string; ctx: Ctx; tail?: string; lit?: boolean }) {
    const t = ctx.t;
    const active = ctx.s.cursor === cid && !ctx.s.insertAt;
    const at: InsertPoint = tail ? { container: cid, mode: 'after', anchor: tail } : { container: cid, mode: 'first' };
    return (
        <div className={cx('leaf', active && 'active')}>
            <Edge ctx={ctx} from={tail} arrow={false} at={at} lit={lit} />
            {!ctx.readOnly && <div className="slot-row">
                <span />
                {active
                    ? <div className="slot active" role="note"><Sparkles size={13} />{t('canvas.nextHere')}</div>
                    : (
                        <button className="slot" onClick={e => { e.stopPropagation(); void act('setCursor', { container: cid }); }} title={t('canvas.addHereTitle')} aria-label={t('canvas.addHereTitle')}>
                            <Plus size={14} /><span className="slot-label">{t('canvas.addHere')}</span>
                        </button>
                    )}
                {ctx.onAddJson
                    ? <button className="slot-json" title={t('canvas.addJson')} aria-label={t('canvas.addJson')} onClick={e => { e.stopPropagation(); ctx.onAddJson!(cid); }}><Braces size={12} /></button>
                    : <span />}
            </div>}
        </div>
    );
}

/** The way into a lane; dashed with its lights when the lane does not run on success. */
const LaneIn = ({ hl, ra, t }: { hl?: boolean; ra?: [string, string[]]; t?: T }) => (
    <div className={cx('lane-in', hl && 'hl', ra && 'cond')}><Cap />{ra && t && <RunAfterLights t={t} source={ra[0]} statuses={ra[1]} />}</div>
);

/** Where the ghost goes in this container's order: index to render it BEFORE (order.length = end). */
function ghostIndex(order: string[], rec: Recommendation, actions: Map<string, Obj>): number {
    const after = rec.runAfter ? Object.keys(rec.runAfter)[0] : undefined;
    if (after && order.includes(after)) { return order.indexOf(after) + 1; }
    const last = order[order.length - 1];
    if (last && TERMINAL.has(String(actions.get(last)?.type ?? '').toLowerCase())) { return order.length - 1; }
    return order.length;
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

/** The steps of one container, top to bottom, from the card above it (`lead`) down to its "+". */
function ContainerList({ cid, ctx, lead }: { cid: string; ctx: Ctx; lead?: string }) {
    const t = ctx.t;
    const sel = ctx.selected;
    const base = ctx.order(cid);
    const g = ctx.ghost && ctx.ghost.kind === 'action' && ctx.ghost.mode === 'add' && ctx.ghost.container === cid ? ctx.ghost : undefined;
    const wiring = g?.previewWiring;
    const get = (n: string): Obj | undefined => {
        if (g && n === g.name) { return { ...g.definition, runAfter: wiring?.[n] ?? {} }; }
        const a = ctx.actions.get(n);
        return a && wiring?.[n] ? { ...a, runAfter: wiring[n] } : a;
    };
    const order = g && wiring ? withGhost(base, g.name, get) : base;
    const lay = layout(order, n => runAfterOf(get(n)));

    const renderNode = (name: string): ReactNode => {
        if (g && name === g.name) { return <GhostNode rec={g} t={t} />; }
        const a = ctx.actions.get(name);
        if (!a) { return null; }
        return CONTAINER_TYPES.has(String(a.type ?? '').toLowerCase()) ? <ContainerBlock name={name} a={a} ctx={ctx} /> : <NodeCard name={name} a={a} ctx={ctx} />;
    };
    /** Where a "+" below `from` puts the next step. None on the ghost's own connectors (they are its place); every other "+" moves a pending recommendation there. */
    const insertBelow = (from: string | undefined, to?: string): InsertPoint | undefined => (!from || (g && (to === g.name || from === g.name)) ? undefined
        : from === lead ? { container: cid, mode: 'first' } : { container: cid, mode: 'after', anchor: from });
    /** The edge into `name`; its lights describe the step it comes from (or the first dependency that is not plain success). */
    const edgeInto = (name: string, from: string | undefined, litBy: string[] = []): ReactNode => {
        const ns = nonSuccess(get(name));
        const between = from === lead || !from || afterSuccess(runAfterOf(get(name))[from]);
        return <Edge key={`→${name}`} ctx={ctx} from={from} to={name} before={between ? name : null} ra={ns.find(([src]) => src === from) ?? ns[0]} at={insertBelow(from, name)} lit={!!sel && litBy.includes(sel)} />;
    };
    /** The step the closing "+" follows, never the ghost: the end of the path after success. */
    const closing = (ends: string[]): string | undefined => {
        const real = base.filter(n => ends.includes(n));
        if (real.length) { return real[real.length - 1]; }
        const before = g ? base.filter(n => n in runAfterOf(get(g.name))) : [];
        return before[before.length - 1] ?? base[base.length - 1];
    };
    const leaf = (ends: string[], lit = false): ReactNode => <Leaf key="leaf" cid={cid} ctx={ctx} tail={closing(ends)} lit={lit} />;

    /** `path`: this run of blocks is the path after success, so the container's closing "+" goes at its end. */
    const render = (blocks: Block[], from: string | undefined, inLane: boolean, path: boolean): ReactNode[] => {
        const out: ReactNode[] = [];
        let prev = from;
        let joined: string[] = []; // the steps that closed the parallel block just before
        let closed = false;
        blocks.forEach((b, i) => {
            const lanePlaced = i === 0 && inLane; // the lane's own connector leads into its first block
            if (b.kind === 'node') {
                if (!lanePlaced) { out.push(edgeInto(b.name, prev, joined)); }
                out.push(<Fragment key={b.name}>{renderNode(b.name)}</Fragment>);
                prev = b.name;
                joined = [];
                return;
            }
            const key = b.lanes.flatMap(l => startsOf(l.blocks))[0];
            const okStarts = b.lanes.slice(0, b.ok).flatMap(l => startsOf(l.blocks));
            const failure = b.lanes.length > b.ok;
            if (!lanePlaced) {
                const lit = !!sel && (b.lanes.some(l => startsOf(l.blocks).includes(sel)) || joined.includes(sel));
                // Without a step after success the empty lane has its own "+".
                const at = failure && okStarts.length ? insertBelow(prev, okStarts.length === 1 ? okStarts[0] : undefined) : undefined;
                out.push(<Edge key={`⑂${key}`} ctx={ctx} from={prev} before={okStarts.length === 1 ? okStarts[0] : null} arrow={false} at={at} lit={lit} />);
            }
            const label = b.ok > 1 ? t('canvas.parallel', { n: b.ok }) : t('canvas.onFail');
            const forkOf = prev;
            out.push(
                <div key={`par:${key}`} className={cx('par', failure && 'cond')} role="group" aria-label={label}>
                    {b.ok > 1 && <div className="par-label"><Split size={11} />{label}</div>}
                    <div className="lanes">
                        {b.lanes.map((lane, li) => {
                            const starts = startsOf(lane.blocks);
                            const first = lane.blocks[0];
                            const ns = first?.kind === 'node' ? nonSuccess(get(first.name)) : [];
                            return (
                                <div key={li} className={cx('lane par-lane', li >= b.ok && 'side')}>
                                    <LaneIn t={t} hl={!!sel && ((!!forkOf && sel === forkOf) || starts.includes(sel))} ra={ns.find(([src]) => src === forkOf) ?? ns[0]} />
                                    {render(lane.blocks, lane.blocks.length ? undefined : forkOf, true, path && b.main === li)}
                                    {b.lanes.some(l => l.out) && <div className={cx('lane-out', !lane.out && 'dead', !!sel && lane.out && openEnds(lane.blocks).includes(sel) && 'hl')} />}
                                </div>
                            );
                        })}
                    </div>
                </div>,
            );
            if (path && b.main !== undefined) { closed = true; }
            prev = undefined;
            joined = b.lanes.filter(l => l.out).flatMap(l => openEnds(l.blocks));
        });
        if (path && !closed) { out.push(leaf(prev && prev !== lead ? [prev] : joined, !!sel && joined.includes(sel))); }
        return out;
    };

    if (lay && (!g || wiring)) {
        const main = render(lay.blocks, lead, false, true);
        if (!lay.handlers.length) { return <>{main}</>; }
        // Failure paths that watch several activities: lanes of their own, each saying what it runs after.
        return (
            <>
                {main}
                <div className="handlers" role="group" aria-label={t('canvas.onFail')}>
                    {lay.handlers.map(blocks => {
                        const first = startsOf(blocks)[0];
                        const ns = nonSuccess(get(first));
                        const names = ns.map(([src]) => src).join(', ');
                        return (
                            <div key={first} className="lane handler">
                                {names && <div className="handler-note" title={ns.map(([k, st]) => `${k}: ${st.join(', ')}`).join(' · ')}>{t('canvas.after', { x: names })}</div>}
                                {ns.length > 0 && <Edge ctx={ctx} to={first} ra={ns[0]} />}
                                {render(blocks, undefined, true, false)}
                            </div>
                        );
                    })}
                </div>
            </>
        );
    }
    // Not series-parallel (or an older preview): a plain list in execution order.
    const gi = g ? ghostIndex(base, g, ctx.actions) : -1;
    const items: ReactNode[] = [];
    let prev = lead;
    const push = (name: string, node: ReactNode) => { items.push(edgeInto(name, prev), <Fragment key={name}>{node}</Fragment>); prev = name; };
    base.forEach((name, i) => {
        if (i === gi) { push(g!.name, <GhostNode rec={g!} t={t} />); }
        push(name, renderNode(name));
    });
    if (g && gi >= base.length) { push(g.name, <GhostNode rec={g} t={t} />); }
    return <>{items}{leaf(prev && prev !== lead ? [prev] : [])}</>;
}

/** If / Switch: the header forks into one card per branch, each over its own graph container. */
function Branches({ ctx, from, brand, items }: { ctx: Ctx; from: string; brand: string; items: Array<{ cid: string; label: string; icon?: ReactNode; tone?: 't' | 'f'; select?: string }> }) {
    return (
        <>
            <Edge ctx={ctx} from={from} arrow={false} />
            <div className="lanes">
                {items.map(b => (
                    <div key={b.cid} className="lane branch">
                        <LaneIn hl={ctx.selected === from} />
                        <div className="branch-box">
                            {b.select ? (
                                // A Switch case opens its own panel ("Equals"), as in the designer.
                                <div className={cx('branch-card', 'selectable', b.tone, ctx.selected === b.select && 'selected')} style={brandStyle(brand)}
                                    data-case={b.select} role="button" tabIndex={0} aria-pressed={ctx.selected === b.select} aria-label={`${b.label} (${ctx.t('panel.caseOf', { name: from })})`}
                                    onClick={e => { e.stopPropagation(); ctx.onSelect(ctx.selected === b.select ? undefined : b.select); }}
                                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); ctx.onSelect(ctx.selected === b.select ? undefined : b.select); } }}>
                                    {b.icon}<span dir="auto">{b.label}</span>
                                </div>
                            ) : <div className={cx('branch-card', b.tone)} style={brandStyle(brand)}>{b.icon}<span dir="auto">{b.label}</span></div>}
                            <ContainerList cid={b.cid} ctx={ctx} lead={b.cid} />
                        </div>
                    </div>
                ))}
            </div>
        </>
    );
}

function ContainerBlock({ name, a, ctx }: { name: string; a: Obj; ctx: Ctx }) {
    const t = ctx.t;
    const type = String(a.type ?? '');
    const lt = type.toLowerCase();
    const brand = typeBrand(type, a);
    const errors = ctx.issuesFor(name).filter(i => i.severity === 'error').length;
    const ra = nonSuccessRunAfter(a);
    const step = ctx.s.steps.find(x => x.name === name);
    const cursorInside = ctx.s.cursor === name || ctx.s.cursor.startsWith(`${name}#`);
    const collapsed = ctx.collapsed.has(name);
    const selected = ctx.selected === name;
    const scopeBadges = cardBadges(t, a, true);
    // What a ForEach runs over; an expression may still be ADF's { value, type: 'Expression' }.
    const over = lt === 'foreach' && isObj(a.typeProperties) ? a.typeProperties.items : undefined;
    const items = typeof over === 'string' ? over : isObj(over) && typeof over.value === 'string' ? over.value : '';
    let body: ReactNode;
    if (collapsed) {
        const inside = typesInside(a);
        const label = `${t('canvas.expand', { name })} — ${t('canvas.collapsedN', { n: inside.length })}`;
        body = (
            <>
                <Edge ctx={ctx} from={name} />
                <button className={cx('collapsed-card', cursorInside && 'cursor-here')} onClick={e => { e.stopPropagation(); ctx.toggle(name); }} aria-label={label} title={label}>
                    {[...new Set(inside)].slice(0, 3).map(ty => <span key={ty} className="node-icon" style={brandStyle(typeBrand(ty))}>{typeIcon(ty, 11)}</span>)}
                    <span>{t('canvas.collapsedN', { n: inside.length })}</span>
                </button>
            </>
        );
    } else if (lt === 'ifcondition') {
        body = <Branches ctx={ctx} from={name} brand={brand} items={[
            { cid: name, label: t('canvas.true'), icon: <Check size={13} />, tone: 't' },
            { cid: `${name}#else`, label: t('canvas.false'), icon: <X size={13} />, tone: 'f' },
        ]} />;
    } else if (lt === 'switch') {
        const cases = isObj(a.cases) ? Object.keys(a.cases) : [];
        body = <Branches ctx={ctx} from={name} brand={brand} items={[
            ...cases.map(c => ({ cid: `${name}#case:${c}`, label: c, select: `${name}#case:${c}` })),
            { cid: `${name}#default`, label: t('canvas.default') },
        ]} />;
    } else {
        body = <ContainerList cid={name} ctx={ctx} lead={name} />;
    }
    const toggleLabel = t(collapsed ? 'canvas.expand' : 'canvas.collapse', { name });
    return (
        <div className={cx('cont', `cont-${lt}`, cursorInside && 'cursor-here', collapsed && 'collapsed', ctx.drag?.name === name && 'drag-src')} style={brandStyle(brand)}>
            <div data-node={name} role="group" tabIndex={0} aria-label={`${name} (${adfLabel(type)})`} data-no-pan onPointerDown={e => ctx.startDrag(name, e)}
                className={cx('cont-head', selected && 'selected', ctx.multi.has(name) && 'multi', ctx.s.lastAdded === name && 'new', errors > 0 && 'has-error')}
                onClick={e => { e.stopPropagation(); if (ctx.pick(name, e)) { return; } ctx.onSelect(selected ? undefined : name); }}
                onKeyDown={cardKeys(ctx, name)}
                title={step?.rationale || undefined}>
                <div className="cont-head-main">
                    <div className="node-icon">{typeIcon(type, 14, a)}</div>
                    <div className="cont-title">
                        <div className="node-title" dir="ltr">{breakable(name)}</div>
                        <div className="cont-sub" dir="ltr">{adfLabel(type)}{items ? ` · ${items.slice(0, 48)}` : ''}</div>
                    </div>
                    {!ctx.readOnly && <button className="node-del" title={t('canvas.removeScope', { name })} aria-label={t('canvas.removeScope', { name })}
                        onClick={e => { e.stopPropagation(); void act('removeStep', { name }); ctx.onSelect(undefined); }}><Trash2 size={13} /></button>}
                    <button className="cont-toggle" aria-expanded={!collapsed} title={toggleLabel} aria-label={toggleLabel}
                        onClick={e => { e.stopPropagation(); ctx.toggle(name); }}>{collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button>
                </div>
                {scopeBadges.length > 0 && <div className="cont-foot"><BadgeIcons name={name} badges={scopeBadges} /></div>}
                {(step?.catalogId || ra || errors > 0) && (
                    <div className="node-badges">
                        {step?.catalogId && <span className="pill mono tiny" dir="ltr">{step.catalogId}</span>}
                        {ra && <span className="ra-tag" title={t('canvas.after', { x: ra })}>{shortRunAfter(t, a)}</span>}
                        {errors > 0 && <span className="ra-tag">{t('canvas.errors', { n: errors })}</span>}
                    </div>
                )}
            </div>
            {body}
        </div>
    );
}

export function Canvas({ s, selected, onSelect, onAddJson, onSearch, focus, readOnly }: { s: SessionView; selected?: string; onSelect: (n?: string) => void; onAddJson?: (containerId: string) => void; onSearch?: () => void; focus?: ViewportFocus; readOnly?: boolean }) {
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
    const scopes = useMemo(() => [...actions].filter(([, a]) => CONTAINER_TYPES.has(String(a.type ?? '').toLowerCase())).map(([n]) => n), [actions]);

    const [collapsedRaw, setCollapsedRaw] = useState(() => collapsedByWorkflow.get(wfKey) ?? new Set<string>());
    useEffect(() => { setCollapsedRaw(collapsedByWorkflow.get(wfKey) ?? new Set()); }, [wfKey]);
    const setCollapsed = (next: Set<string>) => { collapsedByWorkflow.set(wfKey, next); setCollapsedRaw(next); };
    const collapsed = collapsedRaw;
    /** Opens every scope around `name` (a node to focus, the place of the next step). */
    const expandAround = (name: string | undefined) => {
        const open: string[] = [];
        for (let n = name; n; n = parent.get(n)) { if (collapsed.has(n)) { open.push(n); } }
        if (open.length) { setCollapsed(new Set([...collapsed].filter(n => !open.includes(n)))); }
    };
    const ghostAnchor = ghost?.mode === 'update' ? ghost.targetAction : ghost?.container && ghost.container !== '$root' ? ghost.container.split('#')[0] : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { if (focus) { expandAround(parent.get(focus.name)); } }, [focus]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { expandAround(ghost?.mode === 'update' ? parent.get(ghostAnchor ?? '') : ghostAnchor); }, [ghostAnchor, s.pending?.requestId]);

    // Drag and drop (as in the designer): press a card, move past a few pixels, drop on a connector.
    // The card's own picture follows the pointer (moved without re-rendering); only the zone under it is state.
    const [drag, setDrag] = useState<{ name: string; inside: Set<string> }>();
    const [dragOver, setDragOver] = useState<string>();
    useEffect(() => {
        if (!drag) { return; }
        document.body.classList.add('dragging-step');
        return () => document.body.classList.remove('dragging-step');
    }, [drag]);
    const dragRef = useRef<{ name: string; sx: number; sy: number; on: boolean; stop: () => void }>();
    useEffect(() => () => dragRef.current?.stop(), []);
    const dropAt = (x: number, y: number): HTMLElement | null => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop]') ?? null;
    const startDrag = (name: string, e: ReactPointerEvent) => {
        if (readOnly) { return; }
        const el = e.currentTarget as HTMLElement;
        if (e.button !== 0 || (e.target as Element).closest('button, a, input, textarea, select')) { return; }
        const a = actions.get(name);
        const host = el.closest<HTMLElement>('.designer');
        if (!a || !host) { return; }
        dragRef.current?.stop();
        let preview: HTMLElement | undefined;
        let place: ((x: number, y: number) => void) | undefined;
        let over: string | undefined;
        const cleanup = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', cancel);
            window.removeEventListener('keydown', key, true);
            preview?.remove();
            preview = undefined;
        };
        const d = { name, sx: e.clientX, sy: e.clientY, on: false, stop: () => { cleanup(); dragRef.current = undefined; setDrag(undefined); setDragOver(undefined); } };
        dragRef.current = d;
        const begin = () => {
            // A picture of the real card (same look, same size on screen) that follows the pointer.
            const r = el.getBoundingClientRect();
            const hr = host.getBoundingClientRect();
            const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
            const gx = d.sx - r.left;
            const gy = d.sy - r.top;
            const c = el.cloneNode(true) as HTMLElement;
            for (const n of [c, ...c.querySelectorAll<HTMLElement>('[data-node]')]) { n.removeAttribute('data-node'); n.removeAttribute('id'); n.removeAttribute('tabindex'); }
            c.classList.remove('selected', 'new', 'drag-src', 'has-error');
            c.classList.add('drag-preview');
            c.setAttribute('aria-hidden', 'true');
            c.style.width = `${el.offsetWidth}px`;
            c.style.setProperty('--brand', getComputedStyle(el).getPropertyValue('--brand'));
            c.style.transformOrigin = '0 0';
            place = (x, y) => { c.style.transform = `translate(${x - hr.left - gx}px, ${y - hr.top - gy}px) scale(${k})`; };
            place(d.sx, d.sy);
            host.appendChild(c);
            preview = c;
            setDrag({ name, inside: namesWithin(name, a) });
        };
        const move = (ev: PointerEvent) => {
            if (!d.on) {
                if (Math.abs(ev.clientX - d.sx) + Math.abs(ev.clientY - d.sy) < 6) { return; }
                d.on = true;
                begin();
            }
            place?.(ev.clientX, ev.clientY);
            const z = dropAt(ev.clientX, ev.clientY)?.dataset.drop;
            if (z !== over) { over = z; setDragOver(z); }
        };
        const finish = (ev: PointerEvent | undefined) => {
            const wasOn = d.on;
            const zone = wasOn && ev ? dropAt(ev.clientX, ev.clientY) : null;
            d.stop();
            if (!wasOn) { return; }
            // The click that follows a drag is not a selection.
            const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
            window.addEventListener('click', swallow, { capture: true, once: true });
            setTimeout(() => window.removeEventListener('click', swallow, true), 0);
            if (zone) {
                void act('moveStep', { name, container: zone.dataset.container, mode: zone.dataset.mode, anchor: zone.dataset.anchor || undefined });
            }
        };
        const up = (ev: PointerEvent) => finish(ev);
        const cancel = () => finish(undefined);
        const key = (ev: globalThis.KeyboardEvent) => { if (ev.key === 'Escape' && d.on) { ev.stopPropagation(); finish(undefined); } };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        window.addEventListener('keydown', key, true);
    };

    // Multi-selection (Ctrl/⌘ or Shift + click): copy or delete several steps at once. Names that left the pipeline drop out.
    const triggersNow = isObj(def.triggers) ? def.triggers : {};
    const [multiRaw, setMultiRaw] = useState<Set<string>>(new Set());
    const multi = useMemo(() => new Set([...multiRaw].filter(n => actions.has(n) || n in triggersNow)), [multiRaw, actions, triggersNow]);
    const [noteEdit, setNoteEdit] = useState<string>();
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

    const ctx: Ctx = {
        t, s, actions, selected, onSelect, ghost, onAddJson: readOnly ? undefined : onAddJson, collapsed, drag, dragOver, startDrag, multi, pick, readOnly,
        toggle: n => { const next = new Set(collapsed); if (!next.delete(n)) { next.add(n); } setCollapsed(next); },
        order: cid => byContainer.get(cid) ?? [],
        issuesFor: n => issuesByTarget.get(n) ?? [],
    };
    const triggers = isObj(def.triggers) ? def.triggers : {};
    const tName = Object.keys(triggers)[0];
    const trigger = tName && isObj(triggers[tName]) ? triggers[tName] as Obj : undefined;

    const reveal: ViewportReveal | undefined = ghost
        ? { key: `g:${s.pending?.requestId}:${ghost.name}`, selector: ghost.mode === 'update' && ghost.targetAction ? `[data-node="${CSS.escape(ghost.targetAction)}"]` : '.node.ghost' }
        : s.lastAdded ? { key: `a:${s.lastAdded}`, selector: `[data-node="${CSS.escape(s.lastAdded)}"]` } : undefined;
    const anyOpen = scopes.some(n => !collapsed.has(n));
    const allLabel = t(anyOpen ? 'canvas.collapseAll' : 'canvas.expandAll');

    return (
        <Viewport t={t} resetKey={wfKey} focus={focus} reveal={reveal} onBackground={() => { onSelect(undefined); if (multi.size) { setMultiRaw(new Set()); } }}
            onAddNote={readOnly ? undefined : at => { void call<{ id: string }>('setNote', { x: at.x, y: at.y }).then(r => setNoteEdit(r.id)).catch(e => toast((e as Error).message, 'error')); }}
            overlay={multi.size > 0 && (
                <div className="multi-bar" role="toolbar" aria-label={t('multi.label')} data-no-pan>
                    <span className="multi-count">{t('multi.selected', { n: multi.size })}</span>
                    <button className="btn sm ghost" onClick={copyMulti} title={`${t('multi.copy')} (Ctrl+C)`}><Copy size={13} />{t('multi.copy')}</button>
                    {!readOnly && <button className="btn sm ghost danger" onClick={deleteMulti} title={`${t('multi.delete')} (Delete)`}><Trash2 size={13} />{t('multi.delete')}</button>}
                    <button className="btn sm ghost icon" onClick={() => setMultiRaw(new Set())} aria-label={t('multi.clear')} title={`${t('multi.clear')} (Esc)`}><X size={13} /></button>
                </div>
            )}
            controls={<>
                {scopes.length > 0 && (
                    <button className="d-ctl" onClick={() => setCollapsed(anyOpen ? new Set(scopes) : new Set())} aria-label={allLabel} title={allLabel}>
                        {anyOpen ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
                    </button>
                )}
                {onSearch && <button className="d-ctl" onClick={onSearch} aria-label={t('canvas.search')} title={t('canvas.search')}><Search size={14} /></button>}
            </>}>
            <div className="flow">
                {ghost?.kind === 'trigger' ? <GhostNode rec={ghost} t={t} />
                    : trigger ? <NodeCard name={tName!} a={trigger} ctx={ctx} kind="trigger" />
                        : (
                            <div className="node trigger-slot">
                                <div className="row" style={{ justifyContent: 'center' }}><Zap size={15} />{t('canvas.noTrigger')}</div>
                                {onAddJson && <div className="row" style={{ justifyContent: 'center' }}><button className="btn sm ghost" onClick={e => { e.stopPropagation(); onAddJson('$trigger'); }}><Braces size={12} />{t('canvas.addTriggerJson')}</button></div>}
                            </div>
                        )}
                <ContainerList cid="$root" ctx={ctx} lead={ghost?.kind === 'trigger' ? ghost.name : tName} />
            </div>
            {!readOnly && <NotesLayer s={s} editId={noteEdit} />}
        </Viewport>
    );
}
