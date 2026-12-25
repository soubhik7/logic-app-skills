/**
 * Sanitising observations before they leave the machine (skill rule LRN-03): strip environment
 * values, secrets, tenant / subscription ids, real URLs, hosts and IPs; keep @appsetting()
 * references, <TODO:…> placeholders and protected-value placeholders. Personal data, credentials
 * and client-confidential values go through the same protection as the LLD (src/security/protect.ts).
 * Applied to every string inside an observation, recursively, with its key as context.
 */
import { protectJson, protectText, type PrivacyOptions } from '../security/protect';

const KEEP = /@appsetting\('[^']*'\)|@parameters\('[^']*'\)|<TODO:[^>]*>|\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):[A-Z][A-Z0-9-]*?-\d{2,}\]/g;

/** The hub is stricter than a prompt: no URL, id, IP or host survives in any form. */
const RULES: Array<[RegExp, string]> = [
    [/\bhttps?:\/\/[^\s"'<>)]+/gi, '<URL>'],
    [/\b(?:s?ftps?|sb|amqps?|wss?|tcp|ldaps?|smb):\/\/[^\s"'<>)]+/gi, '<URL>'],
    [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<GUID>'],
    [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<IP>'],
    [/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:servicebus\.windows\.net|blob\.core\.windows\.net|database\.windows\.net|azurewebsites\.net|azure-api\.net|vault\.azure\.net|documents\.azure\.com|cloudapp\.net)\b/gi, '<HOST>'],
    [/\b[A-Za-z0-9+/]{40,}={0,2}/g, '<REDACTED:blob>'],
];

function options(p: PrivacyOptions | string[]): PrivacyOptions {
    return Array.isArray(p) ? { allowList: p } : p;
}

/** Sanitises one string (keeps the governed placeholders untouched). */
export function sanitizeText(input: string, privacy: PrivacyOptions | string[] = []): string {
    if (!input) { return input; }
    // Credentials, personal data and confidential values first: they need the full URL / key context.
    let s = protectText(input, options(privacy)).text;
    const kept: string[] = [];
    s = s.replace(KEEP, m => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
    for (const [rx, rep] of RULES) { s = s.replace(rx, rep); }
    return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[Number(i)] ?? '');
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function clip(v: unknown, depth: number): unknown {
    if (depth > 40) { return undefined; }
    if (typeof v === 'string') { return v.slice(0, 4000); }
    if (Array.isArray(v)) { return v.slice(0, 200).map(x => clip(x, depth + 1)); }
    if (isObj(v)) {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) { out[k] = clip(x, depth + 1); }
        return out;
    }
    return v;
}

/** Second pass on every string: the hub rules (no URL, id, IP or host in any form). */
function strict(v: unknown, privacy: PrivacyOptions): unknown {
    if (typeof v === 'string') { return sanitizeText(v, privacy); }
    if (Array.isArray(v)) { return v.map(x => strict(x, privacy)); }
    if (isObj(v)) {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) { out[k] = strict(x, privacy); }
        return out;
    }
    return v;
}

/**
 * Deep-sanitises any JSON value (object keys are kept, they are schema, not data). Values are
 * protected with their key as context — `{"password": "x"}` and an edit
 * `{"path": "inputs.authentication.password", "value": "x"}` are both caught.
 */
export function sanitizeValue<T>(v: T, privacy: PrivacyOptions | string[] = [], depth = 0): T {
    if (depth > 40) { return undefined as unknown as T; }
    const opts = options(privacy);
    const keyed = protectJson(clip(v, depth), opts).value;
    return strict(keyed, opts) as T;
}

/**
 * A finding about a design fact (FACT-*, factCheck.ts) quotes the design. The hub learns which fact, parameter and
 * check it is about — never the value the document gives. (A message that was cut off is masked to its end.)
 */
export function withoutDesignValues(rule: string | undefined, message: string): string {
    if (!/^FACT-/.test(rule ?? '')) { return message; }
    return message
        .replace(/ = ".*?(?:"(?=\) is for "|, but ")|$)/s, ' = "…"')
        .replace(/" is ".*?(?:"(?= \(FACT-CONFLICT\))|$)/s, '" is "…"')
        .replace(/(tracked property )".*?(?:"|$)/s, '$1"…"');
}
