[CmdletBinding()]
param([switch]$Apply)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../notas-fiscais-cte-nfse/scripts/PowerPlatform-Session.ps1')

$site = 'https://energeticaltda-my.sharepoint.com/personal/bernardonotini_energeticabr_com'
$connector = 'https://200b8072-cebe-e4d7-b154-640eab964ee5.08.common.brazil.azure-apihub.net/apim/sharepointonline/e8453cf8f87449249f35c514af2acecb'
$endpoint = $connector + '/datasets/' + [uri]::EscapeDataString([uri]::EscapeDataString($site)) + '/httprequest'
$auth = @{ Authorization = 'Bearer ' + (Get-PowerPlatformSessionToken 'https://apihub.azure.com') }

function Invoke-SharePoint($Method, $Path, $Body = $null) {
    $headers = @{ Accept = 'application/json;odata=nometadata' }
    $payload = @{ method = $Method; uri = $Path; headers = $headers }
    if ($null -ne $Body) {
        $headers['Content-Type'] = 'application/json;odata=nometadata'
        $payload.body = $Body | ConvertTo-Json -Depth 10 -Compress
    }
    Invoke-RestMethod -Method Post -Uri $endpoint -Headers $auth -ContentType application/json -TimeoutSec 40 `
        -Body ([Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Depth 12 -Compress)))
}

$list = Invoke-SharePoint GET "_api/web/lists/GetByTitle('PROVISÃO PGTOS')?`$select=Id,Title"
if ($list.Title -cne 'PROVISÃO PGTOS' -or !$list.Id) { throw 'Lista PROVISÃO PGTOS não confirmada.' }
$base = "_api/web/lists(guid'$([guid]$list.Id)')"
$name = 'FOLHAPROGRAMADA'
$fieldPath = "$base/fields?`$select=InternalName,TypeAsString,Required,ReadOnlyField&`$filter=InternalName eq '$name'"
$fields = @((Invoke-SharePoint GET $fieldPath).value | Where-Object InternalName -CEQ $name)
$created = $false
if ($Apply -and !$fields.Count) {
    $xml = '<Field Type="Text" Name="FOLHAPROGRAMADA" StaticName="FOLHAPROGRAMADA" DisplayName="FOLHAPROGRAMADA" Required="FALSE" MaxLength="40" Description="Programação da folha após baixa com lançamento." />'
    try {
        $null = Invoke-SharePoint POST "$base/fields/createfieldasxml" @{ parameters = @{ SchemaXml = $xml; Options = 0 } }
        $created = $true
    } catch {
        if (!@((Invoke-SharePoint GET $fieldPath).value | Where-Object InternalName -CEQ $name).Count) { throw }
    }
    $fields = @((Invoke-SharePoint GET $fieldPath).value | Where-Object InternalName -CEQ $name)
}
if (!$Apply -and !$fields.Count) {
    [pscustomobject]@{ listVerified = $true; columnVerified = $false }
    return
}
if ($fields.Count -ne 1 -or $fields[0].TypeAsString -cne 'Text' -or $fields[0].Required -or $fields[0].ReadOnlyField) {
    throw 'FOLHAPROGRAMADA precisa ser uma coluna opcional de texto e gravável.'
}
$null = Invoke-SharePoint GET "$base/items?`$top=1&`$select=ID,$name"
[pscustomobject]@{ listVerified = $true; columnVerified = $true; columnCreated = $created }
