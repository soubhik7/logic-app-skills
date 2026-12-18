<#
.SYNOPSIS
  subagentStop hook (judge output check). When a judge subagent (product-judge, llm-judge, outer-judge) finishes, its
  answer must be JSON that matches .github/skills/quality-judging/assets/verdict.schema.json (shape checked here): a verdict and, for
  every criterion, pass true/false with non-empty evidence. Otherwise the subagent is sent back (decision=block).
  Other subagents are not checked.
#>
. (Join-Path $PSScriptRoot 'HookLib.ps1')
try {
    $in = Read-HookInput
    if (-not $in) { exit 0 }
    if ($in.stop_hook_active) { exit 0 }
    $name = "$($in.agentName) $($in.agentType) $($in.agentDisplayName)"
    if ($name -notmatch '(?i)judge') { exit 0 }
    $resp = [string]$in.response
    if (-not $resp) { $resp = [string]$in.last_assistant_message }
    $m = [regex]::Match($resp, '(?s)\{.*\}')
    $problems = New-Object System.Collections.Generic.List[string]
    $v = $null
    if (-not $m.Success) { $problems.Add('the answer contains no JSON object') }
    else { try { $v = $m.Value | ConvertFrom-Json -Depth 20 } catch { $problems.Add("the JSON does not parse: $($_.Exception.Message)") } }
    if ($v) {
        if ($v.verdict -notin 'pass', 'fail', 'needs-human') { $problems.Add("verdict must be pass | fail | needs-human (got '$($v.verdict)')") }
        $crit = @($v.criteria)
        if (-not $crit.Count) { $problems.Add('criteria[] is empty') }
        foreach ($c in $crit) {
            if (-not $c.id) { $problems.Add('a criterion has no id') }
            if ($c.pass -isnot [bool]) { $problems.Add("criterion $($c.id): pass must be true or false") }
            if (-not "$($c.evidence)".Trim()) { $problems.Add("criterion $($c.id): evidence is empty - cite file:line, LLD section or test id") }
        }
        if ($v.verdict -eq 'pass' -and ($crit | Where-Object { $_.pass -eq $false })) { $problems.Add('verdict is pass but at least one criterion failed') }
    }
    if ($problems.Count) {
        Write-HookOutput ([ordered]@{ decision = 'block'; reason = "Your judge answer is not valid. Answer with JSON only, matching .github/skills/quality-judging/assets/verdict.schema.json:`n- " + ($problems -join "`n- ") })
    }
    exit 0
}
catch { [Console]::Error.WriteLine("judge output hook error: $($_.Exception.Message)"); exit 0 }
