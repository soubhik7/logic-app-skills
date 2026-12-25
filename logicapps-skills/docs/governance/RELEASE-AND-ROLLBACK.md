# Release, distribution and rollback (skill owners)

## Release (owners only)
1. Proposal PR from `proposal/*` merged to `main` after required reviews + green `skills-central-ci` (lint, security scan + self-test, manifest, integrity).
2. In the merge PR: `VERSION` bumped (semver per `CHANGELOG.md`), `CHANGELOG.md` entry, `skills-ownership.json` status updated (`proposed` -> `approved`), row in `governance/AUDIT-LOG.md`, `tools/build/New-SkillsManifest.ps1` re-run.
3. Create a **signed** annotated tag: `git tag -s vX.Y.Z -m "skills vX.Y.Z tree <treeHash>"` and push it. Tag rules allow only Skill Owners to create `v*` tags; tags are never moved or deleted.
4. CI tag build verifies the signature and that the tag equals `VERSION`.
5. Publish the release note with the **treeHash** from `skills-manifest.json` - projects pass it to `Sync-Skills.ps1 -ExpectedTreeHash`.

## Distribution (project teams)
`Sync-Skills.ps1 -Source <central> -Ref vX.Y.Z -Dest .github/skills -ExpectedTreeHash <hash> -RequireSignedTag` on a branch -> PR -> Skill Owners approve -> merge. Required project check `skills-integrity` re-verifies against the central tag.

## Rollback
Two cases, neither rewrites history:
- **One project** has a problem with a new version: re-run `Sync-Skills.ps1` with the previous tag in a PR (pin downgrade). Record in the project PR why.
- **A release is defective** for everyone: owners revert the offending commits on `main` via a normal reviewed PR, release a new **patch** version (e.g. v1.1.1 reverting v1.1.0), add `ROLLBACK` to the audit log and announce it. The defective tag stays (immutable) but is marked "do not use" in `CHANGELOG.md`; `skills-ownership.json` marks affected skills `deprecated` if removed.
- **Security incident** (integrity failure, malicious content found): stop distribution announcement, open a `SECURITY-INCIDENT` audit row, revert as above, rotate any exposed secret, review who merged and why the gates passed; add a fixture to `Test-SkillsSecurity.ps1 -SelfTest` that would have caught it.

## Monitoring (Monitor -> Improve)
- Quarterly: review `documentedUnverified` registry entries, open SPs older than 30 days, `proposed` skills not yet approved.
- Per release: list consumer repos still pinned to versions older than N-2 and notify owners.
- Track recurring SP types (AMEND/CORRECTION on the same skill) as signal to rewrite that skill.
