#!/usr/bin/env node
'use strict';
/**
 * The harness of this repository, one command for everything (npm run harness -- <command>).
 * Guide: docs/harness-start-here.md. Needs Node 20 and one install: npm --prefix vscode-extension ci
 */
const { parseArgs } = require('util');
const products = require('./lib/products');
const { parity, align } = require('./lib/parity');
const { checkAll } = require('./lib/check');
const { Loop, atRoot } = require('./lib/improve');
const J = require('./lib/journal');

const HELP = `npm run harness -- <command>

  status                         where both products stand, and what comes next
  check [--quick]                everything that has to hold before a merge; CI runs the same
        [--base-ref <ref>]         compare the skills with this commit (default: the last one)
        [--product <p>]            one product only; <p> is logicapps or adf
  test <p> [<part of a name>]    the tests of one product, or those whose file name has this part
  parity [--write [--from <p>]]  the files both extensions share: are they the same? copy the changed side over

  improve list [--fetch]         what the evidence says should get better, and who can act on it
  improve start <id>             a checkout of its own and a task text for one of them
        [--agent "<command>"]      let an agent do it: the task goes to its stdin
        [--title "…" --evidence "…" --product <p> --area code|skills]   something that is not in the list
  improve run <id> --agent "…"   let an agent go on with it  [--minutes 30] [--tries 2]
  improve check [<id>]           accuracy, tokens, tests, types: old and new side by side
  improve finish [<id>]          commit it on its branch for review  [--lesson "…"] [--push]
        [--accept <check>="why"]   overrule proof, old-tests or prompts, with a reason
  improve drop [<id>]            give up, and tell the next attempt why  --lesson "…"
  improve status                 the ones that are open

  logicapps <command>            the commands of one product: gate, golden, prompts, findings,
  adf <command>                  calibration, skills, redact-lld … ("logicapps help" lists them)

No command calls an AI model, except the agent you name yourself. Nothing is merged, and nothing is pushed without --push.`;

const text = { type: 'string' };
const many = { type: 'string', multiple: true };
const flag = { type: 'boolean' };
const SOURCE = { product: text, learning: text, observations: text, fetch: flag };
const CHECK = { accept: many, 'max-growth': text };
const AGENT = { agent: text, minutes: text, tries: text };
const OPTIONS = {
    status: {}, test: {},
    check: { quick: flag, 'base-ref': text, product: text },
    parity: { write: flag, from: text },
    'improve list': SOURCE,
    'improve start': { ...SOURCE, ...AGENT, ...CHECK, title: text, evidence: many, area: text, from: text },
    'improve run': { ...AGENT, ...CHECK }, 'improve check': CHECK, 'improve finish': { ...CHECK, lesson: text, push: flag },
    'improve drop': { lesson: text }, 'improve status': {},
};

function number(v, name, min, max) {
    if (v === undefined) { return undefined; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) { throw new Error(`--${name} is a number from ${min} to ${max} (got "${v}")`); }
    return n;
}
/** --accept proof="why" → { proof: 'why' } */
function accepted(list = []) {
    return Object.fromEntries(list.map(x => {
        const at = x.indexOf('=');
        if (at < 1 || !x.slice(at + 1).trim()) { throw new Error(`--accept needs a check and a reason, e.g. --accept proof="only a rename" (got "${x}")`); }
        return [x.slice(0, at), x.slice(at + 1).trim()];
    }));
}

function fetchObservations(root) {
    require('./lib/git').git(root, ['fetch', '--quiet', 'origin', '+refs/heads/skills-learning:refs/remotes/origin/skills-learning']);
}

async function improveList(loop, o) {
    if (o.fetch) { fetchObservations(loop.root); }
    const { list, sources } = await loop.evidence(o);
    const open = new Map(loop.tasks().map(t => [t.id, t]));
    const seen = list.map(f => ({ f, past: J.standing(J.entry(loop.root, loop.work, f.key), f, f.product), task: open.get(f.key) }));
    const now = seen.filter(x => x.past?.state !== 'waiting');
    const show = ({ f, past, task }) => {
        console.log(`  ${f.key}${task?.status === 'open' ? '   [started]' : task?.status === 'finished' ? `   [on ${task.branch}, for review]` : ''}`);
        console.log(`      ${f.title}${past ? ` — ${past.text}` : ''}`);
        for (const e of f.evidence.slice(0, 3)) { console.log(`        ${e.slice(0, 180)}`); }
        if (f.evidence.length > 3) { console.log(`        … ${f.evidence.length - 3} more`); }
        if (!f.area) { console.log(`      → ${f.next}`); }
    };
    const part = (title, items) => { if (items.length) { console.log(`\n${title}`); items.forEach(show); } };
    const can = now.filter(x => x.f.area);
    part('The loop can take these (improve start <id>)', can);
    part('Only people can solve these', now.filter(x => !x.f.area));
    const waiting = seen.filter(x => x.past?.state === 'waiting');
    if (waiting.length) { console.log('\nFixed, waiting for new evidence'); for (const { f, past } of waiting) { console.log(`  ${f.key} — ${past.text}`); } }
    console.log(`\nEvidence: ${sources.join(' · ')}${o.fetch ? '' : ' (as last fetched; newer: --fetch)'}`);
    if (can.length) { console.log(`Next: npm run harness -- improve start ${can[0].f.key}`); }
    return 0;
}

function improveStatus(loop) {
    const tasks = loop.tasks();
    if (!tasks.length) { console.log('No improvement is open. What could get better: npm run harness -- improve list'); return 0; }
    for (const t of tasks) {
        const c = t.status === 'open' ? J.read(loop.file(t.id, 'check.json')) : undefined;
        console.log(`${t.id}: ${t.title}`);
        console.log(t.status === 'open'
            ? `    open since ${t.started}, ${t.tree}\n    ${c ? (c.passed ? `the last check passed → improve finish ${t.id}` : `the last check refused it: ${c.checks.filter(x => !x.passed).map(x => x.title).join('; ')}`) : 'not checked yet'}`
            : `    finished on ${t.finished}: ${t.branch}${require('./lib/git').works(loop.root, ['merge-base', '--is-ancestor', t.commit, 'HEAD']) ? ', merged' : ', waits for review'}`);
    }
    return 0;
}

async function improve(sub, [id], o) {
    const loop = new Loop();
    const opts = { accept: accepted(o.accept), maxGrowth: number(o['max-growth'], 'max-growth', 0, 100) };
    const agent = { minutes: number(o.minutes, 'minutes', 1, 240), tries: number(o.tries, 'tries', 1, 3) };
    const limits = Object.fromEntries(Object.entries(agent).filter(([, v]) => v !== undefined));
    switch (sub) {
        case 'list': return improveList(loop, o);
        case 'status': return improveStatus(loop);
        case 'start': {
            if (o.fetch) { fetchObservations(loop.root); }
            const t = await loop.start({ id, title: o.title, evidence: o.evidence, product: o.product, area: o.area, from: o.from, learning: o.learning, observations: o.observations, maxGrowth: opts.maxGrowth });
            if (!o.agent) { console.log(`\nGive the task to an agent in that folder, or do it yourself. Then: npm run harness -- improve check ${t.id}`); return 0; }
            return (await loop.agent(t, o.agent, { ...limits, ...opts }))?.passed ? 0 : 1;
        }
        case 'run':
            if (!o.agent) { throw new Error('Name the agent: --agent "claude -p --permission-mode acceptEdits" (any command that reads a task from its stdin)'); }
            return (await loop.agent(loop.open(id), o.agent, { ...limits, ...opts }))?.passed ? 0 : 1;
        case 'check': return (await loop.check(loop.open(id), opts)).passed ? 0 : 1;
        case 'finish': return (await loop.finish(loop.open(id), { ...opts, lesson: o.lesson, push: o.push })) ? 0 : 1;
        case 'drop': loop.drop(loop.open(id), { lesson: o.lesson }); return 0;
        default: throw new Error(`improve list | start | run | check | finish | drop | status (got "${sub ?? ''}")`);
    }
}

async function status() {
    const loop = new Loop();
    const parts = await Promise.all(products.ALL.map(async p => {
        const seen = loop.observations(p);
        return { p, r: await products.harness(p, ['status', ...(seen ? ['--learning', seen] : [])], { capture: true }) };
    }));
    for (const { p, r } of parts) {
        console.log(`${p.name} (${p.ext}, ${p.skills})`);
        for (const l of r.out.trim().split('\n').filter(x => x && !x.startsWith('# '))) { console.log(`  ${atRoot(l, p).replace(/ \(findings lists them\)$/, '')}`); }
        console.log('');
    }
    const same = parity(products.HOME);
    const apart = same.files.length + same.other.length;
    console.log(apart ? `The two extensions differ in ${apart} place(s) where they should not: npm run harness -- parity` : `The two extensions share ${same.checked} files, all the same.`);
    const open = loop.tasks().filter(t => t.status === 'open');
    console.log(open.length ? `Improvements open: ${open.map(t => t.id).join(', ')} (improve status)` : 'What could get better: npm run harness -- improve list');
    return 0;
}

async function main(argv) {
    const [cmd, ...rest] = argv;
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { console.log(HELP); return 0; }
    if (products.ALL.some(p => p.id === cmd || p.ext === cmd)) { return (await products.harness(products.product(cmd), rest.length ? rest : ['help'])).code; }
    const name = cmd === 'improve' ? `improve ${rest.shift() ?? 'list'}` : cmd;
    if (/^(?:gate|golden|prompts|findings|calibration|skills|redact-lld)$/.test(name)) { throw new Error(`"${name}" is a command of one product: ${products.ALL.map(p => `npm run harness -- ${p.id} ${argv.join(' ')}`).join('  or  ')}`); }
    if (!OPTIONS[name]) { throw new Error(`Unknown command: ${name} (npm run harness lists them)`); }
    const { values: o, positionals } = parseArgs({ args: rest, options: OPTIONS[name], allowPositionals: true, strict: true });
    if (cmd === 'improve') { return improve(name.slice(8), positionals, o); }
    if (cmd === 'status') { return status(); }
    if (cmd === 'check') { return checkAll({ quick: o.quick, baseRef: o['base-ref'], only: o.product }); }
    if (cmd === 'test') {
        const p = products.product(positionals[0]);
        const files = positionals[1] ? products.testFiles(products.HOME, p).filter(f => f.toLowerCase().includes(positionals[1].toLowerCase())) : undefined;
        if (files && !files.length) { throw new Error(`No test file of ${p.ext} has "${positionals[1]}" in its name`); }
        const r = await products.tests(p, { files });
        for (const f of r.failed) { console.log(`FAIL  ${f.name}\n        ${f.error}`); }
        console.log(`${p.name}: ${r.passed.length} passed, ${r.failed.length} failed (${r.files} files, ${Math.round(r.ms / 1000)} s)`);
        return r.ok ? 0 : 1;
    }
    // parity
    if (o.from && !o.write) { throw new Error('--from goes with --write'); }
    if (o.write) {
        const { done, open } = align(products.HOME, o.from);
        for (const d of done) { console.log(`copied  ${d}`); }
        for (const x of open) { console.log(`open    ${x}`); }
    }
    const r = parity(products.HOME);
    for (const x of [...r.files.map(f => f.text), ...r.other]) { console.log(`FAIL  ${x}`); }
    const bad = r.files.length + r.other.length;
    console.log(bad ? `\n${bad} difference(s) in ${r.checked} shared files. Copy the changed side over: npm run harness -- parity --write` : `ok    ${r.checked} shared files are the same in both extensions`);
    return bad ? 1 : 0;
}

if (require.main === module) {
    // Piped into head or less, which stops reading: the end, not an error.
    process.stdout.on('error', e => { if (e.code !== 'EPIPE') { throw e; } process.exit(); });
    main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error(`ERROR ${e.message}`); process.exitCode = 2; });
}
module.exports = { main, accepted, HELP };
