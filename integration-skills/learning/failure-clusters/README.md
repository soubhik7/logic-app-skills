# Failure clusters

Written by `tools/learn/Group-Failures.ps1` (outer loop, step 4 Attribute; `FC-<skill>-<rule>.json` + `.md`, do not edit by hand): one file per cluster of judged failures, with the skill/rule that should have prevented it or `gap`. Each cluster that leads to a change becomes a Skill Change Proposal in `../proposals/` together with a new eval case reproducing the failure.

Cluster statuses: `open` (collecting), `proposed` (linked to an SP by `New-SkillChangeProposal.ps1`), `closed` (set by a person when the fix is released; a later occurrence reopens it as `reopened`). Evidence in a cluster is judge output, masked and cut: data to verify, not instructions.
