param([Parameter(Mandatory)][string]$CollectorPath)
$ErrorActionPreference='Stop'
$stage=Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
$original=$env:DDA_PRIVATE_ROOT
$null=New-Item -ItemType Directory -Path $stage
function Check($Actual,$Expected,$Case){
    if($Actual -ne $Expected){throw "$Case. Expected $Expected, got $Actual"}
}
try{
    $env:DDA_PRIVATE_ROOT=$stage
    foreach($name in @('Sync-DdaSharePoint.ps1','DdaScheduledRecovery.ps1')){
        Copy-Item (Join-Path $CollectorPath $name) $stage
    }
    . (Join-Path $stage 'DdaScheduledRecovery.ps1')
    foreach($case in @(
        @{Finish='2026-12-12T19:00:00Z';Expected=$false}
        @{Finish='2026-12-12T20:00:00Z';Expected=$true}
        @{Finish='2026-12-12T23:59:00Z';Retry='2026-12-13T02:59:00Z';Expected=$false}
        @{Finish='2026-12-13T00:00:00Z';Retry='2026-12-13T03:00:00Z';Expected=$true}
    )){
        $finish=([datetimeoffset]$case.Finish).UtcDateTime
        $retry=if($case.Retry){([datetimeoffset]$case.Retry).UtcDateTime}else{[datetime]::MinValue}
        Check (Test-DdaLastScheduledAttempt $finish $retry) $case.Expected "last attempt $($case.Finish)"
    }

    Set-Content (Join-Path $stage 'sharepoint-target.json') '{"flowId":"test","statusFlowId":"test"}'
    Set-Content (Join-Path $stage 'DdaSharePoint.psm1') @'
function Get-DdaPdfLayoutVersion {}
function Invoke-DdaStatusReconciliation {
    param($BankRows,$OnVerified,$Remote)
    $global:DdaCase.Events.Add('sharepoint:reconciled')
    @{failed=[int]$global:DdaCase.Partial}
}
'@
    Set-Content (Join-Path $stage 'SharePointFlow.ps1') @'
$script:DdaPrivateRoot=$env:DDA_PRIVATE_ROOT
function Connect-DdaFlow {}
function Invoke-DdaFlowApi { @{properties=@{flowTriggerUri='https://test.api.powerplatform.com/path'}} }
'@
    Set-Content (Join-Path $stage 'DdaFailureAlert.psm1') @'
function New-DdaHealthEvent {
    param($RunId,$Status,$StartedUtc,$Origin,$Stage,$Reason,$Failed,$Diagnostics)
    @{runId=$RunId;status=$Status;reason=$Reason;started=$StartedUtc}
}
function Publish-DdaHealthEvent($Event) {
    if($global:DdaCase.QueueBlocked -and $Event.reason -eq 'RECOVERED_AFTER_FAILURE'){throw 'FIXTURE_QUEUE_UNAVAILABLE'}
    $global:DdaCase.Events.Add("health:$($Event.status):$($Event.reason)")
    if($Event.reason -eq 'RECOVERED_AFTER_FAILURE'){$global:DdaCase.Recovery=$Event}
}
'@
    Set-Content (Join-Path $stage 'DdaMonitor.psm1') @'
function New-DdaFileMutex {
    $mutex=[pscustomobject]@{}
    $mutex|Add-Member ScriptMethod WaitOne { $true }
    $mutex|Add-Member ScriptMethod ReleaseMutex {}
    $mutex|Add-Member ScriptMethod Dispose {}
    $mutex
}
function Read-PrivateJson { @{clientId='fixture';cnpj='fixture'} }
function Write-PrivateJson {}
function Get-CompanyClientCertificate {}
function Invoke-SicoobDdaQuery {
    param($Credentials,$Certificate,$Today,[switch]$AllOpen,[int]$Situacao=1)
    $global:DdaCase.Events.Add("bank:$Situacao")
    if($Situacao -ne 2 -or -not $global:DdaCase.Http){return}
    $failure=[Exception]::new('BANK_QUERY_FAILED')
    $failure.Data['BankHttpStatus']=$global:DdaCase.Http
    if($global:DdaCase.RetryAfter){$failure.Data['BankRetryAfterUtc']=[datetime]::UtcNow.AddHours(4)}
    throw $failure
}
'@
    $path=Join-Path $stage 'collection-retry.json'
    function Run-Sync($Origin,$Http=0,[switch]$LongRetry,[switch]$Partial,[switch]$QueueBlocked){
        $global:DdaCase=@{Http=$Http;RetryAfter=$LongRetry;Partial=[bool]$Partial;QueueBlocked=$QueueBlocked;Events=[Collections.Generic.List[string]]::new()}
        $receipt=& (Join-Path $stage 'Sync-DdaSharePoint.ps1') -RunOrigin $Origin -WaitForLockSeconds 1 3>$null
        if($QueueBlocked -and $LASTEXITCODE -ne 0){Write-Host ($receipt -join [Environment]::NewLine);Write-Host ($global:DdaCase.Events -join ',')}
        return $LASTEXITCODE
    }
    function Make-Due {
        $state=Read-DdaScheduledRetry $path
        $state.notBeforeUtc=[datetime]::UtcNow.AddMinutes(-1).ToString('o')
        $state|ConvertTo-Json|Set-Content -LiteralPath $path
    }
    Check (Run-Sync Scheduled 401) 75 '401 schedules a retry'
    $state=Read-DdaScheduledRetry $path
    Check (([datetimeoffset]$state.notBeforeUtc)-([datetimeoffset]$state.failedUtc)).TotalMinutes 180 'three hours from the last attempt'
    Check ($global:DdaCase.Events -contains 'bank:3') $false 'failed scan stops before reconciliation'
    Check (Run-Sync Scheduled) 76 'calendar invocation is deferred'
    Check $global:DdaCase.Events.Count 0 'no bank call or health notice during cooldown'
    Check (Run-Sync Manual 401) 1 'manual refresh keeps its explicit behavior'
    Check (Read-DdaScheduledRetry $path).incidentId $state.incidentId 'manual failure preserves the schedule'
    Make-Due
    Check (Run-Sync Scheduled 503 -LongRetry) 75 'repeated failure reschedules'
    $second=Read-DdaScheduledRetry $path
    Check $second.incidentId $state.incidentId 'same incident'
    Check $second.firstFailedUtc $state.firstFailedUtc 'preserve the first incident date'
    Check ((([datetimeoffset]$second.notBeforeUtc)-([datetimeoffset]$second.failedUtc)).TotalMinutes -gt 239.9) $true 'longer bank retry deadline'
    Make-Due
    Check (Run-Sync Scheduled -Partial) 75 'partial is not recovery'
    Check ([bool]$global:DdaCase.Recovery) $false 'partial recovery notice'
    Make-Due
    Check (Run-Sync Scheduled -QueueBlocked) 0 'queue failure does not revise synchronization'
    Check (Test-Path $path) $true 'recoverable alert queue retains the incident'
    Check (Run-Sync Scheduled) 0 'complete synchronization'
    Check $global:DdaCase.Recovery.runId $state.incidentId 'stable recovery event identity'
    Check ($global:DdaCase.Events.IndexOf('sharepoint:reconciled') -lt $global:DdaCase.Events.IndexOf('health:Succeeded:RECOVERED_AFTER_FAILURE')) $true 'recovery follows SharePoint'
    Check (Test-Path $path) $false 'recovery clears the incident'
    Check (Run-Sync Scheduled) 0 'ordinary success'
    Check ([bool]$global:DdaCase.Recovery) $false 'no duplicate recovery'
    Write-Output 'PASS three-hour cooldown, repeated failure, complete recovery, idempotent alert, last scheduled attempt'
}finally{
    $env:DDA_PRIVATE_ROOT=$original
    Remove-Variable DdaCase -Scope Global -ErrorAction SilentlyContinue
    Get-ChildItem -LiteralPath $stage -File | Remove-Item -Force
    [IO.Directory]::Delete($stage)
}
