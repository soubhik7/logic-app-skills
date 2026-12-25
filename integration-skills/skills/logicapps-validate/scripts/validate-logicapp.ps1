<#
.SYNOPSIS
  Static validator for the Logic Apps Standard project (workflows, settings, connections).
.PARAMETER Root
  Path to the Logic App project folder (default: src\LogicApp, else logicapp or <any folder>\logicapp that contains host.json, under the repo root).
.EXAMPLE
  pwsh -NoProfile -File .github/skills/logicapps-validate/scripts/validate-logicapp.ps1 -Root src/LogicApps/<app>
  Exit code 0 = no errors, 1 = errors found. Warnings never fail the run.
#>
param([string]$Root, [string]$Spec)

$ErrorActionPreference = 'Stop'
if (-not $Root) {
    # repo root = nearest ancestor with .git (works in the central repo and in a project's .github/skills)
    $repo = $PSScriptRoot; while ($repo -and -not (Test-Path (Join-Path $repo '.git'))) { $up = Split-Path $repo -Parent; if ($up -eq $repo) { $repo = $null; break }; $repo = $up }
    if (-not $repo) { $repo = (Get-Location).Path }
    $Root = Join-Path $repo 'src\LogicApp'
    $apps = @(Get-ChildItem (Join-Path $repo 'src\LogicApps') -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'host.json') })
    if ($apps.Count -eq 1) { $Root = $apps[0].FullName }
    if (-not (Test-Path $Root)) {
        $cand = @(Join-Path $repo 'logicapp') + @(Get-ChildItem $repo -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'logicapp' })
        $hit = $cand | Where-Object { (Test-Path $_) -and (Test-Path (Join-Path $_ 'host.json')) } | Select-Object -First 1
        if ($hit) { $Root = $hit }
    }
}
$errors = New-Object System.Collections.Generic.List[string]
$warns  = New-Object System.Collections.Generic.List[string]
function Err($m)  { $script:errors.Add($m) }
function Warn($m) { $script:warns.Add($m) }

# ---- evidence registry (anti-hallucination) ----
$regPath = Join-Path $PSScriptRoot '../../governance-grounding/assets/verified-registry.json'
$registry = $null
if (Test-Path $regPath) { try { $registry = Get-Content $regPath -Raw | ConvertFrom-Json } catch { Err "verified-registry.json invalid: $($_.Exception.Message)" } }
else { Warn "verified-registry.json not found next to the skills - evidence checks skipped" }
function Test-OpTier($spId, $opId) {
    if (-not $registry) { return 'skip' }
    foreach ($o in $registry.serviceProviderOperations.verifiedInRepo) { if ($o.serviceProviderId -eq $spId -and $o.operationId -eq $opId) { return 'verified' } }
    foreach ($o in $registry.serviceProviderOperations.documentedUnverified) { if ($o.serviceProviderId -eq $spId -and $o.operationId -eq $opId) { return 'unverified' } }
    return 'unknown'
}

function Read-Json($path) {
    try { return Get-Content $path -Raw | ConvertFrom-Json } catch { Err "$path : invalid JSON - $($_.Exception.Message)"; return $null }
}

# Flatten all actions (recursing into Scope/If/Switch/Foreach/Until) -> list of @{Name;Node;Parent;Siblings}
function Get-Actions($actionsObj, $parent, $list) {
    if ($null -eq $actionsObj) { return }
    foreach ($p in $actionsObj.PSObject.Properties) {
        $node = $p.Value
        $list.Add([pscustomobject]@{ Name = $p.Name; Node = $node; Parent = $parent; Siblings = $actionsObj })
        if ($node.actions) { Get-Actions $node.actions $p.Name $list }
        if ($node.else -and $node.else.actions) { Get-Actions $node.else.actions $p.Name $list }
        if ($node.cases) { foreach ($c in $node.cases.PSObject.Properties) { Get-Actions $c.Value.actions $p.Name $list } }
        if ($node.default -and $node.default.actions) { Get-Actions $node.default.actions $p.Name $list }
    }
}


# ---- expression parsing (B-407) ----
# Yields every expression string of a JSON value: '@expr' (whole string) and '@{expr}' segments of interpolated strings.
function Get-ExpressionsFromString([string]$s) {
    if ($null -eq $s -or -not $s.Contains('@')) { return }
    if ($s.StartsWith('@@')) { return }
    if ($s.StartsWith('@') -and -not $s.StartsWith('@{')) { $s.Substring(1); return }
    $i = 0
    while ($i -lt $s.Length) {
        if ($s[$i] -eq '@' -and $i + 1 -lt $s.Length -and $s[$i + 1] -eq '@') { $i += 2; continue }
        if ($s[$i] -eq '@' -and $i + 1 -lt $s.Length -and $s[$i + 1] -eq '{') {
            $j = $i + 2; $inStr = $false; $depth = 1
            while ($j -lt $s.Length) {
                $ch = $s[$j]
                if ($inStr) { if ($ch -eq "'") { if ($j + 1 -lt $s.Length -and $s[$j + 1] -eq "'") { $j++ } else { $inStr = $false } } }
                elseif ($ch -eq "'") { $inStr = $true }
                elseif ($ch -eq '{') { $depth++ }
                elseif ($ch -eq '}') { $depth--; if ($depth -eq 0) { break } }
                $j++
            }
            if ($depth -ne 0) { '<<UNTERMINATED>>' + $s.Substring($i + 2); return }
            $s.Substring($i + 2, $j - $i - 2)
            $i = $j + 1; continue
        }
        $i++
    }
}
function Get-StringValues($node) {
    if ($null -eq $node) { return }
    if ($node -is [string]) { $node; return }
    if ($node -is [System.Collections.IEnumerable] -and $node -isnot [string]) { foreach ($x in $node) { Get-StringValues $x }; return }
    if ($node -is [psobject] -and $node.PSObject.Properties) { foreach ($p in $node.PSObject.Properties) { Get-StringValues $p.Value } }
}
# Returns problem strings for one expression: unbalanced quotes/parens/brackets and unknown function names.
function Test-WdlExpression([string]$expr, [string[]]$knownFunctions) {
    if ($expr.StartsWith('<<UNTERMINATED>>')) { return "unterminated '@{' interpolation in: $($expr.Substring(16))" }
    $problems = New-Object System.Collections.Generic.List[string]
    $stack = New-Object System.Collections.Generic.Stack[char]
    $i = 0; $n = $expr.Length
    while ($i -lt $n) {
        $ch = $expr[$i]
        if ($ch -eq "'") {
            $i++
            while ($i -lt $n) { if ($expr[$i] -eq "'") { if ($i + 1 -lt $n -and $expr[$i + 1] -eq "'") { $i += 2; continue } else { break } }; $i++ }
            if ($i -ge $n) { $problems.Add("unterminated string literal in: $expr"); return $problems }
            $i++; continue
        }
        if ($ch -in '(', '[') { $stack.Push($ch) }
        elseif ($ch -in ')', ']') {
            $want = if ($ch -eq ')') { '(' } else { '[' }
            if ($stack.Count -eq 0 -or $stack.Pop() -ne $want) { $problems.Add("unbalanced '$ch' in: $expr"); return $problems }
        }
        elseif ([char]::IsLetter($ch) -or $ch -eq '_') {
            $j = $i; while ($j -lt $n -and ([char]::IsLetterOrDigit($expr[$j]) -or $expr[$j] -eq '_')) { $j++ }
            $word = $expr.Substring($i, $j - $i)
            $k = $j; while ($k -lt $n -and [char]::IsWhiteSpace($expr[$k])) { $k++ }
            $prev = if ($i -gt 0) { $expr[$i - 1] } else { ' ' }
            if ($k -lt $n -and $expr[$k] -eq '(' -and $prev -ne '.') {
                if ($knownFunctions -and ($knownFunctions -notcontains $word.ToLower())) { $problems.Add("unknown function '$word' in: $expr") }
            }
            $i = $j; continue
        }
        $i++
    }
    if ($stack.Count -gt 0) { $problems.Add("unclosed '$($stack.Peek())' in: $expr") }
    return $problems
}
# Returns the name of an action that is part of a runAfter cycle in the given sibling set, else $null (B-406).
function Find-RunAfterCycle($siblings) {
    $state = @{}   # 1 = visiting, 2 = done
    $found = $null
    function Visit($name) {
        if ($script:cycleFound) { return }
        if ($state[$name] -eq 2) { return }
        if ($state[$name] -eq 1) { $script:cycleFound = $name; return }
        $state[$name] = 1
        $node = $siblings.$name
        if ($node -and $node.runAfter) { foreach ($r in $node.runAfter.PSObject.Properties) { if ($siblings.PSObject.Properties.Name -contains $r.Name) { Visit $r.Name } } }
        $state[$name] = 2
    }
    $script:cycleFound = $null
    foreach ($nm in $siblings.PSObject.Properties.Name) { Visit $nm; if ($script:cycleFound) { return $script:cycleFound } }
    return $null
}

# ---- settings files ----
$envFiles = 'Devsettings','QAsettings','Stagesettings','Prodsettings','DRsettings'
$settingKeys = @{}
# Company Guardrails standard (CFG-13): the platform sets these when the Logic App is created; deploying them can overwrite
# runtime storage and delete workflows. local.settings.json is not checked (local run only).
$platformKeys = @('AzureWebJobsStorage', 'WEBSITE_CONTENTAZUREFILECONNECTIONSTRING', 'WEBSITE_CONTENTSHARE', 'WEBSITE_RUN_FROM_PACKAGE',
    'FUNCTIONS_EXTENSION_VERSION', 'FUNCTIONS_WORKER_RUNTIME', 'APPINSIGHTS_INSTRUMENTATIONKEY', 'APPLICATIONINSIGHTS_CONNECTION_STRING',
    'APP_KIND', 'WEBSITE_VNET_ROUTE_ALL', 'WEBSITE_ENABLE_SYNC_UPDATE_SITE', 'WEBSITE_NODE_DEFAULT_VERSION')
foreach ($f in $envFiles) {
    $path = Join-Path $Root "$f.json"
    if (-not (Test-Path $path)) { Err "Missing settings file $f.json"; continue }
    $j = Read-Json $path
    if ($null -eq $j) { continue }
    $names = @($j | ForEach-Object { $_.name })
    $dups = $names | Group-Object | Where-Object Count -gt 1
    foreach ($d in $dups) { Err "$f.json : duplicate setting '$($d.Name)'" }
    $settingKeys[$f] = $names
    foreach ($s in $j) {
        if ($s.name -match '(?i)(key|secret|password|connectionstring)' -and $s.value -and $s.value -notmatch '^@Microsoft\.KeyVault\(' -and $s.name -notmatch '(?i)disable|Name$') {
            Err "$f.json : '$($s.name)' looks like a secret but is not a Key Vault reference"
        }
        if ($platformKeys -contains $s.name -or "$($s.name)" -like 'AzureFunctionsJobHost__logging__*') {
            Err "$f.json : platform runtime setting '$($s.name)' must not be deployed (CFG-13, company Guardrails standard) - remove it; log level and sampling go through the Platform Team"
        } elseif ("$($s.name)" -like 'WEBSITE_*') {
            Warn "$f.json : '$($s.name)' is an Azure-managed WEBSITE_* setting - do not write it to settings files (CFG-12)"
        }
    }
}
if ($settingKeys.Count -gt 1) {
    $all = $settingKeys.Values | ForEach-Object { $_ } | Sort-Object -Unique
    foreach ($f in $settingKeys.Keys) {
        foreach ($n in $all) {
            if ($settingKeys[$f] -notcontains $n -and $n -notlike 'Workflows.*') { Err "$f.json : missing setting '$n' (present in other env files)" }
        }
    }
}
$knownSettings = @()
if ($settingKeys.ContainsKey('Devsettings')) { $knownSettings = $settingKeys['Devsettings'] }

# ---- connections ----
$connNames = @()
$managedNames = @()
$connPath = Join-Path $Root 'connections.json'
if (Test-Path $connPath) {
    $c = Read-Json $connPath
    if ($c -and $c.managedApiConnections) { $managedNames = @($c.managedApiConnections.PSObject.Properties.Name) }
    if ($c -and $c.serviceProviderConnections) {
        $connNames = @($c.serviceProviderConnections.PSObject.Properties.Name)
        foreach ($m in [regex]::Matches((Get-Content $connPath -Raw), "appsetting\('([^']+)'\)")) {
            if ($knownSettings -notcontains $m.Groups[1].Value) { Err "connections.json : appsetting '$($m.Groups[1].Value)' not defined in Devsettings.json" }
        }
    }
}

# ---- workflows ----
$wfDirs = Get-ChildItem $Root -Directory -Filter 'wf-*' -ErrorAction SilentlyContinue
if (-not $wfDirs) { Warn "No wf-* workflow folders found under $Root" }
if (@($wfDirs).Count -gt 15) { Warn "$(@($wfDirs).Count) workflows in one Logic App - the company guideline is 10-15; record an exception (justification, expected count, mitigation) as a DEC (LBO-14)" }
foreach ($dir in $wfDirs) {
    $wfPath = Join-Path $dir.FullName 'workflow.json'
    $tag = "[$($dir.Name)]"
    if (-not (Test-Path $wfPath)) { Err "$tag workflow.json missing"; continue }
    $raw = Get-Content $wfPath -Raw
    $wf = Read-Json $wfPath
    if ($null -eq $wf) { continue }
    $def = $wf.definition
    if (-not $def) { Err "$tag no 'definition'"; continue }
    if ($wf.kind -notin 'stateful','stateless') { Err "$tag 'kind' must be stateful|stateless" }
    if (-not ($dir.Name -match '^wf-[A-Za-z0-9]+to[A-Za-z0-9]+-[A-Za-z0-9]+$' -or $dir.Name -match '^wf-[a-z0-9]+(-[a-z0-9]+){1,4}$')) { Warn "$tag folder name should match wf-<Source>to<Target>-<Entity> or wf-<domain>-<verb>-<entity> (lowercase kebab)" }

    # triggers
    $trigNames = @($def.triggers.PSObject.Properties.Name)
    if ($trigNames.Count -ne 1) { Err "$tag must have exactly one trigger (found $($trigNames.Count))" }
    foreach ($t in $def.triggers.PSObject.Properties) {
        $tv = $t.Value
        $sp = $tv.inputs.serviceProviderConfiguration
        if ($sp -and $connNames -notcontains $sp.connectionName) { Err "$tag trigger '$($t.Name)' uses unknown connection '$($sp.connectionName)'" }
        $isBatch = $tv.inputs.parameters -and $tv.inputs.parameters.PSObject.Properties.Name -contains 'maxMessageCount'
        if ($sp -and $sp.operationId -match 'peekLock' -and -not $tv.splitOn -and -not $isBatch) { Err "$tag peek-lock trigger '$($t.Name)' missing splitOn (or maxMessageCount for a batch trigger)" }
        if ($isBatch) { Warn "$tag UNVERIFIED trigger parameter 'maxMessageCount' on '$($t.Name)' - confirm with a designer export (see governance-grounding)" }
        if ($sp -and $registry) {
            $tier = Test-OpTier $sp.serviceProviderId $sp.operationId
            if ($tier -eq 'unverified') { Warn "$tag UNVERIFIED operation '$($sp.operationId)' ($($sp.serviceProviderId)) on trigger '$($t.Name)' - needs repo/designer evidence" }
            if ($tier -eq 'unknown') { Warn "$tag UNKNOWN operation '$($sp.operationId)' ($($sp.serviceProviderId)) on trigger '$($t.Name)' - not in verified-registry.json" }
        }
        if ($registry -and $tv.type -notin @($registry.triggerTypes.verifiedInRepo) + @($registry.triggerTypes.coreWdl)) { Err "$tag trigger '$($t.Name)' has unknown type '$($tv.type)'" }
        if ($tv.type -eq 'Recurrence') {
            if ($t.Name -match '(?i)(\d+)[_\- ]?(sec|min|hour|hr|day|week)') {
                $rcount = [int]$Matches[1]
                $unit = @{ sec = 'Second'; min = 'Minute'; hour = 'Hour'; hr = 'Hour'; day = 'Day'; week = 'Week' }[$Matches[2].ToLower()]
                if ($rcount -ne [int]$tv.recurrence.interval -or $unit -ne $tv.recurrence.frequency) { Warn "$tag Recurrence trigger '$($t.Name)' name implies $rcount $unit but recurrence is interval=$($tv.recurrence.interval) frequency=$($tv.recurrence.frequency)" }
            }
            if (-not $tv.recurrence.timeZone) { Warn "$tag Recurrence trigger '$($t.Name)' has no timeZone (use UTC)" }
        }
        # Central release pipeline gate (TRG-16): Service Bus and Recurrence triggers need concurrency.runs, a whole number 1-30
        $isSbTrigger = $sp -and ("$($sp.serviceProviderId)" -match '(?i)servicebus')
        if ($tv.type -eq 'Recurrence' -or $isSbTrigger) {
            $conc = $tv.runtimeConfiguration.concurrency
            $runs = $conc.runs
            if ($null -eq $runs) { Err "$tag trigger '$($t.Name)' has no runtimeConfiguration.concurrency.runs - the central pipeline requires 1-30 on Service Bus and Recurrence triggers (TRG-16)" }
            elseif (-not ($runs -is [int] -or $runs -is [long]) -or $runs -lt 1 -or $runs -gt 30) { Err "$tag trigger '$($t.Name)' concurrency.runs '$runs' must be a whole number from 1 to 30 (TRG-16)" }
            elseif ($tv.type -eq 'Recurrence' -and $runs -ne 1) { Warn "$tag Recurrence trigger '$($t.Name)' concurrency.runs is $runs - the standard is 1 (TRG-10)" }
            if ($null -ne $conc.maximumWaitingRuns -and $conc.maximumWaitingRuns -lt 1) { Err "$tag trigger '$($t.Name)' maximumWaitingRuns must be at least 1 (TRG-16)" }
        }
    }

    # actions
    $list = New-Object System.Collections.Generic.List[object]
    Get-Actions $def.actions $null $list
    $names = $list | ForEach-Object { $_.Name }
    foreach ($d in ($names | Group-Object | Where-Object Count -gt 1)) { Err "$tag duplicate action name '$($d.Name)'" }
    foreach ($n in $names) { if ($n.Length -gt 80) { Err "$tag action name > 80 chars: $n" } }

    # Profile A scopes are Try/Catch; Profile B (StarterKit) uses Scope-Try/Scope-Catch. HTTP (Request) workflows may answer from Catch with a Response.
    $tryName = @('Try','Scope-Try') | Where-Object { $def.actions.$_ } | Select-Object -First 1
    $catchName = @('Catch','Scope-Catch') | Where-Object { $def.actions.$_ } | Select-Object -First 1
    $isHttp = $false; foreach ($tp in $def.triggers.PSObject.Properties) { if ($tp.Value.type -eq 'Request') { $isHttp = $true } }
    if (-not $tryName) { Err "$tag missing top-level scope 'Try' (or 'Scope-Try')" }
    if (-not $catchName) {
        $respCatch = $false
        foreach ($a in $list) { if (-not $a.Parent -and $a.Node.type -eq 'Response' -and $tryName -and $null -ne $a.Node.runAfter.$tryName) { $respCatch = $true } }
        if ($isHttp -and $respCatch) { Warn "$tag no Catch scope; a top-level Response runs after '$tryName' instead (accepted for HTTP workflows - prefer a Catch scope)" }
        else { Err "$tag missing top-level scope 'Catch' (or 'Scope-Catch')" }
    }
    else {
        $ra = if ($tryName) { $def.actions.$catchName.runAfter.$tryName } else { $null }
        if (-not $ra) { Err "$tag $catchName must runAfter $tryName" }
        else {
            if ($ra -notcontains 'FAILED') { Err "$tag $catchName must runAfter $tryName with FAILED (it only runs on: $($ra -join ', '))" }
            elseif ($ra -notcontains 'TIMEDOUT') { if ($isHttp) { Warn "$tag $catchName should also listen for TIMEDOUT" } else { Err "$tag Catch must runAfter Try [FAILED, TIMEDOUT]" } }
        }
        $hasTerm = $false; $hasResp = $false
        foreach ($a in $list) {
            if ($a.Parent -eq $catchName -and $a.Node.type -eq 'Terminate') { $hasTerm = $true }
            if ($a.Parent -eq $catchName -and $a.Node.type -eq 'Response') { $hasResp = $true }
        }
        if (-not $hasTerm -and -not ($isHttp -and $hasResp)) { Err "$tag $catchName has no Terminate action (HTTP workflows may use a Response instead)" }
    }
    if ($isHttp -and -not ($list | Where-Object { $_.Node.type -eq 'Response' })) { Err "$tag HTTP-triggered workflow has no Response action (caller would time out)" }

    foreach ($a in $list) {
        $n = $a.Node; $nm = $a.Name
        # runAfter targets exist in same sibling set
        # the designer omits an empty runAfter on first actions, so a missing property is valid
        if ($null -ne $n.runAfter) {
            foreach ($r in $n.runAfter.PSObject.Properties) {
                if (-not ($a.Siblings.PSObject.Properties.Name -contains $r.Name)) { Err "$tag '$nm' runAfter references '$($r.Name)' which is not a sibling action" }
                foreach ($s in $r.Value) { if ($s -notin 'SUCCEEDED','FAILED','SKIPPED','TIMEDOUT') { Err "$tag '$nm' runAfter invalid status '$s'" } }
            }
        }
        # evidence registry: action types / operations / liquid kinds
        if ($registry) {
            $known = @($registry.actionTypes.verifiedInRepo) + @($registry.actionTypes.coreWdl)
            if ($n.type -in @($registry.actionTypes.documentedUnverified)) { Warn "$tag UNVERIFIED action type '$($n.type)' ('$nm') - needs designer-export/repo evidence; report as UNVERIFIED" }
            elseif ($n.type -notin $known) { Err "$tag '$nm' has unknown action type '$($n.type)' (not in verified-registry.json)" }
            if ($n.type -eq 'ServiceProvider') {
                $spc = $n.inputs.serviceProviderConfiguration
                $tier = Test-OpTier $spc.serviceProviderId $spc.operationId
                if ($tier -eq 'unverified') { Warn "$tag UNVERIFIED operation '$($spc.operationId)' ($($spc.serviceProviderId)) in '$nm' - needs repo/designer evidence" }
                if ($tier -eq 'unknown') { Warn "$tag UNKNOWN operation '$($spc.operationId)' ($($spc.serviceProviderId)) in '$nm' - not in verified-registry.json" }
            }
            if ($n.type -eq 'Liquid') {
                if ($n.kind -in @($registry.liquidKinds.documentedUnverified)) { Warn "$tag UNVERIFIED Liquid kind '$($n.kind)' in '$nm'" }
                elseif ($n.kind -notin @($registry.liquidKinds.verifiedInRepo)) { Err "$tag Liquid '$nm' has invalid kind '$($n.kind)'" }
            }
        }
        # InitializeVariable top level only
        if ($n.type -eq 'InitializeVariable' -and $a.Parent) { Err "$tag '$nm' InitializeVariable must be at top level" }
        # Http rules
        if ($n.type -eq 'Http') {
            if (-not $n.inputs.retryPolicy) { Err "$tag Http '$nm' missing retryPolicy" }
            if ($n.inputs.uri -and $n.inputs.uri -notmatch 'appsetting\(|variables\(|parameters\(') { Err "$tag Http '$nm' uri is hard-coded (use appsetting)" }
            foreach ($h in $n.inputs.headers.PSObject.Properties) { if ($h.Name -match '(?i)key|authorization|secret' -and "$($h.Value)" -notmatch '@') { Err "$tag Http '$nm' header '$($h.Name)' is a literal; use appsetting() or a token from a prior action" } }
        }
        # ServiceProvider connection exists
        if ($n.type -eq 'ServiceProvider') {
            $cn = $n.inputs.serviceProviderConfiguration.connectionName
            if ($connNames -notcontains $cn) { Err "$tag '$nm' uses unknown connection '$cn'" }
        }
        # literal environment-specific parameters
        if ($n.type -eq 'ServiceProvider' -and $n.inputs.parameters) {
            foreach ($pp in $n.inputs.parameters.PSObject.Properties) {
                if ($pp.Name -in 'containerName','databaseId','containerId','tableName','queueName' -and $pp.Value -is [string] -and $pp.Value -notmatch '@') { Warn "$tag '$nm' parameter '$($pp.Name)' is a literal ('$($pp.Value)'); use appsetting()" }
            }
        }
        # managed connector must be defined
        if ($n.type -eq 'ApiConnection') {
            $ref = $n.inputs.host.connection.referenceName
            if ($ref -and $managedNames -notcontains $ref) { Warn "$tag '$nm' uses managed connection '$ref' that is not defined under managedApiConnections in connections.json (UNVERIFIED)" }
        }
        # child workflow must exist
        if ($n.type -eq 'Workflow') {
            $child = $n.inputs.host.workflow.id
            if ($child -and -not (Test-Path (Join-Path $Root (Join-Path $child 'workflow.json')))) { Err "$tag '$nm' calls child workflow '$child' which has no folder/workflow.json under the project" }
        }
        # Foreach safety
        if ($n.type -eq 'Foreach' -and $n.foreach -notmatch 'coalesce\(') { Warn "$tag Foreach '$nm' source is not wrapped in coalesce(...)" }
        if ($n.type -eq 'Until' -and (-not $n.limit.count -or -not $n.limit.timeout)) { Err "$tag Until '$nm' must set limit.count and limit.timeout" }
        if ($n.type -eq 'Switch' -and -not $n.default) { Warn "$tag Switch '$nm' has no default" }
        if ($n.type -eq 'If' -and -not $n.else) { Warn "$tag If '$nm' has no else branch" }
        if ($n.type -in 'Xslt','Liquid') {
            $mapName = $n.inputs.map.name
            if ($mapName -and -not (Test-Path (Join-Path $Root "Artifacts\Maps\$mapName"))) { Err "$tag $($n.type) '$nm' map '$mapName' not found in Artifacts/Maps" }
            if ($nm -notmatch '(?i)transform') { Warn "$tag $($n.type) action '$nm' should contain 'Transform' (Catch treats it as non-recoverable)" }
        }
    }

    # per distinct sibling set, by object identity (an If's 'actions' and 'else' branches share a parent name
    # but are different sets - keying by parent name alone would silently skip one of them)
    $seenSiblingSets = New-Object System.Collections.Generic.List[object]
    foreach ($a in $list) {
        $already = $false
        foreach ($s in $seenSiblingSets) { if ([object]::ReferenceEquals($s, $a.Siblings)) { $already = $true; break } }
        if ($already) { continue }
        $seenSiblingSets.Add($a.Siblings)
        # runAfter cycles (B-406)
        $cyc = Find-RunAfterCycle $a.Siblings
        if ($cyc) { Err "$tag runAfter cycle involving '$cyc'$(if ($a.Parent) { " inside '$($a.Parent)'" })" }
        # single entry point per sibling set (B-412): more than one action with no runAfter in the same scope
        # is almost always disconnected/hallucinated wiring, not a deliberate design - exactly one action may
        # start a scope unwired; everything else must runAfter its stated predecessor (GEN-06)
        $roots = @($a.Siblings.PSObject.Properties | Where-Object { -not $_.Value.runAfter -or ($_.Value.runAfter.PSObject.Properties | Measure-Object).Count -eq 0 } | ForEach-Object { $_.Name })
        if ($roots.Count -gt 1) {
            Err "$tag sibling set $(if ($a.Parent) { "inside '$($a.Parent)'" } else { 'at top level' }) has $($roots.Count) actions with no runAfter ($($roots -join ', ')) - exactly one action may start a scope unwired; wire the rest to the predecessor the LLD/source describes (B-412)"
        }
    }
    # expression parse (B-407): balanced quotes/parens and known WDL function names
    $fnList = if ($registry -and $registry.expressionFunctions) { @($registry.expressionFunctions.coreWdl | ForEach-Object { "$_".ToLower() }) } else { @() }
    $exprSeen = @{}
    foreach ($sv in (Get-StringValues $def)) {
        foreach ($ex in (Get-ExpressionsFromString $sv)) {
            if ($exprSeen.ContainsKey($ex)) { continue }
            $exprSeen[$ex] = 1
            foreach ($pr in (Test-WdlExpression $ex $fnList)) { Err "$tag expression: $pr" }
        }
    }

    # expression references
    foreach ($m in [regex]::Matches($raw, "(?:body|outputs|actions|result)\(\\*'([^'\\]+)\\*'\)")) {
        $ref = $m.Groups[1].Value
        if ($names -notcontains $ref) { Err "$tag expression references unknown action '$ref'" }
    }
    $varNames = @(); foreach ($a in $list) { if ($a.Node.type -eq 'InitializeVariable') { foreach ($v in $a.Node.inputs.variables) { $varNames += $v.name.ToLower() } } }
    foreach ($m in [regex]::Matches($raw, "variables\(\\*'([^'\\]+)\\*'\)")) {
        if ($varNames -notcontains $m.Groups[1].Value.ToLower()) { Err "$tag references undeclared variable '$($m.Groups[1].Value)'" }
    }
    foreach ($a in $list) {
        if ($a.Node.type -in 'SetVariable','IncrementVariable','DecrementVariable','AppendToArrayVariable','AppendToStringVariable') {
            if ($varNames -notcontains $a.Node.inputs.name.ToLower()) { Err "$tag '$($a.Name)' targets undeclared variable '$($a.Node.inputs.name)'" }
        }
    }
    foreach ($m in [regex]::Matches($raw, "appsetting\(\\*'([^'\\]+)\\*'\)")) {
        $k = $m.Groups[1].Value
        if ($k -like 'WEBSITE_*') { continue }   # platform settings Azure sets on every Logic App (e.g. WEBSITE_SITE_NAME)
        foreach ($f in $settingKeys.Keys) { if ($settingKeys[$f] -notcontains $k) { Err "$tag appsetting '$k' missing in $f.json" } }
    }
    # logger raw secrets
    if ($raw -match '(?i)https?://[^"@]*(vault|apim|\.mars)') { Warn "$tag contains a literal URL - confirm it is not environment specific" }
}

# ---- LLD traceability coverage (B-409): -Spec <workflow-spec.json> ----
# Every spec step id (recursing into then/else/body) must appear as an action name (step.name, else step.id) in a workflow.json,
# unless the step is marked "outOfScope": true.
if ($Spec) {
    if (-not (Test-Path $Spec)) { Err "traceability: spec file not found: $Spec" }
    else {
        $specObj = Read-Json $Spec
        if ($specObj) {
            $allNames = @()
            foreach ($dir in $wfDirs) {
                $wp = Join-Path $dir.FullName 'workflow.json'
                if (Test-Path $wp) { $w = Get-Content $wp -Raw | ConvertFrom-Json; $l = New-Object System.Collections.Generic.List[object]; Get-Actions $w.definition.actions $null $l; $allNames += @($l | ForEach-Object { $_.Name }) }
            }
            function Test-StepTrace($steps, $wfName) {
                foreach ($st in @($steps)) {
                    if ($null -eq $st) { continue }
                    $expected = if ($st.name) { $st.name } else { $st.id }
                    if ($st.outOfScope -ne $true -and $allNames -notcontains $expected) { Err "traceability: [$wfName] spec step '$($st.id)' (action '$expected') has no action in any workflow.json and is not marked outOfScope" }
                    Test-StepTrace $st.then $wfName; Test-StepTrace $st.else $wfName; Test-StepTrace $st.body $wfName
                }
            }
            foreach ($swf in @($specObj.workflows)) { Test-StepTrace $swf.steps $swf.name }
        }
    }
}

# ---- host.json ----
$hostPath = Join-Path $Root 'host.json'
if (Test-Path $hostPath) { Read-Json $hostPath | Out-Null } else { Err 'host.json missing' }

# ---- report ----
foreach ($w in $warns)  { Write-Host "WARN  $w" -ForegroundColor Yellow }
foreach ($e in $errors) { Write-Host "ERROR $e" -ForegroundColor Red }
Write-Host ("`nLogic App validation: {0} error(s), {1} warning(s)" -f $errors.Count, $warns.Count)
if ($errors.Count -gt 0) { exit 1 } else { exit 0 }
