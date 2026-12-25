<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Authoring (HLD -> workflow-level design) - templates

## LLD-T-lld - LLD template (per workflow)

Target path: `docs/design/<wf>.md`

```markdown
# LLD: wf-<Source>to<Target>-<Entity>     (HLD-Cnn, REQ-...)
## 1. Purpose & trigger contract (queue/endpoint, message schema, user properties, who sends)
## 2. Flowchart (mermaid)
## 3. Variables (name, type, purpose)
## 4. Action plan
| # | REQ | Step | Action name | Type | runAfter | Input | Output | Retry | On failure |
## 5. Decisions (id, rule in business terms, expression, true, false)
## 6. Loops (collection, per-item scope, concurrency, partial-failure policy)
## 7. Error matrix (step, error, recoverable?, disposition, log marker, run status)
## 8. Logging fields (business key, markers, additionalProperties)
## 9. Configuration (app settings x5 envs, secrets, connections, queues, routing rows)
## 10. Mapping spec reference (docs/design/<wf>-mapping.md - see design-mapping-spec)
## 11. Test scenarios (T-ids tied to REQ-ids)
```
