/**
 * Text layout problems in the page as the user sees it. Loaded into the page by ui-smoke.mjs; returns
 * { over, escapes, cut }, each a list of "what, where" lines (all empty when the text sits well).
 *
 *  over     text drawn over other text (and canvas cards over cards). Two runs in the same layer whose
 *           visible rects cross by more than a sliver; a drawer, popover, toast or card that covers what
 *           lies beneath on purpose is its own layer, so text it hides is not "over".
 *  escapes  text that sticks out of its box: the nearest element (itself included) that draws a box — a
 *           background, border or shadow, as a card, section, button or pill does — and the text shows
 *           outside it.
 *  cut      text sliced by the edge of a box that hides overflow, without an ellipsis or a line clamp
 *           saying so. Scrolling panes (text scrolled out of view) and the pannable canvas stage are not
 *           "cutting".
 *
 * Every visible text run is measured line by line (Range rects); glyph boxes of tight lines may touch, so
 * small slivers are tolerated.
 */
(() => {
    const TOL = 2;
    const styles = new Map();
    const css = el => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s); } return s; };
    const clear = c => !c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)';
    const name = el => {
        const id = el.getAttribute('data-node') ?? el.getAttribute('data-coll') ?? '';
        return el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 3).join('.') : '') + (id ? `[${id}]` : '');
    };
    const scrolls = v => v === 'auto' || v === 'scroll';
    const panned = el => el.matches('.d-stage');

    // The visible box of an element: the viewport, cut by every ancestor that hides or scrolls overflow.
    const clips = new Map();
    const clipOf = el => {
        if (clips.has(el)) { return clips.get(el); }
        const s = css(el);
        let r = s.position === 'fixed' || !el.parentElement ? { l: 0, t: 0, r: innerWidth, b: innerHeight } : { ...clipOf(el.parentElement) };
        const b = el.getBoundingClientRect();
        if (s.overflowX !== 'visible') { r.l = Math.max(r.l, b.left); r.r = Math.min(r.r, b.right); }
        if (s.overflowY !== 'visible') { r.t = Math.max(r.t, b.top); r.b = Math.min(r.b, b.bottom); }
        if (s.clip && s.clip !== 'auto') { r = { l: 0, t: 0, r: 0, b: 0 }; }
        clips.set(el, r);
        return r;
    };

    // The layer an element paints in: the nearest ancestor that floats over the flow (fixed, absolute, sticky,
    // raised) when it, or a box between it and the text, has a background that hides what is beneath (a toast in
    // a transparent fixed stack, a popover card). A positioned box with no background anywhere — a label laid
    // over a title — stays in its parent's layer, so text it lands on counts as overlapped.
    const layers = new Map();
    const layerOf = (el, painted = false) => {
        if (!el || el === document.body) { return document.body; }
        const k = painted ? 1 : 0;
        let m = layers.get(el);
        if (m && k in m) { return m[k]; }
        const s = css(el);
        const floats = s.position === 'fixed' || s.position === 'sticky' || s.position === 'absolute' || (s.position === 'relative' && s.zIndex !== 'auto');
        const covers = painted || !clear(s.backgroundColor) || s.backgroundImage !== 'none' || (!!s.backdropFilter && s.backdropFilter !== 'none');
        const l = floats && covers ? el : layerOf(el.parentElement, covers);
        if (!m) { m = {}; layers.set(el, m); }
        m[k] = l;
        return l;
    };

    // The box text belongs to: the nearest element (itself included) that draws one.
    const boxes = new Map();
    const draws = s => !clear(s.backgroundColor) || s.boxShadow !== 'none'
        || ['Top', 'Right', 'Bottom', 'Left'].some(e => parseFloat(s[`border${e}Width`]) > 0 && !clear(s[`border${e}Color`]) && s[`border${e}Style`] !== 'none');
    const boxOf = el => {
        if (!el || el === document.body || el === document.documentElement) { return undefined; }
        if (boxes.has(el)) { return boxes.get(el); }
        const s = css(el);
        const b = s.display !== 'inline' && s.display !== 'contents' && draws(s) ? el : boxOf(el.parentElement);
        boxes.set(el, b);
        return b;
    };

    // Whether text sliced at an ancestor's edge says so (an ellipsis or line clamp between it and that ancestor).
    const marked = (el, upTo) => {
        for (let p = el; p; p = p.parentElement) {
            const s = css(p);
            if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) { return true; }
            if (p === upTo) { break; }
        }
        return false;
    };
    // The ancestor whose hidden overflow slices a rect on one axis, unless it scrolls or pans (then nothing is lost).
    const slicer = (el, q, axis) => {
        for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
            const s = css(p);
            const ov = axis === 'x' ? s.overflowX : s.overflowY;
            if (ov !== 'visible') {
                const b = p.getBoundingClientRect();
                const out = axis === 'x' ? q.left < b.left - TOL || q.right > b.right + TOL : q.top < b.top - TOL || q.bottom > b.bottom + TOL;
                if (out) { return scrolls(ov) || panned(p) ? undefined : p; }
            }
            if (s.position === 'fixed') { break; }
        }
        return undefined;
    };

    const shown = el => !el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });

    // Text runs, line by line.
    const runs = [];
    const escapes = [];
    const cut = [];
    const seenEscape = new Set();
    const seenCut = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: n => (n.nodeValue.trim() && n.parentElement && !n.parentElement.closest('script, style, noscript, textarea, option, .sr-only') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!shown(el)) { continue; }
        const c = clipOf(el);
        if (c.r - c.l < 1 || c.b - c.t < 1) { continue; }
        const range = document.createRange();
        // Leading and trailing spaces measure as boxes too; trim them away.
        const v = n.nodeValue;
        range.setStart(n, v.length - v.trimStart().length);
        range.setEnd(n, v.trimEnd().length);
        const text = v.trim().slice(0, 28);
        for (const q of range.getClientRects()) {
            if (q.width < 1 || q.height < 1) { continue; }
            const r = { l: Math.max(q.left, c.l), t: Math.max(q.top, c.t), r: Math.min(q.right, c.r), b: Math.min(q.bottom, c.b) };
            const visible = r.r - r.l >= 2 && r.b - r.t >= 2;
            if (visible) { runs.push({ n, el, r, h: q.height, layer: layerOf(el), text }); }

            // Sliced without saying so (only where part of it is still on screen: fully scrolled away is fine).
            if (visible) {
                for (const axis of ['x', 'y']) {
                    const p = slicer(el, q, axis);
                    if (p && !marked(el, p) && !seenCut.has(name(el) + axis)) {
                        seenCut.add(name(el) + axis);
                        cut.push(`"${text}" (${name(el)}) cut ${axis === 'x' ? 'sideways' : 'top/bottom'} by ${name(p)}`);
                    }
                }
            }

            // Out of its box, where that part is still visible.
            const box = boxOf(el);
            if (visible && box) {
                const b = box.getBoundingClientRect();
                const over = Math.max(b.left - r.l, r.r - b.right, b.top - r.t, r.b - b.bottom);
                // Glyph boxes may poke a pixel or two out of a tight pill; past that the text shows outside.
                if (over > TOL + 1 && !seenEscape.has(name(el) + name(box))) {
                    seenEscape.add(name(el) + name(box));
                    escapes.push(`"${text}" (${name(el)}) sticks ${Math.round(over)}px out of ${name(box)}`);
                }
            }
        }
    }

    const over = [];
    const seen = new Set();
    // Sweep by left edge so wide pages stay fast.
    runs.sort((x, y) => x.r.l - y.r.l);
    for (let i = 0; i < runs.length; i++) {
        const A = runs[i];
        for (let j = i + 1; j < runs.length && runs[j].r.l < A.r.r - 1; j++) {
            const B = runs[j];
            if (A.n === B.n || A.layer !== B.layer) { continue; }
            const w = Math.min(A.r.r, B.r.r) - Math.max(A.r.l, B.r.l);
            const h = Math.min(A.r.b, B.r.b) - Math.max(A.r.t, B.r.t);
            // More than a sliver: tight line-height lets glyph boxes of stacked lines touch, which is not an overlap.
            if (w <= TOL || h <= Math.min(A.h, B.h) * 0.35) { continue; }
            const key = name(A.el) + '|' + name(B.el);
            if (seen.has(key)) { continue; }
            seen.add(key);
            over.push(`"${A.text}" (${name(A.el)}) over "${B.text}" (${name(B.el)}) by ${Math.round(w)}×${Math.round(h)}px`);
        }
    }

    // Canvas cards: two cards (neither inside the other) must not share space.
    const cards = [...document.querySelectorAll('[data-node]')].filter(shown);
    for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
            const x = cards[i], y = cards[j];
            if (x.contains(y) || y.contains(x)) { continue; }
            const a = x.getBoundingClientRect(), b = y.getBoundingClientRect();
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (w > TOL && h > TOL) { over.push(`card ${name(x)} overlaps card ${name(y)} by ${Math.round(w)}×${Math.round(h)}px`); }
        }
    }
    return { over: over.slice(0, 10), escapes: escapes.slice(0, 10), cut: cut.slice(0, 10) };
})()
