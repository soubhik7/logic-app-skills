<#
.SYNOPSIS
  Clusters the failures the outer judge found (step 9, loop step "Attribute"): one cluster per skill rule that should have
  prevented the failure, or per criterion when no rule covers it (gap). Writes learning/failure-clusters/<id>.json + .md.
.DESCRIPTION
  Input: run.json files from Invoke-OuterJudge.ps1 -Mode Grade (a file, or a folder searched recursively). Runs with
  counted=false (judge not calibrated) are skipped and reported: their scores do not count (JDG-06).
  Merging is idempotent: an occurrence is identified by run + build + criterion, so feeding the same run twice changes
  nothing. Cluster status and proposal link are kept; a closed cluster whose failure shows up again becomes 'reopened'.
  A cluster is ready for a Skill Change Proposal when it was seen on at least -MinBuilds distinct builds (default 2).
  Failures on baseline-unreviewed golden cases are stored but do not count toward that threshold unless
  -IncludeUnreviewed: their expected output was never checked by a person, so a miss there can be the case's fault.
  Attribution came from a model and was already checked against the real skills/rules by Invoke-OuterJudge; this script
  re-checks it and turns an unknown skill/rule into a gap.
.PARAMETER Runs               run.json file(s) or folder(s).
.PARAMETER MinBuilds          Distinct builds needed before a cluster is ready (default 2).
.PARAMETER IncludeUnreviewed  Count baseline-unreviewed golden builds toward the threshold.
.PARAMETER Out                Cluster folder (default learning/failure-clusters).
.PARAMETER Root               Central repo root.
.OUTPUTS  Markdown summary on stdout. Exit 0 ok, 2 bad input.
.EXAMPLE
  pwsh -NoProfile -File tools/learn/Group-Failures.ps1 -Runs evals/results/outer
#>
param(
    [Parameter(Mandatory = $true)][string[]]$Runs,
    [int]$MinBuilds = 2,
    [switch]$IncludeUnreviewed,
    [string]$Out = '',
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'OuterLoopLib.ps1')
$Root = Get-CentralRoot $Root
if (-not $Out) { $Out = Join-Path $Root 'learning/failure-clusters' }
$index = Get-SkillRuleIndex $Root

$files = New-Object System.Collections.Generic.List[string]
foreach ($r in $Runs) {
    if (-not (Test-Path $r)) { Write-Host "ERROR not found: $r"; exit 2 }
    if ((Get-Item $r).PSIsContainer) { foreach ($f in (Get-ChildItem $r -Recurse -Filter 'run.json' -File | Sort-Object FullName)) { $files.Add($f.FullName) } }
    else { $files.Add((Resolve-Path $r).Path) }
}
if (-not $files.Count) { Write-Host 'ERROR no run.json found'; exit 2 }

# existing clusters
$clusters = @{}
if (Test-Path $Out) {
    foreach ($f in (Get-ChildItem $Out -Filter 'FC-*.json' -File)) { $c = Read-Json $f.FullName; $clusters[[string]$c.key] = $c }
}

$skipped = New-Object System.Collections.Generic.List[string]
$added = 0; $seenAlready = 0; $touched = @{}
foreach ($f in $files) {
    $run = $null
    try { $run = Read-Json $f } catch { Write-Host "ERROR $f is not valid JSON"; exit 2 }
    if ($run.schemaVersion -ne 1 -or -not $run.runId) { Write-Host "ERROR $f is not an outer-judge run.json"; exit 2 }
    if ($run.counted -ne $true) { $skipped.Add("$($run.runId): $($run.calibration)"); continue }
    foreach ($x in @($run.failures)) {
        $attr = Resolve-Attribution ([string]$x.attribution) $index
        $key = Get-ClusterKey $attr ([string]$x.criterion)
        $occKey = "$($run.runId)|$($x.build)|$($x.criterion)"
        if (-not $clusters.ContainsKey($key)) {
            $id = 'FC-' + (Get-Slug $key)
            $clusters[$key] = [pscustomobject][ordered]@{
                schemaVersion = 1; id = $id; key = $key
                gap = ($attr.kind -ne 'rule'); skill = $attr.skill; rule = $attr.rule; criterion = $(if ($attr.kind -ne 'rule') { [string]$x.criterion } else { $null })
                status = 'open'; proposal = $null; firstSeen = $null; lastSeen = $null; builds = @(); occurrences = @()
            }
        }
        $c = $clusters[$key]
        if (@($c.occurrences | Where-Object { "$($_.run)|$($_.build)|$($_.criterion)" -eq $occKey }).Count) { $seenAlready++; continue }
        $day = Format-Day $run.date
        $c.occurrences = @($c.occurrences) + [pscustomobject][ordered]@{
            run = [string]$run.runId; date = $day; build = [string]$x.build; source = [string]$x.source; reviewStatus = [string]$x.reviewStatus
            criterion = [string]$x.criterion; check = [string]$x.check; skillsVersion = [string]$x.skillsVersion
            evidence = (ConvertTo-SafeEvidence ([string]$x.evidence))
        }
        $c.builds = @(@($c.builds) + [string]$x.build | Select-Object -Unique)
        if (-not $c.firstSeen -or $day -lt (Format-Day $c.firstSeen)) { $c.firstSeen = $day }
        if (-not $c.lastSeen -or $day -gt (Format-Day $c.lastSeen)) { $c.lastSeen = $day }
        if ($c.status -eq 'closed') { $c.status = 'reopened' }
        $touched[$key] = $true; $added++
    }
}

$ready = New-Object System.Collections.Generic.List[object]
foreach ($key in ($clusters.Keys | Sort-Object)) {
    $c = $clusters[$key]
    $c.firstSeen = Format-Day $c.firstSeen; $c.lastSeen = Format-Day $c.lastSeen
    if ($touched.ContainsKey($key)) { Write-ClusterFiles $Out $c }
    $counting = @($c.occurrences | Where-Object { $IncludeUnreviewed -or $_.reviewStatus -ne 'baseline-unreviewed' } | ForEach-Object { $_.build } | Select-Object -Unique)
    if ($counting.Count -ge $MinBuilds -and $c.status -in 'open', 'reopened') { $ready.Add([pscustomobject]@{ id = $c.id; key = $key; builds = $counting.Count; gap = $c.gap }) }
}

Write-Host '# Failure clusters'
Write-Host ''
Write-Host "$($files.Count) run file(s), $added new occurrence(s), $seenAlready already known, $($clusters.Count) cluster(s) in total, written to $Out."
foreach ($s in $skipped) { Write-Host "- skipped (not counted): $s" }
Write-Host ''
if ($ready.Count) {
    Write-Host "Ready for a Skill Change Proposal (>= $MinBuilds distinct builds$(if (-not $IncludeUnreviewed) { ', unreviewed golden cases not counted' })):"
    foreach ($r in $ready) { Write-Host "- $($r.id): $($r.key), $($r.builds) build(s)$(if ($r.gap) { ' [gap]' })" }
    Write-Host ''
    Write-Host 'Next: tools/learn/New-SkillChangeProposal.ps1 -Cluster <id>'
}
else { Write-Host 'No cluster is ready for a proposal.' }
exit 0
