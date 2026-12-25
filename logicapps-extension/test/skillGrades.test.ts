/**
 * Skill grading: content quality from the real skills library, build evidence, and the A–F
 * combination (evidence counts more the more there is, smoothed so one step never fails a skill).
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { SkillGradeBook, effectiveness, gradeSkills, letter, ruleIdsIn, skillQuality } from '../src/skills/skillGrades';
import { lib } from './helpers';

test('quality: an approved, fully evaluated skill outranks a proposed one with a single eval, and the notes say why', () => {
    const good = skillQuality(lib(), 'logicapps-triggers');
    const weak = skillQuality(lib(), 'logicapps-shared-workflow');
    assert.ok(good.score > weak.score, `${good.score} vs ${weak.score}`);
    assert.ok(good.score >= 0.85, String(good.score));
    assert.ok(weak.notes.some(n => /proposed/.test(n)), weak.notes.join('; '));
    assert.ok(weak.notes.some(n => /no product .*eval/.test(n)), weak.notes.join('; '));
    assert.ok(weak.notes.some(n => /no decision tables/.test(n)), weak.notes.join('; '));
    assert.equal(skillQuality(lib(), 'no-such-skill').score, 0);
});

test('rule ids map to their skill; judge text is scanned for rule ids', () => {
    assert.equal(lib().skillOfRule('TRG-01'), 'logicapps-triggers');
    assert.equal(lib().skillOfRule('NOPE-99'), undefined);
    assert.deepEqual(ruleIdsIn('violates TRG-02 and TRG-DT-choose; see SEC-01. Not: 2024-01, http-trigger'), ['TRG-02', 'TRG-DT-choose', 'SEC-01']);
});

test('build evidence: accepted steps raise a grade, refined / removed / judge failures lower it; one step never fails a skill', () => {
    const book = new SkillGradeBook();
    const quality = (n: string) => skillQuality(lib(), n);
    const before = gradeSkills(lib(), book, quality).find(g => g.skill === 'logicapps-triggers')!;
    assert.equal(before.evidence, 0);
    assert.equal(before.effectiveness, undefined);
    assert.equal(before.score, before.quality, 'no evidence: quality alone');

    book.record(['logicapps-triggers'], 'judgeFail');
    const once = gradeSkills(lib(), book, quality).find(g => g.skill === 'logicapps-triggers')!;
    assert.ok(once.score >= 70, `one failure is smoothed: ${once.score}`);

    for (let i = 0; i < 12; i++) { book.record(['logicapps-triggers', 'logicapps-triggers'], 'refined'); }
    const bad = gradeSkills(lib(), book, quality).find(g => g.skill === 'logicapps-triggers')!;
    assert.equal(bad.evidence, 13, 'a skill counts once per decision');
    assert.ok(bad.score < before.score - 15, `${bad.score} vs ${before.score}`);
    assert.deepEqual(bad.outcomes, { judgeFail: 1, refined: 12 });

    const good = new SkillGradeBook();
    for (let i = 0; i < 20; i++) { good.record(['logicapps-shared-workflow'], 'accepted'); }
    const up = gradeSkills(lib(), good, quality).find(g => g.skill === 'logicapps-shared-workflow')!;
    assert.ok(up.score > up.quality, 'accepted steps lift a skill above its content quality');
    assert.ok(effectiveness(good.evidence('logicapps-shared-workflow')).weight <= 0.7, 'evidence never counts more than 70 %');

    const all = gradeSkills(lib(), book, quality);
    assert.equal(all.length, lib().skillNames().length, 'every skill is graded');
    assert.ok(all.every((g, i) => i === 0 || all[i - 1].score >= g.score), 'best first');
    assert.deepEqual([0.95, 0.85, 0.75, 0.65, 0.4].map(letter), ['A', 'B', 'C', 'D', 'F']);
});

test('stored evidence survives a reload and is sanitised', () => {
    const book = new SkillGradeBook();
    book.record(['logicapps-triggers'], 'accepted');
    book.record(['logicapps-triggers'], 'edited');
    const back = new SkillGradeBook(JSON.parse(JSON.stringify(book.snapshot())));
    assert.deepEqual(back.evidence('logicapps-triggers')?.counts, { accepted: 1, edited: 1 });
    const hostile = new SkillGradeBook({ v: 1, skills: { '../evil': { counts: { accepted: 5 } }, 'logicapps-triggers': { counts: { accepted: -3, refined: 'x', bogus: 9, skipped: 2.7 } } } });
    assert.equal(hostile.evidence('../evil'), undefined);
    assert.deepEqual(hostile.evidence('logicapps-triggers')?.counts, { skipped: 2 });
});
