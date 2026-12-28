/**
 * Field editors of the configuration pane, after ADF Studio's: the label on the left and its control on the
 * right, dynamic content (an expression) tinted blue with the "Add dynamic content" link under the field in
 * use, checkboxes, references to datasets and linked services, name/value tables and JSON editors.
 * Every editor reports a finished value (on blur, or at once for choices); the pane saves it.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Info, ListPlus, Plus, Trash2, Type as TypeIcon } from 'lucide-react';
import { cx, highlightJson } from '../../util';
import type { T, Key } from '../../i18n';
import { asText, hasTokens, isObj, looseValue, type Obj, type RefType } from './model';
import { openBuilder, type ExprScope } from './builder';

/** What every editor needs: translations, read-only state, known names and what an expression can use here. */
export interface PanelCtx {
    t: T;
    readOnly: boolean;
    variables: string[];
    /** Names already used by the pipeline (or the project), offered while a reference is typed. */
    refs: Record<RefType, string[]>;
    scope: ExprScope;
}

export function InfoTip({ text }: { text: string }) {
    return <span className="p-info" role="img" aria-label={text} title={text}><Info size={13} /></span>;
}

/** A field: its label (required mark, info) on the left, the control on the right. */
export function Field({ id, label, required, missing, info, missingText, children }: { id?: string; label: string; required?: boolean; missing?: boolean; info?: string; missingText?: string; children: ReactNode }) {
    return (
        <div className={cx('p-field', missing && 'missing')}>
            <div className="p-label-row">
                <label className="p-label" htmlFor={id}>{label}{required && <span className="p-req" aria-hidden="true">*</span>}</label>
                {info && <InfoTip text={info} />}
            </div>
            <div className="p-control">{children}{missing && missingText && <div className="p-error">{missingText}</div>}</div>
        </div>
    );
}

/** Grows with its text (single-line ones stay one line high until wrapped). */
function AutoText({ id, value, onChange, onDone, onFocus, multiline, placeholder, readOnly, label, mono, invalid, className, onDynamic }: {
    id?: string; value: string; onChange: (v: string) => void; onDone: () => void; onFocus?: () => void; multiline?: boolean; placeholder?: string; readOnly?: boolean; label: string; mono?: boolean; invalid?: boolean; className?: string;
    /** Alt+Shift+D, as in ADF Studio. */
    onDynamic?: () => void;
}) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) { return; }
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight + 2, multiline ? 420 : 160)}px`;
    }, [value, multiline]);
    return (
        <textarea ref={ref} id={id} className={cx('p-editor p-text', mono && 'mono', multiline && 'multi', invalid && 'invalid', className)} value={value} rows={1}
            placeholder={placeholder} readOnly={readOnly} aria-label={label} aria-invalid={invalid || undefined} spellCheck={false} dir="auto"
            onChange={e => onChange(e.target.value)} onBlur={onDone} onFocus={onFocus}
            onKeyDown={e => {
                if (onDynamic && e.altKey && e.shiftKey && e.code === 'KeyD') { e.preventDefault(); onDynamic(); return; }
                if (e.key === 'Enter' && !multiline && !e.shiftKey) { e.preventDefault(); ref.current?.blur(); }
                if (e.key === 'Escape') { e.stopPropagation(); ref.current?.blur(); }
            }} />
    );
}

/**
 * Text that may hold dynamic content: an expression has ADF Studio's blue tint, and the field in use offers
 * "Add dynamic content" (Alt+Shift+D), which opens the pipeline expression builder. Leaving it saves.
 */
export function TokenInput({ id, pctx, value, onCommit, multiline, placeholder, label, mono, plain }: {
    id?: string; pctx: PanelCtx; value: string; onCommit: (text: string) => void; multiline?: boolean; placeholder?: string; label: string; mono?: boolean;
    /** Data Factory takes no expression here. */
    plain?: boolean;
}) {
    const t = pctx.t;
    const [text, setText] = useState(value);
    const [focused, setFocused] = useState(false);
    useEffect(() => { if (!focused) { setText(value); } }, [value, focused]);
    const dynamic = !plain && hasTokens(text);
    const build = plain || pctx.readOnly ? undefined : () => openBuilder({ title: label, value: text, scope: pctx.scope, onDone: v => { setText(v); if (v !== value) { onCommit(v); } } });
    return (
        <div className="p-dynwrap">
            <AutoText id={id} value={text} onChange={setText} multiline={multiline} placeholder={placeholder} readOnly={pctx.readOnly} label={label} mono={mono || dynamic} className={dynamic ? 'p-dyn' : undefined}
                onDynamic={build} onFocus={() => setFocused(true)} onDone={() => { setFocused(false); if (text !== value) { onCommit(text); } }} />
            {/* The press keeps the field in focus, so what was typed goes into the builder. */}
            {build && focused && <button type="button" className="p-link p-dynlink" tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={build}>{t('adf.dyn.add')} <span dir="ltr">[Alt+Shift+D]</span></button>}
        </div>
    );
}

/** A dataset, linked service, data flow or pipeline by name; the names in use are offered. */
export function RefInput({ id, pctx, value, type, onCommit, label }: { id?: string; pctx: PanelCtx; value: unknown; type: RefType; onCommit: (v: Obj | undefined) => void; label: string }) {
    const cur = isObj(value) ? value : undefined;
    const name = asText(cur?.referenceName);
    const [text, setText] = useState(name);
    const list = useId();
    useEffect(() => { setText(name); }, [name]);
    const done = () => {
        const next = text.trim();
        if (next === name) { setText(name); return; }
        onCommit(next ? { ...cur, referenceName: next, type } : undefined);
    };
    return (
        <>
            <input id={id} className="p-editor p-input" value={text} list={list} readOnly={pctx.readOnly} placeholder={pctx.t('adf.ph.select')} aria-label={label} spellCheck={false} dir="ltr"
                onChange={e => setText(e.target.value)} onBlur={done}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.stopPropagation(); setText(name); } }} />
            <datalist id={list}>{pctx.refs[type].map(n => <option key={n} value={n} />)}</datalist>
        </>
    );
}

/** A yes/no setting: a checkbox, as ADF Studio has it; an expression in its place stays editable text. */
export function BoolInput({ id, pctx, value, onCommit, label }: { id?: string; pctx: PanelCtx; value: unknown; onCommit: (v: unknown) => void; label: string }) {
    if (typeof value === 'string') { return <TokenInput id={id} pctx={pctx} value={value} label={label} onCommit={s => onCommit(looseValue(s, false) === '' ? undefined : looseValue(s, false))} />; }
    return <input id={id} type="checkbox" className="p-box" checked={value === true} disabled={pctx.readOnly} aria-label={label} onChange={e => onCommit(e.target.checked)} />;
}

/** A list of values, one row each ("Field list", "Events"): chosen, or typed when it is an expression. */
export function RowsInput({ id, pctx, value, options, onCommit, label }: { id?: string; pctx: PanelCtx; value: unknown; options: Array<{ value: string }>; onCommit: (v: unknown) => void; label: string }) {
    const t = pctx.t;
    const list = Array.isArray(value) ? value : [];
    if (value !== undefined && (!Array.isArray(value) || list.some(x => typeof x !== 'string'))) { return <CodeInput id={id} value={value} json onCommit={onCommit} readOnly={pctx.readOnly} label={label} t={t} />; }
    const free = options.filter(o => !list.includes(o.value));
    return (
        <div className="p-rows" id={id} role="group" aria-label={label}>
            {!pctx.readOnly && <button type="button" className="p-link" disabled={!free.length} onClick={() => onCommit([...list, free[0].value])}><Plus size={13} />{t('adf.new')}</button>}
            {list.map((v, i) => (
                <div key={i} className="p-rows-row">
                    <SelectInput t={t} label={`${label} ${i + 1}`} value={String(v)} options={options} custom readOnly={pctx.readOnly} onChange={x => onCommit(list.map((y, j) => (j === i ? x : y)).filter(Boolean))} />
                    {!pctx.readOnly && <button type="button" className="p-row-del" title={t('panel.delete')} aria-label={`${t('panel.delete')} ${String(v)}`} onClick={() => { const next = list.filter((_, j) => j !== i); onCommit(next.length ? next : undefined); }}><Trash2 size={13} /></button>}
                </div>
            ))}
        </div>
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

/**
 * Key-value editor (headers, queries, tracked properties): one row per entry plus an empty row
 * to add one; "Switch to text mode" edits the whole object as JSON.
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

/** A button with a small menu ("…", "Add trigger"). */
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
            <button type="button" className={cx(className ?? 'adf-icon-btn', open && 'on')} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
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
