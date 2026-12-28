import type { ReactNode } from 'react';
import {
    ArrowRightLeft, Variable, Webhook, Workflow, Filter, Repeat, GitBranch, Clock, Database, Globe, Search, FileSearch, RotateCw,
    OctagonX, FileCode, Zap, BookOpen, ListTree, ShieldCheck, Trash2, Calendar, Cog, Terminal, Network, type LucideIcon,
} from 'lucide-react';
import { OP_ICONS, FLUENT_16, type OpIconId, type FluentId } from './icons/logicapps';

/** ADF has no per-step connector icon: a step's linked service is not part of its definition. */
export function connectorIcon(_definition?: unknown): OpIconId | undefined {
    return undefined;
}

/** Which of the bundled generic icons an ADF trigger/activity shows. */
export function opIconId(type: string, _definition?: unknown): OpIconId {
    switch ((type || '').toLowerCase()) {
        case 'copy': case 'executedataflow': return 'batch';
        case 'lookup': case 'getmetadata': case 'filter': case 'validation': return 'dataOperations';
        case 'delete': case 'fail': return 'terminate';
        case 'foreach': return 'foreach';
        case 'ifcondition': return 'condition';
        case 'switch': return 'switch';
        case 'until': return 'until';
        case 'wait': return 'delay';
        case 'setvariable': case 'appendvariable': return 'variable';
        case 'executepipeline': return 'workflow';
        case 'webactivity': return 'http';
        case 'webhook': return 'webhook';
        case 'azurefunctionactivity': return 'function';
        case 'sqlserverstoredprocedure': case 'script': return 'sql';
        case 'databricksnotebook': case 'databrickssparkjar': case 'databrickssparkpython':
        case 'synapsenotebook': case 'sparkjob': case 'synapsesparkjob': return 'inlineCode';
        case 'scheduletrigger': case 'tumblingwindowtrigger': return 'schedule';
        case 'blobeventstrigger': case 'customeventstrigger': return 'azureblob';
        default: return 'connector';
    }
}

/** One of the designer's icons: a brand-coloured tile that fills its box (size is its own width otherwise). */
export function OpIcon({ id, size = 16 }: { id: OpIconId; size?: number }) {
    return <img className="op-img" src={OP_ICONS[id]} alt="" width={size} height={size} draggable={false} />;
}

/** Icon for a trigger/action: the one its designer shows for it. */
export function typeIcon(type: string, size = 16, definition?: unknown): ReactNode {
    return <OpIcon id={opIconId(type, definition)} size={size} />;
}

/** A Fluent UI System Icons glyph (16px regular) in currentColor: the designer's card badges. */
export function FluentIcon({ id, size = 16 }: { id: FluentId; size?: number }) {
    return (
        <svg className="fluent" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            {FLUENT_16[id].map((d, i) => <path key={i} d={d} fill="currentColor" />)}
        </svg>
    );
}

/** Activities that name their linked service themselves; Data Factory refuses them without one. */
const NEEDS_LINKED_SERVICE = new Set(['azurefunctionactivity', 'sqlserverstoredprocedure', 'script', 'databricksnotebook', 'databrickssparkjar', 'databrickssparkpython']);
/** Activities that work on a dataset, which names the linked service. */
const NEEDS_DATASET = new Set(['copy', 'lookup', 'getmetadata', 'delete', 'validation']);
const refName = (v: unknown): string[] => { const n = (v as { referenceName?: unknown } | undefined)?.referenceName; return typeof n === 'string' && n ? [n] : []; };

/**
 * The datasets or the linked service an activity uses, '' when it has none yet (the badge then says
 * one is required), undefined for an activity that needs none.
 */
export function connectionOf(type: string, definition?: unknown): string | undefined {
    const lt = (type || '').toLowerCase();
    const d = definition as { linkedServiceName?: unknown; typeProperties?: { dataset?: unknown }; inputs?: unknown; outputs?: unknown } | undefined;
    const list = (v: unknown) => (Array.isArray(v) ? v.flatMap(refName) : []);
    if (NEEDS_DATASET.has(lt)) { return [...new Set([...refName(d?.typeProperties?.dataset), ...list(d?.inputs), ...list(d?.outputs)])].join(', '); }
    const own = refName(d?.linkedServiceName).join('');
    return own || (NEEDS_LINKED_SERVICE.has(lt) ? '' : undefined);
}

type Policied = { policy?: { secureInput?: unknown; secureOutput?: unknown } };

/** Secure input or secure output is on (Settings › General): the lock badge. */
export function isSecureInOut(definition?: unknown): boolean {
    const p = (definition as Policied | undefined)?.policy;
    return p?.secureInput === true || p?.secureOutput === true;
}

/** The activity is deactivated ("state": "Inactive"): it does not run and is marked as `onInactiveMarkAs`. */
export function isInactive(definition?: unknown): boolean {
    return String((definition as { state?: unknown } | undefined)?.state ?? '').toLowerCase() === 'inactive';
}

/** Brand colour of an ADF trigger/activity type, in the groups ADF Studio uses. */
export function typeBrand(type: string, _definition?: unknown): string {
    switch ((type || '').toLowerCase()) {
        case 'copy': case 'executedataflow': return '#0078D4';
        case 'lookup': case 'getmetadata': case 'filter': case 'validation': case 'delete': return '#8C6CFF';
        case 'ifcondition': case 'switch': return '#484F58';
        case 'foreach': case 'until': return '#486991';
        case 'wait': case 'scheduletrigger': case 'tumblingwindowtrigger': return '#1F85FF';
        case 'setvariable': case 'appendvariable': return '#770BD6';
        case 'fail': return '#F41700';
        case 'executepipeline': return '#59B2D9';
        case 'webactivity': case 'webhook': return '#709727';
        case 'azurefunctionactivity': return '#3999C6';
        case 'sqlserverstoredprocedure': case 'script': return '#BA141A';
        case 'databricksnotebook': case 'databrickssparkjar': case 'databrickssparkpython':
        case 'synapsenotebook': case 'sparkjob': case 'synapsesparkjob': return '#BA5D00';
        case 'blobeventstrigger': case 'customeventstrigger': return '#804998';
        default: return '#4E4F4F';
    }
}

/** The label ADF Studio prints in the header of an activity card (and on the trigger chip). */
const ADF_LABELS: Record<string, string> = {
    copy: 'Copy data', executedataflow: 'Data flow', lookup: 'Lookup', getmetadata: 'Get Metadata', filter: 'Filter', validation: 'Validation',
    delete: 'Delete', foreach: 'ForEach', ifcondition: 'If Condition', switch: 'Switch', until: 'Until', wait: 'Wait',
    setvariable: 'Set variable', appendvariable: 'Append variable', fail: 'Fail', executepipeline: 'Execute Pipeline',
    webactivity: 'Web', webhook: 'Webhook', azurefunctionactivity: 'Azure Function', sqlserverstoredprocedure: 'Stored procedure', script: 'Script',
    databricksnotebook: 'Notebook', databrickssparkjar: 'Jar', databrickssparkpython: 'Python', synapsenotebook: 'Notebook',
    sparkjob: 'Spark job definition', synapsesparkjob: 'Spark job definition',
    scheduletrigger: 'Schedule', tumblingwindowtrigger: 'Tumbling window', blobeventstrigger: 'Storage events', customeventstrigger: 'Custom events',
};
export const adfLabel = (type: string): string => ADF_LABELS[(type || '').toLowerCase()] ?? type;

const GLYPHS: Record<string, LucideIcon> = {
    copy: ArrowRightLeft, executedataflow: Network, lookup: Search, getmetadata: FileSearch, filter: Filter, validation: ShieldCheck, delete: Trash2,
    foreach: Repeat, ifcondition: GitBranch, switch: ListTree, until: RotateCw, wait: Clock, setvariable: Variable, appendvariable: Variable,
    fail: OctagonX, executepipeline: Workflow, webactivity: Globe, webhook: Webhook, azurefunctionactivity: Zap, sqlserverstoredprocedure: Database,
    script: FileCode, databricksnotebook: BookOpen, databrickssparkjar: Cog, databrickssparkpython: Terminal, synapsenotebook: BookOpen,
    sparkjob: Cog, synapsesparkjob: Cog, scheduletrigger: Calendar, tumblingwindowtrigger: Calendar, blobeventstrigger: Zap, customeventstrigger: Zap,
};
/** The glyph of an ADF activity, drawn in its group colour (ADF Studio shows a plain pictogram, not a coloured tile). */
export function adfGlyph(type: string, size = 22): ReactNode {
    const Glyph = GLYPHS[(type || '').toLowerCase()] ?? Cog;
    return <Glyph size={size} strokeWidth={1.6} color={typeBrand(type)} aria-hidden="true" />;
}

/** The Activities pane of ADF Studio: the groups, in its order, with the activity types this builder can write. */
export const ADF_GROUPS: Array<{ id: string; label: string; items: string[] }> = [
    { id: 'move', label: 'Move & transform', items: ['Copy', 'ExecuteDataFlow'] },
    { id: 'function', label: 'Azure Function', items: ['AzureFunctionActivity'] },
    { id: 'databricks', label: 'Databricks', items: ['DatabricksNotebook', 'DatabricksSparkJar', 'DatabricksSparkPython'] },
    { id: 'synapse', label: 'Synapse', items: ['SynapseNotebook', 'SparkJob'] },
    { id: 'general', label: 'General', items: ['AppendVariable', 'Delete', 'ExecutePipeline', 'Fail', 'GetMetadata', 'Lookup', 'Script', 'SetVariable', 'SqlServerStoredProcedure', 'Validation', 'Wait', 'WebActivity', 'WebHook'] },
    { id: 'iteration', label: 'Iteration & conditionals', items: ['Filter', 'ForEach', 'IfCondition', 'Switch', 'Until'] },
];

export interface TierInfo { label: string; cls: string; hint: string }
type Tr = (key: any, vars?: Record<string, string | number>) => string;
export function tierInfo(t: Tr, tier: string | undefined, grounded = true): TierInfo {
    if (!grounded || !tier) { return { label: t('tier.none'), cls: 'tier-none', hint: t('tier.noneHint') }; }
    switch (tier) {
        case 'verifiedInRepo': return { label: t('tier.verified'), cls: 'tier-ok', hint: t('tier.verifiedHint') };
        case 'coreWdl': return { label: t('tier.core'), cls: 'tier-core', hint: t('tier.coreHint') };
        case 'documentedUnverified': return { label: t('tier.documented'), cls: 'tier-warn', hint: t('tier.documentedHint') };
        default: return { label: tier, cls: 'tier-warn', hint: t('tier.documentedHint') };
    }
}

/** Minimal JSON syntax highlighter (keys, strings, @expressions, numbers, literals, TODOs). */
export function highlightJson(text: string): ReactNode[] {
    const out: ReactNode[] = [];
    const rx = /("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|\b(true|false|null)\b/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let i = 0;
    while ((m = rx.exec(text))) {
        if (m.index > last) { out.push(text.slice(last, m.index)); }
        if (m[1]) {
            if (m[2]) {
                out.push(<span key={i++} className="j-key">{m[1]}</span>, m[2]);
            } else {
                const cls = m[1].includes('<TODO:') ? 'j-todo' : /^"@/.test(m[1]) || m[1].includes('@{') ? 'j-expr' : 'j-str';
                out.push(<span key={i++} className={cls}>{m[1]}</span>);
            }
        } else if (m[3]) {
            out.push(<span key={i++} className="j-num">{m[3]}</span>);
        } else if (m[4]) {
            out.push(<span key={i++} className="j-lit">{m[4]}</span>);
        }
        last = rx.lastIndex;
    }
    if (last < text.length) { out.push(text.slice(last)); }
    return out;
}

/** A duration as a clock: 0:07, 2:41, 1:03:20. */
export function clock(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000));
    const [h, m, r] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, String(s % 60).padStart(2, '0')];
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export function timeAgo(at: number): string {
    const s = Math.max(0, Math.round((Date.now() - at) / 1000));
    if (s < 60) { return `${s}s`; }
    if (s < 3600) { return `${Math.round(s / 60)}m`; }
    return new Date(at).toLocaleTimeString();
}

export function cx(...xs: Array<string | false | null | undefined>): string {
    return xs.filter(Boolean).join(' ');
}

/** A link from shared (untrusted) data: only plain https URLs are rendered as links. */
export function safeHttps(url: string | undefined): string | undefined {
    if (!url) { return undefined; }
    try { const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : undefined; } catch { return undefined; }
}
