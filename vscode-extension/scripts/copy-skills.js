/**
 * Bundles a fallback copy of the governed skills into the extension (./skills), used only when
 * the workspace has no skills folder of its own (.github/skills etc. always win).
 * Copies ../integration-skills/skills without evals/ (project repos never get evals either).
 * Also writes ./hub-seed: what "Create Skills Hub in Folder…" needs on top of the skills to run the
 * learning loop — per-skill evals, the central evals/ (golden cases, baselines), VERSION,
 * CHANGELOG.md and docs/governance/AUDIT-LOG.md.
 *   node scripts/copy-skills.js [sourceDir]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const src = path.resolve(process.argv[2] || path.join(root, '..', 'integration-skills', 'skills'));
const dest = path.join(root, 'skills');

if (!fs.existsSync(path.join(src, 'logicapps-catalog', 'assets', 'index.json'))) {
    if (fs.existsSync(path.join(dest, 'logicapps-catalog', 'assets', 'index.json'))) {
        console.warn(`[copy-skills] ${src} is not a skills folder — keeping the existing bundled copy.`);
        process.exit(0);
    }
    console.error(`[copy-skills] ${src} is not a skills folder (logicapps-catalog/assets/index.json missing).`);
    process.exit(1);
}

const SKIP_DIRS = new Set(['evals', 'node_modules', '.git']);
let files = 0;
function copy(from, to) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) { continue; }
        const a = path.join(from, entry.name);
        const b = path.join(to, entry.name);
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) { copy(a, b); }
        } else if (entry.isFile()) {
            fs.copyFileSync(a, b);
            files++;
        }
    }
}

fs.rmSync(dest, { recursive: true, force: true });
copy(src, dest);
// ── hub seed (evals + repo metadata of the central skills repo) ──
const repo = path.dirname(src);
const seed = path.join(root, 'hub-seed');
fs.rmSync(seed, { recursive: true, force: true });
let seedFiles = 0;
function copyAll(from, to, skip = () => false) {
    if (!fs.existsSync(from)) { return; }
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || skip(entry.name)) { continue; }
        const a = path.join(from, entry.name);
        const b = path.join(to, entry.name);
        if (entry.isDirectory()) { copyAll(a, b, skip); } else if (entry.isFile()) { fs.copyFileSync(a, b); seedFiles++; }
    }
}
for (const name of fs.readdirSync(src)) {
    copyAll(path.join(src, name, 'evals'), path.join(seed, 'skill-evals', name));
}
copyAll(path.join(repo, 'evals'), path.join(seed, 'evals'), n => n === 'results');
copyAll(path.join(repo, 'tests', 'validator'), path.join(seed, 'tests', 'validator'));
for (const f of ['VERSION', 'CHANGELOG.md', path.join('docs', 'governance', 'AUDIT-LOG.md')]) {
    if (fs.existsSync(path.join(repo, f))) { fs.mkdirSync(path.dirname(path.join(seed, f)), { recursive: true }); fs.copyFileSync(path.join(repo, f), path.join(seed, f)); seedFiles++; }
}
console.log(`[copy-skills] hub seed: ${seedFiles} files (evals, VERSION, CHANGELOG, AUDIT-LOG) → hub-seed/`);

const version = JSON.parse(fs.readFileSync(path.join(dest, 'logicapps-catalog', 'assets', 'index.json'), 'utf8').replace(/^﻿/, '')).skillsVersion;
console.log(`[copy-skills] bundled skills ${version}: ${files} files from ${path.relative(root, src)} → skills/`);
