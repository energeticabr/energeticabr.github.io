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
  transp: ['Transpetro 2023', 'Cesgranrio · Segundo Oficial de Náutica · Prova 9 · Conhecimentos específicos', "https://arquivos.qconcursos.com/prova/arquivo_prova/101244/cesgranrio-2023-transpetro-segundo-oficial-de-nautica-20n-prova.pdf", "https://arquivos.qconcursos.com/prova/arquivo_gabarito/101244/cesgranrio-2023-transpetro-segundo-oficial-de-nautica-20n-gabarito.pdf", '(Segundo Oficial de Náutica-2023)']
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
    const rows = indexExam(code,material[code])
    return {code,name,edition,pdf,key,rows,active:rows.filter(q=>!q.annulled),archive:rows.filter(q=>q.annulled)}
  })
}

export function expandedBank(legacy){
  const exams=examLibrary()
  const original=caseStudies()
  const items=[...legacy,...exams.flatMap(exam=>exam.active),...original]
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
  element(note,'p',q.comment)
  if(q.number==='55' && q.collection==='dpc2011') element(note,'small','A alternativa E não aparece destacada na cópia da DPC. Este item foi corrigido pela regra 28 do RIPEAM.')
  if(q.collection==='cpa19' && q.number==='2.6') element(note,'small','O caderno repete a opção de 010° e 4 nós nas posições B e E.')
  const text = q.collection==='cpa19' && q.number==='2.7' ? 'O impresso repete a letra D. As teclas identificam as posições de A a E.' : ''
  if(text) element(note,'small',text)
  sources(note,{...q,code:q.collection})
}

export function collectionMenu(main,exams,original,score,start,training){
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
      const node=action(numbers,q.number,()=>start([q],true))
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
  const more=pack('Marinha e outros concursos',size(extra)+' questões de náutica')
  element(more,'small','As identificações seguem os cadernos. O recorte da Transpetro abrange as questões 21 a 70. O de Capitão-Amador inclui as partes 2 e 3.')
  action(more,'Misturar provas de náutica',()=>start(extra.flatMap(exam=>exam.active)))
  for(const exam of extra) addBook(more,exam)
  const study=action(list,'Questões autorais da bibliografia',()=>start(original))
  study.className='studies'
  element(study,'small',original.length+' autorais · Bibliografia da NORMAM-311/DPC, anexo 2-B')
  const legacy=action(list,'Exercícios e associações',()=>start(training))
  legacy.setAttribute('data-original-bank','')
  element(legacy,'small',training.length.toLocaleString('pt-BR')+' questões do banco inicial')
  element(list,'h2','Treinar por tema')
}
