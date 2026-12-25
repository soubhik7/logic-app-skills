/**
 * Strips hidden metadata from a picture before it is sent to an AI engine to be read. What a picture
 * shows cannot be protected (the engineer is asked first), but what it hides is never needed to read it:
 *   PNG   tEXt / zTXt / iTXt (author, software, the whole draw.io diagram XML), eXIf, tIME
 *   JPEG  APP1 (EXIF with GPS position, camera owner, dates; XMP), APP3–APP13 (IPTC: author, caption,
 *         location), APP15, comments; APP0 (JFIF), APP2 (ICC colour profile) and APP14 (Adobe colour
 *         transform) stay because decoding needs them
 *   WebP  EXIF and XMP chunks (and their flags in VP8X)
 * Anything that does not parse as expected is returned unchanged: this never breaks a picture.
 * Pure — no vscode import.
 */

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function ascii(b: Uint8Array, at: number, n: number): string {
    return String.fromCharCode(...b.subarray(at, at + n));
}

function concat(parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}

function stripPng(b: Uint8Array): Uint8Array | undefined {
    if (b.length < 8 || PNG_SIG.some((v, i) => b[i] !== v)) { return undefined; }
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const parts: Uint8Array[] = [b.subarray(0, 8)];
    let at = 8;
    while (at + 12 <= b.length) {
        const len = view.getUint32(at);
        const end = at + 12 + len;
        if (end > b.length) { return undefined; }
        const type = ascii(b, at + 4, 4);
        if (!PNG_DROP.has(type)) { parts.push(b.subarray(at, end)); }
        at = end;
        if (type === 'IEND') { break; }
    }
    return concat(parts);
}

/** JPEG markers kept before the image data: APP0 (JFIF), APP2 (ICC), APP14 (Adobe) and every non-APP segment. */
function keepJpegSegment(marker: number): boolean {
    if (marker === 0xfe) { return false; }                       // COM
    if (marker >= 0xe0 && marker <= 0xef) { return marker === 0xe0 || marker === 0xe2 || marker === 0xee; }
    return true;
}

function stripJpeg(b: Uint8Array): Uint8Array | undefined {
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) { return undefined; }
    const parts: Uint8Array[] = [b.subarray(0, 2)];
    let at = 2;
    while (at + 4 <= b.length) {
        if (b[at] !== 0xff) { return undefined; }
        const marker = b[at + 1];
        if (marker === 0xff) { at++; continue; }                 // fill byte
        if (marker === 0xda) { parts.push(b.subarray(at)); return concat(parts); } // SOS: the image data follows as it is
        if (marker === 0xd9) { parts.push(b.subarray(at, at + 2)); return concat(parts); }
        if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { parts.push(b.subarray(at, at + 2)); at += 2; continue; }
        const len = (b[at + 2] << 8) | b[at + 3];
        const end = at + 2 + len;
        if (len < 2 || end > b.length) { return undefined; }
        if (keepJpegSegment(marker)) { parts.push(b.subarray(at, end)); }
        at = end;
    }
    return undefined;
}

function stripWebp(b: Uint8Array): Uint8Array | undefined {
    if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') { return undefined; }
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const parts: Uint8Array[] = [];
    let at = 12;
    while (at + 8 <= b.length) {
        const type = ascii(b, at, 4);
        const len = view.getUint32(at + 4, true);
        const end = at + 8 + len + (len & 1);
        if (at + 8 + len > b.length) { return undefined; }
        if (type === 'VP8X') {
            const chunk = b.slice(at, Math.min(end, b.length));
            chunk[8] &= ~(0x08 | 0x04);                          // EXIF and XMP flags
            parts.push(chunk);
        } else if (type !== 'EXIF' && type !== 'XMP ') {
            parts.push(b.subarray(at, Math.min(end, b.length)));
        }
        at = end;
    }
    const body = concat(parts);
    const out = new Uint8Array(12 + body.length);
    out.set(b.subarray(0, 12));
    out.set(body, 12);
    new DataView(out.buffer).setUint32(4, 4 + body.length, true);
    return out;
}

/** The picture without its hidden metadata (unchanged when it is another format or does not parse). */
export function stripImageMetadata(data: Uint8Array, mime: string): Uint8Array {
    try {
        const r = mime === 'image/png' ? stripPng(data) : mime === 'image/jpeg' ? stripJpeg(data) : mime === 'image/webp' ? stripWebp(data) : undefined;
        return r ?? data;
    } catch {
        return data;
    }
}
