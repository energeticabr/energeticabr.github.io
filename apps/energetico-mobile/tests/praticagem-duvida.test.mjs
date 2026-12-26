import test from "node:test"
import assert from "node:assert/strict"
import {JSDOM} from "jsdom"
import {openQuiz} from "../src/ui/praticagem.js"
import {createChatClient} from "../src/chat/chat-client.js"
import {NB_PORTAL_APP} from "../src/nb-participacoes.js"

const nextTask = () => new Promise(resolve=>setImmediate(resolve))
function setup(t,ask){
  const {window}=new JSDOM("<body></body>",{url:"https://localhost"})
  globalThis.document=window.document
  globalThis.localStorage=window.localStorage
  t.after(()=>{window.close();delete globalThis.document;delete globalThis.localStorage})
  window.HTMLElement.prototype.scrollIntoView=()=>{}
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.onclose?.()}
  const dialog=openQuiz({ask})
  const root=dialog.getRootNode()
  const main=root.querySelector('main')
  main.querySelector('[data-topic="Arte naval"]').nextElementSibling.click()
  main.querySelector('[data-item="dpc2006-1"]').click()
  main.querySelector('.frequency button').click()
  root.querySelector('.past article button').click()
  const send=value=>{
    main.querySelector('.ask').open=true
    const field=main.querySelector('textarea')
    field.value=value
    field.dispatchEvent(new window.Event('input'))
    main.querySelector('form button').click()
  }
  return {root,dialog,main,send}
}

test('dúvida antes e depois de responder, continuidade e pop-up só com resposta em texto',async t=>{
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
  assert.equal(popup.querySelector('b,textarea,h1,p,form'),null)
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,0)
  popup.querySelector('button').click()
  main.querySelector('.letters button:nth-child(2)').click()
  send('Onde encontro isso?')
  await nextTask()
  assert.equal(calls[1].selected,1)
  assert.equal(calls[1].turns.length,1)
  assert.equal(Object.keys(localStorage).filter(key=>key.startsWith("nb.praticagem.v2.")).length,1)
  root.querySelector('dialog.reply').close()
  main.lastElementChild.click()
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
  assert.equal(main.querySelector('textarea').readOnly,true)
  main.querySelector('.letters button').click()
  main.lastElementChild.click()
  assert.equal(signal.aborted,true)
  finish('resposta anterior')
  await nextTask()
  assert.equal(root.querySelector('.reply'),null)
  send('Alternativa E?')
  await nextTask()
  assert.equal(main.querySelector('textarea').value,'Alternativa E?')
  assert.match(main.querySelector('.ask small').textContent,/Aguarde/)
  assert.equal(main.querySelector('form button').disabled,false)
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

test('Voltar mantém a correção, a posição, a ordem da prova e as dúvidas sem repetir tentativas',async t=>{
  const calls=[]
  const {root,dialog,main,send}=setup(t,async data=>{calls.push(data);return 'Pista'})
  const back=()=>root.querySelector('[data-back]').click()
  const forward=()=>main.lastElementChild.click()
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
  forward()
  answer()
  forward()
  assert.equal(main.querySelector('h1').textContent,'Questão 22')
  back()
  assert.equal(main.querySelector('h1').textContent,'Questão 21')
  back()
  assert.equal(main.querySelector('small').textContent.includes('1 / 19'),true)
  assert.equal(main.querySelector('[aria-live]').textContent,feedback)
  assert.equal(main.querySelector('.letters').textContent,options)
  assert.equal(main.querySelectorAll('.letters button:disabled').length,5)
  assert.equal(main.querySelector('textarea').value,'Continuar esta dúvida')
  const restored=main.querySelector('.sheet.wide')
  assert.equal(Number(restored.dataset.zoom),scale)
  assert.ok(restored.closest('details').open)
  assert.equal(restored.scrollTop,42)
  assert.equal(restored.scrollLeft,35)
  restored.click()
  assert.equal(restored.dataset.zoom,'1')
  assert.equal(restored.scrollLeft,0)
  assert.equal(restored.scrollTop,0)
  assert.equal(dialog.scrollTop,310)
  send('Continue')
  await nextTask()
  assert.equal(calls[1].turns.length,1)
  assert.equal(calls[1].selected,1)
  root.querySelector('dialog.reply').close()
  forward()
  assert.equal(main.querySelector('h1').textContent,'Questão 21')
  assert.equal(main.querySelectorAll('.letters button:disabled').length,5)
  assert.equal(attempts(),2)
  back()
  back()
  assert.equal(main.querySelector('h1').textContent,'Questão 1')
  back()
  assert.equal(main.querySelector('h1').textContent,'Arte naval')
  back()
  assert.equal(main.querySelector('h1').textContent,'Escolha um tema')
  main.querySelector('[data-history]').click()
  assert.equal(main.querySelector('h1').textContent,'Meu histórico')
  back()
  assert.equal(main.querySelector('h1').textContent,'Escolha um tema')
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
  main.lastElementChild.click()
  assert.match(main.querySelector('h1').textContent,/acertos em 1/)
  back()
  assert.ok(main.querySelector('[aria-live] p'))
  back()
  assert.ok(main.querySelector('[data-item="dpc2006-1"]'))
  assert.equal(dialog.scrollTop,185)
})
