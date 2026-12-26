// Somente o aluno carrega o caderno. Não envie os textos ao tutor ou ao histórico remoto.
const letters='ABCDE'
export function parsePapers(papers){
  if(!Array.isArray(papers)||papers.length!==3) throw Error('Esperados três simulados')
  return papers.map((rows,index)=>{
    if(!Array.isArray(rows)||rows.length!==40) throw Error('Caderno incompleto')
    const title=index===2?'Prova comentada · eNauti 3':'Simulado eNauti '+(index+1)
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
      const options=answers.map((text,j)=>[text,letters[j]===key ? explanation :
        'Compare sua escolha com a alternativa '+key+' da questão '+number+'.',letters[j]])
      const correct=options[letters.indexOf(key)]
      return {id:'ma.curso.'+(index+1)+'.'+number,topic:title,prompt,course:true,number,
        origin:'eNauti · Questão '+number,source:title+' · Questão '+number+(chart?' · Use a carta do curso. '+notes[i]:''),
        options:[correct,...options.filter(o=>o!==correct)]}
    })
  })
}

export function courseMenu(target,source,study){
  const menu=document.createElement('details')
  menu.innerHTML=`<summary style="cursor:pointer;padding:12px 0;font-weight:700">eNauti · 3 simulados · 120 questões</summary>
    <p>Tenha a carta náutica do curso à mão para as primeiras questões.</p>
    <div></div><button type="button">Responder no app</button><small role="status"></small>`
  target.after(menu)
  const status=menu.querySelector('small')
  const train=menu.querySelector('button')
  const links=[1,2,3].map(number=>{
    const link=document.createElement('a')
    link.textContent='Simulado '+number+' · PDF'
    link.target='_blank'
    link.rel='noopener noreferrer'
    link.style.cssText='display:block;padding:14px;margin:8px 0;border-radius:12px;background:#114965;color:white;text-align:center;font-weight:700'
    menu.querySelector('div').append(link)
    return link
  })
  let loaded=0
  menu.ontoggle=async ()=>{
    if(!menu.open || Date.now()-loaded<3000000) return
    status.textContent='Carregando PDFs…'
    const results=await Promise.allSettled(links.map(async (link,i)=>{
      link.href=await source.pdf(i+1)
    }))
    const failed=results.some(r=>r.status==='rejected')
    status.textContent=failed?'Feche e abra esta seção para tentar carregar os PDFs novamente.':''
    if(!failed) loaded=Date.now()
  }
  train.onclick=async ()=>{
    train.disabled=true
    try{
      const papers=parsePapers(await source.papers())
      if(target.isConnected) study(papers)
    }catch{
      status.textContent='Não foi possível carregar as questões. Tente novamente.'
    }finally{
      train.disabled=false
    }
  }
}

export function courseChoices(q){
  return [...q.options].sort((a,b)=>a[2].localeCompare(b[2]))
}

// Registre as letras originais. O histórico só revela o caderno e o resultado.
export function courseAttempt(question){
  return {...question,prompt:question.topic+' · Questão '+question.number,
    options:question.options.map(option=>[option[2]])}
}
