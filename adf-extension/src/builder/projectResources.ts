/**
 * The linked services and datasets a pipeline needs, as ADF Git integration stores them.
 *
 * A pipeline names a dataset, and how it reads or writes it (AzureSqlSource, ParquetSink …) says what kind of dataset
 * it is. The catalog has the shape of that dataset and of the linked service behind it, so both files are built from the
 * skills. What the pipeline does not say (server, container, secret name) stays <TODO:…>; a store the catalog does not
 * know gets a skeleton with an open type. Nothing is guessed and no value of a catalog sample is copied.
 *
 * Pure, except for readResources (no vscode import).
 */
import * as fs from 'fs';
import * as path from 'path';
import type { CatalogEntry, SkillsLibrary } from '../skills/skillsLibrary';
import { type Json, type JsonObject, clone, findConnections, isObject, walkActions } from './workflowModel';

/**
 * The order in which the resources of a project are written and checked. Each one only refers to those before it
 * (standards-project STD-07); a pipeline's trigger is settled before the pipeline itself is judged.
 */
export const RESOURCE_ORDER = ['linkedService', 'dataset', 'trigger', 'pipeline'] as const;
export type ResourceKind = typeof RESOURCE_ORDER[number];

const MAX_FILES = 500;
const MAX_FILE = 4 * 1024 * 1024;

export interface ResourceOnDisk {
    /** File name without .json: the name Data Factory knows it by. */
    name: string;
    file: string;
    /** The file content; undefined when it is not a JSON object. */
    value?: JsonObject;
}

/** The JSON files of one resource folder of a project, sorted by name. */
export function readResources(projectDir: string, folder: string): ResourceOnDisk[] {
    const dir = path.join(projectDir, folder);
    let names: string[];
    try { names = fs.readdirSync(dir).filter(f => /\.json$/i.test(f)).sort().slice(0, MAX_FILES); } catch { return []; }
    return names.map(f => {
        const file = path.join(dir, f);
        let value: unknown;
        try {
            const st = fs.statSync(file);
            if (st.isFile() && st.size <= MAX_FILE) { value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
        } catch { /* reported as unreadable by the check */ }
        return { name: f.replace(/\.json$/i, ''), file, ...(isObject(value) ? { value } : {}) };
    });
}

export const propertiesOf = (value: JsonObject | undefined): JsonObject => (isObject(value?.properties) ? value!.properties as JsonObject : {});
export const typeOf = (value: JsonObject | undefined): string => String(propertiesOf(value).type ?? '');

export interface GeneratedResource {
    kind: 'linkedService' | 'dataset';
    name: string;
    value: JsonObject;
    /** Catalog entry the shape comes from; undefined = a skeleton with an open type. */
    catalogId?: string;
}

interface DatasetUse {
    /** Parameter names the pipeline passes, in the order they first appear. */
    parameters: string[];
    /** Type of the Copy / Lookup source or sink that uses it. */
    store?: string;
    /** Type of its store settings (AzureBlobFSReadSettings), for file formats. */
    settings?: string;
}

const lower = (v: unknown) => String(v ?? '').toLowerCase();
const objects = (v: unknown): JsonObject[] => (Array.isArray(v) ? v : [v]).filter(isObject) as JsonObject[];

/** How the pipeline uses each dataset it names. */
export function datasetUses(definition: JsonObject): Map<string, DatasetUse> {
    const out = new Map<string, DatasetUse>();
    const add = (ref: unknown, store?: unknown) => {
        if (!isObject(ref) || ref.type !== 'DatasetReference' || typeof ref.referenceName !== 'string' || ref.referenceName.startsWith('<TODO')) { return; }
        const use = out.get(ref.referenceName) ?? { parameters: [] };
        for (const p of Object.keys(isObject(ref.parameters) ? ref.parameters : {})) { if (!use.parameters.some(x => lower(x) === lower(p))) { use.parameters.push(p); } }
        if (isObject(store)) {
            if (typeof store.type === 'string') { use.store ??= store.type; }
            if (isObject(store.storeSettings) && typeof store.storeSettings.type === 'string') { use.settings ??= store.storeSettings.type; }
        }
        out.set(ref.referenceName, use);
    };
    walkActions(definition, (_n, a) => {
        const tp = isObject(a.typeProperties) ? a.typeProperties : {};
        for (const r of objects(a.inputs)) { add(r, tp.source); }
        for (const r of objects(a.outputs)) { add(r, tp.sink); }
        for (const r of objects(tp.dataset)) { add(r, tp.source ?? { storeSettings: tp.storeSettings }); }
    });
    for (const k of findConnections(definition)) { if (k.startsWith('dataset:') && !out.has(k.slice(8))) { out.set(k.slice(8), { parameters: [] }); } }
    return out;
}

/** File stores a format dataset can point at: linked service type and the property that names the container. */
const FILE_STORES: Record<string, { linkedService: string; root?: string }> = {
    azureblobstorage: { linkedService: 'AzureBlobStorage', root: 'container' },
    azureblobfs: { linkedService: 'AzureBlobFS', root: 'fileSystem' },
    sftp: { linkedService: 'Sftp' },
};

/** The one shape of an entry's codeView ({ "<sample name>": { name, properties } }) with its sample name. */
function shapeOf(entry: CatalogEntry | undefined): { name: string; value: JsonObject } | undefined {
    const cv = entry?.codeView;
    if (!isObject(cv)) { return undefined; }
    const [name, value] = Object.entries(cv)[0] ?? [];
    return name && isObject(value) && isObject(value.properties) ? { name, value: clone(value) } : undefined;
}

const aboutList = (e: CatalogEntry, key: string): string[] => (Array.isArray(e.about?.[key]) ? e.about![key] as unknown[] : []).map(lower);

/** The linked service type an activity needs: its catalog entry is related to exactly one connection. */
function connectionOfActivity(lib: SkillsLibrary, type: unknown): string | undefined {
    const hits = new Set(lib.entriesOfKind('action').filter(e => lower(e.about?.type) === lower(type)).flatMap(e => e.related ?? []).filter(r => r.startsWith('connection.')));
    return hits.size === 1 ? String(lib.getEntry([...hits][0])?.about?.type ?? '') || undefined : undefined;
}

function mapJson(v: Json, f: (x: JsonObject) => Json | undefined): Json {
    if (Array.isArray(v)) { return v.map(x => mapJson(x, f)); }
    if (!isObject(v)) { return v; }
    const own = f(v);
    if (own !== undefined) { return own; }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapJson(x as Json, f)]));
}

/** "SchemaName", "schema" and "Schema_Name" are the same word. */
function word(name: string): string {
    const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    return n.replace(/(name|path)$/, '') || n;
}

/** The parameter the pipeline passes for one the catalog shape has: the same word, else the only one that contains it. */
function passedFor(own: string, passed: string[]): string | undefined {
    const same = passed.find(p => word(p) === word(own));
    if (same) { return same; }
    const near = passed.filter(p => word(p).includes(word(own)));
    return near.length === 1 ? near[0] : undefined;
}

/** The dataset declares the parameters the pipeline passes, and uses them where the catalog shape has its own. */
function fitParameters(value: JsonObject, passed: string[]): JsonObject {
    const properties = value.properties as JsonObject;
    const taken = new Map(Object.keys(isObject(properties.parameters) ? properties.parameters : {}).map(p => [lower(p), passedFor(p, passed)]));
    const fitted = mapJson(properties, x => {
        const m = x.type === 'Expression' && typeof x.value === 'string' ? /^@dataset\(\)\.(\w+)$/.exec(x.value) : null;
        if (!m) { return undefined; }
        const p = taken.get(lower(m[1]));
        return p ? { value: `@dataset().${p}`, type: 'Expression' } : `<TODO:${m[1]}>`;
    }) as JsonObject;
    if (passed.length) { fitted.parameters = Object.fromEntries(passed.map(p => [p, { type: 'string' }])); } else { delete fitted.parameters; }
    return { ...value, properties: fitted };
}

/**
 * The linked service and dataset files the pipeline needs, linked services first and Key Vault before what reads from it.
 * `existing` are the linked services of the project: one of the right type is used instead of a second one.
 */
export function projectResources(definition: JsonObject, lib: SkillsLibrary | undefined, existing: ResourceOnDisk[] = []): GeneratedResource[] {
    const services = new Map<string, GeneratedResource & { type: string }>();
    const named = findConnections(definition);
    const connection = (type: string) => lib?.entriesOfKind('connection').find(e => lower(e.about?.type) === lower(type));

    const addService = (name: string, type: string | undefined) => {
        if (services.has(name)) { return; }
        const entry = type ? connection(type) : undefined;
        const shape = shapeOf(entry);
        if (!entry || !shape) {
            const open = type ?? '<TODO:linked service type>';
            services.set(name, { kind: 'linkedService', name, type: type ?? '', value: { name, properties: { type: open, annotations: [], typeProperties: {} } } });
            return;
        }
        const value = mapJson({ ...shape.value, name }, x => {
            if (x.type !== 'AzureKeyVaultSecret') { return undefined; }
            const secret = isObject(x.secretName) || String(x.secretName ?? '').includes('@') ? x.secretName : '<TODO:name of the secret in Key Vault>';
            return { type: 'AzureKeyVaultSecret', store: { referenceName: serviceFor('AzureKeyVault'), type: 'LinkedServiceReference' }, secretName: secret } as Json;
        }) as JsonObject;
        services.set(name, { kind: 'linkedService', name, type: String(entry.about?.type ?? type), value, catalogId: entry.id });
    };

    /** The linked service for a store: the project's own, one the pipeline names, else the catalog's name for it. */
    const serviceFor = (type: string): string => {
        const own = [...new Set([...existing.filter(e => lower(typeOf(e.value)) === lower(type)).map(e => e.name), ...[...services.values()].filter(s => lower(s.type) === lower(type)).map(s => s.name)])];
        if (own.length === 1) { return own[0]; }
        if (own.length > 1) { return `<TODO:linked service, one of ${own.slice(0, 5).join(', ')}>`; }
        const name = shapeOf(connection(type))?.name;
        if (!name) { return `<TODO:linked service of type ${type}>`; }
        addService(name, type);
        return name;
    };

    // Linked services the pipeline names itself (stored procedures, functions, notebooks).
    walkActions(definition, (_n, a) => {
        const ref = isObject(a.linkedServiceName) && typeof a.linkedServiceName.referenceName === 'string' ? a.linkedServiceName.referenceName : undefined;
        if (!ref || ref.startsWith('<TODO') || !lib) { return; }
        const known = existing.find(e => e.name === ref);
        const type = known ? typeOf(known.value) || undefined : connectionOfActivity(lib, a.type);
        if (type) { addService(ref, type); }
    });
    for (const k of named) {
        if (k.startsWith('dataset:')) { continue; }
        addService(k, typeOf(existing.find(e => e.name === k)?.value) || undefined);
    }

    const datasets: GeneratedResource[] = [];
    for (const [name, use] of datasetUses(definition)) {
        const entry = use.store ? lib?.entriesOfKind('configuration').find(e => aboutList(e, 'activityTypes').includes(lower(use.store))) : undefined;
        const shape = shapeOf(entry);
        if (!entry || !shape) {
            const parameters = Object.fromEntries(use.parameters.map(p => [p, { type: 'string' }]));
            datasets.push({
                kind: 'dataset', name,
                value: { name, properties: { linkedServiceName: { referenceName: '<TODO:linked service>', type: 'LinkedServiceReference' }, ...(use.parameters.length ? { parameters } : {}), annotations: [], type: '<TODO:dataset type>', typeProperties: {} } },
            });
            continue;
        }
        const value = fitParameters({ ...shape.value, name }, use.parameters);
        const properties = value.properties as JsonObject;
        const tp = isObject(properties.typeProperties) ? properties.typeProperties : {};
        let service = String(entry.about?.linkedServiceType ?? '');
        const store = FILE_STORES[lower(use.settings).replace(/(read|write)settings$/, '')];
        if (store && isObject(tp.location)) {
            const { folderPath, fileName } = tp.location;
            tp.location = { type: `${store.linkedService}Location`, ...(store.root ? { [store.root]: `<TODO:${store.root}>` } : {}), ...(folderPath !== undefined ? { folderPath } : {}), ...(fileName !== undefined ? { fileName } : {}) };
            service = store.linkedService;
        }
        if (isObject(properties.linkedServiceName)) { properties.linkedServiceName.referenceName = service ? serviceFor(service) : '<TODO:linked service>'; }
        datasets.push({ kind: 'dataset', name, value, catalogId: entry.id });
    }

    const vaultFirst = (a: { type: string; name: string }, b: { type: string; name: string }) => Number(lower(b.type) === 'azurekeyvault') - Number(lower(a.type) === 'azurekeyvault') || a.name.localeCompare(b.name);
    return [
        ...[...services.values()].sort(vaultFirst).map(({ type: _t, ...r }) => { void _t; return r; }),
        ...datasets.sort((a, b) => a.name.localeCompare(b.name)),
    ];
}
