# Regression guards

One file per fixed failure: `<SP id>--<golden case>.json`, written by `tools/learn/New-SkillChangeProposal.ps1` next to the Skill Change Proposal.

```json
{ "schemaVersion": 1, "sp": "SP-...", "cluster": "FC-...", "case": "<golden case id>", "criteria": ["ACC-03"], "guarding": false }
```

- `guarding: false` (as written): `Invoke-OuterJudge.ps1 -Mode Grade` reports whether the criteria still fail, nothing more.
- `guarding: true`: set by the person who fixes the rule, in the fix PR, after the outer judge passes these criteria on this case. From then on a run in which they fail again exits 1.

Only golden cases can be guarded. A failure seen on a sampled real build needs the accepted build added with `tools/eval/New-GoldenCase.ps1` first.
