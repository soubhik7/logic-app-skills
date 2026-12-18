/**
 * Deterministic analysis of shared observations → clusters of repeated signals.
 * No model is involved here: what counts as "the skills are wrong" is decided by counting what
 * many different users did, never by one user's say-so.
 *
 *   catalog-drift    users keep changing the same field of a catalog shape to the same value
 *   catalog-rejected users keep skipping a recommended entry or taking another one instead
 *   catalog-gap      users accept the same uncatalogued shape (type + operationId)
 *   grounding        the model keeps producing something that differs from the catalog shape
 *   rule-finding     the same validator finding keeps appearing in saved workflows
 *   judge-finding    the same judge criterion keeps failing
 *   regression       outcomes on a learned change got worse after its release (rollback)
 */
import type { Cluster, ClusterEvidence, DecisionEvent, ObservationBatch, ReleaseRecord } from './types';

export interface BatchFilterOptions { now: number; retentionDays: number; maxBatchesPerUserPerDay: number }

const DRIFT_MIN_RATE = 0.25;
const REJECT_MIN_RATE = 0.5;
const REGRESSION_DELTA = 0.1;
const REGRESSION_MIN_BAD = 0.5;
const MAX_EVIDENCE = 12;

/** Judge criterion → skill that owns the guidance (quality-judging rubric ids). */
export const CRITERION_SKILL: Record<string, string> = {
    ERR: 'logicapps-error-handling', 'REL-01': 'logicapps-error-handling', 'REL-02': 'logicapps-error-handling',
    IDEM: 'logicapps-error-handling', 'REL-03': 'logicapps-error-handling',
    SEC: 'logicapps-settings-connections', 'SEC-01': 'logicapps-settings-connections', 'SEC-02': 'apim-policies',
    OBS: 'standards-logging', 'OBS-01': 'standards-logging',
    PERF: 'quality-performance-limits', 'PERF-01': 'quality-performance-limits', 'PERF-02': 'quality-performance-limits',
    NAME: 'standards-project', MAINT: 'standards-shared-assets', 'COST-01': 'quality-performance-limits',
};

export function compareVersions(a: string, b: string): number {
    const pa = a.split(/[.-]/).map(x => Number(x) || 0);
    const pb = b.split(/[.-]/).map(x => Number(x) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d) { return d; }
    }
    return 0;
}

const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const strs = (v: unknown, n = 30) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, n).map(x => x.slice(0, 400)) : []);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const OUTCOMES = new Set(['accepted', 'alternative', 'edited', 'skipped', 'refined', 'removed']);

/**
 * Observation batches come from every client and are untrusted: anything malformed is dropped
 * field by field so one bad (or hostile) file can never break a learning run.
 */
export function cleanBatch(raw: unknown): ObservationBatch | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const b = raw as Record<string, unknown>;
    if (b.schemaVersion !== 1 || typeof b.installId !== 'string' || !/^[\w.-]{4,80}$/.test(b.installId) || typeof b.createdAt !== 'string' || Number.isNaN(Date.parse(b.createdAt)) || !Array.isArray(b.events)) { return undefined; }
    const events: ObservationBatch['events'] = [];
    for (const x of b.events.slice(0, 500)) {
        if (!x || typeof x !== 'object') { continue; }
        const e = x as Record<string, unknown>;
        if (e.kind === 'decision' && typeof e.outcome === 'string' && OUTCOMES.has(e.outcome)) {
            const edits = Array.isArray(e.edits) ? e.edits.filter(d => d && typeof d === 'object' && typeof (d as Record<string, unknown>).path === 'string' && ['added', 'changed', 'removed'].includes(String((d as Record<string, unknown>).change))).slice(0, 30)
                .map(d => ({ path: String((d as Record<string, unknown>).path).slice(0, 200), change: (d as Record<string, unknown>).change as 'added' | 'changed' | 'removed', value: (d as Record<string, unknown>).value })) : undefined;
            events.push({
                kind: 'decision', at: num(e.at), outcome: e.outcome as DecisionEvent['outcome'], stepKind: e.stepKind === 'trigger' ? 'trigger' : 'action',
                catalogId: str(e.catalogId, 120), primaryCatalogId: str(e.primaryCatalogId, 120), tier: str(e.tier, 40), type: str(e.type, 80), operationId: str(e.operationId, 120),
                skillRules: strs(e.skillRules), warnings: strs(e.warnings, 10), edits: edits && edits.length ? edits : undefined,
                acceptedShape: e.acceptedShape && typeof e.acceptedShape === 'object' ? e.acceptedShape : undefined, note: str(e.note, 500), title: str(e.title, 160),
            });
        } else if (e.kind === 'build') {
            const issues = Array.isArray(e.issues) ? e.issues.filter(i => i && typeof i === 'object').slice(0, 60).map(i => { const o = i as Record<string, unknown>; return { severity: str(o.severity, 20) ?? 'info', rule: str(o.rule, 60), message: str(o.message, 300) ?? '' }; }) : [];
            const judges = Array.isArray(e.judges) ? e.judges.filter(j => j && typeof j === 'object').slice(0, 4).map(j => { const o = j as Record<string, unknown>; return { judge: str(o.judge, 20) ?? '', verdict: str(o.verdict, 20) ?? '', failed: strs(o.failed, 40) }; }) : undefined;
            events.push({ kind: 'build', at: num(e.at), steps: num(e.steps), edited: num(e.edited), ungrounded: num(e.ungrounded), todos: num(e.todos), issues, judges });
        } else if (e.kind === 'gap' && typeof e.query === 'string') {
            events.push({ kind: 'gap', at: num(e.at), query: e.query.slice(0, 200) });
        }
    }
    return {
        schemaVersion: 1, id: str(b.id, 80) ?? 'unknown', installId: b.installId, extensionVersion: str(b.extensionVersion, 40) ?? '', skillsVersion: str(b.skillsVersion, 40) ?? '0.0.0',
        skillsTreeHash: str(b.skillsTreeHash, 80), provider: str(b.provider, 40) ?? '', model: str(b.model, 120) ?? '', profile: str(b.profile, 4), createdAt: b.createdAt, events,
    };
}

/** Drops batches outside the retention window and caps each installation's batches per day. */
export function filterBatches(batches: ObservationBatch[], opts: BatchFilterOptions): ObservationBatch[] {
    const cutoff = opts.now - opts.retentionDays * 86_400_000;
    const perDay = new Map<string, number>();
    return batches.map(cleanBatch).filter((b): b is ObservationBatch => !!b)
        .filter(b => Date.parse(b.createdAt) >= cutoff)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .filter(b => {
            const k = `${b.installId}|${b.createdAt.slice(0, 10)}`;
            const n = (perDay.get(k) ?? 0) + 1;
            perDay.set(k, n);
            return n <= opts.maxBatchesPerUserPerDay;
        });
}

export interface AnalyzeContext {
    /** Current value of a catalog entry field ('' path = entry exists?). */
    catalogValue: (id: string, path: string) => unknown;
    catalogHas: (id: string) => boolean;
    /** Skill that owns a rule id (by prefix). */
    ruleOwner: (ruleId: string) => string | undefined;
    releases: ReleaseRecord[];
}

type Ev<T> = { b: ObservationBatch; e: T };

function decisions(batches: ObservationBatch[]): Array<Ev<DecisionEvent>> {
    return batches.flatMap(b => b.events.filter((e): e is DecisionEvent => e.kind === 'decision').map(e => ({ b, e })));
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

function evidence(items: Array<{ b: ObservationBatch; at: number; summary: string; detail?: unknown }>): ClusterEvidence[] {
    return items.slice(-MAX_EVIDENCE).map(x => ({ batchId: x.b.id, installId: x.b.installId, at: x.at, skillsVersion: x.b.skillsVersion, summary: x.summary.slice(0, 300), detail: x.detail }));
}

const users = (items: Array<{ b: ObservationBatch }>) => new Set(items.map(x => x.b.installId)).size;

/** Version since which observations about a target count (the last release that changed it). */
function sinceVersion(releases: ReleaseRecord[], target: string): string | undefined {
    let since: string | undefined;
    for (const r of releases) {
        if (r.targets.includes(target) && (!since || compareVersions(r.version, since) > 0)) { since = r.version; }
    }
    return since;
}

export function analyze(allBatches: ObservationBatch[], ctx: AnalyzeContext): Cluster[] {
    const clusters: Cluster[] = [];
    const decs = decisions(allBatches);
    const fresh = (target: string) => {
        const since = sinceVersion(ctx.releases, target);
        return (x: { b: ObservationBatch }) => !since || compareVersions(x.b.skillsVersion, since) >= 0;
    };

    // Observations per catalog entry (denominator for rates).
    const byEntry = new Map<string, Array<Ev<DecisionEvent>>>();
    for (const d of decs) {
        const id = d.e.primaryCatalogId ?? d.e.catalogId;
        if (!id) { continue; }
        if (!byEntry.has(id)) { byEntry.set(id, []); }
        byEntry.get(id)!.push(d);
    }

    // ── catalog-drift ──
    const drift = new Map<string, Array<Ev<DecisionEvent> & { value: unknown; change: string }>>();
    for (const d of decs) {
        if (d.e.outcome !== 'edited' || !d.e.catalogId || !d.e.edits?.length || !ctx.catalogHas(d.e.catalogId)) { continue; }
        for (const ed of d.e.edits) {
            if (/^(runAfter|name)\b/.test(ed.path)) { continue; }
            const k = `${d.e.catalogId}|${ed.path}`;
            if (!drift.has(k)) { drift.set(k, []); }
            drift.get(k)!.push({ ...d, value: ed.change === 'removed' ? undefined : ed.value, change: ed.change });
        }
    }
    for (const [k, items0] of drift) {
        const [id, p] = k.split('|');
        const items = items0.filter(fresh(id));
        if (!items.length) { continue; }
        const votes = new Map<string, typeof items>();
        for (const it of items) {
            const v = it.change === 'removed' ? '<removed>' : stable(it.value);
            if (!votes.has(v)) { votes.set(v, []); }
            votes.get(v)!.push(it);
        }
        const [top, topItems] = [...votes.entries()].sort((a, b) => b[1].length - a[1].length)[0];
        const consensus = top === '<removed>' ? undefined : topItems[0].value;
        // Already true in the current catalog → nothing to learn.
        const current = ctx.catalogValue(id, p);
        if (top === '<removed>' ? current === undefined : stable(current) === top) { continue; }
        const denom = (byEntry.get(id) ?? []).filter(fresh(id)).length || topItems.length;
        clusters.push({
            key: `catalog-drift:${id}:${p}`,
            kind: 'catalog-drift',
            target: { catalogId: id, path: p },
            title: top === '<removed>' ? `Users remove "${p}" from ${id}` : `Users set "${p}" on ${id}`,
            support: topItems.length,
            distinctUsers: users(topItems),
            rate: topItems.length / denom,
            consensus: top === '<removed>' ? { remove: true } : consensus,
            evidence: evidence(topItems.map(x => ({ b: x.b, at: x.e.at, summary: `${x.change} ${p}${x.e.title ? ` in "${x.e.title}"` : ''}`, detail: x.value }))),
        });
    }

    // ── catalog-rejected ──
    for (const [id, items0] of byEntry) {
        const items = items0.filter(fresh(id));
        const rejected = items.filter(d => d.e.outcome === 'skipped' || (d.e.outcome === 'alternative' && d.e.catalogId !== id) || d.e.outcome === 'removed');
        if (!rejected.length || !ctx.catalogHas(id)) { continue; }
        const alt = new Map<string, number>();
        for (const r of rejected) { if (r.e.outcome === 'alternative' && r.e.catalogId) { alt.set(r.e.catalogId, (alt.get(r.e.catalogId) ?? 0) + 1); } }
        const preferred = [...alt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        clusters.push({
            key: `catalog-rejected:${id}`,
            kind: 'catalog-rejected',
            target: { catalogId: id },
            title: `Users reject ${id}${preferred ? ` (and take ${preferred})` : ''}`,
            support: rejected.length,
            distinctUsers: users(rejected),
            rate: rejected.length / items.length,
            consensus: preferred ? { preferred } : undefined,
            evidence: evidence(rejected.map(x => ({ b: x.b, at: x.e.at, summary: `${x.e.outcome}${x.e.catalogId && x.e.catalogId !== id ? ` → ${x.e.catalogId}` : ''}${x.e.note ? `: ${x.e.note}` : ''}`, detail: x.e.note }))),
        });
    }

    // ── catalog-gap (accepted uncatalogued shapes) ──
    const gaps = new Map<string, Array<Ev<DecisionEvent>>>();
    for (const d of decs) {
        if (d.e.catalogId && ctx.catalogHas(d.e.catalogId)) { continue; }
        if (!['accepted', 'edited', 'alternative'].includes(d.e.outcome) || !d.e.type) { continue; }
        const k = `${d.e.type}|${d.e.operationId ?? ''}`;
        if (!gaps.has(k)) { gaps.set(k, []); }
        gaps.get(k)!.push(d);
    }
    for (const [k, items] of gaps) {
        const [type, op] = k.split('|');
        const shapes = new Map<string, number>();
        for (const it of items) { if (it.e.acceptedShape) { const s = stable(it.e.acceptedShape); shapes.set(s, (shapes.get(s) ?? 0) + 1); } }
        const top = [...shapes.entries()].sort((a, b) => b[1] - a[1])[0];
        clusters.push({
            key: `catalog-gap:${type}:${op || '-'}`,
            kind: 'catalog-gap',
            target: { path: op ? `${type}/${op}` : type },
            title: `Uncatalogued ${type}${op ? ` ${op}` : ''} accepted by users`,
            support: items.length,
            distinctUsers: users(items),
            rate: 1,
            consensus: top ? JSON.parse(top[0]) : undefined,
            evidence: evidence(items.map(x => ({ b: x.b, at: x.e.at, summary: `${x.e.outcome} ${x.e.title ?? type}`, detail: x.e.acceptedShape }))),
        });
    }

    // ── grounding (model output differs from the catalog shape) ──
    const ground = new Map<string, Array<Ev<DecisionEvent> & { w: string }>>();
    for (const d of decs) {
        if (!d.e.catalogId) { continue; }
        for (const w of d.e.warnings) {
            const m = /^(Type|operationId) "[^"]*" differs/.exec(w);
            if (!m) { continue; }
            const k = `${d.e.catalogId}|${w.replace(/"[^"]*"/g, '"…"')}`;
            if (!ground.has(k)) { ground.set(k, []); }
            ground.get(k)!.push({ ...d, w });
        }
    }
    for (const [k, items0] of ground) {
        const [id, norm] = k.split('|');
        const items = items0.filter(fresh(id));
        if (!items.length) { continue; }
        const denom = (byEntry.get(id) ?? []).filter(fresh(id)).length || items.length;
        clusters.push({
            key: `grounding:${id}:${norm.startsWith('Type') ? 'type' : 'operationId'}`,
            kind: 'grounding',
            target: { catalogId: id },
            title: `Recommendations for ${id} keep differing from its catalog ${norm.startsWith('Type') ? 'type' : 'operationId'}`,
            support: items.length,
            distinctUsers: users(items),
            rate: items.length / denom,
            evidence: evidence(items.map(x => ({ b: x.b, at: x.e.at, summary: `${x.w} → user ${x.e.outcome}` }))),
        });
    }

    // ── rule-finding / judge-finding (saved builds) ──
    const findings = new Map<string, Array<{ b: ObservationBatch; at: number; msg: string }>>();
    const judges = new Map<string, Array<{ b: ObservationBatch; at: number; msg: string }>>();
    let builds = 0;
    for (const b of allBatches) {
        for (const e of b.events) {
            if (e.kind !== 'build') { continue; }
            builds++;
            for (const i of e.issues) {
                if (!i.rule || i.severity === 'info') { continue; }
                const k = `${i.rule}|${i.message.replace(/'[^']*'|"[^"]*"/g, "'…'").slice(0, 160)}`;
                if (!findings.has(k)) { findings.set(k, []); }
                findings.get(k)!.push({ b, at: e.at, msg: i.message });
            }
            for (const j of e.judges ?? []) {
                for (const c of j.failed) {
                    const k = `${j.judge}|${c}`;
                    if (!judges.has(k)) { judges.set(k, []); }
                    judges.get(k)!.push({ b, at: e.at, msg: `${j.judge} judge failed ${c}` });
                }
            }
        }
    }
    for (const [k, items] of findings) {
        const [rule, msg] = k.split('|');
        clusters.push({
            key: `rule-finding:${rule}:${msg.slice(0, 60)}`,
            kind: 'rule-finding',
            target: { ruleId: rule, skill: ctx.ruleOwner(rule) },
            title: `Saved workflows keep failing ${rule}: ${msg.slice(0, 100)}`,
            support: items.length,
            distinctUsers: users(items),
            rate: items.length / Math.max(1, builds),
            evidence: evidence(items.map(x => ({ b: x.b, at: x.at, summary: x.msg }))),
        });
    }
    for (const [k, items] of judges) {
        const [judge, crit] = k.split('|');
        clusters.push({
            key: `judge-finding:${judge}:${crit}`,
            kind: 'judge-finding',
            target: { ruleId: crit, skill: CRITERION_SKILL[crit] ?? ctx.ruleOwner(crit) },
            title: `The ${judge} judge keeps failing ${crit}`,
            support: items.length,
            distinctUsers: users(items),
            rate: items.length / Math.max(1, builds),
            evidence: evidence(items.map(x => ({ b: x.b, at: x.at, summary: x.msg }))),
        });
    }

    // ── regression watch on learned releases ──
    for (const r of ctx.releases) {
        if (r.revertOf || !r.targets.length) { continue; }
        const bad = (d: Ev<DecisionEvent>) => ['edited', 'skipped', 'removed', 'alternative'].includes(d.e.outcome);
        const on = (d: Ev<DecisionEvent>) => r.targets.includes(d.e.primaryCatalogId ?? d.e.catalogId ?? '');
        const before = decs.filter(d => on(d) && d.b.skillsVersion === r.parent);
        const after = decs.filter(d => on(d) && compareVersions(d.b.skillsVersion, r.version) >= 0);
        if (!after.length) { continue; }
        const rb = before.length ? before.filter(bad).length / before.length : 0;
        const ra = after.filter(bad).length / after.length;
        // The change was meant to make users stop editing / skipping the target. It regressed when
        // most outcomes after the release are still bad and did not improve on the outcomes before.
        if (ra < REGRESSION_MIN_BAD || ra < rb - REGRESSION_DELTA) { continue; }
        const worse = after.filter(bad);
        clusters.push({
            key: `regression:${r.version}`,
            kind: 'regression',
            target: { release: r.version },
            title: `Outcomes on ${r.targets.join(', ')} got worse after skills ${r.version} (${Math.round(rb * 100)}% → ${Math.round(ra * 100)}% edited/skipped)`,
            support: worse.length,
            distinctUsers: users(worse),
            rate: ra,
            consensus: { before: rb, after: ra },
            evidence: evidence(worse.map(x => ({ b: x.b, at: x.e.at, summary: `${x.e.outcome} ${x.e.catalogId ?? ''}${x.e.note ? `: ${x.e.note}` : ''}` }))),
        });
    }

    return clusters.sort((a, b) => b.support - a.support || a.key.localeCompare(b.key));
}

/** Minimum rate a cluster kind needs before it is worth a proposal. */
export function minRate(kind: Cluster['kind']): number {
    switch (kind) {
        case 'catalog-drift': return DRIFT_MIN_RATE;
        case 'catalog-rejected': return REJECT_MIN_RATE;
        case 'grounding': return DRIFT_MIN_RATE;
        default: return 0;
    }
}
