# pipelines/scripts

Copy `tools/sync/Sync-Skills.ps1` from the central integration-skills release tag here (byte-identical: the skills-integrity check compares it). Then:

```
pwsh -NoProfile -File pipelines/scripts/Sync-Skills.ps1 -Source https://github.com/your-org/integration-skills.git -Ref vX.Y.Z -ExpectedTreeHash <hash from the release> -RequireSignedTag
```

Commit `.github/` and `.github/.skills-lock.json` in one PR.
