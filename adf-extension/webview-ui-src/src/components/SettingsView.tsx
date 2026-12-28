import { Fragment, useEffect, useState } from 'react';
import { Palette, Sparkles, Globe, Info, GraduationCap, BookMarked, ArrowLeft, Check, Eye, EyeOff, RefreshCw, Trash2, Plug, ExternalLink, Loader2, ShieldCheck, CheckCircle2, XCircle, FolderOpen, Keyboard, MessageSquare, TerminalSquare, Pipette, SlidersHorizontal } from 'lucide-react';
import type { SessionView, ProviderId, ModelView, ThemeId, BuildControlsView } from '@shared/types';
import { act, call, toast } from '../api';
import { cx } from '../util';
import { useT, LANGUAGES, resolveLocale, type Key } from '../i18n';
import { THEMES, ACCENTS, accentColors } from '../theme';
import { useUi, setSettingsTab, closeSettings, type SettingsTab } from '../ui';
import { ProviderMark, PROVIDER_META, Toggle, InfoTip } from './common';
import { LearningSettings } from './Learning';
import { GuidelinesSettings } from './GuidelinesSettings';
import { SlidePill } from './Motion';

const KEY_MASK = '••••••••';

function Appearance({ s }: { s: SessionView }) {
    const t = useT();
    const custom = /^#/.test(s.prefs.accent) ? s.prefs.accent : '';
    return (
        <div>
            <h3 className="h-info">{t('appearance.theme')}<InfoTip text={t('appearance.themeDesc')} size={14} /></h3>
            <div className="theme-grid">
                {THEMES.map(th => {
                    const [bg, panel, fg] = th.swatch;
                    return (
                        <button key={th.id} className={cx('theme-card', s.prefs.theme === th.id && 'on')} onClick={() => void act('setPrefs', { theme: th.id })}>
                            <div className="theme-prev" style={{ background: bg }}>
                                <div className="side" style={{ background: panel }} />
                                <div className="line" style={{ background: fg, top: 14, insetInlineStart: '34%', width: '50%' }} />
                                <div className="line" style={{ background: fg, top: 26, insetInlineStart: '34%', width: '36%', opacity: 0.35 }} />
                                <div className="acc" style={{ top: 42, insetInlineStart: '34%', width: '28%' }} />
                                {s.prefs.theme === th.id && <span style={{ position: 'absolute', top: 6, insetInlineEnd: 6, background: 'var(--accent)', color: '#fff', borderRadius: '50%', padding: 2, display: 'grid' }}><Check size={10} strokeWidth={4} /></span>}
                            </div>
                            <div className="strong small">{t(`theme.${th.id}` as Key)}</div>
                        </button>
                    );
                })}
            </div>

            <h3 style={{ marginTop: 26 }}>{t('appearance.accent')}</h3>
            <div className="swatches">
                {ACCENTS.map(a => (
                    <button key={a.id} className={cx('swatch', s.prefs.accent === a.id && 'on')} style={{ background: `linear-gradient(135deg, ${a.a}, ${a.b})` }}
                        title={t(`accent.${a.id}` as Key)} onClick={() => void act('setPrefs', { accent: a.id })}>
                        {s.prefs.accent === a.id && <Check size={14} strokeWidth={3} />}
                    </button>
                ))}
                <label className={cx('swatch', custom && 'on')} title={t('appearance.custom')} style={{ background: custom || 'conic-gradient(#f43f5e, #f59e0b, #10b981, #06b6d4, #6366f1, #a855f7, #f43f5e)', position: 'relative', overflow: 'hidden' }}>
                    {custom ? <Check size={14} strokeWidth={3} /> : <Pipette size={14} />}
                    <input type="color" value={custom || accentColors(s.prefs.accent).a} onChange={e => void act('setPrefs', { accent: e.target.value })}
                        style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} aria-label={t('appearance.custom')} />
                </label>
                <span className="small muted">{t(`accent.${s.prefs.accent}` as Key) !== `accent.${s.prefs.accent}` ? t(`accent.${s.prefs.accent}` as Key) : `${t('appearance.custom')} ${custom}`}</span>
            </div>
        </div>
    );
}

function AiEngine({ s }: { s: SessionView }) {
    const t = useT();
    const ai = s.ai;
    const [sel, setSel] = useState<ProviderId>(ai.provider);
    const [key, setKey] = useState('');
    const [show, setShow] = useState(false);
    const [projectId, setProjectId] = useState(ai.watsonx.projectId);
    const [region, setRegion] = useState(ai.watsonx.region);
    const [teamId, setTeamId] = useState(ai.bob.teamId);
    const [busy, setBusy] = useState<'' | 'test' | 'save' | 'models'>('');
    const [result, setResult] = useState<{ ok: boolean; error?: string; note?: string } | undefined>();
    const [models, setModels] = useState<ModelView[]>(ai.provider === sel ? ai.models : []);
    const status = ai.providers.find(p => p.id === sel)!;
    const isActive = ai.provider === sel;
    const chosen = ai.modelByProvider[sel] ?? (isActive ? ai.model : '');

    const loadModels = async () => {
        setBusy('models');
        try {
            const r = await call<{ models: ModelView[] }>('aiListModels', { provider: sel });
            setModels(r.models);
        } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(''); }
    };
    useEffect(() => {
        setKey(''); setResult(undefined); setShow(false);
        setModels(ai.provider === sel ? ai.models : []);
        if (status.configured) { void loadModels(); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sel, status.configured]);

    // Claude Code is looked up when this page opens (its sign-in only, no AI request).
    useEffect(() => { void act('aiCheckClaudeCode'); }, []);
    const cli = ai.claudeCli;
    const checkCli = async () => {
        setBusy('test');
        setResult(undefined);
        try { await act('aiCheckClaudeCode'); } finally { setBusy(''); }
    };

    const keyParams = () => ({ provider: sel, apiKey: key || (status.configured ? KEY_MASK : ''), projectId, region, ...(sel === 'bob' ? { teamId } : {}) });
    /** watsonx and Bob also save their extra field (project / team) without a new key. */
    const extraFields = sel === 'watsonx' || sel === 'bob';
    const test = async () => {
        setBusy('test');
        try { setResult(await call<{ ok: boolean; error?: string; note?: string }>('aiValidate', keyParams())); }
        catch (e) { setResult({ ok: false, error: (e as Error).message }); } finally { setBusy(''); }
    };
    const save = async () => {
        setBusy('save');
        try {
            await call('aiSaveKey', keyParams());
            await call('aiSelect', { provider: sel });
            setKey('');
            toast(t('ai.saved'), 'info');
            await loadModels();
        } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(''); }
    };

    return (
        <div>
            <h3 className="h-info">{t('settings.ai')}<InfoTip text={t('ai.desc')} size={14} /></h3>
            <div className="provider-grid">
                {ai.providers.map(p => (
                    <button key={p.id} className={cx('provider', sel === p.id && 'on')} onClick={() => setSel(p.id)} title={t(`ai.desc.${p.id}` as Key)}>
                        <span className="state">
                            {ai.provider === p.id ? <span className="pill accent">{t('ai.active')}</span>
                                : p.configured ? <span className="pill ok"><CheckCircle2 size={11} />{t('ai.connected')}</span>
                                    : <span className="pill">{t('ai.notSetUp')}</span>}
                        </span>
                        <ProviderMark id={p.id} size={30} />
                        <div className="strong" style={{ marginTop: 8 }}>{p.label}</div>
                    </button>
                ))}
            </div>

            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ marginBottom: 12 }}>
                    <ProviderMark id={sel} size={22} />
                    <span className="strong">{status.label}</span>
                    <div className="spacer" />
                    {!isActive && <button className="btn primary sm" disabled={!status.configured} onClick={() => void act('aiSelect', { provider: sel })}><Plug size={13} />{t('ai.use')}</button>}
                </div>

                {sel === 'copilot' ? (
                    !status.configured && <div className="banner warn small" style={{ marginBottom: 12 }}><XCircle size={15} /><div>{t('ai.copilotMissing')}</div></div>
                ) : sel === 'claude-cli' ? (
                    <>
                        <div className={cx('banner small', cli.state === 'ready' ? 'ok' : cli.state === 'unknown' ? undefined : 'warn')} style={{ marginBottom: 12 }}>
                            {cli.state === 'ready' ? <CheckCircle2 size={15} /> : cli.state === 'unknown' ? <Loader2 size={15} className="spark" /> : <XCircle size={15} />}
                            <div>{cli.state === 'ready'
                                ? cli.account === 'plan' ? t('ai.cli.plan', { plan: cli.plan ? cli.plan[0].toUpperCase() + cli.plan.slice(1) : '' }) : t(cli.account === 'cloud' ? 'ai.cli.cloud' : 'ai.cli.api')
                                : t(`ai.cli.${cli.state}` as Key)}</div>
                        </div>
                        <div className="privacy-note" style={{ marginTop: 0, marginBottom: 12 }} title={t('ai.cli.safety')}><ShieldCheck size={13} />{t('ai.bobShort')}</div>
                        <div className="row wrap" style={{ marginBottom: 12 }}>
                            <button className="btn" disabled={!!busy || !status.configured} title={t('ai.cli.testHint')} onClick={() => void test()}>{busy === 'test' ? <Loader2 size={14} className="spark" /> : <Plug size={14} />}{t('ai.test')}</button>
                            <button className="btn" disabled={!!busy} onClick={() => void checkCli()}><RefreshCw size={14} />{t('ai.cli.again')}</button>
                        </div>
                        {result && <div className={cx('banner small', result.ok ? 'ok' : 'err')} style={{ marginBottom: 12 }}>{result.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}<div>{result.ok ? t('ai.valid') : t('ai.invalid', { e: result.error ?? '' })}{result.ok && result.note ? <InfoTip text={result.note} /> : null}</div></div>}
                    </>
                ) : (
                    <>
                        <div className="field">
                            <label className="label" htmlFor="apikey">{t('ai.apiKey')}</label>
                            <div className="row">
                                <input id="apikey" className="input mono" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={key}
                                    placeholder={status.configured ? KEY_MASK : sel === 'claude' ? 'sk-ant-…' : sel === 'gemini' ? 'AIza…' : sel === 'bob' ? 'IBM Bob API key' : 'IBM Cloud API key'}
                                    onChange={e => setKey(e.target.value)} dir="ltr" />
                                <button className="btn icon" title={show ? t('ai.hide') : t('ai.show')} onClick={() => setShow(!show)}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                            </div>
                            <div className="hint row" style={{ gap: 10 }}>
                                {status.configured && <span className="row" style={{ gap: 4 }}><CheckCircle2 size={12} style={{ color: 'var(--ok)' }} /><InfoTip text={t('ai.keyStored')} /></span>}
                                {PROVIDER_META[sel].keyUrl && <a href={PROVIDER_META[sel].keyUrl} style={{ color: 'var(--accent-text)' }}>{t('ai.getKey')} <ExternalLink size={11} /></a>}
                            </div>
                        </div>
                        {sel === 'watsonx' && (
                            <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                                <div className="field" style={{ flex: 2 }}>
                                    <label className="label" htmlFor="proj">{t('ai.projectId')}</label>
                                    <input id="proj" className="input mono" value={projectId} onChange={e => setProjectId(e.target.value)} dir="ltr" />
                                </div>
                                <div className="field" style={{ flex: 1 }}>
                                    <label className="label" htmlFor="region">{t('ai.region')}</label>
                                    <select id="region" className="select" style={{ maxWidth: 'none', width: '100%' }} value={region} onChange={e => setRegion(e.target.value)}>
                                        {ai.watsonx.regions.map(r => <option key={r} value={r}>{r}</option>)}
                                    </select>
                                </div>
                            </div>
                        )}
                        {sel === 'bob' && (
                            <>
                                <div className="field">
                                    <label className="label" htmlFor="team">{t('ai.teamId')}</label>
                                    <input id="team" className="input mono" value={teamId} autoComplete="off" spellCheck={false} onChange={e => setTeamId(e.target.value)} dir="ltr" title={t('ai.teamIdHint')} />
                                </div>
                                <div className="privacy-note" style={{ marginTop: 0, marginBottom: 12 }} title={`${t('ai.bobSafety')}\n\n${t('ai.bobCli')}`}><ShieldCheck size={13} />{t('ai.bobShort')}</div>
                            </>
                        )}
                        <div className="row wrap" style={{ marginBottom: 12 }}>
                            <button className="btn" disabled={!!busy || (!key && !status.configured)} onClick={() => void test()}>{busy === 'test' ? <Loader2 size={14} className="spark" /> : <Plug size={14} />}{t('ai.test')}</button>
                            <button className="btn primary" disabled={!!busy || (!key && !(extraFields && status.configured))} onClick={() => void save()}>{busy === 'save' ? <Loader2 size={14} className="spark" /> : <Check size={14} />}{t('common.save')}</button>
                            {status.configured && <button className="btn ghost danger" disabled={!!busy} onClick={() => void act('aiForgetKey', { provider: sel })}><Trash2 size={14} />{t('ai.forget')}</button>}
                        </div>
                        {result && <div className={cx('banner small', result.ok ? 'ok' : 'err')} style={{ marginBottom: 12 }}>{result.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}<div>{result.ok ? t('ai.valid') : t('ai.invalid', { e: result.error ?? '' })}{result.ok && result.note ? <InfoTip text={result.note} /> : null}</div></div>}
                    </>
                )}

                <div className="field" style={{ marginBottom: 6 }}>
                    <label className="label" htmlFor="model">{t('ai.model')}</label>
                    <div className="row">
                        <select id="model" className="select" style={{ maxWidth: 'none', flex: 1, minWidth: 0 }} value={chosen} disabled={!models.length}
                            onChange={e => void act('aiSelect', { provider: sel, model: e.target.value, activate: isActive })}>
                            {!models.length && <option value="">{busy === 'models' ? t('ai.loadingModels') : sel === 'claude-cli' ? t('ai.notSetUp') : t('ai.noModels')}</option>}
                            {models.length > 0 && !models.some(m => m.id === chosen) && <option value={chosen}>{chosen || t('ai.defaultModel')}</option>}
                            {models.map(m => <option key={m.id} value={m.id}>{m.name}{m.maxInputTokens ? ` · ${Math.round(m.maxInputTokens / 1000)}k` : ''}</option>)}
                        </select>
                        <button className="btn icon" disabled={!!busy || !status.configured} onClick={() => void loadModels()} title={t('ai.refreshModels')}>
                            <RefreshCw size={14} className={busy === 'models' ? 'spark' : undefined} />
                        </button>
                    </div>
                </div>
            </div>
            <div className="privacy-note" title={t('ai.privacy')}><ShieldCheck size={13} />{t('setup.piiShort')}</div>
        </div>
    );
}

function Language({ s }: { s: SessionView }) {
    const t = useT();
    const vs = LANGUAGES.find(l => l.code === resolveLocale(s.vscodeLanguage));
    return (
        <div>
            <h3 className="h-info">{t('settings.language')}<InfoTip text={t('lang.desc')} size={14} /></h3>
            <div className="lang-grid">
                <button className={cx('lang', s.prefs.language === 'auto' && 'on')} onClick={() => void act('setPrefs', { language: 'auto' })}>
                    <span className="strong">{t('lang.auto', { lang: vs?.native ?? s.vscodeLanguage })}</span>
                    {s.prefs.language === 'auto' && <Check size={15} style={{ color: 'var(--accent-text)' }} />}
                </button>
                {LANGUAGES.map(l => (
                    <button key={l.code} className={cx('lang', s.prefs.language === l.code && 'on')} onClick={() => void act('setPrefs', { language: l.code })} dir={l.rtl ? 'rtl' : 'ltr'}>
                        <span><span className="strong">{l.native}</span><br /><span className="small muted">{l.name}</span></span>
                        {s.prefs.language === l.code && <Check size={15} style={{ color: 'var(--accent-text)' }} />}
                    </button>
                ))}
            </div>
        </div>
    );
}

function About({ s }: { s: SessionView }) {
    const t = useT();
    const sk = s.skills;
    const shortcuts: Array<[string, Key]> = [['Alt A', 'about.kAccept'], ['Alt R', 'about.kRefine'], ['Alt S', 'about.kSkip'], ['Alt 1-3', 'about.kAlt'], ['Alt N', 'about.kNext']];
    return (
        <div className="stack" style={{ gap: 18 }}>
            <div>
                <h3>{t('brand.title')}</h3>
                <div className="muted small">{t('about.version', { v: s.extensionVersion || '—' })}</div>
                <p className="clamp-3 small" style={{ marginBottom: 0 }} title={t('about.desc')}>{t('about.desc')}</p>
            </div>
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ marginBottom: 8 }}><FolderOpen size={15} /><span className="strong">{t('about.skills')}</span><div className="spacer" />{sk.source === 'managed' ? <span className="pill accent">{t('header.managed')}</span> : <button className="btn sm" onClick={() => void act('selectSkillsFolder')}>{t('skills.changeFolder')}</button>}</div>
                <dl className="kv">
                    <dt>Version</dt><dd>{sk.version || '—'}</dd>
                    <dt>{t('skills.source')}</dt><dd>{sk.source}</dd>
                    <dt>{t('skills.folder')}</dt><dd className="mono small" dir="ltr" style={{ wordBreak: 'break-all' }}>{sk.root || sk.error}</dd>
                    <dt>{t('about.skills')}</dt><dd>{sk.skillCount} · {sk.entryCount} catalog · {sk.triggerCount} triggers · {sk.actionCount} actions</dd>
                </dl>
            </div>
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ marginBottom: 8 }}><Keyboard size={15} /><span className="strong">{t('about.shortcuts')}</span></div>
                <dl className="kv">{shortcuts.map(([k, label]) => <Fragment key={k}><dt><span className="kbd">{k}</span></dt><dd>{t(label)}</dd></Fragment>)}</dl>
            </div>
            <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="row" style={{ gap: 6 }}><MessageSquare size={15} /><span className="strong">{t('about.chat')}</span><InfoTip text={t('about.chatDesc')} /></div>
            </div>
            <div><button className="btn" onClick={() => void act('showOutput')}><TerminalSquare size={14} />{t('about.output')}</button></div>
        </div>
    );
}

function BuildControls({ s }: { s: SessionView }) {
    const t = useT();
    const b = s.buildControls;
    const set = (key: keyof BuildControlsView) => (v: boolean) => void act('buildSetting', { key, value: v });
    return (
        <div>
            <h3 className="h-info">{t('build.title')}<InfoTip text={t('build.desc')} size={14} /></h3>
            <div className="label">{t('build.groupTool')}</div>
            <Toggle on={b.ruleSteps} onChange={set('ruleSteps')} title={t('build.ruleSteps')} desc={t('build.ruleStepsDesc')} />
            <Toggle on={b.chooseEntryByRule} onChange={set('chooseEntryByRule')} title={t('build.chooseEntry')} desc={t('build.chooseEntryDesc')} />
            <div className="label" style={{ marginTop: 20 }}>{t('build.groupValues')}</div>
            <Toggle on={b.factReferences} onChange={set('factReferences')} title={t('build.factRefs')} desc={t('build.factRefsDesc')} />
            <Toggle on={b.strictValues} onChange={set('strictValues')} title={t('build.strict')} desc={t('build.strictDesc')} />
            <div className="label" style={{ marginTop: 20 }}>{t('build.groupTokens')}</div>
            <Toggle on={b.stepTemplates} onChange={set('stepTemplates')} title={t('build.templates')} desc={t('build.templatesDesc')} />
            <Toggle on={b.prepareAhead} onChange={set('prepareAhead')} title={t('build.prepare')} desc={t('build.prepareDesc')} />
            <Toggle on={b.slimPrompt} onChange={set('slimPrompt')} title={t('build.slim')} desc={t('build.slimDesc')} />
            <Toggle on={b.repairFindings} onChange={set('repairFindings')} title={t('build.repair')} desc={t('build.repairDesc')} />
            <div className="label" style={{ marginTop: 20 }}>{t('build.groupAuto')}</div>
            <Toggle on={b.autoFix} onChange={set('autoFix')} title={t('build.autoFix')} desc={t('build.autoFixDesc')} />
            <Toggle on={b.autoReview} onChange={set('autoReview')} title={t('build.autoReview')} desc={t('build.autoReviewDesc')} />
        </div>
    );
}

export function SettingsView({ s }: { s: SessionView }) {
    const t = useT();
    const { settingsTab } = useUi();
    const tabs: Array<{ id: SettingsTab; icon: typeof Palette; label: string }> = [
        { id: 'appearance', icon: Palette, label: t('settings.appearance') },
        { id: 'ai', icon: Sparkles, label: t('settings.ai') },
        { id: 'build', icon: SlidersHorizontal, label: t('settings.build') },
        { id: 'guidelines', icon: BookMarked, label: t('settings.guidelines') },
        { id: 'learning', icon: GraduationCap, label: t('settings.learning') },
        { id: 'language', icon: Globe, label: t('settings.language') },
        { id: 'about', icon: Info, label: t('settings.about') },
    ];
    return (
        <div className="page" style={{ paddingTop: 0 }}>
            <div className="settings">
                <nav className="settings-nav" role="tablist" aria-orientation="vertical">
                    <SlidePill />
                    <div className="brand">
                        <div className="logo" style={{ width: 32, height: 32 }}><Sparkles size={16} /></div>
                        <div><div className="strong">{t('settings.title')}</div><div className="tiny muted">{t('settings.sub')}</div></div>
                    </div>
                    {tabs.map(tb => (
                        <button key={tb.id} role="tab" aria-selected={settingsTab === tb.id} className={cx('nav-item', settingsTab === tb.id && 'on')} onClick={() => setSettingsTab(tb.id)}>
                            <tb.icon size={16} />{tb.label}
                        </button>
                    ))}
                    <div className="spacer" />
                    <button className="nav-item" onClick={closeSettings}><ArrowLeft size={16} className="flip-rtl" />{t('common.back')}</button>
                </nav>
                <div className="settings-body" key={settingsTab}>
                    {settingsTab === 'appearance' && <Appearance s={s} />}
                    {settingsTab === 'ai' && <AiEngine s={s} />}
                    {settingsTab === 'build' && <BuildControls s={s} />}
                    {settingsTab === 'guidelines' && <GuidelinesSettings s={s} />}
                    {settingsTab === 'learning' && <LearningSettings s={s} />}
                    {settingsTab === 'language' && <Language s={s} />}
                    {settingsTab === 'about' && <About s={s} />}
                </div>
            </div>
        </div>
    );
}

export type { ThemeId };
