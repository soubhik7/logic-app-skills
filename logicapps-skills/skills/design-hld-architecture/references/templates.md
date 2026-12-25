<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# HLD / Architecture - templates

## HLDA-T-hld - HLD template

Target path: `docs/architecture/<feature>-hld.md`

```markdown
# HLD: <feature>
Status: DRAFT | APPROVED by <name> <date>   Requirements: docs/requirements/<feature>.md
## 1. Context (mermaid C4-style: systems, protocols, direction, auth)
## 2. Solution overview (what is built, what is reused)
## 3. Components
| ID | Component | Responsibility | New/Reuse | Covers REQ |
|---|---|---|---|---|
| HLD-C01 | wf-<Src>to<Tgt>-<Entity> | ... | New | REQ-001,002 |
## 4. Integration style per hop (hop, pattern, protocol, sync/async, delivery guarantee)
## 5. Sequence diagram (happy + main failure)
## 6. Data & contracts (canonical model? payload owners, schema versions)
## 7. NFR mapping (NFR id -> design decision -> how verified)
## 8. Security (identity, secrets, network, PII) - see quality-security-review
## 9. Environment & deployment topology (Dev/QA/Stage/Prod/DR, resource names from manifest.yml)
## 10. Operations (logging, alerts, reprocessing)
## 11. Risks, constraints, dependencies
## 12. ADR index
```
