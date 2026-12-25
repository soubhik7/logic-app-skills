<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# CI/CD & Release - notes

## Release flow

2. Token check: any new `#{Token}#` in `*settings.json` has a value in all five `*Vars` files. Run locally:

5. FlowState: new workflows ship `Workflows.<wf>.FlowState = Disabled` in lower envs until tested (repo practice); enable per env after smoke test. In Prod enable only after Stage sign-off. In DR keep per DR runbook (usually Disabled until failover) - confirm with user.

7. Smoke test after each env: send one synthetic message (SpecFlow `@Smoke` scenario or manual), check run Succeeded, queue empty, target received, Logger entries present (`platform-monitoring-operations`).

## Rollback

- Fast stop: set `Workflows.<wf>.FlowState = Disabled` (messages accumulate safely in the queue; lock duration/TTL/MaxDeliveryCount in `queue.json` determine how long they are safe - check before disabling for long).
