import { completeBank } from './pscpp/banco.js'
import { createPinchZoom } from '../web/pinch-zoom.js'
import comments from './pscpp/comentarios.json' with { type:'json' }
import { focusedCases } from './pscpp/avancadas.js'
import { difficulty } from './pscpp/niveis.js'
import { programURL,bibliographyURL } from './pscpp/recorte.js'
import supplement from './complemento-marinha.json' with { type:'json' }
import recent from './recortes-marinha.json' with { type:'json' }
import { classify,inProgram } from './pscpp/recorte.js'
import material from './provas-praticagem.json' with { type:'json' }
import { caseStudies } from './autorais-pscpp.js'
import { bz2027 } from './pscpp/bz-2027.js'

const dpc = 'https://www.marinha.mil.br/dpc/processo-seletivo'
const exams = {
  dpc2006: ['PSCPP 2006', 'DPC · Prova escrita', "https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/processo-selecao/prova_escrita_2006.pdf", dpc, '(Praticante de Prático-2006)'],
  dpc2008: ['PSCPP 2008', 'DPC · Prova escrita', "https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/processo-selecao/prova_escrita_2008.pdf", dpc, '(Praticante de Prático-2008)'],
  dpc2011: ['PSCPP 2011', 'DPC · Prova amarela', "https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/processo-selecao/prova_escrita_2011.pdf", dpc, '(Praticante de Prático-2011)'],
  dpc2012: ['PSCPP 2012', 'DPC · Prova rosa', "https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/processo-selecao/PROVAROSA2012-GABARITODEFINITIVO-22FEV2013.pdf", dpc, '(Praticante de Prático-2012)'],
  mb15: ['Marinha · QC-CA 2015', 'Ciências Náuticas · Náutica · Amarela', "https://arquivos.qconcursos.com/prova/arquivo_prova/45188/marinha-2015-quadro-complementar-segundo-tenente-eletronica-e-sistemas-de-armas-ciencias-nauticas-prova.pdf","https://arquivos.qconcursos.com/prova/arquivo_gabarito/45191/marinha-2015-quadro-complementar-segundo-tenente-sistema-de-armas-engenharia-gabarito.pdf", '(Segundo-Tenente QC-CA-2015)'],
  cpa19: ['Marinha · Capitão-Amador II/2019', 'DPC · Navegação, segurança e meteorologia', "https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/1-PROVA_E_GABARITO-CPA-II-2019.pdf", null, '(Capitão-Amador-2019)'],
  transp: ['Transpetro 2023', 'Cesgranrio · Segundo Oficial de Náutica · Prova 9 · Conhecimentos específicos', "https://arquivos.qconcursos.com/prova/arquivo_prova/101244/cesgranrio-2023-transpetro-segundo-oficial-de-nautica-20n-prova.pdf", "https://arquivos.qconcursos.com/prova/arquivo_gabarito/101244/cesgranrio-2023-transpetro-segundo-oficial-de-nautica-20n-gabarito.pdf", '(Segundo Oficial de Náutica-2023)'],
  cpa23:['Marinha · Capitão-Amador II/2023','DPC · CIAGA · Recorte do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA2_PROVA_2023.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA2_GABARITO_2023.pdf','(Capitão-Amador-2023)'],
  cpa24:['Marinha · Capitão-Amador II/2024','DPC · CIAGA · Recorte do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA2_PROVA_2024.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA2_GABARITO2024.pdf','(Capitão-Amador-2024)'],
  tm10:['Tribunal Marítimo 2010','Marinha · ESPP · Direito Marítimo · Gabarito após recursos','https://www.marinha.mil.br/tm/sites/www.marinha.mil.br.tm/files/2025-05/Prova-Gabaritos-Direito-Maritimo-2010.pdf',null,'(Direito Marítimo – Tribunal Marítimo-2010)'],
  ca22a:['Marinha · Capitão-Amador I/2022','DPC · prova I · itens do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-01/PROVA-CPA-1-2022_0.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/Gabarito_final-CPA-1-2022.pdf','(Capitão-Amador-2022)'],
  ca22b:['Marinha · Capitão-Amador II/2022','DPC · prova II · itens do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/PROVA_PS-CPA-II-2022.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/PS-CPA-II-2022-Gabarito_Final.pdf','(Capitão-Amador-2022)'],
  ca23a:['Marinha · Capitão-Amador I/2023','DPC · prova I · itens do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-01/PROVA_PS-CPA-I-2023.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA1_GABARITO_2023.pdf','(Capitão-Amador-2023)'],
  ca24a:['Marinha · Capitão-Amador I/2024','DPC · prova I · itens do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA1_PROVA_2024.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-02/CPA1_GABARITO_2024.pdf','(Capitão-Amador-2024)'],
  ca25a:['Marinha · Capitão-Amador I/2025','DPC · prova I · itens do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-04/Prova-CPA-I-2025-REV-5.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-06/Gabarito_Final_CPA-I-2025_0.pdf','(Capitão-Amador-2025)'],
  ca25b:['Marinha · Capitão-Amador II/2025','DPC · prova II · itens do programa','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-08/Exame-CPA-II-2025.pdf','https://www.marinha.mil.br/dpc/sites/www.marinha.mil.br.dpc/files/2025-09/PS-CPA-II-2025-GABARITO-FINAL.pdf','(Capitão-Amador-2025)']
}

function indexExam(code, rows) {
  const [name, edition, pdf, key, origin] = exams[code]
  return rows.map(([number, letter, page, topic, stem, texts, hint])=>{
    const id = code+'-'+number
    const caption = name+' · Questão '+number
    const source = name+' · '+edition+' · Questão '+number+' · p. '+page
    const scan = './praticagem/'+id.replace('-', '/')+'.webp'
    const common = {id, number, origin, prompt:caption, topic, source, scan, stem, letter,
      collection:code, pdf:pdf+'#page='+page, key}
    if (letter==='-') return {...common, annulled:true, options:[]}
    const answer = 'ABCDE'.indexOf(letter)
    const reasons=comments[id]
    const comment=reasons?.[answer] ?? hint
    // Gabarito na primeira posição para compatibilidade com a correção e o SharePoint.
    // A letra permanece vinculada à posição original da alternativa no fac-símile.
    const options = Array.from('ABCDE',(label,i)=>{
      const title = label+' · '+texts[i]
      return [title, reasons?.[i] ?? hint, label]
    })
    return {...common, options:[options[answer], ...options.filter((_,i)=>i!==answer)], comment}
  })
}

export function examLibrary(){
  return Object.entries(exams).map(([code,[name,edition,pdf,key]])=>{
    const rows = indexExam(code,material[code] ?? recent[code])
    for(const q of indexExam(code,supplement[code] ?? [])) rows.push({...q,supplement:true})
    rows.sort((a,b)=>Number(a.number)-Number(b.number))
    const included=rows.filter(inProgram).map(classify)
    return {code,name,edition,pdf,key,rows:included,active:included.filter(q=>!q.annulled),archive:included.filter(q=>q.annulled)}
  })
}

export function frequencyLabel(count,total){
  const ratio=total ? count/total : 0
  return ratio===1?'Muito alta':ratio>=0.75?'Alta':ratio>=0.5?'Média':'Baixa'
}

// Cada edição válida do PSCPP conta uma vez por tema, independentemente
// da quantidade de questões daquele tema no caderno.
export function topicLikelihood(exams){
  const hits=new Map()
  let total=0
  for(const exam of exams){
    if(!/^dpc\d{4}$/.test(exam.code) || !exam.active.length) continue
    total++
    for(const topic of new Set(exam.active.map(q=>q.topic))){
      hits.set(topic,(hits.get(topic)??0)+1)
    }
  }
  return topic=>{
    const count=hits.get(topic)??0
    const label=frequencyLabel(count,total)
    return {label,count,total}
  }
}

export function officialByTopic(exams){
  const byTopic=new Map()
  for(const exam of exams){
    if(!/^dpc\d{4}$/.test(exam.code)) continue
    for(const q of exam.active){
      if(!byTopic.has(q.topic)) byTopic.set(q.topic,[])
      byTopic.get(q.topic).push(q)
    }
  }
  return byTopic
}

// Validação do acervo anterior, fora do treino publicado.
export function archivedBank(legacy){
  const original=caseStudies().filter(q=>!q.id.includes('-cen-')).map(classify)
  const exams=examLibrary()
  const items=[...legacy,...exams.flatMap(exam=>exam.active),...original]
  // O lote complementar não desloca itens nem altera os IDs das tentativas.
  const base=items.filter(q=>!/^ca2[2-5][ab]$/.test(q.collection))
  const drills=completeBank(base,exams)
  items.push(...drills,...focusedCases())
  for(const q of items) if(!q.scan && !q.difficulty) q.difficulty=difficulty(q)
  return {exams,original,items,drills}
}

export function expandedBank(){
  const exams=examLibrary()
  const original=caseStudies().map(classify)
  const items=[...exams.flatMap(exam=>exam.active),...original,...focusedCases(),...bz2027.map(classify)]
  for(const q of items) if(!q.scan && !q.difficulty) q.difficulty=difficulty(q)
  return {exams,original,items}
}

export function displayOptions(q,randomize){
  if (!q.scan) return randomize(q.options)
  return [...q.options].sort((a,b)=>a[2].localeCompare(b[2]))
}

function element(parent, tag, value, className){
  const el=document.createElement(tag)
  el.textContent=value
  if (className) el.className=className
  parent.append(el)
  return el
}


// Cada folha é também o limite dos eventos do gesto. Ao trocar de questão,
// nenhum ouvinte do zoom fica preso ao document da aplicação.
const viewers=new WeakMap()

function resizeSheet(frame,scale,focus){
  const rect=frame.getBoundingClientRect()
  const x=focus ? focus.clientX-rect.left : rect.width/2
  const y=focus ? focus.clientY-rect.top : rect.height/2
  const ratio=scale/Number(frame.dataset.zoom||1)
  const left=(frame.scrollLeft+x)*ratio-x
  const top=(frame.scrollTop+y)*ratio-y
  frame.dataset.zoom=String(scale)
  frame.classList.toggle('wide',scale>1)
  frame.setAttribute('aria-pressed',String(scale>1))
  frame.querySelector('img').style.width=(scale*100)+'%'
  frame.scrollLeft=scale>1 ? left : 0
  frame.scrollTop=scale>1 ? top : 0
}

export function setPaperZoom(frame,scale,focus){
  viewers.get(frame)?.destroy()
  const viewer=createPinchZoom({
    element:frame,documentRef:frame,initialZoom:scale,
    onZoom:(value,{midpoint})=>resizeSheet(frame,value,midpoint)
  })
  viewers.set(frame,viewer)
  resizeSheet(frame,viewer.getZoom(),focus)
}

function picture(parent,q) {
  const frame=element(parent,'div','','sheet')
  const page=element(frame,'img','')
  page.draggable=false
  page.alt=q.prompt+' · '+q.stem
  page.onerror=()=>{
    frame.hidden=true
    element(parent,'small','A imagem não carregou. Consulte a transcrição ou o caderno original.')
  }
  page.src=q.scan
  frame.tabIndex=0
  frame.setAttribute('role','button')
  frame.setAttribute('aria-label','Ampliar ou reduzir a questão')
  let pinched=false
  frame.addEventListener('touchstart',event=>{
    pinched=event.touches.length>1
  },{passive:true})
  frame.addEventListener('touchmove',event=>{
    if(event.touches.length>1) pinched=true
  },{passive:true})
  setPaperZoom(frame,1)
  frame.onclick=event=>{
    // O WebKit pode sintetizar um clique quando os dois dedos saem.
    if(pinched && event.detail) return
    const scale=viewers.get(frame).getZoom()>1 ? 1 : 3
    setPaperZoom(frame,scale,event.detail ? event : null)
  }
  frame.onkeydown=event=>{
    if(event.key==='Enter' || event.key===' '){ event.preventDefault(); frame.click() }
  }
}
function link(parent,title,url){
  const anchor=element(parent,'a',title)
  anchor.href=url
  anchor.target='_blank'
  anchor.rel='noopener noreferrer'
}
export function sources(parent,exam){
  const links=element(parent,'nav','')
  link(links,'Caderno original ↗',exam.pdf)
  if(exam.key) link(links,exam.code.startsWith('dpc')?'Arquivo DPC ↗':'Gabarito ↗',exam.key)
}

export function renderPaper(main,q){
  const header=main.querySelector('h1')
  header.className='examTitle'
  const area=document.createElement('article')
  header.after(area)
  const radar=q.collection==='cpa19' && ['2.5','2.6','2.7','2.8'].includes(q.number)
  const controls=element(area,'div','','paperTools')
  const original=element(controls,'details','','originalPaper')
  original.open=radar || /\b(figuras?|imagens?|imagem|ilustração|anexo|mapa|tabelas?|esquema|diagrama|croqui|gráfico|desenho|colunas|figures?|diagram|shown)\b/i.test(q.stem)
  element(original,'summary','Ver prova original')
  element(original,'small','Afaste ou aproxime dois dedos para ajustar o zoom. Arraste para ler ou toque para ampliar e ajustar à tela.')
  picture(original,q)
  if(radar) element(area,'small','Os dois instantes do radar estão separados por seis minutos (0,1 h).')
  element(area,'p',q.stem,'printedStem')
}

export function resultsNote(main,q,chosen){
  const note=element(main,'article','','note')
  const answer=q.options[0]
  element(note,'b',q.collection==='dpc2011' && q.number==='55' ? 'Resolução · RIPEAM' : 'Correção da prova')
  // A ordem das teclas e dos registros permanece a do caderno.
  const printed=displayOptions(q)
  const selected=printed.find(option=>option[2]===chosen[2])
  const order=[...new Set([answer,selected,...printed])]
  for (const [title,why,label] of order){
    const right=label===answer[2]
    const box=element(note,'div','','reason '+(right?'correct':'incorrect'))
    const role=right?'✓ Correta':chosen[2]===label?'✗ Sua resposta':'✗ Incorreta'
    element(box,'b',role+' · '+title)
    element(box,'span',why)
  }
  if(q.id==='transp-39'){
    const ref=element(note,'a','Segurança no reboque · Comprimento do cabo, p. 25 ↗')
    ref.href='https://www.peelports.com/media/r4unsl1o/mti01-towage-guidelines-v1.pdf#page=25'
    ref.rel='noopener noreferrer'
    ref.target='_blank'
  }
  if(q.number==='55' && q.collection==='dpc2011') element(note,'small','A alternativa E não aparece destacada na cópia da DPC. Este item foi corrigido pela regra 28 do RIPEAM.')
  if(q.collection==='cpa19' && q.number==='2.6') element(note,'small','O caderno repete a opção de 010° e 4 nós nas posições B e E.')
  const text = q.collection==='cpa19' && q.number==='2.7' ? 'O impresso repete a letra D. As teclas identificam as posições de A a E.' : ''
  if(text) element(note,'small',text)
  sources(note,{...q,code:q.collection})
}

export function subjectIndex(items,exams){
  const groups=new Map()
  for(const q of items){
    if(!q.topic || q.topic==='Arquivo') throw Error('Sem tema: '+q.id)
    if(!groups.has(q.topic)) groups.set(q.topic,{items:[],archive:[]})
    groups.get(q.topic).items.push(q)
  }
  const unknown=[]
  for(const q of exams.flatMap(exam=>exam.archive)){
    const group=groups.get(q.topic)
    if(group) group.archive.push(q)
    else unknown.push(q)
  }
  return {groups,unknown}
}

export function archiveNote(parent,q){
  const area=element(parent,'details','','archive')
  element(area,'summary',q.prompt+' · Anulada')
  element(area,'small',q.collection==='dpc2012'
    ? 'Atracação · Erro na afirmativa IV. A questão não conta pontos.'
    : q.collection==='dpc2008'
      ? 'Tema atribuído a partir da transcrição não oficial. O registro da DPC traz apenas o aviso de anulação.'
      : 'O registro da DPC não contém o enunciado. Não é possível confirmar o tema.')
  picture(area,q)
  element(area,'p',q.stem,'printedStem')
  link(area,'Registro da DPC ↗',q.pdf)
  if(q.collection==='dpc2008') link(area,'Transcrição de apoio ↗','https://forum.opraticantedepratico.com/viewtopic.php?t=521')
}

export function studyNotes(main,groups,unknown,occurrences){
  const list=element(main,'aside','')
  if(unknown.length){
    const archive=element(list,'details','')
    element(archive,'summary',unknown.length+' anuladas sem enunciado')
    for(const q of unknown) archiveNote(archive,q)
  }
  const scope=element(list,'details','')
  element(scope,'summary','Programa e distribuição')
  element(scope,'small','PSCPP (2006–2012) → Total no tema')
  for(const [topic,group] of groups){
    const row=element(scope,'div',topic,'quota')
    element(row,'b',(occurrences.get(topic)?.length??0)+' → '+group.items.length.toLocaleString('pt-BR'))
  }
  const nav=element(scope,'nav','','program')
  link(nav,'Programa da DPC ↗',programURL)
  link(nav,'Bibliografia ↗',bibliographyURL)
}
