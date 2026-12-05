param([Parameter(Mandatory)][string]$BankHttpPath)

$ErrorActionPreference = 'Stop'
. $BankHttpPath

$certificateBody = '{"mensagens":[{"mensagem":"Seu certificado n\u00E3o est\u00E1 compat\u00EDvel com as pol\u00EDticas de seguran\u00E7a. Caso o erro persista, entre em contato com nossa equipe de suporte e informe o c\u00F3digo abaixo.","codigo":"example-reference"}]}'
$plainBody = '{"mensagens":[{"mensagem":"Acesso negado","codigo":"other"}]}'
$listUri = 'https://api.sicoob.com.br/pagamentos/v3/boletos?numeroConta=1'
$detailUri = 'https://api.sicoob.com.br/pagamentos/v3/boletos/example?numeroConta=1'

function Throw-Bank403([string]$Body) {
    $response = [Net.Http.HttpResponseMessage]::new([Net.HttpStatusCode]::Forbidden)
    $exception = [Microsoft.PowerShell.Commands.HttpResponseException]::new('HTTP 403', $response)
    $record = [Management.Automation.ErrorRecord]::new($exception, 'BankResponse', 'PermissionDenied', $null)
    $record.ErrorDetails = [Management.Automation.ErrorDetails]::new($Body)
    throw $record
}

function Test-Read([string]$Name, [string]$Uri, [string]$Body, [int]$DeniedReads, [int]$ExpectedReads, [int]$ExpectedTokens, [switch]$DenyToken, [switch]$ExpectSuccess) {
    $calls = @{reads=0; tokens=0; authorization=@()}
    $session = @{
        accessToken='existing-token'
        refreshAt=[datetime]::UtcNow.AddMinutes(10)
        tokenRequest=@{Method='POST'}
    }
    if ($DenyToken) { $session.accessToken = $null }

    $errorRecord = $null
    $result = $null
    try {
        $result = Invoke-DdaAuthenticatedBankRequest -Request @{Method='GET';Uri=$Uri;Headers=@{}} -Session $session -Wait {
            throw 'A bank rejection must not enter the transport backoff.'
        } -Transport {
            param($request)
            if ($request.Method -eq 'POST') {
                $calls.tokens++
                if ($DenyToken) { Throw-Bank403 $Body }
                return @{access_token='renewed-token';expires_in=300}
            }
            $calls.reads++
            $calls.authorization += $request.Headers.Authorization
            if ($calls.reads -le $DeniedReads) { Throw-Bank403 $Body }
            return 'bank-response'
        }
    } catch {
        $errorRecord = $_
    }

    if ($ExpectSuccess) {
        if ($errorRecord -or $result -ne 'bank-response' -or $calls.authorization[-1] -ne 'Bearer renewed-token') {
            throw "${Name}: expected the bank's response after one session renewal."
        }
    } elseif ($errorRecord.Exception.Data['BankHttpStatus'] -ne 403 -or $null -ne $result) {
        throw "${Name}: expected an HTTP 403 without a bank snapshot."
    }
    if ($calls.reads -ne $ExpectedReads -or $calls.tokens -ne $ExpectedTokens) {
        throw "${Name}: unexpected bank calls (reads=$($calls.reads), tokens=$($calls.tokens))."
    }
    Write-Output "PASS: $Name"
}

Test-Read 'generic 403 stays rejected' $listUri $plainBody 1 1 0
Test-Read 'HTML 403 stays rejected' $listUri '<html>Access denied</html>' 1 1 0
Test-Read 'detail request stays rejected' $detailUri $certificateBody 1 1 0
Test-Read 'OAuth refusal stays rejected' $listUri $certificateBody 0 0 1 -DenyToken
Test-Read 'existing 0003 case still renews' $listUri '{"mensagens":[{"codigo":"0003"}]}' 1 2 1 -ExpectSuccess
Test-Read 'certificate refusal renews the session once' $listUri $certificateBody 1 2 1 -ExpectSuccess
Test-Read 'second certificate refusal stays rejected' $listUri $certificateBody 2 2 1
