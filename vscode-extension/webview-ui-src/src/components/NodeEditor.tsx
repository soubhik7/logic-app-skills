/**
 * Hand editing of the workflow: one trigger/action (judges card, inspector), actions pasted into a
 * container (canvas slot), and the whole workflow.json (workflow.json tab). The host validates and
 * applies every change as one undoable step; corrections feed the learning loop.
 */
import { useEffect, useMemo, useState } from 'react';
import { Save, Trash2, X, Wand2, ClipboardPaste, RotateCcw, AlertCircle, CheckCircle2, Braces, Pencil, Gavel, Loader2, GitBranch } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act, call, toast } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { useUi, consumeWorkflowEditor } from '../ui';
import { JsonBlock } from './common';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function findNode(def: Obj, name: string): Obj | undefined {
    if (isObj(def.triggers) && isObj(def.triggers[name])) { return def.triggers[name] as Obj; }
    let found: Obj | undefined;
    const walk = (acts: unknown) => {
        if (found || !isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            if (n === name) { found = a; return; }
            walk(a.actions);
            if (isObj(a.else)) { walk(a.else.actions); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(a.default)) { walk(a.default.actions); }
        }
    };
    walk(def.actions);
    return found;
}

/** JSON.parse error with a line/column when the engine reports only a position. */
function jsonError(text: string, loose = false): string | undefined {
    if (!text.trim()) { return undefined; }
    try { JSON.parse(text); return undefined; } catch (e) {
        if (loose) { try { JSON.parse(`{${text.trim().replace(/,\s*$/, '')}}`); return undefined; } catch { /* report the first error */ } }
        const msg = (e as Error).message;
        const m = /position (\d+)/.exec(msg);
        if (!m || /line \d+/.test(msg)) { return msg; }
        const before = text.slice(0, Number(m[1]));
        return `${msg} (line ${before.split('\n').length}, column ${Number(m[1]) - before.lastIndexOf('\n')})`;
    }
}

async function clipboardText(): Promise<string> {
    try { return (await call<{ text: string }>('readClipboard')).text; } catch (e) { toast((e as Error).message, 'error'); return ''; }
}

function JsonArea({ value, onChange, onSubmit, tall, loose, label }: { value: string; onChange: (v: string) => void; onSubmit?: () => void; tall?: boolean; loose?: boolean; label: string }) {
    const t = useT();
    const err = useMemo(() => jsonError(value, loose), [value, loose]);
    return (
        <div>
            <textarea className={cx('textarea code', tall && 'tall', err && 'invalid')} value={value} spellCheck={false} dir="ltr" aria-label={label} aria-invalid={!!err}
                onChange={e => onChange(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !err) { e.preventDefault(); onSubmit?.(); } }} />
            <div className={cx('tiny json-status', err ? 'bad' : 'ok')} dir="ltr">
                {err ? <><AlertCircle size={11} />{err}</> : value.trim() ? <><CheckCircle2 size={11} />{t('edit.valid')}</> : null}
            </div>
        </div>
    );
}

function formatted(text: string, indent: number): string | undefined {
    try { return JSON.stringify(JSON.parse(text), null, indent); } catch { return undefined; }
}

/** Edits one trigger or action in place: its JSON and its name. */
export function NodeEditor({ s, name, onClose, onRenamed, showDelete = true }: { s: SessionView; name: string; onClose?: () => void; onRenamed?: (name: string) => void; showDelete?: boolean }) {
    const t = useT();
    const node = findNode(s.workflowJson.definition as Obj, name);
    const current = useMemo(() => (node ? JSON.stringify(node, null, 2) : ''), [node]);
    const [base, setBase] = useState(current);
    const [text, setText] = useState(current);
    const [newName, setNewName] = useState(name);
    const [saving, setSaving] = useState(false);
    const dirty = text !== base || newName.trim() !== name;
    const err = jsonError(text);

    useEffect(() => { setNewName(name); setBase(current); setText(current); }, [name]);
    // Follow changes made elsewhere (undo, an AI update) unless there are unsaved edits.
    useEffect(() => {
        if (!dirty) { setBase(current); setText(current); }
    }, [current]);

    if (!node) { return <div className="small muted">{t('insp.gone', { name })}</div>; }

    const save = async () => {
        if (!dirty || err || saving) { return; }
        setSaving(true);
        try {
            const target = newName.trim();
            const r = await call<{ name: string }>('editNode', { name, newName: target && target !== name ? target : undefined, definitionText: text });
            setBase(text);
            toast(t('edit.saved', { name: r.name }));
            if (r.name !== name) { onRenamed?.(r.name); }
        } catch (e) {
            toast((e as Error).message, 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="node-editor stack" style={{ gap: 8 }}>
            <label className="row small" style={{ gap: 8 }}>
                <span className="muted" style={{ flex: 'none' }}>{t('edit.name')}</span>
                <input className="input mono" value={newName} onChange={e => setNewName(e.target.value)} dir="ltr" aria-label={t('edit.name')} />
            </label>
            <JsonArea value={text} onChange={setText} onSubmit={() => void save()} label={`${name} JSON`} />
            <div className="tiny muted">{t('edit.hint')}</div>
            <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn sm ghost" onClick={() => { const f = formatted(text, 2); if (f) { setText(f); } }} disabled={!!err}><Wand2 size={12} />{t('edit.format')}</button>
                <button className="btn sm ghost" onClick={() => void clipboardText().then(v => { if (v.trim()) { setText(v); } })}><ClipboardPaste size={12} />{t('edit.paste')}</button>
                {dirty && <button className="btn sm ghost" onClick={() => { setText(base); setNewName(name); }}><RotateCcw size={12} />{t('edit.reset')}</button>}
                <div className="spacer" />
                {showDelete && <button className="btn sm danger" onClick={() => { void act('removeStep', { name }); onClose?.(); }}><Trash2 size={12} />{t('common.remove')}</button>}
                {onClose && <button className="btn sm ghost" onClick={onClose}><X size={12} />{t('common.close')}</button>}
                <button className="btn sm primary" disabled={!dirty || !!err || saving || !!s.busy} onClick={() => void save()}>
                    {saving ? <Loader2 size={12} className="spark" /> : <Save size={12} />}{t('edit.save')}
                </button>
            </div>
        </div>
    );
}

/** Dialog: paste actions (or the trigger, container "$trigger") as JSON into a container. */
export function AddJsonDialog({ s, container, onClose, onAdded }: { s: SessionView; container: string; onClose: () => void; onAdded?: (name: string) => void }) {
    const t = useT();
    const trigger = container === '$trigger';
    const where = trigger ? t('canvas.trigger') : s.containers.find(c => c.id === container)?.label ?? container;
    const [text, setText] = useState('');
    const [name, setName] = useState('');
    const [adding, setAdding] = useState(false);
    const bare = useMemo(() => { try { const v = JSON.parse(text) as unknown; return isObj(v) && typeof v.type === 'string'; } catch { return false; } }, [text]);
    const err = jsonError(text, true);
    const canAdd = !!text.trim() && !err && (!bare || !!name.trim()) && !adding && !s.busy;

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); } };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const add = async () => {
        if (!canAdd) { return; }
        setAdding(true);
        try {
            const r = await call<{ names: string[] }>('addNodes', { container, text, name: bare ? name.trim() : undefined });
            toast(t('edit.added', { names: r.names.join(', ') }));
            if (r.names[0]) { onAdded?.(r.names[0]); }
            onClose();
        } catch (e) {
            toast((e as Error).message, 'error');
        } finally {
            setAdding(false);
        }
    };

    return (
        <>
            <div className="drawer-backdrop" onClick={onClose} />
            <div className="dialog" role="dialog" aria-modal="true" aria-label={t('edit.addTitle')}>
                <div className="row" style={{ marginBottom: 6 }}>
                    <Braces size={16} style={{ color: 'var(--accent-text)' }} />
                    <span className="strong">{trigger ? t('canvas.addTriggerJson') : t('edit.addTitle')}</span>
                    <span className="small muted mono ellipsis" dir="ltr">{t('edit.addInto', { where })}</span>
                    <div className="spacer" />
                    <button className="btn ghost icon" onClick={onClose} aria-label={t('common.close')}><X size={14} /></button>
                </div>
                <div className="small muted" style={{ marginBottom: 8 }}>{trigger ? t('edit.addTriggerDesc') : t('edit.addDesc')}</div>
                <input className="input mono" placeholder={t('edit.namePh')} value={name} onChange={e => setName(e.target.value)} dir="ltr" aria-label={t('edit.name')} style={{ marginBottom: 8 }} disabled={!bare && !!text.trim()} />
                <JsonArea value={text} onChange={setText} onSubmit={() => void add()} loose label={t('edit.addTitle')} />
                <div className="row" style={{ marginTop: 8 }}>
                    <button className="btn sm ghost" onClick={() => void clipboardText().then(v => { if (v.trim()) { setText(v); } })}><ClipboardPaste size={12} />{t('edit.paste')}</button>
                    <div className="spacer" />
                    <button className="btn sm ghost" onClick={onClose}>{t('common.cancel')}</button>
                    <button className="btn sm primary" disabled={!canAdd} onClick={() => void add()}>{adding ? <Loader2 size={12} className="spark" /> : <Braces size={12} />}{t('edit.add')}</button>
                </div>
            </div>
        </>
    );
}

/** workflow.json tab: read-only view, or edit / paste the whole workflow and apply (and judge) it. */
export function WorkflowJsonEditor({ s }: { s: SessionView }) {
    const t = useT();
    const ui = useUi();
    const json = useMemo(() => JSON.stringify(s.workflowJson, null, 4), [s.workflowJson]);
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState(json);
    const [note, setNote] = useState('');
    const [applying, setApplying] = useState(false);
    const [learn, setLearn] = useState(false);
    const err = jsonError(text);
    const hub = s.learning.hub.configured;

    useEffect(() => { if (!editing) { setText(json); } }, [json, editing]);
    // "Paste corrected workflow" from the judges card.
    useEffect(() => {
        const req = ui.wfEditor;
        if (!req) { return; }
        consumeWorkflowEditor();
        setText(json);
        setEditing(true);
        if (req.paste) { void clipboardText().then(v => { if (v.trim()) { setText(v); } }); }
    }, [ui.wfEditor?.tick]);

    const apply = async (judge: boolean) => {
        if (err || applying || !text.trim()) { return; }
        setApplying(true);
        try {
            const wantLearn = learn && hub;
            const r = await call<{ changed: number; removed: number; added: number; shared: number; judging: boolean; learning?: boolean; learnSignals?: number }>(
                'replaceWorkflow', { text, note: note.trim() || undefined, judge, learn: wantLearn });
            toast([
                t('wf.applied', { changed: r.changed, removed: r.removed, added: r.added }),
                r.shared ? t('wf.shared', { n: r.shared }) : '',
                r.judging ? t('wf.judging') : '',
                r.learning ? t('wf.learning') : wantLearn ? t('wf.learnNothing') : '',
            ].filter(Boolean).join(' '));
            setEditing(false);
            setNote('');
            setLearn(false);
        } catch (e) {
            toast((e as Error).message, 'error');
        } finally {
            setApplying(false);
        }
    };

    if (!editing) {
        return (
            <div>
                <div className="row wrap" style={{ marginBottom: 8, gap: 6 }}>
                    <div className="spacer" />
                    <button className="btn sm" disabled={!!s.busy} onClick={() => { setText(json); setEditing(true); }}><Pencil size={12} />{t('wf.edit')}</button>
                    <button className="btn sm" disabled={!!s.busy} onClick={() => { setText(json); setEditing(true); void clipboardText().then(v => { if (v.trim()) { setText(v); } }); }}><ClipboardPaste size={12} />{t('wf.pasteCorrected')}</button>
                </div>
                <JsonBlock text={json} tall />
            </div>
        );
    }
    const judgeable = s.ai.ready && s.skills.ok && !s.learning.judging;
    return (
        <div className="stack" style={{ gap: 8 }}>
            <div className="small muted">{t('wf.desc')}</div>
            <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn sm ghost" onClick={() => void clipboardText().then(v => { if (v.trim()) { setText(v); } })}><ClipboardPaste size={12} />{t('edit.paste')}</button>
                <button className="btn sm ghost" disabled={!!err} onClick={() => { const f = formatted(text, 4); if (f) { setText(f); } }}><Wand2 size={12} />{t('edit.format')}</button>
                {text !== json && <button className="btn sm ghost" onClick={() => setText(json)}><RotateCcw size={12} />{t('edit.reset')}</button>}
            </div>
            <JsonArea value={text} onChange={setText} onSubmit={() => void apply(false)} tall label="workflow.json" />
            <input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder={t('wf.note')} dir="auto" aria-label={t('wf.note')} maxLength={500} />
            <label className="row small wf-learn" style={{ gap: 8, alignItems: 'flex-start', cursor: hub ? 'pointer' : 'not-allowed' }} title={hub ? undefined : t('wf.learnNoHub')}>
                <input type="checkbox" checked={learn && hub} disabled={!hub || s.learning.agent.running || !!s.learning.fromWorkflow?.running} onChange={e => setLearn(e.target.checked)} style={{ marginTop: 2 }} />
                <span style={{ minWidth: 0 }}>
                    <span className="strong" dir="auto"><GitBranch size={12} style={{ verticalAlign: '-2px', marginInlineEnd: 4 }} />{t('wf.learn')}</span>
                    <span className="hint" style={{ display: 'block', marginTop: 2 }} dir="auto">{hub ? t('wf.learnHint') : t('wf.learnNoHub')}</span>
                </span>
            </label>
            <div className="row" style={{ gap: 6 }}>
                <div className="spacer" />
                <button className="btn sm ghost" onClick={() => { setEditing(false); setNote(''); setLearn(false); }}>{t('common.cancel')}</button>
                <button className="btn sm" disabled={!!err || applying || !!s.busy || text === json} onClick={() => void apply(false)}><Save size={12} />{t('wf.apply')}</button>
                <button className="btn sm primary" disabled={!!err || applying || !!s.busy || text === json || !judgeable} onClick={() => void apply(true)}>
                    {applying ? <Loader2 size={12} className="spark" /> : <Gavel size={12} />}{t('wf.applyJudge')}
                </button>
            </div>
        </div>
    );
}
