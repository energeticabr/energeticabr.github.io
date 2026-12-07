# Contas recorrentes sem valor

`repair_definition.py` atualiza a definição do fluxo PAGAMENTO RECORRENTE.
Contas cujo VALORMENSAL está ausente, vazio, contém apenas espaços ou apenas
`R$` geram descritivo e provisão com R$ 0,00 para preenchimento manual. DATAFIM
avança depois que a provisão e seu vínculo forem confirmados.

Valores preenchidos seguem a validação numérica original, inclusive a rejeição
de conteúdo inválido. As ações financeiras existentes e suas verificações de
duplicidade permanecem intactas. A mudança é no serviço em nuvem e atende os
clientes Android, iOS e Windows sem atualização dos aplicativos.

```sh
python automations/recurring-provisions/repair_definition.py definition-before.json definition-after.json
```

A ferramenta transforma somente a definição WDL; não publica nem reexecuta
automaticamente. Antes de aplicar, salvar a versão atual, verificar concorrência
e comparar a definição publicada com a desejada.

## Alerta de cadastro

`build_alert_flow.py` gera o fluxo separado de conferência. Às 09h45 de Brasília
ele lê as recorrências ativas e registra as ocorrências esperadas para a rotina
das 10h. Às 11h consulta as provisões no SharePoint pelo ID da recorrência e pela
data da ocorrência, inclusive quando o cadastro já avançou para o mês seguinte.
O valor da provisão não participa da conferência.

O Outlook envia um único e-mail com as ocorrências pendentes da conferência.
Uma falha de leitura ou paginação incompleta aparece como verificação
inconclusiva. A conferência é somente leitura no SharePoint.
