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
    $status = $script:responses.Dequeue()
    if ($status -eq 0) { throw [System.Net.Http.HttpRequestException]::new("Connection reset") }
    return @{StatusCode=$status}
}
function Reset-SchedulingBankSession { $script:bankSession++ }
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
    @{name='dispatch never retries a payment POST'; operation='dispatch'; method='POST'; paymentClient=$true; responses=@(401); expected=401}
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
Write-Output "$($cases.Count + 1) testes de transporte do agendamento DDA passaram."
