/**
 * What ADF Studio shows about the pipeline itself: the tabs under the canvas when no activity is selected
 * (Parameters, Variables, Settings, Output), the Properties pane (General, Related), the validation output,
 * and the pipeline's code. Edits go to the host's editPipeline, each one undoable step.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCheck, CheckCircle2, Info, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { adfLabel, cx, typeIcon } from '../util';
import { collectTodoItems } from '@shared/fixAll';
import { recommendedAnswer } from '@shared/recommendedAnswer';
import { useT, type Key } from '../i18n';
import { resourcesOf, type ResourceKind, type Use } from '../resources';
import { JsonBlock } from './common';
import { openWorkflowEditor } from '../ui';
import { ConfigFrame, type FrameTab, type PaneSize } from './ConfigFrame';
import { usePanelCtx } from './panel/context';
import { Field, SelectInput, TokenInput } from './panel/fields';
import { asText, defaultOf, isObj, type Obj } from './panel/model';
import { DescriptionField } from './panel/settings';

const definitionOf = (s: SessionView): Obj => s.workflowJson.definition as Obj;

// ── Parameters and variables ──

type Kind = 'parameters' | 'variables';
const TYPES: Record<Kind, Array<{ value: string; label: string }>> = {
    parameters: [['string', 'String'], ['int', 'Int'], ['float', 'Float'], ['bool', 'Bool'], ['array', 'Array'], ['object', 'Object'], ['secureString', 'SecureString']].map(([value, label]) => ({ value, label })),
    variables: ['String', 'Boolean', 'Array'].map(value => ({ value, label: value })),
};
interface Row { name: string; type: string; value: string }
const rowsOf = (v: unknown): Row[] => Object.entries(isObj(v) ? v : {}).map(([name, x]) => ({ name, type: asText(isObj(x) ? x.type : ''), value: isObj(x) ? asText(x.defaultValue) : '' }));

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,259}$/;

/** The table of ADF Studio: tick rows to delete them, "+ New" adds one; it is saved once it has a name. */
function Declarations({ s, kind, readOnly }: { s: SessionView; kind: Kind; readOnly: boolean }) {
    const t = useT();
    const live = definitionOf(s)[kind];
    const liveText = JSON.stringify(live ?? {});
    const [rows, setRows] = useState<Row[]>(() => rowsOf(live));
    const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
    const table = useRef<HTMLTableElement>(null);
    // The canvas has the last word; rows still without a name wait here.
    useEffect(() => { setRows(r => [...rowsOf(live), ...r.filter(x => !x.name.trim())]); setPicked(new Set()); }, [liveText]); // eslint-disable-line react-hooks/exhaustive-deps
    const badName = (r: Row, i: number) => !!r.name.trim() && (!NAME.test(r.name.trim()) || rows.some((x, j) => j !== i && x.name.trim().toLowerCase() === r.name.trim().toLowerCase()));
    const save = (next: Row[]) => {
        setRows(next);
        const named = next.filter(r => r.name.trim());
        const list = named.map(r => ({ name: r.name.trim(), type: r.type, defaultValue: r.type.toLowerCase() === 'securestring' ? undefined : defaultOf(r.type, r.value) }));
        if (list.some(x => !NAME.test(x.name) || x.defaultValue instanceof Error) || new Set(list.map(x => x.name.toLowerCase())).size < list.length) { return; }
        if (JSON.stringify(rowsOf(live)) === JSON.stringify(named)) { return; }
        void act('editPipeline', { [kind]: list });
    };
    const edit = (i: number, patch: Partial<Row>) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r));
    const add = () => { setRows([...rows, { name: '', type: TYPES[kind][0].value, value: '' }]); requestAnimationFrame(() => table.current?.querySelector<HTMLInputElement>('tbody tr:last-child .cfg-cell-name')?.focus()); };
    const blurOnEnter = (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.stopPropagation(); } };
    return (
        <div className="cfg-decl">
            {!readOnly && (
                <div className="cfg-bar">
                    <button type="button" className="p-link" onClick={add}><Plus size={14} />{t('adf.new')}</button>
                    <button type="button" className="p-link" disabled={!picked.size} onClick={() => save(rows.filter((_, i) => !picked.has(i)))}><Trash2 size={13} />{t('panel.delete')}</button>
                </div>
            )}
            {rows.length > 0 && (
                <table className="cfg-table" ref={table}>
                    <thead><tr>
                        <th className="cfg-pick"><input type="checkbox" aria-label={t('adf.pickAll')} disabled={readOnly} checked={picked.size === rows.length} onChange={e => setPicked(new Set(e.target.checked ? rows.map((_, i) => i) : []))} /></th>
                        <th scope="col">{t('p.name')}</th><th scope="col">{t('p.type')}</th><th scope="col">{t('adf.defaultValue')}</th>
                    </tr></thead>
                    <tbody>{rows.map((r, i) => {
                        const secret = r.type.toLowerCase() === 'securestring';
                        const bad = !secret && defaultOf(r.type, r.value) instanceof Error;
                        const who = r.name || String(i + 1);
                        return (
                            <tr key={i}>
                                <td className="cfg-pick"><input type="checkbox" aria-label={t('adf.pick', { name: who })} disabled={readOnly} checked={picked.has(i)} onChange={() => setPicked(p => { const n = new Set(p); if (!n.delete(i)) { n.add(i); } return n; })} /></td>
                                <td><input className={cx('p-editor p-input cfg-cell-name', badName(r, i) && 'invalid')} value={r.name} readOnly={readOnly} placeholder={t('p.name')} aria-label={`${t('p.name')} ${who}`} aria-invalid={badName(r, i) || undefined} title={badName(r, i) ? t('adf.badDeclName') : undefined} spellCheck={false} dir="ltr" onChange={e => setRows(edit(i, { name: e.target.value }))} onBlur={() => save(rows)} onKeyDown={blurOnEnter} /></td>
                                <td><SelectInput t={t} label={`${t('p.type')} ${who}`} value={r.type} options={TYPES[kind]} custom readOnly={readOnly} onChange={v => save(edit(i, { type: v ?? r.type }))} /></td>
                                <td><input className={cx('p-editor p-input', bad && 'invalid')} value={secret ? '' : r.value} disabled={secret} readOnly={readOnly} placeholder={t(secret ? 'adf.secretDefault' : 'p.value')} aria-label={`${t('adf.defaultValue')} ${who}`} aria-invalid={bad || undefined} title={bad ? t('adf.badDefault', { type: r.type }) : undefined} spellCheck={false} dir="ltr" onChange={e => setRows(edit(i, { value: e.target.value }))} onBlur={() => save(rows)} onKeyDown={blurOnEnter} /></td>
                            </tr>
                        );
                    })}</tbody>
                </table>
            )}
            {!rows.length && <div className="p-empty">{t(kind === 'parameters' ? 'wfp.noParameters' : 'adf.noVariables')}</div>}
        </div>
    );
}

// ── Settings and output ──

function PipelineSettings({ s }: { s: SessionView }) {
    const t = useT();
    const id = useId();
    const pctx = usePanelCtx(s);
    const now = asText(definitionOf(s).concurrency);
    return (
        <Field id={id} label={t('adf.concurrency')} info={t('adf.concurrencyInfo')}>
            <TokenInput id={id} pctx={pctx} value={now} label={t('adf.concurrency')} plain onCommit={v => void act('editPipeline', { concurrency: v.trim() ? Number(v.trim()) : null })} />
        </Field>
    );
}

/** ADF Studio lists the activity runs of a debug run here; nothing runs in the builder, so it lists what was built. */
function Output({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    const failing = new Set(s.issues.filter(i => i.severity === 'error').map(i => i.target));
    return (
        <>
            <p className="cfg-note" dir="auto">{t('adf.outputNote')}</p>
            {s.steps.length > 0 && (
                <table className="cfg-table">
                    <thead><tr><th scope="col">{t('adf.out.name')}</th><th scope="col">{t('adf.out.status')}</th><th scope="col">{t('adf.out.type')}</th><th scope="col">{t('adf.out.added')}</th></tr></thead>
                    <tbody>{[...s.steps].reverse().map(x => {
                        const [cls, key]: [string, Key] = failing.has(x.name) ? ['err', 'adf.out.error'] : x.todos.length ? ['warn', 'adf.out.open'] : ['ok', 'adf.out.done'];
                        return (
                            <tr key={`${x.seq}:${x.name}`}>
                                <td><button type="button" className="p-link" dir="ltr" onClick={() => onOpen(x.name)}>{typeIcon(x.type, 16)}{x.name}</button></td>
                                <td><span className={`cfg-status ${cls}`}>{cls === 'ok' ? <CheckCircle2 size={14} /> : cls === 'warn' ? <AlertTriangle size={14} /> : <AlertCircle size={14} />}{t(key)}</span></td>
                                <td>{adfLabel(x.type)}</td>
                                <td>{new Date(x.at).toLocaleString()}</td>
                            </tr>
                        );
                    })}</tbody>
                </table>
            )}
        </>
    );
}

type PipeTab = 'parameters' | 'variables' | 'settings' | 'output';
let pipeTab: PipeTab = 'parameters';

/** The configuration pane while no activity is selected. */
export function PipelineConfig({ s, size, readOnly, onOpen }: { s: SessionView; size: PaneSize; readOnly: boolean; onOpen: (n: string) => void }) {
    const t = useT();
    const [tab, setTab] = useState(pipeTab);
    const tabs: Array<FrameTab<PipeTab>> = (['parameters', 'variables', 'settings', 'output'] as const).map(id => ({ id, label: t(`adf.pipe.${id}` as Key) }));
    return (
        <ConfigFrame label={t('adf.pipe.label')} tabs={tabs} tab={tab} onTab={x => { pipeTab = x; setTab(x); }} size={size}>
            {tab === 'parameters' || tab === 'variables' ? <Declarations key={`${s.settings.workflowName}:${tab}`} s={s} kind={tab} readOnly={readOnly} />
                : tab === 'settings' ? <div className="cfg-form"><PipelineSettings s={s} /></div> : <Output s={s} onOpen={onOpen} />}
        </ConfigFrame>
    );
}

// ── Properties ──

function Annotations({ s, readOnly }: { s: SessionView; readOnly: boolean }) {
    const t = useT();
    const v = definitionOf(s).annotations;
    const live = Array.isArray(v) ? v.map(String) : [];
    const [rows, setRows] = useState(live);
    const key = JSON.stringify(live);
    useEffect(() => { setRows(live); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    const save = (next: string[]) => { setRows(next); const list = next.map(x => x.trim()).filter(Boolean); if (JSON.stringify(list) !== key) { void act('editPipeline', { annotations: list }); } };
    return (
        <div className="p-field">
            <div className="p-label-row"><span className="p-label">{t('adf.annotations')}</span></div>
            <div className="p-control p-rows" role="group" aria-label={t('adf.annotations')}>
                {!readOnly && <button type="button" className="p-link" disabled={rows.some(x => !x.trim())} onClick={() => setRows([...rows, ''])}><Plus size={13} />{t('adf.new')}</button>}
                {rows.map((x, i) => (
                    <div key={i} className="p-rows-row">
                        <input className="p-editor p-input" value={x} readOnly={readOnly} autoFocus={!x} aria-label={`${t('adf.annotations')} ${i + 1}`} onChange={e => setRows(rows.map((y, j) => (j === i ? e.target.value : y)))} onBlur={() => save(rows)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); } if (e.key === 'Escape') { e.stopPropagation(); setRows(live); } }} />
                        {!readOnly && <button type="button" className="p-row-del" title={t('panel.delete')} aria-label={`${t('panel.delete')} ${x}`} onClick={() => save(rows.filter((_, j) => j !== i))}><Trash2 size={13} /></button>}
                    </div>
                ))}
            </div>
        </div>
    );
}

const RELATED: ResourceKind[] = ['datasets', 'linkedServices', 'dataflows', 'pipelines', 'globals'];
function Related({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    const uses = useMemo(() => resourcesOf(definitionOf(s)), [s.workflowJson]);
    // The outline names every linked service of the project; without one nothing can be missing.
    const known = s.analysis?.connections ?? [];
    const row = (kind: ResourceKind, u: Use) => (
        <div key={u.name} className="wfp-item">
            <div className="row" style={{ gap: 8 }}><span className="strong mono" dir="ltr">{u.name}</span>{(kind === 'linkedServices' || kind === 'datasets') && known.length > 0 && !known.includes(u.name) ? <span className="pill warn">{t('wfp.notInOutline')}</span> : null}</div>
            <Steps steps={u.steps} onOpen={onOpen} />
        </div>
    );
    const some = RELATED.filter(k => uses[k].length);
    return (
        <div className="stack" style={{ gap: 14 }}>
            {!some.length && <div className="p-empty">{t('adf.noRelated')}</div>}
            {some.map(k => <div key={k}><div className="wfp-sub">{t(`adf.res.${k}` as Key)}</div>{uses[k].map(u => row(k, u))}</div>)}
            <div className="small muted">{t('wfp.connectionsHint')}</div>
        </div>
    );
}

/** The heading of a right-hand pane with its close button. */
function PaneHead({ title, sub, onClose }: { title: string; sub?: string; onClose: () => void }) {
    const t = useT();
    return (
        <div className="np-head">
            <div className="np-title-wrap"><div className="np-title">{title}</div>{sub && <div className="np-sub" dir="ltr">{sub}</div>}</div>
            <button type="button" className="adf-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}><X size={16} /></button>
        </div>
    );
}

function PaneTabs<T extends string>({ label, tabs, tab, onTab }: { label: string; tabs: Array<{ id: T; label: string; count?: number; bad?: boolean }>; tab: T; onTab: (t: T) => void }) {
    return (
        <div className="cfg-tabs np-tabs" role="tablist" aria-label={label}>
            {tabs.map(x => <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} className={cx('cfg-tab', tab === x.id && 'on')} onClick={() => onTab(x.id)}>{x.label}{x.count ? <span className={cx('count', x.bad && 'err')}>{x.count}</span> : null}</button>)}
        </div>
    );
}

export function PropertiesPane({ s, readOnly, onClose, onOpen }: { s: SessionView; readOnly: boolean; onClose: () => void; onOpen: (n: string) => void }) {
    const t = useT();
    const id = useId();
    const pctx = usePanelCtx(s);
    const [tab, setTab] = useState<'general' | 'related'>('general');
    const def = definitionOf(s);
    return (
        <aside className="np" aria-label={t('adf.properties')}>
            <PaneHead title={t('adf.properties')} onClose={onClose} />
            <PaneTabs label={t('adf.properties')} tab={tab} onTab={setTab} tabs={[{ id: 'general', label: t('adf.tab.general') }, { id: 'related', label: t('adf.related') }]} />
            <div className="np-body" role="tabpanel">
                {tab === 'general' ? (
                    <div className="cfg-form stacked">
                        <Field id={id} label={t('p.name')} required info={t('adf.nameInfo')}><input id={id} className="p-editor p-input" value={s.settings.workflowName} readOnly dir="ltr" aria-label={t('p.name')} /></Field>
                        <DescriptionField pctx={pctx} value={typeof def.description === 'string' ? def.description : ''} onCommit={v => void act('editPipeline', { description: v })} />
                        <Annotations s={s} readOnly={readOnly} />
                    </div>
                ) : <Related s={s} onOpen={onOpen} />}
            </div>
        </aside>
    );
}

// ── Validation ──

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

function ErrorsList({ s, onOpen }: { s: SessionView; onOpen: (n: string) => void }) {
    const t = useT();
    if (!s.issues.length) { return <div className="banner ok small"><CheckCircle2 size={15} />{t('adf.validated')}</div>; }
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

export type CheckTab = 'errors' | 'fix';
/** "Pipeline validation output": the findings of the checks, and what still has to be filled in. */
export function ValidationPane({ s, tab, onTab, onClose, onOpen }: { s: SessionView; tab: CheckTab; onTab: (t: CheckTab) => void; onClose: () => void; onOpen: (n: string) => void }) {
    const t = useT();
    const errors = s.issues.some(i => i.severity === 'error');
    return (
        <aside className="np" aria-label={t('adf.validation')}>
            <PaneHead title={t('adf.validation')} sub={s.settings.workflowName || 'pipeline'} onClose={onClose} />
            <PaneTabs label={t('adf.validation')} tab={tab} onTab={onTab} tabs={[{ id: 'errors', label: t('wfp.errors'), count: s.issues.length, bad: errors }, { id: 'fix', label: t('fix.tab'), count: openItems(s).count }]} />
            <div className="np-body" role="tabpanel">{tab === 'fix' ? <FixAll s={s} onOpen={onOpen} /> : <ErrorsList s={s} onOpen={onOpen} />}</div>
        </aside>
    );
}

/** The pipeline.json on the canvas ("{}"); Edit opens the editor beside the recommendation. */
export function CodeView({ s, onEdit }: { s: SessionView; onEdit: () => void }) {
    const t = useT();
    const json = useMemo(() => JSON.stringify(s.workflowJson, null, 4), [s.workflowJson]);
    return (
        <div className="codeview">
            <div className="row" style={{ marginBottom: 8, gap: 8 }}>
                <span className="small muted" dir="auto">{t('code.desc')}</span>
                <div className="spacer" />
                <button className="btn sm" disabled={!!s.busy} onClick={() => { onEdit(); openWorkflowEditor(false); }}><Pencil size={12} />{t('wf.edit')}</button>
            </div>
            <JsonBlock text={json} tall />
        </div>
    );
}
