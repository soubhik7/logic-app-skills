/**
 * Word, PowerPoint and Excel → text, keeping what an LLD carries besides paragraphs:
 *   Word        pictures (draw.io data inside them is read as a diagram; other pictures are handed
 *               back for the AI to describe), embedded Visio / Excel objects, SmartArt, drawn shapes
 *   PowerPoint  text per slide, shapes + connectors as a diagram, large pictures for the AI
 *   Excel       every sheet as "| a | b |" rows (mapping sheets)
 * Pictures that still need the AI stay in the text as [[IMAGE:<id>]] markers at their position.
 */
import { strFromU8 } from 'fflate';
import { safeUnzip, ZipLimitError } from './safeUnzip';
import { decodeEntities, parseAttrs, parseRels, textsOf } from './xml';
import { drawioFromPng, parseDrawio, readVsdx, renderPage, sniffImage, type GEdge, type GNode } from './diagramReader';

export interface ReadPicture { id: string; name: string; mime: string; data: Uint8Array }

export interface OfficeRead { text: string; pictures: ReadPicture[]; notes: string[] }

export interface PictureOptions {
    /** Pictures smaller than this are logos / icons and are skipped. */
    minBytes: number;
    /** At most this many pictures are handed back for the AI. */
    maxPictures: number;
    /** Next free picture id (shared across one document). */
    nextId: () => string;
}

/** Picture types every AI engine that reads pictures accepts. */
export const VISION_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export const imageMarker = (id: string) => `[[IMAGE:${id}]]`;
export const IMAGE_MARKER = /\[\[IMAGE:([\w-]+)\]\]/g;

const MAX_SHEET_ROWS = 3000;
const MAX_SHEET_CHARS = 200_000;

function unzip(buf: Uint8Array, what: string): Record<string, Uint8Array> {
    try { return safeUnzip(buf); } catch (e) {
        if (e instanceof ZipLimitError) { throw new Error(`The ${what} file was not read: ${e.message}`); }
        throw new Error(`The ${what} file could not be opened (not a valid ${what} document)`);
    }
}

/** Picture bytes → text for the document: a read diagram, a marker for the AI, or a note. */
function pictureText(name: string, data: Uint8Array | undefined, opts: PictureOptions, out: OfficeRead, counters: { small: number; over: number; unreadable: number }): string {
    if (!data) { return ''; }
    const mime = sniffImage(data);
    if (mime === 'image/png') {
        const xml = drawioFromPng(data);
        const d = xml ? parseDrawio(xml) : undefined;
        if (d) { return `\n${d.text.replace(/^### Diagram/m, `### Diagram in picture ${name}`)}\n`; }
    }
    if (mime && VISION_MIMES.has(mime)) {
        if (data.length < opts.minBytes) { counters.small++; return ''; }
        if (out.pictures.length >= opts.maxPictures) { counters.over++; return `[Picture ${name} — not read: more than ${opts.maxPictures} pictures in this document]`; }
        const id = opts.nextId();
        out.pictures.push({ id, name, mime, data });
        return imageMarker(id);
    }
    counters.unreadable++;
    const fmt = mime ? mime.replace('image/', '').toUpperCase() : 'unknown';
    return `[Picture ${name} — ${fmt} format cannot be read; add the diagram as .drawio, .vsdx or PNG]`;
}

function countNotes(out: OfficeRead, c: { small: number; over: number; unreadable: number }): void {
    if (c.small) { out.notes.push(`${c.small} small picture(s) (logos, icons) skipped`); }
    if (c.over) { out.notes.push(`${c.over} picture(s) over the limit of ${out.pictures.length} not read`); }
    if (c.unreadable) { out.notes.push(`${c.unreadable} picture(s) in a format that cannot be read (EMF/WMF/TIFF…) — add those diagrams as .drawio, .vsdx or PNG`); }
}

// ── Word ─────────────────────────────────────────────────────────────────────

type DocxRef =
    | { kind: 'drawing'; blips: string[]; smartArt?: string; chart: boolean; texts: string[] }
    | { kind: 'object'; oleRid?: string; previewRid?: string; progId?: string };

function drawingRef(block: string): DocxRef {
    return {
        kind: 'drawing',
        blips: [...block.matchAll(/<a:blip\b[^>]*?r:embed="([^"]+)"/g)].map(m => m[1])
            .concat([...block.matchAll(/<v:imagedata\b[^>]*?r:id="([^"]+)"/g)].map(m => m[1])),
        smartArt: /<dgm:relIds\b[^>]*?r:dm="([^"]+)"/.exec(block)?.[1],
        chart: /<c:chart\b/.test(block),
        texts: textsOf(block, 'w:t').map(t => t.trim()).filter(Boolean),
    };
}

/**
 * Flattens WordprocessingML: headings/paragraphs → lines, tables → "| a | b |" rows. With
 * `resolve`, pictures / objects / SmartArt are replaced by what `resolve` returns for them.
 */
export function docxXmlToText(xml: string, resolve?: (ref: DocxRef) => string): string {
    // Only what the document says now: tracked deletions and moved-away text (an old password, a removed
    // client name) and field codes (HYPERLINK "mailto:…", hidden instructions) are not part of it.
    let s = xml
        .replace(/<w:(del|moveFrom)\b[^>]*\/>/g, '')
        .replace(/<w:(del|moveFrom)\b[^>]*>[\s\S]*?<\/w:\1>/g, '')
        .replace(/<w:(delText|instrText|delInstrText)\b[^>]*>[\s\S]*?<\/w:\1>/g, '');
    const slots: string[] = [];
    if (resolve) {
        // Placeholders first: resolved text can contain "<env>" and must not meet the tag stripping below.
        const slot = (text: string) => { slots.push(text); return `\u0000SLOT${slots.length - 1}\u0000`; };
        s = s.replace(/<w:object\b[\s\S]*?<\/w:object>/g, block => slot(resolve({
            kind: 'object',
            oleRid: /<o:OLEObject\b[^>]*?r:id="([^"]+)"/.exec(block)?.[1],
            previewRid: /<v:imagedata\b[^>]*?r:id="([^"]+)"/.exec(block)?.[1],
            progId: /ProgID="([^"]+)"/.exec(block)?.[1],
        })));
        s = s.replace(/<w:drawing\b[\s\S]*?<\/w:drawing>|<w:pict\b[\s\S]*?<\/w:pict>/g, block => slot(resolve(drawingRef(block))));
    }
    s = s.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n');
    // Heading paragraphs → markdown-ish "## " prefix so section references survive.
    s = s.replace(/<w:p\b[^>]*>(?:(?!<\/w:p>)[\s\S])*?<w:pStyle w:val="(?:Heading|heading)(\d)"[\s\S]*?<\/w:p>/g, (para, level: string) => {
        const hashes = '#'.repeat(Math.min(6, Math.max(1, Number(level) || 1)));
        return `\n${hashes} ${para.replace(/<[^>]+>/g, '')}\n`;
    });
    // Table cells: flatten each cell (its paragraphs become spaces) so a row stays on one line.
    s = s.replace(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g, (_, inner: string) =>
        `${inner.replace(/<\/w:p>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()} | `);
    s = s.replace(/<w:tr\b[^>]*>/g, '| ').replace(/<\/w:tr>/g, '\n');
    s = s.replace(/<\/w:p>/g, '\n');
    s = s.replace(/<[^>]+>/g, '');
    s = decodeEntities(s);
    s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    // eslint-disable-next-line no-control-regex
    return s.replace(/\u0000SLOT(\d+)\u0000/g, (_, i: string) => (slots[Number(i)] ? `\n${slots[Number(i)]}\n` : '')).replace(/\n{3,}/g, '\n\n').trim();
}

export function readDocx(buf: Uint8Array, opts: PictureOptions): OfficeRead {
    let files: Record<string, Uint8Array>;
    try {
        files = safeUnzip(buf, 'word/');
    } catch (e) {
        if (e instanceof ZipLimitError) { throw new Error(`The .docx file was not read: ${e.message}`); }
        throw new Error('The .docx file could not be opened (not a valid Word document)');
    }
    const docXml = files['word/document.xml'];
    if (!docXml) { throw new Error('The .docx file has no word/document.xml'); }
    const rels = parseRels(files['word/_rels/document.xml.rels'] ? strFromU8(files['word/_rels/document.xml.rels']) : undefined, 'word');
    const out: OfficeRead = { text: '', pictures: [], notes: [] };
    const counters = { small: 0, over: 0, unreadable: 0 };
    let diagrams = 0, objects = 0;
    const fileName = (p: string) => p.split('/').pop() ?? p;
    const resolve = (ref: DocxRef): string => {
        if (ref.kind === 'object') {
            const target = ref.oleRid ? rels.get(ref.oleRid) : undefined;
            const data = target ? files[target] : undefined;
            if (data && /\.vsdx$/i.test(target!)) {
                const d = readVsdx(data);
                if (d) { objects++; return d.text.replace(/^### Diagram/gm, `### Visio diagram ${fileName(target!)}`); }
            }
            if (data && /\.xlsx$/i.test(target!)) {
                objects++;
                return `### Embedded Excel ${fileName(target!)}\n${readXlsx(data)}`;
            }
            const preview = ref.previewRid ? rels.get(ref.previewRid) : undefined;
            const pic = preview ? pictureText(`${fileName(preview)} (preview of ${ref.progId ?? 'an embedded object'})`, files[preview], opts, out, counters) : '';
            return pic || `[Embedded ${ref.progId ?? 'object'} — not read; add it as a separate file]`;
        }
        const parts: string[] = [];
        for (const rid of ref.blips) {
            const target = rels.get(rid);
            if (!target) { continue; }
            const t = pictureText(fileName(target), files[target], opts, out, counters);
            if (t.includes('### Diagram')) { diagrams++; }
            if (t) { parts.push(t); }
        }
        if (ref.smartArt) {
            const target = rels.get(ref.smartArt);
            const data = target ? files[target] : undefined;
            const items = data ? textsOf(strFromU8(data), 'a:t').map(x => x.trim()).filter(Boolean) : [];
            if (items.length) { diagrams++; parts.push(`[SmartArt diagram, in drawing order: ${items.join(' → ')}]`); }
        }
        if (ref.chart) { parts.push('[Chart — not read]'); }
        if (ref.texts.length && !ref.blips.length) { parts.push(`[Drawing with text: ${ref.texts.join('; ')}]`); }
        return parts.join('\n');
    };
    out.text = docxXmlToText(strFromU8(docXml), resolve);
    if (diagrams) { out.notes.push(`${diagrams} diagram(s) read from their own data (draw.io / SmartArt)`); }
    if (objects) { out.notes.push(`${objects} embedded Visio / Excel object(s) read`); }
    countNotes(out, counters);
    return out;
}

// ── PowerPoint ───────────────────────────────────────────────────────────────

const LINE_SHAPES = /^(line|straightConnector\d*|bentConnector\d*|curvedConnector\d*)$/;

function xfrm(block: string): { x: number; y: number; w: number; h: number; flipH: boolean; flipV: boolean } | undefined {
    const x = /<a:xfrm\b([^>]*)>[\s\S]*?<a:off\b[^>]*x="(-?\d+)"[^>]*y="(-?\d+)"[\s\S]*?<a:ext\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(block);
    if (!x) { return undefined; }
    const a = parseAttrs(x[1]);
    const k = 1 / 9525; // EMU → px
    return { x: Number(x[2]) * k, y: Number(x[3]) * k, w: Number(x[4]) * k, h: Number(x[5]) * k, flipH: a.flipH === '1', flipV: a.flipV === '1' };
}

function paragraphs(block: string): string[] {
    return [...block.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
        .map(m => textsOf(m[1], 'a:t').join('').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
}

export function readPptx(buf: Uint8Array, opts: PictureOptions): OfficeRead {
    const files = unzip(buf, 'PowerPoint');
    const str = (p: string) => (files[p] ? strFromU8(files[p]) : '');
    const pres = str('ppt/presentation.xml');
    const presRels = parseRels(str('ppt/_rels/presentation.xml.rels'), 'ppt');
    const size = /<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(pres);
    const slideArea = size ? (Number(size[1]) / 9525) * (Number(size[2]) / 9525) : 960 * 540;
    let slides = [...pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)].map(m => presRels.get(m[1])).filter((p): p is string => !!p && !!files[p]);
    if (!slides.length) {
        slides = Object.keys(files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
    }
    const out: OfficeRead = { text: '', pictures: [], notes: [] };
    const counters = { small: 0, over: 0, unreadable: 0 };
    const parts: string[] = [];
    let diagramSlides = 0;
    slides.forEach((slide, si) => {
        const xml = str(slide);
        const rels = parseRels(str(slide.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels')), 'ppt/slides');
        const nodes: GNode[] = [];
        const edges: GEdge[] = [];
        const lines: string[] = [];
        const pics: string[] = [];
        let title = '';
        let order = 0;
        for (const m of xml.matchAll(/<p:(sp|cxnSp|pic)\b[\s\S]*?<\/p:\1>/g)) {
            const block = m[0];
            const kind = m[1];
            const nv = parseAttrs(/<p:cNvPr\b([^>]*?)\/?>/.exec(block)?.[1] ?? '');
            const id = nv.id ?? `n${order}`;
            const box = xfrm(block);
            const prst = /<a:prstGeom\b[^>]*prst="([^"]+)"/.exec(block)?.[1] ?? '';
            if (kind === 'cxnSp' || LINE_SHAPES.test(prst)) {
                const st = /<a:stCxn\b[^>]*id="(\d+)"/.exec(block)?.[1];
                const en = /<a:endCxn\b[^>]*id="(\d+)"/.exec(block)?.[1];
                const head = /<a:headEnd\b[^>]*type="(\w+)"/.exec(block)?.[1];
                const tail = /<a:tailEnd\b[^>]*type="(\w+)"/.exec(block)?.[1];
                const h = !!head && head !== 'none', t = !!tail && tail !== 'none';
                const a = box ? { x: box.flipH ? box.x + box.w : box.x, y: box.flipV ? box.y + box.h : box.y } : undefined;
                const b = box ? { x: box.flipH ? box.x : box.x + box.w, y: box.flipV ? box.y : box.y + box.h } : undefined;
                edges.push({ id, from: st, to: en, fromPt: a, toPt: b, label: paragraphs(block).join(' '), dashed: /<a:prstDash\b[^>]*val="(?!solid)/.test(block), dir: h && t ? 'both' : t ? 'forward' : h ? 'reverse' : 'none' });
                continue;
            }
            if (kind === 'pic') {
                const rid = /<a:blip\b[^>]*?r:embed="([^"]+)"/.exec(block)?.[1];
                const target = rid ? rels.get(rid) : undefined;
                const big = box && box.w * box.h >= slideArea * 0.2;
                if (big && target) {
                    const t = pictureText(target.split('/').pop() ?? target, files[target], opts, out, counters);
                    if (t) { pics.push(t); }
                    continue;
                }
                const alt = nv.descr && nv.descr.length <= 80 ? nv.descr : nv.name;
                nodes.push({ id, label: '', hint: alt?.replace(/^(Picture|Graphic|Image)\s*\d*$/i, '') || undefined, box, order: order++ });
                continue;
            }
            const paras = paragraphs(block);
            const isTitle = /<p:ph\b[^>]*type="(title|ctrTitle)"/.test(block);
            if (isTitle) { title = paras.join(' '); continue; }
            const isTextBox = /<p:cNvSpPr\b[^>]*txBox="1"/.test(block) || /<p:ph\b/.test(block);
            nodes.push({ id, label: paras.join(' '), box, isText: isTextBox, order: order++ });
            if (paras.length) { lines.push(...paras); }
        }
        const head = `## Slide ${si + 1}${title ? `: ${title}` : ''}`;
        if (edges.length) {
            diagramSlides++;
            const r = renderPage({ title, nodes, edges });
            parts.push(`${head}\n### Diagram (PowerPoint shapes; ${r.shapes} shapes, ${r.arrows} arrows)\n${r.text}${pics.length ? `\n${pics.join('\n')}` : ''}`);
        } else {
            parts.push([head, ...lines, ...pics].join('\n'));
        }
    });
    out.text = parts.join('\n\n');
    if (diagramSlides) { out.notes.push(`${diagramSlides} slide(s) with shapes and connectors read as diagrams`); }
    countNotes(out, counters);
    return out;
}

// ── Excel ────────────────────────────────────────────────────────────────────

function colIndex(ref: string): number {
    const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
    let n = 0;
    for (const ch of letters) { n = n * 26 + (ch.charCodeAt(0) - 64); }
    return n - 1;
}

/** Every sheet as "| a | b |" rows (shared strings, inline strings, numbers, booleans). */
export function readXlsx(buf: Uint8Array): string {
    const files = unzip(buf, 'Excel');
    const str = (p: string) => (files[p] ? strFromU8(files[p]) : '');
    const shared = [...str('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => textsOf(m[1], 't').join(''));
    const rels = parseRels(str('xl/_rels/workbook.xml.rels'), 'xl');
    const parts: string[] = [];
    let total = 0;
    for (const m of str('xl/workbook.xml').matchAll(/<sheet\b([^>]*?)\/?>/g)) {
        const a = parseAttrs(m[1]);
        const target = rels.get(a['r:id'] ?? '');
        if (!target || !files[target] || a.state === 'veryHidden') { continue; }
        const rows: string[] = [];
        for (const r of str(target).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
            if (rows.length >= MAX_SHEET_ROWS) { rows.push(`[... more rows not shown ...]`); break; }
            const cells: string[] = [];
            for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const ca = parseAttrs(c[1]);
                const inner = c[2] ?? '';
                const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
                let val = '';
                if (ca.t === 's') { val = shared[Number(v)] ?? ''; }
                else if (ca.t === 'inlineStr') { val = textsOf(inner, 't').join(''); }
                else if (ca.t === 'b') { val = v === '1' ? 'TRUE' : 'FALSE'; }
                else { val = v !== undefined ? decodeEntities(v) : ''; }
                const idx = ca.r ? colIndex(ca.r) : cells.length;
                while (cells.length < idx) { cells.push(''); }
                cells[idx] = val.replace(/\s+/g, ' ').trim();
            }
            while (cells.length && !cells[cells.length - 1]) { cells.pop(); }
            if (cells.length) { rows.push(`| ${cells.join(' | ')} |`); }
        }
        const block = `### Sheet: ${a.name ?? target}${a.state === 'hidden' ? ' (hidden)' : ''}\n${rows.join('\n')}`;
        total += block.length;
        parts.push(block);
        if (total > MAX_SHEET_CHARS) { parts.push('[... more sheets not shown ...]'); break; }
    }
    return parts.join('\n\n');
}
