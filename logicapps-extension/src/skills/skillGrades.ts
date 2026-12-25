/**
 * Skill grading: one A–F grade per governed skill, combining
 *
 *   quality        how trustworthy the skill is on its own — approved or proposed, eval coverage
 *                  (activation / product / NFR evals, rubric, fixtures), rules and decision tables,
 *                  and the verification tier of the catalog entries it owns;
 *   effectiveness  how well it works in real builds — every recommendation that applied its rules
 *                  or entries was accepted as is, edited, refined, skipped or removed later, and the
 *                  judges passed or failed findings that cite its rules.
 *
 * With little build evidence the grade leans on quality; the more decisions there are, the more
 * they count (up to 70 %). Effectiveness is smoothed towards a neutral prior, so one bad step does
 * not fail a skill. Evidence is kept on this machine across sessions. Pure — no vscode import.
 */
import type { SkillGradeView } from '../shared/types';
import type { SkillsLibrary } from './skillsLibrary';

export type GradeOutcome = 'accepted' | 'alternative' | 'edited' | 'refined' | 'skipped' | 'removed' | 'judgePass' | 'judgeFail';

/** How much each outcome says the skill helped (1 = exactly right, 0 = wrong). */
export const OUTCOME_SCORE: Record<GradeOutcome, number> = {
    accepted: 1, alternative: 0.9, edited: 0.65, refined: 0.35, skipped: 0.4, removed: 0.15, judgePass: 1, judgeFail: 0,
};
const OUTCOMES = Object.keys(OUTCOME_SCORE) as GradeOutcome[];
const PRIOR = 0.75;
const PRIOR_WEIGHT = 3;
const MAX_EVIDENCE_WEIGHT = 0.7;

/** Verification tiers of catalog entries → how far an entry can be trusted. */
const TIER_SCORE: Record<string, number> = { verifiedInRepo: 1, coreWdl: 1, skillGuidance: 0.7, documentedUnverified: 0.4 };

interface Evidence { n: number; sum: number; counts: Partial<Record<GradeOutcome, number>>; lastAt: number }

export interface Quality { score: number; notes: string[] }

/** Quality of one skill from its own content (0–1) and the reasons it is not perfect. */
export function skillQuality(lib: SkillsLibrary, name: string): Quality {
    const s = lib.getSkill(name);
    if (!s) { return { score: 0, notes: ['not found in the library'] }; }
    const notes: string[] = [];
    const status = String(s.status ?? '').toLowerCase();
    const statusScore = status === 'approved' ? 1 : status === 'proposed' ? 0.6 : status === 'deprecated' ? 0.2 : 0.5;
    if (status !== 'approved') { notes.push(status ? `status ${status}, not approved` : 'no status'); }

    const evals = new Set(lib.skillEvals(name));
    const parts: Array<[string, number]> = [['activation.json', 0.25], ['product.json', 0.25], ['nfr.json', 0.2], ['rubric.md', 0.15], ['fixtures', 0.15]];
    const evalScore = parts.reduce((n, [f, w]) => n + (evals.has(f) ? w : 0), 0);
    const missing = parts.filter(([f]) => !evals.has(f)).map(([f]) => f.replace(/\.(json|md)$/, ''));
    if (missing.length === parts.length) { notes.push('no evals'); } else if (missing.length) { notes.push(`no ${missing.join(' / ')} eval`); }

    const rules = (s.rules ?? []).filter(r => r && typeof r.id === 'string');
    const tables = s.decisionTables ?? [];
    const rulesScore = (rules.length ? 0.5 : 0) + 0.3 * Math.min(1, rules.length / 10) + (tables.length ? 0.2 : 0);
    if (!rules.length) { notes.push('no rules with ids'); } else if (!tables.length) { notes.push('no decision tables'); }

    const entries = lib.entriesOfSkill(name);
    let entryScore: number | undefined;
    if (entries.length) {
        entryScore = entries.reduce((n, e) => n + (TIER_SCORE[e.verification?.tier ?? ''] ?? 0.3), 0) / entries.length;
        const weak = entries.filter(e => (TIER_SCORE[e.verification?.tier ?? ''] ?? 0.3) < 0.7).length;
        if (weak) { notes.push(`${weak} of ${entries.length} catalog entries unverified`); }
    }
    const weights: Array<[number, number]> = [[statusScore, 0.25], [evalScore, 0.25], [rulesScore, 0.2], ...(entryScore !== undefined ? [[entryScore, 0.3] as [number, number]] : [])];
    const total = weights.reduce((n, [, w]) => n + w, 0);
    return { score: weights.reduce((n, [v, w]) => n + v * w, 0) / total, notes };
}

export function letter(score: number): SkillGradeView['grade'] {
    return score >= 0.9 ? 'A' : score >= 0.8 ? 'B' : score >= 0.7 ? 'C' : score >= 0.6 ? 'D' : 'F';
}

/** Rule-like ids in judge text ("violates TRG-02", "ERR-DT-retry"). */
export function ruleIdsIn(text: string): string[] {
    return [...new Set(text.match(/\b[A-Z][A-Z0-9]{1,7}-(?:[A-Z]{1,4}-)?[A-Za-z0-9]{1,24}\b/g) ?? [])];
}

/** Build evidence per skill (kept in VS Code global state). */
export class SkillGradeBook {
    private data = new Map<string, Evidence>();

    constructor(saved?: unknown) {
        const skills = (saved as { v?: number; skills?: Record<string, unknown> } | undefined)?.skills;
        if (!skills || typeof skills !== 'object') { return; }
        for (const [name, raw] of Object.entries(skills)) {
            const e = raw as Partial<Evidence>;
            if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(name) || !e || typeof e !== 'object') { continue; }
            const counts: Partial<Record<GradeOutcome, number>> = {};
            for (const o of OUTCOMES) { const c = Number(e.counts?.[o]); if (Number.isFinite(c) && c > 0) { counts[o] = Math.floor(c); } }
            const n = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
            if (!n) { continue; }
            const sum = OUTCOMES.reduce((a, o) => a + (counts[o] ?? 0) * OUTCOME_SCORE[o], 0);
            this.data.set(name, { n, sum, counts, lastAt: Number(e.lastAt) || 0 });
        }
    }

    /** Records one outcome for every skill that shaped the step (each skill once). */
    record(skills: Iterable<string>, outcome: GradeOutcome, at = Date.now()): void {
        for (const name of new Set(skills)) {
            const e = this.data.get(name) ?? { n: 0, sum: 0, counts: {}, lastAt: at };
            e.n++;
            e.sum += OUTCOME_SCORE[outcome];
            e.counts[outcome] = (e.counts[outcome] ?? 0) + 1;
            e.lastAt = at;
            this.data.set(name, e);
        }
    }

    evidence(name: string): Evidence | undefined { return this.data.get(name); }

    clear(): void { this.data.clear(); }

    snapshot(): { v: 1; skills: Record<string, { counts: Partial<Record<GradeOutcome, number>>; lastAt: number }> } {
        return { v: 1, skills: Object.fromEntries([...this.data].map(([k, e]) => [k, { counts: e.counts, lastAt: e.lastAt }])) };
    }
}

/** Effectiveness 0–1 smoothed towards the prior, and how much weight the evidence gets. */
export function effectiveness(e: Evidence | undefined): { score?: number; weight: number } {
    if (!e?.n) { return { weight: 0 }; }
    return { score: (e.sum + PRIOR * PRIOR_WEIGHT) / (e.n + PRIOR_WEIGHT), weight: Math.min(MAX_EVIDENCE_WEIGHT, e.n / (e.n + 5)) };
}

/** Grades of every skill, best first. `quality` is cached by the caller per library load. */
export function gradeSkills(lib: SkillsLibrary, book: SkillGradeBook, quality: (name: string) => Quality): SkillGradeView[] {
    return lib.listSkills().map(s => {
        const q = quality(s.name);
        const ev = book.evidence(s.name);
        const eff = effectiveness(ev);
        const score = eff.score === undefined ? q.score : eff.weight * eff.score + (1 - eff.weight) * q.score;
        return {
            skill: s.name,
            title: s.title,
            grade: letter(score),
            score: Math.round(score * 100),
            quality: Math.round(q.score * 100),
            ...(eff.score !== undefined ? { effectiveness: Math.round(eff.score * 100) } : {}),
            evidence: ev?.n ?? 0,
            outcomes: { ...(ev?.counts ?? {}) },
            notes: q.notes,
        };
    }).sort((a, b) => b.score - a.score || a.skill.localeCompare(b.skill));
}
