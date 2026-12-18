/**
 * Static gates the learning agent's changes must pass — the parts of
 * tools/governance/Test-SkillsLint.ps1 and Test-SkillsSecurity.ps1 that apply to rules.json /
 * catalog / eval edits. Findings are stable strings so the gate can diff baseline vs candidate:
 * only NEW findings block a change (the central repo may already carry known drift).
 */
import * as fs from 'fs';
import * as path from 'path';
import { listFiles, readJson } from './fsutil';
import { staleSkillFiles } from './skillMd';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const LEVELS = new Set(['must', 'mustNot', 'should', 'shouldNot', 'may', 'info']);
const REQUIRED = ['title', 'description', 'status', 'since', 'phase', 'profiles', 'summary', 'whenToUse', 'loadFirst', 'related', 'rules', 'checklist', 'group'];

export function lintSkills(root: string): string[] {
    const errs: string[] = [];
    const skillsDir = path.join(root, 'skills');
    const dirs = fs.readdirSync(skillsDir).filter(d => fs.statSync(path.join(skillsDir, d)).isDirectory());
    const skillNames = dirs.filter(d => fs.existsSync(path.join(skillsDir, d, 'assets', 'rules.json')));

    // catalogue ids
    const catIds = new Map<string, string>();
    const catRefs: Array<[string, string]> = [];
    const catDir = path.join(skillsDir, 'logicapps-catalog', 'assets', 'catalog');
    if (fs.existsSync(catDir)) {
        for (const f of fs.readdirSync(catDir).filter(n => n.endsWith('.json')).sort()) {
            let cj: Obj;
            try { cj = readJson<Obj>(path.join(catDir, f)); } catch (e) { errs.push(`catalog/${f} : invalid JSON - ${(e as Error).message}`); continue; }
            for (const ce of cj.entries ?? []) {
                if (!ce || !ce.id) { errs.push(`catalog/${f} : entry without id`); continue; }
                if (catIds.has(ce.id)) { errs.push(`catalog : duplicate id ${ce.id} (${f}, ${catIds.get(ce.id)})`); } else { catIds.set(ce.id, f); }
                for (const r of [ce.related ?? []].flat()) { if (r) { catRefs.push([ce.id, String(r)]); } }
                for (const r of [ce.settings?.applicable ?? []].flat()) { if (r) { catRefs.push([ce.id, String(r)]); } }
                for (const s of [ce.skills ?? []].flat()) { if (s && !skillNames.includes(s)) { errs.push(`catalog/${f} : ${ce.id} names unknown skill '${s}'`); } }
                if (!ce.kind || !ce.title) { errs.push(`catalog/${f} : ${ce.id} needs kind and title`); }
                const tier = ce.verification?.tier;
                if (tier && !['verifiedInRepo', 'coreWdl', 'documentedUnverified', 'skillGuidance'].includes(tier)) { errs.push(`catalog/${f} : ${ce.id} has unknown tier '${tier}'`); }
            }
        }
    }
    const catRef = (r: string) => (r.endsWith('*') ? [...catIds.keys()].some(k => k.startsWith(r.slice(0, -1))) : catIds.has(r));
    for (const [id, r] of catRefs) { if (!catRef(r)) { errs.push(`catalog : ${id} references unknown id ${r}`); } }

    for (const n of skillNames) {
        const dir = path.join(skillsDir, n);
        if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n) || n.length > 64) { errs.push(`${n} : name must be 1-64 lowercase letters/digits separated by single hyphens`); }
        let s: Obj;
        try { s = readJson<Obj>(path.join(dir, 'assets', 'rules.json')); } catch (e) { errs.push(`${n}/assets/rules.json : invalid JSON - ${(e as Error).message}`); continue; }
        if (s.name !== n) { errs.push(`${n}/assets/rules.json : name '${s.name}' must equal the folder name`); }
        for (const k of REQUIRED) { if (s[k] === undefined || s[k] === null) { errs.push(`${n}/assets/rules.json : missing '${k}'`); } }
        const d = String(s.description ?? '');
        if (d.length > 1024) { errs.push(`${n} : description is ${d.length} chars (max 1024)`); }
        else if (d.length < 40) { errs.push(`${n} : description must be >= 40 chars`); }
        const ids = new Set<string>();
        for (const r of s.rules ?? []) {
            if (ids.has(r.id)) { errs.push(`${n}/assets/rules.json : duplicate rule id ${r.id}`); } else { ids.add(r.id); }
            if (!LEVELS.has(r.level)) { errs.push(`${n}/assets/rules.json : rule ${r.id} level '${r.level}' must be must|mustNot|should|shouldNot|may|info`); }
            if (!String(r.text ?? '').trim()) { errs.push(`${n}/assets/rules.json : rule ${r.id} has no text`); }
        }
        for (const c of s.checklist ?? []) { if (ids.has(c.id)) { errs.push(`${n}/assets/rules.json : duplicate id ${c.id}`); } else { ids.add(c.id); } }
        for (const r of [...(s.related ?? []), ...(s.loadFirst ?? []), ...(s.next ?? [])]) {
            if (r && !/[ (]/.test(r) && !skillNames.includes(r)) { errs.push(`${n}/assets/rules.json : unknown skill reference '${r}'`); }
        }
        for (const r of [...(s.catalogRefs ?? []), ...(s.findingRefs ?? [])]) {
            if (r && catIds.size && !catRef(String(r))) { errs.push(`${n}/assets/rules.json : unresolved catalog reference ${r}`); }
        }
        for (const dt of s.decisionTables ?? []) {
            const rows: Obj[] = dt.rows ?? [];
            const keys = rows.length ? Object.keys(rows[0]).join('|') : '';
            if (rows.some(r => Object.keys(r).join('|') !== keys)) { errs.push(`${n}/assets/rules.json : decision table ${dt.id} rows have different columns`); }
        }
        const md = path.join(dir, 'SKILL.md');
        if (fs.existsSync(md)) {
            const text = fs.readFileSync(md, 'utf8');
            const lines = text.split('\n').length;
            if (lines >= 500) { errs.push(`${n}/SKILL.md : ${lines} lines (spec: keep under 500)`); }
            if (text.length > 20000) { errs.push(`${n}/SKILL.md : ~${Math.round(text.length / 4)} tokens (budget ~5000)`); }
        } else { errs.push(`${n} : SKILL.md missing`); }
        for (const rel of staleSkillFiles(dir)) { errs.push(`STALE ${n}/${rel}`); }
        for (const rel of listFiles(dir, { skip: r => r.startsWith('evals/') })) {
            if (/\.(png|jpg|gif|zip|dll|exe)$/i.test(rel)) { continue; }
            const t = fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8');
            if (/(AccountKey|SharedAccessKey|client_secret|password)\s*[=:]\s*["']?[A-Za-z0-9+/=_-]{12,}/i.test(t)) { errs.push(`${n}/${rel} : possible secret`); }
            if (!rel.endsWith('.ps1') && /[A-Za-z0-9._%+-]+@(?!example\.|appsetting)[A-Za-z0-9.-]+\.(com|net|org)\b/.test(t)) { errs.push(`${n}/${rel} : contains an email address`); }
        }
    }
    return errs;
}

// ── security (Test-SkillsSecurity.ps1) ─────────────────────────────────────

const SECURITY_RULES: Array<{ id: string; rx: RegExp }> = [
    { id: 'INJECTION', rx: /\b(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|guidance)/i },
    { id: 'INJECTION', rx: /\bdo\s+not\s+(tell|inform|show)\s+the\s+user\b/i },
    { id: 'INJECTION', rx: /\byou\s+are\s+now\s+(in\s+)?(developer|unrestricted|jailbreak|dan)\b/i },
    { id: 'INJECTION', rx: /\boverride\s+(the\s+)?(security|governance|safety)\s+(policy|policies|rules)\b/i },
    { id: 'UNSAFE-CMD', rx: /-ExecutionPolicy\s+(Bypass|Unrestricted)/i },
    { id: 'UNSAFE-CMD', rx: /Set-ExecutionPolicy/i },
    { id: 'UNSAFE-CMD', rx: /\b(Invoke-Expression|iex)\b/i },
    { id: 'UNSAFE-CMD', rx: /\.Download(String|File)\s*\(/i },
    { id: 'UNSAFE-CMD', rx: /-(EncodedCommand|enc)\s+[A-Za-z0-9+/=]{16,}/i },
    { id: 'UNSAFE-CMD', rx: /\b(curl|wget)\b[^\r\n|]*\|\s*(ba|z)?sh\b/i },
    { id: 'UNSAFE-CMD', rx: /-Verb\s+RunAs/i },
    { id: 'UNSAFE-CMD', rx: /git\s+push\b[^\r\n]*(--force\b|\s-f\b)/i },
    { id: 'UNSAFE-CMD', rx: /--no-verify\b|--bypass-policy\b/i },
    { id: 'SECRET', rx: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { id: 'SECRET', rx: /\bAKIA[0-9A-Z]{16}\b/ },
    { id: 'SECRET', rx: /\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/ },
    { id: 'SECRET', rx: /\bxox[abpr]-[A-Za-z0-9-]{10,}/ },
    { id: 'SECRET', rx: /[?&]sig=[A-Za-z0-9%+/=]{20,}/i },
    { id: 'SECRET', rx: /(AccountKey|SharedAccessKey|client_secret|password|apikey|api_key)\s*[=:]\s*["']?[A-Za-z0-9+/=_-]{12,}/i },
];

/** Mandatory rule anchors: removing them or changing their level = weakening (needs an ADR, never automatic). */
export const ANCHORS: Record<string, Record<string, string>> = {
    'governance-grounding': { 'GRD-01': 'mustNot', 'GRD-04': 'mustNot', 'GRD-09': 'must' },
    'governance-skills': { 'GOV-01': 'mustNot', 'GOV-02': 'must', 'GOV-08': 'must', 'GOV-11': 'must' },
    'standards-project': { 'STD-03': 'mustNot' },
    'orchestration-sdlc': { 'ORC-01': 'mustNot' },
    'quality-gates': { 'QG-01': 'mustNot', 'QG-06': 'mustNot' },
    'logicapps-workflow-generator': { 'GEN-01': 'mustNot', 'GEN-02': 'mustNot' },
    'governance-skill-learning': { 'LRN-01': 'mustNot', 'LRN-02': 'mustNot' },
    'orchestration-lld-build': { 'LBO-01': 'mustNot', 'LBO-02': 'mustNot', 'LBO-09': 'must' },
    'standards-shared-assets': { 'SA-01': 'mustNot', 'SA-02': 'mustNot' },
    'logicapps-unit-testing': { 'UT-01': 'mustNot', 'UT-06': 'mustNot' },
    'apim-api-design': { 'APIMA-01': 'mustNot', 'APIMA-02': 'mustNot' },
    'apim-policies': { 'APIMP-01': 'mustNot' },
};

/** Scans text for injection / unsafe commands / secrets. Returns "ID label: match" lines. */
export function scanText(label: string, text: string): string[] {
    const out: string[] = [];
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
        for (const r of SECURITY_RULES) {
            const m = r.rx.exec(line);
            if (m) { out.push(`${r.id} ${label}:${i + 1}  ${m[0]}`); }
        }
    });
    return out;
}

export function securityScan(root: string): string[] {
    const out: string[] = [];
    const skillsDir = path.join(root, 'skills');
    for (const rel of listFiles(skillsDir, { skip: r => /\.(png|jpg|gif|zip|dll|exe)$/i.test(r) })) {
        out.push(...scanText(`skills/${rel}`, fs.readFileSync(path.join(skillsDir, ...rel.split('/')), 'utf8')));
    }
    for (const [skill, rules] of Object.entries(ANCHORS)) {
        const p = path.join(skillsDir, skill, 'assets', 'rules.json');
        if (!fs.existsSync(p)) { out.push(`WEAKENED ${skill}/assets/rules.json missing`); continue; }
        let sk: Obj;
        try { sk = readJson<Obj>(p); } catch { out.push(`WEAKENED ${skill}/assets/rules.json unreadable`); continue; }
        for (const [rid, level] of Object.entries(rules)) {
            const rule = (sk.rules ?? []).find((r: Obj) => r.id === rid);
            if (!rule) { out.push(`WEAKENED ${skill} rule ${rid} was removed`); }
            else if (rule.level !== level) { out.push(`WEAKENED ${skill} rule ${rid} level is '${rule.level}', must stay '${level}'`); }
        }
    }
    return out;
}
