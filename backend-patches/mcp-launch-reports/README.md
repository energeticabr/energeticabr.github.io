# Relatórios de lançamentos para o MCP

Três ferramentas de leitura, uma chamada MCP por consulta, consolidação no backend:

| Ferramenta | Parâmetro obrigatório | Resultado |
|---|---|---|
| `comparar_precos_fornecedores` | `produto` (nome exato cadastrado) | Preço histórico por fornecedor, produto e unidade, mínimo, máximo, média ponderada sem frete, quantidade, total com frete e 3 últimos IDs de lançamento por grupo. Opcional: `obra`, `unidade`. |
| `totalizar_pagamentos_contrato` | `id_contrato` (ID de EMPREITEIRO) | Valor dos lançamentos efetivamente pagos, vinculados diretamente ao contrato; grupos por medição e fornecedor. |
| `consolidar_custos_obra` | `obra` (nome de filial exato) | Lançamentos do tipo CUSTO por etapa, total registrado, pago e sem data de pagamento. |

Todas aceitam `inicio`, `fim` (AAAA-MM-DD) e `pagina` (grupos por página). O período de pagamentos por contrato usa DATA PGTO EFETUADO; os outros usam DATA. A consulta usa o fuso civil do servidor da galeria, São Paulo. A consulta abrange somente a lista ativa LANCAMENTOS, sem buscar anexos ou outras listas. O valor é quantidade × valor unitário + frete. Campos ausentes não são convertidos em pagamentos de valor zero: o total é nulo, o subtotal confirmado e a contagem sem valor são expostos. Frete vazio significa zero, como na galeria. Preço unitário só é comparado dentro da mesma unidade cadastrada, sem conversão de embalagens. O modo de contrato não deduz retenções nem calcula saldo de contrato. O modo de obra não incorpora provisões de outras listas, despesas ou receitas. Não há gravação.

## Arquitetura

O bridge existente `launch_gallery/report` reusa a autorização do usuário e as leituras paginadas de LaunchGalleryService. Os filtros são restritos ao catálogo de campos; não recebe OData arbitrário, nomes de listas, URLs, credenciais ou identidade do usuário. Não há paginação intermediária pelo agente. Todos os registros do filtro são processados antes da paginação dos grupos.

O patch exige o bridge que já contém a rota `activity`. Não toca nas rotas existentes ou no app móvel. Se o bridge ativo divergir do trecho esperado, o patch interrompe a instalação.

## Registro no host privado do plugin

`mcp_tool_catalog.py` fornece as três definições de entrada MCP (`MCP_TOOLS`) e o adaptador `dispatch_read_tool`. Registre as definições na lista de ferramentas do plugin Energético e encaminhe cada chamada ao adaptador, fornecendo como terceiro argumento o transporte autenticado já usado pelo plugin para `launch_gallery/activity`. Esse transporte deve validar a identidade conectada e retornar a resposta real (não um resultado simulado). Não altere as ferramentas existentes.

Exemplos de argumentos:
- `comparar_precos_fornecedores({"produto":"PREGO","obra":"XAVANTE"})`
- `totalizar_pagamentos_contrato({"id_contrato":12})`
- `consolidar_custos_obra({"obra":"XAVANTE"})`

Os nomes são exemplos; o produto e o ID devem corresponder ao cadastro real. O adaptador depende de `mcp_launch_reports.py` para validação; inclua os dois módulos no host que registrar as ferramentas. A presença desses arquivos no GitHub por si só **não** registra as ferramentas no plugin e não altera a VM.

## Validação e implantação controlada

1. Execute `python -B -m unittest -v test_reports test_catalog`. Os testes simulam a fronteira SharePoint e o transporte do plugin.
2. No backend privado, descubra a revisão e SHA-256 atuais do bridge e valide o pacote com `python -B deploy.py --check SHA256_DO_BRIDGE_ATIVO`. O instalador exige que o novo módulo ainda não exista.
3. Drene as conexões conforme o gate de implantação existente; execute `python -B deploy.py --apply SHA256_DO_BRIDGE_ATIVO`. São preservadas as travas, backup, instalação atômica, verificação de saúde e rollback do instalador de atividade diária.
4. Registre os três nomes no host privado do plugin conforme acima.
5. Verifique a presença dos três nomes em tools/list e faça uma chamada real autenticada, de leitura, de cada ferramenta. Compare os totais contra a galeria filtrada, incluindo um contrato com retenções para confirmar a diferença de escopo. Verifique também as ferramentas anteriores. O tempo de resposta depende do SharePoint e da extensão do filtro; não há promessa de latência fixa.
