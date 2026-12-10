$ErrorActionPreference = 'Stop'
$tokens = $null
$parseErrors = $null
$path = Join-Path $PSScriptRoot 'Invoke-DdaPaymentScheduling.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors) { throw ($parseErrors | Out-String) }
$invokeBank = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-Bank'
}, $false)
. ([scriptblock]::Create($invokeBank.Extent.Text))

function Invoke-DdaBankRequest([scriptblock]$Action) {
    try { & $Action } catch [System.Net.Http.HttpRequestException] { & $Action }
}
function Invoke-WebRequest($Method, $Uri, $Headers, $WebSession, $TimeoutSec, $MaximumRedirection,
    $SkipHttpErrorCheck, $ContentType, $Body) {
    $script:requests.Add("$Method $($Headers.Authorization)")
    $script:connections.Add($WebSession)
    if ($script:requestTimes) { $script:requestTimes.Add([Diagnostics.Stopwatch]::GetTimestamp()) }
    $status = $script:responses.Dequeue()
    if ($status -eq 0) { throw [System.Net.Http.HttpRequestException]::new("Connection reset") }
    return @{StatusCode=$status; Headers=$script:responseHeaders}
}
function Reset-SchedulingBankSession { $script:bankSession++ }
function Invoke-LimitedBankWebRequest($Options) { Invoke-WebRequest @Options }
function Start-Sleep([int]$Milliseconds) {}
function Get-ScopeHeaders($Client, $Scope) {
    $script:renewals.Add("$Client $Scope")
    return @{Authorization='Bearer renewed-' + $script:renewals.Count; client_id=$Client}
}
function Assert-Equal($Actual, $Expected) {
    if (($Actual | ConvertTo-Json -Compress) -cne ($Expected | ConvertTo-Json -Compress)) {
        throw "Expected '$Expected', received '$Actual'."
    }
}

$api = 'https://example.test'
$cases = @(
    @{name='dispatch reads recover after consecutive 401'; operation='dispatch'; method='GET'; paymentClient=$true; responses=@(401,401,401,200); expected=200; scope='pagamentos_consulta pagamentos_inclusao'; retries=3},
    @{name='lookup only renews its read scope'; operation='lookup'; method='GET'; paymentClient=$true; responses=@(401,200); expected=200; scope='pagamentos_consulta'; retries=1},
    @{name='quote renews the dedicated payment client'; operation='quote'; method='GET'; paymentClient=$true; responses=@(401,204); expected=204; scope='pagamentos_consulta pagamentos_inclusao'; retries=1},
    @{name='quote stops after three renewals'; operation='quote'; method='GET'; paymentClient=$false; responses=@(401,401,401,401); expected=401; scope='pagamentos_consulta'; retries=3},
    @{name='quote stops when the bank rate-limits reads'; operation='quote'; method='GET'; paymentClient=$true; responses=@(429); expected=429},
    @{name='dispatch never retries a payment POST'; operation='dispatch'; method='POST'; paymentClient=$true; responses=@(401); expected=401},
    @{name='cancel never renews and repeats a DELETE'; operation='cancel'; method='DELETE'; paymentClient=$true; responses=@(401); expected=401},
    @{name='cancel lookup renews both required scopes'; operation='cancel'; method='GET'; paymentClient=$true; responses=@(401,200); expected=200; scope='pagamentos_consulta pagamentos_alteracao'; retries=1}
)
foreach ($case in $cases) {
    $Operation = $case.operation
    $usingPaymentClient = $case.paymentClient
    $responses = [Collections.Generic.Queue[int]]::new()
    foreach ($status in $case.responses) { $responses.Enqueue($status) }
    $requests = [Collections.Generic.List[string]]::new()
    $connections = [Collections.Generic.List[int]]::new()
    $renewals = [Collections.Generic.List[string]]::new()
    $script:bankSession = 10
    $headers = @{Authorization='Bearer original'; client_id='test-client'}
    $response = Invoke-Bank $case.method '/boletos' $headers
    Assert-Equal "$($case.name): $($response.StatusCode)" "$($case.name): $($case.expected)"
    $expectedRequests = @("$($case.method) Bearer original")
    $expectedRenewals = @()
    $expectedConnections = @(10)
    for ($attempt = 1; $attempt -le $case.retries; $attempt++) {
        $expectedRequests += "$($case.method) Bearer renewed-$attempt"
        $expectedRenewals += "test-client $($case.scope)"
        $expectedConnections += 10 + $attempt
    }
    Assert-Equal ($requests.ToArray() -join '|') ($expectedRequests -join '|')
    Assert-Equal ($renewals.ToArray() -join '|') ($expectedRenewals -join '|')
    Assert-Equal ($connections.ToArray() -join '|') ($expectedConnections -join '|')
    Assert-Equal $responses.Count 0
}

# The transport helper retries a reset. A payment request can already have reached the bank.
$Operation = 'dispatch'
$headers.Authorization = 'Bearer original'
$requests.Clear()
$renewals.Clear()
$responses.Enqueue(0)
$responses.Enqueue(200)
try {
    Invoke-Bank POST '/boletos' $headers
    throw 'Expected the first transport error to propagate.'
} catch [System.Net.Http.HttpRequestException] {
    Assert-Equal ($requests.ToArray() -join '|') 'POST Bearer original'
    Assert-Equal $renewals.Count 0
    Assert-Equal $responses.Count 1
}
$Operation = 'cancel'
$headers.Authorization = 'Bearer original'
$requests.Clear()
$responses.Clear()
$responses.Enqueue(0)
$responses.Enqueue(200)
try {
    Invoke-Bank DELETE '/boletos/pagamentos/agendamentos/27' $headers @{numeroConta=1234}
    throw 'Expected the first cancellation transport error to propagate.'
} catch [System.Net.Http.HttpRequestException] {
    Assert-Equal ($requests.ToArray() -join '|') 'DELETE Bearer original'
    Assert-Equal $responses.Count 1
}
$receiptFunctions = $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -in 'Get-AmountCents','Get-ReceiptState','Get-BankOrderOutcome'
}, $false)
foreach ($definition in $receiptFunctions) { . ([scriptblock]::Create($definition.Extent.Text)) }

$verifiedRejection = '{"httpCode":"401","httpMessage":"Unauthorized","moreInformation":"Invalid client id or secret."}'
$throttledRejection = '{"httpCode":"429","httpMessage":"Too Many Requests","moreInformation":"Assembly Rate Limit exceeded"}'
$missingReceipt = '{"mensagens":[{"codigo":10275,"mensagem":"Comprovante de pagamento não encontrado."}]}'
$Operation = 'dispatch'
$detail = Get-BankOrderOutcome @{StatusCode=422; Content='{"mensagens":[{"codigo":"0001","mensagem":"Motivo detalhado do banco"}]}'; Headers=@{}}
Assert-Equal $detail.errorDetails[0] 'Motivo detalhado do banco'
$outcomes = @(
    @{operation='cancel'; code=204; expected='pending'},
    @{operation='cancel'; code=409; expected='pending'},
    @{operation='cancel'; code=202; expected='pending'},
    @{operation='cancel'; code=403; expected='cancel_scope_unavailable'},
    @{operation='cancel'; code=500; expected='pending'},
    @{operation='dispatch'; code=204; expected='scheduled'; acknowledged=$true},
    @{operation='dispatch'; code=202; expected='approval'},
    @{operation='dispatch'; code=401; content=$verifiedRejection; expected='not_sent'},
    @{operation='dispatch'; code=401; content='{"error":"unexpected"}'; expected='pending'},
    @{operation='dispatch'; code=429; content=$throttledRejection; expected='not_sent'},
    @{operation='dispatch'; code=429; content='{"error":"unexpected"}'; expected='pending'},
    @{operation='lookup'; code=429; content=$throttledRejection; expected='pending'},
    @{operation='lookup'; code=400; content=$missingReceipt; expected='pending'; codes='10275'},
    @{operation='lookup'; code=204; expected='pending'},
    @{operation='lookup'; code=401; content=$verifiedRejection; expected='pending'}
)
foreach ($case in $outcomes) {
    $Operation = $case.operation
    $result = Get-BankOrderOutcome @{
        StatusCode=$case.code; Content=$case.content; Headers=@{'X-Global-Transaction-ID'='abcdef0123456789'}
    }
    Assert-Equal "$($case.operation) $($case.code): $($result.status)" "$($case.operation) $($case.code): $($case.expected)"
    Assert-Equal ([bool]$result.bankAcknowledged) ([bool]$case.acknowledged)
    Assert-Equal $result.httpStatus $case.code
    Assert-Equal $result.traceId 'abcdef0123456789'
    Assert-Equal (@($result.errorCodes) -join ',') ([string]$case.codes)
}

Remove-Item -LiteralPath Function:Start-Sleep
$limiterFunctions = $ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -in 'Invoke-LimitedBankWebRequest','Test-FutureSchedulingDate'
}, $false)
foreach ($definition in $limiterFunctions) { . ([scriptblock]::Create($definition.Extent.Text)) }
$paymentRatePath = [IO.Path]::GetTempFileName()
try {
    $script:requestTimes = [Collections.Generic.List[long]]::new()
    $script:requestTimes.Add([Diagnostics.Stopwatch]::GetTimestamp())
    $responses.Clear()
    $responses.Enqueue(200)
    $responses.Enqueue(429)
    $script:responseHeaders = @{'Retry-After'='60'}
    $options = @{Method='GET'; Uri=$api; Headers=$headers; WebSession=10}
    Invoke-LimitedBankWebRequest $options | Out-Null
    Invoke-LimitedBankWebRequest $options | Out-Null
    $spacing = ($script:requestTimes[2] - $script:requestTimes[1]) / [Diagnostics.Stopwatch]::Frequency
    Assert-Equal ($spacing -ge 0.55) $true
    $options.Method = 'POST'
    $script:dispatchStarted = $false
    try {
        Invoke-LimitedBankWebRequest $options | Out-Null
        throw 'Expected the bank cooldown to block the request.'
    } catch {
        Assert-Equal $_.Exception.Message 'DDA_RATE_LIMITED'
    }
    Assert-Equal $script:dispatchStarted $false
    Assert-Equal $script:requestTimes.Count 3
    [IO.File]::WriteAllBytes($paymentRatePath, [byte[]]@())
    $today = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTimeOffset]::UtcNow, 'America/Sao_Paulo').ToString('yyyy-MM-dd')
    try {
        Invoke-LimitedBankWebRequest $options $today | Out-Null
        throw 'Expected the payment transport to reject today.'
    } catch {
        Assert-Equal $_.Exception.Message 'DDA_DATE_NOT_FUTURE'
    }
    Assert-Equal $script:dispatchStarted $false
    Assert-Equal $script:requestTimes.Count 3
} finally {
    Remove-Item -LiteralPath $paymentRatePath
}
Write-Output "$($cases.Count + 3 + $outcomes.Count) testes de transporte e resposta do agendamento DDA passaram."

$invokeScheduling = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-SchedulingOperation'
}, $false)
. ([scriptblock]::Create($invokeScheduling.Extent.Text))

function Read-PrivateJson($Path) {
    if ($Path -like '*sharepoint-bank-credentials.dpapi') {
        return @{clientId='dda-reader'; cnpj='01234567000123'; accountNumber='1234'}
    }
    return @{clientId='revoked-client'; cnpj='01234567000123'; accountNumber='1234'; cooperative='123'; apiVersion='v4'}
}
function Get-CompanyClientCertificate($Cnpj) { [IO.MemoryStream]::new() }
function Get-ScopeHeaders($Client, $Scope) {
    $script:requestedScopes.Add("$Client $Scope")
    if ($Client -eq 'dda-reader' -and $Scope -eq 'pagamentos_consulta') {
        return @{client_id=$Client}
    }
}
function Invoke-Bank($Method, $Path, $Headers) {
    $script:lookupRequests.Add("$Method $api$Path $($Headers.client_id)")
    $receipt = @{
        numeroLinhaDigitavel='1' * 47; dataPagamento='2026-12-31'; valorPagamento=100
        situacaoPagamento='Agendado'; idPagamento=27
    }
    return @{StatusCode=200; Content=(@{resultado=$receipt} | ConvertTo-Json -Compress); Headers=@{}}
}

$env:DDA_PRIVATE_ROOT = [IO.Path]::GetTempPath()
$requestedScopes = [Collections.Generic.List[string]]::new()
$lookupRequests = [Collections.Generic.List[string]]::new()
$configurationHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(
    [Text.Encoding]::UTF8.GetBytes('revoked-client|1234|123|v4')))
$lookupOrder = @{
    barcode='1' * 44; company='01234567000123'; date='2026-12-31'; due='2026-12-31'
    configuration=$configurationHash; orderKey='00000000-0000-0000-0000-000000000027'; paymentId=27
    amountCents=10000
}
try {
    $result = Invoke-SchedulingOperation lookup $lookupOrder
    Assert-Equal ($lookupRequests -join '|') 'GET https://api.sicoob.com.br/pagamentos/v4/boletos/pagamentos/27/comprovantes?numeroConta=1234 dda-reader'
    Assert-Equal ($requestedScopes -join '|') 'revoked-client pagamentos_consulta|dda-reader pagamentos_consulta'
    Assert-Equal $result.status 'scheduled'
    Assert-Equal $result.paymentId 27

    $lookupRequests.Clear()
    $requestedScopes.Clear()
    $lookupOrder.Remove('paymentId')
    $null = Invoke-SchedulingOperation lookup $lookupOrder
    Assert-Equal ($lookupRequests -join '|') 'GET https://api.sicoob.com.br/pagamentos/v4/boletos/pagamentos/123-1234-00000000-0000-0000-0000-000000000027/idempotency/comprovantes dda-reader'

    $lookupRequests.Clear()
    $lookupOrder.configuration = 'unexpected'
    $null = Invoke-SchedulingOperation lookup $lookupOrder
    Assert-Equal $lookupRequests.Count 0
    $lookupOrder.configuration = $configurationHash

    $requestedScopes.Clear()
    Assert-Equal (Invoke-SchedulingOperation dispatch $lookupOrder).status 'not_sent'
    Assert-Equal (Invoke-SchedulingOperation cancel $lookupOrder).status 'cancel_scope_unavailable'
    Assert-Equal ($requestedScopes -join '|') 'revoked-client pagamentos_consulta pagamentos_inclusao|revoked-client pagamentos_consulta pagamentos_alteracao'
    Assert-Equal $lookupRequests.Count 0
} finally {
    if ($script:certificate) { $script:certificate.Dispose() }
}
Write-Output 'Consulta de ordens antigas validada com a credencial DDA somente leitura.'
