/**
 * End-to-end in a real VS Code extension host (launched by test/vscode/run.js): activation,
 * contributions, the builder panel, PII redaction, the agent proposal path, save, the shared
 * skills hub (managed read-only skills, observation upload, tamper restore) and navigation.
 */
import * as vscode from 'vscode';
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { initFolderHub } from '../../src/learning/hubInit';
import type { BuilderController } from '../../src/controller';
import type { SessionView } from '../../src/shared/types';

const LLD = `# LLD I009001 — Order sync
Author: Jane Doe
Contact: jane.doe@acme-corp.com
## 4 Data flow
1. Receive the order from the Service Bus queue (setting Orders-SourceQueue), peek-lock.
2. GET the next page from the partner API.`;

const ok = (what: string) => console.log(`  ✔ ${what}`);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(pred: () => boolean, what: string, ms = 30_000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (pred()) { return; } await sleep(100); }
    throw new Error(`timed out: ${what}`);
}

export async function run(): Promise<void> {
    const ext = vscode.extensions.getExtension('SoubhikDevTools.logicapp-workflow-builder');
    assert.ok(ext, 'extension found');
    const t0 = Date.now();
    const api = await ext!.activate() as { controller: BuilderController } | undefined;
    ok(`activated in ${Date.now() - t0} ms`);
    assert.ok(api?.controller, 'test hook available');
    const c = api!.controller;
    const pkg = ext!.packageJSON;

    // ── contributions ──
    const all = await vscode.commands.getCommands(true);
    for (const cmd of pkg.contributes.commands) { assert.ok(all.includes(cmd.command), `command ${cmd.command}`); }
    ok(`${pkg.contributes.commands.length} commands registered`);
    const tools = vscode.lm.tools.map(t => t.name);
    for (const t of pkg.contributes.languageModelTools) { assert.ok(tools.includes(t.name), `tool ${t.name}`); }
    ok(`${pkg.contributes.languageModelTools.length} language model tools registered`);
    const cfg = () => vscode.workspace.getConfiguration('logicAppBuilder');
    assert.equal(cfg().get('hub.kind'), 'none');
    assert.equal(cfg().get('learning.shareObservations'), true);
    ok('configuration defaults');

    // ── panel, skills, documents ──
    await vscode.commands.executeCommand('logicAppBuilder.open');
    let s: SessionView = c.view();
    assert.equal(s.skills.ok, true);
    assert.equal(s.skills.source, 'bundled');
    ok(`bundled skills ${s.skills.version}: ${s.skills.skillCount} skills, ${s.skills.entryCount} catalog entries`);
    s = await c.handleApi('addPasted', { name: 'lld.md', text: LLD }) as SessionView;
    assert.ok(s.documents[0].redactedTotal >= 2);
    assert.ok(!s.documents[0].preview.includes('jane.doe@acme-corp.com') && !s.documents[0].preview.includes('Jane Doe'));
    ok(`PII redacted (${s.documents[0].redactedTotal} values)`);
    await assert.rejects(c.handleApi('analyze'), (e: Error) => { ok(`analyze without an AI engine fails cleanly: "${e.message.slice(0, 90)}"`); return true; });
    for (const cmd of ['logicAppBuilder.openSettings', 'logicAppBuilder.selectAiEngine', 'logicAppBuilder.showSkillsTracker', 'logicAppBuilder.showLearning']) {
        await vscode.commands.executeCommand(cmd);
    }
    ok('settings / tracker / learning commands run');

    // ── shared skills hub ──
    const tmp = process.env.LAB_TMP!;
    const hubDir = path.join(tmp, 'hub');
    const created = initFolderHub(hubDir, path.join(ext!.extensionPath, 'skills'), process.env.LAB_SEED);
    assert.ok(created.created && fs.existsSync(path.join(hubDir, 'skills-manifest.json')));
    await cfg().update('hub.kind', 'folder', vscode.ConfigurationTarget.Global);
    await cfg().update('hub.folder', hubDir, vscode.ConfigurationTarget.Global);
    await until(() => c.view().skills.source === 'managed', 'managed skills');
    s = c.view();
    const managedFile = path.join(s.skills.root, 'logicapps-triggers', 'assets', 'rules.json');
    assert.throws(() => fs.accessSync(managedFile, fs.constants.W_OK), 'managed skills are read-only');
    ok(`managed skills ${s.skills.version} from the hub, read-only on disk`);

    // ── build through the agent proposal path (no model needed) ──
    await c.handleApi('startBuilding', { index: -1 });
    const lib = c.skills!;
    const peek = lib.codeViewObject('trigger.serviceBus.queue.peekLock')!;
    const http = lib.codeViewObject('action.http')!;
    const raw = (kind: 'trigger' | 'action', name: string, catalogId: string, definition: Record<string, unknown>) => ({
        kind, mode: 'add' as const, name, catalogId, title: name, rationale: 'integration test', definition,
        appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [], confidence: 'high' as const,
    });
    const cts = new vscode.CancellationTokenSource();
    let decision = c.proposeFromAgent(raw('trigger', peek.name ?? 'When_messages_are_available', 'trigger.serviceBus.queue.peekLock', peek.value), cts.token);
    await until(() => !!c.view().pending, 'trigger proposal shown');
    await c.handleApi('accept', { index: 0 });
    assert.match(await decision, /ACCEPTED/);
    decision = c.proposeFromAgent(raw('action', 'Get_Next_Page', 'action.http', http.value), cts.token);
    await until(() => !!c.view().pending, 'action proposal shown');
    const edited = JSON.parse(JSON.stringify(http.value));
    edited.inputs.retryPolicy = { type: 'fixed', count: 3, interval: 'PT10S' };
    await c.handleApi('accept', { index: 0, definitionText: JSON.stringify(edited, null, 2) });
    assert.match(await decision, /ACCEPTED it after editing/);
    s = c.view();
    assert.equal(s.steps.length, 2);
    ok('trigger and action accepted from agent proposals (one edited)');

    // ── navigation after completion ──
    s = await c.handleApi('backToSetup') as SessionView;
    assert.equal(s.phase, 'setup');
    assert.equal(s.canResumeBuild, true);
    s = await c.handleApi('backToBuild') as SessionView;
    assert.equal(s.phase, 'build');
    assert.equal(s.steps.length, 2);
    ok('Documents → back to the workflow keeps every step');

    // ── save + observations shared ──
    s = await c.handleApi('save') as SessionView;
    assert.ok(s.saved, s.lastError);
    const wsRoot = vscode.workspace.workspaceFolders![0].uri.fsPath;
    assert.ok(fs.existsSync(path.join(wsRoot, 'src', 'LogicApp', s.settings.workflowName, 'workflow.json')));
    ok(`saved ${s.settings.workflowName}/workflow.json + report into the workspace`);
    await until(() => c.view().learning.sharing.uploaded >= 1, 'observation upload');
    const obsDir = path.join(hubDir, 'learning', 'observations');
    const files = fs.readdirSync(obsDir).flatMap(m => fs.readdirSync(path.join(obsDir, m)).map(f => path.join(obsDir, m, f)));
    const text = files.map(f => fs.readFileSync(f, 'utf8')).join('\n');
    assert.match(text, /"path":"inputs\.retryPolicy"/);
    assert.doesNotMatch(text, /Jane Doe|jane\.doe|acme-corp/);
    ok('sanitised observation shared with the hub (edit of inputs.retryPolicy recorded)');

    // ── tamper restore ──
    fs.chmodSync(managedFile, 0o644);
    fs.appendFileSync(managedFile, ' ');
    await c.handleApi('reloadSkills');
    await until(() => { const v = c.view(); return v.skills.source === 'managed' && !!v.learning.skills?.restored?.length && !v.learning.sync.running; }, 'restore');
    assert.throws(() => fs.accessSync(path.join(c.view().skills.root, 'logicapps-triggers', 'assets', 'rules.json'), fs.constants.W_OK));
    ok('a local edit of the managed skills is detected and the published copy restored');

    // ── leave settings as found ──
    await cfg().update('hub.kind', undefined, vscode.ConfigurationTarget.Global);
    await cfg().update('hub.folder', undefined, vscode.ConfigurationTarget.Global);
    await until(() => c.view().skills.source !== 'managed', 'back to unmanaged');
    ok(`back to ${c.view().skills.source} skills after the hub is removed`);
    const mem = process.memoryUsage();
    ok(`extension host heap ${Math.round(mem.heapUsed / 1e6)} MB`);
}
