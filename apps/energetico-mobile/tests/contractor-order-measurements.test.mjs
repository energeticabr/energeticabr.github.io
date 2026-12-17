import test from 'node:test';
import assert from 'node:assert/strict';
import { createContractorOrderMeasurements } from '../src/chat/contractor-order-measurements.js';
import { createContractorMeasurementPdfs } from '../src/chat/contractor-measurement-pdfs.js';

const contracts = [{id:'237',supplier:'Israel',branch:'Xavante'}, {id:'238',supplier:'Israel',branch:'Xavante'}];
const order = (id, fields = {}) => ({id, eTag:`"${id},1"`, fields:{
  FORNECEDOR:'Israel', FILIAL:'Xavante', VALORTOTAL:'100,00', ...fields,
}});
const launch = (id, contract, group) => ({id, fields:{
  CONTRATO:contract, AGRUPAR:group, Title:'Xavante', field_9:50, field_8:1, field_10:0,
}});
const text = name => ({name,text:{}});
const schema = {
  orders:[text('CONTRATOGLOBALMEDICAO'),text('DETALHAMENTOMEDICAO'),text('LANCAMENTOSFORAMEDICAO')],
  launches:[text('CONTRATO'),text('AGRUPAR'),{...text('Title'),displayName:'FILIAL'}, ...['field_8','field_9','field_10'].map(name=>({name,number:{}}))],
};
function makeSource({orders, launches, partials, descriptions, provisions, rejectProjection = false, beforeWrite}) {
  const calls = [];
  const entries = {orders,launches,measurements:partials,provisionDescriptions:descriptions,provisions,contractors:contracts.map(contract=>({
    id:contract.id,fields:{FORNECEDOR:contract.supplier,FILIAL:contract.branch},
  }))};
  const service = createContractorOrderMeasurements({
    resolve:async kind => kind,
    ...(partials ? {partialList:async ()=>'measurements'} : {}),
    ...(descriptions ? {provisionList:async ()=>'provisionDescriptions'} : {}),
    allItems:async (list,query) => {
      if (rejectProjection && new URLSearchParams(query).has('$select')) throw Object.assign(new Error('Graph rejected projection'),{status:400});
      if (list === 'orders') return orders;
      if (list === 'provisionDescriptions') return structuredClone(descriptions);
      if (list === 'provisions') {
        const parent = new URLSearchParams(query).get('$filter')?.match(/eq '([0-9]+)'/)?.[1];
        return structuredClone(parent ? provisions.filter(row=>row.fields.DESCRITIVOPROVISAO===parent) : provisions);
      }
      const filter = new URLSearchParams(query).get('$filter');
      if (list === 'measurements') return filter ? partials.filter(item=>`fields/PEDIDOORIGEMMEDICAO eq '${item.fields.PEDIDOORIGEMMEDICAO}'`===filter) : [...partials];
      assert.ok(filter, 'launches must use a scoped query even when projection is rejected');
      const [, field, id] = /^fields\/(CONTRATO|AGRUPAR) eq '(\d+)'$/.exec(filter);
      return launches.filter(item=>item.fields[field]===id);
    },
    repository:{
      async getColumns(_site,list) {
        if (list==='measurements') return [{...text('PEDIDOORIGEMMEDICAO'),enforceUniqueValues:true,indexed:true}];
        if (list==='provisionDescriptions') return [text('CONTRATOGLOBALMEDICAO'),text('MEDICAOPARCIAL')];
        if (list==='provisions') return ['DESCRITIVOPROVISAO','IDPEDIDO','IDLANCAMENTOS'].map(text);
        return [...schema[list],text('MEDICAOPARCIAL')];
      },
      async getItem(_site,list,id) { return structuredClone(entries[list].find(item=>item.id===id)); },
      async updateItem(_site,list,id,fields,options) {
        calls.push({list,id,fields,eTag:options.eTag});
        const item=entries[list].find(item=>item.id===id);
        beforeWrite?.(item,fields,options,list);
        Object.assign(item.fields,fields);
        return item;
      },
      async createItem(_site,list,fields) {
        assert.equal(list,'measurements');
        assert.ok(partials.every(item=>item.fields.PEDIDOORIGEMMEDICAO!==fields.PEDIDOORIGEMMEDICAO));
        const item = {id:'99',eTag:'"99,1"',fields};
        partials.push(item);
        return item;
      },
    },
  });
  return {service,calls};
}

test('agrupa os pedidos 625 e 627 pela medição legada e mantém o 624 disponível para vincular', async () => {
  const a=launch('3959','237','625'), b=launch('3961','237','627'), c=launch('3958','237','624');
  a.fields.MEDICAOPARCIAL=b.fields.MEDICAOPARCIAL='98';
  c.eTag='"3958,1"';
  const {service}=makeSource({orders:['624','625','627'].map(id=>order(id)),launches:[a,b,c],
    partials:[{id:'98',eTag:'"98,1"',fields:{NUMEROCONTRATO:'237',STATUS:'ATIVO',DATAIN_x00cd_CIO:'2026-08-10'}}]});
  const read = async ()=>(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual((await read()).orders.map(row=>[row.id,row.measurementId]),[['627','98'],['625','98'],['624',undefined]]);
  assert.equal((await read()).partialMeasurements[0].total,100);
  await service.assignOrderToPartial('237','624',{measurementId:'98'});
  assert.equal(c.fields.MEDICAOPARCIAL,'98');
  assert.equal((await read()).partialMeasurements[0].total,150);
  await assert.rejects(service.finishPartialMeasurement('237','98','2026-08-09'),/igual ou posterior/);
  await service.finishPartialMeasurement('237','98','2026-08-21');
  const [finished]=(await read()).partialMeasurements;
  assert.equal(finished.status,'INATIVO');
  assert.match(finished.endDate,/^2026-08-21/);
});

test('retoma a criação quando um lançamento ainda não recebeu o vínculo, sem duplicar medições', async () => {
  const entry=launch('3958','237','624');
  entry.eTag='"3958,1"';
  const partials=[];
  let offline=true;
  const {service}=makeSource({orders:[order('624')],launches:[entry],partials,
    beforeWrite(_item,_fields,_version,list) {
      if (list==='launches' && offline) throw new Error('SharePoint indisponível');
    },
  });
  const options={startDate:'2026-12-17'};
  await assert.rejects(service.assignOrderToPartial('237','624',options),/indisponível/);
  const summary=(await service.loadOrderMeasurements(contracts))['237'];
  assert.equal(summary.orders[0].measurementId,'99');
  assert.equal(summary.orders[0].measurementSyncPending,true);
  offline=false;
  assert.equal(await service.assignOrderToPartial('237','624',options),'99');
  assert.equal(partials.length,1);
  assert.equal(entry.fields.MEDICAOPARCIAL,'99');
});

test('cada pedido é uma única medição com todos os seus lançamentos e texto independente', async () => {
  const {service}=makeSource({
    orders:[order('625'), order('627',{DETALHAMENTOMEDICAO:'Armação e ferragem'}), order('628')],
    launches:[launch('3959','237','625'),launch('3961','237','627'),launch('3962','','627'),launch('4000','238','628')],
  });
  const index=await service.loadOrderMeasurements(contracts);
  assert.deepEqual(index['237'].orders.map(row=>[row.id,row.description,row.launches.map(line=>line.id)]),[
    ['627','Armação e ferragem',['3962','3961']], ['625','',['3959']],
  ]);
  assert.equal(index['237'].pendingCount,1);
  assert.equal(index['237'].totalMeasurements,150);
  assert.equal(index['237'].orders[1].total,50);
  assert.deepEqual(index['238'].orders.map(row=>row.id),['628']);
});

test('desvinculações concorrentes preservam exclusões confirmadas e permitem repetir a operação', async () => {
  const {service}=makeSource({
    orders:[order('577',{CONTRATOGLOBALMEDICAO:'237'})],
    launches:[launch('3874','','577'),launch('3873','','577'),launch('3872','','577')],
    beforeWrite(item,_fields,{eTag}) {
      if (item.eTag!==eTag) throw Object.assign(new Error('O pedido mudou em outra sessão.'),{status:412});
      item.eTag=JSON.stringify(Date.now()+Math.random());
    },
  });
  const results=await Promise.allSettled([
    service.unlinkOrderLaunch('237','577','3874'),service.unlinkOrderLaunch('237','577','3873'),
  ]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.find(result=>result.status==='rejected').reason.status,412);
  await service.unlinkOrderLaunch('237','577',results[0].status==='rejected'?'3874':'3873');
  const summary=(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual(summary.orders[0].launches.map(row=>row.id),['3872']);
  assert.equal(summary.totalMeasurements,50);
});

test('uma disputa pelo mesmo pedido deixa um único contrato e a repetição no vencedor não grava novamente', async () => {
  const entry=order('625'), written=[];
  const {service,calls}=makeSource({
    orders:[entry],launches:[],
    beforeWrite(item,fields,{eTag}) {
      if (item.eTag!==eTag) throw Object.assign(new Error('ETag antigo'),{status:412});
      item.eTag='"625,2"';
      written.push(fields.CONTRATOGLOBALMEDICAO);
    },
  });
  const results=await Promise.allSettled([service.linkOrder('237','625'),service.linkOrder('238','625')]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.deepEqual(written,[entry.fields.CONTRATOGLOBALMEDICAO]);
  const loser=results.find(result=>result.status==='rejected').reason;
  assert.equal(loser.linkedOrderId,'625');
  assert.match(loser.message,new RegExp(`já está vinculado ao contrato ${written[0]}`));
  await service.linkOrder(written[0],'625');
  assert.equal(calls.length,2);
});

test('confirma o mesmo vínculo após perda de resposta sem repetir a gravação', async () => {
  const entry=order('625');
  const {service,calls}=makeSource({
    orders:[entry],launches:[],
    beforeWrite(item,fields) {
      Object.assign(item.fields,fields);
      throw new Error('Resposta perdida');
    },
  });
  await service.linkOrder('237','625');
  assert.equal(entry.fields.CONTRATOGLOBALMEDICAO,'237');
  assert.equal(calls.length,1);
});

test('lançamentos sem pedido, pedido ausente ou em conflito não viram medições nem somem sem indicação', async () => {
  const {service}=makeSource({
    orders:[order('627'), order('628',{CONTRATOGLOBALMEDICAO:'237'})],
    launches:[launch('1','237','627'),launch('2','238','627'),launch('3','237',''),launch('4','237','624'),launch('5','238','628')],
  });
  const index=await service.loadOrderMeasurements(contracts);
  assert.deepEqual(index['237'].orders,[]);
  assert.deepEqual(index['238'].orders,[]);
  assert.deepEqual(index['237'].unresolvedLaunchIds,['5','4','3','1']);
  assert.deepEqual(index['238'].unresolvedLaunchIds,['5','2']);
});

test('preserva o pedido com vínculo próprio quando uma linha tem vínculo direto legado com outro contrato', async () => {
  const legacy=(id,contract,group)=>{
    const row=launch(id,contract,group);
    row.fields.VINCULOEMPREITEIROS='VINCULADO_DIRETO';
    return row;
  };
  const {service}=makeSource({
    orders:[order('625',{CONTRATOGLOBALMEDICAO:'237'}),order('626'),order('627')],
    launches:[launch('1','','625'),legacy('2','238','625'),legacy('3','237','626'),launch('4','','626'),
      legacy('5','237','627'),legacy('6','238','627')],
  });
  const index=await service.loadOrderMeasurements(contracts);
  assert.deepEqual(index['237'].orders.map(row=>[row.id,row.launches.map(line=>line.id)]),[
    ['626',['4','3']],['625',['2','1']],
  ]);
  assert.equal(index['237'].totalMeasurements,200);
  assert.deepEqual(index['238'].orders,[]);
  assert.deepEqual(index['237'].unresolvedLaunchIds,['5']);
  assert.deepEqual(index['238'].unresolvedLaunchIds,['6','2']);
  assert.deepEqual(await service.readLinkedOrder('237','625'),{list:'orders',description:''});
});

test('grava um detalhamento obrigatório no pedido correto com controle de versão', async () => {
  const {service,calls}=makeSource({orders:[order('625'),order('627')],launches:[launch('3959','237','625')],rejectProjection:true});
  await assert.rejects(service.saveOrderMeasurement('237','625','   '), /Informe o detalhamento/);
  await assert.rejects(service.saveOrderMeasurement('238','625','Ferragem'), /não pertence/);
  await service.saveOrderMeasurement('237','625','  Ferragem\nArrimo  ');
  assert.deepEqual(calls,[{list:'orders',id:'625',eTag:'"625,1"',fields:{
    CONTRATOGLOBALMEDICAO:'237',DETALHAMENTOMEDICAO:'Ferragem\nArrimo',
  }}]);
  assert.equal((await service.loadOrderMeasurements(contracts))['237'].pendingCount,0);
  await assert.rejects(service.saveOrderMeasurement('237','625','Outra descrição',{previousDescription:''}), /alterado em outra sessão/);
  await service.linkOrder('237','627');
  assert.equal((await service.loadOrderMeasurements(contracts))['237'].pendingCount,1);
});

test('vincula pelo número do pedido com fornecedor diferente e exige a filial do contrato', async () => {
  const {service,calls}=makeSource({
    orders:[order('625',{FORNECEDOR:'Loja',FILIAL:' xavante '}),order('626',{FILIAL:'Outra obra'}),
      order('627',{FILIAL:''}),order('628',{FILIAL:'Outra obra'}),order('629',{FILIAL:'',CONTRATOGLOBALMEDICAO:'237'})],
    launches:[launch('3959','237','628')],
  });
  await service.linkOrder('237','625');
  await assert.rejects(service.linkOrder('237','626'),/filial do pedido/i);
  await assert.rejects(service.linkOrder('237','627'),/filial do pedido/i);
  await assert.rejects(service.linkOrder('237','628'),/filial do pedido/i);
  await service.linkOrder('237','629');
  assert.deepEqual(calls.map(({id,fields})=>[id,fields]),[['625',{CONTRATOGLOBALMEDICAO:'237'}]]);
});

test('pedido de fornecedores diversos soma todos os lançamentos e recalcula após nova linha', async () => {
  const orders=[order('577',{FORNECEDOR:'DIVERSOS',VALORTOTAL:'900,00',CONTRATOGLOBALMEDICAO:'237'})];
  const line=(id,supplier)=>{
    const row=launch(id,'','577');
    Object.assign(row.fields,{field_5:supplier,Title:'Xavante'});
    return row;
  };
  const launches=[line('21','Israel'),line('23','Outro')];
  const {service}=makeSource({orders,launches});
  const read=async ()=>(await service.loadOrderMeasurements(contracts))['237'];
  const initial=await read();
  assert.equal(initial.totalMeasurements,100);
  assert.deepEqual(initial.orders[0].launches.map(row=>row.id),['23','21']);
  launches.push(line('24','Israel'));
  assert.equal((await read()).totalMeasurements,150);
});

test('isola PDFs da medição no pedido, aceita múltiplos e recupera upload confirmado após erro', async () => {
  const existing = new Map([['NF.pdf', new Uint8Array([1]).buffer],['observações.txt',new Uint8Array([2]).buffer]]);
  const stored = new Map([['625',existing]]);
  let writes=0;
  const repository = {
    async listAttachments(_site,list,id) {
      assert.equal(list,'orders');
      return [...(stored.get(id) ?? new Map()).keys()].map(name=>({name}));
    },
    async uploadAttachment(_site,list,id,file,name) {
      assert.equal(list,'orders');
      assert.equal(id,'625');
      assert.ok(!existing.has(name));
      existing.set(name,await file.arrayBuffer());
      if (++writes===1) throw new Error('Resposta perdida');
    },
    async downloadAttachment(_site,list,id,name) { return stored.get(id).get(name); },
  };
  let description='';
  const pdfs=createContractorMeasurementPdfs({repository,readLinkedOrder:async (contractId,orderId)=>{
    assert.equal(contractId,'237');
    if(orderId!=='625') throw new Error('O pedido não pertence a este contrato.');
    return {list:'orders',description};
  }});
  const file=(name,content)=>new File([content],name,{type:'application/pdf'});
  const files=[file('Boletim.pdf','%PDF-1.7 A'),file('Memória.pdf','%PDF-1.7 B')];
  await assert.rejects(pdfs.uploadOrderMeasurementPdfs('237','626',files),/não pertence/);
  await assert.rejects(pdfs.uploadOrderMeasurementPdfs('237','625',[...files,file('Falso.pdf','inválido')]),/PDF válido/);
  await assert.rejects(pdfs.uploadOrderMeasurementPdfs('237','625',[file('Inválido?.pdf','%PDF-1.7')]),/nomes válidos/);
  assert.equal(writes,0);
  assert.equal(await pdfs.uploadOrderMeasurementPdfs('237','625',files),2);
  assert.equal(await pdfs.uploadOrderMeasurementPdfs('237','625',files),2);
  assert.equal(writes,2);
  const collection=await pdfs.loadOrderMeasurementPdfs('237','625');
  assert.deepEqual(collection.map(entry=>entry.fileName).sort(),['Boletim.pdf','Memória.pdf']);
  assert.equal(await (await collection.find(entry=>entry.fileName==='Memória.pdf').source()).text(),'%PDF-1.7 B');
  description='Fôrmas concluídas na medição\nDiâmetro ≥ 16 mm; tubo ⌀ 12 mm; cota −0,25 m';
  const [detail,...attachments]=await pdfs.loadOrderMeasurementPdfs('237','625');
  assert.deepEqual(attachments.map(entry=>entry.fileName).sort(),['Boletim.pdf','Memória.pdf']);
  assert.equal(detail.fileName,'Detalhamento da medição — Pedido 625.pdf');
  const {PDFDocument}=await import('pdf-lib');
  const bytes=await (await detail.source()).arrayBuffer();
  const document=await PDFDocument.load(bytes);
  assert.equal(document.getPageCount(),1);
  assert.match(document.getTitle(),/Pedido 625/);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const viewer=getDocument({data:new Uint8Array(bytes),useSystemFonts:true});
  try {
    const page=await (await viewer.promise).getPage(1);
    const body=(await page.getTextContent()).items.map(item=>item.str).join(' ');
    assert.match(body,/Diâmetro >= 16 mm; tubo Ø 12 mm; cota -0,25 m/);
  } finally {await viewer.destroy();}
  const original=await pdfs.loadOrderOriginalPdfs('237','625');
  assert.deepEqual(original.map(entry=>entry.fileName),['NF.pdf']);
  assert.deepEqual(new Uint8Array(await (await original[0].source()).arrayBuffer()),new Uint8Array([1]));
  assert.ok(existing.has('NF.pdf'));
});

test('confere nomes de anexos sem baixar arquivos e separa pedidos e medições',async()=>{
  const files={
    '624':['Anotação.docx'],
    '625':['Pedido.PDF'],
    '626':[`MEDICAO_${'f'.repeat(64)}_Boletim.pdf`],
  };
  const pdfs=createContractorMeasurementPdfs({resolveOrders:async()=>'orders',repository:{
    async listAttachments(site,list,id,{namesOnly,interactive}) {
      assert.equal(site,'personal');
      assert.equal(list,'orders');
      assert.equal(namesOnly,true);
      assert.equal(interactive,false);
      if (!files[id]) throw new Error('Falha temporária');
      return files[id].map(name=>({name}));
    },
  }});
  assert.deepEqual(await pdfs.loadOrderPdfAvailability(['624','625','626','627']),{
    '624':{original:false,measurement:false},'625':{original:true,measurement:false},
    '626':{original:false,measurement:true},'627':null,
  });
});

test('desvincula somente a linha selecionada da medição, inclusive em pedidos legados', async () => {
  const orders=[order('577',{FORNECEDOR:'DIVERSOS',DETALHAMENTOMEDICAO:'Serviços'})];
  const launches=[launch('3874','237','577'),launch('3873','','577'),launch('3900','237','578')];
  const original=structuredClone(launches);
  const {service,calls}=makeSource({orders,launches});

  await assert.rejects(service.unlinkOrderLaunch('238','577','3874'),/não pertence/);
  await assert.rejects(service.unlinkOrderLaunch('237','577','3900'),/lançamento/i);
  assert.equal(calls.length,0);
  await service.unlinkOrderLaunch('237','577','3874');
  await service.unlinkOrderLaunch('237','577','3874');
  const summary=(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual(summary.orders[0].launches.map(row=>row.id),['3873']);
  assert.equal(summary.totalMeasurements,50);
  assert.equal(summary.orders[0].description,'Serviços');
  assert.deepEqual(summary.launches.map(row=>row.id),['3900']);
  assert.deepEqual(launches,original);
  assert.deepEqual(calls,[{list:'orders',id:'577',eTag:'"577,1"',fields:{LANCAMENTOSFORAMEDICAO:'3874'}}]);

  await service.unlinkOrderLaunch('237','577','3873');
  const empty=(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual(empty.orders[0].launches,[]);
  assert.equal(empty.totalMeasurements,0);
  assert.equal(empty.pendingCount,0);
  assert.deepEqual(launches,original);
});

test('consulta os tipos de PDF por pedido e armazena anexos em um registro de medição independente',async()=>{
  const files=new Map([
    ['orders:492',new Map([['Foto.jpg',new ArrayBuffer(0)]])],
    ['orders:624',new Map([['Pedido.pdf',new ArrayBuffer(0)],['MEDICAO_'+'a'.repeat(64)+'_Memória.pdf',new ArrayBuffer(0)]])],
    ['measurements:99',new Map([['Externo.pdf',new ArrayBuffer(0)]])],
  ]);
  let writes=0;
  const repository={
    async listAttachments(_site,list,id,{namesOnly}) {
      assert.equal(namesOnly,true);
      return [...files.get(`${list}:${id}`).keys()].map(name=>({name}));
    },
    async uploadAttachment(_site,list,id,file,name) {
      assert.equal(`${list}:${id}`,'measurements:99');
      files.get(`${list}:${id}`).set(name,await file.arrayBuffer());
      if (++writes===1) throw new Error('Resposta perdida');
    },
    async downloadAttachment(_site,list,id,name) {return files.get(`${list}:${id}`).get(name);},
  };
  const pdfs=createContractorMeasurementPdfs({repository,resolveOrders:async()=> 'orders',readPartialMeasurement:async (contract,id)=>{
    assert.deepEqual([contract,id],['237','99']);return {list:'measurements'};
  }});
  assert.deepEqual(await pdfs.loadOrderPdfAvailability(['492','624']),{
    492:{original:false,measurement:false},624:{original:true,measurement:true},
  });
  const photo=new File(['conteúdo'],'Foto.jpg',{type:'image/jpeg'});
  assert.equal(await pdfs.uploadPartialMeasurementAttachments('237','99',[photo]),1);
  assert.equal(await pdfs.uploadPartialMeasurementAttachments('237','99',[photo]),1);
  assert.equal(writes,1);
  const attachments=await pdfs.loadPartialMeasurementAttachments('237','99');
  assert.deepEqual(attachments.map(file=>file.fileName),['Externo.pdf','Foto.jpg']);
  assert.equal(await (await attachments[1].source()).text(),'conteúdo');
});

test('salva e limpa a observação da medição usando o contrato correto e conferindo alterações concorrentes',async()=>{
  const item={id:'99',eTag:'"99,1"',fields:{NUMEROCONTRATO:'237',OBSERVACAO:'Anterior',Attachments:true}};
  const {service}=makeSource({orders:[],launches:[],partials:[item]});
  await assert.rejects(service.savePartialMeasurementNotes('238','99','Nova',{previousNotes:'Anterior'}),/não pertence/);
  await assert.rejects(service.savePartialMeasurementNotes('237','99','Nova',{previousNotes:'Desatualizada'}),/mudou/);
  await assert.rejects(service.savePartialMeasurementNotes('237','99','x'.repeat(256),{previousNotes:'Anterior'}),/255/);
  assert.equal(await service.savePartialMeasurementNotes('237','99','Observação\nresumida',{previousNotes:'Anterior'}),'Observação resumida');
  const [partial]=(await service.loadOrderMeasurements(contracts))['237'].partialMeasurements;
  assert.equal(partial.notes,'Observação resumida');assert.equal(partial.hasAttachments,true);
  assert.equal(await service.savePartialMeasurementNotes('237','99','',{previousNotes:'Observação resumida'}),'');
  assert.equal(item.fields.OBSERVACAO,'');
});

test('descritivo externo entra na medição e a baixa substitui o cartão pelo pedido e seus lançamentos', async () => {
  const parent=order('7',{DATAPREVISTOPGTO:'2026-12-22'});
  const paid=()=>({STATUS:'PAGAMENTO EFETUADO',PGTOAGENDADO:'PAGO',DATAPGTOEFETUADO:'2026-12-22'});
  const children=['11','12'].map(id=>order(id,{DESCRITIVOPROVISAO:'7',STATUS:'PAGAMENTO PREVISTO',QTD:'1',VALORTOTAL:'50',FRETE:'0'}));
  const other=order('8',{DATAPGTOEFETUADO:'2026-12-01'});
  const partials=[{id:'98',eTag:'"98,1"',fields:{NUMEROCONTRATO:'237',STATUS:'ATIVO',DATAIN_x00cd_CIO:'2026-12-01'}}];
  const orders=[], launches=[];
  const {service,calls}=makeSource({orders,launches,partials,descriptions:[parent,other],provisions:children});
  const read=async ()=>(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual((await service.loadExternalProvisions()).map(row=>[row.provisionId,row.total]),[['7',100]]);
  assert.equal(await service.linkProvision('237','provision:7',{measurementId:'98'}),'98');
  assert.equal((await service.loadExternalProvisions()).length,0);
  await assert.rejects(service.linkProvision('238','7',{measurementId:'98'}),/outro contrato/);
  let summary=await read();
  assert.deepEqual(summary.orders.map(row=>[row.id,row.measurementId,row.total]),[['provision:7','98',100]]);
  assert.equal(summary.partialMeasurements[0].total,100);
  orders.push(order('625'));
  const first=launch('3959','','625'), second=launch('3960','','625');
  first.eTag='"3959,1"'; second.eTag='"3960,1"';
  first.fields.IDPGTOAGENDADO='11'; second.fields.IDPGTOAGENDADO='12';
  launches.push(first,second);
  Object.assign(children[0].fields,paid(),{IDPEDIDO:'625',IDLANCAMENTOS:'3959'});
  summary=await read();
  assert.deepEqual(summary.orders.map(row=>row.id),['provision:7'],'espera o pedido completo antes da substituição');
  Object.assign(children[1].fields,paid(),{IDPEDIDO:'625',IDLANCAMENTOS:'3960'});
  summary=await read();
  assert.deepEqual(summary.orders.map(row=>[row.id,row.measurementId,row.total,row.launches.map(launch=>launch.id)]),
    [['625','98',100,['3960','3959']]]);
  assert.equal(summary.partialMeasurements[0].total,100);
  assert.equal(summary.orders[0].provisionTransferPending,true);
  // Simulate the independently tested server reconciliation completing.
  Object.assign(parent.fields,{CONTRATOGLOBALMEDICAO:'',MEDICAOPARCIAL:''});
  Object.assign(orders[0].fields,{CONTRATOGLOBALMEDICAO:'237',MEDICAOPARCIAL:'98'});
  first.fields.MEDICAOPARCIAL=second.fields.MEDICAOPARCIAL='98';
  const writes=calls.length;
  assert.deepEqual((await read()).orders.map(row=>row.id),['625']);
  assert.equal(calls.length,writes);
});

test('baixa de parte do descritivo mantém somente a parcela ainda pendente e não duplica valor', async () => {
  const parent=order('7',{CONTRATOGLOBALMEDICAO:'237',MEDICAOPARCIAL:'98'});
  const children=[order('11',{DESCRITIVOPROVISAO:'7',STATUS:'PAGAMENTO EFETUADO',PGTOAGENDADO:'PAGO',DATAPGTOEFETUADO:'2026-12-22',
    QTD:'1',VALORTOTAL:'50',IDPEDIDO:'625',IDLANCAMENTOS:'3959'}),order('12',{DESCRITIVOPROVISAO:'7',STATUS:'PAGAMENTO PREVISTO',QTD:'1',VALORTOTAL:'50'})];
  const paidLaunch=launch('3959','','625'); paidLaunch.eTag='"3959,1"'; paidLaunch.fields.IDPGTOAGENDADO='11';
  const partials=[{id:'98',fields:{NUMEROCONTRATO:'237',STATUS:'ATIVO'}}];
  const {service}=makeSource({orders:[order('625')],launches:[paidLaunch],partials,descriptions:[parent],provisions:children});
  const summary=(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual(summary.orders.map(row=>[row.id,row.total]),[['625',50],['provision:7',50]]);
  assert.equal(summary.totalMeasurements,100);
  assert.equal(parent.fields.CONTRATOGLOBALMEDICAO,'237');
});

test('sessão de consulta resolve a baixa sem solicitar escrita e mantém origem para reconciliação posterior', async () => {
  const parent=order('7',{CONTRATOGLOBALMEDICAO:'237',MEDICAOPARCIAL:'98'});
  const child=order('11',{DESCRITIVOPROVISAO:'7',STATUS:'PAGAMENTO EFETUADO',PGTOAGENDADO:'PAGO',DATAPGTOEFETUADO:'2026-12-22',
    QTD:'1',VALORTOTAL:'50',IDPEDIDO:'625',IDLANCAMENTOS:'3959'});
  const paidLaunch=launch('3959','','625'); paidLaunch.fields.IDPGTOAGENDADO='11';
  const {service,calls}=makeSource({orders:[order('625')],launches:[paidLaunch],partials:[{id:'98',fields:{NUMEROCONTRATO:'237'}}],
    descriptions:[parent],provisions:[child]});
  const summary=(await service.loadOrderMeasurements(contracts))['237'];
  assert.deepEqual(summary.orders.map(row=>[row.id,row.measurementId,row.total]),[['625','98',50]]);
  assert.equal(calls.length,0);
  assert.equal(parent.fields.CONTRATOGLOBALMEDICAO,'237');
});
