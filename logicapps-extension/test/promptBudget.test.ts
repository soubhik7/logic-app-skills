/**
 * What the model sees of the skills, the same file for both builders (npm run harness -- parity): a lesson counts only
 * when a build prompt shows it, nothing mandatory is pushed out by it, and learned text cannot grow without limit.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { REPO_DIR } from './learningHelpers';
import { copyTree } from '../src/learning/fsutil';
import { SkillsLibrary } from '../src/skills/skillsLibrary';
import { ROUTED_BUDGET, skillSlots } from '../src/ai/skillBudget';
import { FINDING_SKILL } from '../src/learning/domain';
import { promptAllowance } from '../src/learning/learner';
import { changeReach, comparePrompts, growthProblem, hiddenRules, measurePrompts, PROMPT_MODES, reachProblems } from '../src/learning/promptBudget';
import { DEFAULT_POLICY, type Operation, type ReleaseRecord } from '../src/learning/types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A copy of the skills with some rules.json files changed. */
function withRules<T>(edit: Record<string, (s: Obj) => void>, fn: (root: string) => T): T {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-edit-'));
    try {
        copyTree(path.join(REPO_DIR, 'skills'), path.join(root, 'skills'), rel => /^[^/]+\/evals\//.test(rel));
        copyTree(path.join(REPO_DIR, 'evals', 'golden'), path.join(root, 'evals', 'golden'));
        for (const [skill, f] of Object.entries(edit)) {
            const p = path.join(root, 'skills', skill, 'assets', 'rules.json');
            const s = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
            f(s);
            fs.writeFileSync(p, JSON.stringify(s, null, 2) + '\n');
        }
        return fn(root);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const lib = () => SkillsLibrary.load(path.join(REPO_DIR, 'skills'), 'managed');
const LONG = 'State the timeout, the retry count and the interval of every outbound call, and say in the step notes why these values fit the partner. '.repeat(5).slice(0, 590);
const addRules = (n: number, level = 'must', text = LONG) => (s: Obj) => { for (let i = 0; i < n; i++) { s.rules.push({ id: `ZZ-${10 + i}`, level, text: `${text} ${i}` }); } };

test('prompt measurement: every kind of prompt is measured, and finds the rules it shows', () => {
    const r = measurePrompts(REPO_DIR);
    for (const m of PROMPT_MODES) { assert.ok(r.chars[m] > 10_000, `${m}: ${r.chars[m]}`); }
    assert.ok(r.outlines.length >= 3 && r.rows.length > 30);
    // The project standards are in every prompt: a measurement that no longer finds them has gone blind.
    const first = lib().getSkill('standards-project')!.rules!.find(x => x.level === 'must')!.id;
    for (const row of r.rows) { assert.ok(row.shown.has(`standards-project ${first}`), `${row.mode} ${row.at}`); }
    const same = comparePrompts(r, measurePrompts(REPO_DIR, { outlines: r.outlines }));
    assert.deepEqual([same.lost, same.traded, same.growthPct, same.summary], [[], [], 0, 'prompt size unchanged']);
});

test('gate check prompts: learned text that pushes mandatory rules out is refused, with their names', () => {
    const base = measurePrompts(REPO_DIR);
    // The skills of a build in rank order: when the first ones fill the room, the last one is gone.
    const build = base.rows.find(x => x.mode === 'full')!;
    const order = [...new Set([...build.shown].map(k => k.split(' ')[0]))].filter(s => skillSlots(lib(), s)[0]?.maxChars === ROUTED_BUDGET.each);
    assert.ok(order.length >= 3, order.join(', '));
    const c = withRules(Object.fromEntries(order.slice(0, -1).map(s => [s, addRules(5)])), root => comparePrompts(base, measurePrompts(root, { outlines: base.outlines })));
    assert.ok(c.lost.length > 0, c.summary);
    assert.match(c.lost.join('\n'), /no longer shown to the model in \d+ of \d+ build prompts \(e\.g\. .+, (full|slim|per-step)\)/);
    assert.ok(c.growthPct > 0);
});

test('growth: learned releases share one allowance until a person releases the skills', () => {
    const rel = (version: string, parent: string, growthPct?: number) => ({ version, parent, createdAt: '', createdBy: 'learning-agent', proposals: [], files: [], targets: [], ...(growthPct === undefined ? {} : { prompts: { before: {}, after: {}, growthPct, summary: '' } }) }) as ReleaseRecord;
    const releases = [rel('3.1.1', '3.1.0', 1), rel('3.1.2', '3.1.1', 1.5), rel('3.2.1', '3.2.0', 0.5), rel('3.2.2', '3.2.1')];
    // 3.2.0 came from a person: what was learned before it no longer counts.
    assert.deepEqual(promptAllowance(DEFAULT_POLICY, releases, '3.2.2'), { limitPct: 3, usedPct: 0.5, since: '3.2.0' });
    assert.deepEqual(promptAllowance(DEFAULT_POLICY, releases, '3.1.2'), { limitPct: 3, usedPct: 2.52, since: '3.1.0' });
    assert.equal(promptAllowance(DEFAULT_POLICY, releases, '4.0.0').usedPct, 0);
    const grew = (growthPct: number) => ({ lost: [], traded: [], growthPct, before: {} as never, after: {} as never, summary: '' });
    assert.equal(growthProblem(grew(2), { limitPct: 3, usedPct: 0 }), undefined);
    assert.match(growthProblem(grew(2), { limitPct: 3, usedPct: 1.5, since: '3.2.0' })!, /grow by 2% \(3\.53% with the learned releases since 3\.2\.0\)/);
    // A change that makes the prompts smaller is always welcome, however full the allowance is.
    assert.equal(growthProblem(grew(-0.1), { limitPct: 0, usedPct: 9 }), undefined);
});

test('gate check reach: only what the model or the tool uses counts as learned', () => {
    const l = lib();
    const taught = FINDING_SKILL.REF;
    const reach = (ops: Operation[], edit: Record<string, (s: Obj) => void>) => withRules(edit, root => reachProblems(changeReach(REPO_DIR, root, ops)));
    const rule = { level: 'should', text: 'Read only actions that run before the step on its runAfter path.' };
    const add = { [taught]: (s: Obj) => { s.rules.push({ id: 'ZZ-01', ...rule }); } };
    const op = { op: 'rules.addRule', skill: taught, ...rule } as Operation;
    // A rule with room is seen; a note alone is not, but may go with one that is.
    assert.deepEqual(reach([op], add), []);
    const note = { op: 'rules.addNote', skill: taught, text: 'Seen in three projects.' } as Operation;
    assert.match(reach([note], {})[0], /nothing the builder shows the model or builds from would change \(a note in /);
    assert.deepEqual(reach([op, note], add), []);
    // The same rule in a skill whose mandatory rules already fill the prompt is written and never shown.
    const full = (s: Obj) => { addRules(9)(s); add[taught](s); };
    assert.match(reach([op], { [taught]: full })[0], new RegExp(`the new rule ZZ-01 of ${taught} would never be shown to the model: ${taught} has 2,800 characters`));
    // The reason of a rule and an eval case are not text the model reads.
    const id = l.getSkill(taught)!.rules![0].id;
    assert.match(reach([{ op: 'rules.editRule', skill: taught, id, why: 'It failed in three projects.' }], {})[0], /nothing the builder shows/);
    assert.match(reach([{ op: 'evals.addActivation', skill: taught, kind: 'should', prompt: 'Which action may an expression read?' }], {})[0], /only adds an eval case/);
});

test('mandatory rules that fit no prompt are listed for the skill owners', () => {
    const skill = FINDING_SKILL.REF;
    const hidden = withRules({ [skill]: addRules(6) }, root => hiddenRules(SkillsLibrary.load(path.join(root, 'skills'), 'managed')));
    const h = hidden.find(x => x.skill === skill)!;
    assert.ok(h.ids.includes('ZZ-15') && h.chars > h.slot.maxChars, JSON.stringify(h));
});
