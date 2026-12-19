import { useCallback, useRef, useState } from 'react';
import { Undo2, Save, CheckCircle2, FileText, ShieldCheck, Workflow as WfIcon, ListChecks, X, FilePlus2, Info } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { Canvas } from './Canvas';
import { RecommendationPanel } from './RecommendationPanel';
import { SideTabs } from './SideTabs';
import { NodePanel } from './NodePanel';
import { JudgesCard, LearnFromWorkflowCard } from './Learning';
import { AddJsonDialog } from './NodeEditor';
import { useT, type Key } from '../i18n';
import { AutoRunCard, LldChangeBanner, CatalogDriftBanner, SectionsToggle } from './common';
import { cx } from '../util';

/** Left column's share of the width; module-level so it survives switching views. */
let leftShare = 0.48;

function SavedBanner({ s }: { s: SessionView }) {
    const t = useT();
    const sv = s.saved!;
    const [hidden, setHidden] = useState<string>();
    // Hidden for this workflow only: another one opened on the canvas shows its own.
    if (hidden === `${s.settings.workflowName}|${sv.at}`) { return null; }
    const here = s.projectWorkflows.find(w => w.current)?.path ?? s.settings.workflowName;
    return (
        <div className={cx('banner', sv.opened ? 'info' : 'ok')} style={{ marginBottom: 12, animation: 'rec-in .35s var(--ease)' }}>
            {sv.opened ? <WfIcon size={17} style={{ color: 'var(--accent-text)' }} /> : <CheckCircle2 size={17} style={{ color: 'var(--ok)' }} />}
            <div style={{ flex: 1, minWidth: 0 }}>
                {sv.opened ? (
                    <>
                        <div className="strong" style={{ wordBreak: 'break-word' }}>{t('saved.openedTitle', { path: here })}</div>
                        <div className="small" style={{ marginTop: 2 }} dir="auto">{t('saved.opened', { n: sv.version ?? 1 })}</div>
                    </>
                ) : (
                    <>
                        <div className="strong">{t('saved.title', { n: sv.created.length })}</div>
                        <div className="small" style={{ marginTop: 2 }} dir="ltr">{sv.created.map(f => <div key={f} className="mono">+ {f}</div>)}{sv.skipped.map(f => <div key={f} className="mono muted">= {f} ({t('saved.exists')})</div>)}</div>
                    </>
                )}
                {sv.archived && <div className="small" style={{ marginTop: 4 }} dir="auto">{t('saved.versionKept', { n: sv.version ?? 2, path: sv.archived })}</div>}
                <div className="row wrap" style={{ marginTop: 8 }}>
                    <button className="btn sm" onClick={() => void act('openFile', { path: sv.workflowPath })}><WfIcon size={13} />{t('saved.openWf')}</button>
                    <button className="btn sm" onClick={() => void act('openFile', { path: sv.reportPath })}><FileText size={13} />{t('saved.openReport')}</button>
                    <button className="btn sm" disabled={!!s.busy} onClick={() => void act('runSkillsValidator')}><ShieldCheck size={13} />{t('saved.validate')}</button>
                    {!sv.opened && <button className="btn sm" disabled={!!s.busy} title={t('saved.mergeConfigTitle')} onClick={() => void act('mergeConfig')}><FilePlus2 size={13} />{t('saved.mergeConfig')}</button>}
                </div>
            </div>
            <button className="btn ghost icon" onClick={() => setHidden(`${s.settings.workflowName}|${sv.at}`)} title={t('common.close')} aria-label={t('common.close')}><X size={13} /></button>
        </div>
    );
}

/**
 * The workflow on the canvas — and, when the project or this session has others, a switcher to open
 * one of them (to judge it, correct it or save a new version). The one on the canvas is kept.
 */
function WorkflowSwitcher({ s, disabled }: { s: SessionView; disabled: boolean }) {
    const t = useT();
    const current = s.settings.workflowName || 'workflow';
    const list = s.projectWorkflows;
    if (list.length < 2 || !list.some(w => w.name === current)) { return <div className="strong mono ellipsis" dir="ltr">{current}</div>; }
    const label = (w: SessionView['projectWorkflows'][number]) => [
        w.name,
        w.version ? t('build.wfVersion', { n: w.version }) : '',
        w.unsaved ? t('build.wfUnsaved') : '',
        w.verdict ? t('build.wfJudged', { v: t(`judge.verdict.${w.verdict}` as Key) }) : '',
    ].filter(Boolean).join(' · ');
    return (
        <select className="select mono wf-switch" value={current} disabled={disabled} dir="ltr"
            onChange={e => void act('openWorkflow', { name: e.target.value })} aria-label={t('build.switch')} title={t('build.switchTitle')}>
            {list.map(w => <option key={w.name} value={w.name}>{label(w)}</option>)}
        </select>
    );
}

export function BuildView({ s }: { s: SessionView }) {
    const t = useT();
    const [selected, setSelected] = useState<string | undefined>();
    const [focus, setFocus] = useState<{ name: string; tick: number }>();
    const [addJson, setAddJson] = useState<string>();
    /** The step (or "Switch#case:Key") whose details panel replaces the right column, as in the designer. */
    const [panel, setPanel] = useState<string>();
    /** Selects a node; the canvas centres it and flashes it (judge findings, added nodes). An open panel follows it. */
    const focusNode = useCallback((name: string) => {
        setSelected(name);
        setPanel(p => (p ? name : p));
        setFocus(f => ({ name, tick: (f?.tick ?? 0) + 1 }));
    }, []);
    /** A click on the canvas (or a check) opens the step's panel; a click on the background closes it. */
    const select = useCallback((name?: string) => { setSelected(name); setPanel(name); }, []);
    const openFromList = useCallback((name: string) => { select(name); setFocus(f => ({ name, tick: (f?.tick ?? 0) + 1 })); }, [select]);
    const closePanel = useCallback(() => { setPanel(undefined); setSelected(undefined); }, []);
    const renamed = useCallback((target: string) => { setSelected(target); setPanel(target); }, []);
    // The left column's share of the width (stretched with the divider; kept while the view is open).
    const [split, setSplit] = useState(() => leftShare);
    const grid = useRef<HTMLDivElement>(null);
    const startResize = (e: React.PointerEvent) => {
        const box = grid.current?.getBoundingClientRect();
        if (!box) { return; }
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
            const rtl = getComputedStyle(grid.current!).direction === 'rtl';
            const x = rtl ? box.right - ev.clientX : ev.clientX - box.left;
            setSplit(leftShare = Math.min(0.75, Math.max(0.25, x / box.width)));
        };
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    const errors = s.issues.filter(i => i.severity === 'error').length;
    const actionCount = s.containers.reduce((n, c) => n + c.actions.length, 0);
    // A full auto build takes every step itself: nothing to decide here until it ends.
    const auto = !!s.autoRun?.running;
    // The full auto card already lists what it saved; a save made by hand gets its own banner.
    const savedByAuto = !!s.saved && !!s.autoRun?.results.some(r => r.saved && s.saved!.created.includes(r.saved));
    return (
        <div className="build" ref={grid} style={{ gridTemplateColumns: `minmax(0, ${split}fr) 1px minmax(0, ${1 - split}fr)` }}>
            <div className="col">
                <div className="col-head">
                    <WfIcon size={16} style={{ color: 'var(--accent-text)' }} />
                    <div style={{ minWidth: 0 }} title={t('build.meta', { project: s.settings.projectName, trigger: s.triggerName ? t('build.oneTrigger') : t('build.noTrigger'), actions: actionCount, accepted: s.steps.length })}>
                        <WorkflowSwitcher s={s} disabled={!!s.busy || auto || s.learning.judging} />
                    </div>
                    <div className="spacer" />
                    <button className="btn sm ghost" disabled={!s.canUndo || !!s.busy || auto} onClick={() => void act('undo')} title={t('build.undoTitle')}><Undo2 size={14} />{t('build.undo')}</button>
                    {s.saved
                        // Every change clears `saved`: until then there is nothing new to write (saved workflows are never overwritten).
                        ? <button className="btn sm" disabled title={t('build.savedTitle')}><CheckCircle2 size={14} />{t('build.saved')}</button>
                        : <button className="btn sm primary" disabled={!s.triggerName || !!s.busy || auto} onClick={() => void act('save')}
                            title={[t(s.saveAsNewVersion ? 'build.saveNewTitle' : 'build.saveTitle'), errors ? t('build.saveErrors', { n: errors }) : ''].filter(Boolean).join(' — ')}>
                            <Save size={14} />{t(s.saveAsNewVersion ? 'build.saveNew' : 'build.save')}{errors ? <span className="count err">{errors}</span> : null}
                        </button>}
                </div>
                <div className="col-body canvas"><Canvas s={s} selected={selected} onSelect={select} onAddJson={setAddJson} focus={focus} /></div>
            </div>
            <div className="col-split" role="separator" aria-orientation="vertical" aria-label={t('build.resize')} tabIndex={0}
                aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split * 100)}
                onPointerDown={startResize} onDoubleClick={() => setSplit(leftShare = 0.48)}
                onKeyDown={e => {
                    const d = e.key === 'ArrowLeft' ? -0.03 : e.key === 'ArrowRight' ? 0.03 : 0;
                    if (d) { e.preventDefault(); setSplit(leftShare = Math.min(0.75, Math.max(0.25, split + d))); }
                }} />
            <div className="col">
                {/* Not keyed by name: a rename keeps the panel (and its unsaved edits) in place. */}
                {panel ? <NodePanel s={s} target={panel} onClose={closePanel} onRenamed={renamed} /> : (
                    <>
                        <div className="col-head">
                            <ListChecks size={16} style={{ color: 'var(--accent-text)' }} />
                            <span className="strong">{t('build.recommendation')}</span>
                            <span className="info-tip" tabIndex={0} role="img" aria-label={auto ? t('mode.autoDesc') : t('build.recommendationSub')} data-tip={auto ? t('mode.autoDesc') : t('build.recommendationSub')}><Info size={13} /></span>
                            <div className="spacer" />
                            <SectionsToggle />
                        </div>
                        <div className="col-body">
                            <AutoRunCard s={s} />
                            {!auto && <LldChangeBanner s={s} compact />}
                            {!auto && <CatalogDriftBanner s={s} />}
                            {s.saved && !auto && !savedByAuto && <SavedBanner s={s} />}
                            <LearnFromWorkflowCard s={s} />
                            <JudgesCard s={s} onFocusNode={focusNode} />
                            {!auto && <RecommendationPanel s={s} />}
                            <SideTabs s={s} onOpen={openFromList} />
                        </div>
                    </>
                )}
            </div>
            {addJson && <AddJsonDialog s={s} container={addJson} onClose={() => setAddJson(undefined)} onAdded={focusNode} />}
        </div>
    );
}
