// Somente o aluno carrega o caderno. Não envie os textos ao tutor ou ao histórico remoto.
const letters='ABCDE'
export async function unlockCourse(packet,password){
  const raw=Uint8Array.from(atob(packet),c=>c.charCodeAt(0))
  if(raw.length<45 || raw.length>3000000) throw Error('Arquivo inválido')
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey'])
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:raw.slice(0,16),iterations:600000},
    material,{name:'AES-GCM',length:256},false,['decrypt'])
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(16,28)},key,raw.slice(28))
  return parsePapers(JSON.parse(new TextDecoder().decode(bytes)))
}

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

export function courseMenu(target,embedded,study){
  const host=target.getRootNode().host
  const form=document.createElement('form')
  form.innerHTML=`<details><summary style="cursor:pointer;padding:12px 0;font-weight:700">eNauti · 3 simulados · 120 questões</summary>
    <p>O material fica aberto até fechar este treino. Tenha a carta náutica do curso à mão para as primeiras questões.</p>
    ${embedded?'':'<label>Arquivo dos simulados (.json)<input type="file" accept=".json,application/json" style="display:block;width:100%;margin:10px 0" required></label>'}
    <label>Senha do material<input type="password" autocomplete="off" required style="box-sizing:border-box;display:block;width:100%;padding:12px;font:inherit;margin:8px 0;border-radius:10px;border:1px solid #a2becd"></label>
    <button class="go" type="submit">Abrir simulados</button><small role="status"></small></details>`
  form.onsubmit=async event=>{
    event.preventDefault()
    const submit=form.querySelector('button')
    const status=form.querySelector('small')
    const input=form.querySelector('[type=password]')
    const file=form.querySelector('[type=file]')?.files[0]
    if(submit.disabled) return
    submit.disabled=true
    status.textContent='Conferindo os cadernos…'
    try{
      if(file?.size>4000000) throw Error('Tamanho inválido')
      const packet=embedded || JSON.parse(await file.text()).mestre1
      const papers=await unlockCourse(packet,input.value)
      if(host?.isConnected || form.isConnected) study(papers)
    }catch{
      status.textContent='Confira o arquivo do curso e a senha de acesso.'
    }finally{
      input.value=''
      submit.disabled=false
    }
  }
  target.after(form)
}

export function courseChoices(q){
  return [...q.options].sort((a,b)=>a[2].localeCompare(b[2]))
}

// Registre as letras originais. O histórico só revela o caderno e o resultado.
export function courseAttempt(question){
  return {...question,prompt:question.topic+' · Questão '+question.number,
    options:question.options.map(option=>[option[2]])}
}
