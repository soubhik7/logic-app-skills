---
applyTo: "apim/**/*.xml,**/apim/**/*.xml"
description: "Azure API Management policies"
---

# Azure API Management policies

Rules for APIM policy XML (skills `apim-policies`, `apim-api-design`).

- Every operation is authenticated (validate-jwt / validate-azure-ad-token), rate limited and size limited, directly or through `<base />` (SEC-02).
- Backends use managed identity (`authentication-managed-identity`) or named values backed by Key Vault - never inline secrets (SEC-01).
- The validate-on-write hook checks well-formed XML and the SEC-02 policies.
