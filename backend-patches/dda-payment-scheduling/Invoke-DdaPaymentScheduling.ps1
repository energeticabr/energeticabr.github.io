[CmdletBinding()]
param(
    [Parameter(Mandatory, Position=0)][ValidateSet('quote','dispatch','lookup','cancel')][string]$Operation,
    [switch]$KeepSession
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:POWERSHELL_TELEMETRY_OPTOUT = '1'
$env:DDA_PRIVATE_ROOT = '/var/lib/energetica-whatsapp/dda-collector'
$collector = '/opt/energetica-whatsapp/dda-collector'
$tokenUrl = 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token'
$certificate = $null
$bankSession = $null
$quotedHeaders = $null
$quotedConfiguration = $null
$dispatchStarted = $false
$paymentRatePath = '/var/lib/energetica-whatsapp/dda-payment-scheduling/bank-rate.bin'

function Get-ScopeHeaders($Client, [string]$Scope) {
    $response = Invoke-DdaBankRequest {
        Invoke-WebRequest -Method Post -Uri $tokenUrl -Certificate $certificate -TimeoutSec 8 -MaximumRedirection 0 `
            -ContentType 'application/x-www-form-urlencoded' -SkipHttpErrorCheck `
            -Body @{grant_type='client_credentials'; client_id=$Client; scope=$Scope}
    }
    if ($response.StatusCode -ne 200) { return }
    $token = $response.Content | ConvertFrom-Json -AsHashtable
    if (-not $token.access_token -or -not $token.scope -or
        @($Scope.Split(' ') | Where-Object { $_ -cnotin $token.scope.Split(' ') }).Count) { return }
    return @{Authorization='Bearer ' + $token.access_token; client_id=$Client; Accept='application/json'}
}

function Reset-SchedulingBankSession {
    if ($script:bankSession) { $script:bankSession.Dispose() }
    $script:bankSession = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
    $script:bankSession.Certificates = [Security.Cryptography.X509Certificates.X509CertificateCollection]::new()
    [void]$script:bankSession.Certificates.Add($script:certificate)
}

function Write-DispatchMarker([string]$Marker) {
    $stream = if ($KeepSession) { [Console]::Out } else { [Console]::Error }
    $stream.WriteLine($Marker)
    $stream.Flush()
}

function Test-FutureSchedulingDate([string]$Date) {
    $today = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTimeOffset]::UtcNow, 'America/Sao_Paulo').ToString('yyyy-MM-dd')
    return $Date -cmatch '^\d{4}-\d{2}-\d{2}$' -and [string]::CompareOrdinal($Date, $today) -gt 0
}

function Invoke-LimitedBankWebRequest([hashtable]$Options, [string]$PaymentDate) {
    # Cobrança Bancária Pagamentos allows two requests per second across its operations.
    $wait = [Diagnostics.Stopwatch]::StartNew()
    $lock = $null
    while (-not $lock) {
        try {
            $lock = [IO.File]::Open($paymentRatePath, 'OpenOrCreate', 'ReadWrite', 'None')
        } catch [IO.IOException] {
            if ($wait.ElapsedMilliseconds -ge 10000) { throw 'DDA_RATE_LIMITED' }
            Start-Sleep -Milliseconds 100
        }
    }
    try {
        $bytes = [byte[]]::new(8)
        if ($lock.Read($bytes, 0, $bytes.Length) -eq $bytes.Length) {
            $remaining = [BitConverter]::ToInt64($bytes) - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
            if ($remaining -gt (10000 - $wait.ElapsedMilliseconds)) { throw 'DDA_RATE_LIMITED' }
            if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int]$remaining) }
        }
        $reservedUntil = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 600
        $lock.Position = 0
        $lock.Write([BitConverter]::GetBytes([long]$reservedUntil), 0, 8)
        $lock.Flush()
        $response = $null
        try {
            if ($Options.Method -eq 'POST') {
                if (-not (Test-FutureSchedulingDate $PaymentDate)) { throw 'DDA_DATE_NOT_FUTURE' }
                $script:dispatchStarted = $true
                Write-DispatchMarker 'DDA_DISPATCH_STARTED_V1'
            }
            if ($Options.Method -eq 'DELETE') {
                $script:dispatchStarted = $true
                Write-DispatchMarker 'DDA_DISPATCH_STARTED_V1'
            }
            $response = Invoke-WebRequest @Options
            return $response
        } finally {
            $finished = [DateTimeOffset]::UtcNow
            $next = $finished.ToUnixTimeMilliseconds() + 600
            [System.Net.Http.Headers.RetryConditionHeaderValue]$retryAfter = $null
            if ($response.StatusCode -eq 429 -and $response.Headers -and
                [System.Net.Http.Headers.RetryConditionHeaderValue]::TryParse(
                    [string](@($response.Headers['Retry-After']) -join ''), [ref]$retryAfter)) {
                $retryAt = if ($null -ne $retryAfter.Delta) { $finished.Add($retryAfter.Delta) } else { $retryAfter.Date }
                $next = [Math]::Max($next, $retryAt.ToUnixTimeMilliseconds())
            }
            $lock.Position = 0
            $lock.Write([BitConverter]::GetBytes([long]$next), 0, 8)
            $lock.Flush()
        }
    } finally {
        $lock.Dispose()
    }
}

function Invoke-Bank([string]$Method, [string]$Path, [hashtable]$Headers, [hashtable]$Payment) {
    $options = @{Method=$Method; Uri=$api + $Path; Headers=$Headers; WebSession=$script:bankSession;
        TimeoutSec=8; MaximumRedirection=0; SkipHttpErrorCheck=$true}
    if ($Payment) {
        $options.ContentType = 'application/json'
        $options.Body = $Payment | ConvertTo-Json -Depth 5 -Compress
    }
    # A connection failure after submission leaves the result uncertain.
    if ($Method -in 'POST','DELETE') { return Invoke-LimitedBankWebRequest $options $Payment.date }
    $response = Invoke-DdaBankRequest { Invoke-LimitedBankWebRequest $options }
    # Renew credentials for reads only. Financial mutations must be sent at most once.
    for ($attempt = 1; $Method -eq 'GET' -and $response.StatusCode -eq 401 -and $attempt -le 3; $attempt++) {
        $scope = if ($Operation -eq 'cancel') {
            'pagamentos_consulta pagamentos_alteracao'
        } elseif ($usingPaymentClient -and $Operation -ne 'lookup') {
            'pagamentos_consulta pagamentos_inclusao'
        } else { 'pagamentos_consulta' }
        Start-Sleep -Milliseconds (400 * $attempt)
        $renewed = Get-ScopeHeaders $Headers.client_id $scope
        if (-not $renewed) { break }
        Reset-SchedulingBankSession
        $options.WebSession = $script:bankSession
        $Headers.Authorization = $renewed.Authorization
        $response = Invoke-DdaBankRequest { Invoke-LimitedBankWebRequest $options }
    }
    return $response
}

function Get-BankRows($Response) {
    if ($Response.StatusCode -eq 204) { return }
    if ($Response.StatusCode -eq 429) { throw 'DDA_RATE_LIMITED' }
    if ($Response.StatusCode -ne 200) { throw 'DDA_READ_FAILED' }
    $result = $Response.Content | ConvertFrom-Json -AsHashtable -NoEnumerate
    if ($result -is [System.Collections.IDictionary]) {
        if ($result.hasMore -or $result.nextLink -or $result.'@odata.nextLink') { throw 'DDA_INCOMPLETE' }
        $result = $result.resultado
    }
    if ($null -eq $result -or $result -isnot [array]) { throw 'DDA_INVALID_RESULT' }
    return $result
}

function Get-PendingBankOrder {
    $due = [string]$inputData.due
    $response = Invoke-Bank GET "/boletos?numeroConta=$account&dataInicial=$due&dataFinal=$due&situacao=2&tipoData=1" $headers
    return @(Get-BankRows $response | Where-Object { $_.numeroCodigoBarras -ceq $barcode }).Count -gt 0
}

function Get-AmountCents($Value) {
    if ($null -eq $Value) { throw 'DDA_INVALID_AMOUNT' }
    $amount = [decimal]::Parse([string]$Value, [Globalization.CultureInfo]::InvariantCulture)
    if ($amount -lt 0 -or $amount -gt 999999999999.99 -or [math]::Round($amount, 2) -ne $amount) { throw 'DDA_INVALID_AMOUNT' }
    return [long]($amount * 100)
}

function Get-BankBoletoQuote {
    $response = Invoke-Bank GET "/boletos/${barcode}?numeroConta=$account&dataPagamento=$($inputData.date)" $headers
    if ($response.StatusCode -eq 429) { throw 'DDA_RATE_LIMITED' }
    if ($response.StatusCode -in 400,404,406) { return }
    if ($response.StatusCode -ne 200) { throw 'DDA_QUOTE_FAILED' }
    $bank = ($response.Content | ConvertFrom-Json -AsHashtable).resultado
    $name = $bank.nomeRazaoSocialBeneficiarioFinal
    $document = $bank.numeroCpfCnpjBeneficiarioFinal
    if ([string]::IsNullOrWhiteSpace($name)) {
        $name = $bank.nomeRazaoSocialBeneficiario
        $document = $bank.numeroCpfCnpjBeneficiario
    }
    if ($bank.bloquearPagamento -ne $false -or $bank.consultaEmContingencia -ne $false -or
        [string]$bank.codigoSituacaoBoletoPagamento -ne '12' -or $bank.codigoBarras -cne $barcode -or
        $bank.dataVencimentoBoleto -cne $inputData.due -or $bank.dataPagamento -cne $inputData.date -or
        $bank.numeroCpfCnpjPagador -cne $company.cnpj -or [string]::IsNullOrWhiteSpace($name) -or
        [string]::IsNullOrWhiteSpace($bank.nomeRazaoSocialPagador) -or [string]::IsNullOrWhiteSpace($bank.identificadorConsulta)) { return }
    return @{amountCents=(Get-AmountCents $bank.valorPagamento); beneficiary=$name; bankQuote=@{
        identificadorConsulta=$bank.identificadorConsulta; valorBoleto=[decimal]$bank.valorBoleto;
        valorDescontoAbatimento=[decimal]$bank.valorAbatimentoDesconto; valorMultaMora=[decimal]$bank.valorMultaMora;
        nomePortador=$bank.nomeRazaoSocialPagador; beneficiary=$name; beneficiaryDocument=[string]$document}}
}

function Get-ReceiptState($Response) {
    if ($Response.StatusCode -eq 202 -and $Operation -eq 'dispatch') { return @{status='approval'} }
    if ($Response.StatusCode -ne 200) { return @{status='pending'} }
    $result = ($Response.Content | ConvertFrom-Json -AsHashtable).resultado
    $line = ([string]$result.numeroLinhaDigitavel) -replace '[ .-]', ''
    if ($line -notmatch '^[0-9]{47}$') { return @{status='pending'} }
    $receiptCode = $line.Substring(0,4) + $line.Substring(32,15) + $line.Substring(4,5) + $line.Substring(10,10) + $line.Substring(21,10)
    if ($receiptCode -cne $barcode) { return @{status='pending'} }
    if ($result.dataPagamento -cne $inputData.date -or (Get-AmountCents $result.valorPagamento) -ne $inputData.amountCents -or
        [string]$result.idPagamento -notmatch '^[1-9][0-9]{0,17}$') { return @{status='pending'} }
    switch ($result.situacaoPagamento) {
        'Agendado' { return @{status='scheduled'; paymentId=[long]$result.idPagamento} }
        'Efetivado' { return @{status='effective'; paymentId=[long]$result.idPagamento} }
        'Rejeitado' { return @{status='rejected'; paymentId=[long]$result.idPagamento} }
        'Cancelado' { return @{status='cancelled'; paymentId=[long]$result.idPagamento} }
        default { return @{status='pending'} }
    }
}

function Get-BankOrderOutcome($Response) {
    $httpStatus = [int]$Response.StatusCode
    $body = $null
    if ($httpStatus -ge 400 -and $Response.Content) {
        try { $body = $Response.Content | ConvertFrom-Json -AsHashtable } catch {}
    }
    if ($Operation -eq 'cancel') {
        $result = if ($httpStatus -in 401,403) {
            @{status='cancel_scope_unavailable'}
        } elseif ($httpStatus -eq 429 -and [string]$body.httpCode -ceq '429' -and
            $body.moreInformation -ceq 'Assembly Rate Limit exceeded') {
            @{status='cancel_not_sent'}
        } else { @{status='pending'} }
    } elseif ($Operation -eq 'dispatch' -and $httpStatus -eq 204) {
        # Sicoob confirms successful processing without a receipt body.
        $result = @{status='scheduled'; bankAcknowledged=$true}
    } elseif ($Operation -eq 'dispatch' -and $httpStatus -eq 401 -and
        [string]$body.httpCode -ceq '401' -and $body.moreInformation -ceq 'Invalid client id or secret.') {
        $result = @{status='not_sent'}
    } elseif ($Operation -eq 'dispatch' -and $httpStatus -eq 429 -and
        [string]$body.httpCode -ceq '429' -and $body.moreInformation -ceq 'Assembly Rate Limit exceeded') {
        $result = @{status='not_sent'}
    } else {
        try { $result = Get-ReceiptState $Response } catch { $result = @{status='pending'} }
    }
    $result.httpStatus = $httpStatus
    $result.errorCodes = @($body.mensagens | ForEach-Object { [string]$_.codigo } |
        Where-Object { $_ -match '^[0-9]{1,6}$' } | Select-Object -First 8)
    $result.errorDetails = @($body.mensagens | ForEach-Object { $_.mensagem } |
        Where-Object { $_ -is [string] -and -not [string]::IsNullOrWhiteSpace($_) } |
        Select-Object -First 8 | ForEach-Object { $_.Substring(0, [Math]::Min($_.Length, 2048)) })
    if ($body.moreInformation -is [string] -and $body.moreInformation.Length -gt 0) {
        $result.errorDetails += $body.moreInformation.Substring(0, [Math]::Min($body.moreInformation.Length, 2048))
    }
    $trace = [string](@($Response.Headers['X-Global-Transaction-ID']) -join '')
    if ($trace -match '^[A-Fa-f0-9-]{8,64}$') { $result.traceId = $trace }
    return $result
}

function Invoke-SchedulingOperation([string]$Operation, [hashtable]$inputData) {
    try {
        if ($Operation -eq 'dispatch' -and $KeepSession) {
            Write-DispatchMarker 'DDA_DISPATCH_PREFLIGHT_V1'
        }
        $company = Read-PrivateJson (Join-Path $env:DDA_PRIVATE_ROOT 'sharepoint-bank-credentials.dpapi')
        $barcode = [string]$inputData.barcode
        $account = [string]$company.accountNumber
        if ($barcode -notmatch '^[0-9]{44}$' -or $account -notmatch '^[0-9]{1,14}$' -or
            $inputData.date -notmatch '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' -or $inputData.due -notmatch '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' -or
            $inputData.company -cne $company.cnpj) { throw 'INVALID_DDA_SCOPE' }
        $currentCertificate = Get-CompanyClientCertificate -Cnpj $company.cnpj
        if ($script:certificate -and $currentCertificate.Thumbprint -ceq $script:certificate.Thumbprint) {
            $currentCertificate.Dispose()
        } else {
            if ($script:certificate) { $script:certificate.Dispose() }
            $script:certificate = $currentCertificate
            $script:quotedHeaders = $null
        }
        $headers = $null
        $usingPaymentClient = $false
        $usingQuotedSession = $false
        $configuration = $null
        $version = 'v3'
        try {
            $payments = Read-PrivateJson (Join-Path $env:DDA_PRIVATE_ROOT 'sicoob-payments-credentials.dpapi')
            if ($payments.Count) {
                if ($payments.cnpj -cne $company.cnpj -or [string]$payments.accountNumber -cne $account -or
                    [string]$payments.cooperative -notmatch '^[0-9]{1,4}$' -or -not $payments.clientId -or
                    ($payments.apiVersion -and $payments.apiVersion -cnotin 'v3','v4')) { throw 'DDA_PAYMENT_CONFIGURATION_MISMATCH' }
                $scopes = switch ($Operation) {
                    'lookup' { 'pagamentos_consulta' }
                    'cancel' { 'pagamentos_consulta pagamentos_alteracao' }
                    default { 'pagamentos_consulta pagamentos_inclusao' }
                }
                $paymentVersion = if ($payments.apiVersion) { $payments.apiVersion } else { $version }
                $identity = "$($payments.clientId)|$account|$($payments.cooperative)|$paymentVersion"
                $configuration = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($identity)))
                $usingQuotedSession = $Operation -eq 'dispatch' -and $script:quotedHeaders -and
                    $configuration -ceq $script:quotedConfiguration
                $headers = if ($usingQuotedSession) { $script:quotedHeaders } else {
                    Get-ScopeHeaders $payments.clientId $scopes
                }
                if ($headers) {
                    $usingPaymentClient = $true
                    $version = $paymentVersion
                }
            }
        } catch {
            if ($Operation -ne 'quote') { throw }
            $headers = $null
            $usingPaymentClient = $false
            $version = 'v3'
        }
        if ($Operation -eq 'quote' -and -not $headers) { $headers = Get-ScopeHeaders $company.clientId 'pagamentos_consulta' }
        if ($Operation -eq 'lookup' -and -not $headers -and $configuration -and
            $inputData.configuration -ceq $configuration) {
            # Historical orders keep their original version and idempotency key.
            $headers = Get-ScopeHeaders $company.clientId 'pagamentos_consulta'
            $version = $paymentVersion
        }
        if (-not $headers) {
            if ($Operation -eq 'cancel') { return @{status='cancel_scope_unavailable'} }
            throw 'DDA_PAYMENT_AUTH_UNAVAILABLE'
        }
        $api = "https://api.sicoob.com.br/pagamentos/$version"
        if (-not $usingQuotedSession) { Reset-SchedulingBankSession }

        $result = switch ($Operation) {
            'quote' {
                if (Get-PendingBankOrder) { @{status='already_scheduled'}; break }
                $bank = Get-BankBoletoQuote
                if (-not $bank) { @{status='unavailable'}; break }
                $quoted = @{status='quoted'; date=$inputData.date; amountCents=$bank.amountCents;
                    beneficiary=$bank.beneficiary; canConfirm=$usingPaymentClient}
                if ($usingPaymentClient) {
                    $quoted.configuration = $configuration
                    $quoted.bankQuote = $bank.bankQuote
                    if ($KeepSession) {
                        $script:quotedHeaders = $headers
                        $script:quotedConfiguration = $configuration
                    }
                }
                $quoted
            }
            default {
                if (($Operation -ne 'lookup' -and -not $usingPaymentClient) -or
                    -not $configuration -or $inputData.configuration -cne $configuration -or
                    $inputData.orderKey -notmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$') { throw 'DDA_PAYMENT_AUTH_UNAVAILABLE' }
                $orderKey = "$($payments.cooperative)-$account-$($inputData.orderKey)"
                if ($Operation -in 'lookup','cancel') {
                    $paymentId = $inputData.paymentId
                    $hasPaymentId = [string]$paymentId -cmatch '^[1-9][0-9]{0,17}$'
                    $receiptPath = if ($hasPaymentId) {
                        "/boletos/pagamentos/$paymentId/comprovantes?numeroConta=$account"
                    } else {
                        "/boletos/pagamentos/$orderKey/idempotency/comprovantes"
                    }
                    $response = Invoke-Bank GET $receiptPath $headers
                    if ($Operation -eq 'lookup') { Get-BankOrderOutcome $response; break }
                    $receipt = Get-ReceiptState $response
                    if ($hasPaymentId -and $receipt.paymentId -ne $paymentId) {
                        @{status='cancel_not_sent'}; break
                    }
                    if ($receipt.status -in 'cancelled','effective','rejected') { $receipt; break }
                    if ($receipt.status -ne 'scheduled') { @{status='cancel_id_unavailable'}; break }
                    $paymentId = $receipt.paymentId
                    $response = Invoke-Bank DELETE "/boletos/pagamentos/agendamentos/$paymentId" $headers @{numeroConta=[long]$account}
                    $outcome = Get-BankOrderOutcome $response
                    if ($outcome.status -eq 'pending') {
                        try {
                            $latest = Get-ReceiptState (Invoke-Bank GET "/boletos/pagamentos/$paymentId/comprovantes?numeroConta=$account" $headers)
                            if ($latest.paymentId -eq $paymentId -and $latest.status -in 'cancelled','effective','rejected') {
                                $outcome.status = $latest.status
                                $outcome.paymentId = $latest.paymentId
                            }
                        } catch {
                            # Keep the original mutation response for diagnostics if the receipt is unavailable.
                        }
                    }
                    $outcome
                    break
                }
                if (Get-PendingBankOrder) { @{status='not_sent'}; break }
                if (-not (Test-FutureSchedulingDate $inputData.date)) { @{status='not_sent'}; break }
                $bank = Get-BankBoletoQuote
                $data = $bank.bankQuote
                $validationFields = 'beneficiary','beneficiaryDocument','valorBoleto','valorDescontoAbatimento','valorMultaMora','nomePortador'
                if (-not $data -or $bank.amountCents -ne $inputData.amountCents -or
                    @($validationFields | Where-Object { $data[$_] -cne $inputData.bankQuote[$_] }).Count) {
                    @{status='not_sent'}; break
                }
                $data.Remove('beneficiary')
                $data.Remove('beneficiaryDocument')
                $data.aceitaValorDivergente = $false
                $data.numeroCpfCnpjPortador = $company.cnpj
                $data.amount = [decimal]$inputData.amountCents / 100
                $data.date = $inputData.date
                $data.debtorAccount = @{issuer=[int]$payments.cooperative; number=[long]$account; accountType=0; personType=1}
                $headers['x-idempotency-key'] = $orderKey
                Get-BankOrderOutcome (Invoke-Bank POST "/boletos/pagamentos/$barcode" $headers $data)
            }
        }
        return $result
    } catch {
        if ($Operation -eq 'dispatch' -and -not $script:dispatchStarted) { return @{status='not_sent'} }
        if ($Operation -eq 'cancel' -and -not $script:dispatchStarted) { return @{status='cancel_not_sent'} }
        if ($Operation -ne 'quote') { return @{status='pending'} }
        if ($_.Exception.Message -ceq 'DDA_RATE_LIMITED') { return @{status='rate_limited'} }
        throw
    }
}

function Write-SchedulingResult($Result) {
    [Console]::Out.WriteLine(($Result | ConvertTo-Json -Depth 8 -Compress))
    [Console]::Out.Flush()
}

try {
    if ($Operation -in 'dispatch','cancel' -and -not $KeepSession) {
        Write-DispatchMarker 'DDA_DISPATCH_PREFLIGHT_V1'
    }
    . (Join-Path $collector 'DdaPlatform.ps1')
    . (Join-Path $collector 'DdaBankHttp.ps1')
    if ($KeepSession) {
        if ($Operation -ne 'quote') { throw 'INVALID_DDA_SESSION_OPERATION' }
        $inputData = [Console]::In.ReadLine() | ConvertFrom-Json -AsHashtable
        $quoted = Invoke-SchedulingOperation 'quote' $inputData
        Write-SchedulingResult $quoted
        if ($quoted.status -eq 'quoted' -and $quoted.canConfirm) {
            $confirmation = [Console]::In.ReadLine()
            if ($confirmation) {
                $paymentInput = $confirmation | ConvertFrom-Json -AsHashtable
                $confirmed = if (@('barcode','company','date','due' | Where-Object {
                    $paymentInput[$_] -cne $inputData[$_]
                }).Count) {
                    @{status='not_sent'}
                } else {
                    Invoke-SchedulingOperation 'dispatch' $paymentInput
                }
                Write-SchedulingResult $confirmed
            }
        }
    } else {
        $inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json -AsHashtable
        Write-SchedulingResult (Invoke-SchedulingOperation $Operation $inputData)
    }
} catch {
    if ($Operation -eq 'dispatch' -and -not $script:dispatchStarted) {
        Write-SchedulingResult @{status='not_sent'}
        exit 0
    }
    if ($Operation -eq 'cancel' -and -not $script:dispatchStarted) {
        Write-SchedulingResult @{status='cancel_not_sent'}
        exit 0
    }
    if ($Operation -in 'lookup','cancel') { Write-SchedulingResult @{status='pending'}; exit 0 }
    exit 1
} finally {
    if ($bankSession) { $bankSession.Dispose() }
    if ($certificate) { $certificate.Dispose() }
}
