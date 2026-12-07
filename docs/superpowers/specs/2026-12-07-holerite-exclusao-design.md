# Exclusão de holerites semanais

## Objetivo

Permitir excluir um registro da galeria de holerites semanais com confirmação explícita.

## Comportamento

- Exibir um botão de lixeira abaixo do lápis no conjunto de ações de cada holerite.
- Ao ativar a lixeira, abrir o diálogo de confirmação já usado pelas galerias, mostrando os dados do holerite.
- Cancelar ou fechar o diálogo mantém o registro. Confirmar exclui o item e atualiza a página da galeria.
- Usar o serviço seguro de exclusão da lista HOLERITE, que busca a versão atual do item antes de excluir.
- Não alterar o fluxo especial de edição de holerites nem as demais galerias.

## Interface

Reutilizar `createGalleryRecordActions` com apenas a ação `trash`. Acrescentar a ação ao mesmo trilho vertical da galeria semanal, depois do botão de edição, e aplicar estilo vermelho restrito aos cartões de holerite.

## Dados e concorrência

Criar um serviço de dados dedicado para exclusão HOLERITE usando `createGalleryRecordData` em modo somente metadados. Após excluir, invalidar os snapshots HOLERITE para que a galeria seja recarregada do SharePoint. A confirmação usa os dados visíveis do registro para identificar funcionário, semana, data e total.

## Validação

Executar a trava `guard:signature-gestures` e a compilação do app. A validação automatizada de impacto ocorre no workflow da pull request antes de integrar e publicar.
