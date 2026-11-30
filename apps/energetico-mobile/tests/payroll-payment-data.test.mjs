import test from 'node:test';
import assert from 'node:assert/strict';
import { createPayrollPaymentData } from '../src/chat/payroll-payment-data.js';
import { createPayrollSourceReader } from '../src/chat/payroll-editor-policy.js';

function fixture(now = () => new Date('2026-10-05T12:00:00Z')) {
  const journal=new Map(),storage={getItem:k=>journal.get(k)??null,setItem:(k,v)=>journal.set(k,v),removeItem:k=>journal.delete(k)};
  const columns = Object.fromEntries(Object.entries({
    FORNECEDORES:['CADASTRO','EMPREITEIRO','STATUS','PROFISSÃO'],
    LANCAMENTOS:['FORNECEDOR','VALOR UNITÁRIO','QUANTIDADE','DATA','PRODUTO','FRETE','DATA PGTO EFETUADO','VALORTOTAL'],
    IDFOLHA:['FORNECEDOR','MESREFERENCIA'],
    FOLHAPGTO:['Title','FORNECEDOR','TIPOPGTO','VALORUNITARIO','QTD','DATA','IDFOLHA','IDLANCAMENTO'],
  }).map(([list,names])=>[list,names.map(name=>({name,displayName:name,...(name==='TIPOPGTO'?{choice:{choices:['SALÁRIO','AJUDA DE CUSTO']}}:{})}))]));
  const item=(id,fields)=>({id:String(id),fields});
  const rows={
    FORNECEDORES:[item(1,{CADASTRO:'CLEITON',EMPREITEIRO:'SIM',STATUS:'ATIVO'}),item(2,{CADASTRO:'OUTRO',EMPREITEIRO:'SIM',STATUS:'ATIVO'}),item(3,{CADASTRO:'INATIVO',EMPREITEIRO:'SIM',STATUS:'INATIVO'}),item(4,{CADASTRO:'LOJA',EMPREITEIRO:'NÃO',STATUS:'ATIVO'})],
    LANCAMENTOS:[item(10,{FORNECEDOR:'CLEITON','VALOR UNITÁRIO':168.8,QUANTIDADE:3,DATA:'2026-10-04',PRODUTO:'MÃO DE OBRA'}),item(11,{FORNECEDOR:'INATIVO'}),item(12,{FORNECEDOR:'LOJA'})],
    IDFOLHA:[item(20,{FORNECEDOR:'CLEITON',MESREFERENCIA:'09/2026'}),item(21,{FORNECEDOR:'CLEITON',MESREFERENCIA:'10/2026'}),item(22,{FORNECEDOR:'CLEITON',MESREFERENCIA:'11/2026'}),item(23,{FORNECEDOR:'CLEITON',MESREFERENCIA:'08/2026'}),item(24,{FORNECEDOR:'OUTRO',MESREFERENCIA:'10/2026'})],FOLHAPGTO:[],
  };
  const writes=[];
  const repository={
    async resolveList(_site,[name]) {return {id:name,status:'resolved'};},
    async getColumns(_site,list) {return columns[list];},
    async getItemsPage(_site,list) {return {items:rows[list],hasMore:false};},
    async getItem(_site,list,id) {return rows[list].find(row=>row.id===String(id));},
    async createItem(_site,list,fields) {writes.push({list,fields});const row=item(100+writes.length,fields);rows[list].push(row);return row;},
  };
  return {rows,writes,repository,storage,data:createPayrollPaymentData({repository,now,storage})};
}
const draft={launchId:'10',sheetId:'21',paymentType:'SALÁRIO'};
const operation={operationId:'payment-test-1'};

test('paid launches escape supplier names, exclude revenue and show the São Paulo calendar day', async () => {
  const f = fixture(), label = "A&B D'Ávila";
  const get = f.repository.getColumns, pages = f.repository.getItemsPage;
  f.repository.getColumns = async (...args) => [...await get(...args), { name: 'TIPO TRANSAÇÃO' }];
  f.repository.getItemsPage = async (...args) => {
    assert.equal(new URLSearchParams(args[2]).get('$filter'), "fields/FORNECEDOR eq 'A&B D''Ávila'");
    return pages(...args);
  };
  const paid = { FORNECEDOR: label, 'VALOR UNITÁRIO': 100, QUANTIDADE: 1,
    'DATA PGTO EFETUADO': '2026-11-14T01:00:00Z', PRODUTO: 'Serviço' };
  f.rows.LANCAMENTOS.push({ id: '20', fields: paid },
    { id: '21', fields: { ...paid, 'TIPO TRANSAÇÃO': 'RECEITA' } },
    { id: '22', fields: { ...paid, 'DATA PGTO EFETUADO': null } });
  assert.deepEqual((await f.data.loadPaidLaunches({ id: '1', label })).map(row => [row.id, row.paidDate, row.cents]),
    [['20', '2026-11-13', 10000]]);
});

test('destination supplier catalog includes active contractors without their own launch',async()=>{
  const f=fixture(),options=await f.data.loadOptions();
  assert.deepEqual(options.suppliers.map(({id,label})=>({id,label})),[{id:'1',label:'CLEITON'},{id:'2',label:'OUTRO'}]);
});

test('selected supplier owns payroll while source launch retains its supplier and financial values',async()=>{
  const f=fixture();
  const saved=await f.data.save({...draft,supplierId:'2',sheetId:'24'},operation);
  assert.equal(saved.fields.FORNECEDOR,'OUTRO');assert.equal(saved.fields.IDFOLHA,24);
  assert.equal(saved.fields.IDLANCAMENTO,10);assert.equal(saved.fields.VALORUNITARIO,168.8);assert.equal(saved.fields.QTD,3);
  assert.equal(f.rows.LANCAMENTOS[0].fields.FORNECEDOR,'CLEITON');
});

test('selected supplier must be active and own the sheet before any write',async()=>{
  const f=fixture();
  for(const selection of [{supplierId:'2',sheetId:'21'},{supplierId:'3',sheetId:'24'},{supplierId:'999',sheetId:'24'},{supplierId:'',sheetId:'24'}])
    await assert.rejects(f.data.save({...draft,...selection},operation));
  assert.equal(f.writes.length,0);
});

test('uncertain cross supplier payment cannot switch destination on retry',async()=>{
  const f=fixture(),create=f.repository.createItem;
  f.repository.createItem=async(...args)=>{await create(...args);throw new Error('response lost');};
  const selected={...draft,supplierId:'2',sheetId:'24'};
  await assert.rejects(f.data.save(selected,operation),/response lost/);
  await assert.rejects(f.data.save({...selected,supplierId:'1',sheetId:'21'},operation),/alterad/i);
  assert.equal((await f.data.save(selected,operation)).fields.FORNECEDOR,'OUTRO');assert.equal(f.writes.length,1);
});

test('payment options report completed catalogs while another catalog remains pending', async () => {
  const f = fixture(), events = [], page = f.repository.getItemsPage; let release;
  f.repository.getItemsPage = (...args) => args[1] === 'IDFOLHA'
    ? new Promise(resolve => { release = async () => resolve(await page(...args)); }) : page(...args);
  const reading = f.data.loadOptions({ onProgress: event => events.push(event) });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(events.some(event => event.percent > 0 && event.percent < 100));
  assert.ok(events.every(event => event.percent < 100));
  release(); const result = await reading;
  assert.ok(result.launches.length); assert.equal(events.at(-1).percent, 100); assert.equal(f.writes.length, 0);
});

test('payment option progress stops after abort during schema discovery', async () => {
  const f = fixture(), events = [], abort = new AbortController(), columns = f.repository.getColumns; let release;
  f.repository.getColumns = (...args) => args[1] === 'IDFOLHA'
    ? new Promise(resolve => { release = async () => resolve(await columns(...args)); }) : columns(...args);
  const reading = f.data.loadOptions({ signal: abort.signal, onProgress: event => events.push(event) });
  await new Promise(resolve => setImmediate(resolve)); abort.abort(); const count = events.length; release();
  await assert.rejects(reading, { name: 'AbortError' }); assert.equal(events.length, count); assert.equal(f.writes.length, 0);
});

function enableTaxes(f) {
  const get=f.repository.getColumns;
  f.repository.getColumns=async(...args)=>(await get(...args)).map(c=>c.name==='TIPOPGTO'?{...c,choice:{choices:['SALÁRIO','INSS','FGTS']}}:c);
}

test('tax duplicate lookup must fail closed on a malformed payroll page before POST',async()=>{
  const f=fixture();enableTaxes(f);const pages=f.repository.getItemsPage;
  f.repository.getItemsPage=async(...args)=>args[1]==='FOLHAPGTO'?{hasMore:false}:pages(...args);
  await assert.rejects(f.data.save({...draft,paymentType:'INSS',sheetId:'20',competence:'2026-09'},operation),/consulta|página|confirm/i);
  assert.equal(f.writes.length,0);
});

test('existing tax payment with another Title is reused, never copied into a different sheet',async()=>{
  const f=fixture();enableTaxes(f);
  f.rows.FOLHAPGTO.push({id:'88',fields:{Title:'legacy-tax',TIPOPGTO:'FGTS',IDLANCAMENTO:'10',IDFOLHA:'20',FORNECEDOR:'CLEITON',QTD:'3',VALORUNITARIO:'168.8',DATA:'2026-10-04'}});
  const tax={...draft,paymentType:'FGTS',sheetId:'20',competence:'2026-09'};
  assert.equal((await f.data.save(tax,operation)).id,'88');
  await assert.rejects(f.data.save({...tax,sheetId:'23',competence:'2026-08'},{operationId:'move-tax'}),/confirm/i);
  assert.equal(f.writes.length,0);
});

test('tax options include historical sheets without expanding the ordinary month window',async()=>{
  const f=fixture();enableTaxes(f);
  const options=await f.data.loadOptions();
  assert.equal(options.sheets.some(s=>s.id==='23'),false);
  assert.equal(options.allSheets.some(s=>s.id==='23'),true);
});

test('INSS paid in October links the confirmed September competence, not payment month',async()=>{
  const f=fixture();enableTaxes(f);
  f.rows.LANCAMENTOS[0].fields['DATA PGTO EFETUADO']='2026-10-20';
  const saved=await f.data.save({...draft,paymentType:'INSS',sheetId:'20',competence:'2026-09'},operation);
  assert.equal(saved.fields.IDFOLHA,20);
  assert.equal(saved.fields.DATA,'2026-10-04');
  assert.equal(f.writes.length,1);
});

test('tax link uses selected supplier sheet and preserves source amounts and competence',async()=>{
  const f=fixture();enableTaxes(f);
  f.rows.IDFOLHA.find(row=>row.id==='24').fields.MESREFERENCIA='09/2026';
  const selected={...draft,supplierId:'2',sheetId:'24',paymentType:'INSS',competence:'2026-09'};
  const saved=await f.data.save(selected,operation);
  assert.equal(saved.fields.FORNECEDOR,'OUTRO');assert.equal(saved.fields.IDFOLHA,24);
  assert.equal(saved.fields.VALORUNITARIO,168.8);assert.equal(saved.fields.QTD,3);assert.equal(saved.fields.IDLANCAMENTO,10);
  assert.deepEqual(await createPayrollSourceReader(f.repository,'personal')(saved.fields),{VALORUNITARIO:168.8,QTD:3});
  for(const Title of ['APP-folha-encargo-lancamento-999-INSS','APP-folha-encargo-lancamento-10-FGTS','APP-folha-vinculo-fake'])
    await assert.rejects(createPayrollSourceReader(f.repository,'personal')({...saved.fields,Title}),/fornecedor|funcionário/i);
  await assert.rejects(createPayrollSourceReader(f.repository,'personal')({...saved.fields,IDPROVISAO:'99'}),/fornecedor|funcionário|provisão/i);
  await assert.rejects(f.data.save({...selected,supplierId:'1',sheetId:'20'},{operationId:'other-destination'}),/confirm/i);
  assert.equal(f.writes.length,1);
});

test('explicit tax competence accepts historical sheets and rejects wrong month or supplier with zero writes',async()=>{
  const f=fixture();enableTaxes(f);
  for(const patch of [{competence:''},{sheetId:'21'},{sheetId:'24'}])
    await assert.rejects(f.data.save({...draft,paymentType:'FGTS',sheetId:'20',competence:'2026-09',...patch},operation),/competência|IDFOLHA|fornecedor/i);
  assert.equal(f.writes.length,0);
  const saved=await f.data.save({...draft,paymentType:'FGTS',sheetId:'23',competence:'2026-08'},operation);
  assert.equal(saved.fields.IDFOLHA,23);
});

test('reopening a tax source already linked must not duplicate payroll under a new operation id',async()=>{
  const f=fixture();enableTaxes(f);
  const selected={...draft,paymentType:'FGTS',sheetId:'20',competence:'2026-09'};
  const first=await f.data.save(selected,operation);
  const reopened=createPayrollPaymentData({repository:f.repository,storage:f.storage,now:()=>new Date('2027-03-01T12:00:00Z')});
  assert.equal((await reopened.save(selected,{operationId:'reopened-tax'})).id,first.id);
  assert.equal(f.writes.length,1);
});

test('uncertain tax POST stays blocked across service recreation and a new operation until the origin becomes visible',async()=>{
  const f=fixture();enableTaxes(f);let invisible=true,attempts=0;
  const pages=f.repository.getItemsPage,create=f.repository.createItem;
  f.repository.getItemsPage=async(...args)=>args[1]==='FOLHAPGTO'&&invisible?{items:[],hasMore:false}:pages(...args);
  f.repository.createItem=async(...args)=>{attempts++;await create(...args);throw new Error('response lost');};
  const selected={...draft,paymentType:'INSS',sheetId:'20',competence:'2026-09'};
  await assert.rejects(f.data.save(selected,operation),/response lost/);
  const reopened=createPayrollPaymentData({repository:f.repository,storage:f.storage});
  await assert.rejects(reopened.save(selected,{operationId:'new-after-reopen'}),/confirm|incert/i);
  assert.equal(attempts,1);invisible=false;
  assert.equal((await reopened.save(selected,{operationId:'new-after-reopen'})).id,'101');
});

test('canonical tax recovery rejects legacy duplicates and a changed sheet supplier',async()=>{
  for(const conflict of ['duplicate','supplier']) {
    const f=fixture();enableTaxes(f);const selected={...draft,paymentType:'FGTS',sheetId:'20',competence:'2026-09'};
    await f.data.save(selected,operation);
    if(conflict==='duplicate')f.rows.FOLHAPGTO.push({id:'102',fields:{...f.rows.FOLHAPGTO[0].fields,Title:'legacy'}});
    else f.rows.IDFOLHA[0].fields.FORNECEDOR='OUTRO';
    await assert.rejects(f.data.save(selected,operation),/Mais de um|fornecedor|competência|IDFOLHA/i);
    assert.equal(f.writes.length,1);
  }
});

test('refreshed tax sheet must be the selected ID, not another sheet that took its month',async()=>{
  const f=fixture();enableTaxes(f);const pages=f.repository.getItemsPage;
  f.repository.getItemsPage=async(...args)=>{
    if(args[1]==='IDFOLHA') {f.rows.IDFOLHA[0].fields.MESREFERENCIA='10/2026';f.rows.IDFOLHA.push({id:'99',fields:{FORNECEDOR:'CLEITON',MESREFERENCIA:'09/2026'}});}
    return pages(...args);
  };
  await assert.rejects(f.data.save({...draft,paymentType:'INSS',sheetId:'20',competence:'2026-09'},operation),/IDFOLHA|competência|alterad/i);
  assert.equal(f.writes.length,0);
});

test('tax source and sheet cannot both switch employee while preflight is running',async()=>{
  const f=fixture();enableTaxes(f);const get=f.repository.getItem;let reads=0;
  f.repository.getItem=async(...args)=>{
    if(args[1]==='LANCAMENTOS'&&++reads===2){f.rows.LANCAMENTOS[0].fields.FORNECEDOR='OUTRO';f.rows.IDFOLHA[0].fields.FORNECEDOR='OUTRO';}
    return get(...args);
  };
  await assert.rejects(f.data.save({...draft,paymentType:'INSS',sheetId:'20',competence:'2026-09'},operation),/alterad|fornecedor/i);
  assert.equal(f.writes.length,0);
});

test('launch options expose profession, exact unit times quantity plus freight and paid date without writes',async()=>{
  const f=fixture();
  f.rows.FORNECEDORES[0].fields['PROFISSÃO']='PEDREIRO';
  Object.assign(f.rows.LANCAMENTOS[0].fields,{FRETE:'12,50','DATA PGTO EFETUADO':'2026-10-06T00:00:00Z',VALORTOTAL:9999});
  const [launch]= (await f.data.loadOptions()).launches;
  assert.equal(launch.description,'PEDREIRO');
  assert.equal(launch.total,518.9);
  assert.equal(launch.paidDate,'2026-10-06');
  assert.equal(launch.date,'2026-10-04');
  assert.equal(f.writes.length,0);
});

test('launch totals preserve decimal rounding and do not invent invalid money or paid dates',async()=>{
  const f=fixture(),fields=f.rows.LANCAMENTOS[0].fields;
  Object.assign(fields,{'VALOR UNITÁRIO':'1.234,565',QUANTIDADE:'2',FRETE:'0,01','DATA PGTO EFETUADO':'2026-02-30'});
  assert.equal((await f.data.loadOptions()).launches[0].total,2469.14);
  assert.equal((await f.data.loadOptions()).launches[0].paidDate,'');
  fields['VALOR UNITÁRIO']='inválido';
  assert.equal((await f.data.loadOptions()).launches[0].total,null);
  fields['VALOR UNITÁRIO']=0; fields.FRETE='';
  assert.equal((await f.data.loadOptions()).launches[0].total,0);
  assert.equal((await f.data.loadOptions()).launches[0].description,'');
});

test('paid date resolves encoded SharePoint names by display name instead of the unrelated DATA field',async()=>{
  const f=fixture(),getColumns=f.repository.getColumns;
  f.repository.getColumns=async(...args)=>(await getColumns(...args)).map(c=>c.name==='DATA PGTO EFETUADO'?{...c,name:'field_15'}:c);
  f.rows.LANCAMENTOS[0].fields.field_15='2026-10-07';
  assert.equal((await f.data.loadOptions()).launches[0].paidDate,'2026-10-07');
});

test('only active contractor launches and supplier sheets in previous/current/next months are offered',async()=>{
  const f=fixture(),options=await f.data.loadOptions();
  assert.deepEqual(options.launches.map(row=>row.id),['10']);
  assert.deepEqual(options.paymentTypes,['SALÁRIO','AJUDA DE CUSTO']);
  assert.deepEqual(options.sheets.filter(row=>row.supplier==='CLEITON').map(row=>row.id),['20','21','22']);
  assert.equal(f.writes.length,0);
});
test('save rechecks source and writes a payroll record with fresh amounts and selected links',async()=>{
  const f=fixture();await f.data.loadOptions();
  f.rows.LANCAMENTOS[0].fields['VALOR UNITÁRIO']=200;
  const saved=await f.data.save(draft,operation);
  assert.equal(saved.id,'101');
  assert.deepEqual(f.writes[0],{list:'FOLHAPGTO',fields:{Title:'APP-folha-vinculo-payment-test-1',FORNECEDOR:'CLEITON',TIPOPGTO:'SALÁRIO',VALORUNITARIO:200,QTD:3,DATA:'2026-10-04',IDFOLHA:21,IDLANCAMENTO:10}});
});

test('real text-backed payroll columns receive strings rather than Graph-invalid numbers',async()=>{
  const f=fixture(),getColumns=f.repository.getColumns;
  f.repository.getColumns=async(...args)=>(await getColumns(...args)).map(c=>args[1]==='FOLHAPGTO'
    ? {...c,...(c.name==='DATA'?{dateTime:{format:'dateOnly'}}:{text:{}})} : c);
  f.rows.LANCAMENTOS[0].fields['VALOR UNITÁRIO']='1.234,56';
  const saved=await f.data.save(draft,operation);
  assert.deepEqual(saved.fields,{Title:'APP-folha-vinculo-payment-test-1',FORNECEDOR:'CLEITON',TIPOPGTO:'SALÁRIO',
    VALORUNITARIO:'1234.56',QTD:'3',DATA:'2026-10-04T12:00:00Z',IDFOLHA:'21',IDLANCAMENTO:'10'});
});

test('numeric payroll metadata retains numeric amounts and links',async()=>{
  const f=fixture(),getColumns=f.repository.getColumns;
  f.repository.getColumns=async(...args)=>(await getColumns(...args)).map(c=>args[1]==='FOLHAPGTO'
    && ['VALORUNITARIO','QTD','IDFOLHA','IDLANCAMENTO'].includes(c.name) ? {...c,number:{}} : c);
  const saved=await f.data.save(draft,operation);
  assert.equal(saved.fields.VALORUNITARIO,168.8);
  assert.equal(saved.fields.QTD,3);
  assert.equal(saved.fields.IDFOLHA,21);
  assert.equal(saved.fields.IDLANCAMENTO,10);
});

test('uncertain create with no visible match never POSTs a second payroll payment',async()=>{
  const f=fixture();let attempts=0;
  f.repository.createItem=async()=>{attempts++;throw new TypeError('Failed to fetch');};
  await assert.rejects(f.data.save(draft,operation),/fetch/);
  await assert.rejects(f.data.save(draft,operation),/confirm|incert|reabr/i);
  assert.equal(attempts,1);
});
test('arbitrary types, another supplier sheet, old months and inactive contractor are rejected before writes',async()=>{
  const f=fixture();
  for(const invalid of [{...draft,paymentType:'DIGITADO'},{...draft,sheetId:'24'},{...draft,sheetId:'23'},{...draft,launchId:'11'}]) await assert.rejects(f.data.save(invalid,operation));
  f.rows.FORNECEDORES[0].fields.STATUS='INATIVO';
  await assert.rejects(f.data.save(draft,operation),/ativo|empreiteiro/i);
  assert.equal(f.writes.length,0);
});
test('retry after lost creation response recovers the same verified payroll record',async()=>{
  const f=fixture(),create=f.repository.createItem;let lost=true;
  f.repository.createItem=async(...args)=>{const row=await create(...args);if(lost){lost=false;throw new Error('response lost');}return row;};
  await assert.rejects(f.data.save(draft,operation),/response lost/);
  assert.equal((await f.data.save(draft,operation)).id,'101');
  assert.equal(f.writes.length,1);
  await assert.rejects(f.data.save({...draft,paymentType:'AJUDA DE CUSTO'},operation),/operação|operacao|alterad/i);
});
test('month window uses Sao Paulo and crosses year boundaries',async()=>{
  const f=fixture(()=>new Date('2027-01-01T01:00:00Z'));
  f.rows.IDFOLHA=[{id:'30',fields:{FORNECEDOR:'CLEITON',MESREFERENCIA:'11/2026'}},{id:'31',fields:{FORNECEDOR:'CLEITON',MESREFERENCIA:'12/2026'}},{id:'32',fields:{FORNECEDOR:'CLEITON',MESREFERENCIA:'01/2027'}},{id:'33',fields:{FORNECEDOR:'CLEITON',MESREFERENCIA:'02/2027'}}];
  assert.deepEqual((await f.data.loadOptions()).sheets.map(row=>row.id),['30','31','32']);
});
test('source supplier changed during preflight never produces a mixed payroll link',async()=>{
  const f=fixture(),get=f.repository.getItem;let reads=0;
  f.repository.getItem=async(...args)=>{if(args[1]==='LANCAMENTOS'&&++reads===2)f.rows.LANCAMENTOS[0].fields={...f.rows.LANCAMENTOS[0].fields,FORNECEDOR:'OUTRO','VALOR UNITÁRIO':999};return get(...args);};
  await assert.rejects(f.data.save(draft,operation),/alterad|revise/i);assert.equal(f.writes.length,0);
});
test('existing lost-response payment recovers even after amount, contractor status and month change',async()=>{
  let current=new Date('2026-10-05T12:00:00Z');const f=fixture(()=>current),create=f.repository.createItem;let lost=true;
  f.repository.createItem=async(...args)=>{const row=await create(...args);if(lost){lost=false;throw new Error('response lost');}return row;};
  await assert.rejects(f.data.save(draft,operation));
  f.rows.LANCAMENTOS[0].fields['VALOR UNITÁRIO']=250;f.rows.FORNECEDORES[0].fields.STATUS='INATIVO';current=new Date('2027-01-05T12:00:00Z');
  const recovered=await f.data.save(draft,operation);assert.equal(recovered.id,'101');assert.equal(recovered.fields.VALORUNITARIO,168.8);assert.equal(f.writes.length,1);
});
