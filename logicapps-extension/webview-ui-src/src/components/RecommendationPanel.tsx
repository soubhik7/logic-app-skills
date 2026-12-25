import { useEffect, useRef, useState } from 'react';
import {
    Sparkles, Check, CornerDownRight, MessageSquarePlus, SkipForward, X, Pencil, AlertTriangle, ListTodo, Settings2, Plug, BookMarked,
    Square, Wand2, PartyPopper, Bot, FileText, Lightbulb, Send, Layers, BookOpen, Recycle, Split, ChevronDown, ChevronRight,
} from 'lucide-react';
import type { SessionView, Recommendation } from '@shared/types';
import { act } from '../api';
import { cx, typeIcon, typeBrand } from '../util';
import { useT, type Key } from '../i18n';
import { openSettings, openSkills } from '../ui';
import { JsonBlock, TierPill, ConfidenceMeter, Section, BuiltByPill, Elapsed } from './common';
import { SlidePill } from './Motion';

function nextOutlineItem(s: SessionView, triggerLabel: string): { label: string; title: string } | undefined {
    const wf = s.analysis && s.activeWorkflowIndex >= 0 ? s.analysis.workflows[s.activeWorkflowIndex] : undefined;
    if (!s.triggerName) { return { label: triggerLabel, title: wf?.trigger.title ?? triggerLabel }; }
    const st = wf?.steps.find(x => x.status === 'pending');
    return st ? { label: st.id, title: st.title } : undefined;
}

function Thinking({ s }: { s: SessionView }) {
    const t = useT();
    const running = s.skillUsage.activities.find(a => a.id === s.skillUsage.runningId);
    const skills = running ? Array.from(new Set(running.uses.map(u => u.skill))) : [];
    return (
        <div className="thinking">
            <div className="row" style={{ marginBottom: 6 }}>
                <Sparkles size={17} className="spark" />
                <span className="strong">{t(`busy.${s.busy?.kind ?? 'recommend'}` as Key)}</span>
                <div className="spacer" />
                {s.busy && <Elapsed since={s.busy.startedAt} now={s.now} />}
                <button className="btn sm" onClick={() => void act('cancel')}><Square size={12} />{t('common.stop')}</button>
            </div>
            <div className="small muted ellipsis" dir="auto" title={`${s.busy?.text ?? ''}\n\n${t('rec.thinkingDesc')}`} style={{ marginBottom: 10 }}>{s.busy?.text}</div>
            {skills.length > 0 && (
                <div style={{ marginBottom: 10 }}>
                    <button className="btn ghost sm" style={{ padding: '2px 0' }} onClick={openSkills}><span className="live-dot" />{t('rec.usingSkills')} · {running!.uses.length}</button>
                    <div className="row wrap" style={{ gap: 5, marginTop: 6 }}>{skills.map((sk, i) => <span key={sk} className="skill-chip" style={{ animationDelay: `${i * 60}ms` }} dir="ltr"><BookOpen size={10} />{sk}</span>)}</div>
                </div>
            )}
            <div className="sk" style={{ width: '62%' }} /><div className="sk" style={{ width: '88%' }} /><div className="sk" style={{ width: '74%' }} /><div className="sk" style={{ width: '40%' }} />
        </div>
    );
}

function Idle({ s }: { s: SessionView }) {
    const t = useT();
    const [hint, setHint] = useState('');
    const next = nextOutlineItem(s, t('outline.trigger'));
    const disabled = !s.ai.ready || !s.skills.ok;
    return (
        <div className="idle">
            <Wand2 size={24} style={{ color: 'var(--accent-text)' }} />
            <div className="strong" style={{ fontSize: '1.05em', marginTop: 6 }}>{s.triggerName ? t('rec.readyNext') : t('rec.startTrigger')}</div>
            <div className="small muted ellipsis" style={{ margin: '4px auto 12px', maxWidth: 440 }} dir="auto"
                title={`${t('rec.goesInto')} ${s.containers.find(c => c.id === s.cursor)?.label ?? s.cursor} — ${t('rec.changeWhere')}`}>
                {next ? <><b>{next.label}</b> — {next.title}</> : s.analysis ? t('rec.allDone') : t('rec.noOutline')}
            </div>
            <textarea className="textarea" rows={2} placeholder={t('rec.guidePh')} dir="auto" value={hint} onChange={e => setHint(e.target.value)} style={{ maxWidth: 520, margin: '0 auto', display: 'block' }} />
            <button className="btn primary lg" style={{ marginTop: 12 }} disabled={disabled} title={`${t('rec.goesInto')} ${s.containers.find(c => c.id === s.cursor)?.label ?? s.cursor} — ${t('rec.changeWhere')}  (Alt N)`} onClick={() => { void act('recommend', { feedback: hint }); setHint(''); }}>
                <Sparkles size={16} />{s.triggerName ? t('rec.recommendNext') : t('rec.recommendTrigger')}
            </button>
            {!s.ai.ready && <div className="small" style={{ marginTop: 10 }}><button className="btn sm" style={{ color: 'var(--err)' }} onClick={() => openSettings('ai')}>{t('rec.notReady')} — {t('setup.openAi')}</button></div>}
        </div>
    );
}

function DoneCard({ s }: { s: SessionView }) {
    const t = useT();
    return (
        <div className="done-card">
            <div className="row"><PartyPopper size={20} style={{ color: 'var(--ok)' }} /><span className="strong" style={{ fontSize: '1.08em' }}>{t('done.title')}</span></div>
            {s.pending?.doneReason && <div style={{ margin: '8px 0' }} dir="auto">{s.pending.doneReason}</div>}
            <div className="row wrap" style={{ marginTop: 10 }}>
                <button className="btn success" disabled={!s.triggerName} onClick={() => void act('save')}><Check size={15} />{t('done.save')}</button>
                <button className="btn" onClick={() => void act('recommend', { feedback: 'Check once more for missing error handling, logging or LLD steps and recommend what is missing.' })}><Sparkles size={14} />{t('done.checkAgain')}</button>
                <button className="btn ghost" onClick={() => void act('dismiss')}>{t('common.close')}</button>
            </div>
        </div>
    );
}

/** No catalog building block fits the step: why, what it needs, and the ways on (skip, guide the AI, close). */
function GapCard({ s }: { s: SessionView }) {
    const t = useT();
    const gap = s.pending!.gap!;
    const [hint, setHint] = useState('');
    const stepLabel = gap.step === 'TRIGGER' ? t('outline.trigger') : gap.step ?? nextOutlineItem(s, t('outline.trigger'))?.label ?? '';
    return (
        <div className="rec">
            <div className="rec-body">
                <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                    <AlertTriangle size={19} style={{ color: 'var(--warn)', flex: 'none', marginTop: 2 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="rec-title" dir="auto">{t('gap.title', { step: stepLabel })}</div>
                        <div className="rec-why" dir="auto">{gap.reason}</div>
                        {gap.need && <div className="small" style={{ marginTop: 4 }} dir="auto" title={gap.questionId ? t('gap.question', { id: gap.questionId }) : undefined}>{t('gap.need', { need: gap.need })}</div>}
                    </div>
                </div>
                {s.pending!.notes && <div className="banner info small" style={{ marginTop: 10 }}><Lightbulb size={15} /><div dir="auto">{s.pending!.notes}</div></div>}
                <textarea className="textarea" rows={2} style={{ marginTop: 12 }} placeholder={t('gap.guidePh')} dir="auto" value={hint} onChange={e => setHint(e.target.value)} />
            </div>
            <div className="rec-actions">
                <button className="btn" onClick={() => void act('skip', { reason: gap.reason })}><SkipForward size={15} className="flip-rtl" />{t('gap.skip')}</button>
                <button className="btn primary" disabled={!hint.trim() || !s.ai.ready} onClick={() => { void act('recommend', { feedback: hint }); setHint(''); }}><Send size={14} />{t('gap.askAgain')}</button>
                <div className="spacer" />
                <button className="btn ghost" onClick={() => void act('dismiss')} title={t('rec.closeTitle')}><X size={15} /></button>
            </div>
        </div>
    );
}

function RecCard({ s, recs }: { s: SessionView; recs: Recommendation[] }) {
    const t = useT();
    const p = s.pending!;
    const engine = s.ai.providers.find(x => x.id === s.ai.provider)?.label ?? 'AI';
    const [idx, setIdx] = useState(0);
    const rec = recs[Math.min(idx, recs.length - 1)];
    const [editing, setEditing] = useState(false);
    const [jsonText, setJsonText] = useState(() => JSON.stringify(rec.definition, null, 2));
    const [name, setName] = useState(rec.name);
    const [container, setContainer] = useState(rec.container);
    const [more, setMore] = useState(false);
    const [refine, setRefine] = useState<'' | 'refine' | 'skip'>('');
    const [note, setNote] = useState('');
    const noteRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        setJsonText(JSON.stringify(rec.definition, null, 2));
        setName(rec.name);
        setContainer(rec.container);
        setEditing(false);
    }, [rec]);
    useEffect(() => { setIdx(0); setRefine(''); setNote(''); setMore(false); }, [p.requestId]);
    useEffect(() => { if (refine) { noteRef.current?.focus(); } }, [refine]);

    const accept = () => void act('accept', {
        index: recs.indexOf(rec),
        definitionText: editing ? jsonText : undefined,
        name: name !== rec.name ? name : undefined,
        container: container !== rec.container ? container : undefined,
    });

    // Keyboard: Alt+A accept, Alt+R refine, Alt+S skip, Esc closes the refine box.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && refine) { setRefine(''); return; }
            if (!e.altKey) { return; }
            const k = e.code;
            if (k === 'KeyA') { e.preventDefault(); accept(); }
            else if (k === 'KeyR') { e.preventDefault(); setRefine('refine'); }
            else if (k === 'KeyS') { e.preventDefault(); setRefine('skip'); }
            else if (/^Digit[1-3]$/.test(k)) { const n = Number(k.slice(5)) - 1; if (n < recs.length) { e.preventDefault(); setIdx(n); } }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const type = String(rec.definition.type ?? '');
    const stepNo = s.steps.length + 1;
    const actionContainers = s.containers;

    return (
        <div className="rec" key={p.requestId}>
            <div className="rec-top">
                {p.source === 'copilot-agent' ? <span className="pill accent"><Bot size={12} />{t('rec.agent')}</span> : <span className="pill accent"><Sparkles size={12} />{engine}</span>}
                <span className="small muted ellipsis">{t('rec.step', { n: stepNo })}{rec.stepRef ? ` · ${t('rec.outlineRef', { ref: rec.stepRef })}` : ''}</span>
                <div className="spacer" />
                {recs.length > 1 && (
                    <div className="alt-tabs" role="tablist">
                        <SlidePill />
                        {recs.map((r, i) => (
                            <button key={r.id} role="tab" aria-selected={i === idx} className={cx('alt-tab', i === idx && 'on')} onClick={() => setIdx(i)} title={`${r.title} (Alt ${i + 1})`}>
                                {i === 0 ? t('rec.recommended') : t('rec.alternative', { n: i })}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <div className="rec-body">
                <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
                    <div className="node-icon" style={{ width: 38, height: 38, borderRadius: 6, background: typeBrand(type, rec.definition) }}>{typeIcon(type, 19, rec.definition)}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="rec-title" dir="auto">{rec.title}</div>
                        <div className="row wrap" style={{ gap: 6 }}>
                            <span className={cx('pill', rec.kind === 'trigger' ? 'accent' : '')}>{rec.kind === 'trigger' ? t('rec.kindTrigger') : rec.mode === 'update' ? t('rec.kindUpdate') : t('rec.kindAction')}</span>
                            <span className="rec-name" dir="ltr">{rec.name}</span>
                            <span className="small muted">{type}{rec.definition.kind ? ` · ${String(rec.definition.kind)}` : ''}</span>
                        </div>
                    </div>
                    <ConfidenceMeter level={rec.confidence} />
                </div>

                <div className="row wrap" style={{ gap: 6, marginTop: 10 }}>
                    <TierPill tier={rec.tier} grounded={rec.grounded} catalogId={rec.catalogId} />
                    {rec.kind === 'action' && <span className="pill" dir="ltr" title={rec.runAfter && !rec.placement ? t('rec.after', { x: Object.keys(rec.runAfter).join(', ') }) : undefined}><CornerDownRight size={11} />{rec.containerLabel}</span>}
                    {rec.kind === 'action' && rec.placement && (
                        <span className="pill accent place-pill" dir="ltr" title={t('rec.placeTitle')}>
                            <Split size={11} />{t(rec.placement.mode === 'parallel' ? 'rec.placeParallel' : rec.placement.mode === 'join' ? 'rec.placeJoin' : rec.placement.mode === 'first' ? 'rec.placeFirst' : 'rec.placeAfter', { x: rec.placement.with.join(' + ') })}
                        </span>
                    )}
                    {rec.todos.length > 0 && <span className="pill warn" title={rec.todos.join('\n')}><ListTodo size={11} />{t('rec.todo', { n: rec.todos.length })}</span>}
                    {(p.fromCache || p.noAi) && <span className="pill" title={p.fromCache ? t('rec.fromCache') : t('rec.noAi')}>{p.fromCache ? <Recycle size={11} /> : <Check size={11} />}</span>}
                    {p.prepared && <span className="pill" title={t('rec.preparedTitle')}><Check size={11} />{p.prepared.left > 0 ? t('rec.preparedMore', { n: p.prepared.left }) : t('rec.prepared')}</span>}
                </div>

                {rec.rationale && <div className="rec-why clamp-3" dir="auto" title={rec.rationale}>{rec.rationale}</div>}

                {rec.warnings.length > 0 && (
                    <div className="banner warn small" style={{ marginBottom: 8 }}>
                        <AlertTriangle size={15} />
                        <div>{rec.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>
                    </div>
                )}

                <button type="button" className="more-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
                    {more ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}{t(more ? 'rec.lessDetails' : 'rec.moreDetails')}
                </button>

                {more && (
                    <div className="more-body">
                        <div className="row wrap" style={{ gap: 6 }}>
                            <BuiltByPill by={rec.builtBy} />
                            {rec.lldRef && <span className="pill"><FileText size={11} />{t('rec.lld', { ref: rec.lldRef })}</span>}
                            {rec.skillRules.slice(0, 6).map(r => <span key={r} className="pill mono" title={t('rec.ruleTitle')}><BookMarked size={10} />{r}</span>)}
                        </div>
                        <div className="grid-2" style={{ gap: 12, gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
                            {rec.todos.length > 0 && <Section label={t('rec.todo', { n: rec.todos.length })}><ul className="rec-list">{rec.todos.map(t => <li key={t}><ListTodo size={11} style={{ color: 'var(--warn)' }} /> <span className="mono small">{t}</span></li>)}</ul></Section>}
                            {rec.assumptions.length > 0 && <Section label={t('rec.assumed')}><ul className="rec-list">{rec.assumptions.map(t => <li key={t}>{t}</li>)}</ul></Section>}
                            {rec.appSettings.length > 0 && <Section label={t('rec.settings')}><div className="row wrap" style={{ gap: 4 }}>{rec.appSettings.map(t => <span key={t} className="pill mono"><Settings2 size={10} />{t}</span>)}</div></Section>}
                            {rec.connections.length > 0 && <Section label={t('rec.connections')}><div className="row wrap" style={{ gap: 4 }}>{rec.connections.map(t => <span key={t} className="pill mono"><Plug size={10} />{t}</span>)}</div></Section>}
                        </div>

                        <div className="rec-section">
                            <div className="row" style={{ marginBottom: 6 }}>
                                <span className="label" style={{ margin: 0 }}>workflow.json</span>
                                <div className="spacer" />
                                <button className={cx('btn sm', editing ? 'primary' : 'ghost')} onClick={() => setEditing(!editing)}><Pencil size={12} />{editing ? t('rec.editing') : t('rec.edit')}</button>
                            </div>
                            {editing ? (
                                <div className="stack">
                                    <div className="row" style={{ gap: 8 }}>
                                        <input className="input mono" value={name} onChange={e => setName(e.target.value)} aria-label={t('rec.name')} dir="ltr" />
                                        {rec.kind === 'action' && rec.mode === 'add' && (
                                            <select className="select" style={{ maxWidth: 260 }} value={container} onChange={e => setContainer(e.target.value)} aria-label={t('rec.container')}>
                                                {actionContainers.map(c => <option key={c.id} value={c.id}>{'· '.repeat(c.depth)}{c.label}</option>)}
                                            </select>
                                        )}
                                    </div>
                                    <textarea className="textarea code" value={jsonText} onChange={e => setJsonText(e.target.value)} spellCheck={false} dir="ltr" />
                                </div>
                            ) : <JsonBlock value={{ [rec.name]: rec.definition }} />}
                        </div>

                        {p.notes && <div className="banner info small"><Lightbulb size={15} /><div>{p.notes}</div></div>}
                    </div>
                )}
            </div>

            {refine ? (
                <div className="rec-actions" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div className="small strong">{refine === 'refine' ? t('rec.refineQ') : t('rec.skipQ')}</div>
                    <textarea ref={noteRef} className="textarea" rows={2} value={note} onChange={e => setNote(e.target.value)}
                        placeholder={refine === 'refine' ? t('rec.refinePh') : t('rec.skipPh')} dir="auto"
                        onKeyDown={e => {
                            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                                if (refine === 'refine' && note.trim()) { void act('recommend', { feedback: note }); }
                                if (refine === 'skip') { void act('skip', { reason: note }); }
                            }
                        }} />
                    <div className="row">
                        <div className="spacer" />
                        <button className="btn ghost" onClick={() => setRefine('')}>{t('common.back')}</button>
                        {refine === 'refine'
                            ? <button className="btn primary" disabled={!note.trim()} onClick={() => void act('recommend', { feedback: note })}><Send size={14} />{t('rec.askAgain')}</button>
                            : <button className="btn" onClick={() => void act('skip', { reason: note })}><SkipForward size={14} className="flip-rtl" />{t('rec.skipStep')}</button>}
                    </div>
                </div>
            ) : (
                <div className="rec-actions">
                    <button className="btn success lg" onClick={accept} title={`${t('rec.acceptTitle')}  (Alt A)`}><Check size={16} />{rec.kind === 'trigger' ? t('rec.useTrigger') : rec.mode === 'update' ? t('rec.applyUpdate') : t('rec.add')}</button>
                    <button className="btn" onClick={() => setRefine('refine')} title={`${t('rec.refineTitle')}  (Alt R)`}><MessageSquarePlus size={15} />{t('rec.refine')}</button>
                    <button className="btn" onClick={() => setRefine('skip')} title={`${t('rec.skipTitle')}  (Alt S)`}><SkipForward size={15} className="flip-rtl" />{t('rec.skip')}</button>
                    <div className="spacer" />
                    <button className="btn ghost" onClick={() => void act('dismiss')} title={t('rec.closeTitle')}><X size={15} /></button>
                </div>
            )}
        </div>
    );
}

export function RecommendationPanel({ s }: { s: SessionView }) {
    const t = useT();
    // Alt+N anywhere: ask for the next step when nothing is pending.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.altKey && e.code === 'KeyN' && !s.pending && !s.busy) { e.preventDefault(); void act('recommend'); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [s.pending, s.busy]);

    const cursorLabel = s.containers.find(c => c.id === s.cursor)?.label ?? s.cursor;
    return (
        <div className="stack" style={{ gap: 12 }}>
            {s.lastError && (
                <div className="banner err small">
                    <AlertTriangle size={15} />
                    <div style={{ flex: 1 }} dir="auto">{s.lastError}</div>
                    <button className="btn ghost sm" onClick={() => void act('clearError')}><X size={12} /></button>
                </div>
            )}
            {s.busy?.kind === 'recommend' ? <Thinking s={s} />
                : s.pending?.done ? <DoneCard s={s} />
                    : s.pending && s.pending.recommendations.length ? <RecCard s={s} recs={s.pending.recommendations} />
                        : s.pending?.gap ? <GapCard s={s} />
                            : <Idle s={s} />}
            {!s.pending && !s.busy && <div className="small muted row" style={{ justifyContent: 'center' }}><Layers size={12} /><span className="mono ellipsis" dir="ltr" title={`${t('rec.insertion')} ${cursorLabel}`}>{cursorLabel}</span></div>}
        </div>
    );
}
