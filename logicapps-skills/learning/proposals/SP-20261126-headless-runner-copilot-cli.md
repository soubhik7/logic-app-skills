# SP-20261126-headless-runner-copilot-cli

| Field | Value |
|---|---|
| Type | AMEND |
| Status | DRAFT - needs skill owner review |
| Affected | skills/orchestration-lld-build/scripts/Invoke-LldBuild.ps1 |

## 1. Problem
`Invoke-LldBuild.ps1` (headless build runner, B-507) still invokes the `claude` CLI with a Claude hooks settings file
(`settings.example.json`, retired in 3.0.0). Decision D1 (GitHub Copilot only) requires the Copilot CLI or the cloud agent instead.
3.0.0 only re-pointed its paths (agent file -> `.github/agents/orchestrator.agent.md`); the CLI call is unchanged and will fail.

## 2. Proposed change
Replace the CLI invocation with the Copilot CLI in non-interactive mode using agent `orchestrator`; hooks come from
`.github/hooks/*.json` automatically (no settings file). The exact CLI flags must be taken from the current Copilot CLI
documentation and verified with `-DryRun` before merge (UNVERIFIED until then). Alternative: assign an issue to the cloud agent.

## 3. Eval
Headless run on golden case I003797 with an answers file and no Gate A pre-approval must end with BLOCKED.md (exit 3).
