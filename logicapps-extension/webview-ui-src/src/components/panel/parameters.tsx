/**
 * Parameters tab: the operation's parameters as the designer shows them (manifest order, required
 * marks, advanced ones on request), Initialize variable's variable list, a Switch case's "Equals",
 * and for connectors (no manifest here) their connection and every input as an editable field.
 */
import { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { Key } from '../../i18n';
import { FluentIcon } from '../../util';
import { asText, getAt, humanize, isObj, paramSpecs, setAt, type Obj, type ParamSpec, type Path } from './model';
import { AdvancedPicker, AnyInput, CodeInput, DictEditor, Field, ListInput, SchemaInput, SelectInput, TokenInput, WeekdaysInput, type PanelCtx } from './fields';
import { ConditionInput } from './condition';

export type Apply = (mutate: (d: Obj) => void) => void;
const at = (apply: Apply, path: Path) => (v: unknown) => apply(d => { setAt(d, path, v); });

/** Numbers stay numbers; an expression or other text stays text. */
const numberOrText = (s: string): unknown => (s.trim() === '' ? undefined : /^-?\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : s);

const VAR_TYPES = ['array', 'boolean', 'float', 'integer', 'object', 'string'] as const;

/** The designer's variable list: each variable is a heading row (chevron, name, type) that opens its fields. */
function Variables({ pctx, value, apply, path }: { pctx: PanelCtx; value: unknown; apply: Apply; path: Path }) {
    const t = pctx.t;
    const list = Array.isArray(value) ? value as Obj[] : [];
    const base = useId();
    // Explicit choices by index; otherwise a lone variable is open and the rest are folded.
    const [open, setOpen] = useState<Record<number, boolean>>({});
    const isOpen = (i: number) => open[i] ?? list.length === 1;
    return (
        <div className="stack" style={{ gap: 10 }}>
            {list.map((v, i) => {
                const expanded = isOpen(i);
                const name = asText(v.name);
                const shown = name || t('p.newVariable');
                return (
                    <div key={i} className={`p-group p-var${expanded ? ' open' : ''}`}>
                        <div className="p-var-head">
                            <button type="button" className="p-var-toggle" aria-expanded={expanded} aria-controls={`${base}-b${i}`}
                                title={t(expanded ? 'canvas.collapse' : 'canvas.expand', { name: shown })}
                                onClick={() => setOpen(o => ({ ...o, [i]: !expanded }))}>
                                {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                <span className={`p-var-name${name ? '' : ' empty'}`}>{shown}</span>
                            </button>
                            {asText(v.type) && <span className="p-var-type">{asText(v.type).toLowerCase()}</span>}
                            {!pctx.readOnly && (
                                <button type="button" className="p-row-del" disabled={list.length <= 1}
                                    title={list.length <= 1 ? t('p.cannotDeleteLastVariable') : t('panel.delete')} aria-label={`${t('panel.delete')} ${shown}`}
                                    onClick={() => { setOpen({}); apply(d => { setAt(d, [...path, i], undefined); }); }}><Trash2 size={13} /></button>
                            )}
                        </div>
                        {expanded && (
                            <div id={`${base}-b${i}`} className="p-var-body">
                                <Field id={`${base}-n${i}`} label={t('p.name')} required>
                                    <TokenInput id={`${base}-n${i}`} pctx={pctx} value={name} label={t('p.name')} placeholder={t('p.ph.varName')} onCommit={at(apply, [...path, i, 'name'])} />
                                </Field>
                                <Field id={`${base}-t${i}`} label={t('p.type')} required>
                                    <SelectInput id={`${base}-t${i}`} t={t} label={t('p.type')} readOnly={pctx.readOnly} value={asText(v.type).toLowerCase()} placeholder={t('p.ph.choose')}
                                        options={VAR_TYPES.map(x => ({ value: x, label: `p.vt.${x}` as Key }))} onChange={at(apply, [...path, i, 'type'])} />
                                </Field>
                                <Field id={`${base}-v${i}`} label={t('p.value')}>
                                    <AnyInput id={`${base}-v${i}`} pctx={pctx} value={v.value} label={t('p.value')} placeholder={t('p.ph.varValue')} onCommit={at(apply, [...path, i, 'value'])} />
                                </Field>
                            </div>
                        )}
                    </div>
                );
            })}
            {!pctx.readOnly && (
                <button type="button" className="p-link" onClick={() => {
                    // A new variable opens expanded; the others keep their current state.
                    setOpen(Object.fromEntries([...list.keys()].map(i => [i, isOpen(i)]).concat([[list.length, true]])));
                    apply(d => { setAt(d, [...path, list.length], { name: '', type: 'string' }); });
                }}>
                    <Plus size={12} />{t('p.addVariable')}
                </button>
            )}
        </div>
    );
}

/** One parameter's editor, by kind. */
function Editor({ spec, label, pctx, def, apply, id }: { spec: ParamSpec; label: string; pctx: PanelCtx; def: Obj; apply: Apply; id: string }) {
    const t = pctx.t;
    const value = getAt(def, spec.path);
    const set = at(apply, spec.path);
    const placeholder = spec.placeholder ? t(spec.placeholder) : undefined;
    switch (spec.editor) {
        case 'readonly': return <div id={id} className="p-editor readonly p-static">{placeholder}</div>;
        case 'select': return <SelectInput id={id} t={t} label={label} value={value === undefined ? undefined : String(value)} options={spec.options ?? []} custom={spec.custom} readOnly={pctx.readOnly} placeholder={t('p.ph.choose')} onChange={set} />;
        case 'number': return <TokenInput id={id} pctx={pctx} value={asText(value)} label={label} placeholder={placeholder} onCommit={s => set(numberOrText(s))} />;
        case 'dict': return <DictEditor id={id} pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'json': return <CodeInput id={id} value={value} json onCommit={set} readOnly={pctx.readOnly} label={label} t={t} />;
        case 'code': return <CodeInput id={id} value={value} onCommit={set} readOnly={pctx.readOnly} label={label} t={t} />;
        case 'schema': return <SchemaInput id={id} pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'any': return <AnyInput id={id} pctx={pctx} value={value} multiline={spec.multiline} label={label} placeholder={placeholder} onCommit={set} />;
        case 'condition': return <ConditionInput pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'variables': return <Variables pctx={pctx} value={value} apply={apply} path={spec.path} />;
        case 'weekdays': return <WeekdaysInput pctx={pctx} value={value} label={label} onCommit={set} />;
        case 'list': return <ListInput id={id} pctx={pctx} value={value} label={label} placeholder={placeholder} onCommit={set} />;
        case 'varname': {
            const names = [...new Set(pctx.variables)].sort();
            return <SelectInput id={id} t={t} label={label} value={value === undefined ? undefined : String(value)} options={names.map(n => ({ value: n, label: n }))} custom readOnly={pctx.readOnly} placeholder={t('p.ph.choose')} onChange={set} />;
        }
        case 'text': case 'token': default:
            return <TokenInput id={id} pctx={pctx} value={asText(value)} label={label} placeholder={placeholder} multiline={spec.multiline} onCommit={s => set(s === '' ? undefined : s)} />;
    }
}

/** A connector input without a manifest: its editor follows the value. */
function genericSpec(key: string, value: unknown, path: Path): ParamSpec {
    const editor = typeof value === 'number' ? 'number'
        : isObj(value) && Object.values(value).every(v => ['string', 'number', 'boolean'].includes(typeof v)) ? 'dict'
            : isObj(value) || Array.isArray(value) ? 'json' : 'any';
    return { id: path.join('.'), path, label: key as Key, editor };
}

function ConnectionInfo({ pctx, name, operation }: { pctx: PanelCtx; name?: string; operation?: string }) {
    const t = pctx.t;
    if (!name && !operation) { return null; }
    return (
        <div className="p-connection">
            <FluentIcon id="linkMultiple" size={16} />
            <div style={{ minWidth: 0 }}>
                {name && <div className="ellipsis"><span className="muted">{t('p.connection')}: </span><span className="mono" dir="ltr">{name}</span></div>}
                {operation && <div className="ellipsis small"><span className="muted">{t('p.operation')}: </span><span className="mono" dir="ltr">{operation}</span></div>}
            </div>
        </div>
    );
}

export function ParametersTab({ pctx, def, type, isTrigger, apply, caseKey, nodeKey }: {
    pctx: PanelCtx; def: Obj; type: string; isTrigger: boolean; apply: Apply; caseKey?: string; nodeKey: string;
}) {
    const t = pctx.t;
    const base = useId();
    const [shown, setShown] = useState<Set<string>>(new Set());
    useEffect(() => { setShown(new Set()); }, [nodeKey]);

    if (caseKey !== undefined) {
        const path: Path = ['cases', caseKey, 'case'];
        return (
            <div className="p-params">
                <Field id={`${base}-case`} label={t('p.equals')} required>
                    <TokenInput id={`${base}-case`} pctx={pctx} value={asText(getAt(def, path))} label={t('p.equals')} onCommit={s => apply(d => { setAt(d, path, s === '' ? '' : numberOrText(s)); })} />
                </Field>
            </div>
        );
    }

    const specs = paramSpecs(type, def, isTrigger);
    if (specs === 'none') { return <div className="p-empty">{t('p.none')}</div>; }

    let list: ParamSpec[];
    let header: JSX.Element | null = null;
    if (specs) {
        list = specs.filter(s => !s.when || s.when(def));
    } else {
        // Connectors and unknown operations: their inputs as they are.
        const inputs = def.inputs;
        const lt = type.toLowerCase();
        if (lt === 'serviceprovider') {
            const cfg = getAt(def, ['inputs', 'serviceProviderConfiguration']);
            header = <ConnectionInfo pctx={pctx} name={asText(getAt(cfg, ['connectionName'])) || undefined} operation={asText(getAt(cfg, ['operationId'])) || undefined} />;
            const ps = getAt(def, ['inputs', 'parameters']);
            list = isObj(ps) ? Object.entries(ps).map(([k, v]) => genericSpec(k, v, ['inputs', 'parameters', k])) : [];
        } else if (lt.startsWith('apiconnection')) {
            const conn = getAt(def, ['inputs', 'host', 'connection']);
            const ref = asText(getAt(conn, ['referenceName']) ?? getAt(conn, ['name']));
            const op = [asText(getAt(def, ['inputs', 'method'])).toUpperCase(), asText(getAt(def, ['inputs', 'path']))].filter(Boolean).join(' ');
            header = <ConnectionInfo pctx={pctx} name={ref || undefined} operation={op || undefined} />;
            list = isObj(inputs) ? Object.entries(inputs).filter(([k]) => !['host', 'method', 'path'].includes(k)).map(([k, v]) => genericSpec(k, v, ['inputs', k])) : [];
        } else if (isObj(inputs)) {
            list = Object.entries(inputs).map(([k, v]) => genericSpec(k, v, ['inputs', k]));
        } else if (inputs !== undefined) {
            list = [{ id: 'inputs', path: ['inputs'], label: 'p.inputs', editor: 'any', multiline: true }];
        } else {
            list = [];
        }
        if (!list.length && !header) { return <div className="p-empty">{t('p.none')}</div>; }
    }

    const advanced = list.filter(s => s.advanced);
    const visible = (s: ParamSpec) => !s.advanced || shown.has(s.id) || getAt(def, s.path) !== undefined;
    const hidden = advanced.filter(s => !visible(s));
    const labelOf = (s: ParamSpec) => (specs ? t(s.label) : humanize(String(s.label)));
    const render = (s: ParamSpec) => {
        const id = `${base}-${s.id}`;
        const remove = s.advanced && !pctx.readOnly
            ? () => { setShown(prev => { const n = new Set(prev); n.delete(s.id); return n; }); if (getAt(def, s.path) !== undefined) { apply(d => { setAt(d, s.path, undefined); }); } }
            : undefined;
        return (
            <Field key={s.id} id={id} label={labelOf(s)} required={s.required} info={s.info ? t(s.info) : undefined}
                onRemove={remove} removeLabel={t('p.removeParam', { name: labelOf(s) })}>
                <Editor spec={s} label={labelOf(s)} pctx={pctx} def={def} apply={apply} id={id} />
            </Field>
        );
    };
    return (
        <div className="p-params">
            {header}
            {list.filter(s => !s.advanced).map(render)}
            {advanced.length > 0 && (
                <AdvancedPicker t={t} hidden={hidden} total={advanced.length} readOnly={pctx.readOnly}
                    onShow={id => setShown(prev => new Set([...prev, id]))}
                    onShowAll={() => setShown(new Set(advanced.map(s => s.id)))}
                    onClearAll={() => {
                        setShown(new Set());
                        if (advanced.some(s => getAt(def, s.path) !== undefined)) { apply(d => { for (const s of advanced) { setAt(d, s.path, undefined); } }); }
                    }} />
            )}
            {advanced.filter(visible).map(render)}
        </div>
    );
}
