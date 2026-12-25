/**
 * Minimal in-memory `vscode` API for the controller integration test. The test runner aliases the
 * `vscode` module to this file. Only what the extension touches is implemented; `__test` exposes
 * hooks (fake Copilot model, registered commands/tools, the webview panel) to the test.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as path from 'path';

type Listener<T> = (e: T) => unknown;
export class EventEmitter<T = void> {
    private listeners: Listener<T>[] = [];
    event = (l: Listener<T>) => { this.listeners.push(l); return { dispose: () => { this.listeners = this.listeners.filter(x => x !== l); } }; };
    fire(e: T) { for (const l of [...this.listeners]) { l(e); } }
    dispose() { this.listeners = []; }
}

export class CancellationTokenSource {
    private emitter = new EventEmitter<void>();
    token = { isCancellationRequested: false, onCancellationRequested: this.emitter.event };
    cancel() { if (!this.token.isCancellationRequested) { this.token.isCancellationRequested = true; this.emitter.fire(); } }
    dispose() { /* noop */ }
}

export class Uri {
    constructor(public readonly fsPath: string, public readonly scheme = 'file') {}
    static file(p: string) { return new Uri(p); }
    /** Web pages only: kept as written. */
    static parse(value: string) { const u = new Uri(value); u.toString = () => value; return u; }
    static joinPath(u: Uri, ...parts: string[]) { return new Uri(path.join(u.fsPath, ...parts)); }
    toString() { return `file://${this.fsPath}`; }
}
export class Location { constructor(public uri: Uri, public range?: unknown) {} }

export enum ViewColumn { One = 1, Beside = -2 }
export enum ExtensionMode { Production = 1, Development = 2, Test = 3 }
export enum ProgressLocation { SourceControl = 1, Window = 10, Notification = 15 }
export enum ConfigurationTarget { Global = 1, Workspace = 2 }
export enum TreeItemCollapsibleState { None = 0, Collapsed = 1, Expanded = 2 }
export enum QuickPickItemKind { Separator = -1, Default = 0 }

export class TreeItem {
    description?: string;
    tooltip?: any;
    iconPath?: any;
    contextValue?: string;
    command?: any;
    constructor(public label: string, public collapsibleState?: TreeItemCollapsibleState) {}
}
export class ThemeIcon { constructor(public readonly id: string) {} }
export class MarkdownString {
    value = '';
    appendMarkdown(v: string) { this.value += v; return this; }
}

export class LanguageModelError extends Error {
    static NoPermissions = { name: 'NoPermissions' };
    static Blocked = { name: 'Blocked' };
    static NotFound = { name: 'NotFound' };
    code = '';
}
export const LanguageModelChatMessage = { User: (content: string) => ({ role: 'user', content }) };
export class LanguageModelTextPart { constructor(public value: string) {} }
export class LanguageModelToolResult { constructor(public content: LanguageModelTextPart[]) {} }

// ── Test hooks ──────────────────────────────────────────────────────────────
export const __test = {
    commands: new Map<string, (...a: any[]) => any>(),
    tools: new Map<string, any>(),
    participants: new Map<string, any>(),
    panels: [] as any[],
    messages: [] as string[],
    config: new Map<string, unknown>(),
    workspaceRoot: '',
    /** Answers a Copilot request: gets the prompt text, returns the model's reply text. */
    modelReply: (_prompt: string): string => '{}',
    /** How long an answer takes (ms): the panel gets one state per 16 ms. */
    modelDelay: 0,
    prompts: [] as string[],
    inputBoxValue: undefined as string | undefined,
    /** Options of the last showInputBox call (title, prompt, suggested value). */
    lastInputBox: undefined as { title?: string; prompt?: string; value?: string } | undefined,
    warningChoice: undefined as string | undefined,
    /** GitHub session returned by authentication.getSession (undefined = signed out). */
    githubToken: undefined as string | undefined,
    /** Several GitHub accounts signed in to VS Code (first = default); overrides githubToken when set. */
    githubAccounts: undefined as Array<{ label: string; token: string }> | undefined,
    openDialogResult: undefined as Uri[] | undefined,
    trusted: true,
    /** Pages opened in the browser. */
    openedExternal: [] as string[],
    /** Every showQuickPick call (its items, once loaded, and options). */
    quickPicks: [] as Array<{ items: any[]; options: any }>,
    /** Answers to the next showQuickPick calls, in order: picks one of the items shown (undefined = dismissed). */
    quickPickAnswers: [] as Array<(items: any[]) => any>,
    /** Accounts getSession(createIfNone) may sign in (the "Sign in with another account" path); default: none. */
    signInAccount: undefined as { label: string; token: string } | undefined,
    /** Accounts signed in to VS Code that this extension was never allowed to use: a silent getSession gets nothing; createIfNone (consent) grants it. */
    ungranted: new Set<string>(),
    /** getSession calls that asked the user (createIfNone), by account label ('' = no account given). */
    consentAsked: [] as string[],
};

const fakeModel = {
    id: 'fake-copilot', name: 'Fake Copilot', family: 'fake', vendor: 'copilot', version: '1', maxInputTokens: 128000,
    countTokens: async (s: string) => Math.ceil(s.length / 4),
    sendRequest: async (msgs: Array<{ content: string }>) => {
        const prompt = msgs.map(m => m.content).join('\n');
        __test.prompts.push(prompt);
        const reply = __test.modelReply(prompt);
        if (__test.modelDelay) { await new Promise(r => setTimeout(r, __test.modelDelay)); }
        return { text: (async function* () { for (let i = 0; i < reply.length; i += 200) { yield reply.slice(i, i + 200); } })() };
    },
};

export const lm = {
    selectChatModels: async () => [fakeModel],
    onDidChangeChatModels: new EventEmitter<void>().event,
    registerTool: (name: string, tool: unknown) => { __test.tools.set(name, tool); return { dispose() { /* */ } }; },
};

export const chat = {
    createChatParticipant: (id: string, handler: unknown) => {
        const p: any = { id, handler, dispose() { /* */ } };
        __test.participants.set(id, p);
        return p;
    },
};

export const commands = {
    registerCommand: (id: string, fn: (...a: any[]) => any) => { __test.commands.set(id, fn); return { dispose() { __test.commands.delete(id); } }; },
    executeCommand: async (id: string, ...args: any[]) => __test.commands.get(id)?.(...args),
};

function makePanel() {
    const receive = new EventEmitter<unknown>();
    const dispose = new EventEmitter<void>();
    const panel: any = {
        posted: [] as any[],
        iconPath: undefined,
        webview: {
            html: '',
            cspSource: 'vscode-resource:',
            asWebviewUri: (u: Uri) => u,
            postMessage: async (m: unknown) => { panel.posted.push(m); return true; },
            onDidReceiveMessage: (l: Listener<unknown>, _t?: unknown, ds?: any[]) => { const d = receive.event(l); ds?.push(d); return d; },
        },
        onDidDispose: (l: Listener<void>, _t?: unknown, ds?: any[]) => { const d = dispose.event(l); ds?.push(d); return d; },
        reveal() { /* */ },
        dispose() { dispose.fire(); },
        /** Test helper: deliver a message from the webview. */
        send: (m: unknown) => receive.fire(m),
    };
    __test.panels.push(panel);
    return panel;
}

export const window = {
    activeTextEditor: undefined as any,
    visibleTextEditors: [] as any[],
    registerTreeDataProvider: (_id: string, _provider: unknown) => ({ dispose() { /* */ } }),
    createOutputChannel: () => ({ appendLine: (s: string) => __test.messages.push(s), show() { /* */ }, dispose() { /* */ } }),
    createWebviewPanel: () => makePanel(),
    showErrorMessage: async (m: string) => { __test.messages.push(`error: ${m}`); return undefined; },
    showWarningMessage: async (m: string) => { __test.messages.push(`warn: ${m}`); return __test.warningChoice; },
    showInformationMessage: async (m: string) => { __test.messages.push(`info: ${m}`); return undefined; },
    showInputBox: async (o?: { title?: string; prompt?: string; value?: string }) => { __test.lastInputBox = o; return __test.inputBoxValue; },
    showOpenDialog: async () => __test.openDialogResult,
    withProgress: async (_o: unknown, task: (p: { report: (x: unknown) => void }, token: { isCancellationRequested: boolean }) => Promise<unknown>) => task({ report: () => undefined }, { isCancellationRequested: false }),
    showQuickPick: async (items: any[] | Promise<any[]>, options?: any) => {
        const list = await items;
        __test.quickPicks.push({ items: list, options });
        const answer = __test.quickPickAnswers.shift();
        return answer ? answer(list) : undefined;
    },
    showTextDocument: async () => ({}),
};

const configEmitter = new EventEmitter<any>();
export const workspace = {
    get workspaceFolders() { return __test.workspaceRoot ? [{ uri: Uri.file(__test.workspaceRoot), name: 'ws', index: 0 }] : undefined; },
    getConfiguration: () => ({
        get: <T>(k: string, d?: T) => (__test.config.has(k) ? __test.config.get(k) as T : d),
        // The mock keeps one (workspace-level) store: no user-level value.
        inspect: <T>(k: string) => ({ key: k, globalValue: undefined as T | undefined, workspaceValue: (__test.config.has(k) ? __test.config.get(k) : undefined) as T | undefined }),
        update: async (k: string, v: unknown) => {
            if (v === undefined) { __test.config.delete(k); } else { __test.config.set(k, v); }
            configEmitter.fire({ affectsConfiguration: (section: string) => `logicAppBuilder.${k}` === section || `logicAppBuilder.${k}`.startsWith(`${section}.`) || section.startsWith(`logicAppBuilder.${k}`) });
        },
    }),
    onDidChangeConfiguration: configEmitter.event,
    onDidGrantWorkspaceTrust: new EventEmitter<void>().event,
    get isTrusted() { return __test.trusted; },
    openTextDocument: async (p: string | { content?: string }) => (typeof p === 'string' ? { uri: Uri.file(p) } : { uri: new Uri('untitled', 'untitled'), getText: () => p.content ?? '' }),
};

export const authentication = {
    getAccounts: async () => (__test.githubAccounts ?? (__test.githubToken ? [{ label: 'test', token: __test.githubToken }] : [])).map(a => ({ id: a.label, label: a.label })),
    getSession: async (_provider: string, _scopes: string[], opts?: { account?: { label: string }; createIfNone?: boolean; clearSessionPreference?: boolean }) => {
        if (opts?.createIfNone && opts.clearSessionPreference && !opts.account && __test.signInAccount) {
            const s = __test.signInAccount;
            return { accessToken: s.token, account: { id: s.label, label: s.label } };
        }
        if (!__test.githubAccounts) { return __test.githubToken ? { accessToken: __test.githubToken, account: { id: 'test', label: 'test' } } : undefined; }
        const a = opts?.account ? __test.githubAccounts.find(x => x.label === opts.account!.label) : __test.githubAccounts[0];
        if (opts?.createIfNone) { __test.consentAsked.push(opts.account?.label ?? ''); if (a) { __test.ungranted.delete(a.label); } }
        if (a && __test.ungranted.has(a.label)) { return undefined; }
        return a ? { accessToken: a.token, account: { id: a.label, label: a.label } } : undefined;
    },
};

export const env = {
    clipboard: { writeText: async () => undefined }, language: 'en',
    openExternal: async (u: Uri) => { __test.openedExternal.push(u.toString()); return true; },
};
