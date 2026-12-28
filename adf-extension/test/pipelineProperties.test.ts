/** The pipeline's own properties, edited in the Parameters / Variables / Settings tabs and the Properties pane. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { fromAdfPipeline, toAdfPipeline } from '../src/builder/adfPipeline';
import type { JsonObject } from '../src/builder/workflowModel';

function session(): BuilderSession {
    const s = new BuilderSession(newSessionData('DataFactory'));
    s.data.workflow = { kind: 'Pipeline', definition: { parameters: { region: { type: 'String', defaultValue: 'EU', metadata: { owner: 'x' } } }, variables: {}, triggers: {}, actions: { Wait1: { type: 'Wait', typeProperties: { waitTimeInSeconds: 1 }, runAfter: {} } } } as JsonObject };
    return s;
}

test('a parameter or variable is declared the way Data Factory writes it, as one undoable edit', () => {
    const s = session();
    s.editPipeline({ variables: [{ name: 'Animals', type: 'array', defaultValue: ['Dog', 'Cat'] }, { name: 'Status', type: 'String' }] });
    assert.deepEqual(s.data.workflow.definition.variables, { Animals: { type: 'Array', defaultValue: ['Dog', 'Cat'] }, Status: { type: 'String' } });
    s.editPipeline({ parameters: [{ name: 'region', type: 'string', defaultValue: 'US' }, { name: 'day', type: 'Int', defaultValue: 0 }] });
    assert.deepEqual(s.data.workflow.definition.parameters, { region: { type: 'String', defaultValue: 'US', metadata: { owner: 'x' } }, day: { type: 'int', defaultValue: 0 } });
    s.undo();
    assert.deepEqual(Object.keys(s.data.workflow.definition.parameters as JsonObject), ['region']);
    assert.ok((s.data.workflow.definition.variables as JsonObject).Animals, 'the edit before it stays');
});

test('a pending recommendation and the activities survive an edit of the pipeline', () => {
    const s = session();
    s.setPending({ requestId: 'r1', recommendations: [], done: false, source: 'builder', at: 0 });
    s.editPipeline({ concurrency: 4, annotations: ['finance', ' finance ', ''], description: ' Loads orders ' });
    assert.equal(s.data.pending?.requestId, 'r1');
    assert.deepEqual(Object.keys(s.data.workflow.definition.actions as JsonObject), ['Wait1']);
    const file = toAdfPipeline('PL_X', s.data.workflow.definition);
    assert.deepEqual([(file.properties as JsonObject).concurrency, (file.properties as JsonObject).annotations, (file.properties as JsonObject).description], [4, ['finance'], 'Loads orders']);
    assert.equal(fromAdfPipeline(file).definition.description, 'Loads orders', 'the description is read back');
    s.editPipeline({ concurrency: null, description: '' });
    assert.ok(!('concurrency' in s.data.workflow.definition) && !('description' in s.data.workflow.definition));
});

test('bad names, types and numbers are refused and change nothing', () => {
    const s = session();
    const before = JSON.stringify(s.data.workflow);
    assert.throws(() => s.editPipeline({ variables: [{ name: '1x', type: 'String' }] }), /not a valid variable name/);
    assert.throws(() => s.editPipeline({ variables: [{ name: 'a', type: 'String' }, { name: 'A', type: 'String' }] }), /two variables/);
    assert.throws(() => s.editPipeline({ parameters: [{ name: 'a', type: 'date' }] }), /needs one of the types/);
    assert.throws(() => s.editPipeline({ concurrency: 0 }), /whole number/);
    assert.equal(JSON.stringify(s.data.workflow), before);
    assert.equal(s.data.history.length, 0, 'nothing to undo');
});
