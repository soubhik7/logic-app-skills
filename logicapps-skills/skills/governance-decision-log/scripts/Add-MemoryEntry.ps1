<#
.SYNOPSIS
  Appends one memory entry for an LLD (docs/integrations/<Integration>/memory/). This is the ONLY way the agent writes
  memory; the preToolUse guard blocks direct edits of memory files.
  - episode     -> memory/episodes.md            status active  (one per session; needs -Outcome)
  - lesson      -> memory/lld.md or workflows/   status active  (used next session without review)
  - known-issue -> memory/lld.md or workflows/   status active
  - fact        -> memory/lld.md or workflows/   status proposed (a person sets status: active)
  The id is MEM-<ID>-<NNN> (highest MEM id mentioned in any memory file of the integration + 1, so ids kept only
  in a compacted episode summary are not reused). Each entry records the current LLD
  hash (lld-sha) so entries written against an older LLD can be detected. Secret-looking text is rejected and an
  exact duplicate of an existing active/proposed entry is not written again (its id is printed instead).
.PARAMETER Integration  Folder under docs/integrations (e.g. I003797-teta-payroll). The part before the first '-' is used in ids.
.PARAMETER Scope        'lld' or a workflow name (folder under src/LogicApps/<app>/, e.g. wf-TetaToASB-Publish). Episodes are always lld.
.PARAMETER Text         One line: the fact, lesson, issue or what happened this session.
.PARAMETER Outcome      Episodes only: passed | failed | blocked | partial.
.PARAMETER Workflows    Episodes only: workflows touched, comma separated.
.EXAMPLE
  pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Add-MemoryEntry.ps1 -Integration I003797-teta-payroll `
    -Type lesson -Scope wf-TetaToASB-Publish -Title 'splitOn fails on single-object payload' `
    -Text 'Partner sends an object, not an array, when there is one record: use For each with createArray(), not splitOn.' `
    -Source 'validator + test run' -Links 'lld.md#4.2, DEC-I003797-007'
.EXAMPLE
  ... -Type episode -Title 'Built publish workflow' -Outcome partial -Workflows 'wf-TetaToASB-Publish' `
    -Text 'Gate B blocked: 2 unit tests fail on empty file; lesson MEM-I003797-004 recorded.' -Source 'session'
.OUTPUTS  Prints the new id (or 'DUPLICATE <id>'). Exit 0 ok, 2 bad input.
#>
param(
    [Parameter(Mandatory)][string]$Integration,
    [Parameter(Mandatory)][ValidateSet('episode', 'fact', 'lesson', 'known-issue')][string]$Type,
    [string]$Scope = 'lld',
    [Parameter(Mandatory)][string]$Title,
    [Parameter(Mandatory)][string]$Text,
    [Parameter(Mandatory)][string]$Source,
    [string]$Links = '',
    [string]$Outcome = '',
    [string]$Workflows = '',
    [string]$Supersedes = '',
    [string]$RecordedBy = 'agent',
    [string]$SessionId = '',
    [string]$RepoRoot = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'MemoryLib.ps1')
if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }

function Fail([string]$m) { Write-Host "ERROR $m"; exit 2 }

if ($Integration -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { Fail "bad integration folder '$Integration'" }
$fields = @(@('Title', $Title), @('Text', $Text), @('Source', $Source), @('Links', $Links), @('Workflows', $Workflows), @('Supersedes', $Supersedes), @('Scope', $Scope))
foreach ($pair in $fields) {
    if ($pair[1] -match "[`r`n]") { Fail "-$($pair[0]) must be one line" }
    if (Test-MemorySecret $pair[1]) { Fail "-$($pair[0]) looks like a secret. Memory must never hold secrets: name the Key Vault secret or app setting instead." }
}
if ($Text.Trim().Length -lt 10) { Fail '-Text is too short to be useful (min 10 characters)' }

if ($Type -eq 'episode') {
    $Scope = 'lld'
    if ($script:MemoryOutcomes -notcontains $Outcome) { Fail "episodes need -Outcome ($($script:MemoryOutcomes -join ' | '))" }
} else {
    if ($Outcome -or $Workflows) { Fail '-Outcome and -Workflows are for episodes only' }
}
$wfRx = '^[A-Za-z0-9][A-Za-z0-9._-]*$'
if ($Scope -ne 'lld' -and $Scope -notmatch $wfRx) { Fail "bad -Scope '$Scope' (use 'lld' or a workflow folder name)" }
$wfList = @($Workflows -split '\s*[,;]\s*' | Where-Object { $_ })
foreach ($w in $wfList) { if ($w -notmatch $wfRx) { Fail "bad workflow name '$w' in -Workflows" } }

$dir = Join-Path $RepoRoot "docs/integrations/$Integration"
if (-not (Test-Path $dir)) { Fail "$dir not found" }
$idPart = ($Integration -split '-')[0]
$existing = Read-AllMemory $dir

if ($Supersedes) {
    foreach ($s in ($Supersedes -split '\s*[,;]\s*' | Where-Object { $_ })) {
        if (-not ($existing | Where-Object { $_.id -eq $s })) { Fail "-Supersedes $s does not exist" }
    }
}

# duplicate: same type + scope + text as an entry that is still in use
if ($Type -ne 'episode') {
    $key = Get-MemoryKey $Type $Scope $Text
    foreach ($e in $existing) {
        $st = Get-MemField $e 'status'
        if (($st -eq 'active' -or $st -eq 'proposed') -and (Get-MemoryKey (Get-MemField $e 'type') (Get-MemField $e 'scope') (Get-MemField $e 'text')) -eq $key) {
            Write-Host "DUPLICATE $($e.id)"; exit 0
        }
    }
}

# highest id mentioned anywhere in the memory files (also ids kept only in a compacted episode summary), so ids are never reused
$max = 0
foreach ($f in (Get-MemoryFiles $dir)) {
    foreach ($m in [regex]::Matches([System.IO.File]::ReadAllText($f), ('\bMEM-' + [regex]::Escape($idPart) + '-(\d{3,})\b'))) { $max = [Math]::Max($max, [int]$m.Groups[1].Value) }
}
$id = 'MEM-{0}-{1:D3}' -f $idPart, ($max + 1)
$status = if ($Type -eq 'fact') { 'proposed' } else { 'active' }
$ts = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mmZ')
$by = if ($SessionId) { "$ts $RecordedBy (session $SessionId)" } else { "$ts $RecordedBy" }

$entry = New-Object System.Collections.Generic.List[string]
$entry.Add(''); $entry.Add("## $id  $Title")
$entry.Add("- type: $Type"); $entry.Add("- scope: $Scope"); $entry.Add("- status: $status")
$entry.Add("- lld-sha: $(Get-LldShaShort $dir)"); $entry.Add("- recorded: $by")
$entry.Add("- source: $Source"); $entry.Add("- links: $Links")
if ($Type -eq 'episode') { $entry.Add("- outcome: $Outcome"); $entry.Add("- workflows: $($wfList -join ', ')") }
$entry.Add("- supersedes: $Supersedes"); $entry.Add("- text: $Text")

$path = Get-MemoryFile $dir $Type $Scope
$parent = Split-Path $path -Parent
if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
if (-not (Test-Path $path)) {
    $head = switch ($Type) {
        'episode' { @("# Episodes - $Integration", '', 'One entry per session (type episode). Append with Add-MemoryEntry.ps1 only; see README.md.') }
        default {
            if ($Scope -eq 'lld') { @("# LLD memory - $Integration", '', 'Facts and lessons for the whole LLD. Append with Add-MemoryEntry.ps1 only; see README.md.') }
            else { @("# Workflow memory - $Scope", '', "Facts, lessons and known issues for workflow $Scope ($Integration). Append with Add-MemoryEntry.ps1 only; see ../README.md.") }
        }
    }
    [System.IO.File]::WriteAllText($path, (($head -join "`n") + "`n"), $script:MemUtf8)
}
[System.IO.File]::AppendAllText($path, (($entry -join "`n") + "`n"), $script:MemUtf8)
Write-Host $id
exit 0
