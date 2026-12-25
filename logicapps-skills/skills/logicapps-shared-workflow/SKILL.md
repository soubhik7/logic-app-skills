---
name: logicapps-shared-workflow
description: "Turn behaviour that several workflows need (token fetch, lookup, notification, common logging wrapper) into one shared child workflow with an explicit, typed contract (request schema, response body, status codes), register it in standards-shared-assets so later LLDs are offered it for reuse, and replace inline copies in the callers with a caller step (Http action to an app-setting URL when the caller is synchronous and the child logs, else the Workflow action - DEC-11). The contract (inputs, outputs, error behaviour, secure data) comes from design-decomposition. Use when the artifact decision table selects a shared workflow or when the same steps appear in two or more workflows. Create mode only."
metadata:
  title: "Shared child workflow artifact (build once, register, call from many)"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-shared-workflow"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Shared child workflow artifact (build once, register, call from many)

Decomposition contract -> child workflow (Request trigger, typed schema, Try/Catch, Response) -> asset registry entry (proposal) -> caller steps replaced by a call to the child (Http to an app-setting URL or Workflow action, DEC-11) -> validate. Reuse is offered by the capability map once the asset is approved.

## When to use

- A solution spec contains an artifact of type shared-workflow
- design-decomposition identified a reusable child workflow
- The same steps (lookup, token, notify) are about to be copied into a second workflow

## Not for

- An existing shared workflow: call it (standards-shared-assets reuseAsset), do not rebuild
- Splitting one large workflow for size/readability only: design-decomposition
- Code the workflow expressions cannot express: logicapps-transform-custom-code or functions-app

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`, `design-decomposition`.

## Inputs

- Decomposition output: child workflow purpose, inputs, outputs, error behaviour, secure inputs/outputs
- The calling workflow specs (which steps become the call to the child, and whether each caller is synchronous - DEC-11)
- standards-shared-assets/assets/assets.json (reuse check first)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **SW-01** `mustNot` - Build a shared workflow that standards-shared-assets already provides; reuse it.
- **SW-02** `must` - The contract is explicit and typed (request schema, response body, status codes); callers pass only contract fields.
- **SW-03** `must` - Secrets, tokens and personal data crossing the boundary use secure inputs/outputs (runtimeConfiguration.secureData) on both sides.
- **SW-04** `must` - Child workflows follow the standard Try/Catch and return a Response on every path so a caller never hangs.
- **SW-05** `must` - Register the workflow as a shared asset proposal (names only); do not mark it approved yourself.
- **SW-06** `should` - Keep one responsibility per shared workflow; a version change that breaks the contract creates a new workflow name, not an edit.
- **SW-07** `must` - Callers invoke the shared child as design-decomposition DEC-11 decides: a synchronous caller whose child logs uses an Http action to the child's trigger URL from an app setting (signature placeholder ##replace-signature##, CFG-14) and the child answers early with its Response; the Workflow action only when the caller needs full end-to-end completion. Register the URL setting name with the asset, never the URL itself.

## Procedure

1. **Reuse check: look in standards-shared-assets for an approved/proposed asset that provides the behaviour. Found = stop and set reuseAsset in the solution spec (SW-01).**
2. **Take the contract from design-decomposition: input fields, output fields, error behaviour (return an error body or fail), secure data. Missing = open question.**
3. **Write the child workflow spec (workflow-spec.schema.json): trigger request with the typed schema, steps, Try/Catch with a Response on both paths. Generate with skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 and validate.**
4. **Replace the inline steps in each caller spec by a kind workflow step (inputs.workflowId = child folder name, body = the contract inputs). The validator checks the child folder exists.**
5. **Register: write a gap-intake entry (choice new/existing, invocation type workflow) and run skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 so a proposal exists; status stays proposed until an owner approves it.**
6. **Report: contract, callers updated, proposal id, UNVERIFIED items.**

## Outputs

- `<project>/wf-<Name>/workflow.json` - Child workflow: Request trigger with typed schema, Try/Catch, Response on both paths
- `Workflow spec step` - kind workflow step in each caller with inputs.workflowId = the child folder name
- `learning/proposals/SP-<date>-asset-<solution>.json` - Registry proposal (skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1) so the next LLD is offered this workflow

## Contract (capability routing)

- Provides: `artifact:shared-workflow`
- Modes: create
- Produces: `<project>/wf-<Name>/workflow.json`, `learning/proposals/SP-<date>-asset-<solution>.json`

## Checklist

- [ ] **SW-CL-1** Reuse check done; nothing duplicated
- [ ] **SW-CL-2** Contract typed and documented
- [ ] **SW-CL-3** Secure data applied on both sides where needed
- [ ] **SW-CL-4** Response on every path; validator clean
- [ ] **SW-CL-5** Callers use the call style DEC-11 selects (Http + app-setting URL, or Workflow action); asset proposal written

## References

Open only the file you need:

- [references/templates.md](references/templates.md) - SW-T-callstep Caller step; SW-T-contract Contract record
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`design-decomposition`, `standards-shared-assets`, `logicapps-workflow-generator`, `logicapps-oauth-token-caching`, `logicapps-error-handling`, `orchestration-lld-build`, `logicapps-validate`

## Next

`logicapps-validate`, `standards-shared-assets`

Machine-readable rules: `assets/rules.json`.
