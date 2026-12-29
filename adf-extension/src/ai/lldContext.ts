/**
 * LLD context for the per-step recommend call (token saver, approach 2).
 *
 * The whole LLD is needed once — for the analysis. A single build step needs the LLD sections it
 * implements: its own section (by the outline's lldRef), plus whatever shares its vocabulary
 * (queue names, field names, error codes). This module splits the documents at their headings
 * (Markdown, and Word headings which the reader turns into "## "), keeps a map of every section,
 * and picks the most relevant sections for one step within a character budget (BM25 + lldRef).
 *
 * The model always sees the full section map, so it knows what exists and writes
 * "<TODO:see LLD Section …>" instead of guessing a value from a section it was not shown.
 * Pure — no vscode import.
 */
import { plainText } from '../shared/plainText';
import { SOFT_WEIGHT, Vocabulary, extraCovered, identifierParts, queryExtras, tokenize } from '../shared/retrieval';

export interface ContextDoc {
    name: string;
    /**
     * What the AI is told the document is called ("Document 1"): file names carry client, project and
     * people names, so prompts never quote them. Local code (fingerprints, coverage) keeps `name`.
     */
    label?: string;
    role: 'lld' | 'supporting';
    text: string;
    /** Project guideline pages only: how strongly the agent applies them (absent = normal). */
    priority?: 'must' | 'high' | 'normal' | 'low';
}

/** Selection weight of a guideline priority (LLD sections have none: 1). */
export const PRIORITY_WEIGHT: Record<'must' | 'high' | 'normal' | 'low', number> = { must: 3, high: 1.6, normal: 1, low: 0.5 };
/** Order of priorities in a prompt and on a conflict. */
export const PRIORITY_RANK: Record<'must' | 'high' | 'normal' | 'low', number> = { must: 0, high: 1, normal: 2, low: 3 };

export interface DocSection {
    doc: string;
    /** The document's label in prompts (ContextDoc.label); `doc` when it has none. */
    label?: string;
    role: 'lld' | 'supporting';
    /** Breadcrumb of headings, e.g. "4. Data flow › 4.2 Mapping". */
    path: string;
    /** Section text including its heading line. */
    text: string;
    /** Position in the document set (for document-order output). */
    order: number;
    /** "part 2/3" when a long section was chunked. */
    part?: string;
    /** The guideline page's priority (absent = normal / LLD). */
    priority?: ContextDoc['priority'];
    /**
     * The section immediately before/after this one in the same document (its "path (part n/m)"
     * label, or undefined at the document's start/end). A step is usually built from one selected
     * section; this tells the model what comes right before and after it in the LLD's own order —
     * e.g. which action precedes/follows the one it is building — without having to include the
     * whole neighbour, so sequencing/runAfter is not guessed when the neighbour was never shown.
     */
    prev?: string;
    next?: string;
    /**
     * Markdown images referenced in this section ("alt text (file)"), extracted so a prompt can warn
     * that they are named but not actually visible to the model: a screenshot caption in the LLD is
     * evidence of what the action does, never a source the model can "look at" for a detail the prose
     * does not state (that would be invention dressed up as having seen the picture).
     */
    images?: string[];
}

export type LldContextSetting = 'auto' | 'full' | 'relevant';

/** Documents at or below this size are always sent whole (cheap, and nothing can be missed). */
export const SMALL_DOCS_CHARS = 24_000;
/**
 * The same limit for an engine that does not cache the prompt prefix (Copilot, Gemini, watsonx, Bob): the
 * documents are then paid in full on every call, so only short ones go whole.
 */
export const SMALL_DOCS_UNCACHED_CHARS = 8_000;
const MAX_CHUNK = 6_000;
/** A Markdown heading, "## Title ##": its level and its title without the closing #. */
function headingOf(line: string): { level: number; title: string } | undefined {
    const m = /^(#{1,6})\s+(\S.*)$/.exec(line);
    if (!m) { return undefined; }
    const text = m[2].trimEnd();
    return { level: m[1].length, title: text.replace(/(?<!#)#+$/, '').trimEnd() || text[0] };
}

/** Images referenced in a section's text, as "alt text — src" (no alt text: "(no caption) — src"). */
function sectionImages(text: string): string[] | undefined {
    // Markdown image syntax: ![alt](src) — a screenshot caption, never something the model can see. Read in one pass.
    const found: string[] = [];
    let close = -1;
    for (let at = text.indexOf('!['); at >= 0;) {
        if (close < at + 2) { close = text.indexOf(']', at + 2); }
        if (close < 0) { break; }
        let next = at + 2;
        if (text[close + 1] === '(') {
            const end = text.indexOf(')', close + 2);
            if (end < 0) { break; }
            if (end > close + 2) {
                found.push(`${text.slice(at + 2, close).trim() || '(no caption)'} — ${text.slice(close + 2, end).trim()}`);
                next = end + 1;
            }
        }
        at = text.indexOf('![', next);
    }
    return found.length ? found : undefined;
}

/** The label a section is referred to by as someone else's prev/next: path plus "(part n/m)" if chunked. */
function sectionLabel(s: Pick<DocSection, 'path' | 'part'>): string {
    return s.part ? `${s.path} (${s.part})` : s.path;
}

/** LLD characters quoted per recommend step in 'relevant' mode (buildRecommendPrompt). */
export const STEP_SECTIONS_CHARS = 18_000;
/** The same without prompt caching: the step's own section and its closest neighbours. */
export const STEP_SECTIONS_UNCACHED_CHARS = 8_000;
/** Added per further outline step when one request covers several (up to STEP_SECTIONS_CHARS in all). */
const MORE_STEP_CHARS = 1_500;

/** LLD characters to quote for a request that covers `steps` outline steps. */
export function sectionBudget(cachesPrefix: boolean, steps = 1): number {
    return cachesPrefix ? STEP_SECTIONS_CHARS : Math.min(STEP_SECTIONS_CHARS, STEP_SECTIONS_UNCACHED_CHARS + MORE_STEP_CHARS * Math.max(0, steps - 1));
}
/** Provider price of a prompt-cache read, as a fraction of the uncached input price (Anthropic). */
const CACHE_READ_FACTOR = 0.1;

/** What a cached whole LLD costs against per-step sections (chooseLldMode with a caching provider). */
export interface LldCostHint {
    /** Recommend calls expected for this workflow (outline steps + trigger + error handling + done). */
    expectedSteps: number;
    /** Price of a cache write as a multiple of the input price: 2 for the 1-hour cache, 1.25 for 5 minutes. */
    cacheWriteFactor: number;
}

/**
 * Whether the recommend prompt gets the whole documents or the step-relevant sections.
 * Whole: no outline to retrieve against, small documents (a lower limit without prompt caching), or a provider that caches the prompt
 * prefix (Claude) while the documents fit one request whole (`maxWholeChars`). Documents too large
 * to send whole are better served by sections (nothing past a truncation point is lost).
 *
 * With `cost`, a caching provider gets the whole LLD only when that is the cheaper choice for the
 * workflow: the prefix is written once per workflow (its name is in the prefix) at
 * `cacheWriteFactor` × the documents and read at 0.1 × on every later step, against fresh sections
 * (at most STEP_SECTIONS_CHARS) on every step. A large LLD in a short workflow costs more whole —
 * for a 100,000-character LLD, a 1-hour cache only pays off after about 25 steps.
 */
export function chooseLldMode(setting: LldContextSetting, docsChars: number, providerCachesPrefix: boolean, hasOutline: boolean, maxWholeChars = Number.POSITIVE_INFINITY, cost?: LldCostHint): 'full' | 'relevant' {
    if (!hasOutline || setting === 'full') { return 'full'; }
    if (setting === 'relevant') { return 'relevant'; }
    if (docsChars <= (providerCachesPrefix ? SMALL_DOCS_CHARS : SMALL_DOCS_UNCACHED_CHARS)) { return 'full'; }
    if (!providerCachesPrefix || docsChars > maxWholeChars) { return 'relevant'; }
    if (!cost) { return 'full'; }
    const steps = Math.max(1, cost.expectedSteps);
    const whole = docsChars * (cost.cacheWriteFactor + CACHE_READ_FACTOR * (steps - 1));
    const sections = steps * Math.min(docsChars, STEP_SECTIONS_CHARS);
    return whole <= sections ? 'full' : 'relevant';
}

function chunk(text: string, max: number): string[] {
    if (text.length <= max) { return [text]; }
    const out: string[] = [];
    let cur = '';
    const push = () => { if (cur.trim()) { out.push(cur); } cur = ''; };
    // Paragraphs first, then lines, then a hard cut for a single huge line.
    for (const para of text.split(/\n{2,}/)) {
        const pieces = para.length <= max ? [para] : para.split('\n').flatMap(l => (l.length <= max ? [l] : l.match(new RegExp(`[\\s\\S]{1,${max}}`, 'g')) ?? []));
        for (const p of pieces) {
            if (cur && cur.length + p.length + 2 > max) { push(); }
            cur = cur ? `${cur}\n\n${p}` : p;
        }
    }
    push();
    return out;
}

/** Splits documents into heading sections (long sections are chunked). */
export function splitSections(docs: ContextDoc[], maxChunk = MAX_CHUNK): DocSection[] {
    const out: DocSection[] = [];
    let order = 0;
    for (const d of docs) {
        const stack: Array<{ level: number; title: string }> = [];
        let lines: string[] = [];
        let currentPath = '(start of document)';
        const flush = () => {
            const text = lines.join('\n').trim();
            lines = [];
            if (!text) { return; }
            const parts = chunk(text, maxChunk);
            const firstLine = text.split('\n')[0];
            parts.forEach((p, i) => {
                const body = i > 0 && headingOf(firstLine) ? `${firstLine} (continued)\n${p}` : p;
                out.push({ doc: d.name, ...(d.label ? { label: d.label } : {}), role: d.role, path: currentPath, text: body, order: order++, part: parts.length > 1 ? `part ${i + 1}/${parts.length}` : undefined, ...(d.priority && d.priority !== 'normal' ? { priority: d.priority } : {}), ...(sectionImages(body) ? { images: sectionImages(body) } : {}) });
            });
        };
        for (const line of d.text.split('\n')) {
            const heading = headingOf(line);
            if (heading) {
                flush();
                const level = heading.level;
                while (stack.length && stack[stack.length - 1].level >= level) { stack.pop(); }
                stack.push({ level, title: heading.title.slice(0, 120) });
                // The document title (a lone top-level heading) is not repeated in every path.
                currentPath = stack.filter((s, i) => !(i === 0 && s.level === 1 && stack.length > 1)).map(s => s.title).join(' › ');
            }
            lines.push(line);
        }
        flush();
    }
    // Link each section to its neighbour in the same document (document order, across chunked parts
    // of one heading too) so a step built from one section still knows what precedes/follows it.
    const lastIndexByDoc = new Map<string, number>();
    for (let i = 0; i < out.length; i++) {
        const prevIdx = lastIndexByDoc.get(out[i].doc);
        if (prevIdx !== undefined) {
            out[prevIdx].next = sectionLabel(out[i]);
            out[i].prev = sectionLabel(out[prevIdx]);
        }
        lastIndexByDoc.set(out[i].doc, i);
    }
    return out;
}

/** One line per section ("doc › path (n chars)") — every section the model could ask about. */
export function sectionMap(sections: DocSection[], maxChars = 3_500): string {
    const seen = new Map<string, number>();
    const images = new Map<string, number>();
    const keys: string[] = [];
    for (const s of sections) {
        const k = `${s.label ?? s.doc} › ${s.path}`;
        if (!seen.has(k)) { keys.push(k); seen.set(k, 0); images.set(k, 0); }
        seen.set(k, seen.get(k)! + s.text.length);
        if (s.images?.length) { images.set(k, images.get(k)! + s.images.length); }
    }
    const lines: string[] = [];
    let used = 0;
    for (const k of keys) {
        const imgCount = images.get(k)!;
        const line = `- ${k} (${seen.get(k)} chars${imgCount ? `, ${imgCount} image(s) not shown` : ''})`;
        if (used + line.length > maxChars) { lines.push(`- … ${keys.length - lines.length} more sections`); break; }
        lines.push(line);
        used += line.length + 1;
    }
    return lines.join('\n');
}

/** Section numbers in an LLD reference: "Section 4 step 2" / "4 step 2" → ["4"], "sec. 4.2.1" → ["4.2.1"]. */
export function sectionNumbers(ref: string | undefined): string[] {
    if (!ref) { return []; }
    const nums = new Set<string>();
    for (const m of plainText(ref).matchAll(/\b(?:section|sec\.?|chapter|ch\.?)\s*(\d+(?:\.\d+)*)/gi)) { nums.add(m[1]); }
    // A bare leading number ("4.2 Mapping", "4.2") is a section number too.
    const lead = /^\s*(\d+(?:\.\d+)*)\b/.exec(ref);
    if (lead) { nums.add(lead[1]); }
    return [...nums];
}

function headingNumber(path: string): string[] {
    return path.split(' › ').map(p => /^\s*(?:section\s+)?(\d+(?:\.\d+)*)\.?(?:\s|$)/i.exec(p)?.[1]).filter((x): x is string => !!x);
}

/** Heading text for comparison: words only, without a leading section number. */
const headingWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim().replace(/^\d+(?:\.\d+)*\.?\s+/, '');

/** True when an LLD reference names this section by its heading ("Catch Block, Terminate" → "Catch Block"). */
function namesHeading(refs: string[], path: string): boolean {
    const title = headingWords(path.split(' › ').pop() ?? '');
    return title.length >= 6 && refs.some(r => ` ${headingWords(r)} `.includes(` ${title} `));
}

/** True when a heading of the path starts with the reference: "Workflow 2 step 7" and "Workflow 2: wf-Orders (…)". */
function startsHeading(refs: string[], path: string): boolean {
    const starts = refs.map(r => headingWords(r.replace(/\b(?:step|item|row|paragraph)s?\b.*$/i, ''))).filter(r => r.length >= 6);
    return starts.length > 0 && path.split(' › ').some(p => { const t = `${headingWords(p)} `; return starts.some(r => t.startsWith(`${r} `)); });
}

/**
 * The sections a step template cites, in document order: by number ("4.2" also brings its subsections), by full
 * heading, or by how a heading starts ("Workflow 2 step 7" → "Workflow 2: wf-Orders (Service Bus → SAP)").
 */
export function citedSections(refs: string[], sections: DocSection[]): DocSection[] {
    const nums = new Set(refs.flatMap(r => sectionNumbers(r)));
    return sections.filter(s => headingNumber(s.path).some(n => nums.has(n)) || namesHeading(refs, s.path) || startsHeading(refs, s.path));
}

/** Headings that hold no buildable requirement (front matter, glossary, history, appendices). */
export const NOT_REQUIREMENT = /^(?:\d+(?:\.\d+)*\.?\s*)?(?:introduction|overview|purpose|scope|audience|glossary|abbreviations?|acronyms|definitions|terminology|revision|versions?|version history|document (?:control|history|information|details)|change (?:log|history)|references?|related documents|appendi(?:x|ces)|annex|table of contents|contents|approvals?|sign[- ]?off|reviewers?|distribution|contacts?|stakeholders?|out of scope|open (?:issues|points|questions|topics)|assumptions|risks?|(?:start of document))\b/i;

/**
 * LLD sections none of `refs` cites. A design states limits, variables, logging and naming once for the whole
 * workflow ("Trigger concurrency: 10 runs" under "Volumetrics"), so no step's template names that section and a
 * prompt with only the cited ones would never hold it. A section whose heading names another workflow is that
 * workflow's own.
 */
export function uncitedSections(refs: string[], sections: DocSection[], workflow?: string): DocSection[] {
    const cited = new Set(citedSections(refs, sections).map(s => s.order));
    const own = workflow?.toLowerCase();
    const others = (path: string) => { const names = path.toLowerCase().match(/\bpl[-_][\w-]+/g); return !!own && !!names && !names.includes(own); };
    return sections.filter(s => s.role === 'lld' && !cited.has(s.order) && !others(s.path) && !s.path.split(' › ').some(p => NOT_REQUIREMENT.test(p.trim())));
}

/** Sections the answer says it still needs ("<TODO:see LLD Section 4.2>") that exist and are not in `shown`. */
export function sectionsAskedFor(answer: unknown, sections: DocSection[], shown: DocSection[]): DocSection[] {
    const refs = [...JSON.stringify(answer ?? '').matchAll(/<TODO:\s*see (?:the )?LLD\s+([^>]{2,160})>/gi)].map(m => m[1].trim());
    if (!refs.length) { return []; }
    const nums = refs.flatMap(r => sectionNumbers(r));
    const have = new Set(shown.map(s => s.order));
    return sections.filter(s => !have.has(s.order) && (namesHeading(refs, s.path) || headingNumber(s.path).some(n => nums.includes(n))));
}

export interface StepQuery {
    /** The outline item's LLD reference (e.g. "Section 4 step 2"), or those of every item a request covers. */
    lldRef?: string | string[];
    /** Step title, notes, candidate titles, container, feedback — the vocabulary to match. */
    text: string;
}

/** Token statistics of one section list (built once per list: a prompt build selects from it several times). */
interface SectionIndex {
    size: number;
    first: DocSection;
    last: DocSection;
    /** Exact tokens per section (heading words count three times). */
    tf: Array<Map<string, number>>;
    /** Parts of mixed-case identifiers per section ("SalesOrderQueue" → sales, order, queue), headings ×3. */
    parts: Array<Map<string, number>>;
    lengths: number[];
    avgLen: number;
    /** Sections with the exact token. */
    df: Map<string, number>;
    /** Sections with the word as a token or an identifier part. */
    dfAny: Map<string, number>;
    vocab: Vocabulary;
}

const SECTION_INDEX = new WeakMap<DocSection[], SectionIndex>();

function sectionIndex(sections: DocSection[]): SectionIndex {
    const hit = SECTION_INDEX.get(sections);
    if (hit && hit.size === sections.length && hit.first === sections[0] && hit.last === sections[sections.length - 1]) { return hit; }
    const count = (texts: Array<[string, number]>, split: (t: string) => string[]) => {
        const m = new Map<string, number>();
        for (const [text, w] of texts) { for (const t of split(text)) { m.set(t, (m.get(t) ?? 0) + w); } }
        return m;
    };
    const tf = sections.map(s => count([[s.text, 1], [s.path, 3]], tokenize));
    const parts = sections.map(s => count([[s.text, 1], [s.path, 3]], identifierParts));
    const lengths = tf.map(m => [...m.values()].reduce((a, b) => a + b, 0));
    const avgLen = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
    const df = new Map<string, number>();
    const dfAny = new Map<string, number>();
    for (let i = 0; i < sections.length; i++) {
        for (const t of tf[i].keys()) { df.set(t, (df.get(t) ?? 0) + 1); dfAny.set(t, (dfAny.get(t) ?? 0) + 1); }
        for (const t of parts[i].keys()) { if (!tf[i].has(t)) { dfAny.set(t, (dfAny.get(t) ?? 0) + 1); } }
    }
    const index: SectionIndex = { size: sections.length, first: sections[0], last: sections[sections.length - 1], tf, parts, lengths, avgLen, df, dfAny, vocab: new Vocabulary(dfAny.keys()) };
    SECTION_INDEX.set(sections, index);
    return index;
}

/**
 * The most relevant sections for one step, within `budget` characters, in document order.
 * Score = BM25 over section text (heading words count three times) + a strong boost for the
 * section the lldRef names; supporting documents weigh a little less than the LLD.
 * A query word a section does not contain as written can still count, at a reduced weight,
 * through a word with the same stem, an identifier part, a joined pair of words, a synonym or
 * close spelling (shared/retrieval); an exact match is never reduced.
 * `overhead`: characters a section costs besides its text (sectionOverhead when it is rendered with its header).
 */
export function selectSections(sections: DocSection[], q: StepQuery, budget: number, overhead: (s: DocSection) => number = () => 0): DocSection[] {
    if (!sections.length || budget <= 0) { return []; }
    const refList = (Array.isArray(q.lldRef) ? q.lldRef : [q.lldRef ?? '']).filter(Boolean);
    const raw = `${q.text} ${refList.join(' ')}`;
    const qTokens = [...new Set(tokenize(raw))];
    const ix = sectionIndex(sections);
    const { tf: docTokens, parts, lengths, avgLen, df, dfAny } = ix;
    const n = sections.length;
    const refs = refList.flatMap(r => sectionNumbers(r));
    const expansions = new Map(qTokens.map(t => [t, ix.vocab.expand(t)]));
    const extras = queryExtras(raw, new Set(qTokens)).filter(x => ix.vocab.has(x.term));

    const scored = sections.map((s, i) => {
        let score = 0;
        const tf = docTokens[i];
        const bm25 = (f: number, d: number) => {
            const idf = Math.log(1 + (n - d + 0.5) / (d + 0.5));
            return idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * lengths[i] / Math.max(1, avgLen)));
        };
        for (const t of qTokens) {
            const f = tf.get(t);
            if (!f) { continue; }
            score += bm25(f, df.get(t) ?? 0);
        }
        // Soft layer: only for query words the section does not contain as written. A synonym or a
        // close spelling only strengthens a section that matches otherwise (exactly, by stem or by
        // identifier part): it never brings in an unrelated section on its own.
        let qualified = score > 0;
        const freq = (w: string) => (tf.get(w) ?? 0) + (parts[i].get(w) ?? 0);
        for (const t of qTokens) {
            if (tf.get(t)) { continue; }
            const pf = parts[i].get(t);
            let best = pf ? SOFT_WEIGHT.part * bm25(pf, dfAny.get(t) ?? 1) : 0;
            if (pf) { qualified = true; }
            for (const x of expansions.get(t) ?? []) {
                const f = freq(x.word);
                if (!f) { continue; }
                best = Math.max(best, x.weight * bm25(f, dfAny.get(x.word) ?? 1));
                if (x.relation === 'stem') { qualified = true; }
            }
            score += best;
        }
        for (const x of extras) {
            if (extraCovered(x, w => !!tf.get(w))) { continue; }
            const f = freq(x.term);
            if (f) { score += SOFT_WEIGHT[x.relation] * bm25(f, dfAny.get(x.term) ?? 1); qualified = true; }
        }
        if (!qualified) { score = 0; }
        const nums = headingNumber(s.path);
        // "Section 4" matches section 4 and its subsections (their path starts with "4 …"); "4.2" only 4.2 and below.
        if (refs.some(r => nums.includes(r))) { score += 100; }
        // An LLD without section numbers is referred to by its headings.
        else if (namesHeading(refList, s.path) || startsHeading(refList, s.path)) { score += 60; }
        if (s.role !== 'lld') { score *= 0.85; }
        // A guideline page's priority (high / must count more, low less).
        if (s.priority) { score *= PRIORITY_WEIGHT[s.priority]; }
        return { s, score };
    }).filter(x => x.score > 0);

    scored.sort((a, b) => b.score - a.score || a.s.order - b.s.order);
    const picked: DocSection[] = [];
    let left = budget;
    for (const { s } of scored) {
        if (left < 600) { break; }
        const extra = overhead(s);
        if (s.text.length + extra <= left) { picked.push(s); left -= s.text.length + extra; continue; }
        if (left - extra >= 1_500) {
            const room = left - extra;
            picked.push({ ...s, text: `${s.text.slice(0, room - 80)}\n[... section truncated: ${s.text.length - room + 80} more characters ...]` });
            left = 0;
        }
    }
    return picked.sort((a, b) => a.order - b.order);
}

/** Characters renderSections adds around a section's text (header, neighbours, image note). */
export function sectionOverhead(s: DocSection, brief = false): number {
    return renderSections([s], brief).length - s.text.length + 2;
}

/**
 * Selected sections as prompt text. `brief`: without the names of the neighbouring sections — for a step
 * whose template already says what comes before and after it.
 */
export function renderSections(sections: DocSection[], brief = false): string {
    return sections.map(s => {
        const neighbours = brief ? '' : [s.prev ? `previous: ${s.prev}` : null, s.next ? `next: ${s.next}` : null].filter(Boolean).join(' | ');
        const header = `<<<SECTION ${s.label ?? s.doc} › ${s.path}${s.part ? ` (${s.part})` : ''} [${s.role === 'lld' ? 'LLD — the only source of business tokens' : 'supporting document'}]`
            + (neighbours ? ` (${neighbours} — ask for it by name if the order/sequence with this section matters and it was not quoted)` : '');
        const imageNote = s.images?.length
            ? `\n[This section names ${s.images.length} image(s) you cannot see: ${s.images.join('; ')} — treat the caption as a hint only; never infer a value, field or step that only the picture would show.]`
            : '';
        return `${header}\n${s.text}${imageNote}\n>>>`;
    }).join('\n\n');
}
