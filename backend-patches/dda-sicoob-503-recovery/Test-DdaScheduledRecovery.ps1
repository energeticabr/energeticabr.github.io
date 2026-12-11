param([Parameter(Mandatory)][string]$CollectorPath)
$ErrorActionPreference = 'Stop'
$stage = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
$oldRoot = $env:DDA_PRIVATE_ROOT
$null = New-Item -ItemType Directory -Path $stage

function Start-Sleep([int]$Seconds) {
    if ($global:DdaRecoveryTest.Locked) { throw 'RETRY_HELD_SHARED_LOCK' }
    $global:DdaRecoveryTest.Events.Add("wait:$Seconds")
}

function Assert-Equal($Actual, $Expected, [string]$Message) {
    if ($Actual -ne $Expected) { throw "$Message. Expected $Expected, got $Actual" }
}

try {
    Copy-Item (Join-Path $CollectorPath 'Sync-DdaSharePoint.ps1') $stage
    $env:DDA_PRIVATE_ROOT = $stage
    Set-Content (Join-Path $stage 'sharepoint-target.json') '{}'
    Set-Content (Join-Path $stage 'DdaSharePoint.psm1') 'function Get-DdaPdfLayoutVersion {}'
    Set-Content (Join-Path $stage 'SharePointFlow.ps1') @'
$script:DdaPrivateRoot = $env:DDA_PRIVATE_ROOT
function Connect-DdaFlow {
    $global:DdaRecoveryTest.Events.Add('sharepoint')
    throw 'FIXTURE_STOP_BEFORE_SHAREPOINT'
}
'@
    Set-Content (Join-Path $stage 'DdaFailureAlert.psm1') @'
function New-DdaHealthEvent {
    param($RunId, $Status, $StartedUtc, $Origin, $Stage, $Reason, $Failed, $Diagnostics)
    @{status=$Status}
}
function Publish-DdaHealthEvent($Event) {
    $global:DdaRecoveryTest.Events.Add("health:$($Event.status)")
}
'@
    Set-Content (Join-Path $stage 'DdaMonitor.psm1') @'
function New-DdaFileMutex {
    $mutex = [pscustomobject]@{}
    $mutex | Add-Member ScriptMethod WaitOne {
        if ($global:DdaRecoveryTest.Locked) { throw 'LOCK_ALREADY_HELD' }
        if ($global:DdaRecoveryTest.BusyOnRetry -and $global:DdaRecoveryTest.Events.Contains('wait:300')) { return $false }
        $global:DdaRecoveryTest.Locked = $true
        return $true
    }
    $mutex | Add-Member ScriptMethod ReleaseMutex { $global:DdaRecoveryTest.Locked = $false }
    $mutex | Add-Member ScriptMethod Dispose {}
    return $mutex
}
function Read-PrivateJson { @{clientId='fixture';cnpj='fixture'} }
function Write-PrivateJson {}
function Get-CompanyClientCertificate {}
function Invoke-SicoobDdaQuery {
    param($Credentials, $Certificate, $Today, [switch]$AllOpen, [int]$Situacao=1)
    $fixture = $global:DdaRecoveryTest
    if (-not $fixture.Locked) { throw 'BANK_SCAN_WITHOUT_LOCK' }
    $fixture.Events.Add("bank:$Situacao")
    if ($Situacao -ne 2 -or $fixture.Failures -le 0) { return }
    $fixture.Failures--
    $e = [Exception]::new('BANK_QUERY_FAILED')
    $e.Data['BankHttpStatus'] = $fixture.Http
    $e.Data['BankTokenFailure'] = $fixture.Token
    $e.Data['BankFailureKind'] = 'TRANSIENT_HTTP'
    if ($fixture.RetryAfter) { $e.Data['BankRetryAfterUtc'] = [datetime]::UtcNow.AddSeconds($fixture.RetryAfter) }
    throw $e
}
'@
    $all = 'bank:1,bank:2,bank:3,bank:4,sharepoint'
    $cases = @(
        @{Name='scheduled transient 503'; Failures=2; Http=503; Origin='Scheduled'; Expected="bank:1,bank:2,wait:300,bank:1,bank:2,wait:600,$all"}
        @{Name='scheduled persistent 503'; Failures=3; Http=503; Origin='Scheduled'; Expected='bank:1,bank:2,wait:300,bank:1,bank:2,wait:600,bank:1,bank:2'}
        @{Name='healthy'; Failures=0; Http=503; Origin='Scheduled'; Expected=$all}
        @{Name='manual'; Failures=1; Http=503; Origin='Manual'; Expected='bank:1,bank:2'}
        @{Name='rate limit'; Failures=1; Http=429; Origin='Scheduled'; Expected='bank:1,bank:2'}
        @{Name='OAuth'; Failures=1; Http=503; Origin='Scheduled'; Token=$true; Expected='bank:1,bank:2'}
        @{Name='Retry-After'; Failures=1; Http=503; Origin='Scheduled'; RetryAfter=660; Expected="bank:1,bank:2,wait:660,$all"}
        @{Name='Retry-After exceeds budget'; Failures=1; Http=503; Origin='Scheduled'; RetryAfter=3600; Expected='bank:1,bank:2'}
        @{Name='lock stays busy'; Failures=1; Http=503; Origin='Scheduled'; BusyOnRetry=$true; Expected='bank:1,bank:2,wait:300'}
    )
    foreach ($case in $cases) {
        $global:DdaRecoveryTest = $case + @{Locked=$false;Events=[Collections.Generic.List[string]]::new()}
        $output = @(& (Join-Path $stage 'Sync-DdaSharePoint.ps1') -RunOrigin $case.Origin 3>$null)
        $events = $global:DdaRecoveryTest.Events
        Assert-Equal ($events -join ',') "health:Running,$($case.Expected),health:Failed" $case.Name
        $receipt = $output[-1] | ConvertFrom-Json
        if ($case.Expected.EndsWith('sharepoint')) {
            Assert-Equal $receipt.reason 'FIXTURE_STOP_BEFORE_SHAREPOINT' 'Complete snapshot never reached SharePoint'
        } else {
            Assert-Equal $receipt.httpStatus $case.Http 'Final failure lost the bank diagnostic'
            Assert-Equal $receipt.stage 'bank_status_2' 'Final failure lost the stage'
        }
        Assert-Equal $global:DdaRecoveryTest.Locked $false 'Collector failed to release its lock'
        Write-Output "PASS $($case.Name)"
    }
} finally {
    $env:DDA_PRIVATE_ROOT = $oldRoot
    Remove-Variable -Name DdaRecoveryTest -Scope Global -ErrorAction SilentlyContinue
    Get-ChildItem -LiteralPath $stage -File | Remove-Item -Force
    [IO.Directory]::Delete($stage)
}
