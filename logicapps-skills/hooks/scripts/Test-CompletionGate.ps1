<#
.SYNOPSIS
  agentStop hook (completion gate). The agent cannot end its turn while an integration build in progress is
  incomplete. A build is in progress when docs/integrations/<ID>/solution.json exists and BLOCKED.md does not
  (a headless run that stopped on purpose writes BLOCKED.md instead of the build outputs).
  Blocks (decision=block; the reason becomes the agent's next prompt) when:
    - BUILD-REPORT.md or TRACEABILITY.md is missing
    - the PII gate (LBO-12) was not run on the current LLD: pii-report.json / lld-redacted.md missing, or
      pii-report.json source.sha256 differs from the lld/lld.md hash
    - TRACEABILITY.md does not mention every workflow / requirement id of solution.json
    - the Logic App validator reports errors for a Logic App the integration builds
    - unit test results (tests/**/TestResults/*.trx) contain failed tests
    - decisions.md is malformed, or a code element traces to no LLD text / approved decision (built-not-decided)
    - questions.json has an open BLOCKER that was never put to the user (no askedOn)
    - an integration worked on this session (uncommitted changes under its folder, or its id in this session's
      prompts in .ledger/runs.jsonl) has no memory episode for this session (memory/episodes.md, matched on
      '(session <sessionId>)', or recorded in the last 12 h when the payload has no session id), or its episode
      says 'failed' without a lesson / known issue from the same session. Applies to BLOCKED builds too.
  When stop_hook_active is true (this turn was already forced to continue once) the hook allows the stop, so the agent
  can hand the remaining problems to the user instead of looping. The CLI also ends after 8 consecutive blocks.
#>
. (Join-Path $PSScriptRoot 'HookLib.ps1')
try {
    $in = Read-HookInput
    if ($in -and $in.stop_hook_active) { exit 0 }
    $root = Get-RepoRoot ([string]$in.cwd)
    $intRoot = Join-Path $root 'docs/integrations'
    if (-not (Test-Path $intRoot)) { exit 0 }
    $shell = (Get-Process -Id $PID).Path
    $skills = @((Join-Path $root '.github/skills'), (Join-Path $root 'skills')) | Where-Object { Test-Path $_ } | Select-Object -First 1
    $problems = New-Object System.Collections.Generic.List[string]

    foreach ($d in (Get-ChildItem $intRoot -Directory | Where-Object { $_.Name -notlike '_*' })) {
        $sol = Join-Path $d.FullName 'solution.json'
        if (-not (Test-Path $sol)) { continue }
        if (Test-Path (Join-Path $d.FullName 'BLOCKED.md')) { continue }
        $id = $d.Name
        foreach ($f in 'BUILD-REPORT.md', 'TRACEABILITY.md') { if (-not (Test-Path (Join-Path $d.FullName $f))) { $problems.Add("${id}: $f missing (template in skill quality-traceability-testing)") } }

        # PII gate (LBO-12): the build must have run on a redacted copy of the current LLD
        $lldFile = Join-Path $d.FullName 'lld/lld.md'
        if (Test-Path $lldFile) {
            $piiRun = "run Invoke-LldPiiRedaction.ps1 -Integration $id and redo the stages that read the LLD from lld-redacted.md"
            $piiRep = Join-Path $d.FullName 'pii-report.json'
            if (-not (Test-Path $piiRep) -or -not (Test-Path (Join-Path $d.FullName 'lld-redacted.md'))) { $problems.Add("${id}: PII gate not run (pii-report.json / lld-redacted.md missing) - $piiRun") }
            else {
                try {
                    $repSha = [string](Get-Content $piiRep -Raw | ConvertFrom-Json).source.sha256
                    $curSha = (Get-FileHash -Algorithm SHA256 -Path $lldFile).Hash.ToLower()
                    if ($repSha -ne $curSha) { $problems.Add("${id}: pii-report.json was made from an older LLD (sha256 differs) - $piiRun") }
                } catch { $problems.Add("${id}: pii-report.json is not valid JSON - $piiRun") }
            }
        }

        $solText = Get-Content $sol -Raw
        $tr = Join-Path $d.FullName 'TRACEABILITY.md'
        if (Test-Path $tr) {
            $trText = Get-Content $tr -Raw
            $ids = @([regex]::Matches($solText, '\b(wf-[A-Za-z0-9-]+|REQ[_-]\d+)\b') | ForEach-Object Value | Select-Object -Unique)
            $missing = @($ids | Where-Object { $trText -notmatch [regex]::Escape($_) })
            if ($missing.Count) { $problems.Add("${id}: TRACEABILITY.md has no row for $($missing -join ', ')") }
        }

        # validator on the Logic Apps this integration builds
        $wfNames = @([regex]::Matches($solText, '\bwf-[A-Za-z0-9-]+') | ForEach-Object Value | Select-Object -Unique)
        $validator = if ($skills) { Join-Path $skills 'logicapps-validate/scripts/validate-logicapp.ps1' } else { $null }
        if ($validator -and (Test-Path $validator) -and $wfNames.Count) {
            foreach ($hj in @(Get-ChildItem (Join-Path $root 'src') -Recurse -Filter 'host.json' -ErrorAction SilentlyContinue)) {
                $la = $hj.Directory.FullName
                if (-not (Get-ChildItem $la -Directory -Filter 'wf-*' | Where-Object { $wfNames -contains $_.Name })) { continue }
                $out = & $shell -NoProfile -File $validator -Root $la 2>&1 | Out-String
                if ($LASTEXITCODE -ne 0) {
                    $e = @($out -split "`n" | Where-Object { $_ -match '^\s*ERROR' } | Select-Object -First 10)
                    $problems.Add("${id}: validator errors in $(ConvertTo-RepoPath $la $root):`n    " + ($e -join "`n    "))
                }
            }
        }

        # open BLOCKER questions never asked
        $qj = Join-Path $d.FullName 'questions.json'
        if (Test-Path $qj) {
            try {
                $open = @((Get-Content $qj -Raw | ConvertFrom-Json).questions | Where-Object { $_.severity -eq 'BLOCKER' -and $_.status -eq 'open' -and -not $_.askedOn })
                if ($open.Count) { $problems.Add("${id}: BLOCKER question(s) not yet put to the user: $(($open | ForEach-Object { "$($_.id) $($_.question)" }) -join ' | '). Ask them, set askedOn, and stop building until answered.") }
            } catch { $problems.Add("${id}: questions.json is not valid JSON") }
        }

        # decisions / built-not-decided (fast reconciliation, no network, no report)
        $rec = if ($skills) { Join-Path $skills 'governance-decision-log/scripts/Invoke-DecisionReconciliation.ps1' } else { $null }
        if ($rec -and (Test-Path $rec)) {
            $out = & $shell -NoProfile -File $rec -RepoRoot $root -Integration $id -Fast 2>&1
            if ($LASTEXITCODE -ne 0) {
                $fails = @($out | Where-Object { "$_" -match '^\s+FAIL\s' } | Select-Object -First 12)
                $problems.Add("${id}: decision reconciliation failed - record every choice with Add-DecisionEntry.ps1 (status proposed) or fix the code:`n    " + (($fails | ForEach-Object { "$_".Trim() }) -join "`n    "))
            }
        }
    }

    # end-of-session memory: one episode per integration worked on in this session (also for BLOCKED builds)
    $memLib = if ($skills) { Join-Path $skills 'governance-decision-log/scripts/MemoryLib.ps1' } else { $null }
    if ($memLib -and (Test-Path $memLib)) {
        . $memLib
        $sid = [string]$in.sessionId
        $folders = @(Get-ChildItem $intRoot -Directory | Where-Object { $_.Name -notlike '_*' })
        $touched = @{}
        # (a) uncommitted changes under docs/integrations/<folder>/
        try {
            $st = & git -C $root status --porcelain --untracked-files=all -- docs/integrations 2>$null
            if ($LASTEXITCODE -eq 0) {
                foreach ($l in @($st)) { if ("$l" -match 'docs/integrations/([^/_][^/]*)/') { $touched[$Matches[1]] = $true } }
            }
        } catch { }
        # (b) integration ids named in this session's prompts (ledger written by Write-Ledger.ps1)
        $ledger = Join-Path $root '.ledger/runs.jsonl'
        if ($sid -and (Test-Path $ledger)) {
            foreach ($l in (Get-Content $ledger)) {
                if ($l -notmatch [regex]::Escape($sid)) { continue }
                try { $r = $l | ConvertFrom-Json } catch { continue }
                if ([string]$r.sessionId -ne $sid) { continue }
                foreach ($iid in @($r.integrations)) { foreach ($f in $folders) { if ((($f.Name -split '-')[0]) -eq $iid) { $touched[$f.Name] = $true } } }
            }
        }
        $since = (Get-Date).ToUniversalTime().AddHours(-12)
        foreach ($f in $folders) {
            if (-not $touched.ContainsKey($f.Name)) { continue }
            $id = $f.Name
            $all = Read-AllMemory $f.FullName   # a List (do not wrap in @(): that nests the List as one item)
            $mine = @($all | Where-Object {
                    $rec = Get-MemField $_ 'recorded'
                    if ($sid) { return ($rec -match ('\(session ' + [regex]::Escape($sid) + '\)')) }
                    try { return ([datetime]::ParseExact(($rec -split ' ')[0], "yyyy-MM-dd'T'HH:mm'Z'", [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AssumeUniversal,AdjustToUniversal') -ge $since) } catch { return $false }
                })
            $eps = @($mine | Where-Object { (Get-MemField $_ 'type') -eq 'episode' })
            $sidArg = if ($sid) { " -SessionId $sid" } else { '' }
            if (-not $eps.Count) {
                $problems.Add("${id}: no memory episode for this session. Record what happened: Add-MemoryEntry.ps1 -Integration $id -Type episode -Outcome <passed|failed|blocked|partial> -Workflows <wf-...> -Title <...> -Text <ask, result, lesson> -Source session$sidArg")
            } elseif (@($eps | Where-Object { (Get-MemField $_ 'outcome') -eq 'failed' }).Count -and -not @($mine | Where-Object { @('lesson', 'known-issue') -contains (Get-MemField $_ 'type') }).Count) {
                $problems.Add("${id}: the episode says 'failed' but no lesson or known issue was recorded. Add one so the next session avoids it: Add-MemoryEntry.ps1 -Integration $id -Type lesson|known-issue -Scope <wf-name|lld> -Title <...> -Text <...> -Source <...>$sidArg")
            }
        }
    }

    # failed unit tests anywhere under tests/
    foreach ($trx in @(Get-ChildItem (Join-Path $root 'tests') -Recurse -Filter '*.trx' -ErrorAction SilentlyContinue)) {
        $t = Get-Content $trx.FullName -Raw
        if ($t -match 'outcome="Failed"') { $problems.Add("unit tests failed: $(ConvertTo-RepoPath $trx.FullName $root)") }
    }

    if ($problems.Count) {
        $reason = "Do not finish yet - the completion gate found problems:`n- " + ($problems -join "`n- ") + "`nFix them, or if a person must decide, say so to the user and write docs/integrations/<ID>/BLOCKED.md."
        if ($reason.Length -gt 8000) { $reason = $reason.Substring(0, 8000) + "`n... (truncated)" }
        Write-HookOutput ([ordered]@{ decision = 'block'; reason = $reason })
    }
    exit 0
}
catch { [Console]::Error.WriteLine("completion gate error: $($_.Exception.Message)"); exit 0 }
