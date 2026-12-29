/**
 * Regression tests for the 2026-11 security audit fixes:
 *   F-01 hub tarball entries cannot write outside the checkout (backslash / drive / stream / device paths)
 *   F-07 saving never follows a symbolic link or junction out of the workspace
 *   F-08 forgetting a guideline credential deletes the stored secret
 *   F-09 a guideline page is size-capped while it streams, not after it is buffered
 *   F-10 learned catalog entries name skills, never paths
 *   F-11 (2026-12) a tar entry with an invalid size cannot stall the reader
 *   F-12 (2026-12) guideline links cannot name localhost / link-local / metadata hosts
 *   F-17 (2026-12) Office / Visio zips are bounded before they are inflated
 *   F-18 (2026-12-29) hostile markup and very long lines are read in one pass, by the readers and the redactor
 *   F-19 (2026-12-29) compressed diagrams unpack up to a limit
 *   F-20 (2026-12-29) a cell reference cannot create billions of columns
 *   F-21 (2026-12-29) a skills archive unpacks up to a limit
 *   F-22 (2026-12-29) hub owner / repo / branch / folder cannot contain ".."
 *   F-23 (2026-12-29) a guideline file cannot link out of the workspace
 */
import { test } from 'node:test';
import { zipSync } from 'fflate';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { deflateRawSync } from 'zlib';
import { __test } from './mocks/vscode';
import { SKILLS_DIR, stubFetch, json, writeTarGz } from './helpers';
import { GitHubHub } from '../src/learning/hub';
import { readTar } from '../src/learning/tar';
import { listFiles, safeJoin } from '../src/learning/fsutil';
import { planPaths, writeProject, writeReport, assertInsideWorkspace } from '../src/builder/projectWriter';
import { emptyWorkflow } from '../src/builder/workflowModel';
import { fetchGuideline, resolveGuideline, isBlockedGuidelineHost } from '../src/docs/guidelines';
import { safeUnzip, ZipLimitError, MAX_ZIP_ENTRIES } from '../src/docs/safeUnzip';
import { docxXmlToText, readDocx, readXlsx } from '../src/docs/officeReader';
import { htmlToText } from '../src/docs/documentReader';
import { parseDrawio } from '../src/docs/diagramReader';
import { inflateCapped } from '../src/docs/scan';
import { protectText } from '../src/security/protect';
import { splitSections } from '../src/ai/lldContext';
import { GuidelinesService } from '../src/guidelinesService';
import { checkOperation } from '../src/learning/operations';
import { DEFAULT_POLICY, type Cluster } from '../src/learning/types';

const enc = (s: string) => new TextEncoder().encode(s);
const tmp = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

// ── F-01 ────────────────────────────────────────────────────────────────────

test('safeJoin accepts normal relative paths and rejects every escape or Windows-special form', () => {
    const root = tmp('sj-');
    try {
        assert.equal(safeJoin(root, 'skills/adf-catalog/assets/index.json'), path.join(root, 'skills', 'adf-catalog', 'assets', 'index.json'));
        assert.ok(safeJoin(root, 'skills/a..b/x.json'), 'dots inside a name are fine');
        const bad = [
            '', '/etc/passwd', 'skills//x', './x', 'skills/./x', '../x', 'skills/../../x',
            'skills/x/..\\..\\..\\evil.cmd',      // `\` is a separator for path.join on Windows
            'skills\\..\\..\\evil',
            'C:/Windows/evil', 'skills/C:evil',    // drive letters
            'skills/rules.json:hidden',             // NTFS alternate data stream
            'skills/.. /evil', 'skills/evil.', 'skills/evil ',   // trailing dot / space are stripped by Windows
            'skills/CON', 'skills/nul.json', 'skills/COM1', 'skills/lpt9.txt',   // device names
            'skills/a\u0000b', 'skills/a\nb',
        ];
        for (const b of bad) { assert.equal(safeJoin(root, b), undefined, `should reject ${JSON.stringify(b)}`); }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('safeJoin accepts every file the real skills repo publishes (no false positives)', () => {
    const repo = path.dirname(SKILLS_DIR);
    const rels = listFiles(repo, { skip: r => r.startsWith('node_modules/') || r.startsWith('.git/') });
    assert.ok(rels.length > 100, `expected the adf-skills tree, got ${rels.length} files`);
    const rejected = rels.filter(r => !safeJoin(os.tmpdir(), r));
    assert.deepEqual(rejected, []);
});

function tarballHub(entries: Array<{ path: string; data: Uint8Array }>) {
    const tgz = writeTarGz([{ path: 'org-skills-abc/skills/adf-catalog/assets/index.json', data: enc('{"entries":[]}') }, ...entries]);
    const net = stubFetch(r => {
        const u = r.url.replace('https://api.github.com', '');
        if (u === '/repos/org/skills/git/ref/heads/main') { return json({ object: { sha: 'abc' } }); }
        if (u === '/repos/org/skills/tarball/abc') { return new Response(tgz, { status: 200 }); }
        return json({ message: `unexpected ${r.method} ${u}` }, 500);
    });
    return new GitHubHub({ repository: 'org/skills', token: async () => undefined, fetchImpl: net.fetch });
}

test('a hostile hub tarball is refused and writes nothing outside the checkout', async () => {
    const parent = tmp('gh-sec-');
    const name = `pwned-${process.pid}-${Date.now()}.cmd`;
    try {
        const hostile = [
            `skills/x/..\\..\\..\\${name}`,   // lands in `parent` on Windows without the fix
            `skills/x/../../../${name}`,
            `skills/x/C:${name}`,
            `skills/x/rules.json:${name}`,
            `skills/x/.. /${name}`,
            'skills/x/CON',
        ];
        for (const evil of hostile) {
            const dest = path.join(parent, `co-${hostile.indexOf(evil)}`);
            fs.mkdirSync(dest);
            await assert.rejects(tarballHub([{ path: `org-skills-abc/${evil}`, data: enc('@echo pwned') }]).checkout(dest, 'light'), /unsafe file path/, evil);
        }
        const found = listFiles(parent).filter(f => f.includes('pwned'));
        assert.deepEqual(found, [], 'no hostile entry was written anywhere');
        assert.equal(fs.existsSync(path.join(path.dirname(parent), name)), false);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('a normal hub tarball still checks out', async () => {
    const dest = tmp('gh-ok-');
    try {
        const co = await tarballHub([
            { path: 'org-skills-abc/VERSION', data: enc('3.1.0\n') },
            { path: 'org-skills-abc/skills/adf-triggers/assets/rules.json', data: enc('{}') },
        ]).checkout(dest, 'light');
        assert.equal(co.version, '3.1.0');
        assert.ok(fs.existsSync(path.join(dest, 'skills', 'adf-triggers', 'assets', 'rules.json')));
    } finally { fs.rmSync(dest, { recursive: true, force: true }); }
});

// ── F-07 ────────────────────────────────────────────────────────────────────

test('saving refuses an output folder that is a junction / symbolic link out of the workspace', () => {
    const ws = tmp('ws-link-');
    const outside = tmp('ws-outside-');
    try {
        // A junction needs no privilege on Windows; elsewhere the type is ignored (directory symlink).
        fs.symlinkSync(outside, path.join(ws, 'src'), 'junction');
        const plan = planPaths(ws, 'src', 'DataFactory', 'wf-link');   // textually inside the workspace
        const wf = emptyWorkflow();
        (wf.definition.triggers as Record<string, unknown>) = { manual: { type: 'Request', kind: 'Http' } };
        assert.throws(() => writeProject(plan, wf, undefined, undefined), /outside the workspace/);
        assert.throws(() => writeReport(plan, '# report'), /outside the workspace/);
        assert.deepEqual(listFiles(outside), [], 'nothing was written through the link');
    } finally {
        fs.rmSync(path.join(ws, 'src'), { force: true, recursive: false });
        fs.rmSync(ws, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
    }
});

test('saving into a normal workspace folder still works, and the report can be regenerated', () => {
    const ws = tmp('ws-ok-');
    try {
        const plan = planPaths(ws, 'src', 'DataFactory', 'wf-ok');
        const wf = emptyWorkflow();
        (wf.definition.triggers as Record<string, unknown>) = { manual: { type: 'Request', kind: 'Http' } };
        writeProject(plan, wf, undefined, undefined);
        writeReport(plan, 'one');
        writeReport(plan, 'two');
        assert.equal(fs.readFileSync(plan.reportFile, 'utf8'), 'two');
        assert.doesNotThrow(() => assertInsideWorkspace(ws, path.join(ws, 'src', 'not', 'created', 'yet')));
    } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('the report is never written through a symbolic link left in its place', t => {
    const ws = tmp('ws-rep-');
    const outside = tmp('ws-rep-out-');
    try {
        const plan = planPaths(ws, 'src', 'DataFactory', 'wf-r');
        fs.mkdirSync(plan.projectDir, { recursive: true });
        const victim = path.join(outside, 'victim.txt');
        fs.writeFileSync(victim, 'original');
        try { fs.symlinkSync(victim, plan.reportFile, 'file'); } catch (e) {
            // File symlinks need Developer Mode / admin on Windows: nothing to test without one.
            if (['EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) { t.skip('file symlinks are not permitted on this machine'); return; }
            throw e;
        }
        assert.throws(() => writeReport(plan, 'overwritten'));
        assert.equal(fs.readFileSync(victim, 'utf8'), 'original');
    } finally {
        fs.rmSync(ws, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
    }
});

// ── F-08 ────────────────────────────────────────────────────────────────────

test('forgetting a credential entered as a link deletes the stored secret', async () => {
    const secrets = new Map<string, string>();
    const state = new Map<string, unknown>();
    const context = {
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => { secrets.set(k, v); }, delete: async (k: string) => { secrets.delete(k); }, onDidChange: () => ({ dispose() { /* */ } }) },
        globalState: { get: (k: string, d?: unknown) => (state.has(k) ? state.get(k) : d), update: async (k: string, v: unknown) => { state.set(k, v); }, keys: () => [...state.keys()] },
        workspaceState: { get: (_k: string, d?: unknown) => d, update: async () => undefined, keys: () => [] },
        storageUri: undefined,
    };
    const svc = new GuidelinesService(context as any, { onChange: () => undefined, log: () => undefined });
    try {
        await svc.saveCredential('https://Contoso.atlassian.net/wiki/spaces/INT', { user: 'me@contoso.com', token: 'tok-123456' });
        assert.deepEqual([...secrets.keys()], ['adfBuilder.guideline-cred.contoso.atlassian.net']);
        await svc.forgetCredential('https://Contoso.atlassian.net/wiki/spaces/INT');
        assert.deepEqual([...secrets.keys()], [], 'the token is gone from secret storage');
        assert.deepEqual(state.get('adfBuilder.guideline-cred-hosts'), []);
    } finally { svc.dispose(); }
});

// ── F-09 ────────────────────────────────────────────────────────────────────

test('a guideline page without content-length is cut off at 3 MB while it streams', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
        pull(ctl) { pulled++; ctl.enqueue(new Uint8Array(64 * 1024).fill(0x61)); },   // never ends
    });
    const f = stubFetch(() => new Response(endless, { status: 200, headers: { 'content-type': 'text/plain' } }));
    await assert.rejects(fetchGuideline({ url: 'https://example.org/huge' }, { fetchImpl: f.fetch, credential: async () => undefined }), /larger than 3 MB/);
    assert.ok(pulled <= 60, `stopped after ~3 MB (pulled ${pulled} chunks of 64 KB)`);
    const ok = stubFetch(() => new Response('# Naming\nUse wf- prefixes.', { status: 200, headers: { 'content-type': 'text/markdown' } }));
    assert.match((await fetchGuideline({ url: 'https://example.org/std.md' }, { fetchImpl: ok.fetch, credential: async () => undefined })).text, /wf- prefixes/);
});

// ── F-10 ────────────────────────────────────────────────────────────────────

test('a learned catalog entry names skills, never paths', () => {
    const cluster: Cluster = { key: 'gap:x', kind: 'catalog-gap', target: { catalogId: 'action.learned.thing' }, title: 't', support: 3, distinctUsers: 2, rate: 1, evidence: [] };
    const ctx = { root: path.dirname(SKILLS_DIR), policy: DEFAULT_POLICY, proposalId: 'SP-x', cluster, releases: [] };
    const entry = (skills: unknown) => ({ op: 'catalog.addEntry' as const, file: 'actions.json', entry: { id: 'action.learned.thing', kind: 'action', title: 'Thing', summary: 'A learned thing', codeView: { type: 'Http' }, skills } });
    assert.match(checkOperation(entry(['../../../etc']) as any, ctx).join(), /not a skill name/);
    assert.match(checkOperation(entry('adf-triggers') as any, ctx).join(), /must be a list/);
    assert.doesNotMatch(checkOperation(entry(['adf-triggers']) as any, ctx).join(), /skill name|must be a list|unknown skill/);
});

// ── F-11 (2026-12 audit) ────────────────────────────────────────────────────

test('a tar entry with a negative or non-numeric size is refused instead of looping forever', () => {
    const header = (sizeField: string) => {
        const h = new Uint8Array(512);
        h.set(enc('x.txt'), 0);
        h.set(enc(sizeField), 124);
        h[156] = 48;                       // regular file
        return h;
    };
    const archive = (h: Uint8Array) => { const a = new Uint8Array(512 * 3); a.set(h, 0); a.fill(0x41, 512, 520); return a; };
    assert.throws(() => readTar(archive(header('-1000\0'))), /malformed entry/);
    assert.throws(() => readTar(archive(header('zzzz\0'))), /malformed entry/);
    // A well-formed archive is unaffected.
    const ok = writeTarGz([{ path: 'a/b.txt', data: enc('hello') }]);
    assert.deepEqual(readTar(ok).map(f => f.path), ['a/b.txt']);
});


// ── F-12 / F-17 (2026-12 audit) ─────────────────────────────────────────────

test('guideline links never name this computer or a link-local / metadata address; ordinary hosts still work', () => {
    for (const bad of [
        'https://localhost/x', 'https://app.localhost/x', 'https://127.0.0.1/x', 'https://127.1/x', 'https://2130706433/x', 'https://0x7f000001/x',
        'https://169.254.169.254/latest/meta-data', 'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://[::ffff:7f00:1]/x', 'https://[fe80::1]/x',
        'https://metadata.google.internal/x', 'https://0.0.0.0/x',
    ]) {
        assert.throws(() => resolveGuideline(bad), /not fetched/, bad);
    }
    for (const good of ['https://github.com/o/r/wiki/Page', 'https://wiki.contoso.com/confluence/pages/viewpage.action?pageId=77', 'https://10.1.2.3/wiki', 'https://example.org/x.md']) {
        assert.doesNotThrow(() => resolveGuideline(good), good);
    }
    assert.equal(isBlockedGuidelineHost('LOCALHOST.'), true);
    assert.equal(isBlockedGuidelineHost('example.org'), false);
});

test('a zip bomb or a zip with too many parts is refused before it is inflated', () => {
    const bomb = zipSync({ 'word/document.xml': new Uint8Array(70 * 1024 * 1024).fill(0x61) }, { level: 9 });
    assert.ok(bomb.length < 1024 * 1024, `the archive is small (${bomb.length} bytes)`);
    assert.throws(() => safeUnzip(bomb), (e: Error) => e instanceof ZipLimitError && /larger than/.test(e.message));
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i <= MAX_ZIP_ENTRIES; i++) { many[`word/p${i}.xml`] = new Uint8Array(1); }
    assert.throws(() => safeUnzip(zipSync(many, { level: 0 })), /more than/);
    // Ordinary content, with a prefix filter, still unpacks.
    const ok = safeUnzip(zipSync({ 'word/document.xml': enc('<w/>'), 'other/x': enc('y') }), 'word/');
    assert.deepEqual(Object.keys(ok), ['word/document.xml']);
    assert.throws(() => readDocx(bomb, { minBytes: 0, maxPictures: 0, nextId: () => 'x' }), /not read: .*larger than/);
});

// ── F-11 (2026-12 audit) ────────────────────────────────────────────────────

test('a tar entry with a negative or non-numeric size is refused instead of looping forever', () => {
    const header = (sizeField: string) => {
        const h = new Uint8Array(512);
        h.set(enc('x.txt'), 0);
        h.set(enc(sizeField), 124);
        h[156] = 48;                       // regular file
        return h;
    };
    const archive = (h: Uint8Array) => { const a = new Uint8Array(512 * 3); a.set(h, 0); a.fill(0x41, 512, 520); return a; };
    assert.throws(() => readTar(archive(header('-1000\0'))), /malformed entry/);
    assert.throws(() => readTar(archive(header('zzzz\0'))), /malformed entry/);
    // A well-formed archive is unaffected.
    const ok = writeTarGz([{ path: 'a/b.txt', data: enc('hello') }]);
    assert.deepEqual(readTar(ok).map(f => f.path), ['a/b.txt']);
});


// ── F-12 / F-17 (2026-12 audit) ─────────────────────────────────────────────

test('guideline links never name this computer or a link-local / metadata address; ordinary hosts still work', () => {
    for (const bad of [
        'https://localhost/x', 'https://app.localhost/x', 'https://127.0.0.1/x', 'https://127.1/x', 'https://2130706433/x', 'https://0x7f000001/x',
        'https://169.254.169.254/latest/meta-data', 'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://[::ffff:7f00:1]/x', 'https://[fe80::1]/x',
        'https://metadata.google.internal/x', 'https://0.0.0.0/x',
    ]) {
        assert.throws(() => resolveGuideline(bad), /not fetched/, bad);
    }
    for (const good of ['https://github.com/o/r/wiki/Page', 'https://wiki.contoso.com/confluence/pages/viewpage.action?pageId=77', 'https://10.1.2.3/wiki', 'https://example.org/x.md']) {
        assert.doesNotThrow(() => resolveGuideline(good), good);
    }
    assert.equal(isBlockedGuidelineHost('LOCALHOST.'), true);
    assert.equal(isBlockedGuidelineHost('example.org'), false);
});

test('a zip bomb or a zip with too many parts is refused before it is inflated', () => {
    const bomb = zipSync({ 'word/document.xml': new Uint8Array(70 * 1024 * 1024).fill(0x61) }, { level: 9 });
    assert.ok(bomb.length < 1024 * 1024, `the archive is small (${bomb.length} bytes)`);
    assert.throws(() => safeUnzip(bomb), (e: Error) => e instanceof ZipLimitError && /larger than/.test(e.message));
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i <= MAX_ZIP_ENTRIES; i++) { many[`word/p${i}.xml`] = new Uint8Array(1); }
    assert.throws(() => safeUnzip(zipSync(many, { level: 0 })), /more than/);
    // Ordinary content, with a prefix filter, still unpacks.
    const ok = safeUnzip(zipSync({ 'word/document.xml': enc('<w/>'), 'other/x': enc('y') }), 'word/');
    assert.deepEqual(Object.keys(ok), ['word/document.xml']);
    assert.throws(() => readDocx(bomb, { minBytes: 0, maxPictures: 0, nextId: () => 'x' }), /not read: .*larger than/);
});

// ── F-18 … F-23 (2026-12-29 audit) ──────────────────────────────────────────

/** Runs in a few ms when the text is read once; took minutes when every start read the rest of the text again. */
function quick(name: string, fn: () => unknown): void {
    const t = Date.now();
    fn();
    assert.ok(Date.now() - t < 5000, `${name} took ${Date.now() - t} ms`);
}
const flood = (unit: string, kb = 400) => unit.repeat(Math.ceil(kb * 1024 / unit.length));

test('F-18: a page or document of unclosed tags is read in one pass', () => {
    for (const unit of ['<script>', '<tr>', '<h1>', '<a ', '<!--', '<']) {
        quick(`html ${unit}`, () => htmlToText(flood(unit)));
    }
    for (const unit of ['<w:p>', '<w:tbl>', '<w:t>', '<w:p ']) { quick(`docx ${unit}`, () => docxXmlToText(flood(unit))); }
    for (const unit of ['<mxCell>', '<mxCell ', '<diagram>']) { quick(`draw.io ${unit}`, () => parseDrawio(`<mxfile>${flood(unit)}`)); }
    // Ordinary markup reads as before.
    assert.equal(htmlToText('<h1>Title</h1><script>x()</script><p>One <b>two</b></p>').replace(/\s+/g, ' ').trim(), '# Title One two');
    assert.match(docxXmlToText('<w:p><w:r><w:t>Hello</w:t></w:r></w:p>'), /Hello/);
});

test('F-18: protecting a text with a very long line or run of blanks stays fast, and still protects', () => {
    for (const [before, unit, after] of [
        ['', '-', ''], ['', '%+', ''], ['', '\n', 'y'], ['Author: ', ' ', 'y'], ['Author: ', '(', ''], ['Author: ', '<', ''], ['Author: x', ' ', 'y'], ['', "'A", ''],
        ['{"password": "', 'x@', '"}'], ['', 'Server=', '<'], ['account ', ' ', 'y'], ['| Name | ', '*_', 'y |'], ['', '§', 'y'],
        ['', `a${' '.repeat(150)}=${' '.repeat(150)}b${' '.repeat(150)}|\n`, ''],
    ]) {
        quick(`redactor ${JSON.stringify(before + unit)}`, () => protectText(before + flood(unit, 200) + after));
    }
    for (const unit of ['![', '![](', '# a #', '#']) { quick(`sections ${unit}`, () => splitSections([{ name: 'a.md', role: 'lld', text: `# ${flood(unit)}` } as any])); }
    assert.deepEqual(splitSections([{ name: 'a.md', role: 'lld', text: '# Flow ##\n![The map](map.png) and ![](b.png) and ![x]()' } as any]).map(s => [s.path, s.images]), [['Flow', ['The map — map.png', '(no caption) — b.png']]]);
    const red = protectText(`Author: Jane Doe (Contractor)${' '.repeat(5000)}\nServer=db1.acme.corp;User ID=svc-orders;Password=Summer2024!;`).text;
    for (const secret of ['Jane Doe', 'db1.acme', 'svc-orders', 'Summer2024!']) { assert.ok(!red.includes(secret), `${secret} is protected in ${red.replace(/\s+/g, ' ')}`); }
});

test('F-19: a compressed diagram that unpacks to hundreds of MB is not unpacked', () => {
    const bomb = deflateRawSync(Buffer.alloc(100 * 1024 * 1024, 0x61), { level: 9 });
    assert.ok(bomb.length < 200 * 1024);
    assert.throws(() => inflateCapped(bomb, 'raw'));
    assert.doesNotThrow(() => parseDrawio(`<mxfile><diagram name="P">${bomb.toString('base64')}</diagram></mxfile>`));
    assert.equal(Buffer.from(inflateCapped(deflateRawSync(Buffer.from('hello')), 'raw')).toString(), 'hello');
});

test('F-20: a cell far outside the sheet does not fill memory with empty columns', () => {
    const sheet = (cells: string) => zipSync({
        'xl/workbook.xml': enc('<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        'xl/_rels/workbook.xml.rels': enc('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/worksheets/sheet1.xml': enc(`<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`),
    });
    quick('xlsx', () => assert.ok(readXlsx(sheet('<c r="A1"><v>7</v></c><c r="ZZZZZZZ1"><v>8</v></c>')).length < 100_000));
    assert.match(readXlsx(sheet('<c r="A1"><v>7</v></c><c r="C1"><v>8</v></c>')), /7.*8/);
});

test('F-21: a skills archive that unpacks past the limit is refused', () => {
    const tgz = writeTarGz([{ path: 'a/big.txt', data: new Uint8Array(2 * 1024 * 1024) }]);
    assert.throws(() => readTar(tgz, 1024 * 1024));
    assert.equal(readTar(tgz)[0].data.length, 2 * 1024 * 1024);
});

test('F-22: hub settings cannot step out of the repository path of a request', () => {
    const token = async () => 't';
    for (const bad of [{ repository: 'org/..' }, { repository: '../skills' }, { branch: '../../x' }, { dataBranch: 'a/..' }, { path: 'a/../../b' }]) {
        assert.throws(() => new GitHubHub({ repository: 'org/skills', token, ...bad }), /cannot contain/, JSON.stringify(bad));
    }
    assert.doesNotThrow(() => new GitHubHub({ repository: 'org/my.skills', path: 'products/skills', branch: 'release/1.0', token }));
});

test('F-23: a guideline file that links to a place outside the workspace is not read', t => {
    const ws = tmp('sec-guide-');
    const outside = tmp('sec-guide-out-');
    const before = __test.workspaceRoot;
    const svc = new GuidelinesService({ secrets: { onDidChange: () => ({ dispose() { /* */ } }) }, globalState: { get: (_k: string, d?: unknown) => d, update: async () => undefined, keys: () => [] }, workspaceState: { get: (_k: string, d?: unknown) => d, update: async () => undefined, keys: () => [] }, storageUri: undefined } as any, { onChange: () => undefined, log: () => undefined });
    try {
        fs.writeFileSync(path.join(outside, 'private.md'), 'private');
        fs.writeFileSync(path.join(ws, 'naming.md'), 'Use wf- prefixes.');
        __test.workspaceRoot = ws;
        assert.match((svc as any).readWorkspaceFile('naming.md'), /wf- prefixes/);
        assert.throws(() => (svc as any).readWorkspaceFile('../private.md'), /inside the workspace/);
        try { fs.symlinkSync(path.join(outside, 'private.md'), path.join(ws, 'link.md')); } catch { t.skip('links cannot be made here'); return; }
        assert.throws(() => (svc as any).readWorkspaceFile('link.md'), /outside the workspace/);
    } finally {
        __test.workspaceRoot = before;
        svc.dispose();
        fs.rmSync(ws, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
    }
});
