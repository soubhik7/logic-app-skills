<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Custom Code Transforms - notes

## Inline JavaScript

Read result: `@body('Execute_JavaScript_Normalize_Lines')` (or `outputs(...)`). Rules: pure functions on the provided context, no network/file access, no secrets, deterministic; a thrown error fails the action. Typical limits: short execution time (seconds), limited code size, no external modules - verify.

## Local .NET function (custom code)

`InvokeFunction` is verified in the repo (`Generate_ADO_status_PPTX` in `wf-ado-ppt-generator`: `functionName`, `parameters`, `retryPolicy none`; name does not contain `Transform`, so a failure there is treated as recoverable - rename if bad input should be non-recoverable). Output via `body('Call_Local_Function_Normalize_Order')` (`body('Generate_ADO_status_PPTX')?['contentBase64']`). Build output is copied to the Logic App `lib/custom` folder by the project's tasks; CI must build it (`platform-cicd-deployment`). Function parameters/returns are simple types or JSON strings; keep them small.
