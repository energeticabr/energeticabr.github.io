import Decimal from 'decimal.js';
import { normalizeLaunchRow, normalizeOrderMeasurement } from './contractor-report-model.js';

const SITE = 'personal';
const CONTRACT = 'CONTRATOGLOBALMEDICAO';
const DESCRIPTION = 'DETALHAMENTOMEDICAO';
export const MEASUREMENT_DESCRIPTION_LIMIT = 10000;
const idPattern = /^[1-9]\d{0,14}$/;
const clean = value => String(value ?? '').trim();
const comparable = value => clean(value).normalize('NFC').toLocaleUpperCase('pt-BR');
const numericId = value => idPattern.test(clean(value)) ? clean(value) : '';
const newestFirst = (left,right) => Number(right.id)-Number(left.id);

function queryFor(fields, filter) {
  const query = new URLSearchParams({$select:'id', $expand:`fields($select=${fields.join(',')})`, $top:'100'});
  if (filter) query.set('$filter', filter);
  return query.toString();
}

function launchColumns(columns, label) {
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
  const ids = [...new Set(launches.map(row=>row.contract).filter(Boolean))];
  const conflict = ids.length > 1 || Boolean(explicit && ids.some(id=>id!==explicit));
  return { id:conflict ? '' : numericId(explicit || ids[0]), conflict, ids };
}

function validColumn(column) {
  return Boolean(column?.text && !column.readOnly && !column.required);
}

export function createContractorOrderMeasurements({ repository, graph, resolve, allItems }) {
  async function readItems(list, fields, signal, filter) {
    try {
      return await allItems(list,queryFor(fields,filter),signal);
    } catch (error) {
      if (signal?.aborted || Number(error?.status ?? error?.statusCode) !== 400) throw error;
      // Some list schemas reject a field projection or a filter against a non-indexed column.
      return allItems(list,new URLSearchParams({$expand:'fields',$top:'100'}).toString(),signal);
    }
  }

  async function readLaunches(signal, orderId) {
    const list = await resolve('launches', signal);
    const columns = await repository.getColumns(SITE, list, {signal});
    const contract = launchColumns(columns,'CONTRATO');
    const group = launchColumns(columns,'AGRUPAR');
    const fields = orderId ? [contract.name,group.name] : [...new Set([
      contract.name, group.name,
      ...columns.filter(column => /^(field_(2|5|8|9|10|19)|DATA|FORNECEDOR|QUANTIDADE|VALORUNITARIO|FRETE|CONCLUIDO)$/i.test(column.name))
        .map(column => column.name),
    ])];
    const filter = orderId && `fields/${group.name} eq ${group.number ? orderId : `'${orderId}'`}`;
    const items = await readItems(list,fields,signal,filter);
    return items.map(item => ({
      ...(orderId ? {id:String(item.id)} : normalizeLaunchRow(item,columns)),
      contract: numericId(item.fields[contract.name]),
      orderId: numericId(item.fields[group.name]),
    })).filter(row => !orderId || row.orderId === orderId);
  }

  async function readOrders(signal) {
    const list = await resolve('orders',signal);
    const columns = await repository.getColumns(SITE,list,{signal});
    const fields = ['FORNECEDOR','FILIAL','VALORTOTAL','DATAPEDIDO','STATUS'];
    for (const name of [CONTRACT,DESCRIPTION]) {
      if (columns.some(column=>column.name===name)) fields.push(name);
    }
    return readItems(list,fields,signal);
  }

  async function loadOrderMeasurements(contracts, {signal} = {}) {
    const result = Object.fromEntries(contracts.map(({id}) => [id,{orders:[],unresolvedLaunchIds:[]}]));
    if (!contracts.length) return result;
    const [orders, launches] = await Promise.all([readOrders(signal),readLaunches(signal)]);
    const byOrder = new Map(orders.map(order => [String(order.id),{order, launches:[]}]));
    for (const row of launches) {
      if (byOrder.has(row.orderId)) byOrder.get(row.orderId).launches.push(row);
      else result[row.contract]?.unresolvedLaunchIds.push(row.id);
    }
    for (const {order,launches} of byOrder.values()) {
      const association = orderAssociation(order,launches);
      if (!association.id) {
        for (const row of launches) result[row.contract]?.unresolvedLaunchIds.push(row.id);
        // An explicit link can conflict even when none of the launch rows name that contract.
        const explicit = numericId(order.fields[CONTRACT]);
        if (explicit && association.conflict) {
          const summary = result[explicit];
          for (const row of launches) summary?.unresolvedLaunchIds.push(row.id);
        }
        continue;
      }
      const summary = result[association.id];
      if (!summary) continue;
      const measurement = normalizeOrderMeasurement(order);
      summary.orders.push({...measurement, description:clean(order.fields[DESCRIPTION]), launches:launches.sort(newestFirst)});
    }
    for (const summary of Object.values(result)) {
      summary.orders.sort(newestFirst);
      summary.unresolvedLaunchIds = [...new Set(summary.unresolvedLaunchIds)].sort((left,right)=>Number(right)-Number(left));
      summary.pendingCount = summary.orders.filter(order=>!order.description).length;
      summary.totalMeasurements = summary.orders.some(order=>order.total===null) ? null
        : summary.orders.reduce((sum,order)=>sum.plus(order.total),new Decimal(0)).toNumber();
    }
    return result;
  }

  async function ensureColumns(list, signal) {
    let columns = await repository.getColumns(SITE,list,{signal});
    for (const [name,allowMultipleLines] of [[CONTRACT,false],[DESCRIPTION,true]]) {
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

  async function updateMeasurement(contractId, orderId, description, previousDescription, signal) {
    if (![contractId,orderId].every(id=>idPattern.test(id))) throw new Error('Informe um número de pedido válido.');
    const [list,contracts] = await Promise.all([resolve('orders',signal),resolve('contractors',signal)]);
    const [order,contract,launches] = await Promise.all([
      repository.getItem(SITE,list,orderId,'$expand=fields',{signal}),
      repository.getItem(SITE,contracts,contractId,'$expand=fields',{signal}),
      readLaunches(signal,orderId),
    ]);
    if (!order?.fields || !contract?.fields) throw new Error('Pedido ou contrato não encontrado.');
    const association = orderAssociation(order,launches);
    if (association.conflict || (association.id && association.id !== contractId)) {
      throw new Error('O pedido não pertence exclusivamente a este contrato.');
    }
    if (description !== undefined && association.id !== contractId) {
      throw new Error('O pedido não pertence a este contrato.');
    }
    if (!association.id) {
      const matches = ['FORNECEDOR','FILIAL'].every(name =>
        comparable(order.fields[name]) && comparable(order.fields[name]) === comparable(contract.fields[name]));
      if (!matches) throw new Error('O fornecedor e a filial do pedido devem corresponder ao contrato.');
    }
    if (previousDescription !== undefined && clean(order.fields[DESCRIPTION]) !== clean(previousDescription)) {
      throw new Error('O detalhamento foi alterado em outra sessão. Atualize o relatório antes de editar.');
    }
    const etag = order.eTag ?? order['@odata.etag'] ?? order.fields['@odata.etag'];
    if (!etag || etag === '*') throw new Error('Não foi possível verificar a versão do pedido.');
    await ensureColumns(list,signal);
    const fields = {[CONTRACT]:contractId};
    if (description !== undefined) fields[DESCRIPTION] = description;
    const saved = await repository.updateItem(SITE,list,orderId,fields,{eTag:etag,signal});
    if (Object.entries(fields).some(([name,value])=>clean(saved?.fields?.[name])!==value)) {
      throw new Error('O SharePoint não confirmou a atualização do pedido.');
    }
  }

  async function saveOrderMeasurement(contractId, orderId, value, {signal, previousDescription} = {}) {
    const description = clean(value);
    if (!description || description.length > MEASUREMENT_DESCRIPTION_LIMIT) {
      throw new Error('Informe o detalhamento da medição em até 10.000 caracteres.');
    }
    await updateMeasurement(contractId,orderId,description,previousDescription,signal);
  }

  const linkOrder = (contractId,orderId,{signal} = {}) => updateMeasurement(contractId,orderId,undefined,undefined,signal);
  return {loadOrderMeasurements,saveOrderMeasurement,linkOrder};
}
