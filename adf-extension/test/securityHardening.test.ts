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
 */
import { test } from 'node:test';
import { zipSync } from 'fflate';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SKILLS_DIR, stubFetch, json, writeTarGz } from './helpers';
import { GitHubHub } from '../src/learning/hub';
import { readTar } from '../src/learning/tar';
import { listFiles, safeJoin } from '../src/learning/fsutil';
import { planPaths, writeProject, writeReport, assertInsideWorkspace } from '../src/builder/projectWriter';
import { emptyWorkflow } from '../src/builder/workflowModel';
import { fetchGuideline, resolveGuideline, isBlockedGuidelineHost } from '../src/docs/guidelines';
import { safeUnzip, ZipLimitError, MAX_ZIP_ENTRIES } from '../src/docs/safeUnzip';
import { readDocx } from '../src/docs/officeReader';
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
