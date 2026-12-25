'use strict';
/**
 * Everything that has to hold before a change is merged, the same for a person and for CI. No AI call.
 * Parts that do not depend on each other run at the same time, within what the machine has.
 */
const fs = require('fs');
const path = require('path');
const products = require('./products');
const { parity } = require('./parity');
const { run } = require('./run');

const last = out => out.trim().split('\n').filter(Boolean).pop() ?? '';

/** What a run of a product's command line refused, one line each. */
const refusals = out => out.split('\n').filter(l => /^( {8}- | {2}- |FAIL {2}|ERROR )/.test(l)).map(l => l.trim().replace(/^- /, ''));

async function checkAll({ root = products.HOME, quick = false, baseRef = 'HEAD', only, log = console.log } = {}) {
    const t0 = Date.now();
    const list = products.ALL.filter(p => !only || p.id === products.product(only).id);
    const failed = [];
    const report = (title, problems, note, ms) => {
        if (problems.length) { failed.push(title); }
        log(`${problems.length ? 'FAIL' : 'ok  '}  ${title}${note ? ` — ${note}` : ''}${ms ? ` (${Math.max(1, Math.round(ms / 1000))} s)` : ''}`);
        for (const x of problems.slice(0, 20)) { log(`        - ${x}`); }
        if (problems.length > 20) { log(`        … and ${problems.length - 20} more`); }
    };

    const same = parity(root);
    report('Both extensions share the same learning code', [...same.files.map(f => f.text), ...same.other].map(x => `${x} (npm run harness -- parity --write)`), `${same.checked} files`);

    const cli = async (p, title, args, note) => {
        const r = await products.harness(p, [...args, '--root', path.join(root, p.skills)], { code: root, capture: true });
        const why = refusals(r.out);
        report(`${p.name}: ${title}`, r.code ? (why.length ? why : [last(r.out)]) : [], note?.exec(r.out)?.[1], r.ms);
    };
    const typed = async (p, part) => {
        const t = Date.now();
        const errors = await products.types(p, part, { code: root });
        const title = `${p.name}: types${part === 'webview' ? ' of the web view' : ''}`;
        if (errors) { return report(title, errors, undefined, Date.now() - t); }
        const how = `packages not installed: npm --prefix vscode-extension/${part === 'webview' ? 'webview-ui-src ' : ''}ci`.replace('/ci', ' ci');
        if (process.env.CI) { report(title, [how]); } else { log(`skip  ${title} — ${how}`); }
    };

    // Short ones first: a mistake shows within seconds.
    await Promise.all([
        (async () => {
            const dir = path.join(root, 'tools', 'harness', 'test');
            const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.test.js')).map(f => path.join(dir, f)) : [];
            // Without a file name, node --test would look for tests in the whole repository.
            if (!files.length) { return report('Tests of the harness itself', ['none found in tools/harness/test']); }
            const r = await run(process.execPath, ['--test', '--test-reporter=tap', ...files], { capture: true, cwd: root });
            const t = products.readTap(r.out);
            report(`Tests of the harness itself: ${t.passed.length} passed`, r.code ? (t.failed.length ? t.failed.map(f => `${f.name}: ${f.error}`) : [last(r.out)]) : [], undefined, r.ms);
        })(),
        ...list.map(async p => {
            await cli(p, `skills against ${baseRef}, every eval of the learning gate`, ['gate', '--base-ref', baseRef], /(\d+ file\(s\) differ)/);
            await cli(p, 'golden workflows against the committed baseline', ['golden', 'check'], /\n(\d+ case\(s\).*)/);
            await cli(p, 'build prompts against the committed baseline', ['prompts', 'check'], /\n(prompt size.*)/);
        }),
    ]);
    await Promise.all(list.flatMap(p => [typed(p, 'host'), typed(p, 'webview')]));
    if (!quick) {
        await Promise.all(list.map(async p => {
            const r = await products.tests(p, { code: root, concurrency: products.lanes(list.length) });
            report(`${p.name}: ${r.passed.length} tests passed`, r.failed.map(f => `${f.name}: ${f.error}`), undefined, r.ms);
        }));
    }
    log(failed.length ? `\nFAIL — ${failed.length} of the checks` : `\nPASS in ${Math.round((Date.now() - t0) / 1000)} s${quick ? ' (without the test suites: leave --quick out before you merge)' : ''}`);
    return failed.length ? 1 : 0;
}

module.exports = { checkAll };
