<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Authoring (HLD -> workflow-level design) - examples

## LLD-EX-mermaid - Flowchart (Profile A queue -> SFTP)

Source: skill:design-lld-authoring

```mermaid
flowchart TD
  T[/Trigger: SB queue sbq-...-entity/] --> V{Mandatory fields present?}
  V -- no --> E1[Complete msg + Logger Error + Terminate 400]
  V -- yes --> R[HTTP: Smart Router]
  R --> X[Xslt: map to partner XML]
  X --> D[SFTP upload]
  D --> C[Complete msg]
  C --> L[Logger Delivered]
  D -. 5xx/timeout .-> DL[Dead-letter + Logger Error]
```
