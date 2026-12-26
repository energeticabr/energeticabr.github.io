import { format as f } from './banco.js'

// Cenários financeiros em unidades monetárias (u.m.), sem cotações externas.
export function economy(calc,cases){
  const e='Economia marítima',p='Planejamento portuário'
  const ref='VII.7 · Stopford, Economia marítima, 3ª ed., cap. '
  const port='VII.2–4 · PIANC, Harbour Approach Channels · CONAPRA, Planejamento portuário · hipóteses locais'
  const cost=ref+'6 · custos, receitas e caixa'
  calc(e,'tonmilha',ref+'4 · demanda',70,(a,b,c)=>[
    `Um embarcador substitui uma rota de ${a*100} MN por outra de ${(a+c)*100} MN para o mesmo lote de ${b} mil toneladas. Quanto aumenta o trabalho de transporte, em milhões de t·MN?`,' milhões de t·MN',
    [b*c/10,b*(a+c)/10,a*b/10,b*c],`A diferença de percurso é ${100*c} MN. O acréscimo é ${1000*b} t × ${100*c} MN, dividido por um milhão.\n${f(b)} × ${f(100*c)} ÷ 1.000`,
    ['É o trabalho total da nova rota.','É o volume de transporte da rota original.','A conversão da escala introduziu um fator dez.']])
  calc(e,'frete',cost,65,(a,b,c)=>[
    `Um graneleiro embarca ${b} mil t a US$ ${a+12}/t. O contrato desconta US$ ${c}/t de comissão e há US$ ${a} mil de custos fixos da viagem. Qual a contribuição da viagem antes dos demais custos?`,' mil US$',
    [b*(a+12-c)-a,b*(a+12-c),b*(a+12)-a,b*(a+12)],`A comissão incide sobre cada tonelada: ${b} × (${a+12} − ${c}) − ${a}, em milhares de dólares.\n${f(b)} × (${f(a+12)} − ${f(c)}) − ${f(a)}`,
    ['Faltou deduzir os custos fixos.','Faltou deduzir a comissão.','Esse é o frete bruto.']])
  calc(e,'tce',cost,72,(a,b,c)=>[
    `Receita de ${(b+6)*(a+c)} mil e despesas de viagem de ${(b+6)*c} mil. Foram ${b} dias navegando e seis dias nos portos. Qual o TCE diário considerando todo o ciclo, antes de custos operacionais fixos?`,' mil/dia',
    [a,a+c,a*(b+6)/b,a*(b+6)],`TCE = (receita − despesas de viagem) / dias do ciclo = ${a*(b+6)} ÷ ${b+6}.\n(${f((b+6)*(a+c))} − ${f((b+6)*c)}) ÷ (${f(b)} + 6)`,
    ['É a receita diária bruta.','O tempo no porto também ocupa o navio.','Este é o saldo do ciclo inteiro.']])
  calc(e,'bunker',cost,68,(a,b,c)=>[
    `No mar o consumo é ${a+10} t/dia por ${b} dias. No porto é ${c} t/dia por dois dias. A 500 dólares por tonelada, qual a despesa total de combustível em milhares de dólares?`,' mil dólares',
    [((a+10)*b+2*c)/2,(a+10)*b/2,((a+10)*b+c)/2,((a+10)*b+2*c)],`Calcule as toneladas em cada regime e multiplique a soma por 0,5 mil dólares/t.\n(${f(a+10)} × ${f(b)} + 2 × ${f(c)}) ÷ 2`,
    ['Os dois dias no porto também consomem combustível.','Foi contado um único dia no porto.','É o consumo em toneladas, não o custo.']])
  calc(e,'cobertura',ref+'7 · financiamento',60,(a,b,c)=>[
    `Uma empresa dispõe de ${(a+3)*(b+c)} milhões para o serviço da dívida. Vencem ${2*(b+c)} milhões de principal e ${b+c} milhões de juros. Qual a razão de cobertura do serviço da dívida? Arredonde a três decimais.`,' vezes',
    [(a+3)/3,(a+3)/2,a+3,3/(a+3)],`Divida o caixa disponível pela soma de juros e principal vencendo no período.\n${f((a+3)*(b+c))} ÷ (${f(2*(b+c))} + ${f(b+c)})`,
    ['O denominador exclui juros.','O denominador exclui principal.','A relação foi invertida.']])
  calc(e,'viagens',ref+'11 · granéis',55,(a,b,c)=>[
    `Uma usina precisa receber ${a*b+c} mil t. Cada viagem comporta ${b} mil t úteis e a última pode vir incompleta. Quantas viagens, no mínimo?`,' viagens',
    [Math.ceil(a+c/b),Math.ceil(a+c/b)-1,Math.ceil(a+c/b)+1,a*b+c],`Divida ${a*b+c} por ${b} e arredonde para cima, pois a sobra também exige transporte.\n${f(a*b+c)} ÷ ${f(b)}, arredondando para cima`,
    ['Ainda sobra carga.','Uma viagem é desnecessária.','As toneladas foram tomadas como viagens.']])
  calc(e,'frota',ref+'4 · oferta',70,(a,b,c)=>[
    `Em um trimestre o segmento começa com ${100+a*b} navios. Recebe ${a+c} entregas, desmonta ${b} e reativa ${c} já contabilizados na frota total. Quantas unidades físicas há ao fim?`,' navios',
    [100+a*b+a+c-b,100+a*b+a+2*c-b,100+a*b+a+c,100+a*b-b],`Frota física final = inicial + entregas − desmontes. Reativar muda a oferta disponível, não o número de cascos.\n${f(100+a*b)} + ${f(a+c)} − ${f(b)}`,
    ['Contou novamente os reativados.','Não retirou o desmonte.','Omitiu entregas.']])
  calc(e,'previsao',ref+'17 · previsão',60,(a,b,c)=>[
    `Uma rota registrou ${30+a}, ${50+b} e ${65+c} escalas nos últimos três meses, em ordem temporal. A previsão dá metade do peso ao mês recente, 30% ao intermediário e o restante ao mais antigo. Qual o valor projetado?`,' escalas',
    [.2*(30+a)+.3*(50+b)+.5*(65+c),.5*(30+a)+.3*(50+b)+.2*(65+c),(145+a+b+c)/3,65+c],`Aplique 0,20 ao primeiro dado, 0,30 ao segundo e 0,50 ao último. O resultado esperado pode ser fracionário.\n0,2 × ${f(30+a)} + 0,3 × ${f(50+b)} + 0,5 × ${f(65+c)}`,
    ['Inverteu o peso dos extremos.','Usou pesos iguais.','A projeção não é simplesmente o último dado.']])
  calc(e,'risco',ref+'8 · risco e retorno',65,(a,b)=>[
    `Uma rota gera ${a*10} mil líquidos em alta e perde ${b*5} mil em baixa. O cenário de alta tem probabilidade de 60%. Qual o resultado esperado por viagem?`,' mil',
    [6*a-2*b,6*a+2*b,10*a-5*b,4*a-3*b],`Pondere os resultados com seus sinais: 0,6 × lucro − 0,4 × perda.\n0,6 × ${f(10*a)} − 0,4 × ${f(5*b)}`,
    ['A perda entrou como lucro.','As probabilidades foram ignoradas.','Os pesos dos cenários foram trocados.']])
  calc(e,'utilizacao',ref+'4 · produtividade',65,(a,b,c)=>[
    `Em ${a+b+c} dias de calendário, um navio de ${4*b} mil t de capacidade viajou ${a} dias cheio, ${c} dias a meia carga e ficou em lastro nos demais. Qual a utilização média da capacidade no período, ponderada por dias? Arredonde a três decimais.`,'%',
    [100*(a+c/2)/(a+b+c),100*a/(a+b+c),100*(a+c)/(a+b+c),100*(a+c/2)/(a+c)],`Converta dias a meia carga em meio dia equivalente e divida os dias equivalentes pelo período total.\n100 × (${f(a)} + ${f(c)} ÷ 2) ÷ ${f(a+b+c)}`,
    ['Desconsiderou a meia carga.','Contou a meia carga como cheia.','Os dias de lastro também integram o período.']])
  cases(e,'mercados',ref+'3 a 6 e 15','Na mesa de operações, identifique os três negócios na sequência descrita.',`
Contratação de um casco ainda a construir diretamente no estaleiro|construção nova|a encomenda alimenta a carteira do estaleiro
Compra de graneleiro usado para incorporá-lo à frota|segunda mão|a propriedade de um ativo existente muda de mãos
Venda de casco ao reciclador por tonelada leve|demolição|o casco deixa a frota em troca do valor de recuperação
Remuneração total indivisível para transportar o lote contratado|frete global|o contrato fixa a soma da viagem em vez de multiplicar uma taxa pela tonelagem efetiva
Negociação de transporte para embarque imediato pelo preço corrente, sem série de viagens|mercado spot|a demanda é atendida nas condições do momento
Afretador recebe casco sem tripulação e passa a armar o navio|casco nu|a gestão náutica passa ao afretador
O dono mantém tripulação e gestão náutica e cede o emprego comercial por seis meses|afretamento por tempo|a remuneração corre pelo período de utilização
Navio empregado para levar uma partida de minério entre portos determinados, gestão comercial com o armador|afretamento por viagem|contrata-se o transporte daquela partida
Serviço regular com escala divulgada e consolidação em contêineres|linha regular|a capacidade é oferecida em rota e calendário anunciados
Frota disponível diminui por congestionamento sem perda de cascos|redução da oferta efetiva|a espera absorve dias produtivos
Fretes baixos, excedente de tonelagem, lay-up e pressão para sucatear|fundo do ciclo|a capacidade excede a carga disponível
Fretes altos, estaleiros lotados e pouca capacidade livre na fase culminante|pico do ciclo|as encomendas respondem com defasagem
Quantidade de transporte cresce com a distância mesmo sem crescer a massa|demanda em toneladas-milha|a distância integra o trabalho de transporte
Desembolso com a docagem periódica para renovar classe|manutenção periódica|é um gasto associado à parada prevista do ativo
Dispêndio por escala com prático e rebocadores|custo de viagem|o desembolso acompanha os portos efetivamente visitados
Custo recorrente de tripulação permanente mesmo sem carga|custo operacional|manter a guarnição não depende de uma única viagem
Resíduo financeiro ao receber o preço do navio menos a dívida garantida por ele|capital próprio recuperado|liquida-se o passivo garantido antes de apurar o saldo do proprietário
Pacto a termo com liquidação financeira pela diferença de um índice de frete|FFA|a proteção transfere risco de preço sem exigir entrega física do navio
Projeção condicionada a trajetórias alternativas de crescimento do comércio|cenários|cada hipótese descreve uma evolução possível e não uma garantia`)
  calc(p,'faq',port,90,(a,b,c)=>[
    `Uma seção tem profundidade cartografada de ${a+8} m. A maré adiciona ${b*10} cm. Para calado de ${a+6} m, afundamento dinâmico de ${c*5} cm e tolerância vertical de 20 cm, qual a folga residual? Ignore outros efeitos.`,' m',
    [1.8+b/10-c/20,2+b/10-c/20,1.8+b/10+c/20,1.8-b/10-c/20],`Referencie tudo em metros. Profundidade mais maré menos calado, afundamento e tolerância.\n${f(1.8+b/10)} − ${f(c/20)}`,
    ['Esqueceu a tolerância.','O afundamento consome folga.','A maré indicada é positiva.']])
  calc(p,'canal',port,88,(a,b,c)=>[
    `O projeto conceitual adota duas faixas de ${30+a} m, separação de ${b+12} m e afastamentos externos de ${c+7} m em cada margem. Qual a largura da seção sem somar parcelas em duplicidade?`,' m',
    [86+2*a+b+2*c,72+2*a+b,79+2*a+b+c,98+2*a+2*b+2*c],`Some duas faixas, uma separação e duas margens: 2B + S + 2M.\n86 + ${f(2*a)} + ${f(b)} + ${f(2*c)}`,
    ['Faltaram ambas as margens.','Foi incluída uma única margem.','A separação central entra uma vez.']])
  calc(p,'janela',port,82,(a,b,c)=>[
    `A janela ambiental vale por ${a*4+2*b+c} minutos. Reserve ${c} min ao final e ${2*b} min para girar. A 6 nós constantes, que extensão máxima de canal pode ser percorrida no tempo restante?`,' MN',
    [a*.4,(a*4+c)/10,(a*4+2*b)/10,(a*4+2*b+c)/10],`Retire a reserva e a manobra. Uma milha a seis nós requer dez minutos.\n(${f(4*a+2*b+c)} − ${f(c)} − ${f(2*b)}) ÷ 10`,
    ['Consumiu a reserva.','Deixou de descontar o giro.','Usou a janela bruta.']])
  calc(p,'riscoporto',port,78,(a,b,c)=>[
    `A bacia recebe ${a*100} manobras anuais. A simulação estima ${b} incidentes por 10 mil manobras. Admitindo prejuízo médio de ${c} milhões por incidente, qual a perda anual esperada?`,' mil',
    [a*b*c*10,a*b*c*100,a*b*c,a*b*10],`Multiplique as manobras pela frequência unitária e pelo impacto. Converta os milhões para milhares.\n${f(100*a)} × (${f(b)} ÷ 10.000) × ${f(c*1000)}`,
    ['A frequência foi multiplicada por dez.','Falta um fator dez na conversão.','O custo unitário não é fixo em um milhão.']])
  cases(p,'projeto',port,'No estudo de acesso, qual ferramenta ou elemento corresponde a cada situação?',`
Estimativa inicial de dimensões por relações simplificadas|projeto conceitual|serve para comparar soluções preliminares
Refinamento da geometria com condições locais e validação das manobras|projeto detalhado|as hipóteses preliminares são verificadas para o local
Embarcação de referência escolhida para dimensionar determinada restrição|navio de projeto|as dimensões críticas variam com o critério
Ampliação local para inverter a orientação do navio|bacia de evolução|a área deve comportar a envoltória da rotação
Afastamento vertical entre o ponto mais baixo do casco e o fundo no instante considerado|folga sob a quilha|é a reserva vertical disponível
Aumento do calado em movimento por interação hidrodinâmica|squat|o escoamento modifica a imersão e o trim
Série de corridas conduzidas por profissionais no passadiço virtual em tempo real|simulação com operador|permite observar decisões humanas
Varredura rápida de centenas de cenários por controlador automático|simulação acelerada|o modelo executa corridas sem depender do tempo humano
Limite de passagem expresso por faixa horária em função do nível do mar|janela de maré|a disponibilidade depende da variação do nível
Representação do par probabilidade e consequência para ordenar perigos|matriz de risco|as duas dimensões orientam a prioridade
Reposição da profundidade de projeto após assoreamento|dragagem de manutenção|recupera a seção anteriormente estabelecida
Superfície de referência funcional em fundo lamoso com propriedades específicas de navegabilidade|fundo náutico|a superfície física detectada pode não ser o limite operacional
Afastamento lateral em relação ao talude do canal|margem de banco|limita a exposição à interação lateral
Faixa reservada entre duas correntes de tráfego em sentidos opostos|separação de vias|acomoda a interação entre navios que se cruzam`)
}
