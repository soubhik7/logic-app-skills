# LLD (input)

Put the approved LLD here as `lld.md` (converted) and the original file in `original/`. The agent cannot edit this folder (guard hook). After a change, update `lld.lock.json` (sha256) - approvals tied to the old hash need re-approval.

The agent never reads this folder after intake: its first step strips personal data into `../lld-redacted.md` (orchestration-lld-build LBO-12), and every later stage reads that copy. The files here still hold the original data, including `original/` (not scanned) - keep the repository's access rules in mind, or put an already-anonymised LLD here.
