import { useState } from 'react';
import { FileText, FolderOpen, ClipboardPaste, FileCode2, ShieldCheck, Trash2, ChevronDown, ChevronRight, Sparkles, ArrowRight, Square, Info, Loader2, Plug, EyeOff, Paperclip, Zap, Image as ImageIcon } from 'lucide-react';
import type { SessionView, DocView, ProfileChoice } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { openSettings } from '../ui';
import { Toggle, ProviderMark, ResumeBuild, LldChangeBanner, CatalogDriftBanner, Collapsible, InfoTip, Elapsed } from './common';

/** "Auto" plus every profile the loaded skills define — the extension has no profile of its own. */
function profileChoices(s: SessionView): Array<{ id: ProfileChoice; summary: string; tip?: string }> {
    return [
        { id: 'auto', summary: '' },
        ...(s.skills.profiles ?? []).map(p => ({
            id: p.id, summary: p.summary,
            tip: Object.entries(p.aspects).map(([k, v]) => `${k}: ${v}`).join('\n'),
        })),
    ];
}

/** Hide a word the detector missed: it becomes a sensitive term for every document and prompt. */
function HideWord() {
    const t = useT();
    const [term, setTerm] = useState('');
    const hide = async () => {
        if (term.trim().length >= 2 && await act('privacyHideTerm', { term: term.trim() })) { setTerm(''); }
    };
    return (
        <div className="stack" style={{ marginTop: 8 }}>
            <div className="row" style={{ gap: 6 }}>
                <input className="input" placeholder={t('doc.hidePh')} value={term} onChange={e => setTerm(e.target.value)} title={t('doc.hideHint')}
                    onKeyDown={e => { if (e.key === 'Enter') { void hide(); } }} dir="auto" aria-label={t('doc.hidePh')} />
                <button className="btn sm" disabled={term.trim().length < 2} onClick={() => void hide()}><EyeOff size={13} />{t('doc.hide')}</button>
            </div>
        </div>
    );
}

function DocRow({ d }: { d: DocView }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const lld = d.role === 'lld';
    return (
        <div>
            <div className="doc">
                <div className={cx('doc-icon', !lld && 'sup')}>{lld ? <FileText size={16} /> : <FileCode2 size={16} />}</div>
                <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                        <span className="strong ellipsis" title={d.name} dir="ltr">{d.name}</span>
                        <button className={cx('pill', lld && 'accent')} style={{ cursor: 'pointer' }} title={t('doc.roleTitle')}
                            onClick={() => void act('setDocumentRole', { id: d.id, role: lld ? 'supporting' : 'lld' })}>{lld ? t('doc.lld') : t('doc.supporting')}</button>
                        {d.source && d.source !== 'text' && <span className="pill">{d.source}</span>}
                        {d.aiLabel && <span className="pill" title={t('doc.aiLabelTitle', { label: d.aiLabel })}>{d.aiLabel.replace(/\s*\(.*$/, '')}</span>}
                        {d.sampleFor && <span className="pill accent"><Paperclip size={11} />{t('doc.sampleFor', { c: d.sampleFor })}</span>}
                    </div>
                    {d.notes && d.notes.length > 0 && (
                        <div className="small muted" style={{ marginTop: 2 }} title={t('doc.notesTitle')}>
                            {d.notes.map((n, i) => <div key={i} className="row" style={{ gap: 4 }}><ImageIcon size={11} />{n}</div>)}
                        </div>
                    )}
                    <div className="row small muted" style={{ gap: 10, marginTop: 2 }}>
                        <span>{t('doc.chars', { n: d.chars.toLocaleString() })}</span>
                        {d.redactedTotal > 0
                            ? <span className="row" style={{ gap: 4, color: 'var(--ok)' }} title={Object.entries(d.redactions).map(([k, v]) => `${k}: ${v}`).join(', ')}><ShieldCheck size={13} />{t('doc.redacted', { n: d.redactedTotal })}</span>
                            : <span className="row" style={{ gap: 4 }}><ShieldCheck size={13} />{t('doc.noPii')}</span>}
                        <button className="btn ghost sm" onClick={() => setOpen(!open)}>{open ? <ChevronDown size={13} /> : <ChevronRight size={13} className="flip-rtl" />}{t('doc.preview')}</button>
                    </div>
                </div>
                <button className="btn ghost icon danger" title={t('doc.remove')} onClick={() => void act('removeDocument', { id: d.id })}><Trash2 size={14} /></button>
            </div>
            {open && <div className="preview" dir="auto">{d.preview}{d.chars > d.preview.length ? '\n…' : ''}</div>}
            {open && <HideWord />}
        </div>
    );
}

export function SetupView({ s }: { s: SessionView }) {
    const t = useT();
    const [paste, setPaste] = useState(false);
    const [pasteText, setPasteText] = useState('');
    const [pasteName, setPasteName] = useState('');
    const hasLld = s.documents.some(d => d.role === 'lld');
    const analyzing = s.busy?.kind === 'analyze';
    const ready = hasLld && s.skills.ok && s.ai.ready;
    const engine = s.ai.providers.find(p => p.id === s.ai.provider)?.label ?? 'AI';

    return (
        <div className="page">
            <ResumeBuild s={s} />
            <LldChangeBanner s={s} />
            <CatalogDriftBanner s={s} />
            <div className="page-head">
                <h2>{t('setup.title')}</h2>
                <InfoTip text={t('setup.intro', { engine })} size={15} />
            </div>

            {!s.ai.ready && (
                <div className="banner warn" style={{ marginBottom: 14 }}>
                    <ProviderMark id={s.ai.provider} />
                    <div style={{ flex: 1 }}><b>{t('setup.aiNotReady')}</b> {s.ai.reason}</div>
                    <button className="btn sm" onClick={() => openSettings('ai')}><Plug size={13} />{t('setup.openAi')}</button>
                </div>
            )}
            {!s.skills.ok && (
                <div className="banner err" style={{ marginBottom: 14 }}><Info size={16} /><div><b>{t('setup.skillsMissing')}</b> {s.skills.error} <button className="btn sm" style={{ marginInlineStart: 8 }} onClick={() => void act('selectSkillsFolder')}>{t('setup.selectSkills')}</button></div></div>
            )}

            <div className="grid-2">
                <Collapsible id="setup.docs" card sub={t('setup.docsSub')} title={<span className="card-title"><span className="badge-num">1</span>{t('setup.docsTitle')}</span>}>

                    <div className="drop" title={`${t('setup.formats')}\n\n${t('setup.picturesHint')}`}>
                        <FileText size={24} style={{ color: 'var(--accent-text)' }} />
                        <div className="big">{hasLld ? t('setup.addMore') : t('setup.addLld')}</div>
                        <div className="row wrap" style={{ justifyContent: 'center', marginTop: 10 }}>
                            <button className="btn primary" onClick={() => void act('pickDocuments', { role: hasLld ? 'supporting' : 'lld' })}><FolderOpen size={15} />{hasLld ? t('setup.addDocs') : t('setup.chooseLld')}</button>
                            <button className="btn" onClick={() => setPaste(!paste)}><ClipboardPaste size={15} />{t('setup.paste')}</button>
                        </div>
                    </div>

                    {paste && (
                        <div className="stack" style={{ marginTop: 12 }}>
                            <input className="input" placeholder={t('setup.pasteName')} value={pasteName} onChange={e => setPasteName(e.target.value)} />
                            <textarea className="textarea" rows={7} placeholder={t('setup.pastePh')} value={pasteText} onChange={e => setPasteText(e.target.value)} dir="auto" />
                            <div className="row">
                                <div className="spacer" />
                                <button className="btn ghost" onClick={() => setPaste(false)}>{t('common.cancel')}</button>
                                <button className="btn primary" disabled={!pasteText.trim()} onClick={async () => {
                                    if (await act('addPasted', { name: pasteName || 'Pasted LLD', text: pasteText })) { setPaste(false); setPasteText(''); setPasteName(''); }
                                }}>{t('common.add')}</button>
                            </div>
                        </div>
                    )}

                    {s.busy?.kind === 'describe' && (
                        <div className="banner info small" style={{ marginTop: 12 }}>
                            <Loader2 size={15} className="spark" />
                            <div style={{ flex: 1 }}><b>{t('busy.describe')}</b> {s.busy.text}</div>
                            <button className="btn sm" onClick={() => void act('cancel')}><Square size={12} />{t('common.stop')}</button>
                        </div>
                    )}

                    {s.documents.length > 0 && <div className="stack" style={{ marginTop: 14 }}>{s.documents.map(d => <DocRow key={d.id} d={d} />)}</div>}

                    <div className="privacy-note" title={t('setup.pii')}><ShieldCheck size={13} />{t('setup.piiShort')}</div>
                </Collapsible>

                <Collapsible id="setup.settings" card sub={t('setup.settingsSub')} title={<span className="card-title"><span className="badge-num">2</span>{t('setup.settingsTitle')}</span>}>

                    <div className="field">
                        <span className="label">{t('setup.profile')}</span>
                        <div className="segmented">
                            {profileChoices(s).map(p => (
                                <button key={p.id} className={cx('seg', s.settings.profile === p.id && 'on')}
                                    title={[p.id === 'auto' ? t('profile.autoDesc') : p.summary, p.tip].filter(Boolean).join('\n\n')} onClick={() => void act('updateSettings', { profile: p.id })}>
                                    <div className="t">{p.id === 'auto' ? t('profile.auto') : t('outline.profile', { p: p.id })}</div>
                                </button>
                            ))}
                        </div>
                        {!s.skills.profiles?.length && <div className="hint">{t('profile.none')}</div>}
                    </div>
                    <div className="field">
                        <span className="label">{t('setup.buildMode')}</span>
                        <div className="segmented">
                            {(['step', 'auto'] as const).map(m => (
                                <button key={m} className={cx('seg', (s.settings.buildMode ?? 'step') === m && 'on')} title={t(m === 'auto' ? 'mode.autoDesc' : 'mode.stepDesc')} onClick={() => void act('updateSettings', { buildMode: m })}>
                                    <div className="t">{m === 'auto' ? <><Zap size={12} style={{ marginInlineEnd: 4 }} />{t('mode.auto')}</> : t('mode.step')}</div>
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="row fields-2">
                        <div className="field">
                            <label className="label" htmlFor="proj">{t('setup.project')}</label>
                            <input id="proj" className="input" defaultValue={s.settings.projectName} onBlur={e => void act('updateSettings', { projectName: e.target.value })} dir="ltr" title="src/<project>/<workflow>/workflow.json" />
                        </div>
                        <div className="field">
                            <label className="label" htmlFor="wf">{t('setup.workflow')}</label>
                            <input id="wf" className="input" placeholder={t('setup.workflowPh')} defaultValue={s.settings.workflowName} key={s.settings.workflowName} onBlur={e => void act('updateSettings', { workflowName: e.target.value })} dir="ltr" title="wf-<Source>to<Target>-<Entity>" />
                        </div>
                    </div>
                    <Toggle on={s.settings.useSkeleton} onChange={v => void act('updateSettings', { useSkeleton: v })} title={t('setup.skeleton')} desc={t('setup.skeletonDesc')} />
                    <Toggle on={s.settings.autoAdvance} onChange={v => void act('updateSettings', { autoAdvance: v })} title={t('setup.auto')} desc={t('setup.autoDesc')} />
                </Collapsible>
            </div>

            <div className={cx('card elevated action-bar', analyzing && 'analyzing')}>
                {analyzing && (
                    <div className="analysis-progress-track">
                        <div className="analysis-progress-bar" />
                    </div>
                )}
                <div className="action-bar-text">
                    <div className="row" style={{ gap: 6 }}>
                        <span className="strong">{analyzing ? t('busy.analyze') : t('setup.ready')}</span>
                        {analyzing && s.busy && <Elapsed since={s.busy.startedAt} now={s.now} />}
                        {!analyzing && <InfoTip text={t('setup.readyDesc')} />}
                    </div>
                    {analyzing && <div className="small muted ellipsis">{s.busy?.text ?? t('setup.analyzingDesc')}</div>}
                </div>
                {analyzing ? (
                    <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                        <div className="pulse-indicator" title={t('busy.analyze')}>
                            <span className="pulse-dot" />
                            <Sparkles size={16} className="sparkle-pulse" />
                        </div>
                        <button className="btn" onClick={() => void act('cancel')}><Square size={13} />{t('common.stop')}</button>
                    </div>
                ) : (
                    <>
                        {s.canResumeBuild && <button className="btn primary lg" onClick={() => void act('backToBuild')}>{t('nav.resume')}<ArrowRight size={14} className="flip-rtl" /></button>}
                        <button className="btn ghost" disabled={!s.skills.ok} onClick={() => void act('startBuilding', { index: -1 })} title={s.canResumeBuild ? t('nav.startOverTitle') : t('setup.skipTitle')}>{t('setup.skip')}<ArrowRight size={14} className="flip-rtl" /></button>
                        <button className={s.canResumeBuild ? 'btn lg' : 'btn primary lg'} disabled={!ready} onClick={() => void act('analyze')}><Sparkles size={17} />{t('setup.analyze', { engine })}</button>
                    </>
                )}
            </div>
            {s.lastError && <div className="banner err" style={{ marginTop: 12 }}><Info size={16} /><div>{s.lastError}</div></div>}
        </div>
    );
}
