// Uma explicação por afirmativa, na ordem impressa, independente da ordem dos botões.
const reboque = [
  'A tração disponível só produz o efeito desejado se o tipo e a posição do rebocador permitirem aplicá-la na direção necessária.',
  'Nos tratores, a propulsão fica a vante. Ela pode usar pás cicloidais Voith-Schneider ou unidades azimutais.',
  'A afirmação troca as posições preferenciais. O trator reverso trabalha bem na popa do assistido, enquanto o convencional tem limitações nessa posição.',
  'Na ação direta, o empuxo traciona o cabo no sentido da força desejada e permite controlar a popa.',
  'A ação indireta depende do escoamento sobre o casco do rebocador. Em baixa velocidade, essa força hidrodinâmica é pequena.'
]

const motivos = {
  'bz.caderno.an-20260110.46': [
    'O aparelho principal deve passar de 35° de um bordo a 30° do outro em até 28 segundos nas condições de ensaio da SOLAS II-1/29.',
    'O auxiliar deve passar de 15° de um bordo a 15° do outro em até 60 segundos nas condições de ensaio da mesma regra.',
    'A SOLAS V/25 prevê o emprego simultâneo em áreas que exigem cautela especial quando as unidades permitem essa operação. A expressão “a todo momento” amplia indevidamente a regra.',
    'A SOLAS V/26 estabelece como regra geral a verificação e o teste nas 12 horas anteriores à saída.',
    'O intervalo máximo de três meses previsto na SOLAS V/26 mantém a tripulação familiarizada com o governo de emergência.'
  ],
  'ma.enauti.2.2.23': [
    'A variação total é a soma algébrica do desvio da agulha com a declinação magnética. Os dois valores bastam para calcular a soma.',
    'A declinação é a diferença entre os referenciais verdadeiro e magnético. Some-a ao rumo magnético para obter o verdadeiro ou subtraia-a do verdadeiro para obter o magnético, respeitando o sinal.',
    'O desvio relaciona a agulha ao norte magnético. Falta o rumo magnético para calcular a declinação pela diferença entre os rumos verdadeiro e magnético.'
  ],
  'dpc2006-6': [
    'O hélice único fica próximo ao plano central, o que facilita manter o propulsor afastado das saliências laterais do submarino.',
    'O hélice de passo fixo inverte a rotação para produzir empuxo a ré. O de passo variável trabalha a ré com as pás em posição menos eficiente.',
    'O perfil do backing nozzle favorece o fluxo a ré em troca de uma pequena perda de rendimento a vante.',
    'A tubeira pode aumentar a tração axial sem melhorar a capacidade de mudar a direção do empuxo.',
    'A vantagem do flap do leme Becker depende do sentido do escoamento. Com seguimento a ré, o fluxo chega primeiro ao flap.'
  ],
  'dpc2006-9': [
    'Na escolta, a força dinâmica pode superar a tração estática. O comandante precisa conhecer o pico previsto.',
    'O tipo de rebocador e a tração estática indicam a assistência disponível.',
    'A tripulação do navio conhece os pontos de reboque aprovados. Essa informação parte do navio para o prático.',
    'Combinar como receber e largar o cabo permite coordenar o convés e o rebocador.',
    'A carga de trabalho admissível pertence aos acessórios do navio e deve ser informada pelo comandante ao prático.',
    'A velocidade planejada precisa ser compatível com a capacidade de acompanhamento do rebocador.',
    'Descer o material sob controle evita a queda livre do cabo e dos acessórios sobre o rebocador.'
  ],
  'dpc2006-10': [
    'O horário de saída mostra apenas o adiamento da desatracação. Faltam os horários de conclusão do reparo e de liberação após a falha do leme para afirmar que a demora total ficou abaixo de 36 horas.',
    'A comparação do calado com a profundidade corrigida pela maré permite perceber a falta de água sob a quilha antes do teste.',
    'O dever de comunicar o encalhe na zona de praticagem inclui a ocorrência junto ao cais.',
    'O encalhe está expressamente listado entre os acidentes no art. 14 da Lei 2.180.',
    'O art. 8º da LESTA atribui ao comandante a comunicação de acidentes e fatos da navegação à Autoridade Marítima.'
  ],
  'dpc2006-19': [
    'A posição da proa depende do tipo de rebocador e do ponto de saída do cabo. O método indireto exige um ângulo de ataque ao fluxo.',
    'Com maior velocidade, cresce a força hidrodinâmica no casco. A baixa velocidade predomina a tração dos propulsores.',
    'Para frear sem provocar guinada, a resultante deve atuar no eixo longitudinal do assistido em ambos os métodos.',
    'O braço entre o ponto de reboque e o centro de pressão determina o momento a equilibrar. Um braço menor exige menos esforço de compensação para a mesma força, liberando mais potência para a tração.',
    'Na escolta pela popa, o casco aproveita o fluxo para gerar forças de governo e de frenagem além da tração estática.'
  ],
  'dpc2006-48': [
    'As duas razões geométricas da prova caracterizam uma barcaça larga em relação ao calado e ao pontal.',
    'A regra da prova fixa 100 mm como mínimo e ressalva a correção pela posição da linha de convés.',
    'O critério considera o efeito do líquido que pode se deslocar no tanque. A combinação de 70% de enchimento e 30° não define por si só os tanques a incluir.',
    'A área sob a curva de braços de endireitamento até 30° mede a reserva de estabilidade dinâmica. O mínimo indicado é 0,055 m·rad.',
    'O critério citado exige pelo menos 0,15 m de altura metacêntrica para assegurar estabilidade inicial.'
  ],
  'dpc2008-22': [
    'O vão livre acima da água é comparado com a altura desde a linha de flutuação até o ponto mais alto. Medir desde a quilha inclui o calado.',
    'Quando a luz surge no horizonte, as alturas da luz e do olho permitem estimar o alcance geográfico e obter uma linha de posição.',
    'A corrente desloca a embarcação durante o percurso. Compensar esse deslocamento permite seguir a derrota prevista.',
    'O ponto de abortagem deve anteceder o trecho sem espaço ou profundidade para retornar. Depois desse limite, a saída já está comprometida.',
    'O planejamento começa pela visão geral da derrota. As cartas de maior escala servem ao detalhamento dos trechos.'
  ],
  'dpc2008-24': [
    'Na convenção usada na prova, mede-se o avanço da ordem de máquinas a ré até cessar o seguimento, partindo de uma velocidade típica de porto.',
    'A vantagem da guinada depende do espaço lateral, da velocidade e da capacidade de giro. O porte por si só não garante a superioridade alegada.',
    'Com velocidade moderada, a resistência do casco diminui à medida que o navio desacelera e o empuxo a ré domina a frenagem.',
    'O tempo de inversão deve ser comparado com a duração da parada. Em grandes navios, a inércia prolonga essa duração e reduz o peso relativo da inversão.'
  ],
  'dpc2008-30': [
    'Inverter o passo mantém o sentido de rotação. A geometria das pás pode reduzir a eficiência a ré em comparação com o hélice fixo.',
    'A resposta do conjunto a vapor à mudança de regime é mais lenta na comparação de máquinas da prova.',
    'A cobertura VHF depende do horizonte rádio, da altura das antenas e da propagação. Não há garantia dessa área mínima.',
    'O sistema posiciona o navio sobre dados cartográficos. Um erro na posição de um perigo na carta persiste mesmo com uma posição precisa do receptor.',
    'O benefício depende do tipo de operação, do custo e do desempenho requerido. Uma vantagem específica não se estende a toda a frota.'
  ],
  'dpc2008-38': [
    'A corrente favorece o movimento de quem desce o canal e dificulta sua parada. A preferência alegada para quem sobe inverte o critério.',
    'A lista é incompleta. Por exemplo, uma embarcação sobre colchão de ar operando sem deslocamento exibe uma luz amarela intermitente pela Regra 23.',
    'A redução de velocidade limita a marola e a interação hidrodinâmica que podem deslocar embarcações ou sobrecarregar amarras.',
    'Com 90 m, o navio exibe duas luzes de mastro. As três encarnadas verticais podem ser acrescentadas para indicar restrição de calado.',
    'Uma unidade integrada rígida é tratada como embarcação de propulsão mecânica. Esfera, losango e esfera indicam capacidade de manobra restrita.'
  ],
  'dpc2008-70': [
    'Na vazante, a corrente sai pela barra e encontra a proa de quem entra. A popa fica do lado de A, distante de B.',
    'A enchente leva o navio para dentro. O cabo da popa em A permite conter esse avanço.',
    'O cabo de proa para B ficaria na direção da corrente e perderia tensão com o avanço do navio.',
    'No estofo há pouca corrente. A proa pode avançar até a boia interior B mantendo o alinhamento de entrada.',
    'A é a boia exterior, destinada à popa nessa orientação. Prender a proa ali exigiria inverter o alinhamento final.'
  ],
  'dpc2008-72': [
    'Com o tirador saindo do cadernal móvel, sua própria tração também ajuda a sustentar o peso.',
    'Fixar a arreigada em outro suporte transfere a esse suporte parte da carga que recairia no cadernal fixo.',
    'Ao içar, o tirador vence o atrito das roldanas e recebe a maior tensão. Ao arriar, a distribuição se inverte.',
    'A volta de encapeladura serve para encapelar. Para tracionar outro cabo sem alça é preciso uma ligação que morda o cabo sob carga.',
    'Cada ramal de sustentação encurta à medida que a carga sobe. O tirador precisa recolher a soma desses encurtamentos.'
  ],
  'dpc2011-43': [
    'O vento relativo produz abatimento e momento de guinada. O ângulo de entrada precisa compensar esses efeitos.',
    'Embarcações vizinhas limitam o espaço para girar e podem alterar o vento e a corrente junto ao cais.',
    'O calado altera a resposta à corrente e a borda livre altera a área exposta ao vento.',
    'A capacidade de inverter o empuxo e de governar em baixa velocidade determina quanto se consegue corrigir a aproximação.',
    'A geometria do cais e a disposição das defensas condicionam o ponto de contato e o ângulo admissível.'
  ],
  'dpc2011-53': [
    'O jato pode acompanhar a superfície curva do casco e mudar de direção. Essa aderência caracteriza o efeito Coanda.',
    'A velocidade do jato altera a distribuição de pressão junto ao casco, o que relaciona o fenômeno ao princípio de Bernoulli.',
    'A reação se opõe à puxada. Na configuração da figura, ela reduz a força transversal em vez de produzir seguimento a ré.',
    'Como a reação atua afastada do centro de giro, cria um momento contrário ao da puxada.',
    'Em águas rasas o jato tem menos espaço para se dissipar. É a menor folga sob a quilha que reforça a necessidade de afastamento.'
  ],
  'dpc2011-71': [
    'O guincho de proa permite ao ASD trabalhar com os propulsores afastados do assistido. Com cabo pela popa, a geometria lembra a convencional.',
    'Com o cabo na proa, a tração longitudinal dá seguimento avante. Em águas restritas, falta espaço para alinhar a puxada e o navio sem governo não consegue corrigir a trajetória.',
    'No cenário portuário adotado pelo livro, o abrigo reduz a altura das ondas e sua contribuição para a força exigida em comparação com vento e corrente.',
    'Com cabo curto, a descarga do hélice pode atingir o costado e anular parte da tração.',
    'Sob carga lateral elevada, o mecanismo pode travar e impedir a liberação do cabo, mantendo o momento de adernamento.'
  ],
  'dpc2012-18': [
    'A série de Traub usa marcações polares, medidas a partir da proa até 180° para cada bordo. A marcação relativa é contada de 0° a 360° no sentido horário.',
    'O método exige reconhecer ângulos sucessivos com precisão. Essa exigência dificulta o uso em embarcações pequenas com agulhas pouco precisas.',
    'Uma queda de velocidade também aumenta o tempo entre observações. Para deduzir o efeito da corrente é preciso comparar o deslocamento observado com o previsto.',
    'Na marcação de 45°, a distância que falta até o través é igual à distância lateral ao objeto. Da marcação de 45° até 90° percorrem-se dois trechos iguais.',
    'O navegante observa o mesmo ponto após percorrer cada trecho de comprimento constante.'
  ],
  'dpc2012-20': [
    'Na lua nova e na cheia, os efeitos de maré dos dois astros se reforçam ao longo do mesmo eixo.',
    'A idade é contada desde a lua nova. Sete dias correspondem aproximadamente ao primeiro quarto e a cheia ocorre perto do 15º dia.',
    'Na quadratura, os efeitos de maré se compensam parcialmente e a amplitude diminui.',
    'MLWN é a média das baixa-mares de quadratura. A referência brasileira usual considera as baixa-mares de sizígia.',
    'Há duas quadraturas por lunação, no quarto crescente e no minguante. Em ambas os efeitos de maré se contrapõem parcialmente.'
  ],
  'dpc2012-32': reboque,
  'bz.caderno.rebocadores-20260321-31a35.35': reboque,
  'dpc2012-37': [
    'A classificação para águas interiores torna a embarcação inadequada ao emprego em mar aberto. Essa impropriedade caracteriza fato da navegação.',
    'O lançamento deliberado de carga para salvar o navio é alijamento. A poluição é consequência possível e não o critério que define o acidente.',
    'O alagamento revela água aberta. Levar deliberadamente o casco à margem para evitar o afundamento caracteriza varação. Ambos constam do art. 14.',
    'A recusa injustificada de prestar socorro está enumerada no art. 15 da Lei 2.180 entre os fatos da navegação.'
  ],
  'mb15-11': [
    'O alerta da EPIRB usa 406 MHz e a localização de aproximação usa 121,5 MHz. A afirmativa multiplica as frequências por mil ao usar GHz.',
    'COSPAS-SARSAT é o programa de detecção e localização de alertas de socorro por satélite.',
    'A descrição é do COSPAS-SARSAT. O Inmarsat fornece comunicações móveis por satélite.',
    'Os satélites polares do segmento LEOSAR recebem o alerta da baliza e o retransmitem a estações em terra.',
    'A chamada seletiva digital usa uma identidade numérica para chamar uma estação específica.'
  ],
  'mb15-50': [
    'Na onda ideal, as partículas descrevem órbitas. A onda transporta energia sem transportar toda a massa de água com a crista.',
    'Os lados estão invertidos. Coriolis desvia o movimento para a direita no hemisfério norte e para a esquerda no sul.',
    'A água trazida pela arrebentação retorna ao largo em um fluxo concentrado. A formação depende das ondas e do relevo do fundo.',
    'A prova usa a resultante do transporte de Ekman integrado na camada. O desvio de 90° vale para esse transporte, não para a velocidade na superfície.',
    'Temperatura e salinidade alteram a densidade. A água mais densa afunda e estabelece circulação entre massas de água.'
  ]
}

export function explicarAfirmativas(parent, question){
  const notas=motivos[question.id]
  if(!notas) return
  const resposta=question.options[0][0]
  const valores=question.cancelled ? [true,true,false,true,true] :
    question.enauti ? [true,true,false] :
    [...resposta.matchAll(/\(\s*([VF])\s*\)/g)].map(m=>m[1]==='V')
  if(valores.length!==notas.length) return

  const bloco=document.createElement('article')
  bloco.className='note'
  const titulo=document.createElement('h2')
  titulo.textContent=question.cancelled ? 'Análise para estudo · questão cancelada, sem pontuação' : 'Correção por afirmativa'
  bloco.append(titulo)
  notas.forEach((texto,i)=>{
    const linha=document.createElement('div')
    linha.className='reason '+(valores[i]?'correct':'incorrect')
    const rotulo=document.createElement('b')
    rotulo.textContent=['I','II','III','IV','V','VI','VII'][i]+' · '+(valores[i]?'Verdadeira':'Falsa')
    linha.append(rotulo,document.createTextNode(texto))
    bloco.append(linha)
  })
  parent.append(bloco)
}
