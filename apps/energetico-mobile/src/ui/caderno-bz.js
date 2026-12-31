// O conteúdo da BZ fica no OneDrive do aluno, fora do pacote público.
// A primeira opção interna é o gabarito. A tela usa as letras originais.
// Alguns cadernos têm só V/F ou quatro alternativas. As letras são as da fonte.
export function choiceLetter(index){
  let label=''
  for(let n=index+1;n>0;n=Math.floor((n-1)/26)) label=String.fromCharCode(65+(n-1)%26)+label
  return label
}

export const readingBook=id=>id.startsWith('leitura-')

function booleanValue(text){
  if(/^(?:v|verdadeiro|c|certo)$/i.test(text.trim())) return true
  if(/^(?:f|falso|e|errado)$/i.test(text.trim())) return false
}

function parseFormat(choices,answer,format,cancelled,disputed){
  if(!Array.isArray(choices) || !choices.every(validText)) return
  if(format==='open'){
    if(!choices.length && answer===null && !cancelled && !disputed) return {open:true,labels:[]}
    return
  }
  if(format!==undefined && !['choice','vf','study'].includes(format)) return
  if(choices.length<2) return
  if(!disputed && new Set(choices).size!==choices.length) return
  const labels=choices.map((_,i)=>choiceLetter(i))
  const truth=choices.map(booleanValue)
  const binary=choices.length===2 && new Set(truth).size===2 && !truth.includes(undefined)
  if(format==='vf' && !binary) return
  if(binary && typeof answer==='string' && /^(V|F|verdadeiro|falso)$/i.test(answer)){
    answer=labels[truth.indexOf(booleanValue(answer))]
  }
  const unkeyed=format==='study' && disputed && answer==='?'
  if(format==='study' && !unkeyed) return
  if(!labels.includes(answer) && !(cancelled && answer==='X') && !unkeyed) return
  return {labels,answer,binary,unkeyed}
}
const validText=value=>typeof value==='string' && value.trim().length>0

// Só separar o bloco quando todas as sequências da prova e a numeração coincidem.
function trueFalseSeries(prompt,choices,index){
  const sequences=choices.map(text=>text.toUpperCase().replace(/[()\s,;.:/‐‑–—-]|\bE\b/g,''))
  const key=sequences[index]
  if(!key || !/^[VF]{2,}$/.test(key) || !sequences.every(s=>s.length===key.length && /^[VF]+$/.test(s))) return
  const roman=[...prompt.matchAll(/(?:^|[^\w(])(I{1,3}|IV|V|VI{1,3}|IX|X)\)\s*/g)]
  const numbered=roman.length===key.length && roman.every((m,i)=>m[1]===['I','II','III','IV','V','VI','VII','VIII','IX','X'][i])
  const markers=numbered ? roman : [...prompt.matchAll(/\(\s*\)\s*/g)]
  if(markers.length!==key.length) return
  const items=markers.map((m,i)=>{
    const statement=prompt.slice(m.index+m[0].length,markers[i+1]?.index)
    return statement.replace(/\(\s*\)\s*$/,'').trim()
  })
  if(!items.every(validText)) return
  return {key,items,stem:prompt.slice(0,markers[0].index).trim()}
}

export function practiceOrigin(id){
  if(id.startsWith('ma-enauti-')) return 'eNauti'
  if(id.startsWith('ma-autoral-')) return 'Mestre Amador · Autoral'
  return 'BZ'
}

export function parseBZ(data){
  if(Array.isArray(data)) return parseBook(data,'01','Caderno BZ')
  const books=data?.books
  if(!Array.isArray(books) || !books.length || new Set(books.map(book=>book.id)).size!==books.length)
    throw Error('Coleção inválida')
  return books.flatMap(({id,title,rows})=>{
    if(typeof id!=='string' || !/^[a-z0-9-]{1,60}$/.test(id) || !validText(title)) throw Error('Identificação inválida')
    return parseBook(rows,id,title)
  })
}

// O primeiro caderno traz a análise dentro do comentário, na ordem impressa.
function splitComment(note,choices,answer){
  const parts=[...note.matchAll(/(?:^|\n)\s*·?\s*([A-E])\s*\((?:in)?correta|\b(IV|I{1,3})\s*\([VF]\)/gi)]
  const explanations=new Map()
  for(const [i,match] of parts.entries()){
    const text=note.slice(match.index,parts[i+1]?.index).split(/\n\s*Logo,/i)[0].trim()
    explanations.set(match[1] || match[2],text.replace(/^·\s*/,''))
  }
  const letters=Array.from('ABCDE',letter=>explanations.get(letter))
  if(letters.every(Boolean)) return letters
  const statements=['I','II','III','IV'].filter(key=>explanations.has(key))
  if(!statements.length || !choices.every(text=>/\b(?:IV|I{1,3}|todas|nenhuma)\b/i.test(text))) return
  function included(text){
    return /todas/i.test(text) ? statements : text.match(/\b(?:IV|I{1,3})\b/g) || []
  }
  const expected=included(choices['ABCDE'.indexOf(answer)])
  return choices.map(text=>{
    const selected=included(text)
    const differences=statements.filter(key=>expected.includes(key)!==selected.includes(key))
    return (differences.length ? differences : statements).map(key=>explanations.get(key)).join('\n')
  })
}

export function parseBZRow({id,title,rows}){
  if(!/^[a-z0-9-]{1,60}$/.test(id) || !validText(title) || rows?.length!==1) throw Error('Bloco inválido')
  return parseBook(rows,id,title,true)[0]
}

function parseBook(rows,id,topic,partial=false){
  if(!Array.isArray(rows) || !rows.length || rows.length>500) throw Error('Caderno inválido')
  return rows.map(({number,kind,title,prompt,format,choices,answer,note,reference,reasons,subject,subtopic,cancelled=false,disputed=false,figures=[],solutionFigures=[],choiceFigures={}},i)=>{
    const mode=parseFormat(choices,answer,format,cancelled,disputed)
    const previous=i ? rows[i-1].number : 0
    if((readingBook(id) && !mode?.open) || !Number.isInteger(number) || number<=previous || (id==='01' && !partial && number!==i+1) ||
      ![kind,title,prompt,note,reference].every(validText) ||
      !mode) throw Error('Questão inválida · '+(i+1))
    const {labels,binary,open,unkeyed}=mode
    answer=mode.answer
    if(reasons===null || (Array.isArray(reasons) && (reasons.length===0 ||
      (reasons.length===choices.length && reasons.every(text=>typeof text==='string' && !text.trim()))))) reasons=undefined
    if(reasons!==undefined && (!Array.isArray(reasons) || reasons.length!==choices.length || !reasons.every(validText)))
      throw Error('Comentários incompletos')
    if(typeof cancelled!=='boolean' || typeof disputed!=='boolean' || (cancelled && disputed) || (disputed && !unkeyed && !reasons) || (open && reasons)) throw Error('Situação inválida')
    const validFigure=figure=>figure && validText(figure.alt) && typeof figure.data==='string' &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(figure.data)
    if(!Array.isArray(figures) || !figures.every(validFigure) ||
      !Array.isArray(solutionFigures) || !solutionFigures.every(validFigure) || !choiceFigures || Array.isArray(choiceFigures) ||
      typeof choiceFigures!=='object' || Object.entries(choiceFigures).some(([letter,images])=>
        !labels.includes(letter) || !Array.isArray(images) || !images.every(validFigure)))
      throw Error('Figura inválida · '+number)
    if(id!=='01' && ![subject,subtopic].every(validText))
      throw Error('Assunto ou subtema ausente')
    if(!reasons && id==='01' && choices.length===5 && !unkeyed && answer!=='X') reasons=splitComment(note,choices,answer)
    const options=choices.map((choice,index)=>{
      const text=binary && /^(v|f)$/i.test(choice.trim()) ? (booleanValue(choice)?'Verdadeiro':'Falso') : choice
      return [text,(answer==='X' || labels[index]===answer) ? note : '',labels[index]]
    })
    const correct=options[labels.indexOf(answer)]
    const series=cancelled || disputed || binary || open ? undefined : trueFalseSeries(prompt,choices,labels.indexOf(answer))
    return {
      id:'bz.caderno.'+id+'.'+number,number,topic:subject || topic,bookId:id,answer,open,binary,series,unkeyed,study:Boolean(open || readingBook(id)),note,cancelled,disputed,reasons,subtopic,bookTitle:topic,origin:practiceOrigin(id),course:true,bz:true,figures,solutionFigures,choiceFigures,
      prompt:[title,kind,prompt].join('\n\n'),source:reference,
      seriesPrompt:series ? [title,kind,series.stem].filter(Boolean).join('\n\n') : undefined,
      options:correct ? [correct,...options.filter(item=>item!==correct)] : options
    }
  })
}

export function bzMenu(parent,load,score,launch){
  const book=document.createElement('details')
  book.className='filters'
  const summary=document.createElement('summary')
  summary.textContent='Caderno BZ'
  book.append(summary)
  parent.before(book)
  const status=document.createElement('small')
  status.setAttribute('role','status')
  book.append(status)
  let busy=false
  const file=document.createElement('input')
  file.type='file'
  file.accept='.json,application/json'
  file.hidden=true
  file.setAttribute('aria-label','Abrir arquivo do caderno BZ')
  book.append(file)
  file.onchange=()=>{if(file.files[0]) void openBook(file.files[0])}
  book.ontoggle=()=>{if(book.open) void openBook()}
  async function openBook(localFile){
    if(!book.open || busy || book.querySelector('button')) return
    busy=true
    status.textContent='Carregando questões…'
    try{
      const questions=await load(localFile)
      if(!book.isConnected) return
      file.hidden=true
      const scored=questions.filter(q=>!q.cancelled && !q.disputed && !q.study)
      const errors=scored.filter(q=>score[q.id]===false)
      const answered=scored.filter(q=>q.id in score).length
      status.textContent=answered+' de '+scored.length+' respondidas no app · '+(answered-errors.length)+' acertos'
      const books=new Map()
      for(const q of questions){
        if(!books.has(q.bookId)) books.set(q.bookId,[])
        books.get(q.bookId).push(q)
      }
      function action(text,items){
        const button=document.createElement('button')
        button.textContent=text
        button.onclick=()=>launch(items)
        book.append(button)
      }
      if(books.size>1){
        for(const items of books.values()){
          const valid=items.filter(q=>!q.cancelled && !q.disputed && !q.study)
          const count=valid.filter(q=>q.id in score).length
          const unscored=items.length-valid.length
          action(items[0].bookTitle+' · '+count+'/'+valid.length+(unscored?' · '+unscored+' sem pontuação':''),items)
        }
      }else action('Resolver em ordem · '+questions.length+' questões',questions)
      const pending=scored.filter(q=>!(q.id in score))
      if(answered && pending.length) action('Continuar · '+pending.length+' pendentes',pending)
      if(errors.length) action('Revisar erros da BZ ('+errors.length+')',errors)
    }catch{
      status.textContent=localFile?'Arquivo inválido. Selecione outro caderno.':'Não foi possível abrir o caderno online. Abra o arquivo JSON ou feche e tente novamente.'
      file.value=''
      file.hidden=false
    }finally{busy=false}
  }
}
