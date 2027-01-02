const minute = 60000
const day = 24*60*minute
const delays = [10*minute, day, 3*day, 7*day, 14*day, 30*day]
const gap = 5

// Regressão logística incremental. Cada resposta atualiza só o tema daquele aluno.
// A previsão perde confiança em acertos antigos e dá mais peso à prática recente.
function recall(skill, now) {
  if (!skill) return 0.5
  const days = Math.max(0,now-skill.last)/day
  const logit = skill.level - 0.45*Math.log1p(days)
  return 1/(1+Math.exp(-logit))
}

export function learner(bank, rows) {
  const byId = new Map(bank.map(q=>[String(q.id),q]))
  const topics = new Map()
  const items = new Map()
  // O histórico já vem em ordem cronológica do cache e do SharePoint.
  for (const row of rows) {
    const q = byId.get(row.Questao)
    const time = Date.parse(row.Instante)
    if (!q || !Number.isFinite(time)) continue
    const hit = row.Acertou==='Sim'
    const last = items.get(row.Questao)
    // Uma consulta direta antecipada não deve promover o item várias vezes.
    const advance = last && last.due>time ? Math.max(1,last.stage) : (last?.stage ?? 0)+1
    const stage = hit ? Math.min(advance,delays.length-1) : 0
    items.set(row.Questao,{time,stage,due:time+delays[stage]})
    const skill = topics.get(q.topic)
    const error = Number(hit)-recall(skill,time)
    const level = (skill?.level ?? 0) + 0.65*error
    topics.set(q.topic,{level:Math.min(3,Math.max(-3,level)),last:time})
  }
  return {topics,items,byId,topicCount:new Set(bank.map(q=>q.topic)).size}
}

// Guardar também as questões apenas abertas, sem inventar respostas no histórico.
export function exposureLog(storage,user) {
  const key = 'nb.praticagem.v3.vistas.'+encodeURIComponent(user)
  const seen = new Map()
  const ungraded = new Set()
  try {
    for (const [id,time,withoutKey] of JSON.parse(storage?.getItem(key) || '[]')) {
      if (typeof id==='string' && Number.isFinite(time)) seen.set(id,time)
      if(withoutKey===true && seen.has(id)) ungraded.add(id)
    }
  } catch { /* Sem armazenamento, manter a sessão em memória. */ }
  function mark(q,time=Date.now()) {
    const id = String(q.id)
    if(q.pending) ungraded.add(id)
    else ungraded.delete(id)
    seen.delete(id)
    seen.set(id,time)
    const keep = new Set([...seen.keys()].slice(-gap))
    for (const [other,when] of seen) {
      if (time-when>=delays[0] && !keep.has(other) && !ungraded.has(other)) seen.delete(other)
    }
    try { storage?.setItem(key,JSON.stringify([...seen].map(([id,when])=>ungraded.has(id)?[id,when,true]:[id,when]))) } catch {}
  }
  const pendingKey=key+'.puladas'
  const pending=new Set()
  try {
    for(const id of JSON.parse(storage?.getItem(pendingKey) || '[]')){
      if(typeof id==='string') pending.add(id)
    }
  } catch { /* Manter o adiamento em memória. */ }
  function defer(q,time=Date.now()){
    mark(q,time)
    if(q.pending) return resolve(q)
    pending.delete(String(q.id))
    pending.add(String(q.id))
    savePending()
  }
  function resolve(q){
    if(pending.delete(String(q.id))) savePending()
  }
  function savePending(){
    try { storage?.setItem(pendingKey,JSON.stringify([...pending])) } catch {}
  }
  return {seen,mark,pending,defer,resolve}
}

export function examCounts(exams) {
  const counts = new Map()
  for (const exam of exams) {
    if (!exam.code.startsWith('dpc')) continue
    for (const q of exam.active) counts.set(q.topic,(counts.get(q.topic) ?? 0)+1)
  }
  return counts
}

function draw(values,weight,random) {
  const weights = values.map(weight)
  let target = random()*weights.reduce((a,b)=>a+b,0)
  for (let i=0;i<values.length;i++) {
    target -= weights[i]
    if (target<0) return values[i]
  }
  return values.at(-1)
}

export function eligibleQuestions(pool,model,seen,now=Date.now(),pending) {
  const latest = new Map()
  for(const [id,item] of model.items) latest.set(id,item.time)
  for (const [id,time] of seen) latest.set(id,Math.max(time,latest.get(id) ?? 0))
  const recent = [...latest].sort((a,b)=>b[1]-a[1]).slice(0,gap).map(([id])=>id)
  const available = pool.filter(q=>{
    const id=String(q.id)
    if(q.pending && seen.has(id)) return false
    return !recent.includes(id) && now-(latest.get(id) ?? -Infinity)>=delays[0]
      && (model.items.get(id)?.due ?? 0)<=now
  })
  if(pending?.size){
    const regular=available.filter(q=>!pending.has(String(q.id)))
    if(regular.length) return {available:regular,recent,latest}
  }
  return {available,recent,latest}
}

// Famílias do banco novo identificam o modelo de solução. No banco antigo
// a mesma referência pode ensinar tanto a achar a distância como o tempo.
function method(q){
  if(q.methodId) return q.methodId
  if(q.family) return q.family
  const prompt=q.stem || q.prompt
  if(!prompt) return q.source
  if(prompt.includes('\nI · ')) return q.source
  return prompt.toLowerCase()
    .replace(/\d+(?:[.,]\d+)?/g,'#')
    .replace(/a favor|contra o movimento/g,'sentido da corrente')
    .replace(/\s+/g,' ').trim()
}

function casesOf(q){
  return q.prompt?.split(/\n[IV]+ · /).slice(1) ?? []
}

function vary(candidates,previous){
  if(!previous.length || candidates.length<2) return candidates
  const last=previous[0]
  const lastMethod=method(last)
  const different=candidates.filter(q=>method(q)!==lastMethod)
  const choices=different.length ? different : candidates
  // Em séries de associações, trocar os próprios casos, não apenas a ordem.
  if(casesOf(last).length){
    const used=new Set(previous.flatMap(casesOf))
    const newCases=choices.filter(q=>casesOf(q).every(text=>!used.has(text)))
    if(newCases.length) return newCases
    const justSeen=new Set(casesOf(last))
    const distinct=choices.filter(q=>casesOf(q).every(text=>!justSeen.has(text)))
    if(distinct.length) return distinct
  }
  return choices
}

// Distância e tempo são variantes do mesmo exercício no banco de Mestre Amador.
function exercise(q){
  return q.topic==='Navegação' ? q.topic : method(q)
}

function rotateExercises(available,history){
  let choices=available
  for(const key of [q=>q.topic,exercise]){
    for(const previous of history){
      const alternatives=choices.filter(q=>key(q)!==key(previous))
      if(alternatives.length) choices=alternatives
    }
  }
  return choices
}

export function chooseQuestion(pool, model, seen, counts, now=Date.now(), random=Math.random, pending, master=false) {
  const eligible=eligibleQuestions(pool,model,seen,now,pending)
  const {recent,latest}=eligible
  const available=master
    ? rotateExercises(eligible.available,recent.map(id=>model.byId.get(id)).filter(Boolean))
    : eligible.available
  if (!available.length) return null
  const last=model.byId.get(recent[0])
  if(pending?.size){
    const ready=new Map(available.map(q=>[String(q.id),q]))
    for(const id of pending){
      const q=ready.get(id)
      if(!q) continue
      // Adiar a prioridade por uma rodada só quando repetiria o método agora.
      if(!last || last.topic!==q.topic || !method(q) || method(q)!==method(last)) return q
      if(!available.some(other=>other.topic!==q.topic || method(other)!==method(last))) return q
    }
  }

  // Intercalar temas e deixar espaço para revisões mesmo com inéditas disponíveis.
  const previous = recent
    .filter(id=>now-latest.get(id)<delays[0])
    .map(id=>model.byId.get(id))
    .filter(Boolean)
  const mixed = available.filter(q=>q.topic!==previous[0]?.topic)
  const other = mixed.length ? mixed : available
  const groups = new Map()
  for(const q of other) {
    if (!groups.has(q.topic)) groups.set(q.topic,[])
    groups.get(q.topic).push(q)
  }
  const topics = [...groups.keys()]
  const total = [...counts.values()].reduce((a,b)=>a+b,0) || 1
  const topic = draw(topics,name=>{
    // A frequência do banco já incorpora a reserva para o programa novo.
    const prior = counts.get(name)/total || 0.35/Math.max(1,model.topicCount)
    const risk = 1-recall(model.topics.get(name),now)
    return prior*(0.25+3*risk*risk)
  },random)
  const history=recent.map(id=>model.byId.get(id)).filter(q=>q?.topic===topic)
  const candidates = vary(groups.get(topic),history)
  const fresh = candidates.filter(q=>!model.items.has(String(q.id)))
  const due = candidates.filter(q=>model.items.has(String(q.id)))
  if (due.length && (!fresh.length || random()<0.35)) {
    return draw(due,q=>{
      const item = model.items.get(String(q.id))
      return (item.stage===0 ? 3 : 1) + Math.min(3,(now-item.due)/day)
    },random)
  }
  // Evitar que centenas de variações numéricas abafem as questões de prova.
  const families = new Map()
  const used=new Set(history.map(method))
  const varied = fresh.filter(q=>q.scan || !used.has(method(q)))
  for (const q of varied.length ? varied : fresh) {
    const family = q.collection ?? method(q)
    if (!families.has(family)) families.set(family,[])
    families.get(family).push(q)
  }
  const group = draw([...families.values()],()=>1,random)
  return group[Math.floor(random()*group.length)]
}
