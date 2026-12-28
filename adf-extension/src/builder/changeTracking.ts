/**
 * LLD change tracking. The outline keeps a fingerprint of every document section it was made from
 * (a hash of its text and a small similarity sketch). When the documents change, the sections are
 * matched again — by content, heading, section number, then similarity — so it is known which
 * sections changed, were added or removed, and which workflows and outline steps they affect.
 *
 * Nothing is rebuilt or removed automatically: affected steps are marked for review, accepted work
 * is kept, and the engineer chooses a delta update (only the changed sections are read again) or a
 * full new analysis when most of the document changed.
 * Pure logic (no vscode import).
 */
import { createHash } from 'crypto';
import { splitSections, sectionNumbers, type ContextDoc } from '../ai/lldContext';
import type { Analysis, LldChangeView, LldFact, LldFingerprint, OpenQuestion, OutlineStep, OutlineWorkflow, SectionPrint } from '../shared/types';
import { versionFacts } from '../ai/facts';

const SKETCH = 24;
/** Above this share of changed sections (or changed characters) a full analysis is suggested. */
const FULL_RATIO = 0.4;
const FULL_CHARS = 30_000;
const SIMILAR = 0.5;

/** Placeholders are renumbered when privacy settings change; they must not count as an edit. */
const PLACEHOLDER = /\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):[A-Z][A-Z0-9-]*?-\d{2,}\]/g;

function normalizeBody(text: string): string {
    const body = text.split('\n').slice(1).join('\n');
    return body.replace(PLACEHOLDER, '[P]').toLowerCase().replace(/\s+/g, ' ').trim();
}

function headingNumbers(path: string): string[] {
    return path.split(' › ').map(p => /^\s*(?:section\s+)?(\d+(?:\.\d+)*)\.?(?:\s|$)/i.exec(p)?.[1]).filter((x): x is string => !!x);
}

function hash32(s: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
}

function sketchOf(norm: string): number[] {
    const words = norm.split(' ').filter(Boolean);
    const set = new Set<number>();
    for (let i = 0; i + 2 < words.length; i++) { set.add(hash32(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)); }
    if (!set.size && words.length) { set.add(hash32(words.join(' '))); }
    return [...set].sort((a, b) => a - b).slice(0, SKETCH);
}

/** Estimated Jaccard similarity of two bottom-k sketches. */
export function similarity(a: number[] = [], b: number[] = []): number {
    if (!a.length || !b.length) { return 0; }
    const union = [...new Set([...a, ...b])].sort((x, y) => x - y).slice(0, SKETCH);
    const sa = new Set(a);
    const sb = new Set(b);
    const both = union.filter(x => sa.has(x) && sb.has(x)).length;
    return both / union.length;
}

/** The fingerprint of the documents (every heading section, unchunked). */
export function fingerprintDocs(docs: ContextDoc[], at = Date.now()): LldFingerprint {
    const sections: SectionPrint[] = [];
    for (const s of splitSections(docs, Number.MAX_SAFE_INTEGER)) {
        const norm = normalizeBody(s.text);
        sections.push({
            doc: s.doc, path: s.path, numbers: headingNumbers(s.path),
            hash: createHash('sha256').update(norm).digest('hex').slice(0, 24),
            chars: s.text.length,
            sketch: sketchOf(norm),
        });
    }
    return { at, sections };
}

export interface SectionChange { path: string; doc: string; change: 'changed' | 'added' | 'removed'; numbers: string[]; chars: number }

/** Matches the sections of two fingerprints and lists what changed. */
export function diffFingerprints(before: LldFingerprint, after: LldFingerprint): SectionChange[] {
    const oldLeft = new Set(before.sections.map((_, i) => i));
    const newLeft = new Set(after.sections.map((_, i) => i));
    const out: SectionChange[] = [];
    const pair = (oi: number, ni: number, changed: boolean) => {
        oldLeft.delete(oi);
        newLeft.delete(ni);
        if (changed) { const n = after.sections[ni]; out.push({ path: n.path, doc: n.doc, change: 'changed', numbers: [...new Set([...before.sections[oi].numbers, ...n.numbers])], chars: n.chars }); }
    };
    const pass = (match: (o: SectionPrint, n: SectionPrint) => boolean, changed: (o: SectionPrint, n: SectionPrint) => boolean) => {
        for (const oi of [...oldLeft]) {
            const o = before.sections[oi];
            const cands = [...newLeft].filter(ni => match(o, after.sections[ni]));
            if (!cands.length) { continue; }
            const ni = cands.find(x => after.sections[x].doc === o.doc) ?? cands[0];
            pair(oi, ni, changed(o, after.sections[ni]));
        }
    };
    // 1. Same text (moved, renamed or renumbered sections are not changes).
    pass((o, n) => o.hash === n.hash, () => false);
    // 2. Same heading, 3. same section number, 4. similar text: edited sections.
    pass((o, n) => o.path === n.path, () => true);
    pass((o, n) => o.numbers.length > 0 && o.numbers[o.numbers.length - 1] === n.numbers[n.numbers.length - 1], () => true);
    pass((o, n) => similarity(o.sketch, n.sketch) >= SIMILAR, () => true);
    for (const oi of oldLeft) { const o = before.sections[oi]; out.push({ path: o.path, doc: o.doc, change: 'removed', numbers: o.numbers, chars: o.chars }); }
    for (const ni of newLeft) { const n = after.sections[ni]; out.push({ path: n.path, doc: n.doc, change: 'added', numbers: n.numbers, chars: n.chars }); }
    return out;
}

const normRef = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();

/** True when an LLD reference ("Section 4 step 2", "4.2 Mapping") points at a changed section. */
export function refHits(ref: string | undefined, changes: SectionChange[]): boolean {
    if (!ref) { return false; }
    const nums = sectionNumbers(ref);
    const text = normRef(ref);
    return changes.some(c => {
        if (c.change === 'added') { return false; }
        if (nums.length && c.numbers.some(n => nums.includes(n))) { return true; }
        const title = normRef(c.path.split(' › ').pop() ?? '').replace(/^\d+(\.\d+)*\s*/, '');
        return title.length >= 6 && text.includes(title);
    });
}

/** What a set of section changes means for the outline (workflows, trigger, steps that come from them). */
export function changeView(analysis: Pick<Analysis, 'workflows'> & { facts?: LldFact[] }, changes: SectionChange[], sectionsBefore: number): LldChangeView | undefined {
    if (!changes.length) { return undefined; }
    const affected: LldChangeView['affected'] = [];
    for (const w of analysis.workflows) {
        const steps = w.steps.filter(s => refHits(s.lldRef, changes)).map(s => s.id);
        const trigger = refHits(w.trigger.lldRef, changes);
        // Facts of this workflow that come from a changed section affect the steps that use them.
        for (const f of (analysis.facts ?? []).filter(x => x.scope === w.name && x.step && refHits(x.lldRef, changes))) {
            if (f.step === 'TRIGGER') { continue; }
            if (!steps.includes(f.step!)) { steps.push(f.step!); }
        }
        if (steps.length || trigger || refHits(w.lldRef, changes)) { affected.push({ workflow: w.name, trigger, steps }); }
    }
    const ratio = Math.min(1, changes.length / Math.max(1, sectionsBefore));
    const chars = changes.reduce((n, c) => n + c.chars, 0);
    return {
        changed: changes.map(c => ({ path: c.path, doc: c.doc, change: c.change })),
        affected,
        ratio,
        suggest: ratio > FULL_RATIO || chars > FULL_CHARS ? 'full' : 'delta',
    };
}

// ── Merging an updated outline into the one being built ──────────────────────

const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function mergeSteps(old: OutlineStep[], fresh: OutlineStep[], reason: string, changed: (ref?: string) => boolean): OutlineStep[] {
    const used = new Set<OutlineStep>();
    const out: OutlineStep[] = fresh.map(n => {
        const o = old.find(x => !used.has(x) && x.id === n.id) ?? old.find(x => !used.has(x) && normTitle(x.title) === normTitle(n.title));
        if (!o) { return { ...n, status: 'pending' }; }
        used.add(o);
        const sameWork = normTitle(o.title) === normTitle(n.title) && !changed(o.lldRef) && !changed(n.lldRef);
        // A marker from an earlier change stays until the engineer has looked at the step.
        const stale = o.status === 'done' && !sameWork ? reason : o.stale;
        return { ...n, status: o.status, ...(stale ? { stale } : {}) };
    });
    // Accepted work the new outline no longer lists is kept, marked for review — never dropped silently.
    for (const o of old) {
        if (used.has(o) || o.status !== 'done') { continue; }
        out.push({ ...o, kept: true, stale: `${reason} — no longer in the outline; remove the action if the LLD does not need it` });
    }
    return out;
}

export interface DeltaResult {
    workflows: OutlineWorkflow[];
    facts?: LldFact[];
    openQuestions?: OpenQuestion[];
    removedWorkflows?: string[];
}

function changeReason(changes: Array<{ path: string }>): string {
    return `LLD changed (${changes.slice(0, 3).map(c => c.path.split(' › ').pop()).join(', ')}${changes.length > 3 ? ', …' : ''})`;
}

/** The new outline of a workflow with the progress of the old one: statuses kept, changed accepted work marked. */
function mergeWorkflow(o: OutlineWorkflow, n: OutlineWorkflow, reason: string, changed: (ref?: string) => boolean): OutlineWorkflow {
    const triggerSame = normTitle(o.trigger.title) === normTitle(n.trigger.title) && !changed(o.trigger.lldRef);
    const { stale: _old, ...fresh } = n;
    return {
        ...fresh,
        ...(o.savedPath ? { savedPath: o.savedPath } : {}),
        profile: n.profile ?? o.profile,
        ...(n.profile || o.profileReason ? { profileReason: n.profileReason ?? o.profileReason } : {}),
        ...(n.skeletonId || o.skeletonId ? { skeletonId: n.skeletonId ?? o.skeletonId } : {}),
        trigger: { ...n.trigger, status: o.trigger.status },
        steps: mergeSteps(o.steps, n.steps, reason, changed),
        ...(o.trigger.status === 'done' && !triggerSame ? { stale: `${reason} — the trigger changed` } : o.stale ? { stale: o.stale } : {}),
    };
}

/** True when the engineer has accepted or saved work for the workflow. */
export function hasProgress(w: OutlineWorkflow): boolean {
    return w.trigger.status === 'done' || w.steps.some(s => s.status === 'done') || !!w.savedPath;
}

function nextId(ids: Set<string>, prefix: string): string {
    let k = 1;
    while (ids.has(`${prefix}${k}`)) { k++; }
    ids.add(`${prefix}${k}`);
    return `${prefix}${k}`;
}

/**
 * A new full analysis while workflows of the old outline have accepted or saved work: the new
 * outline replaces the old one (summary, components, questions, facts all come from the new
 * analysis), but accepted work stays visible — matching steps keep their status (marked stale when
 * the LLD section they come from changed), and accepted steps and workflows the new outline no
 * longer lists are kept and marked for review, never dropped silently. Without progress the new
 * analysis is returned as it is (as before).
 */
export function carryOverProgress(old: Analysis, fresh: Analysis, changes: SectionChange[]): Analysis {
    if (!old.workflows.some(hasProgress)) { return fresh; }
    const reason = changes.length ? changeReason(changes) : 'Analyzed again';
    const changed = (ref?: string) => refHits(ref, changes);
    const names = new Set(fresh.workflows.map(w => w.name.toLowerCase()));
    const workflows = fresh.workflows.map(n => {
        const o = old.workflows.find(x => x.name.toLowerCase() === n.name.toLowerCase());
        return o ? mergeWorkflow(o, n, reason, changed) : n;
    });
    const ids = new Set(fresh.openQuestions.map(q => q.id));
    const extra: OpenQuestion[] = [];
    for (const o of old.workflows) {
        if (names.has(o.name.toLowerCase()) || !hasProgress(o)) { continue; }
        workflows.push({ ...o, stale: `${reason} — the new outline no longer lists this workflow` });
        extra.push({ id: nextId(ids, 'X'), severity: 'MAJOR', kind: 'change', workflow: o.name, lldRef: o.name, question: `The new analysis no longer lists workflow "${o.name}", which has accepted or saved work. Keep it, or delete it from the project yourself? (The builder never deletes a workflow.)` });
    }
    return { ...fresh, workflows, openQuestions: [...fresh.openQuestions, ...extra] };
}

/**
 * The outline after an LLD change: workflows the change does not touch stay exactly as they are;
 * updated ones keep the status of matching steps (accepted work stays accepted, marked stale when
 * its section changed); workflows the LLD no longer describes are marked, not removed.
 */
export function mergeAnalysis(old: Analysis, delta: DeltaResult, view: LldChangeView, changes: SectionChange[], fingerprint: LldFingerprint): Analysis {
    const reason = changeReason(view.changed);
    const changed = (ref?: string) => refHits(ref, changes);
    const byName = new Map(delta.workflows.map(w => [w.name.toLowerCase(), w]));
    const removed = new Set((delta.removedWorkflows ?? []).map(n => n.toLowerCase()));
    const workflows: OutlineWorkflow[] = old.workflows.map(o => {
        const n = byName.get(o.name.toLowerCase());
        if (!n) {
            return removed.has(o.name.toLowerCase()) ? { ...o, stale: `${reason} — the LLD no longer describes this workflow` } : o;
        }
        byName.delete(o.name.toLowerCase());
        return mergeWorkflow(o, n, reason, changed);
    });
    for (const n of byName.values()) { workflows.push({ ...n, steps: n.steps.map(s => ({ ...s, status: 'pending' })) }); }

    const scopes = new Set(delta.workflows.map(w => w.name.toLowerCase()));
    let facts = old.facts;
    if (delta.facts) {
        const kept = (old.facts ?? []).filter(f => !(scopes.has(f.scope.toLowerCase()) || (f.scope === 'global' && delta.facts!.some(x => x.scope === 'global'))));
        facts = versionFacts(old.facts, [...kept, ...delta.facts].map((f, i) => ({ ...f, id: `F${i + 1}` })), (old.factsVersion ?? 1) + 1);
    }
    const asked = new Set(old.openQuestions.map(q => normTitle(q.question)));
    const ids = new Set(old.openQuestions.map(q => q.id));
    const newQs: OpenQuestion[] = [];
    for (const q of delta.openQuestions ?? []) {
        if (asked.has(normTitle(q.question))) { continue; }
        let id = q.id;
        let k = 1;
        while (ids.has(id)) { id = `D${k++}`; }
        ids.add(id);
        newQs.push({ ...q, id });
    }
    for (const name of delta.removedWorkflows ?? []) {
        if (!old.workflows.some(w => w.name.toLowerCase() === name.toLowerCase())) { continue; }
        let id = 'X1';
        let k = 1;
        while (ids.has(id)) { id = `X${++k}`; }
        ids.add(id);
        newQs.push({ id, severity: 'MAJOR', kind: 'change', workflow: name, question: `After the LLD change, the documents no longer describe workflow "${name}". Keep it, or delete it from the project yourself? (The builder never deletes a workflow.)`, lldRef: name });
    }
    return {
        ...old,
        workflows,
        openQuestions: [...old.openQuestions, ...newQs],
        ...(facts ? { facts, factsVersion: delta.facts ? (old.factsVersion ?? 1) + 1 : old.factsVersion } : {}),
        lldFingerprint: fingerprint,
        mode: 'delta',
        at: Date.now(),
    };
}
