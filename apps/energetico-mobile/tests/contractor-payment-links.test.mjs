import test from "node:test";
import assert from "node:assert/strict";
import { createContractorReportData } from "../src/chat/contractor-report-data.js";

const contract = { id: "237", branch: "004 - XAVANTE", supplier: "ISRAEL", stage: "ESTRUTURA", status: "ATIVO" };
const sample = (id, listFields) => ({ id, eTag: `"${id},1"`, fields: listFields });
const payment = (id, fields = {}) => sample(id, {
  Title: "004 - XAVANTE", field_1: "CUSTO", field_2: "2026-11-01T03:00:00Z",
  field_4: "2026-11-03T03:00:00Z", field_5: "ISRAEL", field_7: "FORMA", field_8: 1, field_9: 100,
  field_10: 0, CONTRATO: "", ...fields,
});

function fixture() {
  const table = {
    EMPREITEIRO: [sample("237", { FILIAL: contract.branch, FORNECEDOR: contract.supplier, ETAPAOBRA: contract.stage, STATUS: "ATIVO" })],
    LANCAMENTOS: [
      payment("9", { field_9: 100.25 }), payment("10", { field_4: "" }),
      payment("11", { Title: "005 - OUTRA FILIAL" }), payment("12", { CONTRATO: "500" }),
      payment("13"), payment("14", { VINCULOEMPREITEIROS: "DESCARTADO" }),
      payment("15"), payment("16", { field_1: "RECEITA" }),
    ],
    NOTASPENDENTES: [],
    DESCRICAOMEDICOES: [sample("50", { NUMEROCONTRATO: "237", STATUS: "ATIVO", IDLANCAMENTO: "15" })],
    LINHASMEDICAO: [sample("80", { NUMEROCONTRATO: "237", IDPGTO: "13", STATUS: "PAGO" })],
  };
  const textColumns = names => names.map(name => ({ name, text: {} }));
  const columns = {
    EMPREITEIRO: textColumns(["FILIAL", "FORNECEDOR", "ETAPAOBRA", "STATUS"]),
    LANCAMENTOS: [
      ...textColumns(["CONTRATO", "AGRUPAR", "VINCULOEMPREITEIROS"]),
      ...["TIPO TRANSAÇÃO", "DATA", "DATA PGTO PREVISTO", "DATA PGTO EFETUADO", "FORNECEDOR",
        "ETAPA", "PRODUTO", "QUANTIDADE", "VALOR UNITÁRIO", "FRETE"].map((displayName, i) => ({ name: `field_${i + 1}`, displayName, text: {} })),
      { name: "Title", displayName: "FILIAL", text: {} },
    ],
    NOTASPENDENTES: textColumns(['CONTRATOGLOBALMEDICAO','DETALHAMENTOMEDICAO','LANCAMENTOSFORAMEDICAO']),
    DESCRICAOMEDICOES: textColumns(["NUMEROCONTRATO", "STATUS", "IDLANCAMENTO"]),
    LINHASMEDICAO: [...textColumns(["NUMEROCONTRATO", "IDPGTO", "STATUS", "TITLE", "FORNECEDOR",
      "FILIAL", "IMOVEL", "ETAPA", "ATIVIDADEEXECUTADA", "TIPOMEDICAO", "TIPO", "QTD",
      "VALORUNITARIO", "VALORTOTAL", "DATAPGTO", "IDMEDICAO"]),
      { name: "DATAMEDICAO", dateTime: {} },
      { name: "VINCULOEMPREITEIROSORIGEM", text: {}, enforceUniqueValues: true, indexed: true },
    ],
  };
  const repository = {
    async resolveList(_site, names) { return { status: "resolved", id: names[0] }; },
    async getColumns(_site, list) { return columns[list]; },
    async getItemsPage(_site, list) { return { items: table[list], hasMore: false, nextLink: "" }; },
    async getItem(_site, list, id) { return table[list].find(row => row.id === id); },
    async updateItem(_site, list, id, fields, { eTag }) {
      const row = table[list].find(row => row.id === id);
      assert.equal(eTag, row.eTag);
      row.fields = { ...row.fields, ...fields };
      row.eTag = `"${id},${Number(eTag.split(",")[1].slice(0, -1)) + 1}"`;
      return row;
    },
    async createItem(_site, list, fields) {
      const row = sample(String(table[list].length + 100), fields);
      table[list].push(row);
      return row;
    },
  };
  return { repository, table, columns };
}

test("reconhece apenas pagamentos do empreiteiro na mesma filial sem vínculos ou descarte prévios", async () => {
  const { repository } = fixture();
  const data = createContractorReportData({ repository });
  const details = await data.loadDetails("237", { contract });
  assert.deepEqual(details.pendingPayments.map(row => [row.id, row.total]), [["9", 100.25]]);
  assert.equal(await data.hasPendingPayments(), true);
});

test("reúne todos os fornecedores ativos sem duplicar lançamentos e mantém a filial na vinculação", async () => {
  const {repository,table}=fixture();
  table.EMPREITEIRO.push(
    sample("238",{...table.EMPREITEIRO[0].fields}),
    sample("239",{...table.EMPREITEIRO[0].fields,FORNECEDOR:"SEGUNDO"}),
    sample("240",{...table.EMPREITEIRO[0].fields,FORNECEDOR:"INATIVO",STATUS:"INATIVO"}),
  );
  table.LANCAMENTOS.push(payment("17",{field_5:"SEGUNDO"}),payment("18",{field_5:"INATIVO"}));
  const data=createContractorReportData({repository});
  const rows=await data.loadPendingPayments();
  assert.deepEqual(rows.map(row=>[row.id,row.contractIds,row.discardContractId]),[
    ["17",["239"],"239"],["11",[],"237"],["9",["237","238"],"237"],
  ]);
  assert.deepEqual((await data.loadDetails("237",{contract})).pendingPayments.map(row=>row.id),["9"]);
  await assert.rejects(data.discardPayment("237","11"));
  await data.discardPayment("237","11",{supplierScope:true});
  assert.deepEqual((await data.loadPendingPayments()).map(row=>row.id),["17","9"]);
});

test("descarta da fila compartilhada preservando o lançamento e os valores financeiros", async () => {
  const { repository, table } = fixture();
  await createContractorReportData({ repository }).discardPayment("237", "9");
  const reopened = createContractorReportData({ repository });
  assert.deepEqual((await reopened.loadPendingPayments()).map(row=>row.id), ["11"]);
  assert.equal(table.LANCAMENTOS[0].fields.field_9, 100.25);
});

test("cria linhas pagas que conservam o total e retoma sem duplicar quando uma linha falha", async () => {
  const { repository, table } = fixture();
  const data = createContractorReportData({ repository });
  const baseCreate = repository.createItem;
  let failed = false;
  repository.createItem = async (site, list, fields) => {
    if (fields.VALORUNITARIO === "60,25" && !failed) {
      failed = true;
      throw new Error("Falha transitória");
    }
    return baseCreate(site, list, fields);
  };
  await assert.rejects(data.createPaymentLines("237", "9", [
    { activity: "Fôrmas", amount: "40,00" },
    { activity: "Escoramento", amount: "60,25" },
  ]), /transitória/);
  assert.equal(await data.hasPendingPayments(), true);
  await data.createPaymentLines("237", "9");
  const lines = table.LINHASMEDICAO.filter(row => row.fields.IDPGTO === "9");
  assert.deepEqual(lines.map(row => [row.fields.ATIVIDADEEXECUTADA, row.fields.VALORUNITARIO, row.fields.STATUS]), [
    ["Fôrmas", "40,00", "PAGO"], ["Escoramento", "60,25", "PAGO"],
  ]);
  assert.deepEqual((await data.loadPendingPayments()).map(row=>row.id), ["11"]);
  const details = await data.loadDetails("237", { contract });
  assert.deepEqual(details.launches.map(row => row.id), ["9"]);
});

test("retoma a gravação legada parcial de um lançamento agrupado e impede vincular o pedido durante a recuperação", async () => {
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(sample('101',{FORNECEDOR:contract.supplier,FILIAL:contract.branch}));
  table.LANCAMENTOS.find(row=>row.id==='10').fields.AGRUPAR='101';
  const create=repository.createItem;
  repository.createItem=async (site,list,fields)=>{
    if (fields.VALORUNITARIO==='60,25') throw new Error('Falha transitória');
    return create(site,list,fields);
  };
  const data=createContractorReportData({repository});
  await assert.rejects(data.createPaymentLines('237','9',[
    {activity:'Fôrmas',amount:'40,00'},{activity:'Escoramento',amount:'60,25'},
  ]),/transitória/);
  table.LANCAMENTOS.find(row=>row.id==='9').fields.AGRUPAR='101';
  const {pending}=await data.loadPendingPayments({includeLaunches:true});
  assert.equal(pending.find(row=>row.id==='9')?.inProgress,true);
  assert.equal(pending.find(row=>row.id==='10')?.contractIds.length ?? 0,0);
  await assert.rejects(data.linkOrder('237','101'),/processamento/);
  repository.createItem=create;
  await data.createPaymentLines('237','9');
  assert.equal(table.LINHASMEDICAO.filter(row=>row.fields.IDPGTO==='9').length,2);
});

test("um lançamento agrupado sem reserva só pode iniciar a vinculação pelo pedido", async () => {
  const {repository,table}=fixture();
  const source=table.LANCAMENTOS.find(row=>row.id==='9');
  source.fields.AGRUPAR='101';
  table.NOTASPENDENTES.push(sample('101',{FORNECEDOR:contract.supplier,FILIAL:contract.branch}));
  const data=createContractorReportData({repository});
  const results=await Promise.allSettled([
    data.createPaymentLines('237','9',[{activity:'Fôrmas',amount:'100,25'}]),
    data.linkOrder('237','101'),
  ]);
  assert.equal(results[0].status,'rejected');
  assert.match(results[0].reason.message,/vincule o pedido 101/i);
  assert.equal(results[1].status,'fulfilled');
  assert.equal(source.fields.VINCULOEMPREITEIROS,undefined);
  assert.equal(table.LINHASMEDICAO.length,1);
  assert.equal(table.NOTASPENDENTES[0].fields.CONTRATOGLOBALMEDICAO,'237');
});

test("impede criar linhas de pagamento para lançamento cujo pedido já foi vinculado", async () => {
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(sample('101',{FORNECEDOR:contract.supplier,FILIAL:contract.branch,CONTRATOGLOBALMEDICAO:'237'}));
  table.LANCAMENTOS.find(row=>row.id==='9').fields.AGRUPAR='101';
  const data=createContractorReportData({repository});
  await assert.rejects(data.createPaymentLines('237','9',[{activity:'Fôrmas',amount:'100,25'}]),/já está vinculado/);
  assert.equal(table.LINHASMEDICAO.length,1);
});

test("cria a medição com a coluna Título oculta", async () => {
  const { repository, table, columns } = fixture();
  columns.LINHASMEDICAO = columns.LINHASMEDICAO.filter(column => column.name !== "TITLE");
  const data = createContractorReportData({ repository });
  await data.createPaymentLines("237", "9", [{ activity: "Fôrmas", amount: "100,25" }]);
  assert.equal(table.LINHASMEDICAO.at(-1).fields.ATIVIDADEEXECUTADA, "Fôrmas");
  assert.deepEqual((await data.loadPendingPayments()).map(row=>row.id), ["11"]);
});

test("preserva a pendência intacta quando falta uma coluna obrigatória da medição", async () => {
  const { repository, table, columns } = fixture();
  columns.LINHASMEDICAO = columns.LINHASMEDICAO.filter(column => column.name !== "VALORUNITARIO");
  const data = createContractorReportData({ repository });
  await assert.rejects(data.createPaymentLines("237", "9", [
    { activity: "Fôrmas", amount: "100,25" },
  ]), /VALORUNITARIO/);
  assert.equal(table.LANCAMENTOS[0].fields.VINCULOEMPREITEIROS, undefined);
  assert.equal(table.LINHASMEDICAO.length, 1);
});

test("vincula o pedido pelo lançamento sem pagamento efetuado e preserva os dados financeiros", async () => {
  const { repository, table } = fixture();
  table.LANCAMENTOS.find(row=>row.id==='10').fields.AGRUPAR='101';
  table.NOTASPENDENTES.push(sample('101',{FORNECEDOR:contract.supplier,FILIAL:contract.branch}));
  const data = createContractorReportData({ repository });
  const {pending,linkedByContract} = await data.loadPendingPayments({ includeLaunches: true });
  assert.deepEqual(pending.map(row=>row.id), ["16", "11", "9", "10"]);
  assert.deepEqual(pending.find(row=>row.id==="11").contractIds, []);
  assert.deepEqual(linkedByContract["237"].map(row=>row.id),["13","15"]);
  const launch = table.LANCAMENTOS.find(row=>row.id==="10");
  const previous = {...launch.fields};
  await assert.rejects(data.linkLaunch("237", "10",{expected:{...pending.at(-1),total:10}}),/lançamento mudou/);
  assert.deepEqual(launch.fields,previous);
  await data.linkLaunch("237", "10");
  await data.linkLaunch("237", "10");
  assert.deepEqual(launch.fields, previous);
  assert.equal(table.NOTASPENDENTES[0].fields.CONTRATOGLOBALMEDICAO,'237');
  assert.equal(table.LINHASMEDICAO.length,1);
  assert.deepEqual((await data.loadPendingPayments({ includeLaunches:true })).pending.map(row=>row.id), ["16", "11", "9"]);
  await assert.rejects(data.linkLaunch("237", "11"), /filial/i);
  await assert.rejects(data.linkLaunch("237", "13"), /disponível/i);
});

test("oferece pedidos externos livres, inclusive de outro fornecedor e sem lançamentos", async () => {
  const {repository,table}=fixture();
  const base={FORNECEDOR:'FORNECEDOR EXTERNO',FILIAL:contract.branch,DATAPEDIDO:'2026-12-04',VALORTOTAL:'1.250,00'};
  table.NOTASPENDENTES.push({...sample('101',{...base,FORMAPGTO:'SICOOB',NOTAFISCAL:'NF 123',OBS:'Locação'}),lastModifiedBy:{user:{displayName:'Maria Silva'}}},sample('102',{...base,CONTRATOGLOBALMEDICAO:'238'}),
    sample('103',{...base}),sample('104',{...base}),sample('105',{...base,DATAPEDIDO:'2026-12-03'}));
  table.LANCAMENTOS.find(row=>row.id==='13').fields.AGRUPAR='103';
  table.LANCAMENTOS.find(row=>row.id==='12').fields.AGRUPAR='104';
  table.LANCAMENTOS.find(row=>row.id==='9').fields.AGRUPAR='105';
  const data=createContractorReportData({repository});
  const {externalOrders}=await data.loadPendingPayments({includeLaunches:true});
  assert.deepEqual(externalOrders.map(row=>[row.id,row.supplier,row.total]),[
    ['101','FORNECEDOR EXTERNO',1250],['105','FORNECEDOR EXTERNO',1250],
  ]);
  assert.equal(externalOrders[0].fields.FORMAPGTO,'SICOOB');
  assert.equal(externalOrders[0].fields.NOTAFISCAL,'NF 123');
  assert.equal(externalOrders[0].fields.OBS,'Locação');
  assert.equal(externalOrders[0].fields['Modificado por'],'Maria Silva');
  await data.linkOrder('237','101');
  assert.deepEqual((await data.loadPendingPayments({includeLaunches:true})).externalOrders.map(row=>row.id),['105']);
});

test("oferece contratos ativos da filial e vincula mesmo com fornecedores diferentes", async () => {
  const {repository,table}=fixture();
  const fields=table.EMPREITEIRO[0].fields;
  table.EMPREITEIRO.push(sample('238',{...fields,FORNECEDOR:'SEGUNDO'}),
    sample('239',{...fields,FILIAL:'OUTRA OBRA'}),
    sample('240',{...fields,STATUS:'INATIVO'}));
  table.NOTASPENDENTES.push(sample('101',{FORNECEDOR:'LOJA',FILIAL:contract.branch}),
    sample('102',{FORNECEDOR:'LOJA',FILIAL:'OUTRA OBRA'}));
  table.LANCAMENTOS.push(payment('22',{AGRUPAR:'101',field_5:'TERCEIRO'}),
    payment('23',{AGRUPAR:'101',field_5:'QUARTO'}),
    payment('24',{AGRUPAR:'102',field_5:'TERCEIRO'}));
  const data=createContractorReportData({repository});
  const {pending}=await data.loadPendingPayments({includeLaunches:true});
  assert.deepEqual(pending.find(row=>row.id==='22')?.contractIds,['237','238']);
  assert.equal(pending.find(row=>row.id==='22')?.activeSupplier,false);
  assert.deepEqual(pending.find(row=>row.id==='24')?.contractIds,[]);
  const original=structuredClone(table.LANCAMENTOS);
  await assert.rejects(data.linkLaunch('239','22'),/filial/i);
  await assert.rejects(data.linkLaunch('240','22'),/contrato ativo/i);
  await assert.rejects(data.linkLaunch('237','24'),/filial do pedido/i);
  await assert.rejects(data.createPaymentLines('237','22',[]),/indisponível|não está disponível/i);
  assert.deepEqual(await data.linkLaunch('237','22',{expectedOrderId:'101'}),{orderId:'101'});
  assert.deepEqual((await data.loadDetails('237',{measurementOrders:true})).orders[0].launches.map(row=>row.id),['23','22']);
  assert.equal(table.NOTASPENDENTES[0].fields.FORNECEDOR,'LOJA');
  assert.deepEqual(table.LANCAMENTOS,original);
});

test('o vínculo em lote recusa pedidos com lançamentos de outro fornecedor ou filial',async()=>{
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(...['101','102','103'].map(id=>sample(id,{FILIAL:contract.branch})));
  table.LANCAMENTOS.push(payment('22',{AGRUPAR:'101'}),
    payment('23',{AGRUPAR:'101',field_5:'OUTRO FORNECEDOR'}),
    payment('24',{AGRUPAR:'102'}),payment('25',{AGRUPAR:'102',Title:'OUTRA FILIAL'}),
    payment('26',{AGRUPAR:'103',field_5:' israel '}),payment('27',{AGRUPAR:'103'}));
  const data=createContractorReportData({repository});
  const options={sameSupplierOnly:true};
  await assert.rejects(data.linkLaunch('237','22',options),/outro fornecedor/);
  await assert.rejects(data.linkLaunch('237','24',options),/outra filial/);
  assert.deepEqual(table.NOTASPENDENTES.map(row=>row.fields.CONTRATOGLOBALMEDICAO),[undefined,undefined,undefined]);
  assert.deepEqual(await data.linkLaunch('237','26',options),{orderId:'103'});
  assert.equal(table.NOTASPENDENTES[2].fields.CONTRATOGLOBALMEDICAO,'237');
  assert.deepEqual((await data.loadDetails('237',{measurementOrders:true})).orders[0].launches.map(row=>row.id),['27','26']);
});

test('vincula somente os IDs selecionados de um pedido misto e conserva as demais linhas',async()=>{
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(sample('101',{FILIAL:contract.branch}));
  table.LANCAMENTOS.push(payment('22',{AGRUPAR:'101'}),payment('23',{AGRUPAR:'101',field_5:'OUTRO FORNECEDOR'}),
    payment('24',{AGRUPAR:'101'}),payment('25',{AGRUPAR:'101',VINCULOEMPREITEIROS:'DESCARTADO'}));
  const data=createContractorReportData({repository});
  const queue=await data.loadPendingPayments({includeLaunches:true});
  assert.deepEqual(queue.launchesByOrder['101'].map(row=>row.id),['22','23','24','25']);
  assert.ok(queue.launchesByOrder['101'].find(row=>row.id==='25').linkBlocked);
  const original=structuredClone(table.LANCAMENTOS);
  await assert.rejects(data.linkLaunch('237','22',{selectedLaunchIds:['22','99']}),/indisponíveis/);
  await assert.rejects(data.linkLaunch('237','22',{selectedLaunchIds:['22','25']}),/indisponíveis/);
  const expectedSelection=queue.launchesByOrder['101'].filter(row=>['22','23'].includes(row.id));
  await assert.rejects(data.linkLaunch('237','22',{selectedLaunchIds:['22','23'],
    expectedSelection:[expectedSelection[0],{...expectedSelection[1],total:999}]}),/mudaram desde a consulta/);
  const selection={expectedOrderId:'101',selectedLaunchIds:['22','23'],expectedSelection};
  assert.deepEqual(await data.linkLaunch('237','22',selection),{orderId:'101'});
  await data.linkLaunch('237','22',selection);
  const order=table.NOTASPENDENTES[0].fields;
  assert.equal(order.CONTRATOGLOBALMEDICAO,'237');
  assert.equal(order.LANCAMENTOSFORAMEDICAO,'24,25');
  const details=await data.loadDetails('237',{measurementOrders:true});
  assert.deepEqual(details.orders[0].launches.map(row=>row.id),['23','22']);
  assert.deepEqual(details.orders[0].excludedLaunchIds,['24','25']);
  assert.equal(details.totalMeasurements,200);
  assert.deepEqual(table.LANCAMENTOS,original);
  await assert.rejects(data.linkLaunch('237','22',{selectedLaunchIds:['22','24']}),/seleção diferente/);
});

test('o vínculo em lote preserva lançamento descartado que pertence ao mesmo pedido',async()=>{
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(sample('101',{FILIAL:contract.branch}));
  table.LANCAMENTOS.push(payment('22',{AGRUPAR:'101'}),payment('23',{AGRUPAR:'101',VINCULOEMPREITEIROS:'DESCARTADO'}));
  const data=createContractorReportData({repository});
  await assert.rejects(data.linkLaunch('237','22',{sameSupplierOnly:true}),/lançamento descartado/);
  assert.equal(table.NOTASPENDENTES[0].fields.CONTRATOGLOBALMEDICAO,undefined);
});

test('o vínculo em lote revalida o fornecedor do contrato antes de gravar o pedido',async()=>{
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(sample('101',{FILIAL:contract.branch}));
  table.LANCAMENTOS.push(payment('22',{AGRUPAR:'101'}));
  const getItem=repository.getItem;
  let contractorReads=0;
  repository.getItem=async(site,list,id)=>{
    const item=await getItem(site,list,id);
    if (list==='EMPREITEIRO' && ++contractorReads===2) {
      item.fields={...item.fields,FORNECEDOR:'NOVO FORNECEDOR'};
    }
    return item;
  };
  const data=createContractorReportData({repository});
  await assert.rejects(data.linkLaunch('237','22',{sameSupplierOnly:true}),/fornecedor do contrato/);
  assert.equal(table.NOTASPENDENTES[0].fields.CONTRATOGLOBALMEDICAO,undefined);
});

test("abre o pedido inteiro e evita sobrescrever vínculos existentes", async () => {
  const {repository,table}=fixture();
  table.LANCAMENTOS.push(payment("22",{AGRUPAR:"101"}),payment("23",{AGRUPAR:"102"}),
    payment('24',{AGRUPAR:'103'}),payment('25',{AGRUPAR:'103',CONTRATO:'238'}),
    payment('26',{AGRUPAR:'101',field_5:'OUTRO FORNECEDOR'}));
  table.NOTASPENDENTES=[sample('101',{FORNECEDOR:'DIVERSOS',FILIAL:contract.branch}),
    sample('102',{CONTRATOGLOBALMEDICAO:'238'}),sample('103',{})];
  const data=createContractorReportData({repository});
  await assert.rejects(data.linkLaunch('237','23'), /já está vinculado ao contrato 238/);
  await assert.rejects(data.linkLaunch('237','24'), /já está vinculado ao contrato 238/);
  await assert.rejects(data.linkLaunch('237','9'), /sem pedido/);
  await assert.rejects(data.linkLaunch('237','22',{expectedOrderId:'999'}), /mudou/);
  const original=table.LANCAMENTOS.map(row=>({...row.fields}));
  assert.deepEqual(await data.linkLaunch('237','22',{expectedOrderId:'101'}),{orderId:'101'});
  const result=await data.loadDetails('237',{measurementOrders:true});
  assert.deepEqual(result.orders.find(order=>order.id==='101').launches.map(row=>row.id),['26','22']);
  assert.equal(result.totalMeasurements,200);
  assert.deepEqual(table.LANCAMENTOS.map(row=>row.fields),original);
  const queue=await data.loadPendingPayments({includeLaunches:true});
  assert.ok(!queue.pending.some(row=>['22','26'].includes(row.id)));
});

test('um vínculo legado de lançamento irmão impede apropriar o pedido a outro contrato',async()=>{
  const {repository,table}=fixture();
  table.NOTASPENDENTES.push(sample('101',{FORNECEDOR:contract.supplier,FILIAL:contract.branch}));
  table.LANCAMENTOS.push(payment('22',{AGRUPAR:'101'}),payment('26',{AGRUPAR:'101'}));
  table.LINHASMEDICAO.push(sample('181',{NUMEROCONTRATO:'238',IDPGTO:'26'}));
  const data=createContractorReportData({repository});
  const {pending}=await data.loadPendingPayments({includeLaunches:true});
  assert.equal(pending.some(row=>row.id==='22' || row.id==='26'),false);
  await assert.rejects(data.linkLaunch('237','22',{expectedOrderId:'101'}),/vínculo legado.*outro contrato/);
  await assert.rejects(data.linkOrder('237','101'),/vínculo legado.*outro contrato/);
  assert.equal(table.NOTASPENDENTES[0].fields.CONTRATOGLOBALMEDICAO,undefined);
  table.LINHASMEDICAO.at(-1).fields.NUMEROCONTRATO='237';
  await data.linkLaunch('237','22',{expectedOrderId:'101'});
  assert.equal(table.NOTASPENDENTES[0].fields.CONTRATOGLOBALMEDICAO,'237');
});
