/**
 * A small card opened at a spot on the canvas (the context menu, the activity picker). It is drawn over the
 * whole page at its own size, whatever the canvas zoom, stays inside the window, closes on Escape or a press
 * outside, and gives the focus back.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../util';

export function Popover({ at, label, role = 'dialog', className, onClose, children }: { at: { x: number; y: number }; label: string; role?: 'dialog' | 'menu'; className?: string; onClose: () => void; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState(at);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) { return; }
        setPos({ x: Math.max(8, Math.min(at.x, window.innerWidth - el.offsetWidth - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - el.offsetHeight - 8)) });
    }, [at.x, at.y]);
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        ref.current?.querySelector<HTMLElement>('input, [role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
        const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { onClose(); } };
        document.addEventListener('pointerdown', away, true);
        return () => {
            document.removeEventListener('pointerdown', away, true);
            if (!document.activeElement || document.activeElement === document.body) { before?.focus?.({ preventScroll: true }); }
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const onKeyDown = (e: KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
        if (role !== 'menu' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) { return; }
        e.preventDefault();
        const items = [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    return createPortal(
        <div ref={ref} className={cx('adf-pop', className)} role={role} aria-label={label} style={{ left: pos.x, top: pos.y }} onKeyDown={onKeyDown}
            onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>{children}</div>, document.body);
}

export interface MenuEntry { label: string; keys?: string; icon?: ReactNode; danger?: boolean; disabled?: boolean; onClick: () => void }

/** A context menu: one line per command, its keyboard shortcut at the end; `null` draws a divider. */
export function ContextMenu({ at, label, items, onClose }: { at: { x: number; y: number }; label: string; items: Array<MenuEntry | null>; onClose: () => void }) {
    return (
        <Popover at={at} label={label} role="menu" className="adf-menu" onClose={onClose}>
            {items.map((it, i) => (it ? (
                <button key={it.label} type="button" role="menuitem" className={cx('adf-menu-item', it.danger && 'danger')} disabled={it.disabled} onClick={() => { onClose(); it.onClick(); }}>
                    {it.icon}<span className="adf-menu-text">{it.label}</span>{it.keys && <span className="adf-menu-keys" dir="ltr">{it.keys}</span>}
                </button>
            ) : <hr key={i} className="adf-menu-sep" />))}
        </Popover>
    );
}
