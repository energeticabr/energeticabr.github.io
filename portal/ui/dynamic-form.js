import { escapeHtml } from "../core/utils.js";
import { getProvisaoPaymentStageDefaults, PROVISAO_PAYMENT_STAGE_LABELS } from "../forms/provisao-payment-stage.js?v=20260906-f3-stage-v1";
import { provisionDateKey } from "../forms/provision-parent-due.js";
import { deriveF18ImobilizadoDefaults, getF18NextMonthDepreciationDate } from "../forms/imobilizados-powerapps-rules.js?v=20260906-f18-f20-rules-v1";
import { mapSharePointColumns, validateFormValues } from "../data/column-mapper.js";
import { createSearchableSelect } from "../forms/searchable-select.js?v=20260906-suprimentos-parity-v1";
import { applyPowerAppsDefaultValues } from "../forms/powerapps-defaults.js";
import { createFormAttachmentDraft, formAttachmentFieldMarkup, formAttachmentRowsMarkup } from "../forms/form-attachments.js?v=20260831-image-preview-v1";
import { attachmentViewerMarkup, bindAttachmentViewerBackdrop, createAttachmentPresenter, createAttachmentPreviewController } from "./attachments-panel.js?v=20260906-suprimentos-parity-v1";
import { bindEditHighlights, buildEditChanges, cancelEditReview, confirmEditChanges } from "./edit-review.js";

function valueForInput(value, control) {
  if (value === null || value === undefined) return "";
  if (control === "date") return String(value).slice(0, 10);
  if (control === "datetime-local") return String(value).slice(0, 16);
  return String(value);
}

const RELATIONSHIP_UNRESOLVED = "__UNRESOLVED__";
const RELATIONSHIP_MIN_LENGTH = 1;
const RELATIONSHIP_LIMIT = 20;
const POWERAPPS_OPTION_MIN_LENGTH = 1;
const POWERAPPS_OPTION_LIMIT = 20;
// 100 catalog pages of at most 100 rows; interactive queries keep their 20-row limit.
const CATALOG_OPTION_LIMIT = 10000;

function powerAppsFieldReference(value) {
  const field = String(value || "").trim();
  return field && field.length <= 128 && !/[\u0000-\u001f]/.test(field) ? field : "";
}

function isConcretePowerAppsSource(source) {
  if (!source || !["related", "filtered-list", "dependent"].includes(source.kind)) return false;
  const listName = String(source?.listName || "").trim();
  const valueField = powerAppsFieldReference(source?.valueField);
  const dependencies = source.kind === "dependent" ? source.dependsOn : [];
  if (!listName || !valueField || (source.kind === "dependent" && (!Array.isArray(dependencies) || !dependencies.length))) return false;
  if (source.kind !== "dependent" && Array.isArray(source.dependsOn) && source.dependsOn.length) return false;
  if (source.kind === "filtered-list"
    && (!Array.isArray(source.fixedFilters) || !source.fixedFilters.length)
    && (!Array.isArray(source.fixedFilterGroups) || !source.fixedFilterGroups.length)) return false;
  return (dependencies || []).every(dependency => powerAppsDependencyIsValid(dependency, true));
}

function powerAppsDependencyIsValid(dependency, requiresTargetField = false) {
  const valueFrom = dependency?.valueFrom;
  const transform = dependency?.transform;
  const validTransform = transform === undefined || (
    transform?.kind === "split-first"
    && typeof transform.separator === "string"
    && transform.separator.length > 0
    && transform.separator.length <= 20
    && !/[\u0000-\u001f]/.test(transform.separator)
  );
  return Boolean(powerAppsFieldReference(dependency?.fieldName))
    && (!requiresTargetField || Boolean(powerAppsFieldReference(dependency?.targetField)))
    && (valueFrom === undefined || valueFrom === "record")
    && validTransform;
}

function powerAppsAvailability(source) {
  const availability = source?.availability;
  if (availability === undefined) return null;
  if (availability?.kind !== "lookup-value-exists-or-blank") return false;
  const lookup = availability.lookup;
  const dependency = lookup?.dependency;
  const validOutcome = availability.whenBlank === "source"
    && availability.whenFound === "source"
    && availability.whenMissing === "empty";
  const validCandidateDependencies = availability.candidateDependencies === undefined
    || (Array.isArray(availability.candidateDependencies) && availability.candidateDependencies.every(item => (
      powerAppsDependencyIsValid(item, true)
    )));
  return validOutcome
    && String(lookup?.listName || "").trim()
    && powerAppsFieldReference(lookup?.matchField)
    && powerAppsFieldReference(lookup?.valueField)
    && powerAppsDependencyIsValid(dependency, false)
    && powerAppsFieldReference(availability?.candidateField)
    && validCandidateDependencies
    ? availability
    : false;
}

function isConditionalPowerAppsSource(source) {
  if (source?.kind !== "conditional"
    || !powerAppsFieldReference(source?.selector?.fieldName)
    || !Array.isArray(source?.branches)
    || !source.branches.length
    || (!isConcretePowerAppsSource(source?.fallback) && source?.fallback?.kind !== "empty")
    || powerAppsAvailability(source.fallback) === false) return false;
  return source.branches.every(branch => {
    const operator = branch?.when?.operator;
    const values = branch?.when?.values;
    return ["eq", "in", "else"].includes(operator)
      && Array.isArray(values)
      && ((operator === "eq" && values.length === 1)
        || (operator === "in" && values.length > 0)
        || (operator === "else" && values.length === 0))
      && values.every(value => typeof value === "string")
      && isConcretePowerAppsSource(branch?.source)
      && powerAppsAvailability(branch.source) !== false;
  });
}

function powerAppsRemoteSource(column) {
  const sources = (column?.powerApps?.optionSources || []).filter(source => (
    isConcretePowerAppsSource(source) || isConditionalPowerAppsSource(source)
  ));
  if (!sources.length) return null;
  const signatures = new Set();
  for (const source of sources) {
    if (powerAppsAvailability(source) === false) return null;
    signatures.add(JSON.stringify(source));
  }
  return signatures.size === 1 ? sources[0] : null;
}

function normalizedPowerAppsConditionValue(value) {
  return String(value ?? "").trim().toLocaleUpperCase("pt-BR");
}

function resolvePowerAppsRemoteSource(form, source) {
  if (isConcretePowerAppsSource(source)) return source;
  if (!isConditionalPowerAppsSource(source)) return null;
  const selectorName = powerAppsFieldReference(source.selector.fieldName);
  const selector = form?.elements?.namedItem?.(selectorName);
  if (!selector) throw new Error(`Selecione ${selectorName} antes de pesquisar este campo.`);
  const selectedValue = normalizedPowerAppsConditionValue(selector.value);
  const branch = source.branches.find(item => {
    if (item.when.operator === "else") return false;
    const accepted = item.when.values.map(normalizedPowerAppsConditionValue);
    return item.when.operator === "eq"
      ? accepted[0] === selectedValue
      : accepted.includes(selectedValue);
  }) || source.branches.find(item => item.when.operator === "else");
  return branch?.source || source.fallback;
}

function powerAppsDependencyFieldNames(source) {
  const concreteSources = source?.kind === "conditional"
    ? [...source.branches.map(branch => branch.source), source.fallback]
    : [source];
  const names = new Set(source?.kind === "conditional" ? [source.selector.fieldName] : []);
  for (const concrete of concreteSources.filter(Boolean)) {
    for (const dependency of concrete.dependsOn || []) {
      if (dependency.valueFrom !== "record") names.add(dependency.fieldName);
    }
    const availability = powerAppsAvailability(concrete);
    if (availability && availability !== false) {
      if (availability.lookup.dependency.valueFrom !== "record") names.add(availability.lookup.dependency.fieldName);
      for (const dependency of availability.candidateDependencies || []) {
        if (dependency.valueFrom !== "record") names.add(dependency.fieldName);
      }
    }
  }
  return [...names].map(powerAppsFieldReference).filter(Boolean);
}

function choiceValues(column, currentValue) {
  const values = [...(column?.choices || [])].map(value => String(value));
  if (column?.powerApps?.preserveCurrentValue === true) {
    const current = Array.isArray(currentValue) ? currentValue : [currentValue];
    for (const value of current.map(item => String(item ?? "")).filter(Boolean)) {
      if (!values.includes(value)) values.push(value);
    }
  }
  return values;
}

function retryChoiceOptions(retryState, name, multiple) {
  const selections = retryState?.choiceSelections;
  if (!selections || typeof selections !== "object" || !Object.hasOwn(selections, name)) {
    return Object.freeze({ present: false, options: Object.freeze([]) });
  }
  const raw = multiple ? selections[name] : [selections[name]];
  const options = (Array.isArray(raw) ? raw : []).flatMap(option => {
    const value = option?.value;
    const label = String(option?.label ?? "").trim();
    if ((typeof value !== "string" && typeof value !== "number") || !String(value).trim() || !label) return [];
    const data = option?.data && typeof option.data === "object" && !Array.isArray(option.data)
      ? Object.freeze({ ...option.data })
      : undefined;
    return [Object.freeze({ value: String(value), label, ...(data ? { data } : {}) })];
  });
  return Object.freeze({ present: true, options: Object.freeze(options) });
}

function multipleChoiceValues(value, column) {
  if (Array.isArray(value)) return value.map(item => String(item ?? "").trim()).filter(Boolean);
  const text = String(value ?? "").trim();
  if (!text) return [];
  const serialization = column?.powerApps?.multipleSerialization;
  const delimiter = serialization?.kind === "concat" ? String(serialization.delimiter ?? "") : "";
  if (!delimiter) return [text];
  if (!delimiter.trim()) return [text];
  return text.split(delimiter).map(item => item.trim()).filter(Boolean);
}

function serializeMultipleChoice(values, column) {
  const normalized = multipleChoiceValues(values, column);
  const serialization = column?.powerApps?.multipleSerialization;
  if (serialization?.kind !== "concat") return normalized;
  const specialValues = (serialization.specialValues || []).map(value => String(value));
  const special = normalized.find(value => specialValues.includes(value));
  return special || normalized.join(String(serialization.delimiter ?? ""));
}

function displayChoiceValue(value, column) {
  const transform = column?.powerApps?.valueTransform;
  if (transform?.kind !== "scale" || value === "" || value === null || value === undefined) return value;
  const number = Number(value);
  const multiplier = Number(transform.displayMultiplier);
  return Number.isFinite(number) && Number.isFinite(multiplier) ? String(number * multiplier) : value;
}

function serializeChoiceValue(value, column) {
  const transform = column?.powerApps?.valueTransform;
  if (transform?.kind !== "scale") return value;
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  const divisor = Number(transform.submitDivisor);
  return Number.isFinite(number) && Number.isFinite(divisor) && divisor !== 0 ? number / divisor : value;
}

function powerAppsDependencyValue(form, dependency, context = {}) {
  const fieldName = powerAppsFieldReference(dependency?.fieldName);
  if (!fieldName) throw new Error("A dependência Power Apps não foi comprovada pela fórmula Items.");
  if (dependency?.valueFrom === "record") {
    const values = context?.values && typeof context.values === "object" ? context.values : {};
    const defaultRecord = context?.defaultContext?.record && typeof context.defaultContext.record === "object"
      ? context.defaultContext.record
      : {};
    const hasValue = Object.hasOwn(values, fieldName) || Object.hasOwn(defaultRecord, fieldName);
    if (!hasValue) throw new Error(`O registro atual não contém ${fieldName}, exigido pela origem Power Apps.`);
    const value = Object.hasOwn(values, fieldName) ? values[fieldName] : defaultRecord[fieldName];
    if (Array.isArray(value) || (value && typeof value === "object")) {
      throw new Error(`O registro atual contém um valor incompatível para ${fieldName}.`);
    }
    const normalized = String(value ?? "").trim();
    if (!normalized && dependency?.optional !== true) {
      throw new Error(`O registro atual não contém ${fieldName}, exigido pela origem Power Apps.`);
    }
    return normalized;
  }
  const control = form?.elements?.namedItem?.(fieldName);
  if (!control) throw new Error(`Selecione ${fieldName} antes de pesquisar este campo.`);
  if (Array.isArray(control.value) || (control.value && typeof control.value === "object")) {
    throw new Error(`A dependência ${fieldName} possui um valor incompatível.`);
  }
  const value = String(control.value ?? "").trim();
  if (!value && dependency?.optional !== true) throw new Error(`Selecione ${fieldName} antes de pesquisar este campo.`);
  return value;
}

function transformedPowerAppsDependencyValue(value, dependency) {
  if (dependency?.transform === undefined) return value;
  if (!powerAppsDependencyIsValid(dependency, false)) {
    throw new Error(`A transformação de ${dependency?.fieldName || "uma dependência"} não foi comprovada.`);
  }
  const transformed = String(value ?? "").split(dependency.transform.separator, 1)[0].trim();
  if (!transformed && dependency?.optional !== true) {
    throw new Error(`A dependência ${dependency.fieldName} não pôde ser transformada com segurança.`);
  }
  return transformed;
}

function powerAppsDependencyValues(form, source, context = {}) {
  return Object.freeze(Object.fromEntries((source?.dependsOn || []).flatMap(dependency => {
    const fieldName = powerAppsFieldReference(dependency?.fieldName);
    const targetField = powerAppsFieldReference(dependency?.targetField);
    if (!fieldName || !targetField) throw new Error("A dependência Power Apps não foi comprovada pela fórmula Items.");
    const value = powerAppsDependencyValue(form, dependency, context);
    if (!value && dependency?.optional === true) return [];
    return [[fieldName, value]];
  })));
}

async function searchPowerAppsOptions(form, column, source, term, requestOptions, search, context = {}) {
  const concreteSource = resolvePowerAppsRemoteSource(form, source);
  if (!concreteSource) throw new Error("A origem Power Apps condicional não pôde ser resolvida com segurança.");
  if (concreteSource.kind === "empty") return Object.freeze([]);
  const dependencies = powerAppsDependencyValues(form, concreteSource, context);
  const availability = powerAppsAvailability(concreteSource);
  if (!availability) return search(column, concreteSource, term, dependencies, requestOptions);

  const lookupDependencyName = powerAppsFieldReference(availability.lookup.dependency.fieldName);
  const lookupDependencyValue = transformedPowerAppsDependencyValue(
    powerAppsDependencyValue(form, availability.lookup.dependency, context),
    availability.lookup.dependency,
  );
  if (!lookupDependencyValue) {
    return search(column, concreteSource, term, dependencies, requestOptions);
  }

  const lookupSource = Object.freeze({
    kind: "filtered-list",
    ...(availability.lookup.entityId ? { entityId: availability.lookup.entityId } : {}),
    listName: availability.lookup.listName,
    valueField: availability.lookup.valueField,
    fixedFilters: Object.freeze([Object.freeze({
      fieldName: availability.lookup.matchField,
      operator: "eq",
      value: lookupDependencyValue,
    })]),
    displayFields: Object.freeze([availability.lookup.valueField]),
    searchFields: Object.freeze([availability.lookup.valueField]),
  });
  const limit = requestOptions?.browse === true ? CATALOG_OPTION_LIMIT : Number(requestOptions?.limit) || POWERAPPS_OPTION_LIMIT;
  const lookupOptions = validatedPowerAppsOptions(
    await search(column, lookupSource, "", Object.freeze({}), requestOptions),
    limit,
  );
  const lookupValues = [...new Set(lookupOptions.map(option => String(option.value || "").trim()).filter(Boolean))];
  if (!lookupValues.length) {
    return Object.freeze([]);
  }
  if (lookupValues.length > 1) {
    throw new Error(`A disponibilidade de ${column.label} retornou mais de um valor para ${lookupDependencyName}.`);
  }

  const candidateDependencies = availability.candidateDependencies?.length
    ? availability.candidateDependencies
    : concreteSource.dependsOn;
  const { availability: _availability, ...candidateBase } = concreteSource;
  const candidateSource = Object.freeze({
    ...candidateBase,
    ...(concreteSource.kind === "dependent" ? { dependsOn: Object.freeze([...(candidateDependencies || [])]) } : {}),
    fixedFilters: Object.freeze([
      ...(concreteSource.fixedFilters || []),
      Object.freeze({
        fieldName: availability.candidateField,
        operator: "eq",
        value: lookupValues[0],
      }),
    ]),
  });
  const candidateOptions = validatedPowerAppsOptions(
    await search(
      column,
      candidateSource,
      "",
      powerAppsDependencyValues(form, candidateSource, context),
      requestOptions,
    ),
    limit,
  );
  if (!candidateOptions.length) return Object.freeze([]);
  return search(column, concreteSource, term, dependencies, requestOptions);
}

function relationshipSearchSeed(value) {
  const query = String(value || "").trim();
  const firstTerm = query.split(/\s+/)[0] || "";
  return firstTerm.length >= RELATIONSHIP_MIN_LENGTH ? firstTerm : query;
}

function formDescriptors(columns = [], entity = {}) {
  const descriptors = columns.every(column => Object.hasOwn(column, "control"))
    ? columns
    : mapSharePointColumns(columns, entity);
  const sources = new Map((columns || []).map(column => [column.name, column]));
  return descriptors.map(column => {
    const source = sources.get(column.name) || {};
    const allowMultipleValues = column.allowMultipleValues === true
      || source.allowMultipleValues === true
      || source.choice?.allowMultipleValues === true
      || source.lookup?.allowMultipleValues === true
      || source.personOrGroup?.allowMultipleSelection === true
      || column.relation?.multiple === true;
    const searchable = source.searchable ?? source.choice?.searchable ?? column.searchable;
    if (allowMultipleValues === (column.allowMultipleValues === true) && searchable === column.searchable) return column;
    return Object.freeze({ ...column, allowMultipleValues, ...(searchable === undefined ? {} : { searchable }) });
  });
}

function relationshipDomId(name) {
  return `relation-${String(name || "field").replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

function objectLabel(value) {
  if (!value || typeof value !== "object") return "";
  for (const key of ["lookupValue", "LookupValue", "displayName", "DisplayName", "name", "Name", "email", "Email"]) {
    if (String(value?.[key] || "").trim()) return String(value[key]).trim();
  }
  return "";
}

function relationshipLabel(column, values, relationshipLabels = {}) {
  const explicit = String(relationshipLabels?.[column.name] || "").trim();
  if (explicit) return explicit;
  const candidates = [
    values?.[`${column.name}LookupValue`],
    values?.[`${column.name}DisplayName`],
    values?.[`${column.name}Email`],
    values?.[column.name],
  ];
  for (const candidate of candidates) {
    const label = typeof candidate === "object" ? objectLabel(candidate) : String(candidate ?? "").trim();
    if (label && !/^\d+$/.test(label)) return label;
  }
  return "";
}

function relationshipIsSelectable(column) {
  const relation = column?.relation;
  if (relation?.resolvable === true) return true;
  if (relation?.multiple !== true) return false;
  const displayField = String(relation.displayField || "Title");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(displayField)) return false;
  if (relation.kind === "lookup") return Boolean(String(relation.listId || "").trim());
  return relation.kind === "person"
    && String(relation.principalType || "peopleOnly").toLowerCase() === "peopleonly";
}

function multipleRelationshipOptions(column, values = {}, relationshipLabels = {}) {
  if (column?.relation?.multiple !== true) return [];
  const rawIds = values?.[`${column.name}LookupId`] ?? values?.[column.name] ?? [];
  const rawLabels = relationshipLabels?.[column.name]
    ?? values?.[`${column.name}LookupValue`]
    ?? values?.[`${column.name}DisplayName`]
    ?? [];
  const ids = Array.isArray(rawIds) ? rawIds : Array.isArray(rawIds?.results) ? rawIds.results : [];
  const labels = Array.isArray(rawLabels) ? rawLabels : Array.isArray(rawLabels?.results) ? rawLabels.results : [];
  return ids.map((id, index) => ({ value: Number(id), label: String(labels[index] || "").trim() }))
    .filter(option => Number.isInteger(option.value) && option.value > 0 && option.label);
}

function relationshipControlMarkup(column, values = {}, disabled = false, relationshipLabels = {}, selectionOnly = false) {
  disabled ||= column.disabled===true;
  const name = escapeHtml(column.name);
  const label = escapeHtml(column.label);
  const domId = relationshipDomId(column.name);
  const multiple = column.relation?.multiple === true;
  const selectedOptions = multipleRelationshipOptions(column, values, relationshipLabels);
  const selectedId = multiple ? "" : values?.[`${column.name}LookupId`] ?? values?.[column.name] ?? "";
  const selectedLabel = multiple ? "" : relationshipLabel(column, values, relationshipLabels);
  const available = relationshipIsSelectable(column);
  const hiddenValue = available
    ? multiple ? JSON.stringify(selectedOptions.map(option => option.value)) : selectedId
    : RELATIONSHIP_UNRESOLVED;
  const disabledAttribute = disabled || !available ? " disabled" : "";
  const required = column.required ? " required" : "";
  const hint = available
    ? selectionOnly ? `Selecione ${multiple ? 'as opções' : 'uma opção'} da lista.` : `Digite pelo menos ${RELATIONSHIP_MIN_LENGTH} caracteres e selecione ${multiple ? "uma ou mais opções" : "uma opção"} pelo nome.`
    : "Esta relação não pôde ser resolvida com segurança pelos metadados SharePoint.";
  return `<div class="dynamic-field dynamic-relationship" data-relation-field="${name}">
    <label for="${domId}-search">${label}${column.required ? " *" : ""}</label>
    <input type="search" id="${domId}-search" value="${escapeHtml(selectedLabel)}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${domId}-options" aria-describedby="${domId}-hint ${domId}-status" data-relation-search="${name}" autocomplete="off"${required}${disabledAttribute}>
    <span class="dynamic-relationship-searchable" data-relation-searchable-root="${name}"></span>
    <input type="hidden" name="${name}" value="${escapeHtml(hiddenValue)}" data-relation-value="${name}">
    ${multiple ? `<ul class="dynamic-selected-items" data-selected-items="${name}" role="list" aria-label="${label} selecionadas"></ul>` : ""}
    <small id="${domId}-hint">${escapeHtml(hint)}</small>
    <p class="dynamic-relationship-status" id="${domId}-status" data-relation-status aria-live="polite"></p>
    <ul class="dynamic-relationship-options" id="${domId}-options" data-relation-options role="listbox" hidden></ul>
  </div>`;
}

function validatedRelationshipOptions(options, limit) {
  if (!Array.isArray(options) || options.length > limit) {
    throw new TypeError("A pesquisa relacional retornou um conjunto de opções inválido.");
  }
  const seen = new Set();
  return Object.freeze(options.map(option => {
    const id = Number(option?.id);
    const label = String(option?.label || "").trim();
    if (!Number.isInteger(id) || id < 1 || !label || seen.has(id)) {
      throw new TypeError("A pesquisa relacional retornou uma opção inválida ou duplicada.");
    }
    seen.add(id);
    return Object.freeze({ id, label, secondary: String(option?.secondary || "").trim() });
  }));
}

export function createRelationshipSearchController(options = {}) {
  if (typeof options.search !== "function") throw new TypeError("O seletor relacional requer uma função de pesquisa.");
  const debounceMs = Math.max(0, Math.min(2000, Number(options.debounceMs ?? 300) || 0));
  const minLength = Math.max(1, Math.min(10, Number(options.minLength ?? RELATIONSHIP_MIN_LENGTH) || RELATIONSHIP_MIN_LENGTH));
  const allowEmpty = options.allowEmpty === true;
  const limit = Math.max(1, Math.min(RELATIONSHIP_LIMIT, Number(options.limit ?? RELATIONSHIP_LIMIT) || RELATIONSHIP_LIMIT));
  const catalogCache = new Map();
  let timer;
  let activeController;
  let generation = 0;
  let disposed = false;

  const emit = state => {
    if (!disposed) options.onState?.(Object.freeze({ options: Object.freeze([]), message: "", ...state }));
  };
  const cancel = reason => {
    if (timer !== undefined) globalThis.clearTimeout(timer);
    timer = undefined;
    activeController?.abort(reason || "Pesquisa substituída.");
    activeController = undefined;
  };

  function input(value, request = {}) {
    if (disposed) return;
    const term = String(value || "").trim();
    const token = ++generation;
    const browse = request.browse ?? options.browse;
    const resultLimit = browse === true ? CATALOG_OPTION_LIMIT : limit;
    cancel("Pesquisa substituída.");
    if (!term && !allowEmpty) {
      emit({ status: "idle", message: "" });
      return;
    }
    if (term && term.length < minLength) {
      emit({ status: term ? "too-short" : "idle", message: term ? `Digite pelo menos ${minLength} caracteres.` : "" });
      return;
    }
    emit({ status: "loading", message: "Pesquisando opções..." });
    timer = globalThis.setTimeout(async () => {
      timer = undefined;
      if (disposed || token !== generation) return;
      const controller = new AbortController();
      activeController = controller;
      try {
        const results = validatedRelationshipOptions(await options.search(term, { signal: controller.signal, limit, ...(browse ? { browse: true, catalogCache } : {}) }), resultLimit);
        if (disposed || token !== generation || controller.signal.aborted) return;
        activeController = undefined;
        emit({ status: results.length ? "ready" : "empty", options: results, message: results.length ? `${results.length} opção(ões) encontrada(s).` : "Nenhuma opção encontrada." });
      } catch (error) {
        if (disposed || token !== generation || controller.signal.aborted || error?.name === "AbortError") return;
        activeController = undefined;
        emit({ status: "error", options: [], message: error?.message || "Não foi possível resolver esta relação." });
      }
    }, debounceMs);
  }

  return Object.freeze({
    input,
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      cancel("Formulário fechado.");
    },
  });
}

function validatedPowerAppsOptions(options, limit) {
  if (!Array.isArray(options) || options.length > limit) {
    throw new TypeError("A origem Power Apps retornou um conjunto de opções inválido.");
  }
  const seen = new Set();
  return Object.freeze(options.map(option => {
    const value = String(option?.value ?? "");
    const label = String(option?.label ?? "").trim();
    if (!value || !label || seen.has(value)) {
      throw new TypeError("A origem Power Apps retornou uma opção inválida ou duplicada.");
    }
    const data = option?.data;
    const entries = data && typeof data === "object" && !Array.isArray(data) ? Object.entries(data) : [];
    if (data !== undefined && (!data || typeof data !== "object" || Array.isArray(data))) {
      throw new TypeError("A origem Power Apps retornou dados auxiliares inválidos.");
    }
    if (entries.length > 16 || entries.some(([field, fieldValue]) => (
      !powerAppsFieldReference(field)
      || !["string", "number", "boolean"].includes(typeof fieldValue)
    ))) {
      throw new TypeError("A origem Power Apps retornou dados auxiliares inválidos.");
    }
    seen.add(value);
    return Object.freeze({
      value,
      label,
      ...(entries.length ? { data: Object.freeze(Object.fromEntries(entries)) } : {}),
    });
  }));
}

export function createPowerAppsOptionSearchController(options = {}) {
  if (typeof options.search !== "function") throw new TypeError("O seletor Power Apps requer uma função de pesquisa.");
  const debounceMs = Math.max(0, Math.min(2000, Number(options.debounceMs ?? 300) || 0));
  const minLength = Math.max(1, Math.min(10, Number(options.minLength ?? POWERAPPS_OPTION_MIN_LENGTH) || POWERAPPS_OPTION_MIN_LENGTH));
  const allowEmpty = options.allowEmpty === true;
  const limit = Math.max(1, Math.min(POWERAPPS_OPTION_LIMIT, Number(options.limit ?? POWERAPPS_OPTION_LIMIT) || POWERAPPS_OPTION_LIMIT));
  const catalogCache = new Map();
  let timer;
  let activeController;
  let generation = 0;
  let disposed = false;

  const emit = state => {
    if (!disposed) options.onState?.(Object.freeze({ options: Object.freeze([]), message: "", ...state }));
  };
  const cancel = reason => {
    if (timer !== undefined) globalThis.clearTimeout(timer);
    timer = undefined;
    activeController?.abort(reason || "Pesquisa substituída.");
    activeController = undefined;
  };

  function input(value, request = {}) {
    if (disposed) return;
    const term = String(value || "").trim();
    const token = ++generation;
    const browse = request.browse ?? options.browse;
    const resultLimit = browse === true ? CATALOG_OPTION_LIMIT : limit;
    cancel("Pesquisa substituída.");
    if (!term && !allowEmpty) {
      emit({ status: "idle", message: "" });
      return;
    }
    if (term && term.length < minLength) {
      emit({ status: term ? "too-short" : "idle", message: term ? `Digite pelo menos ${minLength} caracteres.` : "" });
      return;
    }
    emit({ status: "loading", message: "Pesquisando opções..." });
    timer = globalThis.setTimeout(async () => {
      timer = undefined;
      if (disposed || token !== generation) return;
      const controller = new AbortController();
      activeController = controller;
      try {
        const results = validatedPowerAppsOptions(await options.search(term, { signal: controller.signal, limit, ...(browse ? { browse: true, catalogCache } : {}) }), resultLimit);
        if (disposed || token !== generation || controller.signal.aborted) return;
        activeController = undefined;
        emit({
          status: results.length ? "ready" : "empty",
          options: results,
          message: results.length ? `${results.length} opção(ões) encontrada(s).` : "Nenhuma opção encontrada.",
        });
      } catch (error) {
        if (disposed || token !== generation || controller.signal.aborted || error?.name === "AbortError") return;
        activeController = undefined;
        emit({ status: "error", options: [], message: error?.message || "A origem Power Apps está indisponível." });
      }
    }, debounceMs);
  }

  return Object.freeze({
    input,
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      cancel("Formulário fechado.");
    },
  });
}

const SUPPLIER_PHONE_FIELD = "TELEFONECONTATO";
const BRAZIL_COUNTRY_CODE = "55";
const phoneDigits = value => String(value ?? "").replace(/\D/g, "");

function supplierNationalNumber(value) {
  const digits = phoneDigits(value);
  if (digits.length > 13 && digits.startsWith("0055")) return digits.slice(4);
  if (digits.startsWith(BRAZIL_COUNTRY_CODE) && (digits.length > 11 || /^\s*\+\s*55/.test(value))) return digits.slice(2);
  return digits;
}

const supplierPhoneValue = digits => digits ? BRAZIL_COUNTRY_CODE + digits : "";

function formatNationalPhone(digits) {
  if (!digits) return "";
  const areaCode = digits.slice(0, 2);
  if (digits.length < 3) return digits.length === 2 ? `(${areaCode})` : `(${areaCode}`;
  const number = digits.slice(2);
  const split = number.length === 8 ? 4 : 5;
  return `(${areaCode})${number.slice(0, split)}${number.length > split ? `-${number.slice(split)}` : ""}`;
}

function maskSupplierPhone({ currentTarget: input, inputType }) {
  const raw = input.value;
  const digits = phoneDigits(raw);
  const national = inputType === "insertFromPaste" || inputType === "insertReplacementText" || /^\s*\+/.test(raw)
    ? supplierNationalNumber(raw) : digits;
  const formatted = formatNationalPhone(national);
  if (raw === formatted) return;
  const digitsBeforeCaret = phoneDigits(raw.slice(0, input.selectionStart)).length - (digits.length - national.length);
  let caret = 0, seen = 0;
  while (caret < formatted.length && seen < digitsBeforeCaret) {
    if (/\d/.test(formatted[caret])) seen++;
    caret++;
  }
  if (inputType === "deleteContentForward" || inputType?.startsWith("insert")) {
    while (caret < formatted.length && /\D/.test(formatted[caret])) caret++;
  }
  input.value = formatted;
  input.setSelectionRange(caret, caret);
}

function controlMarkup(column, value, disabled = false, valueIsDisplay = false, supplierPhone = false) {
  disabled ||= column.disabled===true;
  const name = escapeHtml(column.name);
  const label = escapeHtml(column.label);
  const required = column.required ? " required" : "";
  const readOnly = column.readOnly ? " readonly" : "";
  const disabledAttribute = disabled ? " disabled" : "";
  if (supplierPhone) {
    const digits = valueIsDisplay ? phoneDigits(value) : supplierNationalNumber(value);
    return `<label class="dynamic-field"><span>${label}${column.required ? " *" : ""}</span><span class="dynamic-phone"><span class="dynamic-phone-prefix">+${BRAZIL_COUNTRY_CODE}</span><input type="tel" inputmode="numeric" autocomplete="tel-national" data-supplier-phone name="${name}" value="${formatNationalPhone(digits)}"${required}${readOnly}${disabledAttribute}></span></label>`;
  }
  if (column.control === "textarea") {
    return `<label class="dynamic-field"><span>${label}${column.required ? " *" : ""}</span><textarea name="${name}"${required}${readOnly}${disabledAttribute}>${escapeHtml(valueForInput(value, column.control))}</textarea></label>`;
  }
  if (column.control === "select") {
    const multiple = column.allowMultipleValues === true;
    const remoteSource = powerAppsRemoteSource(column);
    const normalizedValue = multiple
      ? multipleChoiceValues(value, column)
      : valueIsDisplay ? value : displayChoiceValue(value, column);
    const availableChoices = choiceValues(column, normalizedValue);
    const unresolvedClosedSource = column.powerApps?.closed === true
      && !(column.choices || []).length
      && !remoteSource;
    const selectedValues = new Set((multiple ? normalizedValue : [normalizedValue]).map(item => String(item ?? "")));
    const selectDisabled = disabled || unresolvedClosedSource ? " disabled" : "";
    const select = `<select name="${name}"${multiple ? " multiple" : ""}${required}${readOnly}${selectDisabled}>${multiple ? "" : '<option value="">Selecione</option>'}${availableChoices.map(choice => `<option value="${escapeHtml(choice)}"${selectedValues.has(String(choice)) ? " selected" : ""}>${escapeHtml(column.optionLabels?.[choice]??choice)}</option>`).join("")}</select>`;
    if (!(column.choices || []).length && !remoteSource) {
      return `<label class="dynamic-field"><span>${label}${column.required ? " *" : ""}</span>${select}</label>`;
    }
    const comboMarker = `data-searchable-field="${name}" data-combobox-field="${name}"`;
    const comboRoot = `data-searchable-root="${name}"`;
    return `<label class="dynamic-field" ${comboMarker}><span>${label}${column.required ? " *" : ""}</span>${select}${multiple ? `<ul class="dynamic-selected-items" data-selected-items="${name}" role="list" aria-label="${label} selecionadas"></ul>` : ""}<span ${comboRoot}></span>${remoteSource ? `<small data-powerapps-option-status="${name}" aria-live="polite"></small>` : ""}</label>`;
  }
  if (column.control === "checkbox") {
    return `<label class="dynamic-check"><input type="checkbox" name="${name}"${value === true ? " checked" : ""}${readOnly || disabled ? " disabled" : ""}><span>${label}</span></label>`;
  }
  const type = ({ currency: "number", number: "number", date: "date", "datetime-local": "datetime-local" })[column.control] || "text";
  const step = column.control === "currency" || column.control === "number" ? ' step="any"' : "";
  // Keep legacy contact values editable without blocking saves to other fields.
  const emailAttributes = column.control === "email"
    ? ' inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false"' : "";
  return `<label class="dynamic-field"><span>${label}${column.required ? " *" : ""}</span><input type="${type}" name="${name}" value="${escapeHtml(valueForInput(value, column.control))}"${required}${readOnly}${step}${emailAttributes}${disabledAttribute}></label>`;
}

function conflictMarkup(conflict, columns, disabled = false) {
  if (!conflict) return "";
  const serverFields = conflict.serverFields || {};
  return `<section class="dynamic-form-conflict" data-form-conflict role="alert">
    <div><strong>Conflito de edição</strong><p>${escapeHtml(conflict.message || "O registro foi alterado no SharePoint enquanto você editava. Seus valores continuam no formulário.")}</p></div>
    <dl>${columns.map(column => `<div><dt>${escapeHtml(column.label)}</dt><dd>${escapeHtml(valueForInput(serverFields[column.name] ?? serverFields[`${column.name}LookupId`], column.control) || "Não informado")}</dd></div>`).join("")}</dl>
    <button class="button-secondary" type="button" data-form-reload-conflict${disabled ? " disabled" : ""}>Recarregar versão do SharePoint</button>
  </section>`;
}

function provisaoPaymentStageMarkup(entity, mode, disabled = false) {
  if (entity?.id !== "provisoes-de-pagamento" || mode !== "create") return "";
  return `<label class="dynamic-field dynamic-payment-stage"><span>ETAPA DO PAGAMENTO</span><select data-provisao-payment-stage${disabled ? " disabled" : ""}><option value="">Selecione</option>${PROVISAO_PAYMENT_STAGE_LABELS.map(label => `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`).join("")}</select><span data-provisao-payment-stage-root></span></label>`;
}

export function formMarkup({ entity, columns = [], mode = "create", values = {}, defaultContext = {}, relationshipLabels = {}, retryState = null, error = "", conflict = null, submitting = false, submitLabel = "", attachments = {} } = {}) {
  const descriptors = formDescriptors(columns, entity);
  const visibleColumns = descriptors.filter(column => !column.hidden && column.editable);
  const resolvedValues = applyPowerAppsDefaultValues(descriptors, values, {
    mode,
    context: {
      ...defaultContext,
      record: { ...(defaultContext?.record || {}), ...(values || {}) },
      attachments,
    },
  });
  const displayValues = retryState?.displayValues && typeof retryState.displayValues === "object"
    ? { ...resolvedValues, ...retryState.displayValues }
    : resolvedValues;
  const formControls = visibleColumns.map(column => {
    if (column.control === "lookup" || column.control === "person") {
      return relationshipControlMarkup(column, displayValues, submitting, relationshipLabels, column.readOnly === true);
    }
    const supplierPhone = entity?.id === "fornecedores" && column.name === SUPPLIER_PHONE_FIELD;
    const valueIsDisplay = Boolean(retryState?.displayValues && Object.hasOwn(retryState.displayValues, column.name));
    const value = supplierPhone && !valueIsDisplay ? values[column.name] : displayValues[column.name];
    const control = controlMarkup(column, value, submitting, valueIsDisplay, supplierPhone);
    if (entity?.id === "provisoes-de-pagamento" && mode === "create" && column.name === "FORMAPGTO") {
      const hasPaymentDate = provisionDateKey(displayValues.DATAPGTOEFETUADO);
      return `<div data-provisao-payment-method${hasPaymentDate ? "" : " hidden"}>${control}</div>`;
    }
    return control;
  }).join("");
  const action = mode === 'edit' ? 'SUBMETER' : submitLabel || 'Salvar registro';
  const formHeading = mode === "create" && entity?.id === "notas-pendentes"
    ? "Novo Pedido Form42_7"
    : mode === "create" && entity?.id === "provisoes-de-pagamento"
      ? "Provisão de Pagamento Form9"
      : mode === "create" && entity?.id === "despesas-recorrentes"
        ? "Cadastro Despesa Recorrente Form1_36"
        : mode === "create" && entity?.id === "cadastro-de-grupos"
          ? "Cadastro Grupo Form1"
        : mode === "create" && entity?.id === "familias"
          ? "Cadastro Família Form1_1"
        : mode === "create" && entity?.id === "cadastro-de-subfamilias"
          ? "Cadastro Subfamília Form1_2"
        : mode === "create" && entity?.id === "produtos"
          ? "Cadastro Produto Form1_5"
        : mode === "create" && entity?.id === "unidades-de-medida"
          ? "Cadastro Unidade de Medida Form1_4"
        : mode === "create" && entity?.id === "contas"
          ? "Cadastro Conta Form52_1"
        : mode === "create" && entity?.id === "fornecedores"
          ? "Cadastro Fornecedor Form2"
        : mode === "create" && entity?.id === "filiais"
          ? "Cadastro Filial Form3"
        : mode === "create" && entity?.id === "lancamentos-de-tarefas"
          ? "Nova Tarefa FORM.TAREFA"
      : mode === "create" && entity?.id === "tarefas-delegadas"
        ? "Nova Delegação FORM.TAREFA_3"
      : mode === "create" && entity?.id === "tarefas-recorrentes"
        ? "Nova Tarefa Recorrente Form14"
      : mode === "create" && entity?.id === "cadastro-de-tarefas"
        ? "Cadastro Associação CADASTROASSOCIAÇÃO"
      : (entity?.title || "Registro");
  return `<form class="dynamic-form" data-dynamic-form${mode === 'edit' ? ' data-edit-form' : ''} novalidate aria-busy="${submitting ? "true" : "false"}">
    <div class="dynamic-form-heading"><div><p class="page-eyebrow">${mode === "edit" ? "Editar registro" : "Novo registro"}</p><h2>${escapeHtml(formHeading)}</h2></div>${mode === 'edit' ? '' : `<button class="button-secondary" type="button" data-form-cancel${submitting ? " disabled" : ""}>Cancelar</button>`}</div>
    <p class="dynamic-form-errors" data-form-errors role="alert"${error ? "" : " hidden"}>${escapeHtml(error)}</p>
    ${conflictMarkup(conflict, visibleColumns, submitting)}
    <div class="dynamic-form-grid">${provisaoPaymentStageMarkup(entity, mode, submitting)}${formControls || '<p class="entity-empty">Não há campos editáveis nesta lista.</p>'}</div>
    ${formAttachmentFieldMarkup({ ...attachments, disabled: submitting })}
    <div class="dynamic-form-actions">${mode === 'edit' ? `<button class="button-secondary" type="button" data-form-cancel${submitting ? " disabled" : ""}>CANCELAR</button>` : ''}<button class="button-primary" type="submit" data-form-save${submitting ? " disabled" : ""}>${submitting ? "Salvando..." : action}</button>${mode === 'edit' ? '' : `<button class="button-secondary form-clear-button" type="reset" data-form-clear${submitting ? " disabled" : ""}>Limpar formulário</button>`}</div>
  </form>`;
}

function readValues(form, columns, overrides = {}) {
  const values = {};
  for (const column of columns) {
    if (!column.editable || column.hidden || column.readOnly) continue;
    if (Object.hasOwn(overrides, column.name)) {
      values[column.name] = overrides[column.name];
      continue;
    }
    const control = form.elements.namedItem(column.name);
    if (!control) continue;
    values[column.name] = column.control === "checkbox" ? control.checked : control.value;
  }
  return values;
}

function relationshipOptionsMarkup(name, options = {}) {
  return (options.options || []).map((option, index) => {
    const optionId = `${relationshipDomId(name)}-option-${index}`;
    return `<li id="${optionId}" role="option" aria-selected="false" data-relation-option="${index}"><strong>${escapeHtml(option.label)}</strong>${option.secondary ? `<small>${escapeHtml(option.secondary)}</small>` : ""}</li>`;
  }).join("");
}

function selectedItemsRenderer(mount, list, label, onRemove) {
  if (!list) return () => {};
  return options => {
    const elements = options.map(option => {
      const item = mount.ownerDocument.createElement("li");
      const text = mount.ownerDocument.createElement("span");
      const remove = mount.ownerDocument.createElement("button");
      text.textContent = option.label;
      remove.setAttribute("type", "button");
      remove.setAttribute("aria-label", `Remover ${option.label}`);
      remove.className = "dynamic-selected-item-remove";
      remove.textContent = "x";
      remove.addEventListener("click", () => onRemove(option));
      item.append(text, remove);
      return item;
    });
    list.replaceChildren(...elements);
    list.hidden = elements.length === 0;
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", `${label} selecionadas`);
  };
}

function synchronizeNativeChoiceOptions(native, options = []) {
  const existing = new Map(Array.from(native?.options || []).map(option => [String(option.value), option]));
  for (const option of options) {
    const value = String(option?.value ?? "");
    if (!value) continue;
    let nativeOption = existing.get(value);
    if (!nativeOption) {
      nativeOption = native.ownerDocument?.createElement?.("option");
      if (!nativeOption) continue;
      nativeOption.value = value;
      native.append?.(nativeOption);
      existing.set(value, nativeOption);
    }
    nativeOption.textContent = String(option?.label ?? value);
  }
}

function normalizedFormFieldName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toLocaleUpperCase("pt-BR");
}

function presenceStageDescriptionValue(option) {
  const direct = String(option?.data?.ATIVIDADEEXECUTADA ?? "").trim();
  if (direct) return direct;
  const label = String(option?.label || "").trim();
  const match = label.match(/^\s*[^-]+\s+-\s+(.+?)\s+\(/);
  return String(match?.[1] || "").trim();
}

function synchronizePresenceStageDescription(form, columns, entity, fieldName, option) {
  if (String(entity?.id || "") !== "descricoes-de-presenca") return;
  if (normalizedFormFieldName(fieldName) !== "IDDESCRITIVOETAPA") return;
  const targetColumn = (columns || []).find(column => (
    normalizedFormFieldName(column?.label) === "DESCRITIVOETAPA"
      || normalizedFormFieldName(column?.name) === "DESCRITIVOETAPA"
  ));
  if (!targetColumn) return;
  const target = form?.elements?.namedItem?.(targetColumn.name);
  if (!target || typeof target.value === "undefined") return;
  const nextValue = presenceStageDescriptionValue(option);
  target.value = nextValue;
  if (typeof target.dispatchEvent === "function") {
    const EventConstructor = target.ownerDocument?.defaultView?.Event || globalThis.Event;
    target.dispatchEvent(new EventConstructor("input", { bubbles: true }));
    target.dispatchEvent(new EventConstructor("change", { bubbles: true }));
  } else {
    target.dispatch?.("input");
    target.dispatch?.("change");
  }
}

function bindChoiceSelectors(form, columns, options = {}) {
  const cleanups = [];
  const selectionChecks = [];
  const valueReaders = [];
  const fieldReaders = [];
  const sharedFieldReaders = [];
  const selectionReaders = [];
  const selectionWriters = new Map();
  const descriptors = new Map((columns || []).map(column => [column.name, column]));
  const choiceFields = [
    ...(form?.querySelectorAll?.("[data-searchable-field]") || []),
    ...(form?.querySelectorAll?.("[data-combobox-field]") || []),
  ].filter((field, index, fields) => fields.indexOf(field) === index);
  for (const field of choiceFields) {
    const native = field?.querySelector?.("select[name]");
    const mount = field?.querySelector?.("[data-searchable-root]") || field?.querySelector?.("[data-combobox-root]");
    const column = descriptors.get(String(native?.name || ""));
    if (!native || !mount || !column || column.control !== "select") continue;

    const selectionOnly = column.readOnly === true;
    const remoteSource = powerAppsRemoteSource(column);
    const multiple = column.allowMultipleValues === true;
    const selectionChip = options.mode === "edit" && !multiple && !selectionOnly && column.showSelectionChip === true;
    const retrySelection = retryChoiceOptions(options.retryState, column.name, multiple);
    const retryValues = retrySelection.options.map(option => option.value);
    const currentValue = retrySelection.present
      ? multiple ? retryValues : retryValues[0] ?? ""
      : options.values?.[column.name] ?? native.value;
    const normalizedCurrent = retrySelection.present
      ? currentValue
      : multiple ? multipleChoiceValues(currentValue, column) : displayChoiceValue(currentValue, column);
    if (!multiple) native.value = String(normalizedCurrent ?? "");
    const choicesByValue = new Map(choiceValues(column, normalizedCurrent)
      .map(choice => Object.freeze({ value: String(choice), label: String(column.optionLabels?.[choice]??choice) }))
      .map(option => [option.value, option]));
    retrySelection.options.forEach(option => choicesByValue.set(option.value, option));
    const choices = [...choicesByValue.values()];
    const initialValues = multiple
      ? multipleChoiceValues(currentValue, column)
      : [String(normalizedCurrent ?? "")];
    let selectedOptions = retrySelection.present
      ? [...retrySelection.options]
      : choices.filter(option => initialValues.includes(option.value));
    let selectedOption = multiple ? null : selectedOptions[0] || null;
    const selectedItems = field?.querySelector?.("[data-selected-items]");
    let synchronizing = false;
    let refreshing = false;
    let clearChoiceButton = null;
    const originalRequired = native.required === true;
    const originalHidden = native.hidden === true;
    const originalDisabled = native.disabled === true;
    let control;
    const dispatchNativeChange = () => {
      if (typeof native.dispatchEvent === "function") {
        const EventConstructor = native.ownerDocument?.defaultView?.Event || globalThis.Event;
        native.dispatchEvent(new EventConstructor("change", { bubbles: true }));
      } else {
        native.dispatch?.("change");
      }
    };
    const renderSelectedItems = selectedItemsRenderer(mount, selectedItems, column.label, option => {
      selectedOptions = selectedOptions.filter(selected => selected.value !== option.value);
      native.value = selectedOptions[0]?.value || "";
      renderSelectedItems(selectedOptions);
      dispatchNativeChange();
    });
    control = createSearchableSelect(mount, {
      id: `field-${column.name}`,
      label: column.label,
      selectionOnly,
      clearSelectionLabelOnOpen: options.mode === "edit",
      clearable: options.mode === "edit" && !multiple && !column.readOnly,
      selectionChip,
      options: choices,
      value: multiple ? undefined : selectedOption?.value,
      onChange(value, option) {
        if (option) synchronizeNativeChoiceOptions(native, [option]);
        if (multiple) {
          if (synchronizing) return;
          if (option && !selectedOptions.some(selected => selected.value === option.value)) {
            selectedOptions = [...selectedOptions, option];
            native.value = selectedOptions[0]?.value || "";
            renderSelectedItems(selectedOptions);
            dispatchNativeChange();
          }
          synchronizing = true;
          control.setValue("");
          synchronizing = false;
          return;
        }
        const previousValue = String(native.value || "");
        selectedOption = option;
        native.powerAppsSelectedOption = option || null;
        native.value = value === "" ? "" : String(value);
        synchronizePresenceStageDescription(form, columns, options.entity, column.name, option);
        if (clearChoiceButton) clearChoiceButton.hidden = !selectedOption;
        if (native.value !== previousValue) dispatchNativeChange();
      },
    });
    if (!selectionOnly && options.entity?.id === "despesas-recorrentes" && column.name === "RECORRENCIA") {
      clearChoiceButton = native.ownerDocument?.createElement?.("button") || null;
      if (clearChoiceButton) {
        clearChoiceButton.type = "button";
        clearChoiceButton.className = "button-link searchable-select-clear";
        clearChoiceButton.dataset.clearChoice = column.name;
        clearChoiceButton.textContent = "Limpar";
        clearChoiceButton.setAttribute("aria-label", "Limpar recorrência");
        clearChoiceButton.hidden = !selectedOption;
        const onClearChoice = () => {
          control.setValue("");
          control.input.focus();
        };
        clearChoiceButton.addEventListener("click", onClearChoice);
        control.element.append(clearChoiceButton);
        cleanups.push(() => clearChoiceButton.removeEventListener("click", onClearChoice));
      }
    }
    native.hidden = true;
    native.required = false;
    control.input.required = column.required === true && !multiple && !selectionChip;
    if (column.required) control.input.setAttribute("aria-required", "true");
    control.input.disabled = native.disabled === true || column.readOnly === true;
    if (remoteSource) {
      const status = field?.querySelector?.("[data-powerapps-option-status]");
      if (typeof options.powerAppsOptionSearch !== "function") {
        control.input.disabled = true;
        native.disabled = true;
        if (status) status.textContent = "A origem Power Apps não está disponível para seleção segura.";
      } else {
        let sourceChoices = choices;
        const mergedOptions = remoteOptions => {
          const retained = multiple ? selectedOptions : [selectedOption].filter(Boolean);
          const byValue = new Map(sourceChoices.map(option => [option.value, option]));
          for (const option of retained) byValue.set(option.value, option);
          for (const option of remoteOptions || []) byValue.set(String(option.value), Object.freeze({
            ...option,
            value: String(option.value),
            label: String(option.label),
          }));
          return [...byValue.values()];
        };
        const searchController = createPowerAppsOptionSearchController({
          debounceMs: options.powerAppsOptionDebounceMs,
          minLength: POWERAPPS_OPTION_MIN_LENGTH,
          allowEmpty: true,
          browse: options.mode === "edit",
          limit: POWERAPPS_OPTION_LIMIT,
          search: (term, requestOptions) => searchPowerAppsOptions(
            form,
            column,
            remoteSource,
            term,
            requestOptions,
            options.powerAppsOptionSearch,
            options,
          ),
          onState(state) {
            if (status) status.textContent = state.message || "";
            if (state.status !== "ready" && state.status !== "empty" && state.status !== "error") return;
            const nextOptions = mergedOptions(state.options);
            synchronizeNativeChoiceOptions(native, nextOptions);
            refreshing = true;
            control.setOptions(nextOptions, { preserveInput: true, matchingValues: state.options.map(option => String(option.value)) });
            refreshing = false;
          },
        });
        const onRemoteInput = event => {
          if (!refreshing && !selectionOnly) {
            searchController.input(event?.target?.value);
          }
        };
        const onRemoteOpen = () => {
          if (refreshing) return;
          const term = selectionOnly || control.input.value === selectedOption?.label ? "" : control.input.value;
          searchController.input(term);
        };
        control.input.addEventListener("input", onRemoteInput);
        control.input.addEventListener("focus", onRemoteOpen);
        control.input.addEventListener("click", onRemoteOpen);
        const dependencyControls = powerAppsDependencyFieldNames(remoteSource)
          .map(fieldName => form?.elements?.namedItem?.(fieldName))
          .filter(Boolean);
        const onDependencyChange = () => {
          const hadSelection = multiple ? selectedOptions.length > 0 : Boolean(selectedOption || native.value);
          // Preserve literal options, not the record's legacy value from a
          // different parent/category. Only the new source can authorize it.
          sourceChoices = choices.filter(option => (column.choices || []).map(String).includes(option.value));
          if (multiple) {
            selectedOptions = [];
            native.value = "";
            renderSelectedItems(selectedOptions);
          } else {
            selectedOption = null;
            native.value = "";
          }
          refreshing = true;
          control.setOptions([]);
          refreshing = false;
          searchController.input("");
          // Notify descendants too; stop once a field is already empty so a
          // metadata cycle cannot dispatch changes indefinitely.
          if (hadSelection) dispatchNativeChange();
        };
        dependencyControls.forEach(dependencyControl => dependencyControl.addEventListener?.("change", onDependencyChange));
        cleanups.push(() => {
          searchController.dispose();
          control.input.removeEventListener("input", onRemoteInput);
          control.input.removeEventListener("focus", onRemoteOpen);
          control.input.removeEventListener("click", onRemoteOpen);
          dependencyControls.forEach(dependencyControl => dependencyControl.removeEventListener?.("change", onDependencyChange));
        });
      }
    }
    if (multiple) {
      control.listbox.setAttribute("aria-multiselectable", "true");
      control.input.value = "";
      renderSelectedItems(selectedOptions);
      const onKeyDown = event => {
        if (selectionOnly || event?.key !== "Backspace" || control.input.value || !selectedOptions.length) return;
        event.preventDefault?.();
        selectedOptions = selectedOptions.slice(0, -1);
        native.value = selectedOptions[0]?.value || "";
        renderSelectedItems(selectedOptions);
        dispatchNativeChange();
      };
      control.input.addEventListener("keydown", onKeyDown);
      cleanups.push(() => control.input.removeEventListener("keydown", onKeyDown));
      valueReaders.push(Object.freeze({ name: column.name, read: () => selectedOptions.map(option => option.value) }));
      fieldReaders.push(Object.freeze({
        name: column.name,
        read: () => serializeMultipleChoice(selectedOptions.map(option => option.value), column),
      }));
    } else if (column?.powerApps?.valueTransform) {
      fieldReaders.push(Object.freeze({
        name: column.name,
        read: () => serializeChoiceValue(selectedOption?.value ?? native.value, column),
      }));
    }
    if (!multiple) {
      selectionWriters.set(column.name, value => {
        const normalized = String(value ?? "").trim();
        const option = normalized ? Object.freeze({ value: normalized, label: normalized }) : null;
        selectedOption = option;
        native.powerAppsSelectedOption = option;
        if (option) synchronizeNativeChoiceOptions(native, [option]);
        native.value = normalized;
        if (option) control.setOptions([option]);
        control.setValue(normalized);
        dispatchNativeChange();
      });
    }
    if (Array.isArray(column?.powerApps?.sharedOutputs) && column.powerApps.sharedOutputs.length) {
      sharedFieldReaders.push(() => {
        if (!selectedOption) return options.mode === "edit"
          ? Object.fromEntries(column.powerApps.sharedOutputs.map(output => [output.fieldName, null]))
          : {};
        const selectedSource = resolvePowerAppsRemoteSource(form, remoteSource);
        return Object.fromEntries(column.powerApps.sharedOutputs.flatMap(output => {
          const value = output.sourceField === selectedSource?.valueField
            ? selectedOption.value
            : selectedOption.data?.[output.sourceField];
          return value === undefined || value === null ? [] : [[output.fieldName, value]];
        }));
      });
    }
    selectionChecks.push(() => {
      if (multiple) {
        const valid = !String(control.input.value || "").trim();
        return Object.freeze({
          valid,
          name: column.name,
          error: valid ? "" : `Selecione uma opção válida para ${column.label}.`,
        });
      }
      const selectedValue = control.getValue();
      const inputValue = String(control.input.value || "");
      const nativeValue = String(native.value || "");
      if (!selectedOption && !selectedValue && !nativeValue && !inputValue) {
        return Object.freeze({ valid: true, name: column.name });
      }
      const valid = Boolean(selectedOption)
        && String(selectedValue) === selectedOption.value
        && nativeValue === selectedOption.value
        && control.hasCurrentSelection();
      return Object.freeze({
        valid,
        name: column.name,
        error: valid ? "" : `Selecione uma opção válida para ${column.label}.`,
      });
    });
    selectionReaders.push(Object.freeze({
      name: column.name,
      read: () => multiple
        ? selectedOptions.map(option => Object.freeze({ ...option, ...(option.data ? { data: Object.freeze({ ...option.data }) } : {}) }))
        : selectedOption
          ? Object.freeze({ ...selectedOption, ...(selectedOption.data ? { data: Object.freeze({ ...selectedOption.data }) } : {}) })
          : null,
    }));
    cleanups.push(() => {
      control.destroy();
      native.hidden = originalHidden;
      native.required = originalRequired;
      native.disabled = originalDisabled;
    });
  }
  return Object.freeze({
    validate() {
      const errors = {};
      for (const check of selectionChecks) {
        const result = check();
        if (!result.valid) errors[result.name] = result.error;
      }
      return Object.freeze({ errors: Object.freeze(errors) });
    },
    values() {
      return Object.freeze(Object.fromEntries(valueReaders.map(reader => [reader.name, reader.read()])));
    },
    fields() {
      return Object.freeze({
        ...Object.fromEntries(fieldReaders.map(reader => [reader.name, reader.read()])),
        ...Object.assign({}, ...sharedFieldReaders.map(read => read())),
      });
    },
    selections() {
      return Object.freeze(Object.fromEntries(selectionReaders.map(reader => [reader.name, reader.read()])));
    },
    setValue(name, value) { selectionWriters.get(name)?.(value); },
    cleanup() { cleanups.forEach(cleanup => cleanup()); },
  });
}

function bindRelationshipSelectors(form, columns, options = {}) {
  const cleanups = [];
  const selectionChecks = [];
  const valueReaders = [];
  const fieldReaders = [];
  const descriptors = new Map((columns || []).map(column => [column.name, column]));
  for (const container of form?.querySelectorAll?.("[data-relation-field]") || []) {
    const name = String(container?.dataset?.relationField || "");
    const column = descriptors.get(name);
    const selectionOnly = column?.readOnly === true;
    const input = container?.querySelector?.("[data-relation-search]");
    const hidden = container?.querySelector?.("[data-relation-value]");
    const status = container?.querySelector?.("[data-relation-status]");
    const listbox = container?.querySelector?.("[data-relation-options]");
    const mount = container?.querySelector?.("[data-relation-searchable-root]");
    const selectedItems = container?.querySelector?.("[data-selected-items]");
    if (!column || !input || !hidden || !status || !listbox) continue;
    if(column.readOnly) {
      input.disabled=true;hidden.disabled=true;status.textContent='';
      if(!input.value)input.value=String(options.values?.[`${name}LookupId`]??'');
      continue;
    }
    if (!relationshipIsSelectable(column) || typeof options.relationshipSearch !== "function") {
      hidden.value = RELATIONSHIP_UNRESOLVED;
      input.disabled = true;
      status.textContent = "Esta relação não está disponível para seleção segura.";
      continue;
    }

    if (mount?.ownerDocument && typeof options.relationshipSearch === "function") {
      const multiple = column.relation?.multiple === true;
      const initialId = multiple ? "" : options.values?.[`${name}LookupId`] ?? options.values?.[name] ?? "";
      const initialLabel = multiple ? "" : relationshipLabel(column, options.values, options.relationshipLabels);
      const initialOption = !multiple && Number(initialId) > 0 && initialLabel
        ? Object.freeze({ value: Number(initialId), label: initialLabel })
        : null;
      let selectedOptions = multipleRelationshipOptions(column, options.values, options.relationshipLabels)
        .map(option => Object.freeze(option));
      let selectedProof = initialOption
        ? Object.freeze({ id: initialOption.value, label: initialOption.label })
        : null;
      let refreshing = false;
      let synchronizing = false;
      let control;
      const originalInputHidden = input.hidden === true;
      const originalInputDisabled = input.disabled === true;
      const originalListboxHidden = listbox.hidden === true;
      const syncMultipleValue = () => {
        if (!multiple) return;
        hidden.value = JSON.stringify(selectedOptions.map(option => option.value));
      };
      const renderSelectedItems = selectedItemsRenderer(mount, selectedItems, column.label, option => {
        selectedOptions = selectedOptions.filter(selected => selected.value !== option.value);
        syncMultipleValue();
        renderSelectedItems(selectedOptions);
      });
      control = createSearchableSelect(mount, {
        id: relationshipDomId(name),
        label: column.label,
        selectionOnly,
        clearSelectionLabelOnOpen: options.mode === "edit",
        clearable: options.mode === "edit" && !multiple,
        options: multiple ? [] : initialOption ? [initialOption] : [],
        value: multiple ? undefined : initialOption?.value,
        onChange(value, option) {
          if (multiple) {
            if (synchronizing) return;
            if (option && !selectedOptions.some(selected => selected.value === Number(option.value))) {
              selectedOptions = [...selectedOptions, Object.freeze({ value: Number(option.value), label: option.label })];
              syncMultipleValue();
              renderSelectedItems(selectedOptions);
            }
            synchronizing = true;
            control.setValue("");
            synchronizing = false;
            return;
          }
          if (option) {
            hidden.value = String(value);
            selectedProof = Object.freeze({ id: Number(value), label: option.label });
            status.textContent = `${option.label} selecionado.`;
          } else {
            selectedProof = null;
            hidden.value = String(control?.input?.value || "").trim() ? RELATIONSHIP_UNRESOLVED : "";
          }
        },
      });
      control.input.required = column.required === true && !multiple;
      if (column.required) control.input.setAttribute("aria-required", "true");
      control.input.disabled = input.disabled === true;
      control.input.setAttribute("aria-describedby", `${relationshipDomId(name)}-hint ${relationshipDomId(name)}-status`);
      if (multiple) {
        control.listbox.setAttribute("aria-multiselectable", "true");
        control.input.value = "";
        syncMultipleValue();
        renderSelectedItems(selectedOptions);
        valueReaders.push(Object.freeze({ name, read: () => selectedOptions.map(option => option.value) }));
        fieldReaders.push(Object.freeze({ name: `${name}LookupId`, read: () => selectedOptions.map(option => option.value) }));
      }
      input.hidden = true;
      input.disabled = true;
      listbox.hidden = true;

      const controller = createRelationshipSearchController({
        debounceMs: options.relationshipDebounceMs,
        minLength: RELATIONSHIP_MIN_LENGTH,
        allowEmpty: true,
        browse: options.mode === "edit",
        limit: RELATIONSHIP_LIMIT,
        search: (term, requestOptions) => {
          const searchColumn = multiple
            ? Object.freeze({ ...column, relation: Object.freeze({ ...column.relation, multiple: false, resolvable: true }) })
            : column;
          return options.relationshipSearch(searchColumn, options.mode === "edit" ? term : relationshipSearchSeed(term), requestOptions);
        },
        onState(state) {
          status.textContent = state.message || "";
          if (!["ready", "empty", "error"].includes(state.status)) return;
          const retained = !multiple && selectedProof ? [{value:selectedProof.id,label:selectedProof.label}] : [];
          refreshing = true;
          control.setOptions([...new Map([...retained, ...(state.options || []).map(option => ({ value: option.id, label: option.label }))].map(option => [String(option.value),option])).values()], {
            preserveInput: true,
            // Create mode intentionally searches the first token, then refines
            // the remaining words locally. Edit mode sends the complete query.
            matchingValues: options.mode === "edit" ? state.options.map(option => option.id) : [],
          });
          refreshing = false;
        },
      });
      const onInput = event => {
        if (!refreshing && !selectionOnly) {
          controller.input(event?.target?.value);
        }
      };
      const onOpen = () => {
        if (refreshing) return;
        const term = control.input.value === selectedProof?.label ? "" : control.input.value;
        controller.input(term);
      };
      const onKeyDown = event => {
        if (!selectionOnly && multiple && event?.key === "Backspace" && !control.input.value && selectedOptions.length) {
          event.preventDefault?.();
          selectedOptions = selectedOptions.slice(0, -1);
          syncMultipleValue();
          renderSelectedItems(selectedOptions);
          return;
        }
        if (!multiple && event?.key === "Escape" && !control.getValue()) hidden.value = "";
      };
      const onBlur = () => {
        if (multiple) syncMultipleValue();
        else if (!control.getValue()) hidden.value = "";
      };
      control.input.addEventListener("input", onInput);
      control.input.addEventListener("focus", onOpen);
      control.input.addEventListener("click", onOpen);
      control.input.addEventListener("keydown", onKeyDown);
      control.input.addEventListener("blur", onBlur);
      selectionChecks.push(() => {
        if (multiple) {
          const expectedValue = JSON.stringify(selectedOptions.map(option => option.value));
          const valid = !String(control.input.value || "").trim()
            && String(hidden.value || "") === expectedValue
            && (!column.required || selectedOptions.length > 0);
          return Object.freeze({
            valid,
            name,
            label: valid ? selectedOptions.map(option => option.label) : [],
            error: valid ? "" : `Selecione uma ou mais opções válidas para ${column.label}.`,
          });
        }
        const hiddenValue = String(hidden.value || "");
        const inputValue = String(control.input.value || "");
        if (!hiddenValue && !inputValue) return Object.freeze({ valid: true, name, label: "" });
        const valid = Boolean(selectedProof)
          && Number(control.getValue()) === selectedProof.id
          && hiddenValue === String(selectedProof.id)
          && control.hasCurrentSelection();
        return Object.freeze({
          valid,
          name,
          label: valid ? selectedProof.label : "",
          error: valid ? "" : `Selecione ${column.label} novamente: a seleção não corresponde a uma opção autorizada da pesquisa atual.`,
        });
      });
      cleanups.push(() => {
        controller.dispose();
        control.input.removeEventListener("input", onInput);
        control.input.removeEventListener("focus", onOpen);
        control.input.removeEventListener("click", onOpen);
        control.input.removeEventListener("keydown", onKeyDown);
        control.input.removeEventListener("blur", onBlur);
        control.destroy();
        input.hidden = originalInputHidden;
        input.disabled = originalInputDisabled;
        listbox.hidden = originalListboxHidden;
      });
      continue;
    }

    let currentOptions = [];
    if (selectionOnly) { input.readOnly = true; input.type = 'text'; }
    const initialId = options.values?.[`${name}LookupId`] ?? options.values?.[name] ?? "";
    const initialLabel = relationshipLabel(column, options.values, options.relationshipLabels);
    let selectedProof = String(initialId) && initialLabel
      && String(hidden.value) === String(initialId)
      && String(input.value) === initialLabel
      ? Object.freeze({ id: Number(initialId), label: initialLabel })
      : null;
    let activeIndex = -1;
    const setExpanded = expanded => {
      input.setAttribute?.("aria-expanded", expanded ? "true" : "false");
      listbox.hidden = !expanded;
    };
    const setActive = index => {
      const available = currentOptions.length;
      activeIndex = available ? Math.max(0, Math.min(available - 1, index)) : -1;
      if (activeIndex < 0) input.removeAttribute?.("aria-activedescendant");
      else input.setAttribute?.("aria-activedescendant", `${relationshipDomId(name)}-option-${activeIndex}`);
      listbox.querySelectorAll?.("[data-relation-option]").forEach((option, optionIndex) => option.setAttribute?.("aria-selected", optionIndex === activeIndex ? "true" : "false"));
    };
    const choose = index => {
      const option = currentOptions[Number(index)];
      if (!option) return;
      hidden.value = String(option.id);
      input.value = option.label;
      selectedProof = Object.freeze({ id: option.id, label: option.label });
      status.textContent = `${option.label} selecionado.`;
      currentOptions = [];
      listbox.innerHTML = "";
      setActive(-1);
      setExpanded(false);
    };
    const controller = createRelationshipSearchController({
      debounceMs: options.relationshipDebounceMs,
      minLength: RELATIONSHIP_MIN_LENGTH,
      allowEmpty: true,
      browse: options.mode === "edit",
      limit: RELATIONSHIP_LIMIT,
      search: (term, requestOptions) => options.relationshipSearch(column, term, requestOptions),
      onState(state) {
        currentOptions = state.options || [];
        activeIndex = -1;
        status.textContent = state.message || "";
        listbox.innerHTML = relationshipOptionsMarkup(name, state);
        setExpanded(currentOptions.length > 0);
      },
    });
    const onInput = event => {
      if (selectionOnly) { input.value = selectedProof?.label || ''; return; }
      const value = String(event?.target?.value || "");
      selectedProof = null;
      hidden.value = value.trim() ? RELATIONSHIP_UNRESOLVED : "";
      controller.input(value);
    };
    const onOpen = () => {
      const term = input.value === selectedProof?.label ? "" : input.value;
      controller.input(term);
    };
    const onListClick = event => {
      const option = event?.target?.closest?.("[data-relation-option]");
      if (option) choose(option.dataset.relationOption);
    };
    const onKeyDown = event => {
      if (selectionOnly && (event?.key?.length === 1 || ['Backspace','Delete'].includes(event?.key))) { event.preventDefault?.(); return; }
      if (event?.key === "ArrowDown" && currentOptions.length) {
        event.preventDefault?.();
        setExpanded(true);
        setActive(activeIndex + 1);
      } else if (event?.key === "ArrowUp" && currentOptions.length) {
        event.preventDefault?.();
        setActive(activeIndex < 0 ? currentOptions.length - 1 : activeIndex - 1);
      } else if (event?.key === "Enter" && activeIndex >= 0) {
        event.preventDefault?.();
        choose(activeIndex);
      } else if (event?.key === "Escape") {
        setActive(-1);
        setExpanded(false);
      }
    };
    input.addEventListener?.("input", onInput);
    input.addEventListener?.("focus", onOpen);
    input.addEventListener?.("click", onOpen);
    input.addEventListener?.("keydown", onKeyDown);
    listbox.addEventListener?.("click", onListClick);
    selectionChecks.push(() => {
      const hiddenValue = String(hidden.value || "");
      const inputValue = String(input.value || "");
      if (!hiddenValue && !inputValue) return Object.freeze({ valid: true, name, label: "" });
      const valid = Boolean(selectedProof)
        && hiddenValue === String(selectedProof.id)
        && inputValue === selectedProof.label;
      return Object.freeze({
        valid,
        name,
        label: valid ? selectedProof.label : "",
        error: valid ? "" : `Selecione ${column.label} novamente: a seleção não corresponde a uma opção autorizada da pesquisa atual.`,
      });
    });
    cleanups.push(() => {
      controller.dispose();
      input.removeEventListener?.("input", onInput);
      input.removeEventListener?.("focus", onOpen);
      input.removeEventListener?.("click", onOpen);
      input.removeEventListener?.("keydown", onKeyDown);
      listbox.removeEventListener?.("click", onListClick);
    });
  }
  return Object.freeze({
    validate() {
      const errors = {};
      const labels = {};
      for (const check of selectionChecks) {
        const result = check();
        if (!result.valid) errors[result.name] = result.error;
        else if (result.label) labels[result.name] = result.label;
      }
      return Object.freeze({ errors: Object.freeze(errors), labels: Object.freeze(labels) });
    },
    values() {
      return Object.freeze(Object.fromEntries(valueReaders.map(reader => [reader.name, reader.read()])));
    },
    fields() {
      return Object.freeze(Object.fromEntries(fieldReaders.map(reader => [reader.name, reader.read()])));
    },
    cleanup() { cleanups.forEach(cleanup => cleanup()); },
  });
}

function showErrors(root, errors) {
  const message = Object.values(errors || {}).join(" ");
  const target = root.querySelector("[data-form-errors]");
  if (!target) return;
  target.textContent = message;
  target.hidden = !message;
}

export function bindFormAttachments(root, options = {}) {
  if (options.enabled !== true) return Object.freeze({ changes: () => Object.freeze({ uploads: Object.freeze([]), deletions: Object.freeze([]) }), cleanup() {} });
  const draft = createFormAttachmentDraft({ existingFiles: options.existingFiles || [], readExisting: options.readExisting });
  if (options.pendingFiles?.length) draft.addUploads(options.pendingFiles);
  for (const name of options.removedNames || []) draft.removeExisting(name);
  const mount = root.querySelector?.("[data-form-attachments]");
  const input = mount?.querySelector?.("[data-form-attachment-input]");
  const status = mount?.querySelector?.("[data-form-attachment-status]");
  const list = mount?.querySelector?.("[data-form-attachment-list]");
  const viewerHost = mount?.querySelector?.("[data-form-attachment-viewer-host]");
  const setStatus = (message, isError = false) => {
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
    status.classList?.toggle?.("is-error", isError);
  };
  let files = [...draft.visibleFiles()];
  const refreshList = () => {
    const changes = draft.changes();
    files.splice(0, files.length, ...draft.visibleFiles());
    if (list) list.innerHTML = formAttachmentRowsMarkup({
      canView: options.canView === true,
      canEdit: options.canEdit === true,
      existingFiles: options.existingFiles || [],
      pendingFiles: changes.uploads,
      removedNames: changes.deletions,
    });
  };
  const addFiles = selectedFiles => {
    try {
      draft.addUploads(selectedFiles || []);
      refreshList();
      if (input) input.value = "";
      setStatus("Arquivo(s) preparado(s) para envio.");
      return true;
    } catch (error) {
      setStatus(error?.message || "Não foi possível preparar os anexos.", true);
      return false;
    }
  };
  const add = event => addFiles(event.currentTarget?.files || event.target?.files || []);
  const removeUpload = event => {
    if (draft.removeUpload(event.currentTarget?.dataset?.formAttachmentRemoveUpload)) refreshList();
  };
  const removeExisting = event => {
    if (draft.removeExisting(event.currentTarget?.dataset?.formAttachmentRemoveExisting)) refreshList();
  };
  const restoreExisting = event => {
    if (draft.restoreExisting(event.currentTarget?.dataset?.formAttachmentRestoreExisting)) refreshList();
  };
  const fileActions = Object.freeze({
    canView: () => options.canView === true,
    async downloadAttachment(name, downloadOptions) {
      const index = files.findIndex(file => file?.name === name);
      if (index < 0) throw new RangeError("O anexo selecionado não está disponível.");
      return draft.readFile(index, downloadOptions);
    },
  });
  const presenter = createAttachmentPresenter({ urlApi: options.urlApi || globalThis.URL });
  const previewController = createAttachmentPreviewController({ files, actions: fileActions, urlApi: options.urlApi || globalThis.URL, documentRef: root.ownerDocument });
  let cleanupViewerEvents = () => undefined;
  const resetViewerEvents = () => {
    cleanupViewerEvents();
    cleanupViewerEvents = () => undefined;
  };
  const closeViewer = () => {
    resetViewerEvents();
    previewController.close();
    if (viewerHost) viewerHost.innerHTML = "";
  };
  const downloadFile = async file => {
    try {
      const bytes = await fileActions.downloadAttachment(file?.name);
      presenter.present({ bytes, name: file?.name, type: file?.type, mode: "download" });
    } catch (error) {
      setStatus(error?.message || "Não foi possível baixar o anexo.", true);
    }
  };
  const renderViewer = () => {
    if (!viewerHost) return;
    resetViewerEvents();
    const preview = previewController.getState();
    viewerHost.innerHTML = attachmentViewerMarkup({
      files,
      activeIndex: preview.activeIndex,
      preview: preview.preview,
      canEdit: options.canEdit === true,
    });
    const dialog = viewerHost.querySelector?.("[data-attachment-viewer]");
    const closeButton = dialog?.querySelector?.("[data-attachment-preview-close]");
    const previousButton = dialog?.querySelector?.("[data-attachment-previous]");
    const nextButton = dialog?.querySelector?.("[data-attachment-next]");
    const downloadButton = dialog?.querySelector?.("[data-attachment-preview-download]");
    const uploadForm = dialog?.querySelector?.("[data-attachment-preview-upload]");
    const previous = async () => {
      try { await previewController.previous(); renderViewer(); } catch (error) { setStatus(error?.message || "Não foi possível abrir o anexo.", true); }
    };
    const next = async () => {
      try { await previewController.next(); renderViewer(); } catch (error) { setStatus(error?.message || "Não foi possível abrir o anexo.", true); }
    };
    const downloadPreview = () => {
      const file = files[previewController.getState().activeIndex];
      if (file) downloadFile(file);
    };
    const addFromViewer = event => {
      event?.preventDefault?.();
      const selectedFiles = event.currentTarget?.querySelector?.("[data-attachment-preview-file]")?.files || [];
      if (addFiles(selectedFiles)) renderViewer();
    };
    const unbindBackdrop = bindAttachmentViewerBackdrop(dialog, closeViewer);
    closeButton?.addEventListener?.("click", closeViewer);
    previousButton?.addEventListener?.("click", previous);
    nextButton?.addEventListener?.("click", next);
    downloadButton?.addEventListener?.("click", downloadPreview);
    uploadForm?.addEventListener?.("submit", addFromViewer);
    cleanupViewerEvents = () => {
      unbindBackdrop();
      closeButton?.removeEventListener?.("click", closeViewer);
      previousButton?.removeEventListener?.("click", previous);
      nextButton?.removeEventListener?.("click", next);
      downloadButton?.removeEventListener?.("click", downloadPreview);
      uploadForm?.removeEventListener?.("submit", addFromViewer);
    };
    try { dialog?.showModal?.(); } catch { dialog?.setAttribute?.("open", ""); }
  };
  const open = async event => {
    const index = files.findIndex(file => file?.name === event.currentTarget?.dataset?.formAttachmentOpen);
    try {
      await previewController.open(index);
      renderViewer();
    } catch (error) {
      setStatus(error?.message || "Não foi possível abrir o anexo.", true);
    }
  };
  const download = event => {
    const file = files.find(candidate => candidate?.name === event.currentTarget?.dataset?.formAttachmentDownload);
    if (file) return downloadFile(file);
    return undefined;
  };
  const delegatedClick = event => {
    const target = event.target?.closest?.("[data-form-attachment-remove-upload],[data-form-attachment-remove-existing],[data-form-attachment-restore-existing],[data-form-attachment-open],[data-form-attachment-download]");
    if (!target || !list?.contains?.(target)) return;
    const delegatedEvent = { currentTarget: target, target };
    if (target.dataset?.formAttachmentRemoveUpload) removeUpload(delegatedEvent);
    else if (target.dataset?.formAttachmentRemoveExisting) removeExisting(delegatedEvent);
    else if (target.dataset?.formAttachmentRestoreExisting) restoreExisting(delegatedEvent);
    else if (target.dataset?.formAttachmentOpen) open(delegatedEvent);
    else if (target.dataset?.formAttachmentDownload) download(delegatedEvent);
  };
  input?.addEventListener?.("change", add);
  list?.addEventListener?.("click", delegatedClick);
  return Object.freeze({
    changes: draft.changes,
    draft,
    cleanup() {
      input?.removeEventListener?.("change", add);
      list?.removeEventListener?.("click", delegatedClick);
      closeViewer();
      previewController.cleanup();
      presenter.cleanup();
    },
  });
}

function localIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function bindProvisaoPaymentStage(form, options, choiceBindings) {
  const select = form?.querySelector?.("[data-provisao-payment-stage]");
  if (!select || options.mode === "edit") return Object.freeze({ cleanup() {} });
  const controls = Object.fromEntries(["DATA", "DATAPREVISTOPGTO", "DATAPGTOEFETUADO"].map(name => [
    name,
    form.elements?.namedItem?.(name) || null,
  ]));
  const paymentDate = controls.DATAPGTOEFETUADO;
  const paymentField = form.querySelector("[data-provisao-payment-method]");
  const paymentControl = form.elements?.namedItem?.("FORMAPGTO");
  const syncPaymentField = () => {
    if (!paymentField || !paymentControl) return;
    const paid = Boolean(provisionDateKey(paymentDate?.value));
    paymentField.hidden = !paid;
    if (!paid) {
      choiceBindings.setValue("FORMAPGTO", "");
      paymentControl.value = "";
    }
  };
  paymentDate?.addEventListener("input", syncPaymentField);
  paymentDate?.addEventListener("change", syncPaymentField);
  let previousAutomaticValues = null;
  const apply = () => {
    const today = localIsoDate();
    const defaults = getProvisaoPaymentStageDefaults(select.value, {}, today, "create");
    for (const [name, value] of Object.entries(defaults)) {
      const control = controls[name];
      if (!control) continue;
      const nextAutomaticValue = value ?? "";
      const previousAutomaticValue = previousAutomaticValues?.[name] ?? "";
      if (previousAutomaticValues === null) {
        if (!control.value) control.value = nextAutomaticValue;
      } else if (nextAutomaticValue !== previousAutomaticValue) {
        control.value = nextAutomaticValue;
      }
    }
    previousAutomaticValues = Object.freeze(Object.fromEntries(
      Object.entries(defaults).map(([name, value]) => [name, value ?? ""]),
    ));
    syncPaymentField();
  };
  const mount = form.querySelector('[data-provisao-payment-stage-root]');
  let syncing = false;
  const picker = mount ? createSearchableSelect(mount, {
      label: 'ETAPA DO PAGAMENTO', placeholder: 'Selecione', allowEmpty: true,
      clearEmptyLabelOnOpen: true, value: select.value,
    options: [...select.options].map(option => ({ value: option.value, label: option.label })),
    onChange(value) {
      if (syncing) return;
      select.value = value;
      select.dispatchEvent(new select.ownerDocument.defaultView.Event('change', { bubbles: true }));
    },
  }) : null;
  const field = select.closest?.('.dynamic-payment-stage');
  if (picker) field?.setAttribute('data-combobox-field', 'payment-stage');
  const sync = () => {
    if (!picker) return;
    syncing = true; picker.setValue(select.value); syncing = false;
    const disabled = select.matches(':disabled');
    if (picker.input.disabled !== disabled) picker.input.disabled = disabled;
    if (picker.input.disabled) {
      picker.listbox.hidden = true; picker.input.setAttribute('aria-expanded', 'false');
    }
  };
    const change = () => { apply(); sync(); };
    select.addEventListener?.("change", change);
    let disposed = false;
    const reset = () => queueMicrotask(() => {
      if (disposed) return;
      previousAutomaticValues = null;
      sync();
      apply();
    });
    form.addEventListener('reset', reset);
  const Observer = select.ownerDocument?.defaultView?.MutationObserver;
  const observer = picker && Observer ? new Observer(sync) : null;
  observer?.observe(form, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
  sync();
  apply();
    return Object.freeze({ cleanup() {
      disposed = true;
      form.removeEventListener('reset', reset);
      paymentDate?.removeEventListener("input", syncPaymentField);
      paymentDate?.removeEventListener("change", syncPaymentField);
      observer?.disconnect(); picker?.destroy(); field?.removeAttribute('data-combobox-field');
      select.removeEventListener?.("change", change);
    } });
}

function bindRecurringExpenseRules(form, options = {}) {
  if (options.entity?.id !== "despesas-recorrentes") return Object.freeze({ cleanup() {} });
  const recurrence = form?.elements?.namedItem?.("RECORRENCIA");
  const recurrenceDays = form?.elements?.namedItem?.("RECORRENCIADIAS");
  const recurrenceInput = recurrence?.closest?.("[data-searchable-field]")
    ?.querySelector?.(".searchable-select-input");
  const recurrenceDaysField = recurrenceDays?.closest?.("label");
  if (!recurrence || !recurrenceDays || !recurrenceInput || !recurrenceDaysField) {
    return Object.freeze({ cleanup() {} });
  }
  const apply = () => {
    const hasRecurrence = Boolean(String(recurrence.value || "").trim());
    if (hasRecurrence) recurrenceDays.value = "";
    recurrenceDaysField.hidden = hasRecurrence;
    recurrenceDaysField.setAttribute?.("aria-hidden", hasRecurrence ? "true" : "false");
    recurrenceDays.disabled = hasRecurrence;
    const recurrenceRequired = !hasRecurrence && !String(recurrenceDays.value || "").trim();
    recurrenceInput.required = recurrenceRequired;
    recurrenceInput.setAttribute?.("aria-required", recurrenceRequired ? "true" : "false");
  };
  recurrence.addEventListener?.("change", apply);
  recurrenceDays.addEventListener?.("input", apply);
  recurrenceDays.addEventListener?.("change", apply);
  apply();
  return Object.freeze({
    cleanup() {
      recurrence.removeEventListener?.("change", apply);
      recurrenceDays.removeEventListener?.("input", apply);
      recurrenceDays.removeEventListener?.("change", apply);
    },
  });
}

function bindImobilizadoPowerAppsDefaults(form, options, choiceBindings) {
  if (options.entity?.id !== "imobilizados" || options.mode === "edit") return Object.freeze({ cleanup() {} });
  const item = form?.elements?.namedItem?.("ITEM");
  const registrationDate = form?.elements?.namedItem?.("DATACADASTRO");
  const depreciationDate = form?.elements?.namedItem?.("DATADEPRECIA_x00c7__x00c3_O");
  const estimatedValue = form?.elements?.namedItem?.("VALORESTIMADO");
  const residualValue = form?.elements?.namedItem?.("VALORRESIDUAL");
  let lastAutomaticResidual = "";
  const applyItem = () => {
    const option = item?.powerAppsSelectedOption;
    const derived = deriveF18ImobilizadoDefaults({
      selectedImobilizado: option ? { IMOBILIZADO: option.value, ...(option.data || {}) } : item?.value,
      cadastroImobilizado: option?.data ? [{ IMOBILIZADO: option.value, ...option.data }] : [],
      estimatedValue: estimatedValue?.value,
    });
    if (derived.grupoImobilizado !== null) choiceBindings.setValue("GRUPOIMOBILIZADO", derived.grupoImobilizado);
    if (derived.funcao !== null) choiceBindings.setValue("FUN_x00c7__x00c3_O", derived.funcao);
  };
  const applyRegistrationDate = () => {
    if (!depreciationDate) return;
    depreciationDate.value = getF18NextMonthDepreciationDate(registrationDate?.value) || "";
  };
  const applyEstimatedValue = () => {
    if (!residualValue) return;
    if (!residualValue.value || residualValue.value === lastAutomaticResidual) {
      residualValue.value = estimatedValue?.value || "";
      lastAutomaticResidual = residualValue.value;
    }
  };
  item?.addEventListener?.("change", applyItem);
  registrationDate?.addEventListener?.("change", applyRegistrationDate);
  estimatedValue?.addEventListener?.("input", applyEstimatedValue);
  applyRegistrationDate();
  applyEstimatedValue();
  return Object.freeze({
    cleanup() {
      item?.removeEventListener?.("change", applyItem);
      registrationDate?.removeEventListener?.("change", applyRegistrationDate);
      estimatedValue?.removeEventListener?.("input", applyEstimatedValue);
    },
  });
}

export function renderDynamicForm(root, options = {}) {
  if (!root) throw new TypeError("O formulario requer um elemento raiz.");
  const descriptors = formDescriptors(options.columns || [], options.entity);
  root.innerHTML = formMarkup({ ...options, columns: descriptors });
  let disposed = false;
  const form = root.querySelector("[data-dynamic-form]");
  const save = root.querySelector("[data-form-save]");
  const cancel = root.querySelector("[data-form-cancel]");
  const clear = root.querySelector("[data-form-clear]");
  const reloadConflict = root.querySelector("[data-form-reload-conflict]");
  const supplierPhone = root.querySelector("[data-supplier-phone]");
  supplierPhone?.addEventListener("input", maskSupplierPhone);
  const choiceBindings = bindChoiceSelectors(form, descriptors, options);
  const relationshipBindings = bindRelationshipSelectors(form, descriptors, options);
  const attachmentBindings = bindFormAttachments(root, options.attachments);
  const provisaoPaymentStageBinding = bindProvisaoPaymentStage(form, options, choiceBindings);
  const recurringExpenseBinding = bindRecurringExpenseRules(form, options);
  const imobilizadoDefaultsBinding = bindImobilizadoPowerAppsDefaults(form, options, choiceBindings);
  const editBaseline = options.editBaseline ?? options.values ?? {};
  const baselinePhone = supplierPhoneValue(supplierNationalNumber(editBaseline[SUPPLIER_PHONE_FIELD]));
  const reviewBaseline = supplierPhone ? { ...editBaseline, [SUPPLIER_PHONE_FIELD]: baselinePhone } : editBaseline;
  // Review the persisted baseline, including retries, against the same normalized
  // values used by submission. Search text has no semantic value until selected.
  const editColumns = descriptors.map(column => (options.entity?.messageFields || []).includes(column.name)
    ? { ...column, isMessage: true } : column);
  const editHighlights = options.mode === "edit" ? bindEditHighlights({
    form,
    columns: editColumns,
    baseline: reviewBaseline,
    readFields() {
      const raw = readValues(form, descriptors, { ...choiceBindings.values(), ...relationshipBindings.values() });
      if (supplierPhone && Object.hasOwn(raw, SUPPLIER_PHONE_FIELD)) {
        raw[SUPPLIER_PHONE_FIELD] = supplierPhoneValue(phoneDigits(raw[SUPPLIER_PHONE_FIELD]));
      }
      const validation = validateFormValues(raw, descriptors, options.entity, { mode: "edit" });
      const fields = { ...validation.fields,
        ...choiceBindings.fields(), ...relationshipBindings.fields() };
      const choiceErrors = choiceBindings.validate().errors;
      // Invalid plain values and explicitly cleared choices are still changes.
      // Only a proven empty selector can use the raw fallback, never query text.
      for (const column of descriptors) {
        const clearedChoice = column.control === "select" && !column.allowMultipleValues
          && raw[column.name] === "" && !Object.hasOwn(choiceErrors, column.name);
        if (validation.errors[column.name] && (clearedChoice || !["select", "lookup", "person"].includes(column.control))
          && Object.hasOwn(raw, column.name)) fields[column.name] = raw[column.name];
      }
      const invalid = { ...choiceErrors, ...relationshipBindings.validate().errors };
      for (const name of Object.keys(invalid)) {
        delete fields[name];
        delete fields[`${name}LookupId`];
      }
      return fields;
    },
    readAttachmentChanges: () => attachmentBindings.changes(),
  }) : null;
  let submitting = false;
  const onCancel = () => { if (!disposed && !submitting) options.onCancel?.(); };
  const onClear = () => { if (!disposed && !submitting) showErrors(root, {}); };
  const onReloadConflict = () => { if (!disposed && !submitting) options.onReloadConflict?.(); };
  const onSubmit = async event => {
    event.preventDefault();
    if (disposed || submitting || options.isSubmitBlocked?.() || !form?.reportValidity?.()) return;
    const relationshipValues = relationshipBindings.values();
    const rawValues = readValues(form, descriptors, { ...choiceBindings.values(), ...relationshipValues });
    const choiceProof = choiceBindings.validate();
    if (Object.keys(choiceProof.errors).length) {
      showErrors(root, choiceProof.errors);
      return;
    }
    const relationshipProof = relationshipBindings.validate();
    if (Object.keys(relationshipProof.errors).length) {
      showErrors(root, relationshipProof.errors);
      return;
    }
    const relationshipLabels = relationshipProof.labels;
    const valuesForValidation = { ...rawValues };
    if (supplierPhone && Object.hasOwn(valuesForValidation, SUPPLIER_PHONE_FIELD)) {
      const phone = supplierPhoneValue(phoneDigits(valuesForValidation[SUPPLIER_PHONE_FIELD]));
      if (options.mode === "edit" && phone === baselinePhone) delete valuesForValidation[SUPPLIER_PHONE_FIELD];
      else valuesForValidation[SUPPLIER_PHONE_FIELD] = phone;
    }
    Object.keys(relationshipValues).forEach(name => { delete valuesForValidation[name]; });
    const validation = validateFormValues(valuesForValidation, descriptors, options.entity, { mode: options.mode });
    if (Object.keys(validation.errors).length) {
      showErrors(root, validation.errors);
      return;
    }
    const fields = Object.freeze({ ...validation.fields, ...choiceBindings.fields(), ...relationshipBindings.fields() });
    showErrors(root, {});
    submitting = true;
    const controls = Array.from(form?.elements || []);
    const disabledStates = controls.map(control => control.disabled === true);
    try {
      const externalChanges = options.mode === "edit" ? options.getEditAttachmentChanges?.() : undefined;
      const effectiveChanges = externalChanges === undefined ? attachmentBindings.changes() : externalChanges;
      const attachmentChanges = Object.freeze({
        uploads: Object.freeze([...(effectiveChanges?.uploads || [])]),
        deletions: Object.freeze([...(effectiveChanges?.deletions || [])]),
      });
      if (options.mode === "edit") {
        const changes = buildEditChanges(editColumns, reviewBaseline, fields, relationshipLabels, attachmentChanges);
        if (!await confirmEditChanges({ form, changes }) || disposed || options.isSubmitBlocked?.()) return;
      }
      form?.setAttribute?.("aria-busy", "true");
      controls.forEach(control => { control.disabled = true; });
      if (save) { save.disabled = true; save.textContent = "Salvando..."; }
      const retryState = Object.freeze({
        displayValues: Object.freeze(Object.fromEntries(Object.entries(rawValues).map(([name, value]) => [
          name,
          Array.isArray(value) ? Object.freeze([...value]) : value,
        ]))),
        choiceSelections: choiceBindings.selections(),
      });
      await options.onSubmit?.(fields, rawValues, relationshipLabels, attachmentChanges, retryState);
    } finally {
      submitting = false;
      if (!disposed) {
        form?.setAttribute?.("aria-busy", "false");
        controls.forEach((control, index) => { control.disabled = disabledStates[index]; });
        if (save) { save.disabled = false; save.textContent = options.mode === 'edit' ? 'SUBMETER' : options.submitLabel || 'Salvar registro'; }
      }
    }
  };
  cancel?.addEventListener("click", onCancel);
  clear?.addEventListener("click", onClear);
  reloadConflict?.addEventListener("click", onReloadConflict);
  form?.addEventListener("submit", onSubmit);
  return Object.freeze({
    getAttachmentChanges: () => attachmentBindings.changes(),
    cleanup() {
      disposed = true;
      cancelEditReview(form);
      editHighlights?.cleanup();
      cancel?.removeEventListener("click", onCancel);
      clear?.removeEventListener("click", onClear);
      reloadConflict?.removeEventListener("click", onReloadConflict);
      supplierPhone?.removeEventListener("input", maskSupplierPhone);
      form?.removeEventListener("submit", onSubmit);
      choiceBindings.cleanup();
      relationshipBindings.cleanup();
      attachmentBindings.cleanup();
      provisaoPaymentStageBinding.cleanup();
      recurringExpenseBinding.cleanup();
      imobilizadoDefaultsBinding.cleanup();
    },
  });
}
