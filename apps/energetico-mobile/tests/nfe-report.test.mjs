import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { PDFDocument } from 'pdf-lib';
import { createAppController } from '../src/app-controller.js';
import { createConversationStore } from '../src/chat/conversation-store.js';
import { renderChatMarkup, commandFromTarget } from '../src/ui/chat-view.js';
import { projectNfeRows, invoiceXmlFacts } from '../src/chat/nfe-report-model.js';
import { createNfeOrderLink } from '../src/chat/nfe-order-link.js';
import { buildFilteredReportPdf } from '../src/chat/filtered-report-pdf.js';
import { createNfeReportView } from '../src/ui/nfe-report-view.js';
import { createSefazSyncMonitor } from '../src/chat/sefaz-sync-monitor.js';
import { decorateReportPrint } from '../src/ui/report-print.js';

test('NFE uses the DDA drawing and opens its own report from the home menu', () => {
  const dom = new JSDOM(renderChatMarkup({ sessionStatus:'authenticated', account:{ name:'Teste' }, messages:[
    { role:'assistant', type:'poll', question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',
      options:['PENDÊNCIAS','SUPRIMENTOS','FINANCEIRO','RECURSOS HUMANOS'].map((label,i) =>
        ({ id:['group_pending','group_supplies','group_financial','group_hr'][i], label })) },
  ] }));
  try {
    const doc = dom.window.document;
    const provisions = doc.querySelector('[data-action="open-pending-provisions"]');
    const nfe = doc.querySelector('[data-action="open-nfe-report"]');
    const dda = doc.querySelector('[data-action="open-dda-report"]');
    assert.equal(commandFromTarget(nfe)?.type, 'open-nfe-report');
    assert.equal(nfe.nextElementSibling, dda);
    assert.equal(nfe.querySelector('img').src, dda.querySelector('img').src);
    assert.equal(nfe.textContent, 'NFE');
    assert.equal(provisions.nextElementSibling.querySelector('button').dataset.action, 'open-commercial-receipts');
  } finally { dom.window.close(); }
});

test('NFE shortcut uses the authenticated fiscal source and ends its session at logout', async t => {
  const handlers = new Map(), opens = [], kinds = [];
  let sessionCheck, destroyed = false, reportMonitor;
  const monitor = { resume:async () => {}, destroy(){} };
  const view = {
    render(){}, focusComposer(){}, destroy(){},
    on(type, handler){ handlers.set(type, handler); return () => handlers.delete(type); },
  };
  const controller = createAppController({
    store:createConversationStore(), view,
    auth:{ initialize:async () => ({ homeAccountId:'nfe-test', name:'Teste' }), signOut:async () => {} },
    client:{ sendText:async () => ({ status:'processed', messages:[] }), refreshSefaz(){},
      getSefazRefreshStatus(){}, getSefazRefreshPending(){}, acknowledgeSefazRefresh(){} },
    sefazSyncSessionFactory:() => monitor,
    native:{ importSharedItems:async () => [] },
    registrationGalleryDataFactory:async ({kind,assertSession}) => { kinds.push(kind); sessionCheck = assertSession; return {}; },
    nfeReportFactory:async ({syncMonitor}) => {
      reportMonitor = syncMonitor;
      return { open(){ opens.push('NFE'); }, close(){}, destroy(){ destroyed = true; } };
    },
    pendingProvisionAttachmentsDataFactory:async () => ({ loadUpcomingPayments:async () => [] }),
    pendingConstructionDiaryDataFactory:async () => ({ loadPending:async () => [] }),
    diaryFieldVisitDataFactory:async () => ({ load:async () => [] }),
  });
  t.after(() => controller.stop());
  await controller.start();
  await handlers.get('open-nfe-report')?.({ type:'open-nfe-report' });
  assert.deepEqual(opens, ['NFE']);
  assert.deepEqual(kinds, ['notas_fiscais_sefaz']);
  assert.equal(reportMonitor, monitor);
  assert.doesNotThrow(sessionCheck);
  await handlers.get('sign-out')({ type:'sign-out' });
  assert.equal(destroyed, true);
  assert.throws(sessionCheck);
});

const key = '1'.repeat(44);

test('native shares captured by an open proposal bypass general uploads even if the screen closes during import', async t => {
  const handlers=new Map(), store=createConversationStore(), received=[], uploaded=[];
  let resume, receiver=null, completeImport, calls=0;
  const file=new File(['photo'],'encaminhado.jpg'); Object.defineProperty(file,'sourceId',{value:'proposal-share-1'});
  const controller=createAppController({store,
    view:{render(){},focusComposer(){},destroy(){},on(type,fn){handlers.set(type,fn);return ()=>{};}},
    auth:{initialize:async()=>({homeAccountId:'nfe-test'}),signOut:async()=>{}},
    client:{sendText:async()=>({status:'processed',messages:[]}),sendFile:async value=>{uploaded.push(value);return {};},refreshSefaz(){},getSefazRefreshStatus(){},getSefazRefreshPending(){},acknowledgeSefazRefresh(){}},
    native:{onResume:async fn=>{resume=fn;return ()=>{};},importSharedItems:async()=>{calls++;return calls===1?[]:await new Promise(resolve=>{completeImport=resolve;});}},
    sefazSyncSessionFactory:()=>({resume:async()=>{},destroy(){}}),
    registrationGalleryDataFactory:async()=>({}),
    nfeReportFactory:async()=>({open(){receiver=files=>received.push(...files);},captureAttachmentReceiver:()=>receiver,close(){receiver=null;},destroy(){}}),
    pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),
    pendingConstructionDiaryDataFactory:async()=>({loadPending:async()=>[]}),diaryFieldVisitDataFactory:async()=>({load:async()=>[]}),
  });
  t.after(()=>controller.stop());await controller.start();await handlers.get('open-nfe-report')({type:'open-nfe-report'});
  const activation=resume();await new Promise(resolve=>setImmediate(resolve));receiver=null;completeImport([file]);await activation;
  assert.deepEqual(received,[file]);assert.deepEqual(store.getState().pendingFiles,[]);assert.deepEqual(uploaded,[]);
});

test('cold-start proposal shares stay out of general attachments and restore to their original invoice',async t=>{
  const handlers=new Map(),store=createConversationStore();let attachmentPort;
  const file=new File(['preserved'],'restored.jpg');Object.defineProperties(file,{sourceId:{value:'durable-share'},proposalDestination:{value:JSON.stringify({account:'nfe-test',invoice:'invoice-key'})}});
  const controller=createAppController({store,
    view:{render(){},focusComposer(){},destroy(){},on(type,fn){handlers.set(type,fn);return ()=>{};}},
    auth:{initialize:async()=>({homeAccountId:'nfe-test'})},
    client:{sendText:async()=>({status:'processed',messages:[]}),refreshSefaz(){},getSefazRefreshStatus(){},getSefazRefreshPending(){},acknowledgeSefazRefresh(){}},
    native:{importSharedItems:async()=>[file]},sefazSyncSessionFactory:()=>({resume:async()=>{},destroy(){}}),
    registrationGalleryDataFactory:async()=>({}),nfeReportFactory:async({proposalAttachments})=>{attachmentPort=proposalAttachments;return {open(){},close(){},destroy(){}};},
    pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),pendingConstructionDiaryDataFactory:async()=>({loadPending:async()=>[]}),diaryFieldVisitDataFactory:async()=>({load:async()=>[]}),
  });
  t.after(()=>controller.stop());await controller.start();assert.deepEqual(store.getState().pendingFiles,[]);
  await handlers.get('open-nfe-report')({type:'open-nfe-report'});
  const [restored]=await attachmentPort.load({key:'invoice-key'});
  assert.equal(await restored.text(),'preserved');assert.equal(restored.sourceId,'durable-share');assert.equal(attachmentPort.hasPending({key:'invoice-key'}),true);
});

test('a proposal share read interrupted by logout remains available after login to its owning account',async t=>{
  const handlers=new Map(),store=createConversationStore();let resume,complete,port,reads=0;
  const owner={homeAccountId:'nfe-owner'};
  const file=new File(['original'],'owned.jpg');Object.defineProperties(file,{sourceId:{value:'logout-proposal-share'},proposalDestination:{value:JSON.stringify({account:'nfe-owner',invoice:'owned-invoice'})}});
  const controller=createAppController({store,view:{render(){},focusComposer(){},destroy(){},on(type,fn){handlers.set(type,fn);return ()=>{};}},
    auth:{initialize:async()=>owner,signIn:async()=>owner,signOut:async()=>{}},
    client:{sendText:async()=>({status:'processed',messages:[]}),refreshSefaz(){},getSefazRefreshStatus(){},getSefazRefreshPending(){},acknowledgeSefazRefresh(){}},
    native:{onResume:async fn=>{resume=fn;return ()=>{};},importSharedItems:async()=>{reads++;if(reads===1)return [];if(reads===2)return new Promise(resolve=>{complete=resolve;});return [file];}},
    sefazSyncSessionFactory:()=>({resume:async()=>{},destroy(){}}),registrationGalleryDataFactory:async()=>({}),nfeReportFactory:async({proposalAttachments})=>{port=proposalAttachments;return {open(){},close(){},destroy(){}};},
    pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),pendingConstructionDiaryDataFactory:async()=>({loadPending:async()=>[]}),diaryFieldVisitDataFactory:async()=>({load:async()=>[]}),
  });
  t.after(()=>controller.stop());await controller.start();const reading=resume();await new Promise(resolve=>setImmediate(resolve));
  await handlers.get('sign-out')({type:'sign-out'});complete([file]);await reading;
  await handlers.get('sign-in')({type:'sign-in'});await handlers.get('open-nfe-report')({type:'open-nfe-report'});
  const files=await port.load({key:'owned-invoice'});assert.equal(files.length,1);assert.equal(await files[0].text(),'original');assert.deepEqual(store.getState().pendingFiles,[]);
});
const serviceKey = '2'.repeat(50);
const xmlUrl = 'https://example.sharepoint.com/fiscal/nota.xml';
const pdfName = `DANFE-${key}-deadbeefdeadbeef.pdf`;
const invoice = { id:'10', fields:{
  MODELO:'55', CHAVE_ACESSO:key, XML_URL:{ Url:xmlUrl }, DANFE_URL:{ Url:`https://example.sharepoint.com/Attachments/10/${pdfName}` },
  Title:'ELÉTRICA TESTE LTDA', STATUS_IMPORTACAO:'XML_COMPLETO', SITUACAO:'AUTORIZADA', DIRECAO:'ENTRADA',
  DATA_EMISSAO:'2026-11-07T02:51:00Z', DATA_EMISSAO_ORIGINAL:'2026-11-06T23:51:00-03:00', NUMERO_NOTA:'140',
  STATUS_RETENCOES:'RETENCAO_INFORMADA_XML', IRRF_RETIDO:15, TOTAL_RETIDO:15, VALOR_TOTAL_NOTA:1500,
  OBSERVACOES_NOTA:'CNO 90.025.44060/72',
} };
const serviceXml = code => `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${serviceKey}">
  <DPS><infDPS><prest><regTrib><opSimpNac>2</opSimpNac></regTrib></prest>
  <serv><obra><cObra>${code}</cObra></obra></serv>
  <valores><trib><tribMun><tpRetISSQN>3</tpRetISSQN></tribMun></trib></valores>
  </infDPS></DPS></infNFSe></NFSe>`;
const issuerXml = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${key}">
  <emit><CRT>4</CRT></emit></infNFe></NFe></nfeProc>`;

test('the report sync button queues SEFAZ once and refreshes the same view after fiscal completion', async t => {
  const dom = new JSDOM('<body/>', { url:'https://fixture.test' });
  const { document, Event } = dom.window;
  const calls = [], snapshots = [];
  const id = 'a'.repeat(32);
  const startedUtc = '2026-11-10T20:00:00Z';
  const succeeded = { status:'succeeded', documents:0 };
  let receipt = { requestId:id, startedUtc, status:'waiting', sources:{
    NFE:{ status:'waiting', code:'COOLDOWN', nextAllowedAt:'2026-11-10T21:00:00Z' },
    CTE:succeeded, NFSE:succeeded,
  } };
  const monitor = createSefazSyncMonitor({
    accountKey:'report-test', storage:dom.window.localStorage, randomId:() => id,
    schedule:() => 0, cancel(){},
    client:{
      async refreshSefaz({requestId}) { calls.push(requestId); return receipt; },
      async getSefazRefreshStatus() { return receipt; },
      async getSefazRefreshPending() { return { status:'pending', requests:[] }; },
    },
  });
  const report = createNfeReportView({ document, syncMonitor:monitor, data:{
    async loadSnapshot({ refresh }) {
      snapshots.push(refresh);
      const rows = refresh ? [{ ...invoice, fields:{ ...invoice.fields, NUMERO_NOTA:'141' } }] : [invoice];
      return { rows };
    },
    downloadDocument:async () => new Blob([issuerXml]),
  } });
  t.after(() => { report.destroy(); monitor.destroy(); dom.window.close(); });
  await report.open();
  assert.deepEqual(calls, []);
  const search = report.element.querySelector('input[type=search]');
  search.value = 'elétrica';
  search.dispatchEvent(new Event('input'));
  const refresh = report.element.querySelector('.pl-refresh');
  refresh.click();
  refresh.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [id]);
  assert.deepEqual(snapshots, [false]);
  assert.equal(refresh.disabled, true);
  const status = report.element.querySelector('[data-report-refresh-status]');
  const progress = report.element.querySelector('.nfe-sync-feedback');
  assert.equal(status.dataset.reportRefreshStatus, 'waiting');
  assert.match(status.textContent, /AGUARDANDO NOVA TENTATIVA/);
  assert.match(progress.textContent, /NF-e: aguardando o intervalo obrigatório.*18:00/);
  assert.match(progress.textContent, /A consulta será retomada automaticamente/);
  assert.match(report.element.querySelector('tbody').textContent, /140/);

  receipt = { ...receipt, sources:{ ...receipt.sources,
    NFSE:{ status:'waiting', code:'SYNC_FAILED', nextAllowedAt:'2026-11-10T21:04:00Z' },
  } };
  await monitor.resume();
  assert.equal(status.dataset.reportRefreshStatus, 'error');
  assert.match(status.textContent, /ERRO AO ATUALIZAR.*NFS-e nacional/);
  assert.doesNotMatch(status.textContent, /· NF-e/);
  assert.match(progress.textContent, /NFS-e nacional: consulta ou entrega não concluída.*18:04/);
  assert.match(progress.textContent, /A consulta será retomada automaticamente/);
  assert.equal(refresh.disabled, true);

  receipt = { ...receipt, sources:{ ...receipt.sources,
    CTE:{ status:'failed', code:'INCOMPLETE' },
  } };
  await monitor.resume();
  assert.equal(status.dataset.reportRefreshStatus, 'error');
  assert.match(status.textContent, /CT-e, NFS-e nacional/);

  receipt = { ...receipt, sources:{ ...receipt.sources, CTE:succeeded,
    NFSE:{ status:'waiting', code:'DELIVERY_PENDING', nextAllowedAt:'2026-11-10T21:05:00Z' },
  } };
  await monitor.resume();
  assert.equal(status.dataset.reportRefreshStatus, 'waiting');
  assert.doesNotMatch(status.textContent, /ERRO|NFS-e nacional/);

  receipt = { ...receipt, status:'running', sources:{ ...receipt.sources, NFE:{ status:'running' } } };
  await monitor.resume();
  assert.equal(status.dataset.reportRefreshStatus, 'pending');
  assert.equal(progress.hidden, true);

  receipt = { requestId:id, startedUtc, status:'partial', completedUtc:'2026-11-10T21:01:00Z',
    sources:{ NFE:{ status:'succeeded', documents:1 }, CTE:succeeded, NFSE:{ status:'failed', code:'SYNC_FAILED' } } };
  await monitor.resume();
  assert.deepEqual(snapshots, [false, true]);
  assert.equal(search.value, 'elétrica');
  assert.equal(refresh.disabled, false);
  assert.equal(status.dataset.reportRefreshStatus, 'error');
  assert.match(status.textContent, /ERRO AO ATUALIZAR.*NFS-e nacional/);
  assert.match(report.element.querySelector('tbody').textContent, /141/);
});

test('the CNO Divergente filter groups conflicting and incomplete CNOs while keeping row diagnoses', async t => {
  const dom = new JSDOM('<body/>');
  const document = dom.window.document;
  const rows = [
    { ...invoice, fields:{ ...invoice.fields, OBSERVACOES_NOTA:'CNO: 90.025.4406/72 RUA FICTÍCIA 134' } },
    { id:'9', fields:{ ...invoice.fields, OBSERVACOES_NOTA:'' } },
    { id:'8', fields:{ ...invoice.fields, OBSERVACOES_NOTA:'CNO: 90.025.44069/72' } },
    { ...invoice, id:'7' },
  ];
  const report = createNfeReportView({ document, data:{ loadSnapshot:async () => ({ rows }) } });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  const filter = document.querySelector('select[name="cno"]');
  const select = value => {
    filter.value = value;
    filter.dispatchEvent(new dom.window.Event('change'));
    return [...document.querySelectorAll('[data-invoice-id]')].map(row => row.dataset.invoiceId).sort();
  };
  assert.deepEqual(select('conflict'), ['10', '8']);
  assert.deepEqual([...filter.options].map(option => option.textContent), ['Todas', 'CNO correta', 'CNO Divergente', 'Sem CNO']);
  assert.match(document.querySelector('[data-invoice-id="10"] [data-tone="invalid"]')?.textContent ?? '', /CNO inválido.*90\.025\.4406\/72/);
  assert.match(document.querySelector('[data-invoice-id="8"] [data-tone="conflict"]')?.textContent ?? '', /CNO divergente.*90\.025\.44069\/72/);
  assert.deepEqual(select('missing'), ['9']);
  assert.deepEqual(select('valid'), ['7']);
});

test('fiscal rows follow the original emission calendar and distinguish incomplete XML', () => {
  const [pending, complete, noRetention] = projectNfeRows([
    invoice,
    { id:'11', fields:{ ...invoice.fields, TIPO_FISCAL:'NFS-e', DATA_EMISSAO_ORIGINAL:'2026-11-07',
      STATUS_IMPORTACAO:'RESUMO', OBSERVACOES_NOTA:'', CHAVE_ACESSO:serviceKey } },
    { id:'9', fields:{ MODELO:'55', DATA_EMISSAO:'2026-11-06T22:00:00-03:00',
      STATUS_IMPORTACAO:'XML_COMPLETO', STATUS_RETENCOES:'NAO_INFORMADA_XML' } },
    { id:'12', fields:{ MODELO:'99', DATA_EMISSAO:'2026-11-09' } },
  ]);
  assert.deepEqual([pending.id, complete.id, noRetention.id], ['11','10','9']);
  assert.deepEqual([pending.retention, pending.cnoState, pending.total, pending.xmlUrl], ['unknown','unknown',null,'']);
  assert.deepEqual([complete.date, complete.retention, complete.withholding.total, complete.cnoState], ['2026-11-06','yes',15,'valid']);
  assert.deepEqual([noRetention.retention, noRetention.cnoState], ['no','missing']);
});

test('the unfiltered report includes freight documents and opens their exact DACTE', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document, Event } = dom.window;
  const freightPdf = `DACTE-${'3'.repeat(44)}-deadbeefdeadbeef.pdf`;
  const rows = [invoice, { id:'12', fields:{
    MODELO:'57', Title:'TRANSPORTADORA TESTE LTDA', NUMERO_NOTA:'124',
    DATA_EMISSAO_ORIGINAL:'2026-11-06T23:58:00-03:00', STATUS_IMPORTACAO:'XML_COMPLETO',
    CHAVE_ACESSO:'3'.repeat(44), VALOR_TOTAL_NOTA:460,
    DANFE_URL:`https://example.sharepoint.com/Attachments/12/${freightPdf}`,
  } }];
  const downloads = [];
  const panel = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows }),
    downloadDocument:async () => new Blob([issuerXml]),
    listAttachments:async () => [{ fileName:pdfName }, { fileName:freightPdf }],
    downloadAttachment:async (id, name) => { downloads.push([id, name]); },
  }, openMediaCollection:async (items, options) => {
    await items[0].source();
    options.onClose();
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  const ids = () => [...panel.element.querySelectorAll('tbody tr')].map(row => row.dataset.invoiceId);
  assert.deepEqual(ids(), ['12', '10']);
  assert.deepEqual([...panel.element.querySelectorAll('.nfe-metrics > :not([hidden]) dd')].map(node => node.textContent.replace(/\s/g, ' ')),
    ['2', 'R$ 1.960,00', '06/11/2026', '2', '—']);

  const selector = panel.element.querySelector('select[name="document"]');
  selector.value = 'CT-e';
  assert.equal(selector.value, 'CT-e');
  selector.dispatchEvent(new Event('change'));
  assert.deepEqual(ids(), ['12']);
  const pdf = panel.element.querySelector('[data-invoice-id="12"] button.nfe-pdf');
  assert.match(pdf.getAttribute('aria-label'), /Abrir DACTE.*124/);
  pdf.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(downloads, [['12', freightPdf]]);

  const print = await panel.capturePrint({ title:'Documentos filtrados' });
  const table = print.pages[0].blocks.find(block => block.type === 'table');
  assert.match(JSON.stringify(table.rows), /CT-e.*124.*TRANSPORTADORA TESTE LTDA/);
  assert.doesNotMatch(JSON.stringify(table.rows), /ELÉTRICA TESTE LTDA/);
});

test('CT-e shows and filters the CNO supplied after a semicolon in its observations', async t => {
  const dom = new JSDOM('<main/>');
  const fields = {
    MODELO:'57', STATUS_IMPORTACAO:'XML_COMPLETO', NUMERO_NOTA:'1246',
    OBSERVACOES_NOTA:'CNO; 90.025.44060/72 RUA FICTICIA NUMERO 134',
  };
  assert.equal(projectNfeRows([{ id:'161', fields }])[0].cnoState, 'valid');
  const panel = createNfeReportView({ document:dom.window.document, data:{
    loadSnapshot:async () => ({ rows:[{ id:'161', fields }] }),
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  assert.equal(panel.element.querySelector('tbody tr').cells[6].textContent, 'CNO consta90.025.44060/72');
  const filter = panel.element.querySelector('[name="cno"]');
  for (const [status, count] of [['valid', 1], ['missing', 0], ['conflict', 0]]) {
    filter.value = status;
    filter.dispatchEvent(new dom.window.Event('change'));
    await panel.capturePrint({ title:'CNO no CT-e' });
    assert.equal(panel.element.querySelectorAll('tbody tr[data-invoice-id]').length, count);
  }
});

test('CT-e can link to an existing order and change that link', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document } = dom.window;
  const freight = { id:'12', fields:{ MODELO:'57', Title:'TRANSPORTADORA TESTE LTDA', NUMERO_NOTA:'124',
    DATA_EMISSAO_ORIGINAL:'2026-11-06', STATUS_IMPORTACAO:'XML_COMPLETO', VALOR_TOTAL_NOTA:460 } };
  const orders = [
    { id:'37', fields:{ FORNECEDOR:freight.fields.Title, VALORTOTAL:460 } },
    { id:'38', fields:{ FORNECEDOR:'Outro fornecedor', VALORTOTAL:470 } },
  ];
  const writes = [];
  const repository = {
    resolveList:async (_site, [name]) => ({ status:'resolved', id:name }),
    getItems:async () => orders,
    getItem:async (site, _list, id) => site === 'personal' ? orders.find(order => order.id === id) :
      { ...freight, eTag:'"v' + writes.length + '"' },
    async updateItem(site, list, id, fields, { eTag }) {
      writes.push([site, list, id, fields, eTag]);
      Object.assign(freight.fields, fields);
      return freight;
    },
  };
  const report = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:[invoice, freight] }),
    orderLink:createNfeOrderLink({ repository }),
    proposal:{},
  } });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  const row = () => report.element.querySelector('[data-invoice-id="12"]');
  const tick = () => new Promise(resolve => setImmediate(resolve));

  for (const [orderId, previous] of [['37', ''], ['38', '37']]) {
    assert.equal(row().querySelector('.nfe-link-propose'), null);
    const pencil = row().querySelector('.nfe-link button');
    assert.ok(pencil && !pencil.disabled, 'CT-e deve ter um lápis clicável');
    pencil.click();
    await tick();
    const picker = report.element.querySelector('.dda-provision-dialog');
    assert.equal(picker.querySelector('[data-nfe-propose-launch]'), null);
    assert.equal(picker.querySelector('input:checked')?.value || '', previous);
    assert.equal(writes.length, previous ? 1 : 0);
    picker.querySelector('input[value="' + orderId + '"]').click();
    picker.querySelector('.dda-provision-save').click();
    document.querySelector('[data-edit-review-confirm]').click();
    await tick();
    assert.equal(row().querySelector('.nfe-link-linked').textContent, 'ID ' + orderId);
    picker.querySelector('.gallery-record-dialog-button').click();
  }

  assert.deepEqual(writes, [
    ['company','NOTAS_FISCAIS_SEFAZ','12',{ IDPEDIDO:37 },'"v0"'],
    ['company','NOTAS_FISCAIS_SEFAZ','12',{ IDPEDIDO:38 },'"v1"'],
  ]);
  report.close();
  await report.open();
  assert.equal(row().querySelector('.nfe-link-linked').textContent, 'ID 38');
});

test('supplier regime comes from the issuer of the matching fiscal XML', () => {
  const dom = new JSDOM();
  try {
    const { DOMParser } = dom.window;
    const parse = (xml, type = 'NF-e', id = key) => invoiceXmlFacts(xml, {type, key:id}, DOMParser)?.regime || '';
    assert.equal(parse(issuerXml), 'MEI');
    assert.equal(parse(issuerXml, 'NF-e', '3'.repeat(44)), '');
    assert.equal(parse(issuerXml.replace('<emit>', '<dest>').replace('</emit>', '</dest>')), '');
    const service = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${serviceKey}">
      <DPS><infDPS><prest><regTrib><opSimpNac>3</opSimpNac></regTrib></prest></infDPS></DPS></infNFSe></NFSe>`;
    assert.equal(parse(service, 'NFS-e', serviceKey), 'Simples Nacional · ME/EPP');
    assert.equal(parse('<!DOCTYPE NFe>' + issuerXml), '');
  } finally { dom.window.close(); }
});

test('NFS-e reads a CNO/CEI and declared ISS retention even if missing from the SharePoint projection', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const services = ['900254406072','123456789012'].map((code, index) => ({
    id:String(index + 1), fields:{ TIPO_FISCAL:'NFS-e', CHAVE_ACESSO:serviceKey, XML_URL:`${xmlUrl}?${code}`,
      STATUS_IMPORTACAO:'XML_COMPLETO', STATUS_RETENCOES:'NAO_INFORMADA_XML' },
  }));
  const panel = createNfeReportView({ document:dom.window.document, data:{
    loadSnapshot:async () => ({ rows:services }),
    downloadDocument:async url => new Blob([serviceXml(url.split('?').at(-1))]),
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  await new Promise(resolve => setImmediate(resolve));
  const note = id => panel.element.querySelector(`[data-invoice-id="${id}"]`).textContent;
  assert.match(note('1'), /MEI.*Retenção informada.*CNO consta.*90\.025\.44060\/72/);
  assert.match(note('2'), /Retenção informada.*CNO\/CEI informado.*123456789012/);
});

test('report shows fiscal facts, filters by supplier and opens the exact DANFE followed by its correction PDFs', async t => {
  const dom = new JSDOM('<main id="app"><button data-action="open-nfe-report">NFE</button></main>');
  const { document } = dom.window;
  const opener = document.querySelector('button');
  const downloads = [];
  const firstCorrection = `CCe-${key}-110110-01.pdf`;
  const secondCorrection = `CCe-${key}-110110-02.pdf`;
  const panel = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:[invoice] }),
    downloadDocument:async () => new Blob([issuerXml]),
    listAttachments:async (id, { refresh }) => {
      assert.equal(id, '10');
      assert.equal(refresh, true);
      return ['Outra-nota.pdf', secondCorrection, pdfName, firstCorrection, firstCorrection.toUpperCase(),
        firstCorrection.replace(key, '3'.repeat(44)), firstCorrection.replace('.pdf', '.xml')].map(fileName => ({ fileName }));
    },
    downloadAttachment:async (id, name) => { downloads.push([id, name]); },
  }, openMediaCollection:async (items, options) => {
    for (const item of items) await item.source();
    options.onClose();
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  opener.focus();
  await panel.open();
  await new Promise(resolve => setImmediate(resolve));
  const root = panel.element;
  const row = root.querySelector('table tbody tr');
  assert.match(row.textContent, /ELÉTRICA TESTE LTDA.*06\/11\/2026.*MEI.*Retenção informada.*CNO consta/);
  const pdf = row.querySelector('button.nfe-pdf');
  assert.ok(row.cells[0].contains(pdf));
  assert.equal(root.querySelector('.nfe-metrics').nextElementSibling.className, 'nfe-feedback');
  assert.equal(pdf.getAttribute('aria-label'), 'Abrir DANFE da nota 140');
  assert.equal(pdf.querySelector('svg[aria-hidden="true"] text')?.textContent, 'PDF');
  pdf.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(downloads, [['10', pdfName], ['10', firstCorrection], ['10', secondCorrection]]);
  const search = root.querySelector('input');
  search.value = 'eletrica';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.ok(root.querySelector('table tbody tr'));
  search.value = 'empresa inexistente';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(root.querySelector('table tbody tr'), null);
  panel.close();
  assert.equal(document.activeElement, opener);
  assert.equal(document.getElementById('app').inert, false);
});

for (const type of ['NF-e', 'NFS-e']) test(`${type} viewer includes correlated DDA installments and refreshes them on reopening`, async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const correction = `CCe-${key}-110110-01.pdf`;
  const firstDda = 'DDA-2-Espelho_DDA_0123456789abcdef.pdf';
  const secondDda = 'DDA-10-Espelho_DDA_fedcba9876543210.pdf';
  const lateDda = 'DDA-11-Espelho_DDA_1111111111111111.pdf';
  const attachments = [secondDda, firstDda, pdfName, correction, firstDda,
    'DDA-0-Espelho_DDA_0123456789abcdef.pdf', 'DDA-3-Espelho_DDA_0123456789abcdef.pdf.xml',
    'DDA-3-Espelho_DDA_0123456789abcdeg.pdf', 'Espelho_DDA_0123456789abcdef.pdf',
    'FISCAL-NFe-outra-nota.pdf', 'Outro.pdf'];
  const downloads = [], shown = [];
  let collectionOptions;
  const panel = createNfeReportView({ document:dom.window.document, data:{
    loadSnapshot:async () => ({ rows:[{ ...invoice, fields:{ ...invoice.fields,
      TIPO_FISCAL:type, CHAVE_ACESSO:type === 'NF-e' ? key : serviceKey,
      XML_URL:'', STATUS_IMPORTACAO:'RESUMO' } }] }),
    listAttachments:async (id, options) => {
      assert.equal(id, '10');
      assert.equal(options.refresh, true);
      assert.equal(options.signal.aborted, false);
      return attachments.map(fileName => ({ fileName }));
    },
    downloadAttachment:async (id, name, options) => { downloads.push({ id, name, signal:options.signal }); },
  }, openMediaCollection:async (items, options) => { shown.push(items); collectionOptions = options; } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  for (let opening = 0; opening < 2; opening++) {
    panel.element.querySelector('button.nfe-pdf').click();
    await new Promise(resolve => setImmediate(resolve));
    const expected = [pdfName, ...(type === 'NF-e' ? [correction] : []), firstDda, secondDda,
      ...(opening ? [lateDda] : [])];
    assert.deepEqual(shown[opening].map(item => item.fileName), expected);
    assert.equal(downloads.length, opening, 'files are downloaded only when requested');
    const requestedSignal = new AbortController().signal;
    await shown[opening].at(-1).source({ signal:requestedSignal });
    assert.deepEqual(downloads.at(-1), { id:'10', name:expected.at(-1), signal:requestedSignal });
    collectionOptions.onClose();
    await new Promise(resolve => setImmediate(resolve));
    attachments.push(lateDda);
  }
});

test('a registered CC-e stays accessible in the report while the DANFE is pending', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const fileName = `CCe-${key}-110110-01.pdf`;
  const fields = { ...invoice.fields, DANFE_URL:'', STATUS_IMPORTACAO:'EVENTO_SEM_XML',
    CARTAS_CORRECAO_JSON:JSON.stringify({ version:1, key, events:[{
      eventId:`ID110110${key}01`, sequence:1, eventType:'110110', cStat:'135', protocol:'1'.repeat(15),
      correction:'Corrigir a descrição do material.', issuedAt:'2026-11-07T08:00:00-03:00',
      xmlSha256:'a'.repeat(64), pdfSha256:'b'.repeat(64), fileName,
    }] }),
  };
  const shown = [];
  const panel = createNfeReportView({ document:dom.window.document, data:{
    loadSnapshot:async () => ({ rows:[{ id:'10', fields }] }),
    listAttachments:async () => [{ fileName }],
    downloadAttachment:async (id, name) => { shown.push([id, name]); },
  }, openMediaCollection:async (items, options) => {
    await items[0].source();
    options.onClose();
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  const row = panel.element.querySelector('tbody tr');
  assert.match(row.textContent, /1 CC-e/);
  row.querySelector('button.nfe-pdf').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(shown, [['10', fileName]]);
});

test('NFE printer captures all filtered pages with XML facts and preserves the page in view', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const rows = Array.from({ length:13 }, (_, i) => ({ ...invoice, id:String(i + 1),
    fields:{ ...invoice.fields, Title:`Fornecedor ${i + 1}`, NUMERO_NOTA:String(100 + i),
      SITUACAO:i === 11 ? 'CANCELADA' : 'AUTORIZADA', STATUS_IMPORTACAO:i === 12 ? 'RESUMO' : 'XML_COMPLETO' } }));
  rows.push({ id:'14', fields:{ ...invoice.fields, TIPO_FISCAL:'NFS-e', Title:'Serviço fora do filtro' } });
  let resolvePreview;
  const preview = new Promise(resolve => { resolvePreview = resolve; });
  const panel = decorateReportPrint(createNfeReportView({ document:dom.window.document, data:{
    loadSnapshot:async () => ({ rows }), downloadDocument:async () => new Blob([issuerXml]),
  } }), {
    action:'open-nfe-report', loadLogo:async () => new Uint8Array(), buildPdf:async snapshot => snapshot,
    previewMedia:resolvePreview,
  });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  const { element } = panel;
  const type = element.querySelector('select');
  type.value = 'NF-e';
  type.dispatchEvent(new dom.window.Event('change'));
  const measures = [...element.querySelectorAll('.nfe-metrics > :not([hidden]) dd')].map(node => node.textContent.replace(/\s/g, ' '));
  assert.deepEqual(measures, ['13', 'R$ 16.500,00', '06/11/2026', '12', '—']);
  element.querySelector('.nfe-pager button:last-child').click();
  const currentRow = element.querySelector('tbody tr');
  assert.equal(currentRow.dataset.invoiceId, '1');
  element.querySelector('[data-action="print-report-pdf"]').click();
  const snapshot = await preview;
  const table = snapshot.pages[0].blocks.find(block => block.type === 'table');
  assert.equal(snapshot.title, 'Relatório de notas fiscais');
  assert.equal(table.rows.length, 14);
  assert.match(JSON.stringify(table.rows.at(-1)), /Fornecedor 1.*MEI/);
  assert.doesNotMatch(JSON.stringify(table), /Serviço fora do filtro/);
  assert.equal(element.querySelector('tbody tr'), currentRow);
  const pdf = await buildFilteredReportPdf(snapshot);
  assert.equal(pdf.type, 'application/pdf');
  assert.ok((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount() > 0);
});

test('invoice status starts at Todas and filters the report, search results and print', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document, Event } = dom.window;
  const situations = ['CANCELADA', 'AUTORIZADA', '', ...Array(10).fill('AUTORIZADA'), 'SUBSTITUIDA'];
  const rows = situations.map((situation, index) => ({
    id:String(index + 1),
    fields:{ ...invoice.fields, Title:index < 2 || situation === 'SUBSTITUIDA' ? 'Fornecedor Alvo' : 'Outro fornecedor',
      NUMERO_NOTA:String(101 + index), SITUACAO:situation },
  }));
  const panel = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows }),
    downloadDocument:async () => new Blob([issuerXml]),
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  const { element } = panel;
  const status = element.querySelector('select[name="status"]');
  const ids = () => [...element.querySelectorAll('tbody tr')].map(row => row.dataset.invoiceId);
  const choose = value => {
    status.value = value;
    status.dispatchEvent(new Event('change'));
  };

  assert.ok(status);
  assert.deepEqual([...status.options].map(option => option.textContent), ['Todas', 'Ativas', 'Canceladas']);
  assert.equal(status.selectedOptions[0].textContent, 'Todas');
  assert.equal(ids().length, 12);
  element.querySelector('.nfe-pager button:last-child').click();
  assert.deepEqual(ids(), ['2', '1']);

  choose('AUTORIZADA');
  assert.equal(ids().length, 12);
  assert.ok(ids().includes('2') && ids().includes('3'));
  assert.ok(!ids().includes('1') && !ids().includes('14'));
  assert.equal(element.querySelector('.nfe-pager').hidden, true);
  const search = element.querySelector('[name="search"]');
  search.value = 'alvo';
  search.dispatchEvent(new Event('input'));
  assert.deepEqual(ids(), ['2']);
  choose('CANCELADA');
  assert.deepEqual(ids(), ['1']);
  assert.equal(element.querySelector('.nfe-metrics dd').textContent, '1');
  const snapshot = await panel.capturePrint({ title:'Notas canceladas' });
  const printed = snapshot.pages[0].blocks.find(block => block.type === 'table');
  assert.equal(printed.rows.length, 2);
  assert.match(JSON.stringify(printed.rows[1]), /101.*Cancelada/);

  choose('');
  assert.deepEqual(ids(), ['14', '2', '1']);
  choose('CANCELADA');
  panel.close();
  await panel.open();
  assert.equal(status.selectedOptions[0].textContent, 'Todas');
  assert.equal(ids().length, 12);
});

test('fiscal filters cover every page and combine document, search and XML classifications', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document, Event } = dom.window;
  const notes = Array.from({ length:13 }, (_, index) => ({
    id:String(index + 20),
    fields:{ ...invoice.fields, Title:'Materiais Exemplo', XML_URL:xmlUrl,
      OBSERVACOES_NOTA:'', STATUS_RETENCOES:'NAO_INFORMADA_XML' },
  }));
  const service = {
    id:'19', fields:{ ...invoice.fields, Title:'Serviço Exemplo', TIPO_FISCAL:'NFS-e',
      CHAVE_ACESSO:serviceKey, XML_URL:xmlUrl + '?service', OBSERVACOES_NOTA:'',
      STATUS_RETENCOES:'NAO_INFORMADA_XML', VALOR_TOTAL_NOTA:25 },
  };
  notes.push(service,
    { id:'18', fields:{ ...invoice.fields, OBSERVACOES_NOTA:'CNO 12.345.67890/12', XML_URL:xmlUrl + '?normal' } },
    { id:'17', fields:{ ...service.fields, XML_URL:xmlUrl + '?unavailable' } },
    { id:'16', fields:{ ...service.fields, STATUS_IMPORTACAO:'RESUMO' } },
    { id:'15', fields:{ ...invoice.fields, OBSERVACOES_NOTA:'CNO 90.025.4406/72', XML_URL:xmlUrl + '?incomplete-normal' } });
  const downloaded = [];
  const panel = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:notes }),
    downloadDocument:async url => {
      downloaded.push(url);
      if (url.endsWith('?unavailable')) throw new Error('Indisponível');
      if (url.endsWith('?service')) return new Blob([serviceXml('900254406072')]);
      return new Blob([issuerXml.replace('<CRT>4', url.endsWith('normal') ? '<CRT>3' : '<CRT>2')]);
    },
  } });
  t.after(() => { panel.destroy(); dom.window.close(); });
  await panel.open();
  const { element } = panel;
  const ids = () => [...element.querySelectorAll('tbody tr')].map(row => row.dataset.invoiceId);
  const filter = (name, value, event = 'change') => {
    const control = element.querySelector('select[name="' + name + '"], input[name="' + name + '"]');
    assert.ok(control, name);
    control.value = value;
    assert.equal(control.value, value);
    control.dispatchEvent(new Event(event));
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));

  assert.equal(ids().includes('19'), false);
  assert.equal(downloaded.includes(xmlUrl + '?service'), false);
  filter('retention', 'yes');
  filter('cno', 'valid');
  filter('regime', 'MEI');
  filter('document', 'NFS-e');
  filter('search', 'servico', 'input');
  await settle();
  assert.deepEqual(ids(), ['19']);
  assert.deepEqual([...element.querySelectorAll('.nfe-metrics dd')].slice(0, 2)
    .map(node => node.textContent.replace(/\s/g, ' ')), ['1', 'R$ 25,00']);
  const snapshot = await panel.capturePrint({ title:'Notas filtradas' });
  const printed = snapshot.pages[0].blocks.find(block => block.type === 'table');
  assert.equal(printed.rows.length, 2);
  assert.match(JSON.stringify(printed.rows[1]), /Serviço Exemplo.*MEI.*Retenção informada.*CNO consta/);

  filter('search', '', 'input');
  filter('document', '');
  filter('regime', 'Regime normal');
  filter('cno', 'conflict');
  await settle();
  assert.deepEqual(ids(), ['18', '15']);
  const divergentPrint = await panel.capturePrint({ title:'Notas com CNO divergente' });
  const divergentTable = divergentPrint.pages[0].blocks.find(block => block.type === 'table');
  assert.equal(divergentTable.rows.length, 3);
  assert.match(JSON.stringify(divergentTable.rows[1]), /CNO divergente/);
  assert.match(JSON.stringify(divergentTable.rows[2]), /CNO inválido/);

  filter('retention', 'no');
  filter('cno', 'missing');
  filter('regime', 'Simples Nacional');
  await settle();
  assert.equal(ids().length, 12);
  assert.equal(element.querySelector('.nfe-metrics dd').textContent, '13');
  element.querySelector('.nfe-pager button:last-child').click();
  assert.deepEqual(ids(), ['20']);
  filter('regime', 'Regime normal');
  await settle();
  assert.deepEqual(ids(), []);
  filter('retention', 'yes');
  filter('cno', '');
  await settle();
  assert.deepEqual(ids(), ['18', '15']);

  panel.close();
  await panel.open();
  assert.deepEqual([...element.querySelectorAll('.nfe-filters select')].map(select => select.value), ['', '', '', '', '']);
});

test('NFE opens PEDIDOS with ranked suggestions, preserves the report and displays the verified link', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document } = dom.window;
  let saved = '';
  let failOnce = true;
  const writes = [];
  const report = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:[{ ...invoice, fields:{ ...invoice.fields, IDPEDIDO:saved } }] }),
    downloadDocument:async () => new Blob([issuerXml]),
    orderLink:{
      loadOptions:async () => [
        { id:'38', supplier:'Outro fornecedor', amount:2200 },
        { id:'37', supplier:'Elétrica Teste', amount:1490 },
      ],
      async save({ invoiceId, orderId, expectedOrderId }) {
        writes.push([invoiceId, orderId, expectedOrderId]);
        if (failOnce) { failOnce = false; throw new Error('conflito'); }
        saved = orderId;
        return { invoiceId, orderId };
      },
    },
  } });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  const { element } = report;
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const pencil = () => element.querySelector('.nfe-link-pencil');
  assert.equal(element.querySelector('th:last-child').textContent, 'VINCULAÇÃO');
  const body = element.querySelector('.nfe-body');
  body.scrollLeft = 80;
  body.scrollTop = 120;
  pencil().click();
  await tick();
  const picker = element.querySelector('.dda-provision-dialog');
  assert.match(picker.textContent, /PEDIDO/);
  const choices = [...picker.querySelectorAll('input[type=radio]')];
  assert.deepEqual(choices.map(input => [input.value, input.checked]), [['37',false], ['38',false]]);
  assert.match(choices[0].parentElement.textContent, /razão social/i);
  assert.deepEqual(writes, []);
  choices[0].click();
  for (let i = 0; i < 2; i++) {
    picker.querySelector('.dda-provision-save').click();
    const review = document.querySelector('[data-edit-review]');
    assert.match(review.textContent, /Elétrica Teste/);
    review.querySelector('[data-edit-review-confirm]').click();
    await tick();
    if (i === 0) {
      assert.ok(pencil());
      assert.equal(choices[0].disabled, false);
      assert.match(picker.querySelector('[role=alert]').textContent, /não foi possível confirmar/i);
    }
  }
  assert.deepEqual(writes, [['10','37',''],['10','37','']]);
  assert.equal(element.querySelector('.dda-provision-dialog'), null);
  assert.equal(element.hidden, false);
  assert.equal(pencil(), null);
  assert.equal(element.querySelector('.nfe-link-linked').textContent, 'ID 37');
  assert.equal(body.scrollLeft, 80);
  assert.equal(body.scrollTop, 120);
  const edit = element.querySelector('.nfe-link-edit');
  assert.equal(element.querySelector('.nfe-link-linked').nextElementSibling, edit);
  assert.equal(document.activeElement, edit);
  edit.click();
  await tick();
  const editor = element.querySelector('.dda-provision-dialog');
  assert.equal(editor.querySelector('input[type=radio]:checked').value, '37');
  const submit = editor.querySelector('.dda-provision-save');
  assert.equal(submit.disabled, true);
  editor.querySelector('input[value="38"]').click();
  editor.querySelector('input[value="37"]').click();
  assert.equal(submit.disabled, true);
  editor.querySelector('input[value="38"]').click();
  submit.click();
  const changes = document.querySelector('[data-edit-review]');
  assert.match(changes.textContent, /ID 37.*#38/s);
  changes.querySelector('[data-edit-review-confirm]').click();
  await tick();
  assert.deepEqual(writes.at(-1), ['10','38','37']);
  assert.equal(element.querySelector('.dda-provision-dialog'), null);
  assert.equal(element.querySelector('.nfe-link-linked').textContent, 'ID 38');
  assert.ok(element.querySelector('.nfe-link-edit'));
  report.close();
  await report.open();
  assert.equal(element.querySelector('.nfe-link-linked').textContent, 'ID 38');
  assert.equal(pencil(), null);
});

test('cancelled invoices replace all linking and proposal actions with CANCELADA and preserve the PDF', async t => {
  const dom = new JSDOM('<body/>');
  const { document } = dom.window;
  const report = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:[
      ...[{}, { IDPEDIDO:'37' }, { NFEDESCRITIVO:'73' }].map((link, index) => ({
        id:String(index + 1), fields:{ ...invoice.fields, ...link, SITUACAO:'CANCELADA' },
      })),
      invoice,
    ] }),
    orderLink:{ async loadOptions() { throw new Error('unexpected picker'); } },
    proposal:{}, provisionProposal:{},
  }, openMediaCollection:async () => {} });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  for (const id of ['1', '2', '3']) {
    const row = report.element.querySelector(`[data-invoice-id="${id}"]`);
    const actions = row.querySelector('.nfe-link');
    assert.equal(actions.textContent, 'CANCELADA');
    assert.ok(actions.querySelector('.nfe-link-cluster.nfe-link-cancelled'));
    assert.equal(actions.querySelector('button'), null);
    assert.ok(row.querySelector('.nfe-pdf'));
  }
  const active = report.element.querySelector('[data-invoice-id="10"]');
  assert.ok(active.querySelector('.nfe-link-pencil'));
  assert.deepEqual([...active.querySelectorAll('.nfe-link-propose')].map(button => button.textContent),
    ['Propor lançamentos', 'Propor provisão']);
});

test('NFE opens the same proposal from the pencil and directly below it, and submits the edited draft', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document, Event } = dom.window;
  const writes = [];
  const proposalLoads = [];
  let orderLoads = 0;
  const fiscal = { issueDate:'2026-11-06', dueDate:'2026-11-15', total:'1500.00', lines:[
    { number:'1', description:'CIMENTO EXEMPLO', unit:'SC', quantity:'3', unitPrice:'500', adjustment:'0', discount:'0' },
  ] };
  const catalog = {
    suppliers:[{ id:'1',label:'ELÉTRICA TESTE LTDA',branch:'OBRA A' },{ id:'2',label:'OUTRO',branch:'OBRA B' }],
    branches:[{ id:'10',label:'OBRA A' },{ id:'11',label:'OBRA B' }],
    products:[{ id:'20',label:'CIMENTO EXEMPLO',unit:'SACO',expenseType:'MATERIAL' }],
    stages:[{ id:'30',label:'FUNDAÇÃO',branch:'OBRA A' },{ id:'31',label:'ESTRUTURA',branch:'OBRA B' }],
    accounts:[{ id:'40',label:'CONTA TESTE' }],history:[],
  };
  const draft = {
    supplierId:'1', branchId:'10', accountId:'40', date:fiscal.issueDate,
    lines:[{ ...fiscal.lines[0], productId:'20',stageId:'30',date:fiscal.issueDate,dueDate:fiscal.dueDate }],
  };
  const report = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:[invoice] }),
    downloadDocument:async () => new Blob([issuerXml]),
    orderLink:{ async loadOptions() { orderLoads++; return []; }, async save() { throw new Error('unexpected'); } },
    proposal:{
      async load(row) {
        proposalLoads.push(row.id);
        return { fiscal,catalog,draft,reserved:false };
      },
      async submit(row, edited) {
        writes.push([row.id, structuredClone(edited)]);
        return { invoiceId:row.id, orderId:'48', launchIds:['61'] };
      },
    },
  } });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const root = report.element;
  const pencil = root.querySelector('.nfe-link-pencil');
  const direct = root.querySelector('.nfe-link-propose');
  assert.ok(direct, 'proposal shortcut is visible on the invoice row');
  assert.equal(pencil.nextElementSibling, direct);
  direct.click();
  await tick();
  assert.equal(root.querySelector('.dda-provision-dialog'), null);
  assert.equal(orderLoads, 0);
  const proposalLabel = root.querySelector('.nfe-proposal-dialog').getAttribute('aria-label');
  root.querySelector('.nfe-proposal-header button').click();
  assert.equal(document.activeElement, direct);

  pencil.click();
  const picker = root.querySelector('.dda-provision-dialog');
  const fromPicker = picker.querySelector('[data-nfe-propose-launch]');
  fromPicker.click();
  await tick();
  assert.equal(root.querySelector('.nfe-proposal-dialog').getAttribute('aria-label'), proposalLabel);
  root.querySelector('.nfe-proposal-header button').click();
  assert.equal(document.activeElement, fromPicker);
  picker.querySelector('[data-gallery-editor-back]').click();
  assert.equal(document.activeElement, pencil);
  assert.equal(orderLoads, 1);

  direct.click();
  await tick();
  assert.ok(root.querySelector('.nfe-proposal-dialog'));
  assert.deepEqual(proposalLoads, ['10', '10', '10']);
  assert.equal(writes.length, 0);
  const paymentDate = root.querySelector('[name="paymentDate"]');
  assert.ok(paymentDate);
  assert.equal(root.querySelector('[name="date"]').parentElement.nextElementSibling, paymentDate.parentElement);
  assert.equal(paymentDate.value, '');
  root.querySelector('[data-nfe-proposal-submit]').click();
  await tick();
  assert.equal(writes.length, 0);
  assert.match(root.querySelector('.nfe-proposal-status').textContent, /pagamento efetuado/i);
  paymentDate.value = '2026-11-18';
  paymentDate.dispatchEvent(new Event('change', { bubbles:true }));
  const select = root.querySelector('[name="supplierId"]');
  assert.equal(select.hidden, true);
  const supplierPicker = select.nextElementSibling;
  supplierPicker.querySelector('.sfs-trigger').click();
  const search = supplierPicker.querySelector('.sfs-report-search');
  search.focus();
  search.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key:'Escape', isComposing:true, bubbles:true }));
  assert.ok(root.contains(search));
  search.value = 'outro';
  search.dispatchEvent(new Event('input',{ bubbles:true }));
  supplierPicker.querySelector('.sfs-option').click();
  assert.equal(root.querySelector('[name="branchId"]').value, '11');
  assert.equal(root.querySelector('[name="branchId"]').nextElementSibling.querySelector('.sfs-trigger').value, 'OBRA B');
  assert.equal(root.querySelector('[name="accountId"]').value, '');
  root.querySelector('[name="accountId"]').value = '40';
  root.querySelector('[name="accountId"]').dispatchEvent(new Event('change',{ bubbles:true }));
  const line = root.querySelector('.nfe-proposal-line details');
  line.open = true;
  line.dispatchEvent(new Event('toggle'));
  const stage = line.querySelector('[name="stageId"]');
  assert.deepEqual([...stage.options].map(option => option.value), ['', '31']);
  assert.equal(stage.value, '31');
  const input = line.querySelector('[name="discount"]');
  input.value = '5,00';
  input.dispatchEvent(new Event('input',{ bubbles:true }));
  assert.match(root.querySelector('[data-nfe-proposal-total]').textContent, /1\.495,00/);
  root.querySelector('[data-nfe-proposal-submit]').click();
  await tick();
  assert.equal(writes[0][0], '10');
  assert.equal(writes[0][1].paymentDate, '2026-11-18');
  assert.deepEqual([writes[0][1].supplierId,writes[0][1].branchId,writes[0][1].lines[0].stageId,writes[0][1].lines[0].discount],
    ['2','11','31','5,00']);
  assert.equal(root.querySelector('.nfe-link-linked').textContent, 'ID 48');
  assert.equal(root.querySelector('.nfe-link-propose'), null);
  assert.equal(document.activeElement, root.querySelector('.nfe-link-edit'));
});

const testProvisionDueDate = invoiceDueDate => async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const { document } = dom.window;
  const writes = [];
  const fiscal = { issueDate:'2026-11-06', dueDate:invoiceDueDate, total:'1500.00', lines:[
    { number:'1', description:'CIMENTO EXEMPLO', unit:'SC', quantity:'3', unitPrice:'500', adjustment:'0', discount:'0' },
  ] };
  const catalog = {
    suppliers:[{ id:'1',label:'ELÉTRICA TESTE LTDA' }], branches:[{ id:'10',label:'OBRA A' }],
    accounts:[{ id:'40',label:'CONTA TESTE' }], stages:[{ id:'30',label:'FUNDAÇÃO',branch:'OBRA A' }],
    products:[{ id:'20',label:'CIMENTO EXEMPLO',unit:'KG',expenseType:'MATERIAL' }],
  };
  const draft = { supplierId:'1',branchId:'10',accountId:'40',date:fiscal.issueDate,
    lines:[{ ...fiscal.lines[0],productId:'20',stageId:'30',date:fiscal.issueDate,dueDate:fiscal.dueDate }] };
  const report = createNfeReportView({ document, data:{
    loadSnapshot:async () => ({ rows:[invoice] }),
    orderLink:{ async loadOptions() { throw new Error('unexpected order picker'); } },
    proposal:{},
    provisionProposal:{
      async load() { return { fiscal,catalog,draft,reserved:false }; },
      async submit(row, edited) {
        writes.push([row.id, edited.lines[0].dueDate, edited.accountId]);
        return { invoiceId:row.id,provisionDescriptionId:'73',provisionIds:['92'] };
      },
    },
  } });
  t.after(() => { report.destroy(); dom.window.close(); });
  await report.open();
  const root = report.element;
  const shortcut = root.querySelector('.nfe-link-propose')?.nextElementSibling;
  assert.match(shortcut?.textContent || '', /Propor provisão/i);
  shortcut.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(root.querySelector('.nfe-proposal-dialog').getAttribute('aria-label'), /provisão/i);
  const card = root.querySelector('.nfe-proposal-line');
  const line = card.querySelector('details');
  const dueDate = card.querySelector('[name="dueDate"]');
  assert.equal(line.open, false);
  assert.equal(dueDate.closest('details'), null);
  assert.equal(dueDate.value, invoiceDueDate);
  assert.equal(dueDate.matches(':disabled'), false);
  assert.match(line.querySelector('[data-proposal-summary="quantity"]').textContent, /3 SC/);
  assert.match(line.querySelector('[data-proposal-summary="unitPrice"]').textContent, /500,00/);
  line.open = true;
  line.dispatchEvent(new dom.window.Event('toggle'));
  assert.equal(line.querySelector('input[type="checkbox"]'), null);
  const product = line.querySelector('[name="productId"]');
  product.dispatchEvent(new dom.window.Event('change'));
  assert.match(line.querySelector('[data-proposal-summary="quantity"]').textContent, /3 SC/);
  assert.equal(card.querySelectorAll('[name="dueDate"]').length, 1);
  line.open = false;
  line.dispatchEvent(new dom.window.Event('toggle'));
  const account = root.querySelector('[name="accountId"]');
  assert.match(account.options[0].textContent, /opcional/i);
  account.value = '';
  account.dispatchEvent(new dom.window.Event('change'));
  if (!invoiceDueDate) {
    root.querySelector('[data-nfe-proposal-submit]').click();
    assert.match(root.querySelector('.nfe-proposal-status[role="alert"]').textContent, /vencimento do item 1/i);
  }
  assert.equal(writes.length, 0);
  dueDate.value = '2026-11-20';
  dueDate.dispatchEvent(new dom.window.Event('change', { bubbles:true }));
  root.querySelector('[data-nfe-proposal-submit]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [['10','2026-11-20','']]);
  assert.match(root.querySelector('.nfe-link-linked').textContent, /Descritivo.*73/i);
  assert.equal(root.querySelector('.nfe-link-propose'), null);
  assert.equal(root.querySelector('.nfe-link-pencil'), null);
};

test('NFE copies its due date to the editable provision field on a collapsed item', testProvisionDueDate('2026-11-15'));
test('NFE without a due date opens with a blank provision field and requires a date to save', testProvisionDueDate(''));
