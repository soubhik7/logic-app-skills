import * as vscode from 'vscode';
import { BuilderController } from './controller';
import { BuilderPanel } from './panel/builderPanel';
import { registerParticipant } from './chat/participant';
import { registerTools } from './chat/tools';
import { HistoryTreeDataProvider } from './sidebar/historyTree';
import { wipeSessionWork } from './skills/secureCache';

let controller: BuilderController | undefined;

/** Returns the controller only to the integration tests (env var set by test/vscode/run.js) — never to other extensions. */
export function activate(context: vscode.ExtensionContext): { controller: BuilderController } | undefined {
    controller = new BuilderController(context);
    const c = controller;
    const open = () => BuilderPanel.show(context, c);
    c.revealPanel = () => { open(); };

    const historyProvider = new HistoryTreeDataProvider(c);

    context.subscriptions.push(
        historyProvider,
        vscode.window.registerTreeDataProvider('logicAppBuilder.history', historyProvider),
        vscode.commands.registerCommand('logicAppBuilder.clearHistory', async () => {
            const ok = await vscode.window.showWarningMessage('Clear all session history?', { modal: true }, 'Clear History');
            if (ok === 'Clear History') {
                c.clearTokenHistory();
            }
        }),
        vscode.commands.registerCommand('logicAppBuilder.refreshHistory', () => {
            historyProvider.refresh();
        }),
        c,
        vscode.commands.registerCommand('logicAppBuilder.open', () => { open(); }),
        // From the sidebar history: an earlier session, opened read-only in the panel.
        vscode.commands.registerCommand('logicAppBuilder.openSession', (sessionId?: unknown) => {
            if (typeof sessionId === 'string' && sessionId) { open().postMessage({ type: 'ui', open: 'session', sessionId }); } else { open(); }
        }),
        vscode.commands.registerCommand('logicAppBuilder.buildFromFile', async (uri?: vscode.Uri) => {
            const target = uri ?? vscode.window.activeTextEditor?.document.uri;
            open();
            if (!target || target.scheme !== 'file') { return; }
            try {
                await c.addDocumentFromFile(target.fsPath, 'lld');
            } catch (e) {
                void vscode.window.showErrorMessage(`Could not read the LLD: ${(e as Error).message}`);
            }
        }),
        vscode.commands.registerCommand('logicAppBuilder.newSession', async () => {
            const d = c.current.data;
            if (d.documents.length || d.steps.length) {
                const ok = await vscode.window.showWarningMessage('Start a new build session? The current documents and unsaved workflow are discarded.', { modal: true }, 'Start new session');
                if (ok !== 'Start new session') { return; }
            }
            c.newSession();
            open();
        }),
        vscode.commands.registerCommand('logicAppBuilder.openGuidelines', () => {
            open().postMessage({ type: 'ui', open: 'settings', tab: 'guidelines' });
        }),
        vscode.commands.registerCommand('logicAppBuilder.refreshGuidelines', async () => {
            await c.guidelines.refresh(true);
            const v = c.guidelines.view(() => 0);
            const bad = v.sources.filter(s => s.status === 'error').length;
            void vscode.window.showInformationMessage(`Logic App Builder: ${v.sources.length - bad} of ${v.sources.length} project guideline page(s) fetched${bad ? ` — ${bad} failed, see Settings ▸ Project guidelines` : ''}.`);
        }),
        vscode.commands.registerCommand('logicAppBuilder.addGuideline', async () => {
            const url = await vscode.window.showInputBox({ title: 'Add a project guideline page', prompt: 'GitHub wiki / file, Confluence page, Azure DevOps wiki page, any https page — or a workspace file path', placeHolder: 'https://mycompany.atlassian.net/wiki/spaces/INT/pages/123456/Integration+standards', ignoreFocusOut: true });
            if (!url) { return; }
            try {
                await c.guidelines.addSource(url);
                await c.guidelines.refresh(false);
            } catch (e) { void vscode.window.showErrorMessage((e as Error).message); }
        }),
        vscode.commands.registerCommand('logicAppBuilder.openSettings', (tab?: 'appearance' | 'ai' | 'guidelines' | 'learning' | 'language' | 'about') => {
            open().postMessage({ type: 'ui', open: 'settings', tab: tab ?? 'appearance' });
        }),
        vscode.commands.registerCommand('logicAppBuilder.selectAiEngine', () => {
            open().postMessage({ type: 'ui', open: 'settings', tab: 'ai' });
        }),
        vscode.commands.registerCommand('logicAppBuilder.showTokenTracker', () => {
            open().postMessage({ type: 'ui', open: 'tokens' });
        }),
        vscode.commands.registerCommand('logicAppBuilder.showSkillsTracker', () => {
            open().postMessage({ type: 'ui', open: 'skills' });
        }),
        vscode.commands.registerCommand('logicAppBuilder.showLearning', () => {
            open().postMessage({ type: 'ui', open: 'settings', tab: 'learning' });
        }),
        vscode.commands.registerCommand('logicAppBuilder.syncSkills', async () => {
            if (!c.learning.hubConfigured()) { void vscode.window.showWarningMessage('No skills hub is configured — set logicAppBuilder.hub.kind (folder or github), or run "Create Skills Hub in Folder…".'); return; }
            await c.learning.syncNow(true);
            const v = c.learning.view();
            void vscode.window.showInformationMessage(v.skills ? `Skills ${v.skills.version} from ${v.hub.label}` : `Skills hub: ${v.hub.error ?? 'not synced'}`);
        }),
        vscode.commands.registerCommand('logicAppBuilder.runSkillLearning', async () => {
            try {
                const r = await c.learning.runAgent(true);
                if (r?.error) { void vscode.window.showWarningMessage(`Skills learning: ${r.error}`); return; }
                if (r) { void vscode.window.showInformationMessage(`Skills learning: ${r.batchesAnalyzed} batches, ${r.clusters.filter(x => x.eligible).length} signal(s) acted on, ${r.proposals.filter(x => x.status === 'applied').length} change(s) published${r.release ? ` as ${r.release}` : r.pullRequest ? ` (${r.pullRequest})` : ''}.`); }
            } catch (e) { void vscode.window.showErrorMessage(`Skills learning: ${(e as Error).message}`); }
        }),
        vscode.commands.registerCommand('logicAppBuilder.createSkillsHub', () => c.learning.createFolderHub()),
        vscode.commands.registerCommand('logicAppBuilder.connectGitHubHub', () => c.learning.connectGitHub()),
        vscode.commands.registerCommand('logicAppBuilder.chooseGitHubAccount', () => c.learning.chooseGitHubAccount()),
        vscode.commands.registerCommand('logicAppBuilder.findSkillsHub', () => c.learning.setupHub()),
        vscode.commands.registerCommand('logicAppBuilder.showSharedObservations', () => c.learning.openPending()),
        vscode.commands.registerCommand('logicAppBuilder.judgeWorkflow', async () => {
            try { await c.judge(); open(); } catch (e) { void vscode.window.showErrorMessage(`Judges: ${(e as Error).message}`); }
        }),
        vscode.commands.registerCommand('logicAppBuilder.selectSkillsFolder', () => c.selectSkillsFolder()),
        vscode.commands.registerCommand('logicAppBuilder.clearAiCache', () => {
            c.clearResponseCache();
            void vscode.window.showInformationMessage('Logic App Builder: the local AI response cache was cleared — the next requests go to the AI engine again.');
        }),
        vscode.commands.registerCommand('logicAppBuilder.reloadSkills', () => {
            c.loadSkills();
            const s = c.skills?.summary();
            void vscode.window.showInformationMessage(s ? `Skills ${s.version}: ${s.skillCount} skills, ${s.entryCount} catalog entries (${s.source})` : 'Skills could not be loaded — see "Select Skills Folder…"');
        }),
        registerParticipant(context, c),
        ...registerTools(c),
    );
    return process.env.LOGICAPP_BUILDER_TEST === '1' && context.extensionMode === vscode.ExtensionMode.Test ? { controller: c } : undefined;
}

export function deactivate(): void {
    BuilderPanel.current?.dispose();
    controller = undefined;
    wipeSessionWork(); // remove any skills decrypted into the temp dir this session
}
