/**
 * What is different between the two builders in the learning code: this one is for Azure Logic Apps.
 *
 * Every other file of src/learning is the SAME in logicapps-extension and adf-extension, byte for byte, so a
 * fix reaches both. A difference that is really about Logic Apps or Data Factory belongs in this file (same
 * exports on both sides) — never in the others. `npm run harness -- parity` at the repo root checks it,
 * `npm run harness -- parity --write --from <extension>` copies one side over the other.
 */
import * as fs from 'fs';
import * as path from 'path';
import { copyTree, tryReadJson } from './fsutil';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The Azure product, as prompts name it. */
export const PRODUCT = 'Azure Logic Apps';
/** The extension, as texts for people name it. */
export const BUILDER = 'Logic App Workflow Builder';
/** The short name its messages start with. */
export const APP_NAME = 'Logic App Builder';
/** Section of the extension's settings (package.json ▸ contributes.configuration). */
export const CONFIG_SECTION = 'logicAppBuilder';
/** Folder of the learning data when VS Code gives the extension no storage. */
export const STORAGE_NAME = 'logicapp-builder-storage';
/** What a hub repository can be called, for an input box. */
export const EXAMPLE_HUB = 'contoso/logicapps-skills';
/** Sent to GitHub with every request (generic: no user or project in it). */
export const USER_AGENT = 'logicapp-workflow-builder';
/** Folder of this builder's skills, next to the extension. */
export const SKILLS_REPO = 'logicapps-skills';
/** Names that folder had before: settings of a hub, data collected there and older commits may still have them. */
export const FORMER_SKILLS_REPOS: string[] = ['integration-skills'];
export const CATALOG_SKILL = 'logicapps-catalog';
export const VALIDATE_SKILL = 'logicapps-validate';
/** Kind of a definition that names none. */
export const DEFAULT_KIND = 'Stateful';
/** Last sentence of the generated catalog index: how to load only what is needed. */
export const INDEX_HINT = 'Load only what you need with tools/build/Get-LogicAppSkill.ps1.';

/** Judge criterion → skill that owns the guidance (quality-judging rubric ids). */
export const CRITERION_SKILL: Record<string, string> = {
    ERR: 'logicapps-error-handling', 'REL-01': 'logicapps-error-handling', 'REL-02': 'logicapps-error-handling',
    IDEM: 'logicapps-error-handling', 'REL-03': 'logicapps-error-handling',
    SEC: 'logicapps-settings-connections', 'SEC-01': 'logicapps-settings-connections', 'SEC-02': 'apim-policies',
    OBS: 'standards-logging', 'OBS-01': 'standards-logging',
    PERF: 'quality-performance-limits', 'PERF-01': 'quality-performance-limits', 'PERF-02': 'quality-performance-limits',
    NAME: 'standards-project', MAINT: 'standards-shared-assets', 'COST-01': 'quality-performance-limits',
};

/**
 * Findings the extension's own checks report under an id no skill has a rule for → the skill where the lesson belongs
 * (REF-*: an expression reads an action that is missing or runs later). Any other finding without a skill is about
 * the extension's code: no skill edit can help, so the learning agent leaves it to the maintainers.
 */
export const FINDING_SKILL: Record<string, string> = { REF: 'logicapps-expressions' };

/** Mandatory anchor rules of this product's own skills (added to the shared ones in lint.ts). */
export const PRODUCT_ANCHORS: Record<string, Record<string, string>> = {
    'logicapps-workflow-generator': { 'GEN-01': 'mustNot', 'GEN-02': 'mustNot' },
    'logicapps-unit-testing': { 'UT-01': 'mustNot', 'UT-06': 'mustNot' },
    'apim-api-design': { 'APIMA-01': 'mustNot', 'APIMA-02': 'mustNot' },
    'apim-policies': { 'APIMP-01': 'mustNot' },
};

// ── The quality judge ───────────────────────────────────────────────────────

/** How the judge prompt names the artifact, and what a pointer into it looks like. */
export const JUDGE_ARTIFACT = 'workflow.json';
export const JUDGE_POINTER = 'workflow.json (e.g. /definition/actions/Try/actions/HTTP_Post)';
/**
 * LLD characters the engineering-quality judge reads: what the design says about limits, security, logging, naming
 * and failures. Without them a criterion such as "within the limits of the LLD" has no evidence and fails. 0 = none.
 */
export const JUDGE_DESIGN_CHARS = 8_000;
/** Skeleton whose action names are "used exactly as written" when the outline names none. */
export const DEFAULT_SKELETON = 'standard.skeleton.profileA';
/** Catalog entries (standard.naming.<id>) that judge reads as the naming standard (empty = none). */
export const NAMING_ENTRIES: string[] = ['workflowFolder', 'actions', 'scopes', 'variables', 'appSettings', 'maps'];

// ── Golden cases: how a project is laid out under expected/ ─────────────────

/** Example of the layout, for messages. */
export const PROJECT_LAYOUT = 'workflow folders (<name>/workflow.json)';
/** The file of one golden workflow, relative to expected/. */
export const goldenWorkflowFile = (name: string) => `${name}/workflow.json`;

/** The workflows a project folder holds. */
export function projectWorkflows(dir: string): string[] {
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => fs.existsSync(path.join(dir, n, 'workflow.json'))).sort() : [];
}

/** One golden workflow in the builder's shape ({ definition, kind }); undefined when it cannot be read. */
export function readGoldenWorkflow(expectedDir: string, name: string): Obj | undefined {
    return tryReadJson<Obj>(path.join(expectedDir, name, 'workflow.json'));
}

const PROJECT_FILES = /^(connections\.json|host\.json|[A-Za-z]*settings\.json)$/;

/** Copies the named workflows of a project, and the files they share, into expected/. */
export function copyProject(projectDir: string, workflows: string[], expectedDir: string): void {
    for (const wf of workflows) { copyTree(path.join(projectDir, wf), path.join(expectedDir, wf), rel => rel !== 'workflow.json'); }
    for (const f of fs.readdirSync(projectDir)) {
        if (PROJECT_FILES.test(f) && fs.statSync(path.join(projectDir, f)).isFile()) { fs.copyFileSync(path.join(projectDir, f), path.join(expectedDir, f)); }
    }
}

/**
 * Project files of a golden case that are checked by themselves, before its workflows are rebuilt, in the order they
 * build on each other. A Logic Apps project has none: its connections are in one file, which the workflow checks read.
 */
export function projectStages(_expectedDir: string, _registry: unknown): Array<{ stage: string; files: number; errors: string[] }> {
    return [];
}
