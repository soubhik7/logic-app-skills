# LLD (input)

Put the approved LLD here as `lld.md` (converted) and the original file in `original/`. The agent cannot edit this folder (guard hook). After a change, update `lld.lock.json` (sha256) - approvals tied to the old hash need re-approval.

The agent never reads this folder: its first step redacts the LLD into `../lld-redacted.md` (orchestration-lld-build LBO-12) and every later stage reads that copy. The guard hook refuses reads of `lld/` and `lld/original/` (Copilot: `Guard-GovernedFiles.ps1`; Claude Code: `.claude/hooks/lld-read-guard.js`).

What stays out of git:

- `original/*` - the Word / PDF / picture original holds personal and client data that no redactor has seen (`original/.gitignore`). Keep it where you received it; `lld.lock.json` records which file it was.
- `confidential-terms.txt` - client, project and system names the redactor must hide (one per line), if you use one (`.gitignore`).

`lld.md` is committed so approvals can be tied to its hash. If it holds personal data your repository's access rules do not allow, commit an already-anonymised `lld.md` instead.
