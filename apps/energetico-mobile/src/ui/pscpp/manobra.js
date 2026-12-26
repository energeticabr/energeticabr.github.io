import { format as f } from './banco.js'
export function hydrodynamics(calc,cases){
  const m='Manobra',r='Rebocadores',h='Hidrodinâmica',v='Arte naval'
  const ref='I.4 e II.1–3 · Crenshaw, Naval Shiphandling · curva de giro e cinemática'
  const tug='II.4, 26 e 31 · Hensen, Tug Use in Port · modelo estático idealizado'
  const ship='II.15, 16 e 32 · Fonseca, Arte Naval · geometria e estabilidade'
  const water='I.1–4 · Principles of Naval Architecture · modelo simplificado indicado no enunciado'
  const err=['O dado é uma parcela, não a grandeza resultante.','Essa operação altera a escala ou o sentido físico indicado.','O valor não satisfaz a relação dimensional entre os dados.']
  // Velocidades em m/s, braços em metros e tempos em segundos, salvo indicação.
  const turn=(key,build,n=108)=>calc(m,key,ref,n,build)
  turn('avanco',(a,b,c)=>[
    `Ao guinar 90°, o centro do navio está ${a*26} m adiante e ${b*12} m a boreste do ponto da ordem de leme. A roda de proa estava originalmente ${c*5} m além desse ponto. Para o centro, qual é o avanço medido desde a ordem?`,' m',
    [a*26,b*12,Math.hypot(a*26,b*12),a*26-c*5],
    `Avanço é a projeção do deslocamento do ponto de referência na direção inicial. Use sempre o mesmo ponto do navio.\n26 × ${f(a)}`,
    ['Esta é a transferência.','A hipotenusa é o deslocamento resultante.','Mistura a roda de proa com o centro.']])
  turn('transf',(a,b,c)=>[
    `Em uma curva iniciada no rumo 000°, o ponto de referência estava ${a*10} m a leste do zero local. Aos 90° de guinada para BE, as coordenadas L/N são ${a*10+12*b} m e ${c*34} m. Qual a transferência?`,' m',
    [12*b,a*10+12*b,34*c,12*b+10*a+34*c],`A componente transversal muda de ${10*a} para ${10*a+12*b} m. A diferença é a transferência.\n${f(10*a+12*b)} − ${f(10*a)}`,['Falta descontar a abscissa inicial.','É uma coordenada longitudinal.','As duas direções são ortogonais.']])
  turn('tatico',(a,b,c)=>[
    `Um navio de ${100+10*a} m mudou a proa em 180°. A trajetória do centro foi de ${c*10} m a oeste do meridiano local para ${b*28} m a leste dele. A proa inicial era norte. Quanto vale o diâmetro tático em metros?`,' m',
    [10*c+28*b,Math.abs(28*b-10*c),28*b,(10*c+28*b)/2],`Aos 180°, meça a separação perpendicular ao rumo original. As posições estão em lados distintos da origem.\n${f(10*c)} + ${f(28*b)}`,
    ['Subtrair módulos seria cabível do mesmo lado.','É só a coordenada final.','Foi tomado o raio.']])
  turn('varredura',(a,b,c)=>[
    `Em giro uniforme, o ponto de referência descreve um círculo de raio ${a*25} m. Que caminho percorre no arco de ${b*15}°? A roda de proa está ${2*c} m adiante desse ponto. Use três casas se necessário.`,' m',
    [a*25*b*Math.PI/12,2*a*25*b*Math.PI/12,a*25*b*Math.PI/24,2*a*25*Math.PI],
    `O comprimento é 2π × ${25*a} × ${15*b}/360. A proa não é o ponto observado.\n${f(25*a)} × ${f(b)} × π ÷ 12`,['Foi usado o diâmetro como raio.','A fração de volta foi dividida por dois.','É a circunferência completa.']])
  turn('rot',(a,b,c)=>[
    `A proa inicial era ${300+a}°. Após ${b*10} s de giro uniforme por boreste, chegou a ${c*3}°, cruzando o norte uma vez. Qual foi a taxa média em graus por minuto, a três decimais?`,'°/min',
    [(60-a+3*c)*6/b,(300+a-3*c)*6/b,(60-a+3*c)/(10*b),(60-a+3*c)*3/b],
    `A variação é 360 − ${300+a} + ${3*c}. Converta os segundos para minutos antes de dividir.\n(360 − ${f(300+a)} + ${f(3*c)}) × 60 ÷ ${f(10*b)}`,['O círculo atravessa 000°.','É a taxa por segundo.','Usou o dobro do tempo.']])
  turn('rot-raio',(a,b,c)=>[
    `Em um trecho circular sem deriva, a velocidade tangencial é ${a} m/s. A razão de guinada constante é ${b} graus por minuto. Qual o raio desse trecho, em metros, a três casas?`,' m',
    [a*10800/(b*Math.PI),a*60/b,a*180/(b*Math.PI),2*a*10800/(b*Math.PI)],
    `R = V/ω. A velocidade angular em rad/s é ${b}π/(180 × 60).\n${f(a)} × 60 × 180 ÷ (${f(b)} × π)`,['A taxa deve estar em radianos.','A taxa ainda estava em minutos.','Foi dado o diâmetro.']])
  turn('swing',(a,b,c)=>[
    `O ponto de giro é admitido fixo no navio, ${10*a} m a ré da proa e ${10*b+40} m a vante da popa. Para uma guinada instantânea de ${c}°/min, qual o módulo da velocidade transversal da popa em relação ao pivô? Três decimais.`,' m/s',
    [(10*b+40)*c*Math.PI/10800,10*a*c*Math.PI/10800,(10*b+40+10*a)*c*Math.PI/10800,(10*b+40)*c/60],
    `Tome apenas o braço até a popa e multiplique pelo módulo da velocidade angular em rad/s. Usar graus diretamente não dá velocidade linear.\n${f(10*b+40)} × ${f(c)} × π ÷ 10.800`,
    ['Usou o braço de vante.','Usou o comprimento inteiro.','Converteu o tempo mas não o ângulo.']])
  turn('curva-margem',(a,b,c)=>[
    `Uma simulação prevê saída lateral máxima de ${b*12} m para a linha de centro. A boca é ${2*a} m e a folga lateral requerida além do costado é ${c} m. Com o navio paralelo ao limite no instante crítico, qual afastamento do eixo de referência ao limite atende exatamente?`,' m',
    [b*12+a+c,b*12+c,b*12+2*a+c,b*12+a],`Até o costado some meia boca à excursão da linha de centro. Depois acrescente a reserva lateral.\n${f(12*b)} + ${f(2*a)} ÷ 2 + ${f(c)}`,err])
  turn('parada-tempo',(a,b,c)=>[
    `Em prova de parada, o navio mantém ${a} m/s durante ${b} s de retardo e depois desacelera uniformemente até zero em ${c*10} s. Qual a distância total percorrida na água?`,' m',
    [a*(b+5*c),a*5*c,a*(b+10*c),a*(b+10*c)/2],
    `A área sob o gráfico de velocidade tem um retângulo (${a} × ${b}) e um triângulo (${a} × ${10*c}/2).\n${f(a)} × (${f(b)} + ${f(5*c)})`,['Ignorou o retardo.','Admitiu velocidade constante até parar.','A velocidade só cai após o retardo.']])
  turn('parada-reserva',(a,b,c)=>[
    `A roda de proa está a ${a*b*6+50+c*5} m do limite. Reserve ${c*5} m e considere retardo com avanço de 50 m. A ${a} m/s inicialmente, qual a duração máxima da fase de desaceleração uniforme até parar?`,' s',
    [12*b,6*b,12*b+100/a,12*b+2*(50+5*c)/a],
    `Restam ${6*a*b} m para desacelerar. A velocidade média é ${f(a/2)} m/s, logo o tempo é distância dividida pela média.\n(${f(a*b*6+50+c*5)} − ${f(5*c)} − 50) ÷ (${f(a)} ÷ 2)`,['Usou a velocidade inicial em vez da média.','A fase de reação já consumiu distância.','Consumiu também a reserva final.']])
  turn('energia-cais',(a,b,c)=>[
    `A massa efetiva transversal do casco é ${a*2000} t. Num contato puramente normal a ${b} cm/s, qual energia cinética, antes de outros coeficientes, deve ser considerada? Use três decimais.`,' kJ',
    [a*b*b/10,a*b*b/5,a*b/10,a*b*b*10],`Ec = ½ × ${a*2000} × (${f(b/100)})². Com toneladas e m/s, resulta kJ.\n${f(2000*a)} × (${f(b)} ÷ 100)² ÷ 2`,['Faltou o fator meio.','A energia é quadrática na velocidade.','Centímetros devem ser convertidos antes de elevar ao quadrado.']])
  turn('defensa',(a,b,c)=>[
    `Num ensaio de defensa, a reação cresce linearmente de zero até ${a*55} kN durante ${b*4} cm de compressão. Qual a energia absorvida?`,' kJ',
    [1.1*a*b,2.2*a*b,110*a*b,.55*a*b],`A energia é a área triangular sob a curva força × deformação: metade da força de pico vezes o curso em metros.\n${f(55*a)} × (${f(4*b)} ÷ 100) ÷ 2`,
    ['A força máxima não atua por todo o curso.','O curso está em centímetros.','A média da força foi reduzida duas vezes.']])
  turn('ancora',(a,b,c)=>[
    `A amarra é idealizada como um segmento reto de ${a*10+70} m. A distância vertical do escovém ao fundo é ${b+c} m. Qual é a projeção horizontal até o ferro? Três casas decimais.`,' m',
    [Math.sqrt((10*a+70)**2-(b+c)**2),10*a+70-b-c,Math.hypot(10*a+70,b+c),10*a+70],`A amarra é a hipotenusa. Aplique Pitágoras descontando o quadrado do cateto vertical. O modelo não considera a catenária.\n√(${f(10*a+70)}² − ${f(b+c)}²)`,
    ['A diferença linear não é uma projeção.','A amarra não é cateto.','Este é o comprimento inclinado.']])
  turn('fundeio',(a,b,c)=>[
    `Adote para o exercício filame igual a ${a} vezes a altura do escovém acima do fundo. Profundidade no instante: ${b+6} m. Escovém ${c} m acima da água. Que comprimento sai do escovém?`,' m',
    [a*(b+6+c),a*(b+6),a*(b+6)+c,a*c],`O múltiplo dado é aplicado a toda a altura: ${a} × (${b+6} + ${c}). O fator é dado do caso e não regra operacional.\n${f(a)} × (${f(b+6)} + ${f(c)})`,['O escovém não está na linha d’água.','A borda também recebe o fator.','Falta a coluna de água.']])
  turn('vento-braco',(a,b,c)=>[
    `Em um modelo de atracação, a pressão lateral uniforme é ${b*10} N/m² sobre ${a*100} m². O centro de pressão fica ${c*4} m a ré do pivô. Qual o módulo do momento do vento?`,' kN·m',
    [a*b*c*4,a*b,a*b*c*2,a*b*c*4000],`A força é ${a*b} kN. O produto pelo braço de ${4*c} m resulta no momento.\n${f(a*b)} × ${f(4*c)}`,['É a força, não o momento.','O braço já está medido até o centro de pressão.','A unidade pedida exige converter N em kN.']])
  turn('alinhamento',(a,b,c)=>[
    `Ao deslocar o navio paralelamente ao cais, a proa já andou ${a*6} m a ${b} m/min. A partir de agora a velocidade cai à metade. Quanto demora para completar o deslocamento total de ${a*6+c*9} m? Arredonde a três casas.`,' min',
    [18*c/b,9*c/b,2*(a*6+c*9)/b,(a*6+c*9)/b],`Falta apenas a extensão ainda não percorrida. Divida essa diferença pela nova velocidade.\n${f(9*c)} × 2 ÷ ${f(b)}`,err])
  turn('leme',(a,b,c)=>[
    `Em prova de governo, a pá passa de ${a}° a bombordo para ${b+12}° a boreste em ${c+6} segundos. Qual o módulo da taxa média de deslocamento angular da pá? Três casas.`,'°/s',
    [(a+b+12)/(c+6),Math.abs(a-b-12)/(c+6),(b+12)/(c+6),(a+b+12)*60/(c+6)],`Como a pá cruza o plano diametral, some os módulos dos dois ângulos e divida pelos segundos.\n(${f(a+b+12)}) ÷ ${f(c+6)}`, ['Foi usada a diferença como se os ângulos fossem do mesmo bordo.','O movimento inicial até zero também conta.','A taxa pedida é por segundo.']])
  turn('aprox',(a,b,c)=>[
    `A distância normal ao píer passou de ${(a+b)*2} m para ${b*2} m em ${c*20} s. Mantida a taxa média, quantos segundos faltam para atingir 1 m de afastamento? Três decimais.`,' s',
    [(2*b-1)*10*c/a,2*b*10*c/a,(2*b-1)*20*c/a,2*b-1],`A taxa normal é ${2*a}/${20*c} m/s. Restam ${2*b-1} m até a posição solicitada.\n(${f(2*b)} − 1) × ${f(20*c)} ÷ (${f(2*(a+b))} − ${f(2*b)})`,['Calculou até o contato.','A variação da distância foi dividida por dois.','Distância e tempo são grandezas distintas.']])
  turn('zigzag',(a,b,c)=>[
    `No primeiro teste de zigue-zague, a ordem de inverter o leme foi dada ao atingir ${a+8}° de desvio da proa original. O máximo, ainda para o mesmo bordo, ocorreu em ${a+b+c+8}°. Qual o primeiro ângulo de excesso?`,'°',
    [b+c,a+b+c+8,2*a+b+c+16,(b+c)/2],`O excesso se conta do instante da inversão até o máximo da excursão de proa, no mesmo bordo.\n${f(a+b+c+8)} − ${f(a+8)}`,err])
  turn('giro-vento',(a,b,c)=>[
    `Durante ${a} min de evolução, uma corrente para leste de ${b/2} nós atua uniformemente. Ao final, o ponto observado ficou ${c*100} m a leste da posição inicial sobre o fundo. Qual o deslocamento assinado para leste relativo à água? Use 1 MN = 1.852 m e três decimais.`,' m',
    [100*c-1852*a*b/120,100*c+1852*a*b/120,100*c,1852*a*b/120],`Do movimento no fundo retire o transporte uniforme da massa de água: velocidade da corrente × tempo em horas × 1.852. Valor negativo significa oeste.\n${f(100*c)} − (${f(1852*a)} × ${f(b)} ÷ 120)`,err])
  cases(m,'movimentos',ref,'Na análise do relatório de manobras, identifique os três indicadores registrados, na ordem.',`
Projeção na direção original até completar uma mudança de proa de 90°|avanço|mede-se ao longo da direção inicial, e não da nova
Deslocamento transversal à derrota inicial até mudar 90° de proa|afastamento a 90°|considera-se a componente normal ao rumo de entrada
Separa as trajetórias paralelas de entrada e de retorno quando a proa varia 180°|diâmetro tático|o marco é a inversão da proa
Distância de um bordo a outro do círculo em regime permanente, passando pelo centro|diâmetro final|a taxa de giro e a velocidade já se estabilizaram
Percurso ao longo da trajetória desde a ordem de toda força atrás até cessar o movimento avante|alcance de parada na trajetória|integra-se o caminho e não só sua projeção
Maior desvio de aproamento além do valor em que se inverteu o leme no zigue-zague inicial|primeiro excesso|a inércia mantém a guinada após a inversão
Ângulo entre a linha diametral e a direção da velocidade relativa à água|ângulo de deriva|a proa não coincide sempre com o sentido do deslocamento
Ponto do eixo longitudinal em que a componente lateral instantânea se anula durante a guinada|ponto de giro|a velocidade lateral muda de sinal ao cruzar esse ponto
Rotação por unidade de tempo em torno do eixo vertical|taxa de guinada|expressa a rapidez da variação de proa
Deslocamento lateral do corpo como um todo sem alteração de aproamento|translação transversal|a componente comum é normal à linha de centro
Ação de levar o leme ao bordo oposto para reduzir uma guinada em curso|contraleme|a ação busca amortecer a rotação
Sentido em que um navio em seguimento reage inicialmente a uma ordem de leme para alterar a proa|resposta inicial ao governo|o primeiro efeito antecede o estabelecimento do giro
Menor velocidade longitudinal em que o navio ainda responde satisfatoriamente ao governo nas condições do ensaio|velocidade mínima de governo|o limite depende do fluxo efetivo sobre a superfície de controle
Ação do jato do hélice sobre o leme que eleva a eficácia com baixa velocidade do casco|descarga no leme|o fluxo local pode exceder o escoamento de avanço
Força lateral de propulsor convencional mais evidente ao dar atrás com pouca arrancada|efeito transversal do hélice|a força depende do tipo e do sentido da rotação
Tendência do navio de conservar movimento depois de cortada a propulsão|inércia de translação|reduzir potência não zera instantaneamente a velocidade`)
  const tow=(key,build)=>calc(r,key,tug,112,build)
  tow('tug-torque',(a,b,c)=>[
    `O rebocador de vante empurra a ${a*10} tf a ${b*5} m do pivô. Outro, do mesmo bordo, empurra a ${c*5} m a ré com ${b*2} tf. Qual o momento resultante, positivo no sentido do primeiro?`,' tf·m',
    [50*a*b-10*b*c,50*a*b+10*b*c,50*a*b,10*b*c-50*a*b],`Os dois empurram no mesmo sentido transversal, mas os braços estão em lados opostos do pivô. Subtraia o momento de ré do de vante.\n${f(50*a*b)} − ${f(10*b*c)}`,
    ['Somou momentos opostos.','O rebocador de ré também atua.','Inverteu o sentido positivo.']])
  tow('tug-vertical',(a,b,c)=>[
    `O cabo transmite ${5*a} tf e faz ${2*b+5}° com a horizontal. Desconsidere outras perdas. Que parcela é horizontal? Use três decimais.`,' tf',
    [5*a*Math.cos((2*b+5)*Math.PI/180),5*a*Math.sin((2*b+5)*Math.PI/180),5*a,5*a/Math.cos((2*b+5)*Math.PI/180)],`O ângulo é contado a partir da horizontal. A componente adjacente vale T cos α.\n${f(5*a)} × cos(${f(2*b+5)}°)`,
    ['É a componente vertical.','Confunde tração total e projeção.','A projeção não pode superar a tração.']])
  tow('tug-prumo',(a,b,c)=>[
    `Uma linha em planta vai ${a*4} m para vante e ${b*3} m para fora. A tensão é ${c*6} tf, sem inclinação vertical. Qual a força transversal transmitida? Arredonde a três casas.`,' tf',
    [6*c*3*b/Math.hypot(4*a,3*b),6*c*4*a/Math.hypot(4*a,3*b),6*c,6*c*3*b/(4*a)],`Use a razão entre o afastamento lateral e a hipotenusa, multiplicada pela tração.\n${f(6*c)} × ${f(3*b)} ÷ √(${f(4*a)}² + ${f(3*b)}²)`,
    ['É a projeção longitudinal.','Desprezou a orientação do cabo.','Usou a tangente em vez do seno.']])
  tow('tug-par',(a,b,c)=>[
    `Dois rebocadores produzem forças transversais opostas de ${a*3} tf. Estão ${b*4} m a vante e ${c*5} m a ré do centro. Qual o módulo do binário aplicado?`,' tf·m',
    [3*a*(4*b+5*c),3*a*Math.abs(4*b-5*c),3*a*4*b,3*a*5*c],`Um binário tem resultante linear nula, mas os momentos se somam. O braço é a distância entre as retas de ação.\n${f(3*a)} × (${f(4*b)} + ${f(5*c)})`,
    ['As forças têm sentidos contrários e os braços também.','Falta a parcela de ré.','Falta a parcela de vante.']])
  tow('tug-frota',(a,b,c)=>[
    `O plano exige ${a*11+b*5} tf transversais. Um rebocador já garante ${a*8} tf. Cada auxiliar adicional entrega ${c+9} tf úteis no ponto de trabalho. Quantos auxiliares adicionais bastam no modelo linear?`,' unidades',
    [Math.ceil((3*a+5*b)/(c+9)),Math.ceil((3*a+5*b)/(c+9))+1,Math.ceil((3*a+5*b)/(c+9))-1,Math.ceil((11*a+5*b)/(c+9))],
    `Desconte a contribuição confirmada, divida o restante pela força útil unitária e tome o inteiro superior.\n(${f(11*a+5*b)} − ${f(8*a)}) ÷ ${f(c+9)}, arredondando para cima`,
    ['Conta um rebocador além dos adicionais solicitados.','A capacidade é insuficiente.','Foi ignorada a força contratada.']])
  tow('tug-distrib',(a,b,c)=>[
    `Para deslocar o navio sem guinada, duas forças paralelas no mesmo sentido devem somar ${(a+b)*c} tf. Seus braços são ${a*6} m a vante e ${b*6} m a ré. Qual a força de vante que zera o momento?`,' tf',
    [c*b,c*a,c*(a+b),c*(a+b)/2],`Fv × ${6*a} = Fr × ${6*b} e Fr = ${c*(a+b)} − Fv. O braço oposto entra no numerador da divisão da carga.\n${f((a+b)*c)} × ${f(6*b)} ÷ (${f(6*a)} + ${f(6*b)})`,['É a força de ré.','É a resultante.','Partes iguais só equilibram braços iguais.']])
  tow('tug-util',(a,b,c)=>[
    `Na curva de desempenho, um ASD com tração estática de ${5*a} tf retém ${50+2*b}% na velocidade do ensaio. A projeção transversal da força disponível é ${60+2*c}%. Qual o esforço transversal efetivo? Três casas.`,' tf',
    [a*5*(50+2*b)*(60+2*c)/1e4,5*a*(50+2*b)/100,5*a*(60+2*c)/100,5*a],
    `As duas reduções são sucessivas. Multiplique a tração estática pelos dois fatores decimais.\n${f(5*a)} × ${f(50+2*b)}% × ${f(60+2*c)}%`,err])
  tow('tug-limit',(a,b,c)=>[
    `Em modelagem estática, um cabeço admite ${20+a} tf e o cabo tem carga mínima de ruptura de ${(b+16)*c} tf. Para este estudo, o divisor de segurança é ${c}. Qual o teto de solicitação comum ao conjunto?`,' tf',
    [Math.min(20+a,16+b),Math.max(20+a,16+b),(20+a+16+b)/2,(16+b)*c],`Divida a carga de ruptura pelo fator dado e compare com o limite do cabeço. O menor valor governa.\nMenor limite entre ${f(c*(16+b))} ÷ ${f(c)} e ${f(20+a)}`,
    ['O outro componente ficaria sobrecarregado.','A capacidade em série não é uma média.','Carga de ruptura não é carga de trabalho.']])
  tow('tug-freio',(a,b,c)=>[
    `Um rebocador de escolta exerce ${a*20} kN contra o avanço durante ${b*15} s sobre massa efetiva de ${c*1000} t. Em modelo sem outras forças, qual o módulo da variação de velocidade? Três decimais.`,' m/s',
    [.3*a*b/c,.3*a*b,.02*a/c,300*a*b/c],`Pelo impulso, Δv = F × t / m. kN por tonelada equivale a m/s².\n${f(0.3*a)} × ${f(b)} ÷ ${f(c)}`,
    ['A massa efetiva varia com o caso.','Calculou aceleração em vez de variação de velocidade.','Misturou kg e toneladas.']])
  tow('tug-cabo',(a,b,c)=>[
    `O trecho elástico de um cabo mede ${4*a} m antes de carregar. O alongamento sob a carga estimada foi de ${b}%. Quanto o comprimento aumentou, em centímetros?`,' cm',
    [4*a*b,4*a*(100+b),.04*a*b,4*a*b*2],`Converta o percentual em fração e os metros em centímetros. Os dois fatores de cem se cancelam.\n${f(4*a)} × ${f(b)}`,
    ['É o comprimento final.','Está em metros.','O cálculo abrange um único trecho.']])
  cases(r,'tug-role',tug,'Em três trechos do plano de reboque, classifique o equipamento, arranjo ou efeito identificado.',`
Tração máxima sustentada em prova estática certificada, sem avanço|bollard pull contínuo|a referência é o ensaio a ponto fixo
Força transversal na escolta para alterar a proa do assistido|steering force|é a componente de governo
Componente longitudinal que retarda o assistido|braking force|atua no sentido oposto ao avanço
Casco do escolta em deriva usa sustentação hidrodinâmica para gerar esforço na linha|método indireto|o escoamento no casco gera parte relevante da força
Tração de assistência produzida predominantemente pelo empuxo dos propulsores alinhados ao cabo|método direto|o vetor propulsivo é a origem principal do esforço
Dois propulsores orientáveis em azimute na popa|ASD|a localização distingue o azimuth stern drive
Unidades de propulsão à vante do ponto de tração no arranjo trator|trator|o ponto de reboque fica a ré dos propulsores
Palhetas verticais em rotor que gira em torno de eixo vertical com ajuste cíclico|Voith Schneider|a propulsão é cicloidal
Risco de o cabo atravessado adernar e emborcar o rebocador|girting|a força transversal aplicada em altura cria momento de adernamento
Revestimento que protege o costado durante o empurrão|defensa|a carga de contato se distribui por uma área maior
Gato ou dispositivo capaz de libertar a linha numa emergência|desengate rápido|busca interromper uma solicitação perigosa
Equipamento que paga e recolhe cabo de maneira controlada|guincho de reboque|regula o comprimento sob condições de trabalho
Cabo leve usado para transferir uma linha mais pesada|retinida|serve de mensageiro e não de linha principal
Elemento fusível calculado para romper antes de outros componentes|elo fraco|sua resistência é deliberadamente limitada
Propulsor convencional trabalhando no interior de um duto|hélice em tubulão|o anel também participa da produção de empuxo
Proximidade de um costado que desvia e limita a descarga do propulsor|interação de descarga|a geometria altera o escoamento e a eficiência da assistência`)
  const fluid=(key,build)=>calc(h,key,water,100,build)
  fluid('resistencia',(a,b,c)=>[
    `No tanque, uma forma tem força resistente de ${3*a} N a ${b} m/s. Para este intervalo adote R = kV². Qual a resistência prevista a ${b+c} m/s? Três decimais.`,' N',
    [3*a*((b+c)/b)**2,3*a*(b+c)/b,3*a*(b/(b+c))**2,3*a*((b+c)/b)**3],`A razão das resistências é o quadrado da razão das velocidades. O modelo vale só no intervalo dado.\n${f(3*a)} × (${f(b+c)} ÷ ${f(b)})²`,
    ['Escalonou linearmente.','A maior velocidade deve aumentar a resistência.','A potência cúbica incluiria outro fator de velocidade.']])
  fluid('potencia',(a,b,c)=>[
    `Em regime permanente, a resistência é ${a*20} kN a ${b} m/s. A eficiência propulsiva global, da potência no eixo para a útil, é ${50+2*c}%. Qual a potência necessária no eixo? Três casas.`,' kW',
    [20*a*b*100/(50+2*c),20*a*b,20*a*b*(50+2*c)/100,20*a*b/(50+2*c)],`Potência efetiva é R × V. Para obter a potência de entrada, divida pela eficiência decimal.\n${f(20*a*b)} ÷ (${f(50+2*c)} ÷ 100)`,
    ['Essa é a potência útil.','As perdas exigem mais potência no eixo.','Faltou dividir o percentual por cem.']])
  fluid('froude',(a,b,c)=>[
    `Um modelo de ${b} m representa um casco de ${a*a*b} m. Para igualdade de Froude, se o modelo faz ${f(c/10)} m/s, que velocidade corresponde ao navio?`,' m/s',
    [a*c/10,a*a*c/10,c/(10*a),c/10],`V/√(gL) constante. A razão linear é ${a*a} e a de velocidades é ${a}.\n${f(a)} × ${f(c)} ÷ 10`,['Usou a escala linear sem raiz.','Inverteu modelo e navio.','Desprezou a mudança de escala.']])
  fluid('wake',(a,b,c)=>[
    `A velocidade de avanço na água é ${a+5} m/s e a fração de esteira nominal é ${b+8}%. Qual a velocidade axial média de chegada ao disco pela definição w = (V − VA)/V?`,' m/s',
    [(a+5)*(92-b)/100,(a+5)*(b+8)/100,(a+5)*(108+b)/100,(a+5)*100/(92-b)],`Isole VA = V(1 − w). A fração de esteira representa uma redução em relação a V.\n${f(a+5)} × (1 − ${f(b+8)} ÷ 100)`,
    ['É a diferença entre as duas velocidades.','Foi somada a redução.','A divisão seria apropriada ao problema inverso.']])
  fluid('reynolds',(a,b,c)=>[
    `Comprimento molhado de referência ${a*10} m. Velocidade ${b} m/s e viscosidade cinemática de ${c} × 10⁻⁷ m²/s. Qual o número de Reynolds em milhões? Três decimais.`,' milhões',
    [100*a*b/c,10*a*b/c,100*a*b*c,a*b/c],`Re = VL/ν. Divida por um milhão após aplicar a potência de dez da viscosidade.\n${f(10*a)} × ${f(b)} ÷ (${f(c)} × 10⁻⁷) ÷ 1.000.000`,err])
  fluid('leme-forca',(a,b,c)=>[
    `No ensaio do leme adote água a 1.000 kg/m³, área ${a} m², velocidade incidente ${b} m/s e coeficiente de sustentação ${f(c/10)}. Qual a força de sustentação pelo modelo quadrático?`,' kN',
    [a*b*b*c/20,a*b*b*c/10,a*b*c/20,a*b*b/2],`Use ½ρV²ACL e divida por mil para obter kN.\n½ × 1.000 × ${f(b)}² × ${f(a)} × ${f(c/10)} ÷ 1.000`,
    ['Omitiu o fator ½.','A velocidade entra ao quadrado.','O coeficiente de sustentação deve ser aplicado.']])
  cases(h,'hidro-teoria',water,'Relacione cada descrição ao fenômeno hidrodinâmico correspondente.',`
Similaridade entre forças de inércia e gravidade na superfície livre|Froude|o parâmetro usa velocidade e raiz do produto da gravidade pelo comprimento
Medida da relação entre efeitos inerciais e viscosos|Reynolds|o comprimento e a velocidade são divididos pela viscosidade cinemática
Bolsas de vapor nas pás com pressão local abaixo da pressão de vapor|cavitação|a mudança de fase ocorre na região de pressão reduzida
Entrada de ar atmosférico no disco do propulsor|ventilação|o gás vem da superfície e não da vaporização da água
Força longitudinal que resulta das tensões tangenciais na superfície molhada|resistência friccional|a viscosidade transmite cisalhamento ao casco
Energia propagada pelo sistema ondulatório gerado pelo casco|resistência de formação de ondas|a superfície livre transporta energia para longe
Diferença entre velocidade do navio e velocidade de avanço no disco, dividida pela primeira|fração de esteira|o casco altera a velocidade de inflow
Diferença entre empuxo e resistência de reboque dividida pelo empuxo em autopropulsão|dedução de empuxo|o propulsor altera as pressões no casco
Componente da força hidrodinâmica perpendicular ao fluxo incidente num perfil|sustentação|o vetor é normal ao escoamento de referência
Parcela da força paralela ao escoamento relativo e que se opõe ao avanço do perfil|arrasto|a projeção é longitudinal ao fluxo
Aumento aparente de inércia por aceleração da água vizinha ao casco|massa adicional|o corpo mobiliza fluido ao acelerar
Razão entre área da pá desenvolvida e área do disco, na definição que usa a superfície expandida|razão de área expandida|a referência é o disco do hélice
Zona junto à superfície sólida com gradiente intenso de velocidades viscosas|camada limite|a velocidade relativa tende a zero na parede
Desprendimento do escoamento junto ao perfil após gradiente adverso intenso|separação|a camada próxima da parede perde quantidade de movimento
Perda acentuada de sustentação após ultrapassar o ângulo crítico do perfil|estol|o escoamento separado reduz a capacidade de sustentação`)
  calc('Águas rasas','squat-model',water,130,(a,b,c)=>[
    `Para o mesmo casco e canal, um ensaio mediu ${a} cm de squat a ${b+4} nós. No intervalo em análise, adote variação com V². Quanto prevê o ensaio a ${b+4+c} nós? Três decimais.`,' cm',
    [a*((b+4+c)/(b+4))**2,a*(b+4+c)/(b+4),a*((b+4)/(b+4+c))**2,a+c],`A constante do modelo local se cancela na razão: multiplique a medida inicial pelo quadrado da razão entre velocidades.\n${f(a)} × (${f(b+4+c)} ÷ ${f(b+4)})²`,
    ['A lei informada é quadrática.','A velocidade maior produz maior imersão dinâmica.','Não se somam centímetros a nós.']])
  const hull=(key,fn)=>calc(['gm-livre','gz','lastro','gg'].includes(key)?'Estabilidade':v,key,ship,155,fn)
  hull('volume',(a,b,c)=>[
    `Casco de ${a*10+60} m entre perpendiculares, boca ${b+10} m e calado uniforme ${c} m. Com coeficiente de bloco de 0,78, qual o volume deslocado?`,' m³',
    [(10*a+60)*(b+10)*c*.78,(10*a+60)*(b+10)*c,(10*a+60)*(b+10)*c/.78,(10*a+60)*(b+10)*.78],`Multiplique o paralelepípedo de referência LBT por CB. Trata-se de volume, não de deslocamento em massa.\n${f(10*a+60)} × ${f(b+10)} × ${f(c)} × 0,78`,err])
  hull('peso',(a,b,c)=>[
    `Ao entrar no porto, deslocamento de ${a*1200+b*100+c*50} t, peso leve de ${a*600} t, consumíveis e lastro somando ${b*100} t. Que massa resta como carga comercial, sem outros pesos a bordo?`,' t',
    [a*600+c*50,a*600+b*100+c*50,a*1200+c*50,b*100+c*50],`O deslocamento inclui casco leve e pesos variáveis. Desconte o peso leve e os demais pesos variáveis para isolar a carga.\n${f(a*1200+b*100+c*50)} − ${f(a*600)} − ${f(b*100)}`,err])
  hull('trim',(a,b,c)=>[
    `O calado de vante é ${f(a/2+2)} m. O de ré é ${f(a/2+2+b/10)} m. O navio embarca carga sem momento de trim, imergindo ${c} cm por igual. Qual o novo calado médio aritmético?`,' m',
    [a/2+2+b/20+c/100,a/2+2+b/20,a/2+2+b/10+c/100,a/2+2+b/20-c/100],`Calcule a média dos dois calados antes do embarque e acrescente a imersão paralela em metros.\n(${f(a/2+2)} + ${f(a/2+2+b/10)}) ÷ 2 + ${f(c)} ÷ 100`,err])
  hull('trim-momento',(a,b,c)=>[
    `Transfere-se ${a*12} t por ${b*4} m longitudinalmente em navio de MCT 1 cm igual a ${c*20} t·m/cm. Sem variação das hidrostáticas, qual a mudança do trim em módulo? Três decimais.`,' cm',
    [2.4*a*b/c,48*a*b,.6*a/c,4.8*a*b/c],`O momento de transferência é peso vezes percurso. Divida-o pelo momento para variar o trim em um centímetro.\n${f(12*a)} × ${f(4*b)} ÷ ${f(20*c)}`,err])
  hull('gg',(a,b,c)=>[
    `Um bloco de ${b*30} t é içado ${c} m verticalmente e preso no convés superior. Deslocamento constante de ${a*1000+5000} t. De quanto sobe G, em centímetros, após a fixação? Três decimais.`,' cm',
    [3*b*c/(a+5),30*b*c/(1000*a+5000),6*b*c/(a+5),100*c],`A translação de G é peso transferido × distância dividido pelo deslocamento. Multiplique por 100 para converter m em cm.\n${f(30*b)} × ${f(c)} ÷ ${f(1000*a+5000)} × 100`,err])
  hull('gm-livre',(a,b,c)=>[
    `Um tanque parcialmente cheio tem momento de superfície livre de ${b*120} t·m. O GM sem correção é ${f(1+a/10)} m e o deslocamento, ${c*2000} t. Qual o GM corrigido? Três casas.`,' m',
    [1+a/10-.06*b/c,1+a/10+.06*b/c,1+a/10,.06*b/c],`O efeito de superfície livre reduz o GM. Subtraia o momento dividido pelo deslocamento.\n${f(1+a/10)} − ${f(120*b)} ÷ ${f(2000*c)}`,err])
  hull('gz',(a,b,c)=>[
    `Deslocamento de ${a*1000} t e braço de endireitamento de ${b*3} cm no ângulo estudado. Qual o momento estático de restituição expresso em tf·m?`,' tf·m',
    [30*a*b,3000*a*b,15*a*b,30*a+b],`Use o peso em toneladas-força e GZ em metros. O seno da inclinação já está incorporado no braço.\n${f(30*a)} × ${f(b)}`,err])
  hull('lastro',(a,b,c)=>[
    `Uma embarcação desloca ${a*1000} t com KG de ${b+4} m. Recebe ${c*50} t de lastro com centro a 1 m da quilha. Sem outras mudanças, qual o KG final? Três casas.`,' m',
    [(20*a*(b+4)+c)/(20*a+c),b+4,(20*a*(b+4)+c)/(20*a),20*a*(b+4)/(20*a+c)],`Some os momentos verticais incluindo o lastro e divida pelo novo deslocamento. O centro final fica entre as duas cotas.\n(${f(20*a)} × ${f(b+4)} + ${f(c)}) ÷ (${f(20*a)} + ${f(c)})`,err])
  hull('agua',(a,b,c)=>[
    `Em água salgada de massa específica 1,025 t/m³, uma embarcação de ${a*b*1025} t passa a água doce de 1 t/m³ sem troca de pesos. Qual o aumento do volume de carena?`,' m³',
    [25*a*b,1000*a*b,1025*a*b,-25*a*b],`O mesmo peso exige maior volume na água menos densa. Calcule Δ/1 − Δ/1,025.\n${f(1025*a*b)} ÷ 1 − ${f(1025*a*b)} ÷ 1,025`,err])
  cases(v,'casco',ship,'No levantamento de bordo, indique a denominação dos três elementos ou medidas.',`
Plano vertical longitudinal que divide o casco em duas metades simétricas|plano diametral|é o plano de referência de bombordo e boreste
Extremidade anterior do navio|proa|fica à vante
Extremidade posterior da embarcação|popa|fica à ré
Viga longitudinal na base do casco à qual se ligam as cavernas no sistema clássico|quilha|integra a espinha dorsal longitudinal
Peça transversal do costado que dá forma à seção do casco|caverna|atua como nervura estrutural
Peça estrutural transversal de apoio do convés|vau|a ligação entre os bordos sustenta o pavimento
Reforço que une elementos em ângulo numa ligação estrutural|borboleta|a chapa local enrijece a ligação
Parte curva entre o costado e o fundo|bojo|é a transição da seção imersa
Maior largura transversal segundo a referência adotada na medição|boca máxima|trata-se de dimensão transversal
Distância vertical da linha d’água ao ponto mais baixo imerso no local observado|calado local|depende do carregamento
Distância medida na seção mestra entre a linha do convés e a linha de carga aplicável|borda-livre atribuída|as marcas de referência determinam a medida de segurança
Volume do casco abaixo da superfície de flutuação|volume de carena|corresponde ao volume de água deslocado
Plano que corta a superfície do casco na linha de contato com a água em repouso|plano de flutuação|separa as partes imersa e emersa na condição de equilíbrio
Centro geométrico do volume imerso|centro de carena|é o ponto de aplicação do empuxo hidrostático
Centroide da área do plano de flutuação|centro de flutuação|é a referência para pequenos movimentos de trim
Diferença entre calados de ré e vante na convenção positiva para popa|compasso|avalia a inclinação longitudinal
Inclinação transversal permanente em águas tranquilas por distribuição assimétrica de pesos|banda|o desequilíbrio transversal altera o aprumo`)
  calc("Águas rasas",'bloqueio',water,131,(a,b,c)=>[
    `Seção transversal útil do casco ${a*32+b} m² e seção molhada do canal de ${(a*32+b)*(c+3)} m². Qual a taxa de bloqueio definida como área do casco sobre área do canal, em porcentagem? Três casas.`,'%',
    [100/(c+3),100-100/(c+3),100/(c+2),100*(c+3)],`Calcule 100 vezes a razão seção imersa do casco / seção total molhada. A seção livre é a diferença entre ambas.\n100 ÷ ${f(c+3)}`,
    ['Calculou a parte desobstruída.','A área de referência é a total e não somente a livre.','A razão está invertida.']])
  calc('Águas rasas','froude-profundidade',water,121,(a,b,c)=>[
    `Em um trecho com ${b+9} m de profundidade e velocidade na água de ${a/2} m/s, determine o número de Froude de profundidade. Use g = 9,81 m/s² e três casas.`,'',
    [a/2/Math.sqrt(9.81*(b+9)),(a/2)**2/(9.81*(b+9)),a/2/(b+9),Math.sqrt(9.81*(b+9))/(a/2)],`Fh = V/√(gh). O comprimento relevante é a profundidade da seção, não o comprimento do casco.\n${f(a/2)} ÷ √(9,81 × ${f(b+9)})`,
    ['O resultado é o quadrado do parâmetro.','V/h tem dimensão de frequência.','É o inverso da grandeza solicitada.']])
}
