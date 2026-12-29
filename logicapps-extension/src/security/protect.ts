/**
 * Privacy protection for every text that leaves this machine — to an AI engine (Copilot, Claude,
 * Gemini, watsonx, Bob), to the Copilot agent, or to the shared learning hub.
 *
 * Three layers, each with its own placeholder namespace (src/security/vault.ts):
 *   pii           personal data — names, e-mails, phones, national ids, bank / card data, addresses,
 *                 dates of birth, health and other special-category data, personal ids (LBO-12)
 *   secrets       credentials — passwords, keys, tokens, connection strings, SAS / signatures,
 *                 private keys, webhook URLs
 *   confidential  client-confidential values — client / company names, configured sensitive terms,
 *                 hosts, IP / MAC addresses, tenant / subscription / client ids, resource names
 *
 * Two modes:
 *   source  everything the engineer adds (documents, guideline pages, feedback, answers, workflow
 *           JSON, chat questions): every layer, keyed values redacted whatever they look like.
 *   guard   the last check on a finished prompt (skills, catalog and all): only high-precision rules
 *           (credential formats, checksummed ids, e-mails, phones, IPs, configured terms) so the
 *           governed skill text is never damaged. Nothing reaches an engine without it.
 *
 * Values are matched by key (JSON, XML, YAML / label lines, inline "Label: value", Markdown and CSV
 * tables, connection strings, query strings, CLI flags) and by pattern (checksums where they exist).
 * Same value → same placeholder. The map back lives in a PlaceholderVault, in memory only.
 * No vscode import.
 */
import * as R from './rules';
import { PlaceholderVault, PLACEHOLDER_RX, isPlaceholder, normalizeTerms } from './vault';

export type ProtectMode = 'source' | 'guard';

export interface PrivacyOptions {
    /** Values (or hosts / domains) that are kept as they are. */
    allowList?: readonly string[];
    /** Client names, project code names, internal system names… that never leave this machine. */
    sensitiveTerms?: readonly string[];
    /** The engineer's own identity (OS user, git name / e-mail, machine name): protected as personal data. */
    identity?: readonly string[];
}

export interface ProtectOptions extends PrivacyOptions {
    mode?: ProtectMode;
    layers?: Partial<Record<R.Layer, boolean>>;
    /** Shared numbering / re-identification map (a fresh one when omitted). */
    vault?: PlaceholderVault;
}

export interface ProtectResult {
    text: string;
    /** Replaced values per category (values themselves are never reported). */
    counts: Record<string, number>;
    total: number;
}

interface Ctx {
    mode: ProtectMode;
    layers: Record<R.Layer, boolean>;
    allow: Set<string>;
    allowHosts: string[];
    terms: string[];
    identity: string[];
    vault: PlaceholderVault;
    counts: Record<string, number>;
    persons: Set<string>;
    clients: Set<string>;
    origin?: string;
}

function makeCtx(o: ProtectOptions): Ctx {
    const allow = (o.allowList ?? []).map(a => String(a).trim().toLowerCase()).filter(Boolean);
    return {
        mode: o.mode ?? 'source',
        layers: { pii: o.layers?.pii ?? true, secrets: o.layers?.secrets ?? true, confidential: o.layers?.confidential ?? true },
        allow: new Set(allow),
        allowHosts: allow.filter(a => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(a)),
        terms: normalizeTerms(o.sensitiveTerms),
        identity: normalizeTerms(o.identity).filter(t => t.length >= 3),
        vault: o.vault ?? new PlaceholderVault(),
        counts: {},
        persons: new Set(),
        clients: new Set(),
    };
}

function finish(ctx: Ctx, text: string): ProtectResult {
    for (const k of Object.keys(ctx.counts)) { if (!ctx.counts[k]) { delete ctx.counts[k]; } }
    return { text, counts: ctx.counts, total: Object.values(ctx.counts).reduce((a, b) => a + b, 0) };
}

/** PERSON-LABEL: "Author:", "Approved by:" …; NAME-LABEL: a bare "Name:" line, a person only when the value says so. */
const isPersonLabel = (cat: string) => cat === 'PERSON-LABEL' || cat === 'NAME-LABEL';
const baseCat = (cat: string) => (isPersonLabel(cat) ? 'PERSON' : cat === 'CLIENT-LABEL' ? 'CLIENT' : cat);
const active = (ctx: Ctx, cat: string) => ctx.layers[R.layerOf(baseCat(cat))];
const allowed = (ctx: Ctx, v: string) => ctx.allow.has(v.trim().toLowerCase());

function ph(ctx: Ctx, cat: string, value: string, raw?: unknown): string {
    ctx.counts[cat] = (ctx.counts[cat] ?? 0) + 1;
    return ctx.vault.take(cat, value, ctx.origin, raw ?? value);
}

const GUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const MASK = /^\u0000[\d:]+\u0000$/;
const HAS_MASK = /\u0000[\d:]+\u0000/;
/** An authentication scheme or type name, not a credential. */
const AUTH_SCHEME = /^(?:bearer|basic|digest|token|negotiate|ntlm|kerberos|sharedkey|sharedaccesssignature|sas|apikey|api key|oauth2?|activedirectoryoauth|managedserviceidentity|managedidentity|clientcertificate|raw|none|anonymous|header|query)$/i;

function skipValue(ctx: Ctx, cat: string, v: string): boolean {
    const t = v.trim();
    if (!t || MASK.test(t) || R.NOT_VALUE.test(t) || isPlaceholder(t) || allowed(ctx, t) || /\$[A-Za-z_]\w*$|^\$env:/i.test(t)) { return true; }
    if (/\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):[A-Z]/.test(t) && t.replace(PLACEHOLDER_RX, '').replace(/[\s,;/&+-]|\band\b/g, '') === '') { return true; }
    if (R.TYPE_WORD.test(t) || /<[A-Za-z][\w :-]*>/.test(t)) { return true; }
    if (R.layerOf(cat) === 'secrets') { return AUTH_SCHEME.test(t) || (/\s/.test(t) && R.SECRET_REFERENCE.test(t)); }
    return cat !== 'HOST' && cat !== 'EMAIL' && R.FIELD_REF.test(t);
}

/** Replacement for a keyed value, or undefined to keep it. */
function convert(ctx: Ctx, rule: R.KeyRule, v: string, raw?: unknown): string | undefined {
    const cat = baseCat(rule.cat);
    if (!active(ctx, cat) || skipValue(ctx, cat, v)) { return undefined; }
    if (!isPersonLabel(rule.cat) && (HAS_MASK.test(v) || /\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):/.test(v))) { return undefined; }
    const t = v.trim();
    const swap = (r: string) => (t === v ? r : v.replace(t, r));
    if (ctx.mode === 'guard') {
        if (cat === 'CONNECTION' && !/(?:key|password|pwd|secret|signature|sig|token)\s*=/i.test(t)) { return undefined; }
        return R.layerOf(cat) === 'secrets' && (R.looksLikeSecret(t) || cat === 'PRIVATE-KEY' && t.length > 40) ? swap(ph(ctx, cat, t, raw)) : undefined;
    }
    if (rule.weak && !R.looksLikeSecret(t)) { return undefined; }
    if (isPersonLabel(rule.cat)) { return personLabel(ctx, v, rule.cat === 'NAME-LABEL'); }
    if (rule.cat === 'CLIENT-LABEL') { return clientLabel(ctx, v); }
    if (!R.shapeOk(cat, t)) { return undefined; }
    if (cat === 'EMAIL' && isFictionalEmail(t)) { return undefined; }
    if (cat === 'HOST') { const r = hostValue(ctx, t); return r === undefined ? undefined : swap(r); }
    if (cat === 'IP' && trivialIp(t)) { return undefined; }
    if (cat === 'PERSON') {
        if (/\d|@|https?:/.test(t) || t.length > 80) { return undefined; }
        if (t.includes(' ') || R.isPersonName(t)) { ctx.persons.add(t); }
    }
    return swap(ph(ctx, cat, t, raw));
}

function personLabel(ctx: Ctx, v: string, bareName = false): string | undefined {
    let out = v, changed = false;
    for (const part of v.split(/,|;|\/|&|\+|\band\b|\bund\b|\bet\b|<br\s*\/?>|\s[-–—]\s|\|/)) {
        const n = R.stripHonorific(dropLastParen(part.replace(/<[^>]*>?/g, x => (x.endsWith('>') ? '' : x))).trim().replace(/^\s*[-*•@]\s*/, '').trim()).trim();
        if (!n || skipValue(ctx, 'PERSON', n) || !R.isPersonName(n) || (bareName && R.NAME_LABEL_TECH.test(n))) { continue; }
        ctx.persons.add(n);
        out = out.split(n).join(ph(ctx, 'PERSON', n));
        changed = true;
    }
    if (!changed && !bareName && ctx.layers.pii) {
        // "Owner: jsmith", "Approver: j.doe": one lowercase login on a person line is a user name.
        const t = v.trim();
        if (/^[a-z][a-z0-9._-]{2,29}$/.test(t) && !R.NOT_VALUE.test(t) && !R.TYPE_WORD.test(t) && !R.NOT_A_PERSON.test(t) && !R.hasTechWord(t)
            && !R.isFillerWord(t) && !allowed(ctx, t) && !isPlaceholder(t)) {
            return v.replace(t, ph(ctx, 'USERNAME', t));
        }
    }
    return changed ? out : undefined;
}

/** "Jane Doe (Contractor)" → "Jane Doe": without the parenthesis the text ends with. */
function dropLastParen(v: string): string {
    const t = v.trimEnd();
    if (!t.endsWith(')')) { return v; }
    const open = t.indexOf('(', t.lastIndexOf(')', t.length - 2) + 1);
    return open < 0 ? v : t.slice(0, open);
}

function clientLabel(ctx: Ctx, v: string): string | undefined {
    const t = dropLastParen(v).trim();
    if (!R.isOrgName(t)) { return undefined; }
    // Several words or a legal form: safe to replace everywhere. A single word only here.
    if (/\s/.test(t) && t.length >= 5) { ctx.clients.add(t); }
    return v.replace(t, ph(ctx, 'CLIENT', t));
}

function isFictionalEmail(v: string): boolean {
    if (v.length > 1000) { return false; }
    const m = /@([^\s>]+)$/.exec(v.trim());
    return !!m && R.FICTIONAL_DOMAIN.test(m[1]);
}

function trivialIp(v: string): boolean {
    const ip = v.split('/')[0].trim();
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) { return false; }
    const o = ip.split('.').map(Number);
    return o.every(x => x <= 9) || o[0] === 127 || o[0] === 0 || o.every(x => x === 255);
}

function hostValue(ctx: Ctx, t: string): string | undefined {
    const m = /^(tcp:)?([^,:\\\s]+)(.*)$/i.exec(t);
    if (!m) { return undefined; }
    const host = m[2];
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) { return trivialIp(host) ? undefined : `${m[1] ?? ''}${ph(ctx, 'IP', host)}${m[3]}`; }
    const d = R.hostDecision(host, ctx.allowHosts);
    if (d.keep) { return undefined; }
    const label = d.suffix ? host.slice(0, -(d.suffix.length + 1)) : host;
    return `${m[1] ?? ''}${ph(ctx, 'HOST', label.toLowerCase())}${d.suffix ? `.${d.suffix}` : ''}${m[3]}`;
}

/** Key rule of a label: the whole label, then without its leading words ("Business approver" → "approver"). */
function labelRule(text: string): R.KeyRule | undefined {
    const words = text.replace(/[*_`]/g, '').trim().split(/\s+/);
    for (let i = 0; i < words.length && i < 5; i++) {
        const r = R.keyRule(words.slice(i).join(' '));
        if (r) { return r; }
    }
    return undefined;
}

let maskDepth = 0;

/**
 * Runs `fn` on the text with every placeholder masked, so no pass can ever match inside one.
 * Re-entrant: each level uses its own token prefix.
 */
function masked(text: string, fn: (s: string) => string): string {
    const d = maskDepth++;
    try {
        const kept: string[] = [];
        const s = text.replace(PLACEHOLDER_RX, m => { kept.push(m); return `\u0000${d}:${kept.length - 1}\u0000`; });
        if (!kept.length) { return fn(s); }
        return fn(s).replace(new RegExp(`\u0000${d}:(\\d+)\u0000`, 'g'), (_m, i) => kept[Number(i)] ?? '');
    } finally { maskDepth--; }
}

/** One regex replacement over the text with the placeholders made so far masked. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rep(text: string, rx: RegExp, fn: (m: string, ...args: any[]) => string): string {
    return masked(text, s => s.replace(rx, fn));
}

/** Case-insensitive regex source for a phrase (for patterns that also use \p{…}, which cannot take the i flag). */
function ci(phrase: string): string {
    return phrase.replace(/[A-Za-z]/g, c => `[${c.toLowerCase()}${c.toUpperCase()}]`);
}

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── 1. Credentials with a structure ──────────────────────────────────────────

const CONN_SECRET: Array<[RegExp, string]> = [
    [/^(?:accountkey|sharedaccesskey|accesskey|apikey|primarykey|secondarykey|key)$/, 'KEY'],
    [/^(?:sharedaccesssignature)$/, 'SIGNATURE'],
    [/^(?:password|pwd|passwd)$/, 'PASSWORD'],
    [/^(?:clientsecret|secret|sharedsecretvalue)$/, 'CREDENTIAL'],
    [/^(?:token|sastoken|authtoken)$/, 'TOKEN'],
];
const QUERY_SECRET: Array<[RegExp, string]> = [
    [/^(?:sig|signature|sharedaccesssignature|sas)$/, 'SIGNATURE'],
    [/^(?:code|key|apikey|subscriptionkey|xapikey|accesskey)$/, 'KEY'],
    [/^(?:token|accesstoken|idtoken|refreshtoken|auth|authtoken|sessiontoken|jwt)$/, 'TOKEN'],
    [/^(?:password|pwd|passwd|pass)$/, 'PASSWORD'],
    [/^(?:clientsecret|secret)$/, 'CREDENTIAL'],
];
const catOf = (list: Array<[RegExp, string]>, k: string) => list.find(([rx]) => rx.test(k.replace(/[\s_-]/g, '').toLowerCase()))?.[1];

const TOKEN_FORMATS: Array<[RegExp, string]> = [
    [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, 'TOKEN'],
    [/\bgithub_pat_[A-Za-z0-9_]{30,}/g, 'TOKEN'],
    [/\bglpat-[A-Za-z0-9_-]{20,}/g, 'TOKEN'],
    [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, 'TOKEN'],
    [/\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[0-9A-Z]{16}\b/g, 'KEY'],
    [/\bAIza[0-9A-Za-z_-]{35}\b/g, 'KEY'],
    [/\bGOCSPX-[A-Za-z0-9_-]{20,}/g, 'CREDENTIAL'],
    [/\bya29\.[0-9A-Za-z_-]{20,}/g, 'TOKEN'],
    [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, 'KEY'],
    [/\bwhsec_[A-Za-z0-9+/=]{20,}/g, 'CREDENTIAL'],
    [/\bsk-ant-[A-Za-z0-9_-]{20,}/g, 'KEY'],
    [/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, 'KEY'],
    [/\bnpm_[A-Za-z0-9]{36}\b/g, 'TOKEN'],
    [/\bpypi-[A-Za-z0-9_-]{50,}/g, 'TOKEN'],
    [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, 'KEY'],
    [/\bSK[0-9a-fA-F]{32}\b/g, 'KEY'],
    [/\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g, 'TOKEN'],
    [/(?<![A-Za-z0-9_.~-])[A-Za-z0-9_.~-]{0,3}\dQ~[A-Za-z0-9_.~-]{30,}/g, 'CREDENTIAL'], // Entra ID (Azure AD) client secret
    [/\b[A-Za-z0-9+/]{86}==/g, 'KEY'], // Azure storage / Cosmos account key
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, 'TOKEN'], // JWT
    [/\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g, 'TOKEN'], // Telegram bot
];

function structuredSecrets(ctx: Ctx, text: string): string {
    if (!ctx.layers.secrets) { return text; }
    const source = ctx.mode === 'source';
    // Private keys (PEM / PGP / OpenSSH / PuTTY): the whole block, even when it is cut off.
    text = rep(text, /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY( BLOCK)?-----[\s\S]*?(?:-----END \1PRIVATE KEY\2-----|$)/g, m => ph(ctx, 'PRIVATE-KEY', m));
    text = rep(text, /PuTTY-User-Key-File-\d+:[\s\S]*?(?:Private-MAC:\s*[0-9a-fA-F]+|$)/g, m => ph(ctx, 'PRIVATE-KEY', m));
    // user:password@ in any URL.
    text = rep(text, /\b([a-z][a-z0-9+.-]{1,15}:\/\/)([^\s:/@"'<>[\]]+):([^\s@/"'<>]+)@/gi, (m, scheme: string, user: string, pass: string) => {
        if (R.NOT_VALUE.test(pass) || isPlaceholder(pass) || MASK.test(pass) || allowed(ctx, pass)) { return m; }
        const u = source && ctx.layers.pii && !MASK.test(user) && !R.NOT_VALUE.test(user) && !allowed(ctx, user) ? ph(ctx, 'USERNAME', user) : user;
        return `${scheme}${u}:${ph(ctx, 'PASSWORD', pass)}@`;
    });
    // Connection strings: AccountKey=…; Password=…; SharedAccessSignature=…
    text = rep(text, /(^|[;\s"'(,{])((?:Account|Shared\s?Access|Access|Api|Primary|Secondary)\s?Key|Shared\s?Access\s?Signature|SharedSecretValue|Password|Passwd|Pwd|Client\s?Secret|Secret|(?:Sas|Auth)?\s?Token)(\s*=\s*)("[^"\n]*"|'[^'\n]*'|[^;"'\s<>]+)/gi,
        (m, pre: string, key: string, eq: string, val: string) => {
            const inner = val.replace(/^["']|["']$/g, '');
            const cat = catOf(CONN_SECRET, key);
            if (!cat || inner.length < 3 || R.NOT_VALUE.test(inner) || isPlaceholder(inner) || MASK.test(inner) || allowed(ctx, inner) || /^[@{<$%]/.test(inner)) { return m; }
            return `${pre}${key}${eq}${val.replace(inner, ph(ctx, cat, inner))}`;
        });
    if (source) {
        // Who and where, inside a connection string (Server=…; User ID=…; AccountName=…). The space before a name stays
        // on its line ("^" matches on the next one): with \s, a run of blank lines is read again from each of them.
        text = rep(text, /(^|;)([^\S\r\n\u2028\u2029]*)(User\s?ID|UID|User\s?Name|Username|Login)(\s*=\s*)([^;"'\n<>]+)/gim, (m, a: string, sp: string, k: string, eq: string, v: string, off: number, all: string) => {
            const r = ctx.layers.pii && !/[<>]/.test(all[off + m.length] ?? '') ? convert(ctx, { cat: 'USERNAME' }, v) : undefined;
            return r === undefined ? m : `${a}${sp}${k}${eq}${r}`;
        });
        text = rep(text, /(^|;|\b)(Server|Data\s?Source|Address|Addr|Network\s?Address|Host|Hostname)(\s*=\s*)([^;"'\n<>]+)/gim, (m, a: string, k: string, eq: string, v: string, off: number, all: string) => {
            if (!ctx.layers.confidential || /[<>]/.test(all[off + m.length] ?? '') || /^\s*(?:@|\{|<|\[|\$|%)/.test(v)) { return m; }
            const r = hostValue(ctx, v.trim());
            return r === undefined ? m : `${a}${k}${eq}${v.replace(v.trim(), r)}`;
        });
        text = rep(text, /(^|;)([^\S\r\n\u2028\u2029]*AccountName\s*=\s*)([^;"'\n<>]+)/gim, (m, a: string, k: string, v: string) => {
            const r = convert(ctx, { cat: 'RESOURCE' }, v);
            return r === undefined ? m : `${a}${k}${r}`;
        });
    }
    // Authorization header schemes.
    text = rep(text, /\b(Bearer|Basic|Digest|Token|SharedKey(?:Lite)?|SharedAccessSignature|AWS4-HMAC-SHA256|HMAC-SHA256)\s+([A-Za-z0-9._~+/=:%&,-]{8,})/g, (m, scheme: string, tok: string) => {
        const t = tok.replace(/[,.]$/, '');
        if (MASK.test(t) || isPlaceholder(t) || allowed(ctx, t)) { return m; }
        if (scheme === 'SharedAccessSignature' || /^(?:sr|sig|se|skn|sv)=/.test(t)) { return m.replace(t, ph(ctx, 'SIGNATURE', t)); }
        return R.looksLikeSecret(t) || t.startsWith('eyJ') ? m.replace(t, ph(ctx, 'TOKEN', t)) : m;
    });
    // Webhook URLs whose path is the credential.
    text = rep(text, /(https?:\/\/(?:hooks\.slack\.com\/(?:services|workflows|triggers)\/|[a-z0-9-]+\.webhook\.office\.com\/webhookb2\/|(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/|outlook\.office\.com\/webhook\/))([^\s"'<>)\]]+)/gi,
        (m, base: string, path: string) => (MASK.test(path) ? m : `${base}${ph(ctx, 'TOKEN', path)}`));
    // Known token formats.
    for (const [rx, cat] of TOKEN_FORMATS) {
        text = rep(text, rx, m => (allowed(ctx, m) ? m : ph(ctx, cat, m)));
    }
    // Secrets in query strings: ?sig=…&code=…&api-key=…
    text = rep(text, /([?&;#](sig|signature|sharedaccesssignature|sas|code|key|api[-_]?key|apikey|subscription[-_]key|x-api-key|access[-_]?key|token|access[-_]token|id[-_]token|refresh[-_]token|auth|auth[-_]?token|session[-_]?token|jwt|password|pwd|passwd|pass|client[-_]secret|secret)=)([^&\s"'<>#)\]]+)/gi,
        (m, pre: string, k: string, v: string) => {
            const cat = catOf(QUERY_SECRET, k);
            if (!cat || v.length < 4 || /^(?:@|%7B|\{|<|\$|%24)/i.test(v) || MASK.test(v) || isPlaceholder(v) || allowed(ctx, v)) { return m; }
            if (!R.looksLikeSecret(v) && !(/\d/.test(v) && /[A-Za-z]/.test(v) && v.length >= 6) && v.length < 16) { return m; }
            return `${pre}${ph(ctx, cat, v)}`;
        });
    // CLI flags: --password X, --client-secret=X
    text = rep(text, /(--?(password|passwd|pwd|secret|client-secret|token|access-token|api-key|apikey|access-key|account-key|sas-token|connection-string|private-key|passphrase)(?:[ =]|:\s*))("[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi,
        (m, pre: string, k: string, v: string) => {
            const inner = v.replace(/^["']|["']$/g, '');
            if (inner.length < 3 || /^[-$%<@{[]/.test(inner) || R.NOT_VALUE.test(inner) || MASK.test(inner) || allowed(ctx, inner)) { return m; }
            if (!source && !R.looksLikeSecret(inner)) { return m; }
            const cat = /pass|pwd/.test(k) ? 'PASSWORD' : /token/.test(k) ? 'TOKEN' : /connection/.test(k) ? 'CONNECTION' : /private/.test(k) ? 'PRIVATE-KEY' : /secret/.test(k) ? 'CREDENTIAL' : 'KEY';
            return `${pre}${v.replace(inner, ph(ctx, cat, inner))}`;
        });
    return text;
}

// ── 2. Keyed values ──────────────────────────────────────────────────────────

const NUMERIC_CATS = new Set(['PASSWORD', 'PHONE', 'NATIONAL-ID', 'BANK', 'CARD', 'ID', 'DOB', 'HEALTH', 'SENSITIVE', 'LOCATION', 'KEY', 'TOKEN']);

/** Objects / elements whose "name" is a person: {"Contact": {"Name": "Jane Doe"}}, <Customer><Name>…</Name>. */
const PERSON_PARENT = /^(?:person|persons|people|employee|employees|customer|customers|user|users|author|authors|contact|contacts|owner|owners|approver|approvers|requester|requestor|recipient|recipients|sender|patient|member|members|student|applicant|beneficiary|payee|payer|holder|cardholder|accountholder|guarantor|driver|passenger|guest|attendee|attendees|candidate|worker|staff|manager|supervisor|assignee|reviewer|reviewers|signatory|shipto|billto|soldto|consignee|buyer|seller|client|individual|party|stakeholder|stakeholders)$/;
const NAME_KEY = /^(?:name|displayname|personname|contactname)$/;

/** The key of the JSON object / array that holds position `off` (two levels at most), or undefined. */
function jsonParentKey(all: string, off: number): string | undefined {
    let depth = 0, levels = 0;
    for (let i = off - 1, n = 0; i >= 0 && n < 6000; i--, n++) {
        const c = all[i];
        if (c === '}' || c === ']') { depth++; continue; }
        if (c !== '{' && c !== '[') { continue; }
        if (depth > 0) { depth--; continue; }
        const key = /"([^"\n]{1,60})"\s*:\s*$/.exec(all.slice(Math.max(0, i - 80), i))?.[1];
        if (key) { return key; }
        if (++levels >= 2) { return undefined; }
    }
    return undefined;
}

/** The innermost open XML element before position `off`, or undefined. */
function xmlParent(all: string, off: number): string | undefined {
    const open: string[] = [];
    for (const m of all.slice(Math.max(0, off - 3000), off).matchAll(/<(\/?)((?:[\w-]+:)?[\w-]+)(?:\s[^<>]*)?(\/?)>/g)) {
        if (m[3]) { continue; }
        if (m[1]) { const k = open.lastIndexOf(m[2]); if (k >= 0) { open.length = k; } } else { open.push(m[2]); }
    }
    return open.pop();
}

function personUnder(parent: string | undefined, key: string, v: string): boolean {
    if (!parent || !NAME_KEY.test(R.normKey(key)) || !PERSON_PARENT.test(R.normKey(parent))) { return false; }
    const t = v.trim();
    return R.isPersonName(t) && !R.hasTechWord(t) && !R.NAME_LABEL_TECH.test(t) && (/\s/.test(t) || R.isGivenName(t));
}

function keyedValues(ctx: Ctx, text: string): string {
    // Settings rows: {"name": "SftpPassword", "value": "…"} — the name says what the value is.
    text = rep(text, /("name"\s*:\s*"([^"\n]{1,100})"\s*,\s*"value"\s*:\s*")((?:[^"\\\n]|\\.)*)(")/g, (m, pre: string, name: string, v: string, post: string) => {
        const rule = R.keyRule(name);
        const r = rule ? convert(ctx, rule, v) : undefined;
        return r === undefined ? m : `${pre}${r}${post}`;
    });
    // JSON / JS / Python pairs: "key": "value", 'key': 'value', "key": 12345
    text = rep(text, /(["'])([A-Za-z@$][\w\-.@$: ]{0,60}?)\1(\s*:\s*)(?:(["'])((?:(?!\4)[^\\\n]|\\.)*)\4|(-?\d[\d.,]*)(?=\s*[,}\]\n]))/g,
        (m, q: string, k: string, sep: string, q2: string | undefined, sv: string | undefined, nv: string | undefined, off: number, all: string) => {
            if (sv !== undefined && ctx.layers.pii && ctx.mode === 'source' && NAME_KEY.test(R.normKey(k)) && personUnder(jsonParentKey(all, off), k, sv)) {
                ctx.persons.add(sv.trim());
                return `${q}${k}${q}${sep}${q2}${sv.replace(sv.trim(), ph(ctx, 'PERSON', sv.trim()))}${q2}`;
            }
            const rule = R.keyRule(k);
            if (!rule || (k === 'value' || k === 'key')) { return m; }
            if (nv !== undefined) {
                if (!NUMERIC_CATS.has(baseCat(rule.cat))) { return m; }
                const r = convert(ctx, rule, nv);
                return r === undefined ? m : `${q}${k}${q}${sep}"${r}"`;
            }
            const r = convert(ctx, rule, sv ?? '');
            return r === undefined ? m : `${q}${k}${q}${sep}${q2}${r}${q2}`;
        });
    // XML elements: <Password>…</Password>, <ns0:Email>…</ns0:Email>
    text = rep(text, /<((?:[A-Za-z][\w-]*:)?[A-Za-z][\w-]*)(\s[^<>\n]*)?>([^<\n]+)<\/\1>/g, (m, k: string, attrs: string | undefined, v: string, off: number, all: string) => {
        if (ctx.layers.pii && ctx.mode === 'source' && NAME_KEY.test(R.normKey(k)) && personUnder(xmlParent(all, off), k, v)) {
            ctx.persons.add(v.trim());
            return `<${k}${attrs ?? ''}>${v.replace(v.trim(), ph(ctx, 'PERSON', v.trim()))}</${k}>`;
        }
        const rule = R.keyRule(k);
        const r = rule ? convert(ctx, rule, v) : undefined;
        return r === undefined ? m : `<${k}${attrs ?? ''}>${r}</${k}>`;
    });
    // app.config / web.config: <add key="SftpPassword" value="…"/>
    text = rep(text, /(<add\s+key\s*=\s*"([^"]*)"\s+value\s*=\s*")([^"]*)(")/gi, (m, pre: string, k: string, v: string, post: string) => {
        const rule = R.keyRule(k);
        const r = rule ? convert(ctx, rule, v) : undefined;
        return r === undefined ? m : `${pre}${r}${post}`;
    });
    // XML / HTML attributes: password="…" email="…"
    text = rep(text, /(?<=[\s<])([A-Za-z_][\w:.-]{0,60})(\s*=\s*)(["'])([^"'\n]*)\3/g, (m, k: string, eq: string, q: string, v: string) => {
        if (/^(?:key|value|name|id|type|class|style|href|src|xmlns(?::\w+)?)$/i.test(k)) { return m; }
        const rule = R.keyRule(k);
        const r = rule ? convert(ctx, rule, v) : undefined;
        return r === undefined ? m : `${k}${eq}${q}${r}${q}`;
    });
    // Label lines: "Author: Jane Doe", "- **Approved by:** Jane Doe", "password: \"x\"", "SFTP_PASSWORD=x"
    // Label and value end in a character that is no blank, so blanks are tried once, not in every split between the groups.
    text = rep(text, /^([ \t>]*(?:[-*+][ \t]+|\d{1,2}[.)][ \t]+)?(?:export[ \t]+|set[ \t]+|\$(?:env:)?)?(?:\*\*|__|\*|_)?)(\p{L}(?:[\p{L}\p{N} \-_./()#&']{0,47}?[\p{L}\p{N}\-_./()#&'])?)([ \t]*(?:(?:\*\*|__|\*|_)[ \t]*)?[:=\uFF1A][ \t]*(?:(?:\*\*|__|\*|_)[ \t]*)?)(?![ \t])([^\n|{}]*?[^\n|{} \t])([ \t]*(?:(?:\*\*|__|\*|_)[ \t]*)?[,;]?)$/gmu,
        (m, pre: string, k: string, mid: string, v: string, post: string) => {
            // A bare "Name:" counts on a label line only (in JSON / XML / tables "name" is mostly technical).
            const rule = labelRule(k) ?? (/^names?$/i.test(k.replace(/[*_`]/g, '').trim()) ? { cat: 'NAME-LABEL' } : undefined);
            if (!rule) { return m; }
            const q = /^(["'`“‘])([\s\S]*)(["'`”’])$/.exec(v.trim());
            const inner = q ? q[2] : v;
            const r = convert(ctx, rule, inner);
            return r === undefined ? m : pre + k + mid + (q ? v.replace(inner, r) : r) + post;
        });
    // Inline labels anywhere on a line: "… Contact: Jane Doe, Phone: 020 7946 0958 …"
    text = rep(text, /(?<![\p{L}\p{N}_\-.@/])(\p{L}[\p{L}\p{N}_\-./]{1,30}(?:[ \t]\p{L}[\p{L}\p{N}_\-./]{0,30}){0,2})([ \t]*[:=\uFF1A][ \t]*(?:(?:\*\*|__)[ \t]*)?)("[^"\n]{1,200}"|'[^'\n]{1,200}'|[^\s,;|"'<>()[\]{}]+(?:[ \t]+(?![^\s:=]+[ \t]*[:=])[^\s,;|"'<>()[\]{}:=]+){0,3})/gu,
        (m, k: string, mid: string, v: string) => {
            if (/^(?:https?|s?ftps?|sb|mailto|file|urn|tcp|data)$/i.test(k)) { return m; }
            const rule = labelRule(k);
            if (!rule || rule.weak) { return m; }
            const inner = v.replace(/^["']|["']$/g, '');
            const r = convert(ctx, rule, inner);
            return r === undefined ? m : k + mid + v.replace(inner, r);
        });
    return masked(text, t => tables(ctx, t));
}

// ── Markdown and CSV tables ──────────────────────────────────────────────────

interface TablePlan { cols: Map<number, R.KeyRule>; mapping: boolean; exampleCols: number[] }

const MAPPING_HEADER = /^(?:source|target|src|tgt|sourcefield|targetfield|sourceelement|targetelement|sourcepath|targetpath|sourcecolumn|targetcolumn|field|fields|fieldname|element|elementname|attribute|column|columnname|property|propertyname|path|xpath|jsonpath|datatype|type|format|length|maxlength|mandatory|required|cardinality|mapping|transformation|transformationrule|rule|rules|logic|description|definition)$/;
const EXAMPLE_HEADER = /^(?:example|examples|sample|samplevalue|samplevalues|exampledata|examplevalue|testvalue|testdata|value|values|default|defaultvalue|constant|data)$/;

function tablePlan(headers: string[]): TablePlan {
    const norm = headers.map(h => R.normKey(h));
    const mapping = norm.some(h => MAPPING_HEADER.test(h));
    const exampleCols = mapping ? norm.map((h, i) => (EXAMPLE_HEADER.test(h) ? i : -1)).filter(i => i >= 0) : [];
    const hasContext = headers.some(h => ['EMAIL', 'PHONE'].includes(R.keyRule(h)?.cat ?? '') ||
        /^(role|title|job title|position|team|department|organi[sz]ation|company|responsibility|responsibilities|raci)$/i.test(h));
    const cols = new Map<number, R.KeyRule>();
    headers.forEach((h, c) => {
        if (mapping && (MAPPING_HEADER.test(norm[c]) || EXAMPLE_HEADER.test(norm[c]))) { return; }
        const rule = R.keyRule(h);
        if (rule) { cols.set(c, rule.cat === 'PERSON' ? { cat: 'PERSON-LABEL' } : rule); }
        else if (hasContext && /^(name|names|person|people|full name|contact name)$/i.test(h)) { cols.set(c, { cat: 'PERSON-LABEL' }); }
    });
    return { cols, mapping, exampleCols };
}

/**
 * A header row of a table written without a "|---|" line (Word, Excel, PowerPoint and HTML tables are read
 * that way): two or more short label cells, at least two of them column names the protection knows
 * ("Name | Role | Email", "CustomerName | DOB", "Env | SFTP User | SFTP Password"). A key / value row
 * ("Author | Jane Doe") never qualifies: its value is not a column name.
 */
function implicitHeader(cells: string[]): string[] | undefined {
    const h = cells.map(c => c.replace(/[*_`]/g, '').trim());
    while (h.length && !h[h.length - 1]) { h.pop(); }
    if (h.length < 2 || h.some(c => !/^[\p{L}][\p{L}\p{N} _\-./()#&]{0,40}$/u.test(c) || /\d{3,}|@/.test(c))) { return undefined; }
    const known = h.filter(c => R.keyRule(c) || MAPPING_HEADER.test(R.normKey(c)) || EXAMPLE_HEADER.test(R.normKey(c)) ||
        /^(?:names?|person|people|full name|contact name|role|title|job title|position|team|department|organi[sz]ation|company|responsibility|responsibilities|raci)$/i.test(c));
    return known.length >= 2 ? h : undefined;
}

/** Redacts the cells of one row; returns the new cells (or undefined when unchanged). */
function redactCells(ctx: Ctx, cells: string[], plan: TablePlan | undefined, forceKeyValue = false): string[] | undefined {
    let changed = false;
    const out = cells.slice();
    const put = (c: number, rule: R.KeyRule) => {
        if (c >= out.length) { return; }
        const v = out[c].replace(/^\s*[*_`]+|(?<![*_`])[*_`]+\s*$/g, '').trim();
        const r = convert(ctx, rule.cat === 'PERSON' ? { cat: 'PERSON-LABEL' } : rule, v);
        if (r !== undefined && v) { out[c] = out[c].replace(v, r); changed = true; }
    };
    if (plan) {
        for (const [c, rule] of plan.cols) { put(c, rule); }
        if (plan.mapping && plan.exampleCols.length) {
            // A mapping row: the field it describes decides what its sample value is.
            const field = out.slice(0, 3).map(x => R.keyRule(x.replace(/[*_`]/g, '').trim())).find(Boolean);
            if (field) { for (const c of plan.exampleCols) { put(c, field.cat === 'PERSON-LABEL' ? { cat: 'PERSON' } : field); } }
        }
    }
    if (!plan?.mapping || forceKeyValue) {
        // Key / value rows: "| Author | Jane Doe |", env matrices "| SFTP host | dev… | qa… |",
        // pairs "| Author | Jane | Reviewer | Bob |".
        let rule: R.KeyRule | undefined;
        for (let c = 0; c < out.length; c++) {
            const label = out[c].replace(/[*_`]/g, '').trim();
            const here = label && label.length <= 48 && !/\d{3,}|@/.test(label) ? R.keyRule(label) : undefined;
            if (here) { rule = here; continue; }
            if (rule) { put(c, rule); }
        }
    }
    return changed ? out : undefined;
}

function splitMdRow(raw: string): { lead: string; cells: string[]; trail: string } {
    const lead = raw.slice(0, raw.indexOf('|') + 1);
    let body = raw.slice(lead.length);
    const trail = body.trimEnd().endsWith('|') ? body.slice(body.trimEnd().length - 1) : '';
    if (trail) { body = body.trimEnd().slice(0, -1); }
    return { lead, cells: body.split('|'), trail };
}

function splitCsv(line: string, d: string): string[] {
    const out: string[] = [];
    let cur = '', q = false;
    for (const ch of line) {
        if (ch === '"') { q = !q; cur += ch; continue; }
        if (ch === d && !q) { out.push(cur); cur = ''; continue; }
        cur += ch;
    }
    out.push(cur);
    return out;
}

function tables(ctx: Ctx, text: string): string {
    const lines = text.split('\n');
    const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
    const planOf = new Map<number, TablePlan>();
    /** Rows under an implicit header (no "|---|" line): the column plan is added to the key / value pass, never instead of it. */
    const implicit = new Set<number>();
    const SEP = /^\s*\|?\s*:?-{2,}/;
    for (let i = 0; i < lines.length;) {
        if (!isRow(lines[i]) || SEP.test(lines[i])) { i++; continue; }
        const sep = i + 1 < lines.length && SEP.test(lines[i + 1]);
        const header = sep ? splitMdRow(lines[i]).cells.map(h => h.replace(/[*_`]/g, '').trim()) : implicitHeader(splitMdRow(lines[i]).cells);
        if (!header) { i++; continue; }
        const plan = tablePlan(header);
        let j = sep ? i + 2 : i + 1;
        // An implicit table ends where a Markdown table (a row followed by "|---|") begins.
        while (j < lines.length && isRow(lines[j]) && (sep || !(SEP.test(lines[j]) || (j + 1 < lines.length && SEP.test(lines[j + 1]))))) {
            planOf.set(j, plan);
            if (!sep) { implicit.add(j); }
            j++;
        }
        i = j;
    }
    for (let k = 0; k < lines.length; k++) {
        if (!isRow(lines[k]) || SEP.test(lines[k])) { continue; }
        const { lead, cells, trail } = splitMdRow(lines[k]);
        const out = redactCells(ctx, cells, planOf.get(k), implicit.has(k));
        if (out) { lines[k] = lead + out.join('|') + trail; }
    }
    // CSV / TSV blocks: a header line and rows with the same number of delimiters.
    for (let i = 0; i < lines.length - 1; i++) {
        const d = lines[i].includes('\t') ? '\t' : lines[i].includes(',') ? ',' : lines[i].includes(';') ? ';' : '';
        if (!d || isRow(lines[i]) || /^\s*[{[<"'#>*|-]/.test(lines[i])) { continue; }
        const n = splitCsv(lines[i], d).length;
        if (n < 2 || splitCsv(lines[i + 1], d).length !== n || /^\s*[{[<]/.test(lines[i + 1])) { continue; }
        const headers = splitCsv(lines[i], d).map(h => h.replace(/^"|"$/g, '').trim());
        // A header row: short names only (no JSON, no prose, no values).
        if (headers.some(h => !/^[\p{L}][\p{L}\p{N} _\-./()#]{0,40}$/u.test(h)) || headers.filter(h => h.includes(' ')).length > n / 2 && headers.some(h => h.split(' ').length > 4)) { continue; }
        const plan = tablePlan(headers);
        let j = i + 1;
        while (j < lines.length && lines[j].trim() && splitCsv(lines[j], d).length === n) {
            const cells = splitCsv(lines[j], d);
            const out = redactCells(ctx, cells.map(c => c.replace(/^"|"$/g, '')), { ...plan, mapping: true, exampleCols: plan.mapping ? plan.exampleCols : [] });
            if (out) { lines[j] = out.map((c, x) => (cells[x].startsWith('"') ? `"${c}"` : c)).join(d); }
            j++;
        }
        i = j - 1;
    }
    return lines.join('\n');
}

// ── 3. Credentials without a structure ───────────────────────────────────────

function looseSecrets(ctx: Ctx, text: string): string {
    if (!ctx.layers.secrets) { return text; }
    // "the password is Summer2024!", "API key: …" in prose.
    // Typed text also without a verb ("pwd - Welcome1", "(password Winter2025)"); the guard over skill text keeps the verb.
    // Without a verb only on the same line, and a dash only with spaces around it ("pwd - Welcome1", never "token-variable-name").
    const said = ctx.mode === 'source' ? String.raw`(?:\s+(?:is|was|=|:|will be|set to|becomes)\s+|[ \t]+[-\u2013\u2014][ \t]+|[ \t]+)` : String.raw`\s+(?:is|was|=|:|will be|set to|becomes)\s+`;
    text = rep(text, new RegExp(String.raw`\b(password|passwd|pwd|passphrase|pin|passcode|secret|client secret|api key|apikey|access key|account key|token|access token|subscription key|shared access key)` + said + String.raw`["'\u201C\u2018` + '`' + String.raw`]?([^\s"'\u201D\u2019` + '`' + String.raw`,;<>()]{4,})`, 'gi'),
        (m, k: string, raw: string) => {
            // Markdown emphasis around a word ("secret **names**") is not part of a value.
            const v = raw.replace(/^[*_~]+|(?<![*_~])[*_~]+$/g, '');
            if (!v) { return m; }
            const t = v.replace(/[.!?]$/, (x: string) => (/[A-Za-z0-9]/.test(v.slice(-2, -1)) && x === '.' ? '' : x));
            if (MASK.test(t) || isPlaceholder(t) || R.NOT_VALUE.test(t) || allowed(ctx, t)) { return m; }
            const kl = k.toLowerCase();
            const pin = /^(?:pin|passcode)$/.test(kl) && /^\d{4,8}$/.test(t);
            if (!pin && !R.looksLikeSecret(t) && !(/\d/.test(t) && /[A-Za-z]/.test(t)) && !/[!@#$%^&*]/.test(t)) { return m; }
            const cat = /pass|pwd|pin/.test(kl) ? 'PASSWORD' : /token/.test(kl) ? 'TOKEN' : /secret/.test(kl) ? 'CREDENTIAL' : 'KEY';
            return m.replace(t, ph(ctx, cat, t));
        });
    // A sentence about a credential (typed text only, never the guard over skill text): a token in it
    // shaped like a password — letters and digits with a symbol inside ("Summer2024!", "P@ssw0rd")
    // or interleaved three times ("Pa55w0rd") — is protected: "Is Summer2024! ok as the SFTP password?".
    if (ctx.mode === 'source') {
        text = rep(text, /^.*\b(?:password|passwd|pwd|passphrase|passcode|pin|secret|credentials?|api[ -]?key|access[ -]?key|token|login|log[ -]?in|sign[ -]?in)\b.*$/gim, line =>
            line.replace(/(?<![^\s([{"'`,;])([^\s"'`()[\]{}<>,;]{6,})(?=$|[\s"'`)\]},;])/g, (tok: string) => {
                const t = tok.replace(/(?<![.,:;?])[.,:;?]+$/, '').replace(/^[*_`~]+|(?<![*_`~])[*_`~]+$/g, '');
                if (t.length < 6 || MASK.test(t) || HAS_MASK.test(t) || allowed(ctx, t) || /:\/\/|@[^@.]*\.|^[@$%/\\]|\/|\\/.test(t) || R.NOT_VALUE.test(t)) { return tok; }
                if (!/\d/.test(t) || !/[A-Za-z]/.test(t) || new RegExp(`^${GUID}$`).test(t)) { return tok; }
                if (!/[!#$%^&*?~@]/.test(t.slice(1)) && !randomCode(t)) { return tok; }
                return tok.replace(t, ph(ctx, 'PASSWORD', t));
            }));
    }
    // Long hex strings (keys, hashes of secrets) and high-entropy tokens.
    text = rep(text, /(?<![\w-])(?:[0-9a-f]{32,}|[0-9A-F]{32,})(?![\w-])/g, m => (allowed(ctx, m) || /^(\d)\1+$/.test(m) ? m : ph(ctx, 'KEY', m)));
    text = rep(text, /(?<![A-Za-z0-9+/=_\-\u0000\\])[A-Za-z0-9+/_-]{32,}={0,2}(?![A-Za-z0-9+/=_\-\u0000])/g, m => {
        if (allowed(ctx, m) || !R.looksLikeSecret(m) || R.shannon(m) < 4.0 || /^[/]|\/\//.test(m)) { return m; }
        const segs = m.split('/').filter(Boolean);
        if (segs.length > 2 && segs.every(s => s.length < 32)) { return m; }
        return ph(ctx, 'KEY', m);
    });
    return text;
}

// ── 4. Personal data in free text ────────────────────────────────────────────

interface Pattern { cat: string; rx: RegExp; check?: (v: string) => boolean; group?: number; guard?: boolean }

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+\\d{4}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})`;
const STREET = 'Street|St\\.?|Road|Rd\\.?|Avenue|Ave\\.?|Lane|Ln\\.?|Boulevard|Blvd\\.?|Drive|Dr\\.?|Court|Ct\\.?|Way|Place|Pl\\.?|Parkway|Pkwy\\.?|Square|Sq\\.?|Terrace|Close|Crescent|Highway|Hwy\\.?|Row|Mews|Gardens|Grove|Walk|Marg|Nagar';

const PII_PATTERNS: Pattern[] = [
    { cat: 'EMAIL', guard: true, rx: /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/g, check: v => !isFictionalEmail(v) },
    { cat: 'EMAIL', rx: /(?<![\w.%+-])[A-Za-z0-9._%+-]+\s*[[({<]\s*at\s*[\])}>]\s*[A-Za-z0-9-]+(?:\s*(?:[[({<]\s*dot\s*[\])}>]|\.)\s*[A-Za-z0-9-]+)+/gi },
    { cat: 'BANK', guard: true, rx: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, check: v => R.ibanValid(v) },
    { cat: 'CARD', guard: true, rx: /(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/g, check: v => { const d = v.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && R.luhn(d) && !/^(\d)\1+$/.test(d); } },
    { cat: 'PHONE', guard: true, rx: /(?<![\w+])\+\d{1,3}(?:[ .-]?\(?\d{1,5}\)?){2,6}(?![\w])/g, check: v => { const n = v.replace(/\D/g, '').length; return n >= 8 && n <= 15; } },
    { cat: 'PHONE', guard: true, rx: /(?<![\w(])\(\d{3}\) ?\d{3}[-. ]\d{4}(?![\w])/g },
    { cat: 'NATIONAL-ID', guard: true, rx: /(?<![\d-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/g },
    { cat: 'NATIONAL-ID', guard: true, rx: /\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/g },
    { cat: 'NATIONAL-ID', guard: true, rx: /(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?![\d])/g, check: v => R.cpfValid(v.replace(/\D/g, '')) },
    { cat: 'NATIONAL-ID', guard: true, rx: /(?<![\d-])\d{3}[ -]\d{3}[ -]\d{4}(?![\d-])/g, check: v => R.nhsValid(v.replace(/\D/g, '')) },
    { cat: 'NATIONAL-ID', guard: true, rx: /(?<![\d-])[2-9]\d{3}[ -]\d{4}[ -]\d{4}(?![\d-])/g, check: v => R.verhoeff(v.replace(/\D/g, '')) },
    { cat: 'NATIONAL-ID', guard: true, rx: /(?<![\d-])\d{3}[ -]\d{3}[ -]\d{3}(?![\d-])/g, check: v => R.luhn(v.replace(/\D/g, '')) && !/^(\d)\1+$/.test(v.replace(/\D/g, '')) },
    { cat: 'NATIONAL-ID', guard: true, rx: /\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b/g },
    { cat: 'PHONE', guard: true, rx: /(?<![\w+\-./:])(?:1[-.\s])?\d{3}[-.]\d{3}[-.]\d{4}(?![\w\-./])/g },
    { cat: 'PHONE', rx: /\b(?:phone|tel|telephone|mobile|cell|fax|call|ring|whatsapp|sms)\b\.?:?\s*(?:on|at|me|us|him|her|them|no\.?|number|#)?\s*((?:\+|00)?\d[\d\s().-]{5,18}\d)/gi, group: 1, check: v => { const n = v.replace(/\D/g, '').length; return n >= 7 && n <= 15; } },
    // An identity number right after its name, without a colon: "Aadhaar 2345 6789 0123", "passport no K1234567".
    { cat: 'NATIONAL-ID', rx: /\b(?:aadhaa?r|uidai|pan|ssn|social security(?: number| no\.?)?|passport|nhs|national insurance|ni number|nino|sin|cpf|nric|tax id|tin|driver'?s? licen[cs]e|driving licen[cs]e|licen[cs]e|id card|identity card|national id)(?:\s*(?:no\.?|number|num|#|card|id))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9 -]{2,20}[A-Z0-9])(?![A-Za-z0-9])/gi, group: 1, check: v => (v.match(/\d/g)?.length ?? 0) >= 3 },
    { cat: 'DOB', rx: new RegExp(`\\b(?:born(?:\\s+on)?|d\\.?o\\.?b\\.?|date\\s+of\\s+birth|birth\\s?date|birthday)\\s*[:\\-–]?\\s*${DATE}`, 'gi'), group: 1 },
    { cat: 'BANK', rx: /\b(?:account\s*(?:number|no\.?|#|num)\s*|acct\.?\s*(?:(?:no\.?|#)\s*)?|a\/c\s*(?:no\.?\s*)?|routing\s*(?:(?:number|no\.?)\s*)?|sort\s*code\s*|aba\s*)(?:[:#]\s*)?(\d[\d\s-]{4,20}\d)/gi, group: 1 },
    { cat: 'ADDRESS', rx: new RegExp(`\\b\\d{1,5}[A-Za-z]?(?:[-/]\\d{1,4}[A-Za-z]?)?\\s+(?:\\p{Lu}[\\p{L}'’.-]+\\s+){1,4}(?:${STREET})(?![\\p{L}])`, 'gu') },
    { cat: 'ADDRESS', rx: /\b\p{Lu}[\p{Ll}]+(?:straße|strasse|str\.|weg|gasse|platz|allee|laan|straat|vej|gatan|gade)\s+\d{1,4}[a-z]?\b/gu },
    { cat: 'ADDRESS', rx: /\b(?:GIR ?0AA|[A-PR-UWYZ][A-HK-Y]?\d[A-Z\d]? ?\d[ABD-HJLNP-UW-Z]{2})\b/g },
    { cat: 'ADDRESS', rx: /(?<=,\s*)[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/g },
    { cat: 'LOCATION', rx: /(?<![\d.])-?(?:[1-8]?\d\.\d{4,}|90\.0{4,})\s*,\s*-?(?:1[0-7]\d|0?\d{1,2})\.\d{4,}(?![\d.])/g },
    // UK numbers without a label or +44: mobiles "07700 900123", landlines "020 7946 0958" / "0161 496 0000".
    { cat: 'PHONE', rx: /(?<![\w+\-./:])0(?:7\d{3}[ -]?\d{6}|[1-3]\d{2,3}[ -]?\d{3,4}[ -]?\d{3,4})(?![\w\-/]|\.\w)/g, check: v => { const n = v.replace(/\D/g, '').length; return n === 10 || n === 11; } },
    // "Account 12345678" (a bank account, not a G/L or cost account, which are business tokens).
    { cat: 'BANK', rx: /(?<!(?:g\/l|gl|ledger|cost|revenue|expense|offset|vendor|customer)\s)\baccount\s*[:#]?\s*(\d{8,18})(?![\d-])/gi, group: 1 },
    // Staff numbers: "EMP-004521", "employee id E12345".
    { cat: 'ID', rx: /\b(?:EMP|EMPL|EMPID|STAFF|EID)[-_ ]?\d{3,10}\b/g },
    { cat: 'ID', rx: /\b(?:employee|staff|personnel)\s*(?:(?:id|no\.?|number|#|code)\s*)?(?:[:#]\s*)?([A-Z]{1,4}[-_]?\d{3,10}|\d{5,10})(?![\w-])/gi, group: 1 },
    // Spelt-out addresses: "john.smith at acmecorp dot com".
    { cat: 'EMAIL', rx: /(?<![\w.%+-])[A-Za-z0-9._%+-]{2,}\s+at\s+[A-Za-z0-9-]{2,}(?:\s+dot\s+[A-Za-z0-9-]{2,})+/gi, check: v => /\s+dot\s+(?:com|net|org|io|co|uk|in|de|fr|nl|au|ca|ch|eu|us|edu|gov|info|biz|me|ai)$/i.test(v) },
];

const NAME_TOKEN = "\\p{Lu}[\\p{Ll}'’-]+";
const HONORIFIC_NAME = new RegExp(`\\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Sir|Dame|Herr|Frau|Mme|Mlle|Shri|Smt)\\.?\\s+(${NAME_TOKEN}(?:\\s+(?:\\p{Lu}\\.|${NAME_TOKEN})){0,3})`, 'gu');
// Verbs that name a person (not "sent by" / "managed by", which systems do too).
const CONTEXT_NAME = new RegExp(`\\b(?:${['contact', 'contacted', 'ask', 'asked', 'cc', 'ping', 'reach out to', 'escalate to', 'escalated to', 'approved by', 'signed off by',
    'raised by', 'requested by', 'reviewed by', 'prepared by', 'written by', 'authored by', 'documented by', 'assigned to', 'confirmed by', 'confirmed with',
    'check with', 'thanks to', 'attn', 'attention', 'on behalf of', 'agreed with', 'spoke to', 'spoke with', 'met with', 'call', 'email', 'e-mail',
    'notify', 'inform'].map(ci).join('|')}):?\\s+(${NAME_TOKEN}(?:\\s+${NAME_TOKEN}){1,3})`, 'gu');
/** Confluence / Teams @mentions: "@Jane Doe", "@Doe, Jane". */
const MENTION_NAME = new RegExp(`(?<![\\w.@])@(${NAME_TOKEN}(?:,?\\s+${NAME_TOKEN}){1,3})`, 'gu');
/**
 * Page bylines, also when a Confluence header is flattened into "Last updated by | Doe, Jane (Contractor) | date"
 * or written without a colon: "Created by Doe, Jane", "Owner | Jane Doe".
 */
const BYLINE_NAME = new RegExp(`\\b(?:(?:${ci('last')}\\s+)?(?:${['created', 'updated', 'modified', 'edited', 'changed', 'owned', 'maintained', 'published'].map(ci).join('|')})\\s+${ci('by')}|(?:${['owner', 'author', 'approver', 'reviewer'].map(ci).join('|')})\\s*(?=\\|))\\s*(?:[:|–—-]\\s*)?@?(${NAME_TOKEN}(?:,?\\s+${NAME_TOKEN}){1,3})`, 'gu');

function personalData(ctx: Ctx, text: string): string {
    if (!ctx.layers.pii) { return text; }
    const source = ctx.mode === 'source';
    for (const p of PII_PATTERNS) {
        if (!source && !p.guard) { continue; }
        text = rep(text, p.rx, (m: string, ...args: unknown[]) => {
            const v = p.group ? String(args[p.group - 1] ?? '') : m;
            if (!v || MASK.test(v) || allowed(ctx, v.trim()) || (p.check && !p.check(v))) { return m; }
            return p.group ? m.replace(v, ph(ctx, p.cat, v.trim())) : ph(ctx, p.cat, m);
        });
    }
    if (source) {
        for (const rx of [HONORIFIC_NAME, CONTEXT_NAME, MENTION_NAME, BYLINE_NAME]) {
            text = rep(text, rx, (m: string, name: string) => {
                const n = name.trim();
                const plain = n.replace(/,\s*/g, ' ');
                if (allowed(ctx, n) || !R.isPersonName(plain) || R.hasTechWord(plain)) { return m; }
                ctx.persons.add(n);
                return m.replace(n, ph(ctx, 'PERSON', n));
            });
        }
        text = proseNames(ctx, text);
    }
    return text;
}

// ── 5. Names and organisations in prose, without a label (source mode) ───────

const PARTICLE = '(?:van|von|de|der|den|da|di|du|le|la|del|della|bin|binti|al|el|ibn|dos|das|do|ten|ter)';
const NAME_WORDS = `${NAME_TOKEN}(?:\\s+(?:\\p{Lu}\\.|${PARTICLE}|${NAME_TOKEN})){1,3}`;
const STREET_WORD = new RegExp(`^(?:${STREET})$`, 'i');
/** "Jane Doe (Product Owner)", "Priya Sharma — Integration Lead", "Rahul Verma, Developer". */
const ROLE_NAME = new RegExp(`(?<![\\p{L}\\p{N}_@])(${NAME_WORDS})[ \\t]*(?:[(\\uFF08][ \\t]*([^()\\uFF08\\uFF09\\n]{2,60}?)[ \\t]*[)\\uFF09]|[,\\u2013\\u2014-][ \\t]+([\\p{L}][\\p{L} &/-]{1,40}?)(?=[ \\t]*(?:$|[,;.|])))`, 'gmu');
/** A sign-off and the name under it ("Regards,\nJane Doe") or after it at the end of a line ("... today. Thanks, Priya"). */
const SIGN_OFF = new RegExp(`(?:^[ \\t]*|(?<=[.!?][ \\t]+))(?:${['regards', 'best regards', 'kind regards', 'warm regards', 'warmest regards', 'many thanks', 'thanks', 'thank you', 'cheers', 'sincerely',
    'yours sincerely', 'yours faithfully', 'best wishes', 'best', 'br', 'mit freundlichen grüßen', 'viele grüße', 'cordialement', 'saludos', 'atentamente', 'atenciosamente'].map(ci).join('|')})(?:[ \\t]*[,!.]?[ \\t]*\\n[ \\t]*|[ \\t]*,[ \\t]*)(${NAME_TOKEN}(?:[ \\t]+(?:\\p{Lu}\\.|${PARTICLE}|${NAME_TOKEN})){0,3})[ \\t]*[.!]?[ \\t]*$`, 'gmu');
/** Lowercase names after a verb that only people do: "approved by john smith". */
const LOWER_CONTEXT = new RegExp(`\\b(?:${['approved by', 'reviewed by', 'prepared by', 'signed off by', 'authored by', 'written by', 'raised by', 'requested by', 'assigned to', 'escalate to', 'escalated to'].map(ci).join('|')})\\s+(\\p{Ll}[\\p{Ll}'’-]+(?:\\s+\\p{Ll}[\\p{Ll}'’-]+){1,2})`, 'gu');
/** "<Given name> <Surname>" in a sentence: "John Smith will handle the cutover". */
const GIVEN_NAME = new RegExp(`(?<![\\p{L}\\p{N}_@./\\[-])(${NAME_TOKEN})((?:\\s+\\p{Lu}\\.)?(?:\\s+${PARTICLE})*\\s+${NAME_TOKEN})(?![\\p{L}\\p{N}_@-])`, 'gu');
/** Chinese / Japanese / Korean role words followed by a name: "负责人是张伟", "担当者：田中". */
const CJK_ROLE_NAME = /(?:负责人|聯絡人|联系人|作者|审批人|審批人|审核人|批准人|对接人|經辦人|经办人|担当者|作成者|承認者|담당자|작성자|승인자)\s*(?:是|为|為|は|:|：)?\s*([\p{Script=Han}]{2,3}|[\p{Script=Hangul}]{2,4})/gu;
/** An organisation with a legal form: "Globex Corporation", "Initech Pvt Ltd", "Umbrella GmbH". */
const LEGAL_FORM = String.raw`(?:Corporation|Corp\.?|Incorporated|Inc\.?|Ltd\.?|Limited|LLC|L\.L\.C\.|LLP|GmbH|AG|PLC|plc|S\.A\.|B\.V\.|N\.V\.|S\.p\.A\.|S\.r\.l\.|Pty\.? Ltd\.?|Pvt\.? Ltd\.?|Private Limited|Co\.,? Ltd\.?)`;
const ORG_NAME = new RegExp(`(?<![\\p{L}\\p{N}_@./-])((?:[\\p{Lu}\\p{N}][\\p{L}\\p{N}&'’.-]{0,80},?\\s+){1,4}${LEGAL_FORM})(?![\\p{L}\\p{N}])`, 'gu');
const LEADING_NOT_ORG = /^(?:the|from|via|with|into|onto|to|for|and|or|by|of|at|in|on|send|sends|sent|receive|receives|received|call|calls|between|a|an)$/i;

/** A person name that is safe to replace: a name shape, no product / team / integration word. */
function nameOk(ctx: Ctx, n: string): boolean {
    const plain = n.replace(/,\s*/g, ' ').trim();
    return !!plain && !allowed(ctx, plain) && R.isPersonName(plain) && !R.hasTechWord(plain) && !R.NAME_LABEL_TECH.test(plain) && !R.NOT_A_PERSON.test(plain);
}

function proseNames(ctx: Ctx, text: string): string {
    const take = (m: string, n: string) => { ctx.persons.add(n); return m.replace(n, ph(ctx, 'PERSON', n)); };
    text = rep(text, ROLE_NAME, (m: string, name: string, paren: string | undefined, dash: string | undefined) => {
        const role = (paren ?? dash ?? '').trim();
        if (!R.ROLE_PHRASE.test(role)) { return m; }
        // "Escalation Contact Priya Sharma (Lead)": the name starts at its given name when there is one.
        const words = name.trim().split(/\s+/);
        const g = words.findIndex(w => R.isGivenName(w));
        const n = (g > 0 && words.length - g >= 2 ? words.slice(g) : words).join(' ');
        return nameOk(ctx, n) ? take(m, n) : m;
    });
    text = rep(text, SIGN_OFF, (m: string, name: string) => {
        const n = name.trim();
        // One word under a sign-off is a person only when it is a known given name ("Thanks,\nPriya").
        return (/\s/.test(n) ? nameOk(ctx, n) : R.isGivenName(n) && !allowed(ctx, n)) ? take(m, n) : m;
    });
    text = rep(text, LOWER_CONTEXT, (m: string, words: string) => {
        const w = words.split(/\s+/);
        for (const n of [w.join(' '), w.slice(0, 2).join(' ')]) {
            if (nameOk(ctx, n) && !n.split(/\s+/).some(R.isFillerWord)) { return take(m, n); }
        }
        return m;
    });
    text = rep(text, GIVEN_NAME, (m: string, first: string, rest: string) => {
        if (!R.isGivenName(first)) { return m; }
        const n = `${first}${rest}`.replace(/\s+/g, ' ');
        const last = n.split(' ').pop() ?? '';
        return STREET_WORD.test(last) || !nameOk(ctx, n) ? m : take(m, `${first}${rest}`);
    });
    text = rep(text, CJK_ROLE_NAME, (m: string, n: string) => (allowed(ctx, n) ? m : take(m, n)));
    if (ctx.layers.confidential) {
        text = rep(text, ORG_NAME, (m: string) => {
            const words = m.trim().split(/\s+/);
            while (words.length > 2 && (LEADING_NOT_ORG.test(words[0]) || R.hasTechWord(words[0]))) { words.shift(); }
            const org = words.join(' ');
            if (allowed(ctx, org) || !R.isOrgName(org.replace(/,/g, ''))) { return m; }
            ctx.clients.add(org);
            return m.replace(org, ph(ctx, 'CLIENT', org));
        });
    }
    return text;
}

/**
 * Every person / client name found anywhere is replaced everywhere (case-insensitive for full names), except
 * that a name found capitalised never replaces an all-lowercase phrase: "Will Grant" must not eat "will grant".
 */
function propagate(ctx: Ctx, text: string): string {
    const names: Array<[string, string]> = [
        ...Array.from(ctx.persons).map(n => [n, 'PERSON'] as [string, string]),
        ...Array.from(ctx.clients).map(n => [n, 'CLIENT'] as [string, string]),
    ].sort((a, b) => b[0].length - a[0].length);
    if (!names.length) { return text; }
    for (const [n, cat] of names) {
        if (n.length < 2) { continue; }
        const latin = /\p{Script=Latin}/u.test(n);
        const multi = /\s/.test(n);
        const parts = n.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
        const body = multi
            ? `(?:${parts.map(escapeRx).join(',?\\s+')}|${parts.length === 2 ? `${escapeRx(parts[1])},?\\s+${escapeRx(parts[0])}` : parts.map(escapeRx).join('\\s+')})`
            : escapeRx(n);
        const rx = latin ? new RegExp(`(?<![\\p{L}\\p{N}_\\[:-])${body}(?![\\p{L}\\p{N}_])`, multi ? 'giu' : 'gu') : new RegExp(body, 'gu');
        const cased = n !== n.toLowerCase();
        text = rep(text, rx, (m: string) => (multi && cased && m === m.toLowerCase() ? m : ph(ctx, cat, multi ? n : m)));
    }
    return text;
}

// ── 6. Client-confidential values ────────────────────────────────────────────

/**
 * Any scheme://host (tcps, smf, kafka, net.tcp, file …), not only the common ones; schemes whose "host" is an
 * app or extension id, not a network host, are left alone.
 */
const URL_SCHEMES = 'jdbc:[a-z]+|(?!(?:vscode(?:-insiders)?|chrome(?:-extension)?|moz-extension|edge|about|javascript|data|blob|ms-[a-z-]+):\\/\\/)[a-z][a-z0-9+.-]{1,15}';

/** Azure resource names (CAF style): type prefix, workload, environment, then a region and/or an instance number. */
const AZ_TYPES = 'logic|la|func|fa|kv|st|sa|sb|sbns|evhns|evh|ia|apim|appi|ai|log|law|rg|asp|plan|app|sql|sqldb|cosmos|cr|acr|aks|vnet|snet|pe|nsg|agw|adf|redis|srch|id|uami';
const AZ_ENV = /^(?:d|t|q|u|p|dev|dv|tst|test|qa|uat|sit|int|stg|stage|staging|pre|preprod|pprd|ppd|prd|prod|np|nonprod|sbx|sandbox|perf|dr)$/i;
const AZ_REGION = /^(?:weu|neu|we|ne|eus\d?|wus\d?|cus|ncus|scus|wcus|uks|ukw|sea|ea|eu\d?|us\d?|uk|cin|sin|jpe|jpw|aue|ause|frc|gwc|swn|sdc|noe|cac|cae|brs|westeurope|northeurope|(?:east|west|central|northcentral|southcentral|westcentral)us\d?|uk(?:south|west)|(?:southeast|east)asia|(?:central|south|west)india|japan(?:east|west)|australia(?:east|southeast)|francecentral|germanywestcentral|switzerlandnorth|swedencentral|norwayeast|canada(?:central|east)|brazilsouth)$/i;
const AZ_RESOURCE = new RegExp(`(?<![\\w.\\-/@:\\\\])(?:${AZ_TYPES})(?:-[A-Za-z0-9]+){2,7}(?![\\w-]|\\.[A-Za-z0-9])`, 'gi');
function azureResourceName(m: string): boolean {
    const segs = m.split('-').slice(1);
    return segs.some(s => AZ_ENV.test(s)) && segs.some(s => AZ_REGION.test(s) || /^\d{2,3}$/.test(s)) && segs.some(s => !AZ_ENV.test(s) && !AZ_REGION.test(s) && !/^\d+$/.test(s));
}

function confidential(ctx: Ctx, text: string): string {
    if (!ctx.layers.confidential) { return text; }
    const source = ctx.mode === 'source';
    const keep = (v: string) => !v || MASK.test(v) || allowed(ctx, v) || /^(?:@|\{|<|\$|%|\[)/.test(v);
    // Azure resource ids.
    text = rep(text, new RegExp(`(/subscriptions/)(${GUID})`, 'gi'), (m, a: string, id: string) => (keep(id) ? m : `${a}${ph(ctx, 'AZURE-ID', id.toLowerCase())}`));
    text = rep(text, /(\/resourceGroups\/)([A-Za-z0-9._()-]+)/gi, (m, a: string, rg: string) => (keep(rg) ? m : `${a}${ph(ctx, 'RESOURCE', rg)}`));
    text = rep(text, /(\/providers\/Microsoft\.[A-Za-z]+\/(?:namespaces|storageAccounts|vaults|servers|sites|service|registries|accounts|databaseAccounts|workspaces|components|serverfarms|managedClusters|virtualNetworks|flexibleServers|integrationAccounts|topics|domains|redis|searchServices)\/)([A-Za-z0-9._-]+)/gi,
        (m, a: string, n: string) => (keep(n) ? m : `${a}${ph(ctx, 'RESOURCE', n)}`));
    // Tenant / subscription / client / object ids next to what they are.
    text = rep(text, new RegExp(`\\b(tenant|directory|subscription|client|application|app|object|principal|managed identity|msi|spn|service principal|workspace|instrumentation|aad|entra)\\b([^\\n]{0,40}?)\\b(${GUID})\\b`, 'gi'),
        (m, k: string, mid: string, id: string) => (keep(id) ? m : `${k}${mid}${ph(ctx, 'AZURE-ID', id.toLowerCase())}`));
    if (source) {
        // Hosts in URLs: the client-specific part goes, a public service suffix stays.
        text = rep(text, new RegExp(`\\b((?:${URL_SCHEMES}):\\/\\/)((?:[^\\s/@"'<>]*@)?)(\\[[0-9a-fA-F:.]+\\]|[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)`, 'gi'),
            (m, scheme: string, user: string, host: string) => {
                if (keep(host)) { return m; }
                if (/^\[.*\]$/.test(host) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
                    return trivialIp(host) || /^\[::1\]$/.test(host) ? m : `${scheme}${user}${ph(ctx, 'IP', host.replace(/^\[|\]$/g, ''))}`;
                }
                const r = hostValue(ctx, host);
                return r === undefined ? m : `${scheme}${user}${r}`;
            });
        // Bare host names in prose (lowercase, known top-level domain).
        const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
        const HOST = `(?:${LABEL}\\.)+(?:${R.HOST_TLDS_LONG})|(?:${LABEL}\\.){2,}(?:${R.HOST_TLDS_SHORT})`;
        text = rep(text, new RegExp(`(?<![\\w.@/\\]\\\\:-])(${HOST})(?![\\w-]|\\.[a-z0-9])`, 'g'),
            (m: string) => (keep(m) ? m : hostValue(ctx, m) ?? m));
        // A domain after a bare "@" (no mailbox before it): the tenant in a portal link "#@acme.onmicrosoft.com/…", "users @acme.com".
        text = rep(text, new RegExp(`(?<![\\w.%+-])@(${HOST})(?![\\w-]|\\.[a-z0-9])`, 'g'), (m: string, host: string) => {
            const r = keep(host) ? undefined : hostValue(ctx, host);
            return r === undefined ? m : `@${r}`;
        });
        // Azure resource names in prose: "logic-acme-prd-weu-01", "kv-acme-prd-weu".
        text = rep(text, AZ_RESOURCE, (m: string) => (keep(m) || !azureResourceName(m) ? m : ph(ctx, 'RESOURCE', m)));
    }
    // IPv4 (with CIDR), IPv6, MAC.
    text = rep(text, /(?<![\w.])((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(\/\d{1,2})?(?![\w]|\.\d)/g, (m, ip: string, _cidr: string | undefined, off: number, all: string) => {
        if (trivialIp(ip) || allowed(ctx, ip) || /(?:version|ver|v)\s*[:=]?\s*["']?$/i.test(all.slice(Math.max(0, off - 12), off))) { return m; }
        return ph(ctx, 'IP', m);
    });
    text = rep(text, /(?<![\w:.])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,6}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,5})?)(?:\/\d{1,3})?(?![\w:])/g, (m: string) => {
        const groups = m.split('/')[0].split(':').filter(Boolean);
        if (groups.length < 3 || !/\d/.test(m) || allowed(ctx, m)) { return m; }
        return ph(ctx, 'IP', m.toLowerCase());
    });
    text = rep(text, /(?<![\w:-])[0-9A-Fa-f]{2}([:-])(?:[0-9A-Fa-f]{2}\1){4}[0-9A-Fa-f]{2}(?![\w:-])/g, m => (allowed(ctx, m) ? m : ph(ctx, 'MAC', m.toUpperCase())));
    return text;
}

/**
 * Matches a term case-insensitively, with any separator between its words, also inside camelCase /
 * kebab / snake identifiers ("Globex" in "wf-GlobexToSap"), but not inside an ordinary word ("Mars" in "Marshal").
 */
function replaceTerm(text: string, t: string, to: () => string): string {
    const body = t.split(/[\s_.@-]+/).filter(Boolean).map(escapeRx).join('[\\s_.@\\-]*');
    return text.replace(new RegExp(body, 'gi'), (m: string, off: number, all: string) => {
        const before = all[off - 1] ?? '';
        const after = all[off + m.length] ?? '';
        const first = m[0], last = m[m.length - 1];
        const word = (c: string) => /[\p{L}\p{N}]/u.test(c);
        const upper = (c: string) => /\p{Lu}/u.test(c), lower = (c: string) => /\p{Ll}/u.test(c);
        const capsRun = m === m.toUpperCase() && /\p{L}/u.test(m);
        const okBefore = !word(before) || /\p{N}/u.test(before) || (lower(before) && upper(first)) || (capsRun && upper(before) && t.length >= 4);
        const okAfter = !word(after) || /\p{N}/u.test(after) || (upper(after) && lower(last)) || (capsRun && upper(after) && t.length >= 4);
        return okBefore && okAfter ? to() : m;
    });
}

/** Configured terms ([CONFIDENTIAL:TERM-NN], numbered by position) and the engineer's own identity. */
function sensitiveTerms(ctx: Ctx, text: string): string {
    if (ctx.layers.confidential && ctx.terms.length) {
        const order = ctx.terms.map((t, i) => ({ t, n: i + 1 })).sort((a, b) => b.t.length - a.t.length);
        for (const { t, n } of order) {
            text = replaceTerm(text, t, () => { ctx.counts.TERM = (ctx.counts.TERM ?? 0) + 1; return ctx.vault.fixed('TERM', n, t); });
        }
    }
    if (ctx.layers.pii && ctx.identity.length) {
        for (const t of [...ctx.identity].sort((a, b) => b.length - a.length)) {
            if (allowed(ctx, t)) { continue; }
            text = replaceTerm(text, t, () => ph(ctx, /@/.test(t) ? 'EMAIL' : 'PERSON', t.toLowerCase()));
        }
    }
    return text;
}

// ── Unlabelled codes ─────────────────────────────────────────────────────────

/** Letters and digits interleaved three times or more: "wb34ab8756", "AB12CD34" — not "REQ00657", "sha256", "Solace2ASB". */
function randomCode(m: string): boolean {
    const digits = (m.match(/\d/g) ?? []).length;
    if (digits < 2 || m.length - digits < 2) { return false; }
    return (m.match(/(?<=\d)(?=[A-Za-z])|(?<=[A-Za-z])(?=\d)/g) ?? []).length >= 3;
}

/**
 * Values with no label at all (source mode): long numbers — account, card, phone or id numbers;
 * build values (counts, timeouts, ports, company codes) are far shorter — and random-looking codes
 * such as a password or a voucher code on a line of its own.
 */
function unlabelledCodes(ctx: Ctx, text: string): string {
    if (ctx.mode !== 'source' || !ctx.layers.confidential) { return text; }
    text = rep(text, /(?<![\w.,/:@#$%\\-])(?:\d{9,19}|\d{3,4}(?:[ -]\d{3,4}){2,4})(?![\w/:@-]|[.,]\d)/g, m => {
        const d = m.replace(/\D/g, '');
        return d.length < 9 || /^(\d)\1+$/.test(d) || allowed(ctx, m) ? m : ph(ctx, 'CODE', m);
    });
    text = rep(text, /(?<![\w.,/:@#$%\\-])[A-Za-z0-9]{8,64}(?![\w/:@-]|\.\w)/g, m => (allowed(ctx, m) || !randomCode(m) ? m : ph(ctx, 'CODE', m)));
    return text;
}

// ── Pipeline ─────────────────────────────────────────────────────────────────

function run(ctx: Ctx, input: string): string {
    if (!input) { return input; }
    // Many patterns below try every blank of a run: a run of thousands (no real document has one) would take minutes.
    let text = input.replace(/\r\n/g, '\n').replace(/(\s{200})\s+/g, '$1');
    // Every stage sees the placeholders of the earlier ones masked, so none is ever re-matched.
    for (const stage of [structuredSecrets, keyedValues, looseSecrets, personalData, propagate, confidential, unlabelledCodes, sensitiveTerms]) {
        text = masked(text, s => stage(ctx, s));
    }
    return text;
}

/** Protects one text. */
export function protectText(input: string, opts: ProtectOptions = {}): ProtectResult {
    const ctx = makeCtx(opts);
    if (opts.vault) { ctx.vault.seed(input); }
    return finish(ctx, run(ctx, input ?? ''));
}

/**
 * The last check on a finished prompt (mode guard). Placeholders already in the prompt are kept and
 * new ones are numbered after them.
 */
export function guardText(input: string, opts: PrivacyOptions = {}, vault = new PlaceholderVault()): ProtectResult {
    vault.seed(input);
    return protectText(input, { ...opts, mode: 'guard', vault });
}

export interface ProtectJsonResult<T> { value: T; counts: Record<string, number>; total: number; vault: PlaceholderVault }

/**
 * Protects a JSON value structurally (keys are schema and stay; values are checked with their key as
 * context, so `{"password": "x"}` and `{"path": "inputs.password", "value": "x"}` are caught).
 * `hidden` puts the values in the HIDDEN namespace and records which trigger / action each came from,
 * so they can be given back to that same action only (PlaceholderVault.resolver).
 */
export function protectJson<T>(value: T, opts: ProtectOptions & { hidden?: boolean } = {}): ProtectJsonResult<T> {
    const vault = opts.vault ?? new PlaceholderVault(!!opts.hidden);
    const ctx = makeCtx({ ...opts, vault });
    const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
    const walk = (v: unknown, key: string | undefined, depth: number): unknown => {
        if (depth > 60) { return undefined; }
        if (typeof v === 'string') {
            const rule = key ? R.keyRule(key) : undefined;
            if (rule && key !== 'value') {
                const r = convert(ctx, rule, v, v);
                if (r !== undefined) { return r; }
            }
            return run(ctx, v);
        }
        if (typeof v === 'number' && key) {
            const rule = R.keyRule(key);
            if (rule && NUMERIC_CATS.has(baseCat(rule.cat))) { const r = convert(ctx, rule, String(v), v); if (r !== undefined) { return r; } }
            return v;
        }
        if (Array.isArray(v)) { return v.map(x => walk(x, key, depth + 1)); }
        if (isObj(v)) {
            const sib = typeof v.name === 'string' && 'value' in v ? v.name
                : typeof v.path === 'string' && 'value' in v ? v.path.split(/[./]/).filter(Boolean).pop() : undefined;
            const out: Record<string, unknown> = {};
            for (const [k, x] of Object.entries(v)) {
                if ((k === 'triggers' || k === 'actions') && isObj(x)) {
                    const inner: Record<string, unknown> = {};
                    for (const [name, a] of Object.entries(x)) {
                        const prev = ctx.origin;
                        ctx.origin = name;
                        inner[name] = walk(a, undefined, depth + 2);
                        ctx.origin = prev;
                    }
                    out[k] = inner;
                    continue;
                }
                out[k] = walk(x, k === 'value' && sib ? sib : k, depth + 1);
            }
            return out;
        }
        return v;
    };
    const res = walk(value, undefined, 0) as T;
    const fin = finish(ctx, '');
    return { value: res, counts: fin.counts, total: fin.total, vault };
}

/** Short value-free summary for logs: "PASSWORD 2, EMAIL 1". */
export function describeCounts(counts: Record<string, number>): string {
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
}
