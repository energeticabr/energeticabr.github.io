param([Parameter(Mandatory)][string]$CollectorPath)
$ErrorActionPreference = 'Stop'
$stage = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
$originalRoot = $env:DDA_PRIVATE_ROOT
$originalDefer = $env:DDA_DEFER_LIST_503
$null = New-Item -ItemType Directory -Path $stage

function Assert-Equal($Actual, $Expected, [string]$Case) {
    if ($Actual -ne $Expected) { throw "$Case. Expected $Expected, got $Actual" }
}
function Start-Sleep { throw 'Unexpected in-process delay' }

try {
    $env:DDA_PRIVATE_ROOT = $stage
    Import-Module (Join-Path $CollectorPath 'DdaMonitor.psm1') -Force -DisableNameChecking
    Remove-Item Env:DDA_PRIVATE_ROOT -ErrorAction SilentlyContinue
    foreach ($scenario in @('scheduled','manual','oauth')) {
        $env:DDA_DEFER_LIST_503 = if ($scenario -eq 'manual') { '0' } else { '1' }
        $calls = [Collections.Generic.List[string]]::new()
        $auth = @{
            tokenRequest=@{Method='POST'}
            refreshAt=[datetime]::MinValue
        }
        $transport = {
            param($request)
            $calls.Add($request.Method)
            if ($request.Method -eq 'POST' -and $scenario -ne 'oauth') {
                return @{access_token='fixture';expires_in=3600}
            }
            $response = [Net.Http.HttpResponseMessage]::new([Net.HttpStatusCode]::ServiceUnavailable)
            throw [Microsoft.PowerShell.Commands.HttpResponseException]::new('fixture', $response)
        }
        $request = @{Method='GET';Uri='https://api.sicoob.com.br/pagamentos/v3/boletos?fixture=1';Headers=@{}}
        $failure = $null
        try { Invoke-DdaAuthenticatedBankRequest -Request $request -Session $auth -Transport $transport -Wait {} } catch { $failure=$_.Exception }
        $expected = switch ($scenario) {
            scheduled { 'POST,GET' }
            manual { 'POST,GET,GET,GET,GET' }
            oauth { 'POST,POST,POST,POST' }
        }
        Assert-Equal ($calls -join ',') $expected $scenario
        Assert-Equal $failure.Data['BankHttpStatus'] 503 $scenario
        Write-Output "PASS HTTP boundary $scenario"
    }
    Remove-Module DdaMonitor

    Copy-Item (Join-Path $CollectorPath 'Sync-DdaSharePoint.ps1') $stage
    $env:DDA_PRIVATE_ROOT = $stage
    Set-Content (Join-Path $stage 'sharepoint-target.json') '{}'
    Set-Content (Join-Path $stage 'DdaSharePoint.psm1') 'function Get-DdaPdfLayoutVersion {}'
    Set-Content (Join-Path $stage 'SharePointFlow.ps1') @'
$script:DdaPrivateRoot=$env:DDA_PRIVATE_ROOT
function Connect-DdaFlow { throw 'FIXTURE_STOP_BEFORE_SHAREPOINT' }
'@
    Set-Content (Join-Path $stage 'DdaFailureAlert.psm1') @'
function New-DdaHealthEvent {
    param($RunId,$Status,$StartedUtc,$Origin,$Stage,$Reason,$Failed,$Diagnostics)
    @{status=$Status}
}
function Publish-DdaHealthEvent($Event) {$global:DdaCase.Events.Add("health:$($Event.status)")}
'@
    Set-Content (Join-Path $stage 'DdaMonitor.psm1') @'
function New-DdaFileMutex {
    $mutex=[pscustomobject]@{}
    $mutex|Add-Member ScriptMethod WaitOne { $true }
    $mutex|Add-Member ScriptMethod ReleaseMutex {}
    $mutex|Add-Member ScriptMethod Dispose {}
    $mutex
}
function Read-PrivateJson([string]$Path) {
    if($Path.EndsWith('bank-list-retry.dpapi')){return $global:DdaCase.Pending}
    return @{clientId='fixture';cnpj='fixture'}
}
function Write-PrivateJson([string]$Path,[hashtable]$Data) {
    if($Path.EndsWith('bank-list-retry.dpapi')){$global:DdaCase.NewPending=$Data}
}
function Get-CompanyClientCertificate {}
function Invoke-SicoobDdaQuery {
    param($Credentials,$Certificate,$Today,[switch]$AllOpen,[int]$Situacao=1)
    $global:DdaCase.Events.Add("bank:$Situacao")
    if($Situacao -ne 2 -or -not $global:DdaCase.Http){return}
    $failure=[Exception]::new('BANK_QUERY_FAILED')
    $failure.Data['BankHttpStatus']=$global:DdaCase.Http
    $failure.Data['BankTokenFailure']=$global:DdaCase.Token
    if($global:DdaCase.RetryAfter){$failure.Data['BankRetryAfterUtc']=[datetime]::UtcNow.AddMinutes($global:DdaCase.RetryAfter)}
    throw $failure
}
'@
    $base='health:Running,bank:1,bank:2'
    $cases=@(
        @{Name='one hour'; Origin='Scheduled'; Http=503; WaitMinutes=60; Exit=75; Events="$base,health:Failed"}
        @{Name='longer Retry-After'; Origin='Scheduled'; Http=503; RetryAfter=90; WaitMinutes=90; Exit=75; Events="$base,health:Failed"}
        @{Name='OAuth unchanged'; Origin='Scheduled'; Http=503; Token=$true; Exit=1; Events="$base,health:Failed"}
        @{Name='other HTTP error unchanged'; Origin='Scheduled'; Http=429; Exit=1; Events="$base,health:Failed"}
        @{Name='manual unchanged'; Origin='Manual'; Http=503; Exit=1; Events="$base,health:Failed"}
        @{Name='scheduled call before deadline'; Origin='Scheduled'; Pending=@{notBeforeUtc=[datetime]::UtcNow.AddMinutes(55).ToString('o')}; Exit=75; Events=''}
        @{Name='scheduled call after deadline'; Origin='Scheduled'; Pending=@{notBeforeUtc=[datetime]::UtcNow.AddMinutes(-1).ToString('o')}; Exit=1; Events="$base,bank:3,bank:4,health:Failed"; ReachesSharePoint=$true}
    )
    foreach($case in $cases){
        $global:DdaCase=$case.Clone()
        $global:DdaCase.Events=[Collections.Generic.List[string]]::new()
        $started=[datetime]::UtcNow
        $receipt=@(& (Join-Path $stage 'Sync-DdaSharePoint.ps1') -RunOrigin $case.Origin -WaitForLockSeconds 1 3>$null)
        Assert-Equal $LASTEXITCODE $case.Exit $case.Name
        Assert-Equal ($global:DdaCase.Events -join ',') $case.Events $case.Name
        if($case.WaitMinutes){
            $retryAt=([datetimeoffset]$global:DdaCase.NewPending.notBeforeUtc).UtcDateTime
            if($retryAt -lt $started.AddMinutes($case.WaitMinutes) -or $retryAt -gt [datetime]::UtcNow.AddMinutes($case.WaitMinutes)){
                throw "Wrong retry deadline for $($case.Name)"
            }
        } else {
            Assert-Equal ([bool]$global:DdaCase.NewPending) $false $case.Name
        }
        if($case.ReachesSharePoint){
            Assert-Equal (($receipt[-1]|ConvertFrom-Json).reason) 'FIXTURE_STOP_BEFORE_SHAREPOINT' $case.Name
        }
        Write-Output "PASS scheduler $($case.Name)"
    }
} finally {
    $env:DDA_PRIVATE_ROOT=$originalRoot
    $env:DDA_DEFER_LIST_503=$originalDefer
    Remove-Variable -Name DdaCase -Scope Global -ErrorAction SilentlyContinue
    Get-ChildItem -LiteralPath $stage -File | Remove-Item -Force
    [IO.Directory]::Delete($stage)
}
