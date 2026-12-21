<#
.SYNOPSIS
  Collects what the inner loop left in project repos (step 9 input): .ledger/runs.jsonl, the decision counts of every
  docs/integrations/<ID>/decisions.md and the result of the last reconciliation.md. Optionally exports sampled builds
  (LLD + generated artifacts) in the layout Invoke-OuterJudge.ps1 -Source builds reads.
.DESCRIPTION
  Read-only on the project repos. Ledger lines are untrusted data: lines that are not JSON are counted and skipped, prompts
  are masked again (Get-RedactedText) and cut to 200 characters before they go into the summary. Nothing here calls a model.
  Not collected yet: the agent-vs-merged diff (needs the PR's agent commit range; the cloud agent discards the ledger file,
  so that source is the PR itself) - see tools/learn/README.md.
  Build export (-ExportBuilds): for each integration with an LLD (docs/integrations/<ID>/lld/lld.md) copies
  <Export>/<repo>--<ID>/input/lld.md, acceptance.json (from docs/integrations/<ID>/acceptance.json when present) and artifacts/
  (src, infra, apim, functions, settings, sql when they exist). -Sample N takes at most N integrations per repo, newest
  decisions.md first. Folders larger than -MaxFiles files are refused (a wrong -Repo path must not copy a whole disk).
.PARAMETER Repo          Project repo root(s).
.PARAMETER Out           Summary file (default evals/results/ledger-summary.json).
.PARAMETER ExportBuilds  Folder to export sampled builds into.
.PARAMETER Sample        Max integrations exported per repo (default 3).
.PARAMETER MaxFiles      Refuse to export an artifacts folder with more files than this (default 2000).
.PARAMETER Root          Central repo root.
.OUTPUTS  Markdown summary on stdout and the JSON summary. Exit 0 ok, 2 bad input.
.EXAMPLE
  pwsh -NoProfile -File tools/learn/Get-LedgerRuns.ps1 -Repo ../proj-a, ../proj-b -ExportBuilds out/builds -Sample 2
#>
param(
    [Parameter(Mandatory = $true)][string[]]$Repo,
    [string]$Out = '',
    [string]$ExportBuilds = '',
    [int]$Sample = 3,
    [int]$MaxFiles = 2000,
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'OuterLoopLib.ps1')
$Root = Get-CentralRoot $Root
if (-not $Out) { $Out = Join-Path $Root 'evals/results/ledger-summary.json' }
$decLib = Join-Path $Root 'skills/governance-decision-log/scripts/DecisionLib.ps1'
if (-not (Test-Path $decLib)) { Write-Host "ERROR $decLib missing"; exit 2 }
. $decLib

$repos = New-Object System.Collections.Generic.List[object]
$exported = 0
foreach ($r in $Repo) {
    if (-not (Test-Path $r)) { Write-Host "ERROR repo not found: $r"; exit 2 }
    $rp = (Resolve-Path $r).Path
    $name = Split-Path $rp -Leaf
    $entry = [ordered]@{ repo = $name; sessions = 0; prompts = 0; errors = 0; badLines = 0; skillsVersions = @(); integrations = @() }
    $intList = New-Object System.Collections.Generic.List[object]

    $ledger = Join-Path $rp '.ledger/runs.jsonl'
    $sessions = @{}; $versions = @{}; $ledgerIds = @{}
    if (Test-Path $ledger) {
        foreach ($line in [System.IO.File]::ReadAllLines($ledger, [System.Text.Encoding]::UTF8)) {
            if (-not $line.Trim()) { continue }
            $o = $null
            try { $o = $line | ConvertFrom-Json -Depth 8 } catch { $entry.badLines++; continue }
            if (-not $o.event) { $entry.badLines++; continue }
            if ($o.sessionId) { $sessions[[string]$o.sessionId] = $true }
            if ($o.skillsVersion) { $versions[[string]$o.skillsVersion] = $true }
            if ($o.event -eq 'prompt') { $entry.prompts++; foreach ($i in @($o.integrations)) { if ($i) { $ledgerIds[[string]$i] = $true } } }
            if ($o.event -eq 'error') { $entry.errors++ }
        }
    }
    $entry.sessions = $sessions.Count
    $entry.skillsVersions = @($versions.Keys | Sort-Object)

    $intRoot = Join-Path $rp 'docs/integrations'
    $dirs = if (Test-Path $intRoot) { @(Get-ChildItem $intRoot -Directory | Where-Object { $_.Name -notlike '_*' }) } else { @() }
    $withDecisions = New-Object System.Collections.Generic.List[object]
    foreach ($d in $dirs) {
        $id = if ($d.Name -match '^([A-Z]\d{6}[A-Z]?)') { $Matches[1] } else { $d.Name }
        $dp = Join-Path $d.FullName 'decisions.md'
        $counts = [ordered]@{ total = 0; proposed = 0; approved = 0; rejected = 0; superseded = 0 }
        if (Test-Path $dp) {
            $decs = Read-Decisions $dp
            foreach ($x in $decs) {
                $counts.total++
                $st = Get-DecisionField $x 'status'
                if ($counts.Contains($st)) { $counts[$st]++ }
            }
        }
        $rec = $null
        $recPath = Join-Path $d.FullName 'reconciliation.md'
        if (Test-Path $recPath) {
            $txt = [System.IO.File]::ReadAllText($recPath, [System.Text.Encoding]::UTF8)
            if ($txt -match '(?m)^Result:\s*(PASS|FAIL)\s*\((\d+) FAIL, (\d+) WARN\)') { $rec = [ordered]@{ result = $Matches[1]; fail = [int]$Matches[2]; warn = [int]$Matches[3] } }
        }
        $lldPath = Join-Path $d.FullName 'lld/lld.md'
        $item = [ordered]@{ id = $id; folder = $d.Name; hasLld = (Test-Path $lldPath); decisions = $counts; reconciliation = $rec; inLedger = $ledgerIds.ContainsKey($id) }
        $intList.Add($item)
        if (Test-Path $dp) { $withDecisions.Add([pscustomobject]@{ dir = $d; id = $id; lld = $lldPath; mtime = (Get-Item $dp).LastWriteTimeUtc }) }
    }

    if ($ExportBuilds) {
        foreach ($u in @($withDecisions | Where-Object { Test-Path $_.lld } | Sort-Object mtime -Descending | Select-Object -First $Sample)) {
            $dest = Join-Path $ExportBuilds ("$name--$($u.id)" -replace '[^A-Za-z0-9._-]', '-')
            $art = Join-Path $dest 'artifacts'
            $srcs = @('src', 'infra', 'apim', 'functions', 'settings', 'sql' | Where-Object { Test-Path (Join-Path $rp $_) })
            $n = 0
            foreach ($s in $srcs) { $n += @(Get-ChildItem (Join-Path $rp $s) -Recurse -File -Force -ErrorAction SilentlyContinue).Count }
            if (-not $srcs.Count) { Write-Host "skip $name/$($u.id): no src/infra/apim/functions/settings/sql folder"; continue }
            if ($n -gt $MaxFiles) { Write-Host "skip $name/$($u.id): $n files exceed -MaxFiles $MaxFiles"; continue }
            New-Item -ItemType Directory -Force -Path (Join-Path $dest 'input') | Out-Null
            New-Item -ItemType Directory -Force -Path $art | Out-Null
            Copy-Item $u.lld (Join-Path $dest 'input/lld.md') -Force
            $acc = Join-Path $u.dir.FullName 'acceptance.json'
            if (Test-Path $acc) { Copy-Item $acc (Join-Path $dest 'acceptance.json') -Force }
            foreach ($s in $srcs) { Copy-Item (Join-Path $rp $s) (Join-Path $art $s) -Recurse -Force }
            $exported++
        }
    }
    $entry.integrations = $intList.ToArray()
    $repos.Add([pscustomobject]$entry)
}

$summary = [ordered]@{ schemaVersion = 1; date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd'); repos = $repos.ToArray(); exportedBuilds = $exported }
Write-Json $Out $summary

Write-Host '# Ledger and decision summary'
Write-Host ''
Write-Host '| Repo | Sessions | Prompts | Errors | Bad lines | Skills versions | Integrations | Decisions (proposed / approved) |'
Write-Host '|---|---|---|---|---|---|---|---|'
foreach ($e in $repos) {
    $p = 0; $a = 0
    foreach ($i in @($e.integrations)) { $p += $i.decisions.proposed; $a += $i.decisions.approved }
    Write-Host "| $($e.repo) | $($e.sessions) | $($e.prompts) | $($e.errors) | $($e.badLines) | $(@($e.skillsVersions) -join ', ') | $(@($e.integrations).Count) | $p / $a |"
}
Write-Host ''
Write-Host "Written to $Out. Exported builds: $exported."
exit 0
