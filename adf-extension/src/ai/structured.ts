/**
 * Schema-enforced answers and cheap JSON repair.
 *
 * Claude (output_config.format) and Gemini (responseSchema) can be told the exact shape of the
 * answer, so it always parses and every required field is there. Their schema languages have no
 * free-form object (every object must list its properties), so free-form parts travel as JSON
 * text: "definitionJson", parameter "valueJson". normalizeStructured turns such an answer back into
 * the shape the prompt asks every other engine for — the parsers downstream see one shape only.
 *
 * Engines without schemas (Copilot, watsonx, Bob) keep the prompt's JSON contract; a broken answer
 * is repaired locally first, then by a small call that sends only the broken answer and the
 * contract — not the whole prompt again.
 * Pure logic (no vscode import).
 */
import type { JsonSchema } from '../shared/schema';
import { extractJsonObject } from './jsonExtract';

export type { JsonSchema };
export type StructuredKind = 'recommend' | 'judge' | 'plan';

const str = { type: 'string' };
const strList = { type: 'array', items: str };
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)): JsonSchema => ({ type: 'object', additionalProperties: false, required, properties });

const NAMED_JSON = { type: 'array', items: obj({ name: str, valueJson: str }) };
const PATHED_JSON = { type: 'array', items: obj({ path: str, valueJson: str }) };

/** One recommended trigger / action: catalog parameters (slot entries) or a whole definition. */
const RECOMMENDATION = obj({
    kind: { type: 'string', enum: ['trigger', 'action'] },
    mode: { type: 'string', enum: ['add', 'update'] },
    name: str,
    targetAction: str,
    container: str,
    placement: obj({ mode: { type: 'string', enum: ['append', 'after', 'parallel', 'join'] }, with: strList }),
    runAfterJson: str,
    catalogId: str,
    stepRef: str,
    title: str,
    rationale: str,
    lldRef: str,
    parameters: NAMED_JSON,
    settings: PATHED_JSON,
    connection: str,
    definitionJson: str,
    appSettings: strList,
    connections: strList,
    todos: strList,
    assumptions: strList,
    skillRules: strList,
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
});

export const RECOMMEND_SCHEMA: JsonSchema = obj({
    done: { type: 'boolean' },
    doneReason: str,
    notes: str,
    noneFits: obj({ reason: str, need: str }),
    recommendations: { type: 'array', items: RECOMMENDATION },
});

/** Plan-then-compile: every pending outline item of one workflow in one answer. */
export const PLAN_SCHEMA: JsonSchema = obj({
    notes: str,
    steps: { type: 'array', items: obj({ ...(RECOMMENDATION.properties as Record<string, unknown>), noneFits: obj({ reason: str, need: str }) }) },
});

/** The verdict schema of skill quality-judging (assets/verdict.schema.json) for one inner-loop judge. */
export function judgeSchema(kind: 'product' | 'llm'): JsonSchema {
    return obj({
        judge: { type: 'string', enum: [kind] },
        integration: str,
        verdict: { type: 'string', enum: ['pass', 'fail', 'needs-human'] },
        criteria: { type: 'array', items: obj({ id: str, pass: { type: 'boolean' }, evidence: str, check: { type: 'string', enum: ['static', 'policy-lint', 'sandbox', 'judge', 'test'] }, note: str }) },
    });
}

/** For a schema without JSON-text fields (the analysis). */
export const PLAIN_SCHEMA_NOTE = 'The answer format is enforced: every property is present. Give an empty string or an empty list for what the documents do not say — never a guess.';

/** The instruction that goes with a schema: how to fill the JSON-text fields. */
export const STRUCTURED_NOTE = `The answer format is enforced. Fields ending in "Json" hold JSON text: "definitionJson" the definition object as JSON text (empty string when you give parameters instead), each "valueJson" one JSON value (a string value in quotes, e.g. "\\"@pipeline().globalParameters.X\\"", a number, an object). Use "" for text fields that do not apply, [] for lists, {"reason": "", "need": ""} for noneFits when an entry fits, {"mode": "append", "with": []} for a plain sequence.`;

function parseJsonText(v: unknown): unknown {
    if (typeof v !== 'string') { return v; }
    const t = v.trim();
    if (!t) { return undefined; }
    try { return JSON.parse(t); } catch { return t; } // a bare value without JSON quotes is taken as text
}

const nonEmpty = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);

function normalizeItem(r: Record<string, unknown>): Record<string, unknown> {
    if (!('definitionJson' in r) && !('valueJson' in r) && !Array.isArray(r.parameters) && !Array.isArray(r.settings)) { return r; }
    const out: Record<string, unknown> = { ...r };
    delete out.definitionJson;
    delete out.runAfterJson;
    const def = parseJsonText(r.definitionJson);
    if (def && typeof def === 'object' && !Array.isArray(def)) { out.definition = def; }
    const runAfter = parseJsonText(r.runAfterJson);
    if (runAfter && typeof runAfter === 'object' && !Array.isArray(runAfter) && Object.keys(runAfter).length) { out.runAfter = runAfter; }
    if (Array.isArray(r.parameters)) {
        const p: Record<string, unknown> = {};
        for (const x of r.parameters as Array<Record<string, unknown>>) { if (x && typeof x.name === 'string' && x.name.trim()) { p[x.name.trim()] = parseJsonText(x.valueJson); } }
        if (Object.keys(p).length) { out.parameters = p; } else { delete out.parameters; }
    }
    if (Array.isArray(r.settings)) {
        const s: Record<string, unknown> = {};
        for (const x of r.settings as Array<Record<string, unknown>>) { if (x && typeof x.path === 'string' && x.path.trim()) { s[x.path.trim()] = parseJsonText(x.valueJson); } }
        if (Object.keys(s).length) { out.settings = s; } else { delete out.settings; }
    }
    for (const k of ['targetAction', 'container', 'catalogId', 'stepRef', 'lldRef', 'connection']) { if (!nonEmpty(out[k])) { delete out[k]; } }
    const pl = out.placement as Record<string, unknown> | undefined;
    if (pl && (pl.mode === 'append' || !Array.isArray(pl.with) || !pl.with.length)) { delete out.placement; }
    const nf = out.noneFits as Record<string, unknown> | undefined;
    if (nf && !nonEmpty(nf.reason) && !nonEmpty(nf.need)) { delete out.noneFits; }
    return out;
}

/**
 * Turns a schema-shaped answer back into the prompt's own shape (definition object, parameters and
 * settings as objects, empty strings dropped). An answer already in that shape is returned as it is.
 */
export function normalizeStructured(kind: StructuredKind, value: unknown): unknown {
    if (!value || typeof value !== 'object' || Array.isArray(value)) { return value; }
    const o = { ...(value as Record<string, unknown>) };
    if (kind === 'recommend') {
        if (Array.isArray(o.recommendations)) { o.recommendations = (o.recommendations as Array<Record<string, unknown>>).map(r => (r && typeof r === 'object' ? normalizeItem(r) : r)); }
        const nf = o.noneFits as Record<string, unknown> | undefined;
        if (nf && typeof nf === 'object' && !nonEmpty(nf.reason) && !nonEmpty(nf.need)) { delete o.noneFits; }
        for (const k of ['doneReason', 'notes']) { if (o[k] === '') { delete o[k]; } }
        return o;
    }
    if (kind === 'plan') {
        if (Array.isArray(o.steps)) { o.steps = (o.steps as Array<Record<string, unknown>>).map(r => (r && typeof r === 'object' ? normalizeItem(r) : r)); }
        if (o.notes === '') { delete o.notes; }
        return o;
    }
    if (kind === 'judge' && Array.isArray(o.criteria)) {
        o.criteria = (o.criteria as Array<Record<string, unknown>>).map(c => {
            if (!c || typeof c !== 'object') { return c; }
            const x = { ...c };
            if (x.note === '') { delete x.note; }
            return x;
        });
    }
    return o;
}

/**
 * Gemini's responseSchema dialect (OpenAPI subset): upper-case types, no additionalProperties,
 * property order kept so the answer reads in a natural order.
 */
export function geminiSchema(s: unknown): unknown {
    if (!s || typeof s !== 'object' || Array.isArray(s)) { return s; }
    const src = s as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    if (typeof src.type === 'string') { out.type = src.type.toUpperCase(); }
    if (Array.isArray(src.enum)) { out.enum = src.enum; }
    if (src.items) { out.items = geminiSchema(src.items); }
    if (src.properties && typeof src.properties === 'object') {
        const props: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(src.properties as Record<string, unknown>)) { props[k] = geminiSchema(v); }
        out.properties = props;
        out.propertyOrdering = Object.keys(props);
    }
    if (Array.isArray(src.required)) { out.required = src.required; }
    return out;
}

// ── Repair ───────────────────────────────────────────────────────────────────

/**
 * Local fixes for near-JSON answers, at no cost: code fences, comments, raw line breaks inside
 * strings, Python literals, trailing commas. A cut-off answer is NOT closed here — it is incomplete,
 * and closing it could pass a half definition as a whole one.
 */
export function repairJsonLocally(text: string): unknown | undefined {
    if (looksTruncated(text)) { return undefined; }
    let out = '';
    let inStr = false;
    let esc = false;
    const src = text.replace(/^﻿/, '');
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (inStr) {
            if (esc) { esc = false; out += ch; continue; }
            if (ch === '\\') { esc = true; out += ch; continue; }
            if (ch === '"') { inStr = false; out += ch; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') { continue; }
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
            continue;
        }
        if (ch === '"') { inStr = true; out += ch; continue; }
        if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') { i++; } out += '\n'; continue; }
        if (ch === '/' && src[i + 1] === '*') { const end = src.indexOf('*/', i + 2); i = end < 0 ? src.length : end + 1; continue; }
        out += ch;
    }
    out = out.replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null');
    try { return extractJsonObject(out); } catch { return undefined; }
}

/** True when the answer stops inside a string or with unclosed brackets (output limit reached). */
export function looksTruncated(text: string): boolean {
    const start = text.indexOf('{');
    if (start < 0) { return false; }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let closedOnce = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (esc) { esc = false; } else if (ch === '\\') { esc = true; } else if (ch === '"') { inStr = false; }
            continue;
        }
        if (ch === '"') { inStr = true; } else if (ch === '{' || ch === '[') { depth++; } else if (ch === '}' || ch === ']') { depth--; if (depth === 0) { closedOnce = true; } }
    }
    return !closedOnce && (inStr || depth > 0);
}

const REPAIR_CHARS = 60_000;

/**
 * The small repair request: the broken answer and the contract it must meet — none of the original
 * prompt. Only the syntax is fixed; the content stays the model's.
 */
export function repairPrompt(broken: string, contract: string | undefined): string | undefined {
    if (broken.length > REPAIR_CHARS) { return undefined; }
    return `The text below was meant to be ONE JSON object${contract ? ' with this shape' : ''}, but it does not parse.
${contract ? `\nSHAPE:\n${contract.slice(0, 6_000)}\n` : ''}
Return ONLY the corrected JSON object: fix the syntax (quotes, commas, brackets, escaping) and keep every value exactly as written. Do not add, remove or change content. No prose, no code fences.

<<<TEXT
${broken}
TEXT>>>`;
}

/** The OUTPUT contract of a prompt (from "=== OUTPUT ===" to the next section), for a repair request. */
export function outputContract(promptText: string): string | undefined {
    const i = promptText.lastIndexOf('=== OUTPUT ===');
    if (i < 0) { return undefined; }
    const rest = promptText.slice(i + 14);
    const end = rest.search(/\n=== [A-Z]/);
    return (end >= 0 ? rest.slice(0, end) : rest).trim().slice(0, 6_000) || undefined;
}
