# Download de PDFs da galeria RHID

## Intenção

Permitir baixar um único PDF com os documentos já disponíveis para os fornecedores que aparecem na galeria mensal RHID, facilitando a coleta de assinaturas sem criar documentos para outros fornecedores.

## Comportamento

- Mostrar `Baixar todos` ao lado de `Adicionar fornecedores` na galeria mensal de assinatura.
- Considerar somente os registros já carregados e visíveis nessa galeria.
- Para cada fornecedor, incluir o PDF original quando `original` estiver disponível e o PDF assinado quando `signedAttachment` estiver disponível. Um fornecedor pode contribuir com zero, um ou dois arquivos.
- Manter a ordem da galeria e, dentro de cada fornecedor, incluir primeiro o original e depois o assinado.
- Juntar páginas com `pdf-lib` e exportar um único PDF com `native.exportMedia(..., { download: true })`, que usa o download do navegador ou o seletor de destino nativo.
- Desabilitar a ação quando nenhum PDF estiver disponível. Se um arquivo existente não puder ser baixado ou lido, não exportar um PDF parcial e informar o erro.

## Fora do escopo e restrições

- Não criar itens RHID, originais, assinaturas ou anexos.
- Não pesquisar nem incluir fornecedores que não constam na lista carregada.
- Não alterar status, itens ou anexos no SharePoint.
- Não adicionar a ação ao arquivo histórico de assinados, cujo cabeçalho não oferece `Adicionar fornecedores`.
- Não alterar os blocos protegidos de gesto de assinatura.

## Abordagens consideradas

1. Mesclar os PDFs no cliente com `pdf-lib` e usar a exportação existente da plataforma. Reutiliza a biblioteca instalada, preserva o armazenamento original e funciona no navegador e no app nativo.
2. Criar uma API no servidor para baixar e mesclar os arquivos. Exigiria novo serviço e permissões para o mesmo conjunto de anexos.
3. Abrir uma prévia dos arquivos e exigir exportação manual. Adicionaria etapas e não entrega diretamente o PDF consolidado pedido.

## Decisão de implementação

Usar a primeira abordagem. O serviço de dados RHID fará a composição somente das fontes indicadas pelos registros atuais; a galeria controla estado, mensagens e disponibilidade do botão; o controlador encaminha o resultado para a exportação comum de plataforma.
