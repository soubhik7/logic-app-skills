/**
 * Runs the self-improvement harness of this extension (src/learning/harnessCli.ts). Same code as the learning gate;
 * no AI call. The repo root has the same commands for both extensions, and more: docs/harness-start-here.md
 *   npm run harness -- status
 *   npm run harness -- golden compare --base <skills repo> --cand <changed copy>
 */
'use strict';
const path = require('path');
const { harness, product } = require('../../tools/harness/lib/products');

harness(product(path.basename(path.resolve(__dirname, '..'))), process.argv.slice(2))
    .then(r => { process.exitCode = r.code; }, e => { console.error(`ERROR ${e.message}`); process.exitCode = 2; });
