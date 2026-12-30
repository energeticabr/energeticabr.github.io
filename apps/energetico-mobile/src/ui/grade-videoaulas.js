import weeks from './semanas.json' with {type:'json'}
import extraWeeks from './semanas-complementares.json' with {type:'json'}
import courses from './praticagem-aulas.json' with {type:'json'}

// A grade distribui gravações individuais. Um mesmo módulo pode começar
// em uma semana e terminar em outra, sem repetir o vídeo nem a sua data.
function videoTitle(mod,lesson){
  // O catálogo às vezes identifica a gravação apenas com o número do capítulo.
  // Nesses casos, dê contexto com o assunto e a parte do vídeo.
  const generic=/^(?:Cap[ií]tulos?|Cap\.?|Chapter)\s*[\d.]+(?: a \d+)?\s*[-–—:.]?\s*/i
  const title=lesson.title.replace(generic,'').trim()
  if(title && !/^parte\s*\d/i.test(title)) return title
  const subject=mod.path.at(-1).replace(generic,'').trim()
  return [subject,title].filter(Boolean).join(' · ')
}

const videos=new Map()
for(const course of courses){
  for(const mod of course.modules){
    mod.lessons.forEach((lesson,index)=>{
      const key=mod.id+':'+index
      const source=mod.id.startsWith('live-') ? 'Transmissões' :
        mod.path[0].startsWith('RODADAS') ? 'Rodadas de exercícios' :
        mod.path[0].includes('NOVA') ? 'Bibliografia nova' : 'Curso completo'
      videos.set(key,{lesson,title:videoTitle(mod,lesson),source,minutesKey:key,dateKey:mod.id+':date:'+index})
    })
  }
}

export const planByVideo=new Map()
export const originalWeekCount=weeks.length
// Mantenha a continuação opcional da semana 18 depois das atividades obrigatórias.
const schedule=extraWeeks.map((added,i)=>{
  const original=weeks[i] ?? []
  return [...original.filter(a=>a.minutes),...added,...original.filter(a=>!a.minutes)]
})
export const weeklyPlan=schedule.map((activities,index)=>activities.map(({activity,minutes,videos:keys,referenceMinutes})=>{
  const added=minutes==null
  const planned=added || minutes>0
  const lessons=keys.map(key=>{
    const video=videos.get(key)
    if(!video || planByVideo.has(key)) throw Error('Vínculo de videoaula inválido: '+key)
    planByVideo.set(key,{week:index+1,activity,planned,added})
    return video
  })
  const duration=minutes ?? referenceMinutes ?? lessons.reduce((sum,{lesson})=>sum+(lesson.minutes ?? lesson.estimatedMinutes ?? 0),0)
  return {activity,minutes:duration,lessons,planned,referenceMinutes,added}
}))
// Gravações com os mesmos dados em outra turma recebem só uma referência.
// Cada correspondência da grade original é usada uma única vez.
export const relatedWeek=new Map()
const originals=new Map()
for(const course of courses){
  for(const mod of course.modules){
    mod.lessons.forEach((lesson,i)=>{
      if(!lesson.minutes) return
      const key=mod.id+':'+i
      const slot=planByVideo.get(key)
      if(slot && slot.added) return
      const signature=JSON.stringify([mod.path.at(-1).trim().toLowerCase(),lesson.title.trim().toLowerCase(),lesson.minutes])
      const rows=originals.get(signature) ?? []
      rows.push({course,key,slot})
      originals.set(signature,rows)
    })
  }
}
for(const rows of originals.values()){
  for(const row of rows.filter(item=>!item.slot)){
    const match=rows.findIndex(item=>item.slot && item.course!==row.course)
    if(match>=0) relatedWeek.set(row.key,rows.splice(match,1)[0].slot.week)
  }
}
