# Integration project (scaffold)

Created from integration-skills `templates/integration-scaffold/`.

1. Copy this folder into a new repo. Replace `your-org/*` handles in `CODEOWNERS` and `CENTRAL_REPO` in `.github/workflows/skills-integrity.yml`.
2. Copy `tools/sync/Sync-Skills.ps1` from the central release tag into `pipelines/scripts/` and run it (see `pipelines/scripts/README.md`). It fills `.github/skills`, `agents`, `instructions`, `prompts`, `hooks` and writes `.github/.skills-lock.json`.
3. Make `skills-integrity` and `reconcile` required checks; enable "Require review from Code Owners".
4. Per integration: copy `docs/integrations/_template/` to `docs/integrations/<ID>-<name>/`, put the LLD in `lld/`, then in Copilot Chat run prompt `/build-from-lld`.

Generated code: `src/LogicApps/<app>/`, `functions/`, `apim/`, `infra/`, `sql/`, `settings/`, `tests/`. Run records: `.ledger/runs.jsonl` (written by hooks; commit it with the PR so the outer loop can learn from it).
