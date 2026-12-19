/**
 * Runs the self-improvement harness CLI (src/learning/harnessCli.ts): bundles it with esbuild into
 * out-harness/ and runs it with the given arguments. Same code as the learning gate; no AI call.
 *   npm run harness -- status
 *   npm run harness -- golden compare --base <skills repo> --cand <changed copy>
 */
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const outfile = path.join(root, 'out-harness', 'harness.js');
esbuild.buildSync({
    entryPoints: [path.join(root, 'src', 'learning', 'harnessCli.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile,
    // The CLI imports no vscode API; the alias only keeps a stray import from breaking the bundle.
    alias: { vscode: path.join(root, 'test', 'mocks', 'vscode.ts') },
    logLevel: 'warning',
});
const r = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, SKILLS_REPO: process.env.SKILLS_REPO || path.resolve(root, '..', 'integration-skills') },
});
process.exit(r.status ?? 1);
