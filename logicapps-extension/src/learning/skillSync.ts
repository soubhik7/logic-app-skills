/**
 * Managed skills on a client: a read-only, hash-verified copy of what the hub publishes.
 *   - a new hub version (manifest tree hash) is downloaded into a fresh cache folder and swapped in
 *   - every file is made read-only and its hash recorded; on load the copy is verified, and an edited,
 *     missing or extra file restores the governed copy (GOV-02 / GOV-11: users cannot change skills)
 *   - the hub's own manifest is checked too; files that differ from it are reported (edited outside
 *     the learning agent) but the hub stays the authority
 */
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { listFiles, makeReadOnly, normHashFileFresh, rmrf, tick, tryReadJson, writeFileAtomic } from './fsutil';
import { CATALOG_SKILL } from './domain';
import { treeHashOf } from './derived';
import type { Hub } from './hub';

export interface SyncState {
    version: string;
    /** Hub manifest tree hash this copy was taken from ('' when the hub has no manifest). */
    hubTreeHash: string;
    /** Tree hash of the cached skills/ files (what verify() checks). */
    treeHash: string;
    dir: string;
    syncedAt: number;
    hub: string;
    files: Record<string, string>;
    warnings: string[];
}

export interface SyncResult { state: SyncState; changed: boolean; previousVersion?: string; restored?: string[] }

/** Windows scanners can hold a just-written folder for a moment (EPERM / EBUSY on rename): retry briefly. */
function renameWithRetry(from: string, to: string): void {
    for (let attempt = 1; ; attempt++) {
        try { fs.renameSync(from, to); return; } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (attempt >= 6 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) { throw e; }
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
        }
    }
}

export class SkillSync {
    constructor(private readonly cacheRoot: string) {}

    private get stateFile(): string { return path.join(this.cacheRoot, 'current.json'); }

    current(): SyncState | undefined {
        const s = tryReadJson<SyncState>(this.stateFile);
        return s && fs.existsSync(path.join(s.dir, 'skills')) ? s : undefined;
    }

    /** The skills folder clients load (contains the catalog skill). */
    skillsDir(): string | undefined {
        const s = this.current();
        return s ? path.join(s.dir, 'skills') : undefined;
    }

    /** Files of the cached copy that no longer match what was synced. */
    verify(s = this.current()): string[] {
        if (!s) { return []; }
        const root = path.join(s.dir, 'skills');
        const found = new Set(listFiles(root));
        const bad: string[] = [];
        for (const [rel, h] of Object.entries(s.files)) {
            if (!found.has(rel)) { bad.push(`missing ${rel}`); continue; }
            if (normHashFileFresh(path.join(root, ...rel.split('/'))) !== h) { bad.push(`modified ${rel}`); }
            found.delete(rel);
        }
        for (const rel of found) { bad.push(`added ${rel}`); }
        return bad;
    }

    async sync(hub: Hub, opts: { force?: boolean } = {}): Promise<SyncResult> {
        fs.mkdirSync(this.cacheRoot, { recursive: true });
        const cur = this.current();
        const manifest = await hub.manifest();
        const hubTree = manifest?.treeHash ?? '';
        const tampered = cur ? this.verify(cur) : [];
        if (cur && !opts.force && !tampered.length && cur.hub === hub.label && hubTree && cur.hubTreeHash === hubTree) {
            return { state: cur, changed: false };
        }
        const incoming = path.join(this.cacheRoot, `incoming-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`);
        try {
            const co = await hub.checkout(incoming, 'light');
            const skillsRoot = path.join(incoming, 'skills');
            if (!fs.existsSync(path.join(skillsRoot, CATALOG_SKILL, 'assets', 'index.json'))) { throw new Error(`The hub has no skills/${CATALOG_SKILL} — not a skills hub`); }
            const files: Record<string, string> = {};
            let n = 0;
            for (const rel of listFiles(skillsRoot)) {
                files[rel] = normHashFileFresh(path.join(skillsRoot, ...rel.split('/')));
                if (++n % 80 === 0) { await tick(); }
            }
            const warnings: string[] = [];
            if (manifest?.files) {
                const drift = Object.entries(files).filter(([rel, h]) => manifest.files[`skills/${rel}`] !== undefined && manifest.files[`skills/${rel}`] !== h).map(([rel]) => `skills/${rel}`);
                if (drift.length) { warnings.push(`${drift.length} hub file(s) differ from the hub's skills-manifest.json (changed outside the learning agent?): ${drift.slice(0, 5).join(', ')}`); }
            } else {
                warnings.push('The hub has no skills-manifest.json — integrity cannot be checked against the publisher');
            }
            const treeHash = treeHashOf(files);
            const dir = path.join(this.cacheRoot, `${co.version}-${treeHash.slice(0, 10)}`);
            // The same version again (restored, or forced): the copy in use goes when the new one is in its place, not before.
            const aside = fs.existsSync(dir) ? `${dir}.old` : undefined;
            if (aside) { rmrf(aside); renameWithRetry(dir, aside); }
            try { renameWithRetry(incoming, dir); } catch (e) {
                if (aside) { renameWithRetry(aside, dir); }
                throw e;
            }
            if (aside) { rmrf(aside); }
            makeReadOnly(path.join(dir, 'skills'));
            const state: SyncState = { version: co.version, hubTreeHash: hubTree, treeHash, dir, syncedAt: Date.now(), hub: hub.label, files, warnings };
            writeFileAtomic(this.stateFile, JSON.stringify(state));
            // Keep the previous copy (fallback while files are open), drop older ones.
            for (const d of fs.readdirSync(this.cacheRoot)) {
                const p = path.join(this.cacheRoot, d);
                if (p === dir || p === cur?.dir || !fs.statSync(p).isDirectory()) { continue; }
                rmrf(p);
            }
            const changed = !cur || cur.treeHash !== treeHash;
            return { state, changed, previousVersion: cur?.version, restored: tampered.length ? tampered : undefined };
        } finally {
            if (fs.existsSync(incoming)) { rmrf(incoming); }
        }
    }

    /** Learning metadata that came with the light checkout (policy, proposals, changelog). */
    readMeta(): { changelog: string; proposalsDir: string; policyFile: string } | undefined {
        const s = this.current();
        if (!s) { return undefined; }
        const cl = path.join(s.dir, 'CHANGELOG.md');
        return { changelog: fs.existsSync(cl) ? fs.readFileSync(cl, 'utf8') : '', proposalsDir: path.join(s.dir, 'learning', 'proposals'), policyFile: path.join(s.dir, 'learning', 'policy.json') };
    }
}
