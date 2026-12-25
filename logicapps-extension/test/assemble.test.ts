/**
 * Catalog slot filling (assemble.ts): plans from the real catalog, assembly that never copies
 * sample values, invariants, catalog conformance checks, missing references, unsupported literals.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import {
    assemblyPlan, assemble, slotsFromDefinition, applyInvariants, checkAgainstEntry, entryForNode, missingReferences, outOfOrderReferences, unsupportedLiterals,
    slotEntryForPrompt, leafPaths, type AssemblyPlan,
} from '../src/builder/assemble';
import { catalogIssues } from '../src/builder/catalogCheck';

const plan = (id: string): AssemblyPlan => {
    const p = assemblyPlan(lib(), id);
    assert.equal(typeof p, 'object', `${id} should be assemblable: ${String(p)}`);
    return p as AssemblyPlan;
};

test('assemblyPlan: common entries are assemblable, the rest say why', () => {
    const l = lib();
    const buildable = l.entriesOfKind('trigger', 'action', 'connectorOperation');
    const ok = buildable.filter(e => typeof assemblyPlan(l, e.id) === 'object');
    // The share depends on the catalog version; the entries below are the ones builds use most.
    assert.ok(ok.length >= 60, `only ${ok.length} of ${buildable.length} assemblable`);
    for (const id of ['trigger.recurrence', 'action.initializeVariable', 'action.response', 'op.serviceBus.sendMessage', 'op.serviceBus.completeQueueMessageV2']) { plan(id); }
    const why = assemblyPlan(l, 'connection.serviceBus');
    assert.equal(typeof why, 'string');
    assert.equal(typeof assemblyPlan(l, 'no.such.entry'), 'string');
});

test('assemble: Service Bus send — identity from the catalog, values from the answer, no sample values', () => {
    const p = plan('op.serviceBus.sendMessage');
    const r = assemble(p, { parameters: { entityName: "@appsetting('Orders-TargetQueue')", message: { contentData: "@body('Map_Order')", contentType: 'application/json' } } });
    const d = r.definition as any;
    assert.equal(d.type, 'ServiceProvider');
    assert.equal(d.inputs.serviceProviderConfiguration.operationId, 'sendMessage');
    assert.equal(d.inputs.serviceProviderConfiguration.serviceProviderId, '/serviceProviders/serviceBus');
    assert.equal(d.inputs.serviceProviderConfiguration.connectionName, 'serviceBus');
    assert.equal(d.inputs.parameters.entityName, "@appsetting('Orders-TargetQueue')");
    assert.equal(d.inputs.parameters.message.contentData, "@body('Map_Order')");
    // The sample's userProperties / x-correlation-id was not copied.
    assert.ok(!JSON.stringify(d).includes('x-correlation-id'));
    assert.deepEqual(r.missing, []);
    assert.equal(d.runAfter, undefined);
});

test('assemble: a missing required parameter becomes <TODO:name>, never the sample', () => {
    const p = plan('op.serviceBus.completeQueueMessageV2');
    const r = assemble(p, { parameters: { lockToken: "@triggerBody()?['lockToken']" } });
    const d = r.definition as any;
    assert.equal(d.inputs.parameters.queueName, '<TODO:queueName>');
    assert.deepEqual(r.missing, ['queueName']);
});

test('assemble: project connection names are used, unknown ones are refused', () => {
    const p = plan('op.serviceBus.sendMessage');
    const a = assemble(p, { parameters: { entityName: 'x', message: {} }, connection: 'sb-orders' }, { connectionKeys: ['sb-orders'] });
    assert.equal((a.definition as any).inputs.serviceProviderConfiguration.connectionName, 'sb-orders');
    const b = assemble(p, { parameters: { entityName: 'x', message: {} }, connection: 'made-up' });
    assert.equal((b.definition as any).inputs.serviceProviderConfiguration.connectionName, 'serviceBus');
    assert.ok(b.warnings.some(w => w.includes('made-up')));
});

test('assemble: allowed values are normalised, numbers coerced, wrong values reported', () => {
    const p = plan('trigger.recurrence');
    const r = assemble(p, { parameters: { frequency: 'hour', interval: '2', timeZone: 'UTC' } });
    const d = r.definition as any;
    assert.equal(d.type, 'Recurrence');
    assert.equal(d.recurrence.frequency, 'Hour');
    assert.equal(d.recurrence.interval, 2);
    const bad = assemble(p, { parameters: { frequency: 'Fortnight', interval: 1 } });
    assert.ok(bad.warnings.some(w => w.includes('Fortnight')));
});

test('assemble: an unconditional project default is applied; a reference setting left out is pointed out', () => {
    const p = plan('trigger.serviceBus.queue.peekLock');
    const r = assemble(p, { parameters: { queueName: "@appsetting('Orders-SourceQueue')" } });
    const d = r.definition as any;
    // splitOn's project default is exactly the "perMessage" shape: applied, and said so.
    assert.equal(d.splitOn, "@triggerOutputs()?['body']");
    assert.ok(r.defaults.some(x => x.startsWith('splitOn')), r.defaults.join());
    // Concurrency's default depends on the flow ("1 when ordering matters"): not guessed — a warning instead.
    assert.equal(d.runtimeConfiguration, undefined);
    assert.ok(r.warnings.some(w => w.includes('concurrency')), r.warnings.join(' | '));
    // An explicit choice wins over both.
    const serial = assemble(p, { parameters: { queueName: 'q' }, settings: { concurrency: 'serial', splitOn: null } });
    assert.equal((serial.definition as any).runtimeConfiguration.concurrency.runs, 1);
    assert.equal((serial.definition as any).splitOn, undefined);
    assert.deepEqual(serial.defaults, []);
    // Http retryPolicy may be given by its shape name as a parameter.
    const http = assemble(plan('action.http'), { parameters: { method: 'post', uri: "@appsetting('X')", retryPolicy: 'fixed' } });
    assert.deepEqual((http.definition as any).inputs.retryPolicy, { type: 'fixed', count: 3, interval: 'PT10S' });
    assert.equal((http.definition as any).inputs.method, 'POST');
    const e = slotEntryForPrompt(lib(), p) as any;
    assert.ok(e.settings.some((s: any) => s.appliedWhenOmitted === 'perMessage'));
    assert.ok(!JSON.stringify(e).includes('"runs":10') || JSON.stringify(e).includes('bounded'), 'reference values are not shown, only shapes');
});

test('assemble: settings by path, id or shape name; unknown parameters are reported, not invented', () => {
    const p = plan('trigger.recurrence');
    const r = assemble(p, { parameters: { frequency: 'Day', interval: 1, bogus: 1 }, settings: { 'setting.concurrency.trigger': 'serial' } });
    const d = r.definition as any;
    assert.equal(d.runtimeConfiguration?.concurrency?.runs, 1);
    assert.ok(r.warnings.some(w => w.includes('bogus')));
    const v = plan('action.initializeVariable');
    const iv = assemble(v, { parameters: { variables: [{ name: 'OrderId', type: 'String', value: '' }, { name: 'Count' }] } });
    const vars = (iv.definition as any).inputs.variables;
    assert.equal(vars[0].type, 'string');
    assert.equal(vars[1].type, '<TODO:type>');
    assert.ok(iv.missing.includes('variables[].type'));
});

test('assemble: a setting given with its path around the value is not nested twice', () => {
    const http = (settings: Record<string, unknown>) => assemble(plan('action.http'), { parameters: { method: 'POST', uri: "@appsetting('X')" }, settings: { 'inputs.retryPolicy': 'fixed', ...settings } }).definition as any;
    // The live case: the catalog shows {"limit":{"timeout":"PT25S"}} for limit.timeout, and the answer repeated that form.
    for (const given of ['PT1M', { timeout: 'PT1M' }, { limit: { timeout: 'PT1M' } }]) {
        assert.deepEqual(http({ 'limit.timeout': given }).limit, { timeout: 'PT1M' }, JSON.stringify(given));
    }
    assert.deepEqual(http({ 'limit.timeout': '25s' }).limit, { timeout: 'PT25S' });
    // Below "inputs" only the setting itself is taken, never a parameter next to it.
    const policy = { type: 'fixed', count: 5, interval: 'PT20S' };
    for (const given of [policy, { retryPolicy: policy }, { inputs: { retryPolicy: policy, uri: 'https://other' } }]) {
        const d = http({ 'inputs.retryPolicy': given });
        assert.deepEqual(d.inputs.retryPolicy, policy, JSON.stringify(given));
        assert.equal(d.inputs.uri, "@appsetting('X')");
    }
    const tracked = { orderNumber: "@triggerBody()?['messageId']" };
    const trigger = (settings: Record<string, unknown>) => assemble(plan('trigger.serviceBus.queue.peekLock'), { parameters: { queueName: 'q' }, settings }).definition as any;
    for (const given of [tracked, { trackedProperties: tracked }]) { assert.deepEqual(trigger({ trackedProperties: given }).trackedProperties, tracked); }
    // What belongs to the setting next to its value is kept.
    for (const given of [{ runs: 10, maximumWaitingRuns: 20 }, { concurrency: { runs: 10, maximumWaitingRuns: 20 } }, { runtimeConfiguration: { concurrency: { runs: 10, maximumWaitingRuns: 20 } } }]) {
        assert.deepEqual(trigger({ 'runtimeConfiguration.concurrency.runs': given }).runtimeConfiguration, { concurrency: { runs: 10, maximumWaitingRuns: 20 } }, JSON.stringify(given));
    }
    // The prompt shows the value that goes at the path, not the fragment around it.
    const shown = (id: string, path: string) => (slotEntryForPrompt(lib(), plan(id)) as any).settings.find((x: any) => x.path === path).shapes;
    assert.deepEqual(shown('action.http', 'limit.timeout'), { '25s': 'PT25S' });
    assert.deepEqual(shown('trigger.serviceBus.queue.peekLock', 'runtimeConfiguration.concurrency.runs'), { serial: 1, bounded: 10 });
});

test('assemble: the catalog sample value is flagged when the model repeats it', () => {
    const p = plan('action.response');
    const r = assemble(p, { parameters: { statusCode: 500, body: { error: 'Failed to read approved integration requests.', runId: "@workflow()?['run']?['name']" } } });
    // body equals the sample only partly — no warning; statusCode 500 is a generic value — no warning.
    assert.ok(!r.warnings.some(w => w.includes('statusCode')));
    const http = assemblyPlan(lib(), 'action.http');
    if (typeof http === 'object') {
        const h = assemble(http, { parameters: { method: 'GET', uri: "@variables('nextPageUrl')", retryPolicy: { type: 'none' } } });
        assert.ok(h.warnings.some(w => w.includes('sample')), h.warnings.join(' | '));
    }
});

test('applyInvariants: containers get their children objects; other actions are unchanged', () => {
    assert.deepEqual(applyInvariants({ type: 'If', expression: {} }), { type: 'If', expression: {}, actions: {}, else: { actions: {} } });
    assert.deepEqual(applyInvariants({ type: 'Foreach', foreach: '@x' }), { type: 'Foreach', foreach: '@x', actions: {} });
    assert.deepEqual(applyInvariants({ type: 'Switch', expression: '@x' }), { type: 'Switch', expression: '@x', cases: {}, default: { actions: {} } });
    assert.deepEqual(applyInvariants({ type: 'Compose', inputs: 1 }), { type: 'Compose', inputs: 1 });
});

test('slotEntryForPrompt: parameters and settings without the codeView', () => {
    const e = slotEntryForPrompt(lib(), plan('op.serviceBus.sendMessage'));
    assert.equal(e.answerWith, 'parameters');
    assert.equal((e as any).codeView, undefined);
    assert.ok(JSON.stringify(e).includes('entityName'));
});

test('checkAgainstEntry / entryForNode: identity, allowed values and copied samples', () => {
    const l = lib();
    const def: any = { type: 'ServiceProvider', inputs: { parameters: { entityName: 'x', message: {} }, serviceProviderConfiguration: { connectionName: 'serviceBus', operationId: 'sendMessage', serviceProviderId: '/serviceProviders/serviceBus' } } };
    assert.equal(entryForNode(l, 'action', def), 'op.serviceBus.sendMessage');
    const http: any = { type: 'Http', inputs: { method: 'FETCH', uri: "@variables('nextPageUrl')", retryPolicy: { type: 'none' } } };
    const f = checkAgainstEntry(l, 'action.http', http);
    assert.ok(f.some(x => x.rule === 'CAT-ALLOWED'));
    assert.ok(f.some(x => x.rule === 'CAT-SAMPLE'));
});

test('checkAgainstEntry: a pattern\'s contract values (Common Logger) are not flagged as reference-project samples', () => {
    const l = lib();
    const e = l.getEntry('pattern.logging.commonLogger');
    assert.ok(e, 'pattern.logging.commonLogger is in the catalog');
    const cv = l.codeViewObject(e.id)!.value as Record<string, any>;
    const shape = JSON.parse(JSON.stringify(Object.values(cv)[0]));
    delete shape.runAfter;
    assert.deepEqual(checkAgainstEntry(l, e.id, shape).filter(x => x.rule === 'CAT-SAMPLE'), []);
});

test('missingReferences: unknown actions and variables, placeholders and existing names ignored', () => {
    const def: any = {
        triggers: { manual: { type: 'Request', kind: 'Http' } },
        actions: {
            Init: { type: 'InitializeVariable', inputs: { variables: [{ name: 'OrderId', type: 'string' }] } },
            Compose: { type: 'Compose', inputs: "@{body('Parse_Order')} @{variables('OrderId')} @{variables('Missing_Var')} @{body('Init')}", runAfter: { Init: ['SUCCEEDED'] } },
            Todo: { type: 'Compose', inputs: "@body('<TODO:x>')" },
        },
    };
    const m = missingReferences(def);
    assert.deepEqual(m.map(x => `${x.what}:${x.name}`).sort(), ['action:Parse_Order', 'variable:Missing_Var']);
    const issues = catalogIssues(undefined, { definition: def, kind: 'Stateful' });
    assert.ok(issues.some(i => i.severity === 'error' && i.rule === 'REF-ACTION'));
});

test('outOfOrderReferences: reads of later or parallel actions are reported, upstream and enclosing ones are not', () => {
    const def: any = {
        triggers: { manual: { type: 'Request', kind: 'Http' } },
        actions: {
            Get: { type: 'Http', inputs: { method: 'GET', uri: "@appsetting('U')" } },
            Early: { type: 'Compose', inputs: "@body('Late')", runAfter: { Get: ['SUCCEEDED'] } },
            Side: { type: 'Compose', inputs: "@body('Get')", runAfter: { Get: ['SUCCEEDED'] } },
            Late: { type: 'Compose', inputs: "@{body('Get')} @{triggerBody()}", runAfter: { Early: ['SUCCEEDED'] } },
            Peer: { type: 'Compose', inputs: "@outputs('Side')", runAfter: { Get: ['SUCCEEDED'] } },
            Try: {
                type: 'Scope', runAfter: { Late: ['SUCCEEDED'] },
                actions: {
                    Loop: { type: 'Foreach', foreach: "@body('Get')", actions: { Each: { type: 'Compose', inputs: "@{items('Loop')} @{body('Late')} @{body('Try')}" } } },
                },
            },
            Catch: { type: 'Scope', runAfter: { Try: ['FAILED'] }, actions: { Log: { type: 'Compose', inputs: "@{result('Try')} @{body('Each')}" } } },
            Wait: { type: 'Until', expression: "@equals(body('Poll'), 'done')", limit: { count: 5, timeout: 'PT1H' }, runAfter: { Catch: ['SUCCEEDED'] }, actions: { Poll: { type: 'Compose', inputs: 'x' } } },
        },
    };
    const r = outOfOrderReferences(def).map(x => `${x.from}>${x.name}`).sort();
    // Early reads Late (downstream); Peer reads Side (parallel branch). Each inside Try reads its own Scope: enclosing, fine.
    assert.deepEqual(r, ['Early>Late', 'Peer>Side']);
    const issues = catalogIssues(undefined, { definition: def, kind: 'Stateful' }).filter(i => i.rule === 'REF-ORDER');
    assert.deepEqual(issues.map(i => [i.severity, i.target]).sort(), [['warning', 'Early'], ['warning', 'Peer']]);
});

test('unsupportedLiterals: names and endpoints no source has are reported', () => {
    const def: any = { type: 'ServiceProvider', inputs: { parameters: { queueName: 'orders-in', topicName: 'partner-topic', uri: 'https://api.example.org/v1/orders' } } };
    const corpus = 'the orders are read from queue orders-in and sent on.';
    assert.deepEqual(unsupportedLiterals(def, corpus).sort(), ['https://api.example.org/v1/orders', 'partner-topic']);
    assert.deepEqual(unsupportedLiterals({ type: 'Compose', inputs: { queueName: "@appsetting('Q')" } }, ''), []);
});

test('leafPaths: arrays of objects use []', () => {
    assert.deepEqual(leafPaths({ a: { b: [{ c: 1 }, { d: 2 }] }, e: [1, 2] }).map(l => l.path), ['a.b[].c', 'a.b[].d', 'e']);
});

test('assemblyPlan: derived ServiceProvider shape, defaulted parameter paths and multi-shape scope (A-1)', () => {
    const l = lib();
    // Entries that used to be rejected (no path / unexplained leaves / extra shapes) are now assemblable.
    for (const id of ['op.sql.insertRow', 'op.azureBlob.deleteBlob', 'trigger.sftp.fileAdded', 'trigger.serviceBus.queueSession', 'action.http.childWorkflow', 'op.visualstudioteamservices.getWorkItemDetails', 'action.function', 'action.flatFileDecoding']) { plan(id); }
    // Identity is built from the entry, never from the model.
    const p = plan('op.sql.insertRow');
    const r = assemble(p, { parameters: { tableName: 'dbo.Orders', setColumns: { Id: "@triggerBody()?['id']" } } });
    const d = r.definition as any;
    assert.equal(d.type, 'ServiceProvider');
    assert.equal(d.inputs.serviceProviderConfiguration.operationId, 'insertRow');
    assert.equal(d.inputs.parameters.tableName, 'dbo.Orders');
    // Entries with no recorded parameters stay free-form (nothing is invented).
    assert.equal(typeof assemblyPlan(l, 'op.sql.getRows'), 'string');
});

test('slotsFromDefinition: extracts slot parameters and settings from free-form definition', () => {
    const p = plan('op.serviceBus.sendMessage');
    const freeformDef = {
        type: 'ServiceProvider',
        inputs: {
            parameters: {
                entityName: "@appsetting('Orders_In')",
                message: { contentData: "@body('Transform')", contentType: 'application/json' },
            },
            serviceProviderConfiguration: {
                connectionName: 'serviceBus',
                operationId: 'sendMessage',
                serviceProviderId: '/serviceProviders/serviceBus',
            },
        },
    };
    const extracted = slotsFromDefinition(p, freeformDef);
    assert.ok(extracted);
    assert.equal(extracted?.parameters?.entityName, "@appsetting('Orders_In')");
    assert.deepEqual(extracted?.parameters?.message, { contentData: "@body('Transform')", contentType: 'application/json' });
    const rebuilt = assemble(p, extracted!);
    assert.equal((rebuilt.definition as any).inputs.parameters.entityName, "@appsetting('Orders_In')");
    assert.equal((rebuilt.definition as any).inputs.serviceProviderConfiguration.operationId, 'sendMessage');
});
