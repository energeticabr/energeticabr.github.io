import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {normalizeDdaReportRows,buildDdaReport,hasDdaMenuAlert} from '../src/chat/dda-report-model.js';
import {createDdaReportView} from '../src/ui/dda-report-view.js';
import {createRegistrationGalleryData,REGISTRATION_GALLERY_MODELS} from '../src/chat/registration-gallery-data.js';
import {captureFilteredReport,decorateReportPrint} from '../src/ui/report-print.js';
const now=()=>new Date('2026-10-28T12:00:00Z');
const row=(id,status='Em aberto',due='2026-10-29',amount=12.34)=>({id:String(id),fields:{Title:'Fornecedor '+id,SITUACAO:status,VENCIMENTO:due,VALOR:amount,DOCUMENTO:'DOC-'+id,BANCO:'Banco teste',ULTIMA_CONSULTA:'2026-10-28T10:00:00Z'}});
const settle=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
test('open default includes scheduled, overdue and distant bills, sorts dates and sums money precisely',()=>{
 const rows=normalizeDdaReportRows({rows:[row(1,'Pago'),row(2,'Em Aberto','2026-10-20',0.1),row(3,' EM ABERTO ','2027-01-01',0.2),row(4,'Agendado'),row(5,'Não confirmado'),row(6,'Baixado')]});
 const report=buildDdaReport(rows,undefined,now());
 assert.deepEqual(report.rows.map(r=>r.id),['2','4','3']);assert.equal(report.total,'12.64');assert.equal(report.overdue,1);
 assert.equal(buildDdaReport(rows,{status:''},now()).rows.length,6);
});
test('unknown status and missing amounts never become open or zero; malformed and partial snapshots reject',()=>{
 const rows=normalizeDdaReportRows({rows:[row(1,'','2026-02-30',null),row(2,'Em aberto','invalid','invalid'),row(3,'Em aberto','2026-10-28',20)]});
 const report=buildDdaReport(rows,undefined,now());assert.deepEqual(report.rows.map(r=>r.id),['3','2']);assert.equal(report.total,null);assert.equal(report.missingAmounts,1);assert.equal(report.today,1);
 for(const snapshot of [{},{rows:[],hasMore:true},{rows:[row(1),row(1)]},{rows:[{id:1}]}])assert.throws(()=>normalizeDdaReportRows(snapshot));
});
test('new DDAs stay open until payment and a completed link, without entering payable totals',()=>{
 const provision='DESCRITIVOPROVIS_x00c3_O';
 const created='2026-11-26T19:00:00Z';
 const item=(id,status,fields={},entered=created)=>{
  const result=row(id,status,'2026-12-02',100);
  Object.assign(result.fields,{Created:entered,...fields});
  return result;
 };
 const rows=normalizeDdaReportRows({rows:[
  item(1,'Pago',{},'2026-11-26T18:59:59Z'),
  item(2,'Pago',{DDA_x0020_sem_x0020_vincula_x00e:true}),
  item(3,'Pago',{IDPEDIDO:'22'}),
  item(4,'Pago',{[provision]:'45'}),
  item(5,'Pago',{[provision]:'46'}),
  item(6,'Em aberto',{IDPEDIDO:'22'}),
  item(7,'Pago',{[provision]:'46',IDPEDIDO:'22'}),
  item(8,'Baixado'),
  item(9,'Pago',{DDA_RECUSADO:true}),
  item(10,'Não confirmado',{[provision]:'46'}),
 ]});
 const result=buildDdaReport(rows,{settledDdaIds:new Set(['3','5','7','10'])},now());
 assert.deepEqual(result.rows.map(item=>item.id),['2','4','6','7','8','10']);
 assert.equal(result.total,'100.00');
 assert.equal(result.visibleOutsideStatus,5);
 assert.deepEqual(buildDdaReport(rows,{status:'Pago'},now()).rows.map(item=>item.id),['1','2','3','4','5','7']);
 assert.ok(buildDdaReport(rows,{},now()).rows.some(item=>item.id==='5'),'without proof a provision remains pending');
 assert.ok(buildDdaReport(rows,{},now()).rows.some(item=>item.id==='3'),'without proof the order posting remains pending');
 assert.equal(hasDdaMenuAlert([rows[1]],now()),true,'a paid new DDA with no link remains visible to the alert');
});

test('a paid new DDA is removed from Em aberto after the order link is confirmed',async()=>{
 const supplied=row(17,'Pago','2026-12-02',100);
 supplied.fields.Created='2026-11-26T19:04:00Z';
 const writes=[];
 let posted=false;
 const {dom,view,doc}=setup({
  loadSnapshot:async()=>({rows:[supplied]}),
  provisionLink:{
   loadOptions:async()=>[],
   loadOrderOptions:async()=>[{id:'37',supplier:'Fornecedor 17',amount:100}],
   loadSettledDdaIds:async rows=>new Set(rows.filter(item=>item.orderId==='37'&&posted).map(item=>item.id)),
   saveOrder:async request=>{writes.push(request.orderId);supplied.fields.IDPEDIDO=request.orderId;return {ddaId:'17',orderId:request.orderId};},
  },
 });
 try{
  await view.open();
  const line=()=>doc.querySelector('[data-dda-id="17"]');
  assert.match(line().querySelector('.ddr-status-cluster').textContent,/Pago.*Vinculação pendente/);
  assert.ok(!line().querySelector('[data-dda-unlinked-review]'));
  line().querySelector('[data-dda-provision-pencil]').click();await settle();
  const source=doc.querySelector('.dda-provision-source');
  source.value='order';source.dispatchEvent(new dom.window.Event('change'));await settle();
  doc.querySelector('input[value="37"]').click();
  doc.querySelector('.dda-provision-save').click();await settle();
  assert.deepEqual(writes,[]);
  doc.querySelector('[data-edit-review-submit]').click();await settle();
  assert.deepEqual(writes,['37']);
  assert.match(line().querySelector('.ddr-status-cluster').textContent,/Pago.*Lançamento pendente/);
  posted=true;
  doc.querySelector('[aria-label="Atualizar DDAs"]').click();await settle();
  assert.equal(line(),null);
  const filter=doc.querySelector('[name=status]');
  filter.value='Pago';filter.dispatchEvent(new dom.window.Event('change'));
  assert.match(line().querySelector('.ddr-link').textContent,/Pedido ID 37/);
 }finally{view.destroy();dom.window.close();}
});
test('complete authenticated DDA source requests the bank status, includes later pages and has no mutations',async()=>{
 assert.ok(REGISTRATION_GALLERY_MODELS.dda.restReadFields.includes('STATUS_DDA'));
 let calls=0;const data=createRegistrationGalleryData({kind:'dda',repository:{resolveList:async()=>({status:'resolved',id:'dda'}),getColumns:async()=>[],getItemsPage:async()=>++calls===1?{items:[row(1)],hasMore:true,nextLink:'page2'}:{items:[row(2)],hasMore:false}}});
 const report=buildDdaReport(normalizeDdaReportRows(await data.loadSnapshot()),undefined,now());assert.equal(calls,2);assert.equal(report.rows.length,2);assert.equal(report.total,'24.68');assert.equal(data.saveEditor,undefined);
});

test('DDA source rejects malformed pages before the gallery can discard invalid records',async()=>{
 for(const badPage of [{hasMore:false},{items:[row(1),{id:'bad',fields:{VALOR:200}}],hasMore:false},{items:[{id:'1'}],hasMore:false},{items:[],hasMore:true},{items:[],nextLink:'page3',hasMore:false}]){
  let page=0;const data=createRegistrationGalleryData({kind:'dda',repository:{resolveList:async()=>({status:'resolved',id:'dda'}),getColumns:async()=>[],getItemsPage:async()=>++page===1?{items:[row(2)],hasMore:true,nextLink:'page2'}:badPage}});
  await assert.rejects(data.loadSnapshot());
 }
});
function setup(data,options={}){const dom=new JSDOM('<body><main id="app"><button id="home">DDA</button></main></body>',{url:'https://example.test'});dom.window.document.querySelector('button').focus();const view=createDdaReportView({document:dom.window.document,data,now,...options});return {dom,view,doc:dom.window.document};}

test('linkage filters combine with bank and search, reflect a confirmed waiver and reset on reopen',async t=>{
 const rows=[row(1),row(2),row(3),row(4),row(5),row(6,'Pago')];
 rows[0].fields.DESCRITIVOPROVIS_x00c3_O='31';
 rows[2].fields.DDA_x0020_sem_x0020_vincula_x00e=true;
 rows[3].fields.IDPEDIDO='51';
 rows[4].fields.BANCO='Outro banco';
 Object.assign(rows[5].fields,{Created:'2026-11-27T12:00:00Z',DDA_x0020_sem_x0020_vincula_x00e:true});
 const {dom,view,doc}=setup({
  loadSnapshot:async()=>({rows}),
  unlinkedReview:{async save({row,reviewed}){
   rows[1].fields.DDA_x0020_sem_x0020_vincula_x00e=reviewed;
   return {id:row.id,reviewed};
  }},
 });
 t.after(()=>{view.destroy();dom.window.close();});
 const visible=()=>[...doc.querySelectorAll('[data-dda-id]')].map(item=>item.dataset.ddaId);
 const select=(name,value)=>{
  const control=doc.querySelector(`[name="${name}"]`);
  control.value=value;
  control.dispatchEvent(new dom.window.Event(name==='search'?'input':'change'));
 };
 await view.open();
 const linkage=doc.querySelector('[name="linkage"]');
 assert.equal(linkage.value,'');
 assert.deepEqual([...linkage.options].map(option=>option.textContent.trim()),
  ['','VINCULADOS','PENDENTE VINCULAÇÃO','SEM VINCULAÇÃO']);
 assert.deepEqual(visible(),['1','2','3','4','5','6']);
 select('linkage','linked');
 assert.deepEqual(visible(),['1']);
 select('linkage','pending');
 assert.deepEqual(visible(),['2','5','6']);
 select('bank','Banco teste');
 select('search','DOC-2');
 assert.deepEqual(visible(),['2']);
 assert.match(doc.querySelector('.ddr-metric strong').textContent,/12,34/);
 doc.querySelector('[data-dda-unlinked-review="2"]').click();
 doc.querySelector('[data-dda-unlinked-dialog] button[type="submit"]').click();
 await settle();
 assert.deepEqual(visible(),[]);
 select('linkage','regularized');
 assert.deepEqual(visible(),['2']);
 select('search','');
 assert.deepEqual(visible(),['2','3']);
 select('status','Pago');
 assert.deepEqual(visible(),[]);
 view.close();
 await view.open();
 assert.equal(linkage.value,'');
 assert.deepEqual(visible(),['1','2','3','4','5','6']);
});

test('create provision is available only for an eligible unlinked DDA and retries without closing the report',async t=>{
 const key='a'.repeat(64),requests=[];
 const rows=[row(1),row(2),row(3),row(4),row(5,'Pago'),row(6)];
 for(const item of rows)Object.assign(item.fields,{CHAVE_DDA:key});
 rows[1].fields.DESCRITIVOPROVIS_x00c3_O='31';
 rows[2].fields.IDPEDIDO='51';
 rows[3].fields.DDA_RECUSADO=true;
 rows[5].fields.DDA_x0020_sem_x0020_vincula_x00e=true;
 let finish;
 const {dom,view,doc}=setup({
  loadSnapshot:async()=>({rows}),unlinkedReview:{save:()=>assert.fail('Opening a provision must not change the DDA')},
 },{onStartProvision:request=>{requests.push(request);return new Promise(resolve=>{finish=resolve;});}});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open();
 const filter=doc.querySelector('[name="status"]');filter.value='';filter.dispatchEvent(new dom.window.Event('change'));
 const controls=()=>[...doc.querySelectorAll('[data-dda-report-create-provision]')];
 assert.deepEqual(controls().map(button=>button.dataset.ddaReportCreateProvision).sort(),['1','5','6']);
 const first=controls().find(button=>button.dataset.ddaReportCreateProvision==='1');
 assert.equal(first.previousElementSibling.textContent,'Indicar sem vinculação');
 first.click();first.click();
 assert.equal(requests.length,1);
 assert.deepEqual({...requests[0],signal:undefined},{itemId:1,key,signal:undefined});
 assert.equal(view.element.hidden,false);
 finish(false);await settle();
 assert.match(doc.querySelector('.ddr-notice').textContent,/Não foi possível abrir a provisão/);
 assert.equal(doc.activeElement,first);
 first.click();finish(true);await settle();
 assert.equal(view.element.hidden,true);
 assert.equal(requests.length,2);
});
test('the DDA report opens bank scheduling for eligible rows and tracks the result in place', async () => {
 const key = 'a'.repeat(64), barcode = '1'.repeat(44);
 const authorization = 'e'.repeat(32), nonce = 'f'.repeat(32);
 const bill = (id, fields = {}) => ({...row(id),fields:{...row(id).fields,CHAVE_DDA:key,CODIGO_BARRAS:barcode,...fields}});
 const source = [bill(1,{DESCRITIVOPROVIS_x00c3_O:'93'}),bill(2,{BLOQUEADO:true}),bill(3,{STATUS_DDA:'Agendado'}),
  bill(4,{PGTO_CONFIRMADO:true}),bill(5,{DDA_RECUSADO:true}),bill(6,{CODIGO_BARRAS:''}),
  bill(7,{DDA_CICLO_AGENDAMENTO:'AGENDADO'})];
 const calls = [];
 const {dom,view,doc} = setup({loadSnapshot:async () => ({rows:source})},{
  schedulePayment:async (action,payload,{signal}) => {
   assert.equal(signal.aborted,false);
   calls.push([action,payload]);
   if(action==='list')return {status:'available',entries:[]};
   if(action==='challenge')return {status:'challenge',authorization,nonce};
   if(action==='authenticate')return {status:'authorized',authorization};
   if(action==='quote')return {status:'quoted',beneficiary:'Fornecedor de teste',amountCents:1234,
    date:payload.date,canConfirm:true,quoteId:'b'.repeat(32)};
   return {status:action==='confirm'?'approval':'scheduled',itemId:1,key,date:'2099-01-02'};
  },
 });
 const action = () => doc.querySelector('[data-dda-schedule="1"]');
 const dialog = () => doc.querySelector('[data-dda-schedule-dialog]');
 const click = label => [...dialog().querySelectorAll('button')].find(control=>control.textContent===label).click();
 try {
  await view.open(); await settle();
  assert.deepEqual([...doc.querySelectorAll('[data-dda-schedule]')].map(btn=>btn.dataset.ddaSchedule),['1']);
  assert.equal(action().textContent,'AGENDAR');
  assert.equal(action().closest('td').classList.contains('ddr-status'),true);
  const restorePrint = await view.preparePrint();
  assert.equal(action(),null);
  restorePrint();
  action().click(); await settle();
  const input = dialog().querySelector('input[type="date"]');
  assert.equal(doc.activeElement,input);
  assert.equal(doc.querySelector('.ddr-dialog').inert,true);
  input.value='2099-01-02'; click('Conferir boleto'); await settle();
  assert.match(dialog().querySelector('.dda-payment-summary').textContent,/Fornecedor de teste[\s\S]*12,34[\s\S]*02\/01\/2099/);
  assert.deepEqual(calls,[['list',{includeCancellations:true}],['challenge',{itemId:1,key}],['authenticate',{authorization,nonce}],
   ['quote',{itemId:1,key,date:'2099-01-02',authorization}]]);
  click('Confirmar agendamento'); await settle();
  assert.match(dialog().querySelector('[role="status"]').textContent,/aguarda assinatura/);
  click('Voltar'); await settle();
  assert.equal(dialog(),null);
  assert.equal(view.element.hidden,false);
  assert.equal(action().textContent,'ACOMPANHAR');
  assert.equal(doc.activeElement,action());
  action().click(); click('Consultar situação'); await settle();
  assert.match(dialog().querySelector('.dda-payment-success[role="status"]')?.textContent||'',/Agendamento confirmado/);
  assert.deepEqual(calls.slice(-2),[['confirm',{quoteId:'b'.repeat(32)}],['status',{itemId:1,key}]]);
  click('Finalizar'); await settle();
  assert.equal(dialog(),null);
  assert.equal(action(),null);
  assert.match(doc.querySelector('[data-dda-scheduled-total] strong').textContent,/^R\$\s24,68$/);
 } finally { view.destroy(); dom.window.close(); }
});

test('a denied scheduling list keeps the DDA report readable without payment controls', async () => {
 const bill = row(1);
 Object.assign(bill.fields,{CHAVE_DDA:'a'.repeat(64),CODIGO_BARRAS:'1'.repeat(44)});
 let listReads = 0;
 const {dom,view,doc} = setup({loadSnapshot:async () => ({rows:[bill]})},{
  schedulePayment:async () => { listReads++; throw new Error('Operador sem acesso'); },
 });
 try {
  await view.open(); await settle();
  assert.equal(listReads,1);
  assert.ok(doc.querySelector('[data-dda-id="1"]'));
  assert.equal(doc.querySelector('[data-dda-schedule]'),null);
 } finally { view.destroy(); dom.window.close(); }
});
test('a report refresh gates scheduling until the list arrives and preserves a confirmed payment', async () => {
 const key = 'a'.repeat(64);
 const source = [row(1),row(2)];
 for(const bill of source)Object.assign(bill.fields,{CHAVE_DDA:key,CODIGO_BARRAS:'1'.repeat(44)});
 const order = (itemId,status) => ({status,itemId,key,date:'2099-01-02'});
 let listReads=0,finishRefresh;
 const {dom,view,doc} = setup({loadSnapshot:async () => ({rows:source})},{
  schedulePayment:async (action,payload) => {
   if(action==='status')return order(payload.itemId,'effective');
   if(++listReads===1)return {status:'available',entries:[order(1,'approval')]};
   return new Promise(resolve=>{finishRefresh=resolve;});
  },
 });
 const action = id => doc.querySelector(`[data-dda-schedule="${id}"]`);
 const status = () => doc.querySelector('[data-dda-id="1"] .ddr-status-cluster').textContent;
 const click = label => [...doc.querySelectorAll('[data-dda-schedule-dialog] button')].find(control=>control.textContent===label).click();
 try {
  await view.open(); await settle();
  assert.equal(action(1).textContent,'ACOMPANHAR');
  assert.equal(action(2).textContent,'AGENDAR');
  action(1).click(); click('Consultar situação'); await settle();
  assert.match(doc.querySelector('[data-dda-schedule-dialog] .dda-payment-success')?.textContent||'',/Pagamento confirmado/);
  click('Finalizar'); await settle();
  assert.match(status(),/PAGO POR AGENDAMENTO/);
  assert.equal(action(1),null);
  const total = [...doc.querySelectorAll('.ddr-metric')].find(metric=>metric.textContent.includes('Valor nominal total'));
  assert.match(total.textContent,/12,34/);
  doc.querySelector('[aria-label="Atualizar DDAs"]').click(); await settle();
  assert.equal(action(2),null);
  finishRefresh({status:'available',entries:[order(2,'approval')]}); await settle();
  assert.equal(action(2).textContent,'ACOMPANHAR');
  assert.equal(action(1),null);
  assert.match(status(),/PAGO POR AGENDAMENTO/);
 } finally { view.destroy(); dom.window.close(); }
});
test('a refusal takes precedence over all bank and payment states and stays out of Todas',()=>{
 const source=['Em aberto','Agendado','Pago','Baixado'].map((status,index)=>{
  const item=row(index+1,status,'2026-10-27');
  Object.assign(item.fields,{DDA_RECUSADO:true,STATUS_DDA:status});
  return item;
 });
 Object.assign(source[2].fields,{PGTO_CONFIRMADO:true,DDA_CICLO_AGENDAMENTO:'PAGO_AGENDADO'});
 const rows=normalizeDdaReportRows({rows:source});
 for(const status of ['Em aberto','Não pagos','','Pago','Agendado','Baixado']){
  assert.deepEqual(buildDdaReport(rows,{status,settledDdaIds:new Set()},now()).rows,[]);
 }
 assert.equal(hasDdaMenuAlert(rows,now()),false);
 assert.deepEqual(buildDdaReport(rows,{status:'Recusado'},now()).rows.map(item=>item.status),Array(4).fill('Recusado'));
});
test('report X cancels without saving, confirms once and honors refusal after bank refresh',async()=>{
 let saves=0;
 const item=row(1);
 Object.assign(item.fields,{CHAVE_DDA:'boleto-1',LINHA_DIGITAVEL:'00190500954014481606906809350314337370000000100'});
 const {dom,view,doc}=setup({
  loadSnapshot:async()=>({rows:[item,row(2)]}),
  rejectDda:async({row:current})=>{saves++;assert.equal(current.key,'boleto-1');item.fields.DDA_RECUSADO=true;return {id:current.id};},
 });
 try{
  await view.open();
  const selector='[data-dda-refuse="1"]',filter=doc.querySelector('[name=status]');
  const clickRefuse=()=>doc.querySelector(selector).click();
  const dialog=()=>doc.querySelector('[aria-label="Deseja recusar esse boleto?"]');
  const choose=(label)=>dialog().querySelector(`button[aria-label="${label}"]`).click();
  const changeFilter=value=>{filter.value=value;filter.dispatchEvent(new dom.window.Event('change'));};
  assert.deepEqual([...doc.querySelector(selector).parentNode.children].map(button=>button.textContent),['✓','×','▸']);
  clickRefuse();choose('Não');
  assert.equal(saves,0);assert.equal(dialog(),null);assert.ok(doc.querySelector(selector));
  clickRefuse();choose('Sim');choose('Sim');await settle();
  assert.equal(saves,1);assert.equal(dialog(),null);assert.equal(doc.querySelector('[data-dda-id="1"]'),null);
  item.fields.SITUACAO='Pago';item.fields.DDA_CICLO_AGENDAMENTO='PAGO_AGENDADO';
  doc.querySelector('[aria-label="Atualizar DDAs"]').click();await settle();
  changeFilter('');assert.equal(doc.querySelector('[data-dda-id="1"]'),null);
  const refused=[...filter.options].find(option=>option.textContent==='Recusados');
  assert.ok(refused);changeFilter(refused.value);
  assert.equal(doc.querySelector('[data-dda-id="1"] .ddr-status-cluster strong').textContent,'Recusado');
  assert.equal(doc.querySelector(selector),null);
 }finally{view.destroy();dom.window.close();}
});
test('report header places logo before printer, title on the right and filters on the next line',async()=>{
 const {dom,view:base,doc}=setup({loadSnapshot:async()=>({rows:[row(1)]})});
 const view=decorateReportPrint(base,{action:'open-dda-report',previewMedia:async()=>{}});
 await view.open();
 const toolbar=doc.querySelector('.ddr-toolbar'),header=toolbar.querySelector('.ddr-header-row'),filters=toolbar.querySelector('.ddr-filter-row');
 assert.ok(header);assert.ok(filters);assert.equal(toolbar.firstElementChild,header);assert.equal(toolbar.lastElementChild,filters);
 assert.deepEqual([...header.children].map(element=>element.className),['ddr-header-logo','report-print-actions','ddr-header-title']);
 assert.equal(header.querySelector('img').alt,'Energética Construtora');
 assert.equal(header.querySelector('h2').textContent,'RELATÓRIO DDA');
 assert.deepEqual([...filters.querySelectorAll('select,input')].map(control=>control.name),['status','bank','linkage','search']);
 assert.equal(doc.querySelector('.ddr-content .ddr-heading'),null);
 view.destroy();dom.window.close();
});
test('status clusters distinguish overdue open bills from paid bills without changing bank filters',async()=>{
 const source=[row(1,'Em aberto','2026-10-27'),row(2,'Em aberto','2026-10-28'),row(3,'Pago','2026-10-20'),row(4,'Não confirmado','2026-10-20'),row(5,'Baixado','2026-10-20')];
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:source})});await view.open();
 const cluster=id=>doc.querySelector(`[data-dda-id="${id}"] .ddr-status-cluster`);
 assert.equal(cluster(1)?.dataset.statusTone,'overdue');assert.match(cluster(1).textContent,/Em aberto/);
 assert.equal(cluster(2)?.dataset.statusTone,'open');assert.match(cluster(2).textContent,/Em aberto/);
 assert.equal(doc.querySelectorAll('tbody tr').length,2);
 const filter=doc.querySelector('[name=status]');filter.value='';filter.dispatchEvent(new dom.window.Event('change'));
 assert.equal(cluster(3)?.dataset.statusTone,'paid');assert.match(cluster(3).textContent,/Pago/);
 for(const id of [4,5])assert.equal(cluster(id)?.dataset.statusTone,'neutral');
 assert.equal(source[0].fields.SITUACAO,'Em aberto');assert.ok(cluster(1).querySelector('small'));
 view.destroy();dom.window.close();
});
test('report groups bank and boleto number and shows issue date and age inside Vencimento on screen and print',async()=>{
 const issued=row(1);issued.fields.EMISSAO='2026-10-20T00:00:00Z';
 const today=row(2);today.fields.EMISSAO='2026-10-28';
 const unknown=row(3);unknown.fields.EMISSAO='';
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:[issued,today,unknown]})});await view.open();
 assert.deepEqual([...doc.querySelectorAll('.ddr-table thead th')].map(cell=>cell.textContent),['ID','VENCIMENTO','FORNECEDOR','BANCO / BOLETO','VALOR NOMINAL','SITUAÇÃO','VINCULAÇÃO','AÇÕES']);
 const line=doc.querySelector('[data-dda-id="1"]');
 assert.equal(line.querySelector('[data-dda-bank-cluster] strong').textContent,'Banco teste');
 assert.equal(line.querySelector('[data-dda-document-cluster] strong').textContent,'DOC-1');
 assert.equal(line.querySelector('[data-dda-document-cluster]').parentElement,line.querySelector('[data-dda-bank-cluster]'));
 assert.equal(line.querySelector('.ddr-money-cluster').textContent.replace(/\s/g,' '),'R$ 12,34');
 assert.equal(line.querySelector('.ddr-supplier-cluster .ddr-supplier-name').textContent,'Fornecedor 1');
 const issuance=line.querySelector('.ddr-due > .ddr-issuance');
 assert.equal(issuance.previousElementSibling.className,'ddr-due-days');
 assert.equal(issuance.querySelector('.ddr-issued-label').textContent,'Emitido em');
 assert.equal(issuance.querySelector('.ddr-issued-cluster time').textContent,'20/10/2026');
 assert.equal(issuance.querySelector('time').dateTime,'2026-10-20');
 assert.equal(issuance.querySelector('.ddr-issued-days').textContent,'8 d');
 assert.equal(doc.querySelector('[data-dda-id="2"] .ddr-issued-days').textContent,'0 d');
 assert.equal(doc.querySelector('[data-dda-id="3"] .ddr-issued-missing').textContent,'Não informada');
 assert.equal(doc.querySelector('[data-dda-id="3"] .ddr-issued-cluster'),null);
 const restore=await view.preparePrint();
 assert.equal(doc.querySelector('[data-dda-id="1"] .ddr-due .ddr-issued-cluster time').textContent,'20/10/2026');
 restore();
 view.destroy();dom.window.close();
});
test('report shows one status cluster with scheduling date inside green and preserves paid and unknown evidence',async()=>{
 const source=[
  row(1),row(2,'Agendado'),row(3,'Em aberto','2026-10-27'),
  row(4,'Agendado'),row(5,'Não confirmado'),row(6,''),row(7,'Agendado'),
  row(8,'Não confirmado'),row(9,'Baixado'),
 ];
 Object.assign(source[0].fields,{STATUS_DDA:' AGENDADO '});
 Object.assign(source[1].fields,{STATUS_DDA:'Agendado',PGTO_CONFIRMADO:true});
 Object.assign(source[3].fields,{STATUS_DDA:'Não confirmado'});
 Object.assign(source[6].fields,{STATUS_DDA:'Em aberto'});
 for(const item of source.slice(7))Object.assign(item.fields,{STATUS_DDA:'Agendado'});
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:source})});
 try{
  await view.open();
  const filter=doc.querySelector('[name=status]');filter.value='';filter.dispatchEvent(new dom.window.Event('change'));
  const expected=[
   ['AGENDADO','scheduled'],['Pago',null],
   ['Em aberto',null],
   ['Agendado',null],
   ['Não confirmado',null],
   ['Não informado',null],
   ['Em aberto',null],
   ['Não confirmado',null],['Baixado',null],
  ];
  for(const [index,[label,state]] of expected.entries()){
   const cell=doc.querySelector(`[data-dda-id="${index+1}"] .ddr-status`);
   const badge=cell.querySelector('.ddr-schedule-cluster');
   assert.equal(cell.children.length,1);
   assert.equal(cell.querySelector('.ddr-status-cluster strong').textContent,label);
   assert.equal(badge?.dataset.scheduleState??null,state);
   assert.doesNotMatch(cell.textContent,/NÃO AGENDADO|AGENDAMENTO NÃO CONFIRMADO/);
   if(state==='scheduled')assert.equal(badge.querySelector('small').textContent,'28/10/2026, 07:00');
  }
  const restore=await view.preparePrint();
  const snapshot=captureFilteredReport(view.element,{title:'Relatório DDA'});
  const table=snapshot.pages[0].blocks.find(block=>block.type==='table');
  const statusColumn=table.rows[0].cells.findIndex(cell=>cell.runs[0].text.trim()==='SITUAÇÃO');
  const labels=table.rows.slice(1).map(row=>row.cells[statusColumn].runs[0].text.trim());
  assert.deepEqual(labels,['Em aberto',...expected.filter((_,index)=>index!==2).map(([label])=>label)]);
  restore();
 }finally{view.destroy();dom.window.close();}
});
test('report defaults open, can show all, resets on reopen and treats supplier text literally',async()=>{
 const a=row(1);a.fields.Title='<img src=x onerror=alert(1)>';
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:[a,row(2,'Pago')]})});
 await view.open();assert.equal(doc.querySelector('[name=status]').value,'Em aberto');assert.equal(doc.querySelectorAll('tbody tr').length,1);assert.match(doc.body.textContent,/<img src=x/);assert.equal(doc.querySelector('td img'),null);
 const status=doc.querySelector('[name=status]');status.value='';status.dispatchEvent(new dom.window.Event('change'));assert.equal(doc.querySelectorAll('tbody tr').length,2);
 view.close();assert.equal(doc.activeElement.id,'home');await view.open();assert.equal(status.value,'Em aberto');assert.equal(doc.querySelectorAll('tbody tr').length,1);
 view.destroy();dom.window.close();
});
test('pagination totals include all filtered rows and print expands them then restores page',async()=>{
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:Array.from({length:53},(_,i)=>row(i+1))})});await view.open();
 assert.equal(doc.querySelectorAll('tbody tr').length,50);assert.match(doc.querySelector('[data-dda-summary]').textContent,/53/);
 doc.querySelector('[data-page-next]').click();assert.equal(doc.querySelectorAll('tbody tr').length,3);
 const restore=await view.preparePrint();assert.equal(doc.querySelectorAll('tbody tr').length,53);restore();assert.equal(doc.querySelectorAll('tbody tr').length,3);
 const reset=await view.preparePrint(),snapshot=captureFilteredReport(view.element,{title:'Relatório DDA'});reset();
 assert.equal(snapshot.pages[0].blocks.find(block=>block.type==='table').rows.length,54);
 assert.ok(snapshot.filters.some(filter=>filter.label==='Situação'&&filter.value==='Em aberto'));
 assert.equal(doc.querySelectorAll('tbody tr').length,3);
 view.destroy();dom.window.close();
});

test('changing filters while printing cancels the expansion and stale restoration',async()=>{
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:Array.from({length:53},(_,i)=>row(i+1))})});await view.open();
 const restore=await view.preparePrint();assert.equal(doc.querySelectorAll('tbody tr').length,53);
 doc.querySelector('[name=status]').dispatchEvent(new dom.window.Event('change'));assert.equal(doc.querySelectorAll('tbody tr').length,50);
 doc.querySelector('[data-page-next]').click();restore();assert.equal(doc.querySelectorAll('tbody tr').length,3);
 view.destroy();dom.window.close();
});
test('left PDF is the only attachment button and late replies after close are ignored',async()=>{
 let resolve,reads=0;const opened=[];const data={loadSnapshot:async()=>({rows:[row(1)]}),listAttachments:async()=>{reads++;return [{fileName:'espelho.pdf'}];},downloadAttachment:async()=>new Blob(['%PDF'],{type:'application/pdf'})};
 const {dom,view,doc}=setup(data,{openMediaCollection:(items,{onClose})=>{opened.push(items);onClose();}});await view.open();assert.equal(reads,0);assert.equal(doc.querySelector('[data-dda-mirror]'),null);assert.doesNotMatch(doc.querySelector('.ddr-row-actions').textContent,/Espelho/);assert.equal(doc.querySelectorAll('[data-dda-pdf]').length,1);doc.querySelector('[data-dda-pdf]').click();await settle();assert.equal(opened[0][0].fileName,'espelho.pdf');assert.equal((await opened[0][0].source({})).type,'application/pdf');
 data.listAttachments=()=>new Promise(r=>resolve=r);doc.querySelector('[data-dda-pdf]').click();await settle();view.close();resolve([{fileName:'late.pdf'}]);await settle();assert.equal(opened.length,1);
 view.destroy();dom.window.close();
});
test('closed loads and failed refresh cannot show stale rows or print stale totals',async()=>{
 let resolve;const data={loadSnapshot:async()=>({rows:[row(1)]})};const {dom,view,doc}=setup(data);await view.open();
 data.loadSnapshot=async()=>{throw new Error('private detail');};doc.querySelector('[aria-label="Atualizar DDAs"]').click();await settle();assert.equal(doc.querySelectorAll('tbody tr').length,0);assert.doesNotMatch(doc.body.textContent,/private detail/);await assert.rejects(view.preparePrint());
 assert.equal(doc.querySelector('[data-dda-scheduled-total]'),null);
 assert.equal(doc.querySelector('[data-report-refresh-status]').dataset.reportRefreshStatus,'error');
 view.close();data.loadSnapshot=()=>new Promise(r=>resolve=r);const pending=view.open();await settle();view.close();resolve({rows:[row(2)]});await pending;assert.equal(doc.querySelectorAll('tbody tr').length,0);
 view.destroy();dom.window.close();
});

test('automatic and manual opening both show scheduled titles, with a separate scheduled filter',async()=>{
 const {dom,view,doc}=setup({loadSnapshot:async()=>({rows:[row(1),row(2,'Agendado'),row(3,'Pago')]})});
 await view.open({automatic:true,initialSnapshot:{rows:[row(1),row(2,'Agendado'),row(3,'Pago')]}});
 assert.equal(doc.querySelector('[name=status]').value,'Não pagos');assert.equal(doc.querySelectorAll('tbody tr').length,2);
 view.close();await view.open();
 const status=doc.querySelector('[name=status]');
 assert.equal(status.value,'Em aberto');assert.equal(doc.querySelectorAll('tbody tr').length,2);
 assert.equal(doc.querySelector('[data-dda-id="2"] .ddr-schedule-cluster strong').textContent,'AGENDADO');
 status.value='Agendado';status.dispatchEvent(new dom.window.Event('change'));
 assert.deepEqual([...doc.querySelectorAll('tbody tr')].map(row=>row.dataset.ddaId),['2']);
 view.destroy();dom.window.close();
});
