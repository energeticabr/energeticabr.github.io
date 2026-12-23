import Decimal from 'decimal.js';
import { contractorPaymentContext, DIRECT_CONTRACT_LINK, DISCARDED_CONTRACTOR_PAYMENT, hasLegacyContractorPaymentReservation, isActiveMeasurement, normalizeContractorRow, normalizeOrderMeasurement, PARTIAL_NOTES_LIMIT } from './contractor-report-model.js';

import { normalizeProvisionReportDescription, normalizeProvisionReportRow } from './provision-report-model.js';
import { provisionDescriptionLinkColumn, publishedProvisionRows } from './provision-description-detail-data.js';
import { PROVISION_FISCAL_DRAFT_STATUS } from '../../../../portal/forms/provision-parent-due.js';

const SITE = 'personal';
const CONTRACT = 'CONTRATOGLOBALMEDICAO';
const DESCRIPTION = 'DETALHAMENTOMEDICAO';
const EXCLUDED_LAUNCHES = 'LANCAMENTOSFORAMEDICAO';
const PARTIAL = 'MEDICAOPARCIAL';
const ORIGIN_ORDER = 'PEDIDOORIGEMMEDICAO';
const START_DATE = 'DATAIN_x00cd_CIO';
const END_DATE = 'DATAFIM';
const NOTES = 'OBSERVACAO';
const ESTIMATED = 'VALORESTIMADO';
export const MEASUREMENT_DESCRIPTION_LIMIT = 10000;
const idPattern = /^[1-9]\d{0,14}$/;
const clean = value => String(value ?? '').trim();
const comparable = value => clean(value).normalize('NFC').toLocaleUpperCase('pt-BR');
const numericId = value => idPattern.test(clean(value)) ? clean(value) : '';
const provisionKey = id => `provision:${id}`;
const provisionId = key => /^provision:([1-9]\d{0,14})$/.exec(key)?.[1] ?? '';
const isPendingProvision = row => comparable(row.status)==='PAGAMENTO PREVISTO' && !row.paidDate && comparable(row.schedule)!=='PAGO';
const isPaidProvision = row => Boolean(row.paidDate) && (comparable(row.schedule)==='PAGO' || ['PAGO','PAGAMENTO EFETUADO'].includes(comparable(row.status)));
const newestFirst = (left,right) => Number(right.id)-Number(left.id);
const excludedLaunches = order => new Set(clean(order.fields[EXCLUDED_LAUNCHES]).split(',').map(numericId).filter(Boolean));
const orderTotal = rows => rows.some(row=>row.total===null) ? null
  : rows.reduce((sum,row)=>sum.plus(new Decimal(row.total).toDecimalPlaces(2)),new Decimal(0)).toNumber();
const estimatedValue = value => value == null || value === '' ? null : Number(value);

export function sumMeasurementEstimates(values) {
  let sum = new Decimal(0);
  for (const value of values) {
    if (value === null) continue;
    if (!Number.isFinite(value) || value < 0) throw new Error('Há uma medição com valor estimado inválido.');
    sum = sum.plus(new Decimal(value).toDecimalPlaces(2));
  }
  if (!Number.isSafeInteger(sum.times(100).toNumber())) throw new Error('O total estimado excede o limite válido.');
  return sum.toNumber();
}

function partialLink(order, launches) {
  const references = [...new Set([order.fields[PARTIAL], ...launches.map(row=>row.partial)].map(numericId).filter(Boolean))];
  return {id:references.length===1 ? references[0] : '', conflict:references.length>1,
    pendingStart:clean(order.fields[PARTIAL]).match(/^NOVA:(\d{4}-\d{2}-\d{2})$/)?.[1] ?? ''};
}

function dateValue(value, label) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T03:00:00Z`) : null;
  if (!date || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0,10)!==value) {
    throw new Error(`Informe uma data de ${label} válida.`);
  }
  return date.toISOString();
}

function orderLinkedElsewhere(orderId, contractId) {
  return Object.assign(new Error(`O pedido ${orderId} já está vinculado ao contrato ${contractId}.`), {linkedOrderId:orderId});
}

function queryFor(filter) {
  const query = new URLSearchParams({$expand:'fields', $top:'100'});
  if (filter) query.set('$filter', filter);
  return query.toString();
}

export function contractorLaunchColumn(columns, label) {
  const matches = columns.filter(column => column.computed !== true &&
    [column.name, column.displayName].includes(label));
  if (matches.length !== 1 || !/^[A-Za-z_]\w*$/.test(matches[0].name) ||
      !(matches[0].text || matches[0].number)) {
    throw new Error(`A coluna ${label} dos lançamentos está indisponível.`);
  }
  return matches[0];
}

function orderAssociation(order, launches) {
  const explicit = clean(order?.fields?.[CONTRACT]);
  const inherited = [...new Set(launches.filter(row=>!row.direct).map(row=>row.contract).filter(Boolean))];
  // The old direct marker belonged to one launch. Prefer an existing order-level association.
  const ids = explicit || inherited.length ? inherited : [...new Set(launches.map(row=>row.contract).filter(Boolean))];
  const conflict = ids.length > 1 || Boolean(explicit && ids.some(id=>id!==explicit));
  return { id:conflict ? '' : numericId(explicit || ids[0]), conflict };
}

function validColumn(column) {
  return Boolean(column?.text && !column.readOnly && !column.required);
}

export function createContractorOrderMeasurements({ repository, graph, resolve, allItems, readLegacyLinks, partialList, provisionList }) {
  async function provisionChildren(parents, signal, scoped = true) {
    if (!parents.length) return new Map();
    const list = await resolve('provisions',signal);
    const columns = await repository.getColumns(SITE,list,{signal});
    const link = provisionDescriptionLinkColumn(columns);
    const ids = new Set(parents.map(parent=>String(parent.id)));
    const rows = scoped
      ? await readLinked(ids,async id=>{
        try { return (await allItems(list,queryFor(`fields/${link} eq '${id}'`),signal)).filter(item=>numericId(item.fields[link])===id); }
        catch (error) {
          if (Number(error?.status ?? error?.statusCode)!==400) throw error;
          return (await allItems(list,queryFor(),signal)).filter(item=>numericId(item.fields[link])===id);
        }
      })
      : await allItems(list,queryFor(),signal);
    const published = await publishedProvisionRows(rows,{repository,siteKey:SITE,signal,parents,linkName:link});
    const result = new Map();
    for (const item of published) {
      const parentId = numericId(item.fields[link]);
      if (!ids.has(parentId)) continue;
      const row = normalizeProvisionReportRow(item,columns);
      const readId = name => numericId(item.fields[columns.find(column=>column.name===name || column.displayName===name)?.name ?? name]);
      const child = {...row, orderId:readId('IDPEDIDO'), launchId:readId('IDLANCAMENTOS')};
      const group = result.get(parentId) ?? [];
      group.push(child);
      result.set(parentId,group);
    }
    return result;
  }

  function provisionMeasurement(parent, children) {
    const row = normalizeProvisionReportDescription(parent);
    const partial = clean(parent.fields[PARTIAL]);
    return {id:provisionKey(row.id), provisionId:row.id, supplier:row.supplier, branch:row.branch,
      date:row.dueDate, total:orderTotal(children), status:children.some(isPaidProvision) ? 'BAIXA EM SINCRONIZAÇÃO' : 'PAGAMENTO PREVISTO', description:'', launches:[], provisions:children,
      ...(numericId(partial) ? {measurementId:partial} : {}),
      ...(partial.startsWith('NOVA:') ? {measurementPendingStart:partial.slice(5)} : {})};
  }

  async function loadExternalProvisions({signal} = {}) {
    const list = await provisionList?.(signal);
    if (!list) throw new Error('A lista de descritivos de provisão está indisponível.');
    const parents = (await allItems(list,queryFor(),signal)).filter(parent=>!clean(parent.fields[CONTRACT])
      && !parent.fields.DATAPGTOEFETUADO && parent.fields.STATUS!==PROVISION_FISCAL_DRAFT_STATUS);
    const groups = await provisionChildren(parents,signal,false);
    return parents.flatMap(parent=>{
      const children = groups.get(String(parent.id)) ?? [];
      if (!children.length || !children.every(isPendingProvision)) return [];
      return [provisionMeasurement(parent,children)];
    }).sort((a,b)=>b.date.localeCompare(a.date) || Number(b.provisionId)-Number(a.provisionId));
  }

  async function linkedProvisions(contractIds, signal) {
    const list = await provisionList?.(signal);
    if (!list) return [];
    const columns = await repository.getColumns(SITE,list,{signal});
    if (!Array.isArray(columns) || !columns.some(column=>column.name===CONTRACT)) return [];
    const parents = (await allItems(list,queryFor(),signal)).filter(parent=>contractIds.has(numericId(parent.fields[CONTRACT])));
    const groups = await provisionChildren(parents,signal);
    return parents.map(parent=>({parent,children:groups.get(String(parent.id)) ?? []}));
  }

  async function linkProvision(contractId, id, {measurementId='', startDate='', signal} = {}) {
    id = provisionId(id) || numericId(id);
    if (!id || !idPattern.test(contractId) || Boolean(measurementId)===Boolean(startDate)) {
      throw new Error('Informe um descritivo e uma medição válida.');
    }
    if (startDate) dateValue(startDate,'início');
    const [list,contracts,partials] = await Promise.all([provisionList(signal),resolve('contractors',signal),resolve('measurements',signal)]);
    if (!list) throw new Error('A lista de descritivos de provisão está indisponível.');
    const [parent,contract] = await Promise.all([
      repository.getItem(SITE,list,id,'$expand=fields',{signal}),
      repository.getItem(SITE,contracts,contractId,'$expand=fields',{signal}),
    ]);
    if (!parent?.fields || !contract?.fields || comparable(parent.fields.FILIAL)!==comparable(contract.fields.FILIAL)
      || !clean(contract.fields.FILIAL)) throw new Error('A filial do descritivo deve ser a mesma do contrato.');
    const existing = clean(parent.fields[CONTRACT]), partial = clean(parent.fields[PARTIAL]);
    if (existing && existing!==contractId) throw new Error('O descritivo já está vinculado a outro contrato.');
    if (!existing) {
      const children = (await provisionChildren([parent],signal)).get(id) ?? [];
      if (parent.fields.DATAPGTOEFETUADO || parent.fields.STATUS===PROVISION_FISCAL_DRAFT_STATUS
        || !children.length || !children.every(isPendingProvision)) throw new Error('O descritivo não está mais disponível para vinculação.');
    }
    if (startDate && numericId(partial)) {
      const resumed = await getPartial(partials,contractId,partial,signal);
      if (clean(resumed.fields[ORIGIN_ORDER])===provisionKey(id) && clean(resumed.fields[START_DATE]).slice(0,10)===startDate) return partial;
    }
    if (partial && partial!==measurementId && partial!==`NOVA:${startDate}`) {
      throw new Error('O descritivo já tem outra medição vinculada.');
    }
    if (measurementId) {
      const target = await getPartial(partials,contractId,measurementId,signal);
      if (partial!==measurementId) assertActivePartial(target);
    }
    await ensureColumns(list,[[CONTRACT,false],[PARTIAL,false]],signal);
    const reservation = measurementId || `NOVA:${startDate}`;
    if (existing!==contractId || partial!==reservation) {
      await updatePartialFields(list,parent,{[CONTRACT]:contractId,[PARTIAL]:reservation},signal);
    }
    if (!startDate) return measurementId;
    await ensureColumns(partials,[[ORIGIN_ORDER,false,true]],signal);
    measurementId = await findOrCreatePartial(partials,contract,provisionKey(id),startDate,signal);
    const current = await repository.getItem(SITE,list,id,'$expand=fields',{signal});
    if (clean(current.fields[CONTRACT])!==contractId || ![reservation,measurementId].includes(clean(current.fields[PARTIAL]))) {
      throw new Error('O descritivo mudou durante a criação da medição.');
    }
    if (clean(current.fields[PARTIAL])!==measurementId) await updatePartialFields(list,current,{[PARTIAL]:measurementId},signal);
    return measurementId;
  }

  async function launchSource(signal) {
    const list = await resolve('launches',signal);
    const columns = await repository.getColumns(SITE,list,{signal});
    const contract = contractorLaunchColumn(columns,'CONTRATO');
    const group = contractorLaunchColumn(columns,'AGRUPAR');
    return async (kind,id) => {
      const column = kind === 'contract' ? contract : group;
      if (!idPattern.test(id)) throw new Error('O vínculo informado é inválido.');
      const filter = `fields/${column.name} eq ${column.number ? id : `'${id}'`}`;
      const items = await allItems(list,queryFor(filter),signal);
      return items.filter(item=>numericId(item.fields[column.name])===id).map(item=>({
        ...contractorPaymentContext(item,columns),
        contract:numericId(item.fields[contract.name]),
        orderId:numericId(item.fields[group.name]),
        partial:numericId(item.fields[PARTIAL]),
        ...(item.fields.IDPGTOAGENDADO ? {provisionSourceId:numericId(item.fields.IDPGTOAGENDADO)} : {}),
        direct:item.fields.VINCULOEMPREITEIROS===DIRECT_CONTRACT_LINK,
        paymentInProgress:hasLegacyContractorPaymentReservation(item.fields.VINCULOEMPREITEIROS),
        paymentDiscarded:item.fields.VINCULOEMPREITEIROS===DISCARDED_CONTRACTOR_PAYMENT,
      }));
    };
  }

  async function readOrders(signal) {
    const list = await resolve('orders',signal);
    return allItems(list,queryFor(),signal);
  }

  async function readLinked(ids,read) {
    const rows = [];
    const pending = ids.values();
    let failed = false;
    await Promise.all(Array.from({length:Math.min(3,ids.size)},async () => {
      try {
        while (!failed) {
          const next = pending.next();
          if (next.done) return;
          rows.push(...await read(next.value));
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    }));
    return rows;
  }

  async function loadOrderMeasurements(contracts, {signal} = {}) {
    const result = Object.fromEntries(contracts.map(({id}) => [id,{orders:[],launches:[],unresolvedLaunchIds:[]}]));
    if (!contracts.length) return result;
    const source = launchSource(signal);
    const contractIds = new Set(contracts.map(row=>row.id));
    const [orders, contractLaunches, partials, provisions] = await Promise.all([
      readOrders(signal),source.then(read=>readLinked(contractIds,id=>read('contract',id))),
      partialList?.(signal).then(list=>list ? allItems(list,queryFor(),signal) : null),
      linkedProvisions(contractIds,signal),
    ]);
    const byOrder = new Map(orders.map(order => [String(order.id),{order, launches:[]}]));
    const orderIds = new Set(orders.filter(order=>contractIds.has(numericId(order.fields[CONTRACT]))).map(order=>String(order.id)));
    for (const row of contractLaunches) {
      result[row.contract]?.launches.push(row);
      if (byOrder.has(row.orderId)) orderIds.add(row.orderId);
      else result[row.contract]?.unresolvedLaunchIds.push(row.id);
    }
    for (const {children} of provisions) for (const child of children) {
      if (isPaidProvision(child) && byOrder.has(child.orderId)) orderIds.add(child.orderId);
    }
    const read = await source;
    for (const row of await readLinked(orderIds,id=>read('order',id))) {
      byOrder.get(row.orderId).launches.push(row);
    }
    const legacyLinks = provisions.some(({children})=>children.some(isPaidProvision)) && readLegacyLinks
      ? await readLegacyLinks(signal) : new Map();
    // A paid child names both the generated order and its launch. Resolve the
    // entire order before transferring anything, including interrupted settlements.
    for (const {parent,children} of provisions) {
      const contractId = numericId(parent.fields[CONTRACT]), measurementId = numericId(parent.fields[PARTIAL]);
      const remaining = new Set(children);
      const grouped = new Map();
      for (const child of children.filter(isPaidProvision)) {
        if (!child.orderId || !child.launchId) continue;
        const group = grouped.get(child.orderId) ?? [];
        group.push(child);
        grouped.set(child.orderId,group);
      }
      for (const [orderId, group] of grouped) {
        const entry = byOrder.get(orderId);
        if (!entry || !measurementId || !partials?.some(item=>String(item.id)===measurementId && numericId(item.fields.NUMEROCONTRATO)===contractId)) continue;
        const {order,launches} = entry;
        const association = orderAssociation(order,launches), partial = partialLink(order,launches);
        if (association.conflict || association.id && association.id!==contractId || partial.conflict
          || partial.id && partial.id!==measurementId || partial.pendingStart
          || comparable(order.fields.FILIAL)!==comparable(parent.fields.FILIAL)
          || launches.some(row=>row.contract && row.contract!==contractId || row.paymentInProgress || comparable(row.branch)!==comparable(parent.fields.FILIAL)
            || [...(legacyLinks.get(row.id) ?? [])].some(id=>id!==contractId))
          || group.length!==launches.length || new Set(group.map(row=>row.launchId)).size!==group.length
          || !group.every(row=>launches.some(launch=>launch.id===row.launchId && launch.provisionSourceId===row.id))) continue;

        const provisionTransferPending = clean(order.fields[CONTRACT])!==contractId || clean(order.fields[PARTIAL])!==measurementId
          || launches.some(row=>row.partial!==measurementId);
        entry.order = {...order,provisionTransferPending,fields:{...order.fields,[CONTRACT]:contractId,[PARTIAL]:measurementId}};
        entry.launches = launches.map(row=>({...row,partial:measurementId}));
        for (const child of group) remaining.delete(child);
      }
      if (remaining.size || !children.length) {
        result[contractId].orders.push(provisionMeasurement(parent,[...remaining]));
      }
    }
    for (const {order,launches} of byOrder.values()) {
      const association = orderAssociation(order,launches);
      if (!association.id) {
        for (const row of launches) {
          result[row.contract]?.unresolvedLaunchIds.push(row.id);
        }
        // An explicit link can conflict even when none of the launch rows name that contract.
        const explicit = numericId(order.fields[CONTRACT]);
        if (explicit && association.conflict) {
          const summary = result[explicit];
          for (const row of launches) {
            summary?.unresolvedLaunchIds.push(row.id);
          }
        }
        continue;
      }
      for (const row of launches) {
        if (row.direct && row.contract && row.contract!==association.id) result[row.contract]?.unresolvedLaunchIds.push(row.id);
      }
      const summary = result[association.id];
      if (!summary) continue;
      const measurement = normalizeOrderMeasurement(order);
      const excluded = excludedLaunches(order);
      const included = launches.filter(row=>!excluded.has(row.id));
      const excludedLaunchIds = launches.filter(row=>excluded.has(row.id)).map(row=>row.id);
      const link = partialLink(order,included);
      summary.orders.push({...measurement, ...(order.provisionTransferPending ? {provisionTransferPending:true} : {}), total:orderTotal(included), description:clean(order.fields[DESCRIPTION]), launches:included.sort(newestFirst),
        ...(link.id ? {measurementId:link.id} : {}), ...(link.conflict ? {measurementConflict:true} : {}),
        ...(link.pendingStart ? {measurementPendingStart:link.pendingStart} : {}),
        ...(numericId(order.fields[PARTIAL]) && included.some(row=>!row.partial) ? {measurementSyncPending:true} : {}),
        ...(excludedLaunchIds.length ? {excludedLaunchIds} : {})});
    }
    if (partials) {
      for (const item of partials.sort(newestFirst)) {
        const summary = result[numericId(item.fields.NUMEROCONTRATO)];
        if (!summary) continue;
        (summary.partialMeasurements ??= []).push({id:String(item.id), startDate:clean(item.fields[START_DATE]),
          endDate:clean(item.fields[END_DATE]), status:clean(item.fields[END_DATE]) && comparable(item.fields.STATUS)==='ATIVO' ? 'INATIVO' : comparable(item.fields.STATUS), notes:clean(item.fields[NOTES]),
          estimatedValue:estimatedValue(item.fields[ESTIMATED]),
          ...(typeof item.fields.Attachments==='boolean' ? {hasAttachments:item.fields.Attachments} : {})});
      }
    }
    for (const summary of Object.values(result)) {
      const excluded = new Set(summary.orders.flatMap(order=>order.excludedLaunchIds ?? []));
      if (excluded.size) summary.launches = summary.launches.filter(row=>!excluded.has(row.id));
      summary.orders.sort((a,b)=> Number(b.provisionId ?? b.id)-Number(a.provisionId ?? a.id));
      summary.unresolvedLaunchIds = [...new Set(summary.unresolvedLaunchIds)].sort((left,right)=>Number(right)-Number(left));
      summary.pendingCount = summary.orders.filter(order=>!order.provisionId && !order.description && (order.launches.length || !order.excludedLaunchIds?.length)).length;
      summary.totalMeasurements = orderTotal(summary.orders);
      if (partials) {
        summary.partialMeasurements ??= [];
        summary.globalEstimatedValue = sumMeasurementEstimates(summary.partialMeasurements.map(row=>row.estimatedValue));
        const byId = new Map(summary.partialMeasurements.map(row=>[row.id,[]]));
        for (const order of summary.orders) {
          byId.get(order.measurementId)?.push(order);
          if (order.measurementId && !byId.has(order.measurementId)) order.measurementConflict = true;
        }
        for (const partial of summary.partialMeasurements) {
          const orders = byId.get(partial.id);
          partial.total = orderTotal(orders);
          partial.paidTotal = orderTotal(orders.flatMap(order=>order.provisionId
            ? order.provisions.filter(isPaidProvision) : order.launches.filter(launch=>launch.paidDate)));
        }
      }
    }
    return result;
  }

  async function ensureColumns(list, fields, signal) {
    let columns = await repository.getColumns(SITE,list,{signal});
    for (const [name,allowMultipleLines,unique,numeric] of fields) {
      const readColumn = () => columns.find(column=>column.name===name);
      const valid = column => (numeric
        ? Boolean((column?.number || column?.currency) && !column.readOnly && !column.required)
        : validColumn(column)) && (!unique || column.enforceUniqueValues===true && column.indexed===true);
      if (valid(readColumn())) continue;
      if (readColumn() || !graph) throw new Error(`A coluna ${name} está indisponível para edição no SharePoint.`);
      const {personal} = await repository.resolveSites();
      let failure;
      try {
        await graph.request(`/sites/${personal.id}/lists/${encodeURIComponent(list)}/columns`, {
          method:'POST', scopes:['Sites.Manage.All'], signal,
          body:{name,displayName:name,required:false,
            ...(numeric ? {number:{decimalPlaces:'two',minimum:0}} : {text:{allowMultipleLines}}),
            ...(unique ? {indexed:true,enforceUniqueValues:true} : {})},
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        failure = error;
      }
      repository.clearCache();
      columns = await repository.getColumns(SITE,list,{signal});
      if (!valid(readColumn())) throw failure || new Error(`O SharePoint não confirmou a coluna ${name}.`);
    }
  }

  async function readMeasurement(contractId, orderId, signal, {linking=false,includeContractColumns=false} = {}) {
    if (![contractId,orderId].every(id=>idPattern.test(id))) throw new Error('Informe um número de pedido válido.');
    const [list,contracts] = await Promise.all([resolve('orders',signal),resolve('contractors',signal)]);
    const [order,contract,launches,contractColumns] = await Promise.all([
      repository.getItem(SITE,list,orderId,'$expand=fields',{signal}),
      repository.getItem(SITE,contracts,contractId,'$expand=fields',{signal}),
      launchSource(signal).then(read=>read('order',orderId)),
      includeContractColumns ? repository.getColumns(SITE,contracts,{signal}) : undefined,
    ]);
    if (!order?.fields || !contract?.fields) throw new Error('Pedido ou contrato não encontrado.');
    const association = orderAssociation(order,launches);
    if (linking && association.id && association.id!==contractId) {
      throw orderLinkedElsewhere(orderId,association.id);
    }
    if (association.conflict || (association.id && association.id !== contractId)) {
      throw new Error('O pedido não pertence exclusivamente a este contrato.');
    }
    return {list,order,contract,launches,association,contractColumns};
  }

  async function readLinkedOrder(contractId, orderId, signal) {
    const {list,order,association} = await readMeasurement(contractId,orderId,signal);
    if (association.id !== contractId) throw new Error('O pedido não pertence a este contrato.');
    return {list,description:clean(order.fields[DESCRIPTION])};
  }

  async function updateMeasurement(contractId, orderId, {description,previousDescription,launchId,legacyLinks,signal,requiredLaunchSupplier,selectedLaunchIds,expectedSelection}) {
    const linking = description === undefined;
    const {list,order,contract,launches,association,contractColumns} = await readMeasurement(contractId,orderId,signal,{
      linking,includeContractColumns:requiredLaunchSupplier !== undefined || selectedLaunchIds !== undefined,
    });
    const branch = comparable(contract.fields.FILIAL);
    if (launchId && (!branch || !launches.some(row=>row.id===launchId && comparable(row.branch)===branch))) {
      throw new Error('O lançamento mudou de pedido ou filial. Atualize o relatório.');
    }
    if (!linking && association.id !== contractId) throw new Error('O pedido não pertence a este contrato.');
    let selection;
    if (selectedLaunchIds !== undefined) {
      if (!Array.isArray(selectedLaunchIds) || !selectedLaunchIds.length || !selectedLaunchIds.every(id=>idPattern.test(id))) {
        throw new Error('Informe os lançamentos a vincular.');
      }
      selection = new Set(selectedLaunchIds);
      if (selection.size!==selectedLaunchIds.length || !selection.has(launchId)) throw new Error('Informe os lançamentos a vincular.');
      const selected = launches.filter(row=>selection.has(row.id));
      if (selected.length!==selection.size || selected.some(row=>comparable(row.branch)!==branch || row.paymentDiscarded || row.paymentInProgress)) {
        throw new Error('O pedido contém lançamentos selecionados indisponíveis. Atualize o relatório.');
      }
      if (comparable(normalizeContractorRow(contract,contractColumns).status)!=='ATIVO') {
        throw new Error('O pedido só pode ser vinculado a um contrato ativo.');
      }
      if (expectedSelection && selected.some(row=>{
        const expected = expectedSelection.find(entry=>entry.id===row.id);
        return !expected || ['supplier','branch','total','product','date','paidDate'].some(name=>row[name]!==expected[name]);
      })) throw new Error('O pedido contém lançamentos selecionados que mudaram desde a consulta. Atualize o relatório.');
    }
    if (linking) {
      if (requiredLaunchSupplier !== undefined) {
        const currentContract = normalizeContractorRow(contract,contractColumns);
        const supplier = comparable(requiredLaunchSupplier);
        if (comparable(currentContract.supplier)!==supplier) {
          throw new Error('O fornecedor do contrato mudou. Atualize o relatório e confirme novamente.');
        }
        if (comparable(currentContract.status)!=='ATIVO') {
          throw new Error('O pedido só pode ser vinculado a um contrato ativo.');
        }
        const excluded = excludedLaunches(order);
        const included = launches.filter(row=>selection ? selection.has(row.id) : !excluded.has(row.id) || row.id===launchId);
        if (included.some(row=>comparable(row.supplier)!==supplier)) {
          throw new Error('O pedido contém lançamentos de outro fornecedor.');
        }
        if (included.some(row=>comparable(row.branch)!==branch)) {
          throw new Error('O pedido contém lançamentos de outra filial.');
        }
        if (included.some(row=>row.paymentDiscarded)) {
          throw new Error('O pedido contém um lançamento descartado.');
        }
      }
      if (clean(order.fields[CONTRACT]) === contractId) {
        const excluded = excludedLaunches(order);
        if (selection && launches.some(row=>selection.has(row.id)===excluded.has(row.id))) {
          throw new Error('O pedido já foi vinculado com uma seleção diferente. Atualize o relatório.');
        }
        return;
      }
      if (launches.some(row=>row.paymentInProgress)) {
        throw new Error('O pedido tem um lançamento com pagamento em processamento. Conclua a retomada antes de vinculá-lo.');
      }
      if (!branch || comparable(order.fields.FILIAL)!==branch) {
        throw new Error('A filial do pedido deve ser a mesma do contrato.');
      }
      const links = legacyLinks ?? (launches.length && readLegacyLinks ? await readLegacyLinks(signal) : new Map());
      const conflicts = launches.filter(row=>[...(links.get(row.id) ?? [])].some(id=>id!==contractId));
      if (conflicts.length) {
        throw new Error(`O pedido tem vínculo legado com outro contrato nos lançamentos ${conflicts.map(row=>row.id).join(', ')}.`);
      }
    }
    if (previousDescription !== undefined && clean(order.fields[DESCRIPTION]) !== clean(previousDescription)) {
      throw new Error('O detalhamento foi alterado em outra sessão. Atualize o relatório antes de editar.');
    }
    await ensureColumns(list,[[CONTRACT,false],[DESCRIPTION,true],...(selection ? [[EXCLUDED_LAUNCHES,true]] : [])],signal);
    const fields = {[CONTRACT]:contractId};
    if (selection) {
      const excluded = excludedLaunches(order);
      for (const row of launches) {
        if (selection.has(row.id)) excluded.delete(row.id);
        else excluded.add(row.id);
      }
      fields[EXCLUDED_LAUNCHES] = [...excluded].join(',');
    }
    if (!linking) fields[DESCRIPTION] = description;
    try {
      await writeMeasurementFields(list,orderId,order,fields,signal);
    } catch (error) {
      if (!linking || signal?.aborted) throw error;
      // Reconcile a version conflict or a lost response without issuing another PATCH.
      const current = await repository.getItem(SITE,list,orderId,'$expand=fields',{signal}).catch(()=>null);
      const linkedContract = numericId(current?.fields?.[CONTRACT]);
      if (!linkedContract || signal?.aborted) throw error;
      if (linkedContract!==contractId) throw orderLinkedElsewhere(orderId,linkedContract);
      if (selection && launches.some(row=>selection.has(row.id)===excludedLaunches(current).has(row.id))) throw error;
    }
  }

  async function writeMeasurementFields(list, orderId, order, fields, signal) {
    const etag = order.eTag ?? order['@odata.etag'] ?? order.fields['@odata.etag'];
    if (!etag || etag === '*') throw new Error('Não foi possível verificar a versão do pedido.');
    const saved = await repository.updateItem(SITE,list,orderId,fields,{eTag:etag,signal});
    if (Object.entries(fields).some(([name,value])=>clean(saved?.fields?.[name])!==value)) {
      throw new Error('O SharePoint não confirmou a atualização do pedido.');
    }
  }

  async function unlinkOrderLaunch(contractId, orderId, launchId, {signal} = {}) {
    const {list,order,launches,association} = await readMeasurement(contractId,orderId,signal);
    if (association.id !== contractId) throw new Error('O pedido não pertence a este contrato.');
    if (!launches.some(row=>row.id === launchId)) throw new Error('O lançamento mudou de pedido. Atualize o relatório e confirme novamente.');
    const excluded = excludedLaunches(order);
    if (excluded.has(launchId)) return;
    excluded.add(launchId);
    await ensureColumns(list,[[EXCLUDED_LAUNCHES,true]],signal);
    await writeMeasurementFields(list,orderId,order,{[EXCLUDED_LAUNCHES]:[...excluded].join(',')},signal);
  }

  async function saveOrderMeasurement(contractId, orderId, value, {signal, previousDescription} = {}) {
    const description = clean(value);
    if (!description || description.length > MEASUREMENT_DESCRIPTION_LIMIT) {
      throw new Error('Informe o detalhamento da medição em até 10.000 caracteres.');
    }
    await updateMeasurement(contractId,orderId,{description,previousDescription,signal});
  }

  async function updatePartialFields(list, item, fields, signal) {
    const confirms = row => Object.entries(fields).every(([name,value])=>{
      if (name===ESTIMATED) return Boolean(row?.fields) && estimatedValue(row.fields[name])===value;
      const actual = clean(row?.fields?.[name]);
      return name===END_DATE ? actual.slice(0,10)===value.slice(0,10) : actual===value;
    });
    let failure;
    try {
      const version = item.eTag ?? item['@odata.etag'] ?? item.fields['@odata.etag'];
      if (!version || version==='*') throw new Error('Não foi possível verificar a versão do registro.');
      const saved = await repository.updateItem(SITE,list,item.id,fields,{eTag:version,signal});
      if (confirms(saved)) return;
    } catch (error) {
      if (signal?.aborted) throw error;
      failure = error;
    }
    const current = await repository.getItem(SITE,list,item.id,'$expand=fields',{signal});
    if (!confirms(current)) throw failure || new Error('O SharePoint não confirmou a atualização da medição.');
  }

  async function getPartial(list, contractId, measurementId, signal) {
    if (!idPattern.test(measurementId)) throw new Error('Informe uma medição válida.');
    const item = await repository.getItem(SITE,list,measurementId,'$expand=fields',{signal});
    if (numericId(item?.fields?.NUMEROCONTRATO)!==contractId) throw new Error('A medição não pertence a este contrato.');
    return item;
  }

  function assertActivePartial(item) {
    if (!isActiveMeasurement(item.fields.STATUS,item.fields[END_DATE])) throw new Error('A medição foi finalizada ou está inativa. Atualize a seleção.');
  }

  async function findOrCreatePartial(list, contract, orderId, date, signal) {
    const read = async () => (await allItems(list,queryFor(`fields/${ORIGIN_ORDER} eq '${orderId}'`),signal))
      .find(item=>clean(item.fields[ORIGIN_ORDER])===orderId);
    let item = await read();
    if (!item) {
      const fields = {Title:provisionId(orderId) ? `Medição do descritivo provisão ${provisionId(orderId)}` : `Medição do pedido ${orderId}`, [ORIGIN_ORDER]:orderId, NUMEROCONTRATO:String(contract.id),
        [START_DATE]:dateValue(date,'início'), STATUS:'ATIVO', FILIAL:clean(contract.fields.FILIAL)};
      const {supplier,stage} = normalizeContractorRow(contract);
      if (supplier) fields.FORNECEDOR = supplier;
      if (stage) fields.ETAPAOBRA = stage;
      try {
        const saved = await repository.createItem(SITE,list,fields,{signal});
        if (numericId(saved?.id)) item = await repository.getItem(SITE,list,String(saved.id),'$expand=fields',{signal});
      } catch (error) {
        if (signal?.aborted) throw error;
        item = await read();
        if (!item) throw error;
      }
      item ??= await read();
    }
    if (!numericId(item?.id) || numericId(item.fields.NUMEROCONTRATO)!==String(contract.id)
      || clean(item.fields[ORIGIN_ORDER])!==orderId || clean(item.fields[START_DATE]).slice(0,10)!==date) {
      throw new Error('A medição criada para o pedido não pôde ser confirmada.');
    }
    return String(item.id);
  }

  async function assignOrderToPartial(contractId, orderId, {measurementId='', startDate='', signal} = {}) {
    if (provisionId(orderId)) return linkProvision(contractId,orderId,{measurementId,startDate,signal});
    if (Boolean(measurementId)===Boolean(startDate)) throw new Error('Informe uma medição existente ou a data de início da nova medição.');
    if (startDate) dateValue(startDate,'início');
    const [{list,order,contract,launches,association},partials] = await Promise.all([
      readMeasurement(contractId,orderId,signal),resolve('measurements',signal),
    ]);
    if (association.id!==contractId) throw new Error('O pedido não pertence a este contrato.');
    const excluded = excludedLaunches(order);
    const included = launches.filter(row=>!excluded.has(row.id));
    if (included.some(row=>row.contract && row.contract!==contractId)) {
      throw new Error('O pedido contém lançamentos de outro contrato.');
    }
    const link = partialLink(order,included);
    const resumed = startDate && link.id && await getPartial(partials,contractId,link.id,signal);
    if (resumed && clean(resumed.fields[ORIGIN_ORDER])===orderId && clean(resumed.fields[START_DATE]).slice(0,10)===startDate) {
      measurementId = link.id;
      startDate = '';
    }
    if (link.conflict || link.id && link.id!==measurementId || link.pendingStart && startDate!==link.pendingStart) {
      throw new Error('O pedido já tem outro vínculo de medição. Atualize o relatório.');
    }
    await ensureColumns(list,[[PARTIAL,false]],signal);
    let currentOrder = order;
    if (startDate) {
      await ensureColumns(partials,[[ORIGIN_ORDER,false,true]],signal);
      if (!link.pendingStart) {
        await updatePartialFields(list,order,{[PARTIAL]:`NOVA:${startDate}`},signal);
        currentOrder = await repository.getItem(SITE,list,orderId,'$expand=fields',{signal});
      }
      measurementId = await findOrCreatePartial(partials,contract,orderId,startDate,signal);
      if (![measurementId,`NOVA:${startDate}`].includes(clean(currentOrder.fields[PARTIAL]))) {
        throw new Error('O pedido mudou durante a criação da medição. Atualize o relatório.');
      }
    } else {
      const target = await getPartial(partials,contractId,measurementId,signal);
      if (link.id!==measurementId) assertActivePartial(target);
    }
    if (clean(currentOrder.fields[PARTIAL])!==measurementId) {
      await updatePartialFields(list,currentOrder,{[PARTIAL]:measurementId},signal);
    }
    if (included.some(row=>row.partial!==measurementId)) {
      const launchesList = await resolve('launches',signal);
      for (const row of included.filter(row=>row.partial!==measurementId)) {
        const item = await repository.getItem(SITE,launchesList,row.id,'$expand=fields',{signal});
        if (numericId(item?.fields?.AGRUPAR)!==orderId || numericId(item.fields[PARTIAL]) && numericId(item.fields[PARTIAL])!==measurementId) {
          throw new Error('O pedido mudou durante a vinculação. Atualize o relatório para conferir os lançamentos.');
        }
        if (numericId(item.fields[PARTIAL])!==measurementId) {
          await updatePartialFields(launchesList,item,{[PARTIAL]:measurementId},signal);
        }
      }
    }
    return measurementId;
  }

  async function finishPartialMeasurement(contractId, measurementId, endDate, {signal} = {}) {
    const date = dateValue(endDate,'fim');
    const list = await resolve('measurements',signal);
    const item = await getPartial(list,contractId,measurementId,signal);
    if (endDate<clean(item.fields[START_DATE]).slice(0,10)) throw new Error('A data de fim deve ser igual ou posterior à data de início.');
    if (comparable(item.fields.STATUS)!=='ATIVO') {
      if (comparable(item.fields.STATUS)==='INATIVO' && clean(item.fields[END_DATE]).slice(0,10)===endDate) return;
      throw new Error('A medição já foi finalizada. Atualize o relatório.');
    }
    await updatePartialFields(list,item,{STATUS:'INATIVO',[END_DATE]:date},signal);
  }

  async function readPartialMeasurement(contractId, id, signal) {
    const list = await resolve('measurements',signal);
    const item = await getPartial(list,contractId,id,signal);
    return {list,item};
  }

  async function savePartialMeasurementNotes(contractId, id, value, {previousNotes,signal} = {}) {
    const notes = clean(value).replace(/[\r\n]+/g,' ');
    if (notes.length>PARTIAL_NOTES_LIMIT) throw new Error(`Informe uma observação de até ${PARTIAL_NOTES_LIMIT} caracteres.`);
    const {list,item} = await readPartialMeasurement(contractId,id,signal);
    const current = clean(item.fields[NOTES]);
    if (current!==notes) {
      if (current!==clean(previousNotes)) throw new Error('A observação mudou em outra sessão. Confira a versão atual antes de salvar.');
      await updatePartialFields(list,item,{[NOTES]:notes},signal);
    }
    return notes;
  }

  async function savePartialEstimatedValue(contractId, id, value, {previousValue,signal} = {}) {
    if (value!==null && (!Number.isFinite(value) || value<0 || !Number.isSafeInteger(Math.round(value*100))
      || !new Decimal(value).equals(new Decimal(value).toDecimalPlaces(2)))) {
      throw new Error('Informe um valor estimado válido, com até duas casas decimais.');
    }
    const {list} = await readPartialMeasurement(contractId,id,signal);
    await ensureColumns(list,[[ESTIMATED,false,false,true]],signal);
    const item = await getPartial(list,contractId,id,signal);
    const current = estimatedValue(item.fields[ESTIMATED]);
    if (current===value) return value;
    if (current!==(previousValue ?? null)) throw new Error('O valor estimado mudou em outra sessão. Atualize o relatório antes de salvar.');
    await updatePartialFields(list,item,{[ESTIMATED]:value},signal);
    return value;
  }

  const linkOrder = (contractId,orderId,{signal,launchId,legacyLinks,requiredLaunchSupplier,selectedLaunchIds,expectedSelection} = {}) =>
    updateMeasurement(contractId,orderId,{signal,launchId,legacyLinks,requiredLaunchSupplier,selectedLaunchIds,expectedSelection});
  return {loadOrderMeasurements,saveOrderMeasurement,linkOrder,unlinkOrderLaunch,readLinkedOrder,assignOrderToPartial,finishPartialMeasurement,
    readPartialMeasurement,savePartialMeasurementNotes,savePartialEstimatedValue,loadExternalProvisions,linkProvision};
}
