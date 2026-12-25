/**
 * Settings tab, as in the designer: collapsible sections (General, Data handling, Networking, Run
 * after, Security, Tracking) holding only the settings the operation supports (its manifest). Each
 * setting writes the same JSON the designer serializes (limit, runtimeConfiguration,
 * operationOptions, retryPolicy, runAfter, trackedProperties, correlation, conditions).
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { cx, typeBrand, typeIcon } from '../../util';
import type { Key } from '../../i18n';
import { asText, getAt, hasOption, isObj, setAt, setOption, settingSupport, type Obj } from './model';
import { DictEditor, InfoTip, MenuButton, SelectInput, Toggle, TokenInput, type PanelCtx } from './fields';
import type { Apply } from './parameters';

/** Open sections, kept across nodes like the designer's (all open at first). */
const expanded = new Set(['general', 'data', 'networking', 'runAfter', 'security', 'tracking']);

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

const SECURE = ['runtimeConfiguration', 'secureData', 'properties'];
const secureHas = (def: Obj, p: string) => (getAt(def, SECURE) as unknown[] | undefined)?.some(x => String(x).toLowerCase() === p.toLowerCase()) ?? false;
function setSecure(d: Obj, p: string, on: boolean) {
    const list = ((getAt(d, SECURE) as unknown[] | undefined) ?? []).map(String).filter(x => x.toLowerCase() !== p.toLowerCase());
    if (on) { list.push(p); }
    setAt(d, SECURE, list.length ? list : undefined);
}

const STATUSES = ['Succeeded', 'TimedOut', 'Skipped', 'Failed'] as const;
const STATUS_KEY: Record<string, Key> = { Succeeded: 'ra.succeeded', TimedOut: 'ra.timedout', Skipped: 'ra.skipped', Failed: 'ra.failed' };

/** Run after: one row per step this one waits for, with the statuses it runs on. */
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
    const statusesOf = (p: string) => (Array.isArray(ra[p]) ? (ra[p] as unknown[]).map(String) : []);
    const has = (p: string, st: string) => statusesOf(p).some(x => x.toLowerCase() === st.toLowerCase());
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
                                    {(['SUCCEEDED', 'TIMEDOUT', 'SKIPPED', 'FAILED'] as const).map(st => <i key={st} className={cx('ra-dot', has(p, st) && `on ${st.toLowerCase()}`)} />)}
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
                                                    const cur = statusesOf(p).filter(x => x.toLowerCase() !== st.toLowerCase());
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
                    items={candidates.map(c => ({ label: c, icon: <span className="ra-item-icon sm" style={{ background: typeBrand(String(siblings.get(c)?.type ?? ''), siblings.get(c)) }}>{typeIcon(String(siblings.get(c)?.type ?? ''), 10, siblings.get(c))}</span>, onClick: () => { apply(d => { setAt(d, ['runAfter', c], ['Succeeded']); }); setOpen(c); } }))} />
            )}
        </div>
    );
}

/** A setting that is a duration / text (empty removes it). */
function TextSetting({ pctx, label, info, def, path, apply, placeholder }: { pctx: PanelCtx; label: string; info?: string; def: Obj; path: string[]; apply: Apply; placeholder?: string }) {
    const id = useId();
    return (
        <Setting id={id} label={label} info={info}>
            <TokenInput id={id} pctx={pctx} value={asText(getAt(def, path))} label={label} placeholder={placeholder}
                onCommit={s => apply(d => { setAt(d, path, s.trim() === '' ? undefined : /^\d+$/.test(s.trim()) ? Number(s.trim()) : s.trim()); })} />
        </Setting>
    );
}

function Slider({ value, min, max, onCommit, label, readOnly }: { value: number; min: number; max: number; onCommit: (n: number) => void; label: string; readOnly?: boolean }) {
    const [v, setV] = useState(value);
    useEffect(() => { setV(value); }, [value]);
    return (
        <div className="p-slider">
            <input type="range" min={min} max={max} value={v} disabled={readOnly} aria-label={label}
                onChange={e => setV(Number(e.target.value))} onPointerUp={() => { if (v !== value) { onCommit(v); } }} onKeyUp={() => { if (v !== value) { onCommit(v); } }} onBlur={() => { if (v !== value) { onCommit(v); } }} />
            <span className="p-slider-value" aria-hidden="true">{v}</span>
        </div>
    );
}

export function SettingsTab({ pctx, name, def, type, isTrigger, siblings, apply }: {
    pctx: PanelCtx; name: string; def: Obj; type: string; isTrigger: boolean; siblings: Map<string, Obj>; apply: Apply;
}) {
    const t = pctx.t;
    const sup = useMemo(() => settingSupport(type, def, isTrigger), [type, isTrigger]); // eslint-disable-line react-hooks/exhaustive-deps
    const ids = { conc: useId(), retry: useId(), paging: useId(), split: useId(), tracked: useId() };
    const lastSplitOn = useRef(asText(def.splitOn));
    const [pagingOpen, setPagingOpen] = useState(getAt(def, ['runtimeConfiguration', 'paginationPolicy', 'minimumItemCount']) !== undefined);
    const toggle = (label: string, on: boolean, set: (on: boolean) => void, info?: string) => (
        <Setting label={label} info={info}><Toggle t={t} label={label} on={on} readOnly={pctx.readOnly} onChange={set} /></Setting>
    );
    const example = (x: string) => t('set.example', { example: x });

    // General
    const conc = (() => {
        if (!sup.concurrency) { return null; }
        const action = sup.concurrency === 'action';
        const key = action ? 'repetitions' : 'runs';
        const runs = getAt(def, ['runtimeConfiguration', 'concurrency', key]) as number | undefined;
        const single = hasOption(def, action ? 'Sequential' : 'SingleInstance');
        const on = typeof runs === 'number' || single;
        const [min, max, dflt] = action ? [1, 50, 20] : [1, 100, 25];
        return (
            <>
                {toggle(t('set.concurrency'), on, v => apply(d => {
                    setOption(d, action ? 'Sequential' : 'SingleInstance', false);
                    setAt(d, ['runtimeConfiguration', 'concurrency', key], v ? (runs ?? (single ? 1 : dflt)) : undefined);
                    if (!v) { setAt(d, ['runtimeConfiguration', 'concurrency', 'maximumWaitingRuns'], undefined); }
                }), t(action ? 'set.concurrencyInfo' : 'set.concurrencyTriggerInfo'))}
                {on && (
                    <Setting id={ids.conc} label={t(action ? 'set.parallelism' : 'set.limit')}>
                        <Slider value={single ? 1 : runs ?? dflt} min={min} max={max} label={t(action ? 'set.parallelism' : 'set.limit')} readOnly={pctx.readOnly}
                            onCommit={n => apply(d => { setOption(d, action ? 'Sequential' : 'SingleInstance', false); setAt(d, ['runtimeConfiguration', 'concurrency', key], n); })} />
                    </Setting>
                )}
                {on && !action && <TextSetting pctx={pctx} label={t('set.maxWaiting')} def={def} path={['runtimeConfiguration', 'concurrency', 'maximumWaitingRuns']} apply={apply} placeholder={t('set.maxWaitingPh')} />}
            </>
        );
    })();
    const conditions = Array.isArray(def.conditions) ? def.conditions as Obj[] : [];
    const general: ReactNode[] = [
        sup.splitOn && (
            <Fragment key="split">
                {toggle(t('set.splitOn'), def.splitOn !== undefined, v => apply(d => { if (v) { d.splitOn = lastSplitOn.current || '@triggerBody()'; } else { lastSplitOn.current = asText(d.splitOn); delete d.splitOn; } }))}
                {def.splitOn !== undefined && (
                    <Setting id={ids.split} label={t('set.splitOnArray')}>
                        <TokenInput id={ids.split} pctx={pctx} value={asText(def.splitOn)} label={t('set.splitOnArray')} onCommit={s => apply(d => { d.splitOn = s; })} />
                    </Setting>
                )}
            </Fragment>
        ),
        sup.timeout && <TextSetting key="timeout" pctx={pctx} label={t('set.timeout')} info={t('set.timeoutInfo')} def={def} path={['limit', 'timeout']} apply={apply} placeholder={example('P1D')} />,
        conc && <Fragment key="conc">{conc}</Fragment>,
        sup.conditions && (
            <Setting key="cond" label={t('set.conditions')} info={t('set.conditionsInfo')}>
                <div className="stack" style={{ gap: 6 }}>
                    {conditions.map((c, i) => (
                        <div key={i} className="p-control">
                            <div className="p-control-main">
                                <TokenInput pctx={pctx} value={asText(c.expression)} label={`${t('set.conditions')} ${i + 1}`} placeholder={example("@equals(triggerBody()?['kind'], 'order')")}
                                    onCommit={s => apply(d => { setAt(d, ['conditions', i, 'expression'], s); })} />
                            </div>
                            {!pctx.readOnly && <button type="button" className="p-remove" aria-label={`${t('panel.delete')} ${i + 1}`} title={t('panel.delete')}
                                onClick={() => apply(d => { setAt(d, ['conditions', i], undefined); if (Array.isArray(d.conditions) && !d.conditions.length) { delete d.conditions; } })}><Trash2 size={14} /></button>}
                        </div>
                    ))}
                    {!pctx.readOnly && <button type="button" className="p-link" onClick={() => apply(d => { setAt(d, ['conditions', conditions.length], { expression: '' }); })}><Plus size={12} />{t('common.add')}</button>}
                </div>
            </Setting>
        ),
    ].filter(Boolean);

    // Data handling
    const data: ReactNode[] = [
        sup.schemaValidation && <Fragment key="sv">{toggle(t('set.schemaValidation'), hasOption(def, 'EnableSchemaValidation'), v => apply(d => setOption(d, 'EnableSchemaValidation', v)), t('set.schemaValidationInfo'))}</Fragment>,
        sup.decompression && <Fragment key="dc">{toggle(t('set.decompression'), !hasOption(def, 'DisableAutomaticDecompression'), v => apply(d => setOption(d, 'DisableAutomaticDecompression', !v)))}</Fragment>,
    ].filter(Boolean);

    // Networking
    const retry = isObj(getAt(def, ['inputs', 'retryPolicy'])) ? getAt(def, ['inputs', 'retryPolicy']) as Obj : undefined;
    const retryType = String(retry?.type ?? 'default').toLowerCase();
    const minItems = getAt(def, ['runtimeConfiguration', 'paginationPolicy', 'minimumItemCount']);
    const networking: ReactNode[] = [
        sup.asyncPattern && <Fragment key="ap">{toggle(t('set.asyncPattern'), !hasOption(def, 'DisableAsyncPattern'), v => apply(d => setOption(d, 'DisableAsyncPattern', !v)), t('set.asyncPatternInfo'))}</Fragment>,
        sup.asyncResponse && <Fragment key="ar">{toggle(t('set.asyncResponse'), hasOption(def, 'Asynchronous'), v => apply(d => setOption(d, 'Asynchronous', v)), t('set.asyncResponseInfo'))}</Fragment>,
        sup.requestTimeout && <TextSetting key="rt" pctx={pctx} label={t('set.requestTimeout')} info={t('set.requestTimeoutInfo')} def={def} path={['runtimeConfiguration', 'requestOptions', 'timeout']} apply={apply} placeholder={example('PT1M')} />,
        sup.suppressHeaders && <Fragment key="sh">{toggle(t('set.suppressHeaders'), hasOption(def, 'SuppressWorkflowHeaders'), v => apply(d => setOption(d, 'SuppressWorkflowHeaders', v)), t('set.suppressHeadersInfo'))}</Fragment>,
        sup.suppressHeadersOnResponse && <Fragment key="shr">{toggle(t('set.suppressHeadersOnResponse'), hasOption(def, 'SuppressWorkflowHeadersOnResponse'), v => apply(d => setOption(d, 'SuppressWorkflowHeadersOnResponse', v)), t('set.suppressHeadersOnResponseInfo'))}</Fragment>,
        sup.paging && (
            <Fragment key="pg">
                {toggle(t('set.pagination'), pagingOpen || minItems !== undefined, v => { setPagingOpen(v); if (!v && minItems !== undefined) { apply(d => { setAt(d, ['runtimeConfiguration', 'paginationPolicy'], undefined); }); } }, t('set.paginationInfo'))}
                {(pagingOpen || minItems !== undefined) && <TextSetting pctx={pctx} label={t('set.threshold')} def={def} path={['runtimeConfiguration', 'paginationPolicy', 'minimumItemCount']} apply={apply} placeholder={example('5000')} />}
            </Fragment>
        ),
        sup.chunking && <Fragment key="ck">{toggle(t('set.chunking'), String(getAt(def, ['runtimeConfiguration', 'contentTransfer', 'transferMode']) ?? '').toLowerCase() === 'chunked',
            v => apply(d => { setAt(d, ['runtimeConfiguration', 'contentTransfer', 'transferMode'], v ? 'Chunked' : undefined); }), t('set.chunkingInfo'))}</Fragment>,
        sup.retry && (
            <Fragment key="rp">
                <Setting id={ids.retry} label={t('set.retry')} info={t('set.retryInfo')}>
                    <SelectInput id={ids.retry} t={t} label={t('set.retry')} readOnly={pctx.readOnly} value={retryType}
                        options={[{ value: 'default', label: 'set.retry.default' }, { value: 'none', label: 'set.retry.none' }, { value: 'exponential', label: 'set.retry.exponential' }, { value: 'fixed', label: 'set.retry.fixed' }]}
                        onChange={v => apply(d => {
                            const prev = isObj(getAt(d, ['inputs', 'retryPolicy'])) ? getAt(d, ['inputs', 'retryPolicy']) as Obj : {};
                            if (!v || v === 'default') { setAt(d, ['inputs', 'retryPolicy'], undefined); return; }
                            if (v === 'none') { setAt(d, ['inputs', 'retryPolicy'], { type: 'none' }); return; }
                            const next: Obj = { type: v, count: prev.count ?? 4, interval: prev.interval ?? (v === 'fixed' ? 'PT20S' : 'PT7S') };
                            if (v === 'exponential') { if (prev.minimumInterval) { next.minimumInterval = prev.minimumInterval; } if (prev.maximumInterval) { next.maximumInterval = prev.maximumInterval; } }
                            setAt(d, ['inputs', 'retryPolicy'], next);
                        })} />
                </Setting>
                {(retryType === 'fixed' || retryType === 'exponential') && (
                    <>
                        <TextSetting pctx={pctx} label={t('set.count')} info={t('set.countInfo')} def={def} path={['inputs', 'retryPolicy', 'count']} apply={apply} placeholder={example('4')} />
                        <TextSetting pctx={pctx} label={t('set.interval')} info={t('set.intervalInfo')} def={def} path={['inputs', 'retryPolicy', 'interval']} apply={apply} placeholder={example(retryType === 'fixed' ? 'PT20S' : 'PT7S')} />
                    </>
                )}
                {retryType === 'exponential' && (
                    <>
                        <TextSetting pctx={pctx} label={t('set.minInterval')} def={def} path={['inputs', 'retryPolicy', 'minimumInterval']} apply={apply} placeholder={example('PT5S')} />
                        <TextSetting pctx={pctx} label={t('set.maxInterval')} def={def} path={['inputs', 'retryPolicy', 'maximumInterval']} apply={apply} placeholder={example('PT1H')} />
                    </>
                )}
            </Fragment>
        ),
    ].filter(Boolean);

    // Security
    const security: ReactNode[] = [
        sup.secureInputs && <Fragment key="si">{toggle(t('set.secureInputs'), secureHas(def, 'inputs'), v => apply(d => setSecure(d, 'inputs', v)), t('set.secureInputsInfo'))}</Fragment>,
        sup.secureOutputs && <Fragment key="so">{toggle(t('set.secureOutputs'), secureHas(def, 'outputs'), v => apply(d => setSecure(d, 'outputs', v)), t('set.secureOutputsInfo'))}</Fragment>,
        sup.secureErrors && <Fragment key="se">{toggle(t('set.secureErrors'), secureHas(def, 'errorResponse'), v => apply(d => setSecure(d, 'errorResponse', v)), t('set.secureErrorsInfo'))}</Fragment>,
    ].filter(Boolean);

    // Tracking
    const tracking: ReactNode[] = [
        sup.trackingId && <TextSetting key="tid" pctx={pctx} label={t('set.trackingId')} info={t('set.trackingIdInfo')} def={def} path={['correlation', 'clientTrackingId']} apply={apply} />,
        sup.trackedProperties && (
            <Setting key="tp" id={ids.tracked} label={t('set.tracked')}>
                <DictEditor id={ids.tracked} pctx={pctx} value={def.trackedProperties} label={t('set.tracked')} onCommit={v => apply(d => { setAt(d, ['trackedProperties'], v); })} />
            </Setting>
        ),
    ].filter(Boolean);

    return (
        <div className="set-tab">
            {general.length > 0 && <Section id="general" title={t('set.general')}>{general}</Section>}
            {data.length > 0 && <Section id="data" title={t('set.data')}>{data}</Section>}
            {networking.length > 0 && <Section id="networking" title={t('set.networking')}>{networking}</Section>}
            {sup.runAfter && <Section id="runAfter" title={t('set.runAfter')}><RunAfter pctx={pctx} name={name} def={def} siblings={siblings} apply={apply} /></Section>}
            {security.length > 0 && <Section id="security" title={t('set.security')}>{security}</Section>}
            {tracking.length > 0 && <Section id="tracking" title={t('set.tracking')}>{tracking}</Section>}
        </div>
    );
}
