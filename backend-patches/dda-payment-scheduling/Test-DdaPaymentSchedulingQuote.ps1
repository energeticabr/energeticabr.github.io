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

function Invoke-DdaBankRequest([scriptblock]$Action) { & $Action }
function Invoke-WebRequest($Method, $Uri, $Headers, $Certificate, $TimeoutSec, $MaximumRedirection,
    $SkipHttpErrorCheck, $ContentType, $Body) {
    $script:requests.Add("$Method $($Headers.Authorization)")
    return @{StatusCode=$script:responses.Dequeue()}
}
function Get-ScopeHeaders($Client, $Scope) {
    $script:renewals.Add("$Client $Scope")
    return @{Authorization='Bearer renewed'; client_id=$Client}
}
function Assert-Equal($Actual, $Expected) {
    if (($Actual | ConvertTo-Json -Compress) -cne ($Expected | ConvertTo-Json -Compress)) {
        throw "Expected '$Expected', received '$Actual'."
    }
}

$api = 'https://example.test'
foreach ($case in @(
    @{operation='quote'; method='GET'; paymentClient=$true; responses=@(401,204); expected=204; scope='pagamentos_consulta pagamentos_inclusao'},
    @{operation='quote'; method='GET'; paymentClient=$false; responses=@(401,401); expected=401; scope='pagamentos_consulta'},
    @{operation='quote'; method='GET'; paymentClient=$true; responses=@(404); expected=404},
    @{operation='lookup'; method='GET'; paymentClient=$true; responses=@(401); expected=401},
    @{operation='dispatch'; method='POST'; paymentClient=$true; responses=@(401); expected=401}
)) {
    $Operation = $case.operation
    $usingPaymentClient = $case.paymentClient
    $responses = [Collections.Generic.Queue[int]]::new()
    foreach ($status in $case.responses) { $responses.Enqueue($status) }
    $requests = [Collections.Generic.List[string]]::new()
    $renewals = [Collections.Generic.List[string]]::new()
    $headers = @{Authorization='Bearer original'; client_id='test-client'}
    $response = Invoke-Bank $case.method '/boletos' $headers
    Assert-Equal $response.StatusCode $case.expected
    $expectedRequests = @("$($case.method) Bearer original")
    $expectedRenewals = @()
    if ($case.scope) {
        $expectedRequests += "$($case.method) Bearer renewed"
        $expectedRenewals += "test-client $($case.scope)"
    }
    Assert-Equal ($requests.ToArray() -join '|') ($expectedRequests -join '|')
    Assert-Equal ($renewals.ToArray() -join '|') ($expectedRenewals -join '|')
    Assert-Equal $responses.Count 0
}
Write-Output '5 testes de renovação da consulta DDA passaram.'
