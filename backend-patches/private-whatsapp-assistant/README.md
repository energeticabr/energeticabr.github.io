# Assistente privado do WhatsApp Energético

Candidato de integração para o gateway existente da Energética. **Não é um
novo número, não cria sessão WhatsApp, não modifica o plugin publicado e não
é um instalador da VM.** O código ativo do gateway e do bridge reside na VM
privada e precisa ser reconciliado antes da instalação.

## Escopo e autorização

A função nova aceita mensagens de texto apenas no chat direto do proprietário,
recebidas pela sessão autenticada do número empresarial configurado.
Ela rejeita grupos, mensagens próprias, remetentes não autorizados, identidades
LID não resolvidas, eventos sem comprovação do transporte e identidades
Microsoft que não correspondem ao usuário vinculado. Não consulta o modelo,
SharePoint ou Sicoob antes dessa verificação. O destino de saída é sempre o
número autorizado, nunca um número citado no texto nem sugerido por um modelo.

O número de cada conta, o objeto Microsoft Entra e o e-mail do proprietário
devem ser configurados **privadamente**, por quem administra a VM, após
confirmar a identidade. Não comitar números de telefone, tokens, segredos de
sessão, OIDs ou dados operacionais.

O assistente é só de leitura. Os fluxos anteriores de holerite, recebimento,
assinatura, avisos e demais comunicações devem ser preservados. Não transformar
a autorização do novo assistente em bloqueio de outras automações legítimas.

## Pontos de integração no código privado

1. Inspecionar o tratamento de `events.Message` no gateway Whatsmeow ativo e
   sua identidade de sessão, antes da chamada ao motor. Confirmar o telefone
   real da conexão empresarial e a vinculação do telefone do usuário. Para LID
   usar apenas uma resolução já autenticada e verificável pela sessão, com
   rejeição de ambiguidades; jamais interpretar o identificador como telefone.
   Não aceitar um JSON arbitrário como prova de origem. Manter o recebimento
   de recibos e ações já existentes intacto.
2. Criar a configuração protegida do assistente com os números E.164 (sem
   separadores, código do país incluso), e-mail e OID real da conta Microsoft
   já autorizada. Essa vinculação deve ser confirmada pelo mecanismo de
   autenticação da VM; a igualdade de um e-mail fornecido pelo solicitante não
   constitui autenticação. Desativar o assistente se a configuração faltar.
3. Adaptar o evento autenticado para `TrustedInbound` e instanciar `Binding`
   com a configuração protegida. Incluir o hook `dispatch_message` somente no
   caminho do assistente; mensagens de outros números não são processadas pelo
   novo assistente. O gateway fornece `claim_message` com deduplicação atômica
   e durável no diário de eventos, e `send_private_reply` que valida a conversa
   de destino da mesma sessão e registra a confirmação real. Não criar uma
   rota HTTP pública que aceite identidade, telefone ou transporte verificado
   do corpo da solicitação.
4. Fornecer `verify_microsoft` que valide a identidade e sessão reais do dono,
   e `call_authorized_bridge(identity, request)` que utilize o caminho já
   existente do bridge com o controle de acesso Microsoft, sem token mestre
   nem passagem de identidade fabricada pelo cliente. Use
   `make_dispatcher(call_authorized_bridge)` como `invoke_read_tool`.
   Nenhuma permissão adicional de SharePoint deve ser concedida ao assistente.
5. Instalar junto à rota nativa de consolidação `launch_gallery/report` da
   alteração MCP #1737 (se ainda não implantada). O adaptador usa os mesmos
   nomes e ações de leitura do plugin Energético; em consulta de preço ambígua,
   solicita o nome cadastrado exato para evitar misturar itens.
6. A primeira versão reconhece consultas comuns em português e comandos
   explícitos por uma seleção determinística. Pode ser conectado um modelo
   opcional de interpretação estruturada de intenção, com credenciais
   autorizadas e cobrança previamente definida; as únicas saídas aceitas
   pelo assistente são os onze nomes de leitura e os argumentos validados.
   O modelo não recebe dados nem credenciais nesta etapa e não tem acesso
   direto ao transporte, shell ou funções de gravação. Áudio, documentos,
   respostas com arquivos e operações destrutivas não integram este candidato.

## Instalação e validação

Este pacote é um componente da integração, não altera arquivos remotos por si
só. A revisão atual dos fontes privados, as travas de implantação, o mapeamento
de identidade, o método de deduplicação e o hook real devem ser inspecionados
antes de criar o patch aplicável ao gateway e ao bridge. Preservar o backup,
os serviços existentes e a reversão sob os mesmos gates documentados nas
implantações anteriores. Não reiniciar a sessão WhatsApp sem validar o impacto.

Testes locais: `python -B -m unittest -v`. Usam números sintéticos e callbacks
simulados; não enviam WhatsApp nem leem registros financeiros reais.

Depois da instalação real, realizar testes em um chat privado do proprietário
(consulta de leitura sem alteração), um remetente de teste não autorizado
(sem resposta do assistente), grupo, reexecução de evento, sessão Microsoft
revogada e as automações legadas. Só confirmar a ativação após verificar o
número empresarial conectado, o vínculo do proprietário e o envio real.
