# Decisions - <ID>

Inner-loop decision store (skill governance-decision-log). The agent appends `status: proposed` entries with Add-DecisionEntry.ps1.
A person approves by setting `status: approved`, `approved-by: @handle` and `approved-on: yyyy-mm-dd` (in this file or in the PR).
Chat approval does not count. Never edit or delete an entry: supersede it. Template: integration-skills `templates/decision-entry.md`.
