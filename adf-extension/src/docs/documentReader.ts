/**
 * Reads LLDs and supporting documents.
 *
 *   Text        Markdown, plain text, JSON/XML/CSV/YAML, HTML, code
 *   Word        .docx: paragraphs and tables, plus diagrams inside it (draw.io pictures, SmartArt,
 *               embedded Visio / Excel); other pictures are handed back for the AI to describe
 *   Diagrams    draw.io (.drawio / .dio / draw.io .xml / .drawio.png / .drawio.svg), Visio (.vsdx):
 *               read from their own data — boxes, what is inside them and the arrows between them
 *   Slides      .pptx: text per slide, shapes + connectors as a diagram, large pictures for the AI
 *   Sheets      .xlsx: every sheet as rows
 *   Pictures    .png / .jpg / .gif / .webp screenshots: handed back for the AI to describe
 *   PDF         handed back whole for the AI to read (Claude and Gemini read PDF; Copilot does not)
 *
 * Whatever still needs the AI stays in the text as an [[IMAGE:<id>]] marker at its position, with
 * its bytes in `images`; the caller asks the user before sending them and replaces the markers.
 */
import * as fs from 'fs';
import * as path from 'path';
import { replaceBlocks, replaceTags, stripTags } from './scan';
import { decodeEntities } from './xml';
import { drawioFromPng, drawioFromSvg, looksLikeDrawio, parseDrawio, readVsdx, sniffImage, svgText } from './diagramReader';
import { IMAGE_MARKER, VISION_MIMES, imageMarker, readDocx, readPptx, readXlsx, type PictureOptions, type ReadPicture } from './officeReader';

export { docxXmlToText } from './officeReader';
export { IMAGE_MARKER, imageMarker } from './officeReader';

export const MAX_DOC_BYTES = 15 * 1024 * 1024;
/** Pictures inside one Word / PowerPoint file that are handed to the AI at most. */
export const MAX_PICTURES_PER_DOC = 10;
/** Embedded pictures smaller than this are logos and icons. */
const MIN_EMBEDDED_PICTURE_BYTES = 8 * 1024;

const TEXT_EXTS = new Set(['.md', '.markdown', '.txt', '.json', '.xml', '.csv', '.yaml', '.yml', '.xsd', '.wsdl', '.liquid', '.xslt', '.xsl', '.sql', '.log']);
const PICTURE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const DIAGRAM_EXTS = new Set(['.drawio', '.dio', '.vsdx', '.svg']);
const OFFICE_EXTS = new Set(['.docx', '.pptx', '.xlsx']);

const LEGACY: Record<string, string> = {
    '.doc': 'Legacy .doc is not supported — save it as .docx and add that file',
    '.ppt': 'Legacy .ppt is not supported — save it as .pptx and add that file',
    '.xls': 'Legacy .xls is not supported — save it as .xlsx and add that file',
    '.vsd': 'Legacy Visio .vsd is not supported — save it as .vsdx (or export to draw.io / PNG) and add that file',
    '.bmp': 'BMP pictures are not supported — save the picture as PNG and add that file',
    '.tif': 'TIFF pictures are not supported — save the picture as PNG and add that file',
    '.tiff': 'TIFF pictures are not supported — save the picture as PNG and add that file',
    '.emf': 'EMF pictures are not supported — save the picture as PNG and add that file',
    '.wmf': 'WMF pictures are not supported — save the picture as PNG and add that file',
    '.heic': 'HEIC pictures are not supported — save the picture as PNG or JPEG and add that file',
};

export function supportedExtensions(): string[] {
    return [...TEXT_EXTS, '.html', '.htm', ...OFFICE_EXTS, ...DIAGRAM_EXTS, ...PICTURE_EXTS, '.pdf'].map(e => e.slice(1));
}

/** What a file turned out to be. */
export type InputKind = 'text' | 'word' | 'diagram' | 'picture' | 'pdf' | 'sheet' | 'slides';

/** Something only the AI can read (a picture or a PDF), referenced from the text by its marker. */
export type PendingImage = ReadPicture;

export interface DocumentInput {
    /** Text with [[IMAGE:<id>]] markers where `images` belong. */
    text: string;
    images: PendingImage[];
    /** What was read and what was skipped, for the user. */
    notes: string[];
    kind: InputKind;
    /** Short label of the format ("Word", "draw.io", "picture", …). */
    source: string;
}

export function htmlToText(html: string): string {
    let s = replaceBlocks(html, /<(script|style)/i, o => new RegExp(`</${o[1].toLowerCase()}>`, 'i'), () => '', { tag: false });
    // Table rows as "| a | b |" lines, one after the other (as Word and Excel are read), so the table
    // protection sees them: paragraphs, breaks and source line breaks inside a cell become spaces.
    s = replaceBlocks(s, /<tr\b/i, /<\/tr>\s*/i, b => {
        const cells = stripTags((b.inner ?? '').replace(/<\/(?:p|div|li)>|<br\s*\/?>/gi, ' ').replace(/<\/t[dh]>/gi, '\u0001')).replace(/\s+/g, ' ').split('\u0001').map(c => c.trim());
        if (cells.length > 1 && !cells[cells.length - 1]) { cells.pop(); }
        return `\n| ${cells.join(' | ')} |`;
    });
    s = replaceTags(s.replace(/<\/table>/gi, '\n'), /<h([1-6])/i, m => `\n${'#'.repeat(Number(m[1]))} `);
    return decodeEntities(stripTags(s
        .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
        .replace(/<\/t[dh]>/gi, ' | ')
        .replace(/<br\s*\/?>/gi, '\n')))
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function pictureOptions(): PictureOptions {
    let n = 0;
    return { minBytes: MIN_EMBEDDED_PICTURE_BYTES, maxPictures: MAX_PICTURES_PER_DOC, nextId: () => `img-${++n}` };
}

function utf8(buf: Uint8Array): string {
    return Buffer.from(buf).toString('utf8').replace(/^﻿/, '');
}

function looksBinary(text: string): boolean {
    // eslint-disable-next-line no-control-regex
    return /[\u0000-\u0008\u000E-\u001F]/.test(text.slice(0, 4000));
}

/**
 * Reads one file from bytes (`name` gives the extension). Throws a user-facing error for files
 * that cannot be used.
 */
export function readDocumentBytes(name: string, buf: Uint8Array): DocumentInput {
    const ext = path.extname(name).toLowerCase();
    const base = path.basename(name);
    if (buf.length > MAX_DOC_BYTES) { throw new Error(`${base} is larger than ${MAX_DOC_BYTES / 1024 / 1024} MB`); }
    if (LEGACY[ext]) { throw new Error(LEGACY[ext]); }

    if (ext === '.docx') {
        const r = readDocx(buf, pictureOptions());
        return { text: r.text, images: r.pictures, notes: r.notes, kind: 'word', source: 'Word' };
    }
    if (ext === '.pptx') {
        const r = readPptx(buf, pictureOptions());
        return { text: r.text, images: r.pictures, notes: r.notes, kind: 'slides', source: 'PowerPoint' };
    }
    if (ext === '.xlsx') {
        return { text: readXlsx(buf), images: [], notes: [], kind: 'sheet', source: 'Excel' };
    }
    if (ext === '.vsdx') {
        const d = readVsdx(buf);
        if (!d) { throw new Error(`${base} could not be read as a Visio diagram (no pages with shapes found)`); }
        return { text: d.text, images: [], notes: [`${d.pages} page(s), ${d.shapes} shapes, ${d.arrows} arrows read`], kind: 'diagram', source: 'Visio' };
    }
    if (ext === '.pdf' || (buf.length > 4 && utf8(buf.subarray(0, 5)) === '%PDF-')) {
        const id = 'pdf-1';
        return {
            text: imageMarker(id),
            images: [{ id, name: base, mime: 'application/pdf', data: buf }],
            notes: ['PDF — the AI reads it (Claude or Gemini); with Copilot export it to Word (.docx) first'],
            kind: 'pdf', source: 'PDF',
        };
    }
    const mime = sniffImage(buf);
    if (PICTURE_EXTS.has(ext) || (mime && ext !== '.svg' && !TEXT_EXTS.has(ext))) {
        if (!mime || !VISION_MIMES.has(mime)) {
            throw new Error(`${base} is not a picture the AI can read — save it as PNG or JPEG and add that file`);
        }
        const xml = mime === 'image/png' ? drawioFromPng(buf) : undefined;
        const d = xml ? parseDrawio(xml) : undefined;
        if (d) { return { text: d.text, images: [], notes: ['draw.io data inside the PNG read — no AI needed for this picture'], kind: 'diagram', source: 'draw.io PNG' }; }
        const id = 'img-1';
        return { text: imageMarker(id), images: [{ id, name: base, mime, data: buf }], notes: [], kind: 'picture', source: 'picture' };
    }

    const text = utf8(buf);
    if (ext === '.svg') {
        const xml = drawioFromSvg(text);
        const d = xml ? parseDrawio(xml) : undefined;
        if (d) { return { text: d.text, images: [], notes: ['draw.io data inside the SVG read'], kind: 'diagram', source: 'draw.io SVG' }; }
        const labels = svgText(text);
        if (!labels) { throw new Error(`${base} has no text to read — export the diagram as .drawio or PNG and add that file`); }
        return {
            text: `### Labels of SVG picture ${base} (text only — boxes and arrows are not known)\n${labels}`,
            images: [], notes: ['Only the labels of this SVG could be read — add the .drawio or a PNG for boxes and arrows'],
            kind: 'diagram', source: 'SVG',
        };
    }
    if (ext === '.drawio' || ext === '.dio' || looksLikeDrawio(text)) {
        const d = parseDrawio(text);
        if (!d) { throw new Error(`${base} has no draw.io pages with shapes`); }
        return { text: d.text, images: [], notes: [`${d.pages} page(s), ${d.shapes} shapes, ${d.arrows} arrows read`], kind: 'diagram', source: 'draw.io' };
    }
    if (ext === '.html' || ext === '.htm') { return { text: htmlToText(text), images: [], notes: [], kind: 'text', source: 'HTML' }; }
    if (TEXT_EXTS.has(ext) || ext === '') { return { text, images: [], notes: [], kind: 'text', source: 'text' }; }
    // Unknown extension: accept it only if it looks like text.
    if (looksBinary(text)) {
        throw new Error(`${base} is not a document that can be read (supported: ${supportedExtensions().join(', ')})`);
    }
    return { text, images: [], notes: [], kind: 'text', source: 'text' };
}

/** Reads a document from disk, keeping pictures / PDF for the AI. */
export function readDocumentInput(file: string): DocumentInput {
    const size = fs.statSync(file).size;
    if (size > MAX_DOC_BYTES) { throw new Error(`${path.basename(file)} is larger than ${MAX_DOC_BYTES / 1024 / 1024} MB`); }
    return readDocumentBytes(file, fs.readFileSync(file));
}

/**
 * Reads a document to text only (guidelines): diagrams are read from their data, pictures are
 * left out. Throws for pictures and PDF, which need the AI.
 */
export function readDocumentFile(file: string): string {
    const r = readDocumentInput(file);
    if (r.kind === 'pdf') { throw new Error('PDF can only be read by the AI when it is added as an LLD or supporting document — here, export it to Word (.docx) or Markdown (.md) and add that file'); }
    if (r.kind === 'picture') { throw new Error(`${path.basename(file)} is a picture — add it as an LLD or supporting document so the AI can describe it`); }
    return r.text.replace(IMAGE_MARKER, '[picture not read]');
}
