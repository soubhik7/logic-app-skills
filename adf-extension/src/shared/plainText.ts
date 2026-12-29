/**
 * Plain text: special characters that leak out of Word / PDF documents, wiki pages and model answers
 * are never shown, stored, sent or written. Documents, guideline pages, every AI answer (fresh or
 * cached) and the chat stream pass through here.
 *
 *   1. Mojibake (UTF-8 read as Windows-1252 / Latin-1) is repaired, e.g. "caf" + U+00C3 U+00A9 → "cafe" with
 *      an acute accent, or U+00E2 U+20AC U+2122 → a right single quote.
 *   2. Reference signs: the section sign (U+00A7) and the pilcrow (U+00B6) before a number become
 *      "Section 4.2" / "Paragraph 3"; anywhere else they are dropped.
 *   3. Invisible characters are removed: control characters (tab and line breaks stay), zero-width
 *      space, word joiner, byte-order mark, soft hyphen, the U+FFFD replacement character, and
 *      private-use glyphs of symbol fonts (Word's Symbol / Wingdings bullets).
 *   4. Odd spaces (no-break, narrow, thin, figure, em ...) become a plain space; line / paragraph
 *      separators become a line break.
 *
 * Letters of every script, accents, dashes, quotes, ellipsis, arrows and bullets are kept, as are the
 * zero-width joiner / non-joiner (emoji, Arabic, Persian, Indic; not between two ASCII characters, where
 * they only hide an address or a name from the privacy patterns) and direction marks.
 * Every special character in this file is written as an escape. Pure — no vscode import.
 */

/** Windows-1252 characters of the bytes 0x80–0x9F (where it differs from Latin-1). */
const CP1252: Record<string, number> = {
    '\u20AC': 0x80, '\u201A': 0x82, '\u0192': 0x83, '\u201E': 0x84, '\u2026': 0x85, '\u2020': 0x86, '\u2021': 0x87,
    '\u02C6': 0x88, '\u2030': 0x89, '\u0160': 0x8A, '\u2039': 0x8B, '\u0152': 0x8C, '\u017D': 0x8E, '\u2018': 0x91,
    '\u2019': 0x92, '\u201C': 0x93, '\u201D': 0x94, '\u2022': 0x95, '\u2013': 0x96, '\u2014': 0x97, '\u02DC': 0x98,
    '\u2122': 0x99, '\u0161': 0x9A, '\u203A': 0x9B, '\u0153': 0x9C, '\u017E': 0x9E, '\u0178': 0x9F,
};
const hex = (ch: string) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
/** Characters that stand for a UTF-8 continuation byte (0x80–0xBF) once mis-decoded. */
const CONT = `\\u0080-\\u00BF${Object.keys(CP1252).map(hex).join('')}`;
/** A UTF-8 lead byte read as one character, followed by continuation bytes read as characters. */
const MOJIBAKE = new RegExp(`[\\u00C2-\\u00F4][${CONT}]{1,3}`, 'g');
/** Fast pre-check: text without any of these is returned as it is. */
const SUSPECT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u00A0\u00A7\u00AD\u00B6\u00C2-\u00F4\u180E\u2000-\u200D\u2061-\u2064\u2028\u2029\u202F\u205F\u2060\uE000-\uF8FF\uFEFF\uFFFD]/;
const SECTION_NUMBER = /(?<!\u00A7)\u00A7+[ \t\u00A0]*(?=\d)/g;
const PARAGRAPH_NUMBER = /(?<!\u00B6)\u00B6+[ \t\u00A0]*(?=\d)/g;
const SIGNS = /[\u00A7\u00B6]+[ \t\u00A0]?/g;
const SEPARATORS = /[\u2028\u2029]/g;
const SPACES = /[\u00A0\u2000-\u200A\u202F\u205F]/g;
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B\u2060\uFEFF\uFFFD\uE000-\uF8FF]/g;
/**
 * Zero-width joiner / non-joiner between two ASCII characters: no script or emoji needs one there, but it
 * splits an e-mail address or a name so no pattern sees it ("jane<ZWJ>.doe@corp.com"). Invisible operators
 * (U+2061–U+2064) and the Mongolian vowel separator are dropped everywhere.
 */
const ASCII_JOINER = /(?<=[\u0021-\u007E])[\u200C\u200D]+(?=[\u0021-\u007E])/g;
const INVISIBLE_OPERATORS = /[\u2061-\u2064\u180E]/g;

function byteOf(ch: string): number {
    const c = ch.charCodeAt(0);
    return c <= 0xFF ? c : CP1252[ch] ?? -1;
}

/** One mis-decoded UTF-8 sequence back to its character; the match unchanged when it is not one. */
function repairSequence(m: string): string {
    const b = Array.from(m, byteOf);
    const need = b[0] >= 0xF0 ? 4 : b[0] >= 0xE0 ? 3 : 2;
    if (b.length < need) { return m; }
    let cp = b[0] & (need === 2 ? 0x1F : need === 3 ? 0x0F : 0x07);
    for (let i = 1; i < need; i++) { cp = (cp << 6) | (b[i] & 0x3F); }
    // Two bytes: only Latin, Greek, Cyrillic, Hebrew and Arabic (up to U+06FF), so real text such as
    // German sharp s + closing quote, or a word ending in U-umlaut before a dash, is never "repaired".
    const ok = need === 2 ? cp >= 0x80 && cp <= 0x6FF : need === 3 ? cp >= 0x800 && (cp < 0xD800 || cp > 0xDFFF) : cp >= 0x10000 && cp <= 0x10FFFF;
    return ok ? String.fromCodePoint(cp) + m.slice(need) : m;
}

function repairMojibake(text: string): string {
    // Text encoded twice needs a second pass.
    for (let pass = 0; pass < 2; pass++) {
        const next = text.replace(MOJIBAKE, repairSequence);
        if (next === text) { break; }
        text = next;
    }
    return text;
}

/** "LLD<sign>4" → "LLD Section 4": a space when the sign follows a letter or digit. */
const word = (label: string) => (_m: string, at: number, s: string) => `${at > 0 && /[\p{L}\p{N}]/u.test(s[at - 1]) ? ' ' : ''}${label} `;

export function plainText(text: string): string {
    if (!text || !SUSPECT.test(text)) { return text; }
    return repairMojibake(text)
        .replace(SECTION_NUMBER, word('Section'))
        .replace(PARAGRAPH_NUMBER, word('Paragraph'))
        .replace(SIGNS, '')
        .replace(SEPARATORS, '\n')
        .replace(SPACES, ' ')
        .replace(INVISIBLE, '')
        .replace(ASCII_JOINER, '')
        .replace(INVISIBLE_OPERATORS, '');
}

/** plainText on every string of a parsed JSON value (keys included). */
export function plainTextDeep<T>(value: T): T {
    if (typeof value === 'string') { return plainText(value) as T; }
    if (Array.isArray(value)) { return value.map(v => plainTextDeep(v)) as T; }
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) { out[plainText(k)] = plainTextDeep(v); }
        return out as T;
    }
    return value;
}
