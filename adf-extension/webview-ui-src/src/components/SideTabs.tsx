import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, CircleSlash, AlertCircle, AlertTriangle, Info, BookOpen, Coins } from 'lucide-react';
import type { DecisionEntry, SessionView } from '@shared/types';
import { cx, timeAgo } from '../util';
import { useT, type Key } from '../i18n';
import { SkillsTracker } from './SkillsTracker';
import { TokenTracker } from './TokenTracker';
import { WorkflowJsonEditor } from './NodeEditor';
import { useUi } from '../ui';
import { Reveal, SlidePill } from './Motion';

// A step's details open in the node panel (NodePanel), which replaces this column, as in the designer.
type Tab = 'outline' | 'json' | 'checks' | 'log' | 'skills' | 'tokens';
let sideTab: Tab = 'outline';

function OutlineProgress({ s }: { s: SessionView }) {
    const t = useT();
    const wf = s.analysis && s.activeWorkflowIndex >= 0 ? s.analysis.workflows[s.activeWorkflowIndex] : undefined;
    if (!wf) { return <div className="muted small">{t('prog.noOutline')}</div>; }
    const items = [{ id: t('outline.trigger'), title: wf.trigger.title, status: wf.trigger.status, lldRef: wf.trigger.lldRef }, ...wf.steps];
    const nextId = items.find(x => x.status === 'pending')?.id;
    const done = items.filter(x => x.status !== 'pending').length;
    return (
        <div>
            <div className="row small muted" style={{ marginBottom: 8 }}>
                <span>{t('prog.decided', { done, total: items.length })}</span>
                <div className="spacer" />
                <div className="bar" style={{ width: 140 }}><i style={{ width: `${(done / items.length) * 100}%` }} /></div>
            </div>
            <div className="timeline">
                {items.map(it => (
                    <div key={it.id} className={cx('tl-item', it.status === 'done' && 'done', it.status === 'skipped' && 'skipped', it.id === nextId && 'next')}>
                        <div className="tl-head">
                            {it.status === 'done' ? <CheckCircle2 size={14} style={{ color: 'var(--ok)' }} /> : it.status === 'skipped' ? <CircleSlash size={14} className="muted" /> : <Circle size={14} className="muted" />}
                            <span className="tl-id">{it.id}</span>
                            <span style={{ flex: 1 }} dir="auto">{it.title}</span>
                            {it.id === nextId && <span className="pill accent">{t('prog.next')}</span>}
                            {it.lldRef && <span className="pill">{it.lldRef}</span>}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

function Checks({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    if (!s.issues.length) { return <div className="banner ok small"><CheckCircle2 size={15} />{t('checks.none')}</div>; }
    const order = { error: 0, warning: 1, info: 2 } as const;
    return (
        <div>
            <div className="small muted row" style={{ marginBottom: 8, gap: 5 }}>{t('tabs.checks')}<span className="info-tip" tabIndex={0} role="img" aria-label={t('checks.desc')} data-tip={t('checks.desc')}><Info size={12} /></span></div>
            {[...s.issues].sort((a, b) => order[a.severity] - order[b.severity]).map((i, k) => (
                <div key={k} className={cx('issue', i.target && 'clickable')} role={i.target ? 'button' : undefined} tabIndex={i.target ? 0 : undefined}
                    onClick={() => i.target && onOpen(i.target)}
                    onKeyDown={e => { if (i.target && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(i.target); } }}>
                    {i.severity === 'error' ? <AlertCircle size={15} style={{ color: 'var(--err)', flex: 'none' }} /> : i.severity === 'warning' ? <AlertTriangle size={15} style={{ color: 'var(--warn)', flex: 'none' }} /> : <Info size={15} style={{ color: 'var(--info)', flex: 'none' }} />}
                    <div style={{ flex: 1 }} dir="ltr">{i.message}{i.rule && <span className="muted small"> · {i.rule}</span>}</div>
                </div>
            ))}
        </div>
    );
}

/** The decision log, newest first (also used for an earlier session's decisions). */
/** at: how to show each entry's time; the live log says how long ago, a past session's log the clock time. */
export function DecisionLog({ decisions, at = timeAgo }: { decisions: DecisionEntry[]; at?: (ms: number) => string }) {
    const t = useT();
    if (!decisions.length) { return <div className="muted small">{t('log.none')}</div>; }
    return (
        <div className="log-list">
            {[...decisions].reverse().map((d, i) => (
                <div key={i} className="log">
                    <span className={cx('log-act', d.action)}>{t(`log.${d.action}` as Key)}</span>
                    <div>
                        <div dir="auto">{d.subject} <span className="muted tiny">· {at(d.at)}</span></div>
                        {d.detail && <div className="small muted" dir="auto">{d.detail}</div>}
                    </div>
                </div>
            ))}
        </div>
    );
}

/** The column's tabs; a check about a step opens that step's panel (onOpen). */
export function SideTabs({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    const [tab, setTab] = useState<Tab>(() => sideTab);
    const ui = useUi();
    const root = useRef<HTMLDivElement>(null);
    // Kept while a step's panel covers the column, so closing it comes back to the same tab.
    useEffect(() => { sideTab = tab; }, [tab]);
    useEffect(() => {
        if (!ui.wfEditor) { return; }
        setTab('json');
        // Glide to the editor once it is drawn; if the glide cannot run or is cut short, jump. Neither is
        // cancelled on cleanup: the editor consumes the request at once, which re-runs this effect.
        const go = (behavior: ScrollBehavior) => root.current?.scrollIntoView({ block: 'start', behavior });
        requestAnimationFrame(() => go('smooth'));
        setTimeout(() => {
            const top = root.current?.getBoundingClientRect().top;
            if (top !== undefined && (top < -1 || top > window.innerHeight - 160)) { go('auto'); }
        }, 700);
    }, [ui.wfEditor?.tick]);
    const errors = s.issues.filter(i => i.severity === 'error').length;
    const warnings = s.issues.filter(i => i.severity === 'warning').length;
    const live = !!s.skillUsage.runningId;
    const tabs: Array<{ id: Tab; label: string; count?: number; cls?: string; icon?: JSX.Element }> = [
        { id: 'outline', label: t('tabs.outline') },
        { id: 'json', label: t('tabs.json') },
        { id: 'checks', label: t('tabs.checks'), count: errors || warnings, cls: errors ? 'err' : warnings ? 'warn' : undefined },
        { id: 'log', label: t('tabs.decisions'), count: s.decisions.length },
        { id: 'skills', label: t('tabs.skills'), count: s.skillUsage.skills.length, icon: live ? <span className="live-dot" /> : <BookOpen size={12} /> },
        { id: 'tokens', label: t('tabs.tokens'), count: s.tokenUsage.calls.length, icon: s.tokenUsage.runningId ? <span className="live-dot" /> : <Coins size={12} /> },
    ];
    return (
        <div style={{ marginTop: 16 }} ref={root}>
            <div className="tabs" role="tablist">
                <SlidePill line radius={2} />
                {tabs.map(tb => (
                    <button key={tb.id} role="tab" aria-selected={tab === tb.id} className={cx('tab', tab === tb.id && 'on')} onClick={() => setTab(tb.id)}>
                        {tb.icon}{tb.label}{tb.count ? <span className={cx('count', tb.cls)}>{tb.count}</span> : null}
                    </button>
                ))}
            </div>
            <Reveal k={tab} style={{ paddingTop: 12 }}>
                {tab === 'outline' && <OutlineProgress s={s} />}
                {/* Stays mounted so a half-edited or pasted workflow survives switching tabs. */}
                <div hidden={tab !== 'json'}><WorkflowJsonEditor s={s} /></div>
                {tab === 'checks' && <Checks s={s} onOpen={onOpen} />}
                {tab === 'log' && <DecisionLog decisions={s.decisions} />}
                {tab === 'skills' && <SkillsTracker s={s} embedded />}
                {tab === 'tokens' && <TokenTracker s={s} embedded />}
            </Reveal>
        </div>
    );
}
