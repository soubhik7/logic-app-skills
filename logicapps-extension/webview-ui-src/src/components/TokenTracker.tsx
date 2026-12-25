import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Gauge, Trash2, ChevronDown, ChevronRight, Loader2, CheckCircle2, AlertCircle, CircleSlash, Activity, Layers, Recycle, TrendingUp, AlertTriangle, Coins, History } from 'lucide-react';
import type { SessionView, TokenCallView, TokenForecastView, TokenHistoryView, TokenSectionView, TokenTotalsView, TokenUsageView } from '@shared/types';
import { act } from '../api';
import { cx, timeAgo } from '../util';
import { useT, type Key, type T } from '../i18n';
import { en } from '../i18n/en';
import { closeTokens, openReplay } from '../ui';
import { compact, usd, usdSaved, usdSpent, rate } from '../format';
import { Collapsible } from './common';
import { CountUp, Drawer, HeroStat, Reveal, SlidePill } from './Motion';

function requests(t: T, n: number): string {
    return n === 1 ? t('tok.requestOne') : t('tok.requests', { n });
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);

/** Only some engines report their prompt cache (Claude, Gemini); for the rest "0% from cache" would be a guess. */
function cacheReported(u: TokenUsageView): boolean {
    return u.totals.cacheReadTokens > 0 || u.calls.some(c => c.source === 'provider' && !c.fromCache && c.provider !== 'copilot');
}

/** "≈329K tokens · $0.41 saved", or only the tokens when no saving was priced (never "$0 saved"). */
function savedLine(t: T, x: TokenTotalsView): string {
    const dollars = usdSaved(x.savedUsd, x.unpricedHits);
    return dollars ? t('tok.localSaved', { tokens: compact(x.savedTokens), usd: dollars }) : t('tok.localSavedTokens', { tokens: compact(x.savedTokens) });
}

/** Under the cost: "+ n unpriced calls" next to a partial amount, "n calls without a price" when nothing was priced. */
function unpricedLine(t: T, x: TokenTotalsView): string | undefined {
    if (!x.unpricedCalls) { return undefined; }
    return x.costUsd > 0 ? t('tok.unpriced', { n: x.unpricedCalls }) : t('tok.unpricedAll', { n: x.unpricedCalls });
}

/** A prompt with no section headers (or, in older records, its one unnamed section) cannot be split. */
const unsplit = (s: TokenSectionView) => s.id === 'whole' || (s.id === 'other' && s.title === 'Prompt');

/**
 * Prompt sections fold into seven categories, always in this order and always this color
 * (color follows the category, never its rank) — palette slots 1–7, validated for both modes in this order.
 */
const CATEGORIES: Array<{ id: string; slot: number; sections: string[] }> = [
    { id: 'rules', slot: 1, sections: ['core', 'governance', 'intake', 'decisionTables', 'profile', 'task', 'output', 'language', 'instruction'] },
    { id: 'skills', slot: 2, sections: ['routedSkills', 'stepSkills'] },
    { id: 'guidelines', slot: 7, sections: ['guidelines', 'guidelineMap', 'stepGuidelines'] },
    { id: 'catalog', slot: 3, sections: ['catalogIndex', 'catalogShapes'] },
    { id: 'lld', slot: 4, sections: ['documents', 'lldDigest', 'lldMap', 'lldSections'] },
    { id: 'state', slot: 5, sections: ['outline', 'questions', 'decisions', 'containers', 'workflowJson'] },
    { id: 'other', slot: 6, sections: ['feedback', 'other'] },
];
function categoryOf(sectionId: string): number {
    const i = CATEGORIES.findIndex(c => c.sections.includes(sectionId));
    return i < 0 ? CATEGORIES.length - 1 : i;
}
const swatch = (i: number) => `var(--tok-${CATEGORIES[i].slot})`;

function sectionName(t: T, s: TokenSectionView): string {
    const k = `tok.sec.${s.id}`;
    return k in en ? t(k as Key) : s.title;
}

function StatusIcon({ status }: { status: TokenCallView['status'] }) {
    if (status === 'running') { return <Loader2 size={14} className="spark" />; }
    if (status === 'done') { return <CheckCircle2 size={14} style={{ color: 'var(--ok)' }} />; }
    if (status === 'error') { return <AlertCircle size={14} style={{ color: 'var(--err)' }} />; }
    return <CircleSlash size={14} className="muted" />;
}

/** Context-window meter: fill carries severity, the track is a lighter step of the same hue. */
function ContextMeter({ used, max, t }: { used: number; max: number; t: T }) {
    const share = Math.min(100, (100 * used) / max);
    const level = share >= 90 ? 'err' : share >= 75 ? 'warn' : 'ok';
    return (
        <div className="tok-meter-wrap">
            <div className="row small" style={{ gap: 6 }}>
                <Gauge size={13} className="muted" />
                <span className="strong">{t('tok.context')}</span>
                <div className="spacer" />
                <span>{t('tok.ofContext', { used: compact(used), max: compact(max), pct: Math.round(share) })}</span>
            </div>
            <div className={cx('tok-meter', level)} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={used} aria-label={t('tok.context')}>
                <i style={{ width: `${Math.max(share, 0.8)}%` }} />
            </div>
            {level !== 'ok' && <div className="tiny row" style={{ gap: 5, marginTop: 4 }}><AlertTriangle size={12} style={{ color: `var(--${level})` }} />{t('tok.nearLimit')}</div>}
        </div>
    );
}

/** Thin segmented bar of the six categories + a legend that always prints the values. */
function SectionsBar({ call, t }: { call: TokenCallView; t: T }) {
    const [hover, setHover] = useState<number | undefined>();
    const totals = CATEGORIES.map(() => 0);
    for (const s of call.sections) { totals[categoryOf(s.id)] += s.tokens; }
    const sum = totals.reduce((a, b) => a + b, 0);
    if (!sum) { return null; }
    if (call.sections.every(unsplit)) {
        return <div className="tiny muted" style={{ marginTop: 10 }}>{t('tok.unsectioned')}</div>;
    }
    let offset = 0;
    const segs = totals.map((v, i) => { const s = { i, v, left: offset, width: (100 * v) / sum }; offset += s.width; return s; }).filter(s => s.v > 0);
    const hovered = segs.find(s => s.i === hover);
    return (
        <div style={{ marginTop: 12 }}>
            <div className="small strong" style={{ marginBottom: 6 }}>{t('tok.whereTitle')}</div>
            <div className="tok-seg-wrap">
                {hovered && (
                    <div className="tok-tip" style={{ insetInlineStart: `${Math.min(hovered.left, 70)}%` }}>
                        <b>{t(`tok.cat.${CATEGORIES[hovered.i].id}` as Key)}</b> · {compact(hovered.v)} · {pct(hovered.v, sum)}%
                    </div>
                )}
                <div className="tok-seg">
                    {segs.map(s => (
                        <span key={s.i} role="img" tabIndex={0} aria-label={`${t(`tok.cat.${CATEGORIES[s.i].id}` as Key)}: ${compact(s.v)} (${pct(s.v, sum)}%)`}
                            style={{ flexGrow: s.v, background: swatch(s.i) }}
                            onMouseEnter={() => setHover(s.i)} onMouseLeave={() => setHover(undefined)} onFocus={() => setHover(s.i)} onBlur={() => setHover(undefined)} />
                    ))}
                </div>
            </div>
            <div className="tok-legend">
                {CATEGORIES.map((c, i) => totals[i] > 0 && (
                    <span key={c.id} className="tok-legend-item">
                        <i style={{ background: swatch(i) }} />{t(`tok.cat.${c.id}` as Key)} <span className="muted">{compact(totals[i])} · {pct(totals[i], sum)}%</span>
                    </span>
                ))}
            </div>
        </div>
    );
}

/** Per-section rows (the table view of the bar). */
function Sections({ call, t }: { call: TokenCallView; t: T }) {
    const max = Math.max(1, ...call.sections.map(s => s.tokens));
    const rows = [...call.sections].sort((a, b) => Number(b.stable) - Number(a.stable) || b.tokens - a.tokens);
    return (
        <div style={{ marginTop: 8 }}>
            {rows.map(s => (
                <div key={`${s.id}|${s.stable}|${s.title}`} className="tok-row">
                    <i className="tok-dot" style={{ background: swatch(categoryOf(s.id)) }} />
                    <span className="small ellipsis" title={s.title}>{sectionName(t, s)}</span>
                    {s.stable && <span className="pill tiny" title={t('tok.prefixTitle')}>{t('tok.prefix')}</span>}
                    <span className="tiny muted tok-num">{compact(s.tokens)}</span>
                    <div className="tok-rowbar"><i style={{ width: `${(100 * s.tokens) / max}%`, background: swatch(categoryOf(s.id)) }} /></div>
                </div>
            ))}
        </div>
    );
}

function sourceText(t: T, c: TokenCallView): string {
    return t(`tok.source.${c.source}` as Key);
}

function callSummary(t: T, c: TokenCallView): string {
    if (c.fromCache) { return t('tok.savedCall', { n: compact(c.inputTokens) }); }
    const parts = [t('tok.inOut', { in: compact(c.inputTokens), out: compact(c.outputTokens) })];
    if (c.cacheReadTokens) { parts.push(t('tok.fromCache', { pct: pct(c.cacheReadTokens, c.inputTokens) })); }
    if (c.costUsd !== undefined) { parts.push(usd(c.costUsd)); }
    return parts.join(' · ');
}

function CallRow({ c, t, open, onToggle }: { c: TokenCallView; t: T; open: boolean; onToggle: () => void }) {
    return (
        <div className={cx('act', c.status === 'running' && 'running')}>
            <div className="act-head" onClick={onToggle}>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}
                <StatusIcon status={c.status} />
                <span className={cx('kind-badge', c.kind)}>{t(`kind.${c.kind}` as Key)}</span>
                <span className="small ellipsis act-label" title={c.label}>{c.label}</span>
                {c.fromCache && <span className="pill ok tiny"><Recycle size={10} />{t('tok.local')}</span>}
                <span className="tiny muted act-meta">{callSummary(t, c)} · {timeAgo(c.startedAt)}</span>
            </div>
            {open && (
                <div className="act-body">
                    <div className="tiny muted" style={{ marginTop: 6 }} dir="ltr">{c.provider} / {c.model}{c.answeredBy ? ` (${c.answeredBy})` : ''}{c.lldMode ? ` · LLD ${c.lldMode}` : ''} · {sourceText(t, c)}</div>
                    {c.cacheWriteTokens ? <div className="tiny muted">{t('tok.cacheWrite', { n: compact(c.cacheWriteTokens) })}</div> : null}
                    {c.detail && <div className="small" style={{ color: c.status === 'error' ? 'var(--err)' : undefined, marginTop: 4 }}>{c.detail}</div>}
                    <Sections call={c} t={t} />
                </div>
            )}
        </div>
    );
}

function priceLine(t: T, f: TokenForecastView): string {
    if (f.requestPriceUsd) { return t('tok.priceRequest', { price: usd(f.requestPriceUsd) }); }
    if (f.provider === 'bob' && f.price?.basis !== 'custom') { return t('tok.priceBob'); }
    if (!f.price) { return t('tok.priceNone', { model: f.model || f.provider }); }
    const vars = { key: f.price.key, input: rate(f.price.input), output: rate(f.price.output), read: rate(f.price.cacheRead), asOf: f.price.asOf };
    if (f.price.basis === 'custom') { return t('tok.priceCustom', vars); }
    if (f.provider === 'claude-cli') { return t('tok.priceClaudeCode', vars); }
    if (f.price.basis === 'apiEquivalent') { return t('tok.priceEquiv', vars); }
    return t('tok.priceApi', vars);
}

function Forecast({ f, t }: { f?: TokenForecastView; t: T }) {
    if (!f) { return null; }
    const rows: Array<{ label: string; tokens: string; cost?: number; note?: string }> = [];
    if (f.next) { rows.push({ label: t('tok.next'), tokens: t('tok.inOut', { in: compact(f.next.tokens), out: compact(f.next.outputTokens) }), cost: f.next.costUsd, note: f.next.cachedShare ? t('tok.fromCache', { pct: Math.round(f.next.cachedShare * 100) }) : undefined }); }
    if (f.remaining) { rows.push({ label: t('tok.remaining', { r: requests(t, f.remainingSteps) }), tokens: t('tok.inOut', { in: compact(f.remaining.tokens), out: compact(f.remaining.outputTokens) }), cost: f.remaining.costUsd }); }
    if (f.total) { rows.push({ label: t('tok.total'), tokens: t('tok.tokensN', { n: compact(f.total.tokens) }), cost: f.total.costUsd }); }
    return (
        <Collapsible id="tok.forecast" card className="tok-card" title={<span className="row small" style={{ gap: 6 }}><TrendingUp size={13} className="muted" /><span className="strong">{t('tok.forecast')}</span><span className="tiny muted ellipsis" dir="ltr">{f.provider} / {f.answeredBy ?? f.model}</span></span>}>
            {rows.length ? (
                <table className="tok-table">
                    <tbody>
                        {rows.map(r => (
                            <tr key={r.label}>
                                <th scope="row">{r.label}</th>
                                <td>{r.tokens}{r.note ? <span className="muted"> · {r.note}</span> : null}</td>
                                <td className="tok-cost">{usd(r.cost)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            ) : <div className="small muted">{t('tok.forecastNone')}</div>}
            <div className="tiny muted" style={{ marginTop: 6 }}>{priceLine(t, f)}</div>
            {f.next && f.assumesPrefixCache && <div className="tiny muted">{t('tok.assumesCache')}</div>}
        </Collapsible>
    );
}

function Tiles({ u, t }: { u: TokenUsageView; t: T }) {
    const x = u.totals;
    const tiles: Array<{ label: string; value: string | ReactNode; sub?: string }> = [
        { label: t('tok.prompt'), value: <CountUp value={x.inputTokens} format={n => compact(Math.round(n))} />, sub: requests(t, x.requests) },
        { label: t('tok.output'), value: <CountUp value={x.outputTokens} format={n => compact(Math.round(n))} /> },
        cacheReported(u)
            ? { label: t('tok.providerCache'), value: `${pct(x.cacheReadTokens, x.inputTokens)}%`, sub: t('tok.tokensN', { n: compact(x.cacheReadTokens) }) }
            : { label: t('tok.providerCache'), value: '—', sub: t('tok.notReported') },
        { label: t('tok.localCache'), value: String(x.localHits), sub: savedLine(t, x) },
        { label: t('tok.cost'), value: <CountUp value={x.costUsd} format={n => usdSpent(n, x.unpricedCalls)} />, sub: unpricedLine(t, x) },
    ];
    return (
        <>
            <div className="tok-tiles">
                {tiles.map(tl => (
                    <div key={tl.label} className="tok-tile">
                        <div className="tiny muted">{tl.label}</div>
                        <div className="tok-tile-value">{tl.value}</div>
                        {tl.sub && <div className="tiny muted">{tl.sub}</div>}
                    </div>
                ))}
            </div>
            {x.estimated && <div className="tiny muted" style={{ marginBottom: 10 }}>{t('tok.estimated')}</div>}
        </>
    );
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Every build session's token use: the current one live on top, the total of all of them above. */
function Sessions({ h, t }: { h: TokenHistoryView; t: T }) {
    const all = h.allTime;
    const past = h.sessions.filter(x => !x.current).length;
    return (
        <div>
            <div className="tok-card" style={{ marginBottom: 10 }}>
                <div className="row small wrap" style={{ gap: 6 }}>
                    <History size={13} className="muted" />
                    <span className="strong">{t('tok.allSessions')}</span>
                    <span className="tiny muted">{t('tok.allSessionsSub', { n: h.sessions.length, date: h.since ? new Date(h.since).toLocaleDateString() : '—' })}</span>
                    <div className="spacer" />
                    {past > 0 && <button className="btn ghost sm" onClick={() => void act('clearTokenHistory')}><Trash2 size={12} />{t('tok.clearHistory')}</button>}
                </div>
                <div className="tok-tiles" style={{ marginTop: 8, marginBottom: 0 }}>
                    <div className="tok-tile"><div className="tiny muted">{t('tok.prompt')}</div><div className="tok-tile-value"><CountUp value={all.inputTokens} format={n => compact(Math.round(n))} /></div><div className="tiny muted">{requests(t, all.requests)}</div></div>
                    <div className="tok-tile"><div className="tiny muted">{t('tok.output')}</div><div className="tok-tile-value"><CountUp value={all.outputTokens} format={n => compact(Math.round(n))} /></div></div>
                    <div className="tok-tile"><div className="tiny muted">{t('tok.localCache')}</div><div className="tok-tile-value">{all.localHits}</div><div className="tiny muted">{savedLine(t, all)}</div></div>
                    <div className="tok-tile"><div className="tiny muted">{t('tok.cost')}</div><div className="tok-tile-value"><CountUp value={all.costUsd} format={n => usdSpent(n, all.unpricedCalls)} /></div>{all.unpricedCalls ? <div className="tiny muted">{unpricedLine(t, all)}</div> : null}</div>
                </div>
            </div>
            {past === 0 && <div className="small muted" style={{ marginBottom: 8 }}>{t('tok.noSessions')}</div>}
            {h.sessions.map(x => {
                // A finished session with a snapshot opens read-only: its workflows, steps, decisions and outline.
                const open = x.snapshot ? () => openReplay(x.sessionId) : undefined;
                return (
                <div key={x.id} className={cx('act', x.current && 'running', open && 'session-open')}
                    {...(open ? { role: 'button', tabIndex: 0, onClick: open, onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }, title: t('tok.openTitle') } : !x.current ? { title: t('tok.notKept') } : {})}>
                    <div className="act-head" style={{ cursor: open ? 'pointer' : 'default' }}>
                        {x.current ? <span className="live-dot" /> : <History size={13} className="muted" />}
                        <span className="small strong ellipsis" style={{ flex: 1 }} title={x.title} dir="auto">{x.title}</span>
                        {x.current ? <span className="pill accent tiny">{t('tok.current')}</span> : x.endedBy ? <span className="pill tiny" title={x.endedBy === 'new-session' ? t('tok.endedNewTitle') : undefined}>{t(`tok.ended.${x.endedBy}` as Key)}</span> : null}
                        <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{t('tok.inOut', { in: compact(x.totals.inputTokens), out: compact(x.totals.outputTokens) })} · {usdSpent(x.totals.costUsd, x.totals.unpricedCalls)}</span>
                        {open && <span className="session-go">{t('tok.open')}<ChevronRight size={13} className="flip-rtl" /></span>}
                    </div>
                    <div className="tiny muted" style={{ padding: '0 10px 8px' }} dir="auto">
                        {[x.workspace, x.project].filter(Boolean).join(' / ')}{x.workspace || x.project ? ' · ' : ''}
                        {when(x.startedAt)}{x.endedAt ? ` → ${when(x.endedAt)}` : ''} · {requests(t, x.totals.requests)}{x.totals.localHits ? ` · ${t('tok.localHits', { n: x.totals.localHits })}` : ''}
                        {' · '}{t('tok.sessionSeen', { skills: x.skillsSeen ?? 0, entries: x.entriesSeen ?? 0, steps: x.steps ?? 0 })}
                        {x.engines.length ? <span dir="ltr"> · {x.engines.join(', ')}</span> : null}
                    </div>
                </div>
                );
            })}
        </div>
    );
}

export function TokenTracker({ s, embedded, closing }: { s: SessionView; embedded?: boolean; closing?: boolean }) {
    const t = useT();
    const u = s.tokenUsage;
    const [openIds, setOpenIds] = useState<Set<string>>(new Set());
    const [tab, setTab] = useState<'calls' | 'kinds' | 'sessions'>('calls');
    const focus = u.calls.find(c => c.id === u.runningId) ?? u.calls[0];
    const toggle = (id: string) => setOpenIds(prev => { const n = new Set(prev); if (n.has(id)) { n.delete(id); } else { n.add(id); } return n; });
    const ctxWindow = u.forecast?.contextWindow && focus && focus.model === u.forecast.model ? u.forecast.contextWindow : undefined;
    const maxKind = Math.max(1, ...u.byKind.map(k => k.inputTokens));

    const body = (
        <div className="tok-viz">
            <Collapsible id="tok.latest" title={<span className="strong small">{focus?.status === 'running' ? t('skills.now') : t('skills.latest')}</span>}>
            {focus ? (
                <div className={cx('act', focus.status === 'running' && 'running')} style={{ marginBottom: 12 }}>
                    <div className="act-head" style={{ cursor: 'default' }}>
                        {focus.status === 'running' ? <span className="live-dot" /> : <StatusIcon status={focus.status} />}
                        <span className="strong small">{focus.status === 'running' ? t('skills.now') : t('skills.latest')}</span>
                        <span className={cx('kind-badge', focus.kind)}>{t(`kind.${focus.kind}` as Key)}</span>
                        <span className="small ellipsis act-label" title={focus.label}>{focus.label}</span>
                        <span className="tiny muted act-meta">{focus.status === 'running' ? t('tok.sending', { n: compact(focus.inputTokens) }) : callSummary(t, focus)}</span>
                    </div>
                    <div className="act-body">
                        {ctxWindow ? <ContextMeter used={focus.inputTokens} max={ctxWindow} t={t} /> : <div className="small" style={{ marginTop: 8 }}>{t('tok.promptTokens', { n: compact(focus.inputTokens) })} <span className="tiny muted">({sourceText(t, focus)})</span></div>}
                        {focus.stableChars > 0 && (
                            <div className="tiny muted" style={{ marginTop: 6 }}>{t('tok.prefixShare', { pct: pct(focus.stableChars, focus.promptChars) })}{focus.cacheReadTokens ? ` · ${t('tok.fromCache', { pct: pct(focus.cacheReadTokens, focus.inputTokens) })}` : ''}</div>
                        )}
                        <SectionsBar call={focus} t={t} />
                    </div>
                </div>
            ) : <div className="banner info small" style={{ marginBottom: 12 }}><Activity size={15} /><div>{t('tok.none')}</div></div>}
            </Collapsible>

            <Forecast f={u.forecast} t={t} />
            <Collapsible id="tok.session" title={<span className="small"><span className="strong">{t('tok.session')}</span>{u.session ? <span className="tiny muted"> · {t('tok.sessionStarted', { ago: timeAgo(u.session.startedAt) })}</span> : null}</span>}>
                <Tiles u={u} t={t} />
            </Collapsible>

            {(u.calls.length > 0 || (u.history?.sessions.length ?? 0) > 0) && (
                <Collapsible id="tok.calls" title={<span className="small strong">{t('tok.calls')} · {t('tok.byKind')} · {t('tok.sessions')}</span>}>
                    <div className="tabs" style={{ padding: 0, marginBottom: 10 }}>
                        <SlidePill line radius={2} />
                        <button className={cx('tab', tab === 'calls' && 'on')} onClick={() => setTab('calls')}><Activity size={13} />{t('tok.calls')}<span className="count">{u.calls.length}</span></button>
                        <button className={cx('tab', tab === 'kinds' && 'on')} onClick={() => setTab('kinds')}><Layers size={13} />{t('tok.byKind')}<span className="count">{u.byKind.length}</span></button>
                        {u.history && <button className={cx('tab', tab === 'sessions' && 'on')} onClick={() => setTab('sessions')}><History size={13} />{t('tok.sessions')}<span className="count">{u.history.sessions.length}</span></button>}
                    </div>
                    <Reveal k={tab}>
                    {tab === 'sessions' && u.history && <Sessions h={u.history} t={t} />}
                    {tab !== 'sessions' && u.calls.length === 0 && <div className="small muted">{t('tok.none')}</div>}
                    {tab === 'calls' && u.calls.map(c => <CallRow key={c.id} c={c} t={t} open={openIds.has(c.id)} onToggle={() => toggle(c.id)} />)}
                    {tab === 'kinds' && u.byKind.map(k => (
                        <div key={k.kind} className="act">
                            <div className="act-head" style={{ cursor: 'default' }}>
                                <span className={cx('kind-badge', k.kind)}>{t(`kind.${k.kind}` as Key)}</span>
                                <span className="spacer" />
                                <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{requests(t, k.requests)}{k.localHits ? ` · ${t('tok.localHits', { n: k.localHits })}` : ''} · {t('tok.inOut', { in: compact(k.inputTokens), out: compact(k.outputTokens) })}{k.costUsd ? ` · ${usd(k.costUsd)}` : ''}</span>
                            </div>
                            <div style={{ padding: '0 10px 8px' }}><div className="bar"><i style={{ width: `${(100 * k.inputTokens) / maxKind}%` }} /></div></div>
                        </div>
                    ))}
                    </Reveal>
                </Collapsible>
            )}
        </div>
    );

    if (embedded) {
        return (
            <div>
                <div className="row small muted" style={{ marginBottom: 8 }}>
                    <span>{t('tok.sub')}</span><div className="spacer" />
                    <button className="btn ghost sm" onClick={() => void act('clearTokenUsage')}><Trash2 size={12} />{t('skills.clear')}</button>
                </div>
                {body}
            </div>
        );
    }
    const x = u.totals;
    const total = u.forecast?.total;
    return (
        <Drawer closing={closing} onClose={closeTokens} label={t('tok.title')} icon={<Coins size={16} />}
            title={t('tok.title')} sub={t('tok.sub')}
            actions={<button className="btn ghost sm" onClick={() => void act('clearTokenUsage')}><Trash2 size={13} />{t('skills.clear')}</button>}
            hero={<>
                <HeroStat label={t('tok.session')} value={x.inputTokens + x.outputTokens} format={n => t('tok.tokensN', { n: compact(Math.round(n)) })} sub={requests(t, x.requests)} />
                <HeroStat label={t('tok.cost')} value={x.costUsd} format={n => usdSpent(n, x.unpricedCalls)} sub={x.inputTokens && cacheReported(u) ? t('tok.fromCache', { pct: pct(x.cacheReadTokens, x.inputTokens) }) : unpricedLine(t, x)} />
                {total && <HeroStat label={t('tok.total')} value={total.costUsd ?? 0} format={n => (total.costUsd === undefined ? '—' : usd(n))} sub={t('tok.tokensN', { n: compact(total.tokens) })} />}
            </>}>
            {body}
        </Drawer>
    );
}
