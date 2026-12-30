import { originalWeekCount, weeklyPlan } from './grade-videoaulas.js'
import { completionField, displayTime } from './praticagem-aulas.js'

function add(parent,tag,text){
  const node=document.createElement(tag)
  if(text!=null) node.textContent=text
  parent.append(node)
  return node
}

export function showStudyPlan(main,history){
  const options = Array.from({length:weeklyPlan.length}, (_,index) =>
    `<option value="${index+1}">Semana ${index+1}${index>=originalWeekCount?' · Revisão':''}</option>`)
  main.innerHTML = `
    <h1>Planejamento semanal</h1>
    <div class="themeTitle">
      <select aria-label="Semana de estudo">
        ${options.join('')}
        <option value="intro1">Orientações · 1 a 5</option>
        <option value="intro2">Orientações · 6 a 18</option>
      </select>
      <button data-zoom>Ampliar</button>
    </div>
    <div data-sheet style="overflow:auto;max-height:65dvh;min-width:0">
      <img style="display:block;width:100%;max-width:none;height:auto">
    </div>
    <div style="display:flex;gap:10px">
      <button data-prev>Anterior</button>
      <button data-next>Próxima</button>
    </div>
    <div class="lessons weeklyLessons" aria-label="Atividades da semana">
      <div class="lessonProgress" aria-live="polite">
        <b></b>
        <progress aria-label="Atividades da semana concluídas"></progress>
        <div data-load></div>
      </div>
      <small data-sync></small>
      <div data-videos></div>
    </div>`
  const picker = main.querySelector('select')
  const sheet = main.querySelector('[data-sheet]')
  const image = sheet.querySelector('img')
  const zoom = main.querySelector('[data-zoom]')
  const prev = main.querySelector('[data-prev]')
  const next = main.querySelector('[data-next]')
  const panel=main.querySelector('.weeklyLessons')
  const videos=panel.querySelector('[data-videos]')
  const activities=[]
  const progress=panel.querySelector('progress')
  function refresh(){
    if(panel.hidden) return
    const values=history.lessonValues()
    let pending=0
    let finished=0, planned=0, watched=0, total=0, required=0
    for(const {minutes,fields,details,info,planned:included,referenceMinutes,summary,source} of activities){
      let count=0, durationSum=0
      for(const {video,update,time} of fields){
        const {lesson,minutesKey,dateKey}=video
        const date=values.get(dateKey) || ''
        update(date)
        if(date) count++
        const duration=values.get(minutesKey) ?? lesson.minutes ?? lesson.estimatedMinutes
        if(duration) durationSum+=duration
        else if(!referenceMinutes && included) pending++
        time.textContent=duration ? displayTime(duration)+(lesson.estimatedMinutes && !values.has(minutesKey)?' estimados':'') : 'Duração pendente'
      }
      const done=count===fields.length
      details.classList.toggle('done',done)
      info.textContent=(done?'✓ ':'')+count+' de '+fields.length+(fields.length===1?' videoaula':' videoaulas')
      const target=minutes ?? referenceMinutes ?? durationSum
      summary.textContent=[target ? displayTime(target) : '',source].filter(Boolean).join(' · ')
      if(!included) continue
      required++
      planned+=target
      total+=fields.length
      watched+=count
      if(done) finished++
    }
    progress.max=required
    progress.value=finished
    panel.querySelector('b').textContent=finished+' de '+required+' atividades concluídas'
    panel.querySelector('[data-load]').textContent='Tempo previsto: '+displayTime(planned)+(pending?' + '+pending+' sem duração':'')+' · '+watched+' de '+total+' videoaulas concluídas'
    panel.querySelector('[data-sync]').textContent=history.status()
  }
  function renderVideos(week){
    activities.length=0
    videos.replaceChildren()
    panel.hidden=!week
    if(!week) return
    const extra=picker.selectedIndex>=originalWeekCount
    add(videos,'p',extra
      ? 'Em laranja, aulas adicionadas ao plano. Tempo estimado pela duração total das rodadas.'
      : 'Em laranja, aulas adicionadas ao plano original. O tempo inclui estimativas das rodadas quando aplicável.')
    for(const {activity,minutes,lessons,planned,referenceMinutes,added} of week){
      if(!planned && !videos.querySelector('h3')){
        add(videos,'h3','Continuação sem carga definida')
        add(videos,'small','Avance conforme a disponibilidade. Estas aulas não entram na meta da semana.')
      }
      if(!lessons.length){
        add(videos,'p',activity+' · Sem novas videoaulas cadastradas.')
        continue
      }
      const details=add(videos,'details')
      if(added) details.className='addedLessons'
      const heading=add(details,'summary')
      add(heading,'span',activity)
      const summary=add(heading,'small')
      const info=add(heading,'small')
      const fields=[]
      activities.push({details,info,fields,minutes:added?undefined:minutes,planned,referenceMinutes,summary,source:lessons[0].source})
      lessons.forEach((video,index)=>{
        const number='Videoaula '+(index+1)
        const row=add(details,'div')
        row.className='lessonRow'
        const label=add(row,'span',number)
        const time=add(label,'small')
        if(video.title) add(row,'small',video.title)
        const update=completionField(history,row,activity+' · '+number,video.dateKey)
        fields.push({video,update,time})
      })
    }
    refresh()
  }
  function render(){
    const index = picker.selectedIndex
    prev.disabled = index === 0
    next.disabled = index === picker.length-1
    image.alt = 'PSCPP 2027 · '+picker.selectedOptions[0].text
    sheet.hidden=zoom.hidden=index>=originalWeekCount && !!weeklyPlan[index]
    if(sheet.hidden) image.removeAttribute("src")
    else image.src = (import.meta.env?.BASE_URL ?? '/')+'plano18/'+picker.value+'.png'
    sheet.scrollTop=sheet.scrollLeft=0
    renderVideos(weeklyPlan[index])
  }
  zoom.onclick = ()=>{
    const expand = image.style.width === '100%'
    image.style.width = expand ? 'max(100%, 1100px)' : '100%'
    zoom.textContent = expand ? 'Reduzir' : 'Ampliar'
  }
  prev.onclick = ()=>{
    picker.selectedIndex--
    render()
  }
  next.onclick = ()=>{
    picker.selectedIndex++
    render()
  }
  picker.onchange = render
  render()
  return refresh
}
