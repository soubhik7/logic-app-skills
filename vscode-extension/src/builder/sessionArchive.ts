/**
 * Snapshots of finished build sessions, so an earlier session can be opened again read-only: its
 * workflows (canvas + workflow.json), the steps it accepted, its decision log, its LLD outline and
 * the documents it was built from.
 *
 * One JSON file per session in the workspace's own storage folder (this machine, this workspace —
 * like the response cache: the snapshots hold workspace data). Document text is never kept, only
 * the redacted preview the panel already shows. Pure — no vscode import.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { AcceptedStep, Analysis, DecisionEntry, DocView, JudgeView, SavedView, SettingsView } from '../shared/types';
import type { WorkflowDoc } from './workflowModel';

export const MAX_SNAPSHOTS = 100;
const MAX_DECISIONS = 500;

export interface SnapshotWorkflow {
    name: string;
    workflow: WorkflowDoc;
    steps: AcceptedStep[];
    saved?: SavedView;
    judges?: JudgeView[];
    /** It was on the canvas when the session ended. */
    current: boolean;
}

export interface SessionSnapshot {
    v: 1;
    sessionId: string;
    savedAt: number;
    title: string;
    project?: string;
    workspace?: string;
    settings: SettingsView;
    documents: DocView[];
    analysis?: Analysis;
    workflows: SnapshotWorkflow[];
    decisions: DecisionEntry[];
    skillsSeen: string[];
}

/** File-safe session id (ids are made by newId: letters, digits and dashes). */
const fileOf = (id: string) => `${id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}.json`;

/** True when the workflow has a trigger or at least one action. */
export function hasContent(w: WorkflowDoc): boolean {
    const def = w.definition as { triggers?: object; actions?: object };
    return Object.keys(def.triggers ?? {}).length + Object.keys(def.actions ?? {}).length > 0;
}

export class SessionArchive {
    /** Session ids that have a snapshot here, with when it was saved. */
    private index = new Map<string, number>();

    constructor(private readonly dir: string | undefined) {
        if (!dir) { return; }
        try {
            for (const f of fs.readdirSync(dir)) {
                if (!f.endsWith('.json')) { continue; }
                try { this.index.set(f.slice(0, -5), fs.statSync(path.join(dir, f)).mtimeMs); } catch { /* gone meanwhile */ }
            }
        } catch { /* no folder yet */ }
    }

    /** Snapshots can be kept (the workspace has a storage folder). */
    get enabled(): boolean { return !!this.dir; }

    has(sessionId: string): boolean { return this.index.has(fileOf(sessionId).slice(0, -5)); }

    get count(): number { return this.index.size; }

    /** Writes the snapshot (replacing an older one of the same session); the oldest go past MAX_SNAPSHOTS. */
    save(s: SessionSnapshot): boolean {
        if (!this.dir) { return false; }
        const snap: SessionSnapshot = { ...s, decisions: s.decisions.slice(-MAX_DECISIONS) };
        try {
            fs.mkdirSync(this.dir, { recursive: true });
            const file = fileOf(snap.sessionId);
            const tmp = path.join(this.dir, `${file}.tmp`);
            fs.writeFileSync(tmp, JSON.stringify(snap));
            fs.renameSync(tmp, path.join(this.dir, file));
            this.index.set(file.slice(0, -5), snap.savedAt);
        } catch { return false; }
        this.prune();
        return true;
    }

    load(sessionId: string): SessionSnapshot | undefined {
        if (!this.dir || !this.has(sessionId)) { return undefined; }
        try {
            const raw = JSON.parse(fs.readFileSync(path.join(this.dir, fileOf(sessionId)), 'utf8')) as Partial<SessionSnapshot>;
            if (raw?.v !== 1 || typeof raw.sessionId !== 'string' || !Array.isArray(raw.workflows)) { return undefined; }
            return {
                ...raw,
                documents: Array.isArray(raw.documents) ? raw.documents : [],
                decisions: Array.isArray(raw.decisions) ? raw.decisions : [],
                skillsSeen: Array.isArray(raw.skillsSeen) ? raw.skillsSeen : [],
            } as SessionSnapshot;
        } catch { return undefined; }
    }

    /** Deletes every snapshot (with Clear history). */
    clear(): void {
        if (!this.dir) { return; }
        for (const id of this.index.keys()) { try { fs.rmSync(path.join(this.dir, `${id}.json`), { force: true }); } catch { /* already gone */ } }
        this.index.clear();
    }

    private prune(): void {
        if (!this.dir || this.index.size <= MAX_SNAPSHOTS) { return; }
        const oldest = [...this.index.entries()].sort((a, b) => a[1] - b[1]).slice(0, this.index.size - MAX_SNAPSHOTS);
        for (const [id] of oldest) {
            try { fs.rmSync(path.join(this.dir, `${id}.json`), { force: true }); } catch { /* already gone */ }
            this.index.delete(id);
        }
    }
}
