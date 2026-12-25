/**
 * Conventions of the Logic App project the builder writes into, read from its own files: the
 * connection names in connections.json, app setting names the workflows and settings files use, and
 * how actions are named. A new step then reuses an existing connection or setting name instead of
 * inventing a second one for the same thing.
 *
 * Names only: setting VALUES (local.settings.json holds secrets) are never read into the result.
 * Nothing leaves the machine except as part of a prompt to the engine the engineer chose (which the
 * egress guard checks like every prompt). Pure Node (no vscode import).
 */
import * as fs from 'fs';
import * as path from 'path';
import { isObject, walkActions, triggersOf, findAppSettings, findConnections, type JsonObject } from './workflowModel';

export interface ProjectConventions {
    connections: Array<{ key: string; serviceProviderId?: string; managed?: boolean }>;
    appSettings: string[];
    /** Majority style of action names, when one is clear. */
    actionStyle?: 'Snake_Case' | 'PascalCase' | 'camelCase' | 'kebab-case';
    workflows: string[];
}

const MAX_WORKFLOWS = 200;
const MAX_FILE = 2 * 1024 * 1024;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function readJson(file: string): unknown {
    try {
        const st = fs.statSync(file);
        if (!st.isFile() || st.size > MAX_FILE) { return undefined; }
        return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    } catch { return undefined; }
}

function styleOf(name: string): ProjectConventions['actionStyle'] | undefined {
    if (/^[A-Z][A-Za-z0-9]*(_[A-Za-z0-9]+)+$/.test(name)) { return 'Snake_Case'; }
    if (/^[A-Z][a-z0-9]+([A-Z][a-z0-9]+)+$/.test(name)) { return 'PascalCase'; }
    if (/^[a-z][a-z0-9]+([A-Z][a-z0-9]+)+$/.test(name)) { return 'camelCase'; }
    if (/^[A-Za-z][A-Za-z0-9]*(-[A-Za-z0-9]+)+$/.test(name)) { return 'kebab-case'; }
    return undefined;
}

/** Reads the project's conventions; `exclude` = the workflow being built (its own names do not count). */
export function scanConventions(projectDir: string, exclude?: string): ProjectConventions {
    const out: ProjectConventions = { connections: [], appSettings: [], workflows: [] };
    if (!projectDir || !fs.existsSync(projectDir)) { return out; }
    const conns = readJson(path.join(projectDir, 'connections.json'));
    if (isObject(conns)) {
        const spc = isObject(conns.serviceProviderConnections) ? conns.serviceProviderConnections : {};
        for (const [k, v] of Object.entries(spc)) {
            const id = isObject(v) && isObject(v.serviceProvider) && typeof v.serviceProvider.id === 'string' ? v.serviceProvider.id : undefined;
            out.connections.push({ key: k, ...(id ? { serviceProviderId: id } : {}) });
        }
        const mac = isObject(conns.managedApiConnections) ? conns.managedApiConnections : {};
        for (const k of Object.keys(mac)) { out.connections.push({ key: k, managed: true }); }
    }
    const settings = new Set<string>();
    const styles = new Map<string, number>();
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(projectDir, { withFileTypes: true }); } catch { /* unreadable */ }
    for (const e of entries) {
        if (e.isFile() && /settings\.json$/i.test(e.name)) {
            const v = readJson(path.join(projectDir, e.name));
            if (Array.isArray(v)) { for (const r of v) { if (isObject(r) && typeof r.name === 'string') { settings.add(r.name); } } }
            // local.settings.json: the names under Values only — never a value.
            if (isObject(v) && isObject(v.Values)) { for (const k of Object.keys(v.Values)) { if (!/^(AzureWebJobs|FUNCTIONS_|APP_KIND|ProjectDirectoryPath|WORKFLOWS_)/i.test(k)) { settings.add(k); } } }
        }
    }
    for (const e of entries.filter(x => x.isDirectory() && NAME.test(x.name) && x.name !== exclude).slice(0, MAX_WORKFLOWS)) {
        const wf = readJson(path.join(projectDir, e.name, 'workflow.json'));
        if (!isObject(wf) || !isObject(wf.definition)) { continue; }
        out.workflows.push(e.name);
        const def = wf.definition as JsonObject;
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
 * Whether every app setting the workflow and its connections read has a row in each environment's settings file, as
 * one line for the quality judge: it sees workflow.json only and cannot answer that. Names only, and rows that still
 * hold a placeholder are counted as open. Empty when the project keeps no such files.
 */
export function settingsFilesText(projectDir: string, definition: unknown): string {
    if (!projectDir || !fs.existsSync(projectDir)) { return ''; }
    const files = fs.readdirSync(projectDir).filter(f => /settings\.json$/i.test(f) && !/^local\./i.test(f)).sort()
        .map(f => ({ env: f.replace(/settings\.json$/i, ''), rows: readJson(path.join(projectDir, f)) }))
        .filter((f): f is { env: string; rows: unknown[] } => !!f.env && Array.isArray(f.rows));
    const conns = readJson(path.join(projectDir, 'connections.json'));
    const used = new Set(findConnections(definition).map(k => k.toLowerCase()));
    const own = isObject(conns) && isObject(conns.serviceProviderConnections) ? Object.entries(conns.serviceProviderConnections).filter(([k]) => used.has(k.toLowerCase())).map(([, v]) => v) : [];
    const names = [...new Set([...findAppSettings(definition), ...findAppSettings(own)])].sort((a, b) => a.localeCompare(b));
    if (!files.length || !names.length) { return ''; }
    const missing: string[] = [];
    let open = 0;
    for (const f of files) {
        for (const n of names) {
            const row = f.rows.find(r => isObject(r) && r.name === n) as JsonObject | undefined;
            if (!row) { missing.push(`${n} (${f.env})`); } else if (/<TODO:/.test(String(row.value ?? ''))) { open++; }
        }
    }
    const where = `the settings files ${files.map(f => f.env).join(', ')}`;
    return `App settings the workflow and its connections read: ${names.join(', ')}. ${missing.length ? `Not in every one of ${where}: ${missing.slice(0, 20).join(', ')}.` : `Each has a row in all of ${where}.`}${open ? ` ${open} row(s) still hold a placeholder value that the team fills in.` : ''}`;
}

/** Project connection names for one service provider (e.g. "/serviceProviders/serviceBus"). */
export function connectionKeysFor(c: ProjectConventions | undefined, serviceProviderId: string | undefined, managed = false): string[] {
    if (!c) { return []; }
    return c.connections.filter(x => (managed ? x.managed : !x.managed && (!serviceProviderId || x.serviceProviderId?.toLowerCase() === serviceProviderId.toLowerCase()))).map(x => x.key);
}

/** The conventions as a prompt section (names only). */
export function conventionsText(c: ProjectConventions | undefined, maxChars = 2_500): string {
    if (!c || (!c.connections.length && !c.appSettings.length && !c.actionStyle)) { return ''; }
    const lines: string[] = [];
    if (c.connections.length) { lines.push(`Connections in connections.json: ${c.connections.map(x => `${x.key}${x.managed ? ' (managed API)' : x.serviceProviderId ? ` (${x.serviceProviderId})` : ''}`).join(', ')} — reuse one of these for the same service instead of a new connection name.`); }
    if (c.appSettings.length) {
        let list = '';
        for (const s of c.appSettings) { if (list.length + s.length + 2 > maxChars - 400) { list += ', …'; break; } list += (list ? ', ' : '') + s; }
        lines.push(`App settings the project already has: ${list} — reuse a setting that holds the same value; follow their naming for new ones.`);
    }
    if (c.actionStyle) { lines.push(`Action names in the existing workflows use ${c.actionStyle} (follow standard.naming.actions where it differs).`); }
    if (c.workflows.length) { lines.push(`Existing workflows: ${c.workflows.slice(0, 30).join(', ')}${c.workflows.length > 30 ? ', …' : ''}.`); }
    return lines.join('\n').slice(0, maxChars);
}
