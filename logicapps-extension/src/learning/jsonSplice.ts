/**
 * Minimal-diff JSON edits. The catalog files (skills/<catalog skill>/assets/catalog/*.json) are hand
 * formatted (4-space indent, short arrays inline), so re-serialising a whole file would rewrite
 * thousands of lines for a one-field change. This module parses with source positions and splices
 * only the value that changed, formatted in the surrounding style.
 */

export type JNode =
    | { type: 'object'; start: number; end: number; props: Array<{ key: string; keyStart: number; value: JNode }> }
    | { type: 'array'; start: number; end: number; items: JNode[] }
    | { type: 'scalar'; start: number; end: number; value: unknown };

export function parseWithPositions(text: string): JNode {
    let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) { i++; } };
    const fail = (what: string): never => { throw new Error(`JSON parse error at ${i}: ${what}`); };
    const str = (): string => {
        const s = i;
        i++;
        while (i < text.length && text[i] !== '"') { i += text[i] === '\\' ? 2 : 1; }
        if (text[i] !== '"') { fail('unterminated string'); }
        i++;
        return JSON.parse(text.slice(s, i)) as string;
    };
    const value = (): JNode => {
        ws();
        const start = i;
        const c = text[i];
        if (c === '{') {
            i++;
            const props: Array<{ key: string; keyStart: number; value: JNode }> = [];
            ws();
            if (text[i] === '}') { i++; return { type: 'object', start, end: i, props }; }
            for (;;) {
                ws();
                if (text[i] !== '"') { fail('expected key'); }
                const keyStart = i;
                const key = str();
                ws();
                if (text[i] !== ':') { fail('expected :'); }
                i++;
                props.push({ key, keyStart, value: value() });
                ws();
                if (text[i] === ',') { i++; continue; }
                if (text[i] === '}') { i++; return { type: 'object', start, end: i, props }; }
                fail('expected , or }');
            }
        }
        if (c === '[') {
            i++;
            const items: JNode[] = [];
            ws();
            if (text[i] === ']') { i++; return { type: 'array', start, end: i, items }; }
            for (;;) {
                items.push(value());
                ws();
                if (text[i] === ',') { i++; continue; }
                if (text[i] === ']') { i++; return { type: 'array', start, end: i, items }; }
                fail('expected , or ]');
            }
        }
        if (c === '"') { const v = str(); return { type: 'scalar', start, end: i, value: v }; }
        const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 64));
        if (!m) { fail('unexpected token'); }
        i += m![0].length;
        return { type: 'scalar', start, end: i, value: JSON.parse(m![0]) };
    };
    const root = value();
    ws();
    if (i !== text.length) { fail('trailing content'); }
    return root;
}

/** Indent unit (e.g. 4 spaces) used by a JSON text. */
function indentUnit(text: string): string {
    const m = /\n([ \t]+)"/.exec(text);
    return m ? m[1] : '  ';
}

/** Leading whitespace of the line that contains offset `pos`. */
function lineIndent(text: string, pos: number): string {
    const ls = text.lastIndexOf('\n', pos - 1) + 1;
    return /^[ \t]*/.exec(text.slice(ls))![0];
}

const INLINE_MAX = 150;

/** "Inline when short" formatter in the catalog style: `["a", "b"]`, `{ "k": "v" }`. */
export function formatValue(v: unknown, indent: string, unit: string): string {
    const inline = inlineForm(v);
    if (inline !== undefined && indent.length + inline.length <= INLINE_MAX) { return inline; }
    if (Array.isArray(v)) {
        if (!v.length) { return '[]'; }
        const inner = indent + unit;
        return `[\n${v.map(x => inner + formatValue(x, inner, unit)).join(',\n')}\n${indent}]`;
    }
    if (v && typeof v === 'object') {
        const entries = Object.entries(v as Record<string, unknown>);
        if (!entries.length) { return '{}'; }
        const inner = indent + unit;
        return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${formatValue(x, inner, unit)}`).join(',\n')}\n${indent}}`;
    }
    return JSON.stringify(v);
}

function inlineForm(v: unknown, depth = 0): string | undefined {
    if (depth > 2) { return undefined; }
    if (Array.isArray(v)) {
        const parts = v.map(x => inlineForm(x, depth + 1));
        return parts.every(p => p !== undefined) ? `[${parts.join(', ')}]` : undefined;
    }
    if (v && typeof v === 'object') {
        const entries = Object.entries(v as Record<string, unknown>);
        if (!entries.length) { return '{}'; }
        const parts = entries.map(([k, x]) => { const f = inlineForm(x, depth + 1); return f === undefined ? undefined : `${JSON.stringify(k)}: ${f}`; });
        return parts.every(p => p !== undefined) ? `{ ${parts.join(', ')} }` : undefined;
    }
    return JSON.stringify(v);
}

export type PathSeg = string | number | { id: string };

/** Finds the node at `segs` ({id} selects the array item whose "id" equals it). */
export function nodeAt(root: JNode, segs: PathSeg[]): JNode | undefined {
    let n: JNode | undefined = root;
    for (const s of segs) {
        if (!n) { return undefined; }
        if (typeof s === 'string') {
            n = n.type === 'object' ? n.props.find(p => p.key === s)?.value : undefined;
        } else if (typeof s === 'number') {
            n = n.type === 'array' ? n.items[s] : undefined;
        } else {
            n = n.type === 'array' ? n.items.find(it => it.type === 'object' && it.props.some(p => p.key === 'id' && p.value.type === 'scalar' && p.value.value === s.id)) : undefined;
        }
    }
    return n;
}

/**
 * Sets the value at `segs` (creating the last key when missing) and returns the new text.
 * Only the changed value is re-formatted; everything else stays byte-identical.
 */
export function setJsonValue(text: string, segs: PathSeg[], value: unknown): string {
    const root = parseWithPositions(text);
    const unit = indentUnit(text);
    const existing = nodeAt(root, segs);
    if (existing) {
        const indent = lineIndent(text, existing.start);
        return text.slice(0, existing.start) + formatValue(value, indent, unit) + text.slice(existing.end);
    }
    const parentSegs = segs.slice(0, -1);
    const key = segs[segs.length - 1];
    const parent = nodeAt(root, parentSegs);
    if (!parent || parent.type !== 'object' || typeof key !== 'string') {
        throw new Error(`Cannot set ${describePath(segs)}: the parent object does not exist`);
    }
    return insertProp(text, parent, key, value, unit);
}

function insertProp(text: string, parent: Extract<JNode, { type: 'object' }>, key: string, value: unknown, unit: string): string {
    const multiline = text.slice(parent.start, parent.end).includes('\n');
    if (!parent.props.length || !multiline) {
        // Inline or empty object: re-format just this object.
        const obj = JSON.parse(text.slice(parent.start, parent.end)) as Record<string, unknown>;
        obj[key] = value;
        const indent = lineIndent(text, parent.start);
        // An inline object stays inline (the catalog keeps verification / settings on one line).
        const keep = parent.props.length && !multiline ? inlineForm(obj) : undefined;
        return text.slice(0, parent.start) + (keep ?? formatValue(obj, indent, unit)) + text.slice(parent.end);
    }
    const last = parent.props[parent.props.length - 1];
    const indent = lineIndent(text, last.keyStart);
    const ins = `,\n${indent}${JSON.stringify(key)}: ${formatValue(value, indent, unit)}`;
    return text.slice(0, last.value.end) + ins + text.slice(last.value.end);
}

/** Appends an item to the array at `segs`. */
export function appendJsonItem(text: string, segs: PathSeg[], value: unknown): string {
    const root = parseWithPositions(text);
    const unit = indentUnit(text);
    const arr = nodeAt(root, segs);
    if (!arr || arr.type !== 'array') { throw new Error(`${describePath(segs)} is not an array`); }
    if (!arr.items.length || !text.slice(arr.start, arr.end).includes('\n')) {
        const cur = JSON.parse(text.slice(arr.start, arr.end)) as unknown[];
        cur.push(value);
        const keep = arr.items.length ? inlineForm(cur) : undefined;
        return text.slice(0, arr.start) + (keep ?? formatValue(cur, lineIndent(text, arr.start), unit)) + text.slice(arr.end);
    }
    const last = arr.items[arr.items.length - 1];
    const indent = lineIndent(text, last.start);
    return text.slice(0, last.end) + `,\n${indent}${formatValue(value, indent, unit)}` + text.slice(last.end);
}

export function describePath(segs: PathSeg[]): string {
    return segs.map(s => (typeof s === 'object' ? `[id=${s.id}]` : String(s))).join('.');
}

/** Splits "inputs.retryPolicy.count" / "parameters[0].name" into segments. */
export function splitPath(p: string): PathSeg[] {
    const out: PathSeg[] = [];
    for (const part of p.split('.')) {
        const m = /^([^[\]]*)((\[\d+\])*)$/.exec(part);
        if (!m) { throw new Error(`Bad path segment "${part}"`); }
        if (m[1]) { out.push(m[1]); }
        for (const ix of m[2].match(/\d+/g) ?? []) { out.push(Number(ix)); }
    }
    if (!out.length) { throw new Error('Empty path'); }
    return out;
}

export function getAtPath(obj: unknown, segs: PathSeg[]): unknown {
    let cur: unknown = obj;
    for (const s of segs) {
        if (cur === null || cur === undefined) { return undefined; }
        if (typeof s === 'object') {
            cur = Array.isArray(cur) ? cur.find(x => x && typeof x === 'object' && (x as Record<string, unknown>).id === s.id) : undefined;
        } else {
            cur = (cur as Record<string | number, unknown>)[s];
        }
    }
    return cur;
}
