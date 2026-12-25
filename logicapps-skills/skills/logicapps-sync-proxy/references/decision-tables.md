<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Sync API Proxy Workflow (APIM -> Logic App -> backend -> response) - decision tables

## PRX-DT-status - Error -> HTTP status mapping (Design Brief error matrix)

| condition | response | class |
|---|---|---|
| Schema/mandatory field invalid | 400 + error body (code, message, correlationId) | non-recoverable |
| Not found at backend (404) | 404 | non-recoverable |
| Backend 4xx business error | 422/400 with backend error mapped (no raw stack) | non-recoverable |
| Auth to backend failed (401/403 after refresh) | 502 (internal config issue; alert) | non-recoverable, alert |
| Backend 5xx / timeout / network | 502/504 (retry-after hint if known) | recoverable (caller may retry) |
| Transform failure | 500 | non-recoverable |
