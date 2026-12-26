import { completeBank, distribution } from './pscpp/banco.js'
import { programURL,bibliographyURL,reserve } from './pscpp/recorte.js'
import recent from './recortes-marinha.json' with { type:'json' }
import { classify,inProgram } from './pscpp/recorte.js'
import material from './provas-praticagem.json' with { type:'json' }
import { caseStudies } from './autorais-pscpp.js'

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
  return rows.map(([number, letter, page, topic, stem, texts, comment])=>{
    const id = code+'-'+number
    const caption = name+' · Questão '+number
    const source = name+' · '+edition+' · Questão '+number+' · p. '+page
    const scan = './praticagem/'+id.replace('-', '/')+'.webp'
    const common = {id, number, origin, prompt:caption, topic, source, scan, stem, letter,
      collection:code, pdf:pdf+'#page='+page, key}
    if (letter==='-') return {...common, annulled:true, options:[]}
    const answer = 'ABCDE'.indexOf(letter)
    // Gabarito na primeira posição para compatibilidade com a correção e o SharePoint.
    // A letra permanece vinculada à posição original da alternativa no fac-símile.
    const options = Array.from('ABCDE',(label,i)=>{
      const title = label+' · '+texts[i]
      return [title, i===answer ? comment : "Compare a alternativa "+label+" com a "+letter+". "+comment, label]
    })
    return {...common, options:[options[answer], ...options.filter((_,i)=>i!==answer)], comment}
  })
}

export function examLibrary(){
  return Object.entries(exams).map(([code,[name,edition,pdf,key]])=>{
    const rows = indexExam(code,material[code] ?? recent[code]).filter(inProgram).map(classify)
    return {code,name,edition,pdf,key,rows,active:rows.filter(q=>!q.annulled),archive:rows.filter(q=>q.annulled)}
  })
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

export function expandedBank(legacy){
  const exams=examLibrary()
  const original=caseStudies()
  const items=[...legacy,...exams.flatMap(exam=>exam.active),...original]
  // O lote complementar não desloca itens nem altera os IDs das tentativas.
  const base=items.filter(q=>!/^ca2[2-5][ab]$/.test(q.collection))
  const drills=completeBank(base,exams)
  items.push(...drills)
  return {exams,original,items,drills}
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

function action(parent, title, fn){
  const item=element(parent,'button',title)
  item.type='button'
  item.onclick=fn
  return item
}

function picture(parent,q) {
  const frame=element(parent,'div','','sheet')
  const page=element(frame,'img','')
  page.alt=q.prompt+' · '+q.stem
  page.onerror=()=>{frame.hidden=true;reading.open=true}
  page.src=q.scan
  const reading=element(parent,'details','')
  element(reading,'summary','Ler em texto')
  element(reading,'p',q.stem)
  if(!q.annulled){
    for (const [answer] of displayOptions(q)) element(reading,'p',answer)
    element(reading,'small','Transcrição de apoio. Para conferir símbolos, tabelas e fórmulas, use a reprodução da prova.')
  }
  if(q.collection==='cpa19' && ['2.5','2.6','2.7','2.8'].includes(q.number)){
    element(reading,'small','Use as informações do radar acima. Os dois instantes estão separados por seis minutos, ou 0,1 h.')
  }
  frame.tabIndex=0
  frame.setAttribute('role','button')
  frame.setAttribute('aria-label','Ampliar ou reduzir a questão')
  frame.setAttribute('aria-pressed','false')
  frame.onclick=()=>{
    const wide=frame.classList.toggle('wide')
    frame.setAttribute('aria-pressed',String(wide))
    if (!wide) frame.scrollLeft=0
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
  element(area,'small','Toque na prova para ampliar ou reduzir. Deslize para ler.')
  picture(area,q)
}

export function resultsNote(main,q,chosen){
  const note=element(main,'article','','note')
  const answer=q.options[0]
  element(note,'b',q.collection==='dpc2011' && q.number==='55' ? 'Resolução · RIPEAM' : 'Correção da prova')
  if(answer!==chosen) element(note,'p','Sua resposta · '+chosen[0])
  element(note,'p','Resposta correta · '+answer[0])
  for (const [title,why,label] of displayOptions(q)){
    const right=label===answer[2]
    const box=element(note,'div','','reason '+(right?'correct':'incorrect'))
    element(box,'b',(right?'✓ Correta · ':'✗ Incorreta · ')+title)
    element(box,'span',why)
  }
  if(q.number==='55' && q.collection==='dpc2011') element(note,'small','A alternativa E não aparece destacada na cópia da DPC. Este item foi corrigido pela regra 28 do RIPEAM.')
  if(q.collection==='cpa19' && q.number==='2.6') element(note,'small','O caderno repete a opção de 010° e 4 nós nas posições B e E.')
  const text = q.collection==='cpa19' && q.number==='2.7' ? 'O impresso repete a letra D. As teclas identificam as posições de A a E.' : ''
  if(text) element(note,'small',text)
  sources(note,{...q,code:q.collection})
}

export function collectionMenu(main,exams,original,score,start,training,drills){
  const section=main.querySelector('section')
  const list=document.createElement('aside')
  section.before(list)
  function pack(title, count, opened=false){
    const group=element(list,'details','')
    const summary=element(group,'summary',title)
    element(summary,'small',count)
    group.open=opened
    return group
  }
  function addBook(parent,exam){
    const {name,edition,active,archive,rows}=exam
    const btn=action(parent,name,()=>start(active,true))
    element(btn,'small',edition)
    const done=active.filter(q=>q.id in score).length
    element(btn,'small',done+' de '+active.length+' respondidas'+(archive.length?' · '+archive.length+' anuladas':''))
    const select=element(parent,'details','')
    element(select,'summary','Ir direto à questão')
    const numbers=element(select,'div','','numbers')
    for(const q of rows){
      const node=action(numbers,q.number,()=>start(active,true,false,q))
      node.title=q.prompt
      if(q.annulled){
        node.className='void'
        node.onclick=()=>{
          const area=element(select,'article','','archive')
          numbers.after(area)
          for(const prev of select.querySelectorAll('article')) if(prev!==area) prev.remove()
          element(area,'b',q.origin)
          element(area,'p','Questão '+q.number+' · Anulada')
          element(area,'small',q.collection==='dpc2012'?'A banca indicou um erro na afirmativa IV. Consulte o item sem registrar resposta.':q.stem)
          picture(area,q)
          link(area,'Ver registro da DPC ↗',q.pdf)
          if(q.collection==='dpc2008') link(area,'Transcrição de 2008 no fórum de praticagem · fonte não oficial ↗','https://forum.opraticantedepratico.com/viewtopic.php?t=521')
          area.scrollIntoView({block:'nearest'})
        }
      } else if (q.id in score) {
        node.className=score[q.id]?'yes':'no'
        node.textContent+=(score[q.id]?' ✓':' ×')
      }
      node.setAttribute('aria-label',q.prompt+(q.annulled?' · Anulada':q.id in score?score[q.id]?' · Acerto':' · Erro':''))
    }
    sources(select,exam)
  }
  const official=exams.filter(e=>e.code.startsWith('dpc'))
  const extra=exams.filter(e=>!e.code.startsWith('dpc'))
  const size=arr=>arr.reduce((sum,e)=>sum+e.active.length,0)
  const voidCount=official.reduce((count,exam)=>count+exam.archive.length,0)
  const previous=pack('Provas de Praticante de Prático',size(official)+' válidas · '+voidCount+' anuladas para consulta')
  element(previous,'small','Ordem e letras originais. As anuladas ficam em cinza no índice e não afetam o histórico. Use o gabarito da época ao estudar normas antigas.')
  action(previous,'Sortear só questões do PSCPP',()=>start(official.flatMap(exam=>exam.active)))
  for(const exam of official) addBook(previous,exam)
  const more=pack('Marinha e outros concursos',size(extra)+' questões selecionadas')
  element(more,'small','Seleção por assunto · os números correspondem aos cadernos originais. Confira a norma vigente ao rever questões antigas.')
  action(more,'Sortear outras provas',()=>start(extra.flatMap(exam=>exam.active)))
  const captains=extra.filter(e=>e.code.startsWith('ca2'))
  action(more,'Capitão-Amador · 2022 a 2025',()=>start(captains.flatMap(e=>e.active)))
  element(more,'small','100 questões com gabarito · duas provas por ano, nas edições de 2022 a 2025.')
  for(const exam of [...extra].reverse()) addBook(more,exam)
  const {historical,dedicated,slots,targets,history}=distribution(exams)
  const scope=pack('Programa e distribuição','Anexos 2-A e 2-B · DPC · abril de 2026')
  element(scope,'small',slots.toLocaleString('pt-BR')+' vagas de treino proporcionais às '+historical+' questões válidas dos quatro cadernos PSCPP no recorte. Estabilidade soma-se a Arte naval, Correntes a Navegação e Inglês marítimo a Comunicações.')
  element(scope,'small',dedicated.toLocaleString('pt-BR')+' vagas adicionais para assuntos destacados na revisão, inclusive direito processual. É uma escolha de estudo. O edital definirá o conteúdo e os pesos da prova.')
  element(scope,'small','Cada linha mostra a incidência no recorte e a quantidade no treino. Itens de direito processual foram reclassificados por assunto.')
  for(const [topic,n] of [...targets].sort((a,b)=>b[1]-a[1])){
    const row=element(scope,'div',topic,'quota')
    element(row,'b',(history.get(topic)??0)+' → '+n.toLocaleString('pt-BR'))
  }
  element(scope,'small','Reserva de estudo · '+Object.entries(reserve).map(([topic,n])=>topic+' +'+n).join(' · '))
  element(scope,'small','As questões CODEX incluem variações de cenários numéricos e associações de casos. A prova original mostra o cargo e o ano.')
  element(scope,'small','As 100 questões adicionais da Marinha entram além das 16 mil dessa distribuição.')
  const officialLinks=element(scope,'nav','','program')
  link(officialLinks,'Programa da DPC ↗',programURL)
  link(officialLinks,'Bibliografia ↗',bibliographyURL)
  const menu=action(list,'Exercícios do programa revisado',()=>start(drills))
  menu.className='studies updates'
  element(menu,'small',drills.length.toLocaleString('pt-BR')+' exercícios CODEX · cenários e cálculos')
  const study=action(list,'Questões autorais da bibliografia',()=>start(original))
  study.className='studies'
  element(study,'small',original.length+' autorais · Bibliografia da NORMAM-311/DPC, anexo 2-B')
  const legacy=action(list,'Exercícios e associações',()=>start(training))
  legacy.setAttribute('data-original-bank','')
  element(legacy,'small',training.length.toLocaleString('pt-BR')+' questões do banco inicial')
  element(list,'h2','Treinar por tema')
}
