/**
 * A GitHub skills hub read through the user's own Git login — the same as `git pull` (Git Credential Manager
 * or whatever credential helper Git is set up with). The extension only runs `git`: it never sees, asks for,
 * copies or stores a token, so an organization's single sign-on applies exactly as it does for git itself.
 *
 * Download-only for the shared loop: sharing observations and the shared learning runs need the GitHub API and
 * are off here. One write exists: a change learned from the engineer's own workflow is pushed as a new
 * `learning/…` review branch (`git push`, as the engineer) — never to the published branch, never merged.
 *
 * Hardening: `git` is run without a shell, with fixed arguments built only from validated settings; the local
 * copy is a bare repository inside the extension's own storage (no working tree; it has no hooks of its own —
 * a push runs the user's own global Git hooks, as any push does); prompts are off (a background sync never
 * opens a sign-in window); only https is allowed for github.com.
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import { safeJoin } from './fsutil';
import { readTar } from './tar';
import { inCheckout, parsePolicy, POLICY_FILE, type CheckoutResult, type Hub, type PublishRequest, type PublishResult } from './hub';
import type { Manifest } from './derived';
import type { LearnerState, LearningPolicy, LearningRunReport } from './types';

export interface GitCliHubOptions {
    /** owner/repo on GitHub. */
    repository: string;
    branch?: string;
    /** Folder of the skills repo inside the repository ('' when the repository is the skills repo). */
    path?: string;
    /** GitHub login whose Git credential is used (chooses the account when Git knows several). */
    account?: string;
    /** Where the local fetch-only copy is kept (inside the extension's storage). */
    cacheDir: string;
    /** Tests point this at a local folder of bare repositories; real use is always https://github.com. */
    urlBase?: string;
    gitPath?: string;
}

/** owner/repo, branch, folder and login as GitHub allows them (also used to check what hub discovery finds). */
export const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!-)[A-Za-z0-9._-]{1,100}$/;
export const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\.lock$)[A-Za-z0-9._/-]{1,200}(?<![/.])$/;
export const SUBPATH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;
export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62})$/;
/** A file of the skills repo a learned change may write (no "..", no leading "/", plain characters only). */
const REPO_FILE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._/-]{1,300}$/;
const REF = 'refs/hub/head';
const DOWNLOAD_ONLY = 'The skills hub is reached through your Git login (download-only): sharing and learning changes are off in this mode';

export class GitCliHub implements Hub {
    readonly kind = 'github' as const;
    private readonly owner: string;
    private readonly repo: string;
    private readonly branch: string;
    private readonly sub: string;
    private readonly url: string;
    private fetched?: Promise<string>;

    constructor(private readonly opts: GitCliHubOptions) {
        const repository = opts.repository.trim();
        if (!REPO.test(repository) || repository.includes('..')) { throw new Error(`Not a GitHub repository: "${repository}" (expected owner/repo)`); }
        [this.owner, this.repo] = repository.split('/');
        this.branch = (opts.branch || 'main').trim();
        if (!BRANCH.test(this.branch)) { throw new Error(`Not a valid branch name: "${this.branch}"`); }
        this.sub = (opts.path ?? '').trim().replace(/^\/+|\/+$/g, '');
        if (this.sub && !SUBPATH.test(this.sub)) { throw new Error(`Not a valid folder in the repository: "${this.sub}"`); }
        const base = (opts.urlBase ?? 'https://github.com').replace(/\/+$/, '');
        const account = (opts.account ?? '').trim();
        if (account && !LOGIN.test(account)) { throw new Error(`Not a GitHub login: "${account}"`); }
        // The login in the URL makes Git use that account's saved credential (never a password in the URL).
        this.url = base.startsWith('https://') && account ? `${base.replace('https://', `https://${encodeURIComponent(account)}@`)}/${this.owner}/${this.repo}.git` : `${base}/${this.owner}/${this.repo}.git`;
    }

    get label(): string { return `github.com/${this.owner}/${this.repo}${this.sub ? `/${this.sub}` : ''} (${this.branch}) via Git`; }

    private full(rel: string): string { return this.sub ? `${this.sub}/${rel}` : rel; }

    private git(args: string[], maxBuffer = 4 * 1024 * 1024, extra: { input?: string; env?: Record<string, string> } = {}): Promise<Buffer> {
        // No prompts of any kind: a background sync must never open a sign-in window or wait for input.
        const env: NodeJS.ProcessEnv = { ...process.env, ...extra.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' };
        return new Promise((resolve, reject) => {
            const child = execFile(this.opts.gitPath || 'git', args, { env, encoding: 'buffer', maxBuffer, windowsHide: true, timeout: 5 * 60_000 }, (err, stdout, stderr) => {
                if (err) { reject(new GitError(String(stderr ?? '').trim() || (err as Error).message)); } else { resolve(stdout); }
            });
            if (extra.input !== undefined) { child.stdin?.end(extra.input, 'utf8'); } else { child.stdin?.end(); }
        });
    }

    /** Only https for github.com (no other transport, no redirect to one). */
    private protocolArgs(): string[] {
        return this.url.startsWith('https://') ? ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always'] : [];
    }

    /** Fetches the published branch once per hub object (one sync), into the local bare copy. */
    private ensureFetched(): Promise<string> {
        this.fetched ??= (async () => {
            const dir = this.opts.cacheDir;
            try {
                if (!fs.existsSync(path.join(dir, 'HEAD'))) {
                    fs.mkdirSync(dir, { recursive: true });
                    await this.git(['init', '--bare', '--quiet', dir]);
                }
                await this.git(['-C', dir, ...this.protocolArgs(), 'fetch', '--depth=1', '--no-tags', '--quiet', '--no-write-fetch-head', this.url, `+refs/heads/${this.branch}:${REF}`]);
            } catch (e) {
                throw new Error(explain((e as Error).message, `${this.owner}/${this.repo}`, this.branch, this.opts.account));
            }
            return (await this.git(['-C', dir, 'rev-parse', '--verify', `${REF}^{commit}`])).toString('utf8').trim();
        })();
        this.fetched.catch(() => { this.fetched = undefined; });
        return this.fetched;
    }

    /** A published file, or undefined when it does not exist on the branch. */
    private async show(rel: string): Promise<string | undefined> {
        await this.ensureFetched();
        try { return (await this.git(['-C', this.opts.cacheDir, 'cat-file', 'blob', `${REF}:${this.full(rel)}`], 64 * 1024 * 1024)).toString('utf8'); } catch { return undefined; }
    }

    async manifest(): Promise<Manifest | undefined> {
        const t = await this.show('skills-manifest.json');
        return t ? JSON.parse(t.replace(/^﻿/, '')) as Manifest : undefined;
    }

    async checkout(dest: string, mode: 'full' | 'light'): Promise<CheckoutResult> {
        const sha = await this.ensureFetched();
        const tar = await this.git(['-C', this.opts.cacheDir, 'archive', '--format=tar', REF, ...(this.sub ? ['--', this.sub] : [])], 1024 * 1024 * 1024);
        let n = 0;
        for (const f of readTar(new Uint8Array(tar.buffer, tar.byteOffset, tar.byteLength))) {
            if (this.sub && !f.path.startsWith(`${this.sub}/`)) { continue; }
            const rel = this.sub ? f.path.slice(this.sub.length + 1) : f.path;
            if (!rel || !inCheckout(rel, mode)) { continue; }
            const to = safeJoin(dest, rel);
            if (!to) { throw new Error(`The skills hub has an unsafe file path (${JSON.stringify(rel.slice(0, 120))}) — the sync was stopped; a hub owner must check the repository`); }
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.writeFileSync(to, f.data);
            n++;
        }
        const version = fs.existsSync(path.join(dest, 'VERSION')) ? fs.readFileSync(path.join(dest, 'VERSION'), 'utf8').trim() : '0.0.0';
        return { version, ref: sha, files: n };
    }

    async policyFile(): Promise<string | undefined> { return this.show(POLICY_FILE); }
    async policy(): Promise<LearningPolicy> { return parsePolicy(await this.policyFile()); }

    // The shared loop's data area is not reachable in this mode: nothing of it is ever written.
    async putObservation(): Promise<void> { throw new Error(DOWNLOAD_ONLY); }
    async listObservations(): Promise<string[]> { return []; }
    async readObservations(): Promise<never[]> { return []; }
    async readState(): Promise<LearnerState> { return { schemaVersion: 1, processed: [], handled: {} }; }
    async writeState(): Promise<void> { throw new Error(DOWNLOAD_ONLY); }
    async writeRun(): Promise<void> { throw new Error(DOWNLOAD_ONLY); }
    async listRuns(): Promise<LearningRunReport[]> { return []; }
    async writeProposal(): Promise<void> { throw new Error(DOWNLOAD_ONLY); }
    async acquireLease(): Promise<boolean> { return false; }
    async releaseLease(): Promise<void> { /* nothing held */ }

    private comparePage(branch: string): string | undefined {
        const github = !this.opts.urlBase || /^https:\/\/github\.com\/?$/.test(this.opts.urlBase);
        return github ? `https://github.com/${this.owner}/${this.repo}/compare/${this.branch}...${branch}?expand=1` : undefined;
    }

    /** Git knows branches, not pull requests: a review branch that still exists counts as open. */
    async openReview(prefix: string): Promise<string | undefined> {
        if (!BRANCH.test(prefix) || !prefix.startsWith('learning/')) { return undefined; }
        const out = (await this.git([...this.protocolArgs(), 'ls-remote', '--heads', this.url, `refs/heads/${prefix}*`])).toString('utf8');
        const branch = /\trefs\/heads\/(\S+)/.exec(out)?.[1];
        return branch && BRANCH.test(branch) ? this.comparePage(branch) : undefined;
    }

    /**
     * Pushes a learned change as a new review branch `learning/…`, committed on top of the published commit it
     * was built on, with the engineer's own Git identity and login (`git push`, prompts off). Never pushes to
     * the published branch and never merges: the skill owners open the pull request, CI validates it, they merge.
     */
    async publish(req: PublishRequest): Promise<PublishResult> {
        const branch = (req.branch ?? '').trim();
        if (!BRANCH.test(branch) || !branch.startsWith('learning/') || branch === this.branch) { throw new Error(`Not a learning branch: "${branch}"`); }
        const head = await this.ensureFetched();
        const parent = req.baseRef && /^[0-9a-f]{40}$/.test(req.baseRef) ? req.baseRef : head;
        const dir = this.opts.cacheDir;
        // A private index for this commit only (the bare copy has no working tree).
        const env = { GIT_INDEX_FILE: path.join(dir, `learning-index-${randomBytes(6).toString('hex')}`) };
        try {
            await this.git(['-C', dir, 'read-tree', parent], undefined, { env });
            const entries: string[] = [];
            for (const [rel, content] of Object.entries(req.files)) {
                if (!REPO_FILE.test(rel)) { throw new Error(`The learned change has an unsafe file path (${JSON.stringify(rel.slice(0, 120))}) — nothing was pushed`); }
                // Mode 0 removes the path from the index (no work tree needed, unlike --force-remove).
                if (content === null) { entries.push(`0 ${'0'.repeat(parent.length)}\t${this.full(rel)}`); continue; }
                const blob = (await this.git(['-C', dir, 'hash-object', '-w', '--stdin'], undefined, { input: content })).toString('utf8').trim();
                entries.push(`100644 ${blob}\t${this.full(rel)}`);
            }
            if (entries.length) { await this.git(['-C', dir, 'update-index', '--index-info'], undefined, { env, input: entries.join('\n') + '\n' }); }
            const tree = (await this.git(['-C', dir, 'write-tree'], undefined, { env })).toString('utf8').trim();
            const commit = (await this.git(['-C', dir, 'commit-tree', tree, '-p', parent, '-F', '-'], undefined, { input: `${req.title}\n\n${req.body.slice(0, 4000)}\n` })).toString('utf8').trim();
            await this.git(['-C', dir, ...this.protocolArgs(), 'push', '--quiet', this.url, `${commit}:refs/heads/${branch}`]);
        } catch (e) {
            throw new Error(explainPush((e as Error).message, `${this.owner}/${this.repo}`, this.opts.account));
        } finally {
            try { fs.rmSync(env.GIT_INDEX_FILE, { force: true }); } catch { /* */ }
        }
        return {
            merged: false,
            branch,
            // GitHub's own page to open the pull request (base = the published branch).
            pullRequest: this.comparePage(branch),
            note: `Pushed to the review branch ${branch} with your Git login — it reaches everyone once the pull request is validated and merged`,
        };
    }
}

class GitError extends Error {}

/** A short, actionable message for a failed learning-branch push (git's own text never contains a token). */
function explainPush(stderr: string, repo: string, account?: string): string {
    if (/Not a learning branch|unsafe file path/.test(stderr)) { return stderr; }
    if (/Author identity unknown|Please tell me who you are|empty ident/i.test(stderr)) {
        return 'Git does not know your name and email yet — the learning branch is committed as you. Set them once (git config --global user.name / user.email) and try again.';
    }
    if (/403|permission|denied|protected branch|not allowed/i.test(stderr)) {
        return `Your Git login${account ? ` (${account})` : ''} cannot push branches to ${repo}. Ask the skill owners for write access to the hub repository.`;
    }
    if (/could not read Username|terminal prompts disabled|Authentication failed|credential|SAML|SSO/i.test(stderr)) {
        return `Git is not signed in to GitHub${account ? ` for ${account}` : ''}, or that sign-in is not approved for the organization. Run "git fetch" once in a terminal for ${repo} (Git Credential Manager signs you in), then try again.`;
    }
    if (/ENOENT|not recognized|spawn/i.test(stderr)) { return 'Git was not found — install Git or add it to PATH.'; }
    return `git push failed: ${stderr.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`;
}

/** A short, actionable message for a failed fetch (git's own text is kept, it never contains a token). */
function explain(stderr: string, repo: string, branch: string, account?: string): string {
    const who = account ? ` for the GitHub account ${account}` : '';
    if (/could not read Username|terminal prompts disabled|Authentication failed|credential|403|SAML|SSO/i.test(stderr)) {
        return `Git is not signed in to GitHub${who}, or that sign-in is not approved for the organization. Run "git fetch" once in a terminal for ${repo} (Git Credential Manager signs you in), then Retry.`;
    }
    if (/Repository not found|not found|404/i.test(stderr)) { return `Git cannot see ${repo}${who} — check the repository name and that this account has access.`; }
    if (/couldn't find remote ref|no such remote ref/i.test(stderr)) { return `Branch ${branch} not found in ${repo}.`; }
    if (/ENOENT|not recognized|spawn/i.test(stderr)) { return 'Git was not found — install Git or add it to PATH.'; }
    return `git fetch failed: ${stderr.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`;
}
