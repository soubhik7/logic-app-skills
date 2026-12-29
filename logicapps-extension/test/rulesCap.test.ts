/** A-4: skill rules over the character cap — whole items, must first, dropped ids named and reported. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { lib } from './helpers';
import { REPO_DIR } from './learningHelpers';
import { copyTree } from '../src/learning/fsutil';
import { comparePrompts, measurePrompts } from '../src/learning/promptBudget';

const SKILLS = ['logicapps-actions-connector', 'logicapps-error-handling', 'logicapps-settings-connections', 'standards-logging', 'orchestration-lld-build', 'standards-project', 'governance-grounding', 'logicapps-transforms'];

test('under the cap the text is unchanged and nothing is reported', () => {
    const L = lib();
    const dropped: string[] = [];
    L.onRulesDropped = (s) => dropped.push(s);
    const t = L.skillRulesText('logicapps-loops', { maxChars: 100_000, includeDecisionTables: true });
    assert.ok(!t.includes('left out'));
    assert.equal(dropped.length, 0);
});

test('over the cap: every must / mustNot rule that can fit stays, none is cut in the middle', () => {
    const L = lib();
    for (const name of SKILLS) {
        const full = L.skillRulesText(name, { maxChars: 1e9, includeDecisionTables: true });
        const cap = 2_800;
        if (full.length <= cap) { continue; }
        const dropped: string[] = [];
        L.onRulesDropped = (_s, ids) => dropped.push(...ids);
        const cut = L.skillRulesText(name, { maxChars: cap, includeDecisionTables: true });
        assert.ok(cut.length <= cap + 40, `${name}: ${cut.length} chars for a cap of ${cap}`);
        assert.ok(!cut.includes('…(truncated)'), `${name}: old mid-rule cut is gone`);
        // Every kept line is a whole line of the full text.
        for (const line of cut.split('\n').filter(l => l.startsWith('- '))) {
            assert.ok(full.includes(line), `${name}: kept line is whole: ${line.slice(0, 50)}`);
        }
        assert.ok(dropped.length > 0 && cut.includes('left out to save space'), `${name}: dropped ids are named`);
        for (const id of dropped.slice(0, 12)) { assert.ok(cut.includes(id), `${name}: ${id} named in the text`); }
        // A must rule is dropped only when a should / info rule is not (importance order).
        const keptShould = [...cut.matchAll(/^- ([\w.-]+) \[(should|info|may)\]/gm)].length;
        const droppedMust = dropped.filter(id => new RegExp(`^- ${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\[(must|mustNot)\\]`, 'm').test(full));
        if (droppedMust.length) { assert.equal(keptShould, 0, `${name}: must rule ${droppedMust[0]} dropped while a lower rule stayed`); }
    }
});

test('a tiny cap still returns the heading and names what was left out', () => {
    const L = lib();
    const t = L.skillRulesText('standards-project', { maxChars: 200, includeDecisionTables: true });
    assert.ok(t.startsWith('### Skill standards-project'));
    assert.ok(t.includes('left out to save space'));
});

test('one learned rule of 300 characters can push a whole skill out of the build prompts, and the gate names it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'one-rule-'));
    try {
        copyTree(path.join(REPO_DIR, 'skills'), path.join(root, 'skills'), rel => /^[^/]+\/evals\//.test(rel));
        const base = measurePrompts(REPO_DIR);
        const p = path.join(root, 'skills/logicapps-actions-connector/assets/rules.json');
        const s = JSON.parse(fs.readFileSync(p, 'utf8'));
        s.rules.push({ id: 'CON-99', level: 'must', text: 'Set the retry policy of every outbound call explicitly, and say why in the notes. '.repeat(4).slice(0, 300) });
        fs.writeFileSync(p, JSON.stringify(s, null, 2));
        const connector = comparePrompts(base, measurePrompts(root, { outlines: base.outlines }));
        fs.copyFileSync(path.join(REPO_DIR, 'skills/logicapps-actions-connector/assets/rules.json'), p);
        const b = path.join(root, 'skills/logicapps-actions-builtin/assets/rules.json');
        const sb = JSON.parse(fs.readFileSync(b, 'utf8'));
        sb.rules.push({ id: 'BIA-99', level: 'must', text: 'Set the retry policy of every outbound call explicitly, and say why in the notes. '.repeat(4).slice(0, 300) });
        fs.writeFileSync(b, JSON.stringify(sb, null, 2));
        const builtin = comparePrompts(base, measurePrompts(root, { outlines: base.outlines }));
        const lost = [...connector.lost, ...builtin.lost];
        assert.ok(lost.some(x => /^logicapps-(expressions|settings-connections) .*(EXP-01|CFG-01)/.test(x)), lost.join('\n') || 'nothing reported');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
