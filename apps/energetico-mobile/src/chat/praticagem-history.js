import { SHAREPOINT_SITES } from '../../../../portal/config.js'
import { createGraphClient } from '../../../../portal/data/graph-client.js'

const listId = '79c39c4b-6bb6-4fa4-a16e-04bbd8b595ae'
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
  let path
  async function items() {
    if (!path) {
      const result = await graph.request(`/sites/${site.host}:${site.path}?$select=id`,{scopes:['Sites.ReadWrite.All']})
      if (!result.id) throw Error('Site pessoal indisponível')
      path = `/sites/${result.id}/lists/${listId}/items`
    }
    return path
  }
  return {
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

export function createHistory(user, remote, storage, notify) {
  const prefix = 'nb.praticagem.v2.' + encodeURIComponent(user) + '.'
  const entries = new Map()
  let saving = false
  let syncing = false
  let unavailable = false
  let localFailure = false
  try {
    for (let i=0;i<storage.length;i++) {
      const key = storage.key(i)
      if (!key?.startsWith(prefix)) continue
      const row = JSON.parse(storage.getItem(key))
      if (row.Usuario === user && key === prefix+row.Title) entries.set(row.Title,row)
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
        if (row.Usuario === user && !entries.get(row.Title)?.saved) confirm(row)
      }
      unavailable = false
    } catch { unavailable = true }
    finally { syncing = false; notify() }
    await flush()
  }
  return {
    sync,
    rows:()=>[...entries.values()].sort((a,b)=>Date.parse(a.Instante)-Date.parse(b.Instante)),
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
    record(question, choice) {
      const row = attempt(user,question,choice)
      cache(row)
      notify()
      return flush()
    }
  }
}

export function showHistory(main, history, home) {
  const rows = history.rows()
  const days = dailyResults(rows)
  const total = days.reduce((sum,day)=>sum+day.hits,0)
  main.innerHTML = '<h1>Meu histórico</h1><small data-sync></small><button>Sincronizar agora</button>'
  main.querySelector('small').textContent = history.status()
  main.querySelector('button').onclick = async event=>{
    event.target.disabled = true
    await history.sync()
    event.target.disabled = false
  }
  const summary = document.createElement('p')
  summary.textContent = rows.length ? `${total} acertos · ${rows.length-total} erros · ${(total*100/rows.length).toFixed(1).replace('.',',')}%` : 'Responda uma questão para iniciar seu histórico.'
  main.append(summary)
  if(days.length){
    const recent = document.createElement('p')
    const latest = days[0]
    recent.textContent = 'Último treino diário · '+latest.hits+' de '+latest.items.length+' ('+latest.rate.toFixed(1).replace('.',',')+'%)'
    main.append(recent)
  }
  const list = document.createElement('div')
  list.dataset.days = ''
  main.append(list)
  for (const {day,items,hits,rate,change} of days) {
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
        const detail = document.createElement('details')
        const title = document.createElement('summary')
        title.textContent = (item.Acertou==='Sim'?'✓ Acerto':'✗ Erro')+' · '+timeFormat.format(new Date(item.Instante))+' · '+item.Tema
        const content = document.createElement('small')
        content.textContent = item.Enunciado+'\n\nSua resposta · '+item.Resposta+'\nGabarito · '+item.Gabarito
        detail.append(title,content)
        group.append(detail)
      }
    }
    list.append(group)
  }
  const note = document.createElement('small')
  note.textContent = 'Cada tentativa conta. A variação em pontos percentuais compara com o dia de treino anterior. Horário de Brasília.'
  const close = document.createElement('button')
  close.textContent = 'Voltar aos temas'
  close.onclick = home
  main.append(note,close)
}
