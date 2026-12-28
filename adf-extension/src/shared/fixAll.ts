/**
 * "Fix all": every <TODO:…> placeholder of the workflow on the canvas, grouped by text, with the steps that
 * hold it — and the replacement of the ones the user answered. Pure; shared by the webview and the host.
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

const TODO = /<TODO:[^>]*>/g;
const IS_TODO = /^<TODO:[^>]*>$/;

export interface TodoItem {
    /** The placeholder exactly as written: "<TODO:queue name>". */
    placeholder: string;
    /** What is missing: "queue name". */
    what: string;
    /** The steps (triggers and actions) that hold it. */
    steps: string[];
    /** A sensible value to start from, when one can be derived from what is missing and where it sits. */
    suggestion?: string;
}

const whatOf = (placeholder: string): string => placeholder.slice('<TODO:'.length, -1).trim();

/** A recommended value for a placeholder, from its text, the JSON key that holds it and the step type. */
export function suggestTodoValue(what: string, key: string | undefined, stepType: string | undefined): string | undefined {
    const text = `${what} ${key ?? ''}`.toLowerCase();
    if (/\bmethod\b/.test(text)) { return stepType === 'Request' ? 'POST' : 'GET'; }
    if (/relative\s*(request\s*)?(path|endpoint)|relativepath/.test(text)) { return '/'; }
    if (/schema|json example/.test(text)) { return '{"type":"object","properties":{}}'; }
    if (/frequency/.test(text)) { return 'Minute'; }
    if (/interval/.test(text)) { return '5'; }
    if (/timeout/.test(text)) { return 'PT1M'; }
    return undefined;
}

/**
 * A recommended answer for an open question. The AI's own proposedDefault wins (unless it is only a TODO
 * marker); otherwise a rule on the question text gives a safe starting value. Undefined when nothing fits.
 */
export function suggestQuestionValue(question: string, proposedDefault?: string): string | undefined {
    const given = proposedDefault?.trim();
    if (given && !/^<TODO/i.test(given)) { return given; }
    const q = question.toLowerCase();
    if (/workflow name|name of the workflow|domain, verb/.test(q)) { return 'PL_<Domain>_<Verb>_<Entity> (pipeline names follow standard.naming.pipelines)'; }
    if (/delay|wait|duration/.test(q)) { return '5 minutes'; }
    if (/response status|http response|error response/.test(q)) { return '200 OK with a JSON body on success; any other status fails the activity and starts the failure path'; }
    if (/logging|logger/.test(q)) { return 'Yes — use the standard common logger (start, delivered, failed)'; }
    if (/http method/.test(q)) { return 'POST'; }
    if (/relative (request )?(endpoint|path)/.test(q)) { return '/'; }
    if (/retry/.test(q)) { return 'Exponential retry, 3 attempts'; }
    if (/timeout/.test(q)) { return 'PT1M'; }
    if (/concurrency/.test(q)) { return '10'; }
    return undefined;
}

/** The placeholders of a workflow definition, in order of appearance, with the steps that hold each. */
export function collectTodoItems(definition: Obj): TodoItem[] {
    const items = new Map<string, TodoItem>();
    const scan = (v: unknown, step: string, type?: string, key?: string) => {
        if (typeof v === 'string') {
            for (const m of v.matchAll(TODO)) {
                let it = items.get(m[0]);
                if (!it) {
                    it = { placeholder: m[0], what: whatOf(m[0]), steps: [] };
                    const sg = suggestTodoValue(it.what, key, type);
                    if (sg) { it.suggestion = sg; }
                }
                if (!it.steps.includes(step)) { it.steps.push(step); }
                items.set(m[0], it);
            }
        } else if (Array.isArray(v)) { v.forEach(x => scan(x, step, type, key)); }
        else if (isObj(v)) { Object.entries(v).forEach(([k, x]) => scan(x, step, type, k)); }
    };
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [name, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            // Only the step's own shape here; its children are visited under their own names.
            const { actions, else: els, cases, default: def, ...own } = a;
            scan(own, name, typeof a.type === 'string' ? a.type : undefined);
            walk(actions);
            if (isObj(els)) { walk(els.actions); }
            if (isObj(cases)) { for (const c of Object.values(cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(def)) { walk(def.actions); }
        }
    };
    if (isObj(definition.triggers)) { for (const [n, t] of Object.entries(definition.triggers)) { scan(t, n, isObj(t) && typeof t.type === 'string' ? t.type : undefined); } }
    walk(definition.actions);
    return [...items.values()];
}

/**
 * Replaces each answered placeholder (placeholder → answer) in every string value of `value`. An empty or
 * blank answer leaves the placeholder. Returns a copy and how many placeholders were replaced.
 */
export function applyTodoAnswers<T>(value: T, answers: Record<string, string>): { value: T; replaced: number } {
    const given = Object.entries(answers).filter(([k, a]) => IS_TODO.test(k) && typeof a === 'string' && a.trim() !== '');
    let replaced = 0;
    const map = new Map(given.map(([k, a]) => [k, a.trim()]));
    const fix = (v: unknown): unknown => {
        if (typeof v === 'string') {
            return v.replace(TODO, m => { const a = map.get(m); if (a === undefined) { return m; } replaced++; return a; });
        }
        if (Array.isArray(v)) { return v.map(fix); }
        if (isObj(v)) { return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)])); }
        return v;
    };
    return { value: fix(value) as T, replaced };
}
