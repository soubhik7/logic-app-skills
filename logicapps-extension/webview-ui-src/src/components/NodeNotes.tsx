/**
 * Sticky notes on the canvas, after the Logic Apps designer's note node (LogicAppsUX): a coloured card with
 * Markdown text that can be dragged, resized sideways, recoloured and deleted. Notes live in
 * `definition.metadata.notes` of the workflow (see shared/notes) and pan and zoom with the workflow.
 * They are for the people reading the canvas: no model ever sees them.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import type { SessionView } from '@shared/types';
import { notesOf, NOTE_COLORS, type Note } from '@shared/notes';
import { act } from '../api';
import { useT } from '../i18n';
import { cx } from '../util';

/** **bold**, *italic* and `code` — nothing else, and never HTML. */
function inline(text: string): ReactNode[] {
    return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g).map((p, i) => {
        if (/^\*\*[^*\n]+\*\*$/.test(p)) { return <strong key={i}>{p.slice(2, -2)}</strong>; }
        if (/^`[^`\n]+`$/.test(p)) { return <code key={i}>{p.slice(1, -1)}</code>; }
        if (/^\*[^*\n]+\*$/.test(p)) { return <em key={i}>{p.slice(1, -1)}</em>; }
        return <Fragment key={i}>{p}</Fragment>;
    });
}

/** A small Markdown subset: headings (#), bullet lists (- or *), paragraphs; blank lines separate blocks. */
export function NoteMarkdown({ text }: { text: string }) {
    const blocks: ReactNode[] = [];
    let list: string[] = [];
    const flush = () => {
        if (list.length) { const items = list; list = []; blocks.push(<ul key={`l${blocks.length}`}>{items.map((x, i) => <li key={i}>{inline(x)}</li>)}</ul>); }
    };
    for (const line of text.split('\n')) {
        const li = /^\s*[-*]\s+(.*)$/.exec(line);
        if (li) { list.push(li[1]); continue; }
        flush();
        const h = /^(#{1,6})\s+(.*)$/.exec(line);
        if (h) { blocks.push(<div key={blocks.length} className="note-h">{inline(h[2])}</div>); }
        else if (line.trim()) { blocks.push(<p key={blocks.length}>{inline(line)}</p>); }
    }
    flush();
    return <>{blocks}</>;
}

function NoteCard({ id, note, autoEdit }: { id: string; note: Note; autoEdit: boolean }) {
    const t = useT();
    const root = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ x: number; y: number }>();
    const [editing, setEditing] = useState(autoEdit);
    const [draft, setDraft] = useState(note.content);
    const cancelled = useRef(false);
    const { x, y } = pos ?? note.metadata.position;
    // The saved position arrived: the live one is no longer needed.
    useEffect(() => { setPos(undefined); }, [note.metadata.position.x, note.metadata.position.y]);
    useEffect(() => { if (!editing) { setDraft(note.content); } }, [note.content, editing]);

    const commitText = () => {
        setEditing(false);
        if (cancelled.current) { cancelled.current = false; setDraft(note.content); return; }
        if (draft !== note.content) { void act('setNote', { id, content: draft }); }
    };

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        const el = root.current;
        if (!el || e.button !== 0 || editing || (e.target as Element).closest('button, textarea, .note-tools')) { return; }
        const r = el.getBoundingClientRect();
        const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
        // The native resize handle (bottom-right corner): let it work, then keep the new width.
        if (e.clientX > r.right - 18 * k && e.clientY > r.bottom - 18 * k) {
            const done = () => {
                window.removeEventListener('pointerup', done);
                const w = el.offsetWidth;
                if (Math.abs(w - note.metadata.width) > 2) { void act('setNote', { id, width: w }); }
            };
            window.addEventListener('pointerup', done);
            return;
        }
        const sx = e.clientX;
        const sy = e.clientY;
        const ox = note.metadata.position.x;
        const oy = note.metadata.position.y;
        let moved = false;
        let last = { x: ox, y: oy };
        const move = (ev: PointerEvent) => {
            const dx = ev.clientX - sx;
            const dy = ev.clientY - sy;
            if (!moved && Math.abs(dx) + Math.abs(dy) < 4) { return; }
            moved = true;
            last = { x: Math.round(ox + dx / k), y: Math.round(oy + dy / k) };
            setPos(last);
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            if (moved) { void act('setNote', { id, x: last.x, y: last.y }).then(ok => { if (!ok) { setPos(undefined); } }); }
            else { setEditing(true); }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };

    return (
        <div ref={root} className={cx('note', editing && 'editing')} data-no-pan data-note={id}
            style={{ left: x, top: y, width: note.metadata.width, background: note.color }}
            onClick={e => e.stopPropagation()} onPointerDown={onPointerDown}
            role="group" aria-label={t('note.label')}>
            {editing ? (
                <textarea className="note-text" autoFocus value={draft} placeholder={t('note.placeholder')} aria-label={t('note.label')} spellCheck={false}
                    maxLength={5000}
                    onFocus={e => e.currentTarget.setSelectionRange(draft.length, draft.length)}
                    onChange={e => setDraft(e.target.value)} onBlur={commitText}
                    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelled.current = true; e.currentTarget.blur(); } }} />
            ) : (
                <div className="note-body" dir="auto">{note.content.trim() ? <NoteMarkdown text={note.content} /> : <p className="note-empty">{t('note.placeholder')}</p>}</div>
            )}
            <div className="note-tools" role="toolbar" aria-label={t('note.tools')}>
                {NOTE_COLORS.map(c => (
                    <button key={c} type="button" className={cx('note-swatch', c.toLowerCase() === note.color.toLowerCase() && 'on')} style={{ background: c }}
                        aria-label={`${t('note.color')} ${c}`} aria-pressed={c.toLowerCase() === note.color.toLowerCase()} title={t('note.color')}
                        onClick={() => { if (c.toLowerCase() !== note.color.toLowerCase()) { void act('setNote', { id, color: c }); } }} />
                ))}
                <button type="button" className="note-del" aria-label={t('note.delete')} title={t('note.delete')} onClick={() => void act('removeNote', { id })}><Trash2 size={13} /></button>
            </div>
        </div>
    );
}

/** Every note of the workflow. `editId` opens that note for typing (a note just added). */
export function NotesLayer({ s, editId }: { s: SessionView; editId?: string }) {
    const notes = useMemo(() => notesOf(s.workflowJson.definition), [s.workflowJson]);
    return (
        <div className="notes-layer">
            {Object.entries(notes).map(([id, n]) => <NoteCard key={id} id={id} note={n} autoEdit={id === editId} />)}
        </div>
    );
}
