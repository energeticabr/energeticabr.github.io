import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {questions,openQuiz} from '../src/ui/praticagem.js'
import {masterBank,masterPaper} from '../src/ui/mestre-amador.js'

test('Mestre Amador tem alternativas distintas e quatro exercícios de carta no simulado',()=>{
  const bank=masterBank(questions())
  assert.equal(new Set(bank.map(q=>String(q.id))).size,bank.length)
  for(const q of bank){
    assert.equal(new Set(q.options.map(([text])=>text)).size,4,q.prompt)
    assert.ok(q.options.every(([text,note])=>text && note))
  }
  const paper=masterPaper(bank,items=>items.slice())
  assert.equal(new Set(paper).size,40)
  assert.equal(paper.filter(q=>q.topic==='Carta náutica').length,4)
})

test('Mestre Amador corrige o simulado inteiro e separa histórico por curso',async t=>{
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  const records=[]
  const remote={read:async()=>[],write:async row=>records.push(row)}
  openQuiz({master:true,user:'teste',profileName:'Teste',remote})
  const root=document.body.lastChild.shadowRoot
  const get=selector=>root.querySelector(selector)
  assert.ok(get('dialog[aria-label="Mestre Amador"]'))
  assert.doesNotMatch(get('main').textContent,/PSCPP|provas da DPC/)
  get('[data-reading]').click()
  assert.match(get('main').textContent,/NORMAM-211/)
  assert.equal(root.querySelectorAll('.readingGroup article').length,21)
  assert.equal(root.querySelectorAll('a[href*="/content/"]').length,0)
  get('[data-shortcut]').click()
  assert.match(get('[data-topic="Navegação"]').textContent,/de 3[0-9]{2}/)
  get('[data-topic="Carta náutica"]').click()
  assert.ok(get('figure svg'))
  assert.equal(get('.chance b').textContent,'Muito alta')
  assert.ok(get('.chance + .difficulty'))
  get('[data-chance]').click()
  assert.match(get('dialog.past').textContent,/Carta náutica em 3 de 3 simulados/)
  get('dialog.past').remove()
  get('[data-shortcut]').click()
  get('[data-topic="Navegação"]').click()
  assert.match(get('[data-chance]').getAttribute('aria-label'),/em [0-3] de 3 simulados/)
  get('[data-shortcut]').click()
  get('[data-exam]').click()
  for(let n=1;n<=40;n++){
    assert.ok(get('main').textContent.includes(n+' / 40'))
    get('.answers button').click()
    assert.equal(root.querySelectorAll('.reason').length,4)
    get('[data-next]').click()
  }
  assert.match(get('h1').textContent,/de 40 .*0 em branco/)
  get('.go').click()
  assert.match(get('main').textContent,/40 questões respondidas/)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(records.length,40)
  assert.ok(records.every(row=>row.Usuario==='mestre:teste'))
})
