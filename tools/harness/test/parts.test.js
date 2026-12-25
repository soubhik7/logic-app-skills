'use strict';
/** The parts of the harness: git without side effects, parity, the rules on a change, reports and texts. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, put, get, git } = require('./repo');
const G = require('../lib/git');
const A = require('../lib/acceptance');
const { parity, align } = require('../lib/parity');
const { readTap, install, ALL, HOME } = require('../lib/products');
const { taskText, LIMIT } = require('../lib/task');
const { usageIn, atRoot } = require('../lib/improve');
const { product } = require('../lib/products');
const { accepted } = require('../cli');

test('a snapshot sees new, changed and deleted files, and leaves the index as it is', () => {
    const s = setup();
    try {
        put(s.root, 'staged.txt', 'a');
        git(s.root, 'add', 'staged.txt');
        put(s.root, 'logicapps-extension/src/new.ts', 'line one\nline two\n');
        fs.rmSync(path.join(s.root, 'adf-extension/src/golden.ts'));
        put(s.root, '.harness/x/state.json', '{}');
        const index = git(s.root, 'diff', '--cached', '--name-only');
        const snap = G.snapshot(s.root);
        assert.equal(git(s.root, 'diff', '--cached', '--name-only'), index);
        assert.deepEqual(G.changes(s.root, 'HEAD', snap), [{ status: 'D', file: 'adf-extension/src/golden.ts' }, { status: 'A', file: 'logicapps-extension/src/new.ts' }, { status: 'A', file: 'staged.txt' }]);
        assert.deepEqual(G.addedLines(G.patch(s.root, 'HEAD', snap)).filter(l => l.file.endsWith('new.ts')), [{ file: 'logicapps-extension/src/new.ts', line: 1, text: 'line one' }, { file: 'logicapps-extension/src/new.ts', line: 2, text: 'line two' }]);
        assert.equal(G.snapshot(s.root), snap, 'the same files give the same id');
        fs.symlinkSync(require('os').tmpdir(), path.join(s.root, 'logicapps-extension', 'node_modules'), 'junction');
        assert.equal(G.snapshot(s.root), snap, 'a link to installed packages is not part of a change');
        assert.throws(() => G.extract(s.root, '--output=x', 'tools', '/nowhere'), /Not a git ref/);
    } finally { s.end(); }
});

test('parity names what differs, copies the side that changed, and never overwrites the only change', () => {
    const s = setup();
    try {
        const start = parity(s.root);
        assert.deepEqual([start.files, start.other], [[], []]);
        assert.ok(start.checked >= 10);
        const f = 'src/learning/shared.ts';
        put(s.root, `adf-extension/${f}`, 'export const shared = 2;\n');
        put(s.root, 'logicapps-extension/src/learning/extra.ts', 'export {};\n');
        put(s.root, 'adf-extension/src/learning/domain.ts', 'export const OTHER = 1;\n');
        put(s.root, 'adf-extension/package.json', { dependencies: { zip: '2' } });
        const r = parity(s.root);
        assert.deepEqual(r.files.map(x => x.text), ['src/learning/extra.ts: only in logicapps-extension', `${f}: not the same in both extensions`]);
        assert.deepEqual(r.other, ['adf-extension/src/learning/domain.ts does not export NAME', 'logicapps-extension/src/learning/domain.ts does not export OTHER', 'package.json: dependencies differ (zip)']);

        // The change is in adf: copying logicapps over it would lose it.
        assert.match(align(s.root, 'logicapps').open.join('\n'), /shared\.ts: the change is in adf-extension and would be lost — use --from adf/);
        assert.equal(get(s.root, `logicapps-extension/${f}`), 'export const shared = 1;\n');
        assert.deepEqual(align(s.root).done, [`${f}: adf-extension → logicapps-extension`]);
        assert.deepEqual(parity(s.root).files, []);

        put(s.root, `adf-extension/${f}`, '3');
        assert.match(align(s.root).open[0], /changed in both extensions — name the side to copy/);
        assert.equal(align(s.root, 'adf').done.length, 1);
    } finally { s.end(); }
});

test('every product has its two folders, called after it, and what people type or click leads to files that exist', () => {
    const there = (...p) => fs.existsSync(path.join(HOME, ...p));
    for (const p of ALL) {
        assert.deepEqual([p.ext, p.skills], [`${p.id}-extension`, `${p.id}-skills`]);
        assert.ok(there(p.ext, 'package.json') && there(p.skills, 'skills'), p.id);
    }
    assert.deepEqual([install(), install('webview')], ['npm --prefix logicapps-extension ci', 'npm --prefix logicapps-extension/webview-ui-src ci']);
    const lost = [];
    // The dated reviews under docs/security describe the repository as it was on their day.
    for (const file of G.git(HOME, ['ls-files', '--', 'README.md', 'docs/*.md', 'logicapps-*/README.md', 'adf-*/README.md', '.claude', '.github']).split('\n').filter(f => f && !f.startsWith('docs/security/') && there(f))) {
        const text = get(HOME, file);
        for (const [, dir] of text.matchAll(/npm --prefix ([\w./-]+)/g)) { if (!there(dir, 'package.json')) { lost.push(`${file}: npm --prefix ${dir}`); } }
        for (const [script] of file.startsWith('.claude/') ? text.matchAll(/[\w./-]+\/[\w-]+\.ps1/g) : []) { if (!there(script)) { lost.push(`${file}: ${script}`); } }
        for (const [, to] of file.endsWith('.md') ? text.matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)/g) : []) { if (!there(path.dirname(file), decodeURIComponent(to))) { lost.push(`${file}: ${to}`); } }
    }
    assert.deepEqual(lost, []);
});

test('the two extensions of this repository are in parity', () => {
    const r = parity(HOME);
    assert.deepEqual([...r.files.map(f => f.text), ...r.other], []);
    assert.ok(r.checked > 30);
});

test('every file that judges a change, or protects data, exists and is out of reach', () => {
    const src = path.join(HOME, 'logicapps-extension', 'src');
    const files = fs.readdirSync(src, { recursive: true }).map(f => `logicapps-extension/src/${String(f).split(path.sep).join('/')}`).filter(f => f.endsWith('.ts'));
    const refused = files.filter(file => A.scopeProblems('code', [{ file, status: 'M' }]).length);
    for (const f of ['learning/gate', 'learning/goldenRebuild', 'learning/promptBudget', 'learning/sanitize', 'learning/judge', 'security/protect', 'docs/redactLld', 'skills/secureCache']) { assert.ok(refused.includes(`logicapps-extension/src/${f}.ts`), f); }
    assert.ok(!refused.includes('logicapps-extension/src/builder/factCheck.ts'));
    assert.ok(refused.length < files.length / 3, 'most of the code can be improved');
    assert.deepEqual(A.scopeProblems('code', [{ file: 'logicapps-extension/test/x.test.ts' }, { file: 'adf-extension/CHANGELOG.md' }]), []);
    assert.equal(A.scopeProblems('code', [{ file: '.github/workflows/harness.yml' }, { file: 'logicapps-extension/package-lock.json' }, { file: 'logicapps-extension/test/run.js' }]).length, 3);
    assert.deepEqual(A.scopeProblems('skills', [{ file: 'logicapps-skills/skills/demo/SKILL.md' }, { file: 'logicapps-skills/skills-manifest.json' }]), []);
});

test('added lines: secrets and people are found, fictitious ones are fine', () => {
    const bad = text => A.secretProblems([{ file: 'f', line: 1, text }]).length > 0;
    const j = (...p) => p.join('');
    for (const t of [j('-----BEGIN RSA PRIVATE', ' KEY-----'), j('https://x/?a=1&', 'sig=', 'a1'.repeat(15)), j('gh', 'p_', 'a1B2'.repeat(9)), j('"client', '_secret": "', 'abcdefgh1234"'), j('/Us', 'ers/jane/project'), 'write to jane@real-partner.org']) { assert.ok(bad(t), t.slice(0, 12)); }
    for (const t of ['jane@example.com', 'ops@contoso.com', "@triggerBody()?['x']", 'const password = vault.get(name)', 'sha256: 0a1b2c3d4e5f60718293a4b5c6d7e8f9', '/home/<user>/x']) { assert.ok(!bad(t), t); }
});

test('added lines are read by the length of a hunk: what looks like a file header stays a line that is checked', () => {
    const s = setup();
    try {
        put(s.root, 'adf-extension/CHANGELOG.md', `-- a heading\n++ b/x sk-${'a'.repeat(24)}\nlast line without an end`);
        const added = G.addedLines(G.patch(s.root, 'HEAD', G.snapshot(s.root)));
        assert.deepEqual(added.map(l => [l.file, l.line]), [1, 2, 3].map(n => ['adf-extension/CHANGELOG.md', n]));
        assert.deepEqual(A.secretProblems(added), ['adf-extension/CHANGELOG.md:2: looks like an API key']);
    } finally { s.end(); }
});

test('eval files may gain cases and nothing else', () => {
    const a = { v: 1, cases: [{ id: 'a', want: ['x'] }] };
    assert.ok(A.keeps(a, { v: 1, cases: [{ id: 'b' }, { id: 'a', want: ['x', 'y'], note: 'n' }], more: true }));
    for (const b of [{ v: 2, cases: a.cases }, { v: 1, cases: [] }, { v: 1, cases: [{ id: 'a', want: [] }] }, undefined]) { assert.ok(!A.keeps(a, b)); }
});

test('a TAP report: names, the first line of the error and where it is; what is inside a test is not counted', () => {
    const r = readTap(["TAP version 13", "    ok 1 - inner", "ok 1 - outer \\# 2", "not ok 2 - breaks", "  ---", "  error: |-", "    Expected values to be equal:", "    ", "  stack: |-", "    at x (/a/b/some.test.ts:12:3)", "  ...", "ok 3 - later # SKIP", "# tests 3"].join('\n'));
    assert.deepEqual(r, { passed: ['outer # 2'], failed: [{ name: 'breaks', error: 'Expected values to be equal: (some.test.ts:12)' }] });
});

test('the task text stays short, and says what it left out', () => {
    const t = { finding: { area: 'code', title: 'T', next: 'N', evidence: Array.from({ length: 80 }, (_, i) => `line ${i} ${'x'.repeat(400)}`) }, product: 'P', ext: 'logicapps-extension', skills: 's', maxGrowth: 1, protectedSkills: [], where: Array.from({ length: 8 }, () => 'y'.repeat(400)), twins: [], lessons: Array.from({ length: 9 }, () => 'z'.repeat(900)), near: Array.from({ length: 4 }, () => ({ on: '2026-12-25', title: 't'.repeat(200), lesson: 'l'.repeat(900) })), command: 'c' };
    const text = taskText(t);
    assert.ok(text.length <= LIMIT + 100, String(text.length));
    assert.match(text, /… \d+ more, left out here/);
    assert.ok(text.includes('## Check your work'), 'the way to check is never cut off');
});

test('small readers: cost of an agent, commands at the root, reasons', () => {
    assert.equal(usageIn('text\n{"usage":{"input_tokens":10,"cache_read_input_tokens":990,"output_tokens":5}}\n'), '1,005 tokens');
    assert.equal(usageIn('no report'), undefined);
    assert.equal(atRoot('run npm run harness -- golden review x', product('adf')), 'run npm run harness -- adf golden review x');
    assert.equal(atRoot('npm run harness -- parity', product('adf')), 'npm run harness -- parity');
    assert.deepEqual(accepted(['proof=a = b']), { proof: 'a = b' });
    assert.throws(() => accepted(['proof']), /needs a check and a reason/);
});
