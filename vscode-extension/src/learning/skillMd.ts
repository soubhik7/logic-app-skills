/**
 * TypeScript port of integration-skills/tools/governance/convert_skill_md.py: renders SKILL.md and
 * references/*.md from a skill's assets/rules.json (the source of truth). The learning agent edits
 * rules.json only and re-renders these files, so the central CI render check (`--check`) stays green.
 * Output must be byte-identical to the Python renderer (a unit test renders every skill and compares).
 */
import * as fs from 'fs';
import * as path from 'path';
import { CATALOG_SKILL } from './domain';
import { JUNK_FILES, ordinal, removeFile, writeFileAtomic } from './fsutil';

const PHASE_MAP: Record<string, string> = {
    start: 'design', governance: 'design', requirements: 'design', hld: 'design', lld: 'design',
    build: 'build', generate: 'build', reference: 'build', special: 'build',
    review: 'verify', verify: 'verify',
    document: 'operate', release: 'operate', operate: 'operate', learn: 'operate',
};
export const GENERATED = '<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Python str() of a JSON value. */
function pyStr(v: unknown): string {
    if (v === null || v === undefined) { return 'None'; }
    if (v === true) { return 'True'; }
    if (v === false) { return 'False'; }
    if (typeof v === 'object') { return pyDumps(v); }
    return String(v);
}

/** json.dumps(v, ensure_ascii=False) — compact with ", " and ": " separators. */
function pyDumps(v: unknown): string {
    if (v === null || v === undefined) { return 'null'; }
    if (Array.isArray(v)) { return `[${v.map(pyDumps).join(', ')}]`; }
    if (typeof v === 'object') { return `{${Object.entries(v as Obj).map(([k, x]) => `${JSON.stringify(k)}: ${pyDumps(x)}`).join(', ')}}`; }
    return JSON.stringify(v);
}

const q = (s: unknown) => JSON.stringify(pyStr(s));

/** Python truthiness for JSON values. */
function truthy(v: unknown): boolean {
    if (v === null || v === undefined || v === false || v === 0 || v === '') { return false; }
    if (Array.isArray(v)) { return v.length > 0; }
    if (typeof v === 'object') { return Object.keys(v as Obj).length > 0; }
    return true;
}

const get = (o: Obj, k: string, d: unknown = undefined) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : d);

function cell(v: unknown): string {
    if (v === null || v === undefined) { return ''; }
    const s = typeof v === 'object' ? pyDumps(v) : pyStr(v);
    return s.replace(/\|/g, '\\|').replace(/\r/g, '').replace(/\n/g, '<br>');
}

function table(rows: Obj[]): string[] {
    const keys: string[] = [];
    for (const r of rows) { for (const k of Object.keys(r)) { if (!keys.includes(k)) { keys.push(k); } } }
    const out = ['| ' + keys.join(' | ') + ' |', '|' + '---|'.repeat(keys.length)];
    for (const r of rows) { out.push('| ' + keys.map(k => cell(get(r, k))).join(' | ') + ' |'); }
    return out;
}

function fence(lang: string, lines: string[]): string[] {
    const body = lines.join('\n');
    let ticks = '```';
    while (body.includes(ticks)) { ticks += '`'; }
    return [ticks + (lang || ''), body, ticks];
}

function codeLines(item: Obj): [string, string[]] {
    const code = get(item, 'code');
    if (code !== null && typeof code === 'object') { return ['json', JSON.stringify(code, null, 2).split('\n')]; }
    return [String(get(item, 'language', '') ?? ''), (truthy(get(item, 'lines')) ? item.lines : []).map((x: unknown) => pyStr(x))];
}

const rstripNl = (lines: string[]) => lines.join('\n').replace(/\s+$/, '') + '\n';

export function renderRefs(s: Obj): Record<string, string> {
    const refs: Record<string, string[]> = {};
    if (truthy(get(s, 'decisionTables'))) {
        const o = [GENERATED, `# ${s.title} - decision tables`, ''];
        for (const dt of s.decisionTables) {
            o.push(`## ${dt.id} - ${pyStr(get(dt, 'title', ''))}`, '');
            if (truthy(get(dt, 'description'))) { o.push(pyStr(dt.description), ''); }
            o.push(...table(truthy(get(dt, 'rows')) ? dt.rows : []), '');
        }
        refs['decision-tables.md'] = o;
    }
    if (truthy(get(s, 'templates'))) {
        const o = [GENERATED, `# ${s.title} - templates`, ''];
        for (const t of s.templates) {
            o.push(`## ${t.id} - ${pyStr(get(t, 'title', ''))}`, '');
            if (truthy(get(t, 'path'))) { o.push(`Target path: \`${pyStr(t.path)}\``, ''); }
            const [lang, lines] = codeLines(t);
            o.push(...fence(lang, lines), '');
        }
        refs['templates.md'] = o;
    }
    if (truthy(get(s, 'examples'))) {
        const o = [GENERATED, `# ${s.title} - examples`, ''];
        for (const e of s.examples) {
            o.push(`## ${e.id} - ${pyStr(get(e, 'title', ''))}`, '');
            if (truthy(get(e, 'source'))) { o.push(`Source: ${pyStr(e.source)}`, ''); }
            const [lang, lines] = codeLines(e);
            o.push(...fence(lang, lines), '');
            if (truthy(get(e, 'notes'))) { o.push(pyStr(e.notes), ''); }
        }
        refs['examples.md'] = o;
    }
    if (truthy(get(s, 'notes'))) {
        const o = [GENERATED, `# ${s.title} - notes`, ''];
        let last: string | undefined;
        for (const n of s.notes) {
            const at = truthy(get(n, 'at')) ? pyStr(n.at) : 'General';
            if (at !== last) { o.push(`## ${at}`, ''); last = at; }
            o.push(pyStr(get(n, 'text', '')), '');
        }
        refs['notes.md'] = o;
    }
    const tests: Obj[] = truthy(get(s, 'tests')) ? s.tests : [];
    const anti: Obj[] = truthy(get(s, 'antiPatterns')) ? s.antiPatterns : [];
    if (tests.length || anti.length) {
        const o = [GENERATED, `# ${s.title} - tests and anti-patterns`, ''];
        if (tests.length) { o.push('## Test scenarios', '', ...table(tests), ''); }
        if (anti.length) { o.push('## Anti-patterns', '', ...table(anti), ''); }
        refs['tests.md'] = o;
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(refs)) { out[k] = rstripNl(v); }
    return out;
}

export function renderSkill(s: Obj, scripts: string[]): { md: string; refs: Record<string, string> } {
    const name = s.name;
    const fm = ['---', `name: ${name}`, `description: ${q(s.description)}`];
    if (scripts.length) { fm.push('compatibility: "Requires PowerShell 7+ (pwsh)"'); }
    fm.push('metadata:');
    const phase = pyStr(get(s, 'phase', ''));
    const meta: Array<[string, unknown]> = [
        ['title', get(s, 'title', '')],
        ['status', get(s, 'status', '')],
        ['since', get(s, 'since', '')],
        ['phase', PHASE_MAP[phase] ?? get(s, 'phase', '')],
        ['source-phase', get(s, 'phase', '')],
        ['profiles', (truthy(get(s, 'profiles')) ? s.profiles : []).map(pyStr).join(',')],
        ['group', get(s, 'group', '')],
    ];
    if (truthy(get(s, 'legacyName'))) { meta.push(['legacy-name', s.legacyName]); }
    for (const [k, v] of meta) { fm.push(`  ${k}: ${q(v)}`); }
    fm.push('---');

    const b: string[] = ['', GENERATED, '', `# ${s.title}`, '', pyStr(get(s, 'summary', '')), ''];
    const bullets = (key: string, title: string) => {
        if (truthy(get(s, key))) { b.push(`## ${title}`, '', ...s[key].map((x: unknown) => `- ${pyStr(x)}`), ''); }
    };
    bullets('whenToUse', 'When to use');
    bullets('notFor', 'Not for');
    const lf = (truthy(get(s, 'loadFirst')) ? s.loadFirst : []).filter(truthy);
    if (lf.length) { b.push('## Load first', '', 'Read these skills before this one: ' + lf.map((x: unknown) => `\`${pyStr(x)}\``).join(', ') + '.', ''); }
    bullets('inputs', 'Inputs');

    b.push('## Rules', '', 'Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.', '');
    for (const r of truthy(get(s, 'rules')) ? s.rules : []) {
        const extra: string[] = [];
        if (truthy(get(r, 'profiles'))) { extra.push('profile ' + r.profiles.map(pyStr).join(',')); }
        if (truthy(get(r, 'appliesTo'))) { extra.push('applies to ' + r.appliesTo.map(pyStr).join(', ')); }
        const tail = extra.length ? ` _(${extra.join('; ')})_` : '';
        b.push(`- **${r.id}** \`${pyStr(get(r, 'level', ''))}\` - ${pyStr(get(r, 'text', ''))}${tail}`);
        if (truthy(get(r, 'why'))) { b.push(`  - Why: ${pyStr(r.why)}`); }
    }
    b.push('');

    if (truthy(get(s, 'procedure'))) {
        b.push('## Procedure', '');
        for (const p of s.procedure) {
            const step = get(p, 'step', '');
            let line = step !== '' ? `${pyStr(step)}. **${pyStr(get(p, 'title', ''))}**` : `- **${pyStr(get(p, 'title', ''))}**`;
            if (truthy(get(p, 'skill'))) { line += ` - skill \`${pyStr(p.skill)}\``; }
            if (truthy(get(p, 'output'))) { line += ` - output \`${pyStr(p.output)}\``; }
            b.push(line);
            for (const d of truthy(get(p, 'do')) ? p.do : []) { b.push(`   - ${pyStr(d)}`); }
        }
        b.push('');
    }

    if (truthy(get(s, 'outputs'))) {
        b.push('## Outputs', '');
        for (const o of s.outputs) {
            const where = [get(o, 'path'), get(o, 'location'), get(o, 'artifact')].find(truthy) ?? '';
            const art = get(o, 'artifact');
            const label = `\`${pyStr(where)}\`` + (truthy(art) && art !== where ? ` (${pyStr(art)})` : '');
            b.push(`- ${label} - ${pyStr(get(o, 'description', ''))}` + (truthy(get(o, 'template')) ? ` (template ${pyStr(o.template)})` : ''));
        }
        b.push('');
    }

    const c = get(s, 'contract');
    if (truthy(c)) {
        b.push('## Contract (capability routing)', '');
        b.push('- Provides: ' + (truthy(get(c, 'provides')) ? c.provides : []).map((x: unknown) => `\`${pyStr(x)}\``).join(', '));
        b.push('- Modes: ' + (truthy(get(c, 'modes')) ? c.modes : []).map(pyStr).join(', '));
        if (truthy(get(c, 'produces'))) { b.push('- Produces: ' + c.produces.map((x: unknown) => `\`${pyStr(x)}\``).join(', ')); }
        for (const k of ['entrypoint', 'validator']) {
            if (truthy(get(c, k))) { b.push(`- ${k[0].toUpperCase()}${k.slice(1)}: \`${pyStr(c[k])}\``); }
        }
        b.push('');
    }

    if (truthy(get(s, 'checklist'))) {
        b.push('## Checklist', '', ...s.checklist.map((x: Obj) => `- [ ] **${x.id}** ${pyStr(get(x, 'text', ''))}`), '');
    }

    const refs = renderRefs(s);
    if (Object.keys(refs).length) {
        b.push('## References', '', 'Open only the file you need:', '');
        const list = (key: string) => s[key].map((d: Obj) => `${d.id} ${pyStr(get(d, 'title', ''))}`).join('; ');
        if (refs['decision-tables.md']) { b.push('- [references/decision-tables.md](references/decision-tables.md) - ' + list('decisionTables')); }
        if (refs['templates.md']) { b.push('- [references/templates.md](references/templates.md) - ' + list('templates')); }
        if (refs['examples.md']) { b.push('- [references/examples.md](references/examples.md) - ' + list('examples')); }
        if (refs['notes.md']) { b.push('- [references/notes.md](references/notes.md) - background and verified shapes by topic'); }
        if (refs['tests.md']) { b.push('- [references/tests.md](references/tests.md) - test scenarios and anti-patterns'); }
        b.push('');
    }
    const cr = [...(truthy(get(s, 'catalogRefs')) ? s.catalogRefs : []), ...(truthy(get(s, 'findingRefs')) ? s.findingRefs : [])].filter(truthy);
    if (cr.length) {
        b.push('## Catalogue entries', '', `Exact shapes live in skill \`${CATALOG_SKILL}\` (assets/catalog/*.json): ` + cr.map((x: unknown) => `\`${pyStr(x)}\``).join(', ') + '.', '');
    }
    if (scripts.length) { b.push('## Scripts', '', ...scripts.map(x => `- \`scripts/${x}\` (run with \`pwsh -NoProfile -File\`)`), ''); }
    const rel = (truthy(get(s, 'related')) ? s.related : []).filter(truthy);
    if (rel.length) { b.push('## Related skills', '', rel.map((x: unknown) => `\`${pyStr(x)}\``).join(', '), ''); }
    const nx = (truthy(get(s, 'next')) ? s.next : []).filter(truthy);
    if (nx.length) { b.push('## Next', '', nx.map((x: unknown) => `\`${pyStr(x)}\``).join(', '), ''); }
    b.push('Machine-readable rules: `assets/rules.json`.', '');
    return { md: rstripNl([...fm, ...b]), refs };
}

/** The generated files of one skill folder: SKILL.md and references/*.md, keyed by relative path. */
export function expectedSkillFiles(skillDir: string): Record<string, string> {
    const s = JSON.parse(fs.readFileSync(path.join(skillDir, 'assets', 'rules.json'), 'utf8').replace(/^﻿/, '')) as Obj;
    const sdir = path.join(skillDir, 'scripts');
    const scripts = fs.existsSync(sdir) && fs.statSync(sdir).isDirectory() ? fs.readdirSync(sdir).filter(n => !JUNK_FILES.has(n)).sort(ordinal) : [];
    const { md, refs } = renderSkill(s, scripts);
    const files: Record<string, string> = { 'SKILL.md': md };
    for (const [k, v] of Object.entries(refs)) { files[`references/${k}`] = v; }
    return files;
}

/** Files of a skill whose committed content differs from a fresh render (like `--check`). */
export function staleSkillFiles(skillDir: string): string[] {
    const stale: string[] = [];
    const exp = expectedSkillFiles(skillDir);
    for (const [rel, content] of Object.entries(exp)) {
        const p = path.join(skillDir, ...rel.split('/'));
        const cur = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : undefined;
        if (cur !== content) { stale.push(rel); }
    }
    const rdir = path.join(skillDir, 'references');
    if (fs.existsSync(rdir)) {
        for (const f of fs.readdirSync(rdir)) {
            const p = path.join(rdir, f);
            if (!fs.statSync(p).isFile()) { continue; }
            if (fs.readFileSync(p, 'utf8').startsWith(GENERATED) && !exp[`references/${f}`]) { stale.push(`references/${f}`); }
        }
    }
    return stale;
}

/** Re-renders one skill in place (writes changed files, removes generated references no longer produced). */
export function renderSkillInPlace(skillDir: string): string[] {
    const changed: string[] = [];
    const exp = expectedSkillFiles(skillDir);
    for (const [rel, content] of Object.entries(exp)) {
        const p = path.join(skillDir, ...rel.split('/'));
        const cur = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : undefined;
        if (cur !== content) { writeFileAtomic(p, content); changed.push(rel); }
    }
    const rdir = path.join(skillDir, 'references');
    if (fs.existsSync(rdir)) {
        for (const f of fs.readdirSync(rdir)) {
            const p = path.join(rdir, f);
            if (fs.statSync(p).isFile() && fs.readFileSync(p, 'utf8').startsWith(GENERATED) && !exp[`references/${f}`]) { removeFile(p); changed.push(`references/${f}`); }
        }
    }
    return changed;
}
