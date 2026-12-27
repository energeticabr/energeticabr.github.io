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
export function masterBank(shared){
  const bank = shared.filter(q=>['Navegação','Correntes','Radar','RIPEAM','Balizamento'].includes(q.topic))
  function add(id,topic,difficulty,prompt,source,answers,solution){
    const options=answers.map(text=>[text,solution])
    bank.push({id:'ma.'+id,topic,difficulty,prompt,source,options,origin:'Mestre Amador · Autoral'})
  }
  for(let n=1;n<=12;n++){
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
  add('treino.1','GPS e instrumentos','Fácil','Uma estação de coordenadas conhecidas calcula correções para os receptores próximos. Que sistema usa esse recurso?',electronic,
    ['DGPS','AIS','EPIRB','ARPA'],
    'A estação diferencial compara as observações dos satélites com sua posição conhecida e transmite correções.')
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
  return bank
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

export function masterPaper(bank,shuffle){
  const groups=new Map()
  for(const q of bank){
    if(!groups.has(q.topic)) groups.set(q.topic,[])
    groups.get(q.topic).push(q)
  }
  const charts=groups.get('Carta náutica') ?? []
  groups.delete('Carta náutica')
  const plot=['lat','eta','plot','fix'].map(key=>shuffle(charts.filter(q=>q.id.startsWith('ma.'+key)))[0])
  const topics=shuffle([...groups.values()].map(shuffle))
  if(topics.reduce((sum,items)=>sum+items.length,0)<36 || plot.includes(undefined)) throw Error('Simulado incompleto')
  const paper=[]
  while(paper.length<36){
    for(const items of topics){
      if(items.length) paper.push(items.pop())
      if(paper.length===36) break
    }
  }
  return shuffle([...plot,...paper])
}

export function masterChart(main,q){
  if(q.topic!=='Carta náutica') return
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
