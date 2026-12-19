import { useEffect } from 'react';
import { Loader2, X, AlertCircle, AlertTriangle, Info } from 'lucide-react';
import { useStore, dismissToast } from './api';
import { useLang } from './i18n';
import { applyPrefs } from './theme';
import { useUi } from './ui';
import { Header } from './components/Header';
import { Stepper } from './components/Stepper';
import { SetupView } from './components/SetupView';
import { OutlineView } from './components/OutlineView';
import { BuildView } from './components/BuildView';
import { SettingsView } from './components/SettingsView';
import { SkillsTracker } from './components/SkillsTracker';
import { TokenTracker } from './components/TokenTracker';
import { Tooltips } from './components/Tooltips';

export function App() {
    const { state: s, toasts } = useStore();
    const ui = useUi();
    const lang = useLang();
    useEffect(() => { if (s) { applyPrefs(s.prefs, lang); } }, [s?.prefs.theme, s?.prefs.accent, lang]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!s) {
        return <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}><div className="row muted"><Loader2 size={18} className="spark" />Logic App Builder…</div></div>;
    }
    return (
        <div className="app">
            <Header s={s} />
            {!ui.settingsOpen && <Stepper s={s} />}
            <main className="main">
                {ui.settingsOpen ? <SettingsView s={s} /> : (
                    <>
                        {s.phase === 'setup' && <SetupView s={s} />}
                        {s.phase === 'outline' && <OutlineView s={s} />}
                        {s.phase === 'build' && <BuildView s={s} />}
                    </>
                )}
            </main>
            {ui.skillsOpen && <SkillsTracker s={s} />}
            {ui.tokensOpen && <TokenTracker s={s} />}
            <Tooltips />
            <div className="toasts" aria-live="polite">
                {toasts.map(t => (
                    <div key={t.id} className={`toast ${t.level}`}>
                        {t.level === 'error' ? <AlertCircle size={16} style={{ color: 'var(--err)' }} /> : t.level === 'warning' ? <AlertTriangle size={16} style={{ color: 'var(--warn)' }} /> : <Info size={16} style={{ color: 'var(--accent-text)' }} />}
                        <div style={{ flex: 1 }}>{t.text}</div>
                        <button className="btn ghost icon" onClick={() => dismissToast(t.id)} title="Close" aria-label="Close"><X size={12} /></button>
                    </div>
                ))}
            </div>
        </div>
    );
}
