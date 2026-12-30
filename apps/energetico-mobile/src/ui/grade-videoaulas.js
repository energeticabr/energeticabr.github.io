import weeks from './semanas.json' with {type:'json'}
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
        mod.path[0].includes('NOVA') ? 'Bibliografia nova' : 'Curso completo'
      videos.set(key,{lesson,title:videoTitle(mod,lesson),source,minutesKey:key,dateKey:mod.id+':date:'+index})
    })
  }
}

export const planByVideo=new Map()
export const weeklyPlan=weeks.map((activities,index)=>activities.map(({activity,minutes,videos:keys})=>{
  const lessons=keys.map(key=>{
    const video=videos.get(key)
    if(!video || planByVideo.has(key)) throw Error('Vínculo de videoaula inválido: '+key)
    planByVideo.set(key,{week:index+1,activity,planned:minutes>0})
    return video
  })
  return {activity,minutes,lessons}
}))
