import { useState } from 'react';
import { BookOpen, Trash2, FolderOpen, ChevronDown, ChevronRight, FileJson, Loader2, CheckCircle2, AlertCircle, CircleSlash, Activity, Layers, Eye, Award, RotateCcw } from 'lucide-react';
import type { SessionView, SkillActivityView, SkillGradeView, SkillUseView } from '@shared/types';
import { act, call, toast } from '../api';
import { cx, timeAgo } from '../util';
import { useT, type Key, type T } from '../i18n';
import { closeSkills } from '../ui';
import { Collapsible } from './common';
import { CountUp, Drawer, HeroStat, Reveal, SlidePill } from './Motion';

/** Host purposes are English ids; map the known ones to translations. */
const PURPOSES: Array<[RegExp, Key]> = [
    [/^skill rules/, 'purpose.rules'], [/^decision table/, 'purpose.dt'], [/^catalog shape → prompt/, 'purpose.shape'],
    [/^catalog shape → check/, 'purpose.check'], [/^catalog index/, 'purpose.index'], [/^catalog search/, 'purpose.search'],
    [/^ground recommendation/, 'purpose.ground'], [/^evidence registry/, 'purpose.registry'], [/^workflow skeleton/, 'purpose.skeleton'],
    [/^(skill → chat|catalog → chat)/, 'purpose.chat'], [/^project file/, 'purpose.project'], [/^project guideline/, 'purpose.guideline'],
];
function purpose(t: T, p: string): string {
    const hit = PURPOSES.find(([rx]) => rx.test(p));
    if (!hit) { return p; }
    const suffix = p.includes(':') ? p.slice(p.indexOf(':')) : '';
    return t(hit[1]) + suffix;
}

function openFile(file: string): void {
    call('openSkillFile', { file }).catch((e: Error) => toast(e.message, 'error'));
}

function StatusIcon({ status }: { status: SkillActivityView['status'] }) {
    if (status === 'running') { return <Loader2 size={14} className="spark" />; }
    if (status === 'done') { return <CheckCircle2 size={14} style={{ color: 'var(--ok)' }} />; }
    if (status === 'error') { return <AlertCircle size={14} style={{ color: 'var(--err)' }} />; }
    return <CircleSlash size={14} className="muted" />;
}

function Uses({ uses, t }: { uses: SkillUseView[]; t: T }) {
    const bySkill = new Map<string, SkillUseView[]>();
    for (const u of uses) { bySkill.set(u.skill, [...(bySkill.get(u.skill) ?? []), u]); }
    return (
        <div>
            {Array.from(bySkill.entries()).map(([skill, list]) => (
                <div key={skill} style={{ marginTop: 8 }}>
                    <div className="row" style={{ gap: 6 }}><BookOpen size={12} style={{ color: 'var(--accent-text)' }} /><span className="strong small mono" dir="ltr">{skill}</span><span className="tiny muted">· {list.length}</span></div>
                    {list.map((u, i) => (
                        <div key={`${u.file}|${u.item}|${u.purpose}`} className="use" style={{ animationDelay: `${Math.min(i, 10) * 30}ms` }}>
                            <div style={{ minWidth: 0 }}>
                                <div className="file" dir="ltr" title={u.file}>{u.file.replace(`${skill}/`, '')}</div>
                                {u.item && <div className="item" dir="ltr" title={u.item}>{u.item}</div>}
                                <div className="tiny muted">{purpose(t, u.purpose)}</div>
                            </div>
                            <button className="btn ghost icon" title={t('skills.open')} onClick={() => openFile(u.file)}><FileJson size={13} /></button>
                        </div>
                    ))}
                </div>
            ))}
        </div>
    );
}

const GRADE_TONE: Record<SkillGradeView['grade'], string> = { A: 'ok', B: 'ok', C: '', D: 'warn', F: 'err' };
const OUTCOME_ORDER = ['accepted', 'alternative', 'edited', 'refined', 'skipped', 'removed', 'judgePass', 'judgeFail'] as const;

export function GradeBadge({ g, t }: { g?: SkillGradeView; t: T }) {
    if (!g) { return null; }
    return <span className={cx('pill grade', GRADE_TONE[g.grade])} title={t('skills.gradeTitle', { grade: g.grade, score: g.score })}>{g.grade}</span>;
}

/** Every skill graded A–F: its own quality combined with how it worked in your builds. */
function Grades({ s, t, openIds, toggle }: { s: SessionView; t: T; openIds: Set<string>; toggle: (id: string) => void }) {
    const grades = s.skillGrades;
    const counts = (['A', 'B', 'C', 'D', 'F'] as const).map(l => [l, grades.filter(g => g.grade === l).length] as const);
    return (
        <div>
            <div className="row small wrap" style={{ gap: 6, marginBottom: 8 }}>
                <span className="muted" style={{ flex: '1 1 260px' }}>{t('skills.gradesSub')}</span>
                <button className="btn ghost sm" title={t('skills.gradeResetTitle')} onClick={() => void act('resetSkillGrades')}><RotateCcw size={12} />{t('skills.gradeReset')}</button>
            </div>
            <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
                {counts.map(([l, n]) => <span key={l} className={cx('pill', GRADE_TONE[l])}>{l} · {n}</span>)}
            </div>
            {grades.map(g => (
                <div key={g.skill} className="act">
                    <div className="act-head" onClick={() => toggle(`g:${g.skill}`)}>
                        {openIds.has(`g:${g.skill}`) ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}
                        <GradeBadge g={g} t={t} />
                        <span className="strong small mono ellipsis" dir="ltr" style={{ flex: 1 }} title={g.title}>{g.skill}</span>
                        <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{g.score}/100 · {t('skills.gradeQuality', { n: g.quality })} · {g.effectiveness !== undefined ? t('skills.gradeBuilds', { n: g.effectiveness, count: g.evidence }) : t('skills.gradeNoBuilds')}</span>
                    </div>
                    <div style={{ padding: '0 10px 8px' }}><div className="bar"><i style={{ width: `${g.score}%` }} /></div></div>
                    {openIds.has(`g:${g.skill}`) && (
                        <div className="act-body">
                            {g.title && <div className="small" style={{ marginTop: 6 }}>{g.title}</div>}
                            {g.evidence > 0 && (
                                <div className="row wrap" style={{ gap: 5, marginTop: 6 }}>
                                    {OUTCOME_ORDER.filter(o => g.outcomes[o]).map(o => <span key={o} className={cx('pill tiny', o === 'judgeFail' || o === 'removed' ? 'err' : o === 'refined' || o === 'skipped' ? 'warn' : 'ok')}>{t(`skills.outcome.${o}` as Key)} · {g.outcomes[o]}</span>)}
                                </div>
                            )}
                            {g.notes.length > 0 && <ul className="small muted" style={{ margin: '6px 0 0', paddingInlineStart: 18 }} dir="ltr">{g.notes.map(n => <li key={n}>{n}</li>)}</ul>}
                            {!g.notes.length && <div className="small muted" style={{ marginTop: 6 }}>{t('skills.gradeNoNotes')}</div>}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

/** This build session: how much of the library went to the AI so far (starts at zero with every new session). */
function SeenSummary({ s, t }: { s: SessionView; t: T }) {
    const seen = s.skillUsage.seen;
    const sk = s.skills;
    const share = (n: number, total: number) => (total > 0 ? Math.min(100, (100 * n) / total) : 0);
    return (
        <Collapsible id="skills.seen" card className="tok-card" title={<span className="row small" style={{ gap: 6 }}>
            {s.skillUsage.runningId ? <span className="live-dot" /> : <Eye size={13} className="muted" />}
            <span className="strong">{t('skills.seenTitle')}</span>
        </span>}>
            <div className="tok-tiles" style={{ marginBottom: 8 }}>
                <div className="tok-tile">
                    <div className="tiny muted">{t('skills.seenSkillsLabel')}</div>
                    <div className="tok-tile-value"><CountUp value={seen.skills.length} /><span className="small muted"> / {sk.skillCount}</span></div>
                    <div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${share(seen.skills.length, sk.skillCount)}%` }} /></div>
                </div>
                <div className="tok-tile">
                    <div className="tiny muted">{t('skills.seenEntriesLabel')}</div>
                    <div className="tok-tile-value"><CountUp value={seen.entries} /><span className="small muted"> / {sk.entryCount}</span></div>
                    <div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${share(seen.entries, sk.entryCount)}%` }} /></div>
                </div>
            </div>
            {seen.skills.length > 0 && (
                <div className="row wrap" style={{ gap: 5 }}>
                    {seen.skills.map(name => { const g = s.skillGrades.find(x => x.skill === name); return <span key={name} className="skill-chip" dir="ltr" title={g ? t('skills.gradeTitle', { grade: g.grade, score: g.score }) : undefined}><BookOpen size={10} />{name}{g ? <b style={{ marginInlineStart: 2 }}>{g.grade}</b> : null}</span>; })}
                </div>
            )}
            <div className="tiny muted" style={{ marginTop: 8 }}>{t('skills.seenRead', { skills: seen.readSkills, entries: seen.readEntries })}</div>
        </Collapsible>
    );
}

function ActivityRow({ a, t, open, onToggle }: { a: SkillActivityView; t: T; open: boolean; onToggle: () => void }) {
    const skills = new Set(a.uses.map(u => u.skill)).size;
    return (
        <div className={cx('act', a.status === 'running' && 'running')}>
            <div className="act-head" onClick={onToggle}>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}
                <StatusIcon status={a.status} />
                <span className={cx('kind-badge', a.kind)}>{t(`kind.${a.kind}` as Key)}</span>
                <span className="small ellipsis" style={{ flex: 1 }} title={a.label}>{a.label}</span>
                <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{t('skills.skillsCount', { n: skills })} · {t('skills.files', { n: new Set(a.uses.map(u => u.file)).size })} · {timeAgo(a.startedAt)}</span>
            </div>
            {open && (
                <div className="act-body">
                    {a.detail && <div className={cx('small', a.status === 'error' ? '' : 'muted')} style={{ color: a.status === 'error' ? 'var(--err)' : undefined, marginTop: 6 }}>{a.detail}</div>}
                    {a.uses.length ? <Uses uses={a.uses} t={t} /> : <div className="small muted" style={{ marginTop: 6 }}>—</div>}
                </div>
            )}
        </div>
    );
}

export function SkillsTracker({ s, embedded, closing }: { s: SessionView; embedded?: boolean; closing?: boolean }) {
    const t = useT();
    const u = s.skillUsage;
    const [openIds, setOpenIds] = useState<Set<string>>(new Set());
    const [tab, setTab] = useState<'activity' | 'skills' | 'grades'>('activity');
    const focus = u.activities.find(a => a.id === u.runningId) ?? u.activities.find(a => a.kind !== 'checks');
    const maxCount = Math.max(1, ...u.skills.map(x => x.count));
    const toggle = (id: string) => setOpenIds(prev => { const n = new Set(prev); if (n.has(id)) { n.delete(id); } else { n.add(id); } return n; });

    const body = (
        <>
            {!embedded && (
                <div className="small muted row wrap" style={{ marginBottom: 12, gap: 8 }}>
                    <span>{t('skills.source')}: <b>{s.skills.source}</b> · {s.skills.version}</span>
                    <span className="mono ellipsis" dir="ltr" title={s.skills.root} style={{ maxWidth: '100%' }}>{s.skills.root}</span>
                </div>
            )}
            {s.skills.ok && <SeenSummary s={s} t={t} />}
            {u.activities.length === 0 ? (
                <>
                    <div className="banner info small" style={{ marginBottom: 12 }}><Activity size={15} /><div>{t('skills.none')}</div></div>
                    {s.skillGrades.length > 0 && <><div className="small strong row" style={{ gap: 6, marginBottom: 8 }}><Award size={13} />{t('skills.grades')}</div><Grades s={s} t={t} openIds={openIds} toggle={toggle} /></>}
                </>
            ) : (
                <>
                    {focus && (
                        <Collapsible id="skills.latest" title={<span className="strong small">{focus.status === 'running' ? t('skills.now') : t('skills.latest')}</span>}>
                        <div className={cx('act', focus.status === 'running' && 'running')} style={{ marginBottom: 14 }}>
                            <div className="act-head" style={{ cursor: 'default' }}>
                                {focus.status === 'running' ? <span className="live-dot" /> : <StatusIcon status={focus.status} />}
                                <span className="strong small">{focus.status === 'running' ? t('skills.now') : t('skills.latest')}</span>
                                <span className={cx('kind-badge', focus.kind)}>{t(`kind.${focus.kind}` as Key)}</span>
                                <span className="small ellipsis" style={{ flex: 1 }}>{focus.label}</span>
                                <span className="tiny muted">{t(`status.${focus.status}` as Key)}</span>
                            </div>
                            <div className="act-body">
                                <div className="row wrap" style={{ gap: 5, marginTop: 8 }}>
                                    {Array.from(new Set(focus.uses.map(x => x.skill))).map((sk, i) => <span key={sk} className="skill-chip" style={{ animationDelay: `${i * 50}ms` }} dir="ltr"><BookOpen size={10} />{sk}</span>)}
                                </div>
                                <Uses uses={focus.uses} t={t} />
                            </div>
                        </div>
                        </Collapsible>
                    )}
                    <Collapsible id="skills.list" title={<span className="small strong">{t('skills.activity')} · {t('skills.bySkill')} · {t('skills.grades')}</span>}>
                    <div className="tabs" style={{ padding: 0, marginBottom: 10 }}>
                        <SlidePill line radius={2} />
                        <button className={cx('tab', tab === 'activity' && 'on')} onClick={() => setTab('activity')}><Activity size={13} />{t('skills.activity')}<span className="count">{u.activities.length}</span></button>
                        <button className={cx('tab', tab === 'skills' && 'on')} onClick={() => setTab('skills')}><Layers size={13} />{t('skills.bySkill')}<span className="count">{u.skills.length}</span></button>
                        <button className={cx('tab', tab === 'grades' && 'on')} onClick={() => setTab('grades')}><Award size={13} />{t('skills.grades')}<span className="count">{s.skillGrades.length}</span></button>
                    </div>
                    <Reveal k={tab}>
                    {tab === 'grades' && <Grades s={s} t={t} openIds={openIds} toggle={toggle} />}
                    {tab === 'activity' && u.activities.map(a => <ActivityRow key={a.id} a={a} t={t} open={openIds.has(a.id)} onToggle={() => toggle(a.id)} />)}
                    {tab === 'skills' && u.skills.map(sk => (
                        <div key={sk.skill} className="act">
                            <div className="act-head" onClick={() => toggle(`s:${sk.skill}`)}>
                                {openIds.has(`s:${sk.skill}`) ? <ChevronDown size={14} /> : <ChevronRight size={14} className="flip-rtl" />}
                                <BookOpen size={13} style={{ color: 'var(--accent-text)' }} />
                                <GradeBadge g={s.skillGrades.find(x => x.skill === sk.skill)} t={t} />
                                <span className="strong small mono ellipsis" dir="ltr" style={{ flex: 1 }}>{sk.skill}</span>
                                <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{t('skills.reads', { n: sk.count })} · {t('skills.files', { n: sk.files.length })}</span>
                            </div>
                            <div style={{ padding: '0 10px 8px' }}><div className="bar"><i style={{ width: `${(sk.count / maxCount) * 100}%` }} /></div></div>
                            {openIds.has(`s:${sk.skill}`) && (
                                <div className="act-body">
                                    {sk.files.map(f => (
                                        <div key={f.file} className="use">
                                            <div style={{ minWidth: 0 }}>
                                                <div className="file" dir="ltr" title={f.file}>{f.file}</div>
                                                {f.items.length > 0 && <div className="item" dir="ltr">{f.items.map(i => `${i.item}${i.count > 1 ? ` ×${i.count}` : ''}`).join(' · ')}</div>}
                                                <div className="tiny muted">{t('skills.reads', { n: f.count })} · {timeAgo(f.lastAt)}</div>
                                            </div>
                                            <button className="btn ghost icon" title={t('skills.open')} onClick={() => openFile(f.file)}><FileJson size={13} /></button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                    </Reveal>
                    </Collapsible>
                </>
            )}
        </>
    );

    if (embedded) {
        return (
            <div>
                <div className="row small muted" style={{ marginBottom: 8 }}>
                    <span>{t('skills.sub')}</span><div className="spacer" />
                    <span>{t('skills.total', { n: u.totalReads })}</span>
                    <button className="btn ghost sm" onClick={() => void act('clearSkillUsage')}><Trash2 size={12} />{t('skills.clear')}</button>
                </div>
                {body}
            </div>
        );
    }
    const seen = u.seen;
    const share = (n: number, total: number) => (total > 0 ? (100 * n) / total : 0);
    return (
        <Drawer closing={closing} onClose={closeSkills} label={t('skills.title')} icon={<BookOpen size={16} />}
            title={t('skills.title')} sub={t('skills.sub')}
            actions={<>
                <button className="btn ghost sm" onClick={() => void act('selectSkillsFolder')} title={t('skills.changeFolder')}><FolderOpen size={13} /></button>
                <button className="btn ghost sm" onClick={() => void act('clearSkillUsage')}><Trash2 size={13} />{t('skills.clear')}</button>
            </>}
            hero={<>
                <HeroStat label={t('skills.seenSkillsLabel')} value={seen.skills.length} unit={` / ${s.skills.skillCount}`} meter={share(seen.skills.length, s.skills.skillCount)} />
                <HeroStat label={t('skills.seenEntriesLabel')} value={seen.entries} unit={` / ${s.skills.entryCount}`} meter={share(seen.entries, s.skills.entryCount)} />
                <HeroStat label={t('tok.session')} value={u.totalReads} format={n => t('skills.reads', { n: Math.round(n) })} sub={u.runningId ? <span className="row" style={{ gap: 6 }}><span className="live-dot" />{t('skills.now')}</span> : undefined} />
            </>}>
            {body}
        </Drawer>
    );
}
