import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parsePapers,courseChoices,courseAttempt} from '../src/ui/curso-mestre.js'
import {attempt} from '../src/chat/praticagem-history.js'

test('O curso preserva as cinco letras e registra somente identificadores e resultado',()=>{
  const papers=Array.from({length:3},(_,p)=>Array.from({length:40},(_,n)=>
    ['Texto pessoal '+p+' '+n,['um','dois','três','quatro','cinco'],'E']))
  const bank=parsePapers(papers).flat()
  assert.equal(new Set(bank.map(q=>q.id)).size,120)
  for(const q of bank){
    const choices=courseChoices(q)
    assert.equal(choices[4],q.options[0])
    assert.equal(choices.map(o=>o[2]).join(''),'ABCDE')
    const record=courseAttempt(q)
    const result=attempt('perfil',record,record.options[0])
    assert.equal(result.Gabarito,'E')
    assert.equal(result.Resposta,'E')
    assert.doesNotMatch(JSON.stringify(result),/Texto pessoal|cinco/)
  }
  papers[1].pop()
  assert.throws(()=>parsePapers(papers))
})

test('Questões do curso exigem assunto conhecido e gabarito válido, sem alterar o histórico',async()=>{
  const {courseTraining,courseAttempt}=await import('../src/ui/curso-mestre.js')
  const topics=new Set(['Radar'])
  const item={id:'ma.enauti.9.1.2',topic:'Radar',prompt:'Teste de radar',answers:['Um','Dois','Três','Quatro'],key:1,solution:'Solução',difficulty:'Média'}
  const parse=items=>courseTraining({version:1,items},topics,[])
  assert.throws(()=>parse([{...item,topic:'Novo'}]))
  assert.throws(()=>parse([{...item,key:4}]))
  assert.throws(()=>parse([item,item]))
  const [row]=parse([item])
  assert.equal(row.options[0][0],'Dois')
  const record=courseAttempt(row)
  assert.equal(record.options[0][0],'B')
  assert.doesNotMatch(record.prompt,/Teste de radar/)
})
