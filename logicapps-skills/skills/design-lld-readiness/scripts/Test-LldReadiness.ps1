<#
.SYNOPSIS
  LLD readiness gate (design-lld-readiness / B-105). Validates and scores an agent-authored readiness-input.json
  (orchestration-lld-build/assets/spec/readiness-input.schema.json) against capabilities.json 'requiredFacts',
  then writes readiness.json, READINESS.md and questions.json. The tool never reads the LLD itself: the agent
  classifies each workflow's pattern (design-lld-readiness LLDR-DT-pattern) and records one FOUND/MISSING/
  AMBIGUOUS/out-of-scope finding per requiredFact first; this tool checks completeness, scores and gates.
.PARAMETER ReadinessInput  Path of the readiness-input JSON (schemaVersion 1).
.PARAMETER OutDir          Folder to write readiness.json / READINESS.md / questions.json (e.g. docs/integrations/<id>).
                           When questions.json already exists there, previously answered/assumed/out-of-scope
                           rows are preserved (never silently dropped - LLDR-04), including the approvalId set
                           by skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1 (B-203).
.PARAMETER Root            Skills repo root (default: parent of this script's folder).
.OUTPUTS
  Markdown summary on stdout.
  Exit 0 = ready (no open BLOCKER or MAJOR; MINOR may be open/assumed).
  Exit 1 = open MAJOR facts remain (no open BLOCKER) - Gate A may proceed but must list them as open questions.
  Exit 2 = readiness-input.json is missing, not valid JSON, or fails the completeness checks below.
  Exit 3 = at least one BLOCKER fact is MISSING/AMBIGUOUS and not yet answered/assumed - Gate A must not be presented.
.EXAMPLE
  powershell -NoProfile -File skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 -ReadinessInput docs/integrations/I002659A/readiness-input.json -OutDir docs/integrations/I002659A
#>
param(
    [Parameter(Mandatory = $true)][string]$ReadinessInput,
    [string]$OutDir = '',
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
function To-Json($o) { return (($o | ConvertTo-Json -Depth 12) -replace '\\u003c', '<' -replace '\\u003e', '>' -replace '\\u0027', "'" -replace '\\u0026', '&') }
function Render([string]$tmpl, [string]$solutionId, [string]$workflowId) {
    if (-not $tmpl) { return $tmpl }
    return ($tmpl -replace '\{\{solution\}\}', $solutionId -replace '\{\{entity\}\}', $workflowId -replace '\{\{env\}\}', 'each environment')
}

$errs = New-Object System.Collections.Generic.List[string]
if (-not (Test-Path $ReadinessInput)) { Write-Host "ERROR readiness input not found: $ReadinessInput"; exit 2 }
try { $input_ = Read-Json (Resolve-Path $ReadinessInput).Path } catch { Write-Host "ERROR readiness input is not valid JSON - $($_.Exception.Message)"; exit 2 }

# ---- capability vocabulary + requiredFacts ----
$capFile = Join-Path $Root 'orchestration-lld-build\assets\capabilities.json'
$capsById = @{}
foreach ($c in @((Read-Json $capFile).capabilities)) { $capsById[$c.id] = $c }

# ---- basic input checks ----
if ($input_.schemaVersion -ne 1) { $errs.Add('schemaVersion must be 1') }
if (-not $input_.solutionId) { $errs.Add('solutionId is missing') }
if (-not $input_.lldPath) { $errs.Add('lldPath is missing') }
$workflows = @($input_.workflows)
if (-not $workflows.Count) { $errs.Add('workflows must contain at least one workflow') }
$allowedPatterns = 'file-to-queue', 'api-to-queue', 'sync-proxy', 'scheduled-pull', 'pub-sub', 'other'

foreach ($w in $workflows) {
    if (-not $w.id) { $errs.Add('a workflow is missing id'); continue }
    if ($w.pattern -notin $allowedPatterns) { $errs.Add("$($w.id): pattern '$($w.pattern)' is not one of $($allowedPatterns -join ', ')") }
    if ($w.pattern -eq 'other' -and -not $w.patternNote) { $errs.Add("$($w.id): pattern 'other' requires patternNote") }
    foreach ($capId in @($w.capabilities)) {
        if (-not $capsById.ContainsKey($capId)) { $errs.Add("$($w.id): capability '$capId' is not in capabilities.json") }
    }
    $findingsByFact = @{}
    foreach ($f in @($w.findings)) {
        if (-not $f.factId) { $errs.Add("$($w.id): a finding is missing factId"); continue }
        if ($findingsByFact.ContainsKey($f.factId)) { $errs.Add("$($w.id): duplicate finding for $($f.factId)") }
        $findingsByFact[$f.factId] = $f
        if ($f.status -notin 'FOUND', 'MISSING', 'AMBIGUOUS', 'out-of-scope') { $errs.Add("$($w.id): finding $($f.factId) has invalid status '$($f.status)'") }
        if ($f.status -eq 'FOUND' -and -not $f.lldRef) { $errs.Add("$($w.id): finding $($f.factId) is FOUND but has no lldRef (LLDR-03 - never invent an lldRef)") }
    }
    # every requiredFact of every declared capability must have exactly one finding (LLDR-02: nothing skipped)
    foreach ($capId in @($w.capabilities)) {
        $cap = $capsById[$capId]
        if (-not $cap -or -not $cap.requiredFacts) { continue }
        foreach ($rf in @($cap.requiredFacts)) {
            if (-not $findingsByFact.ContainsKey($rf.id)) { $errs.Add("$($w.id): missing a finding for required fact $($rf.id) (capability $capId)") }
        }
    }
}
if ($errs.Count) { $errs | ForEach-Object { Write-Host "ERROR $_" }; Write-Host "`nReadiness input INVALID ($($errs.Count))"; exit 2 }

# ---- previous questions.json: preserve answered/assumed/out-of-scope rows across re-runs (LLDR-04) ----
# keyed by workflow + capability + factId, since the same factId can repeat for different workflows
# (e.g. two SFTP triggers in one solution each need their own fact:trigger:sftpFileAdded:folder answer)
$prevByKey = @{}
$maxQ = 0
if ($OutDir) {
    $qPath = Join-Path $OutDir 'questions.json'
    if (Test-Path $qPath) {
        foreach ($q in @((Read-Json $qPath).questions)) {
            if (-not $q) { continue }
            $key = "$($q.workflow)|$($q.capability)|$($q.factId)"
            $prevByKey[$key] = $q
            if ($q.id -match '^Q(\d+)$') { $n = [int]$Matches[1]; if ($n -gt $maxQ) { $maxQ = $n } }
        }
    }
}

# ---- build readiness rows + questions ----
$workflowReports = New-Object System.Collections.Generic.List[object]
$questions = New-Object System.Collections.Generic.List[object]
$nextQ = $maxQ
$totalBlockerOpen = 0; $totalMajorOpen = 0; $totalMinorOpen = 0

foreach ($w in $workflows) {
    $rows = New-Object System.Collections.Generic.List[object]
    $found = 0; $applicable = 0
    $findingsByFact = @{}; foreach ($f in @($w.findings)) { $findingsByFact[$f.factId] = $f }
    foreach ($capId in @($w.capabilities)) {
        $cap = $capsById[$capId]
        foreach ($rf in @($cap.requiredFacts)) {
            $f = $findingsByFact[$rf.id]
            if ($f.status -ne 'out-of-scope') { $applicable++ }
            if ($f.status -eq 'FOUND') { $found++ }
            $row = [ordered]@{ factId = $rf.id; capability = $capId; severity = $rf.severity; status = $f.status; lldRef = $f.lldRef; notes = $f.notes }
            $rows.Add($row)
            if ($f.status -in 'MISSING', 'AMBIGUOUS') {
                $prevKey = "$($w.id)|$capId|$($rf.id)"
                $prev = $prevByKey[$prevKey]
                # an answer only counts when it is complete: 'answered' needs the answer text and who gave it, 'assumed' needs the
                # approvals.json id from Approve-AssumedDefaults.ps1 (LLDR-05); anything else stays open, with the same id (stable ids)
                $prevComplete = $prev -and (($prev.status -eq 'out-of-scope') -or
                    ($prev.status -eq 'answered' -and $prev.answer -and $prev.answeredBy) -or
                    ($prev.status -eq 'assumed' -and $prev.approvalId))
                if ($prev -and $prev.status -in 'answered', 'assumed' -and -not $prevComplete) { Write-Host "WARN $($prev.id) ($prevKey) is marked $($prev.status) but is incomplete (answered needs answer + answeredBy; assumed needs approvalId from Approve-AssumedDefaults.ps1) - kept open" }
                if ($prev -and $prevComplete) {
                    $q = [ordered]@{ id = $prev.id; workflow = $w.id; lldRef = $prev.lldRef; capability = $capId; factId = $rf.id; severity = $rf.severity; question = $prev.question; status = $prev.status }
                    foreach ($k in 'options', 'proposedDefault', 'answer', 'answeredBy', 'answeredOn', 'approvalId') { if ($prev.$k) { $q[$k] = $prev.$k } }
                } else {
                    if ($prev -and $prev.id) { $qid = $prev.id } else { $nextQ++; $qid = "Q$nextQ" }   # open questions keep their id between runs
                    $q = [ordered]@{ id = $qid; workflow = $w.id; lldRef = (Render $rf.lldSectionHint $input_.solutionId $w.id); capability = $capId; factId = $rf.id; severity = $rf.severity
                        question = (Render $rf.questionTemplate $input_.solutionId $w.id); status = 'open' }
                    if ($rf.options) { $q.options = $rf.options }
                    if ($rf.assumedDefaultAllowed) { $q.proposedDefault = $rf.assumedDefault }
                }
                $questions.Add($q)
                if ($q.status -eq 'open') {
                    switch ($rf.severity) { 'BLOCKER' { $totalBlockerOpen++ } 'MAJOR' { $totalMajorOpen++ } 'MINOR' { $totalMinorOpen++ } }
                }
            }
        }
    }
    $score = if ($applicable) { [math]::Round(100.0 * $found / $applicable, 1) } else { 100.0 }
    $workflowReports.Add([ordered]@{ id = $w.id; pattern = $w.pattern; patternNote = $w.patternNote; foundCount = $found; applicableCount = $applicable; scorePercent = $score; facts = [object[]]$rows.ToArray() })
}

$exitCode = if ($totalBlockerOpen -gt 0) { 3 } elseif ($totalMajorOpen -gt 0) { 1 } else { 0 }
$overallFound = ($workflowReports | ForEach-Object { $_.foundCount } | Measure-Object -Sum).Sum
$overallApplicable = ($workflowReports | ForEach-Object { $_.applicableCount } | Measure-Object -Sum).Sum
$overallScore = if ($overallApplicable) { [math]::Round(100.0 * $overallFound / $overallApplicable, 1) } else { 100.0 }

# ---- readiness.json ----
$readiness = [ordered]@{
    solutionId = $input_.solutionId; lldPath = $input_.lldPath
    summary    = [ordered]@{ overallScorePercent = $overallScore; blockerOpen = $totalBlockerOpen; majorOpen = $totalMajorOpen; minorOpen = $totalMinorOpen; exitCode = $exitCode }
    workflows  = [object[]]$workflowReports.ToArray()
}

# ---- READINESS.md ----
$md = New-Object System.Collections.Generic.List[string]
$md.Add("# LLD readiness - $($input_.solutionId)")
$md.Add('')
$md.Add("LLD: $($input_.lldPath)")
$md.Add("Overall score: $overallScore% | Open BLOCKER: $totalBlockerOpen | Open MAJOR: $totalMajorOpen | Open MINOR: $totalMinorOpen | Exit: $exitCode")
foreach ($w in $workflowReports) {
    $md.Add('')
    $md.Add("## $($w.id) - pattern: $($w.pattern)$(if ($w.patternNote) { " ($($w.patternNote))" }) - score: $($w.foundCount)/$($w.applicableCount) ($($w.scorePercent)%)")
    $md.Add('| Fact | Capability | Severity | Status | LLD ref | Notes |')
    $md.Add('|---|---|---|---|---|---|')
    foreach ($r in $w.facts) { $md.Add("| $($r.factId) | $($r.capability) | $($r.severity) | $($r.status) | $(if ($r.lldRef) { $r.lldRef } else { '-' }) | $(if ($r.notes) { $r.notes } else { '-' }) |") }
}
$open = @($questions | Where-Object { $_.status -eq 'open' } | Sort-Object { @{ 'BLOCKER' = 0; 'MAJOR' = 1; 'MINOR' = 2 }[$_.severity] })
if ($open.Count) {
    $md.Add('')
    $md.Add('## Open questions')
    foreach ($q in $open) { $md.Add("- [$($q.severity)] $($q.id) ($($q.capability)): $($q.question)$(if ($q.proposedDefault) { " - proposed default: $($q.proposedDefault)" })") }
}
$text = ($md -join "`n") + "`n"

if ($OutDir) {
    if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText((Join-Path $OutDir 'readiness.json'), ((To-Json $readiness) + "`n"), $utf8)
    [System.IO.File]::WriteAllText((Join-Path $OutDir 'READINESS.md'), $text, $utf8)
    $qObj = [ordered]@{ schemaVersion = 1; solutionId = $input_.solutionId; generatedFrom = (Join-Path $OutDir 'readiness.json'); questions = [object[]]$questions.ToArray() }
    [System.IO.File]::WriteAllText((Join-Path $OutDir 'questions.json'), ((To-Json $qObj) + "`n"), $utf8)
}

Write-Host $text
exit $exitCode
