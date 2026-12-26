export function legal(calc,cases){
  const j='Direito processual marítimo',l='Legislação',a='Amazônia Azul'
  const tm='VII.8 · Lei 2.180/1954, '
  const lest='IV.1 e IV.15 · Lei 9.537/1997, com a Lei 14.813/2024 · '
  cases(j,'tm-classifica',tm+'arts. 14 e 15 · acidentes e fatos','O encarregado do inquérito examinou três relatos. Qual o enquadramento específico de cada um, na ordem, pelos arts. 14 e 15 da Lei Orgânica do Tribunal Marítimo?',`
A embarcação perde a flutuabilidade e vai a pique em alto-mar|naufrágio|a submersão do casco caracteriza acidente
O casco toca o baixo e ali fica preso sem intenção da equipe|encalhe|a imobilização involuntária sobre o fundo é acidente
Ocorre choque entre duas embarcações em movimento|abalroação|o contato se dá entre embarcações
O costado atinge uma estrutura fixa do cais|colisão|o objeto atingido é uma estrutura portuária fixa
Uma ruptura no casco estabelece comunicação não controlada entre o mar e o porão|água aberta|a via de ingresso de água caracteriza o acidente
Há liberação súbita e violenta de energia por sobrepressão, com ruptura do vaso|explosão|o rompimento por expansão abrupta é o evento descrito
O isolamento do painel queima e as chamas se propagam no compartimento|incêndio|a combustão fora de controle está na relação de acidentes
Em emergência o comandante põe deliberadamente o navio na praia para evitar que afunde|varação|a intenção de colocar o casco em terra distingue o caso do encalhe fortuito
O navio entra por necessidade em porto não previsto na viagem|arribada|a escala extraordinária caracteriza o acidente indicado
Para aliviar a embarcação em risco lançam deliberadamente parte da carga ao mar|alijamento|o ato voluntário recai sobre o peso transportado
Uma falha no sistema de governo põe o navio em risco, ainda sem choque|avaria perigosa|o art. 14 inclui defeitos que ponham em risco os bens protegidos
O casco é empregado em serviço incompatível com suas características construtivas|impropriedade para o serviço|é fato da navegação ligado à inadequação do meio
A guarnição é insuficiente para o serviço necessário|deficiência da equipagem|o art. 15 inclui deficiência de pessoal como fato
O navio desvia do itinerário estabelecido e esse desvio é o objeto da apuração|alteração da rota|a hipótese está relacionada entre os fatos da navegação
O peso foi avaliado incorretamente e criou risco à expedição|má estimação da carga|o perigo resultou do erro de avaliação da carga
O comandante se nega sem justificativa a auxiliar um navio em perigo, embora possa fazê-lo|recusa de socorro|o art. 15 enquadra a omissão injustificada como fato da navegação
O casco é utilizado deliberadamente na prática de contravenção penal|emprego ilícito|o uso da embarcação é a conduta enquadrada no art. 15, alínea f`)
  cases(j,'tm-processo',tm+'arts. 13, 16, 18, 22, 33–35, 41–42, 60, 66 e 70–74','Na tramitação de três expedientes, escolha os institutos ou agentes que correspondem a cada providência.',`
Recebe a notícia do evento e instaura o inquérito marítimo administrativo do art. 33|Capitania dos Portos|a apuração local antecede o julgamento no Tribunal
Julga acidentes e fatos da navegação e propõe medidas preventivas|Tribunal Marítimo|o art. 13 distingue o julgamento técnico da investigação inicial
Órgão que examina os autos após a vista prevista no art. 42 e pode promover a acusação pública|Procuradoria Especial da Marinha|a atuação ministerial não se confunde com o voto dos julgadores
Determina de ofício diligência para esclarecer a causa antes de pedir julgamento|juiz relator|a faculdade está no art. 66, alínea b
Em caso de empate na votação é chamado a desempatar|presidente do Tribunal|o art. 70 define o voto de desempate
Executa os serviços processuais, técnicos e administrativos mencionados no art. 32|Secretaria do Tribunal|é o órgão de apoio à atividade processual
A questão técnica já decidida no Tribunal chega a um juiz e se discute a possibilidade de nova análise|reexame judicial|o art. 18 confere presunção relativa, admitindo reexame
O interessado promove a abertura do processo na hipótese autorizada pelo art. 41, parágrafo primeiro|iniciativa da parte|a representação deve respeitar a hipótese e a fase legais
O colegiado resolve instaurar o processo por decisão própria|iniciativa do próprio Tribunal|é a terceira via do art. 41
Duas capitanias competentes tomam conhecimento do mesmo caso e é preciso fixar a que prossegue pela precedência do ato|prevenção|o art. 34 disciplina o concurso de competências
Um evento é de conhecimento geral e se discute se exige demonstração nos autos|fato notório|o art. 60 dispensa prova dessa categoria
O colegiado conclui que precisa esclarecer outro ponto antes de decidir|conversão em diligência|o art. 72 permite nova instrução em vez de decidir com lacunas
Formalização escrita da decisão colegiada a ser publicada em sessão|acórdão|o art. 73 trata da publicação dessa decisão
Solicitação, pelo órgão julgador, de providências instrutórias a outra autoridade na forma do art. 16, b|delegação de instrução|é possível delegar a instrução sem transferir o julgamento
Manutenção do cadastro geral dos gravames que pesam sobre navios brasileiros|registro de ônus|a atribuição registral consta do art. 13, II, b
Apuração para descobrir a origem e o encadeamento do evento e indicar medidas para evitar repetição|análise causal e prevenção|essas dimensões estão entre as competências do art. 13
Ao dosar uma sanção examinam-se antecedentes, intensidade do dolo e consequências|individualização da pena|o art. 127 orienta a escolha e a quantificação da pena`)
  cases(j,'tm-recursos',tm+'arts. 106 a 115, 127 e 128 · recursos e execução','Aplique a Lei 2.180/1954 aos expedientes a seguir. Selecione na ordem a medida ou o efeito especificamente descrito.',`
Decisão final de mérito impugnada exclusivamente por prova posterior ao encerramento da fase probatória|embargos de mérito|a prova posterior é uma hipótese do art. 106
No recurso do art. 106 fundado apenas em falta de unanimidade, qual é o limite do debate|matéria divergente|a impugnação fica circunscrita ao desacordo entre os julgadores
Prazo legal no art. 107 para os embargos à decisão final de mérito, após publicação oficial|dez dias|o art. 107 conta os dias subsequentes ao da publicação
Ato do juiz que nega inquirição e é atacado com base no art. 111, I, b|agravo|a recusa de meio de prova integra as decisões agraváveis
A decisão do agravo deve ficar adstrita à parte questionada|limitação objetiva|o art. 112 circunscreve o julgamento ao ponto impugnado
No agravo suspende-se apenas o ponto atingido pela impugnação|efeito suspensivo parcial|o art. 112, parágrafo primeiro, preserva o restante
Prazo expresso para interposição do recurso previsto no art. 112, parágrafo segundo|cinco dias|trata-se do prazo específico do agravo
É preciso integrar uma decisão com ponto omitido, sem rediscutir o acerto do mérito|embargos de declaração|o art. 113 prevê o saneamento da omissão
Prazo expresso em horas do art. 113 a contar da publicação oficial|48 horas|esse prazo se refere ao recurso de esclarecimento
Duas proposições da decisão são logicamente incompatíveis|contradição|o vício está na incompatibilidade interna de enunciados
A decisão permite duas interpretações distintas para a mesma determinação|ambiguidade|o texto comporta mais de um sentido
Trecho ininteligível da fundamentação impede saber o que foi determinado|obscuridade|a falta de clareza impede compreender a decisão
Documento a expedir para cumprimento do julgado conforme o art. 115|guia de sentença|a execução exige a comunicação formal à autoridade competente
Se só há atenuantes, a pena de multa pode ser substituída pela sanção do art. 128|repreensão|trata-se de faculdade do Tribunal, não de anulação do fato
Identificação da sanção cabível entre as previstas alternativamente pelo legislador|escolha da espécie de pena|o inciso I do art. 127 trata da seleção da pena
Definição do montante dentro das balizas da sanção já escolhida|quantificação da pena|o inciso II do art. 127 cuida da quantidade`)
  cases(l,'lesta',lest+'arts. 2º a 11 · LESTA e atribuições','Numa vistoria foram separados três apontamentos. Aponte o instituto ou agente da LESTA correspondente a cada descrição.',`
Pessoa com habilitação certificada para operar embarcação em caráter profissional|aquaviário|a profissionalidade distingue a categoria do amador
Pessoa habilitada para operar embarcação em caráter não profissional|amador|a habilitação aqui não é para exercício profissional
Pessoa que arma em seu nome e sob sua responsabilidade para emprego comercial|armador|a armação não exige que se confunda com o proprietário
Responsável pela operação e manutenção do navio em segurança, investido do comando|comandante|a autoridade de bordo é exercida mesmo com assessoramento
Profissional aquaviário não tripulante que presta a assessoria local de navegação embarcado|prático|a atividade é de assessoramento especializado
Pessoa que trabalha como profissional não aquaviário em serviço eventual a bordo sem exercer a navegação|profissional não tripulante|a atividade a bordo não a torna tripulante de navegação
Conjunto mínimo de tripulantes necessário à operação segura|tripulação de segurança|não equivale automaticamente ao total de pessoas a bordo
Área geográfica delimitada por dificuldades locais de movimentação que exigem a assessoria prevista na LESTA|zona de praticagem|a delimitação é geográfica e funcional
Representante da Autoridade Marítima que investiga evento local mediante inquérito previsto na lei do TM|capitania competente|é a instância de apuração administrativa
Exame pericial de conformidade do casco e das condições regulamentares por técnico habilitado|vistoria|a verificação técnica segue os requisitos da norma
Fiscalização administrativa do cumprimento das normas de segurança, habilitação e prevenção da poluição|inspeção naval|fiscaliza o cumprimento das exigências da Autoridade Marítima
Sistema de elementos visuais e gráficos para identificação de perigos e vias de navegação|sinalização náutica|os sinais auxiliam a condução segura
Pessoa a bordo transportada sem integrar a tripulação nem as categorias profissionais de serviço|passageiro|não desempenha as funções da guarnição
Comunicação do comandante à Autoridade Marítima sobre acidente na jurisdição brasileira|dever de informar|a obrigação independe de uma condenação posterior
Navegação praticada em áreas abrigadas como rios, lagos e canais, na divisão legal|navegação interior|a classificação decorre do ambiente definido na LESTA
Navegação realizada em águas marítimas desabrigadas|navegação de mar aberto|a definição abrange condições de exposição marítima`)
  cases(l,'portos','IV.20 · Lei 12.815/2013 · capítulos I, IV e VIII','Ao ler três trechos de um estudo de exploração portuária, identifique as figuras da Lei dos Portos.',`
Bem público aparelhado cujo tráfego e operações estão sob jurisdição de autoridade portuária|porto organizado|a instalação organizada está sujeita à administração portuária
Delimitação por ato do Executivo incluindo instalações e infraestrutura de proteção e acesso do porto organizado|área do porto organizado|o perímetro formal define sua abrangência
Exploração indireta do próprio porto organizado por contrato por prazo determinado|concessão|o objeto é o porto organizado
Cessão onerosa de área e infraestrutura públicas dentro do porto organizado para exploração por prazo certo|arrendamento|o contrato tem por objeto uma área interna
Outorga para explorar instalação portuária fora da área do porto organizado por contrato de adesão|autorização|é o instrumento típico das instalações externas
Instalação autorizada fora da área do porto organizado destinada à movimentação portuária própria do terminal privado|terminal de uso privado|sua exploração depende de autorização
Pessoa jurídica pré-qualificada para movimentar passageiros ou carga dentro do porto organizado|operador portuário|a pré-qualificação é um dado distintivo
Administração do porto organizado assim denominada pela lei|autoridade portuária|gerencia o porto e fiscaliza as operações de sua competência
Operação de engenharia para aprofundar, manter ou ampliar áreas aquaviárias mediante remoção de material do fundo|dragagem|a obra altera ou recupera a seção navegável
Instalação autorizada usada exclusivamente para transbordo em navegação interior ou cabotagem nos termos legais|estação de transbordo de cargas|a finalidade exclusiva distingue a instalação
Instalação autorizada que movimenta passageiros ou mercadorias em embarcações de navegação interior de pequeno porte nos termos legais|instalação portuária pública de pequeno porte|a lei define o tipo pela função e área de operação
Instalação para embarque, desembarque e trânsito de passageiros, tripulantes e bagagens de turismo|instalação portuária de turismo|a finalidade inclui os serviços acessórios ao passageiro
Transferência da administração e exploração do porto organizado a ente federativo mediante convênio|delegação|o instrumento legal é convenial
Ato da administração portuária para habilitar previamente quem realizará a operação portuária|pré-qualificação|a verificação antecede a atuação do operador
Instrumento para exploração de instalação portuária celebrado sob regime de autorização|contrato de adesão|é o vínculo formal decorrente da autorização
Conjunto de obras e serviços federais de aprofundamento e conservação dos acessos no capítulo VIII|Programa Nacional de Dragagem II|a iniciativa contempla os acessos aquaviários e sua manutenção`)
  cases(l,'trafego','IV.1 a 22 · NORMAM-311, 204, 302 e 602 · LESTA · RLESTA · Lei 2.180/1954','Escolha para cada encaminhamento o diploma ou instrumento especificamente solicitado.',`
Localizar a lei federal de segurança do tráfego aquaviário, inclusive definições do comandante|Lei 9.537/1997|é a LESTA
Consultar o decreto que regulamenta a LESTA|Decreto 2.596/1998|é o RLESTA
Identificar a lei de janeiro de 2024 que alterou a disciplina da praticagem|Lei 14.813/2024|a reforma modificou a LESTA
Conferir a disciplina técnica da DPC para o serviço de praticagem|NORMAM-311|trata do serviço e da habilitação do prático
Pesquisar a norma de tráfego e permanência nas águas jurisdicionais brasileiras|NORMAM-204|organiza os requisitos de tráfego e permanência
Consultar o tratamento administrativo do inquérito de acidentes e fatos da navegação pela DPC|NORMAM-302|é a norma dedicada aos inquéritos administrativos
Consultar a norma específica da DHN para o serviço de tráfego de embarcações|NORMAM-602|é a referência de VTS
Localizar o diploma de organização e competência do Tribunal Marítimo|Lei 2.180/1954|a lei orgânica traz as competências técnicas e registrais
Encontrar a lei federal sobre exploração de portos e instalações de 2013|Lei 12.815/2013|disciplina a atividade portuária
Achar a norma específica para emprego da folga dinâmica abaixo da quilha|NORMAM-224|a norma trata do controle da folga durante o trânsito
Consultar a publicação da DPC sobre cerimonial da Marinha Mercante|NORMAM-112|reúne os procedimentos de cerimonial indicados no anexo
Localizar a convenção que disciplina os encontros para evitar abalroamentos|COLREG 1972|o regulamento contém as regras de manobra e sinais
Localizar a recomendação para procedimentos, treinamento e certificação de práticos que não os de alto-mar|Resolução IMO A.960(23)|a recomendação abrange o intercâmbio de informações com o comandante
Buscar o diploma de 1987 que dispõe sobre a Procuradoria Especial da Marinha|Lei 7.642/1987|a lei trata do órgão de representação perante o Tribunal
Consultar a lei de 1988 sobre o registro da propriedade marítima|Lei 7.652/1988|separa-se o registro da propriedade dos procedimentos de investigação
Consultar o artigo da lei complementar sobre as atribuições subsidiárias particulares da Marinha|LC 97/1999, art. 17|o dispositivo organiza incumbências específicas da Força`)
  cases('Praticagem','pratico',lest+'arts. 12 a 15 · NORMAM-311/DPC · IMO A.960(23)','Na preparação de uma escala, qual componente ou princípio se aplica a cada caso?',`
Orientação especializada a quem conduz o navio por causa de peculiaridades locais|assessoria ao comandante|a prestação auxilia o comando sem substituí-lo
Transporte dedicado a embarcar e desembarcar quem presta a assessoria|lancha de prático|o meio realiza a transferência física
Estação de apoio à execução e coordenação dos serviços na zona|atalaia|integra a estrutura do serviço
Escala que ordena a alocação dos práticos na zona|rodízio único|a distribuição obedece à escala da zona
Conclusão do percurso mínimo de manobras exigido para continuar habilitado|manutenção da experiência recente|a frequência é um dos requisitos para conservar a habilitação
Avaliação exigida antes de dispensar o uso de prático em hipótese legal de dispensa do comandante|análise de risco|é preciso demonstrar que o risco não será aumentado
Dever de assegurar acesso contínuo à assessoria em sua área de prestação|disponibilidade permanente|a lei classifica o serviço como essencial
Conversa inicial sobre calados, propulsão, limitações e a manobra prevista|intercâmbio comandante–prático|reúne capacidades do navio e o plano local
Tripulação confronta o deslocamento real com o acordado mesmo com profissional local a bordo|monitoramento pela equipe|a presença do prático não afasta a vigilância do passadiço
Candidato já habilitado na categoria de aprendizagem que cumpre o programa de qualificação na zona|praticante de prático|está em fase de desenvolvimento supervisionado
Escada e arranjo preparados para a passagem do profissional entre as duas embarcações|dispositivo de transferência|o arranjo deve ser apropriado ao embarque e desembarque
Área geográfica com características que justificam assistência especializada ao tráfego|zona de praticagem|as peculiaridades locais justificam a delimitação`)
  cases(a,'mar', 'VII.7.5 · Direito do mar · Stopford, cap. 16.4 · Lei 8.617/1993, arts. 1º a 14','No contexto dos direitos do Estado costeiro, relacione as três situações brasileiras. Distâncias a partir das linhas de base e sem delimitação com outro Estado.',`
Faixa até 12 milhas marítimas em que a soberania se estende ao espaço aéreo sobrejacente|mar territorial|a soberania abrange também o leito e o subsolo
Faixa além do mar territorial até 24 MN para fiscalização aduaneira, fiscal, sanitária e de imigração|zona contígua|tem competências de controle específicas
Área além do mar territorial até 200 MN para fins de aproveitamento de recursos da coluna d’água|ZEE|exercem-se direitos econômicos e não soberania plena sobre a navegação
Leito e subsolo do prolongamento natural além do mar territorial, segundo os critérios convencionais|plataforma continental|seus direitos não transformam a coluna de água em território
Trânsito contínuo e rápido, não prejudicial à paz, boa ordem ou segurança do costeiro, pelo mar territorial|passagem inocente|o instituto qualifica a travessia no mar territorial
Exploração de minerais do leito da plataforma pelo Estado costeiro, independentemente de proclamação|direitos soberanos exclusivos sobre o leito|o aproveitamento do fundo não depende de ocupação
Limite interior a partir do qual são medidas as extensões das zonas marítimas|linha de base|não se contam as faixas a partir da borda da zona anterior
Águas situadas do lado de terra da linha de base do mar territorial|águas interiores|em regra situam-se aquém da linha de base
Embarcação que arvorou a bandeira de determinado país: em que qualidade este atua sobre ela?|Estado de bandeira|o vínculo decorre da nacionalidade da embarcação
País que exerce fiscalização na escala de um navio estrangeiro por sua condição de anfitrião do porto|Estado do porto|o vínculo é a escala em instalação sob sua jurisdição
Espécies vivas imóveis sobre o fundo no estágio de captura ou dependentes de contato físico constante com ele|espécies sedentárias|integram o regime dos recursos da plataforma
Manutenção da circulação internacional de navios na ZEE de outro Estado conforme a Convenção|liberdade de navegação|a exploração econômica exclusiva não bloqueia o trânsito lícito`)
}
