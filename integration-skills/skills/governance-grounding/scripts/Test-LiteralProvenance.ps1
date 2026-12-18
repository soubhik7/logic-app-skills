<#
.SYNOPSIS
  Grounding literal-provenance check (B-410, governance-grounding GRD-01/GRD-11). Every project-specific literal in a generated
  Logic App project must trace to the LLD text, an answered/assumed questions.json row, or a central skill/catalog entry
  (standard/naming-rule names). Anything else is reported INVENTED.
.DESCRIPTION
  Literals checked, by category:
    folder      workflow folder names (wf-*)                          strict
    setting     app-setting names used by workflows / connections      strict
    value       non-secret values in Devsettings.json (queue, folder, URL ...)   strict
    map         Liquid/Xslt map file names                              strict
    connection  connections.json connection keys                        strict
    action      action names                                            advisory (naming rule Verb_Noun; reported, never fails)
  Provenance order: LLD text (case-insensitive substring) -> questions.json answer (cites the question id, rows with
  status answered/assumed) -> skills text (any skill.json/catalog file: framework and naming-rule names) -> INVENTED.
  <TODO:...> placeholders and Key Vault references are skipped (already flagged elsewhere).
.PARAMETER Project    Logic App project folder (contains host.json, wf-*, Devsettings.json).
.PARAMETER Lld        LLD file (Markdown/text) the project was built from.
.PARAMETER Questions  Optional docs/integrations/<id>/questions.json (answered/assumed rows count as evidence, tagged [ANSWER Qn]).
.PARAMETER Spec       Optional solution.json / workflow-spec.json files. A literal found only there is reported as SPEC (the spec is itself LLD-derived and carries lldRefs, so it is accepted but visible).
.PARAMETER Root       Skills root - the folder holding the skill folders (default: two levels above this script).
.PARAMETER Strict     Exit 1 when any strict-category literal is INVENTED (default: report only, exit 0).
.OUTPUTS  Markdown table on stdout. Exit 0 = no strict INVENTED (or not -Strict); 1 = strict INVENTED with -Strict; 2 = bad input.
.EXAMPLE
  powershell -NoProfile -File skills/governance-grounding/scripts/Test-LiteralProvenance.ps1 -Project src/Interfaces/generated/lucernex-journalentry -Lld "src/Interfaces/Business Requirement/LLD AIS - I002659A - Lucernex - Fixed Assets.md" -Strict
#>
param(
    [Parameter(Mandatory = $true)][string]$Project,
    [Parameter(Mandatory = $true)][string]$Lld,
    [string]$Questions = '',
    [string[]]$Spec = @(),
    [string]$Root = '',
    [switch]$Strict
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
if (-not (Test-Path $Project)) { Write-Host "ERROR project not found: $Project"; exit 2 }
if (-not (Test-Path $Lld)) { Write-Host "ERROR LLD not found: $Lld"; exit 2 }
$utf8 = [System.Text.Encoding]::UTF8
$lldText = [System.IO.File]::ReadAllText((Resolve-Path $Lld).Path, $utf8).ToLower()

# answered/assumed question rows: id -> lowercase "question + answer" text
$answers = @{}
if ($Questions) {
    if (-not (Test-Path $Questions)) { Write-Host "ERROR questions file not found: $Questions"; exit 2 }
    $qf = [System.IO.File]::ReadAllText((Resolve-Path $Questions).Path, $utf8) | ConvertFrom-Json
    foreach ($q in @($qf.questions)) { if ($q.status -in 'answered', 'assumed' -and $q.answer) { $answers[$q.id] = ("$($q.answer) $($q.proposedDefault)").ToLower() } }
}

$specText = ''
foreach ($sf in $Spec) { if (-not (Test-Path $sf)) { Write-Host "ERROR spec file not found: $sf"; exit 2 }; $specText += [System.IO.File]::ReadAllText((Resolve-Path $sf).Path, $utf8).ToLower() }

# skills text corpus: framework / naming-rule names live in skills and the catalog
$skillsText = New-Object System.Text.StringBuilder
foreach ($f in Get-ChildItem $Root -Recurse -File -Include 'skill.json', '*.json' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '[\\/]evals[\\/]' -and $_.Name -notin 'index.json' }) {
    [void]$skillsText.Append([System.IO.File]::ReadAllText($f.FullName, $utf8).ToLower())
}
$skills = $skillsText.ToString()

$rows = New-Object System.Collections.Generic.List[object]
$seen = @{}
function Add-Literal([string]$cat, [string]$value, [string]$where, [bool]$strict) {
    if (-not $value -or $value.Length -lt 3) { return }
    if ($value -match '<TODO:|^@Microsoft\.KeyVault|^@\{|^@' ) { return }
    $key = "$cat|$value"; if ($seen.ContainsKey($key)) { return }; $seen[$key] = 1
    $v = $value.ToLower()
    $src = $null
    if ($cat -eq 'value' -and $value -match '^[A-Za-z0-9_.-]+(,[A-Za-z0-9_.-]+)+$') {   # list of tokens: grounded when each token is
        foreach ($tok in $value.Split(',')) { Add-Literal 'value' $tok $where $strict }
        return
    }
    if ($lldText.Contains($v)) { $src = 'LLD' }
    else {
        foreach ($qid in $answers.Keys) { if ($answers[$qid].Contains($v)) { $src = "ANSWER $qid"; break } }
        if (-not $src -and $skills.Contains($v)) { $src = 'SKILL' }
        if (-not $src -and $specText -and $specText.Contains($v)) { $src = 'SPEC' }
    }
    $rows.Add([pscustomobject]@{ Category = $cat; Literal = $value; Where = $where; Source = $(if ($src) { $src } else { 'INVENTED' }); Strict = $strict })
}
function Get-Actions($actions, $list) { if ($null -eq $actions) { return }; foreach ($p in $actions.PSObject.Properties) { $list.Add($p); $n = $p.Value; if ($n.actions) { Get-Actions $n.actions $list }; if ($n.else -and $n.else.actions) { Get-Actions $n.else.actions $list } } }

$proj = (Resolve-Path $Project).Path
foreach ($dir in Get-ChildItem $proj -Directory -Filter 'wf-*') {
    Add-Literal 'folder' $dir.Name $dir.Name $true
    $wfp = Join-Path $dir.FullName 'workflow.json'
    if (-not (Test-Path $wfp)) { continue }
    $raw = [System.IO.File]::ReadAllText($wfp, $utf8) -replace '\\u0027', "'"
    $wf = $raw | ConvertFrom-Json
    $acts = New-Object System.Collections.Generic.List[object]
    Get-Actions $wf.definition.actions $acts
    foreach ($a in $acts) {
        Add-Literal 'action' $a.Name "$($dir.Name)" $false
        if ($a.Value.type -in 'Liquid', 'Xslt' -and $a.Value.inputs.map.name) { Add-Literal 'map' $a.Value.inputs.map.name "$($dir.Name)/$($a.Name)" $true }
    }
    foreach ($m in [regex]::Matches($raw, "appsetting\(\\*'([^'\\]+)\\*'\)")) { Add-Literal 'setting' $m.Groups[1].Value $dir.Name $true }
}
$cp = Join-Path $proj 'connections.json'
if (Test-Path $cp) {
    $c = [System.IO.File]::ReadAllText($cp, $utf8) | ConvertFrom-Json
    foreach ($grp in 'serviceProviderConnections', 'managedApiConnections') { if ($c.$grp) { foreach ($p in $c.$grp.PSObject.Properties) { Add-Literal 'connection' $p.Name 'connections.json' $true } } }
    foreach ($m in [regex]::Matches(([System.IO.File]::ReadAllText($cp, $utf8) -replace '\\u0027', "'"), "appsetting\('([^']+)'\)")) { Add-Literal 'setting' $m.Groups[1].Value 'connections.json' $true }
}
$dp = Join-Path $proj 'Devsettings.json'
if (Test-Path $dp) {
    foreach ($s in ([System.IO.File]::ReadAllText($dp, $utf8) | ConvertFrom-Json)) {
        if ($s.name -match '(?i)(key|secret|password|connectionstring|privatekey)') { continue }
        $val = "$($s.value)"
        if ($val -and $val.Length -ge 3 -and $val -notmatch '^(true|false|\d+)$') { Add-Literal 'value' $val "Devsettings.json:$($s.name)" $true }
    }
}

$invented = @($rows | Where-Object { $_.Source -eq 'INVENTED' })
$strictBad = @($invented | Where-Object { $_.Strict })
Write-Host '# Literal provenance (B-410)'
Write-Host ''
Write-Host "Project: $Project   LLD: $Lld   Answered/assumed questions used: $($answers.Count)"
Write-Host ''
Write-Host '| Category | Literal | Where | Source |'
Write-Host '|---|---|---|---|'
foreach ($r in ($rows | Sort-Object @{ Expression = { if ($_.Source -eq 'INVENTED') { 0 } else { 1 } } }, Category, Literal)) {
    if ($r.Source -ne 'INVENTED' -and -not $env:LITERAL_PROVENANCE_ALL) { continue }
    Write-Host "| $($r.Category) | $($r.Literal) | $($r.Where) | $($r.Source) |"
}
Write-Host ''
$byCat = $rows | Group-Object Category | ForEach-Object { "$($_.Name)=$($_.Count)" }
Write-Host ("Checked {0} literal(s) ({1}); INVENTED strict={2}, advisory={3}. Set LITERAL_PROVENANCE_ALL=1 to list grounded rows too." -f $rows.Count, ($byCat -join ', '), $strictBad.Count, ($invented.Count - $strictBad.Count))
if ($Strict -and $strictBad.Count) { exit 1 }
exit 0
