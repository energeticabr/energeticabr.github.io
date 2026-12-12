[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SessionScript,
    [Parameter(Mandatory)][string]$BackupDirectory,
    [switch]$Publish
)

$ErrorActionPreference='Stop'
. $SessionScript
$base='https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/Default-0c10f511-7ede-4702-a2d9-bedb26937e0e/flows'
$headers=@{Authorization='Bearer '+(Get-PowerPlatformSessionToken 'https://service.powerapps.com')}

Push-Location (Join-Path $PSScriptRoot '../scripts')
try {
    $generator=@'
import {nfseAccessKeyPredicate} from './danfe-flow.mjs';
const key = "items('Documentos')?['key']";
const digitsOnly = [...'0123456789'].reduce((wdl, digit) => "replace(" + wdl + ",'" + digit + "','')", key);
const legacy = "and(equals(length(" + key + "),50),equals(" + digitsOnly + ",''))";
console.log(JSON.stringify({legacy, current:nfseAccessKeyPredicate(key)}));
'@
    $predicate=($generator | & node --input-type=module) | ConvertFrom-Json
    if($LASTEXITCODE -ne 0 -or -not $predicate.legacy -or -not $predicate.current){throw 'NFS_E_GATE_GENERATION_FAILED'}
} finally {
    Pop-Location
}

function Json($Value) {
    ConvertTo-Json -InputObject $Value -Depth 100 -Compress
}
function Get-IdentityAction($Flow) {
    $Flow.properties.definition.actions.Documentos.actions.Conferir_identidade
}

foreach($id in @('972d2218-2bf0-4f9f-8b19-587472d801fe','aad7d18a-a45d-4f55-b7d8-daac9596c18b')){
    $uri="$base/${id}?api-version=2016-11-01"
    $flow=Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 25
    $identity=Get-IdentityAction $flow
    $before=$identity.inputs.content
    if($flow.properties.state -cne 'Started' -or $identity.type -cne 'ParseJson'){
        throw "NFS_E_FLOW_UNEXPECTED_STATE $id"
    }
    if($before.Contains($predicate.current)){
        @{flow=$id;verified=$true;state=$flow.properties.state}|ConvertTo-Json -Compress
        continue
    }
    if([regex]::Matches($before,[regex]::Escape($predicate.legacy)).Count -ne 1){
        throw "NFS_E_FLOW_UNEXPECTED_GATE $id"
    }
    $after=$before.Replace($predicate.legacy,$predicate.current)
    if($after.Length -gt 8192){throw "NFS_E_FLOW_EXPRESSION_LIMIT $id"}
    if(-not $Publish){
        @{flow=$id;candidate=$true;expressionLength=$after.Length}|ConvertTo-Json -Compress
        continue
    }

    $previous=Json $flow.properties.definition
    $current=Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 25
    if($current.properties.lastModifiedTime -cne $flow.properties.lastModifiedTime -or
       (Json $current.properties.definition) -cne $previous){
        throw "NFS_E_FLOW_CHANGED $id"
    }
    [IO.Directory]::CreateDirectory($BackupDirectory)|Out-Null
    $backup=Join-Path $BackupDirectory ($id+'-before-nfse-keys.json')
    [IO.File]::WriteAllText($backup,(Json $current),[Text.UTF8Encoding]::new($false))
    $identity.inputs.content=$after
    $props=$flow.properties
    $payload=@{properties=@{definition=$props.definition;displayName=$props.displayName;apiId=$props.apiId;
        state=$props.state;connectionReferences=$props.connectionReferences}}
    $null=Invoke-RestMethod -Method Patch -Uri $uri -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes((Json $payload))) -TimeoutSec 40
    $readback=Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 25
    $actual=Get-IdentityAction $readback
    if($readback.properties.state -cne 'Started' -or $actual.inputs.content -cne $after){
        throw "NFS_E_FLOW_READBACK_FAILED $id"
    }
    $actual.inputs.content=$before
    if((Json $readback.properties.definition) -cne $previous){
        throw "NFS_E_FLOW_UNEXPECTED_DEFINITION_CHANGE $id"
    }
    @{flow=$id;published=$true;verified=$true;state=$readback.properties.state}|ConvertTo-Json -Compress
}
