/**
 * Completing shared project files that already exist (host.json, connections.json, settings files)
 * with what a saved workflow needs — only when the engineer asks, after seeing the changes.
 *
 * Additive only: missing connections, keys and settings rows are added; an existing value is never
 * changed (a different value is listed as a conflict for the engineer). Each file is copied to
 * <project>.versions/_config/<time>/ first (beside the project, so the copy is not deployed), and
 * its indentation, line endings and byte-order mark are kept.
 * Pure Node (no vscode import).
 */
import * as fs from 'fs';
import * as path from 'path';
import { assertInsideWorkspace, type ProjectConfigFile, type WritePlan } from './projectWriter';

export interface ConfigChange {
    file: string;
    /** Entries that would be added (path → value). */
    add: Array<{ path: string; value: unknown }>;
    /** Same entry, different value: never changed, only reported. */
    conflicts: Array<{ path: string; existing: unknown; wanted: unknown }>;
    /** The file could not be read as JSON — it is left alone. */
    error?: string;
    /** The merged JSON text (when there is something to add). */
    merged?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

interface FileText { text: string; bom: boolean; eol: string; indent: string | number }

function readText(file: string): FileText {
    const raw = fs.readFileSync(file, 'utf8');
    const bom = raw.charCodeAt(0) === 0xfeff;
    const text = bom ? raw.slice(1) : raw;
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const m = /\n([ \t]+)\S/.exec(text);
    return { text, bom, eol, indent: m ? (m[1].includes('\t') ? '\t' : m[1].length) : 2 };
}

function addMissing(existing: Record<string, unknown>, wanted: Record<string, unknown>, prefix: string, depth: number, maxDepth: number, change: ConfigChange): void {
    for (const [k, v] of Object.entries(wanted)) {
        const p = prefix ? `${prefix}.${k}` : k;
        if (!(k in existing)) { existing[k] = v; change.add.push({ path: p, value: v }); continue; }
        const cur = existing[k];
        if (isObj(cur) && isObj(v) && depth + 1 < maxDepth) { addMissing(cur, v, p, depth + 1, maxDepth, change); continue; }
        if (isObj(cur) && isObj(v)) { continue; } // an existing connection is the project's own: never compared field by field
        if (JSON.stringify(cur) !== JSON.stringify(v)) { change.conflicts.push({ path: p, existing: cur, wanted: v }); }
    }
}

/** What completing one existing file would add (nothing is written). */
export function planConfigChange(f: ProjectConfigFile): ConfigChange {
    const change: ConfigChange = { file: f.file, add: [], conflicts: [] };
    let ft: FileText;
    let existing: unknown;
    try {
        ft = readText(f.file);
        existing = JSON.parse(ft.text);
    } catch (e) {
        change.error = `not readable as JSON (${(e as Error).message.slice(0, 120)}) — left unchanged`;
        return change;
    }
    if (f.kind === 'settings') {
        if (!Array.isArray(existing) || !Array.isArray(f.value)) { change.error = 'not a settings array — left unchanged'; return change; }
        const names = new Set(existing.filter(isObj).map(r => String(r.name ?? '').toLowerCase()));
        for (const row of f.value.filter(isObj)) {
            if (!names.has(String(row.name ?? '').toLowerCase())) { existing.push(row); change.add.push({ path: String(row.name), value: row }); }
        }
    } else {
        if (!isObj(existing) || !isObj(f.value)) { change.error = 'not a JSON object — left unchanged'; return change; }
        // connections.json: whole connections are added (depth 2); host.json: any missing key.
        addMissing(existing, f.value, '', 0, f.kind === 'connections' ? 2 : 12, change);
    }
    if (change.add.length) {
        const body = JSON.stringify(existing, null, ft.indent).replace(/\n/g, ft.eol);
        change.merged = `${ft.bom ? '﻿' : ''}${body}${ft.text.endsWith('\n') ? ft.eol : ''}`;
    }
    return change;
}

/** Planned changes for every shared file that exists (missing files are created by writeProject). */
export function planConfigChanges(files: ProjectConfigFile[]): ConfigChange[] {
    return files.filter(f => fs.existsSync(f.file)).map(planConfigChange).filter(c => c.add.length || c.conflicts.length || c.error);
}

/**
 * Writes the planned additions, each file backed up first. Re-reads every file and plans again so
 * a change made in the meantime is never lost; returns the backup folder and the files written.
 */
export function applyConfigChanges(plan: WritePlan, files: ProjectConfigFile[], now = new Date()): { backupDir: string; written: string[] } {
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(path.dirname(plan.projectDir), `${path.basename(plan.projectDir)}.versions`, '_config', stamp);
    const written: string[] = [];
    for (const f of files) {
        if (!fs.existsSync(f.file)) { continue; }
        const c = planConfigChange(f);
        if (!c.merged) { continue; }
        assertInsideWorkspace(plan.workspaceRoot, f.file);
        assertInsideWorkspace(plan.workspaceRoot, backupDir);
        const st = fs.lstatSync(f.file);
        if (!st.isFile()) { throw new Error(`${path.basename(f.file)} is not a regular file (a link?) — nothing was changed`); }
        fs.mkdirSync(backupDir, { recursive: true });
        fs.copyFileSync(f.file, path.join(backupDir, path.basename(f.file)), fs.constants.COPYFILE_EXCL);
        fs.writeFileSync(f.file, c.merged, 'utf8');
        written.push(f.file);
    }
    return { backupDir, written };
}

/** One line per file for a confirmation dialog or the output channel. */
export function describeConfigChanges(changes: ConfigChange[], rel: (f: string) => string = f => f): string[] {
    return changes.map(c => c.error
        ? `${rel(c.file)}: ${c.error}`
        : `${rel(c.file)}: add ${c.add.length ? c.add.map(a => a.path).slice(0, 8).join(', ') + (c.add.length > 8 ? ', …' : '') : 'nothing'}${c.conflicts.length ? `; ${c.conflicts.length} different value(s) left as they are (${c.conflicts.map(x => x.path).slice(0, 4).join(', ')})` : ''}`);
}
