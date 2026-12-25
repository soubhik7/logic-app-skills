'use strict';
/**
 * What a change made in the improvement loop may touch, and what its text may not hold. These rules read the change
 * only; what needs the code to run is in improve.js. A refusal is a sentence the author (often an agent) can act on.
 */
const { ALL } = require('./products');

const ext = `(?:${ALL.map(p => p.ext).join('|')})`;
const skills = `(?:${ALL.map(p => p.skills).join('|')})`;

/** Paths an improvement may change, by area. */
const MAY = {
    code: [
        { re: new RegExp(`^${ext}/(?:src|webview-ui-src/src|test)/`), say: ALL.map(p => `${p.ext}/{src,webview-ui-src/src,test}`).join(', ') },
        { re: new RegExp(`^${ext}/(?:CHANGELOG|README)\\.md$`), say: 'their CHANGELOG.md and README.md' },
    ],
    skills: [
        { re: new RegExp(`^${skills}/skills/[^/]+/(?:assets|evals)/`), say: ALL.map(p => `${p.skills}/skills/<skill>/{assets,evals}`).join(', ') },
    ],
};
/** Written by the tools from the files above. */
const GENERATED = new RegExp(`^${skills}/(?:skills/[^/]+/(?:SKILL\\.md|references/[^/]+)|skills-manifest\\.json)$`);

/** Exceptions inside those paths: what judges a change, and what protects people's data, is changed by a person. */
const MAY_NOT = [
    { re: new RegExp(`^${ext}/src/learning/(?:gate|evals|lint|goldenRebuild|goldenCases|promptBudget|calibration|judge|findings|harnessCli|operations|types|domain)\\.ts$`), why: 'it decides whether a change is good', say: 'the checks (src/learning: gate, evals, lint, golden*, promptBudget, calibration, judge, findings, harnessCli, operations, types, domain)' },
    { re: new RegExp(`^${ext}/src/(?:security/|learning/sanitize\\.ts$|docs/(?:redact|redactLld|safeUnzip)\\.ts$|skills/(?:secureCache|skillsPack)\\.ts$)`), why: 'it protects the data of designs and the packed skills', say: 'the protection of data (src/security, sanitize, redact*, safeUnzip, secureCache, skillsPack)' },
    { re: new RegExp(`^${ext}/test/run\\.js$`), why: 'it runs the tests', say: 'test/run.js' },
];
/** Skills the learning loop never changes either (policy protectedSkills). */
const PROTECTED_SKILLS = ['governance-*', 'quality-gates', '*-validate'];
const glob = p => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

function scopeProblems(area, changes, protectedSkills = PROTECTED_SKILLS) {
    const out = [];
    for (const { file } of changes) {
        if (area === 'skills' && GENERATED.test(file)) { continue; }
        const no = area === 'code' ? MAY_NOT.find(m => m.re.test(file)) : undefined;
        const skill = area === 'skills' ? /^[^/]+\/skills\/([^/]+)\//.exec(file)?.[1] : undefined;
        if (no) { out.push(`${file}: ${no.why}, so a person changes it, outside this loop`); }
        else if (!MAY[area].some(m => m.re.test(file))) { out.push(`${file}: outside what this improvement may change (${MAY[area].map(m => m.say).join('; ')})`); }
        else if (skill && protectedSkills.some(p => glob(p).test(skill))) { out.push(`${file}: ${skill} is a protected skill, its owners change it`); }
    }
    return out;
}

const SECRETS = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
    [/\b(?:AccountKey|SharedAccessKey|SharedSecretValue)=[A-Za-z0-9+/=%]{16,}/i, 'an Azure key'],
    [/[?&]sig=[A-Za-z0-9%+/=_-]{20,}/, 'a SAS signature'],
    [/\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}/, 'a GitHub token'],
    [/\bsk-[A-Za-z0-9_-]{20,}/, 'an API key'],
    [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS key'],
    [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/, 'a signed token'],
    [/\b(?:password|passwd|pwd|client_?secret)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i, 'a password'],
    [/(?:\/Users\/|\/home\/|[A-Za-z]:\\+Users\\+)(?!(?:user|name|me|x+|<)\b)[\w.-]+/, 'a path with the name of a user'],
];
const MAIL = /\b[\w.+-]+@([\w-]+(?:\.[\w-]+)*\.[a-z]{2,})\b/gi;
/** Domains that belong to nobody, or to the usual fictitious companies. */
const FICTITIOUS = /(?:^|\.)(?:example(?:\.(?:com|org|net))?|invalid|test|localhost|contoso\.com|fabrikam\.com|users\.noreply\.github\.com)$/i;

/** Secrets and personal data in the lines a change adds. The value itself is never repeated. */
function secretProblems(added) {
    const out = [];
    for (const { file, line, text } of added) {
        for (const [re, what] of SECRETS) { if (re.test(text)) { out.push(`${file}:${line}: looks like ${what}`); } }
        for (const m of text.matchAll(MAIL)) { if (!FICTITIOUS.test(m[1])) { out.push(`${file}:${line}: an e-mail address of a real domain (use example.com)`); break; } }
    }
    return out;
}

const count = (re, text) => (text.match(re) ?? []).length;
const TESTS = /\b(?:test|it)\s*\(/g;
const ASSERTS = /\bassert\s*[.(]/g;
const OFF = /\b(?:test|it|describe)\.(?:skip|only|todo)\b|\b(?:skip|only|todo)\s*:\s*(?:true|["'`])/g;

/** Tests may grow, never shrink. `before` / `after` give the text of a file (undefined: not there). */
function weakenedTests(changes, before, after) {
    const out = [];
    for (const { file, status } of changes.filter(c => new RegExp(`^${ext}/test/`).test(c.file))) {
        const a = before(file) ?? '';
        const b = after(file) ?? '';
        if (status === 'D') { out.push(`${file}: removed — an improvement keeps the tests there are`); continue; }
        if (count(OFF, b) > count(OFF, a)) { out.push(`${file}: a test is switched off (skip, only or todo)`); }
        if (status !== 'M') { continue; }
        for (const [re, what] of [[TESTS, 'tests'], [ASSERTS, 'checks']]) { if (count(re, b) < count(re, a)) { out.push(`${file}: ${count(re, a)} → ${count(re, b)} ${what} — add cases, do not take any away`); } }
    }
    return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** True when `after` holds everything `before` did: nothing taken away or changed, only added. */
function keeps(before, after) {
    if (Array.isArray(before)) { return Array.isArray(after) && before.every(x => after.some(y => same(x, y) || (x && typeof x === 'object' && !Array.isArray(x) && x.id !== undefined && x.id === y?.id && keeps(x, y)))); }
    if (before && typeof before === 'object') { return !!after && typeof after === 'object' && !Array.isArray(after) && Object.keys(before).every(k => keeps(before[k], after[k])); }
    return before === after;
}
const json = t => { try { return t === undefined ? undefined : JSON.parse(t.replace(/^\uFEFF/, '')); } catch { return undefined; } };
const firm = r => r.level === 'must' || r.level === 'mustNot';
/** The rows of a decision table that the other version does not have, for a person to compare. */
function rowsOnlyIn(rows = [], other = []) {
    const own = rows.filter(r => !other.some(x => same(x, r)));
    const say = r => Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(', ').slice(0, 200);
    return `${own.length} of ${rows.length} rows${own.length ? `: ${own.slice(0, 3).map(say).join(' / ')}${own.length > 3 ? ' …' : ''}` : ''}`;
}

/**
 * Skill rules: a mandatory one may be worded better, it may not disappear or become optional; eval cases are only
 * added. `reworded` lists the mandatory texts that changed, for the owner to compare.
 */
function skillRules(changes, before, after) {
    const problems = [];
    const reworded = [];
    for (const { file, status } of changes) {
        if (/\/evals\//.test(file) && status !== 'A') {
            if (status === 'D' || !keeps(json(before(file)), json(after(file)))) { problems.push(`${file}: an eval case was changed or removed — only add cases`); }
        }
        const skill = /^[^/]+\/skills\/([^/]+)\/assets\/rules\.json$/.exec(file)?.[1];
        if (!skill) { continue; }
        const a = json(before(file));
        const b = json(after(file));
        if (!a) { continue; }
        if (!b) { problems.push(`${file}: ${status === 'D' ? 'removed' : 'not valid JSON'}`); continue; }
        for (const r of (a.rules ?? []).filter(firm)) {
            const n = (b.rules ?? []).find(x => x.id === r.id);
            if (!n) { problems.push(`${skill} ${r.id}: a mandatory rule disappeared`); }
            else if (n.level !== r.level) { problems.push(`${skill} ${r.id}: ${r.level} became ${n.level}`); }
            else if (n.text !== r.text) { reworded.push({ skill, id: r.id, level: r.level, before: r.text, after: n.text }); }
        }
        for (const t of a.decisionTables ?? []) {
            const n = (b.decisionTables ?? []).find(x => x.id === t.id);
            if (!n) { problems.push(`${skill} ${t.id}: a decision table disappeared`); }
            else if (!same(n.rows, t.rows)) { reworded.push({ skill, id: t.id, level: 'table', before: rowsOnlyIn(t.rows, n.rows), after: rowsOnlyIn(n.rows, t.rows) }); }
        }
    }
    return { problems, reworded };
}

/** The products a change touches. */
const touched = changes => ALL.filter(p => changes.some(c => c.file.startsWith(`${p.ext}/`) || c.file.startsWith(`${p.skills}/`)));

module.exports = { MAY, MAY_NOT, PROTECTED_SKILLS, scopeProblems, secretProblems, weakenedTests, skillRules, keeps, touched };
