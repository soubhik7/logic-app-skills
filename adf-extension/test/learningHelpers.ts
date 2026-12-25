import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SKILLS_DIR } from './helpers';
import { copyTree, writeFileAtomic } from '../src/learning/fsutil';
import { bumpPatch, readVersion, writeManifest } from '../src/learning/derived';
import { DEFAULT_POLICY, type DecisionEvent, type LearningPolicy, type ObservationBatch } from '../src/learning/types';

export const REPO_DIR = path.dirname(SKILLS_DIR);

/**
 * The skills version of the repo every test hub is copied from, and the release the learning agent
 * publishes after it (a patch bump). Read from the repo, so a skills release does not break the tests.
 */
export const BASE_VERSION = readVersion(REPO_DIR);
export const NEXT_VERSION = bumpPatch(BASE_VERSION);

/** A version written for use inside a RegExp. */
export function versionPattern(v: string): string {
    return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A folder hub with the full central repo content (skills with evals, evals/, VERSION, CHANGELOG, AUDIT-LOG).
 * The repo's golden cases are not signed off yet, so test hubs set minReviewedGolden 0 to test publishing;
 * the tests of the reviewed-golden rule set it themselves.
 */
export function makeHub(policy: Partial<LearningPolicy> = {}): string {
    const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-hub-'));
    copyTree(path.join(REPO_DIR, 'skills'), path.join(hub, 'skills'));
    copyTree(path.join(REPO_DIR, 'evals'), path.join(hub, 'evals'), rel => rel.startsWith('results/'));
    copyTree(path.join(REPO_DIR, 'tests', 'validator'), path.join(hub, 'tests', 'validator'));
    for (const f of ['VERSION', 'CHANGELOG.md', 'docs/governance/AUDIT-LOG.md']) {
        writeFileAtomic(path.join(hub, ...f.split('/')), fs.readFileSync(path.join(REPO_DIR, ...f.split('/'))));
    }
    writeFileAtomic(path.join(hub, 'learning', 'policy.json'), JSON.stringify({ ...DEFAULT_POLICY, minMinutesBetweenRuns: 0, minReviewedGolden: 0, ...policy }, null, 2));
    writeManifest(hub);
    return hub;
}

/** The Profile A business retry: 3 retries (the catalog's WebActivity shape starts at 2). */
export const RETRY_FIXED = 3;

/** The catalog's WebActivity shape as a recommendation would carry it. */
export function httpDefinition(retry: unknown = 2): Record<string, unknown> {
    return { type: 'WebActivity', policy: { timeout: '0.00:05:00', retry, retryIntervalInSeconds: 30, secureOutput: false, secureInput: true }, typeProperties: { url: "@variables('nextPageUrl')", method: 'GET', headers: { Authorization: "Basic @{pipeline().globalParameters.leanixApiAuthToken}" } } };
}

let seq = 0;
export function decision(p: Partial<DecisionEvent>): DecisionEvent {
    return { kind: 'decision', at: Date.parse('2026-11-20T10:00:00Z') + seq++ * 1000, outcome: 'accepted', stepKind: 'action', catalogId: 'action.webActivity', skillRules: [], warnings: [], title: 'Call partner API', ...p };
}

export function batch(installId: string, events: DecisionEvent[], opts: { skillsVersion?: string; day?: string } = {}): ObservationBatch {
    const n = seq++;
    return {
        schemaVersion: 1, id: `obs-test-${n.toString().padStart(4, '0')}`, installId, extensionVersion: '0.3.0', skillsVersion: opts.skillsVersion ?? BASE_VERSION,
        provider: 'copilot', model: 'fake', profile: 'A', createdAt: `${opts.day ?? '2026-11-20'}T10:${String(n % 60).padStart(2, '0')}:00.000Z`, events,
    };
}

/** Three users who all change the WebActivity retry to the Profile A standard (3). */
export function retryDriftBatches(): ObservationBatch[] {
    const edited = () => decision({ outcome: 'edited', type: 'WebActivity', edits: [{ path: 'policy.retry', change: 'changed', value: RETRY_FIXED }], acceptedShape: httpDefinition(RETRY_FIXED) });
    return [
        batch('inst-aaaaaaaaaaaa', [edited(), edited()]),
        batch('inst-bbbbbbbbbbbb', [edited()]),
        batch('inst-cccccccccccc', [edited(), decision({ outcome: 'accepted', type: 'WebActivity' })]),
    ];
}

/** The proposal a well-behaved model makes for the retry drift. */
export const RETRY_PROPOSAL = {
    decision: 'change',
    title: 'WebActivity shape: Profile A business retry (3 retries)',
    problem: 'Users raise the catalog policy.retry from 2 to 3 on every business WebActivity call.',
    rationale: 'Matches the Profile A business retry standard; 4 observations from 3 users.',
    risk: 'low',
    operations: [
        { op: 'catalog.setField', id: 'action.webActivity', path: 'shape.policy.retry', value: RETRY_FIXED, reason: 'users converged on it' },
        { op: 'evals.addActivation', skill: 'adf-activities-external', kind: 'should', prompt: 'Which retry count should a Profile A business WebActivity call use?', reason: 'reproduces the case' },
    ],
};
