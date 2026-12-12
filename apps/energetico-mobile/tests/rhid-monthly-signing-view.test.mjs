import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {PDFDocument} from 'pdf-lib';
import {createNativePorts} from '../src/native/native-ports.js';
import {createRhidMonthlySigningView} from '../src/ui/rhid-monthly-signing-view.js';
import {scannedPages} from './helpers/scanned-pages.mjs';

test('pending PDF attachment offers scanning and the file gallery',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const file=new File(['%PDF-1.7'],'escaneado.pdf',{type:'application/pdf'});
 const record={id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signed:false};
 const view=createRhidMonthlySigningView({document:doc,data:{
  loadMonth:async()=>[record],
  saveSigned:async(row,pdf)=>{events.push(['save',row.id,pdf.name]);},
 },onScanSigned:async row=>{events.push(['scan',row.id]);return[file];}});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 const attach=doc.querySelector('[data-rhid-source-toggle="1"]');
 assert.ok(attach,'the attach button must open source options before launching a picker');
 attach.click();
 const sources=doc.querySelector('[data-rhid-sources="1"]');
 assert.ok(sources);
 assert.deepEqual([...sources.querySelectorAll('button,label')].map(node=>node.textContent.trim()),['Escanear','Galeria de arquivos','Cancelar']);
 assert.equal(sources.querySelector('input[type="file"]').accept,'application/pdf,.pdf');
 sources.querySelector('[data-rhid-source-scan="1"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,[['scan','1']]);
 assert.match(doc.querySelector('[data-rhid-draft="1"]')?.textContent || '',/escaneado\.pdf/);
 doc.querySelector('[data-rhid-submit="1"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,[['scan','1'],['save','1','escaneado.pdf']]);
});

test('a single page from the native scanner can be previewed and submitted as a PDF', {timeout:5000}, async t => {
 const dom = new JSDOM('<main id="app"></main>');
 const doc = dom.window.document;
 const fixture = await scannedPages([[[80,120,'red',6]]]);
 const native = createNativePorts(fixture);
 const record = {id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signed:false};
 const submitted = [];
 const previewed = [];
 const view = createRhidMonthlySigningView({
  document:doc,
  data:{loadMonth:async()=>[record],saveSigned:async (row,file)=>submitted.push([row,file])},
  onScanSigned:()=>native.scanDocument(),
  onPreviewDraft:async file=>previewed.push(file),
 });
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open(record.month);
 doc.querySelector('[data-rhid-source-toggle="1"]').click();
 const scanFinished = new Promise(resolve => {
  const observer = new dom.window.MutationObserver(() => {
   if (doc.querySelector('[data-rhid-draft="1"], [role="alert"]')) {
    observer.disconnect();
    resolve();
   }
  });
  t.after(()=>observer.disconnect());
  observer.observe(view.element, {childList:true,subtree:true});
 });
 doc.querySelector('[data-rhid-source-scan="1"]').click();
 await scanFinished;
 assert.equal(doc.querySelector('[role="alert"]')?.textContent, undefined);
 assert.deepEqual(submitted, []);

 const preview = doc.querySelector('[data-rhid-draft-preview="1"]');
 assert.match(preview.textContent, /documento-1\.pdf/);
 preview.click();
 const [pdfFile] = previewed;
 assert.equal(pdfFile.type, 'application/pdf');
 const pdf = await PDFDocument.load(await pdfFile.arrayBuffer());
 assert.equal(pdf.getPageCount(), 1);
 const page = pdf.getPage(0);
 assert.equal(page.getWidth()/page.getHeight(), 120/80, 'preserve the visible orientation of the scan');

 doc.querySelector('[data-rhid-submit="1"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(submitted, [[record,pdfFile]]);
});

test('signed archive shows only confirmed PDFs and loads another competency on selection', async t => {
 const dom = new JSDOM('<main id="app"><button id="archive">Galeria</button></main>');
 const doc = dom.window.document, inspected = [];
 const button = doc.querySelector('#archive');
 button.focus();
 const view = createRhidMonthlySigningView({
  document:doc,signedOnly:true,
  data:{
   loadSignedMonths:async()=>['2026-11','2026-09'],
   loadMonth:async (month,{signedOnly})=>{
    assert.equal(signedOnly,true);
    return [
     {id:'1',month,supplier:{name:`Fornecedor ${month}`},signed:true},
     {id:'2',month,supplier:{name:'Pendente'},signed:false},
    ];
   },
  },
  onPreviewSigned:async record=>inspected.push(record.month),
 });
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 const dialog = doc.querySelector('[aria-label="Galeria RHID assinados"]');
 const month = dialog.querySelector('select');
 assert.equal(month.value,'2026-11');
 assert.deepEqual([...month.options].map(option=>option.value),['2026-11','2026-09']);
 assert.equal(dialog.querySelectorAll('li').length,1);
 assert.equal(dialog.querySelector('[data-rhid-original], [data-rhid-add], input[type="file"]'),null);
 dialog.querySelector('[data-rhid-preview-signed]').click();
 await new Promise(resolve=>setImmediate(resolve));
 month.value = '2026-09';
 month.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(dialog.querySelector('strong').textContent,/2026-09/);
 assert.equal(dialog.querySelector('select').value,'2026-09');
 dialog.querySelector('[data-rhid-preview-signed]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(inspected,['2026-11','2026-09']);
 const pointerClick = () => new dom.window.MouseEvent('click',{bubbles:true,detail:1});
 view.element.dispatchEvent(pointerClick());
 assert.equal(view.element.hidden,false,'the click from the opening touch can land on the new backdrop');
 view.element.dispatchEvent(new dom.window.Event('pointerdown',{bubbles:true}));
 view.element.dispatchEvent(pointerClick());
 assert.equal(view.element.hidden,true);
 assert.equal(doc.activeElement,button);
});

test('gallery stages signed PDFs from the file picker per supplier and submits only on confirmation',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const records=['1','2','3'].map(id=>({id,month:'2026-12',supplier:{id,name:`Fornecedor ${id}`},original:true,signed:id==='3'}));
 const view=createRhidMonthlySigningView({
  document:doc,
  data:{loadMonth:async()=>records,saveSigned:async(record,file)=>{
   events.push([record.id,file.name,file.type,await file.text()]);
   records[records.indexOf(record)]={...record,signed:true};
  }},
  onPreviewDraft:async file=>events.push(['preview',file.name,await file.text()]),
 });
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 assert.deepEqual([...doc.querySelectorAll('[data-rhid-original]')].map(node=>node.dataset.rhidOriginal),['1','2']);
 const selectFile=async (id,file)=>{
  doc.querySelector(`[data-rhid-source-toggle="${id}"]`).click();
  const input=doc.querySelector(`[data-rhid-signed="${id}"]`);
  Object.defineProperty(input,'files',{configurable:true,value:[file]});
  input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  await new Promise(resolve=>setImmediate(resolve));
 };
 await selectFile('1',new File(['%PDF-1.7'],'assinado.PDF'));
 assert.equal(doc.querySelector('[role="alert"]'),null,'a valid PDF can arrive without a MIME type');
 const firstDraft=doc.querySelector('[data-rhid-draft="1"]');
 assert.match(firstDraft.closest('li').querySelector('strong').textContent,/Fornecedor 1/);
 assert.match(firstDraft.textContent,/assinado\.PDF/);
 await selectFile('2',new File(['%PDF-1.7'],'outro.pdf',{type:'application/octet-stream'}));
 assert.deepEqual(events,[]);
 doc.querySelector('[data-rhid-draft-preview="1"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 doc.querySelector('[data-rhid-draft-cancel="2"]').click();
 assert.equal(doc.querySelector('[data-rhid-draft="2"]'),null);
 assert.ok(doc.querySelector('[data-rhid-source-toggle="2"]'));
 assert.deepEqual(events,[['preview','assinado.PDF','%PDF-1.7']]);
 const submit=doc.querySelector('[data-rhid-submit="1"]');
 submit.click();
 submit.click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,[['preview','assinado.PDF','%PDF-1.7'],['1','assinado.PDF','application/pdf','%PDF-1.7']]);
 assert.equal(doc.querySelector('[data-rhid-draft="1"]'),null);
 assert.deepEqual([...doc.querySelectorAll('[data-rhid-original]')].map(node=>node.dataset.rhidOriginal),['2']);
});

test('gallery rejects non-PDF contents and retains the valid draft for upload retries',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const records=[{id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signed:false}];
 let attempts=0;
 const view=createRhidMonthlySigningView({document:doc,data:{loadMonth:async()=>records,saveSigned:async record=>{
  if(++attempts===1)throw new Error('Falha no envio');
  records[0]={...record,signed:true};
 }}});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 const selectFile=async file=>{
  const input=doc.querySelector('[data-rhid-signed="1"]');
  Object.defineProperty(input,'files',{configurable:true,value:[file]});
  input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  await new Promise(resolve=>setImmediate(resolve));
 };
 doc.querySelector('[data-rhid-source-toggle="1"]').click();
 await selectFile(new File(['texto'],'falso.pdf',{type:'application/pdf'}));
 assert.match(doc.querySelector('[role="alert"]')?.textContent||'',/PDF válido/);
 assert.equal(doc.querySelector('[data-rhid-submit="1"]'),null);
 assert.equal(attempts,0);
 await selectFile(new File(['%PDF-1.7'],'assinado.pdf',{type:'application/pdf'}));
 doc.querySelector('[data-rhid-submit="1"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(doc.querySelector('[role="alert"]')?.textContent||'',/Falha no envio/);
 assert.equal(doc.querySelector('[data-rhid-submit="1"]').disabled,false);
 assert.match(doc.querySelector('[data-rhid-draft="1"]').textContent,/assinado\.pdf/);
 doc.querySelector('[data-rhid-submit="1"]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(attempts,2);
 assert.equal(doc.querySelector('[role="alert"]'),null);
 assert.equal(doc.querySelector('.rhid-signing-dialog li'),null);
 assert.match(doc.querySelector('[role="status"]').textContent,/Todos os documentos foram assinados/);
});

test('gallery can add suppliers and confirm a previously uploaded PDF',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const records=[{id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signedAttachment:true,signed:false}];
 const view=createRhidMonthlySigningView({document:doc,data:{loadMonth:async()=>records,saveSigned:async()=>{},confirmSigned:async()=>{events.push('confirm');records[0]={...records[0],signed:true};}},onAddSuppliers:async()=>events.push('add')});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 assert.equal(doc.querySelector('[data-rhid-signed]'),null);
 assert.match(doc.querySelector('.rhid-signing-dialog li').textContent,/PDF recebido; confirme o registro/);
 doc.querySelector('[data-rhid-confirm]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(doc.querySelector('.rhid-signing-dialog li'),null);
 assert.match(doc.querySelector('[role="status"]').textContent,/Todos os documentos foram assinados/);
 doc.querySelector('[data-rhid-add]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,['confirm','add']);
});
