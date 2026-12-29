/**
 * Minimal reader for the (gzip'd) ustar archives GitHub serves from /tarball/{ref}:
 * regular files, directories, pax extended headers (long paths) and the pax global header.
 */
import { gunzipSync } from 'zlib';

export interface TarFile { path: string; data: Uint8Array }

/** Most an archive may unpack to (the skills are a few MB): a small hostile archive cannot fill the memory. */
export const MAX_TAR_BYTES = 512 * 1024 * 1024;

const dec = new TextDecoder();
const str = (b: Uint8Array, off: number, len: number) => { const s = dec.decode(b.subarray(off, off + len)); const z = s.indexOf('\0'); return z >= 0 ? s.slice(0, z) : s; };

function parsePax(data: Uint8Array): Record<string, string> {
    const out: Record<string, string> = {};
    const text = dec.decode(data);
    let i = 0;
    while (i < text.length) {
        const sp = text.indexOf(' ', i);
        if (sp < 0) { break; }
        const len = Number(text.slice(i, sp));
        if (!len) { break; }
        const rec = text.slice(sp + 1, i + len - 1);
        const eq = rec.indexOf('=');
        if (eq > 0) { out[rec.slice(0, eq)] = rec.slice(eq + 1); }
        i += len;
    }
    return out;
}

/** Files of a .tar or .tar.gz buffer (directories and links are skipped). */
export function readTar(buf: Uint8Array, maxBytes = MAX_TAR_BYTES): TarFile[] {
    const b = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf, { maxOutputLength: maxBytes }) : buf;
    const files: TarFile[] = [];
    let off = 0;
    let paxPath: string | undefined;
    while (off + 512 <= b.length) {
        const h = b.subarray(off, off + 512);
        if (h.every(x => x === 0)) { break; }
        const name = str(h, 0, 100);
        const size = parseInt(str(h, 124, 12).trim() || '0', 8);
        // A negative or non-numeric size would never advance the read offset (endless loop that keeps adding files).
        if (!Number.isFinite(size) || size < 0) { throw new Error('The archive has a malformed entry (invalid size) — it was not read'); }
        const type = String.fromCharCode(h[156] || 48);
        const prefix = str(h, 257, 6) === 'ustar' ? str(h, 345, 155) : '';
        const data = b.subarray(off + 512, off + 512 + size);
        off += 512 + Math.ceil(size / 512) * 512;
        if (type === 'x') { paxPath = parsePax(data).path; continue; }
        if (type === 'g' || type === 'L') { if (type === 'L') { paxPath = str(data, 0, data.length); } continue; }
        const full = paxPath ?? (prefix ? `${prefix}/${name}` : name);
        paxPath = undefined;
        if (type === '0' || type === '\0' || type === '7') { files.push({ path: full, data: data.slice() }); }
    }
    return files;
}
