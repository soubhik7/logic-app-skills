/**
 * Checks of the outline against the LLD, made in code after the analysis:
 *  - coverage: requirement sections of the LLD that no workflow, trigger, step or fact refers to
 *    (an LLD section the build would silently leave out);
 *  - gap gate: outline steps for which the analysis found no catalog building block become a
 *    question to the engineer instead of an improvised definition later.
 * Pure logic (no vscode import).
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type { Analysis, CoverageView, OpenQuestion } from '../shared/types';
import { splitSections, sectionNumbers, type ContextDoc } from '../ai/lldContext';

/** Headings that hold no buildable requirement (front matter, glossary, history, appendices). */
const NOT_REQUIREMENT = /^(?:\d+(?:\.\d+)*\.?\s*)?(?:introduction|overview|purpose|scope|audience|glossary|abbreviations?|acronyms|definitions|terminology|revision|versions?|version history|document (?:control|history|information|details)|change (?:log|history)|references?|related documents|appendi(?:x|ces)|annex|table of contents|contents|approvals?|sign[- ]?off|reviewers?|distribution|contacts?|stakeholders?|out of scope|open (?:issues|points|questions)|assumptions|risks?|(?:start of document))\b/i;
const MIN_BODY = 160;
const MAX_UNCOVERED = 25;

function headingNumbers(path: string): string[] {
    return path.split(' › ').map(p => /^\s*(?:section\s+)?(\d+(?:\.\d+)*)\.?(?:\s|$)/i.exec(p)?.[1]).filter((x): x is string => !!x);
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();

/** Requirement sections of the LLD documents and whether the outline refers to each. */
export function lldCoverage(docs: ContextDoc[], analysis: Pick<Analysis, 'workflows'> & { facts?: Analysis['facts'] }): CoverageView {
    const refs: string[] = [];
    for (const w of analysis.workflows) {
        refs.push(w.lldRef ?? '', w.evidence ?? '', w.trigger.lldRef ?? '');
        for (const s of w.steps) { refs.push(s.lldRef ?? ''); }
    }
    for (const f of analysis.facts ?? []) { refs.push(f.lldRef ?? ''); }
    const nums = new Set(refs.flatMap(r => sectionNumbers(r)));
    const text = refs.map(norm).join(' | ');
    const sections = splitSections(docs.filter(d => d.role === 'lld'), Number.MAX_SAFE_INTEGER)
        .filter(s => !s.path.split(' › ').some(seg => NOT_REQUIREMENT.test(seg.trim())))
        .filter(s => s.text.split('\n').slice(1).join(' ').trim().length >= MIN_BODY);
    const uncovered: CoverageView['uncovered'] = [];
    let covered = 0;
    for (const s of sections) {
        const own = headingNumbers(s.path);
        const title = norm(s.path.split(' › ').pop() ?? '').replace(/^\d+(\.\d+)*\s*/, '');
        const hit = own.some(n => nums.has(n)) || (title.length >= 6 && text.includes(title));
        if (hit) { covered++; } else if (uncovered.length < MAX_UNCOVERED) { uncovered.push({ doc: s.doc, path: s.path }); }
    }
    return { total: sections.length, covered, uncovered };
}

/** Text for the judge and the report: what the code already checked about coverage. */
export function coverageText(c: CoverageView | undefined): string {
    if (!c || !c.total) { return ''; }
    const head = `${c.covered} of ${c.total} requirement sections of the LLD are referenced by the outline.`;
    return c.uncovered.length ? `${head} Not referenced: ${c.uncovered.map(u => u.path).join('; ')}.` : `${head} Every requirement section is referenced.`;
}

const MAX_GAP_QUESTIONS = 10;

/**
 * Questions for outline steps (and triggers) with no catalog candidate. A step that calls a shared
 * component is left to the component question. The closest catalog entries are named as a hint,
 * never added to the outline as if the analysis had chosen them.
 */
export function gapQuestions(lib: SkillsLibrary, analysis: Pick<Analysis, 'workflows' | 'openQuestions' | 'components' | 'profile'>): OpenQuestion[] {
    const ids = new Set(analysis.openQuestions.map(q => q.id));
    const asked = new Set(analysis.openQuestions.filter(q => q.kind === 'gap').map(q => `${q.workflow}|${q.step}`.toLowerCase()));
    const components = (analysis.components ?? []).map(c => c.name.toLowerCase()).filter(n => n.length >= 3);
    const out: OpenQuestion[] = [];
    const nextId = () => { let n = 1; while (ids.has(`G${n}`)) { n++; } ids.add(`G${n}`); return `G${n}`; };
    const rest: string[] = [];
    for (const w of analysis.workflows) {
        const items = [
            ...(w.trigger.candidates.length ? [] : [{ id: 'TRIGGER', title: w.trigger.title, lldRef: w.trigger.lldRef, notes: '', trigger: true }]),
            ...w.steps.filter(s => !s.candidates.length).map(s => ({ id: s.id, title: s.title, lldRef: s.lldRef, notes: s.notes ?? '', trigger: false })),
        ];
        for (const it of items) {
            if (asked.has(`${w.name}|${it.id}`.toLowerCase())) { continue; }
            const words = `${it.title} ${it.notes}`.toLowerCase();
            if (components.some(c => words.includes(c))) { continue; }
            if (out.length >= MAX_GAP_QUESTIONS) { rest.push(`${w.name} ${it.id}`); continue; }
            const near = lib.search(`${it.title} ${it.notes}`, { kinds: it.trigger ? ['trigger'] : ['action', 'connectorOperation'], limit: 2, profile: w.profile ?? analysis.profile })
                .filter(r => r.score >= 6).map(r => r.entry.id);
            out.push({
                id: nextId(),
                severity: 'MAJOR',
                kind: 'gap',
                workflow: w.name,
                step: it.id,
                question: `No catalog building block was found for ${w.name} ${it.id === 'TRIGGER' ? 'trigger' : `step ${it.id}`} "${it.title}". How should it be built — which connector and operation, a child workflow, or a generic action (HTTP, Compose)?`,
                ...(it.lldRef ? { lldRef: it.lldRef } : {}),
                proposedDefault: near.length ? `Closest catalog entries: ${near.join(', ')} — otherwise a generic action with <TODO> values` : 'A generic action with <TODO> values, flagged as not grounded in the catalog',
            });
        }
    }
    if (rest.length) {
        out.push({ id: nextId(), severity: 'MINOR', kind: 'gap', question: `${rest.length} more step(s) have no catalog building block: ${rest.slice(0, 12).join(', ')}${rest.length > 12 ? ', …' : ''}. They are built with generic actions and flagged for review unless you say otherwise.` });
    }
    return out;
}
