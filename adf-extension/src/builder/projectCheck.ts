/**
 * Checks the files of an Azure Data Factory project against each other, always in the same order: linked service,
 * dataset, trigger, pipeline (RESOURCE_ORDER, adf-validate VAL-05). Each stage only refers to those before it — except a
 * trigger, whose pipeline is looked up by name — so the first finding is the cause and later ones may be its effect: a
 * resource that uses one with errors says so instead of repeating them.
 *
 * validate.ts checks one pipeline by itself. This checks what only the whole project shows: a reference without a file,
 * a parameter that is not passed or not declared, a secret written into a linked service.
 * Messages name files and properties, never a value. No vscode import, no AI call.
 */
import type { VerifiedRegistry } from '../skills/skillsLibrary';
import { fromAdfTrigger } from './adfPipeline';
import { RESOURCE_ORDER, propertiesOf, readResources, typeOf, type ResourceKind, type ResourceOnDisk } from './projectResources';
import { type JsonObject, collectStrings, findConnections, findTodos, isObject } from './workflowModel';

export interface ProjectIssue {
    severity: 'error' | 'warning' | 'info';
    /** The resource, without .json. */
    name: string;
    message: string;
    rule?: string;
}

export interface ProjectStage {
    stage: ResourceKind;
    /** Resources checked in this stage. */
    names: string[];
    issues: ProjectIssue[];
}

export interface ProjectCheck {
    /** One per resource type, in RESOURCE_ORDER. */
    stages: ProjectStage[];
    errors: number;
    warnings: number;
}

export const STAGE_TITLE: Record<ResourceKind, string> = { linkedService: 'Linked service', dataset: 'Dataset', trigger: 'Trigger', pipeline: 'Pipeline' };

/** Properties of a linked service that hold a credential. */
const SECRET_KEY = /(password|passphrase|secret|accountkey|accesskey|privatekey|functionkey|apikey|accesstoken|sastoken|sasuri|credential|serviceprincipalkey)/i;
/** Properties that match but only name or describe one. */
const NOT_SECRET = /^(secretName|secretVersion|encryptedCredential|servicePrincipalCredentialType|credential)$/i;
/** A credential inside a connection string or URL. */
const SECRET_TEXT = /(AccountKey|SharedAccessKey|SharedAccessSignature|Password|Pwd|sig)\s*=\s*[^;\s<@]{3,}/i;

const open = (v: unknown) => typeof v === 'string' && (v.includes('<TODO:') || v.trim().startsWith('@') || v.includes('@{'));
const lower = (s: string) => s.toLowerCase();

/** Paths of a linked service where a credential is written as text. */
function inlineSecrets(v: unknown, at = 'typeProperties', out: string[] = []): string[] {
    if (Array.isArray(v)) { v.forEach((x, i) => inlineSecrets(x, `${at}[${i}]`, out)); return out; }
    if (!isObject(v)) { return out; }
    if (v.type === 'AzureKeyVaultSecret') { return out; }
    if (v.type === 'SecureString') { if (typeof v.value === 'string' && v.value && !open(v.value)) { out.push(at); } return out; }
    for (const [k, x] of Object.entries(v)) {
        const p = `${at}.${k}`;
        if (typeof x === 'string') { if (x && !open(x) && ((SECRET_KEY.test(k) && !NOT_SECRET.test(k)) || SECRET_TEXT.test(x))) { out.push(p); } }
        else { inlineSecrets(x, p, out); }
    }
    return out;
}

interface Reference { name: string; parameters: string[] }

/** Every { referenceName, type } of one type in a file, with the parameters it passes. */
function references(v: unknown, type: string, out: Reference[] = []): Reference[] {
    if (Array.isArray(v)) { for (const x of v) { references(x, type, out); } return out; }
    if (!isObject(v)) { return out; }
    if (v.type === type && typeof v.referenceName === 'string') { out.push({ name: v.referenceName, parameters: Object.keys(isObject(v.parameters) ? v.parameters : {}) }); }
    for (const x of Object.values(v)) { references(x, type, out); }
    return out;
}

const declared = (r: ResourceOnDisk | undefined): JsonObject => { const p = propertiesOf(r?.value).parameters; return isObject(p) ? p : {}; };

/** Parameters a reference leaves out (no default) and those its target does not have. */
function parameterGaps(ref: Reference, target: ResourceOnDisk): { missing: string[]; unknown: string[] } {
    const own = declared(target);
    const has = new Set(Object.keys(own).map(lower));
    const given = new Set(ref.parameters.map(lower));
    return {
        missing: Object.entries(own).filter(([p, d]) => !given.has(lower(p)) && !(isObject(d) && d.defaultValue !== undefined)).map(([p]) => p),
        unknown: ref.parameters.filter(p => !has.has(lower(p))),
    };
}

/** Parameters of its own (`dataset().X`, `linkedService().X`) that a file reads and does not declare. */
function undeclared(r: ResourceOnDisk, fn: 'dataset' | 'linkedService'): string[] {
    const has = new Set(Object.keys(declared(r)).map(lower));
    const used = collectStrings(propertiesOf(r.value)).flatMap(s => [...s.matchAll(new RegExp(`\\b${fn}\\(\\)\\.(\\w+)`, 'gi'))].map(m => m[1]));
    return [...new Set(used)].filter(p => !has.has(lower(p)));
}

/**
 * Checks a project folder. With `pipeline`, only that pipeline and what it uses: the report of one save does not
 * repeat what is open in the rest of the project.
 */
export function checkProject(projectDir: string, registry: VerifiedRegistry | undefined, opts: { pipeline?: string } = {}): ProjectCheck {
    const all: Record<ResourceKind, ResourceOnDisk[]> = {
        linkedService: readResources(projectDir, 'linkedService'), dataset: readResources(projectDir, 'dataset'),
        trigger: readResources(projectDir, 'trigger'), pipeline: readResources(projectDir, 'pipeline'),
    };
    const runtimes = readResources(projectDir, 'integrationRuntime');
    const find = (kind: ResourceKind, name: string) => all[kind].find(r => r.name === name);
    const inScope = scopeOf(all, opts.pipeline);
    const failed = new Set<string>();
    const stages: ProjectStage[] = [];

    for (const stage of RESOURCE_ORDER) {
        const items = all[stage].filter(r => inScope(stage, r.name));
        const issues: ProjectIssue[] = [];
        for (const r of items) {
            const add = (severity: ProjectIssue['severity'], message: string, rule?: string) => {
                issues.push({ severity, name: r.name, message, ...(rule ? { rule } : {}) });
                if (severity === 'error') { failed.add(`${stage}:${r.name}`); }
            };
            if (!r.value || !isObject(r.value.properties)) { add('error', 'is not a readable resource file ({ name, properties })', 'STD-02'); continue; }
            if (r.value.name !== r.name) { add('error', `has the name "${String(r.value.name ?? '')}" inside; the file name must be the same`, 'STD-02'); }

            /** A reference to an earlier stage: its file, its parameters, and whether it passed its own check. */
            const use = (kind: 'linkedService' | 'dataset', ref: Reference) => {
                const title = lower(STAGE_TITLE[kind]);
                if (ref.name.includes('<TODO:')) { add('warning', `does not name its ${title} yet`, 'GEN-05'); return; }
                const target = find(kind, ref.name);
                if (!target) { add('error', `uses the ${title} ${ref.name}, which has no file in ${kind}/`, 'VAL-05'); return; }
                const gaps = parameterGaps(ref, target);
                if (gaps.missing.length) { add('error', `does not pass ${gaps.missing.join(', ')} to the ${title} ${ref.name}`, 'LS-05'); }
                if (gaps.unknown.length) { add('error', `passes ${gaps.unknown.join(', ')} to the ${title} ${ref.name}, which does not declare it`, 'LS-05'); }
                if (failed.has(`${kind}:${ref.name}`)) { add('info', `waits for the ${title} ${ref.name}, which has errors (see above)`, 'VAL-05'); }
            };
            const runtimeOf = (v: unknown) => {
                for (const x of references(v, 'IntegrationRuntimeReference')) {
                    if (!x.name.includes('<TODO:') && x.name !== 'AutoResolveIntegrationRuntime' && !runtimes.some(i => i.name === x.name)) { add('warning', `runs on the integration runtime ${x.name}, which has no file in integrationRuntime/`, 'LS-06'); }
                }
            };

            const p = r.value.properties;
            if (stage === 'linkedService') { checkLinkedService(r, registry, all.linkedService, add); runtimeOf(p); }
            if (stage === 'dataset') {
                checkType(r, 'dataset', registry?.datasetTypes, add);
                const ls = references(p.linkedServiceName, 'LinkedServiceReference');
                if (!ls.length) { add('error', 'has no linked service', 'VAL-05'); }
                for (const x of ls) { use('linkedService', x); }
                const gone = undeclared(r, 'dataset');
                if (gone.length) { add('error', `reads ${gone.map(x => `dataset().${x}`).join(', ')}, which it does not declare as a parameter`, 'LS-05'); }
            }
            if (stage === 'trigger') { checkTrigger(r, all.pipeline, registry, add); }
            if (stage === 'pipeline') {
                const seen = new Set<string>();
                for (const [kind, type] of [['linkedService', 'LinkedServiceReference'], ['dataset', 'DatasetReference']] as const) {
                    for (const x of references(p, type)) {
                        const key = `${kind}|${x.name}|${x.parameters.map(lower).sort().join()}`;
                        if (!seen.has(key)) { seen.add(key); use(kind, x); }
                    }
                }
                for (const child of new Map(references(p, 'PipelineReference').map(x => [x.name, x])).values()) {
                    if (!child.name.includes('<TODO:') && !find('pipeline', child.name)) { add('warning', `calls the pipeline ${child.name}, which has no file in pipeline/ — build it, or make sure the factory has it`, 'ACT-06'); }
                }
                runtimeOf(p);
            }
            const todos = findTodos(r.value).length;
            if (todos) { add('info', `${todos} <TODO:…> to fill in`, 'GEN-05'); }
        }
        stages.push({ stage, names: items.map(r => r.name), issues });
    }
    const count = (s: ProjectIssue['severity']) => stages.reduce((n, x) => n + x.issues.filter(i => i.severity === s).length, 0);
    return { stages, errors: count('error'), warnings: count('warning') };
}

type Add = (severity: ProjectIssue['severity'], message: string, rule?: string) => void;

/** Whether a resource belongs to the check: everything, or one pipeline with its triggers, datasets and linked services. */
function scopeOf(all: Record<ResourceKind, ResourceOnDisk[]>, pipeline: string | undefined): (kind: ResourceKind, name: string) => boolean {
    if (!pipeline) { return () => true; }
    const keep = new Set([`pipeline:${pipeline}`]);
    const own = all.pipeline.find(r => r.name === pipeline);
    for (const k of findConnections(own?.value)) { keep.add(k.startsWith('dataset:') ? k : `linkedService:${k}`); }
    for (const d of all.dataset) { if (keep.has(`dataset:${d.name}`)) { for (const l of findConnections(d.value)) { keep.add(`linkedService:${l}`); } } }
    for (const l of all.linkedService) { if (keep.has(`linkedService:${l.name}`)) { for (const v of findConnections(l.value)) { keep.add(`linkedService:${v}`); } } }
    for (const t of all.trigger) { if (t.value && fromAdfTrigger(t.value)?.pipelines.includes(pipeline)) { keep.add(`trigger:${t.name}`); } }
    return (kind, name) => keep.has(`${kind}:${name}`);
}

function checkType(r: ResourceOnDisk, what: string, known: { verifiedInRepo?: string[]; coreWdl?: string[]; documentedUnverified?: string[] } | undefined, add: Add): void {
    const type = typeOf(r.value);
    if (!type) { add('error', `has no ${what} type`, 'STD-02'); return; }
    if (!known || type.includes('<TODO:')) { return; }
    const has = (xs: string[] | undefined) => (xs ?? []).some(x => lower(x) === lower(type));
    if (has(known.verifiedInRepo) || has(known.coreWdl)) { return; }
    if (has(known.documentedUnverified)) { add('info', `UNVERIFIED ${what} type ${type}: documented, not yet proven by an export`, 'CAT-03'); }
    else { add('warning', `has the ${what} type ${type}, which is not in verified-registry.json yet`, 'CAT-05'); }
}

function checkLinkedService(r: ResourceOnDisk, registry: VerifiedRegistry | undefined, services: ResourceOnDisk[], add: Add): void {
    checkType(r, 'linked service', registry?.linkedServiceTypes, add);
    const tp = propertiesOf(r.value).typeProperties;
    for (const at of inlineSecrets(tp)) { add('error', `holds a credential as text at ${at} — reference a Key Vault secret, or use the managed identity`, 'LS-02'); }
    if (isObject(tp) && tp.encryptedCredential !== undefined) { add('warning', 'holds an encryptedCredential, which works in one factory only — reference a Key Vault secret', 'LS-01'); }
    if (isObject(tp) && (tp.trustServerCertificate === true || tp.enableServerCertificateValidation === false || tp.skipHostKeyValidation === true)) {
        add('warning', 'accepts any server certificate or host key, so the server is not proven to be the right one', 'LS-07');
    }
    for (const v of new Set(references(tp, 'LinkedServiceReference').map(x => x.name))) {
        if (v.includes('<TODO:')) { add('warning', 'does not name its Key Vault linked service yet', 'GEN-05'); continue; }
        const vault = services.find(s => s.name === v);
        if (!vault) { add('error', `reads a secret through ${v}, which has no file in linkedService/`, 'LS-04'); }
        else if (typeOf(vault.value) !== 'AzureKeyVault') { add('error', `reads a secret through ${v}, which is not an Azure Key Vault linked service`, 'LS-04'); }
    }
    const gone = undeclared(r, 'linkedService');
    if (gone.length) { add('error', `reads ${gone.map(x => `linkedService().${x}`).join(', ')}, which it does not declare as a parameter`, 'LS-05'); }
}

function checkTrigger(r: ResourceOnDisk, pipelines: ResourceOnDisk[], registry: VerifiedRegistry | undefined, add: Add): void {
    checkType(r, 'trigger', registry?.triggerTypes, add);
    const starts = propertiesOf(r.value).pipelines;
    const list = Array.isArray(starts) ? starts.filter(isObject) : [];
    if (!list.length) { add('warning', 'starts no pipeline', 'TRG-01'); }
    for (const s of list) {
        const name = isObject(s.pipelineReference) ? String(s.pipelineReference.referenceName ?? '') : '';
        const target = pipelines.find(p => p.name === name);
        if (!target) { add('error', `starts the pipeline ${name || '(none)'}, which has no file in pipeline/`, 'VAL-05'); continue; }
        const gaps = parameterGaps({ name, parameters: Object.keys(isObject(s.parameters) ? s.parameters : {}) }, target);
        if (gaps.missing.length) { add('warning', `does not pass ${gaps.missing.join(', ')} to ${name}, and there is no default`, 'TRG-03'); }
        if (gaps.unknown.length) { add('error', `passes ${gaps.unknown.join(', ')} to ${name}, which does not declare it`, 'TRG-03'); }
    }
}

/** The check as a section of the generation report. */
export function projectCheckMarkdown(c: ProjectCheck): string[] {
    const out = [`## Project check (${RESOURCE_ORDER.map(k => lower(STAGE_TITLE[k])).join(' → ')})`, '', 'Checked in this order, because each resource is used by those after it. Fix the first error first.', ''];
    c.stages.forEach((s, i) => {
        const n = (x: ProjectIssue['severity']) => s.issues.filter(y => y.severity === x).length;
        const state = !s.names.length ? 'none' : n('error') ? `${n('error')} error(s)` : n('warning') ? `passed with ${n('warning')} warning(s)` : 'passed';
        out.push(`${i + 1}. **${STAGE_TITLE[s.stage]}**: ${state}${s.names.length ? ` (${s.names.map(x => `\`${x}\``).join(', ')})` : ''}`);
        for (const x of s.issues) { out.push(`   - **${x.severity}** \`${x.name}\` ${x.message}${x.rule ? ` _(${x.rule})_` : ''}`); }
    });
    return [...out, ''];
}
