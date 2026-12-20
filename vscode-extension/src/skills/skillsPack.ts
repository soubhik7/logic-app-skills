/**
 * Bundled-skills resolver with encryption at rest.
 *
 * The published VSIX ships the governed skills only as the encrypted out/skills.pack (built by
 * scripts/pack-skills.js; .vscodeignore keeps the plaintext ./skills out of the package). At runtime
 * this decrypts the pack once into the per-session temp work dir (see secureCache.ts) and hands that
 * path to the skills loader, so the rest of the code keeps reading real files with `fs`. Nothing
 * plaintext is written to the extension's data folder; the temp copy is wiped on exit.
 *
 * Local dev keeps using the plaintext ./skills when it is present, so F5 is unchanged.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { sessionWorkDir, unpackFileToDir } from './secureCache';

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
 *   - a one-time decryption of out/skills.pack into the temp work dir (the published VSIX).
 * If neither is available it returns the (missing) ./skills path, so callers fail exactly as before.
 */
export function bundledSkillsDir(context: vscode.ExtensionContext): string {
    const plain = path.join(context.extensionPath, 'skills');
    if (hasPlaintextSkills(plain)) { return plain; } // dev: never touch the encrypted path
    if (resolved && hasPlaintextSkills(resolved)) { return resolved; }

    const packFile = path.join(context.extensionPath, 'out', 'skills.pack');
    if (!fs.existsSync(packFile)) { return plain; } // nothing to decrypt; caller handles the miss

    try {
        const dest = path.join(sessionWorkDir(), 'bundled-skills');
        unpackFileToDir(packFile, dest);
        resolved = dest;
        return dest;
    } catch {
        return plain; // decryption failed — behave as "no bundled skills"
    }
}
