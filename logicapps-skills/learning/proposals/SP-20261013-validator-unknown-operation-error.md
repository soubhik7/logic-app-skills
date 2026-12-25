# Skill Change Proposal SP-20261013-validator-unknown-operation-error

| Field | Value |
|---|---|
| Type | VALIDATOR |
| Status | READY-FOR-REVIEW |
| Raised by (agent/person) | Claude Code agent, central-repo assessment (`governance/ASSESSMENT-AND-ROADMAP.md`) |
| Project / task context | Central skills repo, validator regression suite (`tests/validator/cases/06-*`) |
| Skills version in use | 1.3.0 (unreleased; manifest tree `8ecf3e6a…`) |
| Affected skills / files | `logicapps-validate/scripts/validate-logicapp.ps1`, `logicapps-validate/assets/rules.json`, `governance-grounding/assets/rules.json` (grounding procedure s.2), `governance-grounding/assets/verified-registry.json` (`description`), `tests/validator/cases/06-*` |
| Affected projects / workflows | Every consumer project; any workflow that uses a ServiceProvider operation not in the registry |
| Required approver | `@your-org/skill-owners` (from `skills-ownership.json`) |
| Proposed version bump | minor (opt-in switch) now; major when strict becomes the default |

## 1. Problem / gap
`governance-grounding` s.3 puts `operationId`s first on the never-invent list, and s.2 says an unknown element must not be used. The validator enforces that for action and trigger **types** (ERROR) but only WARNs for an unknown ServiceProvider **operationId** (lines 128 and 194 of `validate-logicapp.ps1`). A workflow with an invented operation therefore exits 0, and an agent or developer reading only the exit code treats it as valid. Connector operations are the most common hallucinated token in generated workflows, so the strongest check is missing exactly where it matters most.
Coverage check: the registry description states the current behaviour ("validator ERRORS for action types, WARNS for operations"); no skill requires an unknown operation to fail the build; `quality-gates` Q2 only requires "0 errors".

## 2. Evidence (synthetic values only)
- Fixture `tests/validator/cases/06-warn-unverified-and-unknown-tiers`: a Service Bus action with `operationId: publishEventV9` (does not exist) gives
  `WARN [wf-orders-publish-event] UNKNOWN operation 'publishEventV9' (/serviceProviders/serviceBus) in 'Publish_Order_Event' - not in verified-registry.json` and `Logic App validation: 0 error(s), 3 warning(s)`, exit 0 (run 2026-10-13, `tools/eval/Test-ValidatorFixtures.ps1`).
- What was NOT verified: how many workflows in the reference repos use operations that are missing from the registry (that determines the migration cost below).

## 3. Proposed change
1. `validate-logicapp.ps1`: add `[switch]$StrictOperations`. When set, the `unknown` tier for trigger and action operations calls `Err` instead of `Warn`; `documentedUnverified` stays a WARN.
2. Consumer integrity pipelines and the orchestrator's Phase 4 command pass `-StrictOperations`; projects that are not ready can omit it until the next major version, recording that choice as a Design Brief deviation.
3. `governance-grounding` s.2 table, unknown row: "do not use; validator errors on unknown action types, and on unknown operations with `-StrictOperations` (default from 2.0.0)".
4. Registry `description`: same wording.
5. Fixtures: keep case 06 (default behaviour) and add case `08-fail-unknown-operation-strict` that expects `ERROR ... UNKNOWN operation 'publishEventV9'` (the harness needs a `validatorArgs` field in `case.json`).
6. Regenerate `skill.json` hashes, `index.json` and the manifest; add CHANGELOG and AUDIT-LOG entries.

## 4. Impact and compatibility
Opt-in, so nothing breaks in 1.x. Before making it the default (2.0.0), run the validator with the switch over the reference repos and raise REGISTRY-ADD proposals, with evidence, for every legitimate operation it reports.

## 5. Tests / validation examples
`powershell -NoProfile -File tools/eval/Test-ValidatorFixtures.ps1` must pass: case 06 still has 0 errors and 3 warnings, and case 08 has 1 error.

## 6. Risk / security
Strengthens a mandatory rule and weakens none. No new commands, no secrets, synthetic values only.

## 7. Reviewer decision (owners fill)
