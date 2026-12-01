import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {createSharePointRepository} from '../../../portal/data/sharepoint-repository.js';
import {createDdaProvisionLink} from '../src/chat/dda-provision-link.js';
import {buildDdaReport,normalizeDdaReportRows} from '../src/chat/dda-report-model.js';
import {REGISTRATION_GALLERY_MODELS} from '../src/chat/registration-gallery-data.js';
import {createDdaReportView} from '../src/ui/dda-report-view.js';
import {captureFilteredReport} from '../src/ui/report-print.js';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';
import {createIsolatedViteServer} from './helpers/isolated-vite-server.mjs';

const now=()=>new Date('2026-11-08T12:00:00Z');
const paidAt='2026-11-07T15:00:00Z';
const key='a'.repeat(64);
const row=(id,fields={})=>({id:String(id),fields:{Title:`Fornecedor ${id}`,CHAVE_DDA:key,SITUACAO:'Em aberto',VALOR:10,VENCIMENTO:'2026-11-08',BANCO:'Banco A',...fields}});
const scheduled={STATUS_DDA:'Agendado',STATUS_CONSULTADO_EM:'2026-11-07T12:00:00Z',ULTIMA_CONSULTA:'2026-11-07T12:00:00Z'};
const audited={PGTO_CONFIRMADO:true,PGTO_CONFIRMADO_EM:paidAt,PGTO_CONFIRMADO_POR:'test@example.test'};
const paid={DDA_CICLO_AGENDAMENTO:'PAGO_AGENDADO',DESCRITIVOPROVIS_x00c3_O:'21',VENCIMENTO:'2026-11-07',VALOR:50};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function setup(t,data,options={}){
 const dom=new JSDOM('<body><main id="app"><button id="home">DDA</button></main></body>');
 const doc=dom.window.document,view=createDdaReportView({document:doc,data,now,...options});
 doc.querySelector('#home').focus();
 t.after(()=>{view.destroy();dom.window.close();});
 const filter=(name,value)=>{const control=doc.querySelector(`[name="${name}"]`);control.value=value;control.dispatchEvent(new dom.window.Event(name==='search'?'input':'change'));};
 const ids=()=>[...doc.querySelectorAll('tbody [data-dda-id]')].map(line=>line.dataset.ddaId);
 return {doc,view,filter,ids};
}

test('only proven schedule provenance qualifies a paid DDA for the scheduled payment label',()=>{
 const normalized=normalizeDdaReportRows({rows:[
  row(1,paid),row(2,{...scheduled,...audited}),row(3,{...audited,SITUACAO:'Agendado'}),
  row(4,{...scheduled,...audited,ULTIMA_CONSULTA:'2026-11-08T12:00:00Z'}),
  row(5,{...scheduled,PGTO_CONFIRMADO:true}),row(6,{...scheduled,...audited,STATUS_DDA:'Em aberto',DDA_CICLO_AGENDAMENTO:'AGENDADO'}),
  row(7,{...scheduled,...audited,STATUS_CONSULTADO_EM:'2026-11-08T12:00:00Z'}),
  row(8,{...audited,DDA_CICLO_AGENDAMENTO:'AGENDADO'}),
 ]});
 assert.deepEqual(normalized.map(item=>item.status),Array(8).fill('Pago'));
 assert.deepEqual(normalized.filter(item=>item.paidBySchedule).map(item=>item.id),['1','2','6']);
 assert.ok(REGISTRATION_GALLERY_MODELS.dda.restReadFields.includes('DDA_CICLO_AGENDAMENTO'));
 assert.equal(buildDdaReport(normalized,{status:'Não pagos'},now()).rows.length,0);
});

test('scheduled payments bypass only situation and remain outside the selected status totals',async t=>{
 const {doc,view,filter,ids}=setup(t,{loadSnapshot:async()=>({rows:[row(1),row(2,paid),row(3,{SITUACAO:'Pago',BANCO:'Banco B'}),row(4,{...paid,BANCO:'Banco B'})]})});
 await view.open();
 assert.deepEqual(ids(),['2','4','1']);
 assert.match(doc.querySelector('[data-dda-id="2"] .ddr-status').textContent,/PAGO POR AGENDAMENTO.*Baixa pendente/s);
 const metrics=Object.fromEntries([...doc.querySelectorAll('.ddr-metric')].map(metric=>[metric.firstChild.textContent,metric.lastChild.textContent]));
 assert.equal(metrics['DDAs encontrados / agendados'],'3 / 0');
 assert.match(metrics['Valor nominal total'],/10,00/);
 assert.equal(metrics['Vencidos no filtro'],'0');
 assert.equal(metrics['Vencem hoje'],'1');
 filter('bank','Banco A');assert.deepEqual(ids(),['2','1']);
 filter('search','Fornecedor 2');assert.deepEqual(ids(),['2']);
 filter('status','Pago');assert.deepEqual(ids(),['2']);
 assert.match(doc.querySelector('[data-dda-summary]').textContent,/50,00/);
});

test('the first table waits for settlement proof before ordering unpaid and pending DDAs',async t=>{
 let verify;
 const snapshot={rows:[row(3,paid),row(45),row(46,{...paid,VENCIMENTO:'2026-11-09'})]};
 const {doc,view,ids}=setup(t,{
  loadSnapshot:async()=>snapshot,
  provisionLink:{loadSettledDdaIds:()=>new Promise(resolve=>{verify=resolve;})},
 });
 const opening=view.open({automatic:true,initialSnapshot:snapshot});
 await tick();
 try{
  assert.equal(view.element.getAttribute('aria-busy'),'true');
  assert.equal(doc.querySelector('.ddr-table'),null);
 }finally{verify(new Set(['3']));}
 await opening;
 assert.equal(view.element.getAttribute('aria-busy'),'false');
 assert.equal(doc.querySelector('[name="status"]').value,'Não pagos');
 assert.deepEqual(ids(),['45','46']);
 assert.deepEqual([...doc.querySelectorAll('.ddr-settlement-pending')].map(node=>node.closest('[data-dda-id]').dataset.ddaId),['46']);
});

test('bank-paid and manually confirmed linked DDAs offer the exact provision until settlement',async t=>{
 let settled=false,liveLink='90',verify;
 const starts=[];
 const manuallyPaid=row(34,{...audited,STATUS_DDA:'Em aberto',DESCRITIVOPROVIS_x00c3_O:'56'});
 const {doc,view,filter,ids}=setup(t,{
  loadSnapshot:async()=>({rows:[
   row(1),row(10,{SITUACAO:'Pago',STATUS_DDA:'Pago',DESCRITIVOPROVIS_x00c3_O:'8'}),
   manuallyPaid,row(50,{SITUACAO:'Pago'}),row(51,{SITUACAO:'Baixado',DESCRITIVOPROVIS_x00c3_O:'70'}),
  ]}),
  async loadItem(id){assert.equal(id,'34');return {...manuallyPaid,fields:{...manuallyPaid.fields,DESCRITIVOPROVIS_x00c3_O:liveLink}};},
  provisionLink:{async loadSettledDdaIds(rows){
   assert.deepEqual(rows.map(row=>row.provisionId),['8','56','70']);
   if(!settled)await new Promise(resolve=>{verify=resolve;});
   return new Set(settled?['34']:[]);
  }},
 },{onStartSettlement:async id=>{starts.push(id);return false;}});
 const opening=view.open({automatic:true});await tick();
 const button=()=>doc.querySelector('[data-dda-settle-provision="34"]');
 assert.equal(button(),null);
 verify();await opening;
 const action=button();
 assert.equal(action.disabled,false);
 assert.equal(action.textContent,'Dar baixa');
 assert.match(doc.querySelector('[data-dda-id="34"] .ddr-status-cluster').textContent,/Pago.*Baixa pendente/s);
 action.click();await tick();
 assert.deepEqual(starts,[]);
 assert.match(doc.querySelector('.ddr-notice').textContent,/vínculo mudou/);
 liveLink='56';
 action.click();action.click();await tick();
 assert.deepEqual(starts,['56']);
 assert.deepEqual(ids(),['1','10','34']);
 settled=true;
 doc.querySelector('[aria-label="Atualizar DDAs"]').click();await tick();
 assert.deepEqual(ids(),['1','10']);
 filter('status','Pago');
 assert.deepEqual(ids(),['10','34','50']);
 assert.equal(doc.querySelector('[data-dda-settle-provision="34"]'),null);
});

test('the pending row participates in pagination and filtered print, and disappears only after verified settlement',async t=>{
 let settled=false,lookups=0;
 const data={loadSnapshot:async()=>({rows:[...Array.from({length:51},(_,i)=>row(i+1)),row(52,{...paid,VENCIMENTO:'2026-11-10'})]}),
  provisionLink:{async loadSettledDdaIds(rows){assert.deepEqual(rows.map(row=>row.provisionId),['21']);lookups++;if(lookups===1)throw new Error('private detail');return new Set(settled?['52']:[]);}}};
 const {doc,view,filter,ids}=setup(t,data);
 await view.open();assert.equal(lookups,1);assert.equal(ids().length,50);assert.doesNotMatch(doc.body.textContent,/private detail/);
 doc.querySelector('[data-page-next]').click();assert.deepEqual(ids(),['51','52']);
 const restore=await view.preparePrint(),snapshot=captureFilteredReport(view.element,{title:'Relatório DDA'});
 const table=snapshot.pages[0].blocks.find(block=>block.type==='table');
 assert.equal(table.rows.length,53);
 const statusColumn=table.rows[0].cells.findIndex(cell=>cell.runs[0].text.trim()==='SITUAÇÃO');
 assert.match(table.rows.at(-1).cells[statusColumn].runs.map(run=>run.text).join(' '),/PAGO POR AGENDAMENTO.*Baixa pendente/s);
 restore();assert.deepEqual(ids(),['51','52']);
 settled=true;doc.querySelector('[aria-label="Atualizar DDAs"]').click();await tick();
 assert.equal(lookups,2);assert.deepEqual(ids(),['51']);
 filter('status','Pago');assert.deepEqual(ids(),['52']);assert.doesNotMatch(doc.querySelector('[data-dda-id="52"] .ddr-status').textContent,/Baixa pendente/);
 view.close();await view.open();assert.equal(lookups,3);assert.equal(ids().includes('52'),false);
});

test('an already confirmed scheduled DDA remains visible with its manual audit label',async t=>{
 const data={loadSnapshot:async()=>({rows:[row(1,{...scheduled,...audited,DDA_CICLO_AGENDAMENTO:'AGENDADO'}),row(2)]})};
 const {doc,view,ids}=setup(t,data);await view.open();
 assert.deepEqual(ids(),['1','2']);
 assert.match(doc.querySelector('[data-dda-id="1"] .ddr-status').textContent,/PAGO POR AGENDAMENTO.*Confirmado pelo usuário.*Baixa pendente/s);
 assert.ok(doc.querySelector('[data-dda-provision-check="1"]').disabled);
});

test('relink aborts proof for the old parent and preserves report position and row focus',async t=>{
 const checks=[];
 const provisionLink={
  async loadOptions(){return ['23','24'].map(id=>({id,supplier:'Fornecedor 1',amount:50,label:`#${id} · Fornecedor 1`}));},
  async save({ddaId,provisionId}){return {ddaId,provisionId};},
  loadSettledDdaIds(rows,{signal}){
   const ids=rows.map(row=>row.provisionId);
   if(ids[0]==='21')return new Set();
   return new Promise(resolve=>checks.push({ids,signal,resolve}));
  },
 };
 const {doc,view,ids}=setup(t,{loadSnapshot:async()=>({rows:[row(1,paid),row(2)]}),provisionLink});
 await view.open();
 const position=doc.querySelector('.ddr-content');position.scrollTop=42;position.scrollLeft=10;
 const pencil=()=>doc.querySelector('[data-dda-provision-pencil="1"]');
 const link=async id=>{
  pencil().focus();pencil().click();await tick();
  doc.querySelector(`input[value="${id}"]`).click();doc.querySelector('.dda-provision-save').click();await tick();
  doc.querySelector('[data-edit-review-submit]').click();await tick();
  assert.equal(doc.querySelector('.dda-provision-dialog'),null);
  assert.equal(view.element.hidden,false);
 };
 await link('23');
 await link('24');
 assert.deepEqual(checks.map(check=>check.ids),[['23'],['24']]);
 assert.equal(checks[0].signal.aborted,true);
 checks[0].resolve(new Set(['1']));await tick();
 assert.deepEqual(ids(),['1','2']);
 assert.match(doc.querySelector('[data-dda-id="1"] .ddr-link').textContent,/ID 24/);
 assert.equal(doc.activeElement,pencil());
 doc.querySelector('[data-dda-toggle-barcode="2"]').focus();
 checks[1].resolve(new Set(['1']));await tick();
 assert.deepEqual(ids(),['2']);
 assert.equal(doc.activeElement,doc.querySelector('[data-dda-toggle-barcode="2"]'));
 assert.equal(position.scrollTop,42);assert.equal(position.scrollLeft,10);
});

test('all child pages are considered once for every exact parent; legacy parent status cannot defeat confirmed closure',async()=>{
 const child=(id,parent,fields={})=>({id:String(id),fields:{DESCRITIVOPROVISAO:String(parent),DATAPGTOEFETUADO:'2026-11-07',PGTOAGENDADO:'PAGO',...fields}});
 const children=[child(1,21),child(2,22),child(3,24),child(4,25),child(5,26),child(6,27),child(7,28)];
 const later=[child(8,21,{PGTOAGENDADO:'Agendado'}),child(9,22,{PGTOAGENDADO:'',STATUS:'PAGAMENTO EFETUADO'}),child(10,27,{DATAPGTOEFETUADO:'2026-02-30'})];
 const parent=id=>({id,fields:{ID:id,DATAPGTOEFETUADO:id==='24'?'':id==='25'?'2026-02-30':'2026-11-07',STATUS:'PAGAMENTO PREVISTO'}});
 const cursor='https://graph.microsoft.com/v1.0/sites/site/lists/children/items?$skiptoken=page2';
 let inventories=0,pages=0;
 const repository=createSharePointRepository({async request(path,{method}={}){
  assert.equal(method,'GET');
  if(path.startsWith('/sites/tenant.sharepoint.com:'))return {id:'site'};
  if(path.startsWith('/sites/site/lists?'))return {value:[{id:'parents',displayName:'DESCRITIVOPROVISAO'},{id:'children',displayName:'PROVISÃO PGTOS'}].map(item=>({...item,list:{template:'genericList'}}))};
  if(path==='/sites/site/lists/children/columns')return {value:[{name:'DESCRITIVOPROVISAO',text:{}}]};
  if(path.startsWith('/sites/site/lists/children/items?')&&!path.includes('skiptoken')){inventories++;pages++;return {value:children,'@odata.nextLink':cursor};}
  if(path.includes('skiptoken=page2')){pages++;return {value:later};}
  const id=path.match(/\/parents\/items\/(\d+)\?/)?.[1];
  if(id==='28')throw new Error('unreadable');
  if(id)return parent(id==='26'?'999':id);
  throw new Error(path);
 }},{personal:{host:'tenant.sharepoint.com',path:'/sites/test'}});
 const service=createDdaProvisionLink({repository});
 const rows=['21','22','23','24','25','26','27','28','22'].map((provisionId,index)=>({
  id:String(index+1),provisionId,due:'2026-11-07',status:'Pago',
 }));
 assert.deepEqual([...await service.loadSettledDdaIds(rows)],['2','9']);
 assert.equal(inventories,1);assert.equal(pages,2);
});

test('each paid DDA leaves the open report only when its own due day has no pending provision',async t=>{
 let lastSameDayPaid=false,undatedUnpaid=false;
 const child=(id,due,settled,provisionLink='52',dueField='expectedDate')=>({id:String(id),fields:{
  provisionLink,[dueField]:due,DATAPGTOEFETUADO:settled?'2026-11-09':'',PGTOAGENDADO:settled?'PAGO':'Agendado',
 }});
 const provisionLink=createDdaProvisionLink({repository:{
  async resolveList(_site,[name]){return {status:'resolved',id:name};},
  async getColumns(){return [
   {name:'provisionLink',displayName:'DESCRITIVOPROVISAO',text:{}},
   {name:'expectedDate',displayName:'DATA PREVISTO PGTO'},
  ];},
  async getItems(){return [
   child(1,'2026-11-09T00:00:00Z',true),child(2,'09/11/2026',lastSameDayPaid),
   child(3,'2026-11-16',false,'52','DATAPGTOPREVISTO'),child(4,'2026-11-18',false,'53'),
   ...(undatedUnpaid?[child(5,'2026-11-31',false)]:[]),
  ];},
  async getItem(){return {id:'52',fields:{DATAPGTOEFETUADO:''}};},
 }});
 const linked=(id,due,status='Pago',provisionId='52')=>row(id,{SITUACAO:status,DESCRITIVOPROVIS_x00c3_O:provisionId,VENCIMENTO:due});
 const {doc,view,filter,ids}=setup(t,{
  loadSnapshot:async()=>({rows:[linked(9,'2026-11-09'),linked(10,'2026-11-16'),linked(11,'2026-11-23'),
   linked(12,'2026-11-09','Agendado'),linked(13,'2026-11-17','Pago','53')]}),
  provisionLink,
 });
 await view.open();
 assert.deepEqual(ids(),['9','12','10','13']);
 lastSameDayPaid=true;
 doc.querySelector('[aria-label="Atualizar DDAs"]').click();await tick();
 assert.deepEqual(ids(),['12','10','13']);
 filter('status','Pago');
 assert.deepEqual(ids(),['9','10','13','11']);
 assert.deepEqual([...doc.querySelectorAll('.ddr-settlement-pending')].map(node=>node.closest('[data-dda-id]').dataset.ddaId),['10','13']);
 undatedUnpaid=true;
 filter('status','Em aberto');
 doc.querySelector('[aria-label="Atualizar DDAs"]').click();await tick();
 assert.deepEqual(ids(),['9','12','10','13','11']);
});

test('new DDAs require a real payment date for the linked installment and an existing description',async()=>{
 let childDate='',parentExists=true;
 const service=createDdaProvisionLink({repository:{
  async resolveList(_site,[name]){return {status:'resolved',id:name};},
  async getColumns(){return [{name:'DESCRITIVOPROVISAO',text:{}}];},
  async getItems(){return [
   {id:'1',fields:{DESCRITIVOPROVISAO:'40',DATAPREVISTOPGTO:'2026-12-02',
    STATUS:'PAGAMENTO EFETUADO',DATAPGTOEFETUADO:childDate}},
   {id:'2',fields:{DESCRITIVOPROVISAO:'40',DATAPREVISTOPGTO:'2026-12-10',STATUS:'PAGAMENTO PREVISTO'}},
  ];},
  async getItem(){return parentExists?{id:'40',fields:{STATUS:'PAGAMENTO PREVISTO'}}:null;},
 }});
 const dda=(id,due)=>({id,provisionId:'40',status:'Pago',due,requiresSettledLink:true});
 const candidates=[dda('30','2026-12-02'),dda('31','2026-12-04')];
 assert.deepEqual([...await service.loadSettledDdaIds(candidates)],[]);
 childDate='2026-12-02';
 assert.deepEqual([...await service.loadSettledDdaIds(candidates)],['30']);
 parentExists=false;
 assert.deepEqual([...await service.loadSettledDdaIds(candidates)],[]);
});

test('the pending payment badge and settlement button fit on phones and desktop',{timeout:60000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
 if(!browser)return t.skip('Chrome unavailable');
 const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
 const server=await createIsolatedViteServer({
  root,logLevel:'silent',optimizeDeps:{noDiscovery:true,include:['decimal.js','pdf-lib','pako','@capacitor/core']},
  server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[resolve(root,'../..')]}},
 });
 try{
  await server.listen();
  for(const [width,height] of [[320,740],[390,844],[1365,900]]){
   const result=await runBrowserLayout(browser,{width,height,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/dda-report.html?report=1&layout=1&settlement=1`});
   const dom=new JSDOM(result.stdout);
   try{
    const layout=JSON.parse(dom.window.document.documentElement.dataset.settlement);
    assert.deepEqual(layout,{
     label:'PAGO POR AGENDAMENTO',pending:'Baixa pendente',fits:true,aligned:true,actionFits:true,selected:'56',
     paidBackgrounds:['rgb(224, 242, 230)'],paidAmountBackground:'rgb(255, 234, 237)',openBackground:'rgb(255, 255, 255)',
     pendingLink:'Vinculação pendente',pendingLinkFits:true,
    },JSON.stringify({width,layout}));
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});
