import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createServer} from 'vite';
import {createRegistrationGallery} from '../src/ui/registration-gallery-view.js';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';
import {setImmediate as nextTick} from 'node:timers/promises';

async function view(t,rows,extra={},ui={}){const dom=new JSDOM('<!doctype html><body></body>');t.after(()=>dom.window.close());const gallery=createRegistrationGallery({document:dom.window.document,kind:'provisionDescription',onHome(){},onCreate(){},...ui,data:{async loadSnapshot(){return{rows};},...extra}});t.after(()=>gallery.destroy());await gallery.open();return dom.window.document;}

test('the description trash action previews linked provisions and requires a fresh confirmation after a conflict', async t => {
  const rows = [{id: '42', hasAttachments: false, fields: {FORNECEDOR: 'Fornecedor pai', STATUS: 'PAGAMENTO PREVISTO'}}];
  const previews = [], writes = [];
  const doc = await view(t, rows, {
    async previewDeletion(id) {
      const context = {id, supplier: 'Fornecedor pai', children: [
        {id: previews.length ? '3' : '2', supplier: 'Fornecedor filho', product: 'Mão de obra', status: 'PENDENTE'},
      ]};
      previews.push(context);
      return context;
    },
    async deleteDescription(context, options) {
      writes.push({context, options});
      if (writes.length === 1) throw Object.assign(new Error('O vínculo mudou.'), {requiresPreview: true});
      rows.length = 0;
      return {id: '42', deleted: true, deletedChildIds: ['3']};
    },
  });
  const edit = doc.querySelector('[data-gallery-action="edit"]');
  const remove = edit.nextElementSibling;
  assert.equal(remove?.dataset.galleryAction, 'delete');
  remove.click();
  await nextTick();
  assert.match(doc.querySelector('[data-gallery-record-dialog]').textContent, /ID 42.*Fornecedor pai.*2.*Mão de obra/s);
  doc.querySelector('[data-gallery-confirm="no"]').click();
  assert.equal(doc.activeElement, remove);
  assert.deepEqual(writes, []);

  remove.click();
  await nextTick();
  doc.querySelector('[data-gallery-confirm="yes"]').click();
  await nextTick();
  assert.match(doc.querySelector('[role="alert"]').textContent, /O vínculo mudou/);
  assert.equal(writes[0].context, previews[1]);
  assert.deepEqual(writes[0].options, {confirm: true});
  assert.equal(doc.querySelector('[data-gallery-confirm="yes"]').disabled, true);
  doc.querySelector('[data-gallery-delete-refresh-preview]').click();
  await nextTick();
  assert.match(doc.querySelector('[data-gallery-record-dialog]').textContent, /ID 42.*3.*Mão de obra/s);
  assert.equal(writes.length, 1);
  doc.querySelector('[data-gallery-confirm="yes"]').click();
  await nextTick();
  assert.equal(writes[1].context, previews[2]);
  assert.equal(doc.querySelector('[data-registration-row="42"]'), null);
  assert.match(doc.querySelector('[data-gallery-delete-success]').textContent, /Provisões vinculadas excluídas\s*3/);
});
test('small financial and audit labels have readable contrast on every gallery card background',()=>{const css=readFileSync(new URL('../src/ui/registration-gallery.css',import.meta.url),'utf8');const color=/\.rg-provision-detail dt \{ color: (#[a-f0-9]{6})/.exec(css)[1];const luminance=hex=>{const rgb=hex.slice(1).match(/../g).map(n=>parseInt(n,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};for(const background of ['#ffffff','#e5f3fc','#e9fbef','#fff0f3'])assert.ok((luminance(background)+.05)/(luminance(color)+.05)>=4.5,background);});
test('description card groups financial data and dates with separate audit columns and visible blanks',async t=>{const doc=await view(t,[{id:'17',hasAttachments:false,fields:{FORNECEDOR:'COPASA',FILIAL:'004 - EDIFÍCIO XAVANTE',DATAPREVISTOPGTO:'2026-11-05',Created:'2026-10-08',Modified:'2026-10-09',OBS:'<b>Texto literal</b>',FORMAPGTO:'PIX',PGTOAGENDADO:'2026-11-01'}}]);const card=doc.querySelector('[data-registration-row="17"]');assert.ok(card.classList.contains('rg-row--provision-description'));assert.equal(card.querySelector('[data-field="VALORTOTAL"] dd').textContent,'—');assert.equal(card.querySelector('[data-field="DATAPGTOEFETUADO"] dd').textContent,'—');assert.equal(card.querySelector('[data-field="DATA PREVISTO PGTO"] dd').textContent,'05/11/2026');assert.deepEqual([...card.querySelector('.rg-provision-audit').children].map(n=>n.dataset.field),['Criado por','Criado','Modificado por','Modificado']);assert.match(card.textContent,/Usuário não identificado/);assert.match(card.textContent,/<b>Texto literal<\/b>/);assert.equal(card.querySelector('b'),null);assert.match(card.textContent,/PIX|01\/11\/2026/);assert.equal(card.querySelectorAll('[data-gallery-action="edit"]').length,1);});
test('document icon requires a confirmed positive attachment count and zero uses a non-clickable X',async t=>{const doc=await view(t,[{id:'1',hasAttachments:false,fields:{FORNECEDOR:'SEM'}},{id:'2',attachmentCount:2,fields:{FORNECEDOR:'COM'}},{id:'3',fields:{FORNECEDOR:'DESCONHECIDO'}}]);for(const [id,state,tag] of [['1','empty','ASIDE'],['2','present','BUTTON'],['3','unknown','BUTTON']]){const rail=doc.querySelector(`[data-registration-row="${id}"] .rg-row-file`);assert.equal(rail.dataset.attachmentState,state);assert.equal(rail.tagName,tag);assert.equal(rail.querySelector('svg').dataset.icon,state==='empty'?'close':state==='present'?'document':'clock');}assert.equal(doc.querySelectorAll('.rg-row-file svg[data-icon="document"]').length,1);});
test('background attachment lookup changes unknown to X or document without inventing unavailable counts',async t=>{const doc=await view(t,[1,2,3].map(id=>({id:String(id),hasAttachments:true,fields:{FORNECEDOR:'FORNECEDOR '+id}})),{async listAttachments(id){if(id==='3')throw new Error('offline');return id==='1'?[]:[{fileName:'nota.pdf'}];}});for(let n=0;n<50&&doc.querySelector('[data-registration-row="3"] .rg-row-file__count').textContent!=='Quantidade indisponível';n++)await new Promise(resolve=>setImmediate(resolve));assert.equal(doc.querySelector('[data-registration-row="1"] .rg-row-file').dataset.attachmentState,'empty');assert.equal(doc.querySelector('[data-registration-row="2"] .rg-row-file').dataset.attachmentState,'present');assert.equal(doc.querySelector('[data-registration-row="3"] .rg-row-file').dataset.attachmentState,'unknown');assert.equal(doc.querySelectorAll('.rg-row-file svg[data-icon="document"]').length,1);});
test('blank count metadata remains unknown and cannot disable access to confirmed attachments',async t=>{const calls=[];const doc=await view(t,[null,'','  '].map((AttachmentCount,index)=>({id:String(index+1),hasAttachments:true,fields:{FORNECEDOR:'COM ANEXO',AttachmentCount}})),{async listAttachments(id){calls.push(id);return[{fileName:'nota.pdf'}];}});for(let n=0;n<50&&doc.querySelectorAll('[data-attachment-state="present"]').length<3;n++)await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls.sort(),['1','2','3']);assert.equal(doc.querySelectorAll('.rg-row-file svg[data-icon="document"]').length,3);assert.equal(doc.querySelectorAll('.rg-row-file[data-attachment-state="empty"]').length,0);});
test('manual attachment retry publishes a confirmed document or zero after background failure',async t=>{for(const count of [0,1]){let calls=0,opened=0;const doc=await view(t,[{id:'1',hasAttachments:true,fields:{FORNECEDOR:'RETRY'}}],{async listAttachments(){if(++calls===1)throw new Error('offline');return count?[{fileName:'nota.pdf'}]:[];},async downloadAttachment(){return new Uint8Array([1]);}},{async openMediaCollection(){opened++;}});for(let n=0;n<50&&doc.querySelector('.rg-row-file__count').textContent!=='Quantidade indisponível';n++)await new Promise(resolve=>setImmediate(resolve));doc.querySelector('.rg-row-file').click();for(let n=0;n<50&&doc.querySelector('.rg-row-file').dataset.attachmentState==='unknown';n++)await new Promise(resolve=>setImmediate(resolve));const rail=doc.querySelector('.rg-row-file');assert.equal(rail.dataset.attachmentState,count?'present':'empty');assert.equal(rail.querySelector('svg').dataset.icon,count?'document':'close');assert.equal(rail.querySelector('.rg-row-file__count').textContent,count?'1 anexo':'0 anexos');assert.equal(opened,count);}});
test('description gallery fits phone and desktop with audit columns, adjacent edit and delete actions and full-width details',{timeout:120000},async t=>{const browser=[process.env.CHROME_BIN,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));if(!browser)return t.skip('Chrome unavailable');const app=resolve(fileURLToPath(new URL('..',import.meta.url)));const server=await createServer({root:app,server:{host:'127.0.0.1',port:0,fs:{allow:[resolve(app,'../..')]}},logLevel:'silent'});await server.listen();t.after(()=>server.close());for(const [width,height] of [[320,740],[390,844],[844,390],[1365,900]]){const {stdout}=await runBrowserLayout(browser,{width,height,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/provision-description-gallery-responsive.html`});assert.match(stdout,/data-deletes-beside-edit="true"/,`${width}px has the trash button to the right of the pencil`);const encoded=/data-layout="([^"]+)"/.exec(stdout);assert.ok(encoded,`${width}px measured fixture`);const result=JSON.parse(encoded[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));assert.deepEqual(result.overflow,[],`${width}px ${JSON.stringify(result)}`);assert.ok(result.railClear&&result.actionClear&&result.contentClear,`${width}px ${JSON.stringify(result)}`);assert.equal(result.auditColumns,2);assert.ok(result.emptyX&&result.presentDocument);}});
