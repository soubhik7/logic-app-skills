/** The ADF Studio canvas: card sizes, left-to-right placement, handles, links and the circle check. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_H, CARD_W, CONT_W, PANEL_H, ROW_H, collectActions, conditionsOf, entryY, layout, linkPath, linksOf, panelsOf, sizeOf, slotY, withGhost, wouldCycle, type Obj } from '../webview-ui-src/src/studioLayout';

const acts: Record<string, Obj> = {
    A: { type: 'Lookup', runAfter: {} },
    B: { type: 'Copy', runAfter: { A: ['SUCCEEDED'] } },
    C: { type: 'ForEach', runAfter: { A: ['SUCCEEDED'] } },
    D: { type: 'Fail', runAfter: { B: ['FAILED', 'SKIPPED'], C: ['Completed'] } },
};
const get = (n: string) => acts[n];
const order = Object.keys(acts);
const lay = () => layout(order, get, n => sizeOf(n, get(n)));

test('activities run from left to right and never overlap', () => {
    const { placed, w, h } = lay();
    const [a, b, c, d] = order.map(n => placed.get(n)!);
    assert.ok(a.x < b.x && b.x === c.x && c.x < d.x);
    assert.ok(b.y + b.h < c.y || c.y + c.h < b.y, 'the two parallel cards are apart');
    assert.ok([...placed.values()].every(p => p.x >= 0 && p.y >= 0 && p.x + p.w <= w && p.y + p.h <= h));
    assert.ok(d.x >= c.x + c.w, 'the column after a wide container starts behind it');
});

test('a plain sequence is one straight line, whatever the height of its cards', () => {
    const seq: Record<string, Obj> = { A: { type: 'Wait' }, L: { type: 'ForEach', runAfter: { A: ['SUCCEEDED'] } }, Z: { type: 'Wait', runAfter: { L: ['SUCCEEDED'] } } };
    const { placed } = layout(Object.keys(seq), n => seq[n], n => sizeOf(n, seq[n]));
    const ys = [...placed.values()].map(p => p.y + entryY(p.h));
    assert.ok(ys.every(y => Math.abs(y - ys[0]) < 0.01), String(ys));
    assert.ok(!linkPath({ x: 0, y: 10 }, { x: 80, y: 10 }).d.includes('Q'));
});

test('a dragged card stays where it was put, and the others keep their place', () => {
    const { placed } = layout(order, get, n => sizeOf(n, get(n)), new Map([['B', { x: 700, y: -20 }]]));
    assert.deepEqual([placed.get('B')!.x, placed.get('B')!.y], [700, 0]);
    assert.equal(placed.get('A')!.x, lay().placed.get('A')!.x);
});

test('handles run Skipped, Success, Failure, Completion from top to bottom', () => {
    const y = (['SKIPPED', 'SUCCEEDED', 'FAILED', 'COMPLETED'] as const).map(c => slotY(CARD_H, c));
    assert.deepEqual(y, [...y].sort((a, b) => a - b));
    assert.deepEqual(conditionsOf(['Failed', 'Skipped']), ['SKIPPED', 'FAILED']);
    assert.deepEqual(conditionsOf(undefined), ['SUCCEEDED']);
    assert.equal(linksOf(order, get).filter(l => l.to === 'D').length, 3);
});

test('a container card has one panel per place for activities', () => {
    const sw = { type: 'Switch', cases: { North: {}, South: {} } };
    assert.deepEqual(panelsOf('S', sw).map(p => p.cid), ['S#default', 'S#case:North', 'S#case:South']);
    assert.deepEqual(panelsOf('I', { type: 'IfCondition' }).map(p => p.cid), ['I', 'I#else']);
    assert.deepEqual(panelsOf('W', { type: 'Wait' }), []);
    assert.deepEqual(sizeOf('W', { type: 'Wait' }), { w: CARD_W, h: CARD_H });
    assert.equal(sizeOf('I', { type: 'IfCondition' }).h - sizeOf('L', { type: 'ForEach' }).h, PANEL_H);
    assert.equal(sizeOf('S', sw).h - sizeOf('S', { type: 'Switch', cases: { North: {} } }).h, ROW_H);
    assert.deepEqual(sizeOf('S', sw, true), { w: CONT_W, h: CARD_H });
});

test('a link that would close a circle is found', () => {
    assert.equal(wouldCycle('D', 'A', get), true);
    assert.equal(wouldCycle('A', 'A', get), true);
    assert.equal(wouldCycle('B', 'C', get), false);
});

test('activities inside containers are found with the container that holds them', () => {
    const { actions, parent } = collectActions({ actions: { S: { type: 'Switch', cases: { N: { actions: { X: { type: 'Wait' } } } }, default: { actions: { Y: { type: 'Wait' } } } } } });
    assert.deepEqual([...actions.keys()], ['S', 'X', 'Y']);
    assert.equal(parent.get('X'), 'S');
});

test('the recommended activity takes its place in the order; a circle keeps the given order', () => {
    const wired: Record<string, Obj> = { ...acts, G: { type: 'Wait', runAfter: { A: ['SUCCEEDED'] } }, B: { type: 'Copy', runAfter: { G: ['SUCCEEDED'] } } };
    const o = withGhost(order, 'G', n => wired[n]);
    assert.ok(o.indexOf('A') < o.indexOf('G') && o.indexOf('G') < o.indexOf('B'));
    const loop: Record<string, Obj> = { P: { runAfter: { Q: [] } }, Q: { runAfter: { P: [] } } };
    assert.deepEqual(withGhost(['P'], 'Q', n => loop[n]), ['P', 'Q']);
});

test('a link to a card dragged to the left goes around', () => {
    const { d } = linkPath({ x: 400, y: 100 }, { x: 100, y: 110 });
    assert.ok(d.startsWith('M400 100') && d.endsWith('L100 110'));
    assert.ok((d.match(/Q/g) ?? []).length === 4, d);
});
