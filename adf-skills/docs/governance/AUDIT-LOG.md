# Skills audit log (append-only)

Every create / modify / approve / publish / deprecate / rollback of a governed skill gets one row, added **in the same PR** that makes the change (the owner who merges confirms it). Git history, PR records and protected tags are the primary audit trail; this file is the human-readable index. Never edit or delete existing rows - corrections are new rows.

Event values: CREATE, MODIFY, APPROVE, PUBLISH, DEPRECATE, ROLLBACK, CONFLICT-RAISED, CONFLICT-RESOLVED, SECURITY-INCIDENT.

| Date (UTC) | Version | Event | Skill(s) / file(s) | SP / PR | Approved by (group) | Notes |
|---|---|---|---|---|---|---|
| (initial) | 1.0.0 | CREATE | all 32 skills, adf-catalog (catalog/*.json, index.json), governance-grounding/verified-registry.json | initial import | pending review | first ADF pack; status `proposed` until the owners approve; catalog evidence is documentation-based (no verifiedInRepo entries yet) |
