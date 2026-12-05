# Baixa automática de provisões vinculadas à folha

Em **Criar provisão folha**, cada valor preenchido gera uma provisão filha com a rubrica em `TIPOPGTO` e o ID da folha cadastrada para o fornecedor na competência escolhida. O serviço identifica essas provisões pelo título técnico com a competência original. Após confirmar a baixa, registra o pagamento na folha indicada com a rubrica gravada na provisão e a data efetiva do pagamento.

A baixa confirmada dos encargos individuais completa automaticamente a linha FOLHAPGTO da provisão. A folha deve ser única para o funcionário e a competência anterior ao vencimento previsto: fevereiro corresponde a janeiro; janeiro corresponde a dezembro do ano anterior. A competência original é preservada quando o pagamento ocorre em atraso.

O serviço confere o funcionário, a rubrica, a folha e o vínculo reverso do lançamento pago. Reutiliza a linha por IDPROVISAO, preserva os tokens APP e WA já existentes e registra a data efetiva e o IDLANCAMENTO. Se a linha estiver ausente, usa a chave estável APP-folha-provisao-ID com merge desativado e exige confirmação da gravação. A coluna IDPROVISAO deve permanecer exclusiva e indexada, conforme o contrato da automação mensal.

As atualizações usam ETag e leitura de confirmação. Falhas mantêm a recuperação da baixa já confirmada, sem repetir lançamentos financeiros. Conversas anteriores à publicação recebem uma conferência específica dos encargos, independente da marca antiga de consulta da folha. Provisões comuns continuam no fluxo opcional existente.

O serviço compartilhado e o espelho de build já chamam o módulo de baixa. O manifesto atual instala somente esse módulo, com versões independentes para cada destino.

## Testes

Defina WORKFLOW_SOURCE como o caminho do workflow candidato e execute:

```sh
python -m unittest discover -s backend-patches/provision-payroll-taxes/tests -v
python -m unittest discover -s backend-patches/provision-existing-payroll/tests -v
```

Coloque o manifesto e o módulo no diretório de preparação. Se o servidor não tiver o instalador compartilhado no caminho original, inclua uma cópia em LF de `../launch-payroll-per-payment/deploy.py` com o nome `shared-deploy.py`. O instalador confere os hashes, compila o módulo, usa o lock compartilhado, salva backups e reinicia os serviços com checagens de saúde e rollback. Execute primeiro `deploy.py --check STAGE MANIFEST_SHA256` e depois `--deploy` com o mesmo pacote.
