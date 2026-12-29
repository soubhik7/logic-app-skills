/**
 * Reads tags and tag pairs out of HTML / XML in one pass, and inflates compressed parts up to a limit.
 *
 * Written as one RegExp, `<p[^>]*>([\s\S]*?)<\/p>` reads to the end of the text again for every start that has
 * no end: a few hundred KB of "<p><p><p>…" in a web page or a .docx then block the extension host for minutes.
 * These helpers find the same matches but remember where the next ">" and the next end tag are.
 */
import * as zlib from 'zlib';

type Find = (from: number) => RegExpExecArray | undefined;

/** The next match of `re` at or after a position. Asked with rising positions, it reads the text once. */
function finder(s: string, re: RegExp): Find {
    const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let asked = -1;
    let hit: RegExpExecArray | null = null;
    return from => {
        if (asked >= 0 && from >= asked && (!hit || hit.index >= from)) { return hit ?? undefined; }
        rx.lastIndex = from;
        hit = rx.exec(s);
        asked = from;
        return hit ?? undefined;
    };
}

export interface Block {
    index: number;
    end: number;
    /** The match of the start pattern (its groups name the tag). */
    open: RegExpExecArray;
    /** Text between the start pattern and the ">" of the tag. */
    attrs: string;
    /** Content up to the first end tag; undefined for `<x …/>`. */
    inner: string | undefined;
}

export interface BlockOptions {
    /** false: the content starts right after the start pattern, not after the ">" of the tag. */
    tag?: boolean;
    /** `<x …/>` is a block without content. */
    selfClosing?: boolean;
}

type Close = RegExp | ((open: RegExpExecArray) => RegExp);

/** Every start (`open`, without its attributes and ">") with the first end after it, from left to right, not nested. */
export function* blocks(s: string, open: RegExp, close: Close, o: BlockOptions = {}): Generator<Block, undefined> {
    const start = finder(s, open);
    const gt = finder(s, />/);
    const ends = new Map<string, Find>();
    for (let at = 0; ;) {
        const m = start(at);
        if (!m) { return undefined; }
        let body = m.index + m[0].length;
        let attrs = '';
        if (o.tag !== false) {
            const g = gt(body);
            if (!g) { return undefined; }
            attrs = s.slice(body, g.index);
            body = g.index + 1;
            if (o.selfClosing && attrs.endsWith('/')) {
                yield { index: m.index, end: body, open: m, attrs: attrs.slice(0, -1), inner: undefined };
                at = body;
                continue;
            }
        }
        const re = typeof close === 'function' ? close(m) : close;
        let end = ends.get(re.source);
        if (!end) { ends.set(re.source, end = finder(s, re)); }
        const c = end(body);
        if (!c) { at = m.index + 1; continue; }
        yield { index: m.index, end: c.index + c[0].length, open: m, attrs, inner: s.slice(body, c.index) };
        at = c.index + c[0].length;
    }
}

export function firstBlock(s: string, open: RegExp, close: Close, o?: BlockOptions): Block | undefined {
    return blocks(s, open, close, o).next().value;
}

export function replaceBlocks(s: string, open: RegExp, close: Close, by: (b: Block) => string, o?: BlockOptions): string {
    let out = '';
    let at = 0;
    for (const b of blocks(s, open, close, o)) { out += s.slice(at, b.index) + by(b); at = b.end; }
    return at ? out + s.slice(at) : s;
}

/** Replaces every tag that starts with `open`, up to and including its ">". */
export function replaceTags(s: string, open: RegExp, by: string | ((open: RegExpExecArray) => string)): string {
    const start = finder(s, open);
    const gt = finder(s, />/);
    let out = '';
    let at = 0;
    for (;;) {
        const m = start(at);
        const g = m && gt(m.index + m[0].length);
        if (!m || !g) { return at ? out + s.slice(at) : s; }
        out += s.slice(at, m.index) + (typeof by === 'string' ? by : by(m));
        at = g.index + 1;
    }
}

/** The text without its tags: `s.replace(/<[^>]+>/g, by)`. */
export const stripTags = (s: string, by = ''): string => replaceTags(s, /<[^>]/, by);

/** Most a compressed part of a diagram may unpack to. A real page is far below 1 MB. */
export const MAX_INFLATED_BYTES = 32 * 1024 * 1024;

/** Inflates raw deflate or zlib data; throws when it is damaged or unpacks to more than `max` bytes. */
export function inflateCapped(data: Uint8Array, format: 'raw' | 'zlib', max = MAX_INFLATED_BYTES): Uint8Array {
    return (format === 'raw' ? zlib.inflateRawSync : zlib.inflateSync)(data, { maxOutputLength: max });
}
