/**
 * The unit-test case matrix of a pipeline (skill adf-unit-testing, UT-DT-matrix): one row per
 * IfCondition / Switch branch, loop, outbound activity failure and failure-handler path, derived from the actual
 * pipeline (UT-02). Pure: it reads the workflow and returns Markdown; it never touches the disk.
 */
import { walkActions, triggersOf, isObject, catchScopes, type WorkflowDoc } from './workflowModel';

export interface UnitTestCase {
    id: string;
    target: string;
    scenario: string;
    /** What the trigger and the mocked outbound actions return. */
    mocks: string;
    expected: string;
}

/** Activities that leave the pipeline: every one is mocked (UT-03). */
const OUTBOUND = new Set(['copy', 'lookup', 'webactivity', 'webhook', 'azurefunctionactivity', 'executepipeline', 'sqlserverstoredprocedure', 'script', 'executedataflow', 'getmetadata', 'delete', 'databricksnotebook', 'synapsenotebook']);

export function deriveUnitTestCases(doc: WorkflowDoc): UnitTestCase[] {
    const triggers = Object.entries(triggersOf(doc.definition));
    const trigger = triggers[0]?.[0] ?? 'trigger';
    const rows: UnitTestCase[] = [];
    const add = (target: string, scenario: string, mocks: string, expected: string) => {
        rows.push({ id: `TC${String(rows.length + 1).padStart(2, '0')}`, target, scenario, mocks, expected });
    };

    const outbound: string[] = [];
    const catchScope: string | undefined = catchScopes(doc.definition)[0];
    walkActions(doc.definition, (name, a) => {
        const type = String(a.type ?? '').toLowerCase();
        if (OUTBOUND.has(type)) { outbound.push(name); }
    });

    add(trigger, 'Happy path', `Trigger ${trigger} starts the run with synthetic parameters; every outbound activity succeeds`, 'Pipeline Succeeded; every activity Succeeded');

    walkActions(doc.definition, (name, a) => {
        const type = String(a.type ?? '').toLowerCase();
        if (type === 'ifcondition') {
            add(name, 'Condition true', `Parameters that make the ${name} expression true`, `${name} runs its True activities; the False activities are not run`);
            add(name, 'Condition false', `Parameters that make the ${name} expression false`, `${name} runs its False activities; the True activities are not run`);
        } else if (type === 'switch') {
            const cases = isObject(a.cases) ? Object.keys(a.cases) : [];
            for (const c of cases) { add(name, `Switch case ${c}`, `Parameters that select case ${c}`, `Only case ${c} runs`); }
            add(name, 'Switch default', `Parameters that match no case of ${name}`, `The Default branch of ${name} runs`);
        } else if (type === 'foreach') {
            add(name, 'Loop over an empty array', `The array ${name} loops over is empty`, `${name} Succeeded with no iterations; the activities inside it are not run`);
        }
    });

    for (const name of outbound) {
        add(name, 'Outbound call fails', `${name} is mocked as Failed with an error code and message`,
            catchScope ? `${name} Failed; ${catchScope} runs; pipeline status as the failure handler decides` : `${name} Failed; no failure handler — pipeline Failed`);
    }
    if (!catchScope) { rows.push({ id: `TC${String(rows.length + 1).padStart(2, '0')}`, target: 'Failure handler', scenario: 'No failure handler', mocks: '—', expected: 'Not covered: the pipeline has no activity that runs on failure (UT-02 — listed as uncovered)' }); }
    return rows;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** docs/test/<pipeline>.unit-test-cases.md (UT-T-cases). */
export function unitTestCasesMarkdown(workflowName: string, doc: WorkflowDoc): string {
    const rows = deriveUnitTestCases(doc);
    return [
        `# Unit test cases — ${workflowName}`,
        '',
        'Derived from the pipeline on the canvas. Review the matrix, add the scenarios it misses, then generate the tests',
        '(skill `adf-unit-testing`). Test data is synthetic only.',
        '',
        '| Id | Target | Scenario | Mocks | Expected |',
        '|---|---|---|---|---|',
        ...rows.map(r => `| ${r.id} | ${cell(r.target)} | ${cell(r.scenario)} | ${cell(r.mocks)} | ${cell(r.expected)} |`),
        '',
    ].join('\n');
}
