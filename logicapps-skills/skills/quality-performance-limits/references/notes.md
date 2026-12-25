<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Performance & Limits - notes

## Planning figures (verify)

| Message size | Service Bus Standard 256 KB, Premium up to 100 MB (queue.json shows `MaxMessageSizeInKilobytes`); Logic Apps content ~100 MB with chunking; big files -> claim-check (Blob) |

## Throughput knobs

5. Chunking: `runtimeConfiguration.contentTransfer.transferMode: Chunked` for large HTTP bodies when the endpoint supports it.
