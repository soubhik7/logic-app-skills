<#
.SYNOPSIS
  Prints the memory to load for one LLD (and optionally specific workflows), token-lean, as markdown.
  Run at gate 0, after the LLD is chosen and before planning or building. Read-only.
  Order (most useful first, cut at -MaxLines): lessons + known issues, active facts, facts awaiting approval,
  last -Episodes episodes. Skips stale and superseded entries. Entries written against an older LLD hash are
  marked LLD-CHANGED: re-check them against the current LLD before relying on them.
.PARAMETER Integration  Folder under docs/integrations.
.PARAMETER Workflow     Workflow names to load (comma separated or array). Omit = all workflows of the LLD.
.EXAMPLE
  pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Get-IntegrationMemory.ps1 -Integration I003797-teta-payroll -Workflow wf-TetaToASB-Publish
.OUTPUTS  Markdown on stdout. Exit 0 ok (also when there is no memory yet), 2 bad input.
#>
param(
    [Parameter(Mandatory)][string]$Integration,
    [string[]]$Workflow = @(),
    [int]$Episodes = 3,
    [int]$MaxLines = 80,
    [string]$RepoRoot = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'MemoryLib.ps1')
if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }
if ($Integration -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { Write-Host "ERROR bad integration folder '$Integration'"; exit 2 }
$dir = Join-Path $RepoRoot "docs/integrations/$Integration"
if (-not (Test-Path $dir)) { Write-Host "ERROR $dir not found"; exit 2 }

$wf = @($Workflow | ForEach-Object { $_ -split '\s*,\s*' } | Where-Object { $_ })
$sha = Get-LldShaShort $dir
$all = Read-AllMemory $dir
$superseded = Get-SupersededIds $all

$live = @($all | Where-Object {
        $st = Get-MemField $_ 'status'
        ($st -eq 'active' -or $st -eq 'proposed') -and -not $superseded.ContainsKey($_.id)
    })
$inScope = @($live | Where-Object {
        $sc = Get-MemField $_ 'scope'
        (Get-MemField $_ 'type') -eq 'episode' -or $sc -eq 'lld' -or $wf.Count -eq 0 -or $wf -contains $sc
    })
# newest first (higher id = later)
$inScope = @($inScope | Sort-Object { [int](($_.id -split '-')[-1]) } -Descending)

function Format-Entry($e) {
    $flag = ''
    $es = Get-MemField $e 'lld-sha'
    if ($sha -ne 'none' -and $es -and $es -ne $sha) { $flag = ' **LLD-CHANGED - re-check**' }
    $sc = Get-MemField $e 'scope'; $ty = Get-MemField $e 'type'
    if ($ty -eq 'episode') {
        $day = ((Get-MemField $e 'recorded') -split 'T')[0]
        $w = Get-MemField $e 'workflows'; if ($w) { $w = " [$w]" }
        return "- $($e.id) $day $(Get-MemField $e 'outcome')$w - $(Get-MemField $e 'text')$flag"
    }
    $l = Get-MemField $e 'links'; if ($l) { $l = " (links: $l)" }
    return "- $($e.id) [$sc, $ty] $(Get-MemField $e 'text')$l$flag"
}

$sections = @(
    @{ h = 'Lessons and known issues (apply them)'; items = @($inScope | Where-Object { @('lesson', 'known-issue') -contains (Get-MemField $_ 'type') }) },
    @{ h = 'Facts (approved)'; items = @($inScope | Where-Object { (Get-MemField $_ 'type') -eq 'fact' -and (Get-MemField $_ 'status') -eq 'active' }) },
    @{ h = 'Facts awaiting approval (do not rely on them; confirm with the user)'; items = @($inScope | Where-Object { (Get-MemField $_ 'type') -eq 'fact' -and (Get-MemField $_ 'status') -eq 'proposed' }) },
    @{ h = "Last $Episodes episodes"; items = @($inScope | Where-Object { (Get-MemField $_ 'type') -eq 'episode' } | Select-Object -First $Episodes) }
)

$scopeText = if ($wf.Count) { "lld + $($wf -join ', ')" } else { 'lld + all workflows' }
$out = New-Object System.Collections.Generic.List[string]
$out.Add("# Memory - $Integration (LLD sha $sha; scope: $scopeText)")
if (-not $inScope.Count) {
    $out.Add('No memory yet for this LLD. Record an episode at the end of the session (Add-MemoryEntry.ps1 -Type episode).')
    $out | ForEach-Object { Write-Output $_ }; exit 0
}
$cut = 0
foreach ($s in $sections) {
    if (-not $s.items.Count) { continue }
    if ($out.Count + 2 -gt $MaxLines) { $cut += $s.items.Count; continue }
    $out.Add(''); $out.Add("## $($s.h)")
    foreach ($e in $s.items) {
        if ($out.Count -ge $MaxLines) { $cut++; continue }
        $out.Add((Format-Entry $e))
    }
}
if ($cut) { $out.Add(''); $out.Add("... $cut more entries not shown (limit $MaxLines lines). Open docs/integrations/$Integration/memory/ or raise -MaxLines.") }
$out | ForEach-Object { Write-Output $_ }
exit 0
