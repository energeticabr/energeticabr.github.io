import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {normalizeDdaReportRows,buildDdaReport,forecastDdaBalance} from '../src/chat/dda-report-model.js';
import {createDdaReportView} from '../src/ui/dda-report-view.js';
import {captureFilteredReport} from '../src/ui/report-print.js';

const now=()=>new Date('2026-11-06T01:30:00Z'); // Still November 5 in Sao Paulo.
const row=(id,due,amount,status='Em aberto',bank='Banco A')=>({id:String(id),fields:{Title:'Fornecedor exemplo '+id,VENCIMENTO:due,VALOR:amount,SITUACAO:status,BANCO:bank}});
const source=[row(1,'2026-11-04',900),row(2,'2026-11-05',0.1),row(3,'2026-11-05',0.2),row(4,'2026-11-06',10),row(5,'2026-11-12',20),row(6,'2026-11-13',800),row(7,null,700),row(8,'2026-11-05',100,'Pago'),row(9,'2026-11-08',40,'Agendado','Banco B')];
const report=(rows,filters)=>buildDdaReport(normalizeDdaReportRows({rows}),filters,now());

test('summary partitions the nominal total and counts in the requested screen order', async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const due='2026-11-08';
 const rows=[row(1,due,29044.28,'Agendado'),row(2,due,2897.68),row(3,due,23674.07),row(4,due,50,'Pago')];
 rows[2].fields.STATUS_DDA='Não confirmado';
 const view=createDdaReportView({document:doc,now,data:{loadSnapshot:async()=>({rows})},loadBalance:async()=>null});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open();
 const cards=()=>[...doc.querySelector('[data-dda-summary]').children];
 assert.deepEqual(cards().map(card=>card.querySelector('span').textContent),[
  'Valor nominal total','Saldo em conta corrente (Sicoob)','Boletos com pagamento agendado',
  'Boletos não agendados','DDAs agendados / não agendados','Saldo insuficiente em',
  'DDA vencendo hoje / valor','DDA vencendo em 7 dias / valor','Última atualização','RESULTADO INDISPONÍVEL',
 ]);
 const amounts=()=>[0,2,3,4].map(index=>cards()[index].querySelector('strong').textContent.replace(/\s/g,' '));
 assert.deepEqual(amounts(),['R$ 55.616,03','R$ 29.044,28','R$ 26.571,75','1 / 2 (TOTAL: 3)']);
 const search=doc.querySelector('[name="search"]');
 search.value='inexistente';search.dispatchEvent(new dom.window.Event('input'));
 assert.deepEqual(amounts(),['R$ 0,00','R$ 0,00','R$ 0,00','0 / 0 (TOTAL: 0)']);
});

test('the found DDAs card counts scheduled rows within the active filters',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const bankRows=[row(1,'2026-11-08',10,'Agendado','Banco A'),row(2,'2026-11-08',10,'Em aberto','Banco B'),row(3,'2026-11-08',10,'Em aberto','Banco A'),row(4,'2026-11-08',10,'Pago','Banco A')];
 bankRows[1].fields.CHAVE_DDA='2'.padStart(64,'0');
 const view=createDdaReportView({document:doc,now,data:{loadSnapshot:async()=>({rows:bankRows})},schedulePayment:async()=>({status:'available',entries:[{itemId:2,key:bankRows[1].fields.CHAVE_DDA,status:'scheduled',date:'2026-11-08'}]})});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open();await new Promise(resolve=>setImmediate(resolve));
 const card=()=>doc.querySelector('.ddr-counts').closest('.ddr-metric');
 assert.equal(card().querySelector('strong').textContent,'2 / 1 (TOTAL: 3)');
 assert.equal(card().querySelector('[data-dda-scheduled-count]').textContent,'2');
 assert.equal(card().querySelector('[data-dda-unscheduled-count]').textContent,'1');
 assert.equal([...doc.querySelectorAll('.ddr-metric')].some(n=>/Vencidos no filtro|vencendo em 1d|^Vencem hoje$|^Valor DDA vencendo hoje$/.test(n.querySelector('span')?.textContent)),false);
 const bank=doc.querySelector('[name=bank]');bank.value='Banco A';bank.dispatchEvent(new dom.window.Event('change'));
 assert.equal(card().querySelector('strong').textContent,'1 / 1 (TOTAL: 2)');
 const search=doc.querySelector('[name=search]');search.value='inexistente';search.dispatchEvent(new dom.window.Event('input'));
 assert.equal(card().querySelector('strong').textContent,'0 / 0 (TOTAL: 0)');
});

test('forecasts the first day DDA payments exceed the balance using exact cents',()=>{
 const payments=[{date:'2026-11-07',amount:'10.00'},{date:'2026-11-06',amount:'5.00'},{date:'2026-11-07',amount:'0.01'}];
 assert.equal(forecastDdaBalance(1500,payments),'2026-11-07');
 assert.equal(forecastDdaBalance(1501,payments),null);
 assert.equal(forecastDdaBalance(1500,[{date:null,amount:'1.00'}]),undefined);
 assert.equal(forecastDdaBalance(null,payments),undefined);
 assert.equal(forecastDdaBalance(1500,[{date:'2026-11-07',amount:null}]),undefined);
});

test('counts DDAs due within one and four calendar days',()=>{
 const result=report(source);
 assert.equal(result.dueWithin1Day,3);
 assert.equal(result.dueWithin4Days,4);
});

test('forecast updates after balance and schedules load and ignores report filters',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const bankRows=[row(1,'2026-11-10',10),row(2,'2026-11-12',6)];
 const entries=bankRows.map((r,i)=>{r.fields.CHAVE_DDA=String(i+1).padStart(64,'0');return {itemId:i+1,key:r.fields.CHAVE_DDA,status:'scheduled',date:i?'2026-11-08':'2026-11-06'};});
 const schedules=Promise.withResolvers();
 const view=createDdaReportView({document:doc,now,data:{loadSnapshot:async()=>({rows:bankRows})},loadBalance:async()=>({balanceCents:1500,asOf:'2026-11-06T01:30:00Z'}),schedulePayment:()=>schedules.promise});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open();await new Promise(resolve=>setImmediate(resolve));
 const forecast=()=>doc.querySelector('[data-dda-balance-forecast] strong').textContent;
 assert.equal(forecast(),'Não disponível');
 schedules.resolve({status:'available',entries});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(forecast(),'08/11/2026 (3)');
 const search=doc.querySelector('[name=search]');search.value='inexistente';search.dispatchEvent(new dom.window.Event('input'));
 assert.equal(forecast(),'08/11/2026 (3)');
});

test('forecast includes unscheduled DDAs at their due dates even with later confirmed payments',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const rows=[
  row(1,'2026-12-07',50),row(2,'2026-12-08',10),
  row(3,'2026-12-09',7),row(4,'2026-12-09',8),row(5,'2026-12-09',5),
  row(6,'2026-12-10',15),row(7,'2026-12-10',135),
  row(8,'2026-12-22',200),row(9,'2026-12-06',300,'Pago'),
  row(10,'2026-12-06',300,'Recusado'),
 ];
 const entries=rows.map(r=>{
  r.fields.CHAVE_DDA=r.id.padStart(64,'0');
  return {itemId:Number(r.id),key:r.fields.CHAVE_DDA,status:'scheduled',date:r.fields.VENCIMENTO};
 }).filter(entry=>![7,9,10].includes(entry.itemId));
 const view=createDdaReportView({
  document:doc,now:()=>new Date('2026-12-06T12:26:00Z'),
  data:{loadSnapshot:async()=>({rows})},
  loadBalance:async()=>({balanceCents:14000,asOf:'2026-12-06T12:26:00Z'}),
  schedulePayment:async()=>({status:'available',entries}),
 });
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open();await new Promise(resolve=>setImmediate(resolve));
 const forecast=()=>doc.querySelector('[data-dda-balance-forecast] strong').textContent;
 assert.equal(forecast(),'10/12/2026 (4)');
 const search=doc.querySelector('[name="search"]');
 search.value='inexistente';search.dispatchEvent(new dom.window.Event('input'));
 assert.equal(forecast(),'10/12/2026 (4)');
});

test('overdue DDAs require balance today even if scheduled later',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const overdue=row(1,'2026-11-04',10,'Agendado');
 const key='1'.padStart(64,'0');
 overdue.fields.CHAVE_DDA=key;
 const view=createDdaReportView({
  document:doc,now,data:{loadSnapshot:async()=>({rows:[overdue]})},
  loadBalance:async()=>({balanceCents:999,asOf:'2026-11-06T01:30:00Z'}),
  schedulePayment:async()=>({status:'available',entries:[{itemId:1,key,status:'scheduled',date:'2026-11-06'}]}),
 });
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(doc.querySelector('[data-dda-balance-forecast] strong').textContent,'05/11/2026 (0)');
});

test('due metrics include today and day seven, exclude overdue and day eight, and sum cents exactly in Sao Paulo',()=>{
 const result=report(source);
 assert.equal(result.dueWithin7Days,5);
 assert.equal(result.totalDueWithin7Days,'70.30');
 assert.equal(result.totalDueToday,'0.30');
 assert.equal(result.today,2);
 assert.equal(report(source,{status:'Não pagos'}).totalDueWithin7Days,'70.30');
 assert.equal(report(source,{status:'',bank:'Banco B'}).totalDueWithin7Days,'40.00');
 assert.equal(report(source,{search:'exemplo 5'}).totalDueWithin7Days,'20.00');
 assert.equal(report(source,{search:'inexistente'}).totalDueToday,'0.00');
 const monthEnd=buildDdaReport(normalizeDdaReportRows({rows:[row(1,'2027-01-05',12),row(2,'2027-01-06',99)]}),{},new Date('2026-12-29T12:00:00Z'));
 assert.equal(monthEnd.dueWithin7Days,1);assert.equal(monthEnd.totalDueWithin7Days,'12.00');
});

test('a missing amount invalidates only the matching period total and never becomes zero',()=>{
 const outside=report([row(1,'2026-11-05',5),row(2,'2026-11-13',null)]);
 assert.equal(outside.total,null);assert.equal(outside.totalDueWithin7Days,'5.00');assert.equal(outside.totalDueToday,'5.00');
 const upcoming=report([row(1,'2026-11-05',5),row(2,'2026-11-12',null)]);
 assert.equal(upcoming.dueWithin7Days,2);assert.equal(upcoming.totalDueWithin7Days,null);assert.equal(upcoming.totalDueToday,'5.00');
 const today=report([row(1,'2026-11-05',null)]);
 assert.equal(today.totalDueToday,null);assert.equal(today.totalDueWithin7Days,null);
});

test('visible and printed metrics include all filtered pages and recalculate with every filter',async()=>{
 const dom=new JSDOM('<body><main id="app"></main></body>',{url:'https://example.test'}),doc=dom.window.document;
 const data=[...Array.from({length:51},(_,i)=>row(i+1,'2026-11-05',10)),row(52,'2026-11-12',20,'Em aberto','Banco B'),row(53,'2026-11-05',100,'Pago')];
 const view=createDdaReportView({document:doc,now,data:{loadSnapshot:async()=>({rows:data})}});
 const metrics=()=>Object.fromEntries([...doc.querySelectorAll('.ddr-metric:not([data-report-refresh-status])')].map(n=>[n.querySelector('span').textContent,n.querySelector('strong').textContent.replace(/\s/g,' ')]));
 const check=(count,week,today,{printing=false}={})=>{
  if(printing){
   assert.equal(metrics()['Qtd DDA vencendo em 7d'],count);
   assert.equal(metrics()['Valor DDA vencendo em 7d'],week);
  }else{
   assert.equal(metrics()['DDA vencendo em 7 dias / valor'],count+' / '+week);
   assert.equal(metrics()['Qtd DDA vencendo em 7d'],undefined);
   assert.equal(metrics()['Valor DDA vencendo em 7d'],undefined);
  }
  const label=printing?'Qtd DDA vencendo hoje / valor':'DDA vencendo hoje / valor';
  assert.equal(metrics()[label].split(' / ')[1],today);
 };
 const filter=(name,value)=>{const control=doc.querySelector(`[name="${name}"]`);control.value=value;control.dispatchEvent(new dom.window.Event(name==='search'?'input':'change'));};
 try{
  await view.open();check('52','R$ 530,00','R$ 510,00');
  doc.querySelector('[data-page-next]').click();check('52','R$ 530,00','R$ 510,00');
  const restore=await view.preparePrint();
  const snapshot=captureFilteredReport(view.element,{title:'Relatório DDA'});
  assert.match(JSON.stringify(snapshot),/Valor DDA vencendo em 7d/);
  assert.equal(metrics()['DDAs agendados / não agendados'],'0 / 52 (TOTAL: 52)');
  check('52','R$ 530,00','R$ 510,00',{printing:true});restore();
  filter('bank','Banco B');check('1','R$ 20,00','R$ 0,00');
  filter('bank','');filter('status','');check('53','R$ 630,00','R$ 610,00');
  filter('search','inexistente');check('0','R$ 0,00','R$ 0,00');
 }finally{view.destroy();dom.window.close();}
});

test('the DDA report displays the bank balance independently of the filters and keeps it out of the PDF', async () => {
 const dom = new JSDOM('<main id="app"></main>');
 const doc = dom.window.document;
 const requests = [];
 const view = createDdaReportView({
  document: doc, now,
  data: { loadSnapshot: async () => ({ rows: source }) },
  loadBalance: ({ signal }) => new Promise((resolve, reject) => requests.push({ signal, resolve, reject })),
 });
 const card = () => doc.querySelector('[data-dda-summary] [data-sicoob-balance]');
 const amount = () => card().querySelector('strong').textContent;
 const tick = () => new Promise(resolve => setImmediate(resolve));
 try {
  await view.open();
  assert.match(card()?.textContent ?? '', /Saldo em conta corrente.*Sicoob.*Consultando/);
  assert.equal(requests.length, 1);
  requests[0].resolve({ balanceCents: -123456, asOf: '2026-11-12T12:29:00Z' });
  await tick();
  assert.match(amount(), /^-R\$\s1\.234,56$/);
  assert.match(card().querySelector('time').textContent, /09:29/);

  const search = doc.querySelector('[name="search"]');
  search.value = 'inexistente';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.match(amount(), /1\.234,56/);
  assert.equal(requests.length, 1);
  const restore = await view.preparePrint();
  assert.doesNotMatch(JSON.stringify(captureFilteredReport(view.element)), /Saldo em conta corrente|1\.234,56/);
  restore();

  doc.querySelector('.pl-refresh').click();
  await tick();
  assert.equal(search.value, 'inexistente');
  assert.match(amount(), /Consultando/);
  requests[1].reject(new Error('Falha na consulta'));
  await tick();
  assert.equal(amount(), 'Indisponível');
  assert.equal(card().querySelector('time').hidden, true);

  doc.querySelector('.pl-refresh').click();
  view.close();
  assert.equal(requests[2].signal.aborted, true);
  await view.open();
  requests[3].resolve({ balanceCents: 0, asOf: '2026-11-12T12:31:00Z' });
  await tick();
  assert.match(amount(), /^R\$\s0,00$/);
  requests[2].resolve({ balanceCents: 999999, asOf: '2026-11-12T12:30:00Z' });
  await tick();
  assert.match(amount(), /^R\$\s0,00$/);
 } finally {
  view.destroy();
  dom.window.close();
 }
});

test('adjacent cards sum DDAs across pages and recalculate the same partition after filtering', async t => {
 const dom = new JSDOM('<main id="app"></main>');
 const doc = dom.window.document;
 const due = '2026-11-08';
 const scheduled = id => row(id,due,0.1,'Agendado','Banco B');
 const bankRows = [
  ...Array.from({length:51},(_,i)=>scheduled(i+1)),
  row(52,due,0.2),
  row(53,due,50,'Agendado'),
  row(54,due,80),
  row(55,due,100,'Pago'),
  row(56,due,200,'Recusado'),
  row(57,due,300,'Baixado'),
  row(58,due,400),
  row(59,due,0.4,'Agendado'),
  row(60,due,500),
  row(61,due,600),
  row(62,due,700),
  row(63,due,800,'Vencido'),
  row(64,due,900,'Vencido'),
 ];
 const entries = [[52,'scheduled'],[53,'effective'],[54,'pending'],[59,'approval'],[60,'approval'],[61,'scheduled'],[64,'scheduled']].map(([itemId,status])=>{
  const key = String(itemId).padStart(64,'0');
  bankRows[itemId-1].fields.CHAVE_DDA = key;
  return {itemId,key,status,date:itemId===61?'2026-11-04':due};
 });
 bankRows[54].fields.DDA_CICLO_AGENDAMENTO = 'PAGO_AGENDADO';
 for(const index of [55,56])bankRows[index].fields.STATUS_DDA = 'Agendado';
 bankRows[57].fields.PGTO_CONFIRMADO = true;
 bankRows[57].fields.STATUS_DDA = 'Agendado';
 bankRows[61].fields.STATUS_DDA = 'Não confirmado';
 bankRows[62].fields.STATUS_DDA = 'Em aberto';
 bankRows[63].fields.STATUS_DDA = 'Em aberto';
 let snapshot = bankRows;
 const view = createDdaReportView({
  document:doc,now,
  data:{loadSnapshot:async()=>({rows:snapshot})},
  loadBalance:async()=>({balanceCents:20433,asOf:'2026-11-06T01:30:00Z'}),
  schedulePayment:async()=>({status:'available',entries}),
 });
 t.after(()=>{view.destroy();dom.window.close();});
 const card = ()=>doc.querySelector('[data-sicoob-balance]').nextElementSibling;
 const unscheduled = ()=>card().nextElementSibling;
 const tick = ()=>new Promise(resolve=>setImmediate(resolve));
 const refresh = async rows=>{
  snapshot=rows;
  doc.querySelector('.pl-refresh').click();
  await tick();
 };

 await view.open();
 await tick();
 assert.equal(card().querySelector('span').textContent,'Boletos com pagamento agendado');
 assert.match(card().querySelector('strong').textContent,/^R\$\s605,30$/);
 assert.equal(unscheduled().querySelector('span').textContent,'Boletos não agendados');
 assert.match(unscheduled().querySelector('strong').textContent,/^R\$\s1\.280,40$/);
 doc.querySelector('[data-page-next]').click();
 assert.match(card().querySelector('strong').textContent,/^R\$\s605,30$/);
 assert.match(unscheduled().querySelector('strong').textContent,/^R\$\s1\.280,40$/);
 const search=doc.querySelector('[name="search"]');
 search.value='inexistente';
 search.dispatchEvent(new dom.window.Event('input'));
 assert.equal(doc.querySelectorAll('[data-dda-id]').length,0);
 assert.match(card().querySelector('strong').textContent,/^R\$\s0,00$/);
 assert.match(unscheduled().querySelector('strong').textContent,/^R\$\s0,00$/);
 const restore=await view.preparePrint();
 assert.equal(doc.querySelector('[data-dda-scheduled-total]'),null);
 assert.doesNotMatch(JSON.stringify(captureFilteredReport(view.element)),/Boletos com pagamento agendado|Boletos não agendados/);
 restore();
 search.value='';
 search.dispatchEvent(new dom.window.Event('input'));
 assert.match(card().querySelector('strong').textContent,/^R\$\s605,30$/);
 await refresh([row(1,due,10)]);
 assert.match(card().querySelector('strong').textContent,/^R\$\s0,00$/);
 assert.match(unscheduled().querySelector('strong').textContent,/^R\$\s10,00$/);
 await refresh([row(1,due,null)]);
 assert.equal(unscheduled().querySelector('strong').textContent,'Não disponível');
 await refresh([row(1,due,null,'Agendado')]);
 assert.equal(card().querySelector('strong').textContent,'Não disponível');
});
