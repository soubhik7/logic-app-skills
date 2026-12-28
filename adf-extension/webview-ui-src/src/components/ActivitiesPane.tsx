/**
 * The "Activities" pane of ADF Studio: a search box over collapsible groups (Move and transform, General,
 * Iteration & conditionals …) whose activities are dragged onto the canvas, or clicked. The builder never
 * writes an activity from a blank template: the AI is asked for it, at the place it was dropped.
 */
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsLeft, GripVertical, Search } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { useT } from '../i18n';
import { ActivityIcon } from '../icons/adf';
import { ADF_GROUPS, adfLabel, cx } from '../util';

/** What a dragged activity carries: its type. */
export const DRAG_TYPE = 'application/x-adf-activity';
/** Where the next activity goes: a container's end, or right after / beside one of its activities. */
export type Place = { container: string; mode: 'end' } | { container: string; mode: 'after' | 'parallel'; anchor: string };

/** No activity can be asked for while the AI works, or without one. */
export const cannotAsk = (s: SessionView): boolean => !!s.busy || !!s.autoRun?.running || !s.ai.ready;

/** Aims the next step at `place` (where the cursor is without one) and asks the AI for an activity. */
export async function askForActivity(feedback: string, place?: Place): Promise<void> {
    if (place && !(await aim(place))) { return; }
    void act('recommend', { feedback });
}
export const aim = (p: Place): Promise<boolean> => (p.mode === 'end' ? act('setCursor', { container: p.container }) : act('setInsertAt', { container: p.container, mode: p.mode, anchor: p.anchor }));

/** The groups of activities; `query` narrows them (and opens every group with a match, as ADF Studio does). */
export function ActivityGroups({ s, query, open, onToggle, onPick, drag }: { s: SessionView; query: string; open: ReadonlySet<string>; onToggle: (id: string) => void; onPick: (type: string) => void; drag?: boolean }) {
    const t = useT();
    const q = query.trim().toLowerCase();
    const groups = useMemo(() => ADF_GROUPS
        .map(g => ({ ...g, items: g.items.filter(i => !q || adfLabel(i).toLowerCase().includes(q) || i.toLowerCase().includes(q)) }))
        .filter(g => g.items.length > 0), [q]);
    const off = cannotAsk(s);
    if (!groups.length) { return <div className="adf-none">{t('search.none')}</div>; }
    return (
        <>
            {groups.map(g => {
                const isOpen = !!q || open.has(g.id);
                return (
                    <div key={g.id} className="adf-group">
                        <button type="button" className="adf-group-head" aria-expanded={isOpen} onClick={() => onToggle(g.id)}>
                            {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} className="flip-rtl" />}<span>{g.label}</span>
                        </button>
                        {isOpen && g.items.map(type => (
                            <button key={type} type="button" className={cx('adf-item', drag && 'card')} disabled={off} draggable={drag && !off} title={t(drag ? 'adf.dragHint' : 'adf.activitiesHint', { label: adfLabel(type) })}
                                onDragStart={e => { e.dataTransfer.setData(DRAG_TYPE, type); e.dataTransfer.effectAllowed = 'copy'; }}
                                onClick={() => onPick(type)}>
                                {drag && <GripVertical size={12} className="adf-grip" aria-hidden="true" />}<ActivityIcon type={type} size={18} /><span>{adfLabel(type)}</span>
                            </button>
                        ))}
                    </div>
                );
            })}
        </>
    );
}

export function useOpenGroups(): [ReadonlySet<string>, (id: string) => void, () => void] {
    const [open, setOpen] = useState<Set<string>>(new Set());
    return [open, id => setOpen(o => { const next = new Set(o); if (!next.delete(id)) { next.add(id); } return next; }), () => setOpen(new Set())];
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
    return (
        <label className="adf-search">
            <Search size={13} aria-hidden="true" />
            <input value={value} onChange={e => onChange(e.target.value)} placeholder={label} aria-label={label} spellCheck={false} />
        </label>
    );
}

export function ActivitiesPane({ s, onHide }: { s: SessionView; onHide: () => void }) {
    const t = useT();
    const [query, setQuery] = useState('');
    const [open, toggle, closeAll] = useOpenGroups();
    return (
        <aside className="adf-pane" aria-label={t('adf.activities')}>
            <div className="adf-pane-head">
                <span className="adf-pane-title">{t('adf.activities')}</span>
                <button type="button" className="adf-icon-btn" onClick={closeAll} title={t('adf.collapseGroups')} aria-label={t('adf.collapseGroups')}><ChevronsDownUp size={14} /></button>
                <button type="button" className="adf-icon-btn" onClick={onHide} title={t('adf.hidePane')} aria-label={t('adf.hidePane')}><ChevronsLeft size={14} className="flip-rtl" /></button>
            </div>
            <SearchBox value={query} onChange={setQuery} label={t('adf.searchActivities')} />
            <div className="adf-groups">
                <ActivityGroups s={s} query={query} open={open} onToggle={toggle} drag onPick={type => void askForActivity(t('adf.askFor', { label: adfLabel(type) }))} />
            </div>
        </aside>
    );
}
