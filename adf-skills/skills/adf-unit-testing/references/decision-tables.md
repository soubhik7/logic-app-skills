<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Pipeline unit tests - decision tables

## UT-DT-matrix - Test cases per construct

Minimum cases per pipeline construct.

| construct | cases |
|---|---|
| IfCondition | true branch; false branch; expression input missing |
| Switch | each case; default; value not matching any case |
| ForEach | empty set; one item; many items; failing item |
| Until | exits on first check; exits after retries; timeout reached |
| Copy / external activity | success; transient failure then retry; permanent failure; timeout |
| Failure path | each activity that can fail reaches the handler and ends in Fail |
