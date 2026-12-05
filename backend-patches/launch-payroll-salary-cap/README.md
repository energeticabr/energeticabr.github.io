# Limite mensal de salário no vínculo de Suprimentos

Ao escolher SALÁRIO, o servidor consulta a folha selecionada e o salário de
RH vigente naquela competência. O saldo considera a rubrica SALÁRIO em
todas as folhas da pessoa no mês. Se o saldo for insuficiente, o chat
exibe o valor de salário e o excedente e pede autorização para PREMIAÇÃO,
rubrica confirmada no cadastro ativo do SharePoint.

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
