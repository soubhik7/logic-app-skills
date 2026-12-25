/**
 * The designer's condition editor (LogicAppsUX query builder) for Condition and Until: an AND / OR
 * group of rows "value · operator · value", nested groups, a "New item" menu, and "Edit in advanced
 * mode" for an expression the builder cannot show (a string expression, an unsupported function).
 */
import { useEffect, useMemo, useState } from 'react';
import { Plus, MoreHorizontal, Trash2, ArrowUp, ArrowDown, Code2, ListTree } from 'lucide-react';
import { cx } from '../../util';
import type { Key } from '../../i18n';
import { asText, isObj, looseValue } from './model';
import { MenuButton, TokenInput, type PanelCtx } from './fields';

type Row = { kind: 'row'; op: string; left: unknown; right: unknown };
type Group = { kind: 'group'; op: 'and' | 'or'; items: Item[] };
type Item = Row | Group;

const BASE = ['contains', 'equals', 'greater', 'greaterOrEquals', 'less', 'lessOrEquals', 'startsWith', 'endsWith'];
const NEGATABLE = ['contains', 'equals', 'startsWith', 'endsWith'];
/** Operators in the designer's order: words for the text ones, symbols for the comparisons. */
const OPS: Array<{ value: string; label: string; key?: Key }> = [
    { value: 'contains', label: 'contains', key: 'cond.contains' },
    { value: 'not:contains', label: 'not contains', key: 'cond.notContains' },
    { value: 'equals', label: '=' },
    { value: 'not:equals', label: '≠' },
    { value: 'greater', label: '>' },
    { value: 'greaterOrEquals', label: '≥' },
    { value: 'less', label: '<' },
    { value: 'lessOrEquals', label: '≤' },
    { value: 'startsWith', label: 'starts with', key: 'cond.startsWith' },
    { value: 'not:startsWith', label: 'not starts with', key: 'cond.notStartsWith' },
    { value: 'endsWith', label: 'ends with', key: 'cond.endsWith' },
    { value: 'not:endsWith', label: 'not ends with', key: 'cond.notEndsWith' },
];

const canonical = (k: string) => BASE.find(b => b.toLowerCase() === k.toLowerCase());
const primitive = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

function parseItem(x: unknown): Item | undefined {
    if (!isObj(x)) { return undefined; }
    const keys = Object.keys(x);
    if (keys.length !== 1) { return undefined; }
    const k = keys[0];
    const v = x[k];
    const lk = k.toLowerCase();
    if ((lk === 'and' || lk === 'or') && Array.isArray(v)) {
        const items = v.map(parseItem);
        return items.every((i): i is Item => !!i) ? { kind: 'group', op: lk, items } : undefined;
    }
    if (lk === 'not' && isObj(v)) {
        const inner = parseItem(v);
        if (inner?.kind === 'row' && !inner.op.startsWith('not:') && NEGATABLE.includes(inner.op)) { return { ...inner, op: `not:${inner.op}` }; }
        return undefined;
    }
    const op = canonical(k);
    if (op && Array.isArray(v) && v.length === 2 && v.every(primitive)) { return { kind: 'row', op, left: v[0], right: v[1] }; }
    return undefined;
}

/** The builder's tree, or undefined when only the advanced editor can show the expression. */
export function parseCondition(expr: unknown): Group | undefined {
    if (expr === undefined || (isObj(expr) && !Object.keys(expr).length)) { return { kind: 'group', op: 'and', items: [emptyRow()] }; }
    const item = parseItem(expr);
    if (!item) { return undefined; }
    return item.kind === 'group' ? item : { kind: 'group', op: 'and', items: [item] };
}

function serializeItem(i: Item): unknown {
    if (i.kind === 'group') { return { [i.op]: i.items.map(serializeItem) }; }
    const [neg, base] = i.op.startsWith('not:') ? [true, i.op.slice(4)] : [false, i.op];
    const pred = { [base]: [i.left, i.right] };
    return neg ? { not: pred } : pred;
}
export const serializeCondition = (g: Group): unknown => serializeItem(g);

const emptyRow = (): Row => ({ kind: 'row', op: 'equals', left: '', right: '' });

type Edit = (g: Group) => void;

function RowView({ pctx, row, at, count, onChange, onDelete, onMove, label }: {
    pctx: PanelCtx; row: Row; at: number; count: number; onChange: (r: Row) => void; onDelete?: () => void; onMove: (d: -1 | 1) => void; label: string;
}) {
    const t = pctx.t;
    const opLabel = (o: (typeof OPS)[number]) => (o.key ? t(o.key) : o.label);
    return (
        <div className="qb-row">
            <span className="qb-hook" aria-hidden="true" />
            <div className="qb-row-content">
                <TokenInput pctx={pctx} value={asText(row.left)} label={`${label} ${at + 1} · ${t('cond.left')}`} placeholder={t('cond.choose')}
                    onCommit={v => onChange({ ...row, left: looseValue(v, row.left) })} />
                <select className="p-editor p-select qb-op" value={row.op} disabled={pctx.readOnly} aria-label={`${label} ${at + 1} · ${t('cond.operator')}`}
                    onChange={e => onChange({ ...row, op: e.target.value })}>
                    {OPS.map(o => <option key={o.value} value={o.value}>{opLabel(o)}</option>)}
                </select>
                <TokenInput pctx={pctx} value={asText(row.right)} label={`${label} ${at + 1} · ${t('cond.right')}`} placeholder={t('cond.choose')}
                    onCommit={v => onChange({ ...row, right: looseValue(v, row.right) })} />
            </div>
            {!pctx.readOnly && (
                <MenuButton label={t('cond.more')} icon={<MoreHorizontal size={15} />} items={[
                    { label: t('panel.delete'), icon: <Trash2 size={13} />, onClick: () => onDelete?.(), disabled: !onDelete, danger: true },
                    { label: t('cond.moveUp'), icon: <ArrowUp size={13} />, onClick: () => onMove(-1), disabled: at === 0 },
                    { label: t('cond.moveDown'), icon: <ArrowDown size={13} />, onClick: () => onMove(1), disabled: at === count - 1 },
                ]} />
            )}
        </div>
    );
}

function GroupView({ pctx, group, onChange, onDelete, root, label }: { pctx: PanelCtx; group: Group; onChange: Edit; onDelete?: () => void; root?: boolean; label: string }) {
    const t = pctx.t;
    const set = (i: number, item: Item | undefined) => {
        const items = [...group.items];
        if (item) { items[i] = item; } else { items.splice(i, 1); }
        onChange({ ...group, items: items.length ? items : [emptyRow()] });
    };
    const move = (i: number, d: -1 | 1) => {
        const items = [...group.items];
        const [x] = items.splice(i, 1);
        items.splice(i + d, 0, x);
        onChange({ ...group, items });
    };
    const lone = group.items.length === 1 && root;
    return (
        <div className={cx('qb-group', root && 'root')}>
            <div className="qb-andor">
                <select className="p-editor p-select" value={group.op} disabled={pctx.readOnly} aria-label={`${label} · ${t('cond.andOr')}`}
                    onChange={e => onChange({ ...group, op: e.target.value as 'and' | 'or' })}>
                    <option value="and">{t('cond.and')}</option>
                    <option value="or">{t('cond.or')}</option>
                </select>
                {!root && !pctx.readOnly && (
                    <MenuButton label={t('cond.more')} icon={<MoreHorizontal size={15} />} items={[
                        { label: t('panel.delete'), icon: <Trash2 size={13} />, onClick: () => onDelete?.(), danger: true },
                    ]} />
                )}
            </div>
            <div className="qb-items">
                {group.items.map((it, i) => (it.kind === 'row'
                    ? <RowView key={i} pctx={pctx} row={it} at={i} count={group.items.length} label={label} onChange={r => set(i, r)} onDelete={lone ? undefined : () => set(i, undefined)} onMove={d => move(i, d)} />
                    : (
                        <div key={i} className="qb-nested">
                            <span className="qb-hook" aria-hidden="true" />
                            <GroupView pctx={pctx} group={it} label={label} onChange={g => set(i, g)} onDelete={() => set(i, undefined)} />
                        </div>
                    )))}
                {!pctx.readOnly && (
                    <div className="qb-add">
                        <span className="qb-hook" aria-hidden="true" />
                        <MenuButton label={t('cond.newItem')} text={t('cond.newItem')} icon={<Plus size={13} />} className="btn sm ghost qb-new" items={[
                            { label: t('cond.addRow'), icon: <Plus size={13} />, onClick: () => onChange({ ...group, items: [...group.items, emptyRow()] }) },
                            { label: t('cond.addGroup'), icon: <ListTree size={13} />, onClick: () => onChange({ ...group, items: [...group.items, { kind: 'group', op: 'and', items: [emptyRow()] }] }) },
                        ]} />
                    </div>
                )}
            </div>
        </div>
    );
}

/** Condition / Until expression: the builder, or the raw expression in advanced mode. */
export function ConditionInput({ pctx, value, onCommit, label }: { pctx: PanelCtx; value: unknown; onCommit: (v: unknown) => void; label: string }) {
    const t = pctx.t;
    const parsed = useMemo(() => parseCondition(value), [value]);
    const [advanced, setAdvanced] = useState(!parsed);
    const [text, setText] = useState(() => (typeof value === 'string' ? value : JSON.stringify(value ?? {}, null, 2)));
    const [err, setErr] = useState<string>();
    useEffect(() => { setText(typeof value === 'string' ? value : JSON.stringify(value ?? {}, null, 2)); setErr(undefined); }, [value]);
    useEffect(() => { if (!parsed) { setAdvanced(true); } }, [parsed]);

    if (advanced || !parsed) {
        const commit = () => {
            const s = text.trim();
            if (!s) { return; }
            let next: unknown;
            if (s.startsWith('@')) { next = s; } else {
                try { next = JSON.parse(s); } catch (e) { setErr((e as Error).message); return; }
            }
            setErr(undefined);
            if (JSON.stringify(next) !== JSON.stringify(value)) { onCommit(next); }
        };
        return (
            <div className="stack" style={{ gap: 6 }}>
                <textarea className={cx('p-editor p-text mono multi', err && 'invalid')} rows={5} value={text} readOnly={pctx.readOnly} aria-label={label} spellCheck={false} dir="ltr"
                    onChange={e => setText(e.target.value)} onBlur={commit} />
                {err && <div className="p-error" role="alert" dir="ltr">{err}</div>}
                <button type="button" className="p-link" disabled={!parseCondition(value)} title={parseCondition(value) ? undefined : t('cond.tooComplex')}
                    onClick={() => setAdvanced(false)}><ListTree size={12} />{t('cond.basic')}</button>
                {!parseCondition(value) && <div className="p-hint">{t('cond.tooComplex')}</div>}
            </div>
        );
    }
    return (
        <div className="stack" style={{ gap: 6 }}>
            <div className="qb" role="group" aria-label={label}>
                <GroupView pctx={pctx} group={parsed} root label={label} onChange={g => onCommit(serializeCondition(g))} />
            </div>
            <button type="button" className="p-link" onClick={() => setAdvanced(true)}><Code2 size={12} />{t('cond.advanced')}</button>
        </div>
    );
}
