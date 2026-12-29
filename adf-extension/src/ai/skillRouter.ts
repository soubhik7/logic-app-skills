/**
 * LLD-first skill routing (token saver, approach 3).
 *
 * Reads the LLD once and picks the topic skills the whole build needs — e.g. "SFTP" and
 * "Azure SQL" → the data-activity and linked-service skills, "for each table" → loops, "watermark" → incremental load.
 * Two signals are combined:
 *   1. the catalog candidates the LLD analysis mapped to each outline step (their `skills`), and
 *   2. technology / pattern keywords in the LLD text itself.
 * The result is the same for every step of a build, so its rule text sits in the cached prompt
 * prefix; a step whose catalog shapes need another skill still gets it as a per-step extra.
 * Pure — no vscode import.
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type { Analysis } from '../shared/types';

/** Always in the prompt already (governance section) — never routed again. */
export const GOVERNANCE_SKILLS = new Set(['standards-project', 'governance-grounding']);

/** Skills that steer the build of pipeline steps (design, platform and quality skills are other phases). */
export function routable(name: string): boolean {
    if (GOVERNANCE_SKILLS.has(name)) { return false; }
    if (['adf-catalog', 'adf-pipeline-new', 'adf-troubleshooting', 'adf-unit-testing', 'adf-pipeline-generator'].includes(name)) { return false; }
    return name.startsWith('adf-') || name === 'standards-logging';
}

/**
 * Keyword signals in the LLD → skills: the first skill is the specific one (full weight), the rest
 * are companions (half weight). Case-insensitive; each pattern counts at most 5 hits. File names
 * ("map.liquid", "sheet.csv") do not count — `(?<!\.)` — and e-mail addresses / URLs are removed
 * before matching.
 */
const SIGNALS: Array<{ re: RegExp; skills: string[]; label: string }> = [
    { label: 'copy / data stores', re: /\bcopy\b|\bs?ftp\b|\bblob\b|\badls\b|\bdata lake\b|\bstorage account\b|\bsql\b|\bsynapse\b|\bcosmos\b|\bsnowflake\b|\bparquet\b|\bdatasets?\b|\bsource\b|\bsink\b|\bconnectors?\b/gi, skills: ['adf-activities-data', 'adf-linked-services'] },
    { label: 'linked services / secrets', re: /\blinked services?\b|\bkey ?vault\b|\bsecrets?\b|\bconnection strings?\b|\bmanaged identity\b|\bintegration runtime\b|\bself-hosted\b|\bglobal parameters?\b/gi, skills: ['adf-linked-services'] },
    { label: 'external calls', re: /\brest\b|\bapis?\b|\bendpoints?\b|\bwebhooks?\b|\bweb activity\b|\bazure functions?\b|\bstatus codes?\b|\bhttp (?:get|post|put|patch|delete)\b|\b(?:get|post|put|patch|delete) \//gi, skills: ['adf-activities-external'] },
    { label: 'OAuth / tokens', re: /\boauth\b|\baccess tokens?\b|\bbearer\b|\bclient credentials?\b|\btoken endpoint\b/gi, skills: ['adf-activities-external', 'adf-linked-services'] },
    { label: 'loops', re: /\bfor ?each\b|\bloops?\b|\biterat\w*|\beach (?:item|record|line|row|table|file|order|message)\b|\bbatch(?:es)?\b|\buntil\b|\barrays?\b/gi, skills: ['adf-loops'] },
    { label: 'conditions', re: /\bconditions?\b|\bswitch\b|\bbranch(?:es)?\b|\bif\b[^.\n]{0,40}\bthen\b|\botherwise\b|\bdepending on\b|\bif (?:invalid|valid|not|the)\b/gi, skills: ['adf-conditions'] },
    { label: 'incremental load', re: /\bwatermark\b|\bdelta\b|\bincremental\b|\blast (?:run|sync|modified)\b|\bhigh[- ]water\b|\bchange (?:data|tracking)\b|\bpaging\b|\bpaginat\w*|\bnext ?link\b|\bpage size\b/gi, skills: ['adf-incremental-load'] },
    { label: 'data flows / transforms', re: /\bdata ?flows?\b|\bmapping data\b|\btransform\w*|\bderived column\b|\baggregate\b|\bjoins?\b|\bpivot\b|\bflatten\b|\bmappings?\b/gi, skills: ['adf-data-flows'] },
    { label: 'notebooks / compute', re: /\bdatabricks\b|\bnotebooks?\b|\bspark\b|\bstored procedures?\b|\bscript activity\b/gi, skills: ['adf-activities-data', 'adf-activities-external'] },
    { label: 'logging', re: /\blog(?:s|ging|ger)?\b|\btracking\b|\bcorrelation\b|\baudit\b|\brun id\b/gi, skills: ['standards-logging'] },
    { label: 'child pipelines', re: /\bchild pipelines?\b|\bshared pipelines?\b|\bexecute pipeline\b|\bcall(?:s|ing)? (?:a |the )?pipeline\b|\bnested pipelines?\b|\bsub[- ]?pipelines?\b/gi, skills: ['adf-shared-pipeline'] },
    { label: 'validation', re: /\bschema validation\b|\bvalidat(?:e|ion) (?:the )?(?:payload|schema|file|input|data)\b|\bvalidation activity\b|\bfile exists?\b|\bget ?metadata\b/gi, skills: ['adf-validate', 'adf-activities-core'] },
    { label: 'expressions', re: /\bexpressions?\b|\bformatdatetime\b|\butcnow\b|\bconcat\b|\bcoalesce\b|\bdynamic content\b/gi, skills: ['adf-expressions'] },
    { label: 'error handling', re: /\berrors?\b|\bexceptions?\b|\bfailures?\b|\bretry\b|\bretries\b|\bfail activity\b|\bterminate\b|\balert\b/gi, skills: ['adf-error-handling'] },
    { label: 'triggers', re: /\btriggers?\b|\btumbling\b|\bschedule[ds]?\b|\bevent[- ]based\b|\bstorage events?\b|\bcron\b|\bdaily\b|\bhourly\b/gi, skills: ['adf-triggers'] },
    { label: 'core activities', re: /\bset ?variable\b|\bvariables?\b|\blookup\b|\bwait\b|\bfilter\b|\bdelete\b|\bget ?metadata\b/gi, skills: ['adf-activities-core'] },
];

export interface RoutedSkill { name: string; score: number; reasons: string[] }

/** E-mail addresses and URLs carry words ("api", "net") that say nothing about the build. */
function signalText(docsText: string): string {
    return docsText.replace(/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ').replace(/\bhttps?:\/\/\S+/g, ' ');
}

/**
 * Ranks the topic skills for a build from the LLD text and (when present) the analysis outline.
 * Deterministic: the same documents + analysis always give the same list (the cached prefix
 * depends on it).
 */
export function routeSkills(lib: SkillsLibrary, docsText: string, analysis: Analysis | undefined, limit = 6): RoutedSkill[] {
    const score = new Map<string, number>();
    const reasons = new Map<string, string[]>();
    const add = (name: string, n: number, why: string) => {
        if (!routable(name) || !lib.getSkill(name)) { return; }
        score.set(name, (score.get(name) ?? 0) + n);
        const r = reasons.get(name) ?? [];
        if (!r.includes(why)) { r.push(why); }
        reasons.set(name, r);
    };

    // 1. Skills behind the catalog candidates of every outline item: an entry's first skill is its
    //    primary one (3 points), the others 1.5; the best candidate counts fully, alternatives half;
    //    one outline item adds each skill once (its best weight).
    for (const w of analysis?.workflows ?? []) {
        for (const cands of [w.trigger.candidates, ...w.steps.map(s => s.candidates)]) {
            const best = new Map<string, number>();
            cands.forEach((id, ci) => {
                (lib.getEntry(id)?.skills ?? []).forEach((sk, si) => {
                    const wgt = (si === 0 ? 3 : 1.5) * (ci === 0 ? 1 : 0.5);
                    best.set(sk, Math.max(best.get(sk) ?? 0, wgt));
                });
            });
            for (const [sk, wgt] of best) { add(sk, wgt, 'outline steps'); }
        }
    }
    // 2. Keywords in the documents (2 points + ½ per hit for the specific skill, half for companions). With an
    //    outline, a keyword is only a hint for a skill none of the outline's steps uses (the outline is what is
    //    built): those count half, so a word the LLD mentions in passing ("mapping") cannot outrank a skill the
    //    steps need.
    const outlined = new Set(score.keys());
    const hasOutline = outlined.size > 0;
    const text = signalText(docsText);
    for (const sig of SIGNALS) {
        const hits = Math.min(5, text.match(sig.re)?.length ?? 0);
        if (!hits) { continue; }
        sig.skills.forEach((s, i) => add(s, (2 + hits * 0.5) * (i === 0 ? 1 : 0.5) * (hasOutline && !outlined.has(s) ? 0.5 : 1), `LLD: ${sig.label}`));
    }
    // 3. Every new pipeline needs its failure path (adf-error-handling whenToUse "Any new pipeline").
    add('adf-error-handling', 4, 'every pipeline');

    return [...score.entries()]
        .filter(([, s]) => s >= 2)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([name, s]) => ({ name, score: Math.round(s * 10) / 10, reasons: reasons.get(name) ?? [] }));
}

/** Skills of this step's catalog shapes that the routed set does not cover (per-step extras). */
export function stepExtraSkills(lib: SkillsLibrary, candidateIds: string[], routed: string[], limit = 2): string[] {
    return lib.skillsForEntries(candidateIds, 8).filter(s => !routed.includes(s) && !GOVERNANCE_SKILLS.has(s)).slice(0, limit);
}
