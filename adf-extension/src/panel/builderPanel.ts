/**
 * The Workflow Builder webview panel. Same messaging pattern as the Liquid Template Debugger:
 * the webview sends { type: 'api', id, method, params } and gets { type: 'apiResponse', id, … };
 * the host pushes { type: 'state' } snapshots whenever the session changes. Messages posted
 * before the webview reports `ready` are queued, so nothing is lost to a startup race.
 */
import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import type { BuilderController } from '../controller';
import type { HostMessage } from '../shared/types';

export class BuilderPanel {
    public static current: BuilderPanel | undefined;
    private readonly disposables: vscode.Disposable[] = [];
    private ready = false;
    private queue: HostMessage[] = [];
    private disposed = false;
    private stateTimer: NodeJS.Timeout | undefined;

    public static show(context: vscode.ExtensionContext, controller: BuilderController): BuilderPanel {
        if (BuilderPanel.current) {
            BuilderPanel.current.panel.reveal(vscode.ViewColumn.One);
            return BuilderPanel.current;
        }
        const panel = vscode.window.createWebviewPanel('adfBuilder', 'ADF Pipeline Builder', vscode.ViewColumn.One, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
        });
        panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.png');
        BuilderPanel.current = new BuilderPanel(panel, context, controller);
        return BuilderPanel.current;
    }

    private constructor(private readonly panel: vscode.WebviewPanel, context: vscode.ExtensionContext, private readonly controller: BuilderController) {
        panel.webview.html = this.html(panel.webview, context.extensionUri);
        panel.onDidDispose(() => this.dispose(), null, this.disposables);
        this.disposables.push(controller.onDidChange(() => this.scheduleState()));
        panel.webview.onDidReceiveMessage(async (msg: unknown) => {
            if (!msg || typeof msg !== 'object') { return; }
            const m = msg as { type?: unknown; id?: unknown; method?: unknown; params?: unknown };
            if (m.type === 'ready') {
                this.ready = true;
                for (const q of this.queue.splice(0)) { this.post(q); }
                this.post({ type: 'state', state: controller.view() });
                return;
            }
            if (m.type !== 'api' || typeof m.method !== 'string') { return; }
            const id = typeof m.id === 'number' && Number.isSafeInteger(m.id) && m.id > 0 ? m.id : undefined;
            const params = m.params && typeof m.params === 'object' && !Array.isArray(m.params) ? m.params as Record<string, unknown> : {};
            try {
                const result = await controller.handleApi(m.method, params);
                if (id !== undefined) { this.post({ type: 'apiResponse', id, result }); }
            } catch (e) {
                if (id !== undefined) { this.post({ type: 'apiResponse', id, error: (e as Error).message ?? String(e) }); }
            }
        }, null, this.disposables);
    }

    public reveal(): void {
        if (!this.disposed) { this.panel.reveal(vscode.ViewColumn.One); }
    }

    /** Coalesces bursts of changes into one state push. */
    private scheduleState(): void {
        if (this.stateTimer) { return; }
        this.stateTimer = setTimeout(() => {
            this.stateTimer = undefined;
            this.postMessage({ type: 'state', state: this.controller.view() });
        }, 16);
    }

    public postMessage(msg: HostMessage): void {
        if (this.disposed) { return; }
        if (!this.ready) { if (msg.type !== 'state') { this.queue.push(msg); } return; }
        this.post(msg);
    }

    private post(msg: HostMessage): void {
        if (this.disposed) { return; }
        Promise.resolve(this.panel.webview.postMessage(msg)).catch(() => undefined);
    }

    public dispose(): void {
        if (this.disposed) { return; }
        this.disposed = true;
        BuilderPanel.current = undefined;
        if (this.stateTimer) { clearTimeout(this.stateTimer); }
        this.panel.dispose();
        while (this.disposables.length) { this.disposables.pop()?.dispose(); }
    }

    private html(webview: vscode.Webview, extensionUri: vscode.Uri): string {
        const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview', 'assets', 'index.js'));
        const style = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview', 'assets', 'index.css'));
        const nonce = randomBytes(16).toString('hex');
        const csp = [
            `default-src 'none'`,
            `style-src ${webview.cspSource}`,
            `script-src 'nonce-${nonce}'`,
            `font-src ${webview.cspSource}`,
            `img-src ${webview.cspSource} data:`,
        ].join('; ');
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${style}">
<title>ADF Pipeline Builder</title>
</head>
<body>
<div id="root"></div>
<script type="module" nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }
}
