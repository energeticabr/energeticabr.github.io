import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createAppController} from '../src/app-controller.js';
import {createConversationStore} from '../src/chat/conversation-store.js';
import {renderChatMarkup,commandFromTarget} from '../src/ui/chat-view.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function harness(t,options={}) {
 const handlers=new Map(),opens=[],factories=[],requests=[],renders=[];let sequence=0;
 const store=createConversationStore({randomUUID:()=>String(++sequence)});
 const view={render(state){renders.push(state);},on(type,fn){handlers.set(type,fn);return()=>handlers.delete(type);},emit(type,command={}){return handlers.get(type)?.({type,...command});},focusComposer(){},destroy(){}};
 const account={homeAccountId:'trancid-user',name:'Fornecedor Exemplo'};
 const report={month:'2026-11',years:[2026],rows:[{date:'2026-11-05',amountCents:22000}],stale:false,checkedAt:'2026-11-06T18:00:00Z'};
 const controller=createAppController({store,view,auth:{initialize:async()=>account,getToken:async()=> 'token',signOut:async()=>{}},
  native:{importSharedItems:async()=>[]},client:{sendText:async()=>({status:'processed',messages:[]}),trancidRechargeRequest:async (operation,payload,{signal})=>{requests.push({operation,payload,signal});return {...report,month:payload.month};}},
  pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),pendingConstructionDiaryDataFactory:async()=>({loadPending:async()=>[]}),
  trancidReportFactory:async input=>{factories.push(input);return {async open(){opens.push(true);await input.loadReport({month:report.month});return true;},close(){input.onClose?.();},destroy(){}};},...options});
 t.after(()=>controller.stop());return {controller,store,view,opens,factories,requests,report,renders};
}
test('bus shortcut is immediately below the supplier payroll mascot and dispatches its report',()=>{
 const dom=new JSDOM(renderChatMarkup({sessionStatus:'authenticated',account:{name:'Teste'},pendingFiles:[],messages:[{id:'home',role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'},{id:'group_supplies',label:'SUPRIMENTOS'}]}]}));
 const payroll=dom.window.document.querySelector('[data-action="open-supplier-payroll-report"]');
 assert.equal(payroll.nextElementSibling?.dataset.action,'open-trancid-report');assert.equal(commandFromTarget(payroll.nextElementSibling).type,'open-trancid-report');dom.window.close();
});
test('manual report requests loads, forwards refresh, and rejects its previous session after sign-out', async t => {
  const h = harness(t);
  await h.controller.start();
  assert.equal(await h.view.emit('open-trancid-report'), true);
  assert.deepEqual(h.requests.map(({operation,payload}) => ({operation,payload})), [
    {operation:'loads',payload:{month:'2026-11',refresh:false}},
  ]);
  const result = await h.factories[0].loadReport({month:'2026-11',refresh:true});
  assert.deepEqual(result, h.report);
  assert.deepEqual(h.requests.at(-1).payload, {month:'2026-11',refresh:true});
  await h.view.emit('sign-out');
  await assert.rejects(h.factories[0].loadReport({month:'2026-11'}), {name:'AbortError'});
  assert.equal(h.requests.length, 2);
});
test('loads only open Trancid on request, including after dismissal, foreground, and restart', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-08T02:59:59Z') });
  const h = harness(t, { enableTrancidReminders: true });
  await h.controller.start();
  await tick();
  assert.equal(h.opens.length, 0);
  assert.equal(h.requests.length, 0);

  assert.equal(await h.view.emit('open-trancid-report'), true);
  h.factories[0].onClose();
  t.mock.timers.setTime(Date.parse('2026-11-08T03:00:00Z'));
  await h.controller.handleForeground();
  await tick();
  assert.equal(h.opens.length, 1);
  assert.equal(h.requests.length, 1);
  h.controller.stop();

  const restarted = harness(t, { enableTrancidReminders: true });
  await restarted.controller.start();
  await tick();
  assert.equal(restarted.opens.length, 0);
  assert.equal(restarted.requests.length, 0);
});

test('a pending Microsoft redirect action does not open Trancid on startup', async t => {
  const h = harness(t, { auth: {
    initialize: async () => ({ homeAccountId: 'reauth' }),
    consumePendingAction: () => 'home-trancid-card-report',
    getToken: async () => 'token',
  } });
  await h.controller.start();
  assert.equal(h.opens.length, 0);
  assert.equal(await h.view.emit('open-trancid-report'), true);
});

test('late report factory cannot display after sign out',async t=>{
 let resolve,destroyed=0;const h=harness(t,{trancidReportFactory:()=>new Promise(r=>resolve=r)});await h.controller.start();const request=h.view.emit('open-trancid-report');await tick();await h.view.emit('sign-out');
 resolve({open(){h.opens.push('stale');},destroy(){destroyed++;}});assert.equal(await request,false);await tick();assert.equal(h.opens.length,0);assert.equal(destroyed,1);
});
test('opening another report cancels late mascot navigation into Trancid',async t=>{
 let resolve,destroyed=0;const h=harness(t,{trancidReportFactory:()=>new Promise(r=>resolve=r),supplierPayrollReportFactory:async()=>({open(){},close(){},destroy(){}}),stageProgressFactory:async()=>({open(){},close(){},destroy(){}})});
 await h.controller.start();await h.view.emit('open-supplier-payroll-report');
 const first=h.view.emit('navigate-mascot-report',{from:'open-supplier-payroll-report',direction:'next'});await tick();
 await h.view.emit('open-cargos-table');assert.equal(await first,false);resolve({open(){h.opens.push('late');},destroy(){destroyed++;}});await first;await tick();assert.equal(h.opens.length,0);assert.equal(destroyed,1);
});
test('sign-out aborts an in-flight loads query and rejects a late result', async t => {
  let finish, signal, read;
  const h = harness(t, {
    client: {
      sendText: async () => ({status:'processed',messages:[]}),
      trancidRechargeRequest: (_operation, _payload, options) => {
        signal = options.signal;
        return new Promise(resolve => { finish = resolve; });
      },
    },
    trancidReportFactory: async input => ({
      open() { read = input.loadReport({month:'2026-11'}); return read; },
      destroy() {},
    }),
  });
  await h.controller.start();
  const opening = h.view.emit('open-trancid-report');
  await tick();
  assert.ok(signal && !signal.aborted);
  await h.view.emit('sign-out');
  assert.equal(signal.aborted, true);
  finish(h.report);
  await assert.rejects(read, {name:'AbortError'});
  assert.equal(await opening, false);
});
test('manual double tap coalesces one report factory and opening',async t=>{
 let resolve,created=0;const h=harness(t,{trancidReportFactory:input=>{created++;return new Promise(r=>resolve=()=>r({open(){h.opens.push('manual');},destroy(){}}));}});await h.controller.start();
 const one=h.view.emit('open-trancid-report');await tick();const two=h.view.emit('open-trancid-report');await tick();resolve();await Promise.all([one,two]);assert.equal(created,1);assert.equal(h.opens.length,1);
});
