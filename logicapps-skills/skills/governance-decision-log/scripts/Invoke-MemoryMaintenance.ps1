<#
.SYNOPSIS
  Nightly maintenance of per-LLD memory (docs/integrations/<ID>/memory/) - the "forgetting" and "consolidation" jobs.
  Run by the reconcile workflow (nightly: writes; pull request: -Check). Not run by the agent.
  Per integration:
    1. superseded  - an entry named in another live entry's 'supersedes' -> status superseded
    2. stale       - a fact / lesson / known issue written against an older LLD hash -> status stale
                     (Get-IntegrationMemory stops loading it; a person or the agent re-records it if still true)
    3. retired wf  - entries of a workflow that no longer exists under src/ and is not in solution.json -> superseded
    4. compaction  - episodes older than -EpisodeDays are folded into one summary line per month at the top of
                     episodes.md (counts by outcome, workflows, id range); the full text stays in git history
    5. review      - approved facts older than -FactReviewDays are listed for a person to confirm (no status change)
    6. secrets     - any entry that looks like a secret is a FAIL (a person must purge it, also from git history)
  Writes memory/MAINTENANCE.md (the to-do list the sessionStart hook shows) and changes status lines in place, with a
  '# maintenance <date>: <reason>' comment.
  Across integrations (consolidation):
    7. promotion   - similar active lessons from >= -PromoteMinLlds different LLDs become ONE draft Skill Change
                     Proposal in docs/skill-proposals/ (skill governance-skill-learning), unless a proposal already
                     names one of those lessons. A skill owner reviews it; nothing changes in a skill automatically.
.PARAMETER Check  Report only, write nothing (pull request check). Exit 1 when a secret is found.
.EXAMPLE
  pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Invoke-MemoryMaintenance.ps1 -RepoRoot .
.OUTPUTS  Report on stdout. Exit 0 ok, 1 secret found, 2 bad input.
#>
param(
    [string]$RepoRoot = '',
    [string]$Integration = '',
    [int]$EpisodeDays = 90,
    [int]$FactReviewDays = 180,
    [int]$PromoteMinLlds = 3,
    [double]$Similarity = 0.5,
    [switch]$Check,
    [datetime]$Now = [datetime]::UtcNow
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'MemoryLib.ps1')
if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }
$intRoot = Join-Path $RepoRoot 'docs/integrations'
if (-not (Test-Path $intRoot)) { Write-Host 'No docs/integrations folder - nothing to do.'; exit 0 }
if ($Integration -and $Integration -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { Write-Host "ERROR bad integration folder '$Integration'"; exit 2 }
$today = $Now.ToString('yyyy-MM-dd')
$secretFound = $false

function Get-EntryDate($e) {
    $r = ((Get-MemField $e 'recorded') -split ' ')[0]
    try { return [datetime]::ParseExact($r, "yyyy-MM-dd'T'HH:mm'Z'", [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AssumeUniversal,AdjustToUniversal') } catch { return $null }
}
function Read-Lines([string]$p) { return , ([System.Collections.Generic.List[string]]([System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8).TrimEnd("`r", "`n") -split "`r?`n")) }
function Write-Lines([string]$p, $lines) { [System.IO.File]::WriteAllText($p, (($lines -join "`n").TrimEnd("`n") + "`n"), $script:MemUtf8) }

# status line index of the entry whose header is at 1-based line $e.line
function Find-StatusLine($lines, $e) {
    for ($i = $e.line; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match '^##\s') { break }
        if ($lines[$i] -match '^\s*-\s*status:') { return $i }
    }
    return -1
}

# split an entry file into header lines and blocks (each block = one '## ...' section, trailing blank lines dropped)
function Split-Blocks($lines) {
    $head = New-Object System.Collections.Generic.List[string]
    $blocks = New-Object System.Collections.Generic.List[object]
    $cur = $null
    foreach ($l in $lines) {
        if ($l -match '^##\s') { $cur = New-Object System.Collections.Generic.List[string]; $blocks.Add($cur) }
        if ($null -ne $cur) { $cur.Add($l) } else { $head.Add($l) }   # not 'if ($cur)': an empty List is falsy
    }
    foreach ($b in $blocks) { while ($b.Count -and -not $b[$b.Count - 1].Trim()) { $b.RemoveAt($b.Count - 1) } }
    while ($head.Count -and -not $head[$head.Count - 1].Trim()) { $head.RemoveAt($head.Count - 1) }
    return @{ head = $head; blocks = $blocks }
}

$summaryRx = '^- (\d{4}-\d{2}): (\d+) episodes \(passed (\d+), failed (\d+), blocked (\d+), partial (\d+)\); workflows: (.*?); ids: (MEM-[A-Za-z0-9]+-\d+)\.\.(MEM-[A-Za-z0-9]+-\d+)$'
function Get-IdNum([string]$id) { return [int](($id -split '-')[-1]) }

$report = New-Object System.Collections.Generic.List[string]
$folders = @(Get-ChildItem $intRoot -Directory | Where-Object { $_.Name -notlike '_*' -and (-not $Integration -or $_.Name -eq $Integration) } | Sort-Object Name)
$lessonPool = New-Object System.Collections.Generic.List[object]

foreach ($d in $folders) {
    $memDir = Get-MemoryDir $d.FullName
    if (-not (Test-Path $memDir)) { continue }
    $id = $d.Name
    $sha = Get-LldShaShort $d.FullName
    $all = Read-AllMemory $d.FullName
    $sup = Get-SupersededIds ($all | Where-Object { @('active', 'proposed') -contains (Get-MemField $_ 'status') })
    $changes = New-Object System.Collections.Generic.List[string]
    $todo = New-Object System.Collections.Generic.List[string]
    $fails = New-Object System.Collections.Generic.List[string]

    # workflows that still exist (folders under src/, or named in solution.json)
    $src = Join-Path $RepoRoot 'src'
    $known = @{}
    if (Test-Path $src) { foreach ($w in @(Get-ChildItem $src -Recurse -Directory -ErrorAction SilentlyContinue)) { $known[$w.Name] = $true } }
    $sol = Join-Path $d.FullName 'solution.json'
    if (Test-Path $sol) { foreach ($m in [regex]::Matches((Get-Content $sol -Raw), '\bwf-[A-Za-z0-9._-]+')) { $known[$m.Value] = $true } }

    # ---- 1-3, 5, 6: per entry, grouped by file ----
    foreach ($file in (Get-MemoryFiles $d.FullName)) {
        $lines = Read-Lines $file
        $dirty = $false
        foreach ($e in (Read-MemoryEntries $file)) {
            $st = Get-MemField $e 'status'; $ty = Get-MemField $e 'type'; $sc = Get-MemField $e 'scope'
            $blob = ($e.fields.Values | ForEach-Object { [string]$_ }) -join "`n"
            if (Test-MemorySecret ("$($e.title)`n$blob")) { $fails.Add("$($e.id) looks like a secret - purge it from the file and from git history, then rotate the secret") }
            if (@('active', 'proposed') -notcontains $st) { continue }
            $new = $null; $why = $null
            if ($sup.ContainsKey($e.id)) { $new = 'superseded'; $why = 'superseded by a newer entry' }
            elseif ($ty -ne 'episode' -and $sha -ne 'none' -and (Get-MemField $e 'lld-sha') -and (Get-MemField $e 'lld-sha') -ne $sha) {
                $new = 'stale'; $why = "LLD changed $(Get-MemField $e 'lld-sha') -> $sha"
            }
            elseif ($ty -ne 'episode' -and $sc -ne 'lld' -and (Test-Path $src) -and -not $known.ContainsKey($sc)) {
                $new = 'superseded'; $why = "workflow $sc no longer exists"
            }
            if ($new) {
                $i = Find-StatusLine $lines $e
                if ($i -ge 0) { $lines[$i] = "- status: $new  # maintenance ${today}: $why"; $dirty = $true; $changes.Add("$($e.id) $st -> $new ($why)") }
                if ($new -eq 'stale') { $todo.Add("$($e.id) [$sc, $ty] is stale ($why): if still true, re-record it with Add-MemoryEntry.ps1 -Supersedes $($e.id); else leave it") }
                continue
            }
            if ($ty -eq 'fact' -and $st -eq 'active') {
                $dt = Get-EntryDate $e
                if ($dt -and $dt -lt $Now.AddDays(-$FactReviewDays)) { $todo.Add("$($e.id) fact recorded $($dt.ToString('yyyy-MM-dd')) - still true? Re-record it (-Supersedes) or set status: superseded") }
            }
            if (@('lesson', 'known-issue') -contains $ty -and $st -eq 'active') { $lessonPool.Add([pscustomobject]@{ integration = $id; entry = $e }) }
            # facts awaiting approval are listed by the sessionStart hook, not repeated here
        }
        if ($dirty -and -not $Check) { Write-Lines $file $lines }
    }

    # ---- 4: compact old episodes ----
    $epFile = Join-Path $memDir 'episodes.md'
    if (Test-Path $epFile) {
        $parts = Split-Blocks (Read-Lines $epFile)
        $cutoff = $Now.AddDays(-$EpisodeDays)
        $months = [ordered]@{}
        $keep = New-Object System.Collections.Generic.List[object]
        $summaryLines = New-Object System.Collections.Generic.List[string]
        foreach ($b in $parts.blocks) {
            if ($b[0] -match '^##\s+Summary of older episodes') { foreach ($l in $b) { if ($l -match '^- ') { $summaryLines.Add($l) } }; continue }
            $e = (ConvertFrom-MemoryLines $b $epFile) | Select-Object -First 1
            $dt = if ($e) { Get-EntryDate $e } else { $null }
            if ($e -and (Get-MemField $e 'type') -eq 'episode' -and $dt -and $dt -lt $cutoff) {
                $m = $dt.ToString('yyyy-MM')
                if (-not $months.Contains($m)) { $months[$m] = @{ n = 0; passed = 0; failed = 0; blocked = 0; partial = 0; wf = @{}; lo = $e.id; hi = $e.id } }
                $s = $months[$m]; $s.n++
                $o = Get-MemField $e 'outcome'; if ($s.ContainsKey($o)) { $s[$o]++ }
                foreach ($w in ((Get-MemField $e 'workflows') -split '\s*,\s*' | Where-Object { $_ })) { $s.wf[$w] = $true }
                if ((Get-IdNum $e.id) -lt (Get-IdNum $s.lo)) { $s.lo = $e.id }
                if ((Get-IdNum $e.id) -gt (Get-IdNum $s.hi)) { $s.hi = $e.id }
            } else { $keep.Add($b) }
        }
        if ($months.Count) {
            # merge with existing summary lines of the same month
            $merged = [ordered]@{}
            foreach ($l in $summaryLines) {
                if ($l -match $summaryRx) {
                    $merged[$Matches[1]] = @{ n = [int]$Matches[2]; passed = [int]$Matches[3]; failed = [int]$Matches[4]; blocked = [int]$Matches[5]; partial = [int]$Matches[6]
                        wf = @{}; lo = $Matches[8]; hi = $Matches[9] }
                    foreach ($w in ($Matches[7] -split '\s*,\s*' | Where-Object { $_ -and $_ -ne '-' })) { $merged[$Matches[1]].wf[$w] = $true }
                }
            }
            foreach ($m in $months.Keys) {
                $s = $months[$m]
                if ($merged.Contains($m)) {
                    $t = $merged[$m]
                    foreach ($k in 'n', 'passed', 'failed', 'blocked', 'partial') { $t[$k] += $s[$k] }
                    foreach ($w in $s.wf.Keys) { $t.wf[$w] = $true }
                    if ((Get-IdNum $s.lo) -lt (Get-IdNum $t.lo)) { $t.lo = $s.lo }
                    if ((Get-IdNum $s.hi) -gt (Get-IdNum $t.hi)) { $t.hi = $s.hi }
                } else { $merged[$m] = $s }
                $changes.Add("compacted $($s.n) episode(s) of $m into the summary")
            }
            $sum = New-Object System.Collections.Generic.List[string]
            $sum.Add('## Summary of older episodes')
            $sum.Add("Episodes older than $EpisodeDays days, one line per month (full text in git history). Written by Invoke-MemoryMaintenance.ps1.")
            foreach ($m in ($merged.Keys | Sort-Object)) {
                $t = $merged[$m]
                $wfs = if ($t.wf.Count) { (@($t.wf.Keys) | Sort-Object) -join ', ' } else { '-' }
                $sum.Add("- ${m}: $($t.n) episodes (passed $($t.passed), failed $($t.failed), blocked $($t.blocked), partial $($t.partial)); workflows: $wfs; ids: $($t.lo)..$($t.hi)")
            }
            $out = New-Object System.Collections.Generic.List[string]
            foreach ($l in $parts.head) { $out.Add($l) }
            $out.Add(''); foreach ($l in $sum) { $out.Add($l) }
            foreach ($b in $keep) { $out.Add(''); foreach ($l in $b) { $out.Add($l) } }
            if (-not $Check) { Write-Lines $epFile $out }
        }
    }

    if ($fails.Count) { $secretFound = $true }
    $result = if ($fails.Count) { 'FAIL' } elseif ($todo.Count) { 'TODO' } else { 'OK' }
    $rep = New-Object System.Collections.Generic.List[string]
    $rep.Add("# Memory maintenance - $id"); $rep.Add('')
    $rep.Add("Result: $result - $($changes.Count) change(s), $($todo.Count) to do, $($fails.Count) fail(s). LLD sha $sha. Run $today by Invoke-MemoryMaintenance.ps1 (do not edit).")
    if ($fails.Count) { $rep.Add(''); $rep.Add('## Fail'); foreach ($x in $fails) { $rep.Add("- [ ] $x") } }
    if ($todo.Count) { $rep.Add(''); $rep.Add('## To do'); foreach ($x in $todo) { $rep.Add("- [ ] $x") } }
    if ($changes.Count) { $rep.Add(''); $rep.Add('## Changed this run'); foreach ($x in $changes) { $rep.Add("- $x") } }
    if (-not $Check) { Write-Lines (Join-Path $memDir 'MAINTENANCE.md') $rep }
    $report.Add("${id}: $result ($($changes.Count) changed, $($todo.Count) to do, $($fails.Count) fail)")
    foreach ($x in $fails) { $report.Add("  FAIL $x") }
    foreach ($x in $changes) { $report.Add("  changed $x") }
}

# ---- 7: promote lessons seen in several LLDs to one draft Skill Change Proposal ----
$stop = @{}
foreach ($w in ('the', 'and', 'for', 'not', 'use', 'with', 'when', 'this', 'that', 'from', 'into', 'are', 'was', 'were', 'has', 'have', 'than', 'then', 'only', 'one', 'all', 'any', 'its', 'our', 'but', 'via', 'per', 'must', 'should', 'instead', 'always', 'never')) { $stop[$w] = $true }
function Get-Tokens([string]$t) {
    $set = @{}
    foreach ($m in [regex]::Matches($t.ToLower(), '[a-z0-9][a-z0-9._-]{2,}')) { if (-not $stop.ContainsKey($m.Value)) { $set[$m.Value] = $true } }
    return $set
}
function Get-Jaccard($a, $b) {
    if (-not $a.Count -or -not $b.Count) { return 0 }
    $inter = 0; foreach ($k in $a.Keys) { if ($b.ContainsKey($k)) { $inter++ } }
    return $inter / ($a.Count + $b.Count - $inter)
}
$pool = $lessonPool.ToArray()
$tok = @($pool | ForEach-Object { Get-Tokens "$($_.entry.title) $(Get-MemField $_.entry 'text')" })
$parent = @(0..([Math]::Max(0, $pool.Count - 1)))
function Find-Root([int]$i) { while ($parent[$i] -ne $i) { $i = $parent[$i] }; return $i }
for ($i = 0; $i -lt $pool.Count; $i++) {
    for ($j = $i + 1; $j -lt $pool.Count; $j++) {
        if ($pool[$i].integration -eq $pool[$j].integration) { continue }
        if ((Get-Jaccard $tok[$i] $tok[$j]) -ge $Similarity) { $ri = Find-Root $i; $rj = Find-Root $j; if ($ri -ne $rj) { $parent[$rj] = $ri } }
    }
}
$clusters = @{}
for ($i = 0; $i -lt $pool.Count; $i++) { $r = Find-Root $i; if (-not $clusters.ContainsKey($r)) { $clusters[$r] = New-Object System.Collections.Generic.List[object] }; $clusters[$r].Add($pool[$i]) }
$spDir = Join-Path $RepoRoot 'docs/skill-proposals'
$existingSp = if (Test-Path $spDir) { (@(Get-ChildItem $spDir -Filter '*.md' -File | ForEach-Object { Get-Content $_.FullName -Raw }) -join "`n") } else { '' }
foreach ($c in $clusters.Values) {
    $ints = @($c | ForEach-Object { $_.integration } | Select-Object -Unique)
    if ($ints.Count -lt $PromoteMinLlds) { continue }
    $ids = @($c | ForEach-Object { $_.entry.id })
    if (@($ids | Where-Object { $existingSp -match [regex]::Escape($_) }).Count) { $report.Add("promotion: lessons $($ids -join ', ') already in a proposal - skipped"); continue }
    $first = $c[0].entry
    $slug = (($first.title.ToLower() -replace '[^a-z0-9]+', '-').Trim('-'))
    if ($slug.Length -gt 40) { $slug = $slug.Substring(0, 40).Trim('-') }
    $name = "SP-$($Now.ToString('yyyyMMdd'))-memory-$slug"
    $doc = New-Object System.Collections.Generic.List[string]
    $doc.Add("# $name"); $doc.Add('')
    $doc.Add('| Field | Value |'); $doc.Add('|---|---|')
    $doc.Add('| Type | AMEND or NEW (skill owner decides) |')
    $doc.Add('| Status | DRAFT - needs skill owner review |')
    $doc.Add("| Raised by | Invoke-MemoryMaintenance.ps1 (lesson seen in $($ints.Count) LLDs) |")
    $doc.Add('| Affected skills | <TODO: skill owner - which skill/rule should have prevented this> |')
    $doc.Add(''); $doc.Add('## 1. Problem')
    $doc.Add("The same lesson was recorded independently for $($ints.Count) integrations, so the skills do not cover it yet:"); $doc.Add('')
    foreach ($x in $c) { $doc.Add("- $($x.entry.id) ($($x.integration), $(Get-MemField $x.entry 'scope'), $(Get-MemField $x.entry 'type')): $(Get-MemField $x.entry 'text')") }
    $doc.Add(''); $doc.Add('## 2. Proposed change'); $doc.Add('<TODO: rule text to add or amend, with the rule id.>')
    $doc.Add(''); $doc.Add('## 3. New eval case'); $doc.Add('<TODO: a case that reproduces the failure the lessons describe; it must fail without the change and pass with it.>')
    $doc.Add(''); $doc.Add('## 4. Evidence'); foreach ($x in $c) { $doc.Add("- docs/integrations/$($x.integration)/memory/ $($x.entry.id) (links: $(Get-MemField $x.entry 'links'))") }
    if (-not $Check) {
        if (-not (Test-Path $spDir)) { New-Item -ItemType Directory -Force -Path $spDir | Out-Null }
        Write-Lines (Join-Path $spDir "$name.md") $doc
    }
    $report.Add("promotion: $name from $($ids -join ', ')")
}

$mode = if ($Check) { 'check (no files written)' } else { 'write' }
Write-Host "Memory maintenance $today - $mode - $($folders.Count) integration folder(s)"
foreach ($l in $report) { Write-Host $l }
if ($secretFound) { exit 1 }
exit 0
