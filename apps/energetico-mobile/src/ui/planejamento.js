import weeks from './semanas.json' with {type:'json'}
import courses from './praticagem-aulas.json' with {type:'json'}
import { completionField } from './praticagem-aulas.js'

const modules=new Map(courses.flatMap(course=>course.modules.map(mod=>[mod.id,mod])))

export function showStudyPlan(main,history){
  const options = Array.from({length:18}, (_,index) =>
    `<option value="${index+1}">Semana ${index+1}</option>`)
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
    <section class="lessons weeklyLessons">
      <h2></h2>
      <small data-sync></small>
      <div data-videos></div>
    </section>`
  const picker = main.querySelector('select')
  const sheet = main.querySelector('[data-sheet]')
  const image = sheet.querySelector('img')
  const zoom = main.querySelector('[data-zoom]')
  const prev = main.querySelector('[data-prev]')
  const next = main.querySelector('[data-next]')
  const panel=main.querySelector('.weeklyLessons')
  const videos=panel.querySelector('[data-videos]')
  const fields=new Map()
  function refresh(){
    const values=history.lessonValues()
    let done=0
    for(const [key,update] of fields){
      const date=values.get(key) || ''
      update(date)
      if(date) done++
    }
    panel.querySelector('h2').textContent='Videoaulas · '+done+' de '+fields.size+' concluídas'
    panel.querySelector('[data-sync]').textContent=history.status()
  }
  function renderVideos(week){
    fields.clear()
    videos.replaceChildren()
    panel.hidden=!week
    if(!week) return
    for(const [topic,...references] of week){
      const heading=document.createElement('h3')
      heading.textContent=topic
      videos.append(heading)
      for(const [id,...parts] of references){
        const mod=modules.get(id)
        if(!mod) continue
        mod.lessons.forEach((lesson,index)=>{
          if(parts.length && !parts.includes(index)) return
          const key=id+':date:'+index
          const row=document.createElement('div')
          row.className='lessonRow'
          const label=document.createElement('span')
          label.textContent=lesson.title
          row.append(label)
          videos.append(row)
          fields.set(key,completionField(history,row,topic+' · '+lesson.title,key))
        })
      }
    }
    refresh()
  }
  function render(){
    const index = picker.selectedIndex
    prev.disabled = index === 0
    next.disabled = index === picker.length-1
    image.alt = 'PSCPP 2027 · '+picker.selectedOptions[0].text
    image.src = (import.meta.env?.BASE_URL ?? '/')+'plano18/'+picker.value+'.png'
    sheet.scrollTop=sheet.scrollLeft=0
    renderVideos(weeks[index])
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
