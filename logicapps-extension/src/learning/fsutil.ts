/**
 * File helpers for the learning loop: normalised hashing (same as tools/build/New-SkillsManifest.ps1),
 * ordinal file listing, tree copies, atomic writes and JSON writes that keep a file's existing indent.
 * Pure Node — no `vscode` import.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';

/** OS junk that is never part of the governed skills. */
export const JUNK_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

export function sha256(data: string | Buffer): string {
    return createHash('sha256').update(data).digest('hex');
}

/** SHA-256 of a text with CRLF normalised to LF (the manifest / integrity hash). */
export function normHashText(text: string): string {
    return sha256(Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8'));
}

const hashCache = new Map<string, { sig: string; hash: string }>();

/** Normalised hash of a file, cached by path + size + mtime (tree diffs hash the same files repeatedly). */
export function normHashFile(file: string): string {
    const st = fs.statSync(file);
    const sig = `${st.size}:${st.mtimeMs}`;
    const hit = hashCache.get(file);
    if (hit && hit.sig === sig) { return hit.hash; }
    const hash = normHashText(fs.readFileSync(file).toString('utf8'));
    if (hashCache.size > 20_000) { hashCache.clear(); }
    hashCache.set(file, { sig, hash });
    return hash;
}

/** Uncached hash — for integrity checks, where a reset mtime must not hide an edit. */
export function normHashFileFresh(file: string): string {
    return normHashText(fs.readFileSync(file).toString('utf8'));
}

/** Lets the event loop run between heavy synchronous steps (keeps the extension host responsive). */
export const tick = () => new Promise<void>(r => setImmediate(r));

/** Ordinal (code unit) comparison — [StringComparer]::Ordinal and Python's default sort. */
export function ordinal(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Every file under `root` as posix paths relative to `base` (default: root), sorted ordinally. */
export function listFiles(root: string, opts: { base?: string; skip?: (rel: string) => boolean } = {}): string[] {
    const base = opts.base ?? root;
    const out: string[] = [];
    const walk = (dir: string) => {
        let names: string[];
        try { names = fs.readdirSync(dir); } catch { return; }
        for (const n of names) {
            if (JUNK_FILES.has(n)) { continue; }
            const p = path.join(dir, n);
            const rel = path.relative(base, p).split(path.sep).join('/');
            let st: fs.Stats;
            try { st = fs.lstatSync(p); } catch { continue; }
            if (st.isSymbolicLink()) { continue; }
            if (st.isDirectory()) {
                if (opts.skip?.(rel + '/')) { continue; }
                walk(p);
            } else if (st.isFile() && !opts.skip?.(rel)) {
                out.push(rel);
            }
        }
    };
    walk(root);
    return out.sort(ordinal);
}

/** Windows device names: a "file" with one of these names opens the device, whatever the folder. */
const WIN_DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/**
 * `root` joined with a posix relative path that came from untrusted data (archive entries, hub
 * records) — or undefined when the path could leave `root` or means something else on Windows:
 * empty / `.` / `..` segments, a leading `/`, backslashes (path.join treats `\` as a separator on
 * Windows, so `a/..\..\x` escapes), `:` (drive letters, NTFS alternate streams), control characters,
 * trailing dots or spaces (Windows strips them, so `.. ` becomes `..`) and device names.
 */
export function safeJoin(root: string, rel: string): string | undefined {
    if (typeof rel !== 'string' || !rel || rel.length > 1024) { return undefined; }
    const segs = rel.split('/');
    for (const s of segs) {
        if (!s || s === '.' || s === '..' || /[\\:\u0000-\u001f\u007f]/.test(s) || /[. ]$/.test(s) || WIN_DEVICE.test(s)) { return undefined; }
    }
    const base = path.resolve(root);
    const abs = path.resolve(base, ...segs);
    const inside = path.relative(base, abs);
    if (!inside || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) { return undefined; }
    return abs;
}

/** Copies files (posix rel paths) from one root to another; creates folders; returns the count. */
export function copyFiles(srcRoot: string, destRoot: string, rels: string[]): number {
    for (const rel of rels) {
        const to = path.join(destRoot, ...rel.split('/'));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(srcRoot, ...rel.split('/')), to);
        try { fs.chmodSync(to, 0o644); } catch { /* best effort */ }
    }
    return rels.length;
}

/** copyFiles that yields to the event loop every `chunk` files. */
export async function copyFilesAsync(srcRoot: string, destRoot: string, rels: string[], chunk = 60): Promise<number> {
    for (let i = 0; i < rels.length; i += chunk) {
        copyFiles(srcRoot, destRoot, rels.slice(i, i + chunk));
        await new Promise<void>(r => setImmediate(r));
    }
    return rels.length;
}

export async function copyTreeAsync(src: string, dest: string, skip?: (rel: string) => boolean): Promise<number> {
    if (!fs.existsSync(src)) { return 0; }
    return copyFilesAsync(src, dest, listFiles(src, { skip }));
}

export function copyTree(src: string, dest: string, skip?: (rel: string) => boolean): number {
    if (!fs.existsSync(src)) { return 0; }
    return copyFiles(src, dest, listFiles(src, { skip }));
}

// ── write journal (undo for a working copy without copying the tree) ───────

interface Journal { root: string; entries: Map<string, Buffer | null> }
const journals: Journal[] = [];

function journalRecord(file: string): void {
    const abs = path.resolve(file);
    for (const j of journals) {
        if (!abs.startsWith(j.root + path.sep) || j.entries.has(abs)) { continue; }
        j.entries.set(abs, fs.existsSync(abs) ? fs.readFileSync(abs) : null);
    }
}

export interface JournalHandle {
    /** Repo-relative (posix) files whose content differs from when the journal opened. */
    changed(): string[];
    /** Restores every journaled file and closes the journal. */
    rollback(): void;
    close(): void;
}

/** Records the original content of every file written / removed under `root` until closed. */
export function openJournal(root: string): JournalHandle {
    const j: Journal = { root: path.resolve(root), entries: new Map() };
    journals.push(j);
    const close = () => { const i = journals.indexOf(j); if (i >= 0) { journals.splice(i, 1); } };
    return {
        changed: () => [...j.entries.entries()].filter(([abs, before]) => {
            const now = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
            return before === null ? now !== null : now === null || !now.equals(before);
        }).map(([abs]) => path.relative(j.root, abs).split(path.sep).join('/')).sort(ordinal),
        rollback: () => {
            close();
            for (const [abs, before] of j.entries) {
                if (before === null) { removeFile(abs); } else { writeFileAtomic(abs, before); }
            }
        },
        close,
    };
}

export function removeFile(file: string): void {
    journalRecord(file);
    try { fs.chmodSync(file, 0o644); } catch { /* */ }
    fs.rmSync(file, { force: true });
}

/** Writes via a temp file + rename so readers never see half a file. */
export function writeFileAtomic(file: string, content: string | Buffer): void {
    journalRecord(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`;
    fs.writeFileSync(tmp, content);
    try { fs.chmodSync(file, 0o644); } catch { /* new file */ }
    fs.renameSync(tmp, file);
}

export function readText(file: string): string {
    return fs.readFileSync(file, 'utf8');
}

export function readJson<T = unknown>(file: string): T {
    return JSON.parse(readText(file).replace(/^﻿/, '')) as T;
}

export function tryReadJson<T = unknown>(file: string): T | undefined {
    try { return readJson<T>(file); } catch { return undefined; }
}

/** The indent unit a JSON text uses (first indented key), default 2 spaces. */
export function detectIndent(text: string | undefined): string {
    const m = text ? /\n([ \t]+)"/.exec(text) : null;
    return m ? m[1] : '  ';
}

/** JSON text in the style of `original` (indent, BOM, trailing newline). */
export function stringifyLike(original: string | undefined, value: unknown): string {
    const bom = original?.startsWith('﻿') ? '﻿' : '';
    const eol = original && !original.endsWith('\n') ? '' : '\n';
    return bom + JSON.stringify(value, null, detectIndent(original)) + eol;
}

export function rmrf(p: string): void {
    try { makeWritable(p); } catch { /* ignore */ }
    fs.rmSync(p, { recursive: true, force: true });
}

/** Marks every file read-only (the managed skills cache: users cannot edit it in place). */
export function makeReadOnly(root: string): void {
    for (const rel of listFiles(root)) {
        try { fs.chmodSync(path.join(root, ...rel.split('/')), 0o444); } catch { /* best effort */ }
    }
}

export function makeWritable(root: string): void {
    if (!fs.existsSync(root)) { return; }
    if (fs.statSync(root).isFile()) { fs.chmodSync(root, 0o644); return; }
    for (const rel of listFiles(root)) {
        try { fs.chmodSync(path.join(root, ...rel.split('/')), 0o644); } catch { /* best effort */ }
    }
}

export function mkTemp(prefix: string): string {
    const os = require('os') as typeof import('os');
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Converts a glob (`**`, `*`, `?`, `[..]`) over posix paths to a RegExp, like Python glob(recursive=True). */
export function globToRegExp(pattern: string): RegExp {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
        const c = pattern[i];
        if (c === '*') {
            if (pattern[i + 1] === '*') {
                const slash = pattern[i + 2] === '/';
                re += slash ? '(?:[^/.][^/]*/)*' : '(?:[^/.][^/]*(?:/[^/.][^/]*)*)?';
                i += slash ? 2 : 1;
            } else {
                // Python glob: '*' does not match a leading dot.
                const atStart = i === 0 || pattern[i - 1] === '/';
                re += atStart ? '(?:[^/.][^/]*)?' : '[^/]*';
            }
        } else if (c === '?') {
            re += '[^/]';
        } else if (c === '[') {
            const end = pattern.indexOf(']', i + 1);
            if (end < 0) { re += '\\['; continue; }
            let cls = pattern.slice(i + 1, end);
            if (cls.startsWith('!')) { cls = '^' + cls.slice(1); }
            re += `[${cls.replace(/\\/g, '\\\\')}]`;
            i = end;
        } else {
            re += c.replace(/[.+^${}()|\\]/g, '\\$&');
        }
    }
    return new RegExp(`^${re}$`);
}

/** fnmatch.fnmatchcase for one segment (no path separators involved). */
export function fnmatchCase(name: string, pattern: string): boolean {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
        const c = pattern[i];
        if (c === '*') { re += '.*'; }
        else if (c === '?') { re += '.'; }
        else if (c === '[') {
            const end = pattern.indexOf(']', i + 1);
            if (end < 0) { re += '\\['; continue; }
            let cls = pattern.slice(i + 1, end);
            if (cls.startsWith('!')) { cls = '^' + cls.slice(1); }
            re += `[${cls.replace(/\\/g, '\\\\')}]`;
            i = end;
        } else { re += c.replace(/[.+^${}()|\\/]/g, '\\$&'); }
    }
    return new RegExp(`^${re}$`, 's').test(name);
}
