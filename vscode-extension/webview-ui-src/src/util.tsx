import type { ReactNode } from 'react';
import { OP_ICONS, FLUENT_16, type OpIconId, type FluentId } from './icons/logicapps';

type Def = { inputs?: { serviceProviderConfiguration?: { serviceProviderId?: unknown; connectionName?: unknown }; host?: { connection?: { referenceName?: unknown; name?: unknown } }; until?: unknown } };

/** Connectors whose designer icon is bundled, by service provider id or managed API name. */
const CONNECTOR_ICON: Record<string, OpIconId> = {
    azureblob: 'azureblob', servicebus: 'servicebus', sftp: 'sftp', sftpwithssh: 'sftp', sql: 'sql',
    azurecosmosdb: 'cosmosdb', documentdb: 'cosmosdb', mq: 'mq',
};
const CONNECTOR_BRAND: Partial<Record<OpIconId, string>> = {
    azureblob: '#804998', servicebus: '#59B4D9', sftp: '#E8BB00', sql: '#BA141A', cosmosdb: '#1C3A56', mq: '#005A9E',
};

/**
 * The connector a ServiceProvider / ApiConnection step uses, when its icon is bundled: the service
 * provider id ("/serviceProviders/serviceBus"), else the connection's reference name ("servicebus",
 * "servicebus-1") or the Consumption form ("@parameters('$connections')['sql']['connectionId']").
 */
export function connectorIcon(definition?: unknown): OpIconId | undefined {
    const inputs = (definition as Def | undefined)?.inputs;
    const sp = inputs?.serviceProviderConfiguration?.serviceProviderId;
    if (typeof sp === 'string' && sp) { return CONNECTOR_ICON[sp.split('/').pop()!.toLowerCase()]; }
    const conn = inputs?.host?.connection;
    const ref = typeof conn?.referenceName === 'string' ? conn.referenceName
        : typeof conn?.name === 'string' ? /\$connections'\]\s*\[\s*'([^']+)'/.exec(conn.name)?.[1] : undefined;
    const m = ref ? /^([a-z]+?)(?:[-_]?\d+)?$/.exec(ref.toLowerCase()) : null;
    return m ? CONNECTOR_ICON[m[1]] : undefined;
}

/** Which of the designer's icons a trigger/action shows (LogicAppsUX operation manifests). */
export function opIconId(type: string, definition?: unknown): OpIconId {
    switch ((type || '').toLowerCase()) {
        case 'request': return 'request';
        case 'response': return 'response';
        case 'http': return 'http';
        case 'httpwebhook': return 'webhook';
        case 'recurrence': case 'slidingwindow': return 'schedule';
        case 'wait': return (definition as Def | undefined)?.inputs?.until !== undefined ? 'delayUntil' : 'delay';
        case 'expression': return 'datetime';
        case 'initializevariable': case 'setvariable': case 'incrementvariable': case 'decrementvariable':
        case 'appendtoarrayvariable': case 'appendtostringvariable': return 'variable';
        case 'compose': return 'compose';
        case 'parsejson': case 'query': case 'select': case 'table': case 'join': return 'dataOperations';
        case 'if': return 'condition';
        case 'switch': return 'switch';
        case 'foreach': return 'foreach';
        case 'until': return 'until';
        case 'scope': return 'scope';
        case 'terminate': return 'terminate';
        case 'function': case 'invokefunction': return 'function';
        case 'workflow': return 'workflow';
        case 'javascriptcode': return 'javascript';
        case 'csharpscriptcode': case 'powershellcode': return 'inlineCode';
        case 'liquid': return 'liquid';
        case 'xslt': return 'xml';
        case 'xmlvalidation': return 'xmlValidation';
        case 'flatfiledecoding': return 'flatFileDecoding';
        case 'flatfileencoding': return 'flatFileEncoding';
        case 'integrationaccountartifactlookup': return 'artifactLookup';
        case 'batch': case 'sendtobatch': return 'batch';
        default: return connectorIcon(definition) ?? 'connector';
    }
}

/** One of the designer's icons: a brand-coloured tile that fills its box (size is its own width otherwise). */
export function OpIcon({ id, size = 16 }: { id: OpIconId; size?: number }) {
    return <img className="op-img" src={OP_ICONS[id]} alt="" width={size} height={size} draggable={false} />;
}

/** Icon for a trigger/action: the one the Azure Logic Apps designer shows for it. */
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

const CONNECTOR_TYPES = new Set(['serviceprovider', 'apiconnection', 'apiconnectionwebhook']);

/**
 * The connection a connector step uses, '' when it has none (the designer's "Connection required"),
 * undefined for a built-in operation, which needs no connection.
 */
export function connectionOf(type: string, definition?: unknown): string | undefined {
    if (!CONNECTOR_TYPES.has((type || '').toLowerCase())) { return undefined; }
    const inputs = (definition as Def | undefined)?.inputs;
    const sp = inputs?.serviceProviderConfiguration?.connectionName;
    if (typeof sp === 'string' && sp) { return sp; }
    const conn = inputs?.host?.connection;
    if (typeof conn?.referenceName === 'string' && conn.referenceName) { return conn.referenceName; }
    if (typeof conn?.name === 'string' && conn.name) { return /\$connections'\]\s*\[\s*'([^']+)'/.exec(conn.name)?.[1] ?? conn.name; }
    return '';
}

type Runtime = { runtimeConfiguration?: { secureData?: { properties?: unknown }; staticResult?: { staticResultOptions?: unknown } } };

/** Secure inputs or secure outputs is on (Settings › Security): the designer's lock badge. */
export function isSecureInOut(definition?: unknown): boolean {
    const p = (definition as Runtime | undefined)?.runtimeConfiguration?.secureData?.properties;
    return Array.isArray(p) && p.some(x => x === 'inputs' || x === 'outputs');
}

/** Static results ("Testing") are on for the step: the designer's beaker badge. */
export function hasStaticResult(definition?: unknown): boolean {
    return (definition as Runtime | undefined)?.runtimeConfiguration?.staticResult?.staticResultOptions === 'Enabled';
}

/**
 * Brand colour of a trigger/action type — the colours the Azure Logic Apps designer gives its
 * built-in operations (LogicAppsUX operation manifests); a bundled connector's comes from its icon,
 * every other connector gets the designer's neutral grey.
 */
export function typeBrand(type: string, definition?: unknown): string {
    const t = (type || '').toLowerCase();
    switch (t) {
        case 'request': case 'response': return '#007C89';
        case 'http': case 'httpwebhook': return '#709727';
        case 'recurrence': case 'slidingwindow': case 'wait': case 'expression': return '#1F85FF';
        case 'initializevariable': case 'setvariable': case 'incrementvariable': case 'decrementvariable':
        case 'appendtoarrayvariable': case 'appendtostringvariable': return '#770BD6';
        case 'compose': case 'parsejson': case 'query': case 'select': case 'table': case 'join': return '#8C6CFF';
        case 'liquid': case 'xslt': case 'xmlvalidation': return '#804998';
        case 'flatfiledecoding': case 'flatfileencoding': return '#E68A00';
        case 'integrationaccountartifactlookup': return '#F1F1F1';
        case 'batch': case 'sendtobatch': return '#2280CC';
        case 'if': case 'switch': return '#484F58';
        case 'foreach': case 'until': return '#486991';
        case 'scope': return '#8C3900';
        case 'terminate': return '#F41700';
        case 'javascriptcode': case 'csharpscriptcode': case 'powershellcode': return '#BA5D00';
        case 'invokefunction': case 'function': return '#3999C6';
        case 'workflow': return '#59B2D9';
        default: {
            const c = connectorIcon(definition);
            return (c && CONNECTOR_BRAND[c]) || '#4E4F4F';
        }
    }
}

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
