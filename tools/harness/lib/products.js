'use strict';
/**
 * The two builders of this repository, and how to run their code: the harness command line of each
 * (src/learning/harnessCli.ts), their tests and their type checks.
 *
 * An extension without its own node_modules uses those of the other one (parity.js checks that both name the same
 * packages), so one install is enough (see install below).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('./run');

/** The checkout this copy of the harness is in. */
const HOME = path.resolve(__dirname, '..', '..', '..');

/** Two folders each, called after the product. former: what the skills folder was called before; shared data may still have that name. */
const PRODUCTS = {
    logicapps: { id: 'logicapps', ext: 'logicapps-extension', skills: 'logicapps-skills', former: ['integration-skills'], name: 'Logic App Builder' },
    adf: { id: 'adf', ext: 'adf-extension', skills: 'adf-skills', former: [], name: 'ADF Pipeline Builder' },
};
const ALL = Object.values(PRODUCTS);
/** A product by its short name or by the folder of its extension. */
function product(name) {
    const p = PRODUCTS[name] ?? ALL.find(x => x.ext === name);
    if (!p) { throw new Error(`Which product? ${ALL.map(x => x.id).join(' or ')} (got "${name}")`); }
    return p;
}

const PARTS = { host: '', webview: 'webview-ui-src' };
/** The command that installs the packages of a part, for both extensions. */
const install = (part = 'host') => `npm --prefix ${path.posix.join(PRODUCTS.logicapps.ext, PARTS[part])} ci`;

/** The node_modules a part of an extension can use: its own, the other extension's, or those of this checkout. */
function modulesFor(tree, p, part = 'host') {
    const exts = [p.ext, ...ALL.map(x => x.ext)];
    for (const root of [tree, HOME]) {
        for (const e of exts) {
            const dir = path.join(root, e, PARTS[part], 'node_modules');
            if (fs.existsSync(path.join(dir, 'typescript', 'package.json'))) { return dir; }
        }
    }
    return undefined;
}
function needModules(tree, p, part) {
    const dir = modulesFor(tree, p, part);
    if (!dir) { throw new Error(`The packages are not installed. Run once: ${install(part)}`); }
    return dir;
}

/** Gives a second checkout the packages of this one, as links, so that npm test and every editor work in it. */
function linkModules(tree) {
    for (const p of ALL) {
        for (const part of Object.keys(PARTS)) {
            const dir = path.join(tree, p.ext, PARTS[part]);
            const from = modulesFor(HOME, p, part);
            if (from && fs.existsSync(dir) && !fs.existsSync(path.join(dir, 'node_modules'))) { fs.symlinkSync(from, path.join(dir, 'node_modules'), 'junction'); }
        }
    }
}

const temps = [];
function tempDir(prefix) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    if (!temps.length) { process.once('exit', () => { for (const t of temps) { try { fs.rmSync(t, { recursive: true, force: true }); } catch { /* the system clears it */ } } }); }
    temps.push(d);
    return d;
}

/** Bundles TypeScript files of an extension into a folder of its own (nothing is written into the extension). */
function bundle(tree, p, files) {
    const ext = path.join(tree, p.ext);
    const mods = needModules(tree, p);
    const outdir = tempDir('harness-run-');
    require(path.join(mods, 'esbuild')).buildSync({
        entryPoints: files, outdir, outbase: path.dirname(files[0]), bundle: true, platform: 'node', format: 'cjs', target: 'node20', absWorkingDir: ext, nodePaths: [mods],
        // Tests get the in-memory vscode; the command line imports none, and must not break if it ever does.
        alias: { vscode: path.join(ext, 'test', 'mocks', 'vscode.ts') }, sourcemap: 'inline', logLevel: 'silent',
    });
    return files.map(f => path.join(outdir, path.basename(f).replace(/\.ts$/, '.js')));
}

const clis = new Map();
/** Forgets the bundled command lines: the code of a checkout may have changed since. */
const forget = () => clis.clear();
/**
 * Runs the harness command line of a product. `code`: the checkout whose code runs; its skills are used unless
 * --root or SKILLS_REPO names others. Paths in `args` are relative to where the person typed the command.
 */
async function harness(p, args, { code = HOME, capture = false } = {}) {
    const key = `${code}|${p.id}`;
    if (!clis.has(key)) { clis.set(key, bundle(code, p, [path.join(code, p.ext, 'src', 'learning', 'harnessCli.ts')])[0]); }
    return run(process.execPath, [clis.get(key), ...args], { capture, cwd: process.env.INIT_CWD || process.cwd(), env: { SKILLS_REPO: process.env.SKILLS_REPO || path.join(code, p.skills) } });
}

/** How many test files run at the same time when `suites` suites share the machine. */
function lanes(suites = 1) {
    const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
    return Math.max(2, Math.min(4, Math.floor((cores - 1) / suites)));
}

/** Results of a TAP report, top level only: { passed: [name], failed: [{ name, error }] }. */
function readTap(text) {
    const passed = [];
    const failed = [];
    const lines = text.split('\n');
    lines.forEach((l, i) => {
        const m = /^(not )?ok \d+ - (.*?)(?: # (SKIP|TODO).*)?$/.exec(l);
        if (!m) { return; }
        const name = m[2].replace(/\\(.)/g, '$1');
        if (!m[1]) { if (!m[3]) { passed.push(name); } return; }
        const block = [];
        for (let k = i + 1; k < lines.length && !/^ {2}\.\.\.$/.test(lines[k]); k++) { block.push(lines[k]); }
        const at = block.findIndex(x => /^ {2}error: /.test(x));
        const first = at < 0 ? '' : /^ {2}error: \|-?$/.test(block[at]) ? block.slice(at + 1).find(x => x.trim()) ?? '' : block[at].replace(/^ {2}error: /, '');
        const where = block.map(x => /([\w-]+\.test\.ts:\d+)/.exec(x)?.[1]).find(Boolean);
        failed.push({ name, error: `${first.trim().replace(/^'|'$/g, '').slice(0, 240)}${where ? ` (${where})` : ''}` });
    });
    return { passed, failed };
}

const testFiles = (tree, p) => fs.readdirSync(path.join(tree, p.ext, 'test')).filter(f => f.endsWith('.test.ts')).sort();

/** Runs test files of an extension (all of them by default) and returns what passed and what did not. */
async function tests(p, { code = HOME, files, concurrency = lanes() } = {}) {
    const names = files ?? testFiles(code, p);
    const t0 = Date.now();
    if (!names.length) { return { ok: true, files: 0, passed: [], failed: [], ms: 0 }; }
    let js;
    try { js = bundle(code, p, names.map(f => path.join(code, p.ext, 'test', f))); } catch (e) {
        const text = (e.errors ?? []).map(x => `${x.location ? `${x.location.file}:${x.location.line} ` : ''}${x.text}`).slice(0, 5);
        if (!text.length) { throw e; }
        return { ok: false, files: names.length, passed: [], failed: text.map(x => ({ name: 'the tests do not build', error: x })), broken: true, ms: Date.now() - t0 };
    }
    const r = await run(process.execPath, ['--enable-source-maps', '--test', `--test-concurrency=${concurrency}`, '--test-reporter=tap', ...js], {
        capture: true, cwd: path.join(code, p.ext), env: { SKILLS_DIR: path.join(code, p.skills, 'skills'), NODE_PATH: needModules(code, p) },
    });
    const found = readTap(r.out);
    if (r.code && !found.failed.length) { found.failed.push({ name: 'the test run', error: r.out.trim().split('\n').slice(-3).join(' ').slice(0, 300) }); }
    return { ok: r.code === 0, files: names.length, ...found, ms: Date.now() - t0 };
}

/** The type check of a part of an extension ('host' or 'webview'): the errors, or undefined when its packages are not installed. */
async function types(p, part, { code = HOME } = {}) {
    const dir = path.join(code, p.ext, PARTS[part]);
    const mods = modulesFor(code, p, part);
    if (!mods) { return undefined; }
    let config = path.join(dir, 'tsconfig.json');
    if (path.dirname(mods) !== dir) {
        // Packages of the other extension: the same settings, with the place to look for them.
        config = path.join(tempDir('harness-types-'), 'tsconfig.json');
        const own = JSON.parse(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'));
        const o = own.compilerOptions;
        const abs = x => path.resolve(dir, x);
        const paths = Object.fromEntries(Object.entries(o.paths ?? {}).map(([k, v]) => [k, v.map(x => path.resolve(abs(o.baseUrl ?? '.'), x))]));
        fs.writeFileSync(config, JSON.stringify({
            compilerOptions: {
                ...o, outDir: undefined, baseUrl: undefined, noEmit: true, rootDir: path.parse(dir).root, typeRoots: [path.join(mods, '@types')],
                paths: { ...paths, '*': [path.join(mods, '@types', '*'), path.join(mods, '*')] },
            },
            include: own.include.map(abs), exclude: (own.exclude ?? []).map(abs),
        }));
    }
    const r = await run(process.execPath, [path.join(mods, 'typescript', 'bin', 'tsc'), '-p', config, '--noEmit', '--pretty', 'false'], { capture: true, cwd: dir });
    return r.code === 0 ? [] : r.out.split('\n').filter(l => /error TS\d+/.test(l)).map(l => l.trim().slice(0, 300)).concat(r.out.includes('error TS') ? [] : [r.out.trim().slice(0, 300) || 'the type check failed']);
}

module.exports = { HOME, PRODUCTS, ALL, PARTS, product, install, modulesFor, linkModules, harness, forget, tests, testFiles, types, lanes, readTap, tempDir };
