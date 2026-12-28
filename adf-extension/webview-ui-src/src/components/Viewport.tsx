/**
 * The canvas's pan & zoom stage: drag the canvas or scroll to move it, Ctrl/⌘ + scroll to zoom at the
 * pointer, arrow keys and + / − when the canvas has focus. The ADF Studio canvas (`start`) has its controls
 * in a column at the top right — search, zoom in, a slider, zoom out, fit and the caller's own.
 * Plain DOM and a CSS transform — no graph library.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Plus, Minus, Maximize, Map as MapIcon, StickyNote } from 'lucide-react';
import type { T } from '../i18n';
import { cx } from '../util';

export interface ViewportFocus { name: string; tick: number }
/** Bring `selector` into view whenever `key` changes (a step just added, the next recommendation). */
export interface ViewportReveal { key: string; selector: string }
interface View { x: number; y: number; z: number }
interface Box { x: number; y: number; w: number; h: number }

const MIN_Z = 0.05;   // as the designer's DESIGNER_MIN_ZOOM, so a long workflow still fits
const MAX_Z = 2;
const STEP = 1.2;
const PAD = 24;
/** The strip at the end of the ADF Studio canvas its controls float over. */
const TOOLS = 44;
/** Part of the drawing that always stays on screen, however far it is dragged. */
const KEEP = 64;
const clampZ = (z: number) => Math.min(MAX_Z, Math.max(MIN_Z, z));
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Minimap on or off, kept while the webview lives (the build view remounts on every visit). */
let minimapOn = false;

/** Position and size of `el` in the drawing's own (unzoomed) coordinates — independent of any transform. */
export function layoutBox(el: HTMLElement, root: HTMLElement): Box | undefined {
    let x = 0;
    let y = 0;
    let e: HTMLElement | null = el;
    while (e && e !== root) {
        x += e.offsetLeft;
        y += e.offsetTop;
        const p = e.offsetParent as HTMLElement | null;
        if (p && p !== root) { x += p.clientLeft; y += p.clientTop; }
        e = p;
    }
    return e === root ? { x, y, w: el.offsetWidth, h: el.offsetHeight } : undefined;
}

export function Viewport({ t, resetKey, start, focus, reveal, onBackground, onAddNote, controls, lead, overlay, children }: {
    t: T;
    /** A new value (another workflow on the canvas) starts again from the top-centred view. */
    resetKey: string;
    /** The drawing reads from left to right (the ADF Studio view): begin at its first card, below the breadcrumb, at a size that reads. */
    start?: boolean;
    /** Centre this node and flash it (judge findings, steps added from JSON). */
    focus?: ViewportFocus;
    reveal?: ViewportReveal;
    /** A click on the empty canvas. */
    onBackground: () => void;
    /** Adds a sticky note; called with the drawing's own coordinates of a spot in the middle of what is on screen. */
    onAddNote?: (at: { x: number; y: number }) => void;
    /** Extra control buttons, between "fit" and "minimap". */
    controls?: ReactNode;
    /** The first control button, above "zoom in". */
    lead?: ReactNode;
    /** Drawn over the canvas, not zoomed (a selection bar). */
    overlay?: ReactNode;
    children: ReactNode;
}) {
    const stageRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const [view, setViewState] = useState<View>({ x: 0, y: PAD, z: 1 });
    const viewRef = useRef(view);
    const [smooth, setSmooth] = useState(false);
    const [panning, setPanning] = useState(false);
    const [minimap, setMinimap] = useState(minimapOn);
    const [stage, setStage] = useState({ w: 0, h: 0 });
    /** The user (or a reveal) moved the view: stop re-centring it when the drawing changes size. */
    const moved = useRef(false);

    const metrics = useCallback(() => {
        const st = stageRef.current;
        const c = contentRef.current;
        return st && c && st.clientWidth > 0 ? { sw: st.clientWidth, sh: st.clientHeight, cw: c.offsetWidth, ch: c.offsetHeight } : undefined;
    }, []);

    const apply = useCallback((v: View, animate = false) => {
        const m = metrics();
        let { x, y } = v;
        if (m) {
            const minX = KEEP - m.cw * v.z;
            const maxX = m.sw - KEEP;
            const minY = KEEP - m.ch * v.z;
            const maxY = m.sh - KEEP;
            if (minX < maxX) { x = Math.min(maxX, Math.max(minX, x)); }
            if (minY < maxY) { y = Math.min(maxY, Math.max(minY, y)); }
        }
        const next = { x, y, z: v.z };
        viewRef.current = next;
        setSmooth(animate && !reducedMotion());
        setViewState(next);
    }, [metrics]);

    /** Top-centred at 100 % — smaller (down to 50 %) when the drawing is wider than the canvas. */
    const home = useCallback(() => {
        const m = metrics();
        if (!m) { return; }
        if (start) {
            const z = clampZ(Math.min(1, Math.max(0.8, (m.sw - 2 * PAD - TOOLS) / Math.max(1, m.cw))));
            // The pipeline runs left to right in every language; right to left, the controls are on the left.
            apply({ x: getComputedStyle(stageRef.current!).direction === 'rtl' ? TOOLS : 0, y: PAD, z });
            return;
        }
        const z = clampZ(Math.min(1, Math.max(0.5, (m.sw - 2 * PAD) / Math.max(1, m.cw))));
        apply({ x: (m.sw - m.cw * z) / 2, y: PAD, z });
    }, [metrics, apply, start]);

    const fit = () => {
        const m = metrics();
        if (!m) { return; }
        const strip = start ? TOOLS : 0;
        const z = clampZ(Math.min(1, (m.sw - strip - 2 * PAD) / Math.max(1, m.cw), (m.sh - 2 * PAD) / Math.max(1, m.ch)));
        moved.current = true;
        apply({ x: (m.sw - strip - m.cw * z) / 2 + (getComputedStyle(stageRef.current!).direction === 'rtl' ? strip : 0), y: Math.max(PAD, (m.sh - m.ch * z) / 2), z }, true);
    };

    const zoomAt = useCallback((factor: number, px: number, py: number, animate = false) => {
        const v = viewRef.current;
        const z = clampZ(v.z * factor);
        if (z === v.z) { return; }
        moved.current = true;
        apply({ x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z, z }, animate);
    }, [apply]);
    const zoomCentre = (factor: number) => {
        const m = metrics();
        if (m) { zoomAt(factor, m.sw / 2, m.sh / 2, true); }
    };

    const centreOn = useCallback((cx0: number, cy0: number, animate: boolean) => {
        const m = metrics();
        if (!m) { return; }
        const z = viewRef.current.z;
        moved.current = true;
        apply({ x: m.sw / 2 - cx0 * z, y: m.sh / 2 - cy0 * z, z }, animate);
    }, [apply, metrics]);

    // Another workflow: start from the top again.
    useLayoutEffect(() => { moved.current = false; home(); }, [resetKey, home]);

    // Follow size changes of the canvas and of the drawing (steps added, scopes collapsed).
    useEffect(() => {
        const st = stageRef.current;
        const c = contentRef.current;
        if (!st || !c || typeof ResizeObserver === 'undefined') { return; }
        const ro = new ResizeObserver(() => {
            if (moved.current) { apply(viewRef.current); } else { home(); }
            setStage(s => (s.w === st.clientWidth && s.h === st.clientHeight ? s : { w: st.clientWidth, h: st.clientHeight }));
        });
        ro.observe(st);
        ro.observe(c);
        return () => ro.disconnect();
    }, [apply, home]);

    // Scroll pans, Ctrl/⌘ + scroll (and a trackpad pinch) zooms at the pointer. Not passive: the page must not scroll.
    useEffect(() => {
        const st = stageRef.current;
        if (!st) { return; }
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? st.clientHeight : 1;
            if (e.ctrlKey || e.metaKey) {
                const r = st.getBoundingClientRect();
                zoomAt(Math.exp(-e.deltaY * k * 0.002), e.clientX - r.left, e.clientY - r.top);
                return;
            }
            const sideways = e.shiftKey && !e.deltaX;
            const v = viewRef.current;
            moved.current = true;
            apply({ ...v, x: v.x - (sideways ? e.deltaY : e.deltaX) * k, y: v.y - (sideways ? 0 : e.deltaY) * k });
        };
        st.addEventListener('wheel', onWheel, { passive: false });
        return () => st.removeEventListener('wheel', onWheel);
    }, [apply, zoomAt]);

    // Drag anywhere (cards included, like the Logic Apps designer) to pan; a drag is not a click.
    const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; on: boolean }>();
    const swallowClick = useRef(false);
    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 && e.button !== 1) { return; }
        if ((e.target as Element).closest('button, a, input, textarea, select, [data-no-pan]')) { return; }
        if (e.button === 1) { e.preventDefault(); }
        drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y, on: false };
    };
    const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) { return; }
        const dx = e.clientX - d.sx;
        const dy = e.clientY - d.sy;
        if (!d.on) {
            if (Math.abs(dx) + Math.abs(dy) < 5) { return; }
            d.on = true;
            moved.current = true;
            setPanning(true);
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        }
        apply({ ...viewRef.current, x: d.vx + dx, y: d.vy + dy });
    };
    const endDrag = (e: PointerEvent<HTMLDivElement>) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) { return; }
        drag.current = undefined;
        if (d.on) {
            setPanning(false);
            swallowClick.current = true;
            setTimeout(() => { swallowClick.current = false; }, 0);
        }
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) { return; }
        const v = viewRef.current;
        const pan = (dx: number, dy: number) => { e.preventDefault(); moved.current = true; apply({ ...v, x: v.x + dx, y: v.y + dy }, true); };
        switch (e.key) {
            case 'ArrowLeft': pan(60, 0); break;
            case 'ArrowRight': pan(-60, 0); break;
            case 'ArrowUp': pan(0, 60); break;
            case 'ArrowDown': pan(0, -60); break;
            case '+': case '=': e.preventDefault(); zoomCentre(STEP); break;
            case '-': e.preventDefault(); zoomCentre(1 / STEP); break;
            case '0': e.preventDefault(); zoomCentre(1 / v.z); break;
        }
    };

    // Focus: centre the node (it may render a frame later) and flash it.
    useEffect(() => {
        if (!focus) { return; }
        let frame = 0;
        let tries = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const find = () => {
            const c = contentRef.current;
            const el = c?.querySelector<HTMLElement>(`[data-node="${CSS.escape(focus.name)}"]`);
            const b = el && c ? layoutBox(el, c) : undefined;
            if (!el || !b) { if (++tries < 30) { frame = requestAnimationFrame(find); } return; }
            centreOn(b.x + b.w / 2, b.y + b.h / 2, true);
            el.classList.remove('flash');
            void el.offsetWidth;
            el.classList.add('flash');
            timer = setTimeout(() => el.classList.remove('flash'), 1800);
        };
        find();
        return () => { cancelAnimationFrame(frame); if (timer) { clearTimeout(timer); } };
    }, [focus, centreOn]);

    // Reveal: move just enough to show the element, if it is (partly) off screen.
    useEffect(() => {
        if (!reveal) { return; }
        const frame = requestAnimationFrame(() => {
            const c = contentRef.current;
            const m = metrics();
            const el = c?.querySelector<HTMLElement>(reveal.selector);
            const b = el && c ? layoutBox(el, c) : undefined;
            if (!m || !b) { return; }
            const v = viewRef.current;
            const left = v.x + b.x * v.z;
            const top = v.y + b.y * v.z;
            const right = left + b.w * v.z;
            const bottom = top + b.h * v.z;
            let dx = 0;
            let dy = 0;
            if (bottom > m.sh - 2 * PAD) { dy = m.sh - 2 * PAD - bottom; }
            if (top + dy < PAD) { dy = PAD - top; }
            // The controls float over the end of the canvas: nothing is shown under them.
            const [atLeft, atRight] = !start ? [0, 0] : getComputedStyle(stageRef.current!).direction === 'rtl' ? [TOOLS, 0] : [0, TOOLS];
            if (right > m.sw - PAD - atRight) { dx = m.sw - PAD - atRight - right; }
            if (left + dx < PAD + atLeft) { dx = PAD + atLeft - left; }
            if (dx || dy) { moved.current = true; apply({ ...v, x: v.x + dx, y: v.y + dy }, true); }
        });
        return () => cancelAnimationFrame(frame);
        // Only a new key moves the view; the selector and the drawing change with every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reveal?.key]);

    const pct = Math.round(view.z * 100);
    return (
        <div className="designer">
            <div ref={stageRef} className={cx('d-stage', panning && 'panning', smooth && 'smooth')} tabIndex={0} role="region" aria-label={t('canvas.designer')}
                style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${18 * view.z}px ${18 * view.z}px` }}
                onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
                onClickCapture={e => { if (swallowClick.current) { swallowClick.current = false; e.stopPropagation(); e.preventDefault(); } }}
                onClick={onBackground} onKeyDown={onKeyDown}>
                <div ref={contentRef} className="d-content" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
                    {children}
                </div>
            </div>
            {overlay}
            <div className={cx('d-tools', start && 'studio')} data-no-pan>
                <div className="d-controls" role="toolbar" aria-orientation="vertical" aria-label={t('canvas.controls')}>
                    {lead}
                    <button className="d-ctl" onClick={() => zoomCentre(STEP)} disabled={view.z >= MAX_Z} aria-label={t('canvas.zoomIn')} title={t('canvas.zoomIn')}><Plus size={15} /></button>
                    {start && (
                        <input className="d-slider" type="range" min={10} max={200} step={5} value={Math.max(10, pct)} aria-label={t('adf.zoom')} title={`${pct}%`}
                            onChange={e => zoomCentre(Number(e.target.value) / 100 / viewRef.current.z)} />
                    )}
                    <button className="d-ctl" onClick={() => zoomCentre(1 / STEP)} disabled={view.z <= MIN_Z} aria-label={t('canvas.zoomOut')} title={t('canvas.zoomOut')}><Minus size={15} /></button>
                    <button className="d-ctl d-zoom" onClick={() => zoomCentre(1 / view.z)} aria-label={t('canvas.zoomReset', { n: pct })} title={t('canvas.zoomReset', { n: pct })}>{pct}%</button>
                    <button className="d-ctl" onClick={fit} aria-label={t('canvas.fit')} title={t('canvas.fit')}><Maximize size={14} /></button>
                    {controls}
                    {onAddNote && (
                        <button className="d-ctl" aria-label={t('note.add')} title={t('note.add')}
                            onClick={() => {
                                const m = metrics();
                                const v = viewRef.current;
                                if (!m) { return; }
                                onAddNote({ x: Math.round((m.sw / 2 - v.x) / v.z - 100), y: Math.round((m.sh / 2 - v.y) / v.z - 70) });
                            }}><StickyNote size={15} /></button>
                    )}
                    <button className={cx('d-ctl', minimap && 'on')} aria-pressed={minimap} onClick={() => { minimapOn = !minimap; setMinimap(!minimap); }}
                        aria-label={t('canvas.minimap')} title={t('canvas.minimap')}><MapIcon size={15} /></button>
                </div>
                {minimap && <Minimap t={t} content={contentRef.current} view={view} stage={stage} onCentre={(x, y) => centreOn(x, y, false)} />}
            </div>
        </div>
    );
}

interface MiniItem extends Box { kind: 'box' | 'head' | 'node' | 'ghost'; brand: string }

function measure(root: HTMLElement): MiniItem[] {
    const out: MiniItem[] = [];
    root.querySelectorAll<HTMLElement>('.cont:not(.collapsed), .branch-box, .node, .cont-head, .collapsed-card').forEach(el => {
        const b = layoutBox(el, root);
        if (!b) { return; }
        const kind = el.classList.contains('cont') || el.classList.contains('branch-box') ? 'box'
            : el.classList.contains('cont-head') ? 'head' : el.classList.contains('ghost') ? 'ghost' : 'node';
        out.push({ ...b, kind, brand: el.style.getPropertyValue('--brand') || el.parentElement?.style.getPropertyValue('--brand') || '' });
    });
    return out;
}

/** Overview of the whole drawing with the visible part framed; click or drag it to move the view. */
function Minimap({ t, content, view, stage, onCentre }: { t: T; content: HTMLDivElement | null; view: View; stage: { w: number; h: number }; onCentre: (x: number, y: number) => void }) {
    const [items, setItems] = useState<MiniItem[]>([]);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const sig = useRef('');
    const frozen = useRef<Box>();
    // Re-measured on every render (cheap); state only changes when the drawing did.
    useLayoutEffect(() => {
        if (!content) { return; }
        const next = measure(content);
        const s = `${content.offsetWidth}x${content.offsetHeight}|${next.map(i => `${i.kind}${i.x},${i.y},${i.w},${i.h}${i.brand}`).join(';')}`;
        if (s !== sig.current) { sig.current = s; setItems(next); setSize({ w: content.offsetWidth, h: content.offsetHeight }); }
    });
    const z = view.z;
    const vp = { x: -view.x / z, y: -view.y / z, w: stage.w / z, h: stage.h / z };
    const minX = Math.min(0, vp.x);
    const minY = Math.min(0, vp.y);
    const live = { x: minX - 20, y: minY - 20, w: Math.max(size.w, vp.x + vp.w) - minX + 40, h: Math.max(size.h, vp.y + vp.h) - minY + 40 };
    // While dragging, the frame stays put so the pointer keeps mapping to the same place.
    const vb = frozen.current ?? live;
    const toDrawing = (e: PointerEvent<SVGSVGElement>) => {
        const ctm = e.currentTarget.getScreenCTM();
        return ctm ? new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()) : undefined;
    };
    return (
        <div className="d-minimap">
            <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={t('canvas.minimapLabel')}
                onPointerDown={e => {
                    frozen.current = live;
                    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* */ }
                    const p = toDrawing(e);
                    if (p) { onCentre(p.x, p.y); }
                }}
                onPointerMove={e => { if (!frozen.current) { return; } const p = toDrawing(e); if (p) { onCentre(p.x, p.y); } }}
                onPointerUp={() => { frozen.current = undefined; }}
                onPointerCancel={() => { frozen.current = undefined; }}>
                {items.map((i, n) => (
                    <rect key={n} className={`mm-${i.kind}`} x={i.x} y={i.y} width={i.w} height={i.h} rx={i.kind === 'box' ? 8 : 3}
                        vectorEffect="non-scaling-stroke" style={i.kind === 'head' && i.brand ? { fill: i.brand } : undefined} />
                ))}
                <path className="mm-mask" fillRule="evenodd" d={`M${vb.x} ${vb.y}h${vb.w}v${vb.h}h${-vb.w}z M${vp.x} ${vp.y}h${vp.w}v${vp.h}h${-vp.w}z`} />
                <rect className="mm-view" x={vp.x} y={vp.y} width={vp.w} height={vp.h} vectorEffect="non-scaling-stroke" />
            </svg>
        </div>
    );
}
