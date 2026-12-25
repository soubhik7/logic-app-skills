/**
 * Token use of every build session: each session is archived when a new one starts (or its numbers
 * are cleared), so the tracker shows this session from zero and, next to it, all sessions so far.
 * Kept in VS Code global state (this machine only, across workspaces). Pure — no vscode import.
 */
import type { TokenHistoryView, TokenSessionView, TokenTotalsView } from '../shared/types';

const MAX_SESSIONS = 200;

export function zeroTotals(): TokenTotalsView {
    return { requests: 0, localHits: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, savedTokens: 0, estimated: false, costUsd: 0, savedUsd: 0, unpricedCalls: 0, unpricedHits: 0 };
}

export function addTotals(a: TokenTotalsView, b: TokenTotalsView): TokenTotalsView {
    return {
        requests: a.requests + b.requests,
        localHits: a.localHits + b.localHits,
        inputTokens: a.inputTokens + b.inputTokens,
        outputTokens: a.outputTokens + b.outputTokens,
        cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
        cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
        savedTokens: a.savedTokens + b.savedTokens,
        estimated: a.estimated || b.estimated,
        costUsd: a.costUsd + b.costUsd,
        savedUsd: a.savedUsd + b.savedUsd,
        unpricedCalls: a.unpricedCalls + b.unpricedCalls,
        unpricedHits: (a.unpricedHits ?? 0) + (b.unpricedHits ?? 0),
    };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Totals from storage: numbers stay finite numbers, the estimate flag a boolean. */
function cleanTotals(t: Partial<TokenTotalsView>): TokenTotalsView {
    const out = zeroTotals();
    for (const k of Object.keys(out) as Array<keyof TokenTotalsView>) {
        (out as unknown as Record<string, unknown>)[k] = k === 'estimated' ? !!t.estimated : num(t[k]);
    }
    return out;
}

function cleanRecord(x: unknown): TokenSessionView | undefined {
    const r = x as Partial<TokenSessionView> | undefined;
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.startedAt !== 'number' || !r.totals || typeof r.totals !== 'object') { return undefined; }
    const t = r.totals as Partial<TokenTotalsView>;
    return {
        id: r.id,
        sessionId: typeof r.sessionId === 'string' ? r.sessionId : '',
        title: typeof r.title === 'string' ? r.title.slice(0, 160) : 'Session',
        ...(typeof r.project === 'string' ? { project: r.project.slice(0, 120) } : {}),
        ...(typeof r.workspace === 'string' ? { workspace: r.workspace.slice(0, 120) } : {}),
        startedAt: r.startedAt,
        ...(typeof r.endedAt === 'number' ? { endedAt: r.endedAt } : {}),
        ...(r.endedBy === 'new-session' || r.endedBy === 'cleared' || r.endedBy === 'restored' ? { endedBy: r.endedBy } : {}),
        totals: cleanTotals(t),
        engines: Array.isArray(r.engines) ? r.engines.filter((e): e is string => typeof e === 'string').slice(0, 10) : [],
        calls: num(r.calls),
        ...(typeof r.skillsSeen === 'number' ? { skillsSeen: r.skillsSeen } : {}),
        ...(typeof r.entriesSeen === 'number' ? { entriesSeen: r.entriesSeen } : {}),
        ...(typeof r.steps === 'number' ? { steps: r.steps } : {}),
    };
}

export class TokenHistory {
    private sessions: TokenSessionView[] = [];

    constructor(saved?: unknown) {
        const list = (saved as { v?: number; sessions?: unknown[] } | undefined)?.sessions;
        if (Array.isArray(list)) { this.sessions = list.map(cleanRecord).filter((x): x is TokenSessionView => !!x).slice(0, MAX_SESSIONS); }
    }

    get count(): number { return this.sessions.length; }

    /** Archives a finished session (newest first). */
    add(record: TokenSessionView, endedBy: NonNullable<TokenSessionView['endedBy']>, at = Date.now()): void {
        const { current: _current, ...rest } = record;
        const r: TokenSessionView = { ...rest, endedAt: at, endedBy };
        this.sessions = [r, ...this.sessions.filter(s => s.id !== r.id)].slice(0, MAX_SESSIONS);
    }

    clear(): void { this.sessions = []; }

    snapshot(): { v: 1; sessions: TokenSessionView[] } {
        return { v: 1, sessions: this.sessions };
    }

    /** The history with the current session on top and the all-sessions total. */
    view(current?: TokenSessionView): TokenHistoryView {
        const sessions = current ? [{ ...current, current: true }, ...this.sessions] : [...this.sessions];
        const allTime = sessions.reduce((acc, s) => addTotals(acc, s.totals), zeroTotals());
        const since = sessions.length ? Math.min(...sessions.map(s => s.startedAt)) : undefined;
        return { sessions, allTime, ...(since !== undefined ? { since } : {}) };
    }
}
