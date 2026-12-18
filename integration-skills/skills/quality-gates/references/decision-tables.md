<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Workflow Quality Gates (evidence-based completion) - decision tables

## QG-DT-status - Status values (exactly one per gate)

| status | useWhen |
|---|---|
| Passed | The check was actually performed in this session and the evidence is cited |
| Failed | The check was performed and found a defect - list the defect and fix or owner |
| Blocked | The check could not be performed (no Azure access, no designer export, missing input, tool not runnable, execution policy) - state what is needed |
| Not Applicable | The gate does not apply - state why |

## QG-DT-gates - The gates

| gate | name | check | evidence | skill |
|---|---|---|---|---|
| Q1 | Business requirements & acceptance criteria | Every REQ/NFR maps to an action and a test; acceptance criteria met | traceability table: 0 MISSING | quality-traceability-testing |
| Q2 | Workflow structure & supported capabilities | Valid runAfter graph; only registry-known action/trigger types and operations | validate-logicapp.ps1 output: 0 errors; evidence register | logicapps-validate, governance-grounding |
| Q3 | Input/output schemas & data mapping | Trigger/Parse JSON schemas present; mapping spec covers every target field; sample in/out compared | mapping spec, sample files, map test output | design-mapping-spec, logicapps-transforms |
| Q4 | Authentication, authorization, secrets | Managed identity / Key Vault refs; no secrets in files; least-privilege RBAC listed | security review table, secret scan result | quality-security-review, logicapps-settings-connections |
| Q5 | Retry, timeout, exception handling, recovery | Try/Catch scopes; retry policy on Http; timeouts; DLQ vs complete decided | workflow.json action names + validator warnings | logicapps-error-handling |
| Q6 | Idempotency & duplicate handling | Duplicate source message produces no double side effect, or N/A justified | design note + test case id | design-integration-patterns |
| Q7 | Logging, correlation, monitoring, alerting | Correlation id propagated; start/success/failure logs; alert rule defined | log action names, alert definition | standards-logging, platform-monitoring-operations |
| Q8 | Unit & integration tests | Tests written and RUN; results recorded (written-but-not-run = Blocked) | test run output | quality-traceability-testing |
| Q9 | Environment config & deployment readiness | Every app setting in all environment files; pipeline/manifest changes; provisioning list | settings parity (validator), release checklist | platform-cicd-deployment |
| Q10 | Security, maintainability, documentation | No open High findings; code review done; README/runbook match behaviour | review report, doc diff | quality-code-review, quality-documentation |
| Q11 | Compliance with central skills | Integrity check OK at pinned version; no local skill edits; deviations listed with Design Brief approval; SPs raised for gaps | Test-SkillsIntegrity.ps1 output, .skills-lock.json version, SP ids | governance-skills |
