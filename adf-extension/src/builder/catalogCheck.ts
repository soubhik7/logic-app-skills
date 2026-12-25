/**
 * Workflow-level checks against the skills catalog, beside the validator port (validate.ts):
 *  - each trigger / action against the catalog entry it was built from (operation identity,
 *    allowed values, required parameters, values copied from a reference project's sample);
 *  - expressions that name an action or variable the workflow does not have (Azure Data Factory rejects
 *    the workflow on save);
 *  - expressions that read an action not on their runAfter path (REF-ORDER, a warning).
 * Every finding is a warning, except a missing action reference (an error Azure Data Factory raises too).
 * Pure logic (no vscode import).
 */
import type { SkillsLibrary } from '../skills/skillsLibrary';
import type { Issue } from './validate';
import { type WorkflowDoc, isObject, triggersOf, walkActions, clone } from './workflowModel';
import { checkAgainstEntry, entryForNode, missingReferences, outOfOrderReferences } from './assemble';

/**
 * `steps`: accepted steps by node name → their catalog id (the entry they were built from).
 * Nodes without one are matched to a catalog entry by type and operation when exactly one fits.
 */
export function catalogIssues(lib: SkillsLibrary | undefined, doc: WorkflowDoc, steps: Record<string, string | undefined> = {}): Issue[] {
    const issues: Issue[] = [];
    const def = doc.definition;
    if (lib) {
        const check = (name: string, kind: 'trigger' | 'action', node: Record<string, unknown>) => {
            const id = steps[name] && lib.getEntry(steps[name]!) ? steps[name]! : entryForNode(lib, kind, node as never);
            if (!id) { return; }
            for (const f of checkAgainstEntry(lib, id, node as never)) {
                issues.push({ severity: f.severity, message: `'${name}': ${f.message}`, target: name, rule: f.rule });
            }
        };
        for (const [n, t] of Object.entries(triggersOf(clone(def)))) { if (isObject(t)) { check(n, 'trigger', t); } }
        walkActions(def, (n, a) => check(n, 'action', a));
    }
    for (const r of missingReferences(def).slice(0, 25)) {
        issues.push(r.what === 'action'
            ? { severity: 'error', message: `'${r.from}' refers to action '${r.name}', which is not in the workflow — Azure Data Factory rejects it on save`, target: r.from, rule: 'REF-ACTION' }
            : { severity: 'warning', message: `'${r.from}' reads variable '${r.name}', which no Initialize variable action creates`, target: r.from, rule: 'REF-VARIABLE' });
    }
    for (const r of outOfOrderReferences(def).slice(0, 25)) {
        issues.push({ severity: 'warning', message: `'${r.from}' reads '${r.name}', which is not on its runAfter path (it runs later or on a parallel branch) — its result may not be there yet`, target: r.from, rule: 'REF-ORDER' });
    }
    return issues;
}
