import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { lib, SKILLS_DIR } from './helpers';
import { SkillsLibrary, isSkillsFolder } from '../src/skills/skillsLibrary';

/** Trigger entries as the catalog files list them — read directly, not through the library. */
function catalogTriggerIds(): string[] {
    const dir = path.join(SKILLS_DIR, 'adf-catalog', 'assets', 'catalog');
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => {
        const entries: unknown = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).entries;
        return (Array.isArray(entries) ? entries : [])
            .filter((e): e is { id: string; kind: string } => !!e && typeof e === 'object' && (e as { kind?: unknown }).kind === 'trigger')
            .map(e => String(e.id));
    });
}

test('loads the governed skills and catalog', () => {
    const s = lib().summary();
    assert.equal(s.ok, true);
    assert.ok(s.skillCount >= 30, `skills: ${s.skillCount}`);
    assert.ok(s.entryCount >= 90, `entries: ${s.entryCount}`);
    // Every trigger the catalog lists is loaded (the count follows the skills release).
    const triggers = catalogTriggerIds();
    assert.ok(triggers.length >= 4, `catalog triggers: ${triggers.length}`);
    assert.equal(s.triggerCount, triggers.length);
    assert.match(s.version, /^\d+\.\d+\.\d+$/);
});

test('rejects a folder that is not a skills folder', () => {
    assert.equal(isSkillsFolder(__dirname), false);
    assert.throws(() => SkillsLibrary.load(__dirname, 'setting'), /not a skills folder/);
});

test('search ranks the schedule trigger first for a nightly run', () => {
    const hits = lib().search('schedule trigger run every night recurrence', { kinds: ['trigger'] });
    assert.equal(hits[0].entry.id, 'trigger.schedule');
});

test('search finds the Web activity and respects kind filters', () => {
    const hits = lib().search('web activity rest api call retry', { kinds: ['action'], limit: 5 });
    assert.ok(hits.some(h => h.entry.id === 'action.webActivity'));
    assert.ok(hits.every(h => h.entry.kind === 'action'));
});

test('entryForPrompt keeps codeView, parameters and tier, drops evidence', () => {
    const e = lib().entryForPrompt('trigger.blobEvent')!;
    assert.equal(e.tier, 'coreWdl');
    assert.ok(e.codeView);
    assert.ok(Array.isArray(e.parameters));
    assert.equal((e as Record<string, unknown>).verification, undefined);
});

test('codeViewObject unwraps the named codeView', () => {
    const cv = lib().codeViewObject('action.setVariable')!;
    assert.equal(cv.value.type, 'SetVariable');
    assert.equal(cv.name, 'Set_Error_Message');
});

test('skill rules text carries rule ids and levels', () => {
    const t = lib().skillRulesText('adf-triggers', { includeDecisionTables: true });
    assert.match(t, /TRG-01 \[must\]/);
    assert.match(t, /TRG-DT-choose/);
});

test('skeletons come from the catalog standards', () => {
    const a = lib().skeleton('A')!;
    assert.equal(a.kind, 'Pipeline');
    assert.deepEqual(a.definition.actions, {});
    assert.ok((a.definition.parameters as Record<string, unknown>).WindowStart);
    const b = lib().skeleton('B')!;
    assert.ok((b.definition.variables as Record<string, unknown>).FailedChildren);
});

test('compact index lists trigger ids with tiers', () => {
    const idx = lib().compactIndex(['trigger']);
    const lines = idx.split('\n');
    const triggers = catalogTriggerIds();
    assert.equal(lines.length, triggers.length);
    for (const id of triggers) { assert.ok(lines.some(l => l.startsWith(`${id} |`)), `${id} is in the index`); }
    assert.match(idx, /trigger\.schedule \| .* \| coreWdl/);
});

test('verified registry is loaded', () => {
    assert.ok(lib().registry?.actionTypes?.verifiedInRepo?.includes('WebActivity'));
    assert.ok(lib().registry?.actionTypes?.coreWdl?.includes('ForEach'));
    assert.ok(lib().registry?.linkedServiceTypes?.verifiedInRepo?.includes('AzureKeyVault'));
    assert.ok(lib().registry?.datasetTypes?.verifiedInRepo?.includes('AzureSqlTable'));
    assert.ok(lib().registry?.triggerTypes?.coreWdl?.includes('ScheduleTrigger'));
});
