import { bz2027 } from '../src/ui/pscpp/bz-2027.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import { topicLikelihood } from '../src/ui/cadernos-praticagem.js'
import {openQuiz, questions} from '../src/ui/praticagem.js'
import { expandedBank,displayOptions,officialByTopic,examLibrary,subjectIndex } from '../src/ui/cadernos-praticagem.js'
import {readFileSync} from 'node:fs'
import {attempt} from '../src/chat/praticagem-history.js'

test('cadernos, gabaritos, fontes, numeração e tentativas',()=>{
  const legacy=questions()
  const {items,exams,original}=expandedBank(legacy)
  assert.equal(legacy.length,2010)
  assert.equal(original.length,79)
  assert.ok(original.every(q=>items.includes(q)))
  assert.ok(items.every(q=>q.scan || (typeof q.id==='string' && !q.family)))
  const topics=new Set(items.map(q=>q.topic))
  assert.equal(topics.size,25)
  for(const q of bz2027) assert.ok(topics.has(q.topic))
  assert.equal(new Set(items.map(q=>q.stem||q.prompt)).size,items.length)
  assert.equal(items.length,599+bz2027.length)
  assert.deepEqual(exams.slice(0,7).map(exam=>exam.rows[0].origin),[
    '(Praticante de Prático-2006)','(Praticante de Prático-2008)',
    '(Praticante de Prático-2011)','(Praticante de Prático-2012)',
    '(Segundo-Tenente QC-CA-2015)','(Capitão-Amador-2019)','(Segundo Oficial de Náutica-2023)'
  ])
  for(const exam of exams) assert.ok(exam.rows.every(q=>q.origin===exam.rows[0].origin))
  assert.equal(new Set(items.map(q=>String(q.id))).size,items.length)
  assert.deepEqual(legacy.map(q=>q.id),Array.from({length:2010},(_,i)=>i))
  assert.deepEqual(exams.map(e=>[e.rows.length,e.active.length]),[
    [70,70],[72,67],[71,67],[50,49],[46,46],[28,28],[32,32],[18,18],[21,21],[8,8],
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
    assert.equal(new Set(ordered.map(o=>o[1])).size,5,q.id)
    for(const [,why] of ordered){
      assert.ok(why.length>=45,q.id)
      assert.doesNotMatch(why,/Compare a alternativa . com a |NaN|undefined|\uFFFD/,q.id)
    }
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

test('todos os itens de concurso estão no tema, sem duplicar ou pontuar anulações',()=>{
  const {items,exams}=expandedBank(questions())
  const {groups,unknown}=subjectIndex(items,exams)
  const all=[...groups.values()].flatMap(group=>group.items)
  assert.equal(all.length,599+bz2027.length)
  assert.equal(new Set(all.map(q=>String(q.id))).size,all.length)
  assert.equal(all.filter(q=>q.scan).length,506)
  const archived=[...groups.values()].flatMap(group=>group.archive)
  const records=[...all.filter(q=>q.scan),...archived,...unknown]
  assert.equal(records.length,516)
  assert.equal(new Set(records.map(q=>q.id)).size,516)
  assert.equal(archived.length,6)
  assert.ok(unknown.every(q=>q.annulled && q.collection==='dpc2011'))
  for(const exam of exams){
    for(const q of exam.active) assert.ok(groups.get(q.topic).items.includes(q),q.id)
    for(const q of exam.archive) assert.ok(!all.includes(q))
  }
  const currents=groups.get('Correntes').items
  for(const id of ['dpc2012-25','mb15-50','cpa19-3.5','ca23a-19']){
    assert.ok(currents.some(q=>q.id===id),id)
  }
  assert.ok(groups.get('Navegação').items.some(q=>q.id==='ca24a-19'))
  assert.ok(groups.get('Marés').items.some(q=>q.id==='mb15-28'))
  assert.ok(groups.get('Radar').items.some(q=>q.id==='dpc2012-27'))
  assert.ok(groups.get('Hidrodinâmica').items.some(q=>q.id==='dpc2012-41'))
})

test('chance do tema conta edições distintas do PSCPP, sem anuladas nem outras bancas',()=>{
  const exams=examLibrary()
  const chance=topicLikelihood(exams)
  const {items}=expandedBank(questions())
  const levels=['Baixa','Baixa','Média','Alta','Muito alta']
  for(const topic of new Set(items.map(q=>q.topic))){
    const n=exams.filter(e=>e.code.startsWith('dpc')&&e.active.some(q=>q.topic===topic)).length
    assert.deepEqual(chance(topic),{count:n,total:4,label:levels[n]},topic)
  }
  assert.equal(chance('Navegação').label,'Alta')
  assert.equal(chance('Passadiço').label,'Média')
  assert.equal(chance('Economia marítima').label,'Baixa')
})

test('índice por tema, anuladas, gabarito original e série oficial do tema',t=>{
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
  const openItem=id=>{
    const q=examLibrary().flatMap(e=>e.rows).find(q=>q.id===id)
    const topic=[...main.querySelectorAll('[data-topic]')].find(el=>el.dataset.topic===q.topic)
    topic.nextElementSibling.click()
    main.querySelector('[data-item="'+id+'"]').click()
  }
  openItem('dpc2011-14')
  const paper=examLibrary().flatMap(e=>e.active).find(q=>q.id==='dpc2011-14')
  assert.equal(main.querySelector('.printedStem').textContent,paper.stem)
  assert.equal(main.querySelector('.originalPaper').open,false)
  assert.equal(main.style.getPropertyValue('--examSize'),'19px')
  const readingOptions=()=>[...main.querySelectorAll('.letters button')].map(btn=>btn.textContent)
  assert.deepEqual(readingOptions(),displayOptions(paper).map(o=>o[0]))
  const increase=main.querySelector('.paperTools button:last-child')
  for(let i=0;i<6;i++) increase.click()
  assert.equal(increase.disabled,true)
  assert.equal(main.style.getPropertyValue('--examSize'),'27px')
  assert.equal(main.querySelector('.letters button').disabled,false)
  home()
  openItem('dpc2006-1')
  assert.equal(main.style.getPropertyValue('--examSize'),'27px')
  main.querySelector('.paperTools button').click()
  assert.equal(main.style.getPropertyValue('--examSize'),'25px')
  home()
  const byTopic=officialByTopic(examLibrary())
  const official=[...byTopic.values()].flat()
  assert.equal(official.length,253)
  assert.equal(new Set(official.map(q=>q.id)).size,253)
  assert.ok(official.every(q=>q.collection.startsWith('dpc') && !q.annulled))
  assert.equal(main.querySelector('aside button'),null)
  assert.doesNotMatch(main.textContent,/Provas de Praticante de Prático|Marinha e outros concursos|Exercícios e associações/)
  assert.equal(main.querySelectorAll('aside .archive').length,4)
  const maneuver=main.querySelector('[data-topic="Manobra"]')
  maneuver.nextElementSibling.click()
  assert.equal(main.querySelectorAll('.archive').length,3)
  assert.match(main.querySelector('.archive').textContent,/Anulada/)
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,0)
  home()
  openItem('dpc2006-1')
  assert.equal(main.querySelector('.questionHeading + h1').textContent,'Questão 1')
  assert.equal(main.querySelector('.chance b').textContent,'Muito alta')
  assert.match(main.querySelector('.chance + .difficulty').textContent,/^Dificuldade(Baixa|Média|Alta|Muito alta)Estimada$/)
  assert.equal(main.querySelector('.origin').textContent,'(Praticante de Prático-2006)')
  assert.ok(main.querySelector('.sheet img').src.endsWith('dpc2006/1.webp'))
  const labels=()=>[...main.querySelectorAll('.letters button')].map(b=>b.textContent)
  const options=q=>displayOptions(q).map(option=>option[0])
  assert.deepEqual(labels(),options(examLibrary()[0].active[0]))
  main.querySelector('.letters button:nth-child(2)').click()
  assert.match(main.querySelector('[aria-live] p').textContent,/acertou/)
  assert.equal(main.querySelectorAll('.letters button:disabled').length,5)
  assert.equal(main.querySelectorAll('.note .reason.incorrect').length,4)
  assert.equal(main.querySelectorAll('.note .reason.correct').length,1)
  main.querySelector('[data-next]').click()
  assert.match(main.querySelector('h1').textContent,/acertos em 1/)
  home()
  openItem('transp-39')
  assert.equal(main.querySelector('.note'),null)
  main.querySelector('.letters button').click()
  const reasons=main.querySelectorAll('.note .reason')
  assert.equal(reasons.length,5)
  assert.match(reasons[0].textContent,/C · comandante do rebocador/)
  assert.match(reasons[0].textContent,/espaço.*altura.*velocidade/)
  assert.match(reasons[1].textContent,/Sua resposta · A · prático/)
  assert.match(reasons[1].textContent,/assessora/)
  assert.match(reasons[2].textContent,/navio assistido/)
  assert.match(reasons[3].textContent,/fixa o cabo/)
  assert.match(reasons[4].textContent,/administra o porto/)
  assert.equal(main.querySelectorAll('.note .correct').length,1)
  home()
  openItem('dpc2011-55')
  main.querySelector('.letters button:nth-child(5)').click()
  assert.match(main.querySelector('[aria-live] p').textContent,/acertou/)
  assert.match(main.querySelector('.note').textContent,/regra 28/)
  home()
  const answered=id=>main.querySelector('[data-item="'+id+'"]')
  main.querySelector('[data-topic="RIPEAM"]').nextElementSibling.click()
  assert.equal(answered('dpc2011-55').className,'yes')
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,3)
  home()
  openItem('dpc2006-1')
  const series=byTopic.get('Arte naval')
  assert.equal(main.querySelector('.frequency b').textContent,String(series.length))
  main.querySelector('.chance').click()
  const popup=root.querySelector('.past')
  assert.match(popup.querySelector('small').textContent,/4 de 4 provas/)
  popup.close=()=>popup.remove()
  const links=popup.querySelectorAll('article button')
  assert.equal(links.length,series.length)
  assert.ok(links[0].textContent.includes('Associe os termos'))
  assert.equal(popup.querySelectorAll('img').length,0)
  links[series.length-1].click()
  for(const item of [series.at(-1),...series.slice(0,-1)]){
    assert.equal(main.querySelector('.sheet img').getAttribute('src'),item.scan)
    main.querySelector('.letters button').click()
    main.querySelector('[data-next]').click()
  }
  assert.ok(main.querySelector('h1').textContent.endsWith('em '+series.length))
  main.querySelector('button').click()
  assert.ok(main.querySelector('.sheet img').src.endsWith('dpc2006/1.webp'))
})
