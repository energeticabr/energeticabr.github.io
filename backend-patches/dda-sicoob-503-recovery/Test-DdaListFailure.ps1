param([Parameter(Mandatory)][string]$CollectorPath)
$ErrorActionPreference = 'Stop'
$previousRoot = $env:DDA_PRIVATE_ROOT
$env:DDA_PRIVATE_ROOT = $PSScriptRoot
try {
    Import-Module (Join-Path (Resolve-Path -LiteralPath $CollectorPath) 'DdaMonitor.psm1') -DisableNameChecking -Force
    # The fixture never reads credentials or writes bank progress.
    Remove-Item Env:DDA_PRIVATE_ROOT
    $credentials = @{clientId='fixture'; accountNumber='1'; cnpj=('1'*14)}
    foreach ($failOAuth in @($false, $true)) {
        $transports = [Collections.Generic.List[string]]::new()
        $transport = {
            param($request)
            $transports.Add($request.Method)
            if ($request.Method -eq 'POST' -and -not $failOAuth) {
                return @{access_token='fixture'; expires_in=3600}
            }
            $response = [Net.Http.HttpResponseMessage]::new([Net.HttpStatusCode]::ServiceUnavailable)
            $response.Headers.RetryAfter = [Net.Http.Headers.RetryConditionHeaderValue]::new([timespan]::FromMinutes(11))
            throw [Microsoft.PowerShell.Commands.HttpResponseException]::new('fixture', $response)
        }
        $caught = $null
        try {
            $null = Invoke-SicoobDdaQuery -Credentials $credentials -Today ([datetime]'2009-12-16') -AllOpen -Transport $transport -Wait { throw 'EXCEEDED_IMMEDIATE_RETRY_BUDGET' }
        } catch { $caught = $_.Exception }
        if ($caught.Message -ne 'BANK_QUERY_FAILED' -or $caught.Data['BankHttpStatus'] -ne 503 -or
            [bool]$caught.Data['BankTokenFailure'] -ne $failOAuth -or
            $caught.Data['BankRetryAfterUtc'] -lt [datetime]::UtcNow.AddMinutes(10) -or
            $transports -join ',' -ne $(if ($failOAuth) { 'POST' } else { 'POST,GET' })) {
            throw "503 recovery metadata or request boundary failed (OAuth=$failOAuth)"
        }
        Write-Output "PASS HTTP 503 classified with Retry-After (OAuth=$failOAuth)"
    }
    $requests = [Collections.Generic.List[string]]::new()
    $transport = {
        param($request)
        $requests.Add($request.Method)
        if ($request.Method -eq 'POST') { return @{access_token='fixture'; expires_in=3600} }
        $response = [Net.Http.HttpResponseMessage]::new([Net.HttpStatusCode]::ServiceUnavailable)
        throw [Microsoft.PowerShell.Commands.HttpResponseException]::new('fixture', $response)
    }
    $caught = $null
    try {
        $null = Invoke-SicoobDdaQuery -Credentials $credentials -Today ([datetime]'2009-12-16') -AllOpen -Transport $transport -Wait {}
    } catch { $caught = $_.Exception }
    if ($caught.Data['BankHttpStatus'] -ne 503 -or $caught.Data['BankAttempts'] -ne 4 -or
        $caught.Data.Contains('BankRetryAfterUtc') -or $requests -join ',' -ne 'POST,GET,GET,GET,GET') {
        throw 'HTTP 503 without Retry-After did not exhaust the normal list retries'
    }
    Write-Output 'PASS HTTP 503 without Retry-After exhausts four attempts on the same window'
} finally {
    $env:DDA_PRIVATE_ROOT = $previousRoot
}
