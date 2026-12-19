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

export const RETRY_FIXED = { type: 'fixed', count: 3, interval: 'PT10S' };

/** The catalog's HTTP shape as a recommendation would carry it. */
export function httpDefinition(retry: unknown = { type: 'none' }): Record<string, unknown> {
    return { type: 'Http', inputs: { uri: "@variables('nextPageUrl')", method: 'GET', headers: { Authorization: "Basic @{appsetting('leanixApiAuthToken')}" }, retryPolicy: retry }, runtimeConfiguration: { contentTransfer: { transferMode: 'Chunked' } } };
}

let seq = 0;
export function decision(p: Partial<DecisionEvent>): DecisionEvent {
    return { kind: 'decision', at: Date.parse('2026-11-20T10:00:00Z') + seq++ * 1000, outcome: 'accepted', stepKind: 'action', catalogId: 'action.http', skillRules: [], warnings: [], title: 'Call partner API', ...p };
}

export function batch(installId: string, events: DecisionEvent[], opts: { skillsVersion?: string; day?: string } = {}): ObservationBatch {
    const n = seq++;
    return {
        schemaVersion: 1, id: `obs-test-${n.toString().padStart(4, '0')}`, installId, extensionVersion: '0.3.0', skillsVersion: opts.skillsVersion ?? BASE_VERSION,
        provider: 'copilot', model: 'fake', profile: 'A', createdAt: `${opts.day ?? '2026-11-20'}T10:${String(n % 60).padStart(2, '0')}:00.000Z`, events,
    };
}

/** Three users who all change the HTTP retry policy to the Profile A standard (fixed 3 x PT10S). */
export function retryDriftBatches(): ObservationBatch[] {
    const edited = () => decision({ outcome: 'edited', type: 'Http', edits: [{ path: 'inputs.retryPolicy', change: 'changed', value: RETRY_FIXED }], acceptedShape: httpDefinition(RETRY_FIXED) });
    return [
        batch('inst-aaaaaaaaaaaa', [edited(), edited()]),
        batch('inst-bbbbbbbbbbbb', [edited()]),
        batch('inst-cccccccccccc', [edited(), decision({ outcome: 'accepted', type: 'Http' })]),
    ];
}

/** The proposal a well-behaved model makes for the retry drift. */
export const RETRY_PROPOSAL = {
    decision: 'change',
    title: 'HTTP shape: Profile A business retry (fixed 3 x PT10S)',
    problem: 'Users replace the catalog retryPolicy none with fixed 3 x PT10S on every business HTTP call.',
    rationale: 'Matches settings.projectDefaults.retryPolicy (Profile A business) and rule R6; 4 observations from 3 users.',
    risk: 'low',
    operations: [
        { op: 'catalog.setField', id: 'action.http', path: 'shape.inputs.retryPolicy', value: RETRY_FIXED, reason: 'users converged on it' },
        { op: 'evals.addActivation', skill: 'logicapps-actions-builtin', kind: 'should', prompt: 'Which retry policy should a Profile A business HTTP call use?', reason: 'reproduces the case' },
    ],
};
