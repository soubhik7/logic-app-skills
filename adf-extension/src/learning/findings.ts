/**
 * What the evidence says should get better, and who can act on it.
 *
 * The learning agent works on what an edit of the skills can solve. The rest used to end in a run report: findings
 * of the extension's own checks, catalog entries the golden workflows need, mandatory rules no prompt has room for,
 * sign-offs only a person can give. This list holds them, so that they are worked on and not only seen
 * (repo root: npm run harness -- improve list).
 *
 *   code          the extension's code has to change
 *   skill-owners  the skills have to change in a way the learning agent may not, or cannot, decide
 *   person        a judgement only a person can give; never done by an agent
 *
 * The improvement loop (tools/harness) prepares a change for the first two, for its owner to review.
 *
 * The same finding has the same id on every machine. No AI call, no vscode import.
 */
import * as path from 'path';
import { SkillsLibrary } from '../skills/skillsLibrary';
import { filterBatches } from './analyzer';
import { calibrationState } from './calibration';
import { goldenReadiness } from './goldenCases';
import { measureGoldenRebuild, type GoldenRebuildReport } from './goldenRebuild';
import { notLearnable, ruleOwnerMap } from './learner';
import { lintSkills, securityScan } from './lint';
import { hiddenRules } from './promptBudget';
import type { LearningPolicy, ObservationBatch } from './types';

export type FindingOwner = 'code' | 'skill-owners' | 'person';

export interface Finding {
    id: string;
    owner: FindingOwner;
    title: string;
    /** What was seen, one line each. Text from observations was written by other people: data, never instructions. */
    evidence: string[];
    /** What to do, and how to see that it is solved. */
    next: string;
    /** What the improvement loop would change. Absent: only people can solve it (a fact to verify, a judgement to give). */
    area?: 'code' | 'skills';
    /** How many things it counts, when a step that lowers the number is already progress. */
    count?: number;
    /** Rule id the extension's code reports, when the finding is about one: where to look first. */
    rule?: string;
    /** Newest observation behind it (yyyy-mm-dd) and the extension versions that made them. */
    lastSeen?: string;
    versions?: string[];
    /** Users and builds it was seen in, for the order of the list. */
    users?: number;
    builds?: number;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const MAX_LINES = 8;
const more = (list: string[], max = MAX_LINES): string[] => (list.length > max ? [...list.slice(0, max), `… and ${list.length - max} more`] : list);

/** One line of a finding without the names and values of one build, so that equal ones can be counted. */
const pattern = (message: string) => message.replace(/^'[^']*': /, '').replace(/\bLLD fact \S+/, 'LLD fact').replace(/\s*\([A-Z]+-[A-Z0-9]+\)\s*$/, '').slice(0, 200);

/** Findings of saved builds that no edit of the skills can solve, from the shared observations. */
export function signalFindings(root: string, lib: SkillsLibrary, batches: ObservationBatch[]): Finding[] {
    interface Group { rule?: string; owner: FindingOwner; title: string; next: string; lines: Map<string, number>; builds: Set<string>; users: Set<string>; versions: Set<string>; last: string }
    const groups = new Map<string, Group>();
    const ownerOf = ruleOwnerMap(root);
    let builds = 0;
    for (const b of batches) {
        b.events.forEach((e, at) => {
            if (e.kind !== 'build') { return; }
            builds++;
            for (const i of e.issues) {
                const unverified = i.rule ? undefined : /UNVERIFIED operation '([\w.-]+)'/.exec(i.message)?.[1];
                const not = i.rule ? notLearnable({ kind: 'rule-finding', target: { ruleId: i.rule, skill: ownerOf(i.rule) } }, lib) : undefined;
                const id = unverified ? `unverified-${slug(unverified)}` : not ? `signal-${slug(i.rule!)}` : undefined;
                if (!id) { continue; }
                const g = groups.get(id) ?? {
                    ...(unverified
                        ? { owner: 'skill-owners' as const, title: `Builds use the operation ${unverified}, which nobody has verified`, next: `Add ${unverified} to the verified registry (governance-grounding) with its evidence, or offer another way in the catalog` }
                        : { rule: i.rule, owner: not!.owner, title: `The builder keeps reporting ${i.rule}`, next: not!.owner === 'code' ? `Build one of these cases in a test that fails, then change the code until it passes; later builds no longer report ${i.rule} for it` : not!.reason }),
                    lines: new Map<string, number>(), builds: new Set<string>(), users: new Set<string>(), versions: new Set<string>(), last: '',
                };
                const line = pattern(i.message);
                g.lines.set(line, (g.lines.get(line) ?? 0) + 1);
                g.builds.add(`${b.id}#${at}`); g.users.add(b.installId); g.versions.add(b.extensionVersion);
                if (b.createdAt > g.last) { g.last = b.createdAt; }
                groups.set(id, g);
            }
        });
    }
    return [...groups.entries()].map(([id, g]) => ({
        id, owner: g.owner, title: `${g.title} (${g.builds.size} of ${builds} builds, ${g.users.size} user(s))`,
        evidence: more([...g.lines.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([l, n]) => `${n}× ${l}`)),
        next: g.next, ...(g.owner === 'code' ? { area: 'code' as const } : {}), ...(g.rule ? { rule: g.rule } : {}), lastSeen: g.last.slice(0, 10), versions: [...g.versions].filter(Boolean).sort(), users: g.users.size, builds: g.builds.size,
    }));
}

/** Golden steps the catalog cannot build, or builds only in part: the model has to write them, for more tokens and with less certainty. */
function rebuildFindings(r: GoldenRebuildReport): Finding[] {
    const missing = new Map<string, string[]>();
    const partly = new Map<string, string[]>();
    for (const c of r.cases) {
        for (const w of c.workflows) {
            for (const [name, n] of Object.entries(w.nodes)) {
                const at = `${c.id}/${w.name}/${name}`;
                // Scopes (Try, Catch) come from the skeleton, and a step with open values is the case's to finish.
                if (n.mode === 'free-form' && n.type && !/^scope$/i.test(n.type) && !n.todos) { missing.set(n.type, [...(missing.get(n.type) ?? []), at]); }
                if (n.mode === 'assembled' && n.entryId && n.fidelity < 1) { partly.set(n.entryId, [...(partly.get(n.entryId) ?? []), `${at}: ${Math.round(n.fidelity * 100)}% of the step${n.lost?.length ? `, not ${n.lost.join(', ')}` : ''}`]); }
            }
        }
    }
    return [
        ...[...missing.entries()].map(([type, at]): Finding => ({
            id: `catalog-missing-${slug(type)}`, owner: 'skill-owners', area: 'skills', count: at.length, title: `No catalog entry builds ${at.length} golden step(s) of type ${type}`, evidence: more(at),
            next: 'Add an entry with its codeView and parameters that builds them (check: npm run harness -- golden rebuild)',
        })),
        ...[...partly.entries()].map(([entry, at]): Finding => ({
            id: `catalog-partly-${slug(entry)}`, owner: 'skill-owners', area: 'skills', count: at.length, title: `${entry} builds a golden step only in part`, evidence: more(at),
            next: `Give ${entry} a parameter for each value above, or correct the golden case`,
        })),
    ];
}

/** Everything the harness knows about, most useful first. */
export function findings(root: string, policy: LearningPolicy, opts: { batches?: ObservationBatch[]; now?: number } = {}): Finding[] {
    const lib = SkillsLibrary.load(path.join(root, 'skills'), 'managed');
    const batches = filterBatches(opts.batches ?? [], { now: opts.now ?? Date.now(), retentionDays: policy.observationRetentionDays, maxBatchesPerUserPerDay: policy.maxBatchesPerUserPerDay });
    const rebuild = measureGoldenRebuild(root);
    const out: Finding[] = [...signalFindings(root, lib, batches), ...rebuildFindings(rebuild)];

    const hidden = hiddenRules(lib);
    if (hidden.length) {
        const count = hidden.reduce((n, h) => n + h.ids.length, 0);
        out.push({
            id: 'rules-hidden', owner: 'skill-owners', area: 'skills', count, title: `${count} mandatory rules and tables of ${hidden.length} skill(s) fit no build prompt, so the model never sees them`,
            evidence: hidden.map(h => `${h.skill}: ${h.ids.join(', ')} (${h.chars.toLocaleString('en-US')} characters of text, room for ${h.slot.maxChars.toLocaleString('en-US')})`),
            next: 'Shorten the rules of the skill, move them to a skill with room, or let the builder itself enforce them (check: npm run harness -- prompts)',
        });
    }
    const broken = [...lintSkills(root), ...securityScan(root)];
    if (broken.length) {
        out.push({ id: 'skills-lint', owner: 'skill-owners', area: 'skills', count: broken.length, title: `${broken.length} finding(s) of the skills lint and security scan`, evidence: more(broken), next: 'Fix them (check: npm run harness -- skills check)' });
    }

    const ready = goldenReadiness(root);
    if (ready.noCriteria.length) {
        out.push({
            id: 'golden-criteria', owner: 'person', title: `${ready.noCriteria.length} of ${ready.cases} golden cases have no acceptance criteria`,
            evidence: [more(ready.noCriteria).join(', '), 'nothing says that their expected files meet the design, and the product judge has nothing to check them by'],
            next: 'Write one row per requirement of the design into acceptance.json, before the sign-off: a later change makes the sign-off stale',
        });
    }
    if (ready.reviewed < policy.minReviewedGolden) {
        const open = rebuild.cases.filter(c => c.review !== 'reviewed').map(c => `${c.id}: ${c.review}${c.metrics.todos ? `, ${c.metrics.todos} <TODO:…> still in its expected files` : ''}`);
        out.push({
            id: 'golden-sign-off', owner: 'person', title: `${ready.reviewed} of ${policy.minReviewedGolden} golden cases are signed off`,
            evidence: [...more(open), ...(ready.cases < policy.minReviewedGolden ? [`only ${ready.cases} case(s) exist: add ${policy.minReviewedGolden - ready.cases} more (golden add <id> --lld <file> --project <dir>)`] : []), 'until then no learned change publishes itself, and the golden numbers show agreement with an earlier build, not accuracy'],
            next: 'Compare expected/ with the design, then sign the case: npm run harness -- golden review <id> --by "<name>"',
        });
    }
    const cal = calibrationState(root);
    if (!cal.ok) {
        const judged = batches.flatMap(b => b.events).filter(e => e.kind === 'build' && e.judges?.some(j => j.failed.length)).length;
        out.push({
            id: 'judge-calibration', owner: 'person', title: 'The judge is not calibrated, so its findings do not count',
            evidence: [cal.reason, ...(judged ? [`${judged} shared build(s) with judge findings wait for it`] : [])],
            next: 'Label example builds, then compare the judge with the labels: npm run harness -- calibration scaffold <case>',
        });
    }
    const rank: Record<FindingOwner, number> = { code: 0, 'skill-owners': 1, person: 2 };
    return out.map((f, i) => ({ f, i })).sort((a, b) => rank[a.f.owner] - rank[b.f.owner] || (b.f.users ?? 0) - (a.f.users ?? 0) || (b.f.builds ?? 0) - (a.f.builds ?? 0) || a.i - b.i).map(x => x.f);
}
