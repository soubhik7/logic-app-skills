/**
 * The Learning tab shows how many skill folders and catalog entries the synced skills hold,
 * read from the generated logicapps-catalog index.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { catalogCounts } from '../src/learningService';

const skillsDir = process.env.SKILLS_DIR!;

/** A synced copy: <dir>/skills/logicapps-catalog/assets/index.json. */
function syncedCopy(index?: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-counts-'));
    const assets = path.join(dir, 'skills', 'logicapps-catalog', 'assets');
    fs.mkdirSync(assets, { recursive: true });
    if (index !== undefined) { fs.writeFileSync(path.join(assets, 'index.json'), index); }
    return dir;
}

test('counts skills and entries from the catalog index', () => {
    const dir = syncedCopy(JSON.stringify({ skills: [{ name: 'a' }, { name: 'b' }], entries: [{ id: 'x' }, { id: 'y' }, { id: 'z' }] }));
    try { assert.deepEqual(catalogCounts(dir), { skills: 2, entries: 3 }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('no counts when the index is missing, unreadable or incomplete', () => {
    for (const index of [undefined, '{not json', '{"entries":[]}', '{"skills":{},"entries":[]}']) {
        const dir = syncedCopy(index);
        try { assert.equal(catalogCounts(dir), undefined, String(index)); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
});

test('the shipped index matches the skill folders on disk', () => {
    const counts = catalogCounts(path.dirname(skillsDir));
    assert.ok(counts, 'integration-skills index.json is readable');
    const folders = fs.readdirSync(skillsDir, { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join(skillsDir, d.name, 'SKILL.md'))).length;
    assert.equal(counts.skills, folders);
    assert.ok(counts.entries > 0);
});
