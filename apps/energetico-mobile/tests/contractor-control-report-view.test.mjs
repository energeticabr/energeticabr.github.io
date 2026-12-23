import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {captureFilteredReport, decorateReportPrint} from '../src/ui/report-print.js';
import {installCodexErrorReporting} from '../src/ui/codex-error-report.js';

const {createContractorControlReportView} = await import('../src/ui/contractor-control-report-view.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes('contractor-control-report-view.js')) return {};
  throw error;
});
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {let resolve, reject; const promise = new Promise((yes,no) => {resolve=yes;reject=no;});return {promise,resolve,reject};};
const row = (id, extra={}) => ({id:String(id),startDate:'2026-10-01',endDate:'',branch:'BH',supplier:'Ana',
  stage:'Estrutura',activity:'Alvenaria',measurementType:'VALOR GLOBAL',contractDocumentId:'900',estimateDocumentId:'901',
  globalEstimatedValue:1200.5,totalValue:320.25,totalMeasurements:0,status:'ATIVO',...extra});
const snapshot = () => ({rows:[row(1),row(2,{supplier:'Beto',stage:'Acabamento',activity:'Pintura',globalEstimatedValue:50}),
  row(3,{branch:'SP',supplier:'Cris',contractDocumentId:'902',globalEstimatedValue:100}),
  row(4,{supplier:'Davi',status:'INATIVO',contractDocumentId:'903',globalEstimatedValue:999})],
  documentStatuses:{900:'PENDENTE',901:'SUBMETIDO'},warnings:['Conferir documentos.']});
const details = id => ({launches:[{id:'71',date:'2026-10-02',supplier:'Ana',contract:id,total:212.5,paymentStatus:'APROVADO',paymentTone:'success'},
  {id:'70',date:'',supplier:'',contract:id,total:null,paymentStatus:'PENDENTE',paymentTone:'pending'}],
  measurements:[{id:'51',supplier:'Ana',contract:id,status:'ATIVO',statusTone:'success'},
    {id:'50',supplier:'Ana',contract:id,status:'INATIVO',statusTone:'danger'}]});
function setup(t,{loadOverview=async()=>snapshot(),loadDetails=async id=>details(id),onClose=()=>{},onHome=()=>{},...actions}={}) {
  assert.equal(typeof createContractorControlReportView,'function','standalone contractor control export must be a function');
  const dom=new JSDOM('<main id="app"><button id="trigger" data-action="open-contractor-control-report">Abrir</button></main><button id="outside">Fora</button>');
  dom.window.matchMedia=()=>({matches:false});const doc=dom.window.document;
  const view=createContractorControlReportView({document:doc,data:{loadOverview,loadDetails,...actions},onClose,onHome});
  t.after(()=>{view.destroy();dom.window.close();});return {view,root:view.element,doc,dom};
}
function change(root,name,value) {const select=root.querySelector(`[name="${name}"]`);select.value=value;select.dispatchEvent(new root.ownerDocument.defaultView.Event('change',{bubbles:true}));}
const rows=root=>[...root.querySelectorAll('.ccr-main-table tbody tr[data-row-id]')];
const ids=root=>rows(root).map(node=>node.dataset.rowId);
const cell=(root,id,name)=>root.querySelector(`.ccr-main-table [data-row-id="${id}"] [data-column="${name}"]`);
const openContract=control=>{if (control.getAttribute('aria-expanded')!=='true') control.click();};
const metric=(root,name)=>root.querySelector(`[data-metric="${name}"]`).textContent;

test('PDFs de contrato e estimativa seguem a disponibilidade do documento e abrem o ID correspondente',async t=>{
  const opened=[];
  let attachments={900:false,901:true};
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],documentAttachments:attachments,
      measurementsByContract:{'1':{orders:[],partialMeasurements:[],totalMeasurements:0}}}),
    previewDocumentAttachments:async(contract,id,options)=>{
      opened.push([contract,id]);
      options.onClose();
      return id==='901';
    },
  });
  await view.open();
  const icon=name=>root.querySelector(`[data-column="${name}"] .ccr-document-pdf`);
  const contract=icon('contractDocumentId'),estimate=icon('estimateDocumentId');
  assert.equal(contract.disabled,true);
  assert.equal(estimate.disabled,false);
  assert.equal(estimate.parentElement.firstElementChild,estimate);
  contract.click();estimate.click();
  await tick();
  assert.deepEqual(opened,[['1','901']]);
  attachments={900:true,901:false};
  root.querySelector('[aria-label^="Atualizar"]').click();
  await tick();
  assert.equal(icon('contractDocumentId').disabled,false);
  assert.equal(icon('estimateDocumentId').disabled,true);
  icon('contractDocumentId').click();
  await tick();
  assert.deepEqual(opened,[['1','901'],['1','900']]);
  assert.equal(icon('contractDocumentId').disabled,true);
});

test('seleciona pedidos pelo checkbox e retoma apenas os pendentes na única medição do lote',async t=>{
  const orders=['589','577','576','575'].map(id=>({id,status:'FINALIZADO',description:'',total:50,launches:[]}));
  const partialMeasurements=[];
  const calls=[];
  let fail = true;
  const summary=()=>structuredClone({partialMeasurements,orders,totalMeasurements:200});
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{'1':summary()}}),
    loadMeasurementSummaries:async()=>({'1':summary()}),
    assignOrderToPartial:async(contractId,id,options)=>{
      calls.push([contractId,id,options]);
      if (id==='577' && fail) throw new Error('SharePoint indisponível');
      if (options.startDate) partialMeasurements.push({id:'99',status:'ATIVO',startDate:options.startDate,endDate:'',total:50});
      orders.find(entry=>entry.id===id).measurementId = '99';
      return '99';
    },
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  const order=id=>root.querySelector(`[data-order-id="${id}"]`);
  const group=()=>root.querySelector('[data-partial-id="99"]');
  const editor=()=>root.querySelector('.ccr-partial-editor[open]');
  for (const id of ['589','577','576']) {
    const checkbox=order(id).querySelector('.ccr-order-select');
    assert.equal(checkbox.nextElementSibling.classList.contains('ccr-plus'),true);
    checkbox.click();
    assert.equal(checkbox.checked,true);
    assert.equal(order(id).open,false);
  }
  order('575').querySelector('.ccr-partial-action').click();
  assert.match(editor().querySelector('h2').textContent,/Atribuir pedidos 589, 577, 576 a uma medição/);
  change(editor(),'measurementId','new');
  editor().querySelector('[name=startDate]').value='2026-12-17';
  editor().querySelector('[type=submit]').click();
  await tick();
  assert.match(editor().textContent,/medição 99 já recebeu os pedidos 589.*Ainda faltam os pedidos 577, 576/);
  assert.equal(editor().querySelector('select').disabled,true);
  assert.equal(order('589').closest('.ccr-partial'),group());
  assert.equal(order('589').querySelector('.ccr-order-select'),null);

  fail=false;
  editor().querySelector('[type=submit]').click();
  await tick();
  assert.equal(editor(),null);
  assert.deepEqual(calls,[['1','589',{startDate:'2026-12-17'}],['1','577',{measurementId:'99'}],
    ['1','577',{measurementId:'99'}],['1','576',{measurementId:'99'}]]);
  assert.equal(partialMeasurements.length,1);
  assert.deepEqual([...group().querySelectorAll('.ccr-order')].map(node=>node.dataset.orderId),['589','577','576']);
  assert.equal(order('575').closest('.ccr-partial'),null);
  assert.equal(order('575').querySelector('.ccr-order-select').checked,false);
});

test('abre medição, pedidos e lançamentos e permite atribuir, criar e finalizar',async t=>{
  const partialMeasurements=[{id:'98',status:'ATIVO',startDate:'2026-08-10',endDate:'',total:100}];
  const orders=['627','625','624','623'].map((id,index)=>({id,status:'FINALIZADO',description:'',total:50,
    launches:[{...details('1').launches[0],id:String(71+index)}],...(index<2 ? {measurementId:'98'} : {})}));
  const calls=[];
  const summary=()=>structuredClone({partialMeasurements,orders,totalMeasurements:200});
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{'1':summary()}}),
    loadMeasurementSummaries:async()=>({'1':summary()}),
    assignOrderToPartial:async(id,orderId,options)=>{
      calls.push([id,orderId,options]);
      const measurementId = options.measurementId || '99';
      if (options.startDate) partialMeasurements.unshift({id:measurementId,status:'ATIVO',startDate:options.startDate,endDate:'',total:50});
      orders.find(entry=>entry.id===orderId).measurementId = measurementId;
      return measurementId;
    },
    finishPartialMeasurement:async(id,measurementId,endDate)=>{
      calls.push([id,measurementId,endDate]);
      Object.assign(partialMeasurements.find(entry=>entry.id===measurementId),{status:'INATIVO',endDate});
    },
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  const group=id=>root.querySelector(`[data-partial-id="${id}"]`);
  const order=id=>root.querySelector(`[data-order-id="${id}"]`);
  const editor=()=>root.querySelector('.ccr-partial-editor[open]');
  assert.equal(group('98').open,false);
  group('98').querySelector('summary').click();
  assert.equal(group('98').open,true);
  assert.deepEqual([...group('98').querySelectorAll('.ccr-order')].map(node=>node.dataset.orderId),['627','625']);
  order('627').querySelector('summary').click();
  assert.equal(order('627').open,true);
  assert.match(order('627').querySelector('.ccr-launches').textContent,/71/);
  assert.equal(group('98').querySelector('summary').dataset.tone,'active');

  order('624').querySelector('.ccr-partial-action').click();
  const dom = root.ownerDocument.defaultView;
  editor().dispatchEvent(new dom.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(root.hidden,false);
  editor().dispatchEvent(new dom.Event('cancel',{cancelable:true}));
  assert.equal(editor(),null);

  order('624').querySelector('.ccr-partial-action').click();
  change(editor(),'measurementId','98');
  assert.equal(editor().querySelector('input[type=date]').parentElement.hidden,true);
  editor().querySelector('button[type=submit]').click();
  await tick();
  assert.equal(editor(),null);
  assert.equal(order('624').closest('.ccr-partial'),group('98'));
  assert.equal(order('627').open,true);

  order('623').querySelector('.ccr-partial-action').click();
  change(editor(),'measurementId','new');
  const start=editor().querySelector('[name=startDate]');
  assert.equal(start.required,true);
  start.value='2026-12-17';
  editor().querySelector('button[type=submit]').click();
  await tick();
  assert.equal(order('623').closest('.ccr-partial'),group('99'));

  group('99').querySelector('.ccr-partial-action').click();
  const end=editor().querySelector('[name=endDate]');
  assert.equal(end.required,true);
  assert.equal(end.min,'2026-12-17');
  end.value='2026-12-18';
  editor().querySelector('button[type=submit]').click();
  await tick();
  assert.equal(group('99').querySelector('summary').dataset.tone,'finalized');
  assert.deepEqual(calls,[['1','624',{measurementId:'98'}],['1','623',{startDate:'2026-12-17'}],['1','99','2026-12-18']]);

  group('98').open=false;
  group('99').open=false;
  const restore=await view.preparePrint();
  assert.equal(group('98').open,true);
  assert.equal(group('99').open,true);
  restore();
  assert.equal(group('98').open,false);
  assert.equal(group('99').open,false);
});

const unlinked = {id:'72',supplier:'Ana',product:'Fôrmas',total:55.25,paidDate:'2026-10-03'};
test('mostra pagamentos legados apenas no detalhe do próprio contrato',async t=>{
  let globalReads=0;
  const {root,view}=setup(t,{
    loadPendingPayments:async()=>{globalReads++;return [];},
    loadDetails:async id=>({...details(id),pendingPayments:[{...unlinked,id:id==='1'?'72':'73'}]}),
  });
  const paymentIds=()=>[...root.querySelectorAll('.ccr-detail .ccr-pending-table td[data-column=id]')].map(cell=>cell.textContent);
  await view.open();await tick();
  assert.deepEqual(paymentIds(),[]);
  change(root,'id','1');await tick();
  assert.deepEqual(paymentIds(),['72']);
  change(root,'id','3');await tick();
  assert.deepEqual(paymentIds(),['73']);
  change(root,'id','');await tick();
  assert.deepEqual(paymentIds(),[]);
  assert.equal(globalReads,0);
});

test('uma consulta atrasada de outro contrato não substitui as pendências do contrato escolhido',async t=>{
  const pending=deferred();let signal;
  const {root,view}=setup(t,{
    loadDetails:async(id,options)=>{
      if(id==='2'){signal=options.signal;return pending.promise;}
      return {...details(id),pendingPayments:[unlinked]};
    },
  });
  await view.open();change(root,'id','2');await tick();
  change(root,'id','1');await tick();
  assert.equal(signal.aborted,true);
  pending.resolve({...details('2'),pendingPayments:[{...unlinked,id:'73'}]});await tick();
  assert.deepEqual([...root.querySelectorAll('.ccr-pending-table td[data-column=id]')].map(cell=>cell.textContent),['72']);
});

test('abre o único contrato visível e oferece o atalho para os pagamentos pendentes no resumo', async t=>{
  const requests=[];
  const israel=row(237,{branch:'004 - EDIFÍCIO XAVANTE',supplier:'ISRAEL ESCORAMENTO E ARMAÇÕES'});
  const payments=Array.from({length:23},(_,index)=>({...unlinked,id:String(3286+index),supplier:israel.supplier}));
  const {view,root,doc,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[israel,row(60,{status:'INATIVO'})]}),
    loadDetails:async(id,{contract})=>{
      requests.push([id,contract.supplier]);
      return {...details(id),pendingPayments:payments};
    },
  });
  let destination;
  dom.window.HTMLElement.prototype.scrollIntoView=function(){destination=this;};
  await view.open();await tick();
  assert.deepEqual(requests,[['237',israel.supplier]]);
  assert.equal(root.querySelector('[name=id]').value,'');
  const pending=root.querySelector('.ccr-pending-payments');
  const jump=root.querySelector('[data-action=show-contractor-pending]');
  assert.match(jump.textContent,/23 pagamentos pendentes/);
  assert.ok(jump.compareDocumentPosition(root.querySelector('.ccr-main-table'))&4);
  assert.equal(pending.querySelectorAll('tbody tr').length,23);
  jump.click();
  assert.equal(destination,pending);
  assert.equal(doc.activeElement,pending.querySelector('h2'));
  change(root,'status','');await tick();
  assert.equal(root.querySelector('.ccr-detail').hidden,true);
  assert.ok(jump.parentElement.hidden);
});

test('mostra pagamentos pendentes antes das medições e remove só após descartar',async t=>{
  let discarded=false;const calls=[];
  const {view,root}=setup(t,{
    loadDetails:async id=>({...details(id),pendingPayments:discarded?[]:[unlinked]}),
    discardPayment:async (contract,payment)=>{calls.push([contract,payment]);discarded=true;},
  });
  await view.open();change(root,'id','1');await tick();
  const pending=root.querySelector('.ccr-pending-payments');
  assert.ok(root.querySelector('.ccr-launches').compareDocumentPosition(pending)&4);
  assert.ok(pending.compareDocumentPosition(root.querySelector('.ccr-measurements'))&4);
  assert.match(pending.textContent,/Fôrmas.*55,25/s);
  pending.querySelector('[data-action=discard-contractor-payment]').click();await tick();
  assert.deepEqual(calls,[['1','72']]);
  assert.equal(root.querySelector('.ccr-pending-payments'),null);
  assert.ok(root.querySelector('[data-action=show-contractor-pending]').parentElement.hidden);
});

test('abre a criação com os dados do pagamento e envia as linhas confirmadas', async t=>{
  const calls=[];const {view,root,dom}=setup(t,{
    loadDetails:async id=>({...details(id),pendingPayments:calls.length?[]:[unlinked]}),
    createPaymentLines:async (contract,payment,lines,options)=>calls.push([contract,payment,lines,options.measurementId]),
  });
  await view.open();change(root,'id','1');await tick();
  root.querySelector('[data-action=create-contractor-measurement]').click();
  const form=root.querySelector('.ccr-payment-editor');
  assert.equal(form.querySelector('[name=activity]').value,'Fôrmas');
  assert.equal(form.querySelector('[name=amount]').value,'55,25');
  form.querySelector('[name=amount]').value='20,00';
  form.querySelector('[data-action=add-contractor-measurement-line]').click();
  form.querySelectorAll('[name=activity]')[1].value='Escoramento';
  form.querySelectorAll('[name=amount]')[1].value='35,25';
  form.dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));await tick();
  assert.deepEqual(calls,[['1','72',[{activity:'Fôrmas',amount:'20,00'},{activity:'Escoramento',amount:'35,25'}],'']]);
});

// Break: default ATIVO, complete column order, distinct document count, or literal zero disappears.
test('standalone renders the seven summary columns and filtered source metrics',async t=>{
  const {view,root}=setup(t);await view.open();
  assert.equal(root.querySelector('[name=status]').value,'ATIVO');assert.deepEqual(ids(root),['3','2','1']);
  assert.equal(root.querySelector('h1').textContent,'CONTROLE DE EMPREITEIROS');
  assert.deepEqual([...root.querySelectorAll('.ccr-main-table thead th')].map(n=>n.textContent),
    ['ID','DATA INÍCIO','DATA FIM','FILIAL','FORNECEDOR','TOTAL MEDIÇÕES','STATUS']);
  assert.deepEqual(['active','inactive','contracts'].map(name=>metric(root,name)),['3','0','2']);
  assert.match(metric(root,'activeGlobalValue'),/R\$\s*1\.350,50/);
  assert.match(cell(root,'1','totalMeasurements').textContent,/R\$\s*0,00/);
  assert.equal(cell(root,'1','startDate').textContent,'01/10/2026');
  assert.equal(root.querySelectorAll('table').length,1);assert.equal(root.querySelector('.ccr-detail').hidden,true);
  assert.match(root.querySelector('.ccr-warnings').textContent,/Conferir documentos/);
  assert.ok(root.querySelector('img').src.endsWith('/assets/logo-energetica-oficial.png'));
  change(root,'status','');assert.deepEqual(['active','inactive','contracts'].map(name=>metric(root,name)),['3','1','3']);
});

// Break: shared picker omitted, keyboard autofocus, or filter intersection uses union.
test('six shared report pickers avoid autofocus and intersect ID branch supplier stage activity status',async t=>{
  const {view,root,doc}=setup(t);await view.open();
  assert.deepEqual([...root.querySelectorAll('.ccr-filters select')].map(n=>[n.name,n.getAttribute('aria-label')]),
    [['id','NÚMERO CONTRATO'],['branch','FILIAL'],['supplier','FORNECEDOR'],['stage','ETAPA'],['activity','ATIVIDADE'],['status','STATUS']]);
  assert.equal(root.querySelectorAll('.sfs--report').length,6);
  root.querySelector('[aria-label="Abrir opções de FILIAL"]').click();
  const popup=root.querySelector('.sfs-popup:not([hidden])');assert.equal(popup.dataset.placement,'expanded');
  assert.notEqual(doc.activeElement,popup.querySelector('input[type=search]'));
  [...popup.querySelectorAll('[role=option]')].find(n=>n.textContent==='BH').click();assert.deepEqual(ids(root),['2','1']);
  change(root,'stage','Estrutura');assert.deepEqual(ids(root),['1']);
  change(root,'supplier','Beto');assert.deepEqual(ids(root),[]);
  change(root,'supplier','Ana');change(root,'activity','Pintura');assert.deepEqual(ids(root),[]);
  change(root,'activity','Alvenaria');change(root,'id','1');await tick();assert.deepEqual(ids(root),['1']);
  change(root,'status','INATIVO');assert.deepEqual(ids(root),[]);assert.equal(root.querySelector('.ccr-detail').hidden,true);
});

// Break: blank/document/payment/status tones collapse into the same color.
test('blank pending document pending submitted and active inactive retain separate source tones',async t=>{
  const {view,root}=setup(t);await view.open();
  assert.equal(cell(root,'1','endDate').dataset.tone,'pending');assert.equal(cell(root,'1','endDate').textContent,'PENDENTE');
  change(root,'id','1');await tick();
  const metadata=name=>root.querySelector(`.ccr-contract-fields [data-column=${name}]`);
  assert.equal(metadata('contractDocumentId').dataset.tone,'danger');assert.equal(metadata('contractDocumentId').lastElementChild.textContent,'900 (PENDENTE)');
  assert.equal(metadata('estimateDocumentId').dataset.tone,'success');assert.equal(metadata('estimateDocumentId').lastElementChild.textContent,'901');
  change(root,'id','');
  assert.equal(cell(root,'1','status').dataset.tone,'success');change(root,'status','INATIVO');
  assert.equal(cell(root,'4','status').dataset.tone,'danger');
});

// Break: use IDCONTRATO as the query identity or expose unlinked data returned by a provider.
test('row selection loads by EMPREITEIRO ID and renders only its six/four-column details and money',async t=>{
  const requested=[];const {view,root}=setup(t,{loadDetails:async id=>{requested.push(id);const value=details(id);value.launches.push({...value.launches[0],id:'999',contract:'900'});return value;}});
  await view.open();root.querySelector('[data-row-id="1"] [data-action="select-contractor"]').click();await tick();
  assert.deepEqual(requested,['1']);assert.equal(root.querySelector('[name=id]').value,'1');
  assert.equal(root.querySelectorAll('table').length,3);assert.equal(root.querySelector('.ccr-detail').hidden,false);
  assert.deepEqual([...root.querySelectorAll('.ccr-launches thead th')].map(n=>n.textContent),['ID LANÇAMENTO','DATA','FORNECEDOR','CONTRATO','VALOR TOTAL','STATUS PAGAMENTO']);
  assert.deepEqual([...root.querySelectorAll('.ccr-measurements thead th')].map(n=>n.textContent),['ID MEDIÇÃO','FORNECEDOR','Nº CONTRATO','STATUS']);
  assert.match(root.querySelector('.ccr-launches tbody').textContent,/71.*02\/10\/2026.*Ana.*1.*212,50.*APROVADO/s);
  assert.doesNotMatch(root.querySelector('.ccr-launches tbody').textContent,/999/);
  assert.equal(root.querySelector('.ccr-launches [data-column=paymentStatus]').dataset.tone,'success');
  assert.equal(root.querySelectorAll('.ccr-launches [data-tone=pending]').length,4);
  assert.deepEqual([...root.querySelectorAll('.ccr-measurements [data-column=status]')].map(n=>n.dataset.tone),['success','danger']);
});

// Break: unmatched selected ID keeps details visible or exports the old contract.
test('cross-filters immediately remove unmatched details and late responses cannot leak into PDF',async t=>{
  const pending=deferred();let signal;const {view,root}=setup(t,{loadDetails:(_id,options)=>{signal=options.signal;return pending.promise;}});
  await view.open();change(root,'id','1');await tick();change(root,'branch','SP');assert.equal(signal.aborted,true);
  assert.equal(root.querySelector('.ccr-detail').hidden,true);assert.equal(root.querySelectorAll('table').length,1);
  pending.resolve(details('1'));await tick();assert.equal(root.querySelectorAll('table').length,1);
  const restore=await view.preparePrint();const capture=captureFilteredReport(root);restore();
  assert.equal(capture.pages[0].blocks.filter(b=>b.type==='table').length,1);assert.doesNotMatch(JSON.stringify(capture),/LANÇAMENTOS VINCULADOS/);
});

// Break: failed overview keeps cached rows printable or cannot be retried.
test('overview errors and malformed replies clear printable data and retry recovers',async t=>{
  let calls=0;const {view,root}=setup(t,{loadOverview:async()=>{if(++calls===1)throw Error('Bearer secret https://private.invalid');return snapshot();}});
  await view.open();assert.deepEqual(ids(root),[]);assert.match(root.querySelector('[role=alert]').textContent,/Não foi possível/);
  assert.doesNotMatch(root.textContent,/secret|private/);await assert.rejects(view.preparePrint());assert.throws(()=>captureFilteredReport(root));
  root.querySelector('.ccr-retry').click();await tick();assert.equal(rows(root).length,3);
  for(const value of [{rows:null},{rows:[],documentStatuses:null},{rows:[],documentStatuses:{},warnings:null}]) {
    const broken=setup(t,{loadOverview:async()=>value});await broken.view.open();await assert.rejects(broken.view.preparePrint());assert.equal(rows(broken.root).length,0);
  }
});

// Break: failed details are silently omitted from PDF or retry queries a document ID.
test('detail errors refuse print and retry rebuilds both linked tables',async t=>{
  let calls=0;const {view,root}=setup(t,{loadDetails:async id=>{if(++calls===1)throw Error('offline');return details(id);}});
  await view.open();change(root,'id','1');await tick();assert.equal(root.querySelector('.ccr-detail').hidden,false);
  assert.match(root.querySelector('.ccr-detail [role=alert]').textContent,/Não foi possível/);
  await assert.rejects(view.preparePrint());assert.throws(()=>captureFilteredReport(root));
  root.querySelector('.ccr-detail-retry').click();await tick();assert.equal(root.querySelectorAll('.ccr-detail table').length,2);
  const restore=await view.preparePrint();assert.equal(captureFilteredReport(root).pages[0].blocks.filter(b=>b.type==='table').length,3);restore();
});

test('todos os contratos filtrados ficam em uma tabela contínua e a impressão preserva a rolagem',async t=>{
  const all={...snapshot(),rows:Array.from({length:61},(_,i)=>row(i+1,{branch:i===60?'SP':'BH',globalEstimatedValue:1}))};
  const {view,root}=setup(t,{loadOverview:async()=>all});await view.open();change(root,'branch','BH');
  const before=ids(root);assert.equal(before.length,60);
  assert.equal(root.querySelector('.ccr-pager'),null);
  const content=root.querySelector('.ccr-content');content.scrollTop=88;content.scrollLeft=9;
  const scroll=root.querySelector('.ccr-table-scroll');scroll.scrollLeft=123;
  const restore=await view.preparePrint();assert.equal(rows(root).length,60);
  const tables=captureFilteredReport(root).pages[0].blocks.filter(b=>b.type==='table');assert.equal(tables[0].rows.length,61);
  restore();restore();assert.deepEqual(ids(root),before);assert.equal(root.querySelector('[name=branch]').value,'BH');
  assert.equal(root.querySelector('.ccr-pager'),null);assert.equal(content.scrollTop,88);assert.equal(content.scrollLeft,9);assert.equal(scroll.scrollLeft,123);
});

// Break: preparePrint resolves before selected details finish, or loading overview can be captured.
test('preparePrint waits for current details and refuses overview loading',async t=>{
  const pending=deferred();const {view,root}=setup(t,{loadDetails:()=>pending.promise});await view.open();change(root,'id','1');await tick();
  let resolved=false;const printing=view.preparePrint().then(restore=>{resolved=true;return restore;});await tick();assert.equal(resolved,false);
  pending.resolve(details('1'));const restore=await printing;assert.equal(root.querySelectorAll('table').length,3);restore();
  const loading=deferred();const other=setup(t,{loadOverview:()=>loading.promise});const opening=other.view.open();await tick();
  await assert.rejects(other.view.preparePrint());other.view.close();await opening;
});

// Break: obsolete restore undoes a newer filter or preparePrint prints a detail selected before filter change.
test('print cancellation cannot restore obsolete pages filters or contract details',async t=>{
  const pending=deferred();const {view,root}=setup(t,{loadDetails:()=>pending.promise});await view.open();change(root,'id','1');await tick();
  const printing=view.preparePrint();change(root,'supplier','Beto');await assert.rejects(printing);pending.resolve(details('1'));await tick();
  assert.deepEqual(ids(root),[]);assert.equal(root.querySelector('.ccr-detail').hidden,true);
  change(root,'id','');const restore=await view.preparePrint();change(root,'branch','SP');restore();
  assert.equal(root.querySelector('[name=branch]').value,'SP');assert.deepEqual(ids(root),[]);
});

// Break: refresh resets filters/page or retains old linked detail and misses document status updates.
test('refresh preserves filters and scroll but refreshes overview and selected details',async t=>{
  let loads=0,detailLoads=0;const all={...snapshot(),rows:Array.from({length:60},(_,i)=>row(i+1))};
  const {view,root}=setup(t,{loadOverview:async()=>{loads++;return {...all,documentStatuses:{900:loads===1?'PENDENTE':'SUBMETIDO'}};},loadDetails:async id=>{detailLoads++;return details(id);}});
  await view.open();change(root,'branch','BH');const before=ids(root),content=root.querySelector('.ccr-content');content.scrollTop=65;
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();assert.deepEqual(ids(root),before);
  assert.equal(root.querySelector('[name=branch]').value,'BH');assert.equal(content.scrollTop,65);
  change(root,'id','1');await tick();root.querySelector('[aria-label^="Atualizar"]').click();await tick();
  assert.equal(detailLoads,2);assert.equal(root.querySelector('[name=id]').value,'1');assert.equal(root.querySelectorAll('table').length,3);
  assert.equal(root.querySelector('.ccr-contract-fields [data-column=contractDocumentId]').dataset.tone,'success');
});

test('abrir um contrato pelo filtro durante uma atualização preserva a seleção',async t=>{
  const pending=deferred();let reads=0;
  const data={...snapshot(),measurementsByContract:{1:{orders:[],totalMeasurements:0}}};
  const {view,root}=setup(t,{loadOverview:async()=>++reads===1?data:pending.promise});
  await view.open();
  root.querySelector('[aria-label^="Atualizar"]').click();
  await tick();
  change(root,'id','1');
  pending.resolve(data);await tick();
  assert.equal(root.querySelector('[name=id]').value,'1');
  assert.equal(root.querySelector('[data-row-id="1"] button').getAttribute('aria-expanded'),'true');
  assert.match(root.querySelector('.ccr-contract-disclosure').textContent,/CONTRATO GLOBAL 1/);
});

// Break: stale overview replaces a newer generation, promises never settle on abort, or close paints late rows.
test('refresh change close destroy cancel overview and late replies never repaint',async t=>{
  const requests=[];const {view,root}=setup(t,{loadOverview:({signal})=>{const value=deferred();requests.push({...value,signal});return value.promise;}});
  const opening=view.open();await tick();root.querySelector('[aria-label^="Atualizar"]').click();await tick();
  assert.equal(requests[0].signal.aborted,true);await opening;requests[1].resolve(snapshot());await tick();const before=ids(root);
  requests[0].resolve({...snapshot(),rows:[]});await tick();assert.deepEqual(ids(root),before);
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();change(root,'branch','BH');await tick();
  assert.equal(requests[2].signal.aborted,true);assert.equal(requests.length,4);view.close();assert.equal(requests[3].signal.aborted,true);
  requests[3].resolve(snapshot());await tick();assert.deepEqual(ids(root),[]);
  const reopening=view.open();await tick();assert.equal(root.querySelector('[name=branch]').value,'');view.destroy();await reopening;
  assert.equal(requests[4].signal.aborted,true);requests[4].resolve(snapshot());await tick();assert.equal(root.isConnected,false);assert.deepEqual(ids(root),[]);
  await assert.rejects(view.open(),/encerrado/);
});

// Break: old ID's details win a race or a finished promise paints into a closed session.
test('detail selection refresh close and destroy abort old IDs including non-cooperating providers',async t=>{
  const requests=[];const {view,root}=setup(t,{loadDetails:(id,{signal})=>{const value=deferred();requests.push({...value,id,signal});return value.promise;}});
  await view.open();change(root,'id','1');await tick();change(root,'id','2');await tick();assert.equal(requests[0].signal.aborted,true);
  requests[1].resolve(details('2'));await tick();requests[0].resolve(details('1'));await tick();assert.match(root.querySelector('.ccr-detail').textContent,/CONTRATO ID 2/);
  assert.doesNotMatch(root.querySelector('.ccr-detail').textContent,/CONTRATO ID 1/);
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();view.close();assert.equal(requests[2].signal.aborted,true);
  requests[2].resolve(details('2'));await tick();assert.equal(root.querySelector('.ccr-detail').hidden,true);
  await view.open();change(root,'id','1');await tick();view.destroy();assert.equal(requests[3].signal.aborted,true);
});

// Break: untrusted SharePoint text runs as HTML in any table, option, caption, or warning.
test('external text is literal in overview details options and warnings',async t=>{
  const unsafe='<img src=x onerror=alert(1)>',value=snapshot();Object.assign(value.rows[0],{supplier:unsafe,branch:unsafe,activity:unsafe,contractDocumentId:unsafe});value.warnings=['<script>secret()</script>'];
  const {view,root}=setup(t,{loadOverview:async()=>value,loadDetails:async id=>{const value=details(id);value.launches[0].supplier=unsafe;return value;}});
  await view.open();change(root,'id','1');await tick();assert.match(root.textContent,/<img src=x onerror=alert\(1\)>/);assert.match(root.textContent,/<script>secret\(\)<\/script>/);
  assert.equal(root.querySelectorAll('img').length,1);assert.equal(root.querySelectorAll('script,[onerror]').length,0);
  assert.equal(root.querySelector('.ccr-launches [data-column=supplier]').textContent,unsafe);
});

// Break: portrait starts queries or rotation leaves a cancelled detail permanently loading.
test('portrait loads the overview and rotation retains current details safely',async t=>{
  let loads=0;const requests=[];const {view,root,dom}=setup(t,{loadOverview:async()=>{loads++;return snapshot();},loadDetails:(id,{signal})=>{const value=deferred();requests.push({...value,id,signal});return value.promise;}});
  dom.window.matchMedia=()=>({matches:true});await view.open();assert.equal(loads,1);assert.equal(root.querySelector('.pl-orientation').hidden,true);
  assert.equal(root.querySelector('.ccr-close').closest('[hidden]'),null);const restore=await view.preparePrint();restore?.();
  dom.window.matchMedia=()=>({matches:false});dom.window.dispatchEvent(new dom.window.Event('resize'));await tick();assert.equal(loads,1);
  change(root,'id','1');await tick();dom.window.matchMedia=()=>({matches:true});dom.window.dispatchEvent(new dom.window.Event('orientationchange'));
  assert.equal(requests[0].signal.aborted,false);requests[0].resolve(details('1'));await tick();
  dom.window.matchMedia=()=>({matches:false});dom.window.dispatchEvent(new dom.window.Event('resize'));await tick();assert.equal(requests.length,1);
  assert.equal(root.querySelector('[name=id]').value,'1');assert.equal(root.querySelectorAll('table').length,3);assert.equal(loads,1);
});

// Break: modal lets focus escape, traps a PDF dialog, or leaves HOME inert after any dismissal path.
test('modal contains focus allows PDF dialogs and Escape outside close restore HOME focus and inert state',async t=>{
  for(const dismissal of ['escape','outside','close']) {
    let closes=0,homes=0;const {view,root,doc,dom}=setup(t,{onClose:()=>closes++,onHome:()=>homes++});const trigger=doc.getElementById('trigger');trigger.focus();doc.body.style.overflow='auto';
    await view.open();assert.equal(doc.getElementById('app').inert,true);assert.equal(doc.body.style.overflow,'hidden');
    doc.getElementById('outside').focus();assert.equal(doc.activeElement,root.querySelector('[role=dialog]'));
    const pdf=doc.createElement('section');pdf.setAttribute('role','dialog');pdf.setAttribute('aria-modal','true');const pdfButton=doc.createElement('button');pdf.append(pdfButton);doc.body.append(pdf);
    pdfButton.focus();assert.equal(doc.activeElement,pdfButton);pdf.remove();
    const nativePdf=doc.createElement('dialog');nativePdf.setAttribute('open','');nativePdf.append(pdfButton);doc.body.append(nativePdf);pdfButton.focus();assert.equal(doc.activeElement,pdfButton);nativePdf.remove();
    const panel=root.querySelector('[role=dialog]');panel.focus();panel.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));assert.notEqual(doc.activeElement,panel);
    if(dismissal==='escape')root.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    else if(dismissal==='outside')root.click();else root.querySelector(`.ccr-${dismissal}`).click();
    assert.equal(root.hidden,true);assert.equal(doc.activeElement,trigger);assert.equal(doc.getElementById('app').inert,false);assert.equal(doc.body.style.overflow,'auto');
    assert.equal(closes,1);assert.equal(homes,0);assert.equal(root.querySelector('.ccr-back'),null);
  }
});

// Break: shared printer cannot find refresh host or captures only current page.
test('shared print decorator pairs printer with refresh and captures all pages with current filters',async t=>{
  const all={...snapshot(),rows:Array.from({length:31},(_,i)=>row(i+1))};const {view,root}=setup(t,{loadOverview:async()=>all});await view.open();
  let captured,filename;const decorated=decorateReportPrint(view,{action:'open-contractor-control-report',loadLogo:async()=>new Uint8Array(),buildPdf:async value=>{captured=value;return new Blob(['%PDF-test']);},previewMedia:async(value,name)=>{filename=name;await value;}});t.after(()=>decorated.destroy());
  const print=root.querySelector('.report-print-button');assert.ok(print.parentElement.querySelector('[aria-label^="Atualizar"]'));
  print.click();await tick();await tick();assert.equal(captured.pages[0].blocks.filter(b=>b.type==='table')[0].rows.length,32);
  assert.equal(rows(root).length,31);assert.ok(captured.filters.some(f=>f.label==='STATUS'&&f.value==='ATIVO'));
  assert.equal(captured.title,'Controle de empreiteiros');assert.equal(filename,'Controle-de-empreiteiros.pdf');
});

// Break: failed refresh forgets the user's page, even though the filters survived for retry.
test('refresh failure and retry retain visible contracts and scroll',async t=>{
  let loads=0;const all={...snapshot(),rows:Array.from({length:61},(_,i)=>row(i+1))};
  const {view,root}=setup(t,{loadOverview:async()=>{if(++loads===2)throw Error('offline');return all;}});
  await view.open();change(root,'branch','BH');const before=ids(root),content=root.querySelector('.ccr-content');content.scrollTop=77;
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();assert.deepEqual(ids(root),before);
  root.querySelector('.ccr-retry').click();await tick();assert.deepEqual(ids(root),before);assert.equal(content.scrollTop,77);
});

// Break: generic status palette treats ATIVO in a launch or PAGO in a measurement as approved source status.
test('launch and measurement status colors keep each source vocabulary',async t=>{
  const {view,root}=setup(t,{loadDetails:async id=>({launches:[{id:'5',date:'2026-10-02',supplier:'Ana',contract:id,total:0,paymentStatus:'ATIVO',paymentTone:'neutral'}],
    measurements:[{id:'6',supplier:'Ana',contract:id,status:'PAGO',statusTone:'neutral'}]})});
  await view.open();change(root,'id','1');await tick();assert.equal(root.querySelector('.ccr-launches [data-column=paymentStatus]').dataset.tone,'neutral');
  assert.equal(root.querySelector('.ccr-measurements [data-column=status]').dataset.tone,'neutral');
});

test('confirma a desvinculação por linha e mantém o pedido aberto com o total restante',async t=>{
  const calls=[],pending=deferred();
  let overviewReads=0;
  const payment=details('1').launches[0];
  let launches=[payment,{...payment,id:'72',total:50}];
  const measurement=()=>({pendingCount:1,unresolvedLaunchIds:[],totalMeasurements:launches.length===2?272.5:60,
    orders:[{id:'627',date:'2026-10-02',description:'',total:launches.length===2?262.5:50,status:'FINALIZADO',launches},
      {id:'625',date:'2026-10-01',description:'',total:10,status:'FINALIZADO',launches:[]}]});
  const loadOverview=async()=>{overviewReads++;return {
    ...snapshot(),rows:[row(1)],measurementsByContract:{'1':measurement()},
  };};
  const {view,root}=setup(t,{
    loadOverview,saveOrderMeasurement:async()=>{},
    loadDetails:async()=>{await pending.promise;return measurement();},
    unlinkOrderLaunch:async (...args)=>{calls.push(args);launches=launches.filter(line=>line.id!==args[2]);},
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  const order=()=>root.querySelector('[data-order-id="627"]');
  order().open=true;
  order().querySelector('textarea').value='Rascunho da medição';
  const other=root.querySelector('[data-order-id="625"]');
  other.open=true;other.querySelector('textarea').value='Rascunho de outro pedido';
  const content=root.querySelector('.ccr-content'), table=root.querySelector('.ccr-table-scroll');
  content.scrollTop=480;table.scrollLeft=34;
  const remove=()=>order().querySelector('[aria-label="Desvincular lançamento 71 da medição"]');
  assert.equal(order().querySelectorAll('.ccr-launches button').length,2);
  assert.equal(remove().closest('td').dataset.column,'paymentStatus');
  assert.equal(remove().previousElementSibling.textContent,payment.paymentStatus);
  remove().click();
  const dialog=root.querySelector('dialog[open]');
  assert.match(dialog.textContent,/Desvincular o lançamento 71 da medição do pedido 627\?/);
  dialog.querySelector('[data-action=cancel-contractor-link]').click();
  assert.deepEqual(calls,[]);
  remove().click();
  const confirm=dialog.querySelector('[data-action=confirm-contractor-unlink]');
  confirm.click();confirm.click();
  await tick();
  assert.equal(overviewReads,1);
  assert.ok(remove()?.isConnected);
  assert.equal(content.scrollTop,480);
  pending.resolve();
  await tick();await tick();
  assert.deepEqual(calls,[['1','627','71']]);
  assert.equal(order().open,true);
  assert.equal(order().querySelector('textarea').value,'Rascunho da medição');
  assert.equal(root.querySelector('[data-order-id="625"]'),other);
  assert.equal(other.querySelector('textarea').value,'Rascunho de outro pedido');
  assert.equal(content.scrollTop,480);
  assert.equal(table.scrollLeft,34);
  assert.equal(remove(),null);
  assert.ok(order().querySelector('[aria-label="Desvincular lançamento 72 da medição"]'));
  assert.match(order().querySelector('summary').textContent,/50,00/);
  const printed=captureFilteredReport(root,{title:'Controle de empreiteiros'});
  assert.doesNotMatch(JSON.stringify(printed.pages),/Desvincular|−/);
});

test('duas desvinculações mantêm a versão original do rascunho se outro usuário editar o detalhamento',async t=>{
  let description='Descrição inicial', previousDescription;
  let launches=['71','72','73'].map(id=>({...details('1').launches[0],id}));
  const measurement=()=>({pendingCount:0,unresolvedLaunchIds:[],totalMeasurements:launches.length*212.5,
    orders:[{id:'627',date:'',description,total:launches.length*212.5,status:'FINALIZADO',launches}]});
  const {view,root,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{'1':measurement()}}),
    loadDetails:async()=>measurement(),
    unlinkOrderLaunch:async (_contract,_order,id)=>{
      launches=launches.filter(line=>line.id!==id);
      description='Descrição alterada por outro usuário';
    },
    saveOrderMeasurement:async (_contract,_order,_description,options)=>{previousDescription=options.previousDescription;},
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  const order=()=>root.querySelector('[data-order-id="627"]');
  order().open=true;
  order().querySelector('[aria-label="Editar detalhamento"]').click();
  order().querySelector('textarea').value='Meu rascunho';
  for (const id of ['71','72']) {
    order().querySelector(`[aria-label="Desvincular lançamento ${id} da medição"]`).click();
    root.querySelector('[data-action=confirm-contractor-unlink]').click();
    await tick();await tick();
  }
  const field=order().querySelector('textarea');
  assert.equal(field.value,'Meu rascunho');
  assert.equal(order().querySelector('summary .ccr-measurement-description').textContent,description);
  assert.equal(order().querySelector('.ccr-measurement-description').previousElementSibling.classList.contains('ccr-order-field--total'),true);
  assert.equal(order().querySelector('.ccr-order-body .ccr-measurement-description'),null);
  field.form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await tick();
  assert.equal(previousDescription,'Descrição inicial');
});

test('a atualização de um pedido retoma os totais dos outros contratos visíveis',async t=>{
  const stalled=deferred(),batches=[];
  let removed=false;
  const measurement=()=>({pendingCount:0,unresolvedLaunchIds:[],totalMeasurements:removed?0:212.5,
    orders:[{id:'627',description:'',total:removed?0:212.5,status:'FINALIZADO',launches:removed?[]:[details('1').launches[0]]}]});
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1),row(2,{status:'INATIVO'})],measurementsByContract:{1:measurement()}}),
    loadMeasurementSummaries:async ({contractIds})=>{
      batches.push(contractIds);
      if (contractIds[0]==='1') return {1:measurement()};
      return batches.length===1?stalled.promise:{2:{orders:[],totalMeasurements:72}};
    },
    unlinkOrderLaunch:async()=>{removed=true;},
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  root.querySelector('[data-order-id="627"]').open=true;
  change(root,'status','');await tick();
  root.querySelector('[aria-label="Desvincular lançamento 71 da medição"]').click();
  root.querySelector('[data-action=confirm-contractor-unlink]').click();
  await tick();await tick();
  assert.deepEqual(batches,[['2'],['1'],['2']]);
  assert.match(cell(root,'2','totalMeasurements').textContent,/72,00/);
  stalled.resolve({});
});

test('salva uma vez e permite repetir só a leitura se o pedido não puder ser atualizado',async t=>{
  let description='',saves=0,reads=0;
  const payment=details('1').launches[0];
  const measurement=()=>({orders:[{id:'627',description,total:212.5,status:'FINALIZADO',launches:[payment]}],
    totalMeasurements:212.5,pendingCount:description?0:1});
  const {view,root,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:measurement()}}),
    loadDetails:async()=>{if(++reads===1)throw Error('offline');return measurement();},
    saveOrderMeasurement:async(_contract,_order,value)=>{saves++;description=value;},
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  const order=()=>root.querySelector('[data-order-id="627"]');
  order().open=true;
  const field=order().querySelector('textarea');
  field.value='Detalhamento gravado';
  field.form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await tick();
  assert.match(field.form.textContent,/Alteração salva/);
  assert.equal(field.form.querySelector('[type=submit]').disabled,true);
  await assert.rejects(view.preparePrint());
  field.form.querySelector('[aria-label="Atualizar pedidos"]').click();
  await tick();
  assert.equal(saves,1);
  assert.equal(reads,2);
  assert.equal(order().open,true);
  assert.equal(order().querySelector('.ccr-measurement-description').textContent,'Detalhamento gravado');
  (await view.preparePrint())();
});

test('uma atualização geral incompleta preserva o rascunho aberto',async t=>{
  let reads=0;
  const state={...snapshot(),rows:[row(1)],measurementsByContract:{1:{orders:[
    {id:'627',description:'',total:0,status:'FINALIZADO',launches:[]},
  ],totalMeasurements:0}}};
  const {view,root}=setup(t,{
    loadOverview:async()=>++reads===1?state:{...state,measurementsByContract:null,complete:false},
    saveOrderMeasurement:async()=>{},
  });
  await view.open();
  openContract(root.querySelector('[data-row-id="1"] button'));
  const order=root.querySelector('[data-order-id="627"]');
  order.open=true;
  const field=order.querySelector('textarea');field.value='Rascunho aberto';
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();
  assert.equal(root.querySelector('[data-order-id="627"]'),order);
  assert.equal(order.open,true);
  assert.equal(field.value,'Rascunho aberto');
});

test('expande contrato e pedido, exige detalhamento e atualiza o destaque do contrato',async t=>{
  const calls=[];
  let description='';
  const loadOverview=async()=>({
    ...snapshot(),rows:[row(1)],
    measurementsByContract:{'1':{pendingCount:description?0:1, totalMeasurements:100, unresolvedLaunchIds:[],
      orders:[{id:'627',date:'2026-10-02',description,total:100,status:'PENDENTE AUDITORIA',
        launches:[details('1').launches[0]]}]},
    },
  });
  const {view,root,dom}=setup(t,{
    loadOverview,loadDetails:async()=>(await loadOverview()).measurementsByContract['1'],
    saveOrderMeasurement:async (...args)=>{calls.push(args.slice(0,3));description=args[2];},
    linkOrder:async()=>{},
  });
  await view.open();
  const contract=()=>root.querySelector('[data-row-id="1"]');
  assert.equal(contract().dataset.measurementPending,'true');
  assert.equal(contract().querySelector('button').getAttribute('aria-expanded'),'true');
  const order=()=>root.querySelector('[data-order-id="627"]');
  assert.equal(order().open,false);
  assert.equal(contract().nextElementSibling.querySelector('[data-order-id="627"]'),order());
  order().open=true;
  assert.match(order().querySelector('.ccr-launches').textContent,/71/);
  const form=order().querySelector('form');
  const textarea=form.querySelector('textarea');
  assert.equal(textarea.required,true);
  textarea.value='   ';
  form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await tick();
  assert.deepEqual(calls,[]);
  textarea.value='Ferragem do arrimo';
  form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await tick();await tick();
  assert.deepEqual(calls,[['1','627','Ferragem do arrimo']]);
  assert.equal(contract().dataset.measurementPending,undefined);
  assert.equal(order().open,true);
  assert.match(order().textContent,/Ferragem do arrimo/);
  const restore=await view.preparePrint();
  assert.equal(order().open,true);
  const printed=captureFilteredReport(root,{title:'Controle de empreiteiros'});
  assert.doesNotMatch(JSON.stringify(printed.filters),/orderId|Número do pedido/);
  assert.match(JSON.stringify(printed.pages),/LANÇAMENTOS DO PEDIDO 627/);
  restore();
  contract().querySelector('button').click();
  assert.equal(root.querySelector('[data-order-id="627"]'),null);
});

test('consulta os pedidos ao expandir um contrato cujo resumo ainda não foi carregado',async t=>{
  const calls=[];
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{}}),
    loadDetails:async(id,options)=>{
      calls.push([id,options.measurementOrders]);
      if (calls.length===1) throw new Error('rede indisponível');
      return {pendingCount:1, totalMeasurements:100, unresolvedLaunchIds:[],
        orders:[{id:'625',description:'',date:'2026-10-02',status:'PENDENTE AUDITORIA',total:100,launches:[]}]};
    },
  });
  await view.open();
  assert.equal(root.querySelector('[data-action=select-contractor]').getAttribute('aria-expanded'),'true');
  await tick();
  assert.match(root.querySelector('.ccr-contract-disclosure').textContent,/Não foi possível carregar os pedidos/);
  root.querySelector('.ccr-contract-disclosure .ccr-detail-retry').click();
  await tick();
  assert.deepEqual(calls,[['1',true],['1',true]]);
  assert.ok(root.querySelector('.ccr-contract-disclosure [data-order-id="625"]'));
  assert.equal(rows(root)[0].dataset.measurementPending,'true');
});

test('sinaliza medições pendentes dos contratos visíveis ao consultar também os inativos',async t=>{
  const batches=[];
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1),row(2,{status:'INATIVO'})],
      measurementsByContract:{'1':{pendingCount:0,totalMeasurements:0,unresolvedLaunchIds:[],orders:[]}}}),
    loadMeasurementSummaries:async({contractIds})=>{
      batches.push(contractIds);
      return {'2':{pendingCount:1,totalMeasurements:72,unresolvedLaunchIds:[],orders:[]}};
    },
  });
  await view.open();
  assert.deepEqual(batches,[]);
  change(root,'status','');
  await tick();
  assert.deepEqual(batches,[['2']]);
  assert.equal(root.querySelector('[data-row-id="2"]').dataset.measurementPending,'true');
  assert.match(cell(root,'2','totalMeasurements').textContent,/72,00/);
  const restore=await view.preparePrint();
  assert.equal(root.querySelector('[data-row-id="2"]').dataset.measurementPending,'true');
  restore();
});

test('abre automaticamente o único contrato e vincula apenas os lançamentos selecionados, atualizando o total do contrato',async t=>{
  const links=[];
  const payment={...unlinked,orderId:'625',branch:'BH',contractIds:['1'],activeSupplier:true};
  const order={id:'625',date:'2026-10-02',description:'',total:80.25,status:'PENDENTE',
    launches:[details('1').launches[0],{...unlinked,id:'74'}]};
  const otherBranch={...payment,id:'73',supplier:'Ana',branch:'SP',contractIds:[]};
  const otherSupplier={...payment,id:'74',supplier:'Outra loja'};
  const sameSupplier={...payment,id:'75'};
  const measurement=()=>({orders:links.length?[order]:[],totalMeasurements:links.length?order.total:0,pendingCount:1,unresolvedLaunchIds:[]});
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{'1':measurement()}}),
    loadDetails:async()=>measurement(),
    loadPendingPayments:async()=>({pending:links.length?[otherBranch]:[payment,otherBranch],
      launchesByOrder:{625:[payment,otherSupplier,sameSupplier]},linkedByContract:{1:[{...details('1').launches[0],id:'99'}]}}),
    linkLaunch:async(...args)=>links.push(args),
  });
  await view.open();
  assert.equal(cell(root,'1','status').textContent,'ATIVO');
  assert.equal(cell(root,'1','activity'),null);
  const toggle=()=>cell(root,'1','id').querySelector('button');
  assert.equal(toggle().textContent,'−');
  await tick();
  const detail=()=>root.querySelector('.ccr-contract-disclosure');
  assert.match(detail().textContent,/ATIVIDADE EXECUTADA.*Alvenaria/);
  assert.match(detail().textContent,/ID CONTRATO.*900 \(PENDENTE\)/);
  assert.match(detail().textContent,/Fôrmas/);
  assert.equal(detail().querySelector('.ccr-launches'),null);
  assert.match(detail().querySelector('.ccr-order-link-warning').textContent,/99/);
  assert.equal(detail().querySelector('[data-launch-id="73"]'),null);
  assert.equal(detail().querySelector('[data-launch-id="72"] td[data-column=supplier]').textContent,'Ana');
  const checkbox=id=>detail().querySelector(`[data-launch-id="${id}"] input[type=checkbox]`);
  assert.equal(checkbox('72').checked,true);
  assert.equal(checkbox('74').checked,false);
  assert.equal(checkbox('75').checked,true);
  checkbox('72').click();
  checkbox('75').click();
  assert.equal(detail().querySelector('[data-launch-id="72"] button').disabled,true);
  assert.equal(detail().querySelector('[data-action=link-all-contractor-launches]').disabled,true);
  checkbox('72').click();
  checkbox('74').click();
  const add=()=>detail().querySelector('[data-launch-id="72"] button');
  add().click();
  const dialog=root.querySelector('.ccr-link-confirmation[open]');
  assert.match(dialog.textContent,/2 lançamentos selecionados do pedido 625 ao contrato 1/i);
  dialog.querySelector('[data-action=cancel-contractor-link]').click();
  assert.deepEqual(links,[]);
  add().click();
  dialog.querySelector('[data-action=confirm-contractor-link]').click();
  await tick();await tick();
  assert.deepEqual(links.map(args=>args.slice(0,2)),[['1','72']]);
  assert.equal(links[0][2].expected.total,55.25);
  assert.equal(links[0][2].expectedOrderId,'625');
  assert.deepEqual(links[0][2].selectedLaunchIds,['72','74']);
  assert.equal(add(),null);
  assert.equal(detail().querySelector('.ccr-order').open,true);
  assert.equal(detail().querySelectorAll('.ccr-launches').length,1);
  assert.match(detail().querySelector('.ccr-order .ccr-launches').textContent,/74.*71/);
  assert.match(cell(root,'1','totalMeasurements').textContent,/80,25/);
});

test('em Todos, cada contrato mostra apenas lançamentos do seu fornecedor na filial compatível',async t=>{
  const write=deferred(),refreshQueue=deferred(),calls=[];let reads=0;
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),measurementsByContract:{}}),
    loadDetails:async()=>({orders:[],launches:[],pendingCount:0,unresolvedLaunchIds:[]}),
    loadPendingPayments:async()=>{
      reads++;
      if (reads>1) await refreshQueue.promise;
      return {pending:[
        {...unlinked,supplier:' bEtO ',branch:'BH',orderId:'625',contractIds:['1','2']},
        {...unlinked,id:'77',branch:'BH',orderId:'625',contractIds:['1','2']},
        {...unlinked,id:'78',supplier:'Loja',branch:'BH',orderId:'626',contractIds:['1','2']},
        {...unlinked,id:'79',supplier:'',branch:'BH',orderId:'628',contractIds:['1','2']},
        {...unlinked,id:'73',orderId:'627',supplier:'Cris',branch:'SP',contractIds:['3']},
        {...unlinked,id:'74',branch:'BH',supplier:'Ana',contractIds:[],linkBlocked:'Lançamento sem pedido'},
        {...unlinked,id:'75',branch:'SP',supplier:'Ana',contractIds:[],linkBlocked:'Lançamento sem pedido'},
        {...unlinked,id:'76',branch:'BH',supplier:'Outra loja',contractIds:[],linkBlocked:'Lançamento sem pedido'},
      ],linkedByContract:{}};
    },
    linkLaunch:async(...args)=>{calls.push(args);await write.promise;},
  });
  await view.open();
  const launchIds=()=>[...root.querySelectorAll('.ccr-contract-disclosure .ccr-contract-unlinked [data-launch-id]')].map(row=>row.dataset.launchId);
  assert.equal(root.querySelector('.ccr-launch-queue'),null);
  assert.equal(reads,0);
  assert.deepEqual(launchIds(),[]);
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  assert.deepEqual(launchIds(),['77','74']);
  const blocked=root.querySelector('.ccr-contract-unlinked [data-launch-id="74"]');
  assert.equal(blocked.querySelector('button').disabled,true);
  assert.match(blocked.textContent,/Lançamento sem pedido/);
  cell(root,'3','id').querySelector('button').click();await tick();
  assert.deepEqual(launchIds(),['73']);
  cell(root,'2','id').querySelector('button').click();await tick();
  assert.deepEqual(launchIds(),['72']);
  root.querySelector('.ccr-contract-unlinked [data-launch-id="72"] button').click();
  const dialog=root.querySelector('dialog[open]');
  const confirm=dialog.querySelector('[data-action=confirm-contractor-link]');
  assert.equal(confirm.disabled,false);
  assert.match(dialog.textContent,/ao contrato 2/);
  confirm.click();confirm.click();
  assert.deepEqual(calls.map(args=>args.slice(0,2)),[['2','72']]);
  write.resolve();await tick();
  assert.deepEqual(launchIds(),[]);
  refreshQueue.resolve();await tick();
  change(root,'id','1');await tick();
  assert.deepEqual(launchIds(),['74']);
});

test('vincula em lote uma vez por pedido elegível e permite tentar novamente após falha parcial',async t=>{
  const measurement={orders:[],totalMeasurements:0,pendingCount:0,unresolvedLaunchIds:[]};
  const calls=[];let queueReads=0,measurementReads=0,fail=true;
  const {view,root,doc}=setup(t,{
    loadOverview:async()=>({...snapshot(),measurementsByContract:{1:measurement}}),
    loadDetails:async()=>{measurementReads++;return measurement;},
    loadPendingPayments:async()=>{
      queueReads++;
      return {linkedByContract:{},pending:[
        {...unlinked,branch:'BH',orderId:'625',contractIds:['1']},
        {...unlinked,id:'73',branch:'BH',orderId:'625',contractIds:['1']},
        {...unlinked,id:'74',branch:'BH',orderId:'626',contractIds:['1','2']},
        {...unlinked,id:'75',branch:'BH',orderId:'627',contractIds:['1']},
        {...unlinked,id:'76',branch:'SP',orderId:'628',contractIds:['3']},
        {...unlinked,id:'77',branch:'BH',supplier:'Beto',orderId:'629',contractIds:['1','2']},
        {...unlinked,id:'78',branch:'BH',contractIds:[],linkBlocked:'Lançamento sem pedido'},
        {...unlinked,id:'79',branch:'BH',orderId:'630',contractIds:['1'],inProgress:true},
      ]};
    },
    linkLaunch:async(contractId,launchId,options)=>{
      calls.push([contractId,launchId,options.expectedOrderId,options.sameSupplierOnly]);
      if (launchId==='74' && fail) throw new Error('O pedido contém lançamentos de outro fornecedor.');
    },
    createPaymentLines:async()=>assert.fail('O lote não retoma pagamentos em processamento.'),
  });
  await view.open();
  const reporter=installCodexErrorReporting({document:doc});
  t.after(()=>reporter.destroy());
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  const bulk=()=>root.querySelector('.ccr-contract-unlinked [data-action=link-all-contractor-launches]');
  assert.ok(bulk(),'mostra a ação de vinculação em lote dentro do contrato');
  bulk().click();
  const dialog=root.querySelector('dialog[open]');
  const confirm=dialog.querySelector('[data-action=confirm-all-contractor-links]');
  const close=dialog.querySelector('[data-action=cancel-contractor-link]');
  assert.match(dialog.textContent,/4 lançamentos selecionados de 3 pedidos ao contrato 1 \(Ana\)/);
  close.click();
  assert.deepEqual(calls,[]);
  bulk().click();
  confirm.click();confirm.click();await tick();
  assert.deepEqual(calls,[['1','72','625',true],['1','74','626',true],['1','75','627',true]]);
  assert.equal(queueReads,2);
  assert.equal(measurementReads,1);
  assert.match(dialog.textContent,/2 de 3 pedidos vinculados/);
  assert.match(dialog.textContent,/626.*outro fornecedor/);
  assert.equal(dialog.querySelector('.codex-repair-button'),null,'divergência de fornecedor não oferece correção técnica');
  const pending=()=>[...root.querySelectorAll('.ccr-contract-unlinked [data-launch-id]')].map(row=>row.dataset.launchId);
  assert.deepEqual(pending(),['74','78','79']);
  close.click();
  fail=false;
  bulk().click();confirm.click();await tick();
  assert.deepEqual(calls.at(-1),['1','74','626',true]);
  assert.deepEqual(pending(),['78','79']);
  assert.equal(bulk(),null);
});

test('vinculação em lote oferece correção somente se a operação falhar tecnicamente',async t=>{
  const measurement={orders:[],totalMeasurements:0,pendingCount:0,unresolvedLaunchIds:[]};
  let write=deferred();
  const {view,root,doc}=setup(t,{
    loadOverview:async()=>({...snapshot(),measurementsByContract:{1:measurement}}),
    loadDetails:async()=>measurement,
    loadPendingPayments:async()=>({linkedByContract:{},pending:[
      {...unlinked,branch:'BH',orderId:'625',contractIds:['1']},
      {...unlinked,id:'73',branch:'BH',orderId:'625',contractIds:['1']},
    ]}),
    linkLaunch:()=>write.promise,
  });
  await view.open();
  const reporter=installCodexErrorReporting({document:doc});
  t.after(()=>reporter.destroy());
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  const bulk=()=>root.querySelector('[data-action=link-all-contractor-launches]');
  bulk().click();
  const dialog=root.querySelector('dialog[open]');
  const feedback=dialog.querySelector('.ccr-payment-status');
  const confirm=dialog.querySelector('[data-action=confirm-all-contractor-links]');
  const close=dialog.querySelector('[data-action=cancel-contractor-link]');
  assert.match(dialog.textContent,/2 lançamentos selecionados de 1 pedido/);
  assert.equal(dialog.querySelector('.codex-repair-button'),null);
  confirm.click();await tick();
  assert.match(feedback.textContent,/Vinculando pedido 1 de 1/);
  assert.equal(feedback.getAttribute('role'),'status');
  assert.equal(dialog.querySelector('.codex-repair-button'),null);
  write.reject(new Error('Serviço indisponível'));await tick();
  assert.match(feedback.textContent,/Não foi possível confirmar o vínculo/);
  assert.equal(feedback.getAttribute('role'),'alert');
  assert.ok(feedback.querySelector('.codex-repair-button'));
  close.click();
  write=deferred();
  bulk().click();confirm.click();await tick();
  assert.match(feedback.textContent,/Vinculando pedido 1 de 1/);
  assert.equal(dialog.querySelector('.codex-repair-button'),null);
  write.resolve({orderId:'625'});await tick();
  assert.match(dialog.textContent,/1 pedido vinculado/);
  assert.equal(dialog.querySelector('.codex-repair-button'),null);
});

test('reexibe o lançamento quando a consulta confirma que ele foi movido para outro pedido',async t=>{
  const measurement={orders:[],totalMeasurements:0,pendingCount:0,unresolvedLaunchIds:[]};
  let linked=false;
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:measurement}}),
    loadDetails:async()=>measurement,
    loadPendingPayments:async()=>({pending:[{...unlinked,branch:'BH',orderId:linked?'627':'625',contractIds:['1']}],linkedByContract:{}}),
    linkLaunch:async()=>{linked=true;return {orderId:'625'};},
  });
  await view.open();
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  root.querySelector('.ccr-contract-unlinked [data-launch-id="72"] button').click();
  root.querySelector('[data-action=confirm-contractor-link]').click();await tick();
  assert.ok(root.querySelector('.ccr-contract-unlinked [aria-label="Vincular pedido 627"]'));
});

test('omite pedidos já presentes em medições mesmo quando a fila devolve uma leitura anterior',async t=>{
  const measurement={orders:[],totalMeasurements:0,pendingCount:0,unresolvedLaunchIds:[]};
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),measurementsByContract:{1:measurement,
      2:{...measurement,orders:[{id:'625',launches:[]}]}}}),
    loadDetails:async()=>measurement,
    loadPendingPayments:async()=>({pending:[
      {...unlinked,branch:'BH',orderId:'625',contractIds:['1','2']},
      {...unlinked,id:'73',branch:'BH',orderId:'627',contractIds:['1','2']},
      {...unlinked,id:'74',branch:'BH',orderId:'625',contractIds:['1'],inProgress:true},
    ],linkedByContract:{}}),
    linkLaunch:async()=>{},
    createPaymentLines:async()=>{},
  });
  await view.open();
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  assert.equal(root.querySelector('.ccr-contract-unlinked [data-launch-id="72"]'),null);
  assert.ok(root.querySelector('.ccr-contract-unlinked [data-launch-id="73"]'));
  assert.match(root.querySelector('.ccr-contract-unlinked [data-launch-id="74"]').textContent,/Retomar/);
});

test('retira da fila o pedido vinculado em outra sessão e explica qual contrato recebeu o vínculo',async t=>{
  const measurement={orders:[],totalMeasurements:0,pendingCount:0,unresolvedLaunchIds:[]};
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:measurement}}),
    loadDetails:async()=>measurement,
    loadPendingPayments:async()=>({pending:[{...unlinked,branch:'BH',orderId:'625',contractIds:['1']}],linkedByContract:{}}),
    linkLaunch:async()=>{throw Object.assign(new Error('O pedido 625 já está vinculado ao contrato 2.'),{linkedOrderId:'625'});},
  });
  await view.open();
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  root.querySelector('.ccr-contract-unlinked [data-launch-id="72"] button').click();
  root.querySelector('[data-action=confirm-contractor-link]').click();await tick();
  assert.equal(root.querySelector('.ccr-contract-unlinked [data-launch-id="72"]'),null);
  assert.match(root.textContent,/O pedido 625 já está vinculado ao contrato 2/);
  assert.equal(root.querySelector('dialog[open]'),null);
});

test('mostra a divergência de filial ao vincular pela fila ou pela galeria externa',async t=>{
  const branchError='A filial do pedido deve ser a mesma do contrato.';
  const rejectLink=async()=>{throw new Error(branchError);};
  const measurement={orders:[],totalMeasurements:0,pendingCount:0,unresolvedLaunchIds:[]};
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:measurement}}),
    loadDetails:async()=>measurement,
    loadPendingPayments:async()=>({pending:[{...unlinked,branch:'BH',orderId:'625',contractIds:['1']}],linkedByContract:{},
      externalOrders:[{id:'625',branch:'BH',supplier:'Fornecedor externo'}]}),
    linkLaunch:rejectLink,
    linkOrder:rejectLink,
  });
  await view.open();
  openContract(cell(root,'1','id').querySelector('button'));await tick();
  root.querySelector('.ccr-contract-unlinked [data-launch-id="72"] button').click();
  root.querySelector('[data-action=confirm-contractor-link]').click();await tick();
  assert.equal(root.querySelector('.ccr-link-confirmation [role=alert]').textContent,branchError);
  root.querySelector('[data-action=cancel-contractor-link]').click();
  root.querySelector('.ccr-external-order-trigger').click();
  root.querySelector('[data-external-order-id="625"]').click();
  root.querySelector('[data-action=confirm-external-contractor-link]').click();await tick();
  assert.equal(root.querySelector('.ccr-link-confirmation [role=alert]').textContent,branchError);
});

test('a galeria externa permite buscar, cancelar e confirmar um pedido compatível com o contrato',async t=>{
  const calls=[];
  const order={id:'678',branch:'BH',supplier:'Loja externa',date:'2026-12-17',total:100,status:'ATIVO',description:'',launches:[],
    fields:{FORNECEDOR:'Loja externa',FILIAL:'BH',DATAPEDIDO:'2026-12-17T12:00:00Z',VALORTOTAL:100,
      STATUS:'PENDENTE AUDITORIA',FORMAPGTO:'ENERGÉTICA SICOOB',NOTAFISCAL:'NF 123',OBS:'Locação de fôrmas','Modificado por':'Maria Silva'}};
  const orders=[order,{...order,id:'677',supplier:'Outra loja',fields:{FORNECEDOR:'Outra loja',FILIAL:'BH',VALORTOTAL:80}},
    {...order,id:'676',branch:'SP'}];
  const summary=()=>({orders:calls.length?[order]:[],totalMeasurements:calls.length?100:0,pendingCount:0,unresolvedLaunchIds:[]});
  const {view,root,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:summary()}}),
    loadDetails:async()=>summary(),
    loadPendingPayments:async()=>({pending:[],linkedByContract:{},externalOrders:orders}),
    linkOrder:async(...args)=>{calls.push(args);},
  });
  await view.open();
  openContract(cell(root,'1','id').querySelector('button'));
  assert.equal(root.querySelector('[name=orderId]'),null);
  assert.equal(root.querySelector('.ccr-external-orders').hidden,true);
  root.querySelector('.ccr-external-order-trigger').click();await tick();
  const gallery=root.querySelector('.ccr-external-orders');
  const shown=()=>[...gallery.querySelectorAll('[data-external-order-id]')].map(node=>node.dataset.externalOrderId);
  assert.equal(gallery.open,true);
  assert.equal(gallery.hidden,false);
  assert.deepEqual(shown(),['678','677']);
  const search=gallery.querySelector('input');
  for (const query of ['678','17/12/2026','100,00','pendente auditoria','energetica sicoob',
    'nf 123','locacao formas','maria silva','sicoob 678 17/12/2026']) {
    search.value=query;
    search.dispatchEvent(new dom.window.Event('input'));
    assert.deepEqual(shown(),['678'],query);
  }
  assert.match(search.placeholder,/Pesquisar em todos os campos/);
  gallery.querySelector('[aria-label="Fechar galeria"]').click();
  assert.equal(gallery.hidden,true);
  assert.equal(root.hidden,false);
  const trigger=root.querySelector('.ccr-external-order-trigger');
  assert.equal(dom.window.document.activeElement,trigger);
  trigger.click();
  gallery.getBoundingClientRect=()=>({left:20,right:220,top:20,bottom:220});
  const clickAt=(target,x,y)=>{
    for (const type of ['pointerdown','click']) target.dispatchEvent(new dom.window.MouseEvent(type,{bubbles:true,clientX:x,clientY:y}));
  };
  clickAt(gallery,30,30);
  assert.equal(gallery.open,true);
  clickAt(gallery,10,10);
  assert.equal(gallery.hidden,true);
  assert.equal(root.hidden,false);
  assert.equal(dom.window.document.activeElement,trigger);
  trigger.click();
  assert.deepEqual(shown(),['678','677']);
  gallery.querySelector('input').value='Loja externa';
  gallery.querySelector('input').dispatchEvent(new dom.window.Event('input'));
  assert.deepEqual(shown(),['678']);
  gallery.querySelector('[data-external-order-id="678"]').click();
  assert.match(root.querySelector('.ccr-link-confirmation[open]').textContent,/Tem certeza que deseja vincular o pedido 678 ao contrato 1\?/);
  assert.deepEqual(calls,[]);
  root.querySelector('[data-action=cancel-contractor-link]').click();
  assert.equal(gallery.open,true);
  assert.deepEqual(shown(),['678']);
  gallery.querySelector('[data-external-order-id="678"]').click();
  root.querySelector('[data-action=confirm-external-contractor-link]').click();await tick();
  assert.deepEqual(calls,[['1','678']]);
  assert.equal(gallery.open,false);
  assert.equal(gallery.hidden,true);
  assert.ok(root.querySelector('[data-order-id="678"]'));
});

test('mantém um único botão de anexos do pedido e habilita após anexar',async t=>{
  const calls=[];
  const {view,root,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:{pendingCount:0,totalMeasurements:10,orders:[
      {id:'626',description:'Detalhamento',total:0,status:'PENDENTE',launches:[],hasAttachments:false},
    ],partialMeasurements:[]}}}),
    loadOrderPdfAvailability:async()=>assert.fail('Pedido sem anexos não exige consulta'),
    uploadOrderAttachments:async (contract,id,files)=>{calls.push(['upload',contract,id,...files.map(file=>file.name)]);return files.length;},
    previewOrderAttachments:async (contract,id,options)=>{calls.push(['preview',contract,id,options.signal]);return true;},
  });
  await view.open();openContract(root.querySelector('.ccr-select-row'));
  const order=root.querySelector('[data-order-id="626"]'),header=order.querySelector('summary');
  const original=header.querySelector('[aria-label="Abrir anexos do pedido"]');
  assert.equal(header.querySelectorAll('.ccr-order-pdf').length,1);
  assert.equal(original.disabled,true);assert.equal(original.nextElementSibling.tagName,'STRONG');
  order.open=true;
  const form=order.querySelector('.ccr-order-attachments'),input=form.querySelector('input[type=file]');
  assert.equal(input.multiple,true);assert.equal(input.accept,'');
  Object.defineProperty(input,'files',{value:[{name:'A.pdf'},{name:'B.jpg'}],configurable:true});
  input.dispatchEvent(new dom.window.Event('change'));
  form.dispatchEvent(new dom.window.Event('submit',{cancelable:true}));await tick();
  assert.match(form.textContent,/2 arquivos anexados ao pedido/);
  assert.deepEqual(calls[0],['upload','1','626','A.pdf','B.jpg']);
  assert.equal(original.disabled,false);
  order.open=false;original.click();await tick();assert.equal(order.open,false);
  assert.deepEqual(calls[1].slice(0,3),['preview','1','626']);
  view.close();assert.equal(calls[1][3].aborted,true);
});

test('permite nova consulta de anexos do pedido após falha de autorização',async t=>{
  const prompts=[];
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:{totalMeasurements:0,orders:[
      {id:'626',description:'',total:0,launches:[],hasAttachments:true},
    ]}}}),
    loadOrderPdfAvailability:async(_ids,{interactive})=>{prompts.push(interactive);if(!interactive)throw Error('Autorização');return {'626':{original:true}};},
    previewOrderAttachments:async()=>true,
  });
  await view.open();openContract(root.querySelector('.ccr-select-row'));await tick();
  const original=root.querySelector('.ccr-order-pdf--original'),retry=root.querySelector('.ccr-order-pdf-retry');
  assert.equal(original.disabled,true);assert.equal(retry.hidden,false);retry.click();await tick();
  assert.deepEqual(prompts,[false,true]);assert.equal(original.disabled,false);assert.equal(retry.hidden,true);
});

test('edita o valor estimado sem expandir a medição e destaca os dois valores quando iguais',async t=>{
  const partial={id:'99',status:'ATIVO',startDate:'2026-08-10',total:180,paidTotal:120.5,estimatedValue:null};
  const summary=()=>structuredClone({orders:[],partialMeasurements:[partial],totalMeasurements:180,pendingCount:0,
    globalEstimatedValue:partial.estimatedValue ?? 0});
  const calls=[];
  const {view,root}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:summary()}}),
    loadMeasurementSummaries:async()=>({1:summary()}),
    savePartialEstimatedValue:async(contract,id,value,options)=>{
      calls.push([contract,id,value,options.previousValue]);
      partial.estimatedValue=value;
    },
  });
  await view.open();openContract(root.querySelector('.ccr-select-row'));
  const group=root.querySelector('[data-partial-id="99"]');
  const fields=()=>[...group.querySelectorAll('summary .ccr-order-field')].filter(field=>['Valor','Valor estimado'].includes(field.querySelector('.ccr-order-field-label').textContent));
  const edit=()=>group.querySelector('.ccr-estimate-edit');
  const editor=()=>root.querySelector('.ccr-partial-editor[open]');
  assert.deepEqual(fields().map(field=>field.querySelector('.ccr-order-field-label').textContent),['Valor','Valor estimado']);
  assert.deepEqual(fields().map(field=>field.querySelector('strong').textContent),['R$ 120,50','PENDENTE']);
  assert.ok(fields().every(field=>field.classList.contains('ccr-order-field--danger')));
  edit().click();
  assert.equal(group.open,false);
  editor().querySelector('[name=estimatedValue]').value='120,50';
  editor().querySelector('[aria-label="Cancelar"]').click();
  assert.deepEqual(calls,[]);
  edit().click();
  editor().querySelector('[name=estimatedValue]').value='120,50';
  editor().querySelector('[type=submit]').click();await tick();
  assert.deepEqual(calls,[['1','99',120.5,null]]);
  assert.equal(editor(),null);
  assert.match(root.querySelector('.ccr-contract-fields [data-column="globalEstimatedValue"]').textContent,/120,50/);
  assert.match(metric(root,'activeGlobalValue'),/120,50/);
  assert.ok(fields().every(field=>field.classList.contains('ccr-order-field--success')));
  edit().click();
  assert.equal(editor().querySelector('[name=estimatedValue]').value,'120,50');
  editor().querySelector('[name=estimatedValue]').value='121,00';
  editor().querySelector('[type=submit]').click();await tick();
  assert.ok(fields().every(field=>field.classList.contains('ccr-order-field--danger')));
  assert.match(root.querySelector('.ccr-contract-fields [data-column="globalEstimatedValue"]').textContent,/121,00/);
  assert.match(metric(root,'activeGlobalValue'),/121,00/);
});

test('edita observações e anexos pelo lápis e exibe número e observação no cabeçalho recolhido',async t=>{
  const calls=[];
  const partial={id:'99',status:'ATIVO',startDate:'2026-08-10',endDate:'',total:0,notes:'Anterior',hasAttachments:false};
  const final={...partial,id:'98',status:'FINALIZADO',notes:''};
  const order={id:'626',description:'Serviço',total:0,launches:[],measurementId:'99'};
  const summary=()=>structuredClone({orders:[order],partialMeasurements:[partial,final],totalMeasurements:0,pendingCount:0});
  let failUpload=true;
  const {view,root,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:summary()}}),
    loadMeasurementSummaries:async()=>({1:summary()}),
    savePartialMeasurementNotes:async(contract,id,text,options)=>{
      calls.push(['notes',contract,id,text,options.previousNotes]);partial.notes=text;return text;
    },
    uploadPartialMeasurementAttachments:async(contract,id,files)=>{
      calls.push(['upload',contract,id,files[0].name]);
      if (failUpload) throw new Error('Indisponível');
      return 1;
    },
    previewPartialMeasurementAttachments:async(contract,id)=>{calls.push(['open',contract,id]);return true;},
    finishPartialMeasurement:async()=>assert.fail('O lápis não finaliza a medição'),
  });
  await view.open();openContract(root.querySelector('.ccr-select-row'));
  const group=root.querySelector('[data-partial-id="99"]');
  const icon=()=>group.querySelector('.ccr-partial-attachment-icon');
  const identity=()=>icon().nextElementSibling;
  const observation=()=>identity().nextElementSibling;
  assert.equal(identity().querySelector('.ccr-order-field-label').textContent,'Medição');
  assert.equal(identity().querySelector('strong').textContent,'99');
  assert.equal(observation().querySelector('.ccr-order-field-label').textContent,'Observação');
  assert.equal(observation().querySelector('strong').textContent,'Anterior');
  assert.equal(root.querySelector('[data-partial-id="98"] summary .ccr-partial-note strong').textContent,'—');
  assert.equal(icon().disabled,true);
  const edit=()=>group.querySelector('.ccr-partial-edit');
  const editor=()=>root.querySelector('.ccr-partial-editor[open]');
  assert.equal(edit().nextElementSibling.textContent,'Finalizar medição');
  assert.ok(root.querySelector('[data-partial-id="98"] .ccr-partial-edit'));
  edit().click();
  assert.equal(group.open,false);
  assert.equal(editor().querySelectorAll('button').length,2);
  assert.equal(editor().querySelector('.ccr-order'),null);
  editor().querySelector('[name=measurementNotes]').value='Descartar';
  editor().querySelector('[aria-label="Cancelar"]').click();
  assert.equal(editor(),null);
  assert.deepEqual(calls,[]);
  edit().click();
  const notes=editor().querySelector('[name=measurementNotes]');
  assert.equal(notes.value,'Anterior');
  notes.value='Armação revisada';
  const files=editor().querySelector('[name=measurementAttachments]');
  Object.defineProperty(files,'files',{value:[{name:'Foto.jpg'}],configurable:true});
  assert.equal(files.multiple,true);
  files.form.querySelector('[type=submit]').click();await tick();
  assert.match(editor().textContent,/Submeta novamente/);
  assert.equal(group.open,false);
  assert.equal(observation().querySelector('strong').textContent,'Armação revisada');
  failUpload=false;
  files.form.querySelector('[type=submit]').click();await tick();
  assert.equal(editor(),null);
  assert.equal(group.open,false);
  assert.equal(icon().disabled,false);
  group.open=true;
  assert.equal(observation().querySelector('textarea,input,button'),null);
  assert.equal(observation().querySelector('strong').textContent,'Armação revisada');
  assert.equal(group.querySelectorAll('.ccr-partial-note').length,1);
  assert.ok(group.querySelector('[data-order-id="626"]'));
  icon().click();await tick();
  assert.equal(group.open,true);
  assert.deepEqual(calls,[['notes','1','99','Armação revisada','Anterior'],['upload','1','99','Foto.jpg'],
    ['upload','1','99','Foto.jpg'],['open','1','99']]);
  root.querySelector('.ccr-select-row').click();
  root.querySelector('.ccr-select-row').click();
  assert.equal(root.querySelector('[data-partial-id="99"] .ccr-partial-attachment-icon').disabled,false);
});

test('vincula descritivo externo diretamente à medição e troca o cartão pela baixa',async t=>{
  const calls=[];
  const provision={id:'provision:7',provisionId:'7',branch:'BH',supplier:'Loja externa',date:'2026-12-22',total:100,
    status:'PAGAMENTO PREVISTO',description:'',launches:[],provisions:[{id:'11',product:'Serviço',dueDate:'2026-12-22',total:100}]};
  const generated={id:'625',date:'2026-12-22',total:100,status:'PAGO',description:'',launches:[],measurementId:'98'};
  let settled=false;
  const summary=()=>({orders:calls.length?[settled?generated:{...provision,measurementId:'98'}]:[],
    partialMeasurements:[{id:'98',startDate:'2026-12-01',status:'ATIVO',total:calls.length?100:0}],
    totalMeasurements:calls.length?100:0,pendingCount:0,unresolvedLaunchIds:[]});
  const {view,root,dom}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[row(1)],measurementsByContract:{1:summary()}}),
    loadDetails:async()=>summary(),
    loadPendingPayments:async()=>({pending:[],linkedByContract:{},externalOrders:[]}),
    linkOrder:async()=>{},
    loadExternalProvisions:async()=>[provision,{...provision,id:'provision:8',provisionId:'8',branch:'SP'}],
    linkProvision:async(...args)=>{calls.push(args);return '98';},
    assignOrderToPartial:async()=>{},
  });
  await view.open();
  openContract(cell(root,'1','id').querySelector('button'));
  const actions=root.querySelector('.ccr-external-actions');
  assert.deepEqual([...actions.querySelectorAll('button')].map(button=>button.textContent),
    ['Vincular Pedido Externo','Vincular Descritivo Provisão Externo']);
  actions.lastElementChild.click();await tick();
  const gallery=root.querySelector('.ccr-external-orders');
  assert.equal(gallery.querySelectorAll('.ccr-external-order-option').length,1);
  gallery.querySelector('.ccr-external-order-option').click();
  const editor=root.querySelector('.ccr-partial-editor');
  assert.equal(editor.open,true);
  editor.querySelector('select').value='98';
  editor.querySelector('select').dispatchEvent(new dom.window.Event('change'));
  editor.querySelector('form').dispatchEvent(new dom.window.Event('submit',{cancelable:true}));
  await tick();await tick();
  assert.deepEqual(calls,[['1','provision:7',{measurementId:'98'}]]);
  const badge=root.querySelector('[data-partial-id="98"] .ccr-provision-badge');
  assert.equal(badge?.textContent,'DESCRITIVO PROVISÃO');
  assert.equal(badge.closest('details.ccr-provision').dataset.orderId,'provision:7');
  settled=true;
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();await tick();
  assert.equal(root.querySelector('.ccr-provision'),null);
  assert.ok(root.querySelector('[data-partial-id="98"] [data-order-id="625"]'));
});

test('abre o único contrato ativo após filtrar e permite recolher e atualizar',async t=>{
  const data={...snapshot(),measurementsByContract:{1:{orders:[],totalMeasurements:0},2:{orders:[],totalMeasurements:0},3:{orders:[],totalMeasurements:0}}};
  const {view,root}=setup(t,{loadOverview:async()=>data});
  await view.open();
  assert.equal(root.querySelector('.ccr-contract-disclosure'),null);
  change(root,'supplier','Ana');
  const toggle=()=>root.querySelector('[data-row-id="1"] button');
  assert.equal(toggle().getAttribute('aria-expanded'),'true');
  toggle().click();
  assert.equal(toggle().getAttribute('aria-expanded'),'false');
  root.querySelector('[aria-label^="Atualizar"]').click();await tick();
  assert.equal(toggle().getAttribute('aria-expanded'),'false');
  toggle().click();
  assert.equal(toggle().getAttribute('aria-expanded'),'true');
  change(root,'supplier','Beto');
  assert.equal(root.querySelector('[data-row-id="2"] button').getAttribute('aria-expanded'),'true');
});

test('abre os editores de IDs e anexos e mantém o total estimado calculado',async t=>{
  let contract=row(1);
  let files=['Contrato.pdf'];
  const calls=[];
  const {view,root,doc}=setup(t,{
    loadOverview:async()=>({...snapshot(),rows:[contract],documentAttachments:{[contract.contractDocumentId]:files.length>0},
      measurementsByContract:{'1':{orders:[],partialMeasurements:[],totalMeasurements:0}}}),
    saveContractField:async(id,field,expected,value)=>{
      assert.equal(id,'1');assert.equal(expected,contract[field]);
      calls.push([field,value]);contract={...contract,[field]:value};
    },
    manageContractDocument:async(id,field,documentId,operation,details)=>{
      assert.equal(id,'1');assert.equal(documentId,contract[field]);calls.push([field,documentId,operation]);
      if(operation==='delete') files=files.filter(name=>name!==details.name);
      return files;
    },
  });
  await view.open();
  const editor=root.querySelector('.ccr-field-editor');
  const activate=label=>root.querySelector(`[aria-label="Editar ${label}"]`).click();
  const submit=value=>{
    editor.querySelector('input').value=value;
    editor.querySelector('form').dispatchEvent(new doc.defaultView.Event('submit',{bubbles:true,cancelable:true}));
  };
  activate('ID CONTRATO');await tick();
  assert.match(editor.textContent,/Contrato.pdf/);
  assert.ok(editor.querySelector('[aria-label="＋ Adicionar anexos"]'));
  editor.querySelector('[aria-label="Excluir Contrato.pdf"]').click();
  editor.querySelector('[aria-label="Confirmar exclusão de Contrato.pdf"]').click();await tick();
  assert.match(editor.textContent,/Nenhum anexo/);
  submit('902');await tick();editor.querySelector('[aria-label="Fechar edição"]').click();await tick();
  assert.match(root.querySelector('[data-column="contractDocumentId"]').textContent,/902/);
  activate('ID ESTIMATIVA');await tick();submit('903');await tick();
  editor.querySelector('[aria-label="Fechar edição"]').click();await tick();
  assert.match(root.querySelector('[data-column="estimateDocumentId"]').textContent,/903/);
  assert.equal(root.querySelector('[aria-label="Editar VALOR GLOBAL ESTIMADO"]'),null);
  assert.match(metric(root,'activeGlobalValue'),/1\.200,50/);
});
