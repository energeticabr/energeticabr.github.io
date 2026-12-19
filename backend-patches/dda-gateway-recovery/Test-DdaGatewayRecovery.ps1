param([Parameter(Mandatory)][string]$CollectorPath)
$ErrorActionPreference = 'Stop'
$env:DDA_PRIVATE_ROOT = $PSScriptRoot
Import-Module (Join-Path $CollectorPath 'DdaMonitor.psm1') -DisableNameChecking -Force
Remove-Item Env:DDA_PRIVATE_ROOT
$credentials = @{clientId='fixture'; accountNumber='1'; cnpj=('1'*14)}
function Check($value, [string]$message) { if (-not $value) { throw $message } }

foreach ($http in @(520,521,522,523,524,525,526,403)) {
    foreach ($mode in @('recovers', 'persists', 'retry_after')) {
        $calls = [Collections.Generic.List[string]]::new()
        $waits = [Collections.Generic.List[int]]::new()
        $received = [Collections.Generic.List[object]]::new()
        $transient = $http -in @(520,521,522,523,524)
        $transport = {
            param($request)
            $calls.Add($request.Method)
            if ($request.Method -eq 'POST') { return @{access_token='fixture'; expires_in=3600} }
            if ($mode -eq 'recovers' -and $calls.Count -eq 3) {
                return [pscustomobject]@{resultado=@([pscustomobject]@{
                    dataVencimentoBoleto='2009-12-16'; codigoTipoSituacaoBoleto=3
                    numeroCpfCnpjPagador=('1'*14); numeroCodigoBarras=('1'*44)
                })}
            }
            $response = [Net.Http.HttpResponseMessage]::new([Enum]::ToObject([Net.HttpStatusCode], $http))
            if ($mode -eq 'retry_after') {
                $response.Headers.RetryAfter = [Net.Http.Headers.RetryConditionHeaderValue]::new([timespan]::FromHours(4))
            }
            throw [Microsoft.PowerShell.Commands.HttpResponseException]::new('fixture', $response)
        }
        $failure = $null
        try {
            Invoke-SicoobDdaQuery -Credentials $credentials -Today ([datetime]'2009-12-16') -AllOpen -Situacao 3 -Transport $transport -Wait {param($seconds) $waits.Add($seconds)} | ForEach-Object {$received.Add($_)}
        } catch { $failure = $_.Exception }
        if ($transient -and $mode -eq 'recovers') {
            Check ($null -eq $failure -and $received.Count -eq 1 -and $calls.Count -eq 3 -and ($waits | Measure-Object -Sum).Sum -eq 15) "HTTP $http did not recover (calls=$($calls.Count), received=$($received.Count), failure=$($failure.Message))"
        } else {
            $expectedAttempts = if ($transient -and $mode -eq 'persists') {4} else {1}
            Check ($failure.Message -eq 'BANK_QUERY_FAILED' -and $received.Count -eq 0) "HTTP $http emitted an incomplete result"
            Check ($failure.Data['BankHttpStatus'] -eq $http -and $failure.Data['BankAttempts'] -eq $expectedAttempts -and $calls.Count -eq ($expectedAttempts + 1)) "HTTP $http attempt count changed"
            Check ($failure.Data['BankQueryStart'] -eq '2009-10-19' -and $failure.Data['BankQueryEnd'] -eq '2009-12-16') "HTTP $http lost window diagnostics"
            if ($transient -and $mode -eq 'retry_after') {
                Check ($failure.Data['BankRetryAfterUtc'] -gt [datetime]::UtcNow.AddHours(3.9) -and $waits.Count -eq 0) "HTTP $http ignored Retry-After"
            }
            if ($transient -and $mode -eq 'persists') {
                Check (($waits | Measure-Object -Sum).Sum -eq 105) "HTTP $http backoff changed"
            }
        }
        Write-Output "PASS HTTP $http $mode"
    }
}
