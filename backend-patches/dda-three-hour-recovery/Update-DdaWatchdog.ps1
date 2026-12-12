param(
    [Parameter(Mandatory)][string]$Snapshot,
    [string]$SessionScript,
    [switch]$Apply
)
$ErrorActionPreference = 'Stop'
$flowId = 'ec6f248d-d75c-4559-89ba-8b54b956f64d'
$reason = 'RECOVERED_AFTER_FAILURE'
$read = Get-Content -LiteralPath $Snapshot -Raw | ConvertFrom-Json -AsHashtable
if ($read.name -ne $flowId -or $read.properties.state -ne 'Started') { throw 'UNEXPECTED_DDA_WATCHDOG' }

function Copy-Definition($Value) {
    $Value | ConvertTo-Json -Depth 100 -Compress | ConvertFrom-Json -AsHashtable
}

function Replace-Once([string]$Value, [string]$Old, [string]$New) {
    if ([regex]::Matches($Value, [regex]::Escape($Old)).Count -ne 1) { throw 'UNEXPECTED_DDA_WATCHDOG_DEFINITION' }
    $Value.Replace($Old, $New)
}

$definition = Copy-Definition $read.properties.definition
if ($definition.triggers.Recorrencia.runtimeConfiguration.concurrency.runs -ne 1) { throw 'WATCHDOG_NOT_SERIAL' }
$actions = $definition.actions.Monitorar.actions
$lookup = $actions.Dias.actions.Horarios.actions.Verificar_agendamento.actions.Execucoes.inputs.parameters
$tail = '&$top=1'
$skip = " or (ORIGEM eq 'Scheduled' and (STATUS eq 'Failed' or STATUS eq 'Partial') and (IS_TEST eq 'False' or IS_TEST eq 'false') and FINALIZADO_EM gt datetime'@{addHours(outputs('Horario_UTC'),-3)}' and FINALIZADO_EM lt datetime'@{outputs('Horario_UTC')}')"
$lookup['parameters/uri'] = Replace-Once $lookup['parameters/uri'] $tail ($skip + $tail)
$query = $actions.Falhas.inputs.parameters
$old = ')) and ALERTADO_EM eq null'
$new = ")) or (STATUS eq 'Succeeded' and ORIGEM eq 'Scheduled' and MOTIVO eq '$reason' and (IS_TEST eq 'False' or IS_TEST eq 'false'))"
$query['parameters/uri'] = Replace-Once $query['parameters/uri'] '$filter=(STATUS' '$filter=((STATUS'
$query['parameters/uri'] = Replace-Once $query['parameters/uri'] $old ($new + ') and ALERTADO_EM eq null')

$loop = $actions.Notificar.actions
$failureMail = $loop.Enviar_email
$recoveryMail = Copy-Definition $failureMail
$recoveryMail.inputs.parameters['emailMessage/Subject'] = '[Energética] Validação de DDAs restabelecida'
$recoveryMail.inputs.parameters['emailMessage/Body'] = @'
<p><strong>A validação dos DDAs funcionou após uma falha anterior.</strong></p>
<p>A consulta ao Sicoob e a atualização dos DDAs no SharePoint foram concluídas em @{convertTimeZone(items('Notificar')?['FINALIZADO_EM'],'UTC','E. South America Standard Time','dd/MM/yyyy HH:mm')} (horário de Brasília).</p>
'@
$recoveryMail.inputs.parameters['emailMessage/Importance'] = 'Normal'
$body = $failureMail.inputs.parameters['emailMessage/Body']
$next = 'O agendamento permanece ativo no servidor e fará uma nova consulta no próximo horário.'
$nextAfter = "@{if(and(equals(items('Notificar')?['ORIGEM'],'Scheduled'),or(equals(items('Notificar')?['STATUS'],'Failed'),equals(items('Notificar')?['STATUS'],'Partial')),not(equals(items('Notificar')?['MOTIVO'],'SYNC_BUSY'))),'A próxima validação automática será feita a partir de três horas após esta falha.','O agendamento permanece ativo no servidor.')}"
$failureMail.inputs.parameters['emailMessage/Body'] = Replace-Once $body $next $nextAfter
$null = $loop.Remove('Enviar_email')
$loop.Tipo_de_aviso = @{
    type = 'If'
    expression = "@and(equals(items('Notificar')?['STATUS'],'Succeeded'),equals(items('Notificar')?['MOTIVO'],'$reason'))"
    actions = @{ Enviar_recuperacao = $recoveryMail }
    else = @{ actions = @{ Enviar_email = $failureMail } }
    runAfter = @{}
}
$loop.Confirmar_envio.runAfter = @{ Tipo_de_aviso = @('Succeeded') }

if ($Apply) {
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
    $nextActions = $after.properties.definition.actions.Monitorar.actions
    if ($after.properties.state -ne 'Started' -or
        $nextActions.Falhas.inputs.parameters.'parameters/uri' -cne $query.'parameters/uri' -or
        $nextActions.Dias.actions.Horarios.actions.Verificar_agendamento.actions.Execucoes.inputs.parameters.'parameters/uri' -cne $lookup.'parameters/uri' -or
        $nextActions.Notificar.actions.Tipo_de_aviso.expression -cne $loop.Tipo_de_aviso.expression -or
        $nextActions.Notificar.actions.Tipo_de_aviso.actions.Enviar_recuperacao.inputs.parameters.'emailMessage/Body' -cne $recoveryMail.inputs.parameters.'emailMessage/Body' -or
        $nextActions.Notificar.actions.Confirmar_envio.runAfter.Tipo_de_aviso[0] -ne 'Succeeded') {
        throw 'DDA_WATCHDOG_LIVE_VERIFICATION_FAILED'
    }
    Write-Output "Verified running DDA watchdog $flowId"
} else {
    Write-Output $query.'parameters/uri'
    Write-Output $lookup.'parameters/uri'
    Write-Output $loop.Tipo_de_aviso.expression
}
