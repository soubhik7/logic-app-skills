/**
 * unzipSync with limits. An Office / Visio file is a zip; a small file can inflate to gigabytes
 * ("zip bomb") and freeze or crash the extension host. fflate inflates an entry only up to the size its
 * header declares, so checking the declared sizes in the filter bounds the memory that is used.
 */
import { unzipSync } from 'fflate';

export const MAX_ZIP_ENTRIES = 10_000;
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

export class ZipLimitError extends Error {}

export function safeUnzip(buf: Uint8Array, prefix?: string): Record<string, Uint8Array> {
    let entries = 0;
    let total = 0;
    return unzipSync(buf, {
        filter: f => {
            if (++entries > MAX_ZIP_ENTRIES) { throw new ZipLimitError(`The file has more than ${MAX_ZIP_ENTRIES} parts`); }
            if (prefix && !f.name.startsWith(prefix)) { return false; }
            if (f.originalSize > MAX_ENTRY_BYTES) { throw new ZipLimitError(`A part of the file is larger than ${MAX_ENTRY_BYTES / 1024 / 1024} MB when unpacked`); }
            total += f.originalSize;
            if (total > MAX_TOTAL_BYTES) { throw new ZipLimitError(`The file is larger than ${MAX_TOTAL_BYTES / 1024 / 1024} MB when unpacked`); }
            return true;
        },
    });
}
