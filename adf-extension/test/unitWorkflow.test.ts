/**
 * The two pipelines of docs/sample-lld-adf.md, put together unit by unit from catalog entries: each activity is built
 * by the assembler, goes where the design says, and the result is a valid pipeline whose failures are not masked.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { assemble, assemblyPlan } from '../src/builder/assemble';
import { fromAdfPipeline } from '../src/builder/adfPipeline';
import { deadHandlers, failureGaps } from '../src/builder/failurePath';
import { factFindings, factsForStep } from '../src/builder/factCheck';
import { validateWorkflow } from '../src/builder/validate';
import { type JsonObject, type WorkflowDoc, declareVariable, emptyWorkflow, insertAction, listContainers, serializeAdfPipeline, setTrigger } from '../src/builder/workflowModel';
import type { LldFact } from '../src/shared/types';

const build = (id: string, parameters: Record<string, unknown>): JsonObject => {
    const p = assemblyPlan(lib(), id);
    if (typeof p !== 'object') { throw new Error(`${id}: ${p}`); }
    const r = assemble(p, { parameters });
    assert.deepEqual(r.missing, [], id);
    return r.definition;
};
const add = (doc: WorkflowDoc, container: string, name: string, definition: JsonObject, runAfter?: Record<string, string[]>) => {
    declareVariable(doc, definition);
    insertAction(doc, container, name, definition, runAfter);
};
const errors = (doc: WorkflowDoc) => validateWorkflow(doc, lib().registry, { failurePath: 'error' }).filter(i => i.severity === 'error').map(i => `${i.rule ?? ''} ${i.message}`);
const dataset = (referenceName: string, parameters: JsonObject = {}) => ({ referenceName, type: 'DatasetReference', parameters });
const DB = { timeout: '0.00:10:00', retry: 2, retryIntervalInSeconds: 30 };

function copyTable(): WorkflowDoc {
    const doc = emptyWorkflow();
    doc.definition.parameters = { SchemaName: { type: 'String' }, TableName: { type: 'String' }, RunDate: { type: 'String' } };
    const log = (Status: string, RowsCopied: string, ErrorMessage: string) => build('action.storedProcedure', {
        storedProcedureName: 'etl.usp_LogLoad', linkedServiceName: { referenceName: 'LS_AzureSql_OrderMgmt', type: 'LinkedServiceReference' }, policy: DB,
        storedProcedureParameters: Object.fromEntries(Object.entries({ RunId: '@pipeline().RunId', TableName: '@pipeline().parameters.TableName', Status, RowsCopied, ErrorMessage, LoadDate: '@pipeline().parameters.RunDate' }).map(([k, value]) => [k, { value, type: 'String' }])),
    });
    add(doc, '$root', 'Copy_Table_To_Raw', build('action.copy', {
        inputs: [dataset('DS_Sql_Table', { SchemaName: '@pipeline().parameters.SchemaName', TableName: '@pipeline().parameters.TableName' })],
        outputs: [dataset('DS_Adls_Parquet', { TableName: '@pipeline().parameters.TableName', RunDate: '@pipeline().parameters.RunDate' })],
        source: { type: 'AzureSqlSource', sqlReaderQuery: '@concat(\'SELECT * FROM [\', pipeline().parameters.SchemaName, \'].[\', pipeline().parameters.TableName, \']\')' }, sink: { type: 'ParquetSink' },
        policy: { timeout: '0.02:00:00', retry: 3, retryIntervalInSeconds: 30 },
    }));
    add(doc, '$root', 'Log_Success', log('Succeeded', "@string(activity('Copy_Table_To_Raw').output.rowsCopied)", ''), { Copy_Table_To_Raw: ['SUCCEEDED'] });
    add(doc, '$root', 'Log_Failure', log('Failed', '0', "@activity('Copy_Table_To_Raw').error.message"), { Copy_Table_To_Raw: ['FAILED'] });
    return doc;
}

test('child pipeline: without its Fail activity a failed copy is not told to the caller as the design says', () => {
    const doc = copyTable();
    // Log_Success is skipped then, so the run is Failed, but with no message and code of its own.
    assert.deepEqual(failureGaps(doc).filter(g => g.activity === 'Copy_Table_To_Raw').map(g => [g.kind, g.ends]), [['noFail', ['Log_Failure']]]);
    add(doc, '$root', 'Fail_Child', build('action.fail', { message: "@concat('Copy failed for ', pipeline().parameters.TableName)", errorCode: 'COPY_FAILED' }), { Log_Failure: ['COMPLETED'] });
    assert.deepEqual(failureGaps(doc).filter(g => g.activity === 'Copy_Table_To_Raw'), []);
    assert.deepEqual(errors(doc), []);
    const facts: LldFact[] = [
        { id: 'F1', key: 'copy.retry', value: '3', scope: 'global', step: 'S1', param: 'policy.retry', verified: true },
        { id: 'F2', key: 'copy.timeout', value: '0.02:00:00', scope: 'global', step: 'S1', param: 'policy.timeout', verified: true },
        { id: 'F3', key: 'log.procedure', value: 'etl.usp_LogLoad', scope: 'global', step: 'S2', param: 'storedProcedureName', verified: true },
    ];
    const at = (name: string) => (doc.definition.actions as Record<string, JsonObject>)[name];
    assert.deepEqual(factFindings(at('Copy_Table_To_Raw'), factsForStep(facts, 'action', 'S1')), []);
    assert.deepEqual(factFindings(at('Log_Success'), factsForStep(facts, 'action', 'S2')), []);
    assert.match(factFindings({ ...at('Copy_Table_To_Raw'), policy: { timeout: '0.02:00:00', retry: 0 } }, factsForStep(facts, 'action', 'S1'))[0].message, /copy\.retry = "3".*\(FACT-CONFLICT\)/);
});

test('orchestrator: loop, list of failed tables and a check at the end; saved and read again it is the same pipeline', () => {
    const doc = emptyWorkflow();
    doc.definition.parameters = { RunDate: { type: 'String' } };
    setTrigger(doc, 'TR_Sales_Orders_Daily', build('trigger.schedule', { frequency: 'Day', interval: 1, startTime: '2026-12-01T02:00:00Z', timeZone: 'UTC' }));
    add(doc, '$root', 'Lookup_Table_List', build('action.lookup', { source: { type: 'AzureSqlSource', sqlReaderQuery: 'SELECT SchemaName, TableName FROM etl.TableList WHERE IsActive = 1' }, dataset: dataset('DS_Sql_Control'), firstRowOnly: false, policy: DB }));
    add(doc, '$root', 'ForEach_Table', build('action.forEach', { items: "@activity('Lookup_Table_List').output.value", isSequential: false, batchCount: 5 }));
    add(doc, 'ForEach_Table', 'Execute_Copy_Table', build('action.executePipeline', { pipeline: { referenceName: 'PL_Sales_Copy_Table', type: 'PipelineReference' }, waitOnCompletion: true, parameters: { SchemaName: '@item().SchemaName', TableName: '@item().TableName', RunDate: '@pipeline().parameters.RunDate' } }));
    add(doc, 'ForEach_Table', 'Record_Failed_Table', build('action.appendVariable', { variableName: 'FailedTables', value: '@item().TableName' }), { Execute_Copy_Table: ['FAILED'] });
    add(doc, '$root', 'If_Any_Table_Failed', build('action.ifCondition', { expression: "@greater(length(variables('FailedTables')), 0)" }), { ForEach_Table: ['COMPLETED'] });
    add(doc, 'If_Any_Table_Failed', 'Notify_Failure', build('action.webActivity', { url: '@pipeline().globalParameters.NotifyUrl', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: "@concat('{\"runId\": \"', pipeline().RunId, '\"}')", policy: { timeout: '0.00:01:00', retry: 0, retryIntervalInSeconds: 30 } }));
    add(doc, 'If_Any_Table_Failed', 'Fail_Run', build('action.fail', { message: "@concat('Load failed for: ', join(variables('FailedTables'), ', '))", errorCode: 'LOAD_FAILED' }), { Notify_Failure: ['COMPLETED'] });

    assert.deepEqual(doc.definition.variables, { FailedTables: { type: 'Array' } }, 'declared by the tool');
    assert.deepEqual(errors(doc), []);
    assert.deepEqual([failureGaps(doc).filter(g => g.activity === 'ForEach_Table'), deadHandlers(doc)], [[], []], 'the check at the end fails the run');
    // A failed lookup skips the loop and with it the check: the run is Failed, and the tool says nobody reports why.
    assert.deepEqual(failureGaps(doc).map(g => [g.activity, g.kind]), [['Lookup_Table_List', 'unseen']]);

    const file = JSON.parse(serializeAdfPipeline(doc, 'PL_Sales_Orders_Load'));
    assert.deepEqual(file.properties.activities.map((a: { name: string }) => a.name), ['Lookup_Table_List', 'ForEach_Table', 'If_Any_Table_Failed']);
    assert.deepEqual(file.properties.activities[2].dependsOn, [{ activity: 'ForEach_Table', dependencyConditions: ['Completed'] }]);
    assert.deepEqual(file.properties.activities[2].typeProperties.ifTrueActivities.map((a: { name: string }) => a.name), ['Notify_Failure', 'Fail_Run']);
    const again: WorkflowDoc = { kind: 'Pipeline', definition: fromAdfPipeline(file).definition };
    assert.deepEqual(JSON.parse(serializeAdfPipeline(again, 'PL_Sales_Orders_Load')), file);
    assert.ok(listContainers(again.definition).some(c => c.id === 'If_Any_Table_Failed#else'), 'the empty False branch is still a place for a step');
});
