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
import { APP_NAME, CATALOG_SKILL, CONFIG_SECTION, EXAMPLE_HUB, STORAGE_NAME } from './learning/domain';
import { FolderHub, GitHubHub, POLICY_BRANCH, POLICY_FILE, SsoRequiredError, otherNames, parsePolicy, readProposals, type Hub } from './learning/hub';
import { BRANCH, GitCliHub, LOGIN, REPO, SUBPATH } from './learning/gitCliHub';
import { GitHubDiscovery, hubNameScore, localHubHints, rankRepos, type HubHint, type HubHintSource, type HubLocation, type RepoInfo } from './learning/hubDiscovery';
import { SkillSync, type SyncState } from './learning/skillSync';
import { ObservationRecorder } from './learning/recorder';
import { learningDue, runLearning } from './learning/learner';
import { initFolderHub, isHub } from './learning/hubInit';
import { bundledSkillsDir } from './skills/skillsPack';
import { SecureMirror, sessionWorkDir, sweepStaleWork, wipeSessionWork } from './skills/secureCache';
import { makeReadOnly, tryReadJson, writeFileAtomic } from './learning/fsutil';
import type { LearningPolicy, LearningRunReport, ObservationBatch, ProposalRecord } from './learning/types';
import type { CallUsage } from './ai/prompt';
import type { JudgeView, LearnFromWorkflowView, LearningProposalView, LearningView } from './shared/types';

const INSTALL_KEY = `${CONFIG_SECTION}.learning.installId`;
const STATS_KEY = `${CONFIG_SECTION}.learning.stats.v1`;
const NOTICE_KEY = `${CONFIG_SECTION}.learning.noticeShown`;

/** The model of a learning run. `onUsage` takes what the engine reports a call cost — also a failed one. */
export interface AgentModel { complete: (prompt: string, onUsage?: (u: CallUsage) => void) => Promise<unknown>; model: string }

interface Stats { uploaded: number; lastUploadAt?: number; lastRun?: LearningRunReport }

/**
 * current.json stores the synced copy's absolute path. The cache now lives in a per-session temp dir
 * whose name differs each run, so after restoring the encrypted mirror we repoint `dir` at this
 * session's cacheRoot (the version sub-folder name is unchanged).
 */
function rebaseSyncState(cacheRoot: string): void {
    const stateFile = path.join(cacheRoot, 'current.json');
    const s = tryReadJson<Record<string, unknown>>(stateFile);
    if (!s || typeof s.dir !== 'string') { return; }
    const rebased = path.join(cacheRoot, path.basename(s.dir));
    if (rebased !== s.dir) { s.dir = rebased; writeFileAtomic(stateFile, JSON.stringify(s)); }
}

export class LearningService implements vscode.Disposable {
    readonly recorder: ObservationRecorder;
    readonly installId: string;
    private readonly sync: SkillSync;
    private readonly storage: string;
    private readonly work: string;
    private readonly outbox: string;
    private readonly skillsMirror: SecureMirror;
    private readonly outboxMirror: SecureMirror;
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
        this.storage = context.globalStorageUri?.fsPath ?? path.join(os.tmpdir(), STORAGE_NAME);
        // Skills are decrypted only into a per-session temp dir; globalStorage keeps encrypted mirrors.
        sweepStaleWork();
        this.work = sessionWorkDir();
        const cacheRoot = path.join(this.work, 'skills-cache');
        this.outbox = path.join(this.work, 'learning', 'outbox');
        this.sync = new SkillSync(cacheRoot);
        this.skillsMirror = new SecureMirror(cacheRoot, path.join(this.storage, 'skills-cache.enc'));
        this.outboxMirror = new SecureMirror(this.outbox, path.join(this.storage, 'outbox.enc'));
        if (this.skillsMirror.restore()) {
            rebaseSyncState(cacheRoot);                 // repoint current.json at this session's dir
            try { const sk = this.sync.skillsDir(); if (sk) { makeReadOnly(sk); } } catch { /* ignore */ }
        }
        this.outboxMirror.restore();
        let id = context.globalState.get<string>(INSTALL_KEY);
        if (!id) { id = `inst-${randomBytes(8).toString('hex')}`; void context.globalState.update(INSTALL_KEY, id); }
        this.installId = id;
        this.stats = context.globalState.get<Stats>(STATS_KEY) ?? { uploaded: 0 };
        this.recorder = new ObservationRecorder(() => privacyOptions());
        this.disposables.push(vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration(`${CONFIG_SECTION}.hub`) || e.affectsConfiguration(`${CONFIG_SECTION}.learning`)) {
                this.policyCache = undefined;
                this.metaCache = undefined;
                // A hub picked in the finder is saved as several settings: it syncs once, when all of them are written.
                if (this.applyingHub) { return; }
                if (e.affectsConfiguration(`${CONFIG_SECTION}.hub`)) { this.triedOtherAccounts = false; this.signedInAs = undefined; }
                this.schedule();
                // Hub switched off or changed: load the right skills now, then again once the new hub is synced.
                if (e.affectsConfiguration(`${CONFIG_SECTION}.hub`)) { this.deps.reloadSkills(); }
                void this.syncNow().then(() => { if (e.affectsConfiguration(`${CONFIG_SECTION}.hub`)) { this.deps.reloadSkills(); } });
            }
        }));
    }

    dispose(): void {
        if (this.timer) { clearInterval(this.timer); }
        this.cancelRun = true;
        this.saveRecorderToOutbox();
        this.outboxMirror.persist();   // keep pending observations across a restart
        this.disposables.forEach(d => d.dispose());
        wipeSessionWork();             // remove the decrypted skills from the temp dir
    }

    private config() { return vscode.workspace.getConfiguration(CONFIG_SECTION); }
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
            void vscode.window.showWarningMessage(`${APP_NAME}: GitHub sign-in was not completed (${(e as Error).message}).`);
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
        try { return this.hubAt(this.config().get<string>(this.folderSetting(), '')); } catch (e) {
            this.hubError = (e as Error).message;
            return undefined;
        }
    }

    /** The setting that names the folder of the hub: on disk, or inside the GitHub repository. */
    private folderSetting(): 'hub.folder' | 'hub.path' { return this.hubKind() === 'folder' ? 'hub.folder' : 'hub.path'; }

    /** The hub of the settings, in this folder. */
    private hubAt(folder: string): Hub {
        if (this.hubKind() === 'folder') {
            const f = folder.trim();
            const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            return new FolderHub(path.isAbsolute(f) || !root ? f : path.join(root, f));
        }
        const repository = this.config().get<string>('hub.repository', '').trim();
        const branch = this.config().get<string>('hub.branch', 'main') || 'main';
        if (this.downloadOnly()) {
            return new GitCliHub({
                repository, branch, path: folder,
                account: this.config().get<string>('hub.account', '').trim() || undefined,
                cacheDir: path.join(this.work, 'hub-git', repository.replace(/[^A-Za-z0-9._-]/g, '_')),
            });
        }
        return new GitHubHub({ repository, branch, path: folder, token: () => this.token(false), fetchImpl: this.deps.fetchImpl });
    }

    /**
     * The hub's folder is not where the settings say. When the same place holds this builder's skills under another
     * name it knows for them (domain.ts), the folder was renamed and the setting follows. Repository and branch stay
     * the same, so nothing new is trusted. Any other failure changes no setting.
     */
    private async followRename(): Promise<boolean> {
        const key = this.folderSetting();
        const from = this.config().get<string>(key, '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
        const others = otherNames(from).map(f => (key === 'hub.folder' ? path.normalize(f) : f));
        try {
            if (!others.length || await this.hubAt(from).manifest()) { return false; }
            for (const to of others) {
                if (!await this.hubAt(to).manifest()) { continue; }
                await this.config().update(key, to, this.settingTarget(key));   // triggers a sync
                this.deps.log(`[skills] the hub's folder ${from} is called ${to} now — ${CONFIG_SECTION}.${key} changed`);
                void vscode.window.showInformationMessage(`${APP_NAME}: the folder of the skills hub was renamed from ${from} to ${to}. The setting ${CONFIG_SECTION}.${key} was changed to match.`);
                return true;
            }
        } catch { /* not reachable now: the next sync looks again */ }
        return false;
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
            try { await this.loadPolicy(hub); } catch { /* keep the old one */ }
            if (res.changed || res.restored) {
                this.skillsMirror.persist();   // refresh the encrypted at-rest copy
                this.deps.reloadSkills();
                if (res.restored) {
                    void vscode.window.showWarningMessage(`${APP_NAME}: the managed skills had been changed locally (${res.restored.length} file(s)). The published copy ${res.state.version} was restored — skills change only through the learning agent.`);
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
                    void vscode.window.showWarningMessage(`${APP_NAME}: ${this.ssoError.message}`, 'Choose GitHub account')
                        .then(pick => (pick ? this.chooseGitHubAccount() : undefined));
                }
            } else {
                switched = await this.followRename();
            }
        } finally {
            this.syncing = false;
            this.changed();
        }
        if (switched) { await this.syncNow(true); this.deps.reloadSkills(); }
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
        if (batch) { writeFileAtomic(path.join(this.outbox, `${batch.id}.json`), JSON.stringify(batch)); this.outboxMirror.persist(); }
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
        this.outboxMirror.persist();   // reflect removed/uploaded batches in the at-rest copy
        this.changed();
    }

    private showNoticeOnce(): void {
        if (this.context.globalState.get<boolean>(NOTICE_KEY)) { return; }
        void this.context.globalState.update(NOTICE_KEY, true);
        void vscode.window.showInformationMessage(
            `${APP_NAME} shares sanitised observations (catalog ids, shapes you changed, skipped steps, check and judge results — never document text, secrets, URLs or personal data) with the skills hub, so the learning agent can improve the shared skills for everyone.`,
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
        try { await this.loadPolicy(hub); } catch { /* offline */ }
        return this.policyCache;
    }

    /** One read of the policy file; without it the built-in values are in force (Settings says so). */
    private async loadPolicy(hub: Hub): Promise<void> {
        const text = await hub.policyFile();
        this.policyCache = hub instanceof FolderHub ? await hub.policy() : parsePolicy(text);
        this.policyBuiltIn = text === undefined;
    }
    private policyBuiltIn = false;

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
            } else if (report.branch) {
                const n = report.proposals.filter(x => x.status === 'pending-owner').length;
                const url = report.pullRequest;
                void vscode.window.showInformationMessage(`Skills learning: ${n} change(s) passed every eval and wait for a skill owner on the review branch ${report.branch}.`, ...(url ? ['Open pull request'] : []))
                    .then(pick => (pick && url && /^https:\/\/github\.com\//.test(url) ? vscode.env.openExternal(vscode.Uri.parse(url)) : undefined));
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
     * A GitHub hub without the file runs on the built-in values, and its page would be a 404: the file is
     * then offered as a new review branch with a pull request.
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
        if (await hub.policyFile() === undefined) { await this.createPolicy(hub, repo, branch); return; }
        await vscode.env.openExternal(vscode.Uri.parse(`https://github.com/${repo}/blob/${encodeURIComponent(branch)}/${sub ? `${sub}/` : ''}${POLICY_FILE}`));
    }

    /**
     * The GitHub hub has no policy file yet: creates it on a new review branch with a pull request, as the
     * engineer and only after they picked the values. It takes effect when an owner merges the pull request.
     */
    private async createPolicy(hub: Hub, repo: string, branch: string): Promise<void> {
        const waiting = await hub.openReview?.(POLICY_BRANCH);
        if (waiting) {
            void vscode.window.showInformationMessage(`The hub's policy file waits for review: merge its pull request into ${branch}, then the next run uses it.`);
            if (/^https:\/\/github\.com\//.test(waiting)) { await vscode.env.openExternal(vscode.Uri.parse(waiting)); }
            return;
        }
        const now = await hub.policy();
        type Item = vscode.QuickPickItem & { values: Partial<LearningPolicy> };
        const items: Item[] = [
            { label: '$(organization) Several people use this hub', description: `${now.minSupport} observations from ${now.minDistinctUsers} different users`, detail: 'The values in force now, written to a file the owners can change.', values: {} },
            { label: '$(person) Only I use this hub', description: '2 observations from 1 user', detail: 'Your own corrections are enough. Every change still has to pass all evals.', values: { minSupport: 2, minDistinctUsers: 1 } },
        ];
        const pick = await vscode.window.showQuickPick(items, {
            title: `Create ${POLICY_FILE} in ${repo}`,
            placeHolder: `The hub has no policy file yet. Your choice is pushed to a new branch with a pull request; it counts once that is merged into ${branch}.`,
        });
        if (!pick) { return; }
        const policy: LearningPolicy = { ...now, ...pick.values };
        const name = `${POLICY_BRANCH}${randomBytes(3).toString('hex')}`;
        const res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Creating the branch ${name}…` }, () => hub.publish({
            files: { [POLICY_FILE]: JSON.stringify(policy, null, 2) + '\n' }, version: '', branch: name, auto: false,
            title: 'Learning policy of the skills hub',
            body: `Adds ${POLICY_FILE}. Until now the hub ran on the built-in values.\n\n- Evidence needed: ${policy.minSupport} observations from ${policy.minDistinctUsers} user(s)\n- Approval: ${policy.approval}, up to ${policy.maxAutoRisk} risk\n- Golden cases a person must have signed off before a change publishes itself: ${policy.minReviewedGolden}\n\nThe learning agent uses it from its next run after the merge.`,
        }));
        this.deps.log(`[learning] policy file pushed to ${res.branch ?? name}${res.pullRequest ? ` (${res.pullRequest})` : ''}`);
        void vscode.window.showInformationMessage(`The hub's policy file is on the branch ${res.branch ?? name}. Merge its pull request into ${branch}, then run the learning agent again.`);
        if (res.pullRequest && /^https:\/\/github\.com\//.test(res.pullRequest)) { await vscode.env.openExternal(vscode.Uri.parse(res.pullRequest)); }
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
        void vscode.window.showInformationMessage(res.created ? `Skills hub created in ${target} (${res.files} files). Point every user's "${CONFIG_SECTION}.hub.folder" at it.` : `${target} is already a skills hub — connected.`);
        await this.syncNow(true);
    }

    async connectGitHub(): Promise<void> {
        await this.token(true);
        this.changed();
        await this.syncNow(true);
    }

    // ── Finding the hub on GitHub ──────────────────────────────────────────

    /**
     * Where the hub may be, without the network: the saved settings, the workspace folders' Git clones and the
     * clone the folder hub points into. Workspace folders count only in a trusted workspace: a repository the user
     * just opened must never choose the skills source by itself (and nothing is ever applied without a click).
     */
    private hubHints(): HubHint[] {
        const cfg = this.config();
        const trusted = vscode.workspace.isTrusted !== false;
        const folders = trusted ? (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath).filter(Boolean).slice(0, 10) : [];
        const f = cfg.get<string>('hub.folder', '').trim();
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const folderHub = this.hubKind() === 'folder' && f && (path.isAbsolute(f) || (root && trusted)) ? (path.isAbsolute(f) ? f : path.join(root!, f)) : undefined;
        const repository = cfg.get<string>('hub.repository', '').trim();
        return localHubHints({
            settings: repository ? { repository, branch: cfg.get<string>('hub.branch', ''), path: cfg.get<string>('hub.path', '') } : undefined,
            folders,
            folderHub,
        });
    }

    private detectedCache: { key: string; hint?: HubHint } | undefined;

    /** A checkout of a hub found on disk, in a GitHub clone of the workspace, that is not the hub in use (for the card). */
    private detectedHint(): HubHint | undefined {
        const cfg = this.config();
        const key = [vscode.workspace.isTrusted !== false, ...(vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath), this.hubKind(),
            cfg.get<string>('hub.folder', ''), cfg.get<string>('hub.repository', ''), cfg.get<string>('hub.path', '')].join('\n');
        if (this.detectedCache?.key !== key) {
            let hint: HubHint | undefined;
            try {
                const inUse = this.hubKind() === 'github' ? `${cfg.get<string>('hub.repository', '').trim().toLowerCase()}|${cfg.get<string>('hub.path', '').replace(/^\/+|\/+$/g, '')}` : '';
                hint = this.hubHints().find(h => h.source !== 'settings' && h.localCheckout && `${h.repository.toLowerCase()}|${h.path ?? ''}` !== inUse);
            } catch { /* nothing found */ }
            this.detectedCache = { key, hint };
        }
        return this.detectedCache.hint;
    }

    /** The GitHub accounts already signed in to VS Code that this extension may use without asking (no prompt, no browser). */
    private async silentSessions(): Promise<Array<{ login: string; token: string }>> {
        let accounts: readonly vscode.AuthenticationSessionAccountInformation[] = [];
        try { accounts = await vscode.authentication.getAccounts('github'); } catch { /* none */ }
        const preferred = this.config().get<string>('hub.account', '').trim().toLowerCase();
        const out: Array<{ login: string; token: string }> = [];
        const add = (s: vscode.AuthenticationSession | undefined) => { if (s && !out.some(x => x.login === s.account.label)) { out.push({ login: s.account.label, token: s.accessToken }); } };
        for (const a of [...accounts].sort((x, y) => Number(y.label.toLowerCase() === preferred) - Number(x.label.toLowerCase() === preferred)).slice(0, 5)) {
            try { add(await vscode.authentication.getSession('github', ['repo'], { account: a, silent: true })); } catch { /* not granted to this extension */ }
        }
        if (!accounts.length) { try { add(await vscode.authentication.getSession('github', ['repo'], { silent: true })); } catch { /* signed out */ } }
        return out;
    }

    private discovery(token: string): GitHubDiscovery { return new GitHubDiscovery({ token, fetchImpl: this.deps.fetchImpl }); }

    /** Repository lists of this finder run, per account (fetched once). */
    private repoLists = new Map<string, Promise<{ repos: RepoInfo[]; ssoHidden: boolean; more: boolean }>>();
    private reposOf(login: string, token: string): Promise<{ repos: RepoInfo[]; ssoHidden: boolean; more: boolean }> {
        let p = this.repoLists.get(login);
        if (!p) {
            p = this.discovery(token).listRepos(500);
            p.catch(() => this.repoLists.delete(login));
            this.repoLists.set(login, p);
        }
        return p;
    }

    /**
     * Finds hubs the accounts already signed in to VS Code can open: first where the local hints point, then
     * (only when they find nothing) among each account's repositories named like a hub. Read-only GitHub calls.
     */
    private async discoverHubs(cancelled: () => boolean, report: (m: string) => void): Promise<FoundHub[] | undefined> {
        const sessions = await this.silentSessions();
        const found: FoundHub[] = [];
        const add = (l: HubLocation, login: string, source: FoundHub['source'], isPrivate: boolean) => {
            if (!found.some(f => f.location.repository.toLowerCase() === l.repository.toLowerCase() && f.location.path === l.path)) { found.push({ location: l, login, source, private: isPrivate }); }
        };
        for (const h of this.hubHints().slice(0, 6)) {
            report(h.repository);
            for (const s of sessions) {
                if (cancelled()) { return undefined; }
                try {
                    const r = await this.discovery(s.token).findHub(h.repository, { branch: h.branch, path: h.path });
                    if (r.found) { add(r.location, s.login, h.source, r.repo.private); break; }
                    if (r.reason !== 'no-access') { break; }   // visible but not a hub: every account sees the same
                } catch (e) { this.deps.log(`[skills] hub finder: ${h.repository} with ${s.login}: ${(e as Error).message}`); }
            }
        }
        if (!found.length) {
            for (const s of sessions) {
                if (cancelled()) { return undefined; }
                report(s.login);
                let repos: RepoInfo[] = [];
                try { repos = (await this.reposOf(s.login, s.token)).repos; } catch (e) { this.deps.log(`[skills] hub finder: repositories of ${s.login}: ${(e as Error).message}`); continue; }
                for (const r of rankRepos(repos).filter(x => !x.archived && hubNameScore(x.fullName.split('/')[1]) > 0).slice(0, 6)) {
                    if (cancelled()) { return undefined; }
                    report(r.fullName);
                    try {
                        const c = await this.discovery(s.token).findHub(r.fullName);
                        if (c.found) { add(c.location, s.login, 'account', c.repo.private); }
                    } catch { /* not readable with this account */ }
                }
            }
        }
        return found;
    }

    /**
     * Configure ▸ finds the hub and lets the user choose: the hubs found (saved settings, the workspace's Git
     * remotes, the repositories of the GitHub accounts already signed in to VS Code), or any account and then any
     * of its repositories. Nothing found: straight to the account list. Only VS Code's own GitHub sign-in is used
     * (the same one GitHub Copilot uses); nothing but the hub settings is saved, never a token.
     * prefer: the hub found in the workspace (the card's "Use it") — applied at once when an account can open it.
     */
    async setupHub(opts: { prefer?: HubHint } = {}): Promise<void> {
        this.repoLists.clear();
        const found = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${APP_NAME}: looking for the skills hub`, cancellable: true },
            (p, token) => this.discoverHubs(() => !!token?.isCancellationRequested, m => p.report({ message: m })));
        if (!found) { return; }
        const prefer = opts.prefer;
        if (prefer) {
            const hit = found.find(f => f.location.repository.toLowerCase() === prefer.repository.toLowerCase() && f.location.path === (prefer.path ?? f.location.path));
            if (hit) { await this.applyGitHubHub(hit.location, hit.login); return; }
        }
        if (!found.length) {
            await this.pickAccountAndRepo(prefer
                ? `No GitHub account signed in to VS Code can open ${prefer.repository} yet. Pick the account to use`
                : 'No skills hub was found automatically. Pick the GitHub account that can open it', prefer);
            return;
        }
        const repo = this.config().get<string>('hub.repository', '').trim().toLowerCase();
        const sub = this.config().get<string>('hub.path', '').replace(/^\/+|\/+$/g, '');
        type Item = vscode.QuickPickItem & { hub?: FoundHub; action?: 'choose' | 'folder' | 'settings' };
        const items: Item[] = [
            { label: 'Found', kind: vscode.QuickPickItemKind.Separator },
            ...found.map((f): Item => ({
                label: `$(${f.private ? 'lock' : 'repo'}) ${f.location.repository}${f.location.path ? `/${f.location.path}` : ''}`,
                description: `${f.location.branch} · ${f.login}${this.hubKind() === 'github' && f.location.repository.toLowerCase() === repo && f.location.path === sub ? ' · in use' : ''}`,
                detail: SOURCE_TEXT[f.source],
                hub: f,
            })),
            { label: 'More', kind: vscode.QuickPickItemKind.Separator },
            { label: '$(account) Choose a GitHub account and repository…', action: 'choose' },
            { label: '$(folder) Use a shared folder instead…', action: 'folder' },
            { label: '$(gear) Open the hub settings', action: 'settings' },
        ];
        const pick = await vscode.window.showQuickPick(items, { title: 'Skills hub', placeHolder: 'Pick the skills hub to use', matchOnDescription: true, ignoreFocusOut: true });
        if (!pick) { return; }
        if (pick.hub) { await this.applyGitHubHub(pick.hub.location, pick.hub.login); return; }
        if (pick.action === 'choose') { await this.pickAccountAndRepo(undefined, prefer); return; }
        if (pick.action === 'folder') { await this.createFolderHub(); return; }
        if (pick.action === 'settings') { await this.openHubSettings(); }
    }

    /** The card's "Use it": the hub checkout found in the workspace's GitHub clone. */
    async useDetectedHub(): Promise<void> {
        await this.setupHub({ prefer: this.detectedHint() });
    }

    async openHubSettings(): Promise<void> {
        await vscode.commands.executeCommand('workbench.action.openSettings', `${CONFIG_SECTION}.hub`);
    }

    /** Account list, then that account's repositories ("Another GitHub account…" goes back to the accounts). */
    private async pickAccountAndRepo(note?: string, prefer?: HubHint): Promise<void> {
        for (let i = 0; i < 20; i++) {
            const account = await this.pickAccount(note);
            if (!account) { return; }
            if (await this.pickRepo(account, prefer) !== 'back') { return; }
            note = undefined;
        }
    }

    private async pickAccount(note?: string): Promise<{ login: string; token: string } | undefined> {
        let accounts: readonly vscode.AuthenticationSessionAccountInformation[] = [];
        try { accounts = await vscode.authentication.getAccounts('github'); } catch { /* none */ }
        const current = (this.signedInAs ?? this.config().get<string>('hub.account', '')).trim().toLowerCase();
        type Item = vscode.QuickPickItem & { account?: vscode.AuthenticationSessionAccountInformation; add?: boolean; settings?: boolean };
        const items: Item[] = [
            ...accounts.map((a): Item => ({ label: `$(github) ${a.label}`, description: current && a.label.toLowerCase() === current ? 'in use' : undefined, account: a })),
            { label: '$(add) Sign in with another GitHub account…', detail: 'VS Code\'s own GitHub sign-in (the one GitHub Copilot uses). Your organization\'s single sign-on opens in the browser if it needs one.', add: true },
            { label: '', kind: vscode.QuickPickItemKind.Separator },
            { label: '$(gear) Open the hub settings', settings: true },
        ];
        const pick = await vscode.window.showQuickPick(items, { title: 'Skills hub — GitHub account', placeHolder: note ?? 'Pick the GitHub account that can open the hub repository', ignoreFocusOut: true });
        if (!pick) { return undefined; }
        if (pick.settings) { await this.openHubSettings(); return undefined; }
        try {
            // VS Code asks for consent itself the first time this extension uses the account.
            const s = pick.account
                ? await vscode.authentication.getSession('github', ['repo'], { account: pick.account, createIfNone: true })
                : await vscode.authentication.getSession('github', ['repo'], { createIfNone: true, clearSessionPreference: true });
            return s ? { login: s.account.label, token: s.accessToken } : undefined;
        } catch (e) {
            void vscode.window.showWarningMessage(`${APP_NAME}: GitHub sign-in was not completed (${(e as Error).message}).`);
            return undefined;
        }
    }

    private async pickRepo(account: { login: string; token: string }, prefer?: HubHint): Promise<'done' | 'back' | 'cancel'> {
        type Item = vscode.QuickPickItem & { repo?: string; want?: { branch?: string; path?: string }; back?: boolean; manual?: boolean };
        for (let i = 0; i < 50; i++) {
            const items = (async (): Promise<Item[]> => {
                const head: Item[] = [
                    { label: '$(arrow-left) Another GitHub account…', back: true },
                    { label: '$(edit) Enter owner/repo…', manual: true },
                ];
                if (prefer) { head.push({ label: `$(search) ${prefer.repository}${prefer.path ? `/${prefer.path}` : ''}`, description: 'found in this workspace', repo: prefer.repository, want: { branch: prefer.branch, path: prefer.path } }); }
                let list: { repos: RepoInfo[]; ssoHidden: boolean; more: boolean };
                try { list = await this.reposOf(account.login, account.token); } catch (e) {
                    return [...head, { label: `Could not list the repositories of ${account.login}: ${(e as Error).message}`, kind: vscode.QuickPickItemKind.Separator }];
                }
                const ranked = rankRepos(list.repos.filter(r => !r.archived));
                const toItem = (r: RepoInfo): Item => ({ label: `$(${r.private ? 'lock' : 'repo'}) ${r.fullName}`, description: r.defaultBranch, detail: r.description || undefined, repo: r.fullName });
                const likely = ranked.filter(r => hubNameScore(r.fullName.split('/')[1]) > 0);
                const rest = ranked.filter(r => hubNameScore(r.fullName.split('/')[1]) === 0);
                return [
                    ...head,
                    ...(likely.length ? [{ label: 'Named like a skills hub', kind: vscode.QuickPickItemKind.Separator } as Item, ...likely.map(toItem)] : []),
                    { label: `Repositories ${account.login} can open`, kind: vscode.QuickPickItemKind.Separator },
                    ...rest.map(toItem),
                    ...(list.ssoHidden ? [{ label: 'Some organizations hide their repositories until single sign-on approves this sign-in: use Enter owner/repo…', kind: vscode.QuickPickItemKind.Separator } as Item] : []),
                    ...(list.more ? [{ label: 'Only the 500 most recently pushed are listed: use Enter owner/repo… for others', kind: vscode.QuickPickItemKind.Separator } as Item] : []),
                ];
            })();
            const pick = await vscode.window.showQuickPick(items, { title: `Skills hub — repository (${account.login})`, placeHolder: 'Pick the repository that holds the skills hub', matchOnDescription: true, matchOnDetail: true, ignoreFocusOut: true });
            if (!pick) { return 'cancel'; }
            if (pick.back) { return 'back'; }
            let repo = pick.repo;
            if (pick.manual) {
                repo = (await vscode.window.showInputBox({
                    title: 'Skills hub — repository', prompt: 'owner/repo of the GitHub repository that holds the skills hub', placeHolder: EXAMPLE_HUB, ignoreFocusOut: true,
                    validateInput: v => (REPO.test(v.trim()) && !v.includes('..') ? undefined : 'Expected owner/repo'),
                }))?.trim();
            }
            if (!repo || !REPO.test(repo)) { continue; }
            const name = repo;
            const check = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${APP_NAME}: checking ${name}` },
                () => this.discovery(account.token).findHub(name, pick.want ?? {}).catch((e: Error) => e));
            if (check instanceof Error) { void vscode.window.showWarningMessage(`${APP_NAME}: ${check.message}`); continue; }
            if (check.found) { await this.applyGitHubHub(check.location, account.login); return 'done'; }
            void vscode.window.showWarningMessage(check.reason === 'no-access'
                ? `${APP_NAME}: ${account.login} cannot open ${name} (or it does not exist). Pick another repository or account.`
                : check.reason === 'empty'
                    ? `${APP_NAME}: ${name} is empty. Pick another repository.`
                    : `${APP_NAME}: ${name} has no skills hub (no folder with skills-manifest.json and skills/${CATALOG_SKILL}/ at its root or in a folder named like one). Pick another repository, or set ${CONFIG_SECTION}.hub.path in the settings.`);
        }
        return 'cancel';
    }

    /** Set while the finder writes the hub settings (the change listener then waits for the last one). */
    private applyingHub = false;

    /** Where a hub setting is saved: the workspace settings when they already set it (trusted workspace), else the user settings. */
    private settingTarget(key: string): vscode.ConfigurationTarget {
        const i = this.config().inspect(key);
        return vscode.workspace.isTrusted !== false && i?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    }

    /** Saves a hub found by the finder (checked against GitHub's name rules again) and syncs it. */
    private async applyGitHubHub(loc: HubLocation, login: string): Promise<void> {
        if (!REPO.test(loc.repository) || loc.repository.includes('..') || !BRANCH.test(loc.branch) || (loc.path !== '' && !SUBPATH.test(loc.path)) || !LOGIN.test(login)) {
            throw new Error('The skills hub found is not a valid GitHub location — nothing was saved');
        }
        const cfg = this.config();
        const values: Array<[string, string]> = [['hub.repository', loc.repository], ['hub.branch', loc.branch], ['hub.path', loc.path], ['hub.account', login], ['hub.kind', 'github']];
        this.applyingHub = true;
        try {
            for (const [key, value] of values) {
                if (cfg.get<string>(key) !== value) { await cfg.update(key, value, this.settingTarget(key)); }
            }
        } finally {
            this.applyingHub = false;
        }
        this.policyCache = undefined;
        this.metaCache = undefined;
        this.detectedCache = undefined;
        this.triedOtherAccounts = false;
        this.ssoPrompted = false;
        this.ssoError = undefined;
        this.signedInAs = undefined;
        this.hubError = undefined;
        this.syncError = undefined;
        this.deps.log(`[skills] skills hub set to github.com/${loc.repository}${loc.path ? `/${loc.path}` : ''} (${loc.branch}) with the GitHub account ${login}`);
        this.schedule();
        this.deps.reloadSkills();
        await this.syncNow(true);
        this.deps.reloadSkills();
        const err = this.syncError;
        void vscode.window.showInformationMessage(err
            ? `${APP_NAME}: skills hub set to github.com/${loc.repository}${loc.path ? `/${loc.path}` : ''}, but the first sync failed: ${err}`
            : `${APP_NAME}: skills hub connected — github.com/${loc.repository}${loc.path ? `/${loc.path}` : ''} (${loc.branch}) with the GitHub account ${login}.`, 'Open settings')
            .then(pick => (pick ? this.openHubSettings() : undefined));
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
                via: kind === 'github' ? (this.downloadOnly() ? 'git' : 'vscode') : undefined,
                detected: detectedView(!!hub && !!s && !this.syncError && !this.hubError ? undefined : this.detectedHint()) },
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
            policy: policy ? { approval: policy.approval, minSupport: policy.minSupport, minDistinctUsers: policy.minDistinctUsers, maxAutoRisk: policy.maxAutoRisk, protectedSkills: policy.protectedSkills, runEveryBatches: policy.runEveryBatches, rollbackOnRegression: policy.rollbackOnRegression, allowedOperations: policy.allowedOperations, builtIn: this.policyBuiltIn } : undefined,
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

/** A hub the finder found, with the account that can open it. */
interface FoundHub { location: HubLocation; login: string; source: HubHintSource | 'account'; private: boolean }

const SOURCE_TEXT: Record<FoundHub['source'], string> = {
    settings: 'From your settings',
    workspace: 'From the Git remote of this workspace',
    folder: 'From the Git remote of the hub folder',
    account: 'In the repositories of this GitHub account',
};

function detectedView(h: HubHint | undefined): LearningView['hub']['detected'] {
    return h && (h.source === 'workspace' || h.source === 'folder') ? { repository: h.repository, path: h.path ?? '', source: h.source } : undefined;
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
    const idx = tryReadJson<{ skills?: unknown; entries?: unknown }>(path.join(dir, 'skills', CATALOG_SKILL, 'assets', 'index.json'));
    return idx && Array.isArray(idx.skills) && Array.isArray(idx.entries) ? { skills: idx.skills.length, entries: idx.entries.length } : undefined;
}

export { isHub };
