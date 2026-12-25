/**
 * Encrypts the built ./skills tree into out/skills.pack so the VSIX ships no plaintext skills.
 * Runs in vscode:prepublish after copy-skills (which produces ./skills) and the esbuild bundle.
 * .vscodeignore keeps the plaintext ./skills out of the package; only out/skills.pack ships.
 *
 * Pack format:  "LSK1" | iv(12) | authTag(16) | AES-256-GCM( gzip( JSON { relPath: base64 } ) )
 *
 * This is encryption-at-rest for the distributed artifact: it defeats "unzip the VSIX and read
 * everything", not a determined reverser (the key is derived from constants that ship in the
 * obfuscated host). Keep KEY_PARTS / PACK_SALT in step with src/skills/skillsPack.ts.
 *   node scripts/pack-skills.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { createCipheriv, createHash, randomBytes } = require('crypto');

// ── key material — must match src/skills/skillsPack.ts exactly ──
const KEY_PARTS = ['la-skills', 'v1', 'bundled', 'at-rest'];
const PACK_SALT = 'logicapp-workflow-builder::skills-pack::salt::v1';
const key = createHash('sha256').update(KEY_PARTS.join(':') + '::' + PACK_SALT).digest(); // 32 bytes

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'skills');
const outDir = path.join(root, 'out');
const outFile = path.join(outDir, 'skills.pack');

if (!fs.existsSync(path.join(srcDir, 'logicapps-catalog', 'assets', 'index.json'))) {
    console.error('[pack-skills] ./skills is not a skills folder — run "npm run copy-skills" first.');
    process.exit(1);
}

const files = {};
let count = 0;
let bytes = 0;
(function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
            walk(abs);
        } else if (e.isFile()) {
            const rel = path.relative(srcDir, abs).split(path.sep).join('/');
            const buf = fs.readFileSync(abs);
            files[rel] = buf.toString('base64');
            count++;
            bytes += buf.length;
        }
    }
})(srcDir);

const plain = zlib.gzipSync(Buffer.from(JSON.stringify(files)), { level: 9 });
const iv = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
const tag = cipher.getAuthTag();

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, Buffer.concat([Buffer.from('LSK1'), iv, tag, enc]));

const outSize = fs.statSync(outFile).size;
console.log(`[pack-skills] ${count} files (${(bytes / 1e6).toFixed(1)} MB) \u2192 out/skills.pack (${(outSize / 1e6).toFixed(1)} MB encrypted)`);
