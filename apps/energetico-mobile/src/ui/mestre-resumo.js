const topics = [
  ['Carta náutica', [
    ['Coordenadas', 'Latitude é a distância angular ao Equador (N ou S). Longitude é medida a partir de Greenwich (E ou W). Na carta de Mercator, leia a latitude nas laterais e a longitude em cima ou embaixo.'],
    ['Distância e escala', 'Abra o compasso entre os pontos e transporte a abertura para a escala de latitudes na altura média do trecho. 1′ de latitude equivale a 1 milha náutica (1.852 m). Em 1:50.000, 1 cm representa 500 m. Quanto menor o denominador, maior o detalhe.'],
    ['Posição observada', 'Trace do objeto conhecido para o barco usando a recíproca da marcação verdadeira (some ou subtraia 180°). Cruze duas linhas de posição simultâneas. Um cruzamento próximo de 90° reduz a incerteza. Uma distância ao farol define um arco centrado nele.'],
  ]],
  ['Rumos e marcações', [
    ['Referência', 'Rumo indica a orientação da proa. Marcação indica a direção do objeto. Verdadeira parte do norte geográfico, magnética do norte magnético e de agulha do norte indicado pela bússola.'],
    ['Correção da agulha', 'Da agulha para o verdadeiro, some o desvio da agulha e depois a declinação magnética. Leste é positivo e oeste negativo. No sentido inverso, subtraia as correções. Exemplo: 008° de agulha, desvio 2° E e declinação 15° W dão −5°, ou 355° verdadeiros.'],
    ['Atualização anual', 'Multiplique a variação anual pelos anos desde a época da rosa. Se 20° W diminuem 6′ por ano, após 5 anos ficam 19°30′ W. Consulte o desvio correspondente à proa na tabela da embarcação.'],
    ['Marcação relativa', 'Conte da proa no sentido horário. Some ao rumo verdadeiro e retire 360° se necessário. Com proa 310° e alvo a 080° relativos, a marcação verdadeira é 030°. Se a questão der ângulo de proa por bordo, some a boreste e subtraia a bombordo.'],
  ]],
  ['Estabilidade', [
    ['Centros', 'G é o centro de gravidade, onde atua o peso. B é o centro de carena, onde atua o empuxo. M é o metacentro transversal inicial. As alturas KG e KM partem da quilha. GM = KM − KG.'],
    ['Equilíbrio inicial', 'GM positivo gera tendência de retorno em pequenas inclinações. GM zero indica equilíbrio inicial indiferente e GM negativo, instabilidade inicial. GZ é o braço de endireitamento. Momento de endireitamento = deslocamento em peso × GZ.'],
    ['Movimentação de peso', 'G acompanha o peso movido a bordo. Se 2 t sobem 3 m em um barco de 60 t, G sobe 2 × 3 ÷ 60 = 0,10 m. Com KM constante, GM diminui 10 cm. Líquido em tanque parcialmente cheio reduz o GM efetivo por superfície livre.'],
    ['Calado e trim', 'Calado vai da linha d’água à referência inferior do casco. Borda livre vai da linha d’água ao convés de referência. Maior calado à ré indica embarcação apopada. Banda é inclinação transversal.'],
  ]],
  ['Balizamento', [
    ['Região B • Brasil', 'Identifique o sentido convencional na carta. Ao entrar do mar no porto, deixe o sinal encarnado cônico a boreste e o verde cilíndrico a bombordo. Na saída, os bordos se invertem. Em canal preferencial, a cor predominante indica o lateral do canal principal.'],
    ['Cardinais', 'Passe pelo lado indicado pelo nome. Norte tem duas pontas para cima e flashes contínuos. Leste tem bases juntas e 3 flashes. Sul tem pontas para baixo e 6 flashes mais um longo. Oeste tem pontas juntas e 9 flashes. As pontas indicam onde fica o preto nas faixas pretas e amarelas.'],
    ['Outros sinais', 'Perigo isolado tem duas esferas pretas e luz branca em grupo de dois lampejos. Águas seguras tem faixas verticais encarnadas e brancas e esfera encarnada. Sinal especial é amarelo e pode levar um X amarelo.'],
  ]],
  ['GPS e instrumentos', [
    ['Rota e proa', 'COG é a direção do movimento sobre o fundo e SOG é a velocidade sobre o fundo. A corrente pode afastar o COG da proa. O odômetro de superfície mede o deslocamento na água.'],
    ['Ponto de destino', 'Waypoint é um ponto de referência. BRG indica sua direção, DTG a distância restante e XTE o afastamento lateral da rota planejada. Confira se o datum do GPS coincide com o da carta antes de plotar.'],
    ['Profundidade', 'O ecobatímetro mede pelo tempo de ida e volta do som. Profundidade abaixo do transdutor = velocidade do som × tempo ÷ 2. Verifique se o aparelho já corrige a leitura para a quilha ou a superfície.'],
  ]],
  ['Meteorologia', [
    ['Pressão e vento', 'Isóbaras unem pontos de mesma pressão. Quanto mais próximas, maior o gradiente de pressão. No hemisfério sul, junto à superfície, o vento gira em sentido horário e converge na baixa, e em sentido anti-horário e diverge na alta.'],
    ['Frentes e nuvens', 'Na frente fria, ar frio avança sob o quente e pode gerar cumulonimbus, rajadas e pancadas. Na quente, ar quente sobe gradualmente sobre o frio, favorecendo nuvens em camadas e chuva persistente.'],
    ['Brisa e visibilidade', 'De dia, a terra aquece mais rápido e a brisa marítima sopra do mar para terra. À noite pode ocorrer o inverso. Quando o ar esfria até o ponto de orvalho, a condensação junto à superfície pode formar nevoeiro.'],
  ]],
  ['RIPEAM • encontros e luzes', [
    ['Em vista, a motor', 'Em rumos opostos ou quase opostos com risco de colisão, ambas guinam para boreste. Em rumos cruzados, quem vê a outra a boreste deve manobrar e, se possível, evitar cruzar sua proa. Verifique primeiro se há ultrapassagem ou condição especial.'],
    ['Ultrapassagem', 'Quem alcança vindo de mais de 22,5° para ré do través deve manter-se afastado até passar e ficar safo. Marcação constante com distância diminuindo indica risco de colisão.'],
    ['Arcos de luz', 'Cada luz de bordo cobre 112,5° desde a proa, verde a boreste e encarnada a bombordo. A luz de mastro branca cobre 225° pela proa e a de alcançado branca cobre 135° pela popa.'],
    ['Luzes circulares verticais', 'De cima para baixo, duas encarnadas indicam sem governo. Encarnada, branca e encarnada indicam capacidade de manobra restrita. Verde sobre branca indica arrasto e encarnada sobre branca indica outra pesca em operação.'],
  ]],
  ['Navegação, estimada e correntes', [
    ['Tempo de viagem', 'Um nó equivale a uma milha náutica por hora. Distância = velocidade × horas. Para 18 milhas a 12 nós, divida 18 por 12. São 1,5 h, ou 1 h 30 min. Some ao horário de partida para achar a chegada.'],
    ['Posição estimada', 'Parta da última posição conhecida, trace o rumo e marque a distância percorrida pelo tempo decorrido. Para incluir a corrente, some o vetor do barco na água ao vetor da corrente no mesmo intervalo.'],
    ['Sentido', 'A corrente é indicada para onde vai e o vento de onde vem. Um barco a 6 nós para norte com corrente de 2 nós para leste percorre em uma hora 6 milhas ao norte e 2 a leste. A distância resultante é √40 ≈ 6,32 milhas.'],
  ]],
  ['Radar', [
    ['Risco de aproximação', 'CPA é a menor distância prevista entre as embarcações e TCPA é o tempo até esse ponto, mantidos os movimentos. Compare observações sucessivas. Na apresentação de movimento relativo, o próprio barco fica fixo.'],
    ['Leitura', 'VRM mede distância por um anel variável e EBL mede marcação por uma linha. Confira se o zero é a proa ou o norte. Pulso curto separa melhor alvos próximos em distância e feixe estreito separa melhor em direção.'],
  ]],
  ['Sobrevivência no mar', [
    ['Deriva', 'Para estimar a área de busca, registre posição e hora da última observação. A corrente desloca a massa de água. O vento também desloca a parte exposta do objeto, por isso uma balsa e uma pessoa podem derivar de formas diferentes.'],
    ['Perda de calor', 'A água retira calor do corpo por condução e convecção. Com colete adequado, a posição HELP aproxima joelhos e braços do tronco para diminuir a exposição. Em grupo, manter contato ajuda a conservar calor e facilita a localização.'],
  ]],
  ['Comunicações, AIS e EPIRB', [
    ['Prioridade', 'MAYDAY indica perigo grave e iminente com necessidade de auxílio imediato. PAN PAN indica urgência e SÉCURITÉ anuncia informação de segurança. No VHF, canal 16 é de voz para socorro e chamada, e 70 é de chamada seletiva digital (DSC).'],
    ['Identificação', 'MMSI identifica a estação marítima. AIS transmite dados como identidade, posição, curso e velocidade. EPIRB emite alerta de emergência em 406 MHz via satélite. SART radar ajuda a localizar sobreviventes no radar de banda X.'],
  ]],
  ['Publicações náuticas', [
    ['Onde consultar', 'Use o Roteiro para descrição da costa e aproximações, a Lista de Faróis para características luminosas, a Lista de Auxílios-Rádio para serviços de rádio e a Tábua das Marés para horários e alturas. Avisos aos Navegantes informam correções.'],
    ['Faróis', 'O período inclui luz e obscuridade de um ciclo completo. Alcance geográfico depende da curvatura da Terra e das alturas do foco e do observador. Alcance luminoso depende da intensidade e da visibilidade meteorológica.'],
  ]],
  ['Marés', [
    ['Níveis', 'Preamar é o nível máximo do ciclo e baixa-mar, o mínimo. Amplitude é a diferença entre os dois. Sizígias ocorrem perto da Lua nova e cheia e costumam ter maior amplitude. Quadraturas ocorrem nos quartos.'],
    ['Folga sob a quilha', 'Com o mesmo nível de redução, some a altura da maré à profundidade da carta e subtraia o calado. Carta de 3,2 m, maré de 0,8 m e calado de 1,5 m dão 2,5 m de folga estática. Para passar sob uma ponte, confira a referência da altura livre, que diminui quando a água sobe.'],
  ]],
  ['Governo e manobra', [
    ['Curva de giro', 'Avanço é a distância na direção original até a mudança de 90° de proa. Afastamento é o deslocamento perpendicular nesse ponto. Diâmetro tático é o deslocamento transversal ao atingir 180°.'],
    ['Leme', 'A força no leme depende do fluxo de água que passa por ele. Com seguimento para vante, ao guinar para boreste a popa inicialmente varre para bombordo. Considere esse espaço junto ao cais.'],
  ]],
]

export function masterSummary(){
  return '<details class="masterSummary"><summary>📋 RESUMO</summary>' +
    topics.map(([title, notes]) => `
      <details>
        <summary>${title}</summary>
        ${notes.map(([term, explanation]) => `<p><strong>${term}</strong> — ${explanation}</p>`).join('')}
      </details>`).join('') +
    '</details>'
}
