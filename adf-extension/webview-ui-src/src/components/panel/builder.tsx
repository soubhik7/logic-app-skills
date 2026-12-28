/**
 * The "Pipeline expression builder" of ADF Studio: the expression in a text box, and under it what can go
 * in (activity outputs, parameters, system variables, functions, variables, the ForEach item), with a
 * filter. A click puts it in at the cursor; OK writes the field.
 */
import { useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { cx } from '../../util';
import { useT, type Key } from '../../i18n';
import { Blade } from '../Blade';
import { exprItems, exprTabs, insertExpr, type ExprItem, type ExprScope, type ExprTab } from './expressions';

export type { ExprScope };

interface Request { title: string; value: string; scope: ExprScope; onDone: (text: string) => void }
let request: Request | undefined;
const listeners = new Set<() => void>();
const set = (r?: Request) => { request = r; listeners.forEach(l => l()); };
/** Opens the builder for a field; `onDone` gets the finished text. */
export const openBuilder = (r: Request): void => set(r);

/** Drawn once, by the build view. */
export function ExpressionBuilder() {
    const r = useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => request);
    return r ? <Builder key={r.title} r={r} /> : null;
}

function Builder({ r }: { r: Request }) {
    const t = useT();
    const [text, setText] = useState(r.value);
    const [query, setQuery] = useState('');
    const tabs = exprTabs(r.scope);
    const [tab, setTab] = useState<ExprTab>(r.scope.activities.length ? tabs[0] : tabs.find(x => exprItems(x, r.scope).length > 0) ?? 'functions');
    const area = useRef<HTMLTextAreaElement>(null);
    const q = query.trim().toLowerCase();
    const items = exprItems(tab, r.scope).filter(i => !q || i.label.toLowerCase().includes(q) || i.expr.toLowerCase().includes(q));
    const put = (item: ExprItem) => {
        const el = area.current!;
        const next = insertExpr(text, el.selectionStart, el.selectionEnd, item);
        setText(next.text);
        requestAnimationFrame(() => { el.focus(); el.setSelectionRange(next.at, next.at); });
    };
    const done = () => { set(); r.onDone(text); };
    const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) { return; }
        e.preventDefault();
        const to = (tabs.indexOf(tab) + d + tabs.length) % tabs.length;
        setTab(tabs[to]);
        e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    };
    let group: string | undefined;
    return (
        <Blade title={t('adf.dyn.title')} sub={t('adf.dyn.sub', { field: r.title })} keepOpen onClose={() => set()} className="expr"
            footer={<><button type="button" className="btn primary" onClick={done}>{t('adf.ok')}</button><button type="button" className="btn" onClick={() => set()}>{t('common.cancel')}</button></>}>
            <textarea ref={area} data-autofocus className="p-editor p-text mono multi expr-text" value={text} rows={7} spellCheck={false} dir="ltr" aria-label={t('adf.dyn.text')} placeholder="@concat('…', pipeline().RunId)" onChange={e => setText(e.target.value)} />
            <button type="button" className="p-link" disabled={!text} onClick={() => { setText(''); area.current?.focus(); }}>{t('adf.dyn.clear')}</button>
            <div className="cfg-tabs" role="tablist" aria-label={t('adf.dyn.title')} onKeyDown={onTabKey}>
                {tabs.map(x => <button key={x} type="button" role="tab" aria-selected={tab === x} tabIndex={tab === x ? 0 : -1} className={cx('cfg-tab', tab === x && 'on')} onClick={() => setTab(x)}>{t(`adf.dyn.${x}` as Key)}</button>)}
            </div>
            <input className="p-editor p-input expr-search" type="search" value={query} placeholder={t('adf.dyn.search')} aria-label={t('adf.dyn.search')} onChange={e => setQuery(e.target.value)} />
            <div className="expr-list" role="tabpanel" aria-label={t(`adf.dyn.${tab}` as Key)}>
                {!items.length && <div className="adf-none">{t(q ? 'adf.dyn.noMatch' : (`adf.dyn.none.${tab}` as Key))}</div>}
                {items.map(i => {
                    const head = i.group && i.group !== group && tab !== 'activities' ? i.group : undefined;
                    group = i.group;
                    return (
                        <div key={i.expr}>
                            {head && <div className="expr-group">{t(`adf.dyn.g.${head}` as Key)}</div>}
                            <button type="button" className="expr-item" dir="ltr" onClick={() => put(i)}><span className="expr-label">{i.label}</span><span className="expr-code">{i.expr}</span></button>
                        </div>
                    );
                })}
            </div>
        </Blade>
    );
}
