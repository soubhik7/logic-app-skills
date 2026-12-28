/**
 * The configuration pane under ADF Studio's canvas: a row of tabs (a red figure counts what is missing on
 * one), the tab's fields, a grip on its upper edge to change the height and a chevron that folds it down to
 * the tabs. What it holds is the activity's or the pipeline's.
 */
import { useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { cx } from '../util';
import { useT } from '../i18n';

/** Size and state of the pane, held by the build view. */
export interface PaneSize { open: boolean; setOpen: (v: boolean) => void; height: number; setHeight: (px: number) => void }
export const CFG_HEIGHT = 270;
const MIN = 120;
/** The canvas above keeps at least this much. */
const CANVAS_MIN = 170;

export interface FrameTab<T extends string> { id: T; label: string; /** Fields that need a value, or findings. */ errors?: number }

export function ConfigFrame<T extends string>({ label, tabs, tab, onTab, size, children }: { label: string; tabs: Array<FrameTab<T>>; tab: T; onTab: (t: T) => void; size: PaneSize; children: ReactNode }) {
    const t = useT();
    const root = useRef<HTMLElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const clamp = (px: number) => Math.round(Math.max(MIN, Math.min(px, Math.max(MIN, (root.current?.parentElement?.clientHeight ?? 800) - CANVAS_MIN))));
    const drag = (e: ReactPointerEvent<HTMLElement>) => {
        const box = root.current!.getBoundingClientRect();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => size.setHeight(clamp(box.bottom - ev.clientY));
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    };
    const onTabKey = (e: KeyboardEvent) => {
        const i = tabs.findIndex(x => x.id === tab);
        const step = (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) * (document.documentElement.dir === 'rtl' ? -1 : 1);
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : step ? (i + step + tabs.length) % tabs.length : -1;
        if (to < 0) { return; }
        e.preventDefault();
        onTab(tabs[to].id);
        list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    };
    return (
        <section ref={root} className={cx('cfg', !size.open && 'folded')} aria-label={label} style={size.open ? { height: size.height } : undefined}>
            {size.open && (
                <div className="cfg-grip" role="separator" aria-orientation="horizontal" aria-label={t('adf.resizePane')} title={t('adf.resizePane')} tabIndex={0} aria-valuemin={MIN} aria-valuemax={900} aria-valuenow={size.height}
                    onPointerDown={drag} onDoubleClick={() => size.setHeight(clamp(CFG_HEIGHT))}
                    onKeyDown={e => { const d = e.key === 'ArrowUp' ? 24 : e.key === 'ArrowDown' ? -24 : 0; if (d) { e.preventDefault(); size.setHeight(clamp(size.height + d)); } }} />
            )}
            <div className="cfg-top">
                <div className="cfg-tabs" role="tablist" aria-label={label} ref={list} onKeyDown={onTabKey}>
                    {tabs.map(x => (
                        <button key={x.id} id={`cfg-tab-${x.id}`} type="button" role="tab" aria-selected={tab === x.id} aria-controls={size.open ? 'cfg-body' : undefined} tabIndex={tab === x.id ? 0 : -1}
                            className={cx('cfg-tab', tab === x.id && 'on')} onClick={() => { onTab(x.id); size.setOpen(true); }}>
                            {x.label}{!!x.errors && <sup className="cfg-count" title={t('adf.tabErrors', { n: x.errors })} aria-label={t('adf.tabErrors', { n: x.errors })}>{x.errors}</sup>}
                        </button>
                    ))}
                </div>
                <button type="button" className="adf-icon-btn" aria-expanded={size.open} onClick={() => size.setOpen(!size.open)} title={t(size.open ? 'adf.foldPane' : 'adf.unfoldPane')} aria-label={t(size.open ? 'adf.foldPane' : 'adf.unfoldPane')}>{size.open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}</button>
            </div>
            {size.open && <div className="cfg-body" role="tabpanel" id="cfg-body" aria-labelledby={`cfg-tab-${tab}`} tabIndex={-1}>{children}</div>}
        </section>
    );
}
