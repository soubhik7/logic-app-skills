/** The panes of the ADF Studio page: tabs per activity, required fields, resources, expressions, defaults. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultOf, isMissing, settingSupport, specsFor, tabsOf } from '../webview-ui-src/src/components/panel/model';
import { exprItems, exprTabs, insertExpr, type ExprScope } from '../webview-ui-src/src/components/panel/expressions';
import { activitiesBefore, insideLoop, resourcesOf } from '../webview-ui-src/src/resources';

const ref = (type: string, referenceName: string) => ({ type, referenceName });
const def = {
    triggers: { TR: { type: 'ScheduleTrigger' } },
    actions: {
        Read: { type: 'Lookup', typeProperties: { dataset: ref('DatasetReference', 'DS_Sql') } },
        Loop: {
            type: 'ForEach', runAfter: { Read: ['SUCCEEDED'] }, actions: {
                Copy: { type: 'Copy', inputs: [ref('DatasetReference', 'DS_Sql')], outputs: [ref('DatasetReference', 'DS_Lake')] },
                Call: { type: 'WebActivity', runAfter: { Copy: ['SUCCEEDED'] }, typeProperties: { url: '@{pipeline().globalParameters.ApiUrl}/orders' } },
            },
        },
        Other: { type: 'SqlServerStoredProcedure', linkedServiceName: ref('LinkedServiceReference', 'LS_Sql') },
    },
};

test('every activity has the tabs ADF Studio gives it', () => {
    assert.deepEqual(tabsOf('Copy'), ['general', 'source', 'sink', 'mapping', 'settings', 'user']);
    assert.deepEqual(tabsOf('WebActivity'), ['general', 'settings', 'user']);
    assert.deepEqual(tabsOf('IfCondition'), ['general', 'activities', 'user']);
    assert.deepEqual(tabsOf('ForEach'), ['general', 'settings', 'activities', 'user']);
    assert.deepEqual(tabsOf('SomethingNew'), ['general', 'settings', 'user'], 'a type it does not know still opens');
});

test('control activities have no policy; variable activities only the secure flags', () => {
    assert.deepEqual(settingSupport('Copy'), { timeout: true, retry: true, secure: true });
    assert.deepEqual(settingSupport('ForEach'), { timeout: false, retry: false, secure: false });
    assert.deepEqual(settingSupport('SetVariable'), { timeout: false, retry: false, secure: true });
});

test('a required field counts as missing only while it has no value', () => {
    const missing = (a: Record<string, unknown>) => specsFor('WebActivity', a).filter(s => isMissing(s, a)).map(s => s.id);
    assert.equal(missing({ type: 'WebActivity' }).length, 2, 'the URL and the method');
    assert.deepEqual(missing({ type: 'WebActivity', typeProperties: { url: 'https://example.org', method: 'GET' } }), []);
});

test('resources: what the activities name, at every level, with the activities that use it', () => {
    const r = resourcesOf(def);
    assert.deepEqual(r.datasets, [{ name: 'DS_Lake', steps: ['Copy'] }, { name: 'DS_Sql', steps: ['Read', 'Copy'] }]);
    assert.deepEqual(r.linkedServices, [{ name: 'LS_Sql', steps: ['Other'] }]);
    assert.deepEqual(r.globals, [{ name: 'ApiUrl', steps: ['Call'] }]);
    assert.deepEqual([r.dataflows, r.pipelines], [[], []]);
});

test('an expression can read what ran before it, also before the container it is in', () => {
    assert.deepEqual(activitiesBefore(def, 'Call').sort(), ['Copy', 'Read']);
    assert.deepEqual(activitiesBefore(def, 'Read'), []);
    assert.equal(insideLoop(def, 'Call'), true);
    assert.equal(insideLoop(def, 'Other'), false);
});

const scope: ExprScope = { parameters: ['Day'], globals: ['ApiUrl'], variables: ['It\'s'], activities: [{ name: 'Read', type: 'Lookup', firstRowOnly: true }], loop: false };

test('the expression builder offers what exists here', () => {
    assert.deepEqual(exprTabs(scope), ['activities', 'parameters', 'system', 'functions', 'variables']);
    assert.deepEqual(exprTabs({ ...scope, loop: true }).at(-1), 'loop');
    assert.deepEqual(exprTabs({ ...scope, triggerType: 'ScheduleTrigger' }), ['system', 'functions'], 'a trigger knows no activities');
    assert.deepEqual(exprItems('activities', scope).map(x => x.expr), ["activity('Read').output", "activity('Read').output.firstRow"]);
    assert.deepEqual(exprItems('variables', scope).map(x => x.expr), ["variables('It''s')"], 'a quote in a name is doubled');
});

test('a chosen expression goes in as the place needs it', () => {
    const run = { label: 'RunId', expr: 'pipeline().RunId' }, concat = { label: 'concat', expr: 'concat()', call: true };
    assert.deepEqual(insertExpr('', 0, 0, run), { text: '@pipeline().RunId', at: 17 });
    assert.equal(insertExpr('run-', 4, 4, run).text, 'run-@{pipeline().RunId}', 'in ordinary text');
    assert.equal(insertExpr('@concat()', 8, 8, run).text, '@concat(pipeline().RunId)', 'inside an expression');
    assert.equal(insertExpr('a@{}b', 3, 3, run).text, 'a@{pipeline().RunId}b', 'inside @{…}');
    const c = insertExpr('', 0, 0, concat);
    assert.equal(c.text.slice(0, c.at), '@concat(', 'the cursor waits between the brackets');
});

test('a default value has the type of its parameter', () => {
    assert.equal(defaultOf('int', '12'), 12);
    assert.ok(defaultOf('int', '1.5') instanceof Error);
    assert.equal(defaultOf('Bool', 'TRUE'), true);
    assert.deepEqual(defaultOf('array', '[1]'), [1]);
    assert.ok(defaultOf('object', '[1]') instanceof Error);
    assert.equal(defaultOf('string', '12'), '12');
    assert.equal(defaultOf('int', ' '), undefined, 'empty: no default');
});
