import test from 'node:test';
import assert from 'node:assert/strict';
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
