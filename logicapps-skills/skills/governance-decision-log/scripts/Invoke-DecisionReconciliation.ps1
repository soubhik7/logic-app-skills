<#
.SYNOPSIS
  Reconciles the inner-loop decision store with the code, per integration. Runs on every PR and nightly (reconcile.yml)
  and, in -Fast mode, from the agentStop hook. Writes docs/integrations/<ID>/reconciliation.md - the human's to-do list,
  which the next agent session reads.
  Checks (each finding is FAIL unless marked WARN):
    decided-not-built   approved decision whose 'verify' fails or whose 'affects' files are missing
    built-not-decided   code element (connection, app setting, workflow, retry policy, Bicep resource name) that traces
                        to no LLD text, no approved decision, no answered question and no standards skill
    needs-reapproval    approved decision whose evidence cites an LLD sha256 that is not the current lld/lld.md hash
    stale-proposal      'proposed' entry older than -MaxProposedDays (WARN: reminder to the approver)
    invalid-approval    approved-by is not a code owner of decisions.md (CODEOWNERS; teams resolved with gh when available)
    supersedes          broken / circular supersedes chain, or superseded entry without status superseded
    malformed           missing required fields, unknown type/status, approved without approved-by/approved-on
.PARAMETER RepoRoot         Project repo root (default: current directory).
.PARAMETER Integration      One folder under docs/integrations (default: all).
.PARAMETER Fast             Skip network (gh) checks and do not write reconciliation.md (agentStop hook).
.PARAMETER MaxProposedDays  Age after which a proposal becomes a reminder (default 5).
.PARAMETER NoReport         Do not write reconciliation.md.
.OUTPUTS  Exit 0 = no FAIL, 1 = at least one FAIL, 2 = bad input.
.NOTES
  verify syntax (skill governance-decision-log, DLOG-DT-verify):
    file:<path> exists | file:<path> missing
    grep:<path> /<regex>/                       (regex must match the file)
    nogrep:<path> /<regex>/                     (regex must not match)
    json:<path> <dotted.path[0].key> == <value> (value: true/false/number/'text'/text)
    bicep:<kind>[<name>].<property> == <value>  (searches infra/**/*.bicep for the resource whose name literal is <name>)
    manual: <what a reviewer checks>            (WARN - needs a person)
  Several checks can be joined with ' && '.
#>
param(
    [string]$RepoRoot = '',
    [string]$Integration = '',
    [switch]$Fast,
    [int]$MaxProposedDays = 5,
    [switch]$NoReport
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'DecisionLib.ps1')
if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }
$RepoRoot = (Resolve-Path $RepoRoot).Path
$utf8 = New-Object System.Text.UTF8Encoding $false
$intRoot = Join-Path $RepoRoot 'docs/integrations'
if (-not (Test-Path $intRoot)) { Write-Host 'No docs/integrations folder - nothing to reconcile.'; exit 0 }
function Read-Text([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) }
function Resolve-RepoFile([string]$rel) { return (Join-Path $RepoRoot ($rel.Trim().Trim('`').Replace('\', '/'))) }

# ---------- verify DSL ----------
function Get-JsonPathValue($obj, [string]$path) {
    $cur = $obj
    foreach ($seg in ($path -split '\.')) {
        if ($seg -match '^([^\[]+)((\[\d+\])*)$') {
            $name = $Matches[1]; $idx = $Matches[2]
            if ($null -eq $cur) { return $null }
            $cur = $cur.$name
            foreach ($m in [regex]::Matches($idx, '\[(\d+)\]')) { if ($null -eq $cur) { return $null }; $cur = @($cur)[[int]$m.Groups[1].Value] }
        } else { return $null }
    }
    return $cur
}
function Test-ValueEquals($actual, [string]$expected) {
    $e = $expected.Trim().Trim("'").Trim('"')
    if ($null -eq $actual) { return $e -eq 'null' }
    if ($actual -is [bool]) { return ($e -eq 'true') -eq $actual }
    return ([string]$actual) -eq $e
}
function Test-Verify([string]$expr) {
    # returns @{ ok = $true|$false|$null(manual); detail = '' }
    $parts = @($expr -split '\s+&&\s+')
    $details = @()
    foreach ($p in $parts) {
        $p = $p.Trim()
        if ($p -match '^(?i)manual:\s*(.*)$') { return @{ ok = $null; detail = "manual check: $($Matches[1])" } }
        elseif ($p -match '^file:(\S+)\s+(exists|missing)$') {
            $rel = $Matches[1]; $state = $Matches[2]; $f = Resolve-RepoFile $rel
            if ((Test-Path $f) -ne ($state -eq 'exists')) { return @{ ok = $false; detail = "file $rel is not $state" } }
        }
        elseif ($p -match '^(no)?grep:(\S+)\s+/(.+)/$') {
            $neg = [bool]$Matches[1]; $rel = $Matches[2]; $rx = $Matches[3]; $f = Resolve-RepoFile $rel
            if (-not (Test-Path $f)) { return @{ ok = $false; detail = "file $rel missing" } }
            $hit = [regex]::IsMatch((Read-Text $f), $rx)
            if ($hit -eq $neg) { return @{ ok = $false; detail = "$(if ($neg) { 'unexpected' } else { 'no' }) match for /$rx/ in $rel" } }
        }
        elseif ($p -match '^json:(\S+)\s+(\S+)\s*==\s*(.+)$') {
            $rel = $Matches[1]; $jp = $Matches[2]; $val = $Matches[3]; $f = Resolve-RepoFile $rel
            if (-not (Test-Path $f)) { return @{ ok = $false; detail = "file $rel missing" } }
            $o = Read-Text $f | ConvertFrom-Json -Depth 100
            $act = Get-JsonPathValue $o $jp
            if (-not (Test-ValueEquals $act $val)) { return @{ ok = $false; detail = "$rel $jp is '$act', expected $val" } }
        }
        elseif ($p -match '^bicep:([A-Za-z]+)\[([^\]]+)\]\.([A-Za-z0-9_.]+)\s*==\s*(.+)$') {
            $kind = $Matches[1]; $name = $Matches[2]; $prop = $Matches[3].Split('.')[-1]; $val = $Matches[4].Trim().Trim("'")
            $files = @(Get-ChildItem (Join-Path $RepoRoot 'infra') -Recurse -Filter '*.bicep' -ErrorAction SilentlyContinue)
            $found = $false; $okv = $false
            foreach ($bf in $files) {
                $t = Read-Text $bf.FullName
                foreach ($m in [regex]::Matches($t, "name:\s*'" + [regex]::Escape($name) + "'")) {
                    $found = $true
                    $end = $t.IndexOf("`nresource ", $m.Index); if ($end -lt 0) { $end = $t.Length }
                    $block = $t.Substring($m.Index, [Math]::Min($end - $m.Index, 4000))
                    if ($block -match ('\b' + [regex]::Escape($prop) + "\s*:\s*'?" + [regex]::Escape($val) + "'?\b")) { $okv = $true }
                }
            }
            if (-not $found) { return @{ ok = $false; detail = "no Bicep resource with name '$name' ($kind) under infra/" } }
            if (-not $okv) { return @{ ok = $false; detail = "Bicep $kind '$name': $prop is not $val" } }
        }
        else { return @{ ok = $false; detail = "verify not understood: '$p' (see DLOG-DT-verify)" } }
        $details += $p
    }
    return @{ ok = $true; detail = ($details -join ' && ') }
}

# ---------- CODEOWNERS ----------
function Get-DecisionOwners {
    $owners = New-Object System.Collections.Generic.List[string]
    foreach ($co in @('.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS')) {
        $p = Join-Path $RepoRoot $co
        if (-not (Test-Path $p)) { continue }
        foreach ($l in (Get-Content $p)) {
            if ($l -match '^\s*#' -or $l -notmatch '\S') { continue }
            $f = @($l.Trim() -split '\s+')
            $pat = $f[0]
            if ($pat -match '(^|/)docs/integrations|decisions\.md|^\*$|^/\*$') { $owners.Clear(); foreach ($o in $f[1..($f.Count - 1)]) { if ($o -match '^@') { $owners.Add($o) } } }   # last match wins
        }
        break
    }
    return , $owners
}
$owners = Get-DecisionOwners
$teamCache = @{}
function Test-Approver([string]$who) {
    if (-not $who) { return @{ ok = $false; detail = 'approved-by is empty' } }
    $h = ($who -split '\s+')[0]
    if ($h -notmatch '^@[A-Za-z0-9-]+$') { return @{ ok = $false; detail = "approved-by '$who' must be a GitHub handle (@name)" } }
    if (-not $owners.Count) { return @{ ok = $false; detail = 'no CODEOWNERS entry covers docs/integrations/**/decisions.md' } }
    if ($owners -contains $h) { return @{ ok = $true } }
    $teams = @($owners | Where-Object { $_ -match '^@[^/]+/.+$' })
    if (-not $teams.Count) { return @{ ok = $false; detail = "$h is not a code owner of decisions.md ($($owners -join ', '))" } }
    if ($Fast -or -not (Get-Command gh -ErrorAction SilentlyContinue)) { return @{ ok = $null; detail = "$h - team membership of $($teams -join ', ') not checked (no gh / fast mode)" } }
    foreach ($t in $teams) {
        $org, $slug = $t.TrimStart('@').Split('/', 2)
        $key = "$t|$h"
        if (-not $teamCache.ContainsKey($key)) {
            $null = & gh api "orgs/$org/teams/$slug/memberships/$($h.TrimStart('@'))" --jq '.state' 2>$null
            $teamCache[$key] = ($LASTEXITCODE -eq 0)
        }
        if ($teamCache[$key]) { return @{ ok = $true } }
    }
    return @{ ok = $false; detail = "$h is not a member of $($teams -join ', ')" }
}

# ---------- code elements ----------
$platformSetting = '^(FUNCTIONS_|AzureWebJobs|WEBSITE_|WEBSITES_|APP_KIND|AzureFunctionsJobHost|WORKFLOWS_|APPINSIGHTS_|APPLICATIONINSIGHTS_|ProjectDirectoryPath|SCM_|DOTNET_|ASPNETCORE_|AzureWebJobsFeatureFlags)'
function Get-CodeElements([string]$intDir) {
    $els = New-Object System.Collections.Generic.List[object]
    $sol = Join-Path $intDir 'solution.json'
    $solText = if (Test-Path $sol) { Read-Text $sol } else { '' }
    $wfNames = @([regex]::Matches($solText, '\bwf-[A-Za-z0-9-]+') | ForEach-Object Value | Select-Object -Unique)
    $roots = @{}
    foreach ($hj in @(Get-ChildItem (Join-Path $RepoRoot 'src') -Recurse -Filter 'host.json' -ErrorAction SilentlyContinue)) {
        $r = $hj.Directory.FullName
        $wfs = @(Get-ChildItem $r -Directory -Filter 'wf-*' -ErrorAction SilentlyContinue | ForEach-Object Name)
        if (-not $wfNames.Count -or ($wfs | Where-Object { $wfNames -contains $_ })) { $roots[$r] = $wfs }
    }
    foreach ($r in $roots.Keys) {
        $relRoot = $r.Substring($RepoRoot.Length + 1).Replace('\', '/')
        $cj = Join-Path $r 'connections.json'
        if (Test-Path $cj) {
            try {
                $c = Read-Text $cj | ConvertFrom-Json
                foreach ($grp in 'serviceProviderConnections', 'managedApiConnections', 'functionConnections', 'agentConnections') {
                    if ($c.$grp) { foreach ($p in $c.$grp.PSObject.Properties) { $els.Add([pscustomobject]@{ kind = 'connection'; name = $p.Name; where = "$relRoot/connections.json" }) } }
                }
            } catch { $els.Add([pscustomobject]@{ kind = 'invalid'; name = 'connections.json'; where = "$relRoot/connections.json" }) }
        }
        $seen = @{}
        foreach ($sf in @(Get-ChildItem $r -File -Filter '*settings*.json' -ErrorAction SilentlyContinue)) {
            try {
                $s = Read-Text $sf.FullName | ConvertFrom-Json
                $names = if ($s -is [array]) { @($s | ForEach-Object name) } elseif ($s.Values) { @($s.Values.PSObject.Properties.Name) } else { @() }
                foreach ($n in $names) { if ($n -and -not $seen.ContainsKey($n) -and $n -notmatch $platformSetting) { $seen[$n] = 1; $els.Add([pscustomobject]@{ kind = 'setting'; name = $n; where = "$relRoot/$($sf.Name)" }) } }
            } catch { }
        }
        foreach ($wf in $roots[$r]) {
            if ($wfNames.Count -and $wfNames -notcontains $wf) { continue }
            $els.Add([pscustomobject]@{ kind = 'workflow'; name = $wf; where = "$relRoot/$wf" })
            $wj = Join-Path $r "$wf/workflow.json"
            if (Test-Path $wj) {
                $t = Read-Text $wj
                $n = ([regex]::Matches($t, '"retryPolicy"\s*:')).Count
                if ($n) { $els.Add([pscustomobject]@{ kind = 'retryPolicy'; name = "$wf retryPolicy x$n"; key = 'retry'; where = "$relRoot/$wf/workflow.json" }) }
            }
        }
    }
    foreach ($bf in @(Get-ChildItem (Join-Path $RepoRoot 'infra') -Recurse -Filter '*.bicep' -ErrorAction SilentlyContinue)) {
        $rel = $bf.FullName.Substring($RepoRoot.Length + 1).Replace('\', '/')
        if ($solText -notmatch [regex]::Escape($bf.Name) -and $script:affectsAll -notcontains $rel) { continue }   # only infra this integration owns
        foreach ($m in [regex]::Matches((Read-Text $bf.FullName), "(?m)^\s*name:\s*'([A-Za-z0-9][A-Za-z0-9._-]{2,})'")) {
            $els.Add([pscustomobject]@{ kind = 'bicep-resource'; name = $m.Groups[1].Value; where = $rel })
        }
    }
    return , $els
}

# ---------- per integration ----------
$dirs = @(Get-ChildItem $intRoot -Directory | Where-Object { $_.Name -notlike '_*' -and (-not $Integration -or $_.Name -eq $Integration) } | Sort-Object Name)
if ($Integration -and -not $dirs.Count) { Write-Host "ERROR integration '$Integration' not found under docs/integrations"; exit 2 }
$skillsText = ''
foreach ($sd in @('.github/skills', 'skills')) {
    $p = Join-Path $RepoRoot $sd
    if (Test-Path $p) { foreach ($f in @(Get-ChildItem $p -Directory -Filter 'standards-*' | ForEach-Object { Get-ChildItem $_.FullName -Recurse -Filter '*.json' })) { $skillsText += (Read-Text $f.FullName).ToLower() } }
}
$anyFail = $false
foreach ($d in $dirs) {
    $f = New-Object System.Collections.Generic.List[object]
    function Add-Finding([string]$sev, [string]$check, [string]$subject, [string]$detail) { $f.Add([pscustomobject]@{ sev = $sev; check = $check; subject = $subject; detail = $detail }) }
    $decs = Read-Decisions (Join-Path $d.FullName 'decisions.md')
    $byId = @{}; foreach ($x in $decs) { if ($byId.ContainsKey($x.id)) { Add-Finding 'FAIL' 'malformed' $x.id 'duplicate id' } else { $byId[$x.id] = $x } }
    $lld = Join-Path $d.FullName 'lld/lld.md'
    $lldText = if (Test-Path $lld) { (Read-Text $lld).ToLower() } else { '' }
    $lldSha = if (Test-Path $lld) { Get-FileSha256 $lld } else { '' }
    $approvedText = ''
    $script:affectsAll = @()

    foreach ($x in $decs) {
        $st = Get-DecisionField $x 'status'; $ty = Get-DecisionField $x 'type'
        foreach ($k in $script:DecisionRequired) { if (-not (Get-DecisionField $x $k)) { Add-Finding 'FAIL' 'malformed' $x.id "field '$k' is empty" } }
        if ($ty -and $script:DecisionTypes -notcontains $ty) { Add-Finding 'FAIL' 'malformed' $x.id "unknown type '$ty'" }
        if ($st -and $script:DecisionStatuses -notcontains $st) { Add-Finding 'FAIL' 'malformed' $x.id "unknown status '$st'" }
        foreach ($u in $x.unknown) { Add-Finding 'WARN' 'malformed' $x.id "unknown field '$u'" }
        if ($st -eq 'approved') {
            $approvedText += ' ' + (($x.fields.Values | ForEach-Object { [string]$_ }) -join ' ').ToLower()
            $script:affectsAll += @(Split-DecisionList (Get-DecisionField $x 'affects'))
            if (-not (Get-DecisionField $x 'approved-on')) { Add-Finding 'FAIL' 'malformed' $x.id 'approved without approved-on' }
            $ap = Test-Approver (Get-DecisionField $x 'approved-by')
            if ($ap.ok -eq $false) { Add-Finding 'FAIL' 'invalid-approval' $x.id $ap.detail } elseif ($null -eq $ap.ok) { Add-Finding 'WARN' 'invalid-approval' $x.id $ap.detail }
            # decided-not-built
            foreach ($a in (Split-DecisionList (Get-DecisionField $x 'affects'))) { if (-not (Test-Path (Resolve-RepoFile $a))) { Add-Finding 'FAIL' 'decided-not-built' $x.id "affects '$a' does not exist" } }
            $vr = $null
            try { $vr = Test-Verify (Get-DecisionField $x 'verify') } catch { $vr = @{ ok = $false; detail = "verify error: $($_.Exception.Message)" } }
            if ($vr.ok -eq $false) { Add-Finding 'FAIL' 'decided-not-built' $x.id $vr.detail } elseif ($null -eq $vr.ok) { Add-Finding 'WARN' 'decided-not-built' $x.id $vr.detail }
            # needs-reapproval
            $ev = Get-DecisionField $x 'evidence'
            $shas = @([regex]::Matches($ev, '(?i)sha256\s*:?\s*([0-9a-f]{8,64})') | ForEach-Object { $_.Groups[1].Value.ToLower() })
            if ($lldSha -and $shas.Count) { foreach ($s in $shas) { if (-not $lldSha.StartsWith($s)) { Add-Finding 'FAIL' 'needs-reapproval' $x.id "approved against LLD sha256 $s, current lld.md is $($lldSha.Substring(0, 12))" } } }
            elseif ($lldSha -and $ev -match '(?i)lld') { Add-Finding 'WARN' 'needs-reapproval' $x.id 'evidence cites the LLD without a sha256 - approval is not tied to an LLD version' }
        } elseif ($st -match '^(proposed|rejected)$') {
            if (Get-DecisionField $x 'approved-by') { Add-Finding 'FAIL' 'malformed' $x.id "status $st but approved-by is set" }
        }
        if ($st -eq 'proposed') {
            $pb = Get-DecisionField $x 'proposed-by'
            if ($pb -match '(\d{4}-\d{2}-\d{2})') {
                $age = ((Get-Date).ToUniversalTime().Date - [datetime]::ParseExact($Matches[1], 'yyyy-MM-dd', $null)).Days
                if ($age -gt $MaxProposedDays) { Add-Finding 'WARN' 'stale-proposal' $x.id "proposed $age days ago - waiting for the approver" }
            }
        }
        # supersedes chain
        foreach ($s in (Split-DecisionList (Get-DecisionField $x 'supersedes'))) {
            if (-not $byId.ContainsKey($s)) { Add-Finding 'FAIL' 'supersedes' $x.id "supersedes unknown $s" }
            elseif ($st -eq 'approved' -and (Get-DecisionField $byId[$s] 'status') -ne 'superseded') { Add-Finding 'FAIL' 'supersedes' $s "superseded by approved $($x.id) but status is '$(Get-DecisionField $byId[$s] 'status')'" }
        }
    }
    foreach ($x in $decs) {   # cycles
        $seenIds = @{}; $cur = $x
        while ($cur) {
            if ($seenIds.ContainsKey($cur.id)) { Add-Finding 'FAIL' 'supersedes' $x.id 'circular supersedes chain'; break }
            $seenIds[$cur.id] = 1
            $nxt = @(Split-DecisionList (Get-DecisionField $cur 'supersedes')) | Select-Object -First 1
            $cur = if ($nxt -and $byId.ContainsKey($nxt)) { $byId[$nxt] } else { $null }
        }
    }

    # answered questions count as grounded evidence (grounding GRD-11)
    $answers = ''
    $qj = Join-Path $d.FullName 'questions.json'
    if (Test-Path $qj) { try { foreach ($q in @((Read-Text $qj | ConvertFrom-Json).questions)) { if ($q.status -in 'answered', 'assumed') { $answers += ' ' + ("$($q.answer) $($q.proposedDefault)").ToLower() } } } catch { } }

    # built-not-decided
    foreach ($e in (Get-CodeElements $d.FullName)) {
        if ($e.kind -eq 'invalid') { Add-Finding 'FAIL' 'built-not-decided' $e.where 'file is not valid JSON'; continue }
        $needle = if ($e.key) { $e.key } else { $e.name.ToLower() }
        $src = $null
        if ($lldText.Contains($needle)) { $src = 'LLD' }
        elseif ($approvedText.Contains($needle)) { $src = 'decision' }
        elseif ($answers.Contains($needle)) { $src = 'answer' }
        elseif ($skillsText.Contains($needle)) { $src = 'standard' }
        if ($e.kind -eq 'retryPolicy' -and $src -eq 'standard') { $src = $null }
        if (-not $src) { Add-Finding 'FAIL' 'built-not-decided' "$($e.kind) $($e.name)" "in $($e.where): traces to no LLD text, approved decision, answered question or standard - propose a decision (Add-DecisionEntry.ps1)" }
    }

    $fails = @($f | Where-Object sev -eq 'FAIL').Count
    $warnsN = @($f | Where-Object sev -eq 'WARN').Count
    if ($fails) { $anyFail = $true }
    $pending = @($decs | Where-Object { (Get-DecisionField $_ 'status') -eq 'proposed' })
    Write-Host "$($d.Name): $fails FAIL, $warnsN WARN, $($decs.Count) decisions ($($pending.Count) proposed)"
    foreach ($x in $f) { Write-Host "  $($x.sev) $($x.check) $($x.subject): $($x.detail)" }

    if (-not $Fast -and -not $NoReport) {
        $md = New-Object System.Collections.Generic.List[string]
        $md.Add("# Reconciliation - $($d.Name)"); $md.Add('')
        $md.Add('Generated by Invoke-DecisionReconciliation.ps1 - do not edit. The next agent session reads this file.'); $md.Add('')
        $md.Add("Result: $(if ($fails) { 'FAIL' } else { 'PASS' }) ($fails FAIL, $warnsN WARN)  ")
        $md.Add("Decisions: $($decs.Count) total, $($pending.Count) proposed  ")
        $md.Add("LLD sha256: $(if ($lldSha) { $lldSha } else { 'lld/lld.md missing' })  ")
        $md.Add("Run: $((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mmZ'))"); $md.Add('')
        if ($f.Count) {
            $md.Add('## To do'); $md.Add('')
            foreach ($x in ($f | Sort-Object sev, check)) { $md.Add("- [ ] **$($x.sev)** $($x.check) - $($x.subject): $($x.detail)") }
            $md.Add('')
        }
        if ($pending.Count) {
            $md.Add('## Waiting for approval'); $md.Add('')
            foreach ($x in $pending) { $md.Add("- $($x.id) $($x.title)") }
            $md.Add('')
        }
        [System.IO.File]::WriteAllText((Join-Path $d.FullName 'reconciliation.md'), (($md -join "`n") + "`n"), $utf8)
    }
}
if ($anyFail) { exit 1 }
exit 0
