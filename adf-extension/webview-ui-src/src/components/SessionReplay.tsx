/**
 * An earlier build session, opened read-only from the token history's Sessions tab (or the sidebar):
 * the workflows it built on the designer canvas, their workflow.json, the steps it accepted and why,
 * its decision log, the LLD outline and the documents it was built from. Nothing here changes the
 * current build — the canvas is view only.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Braces, CheckCircle2, ClipboardCopy, ExternalLink, FileText, GitBranch, History, Hand, ListChecks, ListTree, Loader2, Workflow as WfIcon, AlertTriangle } from 'lucide-react';
import type { AcceptedStep, SessionReplayView, SessionView } from '@shared/types';
import { call, toast } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { compact, usd } from '../format';
import { closeReplay } from '../ui';
import { StudioCanvas } from './StudioCanvas';
import { JsonBlock } from './common';
import { DecisionLog } from './SideTabs';
import { HeroStat, Reveal, SlidePill } from './Motion';

type Tab = 'flow' | 'code' | 'steps' | 'decisions' | 'outline' | 'documents';
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** An action (or the trigger) by name, wherever it sits: inside scopes, branches and switch cases too. */
function findAction(def: Obj, name: string): Obj | undefined {
    if (isObj(def.triggers) && isObj(def.triggers[name])) { return def.triggers[name] as Obj; }
    const walk = (actions: unknown): Obj | undefined => {
        if (!isObj(actions)) { return undefined; }
        for (const [n, a] of Object.entries(actions)) {
            if (!isObj(a)) { continue; }
            if (n === name) { return a; }
            const inner = walk(a.actions) ?? (isObj(a.else) ? walk(a.else.actions) : undefined) ?? (isObj(a.default) ? walk(a.default.actions) : undefined);
            if (inner) { return inner; }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { const r = isObj(c) ? walk(c.actions) : undefined; if (r) { return r; } } }
        }
        return undefined;
    };
    return walk(def.actions);
}

const when = (at?: number) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export function SessionReplay({ s, id }: { s: SessionView; id: string }) {
    const t = useT();
    const [r, setR] = useState<SessionReplayView>();
    const [error, setError] = useState<string>();
    const [wfIdx, setWfIdx] = useState(0);
    const [tab, setTab] = useState<Tab>('flow');
    const [selected, setSelected] = useState<string>();

    useEffect(() => {
        setR(undefined); setError(undefined); setSelected(undefined);
        call<{ replay: SessionReplayView }>('sessionReplay', { sessionId: id })
            .then(x => {
                setR(x.replay);
                setWfIdx(Math.max(0, x.replay.workflows.findIndex(w => w.current)));
                setTab(x.replay.workflows.length ? 'flow' : 'outline');
            })
            .catch(e => setError((e as Error).message));
    }, [id]);
    useEffect(() => {
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.drawer')) { closeReplay(); } };
        window.addEventListener('keydown', esc);
        return () => window.removeEventListener('keydown', esc);
    }, []);

    const w = r?.workflows[wfIdx];
    // The canvas draws from a session view: this one is the earlier session's workflow, with nothing pending.
    const view = useMemo<SessionView | undefined>(() => w && {
        ...s, workflowJson: w.workflowJson, containers: w.containers, triggerName: w.triggerName, steps: w.steps,
        issues: [], pending: undefined, insertAt: undefined, cursor: '', lastAdded: undefined,
        settings: { ...s.settings, workflowName: `replay:${id}:${w.name}` },
    }, [s, w, id]);

    if (error) {
        return (
            <div className="page replay">
                <button className="btn ghost" onClick={closeReplay}><ArrowLeft size={14} className="flip-rtl" />{t('replay.back')}</button>
                <div className="banner warn" style={{ marginTop: 14 }}><AlertTriangle size={16} /><div>{error}</div></div>
            </div>
        );
    }
    if (!r) {
        return <div className="page replay"><div className="row muted"><Loader2 size={16} className="spark" />{t('replay.loading')}</div></div>;
    }

    const totals = r.record?.totals;
    const stepCount = r.workflows.reduce((n, x) => n + x.steps.length, 0);
    const meta = [r.project, r.workspace, r.record ? `${when(r.record.startedAt)} → ${when(r.record.endedAt ?? r.savedAt)}` : t('replay.ended', { date: when(r.savedAt) })].filter(Boolean).join(' · ');
    const tabs: Array<{ id: Tab; label: string; icon: JSX.Element; count?: number; show: boolean }> = [
        { id: 'flow', label: t('replay.flow'), icon: <WfIcon size={13} />, show: !!w },
        { id: 'code', label: t('replay.code'), icon: <Braces size={13} />, show: !!w },
        { id: 'steps', label: t('replay.steps'), icon: <ListChecks size={13} />, count: w?.steps.length, show: !!w },
        { id: 'decisions', label: t('tabs.decisions'), icon: <History size={13} />, count: r.decisions.length, show: true },
        { id: 'outline', label: t('tabs.outline'), icon: <ListTree size={13} />, show: true },
        { id: 'documents', label: t('step.documents'), icon: <FileText size={13} />, count: r.documents.length, show: true },
    ];
    const json = w ? JSON.stringify(w.workflowJson, null, 2) : '';

    return (
        <div className="page replay">
            <div className="replay-top">
                <button className="btn ghost" onClick={closeReplay}><ArrowLeft size={14} className="flip-rtl" />{t('replay.back')}</button>
                <div className="spacer" />
                <span className="pill">{t('replay.viewOnly')}</span>
            </div>

            <div className="replay-head">
                <div className="drawer-icon"><History size={17} /></div>
                <div style={{ minWidth: 0, flex: 1 }}>
                    <h1 className="replay-title ellipsis" dir="auto" title={r.title}>{r.title}</h1>
                    <div className="small muted ellipsis" title={meta}>{meta}</div>
                    {r.record?.engines.length ? <div className="tiny muted ellipsis" dir="ltr">{r.record.engines.join(', ')}</div> : null}
                </div>
            </div>

            <div className="drawer-hero replay-hero">
                <HeroStat label={t('replay.steps')} value={stepCount} sub={t('replay.workflowsN', { n: r.workflows.length })} />
                <HeroStat label={t('tabs.decisions')} value={r.decisions.length} sub={t('replay.skillsSeen') + ` · ${r.skillsSeen.length}`} />
                {totals && <HeroStat label={t('tabs.tokens')} value={totals.inputTokens + totals.outputTokens} format={n => compact(Math.round(n))} sub={t('tok.requests', { n: totals.requests })} />}
                {totals && <HeroStat label={t('tok.cost')} value={totals.costUsd} format={n => usd(n)} />}
            </div>

            {r.workflows.length > 1 && (
                <div className="alt-tabs replay-wfs" role="tablist">
                    <SlidePill />
                    {r.workflows.map((x, i) => (
                        <button key={x.name} role="tab" aria-selected={i === wfIdx} className={cx('alt-tab', i === wfIdx && 'on')} dir="ltr"
                            onClick={() => { setWfIdx(i); setSelected(undefined); }}>{x.name}</button>
                    ))}
                </div>
            )}

            <div className="tabs replay-tabs" role="tablist">
                <SlidePill line radius={2} />
                {tabs.filter(x => x.show).map(x => (
                    <button key={x.id} role="tab" aria-selected={tab === x.id} className={cx('tab', tab === x.id && 'on')} onClick={() => setTab(x.id)}>
                        {x.icon}{x.label}{x.count ? <span className="count">{x.count}</span> : null}
                    </button>
                ))}
                <div className="spacer" />
                {w && (
                    <div className="row" style={{ gap: 6 }}>
                        {w.saved
                            ? <span className="pill ok" title={w.saved.workflowPath}><CheckCircle2 size={11} />{t('replay.savedTo')}</span>
                            : <span className="pill">{t('replay.notSaved')}</span>}
                        {w.judges?.map(j => <span key={j.judge} className={cx('pill', j.verdict === 'pass' ? 'ok' : j.verdict === 'fail' ? 'err' : 'warn')}>{j.judge === 'llm' ? 'LLM' : 'Product'} · {j.verdict}</span>)}
                    </div>
                )}
            </div>

            {!w && tab !== 'outline' && tab !== 'documents' && tab !== 'decisions' && <div className="banner info small">{t('replay.noWorkflow')}</div>}

            <Reveal k={`${tab}:${wfIdx}`}>
                {tab === 'flow' && w && view && (
                    <div className={cx('replay-flow', selected && 'with-panel')}>
                        <div className="replay-canvas">
                            <StudioCanvas s={view} selected={selected} onSelect={setSelected} readOnly />
                        </div>
                        {selected ? <StepDetail name={selected} def={w.workflowJson.definition as Obj} step={w.steps.find(x => x.name === selected)} onClose={() => setSelected(undefined)} />
                            : <div className="replay-hint small muted"><Hand size={13} />{t('replay.pickStep')}</div>}
                    </div>
                )}
                {tab === 'code' && w && (
                    <div>
                        <div className="row" style={{ gap: 8, marginBottom: 10 }}>
                            <button className="btn sm" onClick={() => { void call('copy', { text: json }).then(() => toast(t('replay.copied'))); }}><ClipboardCopy size={13} />{t('replay.copyJson')}</button>
                            <button className="btn sm" onClick={() => { void call('openReplayJson', { sessionId: id, name: w.name }).catch(e => toast((e as Error).message, 'error')); }}><ExternalLink size={13} />{t('replay.openJson')}</button>
                        </div>
                        <JsonBlock text={json} tall copy={false} />
                    </div>
                )}
                {tab === 'steps' && w && (w.steps.length ? w.steps.map(x => <StepCard key={`${x.seq}:${x.name}`} x={x} />) : <div className="small muted">{t('replay.noSteps')}</div>)}
                {tab === 'decisions' && <div className="tok-card"><DecisionLog decisions={r.decisions} at={when} /></div>}
                {tab === 'outline' && <Outline r={r} />}
                {tab === 'documents' && (r.documents.length ? r.documents.map(d => (
                    <div key={d.id} className="doc replay-doc">
                        <div className={cx('doc-icon', d.role !== 'lld' && 'sup')}><FileText size={15} /></div>
                        <div style={{ minWidth: 0 }}>
                            <div className="strong ellipsis" dir="auto" title={d.name}>{d.name}</div>
                            <div className="tiny muted">{d.role.toUpperCase()} · {d.chars.toLocaleString()} chars{d.source ? ` · ${d.source}` : ''}{d.redactedTotal ? ` · ${d.redactedTotal} protected` : ''}</div>
                            {d.preview && <details><summary className="tiny muted">Preview</summary><div className="preview" dir="auto">{d.preview}</div></details>}
                        </div>
                        <span />
                    </div>
                )) : <div className="small muted">—</div>)}
            </Reveal>
        </div>
    );
}

/** Why a step is on the canvas, and its JSON (read-only). */
function StepDetail({ name, def, step, onClose }: { name: string; def: Obj; step?: AcceptedStep; onClose: () => void }) {
    const t = useT();
    const a = findAction(def, name);
    return (
        <aside className="replay-panel">
            <div className="row" style={{ gap: 8, marginBottom: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="strong ellipsis" dir="ltr" title={name}>{name}</div>
                    <div className="tiny muted" dir="ltr">{String(a?.type ?? '')}{step?.catalogId ? ` · ${step.catalogId}` : ''}</div>
                </div>
                <button className="ibtn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>×</button>
            </div>
            {step && <StepFacts x={step} />}
            {a && <><div className="label" style={{ marginTop: 12 }}>JSON</div><JsonBlock value={a} /></>}
        </aside>
    );
}

function StepFacts({ x }: { x: AcceptedStep }) {
    const t = useT();
    return (
        <>
            {x.title && <div className="small strong" dir="auto">{x.title}</div>}
            <div className="row wrap" style={{ gap: 5, margin: '6px 0' }}>
                {x.lldRef && <span className="pill tiny" dir="ltr">LLD {x.lldRef}</span>}
                {x.stepRef && <span className="pill tiny" dir="ltr">{x.stepRef}</span>}
                {x.tier && <span className="pill tiny accent">{x.tier}</span>}
                {x.source === 'user' && <span className="pill tiny warn">{t('replay.byHand')}</span>}
                {x.mode === 'update' && <span className="pill tiny">update</span>}
            </div>
            {x.rationale && <><div className="label">{t('replay.why')}</div><div className="small replay-why" dir="auto">{x.rationale}</div></>}
            {x.todos.length > 0 && <><div className="label" style={{ marginTop: 8 }}>{t('replay.todos')}</div><ul className="rec-list">{x.todos.map((d, i) => <li key={i} dir="auto">{d}</li>)}</ul></>}
            {x.assumptions.length > 0 && <><div className="label" style={{ marginTop: 8 }}>{t('replay.assumptions')}</div><ul className="rec-list">{x.assumptions.map((d, i) => <li key={i} dir="auto">{d}</li>)}</ul></>}
        </>
    );
}

function StepCard({ x }: { x: AcceptedStep }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="act replay-step">
            <div className="act-head" onClick={() => setOpen(o => !o)}>
                <span className="badge-num">{x.seq}</span>
                <span className="strong small ellipsis" dir="ltr" style={{ flex: 1 }} title={x.name}>{x.name}</span>
                <span className="tiny muted ellipsis" dir="ltr" style={{ maxWidth: '45%' }}>{x.catalogId ?? x.type}</span>
                {x.todos.length > 0 && <span className="pill tiny warn">TODO {x.todos.length}</span>}
            </div>
            {open && <div className="act-body"><StepFacts x={x} /></div>}
        </div>
    );
}

function Outline({ r }: { r: SessionReplayView }) {
    const t = useT();
    const a = r.analysis;
    if (!a) { return <div className="small muted">{t('replay.noOutline')}</div>; }
    return (
        <div>
            {a.summary && <div className="tok-card small" dir="auto" style={{ marginBottom: 10 }}>{a.summary}</div>}
            {a.workflows.map(wf => (
                <div key={wf.name} className="tok-card" style={{ marginBottom: 10 }}>
                    <div className="row" style={{ gap: 8, marginBottom: 8 }}>
                        <GitBranch size={14} className="muted" />
                        <span className="strong" dir="ltr">{wf.name}</span>
                        {wf.profile && <span className="pill tiny">{t('outline.profile', { p: wf.profile })}</span>}
                        <span className="tiny muted">{t('outline.countShort', { n: wf.steps.length })}</span>
                    </div>
                    {wf.summary && <div className="small muted" dir="auto" style={{ marginBottom: 8 }}>{wf.summary}</div>}
                    <div className="timeline">
                        <div className="tl-item trigger"><div className="tl-head"><span className="tl-id">T</span><span className="small" dir="auto">{wf.trigger.title}</span></div></div>
                        {wf.steps.map(st => (
                            <div key={st.id} className={cx('tl-item', st.status === 'done' && 'done', st.status === 'skipped' && 'skipped')}>
                                <div className="tl-head">
                                    <span className="tl-id">{st.id}</span>
                                    <span className="small" dir="auto" style={{ flex: 1 }}>{st.title}</span>
                                    {st.container && <span className="pill tiny" dir="ltr">{st.container}</span>}
                                </div>
                                {st.candidates.length > 0 && <div className="tiny muted" dir="ltr" style={{ marginTop: 3 }}>{st.candidates.join(' · ')}</div>}
                            </div>
                        ))}
                    </div>
                </div>
            ))}
            {a.openQuestions.length > 0 && (
                <div className="tok-card">
                    <div className="strong small" style={{ marginBottom: 8 }}>{t('replay.questions')}</div>
                    {a.openQuestions.map(q => (
                        <div key={q.id} className="q">
                            <div className="row" style={{ gap: 6 }}><span className={cx('pill tiny', `sev-${q.severity}`)}>{q.severity}</span><span className="small" dir="auto">{q.question}</span></div>
                            {q.answer && <div className="small" style={{ marginTop: 4 }} dir="auto"><b>{t('replay.answer')}:</b> {q.answer}</div>}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

