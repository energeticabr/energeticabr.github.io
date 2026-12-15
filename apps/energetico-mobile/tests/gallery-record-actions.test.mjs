import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import entities from "../../../portal/catalog/entities.js";
import { createRegistrationGalleryData } from "../src/chat/registration-gallery-data.js";

const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const context = id => ({
  entity: { id: "test", title: "Registro" },
  columns: [{ name: "Title", label: "Título", control: "text", editable: true, hidden: false, required: true }],
  item: { id, fields: { Title: "Original" } },
  contract: { hasForm: true, readOnly: false },
});

async function setup(t, overrides = {}) {
  const { createGalleryRecordActions } = await import("../src/ui/gallery-record-actions.js");
  const dom = new JSDOM("<main><button id=outside>Fora</button><section id=gallery></section></main>", { url: "https://example.test" });
  const document = dom.window.document;
  const oldFormData = globalThis.FormData;
  globalThis.FormData = dom.window.FormData;
  const writes = [], changes = [], errors = [];
  const actions = createGalleryRecordActions({
    document, host: document.querySelector("#gallery"),
    loadEditor: async id => context(id),
    saveEditor: async (ctx, fields) => { writes.push(["edit", ctx.item.id, fields]); return { ...ctx.item, fields }; },
    deleteItem: async id => { writes.push(["delete", id]); },
    onChanged: async change => { changes.push(change); },
    onError: error => errors.push(error),
    ...overrides,
  });
  const row = { id: "42", fields: { Title: "Original" } };
  const buttons = actions.render(row);
  document.querySelector("#gallery").append(buttons);
  const get = selector => document.querySelector(selector);
  t.after(() => { actions.destroy(); dom.window.close(); globalThis.FormData = oldFormData; });
  return { dom, document, actions, row, buttons, writes, changes, errors, get };
}
const click = (ctx, action) => ctx.buttons.querySelector(`[data-gallery-action="${action}"]`).click();

for (const operation of ['delete', 'edit']) {
  test(`${operation} receipt closes after exactly 1500 ms without repeating the write`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const ctx = await setup(t);
    click(ctx, operation); await settle(); await settle();
    t.mock.timers.tick(5000); await settle();
    assert.ok(ctx.get('[data-gallery-record-dialog]'), 'confirmation/editor never expires');
    if (operation === 'delete') ctx.get('[data-gallery-confirm="yes"]').click();
    else {
      ctx.get('[name="Title"]').value = 'Alterado';
      ctx.get('form').requestSubmit(); await confirmReview(ctx);
    }
    await settle();
    assert.ok(ctx.get('[data-gallery-receipt-close]'));
    t.mock.timers.tick(1499); await settle();
    assert.ok(ctx.get('[data-gallery-record-dialog]'));
    t.mock.timers.tick(1); await settle();
    assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
    assert.equal(ctx.writes.length, 1);
    assert.equal(ctx.changes.length, 1);
  });
}

test('manual receipt dismissal cancels its timer before another editor opens', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = await setup(t);
  click(ctx, 'edit'); await settle(); await settle();
  ctx.get('[name="Title"]').value = 'Alterado';
  ctx.get('form').requestSubmit(); await confirmReview(ctx); await settle();
  t.mock.timers.tick(500);
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  click(ctx, 'edit'); await settle(); await settle();
  const next = ctx.get('form');
  t.mock.timers.tick(5000); await settle();
  assert.equal(ctx.get('form'), next);
});

test('gallery refresh failure keeps its retry actionable past receipt expiry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = await setup(t, { onChanged: async () => { throw new Error('Sem rede'); } });
  click(ctx, 'delete'); ctx.get('[data-gallery-confirm="yes"]').click(); await settle();
  t.mock.timers.tick(5000); await settle();
  assert.ok(ctx.get('[data-gallery-refresh-retry]'));
});
const key = (ctx, target, name, options = {}) => target.dispatchEvent(new ctx.dom.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }));
async function confirmReview(ctx) {
  const review = ctx.get('[data-edit-review]');
  assert.ok(review, 'valid edit submission must open its Before/After review');
  assert.ok(review.querySelector('table'), 'review shows the field changes');
  const submit = review.querySelector('[data-edit-review-submit]');
  assert.ok(submit, 'review requires an explicit second Submeter click');
  submit.click();
  await settle();
}

test("supplier editor displays full saved reference labels and submits only the stage ID", async t => {
  const stageField = "DESCRITIVOETAPAATUAL";
  const measurementField = "MEDI_x00c7__x00c3_OATUAL";
  const fields = { FILIAL: "OBRA", [stageField]: "136", [measurementField]: "237" };
  const storedStageLabel = "136 - ARMAÇÃO DE FERRAGEM, EXECUÇÃO DE FORMAS E ESCORAMENTO TERCEIRA LAJE (TODOS - ISRAEL)";
  const replacementStageLabel = "128 - EXECUÇÃO PAREDE EM BLOCO VAZADO (TODOS - EDGAR)";
  const writes = [], reads = [];
  const data = createRegistrationGalleryData({ kind: "supplier", repository: {
    async resolveList(_site, aliases) { return { status: "resolved", id: aliases[0] }; },
    async getColumns() {
      return [{ name: "FILIAL", text: {} }, { name: stageField, text: {} }, { name: measurementField, text: {} }];
    },
    async getItem(_site, _list, id) { return { id, fields, eTag: '"supplier"' }; },
    async searchPowerAppsOptions(_site, source, term, dependencies, options) {
      reads.push({ source, term, dependencies, exact: options.exactValue });
      if (source.listName === "EMPREITEIRO") return [{ value: 237, label: "237 - ISRAEL" }];
      if (term === "136") return [{ value: 136, label: storedStageLabel }];
      return [{ value: 128, label: replacementStageLabel }];
    },
    async updateItem(_site, _list, id, changes) {
      writes.push(changes);
      return { id, fields: { ...fields, ...changes } };
    },
  } });
  const ctx = await setup(t, { loadEditor: data.loadEditor, saveEditor: data.saveEditor });
  click(ctx, "edit"); await settle(); await settle();
  const stage = ctx.get(`[data-searchable-field="${stageField}"]`);
  const measurement = ctx.get(`[data-searchable-field="${measurementField}"]`);
  assert.equal(stage.querySelector(".searchable-select-chip span").textContent, storedStageLabel);
  assert.equal(measurement.querySelector(".searchable-select-chip span").textContent, "237 - ISRAEL");
  assert.equal(stage.querySelector("select").value, "136");
  assert.equal(measurement.querySelector("select").value, "237");
  assert.ok(reads.some(({ term, exact, source, dependencies }) => term === "136" && exact
    && source.kind === "related" && source.displayFields.includes("Exibir") && !source.fixedFilters
    && Object.keys(dependencies).length === 0));
  stage.querySelector("[data-searchable-clear]").click();
  assert.equal(stage.querySelector("select").value, "");
  assert.equal(stage.querySelector(".searchable-select-chip").hidden, true);
  await new Promise(resolve => setTimeout(resolve, 350));
  [...stage.querySelectorAll("[role=option]")].find(option => option.textContent === replacementStageLabel).click();
  assert.equal(stage.querySelector(".searchable-select-chip span").textContent, replacementStageLabel);
  assert.equal(stage.querySelector("select").value, "128");
  ctx.get("form").requestSubmit();
  await confirmReview(ctx);
  assert.deepEqual(writes, [{ [stageField]: "128" }]);
  assert.ok(reads.some(({ source, dependencies }) => source.kind === "dependent" && dependencies.FILIAL === "OBRA"));
});

test("supplier editor formats the contact phone and submits only changed digits", async t => {
  const phone = "TELEFONECONTATO";
  const fields = { Title: "Original", [phone]: "+55 (31) 99653-1267" };
  const writes = [];
  const data = createRegistrationGalleryData({ kind: "supplier", repository: {
    async resolveList(_site, aliases) { return { status: "resolved", id: aliases[0] }; },
    async getColumns() { return [{ name: "Title", text: {} }, { name: phone, text: {} }]; },
    async getItem(_site, _list, id) { return { id, fields, eTag: '"supplier"' }; },
    async updateItem(_site, _list, id, changes) {
      writes.push(changes);
      Object.assign(fields, changes);
      return { id, fields };
    },
  } });
  const ctx = await setup(t, { loadEditor: data.loadEditor, saveEditor: data.saveEditor });
  click(ctx, "edit"); await settle(); await settle();
  let input = ctx.get(`[name="${phone}"]`);
  assert.equal(input.previousElementSibling.textContent, "+55");
  assert.equal(input.value, "(31)99653-1267");
  assert.equal(input.closest("[data-edit-changed]"), null);
  ctx.get('[name="Title"]').value = "Outro fornecedor";
  ctx.get("form").requestSubmit();
  await confirmReview(ctx);
  assert.deepEqual(writes, [{ Title: "OUTRO FORNECEDOR" }]);

  ctx.get("[data-gallery-receipt-close]").click();
  click(ctx, "edit"); await settle(); await settle();
  input = ctx.get(`[name="${phone}"]`);
  input.value = "+55 (31) 99876-5432";
  input.dispatchEvent(new ctx.dom.window.InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
  assert.equal(input.value, "(31)99876-5432");
  ctx.get("form").requestSubmit();
  await confirmReview(ctx);
  assert.deepEqual(writes.at(-1), { [phone]: "5531998765432" });

  ctx.get("[data-gallery-receipt-close]").click();
  click(ctx, "edit"); await settle(); await settle();
  assert.equal(ctx.get(`[name="${phone}"]`).value, "(31)99876-5432");
  ctx.get(`[name="${phone}"]`).value = "";
  ctx.get("form").requestSubmit();
  await confirmReview(ctx);
  assert.deepEqual(writes.at(-1), { [phone]: null });
});

test("supplier editor shows the saved email before attachments and can change, clear or add it", async t => {
  const fields = { Title: "ORIGINAL", EMAIL: " Contact@example.test " };
  const writes = [];
  const data = createRegistrationGalleryData({ kind: "supplier", repository: {
    async resolveList(_site, aliases) { return { status: "resolved", id: aliases[0] }; },
    async getColumns() { return [{ name: "Title", text: {} }, { name: "EMAIL", text: {} }]; },
    async getItem(_site, _list, id) { return { id, fields, eTag: '"supplier"' }; },
    async listAttachments() { return []; },
    async updateItem(_site, _list, id, changes) {
      writes.push(changes);
      Object.assign(fields, changes);
      return { id, fields };
    },
  } });
  const ctx = await setup(t, { loadEditor: data.loadEditor, saveEditor: data.saveEditor });
  const open = async () => {
    ctx.get("[data-gallery-receipt-close]")?.click();
    click(ctx, "edit"); await settle(); await settle();
    return ctx.get('[name="EMAIL"]');
  };
  const save = async () => {
    ctx.get("form").requestSubmit();
    await confirmReview(ctx);
  };

  let email = await open();
  assert.equal(email.labels[0].textContent, "E-mail");
  assert.equal(email.labels[0], ctx.get("[data-form-attachments]").previousElementSibling.lastElementChild);
  assert.equal(email.getAttribute("inputmode"), "email");
  assert.equal(email.value, " Contact@example.test ");
  assert.equal(email.required, false);
  ctx.get('[name="Title"]').value = "Novo nome";
  await save();
  assert.deepEqual(writes, [{ Title: "NOVO NOME" }]);

  email = await open();
  email.value = " contact@example.test ";
  ctx.get("form").requestSubmit();
  assert.match(ctx.get("[data-edit-review]").textContent, /contact@example\.test/);
  await confirmReview(ctx);
  assert.deepEqual(writes.at(-1), { EMAIL: "contact@example.test" });

  email = await open();
  assert.equal(email.value, "contact@example.test");
  email.value = "";
  await save();
  assert.deepEqual(writes.at(-1), { EMAIL: null });

  email = await open();
  assert.equal(email.value, "");
  email.value = "New.Contact@example.test";
  await save();
  assert.deepEqual(writes.at(-1), { EMAIL: "New.Contact@example.test" });
});

test('conflict warning synchronizes the server baseline and only saves new edits after review', async t => {
  let version = 1, reads = 0, saves = 0;
  const ctx = await setup(t, {
    loadEditor: async id => { reads++; return { ...context(id), item: { id, eTag: `"v${version}"`, fields: { Title: version === 1 ? 'Original' : 'SERVIDOR' } } }; },
    saveEditor: async (loaded, fields) => {
      saves++;
      if (version === 1) { version = 2; throw Object.assign(new Error('Este registro foi alterado por outra pessoa.'), { status: 412, code: 'concurrent_change' }); }
      assert.equal(loaded.item.eTag, '"v2"'); assert.equal(fields.Title, 'NOVO AJUSTE');
      return { ...loaded.item, fields };
    },
  });
  click(ctx, 'edit'); await settle(); await settle();
  ctx.get('[name="Title"]').value = 'Rascunho antigo';
  ctx.get('form').requestSubmit(); await confirmReview(ctx); await settle();
  const sync = ctx.get('[data-gallery-conflict-sync]');
  assert.ok(sync); assert.equal(sync.textContent, 'SINCRONIZAR');
  assert.ok(ctx.get('[role="alert"]').contains(sync));
  sync.click(); await settle(); await settle();
  assert.equal(reads, 2); assert.equal(saves, 1, 'sync only reads');
  assert.equal(ctx.get('[name="Title"]').value, 'SERVIDOR');
  ctx.get('[name="Title"]').value = 'Novo ajuste';
  ctx.get('[name="Title"]').dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
  await settle(); assert.ok(ctx.get('[name="Title"]').closest('[data-edit-changed]'));
  ctx.get('form').requestSubmit();
  assert.match(ctx.get('[data-edit-review]').textContent, /SERVIDOR/);
  assert.doesNotMatch(ctx.get('[data-edit-review]').textContent, /Rascunho antigo/);
  await confirmReview(ctx); await settle(); assert.equal(saves, 2);
  assert.ok(ctx.get('[data-gallery-edit-success]'));
});

test('failed synchronization leaves the original form and draft ready to retry', async t => {
  let reads = 0;
  const ctx = await setup(t, {
    loadEditor: async id => { if (++reads > 1) throw new Error('Consulta indisponível'); return context(id); },
    saveEditor: async () => { throw Object.assign(new Error('Conflito de versão'), { status: 412 }); },
  });
  click(ctx, 'edit'); await settle(); await settle();
  const originalForm = ctx.get('form'); ctx.get('[name="Title"]').value = 'Meu rascunho';
  originalForm.requestSubmit(); await confirmReview(ctx); await settle();
  ctx.get('[data-gallery-conflict-sync]').click(); await settle(); await settle();
  assert.equal(ctx.get('form'), originalForm); assert.equal(ctx.get('[name="Title"]').value, 'Meu rascunho');
  assert.match(ctx.get('[role="alert"]').textContent, /Consulta indisponível/);
  assert.equal(ctx.get('[data-gallery-conflict-sync]').disabled, false);
  assert.deepEqual(ctx.writes, []);
});

test('top back cancels a pending editor read and ignores its late result', async t => {
  const pending = deferred(); let signal;
  const ctx = await setup(t, { loadEditor: (_id, options) => { signal = options.signal; return pending.promise; } });
  click(ctx, 'edit');
  const back = ctx.get('[data-gallery-editor-back]');
  assert.ok(back, 'the loading editor needs a top back action');
  back.click();
  assert.equal(signal.aborted, true);
  pending.resolve(context('42')); await settle(); await settle();
  assert.equal(ctx.get('[data-gallery-record-screen]'), null);
  assert.deepEqual(ctx.writes, []); assert.deepEqual(ctx.changes, []);
});

test('top back discards field and attachment drafts without changing the originating gallery', async t => {
  const ctx = await setup(t, { loadEditor: async id => ({ ...context(id), attachments: {
    enabled: true, canView: true, canEdit: true,
    existingFiles: [{ name: 'ORIGINAL.pdf', size: 25, type: 'application/pdf' }],
    readExisting: async () => new ArrayBuffer(1),
  } }) });
  const gallery = ctx.get('#gallery'), trigger = ctx.get('[data-gallery-action="edit"]');
  gallery.dataset.filter = 'ATIVO'; gallery.dataset.page = '3'; gallery.scrollTop = 500;
  let restoredFocus;
  const focus = trigger.focus.bind(trigger);
  trigger.focus = options => { restoredFocus = options; focus(options); };
  trigger.click(); await settle(); await settle();
  ctx.get('[name=Title]').value = 'Draft';
  ctx.get('[data-form-attachment-remove-existing]').click();
  const back = ctx.get('[data-gallery-editor-back]');
  assert.ok(back, 'the ready editor needs a top back action');
  assert.equal(back.type, 'button');
  assert.equal(back.getAttribute('aria-label'), 'Voltar à galeria sem salvar');
  back.click();
  assert.equal(ctx.get('[data-gallery-record-screen]'), null);
  assert.deepEqual(ctx.writes, []); assert.deepEqual(ctx.changes, []);
  assert.equal(gallery.dataset.filter, 'ATIVO'); assert.equal(gallery.dataset.page, '3');
  assert.equal(gallery.scrollTop, 500);
  assert.equal(ctx.document.activeElement, trigger);
  assert.equal(restoredFocus?.preventScroll, true);
  trigger.click(); await settle(); await settle();
  assert.equal(ctx.get('[name=Title]').value, 'Original');
  assert.ok(ctx.get('[data-form-attachment-remove-existing]'));
});

for (const stage of ['variant', 'error']) test(`top back returns from editor ${stage} without reloading the gallery`, async t => {
  const ctx = await setup(t, { loadEditor: async id => {
    if (stage === 'error') throw new Error('Metadados indisponíveis');
    return { ...context(id), contract: { requiresVariantSelection: true, formVariants: [{ id: 'form1', label: 'Formulário' }] } };
  } });
  click(ctx, 'edit'); await settle(); await settle();
  const back = ctx.get('[data-gallery-editor-back]');
  assert.ok(back); back.click();
  assert.equal(ctx.get('[data-gallery-record-screen]'), null);
  assert.deepEqual(ctx.writes, []); assert.deepEqual(ctx.changes, []);
});

test('top back cannot cancel an in-flight write and becomes available after a failed save', async t => {
  const mutation = deferred();
  const ctx = await setup(t, { saveEditor: () => mutation.promise });
  click(ctx, 'edit'); await settle(); await settle();
  const back = ctx.get('[data-gallery-editor-back]'); assert.ok(back);
  ctx.get('[name=Title]').value = 'Draft';
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await confirmReview(ctx);
  assert.equal(back.disabled, true);
  back.click(); assert.ok(ctx.get('[data-gallery-record-screen]'));
  mutation.reject(new Error('Falha temporária')); await settle();
  assert.equal(back.disabled, false);
  back.click(); assert.equal(ctx.get('[data-gallery-record-screen]'), null);
  assert.deepEqual(ctx.changes, []);
});

for (const entity of entities.filter(item => item.available && item.galleryAvailable && item.capabilities.edit)) test(`gallery edit ${entity.id} starts a fresh filter and only saves a selected option`, async t => {
  const names = ['AGRUPAR', 'FILIAL', 'TIPOTRANSACAO', 'APROVACAO', 'ETAPA', 'FORNECEDOR', 'PRODUTO'];
  const ctx = await setup(t, { loadEditor: async id => ({ ...context(id),
    entity,
    columns: names.map(name => ({ name, label: name, control: 'select', editable: true, choices: ['ATUAL', 'NOVO'] })),
    item: { id, fields: Object.fromEntries(names.map(name => [name, 'ATUAL'])) },
  }) });
  click(ctx, 'edit'); await settle(); await settle();
  for (const name of names) {
    const input = ctx.get(`[data-searchable-field=${name}] [role=combobox]`);
    input.click();
    assert.equal(input.readOnly, false, name);
    assert.equal(input.value, '', `${name} starts a fresh query`);
    assert.equal(ctx.get(`[name=${name}]`).value, 'ATUAL', `${name} has not been changed by opening`);
    input.value += 'nov';
    input.dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
    const choices = ctx.get(`[data-searchable-field=${name}] [role=listbox]`).querySelectorAll('[role=option]');
    assert.deepEqual([...choices].map(option => option.textContent), ['NOVO']);
    choices[0].click();
    assert.equal(ctx.get(`[name=${name}]`).value, 'NOVO');
  }
  assert.equal(ctx.writes.length, 0);
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await confirmReview(ctx);
  await settle();
  for (const name of names) assert.equal(ctx.writes[0][2][name], 'NOVO');
});

for (const entityId of ['lancamentos', 'documentos-operacionais', 'fornecedores']) for (const control of ['select', 'lookup', 'person']) test(`gallery edit ${entityId} ${control} sends a new remote filter without the previous selection`, async t => {
  const calls = [];
  const ctx = await setup(t, { loadEditor: async id => ({ ...context(id),
    entity: { id: entityId, title: entityId },
    columns: [{ name: 'FORNECEDOR', label: 'Fornecedor', control, editable: true,
      ...(control === 'select'
        ? { choices: ['FORNECEDOR ATUAL'], powerApps: { closed: true, preserveCurrentValue: true,
          optionSources: [{ kind: 'related', listName: 'FORNECEDORES', valueField: 'Title' }] } }
        : { relation: { kind: 'lookup', listId: 'suppliers', displayField: 'Title', resolvable: true, multiple: false } }),
    }],
    item: { id, fields: { FORNECEDOR: 'FORNECEDOR ATUAL', FORNECEDORLookupId: 1 } },
    powerAppsOptionSearch: async (_column, _source, term) => {
      calls.push(term); return term ? [{ value: 'FORNECEDOR NOVO', label: 'FORNECEDOR NOVO' }] : [];
    },
    relationshipSearch: async (_column, term) => {
      calls.push(term); return term ? [{ id: 2, label: 'FORNECEDOR NOVO' }] : [{ id: 1, label: 'FORNECEDOR ATUAL' }];
    },
  }) });
  click(ctx, 'edit'); await settle(); await settle();
  const input = ctx.get('.searchable-select-input'); input.click();
  assert.equal(input.value, '');
  input.value += 'novo'; input.dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(calls.at(-1), 'novo');
  assert.equal(input.value, 'novo');
  ctx.get('[role=option]').click();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await confirmReview(ctx);
  await settle();
  assert.equal(ctx.writes[0][2][control === 'select' ? 'FORNECEDOR' : 'FORNECEDORLookupId'], control === 'select' ? 'FORNECEDOR NOVO' : 2);
});

for (const entityId of ['lancamentos', 'provisoes-de-pagamento']) for (const control of ['select', 'lookup', 'person']) for (const required of [true, false]) test(`opening an unchanged gallery ${entityId} ${control} keeps submission valid, required ${required}`, async t => {
  const ctx = await setup(t, { loadEditor: async id => ({ ...context(id),
    entity: { id: entityId, title: entityId },
    columns: [{ name: 'CLIENTE', label: 'Cliente', control, editable: true, required,
      ...(control === 'select' ? { choices: ['ATUAL', 'OUTRO'] }
        : { relation: { kind: 'lookup', listId: 'clients', displayField: 'Title', resolvable: true, multiple: false } }),
    }],
    item: { id, fields: { CLIENTE: 'ATUAL', CLIENTELookupId: 1 } },
    relationshipSearch: async () => [{ id: 1, label: 'ATUAL' }],
  }) });
  click(ctx, 'edit'); await settle(); await settle();
  const input = ctx.get('.searchable-select-input');
  input.click();
  input.value = 'VALOR INVENTADO'; input.dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
  ctx.get('form').requestSubmit(); await settle();
  assert.equal(ctx.writes.length, 0, 'a typed query is never a submitted choice');
  key(ctx, input, 'Escape'); input.click();
  assert.equal(input.value, '');
  ctx.get('form').requestSubmit(); await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes.length, 1, 'opening without typing preserves the authorized selection even before blur');
  assert.equal(ctx.writes[0][2][control === 'select' ? 'CLIENTE' : 'CLIENTELookupId'], control === 'select' ? 'ATUAL' : 1);
});

test('editor acquisition updates only its live mascot and completes after the form is mounted', async t => {
  const pending = deferred(); let options;
  const ctx = await setup(t, { loadEditor: (_id, input) => { options = input; return pending.promise; } });
  click(ctx, 'edit');
  const loader = ctx.get('.gallery-record-dialog-body > .app-loading');
  const percent = () => loader.querySelector('[role=progressbar]').getAttribute('aria-valuenow');
  assert.equal(percent(), '33');
  assert.equal(typeof options.onProgress, 'function');
  options.onProgress({ percent: 50 }); assert.equal(percent(), '50');
  options.onProgress({ percent: 100 }); assert.equal(percent(), '66');
  assert.equal(ctx.get('form'), null);
  pending.resolve(context('42')); await settle(); await settle();
  assert.ok(ctx.get('form'));
  assert.equal(percent(), '100');
});

test('cancelled editor aborts its read and rejects subsequent progress callbacks', async t => {
  const pending = deferred(); let options;
  const ctx = await setup(t, { loadEditor: (_id, input) => { options = input; return pending.promise; } });
  click(ctx, 'edit');
  const loader = ctx.get('.app-loading'), badge = loader.querySelector('[role=progressbar]');
  assert.equal(typeof options.onProgress, 'function');
  options.onProgress({ percent: 50 });
  ctx.get('[data-gallery-editor-cancel]').click();
  assert.equal(options.signal.aborted, true);
  options.onProgress({ percent: 100 }); pending.resolve(context('42')); await settle();
  assert.equal(badge.getAttribute('aria-valuenow'), '50');
  assert.equal(ctx.get('form'), null);
});

test('gallery backdrop cancels deletion without writes and never handles clicks inside or from nested popups', async t => {
  const ctx = await setup(t); click(ctx, 'delete');
  const overlay = ctx.get('.gallery-record-overlay'), dialog = ctx.get('[data-gallery-record-dialog]');
  dialog.querySelector('h2').click(); assert.equal(overlay.isConnected, true);
  const nested = ctx.document.createElement('div'); nested.className = 'gallery-record-overlay';
  dialog.append(nested); nested.click(); assert.equal(overlay.isConnected, true);
  overlay.click();
  assert.equal(overlay.isConnected, false);
  assert.equal(ctx.document.activeElement, ctx.get('[data-gallery-action="delete"]'));
  assert.equal(ctx.writes.length, 0); assert.equal(ctx.changes.length, 0);
});

test('gallery backdrop stays blocked while deleting and dismisses only the confirmed receipt afterwards', async t => {
  const mutation = deferred();
  const ctx = await setup(t, { deleteItem: () => mutation.promise });
  click(ctx, 'delete'); const overlay = ctx.get('.gallery-record-overlay');
  ctx.get('[data-gallery-confirm="yes"]').click(); overlay.click();
  assert.equal(overlay.isConnected, true);
  mutation.resolve(); await settle();
  assert.ok(ctx.get('[data-gallery-delete-success]'));
  overlay.click(); assert.equal(overlay.isConnected, false);
  assert.equal(ctx.changes.length, 1);
});

test('edit shows a modal table with confirmed changes and restores gallery focus when dismissed', async t => {
  const ctx = await setup(t, { galleryTitle: 'GALERIA DE EXEMPLO' });
  const trigger = ctx.get('[data-gallery-action="edit"]');
  trigger.click(); await settle(); await settle();
  ctx.get('[name=Title]').value = '<b>Novo</b>';
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await confirmReview(ctx);
  await settle();
  const receipt = ctx.get('[data-gallery-edit-success]');
  assert.ok(receipt, 'save must show a receipt instead of silently closing');
  assert.match(receipt.textContent, /REGISTRO EDITADO/);
  assert.match(receipt.textContent, /Original/);
  assert.match(receipt.textContent, /<B>NOVO<\/B>/);
  assert.match(receipt.textContent, /42/);
  assert.match(receipt.textContent, /GALERIA DE EXEMPLO/);
  assert.ok(receipt.querySelector('table'));
  assert.equal(receipt.querySelector('b'), null);
  assert.equal(ctx.get('[data-gallery-record-screen]'), null);
  assert.equal(ctx.get('[data-gallery-record-dialog]').getAttribute('role'), 'dialog');
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  assert.equal(ctx.document.activeElement, trigger);
  assert.equal(ctx.writes.length, 1);
});

test('rejected edit never shows a success receipt', async t => {
  const ctx = await setup(t, { saveEditor: async () => { throw new Error('Falha na gravação'); } });
  click(ctx, 'edit'); await settle(); await settle();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await confirmReview(ctx);
  await settle();
  assert.equal(ctx.get('[data-gallery-edit-success]'), null);
  assert.ok(ctx.get('[data-form-save]'));
  assert.match(ctx.get('[role=alert]').textContent, /Falha na gravação/);
});

test('delete receipt preserves displayed fields after refresh removes the record and closes without another mutation', async t => {
  const mutation = deferred();
  const ctx = await setup(t, {
    galleryTitle: 'GALERIA FOLHA PGTO',
    getDeletionSummary: row => [{ label: 'Fornecedor', value: row.fields.Title }, { label: 'Data', value: '17/10/2026' }, { label: 'Valor', value: 'R$ 0,00' }],
    deleteItem: () => mutation.promise,
    onChanged: () => { ctx.buttons.remove(); ctx.row.fields.Title = 'Novo valor'; },
  });
  ctx.row.fields.Title = '<img src=x onerror=alert(1)> Fornecedor';
  click(ctx, 'delete'); ctx.get('[data-gallery-confirm="yes"]').click();
  assert.equal(ctx.get('[data-gallery-delete-success]'), null, 'pending deletion is not success');
  mutation.resolve(); await settle();
  const receipt = ctx.get('[data-gallery-delete-success]');
  assert.ok(receipt, 'successful deletion must remain visible for acknowledgement');
  assert.match(receipt.textContent, /GALERIA FOLHA PGTO/);
  assert.match(receipt.textContent, /42/);
  assert.match(receipt.textContent, /17\/10\/2026/);
  assert.match(receipt.textContent, /R\$ 0,00/);
  assert.match(receipt.textContent, /<img src=x onerror=alert\(1\)> Fornecedor/);
  assert.doesNotMatch(receipt.textContent, /Novo valor|undefined/);
  assert.equal(receipt.querySelector('img'), null);
  assert.match(receipt.textContent, /Confirmação no aplicativo/);
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  assert.equal(ctx.document.activeElement, ctx.get('#gallery'));
});

test('late successful deletion cannot reopen a receipt after gallery teardown', async t => {
  const mutation = deferred();
  const ctx = await setup(t, { deleteItem: () => mutation.promise });
  click(ctx, 'delete'); ctx.get('[data-gallery-confirm="yes"]').click();
  ctx.actions.destroy(); mutation.resolve(); await settle();
  assert.equal(ctx.get('[data-gallery-delete-success]'), null);
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
});

test('every gallery editor opens as a full screen by default and cancel returns focus to its record', async t => {
  const ctx = await setup(t);
  const trigger = ctx.get('[data-gallery-action="edit"]'); trigger.focus(); trigger.click();
  await settle(); await settle();
  const screen = ctx.get('[data-gallery-record-screen]');
  assert.ok(screen, 'gallery editing must always use the full-screen presentation');
  assert.equal(screen.getAttribute('role'), 'region');
  assert.equal(screen.hasAttribute('aria-modal'), false);
  assert.equal(screen.parentElement.classList.contains('gallery-record-overlay--screen'), true);
  assert.equal(ctx.get('[name=Title]').value, 'Original');
  ctx.get('[data-form-cancel]').click();
  assert.equal(ctx.get('[data-gallery-record-screen]'), null);
  assert.equal(ctx.document.activeElement, trigger);
});

test('gallery edit offers only cancel and submit, and cancel discards the draft', async t => {
  const ctx = await setup(t);
  click(ctx, 'edit'); await settle(); await settle();
  const form = ctx.get('[data-dynamic-form]');
  assert.deepEqual([...form.querySelectorAll('.dynamic-form-actions button')].map(b => b.textContent), ['CANCELAR', 'SUBMETER']);
  assert.equal(form.querySelectorAll('[data-form-cancel]').length, 1);
  assert.equal(form.querySelector('[data-form-clear]'), null);
  ctx.get('[name=Title]').value = 'Draft';
  ctx.get('[data-form-cancel]').click();
  assert.deepEqual(ctx.writes, []); assert.deepEqual(ctx.changes, []);
  click(ctx, 'edit'); await settle(); await settle();
  assert.equal(ctx.get('[name=Title]').value, 'Original');
});

for (const mixed of [false, true]) test(`external payroll sheet ${mixed ? 'mixed field/attachment' : 'attachment-only'} review cancels without writes and confirms the exact staged changes`, async t => {
  const saves = [];
  const ctx = await setup(t, {
    loadEditor: async id => ({ ...context(id), sheetAttachments: {
      list: async () => [{ name: 'ORIGINAL.pdf', size: 25, type: 'application/pdf' }],
      read: async () => new ArrayBuffer(1),
    } }),
    saveEditor: async (loaded, fields, options) => {
      saves.push({ id: loaded.item.id, fields, attachments: options.attachments });
      return { ...loaded.item, fields };
    },
  });
  click(ctx, 'edit'); await settle(); await settle();
  const tray = ctx.get('[data-sheet-attachments]');
  assert.ok(tray, 'use the external sheet binding');
  assert.equal(tray.hasAttribute('data-edit-changed'), false, 'unchanged external tray is not orange');
  assert.equal(ctx.get('[data-form-attachments]'), null, 'renderer attachment binding is disabled');
  ctx.get('[data-sheet-attachment-remove-existing]').click();
  assert.equal(tray.hasAttribute('data-edit-changed'), true, 'a deletion alone marks the external tray orange');
  ctx.get('[data-sheet-attachment-restore-existing]').click();
  assert.equal(tray.hasAttribute('data-edit-changed'), false, 'restoring the original attachment removes orange');
  const upload = new ctx.dom.window.File(['receipt'], 'NOVO.pdf', { type: 'application/pdf' });
  const picker = ctx.get('[data-sheet-attachment-input]');
  Object.defineProperty(picker, 'files', { configurable: true, value: [upload] });
  picker.dispatchEvent(new ctx.dom.window.Event('change', { bubbles: true }));
  assert.equal(tray.hasAttribute('data-edit-changed'), true, 'an upload alone marks the external tray orange');
  ctx.get('[data-sheet-attachment-remove]').click();
  assert.equal(tray.hasAttribute('data-edit-changed'), false, 'removing the staged upload restores the original tray');
  picker.dispatchEvent(new ctx.dom.window.Event('change', { bubbles: true }));
  ctx.get('[data-sheet-attachment-remove-existing]').click();
  assert.equal(tray.hasAttribute('data-edit-changed'), true, 'mixed upload/deletion stays orange');
  if (mixed) {
    const input = ctx.get('[name=Title]'); input.value = 'Atualizado';
    input.dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
  }
  const form = ctx.get('[data-dynamic-form]');
  const submit = () => form.dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  submit(); await settle();
  const review = ctx.get('[data-edit-review]');
  assert.ok(review);
  assert.deepEqual(saves, [], 'opening review never saves fields or uploads/removes attachments');
  const reviewedRows = [...review.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent));
  assert.ok(reviewedRows.some(row => row[0] === 'Anexo adicionado' && row[2] === 'NOVO.pdf'));
  assert.ok(reviewedRows.some(row => row[0] === 'Anexo removido' && row[1] === 'ORIGINAL.pdf'));
  assert.equal(reviewedRows.filter(row => row[0] === 'Título').length, mixed ? 1 : 0);
  if (mixed) assert.ok(reviewedRows.some(row => row[0] === 'Título' && row[1] === 'Original' && row[2] === 'ATUALIZADO'));
  review.querySelector('[data-edit-review-cancel]').click(); await settle();
  assert.equal(ctx.get('[data-edit-review]'), null);
  assert.deepEqual(saves, [], 'canceling review performs zero persistence');
  assert.deepEqual(ctx.changes, [], 'canceling does not refresh the gallery');
  assert.equal(ctx.get('[data-dynamic-form]'), form, 'cancel keeps the editor and file draft');
  assert.equal(tray.hasAttribute('data-edit-changed'), true, 'canceling review keeps the staged tray orange');
  assert.equal(ctx.get('[name=Title]').value, mixed ? 'Atualizado' : 'Original');
  assert.ok(ctx.get('[data-sheet-attachment-restore-existing]'), 'pending deletion remains staged');
  assert.match(ctx.get('[data-sheet-attachment-list]').textContent, /NOVO\.pdf/);
  submit(); await settle();
  assert.deepEqual(saves, [], 'reopening review still performs zero writes');
  assert.deepEqual([...ctx.get('[data-edit-review]').querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent)), reviewedRows);
  await confirmReview(ctx);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].id, '42');
  assert.equal(saves[0].fields.Title, mixed ? 'ATUALIZADO' : 'ORIGINAL');
  assert.deepEqual(saves[0].attachments.uploads, [upload]);
  assert.deepEqual(saves[0].attachments.deletions, ['ORIGINAL.pdf']);
  assert.equal(ctx.changes.length, 1);
  assert.ok(ctx.get('[data-gallery-edit-success]'));
});

test('provisao mostra anexos depois de DATAEXECUCAOAGENDAMENTO e envia exclusao somente ao submeter', async t => {
  const calls = [];
  const ctx = await setup(t, {
    loadEditor: async id => ({ ...context(id),
      columns: [{ name:'DATAEXECUCAOAGENDAMENTO', label:'DATA EXECUÇÃO AGENDAMENTO', control:'date', editable:true }],
      item:{ id, fields:{ DATAEXECUCAOAGENDAMENTO:'' } },
      attachments:{ enabled:true, canView:true, canEdit:true,
        existingFiles:[{name:'PROVISAO.pdf',size:25,type:'application/pdf'}],
        readExisting:async()=>new ArrayBuffer(1) },
    }),
    saveEditor:async (_context,_fields,options)=>{ calls.push(options.attachments); return {id:'42',fields:{}}; },
  });
  click(ctx,'edit'); await settle(); await settle();
  const field = ctx.get('[name=DATAEXECUCAOAGENDAMENTO]').closest('.dynamic-field');
  const attachments = ctx.get('[data-form-attachments]');
  assert.ok(field.compareDocumentPosition(attachments) & ctx.dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
  ctx.get('[data-form-attachment-remove-existing]').click();
  assert.deepEqual(calls, []);
  assert.ok(ctx.get('[data-form-attachment-restore-existing]'));
  ctx.get('[data-form-attachment-restore-existing]').click();
  assert.ok(ctx.get('[data-form-attachment-remove-existing]'));
  ctx.get('[data-form-attachment-remove-existing]').click();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true})); await settle();
  await confirmReview(ctx);
  assert.deepEqual(calls[0].deletions,['PROVISAO.pdf']);
});

test('editing dropdowns allow typing, deletion and paste but only save a selected option', async t => {
  const ctx = await setup(t, {loadEditor: async id => ({...context(id), columns: [
    {name:'STATUS', label:'Status', control:'select', editable:true, choices:['ATIVO','PENDENTE']},
  ], item:{id,fields:{STATUS:'ATIVO'}}})});
  click(ctx,'edit'); await settle(); await settle();
  const input=ctx.get('[role=combobox]');
  assert.equal(input.readOnly,false); assert.equal(input.type,'search');
  for(const name of ['a','Backspace','Delete']) {
    const event=new ctx.dom.window.KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true});
    input.dispatchEvent(event); assert.equal(event.defaultPrevented,false);
  }
  const paste=new ctx.dom.window.Event('paste',{bubbles:true,cancelable:true});
  input.dispatchEvent(paste); assert.equal(paste.defaultPrevented,false);
  input.value='Tampered'; input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  assert.equal(input.value,'Tampered'); assert.equal(ctx.get('[name=STATUS]').value,'ATIVO');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.equal(ctx.writes.length,0,'free text cannot become a closed choice');
  input.value=''; input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  assert.equal(ctx.get('[name=STATUS]').value,'');
  input.click();
  ctx.get('[role=option]').parentElement.querySelectorAll('[role=option]')[1].click();
  assert.equal(input.value,'PENDENTE');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true})); await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].STATUS,'PENDENTE');
});

test('editing a remote relationship browses options beyond the first search batch without changing the selected label', async t => {
  const calls=[];
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[
    {name:'CLIENTE',label:'Cliente',control:'lookup',editable:true,relation:{kind:'lookup',listId:'clients',displayField:'Title',resolvable:true,multiple:false}},
  ],item:{id,fields:{CLIENTELookupId:1,CLIENTE:'Cliente 1'}},relationshipSearch:async(column,term,options)=>{calls.push({term,browse:options.browse});return Array.from({length:32},(_,n)=>({id:n+1,label:`Cliente ${n+1}`}));}})});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[data-relation-searchable-root] [role=combobox]'); assert.equal(input.readOnly,false); input.click();
  await new Promise(r=>setTimeout(r,360));
  assert.ok(calls.every(c=>c.term===''&&c.browse===true));
  assert.equal(input.value,'');
  assert.equal(ctx.get('[data-relation-value=CLIENTE]').value,'1');
  assert.equal(ctx.get('[data-relation-searchable-root] [role=listbox]').querySelectorAll('[role=option]').length,32);
  ctx.get('[data-relation-searchable-root] [role=listbox]').querySelectorAll('[role=option]')[31].click();
  assert.equal(input.value,'Cliente 32');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].CLIENTELookupId,32);
});

test('Escape cancels an unmatched edit search without discarding the editor draft',async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[
    {name:'STATUS',label:'Status',control:'select',editable:true,choices:['ATIVO','PENDENTE']},
  ],item:{id,fields:{STATUS:'ATIVO'}}})});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[role=combobox]');input.focus();
  input.value='nenhum resultado';input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  key(ctx,input,'Escape');
  assert.ok(ctx.get('[data-gallery-record-screen]'));
  assert.equal(input.value,'ATIVO');assert.equal(ctx.writes.length,0);
  key(ctx,input,'Escape');assert.equal(ctx.get('[data-gallery-record-screen]'),null);
});

for (const name of ['TIPODOCUMENTO','TIPOHOMOLOGACAO','PESSOARELACIONADA','ETAPA','TIPOMARCO','FILIAL','STATUS','IMOVEL']) test(`document editor ${name} browses, clears and searches beyond the visible batch`, async t => {
  const calls=[];
  const current='POLÍTICA VALE ALIMENTAÇÃO';
  const target='CERTIDÃO ATUALIZADA';
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),entity:{id:'documentos',title:'Documentos'},columns:[{
    name,label:name,control:'select',editable:true,choices:[current],
    powerApps:{closed:true,preserveCurrentValue:true,optionSources:[{kind:'related',listName:'TIPOS',valueField:'Title'}]},
  }],item:{id,fields:{[name]:current}},powerAppsOptionSearch:async(_column,_source,term,_dependencies,options)=>{
    calls.push({term,browse:options.browse});
    return term ? [{value:target,label:target}] : [{value:current,label:current},{value:'OUTRO DOCUMENTO',label:'OUTRO DOCUMENTO'}];
  }})});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[role=combobox]');
  assert.equal(input.readOnly,false);
  input.click();await new Promise(r=>setTimeout(r,340));
  assert.equal(input.value,'');
  assert.equal(ctx.get('[role=listbox]').querySelectorAll('[role=option]').length,2);
  assert.deepEqual(calls.at(-1),{term:'',browse:true});
  ctx.get('[data-searchable-clear]').click();
  assert.equal(ctx.get(`[name="${name}"]`).value,'');
  input.value='certidao';input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,340));
  assert.equal(input.value,'certidao');
  assert.equal(calls.at(-1).term,'certidao');
  assert.equal(calls.at(-1).browse,true,'typing searches the complete authorized catalog');
  const option=[...ctx.document.querySelectorAll('[role=option]')].find(option=>option.textContent===target);
  assert.ok(option,'a result absent from the initially displayed options must be selectable');
  option.click();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2][name],target);
});

test('remote dropdown read errors do not erase the current edit selection',async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[{name:'CLIENTE',label:'Cliente',control:'lookup',editable:true,relation:{kind:'lookup',listId:'clients',displayField:'Title',resolvable:true,multiple:false}}],item:{id,fields:{CLIENTELookupId:1,CLIENTE:'Cliente 1'}},relationshipSearch:async()=>{throw new Error('Sem conexão');}})});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[data-relation-searchable-root] input');input.click();await new Promise(r=>setTimeout(r,360));
  assert.equal(input.value,'');assert.equal(ctx.get('[data-relation-value=CLIENTE]').value,'1');
  key(ctx,input,'Escape');assert.equal(input.value,'Cliente 1');
});

for (const control of ['lookup','person']) test(`editable ${control} searches the full typed name and can save a cleared optional value`,async t=>{
  const calls=[];
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[{
    name:'PESSOA',label:'Pessoa',control,editable:true,relation:{kind:control,listId:'people',displayField:'Title',principalType:'peopleOnly',resolvable:true,multiple:false},
  }],item:{id,fields:{PESSOALookupId:1,PESSOA:'Pessoa atual'}},relationshipSearch:async(_column,term)=>{
    calls.push(term);return [{id:99,label:'Maria Silva'}];
  }})});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[data-relation-searchable-root] [role=combobox]');
  input.value='Maria Silva';input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,340));
  assert.equal(calls.at(-1),'Maria Silva');
  ctx.get('[role=option]').click();
  assert.equal(ctx.get('[data-relation-value]').value,'99');
  ctx.get('[data-searchable-clear]').click();
  input.blur();
  assert.equal(input.value,'');assert.equal(ctx.get('[data-relation-value]').value,'');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].PESSOALookupId,null);
});

test('clearing a remote edit starts a fresh browse and stale results cannot restore the selection or reopen on blur',async t=>{
  const requests=[];
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[{
    name:'TIPODOCUMENTO',label:'Tipo de documento',control:'select',editable:true,choices:['ATUAL'],
    powerApps:{closed:true,preserveCurrentValue:true,optionSources:[{kind:'related',listName:'TIPOS',valueField:'Title'}]},
  }],item:{id,fields:{TIPODOCUMENTO:'ATUAL'}},powerAppsOptionSearch:(_column,_source,term,_deps,options)=>{
    const response=deferred();requests.push({term,signal:options.signal,response});return response.promise;
  }})});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[role=combobox]');
  input.focus();input.click();
  await new Promise(r=>setTimeout(r,340));
  input.value='novo';input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,340));
  assert.equal(requests[0].signal.aborted,true);
  ctx.get('[data-searchable-clear]').click();
  await new Promise(r=>setTimeout(r,340));
  assert.equal(requests.at(-1).term,'');
  assert.equal(requests[1].signal.aborted,true);
  input.blur();
  requests[1].response.resolve([{value:'NOVO',label:'NOVO'}]);
  requests.at(-1).response.resolve([{value:'OUTRO',label:'OUTRO'}]);await settle();
  assert.equal(input.value,'');assert.equal(ctx.get('[name=TIPODOCUMENTO]').value,'');
  assert.equal(ctx.get('[role=listbox]').hidden,true);
});

test('required edit choice can be cleared but cannot submit empty, and read-only choices remain blocked',async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[
    {name:'TIPODOCUMENTO',label:'Tipo',control:'select',editable:true,required:true,choices:['A','B']},
    {name:'FIXO',label:'Fixo',control:'select',editable:true,readOnly:true,choices:['X','Y']},
  ],item:{id,fields:{TIPODOCUMENTO:'A',FIXO:'X'}}})});
  click(ctx,'edit');await settle();await settle();
  assert.equal(ctx.get('[data-searchable-field=FIXO] [role=combobox]').disabled,true);
  assert.equal(ctx.get('[data-searchable-field=FIXO] [data-searchable-clear]'),null);
  ctx.get('[data-searchable-clear]').click();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  assert.equal(ctx.writes.length,0);
  assert.equal(ctx.get('[data-searchable-field=TIPODOCUMENTO] [role=combobox]').validity.valueMissing,true);
});

test('real document contract clears the selected type and revokes its old options when homologation changes',async t=>{
  const {default:entities}=await import('../../../portal/catalog/entities.js');
  const {resolvePowerAppsUiContract}=await import('../../../portal/catalog/powerapps-ui-contract.js');
  const entity=entities.find(entity=>entity.id==='documentos-operacionais');
  const contract=resolvePowerAppsUiContract(entity,['TIPOHOMOLOGACAO','TIPODOCUMENTO'].map(name=>({name,label:name,control:'text',editable:true})),{mode:'edit'});
  const old='POLÍTICA VALE ALIMENTAÇÃO';
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),entity,contract,columns:contract.formColumns,
    item:{id,fields:{TIPOHOMOLOGACAO:'HOMOLOGAÇÃO MÃO DE OBRA',TIPODOCUMENTO:old}},
    powerAppsOptionSearch:async(_column,_source,_term,deps)=>{
      assert.equal(deps.TIPOHOMOLOGACAO,'HOMOLOGAÇÃO FILIAL');
      return [{value:'CERTIDÃO FILIAL',label:'CERTIDÃO FILIAL'}];
    },
  })});
  click(ctx,'edit');await settle();await settle();
  ctx.get('[data-searchable-field=TIPOHOMOLOGACAO] [role=combobox]').click();
  [...ctx.document.querySelectorAll('[role=option]')].find(option=>option.textContent==='HOMOLOGAÇÃO FILIAL').click();
  const type=ctx.get('[data-searchable-field=TIPODOCUMENTO] [role=combobox]');
  assert.equal(type.value,'');assert.equal(ctx.get('[name=TIPODOCUMENTO]').value,'');
  type.click();await new Promise(r=>setTimeout(r,340));
  const choices=[...ctx.document.querySelectorAll('[data-searchable-field=TIPODOCUMENTO] [role=option]')].map(option=>option.textContent);
  assert.deepEqual(choices,['CERTIDÃO FILIAL'],'old-category selections must not be offered again');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].TIPODOCUMENTO,null);
});

test('real document contract cascades homologation invalidation through person to milestone',async t=>{
  const {default:entities}=await import('../../../portal/catalog/entities.js');
  const {resolvePowerAppsUiContract}=await import('../../../portal/catalog/powerapps-ui-contract.js');
  const entity=entities.find(entity=>entity.id==='documentos-operacionais');
  const contract=resolvePowerAppsUiContract(entity,['TIPOHOMOLOGACAO','PESSOARELACIONADA','TIPOMARCO'].map(name=>({name,label:name,control:'text',editable:true})),{mode:'edit'});
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),entity,contract,columns:contract.formColumns,
    item:{id,fields:{TIPOHOMOLOGACAO:'HOMOLOGAÇÃO MÃO DE OBRA',PESSOARELACIONADA:'PESSOA ANTIGA',TIPOMARCO:'MARCO ANTIGO'}},
    powerAppsOptionSearch:async()=>[],
  })});
  click(ctx,'edit');await settle();await settle();
  ctx.get('[data-searchable-field=TIPOHOMOLOGACAO] [role=combobox]').click();
  [...ctx.document.querySelectorAll('[role=option]')].find(option=>option.textContent==='HOMOLOGAÇÃO FILIAL').click();
  for(const name of ['PESSOARELACIONADA','TIPOMARCO']) {
    assert.equal(ctx.get(`[name=${name}]`).value,'',name);
    assert.equal(ctx.get(`[data-searchable-field=${name}] [role=combobox]`).value,'',name);
  }
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].PESSOARELACIONADA,null);
  assert.equal(ctx.writes[0][2].TIPOMARCO,null);
});

async function realContractContext(id) {
  const {default:entities}=await import('../../../portal/catalog/entities.js');
  const {resolvePowerAppsUiContract}=await import('../../../portal/catalog/powerapps-ui-contract.js');
  const entity=entities.find(entity=>entity.id==='lancamentos');
  const contract=resolvePowerAppsUiContract(entity,['CONTRATO','MEDICAOPARCIAL'].map(name=>({name,label:name,control:'text',editable:true})),{mode:'edit'});
  return {...context(id),entity,contract,columns:contract.formColumns,item:{id,fields:{CONTRATO:'CT-ANTIGO',MEDICAOPARCIAL:'12'}}};
}

test('real contract provider result stays visible when search matches a hidden signature field',async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...await realContractContext(id),
    powerAppsOptionSearch:async()=>[{value:'CT-23',label:'23 - EMPRESA (CT-23)',data:{NUMEROCONTRATO:'CT-23',ID:'23'}}],
  })});
  click(ctx,'edit');await settle();await settle();
  const input=ctx.get('[data-searchable-field=CONTRATO] [role=combobox]');
  input.value='ASSINATURA-XYZ';input.dispatchEvent(new ctx.dom.window.Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,340));
  assert.equal(input.value,'ASSINATURA-XYZ');
  const option=ctx.get('[data-searchable-field=CONTRATO] [role=option]');
  assert.equal(option?.textContent,'23 - EMPRESA (CT-23)');
  option.click();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].CONTRATO,'CT-23');assert.equal(ctx.writes[0][2].MEDICAOPARCIAL,'23');
});

test('clearing the real shared contract selector clears its linked measurement in the patch',async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...await realContractContext(id),powerAppsOptionSearch:async()=>[]})});
  click(ctx,'edit');await settle();await settle();
  ctx.get('[data-searchable-field=CONTRATO] [data-searchable-clear]').click();
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].CONTRATO,null);assert.equal(ctx.writes[0][2].MEDICAOPARCIAL,null);
});

test('clearing cascading selections terminates safely even with cyclic dependency metadata',async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:['A','B'].map(name=>({
    name,label:name,control:'select',editable:true,choices:[],powerApps:{closed:true,preserveCurrentValue:true,
      optionSources:[{kind:'dependent',listName:'TIPOS',valueField:'Title',dependsOn:[{fieldName:name==='A'?'B':'A',targetField:'Title'}]}],
    },
  })),item:{id,fields:{A:'ANTIGO A',B:'ANTIGO B'}},powerAppsOptionSearch:async()=>[]})});
  click(ctx,'edit');await settle();await settle();
  ctx.get('[data-searchable-field=A] [data-searchable-clear]').click();
  assert.equal(ctx.get('[name=A]').value,'');assert.equal(ctx.get('[name=B]').value,'');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.deepEqual(ctx.writes[0][2],{A:null,B:null});
});

test('payroll screen preserves edits while source values refresh and omits read-only fields on save', async t => {
  let source = 200;
  const ctx = await setup(t, { presentation: 'screen', loadEditor: async id => ({
    ...context(id),
    columns: [
      { name: 'DATA', label: 'Data', control: 'date', editable: true },
      { name: 'VALORUNITARIO', label: 'Valor unitário', control: 'number', editable: true, readOnly: true },
      { name: 'QTD', label: 'Quantidade', control: 'number', editable: true, readOnly: true },
    ],
    item: { id, fields: { DATA: '2026-09-28', VALORUNITARIO: 200, QTD: 4 } },
    refreshDerivedValues: async () => ({ VALORUNITARIO: source, QTD: 5 }),
  }) });
  click(ctx, 'edit'); await settle(); await settle();
  assert.equal(ctx.get('[data-gallery-record-screen]').getAttribute('role'), 'region');
  assert.equal(ctx.get('[data-gallery-record-screen]').hasAttribute('aria-modal'), false);
  const date = ctx.get('[name=DATA]'); date.value = '2026-09-29';
  assert.equal(ctx.get('[name=VALORUNITARIO]').readOnly, true);
  source = 300;
  ctx.dom.window.dispatchEvent(new ctx.dom.window.Event('focus'));
  await settle();
  assert.equal(ctx.get('[name=VALORUNITARIO]').value, '300');
  assert.equal(date.value, '2026-09-29');
  ctx.get('[data-dynamic-form]').dispatchEvent(new ctx.dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await confirmReview(ctx);
  await settle();
  assert.deepEqual(ctx.writes[0][2], { DATA: '2026-09-29' });
});

test('resetting payroll form refreshes the financial values of its restored launch', async t => {
  const ctx = await setup(t, { loadEditor: async id => ({
    ...context(id), columns: [
      { name: 'IDLANCAMENTO', label: 'Lançamento', control: 'number', editable: true },
      { name: 'VALORUNITARIO', label: 'Valor', control: 'number', editable: true, readOnly: true },
    ], item: { id, fields: { IDLANCAMENTO: 1, VALORUNITARIO: 100 } },
    refreshDerivedValues: async draft => ({ VALORUNITARIO: Number(draft.IDLANCAMENTO) * 100 }),
  }) });
  click(ctx, 'edit'); await settle(); await settle();
  const link = ctx.get('[name=IDLANCAMENTO]'); link.value = '2';
  link.dispatchEvent(new ctx.dom.window.Event('change')); await settle();
  assert.equal(ctx.get('[name=VALORUNITARIO]').value, '200');
  ctx.get('form').reset(); await settle();
  assert.equal(link.value, '1');
  assert.equal(ctx.get('[name=VALORUNITARIO]').value, '100');
});

for(const [control,multiple] of [['lookup',false],['lookup',true],['person',true]]) for(const withLabel of [true,false]) test(`locked supplier ${control} is omitted from UI validation and submission (multiple ${multiple}, label ${withLabel})`,async t=>{
  const ctx=await setup(t,{loadEditor:async id=>({...context(id),columns:[
    {name:'DATA',label:'Data',control:'date',editable:true},
    {name:'FORNECEDOR',label:'Fornecedor',control,editable:true,readOnly:true,disabled:true,allowMultipleValues:multiple,relation:{kind:control,listId:'suppliers',displayField:'Title',resolvable:true,multiple}},
  ],item:{id,fields:{DATA:'2026-09-28',FORNECEDORLookupId:multiple?[3]:3,...(withLabel?{FORNECEDOR:multiple?['CLEITON']:'CLEITON'}:{})}},relationshipSearch:async()=>{throw new Error('Fornecedor bloqueado não deve pesquisar');}})});
  click(ctx,'edit');await settle();await settle();ctx.get('[name=DATA]').value='2026-09-29';
  ctx.get('[data-dynamic-form]').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true}));await settle();
  await confirmReview(ctx);
  assert.deepEqual(ctx.writes.map(row=>row[2]),[{DATA:'2026-09-29'}]);
});

test("record buttons have distinct accessible edit/delete icons", async t => {
  const ctx = await setup(t);
  assert.equal(ctx.buttons.className, "gallery-record-actions");
  assert.equal(ctx.get('[data-gallery-action="edit"]').getAttribute("aria-label"), "Editar item de ID 42");
  assert.equal(ctx.get('[data-gallery-action="delete"]').getAttribute("aria-label"), "Deletar item de ID 42");
  assert.equal(ctx.get('[data-gallery-action="edit"]').textContent, "✏️", "all gallery editors use the yellow pencil already present in chat");
  assert.equal(ctx.get('[data-gallery-action="edit"]').querySelector("svg"), null, "the former blue SVG pencil is gone");
  assert.equal(ctx.buttons.querySelectorAll('svg[aria-hidden="true"]').length, 1);
});

test("delete requires exact confirmation and Não closes without writes", async t => {
  const ctx = await setup(t);
  const trigger = ctx.get('[data-gallery-action="delete"]');
  trigger.focus(); trigger.click();
  const dialog = ctx.get('[data-gallery-record-dialog]');
  assert.equal(dialog.getAttribute("role"), "dialog");
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.ok(ctx.get("#gallery").contains(dialog));
  assert.equal(dialog.querySelector("h2").textContent, "Tem certeza que deseja deletar o item de ID 42?");
  assert.deepEqual([...dialog.querySelectorAll("button")].map(b => b.textContent), ["Sim", "Não"]);
  assert.deepEqual(ctx.writes, []);
  dialog.querySelector('[data-gallery-confirm="no"]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  assert.equal(ctx.document.activeElement, trigger);
  assert.deepEqual(ctx.writes, []);
});

test("Sim blocks duplicate writes and awaits gallery refresh", async t => {
  const mutation = deferred(), refresh = deferred();
  let writes = 0, changes = 0;
  const ctx = await setup(t, { deleteItem: async () => { writes++; await mutation.promise; }, onChanged: async () => { changes++; await refresh.promise; } });
  click(ctx, "delete");
  const yes = ctx.get('[data-gallery-confirm="yes"]');
  yes.click(); yes.click();
  assert.equal(writes, 1);
  assert.equal(yes.disabled, true);
  assert.equal(ctx.get('[data-gallery-confirm="no"]').disabled, true);
  mutation.resolve(); await settle();
  assert.equal(changes, 1);
  assert.ok(ctx.get('[data-gallery-record-dialog]'));
  refresh.resolve(); await settle();
  assert.ok(ctx.get('[data-gallery-delete-success]'));
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
});

test("successful deletion with failed refresh retries only the refresh", async t => {
  let writes = 0, refreshes = 0;
  const ctx = await setup(t, { deleteItem: async () => { writes++; }, onChanged: async () => { if (++refreshes === 1) throw new Error("Falha ao atualizar"); } });
  click(ctx, "delete");
  ctx.get('[data-gallery-confirm="yes"]').click(); await settle();
  assert.equal(writes, 1);
  assert.match(ctx.get('[role="alert"]').textContent, /concluída.*Falha ao atualizar/);
  assert.ok(ctx.get('[data-gallery-delete-success]'));
  assert.equal(ctx.get('[data-gallery-confirm="yes"]'), null);
  ctx.get('[data-gallery-refresh-retry]').click(); await settle();
  assert.equal(writes, 1);
  assert.equal(refreshes, 2);
  assert.ok(ctx.get('[data-gallery-delete-success]'));
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
});

test("delete errors keep confirmation and record actionable for retry", async t => {
  let attempts = 0;
  const ctx = await setup(t, { deleteItem: async () => { if (++attempts === 1) throw new Error("Sem conexão"); } });
  click(ctx, "delete");
  ctx.get('[data-gallery-confirm="yes"]').click(); await settle();
  assert.match(ctx.get('[role="alert"]').textContent, /Sem conexão/);
  assert.equal(ctx.get('[data-gallery-delete-success]'), null);
  assert.equal(ctx.get('[data-gallery-confirm="yes"]').disabled, false);
  assert.ok(ctx.buttons.isConnected);
  ctx.get('[data-gallery-confirm="yes"]').click(); await settle();
  assert.equal(attempts, 2);
  assert.equal(ctx.changes[0].operation, "delete");
});

test("closing deletion success focuses the gallery and never reactivates a stale deleted card", async t => {
  const ctx = await setup(t);
  const trigger = ctx.get('[data-gallery-action="delete"]');
  trigger.focus(); trigger.click();
  ctx.get('[data-gallery-confirm="yes"]').click(); await settle();
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(trigger.disabled, true);
  assert.equal(ctx.document.activeElement, ctx.get('#gallery'));
  trigger.dispatchEvent(new ctx.dom.window.MouseEvent('click', { bubbles: true }));
  assert.equal(ctx.get('[data-gallery-confirm="yes"]'), null);
});

test("dialog traps Tab and Escape never bubbles to the outer gallery", async t => {
  const ctx = await setup(t);
  let outerKeys = 0;
  ctx.get("#gallery").addEventListener("keydown", () => outerKeys++);
  click(ctx, "delete");
  const yes = ctx.get('[data-gallery-confirm="yes"]'), no = ctx.get('[data-gallery-confirm="no"]');
  no.focus(); key(ctx, no, "Tab");
  assert.equal(ctx.document.activeElement, yes);
  key(ctx, yes, "Tab", { shiftKey: true });
  assert.equal(ctx.document.activeElement, no);
  key(ctx, no, "Escape");
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  assert.equal(outerKeys, 0);
});

test("closed editor load cannot replace a newer deletion dialog", async t => {
  const loading = deferred();
  const ctx = await setup(t, { loadEditor: () => loading.promise });
  click(ctx, "edit"); ctx.actions.close(); click(ctx, "delete");
  loading.resolve(context("42")); await settle(); await settle();
  assert.equal(ctx.get('[data-gallery-record-dialog] h2').textContent, "Tem certeza que deseja deletar o item de ID 42?");
  assert.equal(ctx.get('[data-dynamic-form]'), null);
});

test("touch cancellation closes editor while metadata is pending and ignores late completion", async t => {
  const loading = deferred();
  const ctx = await setup(t, { loadEditor: () => loading.promise });
  click(ctx, "edit");
  const cancel = ctx.get('[data-gallery-editor-cancel]');
  assert.ok(cancel, "loading editor provides a visible cancel button");
  assert.equal(cancel.textContent, "Cancelar");
  assert.equal(cancel.disabled, false);
  cancel.click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  loading.resolve(context("42")); await settle(); await settle();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  assert.equal(ctx.get('[data-dynamic-form]'), null);
  assert.deepEqual(ctx.writes, []);
});

test("forced close keeps mutation latched until settled and suppresses stale refresh", async t => {
  const deleting = deferred();
  const ctx = await setup(t, { deleteItem: () => deleting.promise });
  click(ctx, "delete"); ctx.get('[data-gallery-confirm="yes"]').click(); ctx.actions.close();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  assert.equal(ctx.get('[data-gallery-action="delete"]').disabled, true);
  click(ctx, "delete"); assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
  deleting.resolve(); await settle();
  assert.equal(ctx.changes.length, 0);
  assert.equal(ctx.get('[data-gallery-action="delete"]').disabled, true);
  const other = ctx.actions.render({ id: '43', fields: {} });
  ctx.get('#gallery').append(other);
  assert.equal(other.querySelector('[data-gallery-action="delete"]').disabled, false);
});

test("failed metadata load offers retry and never exposes a fake editor", async t => {
  let attempts = 0;
  const ctx = await setup(t, { loadEditor: async id => { if (++attempts === 1) throw new Error("Metadados indisponíveis"); return context(id); } });
  click(ctx, "edit"); await settle();
  assert.match(ctx.get('[role="alert"]').textContent, /Metadados indisponíveis/);
  assert.equal(ctx.get('[data-dynamic-form]'), null);
  ctx.get('[data-gallery-editor-retry]').click(); await settle(); await settle();
  assert.ok(ctx.get('[data-dynamic-form]'));
  assert.equal(ctx.get('[name="Title"]').value, "Original");
});

test("metadata editor retains failed fields and saves through callback", async t => {
  let attempts = 0;
  const ctx = await setup(t, { saveEditor: async (context, fields) => { assert.equal(context.item.id, "42"); assert.equal(fields.Title, "ALTERADO"); if (++attempts === 1) throw new Error("Falha ao salvar"); return { id: "42", fields }; } });
  click(ctx, "edit"); await settle(); await settle();
  ctx.get('[name="Title"]').value = "Alterado";
  const form = ctx.get('[data-dynamic-form]');
  form.dispatchEvent(new ctx.dom.window.Event("submit", { bubbles: true, cancelable: true })); await settle();
  await confirmReview(ctx);
  assert.match(ctx.get('[role="alert"]').textContent, /Falha ao salvar/);
  assert.equal(ctx.get('[name="Title"]').value, "Alterado");
  form.dispatchEvent(new ctx.dom.window.Event("submit", { bubbles: true, cancelable: true })); await settle();
  await confirmReview(ctx);
  assert.equal(ctx.changes[0].operation, "edit");
  assert.equal(ctx.changes[0].item.fields.Title, "ALTERADO");
  assert.ok(ctx.get('[data-gallery-edit-success]'));
  assert.match(ctx.get('[data-gallery-edit-success]').textContent, /ALTERADO/);
  ctx.get('[data-gallery-receipt-close]').click();
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
});

test("editor converts ISO dates for native controls while retaining the original record", async t => {
  const original = { Title: "Original", Day: "2026-09-30T03:00:00Z", Time: "2026-09-30T15:30:00Z" };
  const ctx = await setup(t, { loadEditor: async id => ({ ...context(id), item: { id, fields: original }, columns: [
    ...context(id).columns,
    { name: "Day", label: "Data", control: "date", editable: true, hidden: false },
    { name: "Time", label: "Hora", control: "datetime-local", editable: true, hidden: false },
  ] }) });
  click(ctx, "edit"); await settle(); await settle();
  assert.equal(ctx.get('[name="Day"]').value, "2026-09-30");
  assert.equal(ctx.get('[name="Time"]').value, "2026-09-30T15:30");
  assert.equal(original.Day, "2026-09-30T03:00:00Z");
});

test("saved editor locks fields after refresh failure and retries without a second save", async t => {
  let saves = 0, refreshes = 0;
  const ctx = await setup(t, {
    saveEditor: async (context, fields) => { saves++; return { ...context.item, fields }; },
    onChanged: async () => { if (++refreshes === 1) throw new Error("Falha de atualização"); },
  });
  click(ctx, "edit"); await settle(); await settle();
  ctx.get('[data-dynamic-form]').dispatchEvent(new ctx.dom.window.Event("submit", { bubbles: true, cancelable: true })); await settle();
  await confirmReview(ctx);
  assert.ok(ctx.get('[data-gallery-edit-success]'));
  assert.equal(ctx.get('[data-form-save]'), null);
  assert.equal(ctx.get('[data-gallery-receipt-close]').disabled, false);
  ctx.get('[data-gallery-refresh-retry]').click(); await settle();
  assert.equal(saves, 1);
  assert.equal(refreshes, 2);
});

test("ambiguous Power Apps forms require a known variant before editing", async t => {
  const loads = [];
  const ctx = await setup(t, { loadEditor: async (id, options) => { loads.push(options); return options?.formVariantId ? context(id) : { ...context(id), contract: { requiresVariantSelection: true, formVariants: [{ id: "form1", label: "Formulário comprovado" }, { id: "form2", label: "Cadastro alternativo" }] } }; } });
  click(ctx, "edit"); await settle();
  const select = ctx.get('[data-gallery-form-variant]');
  assert.ok(select); assert.equal(ctx.get('[data-dynamic-form]'), null);
  const input = ctx.get('[role=combobox]');
  assert.ok(input); assert.equal(input.readOnly, false);
  input.focus();
  input.value += 'comprovado';
  input.dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
  assert.deepEqual([...ctx.document.querySelectorAll('[role=option]')].map(option => option.textContent), ['Formulário comprovado']);
  assert.equal(loads.length, 1, 'typing does not choose a form variant');
  [...ctx.document.querySelectorAll('[role=option]')].find(option=>option.textContent==='Formulário comprovado').click(); await settle(); await settle();
  assert.equal(loads.at(-1).formVariantId, "form1");
  assert.ok(ctx.get('[data-dynamic-form]'));
});

test("Power Apps choice keyboard selection stays inside editor and rejects arbitrary text", async t => {
  const ctx = await setup(t, { loadEditor: async id => ({ ...context(id), columns: [{
    name: "Status", label: "Status", control: "select", choices: ["ABERTO", "FECHADO"],
    editable: true, hidden: false, required: true, powerApps: { closed: true },
  }], item: { id, fields: { Status: "ABERTO" } } }) });
  click(ctx, "edit"); await settle(); await settle();
  const input = ctx.get('[role="combobox"]');
  input.value = "Inventado";
  input.dispatchEvent(new ctx.dom.window.Event("input", { bubbles: true }));
  assert.equal(input.value, 'Inventado');
  ctx.get('form').dispatchEvent(new ctx.dom.window.Event('submit',{bubbles:true,cancelable:true})); await settle();
  assert.equal(ctx.writes.length, 0);
  input.value = "FECHADO";
  input.dispatchEvent(new ctx.dom.window.Event("input", { bubbles: true }));
  key(ctx, input, "ArrowDown"); key(ctx, input, "Escape");
  assert.ok(ctx.get('[data-gallery-record-dialog]'), "Escape closes the nested choices first");
  key(ctx, input, "ArrowDown"); key(ctx, input, "ArrowDown"); key(ctx, input, "Enter");
  assert.equal(ctx.writes.length, 0, "choice Enter does not submit the form");
  ctx.get('[data-dynamic-form]').dispatchEvent(new ctx.dom.window.Event("submit", { bubbles: true, cancelable: true })); await settle();
  await confirmReview(ctx);
  assert.equal(ctx.writes[0][2].Status, "FECHADO");
});

test("custom editor callback errors are handled without unhandled rejection", async t => {
  const ctx = await setup(t, { onEdit: async row => { assert.equal(row.id, "42"); throw new Error("Erro do editor existente"); }, onError: async () => { throw new Error("Erro ao notificar"); } });
  click(ctx, "edit"); await settle();
  assert.equal(ctx.get('[data-gallery-action="edit"]').disabled, false);
  assert.equal(ctx.get('[data-gallery-record-dialog]'), null);
});
