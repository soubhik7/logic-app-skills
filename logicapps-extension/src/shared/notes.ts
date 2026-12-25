/**
 * Sticky notes on the canvas, as the Logic Apps designer keeps them: `definition.metadata.notes`, one entry per
 * note with its text (Markdown), colour, position and width (LogicAppsUX `logic-apps-shared/utils/helpers/notes.ts`,
 * MIT, © Microsoft). Anything under `metadata.notes` that is not shaped like a note is foreign and is left alone.
 */

export interface Note {
    content: string;
    color: string;
    metadata: { position: { x: number; y: number }; width: number; height: number };
}

export const DEFAULT_NOTE_SIZE = { width: 200, height: 140 };
export const DEFAULT_NOTE_COLOR = '#FFFBCC';
/** The designer's swatches: yellow, blue, green, red, purple, white. */
export const NOTE_COLORS = ['#FFFBCC', '#CCE5FF', '#CCFFCC', '#FFCCCC', '#E0CCFF', '#FFFFFF'] as const;

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** A note always has a string `content`. */
export const isNoteLike = (v: unknown): v is Record<string, unknown> & { content: string } => isPlain(v) && typeof v.content === 'string';

/** The well-formed notes of `definition.metadata.notes`, with defaults filled in. */
export function notesOf(definition: unknown): Record<string, Note> {
    const meta = isPlain(definition) && isPlain(definition.metadata) ? definition.metadata : undefined;
    const raw = meta?.notes;
    const out: Record<string, Note> = {};
    if (!isPlain(raw)) { return out; }
    for (const [id, v] of Object.entries(raw)) {
        if (!isNoteLike(v)) { continue; }
        const m = isPlain(v.metadata) ? v.metadata : {};
        const p = isPlain(m.position) ? m.position : {};
        out[id] = {
            content: v.content,
            color: typeof v.color === 'string' ? v.color : DEFAULT_NOTE_COLOR,
            metadata: { position: { x: num(p.x, 0), y: num(p.y, 0) }, width: num(m.width, DEFAULT_NOTE_SIZE.width), height: num(m.height, DEFAULT_NOTE_SIZE.height) },
        };
    }
    return out;
}

/**
 * A copy of the definition without its sticky notes (for anything sent to a model). Other `metadata`
 * entries stay; foreign entries under `metadata.notes` are kept too — only well-formed notes go.
 */
export function withoutNotes<T extends Record<string, unknown>>(definition: T): T {
    const meta = definition.metadata;
    if (!isPlain(meta) || !isPlain(meta.notes) || !Object.values(meta.notes).some(isNoteLike)) { return definition; }
    const keep = Object.fromEntries(Object.entries(meta.notes).filter(([, v]) => !isNoteLike(v)));
    const metadata: Record<string, unknown> = { ...meta };
    if (Object.keys(keep).length) { metadata.notes = keep; } else { delete metadata.notes; }
    const out: Record<string, unknown> = { ...definition };
    if (Object.keys(metadata).length) { out.metadata = metadata; } else { delete out.metadata; }
    return out as T;
}

/** A note's text as one line for lists and tooltips (Markdown marks removed). */
export function noteTitle(note: Note, max = 60): string {
    const t = note.content.replace(/[#*_`>~\[\]]/g, '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
