// O nível acompanha o raciocínio do modelo, inclusive após variar seus números.
// Referências de formato: PSCPP 2011, q. 1 e 4, e 2012, q. 1 e 4.
export const levels=['Fácil','Média','Difícil']

// Leitura direta, reconhecimento ou uma única relação entre grandezas.
const basic=new Set(`
  peso agua pressao onda escala corrente-nav froude wake reynolds tug-torque
  tug-frota tug-util avanco transf tatico rot parada-tempo vento-braco zigzag
  mare-profundidade mare-estacao bloqueio setor reciproco tonmilha risco previsao
  utilizacao riscoporto cis radio smcp-vhf ripeam-luzes casco tipo-mare balizas
`.trim().split(/\s+/))

// Modelos inversos com correções, restrições simultâneas ou decisões encadeadas.
const advanced=new Set(`
  trim correcao-deriva angvertical leme-forca tug-distrib tug-limit tug-freio
  rot-raio curva-margem parada-reserva energia-cais defensa giro-vento mare-inversa
  rad-relativa squat-model froude-profundidade tce janela retorno-venda
  eta-dois-trechos limite-janela binario-vento radar-cpa afretamento-equilibrio parada-corrente
  tm-processo tm-recursos tm-destino ripeam-acoes trafego fatores projeto fadiga tm-competencia
`.trim().split(/\s+/))

const recall=new Set('n01 n02 n05 l02 b01 m01 m02 m03 m04 m10 t03 h06 p01 p02 v01'.split(' '))
const compound=new Set('b04 n09 n10 t02 t06 h02 h04 h07 u03 u05 e02 e04 e06 v07 v08 v09 v10'.split(' '))

export function difficulty(q){
  if(q.scan) return undefined
  if(q.family) return basic.has(q.family)?'Fácil':advanced.has(q.family)?'Difícil':'Média'
  const code=q.id.replace('pscpp-estudo-','')
  return recall.has(code)?'Fácil':compound.has(code)?'Difícil':'Média'
}
export function difficultyLabel(q){
  if(q.difficulty) return {Fácil:'Baixa',Difícil:'Alta'}[q.difficulty] ?? q.difficulty

  // Estimativa para provas digitalizadas sem nível cadastrado.
  const stem=q.stem ?? ''
  const statements=stem.match(/\b(?:I|II|III|IV|V|VI)\s*[-–.)]/g)?.length ?? 0
  const numbers=stem.replace(/\b(?:19|20)\d{2}\b/g,'').match(/\d+(?:[.,]\d+)?/g)?.length ?? 0
  if(statements>=5 || numbers>=7 || (statements>=3 && numbers>=3)) return 'Muito alta'
  if(statements>=3 || numbers>=3 || /associe|correlacione/i.test(stem)) return 'Alta'
  if(!statements && !numbers && stem.length<150) return 'Baixa'
  return 'Média'
}
