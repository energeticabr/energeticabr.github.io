// O conteúdo da BZ fica no OneDrive do aluno, fora do pacote público.
// A primeira opção interna é o gabarito. A tela usa as letras originais.
const letters='ABCDE'
const validText=value=>typeof value==='string' && value.trim().length>0

export function parseBZ(rows){
  if(!Array.isArray(rows) || !rows.length || rows.length>70) throw Error('Caderno inválido')
  return rows.map(({number,kind,title,prompt,choices,answer,note,reference},i)=>{
    if(number!==i+1 || ![kind,title,prompt,note,reference].every(validText) ||
      !Array.isArray(choices) || choices.length!==5 || new Set(choices).size!==5 ||
      !choices.every(validText) || ![...letters].includes(answer)) throw Error('Questão inválida · '+(i+1))
    const options=choices.map((choice,index)=>[choice,letters[index]===answer?note:'',letters[index]])
    const correct=options[letters.indexOf(answer)]
    return {
      id:'bz.caderno.01.'+number,number,topic:'Caderno BZ',origin:'BZ',course:true,bz:true,
      prompt:[title,kind,prompt].join('\n\n'),source:reference,
      options:[correct,...options.filter(item=>item!==correct)]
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
      const errors=questions.filter(q=>score[q.id]===false)
      const answered=questions.filter(q=>q.id in score).length
      status.textContent=answered+' de '+questions.length+' respondidas no app · '+(answered-errors.length)+' acertos'
      function action(text,items){
        const button=document.createElement('button')
        button.textContent=text
        button.onclick=()=>launch(items)
        book.append(button)
      }
      action('Resolver em ordem · '+questions.length+' questões',questions)
      const pending=questions.filter(q=>!(q.id in score))
      if(answered && pending.length) action('Continuar · '+pending.length+' pendentes',pending)
      if(errors.length) action('Revisar erros da BZ ('+errors.length+')',errors)
    }catch{
      status.textContent=localFile?'Arquivo inválido. Selecione outro caderno.':'Não foi possível abrir o caderno online. Abra o arquivo JSON ou feche e tente novamente.'
      file.value=''
      file.hidden=false
    }finally{busy=false}
  }
}
