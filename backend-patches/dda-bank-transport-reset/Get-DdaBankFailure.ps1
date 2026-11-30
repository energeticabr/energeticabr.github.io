function Get-DdaBankFailure($Exception) {
    $http = 0
    if ($Exception.Response) { $http = [int]$Exception.Response.StatusCode }
    $tlsHandshake = $false
    $tlsAuthentication = $false
    $connectionReset = $false
    $network = $false
    for ($current = $Exception; $null -ne $current; $current = $current.InnerException) {
        if ($current -is [Security.Authentication.AuthenticationException]) { $tlsAuthentication = $true }
        if ([string]$current.HttpRequestError -eq 'SecureConnectionError') { $tlsHandshake = $true }
        if ($current -is [Net.Sockets.SocketException] -and $current.SocketErrorCode -eq [Net.Sockets.SocketError]::ConnectionReset) {
            $connectionReset = $true
        }
        if ($current -is [TimeoutException] -or $current -is [Threading.Tasks.TaskCanceledException] -or $current -is [Net.Http.HttpRequestException]) {
            $network = $true
        }
        if ($current -is [Net.WebException] -and [string]$current.Status -in @('Timeout','ConnectFailure','ConnectionClosed','NameResolutionFailure','ReceiveFailure','SendFailure','PipelineFailure')) {
            $network = $true
        }
    }
    # A TCP reset can interrupt the TLS handshake before certificate validation.
    $kind = if ($tlsAuthentication -or ($tlsHandshake -and -not $connectionReset)) { 'TLS_FAILURE' }
        elseif ($http -in @(408,429,500,502,503,504)) { 'TRANSIENT_HTTP' }
        elseif ($http) { 'HTTP_REJECTED' }
        elseif ($network -or $connectionReset) { 'TRANSIENT_NETWORK' }
        else { 'UNCLASSIFIED' }
    @{http = $http; kind = $kind; retry = ($kind -in @('TRANSIENT_HTTP','TRANSIENT_NETWORK'))}
}
