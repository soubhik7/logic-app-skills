<#
.SYNOPSIS
  sessionStart hook: (1) check the synced skills against .github/.skills-lock.json, (2) give the agent the inner-loop
  state as additionalContext: pending decisions (status: proposed), open questions, last reconciliation result,
  a one-line memory summary per LLD (docs/integrations/<ID>/memory/), facts awaiting approval, and the session id to
  record the end-of-session episode with (checked by the agentStop completion gate).
  The agent opens the session by asking the human about the pending items.
  Never blocks (sessionStart cannot block); a failed integrity check is reported as a STOP instruction.
#>
. (Join-Path $PSScriptRoot 'HookLib.ps1')
try {
    $in = Read-HookInput
    $root = Get-RepoRoot ([string]$in.cwd)
    $lines = New-Object System.Collections.Generic.List[string]

    # 1. integrity (project repos only)
    if (-not (Test-CentralRepo $root)) {
        $gh = Join-Path $root '.github'
        $check = Join-Path $gh 'skills/governance-skills/scripts/Test-SkillsIntegrity.ps1'
        if (Test-Path $check) {
            $out = & (Get-Process -Id $PID).Path -NoProfile -File $check -Root $gh -Quiet 2>&1
            if ($LASTEXITCODE -ne 0) {
                $lines.Add('STOP - skills integrity check FAILED. Do not build anything. Tell the user to re-sync with tools/sync/Sync-Skills.ps1:')
                foreach ($l in @($out | Select-Object -First 15)) { $lines.Add("  $l") }
            } else {
                $lock = Join-Path $gh '.skills-lock.json'
                if (Test-Path $lock) { $lk = Get-Content $lock -Raw | ConvertFrom-Json; $lines.Add("Skills integrity OK - integration-skills v$($lk.version) ($($lk.ref)).") }
            }
        } else { $lines.Add('WARN no synced skills found in .github/skills (run Sync-Skills.ps1).') }
    }

    # 2. inner-loop state per integration (+ per-LLD memory summary when the memory helpers are available)
    $intRoot = Join-Path $root 'docs/integrations'
    $skills = @((Join-Path $root '.github/skills'), (Join-Path $root 'skills')) | Where-Object { Test-Path $_ } | Select-Object -First 1
    $memLib = if ($skills) { Join-Path $skills 'governance-decision-log/scripts/MemoryLib.ps1' } else { $null }
    $hasMem = $false
    if ($memLib -and (Test-Path $memLib)) { . $memLib; $hasMem = $true }
    if (Test-Path $intRoot) {
        foreach ($d in (Get-ChildItem $intRoot -Directory | Where-Object { $_.Name -notlike '_*' } | Sort-Object Name)) {
            $items = New-Object System.Collections.Generic.List[string]
            $dec = Join-Path $d.FullName 'decisions.md'
            if (Test-Path $dec) {
                $cur = $null
                foreach ($l in (Get-Content $dec)) {
                    if ($l -match '^##\s+(DEC-[A-Za-z0-9-]+)\s+(.*)$') { $cur = "$($Matches[1]) $($Matches[2])"; continue }
                    if ($cur -and $l -match '^\s*-\s*status:\s*proposed\b') { $items.Add("pending decision: $cur"); $cur = $null }
                }
            }
            $q = Join-Path $d.FullName 'questions.md'
            if (Test-Path $q) {
                foreach ($l in (Get-Content $q)) { if ($l -match '^\s*[-|]\s*\[ \]\s*(.+)$' -or $l -match '^\|\s*(Q[0-9]+)\s*\|.*\|\s*open\s*\|') { $items.Add("open question: $($Matches[1])") } }
            }
            $rec = Join-Path $d.FullName 'reconciliation.md'
            if (Test-Path $rec) {
                $sum = (Get-Content $rec | Where-Object { $_ -match '^(Result|Summary):' } | Select-Object -First 1)
                if ($sum) { $items.Add("last reconciliation: $sum") }
                foreach ($l in (Get-Content $rec | Where-Object { $_ -match '^- \[ \] ' } | Select-Object -First 10)) { $items.Add("to do: $($l.Substring(6))") }
            }
            if ($hasMem) {
                $mem = Read-AllMemory $d.FullName   # a List (do not wrap in @(): that nests the List as one item)
                if ($mem.Count) {
                    $sup = Get-SupersededIds $mem
                    $liveMem = @($mem | Where-Object { @('active', 'proposed') -contains (Get-MemField $_ 'status') -and -not $sup.ContainsKey($_.id) })
                    $sha = Get-LldShaShort $d.FullName
                    $nLess = @($liveMem | Where-Object { @('lesson', 'known-issue') -contains (Get-MemField $_ 'type') }).Count
                    $old = @($liveMem | Where-Object { (Get-MemField $_ 'type') -ne 'episode' -and $sha -ne 'none' -and (Get-MemField $_ 'lld-sha') -and (Get-MemField $_ 'lld-sha') -ne $sha }).Count
                    $last = @($liveMem | Where-Object { (Get-MemField $_ 'type') -eq 'episode' } | Sort-Object { [int](($_.id -split '-')[-1]) } -Descending | Select-Object -First 1)
                    $sum = "memory: $nLess lesson(s)/known issue(s)"
                    if ($last.Count) { $sum += "; last episode $(((Get-MemField $last[0] 'recorded') -split 'T')[0]) $(Get-MemField $last[0] 'outcome') - $(Get-MemField $last[0] 'text')" }
                    if ($old) { $sum += "; $old entr(y/ies) written against an older LLD - re-check them" }
                    $items.Add("$sum. Load: Get-IntegrationMemory.ps1 -Integration $($d.Name)")
                    foreach ($f in @($liveMem | Where-Object { (Get-MemField $_ 'type') -eq 'fact' -and (Get-MemField $_ 'status') -eq 'proposed' } | Select-Object -First 5)) {
                        $items.Add("fact awaiting approval: $($f.id) $($f.title)")
                    }
                }
                $mm = Join-Path $d.FullName 'memory/MAINTENANCE.md'
                if (Test-Path $mm) {
                    foreach ($l in (Get-Content $mm | Where-Object { $_ -match '^- \[ \] ' } | Select-Object -First 8)) { $items.Add("memory to do: $($l.Substring(6))") }
                }
            }
            if ($items.Count) {
                $lines.Add("Integration $($d.Name):")
                foreach ($i in ($items | Select-Object -First 25)) { $lines.Add("  - $i") }
            }
        }
    }
    if ($lines.Count) {
        $lines.Add('Open the session by asking the user about the pending decisions, open questions and facts awaiting approval above. Chat "yes" is not an approval: approval = a person editing decisions.md / memory files.')
    }
    if ($hasMem -and (Test-Path $intRoot)) {
        $sid = if ($in.sessionId) { " -SessionId $($in.sessionId)" } else { '' }
        $lines.Add("Memory: before planning or building an integration, run Get-IntegrationMemory.ps1 -Integration <folder> [-Workflow wf-...] and apply its lessons. Before you finish, record one episode per integration you worked on: Add-MemoryEntry.ps1 -Integration <folder> -Type episode -Outcome <passed|failed|blocked|partial> -Workflows <wf-...> -Title <...> -Text <...> -Source session$sid (the completion gate checks it). Record a lesson (-Type lesson -Scope <wf-name|lld>) whenever you fix a failure.")
    }
    if ($lines.Count) { Write-HookOutput @{ additionalContext = ($lines -join "`n") } }
    Add-LedgerLine $root ([ordered]@{ event = 'sessionStart'; sessionId = $in.sessionId; timestamp = $in.timestamp; source = $in.source })
    exit 0
}
catch { [Console]::Error.WriteLine("sessionStart hook error: $($_.Exception.Message)"); exit 0 }
