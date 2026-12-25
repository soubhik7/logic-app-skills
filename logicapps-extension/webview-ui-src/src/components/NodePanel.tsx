/**
 * The node panel, after the Azure Logic Apps designer's (LogicAppsUX): a step's brand icon and
 * editable title, a description, "More commands" and Close, then the Parameters, Settings, Code view
 * and About tabs. Every finished edit (a field left, a choice made) is saved to the canvas through
 * the host's editNode as one undoable step; a Switch case shows only its "Equals" value.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AlertCircle, AlertTriangle, Copy, Info, MoreVertical, Trash2, X } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act, call, toast } from '../api';
import { cx, typeBrand, typeIcon } from '../util';
import { useT, type T } from '../i18n';
import { findNode } from './NodeEditor';
import { clone, isObj, ownPart, TRIGGER_SRC, type Obj } from './panel/model';
import { MenuButton, type PanelCtx } from './panel/fields';
import { ParametersTab, type Apply } from './panel/parameters';
import { SettingsTab } from './panel/settings';
import { AboutTab, CodeTab } from './panel/about';

type Tab = 'params' | 'settings' | 'code' | 'about';
const TABS: Array<{ id: Tab; key: 'panel.params' | 'panel.settings' | 'panel.code' | 'panel.about' }> = [
    { id: 'params', key: 'panel.params' },
    { id: 'settings', key: 'panel.settings' },
    { id: 'code', key: 'panel.code' },
    { id: 'about', key: 'panel.about' },
];
/** The tab stays as the user left it when another step is opened (as in the designer). */
let lastTab: Tab = 'params';

/** "Switch#case:Case 1" → the Switch and the case; a plain name → the step. */
export function panelTarget(target: string): { name: string; caseKey?: string } {
    const m = /^(.*)#case:(.*)$/s.exec(target);
    return m ? { name: m[1], caseKey: m[2] } : { name: target };
}

/** Each step's type and definition (token icons and colours) and the workflow's variables (variable pickers). */
function workflowFacts(def: Obj): { types: Map<string, string>; defs: Map<string, Obj>; variables: string[] } {
    const types = new Map<string, string>();
    const defs = new Map<string, Obj>();
    const variables: string[] = [];
    if (isObj(def.triggers)) {
        for (const [n, tr] of Object.entries(def.triggers)) {
            if (isObj(tr)) { types.set(n, String(tr.type ?? '')); defs.set(n, tr); if (!defs.has(TRIGGER_SRC)) { defs.set(TRIGGER_SRC, tr); } }
        }
    }
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            types.set(n, String(a.type ?? ''));
            defs.set(n, a);
            if (String(a.type).toLowerCase() === 'initializevariable' && isObj(a.inputs) && Array.isArray(a.inputs.variables)) {
                for (const v of a.inputs.variables) { if (isObj(v) && typeof v.name === 'string' && v.name) { variables.push(v.name); } }
            }
            walk(a.actions);
            if (isObj(a.else)) { walk(a.else.actions); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(a.default)) { walk(a.default.actions); }
        }
    };
    walk(def.actions);
    return { types, defs, variables };
}

const BAD_NAME = /[<>%&\\?/]/;
function nameProblem(t: T, raw: string): string | undefined {
    const v = raw.trim();
    return !v || v.length > 80 || BAD_NAME.test(v) ? t('panel.titleInvalid') : undefined;
}

/**
 * The step's own definition as edited here (children left out: the host keeps them), saved in
 * order. While saves are on their way the panel keeps showing the edit; afterwards it follows the
 * canvas again (undo, an AI update), and a failed save puts back what the canvas has.
 */
function useDraft(live: Obj | undefined, keepCases: boolean, name: string, onRenamed: (name: string) => void, t: T) {
    const base = useMemo(() => (live ? ownPart(live, keepCases) : undefined), [live, keepCases]);
    const baseText = useMemo(() => JSON.stringify(base ?? null), [base]);
    // The draft names the step it belongs to: when another step (or a case) opens, the old draft
    // is never shown for it, not even for the render before the effects below replace it.
    const owner = (n: string) => (keepCases ? `${n}#cases` : n);
    const [state, setState] = useState<{ owner: string; value: Obj | undefined }>(() => ({ owner: owner(name), value: base }));
    const draftRef = useRef(base);
    const baseRef = useRef(base);
    const nameRef = useRef(name);
    const keepRef = useRef(keepCases);
    const pending = useRef(0);
    const movedWhilePending = useRef(false);
    const queue = useRef<Promise<void>>(Promise.resolve());
    /** Old name → new name, for saves queued before a rename finished. */
    const renamed = useRef(new Map<string, string>());
    /** The name a rename of ours is about to open (not another step: the draft stays). */
    const expected = useRef<string>();
    baseRef.current = base;
    keepRef.current = keepCases;

    /** Set from a rename's answer until the canvas (pushed a moment later) has the new name. */
    const awaiting = useRef(false);

    const setDraft = useCallback((value: Obj | undefined) => {
        setState({ owner: keepRef.current ? `${nameRef.current}#cases` : nameRef.current, value });
    }, []);
    const reset = useCallback(() => {
        // Never drop the draft in the moment between a rename's answer and the canvas update.
        if (!baseRef.current && (awaiting.current || expected.current)) { return; }
        draftRef.current = clone(baseRef.current);
        setDraft(draftRef.current);
    }, [setDraft]);
    const ownerName = state.owner.replace(/#cases$/, '');
    const owns = state.owner === owner(name) || (owner(renamed.current.get(ownerName) ?? '') === owner(name) && state.owner === owner(ownerName));
    const draft = owns ? state.value : base;
    useEffect(() => {
        nameRef.current = name;
        if (expected.current === name) {
            expected.current = undefined;
            if (!baseRef.current) { awaiting.current = true; } else if (pending.current > 0) { movedWhilePending.current = true; } else { reset(); }
            return;
        }
        awaiting.current = false;
        reset();
    }, [name, keepCases, reset]);
    useEffect(() => {
        if (base === undefined && awaiting.current) { return; }
        awaiting.current = false;
        if (pending.current > 0) { movedWhilePending.current = true; return; }
        reset();
    }, [baseText, reset]); // eslint-disable-line react-hooks/exhaustive-deps

    /** Queues one save; resolves to whether it was saved. */
    const send = useCallback((next: Obj, newName?: string): Promise<boolean> => {
        const from = nameRef.current;
        pending.current++;
        const done = queue.current.then(async () => {
            let failed = false;
            const current = renamed.current.get(from) ?? from;
            try {
                const r = await call<{ name: string }>('editNode', { name: current, newName, definitionText: JSON.stringify(next) });
                if (r.name !== current) {
                    renamed.current.set(from, r.name);
                    renamed.current.set(current, r.name);
                    if (nameRef.current === current) { nameRef.current = r.name; expected.current = r.name; onRenamed(r.name); }
                }
            } catch (e) {
                failed = true;
                toast((e as Error).message || t('p.notSaved'), 'error');
            } finally {
                pending.current--;
                if (pending.current === 0 && (failed || movedWhilePending.current)) { movedWhilePending.current = false; reset(); }
            }
            return !failed;
        });
        queue.current = done.then(() => undefined);
        return done;
    }, [onRenamed, reset, t]);

    const apply: Apply = useCallback(mutate => {
        if (!draftRef.current) { return; }
        const next = clone(draftRef.current);
        mutate(next);
        if (JSON.stringify(next) === JSON.stringify(draftRef.current)) { return; }
        draftRef.current = next;
        setDraft(next);
        void send(next);
    }, [send]);

    const rename = useCallback((newName: string) => (draftRef.current ? send(draftRef.current, newName) : Promise.resolve(false)), [send]);
    const replace = useCallback((next: Obj) => { draftRef.current = next; setDraft(next); return send(next); }, [send]);
    return { draft, apply, rename, replace };
}

function IssueIcon({ severity }: { severity: string }) {
    return severity === 'error' ? <AlertCircle size={14} /> : severity === 'warning' ? <AlertTriangle size={14} /> : <Info size={14} />;
}

export function NodePanel({ s, target, onClose, onRenamed }: { s: SessionView; target: string; onClose: () => void; onRenamed: (target: string) => void }) {
    const t = useT();
    const { name, caseKey } = panelTarget(target);
    const def = s.workflowJson.definition as Obj;
    const live = findNode(def, name);
    const isTrigger = isObj(def.triggers) && name in def.triggers;
    const isCase = caseKey !== undefined;
    const readOnly = !!s.busy || !!s.autoRun?.running;

    const renamedStep = useCallback((n: string) => onRenamed(caseKey !== undefined ? `${n}#case:${caseKey}` : n), [onRenamed, caseKey]);
    const { draft, apply, rename, replace } = useDraft(live, isCase, name, renamedStep, t);
    // Right after a rename the canvas still has the old name for a moment: the draft stands in.
    const node = live ?? draft;
    const type = String(node?.type ?? '');
    const gone = !draft || (isCase && !(isObj(draft.cases) && caseKey! in draft.cases));
    useEffect(() => { if (gone) { onClose(); } }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
    // Escape closes the panel (not while typing, in a menu, or with a dialog or drawer open).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) { return; }
            const el = e.target as HTMLElement | null;
            if (el?.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"]') || document.querySelector('.dialog, .drawer')) { return; }
            e.preventDefault();
            onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const facts = useMemo(() => workflowFacts(def), [def]);
    const pctx: PanelCtx = useMemo(() => ({
        t,
        typeOf: (n: string) => facts.types.get(n),
        defOf: (n: string) => facts.defs.get(n),
        triggerType: isObj(def.triggers) ? String((Object.values(def.triggers)[0] as Obj | undefined)?.type ?? 'Request') : 'Request',
        readOnly,
        variables: facts.variables,
    }), [t, facts, def, readOnly]);

    // Steps in the same container: the Run after choices.
    const siblings = useMemo(() => {
        const m = new Map<string, Obj>();
        const c = isTrigger ? undefined : s.containers.find(x => x.actions.includes(name));
        for (const n of c?.actions ?? []) { if (n !== name) { const a = findNode(def, n); if (a) { m.set(n, a); } } }
        return m;
    }, [s.containers, def, name, isTrigger]);

    const [tab, setTabState] = useState<Tab>(isCase ? 'params' : lastTab);
    const setTab = (x: Tab) => { lastTab = x; setTabState(x); };
    useEffect(() => { setTabState(isCase ? 'params' : lastTab); }, [isCase]);
    const tabs = isCase ? TABS.filter(x => x.id === 'params') : TABS;

    // Title: the step's name (or the case's), saved when left.
    const shownName = caseKey ?? name;
    const [title, setTitle] = useState(shownName);
    const [titleErr, setTitleErr] = useState<string>();
    useEffect(() => { setTitle(shownName); setTitleErr(undefined); }, [shownName]);
    const commitTitle = () => {
        const next = title.trim().replace(/\s+/g, isCase ? ' ' : '_');
        if (next === shownName) { setTitle(shownName); setTitleErr(undefined); return; }
        const err = nameProblem(t, next);
        if (err) { setTitleErr(err); return; }
        setTitleErr(undefined);
        setTitle(next);
        if (isCase && draft) {
            const cases = isObj(draft.cases) ? draft.cases : {};
            if (next in cases) { setTitleErr(t('panel.caseExists', { name: next })); return; }
            const renamed: Obj = {};
            for (const [k, v] of Object.entries(cases)) { renamed[k === caseKey ? next : k] = v; }
            // The draft has the new key at once, so the panel follows it before the canvas does.
            const before = caseKey!;
            onRenamed(`${name}#case:${next}`);
            void replace({ ...clone(draft), cases: renamed }).then(ok => { if (!ok) { onRenamed(`${name}#case:${before}`); } });
            return;
        }
        void rename(next).then(ok => { if (!ok) { setTitle(shownName); } });
    };

    const [desc, setDesc] = useState('');
    const liveDesc = typeof draft?.description === 'string' ? draft.description : '';
    useEffect(() => { setDesc(liveDesc); }, [liveDesc]);

    const tabList = useRef<HTMLDivElement>(null);
    const onTabKey = (e: ReactKeyboardEvent) => {
        const i = tabs.findIndex(x => x.id === tab);
        const rtl = document.documentElement.dir === 'rtl';
        const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : step ? (i + step + tabs.length) % tabs.length : -1;
        if (to < 0) { return; }
        e.preventDefault();
        setTab(tabs[to].id);
        (tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to])?.focus();
    };

    if (gone || !node) {
        return (
            <aside className="np" aria-label={t('panel.label', { name: shownName })}>
                <div className="np-head">
                    <div className="np-title-wrap"><div className="np-gone">{t('insp.gone', { name: shownName })}</div></div>
                    <button type="button" className="p-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}><X size={16} /></button>
                </div>
            </aside>
        );
    }

    const brand = typeBrand(type, node);
    const issues = isCase ? [] : s.issues.filter(i => i.target === name);
    const errors = issues.filter(i => i.severity === 'error').length;
    const tabId = (x: Tab) => `np-tab-${x}`;

    const menu = [
        ...(!isCase ? [{
            label: t('panel.copy'), icon: <Copy size={14} />,
            onClick: () => { void call('copy', { text: JSON.stringify({ [name]: live ?? draft }, null, 2) }); toast(t('panel.copied', { name })); },
        }] : []),
        {
            label: t('panel.delete'), icon: <Trash2 size={14} />, danger: true, disabled: readOnly,
            onClick: () => {
                if (isCase) { apply(d => { if (isObj(d.cases)) { delete d.cases[caseKey!]; } }); } else { void act('removeStep', { name }); }
                onClose();
            },
        },
    ];

    return (
        <aside className="np" aria-label={t('panel.label', { name: shownName })} style={{ '--brand': brand } as CSSProperties}>
            <div className="np-head">
                <div className="np-icon" aria-hidden="true">{typeIcon(isCase ? 'Switch' : type, 18, isCase ? undefined : node)}</div>
                <div className="np-title-wrap">
                    <input className={cx('np-title', titleErr && 'invalid')} value={title} dir="ltr" aria-label={t('panel.title')} aria-invalid={!!titleErr || undefined}
                        readOnly={readOnly} maxLength={80} spellCheck={false}
                        onChange={e => { setTitle(e.target.value); if (titleErr) { setTitleErr(undefined); } }}
                        onBlur={commitTitle}
                        onKeyDown={e => {
                            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTitle(shownName); setTitleErr(undefined); }
                        }} />
                    <div className="np-sub" dir="ltr">{isCase ? t('panel.caseOf', { name }) : type}</div>
                </div>
                <MenuButton label={t('panel.more')} icon={<MoreVertical size={16} />} items={menu} />
                <button type="button" className="p-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}><X size={16} /></button>
            </div>
            {titleErr && <div className="p-error np-title-err" role="alert"><AlertCircle size={12} />{titleErr}</div>}
            {!isCase && (
                <textarea className="np-desc" value={desc} rows={1} placeholder={t('panel.descPh')} aria-label={t('panel.desc')} dir="auto" readOnly={readOnly}
                    onChange={e => setDesc(e.target.value)}
                    onBlur={() => { if (desc.trim() !== liveDesc) { apply(d => { if (desc.trim()) { d.description = desc.trim(); } else { delete d.description; } }); } }}
                    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDesc(liveDesc); } }} />
            )}
            {readOnly && <div className="banner info small np-banner">{t('panel.readOnly')}</div>}
            {issues.map((i, k) => (
                <div key={k} className={cx('banner small np-banner', i.severity === 'error' ? 'err' : i.severity === 'warning' ? 'warn' : 'info')} dir="ltr">
                    <IssueIcon severity={i.severity} /><span>{i.message}{i.rule && <span className="muted"> · {i.rule}</span>}</span>
                </div>
            ))}
            <div className="np-tabs" role="tablist" aria-label={t('panel.tabs')} ref={tabList} onKeyDown={onTabKey}>
                {tabs.map(x => (
                    <button key={x.id} id={tabId(x.id)} type="button" role="tab" aria-selected={tab === x.id} aria-controls="np-tabpanel" tabIndex={tab === x.id ? 0 : -1}
                        className={cx('np-tab', tab === x.id && 'on')} onClick={() => setTab(x.id)}>
                        {t(x.key)}{x.id === 'params' && errors > 0 && <span className="np-tab-err" aria-label={t('canvas.errors', { n: errors })} />}
                    </button>
                ))}
            </div>
            <div className="np-body" role="tabpanel" id="np-tabpanel" aria-labelledby={tabId(tab)}>
                {tab === 'params' && <ParametersTab pctx={pctx} def={draft} type={type} isTrigger={isTrigger} apply={apply} caseKey={caseKey} nodeKey={target} />}
                {tab === 'settings' && <SettingsTab key={name} pctx={pctx} name={name} def={draft} type={type} isTrigger={isTrigger} siblings={siblings} apply={apply} />}
                {tab === 'code' && <CodeTab pctx={pctx} s={s} name={name} json={draft} onRenamed={n => onRenamed(n)} />}
                {tab === 'about' && <AboutTab pctx={pctx} s={s} name={name} type={type} def={draft} />}
            </div>
        </aside>
    );
}
