<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Triggers - decision tables

## TRG-DT-choose - Which trigger

| need | trigger | entry |
|---|---|---|
| Run at fixed times (daily at 02:00 UTC) | ScheduleTrigger | trigger.schedule |
| Process each time window once, with retry and backfill | TumblingWindowTrigger | trigger.tumblingWindow |
| React to a file arriving in storage | BlobEventsTrigger | trigger.blobEvent |
| React to an Event Grid custom topic event | CustomEventsTrigger | trigger.customEvent |
| Run only when another pipeline calls it | none (Execute Pipeline) | action.executePipeline |
