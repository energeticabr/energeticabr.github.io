param([Parameter(Mandatory)][string]$CallbackFile)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../notas-fiscais-cte-nfse/scripts/PowerPlatform-Session.ps1')
$environment = 'Default-0c10f511-7ede-4702-a2d9-bedb26937e0e'
$base = "https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/$environment/flows"
$headers = @{Authorization = 'Bearer ' + (Get-PowerPlatformSessionToken 'https://service.powerapps.com')}
$name = 'ENERGETICA - Conciliacao financeira - conector VM'
$site = 'https://energeticaltda.sharepoint.com/sites/energetica'
$list = "_api/web/lists(guid'5830d6f6-e7fb-4dce-9b11-fc50944ec9a9')"
$fields = 'Id,Title,Modified,CHAVE_ACESSO,CNPJ_FORNECEDOR,CNPJ_DESTINATARIO,DATA_EMISSAO,VALOR_TOTAL_NOTA,VALOR_LIQUIDO,VALOR_LIQUIDO_FATURA,VALOR_SERVICOS,SITUACAO,STATUS_IMPORTACAO,STATUS_DANFE,TIPO_FISCAL,NUMERO_NOTA,DIRECAO,IDPEDIDO,NFEDESCRITIVO'
function Invoke-Flow($Method, $Path = '', $Payload = $null) {
    $args = @{Method=$Method;Uri="$base$($Path)?api-version=2016-11-01";Headers=$headers;TimeoutSec=90}
    if ($null -ne $Payload) { $args.ContentType='application/json';$args.Body=[Text.Encoding]::UTF8.GetBytes(($Payload|ConvertTo-Json -Depth 100 -Compress)) }
    Invoke-RestMethod @args
}
function Reply($Body, $After = @{}, $Status = 200) {
    @{type='Response';kind='Http';runAfter=$After;inputs=@{statusCode=$Status;body=$Body};runtimeConfiguration=@{secureData=@{properties=@('inputs')}}}
}
function Request($Method, $Uri, $RequestHeaders, $After = @{}, $Body = $null) {
    $parameters=@{dataset=$site;'parameters/method'=$Method;'parameters/uri'=$Uri;'parameters/headers'=$RequestHeaders}
    if($null -ne $Body){$parameters['parameters/body']=$Body}
    @{type='OpenApiConnection';runAfter=$After;inputs=@{host=@{apiId='/providers/Microsoft.PowerApps/apis/shared_sharepointonline';connectionName='shared_sharepointonline';operationId='HttpRequest'};parameters=$parameters;authentication="@parameters('`$authentication')";retryPolicy=@{type='none'}};runtimeConfiguration=@{secureData=@{properties=@('inputs','outputs')}}}
}
$inventory = Request 'GET' "$list/items?`$select=$fields&`$filter=Id gt @{int(coalesce(triggerBody()?['afterId'],0))}&`$orderby=Id asc&`$top=200" @{Accept='application/json;odata=nometadata'}
$itemUri = "$list/items(@{int(triggerBody()?['itemId'])})"
$read = Request 'GET' $itemUri @{Accept='application/json;odata=verbose'}
$merge = Request 'POST' $itemUri @{'Accept'='application/json;odata=nometadata';'Content-Type'='application/json;odata=nometadata';'X-HTTP-Method'='MERGE';'IF-MATCH'="@body('Ler_item')?['d']?['__metadata']?['etag']"} @{} '{"IDPEDIDO":@{int(triggerBody()?[''orderId''])}}'
$verify = Request 'GET' "$itemUri`?`$select=Id,IDPEDIDO,CHAVE_ACESSO" @{Accept='application/json;odata=nometadata'} @{Gravar=@('Succeeded')}
$write = @{type='If';runAfter=@{};expression="@equals(int(coalesce(body('Ler_item')?['d']?['IDPEDIDO'],0)),0)";actions=@{Gravar=$merge;Conferir=$verify;Confirmar=(Reply @{status='linked';record="@body('Conferir')"} @{Conferir=@('Succeeded')});Falha=(Reply @{status='write_failed'} @{Gravar=@('Failed','TimedOut')} 409);Falha_releitura=(Reply @{status='verification_failed'} @{Conferir=@('Failed','TimedOut')} 409)};else=@{actions=@{Existente=@{type='If';runAfter=@{};expression="@equals(int(body('Ler_item')?['d']?['IDPEDIDO']),int(triggerBody()?['orderId']))";actions=@{Mesmo=(Reply @{status='already_linked';record="@body('Ler_item')?['d']"})};else=@{actions=@{Conflito=(Reply @{status='conflict'} @{} 409)}}}}}}
$link = @{type='If';runAfter=@{};expression="@and(greater(int(coalesce(triggerBody()?['itemId'],0)),0),greater(int(coalesce(triggerBody()?['orderId'],0)),0),not(empty(triggerBody()?['key'])))";actions=@{Ler_item=$read;Validar=@{type='If';runAfter=@{Ler_item=@('Succeeded')};expression="@and(equals(body('Ler_item')?['d']?['CHAVE_ACESSO'],triggerBody()?['key']),equals(body('Ler_item')?['d']?['SITUACAO'],'AUTORIZADA'),equals(body('Ler_item')?['d']?['DIRECAO'],'ENTRADA'),equals(body('Ler_item')?['d']?['STATUS_IMPORTACAO'],'XML_COMPLETO'),equals(body('Ler_item')?['d']?['Modified'],triggerBody()?['modified']))";actions=@{Vinculo=$write};else=@{actions=@{Alterado=(Reply @{status='record_changed'} @{} 409)}}};Falha_leitura=(Reply @{status='read_failed'} @{Ler_item=@('Failed','TimedOut')} 409)};else=@{actions=@{Pedido_invalido=(Reply @{status='invalid_request'} @{} 400)}}}
$email = @{type='OpenApiConnection';runAfter=@{};inputs=@{host=@{apiId='/providers/Microsoft.PowerApps/apis/shared_office365';connectionName='shared_office365';operationId='SendEmailV2'};parameters=@{'emailMessage/To'='bernardonotini@energeticabr.com';'emailMessage/Subject'="@triggerBody()?['subject']";'emailMessage/Body'="@triggerBody()?['html']"};authentication="@parameters('`$authentication')";retryPolicy=@{type='none'}};runtimeConfiguration=@{secureData=@{properties=@('inputs','outputs')}}}
$emailBranch = @{type='If';runAfter=@{};expression="@and(equals(triggerBody()?['mode'],'email'),startsWith(coalesce(triggerBody()?['subject'],''),'ENERGÉTICO - CONCILIAÇÃO'),not(empty(triggerBody()?['html'])))";actions=@{Enviar=$email;Enviado=(Reply @{status='sent'} @{Enviar=@('Succeeded')});Falha_email=(Reply @{status='email_failed'} @{Enviar=@('Failed','TimedOut')} 424)};else=@{actions=@{Invalido=(Reply @{status='invalid_mode'} @{} 400)}}}
$selectMode=@{type='If';runAfter=@{};expression="@equals(triggerBody()?['mode'],'link')";actions=@{Vincular=$link};else=@{actions=@{Notificar=$emailBranch}}}
$operation=@{type='If';runAfter=@{};expression="@equals(triggerBody()?['mode'],'inventory')";actions=@{Listar=$inventory;Lista=(Reply @{page="@body('Listar')"} @{Listar=@('Succeeded')})};else=@{actions=@{Selecionar=$selectMode}}}
$def=@{
    '$schema'='https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#';contentVersion='1.0.0.0';parameters=@{'$connections'=@{defaultValue=@{};type='Object'};'$authentication'=@{defaultValue=@{};type='SecureObject'}}
    triggers=@{manual=@{type='Request';kind='Http';inputs=@{method='POST';schema=@{type='object';required=@('mode');properties=@{mode=@{type='string';enum=@('inventory','link','email')};afterId=@{type='integer';minimum=0};itemId=@{type='integer';minimum=1};orderId=@{type='integer';minimum=1};key=@{type='string'};modified=@{type='string'};subject=@{type='string';maxLength=240};html=@{type='string';maxLength=100000}}}};runtimeConfiguration=@{secureData=@{properties=@('outputs')}}}}
    actions=@{Operacao=$operation};outputs=@{}
}
$template=Invoke-Flow GET '/bd5db344-5c0f-4ed9-8442-182dc5c94819'
$matches=@();$page=Invoke-Flow GET
do {
    $matches+=@($page.value|Where-Object {$_.properties.displayName -ceq $name})
    $next=$page.nextLink
    if($next){$page=Invoke-RestMethod -Uri $next -Headers $headers -TimeoutSec 90}
}while($next)
if($matches.Count -gt 1){throw 'DUPLICATE_RECONCILIATION_BRIDGE'}
$payload=@{properties=@{apiId=$template.properties.apiId;displayName=$name;state='Started';definition=$def;connectionReferences=$template.properties.connectionReferences;flowFailureAlertSubscribed=$false}}
if($matches.Count -eq 1){$id=$matches[0].name;$flow=Invoke-Flow PATCH "/$id" $payload}else{$flow=Invoke-Flow POST '' $payload;$id=$flow.name}
$live=Invoke-Flow GET "/$id"
if($live.properties.state -ne 'Started' -or -not $live.properties.definition.actions.Operacao){throw 'BRIDGE_NOT_ACTIVE'}
$cb=Invoke-RestMethod -Uri "$base/$id/triggers/manual/listCallbackUrl?api-version=2016-11-01" -Method Post -Headers $headers -ContentType 'application/json' -Body '{}'
$callback=[uri]$cb.response.value;if(-not $callback.AbsoluteUri){$callback=[uri]$cb.value}
if($callback.Scheme -ne 'https' -or (-not $callback.Host.EndsWith('.api.powerplatform.com') -and -not $callback.Host.EndsWith('.logic.azure.com')) -or -not $callback.Query.Contains('sig=')){throw 'BRIDGE_CALLBACK_INVALID'}
@{flowId=$id;uri=$callback.AbsoluteUri}|ConvertTo-Json|Set-Content -LiteralPath $CallbackFile -Encoding utf8
Write-Output "Bridge ativo: $id"
