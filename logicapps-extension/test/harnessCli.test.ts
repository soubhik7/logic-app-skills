/**
 * The harness command line, the same file for both builders (npm run harness -- parity): a person and CI get the
 * verdict of the learning gate for a change made by hand, a committed baseline that notices prompts that grow,
 * and one list of what should get better.
 */
import { after, before, test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { makeHub, batch } from './learningHelpers';
import { main } from '../src/learning/harnessCli';
import { measureGoldenRebuild } from '../src/learning/goldenRebuild';
import { findCatalogFile } from '../src/learning/operations';
import { SkillsLibrary } from '../src/skills/skillsLibrary';
import { skillRoom } from '../src/learning/promptBudget';
import type { DecisionEvent } from '../src/learning/types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A git repository that holds the skills in a subfolder, as this one does. */
let repo = '';
let skills = '';
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cli-'));
    skills = path.join(repo, 'central');
    fs.renameSync(makeHub(), skills);
    // The repository has its baselines; here they start from nothing.
    for (const f of ['baseline-rebuild.json', 'baseline-prompts.json']) { fs.rmSync(path.join(skills, 'evals', f), { force: true }); }
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'skills');
});
after(() => fs.rmSync(repo, { recursive: true, force: true }));

async function run(...argv: string[]): Promise<{ code: number; out: string }> {
    const lines: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
    try { return { code: await main([...argv, '--root', skills]), out: lines.join('\n') }; } finally { console.log = log; }
}

/** Changes a JSON file of the skills, runs `fn`, and puts the file back. */
async function changed(rel: string, edit: (d: Obj) => void, fn: () => Promise<void>): Promise<void> {
    const file = path.join(skills, ...rel.split('/'));
    const before = fs.readFileSync(file, 'utf8');
    const d = JSON.parse(before.replace(/^\uFEFF/, ''));
    edit(d);
    fs.writeFileSync(file, JSON.stringify(d, null, 2) + '\n');
    try { await fn(); } finally { fs.writeFileSync(file, before); }
}

/** A catalog entry the golden workflows are built with, and one of the steps. */
function usedEntry(): { id: string; step: string; file: string } {
    for (const c of measureGoldenRebuild(skills).cases) {
        for (const w of c.workflows) {
            for (const [step, n] of Object.entries(w.nodes)) { if (n.mode === 'assembled' && n.entryId) { return { id: n.entryId, step, file: findCatalogFile(skills, n.entryId)! }; } }
        }
    }
    throw new Error('no golden step is built from the catalog');
}
const shapeOf = (e: Obj): Obj => (typeof e.codeView.type === 'string' ? e.codeView : e.codeView[Object.keys(e.codeView)[0]]);

test('gate: nothing changed, then a harmless change, against the last commit; the index is left alone', async () => {
    const same = await run('gate');
    assert.equal(same.code, 0);
    assert.match(same.out, /against the skills of HEAD: 0 file\(s\) differ[\s\S]*PASS — nothing to check/);

    // Something the person has staged, and a change that is not staged.
    fs.writeFileSync(path.join(repo, 'notes.txt'), 'staged\n');
    git('add', 'notes.txt');
    const skill = SkillsLibrary.load(path.join(skills, 'skills'), 'managed').skillNames().find(s => fs.existsSync(path.join(skills, 'skills', s, 'assets', 'rules.json')))!;
    const rules = path.join(skills, 'skills', skill, 'assets', 'rules.json');
    const d = JSON.parse(fs.readFileSync(rules, 'utf8').replace(/^\uFEFF/, ''));
    d.notes = [...(d.notes ?? []), 'Reviewed with the integration team.'];
    fs.writeFileSync(rules, JSON.stringify(d, null, 2) + '\n');
    const stale = await run('gate');
    assert.equal(stale.code, 1, 'SKILL.md no longer matches its rules');
    assert.match(stale.out, /FAIL {2}Skills lint/);
    assert.equal((await run('skills', 'build')).out.includes(`rendered ${skill}`), true);

    const status = git('status', '--porcelain');
    const ok = await run('gate');
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /[1-9]\d* file\(s\) differ/);
    assert.match(ok.out, /pass {2}Golden cases rebuilt with the candidate skills: no regression/);
    assert.match(ok.out, /pass {2}Build prompts: no mandatory rule pushed out, size within the limit/);
    assert.match(ok.out, /PASS — no regression$/);
    assert.equal(git('status', '--porcelain'), status, 'neither the index nor the working tree changed');
    git('commit', '-q', '-a', '-m', 'note');
});

test('gate: a change that breaks a golden step fails and names the step; a ref that does not exist is an error', async () => {
    const e = usedEntry();
    await changed(e.file, d => { shapeOf(d.entries.find((x: Obj) => x.id === e.id)).type = 'NoSuchType'; }, async () => {
        const r = await run('gate');
        assert.equal(r.code, 1);
        // The step is lost, or another entry takes it over and builds it less well.
        assert.match(r.out, /FAIL {2}Golden cases rebuilt with the candidate skills/);
        assert.ok(r.out.split('\n').some(l => l.startsWith('        - ') && l.includes(e.step)), r.out);
        assert.match(r.out, /FAIL — .*golden-rebuild/);
    });
    await assert.rejects(run('gate', '--base-ref', 'no-such-branch'), /git read-tree: .*no-such-branch/);
});

test('an option that is mistyped or has no value is an error, never a check of something else', async () => {
    await assert.rejects(run('gate', '--baseref', 'main'), /Unknown option --baseref \(try: help\)/);
    await assert.rejects(run('gate', '--base-ref'), /--base-ref needs a value/);
    await assert.rejects(run('gate', '--base-ref='), /--base-ref needs a value/);
    await assert.rejects(run('gate', '--base-ref=-x'), /Not a git ref: -x/);
    await assert.rejects(run('golden', 'rebuild', '--json'), /--json needs a file name here/);
    assert.equal((await run('gate', '--base-ref=HEAD')).code, 0);
});

test('baselines: accepted once, then the checks CI runs notice a lost golden step, longer prompts and a rule nobody sees', async () => {
    assert.equal((await run('golden', 'check')).code, 2, 'no baseline yet');
    assert.equal((await run('prompts', 'check')).code, 2, 'no baseline yet');
    assert.equal((await run('golden', 'baseline')).code, 0);
    assert.equal((await run('prompts', 'baseline')).code, 0);
    assert.equal((await run('golden', 'check')).code, 0);
    const fine = await run('prompts', 'check');
    assert.equal(fine.code, 0, fine.out);
    assert.match(fine.out, /prompt size as in the baseline[\s\S]*PASS/);

    const e = usedEntry();
    await changed(e.file, d => { shapeOf(d.entries.find((x: Obj) => x.id === e.id)).type = 'NoSuchType'; }, async () => {
        const r = await run('golden', 'check');
        assert.equal(r.code, 1);
        assert.ok(r.out.includes(e.step), r.out);
    });

    // Mandatory text over what the skill's own prompts have room for: the last rule is never shown, and CI says so.
    const lib = SkillsLibrary.load(path.join(skills, 'skills'), 'managed');
    const full = lib.skillNames().map(s => ({ s, room: skillRoom(lib, s) })).filter(x => x.room).sort((a, b) => a.room!.left - b.room!.left)[0];
    await changed(`skills/${full.s}/assets/rules.json`, d => {
        for (let i = 0; i < 6; i++) { d.rules.push({ id: `ZZ-0${i + 1}`, level: 'must', text: `State the timeout, the retry count and the interval of outbound call ${i}, and say in the step notes why the values fit. `.repeat(5).trim() }); }
    }, async () => {
        const r = await run('prompts', 'check', '--max-growth', '100');
        assert.equal(r.code, 1, r.out);
        assert.match(r.out, new RegExp(`FAIL {2}${full.s}: .*ZZ-06.* no build prompt any more — a mandatory rule the model never sees`));
        // And the page a person reads lists it too.
        assert.match((await run('prompts')).out, new RegExp(`- ${full.s}: .*ZZ-06`));
    });
    await assert.rejects(run('prompts', 'check', '--max-growth', 'lots'), /percentage/);
});

test('findings: who can act on what, with the same ids everywhere, and never the values of a design', async () => {
    const build = (issues: Array<{ severity: string; rule?: string; message: string }>) => ({ kind: 'build', at: 1, steps: 3, edited: 0, ungrounded: 0, todos: 0, issues }) as unknown as DecisionEvent;
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const seen = [
        batch('inst-aaaaaaaaaaaa', [build([
            { severity: 'warning', rule: 'FACT-MISSING', message: `'Send': LLD fact partner.host = "sftp.secret-partner.example" is for "host", which this step does not set (FACT-MISSING)` },
            { severity: 'warning', message: "UNVERIFIED operation 'purgeQueue' in 'Purge' — needs repo/designer evidence" },
        ])], { day }),
        batch('inst-bbbbbbbbbbbb', [build([{ severity: 'warning', rule: 'FACT-MISSING', message: `'Post': LLD fact partner.host = "sftp.secret-partner.example" is for "host", which this step does not set (FACT-MISSING)` }])], { day }),
    ];
    for (const b of seen) {
        const f = path.join(skills, 'learning', 'observations', day.slice(0, 7), `${b.id}.json`);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, JSON.stringify(b));
    }
    // The hub's own learning folder is read without being named; a copy of its data branch can be named.
    const json = await run('findings', '--json');
    assert.equal(json.code, 0);
    const list = JSON.parse(json.out) as Array<{ id: string; owner: string; evidence: string[]; rule?: string; users?: number; builds?: number; lastSeen?: string; next: string }>;
    const fact = list.find(f => f.id === 'signal-fact-missing')!;
    assert.deepEqual([fact.owner, fact.rule, fact.users, fact.builds, fact.lastSeen], ['code', 'FACT-MISSING', 2, 2, day]);
    assert.equal(fact.evidence[0].startsWith('2× '), true, 'the same finding of two builds is one line');
    assert.equal(list.find(f => f.id === 'unverified-purgequeue')!.owner, 'skill-owners');
    // What only a person can give is on the list, and is never offered to the improvement loop.
    for (const id of ['golden-sign-off', 'judge-calibration']) { assert.equal(list.find(f => f.id === id)?.owner, id === 'golden-sign-off' && !list.some(f => f.id === id) ? undefined : 'person'); }
    assert.deepEqual([...new Set(list.map(f => f.owner))], ['code', 'skill-owners', 'person'], 'what the code can solve comes first');
    assert.ok(!json.out.includes('secret-partner'), 'no value of a design');
    const text = (await run('findings', '--learning', path.join(skills, 'learning'))).out;
    assert.ok(text.indexOf("## The extension's code") >= 0 && text.indexOf('signal-fact-missing') < text.indexOf('## A person'), text);
    await assert.rejects(run('findings', '--learning', skills), /learning/);

    const status = await run('status');
    assert.equal(status.code, 0);
    assert.match(status.out, /To improve: 1 for the code, \d+ for the skill owners/);
    assert.match(status.out, /Build prompts \(design not counted\): analysis ≈ [\d,]+ tokens/);
});

test('a command that does not exist is an error, help is not', async () => {
    await assert.rejects(run('nonsense'), /Unknown command: nonsense \(try: help\)/);
    const help = await run('help');
    assert.equal(help.code, 0);
    for (const c of ['status', 'gate', 'prompts', 'findings', 'golden', 'calibration', 'skills build']) { assert.ok(help.out.includes(c), c); }
});
