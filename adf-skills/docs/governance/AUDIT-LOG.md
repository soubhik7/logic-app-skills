# Skills audit log (append-only)

Every create / modify / approve / publish / deprecate / rollback of a governed skill gets one row, added **in the same PR** that makes the change (the owner who merges confirms it). Git history, PR records and protected tags are the primary audit trail; this file is the human-readable index. Never edit or delete existing rows - corrections are new rows.

Event values: CREATE, MODIFY, APPROVE, PUBLISH, DEPRECATE, ROLLBACK, CONFLICT-RAISED, CONFLICT-RESOLVED, SECURITY-INCIDENT.

| Date (UTC) | Version | Event | Skill(s) / file(s) | SP / PR | Approved by (group) | Notes |
|---|---|---|---|---|---|---|
| (initial) | 1.0.0 | CREATE | all 32 skills, adf-catalog (catalog/*.json, index.json), governance-grounding/verified-registry.json | initial import | pending review | first ADF pack; status `proposed` until the owners approve; catalog evidence is documentation-based (no verifiedInRepo entries yet) |
| 2026-12-28 | unreleased | MODIFY | adf-catalog (activities, configuration, connections, datasets, patterns, standards), governance-grounding/verified-registry.json, adf-incremental-load, adf-linked-services, adf-validate, standards-project; evals/golden/ADF-GC-002, ADF-GC-003 | not yet raised | pending review | shapes learned from the export of a deployed solution, names and values synthetic; 7 activity types, 3 linked service types and 2 dataset types set to verifiedInRepo; ADF-GC-003 is unreviewed |
