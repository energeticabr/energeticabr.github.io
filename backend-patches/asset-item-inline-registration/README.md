# Cadastro de item imobilizado na seleção

O fluxo `fixed_asset_registration` mostra **➕ CADASTRAR ITEM IMOBILIZADO**
no topo da pergunta `item_imobilizado`, inclusive durante a busca. A ação
abre o cadastro de produto imobilizado existente. Após a confirmação, o
item gravado em `CADASTROIMOBILIZADO` entra selecionado no rascunho original.

`patch_backend.py` transforma os dois módulos de produção em uma cópia
isolada. Rode `test_registration.py` com `ASSET_ITEM_RUNTIME` apontando para
a cópia completa do backend, com a fixture histórica `tests/test_workflow.py`.
Os testes usam SharePoint e armazenamento em memória.
