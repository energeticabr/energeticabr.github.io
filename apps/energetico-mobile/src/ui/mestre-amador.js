import {readingView} from './pscpp/bibliografia.js'

const navigation = 'Miguens · Navegação, a Ciência e a Arte, vol. I'
const electronic = 'Miguens · Navegação Eletrônica, vol. III'
const tides = 'DHN · Tábuas das Marés'
const chart = 'Miguens · Navegação, a Ciência e a Arte, vol. I · Cartas náuticas'
const rules = 'RIPEAM-72'
const weather = 'Lobo · Meteorologia e Oceanografia'
const safety = 'Rezende · Sobrevivência no Mar'
const basics = 'Barros · Navegar é Fácil'

// A chave correta vem primeiro. O treino embaralha as alternativas na apresentação.
function writer(bank){
  function add(id,topic,difficulty,prompt,source,answers,solution){
    const options=answers.map((text,index)=>{
      if(!index) return [text,solution]
      const result=answers[0]
      const quantity=/^(-?\d+(?:[.,]\d+)?)\s*([°º%a-z²³/ ]*)$/i
      const chosen=text.match(quantity)
      const expected=result.match(quantity)
      if(chosen && expected && chosen[2]===expected[2]){
        const delta=Number(chosen[1].replace(',','.'))-Number(expected[1].replace(',','.'))
        const difference=Math.abs(delta).toLocaleString('pt-BR',{maximumFractionDigits:6})
        const direction=delta>0?'acima':'abaixo'
        return [text,'O valor está '+difference+' '+chosen[2]+' '+direction+' do resultado de '+result+'.\n'+solution]
      }
      return [text,solution+'\nResposta esperada: '+result]
    })
    bank.push({id:'ma.'+id,topic,difficulty,prompt,source,options,origin:'Mestre Amador · Autoral'})
  }
  return add
}

export function masterBank(){
  const bank=[]
  const add=writer(bank)
  // Uma aplicação por método. Os IDs mantêm o vínculo com as tentativas.
  const selected=new Set(['lat4','compass4','bearing4','tide4','gm4','parallel4','scale4','drift4'])
  oldExercises(4,(id,...args)=>{
    if(selected.has(id)) add(id,...args)
  })
  const sections=[
    ['Publicações náuticas',chart,[
      ['Conferir o setor de visibilidade de uma luz','Lista de Faróis','Ela descreve setores, características e alcances luminosos.'],
      ['Interpretar uma abreviatura impressa na carta','Carta 12000','Reúne símbolos, termos e abreviaturas das cartas brasileiras.'],
      ['Atualizar a carta após a divulgação de um novo perigo','Avisos aos Navegantes','Os avisos divulgam correções das publicações e cartas.'],
      ['Consultar instruções de demanda de um porto','Roteiro','O roteiro descreve a aproximação e particularidades locais.'],
      ['Selecionar a carta que cobre determinada enseada','Catálogo de Cartas e Publicações','O catálogo permite localizar números, escalas e cobertura.'],
      ['Obter a previsão da hora da preamar','Tábuas das Marés','A tábua relaciona horários e alturas previstas para o porto.']
    ]],
    ['GPS e instrumentos',electronic,[
      ['Direção do deslocamento sobre o fundo no GPS','COG','O curso sobre o fundo indica a direção da trajetória efetiva.'],
      ['Rapidez do deslocamento sobre o fundo no GPS','SOG','É a velocidade relativa à superfície terrestre.'],
      ['Erro transversal em relação à pernada planejada','XTE','Mede o afastamento lateral da rota.'],
      ['Referencial geodésico a conferir antes de transferir coordenadas','Datum','Referenciais diferentes podem deslocar a posição plotada.'],
      ['Medição acústica da profundidade sob o transdutor sem compensação','Ecobatímetro','Usa o tempo de ida e volta do pulso sonoro.'],
      ['Correções diferenciais de uma estação de posição conhecida','DGPS','A estação de referência estima e transmite correções.']
    ]],
    ['Comunicações, AIS e EPIRB','DHN · Lista de Auxílios-Rádio',[
      ['Chamada radiotelefônica de perigo grave e iminente','MAYDAY','O pedido de socorro tem prioridade máxima.'],
      ['Mensagem radiotelefônica urgente sem perigo grave e iminente','PAN PAN','O sinal de urgência precede uma comunicação urgente.'],
      ['Anúncio radiotelefônico de aviso à segurança da navegação','SÉCURITÉ','O sinal de segurança anuncia um aviso importante aos navegantes.'],
      ['Alerta por satélite em 406 MHz em caso de sinistro','EPIRB','A radiobaliza transmite sua identificação ao sistema de busca e salvamento.'],
      ['Intercâmbio automático de identificação e posição de embarcações via VHF','AIS','Os dados dependem das estações participantes e dos sensores.'],
      ['Canal VHF de chamada seletiva digital','Canal 70','O canal 70 é reservado ao DSC, sem voz.'],
      ['Canal VHF de socorro por voz','Canal 16','O canal 16 opera em 156,8 MHz.']
    ]],
    ['Meteorologia',weather,[
      ['Instrumento que indica a pressão atmosférica','Barômetro','A pressão costuma ser expressa em hPa.'],
      ['Instrumento que mede a velocidade do vento','Anemômetro','A velocidade pode ser apresentada em nós.'],
      ['Nuvem de grande desenvolvimento vertical associada a trovoadas','Cumulonimbus','A convecção intensa pode produzir rajadas e descargas elétricas.'],
      ['Linhas de igual pressão em uma carta sinótica','Isóbaras','O espaçamento entre elas ajuda a avaliar o gradiente de pressão.'],
      ['Temperatura de saturação por resfriamento a pressão e teor de vapor constantes','Ponto de orvalho','Ao atingi-lo, a umidade relativa chega a 100%.']
    ]],
    ['Sobrevivência no mar',safety,[
      ['Reduzir perdas de calor na água com colete adequado, sozinho e sem possibilidade de sair','Posição HELP','Aproxime os joelhos do peito e proteja as axilas.'],
      ['Manter as vias aéreas acima da superfície com auxílio individual de flutuação','Colete salva-vidas','O ajuste correto ajuda a sustentar a pessoa na água.'],
      ['Reduzir a deriva de uma balsa usando resistência na água','Âncora flutuante','O dispositivo aumenta o arrasto na água.'],
      ['Sinal visual diurno de fumaça alaranjada','Fumígeno','A fumaça destaca a posição para o resgate durante o dia.']
    ]],
    ['Governo e manobra',rules,[
      ['Duas lanchas a motor à vista em rumos opostos com risco de colisão','Ambas guinam a boreste','Pela regra 14, passam bombordo com bombordo.'],
      ['Cruzamento entre duas lanchas a motor à vista com risco de colisão em mar aberto','Manobra quem vê a outra a boreste','A regra 15 recomenda evitar cruzar a proa da outra.'],
      ['Ultrapassagem entre embarcações à vista','A que ultrapassa mantém-se afastada','A regra 13 vale até passar e ficar safa.'],
      ['Dúvida sobre risco de colisão','Presumir que há risco','A regra 7 exige usar todos os meios disponíveis.']
    ]]
  ]
  for(const [topic,source,cases] of sections){
    for(const [i,[clue,key,why]] of cases.entries()){
      const options=Array.from({length:4},(_,offset)=>{
        const [,answer,reason]=cases[(i+offset)%cases.length]
        return [answer,offset ? reason+' Neste caso, '+why : why]
      })
      bank.push({topic,source,prompt:clue+'. Qual a opção correta?',options,
        difficulty:'Fácil',id:'ma.conceito.'+topic+'.'+i,origin:'Mestre Amador · Autoral'})
    }
  }
  add('treino.2','GPS e instrumentos','Fácil','Por que uma correção diferencial local pode perder eficácia longe da estação de referência?',electronic,
    ['Os erros locais ficam menos correlacionados','A latitude passa a ser magnética','O receptor perde o relógio interno','O sinal dos satélites se torna acústico'],
    'Com a distância, as condições de propagação até os dois receptores podem diferir mais.')
  add('treino.3','GPS e instrumentos','Fácil','Que par de propriedades de um rotor ajuda a explicar o funcionamento da agulha giroscópica clássica?',electronic,
    ['Rigidez no espaço e precessão','Refração e difração','Atração e repulsão magnéticas','Ressonância e flutuação'],
    'O rotor tende a preservar a orientação do eixo e responde a um torque com precessão.')
  add('treino.4','GPS e instrumentos','Média','O som do ecobatímetro volta após 0,08 s. Com velocidade de 1.500 m/s, qual a distância vertical do transdutor ao fundo plano?',electronic,
    ['60 m','120 m','30 m','80 m'],
    'O pulso percorre 120 m na ida e volta. A profundidade sob o transdutor é metade disso.')
  add('treino.5','GPS e instrumentos','Fácil','Que dispositivo permite reduzir o desvio da agulha magnética causado por ferros do próprio barco?',electronic,
    ['Ímãs e ferros compensadores','Cartão de desvios','Rosa dos ventos impressa','Repetidor de proa'],
    'Os compensadores atuam sobre o campo a bordo. O cartão registra os desvios residuais.')
  add('treino.6','Radar','Fácil','Dois barcos estão à mesma distância e em direções ligeiramente diferentes. Qual característica permite vê-los como ecos separados?',electronic,
    ['Discriminação em marcação','Discriminação em distância','Alcance mínimo','Tempo de aquecimento'],
    'A resolução angular depende especialmente da largura horizontal do feixe.')
  add('treino.7','Radar','Fácil','Dois alvos na mesma marcação se confundem na tela. Que ajuste pode melhorar a separação em distância em um radar de pulsos convencional?',electronic,
    ['Encurtar o pulso','Alongar o pulso','Aumentar o brilho','Girar a linha de proa'],
    'Pulsos curtos reduzem a sobreposição temporal dos retornos próximos.')
  add('treino.8','Radar','Fácil','O barco guina de 020° para 080° e o norte verdadeiro continua no alto da tela. Qual a orientação do radar?',electronic,
    ['North Up','Head Up','Course Up pelo rumo 020°','Course Up pelo rumo 080°'],
    'Em North Up a linha de proa gira conforme a proa muda e o norte permanece no alto.')
  add('treino.9','Radar','Fácil','Qual controle atua especificamente nos ecos de precipitação que encobrem um alvo?',electronic,
    ['A/C RAIN','A/C SEA','VRM','EBL'],
    'O filtro de chuva atenua retornos de precipitação. Em excesso também pode ocultar ecos de interesse.')
  add('treino.10','Rumos e marcações','Média','A proa verdadeira é 012° e a marcação verdadeira de uma torre é 348°. Qual a marcação relativa circular?',navigation,
    ['336°','024°','360°','168°'],
    'Subtraia a proa da marcação verdadeira. O resultado de 336° equivale a 24° por bombordo.')
  add('treino.11','Rumos e marcações','Média','Um observador vê a lancha exatamente pelo través de bombordo. Qual a marcação relativa circular da lancha?',navigation,
    ['270°','090°','180°','000°'],
    'A contagem parte da proa e cresce no sentido horário. O través de bombordo corresponde a três quartos de volta.')
  add('treino.12','Rumos e marcações','Média','Para identificar regiões com a mesma declinação magnética na mesma época, quais linhas você procuraria?',navigation,
    ['Isogônicas','Isóbatas','Isóbaras','Isotérmicas'],
    'Uma isogônica une locais de igual declinação. Quando a declinação é zero, a linha também se chama agônica.')
  add('treino.13','Rumos e marcações','Média','A carta indica 4° W em 2020, com variação anual de 12′ para leste. Qual a declinação em 2025, supondo variação constante?',navigation,
    ['3° W','5° W','3° E','4°12′ W'],
    'Em cinco anos a mudança para leste soma 60′, reduzindo em um grau a declinação oeste.')
  add('treino.14','Rumos e marcações','Média','O rumo verdadeiro é 002° e o rumo da agulha é 356°. Com declinação de 9° E, qual é o desvio da agulha?',navigation,
    ['3° W','3° E','15° E','6° W'],
    'A correção total de 356° para 002° é 6° E. Subtraindo os 9° E de declinação, sobram 3° W.')
  add('treino.15','Navegação','Fácil','Que ângulo entre duas linhas de posição oferece a melhor geometria para um ponto por duas marcações com erros semelhantes?',navigation,
    ['90°','15°','165°','180°'],
    'Perto de um ângulo reto, pequenos erros deslocam menos a interseção do que em linhas quase paralelas.')
  add('treino.16','Navegação','Fácil','Qual é o menor arco de longitude entre 171°40′ E e 176°50′ W?',navigation,
    ['11°30′','348°30′','5°10′','12°10′'],
    'Até o antimeridiano faltam 8°20′ de um lado e 3°10′ do outro. Some os dois arcos.')
  add('treino.17','Navegação','Fácil','Um ponto está em 22°14′45″ S. Como registrar essa latitude em graus e minutos decimais?',navigation,
    ['22°14,75′ S','22°14,45′ S','22°15,25′ S','22°14,075′ S'],
    'Divida os 45 segundos por 60 para obter 0,75 minuto.')
  add('treino.18','Navegação','Fácil','Uma lancha percorre 84 MN a 8 nós a partir das 19h50 de sexta-feira. Quando chega no mesmo fuso?',navigation,
    ['Sábado às 06h20','Sábado às 05h50','Sábado às 06h40','Sexta às 22h20'],
    'A viagem dura 10 horas e 30 minutos. Após a meia-noite ainda faltam 6 horas e 20 minutos.')
  add('treino.19','Estabilidade','Fácil','Qual parte do volume do casco estanque constitui reserva de flutuação em determinada condição de carga?',basics,
    ['Volume estanque acima da flutuação disponível para imersão','Volume já submerso','Volume de líquido nos tanques','Volume interno do lastro sólido'],
    'Ao aumentar a imersão, o volume estanque adicional pode deslocar mais água e gerar empuxo.')
  add('treino.20','Estabilidade','Fácil','Com o barco adernado, peso e empuxo formam um binário que tende a trazê-lo de volta à posição direita. Como se chama esse momento?',basics,
    ['Momento de endireitamento','Momento de guinada','Momento de trim longitudinal','Momento de inércia da área'],
    'Seu módulo é o peso da embarcação multiplicado pelo braço de endireitamento GZ.')
  add('treino.21','Estabilidade','Fácil','Em que situação um tanque largo causa maior preocupação com o efeito de superfície livre?',basics,
    ['Parcialmente cheio, sem divisórias','Totalmente vazio e seco','Completamente cheio, sem ar','Preenchido com lastro sólido fixo'],
    'O líquido pode deslocar-se para o bordo baixo e reduzir a altura metacêntrica efetiva.')
  add('treino.22','Meteorologia','Fácil','Ar quente e úmido desloca-se horizontalmente sobre água fria e esfria até a saturação. Que fenômeno pode surgir?',weather,
    ['Nevoeiro de advecção','Nevoeiro de radiação terrestre','Brisa marítima','Frente quente obrigatória'],
    'O deslocamento leva a massa de ar sobre uma superfície mais fria que resfria sua camada inferior.')
  add('treino.23','Meteorologia','Fácil','Uma estação registra aumento de pressão ao se aproximar do centro de um sistema fechado de isóbaras. Que sistema é esse?',weather,
    ['Anticiclone','Depressão','Cavado de baixa pressão','Ciclone tropical'],
    'No anticiclone, a pressão central é maior que a das áreas vizinhas.')
  add('treino.24','Meteorologia','Fácil','Qual é o sentido típico da circulação do vento em superfície ao redor de uma baixa pressão no Hemisfério Sul?',weather,
    ['Horário e convergente','Horário e divergente','Anti-horário e convergente','Anti-horário e divergente'],
    'A rotação terrestre favorece o giro horário nessa baixa e o atrito permite fluxo para dentro.')
  add('treino.25','Meteorologia','Fácil','Como se chama o transporte horizontal de calor pelo vento de uma região para outra?',weather,
    ['Advecção térmica','Radiação solar','Condensação','Condução no casco'],
    'A advecção transporta propriedades com o movimento horizontal do ar.')
  add('treino.26','Publicações náuticas','Fácil','Na característica luminosa Iso 8s, quanto dura cada intervalo claro e cada intervalo escuro do ciclo?',chart,
    ['4 s de luz e 4 s de escuro','8 s de luz e 8 s de escuro','2 s de luz e 6 s de escuro','6 s de luz e 2 s de escuro'],
    'Uma luz isofásica alterna luz e obscuridade de igual duração dentro do período indicado.')
  add('treino.27','Publicações náuticas','Fácil','Que publicação da DHN deve ser acompanhada para aplicar as correções divulgadas para o Roteiro?',chart,
    ['Avisos aos Navegantes','Tábuas das Marés','Lista de Sinais Cegos','Almanaque Náutico'],
    'Os avisos incluem correções destinadas aos volumes do Roteiro.')
  add('treino.28','Balizamento','Fácil','Um sinal cardinal norte está junto a uma laje. Por qual lado do sinal fica o quadrante indicado para passagem?',basics,
    ['Norte','Sul','Leste','Oeste'],
    'O nome do sinal cardinal identifica o quadrante de águas navegáveis em relação à marca.')
  add('treino.29','Balizamento','Fácil','Que ritmo de luz branca identifica uma marca de perigo isolado entre as alternativas?',basics,
    ['Grupo de dois lampejos','Grupo de três lampejos rápidos','Nove lampejos rápidos por grupo','Seis lampejos rápidos e um longo'],
    'O grupo de dois lampejos brancos corresponde à marca de perigo isolado. Os demais ritmos indicam cardinais.')
  add('treino.30','Governo e manobra','Fácil','Em águas abertas, duas embarcações de propulsão mecânica estão à vista uma da outra. Pela regra 34, o que comunica uma delas ao emitir um apito curto de manobra?',rules,
    ['Estou guinando para boreste','Estou guinando para bombordo','Estou dando máquinas atrás','Tenho dúvida sobre sua manobra'],
    'Um apito curto indica guinada para boreste, dois para bombordo e três indicam máquinas atrás.')
  scenarios(add)
  return bank
}

// Apenas o histórico consulta as séries retiradas do treino.
export function archivedMasterBank(shared){
  const bank=shared.filter(q=>['Navegação','Correntes','Radar','RIPEAM','Balizamento'].includes(q.topic))
  const add=writer(bank)
  for(let n=1;n<=12;n++) oldExercises(n,add)
  add('treino.1','GPS e instrumentos','Fácil','Uma estação de coordenadas conhecidas calcula correções para os receptores próximos. Que sistema usa esse recurso?',electronic,
    ['DGPS','AIS','EPIRB','ARPA'],
    'A estação diferencial compara as observações dos satélites com sua posição conhecida e transmite correções.')
  return bank
}

function oldExercises(n,add){
  const minutes=2*n
  const distance=minutes*5
  const latitude=10+n
  const stem='Carta didática de Mercator · norte para cima, leste à direita. A e B estão no meridiano 043°10′ W. A fica em 23°'+latitude+'′ S e B em 23°'+(latitude+minutes)+'′ S. '
  add('lat'+n,'Carta náutica','Fácil',stem+'Qual a distância AB em milhas náuticas?',chart,
    [minutes,minutes*2,minutes/2,minutes+1].map(String),'Na escala lateral de latitudes, cada minuto corresponde a uma milha náutica. Subtraia os minutos das latitudes.')
  add('eta'+n,'Carta náutica','Média',stem+'Saindo de A às 08h00 a 12 nós sobre o fundo, quando chega a B?',navigation,
    [distance,minutes*4,minutes*6,minutes*10].map(m=>'08h + '+m+' min'),'A distância é de '+minutes+' MN. A 12 nós, cada milha exige cinco minutos.')
  add('plot'+n,'Carta náutica','Média',stem+'A partir de A, navega-se para o sul verdadeiro por '+n+' MN. Qual a latitude de chegada?',navigation,
    [latitude+n,latitude-n,latitude+2*n,latitude+3*n].map(m=>'23°'+m+'′ S'),'Ao navegar para sul no hemisfério sul, some '+n+' minutos à latitude inicial.')
  const east=n+11
  add('fix'+n,'Carta náutica','Difícil',stem+'Uma marcação verdadeira 000° de um farol em 23°02′ S, 043°'+east+'′ W cruza o paralelo de B. Qual é a posição da embarcação?',navigation,
    [latitude+minutes,latitude].flatMap(m=>[east,east+1].map(l=>'23°'+m+'′ S · 043°'+l+'′ W')),'A linha norte–sul conserva a longitude do farol. A outra linha fornece a latitude de B.')
  const heading=40+n*10
  add('compass'+n,'Rumos e marcações','Média','Rumo da agulha '+heading+'°, desvio 3° W e declinação '+(n+4)+'° E. Qual o rumo verdadeiro?',navigation,
    [heading+n+1,heading+n+7,heading-n-1,heading+n+4].map(v=>v+'°'),'Aplique oeste negativo e leste positivo. '+heading+' − 3 + '+(n+4)+' = '+(heading+n+1)+'°.')
  add('bearing'+n,'Rumos e marcações','Fácil','Proa verdadeira '+heading+'°. O farol está 35° por bombordo. Qual sua marcação verdadeira?',navigation,
    [heading-35,heading+35,heading+145,heading+215].map(v=>(v%360)+'°'),'A marcação polar a bombordo é subtraída da proa. '+heading+' − 35 = '+(heading-35)+'°.')
  add('tide'+n,'Marés','Média','Sondagem de 32 dm na carta, altura de maré de '+n+' dm e calado de 20 dm. Sem efeitos dinâmicos, qual a folga sob a quilha?',tides,
    [12+n,12-n,32+n,52+n].map(v=>v+' dm'),'Some a maré à sondagem e desconte o calado. 32 + '+n+' − 20 = '+(12+n)+' dm.')
  add('gm'+n,'Estabilidade','Difícil','KM de '+(90+n)+' cm e KG de 80 cm. A superfície livre reduz GM em 5 cm. Qual a altura metacêntrica corrigida?',basics,
    [5+n,10+n,15+n,90+n].map(v=>v+' cm'),'GM corrigida = KM − KG − correção de superfície livre = '+(5+n)+' cm.')
  const start=38+n
  const speed=4+n
  const advance=speed*2
  const beyond23=m=>'24°'+String(m-60).padStart(2,'0')+'′ S'
  const position=m=>m<60 ? '23°'+String(m).padStart(2,'0')+'′ S' : beyond23(m)
  add('parallel'+n,'Navegação estimada','Média','Sem vento nem corrente, a embarcação parte de '+position(start)+' com rumo verdadeiro 000° e velocidade de '+speed+' nós. Qual a latitude após duas horas?',navigation,
    [start-advance,start-speed,start+advance,start-advance+1].map(position),'O movimento para norte reduz a latitude sul em '+advance+' minutos. Converta graus em minutos antes de subtrair.')
  const observed=75+5*n
  add('relative'+n,'Rumos e marcações','Média','Na proa verdadeira '+observed+'°, uma ilha tem marcação relativa circular de 280°. Qual é a marcação verdadeira?',navigation,
    [observed+280,observed,observed+180,observed+80].map(v=>((v+360)%360)+'°'),'Some a marcação relativa no sentido horário à proa e reduza o resultado ao intervalo de 0° a 359°. '+observed+' + 280 − 360 = '+(observed-80)+'°.')
  add('scale'+n,'Navegação estimada','Fácil','Numa carta de escala 1:50.000, a pernada mede '+n+' cm. Qual a distância em metros no terreno?',chart,
    [n*500,n*50,n*5000,n*100].map(v=>v+' m'),'Cada centímetro equivale a 50.000 cm, ou 500 m. Multiplique '+n+' por 500.')
  add('drift'+n,'Correntes','Difícil','Em três horas a estima sem corrente termina '+(n*3)+' MN a oeste da posição observada, na mesma latitude. Admita corrente constante como única causa. Qual o rumo e a velocidade da corrente?',navigation,
    ['090° · '+n+' nós','270° · '+n+' nós','090° · '+(n*3)+' nós','270° · '+(n*3)+' nós'],'Trace o vetor da estima para a posição observada. Ele aponta para leste, e a razão entre '+(n*3)+' MN e 3 h é '+n+' nós.')
}

function scenarios(add){
  const marks='IALA · Sistema de Balizamento Marítimo, região B'
  add('lat-costa','Carta náutica','Média','Na carta de Mercator, uma pernada oblíqua perto de 24° S tem abertura de compasso igual a 8′ na escala lateral à altura da pernada e a 8,8′ na escala de longitudes. Que distância deve entrar na estima?',chart,
    ['8 MN','8,8 MN','16,8 MN','0,8 MN'],
    'Transporte a abertura para a escala de latitudes próxima da pernada. A extensão de um minuto de longitude varia com a latitude. Somar as leituras contaria duas vezes o mesmo segmento.')
  add('eta-fundeio','Carta náutica','Média','Na derrota traçada, o trecho até o fundeadouro mede 6 MN e o seguinte, até a marina, 4 MN. Às 09h começa o primeiro trecho a 6 nós sobre o fundo. A espera no fundeadouro dura 20 minutos e o último trecho é feito a 8 nós. A que horas se alcança a marina?',navigation,
    ['10h50','10h30','10h20','11h00'],
    'A primeira pernada toma uma hora. A saída do fundeadouro ocorre às 10h20 e as 4 MN finais exigem meia hora. Calcular uma velocidade média simples ignora os tempos de cada trecho.')
  add('eta-limite','Carta náutica','Difícil','O ponto de espera fica 9 MN antes da ponte na derrota marcada. É preciso estar na ponte às 14h40. A velocidade máxima sobre o fundo é 6 nós nas 3 MN finais e 12 nós nas demais. Qual a saída mais tardia do ponto de espera, sem paradas?',navigation,
    ['13h40','13h55','13h10','14h10'],
    'Reserve 30 minutos para as 3 MN finais e outros 30 para as 6 MN iniciais. Retroceda uma hora. Usar 12 nós até a ponte daria 13h55 e violaria a restrição.')
  add('plot-paralelo','Carta náutica','Fácil','A lancha segue o paralelo de 22°40′ S, de 043°09′ W para 043°16′ W. Com o norte no alto da carta, em que direção fica o destino e qual é o rumo verdadeiro dessa pernada?',chart,
    ['À esquerda, 270°','À direita, 090°','Abaixo, 180°','Acima, 000°'],
    'O aumento da longitude oeste desloca o ponto para a esquerda. A latitude constante exclui o deslocamento ao norte ou ao sul.')
  add('plot-seguranca','Carta náutica','Difícil','Na carta, um segmento de reta entre dois pontos de passagem cruza uma área circular de raio 0,6 MN em torno de uma pedra. A menor distância do segmento à pedra é 0,4 MN. As duas pontas ficam a mais de 1 MN dela. O que mostra o traçado?',chart,
    ['A pernada invade a área em 0,2 MN no ponto mais próximo','A folga mínima supera 0,4 MN porque as pontas estão fora','A reta é tangente à área','A invasão máxima é de 0,6 MN'],
    'Verifique o segmento inteiro. A distância mínima é menor que o raio e a diferença é 0,2 MN. Uma tangência exigiria distância igual ao raio.')
  add('fix-traves','Carta náutica','Média','Às 11h, um farol em 22°50′ S, 043°08′ W é visto na marcação verdadeira 090°. No mesmo instante, uma torre em 22°53′ S, 043°12′ W é vista na marcação verdadeira 180°. Despreze a curvatura neste trecho. Onde se cruzam as linhas de posição?',navigation,
    ['22°50′ S, 043°12′ W','22°53′ S, 043°08′ W','22°50′ S, 043°08′ W','22°53′ S, 043°12′ W'],
    'O barco está a oeste do farol, no paralelo dele, e ao norte da torre, no meridiano dela. Inverter as coordenadas coloca a embarcação em outra interseção.')
  add('fix-transporte','Carta náutica','Difícil','Às 08h toma-se uma marcação de um cabo. Às 08h20 toma-se outra de uma torre. Nesse intervalo o barco avançou 3 MN para leste sobre o fundo. Para obter a posição das 08h20, como combinar os traçados?',navigation,
    ['Transportar a primeira linha 3 MN para leste e cruzá-la com a segunda','Transportar a primeira linha 3 MN para oeste','Cruzar as duas linhas originais','Deslocar ambas as linhas 3 MN para leste'],
    'Leve a linha mais antiga até o instante da segunda observação, com o deslocamento efetivo do barco. A linha da torre já corresponde às 08h20.')
  add('caso.canal','Balizamento','Média','Um veleiro sai de um porto brasileiro no sentido oposto ao convencional do balizamento. Ao passar entre duas marcas laterais comuns da região B, quais cores vê por bombordo e por boreste, respectivamente?',marks,
    ['Encarnada e verde','Verde e encarnada','Amarela e encarnada','Verde e branca'],
    'No sentido convencional da região B, o encarnado fica a boreste. Na saída descrita, os bordos se invertem. Amarelo identifica marca especial.')
  add('caso.cardinal','Balizamento','Média','Após uma avaria na luz, restaram visíveis dois cones pretos com os vértices unidos. Em qual quadrante em relação à marca a carta deve indicar as águas do lado recomendado para passagem?',marks,
    ['Oeste','Leste','Sul','Norte'],
    'Vértices unidos identificam a cardinal oeste. Bases unidas indicam leste. Os dois vértices para cima ou para baixo indicam norte ou sul.')
  add('caso.luz','Balizamento','Difícil','À noite, um sinal branco exibe seis lampejos rápidos seguidos de um lampejo longo. O tripulante anotou apenas os seis primeiros. Qual detalhe resolve a identificação e de que lado da marca fica a passagem indicada?',marks,
    ['O lampejo longo completa o sinal da cardinal sul','Os seis rápidos indicam a cardinal leste','O lampejo longo indica águas seguras em todos os quadrantes','O grupo identifica perigo isolado'],
    'A cardinal sul acrescenta um longo aos seis rápidos. Leste tem três rápidos e perigo isolado tem dois lampejos brancos. A marca de águas seguras não usa essa sequência.')
  add('caso.enfiacao','Navegação','Média','No canal, os dois faróis de um alinhamento aparecem sobrepostos. A carta identifica ambos e a embarcação está no prolongamento do alinhamento. Que informação ainda falta para obter um ponto único?',navigation,
    ['Uma segunda linha de posição que corte o alinhamento','A distância entre os dois faróis já cartografados','Outra leitura simultânea da direção do mesmo alinhamento','Apenas a proa verdadeira do barco'],
    'A coincidência fornece uma reta. Uma distância a um dos faróis, no prolongamento conhecido, pode fixar o ponto. Repetir a direção deixa a mesma incógnita.')
  add('caso.estima','Navegação estimada','Média','O último ponto observado foi às 14h. Às 14h40, o navegador dispõe apenas dos rumos e distâncias navegados desde então. Às 14h45 obtém duas marcações simultâneas de pontos conhecidos. Como registrar as posições das 14h40 e 14h45?',navigation,
    ['Estimada e observada','Observada e estimada','Ambas observadas','Ambas estimadas'],
    'A primeira posição resulta do avanço desde um ponto conhecido. A segunda vem de observações independentes de terra. O intervalo curto não muda a natureza de cada posição.')
  add('caso.vetor','Correntes','Difícil','Uma lancha faz 8 nós para o norte através da água. A corrente corre para leste a 6 nós. Sem vento, que par de curso e velocidade sobre o fundo deve aparecer no GPS?',navigation,
    ['037° e 10 nós','053° e 10 nós','323° e 10 nós','045° e 14 nós'],
    'Os vetores são perpendiculares. A hipotenusa mede 10 nós e o ângulo a partir do norte é arctan de 6/8, cerca de 37°. O valor de 53° parte do eixo leste.')
  add('caso.deriva','Correntes','Média','Na travessia de um canal com corrente uniforme para sul, uma lancha aponta diretamente para o cais situado a leste. O piloto decide conservar a proa e dobrar a velocidade na água. O que ocorre com o tempo de travessia e o afastamento ao sul?',navigation,
    ['Ambos caem à metade','O tempo cai à metade e o afastamento permanece igual','O tempo permanece igual e o afastamento dobra','O tempo cai à metade e o afastamento zera'],
    'A velocidade para leste dobra. A corrente atua durante metade do tempo e ainda produz deslocamento para sul. Para zerar a deriva seria preciso compensar a direção.')
  add('caso.rotamar','Correntes','Difícil','Uma embarcação precisa manter a trajetória 090° sobre o fundo. Seu motor permite 5 nós na água e há corrente de 3 nós para norte. Desprezando o vento, qual componente da velocidade na água deve apontar para sul e quanto sobra para avançar para leste?',navigation,
    ['3 nós para sul e 4 nós para leste','3 nós para sul e 2 nós para leste','4 nós para sul e 3 nós para leste','3 nós para norte e 4 nós para leste'],
    'É preciso anular os 3 nós para norte. As componentes são ortogonais e a componente leste vale a raiz de 25 menos 9. A subtração direta de módulos só se aplica a vetores colineares.')
  add('caso.abatimento','Marés','Média','O diário registra uma baixa-mar de 0,3 m, seguida de preamar de 1,9 m. Um tripulante lança 1,9 m na coluna de amplitude dessa enchente. Que valor cabe na coluna e por quê?',tides,
    ['1,6 m, pela diferença entre os extremos','2,2 m, pela soma das duas alturas','1,1 m, pela média das alturas','1,9 m, por ser a maior leitura'],
    'A amplitude dessa maré é o desnível entre preamar e baixa-mar consecutivas. As duas alturas têm o mesmo nível de referência, que se cancela na subtração.')
  add('caso.ponte','Marés','Difícil','No mesmo canal há um banco e uma ponte. A travessia do banco requer altura de maré de pelo menos 1,2 m. A ponte só permite a passagem com altura de até 1,6 m. As duas condições já incluem as margens. Na enchente, qual leitura simultânea atende ao plano?',tides,
    ['1,4 m','1,0 m','1,8 m','2,0 m'],
    'A água mais alta ajuda no banco e reduz o vão sob a ponte. A interseção das duas restrições vai de 1,2 a 1,6 m. Só 1,4 m pertence ao intervalo.')
  add('caso.ciclo','Marés','Média','Em uma estação, a previsão para um dia lunar indica duas preamares e duas baixa-mares com grande desigualdade entre as alturas das preamares. Qual regime tem esse padrão típico?',tides,
    ['Misto com predominância semidiurna','Diurno puro','Semidiurno com alturas praticamente iguais','Ausência de variação periódica'],
    'Há dois ciclos no dia lunar e desigualdade diurna marcante. A contagem de extremos isoladamente não permite ignorar a diferença entre as alturas.')
  add('caso.radar','Radar','Difícil','Na apresentação de movimento relativo, três posições de um eco, a intervalos iguais, ficam sobre uma reta que passa pelo centro e se aproximam dele em passos iguais. Mantidos os movimentos, o que se deduz?',electronic,
    ['A distância de maior aproximação tende a zero','O alvo está necessariamente fundeado','Os rumos verdadeiros são necessariamente opostos','O alvo tem a mesma velocidade vetorial do observador'],
    'A reta relativa aponta para a origem. Isso permite estimar a aproximação, mas há várias combinações de movimentos verdadeiros compatíveis com ela. Velocidades vetoriais iguais produziriam eco estacionário.')
  add('caso.radar-ilha','Radar','Média','Uma ilha isolada aparece no radar e na carta. Mede-se apenas sua distância a um ponto identificável da costa. Sem marcação nem outra observação, qual é o lugar geométrico das posições possíveis da lancha?',electronic,
    ['Circunferência centrada no ponto identificado, com raio igual à distância','Reta que passa pela ilha e pelo norte verdadeiro','Paralelo da extremidade da ilha','Reta perpendicular ao rumo da lancha'],
    'A distância fixa o raio, sem indicar direção. A reta de marcação dependeria da leitura angular do eco. Uma segunda observação independente pode reduzir a ambiguidade.')
  add('caso.radar-sombra','Radar','Média','Depois da instalação de um mastro, ecos fracos desaparecem repetidamente no mesmo setor relativo à proa. Quando o barco muda de proa, outros ecos passam a desaparecer nesse setor. Qual hipótese explica melhor a observação?',electronic,
    ['Sombra causada por obstáculo a bordo','Faixa fixa de chuva sobre uma ilha','Erro constante da escala de distância','Mudança do datum da carta'],
    'A obstrução gira com a embarcação e atenua o feixe em um setor relativo fixo. A chuva acompanha a região e o datum não bloqueia a antena.')
  add('caso.radar-ajuste','Radar','Média','Com mar agitado, o operador aumenta muito o controle de retorno do mar e a tela fica limpa perto do centro. Uma boia próxima também some. Qual conclusão cabe antes de considerar livre o setor?',electronic,
    ['O ajuste pode ter suprimido ecos pequenos junto com o retorno do mar','O controle apagou apenas ondas, preservando todos os alvos','A boia saiu do alcance máximo do radar','A ausência de eco prova que a boia foi recolhida'],
    'O controle de mar reduz a resposta a curta distância e pode ocultar alvos de pouco retorno. Uma tela limpa por si só não confirma a ausência do alvo.')
  add('caso.reboque','RIPEAM','Média','Uma embarcação de propulsão mecânica reboca outra pela popa. O cabo entre a popa do rebocador e a proa do rebocado mede 175 m. O rebocado mede 35 m. Quantas luzes de mastro em linha vertical devem indicar o comprimento desse reboque à noite?',rules+' · Regra 24(a)',
    ['Três, pois o conjunto rebocado ultrapassa 200 m','Duas, pois o cabo mede menos de 200 m','Uma, pois há apenas um rebocado','Quatro, contando a luz amarela de reboque'],
    'Meça da popa do rebocador à extremidade de ré do reboque. O total é 210 m, acima de 200 m. A luz amarela de reboque fica sobre a de alcançado e não entra na contagem das luzes de mastro.')
  add('caso.duvida','RIPEAM','Média','Duas embarcações estão à vista e se aproximam. Uma delas não consegue entender a intenção da outra e tem dúvidas de que a manobra em curso seja suficiente para evitar a colisão. Qual é o sinal sonoro de dúvida previsto para essa situação?',rules+' · Regra 34(d)',
    ['Pelo menos cinco apitos curtos e rápidos','Exatamente três apitos curtos','Dois apitos longos e um curto','Um apito longo a cada dois minutos'],
    'A dúvida exige uma sequência rápida de pelo menos cinco curtos. Três curtos indicam máquinas dando atrás. Dois longos e um curto comunicam intenção de ultrapassagem em canal estreito. O sinal periódico de um longo tem outro contexto.')
  add('caso.nevoeiro','RIPEAM','Difícil','Em visibilidade restrita, duas embarcações fora do alcance visual uma da outra estão em risco de colisão. O único contato é pelo radar, a vante do través, e não se trata de ultrapassagem. Se a manobra envolver mudança de rumo, qual deve ser evitada tanto quanto possível?',rules+' · Regra 19(d)',
    ['Guinar para bombordo','Guinar para boreste','Qualquer guinada antes de contato visual','Apenas a guinada para o bordo oposto àquele em que está o alvo'],
    'A regra 19 trata do contato sem visibilidade mútua. Para alvo à vante do través, salvo ultrapassagem, a restrição indicada é a guinada para bombordo. A regra de cruzamento à vista não resolve este caso.')
  add('caso.luzes','RIPEAM','Média','À noite, além das luzes de bordos e de alcançado, uma embarcação exibe em linha vertical duas luzes circulares, verde sobre branca. Que atividade indica esse conjunto?',rules+' · Regra 26',
    ['Pesca de arrasto com seguimento através da água','Pesca sem arrasto, parada','Embarcação sem governo','Embarcação de praticagem em serviço'],
    'Verde sobre branco indica arrasto. As luzes de bordos e de alcançado indicam seguimento. Pesca sem arrasto usa encarnado sobre branco e o prático usa branco sobre encarnado.')
  add('caso.fundeio','RIPEAM','Média','Uma embarcação de 28 metros está fundeada de dia em área comum de fundeio, sem estar encalhada. Que marca deve exibir na parte de vante, onde melhor possa ser vista?',rules+' · Regra 30',
    ['Uma esfera preta','Duas esferas pretas em linha vertical','Três esferas pretas em linha vertical','Um cilindro preto'],
    'Uma esfera indica fundeio. Duas identificam embarcação sem governo e três indicam encalhe. O cilindro é a marca de restrição pelo calado.')
  add('caso.pressionar','Governo e manobra','Média','Em marcha a vante, durante uma guinada franca para boreste, a popa varre o lado de um píer. Qual é o sentido inicial do movimento lateral da popa em relação à trajetória anterior?',basics,
    ['Para bombordo','Para boreste, acompanhando a proa','Exclusivamente para vante','Exclusivamente para ré'],
    'A embarcação gira em torno de um ponto de pivô. A parte a ré desse ponto varre o bordo oposto ao da guinada da proa. É essa varredura que importa junto ao píer.')
  add('caso.eco','GPS e instrumentos','Média','A posição do GPS coincide com o eixo do canal na carta. O indicador XTE também marca zero, mas a profundidade medida é incompatível com a carta mesmo após as correções de maré e transdutor. Por que os dois primeiros dados podem concordar apesar de um erro de posição?',electronic,
    ['O XTE pode ser calculado com a mesma posição do GPS','O XTE é uma sondagem acústica independente','O XTE corrige automaticamente o nível da maré','O XTE sempre indica o erro de longitude da carta'],
    'O afastamento da derrota é calculado a partir da posição recebida e da linha planejada. A concordância entre dois resultados dependentes não constitui uma segunda observação independente.')
  add('caso.altura','Estabilidade','Média','Sem embarcar nem desembarcar pesos, uma caixa pesada é içada do porão e fixada no convés, no mesmo plano longitudinal de simetria. Admitindo KM constante, como variam o deslocamento e a altura metacêntrica inicial?',basics,
    ['Deslocamento constante e GM menor','Deslocamento maior e GM constante','Deslocamento constante e GM maior','Deslocamento menor e GM menor'],
    'A caixa já estava a bordo. O deslocamento se conserva, o centro de gravidade sobe e a diferença KM menos KG diminui. O movimento vertical não equivale a retirar peso.')
  add('caso.publicacao','Publicações náuticas','Média','Uma carta eletrônica de pequena escala e uma carta de maior escala, ambas atualizadas e de mesma qualidade de levantamento, cobrem a aproximação de uma enseada. Qual produto oferece mais detalhe local e por qual razão?',chart,
    ['A de 1:10.000, pois 1 cm representa 100 m','A de 1:100.000, pois 1 cm representa 100 m','A de 1:100.000, pois o denominador maior amplia a área no papel','Qualquer uma, pois ampliar a imagem cria os detalhes omitidos'],
    'A fração 1/10.000 é maior que 1/100.000. Nela, o mesmo trecho ocupa mais espaço. Ampliar a imagem de uma carta generalizada não recupera feições omitidas.')
}


const masterBooks=[
  ['I','Navegação e instrumentos',[
    'Barros · Navegar é Fácil','Catanhede · Navegue Tranquilo, vol. II',
    'Miguens · Navegação, a Ciência e a Arte, vol. I','Miguens · Navegação Eletrônica e em Condições Especiais, vol. III',
    'Rocha · GPS, uma abordagem prática','Felipe · Capitão-Amador Navegando Seguro em Cruzeiros de Alto Mar','Cortes · Navegação Integrada'
  ]],
  ['II','Publicações náuticas',[
    'Roteiro da Costa Sul','Lista de Faróis','Tábuas das Marés','Avisos aos Navegantes','Catálogo de Cartas e Publicações',
    'Carta 12000 · Símbolos, abreviaturas e termos das cartas náuticas','Lista de Auxílios-Rádio','Cartas de Correntes de Maré',
    'Atlas de Cartas Piloto','Listas de Sinais Cegos'
  ]],
  ['III','Normas e segurança',[
    'RLESTA e NORMAM-211/DPC','Rezende · Sobrevivência no Mar','Lobo · Meteorologia e Oceanografia','RIPEAM'
  ]]
]

export function masterReading(main,storage,user){
  readingView(main,storage,user,masterBooks,`<p>Programa e bibliografia sugerida · NORMAM-211/DPC, Anexo 5-A, item 2.</p>
    <p><a href="https://www.marinha.mil.br/cpba/sites/www.marinha.mil.br.cpba/files/2025-04/Instru%C3%A7%C3%B5es%20Geraris%20para%20o%20Exame%20Escrito%20para%20Mestre%20Amador.pdf#page=2">Programa e bibliografia do exame (PDF)</a></p>
    <p><a href="https://www.marinha.mil.br/dpc/normam-211">Marinha · Norma e anexos</a></p>
    <p><a href="https://hotmart.com/pt-BR/club/enauti/products/1349691">eNauti · Curso e questionários</a></p>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/quiz/M7qZkKajOx">2.Q1 · Calunga e problemas de navegação</a>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/quiz/ROx6BYZJeD">2.Q2 · Fundamentos</a>
`)
  main.querySelector('h1').textContent='Bibliografia de Mestre Amador'
  for(const link of main.querySelectorAll('a')){
    link.target='_blank'
    link.rel='noopener noreferrer'
  }
}

export function masterPaper(bank,shuffle,seen=new Map()){
  // Desempate aleatório entre questões com a mesma exposição, inclusive inéditas.
  const last=q=>seen.get(String(q.id)) ?? 0
  const draw=items=>shuffle(items).sort((a,b)=>last(b)-last(a))

  const groups=new Map()
  for(const q of bank){
    if(!groups.has(q.topic)) groups.set(q.topic,[])
    groups.get(q.topic).push(q)
  }
  const charts=groups.get('Carta náutica') ?? []
  groups.delete('Carta náutica')
  const plot=['lat','eta','plot','fix'].map(key=>draw(charts.filter(q=>q.id.startsWith('ma.'+key))).pop())
  const topics=shuffle([...groups.values()].map(draw))
  if(topics.reduce((sum,items)=>sum+items.length,0)<36 || plot.includes(undefined)) throw Error('Simulado incompleto')
  const paper=[]
  while(paper.length<36){
    // Esgote as inéditas antes de voltar a um tema sem questões novas.
    const active=topics.filter(items=>items.length)
    const oldest=Math.min(...active.map(items=>last(items.at(-1))))
    for(const items of active){
      if(last(items.at(-1))!==oldest) continue
      paper.push(items.pop())
      if(paper.length===36) break
    }
  }
  return shuffle([...plot,...paper])
}

// As questões de carta apresentam apenas os dados do traçado correspondente.
const diagrams={
  'ma.lat-costa':['M42 122L235 30M278 122V30M274 30H282M274 122H282M42 135H235','25,111,A|243,30,B|235,22,8′ lat.|105,151,8,8′ long.'],
  'ma.eta-fundeio':['M20 110L149 48L294 110','14,132,Saída|114,32,Fundeadouro|253,132,Marina|49,66,6 MN|214,66,4 MN'],
  'ma.eta-limite':['M20 87H296M202 69V105M282 55V119M292 55V119','12,111,Espera|254,139,Ponte|72,72,6 MN|224,72,3 MN|65,44,12 nós|226,44,6 nós'],
  'ma.plot-paralelo':['M48 76H272M48 64V88M272 64V88','16,53,043°16′ W|225,53,043°09′ W|123,100,22°40′ S|253,136,N ↑'],
  'ma.plot-seguranca':['M16 62H304M160 62V98M154 98H166M160 92V104M214 98a54 54 0 1 0-108 0a54 54 0 1 0 108 0','10,51,A|298,51,B|166,83,0,4 MN|172,116,Pedra|8,148,Raio de exclusão 0,6 MN'],
  'ma.fix-traves':['M72 38H262M72 121H262M72 38V121M262 38V121M262 38h.1M72 121h.1','34,25,043°12′ W|222,25,043°08′ W|247,54,Farol|56,138,Torre|5,55,22°50′ S|5,116,22°53′ S'],
  'ma.fix-transporte':['M22 130L96 25M182 23L288 124M115 84H194l-8 -6m8 6 -8 6','18,22,Cabo 08h|192,20,Torre 08h20|118,73,3 MN E']
}

export function masterChart(main,q){
  if(q.topic!=='Carta náutica') return
  const diagram=diagrams[q.id]
  if(diagram){
    const [path,labels]=diagram
    const figure=document.createElement('figure')
    figure.style.margin='8px 0'
    const notes=labels.split('|').map(label=>{
      const [x,y,...parts]=label.split(',')
      const text=parts.join(',')
      return '<text x="'+x+'" y="'+y+'">'+text+'</text>'
    })
    figure.innerHTML=`<svg role="img" aria-label="Esquema da questão de carta náutica" viewBox="0 0 320 160" style="width:100%;background:#ddf3f6;border-radius:12px;font:13px system-ui;fill:#113251">
      <path d="${path}" fill="none" stroke="#326470" stroke-width="2"/>${notes.join('')}
    </svg><small>Esquema para estudo · sem escala</small>`
    main.querySelector('.questionPrompt').before(figure)
    return
  }
  const number=Number(q.id.match(/\d+$/)[0])
  const first=10+number
  const last=first+2*number
  const figure=document.createElement('figure')
  figure.style.margin='8px 0'
  const marks=[first,last].map((m,i)=>{
    const y=i?132:36
    return `<path d="M12 ${y}H310" stroke="#628e99" stroke-dasharray="4 3"/>
      <circle cx="175" cy="${y}" r="5" fill="#075767"/>
      <text x="185" y="${y-6}">${i?'B':'A'}</text>
      <text x="12" y="${y-5}">23°${m}′ S</text>`
  })
  figure.innerHTML=`<svg role="img" aria-label="Esquema didático de A e B no mesmo meridiano" viewBox="0 0 320 160" style="width:100%;background:#ddf3f6;border-radius:12px;font:13px system-ui;fill:#113251">
    <path d="M175 21V150M280 56V20l-5 9m5-9 5 9" fill="none" stroke="#326470" stroke-width="2"/>
    <text x="140" y="16">043°10′ W</text><text x="275" y="15">N</text>${marks.join('')}
  </svg><small>Esquema para estudo · sem escala</small>`
  main.querySelector('.questionPrompt').before(figure)
}
