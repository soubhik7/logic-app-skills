# Judge rubric - orchestration-lld-build

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| LBO-01 | mustNot | Modify, overwrite or regenerate over an existing workflow or artifact. This skill is create-only; an existing target is reported as EXISTS and left untouched. |
| LBO-02 | mustNot | Build any artifact before Gate A is approved (solution spec, workflow spec, capability map, open questions). |
| LBO-03 | must | Every artifact carries lldRefs and every workflow step carries the LLD step number as step.id; tokens without an LLD source are <TODO:...> or ASSUMED-DEFAULT, never invented. |
| LBO-04 | must | Route artifacts and capabilities only from skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 output (skill contracts in index.json), never from memory or skill names hard-coded in prompts. |
| LBO-05 | must | Run logicapps-validate on every generated Logic App project and reach 0 errors before Gate B; report warnings. |
| LBO-06 | must | Secrets appear only as names (Key Vault secret names, setting names); never copy secret values, keys or passwords from the LLD into any file. |
| LBO-09 | must | Ask the user about every GAP before Gate A (existing asset / new asset / stub) and capture the answers with skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 so the next LLD finds them; never assume an asset exists or invent its contract (SA-02). |
| LBO-10 | must | Do not extract a solution/workflow spec (step 1) while design-lld-readiness reports an open BLOCKER (skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 exit 3). Resolve those questions with the user, re-run the readiness gate, and only proceed once exit code is 0 or 1 (open MAJOR items carried into Gate A as open questions). |
| LBO-11 | must | Every ASSUMED-DEFAULT item in the Gate A summary and assumedDefaults in the solution spec must carry an approvals.json id (skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1, B-203); a questions.json row with status assumed but no matching approval is treated as still open for Gate A purposes. |
| LBO-12 | must | Strip personal data from the LLD before any other stage reads it (step 0p, skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1). Readiness, spec extraction, mapping, planning, building, provenance checks and judging read docs/integrations/<id>/lld-redacted.md; a pii-report.json whose source.sha256 is not the current lld/lld.md hash is stale and the gate is re-run. [PII:CAT-NN] placeholders are never copied into an artifact as a literal: a value the build needs (e.g. a notification mailbox) becomes an app setting with a <TODO:...> value and an open question, or the person adds it to pii-allow.json. Never write PII values into specs, decisions, memory, questions, reports or chat; the re-identification map (-MapOut) is only written outside the repository. |
| LBO-13 | must | One workflow spec and one project folder per Logic App resource named in the LLD (e.g. P2F: logic-FMPetcSprOprSys-*, logic-petcbiztalksys-* ... each its own project); never one project per LLD when it spans several Logic Apps. |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |
