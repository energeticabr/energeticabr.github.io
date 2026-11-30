param([Parameter(Mandatory)][string]$BankHttpPath)

$ErrorActionPreference = 'Stop'
. $BankHttpPath

$socketReset = [Net.Sockets.SocketException]::new([int][Net.Sockets.SocketError]::ConnectionReset)
$transportError = [IO.IOException]::new('Unable to write data to the transport connection.', $socketReset)
$resetDuringTls = [Net.Http.HttpRequestException]::new(
    [Net.Http.HttpRequestError]::SecureConnectionError, 'TLS handshake interrupted.', $transportError, $null)
$attempts = [Collections.Generic.List[int]]::new()
$waits = [Collections.Generic.List[int]]::new()

$result = Invoke-DdaBankRequest -Wait {param($seconds) $waits.Add($seconds)} -Action {
    $attempts.Add(1)
    if ($attempts.Count -eq 1) { throw $resetDuringTls }
    'bank response'
}
if ($result -ne 'bank response' -or $attempts.Count -ne 2 -or ($waits | Measure-Object -Sum).Sum -ne 15) {
    throw 'A TLS-stage connection reset must retry and return the next bank response.'
}

$attempts.Clear()
$waits.Clear()
try {
    Invoke-DdaBankRequest -Wait {param($seconds) $waits.Add($seconds)} -Action {
        $attempts.Add(1)
        throw $resetDuringTls
    }
    throw 'The bank read incorrectly succeeded after persistent resets.'
} catch {
    if ($_.Exception.Data['BankFailureKind'] -ne 'TRANSIENT_NETWORK' -or
        $_.Exception.Data['BankAttempts'] -ne 4 -or $attempts.Count -ne 4 -or
        ($waits | Measure-Object -Sum).Sum -ne 105) { throw }
}

$certificateError = [Security.Authentication.AuthenticationException]::new('Certificate chain rejected.')
$authenticationErrorWithReset = [Security.Authentication.AuthenticationException]::new('TLS authentication failed.', $socketReset)
$tlsFailures = @(
    [Net.Http.HttpRequestException]::new([Net.Http.HttpRequestError]::SecureConnectionError, 'TLS failed.', $certificateError, $null)
    [Net.Http.HttpRequestException]::new([Net.Http.HttpRequestError]::SecureConnectionError, 'TLS failed.', $authenticationErrorWithReset, $null)
    [Net.Http.HttpRequestException]::new([Net.Http.HttpRequestError]::SecureConnectionError, 'TLS failed.', $null, $null)
)
foreach ($tlsFailure in $tlsFailures) {
    $attempts.Clear()
    try {
        Invoke-DdaBankRequest -Wait {throw 'TLS failures must not back off or retry.'} -Action {
            $attempts.Add(1)
            throw $tlsFailure
        }
        throw 'The bank read incorrectly succeeded after a TLS failure.'
    } catch {
        if ($_.Exception.Data['BankFailureKind'] -ne 'TLS_FAILURE' -or
            $_.Exception.Data['BankAttempts'] -ne 1 -or $attempts.Count -ne 1) { throw }
    }
}

'PASS: connection reset recovered, persistent resets bounded, and TLS failures fail closed.'
