/**
 * LLD-first skill routing (token saver, approach 3).
 *
 * Reads the LLD once and picks the topic skills the whole build needs — e.g. "Service Bus" and
 * "SFTP" → the connector and connection skills, "for each line" → loops, "watermark" → paging.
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

/** Skills that steer the build of workflow steps (design, platform and quality skills are other phases). */
export function routable(name: string): boolean {
    if (GOVERNANCE_SKILLS.has(name)) { return false; }
    if (['logicapps-catalog', 'logicapps-workflow-new', 'logicapps-troubleshooting', 'logicapps-unit-testing', 'logicapps-workflow-generator'].includes(name)) { return false; }
    return name.startsWith('logicapps-') || name === 'standards-logging' || name === 'standards-logging-datadog';
}

/**
 * Keyword signals in the LLD → skills: the first skill is the specific one (full weight), the rest
 * are companions (half weight). Case-insensitive; each pattern counts at most 5 hits. File names
 * ("map.liquid", "sheet.csv") do not count — `(?<!\.)` — and e-mail addresses / URLs are removed
 * before matching.
 */
const SIGNALS: Array<{ re: RegExp; skills: string[]; label: string }> = [
    { label: 'Service Bus / queues', re: /\bservice ?bus\b|\bpeek[- ]?lock\b|\bdead[- ]?letter\w*|\bqueues?\b|\btopics?\b|\bsubscriptions?\b/gi, skills: ['logicapps-actions-connector', 'logicapps-settings-connections'] },
    { label: 'connectors', re: /\bs?ftp\b|\bblob\b|\bstorage account\b|\bsql\b|\bevent ?hubs?\b|\bcosmos\b|\bsharepoint\b|\boffice ?365\b|\boutlook\b|\bsmtp\b|\bibm mq\b|\bconnectors?\b/gi, skills: ['logicapps-actions-connector', 'logicapps-settings-connections'] },
    { label: 'settings / secrets', re: /\bapp settings?\b|\bkey ?vault\b|\bsecrets?\b|\bconnection strings?\b|\bmanaged identity\b/gi, skills: ['logicapps-settings-connections'] },
    { label: 'HTTP-triggered API', re: /\bhttps? (?:request )?trigger(?:ed)?\b|\brequest trigger\b|\bexpose[sd]? (?:an? )?(?:api|endpoint|operation)\b|\borchestrator\b|\bresponse action\b|\breturns? (?:http )?[2-5]\d\d\b/gi, skills: ['logicapps-http-api'] },
    { label: 'HTTP calls', re: /\brest\b|\bapis?\b|\bendpoints?\b|\bwebhooks?\b|\bstatus codes?\b|\bretry\b|\bretries\b|\bhttp (?:get|post|put|patch|delete)\b|\b(?:get|post|put|patch|delete) \//gi, skills: ['logicapps-actions-builtin'] },
    { label: 'OAuth / tokens', re: /\boauth\b|\baccess tokens?\b|\bbearer\b|\bclient credentials?\b|\btoken endpoint\b/gi, skills: ['logicapps-oauth-token-caching', 'logicapps-actions-builtin'] },
    { label: 'loops', re: /\bfor ?each\b|\bloops?\b|\biterat\w*|\beach (?:item|record|line|row|invoice|order|message|file)\b|\bbatch(?:es)?\b|\buntil\b|\barrays?\b/gi, skills: ['logicapps-loops'] },
    { label: 'conditions', re: /\bconditions?\b|\bswitch\b|\bbranch(?:es)?\b|\bif\b[^.\n]{0,40}\bthen\b|\botherwise\b|\bdepending on\b|\bif (?:invalid|valid|not|the)\b/gi, skills: ['logicapps-conditions'] },
    { label: 'watermark / paging', re: /\bwatermark\b|\bdelta\b|\bincremental\b|\blast (?:run|sync|modified)\b|\bpaging\b|\bpaginat\w*|\bnext ?link\b|\bpage size\b/gi, skills: ['logicapps-watermark-paging'] },
    { label: 'Liquid', re: /(?<!\.)\bliquid\b/gi, skills: ['logicapps-transform-liquid', 'logicapps-transforms'] },
    { label: 'XSLT / XML', re: /(?<!\.)\bxslt\b|\bxml maps?\b|(?<!\.)\bxsd\b/gi, skills: ['logicapps-transform-xslt', 'logicapps-transforms'] },
    { label: 'CSV / flat file', re: /(?<!\.)\bcsv\b|\bflat ?files?\b|\bfixed[- ]width\b|\bdelimited\b/gi, skills: ['logicapps-transform-csv-flatfile', 'logicapps-transforms'] },
    { label: 'EDI / IDoc', re: /(?<!\.)\bedi\b|\bidocs?\b|\bx12\b|\bedifact\b|\bas2\b/gi, skills: ['logicapps-transform-edi-idoc', 'logicapps-transforms'] },
    { label: 'mapping', re: /\bmappings?\b|\btransform\w*|\bmap (?:the|to|from)\b/gi, skills: ['logicapps-transforms'] },
    { label: 'custom code', re: /\bcustom code\b|\binline code\b|\bjavascript\b|\bc#|\bdotnet\b|\bazure functions?\b/gi, skills: ['logicapps-transform-custom-code'] },
    { label: 'logging', re: /\blog(?:s|ging|ger)?\b|\btracking\b|\bcorrelation\b|\baudit\b/gi, skills: ['standards-logging'] },
    { label: 'Datadog', re: /\bdatadog\b/gi, skills: ['standards-logging-datadog', 'standards-logging'] },
    { label: 'Azure DevOps', re: /\bazure devops\b|\bado\b|\bwork items?\b/gi, skills: ['logicapps-ado-connector'] },
    { label: 'child workflows', re: /\bchild workflows?\b|\bshared workflows?\b|\bcall(?:s|ing)? (?:a |the )?workflow\b|\bnested workflows?\b|\bsub[- ]?workflows?\b/gi, skills: ['logicapps-shared-workflow'] },
    { label: 'synchronous proxy', re: /\bsynchronous\b|\bsync proxy\b|\brequest[- ]repl(?:y|ies)\b|\brequest[- ]response\b/gi, skills: ['logicapps-sync-proxy', 'logicapps-http-api'] },
    { label: 'validation', re: /\bschema validation\b|\bvalidat(?:e|ion) (?:the )?(?:payload|schema|message|input|invoice|order)\b|\bjson schema\b/gi, skills: ['logicapps-validate'] },
    { label: 'expressions', re: /\bexpressions?\b|\bformatdatetime\b|\butcnow\b|\bconcat\b|\bcoalesce\b/gi, skills: ['logicapps-expressions'] },
    { label: 'error handling', re: /\berrors?\b|\bexceptions?\b|\bfailures?\b|\bcatch\b|\bterminate\b|\bdead[- ]?letter\w*/gi, skills: ['logicapps-error-handling'] },
    { label: 'built-in actions', re: /\bcompose\b|\bparse (?:the )?(?:message|json|payload|content|body)\b|\bvariables?\b|\brecurrence\b|\bschedule\b/gi, skills: ['logicapps-actions-builtin'] },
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
    // 3. Every new workflow needs its failure path (logicapps-error-handling whenToUse "Any new workflow").
    add('logicapps-error-handling', 4, 'every workflow');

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
