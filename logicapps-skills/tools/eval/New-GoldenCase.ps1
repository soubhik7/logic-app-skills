<#
.SYNOPSIS
  Creates or refreshes a golden evaluation case under evals/golden/<Id>/ (B-601/B-602): the LLD, the workflow spec, optional solution
  spec / readiness input / answers, and the structural part of the expected output (wf-*/workflow.json, connections.json, settings,
  host.json - Artifacts, binaries and reports are left out to keep the corpus small).
  A new case is written with reviewStatus 'baseline-unreviewed': the expected output is only a regression baseline until a person
  has reviewed it against the LLD and set reviewStatus to 'reviewed' (with reviewedBy / reviewedOn) in case.json.
.PARAMETER Id               Case id, usually the interface id (e.g. I002659A).
.PARAMETER Title            Short title.
.PARAMETER Patterns         Integration pattern(s) the case covers (file-to-queue, api-to-queue, sync-proxy, pub-sub, scheduled-pull).
.PARAMETER Lld              LLD file.
.PARAMETER Project          Reviewed/generated Logic App project folder (the expected output).
.PARAMETER Spec             Workflow spec JSON (input of New-LogicAppFromSpec.ps1).
.PARAMETER Solution         Optional solution.json.
.PARAMETER ReadinessInput   Optional readiness-input JSON (readiness-input.schema.json); required for the readiness metrics.
.PARAMETER Questions        Optional questions.json with the answers the user gave.
.PARAMETER Root             Skills repo root (default: parent of this script's folder).
.PARAMETER Force            Overwrite an existing case (resets reviewStatus unless -KeepReview).
.PARAMETER KeepReview       With -Force, keep the existing reviewStatus/reviewedBy/reviewedOn.
.EXAMPLE
  powershell -NoProfile -File tools/eval/New-GoldenCase.ps1 -Id I002659A -Title "Lucernex journal entry" -Patterns file-to-queue,pub-sub -Lld "..\src\Interfaces\Business Requirement\LLD AIS - I002659A - Lucernex - Fixed Assets.md" -Project ..\src\Interfaces\generated\lucernex-journalentry -Spec ..\spec\lucernex-journalentry.spec.json
#>
param(
    [Parameter(Mandatory = $true)][string]$Id,
    [Parameter(Mandatory = $true)][string]$Title,
    [Parameter(Mandatory = $true)][string[]]$Patterns,
    [Parameter(Mandatory = $true)][string]$Lld,
    [Parameter(Mandatory = $true)][string]$Project,
    [Parameter(Mandatory = $true)][string]$Spec,
    [string]$Solution = '',
    [string]$ReadinessInput = '',
    [string]$Questions = '',
    [string]$Root = '',
    [switch]$Force,
    [switch]$KeepReview
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
if ($Id -notmatch '^[A-Za-z0-9._-]+$') { Write-Host "ERROR bad case id '$Id'"; exit 2 }
foreach ($p in @($Lld, $Project, $Spec) + @($Solution, $ReadinessInput, $Questions | Where-Object { $_ })) { if (-not (Test-Path $p)) { Write-Host "ERROR not found: $p"; exit 2 } }
$utf8 = New-Object System.Text.UTF8Encoding $false
$dir = Join-Path $Root "evals\golden\$Id"
$casePath = Join-Path $dir 'case.json'
$prevReview = $null
if (Test-Path $casePath) {
    if (-not $Force) { Write-Host "ERROR case $Id already exists (use -Force to refresh; the review status is reset unless -KeepReview)"; exit 2 }
    if ($KeepReview) { $prevReview = [System.IO.File]::ReadAllText($casePath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
    Remove-Item (Join-Path $dir 'expected') -Recurse -Force -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Force -Path (Join-Path $dir 'expected') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dir 'input') | Out-Null
Copy-Item $Lld (Join-Path $dir 'input\lld.md') -Force
Copy-Item $Spec (Join-Path $dir 'input\spec.json') -Force
if ($Solution) { Copy-Item $Solution (Join-Path $dir 'input\solution.json') -Force }
if ($ReadinessInput) { Copy-Item $ReadinessInput (Join-Path $dir 'input\readiness-input.json') -Force }
if ($Questions) { Copy-Item $Questions (Join-Path $dir 'input\questions.json') -Force }
$acc = Join-Path $dir 'acceptance.json'
if (-not (Test-Path $acc)) { Copy-Item (Join-Path $Root 'evals\golden\_template\acceptance.json') $acc }
$proj = (Resolve-Path $Project).Path
foreach ($f in 'connections.json', 'host.json', 'Devsettings.json', 'QAsettings.json', 'Stagesettings.json', 'Prodsettings.json', 'DRsettings.json') {
    if (Test-Path (Join-Path $proj $f)) { Copy-Item (Join-Path $proj $f) (Join-Path $dir "expected\$f") -Force }
}
$wfNames = @()
foreach ($w in Get-ChildItem $proj -Directory -Filter 'wf-*') {
    if (Test-Path (Join-Path $w.FullName 'workflow.json')) {
        New-Item -ItemType Directory -Force -Path (Join-Path $dir "expected\$($w.Name)") | Out-Null
        Copy-Item (Join-Path $w.FullName 'workflow.json') (Join-Path $dir "expected\$($w.Name)\workflow.json") -Force
        $wfNames += $w.Name
    }
}
$case = [ordered]@{
    id = $Id; title = $Title; patterns = @($Patterns)
    lld = 'lld.md'; spec = 'spec.json'
    solution = $(if ($Solution) { 'solution.json' } else { $null })
    readinessInput = $(if ($ReadinessInput) { 'readiness-input.json' } else { $null })
    answers = $(if ($Questions) { 'questions.json' } else { $null })
    expected = 'expected'; workflows = @($wfNames)
    reviewStatus = $(if ($prevReview) { $prevReview.reviewStatus } else { 'baseline-unreviewed' })
    reviewedBy = $(if ($prevReview) { $prevReview.reviewedBy } else { $null })
    reviewedOn = $(if ($prevReview) { $prevReview.reviewedOn } else { $null })
    createdOn = (Get-Date).ToString('yyyy-MM-dd')
}
[System.IO.File]::WriteAllText($casePath, ((($case | ConvertTo-Json -Depth 6) -replace '\\u0027', "'") + "`n"), $utf8)
Write-Host "Golden case $Id written to $dir ($($wfNames.Count) workflow(s), review: $($case.reviewStatus))"
exit 0
