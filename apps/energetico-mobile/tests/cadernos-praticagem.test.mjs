import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {openQuiz, questions} from '../src/ui/praticagem.js'
import { expandedBank,displayOptions,officialByTopic,examLibrary } from '../src/ui/cadernos-praticagem.js'
import {readFileSync} from 'node:fs'
import {attempt} from '../src/chat/praticagem-history.js'

test('cadernos, gabaritos, fontes, numeração e tentativas',()=>{
  const legacy=questions()
  const {items,exams,original}=expandedBank(legacy)
  assert.equal(legacy.length,2010)
  assert.equal(original.length,66)
  assert.equal(items.length,16100)
  assert.deepEqual(exams.slice(0,7).map(exam=>exam.rows[0].origin),[
    '(Praticante de Prático-2006)','(Praticante de Prático-2008)',
    '(Praticante de Prático-2011)','(Praticante de Prático-2012)',
    '(Segundo-Tenente QC-CA-2015)','(Capitão-Amador-2019)','(Segundo Oficial de Náutica-2023)'
  ])
  for(const exam of exams) assert.ok(exam.rows.every(q=>q.origin===exam.rows[0].origin))
  assert.equal(new Set(items.map(q=>String(q.id))).size,items.length)
  assert.deepEqual(legacy.map(q=>q.id),Array.from({length:2010},(_,i)=>i))
  assert.deepEqual(exams.map(e=>[e.rows.length,e.active.length]),[
    [70,70],[72,67],[71,67],[50,49],[46,46],[28,28],[32,32],[13,13],[13,13],[8,8],
    [18,18],[15,15],[16,16],[18,18],[16,16],[17,17]
  ])
  const archived = exams.flatMap(e=>e.archive)
  assert.deepEqual(archived.map(q=>q.id),[
    'dpc2008-14','dpc2008-18','dpc2008-20','dpc2008-45','dpc2008-51',
    'dpc2011-28','dpc2011-33','dpc2011-45','dpc2011-56','dpc2012-7'
  ])
  for (const q of exams.flatMap(b=>b.rows)) {
    const binary=readFileSync(new URL('../public/'+q.scan.slice(2),import.meta.url))
    assert.equal(binary.toString('ascii',8,12),'WEBP')
    assert.ok(q.stem && q.source && q.pdf.startsWith('https://'))
    if (q.annulled) {
      assert.equal(q.options.length,0)
      assert.ok(!items.includes(q))
      continue
    }
    const ordered=displayOptions(q,()=>assert.fail('Não embaralhar provas'))
    assert.deepEqual(ordered.map(o=>o[2]),[...'ABCDE'])
    assert.ok(q.comment.length>40,q.id)
    assert.ok(!q.stem.includes('GABARITO PRELIMINAR'))
    assert.equal(ordered['ABCDE'.indexOf(q.letter)],q.options[0])
    for(const opt of ordered){
      const stored=attempt('aluno',q,opt)
      assert.equal(stored.Questao,q.id)
      assert.equal(stored.Acertou==='Sim',opt[2]===q.letter)
      assert.ok(stored.Gabarito.startsWith(q.letter+' · '))
      assert.ok(stored.Resposta.startsWith(opt[2]+' · '))
      assert.ok(stored.Enunciado.includes(q.stem))
    }
  }
  for (const item of original){
    assert.equal(item.options.length,4)
    assert.equal(new Set(item.options.map(op=>op[0])).size,4)
    assert.ok(item.source && item.topic && item.id)
    assert.ok(item.options.every(o=>o[1]?.length>18),item.id)
  }
})

test('PSCPP em ordem, questão anulada em consulta e correção da alternativa E',t=>{
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  openQuiz()
  const root=document.body.lastElementChild.shadowRoot
  const main=root.querySelector('main')
  const home=()=>root.querySelector('header [data-shortcut]').click()
  const idx=()=>main.querySelectorAll('aside .numbers')
  const byTopic=officialByTopic(examLibrary())
  const official=[...byTopic.values()].flat()
  assert.equal(official.length,253)
  assert.equal(new Set(official.map(q=>q.id)).size,253)
  assert.ok(official.every(q=>q.collection.startsWith('dpc') && !q.annulled))
  assert.equal(idx().length,16)
  assert.equal(idx()[0].children.length,70)
  idx()[1].children[13].click()
  assert.match(main.querySelector('.archive').textContent,/Anulada/)
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,0)
  main.querySelector('aside details button:nth-of-type(2)').click()
  assert.equal(main.querySelector('.origin + h1').textContent,'Questão 1')
  assert.equal(main.querySelector('.origin').textContent,'(Praticante de Prático-2006)')
  assert.ok(main.querySelector('.sheet img').src.endsWith('dpc2006/1.webp'))
  assert.deepEqual([...main.querySelectorAll('.letters button')].map(b=>b.textContent),[...'ABCDE'])
  main.querySelector('.letters button:nth-child(2)').click()
  assert.match(main.querySelector('[aria-live] p').textContent,/acertou/)
  assert.equal(main.querySelectorAll('.letters button:disabled').length,5)
  assert.equal(main.querySelectorAll('.note .reason.incorrect').length,4)
  assert.equal(main.querySelectorAll('.note .reason.correct').length,1)
  main.lastElementChild.click()
  assert.equal(main.querySelector('.origin + h1').textContent,'Questão 2')
  assert.equal(main.querySelector('.origin').textContent,'(Praticante de Prático-2006)')
  home()
  main.querySelector("aside details button:nth-of-type(2)").click()
  assert.equal(main.querySelector('.origin + h1').textContent,'Questão 3')
  home()
  idx()[2].children[54].click()
  main.querySelector('.letters button:nth-child(5)').click()
  assert.match(main.querySelector('[aria-live] p').textContent,/acertou/)
  assert.match(main.querySelector('.note').textContent,/regra 28/)
  home()
  assert.equal(idx()[2].children[54].className,'yes')
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,2)
  idx()[0].children[0].click()
  assert.equal(main.querySelector('.frequency b').textContent,'25')
  root.querySelector('.frequency button').click()
  const popup=root.querySelector('.past')
  popup.close=()=>popup.remove()
  const links=popup.querySelectorAll('article button')
  assert.equal(links.length,25)
  assert.ok(links[0].textContent.includes('Associe os termos'))
  assert.equal(popup.querySelectorAll('img').length,0)
  links[24].click()
  const series=byTopic.get('Arte naval')
  for(const item of [series.at(-1),...series.slice(0,-1)]){
    assert.equal(main.querySelector('.sheet img').getAttribute('src'),item.scan)
    main.querySelector('.letters button').click()
    main.lastElementChild.click()
  }
  assert.match(main.querySelector('h1').textContent,/em 25$/)
  main.querySelector('button').click()
  assert.ok(main.querySelector('.sheet img').src.endsWith('dpc2006/1.webp'))
})
