const CHILD_LISTS = ['PROVISÃO PGTOS', 'PROVISAO PGTOS', 'PROVISAO PAGAMENTOS'];
const MAX_PAGES = 100;
const key = value => String(value || '').replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toUpperCase();
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const authError = error => [401, 403].includes(Number(error?.status));
const scheduledPayrollWarning = 'Ao excluir este descritivo, o vínculo programado com o IDFOLHA será desfeito imediatamente.';

function stale(message, cause) {
  return Object.assign(new Error(`${message} Abra uma nova prévia e confirme novamente antes de excluir.`, {cause}), {
    code: 'PROVISION_DESCRIPTION_DELETE_STALE', requiresPreview: true,
  });
}
function identity(value) {
  if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d{0,14}$/.test(String(value))) {
    throw stale('A identidade do descritivo/provisão é inválida.');
  }
  return String(value);
}
function version(item) {
  const tags = ['eTag', '@odata.etag', 'odata.etag'].map(name => item?.[name]).filter(value => value != null);
  const tag = tags[0];
  // A single HTTP entity tag: no wildcard, header injection, or tag list.
  if (typeof tag !== 'string' || !/^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]+"$/.test(tag)
    || /^(?:W\/)?"\*"$/.test(tag) || tags.some(value => value !== tag)) {
    throw stale('A versão ETag do descritivo/provisão não é segura.');
  }
  return tag;
}
function descriptor(columns, logical) {
  if (!Array.isArray(columns) || columns.complete === false || columns.partial || columns.truncated
    || columns.some(column => !object(column))) throw stale('Os metadados não foram comprovados.');
  const internal = columns.filter(column => key(column.name) === logical);
  const matches = internal.length ? internal : columns.filter(column => key(column.displayName) === logical);
  if (matches.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(matches[0].name)) {
    throw stale(`Os metadados únicos de ${logical} não foram comprovados.`);
  }
  return matches[0];
}
function display(fields, name) {
  const value = fields[name];
  if (value == null) return '';
  if (typeof value !== 'string') throw stale(`O campo ${name} da confirmação é inválido.`);
  return value;
}
function linkValue(fields, name) {
  const value = fields[name];
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw stale('O vínculo DESCRITIVOPROVISAO é inválido.');
  return value.trim() ? identity(value.trim()) : '';
}

/** Frozen public previews are capabilities; versions and retry progress never leave this instance. */
export function createProvisionDescriptionDeletion({repository, siteKey = 'personal', assertSession = () => {}} = {}) {
  const operations = new WeakMap(), busy = new Set();
  const provisionOperations = new WeakMap();

  function active() {
    try { assertSession(); }
    catch (cause) {
      throw Object.assign(new Error(`A sessão mudou. Abra uma nova prévia e confirme novamente. ${cause?.message || ''}`, {cause}), {
        code: 'PROVISION_DESCRIPTION_DELETE_SESSION', requiresPreview: true,
      });
    }
  }
  async function remote(method, ...args) {
    const readOnly = ['resolveList', 'getColumns', 'getItemsPage', 'getItem'].includes(method);
    for (let attempt = 0; ; attempt++) {
      active();
      try { return await repository[method](siteKey, ...args); }
      catch (cause) {
        // Retry only reads, once, with the same page/item and session. A lost
        // mutation response must still be reconciled by its exact item GET.
        if (!readOnly || attempt !== 0 || !['request_timeout', 'network_error'].includes(cause?.code)) throw cause;
      } finally { active(); } // Includes rejected requests; never recover under another account.
    }
  }
  async function contract() {
    const [parent, child] = await Promise.all([
      remote('resolveList', ['DESCRITIVOPROVISAO']), remote('resolveList', CHILD_LISTS),
    ]);
    if (parent?.status !== 'resolved' || child?.status !== 'resolved'
      || typeof parent.id !== 'string' || !parent.id.trim() || typeof child.id !== 'string' || !child.id.trim() || child.id === parent.id) {
      throw stale('As listas pai e filha não foram comprovadas.');
    }
    const [parentColumns, childColumns] = await Promise.all([
      remote('getColumns', parent.id), remote('getColumns', child.id),
    ]);
    const link = descriptor(childColumns, 'DESCRITIVOPROVISAO');
    if (!object(link.text) || link.text.allowMultipleLines || link.lookup || link.number || link.calculated || link.computed) {
      throw stale('O vínculo DESCRITIVOPROVISAO requer metadados textuais simples.');
    }
    const scheduled = childColumns.some(column => key(column.name) === 'FOLHAPROGRAMADA')
      ? descriptor(childColumns, 'FOLHAPROGRAMADA').name : '';
    const launch = scheduled && childColumns.some(column => key(column.name) === 'IDLANCAMENTOS')
      ? descriptor(childColumns, 'IDLANCAMENTOS').name : '';
    return {
      parentList: parent.id, childList: child.id, link: link.name,
      parentSupplier: descriptor(parentColumns, 'FORNECEDOR').name,
      childSupplier: descriptor(childColumns, 'FORNECEDOR').name,
      product: descriptor(childColumns, 'PRODUTO').name,
      status: descriptor(childColumns, 'STATUS').name,
      scheduled, launch,
    };
  }
  function record(item, schema, isParent = false) {
    if (!object(item) || !object(item.fields)) throw stale('O registro do descritivo/provisão é inválido.');
    if (isParent && String(item.fields.NFEORIGEM ?? '').trim()) {
      throw new Error('Este descritivo tem vínculo com a nota fiscal. A exclusão comum deixaria a nota apontando para um descritivo excluído.');
    }
    const id = identity(item.id), eTag = version(item);
    return isParent
      ? {id, eTag, supplier: display(item.fields, schema.parentSupplier)}
      : {id, eTag, supplier: display(item.fields, schema.childSupplier), product: display(item.fields, schema.product),
        status: display(item.fields, schema.status), link: linkValue(item.fields, schema.link),
        scheduledPayroll: schema.scheduled ? display(item.fields, schema.scheduled).trim() : '',
        launch: schema.launch ? String(item.fields[schema.launch] ?? '').trim() : ''};
  }
  async function scan(schema, parentId) {
    const children = [], seenIds = new Set(), cursors = new Set();
    // Keep default item metadata (including ETag), but avoid fetching every
    // provision field on every page. The complete, unfiltered set is required.
    const fields = [...new Set([schema.link, schema.childSupplier, schema.product, schema.status, schema.scheduled, schema.launch].filter(Boolean))];
    const query = `$expand=fields($select=${fields.join(',')})&$top=100`;
    let cursor = '';
    // Enumerate the whole child list. Filtering on pending reminders would hide paid children.
    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber++) {
      const page = await remote('getItemsPage', schema.childList, query, {
        pageNumber, maxPages: MAX_PAGES, ...(cursor ? {cursor} : {}),
      });
      if (!Array.isArray(page?.items) || typeof page.hasMore !== 'boolean'
        || [page, page.items].some(value => value.complete === false || value.partial || value.truncated)
        || (page.batchCount != null && page.batchCount !== page.items.length)) {
        throw stale('A enumeração das provisões está incompleta ou malformada.');
      }
      for (const item of page.items) {
        if (!object(item) || !object(item.fields)) throw stale('A enumeração retornou um registro inválido.');
        const childId = identity(item.id);
        if (seenIds.has(childId)) throw stale('A enumeração retornou uma identidade de provisão duplicada.');
        seenIds.add(childId);
        const link = linkValue(item.fields, schema.link);
        if (link === parentId) children.push(record(item, schema));
      }
      if (!page.hasMore) {
        if (page.nextLink != null && page.nextLink !== '') throw stale('O cursor de paginação é conflitante.');
        return children.sort((left, right) => Number(left.id) - Number(right.id));
      }
      if (typeof page.nextLink !== 'string' || !page.nextLink.trim() || cursors.has(page.nextLink)) {
        throw stale('A paginação não retornou um cursor único.');
      }
      cursors.add(page.nextLink); cursor = page.nextLink;
    }
    throw stale('A enumeração de todas as provisões excedeu o limite seguro de páginas.');
  }
  function same(actual, expected) {
    return Object.keys(actual).every(name => actual[name] === expected[name]);
  }
  async function read(operation, state, isParent = false) {
    let item;
    try { item = await remote('getItem', isParent ? operation.schema.parentList : operation.schema.childList, state.id, '$expand=fields'); }
    catch (cause) {
      // Only an exact item GET may prove absence, and only after OUR intended DELETE.
      if (Number(cause?.status) !== 404) throw cause;
      if (!state.attempted) throw stale(`O registro ${state.id} desapareceu sem uma exclusão desta operação.`, cause);
      return null;
    }
    const actual = record(item, operation.schema, isParent);
    if (state.done || !same(actual, state)) throw stale(`O registro ${state.id} ou sua versão/vínculo mudou desde a confirmação.`);
    return actual;
  }
  async function verify(operation) {
    const schema = await contract();
    if (!same(schema, operation.schema)) throw stale('O contrato das listas mudou desde a confirmação.');
    const parent = await read(operation, operation.parent, true);
    const linked = await scan(schema, operation.parent.id), listed = new Map(linked.map(child => [child.id, child]));
    for (const child of linked) {
      const expected = operation.children.find(candidate => candidate.id === child.id);
      if (!expected || expected.done || !same(child, expected)) throw stale('O conjunto ou as versões das provisões vinculadas mudou.');
    }
    // Read EVERY confirmed child before the first mutation, including those believed deleted on retry.
    for (const child of operation.children) {
      const actual = await read(operation, child);
      if (actual) {
        if (!listed.has(child.id)) throw stale(`A provisão ${child.id} não consta da enumeração confirmada.`);
      } else {
        if (listed.has(child.id)) throw stale('A enumeração e a leitura individual das provisões não conferem.');
        child.done = true;
      }
    }
    if (!parent) {
      if (linked.length || operation.children.some(child => !child.done)) throw stale('O pai desapareceu antes da conclusão das provisões.');
      operation.parent.done = true;
    }
  }
  async function erase(operation, state, isParent = false) {
    const current = await read(operation, state, isParent);
    if (!current) { state.done = true; return; }
    active();
    state.attempted = true;
    let failure;
    try {
      if (isParent || operation.recoverChildren) {
        // Keep an exact recycle receipt so an unexpected new child can retain
        // its ORIGINAL parent ID (including fields/attachments) via restoration.
        state.receipt = await remote('recycleItem', isParent ? operation.schema.parentList : operation.schema.childList, state.id, {eTag: state.eTag});
      } else await remote('deleteItem', operation.schema.childList, state.id, {eTag: state.eTag});
    }
    catch (cause) {
      if (cause.requiresPreview || authError(cause)) throw cause;
      if (Number(cause?.status) === 412) throw stale(`A versão do registro ${state.id} mudou durante a exclusão.`, cause);
      failure = cause;
    }
    // Success and lost responses both require absence of the exact intended item.
    if (await read(operation, state, isParent)) {
      throw failure || new Error(`A exclusão do registro ${state.id} ainda não foi comprovada. Tente novamente.`);
    }
    state.done = true;
  }
  async function restoreParent(operation) {
    const state = operation.parent;
    if (!state.receipt) throw stale(`A exclusão do descritivo ${state.id} não pôde ser finalizada com segurança. `
      + 'O retorno da lixeira não foi recebido; confira e restaure o descritivo pela lixeira do SharePoint antes de continuar.');
    let restored;
    try { restored = await remote('getItem', operation.schema.parentList, state.id, '$expand=fields'); }
    catch (cause) { if (Number(cause?.status) !== 404) throw cause; }
    if (!restored) {
      let failure;
      try { await remote('restoreRecycledItem', operation.schema.parentList, state.id, state.receipt); }
      catch (cause) { if (cause.requiresPreview || authError(cause)) throw cause; failure = cause; }
      try { restored = await remote('getItem', operation.schema.parentList, state.id, '$expand=fields'); }
      catch (cause) { throw failure || cause; }
    }
    const current = record(restored, operation.schema, true);
    if (current.id !== state.id) throw stale('A restauração não devolveu o descritivo original.');
    state.done = false;
    throw stale(`O descritivo ${state.id} foi restaurado para preservar os vínculos. ${operation.restoreReason}`);
  }
  async function preview(value) {
    active();
    const id = identity(value), schema = await contract();
    // These are independent reads. Keep the complete, fresh child enumeration
    // (including paid/legacy whitespace links), but do not wait for the parent
    // response before starting its pages. Mutations still use verify() below.
    const [item, children] = await Promise.all([
      remote('getItem', schema.parentList, id, '$expand=fields'), scan(schema, id),
    ]);
    return groupContext(schema, id, item, children);
  }

  function groupContext(schema, id, item, children) {
    const parent = record(item, schema, true);
    if (parent.id !== id) throw stale('A identidade do descritivo consultado não confere.');
    if (children.some(child => child.scheduledPayroll && child.launch)) {
      throw new Error('Uma provisão deste descritivo já possui lançamento e o vínculo com a folha ainda está sendo concluído.');
    }
    const context = Object.freeze({id, supplier: parent.supplier,
      ...(children.some(child => child.scheduledPayroll) ? {scheduledPayrollWarning} : {}),
      children: Object.freeze(children.map(child => Object.freeze({id: child.id, supplier: child.supplier, product: child.product, status: child.status}))),
    });
    operations.set(context, {schema, parent: {...parent, attempted: false, done: false},
      children: children.map(child => ({...child, attempted: false, done: false})), invalid: null, result: null});
    return context;
  }
  async function remove(context, options = {}) {
    const operation = object(context) ? operations.get(context) : null;
    if (!operation || options?.confirm !== true) throw new Error('A exclusão requer a prévia original e confirmação explícita.');
    if (busy.has(operation.parent.id)) throw new Error('A exclusão deste descritivo já está em andamento.');
    busy.add(operation.parent.id);
    try {
      active();
      if (operation.invalid) throw operation.invalid;
      if (operation.result) return operation.result;
      if (operation.restoreReason) await restoreParent(operation);
      if (typeof repository.recycleItem !== 'function' || typeof repository.restoreRecycledItem !== 'function') {
        throw stale('A exclusão recuperável do descritivo não está disponível. Nenhum registro foi excluído.');
      }
      await verify(operation);
      if (!operation.parent.done) {
        for (const child of operation.children) {
          if (child.done) continue;
          await read(operation, operation.parent, true);
          await erase(operation, child);
        }
        // A fresh complete enumeration must prove no linked children before deleting the parent.
        await verify(operation);
        if (operation.children.some(child => !child.done)) throw stale('Ainda existem provisões vinculadas ao descritivo.');
        if (!operation.parent.done) await erase(operation, operation.parent, true);
      }
      // Text foreign keys have no atomic server-side constraint. Recycle the
      // parent reversibly and verify AFTER that boundary, never pretend this is
      // a cross-list transaction. An unshown concurrent child is NOT deleted.
      try {
        if ((await scan(operation.schema, operation.parent.id)).length) {
          throw new Error('Outra provisão foi vinculada durante a exclusão.');
        }
      } catch (cause) {
        operation.restoreReason = cause?.message || 'Não foi possível conferir os vínculos depois da exclusão.';
        await restoreParent(operation);
      }
      operation.result = Object.freeze({id: operation.parent.id,
        deletedChildIds: Object.freeze(operation.children.map(child => child.id)), deleted: true});
      return operation.result;
    } catch (cause) {
      const requiresPreview = Boolean(cause.requiresPreview || authError(cause));
      if (requiresPreview) operation.invalid = cause;
      if (operation.parent.attempted || operation.children.some(child => child.attempted)) {
        const deletedChildIds = Object.freeze(operation.children.filter(child => child.done).map(child => child.id));
        const error = Object.assign(new Error(`A exclusão do descritivo ${operation.parent.id} ficou incompleta e pode ter realizado ação parcial. `
          + `Provisões com exclusão comprovada: ${deletedChildIds.join(', ') || 'nenhuma'}. `
          + (requiresPreview ? 'Abra uma nova prévia e confirme novamente para tentar concluir. ' : 'Tente novamente com esta mesma confirmação para concluir. ')
          + (cause?.message || ''), {cause}), {
          code: 'PROVISION_DESCRIPTION_DELETE_INCOMPLETE', id: operation.parent.id, deletedChildIds,
          requiresPreview, retryable: !requiresPreview,
        });
        throw error;
      }
      throw cause;
    } finally { busy.delete(operation.parent.id); }
  }

  async function previewProvision(value, {eTag} = {}) {
    const id = identity(value), schema = await contract();
    const child = record(await remote('getItem', schema.childList, id, '$expand=fields'), schema);
    if (child.id !== id) throw stale('A identidade da provisão consultada não confere.');
    if (eTag !== undefined && eTag !== child.eTag) throw stale('A versão da provisão mudou desde a confirmação.');
    if (child.scheduledPayroll && child.launch) {
      throw new Error('A provisão já possui lançamento e o vínculo com a folha ainda está sendo concluído.');
    }
    let group, missingParent = false;
    if (child.link) {
      const linked = await scan(schema, child.link);
      if (!linked.some(row => same(row, child))) throw stale('A provisão mudou durante a consulta dos vínculos.');
      if (linked.length === 1) {
        const parent = await remote('getItem', schema.parentList, child.link, '$expand=fields').catch(error => {
          if (Number(error?.status) === 404) return null;
          throw error;
        });
        if (parent) {
          group = groupContext(schema, child.link, parent, linked);
          operations.get(group).recoverChildren = true;
        }
        else missingParent = true;
      }
    }
    const context = Object.freeze({id, parentId: child.link, deletesDescription: Boolean(group), supplier: child.supplier,
      ...(child.scheduledPayroll ? {scheduledPayrollWarning} : {}),
      children: Object.freeze([Object.freeze({id, supplier: child.supplier, product: child.product, status: child.status})])});
    provisionOperations.set(context, {schema, child: {...child, attempted: false, done: false}, group, missingParent, result: null});
    return context;
  }

  async function restoreProvision(schema, child, receipt) {
    const get = () => remote('getItem', schema.childList, child.id, '$expand=fields').catch(error => {
      if (Number(error?.status) === 404) return null;
      throw error;
    });
    let restored = await get(), failure;
    if (!restored) {
      try { await remote('restoreRecycledItem', schema.childList, child.id, receipt); }
      catch (error) { failure = error; }
      restored = await get();
    }
    if (!restored || String(restored.id) !== child.id || record(restored, schema).link !== child.link) {
      throw failure || new Error('Não foi possível confirmar a restauração da provisão.');
    }
  }

  async function removeProvision(context, options = {}) {
    const operation = provisionOperations.get(context);
    if (!operation || options.confirm !== true) throw new Error('A exclusão requer a prévia original e confirmação explícita.');
    if (operation.result) return operation.result;
    const {child, group, schema, missingParent} = operation;
    if (group) {
      if (operation.running) throw new Error('A exclusão desta provisão já está em andamento.');
      operation.running = true;
      try {
        const result = await remove(group, options);
        operation.result = Object.freeze({id: child.id, deleted: true, deletedChildIds: result.deletedChildIds, deletedDescriptionId: result.id});
        return operation.result;
      } catch (cause) {
        const state = operations.get(group).children[0];
        if (state.receipt) {
          const parent = await remote('getItem', schema.parentList, child.link, '$expand=fields').catch(error => {
            if (Number(error?.status) === 404) return null;
            throw error;
          });
          if (parent) {
            await restoreProvision(schema, child, state.receipt);
            throw stale('A provisão foi restaurada porque a exclusão do descritivo não foi concluída.', cause);
          }
        }
        throw cause;
      } finally { operation.running = false; }
    }
    const lock = child.link || `provision:${child.id}`;
    if (busy.has(lock)) throw new Error('Uma exclusão das provisões deste descritivo já está em andamento.');
    busy.add(lock);
    try {
      if (!same(await contract(), schema)) throw stale('O contrato das listas mudou desde a confirmação.');
      await read(operation, child);
      if (missingParent) {
        const parent = await remote('getItem', schema.parentList, child.link, '$expand=fields').catch(error => {
          if (Number(error?.status) === 404) return null;
          throw error;
        });
        if (parent) throw stale('O descritivo foi restaurado. Confira a exclusão das provisões vinculadas.');
        await erase(operation, child);
      } else if (child.link) {
        const linked = await scan(schema, child.link);
        if (linked.length < 2 || !linked.some(row => same(row, child))) {
          throw stale('O conjunto de provisões mudou. Confira se o descritivo também será excluído.');
        }
        if (typeof repository.recycleItem !== 'function' || typeof repository.restoreRecycledItem !== 'function') {
          throw stale('A exclusão recuperável da provisão não está disponível.');
        }
        // Another user can delete a sibling between the scan and this write.
        // Keep a reversible receipt so the last provision cannot disappear without the parent confirmation.
        operation.recoverChildren = true;
        try {
          await erase(operation, child);
          if (!(await scan(schema, child.link)).length) throw new Error('Outra provisão foi excluída durante a operação.');
        } catch (cause) {
          if (!child.receipt) throw stale('A exclusão da provisão precisa ser conferida novamente.', cause);
          await restoreProvision(schema, child, child.receipt);
          throw stale('A provisão foi restaurada para preservar o descritivo. Confira os vínculos atuais.', cause);
        }
      } else await erase(operation, child);
      operation.result = Object.freeze({id: child.id, deleted: true, deletedChildIds: Object.freeze([child.id]), deletedDescriptionId: ''});
      return operation.result;
    } finally { busy.delete(lock); }
  }

  return Object.freeze({preview, remove, previewProvision, removeProvision});
}
