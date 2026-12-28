/**
 * Field editors of the node panel, after the Logic Apps designer's (LogicAppsUX designer-ui):
 * labelled parameters with a required mark and an info tooltip, token editors that show
 * expressions as coloured tokens, dropdowns, On/Off toggles, key-value dictionaries, code and
 * JSON editors, a schema editor with "Use sample payload", and the "Advanced parameters" picker.
 * Every editor reports a finished value (on blur, or at once for choices); the panel saves it.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Info, X, Trash2, AlertCircle, ListPlus, Type as TypeIcon, Plus } from 'lucide-react';
import { cx, typeBrand, typeIcon, OpIcon, highlightJson } from '../../util';
import type { OpIconId } from '../../icons/logicapps';
import type { T, Key } from '../../i18n';
import { TOKEN_BRAND, asText, hasTokens, isObj, looseValue, parts, schemaFrom, type Obj, type Part, type TokenPart, type ParamSpec } from './model';

/** What every editor needs: translations, token sources, read-only state, known variables. */
export interface PanelCtx {
    t: T;
    typeOf: (name: string) => string | undefined;
    /** A step's definition (TRIGGER_SRC: the trigger's), for its token's icon. */
    defOf: (name: string) => unknown;
    triggerType: string;
    readOnly: boolean;
    variables: string[];
}

export function InfoTip({ text }: { text: string }) {
    return <span className="p-info" role="img" aria-label={text} title={text}><Info size={13} /></span>;
}

/** A parameter: label (required mark, info), its editor, and a remove button for advanced ones. */
export function Field({ id, label, required, info, onRemove, removeLabel, children }: { id?: string; label: string; required?: boolean; info?: string; onRemove?: () => void; removeLabel?: string; children: ReactNode }) {
    return (
        <div className="p-field">
            <div className="p-label-row">
                <label className="p-label" htmlFor={id}>{label}{required && <span className="p-req" aria-hidden="true">*</span>}</label>
                {info && <InfoTip text={info} />}
            </div>
            <div className="p-control">
                <div className="p-control-main">{children}</div>
                {onRemove && <button type="button" className="p-remove" onClick={onRemove} title={removeLabel} aria-label={removeLabel}><X size={15} /></button>}
            </div>
        </div>
    );
}

/** The designer's token icons: workflow parameters, loop items, expressions (app settings are expressions there), else the source step's. */
const TOKEN_ICON: Record<string, OpIconId> = { $parameter: 'parameter', $item: 'item', $fx: 'fx', $appsetting: 'fx' };

export function Token({ part, def }: { part: TokenPart; def?: unknown }) {
    const brand = TOKEN_BRAND[part.type] ?? typeBrand(part.type, def);
    const own = TOKEN_ICON[part.type];
    const icon = own ? <OpIcon id={own} size={16} /> : typeIcon(part.type, 16, def);
    return (
        <span className="ptok" style={{ '--tk': brand } as CSSProperties} title={`@${part.expr}`} dir="ltr">
            <span className="ptok-icon">{icon}</span>
            <span className="ptok-title">{part.label}</span>
        </span>
    );
}

function TokenView({ pctx, value }: { pctx: PanelCtx; value: string }) {
    const ps: Part[] = useMemo(() => parts(value, pctx.typeOf, pctx.triggerType), [value, pctx]);
    return <>{ps.map((p, i) => (p.kind === 'text' ? <span key={i} className="ptok-text">{p.text}</span> : <Token key={i} part={p} def={p.src ? pctx.defOf(p.src) : undefined} />))}</>;
}

/** Grows with its text, like the designer's editors (single-line ones stay one line high until wrapped). */
function AutoText({ id, value, onChange, onDone, multiline, placeholder, readOnly, label, mono, autoFocus, invalid }: {
    id?: string; value: string; onChange: (v: string) => void; onDone: () => void; multiline?: boolean; placeholder?: string; readOnly?: boolean; label: string; mono?: boolean; autoFocus?: boolean; invalid?: boolean;
}) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) { return; }
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight + 2, multiline ? 420 : 160)}px`;
    }, [value, multiline]);
    useEffect(() => { if (autoFocus) { ref.current?.focus(); } }, [autoFocus]);
    return (
        <textarea ref={ref} id={id} className={cx('p-editor p-text', mono && 'mono', multiline && 'multi', invalid && 'invalid')} value={value} rows={1}
            placeholder={placeholder} readOnly={readOnly} aria-label={label} aria-invalid={invalid || undefined} spellCheck={false} dir="auto"
            onChange={e => onChange(e.target.value)} onBlur={onDone}
            onKeyDown={e => {
                if (e.key === 'Enter' && !multiline && !e.shiftKey) { e.preventDefault(); ref.current?.blur(); }
                if (e.key === 'Escape') { e.stopPropagation(); ref.current?.blur(); }
            }} />
    );
}

/**
 * The designer's token editor: text with expressions shown as tokens. Clicking (or focusing) it
 * edits the raw text; leaving it saves.
 */
export function TokenInput({ id, pctx, value, onCommit, multiline, placeholder, label, mono }: {
    id?: string; pctx: PanelCtx; value: string; onCommit: (text: string) => void; multiline?: boolean; placeholder?: string; label: string; mono?: boolean;
}) {
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState(value);
    useEffect(() => { if (!editing) { setText(value); } }, [value, editing]);
    if (!editing && value && hasTokens(value)) {
        return (
            <div id={id} className={cx('p-editor p-tokens', multiline && 'multi', pctx.readOnly && 'readonly')} role="textbox" tabIndex={0} aria-label={label} aria-readonly={pctx.readOnly || undefined}
                onFocus={() => { if (!pctx.readOnly) { setEditing(true); } }}>
                <TokenView pctx={pctx} value={value} />
            </div>
        );
    }
    return (
        <AutoText id={id} value={text} onChange={setText} multiline={multiline} placeholder={placeholder} readOnly={pctx.readOnly} label={label} mono={mono} autoFocus={editing}
            onDone={() => { setEditing(false); if (text !== value) { onCommit(text); } }} />
    );
}

export function SelectInput({ id, value, options, custom, onChange, readOnly, label, t, placeholder }: {
    id?: string; value: string | undefined; options: Array<{ value: string; label?: Key | string }>; custom?: boolean; onChange: (v: string | undefined) => void; readOnly?: boolean; label: string; t: T; placeholder?: string;
}) {
    const known = options.some(o => o.value.toLowerCase() === (value ?? '').toLowerCase());
    const opts = custom && value && !known ? [...options, { value, label: value }] : options;
    const current = opts.find(o => o.value.toLowerCase() === (value ?? '').toLowerCase())?.value ?? (value ?? '');
    return (
        <select id={id} className="p-editor p-select" value={current} disabled={readOnly} aria-label={label} onChange={e => onChange(e.target.value || undefined)}>
            {!current && <option value="">{placeholder ?? ''}</option>}
            {opts.map(o => <option key={o.value} value={o.value}>{o.label ? (String(o.label).includes('.') ? t(o.label as Key) : String(o.label)) : o.value}</option>)}
        </select>
    );
}

/** The designer's setting toggle: a switch and "On" / "Off". */
export function Toggle({ on, onChange, label, t, readOnly }: { on: boolean; onChange: (on: boolean) => void; label: string; t: T; readOnly?: boolean }) {
    return (
        <button type="button" role="switch" aria-checked={on} aria-label={label} className="p-toggle" disabled={readOnly} onClick={() => onChange(!on)}>
            <span className={cx('switch', on && 'on')} />
            <span>{on ? t('common.on') : t('common.off')}</span>
        </button>
    );
}

/**
 * An editable JSON view: the text is coloured like the Code view (keys, strings, @expressions, numbers,
 * <TODO:…>) by a layer under a transparent textarea that takes the typing. The coloured layer sets the
 * height, so the editor grows with its text.
 */
function JsonArea({ id, value, onChange, onDone, onFocus, readOnly, label, placeholder, invalid }: {
    id?: string; value: string; onChange: (v: string) => void; onDone: () => void; onFocus: () => void; readOnly?: boolean; label: string; placeholder?: string; invalid?: boolean;
}) {
    const ref = useRef<HTMLTextAreaElement>(null);
    const colored = useMemo(() => highlightJson(value), [value]);
    return (
        <div className={cx('p-editor p-json', invalid && 'invalid', readOnly && 'readonly')} dir="ltr">
            <div className="p-json-scroll">
                <div className="p-json-inner">
                    <pre className="p-json-view" aria-hidden="true">{colored}{'\n '}</pre>
                    <textarea ref={ref} id={id} className="p-json-input" value={value} placeholder={placeholder} readOnly={readOnly} aria-label={label} aria-invalid={invalid || undefined}
                        spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="soft"
                        onChange={e => onChange(e.target.value)} onFocus={onFocus} onBlur={onDone}
                        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); ref.current?.blur(); } }} />
                </div>
            </div>
        </div>
    );
}

/** JSON (or code) in a monospaced editor; JSON is coloured, invalid JSON is flagged and not saved. */
export function CodeInput({ id, value, json, onCommit, readOnly, label, t, placeholder }: {
    id?: string; value: unknown; json?: boolean; onCommit: (v: unknown) => void; readOnly?: boolean; label: string; t: T; placeholder?: string;
}) {
    const initial = useMemo(() => (json ? (value === undefined ? '' : JSON.stringify(value, null, 2)) : asText(value)), [value, json]);
    const [text, setText] = useState(initial);
    const [focused, setFocused] = useState(false);
    useEffect(() => { if (!focused) { setText(initial); } }, [initial, focused]);
    const err = useMemo(() => {
        if (!json || !text.trim()) { return undefined; }
        try { JSON.parse(text); return undefined; } catch (e) { return (e as Error).message; }
    }, [text, json]);
    const done = () => {
        setFocused(false);
        if (text === initial || err) { return; }
        onCommit(!text.trim() ? undefined : json ? JSON.parse(text) : text);
    };
    return (
        <div onFocus={() => setFocused(true)}>
            {json
                ? <JsonArea id={id} value={text} onChange={setText} onDone={done} onFocus={() => setFocused(true)} readOnly={readOnly} label={label} placeholder={placeholder} invalid={!!err} />
                : <AutoText id={id} value={text} onChange={setText} multiline mono readOnly={readOnly} label={label} placeholder={placeholder} invalid={!!err} onDone={done} />}
            {err && <div className="p-error" role="alert" dir="ltr"><AlertCircle size={12} />{err}</div>}
            {err && !focused && <div className="p-hint">{t('p.notSaved')}</div>}
        </div>
    );
}

/** A value that may be text with tokens or JSON (Compose inputs, a body): JSON stays JSON. */
export function AnyInput({ id, pctx, value, onCommit, multiline, label, placeholder }: { id?: string; pctx: PanelCtx; value: unknown; onCommit: (v: unknown) => void; multiline?: boolean; label: string; placeholder?: string }) {
    if (isObj(value) || Array.isArray(value)) { return <CodeInput id={id} value={value} json onCommit={onCommit} readOnly={pctx.readOnly} label={label} t={pctx.t} />; }
    return <TokenInput id={id} pctx={pctx} value={asText(value)} multiline={multiline} label={label} placeholder={placeholder}
        onCommit={text => onCommit(text === '' ? undefined : looseValue(text, value))} />;
}

/** Schema editor with the designer's "Use sample payload to generate schema". */
export function SchemaInput({ id, pctx, value, onCommit, label }: { id?: string; pctx: PanelCtx; value: unknown; onCommit: (v: unknown) => void; label: string }) {
    const t = pctx.t;
    const [sample, setSample] = useState<string>();
    const sampleErr = useMemo(() => {
        if (sample === undefined || !sample.trim()) { return undefined; }
        try { JSON.parse(sample); return undefined; } catch (e) { return (e as Error).message; }
    }, [sample]);
    return (
        <div className="stack" style={{ gap: 6 }}>
            <CodeInput id={id} value={value} json onCommit={onCommit} readOnly={pctx.readOnly} label={label} t={t} />
            {!pctx.readOnly && sample === undefined && (
                <button type="button" className="p-link" onClick={() => setSample('')}>{t('p.sample')}</button>
            )}
            {sample !== undefined && (
                <div className="p-sample">
                    <div className="small strong">{t('p.sampleDesc')}</div>
                    <textarea className={cx('p-editor p-text mono multi', sampleErr && 'invalid')} rows={6} value={sample} aria-label={t('p.sampleDesc')} spellCheck={false} dir="ltr"
                        onChange={e => setSample(e.target.value)} autoFocus />
                    {sampleErr && <div className="p-error" role="alert" dir="ltr"><AlertCircle size={12} />{sampleErr}</div>}
                    <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        <button type="button" className="btn sm ghost" onClick={() => setSample(undefined)}>{t('common.cancel')}</button>
                        <button type="button" className="btn sm primary" disabled={!sample.trim() || !!sampleErr}
                            onClick={() => { onCommit(schemaFrom(JSON.parse(sample))); setSample(undefined); }}>{t('p.done')}</button>
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * Key-value editor (headers, queries, tracked properties): one row per entry plus an empty row
 * to add one, as in the designer; "Switch to text mode" edits the whole object as JSON.
 */
export function DictEditor({ id, pctx, value, onCommit, label }: { id?: string; pctx: PanelCtx; value: unknown; onCommit: (v: Obj | undefined) => void; label: string }) {
    const t = pctx.t;
    const obj = isObj(value) ? value : undefined;
    const fromValue = (): Array<{ k: string; v: string }> => Object.entries(obj ?? {}).map(([k, v]) => ({ k, v: asText(v) }));
    const [rows, setRows] = useState(fromValue);
    const [textMode, setTextMode] = useState(!isObj(value) && value !== undefined);
    const valueKey = JSON.stringify(value ?? null);
    useEffect(() => { setRows(fromValue()); }, [valueKey]); // eslint-disable-line react-hooks/exhaustive-deps
    const save = (next: Array<{ k: string; v: string }>) => {
        const out: Obj = {};
        for (const r of next) { if (r.k.trim()) { out[r.k.trim()] = looseValue(r.v, obj?.[r.k.trim()]); } }
        const same = JSON.stringify(out) === JSON.stringify(obj ?? {});
        if (!same) { onCommit(Object.keys(out).length ? out : undefined); }
    };
    if (textMode) {
        return (
            <div className="stack" style={{ gap: 4 }}>
                <CodeInput id={id} value={value} json={isObj(value) || value === undefined} onCommit={v => onCommit(v as Obj | undefined)} readOnly={pctx.readOnly} label={label} t={t} />
                {(isObj(value) || value === undefined) && <button type="button" className="p-link" onClick={() => setTextMode(false)}><ListPlus size={12} />{t('p.kvMode')}</button>}
            </div>
        );
    }
    const all = [...rows, { k: '', v: '' }];
    return (
        <div className="p-dict" id={id} role="group" aria-label={label}>
            {all.map((r, i) => (
                <div key={i} className="p-dict-row">
                    <input className="p-editor p-input" value={r.k} placeholder={t('p.ph.key')} aria-label={`${label} · ${t('p.ph.key')} ${i + 1}`} readOnly={pctx.readOnly} dir="ltr"
                        onChange={e => setRows(all.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)).filter((x, j) => j < rows.length || x.k || x.v))}
                        onBlur={() => save(rows)} />
                    <TokenInput pctx={pctx} value={r.v} label={`${label} · ${t('p.ph.value')} ${i + 1}`} placeholder={t('p.ph.value')}
                        onCommit={v => { const next = all.map((x, j) => (j === i ? { ...x, v } : x)).filter((x, j) => j < rows.length || x.k || x.v); setRows(next); save(next); }} />
                    {i < rows.length && !pctx.readOnly
                        ? <button type="button" className="p-row-del" title={t('panel.delete')} aria-label={`${t('panel.delete')} ${r.k}`} onClick={() => { const next = rows.filter((_, j) => j !== i); setRows(next); save(next); }}><Trash2 size={13} /></button>
                        : <span className="p-row-del-space" />}
                </div>
            ))}
            {!pctx.readOnly && <button type="button" className="p-link" onClick={() => setTextMode(true)}><TypeIcon size={12} />{t('p.textMode')}</button>}
        </div>
    );
}

/** Numbers as a comma-separated list (recurrence hours and minutes). */
export function ListInput({ id, pctx, value, onCommit, label, placeholder }: { id?: string; pctx: PanelCtx; value: unknown; onCommit: (v: unknown) => void; label: string; placeholder?: string }) {
    const text = Array.isArray(value) ? value.join(', ') : asText(value);
    return <TokenInput id={id} pctx={pctx} value={text} label={label} placeholder={placeholder}
        onCommit={s => {
            const items = s.split(',').map(x => x.trim()).filter(Boolean);
            onCommit(items.length ? items.map(x => (/^\d+$/.test(x) ? Number(x) : x)) : undefined);
        }} />;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export function WeekdaysInput({ pctx, value, onCommit, label }: { pctx: PanelCtx; value: unknown; onCommit: (v: unknown) => void; label: string }) {
    const on = new Set(Array.isArray(value) ? value.map(String) : []);
    return (
        <div className="p-checks" role="group" aria-label={label}>
            {WEEKDAYS.map(d => (
                <label key={d} className="p-check">
                    <input type="checkbox" checked={on.has(d)} disabled={pctx.readOnly}
                        onChange={e => { const next = WEEKDAYS.filter(x => (x === d ? e.target.checked : on.has(x))); onCommit(next.length ? next : undefined); }} />
                    {pctx.t(`p.day.${d}` as Key)}
                </label>
            ))}
        </div>
    );
}

/** A small menu button (the designer's "More commands" and "New item" menus). */
export function MenuButton({ label, icon, text, items, className }: { label: string; icon?: ReactNode; text?: string; items: Array<{ label: string; icon?: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean }>; className?: string }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const menuId = useId();
    useEffect(() => {
        if (!open) { return; }
        const off = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) { setOpen(false); } };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
        document.addEventListener('mousedown', off);
        document.addEventListener('keydown', key, true);
        return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key, true); };
    }, [open]);
    return (
        <div className="p-menu-wrap" ref={root}>
            <button type="button" className={cx(className ?? 'p-icon-btn', open && 'on')} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
                onClick={() => setOpen(!open)}>{icon}{text && <span>{text}</span>}</button>
            {open && (
                <div className="p-menu" role="menu" id={menuId}>
                    {items.map(it => (
                        <button key={it.label} type="button" role="menuitem" className={cx('p-menu-item', it.danger && 'danger')} disabled={it.disabled}
                            onClick={() => { setOpen(false); it.onClick(); }}>{it.icon}{it.label}</button>
                    ))}
                </div>
            )}
        </div>
    );
}

/** "Advanced parameters": Showing n of m, show one, Show all / Clear all (the designer's picker). */
export function AdvancedPicker({ t, hidden, total, onShow, onShowAll, onClearAll, readOnly }: {
    t: T; hidden: ParamSpec[]; total: number; onShow: (id: string) => void; onShowAll: () => void; onClearAll: () => void; readOnly?: boolean;
}) {
    const id = useId();
    return (
        <div className="p-advanced">
            <label className="p-label" htmlFor={id}>{t('p.advanced')}</label>
            <div className="p-adv-row">
                <select id={id} className="p-editor p-select" value="" disabled={readOnly || !hidden.length} onChange={e => { if (e.target.value) { onShow(e.target.value); } }}>
                    <option value="">{t('p.showing', { n: total - hidden.length, total })}</option>
                    {hidden.map(h => <option key={h.id} value={h.id}>{t(h.label)}</option>)}
                </select>
                <button type="button" className="btn sm ghost" disabled={readOnly || !hidden.length} onClick={onShowAll} title={t('p.showAllTitle')}><Plus size={12} />{t('p.showAll')}</button>
                <button type="button" className="btn sm ghost" disabled={readOnly || hidden.length === total} onClick={onClearAll} title={t('p.clearAllTitle')}>{t('p.clearAll')}</button>
            </div>
        </div>
    );
}
