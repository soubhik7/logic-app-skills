<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Build Orchestrator (LLD -> new workflows and artifacts, create mode) - templates

## LBO-T-gateA - Gate A summary

```text
LLD: <path> v<version>  Solution: <id>  Profile: <A|B>  Mode: create
Artifacts (<n>): <id - type - name>  (build order from CAPABILITY-MAP.md)
Capabilities: <n> COVERED / <n> PARTIAL / <n> GAP  -> GAP answers: <capability: existing asset id / new asset request / stub>
Reused shared assets: <artifact -> asset id (status)>
Existing targets (blocked): <list or none>
Open questions (answer or accept default): Q1 ... (default: ...)
ASSUMED-DEFAULT (signed off, approvals.json): <question id - value - approver> or none
Provisioning: <secrets, queues, RBAC, folders>
Approve to build?
```

## LBO-T-report - BUILD-REPORT.md

```markdown
# Build report - <solution.id> <name>
LLD: <path> v<version> (sha256 <hash>)  Skills: v<version>  Mode: create
## Delivered
| Artifact | Type | Builder | Output path | Validator |
## Traceability
| LLD step | Workflow | Action name | Status (OK / TODO / GAP) |
## TODO placeholders
## UNVERIFIED (PARTIAL/GAP capabilities, documentedUnverified catalog shapes)
## ASSUMED-DEFAULT
## You must provision
## Skill proposals raised
## Not done: deployment, runtime test in Azure, update of existing artifacts
```
