/**
 * Live tracker of which governed skills — and which of their files and entries — the builder is
 * using: per activity (LLD analysis, each recommendation, built-in checks, save, @logicapp chat,
 * Copilot agent tools) and as running totals per skill and per file.
 *
 * SkillsLibrary reports every read through `record()`. Attribution is by a synchronous capture
 * window (`within`): prompt building, validation and file writing are synchronous, so a chat or
 * tool call that runs while a recommendation awaits the model is never mixed into it.
 */
import type { SkillActivityView, SkillUsageView, SkillUseView } from '../shared/types';

export type ActivityKind = SkillActivityView['kind'];
export interface UseInput { skill: string; file: string; item?: string; purpose: string }

const MAX_ACTIVITIES = 40;
/** Reads whose content went into an AI request (prompt, @logicapp chat, Copilot agent tool) — not local checks. */
const TO_AI = /→ (?:prompt|chat)|chat \/ agent/;
/** Not a governed skill (project guideline pages are tracked under this name). */
const NOT_A_SKILL = new Set(['project-guidelines']);
const MAX_USES_PER_ACTIVITY = 120;
const MAX_ITEMS_PER_FILE = 200;

interface FileTotal { count: number; lastAt: number; items: Map<string, number> }
interface SkillTotal { count: number; lastAt: number; files: Map<string, FileTotal> }

export class SkillUsageTracker {
    private activities: SkillActivityView[] = [];
    private current: SkillActivityView | undefined;
    private totals = new Map<string, SkillTotal>();
    private seq = 0;
    private readonly seenSkills = new Set<string>();
    private readonly seenEntries = new Set<string>();
    private readonly readSkills = new Set<string>();
    private readonly readEntries = new Set<string>();
    /** Is this item a catalog entry id? (Set by the controller from the loaded library; side-effect free.) */
    public isEntry: (item: string) => boolean = () => false;
    /** Called after every change (the controller re-renders the panel). */
    public onChange: () => void = () => undefined;

    /** Starts an activity. A fixed `id` updates that activity in place (used for live checks). */
    begin(kind: ActivityKind, label: string, id?: string): SkillActivityView {
        let a = id ? this.activities.find(x => x.id === id) : undefined;
        if (a) {
            a.label = label;
            a.status = 'running';
            a.startedAt = Date.now();
            a.endedAt = undefined;
            a.uses = [];
            this.activities = [a, ...this.activities.filter(x => x !== a)];
        } else {
            a = { id: id ?? `a${++this.seq}`, kind, label, status: 'running', startedAt: Date.now(), uses: [] };
            this.activities.unshift(a);
            if (this.activities.length > MAX_ACTIVITIES) { this.activities.length = MAX_ACTIVITIES; }
        }
        this.onChange();
        return a;
    }

    /** Attributes every skill read made by `fn` (synchronous) to `activity`. */
    within<T>(activity: SkillActivityView, fn: () => T): T {
        const prev = this.current;
        this.current = activity;
        try { return fn(); } finally { this.current = prev; }
    }

    end(activity: SkillActivityView, status: SkillActivityView['status'], detail?: string): void {
        activity.status = status;
        activity.endedAt = Date.now();
        if (detail) { activity.detail = detail.slice(0, 300); }
        this.onChange();
    }

    /** begin + within + end for a synchronous unit of work. */
    run<T>(kind: ActivityKind, label: string, fn: () => T, id?: string): T {
        const a = this.begin(kind, label, id);
        try {
            const r = this.within(a, fn);
            this.end(a, 'done');
            return r;
        } catch (e) {
            this.end(a, 'error', (e as Error).message);
            throw e;
        }
    }

    record(u: UseInput): void {
        const a = this.current;
        const now = Date.now();
        if (!NOT_A_SKILL.has(u.skill)) {
            const entry = !!u.item && this.isEntry(u.item);
            this.readSkills.add(u.skill);
            if (entry) { this.readEntries.add(u.item!); }
            if (TO_AI.test(u.purpose)) {
                this.seenSkills.add(u.skill);
                if (entry) { this.seenEntries.add(u.item!); }
            }
        }
        if (a) {
            const dup = a.uses.find(x => x.file === u.file && x.item === u.item && x.purpose === u.purpose);
            if (dup) { return; }
            if (a.uses.length < MAX_USES_PER_ACTIVITY) { a.uses.push({ ...u, at: now } as SkillUseView); }
        }
        let s = this.totals.get(u.skill);
        if (!s) { s = { count: 0, lastAt: now, files: new Map() }; this.totals.set(u.skill, s); }
        s.count++;
        s.lastAt = now;
        let f = s.files.get(u.file);
        if (!f) { f = { count: 0, lastAt: now, items: new Map() }; s.files.set(u.file, f); }
        f.count++;
        f.lastAt = now;
        if (u.item) {
            f.items.set(u.item, (f.items.get(u.item) ?? 0) + 1);
            // Keep the per-file item list bounded in long sessions (e.g. many distinct catalog searches).
            if (f.items.size > MAX_ITEMS_PER_FILE) {
                const least = Array.from(f.items.entries()).sort((x, y) => x[1] - y[1]).slice(0, f.items.size - MAX_ITEMS_PER_FILE);
                for (const [k] of least) { f.items.delete(k); }
            }
        }
    }

    reset(): void {
        this.activities = this.activities.filter(a => a.status === 'running');
        this.totals.clear();
        for (const s of [this.seenSkills, this.seenEntries, this.readSkills, this.readEntries]) { s.clear(); }
        this.onChange();
    }

    view(): SkillUsageView {
        const skills = Array.from(this.totals.entries())
            .map(([skill, t]) => ({
                skill,
                count: t.count,
                lastAt: t.lastAt,
                files: Array.from(t.files.entries())
                    .map(([file, f]) => ({
                        file,
                        count: f.count,
                        lastAt: f.lastAt,
                        items: Array.from(f.items.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([item, count]) => ({ item, count })),
                    }))
                    .sort((a, b) => b.count - a.count),
            }))
            .sort((a, b) => b.lastAt - a.lastAt || b.count - a.count);
        const running = this.activities.find(a => a.status === 'running' && a.kind !== 'checks');
        return {
            activities: this.activities.map(a => ({ ...a, uses: [...a.uses] })),
            skills,
            runningId: running?.id,
            totalReads: skills.reduce((n, s) => n + s.count, 0),
            seen: { skills: [...this.seenSkills].sort(), entries: this.seenEntries.size, readSkills: this.readSkills.size, readEntries: this.readEntries.size },
        };
    }
}
