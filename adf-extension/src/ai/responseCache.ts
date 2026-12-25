/**
 * Local AI response cache — works with every engine, including GitHub Copilot (whose extension
 * API has no prompt caching): when exactly the same prompt goes to the same model again (re-running
 * the LLD analysis, restarting a workflow, the same refine), the stored answer is reused and no
 * request is sent at all — no tokens, no premium request.
 *
 * Callers store answers that parsed as valid JSON. Raw transcriptions of pictures / PDFs ("describe")
 * hold unprotected document text and use an in-memory instance only (dir undefined); purgeKind() drops
 * any left on disk by an older version. Keys are SHA-256 hashes of
 * (kind, provider, model, full prompt) — the prompt text itself is never stored, and any change to
 * the LLD, the skills, the workflow or the decisions log gives a new key.
 * The file lives in the extension's workspace storage (same machine-local place as the session).
 * Pure Node — no vscode import.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

interface Entry { kind: string; text: string; at: number; used: number }
interface FileShape { v: 1; entries: Record<string, Entry> }

export interface ResponseCacheOptions {
    maxEntries?: number;
    /** Total characters of stored answers. */
    maxChars?: number;
    ttlMs?: number;
    now?: () => number;
}

export interface ResponseCacheStats { entries: number; hits: number; misses: number; savedPromptChars: number }

const FILE_NAME = 'ai-response-cache.json';

export class ResponseCache {
    private entries: Record<string, Entry> | undefined;
    private readonly maxEntries: number;
    private readonly maxChars: number;
    private readonly ttlMs: number;
    private readonly now: () => number;
    private hits = 0;
    private misses = 0;
    private savedPromptChars = 0;

    /** `dir` = folder for the cache file; undefined keeps the cache in memory only. */
    constructor(private readonly dir: string | undefined, opts: ResponseCacheOptions = {}) {
        this.maxEntries = opts.maxEntries ?? 200;
        this.maxChars = opts.maxChars ?? 6_000_000;
        this.ttlMs = opts.ttlMs ?? 7 * 24 * 3600_000;
        this.now = opts.now ?? Date.now;
    }

    static key(kind: string, provider: string, model: string, prompt: string): string {
        return createHash('sha256').update(JSON.stringify([kind, provider, model, prompt])).digest('hex');
    }

    private get file(): string | undefined {
        return this.dir ? path.join(this.dir, FILE_NAME) : undefined;
    }

    private load(): Record<string, Entry> {
        if (this.entries) { return this.entries; }
        this.entries = {};
        const f = this.file;
        if (f && fs.existsSync(f)) {
            try {
                const data = JSON.parse(fs.readFileSync(f, 'utf8')) as FileShape;
                if (data?.v === 1 && data.entries && typeof data.entries === 'object') {
                    for (const [k, e] of Object.entries(data.entries)) {
                        if (/^[a-f0-9]{64}$/.test(k) && e && typeof e.text === 'string' && typeof e.at === 'number') { this.entries[k] = e; }
                    }
                }
            } catch { /* a corrupt cache is simply empty */ }
        }
        return this.entries;
    }

    private save(): void {
        const f = this.file;
        if (!f || !this.entries) { return; }
        try {
            fs.mkdirSync(path.dirname(f), { recursive: true });
            const tmp = `${f}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify({ v: 1, entries: this.entries } satisfies FileShape), { encoding: 'utf8', mode: 0o600 });
            fs.renameSync(tmp, f);
        } catch { /* caching is best effort */ }
    }

    /** The stored answer, or undefined. `promptChars` feeds the "tokens saved" statistic. */
    get(key: string, promptChars = 0): string | undefined {
        const all = this.load();
        const e = all[key];
        if (!e || this.now() - e.at > this.ttlMs) {
            if (e) { delete all[key]; this.save(); }
            this.misses++;
            return undefined;
        }
        e.used = this.now();
        this.hits++;
        this.savedPromptChars += promptChars;
        return e.text;
    }

    set(key: string, kind: string, text: string): void {
        if (!text || text.length > this.maxChars / 4) { return; }
        const all = this.load();
        const t = this.now();
        all[key] = { kind, text, at: t, used: t };
        this.prune(all);
        this.save();
    }

    private prune(all: Record<string, Entry>): void {
        const t = this.now();
        for (const [k, e] of Object.entries(all)) { if (t - e.at > this.ttlMs) { delete all[k]; } }
        const byOldest = Object.entries(all).sort((a, b) => a[1].used - b[1].used);
        let chars = byOldest.reduce((n, [, e]) => n + e.text.length, 0);
        let count = byOldest.length;
        for (const [k, e] of byOldest) {
            if (count <= this.maxEntries && chars <= this.maxChars) { break; }
            delete all[k];
            count--;
            chars -= e.text.length;
        }
    }

    /** Removes every stored answer of one kind (e.g. 'describe' entries an older version wrote to disk). */
    purgeKind(kind: string): number {
        const all = this.load();
        const gone = Object.keys(all).filter(k => all[k].kind === kind);
        for (const k of gone) { delete all[k]; }
        if (gone.length) { this.save(); }
        return gone.length;
    }

    clear(): void {
        this.entries = {};
        this.hits = this.misses = this.savedPromptChars = 0;
        const f = this.file;
        try { if (f && fs.existsSync(f)) { fs.unlinkSync(f); } } catch { /* ignore */ }
    }

    stats(): ResponseCacheStats {
        return { entries: Object.keys(this.load()).length, hits: this.hits, misses: this.misses, savedPromptChars: this.savedPromptChars };
    }
}
