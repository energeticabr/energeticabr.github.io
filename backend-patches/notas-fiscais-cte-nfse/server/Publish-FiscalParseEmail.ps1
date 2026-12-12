[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SessionScript,
    [Parameter(Mandatory)][string]$BackupPath,
    [switch]$Publish
)

$ErrorActionPreference='Stop'
. $SessionScript
$base='https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/Default-0c10f511-7ede-4702-a2d9-bedb26937e0e/flows/bd5db344-5c0f-4ed9-8442-182dc5c94819?api-version=2016-11-01'
$headers=@{Authorization='Bearer '+(Get-PowerPlatformSessionToken 'https://service.powerapps.com')}
$recipient='bernardonotini@energeticabr.com'
$subject='[Energética] Erro na leitura de lote fiscal'
$first='Ler_falhas_parse_Fiscal'
$branch='Se_houver_falhas_parse_Fiscal'
$sourceActions=@('Ler_lacunas_NFe','Iniciar_lacunas_NFe','Reservar_lacunas_NFe','Se_houver_lacunas_NFe')

function Get-Flow {
    Invoke-RestMethod -Uri $base -Headers $headers -TimeoutSec 25
}
function Json($Value) {
    ConvertTo-Json -InputObject $Value -Depth 100 -Compress
}
function Assert-Branch($Actions) {
    $mail=$Actions[$branch].actions.Enviar_email_FiscalParse
    if($mail.inputs.parameters['emailMessage/To'] -cne $recipient -or
       $mail.inputs.parameters['emailMessage/Subject'] -cne $subject -or
       $mail.inputs.retryPolicy.type -cne 'none' -or
       $Actions[$first].inputs.parameters['parameters/uri'] -cnotmatch "startswith\(Title,'FISCAL-PARSE-'\)") {
        throw 'FISCAL_PARSE_ALERT_INVALID'
    }
}
$flow=Get-Flow
$properties=Json $flow.properties | ConvertFrom-Json -AsHashtable
$actions=$properties.definition.actions
if($properties.state -cne 'Started' -or
   $properties.definition.triggers.Recorrencia.runtimeConfiguration.concurrency.runs -ne 1) {
    throw 'FISCAL_ALERT_FLOW_UNEXPECTED_STATE'
}
if($actions.Contains($first)){
    Assert-Branch $actions
    @{configured=$true;recipient=$recipient;state=$properties.state}|ConvertTo-Json -Compress
    return
}

$original=@{}
foreach($name in $actions.Keys){$original[$name]=Json $actions[$name]}
foreach($name in $sourceActions){if(-not $actions.Contains($name)){throw "FISCAL_ALERT_TEMPLATE_MISSING $name"}}
# Reuse the cloud flow's existing ETag reservation and mail acknowledgement.
$map=[ordered]@{
    Ler_lacunas_NFe=$first
    Iniciar_lacunas_NFe='Iniciar_falhas_parse_Fiscal'
    Reservar_lacunas_NFe='Reservar_falhas_parse_Fiscal'
    Se_houver_lacunas_NFe=$branch
    LacunasNFeReservadas='FalhasParseFiscalReservadas'
    Tabela_lacunas_NFe='Tabela_falhas_parse_Fiscal'
    Ler_lacuna_atual_NFe='Ler_falha_atual_FiscalParse'
    Reservar_se_aberta_NFe='Reservar_se_aberta_FiscalParse'
    Identificar_lacuna_reservada_NFe='Identificar_falha_reservada_FiscalParse'
    Reservar_NFe='Reservar_FiscalParse'
    Enviar_email_NFe='Enviar_email_FiscalParse'
    Confirmar_email_NFe='Confirmar_email_FiscalParse'
    Registrar_envio_NFe='Registrar_envio_FiscalParse'
    Repetir_se_limitado_NFe='Repetir_se_limitado_FiscalParse'
    Liberar_limitadas_NFe='Liberar_limitadas_FiscalParse'
    Liberar_reserva_NFe='Liberar_reserva_FiscalParse'
}
foreach($name in $sourceActions) {
    $copy=Json $actions[$name]
    foreach($old in $map.Keys){$copy=$copy.Replace($old,$map[$old])}
    $actions[$map[$name]]=$copy | ConvertFrom-Json -AsHashtable
}
$read=$actions[$first].inputs.parameters
$read['parameters/uri']="_api/web/lists/getbytitle('SEFAZ_MONITORAMENTO')/items?"+'$select=Id,Title,DETALHES,STATUS,ALERTA_RESERVADO_EM,ALERTA_ENVIADO_EM&$orderby=Id%20asc&$top=50&$filter='+"startswith(Title,'FISCAL-PARSE-') and STATUS eq 'Pending' and ALERTA_RESERVADO_EM eq null and ALERTA_ENVIADO_EM eq null"
$send=$actions[$branch].actions.Enviar_email_FiscalParse
$send.inputs.parameters['emailMessage/Subject']=$subject
$send.inputs.parameters['emailMessage/Body']="<p>A coleta fiscal encontrou um lote que não conseguiu interpretar.</p><p>@{body('Tabela_falhas_parse_Fiscal')}</p>"
$actions[$branch].actions.Tabela_falhas_parse_Fiscal.inputs.columns[0].header='Falhas de leitura da distribuição fiscal'
$confirm=$actions[$branch].actions.Confirmar_email_FiscalParse.actions.Registrar_envio_FiscalParse
$confirm.inputs.parameters['parameters/body']="@string(setProperty(setProperty(json('{}'),'ALERTA_ENVIADO_EM',utcNow()),'STATUS','Completed'))"
Assert-Branch $actions
if(-not $Publish){
    @{configured=$false;candidate=$true;recipient=$recipient;subject=$subject}|ConvertTo-Json -Compress
    return
}

$current=Get-Flow
if($current.properties.lastModifiedTime -cne $flow.properties.lastModifiedTime -or
   (Json $current.properties.definition) -cne (Json $flow.properties.definition)){
    throw 'FISCAL_ALERT_FLOW_CHANGED'
}
[IO.File]::WriteAllText($BackupPath,(Json $current),[Text.UTF8Encoding]::new($false))
$body=@{properties=@{definition=$properties.definition;displayName=$properties.displayName;apiId=$properties.apiId;
    state=$properties.state;connectionReferences=$properties.connectionReferences}}
$null=Invoke-RestMethod -Method Patch -Uri $base -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes((Json $body))) -TimeoutSec 40
$readback=Get-Flow
$actual=(Json $readback.properties.definition.actions | ConvertFrom-Json -AsHashtable)
Assert-Branch $actual
foreach($name in $original.Keys){if((Json $actual[$name]) -cne $original[$name]){throw "FISCAL_ALERT_EXISTING_ACTION_CHANGED $name"}}
if($readback.properties.state -cne 'Started'){throw 'FISCAL_ALERT_FLOW_NOT_STARTED'}
@{configured=$true;published=$true;recipient=$recipient;state=$readback.properties.state}|ConvertTo-Json -Compress
