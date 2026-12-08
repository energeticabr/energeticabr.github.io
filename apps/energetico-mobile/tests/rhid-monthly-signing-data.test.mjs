import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {createRhidMonthlySigningData, rhidSigningMonth, rhidSigningButtonState} from '../src/chat/rhid-monthly-signing-data.js';

function fixture() {
  const items = [], files = new Map();
  let creates = 0, pageReads = 0;
  const repository = {
    resolveList: async () => ({status:'resolved',id:'list'}),
    getItemsPage: async (_site,_list,_query,{pageNumber=1}) => (pageReads++,{
      items: items.slice((pageNumber-1)*2,pageNumber*2),
      hasMore: pageNumber*2<items.length,
      nextLink: pageNumber*2<items.length ? `page-${pageNumber+1}` : '',
    }),
    createItem: async (_site,_list,fields) => {
      creates++;
      if(items.some(row=>row.fields.Title===fields.Title)) throw new Error('duplicate');
      const item={id:String(items.length+1),fields:{...fields},eTag:'"1"'};items.push(item);return item;
    },
    getItem: async (_site,_list,id,query,options) => {
      assert.equal(query,'$expand=fields');
      assert.equal(typeof options,'object');
      return items.find(row=>row.id===id);
    },
    updateItem: async (_site,_list,id,fields) => {Object.assign(items.find(row=>row.id===id).fields,fields);},
    listAttachments: async (_site,_list,id) => [...(files.get(id)||[])].map(name=>({name})),
    uploadAttachment: async (_site,_list,id,file,name) => {
      if(file.type!=='application/pdf') throw new Error('bad type');
      const set=files.get(id)||new Set();set.add(name);files.set(id,set);
    },
    downloadAttachment: async () => new Uint8Array([37,80,68,70]).buffer,
  };
  return {items,files,repository,get creates(){return creates;},get pageReads(){return pageReads;}};
}

test('recovers a pending RHID row through the authenticated SharePoint attachment API', async t => {
  const month = '2026-11';
  const listId = 'a4a17887-9648-4f4a-9f25-3c2128baeaca';
  const siteId = 'example-site';
  const host = 'energeticaltda-my.sharepoint.com';
  const fileName = 'rhid-original-2026-11-42.pdf';
  const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
  let uploaded = false;
  const row = { id: '1', fields: { Title: '2026-11|42', COMPETENCIA: month, FORNECEDOR_ID: '42', FORNECEDOR: 'Fornecedor Exemplo', STATUS: 'PENDENTE' } };
  t.mock.method(globalThis, 'fetch', async (href, options) => {
    const url = new URL(href);
    if (url.hostname === 'graph.microsoft.com') {
      assert.equal(options.method, 'GET', 'retry must reuse the existing row');
      assert.equal(options.headers.Authorization, 'Bearer Sites.Read.All');
      if (url.pathname.startsWith('/v1.0/sites/energeticaltda')) return Response.json({ id: siteId });
      if (url.pathname === `/v1.0/sites/${siteId}/lists`) {
        return Response.json({ value: [{ id: listId, displayName: 'RHID RELATORIOS MENSAIS', list: { template: 'genericList' } }] });
      }
      assert.equal(url.pathname, `/v1.0/sites/${siteId}/lists/${listId}/items`);
      return Response.json({ value: [row] });
    }

    assert.equal(url.hostname, host);
    const attachmentPath = `/personal/bernardonotini_energeticabr_com/_api/web/lists(guid'${listId}')/items(1)/AttachmentFiles`;
    if (options.method === 'POST') {
      assert.equal(url.pathname, `${attachmentPath}/add(FileName='${fileName}')`);
      assert.equal(options.headers.Authorization, `Bearer https://${host}/AllSites.Write`);
      assert.equal(new TextDecoder().decode(options.body), '%PDF-1.7');
      assert.equal(uploaded, false);
      uploaded = true;
      return Response.json({ FileName: fileName });
    }
    assert.equal(options.headers.Authorization, `Bearer https://${host}/AllSites.Read`);
    if (url.pathname === `${attachmentPath}('${fileName}')/$value`) return new Response(pdf);
    assert.equal(url.pathname, attachmentPath);
    assert.equal(url.searchParams.get('$select'), 'FileName');
    return Response.json({ value: uploaded ? [{ FileName: fileName }] : [] });
  });

  const data = createRhidMonthlySigningData({ tokenProvider: async scopes => scopes[0] });
  const [pending] = await data.loadMonth(month);
  assert.equal(pending.original, false);
  assert.deepEqual(rhidSigningButtonState(month, [pending]), { mode: 'generate', pending: 1 });
  await data.saveOriginal({ month, supplier: pending.supplier }, pdf);
  const [record] = await data.loadMonth(month);
  assert.equal(record.id, pending.id);
  assert.deepEqual(rhidSigningButtonState(month, [record]), { mode: 'gallery', pending: 1 });
  assert.equal(await (await data.downloadOriginal(record)).text(), '%PDF-1.7');
});

test('always uses the previous completed month in Sao Paulo, including December 2026',()=>{
  assert.equal(rhidSigningMonth(new Date('2026-12-01T02:59:59Z')),'2026-10');
  assert.equal(rhidSigningMonth(new Date('2026-12-01T03:00:00Z')),'2026-11');
  assert.equal(rhidSigningMonth(new Date('2026-12-07T12:00:00Z')),'2026-11');
  assert.equal(rhidSigningMonth(new Date('2027-01-01T02:59:59Z')),'2026-11');
  assert.equal(rhidSigningMonth(new Date('2027-01-01T03:00:00Z')),'2026-12');
  assert.equal(rhidSigningMonth(new Date('2027-01-01T12:00:00Z')),'2026-12');
  assert.equal(rhidSigningMonth(new Date('2027-01-31T12:00:00Z')),'2026-12');
  assert.equal(rhidSigningMonth(new Date('2027-02-01T12:00:00Z')),'2027-01');
  assert.deepEqual(rhidSigningButtonState('2026-12',[]),{mode:'generate',pending:0});
  assert.deepEqual(rhidSigningButtonState('2026-12',[{original:true,signed:false}]),{mode:'gallery',pending:1});
  assert.deepEqual(rhidSigningButtonState('2026-12',[{original:false,signed:false}]),{mode:'generate',pending:1});
  assert.equal(rhidSigningButtonState('2026-12',[{original:true,signed:true}]),null);
});

test('creates one row and one original PDF per supplier without duplication',async()=>{
  const f=fixture(), data=createRhidMonthlySigningData({repository:f.repository});
  const pdf=new Blob(['%PDF-1.7'],{type:'application/pdf'});
  const supplier={id:'42',name:'Fornecedor Exemplo'};
  await data.saveOriginal({month:'2026-12',supplier},pdf);
  await data.saveOriginal({month:'2026-12',supplier},pdf);
  assert.equal(f.creates,1);
  assert.equal(f.items[0].fields.Title,'2026-12|42');
  assert.deepEqual([...f.files.get('1')],['rhid-original-2026-12-42.pdf']);
  assert.equal((await data.loadMonth('2026-12')).length,1);
});

test('only marks signed after confirming the signed attachment',async()=>{
  const f=fixture(), data=createRhidMonthlySigningData({repository:f.repository});
  const pdf=new Blob(['%PDF-1.7'],{type:'application/pdf'});
  await data.saveOriginal({month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'}},pdf);
  let record=(await data.loadMonth('2026-12'))[0];
  await data.saveSigned(record,pdf);
  record=(await data.loadMonth('2026-12'))[0];
  assert.equal(record.signed,true);
  assert.equal(f.items[0].fields.STATUS,'ASSINADO');
  assert.equal((await data.downloadOriginal(record)).type,'application/pdf');
});

test('signed archive returns competencies and downloads the confirmed signed attachment', async t => {
  const f = fixture();
  const downloaded = [];
  t.mock.method(f.repository, 'downloadAttachment', async (_site, _list, id, name) => {
    downloaded.push([id, name]);
    return new TextEncoder().encode('%PDF-assinado');
  });
  for (const [id, month, status, file] of [
    ['1', '2026-09', 'ASSINADO', true], ['2', '2026-11', 'ASSINADO', true],
    ['3', '2026-11', 'PENDENTE', true], ['4', '2026-11', 'ASSINADO', false],
  ]) {
    f.items.push({ id, fields: {Title:month + '|' + id, COMPETENCIA:month, FORNECEDOR_ID:id, FORNECEDOR:'Exemplo ' + id, STATUS:status} });
    f.files.set(id, new Set(file ? ['rhid-assinado-' + month + '-' + id + '.pdf'] : []));
  }
  const data = createRhidMonthlySigningData({repository:f.repository});
  assert.deepEqual(await data.loadSignedMonths(), ['2026-11', '2026-09']);
  const archive = await data.loadMonth('2026-11', {signedOnly:true});
  assert.deepEqual(archive.map(row => row.id), ['2']);
  assert.equal(await (await data.downloadSigned(archive[0])).text(), '%PDF-assinado');
  assert.deepEqual(downloaded, [['2', 'rhid-assinado-2026-11-2.pdf']]);
  await assert.rejects(data.downloadSigned({...archive[0], signed:false}), /assinado/i);
});

test('reads every page and rejects an incomplete list',async()=>{
  const f=fixture(),data=createRhidMonthlySigningData({repository:f.repository});
  const pdf=new Blob(['%PDF-1.7'],{type:'application/pdf'});
  for(const id of ['41','42','43'])await data.saveOriginal({month:'2026-12',supplier:{id,name:`Fornecedor ${id}`}},pdf);
  assert.equal((await data.loadMonth('2026-12')).length,3);
  const incomplete=createRhidMonthlySigningData({repository:{...f.repository,getItemsPage:async()=>({items:[],hasMore:true,nextLink:'next'})}});
  await assert.rejects(incomplete.loadMonth('2026-12'),/paginação RHID veio incompleta/i);
});

test('batch generation reads the monthly list once before creating supplier PDFs',async()=>{
  const f=fixture(),data=createRhidMonthlySigningData({repository:f.repository});
  const pdf=new Blob(['%PDF-1.7'],{type:'application/pdf'});
  await data.saveOriginals(['41','42','43'].map(id=>({report:{month:'2026-12',supplier:{id,name:`Fornecedor ${id}`}},pdf})));
  assert.equal(f.creates,3);
  assert.equal(f.pageReads,1);
});

test('signed PDF remains pending until status is confirmed and can be repaired without reupload',async()=>{
  const f=fixture(),data=createRhidMonthlySigningData({repository:f.repository});
  const pdf=new Blob(['%PDF-1.7'],{type:'application/pdf'});
  await data.saveOriginal({month:'2026-12',supplier:{id:'42',name:'Fornecedor Exemplo'}},pdf);
  const originalUpdate=f.repository.updateItem;
  f.repository.updateItem=async()=>{throw new Error('Falha de status');};
  await assert.rejects(data.saveSigned((await data.loadMonth('2026-12'))[0],pdf),/Falha de status/);
  let record=(await data.loadMonth('2026-12'))[0];
  assert.equal(record.signedAttachment,true);
  assert.equal(record.signed,false);
  assert.deepEqual(rhidSigningButtonState('2026-12',[record]),{mode:'gallery',pending:1});
  f.repository.updateItem=originalUpdate;
  await data.confirmSigned(record);
  record=(await data.loadMonth('2026-12'))[0];
  assert.equal(record.signed,true);
  assert.equal(f.files.get('1').size,2);
});

test('bulk export merges only existing PDFs from the listed suppliers in gallery order',async()=>{
  const f=fixture(),month='2026-11',downloaded=[],sourcePdfs=new Map();
  const original='rhid-original-2026-11-41.pdf',signed='rhid-assinado-2026-11-41.pdf';
  for(const [name,height] of [[original,600],[signed,700]]){
    const pdf=await PDFDocument.create();pdf.addPage([612,height]);sourcePdfs.set(name,new Uint8Array(await pdf.save()));
  }
  f.items.push(
    {id:'1',fields:{Title:`${month}|41`,COMPETENCIA:month,FORNECEDOR_ID:'41',FORNECEDOR:'Fornecedor 41',STATUS:'PENDENTE'}},
    {id:'2',fields:{Title:`${month}|42`,COMPETENCIA:month,FORNECEDOR_ID:'42',FORNECEDOR:'Fornecedor 42',STATUS:'PENDENTE'}},
  );
  f.files.set('1',new Set([original,signed]));f.files.set('2',new Set());
  f.repository.downloadAttachment=async(_site,_list,id,name)=>{
    downloaded.push([id,name]);
    if(!sourcePdfs.has(name))throw new Error(`Arquivo não indicado: ${name}`);
    return sourcePdfs.get(name);
  };
  const data=createRhidMonthlySigningData({repository:f.repository}),rows=await data.loadMonth(month);
  const output=await data.downloadExistingPdfs(rows),merged=await PDFDocument.load(await output.arrayBuffer());
  assert.equal(output.type,'application/pdf');
  assert.deepEqual(merged.getPages().map(page=>page.getHeight()),[600,700]);
  assert.deepEqual(downloaded,[['1',original],['1',signed]]);
  assert.equal(f.creates,0);
  await assert.rejects(data.downloadExistingPdfs([rows[1]]),/Nenhum PDF existente/);
});
