# Security audit: skills-logicapp (2026-11-30)

> Folder names are those of the day of this review. Since 2026-12-25 `vscode-extension/` is called `logicapps-extension/`, and `integration-skills/` is called `logicapps-skills/`.

**Scope:** the whole repository on branch `restructuring-the-project` (base commit `0c31402`): the `vscode-extension/` VS Code extension (TypeScript extension host and React webview), the `integration-skills/` governed skills repo (Copilot hooks, PowerShell/Python tooling, CI workflows, project scaffold templates) and the repo-level `.claude/` agents.

**Result:** 11 vulnerabilities found: 0 Critical, 1 High, 4 Medium, 6 Low. **10 are fixed and verified.** The last one, an unpinned PyPI package in CI (Low), was fixed on 2026-12-29. No real secrets exist in the working tree or in any of the 25 commits across all branches. `npm audit` reports 0 known vulnerabilities.

This audit reduces risk; it does not prove the absence of vulnerabilities. The open items and limits are listed in [Remaining risk](#remaining-risk-and-limitations).

## Summary

| Category | Details |
|---|---|
| Total files assessed | 859 tracked files. All 851 text files and the full git history (25 commits, all branches) were machine-scanned. About 55 security-relevant files were reviewed by hand, line by line, plus sink sweeps over every TS/TSX (107), PowerShell (41) and Python (2) file. |
| Vulnerabilities identified | 11 (plus 8 informational observations) |
| Critical issues | 0 |
| High issues | 1 |
| Medium issues | 4 |
| Low issues | 6 |
| Issues fixed | 10 (every High and Medium, 5 of 6 Low) |
| Issues pending | None since 2026-12-29 (F-11 was open until then), plus the informational items |
| Dependencies assessed | 533 locked npm packages (411 extension + 122 webview; 16 ship at runtime): 0 known vulnerabilities. 2 GitHub Actions (now SHA-pinned). 1 PyPI package (pinned with hashes since 2026-12-29, F-11). |
| Security tests | 10 new TypeScript regression tests: 9 pass, 1 skipped (file symlinks need Developer Mode on the audit machine). 3 new PowerShell checks in `tests/hooks/Test-Hooks.ps1`, validated by the parser and run by CI. |
| Build validation | **Pass.** `tsc` (extension + tests), `tsc` (webview) and the esbuild production bundle all succeed. |
| Regression testing | **Pass.** 165 tests: 164 pass, 0 fail, 1 skipped. Baseline: 155 tests, 154 pass, 1 pre-existing Windows-only failure, now fixed. |

## Methodology

1. **Architecture first.** I mapped every trust boundary before changing code:
   - webview ↔ extension host messages;
   - Copilot chat and language-model tools (model-controlled input);
   - AI provider calls;
   - guideline page fetches (SSRF, credentials);
   - the shared skills hub (folder or GitHub tarball; shared, untrusted data);
   - the learning agent (model output becomes skill edits and auto-merged PRs);
   - Copilot agent hooks (agent-controlled JSON);
   - CI workflows and the consumer scaffold.
2. **Automated scanning** with the tools available on the audit machine:
   - `npm audit` on both dependency trees;
   - strict `tsc`;
   - a secret scanner over the working tree and history (13 rules: cloud and AI keys, tokens, JWTs, SAS signatures, connection-string keys, private keys, generic assignments; matches are masked in the output);
   - the repo's own `Test-SkillsSecurity.ps1` rules (INJECTION / UNSAFE-CMD / SECRET), ported to Node and run over the governed scope.
3. **Manual review** against OWASP Top 10, OWASP API Top 10 and CWE. It covered path handling, command and argument construction, network egress and redirects, credential storage and scope, PII flows, CI token permissions and expression injection, and supply chain.
4. **Remediation with proof.** Each fix has a regression test that reproduces the attack. For F-01, the test was also run against the **original** code and failed there, which confirms the vulnerability was real on Windows.
5. **Constraints honoured.** No execution policy was queried, changed or bypassed, and no `.ps1` file was run on the audit machine. PowerShell changes were validated by parsing (PowerShell parser API, no execution) and by testing the regexes taken statically from the script's syntax tree. Their behavioural tests are in `Test-Hooks.ps1` for CI (pwsh 7).

**Not available locally:** CodeQL, GitHub Advanced Security, SonarQube, Snyk, Semgrep, gitleaks, OWASP Dependency-Check, Checkov and PSScriptAnalyzer. Installing them needs the owner's approval. See R-1.

## Findings

Severity reflects likelihood and impact for this product: an extension used by integration engineers, plus a shared hub that every client trusts.

### F-01 · High · Path traversal in skills-hub tarball extraction (Windows) — **Fixed**

- **Where:** `vscode-extension/src/learning/hub.ts:285` (`GitHubHub.checkout`)
- **Root cause:** archive entries were split on `/` and rejected only when a segment was exactly `..`. On Windows, `path.join` also treats `\` as a separator, so the entry `skills/x/..\..\..\<file>` passed the check and resolved outside the cache folder. Drive (`C:`), NTFS stream (`file:stream`), trailing-dot/space and device (`CON`) forms were not handled either. (CWE-22/29)
- **Impact:** a file planted in the hub repository's `main` branch (an insider, a compromised account, or a merged PR) is written anywhere the user can write on **every Windows client that syncs**. For example, a `.cmd` file in the Startup folder means code execution at next sign-in. Clients sync automatically every 30 minutes.
- **Remediation:** a new `safeJoin()` (`src/learning/fsutil.ts`) rejects empty, `.` and `..` segments, a leading `/`, `\`, `:`, control characters, trailing dots or spaces, and Windows device names. It then confirms the resolved path stays inside the destination. An unsafe entry **stops the sync** (fail closed), and the previous verified copy stays in use.
- **Validation:** `test/securityHardening.test.ts`. Six hostile entry forms are refused and nothing is written outside the checkout. A normal tarball still checks out. Every file in `integration-skills/` passes `safeJoin` (no false positives). **Exploit confirmed:** against the original `hub.ts` the same test fails with `Missing expected rejection: skills/x/..\..\..\pwned-….cmd`.
- **Remaining risk:** none known for the tarball path. `FolderHub` copies names that come from the file system, which cannot contain `\` on Windows.

### F-02 · Medium · Script injection in the release workflow — **Fixed**

- **Where:** `integration-skills/.github/workflows/release.yml:19` and `:32`
- **Root cause:** `'${{ github.ref_name }}'` was inserted into the PowerShell script text. Git tag names may contain `'`, `;`, `$`, `(` and `)`, so a tag such as `v1';<code>;'` runs code. (CWE-94, GitHub Actions expression injection)
- **Impact:** anyone who can push a `v*` tag runs code in a job that holds a `contents: write` token. The injected code runs **before** `git verify-tag`, which defeats the "signed by a skill owner" release control.
- **Remediation:** the tag reaches the script only through the `TAG` environment variable and is checked against `^v\d+\.\d+\.\d+$` before anything else runs. The same applies to `gh release create`.
- **Validation:** checked by reading the workflow (valid YAML structure, no `${{ }}` left in `run:` text). It runs at the next tag push. GitHub Actions cannot be executed locally.

### F-03 · Medium · `Sync-Skills.ps1` trusts the downloaded manifest's folder list — **Fixed**

- **Where:** `integration-skills/tools/sync/Sync-Skills.ps1:84-99` (`$manifest.synced`); `:72` (`git clone`)
- **Root cause:** the `synced` list comes from the **downloaded** manifest and drives `Remove-Item` and `Copy-Item` under `.github/`. A crafted list (`"."`) makes the sync delete all of `.github/`, including `workflows/` and `CODEOWNERS`, and copy in arbitrary files such as new workflows. The only safeguard was `-ExpectedTreeHash`, which is optional (a warning is printed when it's missing). `$Source` was also passed to `git clone` without `--`. (CWE-73, CWE-88)
- **Impact:** a tampered or impersonated source, synced without a pinned tree hash, can overwrite a project's CI and governance files.
- **Remediation:** `synced` must be a subset of the documented `skills, agents, instructions, prompts, hooks` (exactly what `New-SkillsManifest.ps1` generates), checked before any file operation. `git clone … -- $Source $tmp`.
- **Validation:** parses cleanly. New `Test-Hooks.ps1` check: a source whose manifest lists `"."` is refused, the destination's `workflows/ci.yml` is untouched and the attacker's `workflows/evil.yml` is not copied (runs in CI).
- **Remaining risk:** consumers who sync **without** `-ExpectedTreeHash` still trust the source's own manifest for file content. Keep `-ExpectedTreeHash` and `-RequireSignedTag` mandatory in pipeline usage. Consumer repos pick up the hardened script at the next release (their CI requires `pipelines/scripts/Sync-Skills.ps1` to match the central tag).

### F-04 · Medium · Raw prompts committed to git through the hook ledger — **Fixed**

- **Where:** `integration-skills/hooks/scripts/Write-Ledger.ps1:23` (also `:30`, error messages)
- **Root cause:** the `userPromptSubmitted` hook stored the first 500 characters of every prompt verbatim in `.ledger/runs.jsonl`. The scaffold README tells projects to **commit** that file with each PR. Pasted connection strings, tokens, e-mail addresses or phone numbers therefore land in git history, even though the rest of the product redacts PII before AI use (LBO-12). (CWE-532, CWE-359)
- **Remediation:** a new `Get-RedactedText` in `HookLib.ps1` masks private keys, GitHub, Slack, AWS, Anthropic, OpenAI and Google keys, JWTs, Bearer/Basic credentials, `key=`/`password=`-style assignments, SAS and `code=` query values, and URL user-info. It also masks e-mail and phone numbers, using the same patterns as `Invoke-LldPiiRedaction.ps1`. Masking happens **before** the 500-character cut, so a secret split at the boundary leaves no fragment. Integration ids, `@appsetting()`, `<TODO:…>`, dates and plain words (for example "Basic authentication") are kept. The patterns are built from string fragments, so the repo's own secret scan stays clean.
- **Validation:** all 14 patterns were taken from the script's syntax tree (no execution) and run on 7 sample texts. Every secret and PII value was masked and every business token kept. New `Test-Hooks.ps1` checks cover masking and what must be kept (runs in CI). `skills-manifest.json` was updated for the two changed hook files; its algorithm was cross-checked against all 337 unchanged entries and the committed tree hash.
- **Remaining risk:** pattern-based redaction cannot recognise every free-text secret or personal name. Ledgers committed **before** this fix may already contain such data, so review `.ledger/runs.jsonl` history in consumer repos.

### F-05 · Medium · Excess token privilege for PR runs in the `reconcile.yml` template — **Fixed**

- **Where:** `integration-skills/templates/integration-scaffold/.github/workflows/reconcile.yml:14-17`
- **Root cause:** one job served both `pull_request` and the nightly schedule, so PR runs got `contents: write` + `pull-requests: write` and `ORG_READ_TOKEN` while executing the **PR's own** copy of the reconciliation scripts. (CWE-250)
- **Remediation:** the PR job (still named `reconcile`, so required status checks keep working) gets a read-only token and `persist-credentials: false`. A separate `nightly` job, which runs only on `schedule`/`workflow_dispatch` from the default branch, holds the write permissions.
- **Remaining risk:** the PR job still receives `ORG_READ_TOKEN` (read:org), because the approver-membership check needs it. Prefer a GitHub App token limited to members:read.

### F-06 · Low · GitHub Actions pinned to mutable tags — **Fixed**

- **Where:** 12 `uses:` lines in 6 workflow files (`integration-skills/.github/workflows/*`, `templates/integration-scaffold/.github/workflows/*`)
- **Remediation:** pinned to full commit SHAs, resolved from GitHub as the same commits the tags point to today: `actions/checkout@11d5960a… # v4.4.0` and `actions/setup-python@a26af69b… # v5.6.0`. Behaviour is unchanged, and a moved tag can no longer change what runs. (CWE-829)

### F-07 · Low · Workflow save could follow a symbolic link or junction out of the workspace — **Fixed**

- **Where:** `vscode-extension/src/builder/projectWriter.ts:28-40` (textual-only check); `src/controller.ts:677` (report overwrite) and `:822` (`JUDGE-*.json` created after an `existsSync` check, which follows a dangling link)
- **Root cause:** a cloned repository can ship `src/` as a link to a folder outside the workspace, or a dangling link in place of the report file. Writes then land outside the workspace. This also applies in Restricted Mode. (CWE-59)
- **Remediation:** `assertInsideWorkspace()` resolves the existing part of each target through links (`realpath.native`) before writing. `writeReport()` refuses to replace anything that is not a regular file. The judge file is created with `flag: 'wx'`, which never follows an existing entry.
- **Validation:** a junction `src` → outside folder is refused and nothing is written there. A normal save and repeated report writes still work. The file-symlink report test is **skipped on the audit machine** (Windows file symlinks need Developer Mode) and runs where permitted. The `'wx'` change was verified by inspection.
- **Remaining risk:** a local race between the check and the write (an attacker already on the machine) is out of scope.

### F-08 · Low · "Forget credential" could leave the token stored — **Fixed**

- **Where:** `vscode-extension/src/guidelinesService.ts:101-102`
- **Root cause:** saving stored the credential under a normalised host (scheme and path stripped). Forgetting only lowercased its input, so forgetting `https://host/…` deleted nothing while the UI showed the host as removed. (CWE-459)
- **Remediation and validation:** both paths use one normaliser. A test saves and forgets a credential entered as a link and shows that the secret store and the host list end up empty.

### F-09 · Low · Guideline page size cap applied only after full buffering — **Fixed**

- **Where:** `vscode-extension/src/docs/guidelines.ts:180-183`
- **Root cause:** a page without (or with a false) `Content-Length` was read into memory whole before the 3 MB check, so a hostile or misbehaving page could exhaust extension-host memory. (CWE-770)
- **Remediation and validation:** the body is read as a stream and cancelled once it passes 3 MB. A test with an endless stream stops after ≤ 60 chunks of 64 KB; a normal page still loads.

### F-10 · Low · Skill names in AI-proposed catalog entries were not validated — **Fixed**

- **Where:** `vscode-extension/src/learning/operations.ts:142` (`catalog.addEntry`)
- **Root cause:** `entry.skills` (model output) was used directly in a `path.join` existence probe, and a string value was iterated character by character. (CWE-20)
- **Remediation and validation:** it must be a list of names that match the governed skill-name pattern before any file access. A test covers `../../../etc`, a non-list value and a valid name.

### F-11 · Low · Unpinned PyPI dependency in CI — **Fixed 2026-12-29**

- **Where:** `integration-skills/.github/workflows/ci.yml:24` (`pip install --quiet skills-ref`)
- **Risk:** a malicious or broken future release runs in CI (read-only token).
- **Why not fixed:** the version the gate expects could not be confirmed, and CI cannot run here.
- **Mitigation:** pin `skills-ref==<current>` with `--require-hashes` (or a hashed requirements file) and update it deliberately.
- **Fixed (2026-12-29):** `logicapps-skills/.github/requirements-ci.txt` pins the package and its dependencies with hashes. The command of the package is `agentskills`, not `skills-ref`: the step now calls it (all 59 skills pass).

## Informational observations

| ID | Observation | Recommendation |
|---|---|---|
| I-01 | **No CI runs in this repository.** GitHub runs only root `.github/workflows/`. The `integration-skills/.github/workflows/` files are nested, and the root has none. Unless `integration-skills/` is mirrored to its own repository, neither the skills security gates nor any extension build or test runs on PRs here. | Confirm where the central skills CI runs. Add a root workflow for the extension (typecheck, tests, `npm audit`). |
| I-02 | No SAST, secret scanning or dependency automation is configured (CodeQL, secret-scanning push protection, Dependabot). | Enable them at repo/org level (some need GitHub Advanced Security on private repos). |
| I-03 | The guideline fetcher sends the VS Code GitHub session token (`repo` scope) to `raw.githubusercontent.com` for any GitHub page link. The host is GitHub-owned, so there's no third-party exposure, but the scope is broad. | Accept, or use a separate narrower token per host via *Settings ▸ Project guidelines*. |
| I-04 | `Test-SkillsIntegrity.ps1` also reads `synced` from a manifest. It is read-only, so there is no write risk. | Apply the same allow-list for consistency. |
| I-05 | The "read-only" Claude Code subagents `build-verifier` and `lld-readiness-reviewer` have the `Bash` tool, which can write files. | Rely on permission prompts, or remove `Bash` where the agent only needs to read. |
| I-06 | The skills validator starts `pwsh` from `PATH`. This only happens in trusted workspaces; Restricted Mode blocks it. | Accept. |
| I-07 | Dev tooling is one or more major versions behind (TypeScript 7, Vite 8, React 19, esbuild 0.28). No advisories. | Upgrade deliberately; not security-driven. |
| I-08 | Not security: the root `skills-manifest.json` is a legacy pre-restructure artifact. `.vscodeignore` excludes `hub-seed/`, which *Create Skills Hub* reads at runtime. `Write-Ledger.ps1` assigns the automatic variable `$Event` (pre-existing PSScriptAnalyzer warning). | Clean up separately. |

## Controls that were already strong

- **Webview:** strict CSP (`default-src 'none'`, nonce-only scripts), no `innerHTML`, React escaping, `https`-only links from shared data, allow-listed API methods.
- **Workspace boundary and Restricted Mode:** workspace skills and scripts are never used in untrusted workspaces; `openFile` / `openSkillFile` stay inside their roots.
- **Secrets:** API keys and credentials live in VS Code SecretStorage and never reach the webview. Keys go in headers, not URLs. Provider errors are sanitised.
- **Guideline fetcher:** `https` only, no credentials in links, manual redirects that never change host, per-host credentials, timeouts.
- **Data protection:** PII is redacted before any document text reaches an AI. Observations shared with the hub are sanitised (no URLs, hosts, GUIDs or secrets).
- **Learning agent:** policy allow-list of operations, protected governance skills, immutable anchor rules, no tier upgrades, URL and injection scanning, release-path allow-list, eval gate before publish.
- **Copilot guard hook:** fails closed and blocks secrets, governed-file edits, push, policy bypass, `Invoke-Expression` and download-and-execute.
- **Skills supply chain:** tree hash, optional signed tags, read-only hash-verified managed copies, and a CI integrity check against the central copy with `persist-credentials: false`.

## Remaining risk and limitations

- **R-1 Tooling:** CodeQL, Semgrep, Snyk, SonarQube, gitleaks, Checkov and PSScriptAnalyzer were not run (not installed; installing needs approval). The substitutes are listed under Methodology.
- **R-2 PowerShell runtime tests** (F-03, F-04) were validated by parsing and pattern tests only. They execute in CI under pwsh 7, which is not active in this repo (I-01).
- **R-3 Workflow changes** (F-02, F-05, F-06) cannot be executed locally. They run on the next tag push or PR in a repository where they are active.
- **R-4** F-11 (Low): fixed on 2026-12-29.
- **R-5 History:** previously committed `.ledger/runs.jsonl` files in consumer repos may contain unmasked prompts (F-04).

## Follow-up for owners

1. Review and merge the branch. The extension changes are self-contained and covered by tests.
2. **Skills release owner:** release the hook and sync changes as a new `integration-skills` version. Bump `VERSION`, add a CHANGELOG entry (suggested text below), regenerate `skills-manifest.json` with `tools/build/New-SkillsManifest.ps1` (the hashes in this branch already match it), and publish a signed tag. Consumers then re-copy `Sync-Skills.ps1`.
3. ~~Pin `skills-ref` (F-11)~~ (done 2026-12-29). Decide where CI runs (I-01) and enable CodeQL, Dependabot and secret-scanning push protection (I-02).

Suggested `integration-skills/CHANGELOG.md` entry:

```markdown
## 3.0.1 - <date>

Security (2026-11 audit):
- hooks: the ledger masks secrets and personal data in prompts and errors before writing `.ledger/runs.jsonl` (Get-RedactedText).
- Sync-Skills.ps1: only the governed folders (skills, agents, instructions, prompts, hooks) are accepted from a source manifest; `git clone --`.
- CI: the release workflow passes the tag through the environment (script injection fix); actions pinned to commit SHAs; the reconcile template gives PR runs a read-only token.
```
