/**
 * Guards of the learning loop, the same tests for both builders: the golden workflows are really read and checked, a case
 * without acceptance criteria is named, an update of the skills copes with a folder that is held for a moment, and a
 * builder finds its own skills in a repository that holds those of both.
 */
import { after, mock, test } from 'node:test';
import * as assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { makeHub } from './learningHelpers';
import { json, stubFetch } from './helpers';
import { CATALOG_SKILL, SKILLS_REPO, goldenWorkflowFile, readGoldenWorkflow } from '../src/learning/domain';
import { goldenFindings } from '../src/learning/gate';
import { findings } from '../src/learning/findings';
import { goldenReadiness, listGoldenCases, signOffCase } from '../src/learning/goldenCases';
import { FolderHub } from '../src/learning/hub';
import { GitHubDiscovery, localHubHints } from '../src/learning/hubDiscovery';
import { SkillSync } from '../src/learning/skillSync';
import { rmrf } from '../src/learning/fsutil';
import { DEFAULT_POLICY } from '../src/learning/types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** The module itself, not the import: what is replaced here is replaced for the code under test. */
const files = createRequire(__filename)('fs') as typeof fs;

const dirs: string[] = [];
const temp = (d: string) => { dirs.push(d); return d; };
after(() => { for (const d of dirs) { rmrf(d); } });

test('every golden workflow is read and checked: a broken file, an unknown type and a lost trigger are findings', () => {
    const root = temp(makeHub());
    const before = goldenFindings(root);
    const cases = listGoldenCases(root).filter(c => c.workflows.length);
    assert.ok(cases.length >= 2, 'the skills repository has golden cases');
    for (const c of cases) {
        for (const name of c.workflows) {
            const file = path.join(c.expectedDir, ...goldenWorkflowFile(name).split('/'));
            assert.ok(Object.keys(readGoldenWorkflow(c.expectedDir, name)?.definition?.actions ?? {}).length, `${name} has steps`);
            const text = fs.readFileSync(file, 'utf8');
            const fresh = () => goldenFindings(root).filter(f => !before.includes(f));

            fs.writeFileSync(file, '{');
            assert.deepEqual(fresh(), [`${path.basename(c.dir)}/expected/${goldenWorkflowFile(name)}: invalid JSON`]);

            const d = JSON.parse(text) as Obj;
            (d.properties?.activities?.[0] ?? Object.values(d.definition.actions as Obj)[0]).type = 'NoSuchType';
            fs.writeFileSync(file, JSON.stringify(d));
            assert.ok(fresh().some(f => f.includes(name) && /: error .*NoSuchType/.test(f)), fresh().join('\n') || `nothing is said about ${name}`);
            fs.writeFileSync(file, text);
        }
    }
    assert.deepEqual(goldenFindings(root), before);
});

test('a golden case without acceptance criteria is named; a row as in the template is no criterion', () => {
    const root = temp(makeHub());
    const { id, dir } = listGoldenCases(root)[0];
    const write = (requirements: unknown) => fs.writeFileSync(path.join(dir, 'acceptance.json'), JSON.stringify({ schemaVersion: 1, case: id, requirements }));
    const named = () => findings(root, DEFAULT_POLICY).find(f => f.id === 'golden-criteria');
    for (const none of [[], undefined, 'text', [null], [{ id: 'ACC-01', requirement: '<what the LLD requires>', expected: '<observable outcome in the artifacts>' }], [{ id: 'ACC-01', requirement: 'Every order is sent once', expected: ' ' }]]) {
        write(none);
        assert.equal(listGoldenCases(root)[0].criteria, 0, JSON.stringify(none));
    }
    assert.ok(goldenReadiness(root).noCriteria.includes(id));
    assert.equal(named()?.owner, 'person');
    assert.ok(named()!.evidence[0].includes(id));

    signOffCase(root, id, 'Test Reviewer');
    write([{ id: 'ACC-01', lldRef: '2', requirement: 'Every order is sent once', expected: 'The send step sets a message id' }]);
    const now = listGoldenCases(root)[0];
    assert.deepEqual([now.criteria, now.review], [1, 'stale'], 'criteria written after the sign-off: the case has to be signed again');
    assert.ok(!goldenReadiness(root).noCriteria.includes(id));
    assert.ok(!named()?.evidence[0].includes(id));
});

test('a skills update waits for a folder that is held for a moment; any other error leaves the copy in use as it was', async () => {
    const hub = temp(makeHub());
    const cache = temp(fs.mkdtempSync(path.join(os.tmpdir(), 'skills-cache-')));
    const rename = files.renameSync;
    let left = 0;
    let code = 'EPERM';
    const held = mock.method(files, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
        if (path.basename(String(from)).startsWith('incoming-') && left-- > 0) { throw Object.assign(new Error(`${code}: rename`), { code }); }
        return rename(from, to);
    });
    try {
        left = 2;
        const first = await new SkillSync(cache).sync(new FolderHub(hub));
        assert.equal(first.changed, true);
        assert.ok(left < 0, 'it was refused twice and tried a third time');
        assert.ok(fs.existsSync(path.join(first.state.dir, 'skills')));

        fs.appendFileSync(path.join(hub, 'CHANGELOG.md'), '\n');
        left = 1;
        code = 'ENOSPC';
        await assert.rejects(new SkillSync(cache).sync(new FolderHub(hub), { force: true }), /ENOSPC/);
        assert.equal(left, 0, 'an error that waiting cannot solve is not repeated');
        assert.deepEqual(new SkillSync(cache).current(), first.state, 'the copy in use is still the one before');
        assert.deepEqual(fs.readdirSync(cache).filter(n => n.startsWith('incoming-')), [], 'nothing half-done is left');
    } finally { held.mock.restore(); }
});

test('a repository with the skills of two products: the builder finds its own, on disk and on GitHub', async () => {
    const pack = (dir: string, catalog: string) => [`${dir}/skills-manifest.json`, `${dir}/skills/${catalog}/SKILL.md`];
    const find = async (repo: string[]) => {
        const clone = temp(fs.mkdtempSync(path.join(os.tmpdir(), 'skills-both-')));
        for (const [f, text] of [['.git/config', '[remote "origin"]\n\turl = https://github.com/contoso/builders.git\n'], ...repo.map(f => [f, '{}'])]) {
            fs.mkdirSync(path.dirname(path.join(clone, f)), { recursive: true });
            fs.writeFileSync(path.join(clone, f), text);
        }
        const net = stubFetch(r => {
            const at = decodeURIComponent(new URL(r.url).pathname.replace('/repos/contoso/builders', ''));
            if (!at) { return json({ full_name: 'contoso/builders', default_branch: 'main' }); }
            const dir = at.replace(/^\/contents\/?/, '');
            const kids = new Map(repo.filter(f => !dir || f.startsWith(`${dir}/`)).map(f => f.slice(dir ? dir.length + 1 : 0).split('/')).map(([name, ...rest]) => [name, rest.length ? 'dir' : 'file']));
            return kids.size ? json([...kids].map(([name, type]) => ({ name, type }))) : json({ message: 'Not Found' }, 404);
        });
        const github = await new GitHubDiscovery({ token: 'session', fetchImpl: net.fetch }).findHub('contoso/builders');
        return { disk: localHubHints({ folders: [clone] }).filter(h => h.localCheckout).map(h => h.path), github: github.found ? github.location.path : github.reason };
    };
    const other = pack('a-skills', 'other-catalog');   // sorts first, and is named like a skills folder too
    for (const own of [SKILLS_REPO, 'b-skills', 'z']) {
        assert.deepEqual(await find([...other, ...pack(own, CATALOG_SKILL), 'docs/plan.md', 'README.md']), { disk: [own], github: own });
    }
    assert.deepEqual(await find([...other, 'README.md']), { disk: [], github: 'not-a-hub' }, 'the skills of the other product are of no use here');
});
