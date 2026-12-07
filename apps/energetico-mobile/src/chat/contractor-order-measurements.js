import Decimal from 'decimal.js';
import { contractorPaymentContext, DIRECT_CONTRACT_LINK, DISCARDED_CONTRACTOR_PAYMENT, hasLegacyContractorPaymentReservation, normalizeContractorRow, normalizeOrderMeasurement } from './contractor-report-model.js';

const SITE = 'personal';
const CONTRACT = 'CONTRATOGLOBALMEDICAO';
const DESCRIPTION = 'DETALHAMENTOMEDICAO';
const EXCLUDED_LAUNCHES = 'LANCAMENTOSFORAMEDICAO';
export const MEASUREMENT_DESCRIPTION_LIMIT = 10000;
const idPattern = /^[1-9]\d{0,14}$/;
const clean = value => String(value ?? '').trim();
const comparable = value => clean(value).normalize('NFC').toLocaleUpperCase('pt-BR');
const numericId = value => idPattern.test(clean(value)) ? clean(value) : '';
const newestFirst = (left,right) => Number(right.id)-Number(left.id);
const excludedLaunches = order => new Set(clean(order.fields[EXCLUDED_LAUNCHES]).split(',').map(numericId).filter(Boolean));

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

export function createContractorOrderMeasurements({ repository, graph, resolve, allItems, readLegacyLinks }) {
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
    const [orders, contractLaunches] = await Promise.all([
      readOrders(signal),source.then(read=>readLinked(contractIds,id=>read('contract',id))),
    ]);
    const byOrder = new Map(orders.map(order => [String(order.id),{order, launches:[]}]));
    const orderIds = new Set(orders.filter(order=>contractIds.has(numericId(order.fields[CONTRACT]))).map(order=>String(order.id)));
    for (const row of contractLaunches) {
      result[row.contract]?.launches.push(row);
      if (byOrder.has(row.orderId)) orderIds.add(row.orderId);
      else result[row.contract]?.unresolvedLaunchIds.push(row.id);
    }
    const read = await source;
    for (const row of await readLinked(orderIds,id=>read('order',id))) {
      byOrder.get(row.orderId).launches.push(row);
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
      const total = included.some(row=>row.total===null) ? null
        : included.reduce((sum,row)=>sum.plus(new Decimal(row.total).toDecimalPlaces(2)),new Decimal(0)).toNumber();
      summary.orders.push({...measurement, total, description:clean(order.fields[DESCRIPTION]), launches:included.sort(newestFirst),
        ...(excludedLaunchIds.length ? {excludedLaunchIds} : {})});
    }
    for (const summary of Object.values(result)) {
      const excluded = new Set(summary.orders.flatMap(order=>order.excludedLaunchIds ?? []));
      if (excluded.size) summary.launches = summary.launches.filter(row=>!excluded.has(row.id));
      summary.orders.sort(newestFirst);
      summary.unresolvedLaunchIds = [...new Set(summary.unresolvedLaunchIds)].sort((left,right)=>Number(right)-Number(left));
      summary.pendingCount = summary.orders.filter(order=>!order.description && (order.launches.length || !order.excludedLaunchIds?.length)).length;
      summary.totalMeasurements = summary.orders.some(order=>order.total===null) ? null
        : summary.orders.reduce((sum,order)=>sum.plus(order.total),new Decimal(0)).toNumber();
    }
    return result;
  }

  async function ensureColumns(list, fields, signal) {
    let columns = await repository.getColumns(SITE,list,{signal});
    for (const [name,allowMultipleLines] of fields) {
      const readColumn = () => columns.find(column=>column.name===name);
      if (validColumn(readColumn())) continue;
      if (readColumn() || !graph) throw new Error(`A coluna ${name} está indisponível para edição no SharePoint.`);
      const {personal} = await repository.resolveSites();
      let failure;
      try {
        await graph.request(`/sites/${personal.id}/lists/${encodeURIComponent(list)}/columns`, {
          method:'POST', scopes:['Sites.Manage.All'], signal,
          body:{name,displayName:name,required:false,text:{allowMultipleLines}},
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        failure = error;
      }
      repository.clearCache();
      columns = await repository.getColumns(SITE,list,{signal});
      if (!validColumn(readColumn())) throw failure || new Error(`O SharePoint não confirmou a coluna ${name}.`);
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

  async function updateMeasurement(contractId, orderId, {description,previousDescription,launchId,legacyLinks,signal,requiredLaunchSupplier}) {
    const linking = description === undefined;
    const {list,order,contract,launches,association,contractColumns} = await readMeasurement(contractId,orderId,signal,{
      linking,includeContractColumns:requiredLaunchSupplier !== undefined,
    });
    const branch = comparable(contract.fields.FILIAL);
    if (launchId && (!branch || !launches.some(row=>row.id===launchId && comparable(row.branch)===branch))) {
      throw new Error('O lançamento mudou de pedido ou filial. Atualize o relatório.');
    }
    if (!linking && association.id !== contractId) throw new Error('O pedido não pertence a este contrato.');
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
        const included = launches.filter(row=>!excluded.has(row.id) || row.id===launchId);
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
      if (clean(order.fields[CONTRACT]) === contractId) return;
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
    await ensureColumns(list,[[CONTRACT,false],[DESCRIPTION,true]],signal);
    const fields = {[CONTRACT]:contractId};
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

  const linkOrder = (contractId,orderId,{signal,launchId,legacyLinks,requiredLaunchSupplier} = {}) =>
    updateMeasurement(contractId,orderId,{signal,launchId,legacyLinks,requiredLaunchSupplier});
  return {loadOrderMeasurements,saveOrderMeasurement,linkOrder,unlinkOrderLaunch,readLinkedOrder};
}
