import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {expandedBank} from '../src/ui/cadernos-praticagem.js'
import {explicarAfirmativas} from '../src/ui/afirmativas.js'
import {courseTraining} from '../src/ui/curso-mestre.js'

test('A sequência da prova é explicada item por item, inclusive com espaços entre parênteses',()=>{
  const {document}=new JSDOM().window
  globalThis.document=document
  const rows=expandedBank().items.filter(q=>/\(\s*[VF]\s*\).*\(\s*[VF]\s*\)/.test(q.options[0][0]))
  assert.ok(rows.length>=20)
  for(const q of rows){
    const main=document.createElement('main')
    explicarAfirmativas(main,q)
    const labels=[...main.querySelectorAll('b')].map(el=>el.textContent.split(' · ')[1])
    const expected=[...q.options[0][0].matchAll(/\(\s*([VF])\s*\)/g)].map(m=>m[1]==='V'?'Verdadeira':'Falsa')
    assert.deepEqual(labels,expected,q.id)
    for(const line of main.querySelectorAll('.reason')) assert.ok(line.lastChild.textContent.length>40)
  }
})

test('Mestre Amador preserva o motivo da correta e explica também a afirmação falsa',()=>{
  const {document}=new JSDOM().window
  globalThis.document=document
  const item={id:'ma.enauti.2.2.23',topic:'Rumos e marcações',prompt:'Analise as afirmações',
    answers:['I e III','I e II','II e III','Todas'],key:1,solution:'Gabarito',
    reasons:['Erro em III','Soma algébrica','Erro em I','Erro em III'],difficulty:'Média'}
  const [q]=courseTraining({version:1,items:[item]},new Set([item.topic]),[])
  assert.equal(q.options[0][1],'Soma algébrica')
  explicarAfirmativas(document.body,q)
  assert.equal(document.querySelectorAll('.correct').length,2)
  assert.match(document.querySelector('.incorrect').textContent,/III · Falsa.*rumo magnético/)
})
