import { useEffect, useLayoutEffect, useRef } from 'react';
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
import { SessionReplay } from './components/SessionReplay';
import { Tooltips } from './components/Tooltips';
import { installMagnetic, revealStagger, shake, usePresence, useReveal } from './motion';
import type { Toast } from './api';

/** Error toasts give a short shake when they arrive. */
function ToastShake({ t }: { t: Toast }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => { if (t.level === 'error') { const el = ref.current?.closest('.toast'); setTimeout(() => shake(el), 260); } }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps
    return <span ref={ref} hidden />;
}

export function App() {
    const { state: s, toasts } = useStore();
    const ui = useUi();
    const lang = useLang();
    useEffect(() => { if (s) { applyPrefs(s.prefs, lang); } }, [s?.prefs.theme, s?.prefs.accent, lang]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => installMagnetic(), []);
    // Drawers stay mounted for their exit animation.
    const skillsDrawer = usePresence(ui.skillsOpen, 280);
    const tokensDrawer = usePresence(ui.tokensOpen, 280);
    // Each view's cards rise in one after another when the view changes.
    const view = !s ? 'loading' : ui.replayId ? `replay:${ui.replayId}` : ui.settingsOpen ? 'settings' : s.phase;
    const mainRef = useReveal<HTMLElement>(view, '.page > *, .page .card, .page .banner, .settings');
    // The header's items drop in once, on first paint.
    const shell = useRef<HTMLDivElement>(null);
    const ready = !!s;
    useLayoutEffect(() => {
        if (ready && shell.current) { revealStagger([...shell.current.querySelectorAll('.header > *')], { y: -10, stagger: 0.03, duration: 0.5 }); }
    }, [ready]);

    if (!s) {
        return <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}><div className="row muted"><Loader2 size={18} className="spark" />ADF Pipeline Builder…</div></div>;
    }
    return (
        <div className="app" ref={shell}>
            <Header s={s} />
            <div className="shell">
                <Stepper s={s} />
                <main className="main" ref={mainRef}>
                    {ui.replayId ? <SessionReplay s={s} id={ui.replayId} /> : ui.settingsOpen ? <SettingsView s={s} /> : (
                        <>
                            {s.phase === 'setup' && <SetupView s={s} />}
                            {s.phase === 'outline' && <OutlineView s={s} />}
                            {s.phase === 'build' && <BuildView s={s} />}
                        </>
                    )}
                </main>
            </div>
            {skillsDrawer.mounted && <SkillsTracker s={s} closing={skillsDrawer.closing} />}
            {tokensDrawer.mounted && <TokenTracker s={s} closing={tokensDrawer.closing} />}
            <Tooltips />
            <div className="toasts" aria-live="polite">
                {toasts.map(t => (
                    <div key={t.id} className={`toast ${t.level}`}>
                        <ToastShake t={t} />
                        {t.level === 'error' ? <AlertCircle size={16} style={{ color: 'var(--err)' }} /> : t.level === 'warning' ? <AlertTriangle size={16} style={{ color: 'var(--warn)' }} /> : <Info size={16} style={{ color: 'var(--accent-text)' }} />}
                        <div style={{ flex: 1 }}>{t.text}</div>
                        <button className="btn ghost icon" onClick={() => dismissToast(t.id)} title="Close" aria-label="Close"><X size={12} /></button>
                    </div>
                ))}
            </div>
        </div>
    );
}
