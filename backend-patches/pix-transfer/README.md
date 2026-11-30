# Pix imediato em Suprimentos

O menu **Efetuar transferência** confere a chave no Sicoob, mostra o nome do
recebedor, o documento mascarado e o valor e pede confirmação. A API recebe
apenas transferências imediatas por chave. O app usa a autenticação do portal
e os identificadores Microsoft imutáveis em `/etc/energetica-whatsapp/pix-transfer-access.json`.

O servidor usa o certificado digital já instalado para a conta da Energética.
No Portal Developers do Sicoob, habilite para a mesma conta os escopos
`pixpagamentos_escrita` e `pixpagamentos_consulta` da API Pix Pagamentos e
conclua as autorizações solicitadas pelo banco. No diretório privado do coletor
DDA, use `Write-PrivateJson` com `DdaPlatform.ps1`, como o usuário de serviço,
para gravar `sicoob-pix-transfer-credentials.dpapi` com `clientId`, `cnpj` e
`accountNumber`, `cooperative`, `ispb` e `accountHolder` da conta pagadora.
Preserve a credencial enquanto houver ordens em análise.

Os favoritos são salvos por operador junto ao estado em
`/var/lib/energetica-whatsapp/pix-transfer`. A lista fica acessível mesmo
quando o banco está indisponível. Selecionar um favorito preenche a chave
para o fluxo normal de conferência do titular no Sicoob.

O estado das ordens fica em `/var/lib/energetica-whatsapp/pix-transfer`. O
servidor registra a tentativa antes de enviar a confirmação e não a reenvia.
Quando o resultado está pendente, o app consulta o mesmo `endToEndId` no
Sicoob. A tela só confirma a efetivação quando o banco informa `FINALIZADO`
com o identificador, as partes, a conta de origem e o valor esperados.

Faça o primeiro teste integrado em ambiente de homologação. Confirme o acesso
por token e valide o resultado bancário antes de habilitar transferências reais.

O instalador `install.py` usa as funções de instalação de
`../dda-payment-scheduling/deploy.py`. Execute primeiro com `--check`, os
SHA-256 independentes dos dois `channel_bridge.py` e o SHA-256 dos bytes
concatenados de `pix_transfer.py` e `Invoke-SicoobPixTransfer.ps1`, nessa ordem.
Passe como `--operator` o e-mail Microsoft do operador autorizado. A instalação
vincula o acesso ao identificador Graph já verificado pelo portal. Para uma
instalação existente, passe `--installed-module-sha SHA256` com o hash vigente
do módulo `pix_transfer.py`, no lugar de `--operator`.
