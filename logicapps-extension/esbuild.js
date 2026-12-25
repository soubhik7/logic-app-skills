/**
 * Bundles the extension host into out/extension.js (CommonJS, Node 20) with every runtime
 * dependency inlined, so the VSIX never ships node_modules.
 *   node esbuild.js          production bundle (minified)
 *   node esbuild.js --watch  development watch mode
 */
'use strict';
const esbuild = require('esbuild');

const watch = process.argv.includes('--watch');
// Set by scripts/package-personal.js only: a build for one's own machine, never for publishing (src/shared/buildKind.ts).
const personal = process.env.LAB_PERSONAL_BUILD === '1';
/** @type {import('esbuild').BuildOptions} */
const config = {
    entryPoints: ['./src/extension.ts'],
    bundle: true,
    outfile: 'out/extension.js',
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
    define: { __PERSONAL_BUILD__: String(personal) },
    sourcemap: watch,
    minify: !watch,
    logLevel: 'info',
};

if (personal) { console.log('PERSONAL BUILD: accepts a claude.ai plan sign-in. Do not publish or share it.'); }

if (watch) {
    esbuild.context(config).then(ctx => ctx.watch()).catch(() => process.exit(1));
} else {
    esbuild.build(config).catch(() => process.exit(1));
}
