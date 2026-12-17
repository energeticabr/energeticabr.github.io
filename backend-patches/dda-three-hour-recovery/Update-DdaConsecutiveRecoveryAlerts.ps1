param(
    [Parameter(Mandatory)][string]$Snapshot,
    [string]$SessionScript,
    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$flowId = 'ec6f248d-d75c-4559-89ba-8b54b956f64d'
$snapshotFlow = Get-Content -LiteralPath $Snapshot -Raw | ConvertFrom-Json -AsHashtable
$original = $snapshotFlow.properties.definition
$definition = $original | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
$monitor = $definition.actions.Monitorar.actions
$notification = $monitor.Notificar.actions.Emitir_aviso.actions.Tipo_de_aviso
$recovery = $notification.actions
$mail = $recovery.Enviar_recuperacao ?? $recovery.Recuperacao_apos_falhas.actions.Enviar_recuperacao
$failureLookup = $notification.else.actions.Consultar_tentativa_anterior
$failureUri = $failureLookup.inputs.parameters['parameters/uri']
$list = ($monitor.Falhas.inputs.parameters['parameters/uri'] -split '\?', 2)[0]
$subject = '[Energética] Validação de DDAs restabelecida'
if ($snapshotFlow.name -ne $flowId -or $snapshotFlow.properties.state -ne 'Started' -or
    $mail.inputs.parameters['emailMessage/Subject'] -cne $subject -or
    $failureLookup.inputs.parameters['parameters/method'] -ne 'GET' -or
    $list -cne "_api/web/lists(guid'e040a5d0-b4dd-435e-9e35-e168a1eb27ef')/items") {
    throw 'UNEXPECTED_DDA_RECOVERY_BRANCH'
}

# The recovery event records the incident's first failure time in INICIADO_EM.
# Locate the actual scheduled success and use its start to query the preceding attempts.
$incidentStart = "@{items('Notificar')?['INICIADO_EM']}"
$incidentEnd = "@{items('Notificar')?['FINALIZADO_EM']}"
$isTest = "@{items('Notificar')?['IS_TEST']}"
$isReal = "(MOTIVO eq null or (MOTIVO ne 'RECOVERED_AFTER_FAILURE' and MOTIVO ne 'DDA_DAY_FINISHED'))"
$successUri = $list + '?$select=Id,INICIADO_EM&$filter=' +
    "INICIADO_EM gt datetime'$incidentStart' and FINALIZADO_EM le datetime'$incidentEnd' and " +
    "IS_TEST eq '$isTest' and STATUS eq 'Succeeded' and ORIGEM eq 'Scheduled' and $isReal" +
    '&$orderby=FINALIZADO_EM desc,Id desc&$top=1'

$success = "body('Consultar_validacao_restabelecida')?['value']?[0]"
$successStart = "coalesce(${success}?['INICIADO_EM'],'1970-01-01T00:00:00Z')"
$eventId = "@{items('Notificar')?['Id']}"
$eventCutoff = "(INICIADO_EM lt datetime'$incidentStart' or (INICIADO_EM eq datetime'$incidentStart' and Id lt $eventId))"
$successCutoff = "(INICIADO_EM lt datetime'@{$successStart}' or (INICIADO_EM eq datetime'@{$successStart}' and Id lt @{coalesce(${success}?['Id'],0)}))"
if (-not $failureUri.Contains($eventCutoff) -or -not $failureUri.EndsWith('&$top=1')) {
    throw 'UNEXPECTED_DDA_ATTEMPT_HISTORY_QUERY'
}
$previousUri = $failureUri.Replace($eventCutoff, $successCutoff).Replace('&$top=1', '&$top=2')

# Reuse the failure classification, evaluating a stale Running row at the time
# the successful attempt started rather than when the recovery email is processed.
$failureIf = $notification.else.actions.Falha_consecutiva.expression
$failureCheck = $failureIf.Substring(1).Replace('addMinutes(utcNow(),-50)', "addMinutes($successStart,-50)")
if ($failureCheck -ceq $failureIf.Substring(1) -or -not $failureCheck.Contains("body('Consultar_tentativa_anterior')?['value']?[0]")) {
    throw 'UNEXPECTED_DDA_FAILURE_CLASSIFICATION'
}
$lastFailed = $failureCheck.Replace("body('Consultar_tentativa_anterior')", "body('Consultar_falhas_antes_da_recuperacao')")
$penultimateFailed = $lastFailed.Replace("['value']?[0]", "['value']?[1]")
$condition = "@and(not(empty($success)), $lastFailed, $penultimateFailed)"

$successLookup = $failureLookup | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
$successLookup.inputs.parameters['parameters/uri'] = $successUri
$previousLookup = $failureLookup | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
$previousLookup.inputs.parameters['parameters/uri'] = $previousUri
$previousLookup.runAfter = @{ Consultar_validacao_restabelecida = @('Succeeded') }
$mail.inputs.parameters['emailMessage/Body'] = $mail.inputs.parameters['emailMessage/Body'].Replace(
    'A validação dos DDAs funcionou após uma falha anterior.',
    'A validação dos DDAs foi restabelecida após pelo menos duas falhas consecutivas.'
)
$notification.actions = [ordered]@{
    Consultar_validacao_restabelecida = $successLookup
    Consultar_falhas_antes_da_recuperacao = $previousLookup
    Recuperacao_apos_falhas = @{
        type = 'If'
        expression = $condition
        runAfter = @{ Consultar_falhas_antes_da_recuperacao = @('Succeeded') }
        actions = @{ Enviar_recuperacao = $mail }
        else = @{ actions = @{} }
    }
}

if (-not $Apply) {
    Write-Output $notification.actions
    return
}

function Test-SameJson($First, $Second) {
    $firstNode = [System.Text.Json.Nodes.JsonNode]::Parse(($First | ConvertTo-Json -Depth 100 -Compress))
    $secondNode = [System.Text.Json.Nodes.JsonNode]::Parse(($Second | ConvertTo-Json -Depth 100 -Compress))
    return [System.Text.Json.Nodes.JsonNode]::DeepEquals($firstNode, $secondNode)
}

if (-not $SessionScript) { throw 'AUTHORIZED_FLOW_SESSION_SCRIPT_REQUIRED' }
. $SessionScript
Connect-DdaFlow
$path = '/' + $flowId
$current = Invoke-DdaFlowApi $path
if ($current.properties.state -ne 'Started' -or
    -not (Test-SameJson $current.properties.definition $original) -or
    -not (Test-SameJson $current.properties.connectionReferences $snapshotFlow.properties.connectionReferences)) {
    throw 'DDA_WATCHDOG_CHANGED_SINCE_SNAPSHOT'
}

if (-not (Test-SameJson $definition $original)) {
    $null = Invoke-DdaFlowApi $path 'PATCH' @{ properties = @{
        displayName = $current.properties.displayName
        definition = $definition
        connectionReferences = $current.properties.connectionReferences
    } }
}

$published = Invoke-DdaFlowApi $path
if ($published.properties.state -ne 'Started' -or
    -not (Test-SameJson $published.properties.definition $definition) -or
    -not (Test-SameJson $published.properties.connectionReferences $current.properties.connectionReferences)) {
    throw 'DDA_CONSECUTIVE_RECOVERY_ALERT_LIVE_VERIFICATION_FAILED'
}
Write-Output "Verified running DDA watchdog $flowId, updated $($published.properties.lastModifiedTime)"
