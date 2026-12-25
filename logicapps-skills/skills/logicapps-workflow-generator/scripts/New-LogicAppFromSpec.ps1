<#
.SYNOPSIS
  Generates a complete Azure Logic Apps Standard project folder from an approved spec JSON.
  Output: <workspace-root>/src/<project.name>/ containing workflow.json(s), connections.json, host.json,
  five *settings.json files and a GENERATION-REPORT.md.
.DESCRIPTION
  Reads logicapps-workflow-generator/assets/spec/workflow-spec.schema.json for validation.
  Draws catalog shapes from logicapps-catalog/assets/catalog/*.json - never invents operationIds.
  Every unknown token is written as <TODO:...> and listed in the report.
  MUST only run after Gate 3 (Design Brief APPROVED). See logicapps-workflow-generator/assets/rules.json.
.PARAMETER SpecFile
  Path to the spec JSON file (relative or absolute).
.PARAMETER OutputRoot
  Root directory for generated output. Default: <workspace-root>/src (project repo)
.PARAMETER Root
  Skills repo root. Default: parent of this script's folder.
.EXAMPLE
  powershell -NoProfile -File skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 -SpecFile spec/billing-queue-to-api.spec.json
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$SpecFile,
    [string]$OutputRoot = '',
    [string]$Root = ''
)

$ErrorActionPreference = 'Stop'
# $PSScriptRoot is empty in param defaults of advanced scripts on Windows PowerShell 5.1
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path

# ---- helpers -----------------------------------------------------------------
function Indent([string]$json, [int]$spaces = 4) {
    # Re-indent a JSON string to the desired number of spaces.
    $obj = $json | ConvertFrom-Json
    return ($obj | ConvertTo-Json -Depth 50 -Compress:$false)
}
function ConvertTo-Ordered([object]$o) {
    # ConvertFrom-Json objects cannot gain properties or be indexed; convert to ordered dictionaries/arrays.
    if ($null -eq $o) { return $null }
    if ($o -is [System.Management.Automation.PSCustomObject]) {
        $d = [ordered]@{}
        foreach ($p in $o.PSObject.Properties) { $d[$p.Name] = ConvertTo-Ordered $p.Value }
        return $d
    }
    if ($o -is [System.Collections.IList] -and $o -isnot [string]) {
        return , @($o | ForEach-Object { ConvertTo-Ordered $_ })
    }
    return $o
}
function Write-Json([string]$path, [object]$obj, [int]$depth = 50) {
    $dir = Split-Path $path -Parent
    if ($dir -and -not (Test-Path $dir)) { New-Item $dir -ItemType Directory | Out-Null }
    $json = ConvertTo-Json -InputObject $obj -Depth $depth
    [System.IO.File]::WriteAllText($path, ($json + "`n"), (New-Object System.Text.UTF8Encoding $false))
}
function Merge-OrderedHash([System.Collections.Specialized.OrderedDictionary]$base,
                            [System.Collections.Specialized.OrderedDictionary]$overlay) {
    # Shallow-merge: overlay wins for existing keys, adds new ones.
    $result = [ordered]@{}; foreach ($k in $base.Keys) { $result[$k] = $base[$k] }
    foreach ($k in $overlay.Keys) { $result[$k] = $overlay[$k] }
    return $result
}

# ---- load catalog index ------------------------------------------------------
$catalogDir = Join-Path $Root 'logicapps-catalog\assets\catalog'
$catalog = @{}  # id -> entry
foreach ($f in (Get-ChildItem $catalogDir -Filter '*.json')) {
    $j = Get-Content $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($e in $j.entries) { $catalog[$e.id] = $e }
}
Write-Host "[catalog] $($catalog.Count) entries loaded"

# ---- resolve spec file -------------------------------------------------------
if (-not [System.IO.Path]::IsPathRooted($SpecFile)) {
    $SpecFile = Join-Path (Get-Location) $SpecFile
}
$SpecFile = (Resolve-Path $SpecFile).Path
$spec = Get-Content $SpecFile -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host "[spec] $($spec.project.name) profile=$($spec.project.profile) workflows=$($spec.workflows.Count)"

# ---- output root -------------------------------------------------------------
if (-not $OutputRoot) { $OutputRoot = Join-Path (Split-Path $Root -Parent) 'src' }
$outDir = Join-Path $OutputRoot $spec.project.name
if (-not (Test-Path $outDir)) { New-Item $outDir -ItemType Directory | Out-Null }

# ---- report accumulator -------------------------------------------------------
$report = [System.Collections.Generic.List[string]]::new()
$todos   = [System.Collections.Generic.List[string]]::new()
$unverified = [System.Collections.Generic.List[string]]::new()
$assumed = [System.Collections.Generic.List[string]]::new()
$report.Add("# GENERATION REPORT")
$report.Add("**Spec:** $SpecFile")
$report.Add("**LLD ref:** $($spec.project.lldRef)")
$report.Add("**Generated:** $(Get-Date -Format 'yyyy-MM-ddTHH:mm:ssZ')")
$report.Add("**Profile:** $($spec.project.profile)")
$report.Add("")

# ---- host.json ---------------------------------------------------------------
$hostEntry = $catalog['config.hostJson']
if ($hostEntry -and $hostEntry.codeView) {
    $hostPath = Join-Path $outDir 'host.json'
    Write-Json $hostPath $hostEntry.codeView
    Write-Host "[host.json] written from config.hostJson codeView"
} else {
    $fallback = [ordered]@{ version = "2.0"; extensionBundle = [ordered]@{ id = "Microsoft.Azure.Functions.ExtensionBundle.Workflows"; version = "[1.*, 2.0.0)" } }
    Write-Json (Join-Path $outDir 'host.json') $fallback
    $todos.Add("host.json: config.hostJson not found in catalog - verify bundle version")
}

# lists filled while building connections/actions; used when the settings files and map stubs are written
$script:kvSettings = [System.Collections.Generic.List[string]]::new()
$script:mapStubs = [System.Collections.Generic.List[string]]::new()

# ---- connections.json --------------------------------------------------------
$svcProvConnections = [ordered]@{}
foreach ($conn in $spec.connections) {
    $entry = $catalog[$conn.catalogId]
    if (-not $entry) {
        $todos.Add("connections.json: catalog entry '$($conn.catalogId)' not found - write manually")
        $svcProvConnections[$conn.connectionKey] = [ordered]@{
            displayName = if ($conn.displayName) { $conn.displayName } else { "<TODO:displayName for $($conn.connectionKey)>" }
            parameterSetName = "connectionString"
            parameterValues = [ordered]@{ connectionString = "@appsetting('$($conn.connectionKey)_connectionString')" }
            serviceProvider = [ordered]@{ id = "<TODO:serviceProviderId for $($conn.catalogId)>" }
        }
        continue
    }
    if ($entry.codeView) {
        # The codeView key is the default connectionKey; substitute with the spec key.
        $cv = $entry.codeView | ConvertTo-Json -Depth 20 | ConvertFrom-Json
        # Re-key: the catalog uses a fixed name; spec may use a different key.
        $defaultKey = ($entry.codeView.PSObject.Properties | Select-Object -First 1).Name
        $shape = $entry.codeView.$defaultKey
        if ($conn.displayName) {
            # Override displayName if shape has it.
            try { $shape.displayName = $conn.displayName } catch {}
        }
        # Company naming (2026-12-01): SFTP settings are <prefix>-Sftp-<Name>; username and private key are Key Vault references.
        if ($conn.catalogId -eq 'connection.sftp' -and $shape.parameterValues) {
            $pfx = if ($conn.settingPrefix) { $conn.settingPrefix } elseif ($spec.project.interfaceId) { $spec.project.interfaceId } else { $conn.connectionKey }
            $sftpNames = [ordered]@{ sshHostAddress = 'Sftp-HostAddress'; portNumber = 'Sftp-Port'; username = 'Sftp-Username'; sshPrivateKey = 'Sftp-PrivateKey'; rootDirectory = 'Sftp-RootFolder'; disableConnectionCache = 'Sftp-DisableConnectionCache' }
            foreach ($pn in @($shape.parameterValues.PSObject.Properties.Name)) {
                if ($sftpNames.Contains($pn)) {
                    $setting = "$pfx-$($sftpNames[$pn])"
                    $shape.parameterValues.$pn = "@appsetting('$setting')"
                    if ($pn -in 'username', 'sshPrivateKey') { $script:kvSettings.Add($setting) }
                }
            }
        }
        $svcProvConnections[$conn.connectionKey] = $shape
        if ($entry.verification.tier -ne 'verifiedInRepo') {
            $unverified.Add("connections.json[$($conn.connectionKey)]: tier=$($entry.verification.tier) - verify in designer")
        }
    } else {
        $todos.Add("connections.json: $($conn.catalogId) has no codeView in catalog - write manually")
    }
}
$connectionsObj = [ordered]@{
    managedApiConnections = [ordered]@{}
    serviceProviderConnections = $svcProvConnections
}
Write-Json (Join-Path $outDir 'connections.json') $connectionsObj
Write-Host "[connections.json] written ($($svcProvConnections.Count) service-provider connections)"

# ---- settings files ----------------------------------------------------------
$envs = if ($spec.project.environments) { $spec.project.environments } else { @('Dev','QA','Stage','Prod','DR') }
$defaults = if ($spec.project.settingDefaults) { $spec.project.settingDefaults } else { [pscustomobject]@{} }
$overrides = if ($spec.project.settingOverrides) { $spec.project.settingOverrides } else { [pscustomobject]@{} }
$secrets   = if ($spec.project.secretSettings) { $spec.project.secretSettings } else { @() }

# Written after the workflows (Write-SettingsFiles below): every @appsetting('X') used in connections.json and the
# workflows gets a key in all env files (CFG-01); spec values win, secrets become Key Vault placeholders (GEN-04).
$platformSettings = @('WEBSITE_SITE_NAME')   # set by Azure on every Logic App; never written to settings files
$secretNameRx = '(?i)(key|secret|password|privatekey|username|connectionstring|token)'
function Write-SettingsFiles([string[]]$usedKeys) {
    foreach ($envName in $envs) {
        $settings = [System.Collections.Generic.List[object]]::new()
        $envOverride = if ($overrides.$envName) { $overrides.$envName } else { [pscustomobject]@{} }
        $keys = [System.Collections.Generic.List[string]]::new()
        foreach ($k in $defaults.PSObject.Properties.Name) { if (-not $keys.Contains($k)) { $keys.Add($k) } }
        foreach ($k in $envOverride.PSObject.Properties.Name) { if (-not $keys.Contains($k)) { $keys.Add($k) } }
        foreach ($k in $secrets) { if (-not $keys.Contains($k)) { $keys.Add($k) } }
        foreach ($k in $usedKeys) { if (-not $keys.Contains($k) -and $platformSettings -notcontains $k) { $keys.Add($k) } }
        foreach ($k in $keys) {
            $rawVal = if ($null -ne $envOverride.$k) { $envOverride.$k } else { $defaults.$k }
            $isSecret = ($secrets -contains $k) -or $script:kvSettings.Contains($k) -or ($null -eq $rawVal -and $k -match $secretNameRx -and $k -notmatch '(?i)url|endpoint')
            $val = if ($isSecret) { "@Microsoft.KeyVault(SecretUri=<TODO:kv-uri-for-$k>)" } elseif ($null -ne $rawVal) { $rawVal } else { "<TODO:value-for-$k>" }
            if (-not $isSecret -and $null -eq $rawVal -and $envName -eq $envs[0]) { $todos.Add("settings: '$k' has no value in the spec - fill it in all env files") }
            $settings.Add([ordered]@{ name = $k; value = $val; slotSetting = $false })
        }
        $fname = "${envName}settings.json"
        Write-Json (Join-Path $outDir $fname) $settings.ToArray()
        Write-Host "[$fname] $($settings.Count) settings"
    }
}

# ---- action-builder helper ---------------------------------------------------
function Build-Action([object]$step, [string]$profile, [string]$wfName, [ref]$todos_ref, [ref]$unverified_ref) {
    $kind = $step.kind
    $id   = $step.id
    $name = if ($step.name) { $step.name } else { $id }
    $inputs_spec = if ($step.inputs) { $step.inputs } else { [ordered]@{} }

    $action = [ordered]@{ type = $null; inputs = $null; runAfter = $null }

    switch ($kind) {
        'compose' {
            $action['type']   = 'Compose'
            $val = if ($inputs_spec.value) { $inputs_spec.value } else { $inputs_spec }
            $action['inputs'] = $val
        }
        'setVariable' {
            $action['type']   = 'SetVariable'
            $action['inputs'] = [ordered]@{ name = $inputs_spec.name; value = $inputs_spec.value }
        }
        'parseJson' {
            $action['type']   = 'ParseJson'
            $action['inputs'] = [ordered]@{ content = $inputs_spec.content; schema = $inputs_spec.schema }
        }
        'http' {
            $uriSetting  = if ($step.setting -and $step.setting.uriSetting) { $step.setting.uriSetting } else { $null }
            $path        = if ($inputs_spec.path) { $inputs_spec.path } else { '' }
            if ($inputs_spec.uriExpression) { $uri = $inputs_spec.uriExpression }                      # B-402: expression URI (e.g. path built from earlier actions)
            elseif ($uriSetting) { $uri = "@concat(appsetting('$uriSetting'), '$path')" }
            else { $uri = "@concat(appsetting('<TODO:uriSetting>'), '$path')"; $todos_ref.Value.Add("$wfName/${name}: kind=http without setting.uriSetting or inputs.uriExpression") }
            $headers = [ordered]@{ 'Content-Type' = 'application/json' }
            if ($step.headers) { foreach ($h in $step.headers.PSObject.Properties) { $headers[$h.Name] = $h.Value } }
            if ($step.setting -and $step.setting.subscriptionKeySetting) {
                $headers['Ocp-Apim-Subscription-Key'] = "@{appsetting('$($step.setting.subscriptionKeySetting)')}"
            }
            $retry = [ordered]@{ type = 'fixed'; count = 5; interval = 'PT10S'; httpStatusCodes = @(429, 500, 502, 503, 504, 408) }   # company standard: 5 x PT10S
            if ($step.retryPolicy) { $retry = ConvertTo-Ordered $step.retryPolicy }
            $action['type'] = 'Http'
            $action['inputs'] = [ordered]@{
                method = if ($step.method) { $step.method } else { 'POST' }
                uri    = $uri
                headers = $headers
                retryPolicy = $retry
            }
            # B-402 authentication: Basic (settings), ManagedServiceIdentity (audience), oauthToken (cached-token action, Bearer header)
            if ($step.auth) {
                switch ($step.auth.type) {
                    'Basic' {
                        $u = if ($step.auth.usernameSetting) { "@appsetting('$($step.auth.usernameSetting)')" } else { '<TODO:usernameSetting>' }
                        $pw = if ($step.auth.passwordSetting) { "@appsetting('$($step.auth.passwordSetting)')" } else { '<TODO:passwordSetting>' }
                        if (-not $step.auth.usernameSetting -or -not $step.auth.passwordSetting) { $todos_ref.Value.Add("$wfName/${name}: auth Basic needs usernameSetting and passwordSetting (app setting names)") }
                        $action['inputs']['authentication'] = [ordered]@{ type = 'Basic'; username = $u; password = $pw }
                    }
                    'ManagedServiceIdentity' {
                        $aud = if ($step.auth.audienceSetting) { "@appsetting('$($step.auth.audienceSetting)')" } elseif ($step.auth.audience) { $step.auth.audience } else { '<TODO:audience>' }
                        if ($aud -like '*<TODO:*') { $todos_ref.Value.Add("$wfName/${name}: auth ManagedServiceIdentity needs audience or audienceSetting") }
                        $action['inputs']['authentication'] = [ordered]@{ type = 'ManagedServiceIdentity'; audience = $aud }
                    }
                    'oauthToken' {
                        if (-not $step.auth.tokenAction) { $todos_ref.Value.Add("$wfName/${name}: auth oauthToken needs tokenAction (name of the token action)"); $headers['Authorization'] = '<TODO:tokenAction>' }
                        else {
                            $tokenExpr = if ($step.auth.tokenExpression) { $step.auth.tokenExpression } else { "body('$($step.auth.tokenAction)')?['access_token']" }
                            $headers['Authorization'] = "Bearer @{$tokenExpr}"
                            if (-not $step.auth.tokenExpression) { $unverified_ref.Value.Add("$wfName/${name}: oauthToken default expression body('<tokenAction>')?['access_token'] - confirm against the token workflow output (logicapps-oauth-token-caching)") }
                        }
                    }
                    default { $todos_ref.Value.Add("$wfName/${name}: unknown auth.type '$($step.auth.type)' (use Basic, ManagedServiceIdentity, oauthToken)") }
                }
            }
            if ($inputs_spec.body) { $action['inputs']['body'] = $inputs_spec.body }
            $action['runtimeConfiguration'] = [ordered]@{ contentTransfer = [ordered]@{ transferMode = 'Chunked' } }
            if ($step.secureData -eq $true) { $action['runtimeConfiguration']['secureData'] = [ordered]@{ properties = @('inputs', 'outputs') } }
        }
        'liquid' {
            # B-401: verified shape (I002659A wf-ASB2Solace-JournalEntry): type Liquid, kind JsonToJson, inputs.content + inputs.map {source LogicApp, name}
            $lk = if ($inputs_spec.liquidKind) { $inputs_spec.liquidKind } else { 'JsonToJson' }
            $mapName = if ($inputs_spec.mapName) { $inputs_spec.mapName } else { '<TODO:mapName>' }
            if (-not $inputs_spec.mapName) { $todos_ref.Value.Add("$wfName/${name}: kind=liquid needs inputs.mapName (map file under Artifacts/Maps)") } else { $script:mapStubs.Add($inputs_spec.mapName) }
            if (-not $inputs_spec.content) { $todos_ref.Value.Add("$wfName/${name}: kind=liquid needs inputs.content (source expression)") }
            if ($lk -ne 'JsonToJson') { $unverified_ref.Value.Add("$wfName/${name}: Liquid kind '$lk' is not verified in a repo (only JsonToJson is) - confirm with a designer export") }
            $action['type'] = 'Liquid'
            $action['kind'] = $lk
            $action['inputs'] = [ordered]@{ content = $(if ($inputs_spec.content) { $inputs_spec.content } else { '<TODO:content>' }); map = [ordered]@{ source = 'LogicApp'; name = $mapName } }
        }
        'xslt' {
            # B-401: verified shape (I002659A, Teta): type Xslt, inputs.content + inputs.map {source LogicApp, name}
            $mapName = if ($inputs_spec.mapName) { $inputs_spec.mapName } else { '<TODO:mapName>' }
            if (-not $inputs_spec.mapName) { $todos_ref.Value.Add("$wfName/${name}: kind=xslt needs inputs.mapName (map file under Artifacts/Maps)") } else { $script:mapStubs.Add($inputs_spec.mapName) }
            if (-not $inputs_spec.content) { $todos_ref.Value.Add("$wfName/${name}: kind=xslt needs inputs.content (XML source expression)") }
            $action['type'] = 'Xslt'
            $action['inputs'] = [ordered]@{ content = $(if ($inputs_spec.content) { $inputs_spec.content } else { '<TODO:content>' }); map = [ordered]@{ source = 'LogicApp'; name = $mapName } }
        }
        'select' {
            $action['type']   = 'Select'
            $action['inputs'] = [ordered]@{ from = $inputs_spec.from; select = $inputs_spec.select }
        }
        'query' {
            $from = if ($inputs_spec.from) { "@coalesce($($inputs_spec.from), json('[]'))" } else { "@coalesce(<TODO:source-expression>, json('[]'))" }
            $action['type']   = 'Query'
            $action['inputs'] = [ordered]@{ from = $from; where = if ($inputs_spec.where) { $inputs_spec.where } else { '<TODO:where-expression>' } }
        }
        'workflow' {
            $action['type'] = 'Workflow'
            $action['inputs'] = [ordered]@{
                host = [ordered]@{ workflow = [ordered]@{ id = if ($inputs_spec.workflowId) { $inputs_spec.workflowId } else { '<TODO:workflowId>' } } }
                body = if ($inputs_spec.body) { $inputs_spec.body } else { [ordered]@{} }
            }
        }
        'wait' {
            $action['type']   = 'Wait'
            $action['inputs'] = [ordered]@{ interval = if ($inputs_spec.interval) { $inputs_spec.interval } else { [ordered]@{ count = 30; unit = 'Second' } } }
        }
        'serviceProvider' {
            if (-not $step.catalogId) {
                $todos_ref.Value.Add("$wfName/${name}: kind=serviceProvider requires a catalogId")
                $action['type'] = 'ServiceProvider'
                $action['inputs'] = [ordered]@{ parameters = [ordered]@{}; serviceProviderConfiguration = [ordered]@{ connectionName = '<TODO:connectionName>'; operationId = '<TODO:operationId>'; serviceProviderId = '<TODO:serviceProviderId>' } }
                break
            }
            $entry = $catalog[$step.catalogId]
            if (-not $entry) {
                $todos_ref.Value.Add("$wfName/${name}: catalog entry '$($step.catalogId)' not found - write manually")
                $action['type'] = 'ServiceProvider'
                $action['inputs'] = [ordered]@{ parameters = [ordered]@{}; serviceProviderConfiguration = [ordered]@{ connectionName = '<TODO:connectionName>'; operationId = '<TODO:operationId>'; serviceProviderId = '<TODO:serviceProviderId>' } }
                break
            }
            # Copy the codeView shape; fill parameter VALUES from spec.
            $cv = if ($entry.codeView) { ($entry.codeView.PSObject.Properties | Select-Object -First 1).Value } else { $null }
            if (-not $cv -or -not $cv.inputs -or -not $cv.inputs.serviceProviderConfiguration) {
                # catalog entry has no code view (documented only): never invent the shape (GEN-01)
                $todos_ref.Value.Add("$wfName/${name}: catalog entry '$($step.catalogId)' has no codeView - take the shape from a designer export (Add-SkillKnowledge.ps1)")
                $params = [ordered]@{}
                if ($step.parameters) { foreach ($p in $step.parameters.PSObject.Properties) { $params[$p.Name] = $p.Value } }
                $action['type'] = 'ServiceProvider'
                $action['inputs'] = [ordered]@{ parameters = $params; serviceProviderConfiguration = [ordered]@{ connectionName = $(if ($step.connectionKey) { $step.connectionKey } else { '<TODO:connectionName>' }); operationId = '<TODO:operationId>'; serviceProviderId = '<TODO:serviceProviderId>' } }
                break
            }
            $spc = [ordered]@{
                parameters = [ordered]@{}
                serviceProviderConfiguration = $cv.inputs.serviceProviderConfiguration
            }
            # Start from catalog defaults, overwrite with spec values.
            foreach ($p in $cv.inputs.parameters.PSObject.Properties) { $spc.parameters[$p.Name] = $p.Value }
            if ($step.parameters) {
                foreach ($p in $step.parameters.PSObject.Properties) { $spc.parameters[$p.Name] = $p.Value }
            }
            # Substitute connectionKey if specified.
            if ($step.connectionKey) { $spc.serviceProviderConfiguration.connectionName = $step.connectionKey }
            # Company standard (2026-12-01): a Service Bus send carries the logging context on to the next workflow.
            # Spec values win; missing keys are added from LoggingData. Correlation id is propagated unchanged.
            if ($profile -eq 'A' -and $spc.serviceProviderConfiguration.operationId -eq 'sendMessage') {
                $msg = if ($spc.parameters.Contains('message') -and $spc.parameters['message']) { ConvertTo-Ordered $spc.parameters['message'] } else { [ordered]@{} }
                if (-not $msg.Contains('contentData')) { $msg['contentData'] = '<TODO:message body expression>'; $todos_ref.Value.Add("$wfName/${name}: sendMessage needs message.contentData") }
                if (-not $msg.Contains('correlationId')) { $msg['correlationId'] = "@{variables('LoggingData').correlationId}" }
                $up = if ($msg.Contains('userProperties') -and $msg['userProperties']) { ConvertTo-Ordered $msg['userProperties'] } else { [ordered]@{} }
                foreach ($kv in $script:contextProperties.GetEnumerator()) { if (-not $up.Contains($kv.Key)) { $up[$kv.Key] = $kv.Value } }
                $msg['userProperties'] = $up
                $spc.parameters['message'] = $msg
            }
            $action['type']   = 'ServiceProvider'
            $action['inputs'] = $spc
            if ($entry.verification.tier -ne 'verifiedInRepo') {
                $unverified_ref.Value.Add("$wfName/$name (catalogId=$($step.catalogId)): tier=$($entry.verification.tier)")
            }
        }
        'if' {
            $action['type'] = 'If'
            $action['expression'] = if ($step.condition) { $step.condition } else { '<TODO:condition>' }
            $thenActions = [ordered]@{}
            if ($step.then) { $step.then | ForEach-Object { $a = Build-Action $_ $profile $wfName $todos_ref $unverified_ref; $k = if ($_.name) { $_.name } else { $_.id }; $thenActions[$k] = $a } }
            $elseActions = [ordered]@{}
            if ($step.else) { $step.else | ForEach-Object { $a = Build-Action $_ $profile $wfName $todos_ref $unverified_ref; $k = if ($_.name) { $_.name } else { $_.id }; $elseActions[$k] = $a } }
            Wire-RunAfter $thenActions
            Wire-RunAfter $elseActions
            $action.Remove('inputs')
            $action['actions'] = $thenActions
            $action['else'] = [ordered]@{ actions = $elseActions }
        }
        'foreach' {
            $src = if ($step.foreach) { "@coalesce($($step.foreach), json('[]'))" } else { "@coalesce(<TODO:source>, json('[]'))" }
            $bodyActions = [ordered]@{}
            if ($step.body) { $step.body | ForEach-Object { $a = Build-Action $_ $profile $wfName $todos_ref $unverified_ref; $k = if ($_.name) { $_.name } else { $_.id }; $bodyActions[$k] = $a } }
            Wire-RunAfter $bodyActions
            $action['type'] = 'Foreach'
            $action['foreach'] = $src
            $action['actions'] = $bodyActions
            $action.Remove('inputs')
            if ($step.sequential -eq $true) { $action['operationOptions'] = 'Sequential' }
        }
        'solacePublish' {
            # Solace REST publish per the Publishing Application Header Standard (S/4 ASAPIO): lowercase header names,
            # 9 mandatory headers, values propagated unchanged. Catalog pattern.solace.restPublish.
            $baseSetting = if ($step.setting -and $step.setting.baseUrlSetting) { $step.setting.baseUrlSetting } else { 'SolaceEndpointBaseURL' }
            $userSetting = if ($step.setting -and $step.setting.usernameSetting) { $step.setting.usernameSetting } else { 'SolaceUsername' }
            $passSetting = if ($step.setting -and $step.setting.passwordSetting) { $step.setting.passwordSetting } else { 'SolacePassword' }
            $script:kvSettings.Add($userSetting); $script:kvSettings.Add($passSetting)
            $topic = if ($inputs_spec.topicExpression) { $inputs_spec.topicExpression } else { $todos_ref.Value.Add("$wfName/${name}: kind=solacePublish needs inputs.topicExpression (topic path from the LLD)"); '<TODO:topic path>' }
            $headers = [ordered]@{
                'content-type'                                       = if ($inputs_spec.contentType) { $inputs_spec.contentType } else { 'application/json' }
                'solace-delivery-mode'                               = 'persistent'
                'solace-dmq-eligible'                                = 'true'
                'solace-user-property-x-correlation-id'              = "@{variables('LoggingData').correlationId}"
                'solace-user-property-x-business-id'                 = "@{variables('LoggingData').businessId}"
                'solace-user-property-x-transaction-id'              = "@{variables('LoggingData').runId}"
                'solace-user-property-x-business-app-name'           = "@{variables('LoggingData').currentBusinessAppName}"
                'solace-user-property-x-tech-app-name'               = "@{variables('LoggingData').currentTechAppName}"
                'solace-user-property-x-message-schema'              = "@{variables('LoggingData').messageSchema}"
                'solace-user-property-x-applicable-business-segment' = "@{variables('LoggingData').segment}"
                'solace-user-property-x-publisher-environment'       = "@{toUpper(variables('LoggingData').environment)}"
            }
            if ($inputs_spec.fileNameExpression) { $headers['solace-user-property-x-file-name'] = $inputs_spec.fileNameExpression }
            if ($inputs_spec.customValueExpression) { $headers['solace-user-property-x-custom-value'] = $inputs_spec.customValueExpression }
            if ($step.headers) { foreach ($h in $step.headers.PSObject.Properties) { $headers[$h.Name.ToLower()] = $h.Value } }
            $action['type'] = 'Http'
            $action['inputs'] = [ordered]@{
                method  = 'POST'
                uri     = "@{appsetting('$baseSetting')}/$topic"
                headers = $headers
                body    = if ($inputs_spec.body) { $inputs_spec.body } else { $todos_ref.Value.Add("$wfName/${name}: kind=solacePublish needs inputs.body"); '<TODO:message body>' }
                authentication = [ordered]@{ type = 'Basic'; username = "@{appsetting('$userSetting')}"; password = "@{appsetting('$passSetting')}" }
                retryPolicy = if ($step.retryPolicy) { ConvertTo-Ordered $step.retryPolicy } else { [ordered]@{ type = 'fixed'; count = 5; interval = 'PT10S'; httpStatusCodes = @(429, 500, 502, 503, 504, 408) } }
            }
            $action['runtimeConfiguration'] = [ordered]@{ secureData = [ordered]@{ properties = @('inputs') } }
        }
        'raw' {
            if ($step.action) {
                $action = ConvertTo-Ordered $step.action
                if (-not $step.catalogId) {
                    $unverified_ref.Value.Add("$wfName/${name}: kind=raw without catalogId - UNVERIFIED; run Add-SkillKnowledge.ps1")
                }
            } else {
                $todos_ref.Value.Add("$wfName/${name}: kind=raw but no 'action' property in spec step")
                $action['type'] = '<TODO:raw-action-type>'
                $action['inputs'] = [ordered]@{}
            }
        }
        default {
            $todos_ref.Value.Add("$wfName/${name}: unknown step.kind='$kind' - write manually")
            $action['type'] = '<TODO:type>'
            $action['inputs'] = [ordered]@{}
        }
    }
    # Remove null top-level keys to stay clean.
    @('type','kind','inputs','runtimeConfiguration') | ForEach-Object { if ($action.Contains($_) -and $null -eq $action[$_]) { $action.Remove($_) } }
    return $action
}

# ---- wire runAfter for a flat action list ------------------------------------
function Wire-RunAfter([System.Collections.Specialized.OrderedDictionary]$actions) {
    $keys = @($actions.Keys)
    for ($i = 0; $i -lt $keys.Count; $i++) {
        $a = $actions[$keys[$i]]
        if (-not $a.Contains('runAfter') -or $null -eq $a['runAfter']) {
            $a['runAfter'] = if ($i -eq 0) { [ordered]@{} } else { [ordered]@{ $keys[$i - 1] = @('SUCCEEDED') } }
        }
    }
}

# ---- per-workflow generation -------------------------------------------------
foreach ($wf in $spec.workflows) {
    Write-Host "[workflow] $($wf.name)"
    $profile = $spec.project.profile
    $wfTodos = [ref]$todos
    $wfUnverified = [ref]$unverified

    # Start from skeleton.
    $skeletonId = if ($profile -eq 'A') { 'standard.skeleton.profileA' } else { 'standard.skeleton.profileB.http' }
    $skeleton = $catalog[$skeletonId]
    if (-not $skeleton) {
        $todos.Add("$($wf.name): skeleton '$skeletonId' not found in catalog - copy manually")
        $assumed.Add("$($wf.name): profile skeleton ASSUMED-DEFAULT from project-standards")
        $skeleton = $null
    }

    $definition = if ($skeleton) {
        ConvertTo-Ordered $skeleton.codeView.definition
    } else {
        # Minimal fallback.
        [ordered]@{
            '$schema' = 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#'
            contentVersion = '1.0.0.0'
            actions = [ordered]@{}
            outputs = [ordered]@{}
            triggers = [ordered]@{}
        }
    }

    # ---- trigger ----
    $tSpec = $wf.trigger
    $triggerCatalogId = switch ($tSpec.type) {
        'request'         { 'trigger.request' }
        'recurrence'      { 'trigger.recurrence' }
        'serviceBusQueue' { 'trigger.serviceBus.queue.peekLock' }
        'serviceBusQueueSession' { 'trigger.serviceBus.queueSession' }
        'serviceBusTopic' { 'trigger.serviceBus.topic.peekLock' }
        'sftpFileAdded'   { 'trigger.sftp.fileAdded' }
        default           { $null }
    }
    $triggerName = if ($tSpec.name) { $tSpec.name } else {
        switch ($tSpec.type) {
            'request'         { 'When_a_HTTP_request_is_received' }
            'recurrence'      { 'Recurrence' }
            'serviceBusQueue' { 'When_messages_are_available_in_a_queue_(peek-lock)' }
            'serviceBusTopic' { 'When_messages_are_available_in_a_topic_(peek-lock)' }
            'sftpFileAdded'   { 'When_a_file_is_added_or_modified_(properties_only)' }
            default           { 'Trigger' }
        }
    }
    $triggerEntry = if ($triggerCatalogId) { $catalog[$triggerCatalogId] } else { $null }
    $triggerShape = [ordered]@{}
    if ($triggerEntry -and $triggerEntry.codeView) {
        $defaultKey = ($triggerEntry.codeView.PSObject.Properties | Select-Object -First 1).Name
        $triggerShape = ConvertTo-Ordered $triggerEntry.codeView.$defaultKey
    }
    # Apply spec overrides.
    switch ($tSpec.type) {
        'request' {
            if (-not $triggerShape.type) { $triggerShape = [ordered]@{ type = 'Request'; kind = 'Http'; inputs = [ordered]@{ schema = [ordered]@{} } } }
            if ($tSpec.method) { $triggerShape.inputs.method = $tSpec.method }
            if ($tSpec.relativePath) { $triggerShape.inputs.relativePath = $tSpec.relativePath }
            if ($tSpec.schema) { $triggerShape.inputs.schema = $tSpec.schema }
        }
        'recurrence' {
            if (-not $triggerShape.type) { $triggerShape = [ordered]@{ type = 'Recurrence'; recurrence = [ordered]@{} } }
            if ($tSpec.frequency) { $triggerShape.recurrence.frequency = $tSpec.frequency }
            if ($tSpec.interval)  { $triggerShape.recurrence.interval  = $tSpec.interval }
            if (-not $triggerShape.recurrence.timeZone) { $triggerShape.recurrence.timeZone = 'UTC'; $assumed.Add("$($wf.name)/trigger: timeZone ASSUMED-DEFAULT UTC") }
            if ($tSpec.concurrency) {
                if (-not $triggerShape.runtimeConfiguration) { $triggerShape.runtimeConfiguration = [ordered]@{} }
                $triggerShape.runtimeConfiguration.concurrency = [ordered]@{ runs = $tSpec.concurrency }
            }
        }
        'serviceBusQueue' {
            if ($tSpec.queueSetting) {
                try { $triggerShape.inputs.parameters.queueName = "@appsetting('$($tSpec.queueSetting)')" } catch {}
            }
            if ($tSpec.connectionKey) {
                try { $triggerShape.inputs.serviceProviderConfiguration.connectionName = $tSpec.connectionKey } catch {}
            }
            if ($tSpec.concurrency) {
                if (-not $triggerShape.runtimeConfiguration) { $triggerShape.runtimeConfiguration = [ordered]@{} }
                $triggerShape.runtimeConfiguration.concurrency = [ordered]@{ runs = $tSpec.concurrency }
            }
        }
        'serviceBusQueueSession' {
            if ($tSpec.queueSetting) {
                try { $triggerShape.inputs.parameters.queueName = "@appsetting('$($tSpec.queueSetting)')" } catch {}
            } else { $todos.Add("$($wf.name)/trigger: queueSetting missing for the session queue") }
            if ($tSpec.connectionKey) {
                try { $triggerShape.inputs.serviceProviderConfiguration.connectionName = $tSpec.connectionKey } catch {}
            }
        }
        'sftpFileAdded' {
            if ($tSpec.folderSetting) {
                try { $triggerShape.inputs.parameters.folderPath = "@appsetting('$($tSpec.folderSetting)')" } catch {}
            } else { $todos.Add("$($wf.name)/trigger: folderSetting missing - folderPath left as the catalog placeholder") }
            if ($tSpec.connectionKey) {
                try { $triggerShape.inputs.serviceProviderConfiguration.connectionName = $tSpec.connectionKey } catch {}
            }
        }
    }
    if ($tSpec.type -in 'serviceBusQueue', 'serviceBusTopic', 'serviceBusQueueSession') {
        if (-not $triggerShape.runtimeConfiguration) { $triggerShape.runtimeConfiguration = [ordered]@{} }
        if ($tSpec.concurrency) { $triggerShape.runtimeConfiguration.concurrency = [ordered]@{ runs = $tSpec.concurrency } }
        else { $triggerShape.runtimeConfiguration.concurrency = [ordered]@{ runs = 5 }; $assumed.Add("$($wf.name)/trigger: concurrency ASSUMED-DEFAULT 5 (set 1 when the LLD needs ordering)") }
    }
    $isSession = $tSpec.type -eq 'serviceBusQueueSession'
    $isChained = $tSpec.type -in 'serviceBusQueue', 'serviceBusTopic', 'serviceBusQueueSession'
    if ($triggerEntry -and $triggerEntry.verification.tier -ne 'verifiedInRepo') {
        $unverified.Add("$($wf.name)/trigger ($triggerCatalogId): tier=$($triggerEntry.verification.tier)")
    }
    $definition.triggers = [ordered]@{}
    $definition.triggers[$triggerName] = $triggerShape

    # ---- variables ----
    $varList = [System.Collections.Generic.List[object]]::new()
    if ($profile -eq 'A') {
        # Standard Profile A variables.
        $varList.Add([ordered]@{ name = 'LoggingData'; type = 'object' })
        $varList.Add([ordered]@{ name = 'SourceData';  type = 'string'; value = '' })
    }
    if ($wf.variables) {
        foreach ($v in $wf.variables) {
            $vObj = [ordered]@{ name = $v.name; type = $v.type }
            if ($null -ne $v.value) { $vObj['value'] = $v.value }
            $varList.Add($vObj)
        }
    }
    # ---- scopes ----
    $tryName   = if ($profile -eq 'A') { 'Try' } else { 'Scope-Try' }
    $catchName = if ($profile -eq 'A') { 'Catch' } else { 'Scope-Catch' }
    $tryActions   = [ordered]@{}
    $catchActions = [ordered]@{}
    # Logger 'message' field and business markers: spec values when given (e.g. an LLD that forbids logging the payload)
    $logMessage = if ($wf.logging -and $wf.logging.messageExpression) { $wf.logging.messageExpression } else { "@{base64(string(triggerBody()))}" }
    # LOG-06 (company Logger Recommended Approach): the payload is stored once, at Message Received. Delivered and Error send
    # message null (linked by correlationId/messageId) unless the LLD keeps a distinct version, e.g. the transformed output.
    $logMessageDelivered = if ($wf.logging -and $wf.logging.deliveredMessageExpression) { $wf.logging.deliveredMessageExpression } else { $null }
    $markers = if ($wf.logging -and $wf.logging.businessMarkers) { $wf.logging.businessMarkers } else { $null }
    function Get-Marker([string]$stage, [string]$actionName) {
        if ($markers -and $markers.$stage) { return $markers.$stage }
        $todos.Add("$($wf.name)/${actionName}: fill 'businessMarker' text from the LLD")
        return "<TODO:$(if ($stage -eq 'error') { 'error' } else { $stage }) business marker>"
    }

    # ---- Profile A logger - start inside Try ----
    if ($profile -eq 'A' -and $wf.logging -and $wf.logging.sink -ne 'none') {
        $entity = if ($wf.logging.entity) { $wf.logging.entity } else { '<TODO:entity>' }
        $bizId  = if ($wf.logging.businessIdExpression) { $wf.logging.businessIdExpression } else { "@{coalesce(triggerBody()?['contentData']?['id'], '')}" }
        $msgSchema = if ($wf.logging.messageSchema) { $wf.logging.messageSchema } else { '<TODO:messageSchema>' }
        $logSource = if ($wf.logging.source) { $wf.logging.source } else { $todos.Add("$($wf.name)/Set_LoggingData: fill 'source' from the LLD"); '<TODO:source application name>' }
        $logDest   = if ($wf.logging.destination) { $wf.logging.destination } else { $todos.Add("$($wf.name)/Set_LoggingData: fill 'destination' from the LLD"); '<TODO:destination application name>' }

        # Set_SourceData: kept, blank string (decision 2026-12-01)
        $tryActions['Set_SourceData'] = [ordered]@{
            type   = 'SetVariable'
            inputs = [ordered]@{ name = 'SourceData'; value = '' }
            runAfter = [ordered]@{}
        }
        # Set_LoggingData (company standard, reference builds P2F/SF):
        #  chained workflow (Service Bus trigger) -> context from the message userProperties, set by the previous workflow;
        #  first workflow in the chain (SFTP / recurrence / HTTP) -> context from the LLD (spec logging.*) and app settings.
        #  Only environment, mediaType and segment always come from app settings.
        $up = "triggerBody()?['userProperties']"
        $lg = $wf.logging
        function LlD([string]$field, [string]$what) {
            if ($lg.$field) { return $lg.$field }
            $todos.Add("$($wf.name)/Set_LoggingData: fill logging.$field ($what) from the LLD"); return "<TODO:$what>"
        }
        if ($isChained) {
            $ctx = [ordered]@{
                messageId              = "@{triggerBody()?['messageId']}"
                correlationId          = "@{coalesce(triggerBody()?['correlationId'], ${up}?['x-correlation-id'], guid())}"
                businessId             = $(if ($lg.businessIdExpression) { $lg.businessIdExpression } else { "@{${up}?['businessId']}" })
                messageSchema          = "@{coalesce(${up}?['messageSchema'], '$($lg.messageSchema)')}"
                currentBusinessAppName = "@{${up}?['businessAppName']}"
                prevBusinessAppName    = "@{${up}?['prevBusinessAppName']}"
                prevTechAppName        = "@{${up}?['techAppName']}"
                prevTransactionId      = "@{${up}?['transactionId']}"
                region                 = "@{${up}?['Region']}"
                country                = "@{${up}?['Country']}"
                Source                 = "@{${up}?['Source']}"
                Scope                  = "@{${up}?['Scope']}"
                Destination            = (LlD 'destination' 'destination system')
            }
        } else {
            $ctx = [ordered]@{
                messageId              = "@{workflow()?['run']?['name']}"
                correlationId          = $(if ($lg.correlationIdExpression) { $lg.correlationIdExpression } else { $assumed.Add("$($wf.name)/Set_LoggingData: correlationId ASSUMED-DEFAULT guid() - the LLD usually defines it"); "@{guid()}" })
                businessId             = $(if ($lg.businessIdExpression) { $lg.businessIdExpression } else { $todos.Add("$($wf.name)/Set_LoggingData: fill logging.businessIdExpression from the LLD"); 'NA' })
                messageSchema          = (LlD 'messageSchema' 'message schema')
                currentBusinessAppName = "@{appsetting('currentBusinessAppName')}"
                prevBusinessAppName    = (LlD 'prevBusinessAppName' 'source business application')
                prevTechAppName        = (LlD 'prevTechAppName' 'source technical application, e.g. SFTP')
                prevTransactionId      = ''
                region                 = $(if ($lg.region) { $lg.region } else { '' })
                country                = $(if ($lg.country) { $lg.country } else { '' })
                Source                 = (LlD 'source' 'source system')
                Scope                  = (LlD 'scope' 'scope, e.g. P2F')
                Destination            = (LlD 'destination' 'destination system')
            }
        }
        $common = [ordered]@{
            runId                = "@{workflow()?['run']?['name']}"
            technicalMarker      = "@{workflow()?['name']}"
            applicationTimestamp = "@{utcNow()}"
            environment          = "@{appsetting('environment')}"
            serverName           = "@{concat('AIS-', appsetting('environment'))}"
            currentTechAppName   = "@{appsetting('WEBSITE_SITE_NAME')}"
            mediaType            = "@{appsetting('mediaType')}"
            segment              = "@{appsetting('segment')}"
            severityInfo         = 'info'
            severityError        = 'Error'
        }
        foreach ($kv in $common.GetEnumerator()) { $ctx[$kv.Key] = $kv.Value }
        $tryActions['Set_LoggingData'] = [ordered]@{
            type   = 'SetVariable'
            inputs = [ordered]@{ name = 'LoggingData'; value = $ctx }
            runAfter = [ordered]@{ Set_SourceData = @('SUCCEEDED') }
        }

        # Logger - Received
        $tryActions['Calling_Logger_Function_-_Message_Received'] = [ordered]@{
            type = 'Http'
            inputs = [ordered]@{
                method = 'POST'
                uri    = "@appsetting('loggerApimURL')"
                headers = [ordered]@{ 'Ocp-Apim-Subscription-Key' = "@{appsetting('loggerApim_subscriptionKey')}"; 'Content-Type' = 'application/json' }
                body = [ordered]@{
                    'correlations.correlationId' = "@{variables('LoggingData').correlationId}"
                    'correlations.businessId'    = "@{variables('LoggingData').businessId}"
                    'correlations.messageId'     = "@{variables('LoggingData').messageId}"
                    'transactionId.current'      = "@{variables('LoggingData').runId}"
                    'technicalApplicationName.current' = "@{variables('LoggingData').currentTechAppName}"
                    'applicationTimestamp'        = "@{variables('LoggingData').applicationTimestamp}"
                    'businessMarker'              = (Get-Marker 'received' 'Calling_Logger_Function_-_Message_Received')
                    'environment'                 = "@{variables('LoggingData').environment}"
                    'message'                     = $logMessage
                    'messageSchemaName'           = "@{variables('LoggingData').messageSchema}"
                    'messageSize'                 = "@{concat(formatNumber(div(length(string(triggerBody())), 1024.0), '0.00'), ' KB')}"
                    'mediaType'                   = "@{variables('LoggingData').mediaType}"
                    'serverName'                  = "@{variables('LoggingData').serverName}"
                    'severity'                    = "@{variables('LoggingData').severityInfo}"
                    'severityDescription'         = "@{variables('LoggingData').severityInfo}"
                    'technicalMarker'             = "@{variables('LoggingData').technicalMarker}"
                    'businessApplicationName.current' = "@{variables('LoggingData').currentBusinessAppName}"
                    'additionalProperties.TerminalState'   = 'InProgress'
                    'additionalProperties.ProcessingState' = 'InProgress'
                    'additionalProperties.DeliveryStatus'  = 'Received'
                }
                retryPolicy = [ordered]@{ type = 'none' }
            }
            runtimeConfiguration = [ordered]@{ contentTransfer = [ordered]@{ transferMode = 'Chunked' } }
            runAfter = [ordered]@{ Set_LoggingData = @('SUCCEEDED') }
        }
        $tryActions['Handle_Logger_Function_Error-Start'] = [ordered]@{
            type   = 'Compose'
            inputs = 'Terminator'
            runAfter = [ordered]@{ 'Calling_Logger_Function_-_Message_Received' = @('FAILED', 'TIMEDOUT') }
        }
    }

    $script:contextProperties = [ordered]@{
        businessAppName     = "@{variables('LoggingData').currentBusinessAppName}"
        businessId          = "@{variables('LoggingData').businessId}"
        messageSchema       = "@{variables('LoggingData').messageSchema}"
        techAppName         = "@{variables('LoggingData').currentTechAppName}"
        transactionId       = "@{variables('LoggingData').runId}"
        prevBusinessAppName = "@{variables('LoggingData').prevBusinessAppName}"
        segment             = "@{variables('LoggingData').segment}"
        Region              = "@{variables('LoggingData').region}"
        Country             = "@{variables('LoggingData').country}"
        Source              = "@{variables('LoggingData').Source}"
        Scope               = "@{variables('LoggingData').Scope}"
        Destination         = "@{variables('LoggingData').Destination}"
    }
    # ---- business steps ----
    # First business action runs after the last non-logger action (ERR-07 / GEN-06): Handle_Logger_* only runs when
    # the logger fails, so chaining on it would skip the whole business flow on a normal run.
    $prevName = if ($profile -eq 'A' -and $tryActions.Count -gt 0) { (@($tryActions.Keys) | Where-Object { $_ -notmatch '^(Calling_Logger_Function_|Handle_Logger_Function_Error-)' } | Select-Object -Last 1) } else { $null }
    foreach ($step in $wf.steps) {
        $stepName = if ($step.name) { $step.name } else { $step.id }
        $builtAction = Build-Action $step $profile $wf.name $wfTodos $wfUnverified
        # Assign runAfter to the previous business action (skip logger Terminators).
        if ($prevName) {
            $builtAction['runAfter'] = [ordered]@{ $prevName = @('SUCCEEDED') }
        } else {
            $builtAction['runAfter'] = [ordered]@{}
        }
        $tryActions[$stepName] = $builtAction
        $prevName = $stepName
    }

    # Last business action: the Delivered logger runs after it, in parallel with Complete (the logger never sits on the business chain).
    $lastBusinessName = $prevName

    # ---- Profile A: Complete SB message (if serviceBusQueue trigger) ----
    if ($profile -eq 'A' -and $tSpec.type -in 'serviceBusQueue', 'serviceBusQueueSession') {
        $completeAfter = if ($wf.serviceBus -and $wf.serviceBus.completeAfterStep) {
            # Find the action name for that step id.
            $matchedName = $null
            foreach ($s in $wf.steps) { if ($s.id -eq $wf.serviceBus.completeAfterStep) { $matchedName = if ($s.name) { $s.name } else { $s.id } } }
            if ($matchedName) { $matchedName } else { $prevName }
        } else { $prevName }

        $queueSetting = if ($tSpec.queueSetting) { $tSpec.queueSetting } else { '<TODO:queueSetting>' }
        $completeName = if ($isSession) { 'Complete_the_message_in_a_session' } else { 'Complete_the_message_in_a_queue' }
        $completeParams = if ($isSession) { [ordered]@{ messageId = "@triggerBody()?['messageId']" } } else { [ordered]@{ queueName = "@appsetting('$queueSetting')"; lockToken = "@triggerBody()?['lockToken']" } }
        $tryActions[$completeName] = [ordered]@{
            type = 'ServiceProvider'
            inputs = [ordered]@{
                parameters = $completeParams
                serviceProviderConfiguration = [ordered]@{
                    connectionName    = if ($tSpec.connectionKey) { $tSpec.connectionKey } else { 'serviceBus' }
                    operationId       = if ($isSession) { 'completeMessageInSession' } else { 'completeQueueMessageV2' }
                    serviceProviderId = '/serviceProviders/serviceBus'
                }
            }
            runAfter = [ordered]@{ $completeAfter = @('SUCCEEDED') }
        }
        $prevName = $completeName
    }

    # ---- Profile A: Logger - success inside Try ----
    if ($profile -eq 'A' -and $wf.logging -and $wf.logging.sink -ne 'none') {
        $tryActions['Calling_Logger_Function_-_Message_Delivered_Success'] = [ordered]@{
            type = 'Http'
            inputs = [ordered]@{
                method = 'POST'
                uri    = "@appsetting('loggerApimURL')"
                headers = [ordered]@{ 'Ocp-Apim-Subscription-Key' = "@{appsetting('loggerApim_subscriptionKey')}"; 'Content-Type' = 'application/json' }
                body = [ordered]@{
                    'correlations.correlationId' = "@{variables('LoggingData').correlationId}"
                    'correlations.businessId'    = "@{variables('LoggingData').businessId}"
                    'correlations.messageId'     = "@{variables('LoggingData').messageId}"
                    'transactionId.current'      = "@{variables('LoggingData').runId}"
                    'technicalApplicationName.current' = "@{variables('LoggingData').currentTechAppName}"
                    'businessMarker'              = (Get-Marker 'delivered' 'Calling_Logger_Function_-_Message_Delivered_Success')
                    'environment'                 = "@{variables('LoggingData').environment}"
                    'message'                     = $logMessageDelivered
                    'messageSchemaName'           = "@{variables('LoggingData').messageSchema}"
                    'messageSize'                 = "@{concat(formatNumber(div(length(string(triggerBody())), 1024.0), '0.00'), ' KB')}"
                    'mediaType'                   = "@{variables('LoggingData').mediaType}"
                    'serverName'                  = "@{variables('LoggingData').serverName}"
                    'severity'                    = "@{variables('LoggingData').severityInfo}"
                    'severityDescription'         = "@{variables('LoggingData').severityInfo}"
                    'technicalMarker'             = "@{variables('LoggingData').technicalMarker}"
                    'additionalProperties.TerminalState'   = 'Completed'
                    'additionalProperties.ProcessingState' = 'Completed'
                    'additionalProperties.DeliveryStatus'  = 'Delivered'
                }
                retryPolicy = [ordered]@{ type = 'none' }
            }
            runtimeConfiguration = [ordered]@{ contentTransfer = [ordered]@{ transferMode = 'Chunked' } }
            runAfter = if ($lastBusinessName) { [ordered]@{ $lastBusinessName = @('SUCCEEDED') } } else { [ordered]@{ Set_LoggingData = @('SUCCEEDED') } }
        }
        $tryActions['Handle_Logger_Function_Error-Success'] = [ordered]@{
            type   = 'Compose'
            inputs = 'Terminator'
            runAfter = [ordered]@{ 'Calling_Logger_Function_-_Message_Delivered_Success' = @('FAILED', 'TIMEDOUT') }
        }
    }

    # ---- Profile B: success Response inside Scope-Try ----
    if ($profile -eq 'B' -and $wf.response) {
        $successStatus = if ($wf.response.successStatus) { $wf.response.successStatus } else { 200 }
        $successBody   = if ($wf.response.successBody)   { $wf.response.successBody }   else { [ordered]@{ status = 'ok' } }
        $tryActions['Response_-_Done'] = [ordered]@{
            type = 'Response'; kind = 'Http'
            inputs = [ordered]@{
                statusCode = $successStatus
                headers    = [ordered]@{ 'Content-Type' = 'application/json' }
                body       = $successBody
            }
            runAfter = if ($prevName) { [ordered]@{ $prevName = @('SUCCEEDED') } } else { [ordered]@{} }
        }
    }

    # ---- Profile A: Catch ----
    if ($profile -eq 'A') {
        $catchActions['Filter_Try_Scope_Errors'] = [ordered]@{
            type = 'Query'
            inputs = [ordered]@{
                from  = "@result('Try')"
                where = "@and(equals(item()?['status'], 'Failed'), not(contains(item()?['name'], 'Calling_Logger_Function')), not(contains(coalesce(item()?['error']?['message'],''),'No dependent actions succeeded')))"
            }
            runAfter = [ordered]@{}
        }
        $catchActions['Format_Errors'] = [ordered]@{
            type = 'Select'
            inputs = [ordered]@{
                from   = "@body('Filter_Try_Scope_Errors')"
                select = [ordered]@{ action = "@item()?['name']"; errorResult = "@item()" }
            }
            runAfter = [ordered]@{ Filter_Try_Scope_Errors = @('SUCCEEDED') }
        }
        if ($wf.logging -and $wf.logging.sink -ne 'none') {
            $catchActions['Calling_Logger_Function_-_Error2'] = [ordered]@{
                type = 'Http'
                inputs = [ordered]@{
                    method = 'POST'
                    uri    = "@appsetting('loggerApimURL')"
                    headers = [ordered]@{ 'Ocp-Apim-Subscription-Key' = "@{appsetting('loggerApim_subscriptionKey')}"; 'Content-Type' = 'application/json' }
                    body = [ordered]@{
                        'correlations.correlationId' = "@{variables('LoggingData').correlationId}"
                        'correlations.businessId'    = "@{variables('LoggingData').businessId}"
                        'correlations.messageId'     = "@{variables('LoggingData').messageId}"
                        'transactionId.current'      = "@{variables('LoggingData').runId}"
                        'technicalApplicationName.current' = "@{variables('LoggingData').currentTechAppName}"
                        'businessMarker'              = (Get-Marker 'error' 'Calling_Logger_Function_-_Error2')
                        'environment'                 = "@{variables('LoggingData').environment}"
                        'message'                     = $null
                        'messageSchemaName'           = "@{variables('LoggingData').messageSchema}"
                        'mediaType'                   = "@{variables('LoggingData').mediaType}"
                        'serverName'                  = "@{variables('LoggingData').serverName}"
                        'severity'                    = "@{variables('LoggingData').severityError}"
                        'severityDescription'         = "@{variables('LoggingData').severityError}"
                        'technicalMarker'             = "@{variables('LoggingData').technicalMarker}"
                        'additionalProperties.TerminalState'   = 'Error'
                        'additionalProperties.ProcessingState' = 'Error'
                        'additionalProperties.DeliveryStatus'  = 'Failed'
                        'additionalProperties.error.action'    = "@{coalesce(body('Format_Errors')?[0]?['action'], 'unknown')}"
                        'additionalProperties.error.message'   = "@{take(coalesce(body('Format_Errors')?[0]?['errorResult']?['error']?['message'], 'unknown'), 256)}"
                    }
                    retryPolicy = [ordered]@{ type = 'none' }
                }
                runtimeConfiguration = [ordered]@{ contentTransfer = [ordered]@{ transferMode = 'Chunked' } }
                runAfter = [ordered]@{ Format_Errors = @('SUCCEEDED') }
            }
            $catchActions['Handle_Logger_Function_Error-Error'] = [ordered]@{
                type   = 'Compose'
                inputs = 'Terminator'
                runAfter = [ordered]@{ 'Calling_Logger_Function_-_Error2' = @('FAILED', 'TIMEDOUT') }
            }
        }
        # Recoverable condition + SB settlement.
        if ($tSpec.type -in 'serviceBusQueue', 'serviceBusQueueSession') {
            $queueSetting = if ($tSpec.queueSetting) { $tSpec.queueSetting } else { '<TODO:queueSetting>' }
            $catchActions['Condition-Check_Recoverable_Error'] = [ordered]@{
                type = 'If'
                # Company standard (ERR-05): recoverable = root-cause statusCode 401/429/500/502/503/504 -> Dead-letter; everything else -> Complete.
                expression = [ordered]@{ and = @(
                    [ordered]@{ equals = @("@contains(createArray('401','429','500','502','503','504'), string(coalesce(body('Format_Errors')?[0]?['errorResult']?['outputs']?['statusCode'], '')))", $true) }
                ) }
                actions = [ordered]@{
                    'Dead-letter_the_message_in_a_queue' = [ordered]@{
                        type = 'ServiceProvider'
                        inputs = [ordered]@{
                            parameters = if ($isSession) { [ordered]@{
                                messageId = "@triggerBody()?['messageId']"
                                lockToken = "@triggerBody()?['lockToken']"
                            } } else { [ordered]@{
                                queueName = "@appsetting('$queueSetting')"
                                lockToken = "@triggerBody()?['lockToken']"
                                deadLetterReason = "@coalesce(body('Format_Errors')?[0]?['action'], 'UnknownError')"
                                deadLetterErrorDescription = $(if ($wf.serviceBus -and $wf.serviceBus.deadLetterDescription) { $wf.serviceBus.deadLetterDescription } else { "@slice(coalesce(body('Format_Errors')?[0]?['errorResult']?['error']?['message'], 'No details'), 0, 3700)" })
                            } }
                            serviceProviderConfiguration = [ordered]@{ connectionName = if ($tSpec.connectionKey) { $tSpec.connectionKey } else { 'serviceBus' }; operationId = $(if ($isSession) { 'deadLetterMessageInSession' } else { 'deadLetterQueueMessageV2' }); serviceProviderId = '/serviceProviders/serviceBus' }
                        }
                        runAfter = [ordered]@{}
                    }
                }
                else = [ordered]@{
                    actions = [ordered]@{
                        'Complete_the_message_in_a_queue_-_Non_Recoverable' = [ordered]@{
                            type = 'ServiceProvider'
                            inputs = [ordered]@{
                                parameters = if ($isSession) { [ordered]@{ messageId = "@triggerBody()?['messageId']" } } else { [ordered]@{ queueName = "@appsetting('$queueSetting')"; lockToken = "@triggerBody()?['lockToken']" } }
                                serviceProviderConfiguration = [ordered]@{ connectionName = if ($tSpec.connectionKey) { $tSpec.connectionKey } else { 'serviceBus' }; operationId = $(if ($isSession) { 'completeMessageInSession' } else { 'completeQueueMessageV2' }); serviceProviderId = '/serviceProviders/serviceBus' }
                            }
                            runAfter = [ordered]@{}
                        }
                    }
                }
                # Parallel to the error logger: both run after Format_Errors. Chaining on Handle_Logger_Function_Error-Error would skip
                # the settlement on a normal run (that Compose is SKIPPED unless the logger fails).
                runAfter = [ordered]@{ Format_Errors = @('SUCCEEDED') }
            }
        }
        $catchActions['Terminate'] = [ordered]@{
            type = 'Terminate'
            inputs = [ordered]@{
                runStatus = 'Failed'
                runError = [ordered]@{
                    code    = "@coalesce(body('Format_Errors')?[0]?['errorResult']?['outputs']?['statusCode'], 500)"
                    message = "@{concat('{errType:', coalesce(body('Format_Errors')?[0]?['action'],'unknown'), ' desc:', coalesce(body('Format_Errors')?[0]?['errorResult']?['error']?['message'],'unknown'), '}')}"
                }
            }
            runAfter = [ordered]@{ 'Calling_Logger_Function_-_Error2' = @('SUCCEEDED', 'FAILED', 'TIMEDOUT') }
        }
        # The recoverable-error condition only exists for Service Bus triggers (message settlement); other triggers
        # terminate after the logger call only (GEN-06).
        if ($catchActions.Contains('Condition-Check_Recoverable_Error')) {
            $catchActions['Terminate'].runAfter['Condition-Check_Recoverable_Error'] = @('SUCCEEDED', 'FAILED', 'TIMEDOUT', 'SKIPPED')
        }
    }
    # ---- Profile B: Scope-Catch ----
    if ($profile -eq 'B') {
        $errorMsg = if ($wf.response -and $wf.response.errorMessage) { $wf.response.errorMessage } else { '<TODO:what failed>' }
        $catchActions['Response_-_Error'] = [ordered]@{
            type = 'Response'; kind = 'Http'
            inputs = [ordered]@{
                statusCode = 500
                headers    = [ordered]@{ 'Content-Type' = 'application/json' }
                body       = [ordered]@{ error = $errorMsg; runId = "@workflow()?['run']?['name']" }
            }
            runAfter = [ordered]@{}
        }
    }

    # ---- assemble definition.actions ----
    $definition.actions = [ordered]@{}
    $definition.actions['Initialize_variables'] = [ordered]@{
        type   = 'InitializeVariable'
        inputs = [ordered]@{ variables = $varList.ToArray() }
        runAfter = [ordered]@{}
    }
    $definition.actions[$tryName] = [ordered]@{
        type    = 'Scope'
        actions = $tryActions
        runAfter = [ordered]@{ Initialize_variables = @('SUCCEEDED') }
    }
    $definition.actions[$catchName] = [ordered]@{
        type    = 'Scope'
        actions = $catchActions
        runAfter = [ordered]@{ $tryName = @('FAILED', 'TIMEDOUT') }
    }

    $workflowJson = [ordered]@{
        definition = $definition
        kind = if ($wf.kind) { $wf.kind } else { 'stateful' }
    }
    $wfOutDir = Join-Path $outDir $wf.name
    Write-Json (Join-Path $wfOutDir 'workflow.json') $workflowJson
    Write-Host "[$($wf.name)/workflow.json] written"
}

# ---- map stubs (Artifacts/Maps) ---------------------------------------------
foreach ($m in ($script:mapStubs | Select-Object -Unique)) {
    $mp = Join-Path $outDir (Join-Path 'Artifacts\Maps' $m)
    if (Test-Path $mp) { continue }
    New-Item -ItemType Directory -Force -Path (Split-Path $mp -Parent) | Out-Null
    $stub = if ($m -match '(?i)\.xslt?$') {
        "<?xml version=`"1.0`" encoding=`"UTF-8`"?>`n<!-- TODO: stub generated by New-LogicAppFromSpec.ps1 - replace with the real map from the mapping specification. It fails on purpose until then. -->`n<xsl:stylesheet version=`"1.0`" xmlns:xsl=`"http://www.w3.org/1999/XSL/Transform`">`n  <xsl:template match=`"/`"><xsl:message terminate=`"yes`">TODO: map $m not implemented</xsl:message></xsl:template>`n</xsl:stylesheet>`n"
    } else {
        "{% comment %} TODO: stub generated by New-LogicAppFromSpec.ps1 - replace with the real map from the mapping specification. {% endcomment %}`n{ `"TODO`": `"map $m not implemented`" }`n"
    }
    [System.IO.File]::WriteAllText($mp, $stub, (New-Object System.Text.UTF8Encoding $false))
    $todos.Add("Artifacts/Maps/${m}: STUB written - replace with the real map")
}

# ---- settings files (every @appsetting used) --------------------------------
$usedSettings = [System.Collections.Generic.List[string]]::new()
foreach ($f in (Get-ChildItem $outDir -Recurse -Filter '*.json' | Where-Object { $_.Name -notlike '*settings.json' })) {
    foreach ($mm in [regex]::Matches([System.IO.File]::ReadAllText($f.FullName), "appsetting\(\\*'([^'\\]+)\\*'\)")) {
        if (-not $usedSettings.Contains($mm.Groups[1].Value)) { $usedSettings.Add($mm.Groups[1].Value) }
    }
}
Write-SettingsFiles $usedSettings.ToArray()

# ---- GENERATION-REPORT.md ----------------------------------------------------
$rLines = [System.Collections.Generic.List[string]]::new()
$rLines.AddRange($report)
$rLines.Add("## TODO Placeholders ($($todos.Count))")
if ($todos.Count -eq 0) { $rLines.Add('_(none)_') } else { foreach ($t in $todos) { $rLines.Add("- [ ] $t") } }
$rLines.Add("")
$rLines.Add("## UNVERIFIED Catalog Entries ($($unverified.Count))")
if ($unverified.Count -eq 0) { $rLines.Add('_(none)_') } else { foreach ($u in $unverified) { $rLines.Add("- $u") } }
$rLines.Add("")
$rLines.Add("## ASSUMED-DEFAULT Items ($($assumed.Count))")
if ($assumed.Count -eq 0) { $rLines.Add('_(none)_') } else { foreach ($a in $assumed) { $rLines.Add("- $a") } }
$rLines.Add("")
$rLines.Add("## Next Steps")
$rLines.Add("1. Fill all TODO placeholders (Key Vault URIs, display names, business markers).")
$rLines.Add("2. Run **logicapps-validate** on the `src/$($spec.project.name)` folder (0 errors required).")
$rLines.Add("3. Run **quality-security-review** before promoting to QA.")
$rLines.Add("4. Output already lives under `src/$($spec.project.name)/`; no copy step is needed.")
$rLines.Add("5. Provision: Key Vault secrets, Service Bus queues, RBAC assignments (see TODO list above).")
[System.IO.File]::WriteAllText(
    (Join-Path $outDir 'GENERATION-REPORT.md'),
    ($rLines -join "`n") + "`n",
    (New-Object System.Text.UTF8Encoding $false)
)

Write-Host ""
Write-Host "=== Generation complete ==="
Write-Host "Output: $outDir"
Write-Host "TODOs: $($todos.Count)  UNVERIFIED: $($unverified.Count)  ASSUMED: $($assumed.Count)"
Write-Host "Next: run logicapps-validate, then quality-security-review."
