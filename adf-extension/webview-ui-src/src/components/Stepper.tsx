/**
 * The hub bar on the left edge, as in ADF Studio: Home (the documents), the LLD outline, Author (the
 * pipeline), Monitor (AI calls and their cost), Manage (the settings) and the learning center (the skills).
 * Icons only until it is expanded.
 */
import { useState, type ReactNode } from 'react';
import { ChevronsLeft, ChevronsRight, Gauge, GraduationCap, House, ListTree, Pencil, Wrench } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { closeReplay, closeSettings, closeSkills, closeTokens, openSettings, openSkills, openTokens, useUi } from '../ui';

let wide = false;

export function Stepper({ s }: { s: SessionView }) {
    const t = useT();
    const ui = useUi();
    const [open, setOpen] = useState(wide);
    const phase = (id: SessionView['phase'], method: string) => () => {
        closeSettings();
        closeReplay();
        if (s.phase !== id) { void act(method); }
    };
    const page = ui.settingsOpen || ui.replayId ? undefined : s.phase;
    const items: Array<{ key: string; icon: ReactNode; name: string; about: string; active: boolean; enabled: boolean; go: () => void }> = [
        { key: 'setup', icon: <House size={18} />, name: t('adf.nav.home'), about: t('step.documents'), active: page === 'setup', enabled: true, go: phase('setup', 'backToSetup') },
        { key: 'outline', icon: <ListTree size={18} />, name: t('step.outline'), about: '', active: page === 'outline', enabled: !!s.analysis, go: phase('outline', 'backToOutline') },
        { key: 'build', icon: <Pencil size={18} />, name: t('adf.nav.author'), about: t('step.build'), active: page === 'build', enabled: s.phase === 'build' || s.canResumeBuild, go: phase('build', 'backToBuild') },
        { key: 'monitor', icon: <Gauge size={18} />, name: t('adf.nav.monitor'), about: t('header.tokensTitle'), active: ui.tokensOpen, enabled: true, go: () => (ui.tokensOpen ? closeTokens() : openTokens()) },
        { key: 'manage', icon: <Wrench size={18} />, name: t('adf.nav.manage'), about: t('header.settings'), active: ui.settingsOpen, enabled: true, go: () => openSettings() },
        { key: 'learn', icon: <GraduationCap size={18} />, name: t('adf.nav.learn'), about: t('adf.nav.learnAbout'), active: ui.skillsOpen, enabled: s.skills.ok, go: () => (ui.skillsOpen ? closeSkills() : openSkills()) },
    ];
    const toggle = t(open ? 'adf.nav.collapse' : 'adf.nav.expand');
    return (
        <nav className={cx('stepper', open && 'wide')} aria-label={t('adf.nav.label')}>
            <button type="button" className="rail-toggle" aria-expanded={open} title={toggle} aria-label={toggle} onClick={() => { wide = !open; setOpen(wide); }}>{open ? <ChevronsLeft size={16} className="flip-rtl" /> : <ChevronsRight size={16} className="flip-rtl" />}</button>
            {items.map(it => {
                const label = it.about ? `${it.name} — ${it.about}` : it.name;
                return (
                    <button key={it.key} type="button" data-step={it.key} className={cx('step', it.active && 'active')} disabled={!it.enabled} aria-current={it.active ? 'page' : undefined} title={label} aria-label={label} onClick={it.go}>
                        {it.icon}{open && <span className="step-label">{it.name}</span>}
                    </button>
                );
            })}
        </nav>
    );
}
