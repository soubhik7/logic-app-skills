# Assessment, target architecture and roadmap: governed Copilot agent for Logic Apps

Date: 2026-10-13. Status: proposal for Skill Owner review. It changes no approved rule; rule changes go through Skill Change Proposals in `learning/proposals/`.

## 1. Summary
- The framework the master requirements describe **is already designed and mostly written here**: 45 skills, an SDLC orchestrator with gates, a grounding protocol with an evidence registry, a static validator, 11 quality gates, a Skill Change Proposal flow, and central-repo / sync / integrity tooling. Rebuilding it would waste that work.
- It has **never run end to end**. No release tag exists, versions 1.1.0 to 1.3.0 are all "pending review", owner groups are placeholders, and until this change the integrity manifest was three versions stale. A team installing today would be stopped by `Sync-Skills.ps1` (integrity failure) before Copilot saw a single skill.
- The anti-hallucination enforcement point, `validate-logicapp.ps1`, had **no tests**, and it lets an invented connector operation pass with exit 0.
- Recommended path: stand the central repo up properly (Phase 1), release the reviewed content as the first signed tag, pilot on one real project (Phase 2), then harden through proposals (Phase 3). The PoC in this change removes the blockers for Phase 1.

## 2. Coverage against the master requirements
| # | Requirement area | Status | Where | Remaining gap |
|---|---|---|---|---|
| 1 | Build complete workflows from scratch | Designed | `orchestration-sdlc` (triage, capability map, plan before edits, phases G1-G6, final report), `logicapps-workflow-new` + topic skills | Never exercised on a real project. The only sample, `src/LogicApp/wf-Comprehensive-OrderProcessing`, fails the validator (finding F6) |
| 2 | Evidence-based, minimal hallucination | Designed, partly enforced | `governance-grounding` (source hierarchy, never-invent list, evidence tags), `verified-registry.json`, `logicapps-validate` | Validator untested (fixed here); unknown operations only WARN (SP raised); evidence not reproducible (F7) |
| 3 | Detect missing skills / new patterns | Designed | Capability map COVERED/PARTIAL/GAP, SP types (NEW-SKILL ... CONFLICT), provisional mode, discovery never becomes a standard | SPs live in project repos only; owners have no central queue (Phase 3) |
| 4 | Centralized skill repository | Designed, not stood up | `governance/CENTRALIZATION.md`, `CODEOWNERS`, `skills-ownership.json`, rulesets / ADO policies | No org repo, placeholder owners, no tags, CI never run (F2, F3) |
| 5 | Prevent unauthorized changes | Designed (4 layers) | Source protection, hash-verified pinned sync, project `skills-integrity` check, runtime Step 0; `Test-SkillsSecurity.ps1` with self-test | Depends on Phase 1; tag-signing key custody and distribution of public keys are undefined |
| 6 | Lifecycle Discover ... Improve | Designed | `governance-skills` s.5b, `RELEASE-AND-ROLLBACK.md`, `AUDIT-LOG.md` | "Monitor" is manual; no report of consumer pin age |
| 7 | Quality gates with evidence | Designed | `quality-gates` Q1-Q11, Passed / Failed / Blocked / Not Applicable | Matches the requirement one to one |
| 8 | Expected outcome | Reachable | - | Needs Phases 1 and 2 |

## 3. Findings (verified by running the tooling on 2026-10-13)
| # | Finding | Evidence | Severity | Resolution |
|---|---|---|---|---|
| F1 | `skills-manifest.json` described v1.0.0 while the content is v1.3.0 | `New-SkillsManifest.ps1 -Check` exit 1; `Test-SkillsIntegrity.ps1` reported 110 problems | Blocker | **Fixed**: manifest regenerated, no skill content changed (tree `8ecf3e6a…`, 111 files) |
| F2 | Nothing has been released: no `v*` tags; 1.1.0-1.3.0 pending in `AUDIT-LOG.md`; owners are `@your-org/skill-owners` | `git tag -l` empty; `skills-ownership.json` | Blocker for rollout | Phase 1 |
| F3 | The repo lives in a user namespace, not an organization, and the skills sit in ``, but the central CI expects them at the repo root | `git remote -v`; `governance/github/skills-central-ci.yml` | Blocker for rollout | Phase 1, decision D1 |
| F4 | The validator had no regression tests, so a rule could silently stop firing | No test files | High | **Fixed**: `tools/eval/Test-ValidatorFixtures.ps1` + 7 cases in `tests/validator/cases/`, wired into both central CI definitions. Mutation-checked: the harness fails on a wrong expectation and on an injected defect |
| F5 | An unknown ServiceProvider `operationId` produces a WARN and exit 0 | Case 06 output | High | `learning/proposals/SP-20261013-validator-unknown-operation-error.md` |
| F6 | The sample `src/LogicApp/wf-Comprehensive-OrderProcessing/workflow.json` fails validation (12 errors, 3 warnings: hard-coded URIs, missing maps, missing child workflow, no settings or host.json). Nothing references it and it is outside the manifest, yet its path looks like a reference project | Validator run | Medium | Decision D6 (remove it, or keep it as a documented negative example under `tests/`) |
| F7 | `verifiedInRepo` registry evidence names workflows in repos that are not linked by URL, commit or path, so reviewers cannot reproduce the tier | `verified-registry.json` `evidence` fields | Medium | Phase 3 SP (STANDARD): evidence as `repo@commit:path` |
| F8 | Client-specific names appear in profile names, reference workflows and examples of a library meant to be shared | `standards-project` profile table | Low | Confidentiality review against the quality bar ("no real partner/customer data") |
| F9 | Copilot loading constraints were not checked | VS Code Agent Skills docs, retrieved 2026-10-13: project skills in `.github/skills/`, `.github/skills/` or `.agents/skills/`; `name` must match the folder (lowercase, digits, hyphens, max 64); `description` max 1024 | Medium | **Fixed**: `Test-SkillsLint.ps1` enforces both limits (longest description today: 719) |

## 4. Target architecture
```mermaid
flowchart LR
  subgraph Central["Central repo logicapp-skills (organization-owned)"]
    PR["proposal/* pull request"] --> CI["central CI: lint, security + self-test, validator fixtures, manifest, integrity"]
    CI --> Main["main (protected, CODEOWNERS)"]
    Main --> Tag["signed tag vX.Y.Z + published treeHash"]
  end
  Tag -- "Sync-Skills.ps1: pinned, hash-verified, read-only" --> Proj["Project repo: .github/skills + .skills-lock.json"]
  Proj --> Gate["required PR check skills-integrity (against central tag)"]
  Proj --> Agent["Copilot agent mode: copilot-instructions.md + logicapp-engineer agent + skills"]
  Agent --> Out["workflows, settings, tests, docs, quality-gate report"]
  Agent -- "gap / conflict" --> SP["Skill Change Proposal"] --> PR
```
Enforcement and guidance are separate:
| Concern | Enforced by (cannot be talked around) | Guided by (agent instructions) |
|---|---|---|
| Who changes standards | Org permissions, rulesets/branch policy, CODEOWNERS, tag rules | `governance-skills` s.1, s.8 |
| Skills in a project match the release | `skills-integrity` required check, CODEOWNERS on governed paths | Step 0 integrity check |
| No invented tokens | Validator exit code in CI (strict operations after the SP) | `governance-grounding` |
| Done means done | Quality-gate report reviewed in the PR | `quality-gates` |

## 5. Governance model
| Role | Central repo | Project repos |
|---|---|---|
| Skill Owners (team of 2 or more; never one person) | Review and merge to `main`, create signed `v*` tags, decide SPs, keep signing keys | Required reviewers on `.github/skills/**`, the lock, the sync script, the integrity pipeline and `copilot-instructions.md` |
| Platform admins (different people from the owners) | Manage rulesets and runners; no bypass entries; every change audited | Manage pipelines; cannot approve governed paths |
| Developers | Read; push `proposal/*`; open PRs | Normal development; changes to governed paths need owner approval |
| Copilot agent (acts as the developer) | Same as a developer; never merges | Builds workflows, docs and tests; raises SPs; never edits governed paths |
| CI identities | Read only | Read only on the central repo |

## 6. Roadmap
| Phase | Scope | Exit criteria |
|---|---|---|
| 0 PoC (this change) | Manifest fixed; validator regression suite in CI; Copilot frontmatter lint; first SP; this assessment | All central gates green locally (section 8) |
| 1 Stand up (1-2 weeks) | Create the org repo with skills at its root (D1); real owner team; rulesets (2 approvals, CODEOWNERS, required `skills-central-ci`, no force push, owner-only `v*` tags); CI runner (D3); one owner review of 1.1.0-1.3.0 (D2); flip reviewed skills `proposed` -> `approved`; signing keys; first signed tag; publish treeHash | `Sync-Skills.ps1 -RequireSignedTag -ExpectedTreeHash` installs into an empty repo; a deliberately tampered file fails `skills-integrity` |
| 2 Pilot (2-3 weeks) | One project team (D5) installs the tag, the integrity check, instructions and the custom agent; builds one real workflow through the orchestrator from requirement to quality-gate report | Validator 0 errors; quality-gate report with evidence; every UNVERIFIED item listed; at least one SP raised from real work and processed to a release |
| 3 Harden (4-6 weeks) | Decide the strict-operations SP; evidence pinning SP (F7); central SP intake (issue form or `proposals/` index); validator cases for every remaining rule; confirm custom-agent file location and org-level instructions for your Copilot plan and host | Every validator rule has a fixture; registry evidence reproducible |
| 4 Scale and operate | Roll out to remaining projects; report of consumer pins older than N-2; quarterly registry and `proposed`-skill review; track recurring SP types per skill | All projects pinned and integrity-checked; no unreviewed changes under governed paths (`git log -- .github/skills`) |

## 7. Decisions needed
| # | Decision | Recommendation |
|---|---|---|
| D1 | Where the central repo lives | New organization repo `logicapp-skills` with this folder's content at its root (what `CENTRALIZATION.md` already assumes). A user namespace cannot hold team-based CODEOWNERS or org rulesets |
| D2 | How to release pending 1.1.0-1.3.0 | One owner review and one signed `v1.3.0` as the first distributed tag; none of the intermediate versions was ever installed |
| D3 | CI platform | Whichever the projects already use. On GitHub Enterprise Server, plan a self-hosted Windows runner (GHES has no GitHub-hosted runners) and make sure `actions/checkout` is available on the instance |
| D4 | Owner team and key custody | At least 2 named owners; each signs with their own key; public keys published for `-RequireSignedTag` |
| D5 | Pilot project | A team with a real, medium-sized workflow due in the next month |
| D6 | The failing sample workflow (F6) | Remove it from `src/`; if it is still useful, keep it under `tests/` as a negative example |

## 8. How to verify this change (from the central repo root)
```powershell
powershell -NoProfile -File tools/governance/Test-SkillsLint.ps1
powershell -NoProfile -File tools/governance/Test-SkillsSecurity.ps1
powershell -NoProfile -File tools/governance/Test-SkillsSecurity.ps1 -SelfTest
powershell -NoProfile -File tools/eval/Test-ValidatorFixtures.ps1
powershell -NoProfile -File tools/build/New-SkillsManifest.ps1 -Check
powershell -NoProfile -File governance-skills/scripts/Test-SkillsIntegrity.ps1 -SkillsPath .
```
Every command exits 0. Not verified in this session: CI on a hosted runner, Sync-Skills against a remote tag, Copilot loading the skills in a consumer repo (all Phase 1-2).
