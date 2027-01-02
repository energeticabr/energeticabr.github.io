import { weeklyPlan,planByVideo,relatedWeek } from '../src/ui/grade-videoaulas.js'
import { SHAREPOINT_SITES } from '../../../portal/config.js'
import { expandedBank } from '../src/ui/cadernos-praticagem.js'
import { parseBZ } from '../src/ui/caderno-bz.js'
import {openQuiz,questions} from '../src/ui/praticagem.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {periodStats, attempt, dailyResults, createHistory, sharePointHistory, showHistory, reviewData} from '../src/chat/praticagem-history.js'

const user='aluno@example.org'
const q={topic:'Radar',id:0,prompt:'Qual a distância?',options:[['1 MN'],['2 MN']]}
const [yes,no]=q.options
const idle=()=>{}
test('dia de Brasília, repetição, percentual e variação diária',()=>{
  const records=[
    attempt(user,q,no,new Date('2026-12-25T02:59:59Z')),
    attempt(user,q,yes,new Date('2026-12-25T03:00:00Z')),
    attempt(user,q,no,new Date('2026-12-25T04:00:00Z'))
  ]
  const days=dailyResults(records)
  assert.deepEqual(days.map(d=>[d.day,d.hits,d.items.length,d.rate,d.change]),[
    ['2026-12-25',1,2,50,50],['2026-12-24',0,1,0,null]
  ])
  const {window}=new JSDOM('<main></main>')
  const main=window.document.querySelector('main')
  globalThis.document=window.document
  try {
    showHistory(main,{rows:()=>records,status:()=>''},idle)
    const group=main.querySelector('details')
    group.open=true
    group.ontoggle()
    assert.match(group.textContent,/50,0%.*\+50,0 p.p./)
    assert.match(group.textContent,/Sua resposta · 2 MN/)
    assert.match(group.textContent,/Gabarito · 1 MN/)
  }finally{window.close();delete globalThis.document}
})

test('revisão agrupa erros mesmo após acerto e histórico filtra tentativas',t=>{
  const {window}=new JSDOM('<main></main>')
  globalThis.document=window.document
  t.after(()=>{window.close();delete globalThis.document})
  const main=window.document.querySelector('main')
  const rows=[no,no,yes].map((choice,i)=>attempt(user,q,choice,new Date(Date.UTC(2027,0,2,14,i))))
  const history={rows:()=>rows,status:()=>''}
  const review={limit:15,status:'review'}
  showHistory(main,history,idle,review)
  assert.equal(main.querySelectorAll('.attempt').length,1)
  assert.equal(main.querySelector('.errorCount').textContent,'2 erros')
  assert.match(main.querySelector('.stamp').textContent,/11:01:00/)
  review.status='all'
  showHistory(main,history,idle,review)
  for(const [value,count] of [['errors',2],['hits',1],['all',3]]){
    const filter=main.querySelector('.historyStatus select')
    filter.value=value
    filter.onchange()
    assert.equal(main.querySelectorAll('.attempt').length,count)
  }
})

test('fila offline, reabertura, envio sem duplicar após perda da confirmação e isolamento',async()=>{
  const {window}=new JSDOM('',{url:'https://localhost'})
  const storage=window.localStorage
  const server=[]
  let offline=true
  const remote={
    async read(){if(offline)throw Error();return server},
    async write(fields){
      if(offline) throw Error()
      assert.ok(!server.some(item=>item.Title===fields.Title))
      server.push(fields)
      if(server.length===1)throw Error('confirmação perdida')
    }
  }
  const history=createHistory(user,remote,storage,idle)
  await history.record(q,no)
  await history.record(q,yes)
  assert.equal(history.rows().length,2)
  assert.equal(createHistory('outra',remote,storage,idle).rows().length,0)
  const reopened=createHistory(user,remote,storage,idle)
  offline=false
  await reopened.sync()
  assert.equal(server.length,1)
  await reopened.sync()
  assert.deepEqual(server.map(x=>x.Acertou),['Nao','Sim'])
  assert.equal(new Set(server.map(x=>x.Title)).size,2)
  assert.ok(reopened.rows().every(x=>x.saved))
  const other=createHistory('outra',remote,storage,idle)
  await other.sync()
  assert.equal(other.rows().length,0)
  window.close()
})

test('Graph lê páginas da conta e envia os campos da tentativa',async t=>{
  const item=attempt(user,q,no)
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push([url,opts])
    const pages=[{id:'site'},{value:[],'@odata.nextLink':'https://graph.microsoft.com/v1.0/next'},{value:[{fields:item}]},{id:'19'}]
    return Response.json(pages[calls.length-1])
  })
  const remote=sharePointHistory(async scopes=>{assert.ok(scopes.includes('Sites.ReadWrite.All'));return 'teste'})
  assert.deepEqual(await remote.read(user),[item])
  await remote.write(item)
  assert.equal(calls.length,4)
  assert.ok(decodeURIComponent(calls[1][0]).includes("fields/Usuario eq '"+user+"'"))
  assert.deepEqual(JSON.parse(calls[3][1].body),{fields:item})
})

function openStudent(t,rows=[],config={}) {
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  for(const row of rows) localStorage.setItem('nb.praticagem.v2.local.'+row.Title,JSON.stringify(row))
  const dialog=openQuiz(config)
  const root=dialog.getRootNode()
  const main=root.querySelector('main')
  const back=()=>root.querySelector('[data-back]').click()
  const history=()=>main.querySelector('[data-history]').click()
  return {root,main,dialog,back,history}
}

test('lista das últimas tentativas, detalhes de acerto e erro, paginação e volta sem recontar',t=>{
  const q=questions()[0]
  const rows=Array.from({length:17},(_,i)=>attempt('local',q,q.options[i%2],new Date(Date.UTC(2026,11,20,13,i))))
  const {main,dialog,back,history}=openStudent(t,rows)
  const cards=()=>[...main.querySelectorAll('.attempts .attempt')]
  history()
  assert.equal(cards().length,15)
  assert.ok(cards()[0].classList.contains('yes'))
  assert.ok(cards()[1].classList.contains('no'))
  assert.match(cards()[0].textContent,/10:16/)
  assert.ok(cards()[1].textContent.includes(rows[15].Resposta))
  assert.ok(cards()[1].textContent.includes(rows[15].Gabarito))
  main.querySelector('.attempts').nextElementSibling.click()
  assert.equal(cards().length,17)
  dialog.scrollTop=600
  cards()[1].click()
  assert.equal(main.querySelector('h1').textContent,q.prompt)
  assert.ok(main.querySelector('.reviewAnswers .yes').textContent.includes(q.options[0][0]))
  assert.ok(main.querySelector('.reviewAnswers .no').textContent.includes(q.options[1][0]))
  assert.ok(main.querySelector('.reviewAnswers button').disabled)
  assert.ok(main.textContent.includes(q.source))
  back()
  assert.equal(dialog.scrollTop,600)
  assert.equal(cards().length,17)
  cards()[0].click()
  assert.ok(main.querySelector('.reviewAnswers .yes').textContent.includes('Você marcou'))
  assert.equal(main.querySelectorAll('.reviewAnswers .no').length,q.options.length-1)
  assert.doesNotMatch(main.querySelector('.reviewAnswers .no').textContent,/Você marcou/)
  assert.equal(Object.keys(localStorage).length,17)
})

test('abertura de prova preserva as letras, imagem e explicação de uma resposta errada',t=>{
  const {main,root,back,history}=openStudent(t)
  main.querySelector('[data-topic="Arte naval"]').nextElementSibling.click()
  main.querySelector('[data-item="dpc2006-1"]').click()
  const paper=main.querySelector('img').src
  main.querySelector('.letters button').click()
  root.querySelector('[data-shortcut]').click()
  assert.match(main.querySelector('[data-history]').previousElementSibling.textContent,/Revisar erros/)
  history()
  const first=main.querySelector('.attempt')
  assert.match(first.textContent,/Sua resposta · A · /)
  assert.match(first.textContent,/Gabarito · B · /)
  first.click()
  assert.equal(main.querySelector('img').src,paper)
  assert.ok(main.querySelector('.reviewAnswers .no').textContent.includes('A · '))
  assert.ok(main.querySelector('.reviewAnswers .yes').textContent.includes('B · '))
  assert.ok(main.querySelector('.note'))
  back()
  assert.equal(main.querySelectorAll('.attempt').length,1)
})

test('ordem sorteada persiste entre aparelhos e dados antigos continuam consultáveis',async t=>{
  const q=questions()[0]
  const ordered=[q.options[2],q.options[1],q.options[3],q.options[0]]
  const rows=[]
  const remote={read:async()=>rows,write:async data=>rows.push(JSON.parse(JSON.stringify(data)))}
  const first=createHistory('local',remote,null,idle)
  await first.record(q,ordered[1],ordered)
  const second=createHistory('local',remote,null,idle)
  await second.sync()
  const [saved]=second.rows()
  assert.deepEqual(reviewData(saved,q).choices,ordered)
  assert.equal(reviewData(saved,q).selected,1)
  assert.equal(reviewData({...saved,Title:'antiga'},q).letters,false)
  assert.equal(reviewData({...saved,Title:'id~0000'},q).letters,false)
  const {main,history}=openStudent(t,[saved])
  history()
  const card=main.querySelector('.attempt')
  assert.ok(card.textContent.includes('Sua resposta · B · '+ordered[1][0]))
  assert.ok(card.textContent.includes('Gabarito · D · '+ordered[3][0]))
  card.click()
  assert.ok(main.querySelector('.reviewAnswers button:nth-child(2)').classList.contains('no'))
  assert.ok(main.querySelector('.reviewAnswers button:nth-child(4)').classList.contains('yes'))
})

test('períodos de estudo seguem o calendário de São Paulo',()=>{
  const now=new Date('2026-12-27T01:00:00Z')
  const rows=['2026-12-26','2026-12-21','2026-12-20','2026-11-30'].map((Dia,i)=>({Dia,Acertou:i?'Nao':'Sim'}))
  assert.deepEqual(periodStats(rows,'day',now),{count:1,hits:1,errors:0,percent:100})
  assert.equal(periodStats(rows,'week',now).count,2)
  assert.equal(periodStats(rows,'month',now).percent,33)
  assert.equal(periodStats(rows,'all',now).count,4)
  assert.equal(periodStats([],'day',now).percent,0)
})

test('os simulados usam a sessão do histórico, sem download externo, em ordem numérica',async t=>{
  const rows=[3,1,2].map(n=>({fields:{Title:'Simulado-'+n,QuestaoMA:JSON.stringify([n])}}))
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url)
    if(url.includes('?$select=id')) return Response.json({id:'personal'})
    if(url.includes('/79c39c4b-')) return Response.json({value:[]})
    assert.equal(url,'https://graph.microsoft.com/v1.0/sites/personal/lists/72a8c100-0c11-432d-931d-fb49c5c6c456/items?$expand=fields&$top=10')
    return Response.json({value:rows})
  })
  const remote=sharePointHistory(async ()=>'session')
  await remote.read(user)
  assert.deepEqual(await remote.course.papers(),[[1],[2],[3]])
  assert.equal(calls.length,3)
  rows.pop()
  await assert.rejects(remote.course.papers(),/incompleto/)
})

test('Aulas confirma cada item, soma o tempo parcial e reabre a seção ao retirar uma data',async t=>{
  const {main,back}=openStudent(t)
  function openSection(){
    main.querySelector('[data-lessons]').click()
    const section=[...main.querySelectorAll('.lessons details')].find(d=>d.querySelector('summary span').textContent.includes('Seção 3 - Resistência Friccional'))
    section.open=true
    section.ontoggle()
    return section
  }
  const section=openSection()
  const rows=section.querySelectorAll('.lessonRow')
  assert.equal(rows.length,4)
  const stored=()=>createHistory('local',null,localStorage,idle).lessonValues()
  function draft(row,value){
    const date=row.querySelector('input[type=date]')
    date.value=value
    date.onchange()
    return row.querySelector('button')
  }
  const first=draft(rows[0],'2026-01-12')
  assert.equal(first.textContent,'Submeter')
  assert.equal(stored().size,0)
  const minutes=rows[0].querySelector('input[type=number]')
  minutes.value='75'
  minutes.onchange()
  assert.equal(rows[0].querySelector('input[type=date]').value,'2026-01-12')
  assert.equal(stored().size,1)
  first.click()
  assert.equal(first.disabled,true)
  assert.equal(section.classList.contains('done'),false)
  assert.match(section.querySelector('summary').textContent,/1\/4 aulas/)
  assert.match(main.querySelector('.lessonProgress').textContent,/1h 15min/)
  draft(rows[1],'2026-01-15').click()
  draft(rows[2],'2026-01-13').click()
  const last=draft(rows[3],'2026-01-14')
  assert.equal(section.classList.contains('done'),false)
  last.click()
  assert.equal(section.classList.contains('done'),true)
  assert.match(section.querySelector('summary').textContent,/15\/01\/2026/)
  assert.match(main.querySelector('.lessonProgress').textContent,/3h 43min/)
  back()
  const reopened=openSection()
  assert.deepEqual([...reopened.querySelectorAll('input[type=date]')].map(d=>d.value),
    ['2026-01-12','2026-01-15','2026-01-13','2026-01-14'])
  assert.equal(createHistory('local',null,localStorage,idle).rows().length,0)
  assert.equal(createHistory('outro',null,localStorage,idle).lessonValues().size,0)
  const second=reopened.querySelectorAll('.lessonRow')[1]
  const save=draft(second,'2026-01-16')
  assert.ok([...stored().values()].includes('2026-01-15'))
  save.click()
  assert.match(reopened.querySelector('summary').textContent,/16\/01\/2026/)
  draft(second,'')
  assert.equal(reopened.classList.contains('done'),true)
  save.click()
  assert.equal(reopened.classList.contains('done'),false)
  assert.match(reopened.querySelector('summary').textContent,/3\/4 aulas/)
  assert.match(main.querySelector('.lessonProgress').textContent,/2h 56min/)
  assert.equal(stored().size,4)
})

test('Planejamento semanal compartilha datas com Aulas e exibe as 22 semanas',t=>{
  const {main,back}=openStudent(t)
  main.querySelector('[data-plan]').click()
  const picker=main.querySelector('select')
  const rows=()=>main.querySelectorAll('.weeklyLessons .lessonRow')
  const groups=()=>[...main.querySelectorAll('.weeklyLessons details')]
  const bar=()=>main.querySelector('.weeklyLessons progress')
  assert.ok(groups().length>4)
  assert.ok(groups().slice(4).every(d=>d.classList.contains('addedLessons')))
  assert.deepEqual(groups().slice(0,4).map(d=>d.querySelectorAll('.lessonRow').length),[3,2,4,2])
  assert.deepEqual(groups().slice(0,4).map(d=>d.querySelector('summary small').textContent),
    ['5h 30min · Transmissões','5h 00min · Transmissões','4h 05min · Transmissões','3h 20min · Transmissões'])
  assert.match(main.querySelector('[data-load]').textContent,/47h 56min/)
  assert.equal(bar().max,groups().length)
  assert.equal(bar().value,0)
  assert.match(rows()[0].textContent,/Videoaula 1.*2h 57min/)
  assert.doesNotMatch(groups()[0].textContent,/Capítulo/i)
  assert.match(rows()[0].textContent,/Nomenclatura.*Parte 1/i)
  groups()[0].open=true
  const first=rows()[0]
  const input=first.querySelector('input')
  input.value='2026-01-15'
  input.onchange()
  assert.equal(createHistory('local',null,localStorage,idle).lessonValues().size,0)
  first.querySelector('button').click()
  assert.equal(first.classList.contains('done'),true)
  assert.equal(rows()[1].querySelector('input').value,'')
  assert.equal(bar().value,0)
  assert.match(groups()[0].querySelector('summary').textContent,/1 de 3/)
  for(const row of [rows()[1],rows()[2]]){
    const date=row.querySelector('input')
    date.value='2026-01-16'
    date.onchange()
    row.querySelector('button').click()
  }
  assert.equal(bar().value,1)
  const remove=rows()[2].querySelector('input')
  remove.value=''
  remove.onchange()
  assert.equal(bar().value,1)
  rows()[2].querySelector('button').click()
  assert.equal(bar().value,0)
  let total=rows().length
  for(let week=2;week<=weeklyPlan.length;week++){
    main.querySelector('[data-next]').click()
    assert.ok(rows().length>0)
    if(week===19){
      assert.equal(main.querySelector('[data-sheet]').hidden,true)
      assert.equal(main.querySelector('[data-zoom]').hidden,true)
      assert.match(main.textContent,/Em laranja/)
    }
    total+=rows().length
    assert.equal(main.querySelector('.weeklyLessons .done'),null)
  }
  main.querySelector('[data-next]').click()
  assert.equal(total,planByVideo.size)
  assert.equal(rows().length,0)
  picker.value='1'
  picker.onchange()
  assert.equal(rows()[0].querySelector('input').value,'2026-01-15')
  back()
  main.querySelector('[data-lessons]').click()
  const section=[...main.querySelectorAll('details')].findLast(d=>d.querySelector('summary span').textContent.includes('Nomenclatura'))
  section.open=true
  section.ontoggle()
  assert.equal(section.querySelector('input[type=date]').value,'2026-01-15')
  assert.match(section.querySelector('.lessonRow').textContent,/Semana 1 · Arte Naval/)
  assert.equal(section.querySelectorAll('.lessonRow')[1].querySelector('input[type=date]').value,'2026-01-16')
})

test('BZ mantém as letras e o comentário original no treino e na revisão sem enviar o material',async t=>{
  const rows=Array.from({length:2},(_,i)=>({number:i+1,kind:'CORRETA',title:'Aula',prompt:'Exemplo privado '+i,
    choices:['Navio','Lancha','Balsa','Barco','Bote'],answer:'D',note:'Comentário da plataforma',reference:'Livro · p. 15'}))
  const attempts=[]
  const remote={read:async()=>[],write:async row=>attempts.push(row),bz:async()=>rows}
  const {main,root,history}=openStudent(t,[],{user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  const book=[...main.querySelectorAll('details')].find(node=>node.querySelector('summary').textContent==='Caderno BZ')
  book.open=true
  await book.ontoggle()
  await new Promise(resolve=>setImmediate(resolve))
  book.querySelector('button').click()
  assert.match(main.querySelector('.questionPrompt').textContent,/Exemplo privado 0/)
  assert.equal(main.querySelector('.bzNote'),null)
  assert.equal(main.querySelectorAll('.answers button').length,5)
  main.querySelector('.answers button').click()
  assert.match(main.querySelector('.answers .yes').textContent,/Barco/)
  assert.match(main.querySelector('.bzNote').textContent,/Comentário da plataforma/)
  assert.match(main.textContent,/Gabarito D/)
  assert.match(main.textContent,/Livro · p. 15/)
  main.querySelector('[data-next]').click()
  assert.match(main.querySelector('.questionPrompt').textContent,/Exemplo privado 1/)
  main.querySelectorAll('.answers button')[3].click()
  main.querySelector('[data-next]').click()
  assert.match(main.querySelector('h1').textContent,/1 acerto · 1 erro · 0 em branco/)
  root.querySelector('[data-shortcut]').click()
  history()
  main.querySelector('.attempt').click()
  assert.match(main.querySelector('.bzNote').textContent,/Comentário da plataforma/)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts.length,2)
  assert.doesNotMatch(JSON.stringify(attempts),/Exemplo privado|Comentário da plataforma|Lancha|Barco/)
})

test('BZ utiliza o OneDrive pessoal e não envia a credencial Graph ao arquivo',async t=>{
  const calls=[]
  const host=SHAREPOINT_SITES.personal.host
  const url='https://'+host+'/arquivo.json'
  const responses=[{id:'personal'},{'@microsoft.graph.downloadUrl':url},[{number:1}]]
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push({path,options})
    return Response.json(responses.shift())
  })
  const remote=sharePointHistory(async ()=>'session')
  assert.deepEqual(await remote.bz(),[{number:1}])
  assert.match(calls[1].path,/sites\/personal\/drive\/root:\/Praticos-BZ-01\.json/)
  assert.equal(calls[2].path.href,url)
  assert.equal(calls[2].options.credentials,'omit')
  assert.equal(calls[2].options.headers,undefined)
})

test('BZ rejeita caderno com gabarito ausente ou alternativa faltando',()=>{
  const item={number:1,kind:'CORRETA',title:'Tema',prompt:'Enunciado',choices:['Um','Dois','Três','Quatro','Cinco'],answer:'C',note:'Comentário',reference:'Fonte'}
  assert.throws(()=>parseBZ([{...item,answer:''}]))
  assert.throws(()=>parseBZ([{...item,answer:'E',choices:item.choices.slice(1)}]))
  assert.equal(parseBZ([{...item,choices:item.choices.slice(0,4)}])[0].options.length,4)
  assert.throws(()=>parseBZ([item,item]))
  assert.throws(()=>parseBZ([{...item,note:''}]))
})


test('Atividades e duração seguem as linhas com tempo da grade, inclusive gravações divididas entre semanas',()=>{
  const totals=[1075,1145,1410,1520,1330,1150,1340,1215,1275,1195,1185,1515,1080,1200,1125,960,915,710]
  const original=weeklyPlan.slice(0,18).map(w=>w.filter(a=>!a.added))
  const scheduled=original.map(week=>week.filter(a=>a.minutes))
  assert.deepEqual(scheduled.map(week=>week.length),[4,5,7,6,5,6,6,4,6,4,5,5,3,4,5,5,4,2])
  assert.deepEqual(scheduled.map(week=>week.reduce((sum,a)=>sum+a.minutes,0)),totals)
  for(const week of scheduled) for(const item of week){
    assert.ok(item.lessons.length)
    assert.doesNotMatch(item.activity,/capítulos? [0-9]/i)
    assert.ok(item.lessons.every(v=>v.lesson.title && v.dateKey))
  }
  const videos=original.flat(2).flatMap(item=>item.lessons)
  assert.equal(new Set(videos.map(v=>v.dateKey)).size,videos.length)
  assert.equal(videos.length,348)
  assert.match(weeklyPlan[1][4].lessons[0].lesson.title,/601.*Miguens/i)
  assert.equal(weeklyPlan[11][1].lessons.length,1)
  assert.equal(weeklyPlan[13][2].lessons.length,2)
  assert.equal(weeklyPlan[14][1].lessons.length,3)
  assert.equal(weeklyPlan[15][1].lessons.length,2)
  assert.equal(weeklyPlan[16][0].lessons.length,3)
  assert.match(weeklyPlan[16][1].lessons[0].lesson.title,/5.*Parte 1/)
  assert.equal(weeklyPlan[17].filter(a=>!a.minutes).length,3)
})

test('Plano de 22 semanas distribui as aulas restantes e separa as gravações de outra turma',()=>{
  const extra=weeklyPlan.map(w=>w.filter(a=>a.added))
  assert.equal(extra.length,22)
  assert.equal(planByVideo.size,742)
  assert.equal(relatedWeek.size,78)
  for(const [key,week] of relatedWeek){
    assert.ok(week<=18 && !planByVideo.has(key))
  }
  for(const week of extra){
    assert.ok(week.length>0)
    assert.ok(week.every(a=>a.planned && a.lessons.length))
  }
  const videos=extra.flat().flatMap(a=>a.lessons)
  assert.equal(videos.length,394)
  const newBooks=videos.filter(v=>v.source==='Bibliografia nova')
  assert.equal(newBooks.length,39)
  assert.ok(newBooks.every(v=>planByVideo.get(v.minutesKey).week<=18))
  assert.ok(weeklyPlan.slice(18).flat().every(a=>a.referenceMinutes>0))
  assert.equal(weeklyPlan[17].at(-1).planned,false)
  assert.equal(extra.flat().filter(a=>a.referenceMinutes).flatMap(a=>a.lessons).length,68)
})

test('Cadernos privados mantêm a numeração e apresentam as razões após responder',async t=>{
  const item={number:1,kind:'CORRETA',title:'Aula',prompt:'Texto de estudo',
    choices:['Um','Dois','Três','Quatro','Cinco'],answer:'C',note:'Comentário oficial',reference:'Livro'}
  const reasons=['Um motivo','Dois motivos','Três motivos','Quatro motivos','Cinco motivos']
  const books=[{id:'01',title:'Caderno BZ',rows:[item]},
    {id:'naval-22',title:'Arte Naval',rows:[{...item,number:2,reasons,subject:'Arte naval',subtopic:'Carena'}]}]
  const rows=parseBZ({books})
  assert.deepEqual(rows.map(q=>q.id),['bz.caderno.01.1','bz.caderno.naval-22.2'])
  assert.throws(()=>parseBZ({books:[books[0],books[0]]}))
  assert.throws(()=>parseBZ({books:[{...books[1],rows:[{...item,reasons:['A']}]}]}))
  const read=changes=>parseBZ({books:[{...books[1],rows:[{...books[1].rows[0],...changes}]}]})[0]
  for(const reasons of [undefined,null,[],Array(5).fill(' ')]){
    const question=read({reasons})
    assert.equal(question.reasons,undefined)
    assert.deepEqual(question.options[0],['Três',item.note,'C'])
  }
  assert.throws(()=>read({reasons:[],note:' '}))
  assert.throws(()=>read({reasons:[],disputed:true}))
  assert.throws(()=>read({answer:'X'}))
  assert.equal(read({answer:'X',cancelled:true}).options.length,5)
  const remote={read:async()=>[],write:async()=>{},bz:async()=>({books})}
  const {main}=openStudent(t,[],{user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  const menu=[...main.querySelectorAll('details')].find(el=>el.querySelector('summary').textContent==='Caderno BZ')
  menu.open=true
  await menu.ontoggle()
  await new Promise(resolve=>setImmediate(resolve))
  main.querySelector('[data-topic="Arte naval"]').parentElement.querySelector('.browse').click()
  const subtopic=main.querySelector('select[aria-label=Subtema]')
  subtopic.value='Carena'
  subtopic.onchange()
  assert.equal(main.querySelectorAll('[data-item]').length,1)
  main.querySelector('[data-item]').click()
  assert.equal(main.querySelector('.bzNote'),null)
  main.querySelector('.answers button').click()
  const note=main.querySelector('.bzNote')
  assert.match(note.textContent,/Comentário oficial/)
  assert.equal(note.querySelectorAll('p').length,5)
  assert.match(note.querySelectorAll('p')[2].textContent,/C · Correta. Três motivos/)
})

for(const user of ['amael-notini','bernardonotini@energeticabr.com']){
test('Praticagem recupera os cadernos após falha para '+user,async t=>{
  const item={number:2,kind:'CORRETA',title:'Aula',prompt:'Identifique a figura',
    choices:['Um','Dois','Três','Quatro','Cinco'],answer:'C',note:'Comentário',reference:'Livro',
    reasons:['A','B','C','D','E'],subject:'Arte naval',subtopic:'Carena'}
  const books=[{id:'naval-22',title:'Arte Naval',rows:[item]}]
  const remote={read:async()=>[],write:async()=>{},practiceBooks:async()=>{throw Error("offline")}}
  const {main}=openStudent(t,[],{user,remote})
  await new Promise(resolve=>setImmediate(resolve))

  assert.equal(main.querySelector('.studyStats'),null)
  const total=expandedBank().items.length
  remote.practiceBooks=async()=>({books})
  main.querySelector('[data-training] button').click()
  assert.equal(main.querySelector('.studyStats'),null)
  assert.match(main.textContent,/Carregando treino/)
  assert.ok(main.querySelector('.app-loading__anchor'))
  assert.equal(main.querySelector('[role=progressbar]').textContent,'50%')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(main.querySelector('.loadingVeil'),null)
  assert.match(main.querySelector('[data-training]').textContent,/1 questão dos cadernos BZ/)
  assert.ok(main.textContent.includes((total+1).toLocaleString('pt-BR')+' questões de treino'))
})
}

test('Figuras da questão e das alternativas permanecem associadas às letras na revisão',async t=>{
  const figure={alt:'Figura da questão',data:'data:image/png;base64,iVBORw0KGgo='}
  const optionFigure={alt:'Figura da alternativa C',data:'data:image/png;base64,iVBORw0KGgo='}
  const item={number:2,kind:'CORRETA',title:'Aula',prompt:'Identifique a figura',
    choices:['Um','Dois','Três','Quatro','Cinco'],answer:'C',note:'Comentário',reference:'Livro',
    reasons:['A','B','C','D','E'],subject:'Arte naval',subtopic:'Carena',
    figures:[figure],choiceFigures:{C:[optionFigure]}}
  const books=[{id:'naval-22',title:'Arte Naval',rows:[item]}]
  assert.throws(()=>parseBZ({books:[{...books[0],rows:[{...item,figures:[{alt:'X',data:'javascript:alert(1)'}]}]}]}))
  const remote={read:async()=>[],write:async()=>{},practiceBooks:async()=>({books})}
  const {main}=openStudent(t,[],{user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  main.querySelector('[data-topic="Arte naval"]').parentElement.querySelector('.browse').click()
  main.querySelector('[data-item="bz.caderno.naval-22.2"]').click()
  assert.equal(main.querySelector('.questionFigure').alt,'Figura da questão')
  assert.equal(main.querySelectorAll('.answers button')[2].querySelector('img').alt,'Figura da alternativa C')
  main.querySelectorAll('.answers button')[2].click()
  assert.match(main.textContent,/Gabarito C/)
  await new Promise(resolve=>setImmediate(resolve))
})

test('Cancelada entra no subtema e exibe a referência sem pontuar nem lançar tentativa',async t=>{
  const item={number:1,kind:'CORRETA',title:'Aula',prompt:'Texto de estudo',
    choices:['Um','Dois','Três','Quatro','Cinco'],answer:'C',note:'Comentário oficial',reference:'Livro'}
  const reasons=['Um motivo','Dois motivos','Três motivos','Quatro motivos','Cinco motivos']
  const books=[{id:'01',title:'Caderno BZ',rows:[item]},
    {id:'naval-22',title:'Arte Naval',rows:[{...item,number:2,cancelled:true,reasons,subject:'Arte naval',subtopic:'Carena'}]}]
  const rows=parseBZ({books})
  assert.deepEqual(rows.map(q=>q.id),['bz.caderno.01.1','bz.caderno.naval-22.2'])
  assert.throws(()=>parseBZ({books:[books[0],books[0]]}))
  assert.throws(()=>parseBZ({books:[{...books[1],rows:[{...item,reasons:['A']}]}]}))
  const attempts=[]
  const remote={read:async()=>[],write:async row=>attempts.push(row),practiceBooks:async()=>({books})}
  const {main}=openStudent(t,[],{user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  main.querySelector('[data-topic="Arte naval"]').parentElement.querySelector('.browse').click()
  const subtopic=main.querySelector('select[aria-label=Subtema]')
  subtopic.value='Carena'
  subtopic.onchange()
  assert.equal(main.querySelectorAll('[data-item]').length,1)
  main.querySelector('[data-item]').click()
  assert.equal(main.querySelector('.bzNote'),null)
  main.querySelector('.answers button').click()
  const note=main.querySelector('.bzNote')
  assert.match(note.textContent,/Comentário oficial/)
  assert.equal(note.querySelectorAll('p').length,5)
  assert.match(main.textContent,/Cancelada · Sem pontuação/)
  assert.equal(main.querySelector('.answers .yes,.answers .no'),null)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts.length,0)
  main.querySelector('[data-next]').click()
  assert.match(main.querySelector('h1').textContent,/0 acertos · 0 erros · 0 em branco/)
})

test('Gabarito divergente mostra análise e alternativas repetidas sem pontuar nem registrar tentativa',async t=>{
  const item={number:2,kind:'CORRETA',title:'Aula',prompt:'Questão com alternativas repetidas',
    choices:['Duplicada','Dois','Três','Duplicada','Cinco'],answer:'D',note:'A e D são idênticas.',reference:'Livro',
    reasons:['A também coincide.','Análise B.','Análise C.','A e D coincidem.','Análise E.'],
    subject:'Arte naval',subtopic:'Carena',disputed:true}
  const books=[{id:'naval-22',title:'Arte Naval',rows:[item]}]
  const [question]=parseBZ({books})
  assert.equal(question.disputed,true)
  assert.equal(question.cancelled,false)
  assert.throws(()=>parseBZ({books:[{...books[0],rows:[{...item,disputed:false}]}]}))
  assert.throws(()=>parseBZ({books:[{...books[0],rows:[{...item,cancelled:true}]}]}))
  const attempts=[]
  const remote={read:async()=>[],write:async row=>attempts.push(row),practiceBooks:async()=>({books})}
  const {main}=openStudent(t,[],{user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  main.querySelector('[data-topic="Arte naval"]').parentElement.querySelector('.browse').click()
  const row=main.querySelector('[data-item="bz.caderno.naval-22.2"]')
  assert.match(row.textContent,/Gabarito em revisão · Sem pontuação/)
  row.click()
  main.querySelector('.answers button').click()
  assert.match(main.textContent,/Gabarito em revisão · Sem pontuação · Gabarito BZ D/)
  assert.match(main.querySelector('.bzNote').textContent,/A e D são idênticas/)
  assert.equal(main.querySelector('.answers .yes,.answers .no'),null)
  assert.doesNotMatch(main.querySelector('.bzNote').textContent,/Correta\.|Incorreta\./)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts.length,0)
  main.querySelector('[data-next]').click()
  assert.match(main.querySelector('h1').textContent,/Estudo concluído · Sem pontuação/)
})

for(const user of ['amael-notini','bernardonotini@energeticabr.com']){
  for(const master of [false,true]){
    test('Totais só após índice e histórico completos, detalhes sob demanda · '+user+' · '+master,async t=>{
      const turn=()=>new Promise(resolve=>setImmediate(resolve))
      const topic=master?'Carta náutica':'Arte naval'
      const id=master?'ma.enauti.3.1.1':'bz.caderno.naval-22.2'
      const entry=master? [id,topic,'Média',false,false,false,'a'.repeat(64),130,false]
        : ['naval-22','Arte Naval',2,topic,'Carena',false,false,130,false]
      const last=master? ['ma.enauti.3.2.1',topic,'Média',false,false,false,'a'.repeat(64),130,false]
        : ['naval-22','Arte Naval',3,topic,'Carena',true,false,130,false]
      const detail=master?{id,topic,prompt:'Enunciado sob demanda',answers:['Sim','Não'],key:0,
        solution:'Comentário',difficulty:'Média'}:{id:'naval-22',title:'Arte Naval',rows:[
          {number:2,kind:'CORRETA',title:'Aula',prompt:'Enunciado sob demanda',choices:['A','B','C','D','E'],
           answer:'C',note:'Comentário',reference:'Livro',reasons:['A','B','C','D','E'],subject:topic,subtopic:'Carena'}]}
      let finishHistory,finishIndex
      const history=new Promise(resolve=>{finishHistory=resolve})
      const tail=new Promise(resolve=>{finishIndex=resolve})
      const requests=[]
      const remote={read:()=>history,practiceBooks:async ({page,block,revision})=>{
        requests.push({page,block})
        if(block!==undefined){
          assert.equal(revision,'r1')
          return {revision,block,details:[detail]}
        }
        if(page) await tail
        return {revision:'r1',total:2,pageSize:1,blockSize:1,page,entries:[page?last:entry]}
      }}
      const {main}=openStudent(t,[],{master,user,remote})
      const stats=()=>main.querySelector('.studyStats')
      await turn()
      assert.equal(stats(),null)
      finishIndex()
      await turn()
      assert.equal(stats(),null)
      finishHistory([])
      for(let i=0;i<50 && !stats();i++) await turn()
      assert.equal(requests.length,2)
      const count=(master?100:expandedBank().items.length)+1
      assert.equal(stats().querySelectorAll('strong')[1].textContent,count.toLocaleString('pt-BR'))
      assert.ok(main.textContent.includes(count.toLocaleString('pt-BR')+' questões de treino'))
      main.querySelector('[data-topic="'+topic+'"]').parentElement.querySelector('.browse').click()
      main.querySelector('[data-item="'+id+'"]').click()
      await turn()
      assert.equal(requests.filter(r=>r.block===0).length,1)
      assert.match(main.querySelector('.questionPrompt').textContent,/Enunciado sob demanda/)
      assert.equal(main.querySelectorAll('.answers button').length,master?2:5)
    })
  }
}

test('Recusa índice parcial ou de duas versões diferentes',async t=>{
  const practiceBooks=async ({page})=>({revision:page?'v2':'v1',total:2,pageSize:1,blockSize:1,page,
    entries:[['naval-22','Arte Naval',page+1,'Arte naval','Carena',false,false,120,false]]})
  const {main}=openStudent(t,[],{user:'amael-notini',remote:{read:async()=>[],practiceBooks}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(main.querySelector('.studyStats'),null)
  assert.match(main.textContent,/confirmar o total/)
})

const flexibleItem={number:1,kind:'V ou F',title:'Revisão',prompt:'A afirmação é verdadeira?',
  choices:['Verdadeiro','Falso'],answer:'F',note:'Explicação do caderno',reference:'Caderno de prova',subject:'Arte naval',subtopic:'Carena'}

function readFormat(row){
  return parseBZ({books:[{id:'flex',title:'Caderno',rows:[{...flexibleItem,...row}]}]})[0]
}

test('A quantidade de alternativas vem da fonte e limita as letras, figuras e comentários',()=>{
  for(const count of [2,3,4,5,6,27]){
    const choices=Array.from({length:count},(_,i)=>'Opção '+i)
    const answer=count===27?'AA':'ABCDEF'[count-1]
    const q=readFormat({choices,answer,reasons:choices})
    assert.equal(q.options.length,count)
    assert.equal(q.options[0][2],answer)
    assert.throws(()=>readFormat({choices,answer,reasons:choices.slice(1)}))
  }
  assert.throws(()=>readFormat({answer:'C'}))
  assert.throws(()=>readFormat({choiceFigures:{C:[]}}))
  assert.throws(()=>readFormat({choices:['Única'],answer:'A'}))
  assert.throws(()=>readFormat({format:'open',choices:[],answer:'A'}))
  assert.throws(()=>readFormat({format:'open',choices:[],answer:null,note:' '}))
  assert.equal(readFormat({format:'vf',answer:'V'}).options[0][0],'Verdadeiro')
  assert.equal(readFormat({format:'vf',choices:['F','V'],answer:'F'}).options[0][0],'Falso')
  assert.equal(readFormat({format:'study',answer:'?',disputed:true}).unkeyed,true)
})

async function openFormat(t,row){
  const books=[{id:row.format==='open'?'leitura-teste':'formato',title:'Caderno',rows:[{...flexibleItem,...row}]}]
  const attempts=[]
  const remote={read:async()=>[],write:async row=>attempts.push(row),practiceBooks:async()=>({books})}
  const {main}=openStudent(t,[],{user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  main.querySelector('[data-topic="Arte naval"]').parentElement.querySelector('.browse').click()
  const subtopic=main.querySelector('select[aria-label=Subtema]')
  subtopic.value='Carena'
  subtopic.onchange()
  assert.equal(main.querySelectorAll('[data-item]').length,1)
  main.querySelector('[data-item]').click()

  return {main,attempts}
}

test('Aberta só revela a resposta, sem campo de texto, nota ou gravação no histórico',async t=>{
  const {main,attempts}=await openFormat(t,{kind:'Leitura',format:'open',choices:[],answer:null})
  assert.equal(main.querySelector('input,textarea,.bzNote'),null)
  const buttons=main.querySelectorAll('.answers button')
  assert.equal(buttons.length,1)
  assert.equal(buttons[0].textContent,'Ver resposta')
  buttons[0].click()
  assert.match(main.querySelector('.bzNote').textContent,/Explicação do caderno/)
  assert.equal(main.querySelector('.yes,.no,[data-sync],input,textarea'),null)
  assert.doesNotMatch(main.textContent,/Você acertou|Resposta incorreta|Gabarito A|em branco/)
  main.querySelector('[data-next]').click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(main.querySelector('h1').textContent,/Estudo concluído/)
  assert.equal(attempts.length,0)
})

for(const selected of [0,1]) test('V ou F corrige imediatamente e registra uma única tentativa · '+selected,async t=>{
  const {main,attempts}=await openFormat(t,{format:'vf'})
  const buttons=main.querySelectorAll('.answers button')
  assert.deepEqual([...buttons].map(el=>el.textContent),['Verdadeiro','Falso'])
  buttons[selected].click()
  buttons[1-selected].click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(main.textContent,selected?/Você acertou!/:/Resposta incorreta/)
  assert.match(main.textContent,/Gabarito Falso/)
  assert.equal(attempts.length,1)
  assert.equal(attempts[0].Acertou,selected?'Sim':'Nao')
})

test('Bloco V/F mantém o identificador e só lança a questão quando todas foram respondidas',async t=>{
  const item={prompt:'Julgue os itens. ( ) Primeiro item. ( ) Segundo item. ( ) Terceiro item.',
    choices:['V – F – V','F – V – V','V – V – V','V – F – F','F – F – V'],answer:'A'}
  const {main,attempts}=await openFormat(t,item)
  const groups=main.querySelectorAll('.answers section')
  assert.equal(groups.length,3)
  assert.equal(main.querySelector('.bzNote'),null)
  groups[1].querySelector('button[value="V"]').click()
  assert.match(groups[1].textContent,/Incorreto · Falso/)
  assert.doesNotMatch(groups[0].textContent,/Correto|Incorreto/)
  assert.equal(attempts.length,0)
  groups[0].querySelector('button[value="F"]').click()
  groups[2].querySelector('button[value="F"]').click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts.length,1)
  assert.equal(attempts[0].Resposta,'FVF')
  assert.equal(attempts[0].Gabarito,'VFV')
  assert.equal(attempts[0].Acertou,'Nao')
  assert.match(main.querySelector('.bzNote').textContent,/Explicação do caderno/)
  assert.equal(readFormat({...item,cancelled:true,answer:'X'}).series,undefined)
  assert.equal(readFormat({...item,prompt:'Sem a lista de afirmações'}).series,undefined)
})

test('Quatro alternativas da fonte aparecem de A a D, sem quinta opção',async t=>{
  const {main,attempts}=await openFormat(t,{choices:['Norte','Sul','Leste','Oeste'],answer:'D',kind:'Escolha uma'})
  const buttons=main.querySelectorAll('.answers button')
  assert.equal(buttons.length,4)
  assert.match(buttons[3].textContent,/D.+Oeste/)
  buttons[3].click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts[0].Acertou,'Sim')
  assert.equal(attempts[0].Gabarito,'D')
})

test('Questão com chave ausente não indica A nem produz tentativa',async t=>{
  const {main,attempts}=await openFormat(t,{format:'study',answer:'?',disputed:true,choices:['Uma','Outra','Terceira']})
  main.querySelector('.answers button').click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts.length,0)
  assert.doesNotMatch(main.textContent,/Gabarito BZ A|Você acertou|Resposta incorreta/)
  assert.match(main.querySelector('.bzNote').textContent,/Explicação do caderno/)
})

test('Quatro letras permanecem corretas no modo de revisão',async t=>{
  const {main}=await openFormat(t,{choices:['Norte','Sul','Leste','Oeste'],answer:'D',kind:'Marque a correta'})
  const buttons=main.querySelectorAll('.answers button')
  buttons[2].click()
  assert.match(main.textContent,/Gabarito D/)
  assert.equal(buttons[3].className,'yes')
  assert.equal(buttons[2].className,'no')
})

test('reinício de Bernardo descarta respostas antigas locais e remotas e conserva aulas e novas tentativas',async()=>{
  const {window}=new JSDOM('',{url:'https://localhost'})
  const storage=window.localStorage
  for(const profile of ['bernardonotini@energeticabr.com','mestre:bernardonotini@energeticabr.com','mestre:amael-notini']){
    const prefix='nb.praticagem.v2.'+encodeURIComponent(profile)+'.'
    const old=attempt(profile,q,no,new Date('2026-12-31T22:39:00Z'))
    const recent=attempt(profile,q,yes,new Date('2026-12-31T22:42:00Z'))
    const lesson={...old,Title:'aula:1',Questao:'video',Resposta:'ok'}
    for(const row of [old,{...old,Title:'offline',saved:false},lesson]){
      storage.setItem(prefix+row.Title,JSON.stringify({saved:true,...row}))
    }
    const writes=[]
    const history=createHistory(profile,{read:async()=>[old,recent],write:async row=>writes.push(row)},storage,idle)
    const reset=profile.includes('@')
    assert.equal(history.rows().length,reset?0:2)
    await history.sync()
    assert.equal(history.rows().length,reset?1:3)
    assert.equal(history.lessonValues().get('video'),'ok')
    assert.equal(writes.length,reset?0:1)
    assert.equal(storage.getItem(prefix+old.Title)===null,reset)
  }
  window.close()
})
