/**
 * Bundles test/*.test.ts with esbuild and runs them with the Node test runner.
 * Tests cover the pure modules (no vscode import) against the real integration-skills folder.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.ts') && (!process.env.TEST_ONLY || f.includes(process.env.TEST_ONLY)));
const outdir = path.join(root, 'out-test');
fs.rmSync(outdir, { recursive: true, force: true });
esbuild.buildSync({
    entryPoints: files.map(f => path.join(__dirname, f)),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outdir,
    // The extension host modules import `vscode`; tests get the in-memory mock instead.
    alias: { vscode: path.join(__dirname, 'mocks', 'vscode.ts') },
    sourcemap: 'inline',
    logLevel: 'warning',
});
const r = spawnSync(process.execPath, ['--enable-source-maps', '--test', ...files.map(f => path.join(outdir, f.replace(/\.ts$/, '.js')))], {
    stdio: 'inherit',
    cwd: root,
    env: { ...process.env, SKILLS_DIR: process.env.SKILLS_DIR || path.resolve(root, '..', 'integration-skills', 'skills') },
});
process.exit(r.status ?? 1);
