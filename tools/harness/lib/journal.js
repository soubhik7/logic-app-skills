'use strict';
/**
 * What was tried before, one file per improvement. Finished ones are committed with their change
 * (tools/harness/journal), so everybody's next attempt knows them; an attempt that was dropped or refused stays on
 * this machine (.harness/<id>/journal.json) until the improvement is finished, and is committed with it then.
 */
const fs = require('fs');
const path = require('path');

const FOLDER = 'tools/harness/journal';
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(v, null, 2)}\n`); };
const today = () => new Date().toISOString().slice(0, 10);

const fileOf = id => `${FOLDER}/${id}.json`;
const localFile = (work, id) => path.join(work, id, 'journal.json');

/** Everything known about an improvement: { id, title, attempts: [...] }, oldest first. */
function entry(root, work, id) {
    const shared = read(path.join(root, fileOf(id)));
    const local = read(localFile(work, id));
    if (!shared && !local) { return undefined; }
    return { id, title: shared?.title ?? local?.title ?? id, attempts: [...(shared?.attempts ?? []), ...(local?.attempts ?? [])] };
}

function addLocal(work, id, title, attempt) {
    const cur = read(localFile(work, id)) ?? { id, title, attempts: [] };
    cur.attempts.push({ on: today(), ...attempt });
    write(localFile(work, id), cur);
}
const clearLocal = (work, id) => fs.rmSync(localFile(work, id), { force: true });

/** Every finished improvement of the repository. */
const all = root => { const d = path.join(root, FOLDER); return (fs.existsSync(d) ? fs.readdirSync(d) : []).filter(f => f.endsWith('.json')).sort().map(f => read(path.join(d, f))).filter(Boolean); };

/** Lessons of other improvements that changed one of these files, newest first. */
function lessonsNear(root, id, files) {
    return all(root).filter(e => e.id !== id).flatMap(e => e.attempts.filter(a => a.lesson && (a.files ?? []).some(f => files.includes(f))).map(a => ({ on: a.on, title: e.title, lesson: a.lesson })))
        .sort((a, b) => (a.on < b.on ? 1 : -1)).slice(0, 4);
}

const newer = (a, b) => { const [x, y] = [a, b].map(v => String(v).split('.').map(Number)); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) { return (x[i] || 0) > (y[i] || 0); } } return false; };

/** What the evidence says about a finding that was fixed before: { state: 'waiting' | 'back' | 'unclear', text }, or undefined. */
function standing(e, finding, product) {
    const done = e?.attempts.filter(a => a.result === 'finished').pop();
    if (!done || !finding.lastSeen) { return undefined; }
    const at = done.versions?.[product];
    const later = at ? (finding.versions ?? []).filter(v => newer(v, at)) : [];
    if (later.length) { return { state: 'back', text: `fixed on ${done.on}, but version ${later.join(', ')} reports it again` }; }
    if (finding.lastSeen > done.on) { return { state: 'unclear', text: `fixed on ${done.on}; version ${at} still reports it (${finding.lastSeen}), which may be a build made before the fix: raise the extension's version to see it work` }; }
    return { state: 'waiting', text: `fixed on ${done.on}; no newer build has reported it` };
}

module.exports = { FOLDER, fileOf, entry, addLocal, clearLocal, lessonsNear, standing, today, read, write };
