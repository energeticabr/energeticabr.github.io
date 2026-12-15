param(
    [Parameter(Mandatory)][string]$CallbackFile,
    [Parameter(Mandatory)][string]$KeyFile,
    [switch]$Update
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../notas-fiscais-cte-nfse/scripts/PowerPlatform-Session.ps1')
$environment = 'Default-0c10f511-7ede-4702-a2d9-bedb26937e0e'
$base = "https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/$environment/flows"
$headers = @{Authorization = 'Bearer ' + (Get-PowerPlatformSessionToken 'https://service.powerapps.com')}
$name = 'HOLERITE - Enviar via assinada por e-mail'
$ack = 'holerite-email-v1'
$sender = 'naoresponda@energeticabr.com'
$body = '<p>Segue em anexo a via assinada do seu holerite.</p><p>Atenciosamente,</p>'
$attachmentBytes = "@base64ToBinary(triggerBody()?['content'])"
$key = [IO.File]::ReadAllText($KeyFile).Trim()
if ($key -cnotmatch '^[0-9a-f]{64}$') { throw 'Chave do servidor inválida.' }

function Invoke-Flow([string]$Method, [string]$Path = '', $Payload = $null) {
    $args = @{Method = $Method; Uri = "$base${Path}?api-version=2016-11-01"; Headers = $headers; TimeoutSec = 45}
    if ($null -ne $Payload) {
        $args.ContentType = 'application/json'
        $args.Body = [Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Depth 80 -Compress))
    }
    Invoke-RestMethod @args
}

function New-Response([int]$Status, [string]$Result, [hashtable]$RunAfter = @{}) {
    @{
        type = 'Response'; kind = 'Http'
        inputs = @{statusCode = $Status; body = @{service = $ack; status = $Result}}
        runAfter = $RunAfter
    }
}

$template = Invoke-Flow GET '/bd5db344-5c0f-4ed9-8442-182dc5c94819'
$connection = $template.properties.connectionReferences.shared_office365
if (-not $connection) { throw 'Conexão Outlook indisponível.' }
$secure = @{secureData = @{properties = @('inputs','outputs')}}
$trigger = @{
    type = 'Request'; kind = 'Http'
    inputs = @{
        method = 'POST'; triggerAuthenticationType = 'All'
        schema = @{
            type = 'object'; required = @('operation')
            properties = @{
                operation = @{type = 'string'; enum = @('probe','send')}
                to = @{type = 'string'; maxLength = 254}
                fileName = @{type = 'string'; maxLength = 90}
                content = @{type = 'string'; maxLength = 13981016}
            }
        }
    }
    runtimeConfiguration = @{secureData = @{properties = @('outputs')}}
}
$send = @{
    type = 'OpenApiConnection'; runAfter = @{}
    inputs = @{
        host = @{
            apiId = '/providers/Microsoft.PowerApps/apis/shared_office365'
            connectionName = 'shared_office365'; operationId = 'SendEmailV2'
        }
        parameters = @{
            'emailMessage/To' = "@triggerBody()?['to']"
            'emailMessage/Subject' = 'Energético - Holerite assinado'
            'emailMessage/From' = $sender
            'emailMessage/Body' = $body
            'emailMessage/Attachments' = @(@{
                Name = "@triggerBody()?['fileName']"
                ContentBytes = $attachmentBytes
            })
        }
        retryPolicy = @{type = 'none'}
    }
    runtimeConfiguration = $secure
}

$payload = @{properties = @{
    displayName = $name
    connectionReferences = @{shared_office365 = $connection}
    definition = @{
        '$schema' = 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#'
        contentVersion = '1.0.0.0'
        parameters = @{
            '$authentication' = @{defaultValue = @{}; type = 'SecureObject'}
            '$connections' = @{defaultValue = @{}; type = 'Object'}
        }
        triggers = @{manual = $trigger}
        actions = @{Autorizar_servidor = @{
            type = 'If'; runAfter = @{}
            expression = "@equals(triggerOutputs()?['headers']?['x-energetico-payslip-key'],'$key')"
            else = @{actions = @{Recusar = (New-Response 403 'forbidden')}}
            actions = @{Validar_envio = @{
                type = 'If'; runAfter = @{}
                expression = "@and(equals(triggerBody()?['operation'],'send'),contains(coalesce(triggerBody()?['to'],''),'@'),not(contains(coalesce(triggerBody()?['to'],''),';')),not(contains(coalesce(triggerBody()?['to'],''),',')),startsWith(coalesce(triggerBody()?['fileName'],''),'Holerite-'),endsWith(coalesce(triggerBody()?['fileName'],''),'-assinado.pdf'),startsWith(coalesce(triggerBody()?['content'],''),'JVBERi0'))"
                actions = @{
                    Enviar_email = $send
                    Confirmar = (New-Response 200 'sent' @{Enviar_email = @('Succeeded')})
                    Resultado_incerto = (New-Response 502 'unknown' @{Enviar_email = @('Failed','TimedOut')})
                }
                else = @{actions = @{Verificar = (New-Response 400 'ready')}}
            }}
        }}
    }
}}

$matches = @()
$page = Invoke-Flow GET
do {
    $matches += @($page.value | Where-Object {$_.properties.displayName -ceq $name})
    if ($page.nextLink) {
        if (([uri]$page.nextLink).Host -ne 'api.flow.microsoft.com') { throw 'Página inesperada do catálogo.' }
        $page = Invoke-RestMethod -Uri $page.nextLink -Headers $headers -TimeoutSec 45
    } else { $page = $null }
} while ($page)
if ($matches.Count -gt 1) { throw 'Mais de um fluxo de envio encontrado.' }
$id = if ($matches.Count) { $matches[0].name } else { (Invoke-Flow POST '' $payload).name }
$live = Invoke-Flow GET "/$id"
if ($matches.Count -and $Update) {
    if ($live.properties.definition.actions.Autorizar_servidor.actions.Validar_envio.actions.Enviar_email.inputs.host.operationId -ne 'SendEmailV2') {
        throw "O fluxo $id não corresponde à automação de holerites."
    }
    if ($live.properties.state -eq 'Started') { $null = Invoke-Flow POST "/$id/stop" @{} }
    $null = Invoke-Flow PATCH "/$id" $payload
    $null = Invoke-Flow POST "/$id/start" @{}
}

try {
    $live = Invoke-Flow GET "/$id"
    $liveTrigger = $live.properties.definition.triggers.manual.inputs
    $gate = $live.properties.definition.actions.Autorizar_servidor
    $liveSend = $gate.actions.Validar_envio.actions.Enviar_email
    if ($live.properties.state -ne 'Started' -or
        $liveTrigger.triggerAuthenticationType -cne 'All' -or
        $gate.expression -cne $payload.properties.definition.actions.Autorizar_servidor.expression -or
        $liveSend.inputs.host.operationId -cne 'SendEmailV2' -or $liveSend.inputs.retryPolicy.type -ne 'none' -or
        $liveSend.inputs.parameters.'emailMessage/From' -cne $sender -or
        $liveSend.inputs.parameters.'emailMessage/Body' -cne $body -or
        $liveSend.inputs.parameters.'emailMessage/Attachments'[0].ContentBytes -cne $attachmentBytes) {
        throw "A definição ativa do fluxo $id diverge da configuração esperada."
    }
    $callback = [uri](Invoke-Flow POST "/$id/triggers/manual/listCallbackUrl" @{}).response.value
    if ($callback.Scheme -ne 'https' -or $callback.Query -notmatch '([?&])sig=') { throw 'URL assinada do fluxo inválida.' }
    $unsigned = [UriBuilder]::new($callback)
    $unsigned.Query = ($callback.Query.TrimStart('?').Split('&') | Where-Object {$_ -notmatch '^(sig|sp|sv)='}) -join '&'
    $probe = @{Method = 'Post'; Body = '{"operation":"probe"}'; ContentType = 'application/json'
        SkipHttpErrorCheck = $true; TimeoutSec = 20; MaximumRedirection = 0}
    foreach ($url in @($callback, $unsigned.Uri) | Select-Object -Unique) {
        $response = Invoke-WebRequest -Uri $url @probe
        if ([int]$response.StatusCode -notin @(401,403)) {
            throw "A solicitação anônima ao fluxo retornou HTTP $($response.StatusCode)."
        }
    }
    $authorized = Invoke-WebRequest -Uri $callback -Headers @{'X-Energetico-Payslip-Key' = $key} @probe
    if ([int]$authorized.StatusCode -ne 400 -or ($authorized.Content | ConvertFrom-Json).status -ne 'ready') {
        throw 'A verificação autorizada do fluxo falhou.'
    }
    [IO.File]::WriteAllText($CallbackFile, $callback.AbsoluteUri, [Text.UTF8Encoding]::new($false))
    @{id = $id; state = $live.properties.state; probe = 'verified'} | ConvertTo-Json -Compress
} catch {
    if (!$matches.Count -or $Update) { $null = Invoke-Flow POST "/$id/stop" @{} }
    throw
}
