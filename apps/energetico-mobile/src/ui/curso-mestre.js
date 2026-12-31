// Somente o aluno carrega o caderno. Não envie os textos ao tutor ou ao histórico remoto.
const letters='ABCDE'

// Cada questão mantém seu próprio ID, mesmo que mude de posição no caderno.
export function courseTraining(data,topics,bank,partial=false){
  if(data?.version!==1 || !Array.isArray(data.items) || (!data.items.length && !partial)) throw Error('Banco incompleto')
  const normalize=text=>text.normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim()
  const prompts=new Set(bank.map(q=>normalize(q.prompt)))
  const ids=new Set()
  const rows=[]
  // Versões anteriores leem apenas items. A revisão com gabarito mantém o mesmo ID.
  const study=data.study ?? []
  if(!Array.isArray(study) || study.some(row=>row.key!==null)) throw Error('Material de estudo inválido')
  const graded=data.items.length
  for(const [index,{id,topic,prompt,answers,key,solution,reasons,reviewNote,difficulty,figure,adapted}] of [...data.items,...study].entries()){
    const pending=index>=graded
    if(!/^ma\.enauti\.[a-z0-9.-]+$/.test(id) || ids.has(id) || !topics.has(topic) ||
      !['Fácil','Média','Difícil'].includes(difficulty) ||
      typeof prompt!=='string' || !prompt.trim() || typeof solution!=='string' || !solution.trim() ||
      !Array.isArray(answers) || answers.length<2 || answers.length>5 ||
      !answers.every(a=>typeof a==='string' && a.trim()) || new Set(answers.map(normalize)).size!==answers.length ||
      (!pending && (!Number.isInteger(key) || key<0 || key>=answers.length)) ||
      (figure && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(figure))) throw Error('Questão de treino inválida')
    ids.add(id)
    if(!partial && prompts.has(normalize(prompt)) && !figure) continue
    prompts.add(normalize(prompt))
    const explanation=solution.replaceAll('\\n','\n').trim()
    const detailed=Array.isArray(reasons) && reasons.length===answers.length &&
      reasons.every(reason=>typeof reason==='string' && reason.trim())
    const options=answers.map((text,i)=>{
      if(pending) return [text,explanation,letters[i]]
      const why=reviewNote && !detailed ? '' : detailed ? reasons[i].replaceAll('\\n','\n').trim() : explanation
      return [text,why,letters[i]]
    })
    if(!pending) options.unshift(...options.splice(key,1))
    rows.push({id,topic,prompt,options,difficulty,figure,reviewNote,source:solution.split('\n')[0],pending,origin:pending ? 'eNauti · sem correção' : adapted ? 'eNauti · alternativas adaptadas' : 'Mestre Amador · eNauti',enauti:true})
  }
  return rows
}
export function parsePapers(papers,comments=[]){
  if(!Array.isArray(papers)||papers.length!==3) throw Error('Esperados três simulados')
  return papers.map((rows,index)=>{
    if(!Array.isArray(rows)||rows.length!==40) throw Error('Caderno incompleto')
    const title='Simulado eNauti '+(index+1)
    return rows.map(([prompt,answers,key],i)=>{
      if(typeof prompt!=='string' || !prompt.trim() || !Array.isArray(answers) || answers.length!==5 ||
        new Set(answers).size!==5 || !answers.every(a=>typeof a==='string' && a.trim()) ||
        !letters.split('').includes(key)) throw Error('Questão inválida')
      const number=i+1
      const chart=number<=4
      const notes=['Confira a escala de latitudes e as referências visuais da carta.',
        'Confronte a posição com as feições e os setores indicados na carta.',
        'Confira as coordenadas e a unidade da escala.','Confira a direção e os dados fornecidos pela carta.']
      const explanation=index===2 && number===16
        ? 'O gabarito imprime B, mas o texto corresponde a E. A marcação pela proa ou popa evidencia o afastamento lateral e a do través indica o deslocamento longitudinal. Por isso o treino aceita E.'
        : 'Gabarito do curso · '+key+'. '+answers[letters.indexOf(key)]
      const review=comments?.[index]?.[i]
      const matches=typeof review?.note==='string' && review.note.trim() && review.key===key && review.prompt===prompt && review.answers?.length===answers.length &&
        answers.every((text,j)=>text===review.answers[j])
      const options=answers.map((text,j)=>{
        const reason=matches ? review.reasons?.[j] : explanation
        return [text,typeof reason==='string' ? reason : '',letters[j]]
      })
      const correct=options[letters.indexOf(key)]
      return {id:'ma.curso.'+(index+1)+'.'+number,topic:title,prompt,course:true,number,reviewNote:matches ? [review.note,index===2 && number===16 ? explanation : null].filter(Boolean).join(" ") : undefined,
        origin:'eNauti · Questão '+number,source:title+' · Questão '+number+(chart?' · Use a carta do curso. '+notes[i]:''),
        options:[correct,...options.filter(o=>o!==correct)]}
    })
  })
}

export function courseChoices(q){
  return [...q.options].sort((a,b)=>a[2].length-b[2].length || a[2].localeCompare(b[2]))
}

// Registre as letras originais. O histórico só revela o caderno e o resultado.
export function courseAttempt(question){
  return {...question,prompt:question.enauti ? question.topic+' · eNauti' : question.topic+' · Questão '+question.number,
    options:question.options.map(option=>[option[2]])}
}
