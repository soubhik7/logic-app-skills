/**
 * Bundled-skills resolver with encryption at rest.
 *
 * The published VSIX never ships the governed skills as plaintext. `scripts/pack-skills.js` packs
 * the built ./skills tree into out/skills.pack (gzip -> AES-256-GCM) at publish time, and
 * .vscodeignore keeps the plaintext ./skills out of the package. At runtime this module decrypts
 * the pack once into the extension's private globalStorage and hands every bundled-skills consumer
 * that directory, so the rest of the code keeps reading real files with `fs` and needs no change.
 *
 * This raises the bar from "unzip the VSIX and read everything" to "reverse the obfuscated host to
 * recover the key". It is intentionally not unbreakable: anything that runs on the user's machine
 * can ultimately be recovered. The only content truly safe from extraction is content that never
 * ships. Keep KEY_PARTS / PACK_SALT in step with scripts/pack-skills.js.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { createDecipheriv, createHash } from 'crypto';

const MAGIC = Buffer.from('LSK1'); // 4-byte format marker
const IV_LEN = 12;
const TAG_LEN = 16;

// Key material — kept in parts so the string-array / splitStrings obfuscator passes scatter it
// through the bundle. Must match scripts/pack-skills.js exactly.
const KEY_PARTS = ['la-skills', 'v1', 'bundled', 'at-rest'];
const PACK_SALT = 'logicapp-workflow-builder::skills-pack::salt::v1';

function packKey(): Buffer {
    return createHash('sha256').update(KEY_PARTS.join(':') + '::' + PACK_SALT).digest(); // 32 bytes
}

/** A real skills folder on disk is recognised by logicapps-catalog/assets/index.json. */
function hasPlaintextSkills(dir: string): boolean {
    try {
        return fs.statSync(path.join(dir, 'logicapps-catalog', 'assets', 'index.json')).isFile();
    } catch {
        return false;
    }
}

let resolved: string | undefined;

/**
 * Returns a directory that holds the bundled skills as real files:
 *   - the plaintext ./skills when it is present (local dev / an un-packed build), or
 *   - a one-time decryption of out/skills.pack into the extension's globalStorage (the VSIX).
 * If neither is available it returns the (missing) ./skills path, so callers fail exactly as before.
 */
export function bundledSkillsDir(context: vscode.ExtensionContext): string {
    const plain = path.join(context.extensionPath, 'skills');
    if (hasPlaintextSkills(plain)) { return plain; } // dev: never touch the encrypted path
    if (resolved && hasPlaintextSkills(resolved)) { return resolved; }

    const packFile = path.join(context.extensionPath, 'out', 'skills.pack');
    if (!fs.existsSync(packFile)) { return plain; } // nothing to decrypt; caller handles the miss

    try {
        const dest = path.join(context.globalStorageUri.fsPath, 'bundled-skills');
        const stampFile = path.join(dest, '.pack-stamp');
        const st = fs.statSync(packFile);
        const stamp = `${st.size}:${Math.floor(st.mtimeMs)}`;
        // Reuse a previous decryption unless the pack changed (e.g. a new extension version).
        if (hasPlaintextSkills(dest)) {
            try {
                if (fs.readFileSync(stampFile, 'utf8') === stamp) { resolved = dest; return dest; }
            } catch { /* fall through and re-extract */ }
        }
        extractPack(packFile, dest);
        fs.writeFileSync(stampFile, stamp);
        resolved = dest;
        return dest;
    } catch {
        return plain; // decryption failed — behave as "no bundled skills"
    }
}

function extractPack(packFile: string, dest: string): void {
    const blob = fs.readFileSync(packFile);
    if (blob.length < MAGIC.length + IV_LEN + TAG_LEN || !blob.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('bad skills pack');
    }
    let off = MAGIC.length;
    const iv = blob.subarray(off, (off += IV_LEN));
    const tag = blob.subarray(off, (off += TAG_LEN));
    const ciphertext = blob.subarray(off);

    const decipher = createDecipheriv('aes-256-gcm', packKey(), iv);
    decipher.setAuthTag(tag);
    const json = zlib.gunzipSync(Buffer.concat([decipher.update(ciphertext), decipher.final()])).toString('utf8');
    const files = JSON.parse(json) as Record<string, string>;

    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    const prefix = dest + path.sep;
    for (const rel of Object.keys(files)) {
        const safe = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, ''); // block path escape
        const abs = path.join(dest, safe);
        if (abs !== dest && !abs.startsWith(prefix)) { continue; }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.from(files[rel], 'base64'));
    }
}
