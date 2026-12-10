import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createDdaProvisionLink,rankDdaProvisionOptions,DDA_PROVISION_FIELD} from '../src/chat/dda-provision-link.js';
import {createDdaReportView} from '../src/ui/dda-report-view.js';
import {createDdaProvisionPicker} from '../src/ui/dda-provision-picker.js';
import {normalizeDdaReportRows} from '../src/chat/dda-report-model.js';
import {provisionDateKey as localProvisionDate} from '../src/chat/pending-provision-dates.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const provision=(id,supplier,amount,date)=>({id:String(id),fields:{FORNECEDOR:supplier,VALORTOTAL:amount,...(date?{DATAPGTOEFETUADO:date}:{})}});
function repository(){
 const state={items:[provision(1,'SWILE DO BRASIL S.A.','58,21'),provision(2,'OUTRO FORNECEDOR','58,21'),provision(3,'SWILE DO BRASIL S.A.','100','2026-10-28')],children:[],ddaRows:[],linked:'',writes:[]};
 const api={
  resolveList:async(_site,[name])=>({status:'resolved',id:name==='DDAS SICOOB'?'dda':name==='DESCRITIVOPROVISAO'?'provision':'children'}),
  getColumns:async(_site,list)=>list==='children'?[{name:'DESCRITIVOPROVISAO',text:{}}]:[{name:DDA_PROVISION_FIELD,readOnly:false}],
  getItems:async(_site,list)=>list==='dda'?state.ddaRows:list==='children'?state.children:state.items,
  getItem:async(_site,list,id)=>list==='provision'?state.items.find(item=>item.id===String(id)):{id:String(id),eTag:'"version-1"',fields:{[DDA_PROVISION_FIELD]:state.linked}},
  updateItem:async(_site,list,id,fields,options)=>{state.writes.push({list,id,fields,options});state.linked=fields[DDA_PROVISION_FIELD];return {id:String(id),fields:{[DDA_PROVISION_FIELD]:state.linked}};},
 };return {state,api};
}

test('switches the picker to orders, drops the provision selection and confirms the order ID',async t=>{
 const dom=new JSDOM('<body><main></main></body>'),doc=dom.window.document;
 const submissions=[];
 const picker=createDdaProvisionPicker({document:doc,host:doc.querySelector('main'),service:{
  loadOptions:async()=>[{id:'2',supplier:'FORNECEDOR DA PROVISÃO',amount:10}],
  loadOrderOptions:async()=>[{id:'2',supplier:'FORNECEDOR DO PEDIDO',amount:20,date:'2026-11-11',dueLookupIncomplete:true}],
  save:async()=>assert.fail('Pedido must use its own save'),
  saveOrder:async request=>{submissions.push(request);return {ddaId:'31',orderId:'2'};},
  prepareDueAdjustment:async()=>assert.fail('Pedido must not adjust a provision date'),
 }});
 t.after(()=>{picker.destroy();dom.window.close();});
 await picker.show({id:'31',supplier:'FORNECEDOR DO PEDIDO',amount:20,provisionId:'2'});
 const source=doc.querySelector('.dda-provision-source'),status=doc.querySelector('.dda-provision-status');
 assert.equal(source.value,'provision');
 assert.equal(source.nextElementSibling,status);
 doc.querySelector('input[value="2"]').click();
 source.value='order';
 source.dispatchEvent(new dom.window.Event('change'));
 await tick();
 assert.equal(status.hidden,true);
 assert.match(doc.querySelector('.dda-provision-feedback').textContent,/Vencimentos indisponíveis/);
 assert.equal(doc.querySelector('.dda-provision-star'),null);
 assert.match(doc.querySelector('.dda-provision-options').textContent,/FORNECEDOR DO PEDIDO.*11\/11\/2026/);
 assert.equal(doc.querySelector('input[value="2"]').checked,false);
 assert.equal(doc.querySelector('.dda-provision-save').disabled,true);
 doc.querySelector('input[value="2"]').click();
 doc.querySelector('.dda-provision-save').click();await tick();
 assert.match(doc.querySelector('[data-edit-review]').textContent,/Descritivo provisão · ID 2/);
 assert.equal(submissions.length,0);
 doc.querySelector('[data-edit-review-submit]').click();await tick();
 assert.equal(submissions[0].orderId,'2');
 assert.deepEqual(submissions[0].expectedLink,{provisionId:'2',orderId:''});
 assert.equal(picker.isOpen,false);
});

test('replaces provision and order links on the same versioned DDA without creating any payment',async()=>{
 const {state,api}=repository();
 const order={id:'2',fields:{FORNECEDOR:'FORNECEDOR DO PEDIDO'}};
 const dda={id:'31',eTag:'"version-1"',fields:{[DDA_PROVISION_FIELD]:'2',IDPEDIDO:null}};
 const resolve=api.resolveList,getItem=api.getItem;
 api.resolveList=async(site,names)=>names[0]==='NOTASPENDENTES'?{status:'resolved',id:'order'}:resolve(site,names);
 api.getItem=async(site,list,id)=>list==='dda'?dda:list==='order'?order:getItem(site,list,id);
 api.updateItem=async(_site,list,id,fields,options)=>{
  state.writes.push({list,id,fields,options});
  Object.assign(dda.fields,fields);
  return dda;
 };
 const service=createDdaProvisionLink({repository:api});
 const original={provisionId:'2',orderId:''};
 assert.deepEqual(await service.saveOrder({ddaId:'31',orderId:'2',expectedLink:original}),{ddaId:'31',orderId:'2'});
 assert.deepEqual(state.writes.map(write=>[write.list,write.id,write.fields,write.options.eTag]),[
  ['dda','31',{[DDA_PROVISION_FIELD]:null,IDPEDIDO:'2'},'"version-1"'],
 ]);
 await service.saveOrder({ddaId:'31',orderId:'2',expectedLink:original});
 assert.equal(state.writes.length,1);
 await assert.rejects(()=>service.save({ddaId:'31',provisionId:'2',expectedLink:original}),/mudou/);
 await service.save({ddaId:'31',provisionId:'2',expectedLink:{provisionId:'',orderId:'2'}});
 assert.deepEqual(state.writes[1].fields,{[DDA_PROVISION_FIELD]:'2',IDPEDIDO:null});
 dda.fields[DDA_PROVISION_FIELD]='vínculo antigo inválido';
 const normalized=normalizeDdaReportRows({rows:[dda]})[0];
 assert.equal(normalized.provisionId,'');
 await service.saveOrder({ddaId:'31',orderId:'2',expectedLink:normalized.linkSnapshot});
 assert.equal(state.writes[2].fields.IDPEDIDO,'2');
});

function dueAdjustmentFixture({lines=1,planned='2026-11-28',bankDue='2026-11-23'}={}){
 const dueField='DATAPREVISTOPGTO';
 const row=(id,eTag,fields)=>({id,eTag,fields});
 const records={
  dda:[row('43','"d1"',{VENCIMENTO:bankDue,[DDA_PROVISION_FIELD]:''})],
  provision:[row('49','"p1"',{FORNECEDOR:'SÓ ANDAIMES',VALORTOTAL:'40,00',[dueField]:planned})],
  children:Array.from({length:lines},(_,index)=>row(String(398+index),'"c1"',{
   DESCRITIVOPROVISAO:'49',VALORTOTAL:'40,00',[dueField]:planned,
   ...(index>0?{DATAPGTOEFETUADO:'2026-11-01',STATUS:'PAGAMENTO EFETUADO'}:{}),
  })),
 };
 const dateColumn={name:dueField,dateTime:{}};
 const columns={dda:[{name:DDA_PROVISION_FIELD}],provision:[dateColumn],
  children:[{name:'DESCRITIVOPROVISAO',text:{}},dateColumn]};
 const writes=[];
 const api={
  resolveList:async(_site,[name])=>({status:'resolved',id:name==='DDAS SICOOB'?'dda':name==='DESCRITIVOPROVISAO'?'provision':'children'}),
  getColumns:async(_site,list)=>columns[list],
  getItems:async(_site,list)=>structuredClone(records[list]),
  getItem:async(_site,list,id)=>structuredClone(records[list].find(item=>item.id===id)),
  async updateItem(_site,list,id,fields,{eTag}){
   const record=records[list].find(item=>item.id===id);
   assert.equal(eTag,record.eTag);
   writes.push({list,fields});
   record.eTag=`"v${writes.length}"`;
   Object.assign(record.fields,fields);
   return structuredClone(record);
  },
 };
 return {records,writes,api,dueField,service:createDdaProvisionLink({repository:api})};
}

test('asks after saving the DDA link only for a single line with a different planned date',async t=>{
 const {createDdaProvisionPicker}=await import('../src/ui/dda-provision-picker.js');
 for(const [scenario,settings,answer] of [
  ['accept',{},true],['decline',{},false],['two lines including a paid line',{lines:2},null],
  ['no lines',{lines:0},null],['same date',{planned:'2026-11-23T00:00:00Z'},null],
  ['no DDA due date',{bankDue:''},null],['no planned date',{planned:null},true],
 ]) await t.test(scenario,async t=>{
  const {records,writes,service,dueField}=dueAdjustmentFixture(settings);
  const doc=new JSDOM('<body><main></main></body>').window.document;
  const completed=[];
  const picker=createDdaProvisionPicker({document:doc,host:doc.querySelector('main'),service,onLinked:receipt=>completed.push(receipt)});
  t.after(()=>{picker.destroy();doc.defaultView.close();});
  await picker.show({id:'43',supplier:'SÓ ANDAIMES',due:records.dda[0].fields.VENCIMENTO,amount:40});
  doc.querySelector('input[value="49"]').click();
  doc.querySelector('.dda-provision-save').click();
  assert.equal(writes.length,0);
  doc.querySelector('[data-edit-review-confirm]').click();
  await tick();
  const dialog=doc.querySelector('[data-edit-review]');
  assert.deepEqual(writes,[{list:'dda',fields:{[DDA_PROVISION_FIELD]:'49'}}]);
  if(answer===null){
   assert.equal(dialog,null);
  }else{
   assert.match(dialog.textContent,/vencimento do DDA/);
   assert.match(dialog.textContent,/23\/11\/2026/);
   assert.equal(completed.length,0);
   dialog.querySelector(answer?'[data-edit-review-confirm]':'[data-edit-review-cancel]').click();
   await tick();
  }
  assert.equal(picker.isOpen,false);
  assert.equal(completed[0]?.provisionId,'49');
  if(answer){
   assert.deepEqual(writes.slice(1),['children','provision'].map(list=>({list,fields:{[dueField]:'2026-11-23T03:00:00Z'}})));
   assert.equal(localProvisionDate(records.children[0].fields[dueField]),'2026-11-23');
   assert.equal(localProvisionDate(records.provision[0].fields[dueField]),'2026-11-23');
  }else{
   assert.equal(writes.length,1);
  }
 });
});

test('rechecks the linked group before dating it and restores its line if the description write fails',async t=>{
 await t.test('a second line appears after confirmation was offered',async()=>{
  const {records,writes,service}=dueAdjustmentFixture();
  const receipt=await service.save({ddaId:'43',provisionId:'49'});
  const plan=await service.prepareDueAdjustment(receipt);
  records.children.push({id:'399',eTag:'"c2"',fields:{DESCRITIVOPROVISAO:'49'}});
  await assert.rejects(service.adjustDue(plan),/mudou/i);
  assert.equal(writes.length,1);
 });
 await t.test('description write failure leaves the confirmed link and restores the original dates',async()=>{
  const {records,writes,service,api,dueField}=dueAdjustmentFixture();
  const save=api.updateItem;
  api.updateItem=async(...args)=>{
   if(args[1]==='provision')throw Object.assign(new Error('Falha de gravação'),{status:403});
   return save(...args);
  };
  const receipt=await service.save({ddaId:'43',provisionId:'49'});
  const plan=await service.prepareDueAdjustment(receipt);
  await assert.rejects(service.adjustDue(plan),/gravação/i);
  assert.deepEqual(writes.map(({list})=>list),['dda','children','children']);
  assert.equal(records.children[0].fields[dueField],'2026-11-28');
  assert.equal(records.provision[0].fields[dueField],'2026-11-28');
  assert.equal(records.dda[0].fields[DDA_PROVISION_FIELD],'49');
 });
 await t.test('a lost description response is confirmed by rereading both dates',async()=>{
  const {writes,service,api}=dueAdjustmentFixture();
  const save=api.updateItem;
  api.updateItem=async(...args)=>{
   const saved=await save(...args);
   if(args[1]==='provision')throw new Error('Resposta perdida');
   return saved;
  };
  const receipt=await service.save({ddaId:'43',provisionId:'49'});
  const plan=await service.prepareDueAdjustment(receipt);
  await service.adjustDue(plan);
  await service.adjustDue(plan);
  assert.equal(await service.prepareDueAdjustment(receipt),null);
  assert.deepEqual(writes.map(({list})=>list),['dda','children','provision']);
 });
});
test('loads and classifies linkable descriptions while excluding unfinished fiscal proposals',async()=>{
 const {state,api}=repository(),service=createDdaProvisionLink({repository:api});
 state.items[0].fields.STATUS='PAGAMENTO PREVISTO';
 state.items.push(provision(4,'PAGO POR STATUS',200),provision(5,'PAGO POR MARCADOR',200),provision(6,'AGENDADO',200));
 state.items[3].fields.STATUS='PAGAMENTO EFETUADO';
 state.items[4].fields.PGTOAGENDADO='PAGO';
 state.items[5].fields.PGTOAGENDADO='AGENDADO';
 state.items.push(provision(7,'LEGADO COM EXECUÇÃO',200),provision(9,'AGENDAMENTO EXECUTADO',200),provision(10,'OUTRO STATUS',200));
 state.items[6].fields.DATAEXECUCAOAGENDAMENTO='2026-10-28';
 Object.assign(state.items[7].fields,{STATUS:'PAGAMENTO PREVISTO',DATAEXECUCAOAGENDAMENTO:'2026-10-28'});
 state.items[8].fields.STATUS='CANCELADO';
 state.items.push(provision(8,'PROPOSTA COM ENVIO PENDENTE','58.21'));
 state.items.at(-1).fields.STATUS='PROPOSTA FISCAL EM GRAVAÇÃO';
 const options=await service.loadOptions();
 assert.deepEqual(options.map(({id,paymentStatus})=>[id,paymentStatus]),[
  ['1','pending'],['2','pending'],['3','paid'],['4','paid'],['5','paid'],['6','pending'],['7','paid'],
 ]);
 await assert.rejects(service.save({ddaId:'31',provisionId:'8'}),/gravação/i);
 const ranked=rankDdaProvisionOptions(options,{supplier:'Swile do Brasil',amount:'58.21'});
 assert.equal(ranked[0].id,'1');assert.equal(ranked[0].recommended,true);assert.equal(ranked[1].amountMatch,true);
 assert.equal(state.writes.length,0);
});
test('filters the DDA picker by payment status and links a paid description without changing its dates',async t=>{
 const {records,writes,service}=dueAdjustmentFixture();
 records.provision.push({id:'50',eTag:'"p2"',fields:{
  FORNECEDOR:'SÓ ANDAIMES',VALORTOTAL:'100,00',STATUS:'PAGAMENTO EFETUADO',DATAPGTOEFETUADO:'2026-11-01',
 }});
 records.children.push({id:'400',eTag:'"c2"',fields:{
  DESCRITIVOPROVISAO:'50',VALORTOTAL:'40,00',DATAPREVISTOPGTO:'2026-11-23',PGTOAGENDADO:'PAGO',
 }});
 const {createDdaProvisionPicker}=await import('../src/ui/dda-provision-picker.js');
 const dom=new JSDOM('<body><main></main></body>'),doc=dom.window.document;
 const picker=createDdaProvisionPicker({document:doc,host:doc.querySelector('main'),service});
 t.after(()=>{picker.destroy();dom.window.close();});
 const row={id:'43',supplier:'SÓ ANDAIMES',amount:40,due:'2026-11-23'};
 await picker.show(row);
 const status=doc.querySelector('select[aria-label="Status do pagamento"]');
 const choices=()=>[...doc.querySelectorAll('input[type=radio]')].map(input=>input.value);
 const search=doc.querySelector('.dda-provision-search'),save=doc.querySelector('.dda-provision-save');
 assert.equal(status.selectedOptions[0].textContent,'PAGAMENTO PREVISTO');
 assert.deepEqual(choices(),['49']);
 doc.querySelector('input[value="49"]').click();
 search.value='50';search.dispatchEvent(new dom.window.Event('input'));
 assert.deepEqual(choices(),[]);
 status.value='paid';status.dispatchEvent(new dom.window.Event('change'));
 assert.equal(status.selectedOptions[0].textContent,'PAGAMENTO EFETUADO');
 assert.deepEqual(choices(),['50']);
 assert.equal(save.disabled,true);
 assert.match(doc.querySelector('.dda-provision-line-match').textContent,/Provisão #400/);
 doc.querySelector('input[value="50"]').click();
 save.click();
 doc.querySelector('[data-edit-review-confirm]').click();
 await tick();
 assert.equal(picker.isOpen,false);
 assert.deepEqual(writes,[{list:'dda',fields:{[DDA_PROVISION_FIELD]:'50'}}]);
 await picker.show(row);
 assert.equal(doc.querySelector('select').value,'pending');
 assert.deepEqual(choices(),['49']);
});
test('linking from the paid filter never asks to change dates after a concurrent payment correction',async t=>{
 const {records,writes,service}=dueAdjustmentFixture();
 records.provision[0].fields.STATUS='PAGAMENTO EFETUADO';
 const {createDdaProvisionPicker}=await import('../src/ui/dda-provision-picker.js');
 const dom=new JSDOM('<body><main></main></body>'),doc=dom.window.document;
 const picker=createDdaProvisionPicker({document:doc,host:doc.querySelector('main'),service});
 t.after(()=>{picker.destroy();dom.window.close();});
 await picker.show({id:'43',supplier:'SÓ ANDAIMES',amount:40,due:'2026-11-23'});
 const status=doc.querySelector('select');
 status.value='paid';status.dispatchEvent(new dom.window.Event('change'));
 doc.querySelector('input[value="49"]').click();
 doc.querySelector('.dda-provision-save').click();
 records.provision[0].fields.STATUS='PAGAMENTO PREVISTO';
 doc.querySelector('[data-edit-review-confirm]').click();
 await tick();
 assert.equal(picker.isOpen,false);
 assert.deepEqual(writes,[{list:'dda',fields:{[DDA_PROVISION_FIELD]:'49'}}]);
});
test('loads unpaid child amounts with quantity and freight under their actual parent and explains the match',async t=>{
 const {state,api}=repository();
 state.items=[provision(1,'CONCRETEIRA FICTÍCIA','15000'),provision(2,'CONCRETEIRA FICTÍCIA','10000')];
 const child=(id,parent,price,extra={})=>({id:String(id),fields:{DESCRITIVOPROVISAO:parent,VALORTOTAL:price,...extra}});
 state.children=[
  child(101,'1','2.750,00',{QTD:'2',FRETE:'16,67',DATAPREVISTOPGTO:'06/11/2026'}),
  child(102,'1','9483,33'),
  child(103,'2','5516,67',{DATAPGTOEFETUADO:'2026-11-05'}),
  child(104,'999','5516,67'),child(105,'2','inválido'),
  child(106,'2','5516,67',{STATUS:'PAGAMENTO EFETUADO'}),
  child(107,'2','5516,67',{PGTOAGENDADO:'PAGO'}),
 ];
 const service=createDdaProvisionLink({repository:api});
 const options=await service.loadOptions();
 const ranked=rankDdaProvisionOptions(options,{supplier:'CONCRETEIRA FICTÍCIA',amount:'5.516,67',due:'2026-11-06'});
 assert.equal(ranked[0].id,'1');assert.equal(ranked[0].amountMatch,true);
 assert.equal(ranked[0].matchedProvision.id,'101');assert.equal(ranked[0].matchedProvision.amount,5516.67);
 assert.equal(ranked[0].matchedProvision.due,'2026-11-06');
 assert.equal(options[0].provisions.find(line=>line.id==='102').due,'');
 assert.equal(ranked[1].amountMatch,false);assert.equal(state.writes.length,0);
 const dom=new JSDOM('<body><main></main></body>');
 const {createDdaProvisionPicker}=await import('../src/ui/dda-provision-picker.js');
 const picker=createDdaProvisionPicker({document:dom.window.document,host:dom.window.document.querySelector('main'),service});
 t.after(()=>{picker.destroy();dom.window.close();});
 await picker.show({id:'37',supplier:'CONCRETEIRA FICTÍCIA',amount:5516.67,due:'2026-11-06'});
 const option=dom.window.document.querySelector('.dda-provision-star').closest('label');
 assert.match(option.textContent,/Provisão #101/);assert.match(option.textContent,/5\.516,67/);
 const comparisons=node=>[...node.querySelectorAll('.report-link-comparison')].map(chip=>chip.dataset.match);
 assert.deepEqual(comparisons(option.querySelector('input + span')),['false','false']);
 assert.deepEqual(comparisons(option.querySelector('.dda-provision-line-match')),['true','true']);
 assert.equal(option.querySelector('input').checked,false);assert.equal(state.writes.length,0);
});
test('DDA picker compares the total and planned payment date of each description independently',async t=>{
 const dom=new JSDOM('<body><main></main></body>'),doc=dom.window.document;
 const {createDdaProvisionPicker}=await import('../src/ui/dda-provision-picker.js');
 const options=[
  {id:'1',supplier:'FORNECEDOR FICTÍCIO',amount:'R$ 40,00',due:'2026-11-23T00:00:00Z'},
  {id:'2',supplier:'FORNECEDOR FICTÍCIO',amount:40,due:'28/11/2026',provisions:[{id:'102',amount:40,due:'28/11/2026'}]},
  {id:'3',supplier:'FORNECEDOR FICTÍCIO',amount:40.01,due:'23/11/2026'},
  {id:'4',supplier:'FORNECEDOR FICTÍCIO',amount:39.99,due:'2026-11-18'},
  {id:'5',supplier:'FORNECEDOR FICTÍCIO',amount:null,due:'2026-02-30'},
 ];
 const picker=createDdaProvisionPicker({document:doc,host:doc.querySelector('main'),service:{loadOptions:async()=>options}});
 t.after(()=>{picker.destroy();dom.window.close();});
 await picker.show({id:'43',supplier:'FORNECEDOR FICTÍCIO',amount:'40,00',due:'2026-11-23'});
 const getOption=id=>doc.querySelector(`input[value="${id}"]`).closest('label');
 const comparison=node=>[...node.querySelectorAll('.report-link-comparison')].map(chip=>[chip.textContent,chip.dataset.match]);
 assert.deepEqual(options.map(({id})=>comparison(getOption(id).querySelector('input + span'))),[
  [['R$\u00a040,00','true'],['23/11/2026','true']],
  [['R$\u00a040,00','true'],['28/11/2026','false']],
  [['R$\u00a040,01','false'],['23/11/2026','true']],
  [['R$\u00a039,99','false'],['18/11/2026','false']],
  [['Valor não informado','false'],['Sem data prevista','false']],
 ]);
 assert.deepEqual(comparison(getOption('2').querySelector('.dda-provision-line-match')),[['R$\u00a040,00','true'],['28/11/2026','false']]);
});
test('resolves a child due-date internal name from SharePoint metadata',async()=>{
 const {state,api}=repository(),columns=api.getColumns;
 api.getColumns=async(site,list,...rest)=>list==='children'?[{name:'DESCRITIVOPROVISAO',text:{}},{name:'internal_due',displayName:'DATA PREVISTO PGTO'}]:columns(site,list,...rest);
 state.children=[{id:'101',fields:{DESCRITIVOPROVISAO:'1',VALORTOTAL:'58,21',internal_due:'2026-11-06'}}];
 const options=await createDdaProvisionLink({repository:api}).loadOptions();
 assert.equal(options[0].provisions[0].due,'2026-11-06');
});
test('uses the due date of an amount-matching child and retains exact parent total matching',()=>{
 const options=[
  {id:'1',supplier:'CONCRETEIRA',amount:15000,due:'2026-11-06',provisions:[{id:'101',amount:5516.67,due:'2026-12-06'}]},
  {id:'2',supplier:'CONCRETEIRA',amount:20000,due:'2026-12-06',provisions:[{id:'201',amount:5516.67,due:'2026-11-06'},{id:'202',amount:50,due:'2026-11-06'}]},
 ];
 const ranked=rankDdaProvisionOptions(options,{supplier:'CONCRETEIRA',amount:5516.67,due:'2026-11-06'});
 assert.equal(ranked[0].id,'2');assert.equal(ranked[0].matchedProvision.id,'201');
 assert.deepEqual(ranked.map(item=>item.recommended),[true,false]);
 assert.equal(rankDdaProvisionOptions([...options,{id:'3',supplier:'CONCRETEIRA',amount:5516.67,due:'2026-11-06'}],{supplier:'CONCRETEIRA',amount:5516.67,due:'2026-11-06'}).find(item=>item.id==='3').amountMatch,true);
 assert.equal(rankDdaProvisionOptions(options,{supplier:'OUTRO',amount:'inválido'})[0].recommended,false);
});
test('does not silently rank incomplete child reads or invalid parent-link metadata',async()=>{
 const {api}=repository(),read=api.getItems;
 api.getItems=async(site,list,...rest)=>list==='children'?null:read(site,list,...rest);
 await assert.rejects(createDdaProvisionLink({repository:api}).loadOptions(),/incompleta/);
 api.getItems=read;api.getColumns=async(_site,list)=>list==='children'?[]:[{name:DDA_PROVISION_FIELD}];
 await assert.rejects(createDdaProvisionLink({repository:api}).loadOptions(),/metadados/);
});
test('same supplier and total recommend only the closest due date',()=>{
 const options=[
  {id:'47',supplier:'SWILE',amount:'1350',due:'2026-11-04'},
  {id:'46',supplier:'SWILE',amount:'1350',due:'2026-10-28'},
  {id:'48',supplier:'SWILE',amount:'1350',due:'2026-11-11'},
 ];
 const ranked=rankDdaProvisionOptions(options,{supplier:'SWILE DO BRASIL S.A.',amount:'1350',due:'2026-10-28'});
 assert.deepEqual(ranked.map(item=>item.id),['46','47','48']);
 assert.deepEqual(ranked.map(item=>item.recommended),[true,false,false]);
 assert.equal(rankDdaProvisionOptions([{id:'1',supplier:'OUTRO',amount:'99',due:'2026-10-28'}],{supplier:'SWILE',amount:'1350',due:'2026-10-28'})[0].recommended,false);
});
test('without an amount match promotes abbreviated and similarly written supplier names above unrelated descriptions',()=>{
 const ranked=rankDdaProvisionOptions([
  {id:'1',supplier:'LOCAMÁQUINAS LTDA',amount:200},
  {id:'2',supplier:'CONCRETIZAR',amount:9000},
  {id:'3',supplier:'CONCRETIZAR CONCRETOS',amount:8000},
  {id:'4',supplier:'OUTRA COMERCIAL LTDA',amount:100},
 ],{supplier:'CONCRETIZAR CONCRETOS COMERCIAL LTDA',amount:5516.67});
 assert.deepEqual(ranked.map(item=>item.id),['3','2','1','4']);
 assert.deepEqual(ranked.map(item=>item.matchReason),['supplier','supplier','','']);
 assert.deepEqual(ranked.map(item=>item.recommended),[true,false,false,false]);
 assert.equal(ranked.some(item=>item.amountMatch),false);
 const joined=rankDdaProvisionOptions([{id:'1',supplier:'ARCELOR MITTAL',amount:12}],{supplier:'ARCELORMITTAL BRASIL S.A.',amount:50});
 assert.equal(joined[0].supplierMatch,true);assert.equal(joined[0].matchReason,'supplier');
 for(const supplier of ['', 'COMERCIO LTDA', 'Fornecedor não informado']){
  assert.equal(rankDdaProvisionOptions([{id:'1',supplier:'OUTRO COMERCIO LTDA',amount:20}],{supplier,amount:50})[0].recommended,false);
 }
 assert.equal(rankDdaProvisionOptions([{id:'1',supplier:'BETA COMERCIAL LTDA',amount:20}],{supplier:'ALFA COMERCIAL LTDA',amount:50})[0].recommended,false);
});
test('exact amounts remain above name-only matches and suppress the name fallback reason',()=>{
 const ranked=rankDdaProvisionOptions([
  {id:'1',supplier:'CONCRETIZAR',amount:9000},
  {id:'2',supplier:'OUTRO',amount:5516.67},
  {id:'3',supplier:'TERCEIRO',amount:15000,provisions:[{id:'101',amount:5516.67}]},
 ],{supplier:'CONCRETIZAR',amount:5516.67});
 assert.deepEqual(ranked.map(item=>item.id),['2','3','1']);
 assert.deepEqual(ranked.map(item=>item.matchReason),['amount','amount','']);
 assert.equal(ranked[0].recommended,true);
});
test('name fallback keeps short brand names',()=>{
 for(const supplier of ['3M','HP','X']){
  const ranked=rankDdaProvisionOptions([{id:'1',supplier:`${supplier} LTDA`,amount:20}],{supplier,amount:50});
  assert.equal(ranked[0].supplierMatch,true,supplier);assert.equal(ranked[0].matchReason,'supplier');
 }
});
test('name fallback rejects overlap only in generic sector words',()=>{
 for(const sector of ['ENGENHARIA','CONCRETOS','CONSTRUCOES']){
  const ranked=rankDdaProvisionOptions([{id:'1',supplier:`BETA ${sector} SERVICOS LTDA`,amount:20}],{supplier:`ALFA ${sector} LTDA`,amount:50});
  assert.equal(ranked[0].recommended,false,sector);assert.equal(ranked[0].matchReason,'');
 }
});
test('name fallback explains the suggestion and keeps manual selection and saving',async t=>{
 const dom=new JSDOM('<body><main></main></body>');
 const {createDdaProvisionPicker}=await import('../src/ui/dda-provision-picker.js');
 let writes=0;
 const picker=createDdaProvisionPicker({document:dom.window.document,host:dom.window.document.querySelector('main'),service:{loadOptions:async()=>[
  {id:'1',supplier:'OUTRO',label:'#1 · OUTRO',amount:100},
  {id:'2',supplier:'CONCRETIZAR',label:'#2 · CONCRETIZAR',amount:9000},
 ],save:async()=>{writes++;}}});
 t.after(()=>{picker.destroy();dom.window.close();});
 await picker.show({id:'37',supplier:'CONCRETIZAR CONCRETOS COMERCIAL LTDA',amount:5516.67});
 const option=dom.window.document.querySelector('.dda-provision-option');
 assert.equal(option.querySelector('input').value,'2');
 assert.match(option.textContent,/Nome do fornecedor semelhante ao DDA/);
 assert.equal(option.querySelector('input').checked,false);
 assert.equal(dom.window.document.querySelector('.dda-provision-save').disabled,true);
 assert.equal(writes,0);
});
test('saves only the provision ID with a version check and confirms SharePoint readback',async()=>{
 const {state,api}=repository(),service=createDdaProvisionLink({repository:api});
 const result=await service.save({ddaId:'31',provisionId:'2'});
 assert.deepEqual(result,{ddaId:'31',provisionId:'2'});
 assert.deepEqual(state.writes,[{list:'dda',id:'31',fields:{[DDA_PROVISION_FIELD]:'2'},options:{eTag:'"version-1"',signal:undefined}}]);
 await service.save({ddaId:'31',provisionId:'2'});assert.equal(state.writes.length,1);
});
test('unlinking clears only the provision field and a retry does not write again',async()=>{
 const {api,state}=repository();
 const dda={id:'31',eTag:'"version-1"',fields:{[DDA_PROVISION_FIELD]:'2',IDPEDIDO:'46',SITUACAO:'Em aberto'}};
 api.getItem=async()=>structuredClone(dda);
 api.updateItem=async(_site,list,id,fields,options)=>{
  state.writes.push({list,id,fields,options});
  Object.assign(dda.fields,fields);
  return structuredClone(dda);
 };
 const service=createDdaProvisionLink({repository:api});
 const request={ddaId:'31',expectedLink:{provisionId:'2',orderId:'46'}};
 assert.deepEqual(await service.removeProvision(request),{ddaId:'31',provisionId:''});
 assert.deepEqual(dda.fields,{[DDA_PROVISION_FIELD]:null,IDPEDIDO:'46',SITUACAO:'Em aberto'});
 assert.deepEqual(await service.removeProvision(request),{ddaId:'31',provisionId:''});
 assert.deepEqual(state.writes.map(({list,id,fields,options})=>[list,id,fields,options.eTag]),[
  ['dda','31',{[DDA_PROVISION_FIELD]:null},'"version-1"'],
 ]);
});

test('unlinking refuses a different live provision and reports an unconfirmed write',async()=>{
 const {api,state}=repository();
 state.linked='2';
 const service=createDdaProvisionLink({repository:api});
 await assert.rejects(()=>service.removeProvision({ddaId:'31',expectedLink:{provisionId:'1',orderId:''}}),/mudou/);
 assert.equal(state.writes.length,0);
 api.updateItem=async()=>({id:'31',fields:{}});
 await assert.rejects(()=>service.removeProvision({ddaId:'31',expectedLink:{provisionId:'2',orderId:''}}),/não foi confirmada/);
});

test('the DDA trash confirms the indicated provision, clears its badge and returns focus to the pencil',async t=>{
 const dom=new JSDOM('<body><main id="app"></main></body>'),doc=dom.window.document,{state,api}=repository();
 state.linked='2';
 const service=createDdaProvisionLink({repository:api}),changes=[];
 const row=(id,fields)=>({id,fields:{FORNECEDOR:'FORNECEDOR FICTÍCIO',SITUACAO:'Em aberto',...fields}});
 const view=createDdaReportView({document:doc,data:{loadSnapshot:async()=>({rows:[
  row('31',{[DDA_PROVISION_FIELD]:state.linked}),row('32',{IDPEDIDO:'46'}),row('33',{}),
 ]}),provisionLink:service},onRowsChange:(_rows,change)=>{if(change)changes.push(change);}});
 t.after(()=>{view.destroy();dom.window.close();});await view.open();
 const pencil=()=>doc.querySelector('[data-dda-provision-pencil="31"]');
 const trash=()=>doc.querySelector('[data-dda-provision-unlink="31"]');
 assert.ok(trash(),'a linked provision must offer removal');
 assert.equal(pencil().nextElementSibling,trash());
 assert.equal(doc.querySelectorAll('[data-dda-provision-unlink]').length,1);
 const dialog=()=>doc.querySelector('[data-dda-provision-unlink-dialog]');
 trash().click();
 assert.match(dialog().querySelector('h2').textContent,/retirar o vínculo com a provisão de pagamento ID 2/i);
 assert.deepEqual([...dialog().querySelectorAll('button')].map(button=>button.textContent),['Não','Sim']);
 assert.equal(state.writes.length,0);
 dialog().querySelector('button[type="button"]').click();
 assert.equal(dialog(),null);
 assert.equal(state.writes.length,0);
 assert.equal(doc.activeElement,trash());
 trash().click();
 const confirm=dialog().querySelector('button[type="submit"]');
 confirm.click();confirm.click();await tick();
 assert.equal(state.writes.length,1);
 assert.equal(state.linked,null);
 assert.equal(dialog(),null);
 assert.equal(trash(),null);
 assert.equal(doc.querySelector('[data-dda-id="31"] .ddr-link-cluster').textContent,'N/A');
 assert.equal(pencil().dataset.linkState,'missing');
 assert.equal(doc.activeElement,pencil());
 assert.deepEqual(changes,[{id:'31',provisionId:'',orderId:'',linkSnapshot:{provisionId:'',orderId:''}}]);
});

test('report pencil opens picker above report, stars likely option, links selected ID and keeps report open',async t=>{
 const dom=new JSDOM('<body><main id="app"></main></body>'),doc=dom.window.document,{state,api}=repository();
 const service=createDdaProvisionLink({repository:api});
 const row={id:'31',fields:{Title:'SWILE DO BRASIL S.A.',SITUACAO:'Em aberto',VALOR:'58.21',VENCIMENTO:'2026-10-29'}};
 const view=createDdaReportView({document:doc,data:{loadSnapshot:async()=>({rows:[row]}),provisionLink:service},now:()=>new Date('2026-10-29T12:00:00Z')});
 t.after(()=>{view.destroy();dom.window.close();});await view.open();
 assert.deepEqual([...doc.querySelectorAll('.ddr-table thead th')].map(cell=>cell.textContent).slice(-3),['SITUAÇÃO','VINCULAÇÃO','AÇÕES']);
 assert.equal(doc.querySelector('[data-dda-id="31"] .ddr-link-cluster').textContent,'N/A');
 assert.equal(doc.querySelector('[data-dda-id="31"] .ddr-link-cluster').dataset.linkState,'missing');
 assert.equal(doc.querySelector('.ddr-link [data-dda-provision-pencil="31"]')?.dataset.linkState,'missing');
 assert.equal(doc.querySelector('.ddr-row-actions [data-dda-provision-pencil]'),null);
 doc.querySelector('[data-dda-provision-pencil="31"]').click();await tick();await tick();
 assert.match(doc.querySelector('.dda-provision-dialog').textContent,/A qual DESCRITIVO PROVISÃO DESEJA VINCULAR/);
 assert.match(doc.querySelector('.dda-provision-star').textContent,/MAIS PROVÁVEL/);
 assert.equal(state.writes.length,0);
 doc.querySelector('input[value="1"]').click();
 const search=doc.querySelector('.dda-provision-search');search.value='SWILE';search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 assert.ok(doc.querySelector('input[value="1"]').closest('[data-edit-changed]'),'search preserves selected link highlight');
 search.value='OUTRO';search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 search.value='';search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
 assert.ok(doc.querySelector('input[value="1"]').closest('[data-edit-changed]'),'clearing search restores highlighted selection');
 doc.querySelector('.dda-provision-save').click();await tick();await tick();
 assert.equal(state.writes.length,0,'the first submit only reviews the link');
 assert.ok(doc.querySelector('[data-edit-review]'));
 assert.match(doc.querySelector('[data-edit-review]').textContent,/Descritivo provisão/);
 doc.querySelector('[data-edit-review-cancel]').click();await tick();
 assert.equal(doc.querySelector('input[value="1"]').checked,true);
 assert.equal(state.writes.length,0);
 doc.querySelector('.dda-provision-save').click();await tick();
 doc.querySelector('[data-edit-review-submit]').click();await tick();await tick();
 assert.equal(state.linked,'1');assert.equal(view.element.hidden,false);assert.equal(doc.querySelector('[data-dda-id="31"] .ddr-link-cluster').textContent,'ID 1');
 assert.equal(doc.querySelector('[data-dda-id="31"] .ddr-link-cluster').dataset.linkState,'linked');
 assert.equal(doc.querySelector('.ddr-link [data-dda-provision-pencil="31"]')?.dataset.linkState,'linked');
});
test('saved and invalid provision identifiers render in their own column after reopening',async t=>{
 const dom=new JSDOM('<body><main id="app"></main></body>'),doc=dom.window.document;
 const row=(id,link)=>({id:String(id),fields:{Title:'FORNECEDOR FICTÍCIO',SITUACAO:'Em aberto',VALOR:10,VENCIMENTO:'2026-10-29',DESCRITIVOPROVIS_x00c3_O:link}});
 const paid=row(3,'');
 Object.assign(paid.fields,{IDPEDIDO:'46',SITUACAO:'Agendado',DDA_CICLO_AGENDAMENTO:'PAGO_AGENDADO'});
 const conflict={id:'4',fields:{...paid.fields,[DDA_PROVISION_FIELD]:'22'}};
 const view=createDdaReportView({document:doc,data:{
  loadSnapshot:async()=>({rows:[row(1,'46'),row(2,'inválido'),paid,conflict]}),
  provisionLink:{loadSettledDdaIds:async()=>new Set()},loadItem:async()=>conflict,
 },onStartSettlement:()=>assert.fail('a DDA with two links must not start a provision settlement')});
 t.after(()=>{view.destroy();dom.window.close();});await view.open();
 assert.equal(doc.querySelector('[data-dda-id="1"] .ddr-link-cluster').textContent,'ID 46');
 assert.equal(doc.querySelector('[data-dda-id="2"] .ddr-link-cluster').textContent,'N/A');
 assert.equal(doc.querySelector('[data-dda-id="3"]'),null,'a paid order link has no pending provision settlement');
 assert.equal(doc.querySelector('[data-dda-id="4"] .ddr-link-cluster').textContent,'Descritivo ID 22 · Pedido ID 46');
 assert.equal(doc.querySelector('[data-dda-provision-check="4"]').disabled,true);
 assert.equal(doc.querySelector('[data-dda-settle-provision="4"]'),null);
 const filter=doc.querySelector('select[aria-label="Situação"]');
 filter.value='Pago';filter.dispatchEvent(new dom.window.Event('change'));
 assert.equal(doc.querySelector('[data-dda-id="3"] .ddr-link-cluster').textContent,'Pedido ID 46');
});

test('a link on a DDA outside the report requires Yes and No only closes the duplicate confirmation',async t=>{
 const dom=new JSDOM('<body><main id="app"></main></body>'),doc=dom.window.document,{state,api}=repository();
 const service=createDdaProvisionLink({repository:api});
 const row={id:'31',fields:{Title:'FORNECEDOR FICTÍCIO',SITUACAO:'Em aberto',VALOR:58.21}};
 const view=createDdaReportView({document:doc,data:{loadSnapshot:async()=>({rows:[row]}),provisionLink:service}});
 t.after(()=>{view.destroy();dom.window.close();});await view.open();
 doc.querySelector('[data-dda-provision-pencil="31"]').click();await tick();
 state.ddaRows=[{id:'77',fields:{[DDA_PROVISION_FIELD]:'1'}}];
 doc.querySelector('input[value="1"]').click();
 async function submit(){
  doc.querySelector('.dda-provision-save').click();await tick();
  doc.querySelector('[data-edit-review-submit]').click();await tick();
  const popup=doc.querySelector('[data-edit-review]');
  assert.match(popup?.textContent??'',/Tem certeza que deseja atribuir dois DDAS ao mesmo descritivo provisão\?/);
  assert.equal(state.writes.length,0);
  return popup;
 }
 let popup=await submit();
 const no=popup.querySelector('[data-edit-review-cancel]');
 assert.equal(no.textContent,'Não');no.click();await tick();
 assert.equal(doc.querySelector('[data-edit-review]'),null);
 assert.equal(doc.querySelector('input[value="1"]').checked,true);
 assert.equal(doc.querySelector('.dda-provision-save').disabled,false);
 assert.equal(state.writes.length,0);
 popup=await submit();
 const yes=popup.querySelector('[data-edit-review-submit]');
 assert.equal(yes.textContent,'Sim');yes.click();yes.click();await tick();
 assert.equal(state.writes.length,1);
 assert.equal(state.writes[0].id,'31');
 assert.deepEqual(state.writes[0].fields,{[DDA_PROVISION_FIELD]:'1'});
 assert.equal(doc.querySelector('.ddr-link-cluster').textContent,'ID 1');
});

test('an unchanged link is idempotent even when another DDA uses that provision',async()=>{
 const {state,api}=repository(),service=createDdaProvisionLink({repository:api});
 state.linked='2';state.ddaRows=[{id:'77',fields:{[DDA_PROVISION_FIELD]:'2'}}];
 assert.deepEqual(await service.save({ddaId:'31',provisionId:'2'}),{ddaId:'31',provisionId:'2'});
 assert.equal(state.writes.length,0);
});

test('revalida a vinculação quando a sincronização muda somente a versão do DDA',async()=>{
 const {state,api}=repository(),getItem=api.getItem,update=api.updateItem;
 let version='"v1"';
 api.getItem=async(site,list,...args)=>{
  const item=await getItem(site,list,...args);
  return list==='dda'?{...item,eTag:version}:item;
 };
 const attempted=[];
 api.updateItem=async(site,list,id,fields,options)=>{
  attempted.push(options.eTag);
  if(options.eTag==='"v1"'){
   version='"v2"';
   throw Object.assign(new Error('Atualização concorrente'),{status:412});
  }
  return update(site,list,id,fields,options);
 };
 const service=createDdaProvisionLink({repository:api});
 const request={ddaId:'31',provisionId:'2',expectedLink:{provisionId:'',orderId:''}};
 assert.deepEqual(await service.save(request),{ddaId:'31',provisionId:'2'});
 assert.deepEqual(attempted,['"v1"','"v2"']);
 assert.equal(state.writes.length,1);
});

test('informa o vínculo concorrente e preserva a troca de outro operador',async()=>{
 const {state,api}=repository(),getItem=api.getItem;
 api.getItem=async(site,list,...args)=>{
  const item=await getItem(site,list,...args);
  return list==='dda'&&state.linked?{...item,eTag:'"v2"'}:item;
 };
 let writes=0;
 api.updateItem=async()=>{
  writes++;
  state.linked='3';
  throw Object.assign(new Error('Atualização concorrente'),{status:412});
 };
 const service=createDdaProvisionLink({repository:api});
 await assert.rejects(service.save({ddaId:'31',provisionId:'2',expectedLink:{provisionId:'',orderId:''}}),
  error=>error.linkSnapshot?.provisionId==='3');
 assert.equal(writes,1);
 assert.equal(state.linked,'3');
});

test('confirma por releitura um vínculo gravado antes de perder a resposta do SharePoint',async()=>{
 const {state,api}=repository(),update=api.updateItem;
 api.updateItem=async(...args)=>{
  await update(...args);
  throw new TypeError('Failed to fetch');
 };
 const service=createDdaProvisionLink({repository:api});
 assert.deepEqual(await service.save({ddaId:'31',provisionId:'2'}),{ddaId:'31',provisionId:'2'});
 assert.equal(state.writes.length,1);
});

test('preserva a confirmação de provisão compartilhada se mudar apenas a versão do DDA',async()=>{
 const {state,api}=repository(),getItem=api.getItem;
 let version='"v1"';
 api.getItem=async(site,list,...args)=>{
  const item=await getItem(site,list,...args);
  return list==='dda'?{...item,eTag:version}:item;
 };
 state.ddaRows=[{id:'77',fields:{[DDA_PROVISION_FIELD]:'2'}}];
 const service=createDdaProvisionLink({repository:api});
 const request={ddaId:'31',provisionId:'2',expectedLink:{provisionId:'',orderId:''}};
 const confirmation=await service.save(request);
 assert.equal(confirmation.requiresSharedConfirmation,true);
 version='"v2"';
 assert.deepEqual(await service.save({...request,sharedLinkETag:confirmation.eTag}),{ddaId:'31',provisionId:'2'});
 assert.equal(state.writes[0].options.eTag,'"v2"');
});

test('confirming the shared link cannot overwrite an edit made while the popup was open',async()=>{
 const {state,api}=repository(),getItem=api.getItem;
 let changed=false;
 api.getItem=async(site,list,id,...rest)=>{
  const item=await getItem(site,list,id,...rest);
  return list==='dda'&&changed?{...item,eTag:'version-2',fields:{[DDA_PROVISION_FIELD]:'3'}}:item;
 };
 state.ddaRows=[{id:'77',fields:{[DDA_PROVISION_FIELD]:2}}];
 const service=createDdaProvisionLink({repository:api});
 const proposed=await service.save({ddaId:'31',provisionId:'2'});
 assert.equal(proposed.requiresSharedConfirmation,true);
 changed=true;
 await assert.rejects(service.save({ddaId:'31',provisionId:'2',sharedLinkETag:proposed.eTag}),/alterado durante a confirmação/);
 assert.equal(state.writes.length,0);
});
for(const [previousLink,reviewLabel] of [['69',/Descritivo provisão · ID 69/],['legado',/Descritivo provisão · legado/]]){
 test(`shows the current DDA link (${previousLink}) for a new confirmation when the report snapshot is stale`,async t=>{
  const {state,api}=repository();
  const dda={id:'31',eTag:'"v4"',fields:{[DDA_PROVISION_FIELD]:previousLink,IDPEDIDO:null}};
  const resolve=api.resolveList,getItem=api.getItem;
  api.resolveList=async(site,names)=>names[0]==='NOTASPENDENTES'?{status:'resolved',id:'order'}:resolve(site,names);
  api.getItem=async(site,list,id)=>list==='dda'?dda:list==='order'?{id,fields:{FORNECEDOR:'PEDIDO'}}:getItem(site,list,id);
  api.updateItem=async(_site,list,id,fields,{eTag})=>{
   state.writes.push({list,id,fields,eTag});
   Object.assign(dda.fields,fields);
   return dda;
  };
  const service=createDdaProvisionLink({repository:api,loadOrderOptions:async()=>[{id:'609',supplier:'PEDIDO',amount:300}]});
  const dom=new JSDOM('<body><main></main></body>'),doc=dom.window.document;
  const completed=[];
  const picker=createDdaProvisionPicker({document:doc,host:doc.querySelector('main'),service,onLinked:value=>completed.push(value)});
  t.after(()=>{picker.destroy();dom.window.close();});
  await picker.show({id:'31',supplier:'FORNECEDOR',amount:300,linkSnapshot:{provisionId:'',orderId:''}});
  const source=doc.querySelector('.dda-provision-source'),submit=doc.querySelector('.dda-provision-save');
  source.value='order';
  source.dispatchEvent(new dom.window.Event('change'));
  await tick();
  doc.querySelector('input[value="609"]').click();
  submit.click();await tick();
  doc.querySelector('[data-edit-review-submit]').click();await tick();
  assert.equal(state.writes.length,0);
  assert.match(doc.querySelector('.dda-provision-feedback').textContent,/vínculo do DDA mudou/i);
  assert.equal(doc.querySelector('input[value="609"]').checked,true);
  submit.click();await tick();
  assert.match(doc.querySelector('[data-edit-review]').textContent,reviewLabel);
  assert.equal(state.writes.length,0);
  doc.querySelector('[data-edit-review-submit]').click();await tick();
  assert.deepEqual(state.writes,[{list:'dda',id:'31',fields:{[DDA_PROVISION_FIELD]:null,IDPEDIDO:'609'},eTag:'"v4"'}]);
  assert.deepEqual(completed,[{ddaId:'31',orderId:'609'}]);
  assert.equal(picker.isOpen,false);
 });
}
