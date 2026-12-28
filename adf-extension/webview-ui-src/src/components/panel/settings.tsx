/**
 * Settings tab: collapsible sections (General, Run after, Security, Tracking) holding only what the
 * activity supports. Each setting writes the ADF JSON: the activity state (state, onInactiveMarkAs), the
 * execution policy (timeout, retry, retryIntervalInSeconds, secureInput, secureOutput), the dependsOn
 * statuses (runAfter here) and the user properties.
 */
import { Fragment, useId, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { cx, isInactive, typeBrand, typeIcon } from '../../util';
import type { Key } from '../../i18n';
import { asText, getAt, isObj, setAt, settingSupport, type Obj } from './model';
import { DictEditor, InfoTip, MenuButton, SelectInput, TokenInput, Toggle, type PanelCtx } from './fields';
import type { Apply } from './parameters';

/** Open sections, kept across nodes (all open at first). */
const expanded = new Set(['general', 'runAfter', 'security', 'tracking']);

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
    const [open, setOpen] = useState(expanded.has(id));
    const body = useId();
    return (
        <div className="set-section">
            <button type="button" className="set-head" aria-expanded={open} aria-controls={body}
                onClick={() => { if (open) { expanded.delete(id); } else { expanded.add(id); } setOpen(!open); }}>
                {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}{title}
            </button>
            {open && <div className="set-body" id={body}>{children}</div>}
            {open && <hr className="set-divider" />}
        </div>
    );
}

function Setting({ label, info, children, id }: { label: string; info?: string; children: ReactNode; id?: string }) {
    return (
        <div className="set-row">
            <div className="p-label-row">
                <label className="p-label" htmlFor={id}>{label}</label>
                {info && <InfoTip text={info} />}
            </div>
            {children}
        </div>
    );
}

/** ADF dependsOn conditions; stored upper-case in the builder's model. */
const STATUSES = ['SUCCEEDED', 'FAILED', 'SKIPPED', 'COMPLETED'] as const;
const STATUS_KEY: Record<string, Key> = { SUCCEEDED: 'ra.succeeded', FAILED: 'ra.failed', SKIPPED: 'ra.skipped', COMPLETED: 'ra.completed' };

/** Run after: one row per activity this one waits for, with the conditions it runs on. */
function RunAfter({ pctx, name, def, siblings, apply }: { pctx: PanelCtx; name: string; def: Obj; siblings: Map<string, Obj>; apply: Apply }) {
    const t = pctx.t;
    const ra = isObj(def.runAfter) ? def.runAfter : {};
    const preds = Object.keys(ra);
    const [open, setOpen] = useState<string | undefined>(preds[0]);
    // Steps that already wait (directly or not) on this one would make a cycle.
    const dependents = useMemo(() => {
        const out = new Set<string>([name]);
        let grew = true;
        while (grew) {
            grew = false;
            for (const [n, a] of siblings) {
                if (out.has(n)) { continue; }
                if (Object.keys(isObj(a.runAfter) ? a.runAfter : {}).some(p => out.has(p))) { out.add(n); grew = true; }
            }
        }
        return out;
    }, [name, siblings]);
    const candidates = [...siblings.keys()].filter(n => !dependents.has(n) && !preds.includes(n));
    const statusesOf = (p: string) => (Array.isArray(ra[p]) ? (ra[p] as unknown[]).map(x => String(x).toUpperCase()) : []);
    const has = (p: string, st: string) => statusesOf(p).includes(st);
    return (
        <div className="ra-config">
            {!preds.length && <div className="p-hint">{t('ra.first')}</div>}
            {preds.map(p => {
                const pa = siblings.get(p);
                const type = String(pa?.type ?? '');
                const isOpen = open === p;
                return (
                    <div key={p} className={cx('ra-item', isOpen && 'open')}>
                        <div className="ra-item-head">
                            <button type="button" className="ra-item-toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : p)}
                                aria-label={t(isOpen ? 'canvas.collapse' : 'canvas.expand', { name: p })}>
                                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                <span className="ra-item-icon" style={{ background: typeBrand(type, pa) }}>{typeIcon(type, 12, pa)}</span>
                                <span className="ra-item-name" dir="ltr">{p}</span>
                                <span className="ra-lights static" aria-hidden="true">
                                    {(['SUCCEEDED', 'COMPLETED', 'SKIPPED', 'FAILED'] as const).map(st => <i key={st} className={cx('ra-dot', has(p, st) && `on ${st.toLowerCase()}`)} />)}
                                </span>
                            </button>
                            {!pctx.readOnly && (
                                <button type="button" className="p-row-del" disabled={preds.length < 2} title={preds.length < 2 ? t('ra.lastStatus') : t('panel.delete')} aria-label={`${t('panel.delete')} ${p}`}
                                    onClick={() => apply(d => { setAt(d, ['runAfter', p], undefined); if (!isObj(d.runAfter)) { d.runAfter = {}; } })}><Trash2 size={13} /></button>
                            )}
                        </div>
                        {isOpen && (
                            <div className="ra-statuses" role="group" aria-label={t('ra.statusesOf', { name: p })}>
                                {STATUSES.map(st => {
                                    const on = has(p, st);
                                    const last = on && statusesOf(p).length === 1;
                                    return (
                                        <label key={st} className={cx('p-check', `ra-st-${st.toLowerCase()}`)} title={last ? t('ra.lastStatus') : undefined}>
                                            <input type="checkbox" checked={on} disabled={pctx.readOnly || last}
                                                onChange={e => apply(d => {
                                                    const cur = statusesOf(p).filter(x => x !== st);
                                                    setAt(d, ['runAfter', p], e.target.checked ? [...cur, st] : cur);
                                                })} />
                                            <i className={cx('ra-dot on', st.toLowerCase())} aria-hidden="true" />
                                            {t(STATUS_KEY[st])}
                                        </label>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                );
            })}
            {!pctx.readOnly && candidates.length > 0 && (
                <MenuButton label={t('ra.select')} text={t('ra.select')} icon={<Plus size={13} />} className="btn sm ghost"
                    items={candidates.map(c => ({ label: c, icon: <span className="ra-item-icon sm" style={{ background: typeBrand(String(siblings.get(c)?.type ?? ''), siblings.get(c)) }}>{typeIcon(String(siblings.get(c)?.type ?? ''), 10, siblings.get(c))}</span>, onClick: () => { apply(d => { setAt(d, ['runAfter', c], ['SUCCEEDED']); }); setOpen(c); } }))} />
            )}
        </div>
    );
}

/** A setting that is a duration / number / text (empty removes it). */
function TextSetting({ pctx, label, info, def, path, apply, placeholder }: { pctx: PanelCtx; label: string; info?: string; def: Obj; path: string[]; apply: Apply; placeholder?: string }) {
    const id = useId();
    return (
        <Setting id={id} label={label} info={info}>
            <TokenInput id={id} pctx={pctx} value={asText(getAt(def, path))} label={label} placeholder={placeholder}
                onCommit={s => apply(d => { setAt(d, path, s.trim() === '' ? undefined : /^\d+$/.test(s.trim()) ? Number(s.trim()) : s.trim()); })} />
        </Setting>
    );
}

/** userProperties is a list of { name, value } in ADF; the editor works on names and values. */
const userPropsOf = (v: unknown): Obj | undefined => {
    const out: Obj = {};
    for (const p of Array.isArray(v) ? v : []) { if (isObj(p) && typeof p.name === 'string' && p.name) { out[p.name] = p.value ?? ''; } }
    return Object.keys(out).length ? out : undefined;
};

/** What the run records for an activity that is deactivated. */
const MARK_AS: Array<{ value: string; label: Key }> = [
    { value: 'Succeeded', label: 'adf.markAs.succeeded' }, { value: 'Failed', label: 'adf.markAs.failed' }, { value: 'Skipped', label: 'adf.markAs.skipped' },
];

export function SettingsTab({ pctx, name, def, type, isTrigger, siblings, apply }: {
    pctx: PanelCtx; name: string; def: Obj; type: string; isTrigger: boolean; siblings: Map<string, Obj>; apply: Apply;
}) {
    const t = pctx.t;
    const sup = useMemo(() => settingSupport(type, def, isTrigger), [type, isTrigger]); // eslint-disable-line react-hooks/exhaustive-deps
    const toggle = (label: string, on: boolean, set: (on: boolean) => void, info?: string) => (
        <Setting label={label} info={info}><Toggle t={t} label={label} on={on} readOnly={pctx.readOnly} onChange={set} /></Setting>
    );

    const inactive = isInactive(def);
    const ids = { markAs: useId(), userProps: useId() };
    const general: ReactNode[] = [
        sup.state && <Fragment key="state">{toggle(t('adf.set.active'), !inactive, v => apply(d => { setAt(d, ['state'], v ? undefined : 'Inactive'); setAt(d, ['onInactiveMarkAs'], v ? undefined : 'Succeeded'); }), t('adf.set.activeInfo'))}</Fragment>,
        sup.state && inactive && (
            <Setting key="markAs" id={ids.markAs} label={t('adf.set.markAs')} info={t('adf.set.markAsInfo')}>
                <SelectInput id={ids.markAs} t={t} label={t('adf.set.markAs')} readOnly={pctx.readOnly} value={asText(def.onInactiveMarkAs) || 'Succeeded'} options={MARK_AS}
                    onChange={v => apply(d => setAt(d, ['onInactiveMarkAs'], v ?? 'Succeeded'))} />
            </Setting>
        ),
        sup.timeout && <TextSetting key="timeout" pctx={pctx} label={t('set.timeout')} info={t('adf.set.timeoutInfo')} def={def} path={['policy', 'timeout']} apply={apply} placeholder={t('adf.ph.timeout')} />,
        sup.retry && <TextSetting key="retry" pctx={pctx} label={t('adf.set.retry')} info={t('adf.set.retryInfo')} def={def} path={['policy', 'retry']} apply={apply} placeholder="0" />,
        sup.retry && <TextSetting key="retryInt" pctx={pctx} label={t('adf.set.retryInterval')} info={t('adf.set.retryIntervalInfo')} def={def} path={['policy', 'retryIntervalInSeconds']} apply={apply} placeholder="30" />,
    ].filter(Boolean);

    const security: ReactNode[] = [
        sup.secureInputs && <Fragment key="si">{toggle(t('set.secureInputs'), getAt(def, ['policy', 'secureInput']) === true, v => apply(d => setAt(d, ['policy', 'secureInput'], v ? true : undefined)), t('set.secureInputsInfo'))}</Fragment>,
        sup.secureOutputs && <Fragment key="so">{toggle(t('set.secureOutputs'), getAt(def, ['policy', 'secureOutput']) === true, v => apply(d => setAt(d, ['policy', 'secureOutput'], v ? true : undefined)), t('set.secureOutputsInfo'))}</Fragment>,
    ].filter(Boolean);

    const tracking: ReactNode[] = [
        sup.userProperties && (
            <Setting key="up" id={ids.userProps} label={t('set.tracked')} info={t('adf.set.userPropsInfo')}>
                <DictEditor id={ids.userProps} pctx={pctx} value={userPropsOf(def.userProperties)} label={t('set.tracked')}
                    onCommit={v => apply(d => { setAt(d, ['userProperties'], isObj(v) ? Object.entries(v).map(([name, value]) => ({ name, value })) : undefined); })} />
            </Setting>
        ),
    ].filter(Boolean);

    return (
        <div className="set-tab">
            {general.length > 0 && <Section id="general" title={t('set.general')}>{general}</Section>}
            {sup.runAfter && <Section id="runAfter" title={t('set.runAfter')}><RunAfter pctx={pctx} name={name} def={def} siblings={siblings} apply={apply} /></Section>}
            {security.length > 0 && <Section id="security" title={t('set.security')}>{security}</Section>}
            {tracking.length > 0 && <Section id="tracking" title={t('set.tracking')}>{tracking}</Section>}
        </div>
    );
}
