<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skill Learning (designer export / new connector → catalog) - decision tables

## LRN-DT-target - Export shape -> catalog file + id scheme

| exportShape | catalogFile | idScheme |
|---|---|---|
| type=ServiceProvider with serviceProviderConfiguration (trigger) | triggers.json | trigger.<connector>.<operationId> |
| type=ServiceProvider with serviceProviderConfiguration (action) | connectors.json | op.<connector>.<operationId> |
| serviceProviderConnections entry in connections.json | connectors.json | connection.<connectionKey> |
| type=ApiConnection (managed) | connectors.json | op.managed.<connector>.<operationId> |
| built-in type (Compose, Http, Foreach, ...) not in actions.json | actions.json | action.<camelCaseType> |
| reusable multi-action block (pattern) | patterns.json | pattern.<name> |
