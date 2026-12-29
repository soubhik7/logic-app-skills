# Builders for Azure integration: Logic Apps and Data Factory

Two VS Code extensions that turn a design document (LLD) into a working integration, one AI-suggested step at a time. Each one builds from its own governed skills.

| | Logic Apps | Data Factory |
|---|---|---|
| **Extension** | [logicapps-extension/](logicapps-extension/README.md)<br>Logic App Workflow Builder | [adf-extension/](adf-extension/README.md)<br>ADF Pipeline Builder |
| **Skills**: rules, catalog, golden cases | [logicapps-skills/](logicapps-skills/README.md) | [adf-skills/](adf-skills/README.md) |
| **Sample design** | [docs/sample-lld.md](docs/sample-lld.md) | [docs/sample-lld-adf.md](docs/sample-lld-adf.md) |
| **Name in commands** | `logicapps` | `adf` |

For both: [tools/harness/](tools/harness/) checks and improves them, [docs/](docs/) holds the guides, plans, diagrams and reviews.

## Working on them

**[Start here](docs/harness-start-here.md)**. In short, in the root of the repository:

```
npm --prefix logicapps-extension ci
npm --prefix logicapps-extension/webview-ui-src ci
npm run harness -- status     # where both products stand
npm run harness -- check      # can my change be merged?
```

That is enough to test and check both. To run an extension, install its packages (`npm --prefix adf-extension ci`), open its folder in VS Code and press F5. To package it: `npm --prefix adf-extension run package`.

## Renamed on 2026-12-25

`vscode-extension/` is now `logicapps-extension/`, and `integration-skills/` is now `logicapps-skills/`.

- **After you pull:** git leaves ignored files in the old folders (`node_modules`, `out`, `.vsix` files). Move what you still need, delete the rest, and install the packages again.
- **If your Logic App Builder uses this repository as its skills hub:** version 1.0.0 follows the rename on its own. In an earlier build, including the one numbered 1.0.2, set `logicAppBuilder.hub.path` to `logicapps-skills` once the rename is on the branch you use (`hub.branch`, normally `main`).
