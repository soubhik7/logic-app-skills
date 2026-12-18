import { useState } from 'react';
import { BookMarked, Plus, RefreshCw, Trash2, Loader2, CheckCircle2, XCircle, AlertTriangle, KeyRound, Eye, EyeOff, FileText, ShieldAlert, Clock } from 'lucide-react';
import type { SessionView, GuidelineSourceView } from '@shared/types';
import { act, call, toast } from '../api';
import { cx, timeAgo } from '../util';
import { useT, type Key, type T } from '../i18n';

const PRIORITIES: GuidelineSourceView['priority'][] = ['must', 'high', 'normal', 'low'];
const PRIO_TONE: Record<GuidelineSourceView['priority'], string> = { must: 'err', high: 'warn', normal: '', low: '' };

function PrioritySelect({ value, onChange, t, id }: { value: GuidelineSourceView['priority']; onChange: (p: GuidelineSourceView['priority']) => void; t: T; id?: string }) {
    return (
        <select id={id} className="select" value={value} onChange={e => onChange(e.target.value as GuidelineSourceView['priority'])} title={t('gl.prioHint')} aria-label={t('gl.priority')}>
            {PRIORITIES.map(p => <option key={p} value={p}>{t(`gl.prio.${p}` as Key)}</option>)}
        </select>
    );
}

const KIND_KEY: Record<GuidelineSourceView['kind'], Key> = {
    confluence: 'gl.kind.confluence', githubWiki: 'gl.kind.githubWiki', github: 'gl.kind.github', adoWiki: 'gl.kind.adoWiki', web: 'gl.kind.web', file: 'gl.kind.file',
};

function Status({ s, t }: { s: GuidelineSourceView; t: T }) {
    if (s.status === 'ok') { return <span className="pill ok"><CheckCircle2 size={11} />{t('gl.ok')}</span>; }
    if (s.status === 'stale') { return <span className="pill warn"><AlertTriangle size={11} />{t('gl.stale')}</span>; }
    if (s.status === 'error') { return <span className="pill err"><XCircle size={11} />{t('gl.error')}</span>; }
    return <span className="pill"><Clock size={11} />{t('gl.pending')}</span>;
}

/** Credentials for one host: e-mail/user + API token (Basic) or a token alone (Bearer / Azure DevOps PAT). */
function CredentialForm({ host, onDone, t }: { host: string; onDone: () => void; t: T }) {
    const [user, setUser] = useState('');
    const [token, setToken] = useState('');
    const [show, setShow] = useState(false);
    const [busy, setBusy] = useState(false);
    const save = async () => {
        setBusy(true);
        try { await call('guidelinesSaveCredential', { host, user, token }); toast(t('gl.credSaved', { host }), 'info'); onDone(); }
        catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
    };
    return (
        <div className="gl-cred">
            <div className="small strong row" style={{ gap: 6 }}><KeyRound size={13} />{t('gl.credFor', { host })}</div>
            <div className="tiny muted" style={{ margin: '2px 0 8px' }}>{t('gl.credHelp')}</div>
            <div className="row wrap" style={{ gap: 8 }}>
                <input className="input mono" style={{ flex: '1 1 160px' }} placeholder={t('gl.credUser')} aria-label={t('gl.credUser')} value={user} onChange={e => setUser(e.target.value)} dir="ltr" autoComplete="off" />
                <div className="row" style={{ flex: '2 1 220px', gap: 4 }}>
                    <input className="input mono" type={show ? 'text' : 'password'} placeholder={t('gl.credToken')} aria-label={t('gl.credToken')} value={token} onChange={e => setToken(e.target.value)} dir="ltr" autoComplete="off" />
                    <button className="btn icon" title={show ? t('ai.hide') : t('ai.show')} onClick={() => setShow(!show)}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                </div>
                <button className="btn primary sm" disabled={busy || !token.trim()} onClick={() => void save()}>{busy ? <Loader2 size={13} className="spark" /> : <KeyRound size={13} />}{t('common.save')}</button>
            </div>
        </div>
    );
}

export function GuidelinesSettings({ s }: { s: SessionView }) {
    const t = useT();
    const g = s.guidelines;
    const [url, setUrl] = useState('');
    const [title, setTitle] = useState('');
    const [priority, setPriority] = useState<GuidelineSourceView['priority']>('normal');
    const [busy, setBusy] = useState(false);
    const [credHost, setCredHost] = useState<string | undefined>();
    const add = async () => {
        setBusy(true);
        try { await call('guidelinesAdd', { url, title, priority }); setUrl(''); setTitle(''); setPriority('normal'); void act('guidelinesRefresh'); }
        catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
    };
    return (
        <div>
            <h3>{t('gl.title')}</h3>
            <div className="muted small">{t('gl.desc')}</div>
            <div className="banner info small" style={{ margin: '12px 0' }}><BookMarked size={15} /><div>{t('gl.howUsed')}</div></div>
            {g.restricted && <div className="banner warn small" style={{ marginBottom: 12 }}><ShieldAlert size={15} /><div>{t('gl.restricted')}</div></div>}

            <label className="row small" style={{ gap: 8, marginBottom: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={g.enabled} onChange={e => void act('guidelinesEnable', { enabled: e.target.checked })} />
                {t('gl.enabled')}
            </label>

            <div className="card" style={{ background: 'var(--bg)', marginBottom: 14 }}>
                <div className="field">
                    <label className="label" htmlFor="gl-url">{t('gl.addLabel')}</label>
                    <input id="gl-url" className="input mono" placeholder="https://mycompany.atlassian.net/wiki/spaces/INT/pages/123456/Standards" value={url} onChange={e => setUrl(e.target.value)} dir="ltr" />
                    <div className="hint">{t('gl.addHint')}</div>
                    <div className="hint">{t('gl.prioHint')}</div>
                </div>
                <div className="row wrap" style={{ gap: 8 }}>
                    <input className="input" style={{ flex: '1 1 200px' }} placeholder={t('gl.titlePh')} aria-label={t('gl.titlePh')} value={title} onChange={e => setTitle(e.target.value)} />
                    <PrioritySelect value={priority} onChange={setPriority} t={t} />
                    <button className="btn primary" disabled={busy || !url.trim()} onClick={() => void add()}>{busy ? <Loader2 size={14} className="spark" /> : <Plus size={14} />}{t('gl.add')}</button>
                </div>
            </div>

            <div className="row" style={{ marginBottom: 8 }}>
                <span className="strong">{t('gl.pages', { n: g.sources.length })}</span>
                {g.totalChars > 0 && <span className="tiny muted">· {t('gl.totalChars', { n: g.totalChars.toLocaleString() })}</span>}
                <div className="spacer" />
                <button className="btn sm" disabled={g.refreshing || !g.sources.length} onClick={() => void act('guidelinesRefresh')}>{g.refreshing ? <Loader2 size={13} className="spark" /> : <RefreshCw size={13} />}{t('gl.refresh')}</button>
            </div>
            {g.sources.length === 0 && <div className="small muted">{t('gl.none')}</div>}
            {g.sources.map(src => (
                <div key={src.id} className={cx('act', 'gl-row')}>
                    <div className="act-head" style={{ cursor: 'default', flexWrap: 'wrap' }}>
                        <span className="pill tiny">{t(KIND_KEY[src.kind])}</span>
                        <span className="small strong ellipsis" style={{ flex: '1 1 160px' }} title={src.title}>{src.title}</span>
                        {src.priority !== 'normal' && <span className={cx('pill tiny', PRIO_TONE[src.priority])}>{t(`gl.prio.${src.priority}` as Key)}</span>}
                        <Status s={src} t={t} />
                        <PrioritySelect value={src.priority} onChange={p => void act('guidelinesSetPriority', { url: src.url, priority: p })} t={t} />
                        {src.status !== 'pending' && src.chars !== undefined && (
                            <button className="btn ghost icon" title={t('gl.open')} onClick={() => void call('openSkillFile', { file: `guidelines/${src.title}` }).catch((e: Error) => toast(e.message, 'error'))}><FileText size={13} /></button>
                        )}
                        {src.host && <button className={cx('btn ghost icon', src.hasCredential && 'on')} title={src.hasCredential ? t('gl.credStored', { host: src.host }) : t('gl.credAdd', { host: src.host })} onClick={() => setCredHost(credHost === src.host ? undefined : src.host)}><KeyRound size={13} /></button>}
                        <button className="btn ghost icon danger" title={t('gl.remove')} onClick={() => void act('guidelinesRemove', { url: src.url })}><Trash2 size={13} /></button>
                    </div>
                    <div className="act-body" style={{ borderTop: 'none', paddingTop: 0 }}>
                        <div className="tiny muted mono ellipsis" dir="ltr" title={src.url}>{src.url}</div>
                        {src.chars !== undefined && <div className="tiny muted">{t('gl.stats', { chars: src.chars.toLocaleString(), sections: src.sections ?? 0, pii: src.redactions ?? 0 })}{src.fetchedAt ? ` · ${timeAgo(src.fetchedAt)}` : ''}</div>}
                        {src.error && <div className="tiny" style={{ color: src.status === 'stale' ? 'var(--warn)' : 'var(--err)', marginTop: 2 }}>{src.error}</div>}
                        {credHost === src.host && src.host && (
                            <>
                                <CredentialForm host={src.host} t={t} onDone={() => setCredHost(undefined)} />
                                {src.hasCredential && <button className="btn ghost sm danger" style={{ marginTop: 6 }} onClick={() => { void act('guidelinesForgetCredential', { host: src.host }); setCredHost(undefined); }}><Trash2 size={12} />{t('gl.credForget')}</button>}
                            </>
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
}
