import { format as f } from './banco.js'

export function bridge(calc,cases){
  const env='VII.6 · Decreto 2.508/1998 · MARPOL 73/78, com emendas · '
  const p='Fatores humanos',e='Meio ambiente'
  cases(p,'fadiga','VII.5.1–5.2 · IMO MSC.1/Circ.1598, Guidelines on fatigue · Livingstone, Shiphandling the Beautiful Game, caps. 1, 3, 11 e 12','No debriefing de uma manobra, identifique a vulnerabilidade ou a defesa mais diretamente descrita em cada episódio.',`
O oficial dormiu apenas três horas na noite anterior; qual é o fator imediato de fadiga?|restrição aguda de sono|a oportunidade de recuperação foi insuficiente na última noite
Por várias semanas a equipe vem reduzindo o sono uma hora a cada noite|dívida cumulativa|pequenos déficits repetidos podem se acumular
Mesmo com descanso prévio regular, o estado de alerta cai na madrugada pelo relógio biológico|baixa circadiana|o horário biológico influencia o desempenho
Ao despertar de cochilo profundo há desorientação temporária antes de assumir o posto|inércia do sono|o desempenho pode demorar a retornar após acordar
Em segundos de desconexão involuntária o vigia não percebe uma chamada, depois retoma a tarefa|microssono|há uma breve intrusão de sono na vigília
Numa sequência de horas de monitoramento sem estímulos novos o oficial deixa de perceber sinais raros|decréscimo de vigilância|a baixa demanda sustentada também pode reduzir a atenção
O oficial precisa atender três chamadas simultâneas enquanto faz a mudança de rumo e atualiza o plano|sobrecarga de tarefas|as demandas excedem os recursos disponíveis
Uma mensagem particular desvia o olhar e interrompe a sequência da manobra|distração externa|a fonte concorrente não faz parte da tarefa imediata
O oficial fixa-se no alarme do ecobatímetro e deixa de observar todo o tráfego à frente|visão em túnel|a atenção se estreita em torno de um único estímulo
O prático só aceita marcações que confirmam sua suposição inicial e descarta as divergentes|viés de confirmação|a busca de prova é seletiva
Mesmo com balizas em posição incompatível, a equipe dá preferência automática à derrota sugerida pelo equipamento|viés de automação|a recomendação eletrônica prevalece indevidamente sobre a evidência conflitante
O tripulante identifica risco mas se cala apenas por medo da hierarquia|gradiente de autoridade excessivo|a assimetria de posição bloqueou a comunicação
O comandante distribui chamadas e mantém um oficial livre para avaliar a situação externa|divisão de carga de trabalho|a alocação explícita protege a tarefa crítica
O timoneiro repete a ordem recebida, o emissor verifica e o cumprimento é informado|circuito fechado|a confirmação permite detectar divergências de entendimento
O comandante reavalia a continuação apesar do custo já incorrido e pergunta qual evidência mudaria sua decisão|revisão de premissas|o teste deliberado de hipóteses evita persistência injustificada
O navio já demandou o canal sem dificuldade em outras ocasiões e a equipe trata como normal uma violação repetida dos limites|normalização do desvio|a ausência de consequências anteriores mascara o perigo atual
A equipe planeja uma passagem de serviço com explicitação de riscos, pendências e ações acordadas|transferência estruturada|o objetivo é preservar o entendimento entre equipes
O tripulante informa que está exausto e incapaz de manter a vigília com segurança|comunicação de inaptidão por fadiga|o reconhecimento permite acionar medidas de gestão de risco`,200)
  cases(p,'direitos','VII.5.3 · Declaração Universal dos Direitos Humanos, arts. 1º a 30','O instrutor usa casos de bordo para revisar a Declaração Universal. Relacione os fatos com a proteção mais específica de cada dispositivo.',`
A administração recusa reconhecer um trabalhador como pessoa perante a lei|personalidade jurídica|o art. 6º assegura o reconhecimento em toda parte
O tripulante é tratado como propriedade e vendido para outro armador|proibição de escravidão|o art. 4º veda escravidão e servidão
A autoridade pretende manter alguém preso arbitrariamente, sem fundamento|proteção contra prisão arbitrária|o art. 9º trata da prisão, detenção e exílio arbitrários
A empresa intercepta arbitrariamente correspondência privada do marinheiro|privacidade|o art. 12 inclui a correspondência pessoal
Um tripulante quer reunir-se pacificamente com outros e se recusa a ser obrigado a aderir a certo grupo|liberdade de associação|o art. 20 abrange a livre reunião e a não filiação forçada
É negado o pagamento igual pela realização do mesmo trabalho por motivo discriminatório|igualdade de remuneração|o art. 23 protege o mesmo salário por trabalho igual
Escala permanente sem limitação razoável da jornada ou férias remuneradas|repouso e lazer|o art. 24 inclui limites de duração do trabalho e férias periódicas
Pretende-se privar arbitrariamente um navegante de sua nacionalidade|direito à nacionalidade|o art. 15 afasta a privação arbitrária
Um acusado é tratado como culpado antes de prova em processo com garantias|presunção de inocência|o art. 11 exige prova com garantias de defesa
Um juiz com interesse na causa decide sem permitir audiência justa|tribunal independente e imparcial|o art. 10 protege a audiência pública e equitativa
Um marinheiro sofre tratamento cruel como forma de disciplina|proibição de tratamento degradante|o art. 5º protege contra tortura e tratamento desumano
É imposta uma crença religiosa específica como condição de convivência da tripulação|liberdade de consciência e religião|o art. 18 protege a escolha e a mudança de crença
É negado o direito de sair de qualquer país e de regressar ao próprio|liberdade de circulação|o art. 13 contempla a saída e o retorno ao próprio país`,127)
  cases(e,'marpol',env+'anexos I a VI','Em três notificações de bordo, qual anexo da MARPOL trata especificamente do resíduo, risco ou emissão descrita?',`
Mistura oleosa originada nas sentinas do compartimento de máquinas|Anexo I · óleo|o controle incide sobre hidrocarbonetos em mistura aquosa
Lastro contaminado pelo petróleo que restou em tanque de carga de petroleiro|Anexo I · lastro oleoso|a contaminação decorre dos resíduos de óleo
Resíduos de lavagem de tanques de produto classificado na categoria X do transporte químico a granel|Anexo II · categoria X|o produto é líquido nocivo conduzido a granel
Aditivo químico nocivo classificado como Y levado diretamente nos tanques de carga|Anexo II · categoria Y|a avaliação depende da categoria da substância líquida
Carga líquida nociva da categoria Z descarregada por sistema de tubulações do tanque de carga|Anexo II · categoria Z|a carga é transportada a granel e não em volumes
Mercadoria identificada como poluente marinho pelo IMDG, transportada em tambores|Anexo III · volumes|o modo de transporte embalado determina o anexo
Conferência da documentação de substância prejudicial ao meio marinho acondicionada em pacotes de transporte|Anexo III · documentação de embalados|examina-se a identificação da mercadoria nociva em volumes
Efluente dos sanitários de bordo antes do tratamento|Anexo IV · esgoto sanitário|o fluxo tem origem nos aparelhos sanitários
Drenagem da enfermaria de bordo pelos lavatórios da área médica|Anexo IV · instalações médicas|a definição convencional inclui essas drenagens
Restos de refeições descartados pela cozinha|Anexo V · resíduos alimentares|integram a categoria de lixo alimentar
Sacolas e cordas sintéticas descartadas como lixo de bordo em operação normal|Anexo V · plásticos|a proibição geral de descarte de plástico está no regime de lixo
Cinza retirada do incinerador para entrega em instalação de recepção|Anexo V · cinzas|o sólido residual é lixo e se distingue das emissões de queima
Avaliação do teor de enxofre do combustível quanto à poluição atmosférica|Anexo VI · SOx|o enxofre interfere nas emissões de óxidos de enxofre
Verificação do controle de óxidos de nitrogênio de motor diesel marítimo|Anexo VI · NOx|é uma limitação de emissão do motor
Identificação de substâncias destruidoras da camada de ozônio em equipamento frigorífico|Anexo VI · ozônio|o controle é de substâncias que afetam a atmosfera
Análise dos requisitos de eficiência energética e intensidade de carbono do navio|Anexo VI · eficiência|a matéria está no capítulo específico de eficiência energética
Inspeção do requisito de plano de emergência de bordo contra poluição por óleo de um petroleiro|Anexo I · SOPEP|o plano específico responde à poluição por óleo`)
  const met='Meteorologia', tide='Marés'
  const atm='V.10 a 21 · NORMAM-701/DHN e meteorologia marítima · pressão, vento e nuvens'
  const sea='V.1–4 e 27 · DHN, Tábuas das Marés e Cartas de Correntes · hipótese indicada'
  calc(met,'pressao',atm,89,(a,b,c)=>[
    `Um barógrafo é lido com correção aditiva constante de +${c} hPa. Entre as leituras brutas de ${1008+a} hPa e ${1008+a-b} hPa transcorreram 3 h. Qual a tendência média assinada por hora? Três casas.`,' hPa/h',
    [-b/3,b/3,-b,(c-b)/3],`Uma correção constante cancela na diferença. Subtraia o primeiro valor do último e divida pelas três horas.\n−${f(b)} ÷ 3`,
    ['A pressão caiu.','É a mudança de três horas.','A correção não atua só na última leitura.']])
  calc(met,'gradiente',atm,83,(a,b,c)=>[
    `Em uma carta, a distância perpendicular de ${a*24} km separa as isóbaras de ${1000+c} e ${1000+c+2*b} hPa. Qual o módulo do gradiente médio por 100 km, a três decimais?`,' hPa/100 km',
    [200*b/(a*24),2*b,2*b/(a*24),200*b/(a*12)],`O desnível de pressão dividido pela distância normal dá a taxa por quilômetro. Multiplique por 100.\n${f(2*b)} × 100 ÷ ${f(a*24)}`,
    ['A variação observada não está normalizada.','O valor foi calculado por quilômetro.','Reduziu a distância pela metade.']])
  calc(met,'onda', 'V.4 e 23 · ondas regulares · teoria linear',85,(a,b,c)=>[
    `O período cronometrado de ${a} intervalos entre cristas é de ${a*b} s. A separação entre cristas consecutivas é de ${10*c} m. Em relação à água, qual é a velocidade de fase estimada, em m/s, com três decimais?`,' m/s',
    [10*c/b,10*c/(a*b),10*c*b,5*c/b],`Divida o tempo total pelo número de intervalos. A celeridade de fase é o comprimento de onda dividido pelo período.\n${f(10*c)} ÷ (${f(a*b)} ÷ ${f(a)})`,
    ['Usou a duração de muitos ciclos como período.','Multiplicou em vez de dividir pelo período.','Não se pede velocidade de grupo.']])
  cases(met,'tempo',atm,'Relacione os indícios de uma carta ou observação às respectivas feições atmosféricas.',`
Linhas unem locais com mesma pressão reduzida ao nível médio do mar|isóbaras|o campo representado é o de pressão
Linhas unem estações com a mesma temperatura|isotermas|o campo térmico é a referência
Alongamento de baixas pressões com eixo de curvatura ciclônica|cavado|o eixo prolonga uma região de baixa pressão
Extensão de altas pressões entre dois sistemas menos elevados|crista barométrica|é uma projeção do campo anticiclônico
Sistema fechado com pressão mínima no centro e giro horário próximo à superfície no hemisfério sul|ciclone austral|o ar converge em baixos níveis com circulação horária
Máximo de pressão fechado com escoamento anti-horário à superfície no hemisfério sul|anticiclone austral|a circulação é oposta à de uma baixa
O ar frio avança e desloca o ar quente para cima em superfície frontal|frente fria|a massa fria é a que progride
O ar mais aquecido progride sobre ar frio que recua|frente quente|a massa quente é a que avança
O sistema mais rápido alcança a frente quente e o ar do setor quente é elevado|oclusão|o encontro das superfícies frontais afasta o ar quente do solo
Uma fronteira de massas mantém pouca movimentação normal à sua extensão|frente estacionária|o deslocamento perpendicular é pequeno
Convergência dos alísios na faixa equatorial com intensa atividade convectiva|ZCIT|o ar úmido ascende na faixa de convergência tropical
Vento diurno local de água para terra por aquecimento mais rápido do continente|brisa marítima|o ar sobre a superfície aquecida ascende e induz fluxo marítimo
Vento local noturno do continente resfriado em direção ao mar mais quente|terral|o gradiente térmico se inverte após o resfriamento em terra
Ar úmido e quente passa horizontalmente sobre superfície marinha fria até saturar|nevoeiro de advecção|o resfriamento ocorre no deslocamento horizontal
Grande torre convectiva com bigorna e descargas elétricas|cumulonimbus|o desenvolvimento vertical intenso sinaliza tempestade
Nuvens altas filamentosas de aspecto fibroso formadas por cristais de gelo|cirrus|o aspecto delgado em fios é distintivo
Camada alta em véu fino em que se forma halo ao redor do Sol|cirrostratus|o véu contém cristais que refratam a luz
Camada espessa e extensa com precipitação contínua, sem torres de trovoada|nimbostratus|a chuva estratiforme persistente é indicativa
Temperatura a que se satura a parcela ao resfriá-la a pressão e teor de vapor constantes|ponto de orvalho|é o limiar de saturação por resfriamento`)
  cases(met,'oceano','V.1–9, 23 e 27 · Miguens · meteorologia e oceanografia','Para a análise das condições de aproximação, associe cada dado oceanográfico à interpretação correta.',`
Ondas curtas e irregulares geradas pelo vento ainda atuando sobre a área|vagas|a geração local continua ativa
Trem de ondas organizado que deixou a zona de geração|marulho|a ondulação pode chegar sem vento local correspondente
Distância sobre água em que o vento atua quase na mesma direção|fetch|é a pista de geração
Intervalo entre duas cristas sucessivas num ponto fixo sem corrente|período|é uma propriedade temporal da onda
Média das alturas do terço mais alto de um registro de ondas|altura significativa H1/3|a definição é estatística e não representa o maior valor
Alteração da direção da onda por variação lateral da celeridade em profundidade variável|refração de ondas|uma parte da frente avança mais lentamente que outra
Propagação de energia da onda para a zona protegida atrás da extremidade de um quebra-mar|difração|a borda da estrutura permite a redistribuição lateral de energia
Devolução de energia ondulatória em direção ao largo por um paredão vertical|reflexão|a estrutura devolve parte da energia incidente
Aumento da altura na aproximação da costa por redução da velocidade de grupo, sem dissipação|empolamento|o fluxo de energia por unidade de frente é conservado na hipótese
Oscilação estacionária de grande período excitada dentro da bacia do porto|seicha|a bacia pode responder em seus períodos naturais
Subida anormal do nível costeiro por vento e baixa pressão|maré meteorológica positiva|a forçante é atmosférica
Aumento da velocidade angular aparente das cristas para um navio que avança diretamente contra ondas regulares|frequência de encontro maior|o navio encontra mais cristas por unidade de tempo
Estratificação intensa da densidade da coluna d’água numa camada estreita|picnoclina|o gradiente relevante é o de massa específica
Variação vertical rápida da salinidade em faixa estreita|haloclina|a propriedade em questão é a concentração de sais
Queda acentuada da temperatura com a profundidade numa camada|termoclina|a propriedade é térmica
Diferença entre pressão em dois pontos por unidade de distância horizontal|gradiente de pressão|a direção normal às isóbaras mostra a maior variação espacial`)
  const tides=(key,fn)=>calc(tide,key,sea,100,fn)
  tides('mare-profundidade',(a,b,c)=>[
    `Para transpor uma soleira, o nível da água deve assegurar ${a+8} m de profundidade total. A sondagem reduzida é ${+(a+7-b/10).toFixed(1)} m. Em relação ao mesmo nível de redução, qual a altura de maré mínima necessária?`,' m',
    [1+b/10,a+7-b/10,1-b/10,2+b/10],`Profundidade disponível = sondagem reduzida + altura da maré. Subtraia a sondagem do requisito total.\n${f(a+8)} − ${f(a+7-b/10)}`,
    ['É a sondagem reduzida.','A deficiência aumenta com a redução da profundidade.','Somou um metro além da diferença.']])
  tides('mare-nivel',(a,b,c)=>[
    `Uma sonda mede ${a+8} m da superfície ao fundo quando a altura de maré é ${b*10} cm acima do nível de redução. Para a próxima passagem prevê-se ${c*10} cm acima do mesmo nível. Qual a profundidade nessa passagem, sem assoreamento?`,' m',
    [a+8-b/10+c/10,a+8+c/10,a+8-b/10,a+8+(b+c)/10],`Retire a maré do instante da medição e aplique a maré prevista. Ambas têm o mesmo zero.\n${f(a+8)} − ${f(b*10)} ÷ 100 + ${f(c*10)} ÷ 100`,
    ['Somou a previsão à observação sem reduzir.','É a profundidade reduzida.','A maré da medição entra com sinal negativo.']])
  tides('mare-inversa',(a,b,c)=>[
    `A curva local é suposta linear entre 08:00 e 10:00. Nesse intervalo sobe de ${a*5} cm para ${a*5+12*b} cm. Quantos minutos após 08:00 o nível atinge ${a*5+b*c} cm?`,' min',
    [10*c,120-10*c,c*b,5*c],`A fração do intervalo transcorrido é a subida desejada dividida pela elevação total. Multiplique por 120 minutos.\n${f(60*c)} ÷ 6`,
    ['É uma medida tomada do outro extremo.','Essa é a elevação em centímetros.','Foi usada apenas uma hora.']])
  tides('mare-estacao',(a,b,c)=>[
    `Na estação de referência a preamar é ${12+(a%8+1)}:${String(2*b).padStart(2,'0')}. Uma estação secundária requer antecipar ${3*c} min. Quantos minutos após 12:00 ocorre a preamar secundária?`,' min',
    [60*((a%8+1))+2*b-3*c,60*((a%8+1))+2*b+3*c,60*((a%8+1))+2*b,60*((a%8+1))+2*b-c],`Converta as horas desde meio-dia em minutos. Uma antecipação é uma correção negativa.\n${f(60*(a%8+1)+2*b)} − ${f(3*c)}`,
    ['Atrasou a ocorrência.','É a hora da estação principal.','Foi usada somente uma terça parte da defasagem.']])
  cases(tide,'tipo-mare',sea,'Identifique a grandeza ou situação maregráfica de cada boletim.',`
Maior nível observado num ciclo local de maré|preamar|é o extremo superior de nível
Menor nível registrado no mesmo ciclo local|baixa-mar|é o extremo inferior
Diferença vertical entre uma preamar e a baixa-mar consecutiva|amplitude de maré no uso das tábuas|é a excursão vertical entre os extremos sucessivos
Intervalo com elevação do nível entre mínimo e máximo|enchente de nível|o critério aqui é a variação de altura
Período com queda do nível entre o máximo e o mínimo|vazante de nível|a superfície está descendo
Velocidade de corrente praticamente nula na reversão do fluxo|estofo de corrente|pode não coincidir com o extremo de nível
Configuração Sol, Terra e Lua alinhados em lua nova ou cheia|sizígia|as forçantes lunares e solares tendem a reforçar a amplitude
Configuração da Lua em quarto com direções solares e lunares aproximadamente ortogonais vistas da Terra|quadratura|as amplitudes tendem a ser menores
Duas preamares e duas baixa-mares de alturas aproximadamente iguais por dia lunar|semidiurna regular|há duas oscilações semelhantes
Uma preamar e uma baixa-mar por dia lunar|diurna|o ciclo dominante é diário
Origem vertical das sondagens inscritas na carta|nível de redução|as alturas precisam estar referidas ao mesmo datum
Registro contínuo de nível por instrumento instalado na estação|maregrama|é a série temporal de alturas observadas
Corrente que alterna aproximadamente em uma mesma linha, ora num sentido, ora no oposto|corrente reversível|o vetor inverte ao longo do eixo dominante`)
  cases(p,'fatores','VII.5 · IMO MSC.1/Circ.1598 · Livingstone · gestão do passadiço','No relatório da equipe, escolha o mecanismo humano ou a técnica de controle mais diretamente envolvida em cada caso.',`
Dois marinheiros repetem a mesma falha porque copiaram uma única posição sem fonte independente|erro de modo comum|a mesma origem invalida a suposta redundância
O timoneiro repete uma ordem antiga em vez da última recebida|perseveração|a resposta anterior persiste apesar da mudança
Um alerta é ouvido com tanta frequência sem consequência que o operador deixa de reagir|habituação ao alarme|a repetição não informativa reduz a atenção
Foi selecionada a escala errada por toque no comando vizinho apesar de plano correto|deslize de execução|a intenção era correta e o gesto falhou
O operador esquece o segundo passo de uma sequência bem conhecida após interrupção|lapso de memória|o passo planejado deixou de ser recuperado
O cálculo foi executado como previsto mas o plano baseava-se em hipótese incorreta sobre a corrente|engano de planejamento|o erro estava na decisão e não no gesto
A equipe deliberadamente contorna procedimento que sabe ser obrigatório para ganhar tempo|violação consciente|há desvio intencional em relação à regra conhecida
Após debate, todos conseguem descrever o mesmo ponto de abortagem e a ação prevista|modelo mental compartilhado|há entendimento comum do plano
O oficial verbaliza uma discrepância específica e pede confirmação ao superior|comunicação assertiva|o alerta respeitoso explicita a preocupação
O prático combina antes da aproximação em que circunstâncias a equipe vai interromper a tentativa|critério de abortagem|a decisão é preparada antes da pressão do momento
O comandante interrompe o uso de equipamento não essencial para evitar interferir na guinada|controle de distrações|a capacidade de atenção é protegida
Quem está cansado comunica a condição a bordo e pede substituição antes de iniciar o quarto|barreira de gestão da fadiga|o planejamento permite rever a escala antes de criar exposição`)
}
