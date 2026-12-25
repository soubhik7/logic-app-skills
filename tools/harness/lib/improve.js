'use strict';
/**
 * The improvement loop, for the code of the extensions and for the skills:
 *
 *   evidence → a checkout of its own → a change, by an agent or a person → checks → a branch for review
 *
 * The checks decide, not the author: they run the old and the new version side by side (does the new test fail without
 * the change, are the golden workflows rebuilt as well, do the prompts stay as small). Nothing is merged here, nothing
 * is pushed unless asked, and the checkout a person works in is never touched. What was tried is remembered (journal.js).
 */
const fs = require('fs');
const path = require('path');
const G = require('./git');
const J = require('./journal');
const A = require('./acceptance');
const products = require('./products');
const { parity } = require('./parity');
const { run } = require('./run');
const { taskText, retryText } = require('./task');

const { ALL, product, HOME } = products;

/** Growth of the build prompts a change may cause without a person saying so, in percent. */
const GROWTH = { code: 1, skills: 3 };
/** Checks a person can overrule with a reason, which is committed with the change. The others are never overruled here. */
const ACCEPTABLE = ['proof', 'old-tests', 'prompts'];
const HARNESS = 'npm run harness -- improve';

const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const read = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : undefined);
const seconds = ms => `${Math.max(1, Math.round(ms / 1000))} s`;
/** The commands of a product, as they are typed at the root of the repository. */
const atRoot = (text, p) => text.replace(/npm run harness -- (?=(?:gate|golden|prompts|findings|calibration|skills)\b)/g, `npm run harness -- ${p.id} `);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

class Loop {
    /** `deps` is replaced in tests: what runs the code of the products. */
    constructor(root = HOME, deps = {}) {
        this.root = root;
        this.work = path.join(root, '.harness');
        this.run = { harness: products.harness, forget: products.forget, tests: products.tests, types: products.types, linkModules: products.linkModules, lanes: products.lanes, log: console.log, ...deps };
    }
    log(s = '') { this.run.log(s); }
    dir(id) { return path.join(this.work, id); }
    file(id, name) { return path.join(this.work, id, name); }

    // ── what should get better ───────────────────────────────────────────────

    /**
     * The findings of both products, each with `product` and a `key` that names it here. Shared observations come from
     * the data branch as it was last fetched, or from a hub's learning folder.
     */
    async evidence({ observations = 'origin/skills-learning', learning, product: only } = {}) {
        if (learning && !only) { throw new Error('--learning is the learning folder of one hub: name its product too (--product logicapps | adf)'); }
        const list = [];
        const sources = [];
        await Promise.all(ALL.filter(p => !only || p.id === product(only).id).map(async p => {
            const from = learning ?? this.observations(p, observations);
            sources.push(`${p.name}: ${learning ?? (from ? `${observations}, last change ${G.git(this.root, ['log', '-1', '--format=%cs', observations, '--', ...[p.skills, ...p.former].map(f => `${f}/learning/observations`)])}` : 'no shared observations')}`);
            const r = await this.run.harness(p, ['findings', '--json', '--root', path.join(this.root, p.skills), ...(from ? ['--learning', from] : [])], { code: this.root, capture: true });
            if (r.code) { throw new Error(`${p.name}: ${r.out.trim().split('\n').pop()}`); }
            for (const f of JSON.parse(r.out)) { list.push({ ...f, next: atRoot(f.next, p), product: p.id, key: `${p.id}-${f.id}` }); }
        }));
        const drift = parity(this.root);
        const apart = [...drift.files.map(f => f.text), ...drift.other];
        if (apart.length) { list.push({ id: 'parity', key: 'parity', owner: 'code', title: `${plural(apart.length, 'difference')} between the two extensions where they should be the same`, evidence: apart, next: 'npm run harness -- parity --write (it copies the side that changed)' }); }
        return { list, sources: sources.sort() };
    }

    /**
     * The learning folder of a product as it is on the data branch, in a temporary folder; undefined when there is none.
     * What was collected before its folder was renamed is part of it.
     */
    observations(p, ref = 'origin/skills-learning') {
        const there = [...p.former, p.skills].filter(f => G.works(this.root, ['rev-parse', '--verify', '--quiet', `${ref}:${f}/learning/observations`]));
        if (!there.length) { return undefined; }
        const dest = path.join(products.tempDir('harness-learning-'), 'learning');
        for (const f of there) { G.extract(this.root, ref, `${f}/learning`, dest); }
        return dest;
    }

    /** One finding by its key, or by its id when only one product has it. */
    static pick(list, id) {
        const hit = list.filter(f => f.key === id);
        const same = hit.length ? hit : list.filter(f => f.id === id);
        if (same.length === 1) { return same[0]; }
        throw new Error(same.length ? `Both products have ${id}: ${same.map(f => f.key).join(' or ')}` : `No finding is called "${id}" (${HARNESS} list). For something else: ${HARNESS} start --title "…" --evidence "…"`);
    }

    // ── the state of an improvement ──────────────────────────────────────────

    state(id) { return J.read(this.file(id, 'state.json')); }
    save(t) { J.write(this.file(t.id, 'state.json'), t); }
    tasks() { return (fs.existsSync(this.work) ? fs.readdirSync(this.work) : []).map(id => this.state(id)).filter(Boolean); }
    /** An open improvement; without an id, the only one there is. */
    open(id) {
        const list = this.tasks().filter(t => t.status === 'open');
        const t = id ? list.find(x => x.id === id) ?? list.find(x => x.id.endsWith(`-${id}`)) : list.length === 1 ? list[0] : undefined;
        if (t) { return t; }
        throw new Error(list.length ? `Which one? ${list.map(x => x.id).join(', ')}` : `No improvement is open${id ? ` as "${id}"` : ''} (${HARNESS} list)`);
    }

    // ── start ────────────────────────────────────────────────────────────────

    async start({ id, title, evidence = [], product: name, area = 'code', from = 'HEAD', maxGrowth, ...source }) {
        let f;
        if (title) {
            const p = product(name ?? 'logicapps');
            if (!A.MAY[area]) { throw new Error(`--area is code or skills (got "${area}")`); }
            // A title in another script has no letter an id can hold.
            const short = slug(title) || `idea-${J.today()}`;
            f = { id: short, key: `${p.id}-${short}`, product: p.id, area, owner: area === 'code' ? 'code' : 'skill-owners', title, evidence: evidence.length ? evidence : [title], next: title };
        } else {
            if (!id) { throw new Error(`Name a finding (${HARNESS} list), or describe the work: --title "…" --evidence "…"`); }
            f = Loop.pick((await this.evidence({ product: name, ...source })).list, id);
            if (!f.area) { throw new Error(f.key === 'parity' ? f.next : `${f.key} needs ${f.owner === 'person' ? 'a person' : 'the skill owners'}: ${f.next}`); }
        }
        if (this.state(f.key)?.status === 'open') { throw new Error(`${f.key} is already started: ${HARNESS} check ${f.key}, or ${HARNESS} drop ${f.key}`); }
        const base = G.git(this.root, ['rev-parse', '--verify', `${from}^{commit}`]);
        const lacks = ['tools/harness/cli.js', ...ALL.flatMap(x => [x.ext, x.skills])].filter(f => !G.works(this.root, ['cat-file', '-e', `${base}:${f}`]));
        if (lacks.length) { throw new Error(`${from} does not hold ${lacks.join(', ')} yet. Commit that first, or start from a commit that has it (--from <ref>)`); }

        const p = product(f.product);
        const day = J.today().replace(/-/g, '');
        // Skills have their own way in: a proposal branch with a proposal text (governance-skills GOV-06).
        const wanted = f.area === 'skills' ? `proposal/SP-${day}-${slug(f.id)}` : `improve/${f.key}`;
        let branch = wanted;
        for (let n = 2; G.works(this.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]); n++) { branch = `${wanted}-${n}`; }
        const tree = this.file(f.key, 'tree');
        fs.mkdirSync(this.dir(f.key), { recursive: true });
        G.removeWorktree(this.root, tree);
        G.addWorktree(this.root, tree, base, branch);
        this.run.linkModules(tree);

        const known = J.entry(this.root, this.work, f.key);
        const t = { id: f.key, product: p.id, area: f.area, title: f.title, finding: f, base, branch, tree, started: J.today(), status: 'open', maxGrowth: maxGrowth ?? GROWTH[f.area], tries: 0 };
        const where = this.whereToLook(tree, p, f);
        const text = taskText({
            finding: f, product: p.name, ext: p.ext, skills: p.skills, maxGrowth: t.maxGrowth, protectedSkills: this.protectedSkills(p), where, twins: this.twins(tree, p, where),
            lessons: (known?.attempts ?? []).map(a => `${a.on}, ${a.result}: ${a.lesson ?? (a.failed?.length ? `refused by ${a.failed.join('; ')}` : 'no reason was noted')}`),
            near: J.lessonsNear(this.root, f.key, where.map(w => w.split(':')[0])),
            command: `node "${path.join(this.root, 'tools', 'harness', 'cli.js')}" improve check ${f.key}`,
        });
        fs.writeFileSync(this.file(t.id, 'TASK.md'), text);
        this.save(t);
        this.log(`Started ${t.id}`);
        this.log(`  checkout  ${tree}`);
        this.log(`  branch    ${branch}`);
        this.log(`  task      ${this.file(t.id, 'TASK.md')} (about ${Math.round(text.length / 4)} tokens)`);
        const mine = G.git(this.root, ['status', '--porcelain', '--', ...ALL.flatMap(x => [x.ext, x.skills])]).split('\n').filter(Boolean).length;
        if (mine) { this.log(`  note      ${plural(mine, 'uncommitted file')} of yours ${mine === 1 ? 'is' : 'are'} not in it: it starts from ${from}`); }
        return t;
    }

    /** Lines of the product's code that name the rule of a finding. */
    whereToLook(tree, p, f) {
        if (f.area !== 'code' || !f.rule) { return []; }
        try {
            return G.git(tree, ['grep', '-n', '-F', '-I', '-e', f.rule, '--', `${p.ext}/src`]).split('\n').filter(l => !/\/i18n\//.test(l))
                .map(l => l.replace(/^([^:]+:\d+):\s*/, '$1 ')).slice(0, 8);
        } catch { return []; }
    }
    /** The same files in the other extension. */
    twins(tree, p, where) {
        const other = ALL.find(x => x !== p);
        return [...new Set(where.map(w => w.split(':')[0]))].flatMap(file => {
            const twin = file.replace(p.ext, other.ext);
            const [a, b] = [read(path.join(tree, file)), read(path.join(tree, twin))];
            return b === undefined ? [] : [`${twin} is ${a === b ? 'the same file' : 'its counterpart, with differences'}: does it have the same cause?`];
        });
    }
    protectedSkills(p) { return J.read(path.join(this.root, p.skills, 'learning', 'policy.json'))?.protectedSkills ?? A.PROTECTED_SKILLS; }

    // ── check ────────────────────────────────────────────────────────────────

    /** Every check of a change. `accept`: { check id: reason } of a person, for the checks that allow it. */
    async check(t, { accept = {}, maxGrowth } = {}) {
        const wrong = Object.keys(accept).filter(k => !ACCEPTABLE.includes(k));
        if (wrong.length) { throw new Error(`Only ${ACCEPTABLE.join(', ')} can be accepted with a reason (got ${wrong.join(', ')})`); }
        this.run.forget?.();
        const t0 = Date.now();
        const p = product(t.product);
        const checks = [];
        const add = (id, title, problems, note) => {
            const reason = problems.length ? accept[id] : undefined;
            const c = { id, title, passed: !problems.length || !!reason, problems, ...(note ? { note } : {}), ...(reason ? { accepted: reason } : {}) };
            checks.push(c);
            this.log(`${c.passed ? (reason ? 'accepted' : 'ok  ') : 'FAIL'}  ${title}${reason ? ` — ${reason}` : note ? ` — ${note}` : ''}`);
            for (const x of problems.slice(0, 20)) { this.log(`        - ${x}`); }
            return c;
        };
        // What the tools write from the rules is written by them, whatever the author did to it.
        if (t.area === 'skills') { await this.run.harness(p, ['skills', 'build', '--root', path.join(t.tree, p.skills)], { code: t.tree, capture: true }); }
        const snap = G.snapshot(t.tree);
        const changes = G.changes(t.tree, t.base, snap);
        const result = more => {
            const failed = checks.filter(c => !c.passed);
            const r = { snapshot: snap, passed: !failed.length && !more?.stopped, on: J.today(), ms: Date.now() - t0, accept, files: changes.map(c => c.file), checks, ...more };
            J.write(this.file(t.id, 'check.json'), r);
            this.log(r.passed ? `\nPASS in ${seconds(r.ms)}. To put it on its branch: ${HARNESS} finish ${t.id}` : `\nFAIL in ${seconds(r.ms)}: ${failed.map(c => c.id).join(', ')}${more?.stopped ? ' (the checks that run the code follow once these are solved)' : ''}`);
            return r;
        };
        if (!changes.length) { add('scope', 'Something is changed', ['nothing is changed yet']); return result({ stopped: true }); }

        const before = f => G.show(t.tree, t.base, f);
        const after = f => read(path.join(t.tree, f));
        add('scope', `Only allowed files change (${plural(changes.length, 'file')})`, A.scopeProblems(t.area, changes, this.protectedSkills(p)));
        add('secrets', 'No secrets, no personal data', A.secretProblems(G.addedLines(G.patch(t.tree, t.base, snap))));
        // The version before the change, in a checkout of its own, made when a check needs it.
        const dir = this.file(t.id, 'old');
        let old;
        const oldTree = () => {
            if (!old) { G.removeWorktree(this.root, dir); G.addWorktree(this.root, dir, t.base); this.run.linkModules(dir); old = dir; }
            return old;
        };
        try {
            const ctx = { t, p, changes, before, after, oldTree, add, extra: {}, touched: A.touched(changes), growth: String(maxGrowth ?? t.maxGrowth) };
            const go = t.area === 'code' ? await this.checkCode(ctx, checks) : await this.checkSkills(ctx, checks);
            return result({ ...ctx.extra, ...(go ? {} : { stopped: true }) });
        } finally { if (old) { G.removeWorktree(this.root, old); } }
    }

    /** Runs the test suites of the products a change touches. */
    async suites({ t, touched, add }) {
        const runs = await Promise.all(touched.map(async p => ({ p, r: await this.run.tests(p, { code: t.tree, concurrency: this.run.lanes(touched.length) }) })));
        for (const { p, r } of runs) { add('tests', `Tests of ${p.name}: ${r.passed.length} passed${r.failed.length ? `, ${r.failed.length} failed` : ''}`, r.failed.map(f => `${f.name}: ${f.error}`), seconds(r.ms)); }
        return runs;
    }

    async checkCode(ctx, checks) {
        const { t, changes, before, after, oldTree, add, extra, touched, growth } = ctx;
        add('tests-kept', 'Tests only grow', A.weakenedTests(changes, before, after));
        const now = parity(t.tree);
        const known = now.files.length || now.other.length ? parity(oldTree()) : now;
        add('parity', 'Shared files are the same in both extensions', [...now.files.filter(f => !known.files.some(k => k.file === f.file)).map(f => `${f.text} — copy the one you changed to the other extension`), ...now.other.filter(x => !known.other.includes(x))]);
        const web = touched.filter(p => changes.some(c => c.file.startsWith(`${p.ext}/webview-ui-src/`) || c.file.startsWith(`${p.ext}/src/shared/`)));
        const typed = await Promise.all([...touched.map(p => [p, 'host']), ...web.map(p => [p, 'webview'])].map(async ([p, part]) => {
            const r = await this.run.types(p, part, { code: t.tree });
            return r === undefined ? [`${p.ext}: the packages of the ${part} are not installed (${products.install(part)})`] : r.map(e => `${p.ext}/${part === 'webview' ? 'webview-ui-src/' : ''}${e}`);
        }));
        add('types', 'Type check', typed.flat());
        const newTests = changes.filter(c => c.status !== 'D' && /\/test\/[^/]+\.test\.ts$/.test(c.file));
        if (!newTests.length) { add('proof', 'A test fails without the change and passes with it', ['no test was added or extended: write one that shows what was wrong']); }
        if (checks.some(c => !c.passed)) { return false; }

        const old = oldTree();
        const root = p => path.join(old, p.skills);
        const [runs] = await Promise.all([
            this.suites(ctx),
            (async () => {
                // The old code writes down what it does, the new code is compared with it. Same skills on both sides.
                for (const p of touched) {
                    const cli = (code, ...args) => this.run.harness(p, [...args, '--root', root(p)], { code, capture: true });
                    for (const what of ['golden', 'prompts']) { const r = await cli(old, what, 'baseline'); if (r.code) { throw new Error(`${p.name}: ${what} baseline: ${r.out.trim().split('\n').pop()}`); } }
                    const [golden, prompts] = await Promise.all([cli(t.tree, 'golden', 'check'), cli(t.tree, 'prompts', 'check', '--max-growth', growth)]);
                    const listed = r => r.out.split('\n').filter(l => /^ {2}- |^FAIL {2}/.test(l)).map(l => l.replace(/^ {2}- |^FAIL {2}/, ''));
                    const say = (r, re) => re.exec(r.out)?.[1] ?? '';
                    const problems = r => (r.code ? (listed(r).length ? listed(r) : [r.out.trim().split('\n').pop()]) : []);
                    add('golden', `Golden workflows of ${p.name} are rebuilt as well as before`, problems(golden), say(golden, /\n(\d+ case\(s\).*)/));
                    add('prompts', `Build prompts of ${p.name} stay as small (limit ${growth}%)`, problems(prompts), say(prompts, /\n(prompt size.*)/));
                }
            })(),
            (async () => { extra.proofRuns = await this.newTestsOnOldCode({ ...ctx, old }, newTests); })(),
        ]);
        if (newTests.length) {
            const shown = [];
            for (const { p, r } of extra.proofRuns) {
                const passes = runs.find(x => x.p === p)?.r.passed ?? [];
                if (r.broken) { shown.push(`${p.name}: the new test does not build against the old code (${r.failed[0]?.error ?? ''})`); } else { shown.push(...r.failed.map(f => f.name).filter(n => passes.includes(n))); }
            }
            add('proof', 'A test fails without the change and passes with it', shown.length ? [] : ['the new tests pass on the old code too, so they do not show that anything got better'], shown.slice(0, 3).map(n => `"${n}"`).join(', '));
            extra.proof = shown;
        }
        delete extra.proofRuns;
        await this.oldTestsOnNewCode({ ...ctx, old });
        return true;
    }

    /** Copies changed files from the new checkout into the old one. */
    static overlay(t, old, changes) {
        for (const { file, status } of changes) {
            const to = path.join(old, file);
            if (status === 'D') { fs.rmSync(to, { force: true }); continue; }
            fs.mkdirSync(path.dirname(to), { recursive: true });
            fs.copyFileSync(path.join(t.tree, file), to);
        }
    }
    static inTests(file) { return /^[^/]+\/test\//.test(file); }

    async newTestsOnOldCode({ t, old, changes, touched }, newTests) {
        Loop.overlay(t, old, changes.filter(c => Loop.inTests(c.file)));
        const out = [];
        for (const p of touched) {
            const files = newTests.filter(c => c.file.startsWith(`${p.ext}/`)).map(c => path.basename(c.file));
            if (files.length) { out.push({ p, r: await this.run.tests(p, { code: old, files, concurrency: 2 }) }); }
        }
        return out;
    }

    /** When tests that were there before are changed: their old version has to pass on the new code too. */
    async oldTestsOnNewCode({ t, old, changes, touched, add }) {
        const edited = changes.filter(c => Loop.inTests(c.file) && c.status !== 'A');
        if (!edited.length) { return; }
        for (const c of changes.filter(x => Loop.inTests(x.file))) { if (c.status === 'A') { fs.rmSync(path.join(old, c.file), { force: true }); } }
        G.git(old, ['checkout', '--quiet', t.base, '--', ...edited.map(c => c.file)]);
        Loop.overlay(t, old, changes.filter(c => !Loop.inTests(c.file)));
        const problems = [];
        for (const p of touched) {
            const mine = edited.filter(c => c.file.startsWith(`${p.ext}/`));
            if (!mine.length) { continue; }
            // A changed helper or mock can change every test: then all of them run in their old form.
            const files = mine.every(c => c.file.endsWith('.test.ts')) ? mine.map(c => path.basename(c.file)) : undefined;
            const r = await this.run.tests(p, { code: old, files, concurrency: this.run.lanes(1) });
            problems.push(...r.failed.map(f => `${p.name}: "${f.name}" as it was before fails now: ${f.error}`));
        }
        add('old-tests', 'What the tests expected before still holds', problems.length ? [...problems, `keep that behaviour; if the old expectation was wrong, a person accepts it: --accept old-tests="why"`] : []);
    }

    async checkSkills(ctx, checks) {
        const { t, p, changes, before, after, add, extra, growth } = ctx;
        const kept = A.skillRules(changes, before, after);
        add('rules-kept', 'No mandatory rule and no eval case is taken away', kept.problems, kept.reworded.length ? `${plural(kept.reworded.length, 'mandatory text')} reworded, for the owner to compare` : '');
        extra.reworded = kept.reworded;
        if (checks.some(c => !c.passed)) { return false; }
        const skills = path.join(t.tree, p.skills);
        const [gate] = await Promise.all([
            this.run.harness(p, ['gate', '--base-ref', t.base, '--max-growth', growth, '--root', skills], { code: t.tree, capture: true }),
            this.suites({ ...ctx, touched: [p] }),
        ]);
        const refused = gate.out.split('\n').filter(l => /^ {8}- |^ERROR/.test(l)).map(l => l.trim().replace(/^- /, ''));
        add('gate', 'Every eval of the learning gate', gate.code ? (refused.length ? refused : [gate.out.trim().split('\n').pop()]) : [], /— (prompt size[^;\n]*)/.exec(gate.out)?.[1]);
        extra.gate = gate.out.split('\n').filter(l => /^(pass|FAIL|note) {2}/.test(l));
        if (t.finding.count !== undefined) {
            const r = await this.run.harness(p, ['findings', '--json', '--root', skills], { code: t.tree, capture: true });
            const now = r.code ? undefined : JSON.parse(r.out).find(f => f.id === t.finding.id);
            const left = r.code ? NaN : now?.count ?? 0;
            add('solved', 'There is less of what was found', left < t.finding.count ? [] : [`still ${left} of ${t.finding.count}`], `${t.finding.count} → ${left}`);
            extra.left = left;
        }
        return true;
    }

    // ── an agent ─────────────────────────────────────────────────────────────

    /**
     * Gives the task to a command (its stdin, and the file in HARNESS_TASK), checks what it did, and tells it once more
     * when the check refuses. Time and tries are limited: a task that does not work out needs a person, not more tokens.
     */
    async agent(t, command, { minutes = 30, tries = 2, ...opts } = {}) {
        const task = read(this.file(t.id, 'TASK.md'));
        let text = task;
        for (let n = 1; n <= tries; n++) {
            t.tries++;
            this.save(t);
            const log = this.file(t.id, `agent-${t.tries}.log`);
            const around = G.snapshot(this.root);
            this.log(`\n── attempt ${n} of ${tries}: ${command} (up to ${minutes} min, log ${log})`);
            const r = await run(command, [], { shell: true, cwd: t.tree, input: text, log, timeoutMs: minutes * 60_000, env: { HARNESS_TASK: this.file(t.id, 'TASK.md') } });
            const cost = usageIn(r.out);
            this.log(`\n── ${r.timedOut ? `stopped after ${minutes} min` : `ended with ${r.code}`} in ${seconds(r.ms)}${cost ? `, ${cost}` : ''}`);
            if (G.snapshot(this.root) !== around) { this.log('note  files of your own checkout changed meanwhile. If that was not you, look at them: git status'); }
            const c = await this.check(t, opts);
            if (c.passed) { return c; }
            const failed = c.checks.filter(x => !x.passed);
            J.addLocal(this.work, t.id, t.title, { result: 'refused', failed: failed.map(x => `${x.title}: ${x.problems[0]}`.slice(0, 300)), ...(cost ? { cost } : {}) });
            if (n === tries || (r.code && !c.files.length)) { this.log(`\nNot solved. Go on by hand in ${t.tree}, try another agent (${HARNESS} run ${t.id} --agent "…"), or stop: ${HARNESS} drop ${t.id} --lesson "…"`); return c; }
            text = retryText(task, failed);
        }
        return undefined;
    }

    // ── the end ──────────────────────────────────────────────────────────────

    /** Commits a change that passes on its branch, and removes the checkout. Merging it is a person's decision. */
    async finish(t, { lesson, push = false, ...opts } = {}) {
        const last = J.read(this.file(t.id, 'check.json'));
        const fresh = last?.passed && last.snapshot === G.snapshot(t.tree) && !Object.keys(opts.accept ?? {}).some(k => last.accept?.[k] !== opts.accept[k]);
        const c = fresh ? last : await this.check(t, opts);
        if (!c.passed) { return undefined; }
        const on = G.git(t.tree, ['rev-parse', '--abbrev-ref', 'HEAD']);
        if (on !== t.branch) { throw new Error(`${t.tree} is on ${on}, not on ${t.branch}`); }
        const p = product(t.product);
        const accepted = Object.fromEntries(c.checks.filter(x => x.accepted).map(x => [x.id, x.accepted]));
        const files = [...c.files];
        if (t.area === 'code') {
            const known = J.entry(t.tree, this.work, t.id);
            const attempt = {
                on: J.today(), result: 'finished', versions: Object.fromEntries(A.touched(files.map(file => ({ file }))).map(x => [x.id, J.read(path.join(t.tree, x.ext, 'package.json'))?.version])),
                files, proof: c.proof ?? [], ...(Object.keys(accepted).length ? { accepted } : {}), ...(lesson ? { lesson } : {}),
            };
            J.write(path.join(t.tree, J.fileOf(t.id)), { id: t.id, title: t.title, attempts: [...(known?.attempts ?? []), attempt] });
            files.push(J.fileOf(t.id));
        }
        const message = this.message(t, c, accepted, lesson);
        fs.writeFileSync(this.file(t.id, 'commit.txt'), message);
        // An agent may have committed on the way: one improvement is one commit.
        G.git(t.tree, ['reset', '--quiet', '--soft', t.base]);
        G.git(t.tree, ['reset', '--quiet']);
        G.git(t.tree, ['add', '-f', '--', ...files]);
        G.git(t.tree, ['commit', '--quiet', '-F', this.file(t.id, 'commit.txt')]);
        const commit = G.git(t.tree, ['rev-parse', 'HEAD']);
        G.removeWorktree(this.root, t.tree);
        if (t.area === 'code') { J.clearLocal(this.work, t.id); }
        this.save({ ...t, status: 'finished', finished: J.today(), commit });
        this.log(`\nCommitted on ${t.branch} (${plural(files.length, 'file')}). Your own checkout is as it was.`);
        this.log(`  look     git show ${t.branch}`);
        if (t.area === 'skills') {
            fs.writeFileSync(this.file(t.id, 'PROPOSAL.md'), this.proposal(t, p, c, lesson));
            this.log(`  proposal ${this.file(t.id, 'PROPOSAL.md')} — the text of the pull request; its open points are the owner's (version, changelog, audit log)`);
            if (!lesson) { this.log('  open     say in the proposal where the new text comes from: the owner decides on that'); }
        }
        if (push) { G.git(this.root, ['push', '--quiet', '-u', 'origin', t.branch]); this.log(`  pushed   origin/${t.branch} — open the pull request there`); } else { this.log(`  push     git push -u origin ${t.branch}, then open a pull request`); }
        return commit;
    }

    message(t, c, accepted, lesson) {
        const sums = c.checks.filter(x => !['scope', 'secrets', 'types', 'parity', 'tests-kept'].includes(x.id)).map(x => `- ${x.title}${x.note ? ` — ${x.note.trim()}` : ''}${x.accepted ? ` (accepted: ${x.accepted})` : ''}`);
        return `${t.area === 'skills' ? 'Skills' : 'Improve'}: ${t.title.slice(0, 90)}\n\nSeen: ${t.finding.evidence[0].slice(0, 200)}\n${lesson ? `Learned: ${lesson}\n` : ''}\nChecked by the harness (${t.id}):\n${sums.join('\n')}\n`;
    }

    /** The other skills whose rules name this one: they may say something that no longer fits. */
    skillsNaming(ref, p, skill) {
        try {
            return G.git(this.root, ['grep', '-l', '-w', '-F', '-e', skill, ref, '--', `${p.skills}/skills/*/assets/rules.json`]).split('\n')
                .map(l => /\/skills\/([^/]+)\//.exec(l)?.[1]).filter(s => s && s !== skill);
        } catch { return []; }
    }

    /** The skill change proposal, after logicapps-skills/.github/pull_request_template.md. */
    proposal(t, p, c, lesson) {
        const skills = [...new Set(c.files.map(f => /\/skills\/([^/]+)\/assets\//.exec(f)?.[1]).filter(Boolean))];
        const line = r => `- ${r.skill} **${r.id}** (${r.level})\n  - before: ${r.before}\n  - now: ${r.after}`;
        return [
            '## Skill Change Proposal', `SP id: ${t.branch.replace(/^proposal\//, '')}     Type: AMEND`, 'Raised by: the improvement loop, for the skill owners to decide', '',
            '### Problem', t.title, '', '### Evidence', ...t.finding.evidence.map(e => `- ${e}`), '',
            '### Change summary', `${plural(c.files.length, 'file')}: ${c.files.filter(f => /\/assets\//.test(f)).join(', ')}`,
            ...(c.left !== undefined ? [`${t.finding.count} before, ${c.left} left.`] : []), '',
            ...(c.reworded?.length ? ['Mandatory texts that changed. Compare the meaning; no check can do that:', ...c.reworded.map(line), ''] : []),
            '### Why the new text is right', lesson ?? '(where does it come from? a designer export, a document with its quote, another skill)', '',
            '### Impact', ...skills.map(x => { const by = this.skillsNaming(t.branch, p, x); return `- ${x}: ${by.length ? `named by ${by.join(', ')}` : 'no other skill names it'}`; }), '- The validator and the tools are not changed.', '',
            '### Checks', ...(c.gate ?? []).map(g => `- ${g}`), '',
            '## Open for the author and the owner',
            `- [ ] \`VERSION\`, \`CHANGELOG.md\` and the \`docs/governance/AUDIT-LOG.md\` row in ${p.skills}`,
            '- [ ] No weakening of mandatory rules', '- [ ] Unverified items are tagged UNVERIFIED', '',
        ].join('\n');
    }

    /** Ends an improvement without a result. The change is kept as a patch file, the reason for the next attempt. */
    drop(t, { lesson } = {}) {
        const snap = fs.existsSync(t.tree) ? G.snapshot(t.tree) : t.base;
        const text = G.patch(this.root, t.base, snap);
        const patch = this.file(t.id, `dropped-${Date.now()}.patch`);
        if (text) { fs.writeFileSync(patch, `${text}\n`); }
        const failed = (J.read(this.file(t.id, 'check.json'))?.checks ?? []).filter(x => !x.passed).map(x => `${x.title}: ${x.problems[0]}`.slice(0, 300));
        G.removeWorktree(this.root, t.tree);
        G.git(this.root, ['branch', '-D', t.branch]);
        for (const f of ['state.json', 'check.json', 'TASK.md']) { fs.rmSync(this.file(t.id, f), { force: true }); }
        J.addLocal(this.work, t.id, t.title, { result: 'dropped', ...(lesson ? { lesson } : {}), ...(failed.length ? { failed } : {}) });
        this.log(`Dropped ${t.id}: the checkout and its branch are gone.${text ? ` The change is kept in ${patch}` : ''}`);
        this.log(lesson ? 'The next attempt is told what you learned.' : 'Tell the next attempt what you learned: --lesson "…"');
    }
}

/** Tokens and cost, when the agent prints them as JSON (as claude -p --output-format json does). */
function usageIn(out) {
    for (const l of out.trim().split('\n').reverse().slice(0, 5)) {
        if (!l.startsWith('{')) { continue; }
        try {
            const j = JSON.parse(l);
            const u = j.usage ?? {};
            const n = [u.input_tokens, u.cache_creation_input_tokens, u.cache_read_input_tokens, u.output_tokens].reduce((a, b) => a + (Number(b) || 0), 0);
            const parts = [n ? `${n.toLocaleString('en-US')} tokens` : '', typeof j.total_cost_usd === 'number' ? `$${j.total_cost_usd.toFixed(2)}` : ''].filter(Boolean);
            if (parts.length) { return parts.join(', '); }
        } catch { /* not a report */ }
    }
    return undefined;
}

module.exports = { Loop, usageIn, atRoot, GROWTH, ACCEPTABLE };
