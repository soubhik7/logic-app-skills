<#
.SYNOPSIS
  postToolUse hook (validate-on-write). After a file-writing tool call, runs the matching check and feeds problems
  back to the agent as additionalContext (postToolUse cannot block; exit 2 would only be a warning).
    Logic App files (workflow.json, connections.json, parameters.json, host.json, *settings*.json, *.liquid, Artifacts/**)
        -> skills/logicapps-validate/scripts/validate-logicapp.ps1 on the Logic App root (nearest folder with host.json)
    *.bicep                -> bicep build (or az bicep build) - compile errors and linter warnings
    apim/**/*.xml          -> XML well-formed + SEC-02 policy lint (auth, rate limit, size limit, or <base/>)
    other *.json           -> JSON parse
  Quiet (no output) when everything is clean or the file is not checked.
#>
. (Join-Path $PSScriptRoot 'HookLib.ps1')
try {
    $in = Read-HookInput
    if (-not $in) { exit 0 }
    $tool = [string]$in.toolName
    if ((Test-ReadOnlyTool $tool) -or (Test-ShellTool $tool)) { exit 0 }
    $root = Get-RepoRoot ([string]$in.cwd)
    $targs = ConvertTo-ToolArgs $in.toolArgs
    $paths = @(Get-ToolPaths $targs | ForEach-Object { ConvertTo-RepoPath $_ $root } | Where-Object { $_ } | Select-Object -Unique)
    if (-not $paths.Count) { exit 0 }
    $shell = (Get-Process -Id $PID).Path
    $msgs = New-Object System.Collections.Generic.List[string]
    $validated = @{}
    $validator = @(
        (Join-Path $root '.github/skills/logicapps-validate/scripts/validate-logicapp.ps1'),
        (Join-Path $root 'skills/logicapps-validate/scripts/validate-logicapp.ps1')
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1

    foreach ($rel in $paths) {
        if ($rel -match '(^|/)(\.github|skills|docs)/') { continue }   # governance / docs are not build outputs
        $full = if ([IO.Path]::IsPathRooted($rel)) { $rel } else { Join-Path $root $rel }
        if (-not (Test-Path $full -PathType Leaf)) { continue }

        if ($rel -match '(?i)(/workflow\.json|/connections\.json|/parameters\.json|/host\.json|\.liquid|/[^/]*settings[^/]*\.json|/Artifacts/)') {
            $d = Split-Path $full -Parent
            while ($d -and -not (Test-Path (Join-Path $d 'host.json'))) { $up = Split-Path $d -Parent; if ($up -eq $d) { $d = $null; break }; $d = $up }
            if ($d -and $validator -and -not $validated.ContainsKey($d)) {
                $validated[$d] = 1
                $out = & $shell -NoProfile -File $validator -Root $d 2>&1 | Out-String
                if ($LASTEXITCODE -ne 0) {
                    $errLines = @($out -split "`n" | Where-Object { $_ -match '^\s*ERROR' } | Select-Object -First 30)
                    $msgs.Add("validate-logicapp.ps1 found errors in $(ConvertTo-RepoPath $d $root) after editing $rel - fix them before continuing:`n" + ($errLines -join "`n"))
                }
            }
            continue
        }
        if ($rel -match '(?i)\.bicep$') {
            $bicep = Get-Command bicep -ErrorAction SilentlyContinue
            $az = Get-Command az -ErrorAction SilentlyContinue
            if ($bicep) { $out = & $bicep.Source build $full --stdout 2>&1 | Out-String }
            elseif ($az) { $out = & $az.Source bicep build --file $full --stdout 2>&1 | Out-String }
            else { $msgs.Add("$rel : bicep CLI not found - run 'bicep build' (L1 static check) before Gate B."); continue }
            $diag = @($out -split "`n" | Where-Object { $_ -match '(?i)\b(Error|Warning) BCP\d+|\b(Error|Warning)\b.*\(\d+,\d+\)' } | Select-Object -First 30)
            if ($LASTEXITCODE -ne 0 -or $diag.Count) { $msgs.Add("bicep build $rel :`n" + ($diag -join "`n")) }
            continue
        }
        if ($rel -match '(?i)(^|/)apim/.*\.xml$') {
            try { [xml]$x = Get-Content $full -Raw } catch { $msgs.Add("$rel : not well-formed XML - $($_.Exception.Message)"); continue }
            $t = Get-Content $full -Raw
            if ($t -notmatch '<inbound>') { $msgs.Add("$rel : policy has no <inbound> section"); continue }
            $inbound = [regex]::Match($t, '(?s)<inbound>(.*?)</inbound>').Groups[1].Value
            $inherits = $inbound -match '<base\s*/>'
            if (-not $inherits) {
                if ($inbound -notmatch '<(validate-jwt|validate-azure-ad-token|check-header|authentication-certificate)\b') { $msgs.Add("$rel : SEC-02 no authentication policy in <inbound> and no <base /> to inherit one") }
                if ($inbound -notmatch '<(rate-limit|rate-limit-by-key|quota|quota-by-key)\b') { $msgs.Add("$rel : SEC-02 no rate-limit/quota in <inbound> and no <base />") }
                if ($inbound -notmatch '<validate-content\b[^>]*max-size') { $msgs.Add("$rel : SEC-02 no request size limit (validate-content max-size) in <inbound> and no <base />") }
            }
            continue
        }
        if ($rel -match '(?i)\.json$') {
            try { Get-Content $full -Raw | ConvertFrom-Json -Depth 100 | Out-Null } catch { $msgs.Add("$rel : invalid JSON - $($_.Exception.Message)") }
        }
    }
    if ($msgs.Count) {
        $ctx = ($msgs -join "`n`n")
        if ($ctx.Length -gt 9000) { $ctx = $ctx.Substring(0, 9000) + "`n... (truncated)" }
        Write-HookOutput @{ additionalContext = $ctx }
    }
    exit 0
}
catch { [Console]::Error.WriteLine("validate-on-write hook error: $($_.Exception.Message)"); exit 0 }
