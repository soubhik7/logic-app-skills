import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, Check, ChevronDown, Github, Zap, Square, Loader2, CheckCircle2, AlertTriangle, FileText, Workflow as WfIcon, X, PanelsTopLeft as Workflow2, FileDiff, ShieldAlert, Boxes, Cpu, Sparkles, Info } from 'lucide-react';
import type { Confidence, ProviderId, Recommendation, SessionView } from '@shared/types';
import { act, call } from '../api';
import { highlightJson, tierInfo, cx, clock } from '../util';
import { useT, type Key } from '../i18n';
import { collapseEl, expandEl } from '../motion';

/** A quiet (i) that shows the detail on hover or keyboard focus — the way to keep a screen free of explanatory text. */
export function InfoTip({ text, size = 13 }: { text?: ReactNode; size?: number }) {
    if (!text || typeof text !== 'string') { return null; }
    return <span className="info-tip" data-tip={text} tabIndex={0} role="img" aria-label={text}><Info size={size} /></span>;
}

export function Toggle({ on, onChange, title, desc }: { on: boolean; onChange: (v: boolean) => void; title: string; desc?: string }) {
    return (
        <label className="toggle" onClick={e => { e.preventDefault(); onChange(!on); }}>
            <span className={cx('switch', on && 'on')} role="switch" aria-checked={on} tabIndex={0}
                onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!on); } }} />
            <span className="toggle-text">
                <span className="strong">{title}</span>
                <InfoTip text={desc} />
            </span>
        </label>
    );
}

export function JsonBlock({ value, text, tall, copy = true }: { value?: unknown; text?: string; tall?: boolean; copy?: boolean }) {
    const t = useT();
    const json = useMemo(() => text ?? JSON.stringify(value, null, 2), [value, text]);
    const parts = useMemo(() => highlightJson(json), [json]);
    const [copied, setCopied] = useState(false);
    return (
        <div style={{ position: 'relative' }}>
            {copy && (
                <button className="btn ghost sm" style={{ position: 'absolute', insetInlineEnd: 6, top: 6, zIndex: 1 }} title={t('common.copy')}
                    onClick={() => { void call('copy', { text: json }); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                </button>
            )}
            {/* JSON is always left-to-right, also in Arabic. */}
            <pre className={cx('code', tall && 'tall')} dir="ltr">{parts}</pre>
        </div>
    );
}

export function TierPill({ tier, grounded = true, catalogId }: { tier?: string; grounded?: boolean; catalogId?: string }) {
    const t = useT();
    const info = tierInfo(t, tier, grounded);
    return (
        <span className={cx('pill', info.cls)} title={`${catalogId ? `${catalogId} — ` : ''}${info.hint}`}>
            {catalogId && <span className="mono" style={{ fontWeight: 500 }} dir="ltr">{catalogId}</span>}
            {catalogId && <span style={{ opacity: 0.5 }}>·</span>}
            {info.label}
        </span>
    );
}

export function ConfidenceMeter({ level }: { level: Confidence }) {
    const t = useT();
    const label = t(`conf.${level}` as 'conf.high');
    return (
        <span className="row small muted" title={t('rec.confidence', { level: label })} style={{ gap: 5 }}>
            <span className={cx('conf', level)}><i /><i /><i /></span>{label}
        </span>
    );
}

/** Open or closed, by id, so a section keeps its state when the view around it is drawn again. */
const collapsed = new Map<string, boolean>();
/** The sections on screen now, and whether each is open. */
const mounted = new Map<string, boolean>();
const listeners = new Set<(open: boolean) => void>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach(f => f());

/** Opens or folds every section drawn right now (and remembers it for the ones drawn later). */
export function setAllSections(open: boolean): void {
    for (const k of collapsed.keys()) { collapsed.set(k, open); }
    listeners.forEach(f => f(open));
}

/** One quiet control for all sections: folds them while any is open, opens them when all are folded. */
export function SectionsToggle() {
    const t = useT();
    const [, tick] = useState(0);
    useEffect(() => {
        const f = () => tick(n => n + 1);
        watchers.add(f);
        return () => { watchers.delete(f); };
    }, []);
    if (!mounted.size) { return null; }
    const anyOpen = [...mounted.values()].some(Boolean);
    return (
        <button type="button" className="sections-toggle" onClick={() => setAllSections(!anyOpen)}>
            {t(anyOpen ? 'coll.collapseAll' : 'coll.expandAll')}
        </button>
    );
}

/**
 * A section whose heading folds it. The body stays mounted while folded (hidden), so a half-typed
 * field or a scroll position survives. `card` draws it as a card, `sub` is the line under the title.
 */
export function Collapsible({ id, title, meta, sub, card, defaultOpen = true, className, children }: {
    id: string; title: ReactNode; meta?: ReactNode; sub?: ReactNode; card?: boolean; defaultOpen?: boolean; className?: string; children: ReactNode;
}) {
    const t = useT();
    const body = useId();
    const [open, setOpen] = useState(() => collapsed.get(id) ?? defaultOpen);
    const toggle = () => setOpen(o => !o);
    // `shown` lags `open` on the way shut, so the body can slide closed before it is hidden.
    const [shown, setShown] = useState(open);
    const bodyRef = useRef<HTMLDivElement>(null);
    const first = useRef(true);
    useLayoutEffect(() => {
        if (first.current) { first.current = false; return; }
        const el = bodyRef.current;
        if (open) {
            if (shown && el) { el.hidden = false; expandEl(el); } else { setShown(true); }
        } else if (el) {
            collapseEl(el, () => setShown(false));
        } else { setShown(false); }
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
    // Opening from hidden: the body is in the page now, so grow it from zero.
    useLayoutEffect(() => { if (shown && open && !first.current && bodyRef.current) { expandEl(bodyRef.current, true); } }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { collapsed.set(id, open); mounted.set(id, open); changed(); }, [id, open]);
    useEffect(() => {
        const f = (v: boolean) => setOpen(v);
        listeners.add(f);
        return () => { listeners.delete(f); mounted.delete(id); changed(); };
    }, [id]);
    return (
        <div className={cx('coll', card && 'card', open && 'open', className)} data-coll={id}>
            <div className="coll-head">
                <button type="button" className="coll-toggle" aria-expanded={open} aria-controls={body} onClick={toggle}
                    title={t(open ? 'coll.collapse' : 'coll.expand')}>
                    <ChevronDown size={15} className="chev" />
                    {title}
                </button>
                <InfoTip text={sub} />
                {meta}
            </div>
            <div id={body} ref={bodyRef} className="coll-body" hidden={!shown}>
                {children}
            </div>
        </div>
    );
}

export function Section({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="rec-section">
            <div className="label">{label}</div>
            {children}
        </div>
    );
}

export const PROVIDER_META: Record<ProviderId, { color: string; letter?: string; keyUrl?: string }> = {
    copilot: { color: '#8957e5' },
    claude: { color: '#d97757', letter: 'C', keyUrl: 'https://console.anthropic.com/settings/keys' },
    'claude-cli': { color: '#b4553a', letter: 'C' },
    watsonx: { color: '#0f62fe', letter: 'W', keyUrl: 'https://cloud.ibm.com/iam/apikeys' },
    bob: { color: '#6929c4', letter: 'B', keyUrl: 'https://bob.ibm.com/admin/apikeys' },
    gemini: { color: '#4285f4', letter: 'G', keyUrl: 'https://aistudio.google.com/apikey' },
};

export function ProviderMark({ id, size = 18 }: { id: ProviderId; size?: number }) {
    const m = PROVIDER_META[id];
    return (
        <span className="mark" style={{ background: m.color, width: size, height: size, borderRadius: Math.round(size / 3.4) }}>
            {m.letter ?? <Github size={Math.round(size * 0.62)} strokeWidth={2.4} />}
        </span>
    );
}

const stepText = (x: { id?: string; title: string }) => (x.id ? `${x.id} ${x.title}` : x.title);

/** The workflows of the outline not saved yet (full auto "all" builds these). */
export function unsavedWorkflows(s: SessionView): number {
    return (s.analysis?.workflows ?? []).filter(w => !w.savedPath).length;
}

/**
 * The time since a moment on the extension's clock, ticking every second: a request gives no sign of life before its
 * answer. `now` is that clock when the view was made; the difference to the page's own clock is taken out.
 */
export function Elapsed({ since, now }: { since: number; now: number }) {
    const t = useT();
    const skew = useMemo(() => Date.now() - now, [now]);
    const [, tick] = useState(0);
    useEffect(() => {
        const h = setInterval(() => tick(n => n + 1), 1000);
        return () => clearInterval(h);
    }, []);
    // Hidden from screen readers: in a live region every second would be read out.
    return <span className="elapsed" dir="ltr" aria-hidden="true" title={t('busy.elapsed')}>{clock(Date.now() - skew - since)}</span>;
}

/** Progress of a full auto build, then what it built: saved files, TODOs, errors, why it stopped. */
export function AutoRunCard({ s }: { s: SessionView }) {
    const t = useT();
    const r = s.autoRun;
    if (!r) { return null; }
    const saved = r.results.filter(x => x.saved).length;
    const remaining = unsavedWorkflows(s);
    // One share per workflow, in it one part per outline item and one for saving and checking. Solid = decided; the
    // moving part = what the running request is for. Nothing in between is guessed.
    const live = r.live;
    const parts = (live?.total ?? 0) + 1;
    const saving = !!live && live.phase !== 'build';
    const share = (n: number) => (100 * n) / parts / Math.max(1, r.total);
    const pct = (100 * r.index) / Math.max(1, r.total) + share(live?.done ?? 0);
    const asked = s.busy?.steps ?? [];
    const activePct = Math.min(100 - pct, share(saving ? 1 : Math.min(asked.length, Math.max(0, parts - 1 - (live?.done ?? 0))) || 1));
    const cls = r.running ? 'info' : r.stoppedReason ? 'warn' : 'ok';
    return (
        <div className={cx('banner', cls)} style={{ marginBottom: 12, animation: 'rec-in .35s var(--ease)' }} aria-live="polite">
            {r.running ? <Loader2 size={17} className="spark" /> : r.stoppedReason ? <AlertTriangle size={17} style={{ color: 'var(--warn)' }} /> : <CheckCircle2 size={17} style={{ color: 'var(--ok)' }} />}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div className="strong"><Zap size={13} style={{ marginInlineEnd: 4, verticalAlign: '-2px' }} />{r.running
                    ? t('auto.running', { i: r.index + 1, n: r.total })
                    : r.stoppedReason ? t('auto.stopped', { saved, n: r.total }) : t('auto.finished', { saved, n: r.total })}
                    {r.running ? <Elapsed since={r.startedAt} now={s.now} /> : r.endedAt ? <span className="elapsed" dir="ltr">{clock(r.endedAt - r.startedAt)}</span> : null}</div>
                {r.running && (
                    <>
                        <div className="small" style={{ marginTop: 2 }} dir="auto"><span className="mono" dir="ltr">{r.workflow}</span>{!!live?.total && <> · {t('auto.progress', { done: live.done, total: live.total })}</>}</div>
                        <div className="bar live" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={t('auto.running', { i: r.index + 1, n: r.total })}>
                            <i style={{ width: `${pct}%` }} /><b style={{ width: `${activePct}%` }} />
                        </div>
                        <div className="auto-now small">
                            <span className="ellipsis" dir="auto" title={saving ? undefined : asked.map(stepText).join('\n')}>{live?.phase === 'judge' ? t('wf.judging') : live?.phase === 'save' ? t('busy.save')
                                : asked.length ? t('auto.now', { steps: asked.map(stepText).join(' · ') }) : s.busy?.text}</span>
                            {s.busy && <Elapsed since={s.busy.startedAt} now={s.now} />}
                        </div>
                        {asked.length > 0 && !saving && s.busy && <div className="tiny muted ellipsis" dir="auto" title={s.busy.text}>{s.busy.text}</div>}
                    </>
                )}
                {!r.running && r.stoppedReason && <div className="small" style={{ marginTop: 2 }} dir="auto">{r.stoppedReason === 'Stopped' ? t('auto.stoppedByYou') : r.stoppedReason}</div>}
                {r.results.length > 0 && (
                    <div className="stack" style={{ marginTop: 8, gap: 4 }}>
                        {r.results.map((x, i) => (
                            <div key={x.workflow + i} className="row wrap small" style={{ gap: 6 }}>
                                {x.saved ? <Check size={12} style={{ color: 'var(--ok)' }} /> : x.stopped ? <AlertTriangle size={12} style={{ color: 'var(--warn)' }} /> : <Loader2 size={12} className="spark" />}
                                <span className="mono" dir="ltr">{x.workflow}</span>
                                {x.profile && <span className="pill">{t('auto.profile', { p: x.profile })}</span>}
                                <span className="muted">{t('auto.counts', { steps: x.steps, todos: x.todos })}</span>
                                {x.errors > 0 && <span className="pill err">{t('auto.errors', { n: x.errors })}</span>}
                                {!!x.unverified && <span className="pill warn" title={t('auto.unverifiedTitle')}>{t('auto.unverified', { n: x.unverified })}</span>}
                                {!!x.skipped && <span className="pill warn" title={t('auto.skippedTitle')}>{t('auto.skipped', { n: x.skipped })}</span>}
                                {x.saved && <button className="btn sm ghost" onClick={() => void act('openFile', { path: x.saved })} title={x.saved}><WfIcon size={12} />{t('saved.openWf')}</button>}
                                {x.report && <button className="btn sm ghost" onClick={() => void act('openFile', { path: x.report })} title={x.report}><FileText size={12} />{t('saved.openReport')}</button>}
                                {(() => {
                                    // Any saved workflow can be brought back onto the canvas — to judge, correct or re-save it.
                                    const folder = !r.running && x.saved ? x.saved.split(/[\\/]/).slice(-2)[0] : undefined;
                                    return folder && folder !== s.settings.workflowName
                                        ? <button className="btn sm ghost" disabled={!!s.busy || s.learning.judging} onClick={() => void act('openWorkflow', { name: folder })} title={t('build.switchTitle')}><Workflow2 size={12} />{t('auto.openCanvas')}</button>
                                        : null;
                                })()}
                                {x.stopped && x.stopped !== 'Stopped' && <span className="muted ellipsis" style={{ maxWidth: 360 }} title={x.stopped}>{x.stopped}</span>}
                            </div>
                        ))}
                    </div>
                )}
                {!r.running && r.stoppedReason && s.phase === 'build' && !s.saved && <div className="small muted" style={{ marginTop: 6 }}>{t('auto.continueHint')}</div>}
                {!r.running && remaining > 0 && (
                    <div className="row wrap" style={{ marginTop: 8 }}>
                        <button className="btn sm" onClick={() => void act('autoBuild', { all: true })}><Zap size={13} />{t('auto.buildRemaining', { n: remaining })}</button>
                    </div>
                )}
            </div>
            {r.running
                ? <button className="btn sm" onClick={() => void act('cancel')}><Square size={12} />{t('common.stop')}</button>
                : <button className="btn ghost icon" onClick={() => void act('dismissAutoRun')} title={t('common.close')} aria-label={t('common.close')}><X size={13} /></button>}
        </div>
    );
}

/**
 * The documents changed since the outline was made: what changed, what it touches, and the ways on —
 * update only the changed parts, analyze again (progress carried over) or keep the outline.
 */
export function LldChangeBanner({ s, compact }: { s: SessionView; compact?: boolean }) {
    const t = useT();
    const c = s.lldChanges;
    if (!c || !s.analysis) { return null; }
    const busy = !!s.busy || !!s.autoRun?.running;
    const canAi = s.ai.ready && s.skills.ok;
    const items = c.affected.reduce((n, a) => n + a.steps.length + (a.trigger ? 1 : 0), 0);
    return (
        <div className="banner warn" style={{ marginBottom: 14 }} aria-live="polite">
            <FileDiff size={17} style={{ color: 'var(--warn)' }} />
            <div style={{ flex: 1, minWidth: 0 }}>
                <div className="strong">{t('lld.changedTitle', { n: c.changed.length })}</div>
                <div className="small" style={{ marginTop: 2 }}>{c.affected.length ? t('lld.changedAffects', { w: c.affected.length, s: items }) : t('lld.changedNone')}</div>
                {!compact && c.changed.length > 0 && (
                    <div className="small muted" style={{ marginTop: 6 }} dir="auto">
                        {c.changed.slice(0, 6).map(x => <div key={`${x.doc}|${x.path}|${x.change}`}>{t(`lld.change.${x.change}` as Key)} · {x.path}</div>)}
                        {c.changed.length > 6 && <div>{t('lld.more', { n: c.changed.length - 6 })}</div>}
                    </div>
                )}
                <div className="small" style={{ marginTop: 6 }}>{c.suggest === 'full' ? t('lld.suggestFull', { pct: Math.round(c.ratio * 100) }) : t('lld.suggestDelta')}</div>
                <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
                    <button className={cx('btn sm', c.suggest === 'delta' && 'primary')} disabled={busy || !canAi} title={canAi ? t('lld.deltaTitle') : s.ai.reason} onClick={() => void act('reanalyzeChanges', { mode: 'delta' })}>{t('lld.delta')}</button>
                    <button className={cx('btn sm', c.suggest === 'full' && 'primary')} disabled={busy || !canAi} title={canAi ? t('lld.fullTitle') : s.ai.reason} onClick={() => void act('reanalyzeChanges', { mode: 'full' })}>{t('lld.full')}</button>
                    <button className="btn sm ghost" disabled={busy} title={t('lld.keepTitle')} onClick={() => void act('reanalyzeChanges', { mode: 'keep' })}>{t('lld.keep')}</button>
                </div>
            </div>
        </div>
    );
}

/** Saved workflows built with another skills version, re-checked against the current catalog (read-only). */
export function CatalogDriftBanner({ s }: { s: SessionView }) {
    const t = useT();
    const d = s.catalogDrift;
    if (!d || !d.workflows.length) { return null; }
    return (
        <div className="banner info" style={{ marginBottom: 14 }}>
            <ShieldAlert size={17} style={{ color: 'var(--accent-text)' }} />
            <div style={{ flex: 1, minWidth: 0 }}>
                <div className="strong">{t('drift.title', { to: d.to, n: d.workflows.length })}</div>
                <div className="small" style={{ marginTop: 2 }}>{t('drift.sub', { from: d.from.join(', ') })}</div>
                <div className="stack" style={{ marginTop: 6, gap: 3 }}>
                    {d.workflows.slice(0, 8).map(w => (
                        <div key={w.path} className="row wrap small" style={{ gap: 6 }}>
                            {w.errors ? <AlertTriangle size={12} style={{ color: 'var(--err)' }} /> : <Check size={12} style={{ color: 'var(--ok)' }} />}
                            <span className="mono" dir="ltr">{w.name}</span>
                            <span className="muted">{w.version} → {d.to} · {w.errors || w.warnings ? t('drift.counts', { e: w.errors, w: w.warnings }) : t('drift.clean')}</span>
                            <button className="btn sm ghost" onClick={() => void act('openFile', { path: w.path })} title={w.path}><WfIcon size={12} />{t('drift.open')}</button>
                        </div>
                    ))}
                    {d.workflows.length > 8 && <div className="small muted">{t('lld.more', { n: d.workflows.length - 8 })}</div>}
                </div>
            </div>
            <button className="btn sm" onClick={() => void act('acknowledgeCatalogDrift')}>{t('drift.ack')}</button>
        </div>
    );
}

/** Who wrote a recommendation's JSON: the catalog shape with the AI's values, the AI alone, or no AI at all. */
export function BuiltByPill({ by }: { by: Recommendation['builtBy'] }) {
    const t = useT();
    if (!by) { return null; }
    if (by === 'rule') { return <span className="pill ok" title={t('built.ruleTitle')}><Cpu size={11} />{t('built.rule')}</span>; }
    if (by === 'catalog') { return <span className="pill accent" title={t('built.catalogTitle')}><Boxes size={11} />{t('built.catalog')}</span>; }
    return <span className="pill warn" title={t('built.modelTitle')}><Sparkles size={11} />{t('built.model')}</span>;
}

/** "Back to the workflow" — shown on Documents / LLD outline while a workflow is being built. */
export function ResumeBuild({ s }: { s: SessionView }) {
    const t = useT();
    if (!s.canResumeBuild || s.phase === 'build') { return null; }
    return (
        <div className="banner info resume-build" style={{ marginBottom: 14, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }} className="row" title={`${t('nav.resumeDesc', { n: s.steps.length })}${s.saved ? ` · ${t('nav.saved')}` : ''}`}>
                <span className="strong mono ellipsis" dir="ltr">{s.settings.workflowName || 'workflow'}</span>
                <span className="pill">{s.steps.length}</span>
                {s.saved && <span className="pill ok"><Check size={11} />{t('nav.saved')}</span>}
            </div>
            <button className="btn primary" onClick={() => void act('backToBuild')}>{t('nav.resume')}</button>
        </div>
    );
}
