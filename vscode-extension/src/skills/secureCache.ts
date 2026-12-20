/**
 * Encryption at rest for every on-disk skills cache.
 *
 * Nothing readable is kept in the extension's data folder. Skills are decrypted only into a
 * per-session temp working directory (random name under the OS temp dir) that is swept at the next
 * launch and wiped on deactivate; the persistent copies in globalStorage are encrypted blobs
 * (same LSK1 / AES-256-GCM format as the shipped out/skills.pack).
 *
 * This removes the *permanent* plaintext copy. It cannot remove the *momentary* one: the extension
 * must hand real files to the skills loader while it runs, so a readable copy exists in the temp dir
 * during active use (and in memory). Truly unextractable skills require server-side delivery.
 * Keep KEY_PARTS / PACK_SALT in step with scripts/pack-skills.js and src/skills/skillsPack.ts.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const MAGIC = Buffer.from('LSK1');
const IV_LEN = 12;
const TAG_LEN = 16;
const WORK_PREFIX = 'lawb-'; // Logic App Workflow Builder session work dir
const STALE_MS = 24 * 60 * 60 * 1000;

// Key material — kept in parts so the string-array / splitStrings obfuscator passes scatter it
// through the bundle. Must match scripts/pack-skills.js exactly.
const KEY_PARTS = ['la-skills', 'v1', 'bundled', 'at-rest'];
const PACK_SALT = 'logicapp-workflow-builder::skills-pack::salt::v1';

export function packKey(): Buffer {
    return createHash('sha256').update(KEY_PARTS.join(':') + '::' + PACK_SALT).digest(); // 32 bytes
}

// ── crypto: a directory tree <-> one encrypted blob ──────────────────────────

/** Encrypts a directory tree into the LSK1 blob format. */
export function encryptDir(srcDir: string): Buffer {
    const files: Record<string, string> = {};
    (function walk(dir: string): void {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) { walk(abs); }
            else if (e.isFile()) { files[path.relative(srcDir, abs).split(path.sep).join('/')] = fs.readFileSync(abs).toString('base64'); }
        }
    })(srcDir);
    const plain = zlib.gzipSync(Buffer.from(JSON.stringify(files)));
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', packKey(), iv);
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), enc]);
}

/** Decrypts an LSK1 blob into a map of relative path -> file bytes. Throws on a bad key / tampering. */
export function decryptBlob(blob: Buffer): Record<string, Buffer> {
    if (blob.length < MAGIC.length + IV_LEN + TAG_LEN || !blob.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('bad pack');
    }
    let off = MAGIC.length;
    const iv = blob.subarray(off, (off += IV_LEN));
    const tag = blob.subarray(off, (off += TAG_LEN));
    const decipher = createDecipheriv('aes-256-gcm', packKey(), iv);
    decipher.setAuthTag(tag);
    const json = zlib.gunzipSync(Buffer.concat([decipher.update(blob.subarray(off)), decipher.final()])).toString('utf8');
    const files = JSON.parse(json) as Record<string, string>;
    const out: Record<string, Buffer> = {};
    for (const rel of Object.keys(files)) { out[rel] = Buffer.from(files[rel], 'base64'); }
    return out;
}

/** Writes a decrypted blob's files into destDir (which is replaced). Blocks path-escape. */
export function writeFiles(files: Record<string, Buffer>, destDir: string): void {
    fs.rmSync(destDir, { recursive: true, force: true });
    fs.mkdirSync(destDir, { recursive: true });
    const prefix = destDir + path.sep;
    for (const rel of Object.keys(files)) {
        const safe = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
        const abs = path.join(destDir, safe);
        if (abs !== destDir && !abs.startsWith(prefix)) { continue; }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, files[rel]);
    }
}

/** Decrypts an on-disk LSK1 file straight into destDir. */
export function unpackFileToDir(packFile: string, destDir: string): void {
    writeFiles(decryptBlob(fs.readFileSync(packFile)), destDir);
}

// ── the per-session temp work dir ────────────────────────────────────────────

let work: string | undefined;

/** A random temp directory for this process, where caches are decrypted. Created once. */
export function sessionWorkDir(): string {
    if (!work) { work = fs.mkdtempSync(path.join(os.tmpdir(), WORK_PREFIX)); }
    return work;
}

/** Deletes this process's work dir (call on deactivate / dispose). */
export function wipeSessionWork(): void {
    if (work) { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } work = undefined; }
}

/** Removes work dirs left by crashed sessions (older than a day); never touches a live, recent one. */
export function sweepStaleWork(): void {
    const tmp = os.tmpdir();
    let names: string[];
    try { names = fs.readdirSync(tmp); } catch { return; }
    const now = Date.now();
    for (const n of names) {
        if (!n.startsWith(WORK_PREFIX)) { continue; }
        const p = path.join(tmp, n);
        try {
            if (p === work) { continue; }
            if (now - fs.statSync(p).mtimeMs > STALE_MS) { fs.rmSync(p, { recursive: true, force: true }); }
        } catch { /* ignore */ }
    }
}

// ── an encrypted mirror of one cache directory ───────────────────────────────

/**
 * Keeps `workDir` (plaintext, in the temp work dir) backed by `mirrorFile` (encrypted, in
 * globalStorage). restore() rebuilds workDir from the mirror; persist() refreshes the mirror.
 */
export class SecureMirror {
    constructor(private readonly workDir: string, private readonly mirrorFile: string) {}

    restore(): boolean {
        if (!fs.existsSync(this.mirrorFile)) { return false; }
        try { unpackFileToDir(this.mirrorFile, this.workDir); return true; } catch { return false; }
    }

    persist(): void {
        try {
            if (!fs.existsSync(this.workDir)) { fs.rmSync(this.mirrorFile, { force: true }); return; }
            fs.mkdirSync(path.dirname(this.mirrorFile), { recursive: true });
            const tmp = `${this.mirrorFile}.${randomBytes(4).toString('hex')}.tmp`;
            fs.writeFileSync(tmp, encryptDir(this.workDir));
            fs.renameSync(tmp, this.mirrorFile); // atomic swap
        } catch { /* best effort — a missed persist just means a re-sync next launch */ }
    }
}
