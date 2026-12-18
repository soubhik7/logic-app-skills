import { useState } from 'react';
import { Zap, Play, RefreshCw, HelpCircle, Check, Workflow as WfIcon, Layers, Puzzle, Paperclip, GitBranch, AlertTriangle, X, ListChecks, FileDiff } from 'lucide-react';
import type { SessionView, OpenQuestion, OutlineWorkflow, Analysis } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { ResumeBuild, AutoRunCard, unsavedWorkflows, LldChangeBanner, CatalogDriftBanner } from './common';

/** "Reviewed": the engineer checked a changed item against the new documents. */
function ReviewedButton({ wf, step, busy }: { wf: string; step?: string; busy: boolean }) {
    const t = useT();
    return <button className="btn sm ghost" disabled={busy} title={t('stale.reviewedTitle')} onClick={() => void act('clearStale', { workflow: wf, step })}><Check size={12} />{t('stale.reviewed')}</button>;
}

/** Values the analysis read from the LLD for this workflow, each with whether its quote was found in the documents. */
function FactsCard({ a, wf }: { a: Analysis; wf: OutlineWorkflow }) {
    const t = useT();
    const [all, setAll] = useState(false);
    const facts = (a.facts ?? []).filter(f => f.scope === 'global' || f.scope === wf.name);
    if (!facts.length) { return null; }
    const verified = facts.filter(f => f.verified).length;
    const shown = all ? facts : facts.slice(0, 8);
    return (
        <div className="card">
            <div className="card-title"><ListChecks size={17} />{t('facts.title')} <span className="count">{t('facts.count', { v: verified, n: facts.length })}</span></div>
            <div className="card-sub">{t('facts.sub')}</div>
            <div className="stack" style={{ gap: 4 }}>
                {shown.map(f => (
                    <div key={f.id} className="row wrap small" style={{ gap: 6 }} title={f.quote ? `“${f.quote}”` : undefined}>
                        {f.verified ? <Check size={12} style={{ color: 'var(--ok)' }} /> : <AlertTriangle size={12} style={{ color: 'var(--warn)' }} />}
                        <span className="mono" dir="ltr">{f.key}</span>
                        <span>=</span>
                        <span className="mono strong" dir="auto">{f.value}</span>
                        {f.step && <span className="pill">{f.step}</span>}
                        {f.lldRef && <span className="muted">{f.lldRef}</span>}
                        {!f.verified && <span className="pill warn" title={t('facts.unverifiedTitle')}>{t('facts.unverified')}</span>}
                    </div>
                ))}
            </div>
            {facts.length > 8 && <button className="btn sm ghost" style={{ marginTop: 6 }} onClick={() => setAll(!all)}>{all ? t('facts.showLess') : t('facts.showAll', { n: facts.length })}</button>}
        </div>
    );
}

/** Requirement sections of the LLD the outline covers (checked in code), and the ones it does not. */
function CoverageNote({ a }: { a: Analysis }) {
    const t = useT();
    const c = a.coverage;
    if (!c || !c.total) { return null; }
    if (!c.uncovered.length) { return <div className="small" style={{ marginTop: 6, color: 'var(--ok)' }}><Check size={12} style={{ verticalAlign: '-2px' }} /> {t('coverage.full', { n: c.total })}</div>; }
    return (
        <div className="banner warn small" style={{ marginTop: 8 }} title={t('coverage.title')}>
            <AlertTriangle size={15} />
            <div style={{ flex: 1, minWidth: 0 }}>
                <div>{t('coverage.partial', { c: c.covered, n: c.total })}</div>
                <div className="muted" dir="auto">{c.uncovered.slice(0, 6).map(u => u.path).join(' · ')}{c.uncovered.length > 6 ? ` · ${t('lld.more', { n: c.uncovered.length - 6 })}` : ''}</div>
            </div>
        </div>
    );
}

function Question({ q }: { q: OpenQuestion }) {
    const t = useT();
    const [val, setVal] = useState(q.answer ?? '');
    const dirty = val.trim() !== (q.answer ?? '');
    const component = q.kind === 'component';
    const save = () => void act('answerQuestion', { id: q.id, answer: val });
    return (
        <div className="q">
            <div className="row" style={{ alignItems: 'flex-start' }}>
                <span className={cx('pill', `sev-${q.severity}`)}>{q.severity}</span>
                <div style={{ flex: 1 }}>
                    <div><span className="mono muted small">{q.id}</span> {component && q.component && <b>{q.component}: </b>}{q.question}</div>
                    {(q.lldRef || q.proposedDefault) && <div className="small muted" style={{ marginTop: 2 }}>{q.lldRef && <>{component || q.kind === 'workflow' ? q.lldRef : <>LLD {q.lldRef}</>}</>}{q.lldRef && q.proposedDefault && ' · '}{q.proposedDefault && <>{t('q.proposedDefault')}: <i>{q.proposedDefault}</i></>}</div>}
                    {q.sampleName && <div className="small" style={{ marginTop: 4, color: 'var(--ok)' }}><Paperclip size={12} /> {t('q.sample', { n: q.sampleName })}</div>}
                </div>
                {(q.answer || q.sampleName) && !dirty && <Check size={15} style={{ color: 'var(--ok)' }} />}
            </div>
            {component ? (
                <div className="stack" style={{ marginTop: 8 }}>
                    <textarea className="textarea" rows={3} placeholder={t('q.componentPh')} dir="auto" value={val} onChange={e => setVal(e.target.value)} />
                    <div className="row" style={{ gap: 6 }}>
                        <div className="spacer" />
                        <button className="btn sm" title={t('q.attachSampleTitle')} onClick={() => void act('attachSample', { id: q.id })}><Paperclip size={13} />{t('q.attachSample')}</button>
                        <button className="btn sm" disabled={!dirty} onClick={save}>{t('common.save')}</button>
                    </div>
                </div>
            ) : (
                <div className="row" style={{ marginTop: 8 }}>
                    <input className="input" placeholder={q.proposedDefault ? t('q.answerDefaultPh', { d: q.proposedDefault }) : t('q.answerPh')} dir="auto" value={val} onChange={e => setVal(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter' && dirty) { save(); } }} />
                    {q.proposedDefault && !val && <button className="btn sm" onClick={() => setVal(q.proposedDefault ?? '')}>{t('q.useDefault')}</button>}
                    <button className="btn sm" disabled={!dirty} onClick={save}>{t('common.save')}</button>
                </div>
            )}
        </div>
    );
}

/** How many workflows the AI decided on, and why. */
function PlanCard({ a }: { a: Analysis }) {
    const t = useT();
    const plan = a.workflowPlan;
    if (!plan) { return null; }
    return (
        <div className="card" style={{ marginBottom: 18 }}>
            <div className="card-title"><GitBranch size={17} />{t('outline.planTitle')} <span className="count">{t('outline.planCount', { n: plan.count })}</span></div>
            <div className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 6 }} dir="auto">{plan.reasoning}</div>
            <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
                {a.workflows.map((w, i) => (
                    <button key={w.name + i} className="pill mono" style={{ cursor: 'pointer' }} title={w.evidence} onClick={() => void act('selectWorkflow', { index: i })}>
                        {w.name}{w.origin && <span className={cx('small', w.origin === 'implied' ? 'warn' : 'muted')} style={{ marginInlineStart: 6 }}>{w.origin === 'implied' ? t('outline.originImplied') : t('outline.originNamed')}</span>}
                    </button>
                ))}
            </div>
            {plan.sources.length > 0 && <div className="small muted" style={{ marginTop: 6 }}>{plan.sources.join(' · ')}</div>}
        </div>
    );
}

/** Components the skills do not know: asked about before the build. */
function ComponentsCard({ a }: { a: Analysis }) {
    const t = useT();
    const comps = a.components ?? [];
    const asks = a.openQuestions.filter(q => q.kind === 'component');
    const known = comps.filter(c => c.known);
    if (!asks.length && !known.length) { return null; }
    return (
        <div className="card" style={{ marginBottom: 18 }}>
            <div className="card-title"><Puzzle size={17} />{t('outline.compTitle')} {asks.length > 0 && <span className="count">{asks.length}</span>}</div>
            {asks.length > 0 && <div className="card-sub">{t('outline.compSub')}</div>}
            {asks.map(q => {
                const c = comps.find(x => x.questionId === q.id);
                return (
                    <div key={q.id}>
                        {c && (c.role || c.usedBy.length > 0 || c.how) && <div className="small muted" style={{ marginTop: 10 }}>{[c.role, c.how, c.usedBy.length ? t('outline.compUsedBy', { w: c.usedBy.join(', ') }) : ''].filter(Boolean).join(' · ')}</div>}
                        <Question q={q} />
                    </div>
                );
            })}
            {known.length > 0 && (
                <div style={{ marginTop: asks.length ? 12 : 4 }}>
                    <div className="small muted">{t('outline.compKnown')}</div>
                    <div className="row wrap" style={{ gap: 5, marginTop: 6 }}>
                        {known.map(c => <span key={c.name} className="pill" title={[c.role, c.usedBy.length ? t('outline.compUsedBy', { w: c.usedBy.join(', ') }) : ''].filter(Boolean).join(' · ')}><Check size={11} style={{ color: 'var(--ok)' }} />{c.name} <span className="mono muted">{c.knownAs}</span></span>)}
                    </div>
                </div>
            )}
        </div>
    );
}

function Timeline({ wf, busy }: { wf: OutlineWorkflow; busy: boolean }) {
    const t = useT();
    return (
        <div className="timeline">
            <div className="tl-item trigger" style={{ animationDelay: '0ms' }}>
                <div className="tl-head">
                    <Zap size={14} style={{ color: 'var(--accent-text)' }} />
                    <span className="strong">{t('outline.trigger')}</span><span>{wf.trigger.title}</span>
                    <div className="spacer" />
                    {wf.trigger.lldRef && <span className="pill">{wf.trigger.lldRef}</span>}
                </div>
                {wf.trigger.candidates.length > 0 && <div className="row wrap" style={{ marginTop: 6, gap: 5 }}>{wf.trigger.candidates.map(c => <span key={c} className="pill mono">{c}</span>)}</div>}
            </div>
            {wf.steps.map((st, i) => (
                <div key={st.id} className="tl-item" style={{ animationDelay: `${Math.min(i + 1, 12) * 35}ms` }}>
                    <div className="tl-head">
                        <span className="tl-id">{st.id}</span>
                        <span style={{ flex: 1 }}>{st.title}</span>
                        {st.stale && <span className="pill warn" title={st.stale}><FileDiff size={11} />{t('stale.step')}</span>}
                        {st.stale && <ReviewedButton wf={wf.name} step={st.id} busy={busy} />}
                        {st.container && <span className="pill"><Layers size={11} />{st.container}</span>}
                        {st.lldRef && <span className="pill">{st.lldRef}</span>}
                    </div>
                    {(st.candidates.length > 0 || st.notes) && (
                        <div className="row wrap" style={{ marginTop: 6, gap: 5 }}>
                            {st.candidates.map(c => <span key={c} className="pill mono">{c}</span>)}
                            {st.candidates.length === 0 && <span className="pill warn" title={t('outline.gapTitle')}>{t('outline.gap')}</span>}
                            {st.notes && <span className="small muted">{st.notes}</span>}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

export function OutlineView({ s }: { s: SessionView }) {
    const t = useT();
    const a = s.analysis;
    if (!a) { return null; }
    const idx = Math.max(0, s.activeWorkflowIndex);
    const wf = a.workflows[idx];
    const blockers = a.openQuestions.filter(q => q.severity === 'BLOCKER' && !q.answer && !q.sampleName).length;
    const analyzing = s.busy?.kind === 'analyze';
    // Component questions have their own card; the rest stay in "Open questions".
    const otherQuestions = a.openQuestions.filter(q => q.kind !== 'component');
    const answered = a.openQuestions.filter(q => q.answer || q.sampleName).length;
    // Profiles: the engineer's choice applies to every workflow; otherwise each workflow has its own.
    const forced = s.settings.profile !== 'auto' ? s.settings.profile : undefined;
    const profileLabel = (p: string) => t('outline.profile', { p });
    const counts = new Map<string, number>();
    for (const w of a.workflows) { if (w.profile) { counts.set(w.profile, (counts.get(w.profile) ?? 0) + 1); } }
    const profiles = [...counts.entries()];
    const wfProfile = forced ?? wf.profile ?? a.profile;
    // Full auto: "all" builds the workflows not saved yet (every one again once all are saved).
    const autoMode = s.settings.buildMode === 'auto';
    const running = !!s.autoRun?.running;
    const remaining = unsavedWorkflows(s);
    const autoCount = remaining || a.workflows.length;

    return (
        <div className="page">
            <AutoRunCard s={s} />
            <ResumeBuild s={s} />
            <LldChangeBanner s={s} />
            <CatalogDriftBanner s={s} />
            <div className="row" style={{ alignItems: 'flex-start', marginBottom: 16, gap: 16 }}>
                <div style={{ flex: 1 }}>
                    <h2 style={{ margin: '0 0 6px', fontSize: '1.35em' }}>{t('outline.title')}</h2>
                    <div className="muted">{a.summary}</div>
                    <CoverageNote a={a} />
                    <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
                        {forced ? (
                            <span className="pill accent" title={t('outline.profileForced')}>{profileLabel(forced)} · {t('outline.profileForcedShort')}</span>
                        ) : profiles.length > 0 ? (
                            profiles.map(([p, n]) => <span key={p} className="pill accent">{profileLabel(p)}{profiles.length > 1 || a.workflows.length > 1 ? ` ×${n}` : ''}</span>)
                        ) : a.profile && <span className="pill accent" title={a.profileReason}>{profileLabel(a.profile)}</span>}
                        {!forced && profiles.length <= 1 && a.profileReason && <span className="small muted">{a.profileReason}</span>}
                    </div>
                </div>
                <div className="stack" style={{ alignItems: 'flex-end', gap: 4 }}>
                    {/* fresh: always ask the model again — a cached answer would return the same outline. */}
                    <button className={answered ? 'btn primary' : 'btn'} disabled={analyzing || running || !!s.busy || !s.skills.ok || !s.ai.ready} title={!s.ai.ready ? s.ai.reason : undefined}
                        onClick={() => void act('analyze', { fresh: true })}><RefreshCw size={14} className={analyzing ? 'spark' : undefined} />{analyzing ? t('outline.analyzing') : t('outline.reanalyze')}</button>
                    {analyzing && <button className="btn ghost sm" onClick={() => void act('cancel')}>{t('common.cancel')}</button>}
                    {answered > 0 && !analyzing && <div className="small muted">{t('outline.reanalyzeHint', { n: answered })}</div>}
                </div>
            </div>
            {/* A failed Re-analyze keeps the old outline: say why, here, instead of failing silently. */}
            {s.lastError && !analyzing && (
                <div className="banner err small" style={{ marginBottom: 16 }}>
                    <AlertTriangle size={15} />
                    <div style={{ flex: 1 }} dir="auto">{s.lastError}</div>
                    <button className="btn ghost sm" onClick={() => void act('clearError')}><X size={12} /></button>
                </div>
            )}

            <PlanCard a={a} />
            <ComponentsCard a={a} />

            <div className="grid-2">
                <div className="card">
                    <div className="card-title"><WfIcon size={17} />{t('outline.workflows')}</div>
                    <div className="card-sub">{t('outline.workflowsSub')}</div>
                    {a.workflows.length > 1 && (
                        <div className="wf-tabs">
                            {a.workflows.map((w, i) => (
                                <button key={w.name + i} className={cx('alt-tab', i === idx && 'on')} disabled={running} onClick={() => void act('selectWorkflow', { index: i })}>
                                    {w.name}{!forced && w.profile && <span className="muted small" style={{ marginInlineStart: 6 }}>{w.profile}</span>}{w.savedPath && <Check size={11} style={{ color: 'var(--ok)', marginInlineStart: 4 }} />}
                                </button>
                            ))}
                        </div>
                    )}
                    <div style={{ marginBottom: 12 }}>
                        <div className="row wrap" style={{ gap: 6 }}>
                            <span className="strong mono">{wf.name}</span>
                            {wfProfile && <span className="pill accent" title={forced ? t('outline.profileForced') : wf.profileReason}>{profileLabel(wfProfile)}</span>}
                            {wf.origin && <span className={cx('pill', wf.origin === 'implied' && 'warn')}>{wf.origin === 'implied' ? t('outline.originImplied') : t('outline.originNamed')}</span>}
                            {wf.savedPath && <span className="pill ok mono" title={wf.savedPath}><Check size={11} />{t('outline.saved')}</span>}
                        </div>
                        {(wf.title || wf.summary) && <div className="small muted">{wf.title}{wf.title && wf.summary ? ' — ' : ''}{wf.summary}</div>}
                        {!forced && wf.profileReason && <div className="small muted" style={{ marginTop: 2 }}>{t('outline.profileWhy', { why: wf.profileReason })}{wf.skeletonId ? <> · <span className="mono">{wf.skeletonId}</span></> : null}</div>}
                        {wf.evidence && <div className="small muted" style={{ marginTop: 2 }}><i>{wf.evidence}</i></div>}
                        {wf.stale && (
                            <div className="banner warn small" style={{ marginTop: 8 }}>
                                <FileDiff size={15} />
                                <div style={{ flex: 1, minWidth: 0 }} dir="auto">{t('stale.workflow', { why: wf.stale })}</div>
                                <ReviewedButton wf={wf.name} busy={!!s.busy || running} />
                            </div>
                        )}
                    </div>
                    <Timeline wf={wf} busy={!!s.busy || running} />
                </div>

                <div className="stack">
                    <div className="card">
                        <div className="card-title"><HelpCircle size={17} />{t('outline.questions')} <span className="count">{otherQuestions.length}</span></div>
                        <div className="card-sub">{t('outline.questionsSub')}</div>
                        {otherQuestions.length === 0 ? <div className="small muted">{t('outline.noQuestions')}</div>
                            : otherQuestions.map(q => <Question key={q.id} q={q} />)}
                    </div>
                    <FactsCard a={a} wf={wf} />
                    {(a.appSettings.length > 0 || a.connections.length > 0) && (
                        <div className="card">
                            <div className="card-title">{t('outline.implied')}</div>
                            <div className="row wrap" style={{ gap: 5, marginTop: 8 }}>
                                {a.connections.map(c => <span key={c} className="pill mono accent">{c}</span>)}
                                {a.appSettings.map(c => <span key={c} className="pill mono">{c}</span>)}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <div className="card elevated" style={{ marginTop: 18, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 240 }}>
                    <div className="strong">{autoMode ? t('outline.autoTitle', { n: autoCount }) : t('outline.buildTitle', { wf: wf.name })}</div>
                    <div className="small muted">{blockers ? t('outline.blockers', { n: blockers }) : autoMode ? t('outline.autoDesc') : t('outline.count', { n: wf.steps.length })}</div>
                </div>
                {s.canResumeBuild && !autoMode && <button className="btn primary lg" disabled={running} onClick={() => void act('backToBuild')}>{t('nav.resume')}</button>}
                {autoMode ? (
                    <>
                        <button className="btn ghost" disabled={!s.skills.ok || running || !!s.busy} onClick={() => void act('startBuilding', { index: idx })} title={t('outline.stepTitle', { wf: wf.name })}><Play size={14} className="flip-rtl" />{t('mode.step')}</button>
                        {a.workflows.length > 1 && <button className="btn" disabled={!s.skills.ok || running || !!s.busy} onClick={() => void act('autoBuild', { index: idx })} title={t('outline.autoOneTitle', { wf: wf.name })}><Zap size={14} />{t('outline.autoOne')}</button>}
                        <button className="btn primary lg" disabled={!s.skills.ok || running || !!s.busy} onClick={() => void act('autoBuild', { all: true })}><Zap size={16} />{t('outline.autoAll', { n: autoCount })}</button>
                    </>
                ) : (
                    <>
                        <button className="btn ghost" disabled={!s.skills.ok || running || !!s.busy} onClick={() => void act('autoBuild', { all: true })} title={t('outline.autoDesc')}><Zap size={14} />{t('outline.autoAll', { n: autoCount })}</button>
                        <button className={s.canResumeBuild ? 'btn lg' : 'btn primary lg'} disabled={!s.skills.ok || running} onClick={() => void act('startBuilding', { index: idx })}
                            title={s.canResumeBuild ? t('nav.startOverTitle') : undefined}><Play size={16} className="flip-rtl" />{s.canResumeBuild ? t('nav.startOver') : t('outline.start')}</button>
                    </>
                )}
            </div>
        </div>
    );
}
