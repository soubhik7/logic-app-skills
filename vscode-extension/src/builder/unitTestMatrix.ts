/**
 * The unit-test case matrix of a workflow (skill logicapps-unit-testing, UT-DT-matrix): one row per
 * Condition / Switch branch, loop, outbound action failure and Catch path, derived from the actual
 * workflow.json (UT-02). Pure: it reads the workflow and returns Markdown; it never touches the disk.
 */
import { walkActions, triggersOf, isObject, type WorkflowDoc } from './workflowModel';

export interface UnitTestCase {
    id: string;
    target: string;
    scenario: string;
    /** What the trigger and the mocked outbound actions return. */
    mocks: string;
    expected: string;
}

/** Actions that leave the workflow: every one is mocked (UT-03). */
const OUTBOUND = new Set(['http', 'httpwebhook', 'serviceprovider', 'apiconnection', 'apiconnectionwebhook', 'function', 'invokefunction', 'workflow']);
const CATCH = /catch/i;

export function deriveUnitTestCases(doc: WorkflowDoc): UnitTestCase[] {
    const triggers = Object.entries(triggersOf(doc.definition));
    const trigger = triggers[0]?.[0] ?? 'trigger';
    const rows: UnitTestCase[] = [];
    const add = (target: string, scenario: string, mocks: string, expected: string) => {
        rows.push({ id: `TC${String(rows.length + 1).padStart(2, '0')}`, target, scenario, mocks, expected });
    };

    const outbound: string[] = [];
    let catchScope: string | undefined;
    walkActions(doc.definition, (name, a, _cid, _sib, depth) => {
        const type = String(a.type ?? '').toLowerCase();
        if (OUTBOUND.has(type)) { outbound.push(name); }
        if (depth === 0 && type === 'scope' && CATCH.test(name)) { catchScope = name; }
    });

    add(trigger, 'Happy path', `Trigger ${trigger} returns a synthetic payload; every outbound action succeeds`, 'Workflow Succeeded; every action Succeeded');

    walkActions(doc.definition, (name, a) => {
        const type = String(a.type ?? '').toLowerCase();
        if (type === 'if') {
            add(name, 'Condition true', `Trigger payload that makes the ${name} expression true`, `${name} runs its True branch; the False branch is Skipped`);
            add(name, 'Condition false', `Trigger payload that makes the ${name} expression false`, `${name} runs its False branch; the True branch is Skipped`);
        } else if (type === 'switch') {
            const cases = isObject(a.cases) ? Object.keys(a.cases) : [];
            for (const c of cases) { add(name, `Switch case ${c}`, `Trigger payload that selects case ${c}`, `Only case ${c} runs`); }
            add(name, 'Switch default', `Trigger payload that matches no case of ${name}`, `The Default branch of ${name} runs`);
        } else if (type === 'foreach') {
            add(name, 'Loop over an empty array', `The array ${name} loops over is empty`, `${name} Succeeded with no iterations; the actions inside it are not run`);
        }
    });

    for (const name of outbound) {
        add(name, 'Outbound call fails', `${name} is mocked as Failed with a status code and an error body`,
            catchScope ? `${name} Failed; ${catchScope} runs; workflow status as the Catch scope decides` : `${name} Failed; no Catch scope — workflow Failed`);
    }
    if (!catchScope) { rows.push({ id: `TC${String(rows.length + 1).padStart(2, '0')}`, target: 'Catch', scenario: 'No Catch scope', mocks: '—', expected: 'Not covered: the workflow has no Catch scope (UT-02 — listed as uncovered)' }); }
    return rows;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** docs/test/<workflow>.unit-test-cases.md (UT-T-cases). */
export function unitTestCasesMarkdown(workflowName: string, doc: WorkflowDoc): string {
    const rows = deriveUnitTestCases(doc);
    return [
        `# Unit test cases — ${workflowName}`,
        '',
        'Derived from the workflow.json on the canvas. Review the matrix, add the scenarios it misses, then generate the tests',
        '(skill `logicapps-unit-testing`; VS Code “Create unit test” for the framework code). Test data is synthetic only.',
        '',
        '| Id | Target | Scenario | Mocks | Expected |',
        '|---|---|---|---|---|',
        ...rows.map(r => `| ${r.id} | ${cell(r.target)} | ${cell(r.scenario)} | ${cell(r.mocks)} | ${cell(r.expected)} |`),
        '',
    ].join('\n');
}
