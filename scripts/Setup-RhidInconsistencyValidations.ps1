[CmdletBinding()]
param([Parameter(Mandatory)][string]$SessionScript)

$ErrorActionPreference = 'Stop'
. $SessionScript
$site = 'https://energeticaltda-my.sharepoint.com/personal/bernardonotini_energeticabr_com'
$dataset = [uri]::EscapeDataString([uri]::EscapeDataString($site))
$api = 'https://200b8072-cebe-e4d7-b154-640eab964ee5.08.common.brazil.azure-apihub.net/apim/sharepointonline/e8453cf8f87449249f35c514af2acecb/datasets/' + $dataset + '/httprequest'
$headers = @{ Authorization = 'Bearer ' + (Get-PowerPlatformSessionToken 'https://apihub.azure.com') }
$title = 'RHID INCONSISTENCIAS VALIDADAS'
$target = "_api/web/lists/GetByTitle('$title')"
$reference = "_api/web/lists/GetByTitle('RHID RELATORIOS MENSAIS')"

function Invoke-RhidListRequest($Method, $Path, $Body = $null) {
  $payload = @{ method = $Method; uri = $Path; headers = @{ Accept = 'application/json;odata=nometadata' } }
  if ($null -ne $Body) {
    $payload.headers['Content-Type'] = 'application/json;odata=nometadata'
    $payload.body = $Body | ConvertTo-Json -Depth 8 -Compress
  }
  Invoke-RestMethod -Method Post -Uri $api -Headers $headers -ContentType 'application/json; charset=utf-8' `
    -Body ($payload | ConvertTo-Json -Depth 10 -Compress) -TimeoutSec 60
}

function Get-ListRoleBindings($List) {
  $items = (Invoke-RhidListRequest GET ($List + '/roleassignments?$select=PrincipalId,RoleDefinitionBindings/Id&$expand=RoleDefinitionBindings')).value
  foreach ($entry in $items) {
    foreach ($role in $entry.RoleDefinitionBindings) {
      [pscustomobject]@{ Principal = [int]$entry.PrincipalId; Role = [int]$role.Id }
    }
  }
}

$sourceMeta = Invoke-RhidListRequest GET ($reference + '?$select=HasUniqueRoleAssignments')
$sourceAcl = @(Get-ListRoleBindings $reference)
if (!$sourceAcl.Count -or !$sourceMeta.HasUniqueRoleAssignments) { throw 'Confirme as permissões da lista RHID de referência.' }

$existing = (Invoke-RhidListRequest GET ('_api/web/lists?$select=Id,Title&$filter=Title eq ' + "'$title'")).value
if (@($existing | Where-Object { $_ }).Count -eq 0) {
  $null = Invoke-RhidListRequest POST '_api/web/lists' @{
    Title = $title; Description = 'Validações das inconsistências exibidas no relatório mensal RHID.'
    BaseTemplate = 100; EnableAttachments = $false; EnableVersioning = $true
  }
}
$meta = Invoke-RhidListRequest GET ($target + '?$select=Id,BaseTemplate,HasUniqueRoleAssignments')
if ($meta.BaseTemplate -ne 100) { throw 'A lista de validações RHID tem um tipo inesperado.' }
if (!$meta.HasUniqueRoleAssignments) {
  $null = Invoke-RhidListRequest POST ($target + '/breakroleinheritance(copyRoleAssignments=false,clearSubscopes=false)')
}
$targetAcl = @(Get-ListRoleBindings $target)
foreach ($entry in $sourceAcl) {
  if (!$targetAcl.Where({ $_.Principal -eq $entry.Principal -and $_.Role -eq $entry.Role })) {
    $null = Invoke-RhidListRequest POST ($target + "/roleassignments/addroleassignment(principalid=$($entry.Principal),roledefid=$($entry.Role))")
  }
}
$actualAcl = @(Get-ListRoleBindings $target)
if (Compare-Object $sourceAcl $actualAcl -Property Principal,Role) {
  throw 'As permissões da lista de validações divergem da lista RHID de referência.'
}

$query = '/fields?$select=InternalName,TypeAsString,Required,Indexed,EnforceUniqueValues'
$fields = (Invoke-RhidListRequest GET ($target + $query)).value
foreach ($name in @('CHAVE', 'COMPETENCIA')) {
  if ($name -in $fields.InternalName) { continue }
  $unique = if ($name -eq 'CHAVE') { ' EnforceUniqueValues="TRUE"' } else { '' }
  $length = if ($name -eq 'CHAVE') { 64 } else { 7 }
  $schema = '<Field Type="Text" Name="{0}" StaticName="{0}" DisplayName="{0}" MaxLength="{1}" Required="TRUE" Indexed="TRUE"{2} />' -f $name, $length, $unique
  $null = Invoke-RhidListRequest POST ($target + '/fields/createfieldasxml') @{ parameters = @{ SchemaXml = $schema; Options = 0 } }
}
$verified = (Invoke-RhidListRequest GET ($target + $query)).value |
  Where-Object InternalName -In @('CHAVE', 'COMPETENCIA')
if (@($verified).Count -ne 2 -or @($verified | Where-Object {
  $_.TypeAsString -ne 'Text' -or !$_.Required -or !$_.Indexed -or ($_.InternalName -eq 'CHAVE' -and !$_.EnforceUniqueValues)
}).Count) { throw 'Os campos da lista de validações RHID divergem da configuração esperada.' }

[pscustomobject]@{ List = $title; Id = $meta.Id; PermissionsMatch = $true; Fields = $verified } | ConvertTo-Json -Depth 5
