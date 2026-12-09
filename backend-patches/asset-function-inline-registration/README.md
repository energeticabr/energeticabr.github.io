# Cadastro de função na seleção de produto imobilizado

O primeiro botão de `funcao_produto_imobilizado` abre o cadastro existente de
funções. Após confirmar, a nova função entra selecionada no resumo do produto.
Voltar do cadastro auxiliar restaura a pergunta com o rascunho e seus anexos.

`patch_backend.py` aplica a alteração aos módulos Python de uma cópia isolada
do backend. Rode `test_asset_function.py` com `ASSET_FUNCTION_RUNTIME` apontando
para essa cópia, incluindo a fixture `tests/test_workflow.py`. Os testes usam
dados fictícios e armazenamento em memória.
