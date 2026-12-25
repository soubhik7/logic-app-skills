# Central skills repository: setup, protection and update flow

Goal: one governed source of skills/standards; project teams use them, the agent can *propose* improvements, nobody can silently change them.

```mermaid
flowchart LR
  subgraph Central["Central repo: logicapp-skills (owners only can merge)"]
    M[main - protected] --> T[release tag vX.Y.Z - protected]
  end
  Agent[Copilot agent / developer] -- "Skill Change Proposal (PR from proposal/* branch)" --> Central
  Owners[Skill owners CODEOWNERS] -- review + merge + tag --> Central
  T -- "Sync-Skills.ps1 (pinned tag, read-only, lock)" --> P1[Project repo A .github/skills]
  T --> P2[Project repo B .github/skills]
  P1 --> CI1[PR pipeline: skills-integrity vs central tag]
  P2 --> CI2[PR pipeline: skills-integrity vs central tag]
```

## 1. What actually enforces "can't manipulate"
Local files on a developer machine can always be edited by that developer. Protection therefore sits at four layers; no single layer is relied on alone.

| Layer | Mechanism | Stops |
|---|---|---|
| 1 Source | Central repo: only owners can merge to `main` and create `v*` tags; everyone else read + propose via PR | unreviewed changes to the standard |
| 2 Distribution | `Sync-Skills.ps1` installs an exact signed tag, verifies hashes in-process against the published tree hash (never runs downloaded scripts), writes `.skills-lock.json`, sets files read-only | accidental edits, drift, tampered source |
| 3 Merge gate | Project PR pipeline `skills-integrity` compares `.github/skills` with the central repo at the pinned tag (hash of every file), fails on sync-script drift or weakened Copilot instructions; CODEOWNERS / required reviewers on `.github/skills/**`, lock, sync script, pipeline YAML, copilot instructions, agent files | tampered skills reaching `main`; changing the pin or disabling the check without owners |
| 4 Runtime | Agent Step 0 runs `Test-SkillsIntegrity.ps1`; instructions forbid editing governed files (`governance-skills`); editor read-only setting | agent or user editing in place; using tampered skills |

Honest limits: a person with admin rights to the project repo and its pipelines could remove protections - restrict those rights (project admins != skill owners) and audit changes. Copilot instructions are guidance, not a security boundary; the CI gate and branch policies are.

## 2. Create the central repo (once)
1. New repo `logicapp-skills`; push the contents of this folder (skills `logicapp-*`, `tools/`, `governance/`, `VERSION`, `CHANGELOG.md`, `skills-manifest.json`, README).
2. Run `tools/build/New-SkillsManifest.ps1` after any change (CI `-Check` fails if stale).
3. **Azure DevOps** (repo Settings > Policies / Security):
   - Branch policy on `main`: min reviewers 2; "Require a minimum number of reviewers" with *Prohibit the most recent pusher from approving*; required reviewer group **Skill Owners** for all paths; check for linked work items (optional); comment resolution; **Build validation** = `governance/pipelines/skills-central-ci.yml`; limit merge types to squash.
   - Security: group **Skill Owners** = Contribute, Create tag; every branch-policy override permission *denied* (owners cannot skip reviews or checks either). Everyone else (project developers, build service for consumer repos) = Read + *Contribute to pull requests* (can push `proposal/*` branches via fork or branch rules). Deny *Force push* and *Remove others' locks* for all. Restrict **Create tag** to Skill Owners.
   - Optionally branch-name rule: only `proposal/*` branches can be created by non-owners.
4. **GitHub equivalent**: ruleset on `main` (require PR, 2 approvals, CODEOWNERS review, required status check `skills-central-ci`, block force-push), tag ruleset for `v*` (only owners create). `governance/CODEOWNERS` already lists the owner group placeholder.
5. Release: update `VERSION` + `CHANGELOG.md`, `skills-ownership.json`, `governance/AUDIT-LOG.md`, regenerate manifest, merge, then owners create a **signed** tag `vX.Y.Z` and publish the treeHash. Full procedure and rollback: `governance/RELEASE-AND-ROLLBACK.md`.
6. Central CI gates: lint (frontmatter, ownership, changelog), security scan + self-test (`tools/governance/Test-SkillsSecurity.ps1`), manifest current, integrity; tag builds verify signature. GitHub version: `governance/github/skills-central-ci.yml`.
7. Scripts run under the existing execution policy; nothing in the tooling overrides it. For stronger control, Authenticode-sign `tools/*.ps1` and run build agents with `AllSigned`.

## 3. Install into a project repo (once per project)
```powershell
# copy tools/sync/Sync-Skills.ps1 to the project as pipelines/Scripts/Sync-Skills.ps1 (CODEOWNERS-protected)
powershell -NoProfile -File pipelines/Scripts/Sync-Skills.ps1 -Source https://<host>/<org>/<project>/_git/logicapp-skills -Ref v1.0.0 -Dest .github/skills
```
Then in the project:
- Commit `.github/skills/**` (including `.skills-lock.json`) so Copilot in any clone/cloud agent has the skills.
- Copy `templates/integration-scaffold/.github/copilot-instructions.md` to `.github/copilot-instructions.md`.
- Add `governance/consumer/skills-integrity-pipeline.yml` (Azure DevOps) or `governance/consumer/github-skills-integrity.yml` (GitHub, as `.github/workflows/skills-integrity.yml`) as a **required** PR check on the default branch.
- Optional: copy `governance/consumer/logicapp-engineer.agent.template.md` to the location your Copilot version uses for custom agents (verify in GitHub docs) and protect it via CODEOWNERS.
- Protect paths with CODEOWNERS (`governance/consumer/CODEOWNERS.snippet`) or Azure DevOps *automatically included reviewers* with path filters (`/.github/skills/*`, `/pipelines/Scripts/Sync-Skills.ps1`, the integrity pipeline YAML, `/.github/copilot-instructions.md`, `/.vscode/settings.json`) -> Skill Owners.
- Add `governance/consumer/vscode-settings.snippet.json` to `.vscode/settings.json` (read-only skills folder in the editor; verify your VS Code version supports `files.readonlyInclude`).
- The service connection used by `skills-integrity` needs Read on the central repo only.

## 4. Upgrading a project to a new skills version
`Sync-Skills.ps1 -Ref vX.Y.Z` in a branch -> PR (shows the full skills diff) -> Skill Owners review/approve -> merge. Never copy files by hand.

## 5. How the agent updates skills
1. During a task the agent finds a gap/error/verification (see `governance-skills` section 3).
2. It writes `docs/skill-proposals/SP-*.md` in the project with evidence, continues in provisional mode, and flags `[UNVERIFIED]`.
3. If the user approves submission, the agent (with the user's credentials) pushes branch `proposal/SP-...` to the central repo and opens a PR using `governance/pull_request_template.md`. It cannot merge or tag.
4. Skill Owners review (checklist in the governance skill), merge, bump version, tag.
5. Projects pick it up via section 4. Verified items then lose their UNVERIFIED warnings (registry tier change).

## 6. Day-2 operations
- Quarterly review of `documentedUnverified` registry entries: verify or remove.
- Audit: list changes under protected paths in project repos (`git log -- .github/skills`) - only "sync to vX.Y.Z" commits are acceptable.
- Incident: if integrity check fails in CI, treat as a security event: find who changed what, re-sync, review.
- Offline/air-gapped: `Sync-Skills.ps1 -Source <local folder>` from a verified release package (still hash-checked; CI compares with central).

## 7. Optional platform-level hosting
If your GitHub organisation supports organisation-level Copilot custom instructions / shared agent skills, host the instructions there so projects cannot override them locally - verify current availability and limits in GitHub docs before relying on it.
