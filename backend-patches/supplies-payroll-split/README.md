# Rateio de folha em Suprimentos

O lançamento direto pode ser dividido entre dois IDFOLHA do fornecedor.
Cada folha pode receber uma ou duas rubricas. Os valores são conferidos em
centavos e a segunda parcela recebe o saldo como valor inicial. Escolher
uma única folha continua levando direto à rubrica.

Durante o rateio, a seta de voltar retorna à pergunta anterior e preserva as
respostas restantes. `RECOMEÇAR ESCOLHA` descarta o rascunho do rateio e volta
à pergunta normal de folha ou rubrica.

A pergunta de rubrica mostra de uma vez todos os tipos de pagamento existentes
em `CADASTROTIPOPAGAMENTO`, sem dividir a lista em páginas. A paginação das
opções de IDFOLHA continua ativa.
Se a escolha de rubrica ainda estiver aberta, tocar em `MAIS OPÇÕES` numa
mensagem antiga reexibe todas as rubricas disponíveis.

O rateio usa o diário de gravação do relatório IDFOLHA e confirma cada
linha e seus anexos. O lançamento de origem precisa ter a data de pagamento
para a gravação do rateio. Enquanto isso, as escolhas ficam na conversa.
O saldo salarial é conferido por pessoa e competência antes da gravação.

Valide `test_split.py` com os módulos privados dos dois ambientes e as
regressões do salário e do relatório IDFOLHA. Compare os hashes dos dois
ambientes com `deploy.py --check HASH` antes de executar `deploy.sh HASH`
em `/var/lib/energetica-deploy/supplies-payroll-split-back-20261207`. O
instalador protege os arquivos de base, drena as solicitações e restaura
os originais se a checagem de saúde falhar.
