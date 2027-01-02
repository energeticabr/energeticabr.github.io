
const navigation = 'Miguens · Navegação, a Ciência e a Arte, vol. I'
const electronic = 'Miguens · Navegação Eletrônica, vol. III'
const tides = 'DHN · Tábuas das Marés'
const chart = 'Miguens · Navegação, a Ciência e a Arte, vol. I · Cartas náuticas'
const rules = 'RIPEAM-72'
const weather = 'Lobo · Meteorologia e Oceanografia'
const safety = 'Rezende · Sobrevivência no Mar'
const basics = 'Barros · Navegar é Fácil'

// Os comentários seguem os distratores na ordem de autoria. Cada par viaja junto no sorteio.
const alternativeNotes={
  'foz': [
    'Em água menos densa o casco precisa afundar mais para obter o mesmo empuxo.',
    'A massa a bordo permanece a mesma e a gravidade local é praticamente constante.',
    'Com o volume anterior a água doce produziria empuxo insuficiente.'
  ],
  'mare-parada': [
    'A régua mede nível. A deriva da boia indica que ainda há movimento horizontal.',
    'A amplitude depende da diferença entre preamar e baixa-mar sucessivas.',
    'A quadratura depende da posição relativa do Sol e da Lua.'
  ],
  'suspensao': [
    'A rosa permite ler direções e gira em torno do eixo da agulha.',
    'O compensador atua no campo magnético do barco.',
    'A linha de fé indica a referência longitudinal para leitura da proa.'
  ],
  'radiofarol': [
    'Uma circunferência de posição exige conhecer a distância ao centro.',
    'A perpendicular colocaria a estação a 90° da direção observada.',
    'O sinal identifica o transmissor. O receptor pode estar a várias milhas dele.'
  ],
  'detalhe': [
    'Dois milímetros correspondem ao desenho na escala de 1:80.000.',
    'O fator cem se aplica à área representada, enquanto o píer foi medido em comprimento.',
    'O denominador menor aumenta a representação do píer.'
  ],
  'sonda-cais': [
    '70 cm é a altura mínima de maré necessária sobre a sonda.',
    'Uma queda de 90 cm deixaria apenas a profundidade cartografada de 1,9 m.',
    'Com essa queda restariam 1,7 m, abaixo do mínimo exigido.'
  ],
  'ecos': [
    'A largura do feixe afeta a separação angular de alvos em marcações diferentes.',
    'A persistência prolonga a exibição dos ecos anteriores.',
    'A linha de marcação serve para leitura e deixa a duração do pulso intacta.'
  ],
  'agua-livre': [
    'A massa do líquido continua a integrar o deslocamento.',
    'A válvula interrompe a comunicação e o líquido fica retido em cada tanque.',
    'A boca da embarcação é uma dimensão estrutural do casco.'
  ],
  "enauti-prova-13": [
    "Seis segundos incluem a fase escura.",
    "Dois segundos de luz deixariam quatro de eclipse, fases desiguais.",
    "Essa duração ultrapassa o período inteiro."
  ],
  "enauti-prova-17": [
    "A equivalência direta para longitude vale no equador.",
    "Dividir pelo cosseno faria a operação inversa, de distância para diferença de longitude.",
    "O seno de 60° dá cerca de 0,866. O raio do paralelo depende do cosseno."
  ],
  "enauti-prova-26": [
    "Girar a linha varia o ângulo e expandir o anel varia o raio.",
    "O ganho ajusta a sensibilidade e o brilho regula a apresentação.",
    "Uma única observação de um eco fornece posição relativa. Velocidade exige acompanhar o deslocamento."
  ],
  "enauti-prova-30": [
    "O plano detalha cais e bacias de evolução em uma área pequena.",
    "A aproximação destaca os acessos e perigos nas proximidades de um porto.",
    "A Carta 12000 explica símbolos e abreviaturas usados pela DHN."
  ],
  "enauti-prova-33": [
    "A restrição específica para esse setor recai sobre o outro bordo.",
    "O radar permite detectar o risco e agir com antecedência mesmo no nevoeiro.",
    "A regra usa a posição relativa do alvo e o sentido da guinada como critérios."
  ],
  "enauti-prova-35": [
    "CTS indica o rumo a governar para alcançar o objetivo.",
    "Nove graus é a diferença entre as indicações angulares apresentadas.",
    "UTC é a indicação de tempo universal coordenado."
  ],
  "enauti-prova-38": [
    "Esse seria o efeito de embarcar outra caixa no mesmo local.",
    "A retirada reduz a concentração de massa a boreste e desloca o centro para bombordo.",
    "Retirar uma massa alta reduz a altura média das massas restantes."
  ],
  "enauti-prova-39": [
    "KG localiza o centro de gravidade em relação à quilha.",
    "KM vai da quilha ao metacentro e inclui KG.",
    "Somar as duas cotas contaria duas vezes o trecho entre a quilha e G."
  ],
  "treino.2": [
    "Latitude é uma coordenada geográfica. A correção da estação atua sobre pseudodistâncias.",
    "O relógio do receptor continua na solução e seu erro é estimado pelo GPS, mesmo longe da estação.",
    "As ondas L chegam por rádio. O som na água é empregado na sondagem acústica."
  ],
  "treino.3": [
    "Refração muda o trajeto de ondas e difração permite contornar obstáculos. O mecanismo aqui é o momento angular do rotor.",
    "Forças magnéticas orientam a bússola imantada. A giro usa um rotor e a rotação terrestre.",
    "Ressonância amplifica oscilações e flutuação exige empuxo. Nenhuma explica a resposta do eixo ao torque."
  ],
  "treino.4": [
    "1.500 × 0,08 = 120 m inclui descida e retorno. A coluna sob o sensor mede metade do percurso.",
    "Para chegar a 30 m seria preciso dividir duas vezes por dois. Há somente uma ida e uma volta.",
    "Um fundo a 80 m produziria atraso de 160/1.500 ≈ 0,107 s, superior ao observado."
  ],
  "treino.5": [
    "O cartão registra o erro residual a aplicar às leituras sem mudar o campo local.",
    "A rosa fornece uma graduação de referência e não gera força magnética compensadora.",
    "O repetidor retransmite a indicação recebida, inclusive seu erro se a fonte estiver desviada."
  ],
  "treino.6": [
    "A separação radial depende da duração do pulso. Os dois ecos chegam ao mesmo tempo porque têm o mesmo raio.",
    "O alcance mínimo trata da zona cega junto ao transmissor e não da largura do feixe.",
    "O aquecimento apenas prepara o transmissor. Depois disso, a antena ainda precisa separar as direções."
  ],
  "treino.7": [
    "O pulso mais longo ocupa mais espaço e permite que retornos sucessivos se sobreponham.",
    "O brilho clareia os dois ecos já fundidos sem alterar o intervalo de chegada.",
    "A linha de proa muda a referência angular e mantém a duração do pulso transmitido."
  ],
  "treino.8": [
    "Com a proa acima, o norte teria girado 60° para a esquerda na tela durante a guinada.",
    "Com o curso 020° acima, o norte apareceria 20° à esquerda da vertical.",
    "Com 080° no alto, a marca de norte ficaria 80° à esquerda do topo."
  ],
  "treino.9": [
    "SEA atua no retorno das vagas perto da antena. A chuva também pode produzir manchas distantes.",
    "O VRM ajusta o raio de medição sem alterar a intensidade dos ecos.",
    "A EBL mede azimute. Girar essa linha apenas transfere a leitura para outro alvo."
  ],
  "treino.10": [
    "Esse arco mede 24° para a esquerda. Para expressá-lo em sentido horário use 360° − 24°.",
    "Uma volta completa representa o alinhamento pela proa. Aqui existe afastamento de 24°.",
    "168° ficaria a apenas 12° da popa, embora o alvo esteja perto da proa."
  ],
  "treino.11": [
    "090° fica no través de boreste, no bordo oposto ao solicitado.",
    "180° é a direção da popa e forma uma linha longitudinal.",
    "000° aponta para a proa, sem componente transversal."
  ],
  "treino.12": [
    "Isóbatas reúnem sondagens de igual profundidade.",
    "Isóbaras ligam lugares com a mesma pressão atmosférica.",
    "Isotérmicas correspondem a temperaturas iguais."
  ],
  "treino.13": [
    "Aumentar o módulo oeste somando 1° aplica a taxa na direção contrária.",
    "Para chegar a 3° E seriam necessários 7° de mudança a leste. Em cinco anos acumula-se só 1°.",
    "4°12′ W acrescenta apenas um ano para oeste. A taxa é leste e precisa ser aplicada durante cinco anos."
  ],
  "treino.14": [
    "Com 3° E de desvio a soma com 9° E produziria 12°, mas a diferença observada foi 6°.",
    "Somar 9° à diferença observada ignora que a declinação já participa da variação total.",
    "Os 6° entre 356° e 002° medem a correção total a leste, antes de retirar a declinação."
  ],
  "treino.15": [
    "O fator de ampliação dos erros é 1/sen 15° ≈ 3,86. Perto do paralelismo pequenos erros deslocam muito o cruzamento.",
    "165° equivale geometricamente a um corte de 15° pelo ângulo suplementar. A incerteza também cresce.",
    "A 180° as linhas são paralelas ou coincidem. Elas não fixam um ponto único."
  ],
  "treino.16": [
    "348°30′ mede o arco longo via Greenwich. As duas posições ficam perto do antimeridiano.",
    "A diferença direta dos módulos ignora que as longitudes estão em hemisférios opostos.",
    "Até 180° faltam 8°20′ e 3°10′. A soma dos minutos é 30′ e não exige arredondamento para 12°."
  ],
  "treino.17": [
    "45 segundos divididos por 100 dariam 0,45. Um minuto contém 60 segundos.",
    "A escrita 15,25′ ultrapassa 15 minutos, enquanto 14′45″ ainda fica abaixo desse limite.",
    "0,075′ corresponde a apenas 4,5 segundos. Foram usados seiscentos segundos por minuto em vez de sessenta."
  ],
  "treino.18": [
    "Até 05h50 decorreriam dez horas. A 8 nós seriam percorridas apenas 80 das 84 milhas.",
    "Mais 20 minutos a 8 nós levariam a lancha cerca de 2,67 milhas além do destino.",
    "Às 22h20 transcorreram apenas 2h30. Isso corresponde a 20 milhas e omite a passagem de meia-noite."
  ],
  "treino.19": [
    "O volume já imerso já produz o empuxo atual. A reserva depende do que ainda pode entrar na água sem alagar.",
    "O líquido aumenta a massa a sustentar e pode consumir parte da reserva à medida que o casco afunda.",
    "Lastro sólido acrescenta peso. O volume interno que ele ocupa não mede o espaço estanque emerso."
  ],
  "treino.20": [
    "Guinada é rotação ao redor do eixo vertical. O problema trata de adernamento lateral.",
    "O trim varia os calados das extremidades e corresponde à rotação em torno do eixo transversal.",
    "O momento de inércia da área tem dimensão de comprimento à quarta potência. Um torque tem dimensão força vezes distância."
  ],
  "treino.21": [
    "Num tanque seco não existe massa líquida para migrar com a inclinação.",
    "Sem espaço de ar o líquido preenche a geometria do tanque. Não há interface livre para inclinar.",
    "Lastro fixo acompanha o casco e mantém seu centro de massa na mesma posição de bordo."
  ],
  "treino.22": [
    "O nevoeiro de radiação exige resfriamento local do solo, típico de noite pouco nublada e vento fraco.",
    "A brisa marítima é a circulação do mar para terra. Ela pode transportar umidade sem necessariamente saturar o ar.",
    "Uma superfície fria basta para resfriar o ar transportado até a saturação mesmo sem encontro entre massas frontais."
  ],
  "treino.23": [
    "Numa depressão o barômetro marcaria valores menores ao entrar no centro.",
    "O cavado prolonga um eixo de pressão baixa. Aqui há contornos fechados com máximo central.",
    "O ciclone tropical tem mínimo central, mesmo quando há céu limpo dentro do olho."
  ],
  "treino.24": [
    "A baixa reúne ar em superfície por causa do atrito. O movimento para fora acompanha um centro de alta.",
    "A convergência cabe na baixa, mas a rotação anti-horária ao redor dela ocorreria no hemisfério norte.",
    "A rotação anti-horária associada à divergência descreve uma alta no hemisfério sul."
  ],
  "treino.25": [
    "A radiação chega em ondas eletromagnéticas sem precisar transportar uma massa de ar.",
    "A condensação muda vapor para líquido e libera calor latente, mesmo sem vento horizontal.",
    "A condução ocorre por contato entre partículas vizinhas, aqui no material do casco. O vento transporta a massa inteira."
  ],
  "treino.26": [
    "8 + 8 = 16 s. Há igualdade entre as fases, mas o ciclo fica com duração dupla.",
    "Dois segundos de luz em oito dão 25% do ciclo. Predomina a escuridão, como num lampejo.",
    "Seis segundos em oito deixam a luz ativa por 75% do ciclo, característica de ocultação."
  ],
  "treino.27": [
    "A tábua dá previsões periódicas de altura da água, sem instruções de emenda ao texto do Roteiro.",
    "A lista descreve as marcas sem luz. Não divulga o conjunto de correções das publicações.",
    "O almanaque reúne posições de astros por data para observação astronômica. Esses dados não localizam trechos a corrigir."
  ],
  "treino.28": [
    "O perigo está do lado sul em relação à cardinal norte. Os cones com pontas para baixo identificariam uma cardinal sul.",
    "O quadrante leste seria identificado por três cintilações e cones base com base.",
    "O quadrante oeste utiliza nove cintilações e pontas de cones voltadas uma à outra."
  ],
  "treino.29": [
    "Três sinais rápidos no ritmo do relógio indicam o cardinal leste.",
    "Nove cintilações representam o oeste, posição das nove horas no relógio.",
    "Seis cintilações seguidas de um longo identificam o sul. O longo distingue o grupo de seis do de nove."
  ],
  "treino.30": [
    "A guinada para bombordo exige dois curtos pela Regra 34(a).",
    "A operação da propulsão a ré exige três curtos, mesmo que o barco ainda avance.",
    "A dúvida é comunicada por pelo menos cinco sons curtos rápidos, pela Regra 34(d)."
  ],
  "lat4": [
    "Usar 16 minutos duplicaria a diferença entre os paralelos. 14′ + 16′ já chegaria a 30′.",
    "Avançar 4 minutos só levaria de 14′ a 18′. A escala lateral já está em minutos e dispensa dividir por dois.",
    "Os extremos são coordenadas, não intervalos a contar inclusivamente. De 14′ até 22′ há oito espaços."
  ],
  "compass4": [
    "O resultado 91° aplica o desvio de 3° W como se fosse leste. O primeiro passo deve reduzir 80° para 77°.",
    "O saldo das correções é +5°. Subtraí-lo converteria no sentido inverso, da carta para a agulha.",
    "Somar só os 8° de declinação pressupõe que os 80° já são magnéticos. Falta retirar os 3° de bordo."
  ],
  "bearing4": [
    "Somar 35° leva o farol para boreste. Bombordo requer girar no sentido anti-horário.",
    "225° é a recíproca. Corresponde à direção vista do farol para o barco.",
    "295° é a recíproca de 115° e reúne duas inversões, a do bordo e a do observador."
  ],
  "tide4": [
    "A conta 32 − 4 − 20 diminui a água disponível com a elevação da maré. A altura positiva deve aumentar a coluna de água.",
    "Somar 32 + 4 dá a profundidade desde a superfície. Falta descontar os 20 dm ocupados pelo casco.",
    "Somar o calado à coluna disponível faria um navio mais profundo dispor de mais folga, invertendo o efeito físico."
  ],
  "gm4": [
    "94 − 80 = 14 cm é a altura antes da correção. A superfície livre ainda vai reduzi-la.",
    "Somar 5 cm ao valor inicial atribui ao líquido solto um efeito estabilizador, embora ele migre para o lado baixo.",
    "KM parte da quilha e alcança o metacentro. A medida procurada começa em G e ainda sofre a perda pela superfície livre."
  ],
  "parallel4": [
    "A 8 nós, reduzir só 8 minutos considera uma hora de percurso em vez de duas.",
    "O aumento da latitude sul significa avanço para o sul. A proa de 000° reduz a latitude sul.",
    "Faltaria avançar um minuto. Em 2 horas a 8 nós a distância é exatamente 16 milhas."
  ],
  "scale4": [
    "Esse resultado equivale a 50 m por centímetro. O denominador 50.000 dá 500 m por centímetro.",
    "Para passar de centímetros a metros divida por 100. Dividir por dez pararia nos decímetros.",
    "400 m para 4 cm corresponderiam a 1:10.000. A folha usada reduz cada comprimento cinco vezes mais."
  ],
  "drift4": [
    "Uma corrente oeste deixaria a posição observada a oeste da estima. A seta deve ir da estima para a observação.",
    "Doze milhas medem o afastamento acumulado. Doze nós durante três horas produziriam 36 milhas.",
    "A seta está invertida e a distância acumulada foi usada como velocidade horária. Essa hipótese daria 36 milhas a oeste."
  ],
  "lat-costa": [
    "Um minuto de longitude só mede uma milha no equador. Na latitude local os meridianos estão mais próximos.",
    "As duas leituras medem o mesmo trecho em escalas diferentes. Somá-las duplicaria o percurso.",
    "A diferença entre as leituras mede a discrepância entre as escalas, sem relação com uma segunda pernada."
  ],
  "eta-fundeio": [
    "Esse horário omite os 20 minutos de espera. Às 10h30 a lancha teria percorrido apenas 10 minutos da última pernada.",
    "10h20 é o instante em que se deixa o fundeadouro. Restam 4 milhas a percorrer.",
    "De 10h20 até 11h são 40 minutos. A 8 nós isso daria 5,33 milhas, além da marina."
  ],
  "eta-limite": [
    "Esse horário aplicaria os 12 nós também ao trecho limitado. As 3 milhas finais a 6 nós exigem mais 15 minutos.",
    "Sair meia hora antes dá margem, mas o problema pede a saída mais tardia que ainda usa toda a janela.",
    "Faltaria meia hora para a segunda pernada. A primeira já consome 6 ÷ 12 = 0,5 h."
  ],
  "plot-paralelo": [
    "Deslocar para a direita diminuiria a longitude oeste e aproximaria a posição de Greenwich.",
    "Seguir para baixo aumentaria a latitude sul e manteria a longitude.",
    "Seguir para cima reduziria a latitude sul e manteria a longitude."
  ],
  "plot-seguranca": [
    "As extremidades estão distantes, mas a perpendicular ao segmento alcança a zona protegida antes delas.",
    "Para tangenciar, a menor distância ao centro deveria coincidir com o raio. Neste caso ela é menor.",
    "0,6 milha mede a distância até o centro. A intrusão mede-se da borda para dentro e requer subtrair essa distância do raio."
  ],
  "fix-traves": [
    "Aqui se usaram a latitude da torre e o meridiano do farol, trocando as duas referências.",
    "O paralelo do farol está certo. A longitude colocaria a lancha no meridiano do próprio farol, em vez do meridiano da torre.",
    "A longitude mantém a torre na linha norte-sul, mas a latitude foi lida na torre. O farol deixaria de estar no mesmo paralelo."
  ],
  "fix-transporte": [
    "A reta precisa acompanhar o avanço do barco para leste. Transportá-la em sentido contrário levaria ao passado.",
    "As duas observações pertencem a instantes distintos. O cruzamento sem transporte pressupõe que o barco permaneceu parado.",
    "A linha das 08h20 já está no instante comum. Avançá-la mais 3 milhas projeta uma observação para além desse instante."
  ],
  "caso.canal": [
    "Essa ordem corresponde à entrada na região B. Na saída os dois bordos se invertem.",
    "Amarelo indica marca especial, sem a função de marcar o bordo lateral comum.",
    "Branco é usado em cardinais, perigo isolado e águas seguras. No canal comum as duas cores são laterais."
  ],
  "caso.cardinal": [
    "Os cones do leste se unem pelas bases e deixam as pontas nas extremidades.",
    "No sul as duas pontas estão para baixo e o preto ocupa a porção inferior.",
    "No norte ambas apontam para cima e a metade superior é preta."
  ],
  "caso.luz": [
    "O leste corresponde às três horas. O grupo tem três cintilações e dispensa o longo.",
    "Águas seguras pode usar um lampejo longo a cada dez segundos, sem o grupo de seis que o precede aqui.",
    "Perigo isolado usa dois lampejos brancos por grupo e duas esferas no topo."
  ],
  "caso.enfiacao": [
    "A distância entre os dois objetos é fixa para todos os observadores e não localiza o barco na reta.",
    "Repetir a mesma linha não acrescenta uma segunda condição geométrica independente.",
    "A proa é orientação do casco. Pode-se ter a mesma proa em muitos pontos do alinhamento."
  ],
  "caso.estima": [
    "O primeiro ponto deriva do avanço calculado. A observação externa só intervém no segundo.",
    "A primeira posição foi projetada por velocidade e tempo, sem medir uma referência externa.",
    "A segunda decorre do cruzamento de observações, fornecendo uma verificação externa da estima."
  ],
  "caso.vetor": [
    "O ângulo de 53° usa a direção leste como origem. A navegação conta desde o norte.",
    "Esse rumo aponta a noroeste. A corrente acrescentou componente para leste.",
    "Somar módulos pressupõe vetores paralelos. Aqui as componentes são perpendiculares e a resultante vale √(64 + 36)."
  ],
  "caso.deriva": [
    "A corrente atua durante o tempo de exposição. Metade do tempo não conserva o mesmo deslocamento lateral.",
    "Aumentar a velocidade de avanço reduz o tempo de uma distância fixa. A corrente transversal não mantém a duração original.",
    "Se a velocidade lateral é constante, o afastamento varia na mesma proporção do tempo e não na proporção do quadrado."
  ],
  "caso.rotamar": [
    "A composição de 3 e 2 nós produziria √13 nós na água, abaixo dos cinco disponíveis.",
    "Quatro nós sul excedem a corrente norte em um nó. Sobraria componente sul sobre o fundo.",
    "Três nós norte reforçariam a corrente para seis nós norte, afastando o barco da trajetória leste."
  ],
  "caso.abatimento": [
    "A amplitude é uma diferença de níveis medidos desde a mesma origem. A soma duplicaria parte da coluna.",
    "A média dá o nível intermediário entre os extremos, sem medir a excursão vertical.",
    "A maior leitura sozinha usa o zero da régua como origem e ignora o nível da baixa-mar."
  ],
  "caso.ponte": [
    "Faltam 0,2 m de coluna de água para vencer o banco.",
    "A altura excede em 0,2 m o máximo permitido sob a ponte.",
    "Mesmo oferecendo profundidade sobre o banco, o nível reduz a folga sob a ponte em 0,4 m além do limite."
  ],
  "caso.ciclo": [
    "Um ciclo diurno teria só uma preamar e uma baixa-mar no dia lunar.",
    "A desigualdade acentuada entre os máximos contradiz a hipótese de alturas aproximadamente iguais.",
    "A sucessão previsível de máximos e mínimos revela repetição mesmo quando as alturas são desiguais."
  ],
  "caso.radar": [
    "A imagem mostra somente o vetor relativo. O alvo pode estar em movimento próprio e ainda assim manter a marcação.",
    "Cursos cruzados também podem produzir linha de aproximação passando pela origem.",
    "Vetores de velocidade iguais deixam o eco estacionário no movimento relativo, sem a aproximação descrita."
  ],
  "caso.radar-ilha": [
    "Uma reta radial exigiria marcação. O dado disponível admite pontos em todas as direções ao redor da ilha.",
    "Um paralelo exige latitude e contém pontos a distâncias diferentes da extremidade da ilha.",
    "O rumo do barco não fornece o azimute da ilha. Uma perpendicular pressuporia uma observação de través."
  ],
  "caso.radar-sombra": [
    "Uma área de chuva ficaria referida ao ambiente, sem girar junto com a proa depois de cada guinada.",
    "Erro de escala deslocaria radialmente as distâncias em todos os setores.",
    "Uma troca de datum afetaria a plotagem geográfica e não bloquearia fisicamente a recepção de ecos."
  ],
  "caso.radar-ajuste": [
    "A supressão afeta ecos fracos na faixa próxima, inclusive o da boia. O receptor não distingue perfeitamente espuma de alvo.",
    "O equipamento mudou de sensibilidade sem deslocamento físico da boia. A escala de alcance pode continuar a mesma.",
    "Um eco abaixo do limiar não aparece mesmo com o objeto presente. Essa perda coincide com a alteração do ajuste."
  ],
  "caso.reboque": [
    "A Regra 24 mede da popa do rebocador à última extremidade rebocada. Medir apenas o cabo deixa parte do comprimento de fora.",
    "A quantidade vertical depende da extensão do reboque, mesmo quando há um único objeto rebocado.",
    "A luz amarela acima da de alcançado é vista por quem vem de ré e identifica reboque. Fica fora da fileira de luzes de mastro."
  ],
  "caso.duvida": [
    "Três curtos comunicam que a propulsão está operando a ré, independentemente da direção atual de deslocamento.",
    "Dois longos e um curto comunicam intenção de ultrapassar pelo lado de boreste da alcançada em canal estreito.",
    "Um longo repetido em até dois minutos é sinal de embarcação a motor com seguimento em visibilidade restrita."
  ],
  "caso.nevoeiro": [
    "A Regra 19(d) trata de outro bordo para o contato a vante do través. Guinada a boreste precisa ser avaliada conforme o risco e as condições, mas não é a restrição pedida.",
    "A Regra 19 exige avaliação antecipada do risco. Esperar contato visual pode consumir a margem de manobra.",
    "Evitar guinada na direção do alvo refere-se ao objeto pelo través ou para ré dele. O objeto aqui está adiante do través."
  ],
  "caso.luzes": [
    "Na pesca sem arrasto a dupla é encarnada sobre branca. Sem seguimento o navio tampouco exibiria luzes de bordo e de alcançado.",
    "Sem governo mostra duas encarnadas circulares, sem a combinação verde sobre branca.",
    "A praticagem em serviço usa branca sobre encarnada, em ordem e cores diferentes das da pesca de arrasto."
  ],
  "caso.fundeio": [
    "Duas esferas verticais identificam embarcação sem governo pela Regra 27.",
    "Três esferas assinalam encalhe. Nesse caso o casco toca o leito, situação diferente de estar preso à âncora.",
    "O cilindro identifica propulsão mecânica com severa limitação pelo calado, pela Regra 28."
  ],
  "caso.pressionar": [
    "A popa fica para ré do ponto de giro, então a rotação lhe impõe deslocamento lateral oposto ao da proa.",
    "O avanço pode continuar, mas a guinada também cria uma componente transversal na popa.",
    "O recuo longitudinal não descreve a varredura lateral gerada ao girar em torno de um ponto mais à vante."
  ],
  "caso.eco": [
    "A sonda dá distância vertical por tempo acústico. XTE mede afastamento transversal do percurso programado.",
    "A leitura compara a posição que recebeu com a reta da pernada. O cálculo não transforma o referencial geodésico por si só.",
    "Um erro compartilhado pelo GPS e pelo cálculo de desvio pode manter o XTE em zero mesmo se a posição real estiver deslocada."
  ],
  "caso.altura": [
    "A mesma caixa já estava a bordo. Mudar de nível não aumenta a massa total. Elevar G diminui a distância até M.",
    "Com KM constante, a elevação de KG entra com sinal negativo em GM = KM − KG. Uma melhora exigiria baixar G.",
    "Não houve descarga. A diminuição do braço inicial vem da redistribuição de massa e não de perda de deslocamento."
  ],
  "caso.publicacao": [
    "Na escala 1:100.000 cada centímetro equivale a 100.000 centímetros ou 1.000 metros no terreno. A conversão em metros exige dividir por cem.",
    "A fração 1/100.000 é dez vezes menor que 1/10.000. Aumentar o denominador diminui a escala.",
    "Ampliar a tela aumenta o tamanho dos símbolos. Detalhes omitidos no levantamento ou na compilação continuam ausentes."
  ],
  "treino.1": [
    "O AIS compartilha dados dos navios via VHF. Não calcula o erro da posição de uma base fixa.",
    "A EPIRB emite um alerta de socorro em 406 MHz. A localização transmitida identifica o sinistro.",
    "O ARPA acompanha ecos radar para estimar movimento relativo e aproximação, sem corrigir as distâncias aos satélites."
  ],
}

// A chave correta vem primeiro. O treino embaralha as alternativas na apresentação.
// Exercícios preservados para rever tentativas antigas, com dados variáveis por versão.
function legacyAnalysis(id,index){
  const part=index-1
  switch(id.replace(/\d+$/,'')){
    case 'lat': return ['Duplicar a diferença conta o arco duas vezes.','A abertura medida já cobre só a ida. Dividi-la por dois reduz o trecho à metade.','Os numerais extremos delimitam intervalos. Contá-los como mais uma milha acrescenta uma unidade.'][part]
    case 'eta': return ['Quatro minutos por milha pressupõem 15 nós.','Seis minutos por milha exigem 10 nós.','Dez minutos por milha indicam 6 nós, metade da marcha dada.'][part]
    case 'plot': return ['Diminuir a latitude sul avançaria para o equador, rumo norte.','A distância usada aqui equivale a duas vezes a pernada.','O avanço triplica a distância solicitada, como se houvesse três pernadas.'][part]
    case 'fix': return ['O meridiano deslocou-se um minuto a oeste do farol.','A latitude foi tomada em A em vez do paralelo de B.','O paralelo foi tomado em A e a longitude está um minuto a oeste da referência.'][part]
    case 'compass': return ['O desvio de três graus oeste tem sinal negativo. Invertê-lo gera seis graus de excesso.','Retirar a correção total é o sentido de conversão do verdadeiro para a agulha.','Apenas a declinação foi somada. A influência dos ferros de bordo ainda exige descontar três graus.'][part]
    case 'bearing': return ['Somar o arco coloca o alvo do lado direito da proa.','A recíproca parte do farol em direção ao barco.','A recíproca do bordo oposto troca tanto o sentido da visada quanto o sinal do ângulo.'][part]
    case 'tide': return ['A altura positiva aumenta a coluna disponível, em vez de reduzi-la.','A profundidade total inclui o espaço ocupado pelo casco.','Somar o calado implicaria mais folga quanto maior a imersão do navio.'][part]
    case 'gm': return ['Esse é o valor inicial antes de corrigir a superfície livre.','O líquido solto reduz a estabilidade. Somar a correção inverte seu efeito.','KM é medido desde a quilha. Falta descontar KG e a perda por superfície livre.'][part]
    case 'parallel': return ['Aqui só entrou uma das duas horas de avanço.','Aumentar a latitude sul pressupõe rumo para sul.','O percurso acrescenta um minuto sem uma milha adicional de avanço.'][part]
    case 'relative': return ['A marcação pela proa seria relativa zero e não 280°.','Uma meia volta coloca o alvo pela popa.','Somar 80° põe o objeto por boreste. Os 280° relativos correspondem a 80° por bombordo.'][part]
    case 'scale': return ['Foram usados 50 m por centímetro, um décimo do fator da carta.','Converter de centímetros para metros exige dividir por cem e não por dez.','Cem metros por centímetro correspondem à escala 1:10.000.'][part]
    case 'drift': return ['Para oeste a observação ficaria mais à esquerda da estima, invertendo a posição fornecida.','A distância de três horas foi usada como se fosse percorrida numa hora.','O sentido do vetor está invertido e a distância de três horas foi tomada como velocidade horária.'][part]
  }
}

function writer(bank){
  function add(id,topic,difficulty,prompt,source,answers,solution){
    const options=answers.map((text,index)=>{
      if(!index) return [text,solution]
      const reason=alternativeNotes[id]?.[index-1] ?? legacyAnalysis(id,index)
      if(!reason) throw Error('Falta análise de alternativa em '+id)
      return [text,reason]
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
  masterExamPractice(add)
  return bank
}

// Apenas o histórico consulta as séries retiradas do treino.
export function archivedMasterBank(shared){
  const bank=shared.filter(q=>['Navegação','Correntes','Radar','RIPEAM','Balizamento'].includes(q.topic))
  const add=writer(bank)
  archivedCoastalPractice(add)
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

// https://enauti.com/wp-content/uploads/2023/12/Simulado-3-pagina-eNauti.pdf
function masterExamPractice(add){
  add('enauti-prova-13','Publicações náuticas','Média',"Na carta, uma luz tem a indicação Ig 6s. Durante quanto tempo fica acesa em cada período?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 13',
    ["3 segundos", "6 segundos", "2 segundos", "12 segundos"],
    "Na luz isofásica, luz e eclipse duram igualmente. Cada fase ocupa metade de seis segundos.")
  add('enauti-prova-17','Navegação','Média',"Dois pontos estão a 60° N e diferem 30 minutos de longitude. Considerando a Terra esférica, quanto mede o arco menor do paralelo entre eles?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 17',
    ["15 milhas náuticas", "30 milhas náuticas", "60 milhas náuticas", "26 milhas náuticas"],
    "Multiplique os minutos de longitude pelo cosseno da latitude. A 60°, são 30 × 0,5 = 15 milhas.")
  add('enauti-prova-26','Radar','Média',"Para registrar a posição de uma ponta rochosa, o operador gira uma linha até o eco e ajusta um anel até sua borda próxima. Que leituras obtém, nessa ordem?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 26',
    ["Marcação pela EBL e distância pelo VRM", "Distância pela EBL e marcação pelo VRM", "Rumo pelo ganho e distância pelo brilho", "Velocidade pelo VRM e rumo pela EBL em uma leitura"],
    "A linha eletrônica de marcação fornece o ângulo. O anel variável de distância indica o alcance até a borda escolhida.")
  add('enauti-prova-30','Publicações náuticas','Média',"Para planejar o trecho em mar aberto entre dois portos distantes da costa brasileira, o navegador precisa de uma visão geral de várias centenas de milhas em uma folha. Que carta escolher para essa etapa?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 30',
    ["Carta geral", "Plano de porto", "Carta de aproximação", "Carta 12000"],
    "Uma carta geral cobre uma região extensa e permite planejar a derrota de conjunto.")
  add('enauti-prova-33','RIPEAM','Média',"Em nevoeiro, uma lancha a motor detecta apenas pelo radar um alvo por anteavante do través, com risco de abalroamento. O alvo não está sendo ultrapassado. Se optar por alterar o rumo, qual guinada deve evitar tanto quanto possível pela regra 19?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 33',
    ["Para bombordo", "Para boreste em qualquer circunstância", "Qualquer alteração antes do contato visual", "Somente guinadas maiores que 30°"],
    "A regra 19(d)(i) orienta evitar guinar para bombordo nessa geometria, ressalvada a ultrapassagem.")
  add('enauti-prova-35','GPS e instrumentos','Média',"O GPS mostra COG 084°, CTS 093° e UTC 14h20. Com corrente lateral, qual informação descreve o movimento efetivo sobre o fundo?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 35',
    ["084°", "093°", "009°", "14h20"],
    "COG é a direção da trajetória sobre o fundo, já sob influência da corrente.")
  add('enauti-prova-38','Estabilidade','Média',"Um barco inicialmente equilibrado desembarca uma caixa pesada que estava no convés, acima do centro de gravidade e a boreste do plano diametral. Para onde se desloca o centro de gravidade em relação ao casco?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 38',
    ["Para baixo e para bombordo", "Para cima e para boreste", "Para baixo e para boreste", "Para cima e para bombordo"],
    "Ao retirar massa, o centro de gravidade se afasta da posição que a carga ocupava. A caixa estava alta e a boreste.")
  add('enauti-prova-39','Estabilidade','Média',"No esquema transversal de um barco, G está 1,28 m acima da quilha e M está 1,61 m acima da quilha. Qual segmento indica a estabilidade inicial e quanto mede?",'eNauti · Prova de Mestre Amador segundo a escola · Adaptação da questão 39',
    ["GM de 0,33 m", "KG de 1,28 m", "KM de 1,61 m", "GM de 2,89 m"],
    "A altura metacêntrica é GM = KM − KG. O metacentro está 33 cm acima do centro de gravidade.")
}

function archivedCoastalPractice(add){
  add('foz','Estabilidade','Média','Uma lancha para no rio após sair do mar, com a mesma carga. A água doce tem densidade de 1.000 kg/m³ e a salgada de 1.025 kg/m³. O que muda em equilíbrio?',navigation,
    ['O volume submerso aumenta 2,5%','O calado diminui','O peso cresce 2,5%','O volume submerso permanece igual'],
    'Para sustentar a mesma massa, o volume deslocado é multiplicado por 1.025/1.000 = 1,025.')
  add('mare-parada','Marés','Média','Na virada da preamar a régua do cais fica praticamente estável por alguns minutos, mas uma boia ainda acusa corrente. O que a régua permite identificar?',tides,
    ['Estofo de altura','Inversão já concluída da corrente','Amplitude de maré nula','Início de uma quadratura'],
    'O nível varia muito pouco durante o estofo de altura. A corrente pode inverter em outro horário.')
  add('suspensao','GPS e instrumentos','Fácil','Após a manutenção da agulha, a cuba acompanha o balanço do casco porque dois anéis articulados ficaram presos. Qual componente precisa recuperar a liberdade de movimento?',navigation,
    ['Suspensão de Cardan','Rosa graduada','Ímã compensador','Linha de fé'],
    'Os dois eixos perpendiculares da suspensão permitem à cuba manter-se nivelada durante balanço e caturro.')
  add('radiofarol','Navegação','Média','Uma estação costeira de posição conhecida é identificada pelo seu sinal de rádio. Com apenas uma direção verdadeira recebida e sem medir distância, o que se traça na carta em alcance costeiro?',navigation,
    ['Uma semirreta a partir da estação na direção recíproca','Um círculo centrado na estação','Uma reta perpendicular à direção recebida passando pela estação','Um ponto fixo na estação'],
    'Se a estação está a 060° verdadeiros do barco, o barco está a 240° da estação. A distância ainda é desconhecida.')
  add('detalhe','Publicações náuticas','Média','No mesmo tamanho de folha, uma carta de 1:80.000 cobre a costa e um plano de 1:8.000 cobre a marina. Como aparece um píer de 160 m no plano, sem deformação de impressão?',chart,
    ['Com 2 cm, dez vezes o comprimento na carta costeira','Com 2 mm, igual à carta costeira','Com 20 cm, cem vezes o comprimento na carta costeira','Com 0,2 mm, dez vezes menor'],
    'Converta 160 m em 16.000 cm e divida por 8.000. O plano de maior escala amplia as dimensões lineares dez vezes.')
  add('sonda-cais','Marés','Média','Um barco precisa de 2,6 m de água, já incluída a folga. O canal tem sonda de 1,9 m e a altura de maré prevista é 0,9 m sobre o mesmo nível de redução. Qual queda adicional do nível consumiria exatamente a folga extra?',tides,
    ['20 cm','70 cm','90 cm','110 cm'],
    'A profundidade prevista é 1,9 + 0,9 = 2,8 m. O excedente sobre o mínimo exigido é de 0,2 m.')
  add('ecos','Radar','Média','Dois barcos estão na mesma marcação a 45 m um do outro em distância radial. O radar mostra um eco único. Qual ajuste tende a separá-los em distância?',electronic,
    ['Selecionar pulso mais curto','Estreitar apenas o feixe horizontal','Aumentar a persistência da tela','Girar a linha eletrônica de marcação'],
    'Um pulso mais curto reduz a extensão radial do eco e melhora a discriminação em distância.')
  add('agua-livre','Estabilidade','Média','Dois tanques laterais parcialmente cheios estão ligados por uma passagem inferior aberta. Por que fechar a comunicação pode melhorar a estabilidade inicial?',navigation,
    ['Limita a transferência transversal de líquido','Elimina o peso do líquido','Esvazia os dois tanques','Aumenta a largura do casco'],
    'Ao adernar, menos líquido pode migrar para o bordo baixo. Dividir a superfície livre reduz a perda de altura metacêntrica.')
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
