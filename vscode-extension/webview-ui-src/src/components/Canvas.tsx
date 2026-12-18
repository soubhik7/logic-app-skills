/**
 * The workflow designer, drawn after the Azure Logic Apps designer (LogicAppsUX): cards with the
 * operation's brand colour, scopes as coloured header cards over a graph container (collapsible),
 * True/False and case cards, arrowed connectors (dashed, with run-after lights, when a step runs on
 * a failure), fork/join bars for parallel branches and a "+" where the next step goes — on a
 * pan & zoom stage with controls and a minimap (Viewport).
 */
import { Fragment, useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Sparkles, Plus, Trash2, Zap, Check, X, Split, Braces, ChevronDown, ChevronUp, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import type { SessionView, JsonObj, Recommendation, IssueView } from '@shared/types';
import { act } from '../api';
import { typeIcon, typeBrand, cx, FluentIcon, connectionOf, isSecureInOut, hasStaticResult } from '../util';
import type { FluentId } from '../icons/logicapps';
import { useT, type T, type Key } from '../i18n';
import { Viewport, type ViewportFocus, type ViewportReveal } from './Viewport';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const CONTAINER_TYPES = new Set(['scope', 'foreach', 'until', 'if', 'switch']);
const TERMINAL = new Set(['response', 'terminate']);
/** Run-after lights, in the order the Logic Apps designer shows them. */
const LIGHTS = ['SUCCEEDED', 'TIMEDOUT', 'SKIPPED', 'FAILED'] as const;
/** Collapsed scopes per workflow, kept while the webview lives (the build view remounts on every visit). */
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
const onSuccess = (v: unknown) => Array.isArray(v) && v.map(x => String(x).toUpperCase()).includes('SUCCEEDED');

/** runAfter entries that are not plain SUCCEEDED, e.g. "Try: FAILED, TIMEDOUT". */
function nonSuccessRunAfter(a: Obj): string | undefined {
    const parts = nonSuccess(a).map(([k, st]) => `${k}: ${st.join(', ')}`);
    return parts.length ? parts.join(' · ') : undefined;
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
        if (e.key === 'Delete') { e.preventDefault(); void act('removeStep', { name }); ctx.onSelect(undefined); }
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
 * The designer's card-footer badges, in its order: Testing (static results on), Description,
 * Connection (or "Connection required"), Secure inputs or outputs. Scope header cards show the
 * description only, as there.
 */
function cardBadges(t: T, a: Obj, scope: boolean): Badge[] {
    const out: Badge[] = [];
    if (!scope && hasStaticResult(a)) { out.push({ key: 'testing', icon: 'beaker', title: t('badge.testing'), content: t('badge.testingTip'), active: true }); }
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

/** A connector down to the next card: arrow-capped, dashed with run-after lights when it runs on a failure. */
function Edge({ ctx, from, to, ra, arrow = true }: { ctx: Ctx; from?: string; to?: string; ra?: [string, string[]]; arrow?: boolean }) {
    const hl = !!ctx.selected && (ctx.selected === from || ctx.selected === to);
    return (
        <div className={cx('edge', !arrow && 'plain', ra && 'dashed', hl && 'hl')}>
            {arrow && <Cap />}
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
        <div data-node={name} role="group" tabIndex={0} aria-label={`${kind === 'trigger' ? `${t('canvas.trigger')}: ` : ''}${name} (${type})`}
            className={cx('node', kind === 'trigger' && 'trigger', selected && 'selected', ctx.s.lastAdded === name && 'new', errors > 0 && 'has-error', updating && 'updating')}
            style={brandStyle(typeBrand(type, a))}
            onClick={e => { e.stopPropagation(); ctx.onSelect(selected ? undefined : name); }}
            onKeyDown={cardKeys(ctx, name)}
            title={step?.rationale || undefined}>
            <div className="node-main">
                <div className="node-icon">{typeIcon(type, 14, a)}</div>
                <div className="node-title" dir="ltr">{breakable(name)}</div>
                <button className="node-del" title={t('canvas.remove', { name })} aria-label={t('canvas.remove', { name })}
                    onClick={e => { e.stopPropagation(); void act('removeStep', { name }); ctx.onSelect(undefined); }}><Trash2 size={13} /></button>
            </div>
            <div className="node-type">
                <span>{kind === 'trigger' ? `${t('canvas.trigger')} · ` : ''}{type}{a.kind ? ` (${String(a.kind)})` : ''}</span>
                {step?.catalogId && <span className="mono node-cat" dir="ltr">{step.catalogId}</span>}
            </div>
            {(ra || todos > 0 || errors > 0 || updating || badges.length > 0) && (
                <div className="node-badges">
                    {ra && <span className="ra-tag" dir="ltr">{t('canvas.after', { x: ra })}</span>}
                    {todos > 0 && <span className="todo-tag">{t('canvas.todo', { n: todos })}</span>}
                    {errors > 0 && <span className="ra-tag">{t('canvas.errors', { n: errors })}</span>}
                    {updating && <span className="pill accent">{t('canvas.willUpdate')}</span>}
                    {badges.length > 0 && <BadgeIcons name={name} badges={badges} />}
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
            <div className="node-type"><Sparkles size={11} />{t('canvas.recommended')} · {type}</div>
        </div>
    );
}

/** End of a container: a stub and the "+" that puts the next recommended step here (and add-from-JSON). */
function Leaf({ cid, ctx }: { cid: string; ctx: Ctx }) {
    const t = ctx.t;
    const active = ctx.s.cursor === cid;
    return (
        <div className={cx('leaf', active && 'active')}>
            <div className="edge plain stub" />
            <div className="slot-row">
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
            </div>
        </div>
    );
}

const LaneIn = () => <div className="lane-in"><Cap /></div>;

/** Where the ghost goes in this container's order: index to render it BEFORE (order.length = end). */
function ghostIndex(order: string[], rec: Recommendation, actions: Map<string, Obj>): number {
    const after = rec.runAfter ? Object.keys(rec.runAfter)[0] : undefined;
    if (after && order.includes(after)) { return order.indexOf(after) + 1; }
    const last = order[order.length - 1];
    if (last && TERMINAL.has(String(actions.get(last)?.type ?? '').toLowerCase())) { return order.length - 1; }
    return order.length;
}

type Block = { kind: 'node'; name: string } | { kind: 'par'; lanes: Block[][] };

const firstName = (b: Block): string => (b.kind === 'node' ? b.name : firstName(b.lanes[0][0]));
const lastNode = (blocks: Block[]): string | undefined => { const b = blocks[blocks.length - 1]; return b?.kind === 'node' ? b.name : undefined; };

/**
 * Series-parallel layout of one container over its success edges: a chain renders as a column,
 * a fan-out as side-by-side lanes that close at their join (pattern P1). Actions that only run on
 * failure (a Catch scope) follow in order. Undefined when the graph is not series-parallel —
 * the caller then falls back to a plain list.
 */
function layout(order: string[], get: (n: string) => Obj | undefined): { blocks: Block[]; rest: string[] } | undefined {
    const inSet = new Set(order);
    const preds = new Map(order.map(n => [n, Object.entries(runAfterOf(get(n))).filter(([p, v]) => inSet.has(p) && onSuccess(v)).map(([p]) => p)]));
    const anyPreds = new Map(order.map(n => [n, Object.keys(runAfterOf(get(n))).filter(p => inSet.has(p))]));
    const succs = new Map(order.map(n => [n, order.filter(m => preds.get(m)!.includes(n))]));
    const placed = new Set<string>();
    let ok = true;
    const chain = (start: string): { blocks: Block[]; join?: string } => {
        const blocks: Block[] = [];
        let cur: string | undefined = start;
        while (cur && ok) {
            if (placed.has(cur)) { ok = false; break; }
            blocks.push({ kind: 'node', name: cur });
            placed.add(cur);
            const s: string[] = succs.get(cur)!;
            if (s.length === 0) { return { blocks }; }
            if (s.length === 1) {
                if (preds.get(s[0])!.length > 1) { return { blocks, join: s[0] }; }
                cur = s[0];
                continue;
            }
            const f = fork(s);
            if (!f) { ok = false; break; }
            blocks.push(f.block);
            if (!f.join) { return { blocks }; }
            if (!preds.get(f.join)!.every(p => placed.has(p))) { return { blocks, join: f.join }; }
            cur = f.join;
        }
        return { blocks };
    };
    const fork = (starts: string[]): { block: Block; join?: string } | undefined => {
        const lanes = starts.map(chain);
        const joins = [...new Set(lanes.map(l => l.join).filter((x): x is string => !!x))];
        if (!ok || joins.length > 1) { return undefined; }
        return { block: { kind: 'par', lanes: lanes.map(l => l.blocks) }, join: joins[0] };
    };
    // Roots: no predecessor at all in this container (actions that only follow a failure are not roots).
    const roots = order.filter(n => anyPreds.get(n)!.length === 0);
    let blocks: Block[] = [];
    if (roots.length === 1) {
        const c = chain(roots[0]);
        blocks = c.blocks;
        if (c.join && ok) { const rest = chain(c.join); blocks.push(...rest.blocks); }
    } else if (roots.length > 1) {
        const f = fork(roots);
        if (!f) { return undefined; }
        blocks = [f.block];
        if (f.join && ok) { blocks.push(...chain(f.join).blocks); }
    }
    if (!ok) { return undefined; }
    return { blocks, rest: order.filter(n => !placed.has(n)) };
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
    const base = ctx.order(cid);
    const g = ctx.ghost && ctx.ghost.kind === 'action' && ctx.ghost.mode === 'add' && ctx.ghost.container === cid ? ctx.ghost : undefined;
    const wiring = g?.previewWiring;
    const get = (n: string): Obj | undefined => {
        if (g && n === g.name) { return { ...g.definition, runAfter: wiring?.[n] ?? {} }; }
        const a = ctx.actions.get(n);
        return a && wiring?.[n] ? { ...a, runAfter: wiring[n] } : a;
    };
    const order = g && wiring ? withGhost(base, g.name, get) : base;
    const lay = layout(order, get);

    const renderNode = (name: string): ReactNode => {
        if (g && name === g.name) { return <GhostNode rec={g} t={ctx.t} />; }
        const a = ctx.actions.get(name);
        if (!a) { return null; }
        return CONTAINER_TYPES.has(String(a.type ?? '').toLowerCase()) ? <ContainerBlock name={name} a={a} ctx={ctx} /> : <NodeCard name={name} a={a} ctx={ctx} />;
    };
    /** The edge into `name`; its run-after lights describe the step it comes from (or the first failure path). */
    const edgeInto = (name: string, from: string | undefined): ReactNode => {
        const ns = nonSuccess(get(name));
        return <Edge key={`→${name}`} ctx={ctx} from={from} to={name} ra={ns.find(([src]) => src === from) ?? ns[0]} />;
    };
    const render = (blocks: Block[], from: string | undefined, inLane: boolean): ReactNode[] => {
        const out: ReactNode[] = [];
        let prev = from;
        blocks.forEach((b, i) => {
            const lanePlaced = i === 0 && inLane; // the lane's own connector leads into its first block
            if (b.kind === 'node') {
                if (!lanePlaced) { out.push(edgeInto(b.name, prev)); }
                out.push(<Fragment key={b.name}>{renderNode(b.name)}</Fragment>);
                prev = b.name;
                return;
            }
            const key = firstName(b);
            if (!lanePlaced) { out.push(<Edge key={`⑂${key}`} ctx={ctx} from={prev} arrow={false} />); }
            out.push(
                <div key={`par:${key}`} className="par" role="group" aria-label={ctx.t('canvas.parallel', { n: b.lanes.length })}>
                    <div className="par-label"><Split size={11} />{ctx.t('canvas.parallel', { n: b.lanes.length })}</div>
                    <div className="lanes">
                        {b.lanes.map((lane, li) => (
                            <div key={li} className="lane par-lane">
                                <LaneIn />
                                {render(lane, undefined, true)}
                                <div className="lane-out" />
                            </div>
                        ))}
                    </div>
                </div>,
            );
            prev = undefined;
        });
        return out;
    };

    let items: ReactNode[];
    if (lay && (!g || wiring)) {
        items = render(lay.blocks, lead, false);
        let prev = lay.blocks.length ? lastNode(lay.blocks) : lead;
        for (const name of lay.rest) {
            items.push(edgeInto(name, prev), <Fragment key={name}>{renderNode(name)}</Fragment>);
            prev = name;
        }
    } else {
        // Not series-parallel (or an older preview): a plain list in execution order.
        const gi = g ? ghostIndex(base, g, ctx.actions) : -1;
        items = [];
        let prev = lead;
        const push = (name: string, node: ReactNode) => { items.push(edgeInto(name, prev), <Fragment key={name}>{node}</Fragment>); prev = name; };
        base.forEach((name, i) => {
            if (i === gi) { push(g!.name, <GhostNode rec={g!} t={ctx.t} />); }
            push(name, renderNode(name));
        });
        if (g && gi >= base.length) { push(g.name, <GhostNode rec={g} t={ctx.t} />); }
    }
    return (
        <>
            {items}
            <Leaf cid={cid} ctx={ctx} />
        </>
    );
}

/** If / Switch: the header forks into one card per branch, each over its own graph container. */
function Branches({ ctx, from, brand, items }: { ctx: Ctx; from: string; brand: string; items: Array<{ cid: string; label: string; icon?: ReactNode; tone?: 't' | 'f'; select?: string }> }) {
    return (
        <>
            <Edge ctx={ctx} from={from} arrow={false} />
            <div className="lanes">
                {items.map(b => (
                    <div key={b.cid} className="lane branch">
                        <LaneIn />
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
    } else if (lt === 'if') {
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
        <div className={cx('cont', `cont-${lt}`, cursorInside && 'cursor-here', collapsed && 'collapsed')} style={brandStyle(brand)}>
            <div data-node={name} role="group" tabIndex={0} aria-label={`${name} (${type})`}
                className={cx('cont-head', selected && 'selected', ctx.s.lastAdded === name && 'new', errors > 0 && 'has-error')}
                onClick={e => { e.stopPropagation(); ctx.onSelect(selected ? undefined : name); }}
                onKeyDown={cardKeys(ctx, name)}
                title={step?.rationale || undefined}>
                <div className="cont-head-main">
                    <div className="node-icon">{typeIcon(type, 14, a)}</div>
                    <div className="cont-title">
                        <div className="node-title" dir="ltr">{breakable(name)}</div>
                        <div className="cont-sub" dir="ltr">{type}{lt === 'foreach' && a.foreach ? ` · ${String(a.foreach).slice(0, 48)}` : ''}</div>
                    </div>
                    <button className="node-del" title={t('canvas.removeScope', { name })} aria-label={t('canvas.removeScope', { name })}
                        onClick={e => { e.stopPropagation(); void act('removeStep', { name }); ctx.onSelect(undefined); }}><Trash2 size={13} /></button>
                    <button className="cont-toggle" aria-expanded={!collapsed} title={toggleLabel} aria-label={toggleLabel}
                        onClick={e => { e.stopPropagation(); ctx.toggle(name); }}>{collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
                </div>
                {scopeBadges.length > 0 && <div className="cont-foot"><BadgeIcons name={name} badges={scopeBadges} /></div>}
                {(step?.catalogId || ra || errors > 0) && (
                    <div className="node-badges">
                        {step?.catalogId && <span className="pill mono tiny" dir="ltr">{step.catalogId}</span>}
                        {ra && <span className="ra-tag" dir="ltr">{t('canvas.after', { x: ra })}</span>}
                        {errors > 0 && <span className="ra-tag">{t('canvas.errors', { n: errors })}</span>}
                    </div>
                )}
            </div>
            {body}
        </div>
    );
}

export function Canvas({ s, selected, onSelect, onAddJson, focus }: { s: SessionView; selected?: string; onSelect: (n?: string) => void; onAddJson?: (containerId: string) => void; focus?: ViewportFocus }) {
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
    const wfKey = s.settings.workflowName || 'workflow';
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

    const ctx: Ctx = {
        t, s, actions, selected, onSelect, ghost, onAddJson, collapsed,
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
        <Viewport t={t} resetKey={wfKey} focus={focus} reveal={reveal} onBackground={() => onSelect(undefined)}
            controls={scopes.length > 0 && (
                <button className="d-ctl" onClick={() => setCollapsed(anyOpen ? new Set(scopes) : new Set())} aria-label={allLabel} title={allLabel}>
                    {anyOpen ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
                </button>
            )}>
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
        </Viewport>
    );
}
