<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Documentation - templates

## DOC-T-readme - README flow section

```markdown
### wf-<Source>to<Target>-<Entity>
**Purpose**: one sentence.  **Trigger**: queue/endpoint (setting name), volume, SLA.
**Flow**
1. Receive message ...  2. Validate ...  3. Enrich/route ...  4. Transform (map name) ...  5. Deliver ...  6. Complete / dead-letter / respond ...
**Message requirements**: mandatory fields, user properties, format, max size.
**Logging**: markers, business key, correlation id, additionalProperties.
**Routing / configuration**: app settings (name - purpose), queues, routing rows, connections, secrets (names only).
**Error handling**: table recoverable / non-recoverable -> disposition -> run status.
**Operations**: alerts, DLQ owner, reprocess steps (link to runbook). **Tests**: feature file + scenarios.
```

## DOC-T-release - Release notes

```text
Release <tag> (<date>)  Work items: <ids>
New / changed workflows: ...   Config: new settings (all envs), queues, routing, secrets, RBAC, connections
Breaking changes / migration steps: ...   Known issues: ...   Rollback: ...   Verified: validator, tests (built/run)
```
