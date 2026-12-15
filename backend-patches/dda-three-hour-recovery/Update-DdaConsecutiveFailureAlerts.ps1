param(
    [Parameter(Mandatory)][string]$Snapshot,
    [string]$SessionScript,
    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$flowId = 'ec6f248d-d75c-4559-89ba-8b54b956f64d'
$snapshotFlow = Get-Content -LiteralPath $Snapshot -Raw | ConvertFrom-Json -AsHashtable
if ($snapshotFlow.name -ne $flowId -or $snapshotFlow.properties.state -ne 'Started') {
    throw 'UNEXPECTED_DDA_WATCHDOG'
}

$original = $snapshotFlow.properties.definition
$definition = $original | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
$monitor = $definition.actions.Monitorar.actions
$notification = $monitor.Notificar.actions.Emitir_aviso.actions.Tipo_de_aviso
$failure = $notification.else.actions
$source = $monitor.Falhas
$list = ($source.inputs.parameters['parameters/uri'] -split '\?', 2)[0]
$subject = '*[[]Energética] Falha na busca de DDAs'
if ($failure.Enviar_email.inputs.parameters['emailMessage/Subject'] -notlike $subject -or
    -not $notification.actions.Enviar_recuperacao -or
    -not $monitor.Notificar.actions.Verificar_limpeza -or
    $monitor.Notificar.runtimeConfiguration.concurrency.repetitions -ne 1 -or
    $source.inputs.parameters['parameters/method'] -ne 'GET' -or
    $list -cne "_api/web/lists(guid'e040a5d0-b4dd-435e-9e35-e168a1eb27ef')/items") {
    throw 'UNEXPECTED_DDA_NOTIFICATION_BRANCH'
}

# Scheduled and manual DDA attempts count in the same sequence. The outbox can
# deliver older results later, so use the recorded start before the item ID.
$started = "@{items('Notificar')?['INICIADO_EM']}"
$id = "@{items('Notificar')?['Id']}"
$isTest = "@{items('Notificar')?['IS_TEST']}"
$earlier = "(INICIADO_EM lt datetime'$started' or (INICIADO_EM eq datetime'$started' and Id lt $id))"
$outcome = "(STATUS eq 'Failed' or STATUS eq 'Partial' or STATUS eq 'Running' or (STATUS eq 'Succeeded' and (MOTIVO eq null or (MOTIVO ne 'RECOVERED_AFTER_FAILURE' and MOTIVO ne 'DDA_DAY_FINISHED'))))"
$uri = $list + '?$select=Id,STATUS,INICIADO_EM&$filter=' + $earlier +
    " and IS_TEST eq '$isTest' and " + $outcome +
    '&$orderby=INICIADO_EM desc,Id desc&$top=1'

$previous = "body('Consultar_tentativa_anterior')?['value']?[0]"
$status = "$($previous)?['STATUS']"
$startTime = "coalesce($($previous)?['INICIADO_EM'],'9999-12-31T23:59:59Z')"
$isConsecutiveFailure = "@or(equals($status,'Failed'),equals($status,'Partial'),and(equals($status,'Running'),lessOrEquals(ticks($startTime),ticks(addMinutes(utcNow(),-50)))))"
$lookup = $source | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
$lookup.inputs.parameters['parameters/uri'] = $uri
$lookup.runAfter = @{}
$failure.Consultar_tentativa_anterior = $lookup
$failure.Falha_consecutiva = @{
    type = 'If'
    expression = $isConsecutiveFailure
    runAfter = @{ Consultar_tentativa_anterior = @('Succeeded') }
    actions = @{ Enviar_email = $failure.Enviar_email }
    else = @{ actions = @{} }
}
$null = $failure.Remove('Enviar_email')

if (-not $Apply) {
    Write-Output $uri
    Write-Output $isConsecutiveFailure
    return
}

if (-not $SessionScript) { throw 'AUTHORIZED_FLOW_SESSION_SCRIPT_REQUIRED' }
. $SessionScript
Connect-DdaFlow
$path = '/' + $flowId
$current = Invoke-DdaFlowApi $path
if ($current.properties.state -ne 'Started' -or
    ($current.properties.definition | ConvertTo-Json -Depth 100 -Compress) -cne ($original | ConvertTo-Json -Depth 100 -Compress) -or
    ($current.properties.connectionReferences | ConvertTo-Json -Depth 100 -Compress) -cne ($snapshotFlow.properties.connectionReferences | ConvertTo-Json -Depth 100 -Compress)) {
    throw 'DDA_WATCHDOG_CHANGED_SINCE_SNAPSHOT'
}

$null = Invoke-DdaFlowApi $path 'PATCH' @{ properties = @{
    displayName = $current.properties.displayName
    definition = $definition
    connectionReferences = $current.properties.connectionReferences
} }

$published = Invoke-DdaFlowApi $path
$live = $published.properties.definition.actions.Monitorar.actions.Notificar.actions
$liveFailure = $live.Emitir_aviso.actions.Tipo_de_aviso.else.actions
if ($published.properties.state -ne 'Started' -or
    $liveFailure.Enviar_email -or
    $liveFailure.Consultar_tentativa_anterior.inputs.parameters.'parameters/uri' -cne $uri -or
    $liveFailure.Falha_consecutiva.expression -cne $isConsecutiveFailure -or
    $liveFailure.Falha_consecutiva.runAfter.Consultar_tentativa_anterior[0] -ne 'Succeeded' -or
    $liveFailure.Falha_consecutiva.actions.Enviar_email.inputs.parameters.'emailMessage/Subject' -notlike $subject -or
    -not $live.Emitir_aviso.actions.Tipo_de_aviso.actions.Enviar_recuperacao -or
    -not $live.Verificar_limpeza -or
    $live.Confirmar_envio.runAfter.Emitir_aviso[0] -ne 'Succeeded') {
    throw 'DDA_CONSECUTIVE_FAILURE_ALERT_LIVE_VERIFICATION_FAILED'
}
Write-Output "Verified running DDA watchdog $flowId, updated $($published.properties.lastModifiedTime)"
