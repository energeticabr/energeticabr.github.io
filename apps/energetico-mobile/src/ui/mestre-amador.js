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
    <p><a href="https://hotmart.com/pt-BR/club/enauti/products/1349691">eNauti · Curso e questionários</a> Os três simulados abaixo exigem acesso ao curso.</p>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/quiz/M7qZkKajOx">2.Q1 · Calunga e problemas de navegação</a>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/quiz/ROx6BYZJeD">2.Q2 · Fundamentos</a>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/content/0Ov0VPl8ej">Simulado 1</a>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/content/PeAzy3Y37W">Simulado 2</a>
    <a href="https://hotmart.com/pt-BR/club/enauti/products/1349691/content/1465mlk3Od">Simulado 3</a>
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
