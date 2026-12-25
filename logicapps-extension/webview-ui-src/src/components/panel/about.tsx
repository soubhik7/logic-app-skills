/**
 * About and Code view tabs, after the designer's: the operation's connector, note, documentation
 * link and tags; how this builder made the step (tier, LLD and outline references, rationale);
 * and the step's JSON with line numbers, to copy or edit by hand.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink, Pencil } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { call } from '../../api';
import { highlightJson, safeHttps } from '../../util';
import type { Key } from '../../i18n';
import { BuiltByPill, TierPill } from '../common';
import { NodeEditor } from '../NodeEditor';
import { opInfo, type Obj } from './model';
import type { PanelCtx } from './fields';

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="about-row">
            <div className="about-label">{label}</div>
            <div className="about-value">{children}</div>
        </div>
    );
}

export function AboutTab({ pctx, s, name, type, def }: { pctx: PanelCtx; s: SessionView; name: string; type: string; def: Obj }) {
    const t = pctx.t;
    const info = opInfo(type, def);
    const connector = String(info.connector).startsWith('about.c.') ? t(info.connector as Key) : String(info.connector);
    const docs = info.docs ? safeHttps(info.docs) : undefined;
    const step = [...s.steps].reverse().find(x => x.name === name);
    const source = step ? (step.source === 'copilot-agent' ? t('insp.agent') : step.source === 'user' ? t('insp.user') : t('insp.builder')) : t('insp.skeleton');
    return (
        <div className="about">
            <Row label={t('about.connector')}><span dir="auto">{connector}</span></Row>
            <Row label={t('about.note')}>
                {info.note ? <span dir="auto">{t(info.note)}</span> : <span className="muted">{t('about.notAvailable')}</span>}
                {docs && (
                    <a className="about-link" href={docs} target="_blank" rel="noreferrer">
                        {t('about.learnMore')}<ExternalLink size={11} />
                    </a>
                )}
            </Row>
            <Row label={t('about.tags')}>
                {info.builtIn ? <span className="about-tag">{t('about.builtIn')}</span> : <span className="about-tag shared">{t('about.shared')}</span>}
            </Row>
            <div className="about-build">
                <div className="about-label">{t('about.build')}</div>
                <div className="small muted" dir="auto">
                    {step ? `${t('insp.step', { n: step.seq })} · ${source}${step.edited ? ` · ${t('insp.edited')}` : ''}` : source}
                </div>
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
        </div>
    );
}

/** The designer's Code view: the step's JSON, read-only, with line numbers; Edit JSON opens the hand editor. */
export function CodeTab({ pctx, s, name, json, onRenamed }: { pctx: PanelCtx; s: SessionView; name: string; json: unknown; onRenamed: (name: string) => void }) {
    const t = pctx.t;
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
                <button type="button" className="btn sm" disabled={pctx.readOnly} onClick={() => setEditing(true)}><Pencil size={12} />{t('edit.edit')}</button>
            </div>
            <div className="peek" dir="ltr" role="region" aria-label={t('panel.code')}>
                <pre className="peek-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
                <pre className="peek-code">{highlighted}</pre>
            </div>
        </div>
    );
}
