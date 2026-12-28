/**
 * The files of a Data Factory project beside the pipeline: linked services and datasets built from the catalog, written
 * and checked in one fixed order (linked service, dataset, trigger, pipeline). The shapes were learned from the export of a
 * published solution; every name and value here is synthetic.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { lib } from './helpers';
import { REPO_DIR } from './learningHelpers';
import { fromAdfPipeline, toAdfPipeline } from '../src/builder/adfPipeline';
import { checkProject, projectCheckMarkdown } from '../src/builder/projectCheck';
import { projectResources, propertiesOf, readResources, RESOURCE_ORDER, typeOf } from '../src/builder/projectResources';
import { planPaths, writeProject } from '../src/builder/projectWriter';
import { validateWorkflow } from '../src/builder/validate';
import { failureGaps } from '../src/builder/failurePath';
import { parseWorkflowText, type JsonObject, type WorkflowDoc } from '../src/builder/workflowModel';
import { copyTree } from '../src/learning/fsutil';
import { listGoldenCases } from '../src/learning/goldenCases';
import { measureGoldenRebuild } from '../src/learning/goldenRebuild';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const GOLDEN = path.join(REPO_DIR, 'evals', 'golden', 'ADF-GC-003', 'expected');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'adf-res-'));
const rm = (d: string) => fs.rmSync(d, { recursive: true, force: true });
const dsRef = (referenceName: string, parameters?: Obj) => ({ referenceName, type: 'DatasetReference', ...(parameters ? { parameters } : {}) });
const wf = (actions: Obj): WorkflowDoc => ({ kind: 'Pipeline', definition: { parameters: {}, variables: {}, triggers: { TR_Daily: { type: 'ScheduleTrigger', typeProperties: { recurrence: { frequency: 'Day', interval: 1, startTime: '2026-01-01T00:00:00Z', timeZone: 'UTC' } } } }, actions } as JsonObject });
const delta = () => wf({
    Copy_Source_To_Staging: { type: 'Copy', runAfter: {}, typeProperties: { source: { type: 'ODataSource' }, sink: { type: 'AzureSqlSink' } }, inputs: [dsRef('DS_Erp', { Url: '@pipeline().globalParameters.ErpUrl', UserName: 'x', Path: 'Customers' })], outputs: [dsRef('DS_Sql', { SchemaName: 'stg', TableName: 'Customer' })] },
    Update_Watermark: { type: 'SqlServerStoredProcedure', runAfter: { Copy_Source_To_Staging: ['SUCCEEDED'] }, typeProperties: { storedProcedureName: '[etl].[usp_UpdateWatermark]' }, linkedServiceName: { referenceName: 'LS_AzureSql_Orders', type: 'LinkedServiceReference' } },
});
/** Edits one resource file of a project copy. */
const edit = (dir: string, rel: string, change: (v: Obj) => void) => { const f = path.join(dir, rel); const v = JSON.parse(fs.readFileSync(f, 'utf8')); change(v); fs.writeFileSync(f, JSON.stringify(v)); };
const errorsOf = (dir: string) => checkProject(dir, lib().registry).stages.flatMap(s => s.issues.filter(i => i.severity === 'error').map(i => `${s.stage}/${i.name} ${i.message}`));

test('linked services and datasets are generated with their real type from how the pipeline uses them', () => {
    const files = projectResources(delta().definition, lib());
    const of = (name: string) => files.find(f => f.name === name)!;
    assert.deepEqual(files.map(f => f.name), ['LS_KeyVault', 'LS_AzureSql_Orders', 'LS_OData', 'DS_Erp', 'DS_Sql'], 'Key Vault first, then what reads from it, then the datasets');
    assert.equal(typeOf(of('LS_OData').value), 'OData');
    assert.equal(typeOf(of('DS_Sql').value), 'AzureSqlTable');
    const sql = propertiesOf(of('DS_Sql').value) as Obj;
    assert.equal(sql.linkedServiceName.referenceName, 'LS_AzureSql_Orders', 'the linked service the pipeline already names for that store');
    assert.deepEqual(Object.keys(sql.parameters), ['SchemaName', 'TableName']);
    const erp = propertiesOf(of('DS_Erp').value) as Obj;
    assert.deepEqual(erp.linkedServiceName.parameters.Url, { value: '@dataset().Url', type: 'Expression' });
    // No sample value of the catalog: a secret name is the project's own.
    assert.match((propertiesOf(of('LS_OData').value) as Obj).typeProperties.password.secretName, /^<TODO:/);
});

test('a dataset declares exactly the parameters the pipeline passes, under the names it uses', () => {
    const copy = (parameters: Obj, source: Obj) => projectResources(wf({ C: { type: 'Copy', runAfter: {}, typeProperties: { source, sink: { type: 'ParquetSink', storeSettings: { type: 'AzureBlobFSWriteSettings' } } }, inputs: [dsRef('DS_In', parameters)], outputs: [dsRef('DS_Out')] } }).definition, lib());
    const p = (files: ReturnType<typeof copy>, n: string) => propertiesOf(files.find(f => f.name === n)!.value) as Obj;
    const a = copy({ Schema: 'a', Table: 'b', Extra: 'c' }, { type: 'AzureSqlSource' });
    assert.deepEqual(Object.keys(p(a, 'DS_In').parameters), ['Schema', 'Table', 'Extra']);
    assert.equal(p(a, 'DS_In').typeProperties.table.value, '@dataset().Table');
    assert.equal(p(a, 'DS_Out').parameters, undefined, 'nothing is passed, so nothing may be required');
    assert.equal(p(a, 'DS_Out').typeProperties.location.folderPath, '<TODO:FolderPath>');
    // The store of a file format comes from its store settings, not from the sample in the catalog.
    const b = copy({ FolderPath: 'in' }, { type: 'DelimitedTextSource', storeSettings: { type: 'AzureBlobFSReadSettings' } });
    assert.equal(p(b, 'DS_In').typeProperties.location.type, 'AzureBlobFSLocation');
    assert.equal(p(b, 'DS_In').linkedServiceName.referenceName, 'LS_AdlsGen2');
    // Two parameters could be meant: that is a question, not a guess.
    const c = copy({ StagingSchema: 'a', InputSchema: 'b', TableName: 'c' }, { type: 'AzureSqlSource' });
    assert.equal(p(c, 'DS_In').typeProperties.schema, '<TODO:SchemaName>');
    const d = copy({ X: 1 }, { type: 'SomeNewSource' });
    assert.equal(p(d, 'DS_In').type, '<TODO:dataset type>', 'a store the catalog does not know stays open');
});

test('the linked service of the project is used instead of a second one for the same store', () => {
    const own = (name: string) => ({ name, file: '', value: { name, properties: { type: 'OData', typeProperties: {} } } as JsonObject });
    const service = (existing: ReturnType<typeof own>[]) => (propertiesOf(projectResources(delta().definition, lib(), existing).find(f => f.name === 'DS_Erp')!.value) as Obj).linkedServiceName.referenceName;
    assert.equal(service([own('LS_Erp')]), 'LS_Erp');
    assert.match(service([own('LS_Erp'), own('LS_Erp2')]), /<TODO:linked service, one of LS_Erp, LS_Erp2>/);
});

test('a project is written in the fixed order, under the output folder, and passes its own check', () => {
    const root = temp();
    try {
        const plan = planPaths(root, 'src', 'Sales', 'PL_Customer_Delta');
        const res = writeProject(plan, delta(), lib(), 'A');
        const folders = res.created.map(f => path.relative(plan.projectDir, path.dirname(f)));
        assert.deepEqual([...new Set(folders)], [...RESOURCE_ORDER, 'globalParameters']);
        assert.ok(res.created.every(f => f.startsWith(path.join(root, 'src', 'Sales'))));
        const check = checkProject(plan.projectDir, lib().registry, { pipeline: 'PL_Customer_Delta' });
        assert.deepEqual(check.stages.map(s => s.stage), ['linkedService', 'dataset', 'trigger', 'pipeline']);
        assert.equal(check.errors, 0, JSON.stringify(check.stages));
        assert.ok(check.stages.every(s => s.names.length), 'every stage has something to check');
        const md = projectCheckMarkdown(check).join('\n');
        assert.match(md, /linked service → dataset → trigger → pipeline/);
        assert.ok(md.indexOf('1. **Linked service**') < md.indexOf('2. **Dataset**') && md.indexOf('3. **Trigger**') < md.indexOf('4. **Pipeline**'));
    } finally { rm(root); }
});

test('a write that fails part-way takes back what it created and keeps what was there', () => {
    const root = temp();
    try {
        const plan = planPaths(root, 'src', 'Sales', 'PL_Customer_Delta');
        fs.mkdirSync(path.join(plan.projectDir, 'linkedService'), { recursive: true });
        fs.writeFileSync(path.join(plan.projectDir, 'linkedService', 'LS_AzureSql_Orders.json'), '{"name":"LS_AzureSql_Orders","properties":{"type":"AzureSqlDatabase"}}');
        fs.writeFileSync(plan.triggerDir, 'a file where the trigger folder belongs');
        assert.throws(() => writeProject(plan, delta(), lib(), 'A'));
        assert.deepEqual(fs.readdirSync(path.join(plan.projectDir, 'linkedService')), ['LS_AzureSql_Orders.json']);
        assert.deepEqual(readResources(plan.projectDir, 'dataset'), []);
        assert.ok(!fs.existsSync(plan.workflowFile));
    } finally { rm(root); }
});

test('no file is written through a linked folder that leads out of the workspace', t => {
    const root = temp();
    const outside = temp();
    try {
        const plan = planPaths(root, 'src', 'Sales', 'PL_Customer_Delta');
        fs.mkdirSync(plan.projectDir, { recursive: true });
        try { fs.symlinkSync(outside, path.join(plan.projectDir, 'linkedService'), 'junction'); } catch { t.skip('links are not allowed here'); return; }
        assert.throws(() => writeProject(plan, delta(), lib(), 'A'), /outside the workspace/);
        assert.deepEqual(fs.readdirSync(outside), []);
    } finally { rm(root); rm(outside); }
});

test('the project check names what is wrong, in the stage where it starts, and never prints a secret', () => {
    const dir = temp();
    try {
        copyTree(GOLDEN, dir);
        assert.deepEqual(errorsOf(dir), []);
        const secret = ['Pa55', 'w0rd', 'Synthetic'].join('-');
        edit(dir, 'linkedService/LS_AzureSqlDb.json', v => { v.properties.typeProperties.password = { type: 'SecureString', value: secret }; v.properties.typeProperties.trustServerCertificate = true; });
        edit(dir, 'dataset/DS_AzureSql_Table.json', v => { v.properties.parameters = { FolderPath: { type: 'string' } }; });
        edit(dir, 'trigger/TR_Customer_Delta_Hourly.json', v => { v.properties.pipelines[0].pipelineReference.referenceName = 'PL_Gone'; });
        fs.rmSync(path.join(dir, 'dataset', 'DS_OData_Entity.json'));
        const check = checkProject(dir, lib().registry);
        const all = check.stages.flatMap(s => s.issues.map(i => `${s.stage}/${i.name} ${i.severity} ${i.message} ${i.rule}`)).join('\n');
        assert.ok(!all.includes(secret) && !projectCheckMarkdown(check).join('\n').includes(secret), 'the value of a secret is never repeated');
        assert.match(all, /linkedService\/LS_AzureSqlDb error holds a credential as text at typeProperties\.password .*LS-02/);
        assert.match(all, /linkedService\/LS_AzureSqlDb warning accepts any server certificate .*LS-07/);
        assert.match(all, /dataset\/DS_AzureSql_Table error reads dataset\(\)\.SchemaName, dataset\(\)\.TableName, which it does not declare/);
        assert.match(all, /dataset\/DS_AzureSql_Table info waits for the linked service LS_AzureSqlDb/);
        assert.match(all, /trigger\/TR_Customer_Delta_Hourly error starts the pipeline PL_Gone/);
        assert.match(all, /pipeline\/PL_Customer_Delta_Load error uses the dataset DS_OData_Entity, which has no file/);
        // Only one pipeline: what it does not use is not repeated in its report.
        assert.deepEqual(checkProject(dir, lib().registry, { pipeline: 'PL_Shared_Audit_Log' }).stages.map(s => s.names), [[], [], [], ['PL_Shared_Audit_Log']]);
    } finally { rm(dir); }
});

test('every linked service and dataset shape of the catalog is valid by itself', () => {
    const dir = temp();
    try {
        const vault = lib().getEntry('connection.keyVault')!.codeView as Obj;
        for (const e of lib().entriesOfKind('connection', 'configuration').filter(x => x.about?.type || x.about?.datasetType)) {
            const d = path.join(dir, e.id);
            const isDataset = !!e.about?.datasetType;
            const put = (folder: string, value: Obj) => { fs.mkdirSync(path.join(d, folder), { recursive: true }); fs.writeFileSync(path.join(d, folder, `${value.name}.json`), JSON.stringify(value)); };
            put('linkedService', vault.LS_KeyVault);
            put(isDataset ? 'dataset' : 'linkedService', Object.values(e.codeView as Obj)[0] as Obj);
            assert.deepEqual(errorsOf(d), [], e.id);
            assert.ok(!checkProject(d, lib().registry).stages.some(s => s.issues.some(i => /not in verified-registry/.test(i.message))), `${e.id}: its type is in the registry`);
        }
    } finally { rm(dir); }
});

test('golden evaluation checks linked services, datasets and triggers before the pipelines', () => {
    const c = measureGoldenRebuild(REPO_DIR).cases.find(x => x.id === 'ADF-GC-003')!;
    assert.deepEqual(c.stages!.map(s => s.stage), ['linkedService', 'dataset', 'trigger', 'pipeline']);
    assert.ok(c.stages!.every(s => s.files > 0 && s.errors === 0), JSON.stringify(c.stages));
    assert.equal(c.metrics.assembled, c.metrics.nodes, 'every step is built from the catalog');
    const hub = temp();
    try {
        copyTree(REPO_DIR, hub);
        const expected = listGoldenCases(hub).find(x => x.id === 'ADF-GC-003')!.expectedDir;
        fs.rmSync(path.join(expected, 'linkedService', 'LS_KeyVault.json'));
        const broken = measureGoldenRebuild(hub).cases.find(x => x.id === 'ADF-GC-003')!;
        assert.match(broken.validatorErrors[0], /^linkedService: /, 'the cause comes first');
    } finally { rm(hub); }
});

test('an expression as a whole body or header is stored as ADF Studio exports it', () => {
    const raw = { name: 'P', properties: { activities: [{ name: 'Post', type: 'WebActivity', dependsOn: [], typeProperties: { method: 'POST', url: { value: '@variables(\'Url\')', type: 'Expression' }, headers: { 'Content-Type': 'application/json', 'x-api-key': { value: "@activity('Get').output.value", type: 'Expression' } }, body: { value: "@concat('a', 'b')", type: 'Expression' } } }], annotations: [] } };
    const { definition } = fromAdfPipeline(raw as unknown as JsonObject);
    assert.equal((definition as Obj).actions.Post.typeProperties.body, "@concat('a', 'b')");
    assert.deepEqual(toAdfPipeline('P', definition), raw);
    const text = { Post: { type: 'WebActivity', runAfter: {}, typeProperties: { headers: { a: '@{1}' }, body: '@{pipeline().RunId}' } } };
    const tp = ((toAdfPipeline('P', { actions: text } as unknown as JsonObject).properties as Obj).activities[0] as Obj).typeProperties;
    assert.deepEqual([tp.body, tp.headers.a], ['@{pipeline().RunId}', '@{1}'], 'text with an expression in it stays text');
});

test('a secret read from Key Vault without secure output and input is reported (ACT-15)', () => {
    const doc = parseWorkflowText(fs.readFileSync(path.join(GOLDEN, 'pipeline', 'PL_Shared_Audit_Log.json'), 'utf8'));
    const found = () => validateWorkflow(doc, lib().registry).filter(i => i.rule === 'ACT-15').map(i => i.target);
    assert.deepEqual(found(), []);
    const a = (doc.definition as Obj).actions;
    a.Get_Audit_Key.policy.secureOutput = false;
    a.Post_Audit_Event.policy.secureInput = false;
    assert.deepEqual(found(), ['Get_Audit_Key', 'Post_Audit_Event']);
    // The address in parts, as exports have it.
    a.Get_Audit_Key.typeProperties.url = "@concat('https://', variables('Vault'), '.vault.azure.net', '/secrets/', 'audit-api-key')";
    delete a.Get_Audit_Key.typeProperties.authentication;
    assert.deepEqual(found(), ['Get_Audit_Key', 'Post_Audit_Event']);
});

test('a call of the shared logging pipeline is a side branch, a call of another pipeline is not', () => {
    const gaps = (referenceName: string) => failureGaps(wf({ Report: { type: 'ExecutePipeline', runAfter: {}, typeProperties: { pipeline: { referenceName, type: 'PipelineReference' } } } })).map(g => g.activity);
    assert.deepEqual(gaps('PL_Shared_Audit_Log'), []);
    assert.deepEqual(gaps('PL_COMMON_LOGGER'), []);
    assert.deepEqual(gaps('PL_Audit_Data_Load'), ['Report']);
});
