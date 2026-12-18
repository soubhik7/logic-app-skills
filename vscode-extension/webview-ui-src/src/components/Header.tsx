import { Sparkles, BookOpen, RefreshCw, FilePlus2, Settings, Palette, Lock, GraduationCap, Coins } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { openSettings, openSkills, openTokens } from '../ui';
import { ProviderMark } from './common';
import { compact, usd } from '../format';

export function Header({ s }: { s: SessionView }) {
    const t = useT();
    const sk = s.skills;
    const u = s.skillUsage;
    const running = u.activities.find(a => a.id === u.runningId);
    const ai = s.ai;
    const providerLabel = ai.providers.find(p => p.id === ai.provider)?.label ?? ai.provider;
    const tok = s.tokenUsage;
    const tokRunning = tok.calls.find(c => c.id === tok.runningId);
    const tokTotal = tok.totals.inputTokens + tok.totals.outputTokens;
    const all = tok.history?.allTime;
    const seen = u.seen;
    const skillVars = { version: sk.version, seen: seen.skills.length, skills: sk.skillCount, seenEntries: seen.entries, entries: sk.entryCount, read: seen.readSkills, readEntries: seen.readEntries };
    return (
        <header className="header">
            <div className="logo"><Sparkles size={18} /></div>
            <div style={{ minWidth: 0 }}>
                <div className="brand-title">{t('brand.title')}</div>
                <div className="brand-sub">{t('brand.sub')}</div>
            </div>
            <div className="spacer" />

            <button className={cx('chip-btn', sk.ok ? 'ok' : 'bad')} onClick={() => (sk.ok ? openSkills() : void act('selectSkillsFolder'))} title={sk.ok ? `${t('header.skillsLiveTitle', skillVars)}\n${sk.root}` : sk.error}>
                {running ? <span className="live-dot" /> : <span className={cx('dot', sk.ok ? 'ok' : 'bad')} />}
                <BookOpen size={13} />
                {sk.ok ? <><span className="chip-more">{t('header.skillsLive', skillVars)}</span><span className="chip-less mono">{seen.skills.length}/{sk.skillCount}</span></> : t('header.skillsMissing')}
                {sk.ok && sk.source === 'bundled' && <span className="muted chip-more">({t('header.skillsBundled')})</span>}
                {sk.ok && sk.source === 'managed' && <span className="pill accent" title={t('header.managedTitle')}><Lock size={10} /><span className="chip-more">{t('header.managed')}</span></span>}
                {s.learning.agent.running && <span className="pill warn"><GraduationCap size={10} />{t('header.learning')}</span>}
                {running && <span className="pill accent" style={{ marginInlineStart: 2 }}>{t('header.reading', { n: running.uses.length })}</span>}
            </button>

            <button className="chip-btn tok-chip" onClick={openTokens} title={all ? `${t('header.tokensTitle')}\n${t('header.tokensAll', { n: compact(all.inputTokens + all.outputTokens), usd: usd(all.costUsd), count: tok.history!.sessions.length })}` : t('header.tokensTitle')}>
                {tokRunning ? <span className="live-dot" /> : <Coins size={13} />}
                <span>{tokRunning ? `≈${compact(tokRunning.inputTokens)}` : t('header.tokens', { n: compact(tokTotal) })}</span>
                {tok.totals.costUsd > 0 && <span className="muted chip-more">· {usd(tok.totals.costUsd)}</span>}
            </button>

            <div className="ai-chip" title={ai.ready ? `${providerLabel} · ${ai.modelLabel}` : ai.reason}>
                <span className={cx('dot', ai.ready ? 'ok' : 'bad')} />
                <button className="btn ghost sm" style={{ padding: '2px 4px', gap: 6 }} onClick={() => openSettings('ai')} title={t('header.aiTitle')}>
                    <ProviderMark id={ai.provider} />
                    <span className="strong provider-name">{providerLabel}</span>
                </button>
                {ai.ready && ai.models.length > 0 ? (
                    <select className="select" value={ai.model} onChange={e => void act('aiSelect', { provider: ai.provider, model: e.target.value })} aria-label={t('ai.model')}>
                        {!ai.models.some(m => m.id === ai.model) && ai.model && <option value={ai.model}>{ai.modelLabel}</option>}
                        {ai.models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                ) : ai.ready ? (
                    <span className="small muted" style={{ paddingInlineEnd: 8 }}>{ai.modelLabel}</span>
                ) : (
                    <button className="btn sm" style={{ color: 'var(--err)' }} onClick={() => openSettings('ai')}>{t('header.aiNotReady')}</button>
                )}
            </div>

            <button className="btn ghost icon" title={t('header.refresh')} onClick={() => { void act('reloadSkills'); void act('init'); }}><RefreshCw size={14} /></button>
            <button className="btn ghost icon" title={t('header.theme')} onClick={() => openSettings('appearance')}><Palette size={15} /></button>
            <button className="btn ghost icon" title={t('header.settings')} onClick={() => openSettings()}><Settings size={15} /></button>
            {/* The host asks for confirmation (webviews cannot show window.confirm). */}
            <button className="btn ghost sm" title={t('header.newTitle')} onClick={() => void act('newSession')}><FilePlus2 size={14} /><span className="label-md">{t('header.new')}</span></button>
        </header>
    );
}
