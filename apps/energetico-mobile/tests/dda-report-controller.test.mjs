import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createAppController} from '../src/app-controller.js';
import {createConversationStore} from '../src/chat/conversation-store.js';
import {renderChatMarkup,commandFromTarget} from '../src/ui/chat-view.js';
import {normalizeDdaReportRows} from '../src/chat/dda-report-model.js';
import {createDdaReportView} from '../src/ui/dda-report-view.js';
import {ddaTodayKey} from '../src/ui/dda-card.js';
import {createCamerasView} from '../src/ui/cameras-view.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('only the gallery receives the authenticated payment callback and it expires after logout',async t=>{
 let calls=0,gallery;const h=setup(t,{
  client:{sendText:async()=>({status:'processed',messages:[]}),confirmDdaPayment:async options=>{calls++;return options;}},
  registrationGalleryFactory:async options=>{gallery=options;return {open(){},close(){},destroy(){}};},
 });
 await h.controller.start();await h.view.emit('open-dda-report');
 assert.equal(h.factories[0].confirmPayment,undefined);assert.equal(h.factories[0].onStartLaunch,undefined);
 const settle=h.factories[0].onStartSettlement;
 await h.view.emit('select-reply',{replyId:'action_dda_gallery',label:'GALERIA DDA'});
 await gallery.confirmPayment({itemId:31,key:'a'.repeat(64)});assert.equal(calls,1);
 await h.view.emit('sign-out');await assert.rejects(gallery.confirmPayment({itemId:31,key:'a'.repeat(64)}));assert.equal(calls,1);
 assert.throws(()=>settle('56'));
});
test('the report and gallery share the authenticated bank scheduling operation', async t => {
 const calls = [];
 let gallery;
 const h = setup(t, {
  client: {
   sendText: async () => ({status:'processed',messages:[]}),
   scheduleDdaPayment: async (...args) => { calls.push(args); return {status:'available',entries:[]}; },
  },
  registrationGalleryFactory: async options => { gallery = options; return {open(){},close(){},destroy(){}}; },
 });
 await h.controller.start();
 await h.view.emit('open-dda-report');
 await h.view.emit('select-reply',{replyId:'action_dda_gallery',label:'GALERIA DDA'});
 const request = h.factories[0].schedulePayment;
 const options = {signal:new AbortController().signal};
 const payload = {itemId:31,key:'a'.repeat(64),date:'2099-01-01'};
 await request('quote',payload,options);
 await gallery.schedulePayment('list',{},options);
 assert.deepEqual(calls,[['quote',payload,options],['list',{},options]]);
 await h.view.emit('sign-out');
 await assert.rejects(request('quote',payload,options),/sessão.*encerrada/);
 assert.equal(calls.length,2);
});
test('the report opens the ordinary provision flow for the exact DDA after the server confirms it', async t => {
 const key='a'.repeat(64),replyId=`dda_create_provision:31:${key}`,calls=[];
 let accepted=false;
 const activeFlow={id:'payment',contextId:'dda-provision-31',title:'CRIAR UMA PROVISÃO DE PAGAMENTO'};
 const h=setup(t,{
  registrationGalleryDataFactory:async()=>({listAttachments:async()=>[]}),
  client:{sendText:async payload=>{
   if(payload.replyId!==replyId)return {status:'processed',messages:[]};
   calls.push(payload);
   return {status:'processed',activeFlow,attachments:[],messages:[],
    results:[{status:accepted?'dda_provision_started':'dda_provision_unavailable'}]};
  }},
 });
 await h.controller.start();
 await h.view.emit('open-dda-report');
 const start=h.factories[0].onStartProvision;
 assert.equal(await start({itemId:31,key}),false);
 assert.equal(h.store.getState().activeFlow,null);
 accepted=true;
 assert.equal(await start({itemId:31,key}),true);
 assert.deepEqual(h.store.getState().activeFlow,activeFlow);
 assert.deepEqual(calls.map(call=>call.replyId),[replyId,replyId]);
});
function setup(t,options={},viewOverrides={}){
 const handlers=new Map(),calls=[],opened=[],factories=[],renders=[],account={homeAccountId:'dda-test',name:'Teste'};let sequence=0;
 const store=createConversationStore({randomUUID:()=>String(++sequence)}),view={render(state){renders.push(state);},on(type,handler){handlers.set(type,handler);return()=>handlers.delete(type);},emit(type,command={}){return handlers.get(type)?.({type,...command});},focusComposer(){},destroy(){},...viewOverrides};
 const auth={initialize:async()=>account,getToken:async()=> 'test-token',signOut:async()=>{},...options.auth};
 const panel=()=>({async open(){opened.push('report');},close(){},destroy(){calls.push('destroy');}});
 const controller=createAppController({enableDdaReminders:true,store,view,auth,native:{importSharedItems:async()=>[],previewMediaCollection:async(items)=>calls.push(items)},client:{sendText:async()=>({status:'processed',messages:[]})},
  pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),pendingConstructionDiaryDataFactory:async()=>({loadPending:async()=>[]}),diaryFieldVisitDataFactory:async()=>({load:async()=>[]}),
  registrationGalleryDataFactory:async options=>{assert.equal(options.kind,'dda');return {};},
  registrationGalleryFactory:async()=>({open(){opened.push('gallery');},close(){},destroy(){}}),
  ddaReportFactory:async options=>{factories.push(options);return panel();},...options,auth});
 t.after(()=>controller.stop());return {controller,view,store,auth,calls,opened,factories,renders};
}
test('the DDA report can read the Sicoob balance only while its authenticated session is current', async t => {
 const balance = { balanceCents: 123456, asOf: '2026-11-12T12:29:00Z' };
 let finish, calls = 0;
 const h = setup(t, { client: {
  sendText: async () => ({ status: 'processed', messages: [] }),
  getSicoobBalance: async () => {
   calls++;
   return calls === 1 ? balance : new Promise(resolve => { finish = resolve; });
  },
 } });
 await h.controller.start();
 await h.view.emit('open-dda-report');
 const { loadBalance } = h.factories[0];
 assert.equal(typeof loadBalance, 'function');
 assert.deepEqual(await loadBalance(), balance);
 const pending = loadBalance();
 await h.view.emit('sign-out');
 finish(balance);
 await assert.rejects(pending, /sessão.*encerrada/);
 await assert.rejects(loadBalance(), /sessão.*encerrada/);
 assert.equal(calls, 2);
});
test('DDA shortcut stays below the NFE shortcut and dispatches its own report',()=>{
 const markup=renderChatMarkup({sessionStatus:'authenticated',account:{name:'Teste'},messages:[{role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'},{id:'group_supplies',label:'SUPRIMENTOS'},{id:'group_financial',label:'FINANCEIRO'},{id:'group_hr',label:'RECURSOS HUMANOS'}]}],attachments:[],draft:'',busy:false});
 const dom=new JSDOM(markup),first=dom.window.document.querySelector('[data-action="open-nfe-report"]'),dda=first?.nextElementSibling;
 assert.equal(dda?.dataset.action,'open-dda-report');assert.equal(commandFromTarget(dda)?.type,'open-dda-report');assert.match(dda.textContent,/DDA/);dom.window.close();
});
test('the authenticated DDA snapshot and report changes control only the DDA mascot warning',async t=>{
 const fields={SITUACAO:'Em aberto',VENCIMENTO:'2099-01-01'};
 const snapshot={rows:[{id:'5',fields}]};
 let live=snapshot;
 const h=setup(t,{enableDdaReminders:false,enableDdaMenuAlert:true,registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>live})});
 await h.controller.start();await tick();
 assert.equal(h.renders.at(-1).ddaMenuAlert,true);
 const menu=()=>new JSDOM(renderChatMarkup({...h.renders.at(-1),messages:[{role:'assistant',type:'poll',
  question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'}]}]}));
 let dom=menu();
 assert.equal(dom.window.document.querySelectorAll('[data-dda-alert]').length,1);
 assert.ok(dom.window.document.querySelector('[data-action="open-dda-report"][data-dda-alert]'));
 dom.window.close();
 await h.view.emit('open-dda-report');
 const report=h.factories[0];
 const regularized=live={rows:[{id:'5',fields:{...fields,DDA_x0020_sem_x0020_vincula_x00e:true}}]};
 report.onRowsChange(normalizeDdaReportRows(regularized),{id:'5',linkReviewed:true});
 assert.equal(h.renders.at(-1).ddaMenuAlert,false);
 dom=menu();assert.ok(dom.window.document.querySelector('[data-action="open-dda-report"]'));
 assert.equal(dom.window.document.querySelector('[data-dda-alert]'),null);dom.window.close();
 live=snapshot;
 report.onRowsChange(normalizeDdaReportRows(snapshot),{id:'5',linkReviewed:false});
 assert.equal(h.renders.at(-1).ddaMenuAlert,true);
 await tick();
 live={rows:[...snapshot.rows,{id:'6',fields}]};
 await h.controller.handleForeground();await tick();
 live={rows:[...regularized.rows,{id:'6',fields}]};
 // A report opened before the second DDA appeared cannot erase the newer alert.
 report.onRowsChange(normalizeDdaReportRows(regularized),{id:'5',linkReviewed:true});
 assert.equal(h.renders.at(-1).ddaMenuAlert,true);
 await h.view.emit('sign-out');
 assert.equal(h.renders.at(-1).ddaMenuAlert,false);
});

test('a confirmed refusal keeps an unlinked DDA out of the mascot warning even after a stale read',async t=>{
 const item={id:'5',fields:{SITUACAO:'Em aberto',VENCIMENTO:'2099-01-01'}};
 const stale={rows:[item]};
 const h=setup(t,{enableDdaReminders:false,enableDdaMenuAlert:true,
  registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>stale})});
 await h.controller.start();await tick();
 const hasAlert=()=>h.renders.at(-1).ddaMenuAlert;
 assert.equal(hasAlert(),true);
 await h.view.emit('open-dda-report');
 const {onRowsChange}=h.factories[0];
 const refused={...item,fields:{...item.fields,DDA_RECUSADO:true}};
 onRowsChange(normalizeDdaReportRows({rows:[refused]}),{id:item.id,status:'Recusado'});
 assert.equal(hasAlert(),false,'confirmation clears the alert immediately');
 await tick();
 assert.equal(hasAlert(),false,'an older bank snapshot cannot restore the alert');
 onRowsChange(normalizeDdaReportRows(stale));
 assert.equal(hasAlert(),false,'an older report snapshot cannot restore the alert');
 onRowsChange(normalizeDdaReportRows({rows:[item,{...item,id:'6'}]}));
 assert.equal(hasAlert(),true,'another open, unlinked DDA still raises the alert');
});

test('gallery receives the authenticated bank refresh callback and it expires with logout',async t=>{
 let options,called=0;
 const h=setup(t,{client:{sendText:async()=>({status:'processed',messages:[]}),
 refreshDda:async()=>{called++;return {status:'succeeded',requestId:'a'.repeat(32)};},
 getDdaRefreshStatus:async()=>{throw Error('unexpected polling');}},
 registrationGalleryFactory:async input=>{options=input;return {open(){},close(){},destroy(){}};}});
 await h.controller.start();
 await h.view.emit('select-reply',{replyId:'action_dda_gallery',label:'GALERIA DDA'});
 assert.equal(typeof options.refreshBank,'function');
 await options.refreshBank({});assert.equal(called,1);
 await h.view.emit('sign-out');
 await assert.rejects(options.refreshBank({}));assert.equal(called,1);
});

test('the DDA mascot alerts on the São Paulo due day and while overdue regardless of linkage',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-12T02:59:00Z')});
 const record={id:'5',fields:{SITUACAO:'Em aberto',VENCIMENTO:'2026-11-12',DESCRITIVOPROVIS_x00c3_O:'58'}};
 let live={rows:[record]};
 const h=setup(t,{enableDdaReminders:false,enableDdaMenuAlert:true,registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>live})});
 await h.controller.start();await tick();
 const hasAlert=()=>h.renders.at(-1).ddaMenuAlert;
 assert.equal(hasAlert(),false,'the linked DDA still has not reached its due day');
 t.mock.timers.setTime(Date.parse('2026-11-12T03:00:00Z'));
 await h.controller.handleForeground();await tick();
 assert.equal(hasAlert(),true,'the linked DDA alerts as soon as its local due day arrives');
 t.mock.timers.setTime(Date.parse('2026-11-13T03:00:00Z'));
 live={rows:[{...record,fields:{...record.fields,DESCRITIVOPROVIS_x00c3_O:'',DDA_x0020_sem_x0020_vincula_x00e:true}}]};
 await h.controller.handleForeground();await tick();
 assert.equal(hasAlert(),true,'regularization does not dismiss an overdue DDA');
 live={rows:[{...record,fields:{...record.fields,PGTO_CONFIRMADO:true}}]};
 await h.controller.handleForeground();await tick();
 assert.equal(hasAlert(),false,'payment clears the warning');
});

test('durable DDA results resume at app startup without opening gallery, foreground again, and detach on logout',async t=>{
 let factoryOptions,galleryOptions,resumes=0,destroyed=0;
 const monitor={resume:async()=>{resumes++;},destroy(){destroyed++;},start:async()=>{}};
 const h=setup(t,{client:{sendText:async()=>({status:'processed',messages:[]}),getDdaRefreshPending:async()=>({status:'pending',requests:[]}),acknowledgeDdaRefresh:async()=>{}},
  ddaSyncSessionFactory:options=>{factoryOptions=options;return monitor;},
  registrationGalleryFactory:async options=>{galleryOptions=options;return {open(){},destroy(){}};}});
 await h.controller.start();assert.equal(resumes,1);assert.equal(factoryOptions.accountKey,'dda-test');
 await h.controller.handleForeground();assert.equal(resumes,2);
 await h.view.emit('select-reply',{replyId:'action_dda_gallery',label:'GALERIA DDA'});assert.equal(galleryOptions.syncMonitor,monitor);
 await h.view.emit('open-dda-report');assert.equal(h.factories[0].syncMonitor,monitor);
 await h.view.emit('sign-out');assert.equal(destroyed,1);assert.equal(factoryOptions.isCurrent(),false);
});
test('report and gallery use separate instances, share read-only source and media, and expire at logout',async t=>{
 const h=setup(t);await h.controller.start();await h.view.emit('open-dda-report');assert.deepEqual(h.opened,['report']);assert.equal(h.factories[0].onCreate,undefined);
 await h.view.emit('select-reply',{replyId:'action_dda_gallery',label:'GALERIA DDA'});assert.deepEqual(h.opened,['report','gallery']);
 await h.factories[0].openMediaCollection([{fileName:'espelho.pdf',source:new Blob(['pdf'])}]);assert.equal(h.calls.at(-1)[0].fileName,'espelho.pdf');
 await h.view.emit('sign-out');assert.ok(h.calls.includes('destroy'));assert.throws(()=>h.factories[0].openMediaCollection([]));
});
test('report releases the PDF request after the export-only media fallback',async t=>{
 const calls=[];
 const h=setup(t,{native:{importSharedItems:async()=>[],exportMedia:async(_blob,fileName)=>calls.push(fileName)}});
 await h.controller.start();await h.view.emit('open-dda-report');
 await h.factories[0].openMediaCollection([{fileName:'espelho.pdf',source:new Blob(['pdf'])}],{layout:'dda-report-pdf',onClose:()=>calls.push('closed')});
 assert.deepEqual(calls,['espelho.pdf','closed']);
});

for(const exactMatch of [true,false])test(`DDA settlement only selects the exact linked parent (match: ${exactMatch})`,async t=>{
 const calls=[];
 let options,closed=0;
 const pending={id:'payment_settlement',stepKey:'provisao_para_baixa'};
 const poll=(question,options,activeFlow=null,extra={})=>({status:'processed',activeFlow,messages:[{role:'assistant',type:'poll',question,options,...extra}]});
 const h=setup(t,{
  enableDdaReminders:false,
  client:{sendText:async payload=>{
   calls.push(payload.replyId);
   switch(payload.replyId){
    case 'input_continue':return {status:'processed',messages:[]};
    case 'portal_confirm_main_menu':return poll('QUAL ÁREA VOCÊ DESEJA ACESSAR?', [{id:'group_pending',label:'PENDÊNCIAS'}]);
    case 'group_pending':return poll('PENDÊNCIAS',[{id:'pending_payment_settlement',label:'BAIXAR PAGAMENTO AGENDADO'}]);
    case 'pending_payment_settlement':return poll('QUAL PAGAMENTO AGENDADO FOI PAGO?', [],pending,{databaseFilter:true,databaseFilterKey:'provisao_para_baixa'});
    case 'filter_query':
     assert.equal(payload.text,'56');
     return poll('QUAL PAGAMENTO AGENDADO FOI PAGO?', [
      {id:'choice:provisao_para_baixa:56',label:'56 - FILHO'},
      ...(exactMatch?[{id:'choice:provisao_para_baixa:provision_description:56',reply:'provision_description:56',label:'DESCRITIVO 56'}]:[]),
     ],pending,{databaseFilter:true,databaseFilterKey:'provisao_para_baixa'});
    case 'provision_description:56':return poll('REVISE A BAIXA',[],{id:'payment_settlement'},{detailTable:{kind:'provision_settlement_review',descriptionId:'56'}});
    default:throw new Error('Unexpected reply '+payload.replyId);
   }
  }},
  ddaReportFactory:async input=>{options=input;return {open(){},close(){closed++;},destroy(){}};},
 });
 await h.controller.start();await h.view.emit('open-dda-report');
 assert.equal(await options.onStartSettlement('56'),exactMatch);
 assert.equal(closed,1);
 assert.deepEqual(calls,['input_continue','portal_confirm_main_menu','group_pending','pending_payment_settlement','filter_query',...(exactMatch?['provision_description:56']:[])]);
});
test('DDA report resumes after authentication and late factories cannot open after logout',async t=>{
 const h=setup(t,{auth:{consumePendingAction:()=> 'action_dda_report'}});await h.controller.start();assert.deepEqual(h.opened,['report']);
 let resolve,destroyed=0,opens=0;const late=setup(t,{ddaReportFactory:()=>new Promise(r=>resolve=r)});await late.controller.start();const request=late.view.emit('open-dda-report');await tick();await late.view.emit('sign-out');resolve({open(){opens++;},destroy(){destroyed++;}});await request;assert.equal(opens,0);assert.equal(destroyed,1);
});

const autoRow={id:'1',get fields(){return {SITUACAO:'Em aberto',VENCIMENTO:ddaTodayKey(new Date()),VALOR:12};}};
test('foreground DDA reminders and main menu shortcuts cannot open reports behind Cameras',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-18T19:18:00Z')});
 const dom=new JSDOM('<main id="app"></main>');
 const {document,HTMLDialogElement}=dom.window;
 HTMLDialogElement.prototype.showModal??=function(){this.open=true;};
 const cameras=createCamerasView(document);
 let snapshot={rows:[]},reads=0;
 const h=setup(t,{
  client:{sendText:async()=>({status:'processed',messages:[]}),listCameraChannels:async()=>[]},
  registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>{reads++;return snapshot;}}),
 },{
  openCameras:cameras.open,closeCameras:cameras.close,isCamerasOpen:()=>cameras.isOpen?.(),
 });
 t.after(()=>dom.window.close());
 await h.controller.start();
 for(let i=0;i<8;i++)await tick();
 const initialReads=reads;
 assert.equal(await h.view.emit('select-reply',{replyId:'action_cameras'}),true);
 snapshot={rows:[autoRow]};
 await h.controller.handleForeground();
 for(let i=0;i<8;i++)await tick();
 assert.ok(reads>initialReads);
 assert.deepEqual(h.opened,[]);
 assert.equal(await h.view.emit('open-dda-report'),false);
 assert.ok(document.querySelector('.cameras-view[open]'));
 document.querySelector('[data-camera-back]').click();
 assert.equal(document.querySelector('.cameras-view'),null);
 assert.equal(await h.view.emit('open-dda-report'),true);
 assert.deepEqual(h.opened,['report']);
});

test('marking DDA sem vinculação stops automatic returns after 15h and keeps manual access',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-18T19:18:00Z')});
 let snapshot={rows:[{id:'49',fields:{SITUACAO:'Em aberto',VENCIMENTO:'2026-11-18',VALOR:1350}}]};
 const h=setup(t,{
  client:{sendText:async()=>({status:'processed',activeFlow:null,messages:[{
   role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'}],
  }]})},
  registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>snapshot}),
 });
 await h.controller.start();for(let i=0;i<8;i++)await tick();
 assert.deepEqual(h.opened,['report']);
 snapshot={rows:snapshot.rows.map(row=>({...row,fields:{...row.fields,DDA_x0020_sem_x0020_vincula_x00e:true}}))};
 h.factories[0].onRowsChange(normalizeDdaReportRows(snapshot),{id:'49',linkReviewed:true});
 h.factories[0].onClose();
 for(let visit=0;visit<3;visit++){
  await h.view.emit('select-reply',{replyId:'navigation_main_menu'});
  await h.controller.handleForeground();
  for(let i=0;i<8;i++)await tick();
  assert.deepEqual(h.opened,['report']);
 }
 assert.equal(await h.view.emit('open-dda-report'),true);
 assert.deepEqual(h.opened,['report','report']);
});

test('the automatic DDA returns after 15h when the user goes back to the main menu',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-09T18:00:00Z')});
 const h=setup(t,{
  client:{sendText:async()=>({status:'processed',activeFlow:null,messages:[{
   role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'}],
  }]})},
  registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[{...autoRow,fields:{...autoRow.fields,VENCIMENTO:'2026-11-09'}}]})}),
 });
 await h.controller.start();
 for(let i=0;i<8;i++)await tick();
 assert.deepEqual(h.opened,['report']);
 h.factories[0].onClose();await tick();
 assert.deepEqual(h.opened,['report']);
 assert.equal(await h.view.emit('select-reply',{replyId:'navigation_main_menu'}),true);
 for(let i=0;i<8;i++)await tick();
 assert.deepEqual(h.opened,['report','report']);
});

test('the automatic DDA opens once per Brasília weekend day even after reopening the app',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-14T18:00:00Z')});
 const dom=new JSDOM('',{url:'https://example.test'});
 const storageDescriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:dom.window.localStorage});
 t.after(()=>{
  if(storageDescriptor)Object.defineProperty(globalThis,'localStorage',storageDescriptor);
  else delete globalThis.localStorage;
  dom.window.close();
 });
 const options={
  client:{sendText:async()=>({status:'processed',activeFlow:null,messages:[{
   role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'}],
  }]})},
  registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})}),
 };
 const start=async(overrides={})=>{
  const h=setup(t,{...options,...overrides});
  await h.controller.start();
  for(let i=0;i<8;i++)await tick();
  return h;
 };
 const goToMenu=async h=>{
  assert.equal(await h.view.emit('select-reply',{replyId:'navigation_main_menu'}),true);
  for(let i=0;i<8;i++)await tick();
 };

 const saturday=await start();
 assert.deepEqual(saturday.opened,['report']);
 saturday.factories[0].onClose();
 await goToMenu(saturday);
 assert.deepEqual(saturday.opened,['report']);
 saturday.controller.stop();

 t.mock.timers.setTime(Date.parse('2026-11-15T02:59:00Z'));
 const restarted=await start();
 assert.deepEqual(restarted.opened,[]);
 assert.equal(await restarted.view.emit('open-dda-report'),true);
 assert.deepEqual(restarted.opened,['report']);
 restarted.factories[0].onClose();
 await goToMenu(restarted);
 assert.deepEqual(restarted.opened,['report']);
 restarted.controller.stop();

 const otherAccount=await start({auth:{initialize:async()=>({homeAccountId:'dda-test-other',name:'Outro'})}});
 assert.deepEqual(otherAccount.opened,['report']);
 otherAccount.controller.stop();

 t.mock.timers.setTime(Date.parse('2026-11-15T03:00:00Z'));
 const sunday=await start();
 assert.deepEqual(sunday.opened,['report']);
 sunday.factories[0].onClose();
 t.mock.timers.setTime(Date.parse('2026-11-15T18:00:00Z'));
 await goToMenu(sunday);
 assert.deepEqual(sunday.opened,['report']);

 t.mock.timers.setTime(Date.parse('2026-11-16T18:00:00Z'));
 await goToMenu(sunday);
 assert.deepEqual(sunday.opened,['report','report']);
 sunday.factories.at(-1).onClose();
 await goToMenu(sunday);
 assert.deepEqual(sunday.opened,['report','report','report']);
});

test('closing the visible weekend DDA during settlement lookup still counts as its daily opening',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-15T18:00:00Z')});
 const dom=new JSDOM('<main id="app"></main>');
 let panel,finishLookup;
 const lookup=new Promise(resolve=>{finishLookup=resolve;});
 const h=setup(t,{
  client:{sendText:async()=>({status:'processed',activeFlow:null,messages:[{
   role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[{id:'group_pending',label:'PENDÊNCIAS'}],
  }]})},
  registrationGalleryDataFactory:async()=>({
   loadSnapshot:async()=>({rows:[autoRow,{id:'2',fields:{...autoRow.fields,DESCRITIVOPROVIS_x00c3_O:'56'}}]}),
   provisionLink:{loadSettledDdaIds:()=>lookup},
  }),
  ddaReportFactory:options=>{panel=createDdaReportView({...options,document:dom.window.document});return panel;},
 });
 t.after(()=>dom.window.close());
 await h.controller.start();
 for(let i=0;i<8;i++)await tick();
 assert.equal(panel.element.hidden,false);
 assert.equal(panel.element.getAttribute('aria-busy'),'true');
 panel.close();
 finishLookup(new Set());
 await tick();
 await h.view.emit('select-reply',{replyId:'navigation_main_menu'});
 for(let i=0;i<8;i++)await tick();
 assert.equal(panel.element.hidden,true);
});

test('automatic DDA waits for the real provision dismiss command and does not repeat',async t=>{
 const h=setup(t,{client:{sendText:async()=>({status:'processed',messages:[]}),getPendingProvisionSnapshot:async()=>({sourceKind:'provision-description',rows:[{id:'9',dueDate:'2020-01-01',total:10}]})},registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})})});
 await h.controller.start();await tick();assert.deepEqual(h.opened,[]);
 await h.view.emit('dismiss-pending-provisions');for(let i=0;i<8;i++)await tick();assert.deepEqual(h.opened,['report']);
 await h.view.emit('dismiss-pending-provisions');await tick();assert.deepEqual(h.opened,['report']);
});
test('automatic DDA opens without provision rows and ignores paid/future titles',async t=>{
 const h=setup(t,{registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})})});await h.controller.start();for(let i=0;i<8;i++)await tick();assert.deepEqual(h.opened,['report']);
 const paid=setup(t,{registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[{...autoRow,fields:{...autoRow.fields,SITUACAO:'Pago'}}]})})});await paid.controller.start();for(let i=0;i<8;i++)await tick();assert.deepEqual(paid.opened,[]);
});

test('an automatic DDA never interrupts a draft and opens after clearing it',async t=>{
 const h=setup(t,{registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})})});h.store.setDraft('Lançamento em edição');await h.controller.start();for(let i=0;i<8;i++)await tick();assert.deepEqual(h.opened,[]);
 await h.view.emit('draft-changed',{value:''});for(let i=0;i<8;i++)await tick();assert.deepEqual(h.opened,['report']);
});
test('a late automatic report factory is cancelled by user navigation',async t=>{
 let resolve,opens=0;const h=setup(t,{registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})}),ddaReportFactory:()=>new Promise(r=>resolve=r)});
 await h.controller.start();for(let i=0;i<8;i++)await tick();assert.equal(typeof resolve,'function');await h.view.emit('draft-changed',{value:'nova tarefa'});
 resolve({open(){opens++;},destroy(){},close(){}});for(let i=0;i<8;i++)await tick();assert.equal(opens,0);
});

test('manual DDA intent survives an automatic factory already loading',async t=>{
 let resolve;const h=setup(t,{registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})}),ddaReportFactory:()=>new Promise(r=>resolve=r)});
 await h.controller.start();for(let i=0;i<8;i++)await tick();const manual=h.view.emit('open-dda-report');resolve({open(options){h.opened.push(options.automatic?'automatic':'manual');},destroy(){},close(){}});
 assert.equal(await manual,true);assert.deepEqual(h.opened,['manual']);
});

test('manual DDA retry cannot revive intent after later navigation',async t=>{
 let resolve;const h=setup(t,{registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})}),ddaReportFactory:()=>new Promise(r=>resolve=r)});
 await h.controller.start();for(let i=0;i<8;i++)await tick();const manual=h.view.emit('open-dda-report');await h.view.emit('draft-changed',{value:'outra tarefa'});
 resolve({open(){h.opened.push('stale');},destroy(){},close(){}});assert.equal(await manual,false);assert.deepEqual(h.opened,[]);
});

test('queued DDA takes priority over other automatic notices without deleting them',async t=>{
 const h=setup(t,{client:{sendText:async()=>({status:'processed',messages:[]}),getPendingProvisionSnapshot:async()=>({sourceKind:'provision-description',rows:[{id:'9',dueDate:'2020-01-01'}]}),getPendingNotesSnapshot:async()=>({rows:[{id:'10',supplier:'Exemplo'}]})},registrationGalleryDataFactory:async()=>({loadSnapshot:async()=>({rows:[autoRow]})})});
 await h.controller.start();for(let i=0;i<8;i++)await tick();assert.equal(h.renders.at(-1).pendingNotes,null);
 await h.view.emit('dismiss-pending-provisions');for(let i=0;i<8;i++)await tick();assert.deepEqual(h.opened,['report']);assert.equal(h.renders.at(-1).pendingNotes,null);h.factories[0].onClose();assert.equal(h.renders.at(-1).pendingNotes.rows[0].id,'10');
});
