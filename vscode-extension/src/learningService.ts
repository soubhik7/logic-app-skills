/**
 * LearningService — the extension side of the shared learning loop:
 *   - connects to the skills hub (folder or GitHub, from settings)
 *   - keeps the managed, read-only skills copy in sync (and restores it when edited locally)
 *   - records observations of what the user does with each recommendation (sanitised), queues them
 *     in an outbox and uploads them to the hub
 *   - runs the learning agent when the hub policy asks for it (lease-protected, eval-gated)
 * Users never edit skills on this path; they only contribute observations.
 */
import * as vscode from 'vscode';
import { privacyOptions } from './security/privacyConfig';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { FolderHub, GitHubHub, SsoRequiredError, readProposals, type Hub } from './learning/hub';
import { GitCliHub } from './learning/gitCliHub';
import { SkillSync, type SyncState } from './learning/skillSync';
import { ObservationRecorder } from './learning/recorder';
import { learningDue, runLearning } from './learning/learner';
import { initFolderHub, isHub } from './learning/hubInit';
import { bundledSkillsDir } from './skills/skillsPack';
import { tryReadJson, writeFileAtomic } from './learning/fsutil';
import type { LearningPolicy, LearningRunReport, ObservationBatch, ProposalRecord } from './learning/types';
import type { JudgeView, LearnFromWorkflowView, LearningProposalView, LearningView } from './shared/types';

const INSTALL_KEY = 'logicAppBuilder.learning.installId';
const STATS_KEY = 'logicAppBuilder.learning.stats.v1';
const NOTICE_KEY = 'logicAppBuilder.learning.noticeShown';

export interface AgentModel { complete: (prompt: string) => Promise<unknown>; model: string }

interface Stats { uploaded: number; lastUploadAt?: number; lastRun?: LearningRunReport }

export class LearningService implements vscode.Disposable {
    readonly recorder: ObservationRecorder;
    readonly installId: string;
    private readonly sync: SkillSync;
    private readonly storage: string;
    private readonly outbox: string;
    private stats: Stats;
    private syncing = false;
    private lastSyncAt: number | undefined;
    private syncError: string | undefined;
    private uploadError: string | undefined;
    private hubError: string | undefined;
    private needsSignIn = false;
    private restored: { at: number; files: string[] } | undefined;
    private running = false;
    private runProgress: string | undefined;
    private cancelRun = false;
    private policyCache: LearningPolicy | undefined;
    private dataProposals: ProposalRecord[] = [];
    /** Proposals + learned releases for the view, re-read only when the synced copy or the data changes. */
    private metaCache: { key: string; proposals: LearningProposalView[]; releases: LearningView['releases']; catalog?: { skills: number; entries: number } } | undefined;
    private timer: NodeJS.Timeout | undefined;
    private readonly disposables: vscode.Disposable[] = [];
    judges: JudgeView[] = [];
    judging = false;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly deps: {
            onChange: () => void;
            log: (line: string) => void;
            /** Reload the skills library (after a sync). */
            reloadSkills: () => void;
            /** The AI engine for the learning agent (throws when not ready). */
            model: () => Promise<AgentModel>;
            fetchImpl?: typeof fetch;
        },
    ) {
        this.storage = context.globalStorageUri?.fsPath ?? path.join(os.tmpdir(), 'logicapp-builder-storage');
        this.outbox = path.join(this.storage, 'learning', 'outbox');
        this.sync = new SkillSync(path.join(this.storage, 'skills-cache'));
        let id = context.globalState.get<string>(INSTALL_KEY);
        if (!id) { id = `inst-${randomBytes(8).toString('hex')}`; void context.globalState.update(INSTALL_KEY, id); }
        this.installId = id;
        this.stats = context.globalState.get<Stats>(STATS_KEY) ?? { uploaded: 0 };
        this.recorder = new ObservationRecorder(() => privacyOptions());
        this.disposables.push(vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('logicAppBuilder.hub') || e.affectsConfiguration('logicAppBuilder.learning')) {
                this.policyCache = undefined;
                this.metaCache = undefined;
                if (e.affectsConfiguration('logicAppBuilder.hub')) { this.triedOtherAccounts = false; this.signedInAs = undefined; }
                this.schedule();
                // Hub switched off or changed: load the right skills now, then again once the new hub is synced.
                if (e.affectsConfiguration('logicAppBuilder.hub')) { this.deps.reloadSkills(); }
                void this.syncNow().then(() => { if (e.affectsConfiguration('logicAppBuilder.hub')) { this.deps.reloadSkills(); } });
            }
        }));
    }

    dispose(): void {
        if (this.timer) { clearInterval(this.timer); }
        this.cancelRun = true;
        this.saveRecorderToOutbox();
        this.disposables.forEach(d => d.dispose());
    }

    private config() { return vscode.workspace.getConfiguration('logicAppBuilder'); }
    private changed() { this.deps.onChange(); }

    // ── Hub ────────────────────────────────────────────────────────────────

    hubKind(): 'none' | 'folder' | 'github' {
        const k = this.config().get<string>('hub.kind', 'none');
        return k === 'folder' || k === 'github' ? k : 'none';
    }

    /** GitHub hub reached through the user's own Git login (download-only), instead of VS Code's GitHub sign-in. */
    downloadOnly(): boolean {
        return this.hubKind() === 'github' && this.config().get<string>('hub.auth', 'vscode') === 'git';
    }

    hubConfigured(): boolean {
        const k = this.hubKind();
        if (k === 'folder') { return !!this.config().get<string>('hub.folder', '').trim(); }
        if (k === 'github') { return /^[\w.-]+\/[\w.-]+$/.test(this.config().get<string>('hub.repository', '').trim()); }
        return false;
    }

    /**
     * The GitHub token comes only from VS Code's own sign-in (the Accounts menu, as GitHub Copilot uses):
     * the account chosen in `hub.account`, else VS Code's default GitHub account. Nothing is read from other
     * credential stores, typed in or saved by the extension.
     */
    private async token(createIfNone = false): Promise<string | undefined> {
        try {
            const want = this.config().get<string>('hub.account', '').trim();
            const account = want ? (await vscode.authentication.getAccounts('github')).find(a => a.label.toLowerCase() === want.toLowerCase()) : undefined;
            if (want && !account && !createIfNone) {
                // The chosen account is not signed in to VS Code (any more): never fall back to another one.
                this.needsSignIn = true;
                this.signedInAs = undefined;
                return undefined;
            }
            const s = await vscode.authentication.getSession('github', ['repo'], { ...(account ? { account } : {}), ...(createIfNone ? { createIfNone: true } : { silent: true }) });
            this.needsSignIn = !s;
            this.signedInAs = s?.account.label;
            return s?.accessToken;
        } catch {
            this.needsSignIn = true;
            return undefined;
        }
    }

    /** GitHub login the hub was last reached with (shown in the Learning card). */
    private signedInAs?: string;

    /**
     * Picks which of the GitHub accounts already signed in to VS Code the hub uses (e.g. the organization
     * account next to a personal one), or adds one through VS Code's own sign-in. Then syncs.
     */
    async chooseGitHubAccount(): Promise<void> {
        const accounts = await vscode.authentication.getAccounts('github');
        const current = this.signedInAs ?? this.config().get<string>('hub.account', '').trim();
        const ADD = '$(add) Sign in with another GitHub account…';
        const items: Array<vscode.QuickPickItem & { account?: vscode.AuthenticationSessionAccountInformation }> = [
            ...accounts.map(a => ({ label: `$(github) ${a.label}`, description: a.label.toLowerCase() === current.toLowerCase() ? 'in use' : undefined, account: a })),
            { label: ADD, detail: 'VS Code\'s own GitHub sign-in (as for GitHub Copilot) — your organization\'s single sign-on opens in the browser if it needs one.' },
        ];
        const pick = await vscode.window.showQuickPick(items, {
            title: 'GitHub account for the skills hub',
            placeHolder: `Pick the account that can open ${this.config().get<string>('hub.repository', '') || 'the hub repository'}`,
        });
        if (!pick) { return; }
        let login: string | undefined;
        try {
            // VS Code asks for consent itself when the account has no session with repository access yet.
            const s = pick.account
                ? await vscode.authentication.getSession('github', ['repo'], { account: pick.account, createIfNone: true })
                : await vscode.authentication.getSession('github', ['repo'], { createIfNone: true, clearSessionPreference: true });
            login = s?.account.label;
        } catch (e) {
            void vscode.window.showWarningMessage(`Logic App Builder: GitHub sign-in was not completed (${(e as Error).message}).`);
            return;
        }
        if (!login) { return; }
        this.ssoPrompted = false;
        this.triedOtherAccounts = false;
        if (login !== this.config().get<string>('hub.account', '')) {
            await this.config().update('hub.account', login, vscode.ConfigurationTarget.Global);
        }
        await this.syncNow(true);
    }

    /**
     * The organization refused the account in use: try the other GitHub accounts already signed in to VS Code,
     * silently (existing sessions only — no prompt, no browser). The first one that can read the hub is kept.
     */
    private async tryOtherAccounts(): Promise<boolean> {
        if (this.triedOtherAccounts || this.hubKind() !== 'github') { return false; }
        this.triedOtherAccounts = true;
        const repo = this.config().get<string>('hub.repository', '').trim();
        let accounts: readonly vscode.AuthenticationSessionAccountInformation[] = [];
        try { accounts = await vscode.authentication.getAccounts('github'); } catch { return false; }
        for (const a of accounts) {
            if (a.label === this.signedInAs) { continue; }
            let s: vscode.AuthenticationSession | undefined;
            try { s = await vscode.authentication.getSession('github', ['repo'], { account: a, silent: true }); } catch { continue; }
            if (!s) { continue; }
            const probe = new GitHubHub({ repository: repo, branch: this.config().get<string>('hub.branch', 'main') || 'main', path: this.config().get<string>('hub.path', ''), token: async () => s!.accessToken, fetchImpl: this.deps.fetchImpl });
            try {
                if (await probe.manifest()) {
                    this.deps.log(`[skills] the hub is reachable with the GitHub account ${a.label} — using it`);
                    await this.config().update('hub.account', a.label, vscode.ConfigurationTarget.Global);   // triggers a sync
                    return true;
                }
            } catch { /* this account cannot read it either */ }
        }
        return false;
    }
    private triedOtherAccounts = false;

    hub(): Hub | undefined {
        if (!this.hubConfigured()) { return undefined; }
        try {
            if (this.hubKind() === 'folder') {
                const f = this.config().get<string>('hub.folder', '').trim();
                const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
                return new FolderHub(path.isAbsolute(f) || !root ? f : path.join(root, f));
            }
            if (this.downloadOnly()) {
                const repository = this.config().get<string>('hub.repository', '').trim();
                return new GitCliHub({
                    repository,
                    branch: this.config().get<string>('hub.branch', 'main') || 'main',
                    path: this.config().get<string>('hub.path', ''),
                    account: this.config().get<string>('hub.account', '').trim() || undefined,
                    cacheDir: path.join(this.storage, 'hub-git', repository.replace(/[^A-Za-z0-9._-]/g, '_')),
                });
            }
            return new GitHubHub({
                repository: this.config().get<string>('hub.repository', '').trim(),
                branch: this.config().get<string>('hub.branch', 'main') || 'main',
                path: this.config().get<string>('hub.path', ''),
                token: () => this.token(false),
                fetchImpl: this.deps.fetchImpl,
            });
        } catch (e) {
            this.hubError = (e as Error).message;
            return undefined;
        }
    }

    /** Skills folder to load: the managed copy (verified), or undefined when not managed / not usable. */
    managedSkillsDir(): string | undefined {
        const hub = this.hubConfigured() ? this.hub() : undefined;
        if (!hub) { return undefined; }
        const s = this.sync.current();
        // A copy synced from another hub is never used for this one (it is replaced by the next sync).
        if (!s || s.hub !== hub.label) { return undefined; }
        const bad = this.sync.verify(s);
        if (bad.length) {
            // Never load an edited copy (GOV-02 / GOV-11): restore the governed one.
            this.deps.log(`[skills] the managed skills were changed locally (${bad.slice(0, 5).join(', ')}) — restoring the published copy`);
            this.restored = { at: Date.now(), files: bad.slice(0, 20) };
            void this.syncNow(true);
            return undefined;
        }
        return path.join(s.dir, 'skills');
    }

    syncState(): SyncState | undefined { return this.sync.current(); }

    /** Starts periodic sync / upload (called once by the controller). */
    start(): void {
        this.schedule();
        void this.syncNow().then(() => this.uploadOutbox());
    }

    private schedule(): void {
        if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
        if (!this.hubConfigured()) { return; }
        const min = Math.max(5, this.config().get<number>('learning.syncIntervalMinutes', 30));
        this.timer = setInterval(() => { void this.syncNow().then(() => this.uploadOutbox()).then(() => this.maybeRunAgent()); }, min * 60_000);
        this.timer.unref?.();
    }

    async syncNow(force = false): Promise<void> {
        const hub = this.hub();
        if (!hub || this.syncing) { this.changed(); return; }
        this.syncing = true;
        this.changed();
        let switched = false;
        try {
            const res = await this.sync.sync(hub, { force });
            this.lastSyncAt = Date.now();
            this.syncError = undefined;
            this.hubError = undefined;
            this.ssoError = undefined;
            try { this.policyCache = await hub.policy(); } catch { /* keep the old one */ }
            if (res.changed || res.restored) {
                this.deps.reloadSkills();
                if (res.restored) {
                    void vscode.window.showWarningMessage(`Logic App Builder: the managed skills had been changed locally (${res.restored.length} file(s)). The published copy ${res.state.version} was restored — skills change only through the learning agent.`);
                } else if (res.previousVersion && res.previousVersion !== res.state.version) {
                    const learned = readProposals(res.state.dir, 20).filter(p => p.release === res.state.version).map(p => p.draft?.title ?? p.cluster.title);
                    void vscode.window.showInformationMessage(`Skills updated ${res.previousVersion} → ${res.state.version}${learned.length ? ` (learned: ${learned.slice(0, 3).join('; ')})` : ''}.`);
                }
                this.deps.log(`[skills] synced ${res.state.version} from ${hub.label}${res.state.warnings.length ? ` — ${res.state.warnings.join('; ')}` : ''}`);
            }
        } catch (e) {
            this.syncError = (e as Error).message;
            this.deps.log(`[skills] sync failed: ${this.syncError}`);
            this.ssoError = e instanceof SsoRequiredError ? e : undefined;
            if (this.ssoError) {
                // Another GitHub account already signed in to VS Code may be the organization one: use it if it works.
                switched = await this.tryOtherAccounts();
                // Otherwise the Learning card offers "Choose GitHub account" and "Retry"; the notification comes once.
                if (!switched && !this.ssoPrompted) {
                    this.ssoPrompted = true;
                    void vscode.window.showWarningMessage(`Logic App Builder: ${this.ssoError.message}`, 'Choose GitHub account')
                        .then(pick => (pick ? this.chooseGitHubAccount() : undefined));
                }
            }
        } finally {
            this.syncing = false;
            this.changed();
        }
        if (switched) { await this.syncNow(true); }
    }

    /** Last sync was refused by the organization's SAML single sign-on (cleared by the next good sync). */
    private ssoError?: SsoRequiredError;
    private ssoPrompted = false;

    // ── Observations ───────────────────────────────────────────────────────

    /** Recording happens only when a hub is configured and sharing is on. */
    get recording(): boolean {
        return this.hubConfigured() && !this.downloadOnly() && this.config().get<boolean>('learning.shareObservations', true);
    }

    private outboxFiles(): string[] {
        try { return fs.readdirSync(this.outbox).filter(f => f.endsWith('.json')).sort(); } catch { return []; }
    }

    private saveRecorderToOutbox(meta?: Omit<ObservationBatch, 'schemaVersion' | 'id' | 'createdAt' | 'events'>): ObservationBatch | undefined {
        if (!this.recorder.count) { return undefined; }
        const batch = this.recorder.take(meta ?? this.lastMeta ?? { installId: this.installId, extensionVersion: '', skillsVersion: 'unknown', provider: '', model: '' });
        if (batch) { writeFileAtomic(path.join(this.outbox, `${batch.id}.json`), JSON.stringify(batch)); }
        return batch;
    }

    private lastMeta: Omit<ObservationBatch, 'schemaVersion' | 'id' | 'createdAt' | 'events'> | undefined;

    /** Moves the recorded events into a batch in the outbox and uploads (end of a build). */
    async submit(meta: Omit<ObservationBatch, 'schemaVersion' | 'id' | 'createdAt' | 'events' | 'installId'>): Promise<void> {
        this.lastMeta = { ...meta, installId: this.installId, skillsTreeHash: this.sync.current()?.treeHash };
        if (!this.recording) { this.recorder.take(this.lastMeta); return; }
        this.saveRecorderToOutbox(this.lastMeta);
        this.showNoticeOnce();
        await this.uploadOutbox();
        void this.maybeRunAgent();
    }

    /** Keeps meta for events flushed on dispose / new session. */
    setMeta(meta: Omit<ObservationBatch, 'schemaVersion' | 'id' | 'createdAt' | 'events' | 'installId'>): void {
        this.lastMeta = { ...meta, installId: this.installId, skillsTreeHash: this.sync.current()?.treeHash };
    }

    flushToOutbox(): void { if (this.recording) { this.saveRecorderToOutbox(); } else { this.recorder.take({ installId: this.installId, extensionVersion: '', skillsVersion: '', provider: '', model: '' }); } }

    async uploadOutbox(): Promise<void> {
        const hub = this.hub();
        if (!hub || !this.recording) { return; }
        let n = 0;
        for (const f of this.outboxFiles()) {
            const file = path.join(this.outbox, f);
            const batch = tryReadJson<ObservationBatch>(file);
            if (!batch) { try { fs.rmSync(file); } catch { /* */ } continue; }
            try {
                await hub.putObservation(batch);
                fs.rmSync(file);
                n++;
                this.uploadError = undefined;
            } catch (e) {
                this.uploadError = (e as Error).message;
                break;
            }
        }
        if (n) {
            this.stats = { ...this.stats, uploaded: this.stats.uploaded + n, lastUploadAt: Date.now() };
            void this.context.globalState.update(STATS_KEY, this.stats);
            this.deps.log(`[learning] shared ${n} observation batch(es) with ${hub.label}`);
        }
        this.changed();
    }

    private showNoticeOnce(): void {
        if (this.context.globalState.get<boolean>(NOTICE_KEY)) { return; }
        void this.context.globalState.update(NOTICE_KEY, true);
        void vscode.window.showInformationMessage(
            'Logic App Builder shares sanitised observations (catalog ids, shapes you changed, skipped steps, check and judge results — never document text, secrets, URLs or personal data) with the skills hub, so the learning agent can improve the shared skills for everyone.',
            'OK', 'Turn off sharing', 'What is shared?',
        ).then(choice => {
            if (choice === 'Turn off sharing') { void this.config().update('learning.shareObservations', false, vscode.ConfigurationTarget.Global); }
            if (choice === 'What is shared?') { void this.openPending(); }
        });
    }

    /** Opens the observations waiting to be shared (and the last one shared) as JSON. */
    async openPending(): Promise<void> {
        const pending = this.recorder.pending;
        const files = this.outboxFiles().map(f => tryReadJson(path.join(this.outbox, f)));
        const doc = await vscode.workspace.openTextDocument({ language: 'json', content: JSON.stringify({ note: 'Observations recorded on this machine, sanitised before they are stored (LRN-03).', recordingNow: pending, outbox: files }, null, 2) });
        await vscode.window.showTextDocument(doc, { preview: true });
    }

    // ── Learning agent ─────────────────────────────────────────────────────

    async policy(): Promise<LearningPolicy | undefined> {
        if (this.policyCache) { return this.policyCache; }
        const hub = this.hub();
        if (!hub) { return undefined; }
        try { this.policyCache = await hub.policy(); } catch { /* offline */ }
        return this.policyCache;
    }

    private async maybeRunAgent(): Promise<void> {
        if (this.running || this.downloadOnly() || !this.config().get<boolean>('learning.runAgent', true)) { return; }
        const hub = this.hub();
        const policy = await this.policy();
        if (!hub || !policy || policy.runner !== 'any-client') { return; }
        try {
            const due = await learningDue(hub, policy);
            if (due.due) { await this.runAgent(false); }
        } catch (e) { this.deps.log(`[learning] due check failed: ${(e as Error).message}`); }
    }

    async runAgent(force: boolean): Promise<LearningRunReport | undefined> {
        const hub = this.hub();
        if (!hub) { throw new Error('Configure a skills hub first (Settings ▸ Learning)'); }
        if (this.downloadOnly()) { throw new Error('The skills hub is reached through your Git login (download-only): the learning agent cannot publish changes in this mode'); }
        if (this.running) { throw new Error('The learning agent is already running'); }
        const model = await this.deps.model();
        this.running = true;
        this.cancelRun = false;
        this.runProgress = 'Starting…';
        this.changed();
        try {
            const report = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Skills learning agent' }, async p => runLearning({
                hub, complete: model.complete, model: model.model, holder: this.installId, force,
                log: l => this.deps.log(l),
                progress: t => { this.runProgress = t; p.report({ message: t }); this.changed(); },
                cancelled: () => this.cancelRun,
            }));
            this.stats = { ...this.stats, lastRun: report };
            void this.context.globalState.update(STATS_KEY, this.stats);
            const applied = report.proposals.filter(x => x.status === 'applied');
            if (report.error) { this.deps.log(`[learning] run: ${report.error}`); }
            else if (applied.length) {
                void vscode.window.showInformationMessage(report.release
                    ? `Skills learning: ${applied.length} change(s) passed every eval and were published as skills ${report.release}.`
                    : `Skills learning: ${applied.length} change(s) passed every eval — pull request ${report.pullRequest ?? ''} merges when the central CI passes.`);
            }
            await this.refreshDataProposals();
            await this.syncNow();
            return report;
        } finally {
            this.running = false;
            this.runProgress = undefined;
            this.changed();
        }
    }

    stopAgent(): void { this.cancelRun = true; }

    /** The last "learn from this workflow" run of this window (shown on the build view). */
    private fromWorkflow: LearnFromWorkflowView | undefined;

    /**
     * Learns from one engineer's own correction — the actual workflow pasted over the generated one — and
     * pushes the eval-gated change to a new review branch of the hub (runLearning, directed). Works with the
     * Git login too: the branch is pushed with `git push`, as the engineer. Never merges anything; errors
     * are shown on the result, not thrown.
     */
    async learnFromWorkflow(batch: ObservationBatch, workflow: string): Promise<LearningRunReport | undefined> {
        const fail = (error: string): undefined => {
            this.fromWorkflow = { workflow, running: false, startedAt: Date.now(), endedAt: Date.now(), signals: batch.events.length, proposals: [], error };
            this.changed();
            return undefined;
        };
        const hub = this.hub();
        if (!hub) { return fail('Connect the skills hub first (Settings ▸ Learning): the learned change is pushed to a review branch of it.'); }
        if (this.running) { return fail('The learning agent is already running — try again when it has finished.'); }
        let model: AgentModel;
        try { model = await this.deps.model(); } catch (e) { return fail((e as Error).message); }
        this.running = true;
        this.cancelRun = false;
        const view: LearnFromWorkflowView = { workflow, running: true, progress: 'Starting…', startedAt: Date.now(), signals: batch.events.length, proposals: [] };
        this.fromWorkflow = view;
        this.changed();
        try {
            const report = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Learning from ${workflow}` }, async p => runLearning({
                hub, complete: model.complete, model: model.model, holder: this.installId, force: true, directed: { batches: [batch] },
                log: l => this.deps.log(l),
                progress: t => { view.progress = t; p.report({ message: t }); this.changed(); },
                cancelled: () => this.cancelRun,
            }));
            this.fromWorkflow = {
                ...view, running: false, progress: undefined, endedAt: Date.now(),
                proposals: report.proposals.map(x => ({ title: x.title, status: x.status, statusReason: x.statusReason })),
                branch: report.branch, url: report.pullRequest, version: report.version, note: report.note,
                kept: report.proposals.some(x => x.status === 'pending-owner') && !report.branch,
                error: report.error,
            };
            this.deps.log(`[learning] from ${workflow}: ${report.error ?? (report.branch ? `pushed ${report.branch}` : `${report.proposals.length} proposal(s), nothing pushed`)}`);
            if (report.branch) {
                const n = report.proposals.filter(x => x.status === 'applied').length;
                void vscode.window.showInformationMessage(`Skills learning: ${n} change(s) from ${workflow} passed every eval and were pushed to the branch ${report.branch} for review.`, ...(report.pullRequest ? ['Open pull request'] : []))
                    .then(pick => (pick ? this.openFromWorkflowLink() : undefined));
            }
            await this.refreshDataProposals();
            return report;
        } catch (e) {
            this.fromWorkflow = { ...view, running: false, progress: undefined, endedAt: Date.now(), error: (e as Error).message };
            return undefined;
        } finally {
            this.running = false;
            this.changed();
        }
    }

    /** Opens GitHub's page for the pull request of the last learned branch (only that link — never one from the webview). */
    async openFromWorkflowLink(): Promise<void> {
        const url = this.fromWorkflow?.url;
        if (!url || !/^https:\/\/github\.com\//.test(url)) { throw new Error('There is no pull request page for this change'); }
        await vscode.env.openExternal(vscode.Uri.parse(url));
    }

    dismissFromWorkflow(): void {
        if (this.fromWorkflow?.running) { return; }
        this.fromWorkflow = undefined;
        this.changed();
    }

    private policyWatch: vscode.Disposable | undefined;

    /**
     * Opens the hub's learning policy for its owners — the file of a folder hub, the file on github.com
     * for a GitHub hub. Every agent run reads it fresh; Settings shows a saved change at once.
     */
    async openPolicy(): Promise<void> {
        const hub = this.hub();
        if (!hub) { throw new Error('Configure a skills hub first (Settings ▸ Learning)'); }
        if (hub instanceof FolderHub) {
            const file = path.join(hub.root, 'learning', 'policy.json');
            if (!fs.existsSync(file)) { writeFileAtomic(file, JSON.stringify(await hub.policy(), null, 2) + '\n'); }
            if (!this.policyWatch) {
                this.policyWatch = vscode.workspace.onDidSaveTextDocument(d => {
                    const h = this.hub();
                    if (!(h instanceof FolderHub) || path.resolve(d.uri.fsPath) !== path.join(h.root, 'learning', 'policy.json')) { return; }
                    this.policyCache = undefined;
                    void this.policy().then(() => this.changed());
                });
                this.disposables.push(this.policyWatch);
            }
            await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
            return;
        }
        const repo = this.config().get<string>('hub.repository', '').trim();
        const branch = this.config().get<string>('hub.branch', 'main') || 'main';
        const sub = this.config().get<string>('hub.path', '').replace(/^\/+|\/+$/g, '');
        await vscode.env.openExternal(vscode.Uri.parse(`https://github.com/${repo}/blob/${encodeURIComponent(branch)}/${sub ? `${sub}/` : ''}learning/policy.json`));
    }

    private async refreshDataProposals(): Promise<void> {
        const hub = this.hub();
        if (hub instanceof FolderHub) { this.dataProposals = readProposals(hub.root, 30); }
    }

    // ── Setup commands ─────────────────────────────────────────────────────

    async createFolderHub(): Promise<void> {
        const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Use as skills hub', title: 'Pick an empty shared folder (or an existing skills hub)' });
        const target = pick?.[0]?.fsPath;
        if (!target) { return; }
        const res = initFolderHub(target, bundledSkillsDir(this.context), path.join(this.context.extensionPath, 'hub-seed'));
        await this.config().update('hub.kind', 'folder', vscode.ConfigurationTarget.Global);
        await this.config().update('hub.folder', target, vscode.ConfigurationTarget.Global);
        void vscode.window.showInformationMessage(res.created ? `Skills hub created in ${target} (${res.files} files). Point every user's "logicAppBuilder.hub.folder" at it.` : `${target} is already a skills hub — connected.`);
        await this.syncNow(true);
    }

    async connectGitHub(): Promise<void> {
        await this.token(true);
        this.changed();
        await this.syncNow(true);
    }

    // ── View ───────────────────────────────────────────────────────────────

    view(): LearningView {
        const kind = this.hubKind();
        const hub = this.hubConfigured() ? this.hub() : undefined;
        const s = this.sync.current();
        const managed = !!hub && !!s;
        const policy = this.policyCache;
        const runnerOk = policy?.runner === 'any-client';
        const key = `${s?.dir ?? ''}|${s?.treeHash ?? ''}|${s?.syncedAt ?? 0}|${this.dataProposals.length}|${this.dataProposals[0]?.proposal ?? ''}`;
        if (this.metaCache?.key !== key) {
            const all = new Map<string, ProposalRecord>();
            for (const p of [...(s ? readProposals(s.dir, 30) : []), ...this.dataProposals]) { all.set(p.proposal, p); }
            this.metaCache = {
                key,
                proposals: [...all.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30).map(proposalView),
                releases: s ? learnedReleases(path.join(s.dir, 'CHANGELOG.md')) : [],
                catalog: s ? catalogCounts(s.dir) : undefined,
            };
        }
        return {
            hub: { kind, label: hub?.label ?? '', configured: !!hub, connected: !!hub && !!s && !this.syncError, needsSignIn: kind === 'github' && !this.downloadOnly() && this.needsSignIn, error: this.hubError ?? this.syncError, ssoRequired: !!this.ssoError,
                account: kind === 'github' ? (this.signedInAs ?? (this.config().get<string>('hub.account', '').trim() || undefined)) : undefined,
                via: kind === 'github' ? (this.downloadOnly() ? 'git' : 'vscode') : undefined },
            managed,
            skills: s ? { version: s.version, syncedAt: s.syncedAt, warnings: s.warnings, restoredAt: this.restored?.at, restored: this.restored?.files, skillCount: this.metaCache.catalog?.skills, entryCount: this.metaCache.catalog?.entries } : undefined,
            sync: { running: this.syncing, lastAt: this.lastSyncAt, lastError: this.syncError, intervalMinutes: Math.max(5, this.config().get<number>('learning.syncIntervalMinutes', 30)) },
            sharing: { enabled: this.recording, pendingEvents: this.recorder.count, outbox: this.outboxFiles().length, uploaded: this.stats.uploaded, lastUploadAt: this.stats.lastUploadAt, lastError: this.uploadError },
            judgeOnSave: this.config().get<boolean>('learning.judgeOnSave', true),
            judging: this.judging,
            judges: this.judges,
            fromWorkflow: this.fromWorkflow ? { ...this.fromWorkflow, proposals: this.fromWorkflow.proposals.map(x => ({ ...x })) } : undefined,
            agent: {
                runner: policy?.runner ?? 'any-client',
                autoRun: this.config().get<boolean>('learning.runAgent', true),
                running: this.running,
                progress: this.runProgress,
                canRun: !!hub && !this.running && runnerOk && !this.downloadOnly(),
                reason: !hub ? 'no hub' : this.downloadOnly() ? 'download-only (Git login): the agent cannot publish changes' : !policy ? 'policy not loaded yet' : !runnerOk ? 'the hub policy runs the agent outside the clients' : undefined,
                lastRun: this.stats.lastRun,
            },
            policy: policy ? { approval: policy.approval, minSupport: policy.minSupport, minDistinctUsers: policy.minDistinctUsers, maxAutoRisk: policy.maxAutoRisk, protectedSkills: policy.protectedSkills, runEveryBatches: policy.runEveryBatches, rollbackOnRegression: policy.rollbackOnRegression, allowedOperations: policy.allowedOperations } : undefined,
            proposals: this.metaCache.proposals,
            releases: this.metaCache.releases,
            installId: this.installId.slice(0, 13),
        };
    }

    async setSetting(key: 'learning.shareObservations' | 'learning.judgeOnSave' | 'learning.runAgent', value: boolean): Promise<void> {
        await this.config().update(key, value, vscode.ConfigurationTarget.Global);
        this.changed();
    }
}

function proposalView(p: ProposalRecord): LearningProposalView {
    return {
        proposal: p.proposal,
        title: p.draft?.title ?? p.cluster.title,
        status: p.status,
        statusReason: p.statusReason,
        createdAt: p.createdAt,
        kind: p.cluster.kind,
        signal: p.cluster.title,
        support: p.cluster.support,
        distinctUsers: p.cluster.distinctUsers,
        risk: p.draft?.risk,
        release: p.release,
        pullRequest: p.pullRequest,
        operations: (p.draft?.operations ?? []).map(o => {
            const x = o as Record<string, unknown>;
            return `${o.op} ${String(x.id ?? x.skill ?? x.release ?? x.file ?? '')}${x.path ? ` ${String(x.path)}` : ''}`.trim();
        }),
        gate: p.gate ? { passed: p.gate.passed, checks: p.gate.checks.map(c => ({ id: c.id, title: c.title, passed: c.passed, regressions: c.regressions.slice(0, 5), detail: c.detail })) } : undefined,
    };
}

/** "## x.y.z - date" sections of a CHANGELOG that the learning agent wrote. */
export function learnedReleases(file: string): Array<{ version: string; date: string; lines: string[] }> {
    if (!fs.existsSync(file)) { return []; }
    const out: Array<{ version: string; date: string; lines: string[] }> = [];
    const parts = fs.readFileSync(file, 'utf8').split(/\n(?=## )/);
    for (const part of parts) {
        const m = /^## (\S+) - (\d{4}-\d{2}-\d{2})/.exec(part);
        if (!m || !part.includes('Learned from use')) { continue; }
        out.push({ version: m[1], date: m[2], lines: part.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2).replace(/`/g, '')).slice(0, 10) });
        if (out.length >= 10) { break; }
    }
    return out;
}

/** Skill folders and catalog entries in a synced copy, from the generated catalog index (undefined when it is missing or unreadable). */
export function catalogCounts(dir: string): { skills: number; entries: number } | undefined {
    const idx = tryReadJson<{ skills?: unknown; entries?: unknown }>(path.join(dir, 'skills', 'logicapps-catalog', 'assets', 'index.json'));
    return idx && Array.isArray(idx.skills) && Array.isArray(idx.entries) ? { skills: idx.skills.length, entries: idx.entries.length } : undefined;
}

export { isHub };
