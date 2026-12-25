<#
.SYNOPSIS
  Generates (or checks) skills-manifest.json: SHA-256 of every SYNCED file (CRLF normalised to LF) plus a tree hash.
  Synced = what projects receive in .github/: skills/** (without skills/*/evals/**), agents/**, instructions/**,
  prompts/**, hooks/**. Keys are paths relative to the repo root, e.g. skills/logicapps-triggers/SKILL.md.
.PARAMETER Root     Central skills repo root (default: two levels above this script).
.PARAMETER Check    Do not write; exit 1 if the committed manifest differs from the files.
.EXAMPLE
  pwsh -NoProfile -File tools/build/New-SkillsManifest.ps1          # regenerate before committing a change
  pwsh -NoProfile -File tools/build/New-SkillsManifest.ps1 -Check   # CI gate
#>
param(
    [string]$Root = '',
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
$sha = [System.Security.Cryptography.SHA256]::Create()
$SyncedFolders = @('skills', 'agents', 'instructions', 'prompts', 'hooks')

function Get-NormHash([string]$path) {
    $text = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($path)) -replace "`r`n", "`n"
    return ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($text))) -replace '-', '').ToLower()
}

$versionFile = Join-Path $Root 'VERSION'
$version = if (Test-Path $versionFile) { (Get-Content $versionFile -Raw).Trim() } else { '0.0.0' }

$entries = New-Object System.Collections.Generic.List[string]
foreach ($top in $SyncedFolders) {
    $d = Join-Path $Root $top
    if (-not (Test-Path $d)) { continue }
    foreach ($f in (Get-ChildItem $d -Recurse -File -Force)) {
        $rel = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
        if ($rel -match '^skills/[^/]+/evals/') { continue }   # evals stay in the central repo
        if ($f.Name -in @('.DS_Store', 'Thumbs.db', 'desktop.ini')) { continue }   # OS folder files (gitignored, never synced)
        $entries.Add($rel)
    }
}
$sorted = [string[]]$entries.ToArray()
[Array]::Sort($sorted, [StringComparer]::Ordinal)
$files = [ordered]@{}
$treeLines = New-Object System.Collections.Generic.List[string]
foreach ($rel in $sorted) {
    $h = Get-NormHash (Join-Path $Root $rel)
    $files[$rel] = $h
    $treeLines.Add("${rel}:$h")
}
$tree = ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes(($treeLines -join "`n")))) -replace '-', '').ToLower()

$manifestPath = Join-Path $Root 'skills-manifest.json'
if ($Check) {
    if (-not (Test-Path $manifestPath)) { Write-Host 'ERROR skills-manifest.json missing'; exit 1 }
    $m = Get-Content $manifestPath -Raw | ConvertFrom-Json
    if ($m.treeHash -ne $tree -or $m.version -ne $version) {
        Write-Host "ERROR manifest is stale (committed tree $($m.treeHash) v$($m.version) vs actual $tree v$version). Run tools/build/New-SkillsManifest.ps1 and commit."
        exit 1
    }
    Write-Host "OK manifest matches ($($files.Count) files, v$version)"; exit 0
}
$obj = [ordered]@{ schemaVersion = 2; version = $version; synced = $SyncedFolders; treeHash = $tree; fileCount = $files.Count; files = $files }
$json = $obj | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($manifestPath, ($json + "`n"), (New-Object System.Text.UTF8Encoding $false))
Write-Host "Wrote skills-manifest.json: $($files.Count) files, v$version, tree $tree"
