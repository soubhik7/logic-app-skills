/**
 * Model capability tiers (M-1). The same prompt gives different accuracy on different models; the tier
 * decides how much help the prompt and the host give instead of trusting the model alike:
 *
 *   strong   — large reasoning / flagship models: slim prompt for plain steps, one repair call per step.
 *   standard — everyday models: same as strong.
 *   lean     — small / "mini" / "flash-lite" / low-parameter models: always the full prompt (catalog id
 *              list and every rule stay in), more repair calls, and a hint to the engineer.
 *
 * Judged from the model id / family only (no network). Unknown models are "standard". Pure.
 */
export type ModelTier = 'strong' | 'standard' | 'lean';

const LEAN = /\b(mini|nano|micro|lite|haiku|small|tiny)\b|[-_ ](mini|nano|micro|lite|haiku|small|tiny)(?![a-z])|(?:^|[^0-9])(1|2|3|7|8)b(?![a-z0-9])|phi-?[0-9]|flash-?8b/i;
const STRONG = /opus|sonnet|gpt-?5|gpt-?4\.1(?!-(?:mini|nano))|gpt-?4o(?!-mini)|(?:^|[^a-z])o[134](?![a-z0-9])|gemini-?(?:[2-9](?:\.[0-9])?-?)?pro|gemini-?3|claude-?(?:4|5)|llama-?3\.[1-9]-?(?:70|405)b|mistral-large|granite-?(?:3\.[0-9]-)?(?:34b|large)|deepseek-?r1/i;

export function modelTier(modelId: string, family = ''): ModelTier {
    const key = `${modelId} ${family}`.toLowerCase();
    if (LEAN.test(key)) { return 'lean'; }
    if (STRONG.test(key)) { return 'strong'; }
    return 'standard';
}

const RANK: Record<ModelTier, number> = { strong: 0, standard: 1, lean: 2 };

/** Lower is better (for choosing a default model). */
export const tierRank = (t: ModelTier): number => RANK[t];

/** How the tier changes what the host does. */
export interface TierPolicy {
    /** Slim prompt for plain steps allowed. */
    slim: boolean;
    /** Repair calls per recommendation request. */
    repairCalls: number;
    /** Shown to the engineer (output channel / Test connection), undefined = nothing to say. */
    hint?: string;
}

export function tierPolicy(t: ModelTier): TierPolicy {
    switch (t) {
        case 'strong': return { slim: true, repairCalls: 2 };
        case 'standard': return { slim: true, repairCalls: 2 };
        case 'lean': return { slim: false, repairCalls: 3, hint: 'This looks like a small model: it gets the full prompt on every step and more automatic corrections, but its triggers and actions need a closer review — a larger model is more accurate.' };
    }
}

/** The conformance probe (M-2): a tiny request whose answer must be exactly this JSON. */
export const PROBE_PROMPT = `Return ONLY this JSON object, with the values computed, no prose, no code fences:
{"sum": <7 plus 5>, "id": "<the catalog id 'action.compose' in upper case>", "todo": "<TODO:endpoint>", "list": [<the numbers 3, 2, 1 in ascending order>]}`;

export interface ProbeResult { passed: number; total: number; notes: string[] }

/** How many of the probe's four checks an answer passes: JSON only, arithmetic, instruction following, a literal kept. */
export function scoreProbe(answer: string): ProbeResult {
    const notes: string[] = [];
    let passed = 0;
    const total = 4;
    const t = answer.trim();
    let o: any;
    if (/^\{[\s\S]*\}$/.test(t)) { try { o = JSON.parse(t); passed++; } catch { notes.push('the answer is not valid JSON'); } }
    else { notes.push('the answer has text or code fences around the JSON'); try { o = JSON.parse(t.replace(/^```(?:json)?|```$/gim, '').trim()); } catch { /* not recoverable */ } }
    if (o && o.sum === 12) { passed++; } else { notes.push('wrong arithmetic'); }
    if (o && o.id === 'ACTION.COMPOSE') { passed++; } else { notes.push('did not follow the instruction literally'); }
    if (o && o.todo === '<TODO:endpoint>' && JSON.stringify(o.list) === '[1,2,3]') { passed++; } else { notes.push('changed a literal value or the order'); }
    return { passed, total, notes };
}

/** The line shown after Test connection. */
export function probeSummary(tier: ModelTier, r: ProbeResult | undefined): string {
    const base = `Model class: ${tier}.`;
    if (!r) { return base; }
    const result = r.passed === r.total ? 'Format check passed.' : `Format check ${r.passed}/${r.total} (${r.notes.join('; ')}).`;
    const hint = tierPolicy(tier).hint;
    return `${base} ${result}${hint ? ` ${hint}` : r.passed < r.total ? ' Expect to review its triggers and actions closely, or choose a larger model.' : ''}`;
}
