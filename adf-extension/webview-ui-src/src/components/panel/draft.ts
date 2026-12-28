/**
 * The activity (or trigger) being edited in the configuration pane, as a draft that saves itself through the
 * host's editNode: every finished edit is one undoable step.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, toast } from '../../api';
import type { T } from '../../i18n';
import { clone, ownPart, type Obj } from './model';

/** Changes the draft in place; what changed is saved. */
export type Apply = (mutate: (d: Obj) => void) => void;

/**
 * The step's own definition as edited here (children left out: the host keeps them), saved in
 * order. While saves are on their way the panel keeps showing the edit; afterwards it follows the
 * canvas again (undo, an AI update), and a failed save puts back what the canvas has.
 */
export function useDraft(live: Obj | undefined, keepCases: boolean, name: string, onRenamed: (name: string) => void, t: T) {
    const base = useMemo(() => (live ? ownPart(live, keepCases) : undefined), [live, keepCases]);
    const baseText = useMemo(() => JSON.stringify(base ?? null), [base]);
    // The draft names the step it belongs to: when another step opens, the old draft
    // is never shown for it, not even for the render before the effects below replace it.
    const owner = (n: string) => (keepCases ? `${n}#cases` : n);
    const [state, setState] = useState<{ owner: string; value: Obj | undefined }>(() => ({ owner: owner(name), value: base }));
    const draftRef = useRef(base);
    const baseRef = useRef(base);
    const nameRef = useRef(name);
    const keepRef = useRef(keepCases);
    const pending = useRef(0);
    const movedWhilePending = useRef(false);
    const queue = useRef<Promise<void>>(Promise.resolve());
    /** Old name → new name, for saves queued before a rename finished. */
    const renamed = useRef(new Map<string, string>());
    /** The name a rename of ours is about to open (not another step: the draft stays). */
    const expected = useRef<string>();
    baseRef.current = base;
    keepRef.current = keepCases;

    /** Set from a rename's answer until the canvas (pushed a moment later) has the new name. */
    const awaiting = useRef(false);

    const setDraft = useCallback((value: Obj | undefined) => {
        setState({ owner: keepRef.current ? `${nameRef.current}#cases` : nameRef.current, value });
    }, []);
    const reset = useCallback(() => {
        // Never drop the draft in the moment between a rename's answer and the canvas update.
        if (!baseRef.current && (awaiting.current || expected.current)) { return; }
        draftRef.current = clone(baseRef.current);
        setDraft(draftRef.current);
    }, [setDraft]);
    const ownerName = state.owner.replace(/#cases$/, '');
    const owns = state.owner === owner(name) || (owner(renamed.current.get(ownerName) ?? '') === owner(name) && state.owner === owner(ownerName));
    const draft = owns ? state.value : base;
    useEffect(() => {
        nameRef.current = name;
        if (expected.current === name) {
            expected.current = undefined;
            if (!baseRef.current) { awaiting.current = true; } else if (pending.current > 0) { movedWhilePending.current = true; } else { reset(); }
            return;
        }
        awaiting.current = false;
        reset();
    }, [name, keepCases, reset]);
    useEffect(() => {
        if (base === undefined && awaiting.current) { return; }
        awaiting.current = false;
        if (pending.current > 0) { movedWhilePending.current = true; return; }
        reset();
    }, [baseText, reset]); // eslint-disable-line react-hooks/exhaustive-deps

    /** Queues one save; resolves to whether it was saved. */
    const send = useCallback((next: Obj, newName?: string): Promise<boolean> => {
        const from = nameRef.current;
        pending.current++;
        const done = queue.current.then(async () => {
            let failed = false;
            const current = renamed.current.get(from) ?? from;
            try {
                const r = await call<{ name: string }>('editNode', { name: current, newName, definitionText: JSON.stringify(next) });
                if (r.name !== current) {
                    renamed.current.set(from, r.name);
                    renamed.current.set(current, r.name);
                    if (nameRef.current === current) { nameRef.current = r.name; expected.current = r.name; onRenamed(r.name); }
                }
            } catch (e) {
                failed = true;
                toast((e as Error).message || t('p.notSaved'), 'error');
            } finally {
                pending.current--;
                if (pending.current === 0 && (failed || movedWhilePending.current)) { movedWhilePending.current = false; reset(); }
            }
            return !failed;
        });
        queue.current = done.then(() => undefined);
        return done;
    }, [onRenamed, reset, t]);

    const apply: Apply = useCallback(mutate => {
        if (!draftRef.current) { return; }
        const next = clone(draftRef.current);
        mutate(next);
        if (JSON.stringify(next) === JSON.stringify(draftRef.current)) { return; }
        draftRef.current = next;
        setDraft(next);
        void send(next);
    }, [send]);

    const rename = useCallback((newName: string) => (draftRef.current ? send(draftRef.current, newName) : Promise.resolve(false)), [send]);
    const replace = useCallback((next: Obj) => { draftRef.current = next; setDraft(next); return send(next); }, [send]);
    return { draft, apply, rename, replace };
}
