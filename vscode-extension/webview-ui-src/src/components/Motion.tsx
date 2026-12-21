import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { countTo, useReveal, useSlidePill } from '../motion';
import { cx } from '../util';
import { useT } from '../i18n';

/**
 * Put first inside a tab bar / nav / stepper (the container needs `position: relative`).
 * It follows the active item (.on, .active, aria-selected, aria-current) with a stretchy slide.
 * `radius` defaults to the active item's own border radius.
 */
export function SlidePill({ radius, line = false, className }: { radius?: number; line?: boolean; className?: string }) {
    const ref = useSlidePill({ radius, line });
    return <span ref={ref} className={cx('mo-pill', line && 'line', className)} aria-hidden="true" />;
}

/** A number that tweens to its new value (and flashes when it changes). */
export function CountUp({ value, format = n => String(Math.round(n)), className }: { value: number; format?: (n: number) => string; className?: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    // Re-run when the text would change too, not only the number: "$0" must become "—" when the
    // first unpriced call arrives (cost still 0), and a language switch must reach the label.
    const text = format(value);
    useLayoutEffect(() => { if (ref.current) { countTo(ref.current, value, format); } }, [value, text]); // eslint-disable-line react-hooks/exhaustive-deps
    return <span ref={ref} className={cx('num-tab', className)} />;
}

/** Re-plays a staggered rise over its direct children (and their cards) whenever `k` changes — for tab panels. */
export function Reveal({ k, children, className, style }: { k: unknown; children: ReactNode; className?: string; style?: CSSProperties }) {
    const ref = useReveal<HTMLDivElement>(k, ':scope > *, .act, .tok-card, .tok-tile, .tl-item, .q, .issue', { y: 10, stagger: 0.035, duration: 0.5 });
    return <div ref={ref} className={className} style={style}>{children}</div>;
}

/**
 * The side sheet used by the skills and token trackers: floats off the window edge, springs in,
 * staggers its sections in, slides out on close (Esc, backdrop, ✕) and shows a hero KPI card.
 */
export function Drawer({ closing, onClose, label, icon, title, sub, actions, hero, children }: {
    closing?: boolean; onClose: () => void; label: string; icon: ReactNode; title: ReactNode; sub?: ReactNode;
    actions?: ReactNode; hero?: ReactNode; children: ReactNode;
}) {
    const t = useT();
    const aside = useRef<HTMLElement>(null);
    const body = useReveal<HTMLDivElement>('open', ':scope > :not(.tok-viz), .tok-viz > *', { y: 16, stagger: 0.045, delay: 0.12, duration: 0.7 });
    useEffect(() => {
        aside.current?.focus({ preventScroll: true });
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); } };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <>
            <div className={cx('drawer-backdrop', closing && 'closing')} onClick={onClose} />
            <aside ref={aside} tabIndex={-1} className={cx('drawer', closing && 'closing')} role="dialog" aria-label={label}>
                <div className="drawer-head">
                    <div className="drawer-icon">{icon}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="drawer-title">{title}</div>
                        {sub && <div className="small muted">{sub}</div>}
                    </div>
                    {actions}
                    <button className="ibtn" onClick={onClose} title={t('common.close')} aria-label={t('common.close')}><X size={15} /></button>
                </div>
                {hero && <div className="drawer-hero">{hero}</div>}
                <div className="drawer-body" ref={body}>{children}</div>
            </aside>
        </>
    );
}

/** A KPI on the dark hero card: small label, big tweened number, a line under it. */
export function HeroStat({ label, value, format, unit, sub, meter }: { label: ReactNode; value: number; format?: (n: number) => string; unit?: ReactNode; sub?: ReactNode; meter?: number }) {
    return (
        <div className="hero-stat">
            <div className="hero-label">{label}</div>
            <div className="hero-value"><CountUp value={value} format={format} />{unit && <span className="hero-unit">{unit}</span>}</div>
            {meter !== undefined && <div className="hero-meter"><i style={{ width: `${Math.max(0, Math.min(100, meter))}%` }} /></div>}
            {sub && <div className="hero-sub">{sub}</div>}
        </div>
    );
}
