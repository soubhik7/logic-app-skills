/**
 * A blade of ADF Studio: a pane that slides over the page from the end side (the pipeline's code, the
 * expression builder). Escape closes it, Tab stays inside, and the focus goes back where it was.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx } from '../util';
import { useT } from '../i18n';

export function Blade({ title, sub, onClose, footer, keepOpen, className, children }: {
    title: string; sub?: ReactNode; onClose: () => void; footer?: ReactNode; className?: string; children: ReactNode;
    /** Typed text would be lost: a press outside does not close it. */
    keepOpen?: boolean;
}) {
    const t = useT();
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        (ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current)?.focus({ preventScroll: true });
        return () => { if (before?.isConnected) { before.focus({ preventScroll: true }); } };
    }, []);
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
        if (e.key !== 'Tab') { return; }
        const stops = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, select:not(:disabled), a[href], [tabindex="0"]')].filter(x => x.offsetParent);
        const [first, last] = [stops[0], stops[stops.length - 1]];
        if (e.shiftKey ? document.activeElement === first || document.activeElement === ref.current : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
    };
    return createPortal(
        <div className="adf-blade-wrap" onPointerDown={e => { if (!keepOpen && e.target === e.currentTarget) { onClose(); } }}>
            <div ref={ref} className={cx('adf-blade', className)} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={onKeyDown}>
                <div className="adf-blade-head">
                    <div className="adf-blade-title">{title}</div>
                    <button type="button" className="adf-icon-btn" onClick={onClose} title={t('common.close')} aria-label={t('common.close')}><X size={16} /></button>
                </div>
                {sub && <div className="adf-blade-sub">{sub}</div>}
                <div className="adf-blade-body">{children}</div>
                {footer && <div className="adf-blade-foot">{footer}</div>}
            </div>
        </div>, document.body);
}
