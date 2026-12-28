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

const POLICY = { timeout: '0.00:05:00', retry: 2, retryIntervalInSeconds: 30, secureOutput: false, secureInput: false };

test('assemblyPlan: triggers and activities are assemblable, the rest say why', () => {
    const l = lib();
    const buildable = l.entriesOfKind('trigger', 'action');
    const ok = buildable.filter(e => typeof assemblyPlan(l, e.id) === 'object');
    // The share depends on the catalog version; the entries below are the ones builds use most.
    assert.ok(ok.length >= 25, `only ${ok.length} of ${buildable.length} assemblable`);
    for (const id of ['trigger.schedule', 'trigger.tumblingWindow', 'action.copy', 'action.setVariable', 'action.webActivity', 'action.storedProcedure', 'action.forEach']) { plan(id); }
    const why = assemblyPlan(l, 'connection.azureBlobStorage');
    assert.equal(typeof why, 'string');
    assert.equal(typeof assemblyPlan(l, 'no.such.entry'), 'string');
});

test('assemble: Web activity — identity from the catalog, values from the answer, no sample values', () => {
    const p = plan('action.webActivity');
    const r = assemble(p, { parameters: { url: "@concat(pipeline().globalParameters.apiBaseUrl, '/v1/invoices')", method: 'post', policy: POLICY } });
    const d = r.definition as any;
    assert.equal(d.type, 'WebActivity');
    assert.equal(d.typeProperties.method, 'POST');
    assert.equal(d.typeProperties.url, "@concat(pipeline().globalParameters.apiBaseUrl, '/v1/invoices')");
    assert.deepEqual(d.policy, POLICY);
    // The sample's authentication resource and headers were not copied.
    assert.ok(!JSON.stringify(d).includes('management.azure.com'));
    assert.ok(!JSON.stringify(d).includes('Content-Type'));
    assert.deepEqual(r.missing, []);
    assert.equal(d.runAfter, undefined);
});

test('assemble: a missing required parameter becomes <TODO:name>, never the sample', () => {
    const p = plan('action.storedProcedure');
    const r = assemble(p, { parameters: { storedProcedureName: 'audit.LogRun' } });
    const d = r.definition as any;
    assert.equal(d.type, 'SqlServerStoredProcedure');
    assert.equal(d.typeProperties.storedProcedureName, 'audit.LogRun');
    assert.equal(d.linkedServiceName, '<TODO:linkedServiceName>');
    assert.ok(r.missing.includes('linkedServiceName'), r.missing.join());
});

test('assemble: allowed values are normalised, numbers coerced, wrong values reported', () => {
    const p = plan('trigger.schedule');
    const r = assemble(p, { parameters: { frequency: 'hour', interval: '2', timeZone: 'UTC', startTime: '2025-01-01T00:00:00Z' } });
    const d = r.definition as any;
    assert.equal(d.type, 'ScheduleTrigger');
    assert.equal(d.typeProperties.recurrence.frequency, 'Hour');
    assert.equal(d.typeProperties.recurrence.interval, 2);
    const bad = assemble(p, { parameters: { frequency: 'Fortnight', interval: 1 } });
    assert.ok(bad.warnings.some(w => w.includes('Fortnight')));
});

test('assemble: unknown parameters are reported, not invented', () => {
    const p = plan('trigger.schedule');
    const r = assemble(p, { parameters: { frequency: 'Day', interval: 1, bogus: 1 } });
    assert.ok(r.warnings.some(w => w.includes('bogus')));
    assert.ok(!JSON.stringify(r.definition).includes('bogus'));
});

test('assemble: a Set variable keeps the name given and marks the missing value', () => {
    const v = plan('action.setVariable');
    const r = assemble(v, { parameters: { variableName: 'ErrorMessage' } });
    const d = r.definition as any;
    assert.equal(d.type, 'SetVariable');
    assert.equal(d.typeProperties.variableName, 'ErrorMessage');
    assert.equal(d.typeProperties.value, '<TODO:value>');
    assert.ok(r.missing.includes('value'));
});

test('assemble: a policy or user property given in another place or form still gets where it belongs', () => {
    const p = plan('action.webActivity');
    const base = { url: "@concat(pipeline().globalParameters.X, '/a')", method: 'GET' };
    const web = (parameters: Record<string, unknown>, settings: Record<string, unknown> = {}) => assemble(p, { parameters: { ...base, ...parameters }, settings });
    const policy = { timeout: '0.00:10:00', retry: 2, retryIntervalInSeconds: 30 };
    // The value itself, the object with its own name around it, as a setting, and in parts.
    for (const [how, r] of Object.entries({
        parameter: web({ policy }), nested: web({ policy: { policy } }), setting: web({}, { policy }), nestedSetting: web({}, { policy: { policy } }),
        parts: web({ 'policy.retry': 2, 'policy.timeout': '0.00:10:00' }, { retryIntervalInSeconds: 30 }), partObject: web({ policy: { timeout: '0.00:10:00', retry: 2 } }, { 'policy.retryIntervalInSeconds': { retryIntervalInSeconds: 30 } }),
    })) {
        assert.deepEqual((r.definition as any).policy, policy, how);
        assert.deepEqual([r.warnings, r.missing], [[], []], how);
    }
    assert.deepEqual((web({ policy }, { 'policy.retry': 5 }).definition as any).policy.retry, 2, 'the whole object wins over a part');
    // "timeout" of an activity that has a parameter of that name is that parameter.
    const validation = assemblyPlan(lib(), 'action.validation');
    if (typeof validation === 'object' && validation.slots.some(s => s.name === 'timeout')) {
        assert.equal((assemble(validation, { parameters: { timeout: '0.00:05:00' } }).definition as any).typeProperties.timeout, '0.00:05:00');
    }
    const wanted = [{ name: 'SourceTable', value: '@item().TableName' }];
    const pairs = { SourceTable: '@item().TableName' };
    for (const given of [pairs, wanted, { userProperties: pairs }, { userProperties: wanted }]) {
        assert.deepEqual((web({ policy }, { userProperties: given }).definition as any).userProperties, wanted, JSON.stringify(given));
    }
    assert.deepEqual((web({ policy, userProperties: pairs }).definition as any).userProperties, wanted, 'given as a parameter');
});

test('assemble: a required value the answer leaves out gets the catalog default, and that is said', () => {
    const p = plan('trigger.schedule');
    const start = { frequency: 'Day', interval: 1, startTime: '2026-01-01T02:00:00Z' };
    const r = assemble(p, { parameters: start });
    assert.equal((r.definition as any).typeProperties.recurrence.timeZone, 'UTC');
    assert.deepEqual(r.defaults, ['timeZone = "UTC" (catalog default)']);
    assert.deepEqual(assemble(p, { parameters: { ...start, timeZone: 'UTC' } }).defaults, [], 'not for a value the answer gives');
});

test('assemble: the catalog sample value is flagged when the model repeats it', () => {
    const p = plan('action.copy');
    const sample = (lib().codeViewObject('action.copy')!.value as any).typeProperties.source;
    const r = assemble(p, { parameters: { source: sample, sink: { type: 'ParquetSink' }, policy: POLICY } });
    assert.ok(r.warnings.some(w => w.includes('sample')), r.warnings.join(' | '));
    const own = assemble(p, { parameters: { source: { type: 'AzureSqlSource', sqlReaderQuery: 'SELECT 1' }, sink: { type: 'ParquetSink' }, policy: POLICY } });
    assert.ok(!own.warnings.some(w => w.includes('sample')), own.warnings.join(' | '));
});

test('applyInvariants: containers get their children objects; other activities are unchanged', () => {
    assert.deepEqual(applyInvariants({ type: 'IfCondition', typeProperties: {} }), { type: 'IfCondition', typeProperties: {}, actions: {}, else: { actions: {} } });
    assert.deepEqual(applyInvariants({ type: 'ForEach', typeProperties: {} }), { type: 'ForEach', typeProperties: {}, actions: {} });
    assert.deepEqual(applyInvariants({ type: 'Until', typeProperties: {} }), { type: 'Until', typeProperties: {}, actions: {} });
    assert.deepEqual(applyInvariants({ type: 'Switch', typeProperties: {} }), { type: 'Switch', typeProperties: {}, cases: {}, default: { actions: {} } });
    assert.deepEqual(applyInvariants({ type: 'Wait', typeProperties: {} }), { type: 'Wait', typeProperties: {} });
});

test('slotEntryForPrompt: parameters and settings without the codeView', () => {
    const e = slotEntryForPrompt(lib(), plan('action.webActivity'));
    assert.equal(e.answerWith, 'parameters');
    assert.equal((e as any).codeView, undefined);
    assert.ok(JSON.stringify(e).includes('method'));
});

test('checkAgainstEntry / entryForNode: identity, allowed values and copied samples', () => {
    const l = lib();
    const web: any = { type: 'WebActivity', typeProperties: { method: 'FETCH', url: '@pipeline().parameters.Url' } };
    assert.equal(entryForNode(l, 'action', web), 'action.webActivity');
    assert.ok(checkAgainstEntry(l, 'action.webActivity', web).some(x => x.rule === 'CAT-ALLOWED'));
    const copy: any = { type: 'Copy', typeProperties: { source: (l.codeViewObject('action.copy')!.value as any).typeProperties.source, sink: { type: 'ParquetSink' } } };
    assert.ok(checkAgainstEntry(l, 'action.copy', copy).some(x => x.rule === 'CAT-SAMPLE'));
});

test('checkAgainstEntry: a pattern\'s contract values (audit logging) are not flagged as reference-project samples', () => {
    const l = lib();
    const e = l.getEntry('pattern.logging.audit');
    assert.ok(e, 'pattern.logging.audit is in the catalog');
    const cv = l.codeViewObject(e.id)!.value as Record<string, any>;
    const shape = JSON.parse(JSON.stringify(Object.values(cv)[0]));
    delete shape.runAfter;
    assert.deepEqual(checkAgainstEntry(l, e.id, shape).filter(x => x.rule === 'CAT-SAMPLE'), []);
});

test('missingReferences: unknown activities and variables, placeholders and existing names ignored', () => {
    const def: any = {
        parameters: {}, variables: { OrderId: { type: 'String' } }, triggers: {},
        actions: {
            Init: { type: 'Lookup', typeProperties: {}, runAfter: {} },
            Use: { type: 'SetVariable', typeProperties: { variableName: 'OrderId', value: "@{activity('Parse_Order').output} @{variables('OrderId')} @{variables('Missing_Var')} @{activity('Init').output}" }, runAfter: { Init: ['SUCCEEDED'] } },
            Todo: { type: 'SetVariable', typeProperties: { variableName: 'OrderId', value: "@activity('<TODO:x>').output" }, runAfter: {} },
        },
    };
    const m = missingReferences(def);
    assert.deepEqual(m.map(x => `${x.what}:${x.name}`).sort(), ['action:Parse_Order', 'variable:Missing_Var']);
    const issues = catalogIssues(undefined, { definition: def, kind: 'Pipeline' });
    assert.ok(issues.some(i => i.severity === 'error' && i.rule === 'REF-ACTION'));
});

test('outOfOrderReferences: reads of later or parallel activities are reported, upstream and enclosing ones are not', () => {
    const set = (value: string, after: Record<string, string[]> = {}) => ({ type: 'SetVariable', typeProperties: { variableName: 'V', value }, runAfter: after });
    const def: any = {
        parameters: {}, variables: { V: { type: 'String' } }, triggers: {},
        actions: {
            Get: { type: 'WebActivity', typeProperties: { method: 'GET', url: "@pipeline().parameters.U" }, runAfter: {} },
            Early: set("@activity('Late').output", { Get: ['SUCCEEDED'] }),
            Side: set("@activity('Get').output", { Get: ['SUCCEEDED'] }),
            Late: set("@{activity('Get').output} @{pipeline().RunId}", { Early: ['SUCCEEDED'] }),
            Peer: set("@activity('Side').output", { Get: ['SUCCEEDED'] }),
            Loop: {
                type: 'ForEach', runAfter: { Late: ['SUCCEEDED'] }, typeProperties: { items: "@activity('Get').output.value", isSequential: true },
                actions: { Each: set("@{item()} @{activity('Late').output} @{activity('Loop').output}") },
            },
            Handler: { type: 'SetVariable', runAfter: { Loop: ['FAILED'] }, typeProperties: { variableName: 'V', value: "@{activity('Loop').error.message} @{activity('Each').output}" } },
            Poll: { type: 'Until', runAfter: { Handler: ['COMPLETED'] }, typeProperties: { expression: "@equals(activity('Check').output, 'done')", timeout: '0.01:00:00' }, actions: { Check: set('x') } },
        },
    };
    const r = outOfOrderReferences(def).map(x => `${x.from}>${x.name}`).sort();
    // Early reads Late (downstream); Peer reads Side (parallel branch). Each inside Loop reads its own ForEach: enclosing, fine.
    assert.deepEqual(r, ['Early>Late', 'Peer>Side']);
    const issues = catalogIssues(undefined, { definition: def, kind: 'Pipeline' }).filter(i => i.rule === 'REF-ORDER');
    assert.deepEqual(issues.map(i => [i.severity, i.target]).sort(), [['warning', 'Early'], ['warning', 'Peer']]);
});

test('unsupportedLiterals: names and endpoints no source has are reported', () => {
    const def: any = { type: 'Copy', typeProperties: { source: { tableName: 'dbo.Orders' }, sink: { folderPath: 'lake/orders' }, url: 'https://api.example.org/v1/orders' } };
    const corpus = 'the orders are read from table dbo.orders and sent on.';
    assert.deepEqual(unsupportedLiterals(def, corpus).sort(), ['https://api.example.org/v1/orders', 'lake/orders']);
    assert.deepEqual(unsupportedLiterals({ type: 'Copy', typeProperties: { tableName: '@pipeline().parameters.Table' } }, ''), []);
});

test('leafPaths: arrays of objects use []', () => {
    assert.deepEqual(leafPaths({ a: { b: [{ c: 1 }, { d: 2 }] }, e: [1, 2] }).map(l => l.path), ['a.b[].c', 'a.b[].d', 'e']);
});

test('assemblyPlan: every activity and trigger of the catalog builds its own type from the entry', () => {
    const l = lib();
    for (const e of l.entriesOfKind('trigger', 'action')) {
        const p = assemblyPlan(l, e.id);
        if (typeof p !== 'object') { continue; }
        const cvType = String((l.codeViewObject(e.id)!.value as any).type);
        assert.equal((assemble(p, { parameters: {} }).definition as any).type, cvType, e.id);
    }
});

test('slotsFromDefinition: extracts slot parameters and settings from free-form definition', () => {
    const p = plan('action.webActivity');
    const extracted = slotsFromDefinition(p, {
        type: 'WebActivity', typeProperties: { url: '@pipeline().globalParameters.Orders_Url', method: 'POST', body: { id: "@activity('Get_Order').output.id" } },
        policy: { timeout: '0.00:10:00', retry: 2 }, userProperties: [{ name: 'Order', value: '@pipeline().parameters.OrderId' }],
    });
    assert.ok(extracted);
    assert.equal(extracted.parameters?.url, '@pipeline().globalParameters.Orders_Url');
    assert.deepEqual(extracted.parameters?.body, { id: "@activity('Get_Order').output.id" });
    const rebuilt = assemble(p, extracted).definition as any;
    assert.deepEqual([rebuilt.typeProperties.method, rebuilt.policy.retry, rebuilt.userProperties], ['POST', 2, [{ name: 'Order', value: '@pipeline().parameters.OrderId' }]]);
});
