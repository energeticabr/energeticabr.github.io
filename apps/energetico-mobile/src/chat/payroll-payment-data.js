import { payrollFieldKey as key } from './payroll-editor-policy.js';
import { PAYROLL_RUBRICS, payrollDecimal, validPayrollDate } from './supplier-payroll.js';
import Decimal from 'decimal.js';
import { payrollTaxType, payrollCompetenceMonth } from './payroll-tax-competence.js';
import { ensurePayrollTaxLink } from './payroll-tax-links.js';
import { createAcquisitionProgress } from './acquisition-progress.js';
import { provisionDateKey } from './pending-provision-dates.js';

const scalar = value => String(value && typeof value === 'object' ? value.LookupValue ?? value.Value ?? value.value ?? '' : value ?? '').trim();
const id = value => { const result = String(value ?? ''); if (!/^[1-9]\d{0,14}$/.test(result) || !Number.isSafeInteger(Number(result))) throw new Error('Selecione um ID cadastrado.'); return result; };
const month = value => {
  const raw = scalar(value), br = raw.match(/^(\d{1,2})\/(\d{4})$/), iso = raw.match(/^(\d{4})-(\d{2})(?:$|[-T])/);
  const year = br?.[2] || iso?.[1], number = Number(br?.[1] || iso?.[2]);
  return year && number >= 1 && number <= 12 ? `${year}-${String(number).padStart(2,'0')}` : '';
};
function monthWindow(now) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(now);
  const year = Number(parts.find(p=>p.type==='year').value), number = Number(parts.find(p=>p.type==='month').value);
  return [-1,0,1].map(offset=>new Date(Date.UTC(year,number-1+offset,1)).toISOString().slice(0,7));
}

/** Link an existing launch to payroll; this never creates or edits a launch. */
export function createPayrollPaymentData({repository,siteKey='personal',now=()=>new Date(),assertSession=()=>{},storage, createLockedPayment}={}) {
  const descriptors = new Map(), operations = new Map();
  let saving = false;
  async function describe(name, {signal,onProgress} = {}) {
    const progress=createAcquisitionProgress({signal,onProgress},['list','columns'],assertSession);
    const options=signal?{signal}:{};
    assertSession();
    if (!descriptors.has(name)) {
      const list = await repository.resolveList(siteKey,[name],options);
      progress.check();
      if(list?.status!=='resolved'||!list.id) throw new Error(`A lista ${name} não está disponível.`);
      progress.step('list');
      const columns = await repository.getColumns(siteKey,list.id,options);
      progress.check();
      assertSession();descriptors.set(name,{...list,columns});
    } else progress.step('list');
    progress.step('columns');
    return descriptors.get(name);
  }
  function column(descriptor,aliases,required=true) {
    const found = descriptor.columns.find(c=>[c.name,c.displayName].some(name=>aliases.some(alias=>key(name)===key(alias))));
    if(!found&&required) throw new Error(`O campo ${aliases[0]} não foi identificado.`);
    return found;
  }
  function value(descriptor,row,aliases,required=true) { const c=column(descriptor,aliases,required);return c ? scalar(row.fields?.[c.name]) : ''; }
  function fieldValue(descriptor,label,raw) {
    const c=column(descriptor,[label]);
    if(c.readOnly||c.calculated||c.lookup||c.personOrGroup) throw new Error(`O campo ${label} não permite esse cadastro.`);
    return c.dateTime&&label==='DATA' ? `${raw}T12:00:00Z` : c.text ? String(raw) : raw;
  }
  async function all(descriptor,{signal,onProgress,filter=''}={}) {
    const progress=createAcquisitionProgress({signal,onProgress},['pages'],assertSession);
    const rows=[], seen=new Set();let cursor;
    for(let pageNumber=1;pageNumber<=100;pageNumber++) {
      assertSession();if(signal?.aborted) throw signal.reason || new DOMException('Consulta cancelada.','AbortError');
      const page=await repository.getItemsPage(siteKey,descriptor.id,`$expand=fields&$top=100${filter?`&$filter=${filter}`:''}`,{pageNumber,maxPages:100,headers:{Prefer:'HonorNonIndexedQueriesWarningMayFailRandomly'},...(cursor?{cursor}:{}),...(signal?{signal}:{})});
      assertSession();
      progress.check();
      if(!Array.isArray(page?.items)||typeof page.hasMore!=='boolean')throw new Error('A consulta dos pagamentos não pôde ser confirmada.');
      rows.push(...page.items);
      const details={completedPages:pageNumber,completedItems:rows.length};
      if(!page.hasMore) {progress.step('pages',details);return rows;}
      progress.report('pages',details);
      if(!page.nextLink||seen.has(page.nextLink)) throw new Error('A consulta dos pagamentos não pôde ser concluída.');
      cursor=page.nextLink;seen.add(cursor);
    }
    throw new Error('A consulta excedeu o limite de páginas; refine a base de lançamentos.');
  }
  function activeSupplier(descriptor,row) { return key(value(descriptor,row,['STATUS']))==='ATIVO' && key(value(descriptor,row,['EMPREITEIRO']))==='SIM'; }
  function supplierName(descriptor,row) { return value(descriptor,row,['CADASTRO','FORNECEDOR']); }
  function types(descriptor) { return column(descriptor,['TIPOPGTO']).choice?.choices?.length ? [...column(descriptor,['TIPOPGTO']).choice.choices] : PAYROLL_RUBRICS.map(r=>r.payrollType); }
  function launchRow(descriptor,row,supplier) {
    const unitValue=value(descriptor,row,['VALOR UNITÁRIO','VALORUNITARIO']),quantity=value(descriptor,row,['QUANTIDADE','QTD']);
    const freight=value(descriptor,row,['FRETE'],false);
    let total=null;
    try {
      const amount=payrollDecimal(unitValue).times(payrollDecimal(quantity)).plus(payrollDecimal(freight || 0)).toDecimalPlaces(2,Decimal.ROUND_HALF_UP);
      if(amount.times(100).lte(Number.MAX_SAFE_INTEGER))total=amount.toNumber();
    } catch(error) { if(!(error instanceof RangeError))throw error; }
    const paidDate=value(descriptor,row,['DATA PGTO EFETUADO','DATAPGTOEFETUADO'],false).slice(0,10);
    return {id:id(row.id),supplier:supplier.label,supplierId:supplier.id,
      date:value(descriptor,row,['DATA']).slice(0,10),
      unitValue,quantity,total,paidDate:validPayrollDate(paidDate)?paidDate:'',
      description:supplier.profession};
  }
  async function loadPaidLaunches(supplier, {signal, linkedIds = []} = {}) {
    const descriptor = await describe('LANCAMENTOS', {signal});
    const supplierColumn = column(descriptor, ['FORNECEDOR']).name;
    const paidColumn = column(descriptor, ['DATA PGTO EFETUADO']);
    const quoted = supplier.label.replace(/'/g, "''");
    let rows;
    try { rows = await all(descriptor, {signal, filter: encodeURIComponent(`fields/${supplierColumn} eq '${quoted}'`)}); }
    catch (error) { if (error.status !== 400) throw error; rows = await all(descriptor, {signal}); }
    const matching = new Map(rows.filter(row => key(scalar(row.fields?.[supplierColumn])) === key(supplier.label))
      .map(row => [String(row.id), row]));
    const missing = [...new Set(linkedIds)].filter(id => !matching.has(id));
    for (let start = 0; start < missing.length; start += 4) {
      await Promise.all(missing.slice(start, start + 4).map(async rawId => {
        assertSession();
        signal?.throwIfAborted();
        try {
          const row = await repository.getItem(siteKey, descriptor.id, id(rawId), '$expand=fields', { signal });
          if (String(row?.id) === rawId) matching.set(rawId, row);
        } catch (error) { if (error.status !== 404) throw error; }
      }));
    }
    signal?.throwIfAborted();
    assertSession();
    return [...matching.values()].flatMap(row => {
      if (key(value(descriptor, row, ['TIPO TRANSACAO'], false)) === 'RECEITA') return [];
      const launch = launchRow(descriptor, row, supplier);
      const paid = scalar(row.fields?.[paidColumn.name]);
      const paidDate = provisionDateKey(paidColumn.dateTime?.format === 'dateOnly' && /^\d{4}-\d{2}-\d{2}T/.test(paid) ? paid.slice(0, 10) : paid);
      if (!paidDate || !(launch.total > 0)) return [];
      const label = value(descriptor, row, ['DESCRICAO', 'DESCRICAO DO ITEM', 'PRODUTO'], false) || `Lançamento #${launch.id}`;
      const method = value(descriptor, row, ['CONTA FORMA PGTO', 'FORMA PGTO', 'CONTA'], false);
      const provisionId = value(descriptor, row, ['IDPGTOAGENDADO'], false);
      return [{ id: launch.id, paidDate, cents: Math.round(launch.total * 100), label, method, provisionId }];
    });
  }
  async function loadOptions({signal,onProgress}={}) {
    const progress=createAcquisitionProgress({signal,onProgress},['supplierSchema','launchSchema','sheetSchema','payrollSchema','suppliers','launches','sheets','options'],assertSession);
    const [suppliers,launches,sheets,payroll]=await Promise.all(['FORNECEDORES','LANCAMENTOS','IDFOLHA','FOLHAPGTO'].map((name,index)=>describe(name,{signal,onProgress:progress.forward(['supplierSchema','launchSchema','sheetSchema','payrollSchema'][index])})));
    const [supplierRows,launchRows,sheetRows]=await Promise.all([suppliers,launches,sheets].map((d,index)=>all(d,{signal,onProgress:progress.forward(['suppliers','launches','sheets'][index])})));
    const eligible=supplierRows.filter(row=>activeSupplier(suppliers,row)).map(row=>({id:id(row.id),label:supplierName(suppliers,row),profession:value(suppliers,row,['PROFISSÃO'],false)}));
    const window=monthWindow(now());
    const allSheets=sheetRows.map(row=>({id:id(row.id),supplier:value(sheets,row,['FORNECEDOR']),label:value(sheets,row,['MESREFERENCIA','MES REFERENCIA'])}))
      .filter(row=>payrollCompetenceMonth(row.label)).sort((a,b)=>month(a.label).localeCompare(month(b.label))||Number(a.id)-Number(b.id));
    const result = {
      suppliers:eligible.slice().sort((a,b)=>a.label.localeCompare(b.label,'pt-BR')),
      launches:launchRows.flatMap(row=>{const name=value(launches,row,['FORNECEDOR']),matches=eligible.filter(s=>key(s.label)===key(name));return matches.length===1?[launchRow(launches,row,matches[0])]:[];}).sort((a,b)=>Number(b.id)-Number(a.id)),
      sheets:sheetRows.flatMap(row=>{const reference=value(sheets,row,['MESREFERENCIA','MES REFERENCIA']),supplier=value(sheets,row,['FORNECEDOR']);return window.includes(month(reference))?[{id:id(row.id),supplier,label:reference}]:[];}).sort((a,b)=>month(a.label).localeCompare(month(b.label))||Number(a.id)-Number(b.id)),
      paymentTypes:types(payroll),
      allSheets,
    };
    progress.step('options'); return result;
  }
  async function get(descriptor,rawId) {
    const item=await repository.getItem(siteKey,descriptor.id,id(rawId),'$expand=fields');assertSession();
    if(String(item?.id)!==String(rawId)) throw new Error('O registro selecionado não foi confirmado.');return item;
  }
  async function createPayment(descriptor, fields) {
    if (!createLockedPayment) return repository.createItem(siteKey, descriptor.id, fields);
    const labels = ['Title','FORNECEDOR','TIPOPGTO','VALORUNITARIO','QTD','DATA','IDFOLHA','IDLANCAMENTO'];
    const canonical = Object.fromEntries(labels.map(label => [label, fields[column(descriptor,[label]).name]]));
    const saved = await createLockedPayment(canonical);
    assertSession();
    return { id: id(saved?.id) };
  }
  async function save(draft,{operationId}={}) {
    if(saving) throw new Error('O pagamento já está sendo cadastrado.');
    if(!/^[a-zA-Z0-9-]{1,80}$/.test(String(operationId||''))) throw new Error('A operação não foi identificada.');
    const tax=payrollTaxType(draft?.paymentType);
    const selection={launchId:id(draft?.launchId),sheetId:id(draft?.sheetId),paymentType:scalar(draft?.paymentType),...(draft?.supplierId!==undefined?{supplierId:id(draft.supplierId)}:{}),...(tax?{competence:payrollCompetenceMonth(draft?.competence)}:{})};
    if(tax&&!selection.competence)throw new Error('Confirme a competência de INSS/FGTS.');
    const fingerprint=JSON.stringify(selection),previous=operations.get(operationId);
    if(previous&&previous.fingerprint!==fingerprint) throw new Error('A operação não pode ser alterada depois de iniciar o cadastro.');
    saving=true;
    try {
      const [launches,suppliers,sheets,payroll]=await Promise.all(['LANCAMENTOS','FORNECEDORES','IDFOLHA','FOLHAPGTO'].map(describe));
      const destinationSuppliers=(rows,sourceName)=>rows.filter(row=>selection.supplierId?String(row.id)===selection.supplierId:key(supplierName(suppliers,row))===key(sourceName));
      if(tax) {
        let sourceIdentity;
        async function assertContext({creating=false}={}) {
          const launch=await get(launches,selection.launchId),name=value(launches,launch,['FORNECEDOR']);
          const identity=JSON.stringify([key(name),value(launches,launch,['VALOR UNITÁRIO','VALORUNITARIO']),value(launches,launch,['QUANTIDADE','QTD']),value(launches,launch,['DATA'])]);
          if(sourceIdentity&&sourceIdentity!==identity)throw new Error('O lançamento do encargo foi alterado; revise o fornecedor e os valores.');
          sourceIdentity=identity;
          const matches=destinationSuppliers(await all(suppliers),name);
          if(matches.length!==1||creating&&!activeSupplier(suppliers,matches[0]))throw new Error('O fornecedor do encargo não foi confirmado como empreiteiro ativo.');
          const supplier=supplierName(suppliers,matches[0]);
          const exact=(await all(sheets)).filter(row=>key(value(sheets,row,['FORNECEDOR']))===key(supplier)&&payrollCompetenceMonth(value(sheets,row,['MESREFERENCIA','MES REFERENCIA']))===selection.competence);
          if(exact.length!==1||String(exact[0].id)!==selection.sheetId)throw new Error('Selecione um IDFOLHA único desse fornecedor na competência confirmada; a folha pode ter sido alterada.');
          return {launch,supplier};
        }
        const {launch,supplier}=await assertContext();
        const date=value(launches,launch,['DATA']).slice(0,10);
        if(!validPayrollDate(date))throw new Error('O lançamento não possui uma data válida.');
        const number=aliases=>payrollDecimal(value(launches,launch,aliases)).toNumber();
        const fields=Object.fromEntries(Object.entries({Title:`APP-folha-encargo-lancamento-${selection.launchId}-${key(selection.paymentType)}`,
          FORNECEDOR:supplier,TIPOPGTO:selection.paymentType,VALORUNITARIO:number(['VALOR UNITÁRIO','VALORUNITARIO']),QTD:number(['QUANTIDADE','QTD']),
          DATA:date,IDFOLHA:Number(selection.sheetId),IDLANCAMENTO:Number(selection.launchId)}).map(([label,raw])=>[column(payroll,[label]).name,fieldValue(payroll,label,raw)]));
        if(!types(payroll).includes(selection.paymentType))throw new Error('Selecione um tipo de pagamento cadastrado.');
        return await ensurePayrollTaxLink({descriptor:payroll,fields,siteKey,storage,assertSession,assertContext,
          allRows:()=>all(payroll),readItem:rawId=>get(payroll,rawId),
          createItem:fields=>createPayment(payroll,fields),onAttempt:()=>operations.set(operationId,{fingerprint})});
      }
      const token=tax?`APP-folha-encargo-lancamento-${selection.launchId}-${key(selection.paymentType)}`:`APP-folha-vinculo-${operationId}`,title=column(payroll,['Title']).name;
      let found;
      try { found=await all(payroll,{filter:`fields/${title} eq '${token}'`}); }
      catch(error) { if(error.status!==400) throw error;found=await all(payroll); }
      found=found.filter(row=>scalar(row.fields?.[title])===token);
      if(found.length>1) throw new Error('Mais de um pagamento foi encontrado para essa operação.');
      const verify=async (item,expected) => {
        const verified=await get(payroll,id(item?.id));
        for(const [name,value] of Object.entries(expected)) {
          const actual=verified.fields?.[name];
          const equal=typeof value==='number'?actual!=null&&Number(actual)===value:scalar(actual)===String(value)||column(payroll,[name]).dateTime&&scalar(actual).slice(0,10)===String(value).slice(0,10);
          if(!equal)throw new Error('O SharePoint não confirmou os dados do pagamento. Tente novamente.');
        }
        return verified;
      };
      if(found[0]) {
        const expected=previous?.fields || Object.fromEntries(Object.entries({Title:token,TIPOPGTO:selection.paymentType,IDFOLHA:Number(selection.sheetId),IDLANCAMENTO:Number(selection.launchId)}).map(([label,value])=>[column(payroll,[label]).name,fieldValue(payroll,label,value)]));
        return verify(found[0],expected);
      }
      if(previous?.attempted) throw new Error('O envio anterior ainda não foi confirmado. Reabra a galeria e confira o pagamento antes de iniciar outro cadastro.');
      const launch=await get(launches,selection.launchId),name=value(launches,launch,['FORNECEDOR']);
      const matches=destinationSuppliers(await all(suppliers),name);
      if(matches.length!==1||!activeSupplier(suppliers,matches[0])) throw new Error('O fornecedor deve ser empreiteiro SIM e estar ATIVO.');
      const supplier=supplierName(suppliers,matches[0]),sheet=await get(sheets,selection.sheetId);
      const sheetMonth=payrollCompetenceMonth(value(sheets,sheet,['MESREFERENCIA','MES REFERENCIA']));
      if(key(value(sheets,sheet,['FORNECEDOR']))!==key(supplier) || (tax ? sheetMonth!==selection.competence : !monthWindow(now()).includes(sheetMonth)))
        throw new Error(tax?'Selecione um IDFOLHA desse fornecedor na competência confirmada.':'Selecione uma folha desse fornecedor do mês anterior, atual ou próximo.');
      if(!types(payroll).includes(selection.paymentType)) throw new Error('Selecione um tipo de pagamento cadastrado.');
      const currentLaunch=await get(launches,selection.launchId);
      if(key(value(launches,currentLaunch,['FORNECEDOR']))!==key(name)) throw new Error('O fornecedor do lançamento foi alterado; revise a seleção.');
      const date=value(launches,currentLaunch,['DATA']).slice(0,10);
      if(!validPayrollDate(date)) throw new Error('O lançamento não possui uma data válida.');
      const number=aliases=>{const raw=value(launches,currentLaunch,aliases),normalized=raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw;if(!raw||!Number.isFinite(Number(normalized)))throw new Error('O lançamento contém valores inválidos.');return Number(normalized);};
      const fields={};
      for(const [label,raw] of Object.entries({Title:token,FORNECEDOR:supplier,TIPOPGTO:selection.paymentType,VALORUNITARIO:number(['VALOR UNITÁRIO','VALORUNITARIO']),QTD:number(['QUANTIDADE','QTD']),DATA:date,IDFOLHA:Number(selection.sheetId),IDLANCAMENTO:Number(selection.launchId)})) {
        const c=column(payroll,[label]);
        fields[c.name]=fieldValue(payroll,label,raw);
      }
      assertSession();
      operations.set(operationId,{fingerprint,fields,attempted:true});
      const saved=await createPayment(payroll,fields);assertSession();
      return verify(saved,fields);
    } finally {saving=false;}
  }
  return Object.freeze({loadOptions,loadPaidLaunches,save});
}
