import { useEffect, useState } from 'react';

interface Tip { text: string; x: number; y: number; above: boolean }

/**
 * One hover / focus tooltip for the whole page. Any element with a `title` or `data-tip` shows it, so
 * screens stay clean and the detail is one hover (or keyboard focus) away. While an element is hovered
 * its `title` is held back (the slow native tooltip would show twice) and put back when it is left;
 * icon-only buttons keep their accessible name meanwhile.
 */
export function Tooltips() {
    const [tip, setTip] = useState<Tip>();
    useEffect(() => {
        let timer: number | undefined;
        let current: HTMLElement | null = null;
        let held: { el: HTMLElement; title: string; aria: boolean } | null = null;
        const release = () => {
            if (!held) { return; }
            const { el, title, aria } = held;
            held = null;
            el.removeAttribute('data-tip-held');
            if (aria) { el.removeAttribute('aria-label'); }
            if (!el.hasAttribute('title')) { el.setAttribute('title', title); }
        };
        const hide = () => { window.clearTimeout(timer); current = null; release(); setTip(undefined); };
        const find = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[title],[data-tip],[data-tip-held]') : null);
        const show = (el: HTMLElement, delay: number) => {
            const title = el.getAttribute('title');
            if (title) {
                const aria = !el.hasAttribute('aria-label') && !el.textContent?.trim();
                if (aria) { el.setAttribute('aria-label', title); }
                el.setAttribute('data-tip-held', '');
                el.removeAttribute('title');
                held = { el, title, aria };
            }
            const text = held?.el === el ? held.title : el.getAttribute('data-tip');
            if (!text) { return; }
            current = el;
            timer = window.setTimeout(() => {
                if (!el.isConnected) { return; }
                const r = el.getBoundingClientRect();
                const above = r.bottom + 100 > window.innerHeight && r.top > 100;
                setTip({ text, x: Math.min(Math.max(r.left + r.width / 2, 150), window.innerWidth - 150), y: above ? r.top - 6 : r.bottom + 6, above });
            }, delay);
        };
        const over = (e: MouseEvent) => {
            const el = find(e.target);
            if (el === current) { return; }
            hide();
            if (el) { show(el, 350); }
        };
        const focus = (e: FocusEvent) => {
            const el = find(e.target);
            if (el && el !== current && el.matches(':focus-visible')) { hide(); show(el, 0); }
        };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { hide(); } };
        document.addEventListener('mouseover', over);
        document.addEventListener('mousedown', hide);
        document.addEventListener('focusin', focus);
        document.addEventListener('focusout', hide);
        document.addEventListener('keydown', key);
        window.addEventListener('scroll', hide, true);
        window.addEventListener('blur', hide);
        return () => {
            hide();
            document.removeEventListener('mouseover', over);
            document.removeEventListener('mousedown', hide);
            document.removeEventListener('focusin', focus);
            document.removeEventListener('focusout', hide);
            document.removeEventListener('keydown', key);
            window.removeEventListener('scroll', hide, true);
            window.removeEventListener('blur', hide);
        };
    }, []);
    if (!tip) { return null; }
    return <div className={`tip${tip.above ? ' above' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>;
}
