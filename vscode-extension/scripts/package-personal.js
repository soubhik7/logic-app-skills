/**
 * npm run package:personal — a .vsix for your own machine only.
 *
 * It differs from `npm run package` in one thing: the Claude Code engine also accepts a claude.ai plan sign-in
 * (Pro, Max, …). Anthropic does not let other developers' products use their users' plans, so do not publish or
 * share this file: https://code.claude.com/docs/en/legal-and-compliance. See src/shared/buildKind.ts.
 */
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const { name, version } = require(path.join(root, 'package.json'));
const out = `${name}-${version}-personal.vsix`;
const vsce = require.resolve('@vscode/vsce/vsce', { paths: [root] });
const r = spawnSync(process.execPath, [vsce, 'package', '--allow-missing-repository', '--out', out], {
    cwd: root, stdio: 'inherit', env: { ...process.env, LAB_PERSONAL_BUILD: '1' },
});
if (r.status === 0) { console.log(`\n${out} is for your own machine only: do not publish or share it.`); }
process.exit(r.status ?? 1);
