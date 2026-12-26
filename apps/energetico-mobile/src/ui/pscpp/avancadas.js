import { curriculum } from './recorte.js'

// Complemento dos temas em que os modelos paramétricos não cobrem os três níveis.
export function focusedCases(){
  const bank=[]
  function item(key,topic,difficulty,source,prompt,...options){
    bank.push({id:'ps27.caso-'+key,topic,difficulty,source:curriculum+' · '+source,prompt,options})
  }
  item('radar','Radar','Fácil','III.25 · Miguens · movimento relativo',
    'Em uma rosa de manobra, qual ponto representa o próprio navio em uma plotagem relativa convencional?',
    ['O centro da rosa','As posições relativas dos ecos são medidas a partir do observador.'],
    ['O primeiro eco','O eco é uma posição do alvo.'],['A extremidade do vetor verdadeiro do alvo','Esse vetor indica o movimento do outro navio.'],['O ponto de maior aproximação','O CPA é o ponto de passagem mais próximo na trajetória relativa.'])
  item('ingles','Inglês marítimo','Fácil','IMO A.918(22) · SMCP A2/1',
    'O prático ordena “Midships”. Qual é o comando equivalente?',
    ['Leme a meio','A ordem manda colocar o leme no plano longitudinal.'],
    ['Pare a máquina','Stop engines é uma ordem de máquinas.'],['Mantenha o rumo atual','Steady as she goes se refere ao rumo.'],['Todo leme a bombordo','Hard-a-port pede o leme todo a bombordo.'])
  item('tm','Direito processual marítimo','Fácil','VII.8 · Lei 2.180/1954, art. 14',
    'Um navio toca o fundo e fica preso em um banco de areia. Que acidente descreve diretamente o ocorrido?',
    ['Encalhe','A embarcação ficou retida pelo fundo.'],['Abalroação','A abalroação envolve outra embarcação.'],['Naufrágio','Não foi descrita a perda de flutuabilidade com submersão.'],['Alijamento','O relato não descreve o lançamento deliberado de carga ao mar.'])
  item('lesta','Legislação','Fácil','IV.1 · Lei 9.537/1997, art. 12',
    'Que serviço de assessoria ao comandante se justifica pelas peculiaridades locais que dificultam a movimentação segura da embarcação?',
    ['Praticagem','A definição consta do art. 12 da LESTA.'],['Estiva','A estiva envolve movimentação e arrumação da carga.'],['Reboque','O reboque emprega força para mover ou assistir uma embarcação.'],['Dragagem','A dragagem remove material do fundo.'])
  item('ambiente','Meio ambiente','Fácil','VII.6 · MARPOL · Anexo I',
    'Qual anexo da MARPOL trata da prevenção da poluição por óleo?',
    ['Anexo I','O primeiro anexo trata de óleo e misturas oleosas.'],['Anexo IV','O quarto anexo trata de esgoto.'],['Anexo V','O quinto anexo trata de lixo.'],['Anexo VI','O sexto anexo trata da poluição atmosférica.'])
  item('fadiga','Fatores humanos','Fácil','VII.5 · IMO MSC.1/Circ.1598 · fadiga',
    'Qual medida atende diretamente à necessidade fisiológica de recuperação do sono perdido durante sucessivos quartos?',
    ['Reservar tempo para sono efetivo','O sono permite a recuperação da pressão de sono acumulada.'],['Aumentar o brilho dos monitores','A luz pode alterar o estado de alerta, mas não repõe sono.'],['Tomar café a cada hora','A cafeína mascara a sonolência por um período limitado.'],['Acrescentar alarmes sonoros','Os alarmes chamam a atenção sem proporcionar descanso.'])
  item('mar','Amazônia Azul','Fácil','VII.7.5 · Lei 8.617/1993, art. 1º',
    'Qual a largura do mar territorial brasileiro em milhas marítimas, medida a partir das linhas de base?',
    ['12','O art. 1º define uma faixa de doze milhas marítimas.'],['24','É o limite exterior da zona contígua a partir das linhas de base.'],['200','É o limite exterior da zona econômica exclusiva previsto na lei.'],['6','Corresponde à metade da largura legal.'])
  item('vhf','Comunicações','Média','I.1 · IMO A.918(22) · Message markers',
    'O VTS primeiro comunica um risco à navegação e depois pede que o navio informe seu calado. A segunda mensagem é um pedido de informação na forma interrogativa. Quais marcadores usar, na ordem?',
    ['WARNING / QUESTION','O primeiro alerta para perigo e o segundo introduz uma pergunta.'],['ADVICE / ANSWER','Não foi sugerida uma ação nem dada uma resposta.'],['INSTRUCTION / INFORMATION','O primeiro não contém ordem e o segundo solicita um dado.'],['INTENTION / WARNING','O VTS não declara plano próprio e o segundo trecho é uma pergunta.'])
  item('balizas','Balizamento','Difícil','III · IALA R1001 · Região B · canais preferenciais',
    'Na região B, entrando pelo sentido convencional, vê-se uma boia verde com uma faixa horizontal larga encarnada, marca de tope cilíndrica verde e luz verde em grupo composto (2+1). Para seguir o canal preferencial, qual o bordo do canal escolhido e de que lado deixar a boia?',
    ['Canal a boreste, boia por bombordo','A cor dominante verde e o cilindro indicam o lado de bombordo na região B. A faixa e o grupo composto indicam bifurcação. O canal preferencial fica à direita de quem entra.'],
    ['Canal a bombordo, boia por boreste','Esse é o caminho secundário. A faixa isolada não determina o lado da marca.'],
    ['Canal a boreste, boia por boreste','O ramo está correto, mas o sinal fica à esquerda de quem segue esse ramo.'],
    ['Águas seguras, passagem indiferente','Águas seguras usam faixas verticais encarnadas e brancas.'])
  item('ordens','Inglês marítimo','Difícil','IMO A.918(22) · SMCP A2/1 · Standard wheel orders',
    'Durante uma guinada a boreste ouve-se “Ease to five”, depois “Meet her” e por fim “Steady as she goes”. Que sequência de ações corresponde às três ordens?',
    ['Reduzir o leme a 5° no mesmo bordo, contrariar a guinada e manter a proa do instante da última ordem','Ease reduz o ângulo, Meet her manda verificar a guinada por contraleme e a última ordem fixa a proa do instante em que foi dada.'],
    ['Reduzir a velocidade a 5 nós, pôr leme a meio e voltar à proa inicial','Ease to five indica ângulo de leme. Midships seria leme a meio.'],
    ['Pôr 5° a bombordo, retomar a guinada e manter a proa inicial','Ease preserva o bordo e Meet her pede contrariar a guinada.'],
    ['Reduzir o leme a 5° a boreste, pôr a meio e manter 5° de leme','Leme a meio pode deixar a guinada continuar. A última ordem fixa a proa e permite ajustes de leme.'])
  item('rede','Comunicações','Difícil','I.1 · IMO A.918(22) · General · marcadores de mensagem',
    'O VTS precisa separar três transmissões: primeiro alerta para um obstáculo submerso, depois recomenda uma rota alternativa sem impor a mudança. O comandante responde anunciando a própria decisão de aguardar ao largo. Qual sequência preserva o grau de autoridade e a intenção de cada emissor?',
    ['WARNING / ADVICE / INTENTION','A primeira mensagem alerta, a segunda recomenda e a terceira declara o plano de quem transmite.'],
    ['WARNING / INSTRUCTION / ANSWER','A rota foi sugerida, sem caráter obrigatório. O comandante anuncia o próprio plano.'],
    ['INFORMATION / REQUEST / QUESTION','Há um alerta de perigo, uma recomendação e uma decisão já tomada.'],
    ['ADVICE / WARNING / INSTRUCTION','O perigo vem primeiro. O comandante não está dando ordem ao VTS.'])
  item('frente','Meteorologia','Difícil','V · meteorologia marítima · frentes e massas de ar',
    'Em mar aberto no hemisfério sul, o barógrafo cai com vento de noroeste. Ocorrem pancadas em uma faixa estreita, o vento passa a sudoeste, a pressão volta a subir e a temperatura cai de forma persistente. Desprezando efeitos locais, qual hipótese explica melhor a sequência e o ar que se instala?',
    ['Frente fria com avanço de ar mais frio sob o ar quente','A convecção na passagem, a mudança de vento, a alta de pressão após o mínimo e o resfriamento persistente sustentam a entrada de ar frio.'],
    ['Frente quente com ar mais quente na superfície após a passagem','O resfriamento persistente contraria a instalação do setor quente.'],
    ['Brisa marítima isolada induzida pelo aquecimento costeiro','O quadro em mar aberto e a evolução conjunta da pressão e da massa de ar favorecem uma passagem frontal.'],
    ['Passagem do centro de uma alta com mínimo de pressão no eixo','O centro de uma alta corresponde a um máximo de pressão.'])
  item('residuos','Meio ambiente','Difícil','VII.6 · MARPOL · Anexos II, III, IV e V',
    'Na mesma escala, o agente recebe três notificações independentes: resíduos de substância líquida nociva transportada a granel em tanque de carga, perda de poluente marinho em embalagens do IMDG e entrega de cinzas do incinerador de bordo. A que anexos da MARPOL correspondem, respectivamente?',
    ['II, III e V','O Anexo II rege líquidos nocivos a granel. O III trata de substâncias prejudiciais embaladas e o V inclui cinzas de incineração no lixo.'],
    ['III, II e V','A primeira carga vai a granel e a segunda em embalagens. A troca inverte os dois regimes.'],
    ['II, III e VI','O anexo de emissões atmosféricas trata da operação do incinerador. As cinzas sólidas entram no Anexo V.'],
    ['I, IV e V','O primeiro caso especifica líquido nocivo do Anexo II. O segundo trata de embalagens e não de esgoto.'])
  item('zonas','Amazônia Azul','Difícil','VII.7.5 · Lei 8.617/1993, arts. 1º, 4º a 10',
    'Na costa brasileira, sem sobreposição com Estado vizinho, considere três posições a partir da linha de base: 10, 18 e 90 milhas marítimas. Em qual delas coexistem a zona contígua e a zona econômica exclusiva e que competência específica da zona contígua pode ser exercida ali?',
    ['18 milhas, fiscalização para prevenir infrações aduaneiras no território ou mar territorial brasileiro','A zona contígua se estende de 12 a 24 milhas e a ZEE de 12 a 200. Na interseção, o art. 5º permite essa fiscalização preventiva.'],
    ['10 milhas, controle aduaneiro com fundamento na zona contígua','Essa posição fica dentro do mar territorial.'],
    ['90 milhas, fiscalização sanitária fundada na zona contígua','A posição está além de 24 milhas, ainda que dentro da ZEE.'],
    ['18 milhas, poder de proibir toda navegação estrangeira por soberania plena','Na ZEE vigora a liberdade de navegação. Os poderes de fiscalização da zona contígua são específicos.'])
  return bank
}

// Os distratores representam soluções parciais ou erros de sinal.
export function advancedScenarios(calc){
  calc('Navegação','eta-dois-trechos','III.1–5 · Miguens · navegação estimada e corrente',20,(a,b,c)=>{
    const v=a+8,wait=c+3,first=6*b,second=30
    return [`Até a estação de praticagem, um navio faz ${v} nós na água. Percorre ${(v+2)*b/10} MN com 2 nós de corrente a favor, aguarda ${wait} min em posição fixa e percorre mais ${(v-2)/2} MN com 2 nós contra. A corrente é longitudinal em ambos os trechos. Quantos minutos decorrem da partida à chegada?`,' min',
      [first+wait+second,first+second,first+wait+30*(v-2)/(v+2),first+wait+30*(v-2)/v],
      `As velocidades de fundo são ${v+2} e ${v-2} nós. Divida cada distância pela velocidade correspondente e converta para minutos. Some ${first} + ${wait} + 30.`,
      ['A espera também conta no tempo decorrido.','Na segunda perna a corrente é contrária.','O segundo trecho exige velocidade sobre o fundo.']]
  })
  calc('Águas rasas','limite-janela','I.1–4 · Principles of Naval Architecture · VII.2 · PIANC · modelo local',20,(a,b,c)=>{
    const depth=900+10*a,draft=depth-30,rate=2+b,minutes=c+4,squat=10+a
    const tide=rate*minutes+50+squat-30
    return [`Canal de profundidade cartografada ${depth} cm, calado ${draft} cm, squat constante de ${squat} cm e folga dinâmica mínima de 50 cm. Agora a maré está ${tide} cm acima do zero da carta e desce ${rate} cm/min de forma linear. O trânsito dura 5 min. Sem outros efeitos, em quantos minutos, no máximo, pode iniciar o trânsito mantendo a folga até a saída?`,' min',
      [minutes-5,minutes,minutes-5+squat/rate,minutes-5+50/rate],
      `A altura mínima é ${draft} + ${squat} + 50 − ${depth} = ${squat+20} cm. A janela dura ${minutes} minutos. Reserve os 5 minutos da travessia.`,
      ['Esse é o limite para sair do canal.','A imersão dinâmica consome parte da folga.','É preciso conservar os 50 cm até a saída.']]
  })
  calc('Rebocadores','binario-vento','II.4, 26 e 31 · Hensen, Tug Use in Port · equilíbrio estático',20,(a,b,c)=>{
    const arm=a+20,wind=b*arm,load=c*arm
    return [`Em um modelo plano, vento e corrente geram momentos de ${wind} e ${load} kN·m no mesmo sentido. Dois rebocadores atuam em sentidos transversais opostos, um ${arm} m à vante e outro ${arm} m à ré do centro. Para anular o momento total sem força transversal resultante dos rebocadores, qual a força de cada um?`,' kN',
      [(b+c)/2,b+c,b/2,c/2],`As forças devem ter módulo igual. Seus momentos se somam. Divida ${wind+load} kN·m pela separação de ${2*arm} m.`,
      ['Um único braço duplica a força calculada.','Você compensou apenas o vento.','Você compensou apenas a corrente.']]
  })
  calc('Radar','radar-cpa','III.25 · Miguens · plotagem relativa e ponto de maior aproximação',20,(a,b,c)=>{
    const x=2*a,y=c+1,step=b+1
    return [`Em uma plotagem relativa com eixos fixos leste e norte, o alvo estava ${x+step} MN a leste e ${y} MN ao norte do centro há 6 min. Agora está ${x} MN a leste e ${y} MN ao norte. Mantido o vetor relativo, em quantos minutos, a partir de agora, ocorrerá o CPA? Arredonde a três casas se necessário.`,' min',
      [6*x/step,6*(x+step)/step,6*Math.hypot(x,y)/step,6*y/step],
      `O deslocamento relativo é de ${step} MN para oeste em 6 min. O CPA ocorre quando a coordenada leste zera. O tempo restante é 6 × ${x} ÷ ${step} minutos.`,
      ['O tempo é contado da segunda observação.','A distância inclinada não é o percurso até o CPA.','A coordenada norte constante fornece a distância de passagem.']]
  })
  calc('Economia marítima','afretamento-equilibrio','VII.7 · Stopford, Economia marítima, cap. 6 · resultado de viagem',20,(a,b,c)=>{
    const days=a+5,delay=c,rate=b+10,tons=2*a,cost=3*b+1
    const required=rate*(days+delay)+cost
    return [`O armador pode receber ${rate} mil u.m. líquidas por dia em afretamento por tempo ou fazer uma viagem de ${days} dias mais ${delay} dias de espera. A viagem leva ${tons} mil toneladas, custa ${cost} mil u.m. e tem comissão de 5% do frete bruto. Qual frete bruto por tonelada iguala o resultado das duas opções no mesmo período? Despreze outros custos. Arredonde a três casas se necessário.`,' u.m./t',
      [required/(tons*0.95),required/tons,(required-delay*rate)/(tons*0.95),required*1.05/tons],
      `O líquido deve cobrir ${rate} × ${days+delay} + ${cost} = ${required} mil u.m. Divida por ${tons} e por 0,95 para obter o frete bruto unitário.`,
      ['A comissão reduz o frete recebido.','A espera também ocupa o navio.','Acrescentar 5% ao líquido não inverte o desconto sobre o bruto.']]
  })
  calc('Manobra','parada-corrente','I.4 e II.1–3 · Crenshaw, Naval Shiphandling · cinemática idealizada',20,(a,b,c)=>{
    const speed=a+8,current=b,time=c+3
    return [`Um navio segue a ${speed} nós na água em um canal com corrente constante de ${current} nós a favor. Durante 3 min mantém a velocidade. Depois reduz linearmente a velocidade na água até zero em ${time} min. Qual a distância total sobre o fundo desde o início dos 3 min até ficar parado em relação à água? Arredonde a três casas se necessário.`,' MN',
      [(speed*(3+time/2)+current*(3+time))/60,speed*(3+time/2)/60,(speed+current)*(3+time/2)/60,(speed+current)*(3+time)/60],
      `No primeiro trecho são ${speed+current} nós sobre o fundo. Na desaceleração a média é ${speed/2+current} nós. Some os produtos de cada velocidade por sua duração em minutos e divida por 60.`,
      ['A corrente transporta o navio durante todo o exercício.','No fim ainda há velocidade sobre o fundo igual à corrente.','A velocidade na água diminui no segundo trecho.']]
  })
}
