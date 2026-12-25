<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Security Review - decision tables

## SEC-DT-checklist - Checklist (mark PASS / FAIL / N/A with evidence)

| area | check |
|---|---|
| Identity & secrets | Managed identity (system-assigned) for Service Bus, Storage/Blob, Key Vault, SQL (Entra auth); connections use authProvider ManagedServiceIdentity where supported; connection strings only if MI unsupported (state why) |
| Identity & secrets | Every secret is a Key Vault reference in the settings files; none in workflow.json, XSLT/Liquid, samples, README, tests, git history |
| Identity & secrets | Secret names documented in Design Brief section 8 for provisioning; rotation owner named |
| Identity & secrets | RBAC least privilege (e.g. Service Bus Data Receiver/Sender on the queue, Key Vault Secrets User, Storage Blob Data Contributor), not Owner/Contributor; list assignments to request |
| Identity & secrets | SFTP key-based auth; private key and passphrase in Key Vault; host key pinned if supported |
| Inbound exposure | No anonymous Request endpoints: APIM (subscription key + JWT + IP filter); Logic App restricted to APIM (access restrictions / private endpoint); an unavoidable SAS URL is a secret |
| Inbound exposure | Request body validated with a schema; size limits considered; unknown content types rejected |
| Inbound exposure | Callback/webhook URLs are not logged; error bodies to external callers carry no internals (no result('Scope-Try')) |
| Data protection | runtimeConfiguration.secureData.properties [inputs, outputs] on actions carrying secrets, tokens or PII |
| Data protection | Logger payload has business keys only; message-size rule respected |
| Data protection | No PII in blob/file names, queue user properties or action names |
| Data protection | Data classification stated; retention for run history, DLQ and logger store matches NFRs; TLS 1.2+ / encryption at rest verified in IaC |
| Network | Prod/Stage/DR: VNet integration + private endpoints for Storage, Service Bus, Key Vault, SQL where the platform requires; no public network access unless approved |
| Network | Outbound allow-list (partner SFTP/API IPs) recorded; firewall requests in provisioning notes |
| Code & supply chain | No Http to user-supplied URLs (SSRF): targets from settings/routing only |
| Code & supply chain | XSLT: no document()/script extensions on untrusted paths; no external entity resolution |
| Code & supply chain | No untrusted input concatenated into SQL - parameterised actions or procedures (StarterKit sync workflows fail this) |
| Code & supply chain | Extension bundle version pinned in host.json; NuGet/dotnet packages reviewed |
| Code & supply chain | Secret scan before commit: only Key Vault references allowed |
