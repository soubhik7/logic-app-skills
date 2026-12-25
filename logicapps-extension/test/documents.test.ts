import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { zipSync, strToU8 } from 'fflate';
import { readDocumentFile, docxXmlToText, htmlToText } from '../src/docs/documentReader';

const DOC_XML = `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>4 Data flow</w:t></w:r></w:p>
<w:p><w:r><w:t>Step 1: receive the order &amp; validate</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Queue</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>sbq-orders</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>`;

test('docx body XML flattens to headings, paragraphs and table rows', () => {
    const t = docxXmlToText(DOC_XML);
    assert.match(t, /^# 4 Data flow/m);
    assert.match(t, /Step 1: receive the order & validate/);
    assert.match(t, /\| Queue \| sbq-orders \|/);
});

test('reads a real .docx file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-doc-'));
    try {
        const file = path.join(dir, 'lld.docx');
        fs.writeFileSync(file, zipSync({ 'word/document.xml': strToU8(DOC_XML), '[Content_Types].xml': strToU8('<Types/>') }));
        assert.match(readDocumentFile(file), /sbq-orders/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('rejects PDF with guidance', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-doc-'));
    try {
        const file = path.join(dir, 'lld.pdf');
        fs.writeFileSync(file, '%PDF-1.4');
        // As an LLD a PDF is read by the AI (inputs.test.ts); as plain text it still needs exporting.
        assert.throws(() => readDocumentFile(file), /export it to Word/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('html to text keeps structure', () => {
    assert.match(htmlToText('<h2>Scope</h2><p>A &amp; B</p><script>x()</script>'), /## Scope\s+A & B/);
});
