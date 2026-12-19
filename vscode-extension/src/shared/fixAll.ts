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
}

const whatOf = (placeholder: string): string => placeholder.slice('<TODO:'.length, -1).trim();

/** The placeholders of a workflow definition, in order of appearance, with the steps that hold each. */
export function collectTodoItems(definition: Obj): TodoItem[] {
    const items = new Map<string, TodoItem>();
    const scan = (v: unknown, step: string) => {
        if (typeof v === 'string') {
            for (const m of v.matchAll(TODO)) {
                const it = items.get(m[0]) ?? { placeholder: m[0], what: whatOf(m[0]), steps: [] };
                if (!it.steps.includes(step)) { it.steps.push(step); }
                items.set(m[0], it);
            }
        } else if (Array.isArray(v)) { v.forEach(x => scan(x, step)); }
        else if (isObj(v)) { Object.values(v).forEach(x => scan(x, step)); }
    };
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [name, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            // Only the step's own shape here; its children are visited under their own names.
            const { actions, else: els, cases, default: def, ...own } = a;
            scan(own, name);
            walk(actions);
            if (isObj(els)) { walk(els.actions); }
            if (isObj(cases)) { for (const c of Object.values(cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(def)) { walk(def.actions); }
        }
    };
    if (isObj(definition.triggers)) { for (const [n, t] of Object.entries(definition.triggers)) { scan(t, n); } }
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
