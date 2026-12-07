# RHID mensal: geração e assinatura

## Objetivo

Exibir um botão vermelho RHID abaixo de Presenças no menu inicial. Em cada dia 1º ele inicia a competência anterior; em dezembro de 2026, permite gerar a própria competência para testes. A geração cria um registro e um PDF original por fornecedor selecionado. Enquanto houver documento pendente, o botão abre uma galeria para consulta e envio do PDF assinado. Quando todos os documentos daquela competência estiverem assinados, o botão deixa de aparecer até a próxima competência.

## Armazenamento e concorrência

A lista pessoal SharePoint `RHID RELATORIOS MENSAIS` guarda `Title` como chave única `AAAA-MM|ID_FORNECEDOR`, `FORNECEDOR`, `COMPETENCIA` e `STATUS`. Cada linha tem anexo `rhid-original-AAAA-MM-ID.pdf` e, após upload, `rhid-assinado-AAAA-MM-ID.pdf`. O cliente verifica a lista inteira, não apenas uma página, confirma anexos após cada gravação e não duplica a linha em retomadas. O status `ASSINADO` só é escrito depois do anexo assinado estar confirmado.

## Interface

O popup de relatório mensal existente continua responsável pelos filtros e pela consulta RHID. O botão novo usa o mês anterior no fluxo regular, mas dezembro de 2026 está disponível agora. O PDF de cada fornecedor usa o renderizador existente, preservando os campos de assinatura. A galeria mostra os pendentes, deixa visualizar/baixar o original e receber PDF assinado. Erro de leitura ou gravação mantém o botão visível e mostra a falha, sem inferir conclusão.

## Abordagens

- **SharePoint pessoal:** acompanha as bases de RH e funciona nas três plataformas com a sessão Microsoft atual. Escolhida por evitar um novo serviço e preservar anexos junto ao registro.
- **SQLite na VM:** permite transações fortes, mas acrescenta rota, autorização, implantação e backup de serviço para dados de RH.

## Verificação

Validar competência, paginação, criação repetida, upload interrompido, PDF por fornecedor, galeria e visibilidade do botão. Executar a trava de assinatura, testes focados, build PWA e CI; verificar Pages, Play interno e TestFlight por revisão.
