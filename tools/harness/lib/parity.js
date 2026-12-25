'use strict';
/**
 * The two builders share their learning code: every file named here is the same in both, so that a fix reaches both.
 * What is really different between the products is in src/learning/domain.ts, with the same exports on both sides.
 */
const fs = require('fs');
const path = require('path');
const { git } = require('./git');
const { PRODUCTS, ALL, product } = require('./products');

const FOLDERS = [{ dir: 'src/learning', except: ['domain.ts'] }];
const FILES = [
    'src/learningService.ts', 'src/shared/learningBlocks.ts', 'webview-ui-src/src/components/Learning.tsx', 'scripts/skills-harness.js',
    'test/harnessCli.test.ts', 'test/learningGuards.test.ts', 'test/learningLoop.test.ts', 'test/learningPolicy.test.ts', 'test/promptBudget.test.ts',
];
const DOMAIN = 'src/learning/domain.ts';

const read = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : undefined);
const exportsOf = text => [...(text ?? '').matchAll(/^export (?:async )?(?:const|function|class|interface|type|enum) (\w+)/gm)].map(m => m[1]).sort();

/** Files that have to be the same, relative to an extension. */
function sharedFiles(root) {
    const out = new Set(FILES);
    for (const { dir, except } of FOLDERS) {
        for (const p of ALL) {
            const d = path.join(root, p.ext, dir);
            for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) { if (f.endsWith('.ts') && !except.includes(f)) { out.add(`${dir}/${f}`); } }
        }
    }
    return [...out].sort();
}

/** What is not the same: { checked, files: [{ file, text, missing? }], other: [text] }. */
function parity(root) {
    const [a, b] = ALL;
    const shared = sharedFiles(root);
    const files = [];
    for (const file of shared) {
        const x = read(path.join(root, a.ext, file));
        const y = read(path.join(root, b.ext, file));
        if (x === y) { continue; }
        const missing = x === undefined ? a : y === undefined ? b : undefined;
        files.push({ file, missing: missing?.id, text: missing ? `${file}: only in ${(missing === a ? b : a).ext}` : `${file}: not the same in both extensions` });
    }
    const other = [];
    const [ea, eb] = ALL.map(p => exportsOf(read(path.join(root, p.ext, DOMAIN))));
    for (const [have, lack, where] of [[ea, eb, b], [eb, ea, a]]) {
        const gone = have.filter(n => !lack.includes(n));
        if (gone.length) { other.push(`${where.ext}/${DOMAIN} does not export ${gone.join(', ')}`); }
    }
    for (const f of ['package.json', 'webview-ui-src/package.json']) {
        const [pa, pb] = ALL.map(p => JSON.parse(read(path.join(root, p.ext, f)) ?? '{}'));
        for (const k of ['dependencies', 'devDependencies']) {
            const names = [...new Set([...Object.keys(pa[k] ?? {}), ...Object.keys(pb[k] ?? {})])].filter(n => pa[k]?.[n] !== pb[k]?.[n]);
            if (names.length) { other.push(`${f}: ${k} differ (${names.join(', ')})`); }
        }
    }
    return { checked: shared.length, files, other };
}

/**
 * Copies one side over the other. The side is the one that changed since the last commit; when both did, or neither,
 * the person names it (`from`). A file whose only change is on the other side is not overwritten.
 */
function align(root, from) {
    const src = from ? product(from) : undefined;
    const drift = parity(root).files;
    const changed = new Set(git(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...ALL.map(p => p.ext)]).split('\0').map(x => x.slice(3)).filter(Boolean));
    const done = [];
    const open = [];
    for (const { file, missing } of drift) {
        const dirty = ALL.filter(p => changed.has(`${p.ext}/${file}`));
        const use = src ?? (dirty.length === 1 ? dirty[0] : undefined);
        if (!use) { open.push(`${file}: ${dirty.length ? 'changed in both extensions' : 'both sides are committed'} — name the side to copy: --from ${ALL.map(p => p.id).join(' | ')}`); continue; }
        const to = use === PRODUCTS.adf ? PRODUCTS.logicapps : PRODUCTS.adf;
        if (missing === use.id) { open.push(`${file}: only in ${to.ext} — copy it with --from ${to.id}, or delete it`); continue; }
        if (dirty.length === 1 && dirty[0] === to) { open.push(`${file}: the change is in ${to.ext} and would be lost — use --from ${to.id}`); continue; }
        const target = path.join(root, to.ext, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(root, use.ext, file), target);
        done.push(`${file}: ${use.ext} → ${to.ext}`);
    }
    return { done, open };
}

module.exports = { parity, align, sharedFiles };
