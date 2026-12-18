/**
 * Runs test/vscode/suite.ts inside a real, isolated VS Code (own profile, no other extensions).
 *   node test/vscode/run.js            (uses the installed VS Code, or downloads one)
 */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const esbuild = require('esbuild');
const { runTests } = require('@vscode/test-electron');

(async () => {
    const root = path.resolve(__dirname, '..', '..');
    const out = path.join(root, 'out-test', 'vscode');
    esbuild.buildSync({ entryPoints: [path.join(__dirname, 'suite.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node20', outfile: path.join(out, 'suite.js'), external: ['vscode'], logLevel: 'warning' });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-vscode-'));
    const ws = path.join(tmp, 'workspace');
    fs.mkdirSync(ws);
    const installed = ['/Applications/Visual Studio Code.app/Contents/MacOS/Code', '/Applications/Visual Studio Code.app/Contents/MacOS/Electron'].find(p => fs.existsSync(p));
    try {
        await runTests({
            ...(installed && !process.env.VSCODE_DOWNLOAD ? { vscodeExecutablePath: installed } : {}),
            extensionDevelopmentPath: root,
            extensionTestsPath: path.join(out, 'suite.js'),
            launchArgs: [ws, '--disable-extensions', '--user-data-dir', path.join(tmp, 'user'), '--extensions-dir', path.join(tmp, 'ext'), '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-telemetry'],
            extensionTestsEnv: { LOGICAPP_BUILDER_TEST: '1', LAB_TMP: tmp, LAB_SEED: path.join(root, 'hub-seed') },
        });
        console.log('VS Code integration: PASS');
    } catch (e) {
        console.error('VS Code integration: FAIL', e && e.message ? e.message : e);
        process.exitCode = 1;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})();
