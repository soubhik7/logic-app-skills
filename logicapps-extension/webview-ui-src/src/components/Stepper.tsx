import { Fragment } from 'react';
import { Check } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { act } from '../api';
import { cx } from '../util';
import { useT } from '../i18n';
import { SlidePill } from './Motion';

export function Stepper({ s }: { s: SessionView }) {
    const t = useT();
    const hasLld = s.documents.some(d => d.role === 'lld');
    const items = [
        { key: 'setup', label: t('step.documents'), done: hasLld, enabled: true, go: () => act('backToSetup') },
        { key: 'outline', label: t('step.outline'), done: !!s.analysis, enabled: !!s.analysis, go: () => act('backToOutline') },
        { key: 'build', label: t('step.build'), done: !!s.saved || s.steps.length > 0, enabled: s.phase !== 'build' && s.canResumeBuild, go: () => act('backToBuild') },
        { key: 'save', label: t('step.save'), done: !!s.saved, enabled: s.phase !== 'build' && !!s.saved, go: () => act('backToBuild') },
    ];
    const activeKey = s.phase === 'build' && s.saved ? 'save' : s.phase;
    return (
        <nav className="stepper" aria-label="Progress">
            <SlidePill />
            {items.map((it, i) => {
                const active = it.key === activeKey;
                return (
                    <Fragment key={it.key}>
                        {i > 0 && <span className="step-sep" />}
                        <button className={cx('step', active && 'active', !active && it.done && 'done')} disabled={!it.enabled || active}
                            onClick={() => void it.go()} aria-current={active ? 'step' : undefined}>
                            <span className="num">{!active && it.done ? <Check size={12} /> : i + 1}</span>
                            {it.label}
                        </button>
                    </Fragment>
                );
            })}
        </nav>
    );
}
