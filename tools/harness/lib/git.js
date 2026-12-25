'use strict';
/** The git commands the harness needs. None of them changes the index or the files of the checkout a person works in. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

function git(cwd, args, opts = {}) {
    try {
        return execFileSync('git', args, { cwd, env: { ...process.env, ...opts.env }, input: opts.input ?? '', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString().replace(/\n$/, '');
    } catch (e) {
        throw new Error(`git ${args[0]}: ${String(e.stderr ?? '').trim().split('\n')[0] || e.message}`);
    }
}
const list = out => out.split('\0').filter(Boolean);
/** True when the command succeeds. */
const works = (cwd, args) => { try { git(cwd, args); return true; } catch { return false; } };

let seq = 0;
/** Runs `fn` with an index of its own, so that the one of the checkout stays as it is. */
function withIndex(fn) {
    const index = path.join(os.tmpdir(), `harness-${process.pid}-${Date.now()}-${seq++}.index`);
    try { return fn({ GIT_INDEX_FILE: index }); } finally { for (const f of [index, `${index}.lock`]) { fs.rmSync(f, { force: true }); } }
}

/** Never part of a change: links to installed packages, and the harness's own folder. */
const OURS = /(?:^|\/)node_modules(?:\/|$)|^\.harness\//;

/** The files of a checkout as they are now, as a git tree id: tracked and new ones, ignored ones left out. */
function snapshot(tree) {
    return withIndex(env => {
        git(tree, ['read-tree', 'HEAD'], { env });
        const files = list(git(tree, ['ls-files', '-z', '--modified', '--deleted', '--others', '--exclude-standard'], { env })).filter(f => !OURS.test(f));
        if (files.length) { git(tree, ['update-index', '--add', '--remove', '-z', '--stdin'], { env, input: `${[...new Set(files)].join('\0')}\0` }); }
        return git(tree, ['write-tree'], { env });
    });
}

/** What is different between two commits or trees: [{ status: 'A' | 'M' | 'D', file }]. */
function changes(repo, from, to) {
    const parts = list(git(repo, ['diff', '--name-status', '--no-renames', '-z', from, to]));
    const out = [];
    for (let i = 0; i + 1 < parts.length; i += 2) { out.push({ status: parts[i][0], file: parts[i + 1] }); }
    return out;
}

const patch = (repo, from, to) => git(repo, ['diff', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', from, to]);

/** The lines a patch adds: [{ file, line, text }]. */
function addedLines(text) {
    const out = [];
    let file = '';
    let line = 0;
    // Lines of the hunk still to come: inside one, "+++ x" is an added line "++ x" and not the name of a file.
    let before = 0;
    let after = 0;
    for (const l of text.split('\n')) {
        if (before > 0 || after > 0) {
            if (l.startsWith('+')) { out.push({ file, line: line++, text: l.slice(1) }); after--; } else if (l.startsWith('-')) { before--; } else if (!l.startsWith('\\')) { line++; before--; after--; }
            continue;
        }
        const at = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
        if (at) { before = Number(at[1] ?? 1); line = Number(at[2]); after = Number(at[3] ?? 1); } else if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); }
    }
    return out;
}

/** The text of a file at a commit or tree; undefined when it is not there. */
function show(repo, ref, file) {
    try { return execFileSync('git', ['show', `${ref}:${file}`], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }).toString(); } catch { return undefined; }
}

/** Writes a folder as it is at a commit into `dest`. */
function extract(repo, ref, folder, dest) {
    if (ref.startsWith('-')) { throw new Error(`Not a git ref: ${ref}`); }
    withIndex(env => {
        git(repo, ['read-tree', `${ref}:${folder}`], { env });
        git(repo, ['checkout-index', '--all', '--force', `--prefix=${dest}${path.sep}`], { env });
    });
}

/** A second checkout: on a new branch, or without one. */
function addWorktree(repo, dir, ref, branch) {
    git(repo, ['worktree', 'add', '--quiet', ...(branch ? ['-b', branch] : ['--detach']), dir, ref]);
}

/** Links inside a checkout go first: removing it must never follow one into the packages it points to. */
function unlinkAll(dir, depth = 3) {
    for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
        const p = path.join(dir, e.name);
        if (e.isSymbolicLink()) { if (e.name === 'node_modules') { fs.unlinkSync(p); } } else if (e.isDirectory() && depth > 1 && e.name !== '.git') { unlinkAll(p, depth - 1); }
    }
}

/** Removes a checkout that addWorktree made, with everything in it. */
function removeWorktree(repo, dir) {
    unlinkAll(dir);
    if (fs.existsSync(dir)) {
        // git does not know a checkout whose creation was interrupted: then the folder is all there is.
        if (!works(repo, ['worktree', 'remove', '--force', dir])) { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    git(repo, ['worktree', 'prune']);
}

module.exports = { git, works, snapshot, changes, patch, addedLines, show, extract, addWorktree, removeWorktree };
