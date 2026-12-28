/**
 * What is different between the two builders in the learning code: this one is for Azure Data Factory.
 *
 * Every other file of src/learning is the SAME in logicapps-extension and adf-extension, byte for byte, so a
 * fix reaches both. A difference that is really about Logic Apps or Data Factory belongs in this file (same
 * exports on both sides) — never in the others. `npm run harness -- parity` at the repo root checks it,
 * `npm run harness -- parity --write --from <extension>` copies one side over the other.
 */
import * as fs from 'fs';
import * as path from 'path';
import { copyTree, tryReadJson, writeFileAtomic } from './fsutil';
import { fromAdfPipeline, fromAdfTrigger } from '../builder/adfPipeline';
import { checkProject } from '../builder/projectCheck';
import { isObject, type JsonObject } from '../builder/workflowModel';
import type { VerifiedRegistry } from '../skills/skillsLibrary';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The Azure product, as prompts name it. */
export const PRODUCT = 'Azure Data Factory';
/** The extension, as texts for people name it. */
export const BUILDER = 'ADF Pipeline Builder';
/** The short name its messages start with. */
export const APP_NAME = 'ADF Pipeline Builder';
/** Section of the extension's settings (package.json ▸ contributes.configuration). */
export const CONFIG_SECTION = 'adfBuilder';
/** Folder of the learning data when VS Code gives the extension no storage. */
export const STORAGE_NAME = 'adf-builder-storage';
/** What a hub repository can be called, for an input box. */
export const EXAMPLE_HUB = 'contoso/adf-skills';
/** Sent to GitHub with every request (generic: no user or project in it). */
export const USER_AGENT = 'adf-pipeline-builder';
/** Folder of this builder's skills, next to the extension. */
export const SKILLS_REPO = 'adf-skills';
/** Names that folder had before: settings of a hub, data collected there and older commits may still have them. */
export const FORMER_SKILLS_REPOS: string[] = [];
export const CATALOG_SKILL = 'adf-catalog';
export const VALIDATE_SKILL = 'adf-validate';
/** Kind of a definition that names none. */
export const DEFAULT_KIND = 'Pipeline';
/** Last sentence of the generated catalog index: how to load only what is needed. */
export const INDEX_HINT = 'Load only the skill or entry you need.';

/** Judge criterion → skill that owns the guidance (quality-judging rubric ids). */
export const CRITERION_SKILL: Record<string, string> = {
    ERR: 'adf-error-handling', 'REL-01': 'adf-error-handling', 'REL-02': 'adf-error-handling',
    IDEM: 'adf-error-handling', 'REL-03': 'adf-error-handling',
    SEC: 'adf-linked-services', 'SEC-01': 'adf-linked-services', 'SEC-02': 'adf-linked-services',
    OBS: 'standards-logging', 'OBS-01': 'standards-logging',
    PERF: 'quality-performance-limits', 'PERF-01': 'quality-performance-limits', 'PERF-02': 'quality-performance-limits',
    NAME: 'standards-project', MAINT: 'standards-shared-assets', 'COST-01': 'quality-performance-limits',
};

/**
 * Findings the extension's own checks report under an id no skill has a rule for → the skill where the lesson belongs
 * (REF-*: an expression reads an action that is missing or runs later). Any other finding without a skill is about
 * the extension's code: no skill edit can help, so the learning agent leaves it to the maintainers.
 */
export const FINDING_SKILL: Record<string, string> = { REF: 'adf-expressions' };

/** Mandatory anchor rules of this product's own skills (added to the shared ones in lint.ts). */
export const PRODUCT_ANCHORS: Record<string, Record<string, string>> = {
    'adf-pipeline-generator': { 'GEN-01': 'mustNot', 'GEN-02': 'mustNot' },
    'adf-unit-testing': { 'UT-01': 'mustNot', 'UT-06': 'mustNot' },
};

// ── The quality judge ───────────────────────────────────────────────────────

/** How the judge prompt names the artifact, and what a pointer into it looks like. */
export const JUDGE_ARTIFACT = 'pipeline JSON';
export const JUDGE_POINTER = 'the pipeline JSON (e.g. /definition/actions/ForEach_Orders/actions/Copy_Order)';
/**
 * LLD characters the engineering-quality judge reads: what the design says about limits, security, logging, naming
 * and volume, so that criteria such as "within the limits of the LLD" have evidence. 0 = it judges the pipeline
 * JSON alone, which saves that many characters per judged save.
 */
export const JUDGE_DESIGN_CHARS = 8_000;
/** Skeleton whose activity names are "used exactly as written" when the outline names none. */
export const DEFAULT_SKELETON = 'standard.skeleton.profileA.batch';
/** Catalog entries (standard.naming.<id>) that judge reads as the naming standard. */
export const NAMING_ENTRIES: string[] = ['pipelines', 'activities', 'datasets', 'linkedServices', 'triggers', 'parameters'];

// ── Golden cases: how a project is laid out under expected/ ─────────────────

/** Example of the layout, for messages. */
export const PROJECT_LAYOUT = 'pipelines (pipeline/<name>.json)';
/** The file of one golden pipeline, relative to expected/. */
export const goldenWorkflowFile = (name: string) => `pipeline/${name}.json`;

/** The pipelines a project folder holds. */
export function projectWorkflows(dir: string): string[] {
    const pipelines = path.join(dir, 'pipeline');
    return fs.existsSync(pipelines) ? fs.readdirSync(pipelines).filter(n => /\.json$/i.test(n)).map(n => n.replace(/\.json$/i, '')).sort() : [];
}

/** One golden pipeline in the builder's shape: pipeline/<name>.json plus the trigger file that starts it. */
export function readGoldenWorkflow(expectedDir: string, name: string): Obj | undefined {
    const raw = tryReadJson<Obj>(path.join(expectedDir, 'pipeline', `${name}.json`));
    if (!raw || !isObject(raw.properties)) { return undefined; }
    const { definition } = fromAdfPipeline(raw as JsonObject);
    const triggerDir = path.join(expectedDir, 'trigger');
    for (const f of fs.existsSync(triggerDir) ? fs.readdirSync(triggerDir).filter(n => /\.json$/i.test(n)).sort() : []) {
        const t = fromAdfTrigger((tryReadJson<Obj>(path.join(triggerDir, f)) ?? {}) as JsonObject);
        if (t?.pipelines.includes(name)) { definition.triggers = { [t.name || f.replace(/\.json$/i, '')]: t.trigger }; break; }
    }
    return { definition, kind: DEFAULT_KIND };
}

/** Folders the pipelines of a project share. */
const PROJECT_DIRS = ['linkedService', 'dataset', 'trigger', 'globalParameters', 'integrationRuntime', 'managedVirtualNetwork'];

/** Copies the named pipelines of a project, and the folders they share, into expected/. */
export function copyProject(projectDir: string, workflows: string[], expectedDir: string): void {
    for (const wf of workflows) { writeFileAtomic(path.join(expectedDir, 'pipeline', `${wf}.json`), fs.readFileSync(path.join(projectDir, 'pipeline', `${wf}.json`))); }
    for (const d of PROJECT_DIRS) {
        const src = path.join(projectDir, d);
        if (fs.existsSync(src) && fs.statSync(src).isDirectory()) { copyTree(src, path.join(expectedDir, d)); }
    }
}

/**
 * The project files of a golden case checked by themselves, before its pipelines are rebuilt: linked service, dataset,
 * trigger, pipeline, always in this order (projectCheck.ts). Errors only: a warning is no reason to refuse a change.
 */
export function projectStages(expectedDir: string, registry: VerifiedRegistry | undefined): Array<{ stage: string; files: number; errors: string[] }> {
    return checkProject(expectedDir, registry).stages.map(s => ({ stage: s.stage, files: s.names.length, errors: s.issues.filter(i => i.severity === 'error').map(i => `${i.name} ${i.message}${i.rule ? ` (${i.rule})` : ''}`) }));
}
