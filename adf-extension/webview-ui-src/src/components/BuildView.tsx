import { useCallback, useEffect, useRef, useState } from 'react';
import { Undo2, Redo2, RotateCcw, Save, CheckCircle2, FileText, ShieldCheck, Workflow as WfIcon, ListChecks, X, FilePlus2, Info, MoreHorizontal, SlidersHorizontal, Link2, AlertCircle, FlaskConical, Braces, CheckCheck, Zap, ChevronsRight } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { Canvas } from './Canvas';
import { ActivitiesPane } from './ActivitiesPane';
import { StudioCanvas } from './StudioCanvas';
import { SlidePill } from './Motion';
import { NodeSearchPanel } from './NodeSearch';
import { RecommendationPanel } from './RecommendationPanel';
import { SideTabs } from './SideTabs';
import { NodePanel } from './NodePanel';
import { MenuButton } from './panel/fields';
import { CodeView, WorkflowPanel, openItems, type WfPanel } from './WorkflowPanels';
import { useUi } from '../ui';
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
            onChange={e => void act('openWorkflow', { name: e.target.value })} aria-label={t('build.switch')} title={t(s.busy?.kind === 'recommend' || s.autoRun?.running ? 'build.switchStops' : 'build.switchTitle')}>
            {list.map(w => <option key={w.name} value={w.name}>{label(w)}</option>)}
        </select>
    );
}

/**
 * What the canvas column shows: the designer (the same as the Logic App Builder's), the left-to-right canvas
 * of ADF Studio, or the pipeline's code; kept while the webview lives.
 */
type CanvasView = 'designer' | 'studio' | 'code';
let canvasView: CanvasView = 'designer';
/** The Activities pane is open, kept while the webview lives. */
let paneOpen = true;

export function BuildView({ s }: { s: SessionView }) {
    const t = useT();
    const ui = useUi();
    const [view, setViewState] = useState(canvasView);
    const setView = (v: CanvasView) => { canvasView = v; setViewState(v); };
    const [pane, setPaneState] = useState(paneOpen);
    const setPane = (v: boolean) => { paneOpen = v; setPaneState(v); };
    /** Parameters / Connections / Errors of the whole workflow, in the right column (like a step's panel). */
    const [wfPanel, setWfPanel] = useState<WfPanel>();
    const [selected, setSelected] = useState<string | undefined>();
    const [focus, setFocus] = useState<{ name: string; tick: number }>();
    const [addJson, setAddJson] = useState<string>();
    /** The step (or "Switch#case:Key") whose details panel replaces the right column, as in the designer. */
    const [panel, setPanel] = useState<string>();
    /** "Go to operation": the canvas's search control replaces the right column until a step or another panel is opened. */
    const [searching, setSearching] = useState(false);
    useEffect(() => { if (panel || wfPanel) { setSearching(false); } }, [panel, wfPanel]);
    const openSearch = useCallback(() => { setPanel(undefined); setSelected(undefined); setWfPanel(undefined); setSearching(true); }, []);
    /** Selects a node; the canvas centres it and flashes it (judge findings, added nodes). An open panel follows it. */
    const focusNode = useCallback((name: string) => {
        setSelected(name);
        setPanel(p => (p ? name : p));
        setFocus(f => ({ name, tick: (f?.tick ?? 0) + 1 }));
    }, []);
    /** A click on the canvas (or a check) opens the step's panel; a click on the background closes it. */
    const select = useCallback((name?: string) => { setSelected(name); setPanel(name); if (name) { setWfPanel(undefined); } }, []);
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
    const openCount = openItems(s).count;
    const busy = !!s.busy || !!s.autoRun?.running;
    // "Edit" in the Code view (or "Paste corrected workflow") asks for the editor, which lives in the right column's tabs.
    useEffect(() => { if (ui.wfEditor) { setPanel(undefined); setSelected(undefined); setWfPanel(undefined); } }, [ui.wfEditor?.tick]); // eslint-disable-line react-hooks/exhaustive-deps
    // Ctrl/⌘+Z undoes, Ctrl+Y or Ctrl/⌘+Shift+Z redoes — not while typing, and not under a dialog or drawer.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) { return; }
            const key = e.key.toLowerCase();
            const redo = key === 'y' || (key === 'z' && e.shiftKey);
            if (!redo && key !== 'z') { return; }
            const el = e.target as HTMLElement | null;
            if (el?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('.dialog, .drawer')) { return; }
            if (busy || !(redo ? s.canRedo : s.canUndo)) { return; }
            e.preventDefault();
            void act(redo ? 'redo' : 'undo');
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [busy, s.canUndo, s.canRedo]);
    const actionCount = s.containers.reduce((n, c) => n + c.actions.length, 0);
    // A full auto build takes every step itself: nothing to decide here until it ends.
    const auto = !!s.autoRun?.running;
    // The full auto card already lists what it saved; a save made by hand gets its own banner.
    const savedByAuto = !!s.saved && !!s.autoRun?.results.some(r => r.saved && s.saved!.created.includes(r.saved));
    return (
        <div className="build" ref={grid} style={{ gridTemplateColumns: `minmax(0, ${split}fr) 1px minmax(0, ${1 - split}fr)` }}>
            <div className="col">
                <div className="col-head">
                    {/* Icon and name stay together and give way first; the tools wrap below them when both do not fit. */}
                    <div className="col-title">
                        <WfIcon size={16} style={{ color: 'var(--accent-text)', flex: 'none' }} />
                        <div style={{ minWidth: 0, flex: 1 }} title={t('build.meta', { project: s.settings.projectName, trigger: s.triggerName ? t('build.oneTrigger') : t('build.noTrigger'), actions: actionCount, accepted: s.steps.length })}>
                            <WorkflowSwitcher s={s} disabled={(!!s.busy && s.busy.kind !== 'recommend') || s.learning.judging} />
                        </div>
                    </div>
                    <div className="view-switch" role="group" aria-label={t('view.label')}>
                        <SlidePill />
                        <button type="button" className={cx('view-btn', view === 'designer' && 'on')} aria-pressed={view === 'designer'} onClick={() => setView('designer')}>{t('view.workflow')}</button>
                        <button type="button" className={cx('view-btn', view === 'studio' && 'on')} aria-pressed={view === 'studio'} onClick={() => setView('studio')} title={t('view.studioTitle')}>{t('view.studio')}</button>
                        <button type="button" className={cx('view-btn', view === 'code' && 'on')} aria-pressed={view === 'code'} onClick={() => setView('code')}>{t('view.code')}</button>
                    </div>
                    <button className="btn sm ghost" disabled={!s.canUndo || busy} onClick={() => void act('undo')} title={`${t('build.undoTitle')} (Ctrl+Z)`}><Undo2 size={14} />{t('build.undo')}</button>
                    <button className="btn sm ghost icon" disabled={!s.canRedo || busy} onClick={() => void act('redo')} title={`${t('build.redoTitle')} (Ctrl+Y)`} aria-label={t('build.redo')}><Redo2 size={14} /></button>
                    <button className="btn sm ghost icon" disabled={!!s.saved || busy || !s.projectWorkflows.some(w => w.current && w.path)} onClick={() => void act('discard')} title={t('build.discardTitle')} aria-label={t('build.discard')}><RotateCcw size={14} /></button>
                    {openCount > 0 && <button className="btn sm" onClick={() => { setPanel(undefined); setSelected(undefined); setWfPanel('fix'); }} title={t('fix.title')}><CheckCheck size={14} />{t('fix.button')}<span className="count">{openCount}</span></button>}
                    {s.saved
                        // Every change clears `saved`: until then there is nothing new to write (saved pipelines are never overwritten).
                        ? <button className="btn sm" disabled title={t('build.savedTitle')}><CheckCircle2 size={14} />{t('build.saved')}</button>
                        : <button className="btn sm primary" disabled={!s.triggerName || !!s.busy || auto} onClick={() => void act('save')}
                            title={[t(s.saveAsNewVersion ? 'build.saveNewTitle' : 'build.saveTitle'), errors ? t('build.saveErrors', { n: errors }) : ''].filter(Boolean).join(' — ')}>
                            <Save size={14} />{t(s.saveAsNewVersion ? 'build.saveNew' : 'build.save')}{errors ? <span className="count err">{errors}</span> : null}
                        </button>}
                    <MenuButton label={t('build.more')} icon={<MoreHorizontal size={15} />} items={[
                        { label: t('fix.tab'), icon: <CheckCheck size={14} />, disabled: !openCount, onClick: () => { setPanel(undefined); setSelected(undefined); setWfPanel('fix'); } },
                        { label: t('wfp.parameters'), icon: <SlidersHorizontal size={14} />, onClick: () => { setPanel(undefined); setSelected(undefined); setWfPanel('parameters'); } },
                        { label: t('wfp.connectionsTab'), icon: <Link2 size={14} />, onClick: () => { setPanel(undefined); setSelected(undefined); setWfPanel('connections'); } },
                        { label: t('wfp.errors'), icon: <AlertCircle size={14} />, disabled: !s.issues.length, onClick: () => { setPanel(undefined); setSelected(undefined); setWfPanel('errors'); } },
                        { label: t('build.unitTests'), icon: <FlaskConical size={14} />, disabled: !s.triggerName || busy, onClick: () => { void act('unitTestCases'); } },
                        { label: t('build.openJson'), icon: <Braces size={14} />, onClick: () => setView('code') },
                    ]} />
                </div>
                {view === 'studio' ? (
                    <>
                        {/* The trigger is not an activity: ADF Studio shows it in the toolbar, not on the canvas. */}
                        <div className="adf-toolbar" role="toolbar" aria-label={t('view.studio')}>
                            {s.triggerName
                                ? <button className={cx('adf-btn', selected === s.triggerName && 'on')} onClick={() => select(s.triggerName)} title={t('adf.trigger', { name: s.triggerName })}><Zap size={15} /><span className="adf-btn-text" dir="ltr">{s.triggerName}</span></button>
                                : <button className="adf-btn" onClick={() => setAddJson('$trigger')} title={t('canvas.addTriggerJson')}><Zap size={15} />{t('adf.addTrigger')}</button>}
                            <button className="adf-btn" disabled={!s.saved || !!s.busy} onClick={() => void act('runSkillsValidator')} title={t('adf.validateTitle')}><ShieldCheck size={15} />{t('adf.validate')}</button>
                        </div>
                        <div className="adf-work">
                            {pane
                                ? <ActivitiesPane s={s} onHide={() => setPane(false)} />
                                : <button className="adf-pane-open" onClick={() => setPane(true)} title={t('adf.showPane')} aria-label={t('adf.showPane')}><ChevronsRight size={14} /></button>}
                            <div className="col-body canvas">
                                <StudioCanvas s={s} selected={selected} onSelect={select} onAddJson={setAddJson} onSearch={openSearch} focus={focus} />
                            </div>
                        </div>
                    </>
                ) : (
                    <div className={cx('col-body', view === 'designer' && 'canvas')}>
                        {view === 'designer'
                            ? <Canvas s={s} selected={selected} onSelect={select} onAddJson={setAddJson} onSearch={openSearch} focus={focus} />
                            : <CodeView s={s} />}
                    </div>
                )}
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
                {panel ? <NodePanel s={s} target={panel} onClose={closePanel} onRenamed={renamed} /> : wfPanel ? (
                    <WorkflowPanel s={s} panel={wfPanel} onPanel={setWfPanel} onClose={() => setWfPanel(undefined)} onOpen={openFromList} />
                ) : searching ? (
                    <NodeSearchPanel s={s} onOpen={openFromList} onClose={() => setSearching(false)} />
                ) : (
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
