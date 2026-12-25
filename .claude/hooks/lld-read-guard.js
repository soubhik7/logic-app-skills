#!/usr/bin/env node
/**
 * PreToolUse guard (Claude Code): keeps original LLDs away from the model (orchestrator gate LBO-12).
 * The agent reads the redacted copy (lld-redacted.md, written by `npm run harness -- redact-lld` or
 * Invoke-LldPiiRedaction.ps1), never the original.
 *
 * Every session (Read, Grep, Glob, Bash):
 *   - docs/integrations/<id>/lld/** and any lld/original/** (the _template folder of the scaffold is exempt);
 *   - a file that was redacted before: its path hash (source.pathSha256) or content hash (source.sha256)
 *     is in a pii-report.json under docs/build/* or docs/integrations/* - so a copy under another name
 *     is caught too, wherever it lies;
 *   - a Grep over a folder that holds a docs/integrations/<id>/lld folder with content.
 * With --strict (the lld-* / artifact-* / build-verifier agents set it in their frontmatter; also when the
 * hook input names such an agent), additionally:
 *   - Word / PDF / PowerPoint / Excel / Visio / e-mail / picture files (the agent reads redacted Markdown only);
 *   - files outside the repository (an LLD handed over from Downloads), except temp folders;
 *   - shell commands that name lld.md.
 * The redactor and hash commands themselves are allowed. A guard against mistakes, not against a determined
 * adversary: a person still owns what goes into the repository.
 * Fails closed in --strict mode (any error denies); otherwise an error lets the call through with a warning.
 * No dependencies; Node 18+. Tests: logicapps-extension/test/privacyGaps.test.ts.
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const STRICT_AGENT = /^(?:lld-|artifact-|build-verifier)/;
const DOC_EXT = new Set(['.docx', '.doc', '.docm', '.dotx', '.pdf', '.pptx', '.ppt', '.xlsx', '.xls', '.xlsm', '.vsdx', '.vsd', '.rtf', '.odt', '.ods', '.odp',
    '.msg', '.eml', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.tif', '.tiff', '.bmp']);
const TEXTISH_EXT = new Set(['.md', '.markdown', '.txt', '.json', '.csv', '.html', '.htm', '.xml', '.yaml', '.yml', '.drawio', '.svg']);
const REDACTOR = /(?:\bredact-lld\b|Invoke-LldPiiRedaction\.ps1)/;
const HASHER = /^\s*(?:Get-FileHash|sha256sum|shasum|openssl\s+dgst)\b/;
const PROTECTED_DIR = /(?:^|[\\/])docs[\\/]integrations[\\/](?!_template(?:[\\/]|$))[^\\/\s'"]+[\\/]lld(?:[\\/]|$)/;
const ORIGINAL_DIR = /(?:^|[\\/])lld[\\/]original(?:[\\/]|$)/;
const TEMPLATE = /(?:^|[\\/])_template[\\/]/;
const MAX_HASH_BYTES = 25 * 1024 * 1024;

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };

function gitRoot(dir) {
    let d = path.resolve(dir || '.');
    for (;;) {
        if (fs.existsSync(path.join(d, '.git'))) { return d; }
        const p = path.dirname(d);
        if (p === d) { return undefined; }
        d = p;
    }
}

function within(child, parent) {
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function listDir(d) { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } }

/** Hashes of every LLD redacted so far in these repositories (no values, no names). */
function registry(roots) {
    const paths = new Set();
    const contents = new Set();
    for (const root of roots) {
        for (const area of ['docs/build', 'docs/integrations']) {
            for (const e of listDir(path.join(root, area))) {
                if (!e.isDirectory()) { continue; }
                const f = path.join(root, area, e.name, 'pii-report.json');
                if (!fs.existsSync(f)) { continue; }
                try {
                    const r = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
                    const s = r && r.source;
                    if (s && /^[0-9a-f]{64}$/i.test(s.pathSha256 || '')) { paths.add(s.pathSha256.toLowerCase()); }
                    if (s && /^[0-9a-f]{64}$/i.test(s.sha256 || '')) { contents.add(s.sha256.toLowerCase()); }
                } catch { /* unreadable report: ignored */ }
            }
        }
    }
    return { paths, contents };
}

/** LLD folders with something in them besides the scaffold's README, lock and .gitkeep. */
function lldFolders(roots) {
    const out = [];
    for (const root of roots) {
        for (const e of listDir(path.join(root, 'docs', 'integrations'))) {
            if (!e.isDirectory() || e.name === '_template') { continue; }
            const d = path.join(root, 'docs', 'integrations', e.name, 'lld');
            const has = (dir) => listDir(dir).some(x => x.isDirectory() ? has(path.join(dir, x.name)) : !['README.md', '.gitkeep'].includes(x.name));
            if (has(d)) { out.push(d); }
        }
    }
    return out;
}

function tempDirs() {
    const t = [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders', path.join(os.homedir(), '.claude')];
    return [...new Set(t.flatMap(x => [x, real(x)]))];
}

function check(input, opts) {
    const tool = String(input.tool_name || '');
    const ti = input.tool_input || {};
    const cwd = input.cwd || process.cwd();
    const strict = opts.strict || STRICT_AGENT.test(String(input.agent_type || input.agent_name || ''));
    const roots = [...new Set([process.env.CLAUDE_PROJECT_DIR, gitRoot(cwd)].filter(Boolean).map(p => real(path.resolve(p))))];
    const reg = registry(roots);
    const why = 'it is an original LLD (or a copy of one). Read the redacted copy (docs/build/<id>/lld-redacted.md, or docs/integrations/<id>/lld-redacted.md); '
        + 'if there is none yet, run: npm --prefix logicapps-extension run -s harness -- redact-lld --lld <LLD> --out docs/build/<id>';

    const fileVerdict = (raw) => {
        if (!raw) { return undefined; }
        const abs = path.resolve(cwd, String(raw).replace(/^~(?=$|[\\/])/, os.homedir()));
        const r = real(abs);
        const norm = r.split(path.sep).join('/');
        if (!TEMPLATE.test(norm) && (PROTECTED_DIR.test(norm) || ORIGINAL_DIR.test(norm)) && path.basename(norm) !== '.gitkeep') {
            return `Blocked: ${path.basename(r)} is in an original-LLD folder - ${why}.`;
        }
        if (reg.paths.size && reg.paths.has(sha256(r))) { return `Blocked: ${why}.`; }
        let st;
        try { st = fs.statSync(r); } catch { st = undefined; }
        if (st && st.isFile() && reg.contents.size && st.size <= MAX_HASH_BYTES) {
            try { if (reg.contents.has(sha256(fs.readFileSync(r)))) { return `Blocked: ${why}.`; } } catch { /* unreadable: the tool will fail on its own */ }
        }
        if (strict) {
            const ext = path.extname(r).toLowerCase();
            if (DOC_EXT.has(ext)) { return `Blocked in an LLD build: ${ext} files are not read directly (they can hold personal data the redactor never saw). Redact the document first and read lld-redacted.md.`; }
            const inside = roots.some(root => within(r, root)) || tempDirs().some(t => within(r, t));
            if (!inside) { return 'Blocked in an LLD build: files outside the repository are not read (an LLD handed over must go through redact-lld first; then read its lld-redacted.md).'; }
        }
        return undefined;
    };

    if (tool === 'Read' || tool === 'NotebookRead') { return fileVerdict(ti.file_path || ti.notebook_path || ti.path); }

    if (tool === 'Glob' || tool === 'Grep') {
        const base = ti.path ? path.resolve(cwd, String(ti.path)) : cwd;
        const v = fileVerdict(base);
        if (v) { return v; }
        if (tool === 'Grep') {
            const rb = real(base);
            const hit = lldFolders(roots).find(d => within(d, rb));
            if (hit) { return `Blocked: this search would read the original LLD in ${path.relative(rb, hit) || '.'}. Search a narrower folder (src/, docs/build/<id>/, ...) - ${why}.`; }
        }
        return undefined;
    }

    if (tool === 'Bash' || tool === 'PowerShell') {
        const cmd = String(ti.command || '');
        for (const seg of cmd.split(/\|\||&&|[;|\n]/)) {
            const s = seg.trim();
            if (!s) { continue; }
            if (/^(?:npm|npx|node|pwsh|powershell)(?:\.exe)?\s/.test(s) && REDACTOR.test(s) && !/[`]|\$\(/.test(s)) { continue; }
            const named = PROTECTED_DIR.test(s) || (ORIGINAL_DIR.test(s) && !TEMPLATE.test(s)) || (strict && /(?:^|[\s'"\\/])lld\.md\b/.test(s));
            if (named && !HASHER.test(s)) { return `Blocked: the command reads an original-LLD path - ${why}.`; }
            // Every word that is an existing file: same checks as Read (hash registry, strict document / outside rules).
            for (const w of s.match(/"[^"]+"|'[^']+'|[^\s"'<>|;&()]+/g) || []) {
                const tok = w.replace(/^["']|["']$/g, '');
                if (!/[\\/.]/.test(tok) || tok.startsWith('-')) { continue; }
                const abs = path.resolve(cwd, tok.replace(/^~(?=$|[\\/])/, os.homedir()));
                let st;
                try { st = fs.statSync(abs); } catch { continue; }
                if (!st.isFile() || HASHER.test(s)) { continue; }
                const ext = path.extname(abs).toLowerCase();
                // Outside the repository only documents count (programs like /usr/bin/env are files too).
                if (strict && !DOC_EXT.has(ext) && !TEXTISH_EXT.has(ext) && !roots.some(root => within(real(abs), root))) { continue; }
                const v = fileVerdict(abs);
                if (v) { return v; }
            }
        }
        return undefined;
    }
    return undefined;
}

function main() {
    const strict = process.argv.includes('--strict');
    let raw = '';
    try { raw = fs.readFileSync(0, 'utf8'); } catch { raw = ''; }
    let reason;
    try {
        const input = raw.trim() ? JSON.parse(raw) : {};
        reason = check(input, { strict });
    } catch (e) {
        if (!strict) { process.stderr.write(`lld-read-guard: ${e && e.message} (call allowed)\n`); return; }
        reason = `LLD read guard error (failing closed in an LLD build): ${e && e.message}`;
    }
    if (reason) {
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }) + '\n');
    }
}

if (require.main === module) { main(); }
module.exports = { check };
