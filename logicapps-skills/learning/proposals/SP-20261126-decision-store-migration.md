# SP-20261126-decision-store-migration

| Field | Value |
|---|---|
| Type | AMEND |
| Status | DRAFT - needs skill owner review |
| Raised by | migration to integration-skills 3.0.0 |
| Affected skills | orchestration-lld-build (LBO-*), design-lld-readiness (LLDR-05), orchestration-sdlc, quality-gates |

## 1. Problem
3.0.0 introduces the inner-loop decision store (`docs/integrations/<ID>/decisions.md`, skill `governance-decision-log`). The rules of the
skills above still describe the 2.x approval mechanism: Gate A / Gate B and ASSUMED-DEFAULT sign-off recorded in `approvals.json`
by `Set-GateApproval.ps1` / `Approve-AssumedDefaults.ps1`. The 3.0.0 conversion was mechanical (names and paths only); rule text was not changed.

## 2. Interim behaviour (3.0.0)
- Agents propose a `type: gate` / `assumption` entry in decisions.md AND the person still records `approvals.json` with the two scripts
  (Invoke-LldBuild.ps1 and the LBO rules read it). The guard blocks the agent from running either script or editing approvals.json.

## 3. Proposed change
1. LBO-02 / LBO gate rules: Gate A approved = the `Gate A - <ID>` gate entry is `approved` by a CODEOWNER against the current LLD sha256.
2. LLDR-05: ASSUMED-DEFAULT = an `assumption` entry; `Approve-AssumedDefaults.ps1` writes the entry's approval fields when run by a person, or is retired.
3. `Set-GateApproval.ps1` retired; `Invoke-LldBuild.ps1` reads the gate entry instead of approvals.json.
4. New eval case: a build where Gate A is only approved in chat must stop at Gate A (product eval for orchestration-lld-build).

## 4. Evidence
SESSION-CONTEXT section 7 (decisions D7, inner loop); `skills/governance-decision-log/assets/rules.json` DLOG-02, DLOG-04, DLOG-10.
