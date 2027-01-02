import {expandedBank,topicLikelihood} from '../src/ui/cadernos-praticagem.js'
import test from "node:test"
import assert from "node:assert/strict"
import {JSDOM} from "jsdom"
import {questions, resolutionSpeed, openQuiz, choosePracticeProfile} from "../src/ui/praticagem.js"
import {renderChatMarkup} from "../src/ui/chat-view.js"

test("banco de praticagem sem enunciados ou alternativas duplicados",()=>{
  const bank=questions()
  assert.ok(bank.length>=2000)
  assert.equal(new Set(bank.map(q=>q.prompt)).size,bank.length)
  for(const q of bank){
    assert.ok(q.source && q.options.length===4)
    assert.equal(new Set(q.options.map(x=>x[0])).size,4)
    for(const [answer,note] of q.options) assert.ok(answer && note)
  }
})

test("NBPAR sem atalho náutico, correção e revisão do treino no PRÁTICOS",t=>{
  const menu={type:"poll",role:"assistant",question:"QUAL ÁREA VOCÊ DESEJA ACESSAR?",options:[{id:"group_nb_participacoes",label:"NB PARTICIPAÇÕES"}]}
  const state={sessionStatus:"authenticated",account:{name:"Teste"},messages:[menu]}
  assert.doesNotMatch(renderChatMarkup(state,{portalApp:"nb-participacoes"}),/open-praticagem|open-mestre/)
  assert.doesNotMatch(renderChatMarkup(state),/open-praticagem/)
  const {window}=new JSDOM("<body></body>",{url:"https://localhost"})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  openQuiz()
  const root=document.body.lastChild.shadowRoot
  const reading=root.querySelector('[data-history] + [data-reading]')
  reading.click()
  const counts=()=>[...root.querySelectorAll('.readingTotals b')].map(b=>Number(b.textContent))
  assert.deepEqual(counts(),[85,0,85])
  assert.deepEqual([...root.querySelectorAll('.readingGroup')].map(g=>g.querySelectorAll('article').length),[11,13,17,25,6,3,10])
  const inputs=()=>[...root.querySelectorAll('.readingDates input')]
  assert.equal(inputs().length,170)
  assert.ok(inputs().every(el=>el.value===''))
  const setDate=(index,value)=>{
    const el=inputs()[index]
    el.value=value
    el.dispatchEvent(new window.Event('change',{bubbles:true}))
  }
  const submit=index=>inputs()[index].closest('article').querySelector('button').click()
  setDate(0,'2026-11-03')
  assert.equal(localStorage.length,0)
  submit(0)
  assert.equal(localStorage.length,1)
  assert.deepEqual(counts(),[85,0,85])
  setDate(1,'2026-11-02')
  submit(1)
  assert.equal(JSON.parse(localStorage.getItem(localStorage.key(0))).end,'')
  setDate(1,'2026-11-04')
  setDate(169,'2026-11-05')
  assert.deepEqual(counts(),[85,0,85])
  submit(1)
  assert.deepEqual(counts(),[84,1,85])
  submit(169)
  assert.deepEqual(counts(),[83,2,85])
  root.querySelector('[data-back]').click()
  root.querySelector('[data-reading]').click()
  assert.deepEqual(counts(),[83,2,85])
  assert.equal(inputs()[0].value,'2026-11-03')
  assert.equal(inputs()[1].value,'2026-11-04')
  setDate(1,'')
  assert.deepEqual(counts(),[83,2,85])
  submit(1)
  assert.deepEqual(counts(),[84,1,85])
  root.querySelector('[data-home]').click()
  const main=root.querySelector('main')
  const {items,exams}=expandedBank(questions())
  const chance=topicLikelihood(exams)
  const chooseRelevance=value=>main.querySelector('[data-relevance="'+value+'"]').click()
  for(const label of ['Muito alta','Alta','Média','Baixa','']){
    chooseRelevance(label)
    const filtered=items.filter(q=>!label || chance(q.topic).label===label)
    assert.deepEqual([...main.querySelectorAll('[data-topic]')].map(b=>b.dataset.topic),[...new Set(filtered.map(q=>q.topic))])
    assert.ok(main.querySelector('small').textContent.includes(filtered.length.toLocaleString('pt-BR')))
  }
  const chooseLevel=value=>main.querySelector('[data-level="'+value+'"]').click()
  main.querySelector('.filters').open=true
  main.querySelector('.origins').open=true
  const toggleOrigin=name=>main.querySelector('[data-origin="'+name+'"]').click()
  toggleOrigin('PROVA PRÁTICO 2008')
  toggleOrigin('PROVA PRÁTICO 2012')
  assert.ok(main.querySelector('.origins').open)
  assert.equal(main.querySelectorAll('[data-origin]:checked').length,2)
  const official=items.filter(q=>['dpc2008','dpc2012'].includes(q.collection))
  assert.ok(main.querySelector('small').textContent.includes(official.length.toLocaleString('pt-BR')))
  toggleOrigin('')
  assert.ok(main.querySelector('[data-origin=""]').checked)
  for(const speed of ['Rápida','Média','Demorada','']){
    main.querySelector('[data-speed="'+speed+'"]').click()
    assert.ok(main.querySelector('.filters').open)
    const count=items.filter(q=>!speed || resolutionSpeed(q)===speed).length
    assert.ok(count>0 && (!speed || count<items.length))
    assert.ok(main.querySelector('small').textContent.includes(count.toLocaleString('pt-BR')))
  }
  chooseRelevance('Baixa')
  chooseLevel('Média')
  assert.ok(main.querySelector('[data-missed]').disabled)
  assert.match(main.querySelector('[data-history]').textContent,/🕘 Meu histórico/)
  assert.equal(main.querySelector('.topicPicker').nextElementSibling,main.querySelector('section'))
  main.querySelector('.go').click()
  assert.equal(main.querySelector('.chance b').textContent,'Baixa')
  assert.equal(main.querySelector('.chance + .difficulty b').textContent,'Média')
  root.querySelector('[data-home]').click()
  chooseRelevance('')
  for(const level of ['Fácil','Média','Difícil']){
    chooseLevel(level)
    assert.equal(main.querySelector('[aria-pressed=true]').dataset.level,level)
    main.querySelector('[data-topic="Navegação"]').click()
    assert.equal(main.querySelector('.difficulty b').textContent,{'Fácil':'Baixa','Média':'Média','Difícil':'Alta'}[level])
    root.querySelector('[data-home]').click()
    assert.equal(main.querySelector('[aria-pressed=true]').dataset.level,level)
  }
  chooseLevel('')
  const before=Number(main.querySelector('[data-topic="Planejamento portuário"] small').textContent.split(' de ')[1])
  root.querySelector('[data-topic="Planejamento portuário"]').click()
  const subjectRow=()=>[...main.querySelectorAll('.topicPicker label')].find(row=>row.textContent.startsWith('Planejamento portuário'))
  const first=root.querySelector('h1').textContent
  root.querySelector('[data-skip]').click()
  assert.notEqual(root.querySelector('h1').textContent,first)
  const stats=()=>root.querySelector('[data-training-stats]').textContent
  assert.equal(stats(),'👁️ EXIBIDAS 1✅ ACERTOS 0 (—)❌ ERROS 0⏭️ PULADAS 1')
  const prev=root.querySelector('[data-previous]')
  assert.match(prev.textContent,/Anterior/)
  prev.click()
  assert.equal(root.querySelector('h1').textContent,first)
  assert.equal(main.querySelector('.chance b').textContent,chance('Planejamento portuário').label)
  const buttons=root.querySelectorAll("main .answers button")
  assert.equal(root.querySelector('.origin').textContent,'CODEX')
  const q=expandedBank(questions()).items.find(item=>item.prompt===root.querySelector("h1").textContent)
  const right=[...buttons].find(btn=>btn.textContent.slice(2)===q.options[0][0])
  assert.ok(right)
  ;[...buttons].find(btn=>btn!==right).click()
  assert.match(stats(),/EXIBIDAS 1✅/)
  const correction=root.querySelector('dialog.reply[open]')
  assert.ok(correction.querySelector('.incorrect').textContent.includes('Você marcou'))
  assert.ok(correction.querySelector('.correct').textContent.includes(q.options[0][0]))
  correction.querySelector('.closeCorrection').click()
  assert.equal(correction.isConnected,false)
  assert.ok(right.classList.contains("yes"))
  assert.equal(root.querySelector('[data-skip]'),null)
  assert.equal(stats(),'👁️ EXIBIDAS 1✅ ACERTOS 0 (0%)❌ ERROS 1⏭️ PULADAS 0')
  assert.equal(root.querySelectorAll("button:disabled").length,4)
  assert.equal(root.querySelectorAll("button:disabled small").length,4)
  assert.equal(root.querySelectorAll("button:disabled .reason.correct").length,1)
  assert.equal(root.querySelectorAll("button:disabled .reason.incorrect").length,3)
  assert.ok(right.querySelector('.reason.correct'))
  assert.ok(root.querySelector('button.no .reason.incorrect'))
  assert.ok(root.querySelector("main").textContent.includes(q.source))
  root.querySelector('main [data-next]').click()
  assert.match(stats(),/EXIBIDAS 1✅/)
  root.querySelector('[data-previous]').click()
  assert.ok(root.querySelector('[data-history]'))
  assert.ok(root.querySelector('[data-topic]'))
  assert.equal(subjectRow().querySelector('.subjectLeft').textContent,String(before-1))
  assert.equal(subjectRow().querySelector('.subjectRate').textContent,'0%')
  assert.equal(root.querySelector('.quizNav'),null)
  root.querySelector('[data-performance]').click()
  assert.match(root.querySelector('.overall').textContent,/1 erro · 100%/)
  assert.equal(root.querySelectorAll('.dailyRow .splitBar').length,5)
  assert.equal(root.querySelectorAll('.splitBar').length,7)
  root.querySelector('[data-home]').click()
  const review=root.querySelector('[data-missed]')
  assert.equal(review.disabled,false)
  assert.equal(review.textContent,'❌ Revisar erros (1)')
  review.click()
  assert.equal(root.querySelector('h1').textContent,'Revisar erros')
  assert.equal(root.querySelector('.errorCount').textContent,'1 erro')
  root.querySelector('.attempt').click()
  assert.ok(root.querySelector('.reviewAnswers'))
})

test("Praticagem pede o perfil a cada entrada e mantém o identificador histórico de Bernardo", t => {
  const {window} = new JSDOM("<body></body>")
  globalThis.document = window.document
  t.after(() => { window.close(); delete globalThis.document })
  window.HTMLDialogElement.prototype.showModal = function(){ this.open = true }
  window.HTMLDialogElement.prototype.close = function(){ this.open = false }
  const selected = []
  for (const index of [0,1,2]) {
    const dialog = choosePracticeProfile((id,name) => selected.push([id,name]))
    const buttons = dialog.querySelectorAll('button')
    assert.deepEqual([...buttons].map(b => b.textContent), ['AMAEL NOTINI','BERNARDO NOTINI','Voltar'])
    buttons[index].click()
    assert.equal(dialog.open,false)
  }
  assert.deepEqual(selected, [
    ['amael-notini','AMAEL NOTINI'],
    ['bernardonotini@energeticabr.com','BERNARDO NOTINI']
  ])
})

test('Visuais começam vazios e preservam o histórico do perfil e do curso',async t=>{
  const {window}=new JSDOM('<body></body>',{url:'https://localhost'})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  const saved=[]
  const remote={
    read:async user=>saved.filter(row=>row.Usuario===user),
    write:async row=>saved.push(row)
  }
  const user='amael-notini'
  const profileName='AMAEL NOTINI'
  const quiz=openQuiz({user,profileName,remote})
  const root=document.body.lastChild.shadowRoot
  const add=root.querySelector('[data-new-visual]')
  const reset=add.previousElementSibling
  assert.ok(reset.hasAttribute('data-reset-visual'))
  reset.click()
  root.querySelector('dialog dialog button:last-child').click()
  assert.ok(add.nextElementSibling.hasAttribute('data-performance'))
  add.click()
  root.querySelector('dialog dialog button:last-child').click()
  assert.equal(saved.length,0)
  add.click()
  await root.querySelector('dialog dialog button').onclick()
  assert.equal(quiz.open,false)
  assert.equal(saved.length,1)
  const active=document.body.lastChild.shadowRoot
  assert.match(active.querySelector('.studyStats').textContent,/0 \(0,0%\)/)
  localStorage.clear()
  const selected=[]
  const picker=choosePracticeProfile((...args)=>selected.push(args),false,remote)
  await picker.querySelector('button').onclick()
  assert.equal(picker.querySelectorAll('button').length,7)
  assert.match(picker.querySelector('button').textContent,/\d{2}\/\d{2}\/\d{4} .*\(0% \/ 0%\)/)
  const visual=saved[0].Title

  active.querySelector('[data-reset-visual]').click()
  await active.querySelector('dialog dialog button').onclick()
  assert.equal(saved.at(-1).Questao,'reset')
  assert.equal(saved.at(-1).Enunciado,visual)
  saved.pop()
  localStorage.clear()
  const owner=user+':visual:'+visual
  const old={Title:'old',Usuario:owner,Dia:'2026-01-01',Instante:'2026-01-01T10:00:00Z',Acertou:'Sim',Questao:'1'}
  saved.push(old,{...old,Usuario:user,Title:'original-answer'})
  const manage=async()=>{
    const menu=choosePracticeProfile((...args)=>selected.push(args),false,remote)
    await menu.querySelector('button').onclick()
    return menu
  }
  picker.querySelector('[data-visual-action="delete"]').click()
  picker.querySelector('dialog dialog button:last-child').click()
  assert.equal(saved.length,3)
  picker.querySelector('[data-visual-action="reset"]').click()
  assert.match(picker.querySelector('dialog dialog strong').textContent,/Deseja reiniciar o visual em questão/)
  await picker.querySelector('dialog dialog button').onclick()
  assert.equal(saved.at(-1).Questao,'reset')
  localStorage.clear()
  const menu=await manage()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(menu.querySelector('button').textContent,/0% \/ 0%/)
  assert.match(menu.querySelectorAll('div > button:first-child')[1].textContent,/100%/)
  menu.querySelectorAll('[data-visual-action="delete"]')[1].click()
  await menu.querySelector('dialog dialog button').onclick()
  assert.equal(menu.querySelectorAll('[data-visual-action="delete"]').length,1)
  localStorage.clear()
  assert.equal((await manage()).open,false)
  assert.equal(selected.length,2)
  assert.deepEqual(selected[0],[user,profileName,visual,Date.parse(saved[3].Instante)])
  for(const [master,index] of [[true,0],[false,1]]){
    const other=choosePracticeProfile(()=>{},master,remote)
    await other.querySelectorAll('button')[index].onclick()
    assert.equal(other.open,false)
  }
})
