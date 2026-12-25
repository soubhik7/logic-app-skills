# skills-logicapp
- `integration-skills/` — governed Copilot skills, agents, hooks and catalog for Azure integration projects.
- `vscode-extension/` — **Logic App Workflow Builder**: VS Code extension that builds Logic Apps Standard workflows from an LLD one Copilot-recommended step at a time, grounded on these skills. See [vscode-extension/README.md](vscode-extension/README.md).
- `adf-extension/`, `adf-skills/` — **ADF Pipeline Builder** and its skills: the same for Azure Data Factory pipelines. See [adf-extension/README.md](adf-extension/README.md).
- `tools/harness/` — the harness that checks and improves both. **[Start here](docs/harness-start-here.md)**: `npm run harness -- status` shows where they stand, `npm run harness -- check` tells whether a change can be merged.
