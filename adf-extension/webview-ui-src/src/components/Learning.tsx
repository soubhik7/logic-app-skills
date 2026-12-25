/**
 * Settings ▸ Learning (the shared skills hub and the learning agent) and the judges card shown
 * after a save. The skills are never editable here: users see what is shared, what the agent
 * proposed, which evals each proposal passed or failed, and which skill versions it published.
 */
import { useMemo, useState } from 'react';
import {
    GraduationCap, RefreshCw, Loader2, FolderPlus, Github, Share2, Eye, Scale, Play, Square, ShieldCheck, Lock, CheckCircle2, XCircle,
    AlertTriangle, ChevronDown, ChevronRight, History, GitPullRequest, Settings2, HelpCircle, Gavel, Crosshair, Sparkles, ClipboardPaste, FileCog, Info,
    GitBranch, X, Search,
} from 'lucide-react';
import type { SessionView, LearningProposalView, JudgeView } from '@shared/types';
import { act } from '../api';
import { cx, safeHttps } from '../util';
import { spentTokens } from '../format';
import { useT, type Key, type T } from '../i18n';
import { Toggle, Collapsible, InfoTip } from './common';
import { NodeEditor } from './NodeEditor';
import { openWorkflowEditor } from '../ui';
import { criterionTargets } from '@shared/judgeTargets';
import { signalBlocks } from '@shared/learningBlocks';

const ago = (t: number | undefined, f: (k: Key, p?: Record<string, string | number>) => string) => {
    if (!t) { return f('learn.never'); }
    const m = Math.round((Date.now() - t) / 60_000);
    return m < 1 ? f('learn.justNow') : m < 60 ? f('learn.minAgo', { n: m }) : m < 1440 ? f('learn.hAgo', { n: Math.round(m / 60) }) : new Date(t).toLocaleDateString();
};

const STATUS_PILL: Record<LearningProposalView['status'], string> = {
    'applied': 'ok', 'pending-owner': 'accent', 'rejected-by-gate': 'err', 'rejected-by-policy': 'err', 'no-change': '', 'error': 'warn',
};

/** The name of an eval; its English title when this version of the builder does not know it (a newer hub). */
const checkName = (t: T, c: { id: string; title: string }): string => {
    const key = `learn.check.${c.id}`;
    const name = t(key as Key);
    return name === key ? c.title : name;
};

function Proposal({ p }: { p: LearningProposalView }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <div className="proposal">
            <button className="proposal-head" onClick={() => setOpen(!open)} aria-expanded={open}>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}
                <span className="strong ellipsis" style={{ flex: 1, textAlign: 'start' }} dir="auto">{p.title}</span>
                {p.release && <span className="pill mono">{p.release}</span>}
                <span className={cx('pill', STATUS_PILL[p.status])}>{t(`learn.status.${p.status}` as Key)}</span>
            </button>
            {open && (
                <div className="proposal-body">
                    <div className="small muted" dir="auto">{p.signal}</div>
                    <div className="small" style={{ margin: '6px 0' }}>{t('learn.support', { n: p.support, users: p.distinctUsers })}{p.risk ? ` · ${t('learn.risk')}: ${p.risk}` : ''} · <span className="mono">{p.proposal}</span></div>
                    {p.statusReason && <div className="small" style={{ marginBottom: 6 }} dir="auto">{p.statusReason}</div>}
                    {p.operations.length > 0 && <div className="small mono" dir="ltr" style={{ marginBottom: 6 }}>{p.operations.map(o => <div key={o}>• {o}</div>)}</div>}
                    {p.gate && (
                        <div className="gate">
                            <div className="row small strong" style={{ marginBottom: 4 }}>
                                {p.gate.passed ? <CheckCircle2 size={14} style={{ color: 'var(--ok)' }} /> : <XCircle size={14} style={{ color: 'var(--err)' }} />}
                                {t(p.gate.passed ? 'learn.gatePass' : 'learn.gateFail')}
                            </div>
                            {p.gate.checks.map(c => (
                                <div key={c.id} className={cx('gate-check', !c.passed && 'bad')}>
                                    {c.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                                    <span>{checkName(t, c)}</span>
                                    {c.detail && <span className="muted">· {c.detail}</span>}
                                    {!c.passed && c.regressions.slice(0, 3).map(r => <div key={r} className="tiny mono" dir="ltr">{r}</div>)}
                                </div>
                            ))}
                        </div>
                    )}
                    {safeHttps(p.pullRequest) && <a className="small" href={safeHttps(p.pullRequest)} style={{ color: 'var(--accent-text)' }}><GitPullRequest size={12} /> {p.pullRequest}</a>}
                </div>
            )}
        </div>
    );
}

export function LearningSettings({ s }: { s: SessionView }) {
    const t = useT();
    const l = s.learning;
    const run = l.agent.lastRun;
    const [allSignals, setAllSignals] = useState(false);
    // Signals exist but none was acted on: say what each group really waits for.
    const blocked = signalBlocks(run, l.policy);
    // A GitHub hub without the file has nothing to open (a 404): offer to create it on a review branch.
    const policyLabel = t(l.policy?.builtIn && l.hub.kind === 'github' ? 'learn.createPolicy' : 'learn.openPolicy');
    return (
        <div className="stack" style={{ gap: 16 }}>
            <div>
                <h3 className="h-info">{t('settings.learning')}<InfoTip text={t('learn.desc')} size={14} /></h3>
            </div>

            {/* Hub */}
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row wrap" style={{ marginBottom: 8, rowGap: 6 }}>
                    {l.hub.kind === 'github' ? <Github size={15} /> : <Share2 size={15} />}
                    <span className="strong">{t('learn.hub')}</span>
                    <div className="spacer" />
                    {l.hub.configured && <button className="btn sm" disabled={l.sync.running} onClick={() => void act('learningSync', { force: true })}>{l.sync.running ? <Loader2 size={13} className="spark" /> : <RefreshCw size={13} />}{t('learn.syncNow')}</button>}
                    <button className="btn sm ghost" title={t('learn.configureTip')} onClick={() => void act('learningSetupHub')}><Settings2 size={13} />{t('learn.configure')}</button>
                </div>
                {l.hub.detected && !l.hub.connected && (
                    <div className="banner info small" style={{ marginBottom: 10 }}>
                        <Github size={15} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div>{t(l.hub.detected.source === 'folder' ? 'learn.detectedFolder' : 'learn.detected')}</div>
                            <div className="mono tiny" dir="ltr" style={{ wordBreak: 'break-all', marginTop: 2 }}>github.com/{l.hub.detected.repository}{l.hub.detected.path ? `/${l.hub.detected.path}` : ''}</div>
                        </div>
                        <button className="btn sm primary" disabled={l.sync.running} onClick={() => void act('learningUseDetected')}><CheckCircle2 size={13} />{t('learn.useDetected')}</button>
                    </div>
                )}
                {!l.hub.configured ? (
                    <div className="stack" style={{ gap: 10 }}>
                        <div className="small clamp-2" title={t('learn.noHub')}>{t('learn.noHub')}</div>
                        <div className="row wrap">
                            <button className="btn primary sm" onClick={() => void act('learningCreateHub')}><FolderPlus size={13} />{t('learn.createHub')}</button>
                            <button className="btn sm" onClick={() => void act('learningSetupHub')}><Github size={13} />{t('learn.useGitHub')}</button>
                        </div>
                    </div>
                ) : (
                    <dl className="kv">
                        <dt>{t('learn.location')}</dt><dd className="mono small" dir="ltr" style={{ wordBreak: 'break-all' }}>{l.hub.label}</dd>
                        {l.hub.kind === 'github' && <><dt>{t('learn.account')}</dt>
                            <dd className="row" style={{ gap: 8 }}><span className="mono small" dir="ltr">{l.hub.account ?? '—'}</span>
                                {l.hub.via === 'git'
                                    ? <span className="muted small">{t('learn.viaGit')}</span>
                                    : <button className="btn sm ghost" onClick={() => void act('learningChooseAccount')}>{t('learn.changeAccount')}</button>}</dd></>}
                        <dt>{t('learn.state')}</dt>
                        <dd>{l.hub.needsSignIn ? <button className="btn sm" onClick={() => void act('learningConnectGitHub')}><Github size={13} />{t('learn.signIn')}</button>
                            : l.hub.error ? (
                                <div className="stack" style={{ gap: 8 }}>
                                    <span style={{ color: 'var(--err)' }}>{l.hub.error}</span>
                                    <div className="row wrap">
                                        {l.hub.kind === 'github' && l.hub.via !== 'git' && <button className={`btn sm${l.hub.ssoRequired ? ' primary' : ''}`} onClick={() => void act('learningChooseAccount')}><Github size={13} />{t('learn.chooseAccount')}</button>}
                                        <button className="btn sm" disabled={l.sync.running} onClick={() => void act('learningSync', { force: true })}>{l.sync.running ? <Loader2 size={13} className="spark" /> : <RefreshCw size={13} />}{t('learn.retry')}</button>
                                        <button className="btn sm" disabled={l.sync.running} title={t('learn.configureTip')} onClick={() => void act('learningSetupHub')}><Search size={13} />{t('learn.findHub')}</button>
                                    </div>
                                </div>
                            )
                                : l.hub.connected ? <span className="pill ok"><CheckCircle2 size={11} />{t('learn.connected')}</span> : <span className="pill">{t('learn.connecting')}</span>}</dd>
                        <dt>{t('learn.skillsVersion')}</dt><dd>{l.skills ? <><span className="mono">{l.skills.version}</span> <span className="muted small">· {t('learn.synced', { when: ago(l.skills.syncedAt, t) })}</span></> : '—'}</dd>
                    </dl>
                )}
                {(l.hub.via === 'git' || l.managed) && <div className="privacy-note" title={[l.hub.via === 'git' && t('learn.gitMode'), l.managed && t('learn.managed')].filter(Boolean).join('\n\n')}><Lock size={13} />{t(l.managed ? 'learn.managedShort' : 'learn.gitShort')}</div>}
                {l.skills?.restored?.length ? <div className="banner warn small" style={{ marginTop: 10 }}><AlertTriangle size={15} /><div>{t('learn.restored', { n: l.skills.restored.length })}<div className="tiny mono" dir="ltr">{l.skills.restored.slice(0, 3).join(' · ')}</div></div></div> : null}
                {l.skills?.warnings.map(w => <div key={w} className="banner warn small" style={{ marginTop: 10 }}><AlertTriangle size={15} /><div dir="auto">{w}</div></div>)}
            </div>

            {/* What this machine contributes */}
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ marginBottom: 10, gap: 6 }}><Share2 size={15} /><span className="strong">{t('learn.contribution')}</span><InfoTip text={t('learn.installId', { id: l.installId })} /></div>
                <div className="stack" style={{ gap: 10 }}>
                    <Toggle on={l.sharing.enabled} onChange={v => void act('learningSetting', { key: 'learning.shareObservations', value: v })} title={t('learn.share')} desc={t('learn.shareDesc')} />
                    <Toggle on={l.judgeOnSave} onChange={v => void act('learningSetting', { key: 'learning.judgeOnSave', value: v })} title={t('learn.judgeOnSave')} desc={t('learn.judgeOnSaveDesc')} />
                    <Toggle on={l.agent.autoRun} onChange={v => void act('learningSetting', { key: 'learning.runAgent', value: v })} title={t('learn.runHere')} desc={t('learn.runHereDesc')} />
                </div>
                <div className="row wrap small" style={{ marginTop: 12, gap: 8 }}>
                    <span className="pill" title={t('learn.pending', { n: l.sharing.pendingEvents })}>{l.sharing.pendingEvents} {t('learn.pendingShort')}</span>
                    <span className="pill" title={t('learn.outbox', { n: l.sharing.outbox })}>{l.sharing.outbox} {t('learn.outboxShort')}</span>
                    <span className="pill ok" title={t('learn.uploaded', { n: l.sharing.uploaded, when: ago(l.sharing.lastUploadAt, t) })}>{l.sharing.uploaded} {t('learn.uploadedShort')}</span>
                    <div className="spacer" />
                    <button className="btn sm ghost" onClick={() => void act('learningOpenPending')}><Eye size={13} />{t('learn.whatShared')}</button>
                </div>
                {l.sharing.lastError && <div className="banner err small" style={{ marginTop: 8 }}><XCircle size={15} /><div dir="auto">{l.sharing.lastError}</div></div>}

            </div>

            {/* Agent + policy */}
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ marginBottom: 8 }}>
                    <GraduationCap size={15} /><span className="strong">{t('learn.agent')}</span>
                    <InfoTip text={[t('learn.agentDesc'), t('learn.agentPublish'), l.skills?.skillCount != null && l.skills.entryCount != null ? t('learn.agentScope', { skills: l.skills.skillCount, entries: l.skills.entryCount }) : ''].filter(Boolean).join('\n\n')} />
                    {l.agent.running && <span className="pill accent"><Loader2 size={11} className="spark" />{t('learn.running')}</span>}
                    <div className="spacer" />
                    {l.agent.running
                        ? <button className="btn sm" onClick={() => void act('learningStop')}><Square size={12} />{t('learn.stop')}</button>
                        : <button className="btn sm primary" disabled={!l.agent.canRun || !s.ai.ready} title={l.agent.reason} onClick={() => void act('learningRun')}><Play size={12} />{t('learn.runNow')}</button>}
                </div>
                {l.agent.progress && <div className="small" style={{ marginBottom: 8 }} dir="auto">{l.agent.progress}</div>}
                {l.policy && (
                    <dl className="kv">
                        <dt>{t('learn.approval')}</dt><dd>{t(l.policy.approval === 'auto' ? 'learn.approvalAuto' : 'learn.approvalOwner', { risk: l.policy.maxAutoRisk })}</dd>
                        <dt>{t('learn.threshold')}</dt><dd>{t('learn.thresholdVal', { n: l.policy.minSupport, users: l.policy.minDistinctUsers })}</dd>
                        <dt>{t('learn.protected')}</dt><dd className="mono small" dir="ltr">{l.policy.protectedSkills.join(', ')}</dd>
                        <dt>{t('learn.rollback')}</dt><dd>{l.policy.rollbackOnRegression ? t('common.on') : t('common.off')}</dd>
                    </dl>
                )}
                {l.hub.configured && (
                    <div className="row wrap" style={{ marginTop: 8, gap: 8 }}>
                        <button className="btn sm ghost" onClick={() => void act('learningOpenPolicy')}><FileCog size={13} />{policyLabel}</button>
                        <InfoTip text={t('learn.policyHint')} />
                        {l.policy?.builtIn && <span className="small muted" style={{ flexBasis: '100%' }}>{t('learn.policyBuiltIn')}</span>}
                    </div>
                )}
                {run && (
                    <div className="last-run">
                        <div className="row small"><History size={13} /><span className="strong">{t('learn.lastRun')}</span><span className="muted">{new Date(run.endedAt).toLocaleString()}</span></div>
                        <div className="small" style={{ marginTop: 4 }}>
                            {run.error ? <span style={{ color: 'var(--err)' }} dir="auto">{run.error}</span>
                                : t('learn.runSummary', { batches: run.batchesAnalyzed, signals: run.clusters.length, eligible: run.clusters.filter(c => c.eligible).length, applied: run.proposals.filter(p => p.status === 'applied').length })}
                            {run.release && <> · <span className="pill ok mono">{run.release}</span></>}
                            {run.branch && <> · <span className="pill mono" dir="ltr" title={run.branch}><GitBranch size={11} />{run.branch}</span></>}
                            {safeHttps(run.pullRequest) && <> · <a href={safeHttps(run.pullRequest)} style={{ color: 'var(--accent-text)' }}><GitPullRequest size={11} /> PR</a></>}
                            {!!run.usage?.calls && <span className="muted"> · {t('tok.calls')}: {run.usage.calls} · {t('tok.tokensN', { n: spentTokens(run.usage) })}</span>}
                        </div>
                        {run.clusters.length > 0 && (
                            <div className="tiny muted" style={{ marginTop: 6 }}>
                                {run.clusters.slice(0, allSignals ? undefined : 6).map(c => <div key={c.key} dir="auto">{c.eligible ? '●' : '○'} {c.title} — {t('learn.support', { n: c.support, users: c.distinctUsers })}{c.reason ? ` (${c.reason})` : ''}</div>)}
                                {run.clusters.length > 6 && <button className="btn ghost sm" style={{ padding: '2px 0' }} onClick={() => setAllSignals(!allSignals)}>{allSignals ? t('learn.showFewer') : t('learn.showAll', { n: run.clusters.length })}</button>}
                            </div>
                        )}
                        {blocked && (
                            <div className="banner info small" style={{ marginTop: 10 }}>
                                <Info size={15} />
                                <div>
                                    <div>{t('learn.blockedNone', { n: run.clusters.length })}</div>
                                    {blocked.calibration > 0 && <div>• {t('learn.blockedCalibration', { n: blocked.calibration })}</div>}
                                    {blocked.support > 0 && <div>• {t('learn.blockedSupport', { n: blocked.support, min: l.policy!.minSupport })}</div>}
                                    {blocked.users > 0 && <div>• {t('learn.blockedUsers', { n: blocked.users, users: l.policy!.minDistinctUsers })}</div>}
                                    {blocked.other > 0 && <div>• {t('learn.blockedOther', { n: blocked.other })}</div>}
                                    <div style={{ marginTop: 6 }}>{t('learn.blockedNow', { learn: t('wf.learn') })}</div>
                                    {blocked.users > 0 && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => void act('learningOpenPolicy')}><FileCog size={12} />{policyLabel}</button>}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Proposals + learned releases */}
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ marginBottom: 8, gap: 6 }}><ShieldCheck size={15} /><span className="strong">{t('learn.proposals')}</span><InfoTip text={t('learn.proposalsSub')} /></div>
                {l.proposals.length ? <div className="stack" style={{ gap: 6 }}>{l.proposals.map(p => <Proposal key={p.proposal} p={p} />)}</div> : <div className="small muted">{t('learn.noProposals')}</div>}
                {l.releases.length > 0 && (
                    <>
                        <div className="row" style={{ margin: '14px 0 6px' }}><History size={14} /><span className="strong small">{t('learn.releases')}</span></div>
                        {l.releases.map(r => <div key={r.version} className="small" style={{ marginBottom: 6 }}><span className="pill mono">{r.version}</span> <span className="muted">{r.date}</span>{r.lines.map(x => <div key={x} className="tiny" dir="auto">• {x}</div>)}</div>)}
                    </>
                )}
            </div>

            <div className="privacy-note" title={t('learn.how')}><HelpCircle size={13} />{t('learn.howShort')}</div>
        </div>
    );
}

type Criterion = JudgeView['criteria'][number];

/** "/definition/actions/Scope-Try/actions/Log_Start/inputs" → "Log_Start/inputs": the one-line summary names the step, not its JSON path (the full text opens on click). */
const shortPointers = (s: string): string => s.replace(/\/definition(?:\/(?:triggers|actions)\/([^\s/]+))+/g, '$1');

const LLM_IDS = ['ERR', 'IDEM', 'SEC', 'OBS', 'PERF', 'NAME', 'MAINT'];

/** The point of a finding without the JSON pointers, section numbers and rule codes: "the logger URI and request body …". */
function reasonOf(c: Criterion): string {
    const text = shortPointers((c.note || c.evidence || '').trim());
    const dash = text.indexOf(' — ');
    const colon = text.indexOf(': ');
    const cut = dash >= 0 && (colon < 0 || dash < colon) ? dash + 3 : colon >= 0 ? colon + 2 : 0;
    const rest = text.slice(cut).replace(/^[A-Z]{2,6}-\d+:\s*/, '').trim();
    return rest || text;
}

/** One finding: click to see it in full, jump to the step(s) it cites and fix them in place. */
function Finding({ s, j, c, onFocusNode }: { s: SessionView; j: JudgeView; c: Criterion; onFocusNode?: (name: string) => void }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const [editing, setEditing] = useState<string>();
    const targets = useMemo(() => criterionTargets(s.workflowJson.definition, c, { judge: j.judge, triggerName: s.triggerName, steps: s.steps }), [s.workflowJson, s.triggerName, s.steps, c, j.judge]);
    const toggle = () => {
        if (open) { setOpen(false); return; }
        setOpen(true);
        if (targets[0]) { setEditing(targets[0]); onFocusNode?.(targets[0]); }
    };
    const fixWithAi = () => {
        const target = editing ?? targets[0];
        const finding = `${c.evidence}${c.note ? ` — ${c.note}` : ''}`.slice(0, 1000);
        const how = target ? `Update the existing action "${target}" (mode "update", targetAction "${target}").` : 'Recommend the change that fixes it.';
        void act('recommend', { feedback: `Fix the ${j.judge === 'product' ? 'product' : 'engineering-quality (LLM)'} judge finding ${c.id}${target ? ` on "${target}"` : ''}: ${finding}. ${how}` });
    };
    const label = j.judge === 'llm' && LLM_IDS.includes(c.id) ? t(`judge.id.${c.id}` as Key) : (targets[0] ?? c.id);
    const reason = reasonOf(c) || t('judge.noEvidence');
    return (
        <div className={cx('finding', open && 'open')}>
            <button className={cx('judge-c', !c.pass && 'bad')} onClick={toggle} aria-expanded={open} title={shortPointers(c.evidence)}>
                {c.pass ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                <span className="judge-label" dir="auto">{label}</span>
                {!open && !c.pass && <span className="small muted ellipsis" dir="auto">{reason}</span>}
                {open ? <ChevronDown size={12} className="chev" /> : <ChevronRight size={12} className="chev flip-rtl" />}
            </button>
            {open && (
                <div className="finding-body">
                    <div className="small" dir="auto" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{reason}</div>
                    <details className="judge-details">
                        <summary>{t('judge.details')}</summary>
                        <div className="tiny muted" dir="auto" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.evidence || t('judge.noEvidence')}</div>
                        {c.note && <div className="tiny muted" dir="auto" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{c.note}</div>}
                    </details>
                    <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                        {targets.length
                            ? targets.map(n => <button key={n} className={cx('btn sm', editing === n && 'primary')} dir="ltr" onClick={() => { setEditing(n); onFocusNode?.(n); }}><Crosshair size={12} />{n}</button>)
                            : <span className="tiny muted">{t('judge.noTarget')}</span>}
                        <div className="spacer" />
                        {!c.pass && s.ai.ready && <button className="btn sm" disabled={!!s.busy} onClick={fixWithAi}><Sparkles size={12} />{t('judge.fixAi')}</button>}
                    </div>
                    {editing && (
                        <div style={{ marginTop: 10 }}>
                            <NodeEditor s={s} name={editing} onClose={() => setEditing(undefined)} onRenamed={n => { setEditing(n); onFocusNode?.(n); }} />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function Verdict({ s, j, onFocusNode }: { s: SessionView; j: JudgeView; onFocusNode?: (name: string) => void }) {
    const t = useT();
    const [showPassed, setShowPassed] = useState(false);
    const failed = j.criteria.filter(c => !c.pass);
    const ok = j.criteria.filter(c => c.pass);
    return (
        <div className="judge">
            <div className="row small">
                <span className="strong">{t(j.judge === 'product' ? 'judge.product' : 'judge.llm')}</span>
                <span className={cx('pill', j.verdict === 'pass' ? 'ok' : j.verdict === 'fail' ? 'err' : 'warn')}>{t(`judge.verdict.${j.verdict}` as Key)}</span>
                <span className="muted">{ok.length}/{j.criteria.length}</span>
            </div>
            <div className="judge-criteria">
                {failed.map(c => <Finding key={c.id} s={s} j={j} c={c} onFocusNode={onFocusNode} />)}
                {ok.length > 0 && (
                    <button className="judge-passed" onClick={() => setShowPassed(v => !v)} aria-expanded={showPassed}>
                        {showPassed ? <ChevronDown size={12} /> : <ChevronRight size={12} className="flip-rtl" />}{t('judge.passed', { n: ok.length })}
                    </button>
                )}
                {showPassed && ok.map(c => <Finding key={c.id} s={s} j={j} c={c} onFocusNode={onFocusNode} />)}
            </div>
        </div>
    );
}

/** Shown after a save: the advisory judges (JDG-08) — failed criteria also feed the learning loop. */
export function JudgesCard({ s, onFocusNode }: { s: SessionView; onFocusNode?: (name: string) => void }) {
    const t = useT();
    const l = s.learning;
    const toFix = l.judges.reduce((n, j) => n + j.criteria.filter(c => !c.pass).length, 0);
    if (!l.judging && !l.judges.length) {
        return (s.saved || s.pending?.done) && s.ai.ready ? (
            <div className="row wrap" style={{ marginBottom: 12, gap: 6 }}>
                <button className="btn sm" onClick={() => void act('judge')}><Gavel size={13} />{t('judge.run')}</button>
                <button className="btn sm ghost" disabled={!!s.busy} onClick={() => openWorkflowEditor(true)}><ClipboardPaste size={12} />{t('judge.paste')}</button>
            </div>
        ) : null;
    }
    return (
        <Collapsible id="build.judges" card className="judges mb12" sub={`${t('judge.advisory')} ${t('judge.clickHint')}`}
            title={<span className="row wrap" style={{ gap: 8 }}>
                <Scale size={15} style={{ color: 'var(--accent-text)' }} />
                <span className="strong">{t('judge.title')}</span>
                {l.judging && <Loader2 size={13} className="spark" />}
                {s.judgesStale && !l.judging && <span className="pill warn">{t('judge.stale')}</span>}
            </span>}
            meta={<>
                {!l.judging && <button className="btn sm ghost" disabled={!!s.busy} onClick={() => openWorkflowEditor(true)}><ClipboardPaste size={12} />{t('judge.paste')}</button>}
                {!l.judging && <button className={cx('btn sm', s.judgesStale ? 'primary' : 'ghost')} onClick={() => void act('judge')}><RefreshCw size={12} />{t('judge.again')}</button>}
            </>}>
            {!l.judging && (
                <div className={cx('judge-next', toFix === 0 && 'ok')}>
                    {toFix === 0 ? <CheckCircle2 size={14} /> : <Crosshair size={14} />}
                    <span>{toFix === 0 ? t('judge.allGood') : t('judge.next', { n: toFix })}</span>
                </div>
            )}
            <div className="stack" style={{ gap: 10 }}>{l.judges.map(j => <Verdict key={j.judge} s={s} j={j} onFocusNode={onFocusNode} />)}</div>
        </Collapsible>
    );
}

/**
 * "Learn from it" (a pasted actual workflow): the learning agent's progress, then where the change went —
 * a review branch of the hub (with its pull request page), a proposal for the owners, or nothing to learn.
 */
export function LearnFromWorkflowCard({ s }: { s: SessionView }) {
    const t = useT();
    const lw = s.learning.fromWorkflow;
    if (!lw) { return null; }
    const cls = lw.running ? 'info' : lw.error ? 'err' : lw.branch ? 'ok' : 'warn';
    return (
        <div className={cx('banner learn-wf', cls)} style={{ marginBottom: 12, animation: 'rec-in .35s var(--ease)' }} aria-live="polite">
            {lw.running ? <Loader2 size={17} className="spark" /> : lw.error ? <XCircle size={17} style={{ color: 'var(--err)' }} /> : lw.branch ? <GitBranch size={17} style={{ color: 'var(--ok)' }} /> : <Info size={17} style={{ color: 'var(--warn)' }} />}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                    <span className="strong" dir="auto" style={{ wordBreak: 'break-word' }}>{t('learnwf.title', { wf: lw.workflow })}</span>
                    <span className="pill">{t('learnwf.signals', { n: lw.signals })}</span>
                </div>
                {lw.running && <div className="small" style={{ marginTop: 2 }} dir="auto">{lw.progress}</div>}
                {!lw.running && lw.error && <div className="small" style={{ marginTop: 2, wordBreak: 'break-word' }} dir="auto">{lw.error}</div>}
                {!lw.running && !lw.error && lw.branch && <div className="small" style={{ marginTop: 2, wordBreak: 'break-word' }} dir="auto">{t('learnwf.pushed', { branch: lw.branch })}</div>}
                {!lw.running && !lw.error && !lw.branch && <div className="small" style={{ marginTop: 2 }} dir="auto">{t(lw.kept ? 'learnwf.kept' : 'learnwf.none')}</div>}
                {lw.proposals.length > 0 && (
                    <div className="stack" style={{ marginTop: 6, gap: 3 }}>
                        {lw.proposals.map((p, i) => (
                            <div key={i} className="row small" style={{ gap: 6, minWidth: 0 }} title={p.statusReason ? `${p.title} — ${p.statusReason}` : p.title}>
                                <span className={cx('pill tiny', STATUS_PILL[p.status])}>{p.status === 'applied' && lw.branch ? t('learnwf.onBranch') : t(`learn.status.${p.status}` as Key)}</span>
                                <span className="ellipsis" dir="auto">{p.title}</span>
                            </div>
                        ))}
                    </div>
                )}
                {!lw.running && lw.url && (
                    <div className="row wrap" style={{ marginTop: 8 }}>
                        <button className="btn sm" onClick={() => void act('learningOpenBranch')}><GitPullRequest size={13} />{t('learnwf.openPr')}</button>
                    </div>
                )}
            </div>
            {!lw.running && <button className="btn ghost icon" onClick={() => void act('learningDismissFromWorkflow')} title={t('common.close')} aria-label={t('common.close')}><X size={13} /></button>}
        </div>
    );
}
