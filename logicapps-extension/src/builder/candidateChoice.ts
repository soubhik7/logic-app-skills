/**
 * Choosing between an outline step's catalog candidates in code (logicAppBuilder.build.chooseEntryByRule).
 *
 * The analysis often names several catalog entries for a step. This decides between them only when the
 * evidence clearly points to one; otherwise the AI decides, as before:
 *
 *   1. Fact parameters: the step's verified LLD facts name parameters (entityName, folderPath …). When
 *      exactly one candidate has all of them, that is the one.
 *   2. Distinctive words: the words of each candidate — its title, summary, tags and id, and the rows of
 *      the skills' decision tables that name it (e.g. TRG-DT-choose "Fan-out to many consumers" →
 *      trigger.serviceBus.topic.peekLock) — minus the words the other candidates share. When the step's
 *      title, notes and fact keys hold such words of exactly one candidate and none of any other, that one.
 *
 * When both rules decide and disagree, nothing is decided. Only triggers, actions and connector
 * operations are chosen between: a pattern needs the AI's reading of the LLD. Pure (no vscode import).
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type { LldFact } from '../shared/types';

export interface CandidateChoice {
    id: string;
    /** Why, for the rationale and the output channel. */
    reason: string;
}

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'per', 'run', 'runs', 'one', 'each', 'when', 'then', 'that', 'this', 'are', 'its', 'via', 'use', 'used', 'using', 'new', 'step', 'action', 'trigger', 'operation', 'connector', 'azure', 'logic', 'app', 'apps', 'built', 'builtin', 'in-app', 'default', 'profile', 'verified', 'all', 'any', 'not', 'only', 'more', 'than', 'out', 'off', 'get', 'set', 'has', 'have', 'will', 'shall', 'must', 'should', 'after', 'before', 'about']);

/** Lower-case word stems (simple plural stripping), camelCase and dotted ids split. */
export function words(text: string): Set<string> {
    const out = new Set<string>();
    const split = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/);
    for (let w of split) {
        if (w.length < 3 || /^\d+$/.test(w)) { continue; }
        if (w.endsWith('ies') && w.length > 4) { w = `${w.slice(0, -3)}y`; }
        else if (/(ch|sh|x|ss)es$/.test(w)) { w = w.slice(0, -2); }
        else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) { w = w.slice(0, -1); }
        if (!STOP.has(w)) { out.add(w); }
    }
    return out;
}

/** Decision-table rows (all skills) that name an entry id in one of their cells: the other cells' text. */
function tableText(lib: SkillsLibrary, id: string): string {
    const parts: string[] = [];
    for (const name of lib.skillNames()) {
        for (const dt of lib.getSkill(name)?.decisionTables ?? []) {
            for (const row of dt.rows ?? []) {
                const cells = Object.values(row).map(v => (typeof v === 'string' ? v : JSON.stringify(v)));
                if (cells.some(c => c.trim() === id)) { parts.push(cells.filter(c => c.trim() !== id).join(' ')); }
            }
        }
    }
    return parts.join(' ');
}

export interface ChoiceInput {
    lib: SkillsLibrary;
    candidates: string[];
    /** The step's title and notes. */
    text: string;
    /** Verified facts of this step. */
    facts: LldFact[];
}

export function chooseCandidate(p: ChoiceInput): CandidateChoice | undefined {
    const ids = [...new Set(p.candidates)];
    if (ids.length < 2) { return undefined; }
    const entries = ids.map(id => p.lib.getEntry(id));
    if (entries.some(e => !e || !['trigger', 'action', 'connectorOperation'].includes(e.kind))) { return undefined; }

    // 1. Fact parameters.
    let byFacts: CandidateChoice | undefined;
    const params = [...new Set(p.facts.filter(f => f.verified && f.param).map(f => f.param!.toLowerCase()))];
    if (params.length) {
        const fits = entries.filter(e => {
            const names = new Set((Array.isArray(e!.parameters) ? e!.parameters : []).map(x => String(x.name ?? '').toLowerCase()));
            return params.every(n => names.has(n));
        });
        if (fits.length === 1) { byFacts = { id: fits[0]!.id, reason: `only ${fits[0]!.id} has the parameters the LLD facts give (${params.join(', ')})` }; }
    }

    // 2. Distinctive words.
    let byWords: CandidateChoice | undefined;
    const vocab = entries.map(e => words([e!.title ?? '', e!.summary ?? '', ...(Array.isArray(e!.tags) ? e!.tags : []), e!.id, tableText(p.lib, e!.id)].join(' ')));
    const stepWords = words(`${p.text} ${p.facts.map(f => f.key).join(' ')}`);
    const hits = vocab.map((v, i) => {
        const others = new Set(vocab.flatMap((o, k) => (k === i ? [] : [...o])));
        return [...v].filter(w => !others.has(w) && stepWords.has(w));
    });
    const scored = hits.map((h, i) => ({ i, h })).filter(x => x.h.length > 0);
    if (scored.length === 1) {
        const e = entries[scored[0].i]!;
        byWords = { id: e.id, reason: `the step says "${scored[0].h.slice(0, 3).join('", "')}", which only ${e.id} is about` };
    }

    if (byFacts && byWords && byFacts.id !== byWords.id) { return undefined; }
    if (byFacts && byWords) { return { id: byFacts.id, reason: `${byFacts.reason}; and ${byWords.reason}` }; }
    return byFacts ?? byWords;
}
