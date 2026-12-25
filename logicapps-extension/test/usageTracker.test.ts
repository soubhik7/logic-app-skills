import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { SkillUsageTracker } from '../src/skills/usageTracker';
import { lib } from './helpers';

test('reads are attributed only inside the capture window', () => {
    const t = new SkillUsageTracker();
    const a = t.begin('recommend', 'Recommend trigger');
    t.within(a, () => t.record({ skill: 'logicapps-triggers', file: 'logicapps-triggers/assets/rules.json', item: '14 rules', purpose: 'skill rules → prompt' }));
    t.record({ skill: 'standards-project', file: 'standards-project/assets/rules.json', purpose: 'outside' });
    t.end(a, 'done');
    const v = t.view();
    assert.equal(v.activities[0].uses.length, 1);
    assert.equal(v.activities[0].status, 'done');
    assert.equal(v.totalReads, 2);
    assert.deepEqual(v.skills.map(s => s.skill).sort(), ['logicapps-triggers', 'standards-project']);
});

test('a file counts once per activity, however often one prompt build reads it', () => {
    const t = new SkillUsageTracker();
    const read = () => t.record({ skill: 'governance-grounding', file: 'governance-grounding/assets/verified-registry.json', purpose: 'evidence registry (checks)' });
    t.run('checks', 'checks', () => { read(); read(); read(); }, 'checks');
    assert.equal(t.view().activities[0].uses.length, 1);
    assert.equal(t.view().skills[0].files[0].count, 1);
    t.run('checks', 'checks', () => { read(); }, 'checks');
    assert.equal(t.view().skills[0].files[0].count, 2);
});

test('a fixed-id activity is updated in place (live checks)', () => {
    const t = new SkillUsageTracker();
    t.run('checks', 'Built-in checks', () => undefined, 'checks');
    t.run('checks', 'Built-in checks', () => undefined, 'checks');
    assert.equal(t.view().activities.length, 1);
});

test('the library reports prompt-building reads with files and entries', () => {
    const t = new SkillUsageTracker();
    const l = lib();
    l.onUse = u => t.record(u);
    const a = t.begin('recommend', 'x');
    t.within(a, () => {
        l.entryForPrompt('trigger.serviceBus.queue.peekLock');
        l.skillRulesText('logicapps-triggers', { includeDecisionTables: true });
        l.decisionTableText('orchestration-lld-build', 'LBO-DT-sections');
        void l.registry;
    });
    const files = a.uses.map(u => `${u.file}#${u.item ?? ''}`);
    assert.ok(files.includes('logicapps-catalog/assets/catalog/triggers.json#trigger.serviceBus.queue.peekLock'), files.join('\n'));
    assert.ok(files.some(f => f.startsWith('logicapps-triggers/assets/rules.json#')));
    assert.ok(files.includes('orchestration-lld-build/assets/rules.json#LBO-DT-sections'));
    assert.ok(files.includes('governance-grounding/assets/verified-registry.json#'));
    l.onUse = () => undefined;
});

test('per-file items stay bounded in long sessions', () => {
    const t = new SkillUsageTracker();
    for (let i = 0; i < 1000; i++) { t.run('chat', `q${i}`, () => t.record({ skill: 'logicapps-catalog', file: 'logicapps-catalog/assets/index.json', item: `search: q${i}`, purpose: 'catalog search' })); }
    const f = t.view().skills[0].files[0];
    assert.equal(f.count, 1000);
    assert.ok(f.items.length <= 12);
    assert.ok((t as any).totals.get('logicapps-catalog').files.get('logicapps-catalog/assets/index.json').items.size <= 200);
});

test('seen by the AI: distinct skills and catalog entries that went into a request, not local checks; reset per session', () => {
    const t = new SkillUsageTracker();
    t.isEntry = id => id.startsWith('trigger.') || id.startsWith('action.');
    t.run('recommend', 'step', () => {
        t.record({ skill: 'logicapps-triggers', file: 'logicapps-triggers/assets/rules.json', item: '14 rules', purpose: 'skill rules → prompt' });
        t.record({ skill: 'logicapps-catalog', file: 'logicapps-catalog/assets/catalog/triggers.json', item: 'trigger.serviceBus.queue.peekLock', purpose: 'catalog shape → prompt' });
        t.record({ skill: 'logicapps-catalog', file: 'logicapps-catalog/assets/catalog/actions.json', item: 'action.http', purpose: 'catalog shape → prompt' });
        t.record({ skill: 'logicapps-catalog', file: 'logicapps-catalog/assets/index.json', item: 'search: http', purpose: 'catalog search' });
        t.record({ skill: 'project-guidelines', file: 'project-guidelines/x', item: 'Naming', purpose: 'project guideline → prompt' });
    });
    t.run('checks', 'checks', () => {
        t.record({ skill: 'governance-grounding', file: 'governance-grounding/assets/verified-registry.json', purpose: 'evidence registry (checks)' });
        t.record({ skill: 'logicapps-catalog', file: 'logicapps-catalog/assets/catalog/actions.json', item: 'action.compose', purpose: 'catalog shape → check' });
    });
    t.run('chat', '@logicapp', () => t.record({ skill: 'logicapps-http-api', file: 'logicapps-http-api/SKILL.md', purpose: 'skill → chat / agent' }));
    const seen = t.view().seen;
    assert.deepEqual(seen.skills, ['logicapps-catalog', 'logicapps-http-api', 'logicapps-triggers']);
    assert.equal(seen.entries, 2);
    assert.equal(seen.readSkills, 4, 'local checks count as read, not as seen');
    assert.equal(seen.readEntries, 3);
    t.reset();
    assert.deepEqual(t.view().seen, { skills: [], entries: 0, readSkills: 0, readEntries: 0 });
});
