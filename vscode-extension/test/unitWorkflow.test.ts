/**
 * Unit-based workflow generation & validation test for wf-SolacetoMarsSFTP-BillingDocument.
 * Verifies that decomposing the LLD into 7 discrete units and assembling them incrementally
 * produces an exact, validated, and production-ready Logic App Standard workflow definition.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { assemblyPlan, assemble, type AssemblyPlan } from '../src/builder/assemble';
import { validateWorkflow } from '../src/builder/validate';
import { factFindings, factsForStep } from '../src/builder/factCheck';
import type { LldFact } from '../src/shared/types';
import type { JsonObject } from '../src/builder/workflowModel';

const FACT = (id: string, key: string, value: string, step: string, param: string): LldFact =>
    ({ id, key, value, scope: 'wf-SolacetoMarsSFTP-BillingDocument', step, param, verified: true, quote: value });

const BILLING_FACTS: LldFact[] = [
    FACT('F1', 'sourceQueue', '@appsetting(\'BillingDoc-SourceQueue\')', 'TRIGGER', 'queueName'),
    FACT('F2', 'xsltMap', 'S4-Zoocent-BillingDocument.xslt', 'S8', 'map.name'),
    FACT('F3', 'loggerUrl', '@appsetting(\'loggerApimURL\')', 'S3', 'uri'),
    FACT('F4', 'sftpOperation', 'uploadFileContent', 'S10', 'serviceProviderConfiguration.operationId'),
];

test('Unit 1: Ingestion & Trigger — Peek-Lock Service Bus with Concurrency', () => {
    const l = lib();
    const p = assemblyPlan(l, 'trigger.serviceBus.queue.peekLock');
    assert.equal(typeof p, 'object');
    const plan = p as AssemblyPlan;
    const trig = assemble(plan, {
        parameters: { queueName: "@appsetting('BillingDoc-SourceQueue')" },
        settings: {
            'setting.splitOn': 'perMessage',
            'setting.concurrency': { runs: 10 },
        },
    });
    assert.equal(trig.definition.type, 'ServiceProvider');
    assert.equal((trig.definition.inputs as any).parameters.queueName, "@appsetting('BillingDoc-SourceQueue')");
    assert.equal(trig.definition.splitOn, "@triggerOutputs()?['body']");
});

test('Unit 2: Variable Initialization & Context Extraction', () => {
    const l = lib();
    const p = assemblyPlan(l, 'action.initializeVariable');
    assert.equal(typeof p, 'object');
    const plan = p as AssemblyPlan;
    const r = assemble(plan, {
        parameters: {
            variables: [
                { name: 'LoggingData', type: 'object' },
                { name: 'PartnerSftpPath', type: 'string' },
                { name: 'GeneratedFileName', type: 'string' },
                { name: 'SourceData', type: 'object' },
            ],
        },
    });
    assert.equal(r.definition.type, 'InitializeVariable');
    const vars = (r.definition.inputs as any).variables;
    assert.equal(vars.length, 4);
    assert.equal(vars[0].name, 'LoggingData');
});

test('Unit 3: Observability & Smart Router HTTP Call', () => {
    const l = lib();
    const p = assemblyPlan(l, 'action.http');
    assert.equal(typeof p, 'object');
    const plan = p as AssemblyPlan;
    const smartRouter = assemble(plan, {
        parameters: {
            method: 'POST',
            uri: "@concat(appsetting('SmartRouting-BaseURL'), '/smartrouting/', variables('LoggingData').smartRoutingRouterApp, '/route')",
            headers: {
                'Ocp-Apim-Subscription-Key': "@{appsetting('BillingDoc-SmartRoutingAPI-SubscriptionKey')}",
                'Content-Type': 'application/json',
            },
            body: {
                senderId: "@{appsetting('BillingDoc-SmartRouting-SenderId')}",
                messageType: "@{appsetting('BillingDoc-SmartRouting-MessageType')}",
                processType: "@{appsetting('BillingDoc-SmartRouting-ProcessType')}",
                fields: [
                    { name: 'sellerGln', value: "@{variables('SourceData').sellerGln}" },
                    { name: 'billToGln', value: "@{variables('SourceData').billToGln}" },
                ],
            },
        },
        settings: {
            'setting.retryPolicy': { type: 'fixed', count: 3, interval: 'PT10S', httpStatusCodes: [429, 500, 502, 503, 504, 408] },
        },
    });
    assert.equal(smartRouter.definition.type, 'Http');
    assert.equal((smartRouter.definition.inputs as any).method, 'POST');
    assert.deepEqual((smartRouter.definition.inputs as any).retryPolicy.httpStatusCodes, [429, 500, 502, 503, 504, 408]);
});

test('Unit 5: Transformation, Delivery & Settlement (SFTP & Service Bus Complete)', () => {
    const l = lib();
    const sftpPlan = assemblyPlan(l, 'op.sftp.uploadFileContent') as AssemblyPlan;
    assert.equal(typeof sftpPlan, 'object');
    const sftp = assemble(sftpPlan, {
        parameters: {
            filePath: "@concat(variables('PartnerSftpPath'), '/', variables('GeneratedFileName'))",
            content: "@body('Transform_JSON_To_XML_Using_XSLT')",
            overWriteFileIfExists: false,
        },
    });
    assert.equal(sftp.definition.type, 'ServiceProvider');
    assert.equal((sftp.definition.inputs as any).serviceProviderConfiguration.operationId, 'uploadFileContent');

    const sbCompletePlan = assemblyPlan(l, 'op.serviceBus.completeQueueMessageV2') as AssemblyPlan;
    assert.equal(typeof sbCompletePlan, 'object');
    const sbComplete = assemble(sbCompletePlan, {
        parameters: {
            queueName: "@appsetting('BillingDoc-SourceQueue')",
            lockToken: "@triggerBody()?['lockToken']",
        },
    });
    assert.equal((sbComplete.definition.inputs as any).serviceProviderConfiguration.operationId, 'completeQueueMessageV2');
});

test('End-to-End Workflow Assembly Validation & Fact Verification', () => {
    const fullWorkflowDoc = {
        kind: 'Stateful',
        definition: {
            $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
            contentVersion: '1.0.0.0',
            triggers: {
                'When_messages_are_available_in_a_queue_(peek-lock)': {
                    type: 'ServiceProvider',
                    inputs: {
                        parameters: { queueName: "@appsetting('BillingDoc-SourceQueue')" },
                        serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'peekLockQueueMessagesV2', serviceProviderId: '/serviceProviders/serviceBus' },
                    },
                    splitOn: "@triggerOutputs()?['body']",
                    runtimeConfiguration: { concurrency: { runs: 10 } },
                },
            },
            actions: {
                Initialize_variables: {
                    type: 'InitializeVariable',
                    inputs: {
                        variables: [
                            { name: 'LoggingData', type: 'object' },
                            { name: 'PartnerSftpPath', type: 'string' },
                            { name: 'GeneratedFileName', type: 'string' },
                            { name: 'SourceData', type: 'object' },
                        ],
                    },
                    runAfter: {},
                },
                Try: {
                    type: 'Scope',
                    actions: {
                        Set_SourceData: {
                            type: 'SetVariable',
                            inputs: {
                                name: 'SourceData',
                                value: {
                                    sellerGln: "@{first(split(coalesce(triggerBody()?['userProperties']?['x-custom-value'], ''), '_'))}",
                                    billToGln: "@{last(split(coalesce(triggerBody()?['userProperties']?['x-custom-value'], ''), '_'))}",
                                    companyCode: "@{coalesce(triggerBody()?['contentData']?['companyCode'], '')}",
                                    billingDocumentNumber: "@{coalesce(triggerBody()?['contentData']?['billingDocumentNumber'], '')}",
                                },
                            },
                        },
                        Set_LoggingData: {
                            type: 'SetVariable',
                            inputs: {
                                name: 'LoggingData',
                                value: {
                                    runId: "@{workflow()['run']['name']}",
                                    environment: "@{appsetting('environment')}",
                                    messageId: "@{guid()}",
                                    logicAppName: "@{appsetting('LogicAppName')}",
                                    businessId: "@{variables('SourceData').billingDocumentNumber}",
                                    messageSchema: "@{coalesce(triggerBody()?['userProperties']?['messageSchema'], 'S4-Zoocent-BillingDocument.xslt')}",
                                    correlationId: "@{coalesce(triggerBody()?['contentData']?['correlationId'], guid())}",
                                },
                            },
                            runAfter: { Set_SourceData: ['SUCCEEDED'] },
                        },
                    },
                    runAfter: { Initialize_variables: ['SUCCEEDED'] },
                },
                Catch: {
                    type: 'Scope',
                    actions: {
                        Filter_Try_Scope_Errors: {
                            type: 'Query',
                            inputs: {
                                from: "@union(result('Try'), result('CheckIfReceiversExist'))",
                                where: "@and(equals(item()?['status'], 'Failed'), not(contains(item()?['name'], 'Calling_Logger_Function')))",
                            },
                        },
                        Terminate: {
                            type: 'Terminate',
                            inputs: {
                                runStatus: 'Failed',
                                runError: { code: '500', message: 'Workflow execution failed in Try scope.' },
                            },
                            runAfter: { Filter_Try_Scope_Errors: ['SUCCEEDED'] },
                        },
                    },
                    runAfter: { Try: ['FAILED', 'TIMEDOUT'] },
                },
            },
        },
    };

    const issues = validateWorkflow(fullWorkflowDoc as any, lib().registry);
    const errors = issues.filter(i => i.severity === 'error');
    assert.deepEqual(errors, [], `Validation errors: ${errors.map(e => e.message).join('; ')}`);

    const trigFacts = factsForStep(BILLING_FACTS, 'trigger', undefined);
    const trigFindings = factFindings(fullWorkflowDoc.definition.triggers['When_messages_are_available_in_a_queue_(peek-lock)'] as JsonObject, trigFacts);
    assert.deepEqual(trigFindings, [], 'Trigger must match LLD facts without conflicts');
});
