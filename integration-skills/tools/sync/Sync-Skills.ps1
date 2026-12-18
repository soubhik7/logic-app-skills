<#
.SYNOPSIS
  Installs a pinned release of the central integration-skills repo into a project's .github folder, read-only,
  with a lock file. Synced: skills/ (without evals/), agents/, instructions/, prompts/, hooks/, skills-manifest.json.
  Copy this script into the project (e.g. pipelines/scripts/Sync-Skills.ps1, protected by CODEOWNERS).
  Safety: never changes the execution policy and never executes any script from the downloaded source;
  verification is done by code in THIS (protected) script.
.PARAMETER Source            Git URL of the central skills repo, or a local folder (offline / testing).
.PARAMETER Ref               Release tag to install (vX.Y.Z). Required for git sources.
.PARAMETER Dest              Target folder in the project. Default: .github
.PARAMETER ExpectedTreeHash  Tree hash published in the release notes of the tag. When given, the source manifest must
                             match it - this is what stops a tampered source that rewrote files AND its own manifest.
.PARAMETER RequireSignedTag  Fail unless `git verify-tag <Ref>` succeeds (requires the owners' public keys locally).
.EXAMPLE
  pwsh -NoProfile -File pipelines/scripts/Sync-Skills.ps1 -Source https://github.com/<org>/integration-skills.git -Ref v3.0.0 -ExpectedTreeHash <hash> -RequireSignedTag
.NOTES
  Project-owned files survive a sync when their name starts with 'project-' in agents/, instructions/ or prompts/.
#>
param(
    [Parameter(Mandatory)][string]$Source,
    [string]$Ref,
    [string]$Dest = '.github',
    [string]$ExpectedTreeHash,
    [switch]$RequireSignedTag
)
$ErrorActionPreference = 'Stop'
$sha = [System.Security.Cryptography.SHA256]::Create()
function Get-NormHash([string]$path) {
    $text = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($path)) -replace "`r`n", "`n"
    return ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($text))) -replace '-', '').ToLower()
}
function Clear-ReadOnly([string]$path) {
    if (Test-Path $path) { Get-ChildItem $path -Recurse -Force -File | ForEach-Object { if ($_.Attributes -band [IO.FileAttributes]::ReadOnly) { $_.Attributes = $_.Attributes -band (-bnot [IO.FileAttributes]::ReadOnly) } } }
}
function Get-Synced([string]$root, [string[]]$folders) {
    $actual = @{}
    foreach ($top in $folders) {
        $d = Join-Path $root $top
        if (-not (Test-Path $d)) { continue }
        foreach ($f in (Get-ChildItem $d -Recurse -File -Force)) {
            $rel = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
            if ($rel -match '^skills/[^/]+/evals/') { continue }
            if ($rel -match '^(agents|instructions|prompts)/project-[^/]+$') { continue }
            $actual[$rel] = $f.FullName
        }
    }
    return $actual
}
# Verifies the synced files of $root against $manifest; returns list of problems (empty = OK).
function Test-Tree([string]$root, $manifest) {
    $problems = New-Object System.Collections.Generic.List[string]
    $files = Get-Synced $root @($manifest.synced)
    $actual = @{}; foreach ($k in $files.Keys) { $actual[$k] = Get-NormHash $files[$k] }
    $expected = @{}; foreach ($p in $manifest.files.PSObject.Properties) { $expected[$p.Name] = $p.Value }
    foreach ($k in $expected.Keys) {
        if (-not $actual.ContainsKey($k)) { $problems.Add("MISSING  $k") }
        elseif ($actual[$k] -ne $expected[$k]) { $problems.Add("MODIFIED $k") }
    }
    foreach ($k in $actual.Keys) { if (-not $expected.ContainsKey($k)) { $problems.Add("EXTRA    $k") } }
    $keys = [string[]]@($actual.Keys); [Array]::Sort($keys, [StringComparer]::Ordinal)
    $tree = ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes((($keys | ForEach-Object { "${_}:$($actual[$_])" }) -join "`n")))) -replace '-', '').ToLower()
    if ($tree -ne $manifest.treeHash) { $problems.Add("tree hash $tree != manifest $($manifest.treeHash)") }
    return , $problems
}

$tmp = $null
$commit = 'local'
if (Test-Path $Source -PathType Container) { $src = (Resolve-Path $Source).Path }
else {
    if (-not $Ref -or $Ref -notmatch '^v\d+\.\d+\.\d+$') { throw 'Ref must be a release tag vX.Y.Z for a git Source' }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('skills-' + [guid]::NewGuid().ToString('N'))
    git clone --quiet --depth 1 --branch $Ref -- $Source $tmp   # '--': $Source is never read as a git option
    if ($LASTEXITCODE -ne 0) { throw "git clone failed for $Source @ $Ref" }
    $src = $tmp
    $commit = (git -C $tmp rev-parse HEAD).Trim()
    if ($RequireSignedTag) {
        git -C $tmp fetch --quiet --depth 1 origin "refs/tags/${Ref}:refs/tags/${Ref}"
        git -C $tmp verify-tag $Ref
        if ($LASTEXITCODE -ne 0) { throw "Tag $Ref signature could not be verified - aborting" }
    }
}
try {
    $manifest = Get-Content (Join-Path $src 'skills-manifest.json') -Raw | ConvertFrom-Json
    if (-not $manifest.synced) { throw 'Source manifest has no "synced" list (schemaVersion 2 required) - is this an integration-skills release?' }
    # The folder list comes from the downloaded manifest and drives the clean-up and copy below, so only the
    # documented governed folders are accepted: a crafted list ('.', '..', 'workflows') must never reach Remove-Item.
    $allowedSynced = @('skills', 'agents', 'instructions', 'prompts', 'hooks')
    foreach ($top in @($manifest.synced)) {
        if ($allowedSynced -cnotcontains [string]$top) { throw "Source manifest lists an unexpected synced folder '$top' (allowed: $($allowedSynced -join ', ')) - aborting" }
    }
    if ($ExpectedTreeHash -and $manifest.treeHash -ne $ExpectedTreeHash.ToLower()) { throw "Source tree hash $($manifest.treeHash) != expected $ExpectedTreeHash - aborting" }
    if (-not $ExpectedTreeHash) { Write-Warning 'No -ExpectedTreeHash given: source is only checked against its own manifest; CI (skills-integrity) remains the authority.' }
    $p = Test-Tree $src $manifest
    if ($p.Count) { $p | ForEach-Object { Write-Host "ERROR $_" }; throw 'Source failed integrity verification - aborting' }

    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    $Dest = (Resolve-Path $Dest).Path
    # remove the previous synced copy (project-owned 'project-*' files are kept)
    foreach ($top in @($manifest.synced)) { Clear-ReadOnly (Join-Path $Dest $top) }
    $old = Get-Synced $Dest @($manifest.synced)
    foreach ($k in $old.Keys) { Remove-Item $old[$k] -Force }
    foreach ($top in @($manifest.synced)) { $d = Join-Path $Dest $top; if (Test-Path $d) { Get-ChildItem $d -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending | Where-Object { -not (Get-ChildItem $_.FullName -Force) } | Remove-Item -Force } }
    foreach ($f in 'skills-manifest.json', '.skills-lock.json') { $fp = Join-Path $Dest $f; if (Test-Path $fp) { Clear-ReadOnly $fp; Remove-Item $fp -Force } }

    $new = Get-Synced $src @($manifest.synced)
    foreach ($k in $new.Keys) {
        $target = Join-Path $Dest ($k.Replace('/', [IO.Path]::DirectorySeparatorChar))
        New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent) | Out-Null
        Copy-Item $new[$k] $target -Force
    }
    Copy-Item (Join-Path $src 'skills-manifest.json') $Dest -Force

    $lock = [ordered]@{ source = $(if ($tmp) { $Source } else { 'local-folder' }); ref = $Ref; commit = $commit; version = $manifest.version; treeHash = $manifest.treeHash; signedTagVerified = [bool]$RequireSignedTag; syncedUtc = (Get-Date).ToUniversalTime().ToString('o') }
    [IO.File]::WriteAllText((Join-Path $Dest '.skills-lock.json'), (($lock | ConvertTo-Json) + "`n"), (New-Object Text.UTF8Encoding $false))

    $p = Test-Tree $Dest $manifest
    if ($p.Count) { $p | ForEach-Object { Write-Host "ERROR $_" }; throw 'Installed copy failed verification' }
    foreach ($k in $new.Keys) { $fi = Get-Item (Join-Path $Dest $k); $fi.Attributes = $fi.Attributes -bor [IO.FileAttributes]::ReadOnly }
    Write-Host "integration-skills v$($manifest.version) installed to $Dest (read-only, tree $($manifest.treeHash))."
    Write-Host 'Commit .github/ and .github/.skills-lock.json in one PR; CODEOWNERS approval is required.'
}
finally { if ($tmp -and (Test-Path $tmp)) { Clear-ReadOnly $tmp; Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue } }
