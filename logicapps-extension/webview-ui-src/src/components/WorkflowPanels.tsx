/**
 * The designer's workflow-level panels — Parameters, Connections and Errors (LogicAppsUX opens them from the
 * command bar's "More" menu) — and its Code view. They read the workflow on the canvas; a check or a step
 * listed here opens that step's panel. Edits stay where they were: steps in the node panel, the whole
 * workflow in the workflow.json editor.
 */
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X, Link2, SlidersHorizontal, Pencil, CheckCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { collectTodoItems } from '@shared/fixAll';
import { recommendedAnswer } from '@shared/recommendedAnswer';
import { useT, type Key } from '../i18n';
import { JsonBlock } from './common';
import { openWorkflowEditor } from '../ui';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export type WfPanel = 'fix' | 'parameters' | 'connections' | 'errors';

interface ConnectionUse { name: string; kind: 'service provider' | 'managed API'; steps: string[] }
interface SettingUse { name: string; steps: string[] }

/** The connections and app settings the workflow's steps use, with the steps that use each. */
export function usesOf(def: Obj): { connections: ConnectionUse[]; settings: SettingUse[] } {
    const connections = new Map<string, ConnectionUse>();
    const settings = new Map<string, SettingUse>();
    const note = <T extends { steps: string[] }>(m: Map<string, T>, key: string, make: () => T, step: string) => {
        const e = m.get(key) ?? make();
        if (!e.steps.includes(step)) { e.steps.push(step); }
        m.set(key, e);
    };
    const scanSettings = (v: unknown, step: string) => {
        if (typeof v === 'string') {
            for (const m of v.matchAll(/appsetting\(\s*'([^']+)'\s*\)/gi)) { note(settings, m[1], () => ({ name: m[1], steps: [] }), step); }
        } else if (Array.isArray(v)) { v.forEach(x => scanSettings(x, step)); }
        else if (isObj(v)) { Object.values(v).forEach(x => scanSettings(x, step)); }
    };
    const visit = (name: string, node: unknown) => {
        if (!isObj(node)) { return; }
        const inputs = isObj(node.inputs) ? node.inputs : undefined;
        const sp = inputs && isObj(inputs.serviceProviderConfiguration) ? inputs.serviceProviderConfiguration : undefined;
        if (sp && typeof sp.connectionName === 'string' && sp.connectionName) { note(connections, sp.connectionName, () => ({ name: sp.connectionName as string, kind: 'service provider' as const, steps: [] }), name); }
        const conn = inputs && isObj(inputs.host) && isObj(inputs.host.connection) ? inputs.host.connection : undefined;
        const ref = conn && typeof conn.referenceName === 'string' ? conn.referenceName : undefined;
        if (ref) { note(connections, ref, () => ({ name: ref, kind: 'managed API' as const, steps: [] }), name); }
        scanSettings(node.inputs, name);
        scanSettings(node.expression, name);
        scanSettings(node.foreach, name);
    };
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            visit(n, a);
            if (!isObj(a)) { continue; }
            walk(a.actions);
            if (isObj(a.else)) { walk(a.else.actions); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(a.default)) { walk(a.default.actions); }
        }
    };
    if (isObj(def.triggers)) { for (const [n, tr] of Object.entries(def.triggers)) { visit(n, tr); } }
    walk(def.actions);
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    return { connections: [...connections.values()].sort(byName), settings: [...settings.values()].sort(byName) };
}

/** Workflow parameters (without the Consumption "$connections" plumbing). */
function parametersOf(def: Obj): Array<{ name: string; type: string; value: unknown }> {
    const p = isObj(def.parameters) ? def.parameters : {};
    return Object.entries(p).filter(([n]) => n !== '$connections').map(([name, v]) => ({
        name, type: isObj(v) && typeof v.type === 'string' ? v.type : '—', value: isObj(v) ? (v.defaultValue ?? v.value) : undefined,
    }));
}

/** What is still open: placeholders and unanswered questions. */
export function openItems(s: SessionView) {
    const todos = collectTodoItems(s.workflowJson.definition as Obj);
    const questions = (s.analysis?.openQuestions ?? []).filter(q => !q.answer && !q.sampleDocId && q.kind !== 'change');
    return { todos, questions, count: todos.length + questions.length };
}

/** One place to finish the workflow: an input per <TODO:…> and per open question, one button for all. */
function FixAll({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    const { todos, questions, count } = useMemo(() => openItems(s), [s.workflowJson, s.analysis]);
    const [tv, setTv] = useState<Record<string, string>>({});
    const [qv, setQv] = useState<Record<string, string>>({});
    const filled = Object.values(tv).filter(x => x.trim()).length + Object.values(qv).filter(x => x.trim()).length;
    if (!count) { return <div className="banner ok small"><CheckCircle2 size={15} />{t('fix.none')}</div>; }
    const apply = async () => { await act('fixAll', { todos: tv, questions: qv }); setTv({}); setQv({}); };
    return (
        <div className="stack" style={{ gap: 12 }}>
            <div className="small muted">{t('fix.intro', { n: count })}</div>
            {todos.map(x => (
                <label key={x.placeholder} className="wfp-item fix-item">
                    <span className="strong small" dir="auto">{x.what}</span>
                    <input className="input" dir="auto" value={tv[x.placeholder] ?? ''} placeholder={x.suggestion ? t('fix.defaultPh', { v: x.suggestion }) : t('fix.valuePh')} onChange={e => setTv({ ...tv, [x.placeholder]: e.target.value })} />
                    {x.suggestion && <button type="button" className="btn sm ghost fix-use" onClick={e => { e.preventDefault(); setTv({ ...tv, [x.placeholder]: x.suggestion! }); }}>{t('fix.useDefault')}</button>}
                    <Steps steps={x.steps} onOpen={onOpen} />
                </label>
            ))}
            {questions.map(q => {
                const sg = recommendedAnswer(q, s.analysis);
                return (
                    <label key={q.id} className="wfp-item fix-item">
                        <span className="strong small" dir="auto">{q.question}</span>
                        <input className="input" dir="auto" value={qv[q.id] ?? ''} placeholder={t('fix.answerPh')} onChange={e => setQv({ ...qv, [q.id]: e.target.value })} />
                        {sg && <span className="small muted" dir="auto">{t('fix.defaultPh', { v: sg })}</span>}
                        {sg && <button type="button" className="btn sm ghost fix-use" onClick={e => { e.preventDefault(); setQv({ ...qv, [q.id]: sg }); }}>{t('fix.useDefault')}</button>}
                    </label>
                );
            })}
            <button type="button" className="btn primary fix-apply" disabled={!filled || !!s.busy} onClick={() => void apply()}><CheckCheck size={14} />{t('fix.apply', { n: filled })}</button>
        </div>
    );
}

function Steps({ steps, onOpen }: { steps: string[]; onOpen: (n: string) => void }) {
    return (
        <span className="wfp-steps">
            {steps.map(n => <button key={n} type="button" className="pill mono wfp-step" onClick={() => onOpen(n)}>{n}</button>)}
        </span>
    );
}

function ParametersList({ s }: { s: SessionView }) {
    const t = useT();
    const list = parametersOf(s.workflowJson.definition as Obj);
    if (!list.length) { return <div className="muted small">{t('wfp.noParameters')}</div>; }
    return (
        <div className="stack" style={{ gap: 8 }}>
            {list.map(p => (
                <div key={p.name} className="wfp-item">
                    <div className="row" style={{ gap: 8 }}><span className="strong mono" dir="ltr">{p.name}</span><span className="pill">{p.type}</span></div>
                    {p.value !== undefined && <div className="mono small muted" dir="ltr">{typeof p.value === 'string' ? p.value : JSON.stringify(p.value)}</div>}
                </div>
            ))}
        </div>
    );
}

function ConnectionsList({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    const { connections, settings } = useMemo(() => usesOf(s.workflowJson.definition as Obj), [s.workflowJson]);
    const missing = (n: string) => s.analysis?.connections.length && !s.analysis.connections.includes(n);
    return (
        <div className="stack" style={{ gap: 14 }}>
            <div>
                <div className="wfp-sub">{t('wfp.connections')}</div>
                {!connections.length ? <div className="muted small">{t('wfp.noConnections')}</div> : connections.map(c => (
                    <div key={c.name} className="wfp-item">
                        <div className="row" style={{ gap: 8 }}><Link2 size={13} /><span className="strong mono" dir="ltr">{c.name}</span><span className="pill">{t(c.kind === 'managed API' ? 'wfp.managed' : 'wfp.builtIn')}</span>{missing(c.name) ? <span className="pill warn">{t('wfp.notInOutline')}</span> : null}</div>
                        <Steps steps={c.steps} onOpen={onOpen} />
                    </div>
                ))}
            </div>
            <div>
                <div className="wfp-sub">{t('wfp.appSettings')}</div>
                {!settings.length ? <div className="muted small">{t('wfp.noSettings')}</div> : settings.map(a => (
                    <div key={a.name} className="wfp-item">
                        <div className="row" style={{ gap: 8 }}><SlidersHorizontal size={13} /><span className="strong mono" dir="ltr">{a.name}</span></div>
                        <Steps steps={a.steps} onOpen={onOpen} />
                    </div>
                ))}
            </div>
            <div className="small muted">{t('wfp.connectionsHint')}</div>
        </div>
    );
}

function ErrorsList({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    if (!s.issues.length) { return <div className="banner ok small"><CheckCircle2 size={15} />{t('checks.none')}</div>; }
    const order = { error: 0, warning: 1, info: 2 } as const;
    return (
        <div>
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

/** The right column's panel for the workflow itself (replaces the recommendation column, like a step's panel). */
export function WorkflowPanel({ s, panel, onPanel, onClose, onOpen }: { s: SessionView; panel: WfPanel; onPanel: (p: WfPanel) => void; onClose: () => void; onOpen: (n: string) => void }) {
    const t = useT();
    const errors = s.issues.filter(i => i.severity === 'error').length;
    const open = openItems(s).count;
    const tabs: Array<{ id: WfPanel; key: Key; count?: number }> = [
        { id: 'fix', key: 'fix.tab', count: open },
        { id: 'parameters', key: 'wfp.parameters' },
        { id: 'connections', key: 'wfp.connectionsTab' },
        { id: 'errors', key: 'wfp.errors', count: s.issues.length },
    ];
    return (
        <aside className="np" aria-label={t('wfp.label')}>
            <div className="np-head">
                <div className="np-title-wrap"><div className="np-title wfp-title">{t('wfp.title')}</div><div className="np-sub" dir="ltr">{s.settings.workflowName || 'workflow'}</div></div>
                <button type="button" className="p-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}><X size={16} /></button>
            </div>
            <div className="np-tabs" role="tablist" aria-label={t('wfp.label')}>
                {tabs.map(x => (
                    <button key={x.id} type="button" role="tab" aria-selected={panel === x.id} className={cx('np-tab', panel === x.id && 'on')} onClick={() => onPanel(x.id)}>
                        {t(x.key)}{x.count ? <span className={cx('count', x.id === 'errors' && errors ? 'err' : undefined)}>{x.count}</span> : null}
                    </button>
                ))}
            </div>
            <div className="np-body" role="tabpanel">
                {panel === 'fix' && <FixAll s={s} onOpen={onOpen} />}
                {panel === 'parameters' && <ParametersList s={s} />}
                {panel === 'connections' && <ConnectionsList s={s} onOpen={onOpen} />}
                {panel === 'errors' && <ErrorsList s={s} onOpen={onOpen} />}
            </div>
        </aside>
    );
}

/** The canvas column's Code view: the workflow.json on the canvas; Edit opens the editor. */
export function CodeView({ s }: { s: SessionView }) {
    const t = useT();
    const json = useMemo(() => JSON.stringify(s.workflowJson, null, 4), [s.workflowJson]);
    return (
        <div className="codeview">
            <div className="row" style={{ marginBottom: 8, gap: 8 }}>
                <span className="small muted" dir="auto">{t('code.desc')}</span>
                <div className="spacer" />
                <button className="btn sm" disabled={!!s.busy} onClick={() => openWorkflowEditor(false)}><Pencil size={12} />{t('wf.edit')}</button>
            </div>
            <JsonBlock text={json} tall />
        </div>
    );
}
