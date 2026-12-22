param(
    [Parameter(Mandatory)][string]$CallbackFile, [switch]$DdaInsufficiency
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../notas-fiscais-cte-nfse/scripts/PowerPlatform-Session.ps1')
$environment = 'Default-0c10f511-7ede-4702-a2d9-bedb26937e0e'
$base = "https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/$environment/flows"
$headers = @{Authorization = 'Bearer ' + (Get-PowerPlatformSessionToken 'https://service.powerapps.com')}
$name = 'SICOOB - Aviso de saldo negativo'
$prefix = 'URGENTE : CONTA SICOOB NEGATIVA'
if ($DdaInsufficiency) {
    $name = 'SICOOB - Aviso de saldo insuficiente para DDA'
    $prefix = 'URGENTE : SALDO SICOOB INSUFICIENTE PARA DDA'
}
$recipient = 'bernardonotini@energeticabr.com'

function Invoke-Flow([string]$Method, [string]$Path = '', $Payload = $null) {
    $args = @{Method = $Method; Uri = "$base$($Path)?api-version=2016-11-01"; Headers = $headers; TimeoutSec = 45}
    if ($null -ne $Payload) {
        $args.ContentType = 'application/json'
        $args.Body = [Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Depth 80 -Compress))
    }
    Invoke-RestMethod @args
}

function New-Response([int]$Status) {
    @{type = 'Response'; kind = 'Http'; inputs = @{statusCode = $Status}; runAfter = @{}}
}

$schema = @{
    type = 'object'
    required = @('subject','html')
    properties = @{
        subject = @{type = 'string'; maxLength = 240}
        html = @{type = 'string'; maxLength = 2000}
    }
}

$template = Invoke-Flow GET '/bd5db344-5c0f-4ed9-8442-182dc5c94819'
$connection = $template.properties.connectionReferences.shared_office365
if (-not $connection) { throw 'OUTLOOK_CONNECTION_MISSING' }
$office = @{
    type = 'OpenApiConnection'
    runAfter = @{}
    inputs = @{
        host = @{
            apiId = '/providers/Microsoft.PowerApps/apis/shared_office365'
            connectionName = 'shared_office365'
            operationId = 'SendEmailV2'
        }
        parameters = @{
            'emailMessage/To' = $recipient
            'emailMessage/Subject' = "@triggerBody()?['subject']"
            'emailMessage/Body' = "@triggerBody()?['html']"
            'emailMessage/Importance' = 'High'
        }
        retryPolicy = @{type = 'none'}
    }
    runtimeConfiguration = @{secureData = @{properties = @('inputs','outputs')}}
}
$confirm = New-Response 200
$confirm.runAfter = @{Enviar_email = @('Succeeded')}
$failure = New-Response 424
$failure.runAfter = @{Enviar_email = @('Failed')}
$definition = @{
    '$schema' = 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#'
    contentVersion = '1.0.0.0'
    parameters = @{
        '$authentication' = @{defaultValue = @{}; type = 'SecureObject'}
        '$connections' = @{defaultValue = @{}; type = 'Object'}
    }
    triggers = @{manual = @{
        type = 'Request'; kind = 'Http'
        inputs = @{
            method = 'POST'
            schema = $schema
            triggerAuthenticationType = 'All'
        }
        runtimeConfiguration = @{secureData = @{properties = @('outputs')}}
    }}
    actions = @{Validar_assunto = @{
        type = 'If'
        expression = "@startsWith(coalesce(triggerBody()?['subject'],''),'$prefix | ')"
        runAfter = @{}
        actions = @{Enviar_email = $office; Confirmar = $confirm; Falha_envio = $failure}
        else = @{actions = @{Recusar = (New-Response 400)}}
    }}
}
$matches = @()
$page = Invoke-Flow GET
do {
    $matches += @($page.value | Where-Object {$_.properties.displayName -ceq $name})
    $next = $page.nextLink
    if ($next) {
        if (([uri]$next).Host -ne 'api.flow.microsoft.com') { throw 'UNEXPECTED_FLOW_LIST_URL' }
        $page = Invoke-RestMethod -Uri $next -Headers $headers -TimeoutSec 45
    }
} while ($next)
if ($matches.Count -gt 1) { throw 'AMBIGUOUS_EXISTING_ALERT_FLOW' }
if ($matches.Count -eq 0) {
    $result = Invoke-Flow POST '' @{properties = @{
        displayName = $name
        definition = $definition
        connectionReferences = @{shared_office365 = $connection}
    }}
    $id = $result.name
} else {
    $id = $matches[0].name
    $existing = Invoke-Flow GET "/$id"
    $oldTrigger = $existing.properties.definition.triggers.manual.inputs
    $oldMail = $existing.properties.definition.actions.Validar_assunto.actions.Enviar_email.inputs
    if ($oldMail.parameters.'emailMessage/To' -cne $recipient -or
        $oldMail.host.operationId -cne 'SendEmailV2') { throw 'UNEXPECTED_EXISTING_ALERT_FLOW' }
    if ($oldTrigger.triggerAuthenticationType -ceq 'Specific') {
        $null = Invoke-Flow PATCH "/$id" @{properties = @{
            displayName = $name
            definition = $definition
            connectionReferences = @{shared_office365 = $connection}
        }}
    }
}
$live = Invoke-Flow GET "/$id"
$trigger = $live.properties.definition.triggers.manual
$action = $live.properties.definition.actions.Validar_assunto.actions.Enviar_email
if ($live.properties.state -ne 'Started' -or
    $trigger.inputs.triggerAuthenticationType -cne 'All' -or
    $action.inputs.parameters.'emailMessage/To' -cne $recipient -or
    $action.inputs.host.operationId -cne 'SendEmailV2') {
    throw 'SICOOB_ALERT_FLOW_READBACK_FAILED'
}

$callback = [uri](Invoke-Flow POST "/$id/triggers/manual/listCallbackUrl" @{}).response.value
if ($callback.Scheme -ne 'https' -or $callback.Query -notmatch '([?&])sig=') {
    throw 'SICOOB_SIGNED_CALLBACK_REQUIRED'
}
$unsigned = [UriBuilder]::new($callback)
$unsigned.Query = ($callback.Query.TrimStart('?').Split('&') | Where-Object {$_ -notmatch '^sig='}) -join '&'
$probeBody = '{"subject":"CHECK","html":""}'
$probeArgs = @{Method = 'Post'; Body = $probeBody; ContentType = 'application/json'; SkipHttpErrorCheck = $true; TimeoutSec = 25; MaximumRedirection = 0}
$blocked = Invoke-WebRequest -Uri $unsigned.Uri @probeArgs
$reached = Invoke-WebRequest -Uri $callback @probeArgs
if ([int]$blocked.StatusCode -notin @(401,403) -or [int]$reached.StatusCode -ne 400) {
    throw 'SICOOB_SIGNED_CALLBACK_READBACK_FAILED'
}
[IO.File]::WriteAllText($CallbackFile, $callback.AbsoluteUri, [Text.UTF8Encoding]::new($false))
@{id = $id; state = $live.properties.state; recipient = $recipient} | ConvertTo-Json -Compress
