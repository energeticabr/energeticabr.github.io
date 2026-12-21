import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

import { createRegistrationGalleryData } from "../src/chat/registration-gallery-data.js";
import { createRegistrationGallery } from "../src/ui/registration-gallery-view.js";

const cases = [
  ["presenceDescriptions", "DESCRITIVOPRESENCA", "G17- HISTÓRICODEMONSTRATIVOPRESENCA", "FORNECEDOR"],
  ["group", "CADASTROGRUPO", "G10- HISTÓRICO GRUPO", "GRUPO"],
  ["family", "CADASTRO FAMÍLIA_1", "G8- HISTÓRICO FAMÍLIA", "FAMÍLIA"],
  ["subfamily", "CADASTROSUBFAMÍLIA", "G35- HISTÓRICO SUBFAMÍLIA", "SUBFAMÍLIAS CADASTRADAS"],
  ["product", "CADASTROPRODUTO", "G38- HISTÓRICO PRODUTO", "PRODUTO"],
  ["documents", "DOCUMENTOS_1", "G47- HISTÓRICO DOCUMENTOS COMERCIAL_1", "TIPODOCUMENTO"],
];

test("Galeria de presenças mostra descritivos e ações de editar e deletar", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const opened = [];
  const gallery = createRegistrationGallery({ document: doc, kind: "presenceDescriptions", data: {
    async loadSnapshot() { return { rows: [{ id: "2249", fields: {
      FORNECEDOR: "LUIZ BERNARDO DOS SANTOS", DATA: "2026-10-13T00:00:00-03:00",
      FILIAL: "004 - EDIFÍCIO XAVANTE", ATIVIDADEEXECUTADA: "ALVENARIA",
      IDDESCRITIVOETAPA: "17", PRESENCA: "PRESENTE", STATUS: "PENDENTE PGTO",
    } }] }; },
    async listAttachments() { return [{ fileName: "comprovante.pdf" }]; },
    downloadAttachment(id, name) { return `${id}/${name}`; },
  }, openMediaCollection(items) { opened.push(items); } });
  await gallery.open();
  const card = doc.querySelector('[data-registration-row="2249"]');
  assert.match(card.textContent, /LUIZ BERNARDO DOS SANTOS/);
  assert.match(card.textContent, /13\/10\/2026/);
  assert.match(card.textContent, /ALVENARIA/);
  assert.ok(card.querySelector('[data-gallery-action="edit"]'));
  assert.ok(card.querySelector('[data-gallery-action="delete"]'));
  card.querySelector('[data-action="registration-attachments"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0].map(item => item.fileName), ['comprovante.pdf']);
  assert.equal(await opened[0][0].source({}), '2249/comprovante.pdf');
  gallery.destroy(); dom.window.close();
});

test("descritivo de presença usa o formulário G17 e exclusão condicional do próprio registro", async () => {
  const deletions = [];
  const data = createRegistrationGalleryData({ kind: "presenceDescriptions", repository: {
    async resolveList(_site, aliases) { assert.equal(aliases[0], "DESCRITIVOPRESENCA"); return { status: "resolved", id: "presence-list" }; },
    async getColumns() { return ["FORNECEDOR", "DATA", "STATUS"].map(name => ({ name, displayName: name, text: {} })); },
    async getItem(_site, list, id) { assert.equal(list, "presence-list"); return { id, eTag: '"v3"', fields: { FORNECEDOR: "LUIZ", STATUS: "PENDENTE" } }; },
    async deleteItem(...args) { deletions.push(args); },
  } });
  const context = await data.loadEditor("2249");
  assert.equal(context.contract.formVariant.formName, "Form20");
  await data.deleteItem("2249");
  assert.deepEqual(deletions, [["personal", "presence-list", "2249", { eTag: '"v3"' }]]);
});

for (const [kind, listName, screen, primaryField] of cases) {
  test(`${kind} consulta a lista do modelo PowerApps ${screen}`, async () => {
    const resolved = [];
    const repository = {
      async resolveList(site, aliases) { resolved.push([site, aliases]); return { status: "resolved", id: listName }; },
      async getItemsPage() { return { items: [{ id: "12", fields: { [primaryField]: "EXEMPLO", STATUS: "ATIVO" } }], hasMore: false }; },
    };
    const data = createRegistrationGalleryData({ kind, repository });
    const snapshot = await data.loadSnapshot();
    assert.equal(resolved[0][0], "personal");
    assert.equal(resolved[0][1][0], listName);
    assert.equal(snapshot.rows[0].fields[primaryField], "EXEMPLO");
    assert.equal(snapshot.rows[0].id, "12");
  });
}

test("Galeria de documentos segue os campos de consulta e filtros da G47", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const rows = [
    { id: "21", hasAttachments: true, fields: { TIPODOCUMENTO: "CONTRATO", TIPOHOMOLOGACAO: "HOMOLOGAÇÃO COMERCIAL", FILIAL: "001 - CENTRAL", IMOVEL: "LOJA A", ETAPA: "ESTRUTURA", PESSOARELACIONADA: "CLIENTE A", STATUS: "SUBMETIDO", DATASUBMETIDO: "2026-09-20T00:00:00Z", OBS: "Observação A" } },
    { id: "20", fields: { TIPODOCUMENTO: "NOTA", TIPOHOMOLOGACAO: "HOMOLOGAÇÃO FILIAL", FILIAL: "002 - NORTE", IMOVEL: "LOJA B", ETAPA: "ALVENARIA", PESSOARELACIONADA: "CLIENTE B", STATUS: "PENDENTE", OBS: "Observação B" } },
  ];
  const opened = [];
  const gallery = createRegistrationGallery({
    document: doc,
    kind: "documents",
    data: {
      async loadSnapshot() { return { rows }; },
      async listAttachments(id) { return id === "21" ? [{ fileName: "contrato.pdf" }] : []; },
      downloadAttachment(id, name) { return `${id}/${name}`; },
    },
    openMediaCollection(items) { opened.push(items); },
  });
  await gallery.open();

  assert.equal(doc.querySelector('[role="dialog"] h1').textContent, "GALERIA DOCUMENTOS");
  const filterDisclosure = doc.querySelector("details.rg-filters");
  assert.ok(filterDisclosure, "os filtros dos documentos devem ficar em um painel suspenso");
  assert.equal(filterDisclosure.open, false, "os filtros começam recolhidos");
  assert.equal(filterDisclosure.querySelector(".rg-toolbar"), doc.querySelector(".rg-toolbar"));
  assert.deepEqual([...doc.querySelectorAll("[data-filter-field]")].map(control => control.dataset.filterField), [
    "TIPOHOMOLOGACAO", "FILIAL", "IMOVEL", "ETAPA", "ID", "TIPODOCUMENTO", "PESSOARELACIONADA", "STATUS",
  ]);
  assert.match(doc.querySelector('[type="search"]').placeholder, /Pesquisar em todos os campos/);
  assert.equal(doc.querySelectorAll("[data-registration-row]").length, 2);
  const filialFilter = doc.querySelector('[data-filter-field="FILIAL"]');
  filialFilter.value = "001 - CENTRAL";
  filialFilter.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(doc.querySelectorAll("[data-registration-row]").length, 1);
  const attachmentButton = doc.querySelector('[data-action="registration-attachments"]');
  assert.ok(attachmentButton);
  const attachmentRail = doc.querySelector('[data-registration-row="21"] .rg-row-file');
  assert.ok(attachmentRail, "o ícone de anexos deve ficar na coluna lateral do cartão");
  assert.equal(attachmentButton, attachmentRail, "toda a faixa azul deve ser o botão de anexos");
  assert.equal(attachmentRail.querySelector(".rg-row-file__label").textContent, "ANEXOS");
  assert.equal(attachmentRail.querySelector(".rg-row-attachment").textContent, "📎");
  assert.equal(attachmentRail.querySelector(".rg-row-file__label").nextElementSibling, attachmentRail.querySelector(".rg-row-file__count"));
  assert.equal(doc.querySelectorAll('[data-registration-row="21"] [data-action="registration-attachments"]').length, 1);
  attachmentRail.querySelector(".rg-row-file__label").click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0].map(item => item.fileName), ['contrato.pdf']);
  assert.equal(await opened[0][0].source({}), '21/contrato.pdf');
  assert.match(doc.querySelector("[data-registration-row]").textContent, /Observação A/);
  assert.match(doc.querySelector("[data-registration-row]").textContent, /DATA SUBMETIDO\s*20\/09\/2026/);
  filialFilter.value = "";
  filialFilter.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  doc.querySelector('[data-registration-row="20"] [data-action="registration-attachments"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(doc.querySelector(".rg-feedback").textContent, /documento 20 não possui anexos/i);
  const css = readFileSync(new URL("../src/ui/registration-gallery.css", import.meta.url), "utf8");
  assert.match(css, /\.rg-row-layout\s*\{[^}]*align-items:\s*stretch/s);
  assert.match(css, /\.rg-row-file\s*\{[^}]*background:\s*#e6f0f7/s);
  assert.match(css, /\.rg-row-attachment\s*\{[^}]*border:\s*0/s);
  gallery.destroy();
  dom.window.close();
});

test("Galeria de documentos organiza os dados em tabela, destaca status, agrupa datas e mostra autor e quantidade de anexos", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const rows = [
    {
      id: "292",
      hasAttachments: true,
      createdBy: { user: { displayName: "Bernardo Notini" } },
      fields: {
        PESSOARELACIONADA: "MAURICIO HONORATO DE SOUZA",
        STATUS: "SUBMETIDO",
        FILIAL: "004 - EDIFÍCIO XAVANTE",
        IMOVEL: "TODOS",
        TIPODOCUMENTO: "COMPROVANTE PAGAMENTO",
        TIPOHOMOLOGACAO: "HOMOLOGAÇÃO COMERCIAL",
        DATA: "2026-09-24T03:00:00Z",
        DATAVALIDADE: "2026-10-01T03:00:00Z",
        DATASUBMETIDO: "2026-09-25T03:00:00Z",
        "Criado": "2026-09-25T12:00:00Z",
        "Criado por": "SharePoint App",
        "Modificado": "2026-09-26T12:00:00Z",
        "Modificado por": "SharePoint App",
        OBS: "Forma de pagamento: dinheiro",
      },
    },
    { id: "291", hasAttachments: false, fields: { PESSOARELACIONADA: "PESSOA PENDENTE", STATUS: "PENDENTE", FILIAL: "001 - CENTRAL" } },
    { id: "290", hasAttachments: false, fields: { PESSOARELACIONADA: "PESSOA NÃO SUBMETIDA", STATUS: "NÃO SUBMETIDO", FILIAL: "001 - CENTRAL" } },
  ];
  const calls = [];
  const gallery = createRegistrationGallery({
    document: doc,
    kind: "documents",
    data: {
      async loadSnapshot() { return { rows }; },
      async listAttachments(id) { calls.push(id); return [{ fileName: "um.pdf" }, { fileName: "dois.pdf" }]; },
      downloadAttachment(id, name) { return `${id}/${name}`; },
    },
  });

  await gallery.open();
  await new Promise(resolve => setImmediate(resolve));

  const submitted = doc.querySelector('[data-registration-row="292"]');
  const pending = doc.querySelector('[data-registration-row="291"]');
  assert.equal(submitted.querySelector(".rg-document-id").textContent, "ID 292");
  assert.equal(submitted.querySelector(".rg-document-status").textContent, "SUBMETIDO");
  assert.ok(submitted.querySelector(".rg-document-status--submitted"));
  assert.equal(pending.querySelector(".rg-document-status").textContent, "PENDENTE");
  assert.ok(pending.querySelector(".rg-document-status--pending"));
  const notSubmitted = doc.querySelector('[data-registration-row="290"] .rg-document-status');
  assert.equal(notSubmitted.textContent, "NÃO SUBMETIDO");
  assert.equal(notSubmitted.classList.contains("rg-document-status--submitted"), false);
  assert.equal(submitted.querySelector('[data-field="FILIAL"] dd').textContent, "004 - EDIFÍCIO XAVANTE (TODOS)");
  assert.equal(submitted.querySelector('[data-field="IMOVEL"]'), null);
  assert.equal(submitted.querySelector('[data-field="Criado por"] dd').textContent, "Bernardo Notini");
  assert.equal(submitted.querySelector('[data-field="Modificado por"] dd').textContent, "Usuário não identificado");
  assert.match(submitted.querySelector('.rg-document-dates').textContent, /DATA\s*24\/09\/2026/);
  assert.match(submitted.querySelector('.rg-document-dates').textContent, /DATA DE VALIDADE\s*01\/10\/2026/);
  assert.match(submitted.querySelector('.rg-document-dates').textContent, /DATA SUBMETIDO\s*25\/09\/2026/);
  assert.ok(submitted.querySelector('.rg-document-date--created'));
  assert.ok(submitted.querySelector('.rg-document-date--modified'));
  const dataCells = [...submitted.querySelectorAll('.rg-document-table > .rg-detail')];
  assert.equal(dataCells.at(-1).dataset.field, "OBS");
  assert.equal(submitted.querySelector('.rg-row-file__label').textContent, "ANEXOS");
  assert.equal(submitted.querySelector('.rg-row-file__count').textContent, "2 anexos");
  const cardSections = [...submitted.querySelector('.rg-document-table').children];
  assert.equal(cardSections[0].className, "rg-document-dates", "as datas aparecem primeiro");
  assert.deepEqual(cardSections.slice(1).map(node => node.dataset.field), [
    "STATUS", "FILIAL", "TIPODOCUMENTO", "TIPOHOMOLOGACAO", "Criado por", "Modificado por", "OBS",
  ]);
  assert.equal(submitted.querySelector('.rg-document-date-grid').children.length, 5);
  assert.equal(submitted.querySelector('[data-field="STATUS"] .rg-detail__icon').textContent, "✓");
  assert.equal(pending.querySelector('[data-field="STATUS"] .rg-detail__icon').textContent, "!");
  assert.equal(submitted.querySelector('[data-field="TIPODOCUMENTO"] .rg-detail__icon').textContent, "▤");
  assert.equal(submitted.querySelector('.rg-document-dates-title-icon').textContent, "▣");
  assert.equal(submitted.querySelector('[data-field="Criado por"]').classList.contains('rg-detail--wide'), false);
  assert.equal(submitted.querySelector('[data-field="Modificado por"]').classList.contains('rg-detail--wide'), true);
  assert.deepEqual(calls, ["292"]);

  gallery.destroy();
  dom.window.close();
});

test("galeria informa quantidade indisponível quando o serviço de anexos não existe", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  const gallery = createRegistrationGallery({
    document: doc,
    kind: "documents",
    data: { async loadSnapshot() { return { rows: [{ id: "293", hasAttachments: true, fields: { TIPODOCUMENTO: "CONTRATO" } }] }; } },
  });

  await gallery.open();

  assert.equal(doc.querySelector('[data-registration-row="293"] .rg-row-file__count').textContent, "Quantidade indisponível");
  gallery.destroy();
  dom.window.close();
});

test("galeria exibe registros, filtra pelo nome e permite voltar", async () => {
  const dom = new JSDOM("<!doctype html><body><button id='origin'>Abrir</button></body>");
  const doc = dom.window.document;
  const gallery = createRegistrationGallery({
    document: doc,
    kind: "family",
    data: { async loadSnapshot() { return { rows: [
      { id: "1", fields: { "FAMÍLIA": "ELÉTRICA", GRUPO: "MATERIAL", STATUS: "ATIVO" } },
      { id: "2", fields: { "FAMÍLIA": "HIDRÁULICA", GRUPO: "MATERIAL", STATUS: "BLOQUEADO" } },
    ] }; } },
  });
  await gallery.open();
  assert.equal(doc.querySelector('[role="dialog"] h1').textContent, "GALERIA FAMÍLIA");
  assert.equal(doc.querySelector("details.rg-filters")?.open, false, "filtros de cadastro também começam recolhidos");
  assert.equal(doc.querySelector('[role="dialog"] select').value, "ATIVO");
  assert.equal(doc.querySelectorAll("[data-registration-row]").length, 1);
  const status = doc.querySelector('[role="dialog"] select');
  status.value = "";
  status.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(doc.querySelectorAll("[data-registration-row]").length, 2);
  const search = doc.querySelector('[type="search"]');
  search.value = "HIDRÁULICA";
  search.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(doc.querySelectorAll("[data-registration-row]").length, 1);
  assert.match(doc.querySelector("[data-registration-row]").textContent, /HIDRÁULICA/);
  doc.querySelector('[data-action="registration-close"]').click();
  assert.equal(doc.querySelector('[role="dialog"]').hidden, true);
  gallery.destroy();
  dom.window.close();
});

test("falha ao atualizar mantém aviso de erro e reinicia paginação", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const doc = dom.window.document;
  let fails = false;
  const gallery = createRegistrationGallery({ document: doc, kind: "group", data: {
    async loadSnapshot() {
      if (fails) throw new Error("offline");
      return { rows: Array.from({ length: 25 }, (_, index) => ({ id: String(index + 1), fields: { Title: `GRUPO ${index + 1}` } })) };
    },
  } });
  await gallery.open();
  const [previous, next] = doc.querySelectorAll(".rg-pagination button");
  next.click();
  assert.match(doc.querySelector(".rg-pagination span").textContent, /Página 2/);
  fails = true;
  doc.querySelector('[data-action="registration-refresh"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(doc.querySelector(".rg-feedback").textContent, /Não foi possível carregar/);
  assert.match(doc.querySelector(".rg-pagination span").textContent, /Página 1 de 1/);
  assert.equal(previous.disabled, true);
  assert.equal(next.disabled, true);
  doc.querySelector('input[type="search"]').value = "OUTRO";
  doc.querySelector('input[type="search"]').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.match(doc.querySelector(".rg-feedback").textContent, /Não foi possível carregar/);
  gallery.destroy();
  dom.window.close();
});

test("galeria mantém Tab dentro do diálogo e cabeçalho visível na rolagem", async () => {
  const dom = new JSDOM("<!doctype html><body><button id='behind'>Fundo</button></body>");
  const doc = dom.window.document;
  const gallery = createRegistrationGallery({ document: doc, kind: "group", data: {
    async loadSnapshot() { return { rows: Array.from({ length: 25 }, (_, index) => ({ id: String(index + 1), fields: { Title: `GRUPO ${index + 1}` } })) }; },
  } });
  await gallery.open();
  const dialog = doc.querySelector('.rg-overlay');
  const first = dialog.querySelector('button');
  const filterSummary = dialog.querySelector('.gallery-filter-button');
  const next = dialog.querySelector('.rg-pagination button:last-child');
  first.focus();
  first.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  const refreshButton = dialog.querySelector('[data-gallery-refresh]');
  assert.equal(doc.activeElement, refreshButton, 'Tab alcança a sincronização no cabeçalho');
  refreshButton.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  const quickSearch = dialog.querySelector('[data-gallery-quick-search]');
  assert.equal(doc.activeElement, quickSearch, 'Tab alcança a pesquisa rápida visível');
  quickSearch.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, filterSummary, 'o painel de filtros deve continuar acessível por teclado');
  filterSummary.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, dialog.querySelector('[data-gallery-action="edit"]'), 'Tab sai dos filtros para as ações visíveis do primeiro item');
  const last = dialog.querySelector('.rg-pagination button:last-child');
  last.focus();
  last.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, first);
  first.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(doc.activeElement, last);
  const css = readFileSync(new URL('../src/ui/registration-gallery.css', import.meta.url), 'utf8');
  assert.match(css, /\.rg-header\s*\{[^}]*position:\s*sticky/);
  gallery.destroy();
  dom.window.close();
});

test("menu de cadastros reserva altura suficiente para rótulos em 320 px", () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*360px\)\s*\{[^}]*--registration-row-height:\s*78px/);
});

test("galerias interpretam os nomes internos SharePoint dos campos PowerApps", async () => {
  for (const [kind, fields, expected] of [
    ["group", { Title: "ELÉTRICO", STATUS: "ATIVO" }, "ELÉTRICO"],
    ["family", { Title: "MATERIAL", field_1: "CABOS", STATUS: "ATIVO" }, "CABOS"],
    ["subfamily", { Title: "CABOS", field_1: "FLEXÍVEL", field_2: "METRO", field_3: "DESPESA", STATUS: "ATIVO" }, "FLEXÍVEL"],
    ["product", { Title: "FLEXÍVEL", field_1: "CABO 2,5", SATUS: "BLOQUEADO" }, "CABO 2,5"],
  ]) {
    const dom = new JSDOM("<!doctype html><body></body>");
    const doc = dom.window.document;
    const gallery = createRegistrationGallery({ document: doc, kind, data: { async loadSnapshot() { return { rows: [{ id: "7", fields }] }; } } });
    await gallery.open();
    assert.match(doc.querySelector("[data-registration-row]").textContent, new RegExp(expected), kind);
    if (kind === "subfamily") assert.match(doc.querySelector("[data-registration-row]").textContent, /UNIDADE\s*METRO/);
    gallery.destroy();
    dom.window.close();
  }
});


test("galerias de fornecedor, conta, tipo e unidade editam e deletam na lista de origem", async t => {
  for (const [kind, list, title, variant] of [
    ["supplier", "FORNECEDORES", "GALERIA FORNECEDOR", "E2- EDITAR FORNECEDOR.pa.yaml#EDITARFORNECEDOR"],
    ["account", "CADASTROCONTA", "GALERIA CONTA", "GALERIACONTA.pa.yaml#Form52_2"],
    ["materialType", "CADASTROTIPOMATERIAL", "GALERIA TIPO DE MATERIAL", "G2- HISTÓRICO TIPO MATERIAL.pa.yaml#Form13"],
    ["unitOfMeasure", "CADASTROUNIDADEMEDIDA", "GALERIA UNIDADE DE MEDIDA", "G41- HISTÓRICO UNIDADE MEDIDA.pa.yaml#Form23"],
  ]) {
    await t.test(kind, async () => {
      const dom = new JSDOM("<!doctype html><body></body>");
      const document = dom.window.document;
      const deletions = [], updates = [], deleteVersions = [];
      const item = { id: "17", eTag: '"revision-17"', fields: { Title: "CADASTRO EXEMPLO", STATUS: "ATIVO", Attachments: false } };
      const data = createRegistrationGalleryData({ kind, repository: {
        async resolveList(site, aliases) {
          assert.equal(site, "personal");
          assert.equal(aliases[0], list);
          return { status: "resolved", id: list };
        },
        async getColumns() {
          return ["Title", "STATUS"].map(name => ({ name, displayName: name, text: {} }));
        },
        async getItemsPage(_site, id) {
          assert.equal(id, list);
          return { items: deletions.length ? [] : [item], hasMore: false };
        },
        async getItem(_site, id, row) {
          assert.equal(id, list);
          assert.equal(row, "17");
          return item;
        },
        async updateItem(site, id, row, fields, { eTag }) {
          updates.push([site, id, row, fields, eTag]);
          Object.assign(item.fields, fields);
          return item;
        },
        async deleteItem(...args) {
          deleteVersions.push(args[3].eTag);
          if (args[3].eTag !== item.eTag) throw Object.assign(new Error("O registro foi alterado. Atualize a galeria."), { status: 412 });
          deletions.push(args);
        },
      } });
      const gallery = createRegistrationGallery({ document, kind, data });
      try {
        await gallery.open();
        assert.ok([...document.querySelectorAll("h1")].some(heading => heading.textContent === title));
        const card = document.querySelector('[data-registration-row="17"]');
        assert.match(card.textContent, /CADASTRO EXEMPLO/);
        assert.match(card.textContent, /ATIVO/);
        assert.ok(card.querySelector('[data-gallery-action="edit"]'));
        assert.equal(document.querySelector("[data-gallery-create]"), null);
        const editor = await data.loadEditor("17");
        assert.equal(editor.contract.formVariant.id, variant);
        assert.ok(editor.contract.formColumns.some(column => column.name === "Title" && column.editable));
        await data.saveEditor(editor, { Title: "CADASTRO ATUALIZADO" });
        assert.deepEqual(updates, [["personal", list, "17", { Title: "CADASTRO ATUALIZADO" }, '"revision-17"']]);
        card.querySelector('[data-gallery-action="delete"]').click();
        document.querySelector('[data-gallery-confirm="no"]').click();
        assert.equal(deletions.length, 0);
        card.querySelector('[data-gallery-action="delete"]').click();
        item.eTag = '"revision-18"';
        document.querySelector('[data-gallery-confirm="yes"]').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(deleteVersions, ['"revision-17"']);
        assert.deepEqual(deletions, []);
        document.querySelector('[data-gallery-confirm="no"]').click();
        await gallery.open();
        document.querySelector('[data-registration-row="17"] [data-gallery-action="delete"]').click();
        document.querySelector('[data-gallery-confirm="yes"]').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(deletions, [["personal", list, "17", { eTag: '"revision-18"' }]]);
      } finally {
        gallery.destroy();
        dom.window.close();
      }
    });
  }
});

test("Galeria Fornecedor distingue visualmente fornecedores ativos e inativos", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const document = dom.window.document;
  const gallery = createRegistrationGallery({ document, kind: "supplier", data: {
    async loadSnapshot() {
      return { rows: [
        { id: "1", fields: { Title: "Fornecedor ativo", STATUS: "ATIVO" } },
        { id: "2", fields: { Title: "Fornecedor inativo", STATUS: { Value: " Inativo " } } },
        { id: "3", fields: { Title: "Fornecedor pendente", STATUS: "PENDENTE" } },
      ] };
    },
  } });
  const statusFor = id => document.querySelector(`[data-registration-row="${id}"] [data-field="STATUS"]`);
  try {
    await gallery.open();
    assert.equal(statusFor("1").dataset.tone, "success");
    assert.equal(statusFor("2").dataset.tone, "danger");
    assert.equal(statusFor("3").dataset.tone, undefined);
    assert.equal(statusFor("1").querySelector("dd").textContent, "ATIVO");
    assert.equal(statusFor("2").querySelector("dd").textContent.trim(), "Inativo");
  } finally {
    gallery.destroy();
    dom.window.close();
  }
});

test("atalho de PDF aparece no item certo e abre apenas seus PDFs", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const document = dom.window.document;
  const consulted = [], opened = [], downloads = [];
  let pendingInventory;
  const gallery = createRegistrationGallery({ document, kind: "supplier", data: {
    async loadSnapshot() {
      return { rows: [
        { id: "10", fields: { Title: "FORNECEDOR COM PDF" }, hasAttachments: true, attachmentCount: 3 },
        { id: "11", fields: { Title: "FORNECEDOR COM IMAGEM" }, hasAttachments: true },
        { id: "12", fields: { Title: "FORNECEDOR SEM ARQUIVOS" }, hasAttachments: false },
      ] };
    },
    async listAttachments(id) {
      consulted.push(id);
      if (pendingInventory) return pendingInventory;
      const image = { fileName: "foto.png", mimeType: "image/png" };
      return id === "10" ? [{ fileName: "Ficha.PDF" }, image, { fileName: "Contrato.pdf", mimeType: "application/pdf" }] : [image];
    },
    async downloadAttachment(id, name) { downloads.push([id, name]); },
  }, openMediaCollection(items) { opened.push(items); } });
  const pdfFor = id => document.querySelector('[data-registration-row="' + id + '"] [data-action="registration-pdf"]');
  try {
    await gallery.open();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(consulted.sort(), ["10", "11"]);
    assert.equal(pdfFor("11"), null);
    assert.equal(pdfFor("12"), null);
    pdfFor("10").click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(opened[0].map(item => item.fileName), ["Ficha.PDF", "Contrato.pdf"]);
    await opened[0][1].source({});
    assert.deepEqual(downloads, [["10", "Contrato.pdf"]]);
    pendingInventory = new Promise(resolve => {
      pdfFor("10").click();
      document.querySelector('[data-registration-row="10"] [data-gallery-action="delete"]').click();
      resolve([{ fileName: "Ficha.PDF" }]);
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(document.querySelector('[data-gallery-confirm="yes"]'));
    assert.equal(opened.length, 1);
  } finally {
    gallery.destroy();
    dom.window.close();
  }
});

test("galeria de filiais abre imagens e PDFs do cadastro correto e permite editar anexos", async () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const document = dom.window.document;
  const files = {
    "2": [{ fileName: "Rentabilidade_001.png" }, { fileName: "Contrato.pdf" }],
    "3": [{ fileName: "Rentabilidade_002.png" }],
  };
  const rows = [
    { id: "3", eTag: '"v3"', fields: { Title: "002 - OURO PRETO", CIDADE: "OURO PRETO", STATUS: "INATIVO", Attachments: true } },
    { id: "2", eTag: '"v2"', fields: { Title: "001 - OURO PRETO", CIDADE: "OURO PRETO", STATUS: "ATIVO", Attachments: true } },
  ];
  const opened = [], downloads = [];
  const data = createRegistrationGalleryData({ kind: "branch", repository: {
    async resolveList(site, aliases) {
      assert.equal(site, "personal");
      assert.deepEqual(aliases, ["FILIAIS"]);
      return { status: "resolved", id: "filiais-list" };
    },
    async getColumns() {
      return [
        { name: "Title", displayName: "FILIAL", text: {} },
        { name: "CIDADE", displayName: "CIDADE", text: {} },
        { name: "STATUS", displayName: "STATUS", text: {} },
      ];
    },
    async getItemsPage() { return { items: rows, hasMore: false }; },
    async getItem(_site, list, id) {
      assert.equal(list, "filiais-list");
      return rows.find(row => row.id === id);
    },
    async listAttachments(_site, list, id) {
      assert.equal(list, "filiais-list");
      return files[id].map(file => ({ name: file.fileName }));
    },
    async downloadAttachment(site, list, id, name) {
      downloads.push([site, list, id, name]);
      return new Blob(["synthetic"], { type: "image/png" });
    },
    async uploadAttachment() {},
    async deleteAttachment() {},
  } });
  const gallery = createRegistrationGallery({ document, kind: "branch", data,
    openMediaCollection(items) { opened.push(items); },
  });
  try {
    await gallery.open();
    assert.deepEqual([...document.querySelectorAll("[data-registration-row]")].map(card => card.dataset.registrationRow), ["2", "3"]);
    assert.match(document.querySelector('[data-registration-row="2"]').textContent, /001 - OURO PRETO/);
    assert.match(document.querySelector('[data-registration-row="3"]').textContent, /INATIVO/);
    for (const id of ["2", "3"]) {
      document.querySelector(`[data-registration-row="${id}"] [data-action="registration-attachments"]`).click();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(opened.at(-1).map(item => item.fileName), files[id].map(file => file.fileName));
      const image = await opened.at(-1)[0].source({});
      assert.equal(image.type, "image/png");
      assert.deepEqual(downloads.at(-1), ["personal", "filiais-list", id, files[id][0].fileName]);
    }
    const editor = await data.loadEditor("2");
    assert.equal(editor.contract.formVariant.id, "E4- EDITAR FILIAL.pa.yaml#EDITARFORNECEDOR_1");
    assert.equal(editor.attachments.canEdit, true);
    assert.deepEqual(editor.attachments.existingFiles.map(file => file.name), files["2"].map(file => file.fileName));
  } finally {
    gallery.destroy();
    dom.window.close();
  }
});
