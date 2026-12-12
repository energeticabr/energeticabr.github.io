param(
    [Parameter(Mandatory)][string]$Snapshot,
    [string]$SessionScript,
    [switch]$Apply
)
$ErrorActionPreference = 'Stop'
$flowId = 'ec6f248d-d75c-4559-89ba-8b54b956f64d'
$read = Get-Content -LiteralPath $Snapshot -Raw | ConvertFrom-Json -AsHashtable
if ($read.name -ne $flowId -or $read.properties.state -ne 'Started') { throw 'UNEXPECTED_DDA_WATCHDOG' }
$definition = $read.properties.definition | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
$actions = $definition.actions.Monitorar.actions
$loop = $actions.Notificar.actions
$cleanupAlreadyPublished = [bool]$loop.Verificar_limpeza
$types = if ($cleanupAlreadyPublished) { $loop.Emitir_aviso.actions.Tipo_de_aviso } else { $loop.Tipo_de_aviso }
if (-not $types.actions.Enviar_recuperacao -or
    $definition.triggers.Recorrencia.runtimeConfiguration.concurrency.runs -ne 1) {
    throw 'UNEXPECTED_DDA_RECOVERY_FLOW'
}
$day = "equals(items('Notificar')?['MOTIVO'],'DDA_DAY_FINISHED')"
$recovery = "equals(items('Notificar')?['MOTIVO'],'RECOVERED_AFTER_FAILURE')"
$recipient = $types.actions.Enviar_recuperacao.inputs.parameters['emailMessage/To']
if ($recipient -notmatch '^[a-zA-Z0-9._%+-]+@energeticabr\.com$') { throw 'UNEXPECTED_DDA_MAILBOX' }
$connection = $types.actions.Enviar_recuperacao.inputs.host
$spUri = $actions.Falhas.inputs.parameters['parameters/uri']
$expected = "MOTIVO eq 'RECOVERED_AFTER_FAILURE'"
if ([regex]::Matches($spUri, [regex]::Escape($expected)).Count -ne 1) { throw 'UNEXPECTED_DDA_NOTIFICATION_QUERY' }
# Allow the failing attempt's final alert to arrive before closing that day.
$dayReady = "(MOTIVO eq 'DDA_DAY_FINISHED' and FINALIZADO_EM le datetime'@{addMinutes(utcNow(),-8)}')"
$combined = "(MOTIVO eq 'RECOVERED_AFTER_FAILURE' or $dayReady)"
if ($cleanupAlreadyPublished) {
    if (-not $spUri.Contains($combined)) { throw 'UNEXPECTED_DDA_CLEANUP_QUERY' }
} else {
    $actions.Falhas.inputs.parameters['parameters/uri'] = $spUri.Replace($expected, $combined)
}
$falseAlerts = @('[Energética] Falha na busca de DDAs', '[Energética] Falha no monitoramento dos DDAs')

function New-OutlookHttp([string]$Method, [string]$Uri, [string]$Body, [hashtable]$After = @{}) {
    $parameters = @{ Method = $Method; Uri = $Uri }
    if ($Body) {
        $parameters.Body = $Body
        $parameters.ContentType = 'application/json'
    }
    return @{
        type = 'OpenApiConnection'
        inputs = @{
            host = @{ apiId = $connection.apiId; connectionName = $connection.connectionName; operationId = 'HttpRequest' }
            parameters = $parameters
            authentication = $types.actions.Enviar_recuperacao.inputs.authentication
        }
        runAfter = $After
        runtimeConfiguration = @{ secureData = @{ properties = @('inputs','outputs') } }
    }
}

$localStart = "convertTimeZone(items('Notificar')?['INICIADO_EM'],'UTC','E. South America Standard Time','yyyy-MM-ddT00:00:00')"
$zone = "'E. South America Standard Time'"
$received = "coalesce(item()?['receivedDateTime'],'1970-01-01T00:00:00Z')"
$subjectA, $subjectB = $falseAlerts
$listUri = @'
@concat('https://graph.microsoft.com/v1.0/me/mailFolders/',items('Pastas_de_alerta'),'/messages?$select=id,subject,from,receivedDateTime&$top=1000&$filter=',uriComponent(concat('receivedDateTime ge ',outputs('Inicio_UTC'),' and receivedDateTime lt ',outputs('Fim_UTC'),' and (subject eq ''__SUBJECT_A__'' or subject eq ''__SUBJECT_B__'') and from/emailAddress/address eq ''__SENDER__''')))
'@
$listUri = $listUri.Replace('__SUBJECT_A__', $subjectA).Replace('__SUBJECT_B__', $subjectB).Replace('__SENDER__', $recipient)
$moveUri = "@concat('https://graph.microsoft.com/v1.0/me/mailFolders/',items('Pastas_de_alerta'),'/messages/',uriComponent(items('Mover_alertas')?['id']),'/move')"
$folderActions = @{
    Buscar_alertas_Outlook = (New-OutlookHttp 'GET' $listUri '')
    Somente_alertas_automaticos = @{
        type = 'Query'
        runAfter = @{ Buscar_alertas_Outlook = @('Succeeded') }
        inputs = @{
            from = "@body('Buscar_alertas_Outlook')?['value']"
            where = "@and(not(empty(item()?['id'])),or(equals(item()?['subject'],'$subjectA'),equals(item()?['subject'],'$subjectB')),equals(toLower(coalesce(item()?['from']?['emailAddress']?['address'],'')),'$($recipient.ToLowerInvariant())'),greaterOrEquals(ticks($received),ticks(outputs('Inicio_UTC'))),less(ticks($received),ticks(outputs('Fim_UTC'))))"
        }
    }
    Mover_alertas = @{
        type = 'Foreach'
        foreach = "@body('Somente_alertas_automaticos')"
        runAfter = @{ Somente_alertas_automaticos = @('Succeeded') }
        runtimeConfiguration = @{ concurrency = @{ repetitions = 1 } }
        actions = @{ Mover_para_Itens_Excluidos = (New-OutlookHttp 'POST' $moveUri '{"destinationId":"deleteditems"}') }
    }
}
$loop.Verificar_limpeza = @{
    type = 'If'
    expression = "@or($day,$recovery)"
    runAfter = @{}
    else = @{ actions = @{} }
    actions = @{
        Inicio_UTC = @{
            type = 'Compose'
            inputs = "@convertTimeZone($localStart,$zone,'UTC','yyyy-MM-ddTHH:mm:ssZ')"
        }
        Fim_UTC = @{
            type = 'Compose'
            inputs = "@if($day,convertTimeZone(addDays($localStart,1,'yyyy-MM-ddT00:00:00'),$zone,'UTC','yyyy-MM-ddTHH:mm:ssZ'),formatDateTime(utcNow(),'yyyy-MM-ddTHH:mm:ssZ'))"
        }
        Pastas_de_alerta = @{
            type = 'Foreach'
            foreach = @('inbox','sentitems')
            runAfter = @{ Inicio_UTC = @('Succeeded'); Fim_UTC = @('Succeeded') }
            runtimeConfiguration = @{ concurrency = @{ repetitions = 1 } }
            actions = $folderActions
        }
    }
}
$null = $loop.Remove('Tipo_de_aviso')
$loop.Emitir_aviso = @{
    type = 'If'
    expression = "@not($day)"
    runAfter = @{ Verificar_limpeza = @('Succeeded') }
    actions = @{ Tipo_de_aviso = $types }
    else = @{ actions = @{} }
}
$loop.Confirmar_envio.runAfter = @{ Emitir_aviso = @('Succeeded') }

if (-not $Apply) {
    Write-Output $actions.Falhas.inputs.parameters.'parameters/uri'
    Write-Output $loop.Verificar_limpeza.expression
    Write-Output $folderActions.Somente_alertas_automaticos.inputs.where
    Write-Output $loop.Verificar_limpeza.actions.Pastas_de_alerta.foreach
    return
}

if (-not $SessionScript) { throw 'AUTHORIZED_FLOW_SESSION_SCRIPT_REQUIRED' }
. $SessionScript
Connect-DdaFlow
$current = Invoke-DdaFlowApi ('/' + $flowId)
if ($current.properties.state -ne 'Started' -or
    ($current.properties.definition | ConvertTo-Json -Depth 100 -Compress) -cne ($read.properties.definition | ConvertTo-Json -Depth 100 -Compress) -or
    ($current.properties.connectionReferences | ConvertTo-Json -Depth 100 -Compress) -cne ($read.properties.connectionReferences | ConvertTo-Json -Depth 100 -Compress)) {
    throw 'DDA_WATCHDOG_CHANGED_SINCE_SNAPSHOT'
}
$null = Invoke-DdaFlowApi ('/' + $flowId) 'PATCH' @{ properties = @{
    displayName = $current.properties.displayName
    definition = $definition
    connectionReferences = $current.properties.connectionReferences
} }
$after = Invoke-DdaFlowApi ('/' + $flowId)
$liveActions = $after.properties.definition.actions.Monitorar.actions
$live = $liveActions.Notificar.actions
$liveFolders = $live.Verificar_limpeza.actions.Pastas_de_alerta
if ($after.properties.state -ne 'Started' -or
    $liveActions.Falhas.inputs.parameters.'parameters/uri' -cne $actions.Falhas.inputs.parameters.'parameters/uri' -or
    $live.Verificar_limpeza.expression -cne $loop.Verificar_limpeza.expression -or
    ($liveFolders.foreach -join ',') -cne 'inbox,sentitems' -or
    $liveFolders.actions.Somente_alertas_automaticos.inputs.where -cne $folderActions.Somente_alertas_automaticos.inputs.where -or
    $liveFolders.actions.Mover_alertas.actions.Mover_para_Itens_Excluidos.inputs.parameters.Body -cne '{"destinationId":"deleteditems"}' -or
    $live.Emitir_aviso.actions.Tipo_de_aviso.actions.Enviar_recuperacao.inputs.parameters.'emailMessage/Subject' -cne $types.actions.Enviar_recuperacao.inputs.parameters.'emailMessage/Subject' -or
    $live.Confirmar_envio.runAfter.Emitir_aviso[0] -ne 'Succeeded') {
    throw 'DDA_OUTLOOK_CLEANUP_LIVE_VERIFICATION_FAILED'
}
Write-Output "Verified running DDA watcher and cleanup $flowId"
