/**
 * The "Activities" pane of the ADF Studio pipeline editor: a search box over collapsible groups
 * (Move & transform, General, Iteration & conditionals …). Choosing an activity asks the AI for it
 * as the next step — the builder never writes an activity from a blank template.
 */
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsLeft, Search } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { useT } from '../i18n';
import { ADF_GROUPS, adfGlyph, adfLabel, cx } from '../util';

export function ActivitiesPane({ s, onHide }: { s: SessionView; onHide: () => void }) {
    const t = useT();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState<Set<string>>(new Set());
    const q = query.trim().toLowerCase();
    const groups = useMemo(() => ADF_GROUPS
        .map(g => ({ ...g, items: g.items.filter(i => !q || adfLabel(i).toLowerCase().includes(q) || i.toLowerCase().includes(q)) }))
        .filter(g => g.items.length > 0), [q]);
    // Searching opens every group that has a match, as the ADF Studio does.
    const isOpen = (id: string) => !!q || open.has(id);
    const toggle = (id: string) => setOpen(o => { const next = new Set(o); if (!next.delete(id)) { next.add(id); } return next; });
    const busy = !!s.busy || !!s.autoRun?.running || !s.ai.ready;
    return (
        <aside className="adf-pane" aria-label={t('adf.activities')}>
            <div className="adf-pane-head">
                <span className="adf-pane-title">{t('adf.activities')}</span>
                <button className="adf-icon-btn" onClick={() => setOpen(new Set())} title={t('adf.collapseGroups')} aria-label={t('adf.collapseGroups')}><ChevronsDownUp size={14} /></button>
                <button className="adf-icon-btn" onClick={onHide} title={t('adf.hidePane')} aria-label={t('adf.hidePane')}><ChevronsLeft size={14} /></button>
            </div>
            <label className="adf-search">
                <Search size={13} aria-hidden="true" />
                <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('adf.searchActivities')} aria-label={t('adf.searchActivities')} />
            </label>
            <div className="adf-groups">
                {groups.map(g => (
                    <div key={g.id} className="adf-group">
                        <button className="adf-group-head" aria-expanded={isOpen(g.id)} onClick={() => toggle(g.id)}>
                            {isOpen(g.id) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span>{g.label}</span>
                        </button>
                        {isOpen(g.id) && g.items.map(type => {
                            const label = adfLabel(type);
                            return (
                                <button key={type} className={cx('adf-item', busy && 'disabled')} disabled={busy} title={t('adf.activitiesHint', { label })}
                                    onClick={() => void act('recommend', { feedback: t('adf.askFor', { label }) })}>
                                    {adfGlyph(type, 16)}<span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                ))}
            </div>
        </aside>
    );
}
