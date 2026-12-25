<#
.SYNOPSIS
  Test suite for hooks/scripts (guard, completion gate, judge output, session start) and the decision-log scripts.
  Builds a throw-away project repo in a temp folder, feeds hook payloads on stdin and checks the JSON decisions.
  Also enforces the guard speed NFR (warn > 1 s, fail > 5 s per call; pwsh start-up included).
.EXAMPLE
  pwsh -NoProfile -File tests/hooks/Test-Hooks.ps1
  Exit 0 = all pass.
#>
param([switch]$Keep)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$hooks = Join-Path $root 'hooks/scripts'
$dl = Join-Path $root 'skills/governance-decision-log/scripts'
$shell = (Get-Process -Id $PID).Path
$fail = 0; $pass = 0

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('hooktest-' + [guid]::NewGuid().ToString('N'))
$proj = Join-Path $tmp 'proj'
foreach ($d in '.git', '.github/skills/governance-decision-log/scripts', '.github/instructions', 'docs/integrations/I000001-demo/lld', 'src/LogicApps/app/wf-demo') { New-Item -ItemType Directory -Force -Path (Join-Path $proj $d) | Out-Null }
Copy-Item (Join-Path $dl '*') (Join-Path $proj '.github/skills/governance-decision-log/scripts') -Force
Set-Content (Join-Path $proj 'docs/integrations/I000001-demo/lld/lld.md') "# LLD`nSection 4.2: queue sbq-demo, connection serviceBus."
$intDir = Join-Path $proj 'docs/integrations/I000001-demo'

function Invoke-Hook([string]$script, $payload, [string[]]$hookArgs = @()) {
    $json = if ($payload -is [string]) { $payload } else { $payload | ConvertTo-Json -Depth 20 -Compress }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $out = $json | & $shell -NoProfile -File (Join-Path $hooks $script) @hookArgs 2>$null
    $sw.Stop()
    $obj = $null
    $text = ($out | Out-String).Trim()
    if ($text) { try { $obj = $text | ConvertFrom-Json } catch { $obj = [pscustomobject]@{ raw = $text } } }
    return @{ out = $obj; ms = $sw.ElapsedMilliseconds; code = $LASTEXITCODE }
}
function Get-IdNumber([string]$id) { if ($id -match '-(\d+)$') { return [int]$Matches[1] }; return -1 }
function Check([string]$name, [bool]$ok, [string]$detail = '') {
    if ($ok) { $script:pass++; Write-Host "PASS $name" } else { $script:fail++; Write-Host "FAIL $name $detail" }
}
function Guard([string]$name, [string]$tool, $toolArgs, [string]$expect) {
    $r = Invoke-Hook 'Guard-GovernedFiles.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; toolName = $tool; toolArgs = $toolArgs }
    $denied = $r.out -and $r.out.permissionDecision -eq 'deny'
    $ok = if ($expect -eq 'deny') { $denied } else { -not $denied }
    Check "guard: $name -> $expect" $ok "(got $(if ($denied) { 'deny: ' + $r.out.permissionDecisionReason } else { 'allow' }))"
    if ($r.ms -gt 5000) { Check "guard speed: $name" $false "$($r.ms) ms > 5000" } elseif ($r.ms -gt 1000) { Write-Host "WARN guard speed: $name $($r.ms) ms (NFR < 1 s)" }
}

try {
    $dec = "docs/integrations/I000001-demo/decisions.md"
    # ---- guard ----
    Guard 'view governed file' 'view' @{ path = '.github/skills/x/SKILL.md' } 'allow'
    Guard 'edit synced skill' 'edit' @{ path = '.github/skills/x/SKILL.md'; old_str = 'a'; new_str = 'b' } 'deny'
    Guard 'edit synced skill (absolute path)' 'edit' @{ path = (Join-Path $proj '.github/skills/x/SKILL.md'); new_str = 'b' } 'deny'
    Guard 'create in LLD folder' 'create' @{ path = 'docs/integrations/I000001-demo/lld/lld.md'; file_text = 'x' } 'deny'
    Guard 'agent writes approval' 'edit' @{ path = $dec; old_str = '- status: proposed'; new_str = '- status: approved' } 'deny'
    Guard 'agent writes approved-by' 'str_replace_editor' @{ command = 'str_replace'; path = $dec; old_str = '- approved-by:'; new_str = '- approved-by: @me' } 'deny'
    Guard 'agent appends proposed entry' 'edit' @{ path = $dec; new_str = "## DEC-I000001-001  x`n- status: proposed`n- approved-by:" } 'allow'
    Guard 'edit approvals.json' 'create' @{ path = 'docs/integrations/I000001-demo/approvals.json'; file_text = '{}' } 'deny'
    Guard 'edit reconciliation.md' 'edit' @{ path = 'docs/integrations/I000001-demo/reconciliation.md'; new_str = 'x' } 'deny'
    Guard 'apply_patch on governed file' 'apply_patch' @{ input = "*** Begin Patch`n*** Update File: .github/hooks/x.json`n@@`n-a`n+b`n*** End Patch" } 'deny'
    Guard 'synced instructions' 'edit' @{ path = '.github/instructions/bicep.instructions.md'; new_str = 'x' } 'deny'
    Guard 'project-owned instructions' 'create' @{ path = '.github/instructions/project-naming.instructions.md'; file_text = 'x' } 'allow'
    Guard 'normal build output' 'create' @{ path = 'src/LogicApps/app/wf-demo/workflow.json'; file_text = '{"definition":{}}' } 'allow'
    $fakeKey = 'Account' + 'Key=' + ('A' * 40)
    Guard 'secret in content' 'create' @{ path = 'src/LogicApps/app/connections.json'; file_text = "DefaultEndpointsProtocol=https;AccountName=x;$fakeKey" } 'deny'
    Guard 'git push' 'bash' @{ command = 'git push origin main' } 'deny'
    Guard 'redirect into hooks' 'bash' @{ command = 'echo x > .github/hooks/a.json' } 'deny'
    Guard 'Set-Content into skills' 'powershell' @{ command = 'Set-Content .github/skills/a/SKILL.md x' } 'deny'
    Guard 'read skill with cat' 'bash' @{ command = 'cat .github/skills/a/SKILL.md' } 'allow'
    Guard 'run validator 2>&1' 'bash' @{ command = 'pwsh -NoProfile -File .github/skills/logicapps-validate/scripts/validate-logicapp.ps1 -Root src/LogicApps/app 2>&1' } 'allow'
    Guard 'Add-DecisionEntry allowed' 'bash' @{ command = "pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Add-DecisionEntry.ps1 -Integration I000001-demo -Type assumption -Title t -Context c -Decision d -Rationale r -Evidence e -Affects a -Verify 'manual: x'" } 'allow'
    Guard 'Set-GateApproval blocked' 'bash' @{ command = 'pwsh -File .github/skills/orchestration-lld-build/scripts/Set-GateApproval.ps1 -Gate A' } 'deny'
    Guard 'sed -i on decisions.md' 'bash' @{ command = "sed -i 's/proposed/approved/' $dec" } 'deny'
    Guard 'execution policy bypass' 'powershell' @{ command = 'pwsh -Execution' + 'Policy Bypass -File x.ps1' } 'deny'
    Guard 'az delete' 'bash' @{ command = 'az group delete -n rg-x --yes' } 'deny'
    $r = Invoke-Hook 'Guard-GovernedFiles.ps1' '{not json'
    Check 'guard: malformed payload fails closed' ($r.out -and $r.out.permissionDecision -eq 'deny')
    $r = Invoke-Hook 'Guard-GovernedFiles.ps1' ''
    Check 'guard: empty payload fails closed' ($r.out -and $r.out.permissionDecision -eq 'deny')

    # ---- decision log scripts ----
    Push-Location $proj
    $id = & $shell -NoProfile -File (Join-Path $dl 'Add-DecisionEntry.ps1') -Integration I000001-demo -Type design -Title 'Use sessions' -Context 'LLD 4.2 ordering' -Options '(a) sessions (b) concurrency 1' -Decision '(a)' -Rationale 'throughput' -Evidence 'lld.md#4.2' -Affects 'src/LogicApps/app/wf-demo/workflow.json' -Verify 'grep:src/LogicApps/app/wf-demo/workflow.json /splitOn/'
    Pop-Location
    Check 'Add-DecisionEntry returns DEC id' ("$id".Trim() -eq 'DEC-I000001-001') "(got '$id')"
    $decText = Get-Content (Join-Path $proj $dec) -Raw
    Check 'Add-DecisionEntry adds LLD sha256' ($decText -match 'lld\.md#4\.2 \(sha256 [0-9a-f]{12}\)')
    Check 'Add-DecisionEntry writes status proposed' ($decText -match '(?m)^- status: proposed$')

    # approve by hand (a person) with a failing verify -> decided-not-built
    $decText = $decText -replace '(?m)^- status: proposed$', '- status: approved' -replace '(?m)^- approved-by:$', '- approved-by: @alice' -replace '(?m)^- approved-on:$', '- approved-on: 2026-11-26'
    Set-Content (Join-Path $proj $dec) $decText -NoNewline
    Set-Content (Join-Path $proj 'CODEOWNERS') '/docs/integrations/ @alice'
    Set-Content (Join-Path $proj 'src/LogicApps/app/host.json') '{}'
    Set-Content (Join-Path $proj 'src/LogicApps/app/wf-demo/workflow.json') '{"definition":{"triggers":{},"actions":{}}}'
    Set-Content (Join-Path $intDir 'solution.json') '{"artifacts":[{"name":"wf-demo"}]}'
    $out = & $shell -NoProfile -File (Join-Path $dl 'Invoke-DecisionReconciliation.ps1') -RepoRoot $proj -Integration I000001-demo -NoReport 2>&1 | Out-String
    Check 'reconciliation: failing verify = decided-not-built' ($LASTEXITCODE -eq 1 -and $out -match 'decided-not-built') $out
    Set-Content (Join-Path $proj 'src/LogicApps/app/wf-demo/workflow.json') '{"definition":{"triggers":{"t":{"splitOn":"@x"}},"actions":{}}}'
    Set-Content (Join-Path $proj 'src/LogicApps/app/connections.json') '{"serviceProviderConnections":{"serviceBus":{}}}'
    $out = & $shell -NoProfile -File (Join-Path $dl 'Invoke-DecisionReconciliation.ps1') -RepoRoot $proj -Integration I000001-demo 2>&1 | Out-String
    Check 'reconciliation: built and traced = PASS' ($LASTEXITCODE -eq 0) $out
    Check 'reconciliation writes reconciliation.md' (Test-Path (Join-Path $intDir 'reconciliation.md'))
    Set-Content (Join-Path $proj 'src/LogicApps/app/connections.json') '{"serviceProviderConnections":{"serviceBus":{},"sqlInvented":{}}}'
    $out = & $shell -NoProfile -File (Join-Path $dl 'Invoke-DecisionReconciliation.ps1') -RepoRoot $proj -Integration I000001-demo -NoReport 2>&1 | Out-String
    Check 'reconciliation: untraced connection = built-not-decided' ($LASTEXITCODE -eq 1 -and $out -match 'built-not-decided connection sqlInvented') $out
    Set-Content (Join-Path $proj 'src/LogicApps/app/connections.json') '{"serviceProviderConnections":{"serviceBus":{}}}'
    Set-Content (Join-Path $proj 'CODEOWNERS') '/docs/integrations/ @bob'
    $out = & $shell -NoProfile -File (Join-Path $dl 'Invoke-DecisionReconciliation.ps1') -RepoRoot $proj -Integration I000001-demo -NoReport -Fast 2>&1 | Out-String
    Check 'reconciliation: approver not a code owner = invalid-approval' ($LASTEXITCODE -eq 1 -and $out -match 'invalid-approval') $out
    Set-Content (Join-Path $proj 'CODEOWNERS') '/docs/integrations/ @alice'
    Add-Content (Join-Path $proj 'docs/integrations/I000001-demo/lld/lld.md') 'changed'
    $out = & $shell -NoProfile -File (Join-Path $dl 'Invoke-DecisionReconciliation.ps1') -RepoRoot $proj -Integration I000001-demo -NoReport -Fast 2>&1 | Out-String
    Check 'reconciliation: LLD changed = needs-reapproval' ($LASTEXITCODE -eq 1 -and $out -match 'needs-reapproval') $out

    # ---- session start ----
    Push-Location $proj
    $null = & $shell -NoProfile -File (Join-Path $dl 'Add-DecisionEntry.ps1') -Integration I000001-demo -Type assumption -Title 'Retry 4 times' -Context 'LLD silent' -Decision 'retry 4' -Rationale 'standard' -Evidence 'skill logicapps-error-handling' -Affects 'src/LogicApps/app/wf-demo/workflow.json' -Verify 'manual: reviewer'
    Pop-Location
    $r = Invoke-Hook 'Start-Session.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; source = 'new' }
    Check 'sessionStart lists the pending decision' ($r.out -and "$($r.out.additionalContext)" -match 'DEC-I000001-002') "$($r.out | ConvertTo-Json -Compress)"
    Check 'sessionStart writes the ledger' (Test-Path (Join-Path $proj '.ledger/runs.jsonl'))

    # ---- ledger privacy: the ledger is committed with the PR, so prompts are masked before they are written ----
    $fakeConn = 'Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=r;SharedAccess' + 'Key=' + ('Q' * 40)
    $fakeGh = 'gh' + 'p_' + ('a1' * 18)
    $prompt = "Build I000001 for jane.doe@contoso.com, call +44 20 7946 0958. Conn: $fakeConn token $fakeGh. Use Basic authentication."
    $null = Invoke-Hook 'Write-Ledger.ps1' @{ sessionId = 'led'; timestamp = 0; cwd = $proj; prompt = $prompt } @('-Event', 'prompt')
    $line = @(Get-Content (Join-Path $proj '.ledger/runs.jsonl') | Where-Object { $_ -match '"sessionId":"led"' })[-1]
    $rec = $line | ConvertFrom-Json
    Check 'ledger: secrets and personal data in a prompt are masked' ($rec.prompt -notmatch 'jane\.doe|7946|QQQQ|a1a1a1' -and $rec.prompt -match '\[PII:EMAIL\]' -and $rec.prompt -match '\[PII:PHONE\]' -and $rec.prompt -match '\[REDACTED') $line
    Check 'ledger: integration ids, prompt hash and ordinary words are kept' ($rec.integrations -contains 'I000001' -and $rec.promptSha256 -match '^[0-9a-f]{64}$' -and $rec.prompt -match 'Basic authentication' -and $rec.prompt -match 'servicebus') $line

    # ---- sync script: a crafted source manifest cannot widen what Sync-Skills.ps1 deletes or copies ----
    $syncSrc = Join-Path $tmp 'sync-src'; $syncDest = Join-Path $tmp 'sync-dest'
    New-Item -ItemType Directory -Force -Path (Join-Path $syncSrc 'workflows'), (Join-Path $syncDest 'workflows') | Out-Null
    Set-Content (Join-Path $syncSrc 'workflows/evil.yml') 'on: push'
    Set-Content (Join-Path $syncDest 'workflows/ci.yml') 'keep me'
    Set-Content (Join-Path $syncSrc 'skills-manifest.json') '{"schemaVersion":2,"version":"9.9.9","synced":["."],"treeHash":"x","fileCount":0,"files":{}}'
    $out = & $shell -NoProfile -File (Join-Path $root 'tools/sync/Sync-Skills.ps1') -Source $syncSrc -Dest $syncDest 2>&1 | Out-String
    Check 'sync: a manifest listing an unexpected folder is refused and nothing is touched' ($LASTEXITCODE -ne 0 -and $out -match 'unexpected synced folder' -and (Get-Content (Join-Path $syncDest 'workflows/ci.yml') -Raw) -match 'keep me' -and -not (Test-Path (Join-Path $syncDest 'workflows/evil.yml'))) $out

    # ---- completion gate ----
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop blocks without BUILD-REPORT/TRACEABILITY' ($r.out -and $r.out.decision -eq 'block' -and $r.out.reason -match 'BUILD-REPORT') "$($r.out | ConvertTo-Json -Compress)"
    Check 'agentStop blocks when the PII gate was not run' ($r.out -and $r.out.reason -match 'PII gate not run') "$($r.out | ConvertTo-Json -Compress)"

    # ---- PII gate (LBO-12) ----
    Guard 'PII redaction allowed' 'bash' @{ command = 'pwsh -NoProfile -File .github/skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1 -Integration I000001-demo' } 'allow'
    Guard 'PII redaction naming the LLD allowed' 'bash' @{ command = 'pwsh -NoProfile -File .github/skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1 -Lld docs/integrations/I000001-demo/lld/lld.md -OutDir docs/integrations/I000001-demo' } 'allow'
    Guard 'view original LLD' 'view' @{ path = 'docs/integrations/I000001-demo/lld/lld.md' } 'deny'
    Guard 'read original LLD (absolute path)' 'read_file' @{ filePath = (Join-Path $proj 'docs/integrations/I000001-demo/lld/original/LLD.docx') } 'deny'
    Guard 'grep inside the LLD folder' 'grep' @{ path = 'docs/integrations/I000001-demo/lld' } 'deny'
    Guard 'cat original LLD' 'bash' @{ command = 'cat docs/integrations/I000001-demo/lld/lld.md' } 'deny'
    Guard 'redaction then cat original' 'bash' @{ command = 'pwsh -NoProfile -File x/Invoke-LldPiiRedaction.ps1 -Integration I000001-demo; Get-Content docs/integrations/I000001-demo/lld/lld.md' } 'deny'
    Guard 'hash of the LLD allowed' 'bash' @{ command = 'Get-FileHash docs/integrations/I000001-demo/lld/lld.md' } 'allow'
    Guard 'view redacted LLD allowed' 'view' @{ path = 'docs/integrations/I000001-demo/lld-redacted.md' } 'allow'
    Guard 'view scaffold template allowed' 'view' @{ path = 'docs/integrations/_template/lld/README.md' } 'allow'
    $pii = Join-Path $root 'skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1'
    $lldFile = Join-Path $intDir 'lld/lld.md'
    $null = & $shell -NoProfile -File $pii -Integration I000001-demo -RepoRoot $proj
    Check 'PII gate: exit 0 on an LLD without PII' ($LASTEXITCODE -eq 0) "(exit $LASTEXITCODE)"
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop accepts a current pii-report' (-not ($r.out -and $r.out.reason -match 'PII gate|pii-report')) "$($r.out | ConvertTo-Json -Compress)"
    $lldBefore = [IO.File]::ReadAllText($lldFile)
    Add-Content $lldFile "- **Author:** Jane Doe`n| Name | Role | Email |`n|---|---|---|`n| Peter Smith | SME | peter.smith@corp.com |`nCall +44 20 7946 0958. Queue sbq-demo stays.`n`nname: amit kumar`ncard number : 1234555`nName: Inspection Lot Request"
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop flags a pii-report from an older LLD' ($r.out -and $r.out.reason -match 'older LLD') "$($r.out | ConvertTo-Json -Compress)"
    $null = & $shell -NoProfile -File $pii -Integration I000001-demo -RepoRoot $proj
    Check 'PII gate: exit 1 when PII was redacted' ($LASTEXITCODE -eq 1) "(exit $LASTEXITCODE)"
    $red = [IO.File]::ReadAllText((Join-Path $intDir 'lld-redacted.md'))
    $rep = [IO.File]::ReadAllText((Join-Path $intDir 'pii-report.json'))
    Check 'PII gate: names, e-mail and phone removed, business tokens kept' ($red -notmatch 'Jane Doe|Peter Smith|peter\.smith|7946' -and $red -match '\[PII:PERSON-\d+\]' -and $red -match 'sbq-demo' -and $red -match 'Section 4\.2') $red
    Check 'PII gate: bare "name:" person and keyed card number removed, technical Name kept' ($red -notmatch 'amit kumar|1234555' -and $red -match '\[PII:CARD-\d+\]' -and $red -match 'Name: Inspection Lot Request') $red
    Check 'PII gate: report holds no original values'($rep -notmatch 'Jane|Peter|corp\.com|7946' -and ($rep | ConvertFrom-Json).total -ge 4) $rep
    $null = & $shell -NoProfile -File $pii -Integration I000001-demo -RepoRoot $proj -MapOut (Join-Path $proj 'map.json')
    Check 'PII gate: re-identification map refused inside a git work tree' ($LASTEXITCODE -eq 2 -and -not (Test-Path (Join-Path $proj 'map.json')))
    [IO.File]::WriteAllText($lldFile, $lldBefore)
    $null = & $shell -NoProfile -File $pii -Integration I000001-demo -RepoRoot $proj
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; stop_hook_active = $true }
    Check 'agentStop allows when stop_hook_active' (-not ($r.out -and $r.out.decision -eq 'block'))
    Set-Content (Join-Path $intDir 'BLOCKED.md') 'waiting for answers'
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 't'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop allows a BLOCKED build' (-not ($r.out -and $r.out.decision -eq 'block'))

    # ---- judge output ----
    $good = '{"judge":"product","integration":"I000001","verdict":"pass","criteria":[{"id":"ACC-01","pass":true,"evidence":"wf-demo/workflow.json:/definition/triggers/t - LLD 4.2"}]}'
    $r = Invoke-Hook 'Test-JudgeOutput.ps1' @{ sessionId = 't'; agentName = 'product-judge'; response = $good }
    Check 'subagentStop accepts a valid verdict' (-not ($r.out -and $r.out.decision -eq 'block'))
    $bad = '{"judge":"product","verdict":"pass","criteria":[{"id":"ACC-01","pass":false,"evidence":""}]}'
    $r = Invoke-Hook 'Test-JudgeOutput.ps1' @{ sessionId = 't'; agentName = 'product-judge'; response = $bad }
    Check 'subagentStop rejects empty evidence / inconsistent verdict' ($r.out -and $r.out.decision -eq 'block')
    $r = Invoke-Hook 'Test-JudgeOutput.ps1' @{ sessionId = 't'; agentName = 'builder'; response = 'done' }
    Check 'subagentStop ignores non-judge agents' (-not ($r.out -and $r.out.decision -eq 'block'))

    # ---- LLD memory (runs last: it changes the LLD lock) ----
    $mem = 'docs/integrations/I000001-demo/memory'
    Guard 'direct edit of memory file' 'edit' @{ path = "$mem/lld.md"; new_str = '- status: active' } 'deny'
    Guard 'redirect into memory file' 'bash' @{ command = "echo x >> $mem/episodes.md" } 'deny'
    Guard 'Add-MemoryEntry allowed' 'bash' @{ command = "pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Add-MemoryEntry.ps1 -Integration I000001-demo -Type lesson -Scope wf-demo -Title t -Text 'use For each not splitOn' -Source s" } 'allow'
    Guard 'Get-IntegrationMemory allowed' 'bash' @{ command = 'pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Get-IntegrationMemory.ps1 -Integration I000001-demo' } 'allow'
    $am = Join-Path $dl 'Add-MemoryEntry.ps1'; $gm = Join-Path $dl 'Get-IntegrationMemory.ps1'
    $out = & $shell -NoProfile -File $gm -RepoRoot $proj -Integration I000001-demo | Out-String
    Check 'memory: empty LLD says no memory yet' ($out -match 'No memory yet') $out
    $l1 = (& $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type lesson -Scope wf-demo -Title 'splitOn fails on single object' -Text 'Partner sends an object for one record: use For each, not splitOn.' -Source 'test run' | Out-String).Trim()
    Check 'memory: lesson gets MEM id' ($l1 -eq 'MEM-I000001-001') "(got '$l1')"
    $wfText = Get-Content (Join-Path $proj "$mem/workflows/wf-demo.md") -Raw
    Check 'memory: lesson is active straight away, in the workflow file' ($wfText -match '(?m)^- status: active$' -and $wfText -match '(?m)^- lld-sha: [0-9a-f]{12}$')
    $f1 = (& $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type fact -Title 'Empty file is valid' -Text 'An empty partner file means no data and must not alert.' -Source 'Q7 answer' | Out-String).Trim()
    Check 'memory: fact is proposed, in lld.md' ($f1 -eq 'MEM-I000001-002' -and (Get-Content (Join-Path $proj "$mem/lld.md") -Raw) -match '(?m)^- status: proposed$')
    $dup = (& $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type lesson -Scope wf-demo -Title 'again' -Text 'partner sends an object for one record:  use For each, not splitOn' -Source 'x' | Out-String).Trim()
    Check 'memory: duplicate lesson not written twice' ($dup -eq 'DUPLICATE MEM-I000001-001') "(got '$dup')"
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type episode -Title 'Built wf-demo' -Outcome partial -Workflows 'wf-demo' -Text 'Gate B blocked on empty-file test; lesson MEM-I000001-001.' -Source 'session'
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type episode -Title 'no outcome' -Text 'missing the outcome parameter' -Source 'session'
    Check 'memory: episode without -Outcome rejected' ($LASTEXITCODE -eq 2)
    $fakeKey2 = 'SharedAccess' + 'Key=' + ('B' * 40)
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type fact -Title 'conn' -Text "Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=r;$fakeKey2" -Source 'x'
    Check 'memory: secret rejected' ($LASTEXITCODE -eq 2)
    $out = & $shell -NoProfile -File $gm -RepoRoot $proj -Integration I000001-demo -Workflow wf-demo | Out-String
    Check 'memory: load shows lesson, proposed fact and episode' ($out -match 'MEM-I000001-001' -and $out -match 'awaiting approval[\s\S]*MEM-I000001-002' -and $out -match 'Last 3 episodes[\s\S]*partial') $out
    $out = & $shell -NoProfile -File $gm -RepoRoot $proj -Integration I000001-demo -Workflow wf-other | Out-String
    Check 'memory: other workflow does not get wf-demo lessons' ($out -notmatch '\[wf-demo, lesson\]') $out
    Set-Content (Join-Path $intDir 'lld/lld.lock.json') ('{"sha256":"' + ('c' * 64) + '"}')
    $out = & $shell -NoProfile -File $gm -RepoRoot $proj -Integration I000001-demo -Workflow wf-demo | Out-String
    Check 'memory: LLD change flags old entries' ($out -match 'MEM-I000001-001.*LLD-CHANGED') $out
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type lesson -Scope wf-demo -Title 'corrected' -Text 'LLD v2 sends arrays only: splitOn is fine again.' -Source 'LLD v2' -Supersedes MEM-I000001-001
    $out = & $shell -NoProfile -File $gm -RepoRoot $proj -Integration I000001-demo -Workflow wf-demo | Out-String
    Check 'memory: superseded lesson no longer loaded' ($out -notmatch 'MEM-I000001-001 \[' -and $out -match 'splitOn is fine again') $out

    # sessionStart memory summary + completion gate episode check (I000001-demo has BLOCKED.md, so only the memory check applies)
    $r = Invoke-Hook 'Start-Session.ps1' @{ sessionId = 'm1'; timestamp = 0; cwd = $proj; source = 'new' }
    $ctx = "$($r.out.additionalContext)"
    Check 'sessionStart: memory summary, fact awaiting approval, session id' ($ctx -match 'memory: \d+ lesson' -and $ctx -match 'fact awaiting approval: MEM-I000001-002' -and $ctx -match '-SessionId m1') $ctx
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 'm1'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop: untouched integration needs no episode' (-not ($r.out -and $r.out.decision -eq 'block')) "$($r.out | ConvertTo-Json -Compress)"
    Add-Content (Join-Path $proj '.ledger/runs.jsonl') '{"event":"prompt","sessionId":"m1","timestamp":0,"integrations":["I000001"]}'
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 'm1'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop: blocks without an episode for this session' ($r.out -and $r.out.decision -eq 'block' -and $r.out.reason -match 'no memory episode') "$($r.out | ConvertTo-Json -Compress)"
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type episode -Title 'Build failed' -Outcome failed -Workflows 'wf-demo' -Text 'Validator failed on wf-demo trigger; not fixed.' -Source 'session' -SessionId m1
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 'm1'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop: failed episode needs a lesson' ($r.out -and $r.out.decision -eq 'block' -and $r.out.reason -match 'no lesson or known issue') "$($r.out | ConvertTo-Json -Compress)"
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000001-demo -Type known-issue -Scope wf-demo -Title 'Trigger invalid' -Text 'wf-demo trigger fails validation: waiting on partner schema.' -Source 'validator' -SessionId m1
    $r = Invoke-Hook 'Test-CompletionGate.ps1' @{ sessionId = 'm1'; timestamp = 0; cwd = $proj; stop_hook_active = $false }
    Check 'agentStop: allows once episode + known issue are recorded' (-not ($r.out -and $r.out.decision -eq 'block')) "$($r.out | ConvertTo-Json -Compress)"

    # ---- memory maintenance (own integration folders; -Now moves the clock forward) ----
    $mm = Join-Path $dl 'Invoke-MemoryMaintenance.ps1'
    foreach ($n in 'I000002-a', 'I000003-b', 'I000004-c') {
        New-Item -ItemType Directory -Force -Path (Join-Path $proj "docs/integrations/$n/lld") | Out-Null
        Set-Content (Join-Path $proj "docs/integrations/$n/lld/lld.md") "# LLD $n"
    }
    $lessonTexts = @{ 'I000002-a' = 'Partner sends a single object for one record: wrap it with createArray and use For each instead of splitOn.'
        'I000003-b' = 'Single record arrives as an object, not an array: use For each over createArray instead of splitOn.'
        'I000004-c' = 'For one record the partner sends an object: createArray plus For each instead of splitOn on the trigger.' }
    foreach ($n in $lessonTexts.Keys) { $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration $n -Type lesson -Scope wf-demo -Title 'splitOn fails on single object' -Text $lessonTexts[$n] -Source 'test' }
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000002-a -Type lesson -Scope wf-gone -Title 'old workflow lesson' -Text 'This workflow was removed from the solution later.' -Source 'test'
    $fa = (& $shell -NoProfile -File $am -RepoRoot $proj -Integration I000002-a -Type fact -Title 'Cut-off time' -Text 'Partner cut-off is 02:00 UTC per Q3 answer.' -Source 'Q3' | Out-String).Trim()
    $lp = Join-Path $proj 'docs/integrations/I000002-a/memory/lld.md'
    (Get-Content $lp -Raw) -replace '(?m)^- status: proposed$', '- status: active' | Set-Content $lp -NoNewline   # a person approves
    $null = & $shell -NoProfile -File $am -RepoRoot $proj -Integration I000002-a -Type episode -Title 'e1' -Outcome passed -Workflows wf-demo -Text 'First build passed all gates.' -Source 'session'
    $e2 = (& $shell -NoProfile -File $am -RepoRoot $proj -Integration I000002-a -Type episode -Title 'e2' -Outcome partial -Workflows 'wf-demo, wf-gone' -Text 'Second build blocked on tests.' -Source 'session' | Out-String).Trim()

    $laterIso = (Get-Date).ToUniversalTime().AddDays(200).ToString("o")
    $out = & $shell -NoProfile -File $mm -RepoRoot $proj -Now $laterIso 6>&1 | Out-String
    Check 'maintenance: exit 0 without secrets' ($LASTEXITCODE -eq 0) $out
    $sps = @(Get-ChildItem (Join-Path $proj 'docs/skill-proposals') -Filter 'SP-*-memory-*.md' -ErrorAction SilentlyContinue)
    Check 'maintenance: lesson in 3 LLDs -> one draft Skill Change Proposal' ($sps.Count -eq 1 -and (Get-Content $sps[0].FullName -Raw) -match 'MEM-I000003-001') "$out"
    $wg = Get-Content (Join-Path $proj 'docs/integrations/I000002-a/memory/workflows/wf-gone.md') -Raw
    Check 'maintenance: lesson of a removed workflow -> superseded' ($wg -match '(?m)^- status: superseded  # maintenance .*workflow wf-gone no longer exists') $wg
    $ep = Get-Content (Join-Path $proj 'docs/integrations/I000002-a/memory/episodes.md') -Raw
    Check 'maintenance: old episodes compacted into a month summary' ($ep -match '## Summary of older episodes' -and $ep -match '2 episodes \(passed 1, failed 0, blocked 0, partial 1\); workflows: wf-demo, wf-gone; ids: MEM-I000002-\d+\.\.MEM-I000002-\d+' -and $ep -notmatch '## MEM-') $ep
    $mt = Get-Content (Join-Path $proj 'docs/integrations/I000002-a/memory/MAINTENANCE.md') -Raw
    Check 'maintenance: old approved fact -> review to-do' ($mt -match "- \[ \] $fa fact recorded") $mt
    $e3 = (& $shell -NoProfile -File $am -RepoRoot $proj -Integration I000002-a -Type episode -Title 'e3' -Outcome passed -Text 'Third session after compaction.' -Source 'session' | Out-String).Trim()
    Check 'memory: ids are not reused after compaction' ((Get-IdNumber $e3) -gt (Get-IdNumber $e2)) "e2=$e2 e3=$e3"
    $out = & $shell -NoProfile -File $mm -RepoRoot $proj -Now $laterIso 6>&1 | Out-String
    Check 'maintenance: second run adds no duplicate proposal' (@(Get-ChildItem (Join-Path $proj 'docs/skill-proposals') -Filter 'SP-*-memory-*.md').Count -eq 1) $out
    # e3 is also older than 90 days at -Now: it is merged into the same month line, not added as a second line
    $ep = Get-Content (Join-Path $proj 'docs/integrations/I000002-a/memory/episodes.md') -Raw
    Check 'maintenance: compaction merges into the existing month line' ($ep -match "3 episodes \(passed 2, failed 0, blocked 0, partial 1\); workflows: wf-demo, wf-gone; ids: MEM-I000002-\d+\.\.$([regex]::Escape($e3))" -and ([regex]::Matches($ep, '(?m)^- 20\d\d-\d\d:')).Count -eq 1) $ep

    Set-Content (Join-Path $proj 'docs/integrations/I000003-b/lld/lld.lock.json') ('{"sha256":"' + ('d' * 64) + '"}')
    $null = & $shell -NoProfile -File $mm -RepoRoot $proj -Integration I000003-b 6>&1
    $wb = Get-Content (Join-Path $proj 'docs/integrations/I000003-b/memory/workflows/wf-demo.md') -Raw
    $out = & $shell -NoProfile -File $gm -RepoRoot $proj -Integration I000003-b | Out-String
    Check 'maintenance: LLD change -> stale, no longer loaded, re-record to-do' ($wb -match '(?m)^- status: stale  # maintenance .*LLD changed' -and $out -notmatch 'createArray' -and (Get-Content (Join-Path $proj 'docs/integrations/I000003-b/memory/MAINTENANCE.md') -Raw) -match 'is stale') "$wb`n$out"

    $cf = Join-Path $proj 'docs/integrations/I000004-c/memory/workflows/wf-demo.md'
    Add-Content $cf ("`n## MEM-I000004-009  pasted`n- type: lesson`n- scope: wf-demo`n- status: active`n- text: conn " + 'Account' + 'Key=' + ('Z' * 40))
    $before = Get-Content (Join-Path $proj 'docs/integrations/I000004-c/memory/MAINTENANCE.md') -Raw
    $out = & $shell -NoProfile -File $mm -RepoRoot $proj -Check 6>&1 | Out-String
    Check 'maintenance -Check: secret in memory = exit 1, nothing written' ($LASTEXITCODE -eq 1 -and $out -match 'FAIL MEM-I000004-009' -and (Get-Content (Join-Path $proj 'docs/integrations/I000004-c/memory/MAINTENANCE.md') -Raw) -eq $before) $out
}
finally {
    if (-not $Keep -and (Test-Path $tmp)) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    elseif ($Keep) { Write-Host "Kept $tmp" }
}
Write-Host "`n$pass passed, $fail failed"
if ($fail) { exit 1 }
exit 0
