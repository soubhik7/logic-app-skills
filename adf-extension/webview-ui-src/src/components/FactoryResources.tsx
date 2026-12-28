/**
 * "Factory Resources" of ADF Studio: the pipelines of the project (and of this session), and the datasets
 * and data flows the pipeline on the canvas uses, in groups that open and close, with a filter. A pipeline
 * opens in its tab; a dataset or data flow selects the first activity that uses it.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsLeft, Plus, Scale } from 'lucide-react';
import type { ProjectWorkflowView, SessionView } from '@shared/types';
import { act } from '../api';
import { ChromeIcon } from '../icons/adf';
import { useT, type Key } from '../i18n';
import { resourcesOf } from '../resources';
import { cx } from '../util';
import { SearchBox } from './ActivitiesPane';
import { MenuButton } from './panel/fields';
import type { Obj } from './panel/model';

/** Every pipeline that can be opened; the one on the canvas is always among them. */
export function pipelinesOf(s: SessionView): ProjectWorkflowView[] {
    const name = s.settings.workflowName || 'pipeline';
    const list = s.projectWorkflows.map(w => (w.name === name ? { ...w, current: true, unsaved: !s.saved } : { ...w, current: false }));
    return list.some(w => w.current) ? list : [{ name, current: true, unsaved: !s.saved }, ...list];
}
/** Another pipeline cannot be opened while this one is being saved, analysed or judged. */
export const cannotSwitch = (s: SessionView): boolean => (!!s.busy && s.busy.kind !== 'recommend') || s.learning.judging;

const closed = new Set<string>(['dataflows']);

export function FactoryResources({ s, onHide, onOpen, onPipeline }: { s: SessionView; onHide: () => void; onOpen: (activity: string) => void; onPipeline: (name: string) => void }) {
    const t = useT();
    const [query, setQuery] = useState('');
    const [, redraw] = useState(0);
    const uses = useMemo(() => resourcesOf(s.workflowJson.definition as Obj), [s.workflowJson]);
    const q = query.trim().toLowerCase();
    const has = (n: string) => !q || n.toLowerCase().includes(q);
    const locked = cannotSwitch(s);
    const stops = s.busy?.kind === 'recommend' || !!s.autoRun?.running;
    const groups: Array<{ id: 'pipelines' | 'datasets' | 'dataflows'; items: Array<{ name: string; node: ReactNode }> }> = [
        {
            id: 'pipelines', items: pipelinesOf(s).filter(w => has(w.name)).map(w => ({
                name: w.name, node: (
                    <button key={w.name} type="button" className={cx('fr-item', w.current && 'on')} disabled={locked && !w.current} aria-current={w.current || undefined} title={w.current ? w.name : `${w.name}\n${t(stops ? 'build.switchStops' : 'build.switchTitle')}`}
                        onClick={() => { if (!w.current) { onPipeline(w.name); } }}>
                        <ChromeIcon id="pipeline" size={16} /><span className="fr-name" dir="ltr">{w.name}</span>
                        {w.verdict && <span className={cx('fr-verdict', w.verdict)} role="img" aria-label={t('build.wfJudged', { v: t(`judge.verdict.${w.verdict}` as Key) })} title={t('build.wfJudged', { v: t(`judge.verdict.${w.verdict}` as Key) })}><Scale size={12} /></span>}
                        {!!w.version && <span className="fr-version">{t('build.wfVersion', { n: w.version })}</span>}
                        {w.unsaved && <span className="fr-dot" role="img" aria-label={t('build.wfUnsaved')} title={t('build.wfUnsaved')} />}
                    </button>
                ),
            })),
        },
        ...(['datasets', 'dataflows'] as const).map(id => ({
            id, items: uses[id].filter(u => has(u.name)).map(u => ({
                name: u.name, node: (
                    <button key={u.name} type="button" className="fr-item" title={`${u.name}\n${t('adf.usedBy', { names: u.steps.join(', ') })}`} onClick={() => onOpen(u.steps[0])}>
                        <ChromeIcon id={id === 'datasets' ? 'dataset' : 'dataflow'} size={16} /><span className="fr-name" dir="ltr">{u.name}</span>
                    </button>
                ),
            })),
        })),
    ];
    const ids = groups.map(g => g.id);
    return (
        <aside className="adf-pane fr" aria-label={t('adf.res.title')}>
            <div className="adf-pane-head">
                <span className="adf-pane-title">{t('adf.res.title')}</span>
                <button type="button" className="adf-icon-btn" onClick={() => { ids.forEach(i => closed.add(i)); redraw(n => n + 1); }} title={t('adf.collapseGroups')} aria-label={t('adf.collapseGroups')}><ChevronsDownUp size={14} /></button>
                <button type="button" className="adf-icon-btn" onClick={onHide} title={t('adf.res.hide')} aria-label={t('adf.res.hide')}><ChevronsLeft size={14} className="flip-rtl" /></button>
            </div>
            <div className="fr-find">
                <SearchBox value={query} onChange={setQuery} label={t('adf.res.filter')} />
                <MenuButton label={t('adf.res.add')} icon={<Plus size={16} />} className="adf-icon-btn" items={[
                    { label: t('adf.res.fromOutline'), disabled: !s.analysis || locked, onClick: () => void act('backToOutline') },
                    { label: t('adf.res.fromDocument'), onClick: () => void act('newSession') },
                ]} />
            </div>
            <div className="adf-groups">
                {groups.map(g => {
                    const open = q ? g.items.length > 0 : !closed.has(g.id);
                    return (
                        <div key={g.id} className="fr-group">
                            <button type="button" className="fr-head" aria-expanded={open} title={g.id === 'pipelines' ? undefined : t('adf.res.inThis')} onClick={() => { if (!closed.delete(g.id)) { closed.add(g.id); } redraw(n => n + 1); }}>
                                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} className="flip-rtl" />}<span>{t(`adf.res.${g.id}` as Key)}</span><span className="fr-count">{g.items.length}</span>
                            </button>
                            {open && g.items.map(i => i.node)}
                        </div>
                    );
                })}
            </div>
        </aside>
    );
}
