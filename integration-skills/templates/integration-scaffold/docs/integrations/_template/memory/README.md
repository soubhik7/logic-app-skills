# Memory - <ID>

Memory for this LLD and the workflows built from it. It lives in the repo so every session (VS Code, CLI or cloud
agent) and every person sees the same thing. Ledger lines in `.ledger/` are raw telemetry; this folder is the
memory that is kept.

| File | Tier | Holds |
|---|---|---|
| `episodes.md` | episodic | one entry per session: ask, workflows touched, outcome, one-line lesson |
| `lld.md` | semantic + lessons | facts and lessons that apply to the whole LLD |
| `workflows/wf-<name>.md` | semantic + lessons | facts, lessons and known issues for one workflow (name = folder under `src/LogicApps/<app>/`) |
| `MAINTENANCE.md` | - | to-do list from the nightly maintenance job (shown at session start); never edit |

Design choices are **not** memory: they stay in `../decisions.md` (approval flow). Memory entries link to them by id.

## Rules

1. **Append only, through the script.** The agent writes entries only with
   `.github/skills/governance-decision-log/scripts/Add-MemoryEntry.ps1`. The guard hook blocks direct edits by the agent.
2. **Who makes an entry active**

   | type | status when written | who activates |
   |---|---|---|
   | `episode` | active | - |
   | `lesson` | active | - (used next session without review) |
   | `known-issue` | active | - |
   | `fact` | proposed | a person sets `status: active` in the file or the PR |

3. **Tied to the LLD version.** Each entry records `lld-sha` (from `../lld/lld.lock.json`). When the LLD changes,
   entries with the old sha are shown as `LLD-CHANGED` and the nightly maintenance job marks them `stale`.
4. **Load before building.** At gate 0, run
   `Get-IntegrationMemory.ps1 -Integration <folder> [-Workflow wf-a,wf-b]` and apply what it returns.
5. **Never store secrets**, connection strings, keys, tokens, personal data or tool output. The script rejects
   secret-looking text.
6. **Change, don't duplicate.** A duplicate of an existing entry is refused. To correct an entry, add a new one with
   `-Supersedes MEM-...`; a person (or the maintenance job) sets the old one to `superseded`.

## Lifecycle (nightly `Invoke-MemoryMaintenance.ps1`, run by `.github/workflows/reconcile.yml`)

| What | When | Result |
|---|---|---|
| superseded | another live entry names it in `supersedes` | `status: superseded` |
| stale | fact / lesson / known issue whose `lld-sha` is not the current LLD | `status: stale` + to-do: re-record it if still true |
| retired workflow | its workflow is no longer under `src/` nor in `solution.json` | `status: superseded` |
| compaction | episode older than 90 days | folded into one line per month under "Summary of older episodes" (text stays in git history) |
| fact review | approved fact older than 180 days | to-do: confirm, re-record or supersede |
| secret | any entry looks like a secret | FAIL (PR check fails); a person purges it and rotates the secret |
| promotion | similar lessons in 3+ LLDs of this repo | draft Skill Change Proposal in `docs/skill-proposals/` for a skill owner |

Changed status lines carry `# maintenance <date>: <reason>`. On pull requests the job runs with `-Check` (writes nothing).

## Entry format

```markdown
## MEM-<ID>-<NNN>  <short title>
- type: lesson            # episode | fact | lesson | known-issue
- scope: wf-<name>        # lld | wf-<name>
- status: active          # proposed | active | stale | superseded
- lld-sha: <first 12 hex of the LLD sha256 when written>
- recorded: <yyyy-mm-ddThh:mmZ> agent (session <id>)
- source: <Q7 answer | validator run | gate B review | session ...>
- links: <DEC-..., lld.md#4.2, MEM-...>
- outcome: <episode only: passed | failed | blocked | partial>
- workflows: <episode only: wf-a, wf-b>
- supersedes: <MEM-... or empty>
- text: <one line: the fact, the lesson, the issue or what happened>
```
