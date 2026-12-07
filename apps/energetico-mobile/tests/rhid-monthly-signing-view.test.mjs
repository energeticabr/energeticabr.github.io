import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createRhidMonthlySigningView} from '../src/ui/rhid-monthly-signing-view.js';

test('gallery shows each pending supplier and accepts its signed PDF',async t=>{
 const dom=new JSDOM('<main id="app"></main>'),doc=dom.window.document,events=[];
 const records=[{id:'1',month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'},original:true,signed:false}];
 const view=createRhidMonthlySigningView({document:doc,data:{loadMonth:async()=>records,saveSigned:async(record,file)=>{events.push([record.id,file.type]);records[0]={...record,signed:true};}},onPreviewOriginal:async record=>events.push(['preview',record.id])});
 t.after(()=>{view.destroy();dom.window.close();});
 await view.open('2026-12');
 assert.match(doc.querySelector('.rhid-signing-dialog').textContent,/Fornecedor Exemplo/);
 doc.querySelector('[data-rhid-original="1"]').click();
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
