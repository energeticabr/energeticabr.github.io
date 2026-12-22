import { ENTITIES } from "../../../../portal/catalog/entities.js";
import { resolvePowerAppsUiContract } from "../../../../portal/catalog/powerapps-ui-contract.js";
import { mapSharePointColumns, validateFormValues } from "../../../../portal/data/column-mapper.js";
import { createForm43StatusPolicy } from './orders-form43-locks.js';
import { payrollEditorColumns, createPayrollSourceReader, payrollFieldKey } from './payroll-editor-policy.js';
import { isPayrollAllocation } from './payroll-pending-allocation.js';
import { createPayrollSheetReader } from './payroll-sheet-options.js';
import { createPayrollLaunchReader } from './payroll-launch-options.js';
import { createPayrollSheetAttachments } from './payroll-sheet-attachments.js';
import { payrollProvisionId } from './payroll-provision-source.js';
import { payrollTaxType } from './payroll-tax-competence.js';
import { validateAttachment } from '../../../../portal/data/attachments.js';
import { createAcquisitionProgress } from './acquisition-progress.js';

function key(value) {
  return String(value || "").replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function idValue(value) {
  const id = String(value ?? "").trim();
  if (!/^[1-9]\d{0,14}$/.test(id)) throw new RangeError("O ID do registro não é válido.");
  return id;
}

const attachmentKey = name => String(name || '').trim().toLocaleLowerCase('pt-BR');
function verifiedAttachments(files) {
  if (!Array.isArray(files) || files.some(file => !file || typeof file.name !== 'string' || !file.name.trim()
    || /[\\/\u0000-\u001f]/.test(file.name))) throw new Error('Não foi possível confirmar os anexos deste registro.');
  return files;
}

function version(value) {
  const eTag = String(value ?? "").trim();
  if (!eTag || eTag === "*") throw new Error("Recarregue o registro; a versão ETag não foi identificada.");
  return eTag;
}

function frozenCopy(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(frozenCopy));
  if (value && typeof value === "object") return Object.freeze(Object.fromEntries(Object.entries(value).map(([name, item]) => [name, frozenCopy(item)])));
  return value;
}

function abort(signal) {
  if (signal?.aborted) throw signal.reason || new DOMException("A consulta foi cancelada.", "AbortError");
}

function inputName(column) {
  return ["lookup", "person"].includes(column.control) ? `${column.name}LookupId` : column.name;
}

function relationshipSearchDescriptor(column) {
  const relation = column.relation;
  if (!relation) throw new Error("A origem relacional não está disponível.");
  if (relation.multiple !== true) return relation;
  const safeDisplayField = /^[A-Za-z_][A-Za-z0-9_]*$/.test(relation.displayField || "");
  const safeSource = relation.kind === "lookup" ? Boolean(relation.listId)
    : relation.kind === "person" && String(relation.principalType || "").toLowerCase() === "peopleonly";
  if (!safeDisplayField || !safeSource || column.powerApps?.ambiguous || column.powerApps?.sharedControlAnchor) {
    throw new Error(`A opção de ${column.label} não pôde ser comprovada.`);
  }
  // Search individual options of a multi-value field using its owned metadata.
  return Object.freeze({ ...relation, multiple: false, resolvable: true });
}

function comparable(value, column) {
  if (value == null || value === "") return "";
  if (column.control === "date") return String(value).slice(0, 10);
  if (column.control === "datetime-local") return String(value).slice(0, 16);
  if (column.control === "email") return String(value).trim();
  if (["lookup", "person", "number", "currency"].includes(column.control) && !Array.isArray(value)) return String(Number(value));
  if (Array.isArray(value)) return JSON.stringify(value.map(String));
  return String(value);
}

function selections(value, column) {
  if (value == null || value === "") return [];
  if (Array.isArray(value)) return value.map(String);
  const serialization = column.powerApps?.multipleSerialization;
  if (column.allowMultipleValues && serialization?.kind === "concat" && serialization.delimiter?.trim()) {
    return String(value).split(serialization.delimiter).map(v => v.trim()).filter(Boolean);
  }
  return [String(value)];
}

function concreteSources(source) {
  if (source?.kind === "conditional") return [...(source.branches || []).flatMap(branch => concreteSources(branch.source)), ...concreteSources(source.fallback)];
  return [source].filter(Boolean);
}

function sourceDependencies(source) {
  return [...(source?.dependsOn || []), ...(source?.selector ? [source.selector] : []),
    ...(source?.availability?.lookup?.dependency ? [source.availability.lookup.dependency] : []),
    ...(source?.availability?.candidateDependencies || []),
    ...(source?.branches || []).flatMap(branch => sourceDependencies(branch.source)),
    ...(source?.fallback ? sourceDependencies(source.fallback) : [])];
}

function recordValue(columns, fields, reference) {
  const wanted = key(reference);
  const column = columns.find(c => key(c.name) === wanted || key(c.label) === wanted);
  return column ? fields[inputName(column)] ?? fields[column.name] : Object.entries(fields).find(([name]) => key(name) === wanted)?.[1];
}

function resolvedSource(source, columns, fields) {
  if (source.kind !== "conditional") return source;
  const value = String(recordValue(columns, fields, source.selector?.fieldName) ?? "").trim().toUpperCase();
  const branch = source.branches?.find(candidate => candidate.when?.operator === "else"
    || candidate.when?.values?.some(item => String(item).trim().toUpperCase() === value));
  return branch?.source || source.fallback;
}

function dependenciesFor(source, columns, fields) {
  return Object.fromEntries((source.dependsOn || []).flatMap(dependency => {
    const value = recordValue(columns, fields, dependency.fieldName);
    if ((value == null || value === "") && dependency.optional) return [];
    return [[dependency.fieldName, value ?? ""]];
  }));
}

const supplierReferenceLists = new Map([
  ["DESCRITIVOETAPAATUAL", "DEMONSTRATIVOETAPA"],
  ["MEDICAOATUAL", "EMPREITEIRO"],
]);

async function supplierReferenceLabels(columns, fields, search, signal) {
  return Promise.all(columns.map(async column => {
    const listName = supplierReferenceLists.get(key(column.label)) || supplierReferenceLists.get(key(column.name));
    if (!listName || column.control !== "select" || column.allowMultipleValues) return column;
    const source = column.powerApps?.optionSources?.find(option => option.listName === listName && option.valueField === "ID");
    if (!source) return column;
    const prepared = { ...column, showSelectionChip: true };
    const value = fields[column.name];
    const id = String(value ?? "").trim();
    if (!search || !/^[1-9]\d{0,14}$/.test(id)) return prepared;
    try {
      // A saved reference can outlive the status or branch filters for new selections.
      const { displayFields, computedFields } = source;
      const options = await search({ kind: "related", listName, valueField: "ID", displayFields, computedFields },
        id, {}, { exactValue: true, limit: 1, signal });
      const option = options.find(candidate => String(candidate.value) === id);
      if (typeof option?.label === "string" && option.label.trim()) {
        prepared.optionLabels = { ...column.optionLabels, [value]: option.label };
      }
    } catch {
      abort(signal);
    }
    return prepared;
  }));
}

function availabilityRule(source) {
  const rule = source?.availability;
  const field = value => typeof value === 'string' && value.trim() && value.length <= 128 && !/[\u0000-\u001f]/.test(value);
  const dependency = (value, target = false) => field(value?.fieldName) && (!target || field(value.targetField))
    && (value.valueFrom === undefined || value.valueFrom === 'record')
    && (value.optional === undefined || typeof value.optional === 'boolean')
    && (value.transform === undefined || value.transform?.kind === 'split-first'
      && typeof value.transform.separator === 'string' && value.transform.separator.length > 0
      && value.transform.separator.length <= 20 && !/[\u0000-\u001f]/.test(value.transform.separator));
  return ['related', 'filtered-list', 'dependent'].includes(source?.kind)
    && rule?.kind === 'lookup-value-exists-or-blank'
    && rule.whenBlank === 'source' && rule.whenFound === 'source' && rule.whenMissing === 'empty'
    && field(rule.lookup?.listName) && field(rule.lookup?.matchField) && field(rule.lookup?.valueField)
    && dependency(rule.lookup?.dependency) && field(rule.candidateField)
    && (rule.candidateDependencies === undefined || Array.isArray(rule.candidateDependencies)
      && rule.candidateDependencies.every(value => dependency(value, true)))
    && (source.dependsOn === undefined || Array.isArray(source.dependsOn)
      && source.dependsOn.every(value => dependency(value, true))) ? rule : null;
}

function dependencyText(value, dependency, transform = false) {
  if (value != null && !['string', 'number', 'boolean'].includes(typeof value)) return null;
  const text = String(value ?? '').trim();
  return transform && dependency.transform ? text.split(dependency.transform.separator, 1)[0].trim() : text;
}

function typedColumns(rawColumns, entity, metadataOnly) {
  const verified = metadataOnly ? rawColumns.filter(c => ["text", "multilineText", "number", "currency", "dateTime", "boolean", "choice", "lookup", "personOrGroup", "calculated"].some(type => c?.[type] != null)) : rawColumns;
  return mapSharePointColumns(verified, entity).map(column => {
    const raw = verified.find(c => c.name === column.name);
    return Object.freeze({ ...column, allowMultipleValues: raw?.choice?.allowMultipleValues === true
      || raw?.lookup?.allowMultipleValues === true || raw?.personOrGroup?.allowMultipleSelection === true,
      ...(raw?.choice?.preserveCurrentValue === true ? {
        powerApps: { ...column.powerApps, preserveCurrentValue: true },
      } : {}),
      ...(raw?.choice?.filterableInEdit === true ? { filterableInEdit: true } : {}) });
  });
}

/** Edit contexts belong to one service instance; their loaded ETag is never refreshed on save. */
export function createGalleryRecordData({ repository, siteKey = "personal", listAliases = [], listName, resolveList, metadataOnly = false, entity: suppliedEntity, now=()=>new Date(), assertSession=()=>{}, persistEdit, prepareEditColumns, readOnlyEditFields = [] } = {}) {
  const aliases = new Set([listName, ...listAliases].map(key));
  const entity = suppliedEntity || ENTITIES.find(candidate => candidate.listNames.some(name => aliases.has(key(name))))
    || (metadataOnly ? Object.freeze({ id: `gallery-${key(listName).toLowerCase()}`, title: listName, siteKey, immutableFields: [], messageFields: [] }) : null);
  const contexts = new WeakMap();
  const isPayroll = key(listName) === 'FOLHAPGTO';
  const isPayrollSheet = key(listName) === 'IDFOLHA';
  const readPayrollSource = isPayroll ? createPayrollSourceReader(repository, siteKey) : null;
  const payrollSheets=isPayroll?createPayrollSheetReader(repository,siteKey,now):null;
  const payrollLaunches=isPayroll?createPayrollLaunchReader(repository,siteKey):null;

  async function assertNoPayrollAllocations(field, rawId, signal) {
    const id = idValue(rawId);
    const message = 'Não foi possível conferir as aplicações em folha. Atualize e tente novamente.';
    assertSession();
    abort(signal);
    const payroll = await repository.resolveList(siteKey, ['FOLHAPGTO'], { signal });
    if (payroll?.status !== 'resolved' || !payroll.id) throw new Error(message);
    const query = '$select=id&$expand=fields($select=Title,' + field + ')&$top=100';
    const seen = new Set();
    let cursor;
    for (let pageNumber = 1; pageNumber <= 100; pageNumber++) {
      assertSession();
      abort(signal);
      const page = await repository.getItemsPage(siteKey, payroll.id, query,
        { signal, pageNumber, maxPages: 100, ...(cursor ? { cursor } : {}) });
      assertSession();
      abort(signal);
      if (!Array.isArray(page?.items) || typeof page.hasMore !== 'boolean'
        || page.hasMore !== Boolean(page.nextLink) || page.nextLink && seen.has(page.nextLink)) throw new Error(message);
      for (const row of page.items) {
        if (!row?.fields || typeof row.fields !== 'object' || Array.isArray(row.fields)) throw new Error(message);
        if (isPayrollAllocation(row.fields) && String(row.fields[field] ?? '').trim().replace(/\.0+$/, '') === id) {
          throw new Error(field === 'IDFOLHA'
            ? 'Esta folha tem valores aplicados no relatório de IDFOLHA. O fornecedor, a competência e a exclusão estão bloqueados.'
            : 'Este lançamento tem valores aplicados no relatório de IDFOLHA. Continue o vínculo pelo relatório de pendências.');
        }
      }
      if (!page.hasMore) return;
      cursor = page.nextLink;
      seen.add(cursor);
    }
    throw new Error(message);
  }

  async function currentItem(list, id, signal) {
    if (typeof repository.getItem !== "function") throw new Error("A consulta segura do registro não está disponível.");
    abort(signal);
    const item = await repository.getItem(siteKey, list.id, id, "$expand=fields", signal ? { signal } : {});
    abort(signal);
    if (!item || String(item.id) !== id) throw new Error("O SharePoint não devolveu o registro solicitado.");
    const eTag = version(item.eTag || item["@odata.etag"] || item["odata.etag"]);
    return frozenCopy({ ...item, id, eTag, fields: item.fields || {} });
  }

  async function loadEditor(rawId, { signal, onProgress, formVariantId, includeAttachments = true } = {}) {
    if (!entity) throw new Error("Não foi possível identificar o formulário seguro desta lista.");
    if (typeof repository.getColumns !== "function") throw new Error("Os metadados do formulário não estão disponíveis.");
    const withAttachments = includeAttachments !== false && !isPayrollSheet && typeof repository.listAttachments === 'function';
    const progress = createAcquisitionProgress({ signal, onProgress }, ['list', 'item', 'schema',
      ...(isPayroll ? ['derived', 'payrollContext'] : []), ...(prepareEditColumns ? ['prepareColumns'] : []),
      ...(withAttachments ? ['attachments'] : []), 'context'], assertSession);
    const id = idValue(rawId), list = frozenCopy(await resolveList(signal));
    progress.step('list');
    let [item, rawColumns] = await Promise.all([
      currentItem(list, id, signal).then(value => { progress.step('item'); return value; }),
      Promise.resolve(repository.getColumns(siteKey, list.id, { ...(signal ? { signal } : {}), onProgress: progress.forward('schema') }))
        .then(value => { progress.step('schema'); return value; }),
    ]);
    const refreshDerivedValues = isPayroll ? async (draft = {}, options = {}) => {
      const derived = await readPayrollSource({ ...item.fields, ...draft }, options.signal);
      return Object.fromEntries(Object.entries(derived).map(([name, value]) => [
        rawColumns.find(c => payrollFieldKey(c.name) === name)?.name || name, value,
      ]));
    } : undefined;
    if (isPayroll) {
      item = frozenCopy({ ...item, fields: { ...item.fields, ...await refreshDerivedValues({}, { signal }) } });
      progress.step('derived');
    }
    const allocationLocked = isPayroll && isPayrollAllocation(item.fields);
    const fixedPayrollLink = isPayroll && (allocationLocked || Boolean(payrollProvisionId(item.fields)));
    abort(signal);
    const mapped = typedColumns(Array.isArray(rawColumns) ? rawColumns : [], entity, metadataOnly);
    let contract = resolvePowerAppsUiContract(entity, mapped, { mode: "edit", ...(formVariantId ? { formVariantId } : {}) });
    if (formVariantId && !contract.formVariants.some(variant => variant.id === formVariantId)) throw new Error("A variante de formulário solicitada não foi comprovada.");
    if (metadataOnly && !contract.hasForm) {
      const safeColumns = Object.freeze(mapped.filter(c => c.editable && !c.hidden));
      contract = Object.freeze({ ...contract, hasForm: safeColumns.length > 0, readOnly: safeColumns.length === 0,
        metadataOnly: true, formColumns: safeColumns });
    }
    const sheetColumn=isPayroll?rawColumns.find(c=>payrollFieldKey(c.name)==='IDFOLHA'):null;
    const sheetSupplier=isPayroll?Object.entries(item.fields).find(([name])=>payrollFieldKey(name)==='FORNECEDOR')?.[1]:null;
    const launchColumn=isPayroll?rawColumns.find(c=>payrollFieldKey(c.name)==='IDLANCAMENTO'):null;
    const taxIdentityLocked=isPayroll&&!allocationLocked&&payrollTaxType(Object.entries(item.fields).find(([name])=>payrollFieldKey(name)==='TIPOPGTO')?.[1]);
    const needsTaxSheet = Boolean(taxIdentityLocked && sheetColumn);
    const needsSheets = Boolean(sheetColumn && !fixedPayrollLink && !taxIdentityLocked);
    const needsLaunches = Boolean(launchColumn && !fixedPayrollLink && !taxIdentityLocked);
    const contextProgress = isPayroll ? createAcquisitionProgress({ signal, onProgress: progress.forward('payrollContext') },
      [...(needsTaxSheet ? ['taxSheet'] : []), ...(needsSheets ? ['sheets'] : []), ...(needsLaunches ? ['launches'] : []), 'context'], assertSession) : null;
    const taxCompetence=needsTaxSheet ? await payrollSheets.assertSheet(item.fields[sheetColumn.name],sheetSupplier,{allowHistorical:true}) : '';
    if (needsTaxSheet) contextProgress.step('taxSheet');
    const [sheetOptions,launchOptions]=await Promise.all([
      Promise.resolve(needsSheets ? payrollSheets.options(sheetSupplier,{signal}):[])
        .then(value => { if (needsSheets) contextProgress.step('sheets'); return value; }),
      Promise.resolve(needsLaunches ? payrollLaunches.options({signal}):[])
        .then(value => { if (needsLaunches) contextProgress.step('launches'); return value; }),
    ]);
    contextProgress?.step('context');
    if (isPayroll) progress.step('payrollContext');
    abort(signal);
    let formColumns = isPayrollSheet ? contract.formColumns.map(column =>
      (key(column.name) === 'STATUS' || key(column.label) === 'STATUS') && !column.allowMultipleValues
        && ['text', 'textarea', 'select'].includes(column.control)
        ? { ...column, control: 'select', allowMultipleValues: false, choices: ['ATIVO', 'INATIVO'],
          // Match the selector's trimmed label without changing the stored value.
          optionLabels: { ...column.optionLabels,
            ...(typeof item.fields[column.name] === 'string' && item.fields[column.name]
              ? { [item.fields[column.name]]: item.fields[column.name].trim() || 'Sem status' } : {}) },
          powerApps: { closed: true, preserveCurrentValue: true } }
        : column) : contract.formColumns;
    if (prepareEditColumns) {
      formColumns = await prepareEditColumns({ columns:formColumns,rawColumns,item,signal,onProgress:progress.forward('prepareColumns') });
      progress.step('prepareColumns');
    }
    if (entity.id === "fornecedores" && contract.formVariant?.formName === "EDITARFORNECEDOR") {
      const search = repository.searchPowerAppsOptions?.bind(repository, siteKey);
      formColumns = await supplierReferenceLabels(formColumns, item.fields, search, signal);
    }
    abort(signal);
    const locked = new Set(readOnlyEditFields.map(key));
    const columns = frozenCopy((isPayroll ? payrollEditorColumns(formColumns,sheetOptions,launchOptions,{lockTaxIdentity:taxIdentityLocked}) : formColumns)
      .filter(column => key(column.name) !== 'FOLHAOPERACAO')
      .map(column => fixedPayrollLink || locked.has(key(column.name)) ? { ...column, readOnly: true, disabled: true, editable: true, ...(fixedPayrollLink ? { required: false } : {}) } : column));
    contract = frozenCopy({ ...contract, formColumns: columns, ...(fixedPayrollLink ? { readOnly: true } : {}) });
    const descriptors = new Map(columns.map(column => [column.name, column]));
    const relationshipOptions = new Map();
    // Availability helpers may only use this record or values returned by its
    // owned catalogs; a derived candidate also needs the matching lookup proof.
    const optionValues = new Map(), availabilityProofs = new Map();
    const provenDependency = (dependency, value, transform = false) => {
      if (typeof value !== 'string' || !value.trim()) return false;
      const original = dependencyText(recordValue(columns, item.fields, dependency.fieldName), dependency, transform);
      if (original === value) return true;
      if (dependency.valueFrom === 'record') return false;
      const parent = columns.find(column => key(column.name) === key(dependency.fieldName) || key(column.label) === key(dependency.fieldName));
      return parent?.editable && !parent.readOnly && !parent.hidden
        && [...(optionValues.get(parent.name) || [])].some(candidate => dependencyText(candidate, dependency, transform) === value);
    };
    const provenDependencies = (source, values) => {
      if (!values || typeof values !== 'object' || Array.isArray(values)) return false;
      const dependencies = source.dependsOn || [];
      return Object.keys(values).every(name => dependencies.some(dependency => dependency.fieldName === name))
        && dependencies.every(dependency => !Object.hasOwn(values, dependency.fieldName)
          ? dependency.optional === true : provenDependency(dependency, values[dependency.fieldName]));
    };
    const allowedColumn = candidate => {
      const column = descriptors.get(candidate?.name);
      if (!column || !column.editable || column.readOnly || column.hidden) throw new Error("O campo solicitado não pertence ao formulário editável.");
      return column;
    };
    const relationshipSearch = async (candidate, term, options = {}) => {
      const column = allowedColumn(candidate);
      if (!column.relation || typeof repository.searchRelationshipOptions !== "function") throw new Error("A origem relacional não está disponível.");
      const results = await repository.searchRelationshipOptions(siteKey, list.id, relationshipSearchDescriptor(column), term, options);
      if (!relationshipOptions.has(column.name)) relationshipOptions.set(column.name, new Map());
      for (const option of results) relationshipOptions.get(column.name).set(String(option.id), frozenCopy(option));
      return results;
    };
    const powerAppsOptionSearch = async (candidate, source, term, dependencies = {}, options = {}) => {
      const column = allowedColumn(candidate);
      const sources = (column.powerApps?.optionSources || []).flatMap(concreteSources);
      const sameSource = proven => JSON.stringify(proven) === JSON.stringify(source);
      const original = sources.find(sameSource);
      let lookupProof;
      if (!original && !String(term ?? '').trim() && !column.powerApps?.ambiguous && !column.powerApps?.sharedControlAnchor) {
        for (const proven of sources) {
          const rule = availabilityRule(proven);
          if (!rule) continue;
          const lookupValue = source?.fixedFilters?.[0]?.value;
          const lookupSource = { kind: 'filtered-list', ...(rule.lookup.entityId ? { entityId: rule.lookup.entityId } : {}),
            listName: rule.lookup.listName, valueField: rule.lookup.valueField,
            fixedFilters: [{ fieldName: rule.lookup.matchField, operator: 'eq', value: lookupValue }],
            displayFields: [rule.lookup.valueField], searchFields: [rule.lookup.valueField] };
          if (sameSource(lookupSource) && provenDependency(rule.lookup.dependency, lookupValue, true)
            && provenDependencies(lookupSource, dependencies)) {
            lookupProof = { proven, lookupValue };
            break;
          }
          const { availability: _availability, ...base } = proven;
          const candidateSource = value => ({ ...base,
            ...(proven.kind === 'dependent' ? { dependsOn: rule.candidateDependencies?.length ? rule.candidateDependencies : proven.dependsOn } : {}),
            fixedFilters: [...(proven.fixedFilters || []), { fieldName: rule.candidateField, operator: 'eq', value }] });
          if ([...(availabilityProofs.get(proven)?.values() || [])].some(value => sameSource(candidateSource(value)))
            && provenDependencies(source, dependencies)) {
            lookupProof = { candidate: true };
            break;
          }
        }
      }
      if (!original && !lookupProof) throw new Error("A origem de opções do campo não foi comprovada.");
      if (typeof repository.searchPowerAppsOptions !== "function") throw new Error("A origem de opções não está disponível.");
      if (lookupProof?.proven) availabilityProofs.get(lookupProof.proven)?.delete(lookupProof.lookupValue);
      const results = await repository.searchPowerAppsOptions(siteKey, source, term, dependencies, options);
      abort(options.signal);
      if (lookupProof?.proven && Array.isArray(results) && results.length === 1
        && ['string', 'number', 'boolean'].includes(typeof results[0]?.value)
        && String(results[0].value).trim() && typeof results[0].label === 'string' && results[0].label.trim()) {
        if (!availabilityProofs.has(lookupProof.proven)) availabilityProofs.set(lookupProof.proven, new Map());
        availabilityProofs.get(lookupProof.proven).set(lookupProof.lookupValue, String(results[0].value).trim());
      }
      if (original && Array.isArray(results)) {
        if (!optionValues.has(column.name)) optionValues.set(column.name, new Set());
        for (const option of results) if (['string', 'number', 'boolean'].includes(typeof option?.value)
          && String(option.value).trim() && typeof option.label === 'string' && option.label.trim()) optionValues.get(column.name).add(String(option.value).trim());
      }
      return results;
    };
    const isStatus = column => key(column.name) === 'STATUS' || key(column.label) === 'STATUS';
    const statusColumn = columns.find(isStatus) || (isPayrollSheet ? mapped.find(isStatus) : null);
    const form43 = entity.id === 'notas-pendentes' && contract.formVariant?.formName === 'Form43' && statusColumn
      ? createForm43StatusPolicy({ repository, siteKey, orderId: id, orderColumns: rawColumns, statusFieldName: inputName(statusColumn), orderListId: list.id }) : null;
    const evaluateFieldLocks = form43 ? (draft = {}, options = {}) => form43.evaluate({ ...item.fields, ...draft }, options) : undefined;
    const sheetAttachments = isPayrollSheet ? createPayrollSheetAttachments({ repository, siteKey, list, item, columns, currentItem, assertSession }) : null;
    let attachments = Object.freeze({ enabled: false });
    // Field-only dialogs need fresh metadata and ETags, not the full editor's
    // attachment inventory. Keep attachment capabilities disabled when omitted.
    if (withAttachments) {
      try {
        const existingFiles = frozenCopy(verifiedAttachments(await repository.listAttachments(siteKey, list.id, item.id)));
        abort(signal);
        attachments = Object.freeze({ enabled: true, canView: true,
          canEdit: !allocationLocked && typeof repository.uploadAttachment === 'function' && typeof repository.deleteAttachment === 'function',
          existingFiles,
          async readExisting(file, options) {
            const name = existingFiles.find(entry => attachmentKey(entry.name) === attachmentKey(file?.name))?.name;
            if (!name || typeof repository.downloadAttachment !== 'function') throw new Error('O anexo não está disponível neste registro.');
            assertSession();
            return repository.downloadAttachment(siteKey, list.id, item.id, name, ...(options ? [options] : []));
          } });
      } catch (error) {
        if (signal?.aborted) throw error;
        attachments = Object.freeze({ enabled: true, canView: false, canEdit: false, existingFiles: [],
          error: error?.message || 'Não foi possível consultar os anexos deste registro.' });
      }
      progress.step('attachments', { outcome: attachments.canView ? 'available' : 'unavailable' });
    }
    const context = Object.freeze({ entity: frozenCopy({ ...entity, siteKey }), columns, item, contract, relationshipSearch, powerAppsOptionSearch,
      attachments,
      ...(sheetAttachments ? { sheetAttachments } : {}),
      ...(refreshDerivedValues ? { refreshDerivedValues } : {}),
      ...(evaluateFieldLocks ? { evaluateFieldLocks } : {}) });
    contexts.set(context, { list, item, columns, contract, relationshipOptions, form43, statusColumn,sheetColumn,sheetSupplier,launchColumn,taxCompetence,sheetAttachments, attachments,
      savedFields: null, attemptedUploads: new Set(), uploadedNames: new Set(), attemptedDeletions: new Set(), deletedNames: new Set() });
    progress.step('context');
    return context;
  }

  async function validateAvailability(column, source, columns, merged, signal) {
    if (source.availability === undefined) return;
    const failure = () => new Error(`A disponibilidade de ${column.label} não pôde ser comprovada.`);
    const rule = availabilityRule(source);
    if (!rule || column.powerApps?.ambiguous || column.powerApps?.sharedControlAnchor) throw failure();
    const lookupValue = dependencyText(recordValue(columns, merged, rule.lookup.dependency.fieldName), rule.lookup.dependency, true);
    if (lookupValue === null) throw failure();
    if (!lookupValue) return; // The owned rule explicitly allows its base source when blank.
    const requestOptions = { limit: 20, ...(signal ? { signal } : {}) };
    const lookupSource = { kind: 'filtered-list', ...(rule.lookup.entityId ? { entityId: rule.lookup.entityId } : {}),
      listName: rule.lookup.listName, valueField: rule.lookup.valueField,
      fixedFilters: [{ fieldName: rule.lookup.matchField, operator: 'eq', value: lookupValue }],
      displayFields: [rule.lookup.valueField], searchFields: [rule.lookup.valueField] };
    const validOptions = options => Array.isArray(options) && options.length > 0 && options.every(option =>
      ['string', 'number', 'boolean'].includes(typeof option?.value) && String(option.value).trim()
      && typeof option.label === 'string' && option.label.trim());
    // Re-read availability from its owned sources; opening a picker is not a
    // proof that the same option remains available at submission time.
    const lookupOptions = await repository.searchPowerAppsOptions(siteKey, lookupSource, '', {}, requestOptions);
    abort(signal);
    if (!validOptions(lookupOptions) || lookupOptions.length !== 1) throw failure();
    const { availability: _availability, ...base } = source;
    const candidateSource = { ...base,
      ...(source.kind === 'dependent' ? { dependsOn: rule.candidateDependencies?.length ? rule.candidateDependencies : source.dependsOn } : {}),
      fixedFilters: [...(source.fixedFilters || []), { fieldName: rule.candidateField, operator: 'eq', value: String(lookupOptions[0].value).trim() }] };
    const candidateOptions = await repository.searchPowerAppsOptions(siteKey, candidateSource, '', dependenciesFor(candidateSource, columns, merged), requestOptions);
    abort(signal);
    if (!validOptions(candidateOptions)) throw failure();
  }

  async function validateClosed(column, value, baseline, columns, merged, signal) {
    const values = selections(value, column);
    if (!values.length) return;
    if (["lookup", "person"].includes(column.control)) {
      const relation = relationshipSearchDescriptor(column);
      if (!relation.resolvable || typeof repository.searchRelationshipOptions !== "function") throw new Error(`A opção de ${column.label} não pôde ser comprovada.`);
      const retainedIds = new Set(selections(baseline.item.fields[inputName(column)], column));
      for (const selected of values) {
        if (retainedIds.has(selected)) continue;
        const proof = baseline.relationshipOptions.get(column.name)?.get(selected);
        if (!proof) throw new Error(`Selecione uma opção válida para ${column.label}.`);
        const options = await repository.searchRelationshipOptions(siteKey, baseline.list.id, relation, proof.label, { exactId: selected, signal });
        if (!options.some(option => String(option.id) === selected)) throw new Error(`Selecione uma opção válida para ${column.label}.`);
      }
      return;
    }
    if (column.control !== "select") return;
    const sources = column.powerApps?.optionSources || [];
    const literal = (column.powerApps?.choices?.length ? column.powerApps.choices : column.choices) || [];
    const pending = values.filter(selected => !literal.map(String).includes(selected));
    const remote = sources.map(source => resolvedSource(source, columns, merged)).filter(source => ["related", "filtered-list", "dependent"].includes(source?.kind));
    if (!pending.length && !remote.some(source => source.availability !== undefined)) return;
    if (remote.length !== 1 || typeof repository.searchPowerAppsOptions !== "function") throw new Error(`Selecione uma opção válida para ${column.label}.`);
    const source = remote[0], dependencies = dependenciesFor(source, columns, merged);
    await validateAvailability(column, source, columns, merged, signal);
    for (const selected of pending) {
      const options = await repository.searchPowerAppsOptions(siteKey, source, selected, dependencies, { limit: 20, exactValue: true });
      if (!options.some(option => String(option.value) === selected)) throw new Error(`Selecione uma opção válida para ${column.label}.`);
    }
  }

  async function saveEditor(context, fields, options = {}) {
    const baseline = context && contexts.get(context);
    if (!baseline) throw new Error("O contexto de edição não pertence a esta galeria. Reabra o registro.");
    if (baseline.saving) throw new Error("A gravação desta folha já está em andamento.");
    baseline.saving = true;
    try {
      await assertAttachmentIntent(baseline, options.attachments, options.signal);
      const saved = baseline.savedFields || await persistEditor(context, fields, options);
      baseline.savedFields = saved;
      await persistAttachments(baseline, options.attachments, options.signal);
      contexts.delete(context);
      return saved;
    }
    finally { baseline.saving = false; }
  }

  async function assertAttachmentIntent(baseline, requested, signal) {
    if (baseline.sheetAttachments) return;
    const { uploads = [], deletions = [] } = requested || {};
    if (!uploads.length && !deletions.length) return;
    if (!baseline.attachments.canEdit) throw new Error('Os anexos deste registro não estão disponíveis para edição. Reabra o formulário.');
    const originals = new Set(baseline.attachments.existingFiles.map(file => attachmentKey(file.name)));
    const deletionKeys = deletions.map(attachmentKey);
    if (new Set(deletionKeys).size !== deletionKeys.length || deletionKeys.some(name => !originals.has(name))) {
      throw new Error('O anexo escolhido para exclusão não pertence a este registro. Reabra o formulário.');
    }
    const live = verifiedAttachments(await repository.listAttachments(siteKey, baseline.list.id, baseline.item.id));
    assertSession(); abort(signal);
    const liveNames = new Set(live.map(file => attachmentKey(file.name)));
    for (const file of uploads) {
      const checked = validateAttachment(file);
      if (!checked.valid) throw new Error(checked.message);
      const name = attachmentKey(checked.name);
      if (originals.has(name) || liveNames.has(name) && !baseline.attemptedUploads.has(name)) {
        throw new Error(`O anexo ${checked.name} já existe neste registro. Reabra o formulário.`);
      }
    }
    if (deletionKeys.some(name => !liveNames.has(name) && !baseline.attemptedDeletions.has(name) && !baseline.deletedNames.has(name))) {
      throw new Error('Um anexo foi alterado ou removido em outra sessão. Reabra o formulário.');
    }
  }

  async function persistAttachments(baseline, requested, signal) {
    const changes = Array.isArray(requested) ? { uploads: requested, deletions: [] } : requested || {};
    const uploads = changes.uploads || [], deletions = changes.deletions || [];
    if (!uploads.length && !deletions.length) return;
    const { list, item, attachments } = baseline;
    if (baseline.sheetAttachments && uploads.length) {
      // IDFOLHA uploads are handled by prepare(), which preserves its receipt policy.
      if (!deletions.length) return;
    } else if ((!attachments.canEdit && !baseline.sheetAttachments) || typeof repository.listAttachments !== 'function') {
      throw new Error('Os anexos deste registro não estão disponíveis para edição. Reabra o formulário.');
    }
    const originals = new Map((attachments.existingFiles || []).map(file => [attachmentKey(file.name), file.name]));
    const selectedUploads = uploads.map(file => {
      const checked = validateAttachment(file);
      if (!checked.valid) throw new Error(checked.message);
      if (originals.has(attachmentKey(checked.name))) throw new Error(`O anexo ${checked.name} já existe neste registro. Reabra o formulário para substituí-lo.`);
      return { file, name: checked.name };
    });
    const selectedDeletions = deletions.map(name => {
      const original = originals.get(attachmentKey(name));
      if (!original && !baseline.sheetAttachments) throw new Error('O anexo escolhido para exclusão não pertence a este registro.');
      return original || name;
    });
    for (const { file, name } of selectedUploads) {
      assertSession(); abort(signal);
      const live = verifiedAttachments(await repository.listAttachments(siteKey, list.id, item.id));
      if (live.some(entry => attachmentKey(entry.name) === attachmentKey(name))) {
        if (!baseline.uploadedNames.has(attachmentKey(name)) && !baseline.attemptedUploads.has(attachmentKey(name))) {
          throw new Error(`O anexo ${name} já existe neste registro. Reabra o formulário.`);
        }
        if (!baseline.uploadedNames.has(attachmentKey(name))) {
          // A previous upload may have succeeded even if its response was lost.
          baseline.uploadedNames.add(attachmentKey(name));
        }
        continue;
      }
      baseline.attemptedUploads.add(attachmentKey(name));
      await repository.uploadAttachment(siteKey, list.id, item.id, file, name, { signal });
      baseline.uploadedNames.add(attachmentKey(name));
      const confirmed = verifiedAttachments(await repository.listAttachments(siteKey, list.id, item.id));
      if (!confirmed.some(entry => attachmentKey(entry.name) === attachmentKey(name))) throw new Error(`O envio de ${name} não foi confirmado.`);
    }
    for (const name of selectedDeletions) {
      assertSession(); abort(signal);
      if (baseline.deletedNames.has(attachmentKey(name))) continue;
      const live = verifiedAttachments(await repository.listAttachments(siteKey, list.id, item.id));
      if (!live.some(entry => attachmentKey(entry.name) === attachmentKey(name))) {
        baseline.deletedNames.add(attachmentKey(name));
        continue;
      }
      if (typeof repository.deleteAttachment !== 'function') throw new Error('A exclusão de anexos não está disponível.');
      baseline.attemptedDeletions.add(attachmentKey(name));
      await repository.deleteAttachment(siteKey, list.id, item.id, name);
      const confirmed = verifiedAttachments(await repository.listAttachments(siteKey, list.id, item.id));
      if (confirmed.some(entry => attachmentKey(entry.name) === attachmentKey(name))) throw new Error(`A exclusão de ${name} não foi confirmada.`);
      baseline.deletedNames.add(attachmentKey(name));
    }
  }

  async function persistEditor(context, fields, options = {}) {
    const baseline = context && contexts.get(context);
    if (!baseline) throw new Error("O contexto de edição não pertence a esta galeria. Reabra o registro.");
    if (baseline.contract.requiresVariantSelection || baseline.contract.readOnly) throw new Error("Selecione uma variante de formulário editável comprovada.");
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("Os campos precisam ser um objeto.");
    const { columns, item, list } = baseline;
    const allowed = new Map(columns.filter(c => c.editable && !c.readOnly && !c.hidden).map(c => [inputName(c), c]));
    const scoped = options.editedFields;
    if (scoped !== undefined && (!metadataOnly || key(listName) !== 'DESCRITIVOPROVISAO'
      || !Array.isArray(scoped) || scoped.length !== 1 || !allowed.has(scoped[0])
      || !['FILIAL', 'FORNECEDOR', 'STATUS', 'VALORTOTAL', 'DATAPGTOEFETUADO', 'OBS', 'FORMAPGTO',
        'PGTOAGENDADO', 'DATAPGTOAGENDADO', 'DATAEXECUCAOAGENDAMENTO', 'DATAPREVISTOPGTO'].includes(key(scoped[0]))
      || Object.keys(fields).length !== 1 || !Object.hasOwn(fields, scoped[0]))) {
      throw new Error('O campo informado não pertence ao escopo de edição.');
    }
    for (const name of Object.keys(fields)) if (!allowed.has(name)) throw new Error(`O campo ${name} não é editável neste formulário.`);
    const raw = {}, direct = {};
    for (const [name, value] of Object.entries(fields)) {
      const column = allowed.get(name);
      if (value != null && (typeof value === "object" && !Array.isArray(value)
        || Array.isArray(value) && !column.allowMultipleValues
        || !["string", "number", "boolean", "object"].includes(typeof value))) throw new Error(`O valor do campo ${column.label} não é válido.`);
      if (Array.isArray(value) && value.some(item => !["string", "number"].includes(typeof item))) throw new Error(`O valor do campo ${column.label} não é válido.`);
      if (column.control === "checkbox" && value != null && value !== "" && typeof value !== "boolean") throw new Error(`O valor do campo ${column.label} não é válido.`);
      if (["lookup", "person"].includes(column.control) && Array.isArray(value)) {
        if (!column.allowMultipleValues || value.some(v => !Number.isInteger(Number(v)) || Number(v) <= 0)) throw new Error(`Selecione uma opção válida para ${column.label}.`);
        if (column.required && !value.length) throw new Error(`Informe o campo ${column.label}.`);
        direct[name] = value.map(Number);
      } else raw[column.name] = value;
      if (["date", "datetime-local"].includes(column.control) && value != null && value !== "") {
        const text = String(value), date = text.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(text)
          || Number.isNaN(Date.parse(text)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error(`Informe uma data válida para o campo ${column.label}.`);
      }
    }
    // A single-column editor validates required baseline values without sending
    // their normalized representations back to SharePoint.
    const requiredBaseline = scoped ? Object.fromEntries(columns.filter(c => c.required && c.editable && !c.readOnly && !c.hidden)
      .map(c => [c.name, item.fields[inputName(c)] ?? item.fields[c.name] ?? ''])) : {};
    const validation = validateFormValues({ ...requiredBaseline, ...raw }, columns, entity, { mode: "edit" });
    if (Object.keys(validation.errors).length) throw new Error(Object.values(validation.errors).join(" "));
    const normalized = { ...Object.fromEntries(Object.entries(validation.fields).filter(([name]) => !scoped || scoped.includes(name))), ...direct };
    const sheetStatus = isPayrollSheet ? baseline.statusColumn : null;
    if (sheetStatus?.control === 'select' && !sheetStatus.allowMultipleValues) {
      const name = sheetStatus.name, original = item.fields[name];
      // The renderer trims submitted strings; retaining the same selection must
      // not rewrite or reject a legacy status while another field is edited.
      if (Object.hasOwn(normalized, name) && typeof original === 'string'
        && String(normalized[name] ?? '') === original.trim()) normalized[name] = original;
    }
    if(baseline.sheetColumn&&Object.hasOwn(normalized,baseline.sheetColumn.name)) {
      idValue(normalized[baseline.sheetColumn.name]);
      if(baseline.sheetColumn.number)normalized[baseline.sheetColumn.name]=Number(normalized[baseline.sheetColumn.name]);
    }
    if(baseline.launchColumn&&Object.hasOwn(normalized,baseline.launchColumn.name)) {
      // Select controls serialize strings; preserve the actual SharePoint numeric type.
      const id=String(normalized[baseline.launchColumn.name]??'').trim();
      if(!/^[1-9]\d{0,14}$/.test(id))throw new Error('O vínculo IDLANCAMENTO é inválido.');
      if(baseline.launchColumn.number)normalized[baseline.launchColumn.name]=Number(id);
    }
    if (entity.id === "descricoes-de-medicao") {
      const end = columns.find(column => key(column.name) === "DATAFIM");
      const status = columns.find(column => key(column.name) === "STATUS");
      const endValue = end && (Object.hasOwn(normalized,inputName(end)) ? normalized[inputName(end)] : item.fields[inputName(end)]);
      if (status && String(endValue ?? "").trim()) normalized[inputName(status)] = "INATIVO";
    }
    const merged = { ...item.fields, ...normalized }, changed = {};
    if(baseline.sheetColumn)await payrollSheets.assertSheet(merged[baseline.sheetColumn.name],baseline.sheetSupplier,baseline.taxCompetence?{competence:baseline.taxCompetence}:{});
    if(baseline.launchColumn)await payrollLaunches.assertLaunch(merged[baseline.launchColumn.name]);
    if (isPayroll) await readPayrollSource(merged);
    for (const [name, value] of Object.entries(normalized)) {
      const column = allowed.get(name);
      if (comparable(value, column) !== comparable(item.fields[name], column)) changed[name] = value;
    }
    // A retained child selection must also be checked if its parent changed.
    for (const column of columns) {
      const name = inputName(column);
      const dependencies = (column.powerApps?.optionSources || []).flatMap(sourceDependencies);
      const dependencyChanged = dependencies.some(dependency => {
        const before = recordValue(columns, item.fields, dependency.fieldName), after = recordValue(columns, merged, dependency.fieldName);
        return JSON.stringify(before) !== JSON.stringify(after);
      });
      if (Object.hasOwn(changed, name) || dependencyChanged) await validateClosed(column, merged[name], baseline, columns, merged, options.signal);
    }
    if (isPayroll && baseline.launchColumn && Object.hasOwn(changed, baseline.launchColumn.name)) {
      await assertNoPayrollAllocations('IDLANCAMENTO', changed[baseline.launchColumn.name], options.signal);
    }
    if (isPayrollSheet && columns.some(column => Object.hasOwn(changed, inputName(column))
      && [column.name, column.label].some(value => ['FORNECEDOR', 'MESREFERENCIA'].includes(key(value))))) {
      await assertNoPayrollAllocations('IDFOLHA', item.id, options.signal);
    }
    let eTag = version(item.eTag);
    if (baseline.sheetAttachments) {
      const status = merged[baseline.statusColumn?.name];
      const inactive = (Array.isArray(status) ? status : [status]).some(value => String(value ?? '').trim().toUpperCase() === 'INATIVO');
      const sheetChanges = Array.isArray(options.attachments) ? { uploads: options.attachments, deletions: [] } : options.attachments || {};
      eTag = await baseline.sheetAttachments.prepare(sheetChanges.uploads || [], { inactive, deletions: sheetChanges.deletions || [], signal: options.signal });
    }
    assertSession();
    abort(options.signal);
    if (!Object.keys(changed).length) return persistEdit
      ? persistEdit({list,item,fields:changed,requestedFields:merged,signal:options.signal}) : item;
    if (baseline.form43) {
      const statusName = inputName(baseline.statusColumn);
      const statusChanged = Object.hasOwn(changed, statusName);
      const approvedDraft = String(changed[statusName] ?? item.fields[statusName] ?? '').trim().toUpperCase() === 'APROVADO';
      if (statusChanged || approvedDraft) {
        const current = await currentItem(list, item.id);
        const outgoing = { ...current.fields, ...changed };
        baseline.form43.assertApprovalDate(outgoing);
        if (statusChanged) {
          const locks = await baseline.form43.evaluate(outgoing, { refresh: true });
          const status = locks[statusName];
          if (!status.editable) throw new Error(`STATUS bloqueado: ${status.reasons.join(' ')}`);
        } else await baseline.form43.assertSubmit(outgoing);
      }
    }
    if (typeof repository.updateItem !== "function") throw new Error("A gravação segura não está disponível.");
    assertSession();
    abort(options.signal);
    const saved = persistEdit ? await persistEdit({list,item,fields:changed,requestedFields:merged,signal:options.signal})
      : await repository.updateItem(siteKey, list.id, item.id, changed, { eTag, ...(options.signal ? { signal: options.signal } : {}) });
    return saved || { id: item.id, fields: merged };
  }

  async function deleteItem(rawId, options = {}) {
    const id = idValue(rawId), list = await resolveList();
    const live = isPayroll || !Object.hasOwn(options, 'eTag') ? await currentItem(list, id) : null;
    if (isPayroll && isPayrollAllocation(live.fields)) throw new Error('Esta aplicação de folha está vinculada ao rateio do pagamento de origem.');
    const eTag = Object.hasOwn(options, "eTag") ? version(options.eTag) : live.eTag;
    if (isPayrollSheet) await assertNoPayrollAllocations('IDFOLHA', id, options.signal);
    if (typeof repository.deleteItem !== "function") throw new Error("A exclusão segura do registro não está disponível.");
    await repository.deleteItem(siteKey, list.id, id, { eTag });
    return true;
  }

  return Object.freeze({ loadEditor, saveEditor, deleteItem });
}
