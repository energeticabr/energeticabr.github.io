import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {questions,openQuiz} from '../src/ui/praticagem.js'
import {archivedMasterBank,masterChart,masterBank,masterPaper} from '../src/ui/mestre-amador.js'

test('Mestre Amador tem alternativas distintas e quatro exercícios de carta no simulado',()=>{
  const bank=masterBank()
  assert.equal(bank.length,100)
  assert.equal(new Set(bank.map(q=>q.topic)).size,16)
  assert.equal(new Set(bank.map(q=>q.prompt.replace(/\d+/g,'#'))).size,bank.length)
  assert.ok(bank.every(q=>q.id.startsWith('ma.') && q.source))
  assert.equal(new Set(bank.map(q=>String(q.id))).size,bank.length)
  for(const q of bank){
    assert.equal(new Set(q.options.map(([text])=>text)).size,4,q.prompt)
    assert.ok(q.options.every(([text,note])=>text && note))
    assert.equal(new Set(q.options.map(([,note])=>note)).size,q.options.length,q.id)
  }
  const retired=archivedMasterBank(questions())
  assert.ok(retired.some(q=>q.id==='ma.bearing5'))
  assert.ok(bank.every(q=>q.id!=='ma.bearing5'))
  assert.equal(bank.filter(q=>q.id.startsWith('ma.bearing')).length,1)
  const paper=masterPaper(bank,items=>items.slice())
  assert.equal(new Set(paper).size,40)
  assert.equal(paper.filter(q=>q.topic==='Carta náutica').length,4)
  const seen=new Map(paper.map(q=>[q.id,1]))
  const next=masterPaper(bank,items=>items.slice(),seen)
  assert.equal(next.filter(q=>seen.has(q.id)).length,0)
  assert.equal(new Set(next.filter(q=>q.topic==='Carta náutica').map(q=>q.id.split('.')[1].split('-')[0])).size,4)

})

test('Mestre Amador corrige o simulado inteiro e separa histórico por curso',async t=>{
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  for(const q of masterBank().filter(q=>q.topic==='Carta náutica')){
    const main=document.createElement('main')
    main.innerHTML='<h1 class="questionPrompt"></h1>'
    masterChart(main,q)
    assert.ok(main.querySelector('figure svg'),q.id)
    assert.doesNotMatch(main.innerHTML,/NaN|undefined/,q.id)
  }
  const records=[]
  const remote={read:async()=>[],write:async row=>records.push(row)}
  openQuiz({master:true,user:'teste',profileName:'Teste',remote})
  const root=document.body.lastChild.shadowRoot
  const get=selector=>root.querySelector(selector)
  assert.ok(get('dialog[aria-label="Mestre Amador"]'))
  assert.doesNotMatch(get('main').textContent,/PSCPP|provas da DPC/)
  assert.equal(get('[data-reading]'),null)
  assert.doesNotMatch(get('main').textContent,/Bibliografia/)
  assert.match(get('[data-topic="Navegação"] .metric small').textContent,/de 23$/)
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
  assert.equal(root.querySelector('[data-exams]'),null)
})

test('Treino privado distribui questões nos temas existentes e conserva as 100 originais',async t=>{
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  const item={id:'ma.enauti.3.1.1',topic:'Carta náutica',prompt:'Teste <b>literal</b>',
    answers:['Norte','Sul','Leste','Oeste'],key:2,solution:'Comentário',difficulty:'Média'}
  const remote={read:async()=>[],practiceBooks:async()=>{throw Error("indisponível")},course:{questions:async()=>{throw Error("offline")}}}
  const data={version:1,items:[item,{...item,id:'ma.enauti.3.2.1'}]}
  openQuiz({master:true,user:'amael-notini',remote:{read:async()=>[],practiceBooks:async()=>data}})
  assert.equal(document.body.lastChild.shadowRoot.querySelector('.studyStats'),null)
  await new Promise(resolve=>setImmediate(resolve))
  const amael=document.body.lastChild
  assert.match(amael.shadowRoot.querySelector('main').textContent,/101 questões de treino/)
  assert.equal(amael.shadowRoot.querySelector('[data-missed]').textContent,'❌ Revisar erros (0)')
  assert.equal(amael.shadowRoot.querySelector('.topicPicker').nextElementSibling,amael.shadowRoot.querySelector('main section'))
  {
    const guide=amael.shadowRoot.querySelector('.filters').previousElementSibling
    assert.ok(guide.matches('button.masterSummary'))
    assert.match(guide.textContent,/RESUMO.*PDF/)
    guide.click()
    const dialog=document.querySelector('dialog[aria-label="Resumo de Mestre Amador"]')
    assert.ok(dialog.open)
    assert.match(dialog.textContent,/Abrindo PDF/)
    dialog.remove()
    assert.equal(guide.nextElementSibling.open,false)
  }
  amael.remove()
  openQuiz({master:true,user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  const root=document.body.lastChild.shadowRoot
  assert.equal(root.querySelector('.studyStats'),null)
  remote.practiceBooks=async()=>data
  root.querySelector('[data-training] button').click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(root.querySelector('[data-training]').textContent,/1 questão do curso/)
  assert.equal(root.querySelector('[data-training] button'),null)
  assert.equal(root.querySelectorAll('[data-topic]').length,16)
  assert.match(root.querySelector('main').textContent,/101 questões de treino/)
  assert.equal(root.querySelector('[data-missed]').textContent,'❌ Revisar erros (0)')
  assert.equal(root.querySelector('.topicPicker').nextElementSibling,root.querySelector('main section'))
  {
    const guide=root.querySelector('.filters').previousElementSibling
    assert.ok(guide.matches('button.masterSummary'))
    assert.match(guide.textContent,/RESUMO.*PDF/)
    guide.click()
    const dialog=document.querySelector('dialog[aria-label="Resumo de Mestre Amador"]')
    assert.ok(dialog.open)
    assert.match(dialog.textContent,/Abrindo PDF/)
    dialog.remove()
    assert.equal(guide.nextElementSibling.open,false)
  }
  root.querySelector('.chooseTopics').click()
  const picker=root.querySelector('.topicPicker')
  assert.equal(picker.hidden,false)
  const boxes=picker.querySelectorAll('input')
  assert.equal(boxes.length,16)
  const begin=picker.querySelector('button')
  assert.ok(begin.disabled)
  const subject=name=>[...boxes].find(box=>box.nextElementSibling.textContent===name)
  const mark=name=>subject(name).click()
  const carta=subject('Carta náutica').parentElement
  assert.equal(carta.querySelector('.subjectLeft').textContent,'9')
  assert.equal(carta.querySelector('.subjectRate').textContent,'—')
  mark('Carta náutica')
  assert.equal(begin.textContent,'Iniciar (1 matéria)')
  mark('Navegação')
  assert.equal(begin.textContent,'Iniciar (2 matérias)')
  mark('Carta náutica')
  assert.equal(begin.textContent,'Iniciar (1 matéria)')
  root.querySelector('.chooseTopics').click()
  assert.ok(picker.hidden)
  assert.equal(root.querySelector('[data-topic="Carta náutica"] .completion').textContent,'0%')
  assert.match(root.querySelector('[data-topic="Carta náutica"] .metric small').textContent,/de 9$/)
  assert.match(root.querySelector('[data-topic="Navegação"] .metric small').textContent,/de 23$/)
  root.querySelector('[data-topic="Carta náutica"]').nextElementSibling.click()
  root.querySelector('[data-item="ma.enauti.3.1.1"]').click()
  assert.equal(root.querySelector('.questionPrompt').textContent,item.prompt)
  assert.equal(root.querySelectorAll('.answers button').length,4)
  assert.equal(root.querySelectorAll('figure').length,0)
  const buttons=[...root.querySelectorAll('.answers button')]
  buttons.find(button=>button.textContent.includes('Leste')).click()
  assert.equal(root.querySelectorAll('.answers .yes').length,1)
  assert.equal(root.querySelectorAll('.answers .no').length,3)
  assert.equal(root.querySelectorAll('.reason.incorrect').length,3)
  assert.match(root.querySelector('.reason.correct').textContent,/Comentário/)
})

test('Treino sem gabarito mostra a escolha sem lançar acerto, erro ou tentativa',async t=>{
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  const item={id:'ma.enauti.4.1.1',topic:'Carta náutica',prompt:'Exercício sem chave',
    answers:['Um','Dois','Três','Quatro'],key:null,solution:'Compare as escalas da carta.',difficulty:'Média'}
  let writes=0
  const remote={read:async()=>[],write:async()=>{writes++},course:{questions:async()=>({version:1,items:[{...item,id:'ma.enauti.4.1.0',prompt:'Item corrigido',key:2}],study:[item]})}}
  openQuiz({master:true,user:'bernardonotini@energeticabr.com',remote})
  await new Promise(resolve=>setImmediate(resolve))
  const root=document.body.lastChild.shadowRoot
  root.querySelector('[data-topic="Carta náutica"]').nextElementSibling.click()
  root.querySelector('[data-item="ma.enauti.4.1.1"]').click()
  assert.match(root.querySelector('main').textContent,/Aguardando o gabarito/)
  root.querySelector('.answers button').click()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(root.querySelector('main').textContent,/Sem pontuação/)
  assert.equal(root.querySelectorAll('.answers .yes,.answers .no').length,0)
  assert.match(root.querySelector('.answers .reason').textContent,/Compare as escalas/)
  assert.equal(writes,0)
  root.querySelector('[data-next]').click()
  assert.match(root.querySelector('main').textContent,/Estudo concluído/)
})
