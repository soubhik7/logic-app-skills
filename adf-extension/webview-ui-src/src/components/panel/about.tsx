/**
 * How this builder made an activity (tier, LLD and outline references, rationale, open values), and the
 * activity's JSON with line numbers, to copy or edit by hand.
 */
import { useMemo, useState } from 'react';
import { Check, Copy, Pencil } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { call } from '../../api';
import { useT } from '../../i18n';
import { highlightJson } from '../../util';
import { BuiltByPill, TierPill } from '../common';
import { NodeEditor } from '../NodeEditor';

export function BuildDetails({ s, name }: { s: SessionView; name: string }) {
    const t = useT();
    const step = [...s.steps].reverse().find(x => x.name === name);
    const source = step ? (step.source === 'copilot-agent' ? t('insp.agent') : step.source === 'user' ? t('insp.user') : t('insp.builder')) : t('insp.skeleton');
    return (
        <div className="stack" style={{ gap: 8 }}>
            <div className="small muted" dir="auto">{step ? `${t('insp.step', { n: step.seq })} · ${source}${step.edited ? ` · ${t('insp.edited')}` : ''}` : source}</div>
            {step && (
                <div className="row wrap" style={{ gap: 6 }}>
                    <TierPill tier={step.tier} grounded={!!step.tier} catalogId={step.catalogId} />
                    {step.builtBy && <BuiltByPill by={step.builtBy} />}
                    {step.lldRef && <span className="pill">{t('rec.lld', { ref: step.lldRef })}</span>}
                    {step.stepRef && <span className="pill">{t('rec.outlineRef', { ref: step.stepRef })}</span>}
                </div>
            )}
            {step?.rationale && <div className="rec-why" style={{ margin: 0 }} dir="auto">{step.rationale}</div>}
            {!!step?.todos.length && (
                <div className="small">
                    <div className="strong">{t('rec.todo', { n: step.todos.length })}</div>
                    <ul className="about-list">{step.todos.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul>
                </div>
            )}
            {!!step?.assumptions.length && (
                <div className="small">
                    <div className="strong">{t('rec.assumed')}</div>
                    <ul className="about-list">{step.assumptions.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul>
                </div>
            )}
        </div>
    );
}

/** An activity's JSON, read-only, with line numbers; Edit JSON opens the hand editor. */
export function CodeTab({ s, name, json, readOnly, onRenamed }: { s: SessionView; name: string; json: unknown; readOnly: boolean; onRenamed: (name: string) => void }) {
    const t = useT();
    const text = useMemo(() => JSON.stringify(json, null, 2), [json]);
    const lines = useMemo(() => text.split('\n').length, [text]);
    const highlighted = useMemo(() => highlightJson(text), [text]);
    const [editing, setEditing] = useState(false);
    const [copied, setCopied] = useState(false);
    if (editing) {
        return <NodeEditor s={s} name={name} showDelete={false} onClose={() => setEditing(false)} onRenamed={n => { onRenamed(n); }} />;
    }
    return (
        <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 6 }}>
                <div className="spacer" />
                <button type="button" className="btn sm ghost" onClick={() => { void call('copy', { text }); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
                    {copied ? <Check size={12} /> : <Copy size={12} />}{t('common.copy')}
                </button>
                <button type="button" className="btn sm" disabled={readOnly} onClick={() => setEditing(true)}><Pencil size={12} />{t('edit.edit')}</button>
            </div>
            <div className="peek" dir="ltr" role="region" aria-label={t('panel.code')}>
                <pre className="peek-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
                <pre className="peek-code">{highlighted}</pre>
            </div>
        </div>
    );
}
