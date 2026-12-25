/**
 * Gaps left open by the first 2026-12-21 privacy review and fixed afterwards: names in prose, document
 * names in prompts, picture metadata, invisible characters, unlabelled numbers, the egress tripwire, the
 * LLD redactor for the agents (no PowerShell) and the read guard that keeps original LLDs from them.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { zipSync, strToU8 } from 'fflate';
import { protectText } from '../src/security/protect';
import { PlaceholderVault } from '../src/security/vault';
import { plainText } from '../src/shared/plainText';
import { stripImageMetadata } from '../src/docs/imageMeta';
import { guardPrompt } from '../src/ai/prompt';
import { BuilderSession } from '../src/builder/session';
import { redactLldFile } from '../src/docs/redactLld';

type GuardInput = { tool_name: string; tool_input: Record<string, unknown>; cwd: string; agent_type?: string };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const guard = require('../../.claude/hooks/lld-read-guard.js') as { check(input: GuardInput, opts: { strict: boolean }): string | undefined };

const p = (s: string) => protectText(s).text;

// ── names and numbers in prose ──────────────────────────────────────────────────────────────────

test('person names in prose without a label', () => {
    const cases: Array<[string, RegExp]> = [
        ['Escalation goes to Priya Sharma (Integration Lead) by e-mail.', /Priya|Sharma/],
        ['Rahul Verma — Solution Architect', /Rahul|Verma/],
        ['Thanks for the review.\nRegards,\nJane Doe', /Jane|Doe/],
        ['Please check the mapping today. Thanks, Priya', /Priya/],
        ['The spec was approved by john smith last week.', /john smith/],
        ['John Smith will handle the cutover on Friday.', /John Smith/],
        ['负责人是张伟，请联系。', /张伟/],
    ];
    for (const [input, leak] of cases) { assert.doesNotMatch(p(input), leak, input); }
});

test('client organisations with a legal form, and lower-case logins under a person label', () => {
    const t = p('The interface sends invoices to Globex Corporation and Initech Pvt Ltd every night.');
    assert.doesNotMatch(t, /Globex|Initech/);
    assert.match(t, /\[CONFIDENTIAL:CLIENT-01\]/);
    assert.doesNotMatch(p('Owner: jdoe42'), /jdoe42/);
});

test('names stay technical where they are technical', () => {
    for (const keep of ['Order Sync (Azure Data Factory) reads the queue.', 'Thanks,\nIntegration Team', 'Service Bus — Standard tier', 'Azure Functions Inc. SDK reference']) {
        assert.equal(protectText(keep).total, 0, keep);
    }
    assert.equal(protectText('{"name":"Order Sync","type":"Workflow"}').total, 0);
});

test('a person object in JSON / XML: its "name" is personal data', () => {
    assert.doesNotMatch(p('{"approver":{"name":"Jane Doe","role":"Owner"}}'), /Jane Doe/);
    assert.doesNotMatch(p('<contact><name>Jane Doe</name><role>Owner</role></contact>'), /Jane Doe/);
    assert.match(p('<workflow><name>wf-order-sync</name></workflow>'), /wf-order-sync/);
});

test('unlabelled UK phone, bank account, staff number, spelt-out e-mail, fullwidth colon', () => {
    const t = p([
        'Call 07700 900123 or 020 7946 0958.',
        'Pay into account 12345678 at the branch.',
        'Raised by EMP-004521; employee id E12345.',
        'Write to jane.doe at acmecorp dot com.',
        '联系人：jane@acmecorp.com',
    ].join('\n'));
    assert.doesNotMatch(t, /07700|7946|12345678|004521|E12345|acmecorp|jane/);
    // Business accounts and versions are kept.
    assert.match(p('Post to G/L account 40010000, version 1.2.3, port 8080.'), /40010000.*1\.2\.3.*8080/);
});

test('a password written without "is"', () => {
    for (const s of ['SFTP password Xk9#mPq2vL!z', 'password: **Xk9#mPq2vL!z**', 'pwd - Xk9#mPq2vL!z']) {
        assert.doesNotMatch(p(s), /Xk9#mPq2vL!z/, s);
    }
    // Words after "password" that are not a value stay.
    assert.equal(protectText('Set token-variable-name="x" and see the secret names table.').total, 0);
});

test('invisible characters cannot split a value past the detectors', () => {
    const hidden = 'Contact jane\u200D.doe@acme\u200Dcorp.com or 07700\u2063900123';
    const t = p(plainText(hidden));
    assert.doesNotMatch(t, /jane|acme|07700/);
});

test('one person, one placeholder, whatever the letter case', () => {
    const v = new PlaceholderVault();
    const a = protectText('Owner: amit kumar', { vault: v }).text;
    const b = protectText('Amit Kumar signs the release.', { vault: v }).text;
    const ph = /\[PII:PERSON-\d+\]/.exec(a)?.[0];
    assert.ok(ph && b.includes(ph), `${a} / ${b}`);
});

// ── prompts ─────────────────────────────────────────────────────────────────────────────────────

test('prompts carry neutral document labels, never the file name', () => {
    const s = new BuilderSession({ documents: [], settings: {} } as never);
    s.addDocument('Jane Doe notes - Globex payroll.md', 'Interface reads the payroll file.', 'lld', { sensitiveTerms: ['Globex'] });
    s.addDocument('supplier-contacts.xlsx', 'Rows.', 'supporting', {});
    const docs = s.promptDocs();
    assert.deepEqual(docs.map(d => d.label), ['Document 1 (LLD)', 'Document 2 (supporting)']);
    assert.doesNotMatch(JSON.stringify(docs.map(d => ({ label: d.label, text: d.text }))), /Jane|Globex|supplier-contacts/);
});

test('egress tripwire: a value protected earlier is caught when it turns up again in a prompt', () => {
    const v = new PlaceholderVault();
    protectText('| Name | Role |\n|---|---|\n| Jane Doe | Owner |\nMail jane.doe@acmecorp.com', { vault: v });
    const known = v.knownValues();
    assert.ok(known.some(k => k.value === 'Jane Doe'));
    // Guard mode alone does not look for names in prose (it must not damage skill text) - the tripwire does.
    const r = guardPrompt('Feedback: ask jane  doe about the mapping.', {}, known);
    assert.doesNotMatch(String(r.prompt), /jane\s+doe/i);
    assert.equal(r.counts.KNOWN, 1);
    // A single word is never a tripwire value.
    v.take('PERSON', 'Grant');
    assert.ok(!v.knownValues().some(k => k.value === 'Grant'));
});

// ── picture metadata ────────────────────────────────────────────────────────────────────────────

const crc32 = (b: Uint8Array) => {
    let c = ~0;
    for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) { c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } }
    return ~c >>> 0;
};
const pngChunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set(strToU8(type), 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
};
const concat = (...parts: Uint8Array[]) => { const o = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of parts) { o.set(x, i); i += x.length; } return o; };

test('picture metadata (author, GPS, comments) is stripped before a picture is sent', () => {
    const sig = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const png = concat(sig, pngChunk('IHDR', new Uint8Array(13)), pngChunk('tEXt', strToU8('Author\0Jane Doe')), pngChunk('eXIf', strToU8('GPS 51.5,-0.1')),
        pngChunk('IDAT', new Uint8Array([1, 2, 3])), pngChunk('IEND', new Uint8Array(0)));
    const s = Buffer.from(stripImageMetadata(png, 'image/png')).toString('latin1');
    assert.doesNotMatch(s, /Jane Doe|GPS/);
    assert.match(s, /IHDR[\s\S]*IDAT[\s\S]*IEND/);

    const seg = (marker: number, body: string) => { const b = strToU8(body); return concat(new Uint8Array([0xFF, marker, (b.length + 2) >> 8, (b.length + 2) & 0xFF]), b); };
    const jpeg = concat(new Uint8Array([0xFF, 0xD8]), seg(0xE0, 'JFIF\0'), seg(0xE1, 'Exif\0\0Jane Doe GPS'), seg(0xFE, 'by Jane Doe'),
        new Uint8Array([0xFF, 0xDA, 0x00, 0x02, 0x11, 0x22, 0xFF, 0xD9]));
    const j = Buffer.from(stripImageMetadata(jpeg, 'image/jpeg')).toString('latin1');
    assert.doesNotMatch(j, /Jane Doe/);
    assert.match(j, /JFIF/);
    // Anything that does not parse is passed on unchanged rather than broken.
    const junk = strToU8('not a picture');
    assert.equal(stripImageMetadata(junk, 'image/png'), junk);
});

// ── LLD redactor for the agents ─────────────────────────────────────────────────────────────────

const docx = (body: string) => zipSync({
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`),
    '[Content_Types].xml': strToU8('<Types/>'),
});
const para = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;

function tmpRepo(): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-lld-'));
    fs.mkdirSync(path.join(d, '.git'));
    return fs.realpathSync(d);
}

test('redact-lld: Word LLD -> lld-redacted.md + value-free report; terms; map refused inside git', () => {
    const repo = tmpRepo();
    try {
        const lldDir = path.join(repo, 'docs', 'integrations', 'I0001-payroll', 'lld');
        fs.mkdirSync(lldDir, { recursive: true });
        const lld = path.join(lldDir, 'LLD Jane Doe Globex.docx');
        fs.writeFileSync(lld, docx(para('Payroll sync for Globex') + para('Owner: Jane Doe') + para('Mail jane.doe@globexcorp.com, password: Xk9#mPq2vL!z') + para('Queue: sbq-payroll-in')));
        fs.writeFileSync(path.join(lldDir, 'confidential-terms.txt'), 'Globex\n');
        const out = path.join(repo, 'docs', 'integrations', 'I0001-payroll');
        assert.throws(() => redactLldFile({ lld, outDir: out, mapOut: path.join(repo, 'map.json') }), /git work tree/);
        const { report, outFile, reportFile } = redactLldFile({ lld, outDir: out, termsFile: path.join(lldDir, 'confidential-terms.txt') });
        const text = fs.readFileSync(outFile, 'utf8');
        const raw = fs.readFileSync(reportFile, 'utf8');
        for (const s of [text, raw]) { assert.doesNotMatch(s, /Jane|Doe|Globex|globexcorp|Xk9#/); }
        assert.match(text, /sbq-payroll-in/);
        assert.ok(report.total >= 4);
        assert.equal(report.layers.secrets, 1);
        assert.ok(report.categories.TERM && report.categories.EMAIL && report.categories.PASSWORD);
        assert.match(report.source.pathSha256, /^[0-9a-f]{64}$/);
        // Line numbers point into lld-redacted.md (the header is line 1).
        const f = report.findings.find(x => x.category === 'EMAIL')!;
        assert.ok(text.split('\n')[f.line - 1].includes(f.placeholder));
        // A PDF cannot be redacted here: refused, nothing written.
        const pdf = path.join(repo, 'x.pdf');
        fs.writeFileSync(pdf, '%PDF-1.7 Jane Doe');
        assert.throws(() => redactLldFile({ lld: pdf, outDir: path.join(repo, 'pdf-out') }), /export the LLD/);
        assert.ok(!fs.existsSync(path.join(repo, 'pdf-out')));
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
    }
});

// ── read guard (Claude Code PreToolUse hook) ────────────────────────────────────────────────────

test('read guard: original LLDs, redacted sources and their copies are kept from the agent', () => {
    const saved = process.env.CLAUDE_PROJECT_DIR;
    delete process.env.CLAUDE_PROJECT_DIR;
    const repo = tmpRepo();
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lab-dl-')));
    try {
        const intDir = path.join(repo, 'docs', 'integrations', 'I0001');
        fs.mkdirSync(path.join(intDir, 'lld', 'original'), { recursive: true });
        fs.writeFileSync(path.join(intDir, 'lld', 'lld.md'), '# LLD\nOwner: Jane Doe\n');
        fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
        fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'x');
        const tpl = path.join(repo, 'templates', 'docs', 'integrations', '_template', 'lld');
        fs.mkdirSync(tpl, { recursive: true });
        fs.writeFileSync(path.join(tpl, 'README.md'), 'Put the LLD here.');
        // An LLD handed over from outside the repository, redacted into docs/build/I0001.
        const handed = path.join(outside, 'lld.md');
        fs.writeFileSync(handed, '# LLD\nOwner: Jane Doe\nMail jane@acmecorp.com\n');
        redactLldFile({ lld: handed, outDir: path.join(repo, 'docs', 'build', 'I0001') });
        const copy = path.join(repo, 'notes.md');
        fs.copyFileSync(handed, copy);

        const call = (tool_name: string, tool_input: Record<string, unknown>, strict = false, agent_type?: string) => guard.check({ tool_name, tool_input, cwd: repo, agent_type }, { strict });
        assert.match(call('Read', { file_path: path.join(intDir, 'lld', 'lld.md') }) ?? '', /original-LLD folder/);
        assert.ok(call('Read', { file_path: path.join(intDir, 'lld', 'original', 'LLD.docx') }));
        assert.equal(call('Read', { file_path: path.join(repo, 'docs', 'build', 'I0001', 'lld-redacted.md') }), undefined);
        assert.equal(call('Read', { file_path: path.join(repo, 'docs', 'build', 'I0001', 'pii-report.json') }), undefined);
        assert.ok(call('Read', { file_path: handed }), 'the redacted source, by its path');
        assert.ok(call('Read', { file_path: copy }), 'a copy of it, by its content');
        assert.equal(call('Read', { file_path: path.join(tpl, 'README.md') }), undefined, 'the scaffold template is not an LLD');
        assert.equal(call('Read', { file_path: path.join(repo, 'src', 'a.ts') }), undefined);
        // Searches.
        assert.ok(call('Grep', { pattern: 'Owner', path: repo }), 'a search over the repository would read the LLD');
        assert.equal(call('Grep', { pattern: 'Owner', path: path.join(repo, 'src') }), undefined);
        assert.ok(call('Glob', { pattern: '*', path: path.join(intDir, 'lld') }));
        // Shell.
        assert.ok(call('Bash', { command: `cat docs/integrations/I0001/lld/lld.md` }));
        assert.ok(call('Bash', { command: `npm --prefix logicapps-extension run -s harness -- redact-lld --integration I0001; cat docs/integrations/I0001/lld/lld.md` }));
        assert.ok(call('Bash', { command: `head -5 "${copy}"` }));
        assert.equal(call('Bash', { command: 'npm --prefix logicapps-extension run -s harness -- redact-lld --integration I0001' }), undefined);
        assert.equal(call('Bash', { command: 'shasum -a 256 docs/integrations/I0001/lld/lld.md' }), undefined);
        assert.equal(call('Bash', { command: 'ls src && git status' }), undefined);
        // Strict (an LLD build agent): documents and files outside the repository are not read directly.
        assert.ok(call('Read', { file_path: path.join(repo, 'spec.docx') }, true));
        assert.ok(call('Read', { file_path: '/nonexistent-folder/LLD.md' }, true));
        assert.ok(call('Read', { file_path: path.join(repo, 'spec.pdf') }, false, 'lld-readiness-reviewer'), 'agent_type turns strict on');
        assert.equal(call('Read', { file_path: path.join(repo, 'spec.pdf') }), undefined, 'not strict in an ordinary session');
        assert.equal(call('Read', { file_path: path.join(repo, 'src', 'a.ts') }, true), undefined);
        assert.ok(call('Bash', { command: 'cat lld.md' }, true));
        assert.equal(call('Bash', { command: 'cat docs/build/I0001/lld-redacted.md' }, true), undefined);
    } finally {
        if (saved !== undefined) { process.env.CLAUDE_PROJECT_DIR = saved; }
        fs.rmSync(repo, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
    }
});
