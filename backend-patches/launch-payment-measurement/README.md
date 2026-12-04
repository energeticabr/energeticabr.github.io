# Vincular um lançamento a uma medição existente

Na seleção da folha de **Efetuar lançamento**, o botão **Adicionar a uma
medição** aparece imediatamente acima de **Não adicionar a folha de pagamento**.
O pagamento atual segue para a seleção de contrato e medição. Em um lote,
o fluxo retoma os pagamentos seguintes após confirmar o vínculo.

O servidor consulta contratos ativos do fornecedor da filial do pagamento
e medições ativas do contrato escolhido. A confirmação grava `CONTRATO` e
`MEDICAOPARCIAL` de uma vez no lançamento original, com controle de versão
e releitura dos dois campos. O vínculo usa os campos que a galeria de
lançamentos e os relatórios de medição já consultam.

## Validação e publicação

Execute `test_measurement_link.py` com o Python e os módulos privados do
servidor. Os testes usam o motor e a saída de chat reais, e simulam o
SharePoint para conferir o vínculo, os conflitos e a retomada após falha.

O pacote é instalado em
`/var/lib/energetica-deploy/launch-payment-measurement-20261204`. Valide o
manifesto com `deploy.py --check HASH` e publique com `deploy.sh HASH`.
O instalador confere os hashes independentes de produção e do espelho,
drena a entrada do bridge, guarda os originais e valida os serviços após a
instalação. Em caso de falha, restaura os originais.

A atualização do servidor atende Windows/web, Android e iOS. As versões
instaladas recebem a nova opção pela resposta do chat.
