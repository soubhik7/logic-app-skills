<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Requirements Analysis (BRD -> requirements catalogue) - templates

## RQA-T-catalogue - Requirements catalogue

Target path: `docs/requirements/<feature>.md`

```markdown
# Requirements: <feature>
Status: DRAFT | CONFIRMED by <name> on <date>
Sources: ...
## 1. Context & goal
## 2. Scope (in / out)
## 3. Functional requirements
| ID | Requirement (shall ...) | Priority (MoSCoW) | Source | Acceptance criterion (Given/When/Then) |
|---|---|---|---|---|
| REQ-001 | The system shall ... | Must | BRD s3.2 | Given ... When ... Then ... |
## 4. Non-functional requirements
| ID | Category (volume, latency, availability, security, audit, retention, RPO/RTO) | Target | Measure |
|---|---|---|---|
| NFR-001 | Throughput | 5k msgs/day, peak 200/min | load test |
## 5. Data entities & sample payloads (paths)
## 6. Assumptions (A1..)  ASSUMED-DEFAULT vs CONFIRMED
## 7. Risks & dependencies (other teams, certificates, firewall, partner onboarding)
## 8. Open questions (must be empty or accepted before G1)
```
