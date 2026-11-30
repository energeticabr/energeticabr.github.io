$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'Invoke-SicoobPixTransfer.ps1'), [ref]$tokens, [ref]$errors)
if ($errors) { throw ($errors -join '; ') }
$functions = $ast.EndBlock.Statements | Where-Object { $_ -is [Management.Automation.Language.FunctionDefinitionAst] }
. ([scriptblock]::Create(($functions.Extent.Text -join [Environment]::NewLine)))

function Invoke-WebRequest {
    param($Method,$Uri,$Headers,$Certificate,$TimeoutSec,$MaximumRedirection,[switch]$SkipHttpErrorCheck,$ContentType,$Body)
    $script:calls.Add(@{method=$Method; uri=$Uri; body=$Body; redirects=$MaximumRedirection})
    return $script:reply
}
function Assert($test, [string]$message) { if (!$test) { throw $message } }

$Operation = 'dispatch'
$account = '0012345'
$company = @{cnpj='12345678000101'}
$configuration = 'same-config'
$paymentApp = @{ispb='02038232'; accountHolder='Empresa Exemplo'; cooperative='1234'}
$api = 'https://api.sicoob.com.br/pix-pagamentos/v2'
$inputData = @{endToEndId='E00000000202611301200ABCDEFGHIJK'; amountCents=1599;
    configuration=$configuration; document='12345678000199'}
$calls = [Collections.Generic.List[hashtable]]::new()
$receipt = @{
    endToEndId=$inputData.endToEndId; estado='FINALIZADO'; valor=15.99
    origem=@{cpfCnpj=$company.cnpj; conta='12345'; agencia='1234'; ispb='02038232'}
    destino=@{cpfCnpj=$inputData.document}
}
$reply = @{StatusCode=200; Content=($receipt | ConvertTo-Json -Depth 4)}
$result = Get-TransferResult
$sent = $calls[0].body | ConvertFrom-Json -AsHashtable
Assert ($calls.Count -eq 1 -and $calls[0].uri.EndsWith('/confirmacao') -and $calls[0].redirects -eq 0) 'Expected a single direct confirmation.'
Assert ($sent.origem.conta -ceq $account -and $sent.origem.agencia -ceq '1234' -and $sent.destino.cpfCnpj -ceq $inputData.document) 'Unexpected source or beneficiary.'
Assert ($sent.valor -ceq '15,99' -and $sent.meioIniciacao -ceq 'CHAVE' -and !$sent.repeticao -and !$sent.Contains('dataAgendamento')) 'Expected one immediate Pix for the reviewed amount.'
Assert ($result.status -ceq 'paid') 'A matching final receipt must be recognized.'
$receipt.origem.Remove('agencia')
$receipt.origem.Remove('ispb')
$reply.Content = $receipt | ConvertTo-Json -Depth 4
Assert ((Read-PixState $reply).status -ceq 'paid') 'Matching source and account are sufficient when optional fields are absent.'
$receipt.estado = 'NÃO_REALIZADO'
$reply.Content = $receipt | ConvertTo-Json -Depth 4
Assert ((Read-PixState $reply).status -ceq 'rejected') 'A matching unsuccessful Pix is terminal.'
$receipt.estado = 'FINALIZADO'

$receipt.origem.conta = '45678'
$reply.Content = $receipt | ConvertTo-Json -Depth 4
Assert ((Read-PixState $reply).status -ceq 'pending') 'A receipt for another source account is inconclusive.'
$receipt.origem.conta = '12345'
$receipt.valor = 15.98
$reply.Content = $receipt | ConvertTo-Json -Depth 4
Assert ((Read-PixState $reply).status -ceq 'pending') 'A receipt for another amount is inconclusive.'

$reply = @{StatusCode=400; Content='{"type":"https://pix.bcb.gov.br/api/v2/error/RequisicaoInvalida","status":400}'}
Assert ((Get-TransferResult).status -ceq 'not_sent') 'The documented validation error is definitive.'
$reply = @{StatusCode=503; Content='{}'}
Assert ((Get-TransferResult).status -ceq 'pending') 'A service failure is inconclusive.'
$Operation = 'lookup'
$reply = @{StatusCode=404; Content='{}'}
Assert ((Get-TransferResult).status -ceq 'pending') 'Lookup 404 does not prove a payment was never sent.'
Assert ($calls[-1].method -ceq 'GET' -and $calls[-1].uri.EndsWith('/' + $inputData.endToEndId)) 'Recovery must only look up the original ID.'

$Operation = 'quote'
$inputData.pixKey = '52998224725'
$recipient = @{
    endToEndId=$inputData.endToEndId; chave=$inputData.pixKey; tipo='CPF'
    proprietario=@{nome='Pessoa Exemplo'; identificador='***98224***'}
}
$reply = @{StatusCode=200; Content=($recipient | ConvertTo-Json -Depth 4)}
$calls.Clear()
$result = Get-TransferResult
Assert ($result.status -ceq 'review' -and $result.document -ceq $inputData.pixKey) 'A masked CPF must resolve to the exact CPF key returned by the bank.'
Assert ($calls.Count -eq 1 -and $calls[0].uri.EndsWith('/pagamentos')) 'The recipient review must only request the quote.'

$recipient.chave = @('other-key', $inputData.pixKey)
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'An array is not an exact bank key.'
$recipient.chave = $inputData.pixKey + [char]0x200B
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'A bank key with an additional invisible character must not match.'
$recipient.chave = $inputData.pixKey
$recipient.tipo = @('TELEFONE', 'CPF')
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'An array is not a CPF key type.'
$recipient.tipo = 'CPF'
$recipient.proprietario.identificador = @('***98224***')
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'An array is not a masked CPF.'
$recipient.proprietario.identificador = '***98224***'

$recipient.chave = '12398224000'
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'A different bank key with the same visible digits cannot be used.'
$recipient.chave = $inputData.pixKey
$recipient.proprietario.identificador = '***98225***'
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'Conflicting visible CPF digits cannot be accepted.'
$recipient.proprietario.identificador = '***98224***'
$recipient.tipo = 'TELEFONE'
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).status -ceq 'temporary') 'A phone key cannot be used as the full CPF.'
$recipient.proprietario.identificador = '12345678000199'
$reply.Content = $recipient | ConvertTo-Json -Depth 4
Assert ((Get-TransferResult).document -ceq '12345678000199') 'A complete document continues to come from the bank.'
'Pix protocol checks passed.'
