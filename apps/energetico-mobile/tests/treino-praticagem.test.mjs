import test from 'node:test'
import assert from 'node:assert/strict'
import { chooseQuestion, examCounts, exposureLog, learner } from '../src/ui/treino-praticagem.js'
import { expandedBank } from '../src/ui/cadernos-praticagem.js'
import { questions } from '../src/ui/praticagem.js'

const now = Date.UTC(2026,10,12)
const minute = 60000
const day = 1440*minute
const sample = Array.from({length:10},(_,id)=>({id,topic:id%2?'A':'B'}))
const row = (id,time,hit)=>({Questao:String(id),Instante:new Date(time).toISOString(),Acertou:hit?'Sim':'Nao'})
const other = sample.slice(1,6).map(q=>row(q.id,now+1,true))
const pick = (rows,at,seen=new Map())=>chooseQuestion([sample[0]],learner(sample,rows),seen,new Map(),at)

test('bloqueio por tempo e por cinco itens distintos, inclusive no histórico recuperado',()=>{
  const wrong=row(0,now,false)
  assert.equal(pick([wrong,...other],now+10*minute-1),null)
  assert.equal(pick([wrong,...other.slice(0,4),other[0]],now+day),null)
  assert.equal(pick([wrong,...other],now+10*minute),sample[0])
})

test('acertos espaçados e reinício após erro',()=>{
  let time=now
  const rows=[]
  for(const days of [1,3,7,14,30,30]){
    rows.push(row(0,time,true))
    rows.push(...other.map(r=>({...r,Instante:new Date(time+1).toISOString()})))
    const due=time+days*day
    assert.equal(pick(rows,due-1),null)
    assert.equal(pick(rows,due),sample[0])
    time=due
  }
  rows.push(row(0,time,false))
  rows.push(...other.map(r=>({...r,Instante:new Date(time+1).toISOString()})))
  assert.equal(pick(rows,time+10*minute),sample[0])
})

test('pular adia por usuário e volta só após as demais opções e o intervalo sem lançar tentativa',()=>{
  const store=new Map()
  const cache={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)}
  const session=exposureLog(cache,'aluno')
  session.defer(sample[0],now)
  const model=learner(sample,[])
  function next(time){
    const log=exposureLog(cache,'aluno')
    return chooseQuestion(sample,model,log.seen,new Map(),time,()=>0.8,log.pending)
  }
  assert.notEqual(next(now+day),sample[0])
  for(const q of sample.slice(1,6)) session.mark(q,now+9*minute)
  assert.notEqual(next(now+9*minute),sample[0])
  const snapshot=new Map(store)
  for(const master of [false,true]){
    for(const [key,value] of snapshot) store.set(key,value)
    const log=exposureLog(cache,'aluno')
    const draw=()=>chooseQuestion(sample,model,log.seen,new Map(),now+11*minute,()=>0.8,log.pending,master)
    for(let i=0;i<4;i++){
      const q=draw()
      assert.ok(q && q!==sample[0])
      log.mark(q,now+11*minute+i)
    }
    assert.equal(draw(),sample[0])
  }
  assert.equal(model.items.size,0)
  assert.equal(exposureLog(cache,'outro').pending.size,0)
  exposureLog(cache,'aluno').resolve(sample[0])
  assert.equal(exposureLog(cache,'aluno').pending.size,0)
})

test('sair sem responder e reabrir preserva o intervalo por usuário',()=>{
  const store=new Map()
  const cache={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)}
  const session=exposureLog(cache,'aluno')
  session.mark(sample[0],now)
  assert.equal(pick([],now+day,exposureLog(cache,'aluno').seen),null)
  assert.equal(pick([],now,exposureLog(cache,'outra').seen),sample[0])
  for(const q of sample.slice(1,6)) session.mark(q,now+9*minute)
  assert.equal(pick([],now+minute,exposureLog(cache,'aluno').seen),null)
  assert.equal(pick([],now+11*minute,exposureLog(cache,'aluno').seen),sample[0])
})

test('frequência dos cadernos válidos, alternância e espaço para temas sem prova',()=>{
  const {items,exams}=expandedBank(questions())
  const counts=examCounts(exams)
  assert.equal([...counts.values()].reduce((a,b)=>a+b),253)
  assert.equal(counts.get('Manobra'),exams.filter(e=>e.code.startsWith('dpc')).flatMap(e=>e.active).filter(q=>q.topic==='Manobra').length)
  const baseline=learner(items,[])
  const tally=new Map()
  for(let i=0;i<200;i++){
    const q=chooseQuestion(items,baseline,new Map(),counts,now,()=>i/200)
    tally.set(q.topic,(tally.get(q.topic)??0)+1)
  }
  assert.equal(tally.size,new Set(items.map(q=>q.topic)).size)
  assert.ok(tally.get('Manobra')>tally.get('Correntes')*3)
  const log=exposureLog(null,'aluno')
  let last
  for(let i=0;i<60;i++){
    const q=chooseQuestion(items,baseline,log.seen,counts,now+i,()=>0)
    assert.notEqual(q.topic,last)
    assert.ok(!log.seen.has(String(q.id)))
    log.mark(q,now+i)
    last=q.topic
  }
})

test('mudança de desempenho muda o próximo sorteio e preserva questões inéditas',()=>{
  const pool=sample.slice(0,2)
  const draw=hits=>{
    const rows=sample.slice(2).map(q=>row(q.id,now,q.topic===hits))
    return chooseQuestion(pool,learner(sample,rows),new Map(),new Map(),now+day,()=>0.5)
  }
  assert.equal(draw('A').topic,'B')
  assert.equal(draw('B').topic,'A')
  const review=learner(sample,[row(0,now,false),...other])
  const mix=[sample[0],sample[6]]
  assert.equal(chooseQuestion(mix,review,new Map(),new Map(),now+day,()=>0),sample[0])
  assert.equal(chooseQuestion(mix,review,new Map(),new Map(),now+day,()=>0.9),sample[6])
})

test('o treino de correntes alterna deriva e velocidade mesmo com valores e sentidos diferentes',()=>{
  const pool=questions().filter(q=>q.topic==='Correntes')
  const model=learner(pool,[])
  const log=exposureLog(null,'aluno')
  const methods=new Set()
  let last
  for(let i=0;i<40;i++){
    const q=chooseQuestion(pool,model,log.seen,new Map(),now+i,()=>0)
    const lateral=q.prompt.includes('afastamento lateral')
    assert.notEqual(lateral,last)
    log.mark(q,now+i)
    last=lateral
    methods.add(lateral)
  }
  assert.equal(methods.size,2)
})

test('revisões e inéditas usam outro modelo quando possível e mantêm o treino se só sobrar um',()=>{
  const pool=['distância','distância','tempo'].map((family,id)=>({id,topic:'Navegação',family}))
  const seen=new Map([['0',now]])
  const due=[row(1,now-day,false),row(2,now-day,false),...sample.slice(3,8).map(q=>row(q.id,now-minute,true))]
  const bank=[...pool,...sample.slice(3)]
  for(const rows of [due,due.slice(1),[due[0],...due.slice(2)],[]]){
    const model=learner(bank,rows)
    assert.equal(chooseQuestion(pool,model,seen,new Map(),now,()=>0),pool[2])
    assert.equal(chooseQuestion(pool.slice(0,2),model,seen,new Map(),now,()=>0),pool[1])
  }
})

test('em associações de um único modelo evita reutilizar até um dos casos anteriores',()=>{
  const group=questions().filter(q=>q.topic==='Balizamento')
  const model=learner(group,[])
  const q=chooseQuestion(group,model,new Map([[String(group[0].id),now]]),new Map(),now,()=>0)
  for(const part of group[0].prompt.split('\n').slice(1)){
    assert.ok(!q.prompt.includes(part.split(' · ')[1]))
  }
})

test('consulta manual no mesmo dia não acumula intervalos',()=>{
  const rows=[row(0,now,true),row(0,now+minute,true)]
  assert.equal(learner(sample,rows).items.get('0').due,now+minute+day)
})

test('Mestre Amador intercala cálculos, carta, rumos e estima mesmo com questões puladas',()=>{
  const pool=Array.from({length:40},(_,id)=>({
    id:String(id),topic:['Navegação','Carta náutica','Rumos e marcações','Navegação estimada'][id%4],
    prompt:id%8<4?'Tempo em '+id:'Distância em '+id
  }))
  const model=learner(pool,[])
  const seen=new Map()
  const pending=new Set(pool.map(q=>q.id))
  const topics=[]
  for(let i=0;i<24;i++){
    const q=chooseQuestion(pool,model,seen,new Map(),now+i,()=>0,pending,true)
    assert.ok(!topics.slice(-3).includes(q.topic))
    topics.push(q.topic)
    seen.set(q.id,now+i)
  }
})

test('sem gabarito sai do sorteio após a visita, inclusive ao pular e reabrir',()=>{
  const data=new Map()
  const storage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}
  const log=exposureLog(storage,'aluno')
  const q={id:'ma.enauti.utc',topic:'GPS',pending:true}
  const model=learner([...sample,q],[])
  const draw=(session,item)=>chooseQuestion([item],model,session.seen,new Map(),now+day,()=>0,session.pending,true)
  assert.equal(draw(log,q),q)
  log.mark(q,now)
  assert.equal(draw(log,q),null)
  log.defer(q,now)
  assert.equal(log.pending.has(q.id),false)
  for(const item of sample) log.mark(item,now+11*minute)
  const restored=exposureLog(storage,'aluno')
  assert.equal(draw(restored,q),null)
  assert.equal(draw(exposureLog(storage,'outro'),q),q)
  const corrected={...q,pending:false}
  assert.equal(draw(restored,corrected),corrected)
  assert.equal(model.items.size,0)
})
