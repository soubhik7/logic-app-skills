/** How the designer arranges the activities of one container (webview-ui-src/src/canvasLayout.ts). */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { layout, openEnds, type Block } from '../webview-ui-src/src/canvasLayout';

type Deps = Record<string, Record<string, string[]>>;
const OK = ['SUCCEEDED'], BAD = ['FAILED'];
const run = (deps: Deps) => layout(Object.keys(deps), n => deps[n]);
/** "a [b | c!] d": lanes in brackets, "!" for a lane that does not run on, "*" for the one that ends in the "+". */
const draw = (blocks: Block[]): string => blocks.map(b => b.kind === 'node' ? b.name
    : `[${b.lanes.map((l, i) => `${draw(l.blocks)}${l.out ? '' : '!'}${b.main === i ? '*' : ''}`).join(' | ')}]`).join(' ');
const drawn = (deps: Deps) => { const l = run(deps); return l && { flow: draw(l.blocks), handlers: l.handlers.map(draw) }; };

test('an empty container and a plain chain', () => {
    assert.deepEqual(run({}), { blocks: [], handlers: [] });
    assert.deepEqual(drawn({ a: {}, b: { a: OK }, c: { b: ['COMPLETED'] } }), { flow: 'a b c', handlers: [] });
});

test('the order of the activities in the JSON does not matter', () => {
    assert.deepEqual(drawn({ c: { b: OK }, a: {}, b: { a: OK } }), { flow: 'a b c', handlers: [] });
});

test('parallel lanes close where they join', () => {
    assert.deepEqual(drawn({ a: {}, b: { a: OK }, c: { a: OK }, d: { b: OK, c: OK }, e: { d: OK } }), { flow: 'a [b | c] d e', handlers: [] });
    assert.deepEqual(drawn({ a: {}, b: {}, c: { a: OK, b: OK } }), { flow: '[a | b] c', handlers: [] }, 'also when the container starts with them');
    const open = run({ a: {}, b: { a: OK }, c: { a: OK } })!;
    assert.deepEqual(openEnds(open.blocks), ['b', 'c'], 'without a join both lanes are open: the next activity can join them');
});

test('a failure path is a lane beside the activity it watches; the "+" stays on the way after success', () => {
    assert.deepEqual(drawn({ a: {}, b: { a: OK }, log: { a: BAD }, fail: { log: ['COMPLETED'] } }), { flow: 'a [b!* | log fail!]', handlers: [] });
    const l = run({ a: {}, log: { a: ['FAILED', 'SKIPPED'] } })!;
    assert.equal(draw(l.blocks), 'a [!* | log!]', 'nothing after success yet: an empty lane keeps its place');
});

test('a failure path that comes back to the main line is joined like any lane', () => {
    assert.deepEqual(drawn({ a: {}, b: { a: OK }, log: { a: BAD }, end: { b: ['COMPLETED'], log: ['COMPLETED'] } }), { flow: 'a [b | log] end', handlers: [] });
});

test('a path that watches several activities is drawn at the end, on its own', () => {
    assert.deepEqual(drawn({ a: {}, b: { a: OK }, c: { b: OK }, log: { a: BAD, b: BAD, c: BAD }, fail: { log: OK } }), { flow: 'a b c', handlers: ['log fail'] });
});

test('every activity is drawn exactly once, or the caller is told to list them', () => {
    const count = (blocks: Block[]): string[] => blocks.flatMap(b => b.kind === 'node' ? [b.name] : b.lanes.flatMap(l => count(l.blocks)));
    let laidOut = 0;
    // Every graph of four activities whose edges go forward, each edge on success or on failure.
    const pairs: Array<[number, number]> = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
    for (let code = 0; code < 3 ** pairs.length; code++) {
        const deps: Deps = { n0: {}, n1: {}, n2: {}, n3: {} };
        pairs.forEach(([from, to], i) => { const v = Math.floor(code / 3 ** i) % 3; if (v) { deps[`n${to}`][`n${from}`] = v === 1 ? OK : BAD; } });
        const l = run(deps);
        if (!l) { continue; }
        laidOut++;
        assert.deepEqual([...count(l.blocks), ...l.handlers.flatMap(count)].sort(), ['n0', 'n1', 'n2', 'n3'], JSON.stringify(deps));
    }
    assert.ok(laidOut > 500, `${laidOut} of 729 graphs have an arrangement`);
    // A graph that is no fork and join: b waits for x alone, c for x and y.
    assert.equal(run({ x: {}, y: {}, b: { x: OK }, c: { x: OK, y: OK } }), undefined);
});

test('a cycle or a dependency on an unknown activity does not hang', () => {
    assert.deepEqual(drawn({ a: { b: OK }, b: { a: OK } }), { flow: '', handlers: ['a b'] }, 'still shown, so that it can be mended');
    assert.deepEqual(drawn({ a: { gone: OK }, b: { a: OK } }), { flow: 'a b', handlers: [] });
});
