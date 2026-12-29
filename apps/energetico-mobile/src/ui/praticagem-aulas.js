import courses from './praticagem-aulas.json' with {type:'json'}

const modules = courses.flatMap(course=>course.modules)
const displayTime = minutes => minutes < 60 ? minutes+' min' : Math.floor(minutes/60)+'h '+String(minutes%60).padStart(2,'0')+'min'
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date())

function element(parent,tag,text){
  const node=document.createElement(tag)
  if(text!=null) node.textContent=text
  parent.append(node)
  return node
}

export function lessonProgress(history){
  const values=history.lessonValues()
  const stats=new Map()
  for(const mod of modules){
    const minutes=mod.lessons.map((lesson,i)=>values.get(mod.id+':'+i) ?? lesson.minutes)
    const date=values.get(mod.id) || ''
    stats.set(mod,{date,minutes,total:minutes.reduce((sum,v)=>sum+Number(v),0),missing:minutes.filter(v=>v==null).length})
  }
  function summary(list){
    list=list.filter(m=>m.lessons.length)
    const completed=list.filter(m=>stats.get(m).date)
    const sum=(items,key)=>items.reduce((n,m)=>n+stats.get(m)[key],0)
    const last=completed.map(m=>stats.get(m).date).sort().pop()
    return {count:completed.length,total:list.length,minutes:sum(completed,'total'),available:sum(list,'total'),
      missing:sum(list,'missing'),last}
  }
  return {stats,summary,overall:summary(modules)}
}

export function lessonSummary(parent,progress){
  const {count,total,minutes,available,missing,last}=progress
  const card=element(parent,'article')
  card.className='lessonProgress'
  element(card,'b',count+' de '+total+' módulos concluídos')
  const bar=element(card,'progress')
  bar.max=total
  bar.value=count
  bar.setAttribute('aria-label','Módulos concluídos')
  element(card,'div',displayTime(minutes)+' concluídos de '+displayTime(available)+' com duração informada')
  if(last) element(card,'small','Última conclusão em '+last.split('-').reverse().join('/'))
  if(missing) element(card,'small',missing+' aulas sem duração confirmada')
}

export function showLessons(main,history){
  main.innerHTML='<h1>Aulas</h1><div class="lessons"></div>'
  const panel=main.querySelector('.lessons')
  const updates=[]
  function refresh(){
    const progress=lessonProgress(history)
    for(const update of updates) update(progress)
    status.textContent=history.status()
  }
  function branch(parent,title){
    const details=element(parent,'details')
    const heading=element(details,'summary')
    element(heading,'span',title)
    const info=element(heading,'small')
    return {details,info}
  }
  function field(parent,label,type){
    const holder=element(parent,'label',label)
    const input=element(holder,'input')
    input.type=type
    return input
  }
  function renderModule(parent,mod){
    const {details,info}=branch(parent,mod.path.at(-1))
    if(!mod.lessons.length){
      info.textContent='Sem aulas cadastradas'
      return
    }
    const controls=element(details,'div')
    controls.className='lessonDate'
    const date=field(controls,'Data de conclusão','date')
    date.max=today()
    const submit=element(controls,'button','Submeter')
    submit.type='button'
    let savedDate=''
    function checkDraft(){
      submit.disabled=date.value===savedDate || !date.validity.valid
    }
    date.oninput=date.onchange=checkDraft
    submit.onclick=()=>{
      date.max=today()
      if(!date.reportValidity() || date.value===savedDate) return
      void history.saveLesson(mod.id,date.value)
    }
    const inputs=[]
    function populate(){
      mod.lessons.forEach((lesson,i)=>{
        const row=element(details,'div')
        row.className='lessonRow'
        element(row,'span',(i+1)+'. '+lesson.title)
        const input=field(row,'Minutos','number')
        input.min='1'
        input.max='10080'
        input.placeholder='—'
        input.inputMode='numeric'
        input.setAttribute('aria-label','Minutos · '+lesson.title)
        input.onchange=()=>{
          if(!input.reportValidity()) return
          void history.saveLesson(mod.id+':'+i,input.value || '')
        }
        inputs.push(input)
      })
    }
    details.ontoggle=()=>{
      if(details.open && !inputs.length){populate();refresh()}
    }
    updates.push(({stats})=>{
      const state=stats.get(mod)
      info.textContent=[state.date ? '✓ '+state.date.split('-').reverse().join('/') : '',mod.lessons.length===1?'1 aula':mod.lessons.length+' aulas',
        state.total?displayTime(state.total):'',state.missing?state.missing+' sem duração':''].filter(Boolean).join(' · ')
      details.classList.toggle('done',Boolean(state.date))
      // Uma sincronização ou edição de minutos não deve descartar a data em edição.
      if(date.value===savedDate && !date.validity.badInput) date.value=state.date
      savedDate=state.date
      checkDraft()
      inputs.forEach((input,i)=>{
        if(!input.matches(':focus')) input.value=state.minutes[i]??''
      })
    })
  }
  const top=element(panel,'div')
  updates.push(({overall})=>{top.replaceChildren();lessonSummary(top,overall)})
  const status=element(panel,'small')
  for(const course of courses){
    const {details,info}=branch(panel,course.name)
    updates.push(({summary})=>{
      const data=summary(course.modules)
      info.textContent=data.count+'/'+data.total+' módulos concluídos · '+course.modules.reduce((n,m)=>n+m.lessons.length,0)+' aulas · '+displayTime(data.available)
    })
    const groups=new Map()
    for(const mod of course.modules){
      let parent=details
      const path=[]
      for(const title of mod.path.slice(0,-1)){
        path.push(title)
        const key=JSON.stringify(path)
        if(!groups.has(key)) groups.set(key,branch(parent,title))
        const group=groups.get(key)
        parent=group.details
        ;(group.items??=[]).push(mod)
      }
      renderModule(parent,mod)
    }
    for(const group of groups.values()) updates.push(({summary})=>{
      const data=summary(group.items)
      group.info.textContent=data.count+'/'+data.total+' módulos · '+displayTime(data.available)
    })
  }
  refresh()
  return refresh
}
