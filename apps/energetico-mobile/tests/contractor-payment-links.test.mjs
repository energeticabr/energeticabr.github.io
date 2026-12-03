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
    DESCRICAOMEDICOES: [sample("50", { NUMEROCONTRATO: "237", STATUS: "ATIVO", IDLANCAMENTO: "15" })],
    LINHASMEDICAO: [sample("80", { NUMEROCONTRATO: "237", IDPGTO: "13", STATUS: "PAGO" })],
  };
  const textColumns = names => names.map(name => ({ name, text: {} }));
  const columns = {
    EMPREITEIRO: textColumns(["FILIAL", "FORNECEDOR", "ETAPAOBRA", "STATUS"]),
    LANCAMENTOS: [
      ...textColumns(["CONTRATO", "VINCULOEMPREITEIROS"]),
      ...["TIPO TRANSAÇÃO", "DATA", "DATA PGTO PREVISTO", "DATA PGTO EFETUADO", "FORNECEDOR",
        "ETAPA", "PRODUTO", "QUANTIDADE", "VALOR UNITÁRIO", "FRETE"].map((displayName, i) => ({ name: `field_${i + 1}`, displayName, text: {} })),
      { name: "Title", displayName: "FILIAL", text: {} },
    ],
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

test("descarta da fila compartilhada preservando o lançamento e os valores financeiros", async () => {
  const { repository, table } = fixture();
  await createContractorReportData({ repository }).discardPayment("237", "9");
  const reopened = createContractorReportData({ repository });
  assert.equal(await reopened.hasPendingPayments(), false);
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
  assert.equal(await data.hasPendingPayments(), false);
  const details = await data.loadDetails("237", { contract });
  assert.deepEqual(details.launches.map(row => row.id), ["9"]);
});

test("cria a medição com a coluna Título oculta", async () => {
  const { repository, table, columns } = fixture();
  columns.LINHASMEDICAO = columns.LINHASMEDICAO.filter(column => column.name !== "TITLE");
  const data = createContractorReportData({ repository });
  await data.createPaymentLines("237", "9", [{ activity: "Fôrmas", amount: "100,25" }]);
  assert.equal(table.LINHASMEDICAO.at(-1).fields.ATIVIDADEEXECUTADA, "Fôrmas");
  assert.equal(await data.hasPendingPayments(), false);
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
