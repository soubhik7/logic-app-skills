/**
 * Special characters never reach the UI, the prompts or generated files (src/shared/plainText.ts).
 * The characters are written as escapes so this file itself holds none of them.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { plainText, plainTextDeep } from '../src/shared/plainText';
import { extractJsonObject } from '../src/ai/jsonExtract';
import { sectionNumbers } from '../src/ai/lldContext';
import { BuilderSession, newSessionData } from '../src/builder/session';

const SECTION = '\u00A7';
const PILCROW = '\u00B6';

test('section and paragraph signs become words before a number and disappear elsewhere', () => {
    assert.equal(plainText(`LLD ${SECTION}4.2`), 'LLD Section 4.2');
    assert.equal(plainText(`LLD${SECTION}4 step 2`), 'LLD Section 4 step 2');
    assert.equal(plainText(`(${SECTION} 7)`), '(Section 7)');
    assert.equal(plainText(`${SECTION}${SECTION}4-5`), 'Section 4-5');
    assert.equal(plainText(`see ${PILCROW}3`), 'see Paragraph 3');
    assert.equal(plainText(`<TODO:see LLD ${SECTION}\u2026>`), '<TODO:see LLD \u2026>');
    assert.equal(plainText(`End of line${PILCROW}`), 'End of line');
});

test('mojibake is repaired: UTF-8 read as Windows-1252, once or twice', () => {
    assert.equal(plainText('\u00C2\u00A74.1'), 'Section 4.1', 'the double-encoded section sign');
    assert.equal(plainText('caf\u00C3\u00A9'), 'caf\u00E9');
    assert.equal(plainText('it\u00E2\u20AC\u2122s'), 'it\u2019s');
    assert.equal(plainText('a \u00E2\u20AC\u201C b'), 'a \u2013 b');
    assert.equal(plainText('\u00C3\u0192\u00C2\u00A9'), '\u00E9', 'twice encoded');
    assert.equal(plainText('100\u00C2\u00A0EUR'), '100 EUR');
});

test('real text in any language is left alone', () => {
    for (const s of [
        'Stra\u00DFe \u201EGru\u00DF\u201C \u00DCbersicht \u2013 \u00C4nderung',   // German, incl. sharp s + quote
        'S\u00E3o Paulo, a\u00E7\u00E3o, n\u00E3o\u2026',                            // Portuguese
        'caf\u00E9 \u00AB r\u00E9sum\u00E9 \u00BB',                                  // French
        '\u0645\u0631\u062D\u0628\u0627 \u200C\u0628\u0647',                         // Arabic / Persian with ZWNJ
        '\u65E5\u672C\u8A9E\u3000\u4E2D\u6587 \uD55C\uAD6D\uC5B4',                   // CJK, ideographic space
        'Order \u2192 Partner \u2022 [HIDDEN:a1b2] <TODO:\u2026> \uD83D\uDC4D\u200D',  // arrows, bullets, placeholders, emoji
        'Tabs\tand\nlines',
    ]) { assert.equal(plainText(s), s, s); }
});

test('invisible characters, symbol-font glyphs and odd spaces are cleaned', () => {
    assert.equal(plainText('a\u200Bb\uFEFFc\u00ADd\u2060e'), 'abcde');
    assert.equal(plainText('\uF0B7\tFirst item'), '\tFirst item');
    assert.equal(plainText('bad\uFFFDchar\u0007'), 'badchar');
    assert.equal(plainText('1\u00A0000\u202Fkg\u2009x'), '1 000 kg x');
    assert.equal(plainText('one\u2028two\u2029three'), 'one\ntwo\nthree');
});

test('every AI answer is cleaned, keys and nested values included', () => {
    const v = extractJsonObject(`\`\`\`json\n{"lldRef":"${SECTION}4 step 1","steps":[{"notes":"see ${PILCROW}2\u200B"}],"k${SECTION}":"x"}\n\`\`\``);
    assert.deepEqual(v, { lldRef: 'Section 4 step 1', steps: [{ notes: 'see Paragraph 2' }], k: 'x' });
    assert.deepEqual(plainTextDeep({ n: 1, ok: true, none: null }), { n: 1, ok: true, none: null });
});

test('documents are cleaned when they are added', () => {
    const s = new BuilderSession(newSessionData('P'));
    const d = s.addDocument(`Design ${SECTION}4\u200B.docx`, `# ${SECTION}4 Mapping\r\nSee \u00C2\u00A77 for errors.\u200B`, 'lld', []);
    assert.equal(d.name, 'Design Section 4.docx');
    assert.equal(d.text, '# Section 4 Mapping\nSee Section 7 for errors.');
});

test('section numbers: only real references, never stray numbers', () => {
    assert.deepEqual(sectionNumbers('4 step 2'), ['4']);
    assert.deepEqual(sectionNumbers('Section 4 step 2'), ['4']);
    assert.deepEqual(sectionNumbers(`${SECTION}4.2.1 step 3`), ['4.2.1']);
    assert.deepEqual(sectionNumbers('see sec. 7 and chapter 2'), ['7', '2']);
    assert.deepEqual(sectionNumbers('step 2 of the flow'), [], 'a step number is not a section');
});
