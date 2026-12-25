<#
.SYNOPSIS
  Appends one 'status: proposed' entry to docs/integrations/<Integration>/decisions.md (inner-loop decision store).
  This is the ONLY way the agent writes decisions; the preToolUse guard blocks the agent from writing approvals.
  The next id is DEC-<ID>-<NNN> (max existing + 1). Existing entries are never changed: to change a decision,
  propose a new entry with -Supersedes.
.PARAMETER Integration  Folder name under docs/integrations (e.g. I003797-teta-payroll). The id part before the first '-' is used in DEC ids.
.PARAMETER Type         design | gate | assumption | deviation | question
.PARAMETER Evidence     LLD section / skill rule / answered question. When it cites lld.md and has no sha256, the current LLD hash is appended.
.PARAMETER Verify       Machine check (see skill governance-decision-log, decision table DLOG-DT-verify) or 'manual: <what a reviewer checks>'.
.EXAMPLE
  pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Add-DecisionEntry.ps1 -Integration I003797-teta-payroll `
    -Type design -Title 'Use sessions on sbq-teta-payroll' -Context 'LLD 4.2 requires per-employee ordering' `
    -Options '(a) sessions keyed on employeeId (b) concurrency 1 (c) no ordering' -Decision '(a)' `
    -Rationale 'keeps throughput; ordering per employee only' -Evidence 'lld.md#4.2, skill servicebus-entity-design SB-04' `
    -Affects 'infra/servicebus.bicep, src/LogicApps/app/wf-TetaToASB-Publish/workflow.json' `
    -Verify 'bicep:queue[sbq-teta-payroll].requiresSession == true'
.OUTPUTS  Prints the new id. Exit 0 ok, 2 bad input.
#>
param(
    [Parameter(Mandatory)][string]$Integration,
    [Parameter(Mandatory)][ValidateSet('design', 'gate', 'assumption', 'deviation', 'question')][string]$Type,
    [Parameter(Mandatory)][string]$Title,
    [Parameter(Mandatory)][string]$Context,
    [string]$Options = '',
    [Parameter(Mandatory)][string]$Decision,
    [Parameter(Mandatory)][string]$Rationale,
    [Parameter(Mandatory)][string]$Evidence,
    [Parameter(Mandatory)][string]$Affects,
    [Parameter(Mandatory)][string]$Verify,
    [string]$Supersedes = '',
    [string]$ProposedBy = 'agent',
    [string]$SessionId = '',
    [string]$RepoRoot = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'DecisionLib.ps1')
if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }
if ($Integration -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { Write-Host "ERROR bad integration folder '$Integration'"; exit 2 }
foreach ($pair in @(@('Title', $Title), @('Context', $Context), @('Decision', $Decision), @('Rationale', $Rationale), @('Evidence', $Evidence), @('Affects', $Affects), @('Verify', $Verify), @('Options', $Options))) {
    if ($pair[1] -match "[`r`n]") { Write-Host "ERROR -$($pair[0]) must be one line"; exit 2 }
}
if ($Type -eq 'design' -and -not $Options) { Write-Host 'ERROR design decisions need -Options (at least two)'; exit 2 }
$dir = Join-Path $RepoRoot "docs/integrations/$Integration"
if (-not (Test-Path $dir)) { Write-Host "ERROR $dir not found"; exit 2 }
$path = Join-Path $dir 'decisions.md'
$idPart = ($Integration -split '-')[0]
$existing = Read-Decisions $path
if ($Supersedes) {
    foreach ($s in (Split-DecisionList $Supersedes)) { if (-not ($existing | Where-Object { $_.id -eq $s })) { Write-Host "ERROR -Supersedes $s does not exist"; exit 2 } }
}
$max = 0
foreach ($d in $existing) { if ($d.id -match '-(\d+)$') { $max = [Math]::Max($max, [int]$Matches[1]) } }
$id = 'DEC-{0}-{1:D3}' -f $idPart, ($max + 1)

$lld = Join-Path $dir 'lld/lld.md'
if ($Evidence -match '(?i)lld(\.md)?#' -and $Evidence -notmatch '(?i)sha256' -and (Test-Path $lld)) {
    $Evidence = $Evidence -replace '(?i)(lld(\.md)?#[^\s,;]+)', ('$1 (sha256 ' + (Get-FileSha256 $lld).Substring(0, 12) + ')')
}
$ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mmZ")
$by = if ($SessionId) { "$ProposedBy (session $SessionId $ts)" } else { "$ProposedBy (session $ts)" }

$entry = @(
    '',
    "## $id  $Title",
    "- type: $Type",
    '- status: proposed',
    "- proposed-by: $by",
    "- context: $Context",
    "- options: $Options",
    "- decision: $Decision",
    "- rationale: $Rationale",
    "- evidence: $Evidence",
    "- affects: $Affects",
    "- verify: $Verify",
    '- approved-by:',
    '- approved-on:',
    "- supersedes: $Supersedes"
)
$utf8 = New-Object System.Text.UTF8Encoding $false
if (-not (Test-Path $path)) {
    $head = @("# Decisions - $Integration", '', 'Inner-loop decision store. The agent appends `status: proposed` entries (Add-DecisionEntry.ps1).',
        'A person approves by setting `status: approved`, `approved-by: @handle` and `approved-on: yyyy-mm-dd` (in this file or in the PR).',
        'Chat approval does not count. Never edit or delete an entry: supersede it.')
    [System.IO.File]::WriteAllText($path, (($head -join "`n") + "`n"), $utf8)
}
[System.IO.File]::AppendAllText($path, (($entry -join "`n") + "`n"), $utf8)
Write-Host $id
exit 0
