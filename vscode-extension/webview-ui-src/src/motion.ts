/**
 * Motion kit: small, dependency-free versions of the "studio" interaction patterns —
 * a stretchy sliding pill, staggered entrances, number tweens, icon pops, shakes,
 * magnetic primary buttons and a circular theme reveal.
 *
 * Everything is a no-op when the user (or the OS) asks for reduced motion.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reducedMotion = (): boolean => !!reducedQuery?.matches || !!document.body?.classList.contains('vscode-reduce-motion');

// ── Easings ─────────────────────────────────────────────────────────────────
export type Ease = (t: number) => number;
export const ease = {
    power3Out: (t: number) => 1 - Math.pow(1 - t, 3),
    power3InOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    expoOut: (t: number) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
} satisfies Record<string, Ease>;
/** CSS equivalents for the Web Animations API. */
export const css = {
    expoOut: 'cubic-bezier(.16, 1, .3, 1)',
    power3Out: 'cubic-bezier(.22, 1, .36, 1)',
    power2In: 'cubic-bezier(.55, 0, 1, .45)',
    backOut: 'cubic-bezier(.34, 1.56, .64, 1)',
    backOutStrong: 'cubic-bezier(.3, 1.9, .5, 1)',
    inOut: 'cubic-bezier(.65, 0, .35, 1)',
};

// ── A tiny tween: animate numeric fields of an object, frame by frame ──────
type Tween = { cancel: () => void };
function tween(target: object, to: Record<string, number>, duration: number, fn: Ease, onUpdate: () => void, onDone?: () => void): Tween {
    const obj = target as Record<string, number>;
    const from: Record<string, number> = {};
    for (const k of Object.keys(to)) { from[k] = obj[k]; }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
        const p = Math.min(1, (now - start) / (duration * 1000));
        const e = fn(p);
        for (const k of Object.keys(to)) { obj[k] = from[k] + (to[k] - from[k]) * e; }
        onUpdate();
        if (p < 1) { raf = requestAnimationFrame(step); } else { onDone?.(); }
    };
    raf = requestAnimationFrame(step);
    return { cancel: () => cancelAnimationFrame(raf) };
}

// ── Sliding pill ────────────────────────────────────────────────────────────
/**
 * The pill is a layer covering its whole container, clipped with `inset()` to the active item.
 * When it moves, the leading edge goes first (fast) and the trailing edge catches up (slower),
 * so the pill stretches toward its target and snaps back — the "liquid" tab effect.
 */
type Edges = { t: number; r: number; b: number; l: number };
type PillState = { edges?: Edges; cur?: Edges; tweens: Tween[]; w: number; h: number };
const pillState = new WeakMap<HTMLElement, PillState>();

export function movePill(pill: HTMLElement, target: Element | null | undefined, { animate = true, radius, line = false }: { animate?: boolean; radius?: number; line?: boolean } = {}): void {
    const box = pill.parentElement;
    if (!box) { return; }
    const st = pillState.get(pill) ?? { tweens: [], w: 0, h: 0 };
    pillState.set(pill, st);
    if (!(target instanceof HTMLElement) || !target.offsetWidth) {
        st.tweens.forEach(t => t.cancel());
        st.tweens = [];
        st.edges = undefined;
        pill.style.opacity = '0';
        return;
    }
    // Cover the whole scrollable area so items scrolled into view still have a pill under them.
    // By default the pill takes the active item's own corner radius, so it matches every theme.
    const r = radius ?? (parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0);
    st.w = box.scrollWidth; st.h = box.scrollHeight;
    pill.style.width = `${st.w}px`;
    pill.style.height = line ? '' : `${st.h}px`;
    // Edges are absolute (left/top/right/bottom from the container's origin), so a container that
    // grows or shrinks while the pill moves does not distort it; insets are worked out when painting.
    // offsetLeft/Top are relative to the nearest positioned ancestor: the container itself.
    const l = target.offsetLeft, tp = target.offsetTop;
    const next: Edges = line
        ? { t: 0, b: 0, l, r: l + target.offsetWidth }
        : { t: tp, b: tp + target.offsetHeight, l, r: l + target.offsetWidth };
    const clip = (e: Edges) => line
        ? `inset(0px ${st.w - e.r}px 0px ${e.l}px round ${r}px)`
        : `inset(${e.t}px ${st.w - e.r}px ${st.h - e.b}px ${e.l}px round ${r}px)`;
    const prev = st.edges;
    const same = !!prev && (Object.keys(next) as Array<keyof Edges>).every(k => Math.abs(prev[k] - next[k]) < 1);
    if (same && pill.style.opacity === '1') {
        // Same target: a resize. A running slide keeps going (it paints with the new size).
        pill.style.clipPath = clip(st.tweens.length && st.cur ? st.cur : next);
        return;
    }
    st.edges = next;
    const visible = pill.style.opacity === '1';
    if (!animate || reducedMotion() || !prev || !visible) {
        st.tweens.forEach(t => t.cancel());
        st.tweens = [];
        st.cur = { ...next };
        pill.style.clipPath = clip(next);
        pill.style.opacity = '1';
        return;
    }
    const cur = st.cur ?? { ...prev };
    st.cur = cur;
    st.tweens.forEach(t => t.cancel());
    const vertical = Math.abs(next.t - prev.t) > Math.abs(next.l - prev.l);
    const forward = vertical ? next.t > prev.t : next.l > prev.l;
    // The edge on the side we are heading to leads; the far edge trails behind.
    const [lead, trail]: Array<keyof Edges> = vertical ? (forward ? ['b', 't'] : ['t', 'b']) : (forward ? ['r', 'l'] : ['l', 'r']);
    const cross: Array<keyof Edges> = vertical ? ['l', 'r'] : ['t', 'b'];
    const paint = () => { pill.style.clipPath = clip(cur); };
    const done = () => { st.tweens = []; };
    st.tweens = [
        tween(cur, { [lead]: next[lead] }, 0.36, ease.power3Out, paint),
        tween(cur, { [trail]: next[trail] }, 0.55, ease.power3InOut, paint, done),
        tween(cur, { [cross[0]]: next[cross[0]], [cross[1]]: next[cross[1]] }, 0.45, ease.power3InOut, paint),
    ];
    paint(); // the container may have just changed size: repaint now, not on the next frame
}

const ACTIVE = '.on, .active, [aria-selected="true"], [aria-current="page"], [aria-current="step"]';

/**
 * Drop `<SlidePill />` as the first child of any tab bar / nav / stepper: it finds the active
 * item itself (.on, .active, aria-selected, aria-current) and follows it, including on resize.
 */
export function useSlidePill(opts: { radius?: number; line?: boolean; selector?: string } = {}) {
    const ref = useRef<HTMLSpanElement>(null);
    const { radius, line = false, selector = ACTIVE } = opts;
    useLayoutEffect(() => {
        const pill = ref.current;
        const box = pill?.parentElement;
        if (!pill || !box) { return; }
        const find = () => [...box.children].find(c => c !== pill && c.matches(selector)) ?? box.querySelector(`:scope > * ${selector}`);
        const sync = (animate: boolean) => movePill(pill, find(), { animate, radius, line });
        sync(false);
        // Class / aria changes on the items move the pill; size changes re-place it without animation.
        const mo = new MutationObserver(() => sync(true));
        mo.observe(box, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected', 'aria-current'], childList: true });
        const ro = new ResizeObserver(() => sync(false));
        ro.observe(box);
        void document.fonts?.ready.then(() => sync(false));
        return () => { mo.disconnect(); ro.disconnect(); };
    }, [radius, line, selector]);
    return ref;
}

// ── Entrances ───────────────────────────────────────────────────────────────
/** Children rise 14px and fade in one after another (expo out, 50ms apart). */
export function revealStagger(els: Element[], { y = 14, stagger = 0.05, duration = 0.6, delay = 0 } = {}): void {
    if (reducedMotion()) { return; }
    els.slice(0, 18).forEach((el, i) => {
        (el as HTMLElement).animate(
            [{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }],
            { duration: duration * 1000, delay: (delay + i * stagger) * 1000, easing: css.expoOut, fill: 'backwards' },
        );
    });
}

/** Re-runs the staggered entrance over `selector` inside `ref` whenever `key` changes. */
export function useReveal<T extends HTMLElement>(key: unknown, selector: string, opts?: Parameters<typeof revealStagger>[1]) {
    const ref = useRef<T>(null);
    useLayoutEffect(() => {
        const root = ref.current;
        if (!root) { return; }
        // Only the outermost matches: a card inside a card moves with its parent.
        const all = [...root.querySelectorAll(selector)];
        const top = all.filter(el => !all.some(o => o !== el && o.contains(el)));
        revealStagger(top, opts);
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    return ref;
}

// ── Number tween ────────────────────────────────────────────────────────────
const counters = new WeakMap<HTMLElement, { v: number; tw?: Tween }>();
/** Tweens the number shown in `el` to `to` (power3 out); flashes the accent when it changes. */
export function countTo(el: HTMLElement, to: number, format: (n: number) => string, { duration = 1.1, flash = true } = {}): void {
    const known = counters.get(el);
    // First time: count up from zero, quietly (no flash).
    const st = known ?? { v: 0 };
    if (!known) { counters.set(el, st); flash = false; }
    st.tw?.cancel();
    if (reducedMotion() || st.v === to) { st.v = to; el.textContent = format(to); return; }
    const up = to > st.v;
    st.tw = tween(st, { v: to }, duration, ease.power3Out, () => { el.textContent = format(st.v); }, () => { el.textContent = format(to); });
    if (flash) {
        el.animate([{ color: up ? 'var(--accent-text)' : 'var(--warn)' }, { color: 'inherit' }], { duration: 1000, easing: css.power3Out });
    }
}

// ── Micro-interactions ──────────────────────────────────────────────────────
/** An icon springs in from 70%. */
export function pop(el: Element | null | undefined): void {
    if (!el || reducedMotion()) { return; }
    const t = el.querySelector('svg') ?? el;
    (t as HTMLElement).animate([{ transform: 'scale(.7)' }, { transform: 'scale(1)' }], { duration: 550, easing: css.backOutStrong });
}

/** A bell-style wiggle: the icon swings from its top. */
export function wiggle(el: Element | null | undefined): void {
    if (!el || reducedMotion()) { return; }
    const t = (el.querySelector('svg') ?? el) as HTMLElement;
    t.animate(
        [0, 16, -14, 10, -6, 0].map(r => ({ transform: `rotate(${r}deg)` })),
        { duration: 800, easing: css.power3Out },
    );
    t.style.transformOrigin = '50% 10%';
}

/** A short "no" shake — for errors. */
export function shake(el: Element | null | undefined): void {
    if (!el || reducedMotion()) { return; }
    (el as HTMLElement).animate([0, -8, 7, -5, 3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 420, easing: css.power3Out });
}

/**
 * Magnetic buttons: `.btn.primary` and `.magnetic` lean toward the pointer (20% / 28% of the
 * offset) and settle back on leave. Uses the `translate` property so `transform` stays free
 * for the press effect. Only on devices with a fine pointer.
 */
export function installMagnetic(root: Document = document): () => void {
    if (typeof matchMedia !== 'function' || !matchMedia('(hover: hover) and (pointer: fine)').matches) { return () => {}; }
    const SEL = '.btn.primary:not(:disabled), .magnetic';
    let cur: HTMLElement | null = null;
    const move = (e: PointerEvent) => {
        const el = (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null;
        if (cur && cur !== el) { cur.style.translate = ''; }
        cur = el;
        if (!el || reducedMotion()) { return; }
        const r = el.getBoundingClientRect();
        el.style.translate = `${((e.clientX - r.left - r.width / 2) * 0.2).toFixed(1)}px ${((e.clientY - r.top - r.height / 2) * 0.28).toFixed(1)}px`;
    };
    const leave = () => { if (cur) { cur.style.translate = ''; cur = null; } };
    root.addEventListener('pointermove', move, { passive: true });
    root.documentElement.addEventListener('pointerleave', leave);
    return () => { root.removeEventListener('pointermove', move); root.documentElement.removeEventListener('pointerleave', leave); };
}

// ── Theme reveal ────────────────────────────────────────────────────────────
/** Where the user last pressed: the theme reveal grows from there. */
let lastPress: { x: number; y: number } | null = null;
if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', e => { lastPress = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
}

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };

/**
 * Runs `apply` (which changes the theme) inside a view transition: the new theme grows as a
 * circle from the last click. Falls back to applying immediately.
 */
export function revealTheme(apply: () => void): void {
    const doc = document as ViewTransitionDoc;
    if (!doc.startViewTransition || reducedMotion()) { apply(); return; }
    const x = lastPress?.x ?? innerWidth - 40, y = lastPress?.y ?? 40;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    try {
        doc.startViewTransition(apply).ready.then(() => {
            document.documentElement.animate(
                { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
                { duration: 450, easing: css.inOut, pseudoElement: '::view-transition-new(root)' } as KeyframeAnimationOptions,
            );
        }).catch(() => {});
    } catch { apply(); }
}

/** Runs `fn(el)` when `value` changes after the first render (e.g. wiggle an icon when a count rises). */
export function useOnChange<T>(value: T, fn: (prev: T, next: T) => void) {
    const prev = useRef(value);
    useEffect(() => {
        if (prev.current !== value) { fn(prev.current, value); }
        prev.current = value;
    }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ── Presence: keep something mounted while it animates out ─────────────────
/**
 * `mounted` stays true for `ms` after `open` turns false, with `closing` set meanwhile, so a
 * drawer or popover can play its exit animation before it unmounts.
 */
export function usePresence(open: boolean, ms = 260): { mounted: boolean; closing: boolean } {
    const [mounted, setMounted] = useState(open);
    useEffect(() => {
        if (open) { setMounted(true); return; }
        if (!mounted) { return; }
        if (reducedMotion()) { setMounted(false); return; }
        const id = setTimeout(() => setMounted(false), ms);
        return () => clearTimeout(id);
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
    return { mounted: open || mounted, closing: !open && mounted };
}

// ── Height: smooth expand / collapse of a section body ─────────────────────
function stopHeight(el: HTMLElement) {
    el.getAnimations().forEach(a => { if ((a as Animation & { id: string }).id === 'mo-height') { a.cancel(); } });
}
/** Grows `el` from its current height to its natural height, fading its content in. */
export function expandEl(el: HTMLElement, fromZero = false): void {
    if (reducedMotion()) { return; }
    const from = fromZero ? 0 : el.getBoundingClientRect().height;
    stopHeight(el);
    const to = el.scrollHeight;
    if (Math.abs(to - from) < 1) { return; }
    const a = el.animate(
        [{ height: `${from}px`, opacity: from ? 1 : 0, overflow: 'hidden' }, { height: `${to}px`, opacity: 1, overflow: 'hidden' }],
        { duration: Math.min(560, 340 + to * 0.2), easing: css.power3Out },
    );
    a.id = 'mo-height';
}
/** Shrinks `el` to nothing, then calls `done` (which hides it). */
export function collapseEl(el: HTMLElement, done: () => void): void {
    if (reducedMotion()) { done(); return; }
    const from = el.getBoundingClientRect().height;
    stopHeight(el);
    const a = el.animate(
        [{ height: `${from}px`, opacity: 1, overflow: 'hidden' }, { height: '0px', opacity: 0, marginTop: '0px', overflow: 'hidden' }],
        { duration: Math.min(420, 280 + from * 0.12), easing: css.inOut, fill: 'forwards' },
    );
    a.id = 'mo-height';
    // Hide it ourselves before dropping the animation, so no full-height frame shows before React re-renders.
    a.onfinish = () => { el.hidden = true; done(); a.cancel(); };
}
