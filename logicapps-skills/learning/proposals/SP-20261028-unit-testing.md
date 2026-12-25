# Skill Change Proposal SP-20261028-unit-testing

| Field | Value |
|---|---|
| Type | NEW-SKILL |
| Status | DRAFT-UNVERIFIED |
| Raised by | Claude Code agent, at the request of the skills maintainer |
| Affected skills / files | new `logicapps-unit-testing/assets/rules.json`; `capabilities.json`, `solution-spec.schema.json`, `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1`, `tools/governance/Test-SkillsSecurity.ps1`, `skills-ownership.json`, orchestrator build table |
| Required approver | `@your-org/skill-owners` |
| Proposed version bump | none beyond 2.1.0 (unreleased) |

## 1. Problem / gap
Only SpecFlow integration tests (`quality-traceability-testing`) exist; they need deployed Azure resources. No skill produces offline unit tests or a test-case list for workflows and maps.

## 2. Evidence
Gap confirmed by search: no skill declares `artifact:unit-tests`. NOT verified: the Logic Apps Standard unit-test framework API (class and package names) in this repo; the skill marks them UNVERIFIED (UT-07) and tells the agent to align with a VS Code generated sample.

## 3. Proposed change
New skill with matrix UT-DT-matrix, templates (csproj, workflow test, XSLT test, Liquid test), rules UT-01..UT-10, new capability `artifact:unit-tests`.

## 4. Impact
Not breaking. Promote to `approved` only after the skeleton is reconciled with a generated sample.
