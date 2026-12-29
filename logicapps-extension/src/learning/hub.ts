/**
 * The shared skills hub every client reads its skills from and sends its observations to.
 * The hub has the layout of a skills folder of the central repository (skills/, evals/, VERSION,
 * skills-manifest.json, CHANGELOG.md) plus a learning/ area:
 *
 *   learning/policy.json              owner-controlled learning policy         (published)
 *   learning/releases/<version>.json  learned releases (with rollback content)  (published)
 *   learning/proposals/SP-*.json|.md  the agent's proposals and eval results    (published / data)
 *   learning/observations/<yyyy-mm>/  sanitised observation batches             (data)
 *   learning/state.json, runs/, lease.json                                      (data)
 *
 * FolderHub: a shared folder (network share, synced drive or a clone of the skills repo).
 * GitHubHub: a GitHub repository — published content on the main branch (changes arrive as pull
 *            requests gated by the central CI), data on a separate `skills-learning` branch.
 */
import * as fs from 'fs';
import * as path from 'path';
import { FORMER_SKILLS_REPOS, SKILLS_REPO, USER_AGENT } from './domain';
import { copyFilesAsync, listFiles, safeJoin, tryReadJson, writeFileAtomic } from './fsutil';
import { readTar } from './tar';
import { DEFAULT_POLICY, type LearnerState, type LearningPolicy, type LearningRunReport, type ObservationBatch, type ProposalRecord, type ReleaseRecord } from './types';
import type { Manifest } from './derived';

export type HubKind = 'folder' | 'github';

export interface PublishRequest {
    /** Repo-relative path → new content (null = delete). */
    files: Record<string, string | null>;
    /** Version the change was built on (the publish fails when the hub moved on); left out for a file that does not depend on the skills (the policy). */
    baseVersion?: string;
    /** Commit the change was built on (GitHub). */
    baseRef?: string;
    version: string;
    title: string;
    body: string;
    branch: string;
    /** Merge automatically once the hub's checks pass (approval: auto). */
    auto: boolean;
}

/** branch: the branch that holds the change (review branch); pullRequest: its pull request, or the page to open one. */
export interface PublishResult { merged: boolean; version?: string; pullRequest?: string; branch?: string; note?: string }

export interface CheckoutResult { version: string; ref: string; files: number }

export interface Hub {
    readonly kind: HubKind;
    readonly label: string;
    manifest(): Promise<Manifest | undefined>;
    /** full: everything the learner needs (with evals); light: what a client needs to use the skills. */
    checkout(dest: string, mode: 'full' | 'light'): Promise<CheckoutResult>;
    /** The policy in force: the hub's file, or the built-in values where the hub has none. */
    policy(): Promise<LearningPolicy>;
    /** The published learning/policy.json as text; undefined when the hub has no such file. */
    policyFile(): Promise<string | undefined>;
    putObservation(batch: ObservationBatch): Promise<void>;
    listObservations(): Promise<string[]>;
    readObservations(names: string[]): Promise<ObservationBatch[]>;
    readState(): Promise<LearnerState>;
    writeState(s: LearnerState): Promise<void>;
    writeRun(r: LearningRunReport): Promise<void>;
    listRuns(limit: number): Promise<LearningRunReport[]>;
    /** Proposals kept in the data area (not applied: rejected, pending owner, no change). */
    writeProposal(p: ProposalRecord, markdown: string): Promise<void>;
    acquireLease(holder: string, ttlMs: number): Promise<boolean>;
    releaseLease(holder: string): Promise<void>;
    publish(req: PublishRequest): Promise<PublishResult>;
    /** Page of a review branch whose name starts with `prefix` and that is still open (hubs with branches). */
    openReview?(prefix: string): Promise<string | undefined>;
}

/** The policy file of a hub, relative to its folder. */
export const POLICY_FILE = 'learning/policy.json';
/** Review branches that create the policy file. */
export const POLICY_BRANCH = 'learning/policy-';

export const parsePolicy = (text: string | undefined): LearningPolicy => normalizePolicy(text ? JSON.parse(text.replace(/^\uFEFF/, '')) : undefined);

/**
 * The other names a skills folder of this builder has, or had, in a repository ("x/adf-skills"; the last part counts).
 * A folder that is not found under one name may have been renamed.
 */
export function otherNames(folder: string): string[] {
    const at = folder.lastIndexOf('/') + 1;
    const names = [SKILLS_REPO, ...FORMER_SKILLS_REPOS];
    return names.includes(folder.slice(at)) ? names.filter(n => n !== folder.slice(at)).map(n => folder.slice(0, at) + n) : [];
}

const EMPTY_STATE = (): LearnerState => ({ schemaVersion: 1, processed: [], handled: {} });
function normalizeState(s: Partial<LearnerState> | undefined): LearnerState {
    const out = EMPTY_STATE();
    if (s && typeof s === 'object') {
        if (Array.isArray(s.processed)) { out.processed = s.processed.filter(x => typeof x === 'string'); }
        if (s.handled && typeof s.handled === 'object' && !Array.isArray(s.handled)) { out.handled = s.handled; }
        if (typeof s.lastRunAt === 'string') { out.lastRunAt = s.lastRunAt; }
        if (typeof s.open === 'number' && s.open > 0) { out.open = Math.floor(s.open); }
    }
    return out;
}

/** Larger observation files are ignored (a batch is a few KB). */
const MAX_OBSERVATION_BYTES = 2 * 1024 * 1024;

export function normalizePolicy(p: Partial<LearningPolicy> | undefined): LearningPolicy {
    const out: LearningPolicy = { ...DEFAULT_POLICY, ...(p ?? {}) } as LearningPolicy;
    out.approval = out.approval === 'owner' ? 'owner' : 'auto';
    out.runner = out.runner === 'none' ? 'none' : 'any-client';
    out.maxAutoRisk = (['low', 'medium', 'high'] as const).includes(out.maxAutoRisk) ? out.maxAutoRisk : 'medium';
    out.minSupport = Math.max(2, Number(out.minSupport) || DEFAULT_POLICY.minSupport);
    out.minDistinctUsers = Math.max(1, Number(out.minDistinctUsers) || DEFAULT_POLICY.minDistinctUsers);
    if (!Array.isArray(out.protectedSkills)) { out.protectedSkills = DEFAULT_POLICY.protectedSkills; }
    // Governance skills stay protected whatever the policy file says.
    if (!out.protectedSkills.includes('governance-*')) { out.protectedSkills = ['governance-*', ...out.protectedSkills]; }
    if (!Array.isArray(out.allowedOperations)) { out.allowedOperations = DEFAULT_POLICY.allowedOperations; }
    const reviewed = Math.floor(Number(out.minReviewedGolden));
    out.minReviewedGolden = Number.isFinite(reviewed) && reviewed >= 0 ? reviewed : DEFAULT_POLICY.minReviewedGolden;
    const growth = typeof out.maxPromptGrowthPct === 'number' ? out.maxPromptGrowthPct : NaN;
    out.maxPromptGrowthPct = Number.isFinite(growth) && growth >= 0 ? Math.min(growth, 100) : DEFAULT_POLICY.maxPromptGrowthPct;
    const repairs = typeof out.maxRepairs === 'number' ? Math.floor(out.maxRepairs) : NaN;
    out.maxRepairs = Number.isFinite(repairs) && repairs >= 0 ? Math.min(repairs, 3) : DEFAULT_POLICY.maxRepairs;
    return out;
}

/** Which published paths a checkout includes. */
export function inCheckout(rel: string, mode: 'full' | 'light'): boolean {
    if (rel.startsWith('skills/')) { return mode === 'full' || !/^skills\/[^/]+\/evals\//.test(rel); }
    if (['VERSION', 'CHANGELOG.md', 'skills-manifest.json', 'learning/policy.json'].includes(rel)) { return true; }
    if (rel.startsWith('learning/proposals/') && rel.endsWith('.json')) { return true; }
    if (mode === 'light') { return false; }
    return (rel.startsWith('evals/') && !rel.startsWith('evals/results/')) || rel.startsWith('tests/validator/') || rel === 'docs/governance/AUDIT-LOG.md' || rel.startsWith('learning/releases/') || rel.startsWith('learning/proposals/')
        // Part of the judge calibration hash (calibration.ts, JDG-06).
        || rel === 'agents/outer-judge.agent.md';
}

const obsName = (b: ObservationBatch) => `learning/observations/${b.createdAt.slice(0, 7)}/${b.installId.slice(0, 12)}-${b.createdAt.replace(/[^0-9]/g, '').slice(0, 14)}-${b.id.slice(-6)}.json`;

// ── Folder hub ──────────────────────────────────────────────────────────────

export class FolderHub implements Hub {
    readonly kind = 'folder' as const;
    constructor(public readonly root: string) {}
    get label(): string { return this.root; }

    private p(rel: string): string { return path.join(this.root, ...rel.split('/')); }

    async manifest(): Promise<Manifest | undefined> { return tryReadJson<Manifest>(this.p('skills-manifest.json')); }

    async checkout(dest: string, mode: 'full' | 'light'): Promise<CheckoutResult> {
        if (!fs.existsSync(this.p('skills'))) { throw new Error(`${this.root} is not a skills hub (no skills/ folder)`); }
        const rels: string[] = [];
        for (const top of ['skills', 'evals', 'learning', 'docs/governance', 'tests/validator']) {
            if (fs.existsSync(this.p(top))) { rels.push(...listFiles(this.p(top), { base: this.root }).filter(r => inCheckout(r, mode))); }
        }
        for (const f of ['VERSION', 'CHANGELOG.md', 'skills-manifest.json']) { if (fs.existsSync(this.p(f))) { rels.push(f); } }
        await copyFilesAsync(this.root, dest, rels);
        const version = fs.existsSync(this.p('VERSION')) ? fs.readFileSync(this.p('VERSION'), 'utf8').trim() : '0.0.0';
        return { version, ref: version, files: rels.length };
    }

    async policy(): Promise<LearningPolicy> { return normalizePolicy(tryReadJson(this.p(POLICY_FILE))); }
    async policyFile(): Promise<string | undefined> { return fs.existsSync(this.p(POLICY_FILE)) ? fs.readFileSync(this.p(POLICY_FILE), 'utf8') : undefined; }

    async putObservation(b: ObservationBatch): Promise<void> { writeFileAtomic(this.p(obsName(b)), JSON.stringify(b) + '\n'); }

    async listObservations(): Promise<string[]> {
        const d = this.p('learning/observations');
        return fs.existsSync(d) ? listFiles(d, { base: this.root }).filter(r => r.endsWith('.json')) : [];
    }

    async readObservations(names: string[]): Promise<ObservationBatch[]> {
        return names.filter(n => /^learning\/observations\/[\w./-]+\.json$/.test(n) && !n.includes('..')).map(n => {
            try { return fs.statSync(this.p(n)).size <= MAX_OBSERVATION_BYTES ? tryReadJson<ObservationBatch>(this.p(n)) : undefined; } catch { return undefined; }
        }).filter((x): x is ObservationBatch => !!x);
    }

    async readState(): Promise<LearnerState> { return normalizeState(tryReadJson<LearnerState>(this.p('learning/state.json'))); }
    async writeState(s: LearnerState): Promise<void> { writeFileAtomic(this.p('learning/state.json'), JSON.stringify(s, null, 2) + '\n'); }

    async writeRun(r: LearningRunReport): Promise<void> {
        writeFileAtomic(this.p(`learning/runs/${r.startedAt.replace(/[^0-9]/g, '').slice(0, 14)}-${r.runId.slice(-6)}.json`), JSON.stringify(r, null, 2) + '\n');
    }

    async listRuns(limit: number): Promise<LearningRunReport[]> {
        const d = this.p('learning/runs');
        if (!fs.existsSync(d)) { return []; }
        return fs.readdirSync(d).filter(f => f.endsWith('.json')).sort().reverse().slice(0, limit)
            .map(f => tryReadJson<LearningRunReport>(path.join(d, f))).filter((x): x is LearningRunReport => !!x);
    }

    async writeProposal(p: ProposalRecord, md: string): Promise<void> {
        writeFileAtomic(this.p(`learning/proposals/${p.proposal}.json`), JSON.stringify(p, null, 2) + '\n');
        writeFileAtomic(this.p(`learning/proposals/${p.proposal}.md`), md);
    }

    async acquireLease(holder: string, ttlMs: number): Promise<boolean> {
        const f = this.p('learning/lease.json');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const fd = fs.openSync(f, 'wx');
                fs.writeSync(fd, JSON.stringify({ holder, expires: Date.now() + ttlMs }));
                fs.closeSync(fd);
                return true;
            } catch {
                const cur = tryReadJson<{ holder: string; expires: number }>(f);
                if (cur && cur.holder === holder) { writeFileAtomic(f, JSON.stringify({ holder, expires: Date.now() + ttlMs })); return true; }
                if (cur && cur.expires > Date.now()) { return false; }
                try { fs.rmSync(f); } catch { return false; }
            }
        }
        return false;
    }

    async releaseLease(holder: string): Promise<void> {
        const f = this.p('learning/lease.json');
        const cur = tryReadJson<{ holder: string }>(f);
        if (cur?.holder === holder) { try { fs.rmSync(f); } catch { /* */ } }
    }

    async publish(req: PublishRequest): Promise<PublishResult> {
        const cur = fs.existsSync(this.p('VERSION')) ? fs.readFileSync(this.p('VERSION'), 'utf8').trim() : '0.0.0';
        if (req.baseVersion !== undefined && cur !== req.baseVersion) { throw new Error(`The hub moved from ${req.baseVersion} to ${cur} during the run — the change is rebuilt next run`); }
        // Content first, VERSION and the manifest last: a client syncing mid-publish sees the old version.
        const order = Object.keys(req.files).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
        for (const rel of order) {
            const content = req.files[rel];
            if (content === null) { try { fs.rmSync(this.p(rel)); } catch { /* */ } }
            else { writeFileAtomic(this.p(rel), content); }
        }
        return { merged: true, version: req.version };
    }
}

const rank = (rel: string) => (rel === 'skills-manifest.json' ? 2 : rel === 'VERSION' ? 1 : 0);

// ── GitHub hub ──────────────────────────────────────────────────────────────

export interface GitHubHubOptions {
    repository: string;
    branch?: string;
    /** Folder of the skills repo inside the GitHub repo ('' when the repo is the skills repo). */
    path?: string;
    dataBranch?: string;
    token: () => Promise<string | undefined>;
    fetchImpl?: typeof fetch;
    apiBase?: string;
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * GitHub refused the sign-in because the organization enforces SAML single sign-on for the account in use
 * (typically a personal account next to the organization one). `url` is GitHub's own link for it, github.com only.
 */
export class SsoRequiredError extends Error {
    constructor(readonly org: string, readonly url: string | undefined) {
        super(`The ${org} organization did not accept this GitHub account (SAML single sign-on). Choose "Choose GitHub account" and pick your ${org} account from the accounts signed in to VS Code.`);
        this.name = 'SsoRequiredError';
    }
}

/** GitHub's SSO link, from the X-GitHub-SSO header ("required; url=…") or the error message; github.com only. */
export function ssoUrl(header: string, message: string): string | undefined {
    const u = (/\burl=([^\s;]+)/i.exec(header)?.[1] ?? /https:\/\/github\.com\/\S*sso\S*/i.exec(message)?.[0])?.replace(/[.,;)]+$/, '');
    return u && /^https:\/\/github\.com\/[^\s]*$/i.test(u) ? u : undefined;
}

export class GitHubHub implements Hub {
    readonly kind = 'github' as const;
    private readonly owner: string;
    private readonly repo: string;
    private readonly branch: string;
    private readonly dataBranch: string;
    private readonly sub: string;
    private readonly api: string;
    private readonly fetchImpl: typeof fetch;
    private dataReady = false;

    constructor(private readonly opts: GitHubHubOptions) {
        const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(opts.repository.trim());
        if (!m) { throw new Error(`"${opts.repository}" is not owner/repo`); }
        [, this.owner, this.repo] = m;
        this.branch = opts.branch || 'main';
        this.dataBranch = opts.dataBranch || 'skills-learning';
        this.sub = (opts.path ?? '').replace(/^\/+|\/+$/g, '');
        // "." and ".." are folded away in a URL: the request (with the token) would go to another repository or endpoint.
        const parts = [this.owner, this.repo, ...[this.branch, this.dataBranch, this.sub].flatMap(p => p.split('/'))];
        if (parts.some(p => p === '.' || p === '..')) { throw new Error('The hub repository, branch and folder cannot contain "." or ".." as a name'); }
        this.api = (opts.apiBase ?? 'https://api.github.com').replace(/\/+$/, '');
        this.fetchImpl = opts.fetchImpl ?? fetch;
    }

    get label(): string { return `github.com/${this.owner}/${this.repo}${this.sub ? `/${this.sub}` : ''} (${this.branch})`; }

    private full(rel: string, folder = this.sub): string { return folder ? `${folder}/${rel}` : rel; }
    /** Where the data branch can hold this hub's data: its folder, then the other names of it (a rename must not lose what was collected). */
    private get dataFolders(): string[] { return [this.sub, ...otherNames(this.sub)]; }

    private async req(method: string, url: string, body?: unknown, accept = 'application/vnd.github+json', allow: number[] = []): Promise<Response> {
        const token = await this.opts.token();
        const headers: Record<string, string> = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': USER_AGENT };
        if (token) { headers.Authorization = `Bearer ${token}`; }
        if (body !== undefined) { headers['Content-Type'] = 'application/json'; }
        const res = await this.fetchImpl(url.startsWith('http') ? url : `${this.api}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        if (!res.ok && !allow.includes(res.status)) {
            let detail = '';
            try { detail = String((await res.json() as Obj).message ?? ''); } catch { /* */ }
            const sso = res.headers.get('x-github-sso') ?? '';
            if (res.status === 403 && (/^\s*required\b/i.test(sso) || /\bSAML\b/i.test(detail))) {
                throw new SsoRequiredError(this.owner, ssoUrl(sso, detail));
            }
            // GitHub hides what an account may not write: a create or update it refuses is answered "404 Not Found".
            if (res.status === 404 && method !== 'GET' && /^(not found)?$/i.test(detail)) {
                throw new Error(`The GitHub account in use can read ${this.owner}/${this.repo} but not write to it (GitHub answers 404), so no branch or pull request can be created. Ask a hub owner for write access, or choose another GitHub account.`);
            }
            throw new Error(`GitHub ${method} ${url.replace(this.api, '')} failed: ${`${res.status} ${detail}`.trim()}`);
        }
        return res;
    }

    private repoPath(p: string): string { return `/repos/${this.owner}/${this.repo}${p}`; }
    private enc(rel: string): string { return rel.split('/').map(encodeURIComponent).join('/'); }

    private async raw(rel: string, ref: string, folder = this.sub): Promise<string | undefined> {
        const r = await this.req('GET', this.repoPath(`/contents/${this.enc(this.full(rel, folder))}?ref=${encodeURIComponent(ref)}`), undefined, 'application/vnd.github.raw+json', [404]);
        return r.status === 404 ? undefined : r.text();
    }

    private async headSha(branch: string): Promise<string | undefined> {
        const r = await this.req('GET', this.repoPath(`/git/ref/heads/${this.enc(branch)}`), undefined, undefined, [404]);
        return r.status === 404 ? undefined : (await r.json() as Obj).object.sha;
    }

    async manifest(): Promise<Manifest | undefined> {
        const t = await this.raw('skills-manifest.json', this.branch);
        return t ? JSON.parse(t.replace(/^﻿/, '')) as Manifest : undefined;
    }

    async checkout(dest: string, mode: 'full' | 'light'): Promise<CheckoutResult> {
        const sha = await this.headSha(this.branch);
        if (!sha) { throw new Error(`Branch ${this.branch} not found in ${this.owner}/${this.repo} (or the GitHub account in use cannot see that repository — choose another account)`); }
        const res = await this.req('GET', this.repoPath(`/tarball/${sha}`), undefined, 'application/vnd.github+json');
        const files = readTar(new Uint8Array(await res.arrayBuffer()));
        let n = 0;
        for (const f of files) {
            const rel0 = f.path.split('/').slice(1).join('/');     // drop "<owner>-<repo>-<sha>/"
            if (this.sub && !rel0.startsWith(`${this.sub}/`)) { continue; }
            const rel = this.sub ? rel0.slice(this.sub.length + 1) : rel0;
            if (!rel || !inCheckout(rel, mode)) { continue; }
            // The archive is shared data: an entry that could land outside `dest` (traversal, absolute,
            // drive or backslash path) means the hub was tampered with, so nothing of it is used.
            const to = safeJoin(dest, rel);
            if (!to) { throw new Error(`The skills hub archive has an unsafe file path (${JSON.stringify(rel.slice(0, 120))}) — the sync was stopped; a hub owner must check the repository`); }
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.writeFileSync(to, f.data);
            n++;
        }
        const version = fs.existsSync(path.join(dest, 'VERSION')) ? fs.readFileSync(path.join(dest, 'VERSION'), 'utf8').trim() : '0.0.0';
        return { version, ref: sha, files: n };
    }

    async policyFile(): Promise<string | undefined> { return this.raw(POLICY_FILE, this.branch); }
    async policy(): Promise<LearningPolicy> { return parsePolicy(await this.policyFile()); }

    /** Creates the data branch from the main branch the first time. */
    private async ensureData(): Promise<void> {
        if (this.dataReady) { return; }
        if (!(await this.headSha(this.dataBranch))) {
            const base = await this.headSha(this.branch);
            await this.req('POST', this.repoPath('/git/refs'), { ref: `refs/heads/${this.dataBranch}`, sha: base }, undefined, [422]);
        }
        this.dataReady = true;
    }

    private async putData(rel: string, content: string, message: string): Promise<void> {
        await this.ensureData();
        const full = this.full(rel);
        const cur = await this.req('GET', this.repoPath(`/contents/${this.enc(full)}?ref=${encodeURIComponent(this.dataBranch)}`), undefined, undefined, [404]);
        const sha = cur.status === 404 ? undefined : (await cur.json() as Obj).sha;
        await this.req('PUT', this.repoPath(`/contents/${this.enc(full)}`), { message, content: Buffer.from(content, 'utf8').toString('base64'), branch: this.dataBranch, ...(sha ? { sha } : {}) });
    }

    async putObservation(b: ObservationBatch): Promise<void> {
        await this.putData(obsName(b), JSON.stringify(b) + '\n', `learning: observations ${b.id}`);
    }

    private async dataTree(): Promise<Array<{ path: string; sha: string }>> {
        await this.ensureData();
        const r = await this.req('GET', this.repoPath(`/git/trees/${encodeURIComponent(this.dataBranch)}?recursive=1`));
        const blobs = ((await r.json() as Obj).tree as Obj[]).filter(t => t.type === 'blob');
        const out = new Map<string, string>();
        for (const prefix of this.dataFolders.map(f => this.full('', f))) {
            for (const t of blobs.filter(b => String(b.path).startsWith(prefix))) {
                const rel = String(t.path).slice(prefix.length);
                if (!out.has(rel)) { out.set(rel, String(t.sha)); }
            }
        }
        return [...out].map(([path, sha]) => ({ path, sha }));
    }

    async listObservations(): Promise<string[]> {
        return (await this.dataTree()).map(t => t.path).filter(p => p.startsWith('learning/observations/') && p.endsWith('.json')).sort();
    }

    async readObservations(names: string[]): Promise<ObservationBatch[]> {
        const tree = new Map((await this.dataTree()).map(t => [t.path, t.sha]));
        const out: ObservationBatch[] = [];
        for (const n of names) {
            const sha = tree.get(n);
            if (!sha) { continue; }
            const r = await this.req('GET', this.repoPath(`/git/blobs/${sha}`), undefined, 'application/vnd.github.raw+json');
            const text = await r.text();
            if (text.length > MAX_OBSERVATION_BYTES) { continue; }
            try { out.push(JSON.parse(text) as ObservationBatch); } catch { /* skip a broken batch */ }
        }
        return out;
    }

    private async readData<T>(rel: string): Promise<T | undefined> {
        await this.ensureData();
        for (const folder of this.dataFolders) {
            const t = await this.raw(rel, this.dataBranch, folder);
            if (t) { try { return JSON.parse(t) as T; } catch { return undefined; } }
        }
        return undefined;
    }

    async readState(): Promise<LearnerState> { return normalizeState(await this.readData<LearnerState>('learning/state.json')); }
    async writeState(s: LearnerState): Promise<void> { await this.putData('learning/state.json', JSON.stringify(s, null, 2) + '\n', 'learning: state'); }

    async writeRun(r: LearningRunReport): Promise<void> {
        await this.putData(`learning/runs/${r.startedAt.replace(/[^0-9]/g, '').slice(0, 14)}-${r.runId.slice(-6)}.json`, JSON.stringify(r, null, 2) + '\n', `learning: run ${r.runId}`);
    }

    async listRuns(limit: number): Promise<LearningRunReport[]> {
        const names = (await this.dataTree()).map(t => t.path).filter(p => p.startsWith('learning/runs/')).sort().reverse().slice(0, limit);
        const out: LearningRunReport[] = [];
        for (const n of names) { const r = await this.readData<LearningRunReport>(n); if (r) { out.push(r); } }
        return out;
    }

    async writeProposal(p: ProposalRecord, md: string): Promise<void> {
        await this.putData(`learning/proposals/${p.proposal}.json`, JSON.stringify(p, null, 2) + '\n', `learning: ${p.proposal} ${p.status}`);
        await this.putData(`learning/proposals/${p.proposal}.md`, md, `learning: ${p.proposal}`);
    }

    async acquireLease(holder: string, ttlMs: number): Promise<boolean> {
        await this.ensureData();
        const full = this.full('learning/lease.json');
        const cur = await this.req('GET', this.repoPath(`/contents/${this.enc(full)}?ref=${encodeURIComponent(this.dataBranch)}`), undefined, undefined, [404]);
        let sha: string | undefined;
        if (cur.status !== 404) {
            const j = await cur.json() as Obj;
            sha = j.sha;
            try {
                const l = JSON.parse(Buffer.from(String(j.content), 'base64').toString('utf8')) as { holder: string; expires: number };
                if (l.holder !== holder && l.expires > Date.now()) { return false; }
            } catch { /* broken lease = free */ }
        }
        // The sha makes this a compare-and-swap: a concurrent writer gets 409 and loses.
        const r = await this.req('PUT', this.repoPath(`/contents/${this.enc(full)}`), {
            message: `learning: lease ${holder}`, branch: this.dataBranch, ...(sha ? { sha } : {}),
            content: Buffer.from(JSON.stringify({ holder, expires: Date.now() + ttlMs }), 'utf8').toString('base64'),
        }, undefined, [409, 422]);
        return r.ok;
    }

    async releaseLease(holder: string): Promise<void> {
        try {
            await this.putData('learning/lease.json', JSON.stringify({ holder: '', expires: 0 }), `learning: release lease ${holder}`);
        } catch { /* expires on its own */ }
    }

    async openReview(prefix: string): Promise<string | undefined> {
        const prs = await (await this.req('GET', this.repoPath(`/pulls?state=open&base=${encodeURIComponent(this.branch)}&per_page=100`))).json() as Obj[];
        const hit = (Array.isArray(prs) ? prs : []).find(p => String(p?.head?.ref ?? '').startsWith(prefix) && p?.head?.repo?.full_name?.toLowerCase() === `${this.owner}/${this.repo}`.toLowerCase());
        return typeof hit?.html_url === 'string' ? hit.html_url : undefined;
    }

    async publish(req: PublishRequest): Promise<PublishResult> {
        const head = await this.headSha(this.branch);
        if (!head) { throw new Error(`Branch ${this.branch} not found`); }
        if (req.baseRef && head !== req.baseRef) {
            const v = await this.raw('VERSION', this.branch);
            if (v && v.trim() !== req.baseVersion) { throw new Error(`${this.branch} moved from ${req.baseVersion} to ${v.trim()} during the run — the change is rebuilt next run`); }
        }
        const commit = await (await this.req('GET', this.repoPath(`/git/commits/${head}`))).json() as Obj;
        const tree: Obj[] = [];
        for (const [rel, content] of Object.entries(req.files)) {
            if (content === null) { tree.push({ path: this.full(rel), mode: '100644', type: 'blob', sha: null }); continue; }
            const blob = await (await this.req('POST', this.repoPath('/git/blobs'), { content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' })).json() as Obj;
            tree.push({ path: this.full(rel), mode: '100644', type: 'blob', sha: blob.sha });
        }
        const newTree = await (await this.req('POST', this.repoPath('/git/trees'), { base_tree: commit.tree.sha, tree })).json() as Obj;
        const newCommit = await (await this.req('POST', this.repoPath('/git/commits'), { message: `${req.title}\n\n${req.body.slice(0, 4000)}`, tree: newTree.sha, parents: [head] })).json() as Obj;
        await this.req('POST', this.repoPath('/git/refs'), { ref: `refs/heads/${req.branch}`, sha: newCommit.sha });
        const pr = await (await this.req('POST', this.repoPath('/pulls'), { title: req.title, head: req.branch, base: this.branch, body: req.body, maintainer_can_modify: true })).json() as Obj;
        await this.req('POST', this.repoPath(`/issues/${pr.number}/labels`), { labels: ['skill-learning'] }, undefined, [403, 404, 422]);
        if (!req.auto) { return { merged: false, pullRequest: pr.html_url, branch: req.branch, note: 'Waiting for the skill owners to review the pull request' }; }
        // Prefer auto-merge (merges once the required checks pass); fall back to a direct merge.
        const gql = await this.req('POST', `${this.api}/graphql`, {
            query: 'mutation($id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:SQUASH}){pullRequest{number}}}',
            variables: { id: pr.node_id },
        }, undefined, [400, 401, 403, 422]);
        const g = gql.ok ? await gql.json() as Obj : { errors: [{ message: `${gql.status}` }] };
        if (!g.errors) { return { merged: false, pullRequest: pr.html_url, note: 'Auto-merge is on: it merges when the central CI passes' }; }
        const m = await this.req('PUT', this.repoPath(`/pulls/${pr.number}/merge`), { merge_method: 'squash' }, undefined, [403, 405, 409, 422]);
        if (m.ok) { return { merged: true, version: req.version, pullRequest: pr.html_url }; }
        return { merged: false, pullRequest: pr.html_url, note: 'The branch rules need checks or a review before it merges' };
    }
}

/** Reads every published proposal record of a checkout (newest first). */
export function readProposals(checkoutRoot: string, limit = 50): ProposalRecord[] {
    const d = path.join(checkoutRoot, 'learning', 'proposals');
    if (!fs.existsSync(d)) { return []; }
    return fs.readdirSync(d).filter(f => f.endsWith('.json')).sort().reverse().slice(0, limit)
        .map(f => tryReadJson<ProposalRecord>(path.join(d, f))).filter(isProposal);
}

/** Proposal files are shared data: only well-formed records are shown or used. */
export function isProposal(x: unknown): x is ProposalRecord {
    const p = x as ProposalRecord;
    return !!p && typeof p === 'object' && typeof p.proposal === 'string' && typeof p.status === 'string' && typeof p.createdAt === 'string'
        && !!p.cluster && typeof p.cluster === 'object' && typeof p.cluster.title === 'string' && typeof p.cluster.kind === 'string'
        && typeof p.cluster.support === 'number' && typeof p.cluster.distinctUsers === 'number' && Array.isArray(p.cluster.evidence)
        && (p.draft === undefined || (typeof p.draft === 'object' && Array.isArray(p.draft.operations)))
        && (p.gate === undefined || (typeof p.gate === 'object' && Array.isArray(p.gate.checks)));
}

export function readReleases(checkoutRoot: string): ReleaseRecord[] {
    const d = path.join(checkoutRoot, 'learning', 'releases');
    if (!fs.existsSync(d)) { return []; }
    return fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => tryReadJson<ReleaseRecord>(path.join(d, f)))
        .filter((x): x is ReleaseRecord => !!x && typeof x.version === 'string' && typeof x.parent === 'string' && Array.isArray(x.files) && Array.isArray(x.targets) && x.targets.every(t => typeof t === 'string'));
}
