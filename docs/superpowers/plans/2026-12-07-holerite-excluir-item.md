# Plano: excluir holerite da galeria

## Etapas

1. Acrescentar um serviço HOLERITE isolado que reutilize a exclusão por ETag do serviço comum e invalide os dados em cache.
2. Conectar uma lixeira abaixo do lápis ao diálogo comum de confirmação e atualizar a galeria após a exclusão.
3. Aplicar estilo vermelho acessível ao botão no cartão de holerite.
4. Conferir diff, executar a trava de gestos e compilar o app.
5. Enviar a branch para revisão, aguardar CI e integrar a revisão aprovada; confirmar separadamente a publicação web/Windows, Android e iOS.

## Arquivos previstos

- `apps/energetico-mobile/src/chat/orders-gallery-data.js`
- `apps/energetico-mobile/src/ui/hr-payroll-gallery-view.js`
- `apps/energetico-mobile/src/ui/hr-payroll-gallery.css`

## Critérios de conclusão

- O controle fica abaixo do lápis em cada holerite.
- A exclusão só acontece após confirmação; cancelar preserva o registro.
- A galeria recarrega usando dados atuais após a exclusão.
- CI e os destinos de publicação solicitados concluem sobre a mesma revisão.
