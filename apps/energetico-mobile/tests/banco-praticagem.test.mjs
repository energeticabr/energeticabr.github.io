import { completeBank } from '../src/ui/pscpp/banco.js'
import { focusedCases } from '../src/ui/pscpp/avancadas.js'
import { difficulty } from '../src/ui/pscpp/niveis.js'
import { caseStudies } from '../src/ui/autorais-pscpp.js'
import { classify } from '../src/ui/pscpp/recorte.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {questions} from '../src/ui/praticagem.js'
import {examLibrary,displayOptions} from '../src/ui/cadernos-praticagem.js'
import {distribution} from '../src/ui/pscpp/banco.js'
import {axis,reserve} from '../src/ui/pscpp/recorte.js'

// Validação do acervo anterior, fora do treino publicado.
function fullBank(legacy){
  const original=caseStudies().filter(q=>!q.id.includes('-cen-')).map(classify)
  const exams=examLibrary()
  const items=[...legacy,...exams.flatMap(exam=>exam.active),...original]
  // O lote complementar não desloca itens nem altera os IDs das tentativas.
  const base=items.filter(q=>!/^ca2[2-5][ab]$/.test(q.collection))
  const drills=completeBank(base,exams)
  items.push(...drills,...focusedCases())
  for(const q of items) if(!q.scan && !q.difficulty) q.difficulty=difficulty(q)
  return {exams,original,items,drills}
}

const {items,exams,drills}=fullBank(questions())

test('banco alinhado ao recorte: total líquido, identificadores, alternativas e justificativas',()=>{
  assert.equal(items.length,17134)
  assert.equal(new Set(items.map(q=>String(q.id))).size,items.length)
  assert.equal(new Set(items.map(q=>q.stem || q.prompt)).size,items.length)
  for(const q of items){
    assert.ok(q.source && q.topic && q.prompt && !q.annulled,q.id)
    assert.match(String(q.id),/^[a-z0-9.-]{1,60}$/)
    assert.equal(q.options.length,q.scan?5:4,q.id)
    assert.equal(new Set(q.options.map(o=>o[1])).size,q.options.length,q.id)
    const answers=q.options.map(o=>o[0].trim())
    assert.equal(new Set(answers).size,answers.length,q.id)
    for(const [option,explanation] of q.options){
      assert.ok(option.trim() && explanation.length>18,q.id)
      assert.doesNotMatch(option+explanation+q.prompt,/NaN|undefined|Infinity|\$\{|\uFFFD/,q.id)
    }
  }
  assert.equal(drills.length,14538)
  assert.ok(drills.every(q=>q.source.includes('2-A') && !q.scan && !q.origin && q.family))
})

test('distribuição integral por maiores restos e reserva para o programa de 2026',()=>{
  const {historical,history,targets,slots,dedicated}=distribution(exams)
  assert.equal(historical,253)
  assert.equal(dedicated,2400)
  assert.equal(slots,13600)
  const tally=new Map()
  const extra=items.filter(q=>/^ca2[2-5][ab]$/.test(q.collection))
  assert.equal(extra.length,100)
  const baseline=new Set(drills.slice(0,13531))
  for(const q of items){
    if(extra.includes(q)||q.supplement||String(q.id).startsWith('ps27.caso-')||(q.family&&!baseline.has(q))) continue
    const seed=q.seedTopic ?? q.topic
    const area=axis[seed] ?? seed
    tally.set(area,(tally.get(area)??0)+1)
  }
  assert.deepEqual(tally,targets)
  assert.equal(targets.get('Economia marítima'),760)
  assert.equal(targets.get('Direito processual marítimo'),863)
  for(const [topic,n] of targets){
    const exact=(history.get(topic)??0)*slots/historical
    assert.ok(Math.abs(n-(reserve[topic]??0)-exact)<1,topic)
  }
})

test('expansão usa incidência reclassificada e contabiliza provas dentro da cota',()=>{
  const {targets}=distribution(exams,760,{},false)
  const lote=[...items.filter(q=>q.supplement),...drills.slice(13531,14418)]
  assert.equal(lote.length,900)
  for(const q of lote){
    const area=axis[q.topic]??q.topic
    targets.set(area,(targets.get(area)??0)-1)
  }
  assert.equal(targets.get('Economia marítima'),-80)
  assert.equal(targets.get('Direito processual marítimo'),-60)
  targets.delete('Economia marítima')
  targets.delete('Direito processual marítimo')
  for(const [area,left] of targets) assert.equal(left,0,area)
  assert.equal(items.filter(q=>q.topic==='Economia marítima').length,860)
  assert.equal(items.filter(q=>q.topic==='Direito processual marítimo').length,942)
})

test('recortes de Capitão-Amador e do Tribunal Marítimo preservam número, gabarito e ordem original',()=>{
  const exam=code=>exams.find(b=>b.code===code)
  for(const [code,answers] of [
    ['cpa23','ACACBEAAEEEBDECCCB'],['cpa24','DBCBAEBDEECADAAEAAEBC'],['tm10','EADDBAED'],
    ['ca22a','EDBCADACACAEABBECD'],['ca22b','AADBEDEEBBADABA'],
    ['ca23a','CEDBEBBADEDACBEA'],['ca24a','BABCCDCBECAACBEDDD'],
    ['ca25a','BAABBBEDDCCBBCCE'],['ca25b','DEEBBECDECBEAABED']
  ]){
    const rows=exam(code).active
    assert.equal(rows.map(q=>q.letter).join(''),answers,code)
    for(const q of rows){
      assert.match(q.origin,/^\(.+-\d{4}\)$/)
      assert.equal(displayOptions(q)['ABCDE'.indexOf(q.letter)],q.options[0])
    }
  }
  assert.ok(!items.some(q=>['cpa19-3.19','transp-45','mb15-42','dpc2008-44'].includes(q.id)))
})

test('cada tema tem treino autoral nos três níveis e as provas preservam sua origem',()=>{
  const authored=items.filter(q=>!q.scan)
  assert.equal(authored.length,16628)
  for(const topic of new Set(items.map(q=>q.topic))){
    const levels=new Set(authored.filter(q=>q.topic===topic).map(q=>q.difficulty))
    assert.deepEqual(levels,new Set(['Fácil','Média','Difícil']),topic)
  }
  assert.ok(items.filter(q=>q.scan).every(q=>!q.difficulty))
  const scenarios=drills.slice(14418)
  assert.equal(scenarios.length,120)
  for(const q of scenarios){
    assert.equal(q.difficulty,'Difícil')
    const [x,y,z,w,k]=q.prompt.match(/\d+(?:\.\d+)?/g).map(Number)
    const answer=parseFloat(q.options[0][0].replace(',','.'))
    const expected={
      'eta-dois-trechos':60*y/(x+2)+w+60*k/(x-2),
      'limite-janela':(x-y-z-50+k)/Number(q.prompt.match(/desce (\d+)/)?.[1])-5,
      'binario-vento':(x+y)/(z+w),
      'radar-cpa':z*w/(x-w),
      'afretamento-equilibrio':(x*(y+z)+k)/(w*0.95),
      'parada-corrente':(z*(x+y)+w*(x/2+y))/60,
    }
    assert.ok(Math.abs(answer-expected[q.family])<0.00051,q.id)
  }
})

test('cenários e associações conferidos por identidades independentes',()=>{
  const goods=drills.filter(q=>q.family==='receita' || q.family==='frete')
  assert.ok(goods.length>=45)
  for(const q of goods){
    const [tons,price,fee,fixed]=q.prompt.match(/\d+/g).map(Number)
    assert.equal(Number.parseFloat(q.options[0][0].replace(',','.')),tons*(price-fee)-fixed,q.id)
  }
  for(const q of drills.filter(q=>q.prompt.includes('III ·'))){
    const labels=q.options[0][0].split(' / ')
    for(const [i,choice] of q.options.entries()){
      const selected=choice[0].split(' / ')
      assert.deepEqual([...selected].sort(),[...labels].sort(),q.id)
      for(const [k,label]of labels.entries()) if(!i || selected[k]!==label)assert.ok(choice[1].includes(label),q.id)
    }
  }
})
