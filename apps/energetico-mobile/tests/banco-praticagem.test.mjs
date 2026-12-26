import test from 'node:test'
import assert from 'node:assert/strict'
import {questions} from '../src/ui/praticagem.js'
import {expandedBank,displayOptions} from '../src/ui/cadernos-praticagem.js'
import {distribution} from '../src/ui/pscpp/banco.js'
import {axis,reserve} from '../src/ui/pscpp/recorte.js'

const {items,exams,drills}=expandedBank(questions())

test('banco alinhado ao recorte: total líquido, identificadores, alternativas e justificativas',()=>{
  assert.equal(items.length,17000)
  assert.equal(new Set(items.map(q=>String(q.id))).size,items.length)
  assert.equal(new Set(items.map(q=>q.stem || q.prompt)).size,items.length)
  for(const q of items){
    assert.ok(q.source && q.topic && q.prompt && !q.annulled,q.id)
    assert.match(String(q.id),/^[a-z0-9.-]{1,60}$/)
    assert.equal(q.options.length,q.scan?5:4,q.id)
    const answers=q.options.map(o=>o[0].trim())
    assert.equal(new Set(answers).size,answers.length,q.id)
    for(const [option,explanation] of q.options){
      assert.ok(option.trim() && explanation.length>18,q.id)
      assert.doesNotMatch(option+explanation+q.prompt,/NaN|undefined|Infinity|\$\{|\uFFFD/,q.id)
    }
  }
  assert.equal(drills.length,14418)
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
    if(extra.includes(q)||q.supplement||(q.family&&!baseline.has(q))) continue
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
  const lote=[...items.filter(q=>q.supplement),...drills.slice(13531)]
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
  assert.equal(items.filter(q=>q.topic==='Economia marítima').length,840)
  assert.equal(items.filter(q=>q.topic==='Direito processual marítimo').length,941)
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
