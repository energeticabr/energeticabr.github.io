import test from 'node:test';
import assert from 'node:assert/strict';
import {signatureLayoutGeometry} from '../src/web/signature-document-layout.js';
import {createAppController} from '../src/app-controller.js';
import {createConversationStore} from '../src/chat/conversation-store.js';
import {PDFDocument,PDFSignature,PDFName} from 'pdf-lib';
import {readFileSync} from 'node:fs';
import {buildRhidMonthlyReport} from '../src/chat/rhid-monthly-model.js';
import {signPdfAttachment} from '../src/web/pdf-signing.js';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {JSDOM} from 'jsdom';
import {createChatView} from '../src/ui/chat-view.js';
import {createRhidMonthlySigningView} from '../src/ui/rhid-monthly-signing-view.js';
import {rhidSigningMonth} from '../src/chat/rhid-monthly-signing-data.js';
import {portalConfig} from '../../../portal/config.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(condition) {
 for (let attempt=0; attempt<100; attempt++) {
  if (condition()) return;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.ok(condition(), 'O relatório RHID não chegou ao estado esperado.');
}
const companyLogo=readFileSync(new URL('../../../assets/logo-energetica-oficial.png',import.meta.url));
const signaturePng=()=>new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')],{type:'image/png'});
function setup(t,extra={}){
 const handlers=new Map(),panels=[],calls=[];let n=0;
 const renders=[],pads=[];
 const view={render(state){renders.push(state);},openSignaturePad(id){pads.push(id);return true;},on(type,fn){handlers.set(type,fn);return()=>handlers.delete(type);},emit(type,value={}){return handlers.get(type)?.({type,...value});},destroy(){},focusComposer(){}};
 const account={homeAccountId:'monthly-user',name:'Tester'},auth={initialize:async()=>account,signIn:async()=>account,signOut:async()=>{},getToken:async scopes=>{assert.deepEqual(scopes,['Sites.Read.All']);return 'token';}};
 const store=createConversationStore({randomUUID:()=>`monthly-${++n}`});
 const client={sendText:async payload=>{calls.push(payload);return {status:'processed',messages:[]};},getRhidAttendanceMonth:async month=>({month,rows:[],presentDates:[]})};
 const controller=createAppController({view,store,auth,client,native:{importSharedItems:async()=>[]},rhidReportLogoLoader:async()=>companyLogo,pendingProvisionAttachmentsDataFactory:async()=>({loadUpcomingPayments:async()=>[]}),rhidMonthlyDataFactory:async()=>({loadSuppliers:async()=>[{id:'1',name:'TESTER'}]}),rhidMonthlyFactory:async({data,onClose,onReport})=>{
  const panel={data,onClose,onReport,opens:[],destroyed:0,suspended:false,suspend(){this.suspended=true;},resume(){this.suspended=false;},open(options){this.opens.push(options);},close(){this.onClose();},destroy(){this.destroyed++;}};panels.push(panel);return panel;
 },rhidInconsistencyValidationsFactory:async()=>({loadMonth:async()=>new Set()}),
 ...extra});t.after(()=>controller.stop());return {controller,view,store,auth,client,panels,calls,renders,pads};
}
test('monthly controller opens a read-only local report using the selected calendar month',async t=>{
 const h=setup(t,{rhidMonthlyDataFactory:async({tokenProvider})=>({loadSuppliers:async()=>{await tokenProvider(['Sites.Read.All']);return [{id:'1',name:'TESTER'}];}})});
 await h.controller.start();const before=h.calls.length;
 assert.equal(await h.view.emit('open-rhid-monthly-report',{value:'2026-09'}),true);
 const panel=h.panels[0];assert.deepEqual(panel.opens,[{month:'2026-09'}]);assert.deepEqual(await panel.data.loadSuppliers(),[{id:'1',name:'TESTER'}]);
 assert.deepEqual(await panel.data.loadMonth('2026-09'),{month:'2026-09',rows:[],presentDates:[]});assert.equal(h.calls.length,before);assert.equal(h.store.getState().activeFlow,null);
});

test('December RHID preview preserves signed hours and reloads an unsigned copy only for re-signing', async t => {
 const now = new Date('2026-12-16T14:00:00Z');
 t.mock.timers.enable({apis:['Date'], now});
 const dom = new JSDOM('<main id="app"></main>');
 t.after(() => dom.window.close());
 const document = dom.window.document;
 const account = {name:'Tester', username:portalConfig.superAdminEmail};
 const suppliers = [{id:'1',name:'FORNECEDOR EXEMPLO'}, {id:'2',name:'SEM REGISTRO'}];
 const previews = [], writes = [];
 let entry = '07:00';
 let queryCount = 0;
 const h = setup(t, {
  auth:{initialize:async () => account, getToken:async () => 'token', signOut:async () => {}},
  client:{
   getRhidAttendanceMonth:async month => {
    queryCount++;
    return {month, presentDates:['2026-12-11'], rows:[{
     ID_PESSOA_RHID:'30',NOME_COLABORADOR:suppliers[0].name,DATA_REFERENCIA:'2026-12-11',
     BATIDAS_RHID:`${entry};12:00;13:00;17:00`,
    }]};
   },
   saveRhidAttendanceAdjustment:async ({time})=>({id:'101',time}),
   prepareSignatureEvidence:async()=>({id:'abcdef0123456789abcdef0123456789',signedAt:'2026-12-16T14:00:00Z'}),
   confirmSignatureEvidence:async()=>({mediaUrl:'/signed-preview'}),
  },
  native:{previewMedia:async (...args) => previews.push(args)},
  attendanceSummaryDataFactory:async()=>({
   loadSupplierDirectory:async()=>suppliers,
   loadRhidPresences:async()=>[{date:'2026-12-11',supplier:suppliers[0].name,presence:'AUSENTE'}],
  }),
  rhidMonthlyDataFactory:async () => ({loadSuppliers:async () => suppliers}),
  rhidMonthlySigningDataFactory:async () => ({
   loadMonth:async () => [{original:true,signed:true}],
   saveOriginals:async () => writes.push('original'),
   saveSigned:async () => writes.push('signed'),
  }),
  rhidMonthlySigningGalleryFactory:async options => createRhidMonthlySigningView({...options, document}),
 });

 await h.controller.start();
 assert.deepEqual(h.renders.at(-1).rhidMonthlySigning,{month:'2026-11',mode:'generate',pending:0});
 assert.equal(h.renders.at(-1).rhidMonthlyPreview,'2026-12-16');
 assert.equal(await h.view.emit('open-rhid-monthly-preview'),true);
 let dialog = document.querySelector('.rhid-signing-dialog');
 assert.match(dialog.textContent,/01\/12\/2026 a 16\/12\/2026/);
 assert.deepEqual([...dialog.querySelectorAll('li strong')].map(row => row.textContent),[suppliers[0].name]);
 assert.equal(dialog.querySelector('[data-rhid-add]').disabled,true);
 assert.equal(dialog.querySelector('[data-rhid-source-toggle]'),null);
 dialog.querySelector('[data-rhid-download-all]').click();
 for (let i = 0; i < 100 && !previews.length && !dialog.querySelector('[role="alert"]'); i++) await new Promise(resolve => setTimeout(resolve, 10));
 assert.equal(dialog.querySelector('[role="alert"]')?.textContent,undefined);
 assert.equal(previews[0]?.[1],'previa-rhid-2026-12.pdf');
 assert.equal((await PDFDocument.load(await previews[0][0].arrayBuffer())).getPageCount(),1);
 const cardSign=dialog.querySelector('[data-rhid-sign-digital="1"]');
 assert.match(cardSign.textContent,/Assinar digitalmente/);
 cardSign.click();
 for(let i=0;i<100&&!h.pads.length;i++)await tick();
 assert.deepEqual(h.pads,['rhid-monthly-report']);
 assert.equal(dialog.parentElement.dataset.rhidSuspended,'true');
 await h.view.emit('signature-cancelled',{fileId:'rhid-monthly-report'});
 assert.equal(dialog.parentElement.dataset.rhidSuspended,undefined);
 const original=previews.at(-1);
 assert.equal(original[2].signLabel,'✍️ Assinar digitalmente');
 assert.equal(original[2].onStamp,undefined);
 await original[2].onSign();
 await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:signaturePng()});
 for(let i=0;i<30&&h.renders.at(-1).signaturePlacement?.status!=='ready';i++)await tick();
 const placement=h.renders.at(-1).signaturePlacement;
 assert.equal(placement.status,'ready');
 assert.equal(placement.singleSignature,true);
 assert.equal(await h.view.emit('signature-placement-position',{point:placement.selection}),true);
 const signed=previews.at(-1);
 assert.match(signed[1],/-assinado\.pdf$/);
 assert.equal(signed[2].onSign,undefined);
 assert.match(dialog.querySelector('li').textContent,/Prévia assinada/);
 assert.ok(dialog.querySelector('li.is-signed'));
 assert.equal(dialog.querySelector('[data-rhid-sign-digital]'),null);
 dialog.querySelector('[data-rhid-original]').click();
 for(let i=0;i<30&&previews.at(-1)===signed;i++)await tick();
 assert.equal(previews.at(-1)[0],signed[0]);

 entry = '07:20';
 dialog.querySelector('[data-rhid-close]').click();
 assert.equal(await h.view.emit('open-rhid-monthly-preview'),true);
 dialog = document.querySelector('.rhid-signing-dialog');
 assert.equal(dialog.querySelector('details').open,false);
 assert.match(dialog.querySelector('.is-divergent .rhid-signing-discrepancy').textContent,/Inconsistência.*11\/12\/2026/);
 const waitForPreview = async click => {
  const before=previews.length;
  click();
  for (let i=0;i<100&&previews.length===before;i++) await tick();
  assert.equal(previews.length,before+1,dialog.querySelector('[role="alert"]')?.textContent);
  return previews.at(-1);
 };
 const pdfText = async blob => {
  const task = getDocument({data:new Uint8Array(await blob.arrayBuffer()), useSystemFonts:true});
  try { return (await (await (await task.promise).getPage(1)).getTextContent()).items.map(item=>item.str); }
  finally { await task.destroy(); }
 };
 assert.equal((await waitForPreview(()=>dialog.querySelector('[data-rhid-original]').click()))[0],signed[0]);
 const [combined] = await waitForPreview(()=>dialog.querySelector('[data-rhid-download-all]').click());
 const combinedText = await pdfText(combined);
 assert.ok(combinedText.includes('07:00'));
 assert.ok(!combinedText.includes('07:20'));
 assert.ok(combinedText.some(text=>text.includes('REGISTRO:')));

 dialog.querySelector('summary').click();
 entry = '07:35';
 const beforeEdit=queryCount;
 const [draft,,draftOptions] = await waitForPreview(()=>dialog.querySelector('[data-rhid-edit-signature]').click());
 assert.equal(queryCount,beforeEdit+1);
 const draftText=await pdfText(draft);
 assert.ok(draftText.includes('07:35'));
 assert.ok(!draftText.includes('07:20'));
 assert.ok((await pdfText(signed[0])).includes('07:00'));
 assert.ok((await PDFDocument.load(await draft.arrayBuffer())).getForm().getField('rhid_employee') instanceof PDFSignature);
 assert.equal(typeof draftOptions.onSign,'function');
 assert.ok(dialog.querySelector('.is-divergent'),'opening a replacement preserves the previously signed version');
 assert.equal((await waitForPreview(()=>dialog.querySelector('[data-rhid-original]').click()))[0],signed[0]);
 const replacement = await waitForPreview(()=>dialog.querySelector('[data-rhid-edit-signature]').click());
 await replacement[2].onSign();
 await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:signaturePng()});
 for(let i=0;i<30&&h.renders.at(-1).signaturePlacement?.status!=='ready';i++)await tick();
 assert.equal(await h.view.emit('signature-placement-position',{point:h.renders.at(-1).signaturePlacement.selection}),true);
 assert.ok(dialog.querySelector('li.is-signed'));
 assert.equal(dialog.querySelector('.rhid-signing-discrepancy'),null);
 assert.ok((await pdfText(previews.at(-1)[0])).includes('07:35'));
 dialog.querySelector('[data-rhid-inconsistencies]').click();
 assert.equal(await h.view.emit('rhid-attendance-adjust-save',{
  messageId:'rhid-mascot:2026-12-11', personKey:'rhid:30', slot:'entry1', time:'07:55', reason:'Conferido no espelho',
 }),true);
 await h.view.emit('close-rhid-mascot-report');
 assert.match(dialog.querySelector('.is-divergent .rhid-signing-discrepancy').textContent,/11\/12\/2026/);
 dialog.querySelector('[data-rhid-close]').click();
 assert.equal(await h.view.emit('open-rhid-monthly-preview'),true);
 dialog = document.querySelector('.rhid-signing-dialog');
 assert.ok(dialog.querySelector('.is-divergent'));
 dialog.querySelector('summary').click();
 const [updatedDraft] = await waitForPreview(()=>dialog.querySelector('[data-rhid-edit-signature]').click());
 assert.ok((await pdfText(updatedDraft)).includes('07:55'));
 const deleteButton = dialog.querySelector('[data-rhid-delete-signature="1"]');
 deleteButton.click();
 const confirmation = document.querySelector('dialog[open]');
 assert.equal(confirmation.querySelector('h2').textContent, 'tem certeza que deseja deletar o documento assinado?');
 assert.equal(document.activeElement.textContent, 'Não');
 confirmation.querySelector('[data-rhid-cancel-delete]').click();
 assert.equal(document.querySelector('dialog[open]'), null);
 assert.equal(document.activeElement, deleteButton);
 assert.ok(dialog.querySelector('.is-divergent'));
 assert.match((await waitForPreview(()=>dialog.querySelector('[data-rhid-original]').click()))[1], /-assinado\.pdf$/);
 deleteButton.click();
 confirmation.querySelector('[data-rhid-confirm-delete]').click();
 for (let i = 0; i < 30 && dialog.querySelector('[data-rhid-delete-signature]'); i++) await tick();
 assert.equal(dialog.querySelector('details').open, true);
 assert.equal(dialog.querySelector('.is-divergent,.is-signed,[data-rhid-delete-signature],[data-rhid-edit-signature]'), null);
 assert.ok(dialog.querySelector('[data-rhid-sign-digital]:enabled'));
 dialog.querySelector('[data-rhid-close]').click();
 assert.equal(await h.view.emit('open-rhid-monthly-preview'),true);
 dialog = document.querySelector('.rhid-signing-dialog');
 assert.equal(dialog.querySelector('[data-rhid-delete-signature]'), null);
 const [unsignedAfterDelete,,unsignedOptions] = await waitForPreview(()=>dialog.querySelector('[data-rhid-original]').click());
 const unsignedText = await pdfText(unsignedAfterDelete);
 assert.ok(unsignedText.includes('07:55'));
 assert.ok(!unsignedText.some(text=>text.includes('REGISTRO:')));
 assert.equal(typeof unsignedOptions.onSign, 'function');
 assert.deepEqual(writes,[]);

 await h.view.emit('sign-out');
 const other = setup(t);
 await other.controller.start();
 assert.equal(await other.view.emit('open-rhid-monthly-preview'),false);
 t.mock.timers.setTime(new Date('2027-01-01T03:00:00Z').getTime());
 const january = setup(t,{auth:{initialize:async () => account}});
 await january.controller.start();
 assert.equal(january.renders.at(-1).rhidMonthlySigning?.mode,'generate');
 assert.equal(january.renders.at(-1).rhidMonthlyPreview,'');
 assert.equal(await january.view.emit('open-rhid-monthly-preview'),false);
});

test('RHID home follows the closed month from its first day until all signed documents are recorded, even during the December preview', async t => {
 t.mock.timers.enable({apis:['Date'], now: new Date('2026-12-31T23:00:00-03:00')});
 const account={homeAccountId:'monthly-admin',username:portalConfig.superAdminEmail};
 const november=[{id:'1',month:'2026-11',supplier:{id:'1',name:'EXEMPLO'},original:true,signed:true}];
 let december=[{id:'2',month:'2026-12',supplier:{id:'1',name:'EXEMPLO'},original:true,signed:false},
  {id:'3',month:'2026-12',supplier:{id:'2',name:'OUTRO'},original:true,signed:false}];
 let galleryOptions, reads=[];
 const extra={
  auth:{initialize:async()=>account,getToken:async()=> 'token'},
  rhidMonthlySigningDataFactory:async()=>({loadMonth:async month=>{
   reads.push(month);
   return month==='2026-11'?november:month==='2026-12'?december:[];
  }}),
  rhidMonthlySigningGalleryFactory:async options=>{
   galleryOptions=options;
   return {open:async()=>options.onChange(december),destroy(){}};
  },
 };
 const start=async()=>{
  const h=setup(t,extra);
  const priorReads=reads.length;
  h.view.isRhidSigningHomeVisible=()=>true;
  await h.controller.start();
  await until(()=>reads.length>priorReads);
  await tick();
  return h;
 };
 const before=await start();
 assert.equal(before.renders.at(-1).rhidMonthlySigning,null);
 assert.equal(before.renders.at(-1).rhidMonthlyPreview,'2026-12-31');
 before.controller.stop();
 t.mock.timers.setTime(new Date('2027-01-01T00:00:00-03:00').getTime());
 const first=await start();
 assert.deepEqual(first.renders.at(-1).rhidMonthlySigning,{month:'2026-12',mode:'gallery',pending:2});
 assert.equal(await first.view.emit('open-rhid-monthly-signing',{value:'2026-12'}),true);
 december=december.map((row,index)=>index===0?{...row,signed:true}:row);
 galleryOptions.onChange(december);
 assert.deepEqual(first.renders.at(-1).rhidMonthlySigning,{month:'2026-12',mode:'gallery',pending:1});
 first.controller.stop();
 t.mock.timers.setTime(new Date('2027-01-19T12:00:00-03:00').getTime());
 const later=await start();
 assert.deepEqual(later.renders.at(-1).rhidMonthlySigning,{month:'2026-12',mode:'gallery',pending:1});
 assert.equal(await later.view.emit('open-rhid-monthly-signing',{value:'2026-12'}),true);
 december=december.map(row=>({...row,signed:true}));
 galleryOptions.onChange(december);
 assert.equal(later.renders.at(-1).rhidMonthlySigning,null);
 later.controller.stop();
 const completed=await start();
 assert.equal(completed.renders.at(-1).rhidMonthlySigning,null);
 completed.controller.stop();
 t.mock.timers.setTime(new Date('2027-02-01T00:00:00-03:00').getTime());
 const next=await start();
 assert.deepEqual(next.renders.at(-1).rhidMonthlySigning,{month:'2027-01',mode:'generate',pending:0});
});

test('RHID gallery signs the employee field on its actual page and archives the confirmed PDF', async t => {
 const dom=new JSDOM('<main id="app"></main>');
 t.after(()=>dom.window.close());
 const document=dom.window.document,month=rhidSigningMonth();
 const supplier={id:'42',name:'FUNCIONÁRIO EXEMPLO'};
 const record={id:'10',month,supplier,original:true,signed:false};
 const report=buildRhidMonthlyReport({month,supplier,snapshot:{month,rows:[],presentDates:[]}});
 const {buildRhidMonthlyPdf}=await import('../src/chat/rhid-monthly-pdf.js');
 const original=await buildRhidMonthlyPdf({
  ...report,days:report.days.map((day,index)=>index===0
   ? {...day,unclassifiedPunches:Array(230).fill('12:00')} : day),
 });
 const pdf=await PDFDocument.load(await original.arrayBuffer());
 const widget=pdf.getForm().getField('rhid_employee').acroField.getWidgets()[0];
 const pageIndex=pdf.getPages().findIndex(page=>page.ref.toString()===widget.P().toString());
 assert.ok(pageIndex>0,'the employee field must be on a continuation page');
 const page=pdf.getPage(pageIndex),box=widget.getRectangle();
 const previews=[],saved=[],confirmed=[];
 let current=record;
 const evidenceId='abcdef0123456789abcdef0123456789';
 const evidence={id:evidenceId,signedAt:'2026-12-16T14:00:00Z',
  verificationUrl:`https://example.com/assinaturas/${evidenceId}/${'a'.repeat(64)}`};
 const location={ latitude:-19.123456, longitude:-43.123456 };
 const h=setup(t,{
  native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(source,name,options)=>{
   const blob=typeof source==='function'?await source({signal:new AbortController().signal}):source;
   previews.push({blob,name,options});
  }},
  rhidMonthlySigningDataFactory:async()=>({
   loadMonth:async()=>[current],downloadOriginal:async()=>original,
   saveSigned:async(row,blob)=>{
    assert.equal(row,record);
    assert.equal(blob,confirmed[0]);
    saved.push(blob);
    return current={...row,signedAttachment:true,signed:true};
   },
   downloadSigned:async row=>{assert.equal(row,current);return saved[0];},
  }),
  rhidMonthlySigningGalleryFactory:async options=>createRhidMonthlySigningView({...options,document}),
 });
 h.client.prepareSignatureEvidence=async({documentBlob})=>{assert.equal(documentBlob,original);return evidence;};
 h.client.captureSignatureEvidence=async({recordId,capture})=>{
  assert.equal(recordId,evidence.id);
  assert.deepEqual(capture.location,location);
  return {...evidence,locationRecorded:true};
 };
 h.client.confirmSignatureEvidence=async({documentBlob})=>{confirmed.push(documentBlob);return {mediaUrl:'/signed-preview'};};
 await h.controller.start();
 assert.equal(await h.view.emit('open-rhid-monthly-signing',{value:month}),true);
 document.querySelector('[data-rhid-original="10"]').click();
 for(let i=0;i<30&&!previews.length;i++)await tick();
 assert.equal(await previews[0].options.onSign({page:1}),true);
 const signature=Object.assign(signaturePng(),{signatureTrace:{version:2,location}});
 await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:signature});
 for(let i=0;i<100&&h.renders.at(-1).signaturePlacement?.status==='loading';i++)await new Promise(resolve=>setTimeout(resolve,10));
 const placement=h.renders.at(-1).signaturePlacement;
 assert.equal(placement.status,'ready');
 assert.equal(placement.signerName,supplier.name);
 assert.equal(placement.selection.page,pageIndex+1);
 assert.ok(Math.abs(placement.selection.x-(box.x+box.width/2)/page.getWidth())<.001);
 assert.ok(Math.abs(placement.selection.y-(box.y+box.height/2)/page.getHeight())<.001);
 assert.equal(saved.length,0);
 assert.equal(await h.view.emit('signature-placement-position',{point:placement.selection}),true);
 assert.equal(saved.length,1);
 assert.equal(previews.at(-1).blob,saved[0]);
 assert.equal(previews.at(-1).options.initialPage,pageIndex+1);
 assert.equal(document.querySelector('.rhid-signing-dialog li'),null);
 assert.match(document.querySelector('.rhid-signing-dialog [role="status"]').textContent,/Todos os documentos foram assinados/);
 const task=getDocument({data:new Uint8Array(await saved[0].arrayBuffer()),useSystemFonts:true});
 t.after(()=>task.destroy());
 const text=(await (await (await task.promise).getPage(pageIndex+1)).getTextContent()).items.map(item=>item.str).join(' ');
 assert.match(text,/REGISTRO:/);
 assert.match(text,/-19\.123456, -43\.123456/);
});

test('monthly RHID updates the count after correcting or validating a supplier inconsistency', async t => {
 const now = new Date('2026-12-16T14:00:00Z');
 t.mock.timers.enable({apis:['Date'], now});
 const dom = new JSDOM('<main id="app"></main>');
 const document = dom.window.document;
 const root = document.getElementById('app');
 const chatView = createChatView(root);
 const handlers = new Map();
 const view = {...chatView,on(type,handler){handlers.set(type,handler);return chatView.on(type,handler);}};
 const account = {name:'Tester', username:portalConfig.superAdminEmail};
 const suppliers = [{id:'1',name:'Ana Exemplo'},{id:'2',name:'Beto Exemplo'},{id:'3',name:'Caio Exemplo'}];
 const full = '07:00;11:30;12:30;17:00';
 const attendance = (supplier, date, punches=full) => ({
  ID_PESSOA_RHID:supplier.id, NOME_COLABORADOR:supplier.name, DATA_REFERENCIA:date, BATIDAS_RHID:punches,
 });
 const rows = [
  attendance(suppliers[0],'2026-12-07'),
  attendance(suppliers[0],'2026-12-08','07:00;11:30;12:30'),
  attendance(suppliers[0],'2026-12-09'),
  attendance(suppliers[0],'2026-12-17','07:00'),
  attendance(suppliers[1],'2026-12-08'),
  attendance(suppliers[2],'2026-12-07'),
 ];
 const writes = [], reads = [];
 const validated = new Set();
 let attempts = 0;
 const failedSave = Promise.withResolvers();
 let comparisonAvailable = true;
 const {controller} = setup(t, {
  view, auth:{initialize:async () => account,getToken:async () => 'token'},
  client:{
   getRhidAttendanceMonth:async month => {
    reads.push(month);
    return {month, rows, presentDates:[...new Set(rows.map(row => row.DATA_REFERENCIA))]};
   },
   saveRhidAttendanceAdjustment:async adjustment => { writes.push(adjustment); return {time:adjustment.time,id:'1'}; },
  },
  attendanceSummaryDataFactory: async () => ({
   loadSupplierDirectory:async () => suppliers,
   loadRhidPresences:async ({start,end}) => {
    assert.equal(start,'2026-12-01');
    assert.equal(end,'2026-12-31');
    if(!comparisonAvailable)throw Error('Descritivo indisponível');
    const presences = rows.map(row => ({
     date:row.DATA_REFERENCIA,supplier:row.NOME_COLABORADOR,
     presence:row.DATA_REFERENCIA==='2026-12-09'?'PENDENTE':row.NOME_COLABORADOR===suppliers[1].name?'AUSENTE':'PRESENTE',
    }));
    const holidays = ['2026-12-01','2026-12-01','2026-12-05','2026-12-25'].map(date => ({
     date,supplier:'ANA EXEMPLO',presence:'AUSENTE',motivation:'Feriado',
    }));
    return [...presences,...holidays];
   },
  }),
  rhidMonthlyDataFactory:async () => ({loadSuppliers:async () => suppliers}),
  rhidMonthlySigningDataFactory:async () => ({loadMonth:async () => []}),
  rhidInconsistencyValidationsFactory:async () => ({
   loadMonth:async month => {
    assert.equal(month,'2026-12');
    return new Set(validated);
   },
   save:async ({key,date,name}) => {
    assert.equal(date,'2026-12-09');
    assert.equal(name,'Ana Exemplo');
    if (++attempts === 1) await failedSave.promise;
    validated.add(key);
   },
  }),
  rhidMonthlySigningGalleryFactory:async options => createRhidMonthlySigningView({...options,document}),
 });
 t.after(() => dom.window.close());
 await controller.start();
 await handlers.get('open-rhid-monthly-preview')();
 await tick();
 const button = id => document.querySelector('[data-rhid-inconsistencies="'+id+'"]');
 const details = id => document.querySelector('[data-rhid-supplier-details="'+id+'"]');
 const hours = id => Object.fromEntries([...details(id).querySelectorAll('dt')].map(term => [
  term.textContent, term.nextElementSibling.textContent,
 ]));
 const report = () => root.querySelector('[data-rhid-mascot-report]');
 const dates = () => [...report().querySelectorAll('time')].map(time => time.dateTime);
 await until(() => button(1)?.textContent.includes('(2)'));
 assert.deepEqual(reads,['2026-12']);
 assert.match(button(1).textContent,/\(2\)/);
 assert.match(button(2).textContent,/\(1\)/);
 assert.match(button(3).textContent,/\(0\)/);
 assert.equal(details(1).open,false);
 details(1).querySelector('summary').click();
 assert.equal(details(1).open,true);
 assert.equal(details(2).open,false);
 assert.deepEqual(hours(1),{
  'Horas trabalhadas':'17:00',
  'Horas esperadas no mês':'176:00',
  'Horas esperadas na prévia':'92:00',
  'Saldo da prévia':'75:00 abaixo da meta',
 });
 assert.match(details(1).textContent,/batidas incompletas/);
 assert.deepEqual(hours(2),{
  'Horas trabalhadas':'08:30',
  'Horas esperadas no mês':'193:00',
  'Horas esperadas na prévia':'101:00',
  'Saldo da prévia':'92:30 abaixo da meta',
 });

 button(1).click();
 await tick();
 assert.equal(root.inert,false);
 assert.ok(document.querySelector('[data-rhid-suspended]'));
 assert.deepEqual(dates(),['2026-12-09','2026-12-08']);
 assert.match(report().textContent,/Pendente no Descritivo/);
 assert.doesNotMatch(report().textContent,/Beto|Caio/);
 report().querySelector('[data-message-id="rhid-mascot:2026-12-08"][data-slot="exit2"]').click();
 root.querySelector('[data-role="rhid-adjustment-time"]').value='17:00';
 root.querySelector('[data-action="rhid-attendance-adjust-save"]').click();
 await until(() => dates().length === 1);
 assert.deepEqual(writes,[{date:'2026-12-08',personKey:'rhid:1',slot:'exit2',time:'17:00',reason:'NÃO APONTADO',fillMissing:true}]);
 assert.deepEqual(dates(),['2026-12-09']);

 report().querySelector('[data-action="close-rhid-mascot-report"]').click();
 assert.equal(root.inert,true);
 assert.equal(document.activeElement,button(1));
 assert.equal(details(1).open,true);
 assert.equal(hours(1)['Horas trabalhadas'],'25:30');
 assert.equal(hours(1)['Saldo da prévia'],'66:30 abaixo da meta');
 assert.match(button(1).textContent,/\(1\)/);
 button(1).click();
 const validationButton = () => report().querySelector('[data-action="rhid-inconsistency-validate"]');
 const confirmation = () => root.querySelector('[data-rhid-inconsistency-confirmation]');
 const answer = action => confirmation().querySelector(`[data-action="rhid-inconsistency-${action}"]`);
 validationButton().click();
 assert.match(confirmation().textContent,/Tem certeza que deseja validar a inconsistência\?/);
 assert.equal(document.activeElement,answer('cancel'));
 answer('cancel').click();
 assert.equal(confirmation(),null);
 assert.equal(document.activeElement,validationButton());
 assert.deepEqual(dates(),['2026-12-09']);
 assert.equal(attempts,0);

 validationButton().click();
 answer('confirm').click();
 assert.equal(answer('confirm').disabled,true);
 assert.deepEqual(dates(),['2026-12-09']);
 failedSave.reject(new Error('SharePoint indisponível'));
 await until(() => confirmation()?.querySelector('[role="alert"]'));
 assert.deepEqual(dates(),['2026-12-09']);
 answer('confirm').click();
 await until(() => !confirmation());
 assert.deepEqual(dates(),[]);
 assert.equal(attempts,2);
 assert.equal(validated.size,1);
 report().querySelector('[data-action="rhid-mascot-reload"]').click();
 await until(() => !report().querySelector('[data-action="rhid-mascot-reload"]').disabled);
 assert.deepEqual(dates(),[]);
 report().querySelector('[data-action="close-rhid-mascot-report"]').click();
 assert.match(button(1).textContent,/\(0\)/);

 rows.find(row => row.DATA_REFERENCIA === '2026-12-09').BATIDAS_RHID = '07:00;11:30;12:30;16:45';
 button(1).click();
 report().querySelector('[data-action="rhid-mascot-reload"]').click();
 await until(() => validationButton());
 assert.deepEqual(dates(),['2026-12-09']);
 report().querySelector('[data-action="close-rhid-mascot-report"]').click();
 assert.match(button(1).textContent,/\(1\)/);

 details(3).querySelector('summary').click();
 button(3).click();
 assert.match(report().textContent,/Nenhuma inconsistência encontrada/);
 assert.deepEqual(dates(),[]);
 report().querySelector('[data-action="close-rhid-mascot-report"]').click();
 details(2).querySelector('summary').click();
 button(2).click();
 report().querySelector('[data-slot="exit2"]').click();
 root.querySelector('[data-role="rhid-adjustment-time"]').value='17:10';
 root.querySelector('[data-role="rhid-adjustment-reason"]').value='Conferido no espelho de ponto';
 root.querySelector('[data-action="rhid-attendance-adjust-save"]').click();
 await until(() => !root.querySelector('[data-rhid-adjustment-dialog]'));
 assert.deepEqual(writes[1],{date:'2026-12-08',personKey:'rhid:2',slot:'exit2',time:'17:10',reason:'Conferido no espelho de ponto',fillMissing:false});
 assert.match(report().textContent,/Ausente no Descritivo/);
 comparisonAvailable = false;
 report().querySelector('[data-action="rhid-mascot-reload"]').click();
 await until(() => !report().querySelector('[data-action="rhid-mascot-reload"]').disabled);
 assert.match(report().textContent,/Descritivo Presença indisponível/);
 report().querySelector('[data-action="close-rhid-mascot-report"]').click();
 assert.match(button(2).textContent,/\(—\)/);
 assert.equal(hours(2)['Horas trabalhadas'],'08:40');
 assert.equal(hours(2)['Horas esperadas no mês'],'Indisponível');
 assert.equal(hours(2)['Saldo da prévia'],'Indisponível');
});

test('home RHID flow saves one separate PDF per selected supplier and opens the pending gallery',async t=>{
 const month=rhidSigningMonth();
 const saved=[],gallery=[];let rows=[],galleryActions;
 const data={loadMonth:async()=>rows,saveOriginals:async documents=>{for(const {report,pdf} of documents){saved.push({report,blob:pdf});rows=[...rows,{id:String(saved.length),month:report.month,supplier:report.supplier,original:true,signed:false}];}}};
 const h=setup(t,{rhidMonthlySigningDataFactory:async()=>data,rhidMonthlySigningGalleryFactory:async actions=>{galleryActions=actions;return {open:async month=>gallery.push(month),destroy(){}};}});
 await h.controller.start();
 assert.equal(await h.view.emit('open-rhid-monthly-signing',{value:month}),true);
 const reports=[['1','PRIMEIRO EXEMPLO'],['2','SEGUNDO EXEMPLO']].map(([id,name])=>buildRhidMonthlyReport({month,supplier:{id,name},snapshot:{month,rows:[],presentDates:[]}}));
 await h.panels[0].onReport(reports);
 assert.deepEqual(saved.map(row=>row.report.supplier.id),['1','2']);
 assert.ok(saved.every(row=>row.blob.type==='application/pdf'));
 assert.deepEqual(gallery,[month]);
 await galleryActions.onAddSuppliers();
 assert.equal(h.panels.length,2);
 assert.deepEqual(h.panels[1].opens,[{month}]);
});

test('Baixar todos abre o PDF consolidado no visualizador e mantém a galeria disponível', async t => {
 const dom = new JSDOM('<main id="app"></main>');
 const document = dom.window.document;
 const month = rhidSigningMonth();
 const records = ['1', '2'].map(id => ({
  id, month, supplier: {id, name: `Fornecedor ${id}`}, original: true, signed: false,
 }));
 const pdf = new Blob(['%PDF-consolidado'], {type: 'application/pdf'});
 const original = Promise.withResolvers();
 const downloads = [], previews = [], exports = [];
 const h = setup(t, {
  native: {
   importSharedItems: async () => [],
   previewMedia: async (...args) => { previews.push(args); },
   exportMedia: async (...args) => { exports.push(args); },
  },
  rhidMonthlySigningDataFactory: async () => ({
   loadMonth: async () => records,
   saveSigned: async () => {},
   downloadOriginal: () => original.promise,
   downloadExistingPdfs: async (rows, {signal}) => {
    assert.equal(signal.aborted, false);
    downloads.push(rows);
    return pdf;
   },
  }),
  rhidMonthlySigningGalleryFactory: async options => createRhidMonthlySigningView({...options, document}),
 });
 t.after(() => dom.window.close());

 await h.controller.start();
 assert.equal(await h.view.emit('open-rhid-monthly-signing', {value: month}), true);
 const downloadButton = () => document.querySelector('[data-rhid-download-all]');
 document.querySelector('[data-rhid-original]').click();
 downloadButton().click();
 await tick();

 assert.deepEqual(downloads, [records]);
 assert.equal(previews.length, 1);
 const [[source, name, options]] = previews;
 assert.equal(source, pdf);
 assert.equal(name, `relatorios-rhid-${month}.pdf`);
 assert.equal(options.layout, 'report-pdf');
 assert.equal(options.returnLabel, 'Voltar à galeria');
 assert.deepEqual(exports, []);
 assert.equal(document.querySelector('.rhid-signing-overlay').hidden, false);
 assert.equal(downloadButton().disabled, false);
 assert.equal(options.resolveReturnFocus(), downloadButton());

 original.resolve(new Blob(['%PDF-individual'], {type: 'application/pdf'}));
 await tick();
 assert.equal(previews.length, 1, 'a late individual PDF must not replace the consolidated preview');
});

test('pending RHID gallery sends scan requests through the active platform scanner',async t=>{
 const month=rhidSigningMonth(),record={id:'1',month,supplier:{id:'1',name:'EXEMPLO'},original:true,signed:false};
 const scannerCalls=[];let galleryOptions;
 const h=setup(t,{
  native:{importSharedItems:async()=>[],scanDocument:async options=>{scannerCalls.push(options);return ['escaneado.pdf'];}},
  rhidMonthlySigningDataFactory:async()=>({loadMonth:async()=>[record]}),
  rhidMonthlySigningGalleryFactory:async options=>{galleryOptions=options;return {open:async()=>{},destroy(){}};},
 });
 await h.controller.start();
 assert.equal(await h.view.emit('open-rhid-monthly-signing',{value:month}),true);
 const request=new AbortController();
 assert.equal(typeof galleryOptions.onScanSigned,'function','the gallery receives a scanner callback');
 assert.deepEqual(await galleryOptions.onScanSigned(record,{signal:request.signal}),['escaneado.pdf']);
 assert.equal(scannerCalls.length,1);
 assert.equal(scannerCalls[0].signal,request.signal);
 galleryOptions.onClose();
 assert.equal(galleryOptions.signal.aborted,true);
 assert.deepEqual(await galleryOptions.onScanSigned(record,{signal:request.signal}),[]);
 assert.equal(scannerCalls.length,1,'a closed gallery cannot start a new scan');
});

test('HR opens the signed archive after completion and previews the signed copy', async t => {
 const month = rhidSigningMonth(), record = {id:'1',month,supplier:{id:'1',name:'Exemplo'},original:true,signed:true};
 const pdf = new Blob(['%PDF-assinado'],{type:'application/pdf'});
 const opens = [], previews = [];
 let galleryOptions;
 const h = setup(t,{
  native:{importSharedItems:async()=>[],previewMedia:async (...args)=>previews.push(args)},
  rhidMonthlySigningDataFactory:async()=>({loadMonth:async()=>[record],downloadSigned:async(row,{signal})=>{
   assert.equal(row,record);assert.equal(signal.aborted,false);return pdf;
  }}),
  rhidMonthlySigningGalleryFactory:async options=>{
   galleryOptions=options;return {open:async selected=>opens.push(selected),destroy(){}};
  },
 });
 await h.controller.start();
 assert.equal(await h.view.emit('open-rhid-monthly-signing',{value:month}),false);
 assert.equal(await h.view.emit('open-rhid-signed-gallery'),true);
 assert.equal(galleryOptions.signedOnly,true);
 assert.deepEqual(opens,[month]);
 assert.equal(h.panels.length,0);
 await galleryOptions.onPreviewSigned(record);
 assert.equal(previews[0][0],pdf);
 assert.equal(previews[0][1],`rhid-assinado-${month}-1.pdf`);
 assert.equal(previews[0][2].returnLabel,'Voltar à galeria');
});

test('RHID obtains SharePoint permission on demand without prompting from a passive home refresh', async t => {
 const read = 'https://energeticaltda-my.sharepoint.com/AllSites.Read';
 const write = 'https://energeticaltda-my.sharepoint.com/AllSites.Write';
 const month = rhidSigningMonth();
 const account = {homeAccountId:'rhid-authorization'};
 const granted = new Set(), requests = [];
 let rows = [], attempts = 0;
 const auth = {
  initialize: async () => account,
  getToken: async ([scope]) => {
   if (scope === read) attempts++;
   if (!granted.has(scope)) throw Object.assign(new Error('Microsoft authorization required'), {code:'AUTH_REQUIRED'});
   return 'token';
  },
  authorize: async ([scope], options) => {
   assert.equal(options.interaction, 'popup');
   requests.push(scope);
   granted.add(scope);
  },
 };
 const h = setup(t, {
  auth,
  rhidMonthlySigningDataFactory: async ({tokenProvider}) => ({
   loadMonth: async () => { await tokenProvider([read]); return rows; },
   saveOriginals: async ([{report}]) => {
    await tokenProvider([write]);
    rows = [{id:'1',month,supplier:report.supplier,original:true,signed:false}];
   },
  }),
  rhidMonthlySigningGalleryFactory: async () => ({open:async () => {},destroy(){}}),
 });
 h.view.isRhidSigningHomeVisible = () => true;
 await h.controller.start();
 for (let i=0; i<10 && !attempts; i++) await tick();
 assert.ok(attempts);
 assert.deepEqual(requests, []);
 assert.equal(await h.view.emit('open-rhid-monthly-signing', {value:month}), true);
 assert.deepEqual(requests, [read]);

 const report = buildRhidMonthlyReport({month,supplier:{id:'1',name:'EXEMPLO'},snapshot:{month,rows:[],presentDates:[]}});
 await h.panels[0].onReport(report);
 assert.deepEqual(requests, [read, write]);
 assert.equal(rows[0].original, true);
});

test('late RHID gallery cannot open after sign-out',async t=>{
 let resolveGallery,opens=0,destroys=0;
 const month=rhidSigningMonth(),rows=[{id:'1',month,supplier:{id:'1',name:'EXEMPLO'},original:true,signed:false}];
 const h=setup(t,{rhidMonthlySigningDataFactory:async()=>({loadMonth:async()=>rows}),rhidMonthlySigningGalleryFactory:()=>new Promise(resolve=>{resolveGallery=resolve;})});
 await h.controller.start();
 const pending=h.view.emit('open-rhid-monthly-signing',{value:month});
 for(let i=0;i<10&&!resolveGallery;i++)await tick();
 assert.equal(typeof resolveGallery,'function');
 await h.view.emit('sign-out');
 resolveGallery({open:async()=>{opens++;},destroy(){destroys++;}});
 assert.equal(await pending,false);
 assert.equal(opens,0);
 assert.equal(destroys,1);
});
test('completed month stays hidden after reopening the app on the same device',async t=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),values=new Map();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}});
 t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage;});
 const month=rhidSigningMonth(),rows=[{id:'1',month,supplier:{id:'1',name:'EXEMPLO'},original:true,signed:true}];
 const extra={rhidMonthlySigningDataFactory:async()=>({loadMonth:async()=>rows})};
 const first=setup(t,extra);await first.controller.start();
 assert.equal(await first.view.emit('open-rhid-monthly-signing',{value:month}),false);
 assert.equal(first.renders.at(-1).rhidMonthlySigning,null);
 first.controller.stop();
 const second=setup(t,extra);await second.controller.start();
 assert.equal(second.renders.at(-1).rhidMonthlySigning,null);
});
test('visible home checks SharePoint and hides a month completed on another device',async t=>{
 const month=rhidSigningMonth();let reads=0;
 const h=setup(t,{rhidMonthlySigningDataFactory:async()=>({loadMonth:async()=>{reads++;return [{id:'1',month,supplier:{id:'1',name:'EXEMPLO'},original:true,signed:true}];}})});
 h.view.isRhidSigningHomeVisible=()=>true;
 await h.controller.start();
 for(let i=0;i<10&&!reads;i++)await tick();
 assert.equal(reads,1);
 assert.equal(h.renders.at(-1).rhidMonthlySigning,null);
});
test('signing path refuses a different month or a shortened report before saving',async t=>{
 const month=rhidSigningMonth(),other=month==='2026-09'?'2026-08':'2026-09';let writes=0;
 const h=setup(t,{rhidMonthlySigningDataFactory:async()=>({loadMonth:async()=>[],saveOriginals:async()=>{writes++;}})});
 await h.controller.start();await h.view.emit('open-rhid-monthly-signing',{value:month});
 const make=options=>buildRhidMonthlyReport({month:options.month||month,supplier:{id:'1',name:'EXEMPLO'},snapshot:{month:options.month||month,rows:[],presentDates:[]},...options});
 await assert.rejects(h.panels[0].onReport(make({month:other})),/competência RHID/i);
 await assert.rejects(h.panels[0].onReport(make({endDate:`${month}-15`})),/mês completo/i);
 assert.equal(writes,0);
});
test('old account RHID rows cannot route a new account into its gallery',async t=>{
 const month=rhidSigningMonth(),accountA={homeAccountId:'rhid-a'},accountB={homeAccountId:'rhid-b'};
 let releaseA,created=0,opened=0;
 const h=setup(t,{auth:{initialize:async()=>accountA,signIn:async()=>accountB,signOut:async()=>{},getToken:async()=>''},
  rhidMonthlySigningDataFactory:async()=>{created++;return {loadMonth:async()=>created===1?new Promise(resolve=>{releaseA=()=>resolve([{id:'1',month,supplier:{id:'1',name:'A'},original:true,signed:false}]);}):[]};},
  rhidMonthlySigningGalleryFactory:async()=>({open:async()=>{opened++;},destroy(){}})});
 await h.controller.start();
 const oldRequest=h.view.emit('open-rhid-monthly-signing',{value:month});
 for(let i=0;i<10&&!releaseA;i++)await tick();
 assert.equal(typeof releaseA,'function');
 await h.view.emit('sign-out');await h.view.emit('sign-in');
 assert.equal(await h.view.emit('open-rhid-monthly-signing',{value:month}),true);
 releaseA();assert.equal(await oldRequest,false);
 assert.equal(opened,0);assert.equal(h.panels.length,1);
});
test('monthly report supplies a PDF opener invalidated by closing the panel',async t=>{
 const h=setup(t);await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const panel=h.panels[0];assert.equal(typeof panel.onReport,'function');panel.onClose();
 await assert.rejects(panel.onReport({}, {signal:new AbortController().signal}),{name:'AbortError'});
});
test('monthly controller opens the actual unsigned PDF without posting documents or changing the flow',async t=>{
 const previews=[];const h=setup(t,{native:{importSharedItems:async()=>[],previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');const before=h.calls.length;
 const report=buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}});
 const resolveReturnFocus=()=> 'report-control';
 await h.panels[0].onReport(report,{signal:new AbortController().signal,resolveReturnFocus});
 assert.equal(previews.length,1);assert.equal(previews[0].blob.type,'application/pdf');assert.equal(previews[0].options.layout,'report-pdf');
 assert.equal(previews[0].name,'presencas-rhid-2026-10-fornecedor-1.pdf');
 assert.equal(previews[0].options.resolveReturnFocus,resolveReturnFocus);
 const pdf=await PDFDocument.load(await previews[0].blob.arrayBuffer());assert.equal(pdf.getForm().getFields().filter(f=>f instanceof PDFSignature).length,2);
 assert.equal(h.calls.length,before);assert.equal(h.store.getState().activeFlow,null);
});

// Omitting logo loading in the real report callback produces an unbranded PDF.
test('monthly controller embeds the official logo in every generated employee page', async t => {
 const previews=[];
 const h=setup(t,{native:{importSharedItems:async()=>[],previewMedia:async blob=>previews.push(await blob)}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const reports=[['1','PRIMEIRO EXEMPLO'],['2','SEGUNDO EXEMPLO']].map(([id,name])=>buildRhidMonthlyReport({month:'2026-10',supplier:{id,name},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 await h.panels[0].onReport(reports);
 const pdf=await PDFDocument.load(await previews[0].arrayBuffer());
 for(const page of pdf.getPages()){
  const objects=page.node.Resources()?.lookup(PDFName.of('XObject'));
  assert.ok(objects?.entries().some(([,ref])=>pdf.context.lookup(ref).dict.get(PDFName.of('Subtype'))?.toString()==='/Image'),'logo oficial incorporada em cada página');
 }
});

test('default monthly logo loader uses the bundled official PNG and embeds it in the output', async t => {
 t.mock.method(globalThis,'fetch',async url=>String(url).endsWith('/assets/logo-energetica-oficial.png')?new Response(companyLogo):new Response('missing',{status:404}));
 const previews=[],h=setup(t,{rhidReportLogoLoader:undefined,native:{importSharedItems:async()=>[],previewMedia:async blob=>previews.push(await blob)}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 await h.panels[0].onReport(buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 const pdf=await PDFDocument.load(await previews[0].arrayBuffer());
 const objects=pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'));
 assert.ok(objects.entries().some(([,ref])=>pdf.context.lookup(ref).dict.get(PDFName.of('Subtype'))?.toString()==='/Image'));
});

test('closing the monthly report while its logo loads cannot open a stale employee PDF',async t=>{
 let resolveLogo;const previews=[];
 const h=setup(t,{rhidReportLogoLoader:()=>new Promise(resolve=>{resolveLogo=resolve;}),native:{importSharedItems:async()=>[],previewMedia:async blob=>previews.push(await blob)}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const panel=h.panels[0],pending=panel.onReport(buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 const rejected=assert.rejects(pending,{name:'AbortError'});await tick();panel.onClose();resolveLogo(companyLogo);await rejected;
 assert.equal(previews.length,0);assert.equal(h.store.getState().attachments.length,0);
});

test('monthly batch opens one PDF and signs the employee and representative of the displayed second page',async t=>{
 const previews=[];const signature=new Blob(['signature'],{type:'image/png'});
 const h=setup(t,{native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})},loadBernardoSignature:async()=>signature});
 h.client.prepareSignatureEvidence=async()=>({id:'abcdef0123456789abcdef0123456789',signedAt:'2026-10-10T09:00:00Z'});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');const before=h.calls.length;
 const reports=[['1','FUNCIONÁRIO PRIMEIRO'],['7','FUNCIONÁRIO SEGUNDO']].map(([id,name])=>buildRhidMonthlyReport({month:'2026-10',supplier:{id,name},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 await h.panels[0].onReport(reports);const preview=previews[0],pdf=await PDFDocument.load(await preview.blob.arrayBuffer());
 assert.equal(previews.length,1);assert.equal(pdf.getPageCount(),2);assert.match(preview.name,/fornecedores/);
 await preview.options.onSign({page:2});await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:signature});
 for(let i=0;i<12;i++)await tick();
 let placement=h.renders.at(-1).signaturePlacement;assert.equal(placement.status,'ready');assert.equal(placement.selection.page,2);assert.equal(placement.signerName,'FUNCIONÁRIO SEGUNDO');
 await h.view.emit('signature-placement-close');
 assert.equal(previews.at(-1).options.initialPage,2,'return to the same employee instead of signing someone else');
 await previews.at(-1).options.onStamp({page:2});for(let i=0;i<12;i++)await tick();
 placement=h.renders.at(-1).signaturePlacement;assert.equal(placement.status,'ready');assert.equal(placement.selection.page,2);assert.equal(placement.signerName,'BERNARDO NOTINI');
 assert.equal(h.calls.length,before);assert.equal(h.store.getState().attachments.length,0);
});

test('monthly callback accepts singleton arrays and large batches keep a bounded PDF filename',async t=>{
 const previews=[],h=setup(t,{native:{importSharedItems:async()=>[],previewMedia:async(blob,name)=>previews.push({blob:await blob,name})}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const reports=Array.from({length:30},(_,index)=>buildRhidMonthlyReport({month:'2026-10',supplier:{id:String(1000+index),name:`FUNCIONÁRIO EXEMPLO ${index}`},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 await h.panels[0].onReport(reports);assert.ok(previews[0].name.length<=128);assert.match(previews[0].name,/\.pdf$/);assert.equal((await PDFDocument.load(await previews[0].blob.arrayBuffer())).getPageCount(),30);
 await h.panels[0].onReport([reports[0]]);assert.equal(previews[1].name,'presencas-rhid-2026-10-fornecedor-1000.pdf');
});

test('monthly PDF drawing cancels back to the unchanged preview and does not post a document',async t=>{
 const previews=[];let closes=0;
 const h=setup(t,{native:{importSharedItems:async()=>[],closePreview(){closes++;},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const panel=h.panels[0],report=buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}});
 await panel.onReport(report);const original=previews[0],before=h.calls.length;
 assert.equal(typeof original.options.onSign,'function');
 assert.equal(typeof original.options.onStamp,'function');
 await original.options.onSign({blob:original.blob,fileName:original.name});
 assert.equal(closes,1);assert.equal(panel.suspended,true);assert.deepEqual(h.pads,['rhid-monthly-report']);
 await h.view.emit('signature-cancelled',{fileId:'rhid-monthly-report'});
 assert.equal(panel.suspended,false);assert.equal(previews.at(-1).blob,original.blob);
 assert.equal(h.calls.length,before);assert.equal(h.store.getState().activeFlow,null);
 panel.onClose();assert.equal(await original.options.onSign({blob:original.blob,fileName:original.name}),false);
 assert.equal(h.pads.length,1,'prévia antiga não abre desenho após fechar relatório');
});

test('monthly signature uses the employee field, preserves the original on cancel and returns the confirmed PDF',async t=>{
 const previews=[],evidenceCalls=[],signedInputs=[],confirmations=[];
 const evidence={id:'abcdef0123456789abcdef0123456789',signedAt:'2026-10-10T09:00:00Z'};
 const h=setup(t,{native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})},
 signPdfAttachment:async input=>{signedInputs.push(input);return new Blob([await input.documentBlob.arrayBuffer()],{type:'application/pdf'});}});
 h.client.prepareSignatureEvidence=async input=>{evidenceCalls.push(input);return evidence;};
 h.client.confirmSignatureEvidence=async input=>{confirmations.push(input);return {mediaUrl:'/signed-preview'};};
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const report=buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}});
 await h.panels[0].onReport(report);const original=previews[0];
 assert.equal(typeof original.options.onSign,'function');
 await original.options.onSign({blob:original.blob,fileName:original.name});
 const signature=new Blob(['signature'],{type:'image/png'});
 await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:signature});
 for(let n=0;n<12;n++)await tick();
 const placement=h.renders.at(-1).signaturePlacement;
 assert.equal(placement.status,'ready');assert.equal(placement.signerName,'FUNCIONÁRIO EXEMPLO');
 const pdf=await PDFDocument.load(await original.blob.arrayBuffer());
 const box=pdf.getForm().getField('rhid_employee').acroField.getWidgets()[0].getRectangle();
 const [width,height]=[pdf.getPage(0).getWidth(),pdf.getPage(0).getHeight()];
 assert.equal(placement.selection.page,1);assert.ok(Math.abs(placement.selection.x-(box.x+box.width/2)/width)<.001);
 assert.ok(Math.abs(placement.selection.y-(box.y+box.height/2)/height)<.001);
 const employeeGeometry=signatureLayoutGeometry('',{pageWidth:width,pageHeight:height,scale:placement.selection.scale,integrity:true});
 assert.ok(employeeGeometry.width<=box.width+.01&&employeeGeometry.height<=box.height+.01,'cartão completo cabe no campo do funcionário');
 assert.equal(await h.view.emit('signature-placement-position',{point:placement.selection}),true);
 assert.equal(signedInputs[0].signatureBlob,signature);assert.equal(signedInputs[0].integrityId,evidence.id);
 assert.equal(evidenceCalls[0].documentBlob,original.blob);assert.equal(confirmations.length,1);
 assert.equal(previews.at(-1).blob,confirmations[0].documentBlob);
 assert.equal(previews.at(-1).name,'presencas-rhid-2026-10-fornecedor-1-assinado.pdf');
 assert.equal(h.panels[0].suspended,false);assert.equal(h.store.getState().attachments.length,0);
 assert.equal(h.store.getState().activeFlow,null,'assinar não cria um fluxo de postagem');
});

test('monthly report inserts Bernardo in the company field after employee signing and preserves both in one PDF',async t=>{
 const previews=[],inputs=[],confirmations=[];
 const signature=signaturePng();
 const h=setup(t,{native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})},
 loadBernardoSignature:async()=>signature,signPdfAttachment:async input=>{inputs.push(input);return signPdfAttachment(input);}});
 let n=0;
 h.client.prepareSignatureEvidence=async()=>({id:String(++n).padStart(32,'a'),signedAt:'2026-10-10T09:00:00Z'});
 h.client.confirmSignatureEvidence=async input=>{confirmations.push(input);return {mediaUrl:'/signed-preview'};};
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const report=buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}});
 await h.panels[0].onReport(report);
 const original=previews[0];
 assert.equal(typeof original.options.onStamp,'function');
 await original.options.onSign();
 await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:signature});
 for(let i=0;i<12;i++)await tick();
 let placement=h.renders.at(-1).signaturePlacement;
 assert.equal(placement.status,'ready');
 assert.equal(await h.view.emit('signature-placement-position',{point:placement.selection}),true);
 const employeeCopy=previews.at(-1);
 await employeeCopy.options.onStamp();
 for(let i=0;i<12;i++)await tick();
 placement=h.renders.at(-1).signaturePlacement;
 assert.equal(placement.status,'ready');assert.equal(placement.signerName,'BERNARDO NOTINI');
 const pdf=await PDFDocument.load(await employeeCopy.blob.arrayBuffer());
 const box=pdf.getForm().getField('rhid_representative').acroField.getWidgets()[0].getRectangle(),page=pdf.getPage(0);
 assert.ok(Math.abs(placement.selection.x-(box.x+box.width/2)/page.getWidth())<.001);
 assert.ok(Math.abs(placement.selection.y-(box.y+box.height/2)/page.getHeight())<.001);
 const companyGeometry=signatureLayoutGeometry('',{pageWidth:page.getWidth(),pageHeight:page.getHeight(),scale:placement.selection.scale,integrity:true});
 assert.ok(companyGeometry.width<=box.width+.01&&companyGeometry.height<=box.height+.01,'cartão completo cabe no campo da empresa');
 assert.equal(inputs.length,1,'inserir Bernardo ainda aguarda confirmar');
 assert.equal(await h.view.emit('signature-placement-position',{point:placement.selection}),true);
 const final=previews.at(-1);
 assert.equal(inputs[1].documentBlob,employeeCopy.blob,'segunda assinatura usa o PDF já assinado');
 assert.equal(final.blob,confirmations[1].documentBlob);
 const finalPdf=await PDFDocument.load(await final.blob.arrayBuffer());
 assert.equal(finalPdf.getPageCount(),1);assert.equal(finalPdf.getForm().getFields().length,2);
 const task=getDocument({data:new Uint8Array(await final.blob.arrayBuffer()),useSystemFonts:true});t.after(()=>task.destroy());
 const reader=await task.promise,text=(await (await reader.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');
 assert.match(text,/BERNARDO NOTINI/);assert.match(text,/FUNCIONÁRIO EXEMPLO/);assert.equal(text.match(/REGISTRO:/g)?.length,2,'ambas as assinaturas e registros permanecem');
 assert.equal(h.pads.length,1,'assinatura pronta de Bernardo não exige desenho');
 assert.equal(h.store.getState().attachments.length,0);
});

test('closing the monthly panel while signature confirmation is pending cannot reopen or replace the report',async t=>{
 const previews=[];let resolve;
 const confirmed=new Promise(r=>resolve=r);
 const h=setup(t,{native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})},
 signPdfAttachment:async input=>new Blob([await input.documentBlob.arrayBuffer()],{type:'application/pdf'})});
 h.client.prepareSignatureEvidence=async()=>({id:'abcdef0123456789abcdef0123456789',signedAt:'2026-10-10T09:00:00Z'});
 h.client.confirmSignatureEvidence=()=>confirmed;
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const report=buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}});
 await h.panels[0].onReport(report);
 assert.equal(typeof previews[0].options.onSign,'function');
 await previews[0].options.onSign();await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:new Blob(['signature'],{type:'image/png'})});
 for(let i=0;i<12;i++)await tick();
 const attempt=h.view.emit('signature-placement-position',{point:h.renders.at(-1).signaturePlacement.selection});
 await tick();h.panels[0].onClose();resolve({mediaUrl:'/late-signed'});
 assert.equal(await attempt,false);assert.equal(previews.length,1);
 assert.equal(h.store.getState().attachments.length,0);
});
test('monthly controller cancels pending data on sign-out, and cannot borrow new credentials',async t=>{
 let resolve;const pending=new Promise(r=>resolve=r);
 const h=setup(t,{rhidMonthlyDataFactory:async()=>({loadSuppliers:()=>pending})});await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 const data=h.panels[0].data,request=data.loadSuppliers(),rejected=assert.rejects(request,{name:'AbortError'});await tick();await h.view.emit('sign-out');await rejected;
 resolve([{id:'1',name:'TESTER'}]);assert.equal(h.panels[0].destroyed,1);await assert.rejects(data.loadMonth('2026-09'),{name:'AbortError'});
});

test('monthly drawing is closed before another account signs in',async t=>{
 const dom=new JSDOM('<main id="app"></main>');t.after(()=>dom.window.close());
 dom.window.HTMLCanvasElement.prototype.getContext=()=>null;
 const root=dom.window.document.querySelector('#app'),realView=createChatView(root),handlers=new Map();
 const view={...realView,on(type,handler){handlers.set(type,handler);return realView.on(type,handler);}};
 const previews=[],h=setup(t,{view,auth:{initialize:async()=>({homeAccountId:'account-a'}),signIn:async()=>({homeAccountId:'account-b'}),signOut:async()=>{},getToken:async()=> 'test'},
 native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})}});
 await h.controller.start();await handlers.get('open-rhid-monthly-report')({});
 await h.panels[0].onReport(buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 await previews[0].options.onSign();assert.ok(root.querySelector('[data-signature-pad-dialog]'));
 await handlers.get('sign-out')({});await handlers.get('sign-in')({});
 assert.equal(root.querySelector('[data-signature-pad-dialog]'),null,'desenho da conta A não reaparece na conta B');
 assert.equal(view.openSignaturePad('new-account-document'),true,'novo desenho não fica bloqueado');
 assert.equal(previews.length,1,'cancelamento do desenho no logout não reabre o PDF antigo');
});

test('editing Bernardo keeps the representative identity and company field',async t=>{
 const previews=[],h=setup(t,{loadBernardoSignature:async()=>new Blob(['stamp'],{type:'image/png'}),
 native:{importSharedItems:async()=>[],closePreview(){},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})}});
 h.client.prepareSignatureEvidence=async()=>({id:'abcdef0123456789abcdef0123456789',signedAt:'2026-10-10T09:00:00Z'});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 await h.panels[0].onReport(buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 await previews[0].options.onStamp();for(let i=0;i<12;i++)await tick();
 const first=h.renders.at(-1).signaturePlacement;assert.equal(first.signerName,'BERNARDO NOTINI');
 await h.view.emit('signature-placement-edit');assert.equal(h.pads.at(-1),'rhid-monthly-report');
 await h.view.emit('signature-captured',{fileId:'rhid-monthly-report',file:new Blob(['edited'],{type:'image/png'})});
 for(let i=0;i<12;i++)await tick();
 const edited=h.renders.at(-1).signaturePlacement;
 assert.equal(edited.signerName,'BERNARDO NOTINI');assert.deepEqual(edited.selection,first.selection);
});

test('Bernardo loading keeps the PDF visible and closing the preview cancels the pending action',async t=>{
 let resolve;const pending=new Promise(r=>resolve=r),previews=[];let closes=0;
 const h=setup(t,{loadBernardoSignature:()=>pending,native:{importSharedItems:async()=>[],closePreview(){closes++;},previewMedia:async(blob,name,options)=>previews.push({blob:await blob,name,options})}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');
 await h.panels[0].onReport(buildRhidMonthlyReport({month:'2026-10',supplier:{id:'1',name:'FUNCIONÁRIO EXEMPLO'},snapshot:{month:'2026-10',rows:[],presentDates:[]}}));
 const attempt=previews[0].options.onStamp();await tick();
 assert.equal(closes,0,'prévia permanece utilizável enquanto a imagem carrega');assert.equal(h.panels[0].suspended,false);
 assert.equal(typeof previews[0].options.onClose,'function');previews[0].options.onClose();
 resolve(new Blob(['stamp'],{type:'image/png'}));assert.equal(await attempt,false);
 assert.equal(h.panels[0].suspended,false);assert.equal(h.renders.at(-1).signaturePlacement,null);
});
test('monthly panel from a late factory is discarded after controller stop',async t=>{
 let resolve;const pending=new Promise(r=>resolve=r);const h=setup(t,{rhidMonthlyFactory:()=>pending});await h.controller.start();
 const opening=h.view.emit('open-rhid-monthly-report');await tick();h.controller.stop();let opens=0,destroys=0;resolve({open(){opens++;},destroy(){destroys++;}});
 assert.equal(await opening,false);await tick();assert.equal(opens,0);assert.equal(destroys,1);
});
test('closing monthly report invalidates its data source',async t=>{
 const h=setup(t);await h.controller.start();await h.view.emit('open-rhid-monthly-report');const panel=h.panels[0];panel.onClose();await assert.rejects(panel.data.loadMonth('2026-09'),{name:'AbortError'});assert.equal(panel.destroyed,1);
});
test('controller monthly transport receives the per-query cancellation signal',async t=>{
 let signal,resolve;const pending=new Promise(r=>resolve=r);
 const h=setup(t,{client:{sendText:async()=>({status:'processed',messages:[]}),getRhidAttendanceMonth:async(month,options)=>{signal=options?.signal;await pending;return {month,presentDates:[],rows:[]};}}});
 await h.controller.start();await h.view.emit('open-rhid-monthly-report');const request=h.panels[0].data.loadMonth('2026-10');const rejected=assert.rejects(request,{name:'AbortError'});await tick();assert.ok(signal);h.panels[0].onClose();await rejected;assert.equal(signal.aborted,true);resolve();
});
