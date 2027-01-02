import test from "node:test"
import assert from "node:assert/strict"
import {JSDOM} from "jsdom"
import {openQuiz} from "../src/ui/praticagem.js"
import {createChatClient} from "../src/chat/chat-client.js"
import {NB_PORTAL_APP} from "../src/nb-participacoes.js"

const nextTask = () => new Promise(resolve=>setImmediate(resolve))
function setup(t,ask,options={}){
  const {window}=new JSDOM("<body></body>",{url:"https://localhost"})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  const dialog=openQuiz({ask,...options})
  const root=dialog.getRootNode()
  const main=root.querySelector('main')
  if(!options.master){
    main.querySelector('[data-topic="Arte naval"]').nextElementSibling.click()
    main.querySelector('[data-item="dpc2006-1"]').click()
    main.querySelector('.frequency button').click()
    root.querySelector('.past article button').click()
  }
  const send=value=>{
    if (!options.master) main.querySelector('.ask').open=true
    const field=main.querySelector('textarea')
    field.value=value
    field.dispatchEvent(new window.Event('input'))
    main.querySelector('form .go').click()
  }
  return {root,dialog,main,send}
}

test('dúvida antes e depois de responder, continuidade e pop-up com resposta em texto',async t=>{
  const calls=[]
  const {root,main,send}=setup(t, async data=>{
    calls.push(data)
    return "  Aqui vai a explicação.\n<b>Sem HTML</b>  "
  })
  send('  ')
  assert.equal(calls.length,0)
  send('Pode dar uma pista?')
  await nextTask()
  assert.deepEqual(calls[0],{item:'dpc2006-1',order:[1,0,2,3,4],selected:null,question:'Pode dar uma pista?',turns:[]})
  const popup=root.querySelector('dialog.reply')
  assert.ok(popup.open)
  assert.equal(popup.querySelector('.reply-text').textContent,'Aqui vai a explicação.\n<b>Sem HTML</b>')
  assert.equal(popup.querySelector('b,h1,p'),null)
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,0)
  popup.querySelector('button').click()
  main.querySelector('.letters button:nth-child(2)').click()
  send('Onde encontro isso?')
  await nextTask()
  assert.equal(calls[1].selected,1)
  assert.equal(calls[1].turns.length,1)
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,1)
  root.querySelector('dialog.reply').close()
  main.querySelector('[data-next]').click()
  send('Qual o tema?')
  await nextTask()
  assert.equal(calls[2].item,'dpc2006-21')
  assert.deepEqual(calls[2].turns,[])
  assert.equal(calls[2].selected,null)
})

test('ignora a resposta tardia ao trocar de questão e preserva dúvida em caso de erro',async t=>{
  let finish,signal
  const {root,main,send}=setup(t, (body,opts)=>{
    if (signal) throw Object.assign(Error('detalhe interno'),{status:429})
    signal=opts.signal
    return new Promise(resolve=>{finish=resolve})
  })
  send('Explique A')
  assert.equal(root.querySelector('dialog.reply textarea').readOnly,true)
  main.querySelector('.letters button').click()
  main.querySelector('[data-next]').click()
  assert.equal(signal.aborted,true)
  finish('resposta anterior')
  await nextTask()
  assert.equal(root.querySelector('.reply'),null)
  send('Alternativa E?')
  await nextTask()
  assert.equal(main.querySelector('textarea').value,'Alternativa E?')
  assert.match(main.querySelector('.ask small').textContent,/Aguarde/)
  assert.equal(main.querySelector('form .go').disabled,false)
  assert.equal(root.querySelector('.reply'),null)
})

test('usa o canal do NBPAR autenticado sem repetir automaticamente uma consulta paga',async()=>{
  const calls=[]
  const config={
    apiBaseUrl:'https://163-176-171-217.sslip.io',
    tokenProvider:async ()=>'token-de-teste',
    fetchImpl:async(url,options)=>{calls.push({url,...options});return Response.json({answer:'Resposta'})}
  }
  const body={item:'0',order:[3,2,0,1],selected:1,question:'E se fosse B?',turns:[]}
  const client=createChatClient({...config, portalApp:NB_PORTAL_APP})
  assert.equal(await client.askPractice({...body,secret:'omitido'}),'Resposta')
  assert.equal(calls[0].headers.Authorization,'Bearer token-de-teste')
  assert.equal(calls[0].headers['X-Portal-App'],NB_PORTAL_APP)
  assert.ok(calls[0].url.endsWith('/api/portal-chat'))
  assert.equal(calls[0].redirect,'error')
  assert.deepEqual(JSON.parse(calls[0].body),{action:'nb_praticagem_duvida',...body})
  await assert.rejects(createChatClient(config).askPractice(body))
  const overloaded=createChatClient({...config,portalApp:NB_PORTAL_APP,fetchImpl:async()=>{
    calls.push(1);return Response.json({error:'interno'},{status:429})
  }})
  await assert.rejects(overloaded.askPractice(body),{status:429})
  assert.equal(calls.length,2)
})

test('Anterior recupera a questão pulada e volta ao menu após uma respondida',async t=>{
  const calls=[]
  const {root,dialog,main,send}=setup(t,async data=>{calls.push(data);return 'Pista'})
  const back=()=>root.querySelector('[data-back]').click()
  const forward=()=>main.querySelector('[data-next]').click()
  const answer=()=>main.querySelector('.letters button:nth-child(2)').click()
  const attempts=()=>Object.keys(localStorage).filter(k=>k.startsWith('nb.praticagem.v2.')).length
  answer()
  send('Uma pista')
  await nextTask()
  const reply=root.querySelector('dialog.reply')
  assert.equal(reply.querySelector('button').getAttribute('aria-label'),'Voltar à questão')
  reply.querySelector('button').click()
  const feedback=main.querySelector('[aria-live]').textContent
  const options=main.querySelector('.letters').textContent
  main.querySelector('textarea').value='Continuar esta dúvida'
  const sheet=main.querySelector('.sheet')
  sheet.closest('details').open=true
  const pinch=(type,distance)=>{
    const event=new document.defaultView.Event(type,{bubbles:true,cancelable:true})
    const touches=distance ? [0,1].map(identifier=>({identifier,clientX:20+identifier*distance,clientY:60})) : []
    Object.defineProperty(event,'touches',{value:touches})
    sheet.dispatchEvent(event)
    return event.defaultPrevented
  }
  assert.equal(pinch('touchstart',70),true)
  assert.equal(pinch('touchmove',180),true)
  pinch('touchend',0)
  const scale=Number(sheet.dataset.zoom)
  assert.ok(scale>1 && scale<3)
  assert.equal(sheet.querySelector('img').style.width,scale*100+'%')
  sheet.dispatchEvent(new document.defaultView.MouseEvent('click',{detail:1}))
  assert.equal(Number(sheet.dataset.zoom),scale)
  sheet.scrollTop=42
  main.querySelector('.sheet').scrollLeft=35
  dialog.scrollTop=310
  assert.match(feedback,/./)
  assert.match(options,/./)
  assert.equal(main.querySelectorAll('.letters button:disabled').length,5)
  sheet.click()
  assert.equal(sheet.dataset.zoom,'1')
  send('Continue')
  await nextTask()
  assert.equal(calls[1].turns.length,1)
  assert.equal(calls[1].selected,1)
  root.querySelector('dialog.reply').close()
  assert.equal(attempts(),1)
  forward()
  assert.equal(main.querySelector('h1').textContent,'Questão 21')
  main.querySelector('[data-skip]').click()
  assert.equal(main.querySelector('h1').textContent,'Questão 22')
  back()
  assert.equal(main.querySelector('h1').textContent,'Questão 21')
  assert.equal(main.querySelectorAll('.letters button:disabled').length,0)
  back()
  assert.equal(main.querySelector('.themeTitle select').value,'all')
  main.querySelector('[data-history]').click()
  assert.equal(main.querySelector('h1').textContent,'Meu histórico')
  back()
  assert.equal(main.querySelector('.themeTitle select').value,'all')
  back()
  assert.equal(dialog.open,false)
})

test('Voltar do resultado recupera a consulta e depois o índice expandido',t=>{
  const {root,dialog,main}=setup(t)
  const back=()=>root.querySelector('[data-back]').click()
  back()
  back()
  dialog.scrollTop=185
  main.querySelector('[data-item="dpc2006-1"]').click()
  main.querySelector('.letters button').click()
  main.querySelector('[data-next]').click()
  assert.match(main.querySelector('h1').textContent,/acertos em 1/)
  back()
  assert.ok(main.querySelector('[aria-live] p'))
  back()
  assert.ok(main.querySelector('[data-item="dpc2006-1"]'))
  assert.equal(dialog.scrollTop,185)
})

test('Mestre Amador permite perguntar antes da resposta e depois da correção, com as letras da tela',async t=>{
  function openQuestion() {
    const panel=main.querySelector('.ask')
    assert.equal(panel.open,false)
    panel.querySelector('summary').click()
    assert.equal(panel.open,true)
  }
  const calls=[]
  const {main,root,send}=setup(t,async body=>{calls.push(body);return 'Subtraia a marcação por bombordo.'},{master:true})
  main.querySelector('[data-topic="Rumos e marcações"]').nextElementSibling.click()
  main.querySelector('[data-item="ma.bearing4"]').click()
  openQuestion()
  assert.match(main.querySelector('summary').textContent,/ChatGPT/)
  assert.match(main.querySelector('h1').textContent,/80°.*35°/)
  const choices=[...main.querySelectorAll('.answers button')]
  const right=choices.findIndex(option=>option.textContent.slice(1).trim()==='45°')
  assert.notEqual(right,-1)
  send('Qual operação devo usar?')
  const reply=root.querySelector('dialog.reply')
  assert.ok(reply.open)
  assert.equal(reply.querySelector('[role=progressbar]').textContent,'33%')
  assert.match(reply.querySelector('.reply-loading').textContent,/⚓/)
  await nextTask()
  assert.equal(reply.querySelector('.reply-loading').hidden,true)
  const follow=reply.querySelector('textarea')
  follow.value='E se fosse a boreste?'
  follow.dispatchEvent(new follow.ownerDocument.defaultView.Event('input'))
  reply.querySelector('form .go').click()
  assert.equal(reply.querySelector('.reply-loading').hidden,false)
  await nextTask()
  assert.equal(reply.querySelectorAll('.reply-text').length,2)
  assert.equal(reply.querySelector('.reply-user').textContent,'Qual operação devo usar?')
  const continuation=calls.pop()
  assert.equal(continuation.question,'E se fosse a boreste?')
  assert.equal(continuation.turns[0].answer,'Subtraia a marcação por bombordo.')
  assert.equal(calls[0].item,'ma.bearing4')
  assert.equal(calls[0].selected,null)
  assert.equal(calls[0].order[right],0)
  root.querySelector('dialog.reply button').click()
  choices[right].click()
  assert.equal(root.querySelector('.correction'),null)
  openQuestion()
  assert.ok(main.querySelector('.ask').compareDocumentPosition(main.querySelector('[data-sync]')) & 4)
  send('Por que subtrair?')
  await nextTask()
  assert.equal(calls[1].selected,right)
  assert.equal(calls[1].turns[0].answer,'Subtraia a marcação por bombordo.')
  root.querySelector('dialog.reply button').click()
  root.querySelector('[data-back]').click()
  main.querySelector('[data-item="ma.compass4"]').click()
  assert.equal(main.querySelector('textarea').value,'')
  openQuestion()
  main.querySelector('.ask summary').click()
  openQuestion()
  send('Qual o tema?')
  await nextTask()
  assert.equal(calls[2].item,'ma.compass4')
  assert.deepEqual(calls[2].turns,[])
  root.querySelector('dialog.reply button').click()
  root.querySelector('[data-shortcut]').click()
  main.querySelector('[data-history]').click()
  main.querySelector('.attempts .attempt').click()
  openQuestion()
  send('Pode conferir a correção?')
  await nextTask()
  assert.equal(calls[3].item,calls[0].item)
  assert.deepEqual(calls[3].order,calls[0].order)
  assert.equal(calls[3].selected,right)
})

test('erro abre a justificativa da opção escolhida e fechar preserva a questão sem chamar o chat',t=>{
  const calls=[]
  const {main,root}=setup(t,data=>calls.push(data),{master:true})
  main.querySelector('[data-topic="Rumos e marcações"]').nextElementSibling.click()
  main.querySelector('[data-item="ma.bearing4"]').click()
  const buttons=[...main.querySelectorAll('.answers button')]
  const wrong=buttons.find(button=>!button.textContent.endsWith('45°'))
  const selected=wrong.textContent.slice(2).trim()
  wrong.click()
  const popup=root.querySelector('dialog.reply')
  assert.ok(popup.open)
  assert.ok(popup.querySelector('.incorrect strong').textContent.includes(selected))
  assert.ok(popup.querySelector('.incorrect').lastChild.textContent.trim())
  assert.match(popup.querySelector('.correct strong').textContent,/45°/)
  assert.ok(popup.querySelector('.closeCorrection'))
  const send=popup.querySelector('button[type="submit"]')
  assert.ok(send.disabled)
  const close=send.previousElementSibling
  assert.equal(close.textContent,'Fechar')
  assert.equal(close.type,'button')
  close.click()
  assert.equal(root.querySelector('.reply'),null)
  assert.equal(calls.length,0)
  assert.ok(wrong.disabled)
  main.querySelector('[data-next]').click()
  assert.equal(root.querySelector('.reply'),null)
})

test('Simulado particular de Mestre Amador envia a pergunta com contexto apenas da questão aberta',async t=>{
  const calls=[]
  const papers=Array.from({length:3},(_,i)=>Array.from({length:40},(_,j)=>[
    'Enunciado pessoal '+i+' '+String(j).padStart(2,'0'),['sigiloso1','sigiloso2','sigiloso3','sigiloso4','sigiloso5'],'D'
  ]))
  papers[2][22][0]='Outro!'
  const {main,send}=setup(t,async body=>{calls.push(body);return 'Pista'},{master:true,user:'amael-notini',remote:{read:async()=>[],practiceBooks:async()=>({version:1,items:[{
    id:'ma.enauti.3.1.1',topic:'Navegação',prompt:'Outro',answers:['A','B','C','D'],key:2,solution:'Comentário',difficulty:'Média'
  }]})},courseFile:{papers:async()=>papers}})
  await nextTask()
  assert.equal(main.querySelector('[data-exams]'),null)
  assert.match(main.textContent,/122 questões de treino/)
  main.querySelector('[data-topic="Navegação"]').nextElementSibling.click()
  assert.equal(main.querySelectorAll('[data-item^="ma.curso."]').length,0)
  main.getRootNode().querySelector('[data-shortcut]').click()
  main.querySelector('[data-topic="Carta náutica"]').nextElementSibling.click()
  assert.equal(main.querySelectorAll('[data-item^="ma.curso."]').length,5)
  assert.equal(main.querySelector('[data-item="ma.curso.1.1"]'),null)
  main.querySelector('[data-item="ma.curso.2.1"]').click()
  assert.match(main.querySelector('.ask').textContent,/PDF/)
  main.querySelector('.answers button').click()
  assert.equal(main.querySelector('.ask').open,false)
  const popup=main.getRootNode().querySelector('dialog.reply')
  assert.ok(popup.open)
  assert.match(popup.querySelector('.incorrect').textContent,/Você marcou · A · sigiloso1/)
  assert.match(popup.querySelector('.correct').textContent,/Resposta correta · D · sigiloso4/)
  assert.equal(calls.length,0)
  const field=popup.querySelector('textarea')
  field.value='Como calcular uma distância?'
  field.dispatchEvent(new field.ownerDocument.defaultView.Event('input'))
  popup.querySelector('form .go').click()
  await nextTask()
  assert.equal(popup.querySelector('.reply-text').textContent,'Pista')
  popup.querySelector('.closeCorrection').click()
  assert.ok(main.querySelector('[data-next]'))
  assert.ok(main.querySelector('textarea'))
  assert.equal(calls[0].item,'ma.curso.2.1')
  assert.equal(calls[0].selected,0)
  assert.equal(calls[0].order.indexOf(0),3)
  assert.equal(calls[0].screen.prompt,papers[1][0][0])
  assert.deepEqual(calls[0].screen.options,papers[1][0][1])
  assert.match(calls[0].screen.reasons[0],/D/)
  assert.doesNotMatch(JSON.stringify(calls),/Enunciado pessoal 0/)
})


test('mantém todas as mensagens da questão e limita apenas o contexto enviado',async t=>{
  const calls=[]
  const {root,main,send}=setup(t,async data=>{
    calls.push(data)
    return 'Resposta '+calls.length
  })
  send('Dúvida 1')
  await nextTask()
  const popup=root.querySelector('dialog.reply')
  for(let i=2;i<=4;i++){
    const field=popup.querySelector('textarea')
    field.value='Dúvida '+i
    field.dispatchEvent(new field.ownerDocument.defaultView.Event('input'))
    popup.querySelector('form .go').click()
    assert.equal(popup.querySelectorAll('.reply-text').length,i-1)
    await nextTask()
  }
  assert.deepEqual(calls[3].turns.map(turn=>turn.question),['Dúvida 2','Dúvida 3'])
  popup.close()
  main.querySelector('.resume').click()
  assert.deepEqual([...root.querySelectorAll('.reply-history > div')].map(node=>[node.className,node.textContent]),
    [1,2,3,4].flatMap(i=>[['reply-user','Dúvida '+i],['reply-text','Resposta '+i]]))
  assert.equal(calls.length,4)
})

test('a imagem explicativa permanece no histórico sem reenviar o PNG',async t=>{
  const calls=[]
  const {root,send}=setup(t,async data=>{
    calls.push(data)
    return {answer:'Rumos',image:'data:image/png;base64,AAAA'}
  })
  send('Formule um imagem')
  await nextTask()
  const popup=root.querySelector('dialog.reply')
  assert.equal(popup.querySelector('img').src,'data:image/png;base64,AAAA')
  const field=popup.querySelector('textarea')
  field.value='Explique'
  field.dispatchEvent(new field.ownerDocument.defaultView.Event('input'))
  popup.querySelector('form .go').click()
  await nextTask()
  assert.equal(popup.querySelectorAll('img').length,2)
  assert.deepEqual(calls[1].turns,[{question:'Formule um imagem',answer:'Rumos'}])
})
