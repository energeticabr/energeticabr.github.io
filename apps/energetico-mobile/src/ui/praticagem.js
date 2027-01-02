import { openMasterSummary } from './mestre-resumo.js'
import { loadingIndicatorMarkup } from './loading-indicator.js'
import { beginLoadingTask } from './loading-task.js'
import { explicarAfirmativas } from './afirmativas.js'
import { showStudyPlan } from './planejamento.js'
import { calculatorButton } from './calculadora.js'
import { chooseQuestion, eligibleQuestions, exposureLog, learner } from './treino-praticagem.js'
import { topicLikelihood, frequencyLabel } from './cadernos-praticagem.js'
import { levels, difficultyLabel } from './pscpp/niveis.js'
import { installQuestionBox } from './duvida-praticagem.js'
import { readingView } from './pscpp/bibliografia.js'
import { archivedBank, expandedBank, displayOptions, subjectIndex, archiveNote, studyNotes, renderPaper, setPaperZoom, resultsNote, officialByTopic } from './cadernos-praticagem.js'
import { parseBZ, choiceLetter, bzMenu } from './caderno-bz.js'
import { lessonProgress, lessonSummary, showLessons } from './praticagem-aulas.js'
import { createHistory, errorGroups, showHistory, reviewData, attemptSummary, attemptDate, dailyPerformance, periodStats } from '../chat/praticagem-history.js'

import { trainingCatalog, promptHash } from './catalogo-treino.js'
import { courseTraining, parsePapers, courseChoices, courseAttempt } from './curso-mestre.js'
import { archivedMasterBank, masterBank, masterChart } from './mestre-amador.js'

const nav = "Miguens · Navegação, a Ciência e a Arte, vol. I · "
const rules = "RIPEAM-72 · Regra "
const stability = "Fonseca · Arte Naval · Estabilidade e flutuabilidade"
const fmt = n => +n.toFixed(2) + ""
const bearing = n => ((n % 360) + 360) % 360
export function resolutionSpeed(q){
  const stem=q.stem || q.prompt
  const length=q.length ?? q.options.reduce((size,[answer])=>size+answer.length,stem.length)
  const complexity=difficultyLabel(q)
  const calculation=q.calculation ?? (/calcule|determine|arredond|estime|quantos?|qual (?:a distância|o valor)/i.test(stem) ||
    (stem.match(/\d+(?:[.,]\d+)?/g) || []).length>=2)
  if(length>650 || complexity==='Alta' || complexity==='Muito alta') return 'Demorada'
  if(length<=300 && !calculation) return 'Rápida'
  return 'Média'
}

export function questions() {
  const bank = []
  function add(topic, prompt, source, options, difficulty='Média') {
    bank.push({topic, prompt, source, options, id:bank.length,difficulty})
  }
  function calculate(difficulty,topic, prompt, source, unit, values, reasons) {
    const answers=values.map(n=>fmt(n).replace(".",",")+unit)
    const [rule,step]=reasons[0].split('\n')
    const result=rule+'\n'+step+' → '+answers[0]+'.'
    add(topic,prompt,source,answers.map((text,i)=>[text,i ? reasons[i] : result]),difficulty)
  }
  for(let i=0;i<100;i++){
    const a = i%10+5, b = Math.floor(i/10)+1
    const t = b*9+6, d = a*b
    const ref = nav+"Navegação estimada"
    calculate("Fácil","Navegação",`Em ${t} minutos a ${a} nós sobre o fundo, que distância se percorre em linha reta? Arredonde a duas casas se necessário.`,ref," MN",
      [a*t/60,a*t/30,a*t/120,a*t], [`Um nó corresponde a uma milha náutica por hora. Multiplique ${a} por ${t}/60.\n${fmt(a).replace(".",",")} × ${fmt(t).replace(".",",")} ÷ 60`,"Dividir por 30 dobra o tempo em horas.","Dividir por 120 reduz o tempo à metade.","Faltou converter minutos em horas."])
    calculate("Média","Navegação",`Restam ${d} MN até o ponto de embarque. A ${a} nós constantes sobre o fundo, quantos minutos faltam?`,ref," min",
      [60*b,30*b,b,60*(b+1)],[`${d} ÷ ${a} = ${b} h. Cada hora tem 60 min.\n${fmt(d).replace(".",",")} ÷ ${fmt(a).replace(".",",")} × 60`,"Cada hora contém dois períodos de 30 min.","Esse valor está em horas.","Isso acrescentaria uma hora ao percurso."])
    const h=11*i%360, r=15+5*b
    calculate("Fácil","Passadiço",`Proa verdadeira ${h}°. Um farol está ${r}° a boreste da proa. Qual a marcação verdadeira?`,nav+"Rumos e marcações","°",
      [h+r,h-r,h+r+180,h+r+90].map(bearing),[`A partir da proa, some ${r}° no sentido horário e reduza ao intervalo de 0° a 359°.\n${fmt(h).replace(".",",")}° + ${fmt(r).replace(".",",")}°`,"Subtrair coloca o farol a bombordo.","É a recíproca da marcação procurada.","A origem é a proa, não o través de boreste."])
    calculate("Média","Passadiço",`A agulha magnética indica ${h}°. Desvio de ${b}° W e declinação de ${a}° E. Qual é a proa verdadeira?`,nav+"Agulhas e correções","°",
      [h-b+a,h+b+a,h-b-a,h-b].map(bearing),[`De agulha para verdadeira, oeste é negativo e leste positivo. Calcule ${h} − ${b} + ${a} e normalize.\n${fmt(h).replace(".",",")}° − ${fmt(b).replace(".",",")}° + ${fmt(a).replace(".",",")}°`,"O desvio oeste foi somado.","A declinação leste foi subtraída.","Só o desvio foi aplicado. Falta a declinação."])
    const c=b/2
    calculate("Média","Correntes",`O navio mantém rumo norte verdadeiro a ${a} nós na água durante ${t} min. Corrente uniforme de ${fmt(c)} nós para leste, sem vento. Qual o afastamento lateral da linha norte-sul inicial em MN? Arredonde a duas casas se necessário.`,ref," MN",
      [c*t/60,c*t/120,c*t/30,c*t],[`Só a corrente tem componente leste. Multiplique ${fmt(c)} por ${t}/60.\n${fmt(c).replace(".",",")} × ${fmt(t).replace(".",",")} ÷ 60`,"Esse deslocamento corresponde à metade do intervalo.","O intervalo em horas foi duplicado.","Faltou converter os minutos em horas."])
    for(const s of [1,-1]){
      calculate("Fácil","Correntes",`Na água, o navio faz ${a} nós. A corrente de ${fmt(c)} nós atua exatamente ${s>0?"a favor":"contra o movimento"}. Qual a velocidade sobre o fundo?`,ref," nós",
        [a+s*c,a-s*c,a,a+s*2*c],[`Some as componentes na mesma direção e subtraia as opostas. Aqui, ${a} ${s>0?"+":"−"} ${fmt(c)}.\n${fmt(a).replace(".",",")} ${s>0?"+":"−"} ${fmt(c).replace(".",",")}`,"O sentido da corrente foi invertido.","Esse é o valor relativo à água.","A contribuição da corrente foi contada duas vezes."])
    }
    const depth=a+3, draft=a-1, tide=b/5, squat=(a-4)/10
    calculate("Média","Águas rasas",`Sondagem de carta ${depth} m, maré +${fmt(tide)} m sobre o NR, calado estático ${draft} m e aumento por squat de ${fmt(squat)} m. Despreze outros efeitos. Qual a folga sob a quilha?`,nav+"Cartas náuticas e marés · PIANC Report 121, profundidade de canais"," m",
      [4+tide-squat,4+tide,4+tide+squat,depth+tide],[`Profundidade disponível menos calado dinâmico = ${depth} + ${fmt(tide)} − ${draft} − ${fmt(squat)}.\n${fmt(depth).replace(".",",")} + ${fmt(tide).replace(".",",")} − ${fmt(draft).replace(".",",")} − ${fmt(squat).replace(".",",")}`,"Esse seria o resultado estático.","O afundamento reduz a folga.","É a profundidade total, ainda sem descontar o navio."])
    calculate("Média","Águas rasas",`Calado ${a} m, folga mínima exigida ${fmt(tide)} m e squat previsto ${fmt(squat)} m. Sem outras margens, que profundidade total mínima se exige?`,"PIANC Report 121 · Harbour Approach Channels – Design Guidelines · Vertical dimensions"," m",
      [a+tide+squat,a+tide,a+tide-squat,a+tide+2*squat],[`A profundidade deve cobrir o calado, o afundamento e a folga. Some ${a}, ${fmt(squat)} e ${fmt(tide)}.\n${fmt(a).replace(".",",")} + ${fmt(tide).replace(".",",")} + ${fmt(squat).replace(".",",")}`,"Falta a parcela dinâmica.","O squat aumenta a profundidade exigida.","O squat já foi incluído uma vez."])
    calculate("Fácil","Estabilidade",`KM = ${a+2} m e KG = ${a+2-c} m. Sem superfícies livres, qual a altura metacêntrica inicial?`,stability," m",
      [c,2*(a+2)-c,-c,a+2],[`G e M estão referidos à quilha. GM = KM − KG = ${a+2} − ${a+2-c}.\n${fmt(a+2).replace(".",",")} − ${fmt(a+2-c).replace(".",",")}`,"Somar as cotas não mede a distância entre elas.","A ordem foi invertida. M está acima de G.","Isso mede de K até M."])
    calculate("Fácil","Estabilidade",`Embarque simétrico de ${a*b*2} t com TPC constante de ${a} t/cm, sem alteração de trim. Quanto aumenta o calado médio?`,stability," cm",
      [2*b,b,20*b,2*b/100],[`Cada centímetro exige ${a} t. Divida ${a*b*2} por ${a}.\n${fmt(a*b*2).replace(".",",")} ÷ ${fmt(a).replace(".",",")}`,"O TPC já considera a flutuação inteira. Não divida o peso entre bordos.","O resultado da divisão já está em centímetros. Multiplicar por dez dá milímetros.","Esse número representa a variação em metros."])
    const range=a+b/10, closing=2*b+2
    calculate("Média","Radar",`Eco a ${fmt(range)} MN, marcação constante e aproximação radial uniforme de ${closing} nós. Em quantos minutos a distância projetada zera? Arredonde a duas casas quando necessário.`,nav+"Plotagem radar · movimento relativo"," min",
      [range*60/closing,range*30/closing,range/closing,range*120/closing],[`Divida ${fmt(range)} MN por ${closing} nós e multiplique por 60 para obter minutos.\n${fmt(range).replace(".",",")} × 60 ÷ ${fmt(closing).replace(".",",")}`,"Usou meia hora por unidade de tempo.","O quociente direto está em horas.","O tempo de aproximação foi duplicado."])
    calculate("Média","Radar",`Em ${b+2} min, um eco passa de ${a+2} MN para ${fmt(a+2-(b+2)*a/60)} MN. Qual a taxa média de redução da distância em nós? Use o inteiro mais próximo.`,nav+"Radar · distâncias sucessivas"," nós",
      [a,2*a,a+3,a-2],[`Subtraia a distância final da inicial e multiplique por 60/${b+2}. A precisão das leituras pede arredondamento.\nAproximadamente (${fmt(a+2).replace(".",",")} − ${fmt(a+2-(b+2)*a/60).replace(".",",")}) × 60 ÷ ${fmt(b+2).replace(".",",")}`,"O dobro da taxa exigiria o dobro da redução observada.","Essa taxa prevê uma redução maior que a medida.","Essa taxa prevê uma redução menor que a observada."])
    const force=10*a, arm=b+2
    calculate("Fácil","Rebocadores",`Um rebocador aplica ${force} kN perpendicularmente ao eixo longitudinal, ${arm} m a vante do pivô no eixo. Qual o módulo do momento de guinada?`,"Hensen · Tug Use in Port · Tug assistance • momento de força"," kN·m",
      [force*arm,force*arm/2,force*arm*2,force/arm],[`O braço perpendicular já vale ${arm} m. Multiplique-o pela força de ${force} kN.\n${fmt(force).replace(".",",")} × ${fmt(arm).replace(".",",")}`,"Não há motivo para reduzir o braço à metade.","Foi aplicado o equivalente a duas forças iguais.","Dividir pelo braço produz kN/m."])
    calculate("Média","Rebocadores",`Para equilibrar um momento de ${force*arm} kN·m com uma única força transversal de sentido adequado, a ${arm} m do pivô, qual a força necessária?`,"Hensen · Tug Use in Port · Equilíbrio de momentos"," kN",
      [force,force*2,force/2,force*arm],[`F = momento ÷ braço = ${force*arm} ÷ ${arm}.\n${fmt(force*arm).replace(".",",")} ÷ ${fmt(arm).replace(".",",")}`,"Produziria o dobro do momento.","Compensaria só metade do momento.","A magnitude do momento ainda precisa ser dividida pelo braço."])
    const speed=a+3, length=100+10*b
    calculate("Fácil","Manobra",`Em uma prova de giro, o diâmetro tático mediu ${speed*length/4} m. Se L = ${length} m, quantos comprimentos L representa essa medida?`,"IMO MSC.137(76) · §§ 4 e 5 · Turning ability"," L",
      [speed/4,speed/8,speed/2,speed],[`Divida o diâmetro tático medido por L, ou seja, ${speed*length/4} ÷ ${length}.\n${fmt(speed*length/4).replace(".",",")} ÷ ${fmt(length).replace(".",",")}`,"Foi usado o raio no lugar do diâmetro.","O valor fornecido já é o diâmetro.","Usar um quarto do comprimento quadruplica a razão."])
    calculate("Média","Manobra",`Navio de ${length} m com velocidade inicial de ${speed} nós. Na parada em linha reta, admita desaceleração uniforme até zero em ${b+3} min. Qual o percurso em MN, arredondado a duas casas?`,"Miguens · Navegação, a Ciência e a Arte · Cinemática • modelo idealizado"," MN",
      [1,2,0.5,4].map(k=>k*speed*(b+3)/120),[`Use velocidade média de ${speed/2} nós durante ${b+3}/60 h.\n(${fmt(speed).replace(".",",")} ÷ 2) × ${fmt(b+3).replace(".",",")} ÷ 60`,"Essa distância exige velocidade inicial constante.","A média é metade da velocidade inicial. A redução foi aplicada duas vezes.","A média usada excede até a velocidade inicial."])
  }
  concepts(add)
  return bank
}

function concepts(add){
  // Two independent identifications per question. The first choice is the key before shuffling.
  function match(topic, source, cases){
    for(const [i,[first,key,why]] of cases.entries()){
      for(const [j,[second,answer,reason]] of cases.entries()){
        if(j<=i) continue
        const next = (j+1)%cases.length
        const other = cases[next===i ? 1 : next]
        const [,wrong,detail]=other
        add(topic,`Identifique os dois casos, na ordem indicada.\nI · ${first}\nII · ${second}`,source,[
          [key+" / "+answer,"I · "+key+": "+why+".\nII · "+answer+": "+reason+"."],
          [answer+" / "+key,"A ordem está invertida. "+answer+" explica II porque "+reason+". Já em I, "+why+"."],
          [wrong+" / "+answer,"I · "+wrong+" se aplica a outro caso: "+detail+". Aqui cabe "+key+": "+why+".\nII · "+answer+" está correto: "+reason+"."],
          [key+" / "+wrong,"I · "+key+" está correto: "+why+".\nII · "+wrong+" se aplica a outro caso: "+detail+". Aqui cabe "+answer+": "+reason+"."]
        ])
      }
    }
  }
  match("RIPEAM",rules+"26 a 30 · Luzes circulares verticais à noite, de cima para baixo, sem considerar luzes adicionais",[
    ["Dois encarnados, sem branco entre eles","Sem governo","Duas luzes encarnadas sinalizam incapacidade excepcional de manobrar"],
    ["Encarnado, branco e encarnado","Manobra restrita","O branco intermediário distingue restrição pelo trabalho de falta de governo"],
    ["Verde sobre branco","Arrasto","O verde superior distingue o arrasto das demais pescas"],
    ["Encarnado sobre branco","Outra pesca","A pesca sem arrasto usa encarnado acima de branco"],
    ["Três encarnados em linha vertical","Restrita pelo calado","O trio vertical é o sinal facultativo de restrição por calado"],
    ["Branco sobre encarnado","Praticagem em serviço","A ordem branco sobre encarnado identifica a função de praticagem pela Regra 29"],
    ["Dois encarnados no bordo de uma draga em operação","Bordo obstruído","O par encarnado lateral identifica a obstrução na dragagem"],
    ["Dois verdes no bordo de uma draga em operação","Bordo livre","O par verde indica por onde outra embarcação pode passar"],
    ["Três verdes, uma no mastro e duas nas extremidades da verga","Remoção de minas","A disposição triangular verde sinaliza perigo de aproximação a menos de 1000 m"],
    ["Luzes de fundeio mais duas encarnadas verticais, navio de 80 m","Encalhada","O encalhe combina a sinalização de fundeio com o par encarnado"]
  ])
  match("RIPEAM",rules+"34 e 35 · Apito de navio de 120 m • C = curto, L = longo. Manobras à vista, sinais periódicos em visibilidade restrita. Identifique o sinal aplicável.",[
    ["Propulsão mecânica, guinada a boreste à vista","C","Um curto indica mudança para boreste"],
    ["Propulsão mecânica, guinada a bombordo à vista","CC","Dois curtos indicam mudança para bombordo"],
    ["Máquinas dando atrás à vista","CCC","Três curtos indicam operação da propulsão a ré"],
    ["Dúvida sobre a intenção do outro à vista","Pelo menos 5 C rápidos","A dúvida exige uma série rápida de no mínimo cinco curtos"],
    ["Aproximação de curva com visão obstruída","L","A curva pede um longo, também usado periodicamente por navio a motor com seguimento em nevoeiro"],
    ["Navio a motor convencional em viagem, parado sem seguimento em nevoeiro","LL","Sem seguimento dão-se dois longos separados por cerca de dois segundos"],
    ["Veleiro em viagem sob vela apenas, em nevoeiro","LCC","A vela em visibilidade restrita usa um longo seguido de dois curtos"],
    ["Último rebocado tripulado em nevoeiro, sinal de reboque","LCCC","O último rebocado com tripulação acrescenta três curtos ao longo"],
    ["Canal estreito, intenção de ultrapassar pelo boreste do alcançado","LLC","Após dois longos, um curto especifica boreste do alcançado"],
    ["Canal estreito, intenção de ultrapassar pelo bombordo do alcançado","LLCC","Após dois longos, dois curtos especificam bombordo do alcançado"],
    ["Concordância com a ultrapassagem no canal estreito","LCLC","A concordância alterna longo e curto duas vezes"]
  ])
  match("Balizamento","IALA R1001 · Sistema de Balizamento Marítimo, região B • sentido convencional",[
    ["Boia verde cilíndrica","Lateral de bombordo","Na região B o verde cilíndrico delimita bombordo na entrada"],
    ["Boia encarnada cônica","Lateral de boreste","Na região B o encarnado cônico delimita boreste na entrada"],
    ["Dois cones com pontas para cima","Cardinal norte","As duas pontas altas indicam águas seguras ao norte"],
    ["Dois cones com pontas para baixo","Cardinal sul","As duas pontas baixas indicam passagem ao sul"],
    ["Cones unidos pelas bases","Cardinal leste","Pontas afastadas caracterizam leste"],
    ["Cones unidos pelos vértices","Cardinal oeste","Pontas convergentes caracterizam oeste"],
    ["Duas esferas pretas superpostas","Perigo isolado","O par de esferas assinala perigo cercado por águas navegáveis"],
    ["Faixas verticais brancas e encarnadas com esfera encarnada","Águas seguras","Há águas navegáveis em torno do sinal de faixas verticais"],
    ["Boia amarela com X amarelo","Especial","A cruz amarela destaca uma área ou finalidade indicada na carta"],
    ["Faixas verticais azuis e amarelas, luz alternada azul e amarela","Naufrágio de emergência","A alternância azul e amarela destaca um naufrágio recente"],
    ["Verde com faixa horizontal larga encarnada","Canal preferencial a boreste","O sinal modificado de bombordo fica a bombordo de quem escolhe o ramo preferencial"],
    ["Encarnada com faixa horizontal larga verde","Canal preferencial a bombordo","O sinal modificado de boreste fica a boreste de quem segue pelo ramo preferencial"]
  ])
  match("Inglês marítimo","IMO A.918(22) · Standard Marine Communication Phrases · A2/1 e A2/2",[
    ["Midships","Leme a meio","Midships pede o leme no plano longitudinal"],
    ["Steady as she goes","Manter a proa do instante da ordem","A referência é a proa observada quando se dá a ordem"],
    ["Steady","Reduzir a velocidade de guinada o mais rápido possível","Steady visa conter a rotação"],
    ["Hard-a-port","Todo o leme a bombordo","Hard indica o limite e port designa bombordo"],
    ["Starboard ten","Leme dez graus a boreste","Starboard designa boreste e ten define o ângulo"],
    ["Ease to five","Reduzir para cinco graus no mesmo bordo","Ease diminui o ângulo até o valor ordenado"],
    ["Meet her","Contrariar a guinada","Usa-se o leme para verificar o movimento de rotação"],
    ["Dead slow ahead","Muito devagar adiante","Dead slow é o menor regime de marcha e ahead indica avante"],
    ["Full astern","Toda força atrás","Astern indica propulsão a ré e full indica o regime pleno"],
    ["Stop engines","Parar máquinas","A ordem se refere à propulsão, mesmo com seguimento residual"],
    ["Half ahead","Meia força adiante","Half indica o regime de meia força avante"],
    ["Slow astern","Devagar atrás","Slow indica regime devagar e astern indica ré"]
  ])
  match("RIPEAM","RIPEAM-72 · Regras 5 a 19 • identifique a regra que trata diretamente de cada situação",[
    ["Observação visual e auditiva permanente","5 · Vigilância","A regra 5 exige vigilância com os meios disponíveis apropriados"],
    ["Escolha de velocidade considerando visibilidade e tráfego","6 · Velocidade segura","A regra 6 trata dos fatores que permitem manobra eficaz e parada adequada"],
    ["Marcação praticamente constante de alvo que se aproxima","7 · Risco de colisão","A regra 7 usa a evolução da marcação na avaliação do risco"],
    ["Verificação do resultado da ação evasiva até passar safo","8 · Manobra anticolisão","A regra 8 exige acompanhar a eficácia da ação"],
    ["Manter-se próximo do limite exterior de boreste quando seguro e possível em passagem estreita","9 · Canais estreitos","A regra 9 disciplina a posição no canal"],
    ["Cruzar uma via de tráfego com proa tão perpendicular ao fluxo quanto possível","10 · Separação de tráfego","A regra 10 trata da travessia de uma via de um esquema de separação"],
    ["Dois veleiros à vista com vento por bordos diferentes e risco de colisão","12 · Vela","A regra 12 atribui a manobra ao que recebe vento por bombordo nesse caso"],
    ["Aproximação pelo setor de popa além de 22,5° para ré do través, à vista","13 · Ultrapassagem","A regra 13 mantém a obrigação do alcançador até ficar safo"],
    ["Dois navios a motor à vista em rumos opostos com risco de colisão","14 · Roda a roda","A regra 14 prevê que ambos guinem a boreste"],
    ["Dois navios a motor à vista em rumos cruzados com risco de colisão, fora de ultrapassagem","15 · Cruzamento","A regra 15 atribui a manobra a quem vê o outro a boreste"],
    ["Ação antecipada e substancial de quem deve se afastar","16 · Obrigação de manobrar","A regra 16 determina afastamento com antecedência e amplitude"],
    ["Quando pode agir quem inicialmente deve manter rumo e velocidade","17 · Manutenção de rumo","A regra 17 permite ação quando se evidencia a omissão do outro e exige ação quando ele sozinho já não evita a colisão"],
    ["Encontro sem contato visual dentro ou perto de área de visibilidade restrita","19 · Visibilidade restrita","A regra 19 disciplina esse encontro sem avistamento mútuo"]
  ])
}


function shuffle(items){
  const copy = [...items]
  for(let i=copy.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1))
    ;[copy[i],copy[j]]=[copy[j],copy[i]]
  }
  return copy
}

const practiceOwner='bernardonotini@energeticabr.com'
const practiceProfiles = [
  ['AMAEL NOTINI', 'amael-notini', '#b4410c', new URL('./amael.webp', import.meta.url).href],
  ['BERNARDO NOTINI', practiceOwner, '#55349b', new URL('./bernardo.webp', import.meta.url).href]
]
function visualUser(owner, visual){
  return visual ? owner+':visual:'+visual : owner
}

function visualRegistry(owner,remote){
  return storedHistory('visuais:'+owner,remote)
}

function visualState(registry){
  const rows=registry.rows()
  const visuals=rows.filter(row=>row.Questao==='visual')
  const removed=new Set(rows.filter(row=>row.Questao==='delete').map(row=>row.Enunciado))
  const resets=new Map(rows.filter(row=>row.Questao==='reset').map(row=>[row.Enunciado,Date.parse(row.Instante)]))
  const choices=[{Title:'',Dia:visuals[0]?.Enunciado},...visuals].reverse()
    .filter(row=>!removed.has(row.Title || 'original'))
  return {choices,total:Number(visuals.at(-1)?.Resposta),resets}
}

function storedHistory(user,remote,resetTime=0){
  let storage
  try { storage=localStorage } catch {}
  return createHistory(user,remote,storage,()=>{},resetTime)
}

export function choosePracticeProfile(select, master=false, remote=null) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', master ? 'Perfil de Mestre Amador' : 'Perfil de Praticagem')
  dialog.style.cssText = 'width:min(95vw,540px);max-width:calc(100vw - 16px);box-sizing:border-box;border:none;border-radius:22px;padding:24px clamp(12px,4vw,22px);color:#084e60;background:white;font:18px system-ui;text-align:center'
  dialog.innerHTML = '<strong>Quem vai estudar?</strong>'
  for (const [name, id, color, src] of practiceProfiles) {
    const button = document.createElement('button')
    button.type = 'button'
    button.style.cssText = `display:flex;align-items:center;gap:10px;width:100%;margin-top:24px;
      padding:8px 12px;border:none;border-radius:15px;background:${color};color:white;
      font:inherit;font-size:clamp(15px,4.4vw,21px);font-weight:750;text-align:left;cursor:pointer`
    const avatar = document.createElement('img')
    avatar.alt = ''
    avatar.src = src
    avatar.style.cssText = 'width:clamp(96px,34vw,180px);height:clamp(96px,min(36vw,19vh),180px);object-fit:contain;flex:none'
    button.append(avatar, name)
    button.onclick = async () => {
      if (!dialog.open || dialog.inert) return
      function open(visual='',resetTime=0){
        if (!dialog.open) return
        dialog.close()
        select(id, name, visual, resetTime)
      }
      if (!remote) return open()
      dialog.inert=true
      const label=document.createElement('p')
      label.textContent='Carregando visuais…'
      dialog.prepend(label)
      const owner=(master?'mestre:':'')+id
      const registry=visualRegistry(owner,remote)
      await registry.sync()
      dialog.inert=false
      if (!dialog.open) return
      const {choices,total,resets}=visualState(registry)
      if (choices.length===1) return open(choices[0].Title,resets.get(choices[0].Title || 'original'))
      label.textContent='Qual visual de '+name+' deseja abrir?'
      dialog.replaceChildren(label,cancel)

      for (const {Title,Dia,Instante} of choices){
        const option=document.createElement('button')
        option.style.cssText='display:block;width:100%;padding:16px 8px;margin:8px 0;border:0;border-radius:12px;background:'+color+';color:white;font:inherit;font-weight:bold;cursor:pointer'
        const date=Dia.split('-').reverse().join('/')
        option.textContent=date+' (…)'
        const resetTime=resets.get(Title || 'original')
        option.onclick=()=>open(Title,resetTime)
        const line=document.createElement('div')
        line.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) 44px 44px;align-items:center;gap:6px'
        option.style.margin='0'
        line.style.margin='10px 0'
        line.append(option)
        dialog.insertBefore(line,cancel)
        const history=storedHistory(visualUser(owner,Title),remote,resetTime)
        for(const [action,icon,verb] of [['reset','↻','reiniciar'],['delete','×','excluir']]){
          const control=document.createElement('button')
          control.type='button'
          control.dataset.visualAction=action
          control.textContent=icon
          control.style.cssText='height:46px;border:0;border-radius:12px;font:28px system-ui;cursor:pointer;'+
            (action==='reset'?'background:#e4f3f5;color:#085e70':'background:#ffecec;color:#ad2935')
          control.onclick=()=>{
            const popup=document.createElement('dialog')
            popup.style.cssText=dialog.style.cssText
            popup.innerHTML='<strong></strong><p></p><button>Sim</button><button>Não</button>'
            popup.querySelector('strong').textContent='Deseja '+verb+' o visual em questão?'
            const message=popup.querySelector('p')
            message.textContent=name+' · '+option.textContent
            const [yes,no]=popup.querySelectorAll('button')
            for(const btn of [yes,no]) btn.style.cssText='border:0;border-radius:12px;padding:12px 24px;margin:5px;font:inherit;cursor:pointer;background:#edf3f4;color:inherit'
            yes.style.background=action==='reset'?color:'#ad2935'
            yes.style.color='white'
            no.onclick=()=>popup.close()
            popup.onclose=()=>popup.remove()
            popup.oncancel=e=>{if(yes.disabled)e.preventDefault()}
            yes.onclick=async()=>{
              if(yes.disabled)return
              yes.disabled=no.disabled=true
              let changedAt
              try{
                changedAt=await registry.changeVisual(action,Title)
              }catch{
                message.textContent='Falha ao '+verb+' o visual. Tente novamente.'
                yes.disabled=no.disabled=false
                return
              }
              popup.close()
              if(action==='reset') return open(Title,changedAt)
              line.remove()
            }
            dialog.append(popup)
            popup.showModal()
            no.focus()
          }
          line.append(control)
        }
        function display(){
          const rows=history.rows()
          const {count,percent}=periodStats(rows,'all')
          const progress=total ? (100*count/total).toLocaleString('pt-BR',{maximumFractionDigits:1}) : '0'
          const created=(!Title && rows[0] ? rows[0].Dia.split('-').reverse().join('/') : date)
          const time=Instante ? ' '+new Date(Instante).toLocaleTimeString('pt-BR') : ''
          option.textContent=created+time+' ('+progress+'% / '+percent+'%)'
          for(const control of line.querySelectorAll('[data-visual-action]')){
            const verb=control.dataset.visualAction==='reset'?'Reiniciar':'Excluir'
            control.setAttribute('aria-label',verb+' visual '+option.textContent)
          }
        }
        display()
        void history.sync().then(display)
      }
    }
    dialog.append(button)
  }
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Voltar'
  cancel.style.cssText = 'margin-top:12px;padding:12px;border:none;background:white;color:inherit;font:inherit;cursor:pointer'
  cancel.onclick = () => dialog.close()
  dialog.append(cancel)
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}

// Temas por número de questão nos três simulados eNauti de Mestre Amador.
// Só o índice temático é público. Os cadernos continuam restritos ao aluno.
const masterTopics=[
  'Carta náutica','Navegação','Correntes','Radar','RIPEAM','Balizamento',
  'Rumos e marcações','Marés','Estabilidade','Navegação estimada','Publicações náuticas',
  'GPS e instrumentos','Comunicações, AIS e EPIRB','Meteorologia','Sobrevivência no mar','Governo e manobra'
]
const masterPapers=[
  [0,0,0,0,5,5,5,0,13,13,10,0,10,11,4,3,4,4,14,4,12,6,1,10,12,14,14,11,12,12,10,7,1,1,8,8,8,11,5,7,5,6],
  [0,0,0,0,6,8,8,6,1,10,10,3,12,11,3,3,13,13,13,2,5,5,5,11,4,4,4,12,12,12,14,1,14,9,10,0,6,0,6,10],
  [0,0,0,0,5,5,13,13,10,4,14,0,0,0,6,6,9,6,1,6,1,11,0,3,3,3,3,10,10,10,1,4,4,4,11,11,8,8,8,6]
].map(row=>row.map(index=>masterTopics[index]))

// Números originais após conferir enunciados, alternativas e variações de redação.
// O índice completo acima continua sendo a referência da frequência nas provas.
const uniquePaperNumbers=[
  new Set([12,15,39]),
  new Set([1,5,7,13,17,37,38,39]),
  new Set([7,8,13,14,16,23,28,30,35,36,38])
]
const promptKey=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'')

function masterChance(q){
  const topic=q.topic
  const counts=masterPapers.map(items=>items.filter(item=>item===topic).length)
  const count=counts.filter(Boolean).length
  const total=counts.length
  return {topic,counts,count,total,label:frequencyLabel(count,total)}
}

export function openQuiz({user='local', profileName='', visual='', resetTime=0, reopen=null, remote=null, ask=null, master=false, courseFile=remote?.course}={}){
  const trainingProfile=practiceProfiles.some(([,id])=>id===user)
  const privateTraining=trainingProfile && (remote?.practiceBooks || (master && courseFile?.questions))
  let waitingHistory=Boolean(privateTraining && remote)
  let trainingState=privateTraining ? 'loading' : 'off'
  const profileId=user
  if(master) user='mestre:'+user
  const owner=user
  user=visualUser(owner,visual)
  const {items:bank,exams}=master ? {items:masterBank(),exams:[]} : expandedBank()
  const initialSize=bank.length
  const {groups,unknown}=subjectIndex(bank,exams)
  const occurrences=officialByTopic(exams)
  const likelihood=topicLikelihood(exams)
  const host=document.createElement("div")
  document.body.append(host)
  const root=host.attachShadow({mode:"open"})
  root.innerHTML=`<style>
  dialog{background:#f3f7fb;color:#102e49;font:16px/1.42 system-ui;border:none;padding:0;width:100%;max-width:650px;height:100dvh;max-height:100%;overscroll-behavior:contain}
  .loadingVeil{position:fixed;inset:0;z-index:100;background:#13232855;display:grid;place-items:center;pointer-events:none}
  .app-loading{display:grid;justify-items:center;gap:12px;width:min(82vw,390px);box-sizing:border-box;padding:20px;background:#fffffff5;color:#07566b;border:1px solid #bdd1da;border-radius:22px;font-weight:750;text-align:center;box-shadow:0 12px 36px #08294726}
  .app-loading__anchor{font-size:48px}
  .app-loading__progress-row{display:flex;align-items:center;gap:12px}
  .app-loading__percentage{border:1px solid;border-radius:10px;padding:4px 12px;background:#e7f3f6;font-variant-numeric:tabular-nums}
  .app-loading__spinner{width:21px;height:21px;border:3px solid #c7e1ea;border-top-color:#07566b;border-right-color:#efc347;border-radius:50%;animation:spin 1s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  @media(prefers-reduced-motion:reduce){.app-loading__spinner{animation:none}}
  dialog::backdrop{background:#071e35bb}
  dialog.newVisual{
    position:fixed;inset:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);
    margin:auto;box-sizing:border-box;width:min(340px,100% - 32px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));
    height:fit-content;max-height:calc(100dvh - 32px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));overflow:auto;
    padding:20px;border-radius:16px;background:white;color:#082947;text-align:center;overflow-wrap:anywhere
  }
  .newVisual button{text-align:center}
  .newVisual button:first-of-type{background:#076978;color:white}
  .newVisual button:last-child{margin-bottom:0}
  dialog[aria-label="Praticagem"],dialog[aria-label="Mestre Amador"]{margin:0 auto;inset:0;overflow:auto}
  header{position:sticky;top:0;z-index:2;display:flex;gap:6px;align-items:center;justify-content:space-between;background:#082947;color:white;padding:calc(env(safe-area-inset-top) + 14px) 18px 14px}
  main{padding:18px 16px calc(30px + env(safe-area-inset-bottom))}
  button{font:inherit;font-weight:650;cursor:pointer;border:0;border-radius:15px;padding:14px;text-align:left;background:white;color:inherit;box-shadow:0 3px 0 #d8e3ec;width:100%;margin-bottom:10px}
  @supports (-webkit-touch-callout:none){
    @media (orientation:portrait){
      header{padding-top:calc(max(44px,env(safe-area-inset-top,0px)) + 8px)}
    }
  }
  header [data-home]{display:grid;place-items:center;min-width:46px}
  header button{width:auto;min-height:44px;padding:7px 11px;background:#204661;box-shadow:none;margin:0;white-space:nowrap}
  header b{display:flex;align-items:center;gap:7px;text-align:center;line-height:1.15}
  header b span{font-size:20px;color:#97b4c8}
  [aria-live]{scroll-margin-top:calc(env(safe-area-inset-top) + 82px)}
  @media(max-width:380px){
    header{padding-inline:10px;font-size:15px}
    header b span{display:none}
    header button{padding-inline:9px}
  }
  .quota{display:flex;gap:12px;justify-content:space-between;border-bottom:1px solid #e1e9ed;padding:8px 0;font-size:14px}
  .quota b{white-space:nowrap}
  .program{display:flex;gap:7px;flex-wrap:wrap;margin:9px 0}
  .program a{display:block;overflow-wrap:anywhere;padding:10px;background:#e7f1fc;text-decoration:none;font-size:14px;border-radius:10px}
  .questionHeading{display:flex;flex-wrap:wrap;gap:9px;align-items:start}
  .questionHeading>div:first-child{flex:1 1 190px;min-width:0;overflow-wrap:anywhere}
  .questionHeading small{margin:0;overflow-wrap:anywhere}
  .questionHeading .origin{margin-top:5px}
  .questionRatings{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));flex:1 1 240px;min-width:0;gap:5px}
  .chance{display:grid;justify-items:center;align-content:center;gap:1px;min-height:46px;width:auto;padding:5px 11px;margin:0;border-radius:14px;box-shadow:none;font-size:12px;font-weight:600;line-height:1.2;background:#ffd9d9;color:#8b1a20}
  .difficulty{background:#dceef8;color:#123956}
  .chance b{font-size:16px;font-weight:800}
  .chance[data-chance="Baixa"]{background:#c6f2dc;color:#06553a}
  .chance[data-chance="Média"]{background:#ffdf77;color:#573900}
  .origin{display:block;margin-top:12px;color:#076978;font-size:15px;line-height:1.35}
  h1{font-size:25px;margin:8px 0 16px;line-height:1.25;white-space:pre-line}
  .questionPrompt{font-size:17px;font-weight:500;line-height:1.4}
  .themeTitle{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0 16px}
  .historyStatus select,.themeTitle select{font:inherit;font-weight:700;color:#082947;background:white;padding:10px;border:1px solid #bfd2df;border-radius:12px;min-width:0}
  .studyStats{display:grid;grid-template-columns:1.65fr 1fr 1fr;gap:5px;margin:10px 0 16px;text-align:center}
  .studyStats div{background:white;border-radius:12px;padding:10px 2px;box-shadow:0 3px 0 #d8e3ea;font-size:clamp(10px,3vw,13px);font-weight:800}
  .studyStats strong{display:block;font-size:clamp(16px,4.6vw,22px);margin:4px 0;color:#082947}
  .studyStats span{color:#087064}
  .studyStats b{color:#ab361f}
  .quizNav{display:flex;align-items:stretch;gap:8px;margin:12px 0;padding:0;flex-wrap:wrap}
  .quizNav button{display:flex;align-items:center;justify-content:center;gap:7px;margin:0;min-height:46px;padding:10px 8px;background:#e0edf6;color:#124568;box-shadow:0 2px 0 #c5d9e7;font-size:16px;line-height:1.25;flex:1 auto;width:auto}
  .quizNav [data-calc]{flex:0 0 44px;background:#096d79;color:white}
  .quizNav [data-skip]{flex:1.3 1 0;min-width:0;padding:4px}
  .answers section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:16px}
  .answers section p,.answers section small{grid-column:1/-1;text-align:left;white-space:pre-line}
  .answers section button{margin:0;text-align:center;min-width:0;padding:12px 6px}
  .quizNav [data-previous],.quizNav [data-next]{flex:1 1 0;min-width:0;padding:4px}
  .quizNav [data-next]{background:#096d79;color:white}
  @media(max-width:350px){.quizNav [data-next],.quizNav [data-previous]{font-size:13px;padding:2px}}
  @media(max-width:399px){.quizNav{gap:5px}.quizNav button{font-size:14px;gap:3px}.quizNav [data-menu]{flex-basis:42px}}
  .quizNav [data-menu]{flex:0 0 48px;background:#082947;color:white}
  .quizNav [data-previous]{background:white}
  .quizNav [data-previous] span{font-size:25px;line-height:1}
  .quizNav button:focus-visible{outline:3px solid #117797;outline-offset:2px}
  .themeTitle select{width:auto}
  .themeTitle [data-reset-visual]{margin-left:auto;font-size:28px}
  [data-reset-visual],[data-new-visual],[data-performance]{width:48px;flex:none;height:46px;padding:0;margin:0;display:grid;place-items:center;background:#082947;color:white;box-shadow:0 3px 0 #bfd2df}
  .resultCard{background:white;border-radius:17px;padding:16px;margin-bottom:14px;box-shadow:0 2px 0 #d8e3ec}
  .resultCard h2{font-size:18px;margin:0 0 9px}
  .resultCard.overall{background:#082947;color:white}
  .resultCard.overall h2{font-size:21px}
  .splitBar{display:flex;overflow:hidden;height:18px;border-radius:12px;background:#dde6ec}
  .dailyTrack{position:relative;margin-top:6px;background:#e0e9ef;border-radius:12px}
  .dailyTrack::after{content:"";position:absolute;left:var(--average);top:-3px;bottom:-3px;border-left:2px dashed #092946;transform:translateX(-1px)}
  .dailyAverage{display:flex;align-items:center;gap:8px}
  .dailyAverage::before{content:"";width:30px;border-top:2px dashed #092946}
  .dailyRow{margin-top:18px}
  .dailyRow .breakdown{margin-top:5px}
  .overall .splitBar{height:26px;margin-top:14px}
  .splitBar i{background:#159563}
  .splitBar i+i{background:#dc4946}
  .breakdown{display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-top:9px;font-size:14px;font-variant-numeric:tabular-nums}
  .breakdown b{color:#116243}
  .breakdown b+b{color:#a62c29}
  .overall .breakdown b{color:#82edbe}
  .overall .breakdown b+b{color:#ffaaa7}
  .filters summary{padding:4px;color:#0b6474;font-size:18px}
  .masterSummary{display:flex;justify-content:space-between;align-items:center;color:#0b6474;font-size:18px;font-weight:800}
  .filters fieldset{min-width:0;margin:14px 0 0;padding:10px;background:#f3f7fb;border:1px solid #d5e2ed;border-radius:12px}
  .filters .origins{background:white;border:1px solid #bbcddd;margin:0;padding:8px}
  .origins label{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer;font-weight:700}
  .origins input{width:21px;height:21px;flex:none;accent-color:#076978}
  .filters legend{font-weight:800;padding:0 5px}
  .filters small{display:block;margin-bottom:8px}
  .levels{display:flex;gap:6px;flex-wrap:wrap}
  .levels button{flex:1 1 auto;width:auto;min-height:44px;padding:6px 8px;font-size:15px;margin:0;border-radius:12px}
  .levels button[aria-pressed=true]{background:#0b6474;color:white;box-shadow:0 3px 0 #074752}
  section{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .topicCard{display:grid;grid-template-rows:1fr auto;min-width:0;background:var(--tile);border-radius:15px;overflow:hidden}
  .topicCard .topicHeading{text-align:left}
  .topicCard .metrics{display:grid;gap:5px;font-size:12px;text-align:left}
  .topicCard .metric{display:flex;align-items:center;justify-content:space-between;gap:3px;flex-wrap:wrap}
  .topicCard .metric small{display:block;font-size:11px;font-weight:500}
  .topicCard .completion{background:#fff;color:var(--tile);border-radius:20px;padding:3px 7px;font-weight:800;margin-left:auto}
  .topicCard .metrics .accuracy,.topicCard .completion{min-width:46px;box-sizing:border-box;text-align:center}
  @media(max-width:399px){.topicCard button[data-topic]{padding:12px 9px}.topicCard .metrics{font-size:11px}}
  .topicCard .accuracy.red{background:#bd202b}
  .topicCard .accuracy.orange{background:#ff922b;color:#271400}
  .topicCard .accuracy.yellow{background:#ffdf35;color:#241e00}
  .topicCard .accuracy.green{background:#08783e}
  .topicCard .accuracy{color:white;margin-left:auto;white-space:nowrap;background:#0004;border:1px solid #ffffff66;border-radius:20px;padding:2px 6px;font-size:12px;line-height:1.3}
  .topicCard button{min-width:0;overflow-wrap:anywhere;margin:0;background:transparent;color:white;min-height:84px;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-content:space-between;box-shadow:none}
  .topicCard .browse{min-height:44px;display:block;border-radius:0;padding:8px 14px;font-size:14px;background:#0002;border-top:1px solid #ffffff40}
  .topicCard button:focus-visible{outline:3px solid #ffbe50;outline-offset:-4px}
  .topicIndex button small{color:#4c6479;font-size:13px}
  .topicIndex button{overflow-wrap:anywhere}
  .topicIndex .yes small{color:#135642}
  .topicIndex .no small{color:#872239}
  .archive summary{font-size:16px}
  small{display:block;font-size:14px;font-weight:500;margin-top:6px;line-height:1.4}
  [data-missed]:enabled{background:#bd202b;color:white;box-shadow:0 3px #881720}
  .practiceModes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .practiceModes button{padding:12px 3px;font-size:clamp(13px,3.8vw,16px);min-height:46px}
  .topicPicker{padding:8px 10px 12px;min-width:0;margin:5px 0 14px;background:white;border:1px solid #d5e2ed;border-radius:15px}
  .topicPicker label,.subjectHead{display:grid;grid-template-columns:22px minmax(0,1fr) 58px 58px;align-items:center;gap:6px}
  .topicPicker label{min-height:48px;padding:5px 0;cursor:pointer;font-size:15px;line-height:1.25;overflow-wrap:anywhere}
  .topicPicker label+label{border-top:1px solid #e2ebf1}
  .topicPicker label:has(:checked){background:#f0faf8}
  .subjectHead{color:#405a70;font-size:12px;text-align:center;padding:4px 0}
  .subjectHead span:first-child{grid-column:3}
  .subjectLeft,.subjectRate{text-align:center;border-radius:16px;padding:5px 0;font-size:14px;font-weight:800;font-variant-numeric:tabular-nums}
  .subjectLeft{background:#e6effb;color:#214c84}
  .subjectRate{background:#d6f5ed;color:#075c50}
  .topicPicker .emptyStat{background:#eef2f6;color:#526578}
  .topicPicker input{margin:0;width:21px;height:21px;flex:none;accent-color:#076978}
  .go,.chooseTopics{color:#092642;background:#ffbe50;text-align:center;box-shadow:0 3px #d79627}
  .yes{background:#cef6e6;color:#084934}.no{background:#ffe0dc;color:#802e27}
  p{font-weight:700}button:disabled{cursor:default;opacity:1;-webkit-text-fill-color:currentColor}
  .reason{display:block;padding:11px 13px;margin:10px 0 0;border-radius:12px;font-size:15px;line-height:1.44;font-weight:500;overflow-wrap:anywhere;white-space:pre-line}
  .reason b{display:block;margin-bottom:4px;font-size:13px;letter-spacing:.01em}
  .reason.incorrect{background:#ffe0df;color:#8a2027;border-left:4px solid #bd3741}
  .reason.correct{background:#c9f2df;color:#064d37;border-left:4px solid #0e815a}
  .note .reason{margin-bottom:9px}
  @media(max-width:340px){section{grid-template-columns:1fr}}
  details{background:white;padding:12px;border-radius:14px;margin:10px 0}
  details details{background:#f3f7fb;margin:6px 0}
  summary{font-weight:700;cursor:pointer}
  details small{white-space:pre-line;overflow-wrap:anywhere}
  progress{width:100%;accent-color:#076978;height:10px}
  .errorCount{float:right;background:#a51e29;color:white;border-radius:18px;padding:4px 10px;margin-left:8px;font-size:14px}
  .attempt{display:block;box-sizing:border-box;padding:15px 16px;margin:0 0 13px;overflow-wrap:anywhere;border-radius:17px}
  .attempt.yes{box-shadow:inset 4px 0 #167655,0 2px 0 #acdfca}
  .attempt.no{box-shadow:inset 4px 0 #b64235,0 2px 0 #f3bdb6}
  .attempt .stamp{display:block;font-size:13px;font-variant-numeric:tabular-nums}
  .attempt strong{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin:6px 0 10px;line-height:1.32;font-size:17px}
  .marked{display:block;overflow-wrap:anywhere;font-size:14px;font-weight:600;line-height:1.4;margin-top:5px}
  .marked.good{color:#08523b}.marked.wrong{color:#882414}
  .attempt .marked{color:inherit}
  .syncAction{width:auto;font-size:14px;padding:10px 13px;margin-bottom:0}
  .reviewSummary{background:white;padding:12px 14px;border-radius:13px;margin:12px 0}
  .reviewSummary p{margin:0 0 7px;font-size:14px}
  .reviewAnswers button{overflow-wrap:anywhere;-webkit-text-fill-color:currentColor}
  .reviewAnswers small{font-weight:500}
  .reviewAnswers .yes small:first-child,.reviewAnswers .no small:first-child{font-weight:750}
  main > h2,.attempts h2{font-size:19px;margin:20px 0 12px}
  .lessons details,.lessonProgress{border-radius:14px;background:white;padding:12px;margin:10px 0;overflow-wrap:anywhere}
  .lessons details details{border-left:3px solid #bdd5e4;padding:6px 0 6px 9px;border-radius:0}
  .lessons summary{cursor:pointer;font-size:15px;font-weight:700;padding:8px 0}
  .lessons summary small,.lessonProgress small{display:block;font-size:13px;font-weight:500;margin:5px 0}
  .lessons .done>summary small{color:#006d59;font-weight:700}
  select[aria-label=Subtema]{width:100%;padding:12px;margin-bottom:14px;background:white;color:inherit;font:inherit;border:1px solid #bacddd;border-radius:12px}
  .bzNote{border-left:4px solid #00796b;background:white;border-radius:12px;margin:16px 0;padding:14px;line-height:1.55;overflow-wrap:anywhere;white-space:pre-line}
  .bzNote h2{font-size:17px;margin:0 0 8px}
  .questionFigure{display:block;max-width:100%;height:auto;margin:12px auto;border-radius:8px}
  .lessonProgress{background:#e0f3f3;font-size:15px}
  .lessonProgress progress{display:block;width:100%;accent-color:#00786f;margin:7px 0}
  .lessonRow.done>span{color:#006d59;font-weight:700}
  .lessonRow.done>span::before{content:'✓ '}
  .weeklyLessons details.addedLessons{background:#ffdaac;border-left:4px solid #df6700}
  .weeklyLessons .addedLessons .lessonRow{background:#ffdaac;border-color:#df9b54}
  .lessonRow.addedLesson{background:#ffdaac;padding:10px 6px;border-radius:8px}
  .weeklyLessons .lessonRow{grid-template-columns:minmax(0,1fr);gap:4px}
  .weeklyLessons .lessonRow>span small{display:inline;margin-left:10px;font-weight:600}
  .weeklyLessons details>summary small:last-child,.lessonRow>span small{color:#006d67;font-weight:650}
  .weeklyLessons .lessonProgress b{font-size:17px}
  .weeklyLessons .lessonProgress div{font-size:14px}
  .weeklyLessons [data-sync]{display:block}
  .weeklyLessons .lessonDate{margin:4px 0 0}
  .lessonRow>span small{display:block;font-size:13px;line-height:1.4;margin:4px 0}
  .weeklyLessons h3{font-size:16px;margin:18px 0 6px}
  .lessonDate{grid-column:1/-1;display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin:0 0 6px}
  .lessons .lessonDate label{flex:1 1 190px;min-width:0;margin:0}
  .lessonDate input[type=date]{-webkit-appearance:none;appearance:none;max-width:100%;padding-inline:0;margin:0}
  .lessonDate input::-webkit-date-and-time-value{min-width:0;text-align:center}
  .lessonDate button{flex:1 0 auto;width:auto;min-height:44px;text-align:center;margin:0;padding:8px 12px;background:#082947;color:white;border-radius:9px;box-shadow:none}
  .lessonDate button:disabled{opacity:1;background:#e1e9ed;color:#47627a;cursor:default}
  .lessonRow{display:grid;grid-template-columns:minmax(0,1fr) 78px;gap:8px;border-top:1px solid #e1e9ed;align-items:center;padding:10px 0}
  .lessons label{display:block;font-size:13px;font-weight:600;margin:5px 0}
  .lessons input{display:block;box-sizing:border-box;width:100%;max-width:210px;min-width:0;min-height:44px;border:1px solid #9cb8cc;border-radius:9px;background:white;color:#082947;padding:6px;font:16px system-ui}
  .lessons input:invalid{border-color:#b42318}
  [data-sync]{margin:8px 0 14px}
  .readingTotals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-bottom:16px}
  .readingTotals span{padding:12px 1px;text-align:center;background:#ffedca;color:#71420a;border-radius:16px;font-size:clamp(12px,3.4vw,15px);font-weight:700}
  .readingTotals span:nth-child(2){background:#ccf3e3;color:#09573f}
  .readingTotals span:last-child{background:#082947;color:white}
  .readingTotals b{display:block;font-size:28px}
  .readingGroup{background:white;border-radius:16px;margin:12px 0;box-shadow:0 3px 0 #d8e3ec}
  .readingGroup summary{cursor:pointer;padding:16px;font-weight:750;background:#dfedf7;border-radius:16px}
  .readingGroup summary span{display:block;font-size:14px;margin-top:4px;color:#365c78}
  .readingGroup article{padding:16px 13px;border-bottom:1px solid #dfe9ef;overflow-wrap:anywhere}
  .readingGroup article:last-child{border:none;border-radius:0 0 16px 16px}
  .readingDone{background:#edfaf4;box-shadow:inset 4px 0 #197451}
  .readingDone strong:before{content:'✓ ';color:#126747}
  .readingDates{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(145px,100%),1fr));gap:10px;margin-top:12px}
  .readingGroup button{margin:10px 0 4px;background:#082947;color:white;text-align:center;box-shadow:none}
  .readingGroup button:disabled{background:#dfedf7;color:#415d76;cursor:default}
  .readingGroup [role=status]{color:#09573f}
  .readingDates label{font-size:14px;font-weight:650;min-width:0}
  .readingDates input{box-sizing:border-box;display:block;background:white;color:#102e49;border:1px solid #aac2d3;width:100%;min-width:0;min-height:46px;padding:6px;border-radius:10px;font:16px system-ui;margin-top:4px}
  .readingGroup [role=alert],.readingTotals ~ [role=alert]{color:#9a3026;margin:8px 0}
  .readingGroup [hidden]{display:none}
  aside{margin:12px 0 18px}
  aside > details{border-left:5px solid #076978;padding:15px}
  aside details[open] > summary,aside details>small{margin-bottom:14px}
  .paperTools{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:10px 0 14px}
  .paperTools button{padding:6px;min-height:44px;min-width:46px;width:auto;text-align:center;margin:0;font-size:18px;color:#0b3757;border-radius:12px}
  .paperTools button:disabled{background:#e0e8ef;color:#587084}
  .originalPaper{padding:0;margin:0;flex:1;min-width:min(135px,100%)}
  .originalPaper[open]{flex-basis:100%;order:1}
  .originalPaper summary{padding:10px 12px;font-size:16px;line-height:1.5}
  .originalPaper small{padding:0 12px 8px;margin:0}
  .printedStem,.letters button,.note p,.note .reason,.note .reason b{font-size:var(--examSize,19px);line-height:1.53;overflow-wrap:anywhere;white-space:pre-line}
  .printedStem{font-weight:550;user-select:text;-webkit-user-select:text;margin:12px 0 18px}
  .letters button{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:9px;padding:14px 12px;margin-bottom:12px;font-weight:500}
  .letters button b{font-weight:800;color:#075c6d}
  .letters button:disabled b{color:inherit}
  .letters button small{grid-column:1/-1;margin:0}
  .note .reason b{font-weight:700}
  .sheet{overflow:auto;margin:8px 0;border-radius:10px;cursor:zoom-in;background:white;max-height:54dvh;touch-action:pan-x pan-y;direction:ltr;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none}
  .sheet img{display:block;width:100%;height:auto;max-width:none;pointer-events:none}
  .sheet.wide{cursor:zoom-out;overscroll-behavior:contain}
  .sheet:focus-visible{outline:3px solid #3155a5}
  article details p{font-size:16px;font-weight:500;white-space:pre-line;overflow-wrap:anywhere}
  .examTitle{font-size:20px;margin-bottom:6px}
  .note{background:white;border-radius:12px;padding:14px;margin:10px 0}
  .note p{margin:7px 0}
  .note .reason{margin:14px 0;padding:12px}
  nav{display:flex;gap:16px;flex-wrap:wrap;font-size:14px;padding:10px 0}
  a{color:#095b78;font-weight:700}
  aside h2{font-size:18px;margin:18px 0 0}
  .ask{margin:14px 0;background:#e4eff6;color:#103c59;padding:0;box-shadow:none}
  .ask summary{padding:14px;list-style:none;display:flex;align-items:center;gap:8px}
  .ask summary::-webkit-details-marker{display:none}
  .ask summary::before{content:"?";background:#076978;color:#fff;width:24px;text-align:center;border-radius:50%}
  .ask summary::after{content:"+";margin-left:auto;font-size:21px}
  .ask[open] summary::after{content:"−"}
  .ask form{padding:0 13px 14px}
  .ask textarea{box-sizing:border-box;display:block;width:100%;resize:vertical;font:400 16px/1.45 system-ui;color:#102e49;background:#fff;border:1px solid #87aabb;border-radius:10px;padding:12px;scroll-margin:15px}
  .ask footer{display:flex;gap:12px;align-items:center;justify-content:space-between;margin-top:11px}
  .ask footer small{margin:0;font-size:13px}
  .ask footer button{font-size:16px;width:auto;margin:0;padding:11px 17px;flex:none}
  .ask footer button:disabled{background:#ccdce4;color:#495f73;box-shadow:none}
  .ask footer:has(.footerClose){flex-wrap:wrap;justify-content:flex-end;gap:8px}
  .ask footer:has(.footerClose) small{margin-right:auto;flex:1 0 140px}
  .ask footer button.footerClose{background:white;color:#075963;box-shadow:inset 0 0 0 1px #075963}
  @media(max-width:420px){.ask footer:has(.footerClose) small{flex-basis:100%}}
  dialog.reply{position:fixed;inset:0;margin:auto;box-sizing:border-box;height:fit-content;max-height:78dvh;width:min(91%,550px);padding:0;border-radius:21px;background:#fff;color:#092947;box-shadow:0 18px 60px #00162b40;overflow:auto;overscroll-behavior:contain}
  .reply::backdrop{background:#04162c8a}
  .reply > button{position:sticky;top:0;margin:0 0 0 auto;border-radius:12px;width:44px;height:44px;display:grid;place-content:center;background:#fff;color:#325975;font-size:26px;box-shadow:none}
  .reply > button.closeCorrection{z-index:1;width:auto;padding:0 16px;font-size:15px;color:#075963}
  .correction{grid-template-columns:minmax(0,1fr);padding:0 16px 16px;overflow-wrap:anywhere}
  .correction h2{margin:0;font-size:21px}
  .correction .reason.correct{border-right:1px solid #0e815a}
  .correction strong{display:block;margin-bottom:5px;font-size:16px}
  .reply-user{margin:8px 16px 10px auto;width:fit-content;max-width:85%;padding:10px 15px;border-radius:17px 17px 4px 17px;background:#075abb;color:white;white-space:pre-wrap;overflow-wrap:anywhere;font-size:16px;line-height:1.45}
  .ask .resume{width:auto;margin:0 13px 10px;padding:9px 14px;font-size:15px;background:#075abb;color:white}
  .reply-text{white-space:pre-wrap;overflow-wrap:anywhere;font-size:17px;line-height:1.56;font-weight:450;box-sizing:border-box;padding:8px 21px 20px}
  .reply .ask{position:sticky;bottom:0;margin:0;padding-top:14px}
  @media(max-height:520px){.reply .ask{position:static}}
  .reply-loading{padding:0 0 24px}
  .reply-loading .app-loading{width:100%;border:0;box-shadow:none}
  .frequency{display:flex;justify-content:flex-end;margin:4px 0 12px}
  .frequency button{display:flex;gap:10px;align-items:center;width:auto;max-width:100%;margin:0;padding:7px 9px 7px 14px;border-radius:28px;background:#dcebf5;color:#123c5b;font-size:14px;box-shadow:0 2px 0 #c4d8e8}
  .frequency b{display:grid;place-items:center;min-width:32px;height:32px;border-radius:20px;background:#082947;color:white;font-size:17px}
  dialog.past{box-sizing:border-box;position:fixed;inset:0;margin:auto;height:fit-content;max-height:80dvh;width:min(92%,540px);border-radius:22px;overflow:auto}
  .past header{padding:13px 16px;font-size:18px}
  .past article{padding:16px}
  .past h2{font-size:20px;margin:0 0 5px}
  .past article button{font-weight:500;font-size:15px}
  .past strong{display:block;color:#076978;margin-bottom:5px}
  </style><dialog aria-label="${master ? "Mestre Amador" : "Praticagem"}"><header><button data-back><span aria-hidden="true">‹</span> Voltar</button><b><span aria-hidden="true">⚓</span>${master ? "Mestre Amador" : "Rumo Prático"}</b><button data-shortcut>Fechar</button></header><main></main></dialog>`
  const dialog=root.querySelector("dialog")
  const main=root.querySelector("main")
  const back=root.querySelector("[data-back]")
  const shortcut=root.querySelector("[data-shortcut]")
  function loading(label,container=main){
    const veil=document.createElement('div')
    veil.className='loadingVeil'
    veil.innerHTML=loadingIndicatorMarkup(label,{showAnchor:true})
    container.append(veil)
    const task=beginLoadingTask(veil)
    return {task,veil}
  }

  async function withLoading(label,work,container=main){
    const {task,veil}=loading(label,container)
    try{
      return await task.run(work)
    }finally{
      veil.remove()
    }
  }
  const trail=[]
  let current

  function locationState(){
    const sheet=main.querySelector('.sheet.wide')
    return {
      question:view==='quiz' && Boolean(main.querySelector('.quizNav')),
      top:dialog.scrollTop,
      expanded:[...main.querySelectorAll('details')].map(node=>node.open),
      draft:main.querySelector('.ask textarea')?.value,
      zoom:sheet ? [sheet.scrollLeft,sheet.scrollTop,Number(sheet.dataset.zoom)] : null
    }
  }
  function restore(state){
    if(!state) return
    main.querySelectorAll('details').forEach((node,i)=>{node.open=Boolean(state.expanded[i])})
    const field=main.querySelector('.ask textarea')
    if(field && state.draft){
      field.value=state.draft
      field.dispatchEvent(new document.defaultView.Event('input'))
    }
    const sheet=main.querySelector('.sheet')
    if(sheet && state.zoom){
      setPaperZoom(sheet,state.zoom[2])
      const position=()=>{
        sheet.scrollLeft=state.zoom[0]
        sheet.scrollTop=state.zoom[1]
      }
      position()
      sheet.querySelector('img').addEventListener('load',position,{once:true})
    }
    dialog.scrollTop=state.top
  }
  function navigate(render,{resolved=false}={}){
    trail.push({render:current,state:locationState(),resolved})
    current=render
    current()
  }
  function goBack(){
    const previous=trail.pop()
    if(previous?.resolved && main.querySelector('.quizNav')) return home()
    if(!previous) return dialog.close()
    current=previous.render
    current()
    restore(previous.state)
  }
  const homeIcon='<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 11 12 3l10 8M5 9v12h5v-7h4v7h5V9"/></svg>'
  function navigation(previous,menu=false){
    back.lastChild.textContent=previous ? ' Anterior' : ' Voltar'
    back.setAttribute('aria-label',previous?'Voltar à questão anterior':'Voltar')
    if(menu){
      shortcut.setAttribute('data-home','')
      shortcut.setAttribute('aria-label','Menu principal · Temas e histórico')
      shortcut.title='Temas e histórico'
      shortcut.innerHTML=homeIcon
      shortcut.onclick=home
    }else{
      shortcut.removeAttribute('data-home')
      shortcut.removeAttribute('aria-label')
      shortcut.removeAttribute('title')
    }
  }
  back.onclick=goBack
  dialog.oncancel=event=>{
    event.preventDefault()
    goBack()
  }
  if (profileName) {
    const title = root.querySelector('header b')
    title.style.flexDirection = 'column'
    title.style.gap = '3px'
    title.textContent = master ? 'Mestre Amador' : 'Rumo Prático'
    const profile = document.createElement('small')
    profile.style.cssText = 'font-size:11px;color:#bce3f2'
    profile.textContent = profileName
    title.append(profile)
  }
  let previews
  let view='home'
  const score={}
  let storage
  try {storage=localStorage} catch {}
  const sizeKey='nb.praticagem.leitura.prova'
  let examSize=19
  try{
    const saved=Number(storage?.getItem(sizeKey))
    if(saved>=17 && saved<=27) examSize=saved
  }catch{}
  const counts=new Map()
  // O banco já inclui as cotas históricas e a reserva para o programa revisto.
  for(const q of bank) counts.set(q.topic,(counts.get(q.topic)??0)+1)
  const log=exposureLog(storage,user)
  let model

  const questionIndex=new Map(bank.map(q=>[String(q.id),q]))
  // Busque o acervo retirado somente para rever tentativas antigas.
  let archive
  function priorQuestion(row){
    const id=String(row.Questao)
    const current=questionIndex.get(id)
    if(current) return current
    if(master){
      if(!/^(?:\d+$|ma\.)/.test(id)) return
      archive ??= new Map(archivedMasterBank(questions()).map(q=>[String(q.id),q]))
      return archive.get(id)
    }
    if(!/^(?:\d+$|ps27\.)/.test(id)) return current
    if(!archive){
      archive=new Map(archivedBank(questions()).items.map(q=>[String(q.id),q]))
    }
    return archive.get(id)
  }
  let bzBook
  let pendingBook
  function loadBZ(file){
    if(!pendingBook){
      const request=opening || trainingState==='failed' ? readBZ(file)
        : withLoading('Carregando questões…',()=>readBZ(file))
      pendingBook=request.finally(()=>{pendingBook=null})
    }
    return pendingBook
  }
  async function readBZ(file){
    if(!bzBook){
      if(privateTraining && trainingState==='failed'){
        trainingState='loading'
        if(view==='home') home()
      }
      let rows
      try{
        if(file) rows=parseBZ(JSON.parse(await file.text()))
        else if(remote.practiceBooks) rows=await trainingCatalog(remote.practiceBooks,false,groups,bank,updateOpening)
        else rows=parseBZ(await remote.bz())
        if(!dialog.isConnected) return []
        if(rows.some(q=>q.subtopic && !groups.has(q.topic))) throw Error('Tema desconhecido')
      }catch(error){
        if(privateTraining){
          trainingState='failed'
          if(view==='home' && dialog.isConnected) home()
        }
        throw error
      }
      if(privateTraining) trainingState='ready'
      bzBook=rows
      for(const q of rows){
        if(questionIndex.has(q.id)) continue
        questionIndex.set(q.id,q)
        if(!q.subtopic || q.cancelled || q.study) continue
        bank.push(q)
        groups.get(q.topic).items.push(q)
        counts.set(q.topic,(counts.get(q.topic)??0)+1)
        speeds.set(q,resolutionSpeed(q))
      }
      model=null
      if(view==='home' && (privateTraining || rows.some(q=>q.subtopic))) home()
    }
    return bzBook
  }
  const reviewList={
    limit:15,
    lookup:(row,question=priorQuestion(row))=>{
      if(question?.load || question?.open) return null
      if(question?.enauti){
        const review=reviewData(row,courseAttempt(question))
        if(!review) return null
        return {...review,choices:review.choices.map(([letter])=>question.options.find(o=>o[2]===letter))}
      }
      if(!question?.course) return reviewData(row,question)
      const choices=courseChoices(question)
      if(question.series && row.Gabarito===question.series.key &&
         typeof row.Resposta==='string' && row.Resposta.length===row.Gabarito.length &&
         /^[VF]+$/.test(row.Resposta)){
        return {choices,selected:row.Resposta,series:true}
      }
      const selected=choices.findIndex(choice=>choice[2]===row.Resposta)
      if(selected<0 || row.Gabarito!==question.options[0][2]) return null
      return {choices,selected,letters:true}
    },
    subject:row=>priorQuestion(row)?.topic ?? row.Tema,
    open:row=>navigate(()=>reviewAttempt(row))
  }
  let refreshLessons
  const history=createHistory(user,remote,storage,()=>{
    model=null
    for (const row of history.rows()) score[row.Questao]=row.Acertou==='Sim'
    if(view==='home') home()
    else if(view==='lessons' || view==='plan') refreshLessons()
    else if(view==='performance'){
      const saved=locationState()
      performanceView()
      restore(saved)
    }
    else if(view==='history'){
      const saved=locationState()
      showHistory(main,history,home,reviewList,syncHistory)
      restore(saved)
    }
    else {
      const label=main.querySelector('[data-sync]')
      if(label) label.textContent=history.status()
    }
  },resetTime)
  function syncHistory(){
    return withLoading('Sincronizando histórico…',()=>history.sync(),dialog)
  }
  function refresh(){
    if(waitingHistory) return
    void history.sync()
  }
  function resume(){
    if(document.visibilityState==='visible') refresh()
  }
  document.addEventListener('visibilitychange',resume)
  document.defaultView.addEventListener('online',refresh)
  let tutor
  function leaveQuestion(){
    previews?.disconnect()
    pendingPreviews.clear()
    previewTotal=0
    previewTask?.stop()
    previewVeil?.remove()
    tutor?.dispose()
    tutor=null
  }
  dialog.onclose=()=>{
    leaveQuestion()
    document.defaultView.removeEventListener('online',refresh)
    document.removeEventListener('visibilitychange',resume)
    host.remove()
  }
  // A versão antiga guardava só o último resultado sem autor ou horário.
  // Preserve a revisão local sem criar tentativas retroativas.
  if(!master && user==='local'){
    try{Object.assign(score,JSON.parse(localStorage.getItem("nb.praticagem.v1"))||{})}catch{}
  }
  for (const row of history.rows()) score[row.Questao]=row.Acertou==='Sim'
  function performanceView(){
    view='performance'
    navigation(false,true)
    const rows=history.rows()
    const subjects=new Map([...counts.keys()].map(topic=>[topic,{hits:0,total:0}]))
    let hits=0
    for(const row of rows){
      const topic=questionIndex.get(String(row.Questao))?.topic || row.Tema || 'Sem matéria'
      if(!subjects.has(topic)) subjects.set(topic,{hits:0,total:0})
      const result=subjects.get(topic)
      result.total++
      if(row.Acertou==='Sim'){
        hits++
        result.hits++
      }
    }
    main.innerHTML='<h1>Meu desempenho</h1>'
    function chart(title,correct,total,overall=false){
      const card=document.createElement('article')
      card.className=overall?'resultCard overall':'resultCard'
      const heading=document.createElement('h2')
      heading.textContent=title
      card.append(heading)
      main.append(card)
      if(!total){
        card.append('Nenhuma resposta ainda')
        return
      }
      renderBar(card,correct,total,overall)
    }
    function renderBar(card,correct,total,overall,daily){
      const pct=total?Math.round(correct*1000/total):0
      const format=n=>(n/10).toLocaleString('pt-BR')+'%'
      const number=n=>n.toLocaleString('pt-BR')
      if(overall || daily) card.append(number(total)+(total===1?' tentativa':' tentativas'))
      const bar=`<div class="splitBar" aria-hidden="true" style="width:${daily?total/daily.maximum*100:100}%"><i style="width:${total?correct/total*100:0}%"></i><i style="flex:1"></i></div>`
      const track=daily?`<div class="dailyTrack" style="--average:${daily.average/daily.maximum*100}%">${bar}</div>`:bar
      card.insertAdjacentHTML('beforeend',`
        ${track}
        <div class="breakdown">
          <b>✓ ${number(correct)} ${correct===1?'acerto':'acertos'} · ${format(pct)}</b>
          <b>✕ ${number(total-correct)} ${total-correct===1?'erro':'erros'} · ${format(total?1000-pct:0)}</b>
        </div>`)
    }
    chart('Geral',hits,rows.length,true)
    const daily=dailyPerformance(rows)
    const recent=document.createElement('article')
    recent.className='resultCard'
    recent.innerHTML=`<h2>Últimos 5 dias</h2>
      <div class="dailyAverage">Média diária de ${daily.average.toLocaleString('pt-BR')} questões</div>`
    for(const [index,result] of daily.results.entries()){
      const row=document.createElement('div')
      row.className='dailyRow'
      const date=result.day.split('-').reverse().join('/')
      row.innerHTML=`<strong>${index===0?'Hoje · ':''}${date}</strong> · `
      renderBar(row,result.hits,result.total,false,daily)
      recent.append(row)
    }
    main.append(recent)
    if(!master) {
      main.insertAdjacentHTML('beforeend','<h2>Aulas</h2>')
      lessonSummary(main,lessonProgress(history).overall)
    }
    main.insertAdjacentHTML('beforeend','<h2>Por matéria</h2>')
    for(const [topic,result] of subjects) chart(topic,result.hits,result.total)
    const status=document.createElement('small')
    status.textContent=history.status()
    main.append(status)
    dialog.scrollTop=0
  }
  let period='all'
  let level=''
  let relevance=''
  let speed=''
  const speeds=new Map(bank.map(q=>[q,resolutionSpeed(q)]))
  const selectedOrigins=new Set()
  function questionOrigin(q){
    if(q.bz) return q.origin==='BZ' ? 'AUTORAL BZ' : q.origin
    if(!q.scan) return 'AUTORAL CODEX'
    if(/^dpc\d{4}$/.test(q.collection)) return 'PROVA PRÁTICO '+q.collection.slice(3)
    return q.origin.replace(/[()]/g,'').toUpperCase()
  }
  function matchesFilters(q){
    if(selectedOrigins.size && !selectedOrigins.has(questionOrigin(q))) return false
    return (!speed || speeds.get(q)===speed) &&
      (!level || q.difficulty===level) &&
      (!relevance || (master ? masterChance(q) : likelihood(q.topic)).label===relevance)
  }
  let opening, catalogFraction=0
  function updateOpening(fraction){
    catalogFraction=fraction
    const catalog=trainingState==='loading' ? fraction : 1
    opening?.units(Number(!waitingHistory)+catalog,2)
  }
  function home(){
    const saved=view==='home' && current ? locationState() : null
    leaveQuestion()
    trail.length=0
    current=home
    view='home'
    navigation(false)
    shortcut.onclick=()=>dialog.close()
    shortcut.textContent="Fechar"
    if(waitingHistory || trainingState==='loading'){
      if(!opening || !main.querySelector('.loadingVeil')){
        opening?.stop()
        catalogFraction=0
        main.replaceChildren()
        opening=loading('Carregando treino…').task
        opening.prepared()
      }
      updateOpening(catalogFraction)
      return
    }
    if(opening){
      opening.acquired()
      if(trainingState==='failed') opening.stop()
      else opening.complete()
      opening=null
    }
    if(trainingState==='failed'){
      main.innerHTML='<small role="status">Não foi possível confirmar o total do treino.</small>'
      const status=document.createElement('div')
      status.dataset.training=''
      const retry=document.createElement('button')
      retry.textContent='Recarregar questões '+(master?'do curso':'dos cadernos BZ')
      retry.onclick=()=>master ? loadTraining() : loadBZ().catch(()=>{})
      status.append(retry)
      main.append(status)
      return
    }
    const activeCount=[level,relevance,speed,selectedOrigins.size].filter(Boolean).length
    const pool=bank.filter(matchesFilters)
    const solved=pool.filter(q=>q.id in score)
    const errorCount=errorGroups(history.rows()).size
    const missed=solved.filter(q=>!score[q.id])
    const trainingCount=pool.length.toLocaleString('pt-BR')+' questões de treino'
    main.innerHTML=`<small>${master ? "Mestre Amador" : "PSCPP"}　·　${trainingCount}</small>
      <div class="themeTitle"><select aria-label="Período">
          <option value="day">Dia</option><option value="week">Semana</option>
          <option value="month">Mês</option><option value="all">Todo o período</option>
        </select>
        ${trainingProfile?'<button data-reset-visual aria-label="Reiniciar visual">↻</button><button data-new-visual aria-label="Criar novo visual">+</button>':''}
        <button data-performance aria-label="Meu desempenho" title="Meu desempenho">
          <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="4" r="2.2"/><path d="M12 6.2V22M7 9h10M2 14q1 7 10 8 9-1 10-8M2 14l4 2M22 14l-4 2"/>
          </svg>
        </button>
      </div>
      <div class="studyStats" aria-live="polite"></div>
      ${master ? '<button type="button" class="masterSummary">📋 RESUMO <small>PDF ↗</small></button>' : ''}
      <details class="filters">
        <summary>Filtros${activeCount ? ' ('+activeCount+')' : ''}</summary>
        ${master ? '' : `<fieldset><legend>Origem da questão</legend>
          <details class="origins"><summary>Todas as origens</summary></details>
        </fieldset>`}
        <fieldset><legend>Dificuldade</legend>
          <small>Nível das questões autorais</small>
          <div class="levels" data-difficulties></div>
        </fieldset>
        <fieldset><legend>Relevância</legend>
          <small>Frequência do tema ${master ? "nos simulados eNauti" : "nas provas da DPC"}</small>
          <div class="levels" data-relevances></div>
        </fieldset>
        <fieldset><legend>Velocidade de resolução</legend>
          <small>Estimativa pela extensão do texto e pela complexidade da questão</small>
          <div class="levels" data-speeds></div>
        </fieldset>
      </details>
      ${master?'':'<button data-plan>Planejamento semanal</button><button data-lessons>Aulas</button>'}
      <button data-missed ${errorCount ? "" : "disabled"}>❌ Revisar erros (${errorCount})</button>
      <button data-history>🕘 Meu histórico　↗</button>
      ${master?'':'<button data-reading>Bibliografia　↗</button>'}
      <small data-sync></small>
      <div class="practiceModes">
        <button class="go">⤨ Modo aleatório</button>
        <button class="chooseTopics" aria-expanded="false" aria-controls="topicPicker">☑️ ESCOLHER</button>
      </div>
      <fieldset class="topicPicker" id="topicPicker" hidden>
        <legend>Escolha as matérias</legend>
        <div class="subjectHead"><span>A fazer</span><span>Acertos</span></div>
        <div data-subjects></div>
        <button class="goTopics" disabled>Iniciar</button>
      </fieldset>
      <section></section>
      <p>${solved.length-missed.length} acertos em ${solved.length} questões respondidas</p>`
    main.querySelector('.masterSummary')?.addEventListener('click', openMasterSummary)
    const picker=main.querySelector('.themeTitle select')
    picker.value=period
    function updateStats(){
      period=picker.value
      const ids=new Set(pool.map(q=>String(q.id)))
      const rows=history.rows().filter(row=>{
        return ids.has(String(row.Questao))
      })
      const {count,hits,errors,percent}=periodStats(rows,period)
      const format=n=>n.toLocaleString('pt-BR')
      const progress=(pool.length ? 100*count/pool.length : 0).toLocaleString('pt-BR',{
        minimumFractionDigits:1,maximumFractionDigits:1
      })
      main.querySelector('.studyStats').innerHTML=`
        <div>EFETUADAS<strong>${format(count)} (${progress}%)</strong><span>${format(hits)} acertos</span> / <b>${format(errors)} erros</b></div>
        <div>TOTAL<strong>${format(pool.length)}</strong></div>
        <div>% ACERTOS<strong>${percent}%</strong></div>`
    }
    picker.onchange=updateStats
    updateStats()
    function confirmVisual(reset){

      const popup=document.createElement('dialog')
      popup.className='newVisual'
      popup.innerHTML=reset
        ? '<strong>Deseja reiniciar o visual atual de <span></span>?</strong><p>O histórico e as estatísticas deste visual serão zerados. Você começará do zero.</p><button>Sim</button><button>Não</button>'
        : '<strong>Deseja criar um novo visual para <span></span>?</strong><p>O novo treino começa do zero. Você poderá voltar ao anterior.</p><button>Sim</button><button>Não</button>'
      popup.querySelector('span').textContent=profileName || practiceProfiles.find(([,id])=>id===profileId)[0]
      const [yes,no]=popup.querySelectorAll('button')
      no.onclick=()=>popup.close()
      popup.oncancel=event=>{if(yes.disabled) event.preventDefault()}
      popup.onclose=()=>popup.remove()
      yes.onclick=async ()=>{
        yes.disabled=no.disabled=true
        yes.textContent=reset?'Reiniciando…':'Criando…'
        const registry=visualRegistry(owner,remote)
        try{
          const changedAt=reset ? await registry.changeVisual('reset',visual) : 0
          const next=reset ? visual : await registry.addVisual(bank.length,history.rows()[0]?.Dia)
          if(!dialog.open) return
          popup.close()
          dialog.close()
          if(reopen) reopen(next,changedAt)
          else openQuiz({user:profileId,profileName,remote,ask,master,courseFile,visual:next,resetTime:changedAt})
        }catch{
          popup.querySelector('p').textContent=reset?'Falha ao reiniciar o visual. Tente novamente.':'Falha ao criar o visual. Tente novamente.'
          yes.textContent='Sim'
          yes.disabled=no.disabled=false
        }
      }
      dialog.append(popup)
      popup.showModal()
    }
    if(trainingProfile){
      main.querySelector('[data-reset-visual]').onclick=()=>confirmVisual(true)
      main.querySelector('[data-new-visual]').onclick=()=>confirmVisual(false)
    }
    main.querySelector('[data-performance]').onclick=()=>navigate(performanceView)
    const random=main.querySelector('.go')
    random.onclick=()=>start(pool)
    random.disabled=!pool.length
    const chooseTopics=main.querySelector('.chooseTopics')
    const topicPicker=main.querySelector('.topicPicker')
    const subjects=topicPicker.querySelector('[data-subjects]')
    const begin=topicPicker.querySelector('.goTopics')
    const selectedTopics=new Set()
    chooseTopics.onclick=()=>{
      topicPicker.hidden=!topicPicker.hidden
      chooseTopics.setAttribute('aria-expanded',String(!topicPicker.hidden))
      if(!topicPicker.hidden) chooseTopics.scrollIntoView?.({block:'start'})
    }
    begin.onclick=()=>{
      const questions=pool.filter(q=>selectedTopics.has(q.topic))
      if(questions.length) start(questions)
    }
    if(!pool.length) subjects.textContent='Nenhuma questão com esses filtros'
    if(!master){
      const menu=main.querySelector('.origins')
      const options=[...new Set(bank.map(questionOrigin))].sort((a,b)=>a.localeCompare(b,'pt-BR'))
      const summary=menu.querySelector('summary')
      if(selectedOrigins.size) summary.textContent=selectedOrigins.size===1 ? [...selectedOrigins][0] : selectedOrigins.size+' origens selecionadas'
      for(const [index,origin] of ['',...options].entries()){
        const label=document.createElement('label')
        const input=document.createElement('input')
        input.type='checkbox'
        input.dataset.origin=origin
        input.checked=origin ? selectedOrigins.has(origin) : !selectedOrigins.size
        input.onchange=()=>{
          if(!origin) selectedOrigins.clear()
          else if(input.checked) selectedOrigins.add(origin)
          else selectedOrigins.delete(origin)
          home()
          main.querySelectorAll('[data-origin]')[index].focus({preventScroll:true})
        }
        label.append(input,origin || 'Todas as origens')
        menu.append(label)
      }
    }
    const difficultyPicker=main.querySelector('[data-difficulties]')
    const relevancePicker=main.querySelector('[data-relevances]')
    addFilter(main.querySelector('[data-speeds]'),'speed',['Rápida','Média','Demorada'],speed,value=>{speed=value})
    addFilter(difficultyPicker,'level',levels,level,value=>{level=value})
    addFilter(relevancePicker,'relevance',['Muito alta','Alta','Média','Baixa'],relevance,value=>{relevance=value})
    function addFilter(picker,key,choices,selected,select){
      for(const value of ['',...choices]){
        const button=document.createElement('button')
        button.textContent=value || 'Todas'
        button.dataset[key]=value
        button.setAttribute('aria-pressed',String(selected===value))
        button.onclick=()=>{
          select(value)
          home()
          main.querySelector('[data-'+key+'="'+value+'"]').focus({preventScroll:true})
        }
        picker.append(button)
      }
    }
    if(!master) main.querySelector('[data-plan]').onclick=()=>navigate(()=>{
      view='plan'
      navigation(false,true)
      refreshLessons=showStudyPlan(main,history)
      dialog.scrollTop=0
    })
    if(!master) main.querySelector('[data-lessons]').onclick=()=>navigate(()=>{
      view='lessons'
      navigation(false,true)
      refreshLessons=showLessons(main,history)
      dialog.scrollTop=0
    })

    const sync=main.querySelector('[data-sync]')
    sync.textContent=history.status()
    if(privateTraining){
      const status=document.createElement('small')
      status.setAttribute('role','status')
      status.dataset.training=''
      const source=master?'do curso':'dos cadernos BZ'
      const count=bank.filter(q=>master?q.enauti:q.bz).length
      const pending=bank.filter(q=>q.pending).length
      status.textContent=count+(count===1?' questão ':' questões ')+source+(count===1?' carregada':' carregadas')+(pending?' · '+pending+' sem pontuação':'')
      sync.after(status)
    }
    if(!master) main.querySelector('[data-reading]').onclick=()=>navigate(()=>{
      view='reading'
      navigation(false,true)
      readingView(main,storage,user)
      dialog.scrollTop=0
    })
    if(!master && trainingProfile){
      bzMenu(main.querySelector('[data-history]'),loadBZ,score,items=>start(items,true,false,null,true))
    }
    main.querySelector('[data-missed]').onclick=event=>enterHistory(event,'review')
    main.querySelector('[data-history]').onclick=event=>enterHistory(event,'all')
    async function enterHistory(event,status){
      if(!master && trainingProfile && !bzBook && history.rows().some(row=>String(row.Questao).startsWith('bz.caderno.'))){
        const button=event.currentTarget
        button.disabled=true
        try{await loadBZ()}catch{ /* O histórico de letras funciona mesmo sem o caderno. */ }
        if(view!=='home' || !dialog.isConnected) return
        button.disabled=false
      }
      reviewList.status=status
      reviewList.limit=15
      navigate(openHistory)
    }
    function openHistory(){
      view='history'
      navigation(false,true)
      showHistory(main,history,home,reviewList,syncHistory)
      dialog.scrollTop=0
    }
    if(!master) studyNotes(main,groups,unknown,occurrences)
    const colors=["#076978","#3755a5","#914379","#a54525","#265879","#227350"]
    const grid=main.querySelector("section")
    function topicStats(questions){
      const scoredItems=questions.filter(q=>!q.disputed)
      const answered=scoredItems.filter(q=>q.id in score)
      const hits=answered.filter(q=>score[q.id]).length
      const percent=answered.length ? Math.round(100*hits/answered.length) : null
      return {scoredItems,answered,percent}
    }
    for(const [topic,group] of groups){
      const items=master && topic==='Navegação'
        ? pool.filter(q=>q.enauti || q.course ? q.topic===topic : ['Navegação','Navegação estimada','Carta náutica','Rumos e marcações'].includes(q.topic))
        : group.items.filter(matchesFilters)
      if(!items.length && !bzBook?.some(q=>q.study && q.topic===topic && matchesFilters(q))) continue
      const archive=level || selectedOrigins.size ? [] : group.archive
      const card=document.createElement('div')
      card.className='topicCard'
      card.style.setProperty('--tile',colors[grid.children.length%colors.length])
      const tile=document.createElement('button')
      tile.dataset.topic=topic
      const {scoredItems,answered,percent}=topicStats(items)
      let tone=''
      if(percent>=80) tone='green'
      else if(percent>=70) tone='yellow'
      else if(percent>=60) tone='orange'
      else if(percent!==null) tone='red'
      const accuracy=percent!==null ? percent+'%' : '—'
      const label=topic==="Direito processual marítimo"?"Direito marítimo · Processo":topic
      const row=document.createElement('label')
      const check=document.createElement('input')
      check.type='checkbox'
      const available=pool.filter(q=>q.topic===topic)
      check.disabled=!available.length
      check.onchange=()=>{
        if(check.checked) selectedTopics.add(topic)
        else selectedTopics.delete(topic)
        begin.disabled=!selectedTopics.size
        begin.textContent='Iniciar ('+selectedTopics.size+(selectedTopics.size===1?' matéria)':' matérias)')
      }
      const stats=topicStats(available.filter(q=>!q.cancelled && !q.pending && !q.study))
      const remaining=stats.scoredItems.length-stats.answered.length
      const name=document.createElement('span')
      name.textContent=label
      const left=document.createElement('span')
      left.className=remaining ? 'subjectLeft' : 'subjectLeft emptyStat'
      left.textContent=String(remaining)
      const rate=document.createElement('span')
      rate.className=stats.percent===null ? 'subjectRate emptyStat' : 'subjectRate'
      rate.textContent=stats.percent===null ? '—' : stats.percent+'%'
      check.setAttribute('aria-label',label+', '+remaining+' a fazer, '+(stats.percent===null?'sem respostas':rate.textContent+' de acertos'))
      row.append(check,name,left,rate)
      subjects.append(row)
      const total=scoredItems.length
      const done=answered.length
      const completion=total ? Math.round(100*done/total)+'%' : '—'
      tile.innerHTML=`<span class="topicHeading">${label}</span>
        <span class="metrics">
          <span class="metric"><span>Efetuadas <small>${done} de ${total}</small></span> <span class="completion">${completion}</span></span>
          <span class="metric">Aproveitamento <span class="accuracy${tone ? " "+tone : ""}">${accuracy}</span></span>
        </span>`
      const result=done ? accuracy+' de aproveitamento' : 'sem respostas'
      tile.setAttribute('aria-label',`${label}, ${done} de ${total} efetuadas, ${total ? completion : 'sem questões avaliáveis'}, ${result}`)
      tile.onclick=()=>items.length ? start(items) : browseTopic(topic,items,archive)
      const browse=document.createElement('button')
      browse.className='browse'
      browse.textContent='Ver lista　›'
      browse.setAttribute('aria-label','Lista de questões de '+topic)
      browse.onclick=()=>navigate(()=>browseTopic(topic,items,archive))
      card.append(tile,browse)
      grid.append(card)
    }
    dialog.scrollTop=0
    restore(saved)
  }
  function fetchQuestion(item,render){
    const screen=current
    main.innerHTML='<small role="status"></small>'
    const status=main.firstElementChild
    // Acertos no cache não precisam piscar a âncora na troca de tela.
    const {task,veil}=loading('Carregando questão…')
    veil.style.display='none'
    const timer=setTimeout(()=>{veil.style.display=''},200)
    task.run(()=>item.load()).finally(()=>{
      clearTimeout(timer)
      veil.remove()
    }).then(question=>{
      if(status.isConnected && current===screen) render(question)
    }).catch(error=>{
      if(!status.isConnected || current!==screen) return
      const refresh=error.status===409
      status.textContent=refresh?'O banco mudou. Atualize o treino para continuar.':'Não foi possível carregar a questão.'
      const retry=document.createElement('button')
      retry.textContent=refresh?'Reabrir curso':'Tentar novamente'
      retry.onclick=()=>{
        if(refresh){
          bzBook=null
          bank.splice(initialSize)
          for(const group of groups.values()) group.items=group.items.filter(q=>!q.load)
          for(const [id,q] of questionIndex){
            if(!q.load) continue
            questionIndex.delete(id)
            speeds.delete(q)
          }
          counts.clear()
          for(const q of bank) counts.set(q.topic,(counts.get(q.topic)??0)+1)
          model=null
          trainingState='loading'
          home()
          if(master) void loadTraining()
          else void loadBZ().catch(()=>{})
        }else fetchQuestion(item,render)
      }
      main.append(retry)
    })
  }
  const pendingPreviews=new Set()
  let previewTotal=0,previewTask,previewVeil
  function preview(row,item){
    const text=document.createTextNode('Carregando enunciado…')
    row.append(text)
    function fill(q){
      const stem=(q.stem || q.prompt).trim().replace(/\s+/g,' ')
      text.data=stem.length>115 ? stem.slice(0,115)+'…' : stem
    }
    if(!item.load) return fill(item)
    const load=()=>{
      if(!pendingPreviews.size){
        const popup=loading('Carregando enunciados…')
        previewTask=popup.task
        previewTask.prepared()
        previewVeil=popup.veil
      }
      pendingPreviews.add(row)
      previewTotal++
      return item.load().then(fill).catch(()=>{text.data='Abrir questão'}).finally(()=>{
        if(!pendingPreviews.delete(row)) return
        previewTask.units(previewTotal-pendingPreviews.size,previewTotal)
        if(!pendingPreviews.size){
          previewTask.acquired()
          previewTask.complete()
          previewVeil.remove()
          previewTotal=0
        }
      })
    }
    if(!document.defaultView.IntersectionObserver) return load()
    row.loadPreview=load
    previews ??=new document.defaultView.IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries){
        if(!isIntersecting || !target.isConnected) continue
        previews.unobserve(target)
        void target.loadPreview()
      }
    },{root:dialog,rootMargin:'250px'})
    previews.observe(row)
  }
  function browseTopic(topic,items,archive,subtopic=''){
    view='topic'
    leaveQuestion()
    navigation(false,true)
    dialog.scrollTop=0
    main.innerHTML='<h1></h1><button class="go">Treinar este tema →</button><div class="topicIndex"></div>'
    main.querySelector('h1').textContent=topic
    const studyItems=(bzBook || []).filter(q=>(q.cancelled || q.study) && q.topic===topic && (!selectedOrigins.size || selectedOrigins.has(questionOrigin(q))))
    const subtopics=[...new Set([...items,...studyItems].map(q=>q.subtopic).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'))
    if(subtopics.length){
      const filter=document.createElement('select')
      filter.setAttribute('aria-label','Subtema')
      for(const name of ['',...subtopics]){
        const option=document.createElement('option')
        option.value=name
        option.textContent=name || 'Todos os subtemas'
        filter.append(option)
      }
      filter.onchange=()=>browseTopic(topic,items,archive,filter.value)
      filter.value=subtopic
      main.querySelector('.go').before(filter)
    }
    if(subtopic){
      items=items.filter(q=>q.subtopic===subtopic)
      archive=[]
    }
    main.querySelector('.go').onclick=()=>start(items)
    const list=main.querySelector('.topicIndex')
    main.querySelector('.go').disabled=!items.length
    for(const q of studyItems){
      if(subtopic && q.subtopic!==subtopic) continue
      const row=document.createElement('button')
      row.dataset.item=q.id
      const label=document.createElement('small')
      label.textContent=q.subtopic+' · '+q.origin+' · '+q.number+(q.study?' · Leitura complementar':' · Cancelada · Sem pontuação')
      row.append(label)
      preview(row,q)
      row.onclick=()=>start([q],true,false,null,true)
      list.append(row)
    }
    for(const q of archive) archiveNote(list,q)
    const sorted=[...items.filter(q=>q.scan),...items.filter(q=>!q.scan)]
    const size=40
    const more=document.createElement('button')
    list.after(more)
    let shown=0
    function append(){
      for(const q of sorted.slice(shown,shown+size)){
        const row=document.createElement('button')
        row.dataset.item=q.id
        const label=document.createElement('small')
        const result=q.id in score ? (score[q.id]?'✓ Acerto':'✗ Erro') : ''
        if(result) row.className=score[q.id]?'yes':'no'
        label.textContent=[q.bz?(q.subtopic||q.topic)+' · '+q.origin+' · '+q.number+(q.disputed?' · Gabarito em revisão · Sem pontuação':''):q.scan?q.prompt:q.pending?'eNauti · sem correção':q.course?q.source.split(' · Use')[0]:q.enauti?'eNauti':'CODEX · '+(shown+1),q.difficulty,result].filter(Boolean).join(' · ')
        row.append(label)
        preview(row,q)
        row.onclick=()=>start(items,true,false,q)
        list.append(row)
        shown++
      }
      if(shown===sorted.length) more.remove()
      else more.textContent='Mostrar mais · '+shown+' de '+sorted.length
    }
    more.onclick=append
    append()
  }
  function reviewAttempt(row){
    view='attempt'
    navigation(false,true)
    leaveQuestion()
    dialog.scrollTop=0
    const question=priorQuestion(row)
    if(question?.load) return fetchQuestion(question,review=>displayAttempt(row,review))
    displayAttempt(row,question)
  }
  function displayAttempt(row,question){
    const info=reviewList.lookup(row,question)
    if(info){
      const mark=renderQuestion(question,info.choices,'Meu histórico',null,{...info,row})
      mark(info.selected)
      if(ask && info.letters && !question.bz){
        tutor=installQuestionBox(main,question,info.choices,ask,[],master)
        tutor.answered(info.selected)
      }
    }else{
      // Um item antigo pode ter sido removido ou ter recebido outro gabarito.
      main.innerHTML='<small>Meu histórico</small><h1 class=questionPrompt></h1><p>Alternativas originais indisponíveis. Respostas registradas na tentativa:</p>'
      main.querySelector('h1').textContent=row.Enunciado
      attemptSummary(main,row)
    }
    main.insertAdjacentHTML('beforeend','<button class="go">Voltar ao histórico</button>')
    main.lastElementChild.onclick=goBack
  }

  function frequencyButton(topic,badge,stats){
    const list=occurrences.get(topic) ?? []
    const row=document.createElement('footer')
    row.className='frequency'
    row.innerHTML=`<button type="button" aria-haspopup="dialog">Provas de prático <b>${list.length}</b></button>`
    const button=row.firstElementChild
    button.setAttribute('aria-label',topic+' · '+list.length+' questões oficiais de prático')
    badge.onclick=button.onclick=()=>{
      const popup=document.createElement('dialog')
      popup.className='past'
      popup.setAttribute('aria-label','Questões oficiais de prático')
      popup.innerHTML=`<header>Provas de prático<button>Fechar</button></header>
        <article><h2></h2><small>PSCPP · 2006, 2008, 2011 e 2012 · Questões válidas do banco, sem anuladas.</small></article>`
      const body=popup.querySelector('article')
      body.querySelector('h2').textContent=topic
      body.querySelector('small').prepend('Tema presente em '+stats.count+' de '+stats.total+' provas. ')
      popup.querySelector('button').onclick=()=>popup.close()
      popup.onclose=()=>popup.remove()
      if(!list.length){
        body.insertAdjacentHTML('beforeend','<p>Nenhuma questão deste tema nas provas consultadas.</p>')
      }
      list.forEach((item,index)=>{
        const choice=document.createElement('button')
        const label=document.createElement('strong')
        label.textContent=item.prompt
        const stem=item.stem.trim().replace(/\s+/g,' ')
        choice.append(label,stem.length>105 ? stem.slice(0,105).replace(/\s+\S*$/,'')+'…' : stem)
        choice.onclick=()=>{
          popup.close()
          start([...list.slice(index),...list.slice(0,index)],true,false,null,true)
        }
        body.append(choice)
      })
      root.append(popup)
      popup.showModal()
    }
    main.append(row)
  }
  function renderQuestion(q,choices,progress,answer,review,marks=[]){
    const context=[q.bz ? 'Questão '+q.number : q.topic,progress].filter(Boolean).join(' · ')
    const stats=master ? masterChance(q) : likelihood(q.topic)
    main.innerHTML=`<div class="questionHeading">
      <div><small>${context}</small><strong class="origin">${q.origin ?? 'CODEX'}</strong></div>
      <div class="questionRatings">
        <button type="button" class="chance" data-chance="${stats.label}" aria-haspopup="dialog">Chance do tema<b>${stats.label}</b></button>
        <div class="chance difficulty">Dificuldade<b>${difficultyLabel(q)}</b>${q.scan?"<span>Estimada</span>":""}</div>
      </div>
    </div><h1 class=questionPrompt>${q.scan ? 'Questão '+q.number : q.course || q.enauti ? '' : q.prompt}</h1><div aria-live="polite"></div>`
    if(q.course || q.enauti) main.querySelector('.questionPrompt').textContent=q.prompt
    if(q.enauti && q.figure){
      const image=document.createElement('img')
      image.className='questionFigure'
      image.src=q.figure
      image.alt='Figura da questão'
      main.querySelector('.questionPrompt').after(image)
    }
    if(q.bz){
      main.querySelector('.questionPrompt').style.whiteSpace='pre-line'
      main.querySelector('.questionHeading small').textContent=[q.topic,q.subtopic,context].filter(Boolean).join(' · ')
      const prompt=main.querySelector('.questionPrompt')
      for(const figure of [...q.figures].reverse()){
        const image=document.createElement('img')
        image.className='questionFigure'
        image.src=figure.data
        image.alt=figure.alt
        prompt.after(image)
      }
    }
    const badge=main.querySelector('.chance')
    if(master){
      const summary=stats.topic+' em '+stats.count+' de '+stats.total+' simulados'
      badge.setAttribute('aria-label','Chance do tema: '+stats.label+'. '+summary+'. Ver estimativa.')
      badge.onclick=()=>{
        const popup=document.createElement('dialog')
        popup.className='past'
        popup.setAttribute('aria-label','Chance do tema')
        popup.innerHTML=`<header>Chance do tema<button type="button">Fechar</button></header>
          <article><h2>${summary}</h2>
          <p>${stats.counts.map((n,i)=>'Simulado '+(i+1)+': '+n+(n===1?' questão':' questões')).join('<br>')}</p>
          <small>Estimativa baseada nos três simulados eNauti de Mestre Amador. A frequência indica quantas vezes o tema apareceu nos simulados. A prova oficial pode variar.</small></article>`
        popup.querySelector('button').onclick=()=>popup.close()
        popup.onclose=()=>popup.remove()
        root.append(popup)
        popup.showModal()
      }
      if(!q.enauti && !q.course) masterChart(main,q)
    }
    else badge.setAttribute('aria-label',`Chance do tema: ${stats.label}. ${q.topic} em ${stats.count} de ${stats.total} provas. Ver questões oficiais.`)
    const status=main.querySelector('[aria-live="polite"]')
    if(review){
      status.className='reviewSummary'
      const title=document.createElement('p')
      title.textContent=(review.row.Acertou==='Sim'?'✓ Você acertou':'✗ Resposta incorreta')+' · '+attemptDate(review.row)
      status.append(title)
      attemptSummary(status,review.row,review)
    }
    if(q.scan){
      renderPaper(main,q)
      const tools=main.querySelector('.paperTools')
      const smaller=document.createElement('button')
      const larger=document.createElement('button')
      function setSize(size){
        examSize=size
        main.style.setProperty('--examSize',size+'px')
        smaller.disabled=size<=17
        larger.disabled=size>=27
      }
      for(const [button,step,title] of [[smaller,-2,'Diminuir'],[larger,2,'Aumentar']]){
        button.textContent=step>0?'A+':'A−'
        button.setAttribute('aria-label',title+' letra da prova')
        button.onclick=()=>{
          setSize(Math.min(27,Math.max(17,examSize+step)))
          try{storage?.setItem(sizeKey,String(examSize))}catch{}
        }
        tools.append(button)
      }
      setSize(examSize)
    }
    const group=document.createElement("div")
    group.className=review?'answers reviewAnswers':'answers'
    if(q.scan) group.classList.add('letters')
    main.append(group)
    if(q.open){
      main.querySelector('.questionRatings').remove()
      const reveal=document.createElement('button')
      reveal.type='button'
      reveal.textContent='Ver resposta'
      group.append(reveal)
      reveal.onclick=()=>{if(reveal.isConnected) answer(null,0)}
      return ()=>{
        const explanation=document.createElement('article')
        explanation.className='bzNote'
        const title=document.createElement('h2')
        title.textContent='Resposta comentada'
        const body=document.createElement('div')
        body.style.whiteSpace='pre-line'
        body.textContent=q.note
        explanation.append(title,body)
        for(const figure of q.solutionFigures){
          const image=document.createElement('img')
          image.className='questionFigure'
          image.src=figure.data
          image.alt=figure.alt
          explanation.append(image)
        }
        const reference=document.createElement('small')
        reference.textContent='Referência · '+q.source
        group.replaceWith(explanation,reference)
        title.tabIndex=-1
        title.focus()
      }
    }
    if(q.series && (!review || review.series)){
      main.querySelector('.questionPrompt').textContent=q.seriesPrompt+'\n\nMarque Verdadeiro ou Falso para cada afirmação.'
      main.querySelector('.questionRatings').remove()
      const {items,key}=q.series
      const rows=items.map((statement,index)=>{
        const row=document.createElement('section')
        const title=document.createElement('p')
        title.textContent=(index+1)+'. '+statement
        const result=document.createElement('small')
        result.setAttribute('role','status')
        row.append(title)
        group.append(row)
        function check(value){
          const hit=key[index]===value
          result.textContent=(hit?'✓ Correto':'✗ Incorreto')+' · '+(key[index]==='V'?'Verdadeiro':'Falso')
          for(const button of row.querySelectorAll('button')){
            button.disabled=true
            if(button.value===value) button.className=hit?'yes':'no'
          }
        }
        for(const [letter,name] of [['V','Verdadeiro'],['F','Falso']]){
          const button=document.createElement('button')
          button.type='button'
          button.textContent=name
          button.value=letter
          button.setAttribute('aria-label','Afirmação '+(index+1)+' · '+name)
          row.append(button)
          if(answer) button.onclick=()=>{
            if(marks[index] || !button.isConnected) return
            marks[index]=letter
            check(letter)
            if(items.every((_,k)=>marks[k])){
              const sequence=marks.join('')
              answer(sequence===key ? q.options[0] : null,sequence)
            }
          }
        }
        row.append(result)
        if(marks[index]) check(marks[index])
        return check
      })
      return sequence=>{
        rows.forEach((check,i)=>check(sequence[i]))
        const total=items.filter((_,i)=>sequence[i]===key[i]).length
        status.textContent=total+' de '+items.length+' afirmações corretas · Gabarito '+[...key].join(' – ')
        const explanation=document.createElement('article')
        explanation.className='bzNote'
        explanation.style.whiteSpace='pre-line'
        explanation.textContent=q.note
        const source=document.createElement('small')
        source.textContent='Referência · '+q.source
        main.append(explanation,source)
      }
    }
    choices.forEach((option,i)=>{
      const button=document.createElement("button")
      const label=choiceLetter(i)
      if(q.scan){
        const letter=document.createElement('b')
        letter.textContent=option[2]+' · '
        const text=document.createElement('span')
        text.textContent=option[0].slice(letter.textContent.length)
        button.append(letter,text)
      }else button.textContent=q.binary || (review && !review.letters) ? option[0] : label+"　"+option[0]
      if(q.bz){
        for(const figure of q.choiceFigures[option[2]] || []){
          const image=document.createElement('img')
          image.className='questionFigure'
          image.src=figure.data
          image.alt=figure.alt
          button.append(image)
        }
      }
      group.append(button)
      if(answer) button.onclick=()=>{
        if(button.disabled) return
        answer(option,i)
        status.scrollIntoView({block:"start"})
      }
    })
    if(q.bz) main.querySelector('.questionRatings').remove()
    else if(!master) frequencyButton(q.topic,badge,stats)
    return function mark(i){
      const button=group.children[i]
      const option=choices[i]
      tutor?.answered(i)
      if(q.pending){
        if(q.reviewNote){
          status.textContent='Em revisão · Sem pontuação. '+q.reviewNote
          button.append(' · Sua escolha')
          for(const item of group.children) item.disabled=true
          return
        }
        status.textContent='Alternativa '+"ABCDE"[i]+' marcada · Sem pontuação. Aguardando o gabarito do curso.'
        for(const item of group.children) item.disabled=true
        button.append(' · Sua escolha')
        const guide=document.createElement('small')
        guide.className='reason'
        guide.textContent=q.reviewNote || option[1]
        button.append(guide)
        return
      }
      const hit=option===q.options[0]
      if(q.cancelled || q.disputed){
        status.textContent=(q.cancelled?'Cancelada':'Gabarito em revisão')+' · Sem pontuação'+(q.answer==='X' || q.unkeyed ? '' : ' · Gabarito BZ '+q.options[0][2])
      }else if(!review){
        const message=document.createElement('p')
        const key=q.binary ? q.options[0][0] : choiceLetter(choices.indexOf(q.options[0]))
        message.textContent=(hit?'✓ Você acertou!':'Resposta incorreta')+' · Gabarito '+key
        status.append(message)
      }
      group.querySelectorAll("button").forEach((item,k)=>{
        item.disabled=true
        if(q.cancelled || q.disputed){
          if(item===button) item.append(' · Você marcou')
          return
        }
        const right=choices[k]===q.options[0]
        item.className=right?"yes":"no"
        const mark=(right?"✓ ":"✗ ")+(!review && item===button?"Você marcou · ":"")
        if(q.scan) item.firstElementChild.prepend(mark)
        else item.prepend(mark)
        if(review && (right || item===button)){
          const tag=document.createElement('small')
          tag.textContent=right ? (item===button?'Você marcou · Resposta correta':'Resposta correta') : 'Você marcou'
          item.append(tag)
        }
        if(q.bz && q.reasons && q.bookId==='01'){
          const reason=document.createElement('small')
          reason.className=right?'reason correct':'reason incorrect'
          reason.textContent=q.reasons[k]
          item.append(reason)
        }else if(!q.scan && !q.bz && choices[k][1] && choices[k][1]!==q.reviewNote){
          const reason=document.createElement("small")
          reason.className=right?'reason correct':'reason incorrect'
          const title=document.createElement('b')
          title.textContent=(right?'✓ Gabarito · ':'✗ Fora do gabarito · ')+'ABCDE'[k]
          reason.append(title,document.createTextNode(choices[k][1]))
          item.append(reason)
        }
      })
      if(q.bz){
        const explanation=document.createElement('article')
        explanation.className='bzNote'
        const title=document.createElement('h2')
        title.textContent=q.unkeyed?'Comentário para estudo · Gabarito em branco':q.cancelled?'Cancelamento e comentário para estudo':q.disputed?'Gabarito da BZ e divergência para estudo':q.reasons?q.origin==='BZ'?'Gabarito da BZ · síntese da correção':'Gabarito · '+q.origin:q.origin==='BZ'?'Justificativa da BZ':'Justificativa · '+q.origin
        const body=document.createElement('div')
        body.textContent=q.note
        explanation.append(title,body)
        if(q.reasons && (q.cancelled || q.disputed || q.bookId!=='01')){
          const subtitle=document.createElement('h2')
          subtitle.style.marginTop='18px'
          subtitle.textContent='Análise das alternativas · PRÁTICOS'
          explanation.append(subtitle)
          q.reasons.forEach((reason,index)=>{
            const paragraph=document.createElement('p')
            const label=document.createElement('strong')
            const letter=q.binary ? choices[index][0] : choiceLetter(index)
            label.textContent=letter+((q.cancelled || q.disputed)?' · ':choiceLetter(index)===q.options[0][2]?' · Correta. ':' · Incorreta. ')
            if(!q.cancelled && !q.disputed) paragraph.className='reason '+(choiceLetter(index)===q.options[0][2]?'correct':'incorrect')
            paragraph.append(label,document.createTextNode(reason))
            explanation.append(paragraph)
          })
        }
        main.append(explanation)
      }
      if(q.reviewNote){
        const analysis=document.createElement('article')
        analysis.className='note'
        const heading=document.createElement('h2')
        heading.textContent='Como resolver e comparar as opções'
        const text=document.createElement('div')
        text.textContent=q.reviewNote
        analysis.append(heading,text)
        main.append(analysis)
      }
      explicarAfirmativas(main,q)
      if(q.scan) resultsNote(main,q,option)
      const reference=document.createElement("small")
      reference.textContent="Referência · "+q.source
      main.append(reference)
    }
  }
  function explainMistake(q,choices,selected){
    const correction=document.createElement('section')
    correction.className='correction'
    const title=document.createElement('h2')
    title.textContent='Resposta incorreta'
    correction.append(title)
    const correct=choices.indexOf(q.options[0])
    function addChoice(index,label,reason){
      const box=document.createElement('div')
      box.className='reason '+(index===correct?'correct':'incorrect')
      const heading=document.createElement('strong')
      const text=choices[index][0]
      const answer=q.scan || q.binary || q.series ? text : choiceLetter(index)+' · '+text
      heading.textContent=label+' · '+answer
      box.append(heading)
      if(reason) box.append(document.createTextNode(reason))
      correction.append(box)
    }
    const why=q.reasons?.[selected] || choices[selected][1]
    const solution=q.reasons?.[correct] || q.reviewNote || q.options[0][1]
    const mistakes=q.series && q.series.items.flatMap((item,index)=>
      choices[selected][0][index]===q.series.key[index] ? [] :
        [(index+1)+'. '+item+' — '+(q.series.key[index]==='V'?'Verdadeiro':'Falso')])
    const reason=mistakes ? mistakes.join('\n') : why!==solution ? why : ''
    addChoice(selected,'Você marcou',reason)
    addChoice(correct,'Resposta correta',solution)
    if(tutor) return tutor.explain(correction)

    const popup=document.createElement('dialog')
    popup.className='reply'
    popup.setAttribute('aria-label','Resposta incorreta')
    const close=document.createElement('button')
    close.className='closeCorrection'
    close.textContent='FECHAR'
    close.onclick=()=>popup.close()
    popup.onclose=()=>popup.remove()
    popup.append(close,correction)
    dialog.after(popup)
    popup.showModal()
  }
  function questionControls(previous,skip){
    const bar=document.createElement('nav')
    bar.className='quizNav'
    bar.setAttribute('aria-label','Navegação do treino')
    const prev=document.createElement('button')
    prev.dataset.previous=''
    prev.innerHTML='<span aria-hidden="true">‹</span>'+(previous?'Anterior':'Voltar')
    prev.setAttribute('aria-label',previous?'Voltar à questão anterior':'Voltar')
    prev.onclick=goBack
    const menu=document.createElement('button')
    menu.dataset.menu=''
    menu.innerHTML=homeIcon
    menu.setAttribute('aria-label','Menu principal · Temas e histórico')
    menu.title='Temas e histórico'
    menu.onclick=home
    bar.append(prev,skip,calculatorButton(),menu)
    return bar
  }
  function start(pool,ordered=false,review=false,directQuestion=null,official=false){
    const entryDepth=trail.length
    const bz=official && pool[0]?.bz
    const validCount=bz ? pool.filter(item=>!item.cancelled && !item.disputed && !item.study).length : pool.length
    const course=master && pool[0]?.course
    let points=0
    // Uma consulta direta pode abrir questões em pausa. Ao pular, continue no mesmo tema.
    let correct=0
    let answered=0
    let cursor=0
    // Guardar os dados de cada tela, sem manter imagens nem formulários no DOM.
    const skipped=new Set()
    const pages=[]
    const lazyPool=pool.some(item=>item.load)
    function drawNext(){
      return chooseQuestion(pool,model,log.seen,counts,Date.now(),Math.random,log.pending,master)
    }
    function show(index){
      view="quiz"
      const previous=index>0 || Boolean(trail.at(-1)?.state.question)
      navigation(previous,true)
      leaveQuestion()
      dialog.scrollTop=0
      if(!model) model=learner(bank,history.rows())
      let page=pages[index]
      if(!page){
        let q
        // A lista escolhida manualmente inclui até a questão que acaba de ser vista.
        if(official) q=pool[cursor++]
        else if(directQuestion && !index){
          q=directQuestion
          cursor=0
        }
        else if(directQuestion && pages[0].selected!==undefined) q=null
        else if(ordered){
          q=eligibleQuestions(pool.slice(cursor),model,log.seen,Date.now(),log.pending).available[0]
          if(q) cursor=pool.indexOf(q,cursor)+1
        } else q=pages[index-1]?.upcoming ?? drawNext()
        page={q,cursor,turns:[]}
        pages.push(page)
      }
      if(page.q?.load){
        fetchQuestion(page.q,question=>{
          page.q=question
          show(index)
        })
        return
      }
      const {q}=page
      if(!page.choices){
        if(q && !q.cancelled && !q.study && (!q.bz || q.subtopic)) log.mark(q)
        // Reservar só a próxima questão. A visita e a pontuação continuam em show.
        if(q && !directQuestion && !pages[index+1]){
          if(ordered || official) pool[page.cursor]?.load?.().catch(()=>{})
          else if(lazyPool){
            const upcoming=drawNext()
            if(upcoming?.load){
              page.upcoming=upcoming
              upcoming.load().catch(()=>{})
            }
          }
        }
        page.choices=q?.course ? courseChoices(q) : q ? displayOptions(q,shuffle) : []
      }
      const {choices}=page
      if(!q){
        const title=!answered && pages.some(p=>(p.q?.open || p.q?.pending || p.q?.disputed) && p.selected!==undefined) ? 'Estudo concluído · Sem pontuação' : answered ? `${correct} acertos em ${answered}` : 'Revisão em espera'
        main.innerHTML=`<h1>${title}</h1><button class="go">Voltar aos temas</button>`
        main.querySelector("button").onclick=home
        if(master && official){
          main.querySelector("h1").textContent=correct+" de 40 · Nota "+(course ? points/100 : correct/4).toLocaleString("pt-BR")+" · "+(40-answered)+" em branco"
        }else if(bz && !validCount && pages.some(p=>p.q?.open)){
          main.querySelector('h1').textContent='Estudo concluído · Sem pontuação'
        }else if(bz){
          const errors=answered-correct
          main.querySelector('h1').textContent=correct+(correct===1?' acerto':' acertos')+' · '+errors+(errors===1?' erro':' erros')+' · '+(validCount-answered)+' em branco'+(pool.length>validCount?' · '+(pool.length-validCount)+' questão(ões) sem nota':'')
        }else if(official){
          const resume=document.createElement('button')
          resume.textContent='Voltar à questão de origem'
          resume.onclick=()=>{
            trail.length=entryDepth+1
            goBack()
          }
          main.querySelector('.go').before(resume)
        }
        if(!ordered || !index){
          const topics=new Set(pool.map(q=>q.topic))
          const related=bank.filter(q=>topics.has(q.topic) && matchesFilters)
          if(review && chooseQuestion(related,model,log.seen,counts)){
            const reinforce=document.createElement('button')
            reinforce.textContent='Treinar outras questões dos mesmos temas'
            reinforce.onclick=()=>start(related)
            main.querySelector('.go').before(reinforce)
          }
        }
        return
      }
      const progress=ordered ? page.cursor+' / '+pool.length : 'Questão '+(index+1)
      const skip=document.createElement('button')
      skip.dataset.skip=''
      skip.textContent='Pular questão →'
      skip.onclick=()=>{
        if(page.selected!==undefined) return
        skipped.add(page)
        if(!q.cancelled && !q.study && (!q.bz || q.subtopic)) log.defer(q)
        navigate(()=>show(index+1))
      }
      const mark=renderQuestion(q,choices,progress,(option,i)=>{
        if(page.selected!==undefined) return
        skipped.delete(page)
        page.selected=i
        if(q.open) return feedback(i)
        if(q.cancelled || q.pending || q.disputed){
          if(q.pending) log.resolve(q)
          else if(q.disputed && !q.unkeyed) log.defer(q)
          feedback(i)
          return
        }
        if(!q.bz || q.subtopic) log.resolve(q)
        answered++
        const hit=option===q.options[0]
        correct+=Number(hit)
        if(course && hit) points+=(q.number<=4 ? 115 : 15)
        score[q.id]=hit
        if(q.series){
          const record={...courseAttempt(q),options:[[q.series.key]]}
          void history.record(record,hit ? record.options[0] : [i])
        }else if(q.course || q.enauti){
          const record=courseAttempt(q)
          const order=choices.map(choice=>record.options[q.options.indexOf(choice)])
          void history.record(record,order[i],order)
        }else void history.record(q,option,choices)
        feedback(i)
        if(!hit){
          if(q.series){
            const attempts=[[q.series.key,q.note],[i,'']]
            if(ask){
              tutor=installQuestionBox(main,{...q,options:attempts,reasons:null},attempts,ask,page.turns,master)
              tutor.answered(1)
            }
            explainMistake(q,attempts,1)
          }else explainMistake(q,choices,i)
        }
      },null,page.marks ??= [])
      function feedback(i){
        mark(i)
        updateStats()
        if(!q.pending && !q.open){
          const sync=document.createElement('small')
          sync.dataset.sync=''
          sync.textContent=history.status()
          footer.before(sync)
        }
        const result=ordered && ((directQuestion && !index) || page.cursor===pool.length)
        const next=document.createElement('button')
        next.dataset.next=''
        next.textContent=result?'Resultado':'Próximo ›'
        next.setAttribute('aria-label',result?'Resultado':'Próxima questão')
        next.onclick=()=>navigate(()=>show(index+1),{resolved:true})
        skip.replaceWith(next)
      }
      const bar=questionControls(previous,skip)
      if(q.pending && !q.reviewNote) main.querySelector('[aria-live="polite"]').textContent='Aguardando o gabarito do curso. Esta questão não altera seu desempenho.'
      if(q.cancelled) main.querySelector('[aria-live="polite"]').textContent='Cancelada · Apenas para estudo. Selecione uma alternativa para ver o comentário.'
      if(q.open) main.querySelector('[aria-live="polite"]').textContent='Leitura complementar'
      if(q.disputed) main.querySelector('[aria-live="polite"]').textContent=q.unkeyed
        ? 'Gabarito em branco no material. Apenas para estudo.'
        : 'Gabarito em revisão · Apenas para estudo. Esta questão não altera seu desempenho.'
      if(master || q.bz) main.append(bar)
      else main.querySelector('.frequency').before(bar)
      if(ask && !q.series && !q.open && !q.cancelled && !q.disputed) tutor=installQuestionBox(main,q,choices,ask,page.turns,master)
      const footer=document.createElement('p')
      footer.dataset.trainingStats=''
      function updateStats(){
        const rate=answered ? Math.round(100*correct/answered)+'%' : '—'
        footer.innerHTML=`👁️ EXIBIDAS ${answered+skipped.size}<br>✅ ACERTOS ${correct} (${rate})<br>❌ ERROS ${answered-correct}<br>⏭️ PULADAS ${skipped.size}`
      }
      main.append(footer)
      updateStats()
      if(page.selected!==undefined) feedback(page.selected)
    }
    navigate(()=>show(0))
  }
  home()
  dialog.showModal()
  if(master && privateTraining) void loadTraining()
  async function loadTraining(){
    if(trainingState==='failed'){
      trainingState='loading'
      home()
    }
    try{
      let rows
      if(remote?.practiceBooks){
        try{
          rows=await trainingCatalog(remote.practiceBooks,true,groups,bank,updateOpening)
        }catch(error){
          if(!courseFile?.questions || error.catalog || [401,403].includes(error.status) || error.name==='AbortError' || !dialog.isConnected) throw error
        }
      }
      const data=courseFile?.questions ? await courseFile.questions().catch(error=>{
        if(!rows || [401,403].includes(error.status)) throw error
        return null
      }) : null
      if(!rows) rows=courseTraining(data,groups,bank)
      if(courseFile?.papers){
        const papers=parsePapers(await courseFile.papers(),data?.paperNotes)
        const known=new Set([...bank,...rows].filter(q=>q.prompt).map(q=>promptKey(q.prompt)))
        const indexed=new Set(rows.map(q=>q.methodId).filter(Boolean))
        for(const [index,paper] of papers.entries()){
          for(const q of paper){
            q.topic=masterPapers[index][q.number-1]
            if(!groups.has(q.topic)) throw Error('Tema inválido')
            const key=promptKey(q.prompt)
            if(!uniquePaperNumbers[index].has(q.number) || known.has(key) || (indexed.size && indexed.has(await promptHash(q)))){
              // Disponível só para consultar tentativas antigas.
              questionIndex.set(q.id,q)
              continue
            }
            known.add(key)
            rows.push(q)
          }
        }
      }
      if(!dialog.isConnected) return
      for(const q of rows){
        if(questionIndex.has(q.id)) continue
        // Versões anteriores guardavam respostas sem gabarito como puladas.
        if(q.pending && log.pending.has(String(q.id))) log.defer(q,log.seen.get(String(q.id)))
        bank.push(q)
        groups.get(q.topic).items.push(q)
        questionIndex.set(q.id,q)
        counts.set(q.topic,counts.get(q.topic)+1)
        speeds.set(q,resolutionSpeed(q))
      }
      model=null
      trainingState='ready'
    }catch{
      trainingState='failed'
    }
    if(view==='home' && dialog.isConnected) home()
  }
  if(!master && trainingProfile && remote?.practiceBooks){
    void loadBZ().catch(()=>{ /* O menu permite tentar novamente. */ })
  }
  if(waitingHistory){
    void history.sync().finally(()=>{
      waitingHistory=false
      if(view==='home' && dialog.isConnected) home()
    })
  }else refresh()
  return dialog
}
