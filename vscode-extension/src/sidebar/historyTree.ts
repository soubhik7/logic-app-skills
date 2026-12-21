import * as vscode from 'vscode';
import type { BuilderController } from '../controller';
import type { TokenSessionView } from '../shared/types';

export class HistoryTreeItem extends vscode.TreeItem {
    constructor(public readonly session: TokenSessionView) {
        const isCurrent = !!session.current;
        super(session.title || 'Workflow Session', vscode.TreeItemCollapsibleState.None);

        const timeStr = formatRelativeTime(session.startedAt);
        const stepsStr = session.steps ? `${session.steps} step${session.steps === 1 ? '' : 's'}` : '';
        const enginesStr = session.engines?.length ? session.engines.map(e => e.split('/').pop() || e).join(', ') : '';

        const descParts: string[] = [];
        if (isCurrent) {
            descParts.push('Active');
        } else if (timeStr) {
            descParts.push(timeStr);
        }
        if (stepsStr) {
            descParts.push(stepsStr);
        }
        this.description = descParts.join(' · ');

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**${session.title || 'Workflow Session'}**\n\n`);
        if (session.project) {
            md.appendMarkdown(`- **Project:** ${session.project}\n`);
        }
        if (session.workspace) {
            md.appendMarkdown(`- **Workspace:** ${session.workspace}\n`);
        }
        md.appendMarkdown(`- **Started:** ${new Date(session.startedAt).toLocaleString()}\n`);
        if (session.endedAt) {
            md.appendMarkdown(`- **Ended:** ${new Date(session.endedAt).toLocaleString()}\n`);
        }
        if (session.steps !== undefined) {
            md.appendMarkdown(`- **Steps built:** ${session.steps}\n`);
        }
        if (enginesStr) {
            md.appendMarkdown(`- **AI Engines:** ${enginesStr}\n`);
        }
        if (session.totals?.requests) {
            md.appendMarkdown(`- **AI Requests:** ${session.totals.requests}\n`);
        }
        if (session.totals?.inputTokens || session.totals?.outputTokens) {
            const totalTokens = (session.totals.inputTokens || 0) + (session.totals.outputTokens || 0);
            md.appendMarkdown(`- **Tokens:** ${totalTokens.toLocaleString()}\n`);
        }
        if (session.totals?.costUsd) {
            md.appendMarkdown(`- **Estimated cost:** $${session.totals.costUsd.toFixed(4)}\n`);
        }
        if (session.snapshot) {
            md.appendMarkdown(`\n_Click to open what this session built: its workflows, steps, decisions and outline._`);
        }
        this.tooltip = md;

        this.iconPath = new vscode.ThemeIcon(isCurrent ? 'sparkle' : 'history');
        this.contextValue = isCurrent ? 'currentHistorySession' : 'historySession';
        // A finished session with a snapshot opens read-only in the builder; the others just open the builder.
        this.command = session.snapshot
            ? { command: 'logicAppBuilder.openSession', title: 'Open this session', arguments: [session.sessionId] }
            : { command: 'logicAppBuilder.open', title: 'Open Workflow Builder' };
    }
}

function formatRelativeTime(timestamp: number): string {
    const diffMs = Date.now() - timestamp;
    if (diffMs < 0 || isNaN(diffMs)) { return ''; }
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHour = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHour / 24);

    if (diffMin < 1) { return 'Just now'; }
    if (diffMin < 60) { return `${diffMin}m ago`; }
    if (diffHour < 24) { return `${diffHour}h ago`; }
    if (diffDay === 1) { return 'Yesterday'; }
    if (diffDay < 30) { return `${diffDay}d ago`; }
    return new Date(timestamp).toLocaleDateString();
}

export class HistoryTreeDataProvider implements vscode.TreeDataProvider<HistoryTreeItem>, vscode.Disposable {
    private readonly _onDidChangeTreeData = new vscode.EventEmitter<HistoryTreeItem | undefined | null | void>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
    private readonly disposables: vscode.Disposable[] = [];

    constructor(private readonly controller: BuilderController) {
        this.disposables.push(
            this.controller.onDidChange(() => this.refresh()),
            this._onDidChangeTreeData,
        );
    }

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: HistoryTreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: HistoryTreeItem): vscode.ProviderResult<HistoryTreeItem[]> {
        if (element) {
            return [];
        }
        const sessions = this.controller.getHistorySessions();
        if (!sessions.length) {
            return [];
        }
        return sessions.map(s => new HistoryTreeItem(s));
    }

    dispose(): void {
        for (const d of this.disposables) {
            d.dispose();
        }
    }
}
