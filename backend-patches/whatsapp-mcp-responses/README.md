# Consultas do MCP pelo WhatsApp

As mensagens de texto privadas do número autorizado são encaminhadas ao modelo OpenAI com as ferramentas MCP de consulta do Site Energético. O Site valida o token específico do canal, o vínculo com a conta Microsoft e a sessão conectada. O modelo consulta os dados reais e devolve um texto pelo gateway. O canal administrativo do aplicativo, os grupos, anexos de remetentes não vinculados e respostas a botões de operações existentes seguem seu encaminhamento habitual. Em caso de falha do MCP, a consulta informa a indisponibilidade.

O Site precisa estar publicado com `/api/whatsapp/mcp`, com a conta Microsoft vinculada pelo botão Vincular WhatsApp. As ferramentas de consulta são descobertas pelo modelo através do protocolo MCP. As ferramentas MCP do canal continuam sendo de leitura. A confirmação de edição de lançamento usa a galeria oficial da VM; a confirmação de uma proposta de criação inicia o formulário oficial de lançamento.

## Implantação

1. Na pasta protegida em `/var/lib/energetica-deploy`, instale os arquivos deste pacote e copie `backend-patches/provision-variation-changes/deployment_gate.sh` sem alterações.
2. Execute `python3 prepare_config.py` para instalar os dois tokens por entrada oculta e fixar o remetente autorizado. Os tokens permanecem no arquivo protegido da VM.
3. Execute `python -B -m unittest -v test_whatsapp_mcp` e verifique a consulta real usando `model_answer` sem enviar uma mensagem de teste.
4. Calcule os SHA-256 de `channel_bridge.py` nos dois roots `/opt/energetica-whatsapp` e `/home/opc/energetica-build`.
5. Execute `bash deploy.sh --check LIVE_SHA MIRROR_SHA`, depois `bash deploy.sh --apply LIVE_SHA MIRROR_SHA`. O instalador mantém as travas compartilhadas, drena conexões e verifica o serviço e os hashes instalados. Em caso de falha na instalação, restaura somente os bytes da própria alteração.

O arquivo de configuração não faz parte do repositório. O histórico recente de mensagens é mantido no SQLite protegido do serviço para dar contexto a perguntas seguintes e deduplicar retentativas do gateway.

Quando houver ambiguidade que os dados do MCP não resolvam, o atendimento devolve uma pergunta específica e usa a próxima mensagem para continuar. Uma pergunta de esclarecimento pode ser feita antes de acessar o MCP. Respostas factuais continuam exigindo consulta confirmada.

Para atualizar uma instalação existente, calcule os SHA-256 dos arquivos `worker/whatsapp_mcp.py` nos dois roots e execute `bash deploy.sh --check-update LIVE_SHA MIRROR_SHA`, seguido de `bash deploy.sh --apply-update LIVE_SHA MIRROR_SHA`.

Ao receber uma foto ou outro anexo no WhatsApp privado vinculado, o canal preserva os arquivos no repositório de mídias e registra o recebimento. A única resposta inicial é "O que deseja fazer com essa foto?", inclusive para vários anexos recebidos no mesmo evento. Quando o usuário responde, o canal recupera os anexos originais pelo recibo e verifica tamanho e SHA-256 antes de disponibilizar seu conteúdo ao modelo.

## Propostas de lançamentos

Pedidos explícitos de criação ou edição recebem uma imagem com a proposta. Em edição são exibidos o ID, os valores anteriores e os novos, além do total quando aplicável. A proposta é vinculada ao remetente e conversa, expira em 24 horas e pode ser confirmada por SIM ou pelo código específico. Uma proposta posterior substitui a anterior. O servidor exige a revisão apresentada para editar pela galeria e registra a confirmação antes da escrita. Em criação, SIM abre o formulário oficial e reaproveita as respostas identificadas, valida as opções e apresenta a imagem final antes de gravar. Caso faltem dados ou opções, o formulário os solicita. Não é feito um lançamento real nos testes.

## Análise de anexos

A resposta inicial de recebimento permanece uma única pergunta de texto. PDFs são disponibilizados ao modelo com o próprio arquivo, fotos e imagens com visão, documentos e planilhas compatíveis como arquivos, áudios com transcrição e vídeos com quadros amostrados e transcrição da fala quando disponível. Os conteúdos são associados à conversa privada do remetente. O histórico preserva a solicitação anterior mesmo depois de uma falha temporária, para permitir uma nova tentativa. Uma resposta que compara preços com a empresa exige consulta confirmada ao MCP, enquanto a leitura exclusiva de um anexo pode ser feita sem essa consulta. Os arquivos originais são preservados.

Uma solicitação explícita de provisão a partir dos documentos gera proposta por imagem com produtos, quantidades, preços e total. Após a confirmação, o formulário oficial recebe os dados propostos e os arquivos de origem selecionados e exige sua confirmação final antes de gravar a provisão.

## Recomendações e cadastros

Propostas de criação consultam os catálogos vigentes e o histórico de LANCAMENTOS. A identificação de produtos usa vizinhos próximos por similaridade TF-IDF, com restrições de equivalência de código e unidade. As sugestões de fornecedor, filial, etapa e conta usam votação ponderada pela frequência e recência dos lançamentos. A filial padrão do fornecedor é usada apenas quando existe no cadastro. Se não foi informado preço, o valor do último lançamento comparável pode ser sugerido com a referência histórica. Nenhum preço informado pelo usuário ou documento é substituído. Conversões de unidade só são feitas quando o fator é explícito, preservando o total.

A imagem identifica os valores canônicos e as referências usadas. Quando há código, unidade ou identidade ambígua, o usuário deve confirmar o cadastro correspondente. Se não houver item semelhante, o assistente pergunta se pode cadastrar o item; o SIM é vinculado à solicitação pendente, e o cadastro é feito pelo formulário oficial com confirmação final. Também é possível solicitar explicitamente um novo cadastro. A proposta financeira original é reavaliada após a conclusão do cadastro. Nenhuma proposta financeira avança se os cadastros validados tiverem mudado antes da confirmação.

O instalador inclui o módulo whatsapp_catalog_recommendations.py. Na primeira instalação, os hashes anteriores do módulo auxiliar são ausentes; nas atualizações seguintes, informe também HELPER_LIVE_SHA256 e HELPER_MIRROR_SHA256 ao executar deploy.sh.

## Status das tarefas agendadas

O assistente privado permite consultar pelo assunto, título ou listar todas as tarefas. O inventário inclui temporizadores do servidor em tempo real e duas fontes de tarefas Codex, publicadas pelo sincronizador local. A resposta usa diretamente os últimos resultados registrados, inclusive execuções sem notificação, com situação, horário e data da sincronização. A consulta não executa nem altera uma tarefa.

O computador publica o inventário local periodicamente com sync_scheduled_tasks.py e encaminha o snapshot das tarefas da nuvem quando disponível. Use Python 3.11+ com dateutil e tzdata e configure a identidade SSH já autorizada no arquivo sync-config.json fora do repositório. A publicação é atômica e o servidor valida a origem, os identificadores e a data. O resultado permanece consultável se o computador estiver offline, com a data da última sincronização. Em atualizações posteriores do pacote, informe também os hashes live e mirror de whatsapp_scheduled_tasks.py.

## Busca por correspondências aproximadas

Quando uma pesquisa exata não encontra registros, o assistente amplia a consulta com os indícios disponíveis, inclusive grafias alternativas, termos parciais e valores. Apresenta opções reais identificadas e pede ao usuário que escolha a correspondente.

A busca de uma provisão específica consulta diretamente os descritivos de todas as situações, incluindo vencimentos futuros e pagamentos já efetuados. Prioriza ID explícito, valor exato, proximidade de valor e semelhança de fornecedor, filial, produto, observações e data. Exibe o ID, fornecedor cadastrado, total do descritivo, vencimento, filial e diferenças pertinentes. A escolha de um registro é uma etapa de identificação e não efetua a baixa.

A consulta de provisões pesquisa também os descritivos já pagos e informa a situação e o valor atuais. A correspondência monetária é feita em centavos. Quando um descritivo de item único apresenta valor diferente e o fornecedor ou ID corresponde aos indícios, a consulta pode verificar versões recentes do item para identificar um valor anterior confirmado. A resposta informa a data da baixa quando registrada, preserva os valores atuais e não oferece uma nova baixa de uma provisão já paga.

## Desempenho

Consultas explícitas de tarefas e buscas simples de provisões são identificadas localmente e respondidas com os dados reais do servidor, sem uma consulta ao modelo. As demais consultas de texto usam um modelo menor, enquanto operações complexas ou que exigem a interpretação de mídias usam o modelo anterior.

O histórico textual é carregado primeiro. Os arquivos são verificados e disponibilizados somente quando a pergunta depende deles ou é um seguimento direto do recebimento. Se necessário, o modelo solicita ao servidor que recupere os anexos. A lista de ferramentas MCP é reutilizada por até cinco minutos para a mesma configuração autorizada; resultados de consultas não são reutilizados. A serialização das respostas é por remetente, evitando que chamadas externas segurem o bloqueio geral do registro de anexos.

As consultas individuais de status apresentam primeiro o resultado substantivo, mudanças ou ausência de novidades quando confirmada pelas execuções, e a data da última verificação. A sincronização local preserva a data inicial de uma sequência de resultados explícitos sem novidades e o resultado anterior para contextualizar verificações silenciosas. Horários agendados, frequência, fonte e data de sincronização aparecem somente quando solicitados.

## Consultas de DDA e anexos

O atendimento privado interpreta consultas por vencimento e solicitações de anexos dos DDAs como consultas financeiras, independentemente do agendamento dos lembretes. A pesquisa usa a mesma fonte autenticada e seleção de DDAs em aberto ou agendados usada pelos avisos de vencimento. Vencimentos podem ser consultados por dia, semana, mês ou intervalo. Ao solicitar os documentos, o canal baixa e entrega todos os anexos existentes nos itens encontrados, inclusive documentos fiscais, preservando os bytes e identificando o fornecedor e o valor. Nenhuma operação de pagamento é iniciada pela consulta.

Na atualização seguinte do pacote, informe também os hashes live e mirror de whatsapp_dda.py depois dos hashes de whatsapp_scheduled_tasks.py.

## Histórico e conversas abertas

A consulta de histórico apresenta os resultados anteriores disponíveis em ordem cronológica, consolidando verificações consecutivas sem novidades. O sincronizador local publica as execuções registradas e o receptor preserva resultados anteriores por ID e horário, inclusive para tarefas da nuvem. Uma continuação como "E o histórico anterior?" usa a última tarefa consultada; perguntas específicas sobre o processo recebem os dados de acompanhamento pertinentes.

Perguntas independentes de conhecimento geral são tratadas como uma nova intenção e podem ser respondidas sem uma consulta MCP. Pesquisas públicas explicitamente pedidas usam uma chamada separada, sem o histórico privado ou as ferramentas do Energético. As respostas sobre registros da empresa continuam exigindo fontes autenticadas e as confirmações existentes.

## Consulta genérica de bases de dados

O atendimento privado descobre dinamicamente as listas e bibliotecas visíveis no site SharePoint já autorizado. Permite listar bases, consultar campos, pesquisar registros, filtrar e contar, calcular agregações de campos numéricos, exportar resultados e receber arquivos vinculados. O modelo pode selecionar a base pelos nomes reais do catálogo; o servidor valida os campos e acessa os registros sem realizar gravações. Para contratos e documentos, a busca utiliza o tipo e os termos informados e entrega o arquivo localizado quando há uma correspondência inequívoca. Em bibliotecas muito grandes, a pesquisa usa o nome ou caminho do arquivo e pode exigir uma referência mais específica se o SharePoint limitar a consulta.

Nas atualizações seguintes, informe também os hashes live e mirror de whatsapp_database.py depois dos hashes de whatsapp_dda.py.

O índice privado SQLite FTS5 permite procurar termos e nomes de anexos nas bases e bibliotecas visíveis, inclusive quando o usuário desconhece a origem. A pesquisa aproxima grafias e usa o índice somente para identificar candidatos; os registros e nomes dos arquivos são relidos no SharePoint antes da apresentação. A resposta identifica a base e o ID, aceita a escolha numerada e permite continuar a consulta, receber o arquivo original ou pedir sua análise. As consultas estruturadas por filtros e os cálculos continuam usando os dados atuais da fonte.

O arquivo de índice fica em /var/lib/energetica-whatsapp/codex/database-search.sqlite3. Instale energetica-whatsapp-database-index.service e energetica-whatsapp-database-index.timer para atualizar a cada 30 minutos, com atualização somente das bases alteradas. A primeira execução deve ser concluída antes da ativação da consulta transversal. Em atualizações posteriores, acrescente os hashes live e mirror de whatsapp_database_index.py à chamada do instalador.

## Tabelas em imagens

Respostas tabulares são renderizadas em PNG com Pillow, mantendo os dados originais, os cabeçalhos, a ordem dos registros e o resumo em texto. As imagens são paginadas para manter a leitura e usam fonte DejaVu Sans, instalada no servidor. Listas de registros delimitadas também podem ser convertidas sem uma nova chamada ao modelo. Respostas curtas, solicitações de texto simples e falhas de renderização conservam o texto original. O histórico registra a resposta textual completa e os anexos originais continuam disponíveis.

Consultas diretas a listas e bibliotecas também produzem tabelas a partir dos campos reais do esquema. Os IDs, as opções de seleção e o indicador de anexos ficam visíveis; informações comuns podem aparecer no cabeçalho para reduzir repetição. Resultados em várias bases incluem a base e o ID de cada registro. Solicitações de texto simples conservam a listagem textual.

Em atualizações posteriores, acrescente os hashes live e mirror de whatsapp_tables.py depois dos hashes de whatsapp_database_index.py.

## Cálculos verificados

Contagens, somas, médias, mínimos, máximos e agrupamentos de registros são executados no servidor em Decimal. A consulta lê todos os itens da base com os campos necessários e confere quantidade, data de modificação e exclusão antes e depois da leitura. Divergências de leitura são repetidas uma vez e, se persistirem, o total fica sem confirmação. A soma agrupada é reconciliada com a soma geral. Valores ausentes ou filtros não verificáveis são sinalizados antes dos resultados parciais.

As quantidades são somadas independentemente da unidade registrada. A descrição informa quando há unidades diferentes ou ausentes e apresenta a composição do total; uma unidade só é atribuída a registros vazios quando o usuário a autoriza. Para lançamentos, o total financeiro utiliza quantidade × valor unitário + frete, arredondado por lançamento. A resposta mantém os filtros da consulta e o número de registros lidos e considerados.

O modelo seleciona o escopo e a operação de cálculo, e a resposta quantitativa é produzida pelos dados da fonte. Resultados do MCP que explicitamente indiquem falhas ou paginação incompleta recebem aviso antes das informações apresentadas.

## Histórico de preços em imagens

Comparações de cotações e pedidos de histórico de preço unitário consultam integralmente LANCAMENTOS, respeitando a filial e o período solicitados. As tabelas mostram as compras em ordem cronológica, com data, ID, cadastro de produto, fornecedor, quantidade, unidade e valor unitário. A célula em verde, identificada como MENOR, corresponde ao menor preço registrado do mesmo produto cadastrado e unidade, inclusive empates. Referências de especificações semelhantes são informadas separadamente, e registros com unidade ausente ou preço inválido permanecem visíveis sem serem usados como mínimos comparáveis.

Em atualizações seguintes, acrescente os hashes live e mirror de whatsapp_price_history.py depois dos hashes de whatsapp_tables.py.

## Inclusão de anexos por ordem explícita

Ordens privadas de adicionar um documento a um registro existente resolvem o destino pelo nome da base e ID e localizam o arquivo original em um registro de origem, no índice de pesquisa ou na mídia recebida pelo WhatsApp. Quando a origem é única e exata, a inclusão é executada diretamente; opções ambíguas ficam disponíveis para seleção. A operação preserva todos os arquivos anteriores e verifica os bytes gravados por SHA-256. Conteúdo idêntico já vinculado é reconhecido em uma nova tentativa, e colisões de nome com conteúdo distinto recebem um nome de cópia. A confirmação de conclusão é armazenada no histórico e pode ser verificada novamente quando o usuário perguntar se a ação foi feita.

Em atualizações seguintes, acrescente os hashes live e mirror de whatsapp_attachment_actions.py após os hashes de whatsapp_price_history.py.

## Cadastro de novos documentos pelo WhatsApp

O novo cadastro em DOCUMENTOS é preparado com os dados existentes da pessoa, do contrato, da filial, do imóvel e do tipo de documento, vinculando os bytes originais do arquivo recebido. A proposta persistente é apresentada em imagem e aceita confirmação por texto ou resposta à mensagem, mesmo após uma resposta inválida. Após a confirmação, o servidor cria ou retoma o registro por uma chave determinística, verifica o anexo pelo conteúdo e somente então grava a situação SUBMETIDO. Documentos idênticos no mesmo vínculo são reconhecidos sem criar uma duplicidade.

Em atualizações seguintes, acrescente os hashes live e mirror de whatsapp_document_creation.py depois de whatsapp_attachment_actions.py.

## Histórico integral das fontes acompanhadas

Pedidos sobre todos os andamentos, todas as movimentações ou o histórico desde o início consultam os eventos da fonte acompanhada, quando disponíveis, além do estado atual e dos documentos relevantes. O histórico das verificações agendadas permanece acessível quando especificamente solicitado. As tarefas de acompanhamento podem atualizar um arquivo privado subject-history/<ID>.json com a cronologia verificada; o sincronizador publica esses dados preservando eventos históricos por chave. Na ausência de dados integrais da fonte, a resposta identifica o alcance dos registros disponíveis.

Perguntas específicas, por exemplo quem recebeu o processo, quando foi protocolado, quantos andamentos ocorreram ou o que consta pendente, usam o histórico da fonte como evidência e recebem uma resposta ao detalhe solicitado.
