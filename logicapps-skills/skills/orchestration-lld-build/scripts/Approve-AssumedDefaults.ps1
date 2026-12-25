<#
.SYNOPSIS
  Clarification-loop sign-off (design-lld-readiness LLDR-05, B-203). Accepts one or more open MINOR
  questions.json rows as ASSUMED-DEFAULT, flips them to status 'assumed' (answer = the fact's proposedDefault,
  answeredBy = the approver, answeredOn = the timestamp) and appends a matching row to approvals.json
  (orchestration-lld-build/assets/spec/approvals.schema.json). BLOCKER/MAJOR facts are never auto-assumed here -
  they need an explicit -Answer via the normal clarification loop (editing questions.json), not this tool.
  Re-running skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 afterwards preserves these rows (LLDR-04) and the open-MINOR count drops.
.PARAMETER QuestionsPath  Path of docs/integrations/<id>/questions.json.
.PARAMETER QuestionIds    One or more question ids (e.g. Q5,Q7) to approve. Omit with -All to approve every
                          currently open MINOR question that has a proposedDefault.
.PARAMETER All            Approve every open MINOR question with a proposedDefault (skips any without one).
.PARAMETER Approver       Name/role of the person signing off. Required - never a literal 'ASSUMED-DEFAULT'.
.PARAMETER ApprovedOn     ISO 8601 date/time; default is now (UTC).
.PARAMETER OutDir         Folder for approvals.json; default is the folder containing QuestionsPath.
.OUTPUTS
  Exit 0 = every requested row approved (or -All found none eligible - reported, not an error).
  Exit 2 = questions.json missing/invalid, a requested id does not exist, is not open+MINOR, or has no proposedDefault.
.EXAMPLE
  powershell -NoProfile -File skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1 -QuestionsPath docs/integrations/I002659A/questions.json -QuestionIds Q9,Q11 -Approver "Jane Doe (Integration Lead)"
#>
param(
    [Parameter(Mandatory = $true)][string]$QuestionsPath,
    [string[]]$QuestionIds = @(),
    [switch]$All,
    [Parameter(Mandatory = $true)][string]$Approver,
    [string]$ApprovedOn = '',
    [string]$OutDir = ''
)
$ErrorActionPreference = 'Stop'
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
function To-Json($o) { return (($o | ConvertTo-Json -Depth 12) -replace '\\u003c', '<' -replace '\\u003e', '>' -replace '\\u0027', "'" -replace '\\u0026', '&') }

if (-not (Test-Path $QuestionsPath)) { Write-Host "ERROR questions file not found: $QuestionsPath"; exit 2 }
try { $qFile = Read-Json (Resolve-Path $QuestionsPath).Path } catch { Write-Host "ERROR questions.json is not valid JSON - $($_.Exception.Message)"; exit 2 }
if (-not $QuestionIds.Count -and -not $All) { Write-Host 'ERROR specify -QuestionIds or -All'; exit 2 }
if (-not $Approver.Trim()) { Write-Host 'ERROR -Approver is required (name/role of the person signing off, not an agent)'; exit 2 }
if (-not $OutDir) { $OutDir = Split-Path (Resolve-Path $QuestionsPath).Path -Parent }
if (-not $ApprovedOn) { $ApprovedOn = (Get-Date).ToUniversalTime().ToString('o') }

$questions = @($qFile.questions)
$targets = if ($QuestionIds.Count) {
    foreach ($id in $QuestionIds) {
        $q = $questions | Where-Object { $_.id -eq $id } | Select-Object -First 1
        if (-not $q) { Write-Host "ERROR question $id not found in $QuestionsPath"; exit 2 }
        $q
    }
} else {
    @($questions | Where-Object { $_.status -eq 'open' -and $_.severity -eq 'MINOR' -and $_.proposedDefault })
}

$errs = New-Object System.Collections.Generic.List[string]
foreach ($q in $targets) {
    if ($q.status -ne 'open') { $errs.Add("$($q.id) is not open (status '$($q.status)') - already answered/assumed/out-of-scope"); continue }
    if ($q.severity -ne 'MINOR') { $errs.Add("$($q.id) is severity $($q.severity) - only MINOR facts may be accepted as ASSUMED-DEFAULT (LLDR-02/LLDR-05); answer it explicitly instead") ; continue }
    if (-not $q.proposedDefault) { $errs.Add("$($q.id) has no proposedDefault - nothing to assume; answer it explicitly instead") }
}
if ($errs.Count) { $errs | ForEach-Object { Write-Host "ERROR $_" }; Write-Host "`nNothing approved ($($errs.Count) problem(s))"; exit 2 }

if (-not $targets.Count) {
    Write-Host 'No open MINOR question has a proposedDefault - nothing to approve.'
    exit 0
}

# ---- load/append approvals.json (never overwrite existing rows) ----
$approvalsPath = Join-Path $OutDir 'approvals.json'
$existingApprovals = @(); $existingGates = @()
$solutionId = $qFile.solutionId
$maxA = 0
if (Test-Path $approvalsPath) {
    $prevA = Read-Json $approvalsPath
    $existingApprovals = @($prevA.approvals); $existingGates = @($prevA.gates | Where-Object { $_ })
    foreach ($a in $existingApprovals) { if ($a.id -match '^A(\d+)$') { $n = [int]$Matches[1]; if ($n -gt $maxA) { $maxA = $n } } }
}

$newApprovals = New-Object System.Collections.Generic.List[object]
foreach ($q in $targets) {
    $maxA++
    $approvalId = "A$maxA"
    $newApprovals.Add([ordered]@{
        id = $approvalId; questionId = $q.id; workflow = $q.workflow; capability = $q.capability; factId = $q.factId
        severity = 'MINOR'; value = $q.proposedDefault; approver = $Approver; approvedOn = $ApprovedOn
    })
    $q.status = 'assumed'
    foreach ($prop in 'answer', 'answeredBy', 'answeredOn', 'approvalId') {
        $value = switch ($prop) { 'answer' { $q.proposedDefault } 'answeredBy' { $Approver } 'answeredOn' { $ApprovedOn } 'approvalId' { $approvalId } }
        if ($q.PSObject.Properties.Name -contains $prop) { $q.$prop = $value } else { $q | Add-Member -NotePropertyName $prop -NotePropertyValue $value -Force }
    }
}

$allApprovals = [object[]]($existingApprovals + [object[]]$newApprovals.ToArray())
$approvalsObj = [ordered]@{ schemaVersion = 1; solutionId = $solutionId; approvals = $allApprovals }
if ($existingGates.Count) { $approvalsObj.gates = $existingGates }

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($approvalsPath, ((To-Json $approvalsObj) + "`n"), $utf8)
[System.IO.File]::WriteAllText((Resolve-Path $QuestionsPath).Path, ((To-Json $qFile) + "`n"), $utf8)

Write-Host "Approved $($targets.Count) question(s): $(($targets | ForEach-Object { $_.id }) -join ', ')"
Write-Host "approvals.json: $approvalsPath"
exit 0
