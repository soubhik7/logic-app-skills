/**
 * The configuration of the selected activity (the pane under the canvas) and of the trigger (the "Edit
 * trigger" pane), as in ADF Studio. Every finished edit (a field left, a choice made) is saved to the canvas
 * through the host's editNode as one undoable step.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, Code2, Info, Trash2, X } from 'lucide-react';
import type { IssueView, SessionView } from '@shared/types';
import { act } from '../api';
import { ChromeIcon } from '../icons/adf';
import { adfLabel, cx } from '../util';
import { useT, type Key } from '../i18n';
import { ConfigFrame, type FrameTab, type PaneSize } from './ConfigFrame';
import { findNode } from './NodeEditor';
import { BuildDetails } from './panel/about';
import { usePanelCtx } from './panel/context';
import { useDraft } from './panel/draft';
import { branchSpec, isMissing, isObj, specsFor, tabsOf, type CfgTab, type Obj } from './panel/model';
import { ActivitiesTab, Fold, SpecFields } from './panel/parameters';
import { Dependencies, DescriptionField, GeneralTab, LearnMore, NameField, UserProperties, userPropCount } from './panel/settings';

/** The tab stays as the user left it when another activity is selected, if that one has it. */
let lastTab: CfgTab = 'general';

function Issues({ issues }: { issues: IssueView[] }) {
    return <>{issues.map((i, k) => (
        <div key={k} className={cx('banner small cfg-banner', i.severity === 'error' ? 'err' : i.severity === 'warning' ? 'warn' : 'info')} dir="ltr">
            {i.severity === 'error' ? <AlertCircle size={14} /> : i.severity === 'warning' ? <AlertTriangle size={14} /> : <Info size={14} />}<span>{i.message}{i.rule && <span className="muted"> · {i.rule}</span>}</span>
        </div>
    ))}</>;
}

/** Escape leaves the activity (not while typing, in a menu, or with a dialog open). */
function useEscape(onClose: () => void): void {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) { return; }
            const el = e.target as HTMLElement | null;
            if (el?.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"]') || document.querySelector('.dialog, .drawer, .adf-blade, .adf-pop')) { return; }
            e.preventDefault();
            onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
}

/** Not keyed by name by its parent: a rename keeps the pane (and its unsaved edits) in place. */
export function ActivityConfig({ s, name, size, onClose, onRenamed, onOpenScope }: { s: SessionView; name: string; size: PaneSize; onClose: () => void; onRenamed: (name: string) => void; onOpenScope: (cid: string) => void }) {
    const t = useT();
    const def = s.workflowJson.definition as Obj;
    const live = findNode(def, name);
    const { draft, apply, rename } = useDraft(live, String(live?.type ?? '').toLowerCase() === 'switch', name, onRenamed, t);
    const pctx = usePanelCtx(s, name);
    const node = live ?? draft;
    const type = String(node?.type ?? '');
    useEffect(() => { if (!draft) { onClose(); } }, [!draft]); // eslint-disable-line react-hooks/exhaustive-deps
    useEscape(onClose);

    // Activities in the same container: what this one can depend on.
    const siblings = useMemo(() => {
        const m = new Map<string, Obj>();
        for (const n of s.containers.find(x => x.actions.includes(name))?.actions ?? []) { if (n !== name) { const a = findNode(def, n); if (a) { m.set(n, a); } } }
        return m;
    }, [s.containers, def, name]);
    const itemsOf = (cid: string) => s.containers.find(c => c.id === cid)?.actions ?? [];

    const [wanted, setWanted] = useState<CfgTab>(lastTab);
    const ids = tabsOf(type);
    const tab = ids.includes(wanted) ? wanted : 'general';
    if (!node || !draft) { return null; }

    const issues = s.issues.filter(i => i.target === name);
    const specs = specsFor(type, draft);
    const branch = branchSpec(type.toLowerCase());
    const held = s.containers.filter(c => c.id === name || c.id.startsWith(`${name}#`)).reduce((n, c) => n + c.actions.length, 0);
    const props = userPropCount(draft);
    const tabs: Array<FrameTab<CfgTab>> = ids.map(id => ({
        id,
        label: id === 'activities' ? t('adf.tab.activitiesN', { n: held }) : id === 'service' ? 'Azure Databricks' : `${t(`adf.tab.${id}` as Key)}${id === 'user' && props ? ` (${props})` : ''}`,
        errors: id === 'general' ? issues.filter(i => i.severity === 'error').length : id === 'activities' ? (branch && isMissing(branch, draft) ? 1 : 0) : id === 'user' ? 0
            : specs.filter(x => (x.tab ?? 'settings') === id && isMissing(x, draft)).length,
    }));
    return (
        <ConfigFrame label={t('panel.label', { name })} tabs={tabs} tab={tab} onTab={x => { lastTab = x; setWanted(x); }} size={size}>
            {pctx.readOnly && <div className="banner info small cfg-banner">{t('panel.readOnly')}</div>}
            <div className="cfg-form">
                {tab === 'general' ? (
                    <>
                        <Issues issues={issues} />
                        <GeneralTab pctx={pctx} name={name} def={draft} type={type} apply={apply} onRename={rename} />
                        <Fold id="deps" title={t('adf.dependencies')} startOpen><Dependencies pctx={pctx} name={name} def={draft} siblings={siblings} apply={apply} /></Fold>
                        <Fold id="build" title={t('about.build')}><BuildDetails s={s} name={name} /></Fold>
                    </>
                ) : tab === 'activities' ? <ActivitiesTab pctx={pctx} name={name} type={type} def={draft} node={node} itemsOf={itemsOf} apply={apply} onOpen={onOpenScope} />
                    : tab === 'user' ? <UserProperties pctx={pctx} def={draft} apply={apply} />
                        : <SpecFields pctx={pctx} def={draft} type={type} tab={tab} apply={apply} />}
            </div>
        </ConfigFrame>
    );
}

/** "Edit trigger": when the pipeline starts. */
export function TriggerPane({ s, name, onClose, onRenamed, onCode }: { s: SessionView; name: string; onClose: () => void; onRenamed: (name: string) => void; onCode: () => void }) {
    const t = useT();
    const def = s.workflowJson.definition as Obj;
    const triggers = isObj(def.triggers) ? def.triggers : {};
    const live = isObj(triggers[name]) ? triggers[name] as Obj : undefined;
    const { draft, apply, rename } = useDraft(live, false, name, onRenamed, t);
    const pctx = usePanelCtx(s, name);
    useEffect(() => { if (!draft) { onClose(); } }, [!draft]); // eslint-disable-line react-hooks/exhaustive-deps
    useEscape(onClose);
    if (!draft) { return null; }
    const type = String(draft.type ?? '');
    return (
        <aside className="np" aria-label={t('adf.editTrigger')}>
            <div className="np-head">
                <ChromeIcon id="trigger" size={16} />
                <div className="np-title">{t('adf.editTrigger')}</div>
                <button type="button" className="adf-icon-btn" onClick={onCode} title={t('adf.openCode', { name })} aria-label={t('adf.openCode', { name })}><Code2 size={15} /></button>
                <button type="button" className="adf-icon-btn" disabled={pctx.readOnly} onClick={() => { void act('removeStep', { name }); onClose(); }} title={t('canvas.remove', { name })} aria-label={t('canvas.remove', { name })}><Trash2 size={15} /></button>
                <button type="button" className="adf-icon-btn" onClick={onClose} title={t('common.close')} aria-label={t('common.close')}><X size={16} /></button>
            </div>
            <div className="np-body">
                {pctx.readOnly && <div className="banner info small cfg-banner">{t('panel.readOnly')}</div>}
                <Issues issues={s.issues.filter(i => i.target === name)} />
                <div className="cfg-form stacked">
                    <NameField pctx={pctx} name={name} onRename={rename} />
                    <DescriptionField pctx={pctx} value={typeof draft.description === 'string' ? draft.description : ''} onCommit={v => apply(d => { if (v) { d.description = v; } else { delete d.description; } })} />
                    <div className="p-field"><div className="p-label-row"><span className="p-label">{t('p.type')}</span></div><div className="p-control cfg-static"><span>{adfLabel(type)}</span><LearnMore pctx={pctx} type={type} /></div></div>
                    <SpecFields pctx={pctx} def={draft} type={type} tab="settings" apply={apply} />
                    <Fold id="build" title={t('about.build')}><BuildDetails s={s} name={name} /></Fold>
                </div>
            </div>
        </aside>
    );
}
