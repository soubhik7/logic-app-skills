/**
 * Conventions of the Azure Data Factory project the builder writes into, read from its own files: the
 * linked services (linkedService/*.json) and datasets (dataset/*.json), the global parameter names the
 * pipelines use, and how activities are named. A new step then reuses an existing linked service,
 * dataset or parameter name instead of inventing a second one for the same thing.
 *
 * Names only: no secret, connection string or other value is ever read into the result.
 * Nothing leaves the machine except as part of a prompt to the engine the engineer chose (which the
 * egress guard checks like every prompt). Pure Node (no vscode import).
 */
import * as fs from 'fs';
import * as path from 'path';
import { isObject, walkActions, triggersOf, findAppSettings } from './workflowModel';
import { fromAdfPipeline } from './adfPipeline';

export interface ProjectConventions {
    /** Linked services (by name) and datasets (as "dataset:<name>"). */
    connections: Array<{ key: string; serviceProviderId?: string; managed?: boolean }>;
    /** Global parameter names. */
    appSettings: string[];
    /** Majority style of activity names, when one is clear. */
    actionStyle?: 'Snake_Case' | 'PascalCase' | 'camelCase' | 'kebab-case';
    /** Pipelines already in the project. */
    workflows: string[];
}

const MAX_WORKFLOWS = 200;
const MAX_FILE = 2 * 1024 * 1024;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/;

function readJson(file: string): unknown {
    try {
        const st = fs.statSync(file);
        if (!st.isFile() || st.size > MAX_FILE) { return undefined; }
        return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    } catch { return undefined; }
}

function jsonFiles(dir: string): string[] {
    try { return fs.readdirSync(dir).filter(f => /\.json$/i.test(f)).slice(0, MAX_WORKFLOWS); } catch { return []; }
}

function styleOf(name: string): ProjectConventions['actionStyle'] | undefined {
    if (/^[A-Z][A-Za-z0-9]*(_[A-Za-z0-9]+)+$/.test(name)) { return 'Snake_Case'; }
    if (/^[A-Z][a-z0-9]+([A-Z][a-z0-9]+)+$/.test(name)) { return 'PascalCase'; }
    if (/^[a-z][a-z0-9]+([A-Z][a-z0-9]+)+$/.test(name)) { return 'camelCase'; }
    if (/^[A-Za-z][A-Za-z0-9]*(-[A-Za-z0-9]+)+$/.test(name)) { return 'kebab-case'; }
    return undefined;
}

/** Reads the project's conventions; `exclude` = the pipeline being built (its own names do not count). */
export function scanConventions(projectDir: string, exclude?: string): ProjectConventions {
    const out: ProjectConventions = { connections: [], appSettings: [], workflows: [] };
    if (!projectDir || !fs.existsSync(projectDir)) { return out; }
    for (const f of jsonFiles(path.join(projectDir, 'linkedService'))) {
        const v = readJson(path.join(projectDir, 'linkedService', f));
        const name = isObject(v) && typeof v.name === 'string' ? v.name : f.replace(/\.json$/i, '');
        const type = isObject(v) && isObject(v.properties) && typeof v.properties.type === 'string' ? v.properties.type : undefined;
        out.connections.push({ key: name, ...(type ? { serviceProviderId: type } : {}) });
    }
    for (const f of jsonFiles(path.join(projectDir, 'dataset'))) {
        const v = readJson(path.join(projectDir, 'dataset', f));
        const name = isObject(v) && typeof v.name === 'string' ? v.name : f.replace(/\.json$/i, '');
        const type = isObject(v) && isObject(v.properties) && typeof v.properties.type === 'string' ? v.properties.type : undefined;
        out.connections.push({ key: `dataset:${name}`, ...(type ? { serviceProviderId: type } : {}), managed: true });
    }
    const settings = new Set<string>();
    const styles = new Map<string, number>();
    // Global parameters: globalParameters/<factory>.json = { name, properties: { "Name": { type, value } } }.
    for (const f of jsonFiles(path.join(projectDir, 'globalParameters'))) {
        const gp = readJson(path.join(projectDir, 'globalParameters', f));
        if (isObject(gp) && isObject(gp.properties)) { for (const k of Object.keys(gp.properties)) { settings.add(k); } }
    }
    for (const f of jsonFiles(path.join(projectDir, 'pipeline'))) {
        const name = f.replace(/\.json$/i, '');
        if (!NAME.test(name) || name === exclude) { continue; }
        const raw = readJson(path.join(projectDir, 'pipeline', f));
        if (!isObject(raw)) { continue; }
        const def = fromAdfPipeline(raw).definition;
        out.workflows.push(name);
        for (const s of findAppSettings(def)) { settings.add(s); }
        const names = [...Object.keys(triggersOf({ ...def, triggers: isObject(def.triggers) ? def.triggers : {} }))];
        walkActions(def, n => names.push(n));
        for (const n of names) { const st = styleOf(n); if (st) { styles.set(st, (styles.get(st) ?? 0) + 1); } }
    }
    out.appSettings = [...settings].sort((a, b) => a.localeCompare(b));
    const total = [...styles.values()].reduce((a, b) => a + b, 0);
    const top = [...styles.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && total >= 4 && top[1] / total >= 0.6) { out.actionStyle = top[0] as ProjectConventions['actionStyle']; }
    return out;
}

/**
 * Whether every global parameter the pipeline reads is in the project's globalParameters files, as one line for the
 * quality judge: it sees the pipeline JSON only and cannot answer that. Names only, and parameters that still hold a
 * placeholder are counted as open. Empty when the project keeps no such files or the pipeline reads none.
 */
export function settingsFilesText(projectDir: string, definition: unknown): string {
    if (!projectDir || !fs.existsSync(projectDir)) { return ''; }
    const files = jsonFiles(path.join(projectDir, 'globalParameters')).sort()
        .map(f => ({ name: f.replace(/\.json$/i, ''), rows: readJson(path.join(projectDir, 'globalParameters', f)) }))
        .flatMap(f => (isObject(f.rows) && isObject(f.rows.properties) ? [{ name: f.name, rows: f.rows.properties }] : []));
    const names = findAppSettings(definition).sort((a, b) => a.localeCompare(b));
    if (!files.length || !names.length) { return ''; }
    const missing: string[] = [];
    let open = 0;
    for (const f of files) {
        for (const n of names) {
            const row = f.rows[n];
            if (row === undefined) { missing.push(files.length > 1 ? `${n} (${f.name})` : n); } else if (/<TODO:/.test(JSON.stringify(row))) { open++; }
        }
    }
    const where = files.length > 1 ? `all of the global parameter files ${files.map(f => f.name).join(', ')}` : `the global parameter file ${files[0].name}`;
    return `Global parameters the pipeline reads: ${names.join(', ')}. ${missing.length ? `Not in ${where}: ${missing.slice(0, 20).join(', ')}.` : `Each is in ${where}.`}${open ? ` ${open} still hold${open === 1 ? 's' : ''} a placeholder value that the team fills in.` : ''}`;
}

/** Project linked-service / dataset names for one type (e.g. "AzureBlobStorage"); datasets when `managed`. */
export function connectionKeysFor(c: ProjectConventions | undefined, serviceProviderId: string | undefined, managed = false): string[] {
    if (!c) { return []; }
    return c.connections.filter(x => (managed ? x.managed : !x.managed && (!serviceProviderId || x.serviceProviderId?.toLowerCase() === serviceProviderId.toLowerCase()))).map(x => x.key);
}

/** The conventions as a prompt section (names only). */
export function conventionsText(c: ProjectConventions | undefined, maxChars = 2_500): string {
    if (!c || (!c.connections.length && !c.appSettings.length && !c.actionStyle)) { return ''; }
    const lines: string[] = [];
    if (c.connections.length) { lines.push(`Linked services and datasets in the project: ${c.connections.map(x => `${x.key}${x.serviceProviderId ? ` (${x.serviceProviderId})` : ''}`).join(', ')} — reference one of these for the same store instead of a new name.`); }
    if (c.appSettings.length) {
        let list = '';
        for (const s of c.appSettings) { if (list.length + s.length + 2 > maxChars - 400) { list += ', …'; break; } list += (list ? ', ' : '') + s; }
        lines.push(`Global parameters the project already has: ${list} — reuse a parameter that holds the same value; follow their naming for new ones.`);
    }
    if (c.actionStyle) { lines.push(`Activity names in the existing pipelines use ${c.actionStyle} (follow standard.naming.activities where it differs).`); }
    if (c.workflows.length) { lines.push(`Existing pipelines: ${c.workflows.slice(0, 30).join(', ')}${c.workflows.length > 30 ? ', …' : ''}.`); }
    return lines.join('\n').slice(0, maxChars);
}
