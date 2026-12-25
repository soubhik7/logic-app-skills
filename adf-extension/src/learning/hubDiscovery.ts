/**
 * Finds the shared skills hub on GitHub, so nobody has to type owner/repo, branch and folder by hand.
 *
 *  - Local hints (no network): the hub settings already saved, the GitHub remotes of the workspace's own Git
 *    clones (read from .git/config; git is not run), and a checkout of the hub inside such a clone.
 *  - GitHub, through VS Code's own sign-in only: the repositories an account can open, and a check that a
 *    repository really holds a hub, meaning a folder with skills-manifest.json next to skills/. The skills must be
 *    those of this builder: one repository can hold the hubs of several products side by side.
 *
 * Safety: the token is only ever sent to api.github.com (page links are built here, never taken from a response);
 * every owner/repo, branch and folder is checked against GitHub's own name rules before it is used in a URL or
 * saved; Git config files are read with a size cap and nothing in them is run; answers are capped in size and time.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CATALOG_SKILL, FORMER_SKILLS_REPOS, SKILLS_REPO, USER_AGENT } from './domain';
import { BRANCH, REPO, SUBPATH } from './gitCliHub';
import { SsoRequiredError, ssoUrl } from './hub';

/** Where a hub lives on GitHub: what the hub.repository, hub.branch and hub.path settings hold. */
export interface HubLocation { repository: string; branch: string; path: string }

export type HubHintSource = 'settings' | 'workspace' | 'folder';

/** A repository the hub may be in, found without the network. */
export interface HubHint {
    repository: string;
    /** Folder of the hub in the repository, when known ('' = the repository root). */
    path?: string;
    branch?: string;
    source: HubHintSource;
    /** True when a checkout of the hub was found on disk (not just a GitHub remote). */
    localCheckout?: boolean;
}

export interface RepoInfo {
    fullName: string;
    private: boolean;
    defaultBranch: string;
    description: string;
    pushedAt: string;
    archived: boolean;
}

export type HubCheck =
    | { found: true; location: HubLocation; repo: RepoInfo }
    | { found: false; reason: 'no-access' | 'empty' | 'not-a-hub'; repo?: RepoInfo };

const API = 'https://api.github.com';
const MANIFEST = 'skills-manifest.json';
const MAX_GIT_CONFIG_BYTES = 256 * 1024;
/** Folders of one repository probed for the hub layout, at most. */
const MAX_DIR_PROBES = 8;

// ── Local hints ─────────────────────────────────────────────────────────────

/** owner/repo of a github.com remote URL (https, ssh or scp-like); undefined for any other host or a malformed name. */
export function parseGitHubRemote(url: string): string | undefined {
    const u = url.trim();
    const m = /^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?github\.com(?::\d{1,5})?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(u)
        ?? /^(?:[A-Za-z0-9_.-]+@)?github\.com:\/?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(u);
    if (!m) { return undefined; }
    const repo = `${m[1]}/${m[2]}`;
    return REPO.test(repo) && !repo.includes('..') ? repo : undefined;
}

/** [remote "name"] url = … entries of a Git config file. */
export function parseGitConfigRemotes(text: string): Array<{ name: string; url: string }> {
    const out: Array<{ name: string; url: string }> = [];
    let remote: string | undefined;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith(';')) { continue; }
        const section = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
        if (section) { remote = section[1].toLowerCase() === 'remote' ? section[2] : undefined; continue; }
        if (remote === undefined) { continue; }
        const kv = /^url\s*=\s*(.*)$/i.exec(line);
        if (kv) { out.push({ name: remote, url: kv[1].replace(/^"(.*)"$/, '$1').trim() }); }
    }
    return out;
}

function readSmall(file: string, max: number): string | undefined {
    try {
        const st = fs.statSync(file);
        return st.isFile() && st.size <= max ? fs.readFileSync(file, 'utf8') : undefined;
    } catch { return undefined; }
}

/** The Git directory a `.git` entry stands for: the folder itself, or the one a worktree/submodule `.git` file names. */
function gitDirOf(top: string): string | undefined {
    const dotGit = path.join(top, '.git');
    let st: fs.Stats;
    try { st = fs.lstatSync(dotGit); } catch { return undefined; }
    if (st.isDirectory()) { return dotGit; }
    if (!st.isFile()) { return undefined; }
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readSmall(dotGit, 4096) ?? '');
    if (!m) { return undefined; }
    const dir = path.resolve(top, m[1]);
    // A worktree keeps the shared config (with the remotes) in its common directory.
    const common = readSmall(path.join(dir, 'commondir'), 4096)?.trim();
    return common ? path.resolve(dir, common) : dir;
}

export interface GitClone { top: string; repositories: string[] }

/** The Git clone a folder is in (searching upwards) and its GitHub repositories, origin first. */
export function gitCloneOf(start: string, maxUp = 8): GitClone | undefined {
    let dir = path.resolve(start);
    for (let i = 0; i <= maxUp; i++) {
        const gitDir = gitDirOf(dir);
        if (gitDir) {
            const remotes = parseGitConfigRemotes(readSmall(path.join(gitDir, 'config'), MAX_GIT_CONFIG_BYTES) ?? '');
            const rank = (n: string) => (n === 'origin' ? 0 : n === 'upstream' ? 1 : 2);
            const repos: string[] = [];
            for (const r of remotes.sort((a, b) => rank(a.name) - rank(b.name))) {
                const repo = parseGitHubRemote(r.url);
                if (repo && !repos.some(x => x.toLowerCase() === repo.toLowerCase())) { repos.push(repo); }
            }
            return { top: dir, repositories: repos };
        }
        const up = path.dirname(dir);
        if (up === dir) { break; }
        dir = up;
    }
    return undefined;
}

const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isHubDir = (d: string) => isFile(path.join(d, MANIFEST)) && isDir(path.join(d, 'skills', CATALOG_SKILL));

/** Folders of a clone (relative, '/'-separated) that hold a hub checkout: the root, its direct sub-folders and `inside` itself. */
export function localHubPaths(top: string, inside?: string): string[] {
    const out: string[] = [];
    const add = (rel: string) => { if ((rel === '' || SUBPATH.test(rel)) && !out.includes(rel)) { out.push(rel); } };
    if (inside) {
        const rel = path.relative(top, inside).split(path.sep).join('/');
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && isHubDir(inside)) { add(rel); }
    }
    if (isHubDir(top)) { add(''); }
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(top, { withFileTypes: true }); } catch { /* unreadable */ }
    for (const e of entries.slice(0, 500)) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') { continue; }
        if (isHubDir(path.join(top, e.name))) { add(e.name); }
    }
    return out;
}

/**
 * Repositories the hub may be in, most likely first: the saved settings, then the workspace folders' Git clones
 * (a checkout of the hub found on disk before a bare remote), then the clone the folder hub points into.
 */
export function localHubHints(input: { settings?: { repository: string; branch?: string; path?: string }; folders: string[]; folderHub?: string }): HubHint[] {
    const out: HubHint[] = [];
    const add = (h: HubHint) => {
        if (!REPO.test(h.repository) || h.repository.includes('..')) { return; }
        if (h.path && !SUBPATH.test(h.path)) { return; }
        if (h.branch && !BRANCH.test(h.branch)) { h = { ...h, branch: undefined }; }
        const same = out.find(x => x.repository.toLowerCase() === h.repository.toLowerCase() && (x.path ?? '') === (h.path ?? ''));
        if (same) { same.localCheckout ||= h.localCheckout; return; }
        // A bare remote is dropped once the same repository is known with its hub folder.
        if (h.path === undefined && out.some(x => x.repository.toLowerCase() === h.repository.toLowerCase())) { return; }
        out.push(h);
    };
    const s = input.settings;
    if (s?.repository) { add({ repository: s.repository.trim(), branch: s.branch?.trim() || undefined, path: (s.path ?? '').trim().replace(/^\/+|\/+$/g, ''), source: 'settings' }); }
    const fromFolder = (folder: string, source: HubHintSource) => {
        const clone = gitCloneOf(folder);
        if (!clone?.repositories.length) { return; }
        const paths = localHubPaths(clone.top, folder);
        for (const repository of clone.repositories) {
            for (const p of paths) { add({ repository, path: p, source, localCheckout: true }); }
            if (!paths.length) { add({ repository, source }); }
        }
    };
    for (const f of input.folders) { fromFolder(f, 'workspace'); }
    if (input.folderHub) { fromFolder(input.folderHub, 'folder'); }
    // A checkout found on disk is the stronger hint (after what the settings already say).
    const rank = (h: HubHint) => (h.source === 'settings' ? 0 : h.localCheckout ? 1 : 2);
    return out.map((h, i) => ({ h, i })).sort((a, b) => rank(a.h) - rank(b.h) || a.i - b.i).map(x => x.h);
}

/** How much a repository or folder name looks like a skills hub (0 = not at all). */
export function hubNameScore(name: string): number {
    const n = name.toLowerCase();
    if ([SKILLS_REPO, ...FORMER_SKILLS_REPOS].some(x => n === x || n.endsWith(`/${x}`))) { return 3; }
    if (/skill/.test(n)) { return 2; }
    return /hub|learning|catalog/.test(n) ? 1 : 0;
}

/** Likely hubs first, then the most recently pushed. */
export function rankRepos(repos: RepoInfo[]): RepoInfo[] {
    return [...repos].sort((a, b) => hubNameScore(b.fullName.split('/')[1]) - hubNameScore(a.fullName.split('/')[1]) || b.pushedAt.localeCompare(a.pushedAt) || a.fullName.localeCompare(b.fullName));
}

// ── GitHub ──────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

function repoInfo(x: unknown): RepoInfo | undefined {
    const o = x as Obj;
    if (!o || typeof o !== 'object' || typeof o.full_name !== 'string' || !REPO.test(o.full_name) || o.full_name.includes('..')) { return undefined; }
    const branch = typeof o.default_branch === 'string' && BRANCH.test(o.default_branch) ? o.default_branch : 'main';
    return {
        fullName: o.full_name,
        private: o.private === true,
        defaultBranch: branch,
        description: typeof o.description === 'string' ? o.description.replace(/\s+/g, ' ').slice(0, 200) : '',
        pushedAt: typeof o.pushed_at === 'string' ? o.pushed_at : '',
        archived: o.archived === true,
    };
}

const enc = (rel: string) => rel.split('/').map(encodeURIComponent).join('/');

export interface DiscoveryOptions {
    /** The VS Code GitHub session's token; sent to api.github.com only. */
    token: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
}

export class GitHubDiscovery {
    constructor(private readonly o: DiscoveryOptions) {}

    private async get(p: string, allow: number[] = [], owner?: string): Promise<Response> {
        const res = await (this.o.fetchImpl ?? fetch)(`${API}${p}`, {
            method: 'GET',
            headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': USER_AGENT, Authorization: `Bearer ${this.o.token}` },
            signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
        });
        // A redirect may only ever land on the API itself.
        if (res.url && !res.url.startsWith(`${API}/`)) { throw new Error('GitHub answered from an unexpected address — the request was stopped'); }
        if (res.ok || allow.includes(res.status)) { return res; }
        let msg = '';
        try { msg = String(((await res.json()) as Obj).message ?? '').replace(/\s+/g, ' ').slice(0, 300); } catch { /* not JSON */ }
        const sso = res.headers.get('x-github-sso') ?? '';
        if (res.status === 403 && (/^\s*required\b/i.test(sso) || /\bSAML\b/i.test(msg))) { throw new SsoRequiredError(owner ?? 'organization', ssoUrl(sso, msg)); }
        if (res.status === 401) { throw new Error('GitHub did not accept this account\'s VS Code sign-in (expired or revoked) — sign in again'); }
        if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') { throw new Error('GitHub\'s API rate limit was reached — try again in a few minutes'); }
        throw new Error(`GitHub ${p.split('?')[0]} failed: ${`${res.status} ${msg.replace(/https?:\/\/\S+/g, '').trim()}`.trim()}`);
    }

    /** The repositories the account can open (its own, as a collaborator and of its organizations), at most `max`. */
    async listRepos(max = 500): Promise<{ repos: RepoInfo[]; ssoHidden: boolean; more: boolean }> {
        const limit = Math.max(1, Math.min(max, 1000));
        const repos: RepoInfo[] = [];
        let ssoHidden = false;
        for (let page = 1; page <= Math.ceil(limit / 100); page++) {
            const r = await this.get(`/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`);
            // An organization with SAML single sign-on hides its repositories from a sign-in it has not approved.
            if (/partial-results/i.test(r.headers.get('x-github-sso') ?? '')) { ssoHidden = true; }
            const list = await r.json() as unknown;
            if (!Array.isArray(list)) { break; }
            for (const x of list) { const info = repoInfo(x); if (info) { repos.push(info); } }
            if (list.length < 100) { return { repos: repos.slice(0, limit), ssoHidden, more: false }; }
        }
        return { repos: repos.slice(0, limit), ssoHidden, more: true };
    }

    /** The repository, or undefined when this account cannot see it. */
    async repo(fullName: string): Promise<RepoInfo | undefined> {
        if (!REPO.test(fullName) || fullName.includes('..')) { throw new Error(`Not a GitHub repository: "${fullName}" (expected owner/repo)`); }
        const r = await this.get(`/repos/${enc(fullName)}`, [404], fullName.split('/')[0]);
        return r.status === 404 ? undefined : repoInfo(await r.json());
    }

    private async listDir(fullName: string, branch: string, dir: string): Promise<Array<{ name: string; type: string }> | undefined> {
        const r = await this.get(`/repos/${enc(fullName)}/contents${dir ? `/${enc(dir)}` : ''}?ref=${encodeURIComponent(branch)}`, [404], fullName.split('/')[0]);
        if (r.status === 404) { return undefined; }
        const list = await r.json() as unknown;
        return Array.isArray(list) ? list.slice(0, 1000).filter((e): e is { name: string; type: string } => !!e && typeof (e as Obj).name === 'string' && typeof (e as Obj).type === 'string') : undefined;
    }

    /**
     * Whether a repository holds a skills hub, and where: `want.path` first (when given), then the root, then the
     * sub-folders whose names look like one (the skills repo's own name, *skill*, …). A hub without the catalog of
     * this builder belongs to another product and is passed over. Reads directory listings only.
     */
    async findHub(fullName: string, want: { branch?: string; path?: string } = {}): Promise<HubCheck> {
        const repo = await this.repo(fullName);
        if (!repo) { return { found: false, reason: 'no-access' }; }
        let branch = want.branch && BRANCH.test(want.branch) ? want.branch : repo.defaultBranch;
        let root = await this.listDir(repo.fullName, branch, '');
        // The settings' branch ("main" by default) may not exist there: the repository's default branch then.
        if (!root && branch !== repo.defaultBranch) { branch = repo.defaultBranch; root = await this.listDir(repo.fullName, branch, ''); }
        if (!root) { return { found: false, reason: 'empty', repo }; }
        const looksLikeHub = (entries: Array<{ name: string; type: string }>) =>
            entries.some(e => e.type === 'file' && e.name === MANIFEST) && entries.some(e => e.type === 'dir' && e.name === 'skills');
        const dirs = root.filter(e => e.type === 'dir' && !e.name.startsWith('.') && SUBPATH.test(e.name)).map(e => e.name);
        const likely = dirs.filter(d => hubNameScore(d) > 0).sort((a, b) => hubNameScore(b) - hubNameScore(a) || a.localeCompare(b));
        const order: string[] = [];
        const wanted = (want.path ?? '').replace(/^\/+|\/+$/g, '');
        if (wanted && SUBPATH.test(wanted)) { order.push(wanted); }
        order.push('', ...likely, ...(dirs.length <= MAX_DIR_PROBES ? dirs : []));
        const tried = new Set<string>();
        for (const p of order) {
            if (tried.has(p) || tried.size > MAX_DIR_PROBES) { continue; }
            tried.add(p);
            const entries = p ? await this.listDir(repo.fullName, branch, p) : root;
            if (entries && looksLikeHub(entries) && await this.listDir(repo.fullName, branch, `${p ? `${p}/` : ''}skills/${CATALOG_SKILL}`)) { return { found: true, location: { repository: repo.fullName, branch, path: p }, repo }; }
        }
        return { found: false, reason: 'not-a-hub', repo };
    }
}
