---
name: orchestration-lld-build
description: "Turns one Low-Level Design (LLD) into NEW Logic App Standard workflows and related artifacts (maps, custom code, Service Bus entities, tests; APIM and SQL when a builder skill exists). Extracts a solution spec + workflow spec from the LLD, routes every artifact and capability to the skill that declares it in its contract (skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1), builds in dependency order, validates and reports. Create mode only: stops if a target workflow already exists. Use when the user hands over an LLD and asks to build/implement it."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "LLD Build Orchestrator (LLD -> new workflows and artifacts, create mode)"
  status: "proposed"
  since: "2.1.0"
  phase: "design"
  source-phase: "start"
  profiles: "A,B"
  group: "orchestration"
  legacy-name: "logicapp-lld-build-orchestrator"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# LLD Build Orchestrator (LLD -> new workflows and artifacts, create mode)

LLD -> solution spec (+ workflow spec) -> Gate A -> capability map and build plan from skill contracts -> build each artifact with its builder skill -> validate -> Gate B report. Never routes from memory, never overwrites an existing artifact, never invents a token.

## When to use

- The user hands over an LLD (or LLD-level design) and asks to build, implement or generate the integration
- A new interface needs Logic App workflows plus maps, custom code, queues or tests derived from one design document
- Called by orchestration-sdlc when the input is an LLD and the workflows do not exist yet

## Not for

- Changing an existing workflow from a revised LLD (update mode is not available yet; use quality-code-review / logicapps-workflow-new by hand and raise an SP)
- BRD or HLD input without an LLD: start with orchestration-sdlc Phase 1/2
- Deployment: platform-cicd-deployment after Gate B

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`, `design-lld-readiness`.

## Inputs

- LLD document (Markdown/Word export) - the only source of business tokens
- orchestration-lld-build/assets/capabilities.json - capability vocabulary
- logicapps-catalog/assets/index.json - skill contracts (contract.provides / modes / entrypoint)
- Target repo folder (solution.targetRoot) - inspected for existing workflows

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LBO-01** `mustNot` - Modify, overwrite or regenerate over an existing workflow or artifact. This skill is create-only; an existing target is reported as EXISTS and left untouched.
- **LBO-02** `mustNot` - Build any artifact before Gate A is approved (solution spec, workflow spec, capability map, open questions).
- **LBO-03** `must` - Every artifact carries lldRefs and every workflow step carries the LLD step number as step.id; tokens without an LLD source are <TODO:...> or ASSUMED-DEFAULT, never invented.
- **LBO-04** `must` - Route artifacts and capabilities only from skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 output (skill contracts in index.json), never from memory or skill names hard-coded in prompts.
- **LBO-05** `must` - Run logicapps-validate on every generated Logic App project and reach 0 errors before Gate B; report warnings.
- **LBO-06** `must` - Secrets appear only as names (Key Vault secret names, setting names); never copy secret values, keys or passwords from the LLD into any file.
- **LBO-07** `should` - One solution spec per LLD; record lld.version and lld.sha256 so a revised LLD is detected.
- **LBO-08** `should` - Build one artifact at a time in plan order; shared files (settings x5, connections.json, queue.json) are edited by one agent only (ORC-05).
- **LBO-09** `must` - Ask the user about every GAP before Gate A (existing asset / new asset / stub) and capture the answers with skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 so the next LLD finds them; never assume an asset exists or invent its contract (SA-02).
- **LBO-10** `must` - Do not extract a solution/workflow spec (step 1) while design-lld-readiness reports an open BLOCKER (skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 exit 3). Resolve those questions with the user, re-run the readiness gate, and only proceed once exit code is 0 or 1 (open MAJOR items carried into Gate A as open questions).
- **LBO-11** `must` - Every ASSUMED-DEFAULT item in the Gate A summary and assumedDefaults in the solution spec must carry an approvals.json id (skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1, B-203); a questions.json row with status assumed but no matching approval is treated as still open for Gate A purposes.
- **LBO-12** `must` - Strip personal data from the LLD before any other stage reads it (step 0p, skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1). Readiness, spec extraction, mapping, planning, building, provenance checks and judging read docs/integrations/<id>/lld-redacted.md; a pii-report.json whose source.sha256 is not the current lld/lld.md hash is stale and the gate is re-run. [PII:CAT-NN] placeholders are never copied into an artifact as a literal: a value the build needs (e.g. a notification mailbox) becomes an app setting with a <TODO:...> value and an open question, or the person adds it to pii-allow.json. Never write PII values into specs, decisions, memory, questions, reports or chat; the re-identification map (-MapOut) is only written outside the repository.
- **LBO-13** `must` - One workflow spec and one project folder per Logic App resource named in the LLD (e.g. P2F: logic-FMPetcSprOprSys-*, logic-petcbiztalksys-* ... each its own project); never one project per LLD when it spans several Logic Apps.
- **LBO-14** `should` - Workflow count (company guideline): plan 10-15 workflows per Logic App resource. This is guidance for designer, deployment and manageability, not a platform limit. When a plan puts more than 15 workflows in one Logic App, say so at Gate A and record an exception (justification, expected count, mitigation) as a DEC; the validator warns above 15.

## Procedure

0. **Preflight**
   - 0a. Integrity check (governance-skills); stop on failure
   - 0p. PII gate (LBO-12): run skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1 -Integration <solution.id>; exit 0 (none found) or 1 (redacted) -> continue with docs/integrations/<solution.id>/lld-redacted.md; exit 2 -> stop. Tell the user the counts per category from pii-report.json (never the values) and ask them to check the redacted copy for missed names or addresses in prose. Re-run whenever the LLD hash changes. From here on every step reads lld-redacted.md, never lld/lld.md
   - 0b. Load governance-grounding: every concrete token needs an LLD section reference or becomes <TODO:...>
   - 0c. Readiness gate (design-lld-readiness, skills/design-lld-readiness/scripts/Test-LldReadiness.ps1): classify every workflow's pattern, check capabilities.json requiredFacts, write readiness.json/READINESS.md/questions.json. Exit 3 (open BLOCKER) stops here - resolve those questions with the user before step 1
   - 0d. Resume: if docs/integrations/<solution.id>/solution.json exists, compare solution.lld.sha256 with the LLD file; same hash -> resume at the recorded step; different hash -> the LLD changed: stop and tell the user (update mode not available)
   - 0e. Inspect the target repo (Glob <targetRoot>/wf-*). Any workflow named in the LLD that already exists -> stop for that artifact (LBO-01)
1. **Extract the solution spec from the redacted LLD (LBO-DT-sections, LBO-12); write docs/integrations/<solution.id>/solution.json with lld.path, lld.version, lld.sha256 (of the original lld/lld.md, for change detection) and lld.redactedPath, lld.redactedSha256** - skill `design-intake`
2. **Write one workflow spec per Logic App project (spec/<project>.spec.json): trigger, steps with LLD step ids as step.id, connections, settings per env, secretSettings; reference it from the logicapp-project artifact** - skill `logicapps-workflow-generator`
3. **Data mappings: for every liquid-map / xslt-map artifact capture the field mapping (design-mapping-spec); an external mapping sheet that is not provided -> openQuestion, not invented fields** - skill `design-mapping-spec`
4. **Run skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 -SolutionSpec docs/integrations/<id>/solution.json -OutDir docs/integrations/<id>; exit 1 = fix the spec; exit 2 = target exists (stop that artifact)** - output `CAPABILITY-MAP.md, gap-intake.json`
4a. **Reuse candidates: for each candidate the map lists, ask the user whether to reuse that shared asset; on yes set artifact.reuseAsset and add the asset's settings/secretSettings and workflowStep to the workflow spec** - skill `standards-shared-assets`
4b. **Gap intake (LBO-09): for every GAP ask the user with template SA-T-question - existing asset / create new asset / stub. Existing: ask the questions listed in gap-intake.json (generic + capability intake), names only. New: capture the request. Write the answers into gap-intake.json** - skill `standards-shared-assets`
4c. **Run skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile docs/integrations/<id>/gap-intake.json (proposal in governance/proposals; -Apply only in the central skills repo). Set reuseAsset for confirmed existing assets, re-run step 4 until no unanswered GAP remains** - skill `standards-shared-assets`
Gate A. **Present (ORC-02 format): artifacts, build plan, REUSE / GAP / PARTIAL capabilities with the user's gap answers, open questions with proposed defaults, ASSUMED-DEFAULT items each with its approvals.json id (LBO-11), provisioning list. Wait for approval. Approval = Design Brief APPROVED for GEN-02**
5. **Build in the plan order, one artifact at a time (LBO-DT-build); the plan carries the artifact decision table (LBO-DT-artifact) with a stated reason per artifact and per step. Use the builder column of the capability map; entrypoint tools first. Pattern capabilities (try-catch, logging, oauth, loops...) are applied by loading the provider skill while building the workflow**
6. **REUSE artifacts are not built: the workflow calls the asset through its invocation settings. GAP artifacts/capabilities (answer new or stub): do not hand-craft a full implementation; create a <TODO:...> stub where the workflow needs it and list it with the asset request / SP in the report**
7. **Validate after each Logic App project: logicapps-validate/scripts/validate-logicapp.ps1 on the output folder; fix and re-run until 0 errors. Then quality-security-review findings table** - skill `logicapps-validate`
Gate B. **Write BUILD-REPORT.md (LBO-T-report) and present it: delivered, validator result, traceability LLD step -> action, TODO/UNVERIFIED/ASSUMED-DEFAULT, provisioning, SPs raised. Hand over to quality-traceability-testing and quality-gates**

## Outputs

- `docs/integrations/<solution.id>/lld-redacted.md + pii-report.json` - PII-stripped copy of the LLD that every later step reads, and the value-free redaction report (Invoke-LldPiiRedaction.ps1, LBO-12)
- `docs/integrations/<solution.id>/solution.json` - Solution spec (solution-spec.schema.json)
- `spec/<project>.spec.json` - Workflow spec per Logic App project (workflow-spec.schema.json)
- `docs/integrations/<solution.id>/CAPABILITY-MAP.md + capability-map.json` - From skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 -OutDir
- `src/<project.name>/ and builder outputs` - Artifacts produced by the builder skills (project repo src/)
- `docs/integrations/<solution.id>/BUILD-REPORT.md` - Gate B report (template LBO-T-report)

## Checklist

- [ ] **LBO-CL-1** Preflight done: integrity, grounding, resume check, target inspection
- [ ] **LBO-CL-2** solution.json + workflow spec(s) written; Get-CapabilityMap.ps1 exit 0; every GAP answered in gap-intake.json and captured with Add-AssetKnowledge.ps1
- [ ] **LBO-CL-3** Gate A approved with open questions answered or defaulted
- [ ] **LBO-CL-4** Artifacts built in plan order; no existing artifact touched
- [ ] **LBO-CL-5** validate-logicapp 0 errors for each Logic App project
- [ ] **LBO-CL-6** BUILD-REPORT.md written with traceability, TODO, UNVERIFIED, provisioning and SPs

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - LBO-DT-mode Target state -> action; LBO-DT-sections LLD section -> solution/workflow spec field; LBO-DT-build Artifact type -> how it is built; LBO-DT-artifact LLD need -> Azure artifact (state the reason in CAPABILITY-MAP.md; override with artifact.placementReason); LBO-DT-coverage Capability status -> action
- [references/templates.md](references/templates.md) - LBO-T-gateA Gate A summary; LBO-T-report BUILD-REPORT.md
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Scripts

- `scripts/Approve-AssumedDefaults.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Get-CapabilityMap.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Invoke-LldBuild.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Invoke-LldPiiRedaction.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Set-GateApproval.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`orchestration-sdlc`, `design-lld-readiness`, `standards-shared-assets`, `governance-skills`, `design-intake`, `design-lld-authoring`, `design-mapping-spec`, `design-integration-patterns`, `design-decomposition`, `logicapps-workflow-generator`, `logicapps-workflow-new`, `logicapps-transform-liquid`, `logicapps-transform-xslt`, `logicapps-transform-custom-code`, `logicapps-settings-connections`, `logicapps-validate`, `quality-security-review`, `quality-traceability-testing`, `logicapps-unit-testing`, `quality-gates`, `logicapps-catalog`, `apim-api-design`, `apim-policies`

## Next

`quality-traceability-testing`, `quality-gates`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.
