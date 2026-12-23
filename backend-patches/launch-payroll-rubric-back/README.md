# Retorno da rubrica para a folha

A seta de voltar na escolha da rubrica reabre a escolha de IDFOLHA para
alterar a competência. A seleção anterior ainda pendente é retirada do
rascunho. Na atribuição coletiva, o mês escolhido pode ser alterado para
os pagamentos que ainda não foram vinculados.

O lançamento original, a baixa, os anexos e as linhas de folha confirmadas
são preservados. Antes de retirar uma escolha pendente, o fluxo consulta
o mesmo título de idempotência utilizado na gravação de FOLHAPGTO. Se
encontrar uma gravação ou não conseguir consultá-la, preserva a escolha.
O atendimento ao rateio e às confirmações de salário conserva seus
próprios caminhos de retorno.

## Verificação e implantação

Os testes `test_rubric_back.py` usam os handlers reais do backend e os
fixtures isolados de `supplies-payroll-split` e `launch-payroll-salary-cap`.
Os sete testes passaram com o código de produção e com o workflow do
espelho executado junto às dependências de produção. O espelho possui
dependências preexistentes incompatíveis para executar a suíte isolada
diretamente. Os 32 testes de rateio e salário também passaram em produção
isolada. A regressão de retorno falhou na revisão anterior à correção.

O manifesto fixa os hashes anterior e posterior de `worker/workflow.py`
nos dois ambientes. O instalador reaproveita o gate de drenagem e o lock
compartilhado, faz backup, troca atômica e verifica a saúde dos serviços.
Execute `deploy.sh MANIFEST_SHA256` no diretório protegido
`/var/lib/energetica-deploy/launch-payroll-rubric-back-20261223` após o
preflight. Android, iOS e Windows usam o backend compartilhado.
