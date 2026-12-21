/**
 * LLD redaction for the command line and the Claude Code / Copilot agents (orchestrator gate LBO-12),
 * without PowerShell: the same engine the extension uses before anything is sent to an AI
 * (protectText: personal data, credentials, client-confidential values), on every format the extension
 * reads (Markdown, Word, PowerPoint, Excel, HTML, draw.io, Visio, ...).
 *
 * Writes <out>/lld-redacted.md and <out>/pii-report.json (counts, categories, line numbers and
 * placeholders - never a value; the source is identified by hashes only, so a client or person name in
 * the file name or folder is not written down). The report's hashes are what the read guard
 * (.claude/hooks/lld-read-guard.js) uses to keep the original away from the agent afterwards.
 *
 * Same output contract as skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1, of which
 * this is a superset (that script removes personal data only). No vscode import.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { readDocumentBytes, IMAGE_MARKER, MAX_DOC_BYTES } from './documentReader';
import { plainText } from '../shared/plainText';
import { protectText } from '../security/protect';
import { PlaceholderVault, normalizeTerms } from '../security/vault';
import { layerOf } from '../security/rules';

export interface RedactLldOptions {
    lld: string;
    outDir: string;
    /** Values kept as they are (functional mailboxes, system accounts): pii-allow.json { "allow": [...] }. */
    allowFile?: string;
    /** Client / project / system names that never leave the machine: { "terms": [...] } or one per line. */
    termsFile?: string;
    /** Placeholder -> value map for a person who must re-identify values. Refused inside a git work tree. */
    mapOut?: string;
    now?: Date;
}

export interface RedactLldFinding { category: string; line: number; placeholder: string }

export interface RedactLldReport {
    schemaVersion: 1;
    generatedOn: string;
    tool: string;
    source: { path: string; sha256: string; pathSha256: string; format: string };
    redacted: { path: string; sha256: string };
    allowList: string | null;
    sensitiveTerms: number;
    total: number;
    layers: Record<string, number>;
    categories: Record<string, { occurrences: number; distinctValues: number }>;
    findings: RedactLldFinding[];
    pictures: number;
    limits: string[];
}

const TOOL = 'vscode-extension harness redact-lld';
const sha256 = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

/** sha256 of the real absolute path (lower-cased on case-insensitive file systems is not attempted). */
export function pathHash(file: string): string {
    let p = path.resolve(file);
    try { p = fs.realpathSync.native(p); } catch { /* keep the resolved path */ }
    return sha256(p);
}

export function inGitTree(dir: string): boolean {
    let d = path.resolve(dir);
    for (;;) {
        if (fs.existsSync(path.join(d, '.git'))) { return true; }
        const p = path.dirname(d);
        if (p === d) { return false; }
        d = p;
    }
}

function readList(file: string | undefined, key: string): string[] {
    if (!file || !fs.existsSync(file)) { return []; }
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    try {
        const j = JSON.parse(raw) as unknown;
        const arr = Array.isArray(j) ? j : (j && typeof j === 'object' ? (j as Record<string, unknown>)[key] : undefined);
        return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim()) : [];
    } catch {
        return raw.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    }
}

function lineOf(text: string, index: number): number {
    let n = 1;
    for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) { n++; }
    return n;
}

/** Throws (a user-facing message) for input that cannot be redacted; the CLI maps that to exit 2. */
export function redactLldFile(o: RedactLldOptions): { report: RedactLldReport; outFile: string; reportFile: string } {
    const lld = path.resolve(o.lld);
    if (!fs.existsSync(lld) || !fs.statSync(lld).isFile()) { throw new Error('LLD not found (check the path)'); }
    if (fs.statSync(lld).size > MAX_DOC_BYTES) { throw new Error(`the LLD is larger than ${MAX_DOC_BYTES / 1024 / 1024} MB`); }
    const outDir = path.resolve(o.outDir);
    const outFile = path.join(outDir, 'lld-redacted.md');
    const reportFile = path.join(outDir, 'pii-report.json');
    if (path.resolve(outFile) === lld || path.resolve(reportFile) === lld) { throw new Error('the output would overwrite the LLD'); }
    if (o.mapOut && inGitTree(path.dirname(path.resolve(o.mapOut)))) {
        throw new Error('--map-out is inside a git work tree. The map holds the original values; write it outside any repository');
    }

    const bytes = fs.readFileSync(lld);
    const doc = readDocumentBytes(lld, bytes);
    if (doc.kind === 'pdf' || doc.kind === 'picture') {
        throw new Error(`a ${doc.source} has no text that can be redacted on this machine - export the LLD to Word (.docx) or Markdown (.md) and redact that file`);
    }
    // Pictures inside Word / PowerPoint are never handed on: they could show anything.
    let pictures = 0;
    const text0 = plainText(doc.text.replace(/\r\n?/g, '\n')).replace(IMAGE_MARKER, () => `[picture ${++pictures} left out - a person checks the original]`);

    const allow = readList(o.allowFile, 'allow');
    const terms = normalizeTerms(readList(o.termsFile, 'terms'));
    const vault = new PlaceholderVault();
    const privacy = { allowList: allow, sensitiveTerms: terms };
    const red = protectText(text0, { ...privacy, vault });
    // The file name is written into the header: through the same vault, so a name in it becomes a placeholder.
    const shownName = protectText(plainText(path.basename(lld)), { ...privacy, vault }).text;

    const header = `<!-- REDACTED copy of ${shownName.replace(/--+/g, '-')} (sha256 ${sha256(bytes)}) by ${TOOL}. Later stages read this file, not the original. `
        + 'Placeholders [PII:...], [SECRET:...] and [CONFIDENTIAL:...] stand for removed values; a value the build needs becomes a setting with a <TODO:...> value, never a literal. -->\n';
    const out = header + red.text + (red.text.endsWith('\n') ? '' : '\n');

    const findings: RedactLldFinding[] = [];
    const distinct = new Map<string, Set<string>>();
    const rx = /\[(PII|SECRET|CONFIDENTIAL):([A-Z][A-Z0-9-]*?)-\d{2,}\]/g;
    const seeded = new Set([...text0.matchAll(rx)].map(m => m[0]));
    for (const m of red.text.matchAll(rx)) {
        if (seeded.has(m[0])) { continue; }
        findings.push({ category: m[2], line: lineOf(red.text, m.index ?? 0) + 1, placeholder: m[0] });
        (distinct.get(m[2]) ?? distinct.set(m[2], new Set()).get(m[2])!).add(m[0]);
    }
    const categories: RedactLldReport['categories'] = {};
    for (const c of [...distinct.keys()].sort()) {
        categories[c] = { occurrences: findings.filter(f => f.category === c).length, distinctValues: distinct.get(c)!.size };
    }
    const layers: Record<string, number> = { pii: 0, secrets: 0, confidential: 0 };
    for (const f of findings) { layers[layerOf(f.category)] = (layers[layerOf(f.category)] ?? 0) + 1; }

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, out, 'utf8');
    const report: RedactLldReport = {
        schemaVersion: 1,
        generatedOn: (o.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        tool: TOOL,
        source: { path: shownName, sha256: sha256(bytes), pathSha256: pathHash(lld), format: doc.source },
        redacted: { path: 'lld-redacted.md', sha256: sha256(out) },
        allowList: o.allowFile && fs.existsSync(o.allowFile) ? path.basename(o.allowFile) : null,
        sensitiveTerms: terms.length,
        total: findings.length,
        layers,
        categories,
        findings,
        pictures,
        limits: [
            'A person still reads lld-redacted.md: a single first name on its own, a name the dictionary does not know, or a postal address in prose can remain.',
            pictures ? `${pictures} picture(s) inside the document were left out, not described - they can still show personal data in the original.` : 'No pictures inside the document.',
            'The original file is not changed and still holds every value; keep it out of git and away from the agent (lld-read-guard).',
            'No original values are stored in this report.',
        ],
    };
    fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n', 'utf8');

    if (o.mapOut) {
        const map: Record<string, string> = {};
        for (const f of findings) { if (!(f.placeholder in map)) { map[f.placeholder] = vault.valueOf(f.placeholder) ?? ''; } }
        fs.writeFileSync(path.resolve(o.mapOut), JSON.stringify(map, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    }
    return { report, outFile, reportFile };
}
