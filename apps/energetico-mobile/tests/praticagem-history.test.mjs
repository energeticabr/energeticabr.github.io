import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {attempt, dailyResults, createHistory, sharePointHistory, showHistory} from '../src/chat/praticagem-history.js'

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
