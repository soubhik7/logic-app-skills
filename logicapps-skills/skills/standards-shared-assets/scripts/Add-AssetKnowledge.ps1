<#
.SYNOPSIS
  Turns answered gap intakes (docs/integrations/<id>/gap-intake.json from skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1) into shared-asset
  proposals and, with -Apply in the central skills repo, adds them to standards-shared-assets/assets/assets.json so the next
  capability map finds them.
.DESCRIPTION
  Per gap, answer.choice decides:
    existing - answer.asset becomes an asset entry with status 'proposed' (PARTIAL in the map until owners approve)
    new      - answer.request becomes an asset request; entry status 'planned' (capability stays GAP until built)
    stub / empty - skipped
  Every entry is checked: id format, kind, provides in capabilities.json (must include the gap capability),
  invocation type, setting NAMES (not URLs), and secret patterns. Any rejection = nothing is written (exit 1).
  Writes learning/proposals/SP-<date>-asset-<solution>.json + .md. See standards-shared-assets/assets/rules.json (SA-01..SA-05).
.PARAMETER IntakeFile   Answered gap-intake.json.
.PARAMETER Apply        Also merge the entries into standards-shared-assets/assets/assets.json (central skills repo only).
.PARAMETER Root         Skills repo root (default: parent of this script's folder).
.EXAMPLE
  powershell -NoProfile -File skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile docs/integrations/INT01/gap-intake.json
  powershell -NoProfile -File skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile docs/integrations/INT01/gap-intake.json -Apply
#>
param(
    [Parameter(Mandatory = $true)][string]$IntakeFile,
    [switch]$Apply,
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
# $PSScriptRoot is empty in param defaults of advanced scripts on Windows PowerShell 5.1
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
function To-Json($o) { return (($o | ConvertTo-Json -Depth 12) -replace '\\u003c', '<' -replace '\\u003e', '>' -replace '\\u0027', "'" -replace '\\u0026', '&') }
function To-Slug([string]$s) { return (($s.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')) }
$utf8 = New-Object System.Text.UTF8Encoding $false

if (-not (Test-Path $IntakeFile)) { Write-Host "ERROR intake file not found: $IntakeFile"; exit 1 }
$intake = Read-Json (Resolve-Path $IntakeFile).Path
$vocab = @{}; foreach ($c in @((Read-Json (Join-Path $Root 'orchestration-lld-build\assets\capabilities.json')).capabilities)) { $vocab[$c.id] = 1 }
$kinds = 'azure-function', 'logicapp-workflow', 'custom-code-function', 'apim-api', 'integration-account-map', 'sql-object', 'servicebus-entity', 'other'
$invTypes = 'http', 'workflow', 'invokeFunction', 'serviceBus', 'sql', 'map', 'none'
$secretRx = @(
    '-----BEGIN [A-Z ]*PRIVATE KEY-----', ('-----BEGIN PGP PRIVATE ' + 'KEY BLOCK-----'),
    '(?i)(AccountKey|SharedAccessKey|client_secret|password|passphrase|apikey|api_key|secret)\s*[=:]\s*["'']?[A-Za-z0-9+/=_-]{8,}',
    '(?i)[?&](sig|code)=[A-Za-z0-9%+/=_-]{16,}', '\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}', '\bAKIA[0-9A-Z]{16}\b',
    '(?i)Endpoint=sb://[^;]+;SharedAccessKey', '(?i)Server=[^;]+;.*Password='
)
$solution = [string]$intake.solution
$today = (Get-Date).ToString('yyyy-MM-dd')
$entries = New-Object System.Collections.Generic.List[object]
$rejected = New-Object System.Collections.Generic.List[string]
$skipped = New-Object System.Collections.Generic.List[string]

foreach ($g in @($intake.gaps)) {
    $cap = [string]$g.capability
    $choice = if ($g.answer) { [string]$g.answer.choice } else { '' }
    if ($choice -notin 'existing', 'new') { $skipped.Add("$cap (choice '$choice')"); continue }
    $problems = New-Object System.Collections.Generic.List[string]
    if ($choice -eq 'existing') {
        $a = $g.answer.asset
        if (-not $a) { $rejected.Add("$cap : choice 'existing' but answer.asset is empty"); continue }
        $e = [ordered]@{}
        foreach ($p in $a.PSObject.Properties) { $e[$p.Name] = $p.Value }
        $e.status = 'proposed'
        if (-not $e.evidence) { $e.evidence = [ordered]@{} } else { $ev = [ordered]@{}; foreach ($p in $e.evidence.PSObject.Properties) { $ev[$p.Name] = $p.Value }; $e.evidence = $ev }
        $e.evidence.source = 'user-provided'; $e.evidence.providedIn = $solution; $e.evidence.date = $today
        if (-not $e.title) { $problems.Add('title is empty') }
        if ($e.kind -notin $kinds) { $problems.Add("kind '$($e.kind)' must be one of $($kinds -join ', ')") }
        if (-not $e.invocation -or $e.invocation.type -notin $invTypes) { $problems.Add("invocation.type must be one of $($invTypes -join ', ')") }
        elseif ($e.invocation.uriSetting -and $e.invocation.uriSetting -match '^(?i)https?://') { $problems.Add('invocation.uriSetting must be an app setting NAME, not a URL') }
        elseif ($e.invocation.type -eq 'http' -and -not $e.invocation.uriSetting) { $problems.Add('invocation.uriSetting (app setting NAME of the endpoint) is required for http') }
    } else {
        $r = $g.answer.request
        if (-not $r -or -not $r.purpose) { $rejected.Add("$cap : choice 'new' needs answer.request.purpose"); continue }
        $id = if ($g.answer.asset -and $g.answer.asset.id -match '^asset\.[a-z0-9-]+$') { $g.answer.asset.id } else { 'asset.' + (To-Slug ($cap -replace '^[a-z]+:', '')) + '-' + (To-Slug $solution) }
        $req = [ordered]@{}; foreach ($p in $r.PSObject.Properties) { $req[$p.Name] = $p.Value }
        $e = [ordered]@{
            id = $id; title = [string]$r.purpose; kind = $(if ($g.answer.asset -and $g.answer.asset.kind -in $kinds) { $g.answer.asset.kind } else { 'other' }); status = 'planned'
            provides = [object[]]@($cap); owner = [string]$r.owner; invocation = [ordered]@{ type = 'none' }; request = $req
            evidence = [ordered]@{ source = 'user-provided'; providedIn = $solution; date = $today }
        }
    }
    if ($e.id -notmatch '^asset\.[a-z0-9-]+$') { $problems.Add("id '$($e.id)' must match asset.<lowercase-name>") }
    $prov = @($e.provides | Where-Object { $_ })
    if ($prov -notcontains $cap) { $problems.Add("provides must include $cap") }
    foreach ($p in $prov) { if (-not $vocab.ContainsKey([string]$p)) { $problems.Add("provides '$p' is not in capabilities.json") } }
    $text = To-Json $e
    foreach ($rx in $secretRx) { if ($text -match $rx) { $problems.Add("possible secret value ($($Matches[0].Substring(0, [Math]::Min(24, $Matches[0].Length)))...) - record setting / Key Vault secret NAMES only (SA-01)") } }
    if ($problems.Count) { $rejected.Add("$cap -> $($e.id): " + ($problems -join '; ')); continue }
    $entries.Add($e)
}

foreach ($s in $skipped) { Write-Host "SKIP $s" }
foreach ($r in $rejected) { Write-Host "REJECT $r" -ForegroundColor Red }
# all or nothing: fix rejected answers in the intake file and run again
if ($rejected.Count) { Write-Host "`nNothing written: $($rejected.Count) answer(s) rejected."; exit 1 }
if (-not $entries.Count) { Write-Host 'No asset entries to record.'; exit 0 }

# ---- proposal ----
$central = Join-Path (Split-Path $Root -Parent) 'learning'
$propDir = if (Test-Path $central) { Join-Path $central 'proposals' } else { Join-Path (Get-Location).Path 'docs\skill-proposals' }
if (-not (Test-Path $propDir)) { New-Item -ItemType Directory -Path $propDir | Out-Null }
$slug = 'SP-' + (Get-Date).ToString('yyyyMMdd') + '-asset-' + (To-Slug $solution)
$jsonPath = Join-Path $propDir "$slug.json"
$mdPath = Join-Path $propDir "$slug.md"
$appendMode = (Test-Path $jsonPath) -and (Test-Path $mdPath)   # B-412: never overwrite an existing same-day proposal
$allEntries = New-Object System.Collections.Generic.List[object]
$newEntries = New-Object System.Collections.Generic.List[object]
if ($appendMode) {
    $prevProp = [System.IO.File]::ReadAllText($jsonPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $have = @{}
    foreach ($pe in @($prevProp.entries)) { $allEntries.Add($pe); $have[$pe.id] = 1 }
    foreach ($e in $entries) { if (-not $have.ContainsKey($e.id)) { $allEntries.Add($e); $newEntries.Add($e) } }
    if (-not $newEntries.Count) { Write-Host "Proposal $slug already contains every entry - nothing appended."; exit 0 }
    $propJson = [ordered]@{ proposal = $slug; type = $prevProp.type; target = $prevProp.target; solution = $prevProp.solution; lld = $prevProp.lld; entries = [object[]]$allEntries.ToArray() }
} else {
    foreach ($e in $entries) { $allEntries.Add($e); $newEntries.Add($e) }
    $propJson = [ordered]@{ proposal = $slug; type = 'REGISTRY-ADD (shared assets)'; target = 'standards-shared-assets/assets/assets.json'; solution = $solution; lld = $intake.lld; entries = [object[]]$allEntries.ToArray() }
}
[System.IO.File]::WriteAllText($jsonPath, ((To-Json $propJson) + "`n"), $utf8)
$md = New-Object System.Collections.Generic.List[string]
if ($appendMode) {
    $md.Add(''); $md.Add("## Addendum $((Get-Date).ToString('yyyy-MM-dd HH:mm')) - $($newEntries.Count) further entr$(if ($newEntries.Count -eq 1) { 'y' } else { 'ies' }) from a later gap intake of $solution"); $md.Add('')
    $md.Add('| Asset id | Status | Kind | Provides | Invocation | Evidence |'); $md.Add('|---|---|---|---|---|---|')
    foreach ($e in $newEntries) { $md.Add("| $($e.id) | $($e.status) | $($e.kind) | $(@($e.provides) -join ', ') | $($e.invocation.type) $($e.invocation.uriSetting) | $($e.evidence.reference) |") }
    [System.IO.File]::AppendAllText($mdPath, (($md -join "`n") + "`n"), $utf8)
} else {
$md.Add("# Skill Change Proposal $slug"); $md.Add('')
$md.Add('| Field | Value |'); $md.Add('|---|---|')
$md.Add('| Type | REGISTRY-ADD (standards-shared-assets) |'); $md.Add('| Status | DRAFT-UNVERIFIED |')
$md.Add("| Raised by (agent/person) | gap intake of $solution (skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1) |")
$md.Add("| Project / task context | $($intake.lld) |"); $md.Add('| Affected skills / files | standards-shared-assets/assets/assets.json |')
$md.Add('| Required approver | `@your-org/skill-owners` (from `skills-ownership.json`) |'); $md.Add('| Proposed version bump | minor |'); $md.Add('')
$md.Add('## 1. Problem / gap'); $md.Add("The capability map for $solution found capabilities with no skill or shared asset. The user answered the gap intake:"); $md.Add('')
$md.Add('| Asset id | Status | Kind | Provides | Invocation | Evidence |'); $md.Add('|---|---|---|---|---|---|')
foreach ($e in $entries) { $md.Add("| $($e.id) | $($e.status) | $($e.kind) | $(@($e.provides) -join ', ') | $($e.invocation.type) $($e.invocation.uriSetting) | $($e.evidence.reference) |") }
$md.Add(''); $md.Add('## 2. Evidence'); $md.Add('User-provided (status proposed) or requested (status planned). Reviewer: verify each `evidence.reference` and the call contract before setting status approved.'); $md.Add('')
$md.Add('## 3. Proposed change'); $md.Add("Add the entries in ``$slug.json`` to ``standards-shared-assets/assets/assets.json`` (``skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile <intake> -Apply``)."); $md.Add('')
$md.Add('## 6. Risk / security'); $md.Add('Entries passed the secret-pattern check (names only). No commands added.'); $md.Add('')
$md.Add('## 7. Reviewer decision (owners fill)')
[System.IO.File]::WriteAllText($mdPath, (($md -join "`n") + "`n"), $utf8)
}
Write-Host "$(if ($appendMode) { 'Appended to' } else { 'Wrote' }) learning/proposals/$slug.json and .md ($($newEntries.Count) new entries, $($allEntries.Count) total)"

# ---- apply ----
if ($Apply) {
    if (-not (Test-Path (Join-Path (Split-Path $Root -Parent) 'skills-manifest.json')) -or -not (Test-Path (Join-Path (Split-Path $Root -Parent) 'learning'))) { Write-Host 'ERROR -Apply only runs in the central skills repo (SA-03)'; exit 1 }
    $regPath = Join-Path $Root 'standards-shared-assets\assets\assets.json'
    $reg = Read-Json $regPath
    $list = New-Object System.Collections.Generic.List[object]
    foreach ($x in @($reg.assets)) { if ($x) { $list.Add($x) } }
    foreach ($e in $entries) {
        $i = -1; for ($k = 0; $k -lt $list.Count; $k++) { if ($list[$k].id -eq $e.id) { $i = $k } }
        if ($i -lt 0) { $list.Add($e); Write-Host "ADD $($e.id) ($($e.status))"; continue }
        # a planned asset that now exists may be replaced by its 'existing' answer; anything else is left for the owners
        if ($list[$i].status -eq 'planned' -and $e.status -eq 'proposed') { $list[$i] = $e; Write-Host "REPLACE planned $($e.id) -> proposed" }
        else { Write-Host "KEEP $($e.id): already registered as $($list[$i].status); change it through the owners" }
    }
    $out = [ordered]@{ schemaVersion = 1; description = $reg.description; assets = [object[]]$list.ToArray() }
    [System.IO.File]::WriteAllText($regPath, ((To-Json $out) + "`n"), $utf8)
    Write-Host 'Updated standards-shared-assets/assets/assets.json. Next: tools/build/New-SkillsCatalogIndex.ps1, tools/build/New-SkillsManifest.ps1, tools/governance/Test-SkillsLint.ps1, CHANGELOG + AUDIT-LOG.'
}
exit 0
