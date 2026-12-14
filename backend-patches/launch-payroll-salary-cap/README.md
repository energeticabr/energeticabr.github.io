# Limite mensal de salário no vínculo de Suprimentos

Ao escolher SALÁRIO, o servidor consulta a folha selecionada e o salário de
RH vigente naquela competência. O saldo considera a rubrica SALÁRIO em
todas as folhas da pessoa no mês. Se o saldo for insuficiente, o chat
exibe o valor de salário e o excedente e pede autorização para PREMIAÇÃO,
rubrica confirmada no cadastro ativo do SharePoint.

O teto compartilhado com o relatório usa o salário mensal menos a parte do
empregado no INSS. Para vínculo CLT, aplica as faixas progressivas até o teto,
com truncamento por faixa e base proporcional no mês da admissão. Vínculo
informal mantém o salário cadastrado. As faixas versionadas de 2025 e 2026
ficam em `apps/energetico-mobile/src/chat/employee-inss-brackets.json`, com
limites em centavos e alíquotas em pontos-base. Atualize o arquivo com a tabela
oficial da nova vigência e publique o app e o servidor. Em competência CLT sem
tabela, o saldo fica indisponível e a classificação automática é interrompida.

- [Portaria MPS/MF nº 6/2025, Anexo II](https://www.gov.br/previdencia/pt-br/assuntos/rpps/legislacao-dos-rpps/2025/PortariaInterministerialMPSMFn6de10jan2025.pdf#page=7)
- [Portaria MPS/MF nº 13/2026, Anexo II](https://www.gov.br/previdencia/pt-br/assuntos/rpps/documentos/PortariaInterministerialMPSMF13de9dejaneirode2026.pdf#page=4)
- [Manual do eSocial, totalização S-5001](https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/mos-s-1-3-consolidada-ate-a-no-s-1-3-07-2026.pdf#page=370)

Aceitar cria o rateio com até duas linhas, ambas com a origem do pagamento.
Quando o saldo de salário é zero, somente a linha de PREMIAÇÃO é criada.
Recusar volta à seleção da rubrica. O valor é reconferido ao aceitar.
O rateio usa os valores em centavos e o controle de gravação já servidos
ao Holerite pelo IDFOLHA. A linha de premiação usa o lançamento pago como
origem. Se a data do pagamento estiver em branco, o chat conserva o aval
e permite concluir o rateio quando o pagamento estiver registrado. As
cópias dos anexos são confirmadas em cada linha.

## Validação e publicação

Execute `test_salary_cap.py` com o motor e os módulos privados do servidor.
Os testes simulam SharePoint, mas executam as ações do chat, o cálculo
mensal e as reservas e confirmações reais do rateio.

O pacote validado é instalado em
`/var/lib/energetica-deploy/launch-payroll-salary-cap-20261205`. Execute
`deploy.py --check HASH` e publique com `deploy.sh HASH`. O instalador
confere os hashes independentes do servidor ativo e do espelho, drena o
bridge e guarda os originais para restauração automática se houver
falha. A alteração de servidor é compartilhada por Windows/web,
Android e iOS.

Na instalação já atualizada com `launch-payroll-role`, aplique
`patch_net_salary.py ORIGEM DESTINO TABELA_JSON` a cada versão ativa de
`worker/payroll_pending.py` para gerar o candidato do cálculo líquido.
