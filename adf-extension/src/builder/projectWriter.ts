/**
 * Writes a built pipeline into an Azure Data Factory project folder in the layout ADF Git integration
 * uses, always in this order: linkedService/<name>.json, dataset/<name>.json, trigger/<trigger>.json,
 * pipeline/<name>.json (RESOURCE_ORDER), then the global parameters file.
 * writeProject is create-only: an existing pipeline file is never written over, and the shared files
 * (linked service and dataset skeletons, global parameters) are only created when missing — never
 * edited. Missing entries in an existing global parameters file are listed in the report instead.
 *
 * Versions: the project holds one live version of each pipeline (every file in pipeline/ is published).
 * Saving a new version first moves the live one, with its trigger, report and judge verdicts, to
 * <project>.versions/<pipeline>/v<N> next to the project, so it is kept but not published. Nothing is deleted.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { SkillsLibrary } from '../skills/skillsLibrary';
import { looksSecret } from './session';
import { type WorkflowDoc, serializeWorkflow, serializeAdfPipeline, serializeAdfTrigger, findAppSettings, parseWorkflowText, triggersOf } from './workflowModel';
import { fromAdfTrigger } from './adfPipeline';
import { projectResources, readResources } from './projectResources';

export class WorkflowExistsError extends Error {
    constructor(public readonly file: string) {
        super(`${file} already exists — the builder never writes over a workflow (a new version moves the live one to the versions folder first)`);
    }
}

export interface WritePlan {
    /** Workspace folder every write must stay in (after following links). */
    workspaceRoot: string;
    projectDir: string;
    /** <project>/pipeline — shared by every pipeline of the project. */
    workflowDir: string;
    /** <project>/trigger */
    triggerDir: string;
    /** <project>/pipeline/<name>.json */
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
    const workflowDir = path.join(projectDir, 'pipeline');
    const workflowFile = path.join(workflowDir, `${workflowName}.json`);
    if (path.dirname(workflowFile) !== workflowDir) { throw new Error(`Invalid pipeline name "${workflowName}"`); }
    return {
        workspaceRoot,
        projectDir,
        workflowDir,
        triggerDir: path.join(projectDir, 'trigger'),
        workflowFile,
        reportFile: path.join(projectDir, `GENERATION-REPORT-${workflowName}.md`),
        judgeFile: path.join(projectDir, `JUDGE-${workflowName}.json`),
        versionsDir: path.join(path.dirname(projectDir), `${path.basename(projectDir)}.versions`, workflowName),
    };
}

/** Version numbers kept for this pipeline in its versions folder (v1, v2 …), ascending. */
export function keptVersions(plan: WritePlan): number[] {
    let names: string[];
    try { names = fs.readdirSync(plan.versionsDir); } catch { return []; }
    return names.map(n => /^v(\d+)$/.exec(n)).filter((m): m is RegExpExecArray => !!m).map(m => Number(m[1])).sort((a, b) => a - b);
}

/** The version number the live pipeline has: one above the newest kept version. */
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

/** The trigger files that start this pipeline (trigger/*.json whose pipelines reference it). */
export function triggerFilesOf(plan: WritePlan): string[] {
    const name = path.basename(plan.workflowFile, '.json');
    let files: string[];
    try { files = fs.readdirSync(plan.triggerDir).filter(f => /\.json$/i.test(f)); } catch { return []; }
    const out: string[] = [];
    for (const f of files) {
        try {
            const t = fromAdfTrigger(JSON.parse(fs.readFileSync(path.join(plan.triggerDir, f), 'utf8').replace(/^\uFEFF/, '')));
            if (t?.pipelines.includes(name)) { out.push(path.join(plan.triggerDir, f)); }
        } catch { /* not a trigger file */ }
    }
    return out;
}

/**
 * The saved pipeline as the builder's own JSON text (pipeline file plus the trigger that starts it),
 * or undefined when it is not in the project.
 */
export function readPipelineText(plan: WritePlan): string | undefined {
    if (!fs.existsSync(plan.workflowFile)) { return undefined; }
    const doc = parseWorkflowText(fs.readFileSync(plan.workflowFile, 'utf8').replace(/^\uFEFF/, ''));
    const tf = triggerFilesOf(plan)[0];
    if (tf && !Object.keys(triggersOf(doc.definition)).length) {
        try {
            const t = fromAdfTrigger(JSON.parse(fs.readFileSync(tf, 'utf8').replace(/^\uFEFF/, '')));
            if (t) { doc.definition.triggers = { [t.name || path.basename(tf, '.json')]: t.trigger }; }
        } catch { /* the pipeline alone is still usable */ }
    }
    return serializeWorkflow(doc);
}

/**
 * Moves the live version of a pipeline — its pipeline file, the trigger files that start it, its generation
 * report and its judge verdicts — to <project>.versions/<pipeline>/v<N>, so a new version can be written in its
 * place. Files are moved, never copied over or deleted; a failure part-way moves them back.
 */
export function archiveLiveVersion(plan: WritePlan): ArchivedVersion {
    assertInsideWorkspace(plan.workspaceRoot, plan.workflowDir);
    const version = liveVersion(plan);
    const dir = path.join(plan.versionsDir, `v${version}`);
    assertInsideWorkspace(plan.workspaceRoot, dir);
    const moves: Array<[string, string]> = [];
    if (fs.existsSync(plan.workflowFile)) { moves.push([plan.workflowFile, path.join(dir, 'pipeline', path.basename(plan.workflowFile))]); }
    for (const t of triggerFilesOf(plan)) { moves.push([t, path.join(dir, 'trigger', path.basename(t))]); }
    if (fs.existsSync(plan.reportFile)) { moves.push([plan.reportFile, path.join(dir, 'GENERATION-REPORT.md')]); }
    if (fs.existsSync(plan.judgeFile)) { moves.push([plan.judgeFile, path.join(dir, 'JUDGE.json')]); }
    fs.mkdirSync(plan.versionsDir, { recursive: true });
    fs.mkdirSync(dir); // fails if v<N> appeared meanwhile: nothing is moved over it
    const done: Array<[string, string]> = [];
    const restore = () => {
        for (const [from, to] of done.splice(0).reverse()) { try { fs.renameSync(to, from); } catch { /* left in the versions folder: still kept */ } }
        for (const sub of ['pipeline', 'trigger']) { try { fs.rmdirSync(path.join(dir, sub)); } catch { /* not there or not empty */ } }
        try { fs.rmdirSync(dir); } catch { /* not empty: something stayed there */ }
    };
    try {
        for (const [from, to] of moves) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); done.push([from, to]); }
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

/** A shared project file the pipeline needs, as the builder would create it. */
export interface ProjectConfigFile {
    file: string;
    /** The file content: { name, properties } as ADF Git integration stores it. */
    value: unknown;
    indent: number;
    /** An existing linked service / dataset is the project's own and never changed; global parameters get missing names added. */
    kind: 'linkedService' | 'dataset' | 'globalParameters';
}

/**
 * Linked services and datasets for the references the pipeline makes (projectResources.ts: catalog shapes, with
 * <TODO:…> for what the pipeline does not say), then the global parameters file for the pipeline().globalParameters
 * it reads.
 */
export function projectConfigFiles(plan: WritePlan, wf: WorkflowDoc, lib: SkillsLibrary | undefined, _profile: string | undefined): ProjectConfigFile[] {
    void _profile;
    const out: ProjectConfigFile[] = [];
    for (const r of projectResources(wf.definition, lib, readResources(plan.projectDir, 'linkedService'))) {
        if (r.catalogId) { lib?.getEntry(r.catalogId, `project file: ${r.kind}`); }
        const file = path.join(plan.projectDir, r.kind, `${r.name}.json`);
        if (path.dirname(file) !== path.join(plan.projectDir, r.kind)) { throw new Error(`Invalid ${r.kind === 'dataset' ? 'dataset' : 'linked service'} name "${r.name}"`); }
        out.push({ file, value: r.value, indent: 4, kind: r.kind });
    }
    // Global parameters (pipeline().globalParameters.X): the factory's per-environment values.
    const names = new Set(findAppSettings(wf.definition));
    if (names.size) {
        const properties: Record<string, unknown> = {};
        for (const n of Array.from(names).sort()) {
            properties[n] = { type: 'string', value: looksSecret(n) ? `<TODO:${n} — keep the secret in Key Vault and read it through a linked service, not a global parameter>` : `<TODO:${n}>` };
        }
        const project = path.basename(plan.projectDir);
        out.push({ file: path.join(plan.projectDir, 'globalParameters', `${project}.json`), value: { name: project, properties }, indent: 4, kind: 'globalParameters' });
    }
    return out;
}

/**
 * Writes the project files in their fixed order: missing linked services, missing datasets, the trigger, the pipeline
 * (must not exist), then the global parameters file when missing. When one cannot be written, those this call created
 * are taken back, so a failed save leaves no half of a pipeline behind. Returns created and skipped files.
 */
export function writeProject(plan: WritePlan, wf: WorkflowDoc, lib: SkillsLibrary | undefined, profile: string | undefined): { created: string[]; skipped: string[] } {
    if (fs.existsSync(plan.workflowFile)) { throw new WorkflowExistsError(plan.workflowFile); }
    assertInsideWorkspace(plan.workspaceRoot, plan.workflowDir);
    const created: string[] = [];
    const skipped: string[] = [];
    const name = path.basename(plan.workflowFile, '.json');
    const config = projectConfigFiles(plan, wf, lib, profile);
    const text = (f: ProjectConfigFile) => JSON.stringify(f.value, null, f.indent) + '\n';
    const trigger = serializeAdfTrigger(wf, name);
    const files: Array<[file: string, content: string]> = [
        ...config.filter(f => f.kind === 'linkedService').map((f): [string, string] => [f.file, text(f)]),
        ...config.filter(f => f.kind === 'dataset').map((f): [string, string] => [f.file, text(f)]),
        ...(trigger ? [[path.join(plan.triggerDir, `${trigger.name}.json`), trigger.text] as [string, string]] : []),
        [plan.workflowFile, serializeAdfPipeline(wf, name)],
        ...config.filter(f => f.kind === 'globalParameters').map((f): [string, string] => [f.file, text(f)]),
    ];
    // Every folder is checked before the first write: any of them can be a link that leads out of the workspace.
    for (const dir of new Set(files.map(([f]) => path.dirname(f)))) { assertInsideWorkspace(plan.workspaceRoot, dir); }
    try {
        for (const [file, content] of files) { writeNew(file, content, created, skipped); }
        if (!created.includes(plan.workflowFile)) { throw new WorkflowExistsError(plan.workflowFile); }
    } catch (e) {
        for (const f of created) { try { fs.unlinkSync(f); } catch { /* it stays: create-only, so nothing of the project was replaced */ } }
        throw e;
    }
    return { created, skipped };
}
