/**
 * Tiny XML helpers for the document readers (no dependency): entity decoding, attribute parsing
 * and HTML-label flattening. Good enough for the well-formed XML that Office and draw.io write.
 * Tag patterns stop at "<" as well as ">" ("<" is always escaped inside a tag of well-formed XML): a run of
 * unclosed tags is then read once, not once per tag. Pairs of tags are read with scan.ts for the same reason.
 */
import { blocks, stripTags } from './scan';

export function decodeEntities(s: string): string {
    return s
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_, d: string) => safeCodePoint(Number(d)))
        .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeCodePoint(parseInt(h, 16)))
        .replace(/&amp;/g, '&');
}

function safeCodePoint(n: number): string {
    try { return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; } catch { return ''; }
}

/** Attributes of one start tag (`a="1" b='2'`), values entity-decoded. */
export function parseAttrs(s: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /(?<![\w:.-])[\d.-]*([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) { out[m[1]] = decodeEntities(m[2] ?? m[3] ?? ''); }
    return out;
}

/** A label that may hold HTML (draw.io html=1, Visio rich text) as one line of plain text. */
export function flattenLabel(s: string): string {
    if (!s) { return ''; }
    let t = s;
    // The value attribute is decoded once already; HTML inside it may be encoded a second time.
    if (/&lt;|&gt;|&amp;|&nbsp;|&#/.test(t)) { t = decodeEntities(t); }
    t = stripTags(t.replace(/<br\s*\/?>/gi, ' ').replace(/<\/(div|p|li|tr|h[1-6])>/gi, ' '));
    return decodeEntities(t).replace(/[ \s]+/g, ' ').trim();
}

/** Text of every `<tag>…</tag>` (e.g. a:t, w:t) in document order. */
export function textsOf(xml: string, tag: string): string[] {
    return Array.from(blocks(xml, new RegExp(`<${tag}\\b`), new RegExp(`</${tag}>`)), b => decodeEntities(stripTags(b.inner ?? '')));
}

/** OPC relationships (`*.rels`): id → target path resolved against `baseDir` (external links skipped). */
export function parseRels(xml: string | undefined, baseDir: string): Map<string, string> {
    const map = new Map<string, string>();
    if (!xml) { return map; }
    const re = /<Relationship\b([^<>]*?)\/?>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
        const a = parseAttrs(m[1]);
        if (!a.Id || !a.Target || a.TargetMode === 'External') { continue; }
        map.set(a.Id, resolvePath(baseDir, a.Target));
    }
    return map;
}

/** Joins an OPC target ("media/image1.png", "../media/x.png", "/word/media/x.png") to its folder. */
export function resolvePath(baseDir: string, target: string): string {
    if (target.startsWith('/')) { return target.slice(1); }
    const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
    for (const seg of target.split('/')) {
        if (seg === '..') { parts.pop(); } else if (seg && seg !== '.') { parts.push(seg); }
    }
    return parts.join('/');
}
