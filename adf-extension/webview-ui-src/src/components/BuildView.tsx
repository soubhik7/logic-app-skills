/**
 * The Author page, laid out as in ADF Studio: the factory bar (validate all, save, discard) over Factory
 * Resources, the open pipelines as tabs, and under the tab the Activities pane, the toolbar, the canvas and
 * the configuration pane. The pane on the right is this builder's own: the recommendation, one step at a
 * time. Properties, the validation output, the trigger and the search open in its place.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Braces, CheckCheck, CheckCircle2, ChevronsRight, FilePlus2, FileText, FlaskConical, Info, Link2, ListChecks, Maximize2, Minimize2, MoreHorizontal, Play, Redo2, RefreshCw, RotateCcw, Save, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Undo2, Workflow as WfIcon, Wrench, X } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act, toast } from '../api';
import { ChromeIcon } from '../icons/adf';
import { ActivitiesPane } from './ActivitiesPane';
import { Blade } from './Blade';
import { CFG_HEIGHT, type PaneSize } from './ConfigFrame';
import { FactoryResources, cannotSwitch, pipelinesOf } from './FactoryResources';
import { StudioCanvas } from './StudioCanvas';
import { NodeSearchPanel } from './NodeSearch';
import { RecommendationPanel } from './RecommendationPanel';
import { SideTabs } from './SideTabs';
import { ActivityConfig, TriggerPane } from './NodePanel';
import { ExpressionBuilder } from './panel/builder';
import { CodeTab } from './panel/about';
import { isReadOnly } from './panel/context';
import { MenuButton } from './panel/fields';
import type { Obj } from './panel/model';
import { CodeView, PipelineConfig, PropertiesPane, ValidationPane, openItems, type CheckTab } from './WorkflowPanels';
import { useUi } from '../ui';
import { JudgesCard, LearnFromWorkflowCard } from './Learning';
import { AddJsonDialog, findNode } from './NodeEditor';
import { useT } from '../i18n';
import { AutoRunCard, LldChangeBanner, CatalogDriftBanner, SectionsToggle } from './common';
import { cx } from '../util';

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

/** What the right pane shows in place of the recommendation. */
type Side = 'props' | 'check' | 'search' | 'trigger';
const SIDE_WIDTH = 420;
const SIDE_MIN = 300;
/** The editor keeps at least this much beside the right pane. */
const EDITOR_MIN = 420;
/** The page as the user arranged it, kept while the webview lives. */
const view = {
    resources: window.innerWidth >= 1500, activities: window.innerWidth >= 980, ai: true, side: SIDE_WIDTH,
    cfgOpen: window.innerHeight >= 680, cfgHeight: CFG_HEIGHT, tabs: [] as string[],
};
/** One value of `view` that redraws. */
function useKept<K extends keyof typeof view>(key: K): [(typeof view)[K], (v: (typeof view)[K]) => void] {
    const [value, set] = useState(view[key]);
    return [value, useCallback((v: (typeof view)[K]) => { view[key] = v; set(v); }, [key])];
}

/** The open pipelines as tabs; the one on the canvas is always among them. */
function PipelineTabs({ s, onPipeline, full, onFull }: { s: SessionView; onPipeline: (name: string) => void; full: boolean; onFull: () => void }) {
    const t = useT();
    const all = pipelinesOf(s);
    const current = all.find(w => w.current)!.name;
    const [kept, setKept] = useKept('tabs');
    const tabs = [...kept.filter(n => all.some(w => w.name === n)), ...(kept.includes(current) ? [] : [current])];
    useEffect(() => { if (!kept.includes(current)) { setKept(tabs); } }, [current]); // eslint-disable-line react-hooks/exhaustive-deps
    const close = (n: string) => {
        const rest = tabs.filter(x => x !== n);
        setKept(rest);
        if (n === current && rest.length) { onPipeline(rest[Math.min(tabs.indexOf(n), rest.length - 1)]); }
    };
    const locked = cannotSwitch(s);
    return (
        <div className="pl-tabs">
            <div className="pl-tablist" role="group" aria-label={t('adf.openPipelines')}>
                {tabs.map(n => {
                    const w = all.find(x => x.name === n)!;
                    return (
                        <div key={n} className={cx('pl-tab', w.current && 'on')}>
                            <button type="button" className="pl-tab-name" aria-current={w.current || undefined} disabled={locked && !w.current} title={w.unsaved ? `${n} (${t('build.wfUnsaved')})` : n} onClick={() => { if (!w.current) { onPipeline(n); } }}>
                                <ChromeIcon id="pipeline" size={16} /><span dir="ltr">{n}</span>{w.unsaved && <span className="fr-dot" role="img" aria-label={t('build.wfUnsaved')} />}
                            </button>
                            {tabs.length > 1 && <button type="button" className="pl-tab-x" disabled={locked && w.current} title={t('adf.closeTab', { name: n })} aria-label={t('adf.closeTab', { name: n })} onClick={() => close(n)}><X size={12} /></button>}
                        </div>
                    );
                })}
            </div>
            <button type="button" className="adf-icon-btn" aria-pressed={full} onClick={onFull} title={t(full ? 'adf.shrink' : 'adf.enlarge')} aria-label={t(full ? 'adf.shrink' : 'adf.enlarge')}>{full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
        </div>
    );
}

export function BuildView({ s }: { s: SessionView }) {
    const t = useT();
    const ui = useUi();
    const [resources, setResources] = useKept('resources');
    const [activities, setActivities] = useKept('activities');
    const [aiOpen, setAiOpen] = useKept('ai');
    const [sideWidth, setSideWidth] = useKept('side');
    const [cfgOpen, setCfgOpen] = useKept('cfgOpen');
    const [cfgHeight, setCfgHeight] = useKept('cfgHeight');
    const size: PaneSize = { open: cfgOpen, setOpen: setCfgOpen, height: cfgHeight, setHeight: setCfgHeight };
    /** The enlarged editor: every pane around the canvas is put away. */
    const [full, setFull] = useState(false);
    const [side, setSide] = useState<Side>();
    const [checkTab, setCheckTab] = useState<CheckTab>('errors');
    const [selected, setSelected] = useState<string>();
    const [focus, setFocus] = useState<{ name: string; tick: number }>();
    const [scope, setScope] = useState<{ cid: string; tick: number }>();
    const [addJson, setAddJson] = useState<string>();
    /** The JSON blade: an activity's (its name) or the pipeline's (''). */
    const [code, setCode] = useState<string>();
    const readOnly = isReadOnly(s);
    const def = s.workflowJson.definition as Obj;

    /** A click on a card shows its configuration; a click on the background the pipeline's. */
    const select = useCallback((name?: string) => {
        setSelected(name);
        setSide(x => (x === 'trigger' ? undefined : x));
        if (name) { setCfgOpen(true); }
    }, [setCfgOpen]);
    const editTrigger = useCallback(() => { setSelected(undefined); setSide('trigger'); }, []);
    /** Selects an activity from a list (a finding, a search hit) and centres it; the trigger opens its pane. */
    const show = useCallback((name: string) => {
        if (name === s.triggerName) { editTrigger(); return; }
        select(name);
        setFocus(f => ({ name, tick: (f?.tick ?? 0) + 1 }));
    }, [s.triggerName, select, editTrigger]);
    const deselect = useCallback(() => setSelected(undefined), []);
    const openPipeline = useCallback((name: string) => { setSelected(undefined); setSide(x => (x === 'trigger' ? undefined : x)); void act('openWorkflow', { name }); }, []);
    // The AI pane shows what the "Edit" of the code view and "Paste corrected pipeline" ask for.
    useEffect(() => { if (ui.wfEditor) { setSide(undefined); setAiOpen(true); setFull(false); } }, [ui.wfEditor?.tick]); // eslint-disable-line react-hooks/exhaustive-deps
    const searched = useRef(ui.searchTick);
    useEffect(() => { if (ui.searchTick !== searched.current) { searched.current = ui.searchTick; setSide('search'); } }, [ui.searchTick]);

    // The width of the right pane (dragged on its edge, or with the arrow keys).
    const row = useRef<HTMLDivElement>(null);
    const clampSide = (px: number) => Math.round(Math.max(SIDE_MIN, Math.min(px, Math.max(SIDE_MIN, (row.current?.clientWidth ?? 1400) - EDITOR_MIN))));
    const startResize = (e: React.PointerEvent<HTMLElement>) => {
        const box = row.current!.getBoundingClientRect();
        const rtl = getComputedStyle(row.current!).direction === 'rtl';
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => setSideWidth(clampSide(rtl ? ev.clientX - box.left : box.right - ev.clientX));
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    };

    const errors = s.issues.filter(i => i.severity === 'error').length;
    const openCount = openItems(s).count;
    // Ctrl/⌘+Z undoes, Ctrl+Y or Ctrl/⌘+Shift+Z redoes — not while typing, and not under a dialog or drawer.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) { return; }
            const key = e.key.toLowerCase();
            const redo = key === 'y' || (key === 'z' && e.shiftKey);
            if (!redo && key !== 'z') { return; }
            const el = e.target as HTMLElement | null;
            if (el?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('.dialog, .drawer, .adf-blade')) { return; }
            if (readOnly || !(redo ? s.canRedo : s.canUndo)) { return; }
            e.preventDefault();
            void act(redo ? 'redo' : 'undo');
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [readOnly, s.canUndo, s.canRedo]);

    // A full auto build takes every step itself: nothing to decide here until it ends.
    const auto = !!s.autoRun?.running;
    // The full auto card already lists what it saved; a save made by hand gets its own banner.
    const savedByAuto = !!s.saved && !!s.autoRun?.results.some(r => r.saved && s.saved!.created.includes(r.saved));
    const check = (tab: CheckTab) => { setCheckTab(tab); setSide(side === 'check' && checkTab === tab ? undefined : 'check'); };
    const pane = full ? undefined : side ?? (aiOpen ? 'ai' : undefined);
    const closeSide = () => setSide(undefined);
    const saveTitle = s.saved ? t('build.savedTitle') : [t(s.saveAsNewVersion ? 'build.saveNewTitle' : 'build.saveTitle'), errors ? t('build.saveErrors', { n: errors }) : ''].filter(Boolean).join(' — ');
    const node = code ? findNode(def, code) : undefined;
    const showAi = () => { if (side || full) { setSide(undefined); setFull(false); setAiOpen(true); } else { setAiOpen(!aiOpen); } };
    return (
        <div className="build">
            <div className="fbar" role="toolbar" aria-label={t('adf.factoryBar')}>
                <span className="fbar-name" dir="ltr"><ChromeIcon id="factory" size={16} />{s.settings.projectName || 'Data Factory'}</span>
                <span className="adf-sep" />
                <button type="button" className="adf-btn" disabled={!s.saved || !!s.busy} onClick={() => void act('runSkillsValidator')} title={t(s.saved ? 'adf.validateAllTitle' : 'adf.validateAllLater')}><CheckCheck size={15} />{t('adf.validateAll')}</button>
                <button type="button" className={cx('fbar-save', !s.saved && 'on')} disabled={!!s.saved || !s.triggerName || readOnly} onClick={() => void act('save')} title={saveTitle}>
                    {s.saved ? <CheckCircle2 size={14} /> : <Save size={14} />}{t(s.saved ? 'build.saved' : s.saveAsNewVersion ? 'build.saveNew' : 'build.save')}
                    {!s.saved && <span className={cx('fbar-badge', errors > 0 && 'err')}>{errors || 1}</span>}
                </button>
                <span className="spacer" />
                <button type="button" className="adf-icon-btn" onClick={() => void act('init')} title={t('adf.refresh')} aria-label={t('adf.refresh')}><RefreshCw size={15} /></button>
                <button type="button" className="adf-icon-btn" disabled={!!s.saved || readOnly || !s.projectWorkflows.some(w => w.current && w.path)} onClick={() => void act('discard')} title={t('build.discardTitle')} aria-label={t('build.discard')}><RotateCcw size={15} /></button>
            </div>
            <div className={cx('adf-row', full && 'full')} ref={row}>
                {!full && (resources
                    ? <FactoryResources s={s} onHide={() => setResources(false)} onOpen={show} onPipeline={openPipeline} />
                    : <button type="button" className="adf-pane-open" onClick={() => setResources(true)} title={t('adf.res.show')} aria-label={t('adf.res.show')}><ChevronsRight size={14} className="flip-rtl" /><span>{t('adf.res.title')}</span></button>)}
                <div className="adf-editor">
                    <PipelineTabs s={s} onPipeline={openPipeline} full={full} onFull={() => setFull(!full)} />
                    <div className="adf-work">
                        {!full && (activities
                            ? <ActivitiesPane s={s} onHide={() => setActivities(false)} />
                            : <button type="button" className="adf-pane-open" onClick={() => setActivities(true)} title={t('adf.showPane')} aria-label={t('adf.showPane')}><ChevronsRight size={14} className="flip-rtl" /><span>{t('adf.activities')}</span></button>)}
                        <div className="adf-center">
                            <div className="adf-toolbar" role="toolbar" aria-label={t('adf.toolbar')}>
                                <button type="button" className={cx('adf-btn', side === 'check' && checkTab === 'errors' && 'on')} onClick={() => check('errors')} title={t('adf.validateTitle')}><ShieldCheck size={15} />{t('adf.validate')}{errors > 0 && <span className="count err">{errors}</span>}</button>
                                {/* Not "disabled": the press says why, and where a pipeline is debugged. */}
                                <button type="button" className="adf-btn dim" aria-disabled="true" onClick={() => toast(t('adf.debugInfo'))} title={t('adf.debugInfo')}><Play size={14} />{t('adf.debug')}</button>
                                {s.triggerName
                                    ? <MenuButton label={t('adf.trigger', { name: s.triggerName })} text={t('adf.triggerN', { n: 1 })} icon={<ChromeIcon id="trigger" size={15} />} className={cx('adf-btn', side === 'trigger' && 'on')} items={[
                                        { label: t('adf.newEdit'), onClick: editTrigger },
                                        { label: t('adf.openCode', { name: s.triggerName }), icon: <Braces size={14} />, onClick: () => setCode(s.triggerName) },
                                        { label: t('canvas.remove', { name: s.triggerName }), icon: <Trash2 size={14} />, danger: true, disabled: readOnly, onClick: () => { void act('removeStep', { name: s.triggerName }); } },
                                    ]} />
                                    : <button type="button" className="adf-btn" disabled={readOnly} onClick={() => setAddJson('$trigger')} title={t('canvas.addTriggerJson')}><ChromeIcon id="trigger" size={15} />{t('adf.addTrigger')}</button>}
                                <span className="spacer" />
                                {openCount > 0 && <button type="button" className={cx('adf-btn', side === 'check' && checkTab === 'fix' && 'on')} onClick={() => check('fix')} title={t('fix.title')} aria-label={t('fix.button')}><Wrench size={14} /><span className="adf-lbl">{t('fix.button')}</span><span className="count">{openCount}</span></button>}
                                <button type="button" className="adf-icon-btn" disabled={!s.canUndo || readOnly} onClick={() => void act('undo')} title={`${t('build.undoTitle')} (Ctrl+Z)`} aria-label={t('build.undo')}><Undo2 size={15} /></button>
                                <button type="button" className="adf-icon-btn" disabled={!s.canRedo || readOnly} onClick={() => void act('redo')} title={`${t('build.redoTitle')} (Ctrl+Y)`} aria-label={t('build.redo')}><Redo2 size={15} /></button>
                                <span className="adf-sep" />
                                <button type="button" className={cx('adf-btn', pane === 'ai' && 'on')} aria-pressed={pane === 'ai'} onClick={showAi} title={t('adf.aiPane')} aria-label={t('build.recommendation')}>{s.busy ? <span className="live-dot" /> : <Sparkles size={15} />}<span className="adf-lbl">{t('build.recommendation')}</span></button>
                                <button type="button" className="adf-icon-btn" onClick={() => setCode('')} title={t('build.openJson')} aria-label={t('build.openJson')}><Braces size={15} /></button>
                                <button type="button" className={cx('adf-icon-btn', side === 'props' && 'on')} aria-pressed={side === 'props'} onClick={() => { setFull(false); setSide(side === 'props' ? undefined : 'props'); }} title={t('adf.properties')} aria-label={t('adf.properties')}><SlidersHorizontal size={15} /></button>
                                <MenuButton label={t('build.more')} icon={<MoreHorizontal size={15} />} className="adf-icon-btn" items={[
                                    { label: t('fix.tab'), icon: <CheckCheck size={14} />, disabled: !openCount, onClick: () => { setCheckTab('fix'); setSide('check'); } },
                                    { label: t('wfp.errors'), icon: <AlertCircle size={14} />, disabled: !s.issues.length, onClick: () => { setCheckTab('errors'); setSide('check'); } },
                                    { label: t('wfp.connectionsTab'), icon: <Link2 size={14} />, onClick: () => setSide('props') },
                                    { label: t('build.unitTests'), icon: <FlaskConical size={14} />, disabled: !s.triggerName || readOnly, onClick: () => { void act('unitTestCases'); } },
                                ]} />
                            </div>
                            <div className="col-body canvas">
                                <StudioCanvas s={s} selected={selected} onSelect={select} onAddJson={setAddJson} onSearch={() => { setFull(false); setSide('search'); }} onCode={setCode} focus={focus} open={scope} />
                            </div>
                            {/* Not keyed by name: a rename keeps the pane (and its unsaved edits) in place. */}
                            {selected ? <ActivityConfig s={s} name={selected} size={size} onClose={deselect} onRenamed={setSelected} onOpenScope={cid => setScope(x => ({ cid, tick: (x?.tick ?? 0) + 1 }))} />
                                : <PipelineConfig s={s} size={size} readOnly={readOnly} onOpen={show} />}
                        </div>
                    </div>
                </div>
                {pane && (
                    <>
                        <div className="col-split" role="separator" aria-orientation="vertical" aria-label={t('build.resize')} title={t('build.resize')} tabIndex={0} aria-valuemin={SIDE_MIN} aria-valuemax={1200} aria-valuenow={sideWidth}
                            onPointerDown={startResize} onDoubleClick={() => setSideWidth(clampSide(SIDE_WIDTH))}
                            onKeyDown={e => { const d = (e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0) * (document.documentElement.dir === 'rtl' ? -1 : 1); if (d) { e.preventDefault(); setSideWidth(clampSide(sideWidth + d)); } }} />
                        <div className="col" style={{ width: sideWidth }}>
                            {pane === 'props' ? <PropertiesPane s={s} readOnly={readOnly} onClose={closeSide} onOpen={show} />
                                : pane === 'check' ? <ValidationPane s={s} tab={checkTab} onTab={setCheckTab} onClose={closeSide} onOpen={show} />
                                    : pane === 'search' ? <NodeSearchPanel s={s} onOpen={show} onClose={closeSide} />
                                        : pane === 'trigger' && s.triggerName ? <TriggerPane s={s} name={s.triggerName} onClose={closeSide} onRenamed={() => undefined} onCode={() => setCode(s.triggerName)} />
                                            : (
                                                <>
                                                    <div className="col-head">
                                                        <ListChecks size={16} style={{ color: 'var(--accent-text)' }} />
                                                        <span className="strong">{t('build.recommendation')}</span>
                                                        <span className="info-tip" tabIndex={0} role="img" aria-label={auto ? t('mode.autoDesc') : t('build.recommendationSub')} data-tip={auto ? t('mode.autoDesc') : t('build.recommendationSub')}><Info size={13} /></span>
                                                        <div className="spacer" />
                                                        <SectionsToggle />
                                                        <button type="button" className="adf-icon-btn" onClick={() => setAiOpen(false)} title={t('common.close')} aria-label={t('common.close')}><X size={15} /></button>
                                                    </div>
                                                    <div className="col-body">
                                                        <AutoRunCard s={s} />
                                                        {!auto && <LldChangeBanner s={s} compact />}
                                                        {!auto && <CatalogDriftBanner s={s} />}
                                                        {s.saved && !auto && !savedByAuto && <SavedBanner s={s} />}
                                                        <LearnFromWorkflowCard s={s} />
                                                        <JudgesCard s={s} onFocusNode={show} />
                                                        {!auto && <RecommendationPanel s={s} />}
                                                        <SideTabs s={s} onOpen={show} />
                                                    </div>
                                                </>
                                            )}
                        </div>
                    </>
                )}
            </div>
            {addJson && <AddJsonDialog s={s} container={addJson} onClose={() => setAddJson(undefined)} onAdded={show} />}
            {code !== undefined && (
                <Blade title={code || s.settings.workflowName || 'pipeline'} onClose={() => setCode(undefined)}>
                    {node ? <CodeTab s={s} name={code} json={node} readOnly={readOnly} onRenamed={n => { setCode(n); if (selected === code) { setSelected(n); } }} /> : <CodeView s={s} onEdit={() => setCode(undefined)} />}
                </Blade>
            )}
            <ExpressionBuilder />
        </div>
    );
}
