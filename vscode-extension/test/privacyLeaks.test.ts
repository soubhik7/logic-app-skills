/**
 * Leaks found by the 2026-12-21 privacy review (LLD / document upload), each reproduced through the
 * real readers and the real protection before it was fixed.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { zipSync, strToU8 } from 'fflate';
import { protectText } from '../src/security/protect';
import { readDocumentBytes, htmlToText } from '../src/docs/documentReader';
import { BuilderSession } from '../src/builder/session';
import { ResponseCache } from '../src/ai/responseCache';

const para = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const docx = (body: string) => zipSync({
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`),
    '[Content_Types].xml': strToU8('<Types/>'),
});
const wordTable = (rows: string[][]) => `<w:tbl>${rows.map(r => `<w:tr>${r.map(c => `<w:tc>${para(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
const xlsx = (rows: string[][], hidden = false) => {
    const shared: string[] = [];
    const at = (s: string) => { let i = shared.indexOf(s); if (i < 0) { shared.push(s); i = shared.length - 1; } return i; };
    const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => `<c r="${String.fromCharCode(65 + ci)}${ri + 1}" t="s"><v>${at(c)}</v></c>`).join('')}</row>`).join('');
    return zipSync({
        'xl/workbook.xml': strToU8(`<workbook xmlns:r="r"><sheets><sheet name="Contacts" r:id="rId1"${hidden ? ' state="hidden"' : ''}/></sheets></workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
        'xl/sharedStrings.xml': strToU8(`<sst>${shared.map(s => `<si><t>${s}</t></si>`).join('')}</sst>`),
    });
};
const protectedRead = (name: string, buf: Uint8Array) => protectText(readDocumentBytes(name, buf).text).text;

test('Word table with a header row (no |---| line): the person column is protected', () => {
    const t = protectedRead('lld.docx', docx(wordTable([['Name', 'Role', 'Email'], ['Jane Doe', 'Product Owner', 'jane@acmecorp.com'], ['Rahul Verma', 'Developer', 'rahul@acmecorp.com']])));
    assert.doesNotMatch(t, /Jane Doe|Rahul Verma|acmecorp/);
    assert.match(t, /\| Name \| Role \| Email \|/);
    assert.match(t, /Product Owner/);
});

test('Excel sheets: contact rows, sample data and a hidden credentials sheet are protected', () => {
    const contacts = protectedRead('m.xlsx', xlsx([['Name', 'Role', 'Mobile'], ['Jane Doe', 'Approver', '07700900123']]));
    assert.doesNotMatch(contacts, /Jane Doe|07700900123/);
    const sample = protectedRead('m.xlsx', xlsx([['CustomerName', 'Email', 'DOB'], ['Jane Doe', 'jane@acmecorp.com', '12/05/1980']]));
    assert.doesNotMatch(sample, /Jane Doe|12\/05\/1980/);
    const creds = protectedRead('m.xlsx', xlsx([['Env', 'SFTP User', 'SFTP Password'], ['PRD', 'svc_mars', 'Welcome1!']], true));
    assert.doesNotMatch(creds, /Welcome1!|svc_mars/);
    assert.match(creds, /\| PRD \|/);
});

test('HTML (Confluence export) tables are read as rows and protected, paragraphs in cells included', () => {
    const html = '<table>\n<tr>\n  <th>Name</th>\n  <th>Role</th>\n</tr>\n<tr><td><p>Jane Doe</p></td><td>Product Owner</td></tr></table><p>Text after</p>';
    const text = htmlToText(html);
    assert.match(text, /^\| Name \| Role \|/m);
    assert.match(text, /^\| Jane Doe \| Product Owner \|/m);
    assert.doesNotMatch(protectText(text).text, /Jane Doe/);
});

test('implicit headers stay narrow: key/value tables and mapping specs are not damaged', () => {
    // A document-control table: its first row is a key/value pair, not a header, so "Region" is no person.
    const kv = protectText('| Author | Jane Doe |\n| Region | West Europe |\n| Queue | sbq-orders |').text;
    assert.doesNotMatch(kv, /Jane Doe/);
    assert.match(kv, /\| Region \| West Europe \|/);
    assert.match(kv, /sbq-orders/);
    // A mapping table read from Word: field names and types stay, the sample value of a personal field goes.
    const map = protectText('| Source | Target | Example |\n| CustomerEmail | Email | jane@acmecorp.com |\n| OrderId | OrderNumber | 42 |').text;
    assert.match(map, /\| CustomerEmail \| Email \|/);
    assert.match(map, /\| OrderId \| OrderNumber \| 42 \|/);
    assert.doesNotMatch(map, /jane@acmecorp\.com/);
});

test('Word: tracked deletions, moved-away text and field codes are not read', () => {
    const r = readDocumentBytes('lld.docx', docx(
        '<w:p><w:r><w:t>SFTP user svc.</w:t></w:r><w:del w:author="A"><w:r><w:delText>Old pwd Welcome1! for Globex</w:delText></w:r></w:del></w:p>'
        + '<w:p><w:moveFrom><w:r><w:t>Moved away Initech</w:t></w:r></w:moveFrom><w:ins><w:r><w:t>Inserted text</w:t></w:r></w:ins></w:p>'
        + '<w:p><w:r><w:instrText> HYPERLINK "mailto:jane@acmecorp.com" </w:instrText></w:r><w:r><w:t>Integration mailbox</w:t></w:r></w:p>'));
    assert.doesNotMatch(r.text, /Welcome1|Globex|Initech|jane@acmecorp/);
    assert.match(r.text, /SFTP user svc\./);
    assert.match(r.text, /Inserted text/);
    assert.match(r.text, /Integration mailbox/);
});

test('the document file name is protected before it is stored or put into a prompt', () => {
    const s = new BuilderSession({ documents: [], settings: {} } as never);
    const d = s.addDocument('LLD Globex Payroll (jane.doe@acmecorp.com).docx', 'Interface reads the payroll file. Contact jane.doe@acmecorp.com.', 'lld', { sensitiveTerms: ['Globex'] });
    assert.doesNotMatch(d.name, /Globex|jane\.doe|acmecorp/);
    assert.match(d.name, /\[CONFIDENTIAL:TERM-01\]/);
    // Same value, same placeholder in the name and in the text.
    const email = /\[PII:EMAIL-\d+\]/.exec(d.name)?.[0];
    assert.ok(email && d.text.includes(email));
    assert.doesNotMatch(s.promptDocs()[0].name, /Globex|acmecorp/);
    // An ordinary file name is kept as it is.
    assert.equal(s.addDocument('I003797-payroll-LLD v1.2.docx', 'Text.', 'supporting', {}).name, 'I003797-payroll-LLD v1.2.docx');
});

test('response cache: picture / PDF transcriptions left on disk by an older version are purged', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-cache-'));
    try {
        const c = new ResponseCache(dir);
        c.set(ResponseCache.key('describe', 'p', 'm', 'x'), 'describe', 'Jane Doe, jane@acmecorp.com');
        c.set(ResponseCache.key('analyze', 'p', 'm', 'y'), 'analyze', '{"ok":true}');
        assert.equal(new ResponseCache(dir).purgeKind('describe'), 1);
        const raw = fs.readFileSync(path.join(dir, 'ai-response-cache.json'), 'utf8');
        assert.doesNotMatch(raw, /Jane Doe|acmecorp/);
        assert.match(raw, /"analyze"/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
