import { BookOpen, ChevronRight, RefreshCw, FilePlus2, Settings, Palette, Lock, GraduationCap, Coins, Search } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { openSettings, openSkills, openTokens, requestSearch, useUi } from '../ui';
import { ProviderMark } from './common';
import { compact, usd } from '../format';
import { useRef } from 'react';
import { CountUp } from './Motion';
import { useOnChange, wiggle } from '../motion';

/** The top bar: where you are (product ▸ factory), the search box in the middle, and the tools at the end. */
export function Header({ s }: { s: SessionView }) {
    const t = useT();
    const ui = useUi();
    const authoring = s.phase === 'build' && !ui.settingsOpen && !ui.replayId;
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
    // A newly used skill rings the book icon, like a notification bell.
    const skillsChip = useRef<HTMLButtonElement>(null);
    useOnChange(seen.skills.length, (a, b) => { if (b > a) { wiggle(skillsChip.current?.querySelector('.ico-book')); } });
    const skillVars = { version: sk.version, seen: seen.skills.length, skills: sk.skillCount, seenEntries: seen.entries, entries: sk.entryCount, read: seen.readSkills, readEntries: seen.readEntries };
    return (
        <header className="header">
            <div className="brand-title" title={t('brand.sub')}>{t('brand.title')}</div>
            <div className="brand-path" dir="ltr"><span>Data Factory</span>{s.settings.projectName && <><ChevronRight size={13} aria-hidden="true" /><span className="ellipsis">{s.settings.projectName}</span></>}</div>
            <button type="button" className="head-search" disabled={!authoring} onClick={requestSearch} title={t(authoring ? 'search.title' : 'adf.searchLater')}><Search size={14} /><span>{t('canvas.search')}</span></button>

            <button ref={skillsChip} className={cx('chip-btn', sk.ok ? 'ok' : 'bad')} onClick={() => (sk.ok ? openSkills() : void act('selectSkillsFolder'))} title={sk.ok ? `${t('header.skillsLiveTitle', skillVars)}\n${sk.root}` : sk.error}>
                {running ? <span className="live-dot" /> : <span className={cx('dot', sk.ok ? 'ok' : 'bad')} />}
                <span className="ico-book" style={{ display: 'inline-flex' }}><BookOpen size={13} /></span>
                {sk.ok ? <span className="mono"><CountUp value={seen.skills.length} />/{sk.skillCount}</span> : t('header.skillsMissing')}
                {sk.ok && sk.source === 'managed' && <span title={t('header.managedTitle')} style={{ display: 'inline-flex' }}><Lock size={11} /></span>}
                {s.learning.agent.running && <span className="pill warn" title={t('header.learning')}><GraduationCap size={10} /></span>}
                {running && <span className="pill accent" style={{ marginInlineStart: 2 }}>{running.uses.length}</span>}
            </button>

            <button className="chip-btn tok-chip" onClick={openTokens} title={all ? `${t('header.tokensTitle')}\n${t('header.tokensAll', { n: compact(all.inputTokens + all.outputTokens), usd: usd(all.costUsd), count: tok.history!.sessions.length })}` : t('header.tokensTitle')}>
                {tokRunning ? <span className="live-dot" /> : <Coins size={13} />}
                <span>{tokRunning ? `≈${compact(tokRunning.inputTokens)}` : <CountUp value={tokTotal} format={n => compact(Math.round(n))} />}</span>
            </button>

            <div className="ai-chip" title={ai.ready ? `${providerLabel} · ${ai.modelLabel}` : ai.reason}>
                <span className={cx('dot', ai.ready ? 'ok' : 'bad')} />
                <button className="btn ghost sm" style={{ padding: '2px 4px', gap: 6 }} onClick={() => openSettings('ai')} title={`${providerLabel} — ${t('header.aiTitle')}`}>
                    <ProviderMark id={ai.provider} />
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
            <button className="btn ghost icon" title={t('header.newTitle')} onClick={() => void act('newSession')}><FilePlus2 size={15} /></button>
        </header>
    );
}
