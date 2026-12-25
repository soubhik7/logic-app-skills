/**
 * Hybrid lexical retrieval (shared/retrieval): stemming, identifier parts, joined words, synonyms
 * and close spelling as a soft layer over the exact scorers (LLD sections, catalog search).
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { lib } from './helpers';
import { Vocabulary, identifierParts, porterStem, queryExtras, stem, tokenize, trigramSimilarity } from '../src/shared/retrieval';
import { renderSections, selectSections, splitSections, type DocSection } from '../src/ai/lldContext';
import { tokenize as libraryTokenize } from '../src/skills/skillsLibrary';

test('Porter stemmer: reference cases from the algorithm', () => {
    const cases: Record<string, string> = {
        caresses: 'caress', ponies: 'poni', cats: 'cat', agreed: 'agre', motoring: 'motor', hopping: 'hop', falling: 'fall',
        filing: 'file', happy: 'happi', relational: 'relat', conditional: 'condit', generalization: 'gener', oscillators: 'oscil',
    };
    for (const [w, s] of Object.entries(cases)) { assert.equal(porterStem(w), s, w); }
});

test('stems join the forms an LLD and the catalog use; words with digits stay as written', () => {
    assert.equal(stem('validation'), stem('validate'));
    assert.equal(stem('validated'), stem('validator'));
    assert.equal(stem('orders'), stem('ordering'));
    assert.equal(stem('retries'), stem('retrying'));
    assert.equal(stem('messages'), stem('message'));
    assert.equal(stem('office365'), 'office365');
    assert.deepEqual(tokenize('The Service-Bus queue, for each order'), ['service', 'bus', 'queue', 'order']);
    assert.equal(libraryTokenize, tokenize, 'the skills library re-exports the same tokenizer');
});

test('identifier parts, joined words and their sources', () => {
    assert.deepEqual(identifierParts('Send to SalesOrderQueue via HTTPRequest; PT10S and office365 stay whole'), ['sales', 'order', 'queue', 'http', 'request']);
    const raw = 'for each order in ServiceBus';
    const extras = queryExtras(raw, new Set(tokenize(raw)));
    assert.deepEqual(extras.find(x => x.term === 'foreach'), { term: 'foreach', relation: 'join', from: [] }, 'stop words joined: for + each');
    assert.deepEqual(extras.find(x => x.term === 'service'), { term: 'service', relation: 'part', from: ['servicebus'] });
    assert.ok(!extras.some(x => x.term === 'order'), 'a query token is never an extra');
});

test('vocabulary expansion: stem, synonym and spelling, strongest relation, never the word itself', () => {
    const v = new Vocabulary(['order', 'ordering', 'border', 'email', 'authorization']);
    assert.deepEqual(v.expand('orders').map(x => [x.word, x.relation]), [['order', 'stem'], ['ordering', 'stem']]);
    assert.deepEqual(v.expand('mail').map(x => [x.word, x.relation]), [['email', 'synonym']]);
    assert.deepEqual(v.expand('authorisation').map(x => [x.word, x.relation]), [['authorization', 'spelling']], 'British / American spelling');
    assert.ok(trigramSimilarity('authorisation', 'authorization') >= 0.72);
    assert.ok(trigramSimilarity('orders', 'border') < 0.72);
    assert.deepEqual(v.expand('order').map(x => x.word), ['ordering']);
    assert.equal(v.expand('orders'), v.expand('orders'), 'cached');
});

const LLD = [
    '# LLD',
    '## 1. Checking incoming requests\nValidation of incoming orders against the schema; rejected orders are dead-lettered.',
    '## 2. Archive\nCopy the original payload to blob storage.',
    '## 3. Polling\nThe platform polls the SFTP folder every five minutes.',
    '## 4. Routing\nMessages are forwarded to SalesOrderQueue on the ServiceBus namespace.',
].join('\n');

const paths = (xs: DocSection[]) => xs.map(x => x.path);

test('sections: a step worded differently from the LLD still finds its section (stems, identifier parts, joined words)', () => {
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);
    assert.deepEqual(paths(selectSections(secs, { text: 'Validate order' }, 5_000)), ['1. Checking incoming requests', '4. Routing']);
    assert.ok(paths(selectSections(secs, { text: 'sales order queue' }, 5_000)).includes('4. Routing'), 'identifier parts of SalesOrderQueue');
    assert.deepEqual(paths(selectSections(secs, { text: 'service bus' }, 5_000)), ['4. Routing'], 'service bus → ServiceBus');
});

test('sections: a synonym alone never brings in a section; it only strengthens one that matches otherwise', () => {
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);
    assert.deepEqual(selectSections(secs, { text: 'receive the file' }, 5_000), [], 'receive ~ poll is not enough on its own');
    assert.deepEqual(paths(selectSections(secs, { text: 'receive from the SFTP folder' }, 5_000)), ['3. Polling']);
});

test('sections: an exact match outranks the same words in other forms', () => {
    const pad = (s: string) => `${s}\n${'Background paragraph about canteen menus and parking. '.repeat(18)}`;
    const text = [`## 1. Forms\n${pad('Validation of the orders received.')}`, `## 2. Exact\n${pad('Validate the order before routing.')}`].join('\n');
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text }]);
    assert.ok(secs.every(s => s.text.length > 900 && s.text.length < 1_200), secs.map(s => s.text.length).join(','));
    assert.deepEqual(paths(selectSections(secs, { text: 'validate order' }, 1_700)), ['2. Exact'], 'room for one: the exact match wins');
});

test('sections carry their neighbour in the same document, across chunked parts of one heading too', () => {
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);
    assert.deepEqual(secs.map(s => [s.path, s.prev, s.next]), [
        ['LLD', undefined, '1. Checking incoming requests'],
        ['1. Checking incoming requests', 'LLD', '2. Archive'],
        ['2. Archive', '1. Checking incoming requests', '3. Polling'],
        ['3. Polling', '2. Archive', '4. Routing'],
        ['4. Routing', '3. Polling', undefined],
    ]);
    // A second document never links to the first's sections.
    const twoDocs = splitSections([{ name: 'a.md', role: 'lld', text: '## X\nbody' }, { name: 'b.md', role: 'supporting', text: '## Y\nbody' }]);
    assert.deepEqual(twoDocs.map(s => [s.doc, s.prev, s.next]), [['a.md', undefined, undefined], ['b.md', undefined, undefined]]);
});

test('images in a section are extracted and flagged as not visible to the model, never silently dropped', () => {
    const text = '## 1. Step\nCalls the partner API.\n![Invoke_API screenshot](./img/Invoke_API.png)\nThen completes the message.';
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text }]);
    assert.deepEqual(secs[0].images, ['Invoke_API screenshot — ./img/Invoke_API.png']);
    const rendered = renderSections(secs);
    assert.match(rendered, /1 image\(s\) you cannot see/);
    assert.match(rendered, /Invoke_API screenshot — \.\/img\/Invoke_API\.png/);
    // A section with no image gets no such note.
    const plain = splitSections([{ name: 'lld.md', role: 'lld', text: '## 1. Step\nNo picture here.' }]);
    assert.equal(plain[0].images, undefined);
    assert.ok(!renderSections(plain).includes('you cannot see'));
});

test('rendered sections show the previous/next neighbour so sequence is not guessed from one section alone', () => {
    const secs = splitSections([{ name: 'lld.md', role: 'lld', text: LLD }]);
    const rendered = renderSections(selectSections(secs, { text: 'archive' }, 5_000));
    assert.match(rendered, /previous: 1\. Checking incoming requests/);
    assert.match(rendered, /next: 3\. Polling/);
});

test('catalog search: identifier parts of entry ids count; exact ranking tests still hold', () => {
    const hits = lib().search('complete the queue message', { kinds: ['connectorOperation'], limit: 3 });
    assert.ok(hits.some(h => h.entry.id === 'op.serviceBus.completeQueueMessageV2'), hits.map(h => h.entry.id).join(', '));
    assert.equal(lib().search('service bus queue peek lock', { kinds: ['trigger'] })[0].entry.id, 'trigger.serviceBus.queue.peekLock');
    assert.deepEqual(lib().search('the and of'), [], 'stop words only: nothing');
});
