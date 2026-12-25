import { plainTextDeep } from '../shared/plainText';

/**
 * Extracts the first complete JSON object from model output that may be wrapped in code fences
 * or surrounded by prose. Throws when no parseable object is found. Special characters never
 * survive (see plainText): every AI answer, fresh or cached, passes through here.
 */
export function extractJsonObject(text: string): unknown {
    return plainTextDeep(parseFirstObject(text));
}

function parseFirstObject(text: string): unknown {
    const fenced = text.match(/```(?:json)?\s*\n([\s\S]*?)\n```/i);
    const candidates = fenced ? [fenced[1], text] : [text];
    for (const c of candidates) {
        const start = c.indexOf('{');
        if (start < 0) { continue; }
        let depth = 0, inStr = false, esc = false;
        for (let i = start; i < c.length; i++) {
            const ch = c[i];
            if (inStr) {
                if (esc) { esc = false; }
                else if (ch === '\\') { esc = true; }
                else if (ch === '"') { inStr = false; }
                continue;
            }
            if (ch === '"') { inStr = true; }
            else if (ch === '{') { depth++; }
            else if (ch === '}') {
                depth--;
                if (depth === 0) {
                    const slice = c.slice(start, i + 1);
                    try { return JSON.parse(slice); } catch { /* try trailing-comma repair below */ }
                    try { return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')); } catch { break; }
                }
            }
        }
    }
    throw new Error('The model did not return valid JSON');
}

export function asString(v: unknown, max = 4000): string {
    if (typeof v === 'string') { return v.slice(0, max); }
    if (v === null || v === undefined) { return ''; }
    return String(v).slice(0, max);
}

export function asStringArray(v: unknown, maxItems = 50, maxLen = 500): string[] {
    if (!Array.isArray(v)) { return typeof v === 'string' && v.trim() ? [v.slice(0, maxLen)] : []; }
    return v.filter(x => typeof x === 'string' && x.trim()).slice(0, maxItems).map(x => (x as string).slice(0, maxLen));
}
