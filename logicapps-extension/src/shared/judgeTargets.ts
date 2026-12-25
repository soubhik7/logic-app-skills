/**
 * Which workflow nodes a judge criterion is about. Product-judge ids are LLD outline items (TRIGGER,
 * S2…) implemented by accepted steps; every judge cites JSON pointers into workflow.json
 * (/definition/actions/Try/actions/X/inputs/…) and sometimes bare action names. Pure — shared by the
 * webview and the tests.
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function nodeNames(def: Obj): Set<string> {
    const out = new Set<string>(isObj(def.triggers) ? Object.keys(def.triggers) : []);
    const walk = (acts: unknown) => {
        if (!isObj(acts)) { return; }
        for (const [n, a] of Object.entries(acts)) {
            if (!isObj(a)) { continue; }
            out.add(n);
            walk(a.actions);
            if (isObj(a.else)) { walk(a.else.actions); }
            if (isObj(a.cases)) { for (const c of Object.values(a.cases)) { if (isObj(c)) { walk(c.actions); } } }
            if (isObj(a.default)) { walk(a.default.actions); }
        }
    };
    walk(def.actions);
    return out;
}

const POINTER = /\/definition(?:\/[^\s/,;'"()<>[\]]+)+/g;
const unescape = (seg: string) => seg.replace(/~1/g, '/').replace(/~0/g, '~');

export function criterionTargets(
    def: Obj,
    c: { id: string; evidence: string; note?: string },
    ctx: { judge: 'product' | 'llm'; triggerName?: string; steps: Array<{ name: string; stepRef?: string }> },
): string[] {
    const names = nodeNames(def);
    const out: string[] = [];
    const add = (n?: string) => { if (n && names.has(n) && !out.includes(n)) { out.push(n); } };
    if (ctx.judge === 'product') {
        if (c.id.toUpperCase() === 'TRIGGER') { add(ctx.triggerName); }
        for (const s of ctx.steps) { if (s.stepRef && s.stepRef.toLowerCase() === c.id.toLowerCase()) { add(s.name); } }
    }
    const text = `${c.evidence} ${c.note ?? ''}`;
    for (const m of text.matchAll(POINTER)) {
        const segs = m[0].split('/');
        let deepest: string | undefined;
        for (let i = 0; i < segs.length - 1; i++) {
            if (segs[i] !== 'actions' && segs[i] !== 'triggers') { continue; }
            const n = unescape(segs[i + 1]);
            if (names.has(n)) { deepest = n; }
        }
        add(deepest);
    }
    if (!out.length) {
        // Plain names in the text, longest first so "Get_Item_2" wins over "Get_Item".
        for (const n of [...names].sort((a, b) => b.length - a.length)) {
            const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (!new RegExp(`(?<![\\w-])${esc}(?![\\w-])`).test(text)) { continue; }
            add(n);
            if (out.length >= 3) { break; }
        }
    }
    return out;
}
