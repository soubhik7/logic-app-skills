<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Triggers - decision tables

## TRG-DT-choose - Which trigger

| need | entry |
|---|---|
| Async message per run (Profile A default) | trigger.serviceBus.queue.peekLock |
| N messages per run, downstream concurrency limit | trigger.serviceBus.queue.peekLock.batch |
| Fan-out to many consumers | trigger.serviceBus.topic.peekLock |
| Caller waits for an answer / child workflow / API | trigger.request |
| Schedule / clock parent | trigger.recurrence |
| File dropped on SFTP | trigger.sftp.fileAdded |
