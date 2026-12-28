/**
 * The type's own tabs of the configuration pane (Settings, Source, Sink, Mapping …): each field with its
 * editor, the rarely used ones under "Advanced"; and the Activities tab of ForEach, Until, If Condition and
 * Switch, with the expression, the cases and the pencil that opens what a case holds.
 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Key } from '../../i18n';
import { panelsOf } from '../../studioLayout';
import { countText } from '../../util';
import type { Apply } from './draft';
import { AnyInput, BoolInput, CodeInput, DictEditor, Field, ListInput, RefInput, RowsInput, SelectInput, TokenInput, WeekdaysInput, type PanelCtx } from './fields';
import { asText, branchSpec, getAt, humanize, isMissing, isObj, paramSpecs, setAt, specsFor, type Obj, type ParamSpec, type Path, type SpecTab } from './model';

/** Writes one place of the draft; a list left empty goes with its last entry. */
const at = (apply: Apply, path: Path) => (v: unknown) => apply(d => {
    setAt(d, path, v);
    const top = String(path[0]);
    if (v === undefined && Array.isArray(d[top]) && !(d[top] as unknown[]).length) { delete d[top]; }
});

/** Numbers stay numbers; an expression or other text stays text. */
const numberOrText = (s: string): unknown => (s.trim() === '' ? undefined : /^-?\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : s);

/** One field's editor, by kind. */
function Editor({ spec, label, pctx, def, apply, id }: { spec: ParamSpec; label: string; pctx: PanelCtx; def: Obj; apply: Apply; id: string }) {
    const t = pctx.t;
    const value = getAt(def, spec.path);
    const set = at(apply, spec.path);
    const placeholder = spec.placeholder ? t(spec.placeholder) : undefined;
    const choice = value === undefined ? undefined : String(value);
    switch (spec.editor) {
        case 'select': return <SelectInput id={id} t={t} label={label} value={choice} options={spec.options ?? []} custom={spec.custom} readOnly={pctx.readOnly} placeholder={t('adf.ph.select')} onChange={set} />;
        case 'number': return <TokenInput id={id} pctx={pctx} value={asText(value)} label={label} placeholder={placeholder} onCommit={s => set(numberOrText(s))} />;
        case 'bool': return <BoolInput id={id} pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'ref': return <RefInput id={id} pctx={pctx} value={value} type={spec.ref!} label={label} onCommit={set} />;
        case 'rows': return <RowsInput id={id} pctx={pctx} value={value} options={spec.options ?? []} label={label} onCommit={set} />;
        case 'dict': return <DictEditor id={id} pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'json': return <CodeInput id={id} value={value} json onCommit={set} readOnly={pctx.readOnly} label={label} t={t} />;
        case 'any': return <AnyInput id={id} pctx={pctx} value={value} multiline={spec.multiline} label={label} placeholder={placeholder} onCommit={set} />;
        case 'weekdays': return <WeekdaysInput pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'list': return <ListInput id={id} pctx={pctx} value={value} label={label} placeholder={placeholder} onCommit={set} />;
        case 'varname': return <SelectInput id={id} t={t} label={label} value={choice} options={[...new Set(pctx.variables)].sort().map(n => ({ value: n, label: n }))} custom readOnly={pctx.readOnly} placeholder={t('adf.ph.select')} onChange={set} />;
        case 'text': case 'token': default:
            return <TokenInput id={id} pctx={pctx} value={asText(value)} label={label} placeholder={placeholder} multiline={spec.multiline} plain={spec.editor === 'text' && spec.path[0] === 'typeProperties' && !!pctx.scope.triggerType} onCommit={s => set(s === '' ? undefined : s)} />;
    }
}

/** Sections the user opened or closed, by id, while the webview lives. */
const opened = new Map<string, boolean>();
/** A heading with a chevron that shows or hides what is under it ("Advanced"). */
export function Fold({ id, title, startOpen = false, children }: { id: string; title: string; startOpen?: boolean; children: ReactNode }) {
    const [open, setOpen] = useState(opened.get(id) ?? startOpen);
    const body = useId();
    return (
        <div className="cfg-fold">
            <button type="button" className="cfg-fold-head" aria-expanded={open} aria-controls={open ? body : undefined} onClick={() => { opened.set(id, !open); setOpen(!open); }}>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}{title}
            </button>
            {open && <div id={body} className="cfg-fold-body">{children}</div>}
        </div>
    );
}

export function SpecFields({ pctx, def, type, tab, apply }: { pctx: PanelCtx; def: Obj; type: string; tab: SpecTab; apply: Apply }) {
    const t = pctx.t;
    const base = useId();
    const known = !!paramSpecs(type);
    const list = specsFor(type, def).filter(s => (s.tab ?? 'settings') === tab);
    if (!list.length) { return <div className="p-empty">{t('adf.noSettings')}</div>; }
    const render = (s: ParamSpec) => {
        const id = `${base}-${s.id}`;
        const label = known ? t(s.label) : humanize(String(s.label));
        return (
            <Field key={s.id} id={id} label={label} required={s.required} info={s.info ? t(s.info) : undefined} missing={isMissing(s, def)} missingText={t('adf.required')}>
                <Editor spec={s} label={label} pctx={pctx} def={def} apply={apply} id={id} />
            </Field>
        );
    };
    const advanced = list.filter(s => s.advanced);
    return (
        <>
            {list.filter(s => !s.advanced).map(render)}
            {advanced.length > 0 && <Fold id="advanced" title={t('adf.advanced')}>{advanced.map(render)}</Fold>}
        </>
    );
}

/** The name of a Switch case: the value the expression is compared with. */
function CaseName({ value, taken, readOnly, label, onRename }: { value: string; taken: (n: string) => boolean; readOnly: boolean; label: string; onRename: (n: string) => void }) {
    const [text, setText] = useState(value);
    useEffect(() => { setText(value); }, [value]);
    const bad = !text.trim() || (text.trim() !== value && taken(text.trim()));
    return <input className={`p-editor p-input${bad ? ' invalid' : ''}`} value={text} readOnly={readOnly} aria-label={label} aria-invalid={bad || undefined} spellCheck={false} dir="ltr"
        onChange={e => setText(e.target.value)} onBlur={() => { if (bad) { setText(value); } else if (text.trim() !== value) { onRename(text.trim()); } }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.stopPropagation(); setText(value); } }} />;
}

/** `node`: the activity on the canvas (its branches); `def`: the draft (its expression and case names). */
export function ActivitiesTab({ pctx, name, type, def, node, itemsOf, apply, onOpen }: {
    pctx: PanelCtx; name: string; type: string; def: Obj; node: Obj; itemsOf: (cid: string) => string[]; apply: Apply; onOpen: (cid: string) => void;
}) {
    const t = pctx.t;
    const id = useId();
    const lt = type.toLowerCase();
    const spec = branchSpec(lt);
    const cases = isObj(def.cases) ? def.cases : {};
    const isSwitch = lt === 'switch';
    const rename = (from: string, to: string) => apply(d => { d.cases = Object.fromEntries(Object.entries(isObj(d.cases) ? d.cases : {}).map(([k, v]) => [k === from ? to : k, v])); });
    const add = () => apply(d => {
        const now = isObj(d.cases) ? d.cases : {};
        let n = Object.keys(now).length + 1;
        while (`Case${n}` in now) { n++; }
        d.cases = { ...now, [`Case${n}`]: { actions: {} } };
    });
    return (
        <>
            {spec && (
                <Field id={id} label={t(spec.label)} required missing={isMissing(spec, def)} missingText={t('adf.required')}>
                    <Editor spec={spec} label={t(spec.label)} pctx={pctx} def={def} apply={apply} id={id} />
                </Field>
            )}
            {isSwitch && !pctx.readOnly && <button type="button" className="p-link cfg-add" onClick={add}><Plus size={13} />{t('adf.addCase')}</button>}
            <table className="cfg-table">
                <thead><tr>{spec && <th scope="col">{t('panel.case')}</th>}<th scope="col">{t('adf.activity')}</th><th className="cfg-act"><span className="sr-only">{t('adf.editActivities')}</span></th></tr></thead>
                <tbody>
                    {panelsOf(name, node).map((p, i) => {
                        const items = itemsOf(p.cid);
                        const label = p.kind === 'case' ? p.label! : t((p.kind === 'activities' ? 'adf.activities' : `canvas.${p.kind}`) as Key);
                        return (
                            <tr key={i}>
                                {spec && <td>{p.kind === 'case'
                                    ? <CaseName value={label} readOnly={pctx.readOnly} label={`${t('panel.case')} ${label}`} taken={n => n in cases} onRename={n => rename(label, n)} />
                                    : label}</td>}
                                <td title={items.join(', ')}>{items.length ? countText(t, items.length) : t('adf.noActivities')}</td>
                                <td className="cfg-act">
                                    <button type="button" className="adf-icon-btn" onClick={() => onOpen(p.cid)} title={t('adf.openPanel', { panel: label, name })} aria-label={t('adf.openPanel', { panel: label, name })}><Pencil size={14} /></button>
                                    {p.kind === 'case' && !pctx.readOnly && <button type="button" className="adf-icon-btn" onClick={() => apply(d => { if (isObj(d.cases)) { delete d.cases[label]; } })} title={t('adf.deleteCase', { name: label })} aria-label={t('adf.deleteCase', { name: label })}><Trash2 size={14} /></button>}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </>
    );
}
