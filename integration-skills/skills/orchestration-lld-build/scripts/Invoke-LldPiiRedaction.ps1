<#
.SYNOPSIS
  PII gate (LBO-12, orchestrator step 0a-pii): strips personal data from an LLD before any later stage reads it.
  Writes a redacted copy and a value-free report; the original LLD (lld/, immutable, D11) is never changed.
.DESCRIPTION
  Every PII value is replaced by a stable placeholder [PII:CATEGORY-NN] (same value -> same placeholder), so
  structure, field names, workflow names, queue names and every other business token stay intact for readiness,
  spec extraction and mapping. Detection, in this order:
    1. Keyed values  - JSON "key": "v", XML <key>v</key> and "Label: v" lines whose key is a personal-data field
                       (firstName, email, phone, dateOfBirth, ssn, iban, cardNumber, addressLine1, Author, Owner,
                       Approved by, ...). A bare "Name: v" label line counts only when v is a person name (also all
                       lower case) without integration words (Request, Queue, Workflow, Order, ...); "name" in JSON,
                       XML and tables stays technical. A keyed card value needs 4+ digits ("string(16)" is kept).
    2. Tables        - Markdown table columns headed Author / Owner / Contact / Reviewer / Approver / Changed by ...
                       (a plain "Name" column only when the table also has Role / Email / Phone / Team / Title).
    3. Propagation   - every person name found in 1-2 is also replaced wherever else it appears (a name found in
                       lower case also in its capitalised form; matching is otherwise case-sensitive).
    4. Free text     - e-mail addresses, international phone numbers, IBAN (mod-97 checked), card numbers
                       (Luhn checked), US SSN, UK NI number.
  Not detected (a person reviews the redacted copy): names or postal addresses in prose without a label, content of
  images and of the original/ binary (Word/PDF).
  Fictional domains (example.com/.org/.net, contoso.com, fabrikam.com, *.test, *.invalid, *.example) are kept.
  Values listed in pii-allow.json (OutDir, maintained by a person: { "allow": ["integration-support@corp.com"] }) are
  kept - use it for functional mailboxes or system accounts the build really needs.
.PARAMETER Integration  Folder under docs/integrations; implies -Lld <it>/lld/lld.md and -OutDir <it>.
.PARAMETER Lld          LLD file (Markdown). Use instead of -Integration.
.PARAMETER OutDir       Output folder for lld-redacted.md and pii-report.json.
.PARAMETER RepoRoot     Repository root for -Integration (default current directory).
.PARAMETER AllowFile    Allow-list JSON (default <OutDir>/pii-allow.json when it exists).
.PARAMETER MapOut       Optional placeholder -> original value map for a person who must re-identify values. Refused
                        inside a git work tree: the map is PII and must never be committed.
.OUTPUTS  <OutDir>/lld-redacted.md, <OutDir>/pii-report.json (counts, categories, line numbers, placeholders - no values).
          Exit 0 = no PII found (copy written), 1 = PII redacted, 2 = bad input. Later stages proceed on 0 or 1.
.EXAMPLE
  pwsh -NoProfile -File .github/skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1 -Integration I003797-teta-payroll
#>
param(
    [string]$Integration = '',
    [string]$Lld = '',
    [string]$OutDir = '',
    [string]$RepoRoot = '',
    [string]$AllowFile = '',
    [string]$MapOut = ''
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false

# ---------------- inputs ----------------
if ($Integration) {
    if ($Integration -notmatch '^[A-Za-z0-9._-]+$') { Write-Host "ERROR bad integration id '$Integration'"; exit 2 }
    if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }
    $intDir = Join-Path $RepoRoot "docs/integrations/$Integration"
    if (-not $Lld) { $Lld = Join-Path $intDir 'lld/lld.md' }
    if (-not $OutDir) { $OutDir = $intDir }
}
if (-not $Lld) { Write-Host 'ERROR give -Integration <ID> or -Lld <file>'; exit 2 }
if (-not (Test-Path $Lld -PathType Leaf)) { Write-Host "ERROR LLD not found: $Lld"; exit 2 }
$lldPath = (Resolve-Path $Lld).Path
if (-not $OutDir) { $OutDir = Split-Path $lldPath -Parent }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path
$outLld = Join-Path $OutDir 'lld-redacted.md'
if ($outLld -eq $lldPath) { Write-Host 'ERROR output would overwrite the LLD'; exit 2 }

function Test-InGitTree([string]$path) {
    $d = $path
    while ($d) {
        if (Test-Path (Join-Path $d '.git')) { return $true }
        $p = Split-Path $d -Parent
        if ($p -eq $d) { break }
        $d = $p
    }
    return $false
}
if ($MapOut) {
    $mapDir = Split-Path ([System.IO.Path]::GetFullPath($MapOut)) -Parent
    if (Test-InGitTree $mapDir) { Write-Host "ERROR -MapOut '$MapOut' is inside a git work tree. The map holds the original PII; write it outside any repository."; exit 2 }
}

$allow = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
if (-not $AllowFile) { $cand = Join-Path $OutDir 'pii-allow.json'; if (Test-Path $cand) { $AllowFile = $cand } }
if ($AllowFile) {
    if (-not (Test-Path $AllowFile)) { Write-Host "ERROR allow file not found: $AllowFile"; exit 2 }
    try { foreach ($a in @(([System.IO.File]::ReadAllText((Resolve-Path $AllowFile).Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json).allow)) { if ("$a".Trim()) { [void]$allow.Add("$a".Trim()) } } }
    catch { Write-Host "ERROR allow file is not valid JSON: $AllowFile"; exit 2 }
}

$text = [System.IO.File]::ReadAllText($lldPath, [System.Text.Encoding]::UTF8)
$srcSha = (Get-FileHash -Algorithm SHA256 -Path $lldPath).Hash.ToLower()

# ---------------- state ----------------
$valueToPh = @{}                                  # "<CAT>|<value>" -> placeholder
$phToValue = [ordered]@{}
$counter = @{}
$findings = New-Object System.Collections.Generic.List[object]
$persons = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)

function Get-Placeholder([string]$cat, [string]$value) {
    $k = "$cat|$value"
    if ($script:valueToPh.ContainsKey($k)) { return $script:valueToPh[$k] }
    if (-not $script:counter.ContainsKey($cat)) { $script:counter[$cat] = 0 }
    $script:counter[$cat]++
    $ph = '[PII:{0}-{1:D2}]' -f $cat, $script:counter[$cat]
    $script:valueToPh[$k] = $ph
    $script:phToValue[$ph] = $value
    return $ph
}
function Get-LineNo([string]$s, [int]$index) { return ([regex]::Matches($s.Substring(0, $index), "`n").Count + 1) }
function Add-Finding([string]$cat, [string]$rule, [int]$line, [string]$ph) {
    $script:findings.Add([ordered]@{ placeholder = $ph; category = $cat; rule = $rule; line = $line })
}
# placeholders, expressions, empty or not-a-value cells are never PII
$notValueRx = '^\s*(<[^>]*>|\{\{.*\}\}|@\{.*|@[A-Za-z]+\(.*|\$\{.*|\[.*\]\(.*\)|null|true|false|none|n/?a|tbd|tbc|todo|-+|\*+|_+|\.+)?\s*$'
function Test-Skip([string]$v) {
    if ($v -match $script:notValueRx) { return $true }
    if ($v -match '^\s*\[PII:[A-Z-]+\d+\]\s*$') { return $true }
    return $script:allow.Contains($v.Trim())
}
# a person name: 2-4 capitalised words, particles allowed, optional initials ("J. R. Smith", "Anna van der Berg")
# (U+2019 is written as the regex escape \u2019: PowerShell reads a literal curly apostrophe as a closing quote)
$nameRx = '^(?:\p{Lu}\.\s?)*\p{Lu}[\p{L}''\u2019-]+(?:\s+(?:\p{Lu}\.|(?:van|von|de|der|den|da|di|du|le|la|del|bin|al)\b|\p{Lu}[\p{L}''\u2019-]+)){1,4}$'
# all-lowercase names ("amit kumar"): only ever tested where a label already says the value is a person
$lowerNameRx = '^\p{Ll}[\p{Ll}''\u2019-]+(?:\s+\p{Ll}[\p{Ll}''\u2019-]+){1,3}$'
# a bare "Name:" label also names workflows, queues and interfaces, so its value is a person only without these words
$techWordRx = '(?i)\b(request|response|message|queue|topic|event|order|invoice|lot|workflow|flow|process|interface|api|app|application|connector|adapter|file|batch|job|schema|map|mapping|table|field|endpoint|trigger|action|report|record|master|data|sync|notification|alert|error|status|type|logic|function|storage|blob|database|server|gateway|bus|hub|feed|export|import|inbound|outbound|transfer|transform|update|create|delete|lookup|test)\b'
function Test-PersonName([string]$v) {
    $t = $v.Trim()
    if ($t.Length -gt 60) { return $false }
    if ($t -match '(?i)\b(team|group|department|dept|support|service|services|desk|office|board|committee|system|platform|integration|admin|administrator|operations|ops|owner|tbd)\b') { return $false }
    return (($t -cmatch $script:nameRx) -or ($t -cmatch $script:lowerNameRx))
}
# a keyed card value: digits with separators or masks, at least 4 digits ("string(16)" is a spec, not a card)
function Test-CardValue([string]$v) {
    $t = $v.Trim()
    return (($t -match '^[\d\s.*#xX-]+$') -and ([regex]::Matches($t, '\d').Count -ge 4))
}

# key -> category for personal-data fields (normalised: lower case, no _ - space)
function Get-KeyCategory([string]$key) {
    $k = ($key -replace '[\s_\-\.]', '').ToLowerInvariant() -replace '^.*:', ''
    switch -Regex ($k) {
        '^(e?mail|emailaddress|emailid|contactemail|personalemail|workemail)$' { return 'EMAIL' }
        '^(phone|phonenumber|telephone|tel|mobile|mobilenumber|mobilephone|cell|cellphone|contactphone|homephone|workphone|fax)$' { return 'PHONE' }
        '^(dob|dateofbirth|birthdate|birthday)$' { return 'DOB' }
        '^(ssn|socialsecuritynumber|nationalid|nationalidentifier|nino|nationalinsurancenumber|passport|passportnumber|passportno|taxid|tin|personnummer|bsn|aadhaar|pan)$' { return 'NATIONAL-ID' }
        '^(iban|bankaccount|bankaccountnumber|accountholdername|sortcode|routingnumber)$' { return 'BANK' }
        '^(cardnumber|cardno|cardnum|creditcard|creditcardnumber|creditcardno|debitcard|debitcardnumber|ccnumber|ccno|paymentcard|paymentcardnumber|primaryaccountnumber)$' { return 'CARD' }
        '^(addressline\d?|street|streetaddress|streetname|homeaddress|address|postaladdress|residentialaddress)$' { return 'ADDRESS' }
        '^(firstname|lastname|fullname|givenname|familyname|middlename|surname|forename|maidenname|preferredname|displayname|employeename|customername|contactname|personname|recipientname|sendername|holdername|cardholdername)$' { return 'PERSON' }
        '^(author|authors|owner|businessowner|technicalowner|dataowner|productowner|preparedby|reviewedby|approvedby|approver|approvers|reviewer|reviewers|contact|contactperson|contacts|changedby|modifiedby|updatedby|createdby|requestedby|requester|requestor|assignee|assignedto|responsible|sme|stakeholder|stakeholders|architect|developer|lead|projectmanager|pm)$' { return 'PERSON-LABEL' }
        default { return $null }
    }
}
# value handling per category; returns the replacement or $null to keep the value
function Convert-Value([string]$cat, [string]$v, [string]$rule, [int]$line) {
    if (Test-Skip $v) { return $null }
    if ($cat -eq 'PERSON-LABEL' -or $cat -eq 'NAME-LABEL') {
        # label lines may hold several names: "A Smith, B Jones" / "A Smith; B Jones" / "A Smith / B Jones" / "A Smith<br>B Jones"
        $parts = [regex]::Split($v, '\s*(?:,|;|/|&|\band\b|<br\s*/?>)\s*')
        $changed = $false; $out = $v
        foreach ($p in $parts) {
            $n = ($p -replace '<[^>]*>', '' -replace '\s*\([^)]*\)\s*$', '').Trim()
            if (-not $n -or (Test-Skip $n) -or -not (Test-PersonName $n)) { continue }
            if ($cat -eq 'NAME-LABEL' -and $n -match $script:techWordRx) { continue }
            $ph = Get-Placeholder 'PERSON' $n; [void]$script:persons.Add($n)
            $out = $out.Replace($n, $ph); $changed = $true
            Add-Finding 'PERSON' $rule $line $ph
        }
        if ($changed) { return $out } else { return $null }
    }
    if ($cat -eq 'CARD' -and -not (Test-CardValue $v)) { return $null }
    if ($cat -eq 'PERSON') { [void]$script:persons.Add($v.Trim()) }
    $ph = Get-Placeholder $cat $v.Trim()
    Add-Finding $cat $rule $line $ph
    return $ph
}

# ---------------- 1. keyed values ----------------
$keyAlt = '[A-Za-z][A-Za-z0-9_\-\.]*'
# JSON  "key": "value"
$text = [regex]::Replace($text, ('"(?<k>' + $keyAlt + ')"(?<sep>\s*:\s*)"(?<v>[^"\r\n]*)"'), {
        param($m)
        $cat = Get-KeyCategory $m.Groups['k'].Value
        if (-not $cat) { return $m.Value }
        $r = Convert-Value $cat $m.Groups['v'].Value 'keyed-json' (Get-LineNo $text $m.Index)
        if ($null -eq $r) { return $m.Value }
        return '"' + $m.Groups['k'].Value + '"' + $m.Groups['sep'].Value + '"' + $r + '"'
    })
# XML  <ns:key attr="..">value</ns:key>
$text = [regex]::Replace($text, ('<(?<k>(?:[A-Za-z][\w\-]*:)?' + $keyAlt + ')(?<a>\s[^>\r\n]*)?>(?<v>[^<\r\n]+)</\k<k>>'), {
        param($m)
        $cat = Get-KeyCategory $m.Groups['k'].Value
        if (-not $cat) { return $m.Value }
        $r = Convert-Value $cat $m.Groups['v'].Value 'keyed-xml' (Get-LineNo $text $m.Index)
        if ($null -eq $r) { return $m.Value }
        return '<' + $m.Groups['k'].Value + $m.Groups['a'].Value + '>' + $r + '</' + $m.Groups['k'].Value + '>'
    })
# Label lines  "Author: Jane Doe", "- **Approved by:** Jane Doe", "email = x@y", YAML "owner: Jane Doe".
# A bare "Name:" counts here only (not in JSON/XML/tables, where "name" is mostly technical).
$text = [regex]::Replace($text, '(?m)^(?<pre>[ \t>]*(?:[-*+][ \t]+)?\**_*)(?<k>[A-Za-z][A-Za-z \-_\.]{1,40}?)(?<mid>\**_*[ \t]*[:=][ \t]*\**_*[ \t]*)(?<v>[^\r\n|"{}]+?)(?<post>[ \t]*\**_*[ \t]*)$', {
        param($m)
        $cat = Get-KeyCategory $m.Groups['k'].Value
        if (-not $cat -and $m.Groups['k'].Value.Trim() -match '(?i)^names?$') { $cat = 'NAME-LABEL' }
        if (-not $cat) { return $m.Value }
        $r = Convert-Value $cat $m.Groups['v'].Value 'label-line' (Get-LineNo $text $m.Index)
        if ($null -eq $r) { return $m.Value }
        return $m.Groups['pre'].Value + $m.Groups['k'].Value + $m.Groups['mid'].Value + $r + $m.Groups['post'].Value
    })

# ---------------- 2. markdown tables ----------------
$lines = $text -split "`n", -1
$i = 0
while ($i -lt $lines.Count) {
    $isRow = { param($l) $l -match '^\s*\|.*\|\s*\r?$' }
    if (-not (& $isRow $lines[$i]) -or ($i + 1 -ge $lines.Count) -or ($lines[$i + 1] -notmatch '^\s*\|?\s*:?-{2,}')) { $i++; continue }
    $cr = if ($lines[$i].EndsWith("`r")) { "`r" } else { '' }
    $headers = @(($lines[$i].TrimEnd("`r").Trim().Trim('|')) -split '\|' | ForEach-Object { ($_ -replace '[*_`]', '').Trim() })
    $hasContext = @($headers | Where-Object { (Get-KeyCategory $_) -in @('EMAIL', 'PHONE') -or $_ -match '(?i)^(role|title|job title|position|team|department|organi[sz]ation|company|responsibility|responsibilities)$' }).Count -gt 0
    $cols = @{}
    for ($c = 0; $c -lt $headers.Count; $c++) {
        $cat = Get-KeyCategory $headers[$c]
        if ($cat) { $cols[$c] = $cat }
        elseif ($hasContext -and $headers[$c] -match '(?i)^(name|names|person|people|full name)$') { $cols[$c] = 'PERSON-LABEL' }
    }
    $j = $i + 2
    while ($j -lt $lines.Count -and (& $isRow $lines[$j])) {
        if ($cols.Count) {
            $raw = $lines[$j].TrimEnd("`r")
            $lead = $raw.Substring(0, $raw.IndexOf('|') + 1)
            $body = $raw.Substring($lead.Length)
            $trail = if ($body.EndsWith('|')) { '|' } else { '' }
            if ($trail) { $body = $body.Substring(0, $body.Length - 1) }
            $cells = $body -split '\|', -1
            $changed = $false
            foreach ($c in @($cols.Keys)) {
                if ($c -ge $cells.Count) { continue }
                $cell = $cells[$c]; $v = $cell.Trim()
                $cat = $cols[$c]
                if ($cat -eq 'PERSON') { $cat = 'PERSON-LABEL' }   # cells may hold several names
                $r = Convert-Value $cat $v 'table-column' ($j + 1)
                if ($null -ne $r) { $cells[$c] = $cell.Replace($v, $r); $changed = $true }
            }
            if ($changed) { $lines[$j] = $lead + ($cells -join '|') + $trail + $cr }
        }
        $j++
    }
    $i = $j
}
$text = $lines -join "`n"

# ---------------- 3. propagate person names ----------------
# a name found in lower case is also looked for capitalised; matching stays case-sensitive so a capitalised
# name ("Will Grant") never eats ordinary prose ("will grant"). $valueToPh ignores case, so both share one placeholder.
$variants = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
foreach ($n in $persons) {
    [void]$variants.Add($n)
    if ($n -ceq $n.ToLowerInvariant()) { [void]$variants.Add([regex]::Replace($n, '(^|\s)(\S)', { param($c) $c.Groups[1].Value + $c.Groups[2].Value.ToUpperInvariant() })) }
}
foreach ($n in @($variants | Sort-Object Length -Descending)) {
    $ph = Get-Placeholder 'PERSON' $n
    $rx = '(?<![\w\[:-])' + [regex]::Escape($n) + '(?![\w])'
    $text = [regex]::Replace($text, $rx, { param($m) Add-Finding 'PERSON' 'propagated' (Get-LineNo $text $m.Index) $ph; return $ph })
}

# ---------------- 4. free-text patterns ----------------
function Test-Luhn([string]$d) {
    $sum = 0; $alt = $false
    for ($x = $d.Length - 1; $x -ge 0; $x--) {
        $n = [int][string]$d[$x]
        if ($alt) { $n *= 2; if ($n -gt 9) { $n -= 9 } }
        $sum += $n; $alt = -not $alt
    }
    return ($sum % 10 -eq 0)
}
function Test-Iban([string]$s) {
    $s = ($s -replace '\s', '').ToUpperInvariant()
    if ($s.Length -lt 15 -or $s.Length -gt 34) { return $false }
    $r = $s.Substring(4) + $s.Substring(0, 4)
    $num = ''
    foreach ($ch in $r.ToCharArray()) { if ($ch -match '[A-Z]') { $num += ([int][char]$ch - 55) } else { $num += $ch } }
    $mod = 0
    foreach ($ch in $num.ToCharArray()) { $mod = ($mod * 10 + [int][string]$ch) % 97 }
    return ($mod -eq 1)
}
$fictional = '(?i)@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|contoso\.com|fabrikam\.com|[\w-]+\.(?:test|invalid|example))$'
$patterns = @(
    @{ cat = 'EMAIL'; rx = '(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])'; check = { param($v) $v -notmatch $fictional } },
    @{ cat = 'PHONE'; rx = '(?<![\w+])\+\d{1,3}(?:[ .\-]?\(?\d{1,5}\)?){2,6}(?![\w])'; check = { param($v) $n = ($v -replace '\D', '').Length; ($n -ge 8 -and $n -le 15) } },
    @{ cat = 'PHONE'; rx = '(?<![\w(])\(\d{3}\) ?\d{3}-\d{4}(?![\w])'; check = { param($v) $true } },
    @{ cat = 'BANK'; rx = '\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b'; check = { param($v) Test-Iban $v } },
    @{ cat = 'CARD'; rx = '(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])'; check = { param($v) $d = $v -replace '\D', ''; ($d.Length -ge 13 -and $d.Length -le 19 -and (Test-Luhn $d) -and $d -notmatch '^(\d)\1+$') } },
    @{ cat = 'NATIONAL-ID'; rx = '(?<![\d-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])'; check = { param($v) $true } },
    @{ cat = 'NATIONAL-ID'; rx = '\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b'; check = { param($v) $true } }
)
foreach ($p in $patterns) {
    $text = [regex]::Replace($text, $p.rx, {
            param($m)
            $v = $m.Value
            if ((Test-Skip $v) -or -not (& $p.check $v)) { return $v }
            $ph = Get-Placeholder $p.cat $v
            Add-Finding $p.cat 'pattern' (Get-LineNo $text $m.Index) $ph
            return $ph
        })
}

# ---------------- outputs ----------------
$header = "<!-- PII-REDACTED copy of $(Split-Path $lldPath -Leaf) (sha256 $srcSha) by Invoke-LldPiiRedaction.ps1. Later stages read this file, not the original. Placeholders [PII:CAT-NN] stand for removed personal data; a value the build needs becomes a setting with a <TODO:...> value, never a literal. -->`n"
[System.IO.File]::WriteAllText($outLld, $header + $text, $utf8)
$outSha = (Get-FileHash -Algorithm SHA256 -Path $outLld).Hash.ToLower()

$byCat = [ordered]@{}
foreach ($g in ($findings | Group-Object { $_.category } | Sort-Object Name)) { $byCat[$g.Name] = [ordered]@{ occurrences = $g.Count; distinctValues = @($g.Group | ForEach-Object { $_.placeholder } | Select-Object -Unique).Count } }
$report = [ordered]@{
    schemaVersion = 1
    generatedOn   = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    tool          = 'orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1'
    source        = [ordered]@{ path = (Split-Path $lldPath -Leaf); sha256 = $srcSha }
    redacted      = [ordered]@{ path = 'lld-redacted.md'; sha256 = $outSha }
    allowList     = $(if ($AllowFile) { (Split-Path $AllowFile -Leaf) } else { $null })
    total         = $findings.Count
    categories    = $byCat
    findings      = @($findings | Sort-Object { $_.line })
    limits        = @(
        'Names and postal addresses in prose without a label are not detected - a person reviews lld-redacted.md.',
        'Images and files in lld/original/ (Word/PDF) are not scanned; they still hold the original data.',
        'No original values are stored in this report.'
    )
}
[System.IO.File]::WriteAllText((Join-Path $OutDir 'pii-report.json'), (($report | ConvertTo-Json -Depth 6) + "`n"), $utf8)

if ($MapOut) {
    [System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath($MapOut), (($phToValue | ConvertTo-Json -Depth 3) + "`n"), $utf8)
    Write-Host "Re-identification map written to $MapOut (outside the repo; keep it private, delete when done)."
}

Write-Host "PII redaction: $($findings.Count) occurrence(s), $($phToValue.Count) distinct value(s) -> $outLld"
foreach ($k in $byCat.Keys) { Write-Host ("  {0,-12} {1,4} occurrence(s), {2,3} distinct" -f $k, $byCat[$k].occurrences, $byCat[$k].distinctValues) }
Write-Host 'Report: pii-report.json (no values). Next stage reads lld-redacted.md.'
if ($findings.Count) { exit 1 } else { exit 0 }
