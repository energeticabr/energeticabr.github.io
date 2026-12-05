import test from 'node:test';
import assert from 'node:assert/strict';
import { createContractorOrderMeasurements } from '../src/chat/contractor-order-measurements.js';

const contracts = [{id:'237',supplier:'Israel',branch:'Xavante'}, {id:'238',supplier:'Israel',branch:'Xavante'}];
const order = (id, fields = {}) => ({id, eTag:`"${id},1"`, fields:{
  FORNECEDOR:'Israel', FILIAL:'Xavante', VALORTOTAL:'100,00', ...fields,
}});
const launch = (id, contract, group) => ({id, fields:{
  CONTRATO:contract, AGRUPAR:group, field_9:50, field_8:1, field_10:0,
}});
const text = name => ({name,text:{}});
const schema = {
  orders:[text('CONTRATOGLOBALMEDICAO'),text('DETALHAMENTOMEDICAO')],
  launches:[text('CONTRATO'),text('AGRUPAR'), ...['field_8','field_9','field_10'].map(name=>({name,number:{}}))],
};
function makeSource({orders, launches, rejectProjection = false}) {
  const calls = [];
  const service = createContractorOrderMeasurements({
    resolve:async kind => kind,
    allItems:async (list,query) => {
      if (rejectProjection && new URLSearchParams(query).has('$select')) throw Object.assign(new Error('Graph rejected projection'),{status:400});
      if (list === 'orders') return orders;
      const filter = new URLSearchParams(query).get('$filter');
      assert.ok(filter, 'launches must use a scoped query even when projection is rejected');
      const [, field, id] = /^fields\/(CONTRATO|AGRUPAR) eq '(\d+)'$/.exec(filter);
      return launches.filter(item=>item.fields[field]===id);
    },
    repository:{
      async getColumns(_site,list) { return schema[list]; },
      async getItem(_site,list,id) { return (list === 'orders' ? orders : contracts.map(contract=>({
        id:contract.id,fields:{FORNECEDOR:contract.supplier,FILIAL:contract.branch},
      }))).find(item=>item.id===id); },
      async updateItem(_site,list,id,fields,options) {
        calls.push({list,id,fields,eTag:options.eTag});
        const item=orders.find(order=>order.id===id);
        Object.assign(item.fields,fields);
        return item;
      },
    },
  });
  return {service,calls};
}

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
  assert.equal(index['237'].totalMeasurements,200);
  assert.deepEqual(index['238'].orders.map(row=>row.id),['628']);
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
