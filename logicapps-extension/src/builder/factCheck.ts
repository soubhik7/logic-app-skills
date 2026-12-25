/**
 * LLD facts against the steps built for them (FACT-CONFLICT / FACT-MISSING): a meaning check that needs no
 * AI call. The analysis records, for a fact, the outline step and the catalog parameter it fills, and the
 * tool checks its quote in the LLD. When that step's definition holds a different literal in that
 * parameter, the workflow contradicts the LLD.
 *
 *   - conflict: the parameter has a literal value and none of its values matches the fact (a warning);
 *     An app setting is compared by its name when the fact itself names one: @appsetting('X') where the LLD
 *     says setting Y is a conflict;
 *   - missing:  the step does not set the parameter at all (information: the parameter may be optional or
 *     filled another way).
 * Other expressions, placeholders and TODOs cannot be compared and are left alone (a literal fact against an
 * app setting too: the setting may well hold that value), and so is a fact whose value is prose (has a space): only names, numbers, URLs and enums are compared.
 * Only verified facts (quote found in the LLD) with a step and a parameter are used.
 * Pure logic (no vscode import).
 */
import type { LldFact } from '../shared/types';
import type { Issue } from './validate';
import { leafPaths } from './assemble';
import { type JsonObject, type WorkflowDoc, findAction, isObject, triggersOf, walkActions } from './workflowModel';

export interface FactFinding {
    fact: string;
    kind: 'conflict' | 'missing';
    message: string;
}

const lastSegment = (p: string) => (p.split('.').pop() ?? p).replace(/\[\]$/, '').toLowerCase();
const norm = (v: string) => v.trim().replace(/^["'`]+|["'`]+$/g, '').trim().toLowerCase();
/** A value that is not a plain literal: expression, placeholder, TODO or fact reference. */
const open = (s: string) => /^\s*@|<TODO:|\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):|\{\{/.test(s);

/** True when a name or code of the LLD stands somewhere in the step, on its own or inside an expression ('PartnerRejected'). */
function holds(leaves: ReturnType<typeof leafPaths>, value: string): boolean {
    const want = norm(value);
    if (want.length < 4 || /\s/.test(want)) { return false; }
    const word = new RegExp(`(?<![\\w-])${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i');
    return leaves.some(l => word.test(typeof l.value === 'string' ? l.value : JSON.stringify(l.value) ?? ''));
}

/**
 * The name of the tracked property a fact is about: its value ("invoiceNumber"), the part before the value the LLD
 * gives it ("orderNumber = messageId of the message"), or the end of the key ("trackedProperty.orderNumber").
 */
function trackedName(f: LldFact): string | undefined {
    return /^\s*["'`]?([\w.-]{2,60})["'`]?\s*(?:$|[=:(])/.exec(f.value)?.[1] ?? /tracked\W?propert(?:y|ies)\W+([\w-]{2,60})$/i.exec(f.key.trim())?.[1];
}

/** The facts that name a tracked property ("Tracked property on the trigger: invoiceNumber"), each with that name. */
export function trackedFacts(facts: Iterable<LldFact>): Array<LldFact & { name: string }> {
    return [...facts].filter(f => f.verified && /tracked\W?propert/i.test(`${f.key} ${f.quote ?? ''}`) && /tracked|tracking/i.test(f.key))
        .flatMap(f => { const name = trackedName(f); return name ? [{ ...f, name }] : []; });
}

/** What is missing on a step the LLD wants a tracked property on; a small correction request can add it. */
export function trackedFinding(definition: JsonObject, facts: Iterable<LldFact>, kind: 'trigger' | 'action', stepRef: string | undefined): string | undefined {
    const want = kind === 'trigger' ? 'trigger' : stepRef?.toLowerCase();
    const has = isObject(definition.trackedProperties) ? JSON.stringify(definition.trackedProperties).toLowerCase() : '';
    const names = trackedFacts(facts).filter(f => !!want && f.step?.toLowerCase() === want && !has.includes(norm(f.name))).map(f => f.name);
    if (!names.length) { return undefined; }
    return `The LLD asks for the tracked propert${names.length > 1 ? 'ies' : 'y'} ${names.map(n => `"${n}"`).join(', ')} on this step, and the definition has none: add "trackedProperties": {"${names[0]}": "@…"} beside "type", read from this step's own data (TRACKED)`;
}

/**
 * Tracked properties the LLD names and the workflow does not have. Such a fact fills no catalog parameter, so the
 * comparison by parameter never sees it. Reported once the step it is for is built.
 */
function untracked(doc: WorkflowDoc, facts: LldFact[], built: ReadonlySet<string>): Issue[] {
    const wanted = trackedFacts(facts).filter(f => (f.step ? built.has(f.step.toLowerCase()) : built.has('trigger')));
    if (!wanted.length) { return []; }
    const all: unknown[] = Object.values(triggersOf(doc.definition)).map(t => (isObject(t) ? t.trackedProperties : undefined));
    walkActions(doc.definition, (_name, a) => { all.push(a.trackedProperties); });
    const tracked = JSON.stringify(all.filter(isObject)).toLowerCase();
    return wanted.filter(f => !tracked.includes(norm(f.name))).map(f => ({
        severity: 'warning' as const, rule: 'FACT-MISSING',
        message: `The LLD asks for the tracked property "${f.name}"${f.lldRef ? ` (${f.lldRef})` : ''}, and no trigger or action has it (FACT-MISSING)`,
        ...(f.step?.toUpperCase() === 'TRIGGER' ? { target: Object.keys(triggersOf(doc.definition))[0] } : {}),
    }));
}

/** The facts that are for this step: verified, with a parameter, and the step id (or TRIGGER) given. */
export function factsForStep(facts: Iterable<LldFact>, kind: 'trigger' | 'action', stepRef: string | undefined): LldFact[] {
    const want = kind === 'trigger' ? 'trigger' : stepRef?.toLowerCase();
    if (!want) { return []; }
    return [...facts].filter(f => f.verified && !!f.param?.trim() && !!f.value.trim() && f.step?.toLowerCase() === want);
}

const SETTING = /appsetting\(\s*'((?:[^']|'')+)'\s*\)/gi;
const settingsIn = (v: string) => [...v.matchAll(SETTING)].map(m => m[1].trim().toLowerCase());

/** The app setting a fact names: written as @appsetting('X'), or a value that is one of the known setting names. */
function factSettings(value: string, known: ReadonlySet<string>): string[] {
    const own = settingsIn(value);
    return own.length ? own : known.has(norm(value)) ? [norm(value)] : [];
}

/**
 * Findings for one definition against the facts for its step. `settingNames` = the app settings the LLD names
 * (analysis), so a fact that is a setting name can be compared with the setting the step reads.
 */
export function factFindings(definition: JsonObject, facts: LldFact[], settingNames: Iterable<string> = []): FactFinding[] {
    if (!facts.length) { return []; }
    const known = new Set([...settingNames].map(s => s.trim().toLowerCase()).filter(Boolean));
    const leaves = leafPaths(definition);
    const out: FactFinding[] = [];
    for (const f of facts) {
        const rawParam = f.param!.trim().toLowerCase();
        const param = lastSegment(f.param!);
        const hits = leaves.filter(l => {
            const lp = l.path.toLowerCase();
            return lp === rawParam || lp.endsWith(`.${rawParam}`) || lastSegment(l.path) === param;
        });
        // "headers", "retryPolicy": the step sets values inside it; which of them the fact is about is not known.
        if (!hits.length && leaves.some(l => `.${l.path.toLowerCase()}`.includes(`.${rawParam}.`))) { continue; }
        // "deadLetterReason" worked out in a Compose: the step holds the value, under another name.
        if (!hits.length && holds(leaves, f.value)) { continue; }
        if (!hits.length) {
            out.push({ fact: f.id, kind: 'missing', message: `LLD fact ${f.id} (${f.key} = "${f.value}") is for "${f.param}", which this step does not set (FACT-MISSING)` });
            continue;
        }
        const values = hits.flatMap(h => Array.isArray(h.value) ? h.value : [h.value])
            .filter(v => v !== null && v !== undefined && typeof v !== 'object').map(v => String(v));
        const literals = values.filter(v => v.trim() && !open(v));
        const wantSettings = factSettings(f.value, known);
        const usedSettings = values.flatMap(settingsIn);
        if (wantSettings.length && usedSettings.length && !literals.length) {
            // Several facts can carry the same parameter name (a queue and the connection next to it): the setting that
            // is read is right when any of them names it.
            const others = facts.some(x => x !== f && lastSegment(x.param!) === param && factSettings(x.value, known).some(s => usedSettings.includes(s)));
            if (!others && !wantSettings.some(s => usedSettings.includes(s))) {
                out.push({ fact: f.id, kind: 'conflict', message: `LLD fact ${f.id} says ${f.key} = "${f.value}", but "${f.param}" reads app setting "${[...values.join(' ').matchAll(SETTING)][0]?.[1] ?? ''}" (FACT-CONFLICT)` });
            }
            continue;
        }
        const want = norm(f.value);
        // Only a single-token value (a name, number, URL, enum, boolean) is compared: prose ("5 minutes") is not.
        if (!literals.length || /\s/.test(want) || want.length > 200) { continue; }
        const NUM = /^-?\d+(\.\d+)?$/;
        const matches = literals.some(v => {
            const n = norm(v);
            if (n === want) { return true; }
            if (NUM.test(n) && NUM.test(want)) { return Number(n) === Number(want); }
            if ((n === 'true' && want === 'true') || (n === 'false' && want === 'false')) { return true; }
            return (n.length >= 3 && want.includes(n)) || (want.length >= 3 && n.includes(want));
        });
        if (!matches) {
            out.push({ fact: f.id, kind: 'conflict', message: `LLD fact ${f.id} says ${f.key} = "${f.value}", but "${f.param}" is "${literals[0].slice(0, 80)}" (FACT-CONFLICT)` });
        }
    }
    return out;
}

/**
 * Workflow-level issues: every accepted step built for an outline item, checked against the facts for that
 * item. `steps` = accepted steps (name, kind, stepRef); `facts` = the facts the workflow may use.
 */
export function factIssues(doc: WorkflowDoc, steps: Array<{ name: string; kind: 'trigger' | 'action'; stepRef?: string }>, facts: Iterable<LldFact>, settingNames: Iterable<string> = []): Issue[] {
    const list = [...facts];
    if (!list.length) { return []; }
    const names = [...settingNames];
    const issues: Issue[] = [];
    const seen = new Set<string>();
    // The last step built for an outline item is the one the workflow has now.
    for (const s of [...steps].reverse()) {
        const ref = s.kind === 'trigger' ? 'TRIGGER' : s.stepRef;
        if (!ref || seen.has(ref.toLowerCase())) { continue; }
        seen.add(ref.toLowerCase());
        const node = s.kind === 'trigger' ? triggersOf(doc.definition)[s.name] : findAction(doc.definition, s.name)?.action;
        if (!isObject(node)) { continue; }
        for (const f of factFindings(node, factsForStep(list, s.kind, s.stepRef), names)) {
            issues.push(f.kind === 'conflict'
                ? { severity: 'warning', message: `'${s.name}': ${f.message}`, target: s.name, rule: 'FACT-CONFLICT' }
                : { severity: 'info', message: `'${s.name}': ${f.message}`, target: s.name, rule: 'FACT-MISSING' });
        }
    }
    issues.push(...untracked(doc, list, seen));
    return issues;
}
