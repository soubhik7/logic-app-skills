/**
 * Diagrams → text the AI can follow. No AI and no dependency: draw.io (.drawio, .drawio.png,
 * .drawio.svg, diagrams embedded in Word pictures), Visio (.vsdx) and PowerPoint shapes are read
 * from their own XML and turned into the same structure:
 *
 *   Boxes and what is drawn inside them   (a workflow box and its steps, a system and its parts)
 *   Flows                                  (the arrows followed from start to end, with labels)
 *
 * Icons without a label take the text drawn next to them (Azure icon + caption below it); text
 * that sits on an arrow becomes that arrow's label ("XML", "SSL Certificate"); a box's name is its
 * own label or the first label in its top band. Everything is deterministic, so the same diagram
 * always gives the same text (and the same prompt cache).
 */
import { strFromU8 } from 'fflate';
import { safeUnzip } from './safeUnzip';
import { blocks, firstBlock, inflateCapped, replaceBlocks, stripTags } from './scan';
import { decodeEntities, parseAttrs, flattenLabel, parseRels } from './xml';

export interface Box { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

export interface GNode {
    id: string;
    label: string;
    /** What the shape is, from its icon / stencil (e.g. "Service Bus", "Azure Data Factory"). */
    hint?: string;
    box?: Box;
    /** A free text block (caption, note) rather than a shape. */
    isText?: boolean;
    /** A grouping shape with no meaning of its own (draw.io group, PowerPoint group). */
    group?: boolean;
    /** Explicit parent shape (draw.io / Visio group), used when geometry does not decide. */
    parentId?: string;
    order: number;
}

export type ArrowDir = 'forward' | 'reverse' | 'both' | 'none';

export interface GEdge {
    id: string;
    from?: string;
    to?: string;
    label: string;
    dashed?: boolean;
    dir?: ArrowDir;
    points?: Pt[];
    fromPt?: Pt;
    toPt?: Pt;
}

export interface DiagramPage { title: string; nodes: GNode[]; edges: GEdge[] }

export interface DiagramText { text: string; pages: number; shapes: number; arrows: number }

const MAX_PAGE_CHARS = 30_000;
/** Shapes (and arrows) of one page that are read. Every shape is compared with every other one, and the text is cut at MAX_PAGE_CHARS anyway. */
const MAX_PAGE_SHAPES = 3000;
/** Bends of one arrow that are read. */
const MAX_BENDS = 200;
/** Pages of one draw.io file that are read. */
const MAX_PAGES = 200;

// ── Geometry helpers ─────────────────────────────────────────────────────────

const area = (b: Box) => Math.max(1, b.w) * Math.max(1, b.h);
const center = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

function contains(outer: Box, inner: Box, tol = 4): boolean {
    return inner.x >= outer.x - tol && inner.y >= outer.y - tol
        && inner.x + inner.w <= outer.x + outer.w + tol && inner.y + inner.h <= outer.y + outer.h + tol;
}

function pointIn(b: Box, p: Pt, tol = 0): boolean {
    return p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * How well a text block works as the caption of an icon (lower is better); undefined = not a
 * caption. Captions sit just below, above or to the right of the icon.
 */
function captionScore(icon: Box, text: Box): number | undefined {
    const ic = center(icon), tc = center(text);
    const hOverlap = Math.abs(tc.x - ic.x) <= Math.max(icon.w, text.w) / 2 + 20;
    const below = text.y - (icon.y + icon.h);
    if (hOverlap && below >= -12 && below <= 45) { return Math.abs(below) + Math.abs(tc.x - ic.x) / 4; }
    const above = icon.y - (text.y + text.h);
    if (hOverlap && above >= -12 && above <= 30) { return 10 + Math.abs(above) + Math.abs(tc.x - ic.x) / 4; }
    const right = text.x - (icon.x + icon.w);
    const vOverlap = Math.abs(tc.y - ic.y) <= Math.max(icon.h, text.h) / 2 + 6;
    if (vOverlap && right >= -6 && right <= 30) { return 15 + Math.abs(right) + Math.abs(tc.y - ic.y) / 4; }
    return undefined;
}

/** Reading order: rows of roughly 40 units, then left to right. */
function readingOrder(a: GNode, b: GNode): number {
    if (a.box && b.box) {
        const ra = Math.round(a.box.y / 40), rb = Math.round(b.box.y / 40);
        if (ra !== rb) { return ra - rb; }
        if (a.box.x !== b.box.x) { return a.box.x - b.box.x; }
    }
    return a.order - b.order;
}

// ── Page → text ──────────────────────────────────────────────────────────────

/** Turns one page of shapes and arrows into "boxes" + "flows" text. */
export function renderPage(page: DiagramPage): { text: string; shapes: number; arrows: number } {
    const nodes = page.nodes.filter(n => n.label || n.hint || n.box).slice(0, MAX_PAGE_SHAPES);
    const cut = page.nodes.length > MAX_PAGE_SHAPES || page.edges.length > MAX_PAGE_SHAPES;
    const byId = new Map(nodes.map(n => [n.id, n]));

    // 1. Captions: an icon without a label takes the text block drawn next to it.
    const caption = new Map<string, string>();
    const captionOwner = new Map<string, string>(); // text id → icon id
    const texts = nodes.filter(n => n.isText && n.label && n.box);
    const pairs: Array<{ icon: GNode; text: GNode; s: number }> = [];
    for (const icon of nodes.filter(n => !n.isText && !n.group && !n.label && n.box)) {
        for (const t of texts) {
            const s = captionScore(icon.box!, t.box!);
            if (s !== undefined) { pairs.push({ icon, text: t, s }); }
        }
    }
    pairs.sort((a, b) => a.s - b.s);
    for (const p of pairs) {
        if (captionOwner.has(p.text.id) || caption.has(p.icon.id)) { continue; }
        caption.set(p.icon.id, p.text.label);
        captionOwner.set(p.text.id, p.icon.id);
    }
    const nameOf = (n: GNode) => n.label || caption.get(n.id) || '';

    // 2. Containment: the smallest shape that encloses another one is its box.
    const candidates = nodes.filter(n => n.box && !n.isText && !n.group && !captionOwner.has(n.id));
    const parent = new Map<string, string>();
    for (const n of nodes) {
        if (captionOwner.has(n.id) || n.group) { continue; }
        let best: GNode | undefined;
        if (n.box) {
            for (const c of candidates) {
                if (c === n || !contains(c.box!, n.box) || area(c.box!) <= area(n.box) * 1.2) { continue; }
                if (!best || area(c.box!) < area(best.box!)) { best = c; }
            }
        }
        if (!best && n.parentId) {
            // Explicit group parent: climb past grouping shapes to a real box.
            let p = byId.get(n.parentId);
            let guard = 0;
            while (p && p.group && p.parentId && guard++ < 20) { p = byId.get(p.parentId); }
            if (p && !p.group) { best = p; }
        }
        if (best) { parent.set(n.id, best.id); }
    }
    const containers = new Set(parent.values());

    // 3. A box without a label is named by the first label in its top band (e.g. a workflow icon + name).
    const titleNode = new Map<string, string>();
    for (const cid of containers) {
        const c = byId.get(cid)!;
        if (c.label || !c.box) { continue; }
        const band = c.box.y + Math.max(45, Math.min(c.box.h * 0.25, 90));
        const top = nodes
            .filter(n => parent.get(n.id) === cid && n.box && n.box.y <= band && nameOf(n) && !containers.has(n.id))
            .sort(readingOrder)[0];
        if (top) { titleNode.set(cid, top.id); }
    }
    const containerName = (id: string): string => {
        const c = byId.get(id)!;
        const own = nameOf(c);
        if (own) { return own; }
        const t = titleNode.get(id);
        if (t) { return nameOf(byId.get(t)!); }
        return c.hint ? `(${c.hint} box)` : '(unnamed box)';
    };
    const display = (n: GNode): string => {
        if (containers.has(n.id)) { return containerName(n.id); }
        const name = nameOf(n);
        const hint = n.hint && !name.toLowerCase().includes(n.hint.toLowerCase()) ? n.hint : '';
        if (name && hint) { return `${name} [${hint}]`; }
        return name || (hint ? `[${hint}]` : '');
    };

    // 4. Arrow ends: captions stand for their icon; loose ends attach to the shape under them.
    const pointShape = (p: Pt | undefined): string | undefined => {
        if (!p) { return undefined; }
        const under = nodes.filter(n => n.box && !n.isText && !n.group && pointIn(n.box, p, 12));
        const leaf = under.filter(n => !containers.has(n.id)).sort((a, b) => area(a.box!) - area(b.box!))[0];
        return (leaf ?? under.sort((a, b) => area(a.box!) - area(b.box!))[0])?.id;
    };
    const resolve = (id: string | undefined, pt: Pt | undefined): string | undefined => {
        let r = id && byId.has(id) ? id : pointShape(pt);
        if (r && captionOwner.has(r)) { r = captionOwner.get(r); }
        let guard = 0;
        while (r && byId.get(r)?.group && guard++ < 20) { r = byId.get(r)?.parentId; }
        return r;
    };
    const edges = page.edges.slice(0, MAX_PAGE_SHAPES).map(e => {
        let from = resolve(e.from, e.fromPt);
        let to = resolve(e.to, e.toPt);
        let dir = e.dir ?? 'forward';
        if (dir === 'reverse') { [from, to] = [to, from]; dir = 'forward'; }
        return { ...e, from, to, dir, labels: e.label ? [e.label] : [] as string[] };
    }).filter(e => e.from || e.to);

    // 5. Short free text lying on an arrow is that arrow's label.
    const onArrow = new Set<string>();
    const ends = (e: typeof edges[number]): Pt[] => {
        const a = e.from && byId.get(e.from)?.box ? center(byId.get(e.from)!.box!) : e.fromPt;
        const b = e.to && byId.get(e.to)?.box ? center(byId.get(e.to)!.box!) : e.toPt;
        return [a, ...(e.points ?? []), b].filter((p): p is Pt => !!p);
    };
    const titles = new Set(titleNode.values());
    for (const t of texts) {
        if (captionOwner.has(t.id) || titles.has(t.id) || t.label.length > 40) { continue; }
        const c = center(t.box!);
        let best: { e: typeof edges[number]; d: number } | undefined;
        for (const e of edges) {
            const line = ends(e);
            for (let i = 0; i + 1 < line.length; i++) {
                const d = distToSegment(c, line[i], line[i + 1]);
                if (d <= 14 + t.box!.h / 2 && (!best || d < best.d)) { best = { e, d }; }
            }
        }
        if (best) { best.e.labels.push(t.label); onArrow.add(t.id); }
    }

    // 6. Boxes and their contents.
    const lines: string[] = [];
    const shown = (n: GNode) => !captionOwner.has(n.id) && !onArrow.has(n.id) && !titles.has(n.id) && !!display(n);
    const childrenOf = (id: string | undefined) => nodes.filter(n => (id ? parent.get(n.id) === id : !parent.has(n.id)) && !n.group).sort(readingOrder);
    const renderBox = (id: string, depth: number) => {
        const kids = childrenOf(id);
        const leaves = kids.filter(k => !containers.has(k.id) && shown(k)).map(display);
        lines.push(`${'  '.repeat(depth)}- ${containerName(id)}${leaves.length ? `: ${leaves.join('; ')}` : ''}`);
        for (const k of kids.filter(x => containers.has(x.id))) { renderBox(k.id, depth + 1); }
    };
    const top = childrenOf(undefined);
    const topBoxes = top.filter(n => containers.has(n.id));
    const loose = top.filter(n => !containers.has(n.id) && shown(n)).map(display);
    if (topBoxes.length) {
        lines.push('Boxes and what is drawn inside them:');
        for (const b of topBoxes) { renderBox(b.id, 0); }
    }
    if (loose.length) { lines.push(`${topBoxes.length ? 'Outside any box' : 'Shapes'}: ${loose.join('; ')}`); }

    // 7. Flows: follow the arrows (each arrow is written once).
    const shownShapes = nodes.filter(n => containers.has(n.id) || shown(n)).length;
    if (edges.length) {
        const out = new Map<string, number[]>();
        const indeg = new Map<string, number>();
        edges.forEach((e, i) => {
            const f = e.from ?? `?${i}`;
            out.set(f, [...(out.get(f) ?? []), i]);
            if (e.to) { indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1); }
        });
        const used = new Set<number>();
        const boxOf = (id?: string) => (id ? parent.get(id) : undefined);
        const label = (id: string | undefined, prevBox: string | undefined | null) => {
            if (!id || id.startsWith('?')) { return '(not connected)'; }
            const n = byId.get(id);
            const d = n ? display(n) || '(unlabelled shape)' : '(not connected)';
            const b = boxOf(id);
            return b && b !== prevBox && !containers.has(id) ? `${d} (in ${containerName(b)})` : d;
        };
        const arrow = (e: typeof edges[number]) => {
            const sym = e.dir === 'both' ? '↔' : e.dir === 'none' ? '—' : e.dashed ? '⇢' : '→';
            const lab = [...new Set(e.labels.filter(Boolean))].join(', ');
            return lab ? ` ${sym}[${lab}] ` : ` ${sym} `;
        };
        const starts = [...out.keys()].sort((a, b) => {
            const za = (indeg.get(a) ?? 0) === 0 ? 0 : 1, zb = (indeg.get(b) ?? 0) === 0 ? 0 : 1;
            const na = byId.get(a), nb = byId.get(b);
            return za - zb || (na && nb ? readingOrder(na, nb) : 0);
        });
        const flows: string[] = [];
        for (const s of starts) {
            for (const first of out.get(s) ?? []) {
                if (used.has(first)) { continue; }
                used.add(first);
                let e = edges[first];
                let text = label(e.from ?? s, null);
                let prevBox = boxOf(e.from);
                let guard = 0;
                for (;;) {
                    text += arrow(e) + label(e.to, prevBox);
                    prevBox = boxOf(e.to) ?? prevBox;
                    const nextIds = e.to ? (out.get(e.to) ?? []).filter(i => !used.has(i)) : [];
                    if (!e.to || nextIds.length !== 1 || (indeg.get(e.to) ?? 0) > 1 || guard++ > 200) { break; }
                    used.add(nextIds[0]);
                    e = edges[nextIds[0]];
                }
                flows.push(text);
            }
        }
        lines.push('Flows (follow the arrows; → arrow, ⇢ dashed arrow, ↔ both ways, — line, [..] label on the arrow):');
        flows.forEach((f, i) => lines.push(`${i + 1}. ${f}`));
    }
    if (cut) { lines.unshift(`[only the first ${MAX_PAGE_SHAPES} shapes and arrows of this page were read]`); }
    let text = lines.join('\n');
    if (text.length > MAX_PAGE_CHARS) { text = `${text.slice(0, MAX_PAGE_CHARS)}\n[... diagram text truncated ...]`; }
    return { text, shapes: shownShapes, arrows: edges.length };
}

/** Several pages under one heading per page. */
export function renderDiagram(pages: DiagramPage[], source: string): DiagramText {
    const parts: string[] = [];
    let shapes = 0, arrows = 0;
    for (const p of pages) {
        const r = renderPage(p);
        if (!r.text.trim()) { continue; }
        shapes += r.shapes;
        arrows += r.arrows;
        parts.push(`### Diagram${pages.length > 1 || p.title ? ` "${p.title || 'page'}"` : ''} (${source}; ${r.shapes} shapes, ${r.arrows} arrows — read from the diagram file, not from a picture)\n${r.text}`);
    }
    return { text: parts.join('\n\n'), pages: pages.length, shapes, arrows };
}

// ── draw.io ──────────────────────────────────────────────────────────────────

interface RawCell {
    id: string; value: string; style: string; vertex: boolean; edge: boolean;
    parent?: string; source?: string; target?: string; order: number;
    geo?: { x: number; y: number; w: number; h: number; relative: boolean };
    sp?: Pt; tp?: Pt; points?: Pt[];
}

const num = (v: string | undefined) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

function cellFrom(a: Record<string, string>, inner: string, order: number): RawCell {
    const cell: RawCell = {
        id: a.id ?? `c${order}`, value: a.value ?? '', style: a.style ?? '',
        vertex: a.vertex === '1', edge: a.edge === '1', parent: a.parent, source: a.source, target: a.target, order,
    };
    const gm = firstBlock(inner, /<mxGeometry\b/, /<\/mxGeometry>/, { selfClosing: true });
    if (gm) {
        const g = parseAttrs(gm.attrs);
        cell.geo = { x: num(g.x), y: num(g.y), w: num(g.width), h: num(g.height), relative: g.relative === '1' };
        const body = gm.inner ?? '';
        const pointsIn = (xml: string) => Array.from(xml.matchAll(/<mxPoint\b([^<>]*?)\/?>/g), m => parseAttrs(m[1]));
        const at = (p: Record<string, string>): Pt => ({ x: num(p.x), y: num(p.y) });
        for (const p of pointsIn(body)) {
            if (p.as === 'sourcePoint') { cell.sp ??= at(p); } else if (p.as === 'targetPoint') { cell.tp ??= at(p); }
        }
        for (const arr of blocks(body, /<Array\b/, /<\/Array>/)) {
            if (parseAttrs(arr.attrs).as !== 'points') { continue; }
            cell.points = pointsIn(arr.inner ?? '').slice(0, MAX_BENDS).map(at);
            break;
        }
    }
    return cell;
}

/** Every mxCell of a graph model (labels of object/UserObject wrappers included). */
export function parseMxCells(xml: string): RawCell[] {
    const cells: RawCell[] = [];
    const cellsIn = (s: string) => blocks(s, /<mxCell\b/, /<\/mxCell>/, { selfClosing: true });
    // Wrappers are blanked out, so that their cell is not read a second time.
    const rest = replaceBlocks(xml, /<(object|UserObject)\b/, o => new RegExp(`</${o[1]}>`), b => {
        const w = parseAttrs(b.attrs);
        const [c] = cellsIn(b.inner ?? '');
        if (c) {
            const cell = cellFrom(parseAttrs(c.attrs), c.inner ?? '', b.index);
            if (w.id) { cell.id = w.id; }
            cell.value = w.label ?? w.value ?? cell.value;
            cells.push(cell);
        }
        return ' '.repeat(b.end - b.index);
    });
    for (const c of cellsIn(rest)) { cells.push(cellFrom(parseAttrs(c.attrs), c.inner ?? '', c.index)); }
    return cells.sort((a, b) => a.order - b.order);
}

function parseStyle(style: string): Record<string, string> {
    const out: Record<string, string> = {};
    style.split(';').forEach((part, i) => {
        const t = part.trim();
        if (!t) { return; }
        const eq = t.indexOf('=');
        if (eq < 0) { if (i === 0) { out._shape = t; } out[t] = '1'; } else { out[t.slice(0, eq)] = t.slice(eq + 1); }
    });
    return out;
}

/** "Service Bus" from an icon path or stencil name; undefined for plain shapes. */
export function iconHint(st: Record<string, string>): string | undefined {
    let raw = '';
    const img = st.image;
    if (img && !img.startsWith('data:')) {
        try { raw = decodeURIComponent(img); } catch { raw = img; }
        raw = raw.split(/[\\/]/).pop() ?? '';
    } else if (st.shape?.startsWith('mxgraph.')) {
        raw = st.shape.split('.').slice(-1)[0];
    } else if (st.resIcon?.startsWith('mxgraph.')) {
        raw = st.resIcon.split('.').slice(-1)[0];
    }
    raw = raw.replace(/\.(svg|png|jpe?g|gif)$/i, '').replace(/^\d+[-_]icon[-_]service[-_]/i, '').replace(/[_-]+/g, ' ').trim();
    return raw && raw.length <= 60 ? raw : undefined;
}

function arrowDir(st: Record<string, string>): ArrowDir {
    const end = st.endArrow ?? 'classic';
    const start = st.startArrow ?? 'none';
    const e = end !== 'none' && end !== '', s = start !== 'none' && start !== '';
    return e && s ? 'both' : e ? 'forward' : s ? 'reverse' : 'none';
}

/** Compressed draw.io page content: base64 → raw deflate → URI-encoded XML. */
export function decodeDrawioDiagram(content: string): string {
    const t = content.trim();
    if (!t || t.startsWith('<')) { return t; }
    let s: string;
    const bytes = new Uint8Array(Buffer.from(t, 'base64'));
    try { s = strFromU8(inflateCapped(bytes, 'raw')); } catch {
        try { s = strFromU8(inflateCapped(bytes, 'zlib')); } catch { return ''; }
    }
    try { return decodeURIComponent(s); } catch { return s; }
}

function drawioPage(modelXml: string, title: string): DiagramPage {
    const cells = parseMxCells(modelXml);
    const byId = new Map(cells.map(c => [c.id, c]));
    const offset = (parentId?: string): Pt => {
        let x = 0, y = 0, guard = 0;
        let p = parentId ? byId.get(parentId) : undefined;
        while (p && p.vertex && p.geo && guard++ < 50) {
            x += p.geo.x;
            y += p.geo.y;
            p = p.parent ? byId.get(p.parent) : undefined;
        }
        return { x, y };
    };
    const edgeIds = new Set(cells.filter(c => c.edge).map(c => c.id));
    const extra = new Map<string, string[]>();
    const nodes: GNode[] = [];
    const edges: GEdge[] = [];
    for (const c of cells) {
        if (c.vertex && c.parent && edgeIds.has(c.parent)) {
            const l = flattenLabel(c.value);
            const labels = extra.get(c.parent);
            if (l && labels) { labels.push(l); } else if (l) { extra.set(c.parent, [l]); }
            continue;
        }
        const st = parseStyle(c.style);
        if (c.vertex) {
            const off = offset(c.parent);
            const label = flattenLabel(c.value);
            const isText = st._shape === 'text' || st.text === '1' || st._shape === 'edgeLabel'
                || (!!label && st.strokeColor === 'none' && (st.fillColor === 'none' || !st.fillColor) && !st.image && !st.shape);
            nodes.push({
                id: c.id, label, hint: iconHint(st), isText, group: st._shape === 'group',
                box: c.geo && !c.geo.relative ? { x: c.geo.x + off.x, y: c.geo.y + off.y, w: c.geo.w, h: c.geo.h } : undefined,
                parentId: c.parent && byId.get(c.parent)?.vertex ? c.parent : undefined,
                order: c.order,
            });
        } else if (c.edge) {
            const off = offset(c.parent);
            const mv = (p?: Pt) => (p ? { x: p.x + off.x, y: p.y + off.y } : undefined);
            edges.push({
                id: c.id, from: c.source, to: c.target, label: flattenLabel(c.value), dashed: st.dashed === '1', dir: arrowDir(st),
                points: c.points?.map(p => mv(p)!), fromPt: mv(c.sp), toPt: mv(c.tp),
            });
        }
    }
    for (const e of edges) {
        const more = extra.get(e.id);
        if (more?.length) { e.label = [e.label, ...more].filter(Boolean).join(', '); }
    }
    return { title, nodes, edges };
}

/** Reads draw.io XML (<mxfile> with one or more pages, or a bare <mxGraphModel>). */
export function parseDrawio(xml: string): DiagramText | undefined {
    const pages: DiagramPage[] = [];
    if (/<mxfile\b/.test(xml)) {
        for (const b of blocks(xml, /<diagram\b/, /<\/diagram>/)) {
            if (pages.length >= MAX_PAGES) { break; }
            const a = parseAttrs(b.attrs);
            const model = decodeDrawioDiagram(b.inner ?? '');
            if (model) { pages.push(drawioPage(model, a.name ?? '')); }
        }
    } else if (/<mxGraphModel\b/.test(xml)) {
        pages.push(drawioPage(xml, ''));
    }
    if (!pages.length) { return undefined; }
    const r = renderDiagram(pages, 'draw.io');
    return r.text.trim() ? r : undefined;
}

export function looksLikeDrawio(text: string): boolean {
    return /<mxfile\b|<mxGraphModel\b/.test(text.slice(0, 4000));
}

// ── Pictures that carry a diagram ────────────────────────────────────────────

export function isPng(b: Uint8Array): boolean {
    return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}

/** Image MIME type from the first bytes (png, jpeg, gif, webp, bmp, tiff, emf, wmf). */
export function sniffImage(b: Uint8Array): string | undefined {
    if (isPng(b)) { return 'image/png'; }
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) { return 'image/jpeg'; }
    if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) { return 'image/gif'; }
    if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) { return 'image/webp'; }
    if (b.length > 2 && b[0] === 0x42 && b[1] === 0x4d) { return 'image/bmp'; }
    if (b.length > 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 0x2a))) { return 'image/tiff'; }
    if (b.length > 44 && b[0] === 0x01 && b[1] === 0 && b[2] === 0 && b[3] === 0 && b[40] === 0x20 && b[41] === 0x45 && b[42] === 0x4d && b[43] === 0x46) { return 'image/emf'; }
    if (b.length > 4 && ((b[0] === 0xd7 && b[1] === 0xcd && b[2] === 0xc6 && b[3] === 0x9a) || (b[0] === 0x01 && b[1] === 0x00 && b[2] === 0x09 && b[3] === 0x00))) { return 'image/wmf'; }
    return undefined;
}

const latin1 = (b: Uint8Array) => strFromU8(b, true);

/** The draw.io XML that draw.io stores inside an exported PNG (tEXt / zTXt / iTXt "mxfile"). */
export function drawioFromPng(buf: Uint8Array): string | undefined {
    if (!isPng(buf)) { return undefined; }
    let off = 8;
    while (off + 12 <= buf.length) {
        const len = ((buf[off] << 24) >>> 0) + (buf[off + 1] << 16) + (buf[off + 2] << 8) + buf[off + 3];
        const type = latin1(buf.subarray(off + 4, off + 8));
        if (off + 12 + len > buf.length) { break; }
        const data = buf.subarray(off + 8, off + 8 + len);
        if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
            const nul = data.indexOf(0);
            const key = nul > 0 ? latin1(data.subarray(0, nul)) : '';
            if (key === 'mxfile' || key === 'mxGraphModel') {
                try {
                    let val: string;
                    if (type === 'tEXt') { val = latin1(data.subarray(nul + 1)); }
                    else if (type === 'zTXt') { val = latin1(inflateCapped(data.subarray(nul + 2), 'zlib')); }
                    else {
                        const flag = data[nul + 1];
                        let p = nul + 3;
                        p = data.indexOf(0, p) + 1; // language tag
                        p = data.indexOf(0, p) + 1; // translated keyword
                        const body = data.subarray(p);
                        val = strFromU8(flag ? inflateCapped(body, 'zlib') : body);
                    }
                    const t = val.trim();
                    const xml = /^%3C/i.test(t) ? decodeURIComponent(t) : t;
                    if (looksLikeDrawio(xml)) { return xml; }
                } catch { /* not a readable diagram chunk */ }
            }
        }
        if (type === 'IEND') { break; }
        off += 12 + len;
    }
    return undefined;
}

/** The draw.io XML in an SVG exported by draw.io (`content` attribute of the root element). */
export function drawioFromSvg(svg: string): string | undefined {
    const root = /<svg\b([^<>]*)>/i.exec(svg);
    const content = root ? parseAttrs(root[1]).content : undefined;
    if (!content) { return undefined; }
    let t = content.trim();
    if (/^%3C/i.test(t)) { try { t = decodeURIComponent(t); } catch { /* keep */ } }
    return looksLikeDrawio(t) ? t : undefined;
}

/** Visible text of a plain SVG (labels only, no structure). */
export function svgText(svg: string): string {
    const out: string[] = [];
    for (const b of blocks(svg, /<text\b/i, /<\/text>/i)) {
        const t = flattenLabel(decodeEntities(stripTags(b.inner ?? '', ' ')));
        if (t && out[out.length - 1] !== t) { out.push(t); }
    }
    return out.join('\n');
}

// ── Visio (.vsdx) ────────────────────────────────────────────────────────────

const INCH = 96;

/** Reads a Visio .vsdx file: shapes, groups and connectors of every page. */
export function readVsdx(buf: Uint8Array): DiagramText | undefined {
    let files: Record<string, Uint8Array>;
    try { files = safeUnzip(buf, 'visio/'); } catch { return undefined; }
    const str = (p: string) => (files[p] ? strFromU8(files[p]) : undefined);
    const masters = new Map<string, string>();
    for (const m of (str('visio/masters/masters.xml') ?? '').matchAll(/<Master\b([^<>]*)>/g)) {
        const a = parseAttrs(m[1]);
        if (a.ID) { masters.set(a.ID, a.NameU ?? a.Name ?? ''); }
    }
    const rels = parseRels(str('visio/pages/_rels/pages.xml.rels'), 'visio/pages');
    const pageList: Array<{ name: string; file: string }> = [];
    for (const b of blocks(str('visio/pages/pages.xml') ?? '', /<Page\b/, /<\/Page>/)) {
        const a = parseAttrs(b.attrs);
        const rel = /<Rel\b[^<>]*r:id=["']([^"']+)["']/.exec(b.inner ?? '');
        const file = rel ? rels.get(rel[1]) : undefined;
        if (file && files[file] && a.Background !== '1' && !pageList.some(p => p.file === file)) { pageList.push({ name: a.NameU ?? a.Name ?? '', file }); }
    }
    if (!pageList.length) {
        for (const f of Object.keys(files).filter(f => /^visio\/pages\/page\d+\.xml$/.test(f)).sort((a, b) => Number(/(\d+)/.exec(a)![1]) - Number(/(\d+)/.exec(b)![1]))) {
            pageList.push({ name: '', file: f });
        }
    }
    const pages: DiagramPage[] = [];
    for (const pg of pageList) {
        const xml = str(pg.file) ?? '';
        type VShape = { id: string; parent?: string; master?: string; type?: string; text: string; cells: Record<string, string> };
        const shapes: VShape[] = [];
        const stack: VShape[] = [];
        const re = /<Shape\b([^<>]*?)(\/?)>|<\/Shape>|<Text\b[^<>]*>|<Cell\b([^<>]*?)\/?>/g;
        const lastText = xml.lastIndexOf('</Text>');
        let m: RegExpExecArray | null;
        while ((m = re.exec(xml))) {
            if (m[0].startsWith('<Text')) {
                if (re.lastIndex > lastText) { continue; }
                const end = xml.indexOf('</Text>', re.lastIndex);
                const top = stack[stack.length - 1];
                if (top) { top.text = flattenLabel(xml.slice(re.lastIndex, end).replace(/<(cp|pp|tp|fld)\b[^<>]*\/>/g, ' ')); }
                re.lastIndex = end + '</Text>'.length;
                continue;
            }
            if (m[0].startsWith('</Shape')) { stack.pop(); continue; }
            if (m[0].startsWith('<Shape')) {
                const a = parseAttrs(m[1]);
                const s: VShape = { id: a.ID ?? `s${shapes.length}`, parent: stack[stack.length - 1]?.id, master: a.Master ?? stack[stack.length - 1]?.master, type: a.Type, text: '', cells: {} };
                shapes.push(s);
                if (m[2] !== '/') { stack.push(s); }
                continue;
            }
            const top = stack[stack.length - 1];
            if (!top) { continue; }
            const c = parseAttrs(m[3] ?? '');
            if (c.N && c.V !== undefined && !(c.N in top.cells)) { top.cells[c.N] = c.V; }
        }
        /** "<connector id> <its end>" → the shape that end is glued to (the first one counts). */
        const glued = new Map<string, string>();
        const connectorIds = new Set<string>();
        for (const c of xml.matchAll(/<Connect\b([^<>]*?)\/?>/g)) {
            const a = parseAttrs(c[1]);
            if (!a.FromSheet || !a.ToSheet || (a.FromCell !== 'BeginX' && a.FromCell !== 'EndX')) { continue; }
            const key = `${a.FromSheet} ${a.FromCell}`;
            if (!glued.has(key)) { glued.set(key, a.ToSheet); }
            connectorIds.add(a.FromSheet);
        }
        for (const s of shapes) { if ('BeginX' in s.cells && 'EndX' in s.cells) { connectorIds.add(s.id); } }
        const byId = new Map(shapes.map(s => [s.id, s]));
        // Absolute box (y down, in px) — child pins are relative to the parent group's lower-left corner.
        const absBox = (s: VShape): Box | undefined => {
            const w = Number(s.cells.Width), h = Number(s.cells.Height), px = Number(s.cells.PinX), py = Number(s.cells.PinY);
            if (![w, h, px, py].every(Number.isFinite)) { return undefined; }
            let x = px - Number(s.cells.LocPinX ?? w / 2), y = py - Number(s.cells.LocPinY ?? h / 2);
            let p = s.parent ? byId.get(s.parent) : undefined;
            let guard = 0;
            while (p && guard++ < 20) {
                const pw = Number(p.cells.Width), ph = Number(p.cells.Height);
                x += Number(p.cells.PinX) - Number(p.cells.LocPinX ?? pw / 2);
                y += Number(p.cells.PinY) - Number(p.cells.LocPinY ?? ph / 2);
                p = p.parent ? byId.get(p.parent) : undefined;
            }
            if (![x, y].every(Number.isFinite)) { return undefined; }
            return { x: x * INCH, y: -(y + h) * INCH, w: w * INCH, h: h * INCH };
        };
        const nodes: GNode[] = [];
        const edges: GEdge[] = [];
        shapes.forEach((s, i) => {
            const mName = s.master ? masters.get(s.master) : undefined;
            if (connectorIds.has(s.id)) {
                const begin = glued.get(`${s.id} BeginX`);
                const end = glued.get(`${s.id} EndX`);
                const ea = Number(s.cells.EndArrow ?? 0) > 0, ba = Number(s.cells.BeginArrow ?? 0) > 0;
                edges.push({ id: s.id, from: begin, to: end, label: s.text, dashed: Number(s.cells.LinePattern ?? 1) > 1, dir: ea && ba ? 'both' : ea ? 'forward' : ba ? 'reverse' : 'forward' });
                return;
            }
            const generic = !mName || /^(rectangle|square|circle|ellipse|process|text|sheet|dynamic connector|rounded rectangle)/i.test(mName);
            nodes.push({
                id: s.id, label: s.text, hint: generic ? undefined : mName, box: absBox(s), isText: /^text/i.test(mName ?? ''),
                group: s.type === 'Group' && !s.text, parentId: s.parent, order: i,
            });
        });
        pages.push({ title: pg.name, nodes, edges });
    }
    const r = renderDiagram(pages, 'Visio');
    return r.text.trim() ? r : undefined;
}
