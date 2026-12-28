import { useEffect, useRef, useState } from 'react';
import { Zap, Play, RefreshCw, HelpCircle, Check, Workflow as WfIcon, Layers, Puzzle, Paperclip, GitBranch, AlertTriangle, X, ListChecks, FileDiff, Square, Sparkles } from 'lucide-react';
import { bulkAnswers, isOpen, recommendedAnswer } from '@shared/recommendedAnswer';
import type { SessionView, OpenQuestion, OutlineWorkflow, Analysis } from '@shared/types';
import type { StepTemplate } from '@shared/stepTemplate';
import { inputText } from '@shared/stepTemplate';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { ResumeBuild, AutoRunCard, unsavedWorkflows, LldChangeBanner, CatalogDriftBanner, Collapsible, InfoTip, Elapsed } from './common';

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
        <Collapsible id="outline.facts" card sub={t('facts.sub')} title={<span className="card-title"><ListChecks size={17} />{t('facts.title')} <span className="count">{t('facts.count', { v: verified, n: facts.length })}</span></span>}>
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
        </Collapsible>
    );
}

/** Requirement sections of the LLD the outline covers (checked in code), and the ones it does not. */
function CoverageNote({ a }: { a: Analysis }) {
    const t = useT();
    const c = a.coverage;
    if (!c || !c.total) { return null; }
    if (!c.uncovered.length) { return <div className="small" style={{ marginTop: 6, color: 'var(--ok)' }}><Check size={12} style={{ verticalAlign: '-2px' }} /> {t('coverage.full', { n: c.total })}</div>; }
    return (
        <div className="privacy-note warn-text" style={{ marginTop: 6 }} title={`${t('coverage.title')}\n\n${c.uncovered.map(u => u.path).join('\n')}`}>
            <AlertTriangle size={13} style={{ color: 'var(--warn)' }} />{t('coverage.partialShort', { c: c.covered, n: c.total })}
        </div>
    );
}

/** Shown while the LLD is being (re-)analyzed: same look as the setup page's analysis bar, plus placeholder lines. */
function AnalyzingCard({ s }: { s: SessionView }) {
    const t = useT();
    return (
        <div className="card elevated analyzing-card" style={{ marginBottom: 16 }}>
            <div className="analysis-progress-track">
                <div className="analysis-progress-bar" />
            </div>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="strong">{t('busy.analyze')}{s.busy && <Elapsed since={s.busy.startedAt} now={s.now} />}</div>
                    <div className="small muted ellipsis" dir="auto">{s.busy?.text ?? t('setup.analyzingDesc')}</div>
                </div>
                <div className="pulse-indicator" title={t('busy.analyze')}>
                    <span className="pulse-dot" />
                    <Sparkles size={16} className="sparkle-pulse" />
                </div>
                <button className="btn" onClick={() => void act('cancel')}><Square size={13} />{t('common.stop')}</button>
            </div>
            <div style={{ marginTop: 12 }}>
                <div className="sk" style={{ width: '70%' }} /><div className="sk" style={{ width: '90%' }} /><div className="sk" style={{ width: '55%' }} />
            </div>
        </div>
    );
}

/** The recommended answer in full, with one click to take it as it is or to change it first. */
function Recommended({ text, onUse, onEdit }: { text: string; onUse: () => void; onEdit: () => void }) {
    const t = useT();
    return (
        <div className="q-rec">
            <div className="q-rec-head"><Sparkles size={12} />{t('q.recommended')}</div>
            <div className="q-rec-text" dir="auto">{text}</div>
            <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                <button className="btn sm primary" onClick={onUse}><Check size={13} />{t('q.useRecommended')}</button>
                <button className="btn sm ghost" onClick={onEdit}>{t('q.editRecommended')}</button>
            </div>
        </div>
    );
}

/** Saves the recommended answer of every open question of a card, except the blockers. */
function UseAllRecommended({ a, questions }: { a: Analysis; questions: OpenQuestion[] }) {
    const t = useT();
    const answers = bulkAnswers(questions, a);
    const n = Object.keys(answers).length;
    if (n < 2) { return null; }
    return (
        <div className="row" style={{ margin: '4px 0 10px' }}>
            <button className="btn sm" title={t('q.useAllTitle')} onClick={() => void act('answerQuestions', { answers })}><ListChecks size={13} />{t('q.useAll', { n })}</button>
        </div>
    );
}

function Question({ q, a }: { q: OpenQuestion; a: Analysis }) {
    const t = useT();
    const saved = q.answer ?? '';
    const [val, setVal] = useState(saved);
    // An answer saved elsewhere ("use all") shows up here; a text still being typed stays.
    const before = useRef(saved);
    useEffect(() => {
        const old = before.current;
        before.current = saved;
        setVal(v => (v.trim() && v.trim() !== old ? v : saved));
    }, [saved]);
    const dirty = val.trim() !== saved;
    const component = q.kind === 'component';
    const recommended = isOpen(q) && !val.trim() ? recommendedAnswer(q, a) : undefined;
    const save = () => void act('answerQuestion', { id: q.id, answer: val });
    const use = (text: string) => { setVal(text); void act('answerQuestion', { id: q.id, answer: text }); };
    return (
        <div className="q">
            <div className="row" style={{ alignItems: 'flex-start' }}>
                <span className={cx('pill', `sev-${q.severity}`)}>{q.severity}</span>
                <div style={{ flex: 1 }}>
                    <div title={[q.id, q.lldRef && (component || q.kind === 'workflow' ? q.lldRef : `LLD ${q.lldRef}`)].filter(Boolean).join('\n')}>{component && q.component && <b>{q.component}: </b>}{q.question}</div>
                    {q.sampleName && <div className="small" style={{ marginTop: 4, color: 'var(--ok)' }}><Paperclip size={12} /> {t('q.sample', { n: q.sampleName })}</div>}
                </div>
                {(q.answer || q.sampleName) && !dirty && <Check size={15} style={{ color: 'var(--ok)' }} />}
            </div>
            {recommended && <Recommended text={recommended} onUse={() => use(recommended)} onEdit={() => setVal(recommended)} />}
            <div className="stack" style={{ marginTop: 8 }}>
                <textarea className={cx('textarea', !component && 'short')} rows={Math.min(8, Math.max(component ? 3 : 1, Math.ceil(val.length / 70)))} placeholder={component ? t('q.componentPh') : t('q.answerPh')} dir="auto" value={val} onChange={e => setVal(e.target.value)}
                    onKeyDown={e => { if (!component && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (dirty) { save(); } } }} />
                <div className="row" style={{ gap: 6 }}>
                    <div className="spacer" />
                    {component && <button className="btn sm" title={t('q.attachSampleTitle')} onClick={() => void act('attachSample', { id: q.id })}><Paperclip size={13} />{t('q.attachSample')}</button>}
                    <button className="btn sm" disabled={!dirty} onClick={save}>{t('common.save')}</button>
                </div>
            </div>
        </div>
    );
}

/** How many workflows the AI decided on, and why. */
function PlanCard({ a }: { a: Analysis }) {
    const t = useT();
    const plan = a.workflowPlan;
    if (!plan) { return null; }
    return (
        <Collapsible id="outline.plan" card className="mb18" defaultOpen={false} title={<span className="card-title"><GitBranch size={17} />{t('outline.planTitle')} <span className="count">{t('outline.planCount', { n: plan.count })}</span></span>}>
            <div className="small clamp-3" style={{ marginTop: 6 }} dir="auto" title={plan.reasoning}>{plan.reasoning}</div>
            <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
                {a.workflows.map((w, i) => (
                    <button key={w.name + i} className="pill mono" style={{ cursor: 'pointer' }} title={w.evidence} onClick={() => void act('selectWorkflow', { index: i })}>
                        {w.name}{w.origin && <span className={cx('small', w.origin === 'implied' ? 'warn' : 'muted')} style={{ marginInlineStart: 6 }}>{w.origin === 'implied' ? t('outline.originImplied') : t('outline.originNamed')}</span>}
                    </button>
                ))}
            </div>
            {plan.sources.length > 0 && <div className="small muted ellipsis" style={{ marginTop: 6 }} title={plan.sources.join(' · ')}>{plan.sources.join(' · ')}</div>}
        </Collapsible>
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
        <Collapsible id="outline.components" card className="mb18" sub={asks.length > 0 ? t('outline.compSub') : undefined} title={<span className="card-title"><Puzzle size={17} />{t('outline.compTitle')} {asks.length > 0 && <span className="count">{asks.length}</span>}</span>}>
            <UseAllRecommended a={a} questions={asks} />
            {asks.map(q => {
                const c = comps.find(x => x.questionId === q.id);
                return (
                    <div key={q.id}>
                        {c && (c.role || c.usedBy.length > 0 || c.how) && <div className="small muted clamp-2" style={{ marginTop: 10 }} title={[c.role, c.how, c.usedBy.length ? t('outline.compUsedBy', { w: c.usedBy.join(', ') }) : ''].filter(Boolean).join(' · ')}>{[c.role, c.how, c.usedBy.length ? t('outline.compUsedBy', { w: c.usedBy.join(', ') }) : ''].filter(Boolean).join(' · ')}</div>}
                        <Question q={q} a={a} />
                    </div>
                );
            })}
            {known.length > 0 && (
                <div style={{ marginTop: asks.length ? 12 : 4 }}>
                    <div className="small muted ellipsis" title={t('outline.compKnown')}>{t('outline.compKnown')}</div>
                    <div className="row wrap" style={{ gap: 5, marginTop: 6 }}>
                        {known.map(c => <span key={c.name} className="pill" title={[c.role, c.usedBy.length ? t('outline.compUsedBy', { w: c.usedBy.join(', ') }) : ''].filter(Boolean).join(' · ')}><Check size={11} style={{ color: 'var(--ok)' }} />{c.name} <span className="mono muted">{c.knownAs}</span></span>)}
                    </div>
                </div>
            )}
        </Collapsible>
    );
}

/** What the analysis wrote down about a step: why it exists, and on demand what it needs, gives and cites. */
function TemplateView({ x }: { x: StepTemplate }) {
    const t = useT();
    const missing = x.inputs.filter(i => i.kind === 'missing');
    const rows: Array<[string, string]> = [
        [t('tpl.needs'), x.inputs.map(i => inputText(i)).join(' · ')],
        [t('tpl.gives'), x.outputs.join(' · ')],
        [t('tpl.onError'), x.onError ?? ''],
        [t('tpl.sources'), x.sources.join(' · ')],
    ];
    return (
        <details className="small" style={{ marginTop: 6 }} open={missing.length > 0}>
            <summary style={{ cursor: 'pointer' }}>
                <span className="muted" dir="auto">{x.why || t('tpl.title')}</span>
                {missing.length > 0 && <span className="pill warn" style={{ marginInlineStart: 6 }} title={missing.map(i => i.name).join(', ')}><AlertTriangle size={11} />{t('tpl.missing', { n: missing.length })}</span>}
            </summary>
            <div className="stack" style={{ gap: 3, marginTop: 4 }}>
                {rows.filter(r => r[1]).map(([k, v]) => <div key={k}><span className="strong">{k}</span> <span dir="auto">{v}</span></div>)}
            </div>
        </details>
    );
}

/** The one approval of a workflow's step templates, before it is built. */
function TemplatesBar({ a, wf, busy }: { a: Analysis; wf: OutlineWorkflow; busy: boolean }) {
    const t = useT();
    const items = [wf.trigger.template, ...wf.steps.map(x => x.template)];
    const written = items.filter(Boolean).length;
    if (!written) { return null; }
    const open = a.openQuestions.filter(q => q.kind === 'template' && q.workflow === wf.name && !q.answer && !q.sampleName).length;
    return (
        <div className={cx('banner small', !wf.templatesApproved && open > 0 && 'warn')} style={{ marginBottom: 12 }}>
            <ListChecks size={15} />
            <div style={{ flex: 1, minWidth: 0 }}>
                {t('tpl.count', { n: written, total: items.length })}{open > 0 ? ` ${t('tpl.open', { n: open })}` : ''} <InfoTip text={t('tpl.info')} />
            </div>
            {wf.templatesApproved
                ? <span className="pill ok"><Check size={11} />{t('tpl.approved')}</span>
                : <button className="btn sm" disabled={busy} onClick={() => void act('approveTemplates', { workflow: wf.name })}><Check size={12} />{t('tpl.approve')}</button>}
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
                {wf.trigger.template && <TemplateView x={wf.trigger.template} />}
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
                            {st.notes && <InfoTip text={st.notes} />}
                        </div>
                    )}
                    {st.template && <TemplateView x={st.template} />}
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
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="page-head" style={{ marginBottom: 6 }}>
                        <h2>{t('outline.title')}</h2>
                        {forced ? (
                            <span className="pill accent" title={t('outline.profileForced')}>{profileLabel(forced)} · {t('outline.profileForcedShort')}</span>
                        ) : profiles.length > 0 ? (
                            profiles.map(([p, n]) => <span key={p} className="pill accent" title={profiles.length <= 1 ? a.profileReason : undefined}>{profileLabel(p)}{profiles.length > 1 || a.workflows.length > 1 ? ` ×${n}` : ''}</span>)
                        ) : a.profile && <span className="pill accent" title={a.profileReason}>{profileLabel(a.profile)}</span>}
                    </div>
                    <div className="muted clamp-3" title={a.summary}>{a.summary}</div>
                    <CoverageNote a={a} />
                </div>
                {/* fresh: always ask the model again — a cached answer would return the same outline. */}
                <div className="row" style={{ gap: 6 }}>
                    <button className={answered ? 'btn primary' : 'btn'} disabled={analyzing || running || !!s.busy || !s.skills.ok || !s.ai.ready}
                        title={!s.ai.ready ? s.ai.reason : answered > 0 && !analyzing ? t('outline.reanalyzeHint', { n: answered }) : undefined}
                        onClick={() => void act('analyze', { fresh: true })}><RefreshCw size={14} className={analyzing ? 'spark' : undefined} />{analyzing ? t('outline.analyzing') : t('outline.reanalyze')}</button>
                    {analyzing && <button className="btn ghost sm" onClick={() => void act('cancel')}>{t('common.cancel')}</button>}
                </div>
            </div>
            {analyzing && <AnalyzingCard s={s} />}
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
                <Collapsible id="outline.workflows" card sub={t('outline.workflowsSub')} title={<span className="card-title"><WfIcon size={17} />{t('outline.workflows')}</span>}>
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
                            {wfProfile && <span className="pill accent" title={forced ? t('outline.profileForced') : [wf.profileReason && t('outline.profileWhy', { why: wf.profileReason }), wf.skeletonId].filter(Boolean).join('\n')}>{profileLabel(wfProfile)}</span>}
                            {wf.origin && <span className={cx('pill', wf.origin === 'implied' && 'warn')}>{wf.origin === 'implied' ? t('outline.originImplied') : t('outline.originNamed')}</span>}
                            {wf.savedPath && <span className="pill ok mono" title={wf.savedPath}><Check size={11} />{t('outline.saved')}</span>}
                            <InfoTip text={[wf.title, wf.summary, wf.evidence].filter(Boolean).join('\n\n')} />
                        </div>
                        {wf.stale && (
                            <div className="banner warn small" style={{ marginTop: 8 }}>
                                <FileDiff size={15} />
                                <div style={{ flex: 1, minWidth: 0 }} dir="auto">{t('stale.workflow', { why: wf.stale })}</div>
                                <ReviewedButton wf={wf.name} busy={!!s.busy || running} />
                            </div>
                        )}
                    </div>
                    <TemplatesBar a={a} wf={wf} busy={!!s.busy || running} />
                    <Timeline wf={wf} busy={!!s.busy || running} />
                </Collapsible>

                <div className="stack">
                    <Collapsible id="outline.questions" card sub={t('outline.questionsSub')} title={<span className="card-title"><HelpCircle size={17} />{t('outline.questions')} <span className="count">{otherQuestions.length}</span></span>}>
                        <UseAllRecommended a={a} questions={otherQuestions} />
                        {otherQuestions.length === 0 ? <div className="small muted">{t('outline.noQuestions')}</div>
                            : otherQuestions.map(q => <Question key={q.id} q={q} a={a} />)}
                    </Collapsible>
                    <FactsCard a={a} wf={wf} />
                    {(a.appSettings.length > 0 || a.connections.length > 0) && (
                        <Collapsible id="outline.implied" card defaultOpen={false} title={<span className="card-title">{t('outline.implied')}</span>}>
                            <div className="row wrap" style={{ gap: 5 }}>
                                {a.connections.map(c => <span key={c} className="pill mono accent">{c}</span>)}
                                {a.appSettings.map(c => <span key={c} className="pill mono">{c}</span>)}
                            </div>
                        </Collapsible>
                    )}
                </div>
            </div>

            <div className="card elevated action-bar">
                <div className="action-bar-text">
                    <div className="row" style={{ gap: 6 }}>
                        <span className="strong">{autoMode ? t('outline.autoTitle', { n: autoCount }) : t('outline.buildTitle', { wf: wf.name })}</span>
                        {autoMode && <InfoTip text={t('outline.autoDesc')} />}
                    </div>
                    <div className={cx('small ellipsis', blockers ? 'warn-text' : 'muted')} title={blockers ? t('outline.blockers', { n: blockers }) : t('outline.count', { n: wf.steps.length })}>{blockers ? t('outline.blockersShort', { n: blockers }) : t('outline.countShort', { n: wf.steps.length })}</div>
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
