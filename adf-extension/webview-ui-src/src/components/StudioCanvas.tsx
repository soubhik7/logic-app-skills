/**
 * The pipeline canvas, after the current ADF Studio authoring canvas: activity cards with the type in a
 * strip above the name, laid out from left to right in the order they run. Four handles on a card's right
 * edge (skipped, success, failure, completion) are dragged to another activity to make a dependency; the
 * link has the colour of its condition. ForEach, Until, If Condition and Switch show what they hold and
 * open with the pencil (a breadcrumb leads back). Cards can be moved freely; like in ADF Studio, "Auto
 * align" puts them back and positions are not part of the pipeline. Pan and zoom come from Viewport.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { AlignHorizontalDistributeCenter, ArrowRight, Braces, Check, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardPaste, Code2, Copy, Lock, Pencil, Plus, Scissors, Search, Sparkles, Trash2, X } from 'lucide-react';
import type { SessionView, Recommendation, IssueView } from '@shared/types';
import { act, call, toast } from '../api';
import { ActivityIcon, ChromeIcon, type ChromeIconId } from '../icons/adf';
import { adfLabel, countText, cx, isInactive, isSecureInOut } from '../util';
import { useT, type T, type Key } from '../i18n';
import { CONDITIONS, HANDLE, collectActions, conditionsOf, entryY, layout, linkPath, linksOf, panelsOf, runAfterOf, sizeOf, slotY, withGhost, wouldCycle, type Condition, type Link, type Obj, type Panel, type Placed, type Point } from '../studioLayout';
import { ActivityGroups, DRAG_TYPE, SearchBox, aim, askForActivity, cannotAsk, useOpenGroups, type Place } from './ActivitiesPane';
import { NotesLayer } from './NodeNotes';
import { ownPart } from './panel/model';
import { ContextMenu, Popover, type MenuEntry } from './Popover';
import { Viewport, type ViewportFocus, type ViewportReveal } from './Viewport';

const HANDLE_ICON: Record<Condition, ChromeIconId> = { SKIPPED: 'skip', SUCCEEDED: 'success', FAILED: 'failure', COMPLETED: 'completion' };
const said = (t: T, c: Condition) => t(`adf.handle.${c}` as Key);

/** Cards the user dragged, per pipeline, while the webview lives (ADF Studio does not save them either). */
const movedCards = new Map<string, Map<string, Point>>();
/** The activity cut last: pasting it moves it. */
let cutItem: { wf: string; name: string; text: string } | undefined;

interface Ctx {
    t: T;
    s: SessionView;
    actions: Map<string, Obj>;
    selected?: string;
    multi: ReadonlySet<string>;
    issuesFor: (name: string) => IssueView[];
    ghost?: Recommendation;
    items: (cid: string) => string[];
    openScope: (cid: string) => void;
    click: (name: string, e: ReactMouseEvent) => void;
    dragCard: (name: string, at: Placed, e: ReactPointerEvent) => void;
    startLink: (from: string, cond: Condition, e: ReactPointerEvent) => void;
    pickAt: (e: ReactMouseEvent, place: Place) => void;
    clone: (name: string) => void;
    remove: (names: string[]) => void;
    onCode?: (name: string) => void;
    toggle: (name: string) => void;
    collapsed: ReadonlySet<string>;
    /** Conditions of the links that leave each activity. */
    used: Map<string, Set<Condition>>;
    linkFrom?: string;
    dropOn?: string;
    cut?: string;
    readOnly?: boolean;
}

const todoCount = (a: unknown): number => (JSON.stringify(a).match(/<TODO:/g) ?? []).length;

function panelLabel(t: T, p: Panel): string {
    return p.kind === 'case' ? p.label! : t(p.kind === 'activities' ? 'adf.activities' : p.kind === 'true' ? 'canvas.true' : p.kind === 'false' ? 'canvas.false' : 'canvas.default');
}

/** What a container holds: the activities as small pictograms, the pencil that opens them and a "+". */
function ScopePanel({ p, owner, row, ctx }: { p: Panel; owner: string; row: boolean; ctx: Ctx }) {
    const { t, s } = ctx;
    const inside = ctx.items(p.cid);
    const label = panelLabel(t, p);
    const next = !ctx.readOnly && (s.insertAt?.container ?? s.cursor) === p.cid;
    const edit = <button type="button" className="adf-mini-btn" title={t('adf.openPanel', { panel: label, name: owner })} aria-label={t('adf.openPanel', { panel: label, name: owner })} onClick={e => { e.stopPropagation(); ctx.openScope(p.cid); }}><Pencil size={13} /></button>;
    const add = !ctx.readOnly && <button type="button" className="adf-mini-btn plus" title={t('adf.addInside', { panel: label, name: owner })} aria-label={t('adf.addInside', { panel: label, name: owner })} onClick={e => ctx.pickAt(e, { container: p.cid, mode: 'end' })}><Plus size={14} /></button>;
    if (row) {
        return (
            <div className={cx('adf-case', next && 'next', ctx.dropOn === p.cid && 'drop')} data-cid={p.cid} title={next ? t('canvas.nextHere') : undefined}>
                <span className="adf-case-name">{label}</span><span className="adf-case-n">{countText(t, inside.length)}</span>{add}{edit}
            </div>
        );
    }
    return (
        <div className={cx('adf-panel', next && 'next', ctx.dropOn === p.cid && 'drop')} data-cid={p.cid} title={next ? t('canvas.nextHere') : undefined}>
            <div className="adf-panel-top"><span className="adf-panel-name">{label}</span>{edit}</div>
            <div className="adf-panel-row">
                {inside.length ? (
                    <span className="adf-minis" role="img" aria-label={countText(t, inside.length)} title={inside.join(', ')}>
                        {inside.slice(0, 5).map((n, i) => <span key={n} className="adf-mini">{i > 0 && <ArrowRight size={10} aria-hidden="true" />}<ActivityIcon type={String(ctx.actions.get(n)?.type ?? '')} size={18} /></span>)}
                        {inside.length > 5 && <span className="adf-more">+{inside.length - 5}</span>}
                    </span>
                ) : <span className="adf-noact">{t('adf.noActivities')}</span>}
                {add}
            </div>
        </div>
    );
}

function ActivityCard({ name, a, at, ctx }: { name: string; a: Obj; at: Placed; ctx: Ctx }) {
    const { t, s, readOnly } = ctx;
    const type = String(a.type ?? '');
    const errors = ctx.issuesFor(name).filter(i => i.severity === 'error').length;
    const todos = todoCount(ownPart(a));
    const step = s.steps.find(x => x.name === name);
    const updating = ctx.ghost?.mode === 'update' && ctx.ghost.targetAction === name;
    const selected = ctx.selected === name;
    const inactive = isInactive(a);
    const panels = panelsOf(name, a);
    const folded = ctx.collapsed.has(name);
    const used = ctx.used.get(name);
    const next = !readOnly && s.insertAt?.anchor === name;
    return (
        <div data-node={name} data-no-pan={readOnly ? undefined : true} role="group" tabIndex={0}
            aria-label={`${name} (${adfLabel(type)}${inactive ? `, ${t('adf.inactive')}` : ''})`} aria-current={selected || undefined}
            className={cx('node', 'adf-node', selected && 'selected', ctx.multi.has(name) && 'multi', s.lastAdded === name && 'new', errors > 0 && 'has-error', inactive && 'inactive', updating && 'updating',
                ctx.linkFrom && ctx.linkFrom !== name && 'linkable', ctx.dropOn === name && 'drop', ctx.cut === name && 'cut')}
            style={{ left: at.x, top: at.y, width: at.w, minHeight: at.h }}
            onPointerDown={readOnly ? undefined : e => ctx.dragCard(name, at, e)}
            onClick={e => { e.stopPropagation(); ctx.click(name, e); }}
            onDoubleClick={e => { if (panels.length) { e.stopPropagation(); ctx.openScope(panels[0].cid); } }}
            title={step?.rationale || undefined}>
            <div className="adf-head">
                {inactive && <ChromeIcon id="inactive" size={13} />}
                <span className="adf-type">{adfLabel(type)}</span>
                {isSecureInOut(a) && <span className="adf-lock" title={t('adf.secured')} role="img" aria-label={t('adf.secured')}><Lock size={11} /></span>}
                {todos > 0 && <span className="adf-flag todo">{t('canvas.todo', { n: todos })}</span>}
                {errors > 0 && <span className="adf-flag err" title={t('canvas.errors', { n: errors })} aria-label={t('canvas.errors', { n: errors })}>{errors}</span>}
                {panels.length > 0 && (
                    <button type="button" className="adf-fold" aria-expanded={!folded} title={t(folded ? 'canvas.expand' : 'canvas.collapse', { name })} aria-label={t(folded ? 'canvas.expand' : 'canvas.collapse', { name })}
                        onClick={e => { e.stopPropagation(); ctx.toggle(name); }}>{folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>
                )}
            </div>
            <div className="adf-body"><ActivityIcon type={type} size={28} /><span className="adf-name">{name}</span></div>
            {!folded && panels.length > 0 && <div className="adf-panels">{panels.map(p => <ScopePanel key={p.cid} p={p} owner={name} row={type.toLowerCase() === 'switch'} ctx={ctx} />)}</div>}
            {selected && !readOnly && (
                <div className="adf-tools" onClick={e => e.stopPropagation()}>
                    <button type="button" className="adf-tool" title={t('canvas.remove', { name })} aria-label={t('canvas.remove', { name })} onClick={() => ctx.remove([name])}><Trash2 size={15} /></button>
                    <button type="button" className="adf-tool" title={t('adf.openCode', { name })} aria-label={t('adf.openCode', { name })} onClick={() => ctx.onCode?.(name)}><Code2 size={15} /></button>
                    <button type="button" className="adf-tool" title={t('adf.clone', { name })} aria-label={t('adf.clone', { name })} onClick={() => ctx.clone(name)}><Copy size={14} /></button>
                    <button type="button" className="adf-tool go" title={t('adf.addMenu', { name })} aria-label={t('adf.addMenu', { name })} aria-haspopup="dialog" onClick={e => ctx.pickAt(e, { container: '', mode: 'after', anchor: name })}><ArrowRight size={13} /></button>
                </div>
            )}
            {updating && <div className="adf-next">{t('canvas.willUpdate')}</div>}
            {next && !updating && <div className="adf-next" role="note">{t('canvas.nextHere')}</div>}
            {CONDITIONS.filter(c => !readOnly || used?.has(c)).map(c => (
                <button key={c} type="button" tabIndex={-1} className={cx('adf-handle', `c-${c}`, c !== 'SUCCEEDED' && !used?.has(c) && 'idle')} data-cond={c}
                    style={{ top: slotY(at.h, c) - HANDLE / 2 - 1, width: HANDLE, height: HANDLE }} disabled={readOnly}
                    title={readOnly ? said(t, c) : t('adf.handleHint', { cond: said(t, c) })} aria-label={`${said(t, c)}: ${name}`}
                    onPointerDown={e => ctx.startLink(name, c, e)} onClick={e => e.stopPropagation()}><ChromeIcon id={HANDLE_ICON[c]} size={11} /></button>
            ))}
        </div>
    );
}

function GhostCard({ rec, at, t }: { rec: Recommendation; at: Placed; t: T }) {
    const type = String(rec.definition.type ?? '');
    return (
        <div className="node adf-node ghost" data-no-pan title={t('canvas.ghostTitle')} style={{ left: at.x, top: at.y, width: at.w, minHeight: at.h }}>
            <div className="adf-head"><span className="adf-type">{adfLabel(type)}</span><span className="adf-rec"><Sparkles size={10} />{t('canvas.recommended')}</span></div>
            <div className="adf-body"><ActivityIcon type={type} size={28} /><span className="adf-name">{rec.name}</span></div>
            <div className="adf-ghost-actions">
                <button type="button" className="adf-tool ok" title={t('canvas.accept')} aria-label={t('canvas.accept')} onClick={e => { e.stopPropagation(); void act('accept', { index: 0 }); }}><Check size={15} /></button>
                <button type="button" className="adf-tool" title={t('canvas.dismiss')} aria-label={t('canvas.dismiss')} onClick={e => { e.stopPropagation(); void act('dismiss'); }}><X size={15} /></button>
            </div>
        </div>
    );
}

/** "Add activity": what to add, after or beside the one it was opened from; or a copied one, or JSON. */
function ActivityPicker({ s, at, place, onPlace, onClose, onPaste, onAddJson }: { s: SessionView; at: Point; place: Place; onPlace: (p: Place) => void; onClose: () => void; onPaste: (p: Place) => void; onAddJson?: (p: Place) => void }) {
    const t = useT();
    const [query, setQuery] = useState('');
    const [open, toggle] = useOpenGroups();
    const title = place.mode === 'end' ? t('adf.addActivity') : t(place.mode === 'after' ? 'adf.addMenu' : 'adf.addBeside', { name: place.anchor });
    return (
        <Popover at={at} label={title} className="adf-picker" onClose={onClose}>
            <div className="adf-picker-title">{t('adf.addActivity')}</div>
            {place.mode !== 'end' && (
                <div className="adf-radios" role="radiogroup" aria-label={title}>
                    {(['after', 'parallel'] as const).map(m => (
                        <label key={m} className="p-check"><input type="radio" name="adf-place" checked={place.mode === m} onChange={() => onPlace({ ...place, mode: m })} />{t(m === 'after' ? 'adf.placeAfter' : 'adf.placeBeside', { name: place.anchor })}</label>
                    ))}
                </div>
            )}
            <SearchBox value={query} onChange={setQuery} label={t('adf.searchActivities')} />
            <div className="adf-groups"><ActivityGroups s={s} query={query} open={open} onToggle={toggle} onPick={type => { onClose(); void askForActivity(t('adf.askFor', { label: adfLabel(type) }), place); }} /></div>
            <div className="adf-picker-foot">
                <button type="button" className="adf-menu-item" onClick={() => { onClose(); void aim(place); }}><Sparkles size={14} />{t('canvas.addHere')}</button>
                <button type="button" className="adf-menu-item" onClick={() => { onClose(); onPaste(place); }}><ClipboardPaste size={14} />{t('canvas.insert.paste')}</button>
                {onAddJson && <button type="button" className="adf-menu-item" onClick={() => { onClose(); onAddJson(place); }}><Braces size={14} />{t('canvas.addJson')}</button>}
            </div>
        </Popover>
    );
}

export function StudioCanvas({ s, selected, onSelect, onAddJson, onSearch, onCode, focus, open, readOnly }: {
    s: SessionView; selected?: string; onSelect: (n?: string) => void; onAddJson?: (containerId: string) => void; onSearch?: () => void;
    /** Shows an activity's JSON. */
    onCode?: (name: string) => void;
    focus?: ViewportFocus;
    /** Opens the inside of a container (the pencil of the configuration pane). */
    open?: { cid: string; tick: number };
    /** View only (an earlier session): nothing can be moved, linked, added or removed. */
    readOnly?: boolean;
}) {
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
    const stage = useRef<HTMLDivElement>(null);
    /** A place in the window, in the drawing's own coordinates. */
    const toStage = (x: number, y: number): Point => {
        const r = stage.current!.getBoundingClientRect();
        const z = r.width / stage.current!.offsetWidth || 1;
        return { x: (x - r.left) / z, y: (y - r.top) / z };
    };

    // The activities on show: the pipeline, or the inside of a container (breadcrumb to go back).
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
    const path = pathRaw.filter((c, i) => (i === 0 ? c === '$root' : byContainer.has(c)));
    if (!path.length) { path.push('$root'); }
    const scope = path[path.length - 1];
    const openScope = (cid: string) => { setPath(pathTo(cid)); };
    useEffect(() => { setPath(['$root']); }, [wfKey]);
    useEffect(() => { if (open) { openScope(open.cid); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
    // An activity to show (a finding, one just added, the next recommendation) opens the scope it sits in.
    useEffect(() => { if (focus) { setPath(pathTo(containerOf(focus.name))); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (s.lastAdded) { setPath(pathTo(containerOf(s.lastAdded))); } }, [s.lastAdded]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (ghost) { setPath(pathTo(ghost.mode === 'update' ? containerOf(ghost.targetAction) : ghost.kind === 'action' ? ghost.container : undefined)); }
    }, [s.pending?.requestId]); // eslint-disable-line react-hooks/exhaustive-deps

    const [, redraw] = useState(0);
    const moved = movedCards.get(wfKey);
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
    const [multiRaw, setMultiRaw] = useState<Set<string>>(new Set());
    const multi = useMemo(() => new Set([...multiRaw].filter(n => actions.has(n))), [multiRaw, actions]);
    const [picker, setPicker] = useState<{ at: Point; place: Place }>();
    const [menu, setMenu] = useState<{ at: Point; name?: string }>();
    const [linkSel, setLinkSel] = useState<Link>();
    const [linkHover, setLinkHover] = useState<Link>();
    const [linking, setLinking] = useState<{ from: string; cond: Condition; to: Point }>();
    const [dropOn, setDropOn] = useState<string>();
    const [cut, setCut] = useState<string>();
    const [noteEdit, setNoteEdit] = useState<string>();
    useEffect(() => { setMultiRaw(new Set()); setLinkSel(undefined); setLinking(undefined); setCut(undefined); }, [wfKey, scope]);

    // This scope's activities (and the recommended one, wired as its preview says).
    const base = byContainer.get(scope) ?? [];
    const g = ghost && ghost.kind === 'action' && ghost.mode === 'add' && ghost.container === scope ? ghost : undefined;
    const wiring = g?.previewWiring;
    const get = (n: string): Obj | undefined => {
        if (g && n === g.name) { return { ...g.definition, runAfter: wiring?.[n] ?? g.runAfter ?? {} }; }
        const a = actions.get(n);
        return a && wiring?.[n] ? { ...a, runAfter: wiring[n] } : a;
    };
    const order = g ? (wiring ? withGhost(base, g.name, get) : [...base, g.name]) : base;
    const lay = layout(order, get, n => (g && n === g.name ? { ...sizeOf(n, { type: '' }) } : sizeOf(n, get(n), collapsed.has(n))), moved);
    const links = linksOf(order, get);
    const used = new Map<string, Set<Condition>>();
    for (const l of links) { used.set(l.from, (used.get(l.from) ?? new Set()).add(l.cond)); }

    // ── Editing ──
    const setDependencies = (name: string, runAfter: Obj) => act('editNode', { name, definitionText: JSON.stringify({ ...ownPart(actions.get(name)!), runAfter }) });
    const connect = (from: string, to: string, cond: Condition) => {
        const a = actions.get(to);
        if (!a || !base.includes(to) || from === to) { return; }
        if (wouldCycle(from, to, n => actions.get(n))) { toast(t('adf.cycle', { from, to }), 'error'); return; }
        const ra = runAfterOf(a);
        const now = from in ra ? conditionsOf(ra[from]) : [];
        if (now.includes(cond)) { return; }
        void setDependencies(to, { ...ra, [from]: [...now, cond] });
    };
    const unlink = (l: Link) => {
        const { [l.from]: conds, ...rest } = runAfterOf(actions.get(l.to));
        const left = conditionsOf(conds).filter(c => c !== l.cond);
        setLinkSel(undefined);
        setLinkHover(undefined);
        void setDependencies(l.to, left.length ? { ...rest, [l.from]: left } : rest);
    };
    const remove = (names: string[]) => {
        if (readOnly || !names.length) { return; }
        void (names.length > 1 ? act('removeSteps', { names }) : act('removeStep', { name: names[0] }));
        setMultiRaw(new Set());
        onSelect(undefined);
    };
    /** Activities as JSON to paste again; what a container holds goes with it, dependencies are made anew. */
    const asText = (names: string[]): string => {
        const out: Record<string, unknown> = {};
        for (const n of names) {
            const a = actions.get(n);
            let inside = false;
            for (let p = parent.get(n); p; p = parent.get(p)) { if (names.includes(p)) { inside = true; break; } }
            if (!a || inside) { continue; }
            const { runAfter: _ra, ...rest } = a;
            out[n] = rest;
        }
        return JSON.stringify(out, null, 2);
    };
    const copy = (names: string[]) => { if (names.length) { cutItem = undefined; setCut(undefined); void call('copy', { text: asText(names) }).then(() => toast(t('multi.copied', { n: names.length }))); } };
    const cutOne = (name: string) => { const text = asText([name]); cutItem = { wf: wfKey, name, text }; setCut(name); void call('copy', { text }); };
    const paste = async (p: Place) => {
        try {
            const { text } = await call<{ text: string }>('readClipboard');
            if (cutItem && cutItem.wf === wfKey && (!text.trim() || text === cutItem.text) && actions.has(cutItem.name)) {
                const name = cutItem.name;
                const last = (byContainer.get(p.container) ?? []).filter(n => n !== name).at(-1);
                const to = p.mode !== 'end' ? { mode: p.mode, anchor: p.anchor } : last ? { mode: 'after', anchor: last } : { mode: 'first' };
                if (await act('moveStep', { name, container: p.container, ...to })) { cutItem = undefined; setCut(undefined); }
                return;
            }
            if (!text.trim()) { toast(t('canvas.pasteEmpty'), 'error'); return; }
            if (!(await aim(p))) { return; }
            const r = await call<{ names: string[] }>('addNodes', { container: p.container, text });
            toast(t('edit.added', { names: r.names.join(', ') }));
        } catch (e) { toast((e as Error).message, 'error'); }
    };
    const clone = async (name: string) => {
        const a = actions.get(name);
        if (!a || !(await act('setInsertAt', { container: scope, mode: 'parallel', anchor: name }))) { return; }
        let i = 1;
        while (actions.has(`${name}_copy${i}`)) { i++; }
        const { runAfter: _ra, ...rest } = a;
        try { await call('addNodes', { container: scope, text: JSON.stringify({ [`${name}_copy${i}`]: rest }) }); } catch (e) { toast((e as Error).message, 'error'); }
    };
    const setState = async (names: string[], active: boolean) => {
        for (const name of names) {
            const a = actions.get(name);
            if (!a || isInactive(a) === !active) { continue; }
            const { state: _s, onInactiveMarkAs: _m, ...rest } = ownPart(a);
            await act('editNode', { name, definitionText: JSON.stringify(active ? rest : { ...rest, state: 'Inactive', onInactiveMarkAs: 'Succeeded' }) });
        }
    };
    const align = () => { movedCards.delete(wfKey); redraw(n => n + 1); };

    // ── Pointer: select, move a card, draw a link ──
    const swallow = useRef(false);
    const click = (name: string, e: ReactMouseEvent) => {
        if (swallow.current) { swallow.current = false; return; }
        setLinkSel(undefined);
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) { if (multi.size) { setMultiRaw(new Set()); } onSelect(name); return; }
        // The first modifier click keeps the activity that was already selected.
        const next = new Set(multi);
        if (!next.size && selected && selected !== name && actions.has(selected)) { next.add(selected); }
        if (!next.delete(name)) { next.add(name); }
        setMultiRaw(next);
        onSelect(undefined);
    };
    const dragCard = (name: string, at: Placed, e: ReactPointerEvent) => {
        if (e.button !== 0 || linking || (e.target as Element).closest('button')) { return; }
        swallow.current = false;
        const from = toStage(e.clientX, e.clientY);
        const start = { x: e.clientX, y: e.clientY };
        let on = false;
        const move = (ev: PointerEvent) => {
            if (!on && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 5) { return; }
            on = true;
            const now = toStage(ev.clientX, ev.clientY);
            const mine = movedCards.get(wfKey) ?? new Map<string, Point>();
            movedCards.set(wfKey, new Map(mine).set(name, { x: Math.round(at.x + now.x - from.x), y: Math.round(at.y + now.y - from.y) }));
            redraw(n => n + 1);
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            if (on) { swallow.current = true; setTimeout(() => { swallow.current = false; }, 0); }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    };
    const linkStart = useRef<Point>();
    const startLink = (from: string, cond: Condition, e: ReactPointerEvent) => {
        if (readOnly || e.button !== 0) { return; }
        e.stopPropagation();
        e.preventDefault();
        linkStart.current = { x: e.clientX, y: e.clientY };
        setLinking({ from, cond, to: toStage(e.clientX, e.clientY) });
    };
    // Drag from the handle to an activity; or click the handle, then the activity. Escape gives up.
    useEffect(() => {
        if (!linking) { return; }
        const over = (e: PointerEvent) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.adf-stage [data-node]')?.getAttribute('data-node') ?? undefined;
        const move = (e: PointerEvent) => {
            setLinking(l => l && { ...l, to: toStage(e.clientX, e.clientY) });
            const n = over(e);
            setDropOn(n && n !== linking.from ? n : undefined);
        };
        const end = () => { setLinking(undefined); setDropOn(undefined); };
        const up = (e: PointerEvent) => {
            const s0 = linkStart.current;
            linkStart.current = undefined;
            if (s0 && Math.abs(e.clientX - s0.x) + Math.abs(e.clientY - s0.y) < 5) { return; }
            const n = over(e);
            swallow.current = true;
            setTimeout(() => { swallow.current = false; }, 0);
            end();
            if (n && n !== linking.from) { connect(linking.from, n, linking.cond); }
        };
        const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('keydown', key, true);
        return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', key, true); };
    }, [linking?.from, linking?.cond]); // eslint-disable-line react-hooks/exhaustive-deps

    // An activity dragged from the Activities pane: into a container, after a card, or into this scope.
    const placeUnder = (x: number, y: number): { place: Place; mark?: string } => {
        const el = document.elementFromPoint(x, y);
        const cid = el?.closest('[data-cid]')?.getAttribute('data-cid');
        if (cid) { return { place: { container: cid, mode: 'end' }, mark: cid }; }
        const n = el?.closest('[data-node]')?.getAttribute('data-node');
        return n ? { place: { container: scope, mode: 'after', anchor: n }, mark: n } : { place: { container: scope, mode: 'end' } };
    };
    const onDragOver = (e: DragEvent) => {
        if (readOnly || !e.dataTransfer.types.includes(DRAG_TYPE)) { return; }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDropOn(placeUnder(e.clientX, e.clientY).mark);
    };
    const onDrop = (e: DragEvent) => {
        const type = e.dataTransfer.getData(DRAG_TYPE);
        setDropOn(undefined);
        if (readOnly || !type) { return; }
        e.preventDefault();
        void askForActivity(t('adf.askFor', { label: adfLabel(type) }), placeUnder(e.clientX, e.clientY).place);
    };

    const pickAt = (e: ReactMouseEvent, p: Place) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setPicker({ at: { x: r.right + 6, y: r.top }, place: p.container ? p : { ...p, container: scope } });
    };
    const openMenu = (e: ReactMouseEvent) => {
        if (readOnly || (e.target as Element).closest('input, textarea')) { return; }
        e.preventDefault();
        const name = (e.target as Element).closest('[data-node]')?.getAttribute('data-node') ?? undefined;
        if (name && !multi.has(name)) { setMultiRaw(new Set()); onSelect(name); }
        setMenu({ at: { x: e.clientX, y: e.clientY }, name });
    };
    const targets = (name?: string): string[] => (multi.size ? [...multi] : name ? [name] : []);
    const busy = !!s.busy || !!s.autoRun?.running;
    const menuItems = (name?: string): Array<MenuEntry | null> => {
        const names = targets(name);
        if (!names.length) {
            return [
                { label: t('adf.addActivity'), icon: <Plus size={14} />, disabled: cannotAsk(s), onClick: () => setPicker({ at: menu!.at, place: { container: scope, mode: 'end' } }) },
                { label: t('adf.paste'), keys: 'Ctrl+V', icon: <ClipboardPaste size={14} />, disabled: busy, onClick: () => void paste({ container: scope, mode: 'end' }) },
                null,
                { label: t('adf.selectAll'), keys: 'Ctrl+A', disabled: !base.length, onClick: () => { onSelect(undefined); setMultiRaw(new Set(base)); } },
                { label: t('adf.autoAlign'), icon: <AlignHorizontalDistributeCenter size={14} />, disabled: !moved?.size, onClick: align },
            ];
        }
        const off = names.filter(n => isInactive(actions.get(n))).length;
        return [
            { label: t('adf.cut'), keys: 'Ctrl+X', icon: <Scissors size={14} />, disabled: busy || names.length > 1, onClick: () => cutOne(names[0]) },
            { label: t('multi.copy'), keys: 'Ctrl+C', icon: <Copy size={14} />, onClick: () => copy(names) },
            { label: t('adf.paste'), keys: 'Ctrl+V', icon: <ClipboardPaste size={14} />, disabled: busy || names.length > 1, onClick: () => void paste({ container: scope, mode: 'after', anchor: names[0] }) },
            null,
            { label: t('adf.activate'), disabled: busy || !off, onClick: () => void setState(names, true) },
            { label: t('adf.inactivate'), disabled: busy || off === names.length, onClick: () => void setState(names, false) },
            null,
            { label: t('multi.delete'), keys: 'Del', icon: <Trash2 size={14} />, danger: true, disabled: busy, onClick: () => remove(names) },
        ];
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const el = e.target as HTMLElement;
        if (e.defaultPrevented || e.altKey || el.closest('input, textarea, select, [contenteditable="true"]')) { return; }
        const card = el.closest('[data-node]') === el ? el.getAttribute('data-node')! : undefined;
        const names = targets(card ?? selected);
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        const run = (f: () => void) => { e.preventDefault(); f(); };
        if (card && !mod && (e.key === 'Enter' || e.key === ' ')) { run(() => onSelect(card)); return; }
        if (e.key === 'Escape' && (multi.size || linkSel || cut)) { e.stopPropagation(); run(() => { setMultiRaw(new Set()); setLinkSel(undefined); setCut(undefined); cutItem = undefined; }); return; }
        if (mod && k === 'a') { run(() => { onSelect(undefined); setMultiRaw(new Set(base)); }); return; }
        if (mod && k === 'c' && names.length) { run(() => copy(names)); return; }
        if (readOnly || busy) { return; }
        if (e.key === 'Delete' || e.key === 'Backspace') { if (linkSel) { run(() => unlink(linkSel)); } else if (names.length) { run(() => remove(names)); } return; }
        if (mod && k === 'x' && names.length === 1) { run(() => cutOne(names[0])); }
        if (mod && k === 'v') { run(() => void paste(card ? { container: scope, mode: 'after', anchor: card } : { container: scope, mode: 'end' })); }
    };

    const ctx: Ctx = {
        t, s, actions, selected, multi, ghost, readOnly, collapsed, used, dropOn, click, dragCard, startLink, pickAt, clone: n => void clone(n), remove, onCode, openScope,
        linkFrom: linking?.from, cut, items: cid => byContainer.get(cid) ?? [], issuesFor: n => issuesByTarget.get(n) ?? [],
        toggle: n => setCollapsed(c => { const next = new Set(c); if (!next.delete(n)) { next.add(n); } return next; }),
    };

    // ── Links ──
    const same = (a: Link | undefined, b: Link) => !!a && a.from === b.from && a.to === b.to && a.cond === b.cond;
    const leave = useRef<ReturnType<typeof setTimeout>>();
    const hover = (l?: Link) => { if (leave.current) { clearTimeout(leave.current); } if (l) { setLinkHover(l); } else { leave.current = setTimeout(() => setLinkHover(undefined), 250); } };
    const linkEls: ReactNode[] = [];
    const linkTools: ReactNode[] = [];
    for (const l of links) {
        const a = lay.placed.get(l.from);
        const b = lay.placed.get(l.to);
        if (!a || !b) { continue; }
        const p = linkPath({ x: a.x + a.w + HANDLE + 2, y: a.y + slotY(a.h, l.cond) }, { x: b.x - 2, y: b.y + entryY(b.h) });
        const own = !g || (l.from !== g.name && l.to !== g.name);
        const sel = same(linkSel, l);
        const key = `${l.from}|${l.to}|${l.cond}`;
        const title = `${l.from} → ${l.to} · ${said(t, l.cond)}`;
        linkEls.push(
            <g key={key} className={cx('adf-linkg', `c-${l.cond}`, (sel || same(linkHover, l) || (!!selected && (l.from === selected || l.to === selected))) && 'hl', !own && 'ghosted')}>
                <path className="adf-link" d={p.d} markerEnd={`url(#adf-arrow-${l.cond})`} />
                {own && !readOnly && <path className="adf-link-hit" d={p.d} onMouseEnter={() => hover(l)} onMouseLeave={() => hover()} onClick={e => { e.stopPropagation(); onSelect(undefined); setMultiRaw(new Set()); setLinkSel(l); }}><title>{title}</title></path>}
            </g>,
        );
        if (own && !readOnly && (sel || same(linkHover, l))) {
            linkTools.push(
                <div key={key} className="adf-link-tools" data-no-pan style={{ left: p.mid.x, top: p.mid.y }} onMouseEnter={() => hover(l)} onMouseLeave={() => hover()} onClick={e => e.stopPropagation()}>
                    <button type="button" className="adf-link-btn" title={t('canvas.insert.between', { parent: l.from, child: l.to })} aria-label={t('canvas.insert.between', { parent: l.from, child: l.to })} onClick={e => pickAt(e, { container: scope, mode: 'after', anchor: l.from })}><Plus size={13} /></button>
                    {sel && <button type="button" className="adf-link-btn del" title={t('adf.unlink', { title })} aria-label={t('adf.unlink', { title })} onClick={() => unlink(l)}><Trash2 size={12} /></button>}
                </div>,
            );
        }
    }
    const from = linking && lay.placed.get(linking.from);

    const reveal: ViewportReveal | undefined = ghost
        ? { key: `g:${s.pending?.requestId}:${ghost.name}`, selector: ghost.mode === 'update' && ghost.targetAction ? `[data-node="${CSS.escape(ghost.targetAction)}"]` : '.node.ghost' }
        : s.lastAdded ? { key: `a:${s.lastAdded}`, selector: `[data-node="${CSS.escape(s.lastAdded)}"]` } : undefined;
    const crumbs = path.map((cid, i) => {
        if (i === 0) { return wfKey; }
        const [owner, branch] = cid.split('#');
        return branch ? `${owner} · ${branch === 'else' ? t('canvas.false') : branch === 'default' ? t('canvas.default') : branch.replace(/^case:/, '')}`
            : String(actions.get(owner)?.type).toLowerCase() === 'ifcondition' ? `${owner} · ${t('canvas.true')}` : owner;
    });
    const nextHere = s.cursor === scope && !s.insertAt;
    const folders = base.filter(n => panelsOf(n, actions.get(n)).length > 0);
    const allFolded = folders.length > 0 && folders.every(n => collapsed.has(n));
    const w = Math.max(lay.w, 520);
    const h = Math.max(lay.h, 220);

    return (
        <div className={cx('adf-canvas', linking && 'linking')} onContextMenu={openMenu} onKeyDown={onKeyDown} onDragOver={onDragOver} onDragLeave={() => setDropOn(undefined)} onDrop={onDrop}>
            <Viewport t={t} start resetKey={`${wfKey}|${scope}`} focus={focus} reveal={reveal}
                onBackground={() => { if (linking) { return; } setLinkSel(undefined); onSelect(undefined); if (multi.size) { setMultiRaw(new Set()); } }}
                onAddNote={readOnly ? undefined : at => { void call<{ id: string }>('setNote', { x: at.x, y: at.y }).then(r => setNoteEdit(r.id)).catch(e => toast((e as Error).message, 'error')); }}
                overlay={<>
                    <div className="adf-over" data-no-pan>
                        {path.length > 1 && (
                            <nav className="adf-crumbs" aria-label={t('adf.crumbs')}>
                                {crumbs.map((n, i) => (
                                    <span key={i} className="adf-crumb-wrap">
                                        {i > 0 && <ChevronRight size={12} aria-hidden="true" className="flip-rtl" />}
                                        {i === crumbs.length - 1 ? <span className="adf-crumb here" aria-current="page">{n}</span> : <button type="button" className="adf-crumb" onClick={() => setPath(path.slice(0, i + 1))}>{n}</button>}
                                    </span>
                                ))}
                            </nav>
                        )}
                        {!readOnly && !nextHere && !(s.insertAt && base.includes(s.insertAt.anchor ?? '')) && (
                            <button type="button" className="adf-chip" onClick={() => void act('setCursor', { container: scope })} title={t('canvas.addHereTitle')}><Plus size={12} />{t('canvas.addHere')}</button>
                        )}
                        {ghost?.kind === 'trigger' && (
                            <div className="adf-trigger-ghost" title={t('canvas.ghostTitle')}>
                                <Sparkles size={13} /><span>{t('canvas.trigger')}: <b dir="ltr">{ghost.name}</b></span>
                                <button type="button" className="adf-tool ok" title={t('canvas.accept')} aria-label={t('canvas.accept')} onClick={() => void act('accept', { index: 0 })}><Check size={14} /></button>
                                <button type="button" className="adf-tool" title={t('canvas.dismiss')} aria-label={t('canvas.dismiss')} onClick={() => void act('dismiss')}><X size={14} /></button>
                            </div>
                        )}
                        {linking && <div className="adf-chip on" role="status">{t('adf.linkTo', { cond: said(t, linking.cond), name: linking.from })}</div>}
                    </div>
                    {multi.size > 0 && (
                        <div className="multi-bar" role="toolbar" aria-label={t('multi.label')} data-no-pan>
                            <span className="multi-count">{t('multi.selected', { n: multi.size })}</span>
                            <button type="button" className="btn sm ghost" onClick={() => copy([...multi])} title={`${t('multi.copy')} (Ctrl+C)`}><Copy size={13} />{t('multi.copy')}</button>
                            {!readOnly && <button type="button" className="btn sm ghost danger" onClick={() => remove([...multi])} title={`${t('multi.delete')} (Delete)`}><Trash2 size={13} />{t('multi.delete')}</button>}
                            <button type="button" className="btn sm ghost icon" onClick={() => setMultiRaw(new Set())} aria-label={t('multi.clear')} title={`${t('multi.clear')} (Esc)`}><X size={13} /></button>
                        </div>
                    )}
                </>}
                lead={onSearch ? <button type="button" className="d-ctl" onClick={onSearch} aria-label={t('canvas.search')} title={t('canvas.search')}><Search size={14} /></button> : undefined}
                controls={<>
                    {!readOnly && <button type="button" className="d-ctl" onClick={align} aria-label={t('adf.autoAlign')} title={t('adf.autoAlign')}><AlignHorizontalDistributeCenter size={14} /></button>}
                    {folders.length > 0 && <button type="button" className="d-ctl" onClick={() => setCollapsed(allFolded ? new Set() : new Set(folders))} aria-label={t(allFolded ? 'canvas.expandAll' : 'canvas.collapseAll')} title={t(allFolded ? 'canvas.expandAll' : 'canvas.collapseAll')}>{allFolded ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}</button>}
                </>}>
                <div ref={stage} className="adf-stage" dir="ltr" style={{ width: w, height: h }}>
                    <svg className="adf-links" width={w} height={h} aria-hidden="true">
                        <defs>
                            {CONDITIONS.map(c => (
                                <marker key={c} id={`adf-arrow-${c}`} className={`c-${c}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0.5 L9 5 L0 9.5 Z" /></marker>
                            ))}
                        </defs>
                        {linkEls}
                        {linking && from && <path className={`adf-link drawing c-${linking.cond}`} d={`M${from.x + from.w + HANDLE + 2} ${from.y + slotY(from.h, linking.cond)} L${linking.to.x} ${linking.to.y}`} markerEnd={`url(#adf-arrow-${linking.cond})`} />}
                    </svg>
                    {order.map(n => {
                        const at = lay.placed.get(n);
                        const a = actions.get(n);
                        return !at ? null : g && n === g.name ? <GhostCard key={n} rec={g} at={at} t={t} /> : a ? <ActivityCard key={n} name={n} a={a} at={at} ctx={ctx} /> : null;
                    })}
                    {linkTools}
                    {order.length === 0 && (
                        <div className="adf-empty">
                            <div className="adf-empty-title" dir="auto">{scope === '$root' ? t('adf.emptyPipeline') : t('adf.emptyScope')}</div>
                            <div className="adf-empty-hint" dir="auto">{t('adf.emptyHint')}</div>
                        </div>
                    )}
                </div>
                {!readOnly && scope === '$root' && <NotesLayer s={s} editId={noteEdit} />}
            </Viewport>
            {menu && <ContextMenu at={menu.at} label={menu.name ?? t('canvas.designer')} items={menuItems(menu.name)} onClose={() => setMenu(undefined)} />}
            {picker && (
                <ActivityPicker s={s} at={picker.at} place={picker.place} onPlace={place => setPicker({ ...picker, place })} onClose={() => setPicker(undefined)} onPaste={p => void paste(p)}
                    onAddJson={onAddJson && (p => { void aim(p).then(ok => { if (ok) { onAddJson(p.container); } }); })} />
            )}
        </div>
    );
}
