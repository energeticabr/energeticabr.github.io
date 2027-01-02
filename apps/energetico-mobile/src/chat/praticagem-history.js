import { SHAREPOINT_SITES } from '../../../../portal/config.js'
import { createGraphClient } from '../../../../portal/data/graph-client.js'

const listId = '79c39c4b-6bb6-4fa4-a16e-04bbd8b595ae'
const courseListId = '72a8c100-0c11-432d-931d-fb49c5c6c456'
const timeZone = 'America/Sao_Paulo'
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone })
const timeFormat = new Intl.DateTimeFormat('pt-BR', { timeZone, timeStyle:'medium' })

export function attempt(user, question, choice, instant = new Date(), id = crypto.randomUUID()) {
  return {
    Title:id, Usuario:user, Questao:String(question.id), Tema:question.topic,
    Instante:instant.toISOString(), Dia:dateFormat.format(instant),
    Enunciado:question.stem ? question.prompt+' · '+question.stem : question.prompt, Resposta:choice[0], Gabarito:question.options[0][0],
    Acertou:choice === question.options[0] ? 'Sim' : 'Nao'
  }
}

export function dailyResults(records) {
  const byDay = new Map()
  for (const item of records) {
    if (!byDay.has(item.Dia)) byDay.set(item.Dia, {day:item.Dia, hits:0, items:[]})
    const group = byDay.get(item.Dia)
    group.items.push(item)
    group.hits += Number(item.Acertou === 'Sim')
  }
  const days = [...byDay.values()].sort((a,b)=>a.day.localeCompare(b.day))
  let previous
  for (const day of days) {
    day.rate = day.hits * 100 / day.items.length
    day.change = previous === undefined ? null : day.rate - previous
    previous = day.rate
  }
  return days.reverse()
}

export function sharePointHistory(tokenProvider) {
  const graph = createGraphClient(tokenProvider)
  const site = SHAREPOINT_SITES.personal
  let siteId
  async function personalSiteId() {
    if (!siteId) {
      const result = await graph.request(`/sites/${site.host}:${site.path}?$select=id`,{scopes:['Sites.ReadWrite.All']})
      if (!result.id) throw Error('Site pessoal indisponível')
      siteId = result.id
    }
    return siteId
  }
  async function items(id = listId) {
    return `/sites/${await personalSiteId()}/lists/${id}/items`
  }
  async function privateBook(name){
    // O endereço temporário é pré-autorizado. Não envie o token Graph para o download.
    const path='/sites/'+await personalSiteId()+'/drive/root:/'+name
    const meta=await graph.request(path+'?$select=id,@microsoft.graph.downloadUrl',{scopes:['Sites.ReadWrite.All']})
    const url=new URL(meta['@microsoft.graph.downloadUrl'])
    if(url.protocol!=='https:' || url.hostname!==site.host) throw Error('Endereço do caderno inválido')
    const response=await fetch(url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'})
    if(!response.ok) throw Error('Caderno indisponível')
    return response.json()
  }
  return {
    bz(){
      return privateBook('Praticos-BZ-01.json')
    },
    course: {
      questions(){
        return privateBook('Praticos-Mestre-Amador.json')
      },
      async papers() {
        const path = await items(courseListId)
        const page = await graph.request(path+'?$expand=fields&$top=10',{scopes:['Sites.ReadWrite.All']})
        const books = new Map(page.value.map(({fields}) => [fields.Title,fields.QuestaoMA]))
        return [1,2,3].map(number => {
          const rows = books.get('Simulado-'+number)
          if (!rows) throw Error('Simulado incompleto')
          return JSON.parse(rows)
        })
      }
    },
    async read(user) {
      const filter = encodeURIComponent("fields/Usuario eq '" + user.replaceAll("'","''") + "'")
      let url = await items() + '?$expand=fields($select=Title,Usuario,Questao,Tema,Instante,Dia,Acertou,Resposta,Gabarito,Enunciado)&$top=500&$filter=' + filter
      const rows = []
      while (url) {
        const page = await graph.request(url,{scopes:['Sites.ReadWrite.All']})
        for (const {fields} of page.value) {
          if (fields.Usuario === user && fields.Title && fields.Dia && Number.isFinite(Date.parse(fields.Instante))) rows.push(fields)
        }
        url = page['@odata.nextLink']
      }
      return rows
    },
    async write(fields) {
      const result = await graph.request(await items(),{scopes:['Sites.ReadWrite.All'],method:'POST',body:{fields}})
      if (!result?.id) throw Error('Tentativa sem confirmação')
    }
  }
}

export function createHistory(user, remote, storage, notify, resetTime=0) {
  const prefix = 'nb.praticagem.v2.' + encodeURIComponent(user) + '.'
  const entries = new Map()
  const isLesson = row => row.Title.startsWith('aula:')
  // O reinício também vale para aparelhos que estavam offline na data da limpeza.
  const resetAt = Math.max(resetTime, user === 'bernardonotini@energeticabr.com' || user === 'mestre:bernardonotini@energeticabr.com'
    ? Date.parse('2026-12-31T22:41:30.773Z') : 0)
  const cleared = row => resetAt && !isLesson(row) && Date.parse(row.Instante) <= resetAt
  const byTime = (a,b)=>Date.parse(a.Instante)-Date.parse(b.Instante)
  let lastChange = 0
  let saving = false
  let syncing = false
  let unavailable = false
  let localFailure = false
  try {
    const keys = Array.from({length:storage.length}, (_,i)=>storage.key(i))
    for (const key of keys) {
      if (!key?.startsWith(prefix)) continue
      const row = JSON.parse(storage.getItem(key))
      if (row.Usuario !== user || key !== prefix+row.Title) continue
      if (cleared(row)) storage.removeItem(key)
      else entries.set(row.Title,row)
    }
  } catch { localFailure = true }
  function cache(row) {
    entries.set(row.Title,row)
    try { storage.setItem(prefix+row.Title,JSON.stringify(row)) }
    catch { localFailure = true }
  }
  function confirm(row) {
    const saved = {...row, saved:true}
    cache(saved)
  }
  function pending() {
    return [...entries.values()].filter(row=>!row.saved)
  }
  async function flush() {
    if (!remote || saving || syncing || !pending().length) return
    saving = true
    try {
      for (const row of pending()) {
        await remote.write(row)
        confirm(row)
      }
    } catch { unavailable = true }
    finally {
      saving = false
      notify()
      if (!unavailable && pending().length) void flush()
    }
  }
  async function sync() {
    if (!remote || syncing || saving) return
    syncing = true
    notify()
    try {
      for (const row of await remote.read(user)) {
        if (row.Usuario === user && !cleared(row) && !entries.get(row.Title)?.saved) confirm(row)
      }
      unavailable = false
    } catch { unavailable = true }
    finally { syncing = false; notify() }
    await flush()
  }
  return {
    sync,
    rows:()=>[...entries.values()].filter(row=>!isLesson(row)).sort(byTime),
    lessonValues(){
      const values = new Map()
      for (const row of [...entries.values()].filter(isLesson).sort(byTime)) {
        if (!row.Resposta || row.Resposta==='-') values.delete(row.Questao)
        else values.set(row.Questao,row.Questao.includes(':date:') || !row.Questao.includes(':') ? row.Resposta : Number(row.Resposta))
      }
      return values
    },
    // Registros permanentes impedem que um aparelho offline restaure respostas antigas.
    async changeVisual(action, target){
      const now=new Date()
      const row={
        Title:crypto.randomUUID(), Usuario:user, Questao:action, Tema:'Visuais',
        Instante:now.toISOString(), Dia:dateFormat.format(now), Resposta:'-',
        Enunciado:target || 'original', Gabarito:'-', Acertou:'Nao'
      }
      await remote.write(row)
      confirm(row)
      return now.getTime()
    },
    async addVisual(total, originalDate){
      const now = new Date()
      const row = {
        Title:crypto.randomUUID(), Usuario:user, Questao:'visual', Tema:'Visuais',
        Instante:now.toISOString(), Dia:dateFormat.format(now), Resposta:String(total),
        Enunciado:originalDate || dateFormat.format(now), Gabarito:'-', Acertou:'Nao'
      }
      cache(row)
      await flush()
      if (localFailure && !entries.get(row.Title).saved) throw Error('Falha ao salvar o visual')
      return row.Title
    },
    saveLesson(key,value){
      lastChange = Math.max(Date.now(),lastChange+1)
      const now = new Date(lastChange)
      cache({
        Title:'aula:'+crypto.randomUUID(),Usuario:user,Questao:key,Tema:'Aulas PSCPP',
        Instante:now.toISOString(),Dia:dateFormat.format(now),Resposta:value || '-',
        Enunciado:key.includes(':date:') ? 'Conclusão de aula' : 'Duração em minutos',Gabarito:'-',Acertou:'Nao'
      })
      notify()
      return flush()
    },
    status(){
      const count = pending().length
      if (localFailure && count) return 'Falha ao salvar neste aparelho. Mantenha o treino aberto e tente sincronizar.'
      if (!remote) return 'Histórico local'
      if (syncing || saving) return 'Sincronizando com o SharePoint…'
      if (count) return count+' pendente(s) de envio ao SharePoint'
      if (localFailure) return 'Histórico local incompleto · confira o SharePoint'
      if (unavailable) return 'Consulta indisponível · Histórico local'
      return 'Sincronizado com o SharePoint'
    },
    record(question, choice, choices) {
      const row = attempt(user,question,choice,new Date(),attemptKey(question,choices))
      cache(row)
      notify()
      return flush()
    }
  }
}

// A ordem é uma permutação curta anexada ao identificador técnico da tentativa.
// Assim o cache e a lista do SharePoint usam a mesma chave, sem alterar os textos.
function attemptKey(question, choices) {
  const id=crypto.randomUUID()
  if (!choices || question.scan) return id
  return id+'~'+choices.map(option=>question.options.indexOf(option)).join('')
}

export function reviewData(row,question) {
  if (!question || question.options[0][0]!==row.Gabarito) return null
  const options=question.options
  const order=row.Title?.match(/~([0-4]{4,5})$/)?.[1]
  const known=order?.length===options.length && [...order].sort().join('')===options.map((_,i)=>i).join('')
  const choices=question.scan ? [...options].sort((a,b)=>a[2].localeCompare(b[2]))
    : known ? [...order].map(i=>options[Number(i)]) : options
  const selected=choices.findIndex(opt=>opt[0]===row.Resposta)
  if(selected<0 || (choices[selected]===options[0])!==(row.Acertou==='Sim')) return null
  return {choices,selected,letters:Boolean(question.scan || known),scan:Boolean(question.scan)}
}

function line(parent, tag, text, name){
  const el=parent.ownerDocument.createElement(tag)
  el.textContent=text
  if(name) el.className=name
  parent.append(el)
  return el
}

export function attemptSummary(parent,row,info){
  const correct=row.Acertou==='Sim'
  const format=value=>{
    if(!info?.letters || info.scan) return value
    const index=info.choices.findIndex(option=>option[0]===value)
    return 'ABCDE'[index]+' · '+value
  }
  line(parent,'span','Sua resposta · '+format(row.Resposta),correct?'marked good':'marked wrong')
  line(parent,'span','Gabarito · '+format(row.Gabarito),'marked good')
}

export function dailyPerformance(rows,now=new Date()){
  const date=new Date(dateFormat.format(now)+'T00:00:00Z')
  const days=new Map()
  for(let i=0;i<5;i++){
    const day=date.toISOString().slice(0,10)
    days.set(day,{day,hits:0,total:0})
    date.setUTCDate(date.getUTCDate()-1)
  }
  for(const row of rows){
    const result=days.get(row.Dia)
    if(!result) continue
    result.total++
    if(row.Acertou==='Sim') result.hits++
  }
  const results=[...days.values()]
  const average=results.reduce((sum,item)=>sum+item.total,0)/results.length
  return {results,average,maximum:Math.max(1,...results.map(item=>item.total))}
}

export function periodStats(rows,period,now=new Date()){
  const today=dateFormat.format(now)
  const start=new Date(today+'T00:00:00Z')
  if(period==='week') start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7)
  if(period==='month') start.setUTCDate(1)
  const first=start.toISOString().slice(0,10)
  let hits=0, count=0
  for(const row of rows){
    if(period!=='all' && (row.Dia<first || row.Dia>today)) continue
    count++
    if(row.Acertou==='Sim') hits++
  }
  return {count,hits,errors:count-hits,percent:count?Math.round(100*hits/count):0}
}

export function attemptDate(row){
  return row.Dia.split('-').reverse().join('/')+' · '+timeFormat.format(new Date(row.Instante))
}

export function errorGroups(rows){
  const groups=new Map()
  for(const row of rows){
    if(row.Acertou==='Sim') continue
    const group=groups.get(row.Questao)
    if(group){
      group.count++
      group.latest=row
    }else groups.set(row.Questao,{latest:row,count:1})
  }
  return groups
}

function historyCard(parent,row,review,count){
  const card=line(parent,'button','',row.Acertou==='Sim'?'attempt yes':'attempt no')
  if(count) line(card,'span',count===1?'1 erro':count+' erros','errorCount')
  const stamp=attemptDate(row)
  line(card,'span',(row.Acertou==='Sim'?'✓ Acerto':'✗ Erro')+'　·　'+stamp+'　›','stamp')
  line(card,'small',review.subject?.(row) ?? row.Tema)
  line(card,'strong',row.Enunciado)
  attemptSummary(card,row,review.lookup?.(row))
  card.onclick=()=>review.open(row)
}

export function showHistory(main, history, home, review={limit:15}, synchronize=()=>history.sync()) {
  const all = history.rows()
  const grouped=review.status==='review'
  const groups=grouped ? errorGroups(all) : null
  let rows=all
  if(grouped) rows=all.filter(row=>groups.get(row.Questao)?.latest===row)
  else if(review.status==='errors') rows=all.filter(row=>row.Acertou!=='Sim')
  else if(review.status==='hits') rows=all.filter(row=>row.Acertou==='Sim')
  const days = dailyResults(rows)
  const total = days.reduce((sum,day)=>sum+day.hits,0)
  main.innerHTML = '<h1>Meu histórico</h1><small data-sync></small><button>Sincronizar agora</button>'
  main.querySelector('small').textContent = history.status()
  main.querySelector('button').className='syncAction'
  main.querySelector('button').onclick = async event=>{
    event.target.disabled = true
    try { await synchronize() } finally { event.target.disabled = false }
  }
  const summary = document.createElement('p')
  summary.textContent = rows.length ? `${total} acertos · ${rows.length-total} erros · ${(total*100/rows.length).toFixed(1).replace('.',',')}%` : 'Responda uma questão para iniciar seu histórico.'
  if(grouped){
    main.querySelector('h1').textContent='Revisar erros'
    summary.textContent=groups.size===1?'1 questão com erro':groups.size+' questões com erro'
  }else if(all.length){
    const label=line(main,'label','Status ','historyStatus')
    const filter=line(label,'select','')
    for(const [value,title] of [['all','Todos'],['errors','Erros'],['hits','Acertos']]){
      line(filter,'option',title).value=value
    }
    filter.value=review.status || 'all'
    filter.onchange=()=>{
      review.status=filter.value
      review.limit=15
      showHistory(main,history,home,review,synchronize)
      main.querySelector('.historyStatus select').focus()
    }
    if(!rows.length) summary.textContent='Nenhuma resposta com esse status.'
  }
  main.append(summary)
  if(rows.length){
    const cards=line(main,'div','','attempts')
    line(cards,'h2',grouped?'Último erro por questão':'Últimas respostas')
    const more=line(main,'button','Mostrar mais questões')
    let shown=0
    function loadPage(){
      const end=Math.min(review.limit,rows.length)
      while(shown<end){
        const row=rows[rows.length-1-shown++]
        historyCard(cards,row,review,groups?.get(row.Questao).count)
      }
      more.hidden=shown===rows.length
    }
    more.onclick=()=>{
      review.limit+=15
      loadPage()
    }
    loadPage()
  }
  if(rows.length && !grouped){
    line(main,'h2','Evolução por dia')
    const recent = document.createElement('p')
    const latest = days[0]
    recent.textContent = 'Último treino diário · '+latest.hits+' de '+latest.items.length+' ('+latest.rate.toFixed(1).replace('.',',')+'%)'
    main.append(recent)
  }
  const list = document.createElement('div')
  list.dataset.days = ''
  main.append(list)
  for (const {day,items,hits,rate,change} of grouped ? [] : days) {
    const group = document.createElement('details')
    const label = document.createElement('summary')
    const delta = change===null ? '' : ' · '+(change>0?'+':'')+change.toFixed(1).replace('.',',')+' p.p.'
    label.textContent = day.split('-').reverse().join('/')+'　'+rate.toFixed(1).replace('.',',')+'%'+delta
    const counts = document.createElement('small')
    counts.textContent = hits+' acertos · '+(items.length-hits)+' erros · '+items.length+' tentativas'
    const bar = document.createElement('progress')
    bar.max = items.length
    bar.value = hits
    label.append(counts,bar)
    group.append(label)
    group.ontoggle=()=>{
      if (!group.open || group.children.length>1) return
      for (const item of [...items].reverse()) {
        historyCard(group,item,review)
      }
    }
    list.append(group)
  }
  const close = document.createElement('button')
  close.textContent = 'Voltar aos temas'
  close.onclick = home
  main.append(close)
}
