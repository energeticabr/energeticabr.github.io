import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createRhidMonthlySigningView} from '../src/ui/rhid-monthly-signing-view.js';

test('pending PDF attachment offers scanning and the file gallery',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const file=new dom.window.File(['%PDF-1.7'],'escaneado.pdf',{type:'application/pdf'});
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
 assert.deepEqual(events,[['scan','1'],['save','1','escaneado.pdf']]);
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

test('gallery shows each pending supplier and accepts its signed PDF',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const records=[{id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signed:false}];
 const view=createRhidMonthlySigningView({document:doc,data:{loadMonth:async()=>records,saveSigned:async(record,file)=>{events.push([record.id,file.type]);records[0]={...record,signed:true};}},onPreviewOriginal:async record=>events.push(['preview',record.id])});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 assert.match(doc.querySelector('.rhid-signing-dialog').textContent,/Fornecedor Exemplo/);
 doc.querySelector('[data-rhid-original="1"]').click();
 doc.querySelector('[data-rhid-source-toggle="1"]').click();
 const input=doc.querySelector('[data-rhid-signed="1"]');
 const file=new dom.window.File(['%PDF-1.7'],'assinado.pdf',{type:'application/pdf'});
 Object.defineProperty(input,'files',{configurable:true,value:[file]});
 input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,[['preview','1'],['1','application/pdf']]);
 assert.match(doc.querySelector('.rhid-signing-dialog').textContent,/Todos os documentos foram assinados/);
});

test('gallery keeps upload errors visible and lets the user retry',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document;
 const records=[{id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signed:false}];
 const view=createRhidMonthlySigningView({document:doc,data:{loadMonth:async()=>records,saveSigned:async()=>{throw new Error('Falha no envio');}}});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 const input=doc.querySelector('[data-rhid-signed="1"]');
 Object.defineProperty(input,'files',{configurable:true,value:[new dom.window.File(['%PDF-1.7'],'assinado.pdf',{type:'application/pdf'})]});
 input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(doc.querySelector('[role="alert"]')?.textContent||'',/Falha no envio/);
 assert.equal(doc.querySelector('[data-rhid-signed="1"]').disabled,false);
});

test('gallery can add suppliers and confirm a previously uploaded PDF',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const records=[{id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signedAttachment:true,signed:false}];
 const view=createRhidMonthlySigningView({document:doc,data:{loadMonth:async()=>records,saveSigned:async()=>{},confirmSigned:async()=>{events.push('confirm');records[0]={...records[0],signed:true};}},onAddSuppliers:async()=>events.push('add')});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 assert.equal(doc.querySelector('[data-rhid-signed]'),null);
 doc.querySelector('[data-rhid-confirm]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(doc.querySelector('.rhid-signing-dialog').textContent,/PDF assinado recebido/);
 doc.querySelector('[data-rhid-add]').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(events,['confirm','add']);
});
