/**
 * Project guidelines: the team's wiki / Confluence / Azure DevOps / web pages and workspace
 * documents configured in `logicAppBuilder.guidelines.sources`, fetched, PII-redacted and cached
 * (workspace storage), then offered to the AI alongside the skills — always in token-saving form
 * (build-relevant sections in the cached prompt prefix, step-relevant ones per step).
 *
 * Trust: in Restricted Mode only the user-level sources are used and workspace files are not read.
 * Credentials live in SecretStorage, one per host, and are only sent to that host.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { fetchGuideline, guidelineId, parseSources, resolveGuideline, GUIDELINE_PRIORITIES, type Credential, type GuidelinePriority, type GuidelineSpec } from './docs/guidelines';
import { readDocumentFile } from './docs/documentReader';
import { redactDocument } from './docs/redact';
import { privacyOptions } from './security/privacyConfig';
import { describeCounts } from './security/protect';
import type { ContextDoc } from './ai/lldContext';
import type { GuidelinesView, GuidelineSourceView } from './shared/types';
import { plainText } from './shared/plainText';

interface CacheEntry {
    id: string;
    url: string;
    title: string;
    kind: GuidelineSourceView['kind'];
    host: string;
    text?: string;
    redactions?: number;
    fetchedAt?: number;
    error?: string;
}

const CRED_PREFIX = 'logicAppBuilder.guideline-cred.';
const CRED_HOSTS_KEY = 'logicAppBuilder.guideline-cred-hosts';
const CACHE_FILE = 'guidelines-cache.json';
const CONCURRENCY = 4;

export class GuidelinesService implements vscode.Disposable {
    private cache = new Map<string, CacheEntry>();
    private refreshing: Promise<void> | undefined;
    private readonly disposables: vscode.Disposable[] = [];

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly deps: { onChange: () => void; log: (line: string) => void; fetchImpl?: typeof fetch },
    ) {
        this.loadCache();
        this.disposables.push(vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('logicAppBuilder.guidelines')) { this.deps.onChange(); void this.refresh(false); }
        }));
    }

    dispose(): void { this.disposables.forEach(d => d.dispose()); }

    private config() { return vscode.workspace.getConfiguration('logicAppBuilder'); }
    private get trusted(): boolean { return vscode.workspace.isTrusted !== false; }
    get enabled(): boolean { return this.config().get<boolean>('guidelines.enabled', true) !== false; }

    /** Configured sources; in Restricted Mode only the user (global) value counts. */
    sources(): GuidelineSpec[] {
        if (this.trusted) { return parseSources(this.config().get('guidelines.sources', [])); }
        const ins = this.config().inspect<unknown[]>('guidelines.sources');
        return parseSources(ins?.globalValue ?? []);
    }

    private cacheFile(): string | undefined {
        return this.context.storageUri ? path.join(this.context.storageUri.fsPath, CACHE_FILE) : undefined;
    }

    private loadCache(): void {
        const f = this.cacheFile();
        if (!f || !fs.existsSync(f)) { return; }
        try {
            const data = JSON.parse(fs.readFileSync(f, 'utf8')) as { v: number; entries: CacheEntry[] };
            if (data?.v === 1 && Array.isArray(data.entries)) { for (const e of data.entries) { if (e && typeof e.id === 'string') { this.cache.set(e.id, e); } } }
        } catch { /* a corrupt cache is empty */ }
    }

    private saveCache(): void {
        const f = this.cacheFile();
        if (!f) { return; }
        try {
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, JSON.stringify({ v: 1, entries: [...this.cache.values()] }), { encoding: 'utf8', mode: 0o600 });
        } catch { /* best effort */ }
    }

    // ── Credentials ────────────────────────────────────────────────────────

    private credentialHosts(): string[] { return this.context.globalState.get<string[]>(CRED_HOSTS_KEY, []); }

    /** The key a credential is stored under — saving and forgetting must agree, or a "forgotten" secret stays stored. */
    private static credentialHost(host: string): string {
        return String(host ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    }

    async saveCredential(host: string, cred: Credential): Promise<void> {
        const h = GuidelinesService.credentialHost(host);
        if (!/^[a-z0-9.-]+(:\d+)?$/.test(h)) { throw new Error('Enter a host name, e.g. mycompany.atlassian.net'); }
        if (!cred.token?.trim()) { throw new Error('The token is empty'); }
        await this.context.secrets.store(CRED_PREFIX + h, JSON.stringify({ user: cred.user?.trim() || undefined, token: cred.token.trim() }));
        await this.context.globalState.update(CRED_HOSTS_KEY, [...new Set([...this.credentialHosts(), h])].sort());
        this.deps.onChange();
        void this.refresh(true);
    }

    async forgetCredential(host: string): Promise<void> {
        const h = GuidelinesService.credentialHost(host);
        await this.context.secrets.delete(CRED_PREFIX + h);
        await this.context.globalState.update(CRED_HOSTS_KEY, this.credentialHosts().filter(x => x !== h));
        this.deps.onChange();
    }

    private async credential(host: string): Promise<Credential | undefined> {
        const raw = await this.context.secrets.get(CRED_PREFIX + host);
        if (!raw) { return undefined; }
        try { return JSON.parse(raw) as Credential; } catch { return undefined; }
    }

    private async githubToken(): Promise<string | undefined> {
        try { return (await vscode.authentication.getSession('github', ['repo'], { silent: true }))?.accessToken; } catch { return undefined; }
    }

    // ── Sources ────────────────────────────────────────────────────────────

    async addSource(url: string, title?: string, priority?: string): Promise<void> {
        const u = url.trim();
        if (!u) { throw new Error('Enter a link or a workspace path'); }
        resolveGuideline(u); // validates (https only, Confluence page id, …)
        const list = this.sources();
        if (list.some(s => s.url === u)) { throw new Error('That page is already in the list'); }
        const p = GUIDELINE_PRIORITIES.includes(priority as GuidelinePriority) && priority !== 'normal' ? priority as GuidelinePriority : undefined;
        await this.writeSources([...list, { url: u, ...(title?.trim() ? { title: title.trim() } : {}), ...(p ? { priority: p } : {}) }]);
    }

    /** How strongly the agent applies a page (must › high › normal › low). */
    async setPriority(url: string, priority: string): Promise<void> {
        if (!GUIDELINE_PRIORITIES.includes(priority as GuidelinePriority)) { throw new Error(`Unknown priority ${priority}`); }
        const list = this.sources();
        const i = list.findIndex(s => s.url === url);
        if (i < 0) { throw new Error('That page is not in the list'); }
        const { priority: _old, ...rest } = list[i];
        list[i] = priority === 'normal' ? rest : { ...rest, priority: priority as GuidelinePriority };
        await this.writeSources(list);
        this.deps.onChange();
    }

    async removeSource(url: string): Promise<void> {
        await this.writeSources(this.sources().filter(s => s.url !== url));
        this.cache.delete(guidelineId(url));
        this.saveCache();
    }

    private async writeSources(list: GuidelineSpec[]): Promise<void> {
        const value = list.map(s => (s.title || s.priority ? { url: s.url, ...(s.title ? { title: s.title } : {}), ...(s.priority ? { priority: s.priority } : {}) } : s.url));
        const target = this.trusted && vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await this.config().update('guidelines.sources', value, target);
    }

    async setEnabled(on: boolean): Promise<void> {
        await this.config().update('guidelines.enabled', on, vscode.ConfigurationTarget.Global);
    }

    // ── Fetching ───────────────────────────────────────────────────────────

    private readWorkspaceFile(p: string): string {
        if (!this.trusted) { throw new Error('Workspace files are not read in Restricted Mode — trust the workspace first'); }
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const abs = path.isAbsolute(p) ? p : root ? path.resolve(root, p) : p;
        const rel = root ? path.relative(root, abs) : '';
        if (!root || rel.startsWith('..') || path.isAbsolute(rel)) { throw new Error('Only files inside the workspace can be used as guidelines'); }
        // The page goes to the AI, and a workspace setting can name it: a link in a cloned repo must not lead to a file elsewhere.
        if (fs.existsSync(abs)) {
            const real = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(abs));
            if (real.startsWith('..') || path.isAbsolute(real)) { throw new Error('This file is a link to a place outside the workspace: it is not read'); }
        }
        return readDocumentFile(abs);
    }

    private stale(e: CacheEntry | undefined): boolean {
        const hours = Math.max(1, Number(this.config().get<number>('guidelines.refreshHours', 24)) || 24);
        return !e?.fetchedAt || Date.now() - e.fetchedAt > hours * 3_600_000;
    }

    /** Fetches every source (or only the stale / failed ones unless `force`). */
    refresh(force: boolean): Promise<void> {
        if (this.refreshing) { return this.refreshing; }
        if (!this.enabled) { return Promise.resolve(); }
        const todo = this.sources().filter(s => force || this.stale(this.cache.get(guidelineId(s.url))) || !!this.cache.get(guidelineId(s.url))?.error);
        if (!todo.length) { return Promise.resolve(); }
        const privacy = privacyOptions();
        const run = async () => {
            const queue = [...todo];
            const worker = async () => {
                for (let s = queue.shift(); s; s = queue.shift()) {
                    const id = guidelineId(s.url);
                    let kind: CacheEntry['kind'] = 'web';
                    let host = '';
                    try {
                        const r = resolveGuideline(s.url);
                        kind = r.kind;
                        host = r.host;
                        const got = await fetchGuideline(s, {
                            fetchImpl: this.deps.fetchImpl ?? fetch,
                            credential: h => this.credential(h),
                            githubToken: () => this.githubToken(),
                            readFile: p => this.readWorkspaceFile(p),
                        });
                        const red = redactDocument(got.text.replace(/\r\n/g, '\n').trim(), privacy);
                        if (!red.text.trim()) { throw new Error('The page has no text'); }
                        this.cache.set(id, { id, url: s.url, title: got.title.slice(0, 120), kind, host, text: red.text, redactions: red.total, fetchedAt: Date.now() });
                        this.deps.log(`[guidelines] ${got.title}: ${red.text.length} chars${red.total ? `, ${red.total} sensitive value(s) protected (${describeCounts(red.counts)})` : ''}`);
                    } catch (e) {
                        const prev = this.cache.get(id);
                        // Keep the last good copy; remember the error.
                        this.cache.set(id, { ...(prev ?? { id, url: s.url, title: s.title ?? s.url, kind, host }), id, url: s.url, kind, host, error: (e as Error).message, fetchedAt: prev?.fetchedAt });
                        this.deps.log(`[guidelines] ${s.url}: ${(e as Error).message}`);
                    }
                    this.deps.onChange();
                }
            };
            await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
            this.saveCache();
        };
        this.deps.onChange();
        this.refreshing = run().finally(() => { this.refreshing = undefined; this.deps.onChange(); });
        return this.refreshing;
    }

    /**
     * Before a prompt: waits (bounded) when nothing was fetched yet, otherwise refreshes stale pages
     * in the background and uses the cached copy.
     */
    async ensureReady(maxWaitMs = 25_000): Promise<void> {
        if (!this.enabled) { return; }
        const srcs = this.sources();
        if (!srcs.length) { return; }
        const missing = srcs.some(s => !this.cache.get(guidelineId(s.url))?.fetchedAt && !this.cache.get(guidelineId(s.url))?.error);
        const p = this.refresh(false);
        if (missing) { await Promise.race([p, new Promise(res => setTimeout(res, maxWaitMs))]); }
    }

    /** Fetched pages as documents (unique titles), in the configured order. */
    docs(): ContextDoc[] {
        if (!this.enabled) { return []; }
        const out: ContextDoc[] = [];
        const titles = new Set<string>();
        for (const s of this.sources()) {
            const e = this.cache.get(guidelineId(s.url));
            if (!e?.text) { continue; }
            let title = s.title ?? e.title;
            for (let i = 2; titles.has(title); i++) { title = `${s.title ?? e.title} (${i})`; }
            titles.add(title);
            out.push({ name: plainText(title), role: 'supporting', text: plainText(e.text), ...(s.priority ? { priority: s.priority } : {}) });
        }
        return out;
    }

    /** Changes whenever the guideline text in use changes (part of the build-context key). */
    version(): string {
        const h = createHash('sha256');
        for (const d of this.docs()) { h.update(d.name).update('\0').update(d.priority ?? 'normal').update('\0').update(d.text).update('\0'); }
        return h.digest('hex').slice(0, 16);
    }

    /** The cached, redacted text of a page by its title (opened read-only from the trackers). */
    textByTitle(title: string): string | undefined {
        return this.docs().find(d => d.name === title)?.text;
    }

    view(sectionsOf: (text: string) => number): GuidelinesView {
        const hosts = this.credentialHosts();
        const sources: GuidelineSourceView[] = this.sources().map(s => {
            const id = guidelineId(s.url);
            const e = this.cache.get(id);
            let kind: GuidelineSourceView['kind'] = e?.kind ?? 'web';
            let host = e?.host ?? '';
            let invalid: string | undefined;
            try { const r = resolveGuideline(s.url); kind = r.kind; host = r.host; } catch (err) { invalid = (err as Error).message; }
            return {
                id, url: s.url, title: s.title ?? e?.title ?? s.url, kind, host, priority: s.priority ?? 'normal',
                status: invalid || (e?.error && !e.text) ? 'error' : e?.text ? (e.error ? 'stale' : 'ok') : 'pending',
                ...(e?.text ? { chars: e.text.length, sections: sectionsOf(e.text), redactions: e.redactions ?? 0 } : {}),
                ...(e?.fetchedAt ? { fetchedAt: e.fetchedAt } : {}),
                ...(invalid || e?.error ? { error: invalid ?? e?.error } : {}),
                hasCredential: !!host && hosts.includes(host),
            };
        });
        return {
            enabled: this.enabled,
            refreshing: !!this.refreshing,
            restricted: !this.trusted,
            sources,
            credentialHosts: hosts,
            totalChars: sources.reduce((n, s) => n + (s.chars ?? 0), 0),
        };
    }
}
