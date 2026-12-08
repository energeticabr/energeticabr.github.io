import test from 'node:test';
import assert from 'node:assert/strict';
import {createDdaAutoReminder} from '../src/chat/dda-auto-reminder.js';
import {createDdaProvisionLink} from '../src/chat/dda-provision-link.js';
const row=(id,status='Em aberto',due='2026-10-28')=>({id:String(id),fields:{SITUACAO:status,VENCIMENTO:due,VALOR:10}});
const linked=(id,status,due)=>{
 const dda=row(id,status,due);
 dda.fields.DESCRITIVOPROVIS_x00c3_O='56';
 return dda;
};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(options={}){
 let safe=true,time=Date.parse('2026-10-28T12:00:00Z'),rows=[row(1)],reads=0;const opened=[];
 const {loadSnapshot=async()=>{reads++;return {rows};},loadSettledDdaIds,...rest}=options;
 const reminder=createDdaAutoReminder({loadData:async input=>({snapshot:await loadSnapshot(input),provisionLink:{loadSettledDdaIds}}),canOpen:()=>safe,open:async opts=>{opened.push(opts);return true;},now:()=>time,...rest});
 return {reminder,opened,setSafe:v=>safe=v,setRows:v=>rows=v,advance:v=>time+=v,get reads(){return reads;}};
}
test('waits behind provisions, opens once, and repeats only after the reminder interval',async()=>{
 const h=setup();h.setSafe(false);await h.reminder.refresh();assert.equal(h.opened.length,0);
 h.setSafe(true);await h.reminder.drain();assert.equal(h.opened.length,1);assert.equal(h.opened[0].automatic,true);
 await h.reminder.drain();await h.reminder.refresh();assert.equal(h.opened.length,1);
 h.advance(30*60*1000);await h.reminder.refresh();assert.equal(h.opened.length,1);
 h.reminder.dismiss();await h.reminder.refresh();assert.equal(h.opened.length,2);
});
test('only titles due today trigger, using the Brasilia date and the original due date',async()=>{
 const prioritized=row(2,'Em aberto','2026-10-29');
 prioritized.fields.DATA_PRIOR='2026-10-28';
 for(const rows of [[row(1,'Pago')],[row(1,'Baixado')],[row(1,'Não confirmado')],[row(1,'Recusado')],
  [row(1,'Em aberto','2026-10-27')],[prioritized],[linked(1,'Pago','2026-10-29')],[row(1,'Em aberto','invalid')]]){
  const h=setup();h.setRows(rows);await h.reminder.refresh();assert.equal(h.opened.length,0);
 }
 const h=setup({now:()=>Date.parse('2026-10-29T01:00:00Z')});h.setRows([row(2,'Agendado','2026-10-28')]);await h.reminder.refresh();assert.equal(h.opened.length,1);
});

test('a bank-scheduled or open DDA due today stops reminding once its provision is paid',async()=>{
 const h=setup({loadSettledDdaIds:async rows=>{
  assert.deepEqual(rows.map(item=>item.id),['1','2']);
  return new Set(['1','2']);
 }});
 h.setRows([linked(1,'Agendado'),linked(2,'Em aberto'),row(3,'Em aberto','2026-10-29')]);
 assert.equal(await h.reminder.refresh(),false);
 h.reminder.reset();
 assert.equal(await h.reminder.refresh(),false);
 assert.equal(h.reminder.pending,false);
});

test('a pending DDA due today opens the report with the complete snapshot',async()=>{
 for(const pending of [row(2),linked(2,'Agendado'),linked(2,'Pago')]){
  const h=setup({loadSettledDdaIds:async()=>new Set(['1'])});
  h.setRows([linked(1,'Agendado'),pending,row(3,'Em aberto','2026-10-29')]);
  assert.equal(await h.reminder.refresh(),true);
  assert.deepEqual(h.opened[0].initialSnapshot.rows.map(item=>item.id),['1','2','3']);
 }
});

test('the reminder checks the linked installment due today and rechecks it before opening',async()=>{
 let paid=false;
 const {loadSettledDdaIds}=createDdaProvisionLink({repository:{
  async resolveList(_site,[name]){return {status:'resolved',id:name};},
  async getColumns(){return [{name:'DESCRITIVOPROVISAO',text:{}}];},
  async getItems(){return [
   {id:'1',fields:{DESCRITIVOPROVISAO:'56',DATAPREVISTOPGTO:'2026-10-28',DATAPGTOEFETUADO:paid?'2026-10-28':'',
    STATUS:paid?'PAGAMENTO EFETUADO':'PAGAMENTO PREVISTO'}},
   {id:'2',fields:{DESCRITIVOPROVISAO:'56',DATAPREVISTOPGTO:'2026-10-29'}},
  ];},
  async getItem(){return {id:'56',fields:{STATUS:'PAGAMENTO PREVISTO'}};},
 }});
 const h=setup({loadSettledDdaIds});
 h.setRows([linked(1,'Agendado')]);
 h.setSafe(false);
 await h.reminder.refresh();
 assert.equal(h.reminder.pending,true);
 paid=true;
 h.setSafe(true);
 assert.equal(await h.reminder.drain(),false);
 assert.equal(h.reminder.pending,false);
});

test('a paid installment or paid standalone description settles a DDA only under a valid link',async()=>{
 const paidChild={id:'1',fields:{DESCRITIVOPROVISAO:'56',DATAPREVISTOPGTO:'2026-10-28',
  DATAPGTOEFETUADO:'2026-10-28',STATUS:'PAGAMENTO EFETUADO'}};
 let children=[paidChild],parent={id:'56',fields:{}};
 const {loadSettledDdaIds}=createDdaProvisionLink({repository:{
  async resolveList(_site,[name]){return {status:'resolved',id:name};},
  async getColumns(){return [{name:'DESCRITIVOPROVISAO',text:{}}];},
  async getItems(){return children;},
  async getItem(){return parent;},
 }});
 const h=setup({loadSettledDdaIds});
 h.setRows([linked(1,'Agendado')]);
 assert.equal(await h.reminder.refresh(),false);
 parent=null;
 assert.equal(await h.reminder.refresh(),true);
 h.reminder.reset();
 children=[];
 parent={id:'56',fields:{DATAPGTOEFETUADO:'2026-10-28'}};
 assert.equal(await h.reminder.refresh(),false);
});
test('late reads after reset, failures and malformed snapshots never open',async()=>{
 let resolve;const h=setup({loadSnapshot:()=>new Promise(r=>resolve=r)});const request=h.reminder.refresh();await tick();h.reminder.reset();resolve({rows:[row(1)]});await request;assert.equal(h.opened.length,0);
 for(const loadSnapshot of [async()=>{throw Error('private');},async()=>({rows:[row(1)],hasMore:true})]){const h=setup({loadSnapshot});await h.reminder.refresh();assert.equal(h.opened.length,0);}
});
test('coalesces reads and rechecks eligibility after a deferred reminder',async()=>{
 const h=setup();h.setSafe(false);await Promise.all([h.reminder.refresh(),h.reminder.refresh()]);assert.equal(h.reads,1);
 h.setRows([row(1,'Pago')]);h.setSafe(true);await h.reminder.drain();assert.equal(h.opened.length,0);
});

test('a pending paid DDA repeats at each check from 15h Brasília, even within the morning interval',async()=>{
 const paid=row(2,'Pago');
 paid.fields.DESCRITIVOPROVIS_x00c3_O='56';
 let time=Date.parse('2026-10-28T17:59:00Z'),settled=false;
 const h=setup({
  now:()=>time,
  loadSnapshot:async()=>({rows:[paid]}),
  loadSettledDdaIds:async rows=>{assert.deepEqual(rows.map(row=>[row.id,row.provisionId,row.due]),[['2','56','2026-10-28']]);return new Set(settled?['2']:[]);},
 });
 assert.equal(await h.reminder.refresh(),true);
 h.reminder.dismiss();
 assert.equal(await h.reminder.refresh(),false);
 time+=60_000;
 assert.equal(await h.reminder.refresh(),true);
 assert.equal(await h.reminder.refresh(),false);
 h.reminder.dismiss();
 assert.equal(await h.reminder.refresh(),true);
 h.reminder.dismiss();
 settled=true;
 assert.equal(await h.reminder.refresh(),false);
 assert.equal(h.opened.length,3);
});

test('reviewed unlinked DDAs never trigger automatically, including overdue and scheduled payments',async()=>{
 for(const [status,due,lifecycle] of [
  ['Em aberto','2026-11-18',''],
  ['Em aberto','2026-11-17',''],
  ['Agendado','2026-11-18',''],
  ['Pago','2026-11-18','PAGO_AGENDADO'],
 ]){
  const unlinked=row(49,status,due);
  Object.assign(unlinked.fields,{DDA_x0020_sem_x0020_vincula_x00e:true,DDA_CICLO_AGENDAMENTO:lifecycle});
  const h=setup({now:()=>Date.parse('2026-11-18T19:18:00Z')});
  h.setRows([unlinked,row(50,'Em aberto','2026-11-19')]);
  for(let i=0;i<3;i++){
   assert.equal(await h.reminder.refresh(),false);
   assert.equal(h.reminder.pending,false);
   h.reminder.dismiss();
  }
  h.reminder.reset();
  assert.equal(await h.reminder.refresh(),false);
  assert.deepEqual(h.opened,[]);
 }
});

test('a new paid DDA still reminds until its order has a recorded payment',async()=>{
 let posted=false;
 const h=setup({now:()=>Date.parse('2026-11-27T19:00:00Z'),
  loadSettledDdaIds:async rows=>new Set(rows.filter(item=>posted&&item.orderId==='37').map(item=>item.id))});
 const paid=row(51,'Pago','2026-11-27');
 Object.assign(paid.fields,{Created:'2026-11-27T14:00:00Z',DDA_x0020_sem_x0020_vincula_x00e:true});
 h.setRows([paid]);
 assert.equal(await h.reminder.refresh(),true);
 h.reminder.dismiss();
 paid.fields.IDPEDIDO='37';
 assert.equal(await h.reminder.refresh(),true);
 h.reminder.dismiss();
 posted=true;
 assert.equal(await h.reminder.refresh(),false);
 assert.equal(h.opened.length,2);
});

test('regularizing a deferred unlinked DDA cancels its queued automatic report',async()=>{
 const h=setup({now:()=>Date.parse('2026-11-18T19:18:00Z')});
 const unlinked=row(49,'Em aberto','2026-11-18');
 h.setRows([unlinked]);h.setSafe(false);
 await h.reminder.refresh();assert.equal(h.reminder.pending,true);
 h.setRows([{...unlinked,fields:{...unlinked.fields,DDA_x0020_sem_x0020_vincula_x00e:true}}]);
 h.setSafe(true);
 assert.equal(await h.reminder.drain(),false);
 assert.equal(h.reminder.pending,false);
 assert.deepEqual(h.opened,[]);
});

test('linked and unreviewed DDAs still trigger even alongside reviewed unlinked titles',async()=>{
 const unlinked=row(49,'Em aberto','2026-11-18');
 unlinked.fields.DDA_x0020_sem_x0020_vincula_x00e=true;
 for(const fields of [{},{DESCRITIVOPROVIS_x00c3_O:'56',DDA_x0020_sem_x0020_vincula_x00e:true}]){
  const payable=row(51,'Em aberto','2026-11-18');Object.assign(payable.fields,fields);
  const h=setup({now:()=>Date.parse('2026-11-18T19:18:00Z')});h.setRows([unlinked,payable]);
  assert.equal(await h.reminder.refresh(),true);
  assert.deepEqual(h.opened[0].initialSnapshot.rows.map(row=>row.id),['49','51']);
 }
});

test('a newer visit replaces a stale settlement check without opening the old snapshot',async()=>{
 const paid=row(2,'Pago');
 paid.fields.DESCRITIVOPROVIS_x00c3_O='56';
 let interaction=0,rejectOld,oldSignal;
 const h=setup({
  interaction:()=>interaction,
  loadSnapshot:async()=>({rows:[paid]}),
  loadSettledDdaIds:async (rows,{signal})=>{
   if(interaction)return new Set(rows.map(row=>row.id));
   oldSignal=signal;
   return new Promise((_,reject)=>{rejectOld=reject;});
  },
 });
 const stale=h.reminder.refresh();await tick();
 interaction++;
 assert.equal(await h.reminder.refresh(),false);
 assert.equal(oldSignal.aborted,true);
 rejectOld(new Error('DDA_SESSION_ENDED'));
 assert.equal(await stale,false);
 assert.deepEqual(h.opened,[]);
});
