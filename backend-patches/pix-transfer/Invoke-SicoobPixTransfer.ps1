[CmdletBinding()]
param([Parameter(Mandatory, Position=0)][ValidateSet('probe','quote','dispatch','lookup')][string]$Operation)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:POWERSHELL_TELEMETRY_OPTOUT = '1'
$env:DDA_PRIVATE_ROOT = '/var/lib/energetica-whatsapp/dda-collector'
$collector = '/opt/energetica-whatsapp/dda-collector'
$tokenUrl = 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token'
$api = 'https://api.sicoob.com.br/pix-pagamentos/v2'
$certificate = $null
$submitted = $false

function Get-JsonBody($Response) {
    $content = if ($Response.Content -is [byte[]]) {
        [Text.Encoding]::UTF8.GetString($Response.Content)
    } else { $Response.Content }
    return ConvertFrom-Json -InputObject $content -AsHashtable
}

function Get-TokenHeaders([string]$Scope) {
    $response = Invoke-WebRequest -Method Post -Uri $tokenUrl -Certificate $certificate -TimeoutSec 7 -MaximumRedirection 0 -ContentType 'application/x-www-form-urlencoded' -SkipHttpErrorCheck -Body @{
        grant_type='client_credentials'; client_id=$paymentApp.clientId; scope=$Scope
    }
    if ($response.StatusCode -in 400,401,403) { return }
    if ($response.StatusCode -ne 200) { throw 'PIX_TOKEN_UNAVAILABLE' }
    $token = Get-JsonBody $response
    if (!$token.access_token -or @($Scope.Split(' ') | Where-Object { $_ -cnotin ([string]$token.scope).Split(' ') }).Count) { return }
    return @{Authorization='Bearer ' + $token.access_token; client_id=$paymentApp.clientId; Accept='application/json'}
}

function Invoke-PixRequest([string]$Method, [string]$Path, [hashtable]$Payment) {
    $options = @{Method=$Method; Uri=$api + $Path; Headers=$headers; Certificate=$certificate;
        TimeoutSec=9; MaximumRedirection=0; SkipHttpErrorCheck=$true}
    if ($Payment) {
        $options.ContentType = 'application/json; charset=utf-8'
        $options.Body = $Payment | ConvertTo-Json -Depth 4 -Compress
    }
    return Invoke-WebRequest @options
}

function Read-PixState($Response) {
    if ($Response.StatusCode -ne 200) { return @{status='pending'} }
    $bank = Get-JsonBody $Response
    if ($bank.endToEndId -cne $inputData.endToEndId -or $null -eq $bank.valor -or
        $bank.destino.cpfCnpj -cne $inputData.document -or $bank.origem.cpfCnpj -cne $company.cnpj -or
        [string]$bank.origem.conta -notmatch '^[0-9]{1,20}$' -or
        ([string]$bank.origem.conta).TrimStart('0') -cne $account.TrimStart('0') -or
        ($bank.origem.agencia -and ([string]$bank.origem.agencia).TrimStart('0') -cne ([string]$paymentApp.cooperative).TrimStart('0')) -or
        ($bank.origem.ispb -and [string]$bank.origem.ispb -cne $paymentApp.ispb)) { return @{status='pending'} }
    $culture = [Globalization.CultureInfo]::InvariantCulture
    $amount = [decimal]::Parse([Convert]::ToString($bank.valor, $culture), [Globalization.NumberStyles]::AllowDecimalPoint, $culture)
    if ($amount * 100 -ne $inputData.amountCents) { return @{status='pending'} }
    $status = switch -CaseSensitive ($bank.estado) {
        'FINALIZADO' { 'paid' }
        'REJEITADO' { 'rejected' }
        'NÃO_REALIZADO' { 'rejected' }
        default { 'pending' }
    }
    return @{status=$status; endToEndId=$bank.endToEndId}
}

function Get-TransferResult {
    if ($Operation -eq 'probe') { return @{status='available'} }
    if ($Operation -eq 'quote') {
        $key = [string]$inputData.pixKey
        if ($key -notmatch '^[^\s\p{Cc}]{3,77}$') { return @{status='invalid'} }
        $response = Invoke-PixRequest POST '/pagamentos' @{chave=$key}
        if ($response.StatusCode -eq 404) { return @{status='invalid'} }
        if ($response.StatusCode -ne 200) { return @{status='temporary'} }
        $bank = Get-JsonBody $response
        $document = [string]$bank.proprietario.identificador
        # Sicoob may mask the CPF. A CPF key identifies the full document only when
        # the bank echoes that exact key and the visible digits agree.
        if ($bank.proprietario.identificador -is [string] -and $document -cmatch '\A\*{3}[0-9]{5}\*{3}\z' -and
            $bank.tipo -is [string] -and $bank.tipo.Equals('CPF', [StringComparison]::Ordinal) -and
            $key -cmatch '\A[0-9]{11}\z' -and $bank.chave -is [string] -and
            $bank.chave.Equals($key, [StringComparison]::Ordinal) -and
            $document.Substring(3, 5) -ceq $key.Substring(3, 5)) {
            $document = $key
        }
        if ($bank.endToEndId -cnotmatch '^E[0-9]{20}[a-zA-Z0-9]{11}$' -or
            [string]::IsNullOrWhiteSpace($bank.proprietario.nome) -or
            $document -notmatch '^(?:[0-9]{11}|[0-9A-Z]{12}[0-9]{2})$') {
            return @{status='temporary'}
        }
        return @{status='review'; endToEndId=$bank.endToEndId; beneficiary=$bank.proprietario.nome;
            document=$document; configuration=$configuration}
    }
    $endToEnd = [string]$inputData.endToEndId
    if ($inputData.configuration -cne $configuration -or $endToEnd -cnotmatch '^E[0-9]{20}[a-zA-Z0-9]{11}$' -or
        [string]$inputData.document -notmatch '^(?:[0-9]{11}|[0-9A-Z]{12}[0-9]{2})$' -or $inputData.amountCents -le 0 -or
        $inputData.amountCents -ge 1000000000000000) { throw 'PIX_INVALID_SCOPE' }
    if ($Operation -eq 'lookup') { return Read-PixState (Invoke-PixRequest GET "/pagamentos/$endToEnd") }

    $cents = [decimal]$inputData.amountCents
    $formatted = ($cents / 100).ToString('0.00', [Globalization.CultureInfo]::InvariantCulture).Replace('.', ',')
    $script:submitted = $true
    # The request is deliberately sent once. An uncertain result is resolved by GET.
    $response = Invoke-PixRequest POST '/pagamentos/confirmacao' @{
        endToEndId=$endToEnd; valor=$formatted; meioIniciacao='CHAVE'; repeticao=$false
        origem=@{ispb=$paymentApp.ispb; cpfCnpj=$company.cnpj; nome=$paymentApp.accountHolder;
            conta=$account; agencia=[string]$paymentApp.cooperative; tipo='CORRENTE'}
        destino=@{cpfCnpj=$inputData.document}
    }
    if ($response.StatusCode -eq 400) {
        $problem = Get-JsonBody $response
        if ($problem.type -ceq 'https://pix.bcb.gov.br/api/v2/error/RequisicaoInvalida' -and $problem.status -eq 400) {
            return @{status='not_sent'; endToEndId=$endToEnd}
        }
    }
    return Read-PixState $response
}

try {
    . (Join-Path $collector 'DdaPlatform.ps1')
    . (Join-Path $collector 'DdaBankHttp.ps1')
    $inputData = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()) -AsHashtable
    $company = Read-PrivateJson (Join-Path $env:DDA_PRIVATE_ROOT 'sharepoint-bank-credentials.dpapi')
    $account = [string]$company.accountNumber
    $privateFile = Join-Path $env:DDA_PRIVATE_ROOT 'sicoob-pix-transfer-credentials.dpapi'
    $result = if (!(Test-Path -LiteralPath $privateFile)) {
        if ($Operation -eq 'dispatch') { @{status='not_sent'; endToEndId=$inputData.endToEndId} }
        elseif ($Operation -eq 'lookup') { @{status='pending'} }
        else { @{status='unavailable'} }
    } else {
        $paymentApp = Read-PrivateJson $privateFile
        if ($account -notmatch '^[0-9]{1,20}$' -or $company.cnpj -notmatch '^[0-9]{14}$' -or
            [string]$paymentApp.accountNumber -cne $account -or $paymentApp.cnpj -cne $company.cnpj -or
            [string]$paymentApp.cooperative -notmatch '^[0-9]{1,4}$' -or [string]$paymentApp.ispb -cnotmatch '^[0-9A-Z]{8}$' -or
            [string]::IsNullOrWhiteSpace($paymentApp.accountHolder) -or $paymentApp.accountHolder.Length -gt 140 -or
            [string]::IsNullOrWhiteSpace($paymentApp.clientId)) { throw 'PIX_CONFIGURATION_MISMATCH' }
        $fingerprint = "$($paymentApp.clientId)|$account|$($company.cnpj)|$($paymentApp.cooperative)|$($paymentApp.ispb)"
        $configuration = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($fingerprint)))
        $certificate = Get-CompanyClientCertificate -Cnpj $company.cnpj
        $scopes = if ($Operation -eq 'lookup') { 'pixpagamentos_consulta' } else { 'pixpagamentos_escrita pixpagamentos_consulta' }
        $headers = Get-TokenHeaders $scopes
        if ($headers) { Get-TransferResult }
        elseif ($Operation -eq 'dispatch') { @{status='not_sent'; endToEndId=$inputData.endToEndId} }
        elseif ($Operation -eq 'lookup') { @{status='pending'} }
        else { @{status='unavailable'} }
    }
} catch {
    $result = if ($submitted -or $Operation -eq 'lookup') { @{status='pending'} }
    elseif ($Operation -eq 'dispatch') { @{status='not_sent'; endToEndId=$inputData.endToEndId} }
    else { @{status='temporary'} }
} finally {
    if ($certificate) { $certificate.Dispose() }
}
$result | ConvertTo-Json -Compress
