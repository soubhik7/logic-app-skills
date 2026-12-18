# Decision entry template

Agents append entries with `.github/skills/governance-decision-log/scripts/Add-DecisionEntry.ps1` (status `proposed`).
A person approves by editing the entry: `status: approved`, `approved-by: @handle` (a CODEOWNER of decisions.md), `approved-on: yyyy-mm-dd`.
Never edit or delete an entry after it is approved - propose a new one with `supersedes:` and set the old one to `superseded`.

```markdown
## DEC-<ID>-<NNN>  <short title>
- type: design            # design | gate | assumption | deviation | question
- status: proposed        # proposed | approved | rejected | superseded
- proposed-by: agent (session <yyyy-mm-ddThh:mmZ>)
- context: <LLD section / problem that needs the choice>
- options: (a) ... (b) ... (c) ...
- decision: (a)
- rationale: <why>
- evidence: lld.md#<section> (sha256 <first 12 hex>), skill <name> <rule id>, Q<n>
- affects: <repo-relative files, comma separated>
- verify: <check, see below>
- approved-by:            # a person only
- approved-on:
- supersedes:
```

`verify` forms (join several with ` && `):

| Form | Example |
|---|---|
| `file:<path> exists` / `missing` | `file:infra/servicebus.bicep exists` |
| `grep:<path> /<regex>/` | `grep:src/LogicApps/app/wf-A/workflow.json /"splitOn"/` |
| `nogrep:<path> /<regex>/` | `nogrep:src/LogicApps/app/connections.json /AccountKey=/` |
| `json:<path> <dotted.path[0]> == <value>` | `json:src/LogicApps/app/host.json version == 2.0` |
| `bicep:<kind>[<name>].<property> == <value>` | `bicep:queue[sbq-teta-payroll].requiresSession == true` |
| `manual: <what a reviewer checks>` | `manual: plan reviewed at Gate A` |
