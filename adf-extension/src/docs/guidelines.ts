/**
 * Project guideline pages — the team's own constraints (naming, environments, approved
 * connectors, logging, error policy…) from GitHub wiki / GitHub files, Confluence (Cloud and Data
 * Center), Azure DevOps wiki, any https page, or a document in the workspace.
 *
 * This module turns a configured link into a fetch, fetches it with the right credentials, and
 * converts it to plain text. It never sends a credential anywhere but the host it was saved for,
 * fetches https only, does not follow a redirect to another host, and caps size and time.
 * The caller PII-redacts the text before it is stored or reaches a prompt. No vscode import.
 */
import { htmlToText } from './documentReader';
import { firstBlock, replaceBlocks, replaceTags } from './scan';

export type GuidelineKind = 'confluence' | 'githubWiki' | 'github' | 'adoWiki' | 'web' | 'file';

/** How strongly the agent applies a guideline page: must (binding, always sent) › high › normal › low (background). */
export type GuidelinePriority = 'must' | 'high' | 'normal' | 'low';
export const GUIDELINE_PRIORITIES: GuidelinePriority[] = ['must', 'high', 'normal', 'low'];

export interface GuidelineSpec {
    /** Link or workspace path as configured. */
    url: string;
    title?: string;
    /** Absent = normal. */
    priority?: GuidelinePriority;
}

export interface ResolvedGuideline {
    kind: GuidelineKind;
    /** What is fetched (REST endpoint, raw file URL) — or the file path for kind "file". */
    target: string;
    /** Host the credentials belong to (lower case), '' for files. */
    host: string;
    /** How to read the response. */
    format: 'confluence' | 'confluenceSearch' | 'adoWiki' | 'auto';
}

export interface Credential {
    /** user:token Basic (Confluence Cloud e-mail + API token) or a bearer token (Confluence DC PAT, others). */
    user?: string;
    token: string;
}

export interface FetchedGuideline {
    title: string;
    text: string;
}

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;
const GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com', 'api.github.com']);

/** Stable short id of a source (used for the tracker and the cache). */
export function guidelineId(url: string): string {
    let h = 0;
    for (let i = 0; i < url.length; i++) { h = (Math.imul(31, h) + url.charCodeAt(i)) | 0; }
    return `g${(h >>> 0).toString(36)}`;
}

/** Normalises the setting: strings or { url, title } objects, trimmed, de-duplicated, at most 25. */
export function parseSources(raw: unknown): GuidelineSpec[] {
    const out: GuidelineSpec[] = [];
    for (const x of Array.isArray(raw) ? raw : []) {
        const o = x && typeof x === 'object' ? x as Partial<GuidelineSpec> : undefined;
        const spec = typeof x === 'string' ? { url: x } : o && typeof o.url === 'string' ? { url: o.url, title: typeof o.title === 'string' ? o.title : undefined, priority: o.priority } : undefined;
        const url = spec?.url.trim();
        if (!url || url.length > 2000 || out.some(p => p.url === url)) { continue; }
        const priority = GUIDELINE_PRIORITIES.includes(spec?.priority as GuidelinePriority) && spec?.priority !== 'normal' ? spec!.priority : undefined;
        out.push({ url, ...(spec?.title?.trim() ? { title: spec.title.trim().slice(0, 120) } : {}), ...(priority ? { priority } : {}) });
        if (out.length >= 25) { break; }
    }
    return out;
}

/**
 * Hosts a guideline link may never name: this machine and link-local / cloud-metadata addresses.
 * A workspace setting can list links, so without this a cloned repo could make the extension call
 * a local service or the instance metadata endpoint and pass the answer to the AI. Private LAN
 * addresses stay allowed (on-premises Confluence). WHATWG URL parsing has already turned decimal / hex /
 * octal IPv4 spellings into dotted form. A DNS name that resolves to such an address is not caught here.
 */
export function isBlockedGuidelineHost(hostname: string): boolean {
    const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (h === 'localhost' || h.endsWith('.localhost') || h === 'metadata.google.internal' || h === 'metadata') { return true; }
    const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
    if (v4) { const a = Number(v4[1]); const b = Number(v4[2]); return a === 0 || a === 127 || (a === 169 && b === 254); }
    if (h.includes(':')) {
        const mapped = /^::ffff:(?:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(h);
        if (mapped?.[1]) { return isBlockedGuidelineHost(mapped[1]); }
        if (mapped?.[2]) { const hi = parseInt(mapped[2], 16); return isBlockedGuidelineHost(`${hi >> 8}.${hi & 255}.0.0`); }
        return h === '::' || h === '::1' || /^fe[89ab][0-9a-f]:/.test(h);
    }
    return false;
}

/** Recognises the kind of a configured link and where to fetch it. Throws a readable error. */
export function resolveGuideline(raw: string): ResolvedGuideline {
    const s = raw.trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) { return { kind: 'file', target: s, host: '', format: 'auto' }; }
    let u: URL;
    try { u = new URL(s); } catch { throw new Error(`Not a valid link: ${s}`); }
    if (u.protocol !== 'https:') { throw new Error(`Only https links are fetched (${u.protocol.replace(':', '')} is not)`); }
    if (u.username || u.password) { throw new Error('Put credentials in Settings ▸ Project guidelines, not in the link'); }
    if (isBlockedGuidelineHost(u.hostname)) { throw new Error('Links to this computer or to a link-local / metadata address are not fetched'); }
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (host === 'github.com' && parts.length >= 3 && parts[2] === 'wiki') {
        const page = parts.slice(3).join('/') || 'Home';
        return { kind: 'githubWiki', target: `https://raw.githubusercontent.com/wiki/${parts[0]}/${parts[1]}/${encodeURI(page)}.md`, host: 'raw.githubusercontent.com', format: 'auto' };
    }
    if (host === 'github.com' && parts.length >= 5 && parts[2] === 'blob') {
        return { kind: 'github', target: `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts.slice(3).map(encodeURIComponent).join('/')}`, host: 'raw.githubusercontent.com', format: 'auto' };
    }
    if (host === 'raw.githubusercontent.com') { return { kind: 'github', target: u.toString(), host, format: 'auto' }; }

    // Azure DevOps wiki: …/{project}/_wiki/wikis/{wiki}/{pageId}/{name}
    const wi = parts.indexOf('_wiki');
    if ((host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) && wi >= 1 && parts[wi + 1] === 'wikis' && parts[wi + 2]) {
        const prefix = parts.slice(0, wi).map(encodeURIComponent).join('/');
        const wiki = encodeURIComponent(parts[wi + 2]);
        const id = parts[wi + 3] && /^\d+$/.test(parts[wi + 3]) ? parts[wi + 3] : undefined;
        const pagePath = u.searchParams.get('pagePath');
        const api = id ? `pages/${id}?includeContent=true&api-version=7.1` : `pages?path=${encodeURIComponent(pagePath || '/')}&includeContent=true&api-version=7.1`;
        return { kind: 'adoWiki', target: `https://${host}/${prefix}/_apis/wiki/wikis/${wiki}/${api}`, host, format: 'adoWiki' };
    }

    // Confluence: Cloud …/wiki/spaces/{KEY}/pages/{id}/…, viewpage.action?pageId=…, DC …/display/{KEY}/{Title}
    const pageId = u.searchParams.get('pageId') ?? (() => { const i = parts.indexOf('pages'); return i >= 0 && /^\d+$/.test(parts[i + 1] ?? '') ? parts[i + 1] : undefined; })();
    const isConfluence = host.endsWith('.atlassian.net') || /confluence/i.test(host) || parts.includes('display') || u.pathname.includes('viewpage.action') || (parts.includes('spaces') && parts.includes('pages'));
    if (isConfluence) {
        const cut = ['spaces', 'pages', 'display'].map(k => parts.indexOf(k)).filter(i => i >= 0).sort((a, b) => a - b)[0];
        const baseParts = parts.slice(0, cut ?? parts.length).filter(p => p !== 'viewpage.action');
        const base = `https://${host}${baseParts.length ? `/${baseParts.map(encodeURIComponent).join('/')}` : ''}`;
        if (pageId && /^\d+$/.test(pageId)) {
            return { kind: 'confluence', target: `${base}/rest/api/content/${pageId}?expand=body.storage`, host, format: 'confluence' };
        }
        const di = parts.indexOf('display');
        if (di >= 0 && parts[di + 1] && parts[di + 2]) {
            const title = parts[di + 2].replace(/\+/g, ' ');
            return { kind: 'confluence', target: `${base}/rest/api/content?spaceKey=${encodeURIComponent(parts[di + 1])}&title=${encodeURIComponent(title)}&expand=body.storage`, host, format: 'confluenceSearch' };
        }
        throw new Error('This Confluence link has no page id — open the page and copy the link that contains /pages/<id>');
    }
    return { kind: 'web', target: u.toString(), host, format: 'auto' };
}

function authHeader(cred: Credential | undefined, r: ResolvedGuideline): Record<string, string> {
    if (!cred?.token) { return {}; }
    const ado = r.kind === 'adoWiki';
    if (cred.user || ado) {
        return { Authorization: `Basic ${Buffer.from(`${ado && !cred.user ? '' : cred.user}:${cred.token}`).toString('base64')}` };
    }
    return { Authorization: `Bearer ${cred.token}` };
}

/** Confluence storage format (XHTML with ac:/ri: macros) → text: code macros keep their body. */
function confluenceToText(xhtml: string): string {
    const code = replaceBlocks(xhtml, /<ac:plain-text-body><!\[CDATA\[/, /\]\]><\/ac:plain-text-body>/, b => `\n${(b.inner ?? '').replace(/</g, '&lt;')}\n`, { tag: false });
    return htmlToText(replaceTags(replaceBlocks(code, /<ac:parameter/, /<\/ac:parameter>/, () => ''), /<\/?(?:ac|ri):/, ''));
}

export interface FetchDeps {
    fetchImpl: typeof fetch;
    /** Saved credential for a host (exact host match). */
    credential: (host: string) => Promise<Credential | undefined>;
    /** GitHub token from the VS Code sign-in, when any (only sent to GitHub hosts). */
    githubToken?: () => Promise<string | undefined>;
    /** Reads a workspace document (md, docx, txt…) — only for kind "file". */
    readFile?: (pathOrRel: string) => string;
}

/** Fetches one guideline and returns its title and plain text (not yet PII-redacted). */
export async function fetchGuideline(spec: GuidelineSpec, deps: FetchDeps, signal?: AbortSignal): Promise<FetchedGuideline> {
    const r = resolveGuideline(spec.url);
    if (r.kind === 'file') {
        if (!deps.readFile) { throw new Error('Workspace files are not available here'); }
        const text = deps.readFile(r.target);
        return { title: spec.title ?? r.target.split(/[\\/]/).pop() ?? r.target, text };
    }
    let headers: Record<string, string> = { Accept: r.format === 'auto' ? 'text/markdown, text/plain, text/html;q=0.9, */*;q=0.5' : 'application/json', ...authHeader(await deps.credential(r.host), r) };
    if (!headers.Authorization && GITHUB_HOSTS.has(r.host) && deps.githubToken) {
        const tok = await deps.githubToken();
        if (tok) { headers = { ...headers, Authorization: `Bearer ${tok}` }; }
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort);
    try {
        let url = r.target;
        let res: Response | undefined;
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            res = await deps.fetchImpl(url, { headers, redirect: 'manual', signal: ctl.signal });
            if (res.status < 300 || res.status >= 400) { break; }
            const loc = res.headers.get('location');
            if (!loc) { break; }
            const next = new URL(loc, url);
            // Credentials never follow a redirect to another host (or off https).
            if (next.protocol !== 'https:' || next.host !== new URL(url).host) { throw new Error(`The page redirects to ${next.host} — not followed (sign-in page or moved?). Link the final page.`); }
            url = next.toString();
            if (hop === MAX_REDIRECTS) { throw new Error('Too many redirects'); }
        }
        if (!res) { throw new Error('No response'); }
        if (res.status === 401 || res.status === 403) { throw new Error(`Access denied (${res.status}) — add credentials for ${r.host} in Settings ▸ Project guidelines`); }
        if (res.status === 404) { throw new Error('Not found (404) — check the link (private pages also answer 404 without access)'); }
        if (!res.ok) { throw new Error(`HTTP ${res.status}`); }
        const len = Number(res.headers.get('content-length') ?? 0);
        if (len > MAX_BYTES) { throw new Error(`The page is larger than ${MAX_BYTES / 1024 / 1024} MB`); }
        const body = new TextDecoder('utf-8').decode(await readCapped(res, MAX_BYTES));
        const type = (res.headers.get('content-type') ?? '').toLowerCase();
        return parseBody(spec, r, body, type);
    } catch (e) {
        if ((e as Error)?.name === 'AbortError') { throw new Error(signal?.aborted ? 'Cancelled' : `Timed out after ${TIMEOUT_MS / 1000} s`); }
        throw e;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

/**
 * The response body, read as a stream and abandoned as soon as it passes `max` bytes — a page with
 * no (or a false) content-length is never buffered whole before the size check.
 */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
    const tooLarge = () => new Error(`The page is larger than ${max / 1024 / 1024} MB`);
    if (!res.body) {
        const b = new Uint8Array(await res.arrayBuffer());
        if (b.byteLength > max) { throw tooLarge(); }
        return b;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) { break; }
        total += value.byteLength;
        if (total > max) { await reader.cancel().catch(() => undefined); throw tooLarge(); }
        chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.byteLength; }
    return out;
}

function parseBody(spec: GuidelineSpec, r: ResolvedGuideline, body: string, type: string): FetchedGuideline {
    if (r.format === 'confluence' || r.format === 'confluenceSearch') {
        let j: any;
        try { j = JSON.parse(body); } catch { throw new Error('Confluence did not answer with JSON — sign-in page? Add credentials for this host.'); }
        const page = r.format === 'confluenceSearch' ? j?.results?.[0] : j;
        if (!page) { throw new Error('Confluence found no page with that title'); }
        const xhtml = String(page?.body?.storage?.value ?? '');
        return { title: spec.title ?? String(page?.title ?? 'Confluence page'), text: `# ${String(page?.title ?? '')}\n\n${confluenceToText(xhtml)}`.trim() };
    }
    if (r.format === 'adoWiki') {
        let j: any;
        try { j = JSON.parse(body); } catch { throw new Error('Azure DevOps did not answer with JSON — check the personal access token'); }
        const p = String(j?.path ?? '').split('/').pop() || 'Wiki page';
        return { title: spec.title ?? p, text: String(j?.content ?? '') };
    }
    const fromUrl = decodeURIComponent(r.target.split('?')[0].split('/').pop() ?? '').replace(/\.(md|markdown|txt|html?)$/i, '').replace(/[-_]+/g, ' ');
    if (type.includes('html') || /^\s*<(!doctype html|html)/i.test(body)) {
        const title = firstBlock(body, /<title/i, /<\/title>/i)?.inner?.trim();
        const main = firstBlock(body, /<(main|article)/i, o => new RegExp(`</${o[1].toLowerCase()}>`, 'i'))?.inner ?? body;
        return { title: spec.title ?? (title ? htmlToText(title) : fromUrl || r.host), text: htmlToText(main) };
    }
    if (type.includes('json')) { throw new Error('The link returns JSON, not a page'); }
    return { title: spec.title ?? (fromUrl || r.host), text: body };
}
