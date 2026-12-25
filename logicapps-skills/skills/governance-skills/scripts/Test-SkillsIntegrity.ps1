<#
.SYNOPSIS
  Verifies that the synced governance files are exactly what the central repository published
  (no edited, added or missing files) and that they match the project's .skills-lock.json.
.PARAMETER Root           Folder that holds skills/, agents/, instructions/, prompts/, hooks/ and skills-manifest.json:
                          the project's .github folder, or the central repo root. Default: three levels above this script
                          (scripts -> skill -> skills -> root).
.PARAMETER ReferencePath  Optional clean checkout of the central repo at the pinned ref; its manifest is the authority
                          (use this in CI - a local manifest alone can be edited together with the files).
.PARAMETER Quiet          Print only problems (used by the sessionStart hook).
.EXAMPLE
  pwsh -NoProfile -File .github/skills/governance-skills/scripts/Test-SkillsIntegrity.ps1 -Root .github
  Exit code 0 = intact, 1 = tampered/inconsistent.
.NOTES
  Project-owned files are allowed next to the synced ones when their name starts with 'project-'
  (e.g. .github/instructions/project-naming.instructions.md). Anything else that is not in the manifest is EXTRA.
#>
param(
    [string]$Root = '',
    [string]$ReferencePath,
    [switch]$Quiet
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
$sha = [System.Security.Cryptography.SHA256]::Create()
function Get-NormHash([string]$path) {
    $text = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($path)) -replace "`r`n", "`n"
    return ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($text))) -replace '-', '').ToLower()
}
$problems = New-Object System.Collections.Generic.List[string]

$manifestPath = Join-Path $Root 'skills-manifest.json'
if (-not (Test-Path $manifestPath)) { Write-Host "ERROR no skills-manifest.json in $Root"; exit 1 }
$local = Get-Content $manifestPath -Raw | ConvertFrom-Json

$authority = $local
if ($ReferencePath) {
    $refManifest = Join-Path (Resolve-Path $ReferencePath).Path 'skills-manifest.json'
    if (-not (Test-Path $refManifest)) { Write-Host 'ERROR reference has no skills-manifest.json'; exit 1 }
    $authority = Get-Content $refManifest -Raw | ConvertFrom-Json
    if ($authority.treeHash -ne $local.treeHash) { $problems.Add("local manifest tree $($local.treeHash) != central $($authority.treeHash) (version $($local.version) vs $($authority.version))") }
}
$synced = @($authority.synced); if (-not $synced.Count) { $synced = @('skills', 'agents', 'instructions', 'prompts', 'hooks') }

$actual = @{}
foreach ($top in $synced) {
    $d = Join-Path $Root $top
    if (-not (Test-Path $d)) { continue }
    foreach ($f in (Get-ChildItem $d -Recurse -File -Force)) {
        $rel = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
        if ($rel -match '^skills/[^/]+/evals/') { continue }
        $actual[$rel] = Get-NormHash $f.FullName
    }
}
$expected = @{}
foreach ($p in $authority.files.PSObject.Properties) { $expected[$p.Name] = $p.Value }
foreach ($k in $expected.Keys) {
    if (-not $actual.ContainsKey($k)) { $problems.Add("MISSING  $k") }
    elseif ($actual[$k] -ne $expected[$k]) { $problems.Add("MODIFIED $k") }
}
$projectOwned = New-Object System.Collections.Generic.List[string]
foreach ($k in $actual.Keys) {
    if ($expected.ContainsKey($k)) { continue }
    if ($k -match '^(agents|instructions|prompts)/project-[^/]+$') { $projectOwned.Add($k); continue }
    $problems.Add("EXTRA    $k")
}

# tree hash over the governed files only
$lines = New-Object System.Collections.Generic.List[string]
$keys = [string[]]@($actual.Keys | Where-Object { $projectOwned -notcontains $_ }); [Array]::Sort($keys, [StringComparer]::Ordinal)
foreach ($k in $keys) { $lines.Add("${k}:$($actual[$k])") }
$tree = ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes(($lines -join "`n")))) -replace '-', '').ToLower()
if ($tree -ne $authority.treeHash) { $problems.Add("tree hash $tree != expected $($authority.treeHash)") }

$lockPath = Join-Path $Root '.skills-lock.json'
if (Test-Path $lockPath) {
    $lock = Get-Content $lockPath -Raw | ConvertFrom-Json
    if ($lock.treeHash -ne $authority.treeHash) { $problems.Add("lock treeHash $($lock.treeHash) != expected $($authority.treeHash)") }
    if (-not $Quiet) { Write-Host "Skills version $($lock.version) (ref $($lock.ref), commit $($lock.commit))" }
} elseif (Test-Path (Join-Path $Root 'VERSION')) {
    # central repo: no lock file by design
} else { $problems.Add('no .skills-lock.json (files were not installed with tools/sync/Sync-Skills.ps1)') }

if ($problems.Count -gt 0) {
    foreach ($p in $problems) { Write-Host "ERROR $p" }
    Write-Host "Skills integrity FAILED ($($problems.Count) problem(s)). Do not use these skills; re-sync from the central repository."
    exit 1
}
if (-not $Quiet) { Write-Host "Skills integrity OK ($($keys.Count) files, tree $tree$(if ($projectOwned.Count) { ", $($projectOwned.Count) project-owned" }))" }
exit 0
