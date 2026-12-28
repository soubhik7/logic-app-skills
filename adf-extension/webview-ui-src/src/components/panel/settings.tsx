/**
 * General and User properties, the tabs every activity has: name, description, state (active or inactive),
 * the execution policy (timeout, retry, interval, secure input and output), and under them what ADF Studio
 * shows only as links on the canvas (the dependencies) and what this builder knows about the activity.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { ChromeIcon, type ChromeIconId } from '../../icons/adf';
import { isInactive, safeHttps, typeIcon } from '../../util';
import type { Key } from '../../i18n';
import type { Apply } from './draft';
import { DictEditor, Field, MenuButton, SelectInput, TokenInput, type PanelCtx } from './fields';
import { asText, getAt, isObj, opInfo, setAt, settingSupport, type Obj } from './model';

const BAD_NAME = /[<>%&\\?/]/;
export function NameField({ pctx, name, onRename }: { pctx: PanelCtx; name: string; onRename: (n: string) => Promise<boolean> }) {
    const t = pctx.t;
    const id = useId();
    const [text, setText] = useState(name);
    const [bad, setBad] = useState(false);
    useEffect(() => { setText(name); setBad(false); }, [name]);
    const done = () => {
        const next = text.trim().replace(/\s+/g, '_');
        if (next === name) { setText(name); setBad(false); return; }
        if (!next || next.length > 80 || BAD_NAME.test(next)) { setBad(true); return; }
        setBad(false);
        setText(next);
        void onRename(next).then(ok => { if (!ok) { setText(name); } });
    };
    return (
        <Field id={id} label={t('p.name')} required>
            <input id={id} className={`p-editor p-input cfg-name${bad ? ' invalid' : ''}`} value={text} readOnly={pctx.readOnly} maxLength={80} spellCheck={false} dir="ltr" aria-label={t('p.name')} aria-invalid={bad || undefined}
                onChange={e => { setText(e.target.value); setBad(false); }} onBlur={done}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(name); setBad(false); } }} />
            {bad && <div className="p-error" role="alert"><AlertCircle size={12} />{t('panel.titleInvalid')}</div>}
        </Field>
    );
}

export function DescriptionField({ pctx, value, onCommit }: { pctx: PanelCtx; value: string; onCommit: (v: string) => void }) {
    const id = useId();
    const [text, setText] = useState(value);
    useEffect(() => { setText(value); }, [value]);
    const label = pctx.t('panel.desc');
    return (
        <Field id={id} label={label}>
            <textarea id={id} className="p-editor p-text cfg-desc" rows={2} value={text} readOnly={pctx.readOnly} dir="auto" aria-label={label} onChange={e => setText(e.target.value)}
                onBlur={() => { if (text.trim() !== value) { onCommit(text.trim()); } }}
                onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(value); } }} />
        </Field>
    );
}

/** A policy value that is a duration or a number (empty removes it). */
function PolicyText({ pctx, label, info, def, path, apply, placeholder }: { pctx: PanelCtx; label: string; info?: string; def: Obj; path: string[]; apply: Apply; placeholder?: string }) {
    const id = useId();
    return (
        <Field id={id} label={label} info={info}>
            <TokenInput id={id} pctx={pctx} value={asText(getAt(def, path))} label={label} placeholder={placeholder}
                onCommit={s => apply(d => { setAt(d, path, s.trim() === '' ? undefined : /^\d+$/.test(s.trim()) ? Number(s.trim()) : s.trim()); })} />
        </Field>
    );
}

function PolicyCheck({ pctx, label, info, def, flag, apply }: { pctx: PanelCtx; label: string; info: string; def: Obj; flag: string; apply: Apply }) {
    const id = useId();
    return (
        <Field id={id} label={label} info={info}>
            <input id={id} type="checkbox" className="p-box" checked={getAt(def, ['policy', flag]) === true} disabled={pctx.readOnly} aria-label={label} onChange={e => apply(d => { setAt(d, ['policy', flag], e.target.checked ? true : undefined); })} />
        </Field>
    );
}

/** What the run records for an activity that is deactivated. */
const MARK_AS: Array<{ value: string; label: Key }> = [{ value: 'Succeeded', label: 'adf.markAs.succeeded' }, { value: 'Failed', label: 'adf.markAs.failed' }, { value: 'Skipped', label: 'adf.markAs.skipped' }];

export function LearnMore({ pctx, type }: { pctx: PanelCtx; type: string }) {
    const docs = safeHttps(opInfo(type).docs ?? '');
    return docs ? <a className="cfg-learn" href={docs} target="_blank" rel="noreferrer">{pctx.t('about.learnMore')}<ExternalLink size={12} /></a> : null;
}

export function GeneralTab({ pctx, name, def, type, apply, onRename }: { pctx: PanelCtx; name: string; def: Obj; type: string; apply: Apply; onRename: (n: string) => Promise<boolean> }) {
    const t = pctx.t;
    const sup = settingSupport(type);
    const off = isInactive(def);
    const ids = { state: useId(), markAs: useId() };
    const note = opInfo(type).note;
    const state = (active: boolean) => apply(d => { setAt(d, ['state'], active ? undefined : 'Inactive'); setAt(d, ['onInactiveMarkAs'], active ? undefined : 'Succeeded'); });
    return (
        <>
            <div className="cfg-named"><NameField pctx={pctx} name={name} onRename={onRename} /><LearnMore pctx={pctx} type={type} /></div>
            <DescriptionField pctx={pctx} value={typeof def.description === 'string' ? def.description : ''} onCommit={v => apply(d => { if (v) { d.description = v; } else { delete d.description; } })} />
            <div className="p-field">
                <div className="p-label-row"><span className="p-label" id={ids.state}>{t('adf.state')}</span></div>
                <div className="p-control cfg-radios" role="radiogroup" aria-labelledby={ids.state} title={t('adf.set.activeInfo')}>
                    <label className="p-check"><input type="radio" name={ids.state} checked={!off} disabled={pctx.readOnly} onChange={() => state(true)} />{t('adf.active')}</label>
                    <label className="p-check"><input type="radio" name={ids.state} checked={off} disabled={pctx.readOnly} onChange={() => state(false)} />{t('adf.inactive')}</label>
                </div>
            </div>
            {off && (
                <Field id={ids.markAs} label={t('adf.set.markAs')} info={t('adf.set.markAsInfo')}>
                    <SelectInput id={ids.markAs} t={t} label={t('adf.set.markAs')} readOnly={pctx.readOnly} value={asText(def.onInactiveMarkAs) || 'Succeeded'} options={MARK_AS} onChange={v => apply(d => { setAt(d, ['onInactiveMarkAs'], v ?? 'Succeeded'); })} />
                </Field>
            )}
            {sup.timeout && <PolicyText pctx={pctx} label={t('set.timeout')} info={t('adf.set.timeoutInfo')} def={def} path={['policy', 'timeout']} apply={apply} placeholder="0.12:00:00" />}
            {sup.retry && <PolicyText pctx={pctx} label={t('adf.set.retry')} info={t('adf.set.retryInfo')} def={def} path={['policy', 'retry']} apply={apply} placeholder="0" />}
            {sup.retry && <PolicyText pctx={pctx} label={t('adf.set.retryInterval')} info={t('adf.set.retryIntervalInfo')} def={def} path={['policy', 'retryIntervalInSeconds']} apply={apply} placeholder="30" />}
            {sup.secure && <PolicyCheck pctx={pctx} label={t('adf.secureOutput')} info={t('set.secureOutputsInfo')} def={def} flag="secureOutput" apply={apply} />}
            {sup.secure && <PolicyCheck pctx={pctx} label={t('adf.secureInput')} info={t('set.secureInputsInfo')} def={def} flag="secureInput" apply={apply} />}
            {note && <p className="cfg-note" dir="auto">{t(note)}</p>}
        </>
    );
}

/** ADF's dependency conditions, stored upper-case in the builder's model, with the icon of their handle. */
const STATUSES: Array<{ id: string; key: Key; icon: ChromeIconId }> = [
    { id: 'SUCCEEDED', key: 'ra.succeeded', icon: 'success' }, { id: 'FAILED', key: 'ra.failed', icon: 'failure' }, { id: 'COMPLETED', key: 'ra.completed', icon: 'completion' }, { id: 'SKIPPED', key: 'ra.skipped', icon: 'skip' },
];

/** One row per activity this one waits for, with the conditions it runs on (the links that end at its card). */
export function Dependencies({ pctx, name, def, siblings, apply }: { pctx: PanelCtx; name: string; def: Obj; siblings: Map<string, Obj>; apply: Apply }) {
    const t = pctx.t;
    const ra = isObj(def.runAfter) ? def.runAfter : {};
    const preds = Object.keys(ra);
    // Activities that already wait (directly or not) for this one would make a loop.
    const dependents = useMemo(() => {
        const out = new Set<string>([name]);
        for (let grew = true; grew;) {
            grew = false;
            for (const [n, a] of siblings) {
                if (!out.has(n) && Object.keys(isObj(a.runAfter) ? a.runAfter : {}).some(p => out.has(p))) { out.add(n); grew = true; }
            }
        }
        return out;
    }, [name, siblings]);
    const candidates = [...siblings.keys()].filter(n => !dependents.has(n) && !preds.includes(n));
    const statusesOf = (p: string) => (Array.isArray(ra[p]) ? (ra[p] as unknown[]).map(x => String(x).toUpperCase()) : []);
    return (
        <div className="cfg-deps">
            {!preds.length && <div className="p-hint">{t('ra.first')}</div>}
            {preds.map(p => (
                <div key={p} className="cfg-dep" role="group" aria-label={t('ra.statusesOf', { name: p })}>
                    <span className="cfg-dep-name" dir="ltr">{typeIcon(String(siblings.get(p)?.type ?? ''), 16)}{p}</span>
                    {STATUSES.map(st => {
                        const on = statusesOf(p).includes(st.id);
                        const last = on && statusesOf(p).length === 1;
                        return (
                            <label key={st.id} className={`p-check c-${st.id}`} title={last ? t('ra.lastStatus') : undefined}>
                                <input type="checkbox" checked={on} disabled={pctx.readOnly || last} onChange={e => apply(d => { const cur = statusesOf(p).filter(x => x !== st.id); setAt(d, ['runAfter', p], e.target.checked ? [...cur, st.id] : cur); })} />
                                <ChromeIcon id={st.icon} size={12} />{t(st.key)}
                            </label>
                        );
                    })}
                    {!pctx.readOnly && <button type="button" className="p-row-del" title={t('panel.delete')} aria-label={`${t('panel.delete')} ${p}`} onClick={() => apply(d => { setAt(d, ['runAfter', p], undefined); if (!isObj(d.runAfter)) { d.runAfter = {}; } })}><Trash2 size={13} /></button>}
                </div>
            ))}
            {!pctx.readOnly && candidates.length > 0 && (
                <MenuButton label={t('ra.select')} text={t('ra.select')} icon={<Plus size={13} />} className="p-link"
                    items={candidates.map(c => ({ label: c, icon: typeIcon(String(siblings.get(c)?.type ?? ''), 16), onClick: () => apply(d => { setAt(d, ['runAfter', c], ['SUCCEEDED']); }) }))} />
            )}
        </div>
    );
}

/** userProperties is a list of { name, value } in ADF; the editor works on names and values. */
const userPropsOf = (v: unknown): Obj | undefined => {
    const out: Obj = {};
    for (const p of Array.isArray(v) ? v : []) { if (isObj(p) && typeof p.name === 'string' && p.name) { out[p.name] = p.value ?? ''; } }
    return Object.keys(out).length ? out : undefined;
};
export const userPropCount = (def: Obj): number => Object.keys(userPropsOf(def.userProperties) ?? {}).length;

export function UserProperties({ pctx, def, apply }: { pctx: PanelCtx; def: Obj; apply: Apply }) {
    const t = pctx.t;
    return (
        <>
            <p className="cfg-note" dir="auto">{t('adf.set.userPropsInfo')}</p>
            <DictEditor pctx={pctx} value={userPropsOf(def.userProperties)} label={t('adf.tab.user')} onCommit={v => apply(d => { setAt(d, ['userProperties'], isObj(v) ? Object.entries(v).map(([name, value]) => ({ name, value })) : undefined); })} />
        </>
    );
}
