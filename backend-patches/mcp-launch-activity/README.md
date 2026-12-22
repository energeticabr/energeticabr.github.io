# Consulta diária de lançamentos para o MCP

Operação de leitura `launch_gallery/activity` do bridge autenticado. O filtro usa `Created` e `Modified` em duas consultas limitadas à data civil de São Paulo, com expansão de `Author` e `Editor` no próprio SharePoint. O resultado inclui quantidades, valores, autores, editores e registros sem autoria confirmada. A criação pelo aplicativo seguida de edição pelo usuário é identificada explicitamente.

Sem data ou usuário, usa a data atual de São Paulo e o e-mail Microsoft autenticado. O campo `allUsers` permite consultar a atividade geral. A consulta mantém a paginação do SharePoint e limita a resposta a 50 registros por grupo e página.

O campo `Modified` identifica a última alteração do registro. A consulta não pretende reconstruir o histórico completo de versões.

## Validação e publicação

`python -B -m unittest -v test_activity`

O instalador valida a revisão do bridge existente, usa as travas compartilhadas, cria backup, instala somente o módulo novo e a chamada autenticada, reinicia o bridge e verifica saúde. Aplique com `deploy.py --apply SHA256_DO_BRIDGE_ATIVO` após validar com `--check` e drenar as conexões pelo gate de implantação adotado.
