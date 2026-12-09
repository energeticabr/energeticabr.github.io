# Agendamento de boletos na galeria DDA

A rota do portal usa a identidade Microsoft e a lista privada de operadores DDA.
Para cada novo agendamento, o app solicita um login interativo Microsoft.
No registro Entra do Energético, inclua a declaração opcional `auth_time`
no **token de ID**. O servidor exige essa declaração, a mesma conta corporativa
e o desafio exclusivo do boleto. A autorização expira em cinco minutos e é
consumida no primeiro envio da ordem.

O servidor exige também a aprovação do celular cadastrado para enviar a ordem.
O usuário pode conferir o boleto no Windows e abrir o mesmo boleto no app
com a mesma conta até a conferência expirar. O app mostra beneficiário, valor
e data e pede biometria para assinar o identificador daquela conferência.
A instalação aceita um único aparelho para toda a integração. Sem um aparelho
cadastrado, o servidor bloqueia novos envios. Consulte ordens anteriores
pelas ações de situação e acompanhamento.

### Cadastrar e trocar o celular

1. Confirme a conta Microsoft do responsável na lista privada de operadores
   DDA. Gere um código aleatório de 32 bytes e use a representação hexadecimal
   minúscula como código de cadastro.
2. Grave `/etc/energetica-dda-device-enrollment.json` atomicamente com dono
   `root`, grupo `energetica-whatsapp` e modo `0640`. O JSON deve conter
   `codeHash` com o SHA-256 hexadecimal do texto do código, `expires` com o
   horário de expiração em segundos Unix inteiros e um seletor da conta.
   Use `owner` com o `oid` ou `email` com o endereço da conta autenticada.
   Após o cadastro, o aparelho fica vinculado ao `oid` da conta.
3. Entregue o código pelo canal privado do titular para uso no aparelho
   autorizado. A pessoa abre um boleto agendável no app, seleciona o cadastro
   do celular e confirma com biometria. Use um novo código se ele expirar antes
   do cadastro. Remova o arquivo de cadastro assim que o aparelho estiver
   vinculado.

O cadastro e o registro de consumo do código são gravados juntos em
`orders.sqlite3`. Para revogar um aparelho, remova o arquivo de cadastro e
execute `DELETE FROM payment_device WHERE slot=1` nesse banco dentro de uma
transação `BEGIN IMMEDIATE`. Preserve `payment_device_enrollment_used` e o
histórico de ordens. A revogação bloqueia novas confirmações. As ordens já
registradas continuam disponíveis para conciliação. Para cadastrar o aparelho
substituto, gere um novo código e repita o procedimento.

O banco recebe a ordem pelo servidor. A galeria usa a credencial de consulta
existente para conferir o boleto enquanto o escopo de inclusão estiver indisponível.

Para habilitar o envio, configure uma aplicação PJ dedicada no Portal Developers
Sicoob com os escopos `pagamentos_consulta` e `pagamentos_inclusao` da API
Cobrança Bancária Pagamentos. Para cancelar, o mesmo aplicativo também precisa
do escopo `pagamentos_alteracao`. O titular da conta deve concluir a autorização que
o Sicoob solicitar. Use o certificado da mesma empresa já instalado no coletor.

Salve os campos `clientId`, `cnpj`, `accountNumber`, `cooperative` e
`apiVersion` em `sicoob-payments-credentials.dpapi` no diretório privado do
coletor com a função `Write-PrivateJson` de `DdaPlatform.ps1`, executada como
`energetica-whatsapp`. Confirme a versão liberada para a nova credencial antes
de habilitá-la. A integração atual de consulta usa `v3`. Preserve o client ID
e a versão das ordens pendentes até confirmar os respectivos resultados.

O diário em `/var/lib/energetica-whatsapp/dda-payment-scheduling/orders.sqlite3`
registra a ordem antes da chamada ao banco. Uma confirmação incerta só dispara
consulta pelo mesmo identificador idempotente. O monitor DDA continua
responsável por reconciliar o estado bancário na lista SharePoint.

Na VPS, execute `deploy.py --check --live-base HASH --mirror-base HASH
--package-sha HASH` e depois repita sem `--check`. Os hashes são SHA-256 dos
dois arquivos `channel_bridge.py` instalados e dos bytes concatenados de
`dda_payment_scheduling.py` e `Invoke-DdaPaymentScheduling.ps1`, nessa ordem.
Para atualizar uma instalação existente, informe também
`--previous-module HASH --previous-bank HASH` com os hashes dos arquivos instalados.
O instalador testa o pacote, usa a trava de implantação existente, guarda as
versões anteriores, valida a saúde do serviço e restaura os arquivos se falhar.
