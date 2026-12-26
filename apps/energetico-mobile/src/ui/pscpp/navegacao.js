import { format as f } from './banco.js'

export function navigation(calc,cases){
  const n='Navegação',p='Passadiço'
  const ref='III.1–5, 19 e 22–24 · Miguens, Navegação: a Ciência e a Arte · '
  const errors=['Considere o ponto de partida da medição.','Confira a unidade e a orientação do segmento.','Essa combinação não fecha a geometria do problema.']
  calc(n,'escala',ref+'escala da carta',96,(a,b,c)=>[
    `Na carta original de escala 1:${a*10000}, a derrota mede ${b*14} mm. Uma cópia foi ampliada em ${c*5}%. Qual a distância real em quilômetros?`,' km',
    [.14*a*b,.14*a*b*(1+c/20),1.4*a*b,.014*a*b],`Trabalhe com a medida original. Multiplique em mm pelo denominador e divida por um milhão.\n${f(b*14)} × ${f(a*10000)} ÷ 1.000.000`,
    ['A ampliação da cópia não afeta o trecho real.','O fator de conversão é dez vezes menor.','Foi eliminado um zero além do necessário.']])
  calc(n,'isobata',ref+'navegação batimétrica',83,(a,b,c)=>[
    `O transdutor está ${b*10} cm abaixo da superfície e indica ${a+8} m a partir da sua face. A quilha está ${c*10+150} cm abaixo da face. Qual a folga estática real sob a quilha no instante?`,' m',
    [a+8-1.5-c/10,a+8+b/10,a+8-1.5-(b+c)/10,a+8+1.5+c/10],`A indicação já usa a face do transdutor como origem. Deduza apenas a distância entre a face e a quilha.\n${f(a+8)} − ${f(c*10+150)} ÷ 100`,
    ['É a profundidade total.','Contabiliza a imersão do transdutor duas vezes.','A quilha está abaixo do transdutor.']])
  calc(n,'linha',(ref+'posição observada e transporte'),85,(a,b,c)=>[
    `Uma linha de posição norte–sul passou a ${a} cabos a oeste do farol. Até o segundo instante, o navio fez ${b+c+10} cabos para leste sobre o fundo. A quantos cabos a leste do farol se situa a linha transportada? Um cabo vale 0,1 MN. Use sinal negativo se a oeste.`,' cabos',
    [b+c+10-a,b+c+10+a,b+c+10,a-b-c-10],`A linha original tem abscissa negativa. Transporte-a pelo deslocamento sobre o fundo, conservando a orientação.\n${f(b+c+10)} − ${f(a)}`,
    ['A posição inicial é oeste.','É o deslocamento e não a coordenada final.','O sentido positivo foi invertido.']])
  calc(n,'corrente-nav',ref+'triângulo das velocidades',100,(a,b,c)=>[
    `Navio com velocidade na água de ${a+8} nós para norte. Corrente de ${b/2} nós para leste. Qual o módulo da velocidade no fundo, em nós, a três decimais?`,' nós',
    [Math.hypot(a+8,b/2),a+8+b/2,a+8-b/2,Math.sqrt((a+8)**2-b*b/4)],`Os vetores são perpendiculares. O módulo é a raiz da soma dos quadrados das componentes.\n√(${f(a+8)}² + ${f(b/2)}²)`,
    ['A soma de módulos corresponderia a vetores paralelos no mesmo sentido.','Subtração de módulos supõe sentidos opostos.','Não se forneceu a hipotenusa.']])
  calc(n,'correcao-deriva',ref+'compensação de corrente',103,(a,b,c)=>[
    `Para seguir exatamente ao norte no fundo, há uma corrente uniforme de ${c/2} nós para leste. O navio faz ${a+8} nós na água. Quantos graus a oeste do norte deve apontar, sem vento? Três decimais.`,'°',
    [Math.asin(c/(2*(a+8)))*180/Math.PI,Math.atan(c/(2*(a+8)))*180/Math.PI,c*50/(a+8),Math.acos(c/(2*(a+8)))*180/Math.PI],
    `A componente de velocidade para oeste deve cancelar a corrente. O módulo na água é a hipotenusa, portanto use arco seno.\narcsen(${f(c)} ÷ ${f(2*(a+8))})`,
    ['A tangente precisaria da velocidade já projetada no rumo norte.','A razão percentual não é um ângulo.','É o ângulo complementar.']])
  calc(n,'carta-tempo',ref+'planejamento da derrota',95,(a,b,c)=>[
    `No trecho final falta cobrir ${a*4} MN. São ${b*5+40} minutos até a janela e é preciso reservar ${2*c} minutos para o giro. Qual a velocidade média requerida sobre o fundo no trecho, sem avaliar viabilidade? Três decimais.`,' nós',
    [a*240/(5*b+40-2*c),a*240/(5*b+40),a*240/(5*b+40+2*c),a*4/(5*b+40-2*c)],`Desconte o tempo da manobra, converta o saldo de minutos em horas e divida a distância pelo tempo útil.\n${f(a*4)} × 60 ÷ (${f(5*b+40)} − ${f(2*c)})`,
    ['A reserva não está disponível para o trânsito.','A manobra não prolonga a janela.','O resultado está em milhas por minuto.']])
  calc(n,'angvertical',ref+'ângulo vertical de segurança',80,(a,b,c)=>[
    `A base visível de uma torre está na horizontal do olho do observador e o topo ${a*5} m acima desse plano. O ângulo vertical medido é ${b}°. Sem refração ou curvatura, a que distância horizontal fica a torre? Três casas.`,' m',
    [5*a/Math.tan(b*Math.PI/180),5*a/Math.sin(b*Math.PI/180),5*a*Math.tan(b*Math.PI/180),5*a/b],`A altura é cateto oposto e a distância é adjacente. Divida a altura pela tangente do ângulo.\n${f(5*a)} ÷ tan(${f(b)}°)`,errors])
  calc('Radar','eco', 'III.25 · radar · temporização e resolução',112,(a,b,c)=>[
    `Um eco retorna ${a*10+b} μs após a emissão. O equipamento apresenta ${c} μs de atraso eletrônico incluído na medida. Admitindo propagação de 300 m/μs, que distância separa radar e refletor?`,' m',
    [150*(10*a+b-c),300*(10*a+b-c),150*(10*a+b),150*(10*a+b+c)],`Do intervalo medido retire o atraso. A onda percorre ida e volta, por isso a distância é a metade de velocidade × tempo útil.\n150 × (${f(10*a+b)} − ${f(c)})`,
    ['É o caminho completo do pulso.','Inclui o atraso do aparelho como percurso.','O atraso deve ser retirado.']])
  const deck='III.16, 19 e 36 · Miguens · agulhas e sistemas integrados do passadiço'
  calc(p,'reciproco',deck,75,(a,b,c)=>[
    `O alinhamento de entrada na carta está no rumo verdadeiro ${a*17}°. Na saída reciproca utiliza-se a giro com erro de ${b}° E, segundo V = G + erro. Qual rumo de giro se deve ler na saída?`,'°',
    [(a*17+180-b)%360,(a*17+180+b)%360,a*17-b,(a*17+180)%360],`Primeiro obtenha o recíproco somando 180° e normalize o resultado. Subtraia o erro leste da giro para achar G.\n(${f(a*17)} + 180 − ${f(b)}) módulo 360`,
    ['O erro foi somado para converter de verdadeiro para giro.','Calculou a entrada.','O resultado ainda é verdadeiro.']])
  calc(p,'xte',deck,77,(a,b,c)=>[
    `O receptor exibe XTE de ${a*20} m a boreste. A projeção do movimento no fundo perpendicular à derrota é ${b} m/min em direção ao eixo. Qual o afastamento assinado após ${c} min? Positivo para boreste.`,' m',
    [a*20-b*c,a*20+b*c,b*c,a*20-b],`A componente normal para o centro reduz o desvio inicial em velocidade lateral × minutos. Se o resultado for negativo, o eixo foi ultrapassado.\n${f(a*20)} − ${f(b)} × ${f(c)}`,errors])
  cases(p,'passadico',deck,'No teste do passadiço integrado, aponte qual função, fonte ou parâmetro está sendo descrito.',`
Fornece proa de referência por propriedades de um rotor orientado ao meridiano com sistemas de controle|agulha giroscópica|a referência é o meridiano verdadeiro
Indica direção usando o campo magnético terrestre por meio de elemento imantado que se orienta livremente|agulha magnética|devem-se considerar desvio e declinação
Produz informação de profundidade pela cronometragem de um pulso acústico refletido|ecobatímetro|a posição do transdutor define a correção de origem
Estima velocidade pela diferença de frequência do retorno acústico no fundo ou numa camada d’água|odômetro Doppler|a referência depende do modo de aquisição
Interroga por rádio e mede alcance e marcação de ecos de superfície|radar|o alvo não precisa transmitir seus próprios dados de navegação
Acompanha alvos por sucessivas observações radar e estima parâmetros relativos e vetores|ARPA|as estimativas precisam de tempo de aquisição e estabilização
Recebe por VHF mensagens com identidade e dados dinâmicos fornecidos por outras embarcações|AIS|as informações podem estar atrasadas ou conter entradas incorretas
Determina posição usando sinais de satélites e pseudodistâncias em um receptor de navegação|GNSS|a solução depende da geometria e da integridade das medições
Exibe cartas eletrônicas oficiais com funções de monitoramento e atende aos padrões de desempenho aplicáveis|ECDIS|o sistema aprovado integra dados cartográficos e sensores
Conjunto de dados vetoriais oficiais de navegação utilizado para formar a base interna da carta eletrônica|ENC|é o produto de dados, não a tela que o representa
Imagem digital oficial obtida de uma carta de papel e organizada como grade de pixels|RNC|os objetos não podem ser consultados individualmente como numa ENC
Localiza o ponto de referência da antena de posição em relação a uma referência comum do casco|offset da antena|a separação física deve ser compensada em integrações de alta precisão
Tempo de navegação previsto até o próximo ponto na velocidade de cálculo|TTG|é uma duração e não o relógio de chegada
Hora estimada de chegada a determinado destino|ETA|é um instante previsto e deve incluir a referência de hora
Sentido do deslocamento do navio medido em relação ao fundo|COG|a corrente pode diferenciá-lo do aproamento
Módulo da velocidade do navio referida ao solo|SOG|considera o deslocamento em relação à Terra
Distância transversal assinada em relação à perna ativa da derrota|XTE|mede o erro lateral em relação à linha de caminho
Registro contínuo dos parâmetros e sons do passadiço usado na reconstrução da viagem|VDR|a finalidade do gravador é preservar a sequência dos acontecimentos`)
  calc("Radar","rad-pulso","III.25 · Radar · pulso retangular não comprimido",115,(a,b,c)=>[
    `Pulso radar de ${a*20+b} ns. Considere c = 300 m/μs. Qual a separação radial teórica mínima de dois refletores na mesma marcação pelo critério de meia extensão espacial do pulso?`,' m',
    [.15*(20*a+b),.30*(20*a+b),150*(20*a+b),.075*(20*a+b)],`Converta ns em μs. A resolução radial ideal para o pulso simples é cτ/2, pois a separação é percorrida nos dois sentidos.\n0,15 × ${f(20*a+b)}`,
    ['É o comprimento total do pulso.','A duração está em nanossegundos.','Dividiu a distância por dois novamente.']])
  calc('Radar','rad-relativa','III.2 e 25 · Miguens · vetores relativos no radar',96,(a,b,c)=>[
    `Em uma plotagem, a posição relativa do alvo, em cabos, muda de (E ${a+5}, N ${b+10}) para (E ${a+5+b}, N ${b+10-c}). Qual a distância percorrida pelo eco entre as leituras, admitindo movimento retilíneo? Três casas.`,' cabos',
    [Math.hypot(b,c),Math.abs(b-c),b+c,Math.hypot(a+5,b+10)],`A variação das coordenadas é (+ΔE, −ΔN em módulo sul). O percurso reto é a hipotenusa construída com os dois incrementos.\n√(${f(b)}² + ${f(c)}²)`,
    ['Os deslocamentos são perpendiculares.','O comprimento quebrado pelos eixos não é o segmento direto.','Essa distância corresponde à primeira posição relativa.']])
}
