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
