/**
 * "Go to operation", after the Logic Apps designer's node search panel (LogicAppsUX, Controls ▸ Search): a search box
 * over every step of the workflow; choosing one opens that step's panel and centres it on the canvas.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { typeIcon, typeBrand, cx } from '../util';
import { useT } from '../i18n';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

interface Entry { name: string; type: string; trigger: boolean; def: Obj; label: string }

/** "Post_Invoice_To_Queue" → "post invoice to queue", as the designer's labelCase. */
const labelOf = (name: string) => name.replace(/[_\-.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();

/** Every trigger and action (all levels), in canvas order. */
export function searchEntries(def: Obj): Entry[] {
    const out: Entry[] = [];
    const add = (name: string, a: Obj, trigger: boolean) => out.push({ name, type: String(a.type ?? ''), trigger, def: a, label: labelOf(name) });
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            add(n, a, false);
            walk(a.actions);
            if (isObj(a.else)) { walk(a.else.actions); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(a.default)) { walk(a.default.actions); }
        }
    };
    if (isObj(def.triggers)) { for (const [n, a] of Object.entries(def.triggers)) { if (isObj(a)) { add(n, a, true); } } }
    walk(def.actions);
    return out;
}

/** Lower is better; undefined = no match. Substring first, then the letters in order (a forgiving match). */
export function matchScore(label: string, query: string): number | undefined {
    const q = labelOf(query);
    if (!q) { return 0; }
    const at = label.indexOf(q);
    if (at >= 0) { return at; }
    let i = 0;
    for (const ch of label) { if (ch === q[i] && ++i === q.length) { return 1000 + label.length; } }
    return undefined;
}

export function NodeSearchPanel({ s, onOpen, onClose }: { s: SessionView; onOpen: (name: string) => void; onClose: () => void }) {
    const t = useT();
    const [query, setQuery] = useState('');
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => { input.current?.focus(); }, []);
    const entries = useMemo(() => searchEntries(s.workflowJson.definition as Obj), [s.workflowJson]);
    const results = useMemo(() => {
        const scored = entries.flatMap((e, i) => { const sc = matchScore(e.label, query); return sc === undefined ? [] : [{ e, sc, i }]; });
        return scored.sort((a, b) => a.sc - b.sc || a.i - b.i).map(x => x.e);
    }, [entries, query]);
    return (
        <aside className="np" role="dialog" aria-label={t('search.title')}
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
            <div className="np-head">
                <div className="np-title-wrap"><div className="np-title wfp-title">{t('search.title')}</div></div>
                <button type="button" className="p-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}><X size={16} /></button>
            </div>
            <div className="ns-box">
                <Search size={14} aria-hidden="true" />
                <input ref={input} className="input" type="search" value={query} placeholder={t('search.placeholder')} aria-label={t('search.placeholder')}
                    onChange={e => setQuery(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && results[0]) { e.preventDefault(); onOpen(results[0].name); } }} />
            </div>
            <div className="np-body" role="list" aria-label={t('search.results')}>
                {!results.length && <div className="muted small">{t('search.none')}</div>}
                {results.map(r => (
                    <button key={r.name} type="button" role="listitem" className={cx('ns-item', s.lastAdded === r.name && 'new')} onClick={() => onOpen(r.name)}>
                        <span className="ns-icon" style={{ background: typeBrand(r.type, r.def) }}>{typeIcon(r.type, 16, r.def)}</span>
                        <span className="ns-text">
                            <span className="ns-name" dir="ltr">{r.name}</span>
                            <span className="ns-type muted small">{r.trigger ? `${t('canvas.trigger')} · ` : ''}{r.type}</span>
                        </span>
                    </button>
                ))}
            </div>
        </aside>
    );
}
