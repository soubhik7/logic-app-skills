/**
 * Writes a built workflow into a Logic Apps Standard project folder. writeProject is create-only:
 * an existing workflow.json is never written over, and shared project files (host.json,
 * connections.json, settings files) are only created when missing — never edited. Missing entries
 * in existing shared files are listed in the report instead.
 *
 * Versions: the project holds one live version of each workflow (every workflow folder in a Logic
 * App project is deployed and runs). Saving a new version first moves the live one, with its
 * report and judge verdicts, to <project>.versions/<workflow>/v<N> next to the project, so it is
 * kept but not deployed. Nothing is deleted.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { SkillsLibrary } from '../skills/skillsLibrary';
import { looksSecret } from './session';
import { type WorkflowDoc, serializeWorkflow, findAppSettings, findConnections, isObject } from './workflowModel';

export const ENV_FILES = ['Dev', 'QA', 'Stage', 'Prod', 'DR'];

export class WorkflowExistsError extends Error {
    constructor(public readonly file: string) {
        super(`${file} already exists — the builder never writes over a workflow (a new version moves the live one to the versions folder first)`);
    }
}

export interface WritePlan {
    /** Workspace folder every write must stay in (after following links). */
    workspaceRoot: string;
    projectDir: string;
    workflowDir: string;
    workflowFile: string;
    reportFile: string;
    /** Advisory judge verdicts of the live version (written after a save). */
    judgeFile: string;
    /** <project>.versions/<workflow>: earlier versions, beside the project so they are not deployed. */
    versionsDir: string;
}

export function planPaths(workspaceRoot: string, outputRoot: string, project: string, workflowName: string): WritePlan {
    const projectDir = path.resolve(workspaceRoot, outputRoot || 'src', project);
    const rel = path.relative(workspaceRoot, projectDir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) { throw new Error('The output folder must be inside the workspace'); }
    const workflowDir = path.join(projectDir, workflowName);
    if (path.dirname(workflowDir) !== projectDir) { throw new Error(`Invalid workflow name "${workflowName}"`); }
    return {
        workspaceRoot,
        projectDir,
        workflowDir,
        workflowFile: path.join(workflowDir, 'workflow.json'),
        reportFile: path.join(projectDir, `GENERATION-REPORT-${workflowName}.md`),
        judgeFile: path.join(projectDir, `JUDGE-${workflowName}.json`),
        versionsDir: path.join(path.dirname(projectDir), `${path.basename(projectDir)}.versions`, workflowName),
    };
}

/** Version numbers kept for this workflow in its versions folder (v1, v2 …), ascending. */
export function keptVersions(plan: WritePlan): number[] {
    let names: string[];
    try { names = fs.readdirSync(plan.versionsDir); } catch { return []; }
    return names.map(n => /^v(\d+)$/.exec(n)).filter((m): m is RegExpExecArray => !!m).map(m => Number(m[1])).sort((a, b) => a - b);
}

/** The version number the live workflow has: one above the newest kept version. */
export function liveVersion(plan: WritePlan): number {
    const kept = keptVersions(plan);
    return (kept.length ? kept[kept.length - 1] : 0) + 1;
}

export interface ArchivedVersion {
    version: number;
    dir: string;
    /** Puts every moved file back (when writing the new version fails). */
    restore: () => void;
}

/**
 * Moves the live version of a workflow — the files of its folder, its generation report and its
 * judge verdicts — to <project>.versions/<workflow>/v<N>, so a new version can be written in its
 * place. Files are moved, never copied over or deleted; a failure part-way moves them back.
 */
export function archiveLiveVersion(plan: WritePlan): ArchivedVersion {
    assertInsideWorkspace(plan.workspaceRoot, plan.workflowDir);
    const version = liveVersion(plan);
    const dir = path.join(plan.versionsDir, `v${version}`);
    assertInsideWorkspace(plan.workspaceRoot, dir);
    const moves: Array<[string, string]> = fs.readdirSync(plan.workflowDir).map(n => [path.join(plan.workflowDir, n), path.join(dir, n)]);
    if (fs.existsSync(plan.reportFile)) { moves.push([plan.reportFile, path.join(dir, 'GENERATION-REPORT.md')]); }
    if (fs.existsSync(plan.judgeFile)) { moves.push([plan.judgeFile, path.join(dir, 'JUDGE.json')]); }
    if (new Set(moves.map(([, to]) => to.toLowerCase())).size !== moves.length) {
        throw new Error(`${path.basename(plan.workflowDir)}: its folder has a file named GENERATION-REPORT.md or JUDGE.json — move it, then save again (nothing was written)`);
    }
    fs.mkdirSync(plan.versionsDir, { recursive: true });
    fs.mkdirSync(dir); // fails if v<N> appeared meanwhile: nothing is moved over it
    const done: Array<[string, string]> = [];
    const restore = () => {
        for (const [from, to] of done.splice(0).reverse()) { try { fs.renameSync(to, from); } catch { /* left in the versions folder: still kept */ } }
        try { fs.rmdirSync(dir); } catch { /* not empty: something stayed there */ }
    };
    try {
        for (const [from, to] of moves) { fs.renameSync(from, to); done.push([from, to]); }
    } catch (e) {
        restore();
        throw e;
    }
    return { version, dir, restore };
}

/** `p` with every existing part resolved through symbolic links and junctions (missing tail kept). */
function realPathOf(p: string): string {
    const missing: string[] = [];
    let cur = path.resolve(p);
    for (;;) {
        try { return path.join(fs.realpathSync.native(cur), ...missing); } catch { /* not created yet */ }
        const up = path.dirname(cur);
        if (up === cur) { return path.resolve(p); }
        missing.unshift(path.basename(cur));
        cur = up;
    }
}

/**
 * The path checks in planPaths are textual; a link inside the workspace (a cloned repo can ship
 * `src` as a symbolic link or junction) must not carry a write outside it.
 */
export function assertInsideWorkspace(workspaceRoot: string, target: string): void {
    const rel = path.relative(realPathOf(workspaceRoot), realPathOf(target));
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
        throw new Error('The output folder leads outside the workspace through a symbolic link or junction — nothing was written');
    }
}

/** Writes (or rewrites) the generation report — never through a link left in its place. */
export function writeReport(plan: WritePlan, content: string): void {
    assertInsideWorkspace(plan.workspaceRoot, plan.reportFile);
    let st: fs.Stats | undefined;
    try { st = fs.lstatSync(plan.reportFile); } catch { /* new file */ }
    if (st && !st.isFile()) { throw new Error(`${path.basename(plan.reportFile)} is not a regular file (a link?) — it was not overwritten`); }
    fs.writeFileSync(plan.reportFile, content, 'utf8');
}

function writeNew(file: string, content: string, created: string[], skipped: string[]): void {
    if (fs.existsSync(file)) { skipped.push(file); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
    created.push(file);
}

/** A shared project file the workflow needs, as the builder would create it. */
export interface ProjectConfigFile {
    file: string;
    /** host.json / connections.json: an object; settings files: an array of { name, value, slotSetting }. */
    value: unknown;
    indent: number;
    /** How an existing file of this kind is completed: missing connections only, missing keys, or missing settings rows. */
    kind: 'host' | 'connections' | 'settings';
}

/**
 * host.json / connections.json / per-environment settings files (when the profile's "settings"
 * aspect in the skills asks for them) for a workflow, built from catalog shapes.
 */
export function projectConfigFiles(plan: WritePlan, wf: WorkflowDoc, lib: SkillsLibrary | undefined, profile: string | undefined): ProjectConfigFile[] {
    const out: ProjectConfigFile[] = [];
    // host.json — config.hostJson codeView verbatim (generator step 3).
    const host = lib?.getEntry('config.hostJson', 'project file: host.json')?.codeView;
    if (isObject(host)) { out.push({ file: path.join(plan.projectDir, 'host.json'), value: host, indent: 2, kind: 'host' }); }

    // connections.json — serviceProviderConnections from catalog connection.<key> codeViews (generator step 2).
    const keys = findConnections(wf.definition).filter(k => !k.startsWith('managed:'));
    if (keys.length) {
        const spc: Record<string, unknown> = {};
        for (const k of keys) {
            const cv = lib?.getEntry(`connection.${k}`, 'project file: connections.json')?.codeView;
            if (isObject(cv) && isObject(cv[k])) { spc[k] = cv[k]; }
            else { spc[k] = { displayName: `<TODO:connection ${k} — no catalog entry connection.${k}>`, parameterValues: {}, serviceProvider: { id: '<TODO:serviceProviderId>' } }; }
        }
        out.push({ file: path.join(plan.projectDir, 'connections.json'), value: { serviceProviderConnections: spc }, indent: 4, kind: 'connections' });
    }

    // Settings files: <Env>settings.json arrays (2-space indent, slotSetting false) for a profile whose
    // "settings" aspect says "*settings.json per env" (catalog standard.profiles).
    if (/settings\.json\s+per\s+env/i.test(lib?.profile(profile)?.aspects.settings ?? '')) {
        const names = new Set(findAppSettings(wf.definition));
        // Connection parameter values reference settings too (e.g. serviceBus_connectionString).
        for (const k of keys) { for (const s of findAppSettings(lib?.getEntry(`connection.${k}`, 'project file: settings')?.codeView)) { names.add(s); } }
        if (names.size) {
            for (const env of ENV_FILES) {
                const rows = Array.from(names).sort().map(n => ({
                    name: n,
                    value: looksSecret(n) ? '@Microsoft.KeyVault(SecretUri=<TODO:kv-uri>)' : `<TODO:${n} for ${env}>`,
                    slotSetting: false,
                }));
                out.push({ file: path.join(plan.projectDir, `${env}settings.json`), value: rows, indent: 2, kind: 'settings' });
            }
        }
    }
    return out;
}

/**
 * Writes workflow.json (must not exist) and, when missing, host.json / connections.json /
 * per-environment settings files (when the profile's "settings" aspect in the skills asks for
 * them) built from catalog shapes. Returns created and skipped files.
 */
export function writeProject(plan: WritePlan, wf: WorkflowDoc, lib: SkillsLibrary | undefined, profile: string | undefined): { created: string[]; skipped: string[] } {
    if (fs.existsSync(plan.workflowFile)) { throw new WorkflowExistsError(plan.workflowFile); }
    assertInsideWorkspace(plan.workspaceRoot, plan.workflowDir);
    const created: string[] = [];
    const skipped: string[] = [];
    fs.mkdirSync(plan.workflowDir, { recursive: true });
    fs.writeFileSync(plan.workflowFile, serializeWorkflow(wf), { encoding: 'utf8', flag: 'wx' });
    created.push(plan.workflowFile);
    for (const f of projectConfigFiles(plan, wf, lib, profile)) {
        writeNew(f.file, JSON.stringify(f.value, null, f.indent) + '\n', created, skipped);
    }
    return { created, skipped };
}
