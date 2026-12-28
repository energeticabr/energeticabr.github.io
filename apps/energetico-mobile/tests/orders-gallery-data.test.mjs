import test from "node:test";
import assert from "node:assert/strict";
import * as galleryData from "../src/chat/orders-gallery-data.js";

const { createOrdersGalleryData, createPendingProvisionAttachmentsData, OrdersGalleryDataError } = galleryData;

test('grouped pending data exposes confirmed child-first cascade, never the legacy provider', async () => {
  const rows = { parents: new Map([['306', { id: '306', eTag: '"parent-1"', fields: { FORNECEDOR: 'COFER' } }]]),
    children: new Map(['91','92','99'].map(id => [id, { id, eTag: `"child-${id}"`, fields: {
      DESCRITIVOPROVISAO: id === '99' ? '999' : '306', FORNECEDOR: 'COFER', PRODUTO: 'CIMENTO', STATUS: 'PAGAMENTO PREVISTO',
    } }])) };
  const writes = [], recycled = new WeakMap();
  const repository = {
    async resolveList(_site, aliases) { return { status: 'resolved', id: aliases.includes('DESCRITIVOPROVISAO') ? 'parents' : 'children' }; },
    async getColumns(_site, list) { return (list === 'parents' ? ['FORNECEDOR'] : ['FORNECEDOR','PRODUTO','STATUS','DESCRITIVOPROVISAO']).map(name => ({ name, displayName: name, text: {} })); },
    async getItemsPage(_site, list) { return { items: [...rows[list].values()].map(row => structuredClone(row)), hasMore: false }; },
    async getItem(_site, list, id) {
      if (!rows[list].has(id)) throw Object.assign(new Error('Missing synthetic item'), { status: 404 });
      return structuredClone(rows[list].get(id));
    },
    async deleteItem(_site, list, id, { eTag }) { assert.equal(eTag, rows[list].get(id).eTag); writes.push([list,id]); rows[list].delete(id); },
    async recycleItem(site, list, id, options) {
      const original = structuredClone(rows[list].get(id)), receipt = Object.freeze({ id });
      await this.deleteItem(site,list,id,options); recycled.set(receipt,{list,id,original}); return receipt;
    },
    async restoreRecycledItem(_site,list,id,receipt) { const original=recycled.get(receipt); assert.equal(original?.id,id); rows[list].set(id,original.original); },
  };
  const grouped = createPendingProvisionAttachmentsData({ sourceKind: 'provision-description', repository });
  const preview = await grouped.previewDeletion('306');
  assert.deepEqual(preview.children.map(row => row.id), ['91','92']);
  assert.deepEqual(writes, []);
  assert.equal((await grouped.deleteDescription(preview, { confirm: true })).deleted, true);
  assert.deepEqual(writes, [['children','91'],['children','92'],['parents','306']]);
  assert.equal(rows.children.has('99'), true);
  const legacy = createPendingProvisionAttachmentsData({ repository });
  assert.equal(legacy.previewDeletion, undefined);
  assert.equal(legacy.deleteDescription, undefined);
});

for (const writeTransport of ['graph','rest']) test(`session invalidated during ${writeTransport} write-token acquisition cannot dispatch any DELETE`, async () => {
  const parents = '11111111-1111-4111-8111-111111111111', children = '22222222-2222-4222-8222-222222222222';
  const writes = []; let valid = true, writeTokens = 0;
  const items = { [parents]: [{ id:'42', eTag:'"parent-1"', fields:{FORNECEDOR:'TESTE'} }],
    [children]: [{ id:'2', eTag:'"child-1"', fields:{DESCRITIVOPROVISAO:'42', FORNECEDOR:'TESTE', PRODUTO:'TESTE', STATUS:'PAGAMENTO PREVISTO'} }] };
  const data = createPendingProvisionAttachmentsData({ sourceKind:'provision-description',
    siteConfig:{personal:{host:'example.sharepoint.com',path:'/sites/test',readTransport:'graph',writeTransport}},
    assertSession:()=>{ if(!valid) throw new Error('Sessão encerrada.'); },
    tokenProvider:async scopes=>{ if(scopes.includes('Sites.ReadWrite.All') || scopes.some(scope=>scope.endsWith('/AllSites.Write'))){writeTokens++;valid=false;} return 'synthetic-token'; },
    fetchImpl:async (raw,options={})=>{
      const url = new URL(raw), path = url.pathname;
      if(options.method === 'DELETE' || options.method === 'POST') { writes.push(path); return new Response(null,{status:204}); }
      if(path.includes('/sites/example.sharepoint.com:')) return Response.json({id:'site'});
      if(path.endsWith('/sites/site/lists')) return Response.json({value:[{id:parents,displayName:'DESCRITIVOPROVISAO',list:{template:'genericList'}},{id:children,displayName:'PROVISÃO PGTOS',list:{template:'genericList'}}]});
      const match = path.match(/\/lists\/([^/]+)\/(columns|items)(?:\/(\d+))?$/);
      if(!match) throw new Error(`Unexpected synthetic path ${path}`);
      if(match[2] === 'columns') return Response.json({value:(match[1] === parents ? ['FORNECEDOR'] : ['DESCRITIVOPROVISAO','FORNECEDOR','PRODUTO','STATUS']).map(name=>({name,displayName:name,text:{}}))});
      if(match[3]) return Response.json(items[match[1]].find(item=>item.id===match[3]));
      return Response.json({value:items[match[1]]});
    },
  });
  const context = await data.previewDeletion('42');
  await assert.rejects(data.deleteDescription(context,{confirm:true}), /sessão|session/i);
  assert.equal(writeTokens,1, 'the real repository reached asynchronous write authorization');
  assert.deepEqual(writes,[], 'no request may be dispatched after its token invalidated the session');
});

test("grouped provisions route attachments and due-date mutations to the description parent list", async () => {
  const calls = [];
  const parent={id:'306',eTag:'parent-etag',fields:{}};
  const child={id:'307',eTag:'child-etag',fields:{DESCRITIVOPROVISAO:'306'}};
  const data = createPendingProvisionAttachmentsData({ sourceKind: "provision-description", repository: {
    async resolveList(site, aliases) { calls.push(["resolve", site, aliases]); return { status: "resolved", id: aliases.includes('DESCRITIVOPROVISAO') ? "parents" : "children" }; },
    async getItemsPage(_site,list) { assert.equal(list,'children');return {items:[structuredClone(child)],hasMore:false}; },
    async listAttachments(...args) { calls.push(["list", ...args]); return [{ name: "parent.pdf", size: 3 }]; },
    async downloadAttachment(...args) { calls.push(["download", ...args]); return new Blob(["pdf"], { type: "application/pdf" }); },
    async uploadAttachment(...args) { calls.push(["upload", ...args]); return {}; },
    async getItem(...args) { calls.push(["item", ...args]); return structuredClone(args[1]==='parents'?parent:child); },
    async getColumns(_site,list) { return list==='parents'?[{ name: "due", displayName: "DATA PREVISTO PGTO",dateTime:{} }]:[{name:'childDue',displayName:'DATA PREVISTO PGTO',dateTime:{}},{name:'DESCRITIVOPROVISAO',text:{}}]; },
    async updateItem(...args) { calls.push(["update", ...args]);const target=args[1]==='parents'?parent:child;Object.assign(target.fields,args[3]);target.eTag+='new';return structuredClone(target); },
  } });
  await data.listAttachments("306");
  await data.downloadAttachment("306", "parent.pdf");
  await data.uploadAttachment("306", new File(["pdf"], "new.pdf", { type: "application/pdf" }));
  await data.updateDueDate("306", "2026-10-12");
  assert.deepEqual(calls.find(([name]) => name === "resolve"), ["resolve", "personal", ["DESCRITIVOPROVISAO"]]);
  for (const name of ["list", "download", "upload", "item", "update"]) {
    assert.deepEqual(calls.find(([kind]) => kind === name).slice(1, 4), ["personal", "parents", "306"]);
  }
  const update = calls.find(([name]) => name === "update");
  assert.deepEqual(Object.keys(update[4]), ["due"]);
  assert.match(update[4].due, /^2026-10-12T/);
  assert.equal(update[5].eTag, "parent-etag");
  assert.equal(child.fields.childDue,parent.fields.due,'the popup pencil must synchronize the linked child');
  assert.equal(data.loadUpcomingPayments, undefined, "The parent provider cannot enrich from child payments");
});

test("consulta os próximos dois vencimentos no SharePoint sem incluir pagamentos efetuados e pagina o resultado", async () => {
  const queries = [];
  const repository = {
    async resolveList() { return { status: "resolved", id: "provisoes" }; },
    async getColumns() { return [{ name: "DATA_x0020_PREVISTO_x0020_PGTO", displayName: "DATA PREVISTO PGTO" }]; },
    async getItemsPage(site, list, query, options) {
      queries.push({ site, list, query, options });
      return options.cursor ? { items: [
        { id: "4", fields: { "DATA PREVISTO PGTO": "2026-10-02", STATUS: "PAGAMENTO PREVISTO", "VALOR TOTAL": "1.200,50", QTD: 2, FRETE: "270,00", FORNECEDOR: { LookupValue: "COFER" }, DESCRICAOPGTO: "CIMENTO", FILIAL: "XAVANTE", IMOVEL: "TODOS" } },
        { id: "5", fields: { "DATA PREVISTO PGTO": "2026-10-03", STATUS: "PAGAMENTO PREVISTO" } },
      ], hasMore: false } : { items: [
        { id: "1", fields: { "DATA PREVISTO PGTO": "2026-10-01T03:00:00Z", STATUS: "PAGAMENTO PREVISTO" } },
        { id: "2", fields: { "DATA PREVISTO PGTO": "2026-10-01", STATUS: "PAGO" } },
        { id: "3", fields: { "DATA PREVISTO PGTO": "2026-10-01", STATUS: "PAGAMENTO PREVISTO", "DATA PGTO EFETUADO": "2026-09-30" } },
        { id: "6", fields: { "DATA PREVISTO PGTO": "2026-10-01", STATUS: "PAGAMENTO PREVISTO", PGTOAGENDADO: "PAGO" } },
      ], hasMore: true, nextLink: "next" };
    },
  };
  const data = createPendingProvisionAttachmentsData({ repository });
  assert.equal(typeof data.loadUpcomingPayments, "function");
  const rows = await data.loadUpcomingPayments({ now: new Date("2026-10-01T01:00:00Z") });
  assert.deepEqual(rows.map(row => row.id), ["1", "4"]);
  assert.deepEqual(rows[1], { id: "4", dueDate: "2026-10-02", total: 2671, supplier: "COFER", product: "CIMENTO", branch: "XAVANTE", property: "TODOS" });
  assert.equal(queries.length, 2);
  assert.match(queries[0].query, /fields\/DATA_x0020_PREVISTO_x0020_PGTO ge '2026-10-01T00:00:00Z'/);
  assert.match(queries[0].query, /lt '2026-10-03T03:00:00Z'/);
  assert.equal(queries[1].options.cursor, "next");
});

test("provisões incluem vencidos e somam o frete uma vez usando os nomes internos do SharePoint", async () => {
  let query;
  const data = createPendingProvisionAttachmentsData({ repository: {
    async resolveList() { return { status: "resolved", id: "provisoes" }; },
    async getColumns() { return [
      { name: "field_1", displayName: "DATA PREVISTO PGTO" },
      { name: "field_2", displayName: "VALOR TOTAL" },
      { name: "field_3", displayName: "QTD" },
      { name: "field_4", displayName: "FRETE" },
      { name: "field_5", displayName: "STATUS" },
      { name: "field_6", displayName: "DATA PGTO EFETUADO" },
    ]; },
    async getItemsPage(_site, _list, value) {
      query = value;
      return { items: [
        { id: "1", fields: { field_1: "2026-09-29", field_2: "120,00", field_3: 10, field_4: 50, field_5: "PAGAMENTO PREVISTO" } },
        { id: "2", fields: { field_1: "2026-09-30", field_2: 0, field_3: 0, field_4: 25, field_5: "PAGAMENTO PREVISTO" } },
        { id: "3", fields: { field_1: "2026-10-01", field_2: "20,15", field_3: "0,5", field_4: null, field_5: "PAGAMENTO PREVISTO" } },
        { id: "4", fields: { field_1: "2026-10-02", field_2: 120, field_3: 10, field_4: "inválido", field_5: "PAGAMENTO PREVISTO" } },
        { id: "5", fields: { field_1: "2026-10-03", field_5: "PAGAMENTO PREVISTO" } },
        { id: "6", fields: { field_1: "2026-09-29", field_5: "PAGO" } },
        { id: "7", fields: { field_1: "2026-09-29", field_5: "PAGAMENTO PREVISTO", field_6: "2026-09-29" } },
      ], hasMore: false };
    },
  } });
  const rows = await data.loadUpcomingPayments({ now: new Date("2026-09-30T15:00:00Z"), includeOverdue: true });
  assert.deepEqual(rows.map(row => [row.id, row.total]), [["1", 1250], ["2", 25], ["3", 10.08], ["4", ""]]);
  assert.doesNotMatch(query, / ge /);
  assert.match(query, /fields\/field_5 eq 'PAGAMENTO PREVISTO'/);
});

test("consulta de vencimentos próximos recusa paginação incompleta e coluna ambígua", async () => {
  const repository = {
    async resolveList() { return { status: "resolved", id: "provisoes" }; },
    async getColumns() { return [{ name: "DATAPREVISTOPGTO", displayName: "DATA PREVISTO PGTO" }]; },
    async getItemsPage() { return { items: [], hasMore: true }; },
  };
  const data = createPendingProvisionAttachmentsData({ repository });
  assert.equal(typeof data.loadUpcomingPayments, "function");
  await assert.rejects(data.loadUpcomingPayments(), /pagina|cursor/i);
  repository.getColumns = async () => [
    { name: "DATA1", displayName: "DATA PREVISTO PGTO" }, { name: "DATA2", displayName: "DATA PREVISTO PGTO" },
  ];
  await assert.rejects(data.loadUpcomingPayments(), /coluna/i);
});

function repositoryHarness(overrides = {}) {
  const calls = [];
  const pages = [
    { items: [
      { id: "319", fields: { FILIAL: "004 - EDIFÍCIO XAVANTE", FORNECEDOR: "IMPERMATEX", FORMAPGTO: "CAIXA", VALORTOTAL: 650, STATUS: "PENDENTE AUDITORIA", "NOTA_x0020_FISCAL": "PENDENTE", Criado: "2026-09-21T16:48:00Z", "Tem anexos": true } },
      { id: "320", fields: { FILIAL: "004 - EDIFÍCIO XAVANTE", FORNECEDOR: "COFER", FORMAPGTO: "ENERGÉTICA - CAIXA", VALORTOTAL: 765.6, STATUS: "PAGO", "NOTA FISCAL": "NF-55", Criado: "2026-09-21T17:12:00Z", DATAPGTOEFETUADO: "2026-09-22T12:00:00Z", OBS: "Pedido liberado", "OBS FISCAL": "Recebida", "Criado por": { DisplayName: "Bernardo Notini" }, "Modificado por": { DisplayName: "Bernardo Notini" }, Modificado: "2026-09-21T17:12:00Z", "Tem anexos": true } },
    ], nextLink: "cursor-2", hasMore: true },
    { items: [{ id: "318", fields: { FILIAL: "001 - CENTRAL", FORNECEDOR: "RAFAEL", STATUS: "PENDENTE AUDITORIA", "Tem anexos": false } }], nextLink: "", hasMore: false },
  ];
  const repository = {
    async resolveList(...args) {
      calls.push(["resolveList", ...args]);
      return { status: "resolved", id: "list-notas" };
    },
    async getItemsPage(...args) {
      calls.push(["getItemsPage", ...args]);
      return pages.shift();
    },
    async listAttachments(...args) {
      calls.push(["listAttachments", ...args]);
      return [
        { name: "pedido.pdf", type: "application/pdf", size: 2048, uploadedAt: "2026-09-21T17:00:00Z" },
        { name: "foto.jpg", type: "image/jpeg", size: 4096 },
      ];
    },
    async downloadAttachment(...args) {
      calls.push(["downloadAttachment", ...args]);
      return new Uint8Array([37, 80, 68, 70, 45]).buffer;
    },
    ...overrides,
  };
  return { repository, calls };
}

test("holerites listam apenas folhas fechadas, da mais recente à mais antiga, e abrem apenas o PDF exato", async () => {
  const row = (id, supplier, date, status = "FECHADO") => ({ id: String(id), fields: {
    CHAVE: `${date}-${supplier}`, IDFORNECEDOR: supplier, FORNECEDOR: supplier === 253 ? "Edgar" : "José Geraldo",
    SEMANA_INICIO: `${date}T00:00:00Z`, SITUACAO: status,
  } });
  const rows = [row(1, 265, "2026-11-02"), row(2, 253, "2026-11-09"),
    row(3, 265, "2026-11-09", "EM PROCESSAMENTO"), row(4, 265, "2026-11-09")];
  const downloaded = [];
  const repo = {
    async resolveList(site, names) { assert.deepEqual([site, names], ["personal", ["HOLERITE"]]); return { status: "resolved", id: "holerite-list" }; },
    async getItemsPage(_site, _list, _query, { cursor }) {
      return cursor ? { items: rows.slice(2) } : { items: rows.slice(0, 2), hasMore: true, nextLink: "next" };
    },
    async getItem(_site, _list, id) { return rows.find(item => item.id === id); },
    async listAttachments(_site, _list, id) {
      return [{ name: "comprovante.pdf" }, ...(id === "1" ? [] : [{ name: "Holerite-2026-11-09-265.pdf" }])];
    },
    async downloadAttachment(site, list, id, name) {
      downloaded.push([site, list, id, name]);
      return new TextEncoder().encode("%PDF-1.7").buffer;
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository: repo });
  const first = await data.loadFilteredPage("HOLERITE", { pageSize: 2 });
  assert.deepEqual(first.rows.map(row => row.id), ["4", "2"]);
  assert.equal(first.count, 3);
  const week = await data.loadFilteredPage("HOLERITE", { filters: { search: "09/11/2026" } });
  assert.deepEqual(week.rows.map(row => row.id), ["4", "2"]);
  const found = await data.loadFilteredPage("HOLERITE", { filters: { search: "jose geraldo" } });
  assert.deepEqual(found.rows.map(row => row.id), ["4", "1"]);
  const pdf = await data.downloadPayslip(found.rows[0]);
  assert.equal(pdf.type, "application/pdf");
  assert.equal(await pdf.text(), "%PDF-1.7");
  assert.deepEqual(downloaded, [["personal", "holerite-list", "4", "Holerite-2026-11-09-265.pdf"]]);
  await assert.rejects(data.downloadPayslip(found.rows[1]), /PDF do holerite/);
  rows[3].fields.SITUACAO = "EM PROCESSAMENTO";
  await assert.rejects(data.downloadPayslip(found.rows[0]), /fechad/i);
  assert.equal(downloaded.length, 1);
});

test("paginação de holerites preserva datas inteiras e o PDF inclui todos do dia em ordem alfabética", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const row = (id, name, date) => ({
    id: String(id),
    fields: { FORNECEDOR: name, DATA_PAGAMENTO: date, SEMANA_INICIO: "2026-11-09",
      IDFORNECEDOR: id, CHAVE: `2026-11-09-${id}`, SITUACAO: "FECHADO" },
  });
  const edgar = row(1, "Edgar", "2026-11-13T00:00:00Z");
  const jose = row(2, "José", "2026-11-13");
  const rafael = row(3, "Rafael", "2026-11-12");
  let broken;
  const repository = {
    async resolveList() { return { status: "resolved", id: "holerites" }; },
    async getItemsPage(_site, _list, _query, { cursor }) {
      return cursor ? { items: [edgar, rafael, jose] } : { items: [jose], hasMore: true, nextLink: "next" };
    },
    async getItem(_site, _list, id) { return [edgar, jose, rafael].find(row => row.id === id); },
    async listAttachments(_site, _list, id) {
      return id === broken ? [] : [{ name: `Holerite-2026-11-09-${id}.pdf` }];
    },
    async downloadAttachment(_site, _list, id) {
      const pdf = await PDFDocument.create();
      pdf.addPage([500 + Number(id), 842]);
      return pdf.save();
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });
  const page = await data.loadFilteredPage("HOLERITE", { groupByDate: true, pageSize: 1 });
  assert.deepEqual(page.dateGroups.map(group => [group.date, group.rows.map(row => row.id)]), [["2026-11-13", ["1", "2"]]]);
  assert.equal(page.hasMore, true);
  const filtered = await data.loadFilteredPage("HOLERITE", { groupByDate: true, filters: { search: "Edgar" } });
  assert.deepEqual(filtered.dateGroups[0].rows.map(row => row.id), ["1"]);
  const manual = row(4, "Avulso", "2026-11-13");
  manual.fields.CHAVE = "manual-2026-11-13-4";
  edgar.fields.DATA_PAGAMENTO = "2026-11-12";
  const getItems = repository.getItemsPage;
  repository.getItemsPage = async (...args) => {
    const result = await getItems(...args);
    if (!result.hasMore) result.items.push(manual);
    return result;
  };
  const weekly = await data.loadFilteredPage("HOLERITE", { groupByDate: true, weeklyFriday: "2026-11-13", refresh: true });
  assert.deepEqual(weekly.dateGroups.map(group => [group.date, group.rows.map(row => row.id)]), [["2026-11-13", ["1", "2", "3"]]]);
  edgar.fields.DATA_PAGAMENTO = "2026-11-13";
  repository.getItemsPage = getItems;
  const result = await data.downloadPayslipsByDate("2026-11-13");
  const pdf = await PDFDocument.load(await result.arrayBuffer());
  assert.deepEqual(pdf.getPages().map(page => page.getWidth()), [501, 502]);
  broken = "2";
  await assert.rejects(data.downloadPayslipsByDate("2026-11-13"), /José/);
});

test('conta apenas os holerites semanais fechados sem via assinada', async () => {
  const row = (id, week, state = 'FECHADO') => ({ id, fields: {
    CHAVE: `${week}-${id}`, IDFORNECEDOR: id, FORNECEDOR: `Colaborador ${id}`,
    SEMANA_INICIO: week, DATA_PAGAMENTO: '2026-12-18', SITUACAO: state,
  } });
  const current = '2026-12-28';
  const rows = [row('1', current), row('2', current), row('3', '2026-12-21'), row('4', current, 'ABERTO')];
  rows[0].eTag = '"signed"';
  rows[2].eTag = '"v1"';
  const signed = new Set(['1']);
  let readFails = false;
  const data = galleryData.createHrPayrollGalleryData({
    now: () => new Date('2026-12-28T15:00:00Z'),
    repository: {
      async resolveList() { return { status: 'resolved', id: 'holerites' }; },
      async getItemsPage() { return { items: rows }; },
      async updateItem(_site, _list, id, patch, options) {
        assert.equal(id, '3');
        assert.equal(options.eTag, '"v1"');
        assert.deepEqual(patch, { DISPENSA_ENVIO_SEMANAL: true });
        Object.assign(rows[2].fields, patch);
      },
      async getItem(_site, _list, id) { return rows.find(row => row.id === id); },
      async listAttachments(_site, _list, id) {
        if (readFails) throw new Error('SharePoint indisponível');
        const { SEMANA_INICIO } = rows.find(item => item.id === id).fields;
        const stem = `Holerite-${SEMANA_INICIO}-${id}`;
        return [{ name: `${stem}.pdf` }, ...(signed.has(id) ? [{ name: `${stem}-assinado-semanal.pdf` }] : [])];
      },
    },
  });
  const weekly = await data.loadFilteredPage('HOLERITE', { groupByDate: true, weeklyFriday: '2027-01-01' });
  assert.deepEqual(weekly.dateGroups.map(group => group.date), ['2027-01-01', '2026-12-25']);
  assert.equal(await data.loadWeeklyPendingCount(), 2);
  signed.add('2');
  assert.equal(await data.loadWeeklyPendingCount(), 1);
  await assert.rejects(data.waiveWeeklyPayslip(weekly.rows.find(row => row.id === '1')), /já possui via assinada/);
  await data.waiveWeeklyPayslip(weekly.rows.find(row => row.id === '3'));
  assert.equal(await data.loadWeeklyPendingCount(), 0);
  const refreshed = await data.loadFilteredPage('HOLERITE', { groupByDate: true, weeklyFriday: '2027-01-01' });
  assert.deepEqual(refreshed.dateGroups.map(group => group.date), ['2027-01-01']);
  signed.delete('1');
  assert.equal(await data.loadWeeklyPendingCount(), 1);
  readFails = true;
  await assert.rejects(data.loadWeeklyPendingCount(), /SharePoint indisponível/);
});

test('holerites semanais ocultam grupos anteriores completos antes dos filtros e mantêm pendências', async () => {
  const row = (id, week, date, name) => ({ id, fields: {
    CHAVE: `${week}-${id}`, IDFORNECEDOR: id, FORNECEDOR: name,
    SEMANA_INICIO: week, DATA_PAGAMENTO: date, SITUACAO: 'FECHADO',
    HOLERITE_REVISAO: JSON.stringify({ digitalDocument: {
      pdf: `Holerite-${week}-${id}-digital-${'a'.repeat(64)}.pdf`,
    } }),
  } });
  const items = [
    row('1', '2026-12-21', '2026-12-25', 'Atual'),
    row('2', '2026-12-14', '2026-12-18', 'Concluído A'),
    row('3', '2026-12-14', '2026-12-18', 'Concluído B'),
    row('4', '2026-12-07', '2026-12-11', 'Assinado'),
    row('5', '2026-12-07', '2026-12-11', 'Pendente'),
    row('6', '2026-11-30', '2026-12-04', 'Não verificado'),
  ];
  const signed = new Set(['1', '2', '3', '4', '6']);
  const unavailable = new Set(['6']);
  const reads = [];
  const data = galleryData.createHrPayrollGalleryData({
    now: () => new Date('2026-12-21T10:00:00Z'),
    repository: {
      async resolveList() { return { status: 'resolved', id: 'holerites' }; },
      async getItemsPage() { return { items }; },
      async getItem(_site, _list, id) { return items.find(item => item.id === id); },
      async listAttachments(_site, _list, id) {
        reads.push(id);
        if (unavailable.has(id)) throw new Error('SharePoint indisponível');
        const week = items.find(item => item.id === id).fields.SEMANA_INICIO;
        return signed.has(id) ? [{ name: `Holerite-${week}-${id}-assinado-semanal.pdf` }] : [];
      },
    },
  });
  const weekly = filters => data.loadFilteredPage('HOLERITE', {
    groupByDate: true, weeklyFriday: '2026-12-25', filters,
  });
  const groups = result => result.dateGroups.map(group => [group.date, group.rows.map(item => item.id)]);
  assert.deepEqual(groups(await weekly()), [
    ['2026-12-25', ['1']], ['2026-12-11', ['4', '5']], ['2026-12-04', ['6']],
  ]);
  assert.equal(reads.includes('1'), false, 'A semana de trabalho continua disponível');
  assert.deepEqual(groups(await weekly({ search: 'Assinado' })), [['2026-12-11', ['4']]]);
  assert.deepEqual(groups(await weekly({ search: 'Concluído A' })), []);
  signed.add('5');
  unavailable.delete('6');
  assert.deepEqual(groups(await weekly()), [['2026-12-25', ['1']]]);
  assert.equal(await data.loadWeeklyPendingCount(), 0);
  signed.delete('3');
  assert.deepEqual(groups(await weekly()), [['2026-12-25', ['1']], ['2026-12-18', ['2', '3']]]);
  assert.equal(await data.loadWeeklyPendingCount(), 1);
  assert.deepEqual(groups(await data.loadFilteredPage('HOLERITE', { groupByDate: true })), [
    ['2026-12-25', ['1']], ['2026-12-18', ['2', '3']], ['2026-12-11', ['4', '5']], ['2026-12-04', ['6']],
  ]);
});

test('holerites semanais sugerem o último valor unitário de salário da semana anterior por ID de fornecedor', async () => {
  const salary = unitValue => [{ rubrica: 'salary', quantity: '2', unitValue }];
  const row = (id, supplier, week, date, unitValue, extra = {}) => ({ id: String(id), fields: {
    CHAVE: `${week}-${supplier}`, IDFORNECEDOR: supplier, FORNECEDOR: 'Mesmo nome',
    SEMANA_INICIO: `${week}T00:00:00Z`, DATA_PAGAMENTO: date, SITUACAO: 'FECHADO',
    RUBRICAS: JSON.stringify(unitValue ? salary(unitValue) : []), ...extra,
  } });
  const prev = '2026-12-28';
  const current = '2027-01-04';
  const digitalPdf = `Holerite-${prev}-20-digital-${'a'.repeat(64)}.pdf`;
  const items = [
    row(30, 20, current, '2027-01-08'),
    row(31, 21, current, '2027-01-08'),
    row(32, 22, current, '2027-01-08'),
    row(33, 21, current, '2027-01-08', '123'),
    row(23, 20, prev, '2026-12-29', '400', { CHAVE: 'manual-2026-12-29-20' }),
    row(22, 20, prev, '2027-01-01', '500', {
      HOLERITE_REVISAO: JSON.stringify({ digitalDocument: { pdf: digitalPdf, lines: salary('650.125') } }),
    }),
    row(21, 20, prev, '2027-01-01', '600', { CHAVE: 'manual-2027-01-01-20' }),
    row(24, 20, prev, '2027-01-01', '700', { SITUACAO: 'EM PROCESSAMENTO' }),
    row(25, 22, prev, '2027-01-01', '800'),
    row(10, 21, '2026-12-21', '2026-12-25', '900'),
  ];
  const repository = {
    async resolveList() { return { status: 'resolved', id: 'holerites' }; },
    async getItemsPage(_site, _list, _query, { cursor }) {
      return cursor ? { items: items.slice(4) } : { items: items.slice(0, 4), hasMore: true, nextLink: 'next' };
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });
  const result = await data.loadFilteredPage('HOLERITE', {
    groupByDate: true, weeklyFriday: '2027-01-08', filters: { DATA_PAGAMENTO: '2027-01-08' },
  });
  assert.deepEqual(result.rows.map(({ id, salaryUnitValueSuggestion }) => [id, salaryUnitValueSuggestion]), [
    ['30', '650.125'], ['31', undefined], ['32', '800'], ['33', undefined],
  ]);
});

test('envio semanal confirma um único PDF por fornecedor inclusive quando duas sessões disputam o envio', async () => {
  const name = 'Holerite-2026-12-14-253.pdf';
  const row = { id: '17', pdfFileName: name };
  const item = { id: row.id, fields: { SITUACAO: 'FECHADO', CHAVE: '2026-12-14-253',
    SEMANA_INICIO: '2026-12-14', IDFORNECEDOR: 253 } };
  const attachments = new Map();
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'holerites' }),
    getItemsPage: async () => ({ items: [item] }),
    getItem: async () => item,
    listAttachments: async () => [...attachments.keys()].map(name => ({ name })),
    downloadAttachment: async (_site, _list, _id, name) => attachments.get(name),
    async uploadAttachment(_site, _list, id, file, name) {
      assert.equal(id, row.id);
      const bytes = await file.arrayBuffer();
      if (attachments.has(name)) throw new Error('Arquivo já existente');
      attachments.set(name, bytes);
      throw new Error('Resposta perdida após gravar');
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });
  const file = body => new File([`%PDF-1.7\n${body}`], 'assinado.pdf', { type: 'application/pdf' });
  const options = { weekly: true };
  const candidates = [file('primeiro'), file('segundo')];
  await assert.rejects(data.uploadSignedPayslips(row, candidates, options), /um documento/);
  const results = await Promise.allSettled(candidates.map(value => data.uploadSignedPayslips(row, [value], options)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /outra via/);
  assert.equal(attachments.size, 1);
  const [signed] = await data.listSignedPayslips(row);
  const stored = await data.downloadSignedPayslip(row, signed);
  const winner = candidates[results.findIndex(result => result.status === 'fulfilled')];
  assert.equal(await stored.text(), await winner.text());
  await data.uploadSignedPayslips(row, [winner], options);
  assert.equal(attachments.size, 1);
});

test('a competência contábil guarda os documentos originais na lista mensal', async () => {
  const stems = ['2026-12-01-253', '2027-01-01-253'];
  const source = stems.map((key, index) => ({ id: String(index + 1), fields: {
    CHAVE: key, FORNECEDOR: 'Ada', IDFORNECEDOR: 253, SEMANA_INICIO: key.slice(0, 10),
    DATA_PAGAMENTO: index === 0 ? '2026-12-30' : '2027-01-30', SITUACAO: 'FECHADO',
  } }));
  const attachmentsByItem = new Map();
  const repository = {
    async resolveList(site, names) {
      assert.deepEqual([site, names], ['personal', ['HOLERITECONTABILIDADE']]);
      return { status: 'resolved', id: 'contabilidade' };
    },
    async getItemsPage(_site, list, query) {
      assert.equal(list, 'contabilidade');
      assert.doesNotMatch(query, /RUBRICAS|HOLERITE_REVISAO|TOTAL/);
      return { items: source };
    },
    async getItem(_site, list, id) {
      assert.equal(list, 'contabilidade');
      return source.find(item => item.id === id);
    },
    async listAttachments(_site, list, id) {
      assert.equal(list, 'contabilidade');
      return [...(attachmentsByItem.get(id)?.keys() ?? [])].map(name => ({ name }));
    },
    async uploadAttachment(_site, list, id, file, name) {
      assert.equal(list, 'contabilidade');
      const files = attachmentsByItem.get(id) ?? new Map();
      files.set(name, await file.arrayBuffer());
      attachmentsByItem.set(id, files);
    },
    async downloadAttachment(_site, list, id, name) {
      assert.equal(list, 'contabilidade');
      return attachmentsByItem.get(id).get(name);
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository, accounting: true });
  const page = await data.loadFilteredPage('HOLERITE', { groupByDate: true });
  assert.deepEqual(page.dateGroups.map(({ date }) => date), ['2027-01-01', '2026-12-01']);
  const [january, december] = page.rows;
  const originals = ['%PDF-1.7 original 1', '%PDF-1.7 original 2'];
  const documents = originals.map((content, index) =>
    new File([content], `assinado-${index}.pdf`, { type: 'application/pdf' }));
  await data.uploadSignedPayslips(december, documents);
  await data.uploadSignedPayslips(december, documents);
  assert.deepEqual(await data.listSignedPayslips(january), []);
  const uploaded = await data.listSignedPayslips(december);
  const recovered = await Promise.all(uploaded.map(async file => (await data.downloadSignedPayslip(december, file)).text()));
  assert.deepEqual(recovered.sort(), originals);
});

test('PDF verde reúne apenas vias assinadas ativas da data, incluindo todas as páginas e fotos', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const { createHash } = await import('node:crypto');
  const { default: sharp } = await import('sharp');
  const date = '2026-11-13';
  const row = (id, name, day = date) => ({ id: String(id), fields: {
    FORNECEDOR: name, DATA_PAGAMENTO: day, SEMANA_INICIO: '2026-11-09',
    IDFORNECEDOR: id, CHAVE: `2026-11-09-${id}`, SITUACAO: 'FECHADO',
  } });
  const [edgar, jose, rafael, otherDate] = [row(1, 'Edgar'), row(2, 'José'),
    row(3, 'Rafael'), row(4, 'Ana', '2026-11-12')];
  const contents = new Map();
  async function via(id, format, bytes, uploadedAt = date) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    const name = `Holerite-2026-11-09-${id}-assinado-${hash}.${format}`;
    contents.set(name, bytes);
    return { name, uploadedAt };
  }
  const pdf = await PDFDocument.create();
  pdf.addPage([301, 420]);
  pdf.addPage([302, 420]);
  const first = await via(1, 'pdf', await pdf.save(), '2026-11-13T10:00:00Z');
  const png = await sharp({ create: { width: 50, height: 40, channels: 3, background: '#24723a' } }).png().toBuffer();
  const photo = await via(1, 'png', png, '2026-11-13T09:00:00Z');
  const second = await via(2, 'png', png);
  const archived = await via(2, 'pdf', await pdf.save());
  const outOfScope = await via(4, 'pdf', await pdf.save());
  jose.fields.HOLERITE_REVISAO = JSON.stringify({ supplier: 'José', branch: 'Obra A', date,
    pdf: 'Holerite-2026-11-09-2.pdf', removed: [archived.name] });
  const receipts = {
    1: [first, photo, { name: 'Holerite-2026-11-09-1.pdf' }],
    2: [archived, second, { name: 'comprovante.pdf' }],
    3: [{ name: 'Holerite-2026-11-09-3.pdf' }],
    4: [outOfScope],
  };
  const downloads = [];
  let archiveDuringRead = false;
  const repository = {
    async resolveList() { return { status: 'resolved', id: 'holerites' }; },
    async getItemsPage(_site, _list, _query, { cursor }) {
      return cursor ? { items: [edgar, rafael, jose] } : { items: [jose, otherDate], hasMore: true, nextLink: 'next' };
    },
    async getItem(_site, _list, id) { return [edgar, jose, rafael, otherDate].find(item => item.id === id); },
    async listAttachments(_site, _list, id) { return receipts[id]; },
    async downloadAttachment(_site, _list, id, name) {
      downloads.push([id, name]);
      if (archiveDuringRead && name === second.name) {
        const revision = JSON.parse(jose.fields.HOLERITE_REVISAO);
        revision.removed.push(second.name);
        jose.fields.HOLERITE_REVISAO = JSON.stringify(revision);
      }
      return contents.get(name);
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });
  const result = await data.downloadSignedPayslipsByDate(date);
  assert.equal(result.type, 'application/pdf');
  assert.deepEqual(downloads, [['1', photo.name], ['1', first.name], ['2', second.name]]);
  const merged = await PDFDocument.load(await result.arrayBuffer());
  assert.deepEqual(merged.getPages().map(page => page.getWidth()), [50, 301, 302, 50]);

  archiveDuringRead = true;
  await assert.rejects(data.downloadSignedPayslipsByDate(date), /mudaram durante a preparação/);
  archiveDuringRead = false;
  jose.fields.HOLERITE_REVISAO = JSON.stringify({ supplier: 'José', branch: 'Obra A', date,
    pdf: 'Holerite-2026-11-09-2.pdf', removed: [archived.name] });
  contents.set(second.name, new Uint8Array([1, 2, 3]));
  await assert.rejects(data.downloadSignedPayslipsByDate(date), /José.*verificar o conteúdo/);
  receipts[1] = [];
  receipts[2] = [archived];
  await assert.rejects(data.downloadSignedPayslipsByDate(date), { code: 'NO_SIGNED_PAYSLIPS' });
});

test('o relatório reúne recibos exclusivos de 13º de várias datas e mantém os mistos no dia da folha', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const { createHash } = await import('node:crypto');
  const thirteenth = { rubrica: 'thirteenth', quantity: '1', unitValue: '225' };
  const salary = { rubrica: 'salary', quantity: '1', unitValue: '100' };
  const row = (id, name, date, rubrics) => ({ id: String(id), fields: {
    FORNECEDOR: name, DATA_PAGAMENTO: date, SEMANA_INICIO: '2026-11-01',
    IDFORNECEDOR: id, CHAVE: `manual-${date}-${id}`, SITUACAO: 'FECHADO',
    RUBRICAS: JSON.stringify(rubrics),
  } });
  const date = '2026-11-30';
  const ana = row(1, 'Ana', date, [salary]);
  const bea = row(2, 'Bea', '2025-11-28', [thirteenth]);
  const mixed = row(3, 'Cris', date, [salary, thirteenth]);
  const diego = row(4, 'Diego', date, [thirteenth]);
  const acerto = row(5, 'Eva', date, [thirteenth]);
  acerto.fields.CHAVE = `manual-acerto-13-${date}-5`;
  const items = [diego, mixed, ana, bea, acerto];
  ana.fields.HOLERITE_REVISAO = JSON.stringify({ supplier: 'Ana', branch: 'Obra A', date,
    pdf: `Holerite-${ana.fields.CHAVE}.pdf`, lines: [thirteenth], total: 225 });
  const files = new Map();
  for (const item of items) {
    const pdf = await PDFDocument.create();
    pdf.addPage([500 + Number(item.id), 842]);
    const bytes = await pdf.save();
    files.set(item.id, { bytes, name: `Holerite-${item.fields.CHAVE}-assinado-${createHash('sha256').update(bytes).digest('hex')}.pdf` });
  }
  let updateDuringDownload;
  const repository = {
    async resolveList() { return { status: 'resolved', id: 'holerites' }; },
    async getItemsPage(_site, _list, _query, { cursor }) {
      return cursor ? { items: [bea, ana, acerto] } : { items: [diego, mixed], hasMore: true, nextLink: 'next' };
    },
    async getItem(_site, _list, id) { return items.find(item => item.id === id); },
    async listAttachments(_site, _list, id) {
      return [{ name: files.get(id).name }, { name: `Holerite-${items.find(item => item.id === id).fields.CHAVE}.pdf` }];
    },
    async downloadAttachment(_site, _list, id) {
      updateDuringDownload?.();
      return files.get(id).bytes;
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });
  const options = { groupByDate: true, separateThirteenth: true, pageSize: 1 };
  const groups = async overrides => (await data.loadFilteredPage('HOLERITE', { ...options, ...overrides }))
    .dateGroups.map(group => [group.date, group.rows.map(item => item.id)]);
  const pages = async blob => (await PDFDocument.load(await blob.arrayBuffer())).getPages().map(page => page.getWidth());
  assert.deepEqual(await groups(), [['acerto-13-salario', ['5']]]);
  assert.deepEqual(await groups({ page: 2 }), [['13-salario', ['1', '2', '4']]]);
  assert.deepEqual(await groups({ page: 3 }), [[date, ['3']]]);
  assert.deepEqual(await groups({ separateThirteenth: false }), [[date, ['1', '3', '4', '5']]]);
  assert.deepEqual(await groups({ filters: { search: 'Diego' } }), [['13-salario', ['4']]]);
  assert.deepEqual(await pages(await data.downloadSignedPayslipsByDate('13-salario')), [501, 502, 504]);
  assert.deepEqual(await pages(await data.downloadSignedPayslipsByDate('acerto-13-salario')), [505]);
  assert.deepEqual(await pages(await data.downloadSignedPayslipsByDate('acerto-13-salario', { filters: { search: 'Eva' } })), [505]);
  assert.deepEqual(await pages(await data.downloadSignedPayslipsByDate('13-salario', { filters: { search: 'Diego' } })), [504]);
  assert.deepEqual(await pages(await data.downloadSignedPayslipsByDate(date, { separateThirteenth: true })), [503]);
  assert.deepEqual(await pages(await data.downloadPayslipsByDate(date, { separateThirteenth: true })), [503]);

  updateDuringDownload = () => { diego.fields.RUBRICAS = JSON.stringify([salary]); };
  await assert.rejects(data.downloadSignedPayslipsByDate('13-salario', { filters: { search: 'Diego' } }),
    { code: 'SIGNED_PAYSLIP_PDF_ERROR' });

  diego.fields.RUBRICAS = JSON.stringify([thirteenth]);
  updateDuringDownload = () => { diego.fields.FORNECEDOR = 'OUTRO FUNCIONÁRIO'; };
  await assert.rejects(data.downloadSignedPayslipsByDate('13-salario', { filters: { search: 'Diego' } }),
    { code: 'SIGNED_PAYSLIP_PDF_ERROR' });
});

test('contatos dos holerites gravam apenas o campo do fornecedor vinculado e confirmam a versão', async () => {
  const row = { id: '43', IDFORNECEDOR: '255' };
  const fields = { TELEFONECONTATO: '', TELEFONE: '(31) 99999-9999', EMAIL: 'teste@example.test' };
  let supplier = { id: '255', eTag: '1', fields };
  let linkedId = 255;
  const writes = [];
  const data = galleryData.createHrPayrollGalleryData({ repository: {
    async resolveList(_site, [name]) { return { status: 'resolved', id: name }; },
    async getItemsPage() { return { items: [] }; },
    async getItem(_site, list, id, _query, { restrictedFields }) {
      if (list === 'HOLERITE') return { id, fields: { IDFORNECEDOR: linkedId, SITUACAO: 'FECHADO' } };
      assert.equal(list, 'FORNECEDORES');
      assert.equal(id, '255');
      assert.deepEqual(restrictedFields, ['TELEFONECONTATO', 'TELEFONE', 'EMAIL']);
      return supplier;
    },
    async updateItem(_site, list, id, patch, { eTag }) {
      assert.equal(list, 'FORNECEDORES');
      assert.equal(id, '255');
      assert.equal(eTag, supplier.eTag);
      writes.push(patch);
      supplier = { id, eTag: String(Number(eTag) + 1), fields: { ...supplier.fields, ...patch } };
      throw new Error('Resposta perdida após a gravação');
    },
  } });
  const initial = { phone: fields.TELEFONE, email: fields.EMAIL };
  assert.deepEqual(await data.loadPayslipContacts([row, { ...row, id: '44' }]), new Map([['255', initial]]));
  await assert.rejects(data.savePayslipContact(row, 'phone', '123', initial.phone), /telefone válido/);
  assert.deepEqual(await data.savePayslipContact(row, 'phone', '(31) 98888-8888', initial.phone),
    { phone: '5531988888888', email: initial.email });
  await assert.rejects(data.savePayslipContact(row, 'phone', '(31) 97777-7777', initial.phone), /contato mudou/);
  assert.deepEqual(await data.savePayslipContact(row, 'email', 'nova@EXAMPLE.TEST', initial.email),
    { phone: '5531988888888', email: 'nova@example.test' });
  linkedId = 256;
  await assert.rejects(data.savePayslipContact(row, 'email', 'outra@example.test', 'nova@example.test'), /vínculo/);
  assert.deepEqual(writes, [{ TELEFONECONTATO: '5531988888888' }, { EMAIL: 'nova@example.test' }]);
  assert.equal(supplier.fields.TELEFONE, initial.phone);
  linkedId = 255;
  await assert.rejects(data.savePayslipContact(row, 'phone', '', '5531988888888'), /telefone válido/);
  await assert.rejects(data.savePayslipContact(row, 'phone', '', initial.phone, { clear: true }), /contato mudou/);
  assert.deepEqual(await data.savePayslipContact(row, 'phone', '', '5531988888888', { clear: true }),
    { phone: '', email: 'nova@example.test' });
  assert.deepEqual(await data.savePayslipContact(row, 'phone', '', '5531988888888', { clear: true }),
    { phone: '', email: 'nova@example.test' });
  assert.deepEqual(await data.savePayslipContact(row, 'email', '', 'nova@example.test', { clear: true }),
    { phone: '', email: '' });
  assert.deepEqual(writes.slice(2), [{ TELEFONECONTATO: '', TELEFONE: '' }, { EMAIL: '' }]);
});

test('o modelo semanal reaparece após a virada de semana e a via assinada usa a revisão exata', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { PDFDocument } = await import('pdf-lib');
  const { buildSupplierHoleritePdf } = await import('../src/chat/supplier-holerite-pdf.js');
  const { weeklyPayslipSignatureLine } = await import('../src/chat/weekly-payslip-signature.js');
  const { signatureLayoutGeometry } = await import('../src/web/signature-document-layout.js');
  const { signPdfAttachment } = await import('../src/web/pdf-signing.js');
  const { readFile } = await import('node:fs/promises');
  const fields = { CHAVE: '2026-12-14-255', IDFORNECEDOR: 255, SITUACAO: 'FECHADO', FORNECEDOR: 'João da Silva',
    SEMANA_INICIO: '2026-12-14', SEMANA_FIM: '2026-12-18', DATA_PAGAMENTO: '2026-12-18', RUBRICAS: '[]', TOTAL: 0 };
  let current = { id: '43', eTag: '1', fields };
  const existingDocument = { TIPODOCUMENTO: 'CNPJ', DOCUMENTOFORNECEDOR: '11000000000001' };
  let registration = { id: '255', eTag: '10', fields: existingDocument };
  let cpfWrites = 0;
  const attachments = new Map();
  const repository = {
    async resolveList(_site, [name]) {
      return { status: 'resolved', id: name === 'FORNECEDORES' ? 'suppliers' : 'holerites' };
    },
    async getItemsPage() { return { items: [current] }; },
    async getItem(_site, list, id, _query, options) {
      if (list !== 'suppliers') return current;
      assert.equal(id, '255');
      assert.deepEqual(options.restrictedFields, ['CPF', 'DOCUMENTOFORNECEDOR', 'TIPODOCUMENTO']);
      return registration;
    },
    async listAttachments() { return [...attachments.keys()].map(name => ({ name, size: attachments.get(name).size })); },
    async deleteAttachment(_site, list, id, name) {
      assert.equal(list, 'holerites');
      assert.equal(id, '43');
      assert.match(name, /digital-assinado-/);
      assert.equal(attachments.delete(name), true);
      throw new Error('Resposta perdida após excluir o arquivo');
    },
    async downloadAttachment(_site, _list, id, name) {
      assert.equal(id, '43');
      return attachments.get(name);
    },
    async uploadAttachment(_site, _list, id, file, name) {
      assert.equal(id, '43');
      assert.ok(!attachments.has(name));
      attachments.set(name, file);
      current = { ...current, eTag: String(Number(current.eTag) + 1) };
    },
    async updateItem(_site, list, id, patch, { eTag }) {
      if (list === 'suppliers') {
        assert.equal(id, '255');
        assert.equal(eTag, registration.eTag);
        registration = { ...registration, eTag: String(Number(eTag) + 1), fields: { ...registration.fields, ...patch } };
        cpfWrites++;
        throw new Error('Resposta perdida após salvar o CPF');
      }
      assert.equal(id, '43');
      assert.equal(eTag, current.eTag);
      assert.deepEqual(Object.keys(patch), ['HOLERITE_REVISAO']);
      current = { id, eTag: String(Number(eTag) + 1), fields: { ...current.fields, ...patch } };
    },
  };
  const createData = () => galleryData.createHrPayrollGalleryData({ repository,
    loadHoleriteLogo: () => readFile(new URL('../../../assets/logo-energetica-oficial.png', import.meta.url)) });
  const data = createData();
  const row = { id: '43', pdfFileName: 'Holerite-2026-12-14-255.pdf', FORNECEDOR: 'Nome da listagem' };
  assert.deepEqual(await data.loadDigitalPayslip(row), { pdf: null, lines: [], needsCpf: true });
  const entry = { rubrica: 'award', quantity: '2', unitValue: '30', formaPgto: 'PIX',
    observation: 'Prêmio pelos serviços executados durante a semana, incluindo a conclusão das atividades acordadas.' };
  await assert.rejects(data.saveDigitalPayslip(row, null, [entry]), /Informe o CPF/);
  await assert.rejects(data.saveDigitalPayslip(row, null, [entry], { cpf: '529.982.247-24' }), /CPF válido/);
  assert.equal(attachments.size, 0);
  assert.equal(cpfWrites, 0);
  const first = await data.saveDigitalPayslip(row, null, [entry], { cpf: '529.982.247-25' });
  assert.deepEqual(registration.fields, { ...existingDocument, CPF: '529.982.247-25' });
  assert.deepEqual(await data.saveDigitalPayslip(row, null, [entry]), first);
  assert.equal(cpfWrites, 1);
  await assert.rejects(data.saveDigitalPayslip(row, first.pdf, [entry], { cpf: '11144477735' }), /CPF já foi preenchido/);
  registration = { ...registration, fields: {} };
  assert.deepEqual(await data.saveDigitalPayslip(row, first.pdf, [entry], { cpf: '52998224725' }), first);
  assert.deepEqual(registration.fields, { TIPODOCUMENTO: 'CPF', DOCUMENTOFORNECEDOR: '529.982.247-25' });
  assert.equal(cpfWrites, 2);
  assert.doesNotMatch(current.fields.HOLERITE_REVISAO, /529\.?982\.?247-?25/);

  const { supplier, branch, date, week, lines, total } = JSON.parse(current.fields.HOLERITE_REVISAO).digitalDocument;
  const logoBytes = await readFile(new URL('../../../assets/logo-energetica-oficial.png', import.meta.url));
  const legacyBytes = await buildSupplierHoleritePdf({ supplier: { label: supplier, branch }, date, week, lines, total }, { logoBytes });

  const compactPdf = await PDFDocument.create();
  compactPdf.addPage([595, 310]);
  const previousDrafts = [
    ['a', {}, legacyBytes],
    ['b', { layout: 'single-copy-a4', signedDeleted: true }, await compactPdf.save()],
    ['c', { layout: 'single-copy-a4-employee' }, new Uint8Array(await attachments.get(first.pdf).arrayBuffer())],
    ['d', { layout: 'single-copy-a4-employee-v2' }, legacyBytes],
  ];
  for (const [hash, previousLayout, bytes] of previousDrafts) {
    const previousPdf = 'Holerite-2026-12-14-255-digital-' + hash.repeat(64) + '.pdf';
    attachments.clear();
    attachments.set(previousPdf, new Blob([bytes], { type: 'application/pdf' }));
    current = { ...current, fields: { ...fields, HOLERITE_REVISAO: JSON.stringify({
      digitalDocument: { pdf: previousPdf, supplier, branch, date, week, lines, total, ...previousLayout },
    }) } };

    if (previousLayout.signedDeleted) {
      registration = { ...registration, fields: {} };
      assert.deepEqual(await data.loadDigitalPayslip(row, { forSigning: true }), { pdf: previousPdf, lines, needsCpf: true });
      const beforePreview = current.fields.HOLERITE_REVISAO;
      const preview = await data.downloadDigitalPayslip(row, previousPdf, { forPreview: true });
      assert.equal(preview.pdf, previousPdf);
      assert.equal(preview.requiresUpgrade, true);
      assert.deepEqual(await preview.blob.arrayBuffer(), bytes.slice().buffer);
      assert.equal(current.fields.HOLERITE_REVISAO, beforePreview);
      assert.deepEqual([...attachments.keys()], [previousPdf]);
      assert.deepEqual(registration.fields, {});
      await assert.rejects(data.downloadDigitalPayslip(row, previousPdf), /Informe o CPF/);
      assert.deepEqual(await data.saveDigitalPayslip(row, previousPdf, undefined, { forSigning: true, cpf: '52998224725' }), first);
    }
    const upgraded = await data.downloadDigitalPayslip(row, previousPdf);
    assert.equal(upgraded.pdf, first.pdf);
    assert.equal(upgraded.supplier, supplier);
    await assert.rejects(data.saveSignedDigitalPayslip(row, previousPdf, upgraded.blob), /modelo mudou/i);
    assert.equal((await data.downloadDigitalPayslip(row, previousPdf)).pdf, upgraded.pdf);
    assert.deepEqual(await data.loadDigitalPayslip(row), first);
    assert.deepEqual(await attachments.get(previousPdf).arrayBuffer(), bytes.slice().buffer);
    const migratedDraft = JSON.parse(current.fields.HOLERITE_REVISAO).digitalDocument;
    assert.equal(migratedDraft.signedDeleted, previousLayout.signedDeleted);
  }

  const changed = await data.saveDigitalPayslip(row, first.pdf, [{ ...entry, unitValue: '32,50' }]);
  assert.equal(JSON.parse(current.fields.HOLERITE_REVISAO).digitalDocument.signedDeleted, undefined);
  await assert.rejects(data.saveDigitalPayslip(row, first.pdf, [entry]), /modelo mudou/i);
  const nextSession = createData();
  const result = await nextSession.loadFilteredPage('HOLERITE', { groupByDate: true, weeklyFriday: '2026-12-25' });
  assert.deepEqual(result.dateGroups.map(group => [group.date, group.rows[0].digitalPayslipPdf]), [['2026-12-18', changed.pdf]]);
  assert.deepEqual(result.dateGroups[0].rows[0].digitalPayslipRubrics, changed.lines);
  assert.equal(result.dateGroups[0].rows[0].digitalPayslipTotal, changed.lines.reduce((total, line) => total + line.total, 0));
  assert.deepEqual(await nextSession.loadDigitalPayslip(row), changed);
  assert.equal(changed.lines[0].observation, entry.observation);
  assert.deepEqual(await nextSession.listSignedPayslips(row), []);
  const { pdf, blob: model, supplier: signerName, signatureSelection } = await nextSession.downloadDigitalPayslip(row, changed.pdf);
  assert.equal(pdf, changed.pdf);
  assert.equal(signerName, supplier);
  const integrityId = '0123456789abcdef0123456789abcdef';
  const cardHeight = signatureLayoutGeometry('', { pageWidth: 595, pageHeight: 842, scale: signatureSelection.scale, integrity: true }).height;
  assert.equal(signatureSelection.x, 0.5);
  assert.ok(signatureSelection.y * 842 - cardHeight / 2 > weeklyPayslipSignatureLine);
  const signedPdf = await signPdfAttachment({
    documentBlob: model, documentFileName: pdf, signatureBlob: new Blob([logoBytes], { type: 'image/png' }),
    point: signatureSelection, signerName, integrityId, signedAt: '2026-12-14T23:00:00Z',
    verificationUrl: `https://example.com/assinaturas/${integrityId}/${'a'.repeat(64)}`,
  });
  const loading = getDocument({ data: new Uint8Array(await signedPdf.arrayBuffer()), useSystemFonts: true });
  try {
    const document = await loading.promise;
    assert.equal(document.numPages, 1);
    const page = await document.getPage(1);
    assert.deepEqual(page.view, [0, 0, 595, 842]);
    const { items } = await page.getTextContent();
    const text = items.map(({ str }) => str).join(' ');
    const heightOf = label => items.find(({ str }) => str?.startsWith(label)).transform[5];
    assert.ok(heightOf('HOLERITE SEMANAL') - heightOf('Rubrica') > 150);
    assert.ok(heightOf('Rubrica') - heightOf('Prêmio') > 35);
    const nameLabels = items.filter(({ str }) => str === signerName);
    assert.ok(heightOf('Total') - nameLabels[1].transform[5] > 140);
    assert.ok(nameLabels[1].transform[5] < weeklyPayslipSignatureLine);
    assert.ok(heightOf('CPF:') < nameLabels[1].transform[5]);
    assert.equal(text.match(/HOLERITE SEMANAL/g)?.length, 1);
    assert.doesNotMatch(text, /Assinatura do funcionário|responsável pela empresa/u);
    assert.match(text, /João da Silva\s+CPF: 529\.982\.247-25/u);
    assert.match(text, /VIA ÚNICA.*João da Silva.*Rubrica\s+Qtd\.\s+Valor unitário\s+Subtotal.*Total\s+R\$\s*65,00/u);
    assert.match(text, /Subtotal\s+Obs\./u);
    const observationItems = items.filter(({ str }) => /Prêmio pelos|executados|incluindo|atividades acordadas/.test(str));
    assert.ok(observationItems.length > 1);
    assert.ok(observationItems.every(item => item.transform[4] > items.find(({ str }) => str === 'Subtotal').transform[4]));
    assert.ok(text.includes(entry.observation));
    assert.doesNotMatch(text, /Forma de pgto\.|\bPIX\b/u);
    assert.equal(text.match(/João da Silva/g)?.length, 3);
    assert.doesNotMatch(text, /USUÁRIO/u);
    assert.doesNotMatch(text, /VIA — EMPRESA|VIA — FUNCIONÁRIO/u);
  } finally { await loading.destroy(); }
  await assert.rejects(nextSession.saveSignedDigitalPayslip(row, first.pdf, model), /modelo mudou/i);
  const { createHash } = await import('node:crypto');
  const finalSha256 = createHash('sha256').update(new Uint8Array(await signedPdf.arrayBuffer())).digest('hex');
  const signedOptions = { finalSha256 };
  const attachmentCount = attachments.size;
  await assert.rejects(nextSession.saveSignedDigitalPayslip(row, changed.pdf, signedPdf, { finalSha256: 'a'.repeat(64) }), /diverge do registro/);
  assert.equal(attachments.size, attachmentCount);
  const signedName = `Holerite-2026-12-14-255-digital-assinado-${finalSha256}.pdf`;
  attachments.set(signedName, model);
  await assert.rejects(nextSession.saveSignedDigitalPayslip(row, changed.pdf, signedPdf, signedOptions), /verificar o conteúdo/);
  assert.equal(JSON.parse(current.fields.HOLERITE_REVISAO).digitalDocument.signed, undefined);
  attachments.delete(signedName);
  const signed = await nextSession.saveSignedDigitalPayslip(row, changed.pdf, signedPdf, signedOptions);
  assert.deepEqual(await nextSession.saveSignedDigitalPayslip(row, changed.pdf, signedPdf, signedOptions), signed);
  assert.deepEqual((await nextSession.listSignedPayslips(row)).map(file => file.name), [signed.name]);
  assert.deepEqual(await (await nextSession.downloadSignedPayslip(row, signed)).arrayBuffer(), await signedPdf.arrayBuffer());
  assert.equal(attachments.size, 4);
  const { HOLERITE_REVISAO, ...originalFields } = current.fields;
  assert.deepEqual(originalFields, fields);
  assert.equal(JSON.parse(HOLERITE_REVISAO).digitalDocument.total, 65);

  const [stored] = await nextSession.listSignedPayslips(row);
  await assert.rejects(nextSession.deleteSignedPayslip(row, { name: changed.pdf }), /não pertence/);
  await assert.rejects(nextSession.deleteSignedPayslip(row, { ...stored, size: stored.size + 1 }), /mudou/);
  assert.deepEqual(await nextSession.deleteSignedPayslip(row, stored), []);
  assert.deepEqual(await nextSession.deleteSignedPayslip(row, stored), []);
  assert.deepEqual(await nextSession.loadDigitalPayslip(row), changed);
  assert.equal(attachments.has(signed.name), false);
  assert.equal(attachments.has(changed.pdf), true);
  const refreshed = await nextSession.loadFilteredPage('HOLERITE', { groupByDate: true, weeklyFriday: '2026-12-25' });
  assert.equal(refreshed.dateGroups[0].rows[0].digitalPayslipSignedDeleted, true);
  assert.deepEqual(await nextSession.saveSignedDigitalPayslip(row, changed.pdf, signedPdf, signedOptions), signed);
  assert.deepEqual((await nextSession.listSignedPayslips(row)).map(file => file.name), [signed.name]);
});

test("holerite guarda assinaturas no registro exato e publica correções com controle de versão", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const { readFile } = await import("node:fs/promises");
  const source = await PDFDocument.create();
  source.addPage([595, 842]);
  const original = await source.save();
  const name = "Holerite-2026-11-09-253.pdf";
  const fields = { CHAVE: "2026-11-09-253", IDFORNECEDOR: 253, SITUACAO: "FECHADO", FORNECEDOR: "Edgar",
    FILIAL: "Obra A", SEMANA_INICIO: "2026-11-09", SEMANA_FIM: "2026-11-15", DATA_PAGAMENTO: "2026-11-13",
    TOTAL: 100, PROVISOES: "[]", RUBRICAS: JSON.stringify([{ label: "Salário", quantity: 1, unitValue: 100, total: 100, formaPgto: "PIX" }]) };
  let current = { id: "17", eTag: '"1"', fields };
  const attachments = new Map([[name, original], ["receipt.pdf", original]]);
  const writes = [];
  let manualOnTargetDate = true;
  const repo = {
    async resolveList() { return { status: "resolved", id: "holerites" }; },
    async getColumns() { return [{ name: 'CHAVE', displayName: 'CHAVE', text: {} }]; },
    async getItemsPage(_site, _list, query) {
      const items = query.includes("manual-2026-11-14-253")
        ? (manualOnTargetDate ? [{ id: '18', fields: { CHAVE: 'manual-2026-11-14-253' } }] : [])
        : [current];
      return { items, hasMore: false };
    },
    async getItem(_site, _list, id) { assert.equal(id, "17"); return current; },
    async listAttachments(_site, _list, id) { assert.equal(id, "17"); return [...attachments.keys()].map(name => ({ name })); },
    async downloadAttachment(_site, _list, id, name) { assert.equal(id, "17"); return attachments.get(name); },
    async uploadAttachment(_site, _list, id, file, name) {
      assert.equal(id, "17"); assert.ok(!attachments.has(name));
      attachments.set(name, new Uint8Array(await file.arrayBuffer()));
      current = { ...current, eTag: `"${Number(current.eTag.replaceAll('"', '')) + 1}"` };
      writes.push(["upload", name]);
      throw new Error("resposta perdida após gravar");
    },
    async updateItem(_site, _list, id, patch, { eTag }) {
      assert.equal(id, "17"); assert.equal(eTag, current.eTag);
      writes.push(["edit", Object.keys(patch).sort()]);
      current = { id, eTag: `"${Number(eTag.replaceAll('"', '')) + 1}"`, fields: { ...current.fields, ...patch } };
      throw new Error("resposta perdida após editar");
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository: repo,
    loadHoleriteLogo: () => readFile(new URL("../../../assets/logo-energetica-oficial.png", import.meta.url)) });
  const row = { id: "17", pdfFileName: name };
  const originalRows = await data.loadFilteredPage('HOLERITE', { groupByDate: true });
  assert.deepEqual(originalRows.rows[0].rubrics.map(line => [line.label, line.total, line.formaPgto]), [['Salário', 100, 'PIX']]);
  const editor = await data.loadPayslipEditor(row);
  await assert.rejects(data.savePayslipEditor(row, editor, { ...editor, total: 999 }), /campos/i);
  await assert.rejects(data.savePayslipEditor(row, editor, { supplier: editor.supplier, branch: editor.branch, date: "2026-11-17" }), /semana/i);
  await assert.rejects(data.savePayslipEditor(row, editor, { supplier: "Edgar da Silva", branch: "Obra B", date: "2026-11-14" }),
    /Já existe um holerite criado manualmente/);
  assert.deepEqual(writes, []);
  manualOnTargetDate = false;
  await data.savePayslipEditor(row, editor, { supplier: "Edgar da Silva", branch: "Obra B", date: "2026-11-14" });
  assert.deepEqual(writes[1], ["edit", ["HOLERITE_REVISAO"]]);
  const { HOLERITE_REVISAO, ...posted } = current.fields;
  assert.deepEqual(posted, fields);
  assert.equal(JSON.parse(HOLERITE_REVISAO).supplier, "Edgar da Silva");
  const gallery = await data.loadFilteredPage('HOLERITE', { groupByDate: true });
  assert.deepEqual(gallery.dateGroups.map(group => [group.date, group.rows[0].FORNECEDOR]), [["2026-11-14", "Edgar da Silva"]]);
  assert.equal(attachments.get(name), original);
  const updated = await data.downloadPayslip(row);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await updated.arrayBuffer()), useSystemFonts: true });
  try {
    const page = await (await task.promise).getPage(1);
    const text = (await page.getTextContent()).items.map(item => item.str).join(" ");
    assert.match(text, /Edgar da Silva.*Obra B.*14\/11\/2026/);
  } finally { await task.destroy(); }
  const file = new File([original], "recebido.pdf", { type: "application/pdf" });
  assert.deepEqual(await data.listSignedPayslips(row), []);
  const malformed = new File(["not an image"], "falso.jpg", { type: "image/jpeg" });
  await assert.rejects(data.uploadSignedPayslips(row, [file, malformed]), /imagem válida/i);
  assert.equal(writes.length, 2);
  const [signed] = await data.uploadSignedPayslips(row, [file]);
  assert.match(signed.name, /assinado.*\.pdf$/);
  assert.deepEqual(await data.uploadSignedPayslips(row, [file]), [signed]);
  assert.equal(writes.filter(([action]) => action === "upload").length, 2);
  assert.equal((await data.downloadSignedPayslip(row, signed)).type, "application/pdf");
  await assert.rejects(data.downloadSignedPayslip(row, { name }), /via assinada/i);
  await assert.rejects(data.uploadSignedPayslips({ ...row, pdfFileName: "Outro.pdf" }, [file]), /identificado/i);
  await assert.rejects(data.savePayslipEditor(row, editor, { supplier: "Edgar", branch: "Obra C", date: "2026-11-14" }), /alterado/i);
  const complete = await data.loadPayslipEditor(row);
  assert.deepEqual(complete.attachments.map(file => file.name), ["receipt.pdf", signed.name]);
  const proofPdf = 'Holerite-17-WhatsApp-3EB0ABCD.pdf';
  const proofJson = 'Holerite-17-WhatsApp-3EB0ABCD.json';
  attachments.set(proofPdf, original);
  attachments.set(proofJson, new TextEncoder().encode('{"seal":"fixture"}'));
  const previewFiles = await data.listPayslipPreviewFiles(row);
  assert.deepEqual(previewFiles.map(({ name, signed }) => [name, signed]), [
    ['receipt.pdf', false], [signed.name, true], [proofPdf, false], [proofJson, false],
  ]);
  assert.deepEqual((await data.listSignedPayslips(row)).map(file => file.name), [signed.name]);
  assert.equal(await (await data.downloadPayslipAttachment(row, { name: proofJson })).text(), '{"seal":"fixture"}');
  attachments.delete(proofPdf);
  attachments.delete(proofJson);
  const attachment = new File([original], "novo.pdf", { type: "application/pdf" });
  await data.savePayslipEditor(row, complete, {
    supplier: complete.supplier, branch: complete.branch, date: complete.date,
    lines: [{ rubrica: 'salary', quantity: '3', unitValue: '41,125', formaPgto: 'SWILE' },
      { rubrica: 'meal', quantity: '2', unitValue: '5', formaPgto: 'PIX' }],
    uploads: [attachment], removed: ["receipt.pdf", signed.name],
  });
  const reread = await data.loadPayslipEditor(row);
  assert.equal(reread.total, 133.38);
  assert.deepEqual(reread.lines.map(line => [line.rubrica, line.total]), [['salary', 123.38], ['meal', 10]]);
  assert.deepEqual(reread.attachments.map(file => file.label), ['novo.pdf']);
  assert.deepEqual(reread.removedAttachments.map(file => file.name), ['receipt.pdf', signed.name]);
  const revisedRow = (await data.loadFilteredPage('HOLERITE', { groupByDate: true })).rows[0];
  assert.equal(revisedRow.TOTAL, 133.38);
  assert.deepEqual(revisedRow.rubrics.map(line => [line.label, line.total, line.formaPgto]),
    [['Salário', 123.38, 'SWILE'], ['Vale alimentação', 10, 'PIX']]);
  assert.equal(current.fields.TOTAL, 100);
  assert.ok(attachments.has(name));
  await assert.rejects(data.downloadSignedPayslip(row, signed), /não foi encontrada/i);
  const updatedPdf = await data.downloadPayslip(row);
  const revisedTask = getDocument({ data: new Uint8Array(await updatedPdf.arrayBuffer()), useSystemFonts: true });
  try {
    const page = await (await revisedTask.promise).getPage(1);
    const text = (await page.getTextContent()).items.map(item => item.str).join(' ');
    assert.match(text, /123,38\s+Vale alimentação.*10,00\s+Total\s+R\$\s*133,38/);
    assert.doesNotMatch(text, /Forma de pgto\.|\b(?:PIX|SWILE)\b/);
  } finally { await revisedTask.destroy(); }
  await data.savePayslipEditor(row, reread, { supplier: reread.supplier, branch: reread.branch, date: reread.date, restored: [signed.name] });
  assert.equal((await data.listSignedPayslips(row))[0].name, signed.name);
});

test('a edição preserva casas decimais e calcula subtotal e total a partir dos mesmos valores', async () => {
  const { weeklyPayslipLines, weeklyPayslipTotal } = await import('../src/chat/weekly-payslip-lines.js');
  const lines = weeklyPayslipLines([{ rubrica: 'salary', quantity: 1, unitValue: '1,004999999999999999' },
    { rubrica: 'meal', quantity: 1, unitValue: 100.123456789 }]);
  assert.deepEqual(lines.map(line => [line.unitValue, line.total]), [['1.004999999999999999', 1], ['100.123456789', 100.12]]);
  assert.equal(weeklyPayslipTotal(lines), 101.12);
  assert.deepEqual(weeklyPayslipLines(JSON.parse(JSON.stringify(lines))), lines);
});

test("galerias de folha leem IDFOLHA e FOLHAPGTO com paginação e normalização de campos", async () => {
  assert.equal(typeof galleryData.createHrPayrollGalleryData, "function", "a leitura direta SharePoint da folha precisa estar disponível");
  const calls = [];
  const repository = {
    async getColumns() { return [{ name: 'VALORUNITARIO', number: {} }, { name: 'QUANTIDADE', number: {} }]; },
    async getItem(_site, _list, id) { return { id, fields: { VALORUNITARIO: 1200, QUANTIDADE: 1 } }; },
    async resolveList(siteKey, aliases) {
      calls.push(["resolveList", siteKey, aliases]);
      return { status: "resolved", id: `list-${aliases[0]}` };
    },
    async getItemsPage(siteKey, listId, query, options) {
      calls.push(["getItemsPage", siteKey, listId, query, options]);
      if (listId === "list-IDFOLHA") return {
        items: [{ id: "12", fields: { "MÊS REFERÊNCIA": "09/2026", FORNECEDOR: { LookupValue: "EDGAR" } } }],
        nextLink: "idfolha-next", hasMore: true,
      };
      return {
        items: [{ id: "81", fields: {
          FORNECEDOR: "EDGAR", TIPOPGTO: "SALÁRIO", VALORUNITARIO: 1200,
          QTD: 1, DATA: "2026-09-28T00:00:00Z", IDFOLHA: 12, IDLANCAMENTO: 3456,
        } }],
        nextLink: "", hasMore: false,
      };
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });

  const first = await data.loadPage("IDFOLHA", { page: 1, pageSize: 25 });
  const next = await data.loadPage("IDFOLHA", { page: 2, pageSize: 25, cursor: first.nextCursor });
  const payroll = await data.loadPage("FOLHAPGTO", { page: 1, pageSize: 25 });

  assert.deepEqual(first.rows, [{ id: "12", MESREFERENCIA: "09/2026", FORNECEDOR: "EDGAR" }]);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, "idfolha-next");
  assert.equal(next.page, 2);
  assert.deepEqual(payroll.rows, [{
    id: "81", FORNECEDOR: "EDGAR", TIPOPGTO: "SALÁRIO", VALORUNITARIO: 1200,
    QTD: 1, DATA: "2026-09-28T00:00:00Z", IDFOLHA: 12, IDLANCAMENTO: 3456,
  }]);
  assert.deepEqual(calls, [
    ["resolveList", "personal", ["IDFOLHA"]],
    ["getItemsPage", "personal", "list-IDFOLHA", "$select=id&$expand=fields($select=MESREFERENCIA,FORNECEDOR)&$top=25", { pageNumber: 1, maxPages: 100 }],
    ["getItemsPage", "personal", "list-IDFOLHA", "$select=id&$expand=fields($select=MESREFERENCIA,FORNECEDOR)&$top=25", { pageNumber: 2, maxPages: 100, cursor: "idfolha-next" }],
    ["resolveList", "personal", ["FOLHAPGTO"]],
    ["getItemsPage", "personal", "list-FOLHAPGTO", "$select=id&$expand=fields&$top=25", { pageNumber: 1, maxPages: 100 }],
    ["resolveList", "personal", ["LANCAMENTOS", "LANÇAMENTOS"]],
  ]);
});

test("galeria de folha recusa lista e parâmetros fora da allowlist", async () => {
  assert.equal(typeof galleryData.createHrPayrollGalleryData, "function", "a fábrica da galeria precisa estar disponível");
  const data = galleryData.createHrPayrollGalleryData({ repository: {
    async resolveList() { return { status: "resolved", id: "list" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
  } });
  await assert.rejects(data.loadPage("LANÇAMENTOS"), /galeria de folha/i);
  await assert.rejects(data.loadPage("IDFOLHA", { page: 0 }), /página/i);
  await assert.rejects(data.loadPage("FOLHAPGTO", { pageSize: 100 }), /página/i);
});

test("relatório da folha percorre páginas e vincula somente o IDFOLHA escolhido sem filtro não indexado", async () => {
  const calls = [];
  const repository = {
    async getColumns() { return [{ name: 'VALORUNITARIO', number: {} }, { name: 'QUANTIDADE', number: {} }]; },
    async getItem(_site, _list, id) { return { id, fields: { VALORUNITARIO: id === '3456' ? 1200 : 50, QUANTIDADE: id === '3456' ? 1 : 2 } }; },
    async resolveList(siteKey, aliases) {
      calls.push(["resolveList", siteKey, aliases]);
      return { status: "resolved", id: "list-FOLHAPGTO" };
    },
    async getItemsPage(siteKey, listId, query, options) {
      calls.push(["getItemsPage", siteKey, listId, query, options]);
      if (query.includes("$filter")) throw Object.assign(
        new Error("Field 'IDFOLHA' cannot be referenced in filter as it is not indexed."), { status: 400 });
      if (options.pageNumber === 1) return {
        items: [{ id: "80", fields: {
          FORNECEDOR: "OUTRO", TIPOPGTO: "SALÁRIO", VALORUNITARIO: 900,
          QTD: 1, DATA: "2026-09-27T00:00:00Z", IDFOLHA: 13, IDLANCAMENTO: 3455,
        } }, { id: "81", fields: {
          FORNECEDOR: "EDGAR", TIPOPGTO: "SALÁRIO", VALORUNITARIO: 1200,
          QTD: 1, DATA: "2026-09-28T00:00:00Z", IDFOLHA: 12, IDLANCAMENTO: 3456,
        } }],
        nextLink: "payroll-next", hasMore: true,
      };
      return {
        items: [{ id: "82", fields: {
          FORNECEDOR: "EDGAR", TIPOPGTO: "VALE REFEIÇÃO", VALORUNITARIO: 50,
          QTD: 2, DATA: "2026-09-29T00:00:00Z", IDFOLHA: 12, IDLANCAMENTO: 3457,
        } }, { id: "83", fields: {
          FORNECEDOR: "OUTRO", TIPOPGTO: "VALE REFEIÇÃO", VALORUNITARIO: 25,
          QTD: 1, DATA: "2026-09-29T00:00:00Z", IDFOLHA: 13, IDLANCAMENTO: 3458,
        } }],
        nextLink: "", hasMore: false,
      };
    },
  };
  const data = galleryData.createHrPayrollGalleryData({ repository });

  const rows = await data.loadPaymentsForPayrollId("12");

  assert.deepEqual(rows.map(row => row.id), ["81", "82"]);
  assert.deepEqual(rows.map(row => row.IDLANCAMENTO), [3456, 3457]);
  const itemQueries = calls.filter(([operation]) => operation === "getItemsPage");
  assert.equal(itemQueries.length, 3);
  assert.match(itemQueries[0][3], /\$filter=fields\/IDFOLHA eq 12/);
  assert.equal(itemQueries[0][4].headers?.Prefer, "HonorNonIndexedQueriesWarningMayFailRandomly");
  assert.doesNotMatch(itemQueries[1][3], /\$filter/);
  assert.match(itemQueries[1][3], /\$top=100/);
  // Optional provision keys must remain readable before their schema is installed.
  assert.equal(new URLSearchParams(itemQueries[1][3]).get('$expand'), 'fields');
  assert.deepEqual(itemQueries.slice(1).map(([, , , , options]) => options), [
    { pageNumber: 1, maxPages: 100 },
    { pageNumber: 2, maxPages: 100, cursor: "payroll-next" },
  ]);
  assert.ok(calls.every(([operation]) => ["resolveList", "getItemsPage"].includes(operation)));
});

test("relatório usa consulta filtrada quando disponível sem percorrer uma lista grande", async () => {
  const calls = [];
  const data = galleryData.createHrPayrollGalleryData({ repository: {
    async getColumns() { return [{ name: 'VALORUNITARIO', number: {} }, { name: 'QUANTIDADE', number: {} }]; },
    async getItem(_site, _list, id) { return { id, fields: { VALORUNITARIO: 1200, QUANTIDADE: 1 } }; },
    async resolveList() { return { status: "resolved", id: "list-FOLHAPGTO" }; },
    async getItemsPage(_site, _list, query, options) {
      calls.push({ query, options });
      if (!query.includes("$filter=fields/IDFOLHA eq 3")) {
        throw new Error("A varredura completa excederia o limite da lista.");
      }
      return { items: [{ id: "81", fields: {
        IDFOLHA: 3, FORNECEDOR: "EDGAR", TIPOPGTO: "SALÁRIO",
        VALORUNITARIO: 1200, QTD: 1, DATA: "2026-09-28T00:00:00Z", IDLANCAMENTO: 3456,
      } }], hasMore: false };
    },
  } });

  const rows = await data.loadPaymentsForPayrollId("3");

  assert.deepEqual(rows.map(row => row.id), ["81"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers?.Prefer, "HonorNonIndexedQueriesWarningMayFailRandomly");
});

test("relatório recusa IDFOLHA inválido antes de consultar o SharePoint", async () => {
  let requests = 0;
  const data = galleryData.createHrPayrollGalleryData({ repository: {
    async resolveList() { requests += 1; return { status: "resolved", id: "list" }; },
    async getItemsPage() { requests += 1; return { items: [], hasMore: false }; },
  } });

  await assert.rejects(data.loadPaymentsForPayrollId("12 or fields/IDFOLHA eq 3"), /IDFOLHA/i);
  assert.equal(requests, 0);
});

test("carrega a lista Screen10 autenticada, percorre páginas e normaliza os campos dos pedidos", async () => {
  const { repository, calls } = repositoryHarness();
  const signal = new AbortController().signal;
  const gallery = createOrdersGalleryData({ repository });

  const snapshot = await gallery.loadSnapshot({ signal });

  assert.equal(snapshot.listName, "NOTASPENDENTES");
  assert.equal(snapshot.rows.length, 3);
  assert.deepEqual(snapshot.rows.map(row => row.id), ["320", "319", "318"]);
  assert.equal(snapshot.rows[0].fields.FORNECEDOR, "COFER");
  assert.equal(snapshot.rows[0].fields["NOTA FISCAL"], "NF-55");
  assert.equal(snapshot.rows[0].fields.VALORTOTAL, 765.6);
  assert.equal(snapshot.rows[0].fields["Criado por"], "Bernardo Notini");
  assert.equal(snapshot.rows[0].hasAttachments, true);
  assert.equal(snapshot.rows[2].hasAttachments, false);
  assert.equal(calls.filter(([name]) => name === "getItemsPage").length, 2);
  assert.equal(calls[0][1], "personal");
  assert.deepEqual(calls[0][2], ["NOTASPENDENTES"]);
  assert.equal(calls[1][1], "personal");
  assert.equal(calls[1][2], "list-notas");
  assert.equal(calls[1][4].signal, signal);
});

test("busca o cabeçalho NOTASPENDENTES diretamente pelo ID em vez de paginar a lista", async () => {
  const calls = [];
  const repository = {
    async resolveList(...args) { calls.push(["resolveList", ...args]); return { status: "resolved", id: "list-notas" }; },
    async getItem(...args) {
      calls.push(["getItem", ...args]);
      return { id: "338", fields: { FORNECEDOR: "EDGAR", VALORTOTAL: 905, STATUS: "PENDENTE AUDITORIA" } };
    },
    async getItemsPage(...args) { calls.push(["getItemsPage", ...args]); return { items: [], hasMore: false }; },
  };
  const data = createOrdersGalleryData({ repository });
  const signal = new AbortController().signal;

  assert.equal(typeof data.loadItem, "function");
  const item = await data.loadItem("338", { signal });

  assert.deepEqual(item, {
    id: "338", fields: { FORNECEDOR: "EDGAR", VALORTOTAL: 905, STATUS: "PENDENTE AUDITORIA" }, hasAttachments: null,
  });
  assert.deepEqual(calls, [
    ["resolveList", "personal", ["NOTASPENDENTES"], { signal }],
    ["getItem", "personal", "list-notas", "338", "$expand=fields", { signal }],
  ]);
});

test("edita um pedido usando o ETag atual e devolve o item atualizado", async () => {
  const calls = [];
  const repository = {
    async resolveList(...args) { calls.push(["resolveList", ...args]); return { status: "resolved", id: "list-notas" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
    async getItem(...args) {
      calls.push(["getItem", ...args]);
      return { id: "320", eTag: '"320,4"', fields: { FORNECEDOR: "COFER" } };
    },
    async updateItem(...args) {
      calls.push(["updateItem", ...args]);
      return { id: "320", eTag: '"320,5"', fields: { FORNECEDOR: "NOVO FORNECEDOR" } };
    },
  };
  const data = createOrdersGalleryData({ repository });

  const updated = await data.updateItem("320", { FORNECEDOR: "NOVO FORNECEDOR" });

  assert.deepEqual(updated, { id: "320", eTag: '"320,5"', fields: { FORNECEDOR: "NOVO FORNECEDOR" }, hasAttachments: null });
  assert.deepEqual(calls.slice(0, 3), [
    ["resolveList", "personal", ["NOTASPENDENTES"], {}],
    ["getItem", "personal", "list-notas", "320", "$expand=fields"],
    ["updateItem", "personal", "list-notas", "320", { FORNECEDOR: "NOVO FORNECEDOR" }, { eTag: '"320,4"' }],
  ]);
  assert.equal(calls[2][5].eTag, '"320,4"');
});

test("exclui um pedido usando o ETag atual", async () => {
  const calls = [];
  const repository = {
    async resolveList() { return { status: "resolved", id: "list-notas" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
    async getItem(...args) {
      calls.push(["getItem", ...args]);
      return { id: "320", eTag: '"320,7"', fields: { FORNECEDOR: "COFER" } };
    },
    async deleteItem(...args) { calls.push(["deleteItem", ...args]); return undefined; },
  };
  const data = createOrdersGalleryData({ repository });

  await data.deleteItem("320");

  assert.deepEqual(calls[1].slice(0, 4), ["deleteItem", "personal", "list-notas", "320"]);
  assert.equal(calls[1][4].eTag, '"320,7"');
});

test("muta pedidos no siteKey configurado, não no site padrão", async () => {
  const calls = [];
  const repository = {
    async resolveList(...args) { calls.push(["resolveList", ...args]); return { status: "resolved", id: "list-notas" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
    async getItem(...args) { calls.push(["getItem", ...args]); return { id: "320", eTag: '"320,8"', fields: {} }; },
    async updateItem(...args) { calls.push(["updateItem", ...args]); return { id: "320", eTag: '"320,9"', fields: {} }; },
    async deleteItem(...args) { calls.push(["deleteItem", ...args]); },
  };
  const data = createOrdersGalleryData({ repository, siteKey: "shared" });

  await data.updateItem("320", { STATUS: "APROVADO" });
  await data.deleteItem("320");

  assert.equal(calls[0][1], "shared");
  assert.equal(calls[1][1], "shared");
  assert.equal(calls[2][1], "shared");
  assert.equal(calls[3][1], "shared");
});

test("pedido ausente retorna vazio na consulta pontual, mas outros erros SharePoint continuam visíveis", async () => {
  const data = createOrdersGalleryData({ repository: {
    async resolveList() { return { status: "resolved", id: "list-notas" }; },
    async getItem(_site, _list, id) {
      if (id === "338") throw Object.assign(new Error("Item ausente"), { status: 404 });
      throw new Error("Falha de rede");
    },
    async getItemsPage() { return { items: [], hasMore: false }; },
  } });

  assert.equal(await data.loadItem("338"), null);
  await assert.rejects(data.loadItem("339"), /Falha de rede/);
});

test("filtra LANCAMENTOS por AGRUPAR no SharePoint e pagina somente as linhas correspondentes", async () => {
  assert.equal(typeof galleryData.createLaunchClusterData, "function", "a leitura delegável de AGRUPAR precisa estar disponível");
  const calls = [];
  const signal = new AbortController().signal;
  const pages = [
    { items: [
      { id: "3451", fields: { AGRUPAR: "338", FORNECEDOR: "EDGAR", "VALOR TOTAL": 905 } },
      { id: "3450", fields: { AGRUPAR: "339", FORNECEDOR: "OUTRO" } },
    ], nextLink: "launch-next", hasMore: true },
    { items: [{ id: "3449", fields: { AGRUPAR: "338", FORNECEDOR: "EDGAR", "VALOR TOTAL": 100 } }], nextLink: "", hasMore: false },
  ];
  const repository = {
    async resolveList(...args) { calls.push(["resolveList", ...args]); return { status: "resolved", id: "list-lancamentos" }; },
    async getItemsPage(...args) { calls.push(["getItemsPage", ...args]); return pages.shift(); },
  };
  const data = galleryData.createLaunchClusterData({ repository });

  const rows = await data.loadGroup("338", { signal });

  assert.deepEqual(rows.map(row => row.id), ["3451", "3449"]);
  assert.deepEqual(calls, [
    ["resolveList", "personal", ["LANCAMENTOS"], { signal }],
    ["getItemsPage", "personal", "list-lancamentos", "$select=id&$expand=fields($select=AGRUPAR,UN,field_2,field_3,field_4,field_5,field_7,field_8,field_9,field_10,field_14,field_19)&$filter=fields/AGRUPAR eq '338'&$top=100", { pageNumber: 1, maxPages: 100, headers: { Prefer: "HonorNonIndexedQueriesWarningMayFailRandomly" }, signal }],
    ["getItemsPage", "personal", "list-lancamentos", "$select=id&$expand=fields($select=AGRUPAR,UN,field_2,field_3,field_4,field_5,field_7,field_8,field_9,field_10,field_14,field_19)&$filter=fields/AGRUPAR eq '338'&$top=100", { pageNumber: 2, maxPages: 100, cursor: "launch-next", headers: { Prefer: "HonorNonIndexedQueriesWarningMayFailRandomly" }, signal }],
  ]);
});

test("pedido agrupado traduz os nomes internos de LANCAMENTOS sem consultar cada item novamente", async () => {
  const calls = [];
  const data = galleryData.createLaunchClusterData({ repository: {
    async resolveList() { return { status: "resolved", id: "list-lancamentos" }; },
    async getItemsPage(_site, _list, query) {
      calls.push(query);
      return { items: [{ id: "3479", fields: {
        AGRUPAR: "348", field_2: "2026-09-30", field_5: "JOSÉ GERALDO DOS SANTOS",
        field_7: "PEDREIRO", field_8: 2, field_9: 250, field_10: 0,
        field_14: "DINHEIRO", field_19: "PEDIDO EMPENHADO", UN: "DIÁRIA",
      } }], hasMore: false };
    },
    async getItem() { throw new Error("O agrupamento completo não deve consultar cada item."); },
  } });

  const rows = await data.loadGroup("348");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].fields.DATA, "2026-09-30");
  assert.equal(rows[0].fields.FORNECEDOR, "JOSÉ GERALDO DOS SANTOS");
  assert.equal(rows[0].fields.PRODUTO, "PEDREIRO");
  assert.equal(rows[0].fields.QUANTIDADE, 2);
  assert.equal(rows[0].fields["VALOR UNITÁRIO"], 250);
  assert.equal(rows[0].fields.FRETE, 0);
  assert.equal(rows[0].fields.CONTA, "DINHEIRO");
  assert.equal(rows[0].fields["CONCLUÍDO"], "PEDIDO EMPENHADO");
  assert.match(calls[0], /fields\(\$select=.*field_9/);
});

test("recusa valores de AGRUPAR que não são IDs numéricos antes de consultar o SharePoint", async () => {
  assert.equal(typeof galleryData.createLaunchClusterData, "function", "a leitura delegável de AGRUPAR precisa estar disponível");
  const calls = [];
  const data = galleryData.createLaunchClusterData({ repository: {
    async resolveList(...args) { calls.push(args); return { status: "resolved", id: "list-lancamentos" }; },
    async getItemsPage(...args) { calls.push(args); return { items: [], hasMore: false }; },
  } });

  await assert.rejects(data.loadGroup("338' or ID ne 0"), /AGRUPAR|ID/i);
  assert.deepEqual(calls, []);
});

test("reabrir popup após cancelar descoberta de LANCAMENTOS não reutiliza promessa abortada", async () => {
  const firstController = new AbortController();
  const secondController = new AbortController();
  let discoveryStarted;
  const started = new Promise(resolve => { discoveryStarted = resolve; });
  let resolves = 0;
  let pageReads = 0;
  const data = galleryData.createLaunchClusterData({ repository: {
    resolveList(_site, _aliases, { signal } = {}) {
      resolves += 1;
      if (resolves === 1) return new Promise((resolve, reject) => {
        discoveryStarted();
        signal.addEventListener("abort", () => reject(signal.reason || new DOMException("Cancelado", "AbortError")), { once: true });
      });
      return Promise.resolve({ status: "resolved", id: "list-lancamentos" });
    },
    async getItemsPage() {
      pageReads += 1;
      return { items: [{ id: "3451", fields: { AGRUPAR: "338" } }], hasMore: false };
    },
  } });

  const first = data.loadGroup("338", { signal: firstController.signal });
  await started;
  firstController.abort();
  const reopened = data.loadGroup("338", { signal: secondController.signal });

  await assert.rejects(first, error => error.name === "AbortError");
  assert.deepEqual((await reopened).map(item => item.id), ["3451"]);
  assert.equal(resolves, 2);
  assert.equal(pageReads, 1);
});

test("integra o popup ao Graph e envia Prefer apenas no filtro OData não indexado de AGRUPAR", async () => {
  const scopes = [];
  const urls = [];
  const requests = [];
  const tokenProvider = async requested => { scopes.push(requested); return "sharepoint-token"; };
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url));
    urls.push(parsed);
    requests.push({ url: parsed, headers: init.headers || {} });
    if (parsed.pathname.includes("/sites/energeticaltda-my.sharepoint.com:")) {
      return Response.json({ id: "site-personal" });
    }
    if (parsed.pathname.endsWith("/lists") && !parsed.pathname.includes("/items")) {
      return Response.json({ value: [
        { id: "list-notas", displayName: "NOTASPENDENTES", list: { template: "genericList" } },
        { id: "list-lancamentos", displayName: "LANCAMENTOS", list: { template: "genericList" } },
      ] });
    }
    if (parsed.pathname.endsWith("/lists/list-notas/items/338")) {
      return Response.json({ id: "338", fields: { FORNECEDOR: "EDGAR", VALORTOTAL: 905 } });
    }
    if (parsed.pathname.endsWith("/lists/list-lancamentos/items")) {
      assert.equal(parsed.searchParams.get("$filter"), "fields/AGRUPAR eq '338'");
      assert.equal(parsed.searchParams.get("$top"), "100");
      assert.equal(init.headers?.Prefer, "HonorNonIndexedQueriesWarningMayFailRandomly");
      return Response.json({ value: [{ id: "3451", fields: { AGRUPAR: "338", FORNECEDOR: "EDGAR" } }] });
    }
    throw new Error(`URL Graph inesperada: ${parsed.pathname}${parsed.search}`);
  };
  const data = createOrdersGalleryData({ tokenProvider, fetchImpl });

  const order = await data.loadItem("338");
  const launches = await data.loadLaunchGroup("338");

  assert.equal(order.id, "338");
  assert.deepEqual(launches.map(item => item.id), ["3451"]);
  assert.ok(scopes.length > 0);
  assert.ok(scopes.every(requested => requested.includes("Sites.Read.All")));
  assert.ok(urls.some(url => url.pathname.endsWith("/lists/list-notas/items/338")));
  assert.ok(urls.some(url => url.searchParams.get("$filter") === "fields/AGRUPAR eq '338'"));
  assert.equal(requests.find(request => request.url.pathname.endsWith("/lists/list-notas/items/338"))?.headers?.Prefer, undefined);
});

test("lista e baixa anexos do pedido usando a API SharePoint com o ID do item", async () => {
  const { repository, calls } = repositoryHarness();
  const gallery = createOrdersGalleryData({ repository });

  const attachments = await gallery.listAttachments("320");
  const file = await gallery.downloadAttachment("320", "pedido.pdf");

  assert.deepEqual(attachments.map(({ fileName, mimeType, size }) => ({ fileName, mimeType, size })), [
    { fileName: "pedido.pdf", mimeType: "application/pdf", size: 2048 },
    { fileName: "foto.jpg", mimeType: "image/jpeg", size: 4096 },
  ]);
  assert.equal(file.type, "application/pdf");
  assert.equal(file.size, 5);
  assert.deepEqual(calls.filter(([name]) => name === "listAttachments")[0].slice(1, 4), ["personal", "list-notas", "320"]);
  assert.deepEqual(calls.filter(([name]) => name === "downloadAttachment")[0].slice(1, 5), ["personal", "list-notas", "320", "pedido.pdf"]);
});

test("atualiza somente a data prevista da provisão com o ETag atual", async () => {
  const calls = [];
  const row = { id: "306", eTag: "etag-306", fields: { FORNECEDOR: "DIBRITA", DESCRITIVOPROVISAO: "" } };
  const repository = {
    async resolveList(...args) { calls.push(["resolveList", ...args]); return { status: "resolved", id: "list-provisions" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
    async getItem(...args) { calls.push(["getItem", ...args]); return structuredClone(row); },
    async getColumns(...args) { calls.push(["getColumns", ...args]); return [
      { name: "Title", displayName: "Título", readOnly: false },
      { name: "Data_x0020_Previsto_x0020_PGTO", displayName: "DATA PREVISTO PGTO", dateTime: {}, readOnly: false },
      { name: "DESCRITIVOPROVISAO", text: {}, readOnly: false },
      { name: "STATUS", displayName: "STATUS", readOnly: false },
    ]; },
    async updateItem(...args) { calls.push(["updateItem", ...args]); Object.assign(row.fields, args[3]); row.eTag = "etag-307"; return structuredClone(row); },
  };
  const data = createPendingProvisionAttachmentsData({ repository });

  await data.updateDueDate("306", "2026-10-07");

  const update = calls.find(([name]) => name === "updateItem");
  assert.deepEqual(update.slice(1, 4), ["personal", "list-provisions", "306"]);
  assert.deepEqual(Object.keys(update[4]), ["Data_x0020_Previsto_x0020_PGTO"]);
  assert.match(update[4].Data_x0020_Previsto_x0020_PGTO, /^2026-10-07T/);
  assert.equal(update[5].eTag, "etag-306");
});

test("recusa datas impossíveis e nunca atualiza sem ETag", async () => {
  let updates = 0;
  const repository = {
    async resolveList() { return { status: "resolved", id: "list-provisions" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
    async getItem() { return { id: "306", fields: {} }; },
    async getColumns() { return [{ name: "DATA_PREVISTO_PGTO", displayName: "Data Previsto Pgto", readOnly: false }]; },
    async updateItem() { updates += 1; },
  };
  const data = createPendingProvisionAttachmentsData({ repository });

  await assert.rejects(data.updateDueDate("306", "2026-02-29"), /data/i);
  await assert.rejects(data.updateDueDate("306", "2026-10-07"), /ETag|versão/i);
  await assert.rejects(data.updateDueDate("../306", "2026-10-07"), /ID/i);
  assert.equal(updates, 0);
});

test("upload da provisão invalida o cache de anexos e permite reler do SharePoint", async () => {
  let listed = 0;
  const calls = [];
  const repository = {
    async resolveList() { return { status: "resolved", id: "list-provisions" }; },
    async getItemsPage() { return { items: [], hasMore: false }; },
    async listAttachments(...args) { calls.push(["listAttachments", ...args]); listed += 1; return listed === 1 ? [] : [{ name: "novo.pdf", size: 12 }]; },
    async uploadAttachment(...args) { calls.push(["uploadAttachment", ...args]); return { name: "novo.pdf" }; },
  };
  const data = createPendingProvisionAttachmentsData({ repository });
  const file = new File(["conteúdo"], "novo.pdf", { type: "application/pdf" });

  assert.deepEqual(await data.listAttachments("306"), []);
  await data.uploadAttachment("306", file);
  const refreshed = await data.listAttachments("306");

  assert.equal(refreshed[0].fileName, "novo.pdf");
  assert.equal(calls.filter(([name]) => name === "listAttachments").length, 2);
  assert.deepEqual(calls.find(([name]) => name === "uploadAttachment").slice(1, 4), ["personal", "list-provisions", "306"]);
  assert.equal(calls.find(([name]) => name === "uploadAttachment")[4], file);
});

test("não inventa uma lista nem vaza erro interno quando NOTASPENDENTES não existe", async () => {
  const { repository } = repositoryHarness({
    async resolveList() { return { status: "missing", aliases: ["NOTASPENDENTES"] }; },
  });
  const gallery = createOrdersGalleryData({ repository });

  await assert.rejects(gallery.loadSnapshot(), error => {
    assert.ok(error instanceof OrdersGalleryDataError);
    assert.equal(error.code, "orders_list_missing");
    assert.match(error.message, /NOTASPENDENTES/);
    assert.doesNotMatch(error.message, /stack|token|https?:/i);
    return true;
  });
});

test("mantém presença de anexos desconhecida quando Graph não informa essa coluna", async () => {
  const { repository } = repositoryHarness({
    async getItemsPage() { return { items: [{ id: "400", fields: { FORNECEDOR: "COFER" } }], hasMore: false }; },
  });
  const gallery = createOrdersGalleryData({ repository });
  const snapshot = await gallery.loadSnapshot();
  assert.equal(snapshot.rows[0].hasAttachments, null);
});

test("usa o autor humano do item antes do campo SharePoint e não exibe a conta técnica", async () => {
  const { repository } = repositoryHarness({
    async getItemsPage() {
      return { items: [
        {
          id: "401",
          createdBy: { user: { displayName: "Bernardo Notini" } },
          lastModifiedBy: { user: { displayName: "Ana Souza" } },
          fields: { "Criado por": "SharePoint App", "Modificado por": "SharePoint App" },
        },
        {
          id: "402",
          createdBy: { application: { displayName: "SharePoint App" } },
          fields: { "Criado por": 1073741822 },
        },
        {
          id: "403",
          createdBy: { user: { id: "user-403" } },
          fields: { "Criado por": "Rafael Gontijo" },
        },
      ], hasMore: false };
    },
  });
  const gallery = createOrdersGalleryData({ repository });
  const snapshot = await gallery.loadSnapshot();

  assert.equal(snapshot.rows.find(row => row.id === "401").fields["Criado por"], "Bernardo Notini");
  assert.equal(snapshot.rows.find(row => row.id === "401").fields["Modificado por"], "Ana Souza");
  assert.equal(snapshot.rows.find(row => row.id === "402").fields["Criado por"], "Usuário não identificado");
  assert.equal(snapshot.rows.find(row => row.id === "403").fields["Criado por"], "Rafael Gontijo");
});

test("usa Graph Sites.Read.All para listar itens pela origem SharePoint configurada", async () => {
  const requestedScopes = [];
  const tokenProvider = async scopes => { requestedScopes.push(scopes); return "test-token"; };
  const fetchImpl = async url => {
    const value = String(url);
    if (value.includes("/sites/energeticaltda-my.sharepoint.com:")) return Response.json({ id: "site-personal" });
    if (value.includes("/lists?") && !value.includes("/items?")) return Response.json({ value: [{ id: "list-notas", displayName: "NOTASPENDENTES", list: { template: "genericList" } }] });
    if (value.includes("/lists/list-notas/items?")) return Response.json({ value: [{ id: "320", fields: { FORNECEDOR: "COFER" } }] });
    throw new Error(`Unexpected URL: ${value}`);
  };
  const gallery = createOrdersGalleryData({ tokenProvider, fetchImpl });

  const snapshot = await gallery.loadSnapshot();

  assert.equal(snapshot.rows[0].fields.FORNECEDOR, "COFER");
  assert.ok(requestedScopes.length > 0);
  assert.ok(requestedScopes.every(scopes => scopes.includes("Sites.Read.All")));
});

test('exporta uma página em branco por empreiteiro ativo, mesmo sem folha cadastrada', async () => {
  const { readFile } = await import('node:fs/promises');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const supplier = (id, CADASTRO, STATUS = 'ATIVO', EMPREITEIRO = 'SIM', FILIAL = '') =>
    ({ id, fields: { CADASTRO, STATUS, EMPREITEIRO, FILIAL } });
  const data = galleryData.createHrPayrollGalleryData({
    loadHoleriteLogo: () => readFile(new URL('../../../assets/logo-energetica-oficial.png', import.meta.url)),
    repository: {
      async resolveList(_site, aliases) {
        assert.deepEqual(aliases, ['FORNECEDORES']);
        return { id: 'suppliers' };
      },
      async getColumns(_site, list) {
        assert.equal(list, 'suppliers');
        return ['CADASTRO', 'STATUS', 'EMPREITEIRO', 'FILIAL'].map(name => ({ name }));
      },
      async getItemsPage(_site, list, _query, { cursor }) {
        assert.equal(list, 'suppliers');
        return cursor
          ? { items: [supplier('4', 'Bruno'), supplier('5', 'Carla')], hasMore: false }
          : { items: [supplier('1', 'Ána', ' ativo ', 'Sim', 'Matriz'),
            supplier('2', 'Inativo', 'INATIVO'), supplier('3', 'Comum', 'ATIVO', 'NÃO')],
            hasMore: true, nextLink: 'page-2' };
      },
    },
  });
  const suppliers = await data.loadBlankPayslipSuppliers();
  assert.deepEqual(suppliers.map(({ id }) => id), ['1', '4', '5']);
  const file = await data.downloadBlankPayslips([suppliers[0], suppliers[2]]);
  assert.equal(file.type, 'application/pdf');
  const loading = getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
  const pdf = await loading.promise;
  try {
    assert.equal(pdf.numPages, 2);
    for (const [index, name] of ['Ána', 'Carla'].entries()) {
      const text = (await (await pdf.getPage(index + 1)).getTextContent()).items.map(({ str }) => str).join(' ');
      assert.equal(text.split(name).length, 3);
      assert.match(text, /1ª VIA.*2ª VIA/i);
      assert.match(text, /Semana.*Data da folha.*Rubrica.*Valor unitário.*Total/i);
      assert.doesNotMatch(text, /\b\d{2}\/\d{2}\/\d{4}\b|R\$|\d+,\d{2}|Bruno/);
    }
  } finally { await loading.destroy(); }
});
