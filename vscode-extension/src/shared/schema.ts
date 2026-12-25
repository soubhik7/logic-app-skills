/**
 * One definition for a structured AI answer. A shape gives three things that cannot drift apart:
 *   - the TypeScript type        `type StepTemplate = Infer<typeof STEP_TEMPLATE>`
 *   - the JSON schema            `STEP_TEMPLATE.json` (Claude output format, Gemini responseSchema)
 *   - the check of an answer     `STEP_TEMPLATE.read(value, path, issues)` — for every engine, also the
 *                                ones that only get the format as text (Copilot, watsonx, Bob)
 *
 * `read` never throws and always returns a value of the type; what was wrong is reported in `issues`,
 * so a wrong answer is visible instead of being replaced by a default silently.
 *
 * The schema languages have no "optional" that every engine supports, so every property is required in the
 * JSON schema and an empty string means "not given" (see `optional`).
 * Pure logic, no imports: also used by the webview's types.
 */
export type JsonSchema = Record<string, unknown>;

export interface ShapeIssue {
    /** Where in the answer: "workflows[0].steps[3].template.inputs[1].kind". */
    path: string;
    message: string;
}

export interface Shape<T> {
    readonly json: JsonSchema;
    /** Marks a property that may be missing from an answer (no issue is reported then). */
    readonly mayBeMissing?: boolean;
    read(value: unknown, path: string, issues: ShapeIssue[]): T;
}

export type Infer<S> = S extends Shape<infer T> ? T : never;

const typeName = (v: unknown): string => (v === undefined ? 'nothing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Text, trimmed and cut at `max` characters. A number is taken as its text. */
export function text(max = 2_000): Shape<string> {
    return {
        json: { type: 'string' },
        read(v, path, issues) {
            if (typeof v === 'string') { return v.trim().slice(0, max); }
            if (typeof v === 'number') { return String(v); }
            issues.push({ path, message: `expected text, got ${typeName(v)}` });
            return '';
        },
    };
}

export function flag(): Shape<boolean> {
    return {
        json: { type: 'boolean' },
        read(v, path, issues) {
            if (typeof v === 'boolean') { return v; }
            if (typeof v === 'string' && /^(true|false)$/i.test(v.trim())) { return v.trim().toLowerCase() === 'true'; }
            issues.push({ path, message: `expected true or false, got ${typeName(v)}` });
            return false;
        },
    };
}

export function integer(): Shape<number> {
    return {
        json: { type: 'integer' },
        read(v, path, issues) {
            const n = typeof v === 'string' && v.trim() ? Number(v) : v;
            if (typeof n === 'number' && Number.isInteger(n)) { return n; }
            issues.push({ path, message: `expected a whole number, got ${typeName(v)}` });
            return 0;
        },
    };
}

/** One of a fixed set of words (any case). Anything else is reported and becomes `fallback`. */
export function oneOf<const V extends readonly [string, ...string[]]>(values: V, fallback: V[number]): Shape<V[number]> {
    return {
        json: { type: 'string', enum: [...values] },
        read(v, path, issues) {
            const hit = typeof v === 'string' ? values.find(x => x.toLowerCase() === v.trim().toLowerCase()) : undefined;
            if (hit !== undefined) { return hit; }
            issues.push({ path, message: `expected one of ${values.join(', ')}, got ${typeof v === 'string' ? `"${v.slice(0, 40)}"` : typeName(v)}` });
            return fallback;
        },
    };
}

/** A list; more than `max` entries are cut and reported. */
export function list<T>(item: Shape<T>, max = 50): Shape<T[]> {
    return {
        json: { type: 'array', items: item.json },
        read(v, path, issues) {
            if (!Array.isArray(v)) { issues.push({ path, message: `expected a list, got ${typeName(v)}` }); return []; }
            if (v.length > max) { issues.push({ path, message: `${v.length} entries, only the first ${max} are used` }); }
            return v.slice(0, max).map((x, i) => item.read(x, `${path}[${i}]`, issues));
        },
    };
}

/** A value that may be missing: `undefined`, `null` and an empty text all mean "not given". */
export function optional<T>(inner: Shape<T>): Shape<T | undefined> {
    return {
        json: inner.json,
        mayBeMissing: true,
        read(v, path, issues) {
            if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) { return undefined; }
            return inner.read(v, path, issues);
        },
    };
}

type Shapes = Record<string, Shape<unknown>>;
type OptionalKeys<P extends Shapes> = { [K in keyof P]: undefined extends Infer<P[K]> ? K : never }[keyof P];
export type ObjectOf<P extends Shapes> =
    { [K in Exclude<keyof P, OptionalKeys<P>>]: Infer<P[K]> } & { [K in OptionalKeys<P>]?: Infer<P[K]> };

/** An object with exactly these properties. Properties that are not listed are ignored. */
export function object<P extends Shapes>(properties: P): Shape<ObjectOf<P>> {
    const keys = Object.keys(properties);
    return {
        json: { type: 'object', additionalProperties: false, required: keys, properties: Object.fromEntries(keys.map(k => [k, properties[k].json])) },
        read(v, path, issues) {
            const src = isRecord(v) ? v : {};
            if (!isRecord(v)) { issues.push({ path, message: `expected an object, got ${typeName(v)}` }); }
            const out: Record<string, unknown> = {};
            for (const k of keys) {
                const shape = properties[k];
                // An answer that is not an object at all is one issue, not one per property.
                const value = shape.read(src[k], path ? `${path}.${k}` : k, isRecord(v) ? issues : []);
                if (value !== undefined) { out[k] = value; }
            }
            return out as ObjectOf<P>;
        },
    };
}
