import POWERAPPS_FORM_FIELDS from "./powerapps-form-contracts.generated.js";
import POWERAPPS_FORM_CONTROLS, { POWERAPPS_FORM_VARIANTS } from "./powerapps-form-controls.generated.js?v=20260906-create-entry-parity-v1";
import { compilePowerAppsDefaultExpression } from "../forms/powerapps-default-expression.js";
import {
  POWERAPPS_GALLERY_UI_CONTRACTS,
  galleryUiContractsForEntity,
} from "./powerapps-gallery-ui-contract.js?v=20260906-gallery-parity-v2";

const TECHNICAL_FIELDS = Object.freeze(new Set([
  "ID",
  "CONTENTTYPE",
  "ATTACHMENTS",
  "CREATED",
  "MODIFIED",
  "AUTHOR",
  "EDITOR",
  "COMPLIANCEASSETID",
  "UIVERSIONSTRING",
  "GUID",
]));

const DEFAULT_CONTRACT = Object.freeze({
  formFields: Object.freeze([]),
  galleryColumns: Object.freeze(["*"]),
  filterFields: Object.freeze([]),
  searchFields: Object.freeze([]),
  hasForm: false,
  readOnly: true,
  multiple: false,
  dateFormat: "shortDate",
});

const CONTRACTS = Object.freeze({
  lancamentos: Object.freeze({
    galleryColumns: Object.freeze(["FILIAL", "DATA", "FORNECEDOR", "PRODUTO", "DESCRICAO", "DESCRIÇÃO", "CONCLUIDO", "CONCLUÍDO"]),
    filterFields: Object.freeze(["FILIAL", "CONCLUIDO", "CONCLUÍDO"]),
    searchFields: Object.freeze(["FILIAL", "FORNECEDOR", "PRODUTO", "DESCRICAO", "DESCRIÇÃO"]),
    multiple: true,
    dateFormat: "shortDate",
  }),
  produtos: Object.freeze({
    galleryColumns: Object.freeze(["Title", "field_1", "SATUS", "TIPO", "GERADESEMBOLSO", "TIPODESPESA"]),
  }),
  compras: Object.freeze({ ...DEFAULT_CONTRACT, multiple: true }),
  imobilizados: Object.freeze({ ...DEFAULT_CONTRACT, multiple: true }),
  "linhas-de-contrato": Object.freeze({ ...DEFAULT_CONTRACT, multiple: true }),
  "linhas-de-medicao": Object.freeze({ ...DEFAULT_CONTRACT, multiple: true }),
});

const GALLERY_FIELD_ALIASES = Object.freeze({
  lancamentos: Object.freeze({
    FILIAL: Object.freeze(["FILIAL", "Title"]),
  }),
});

const FALLBACK_FORM_MODES = Object.freeze({
  "descricoes-de-presenca": Object.freeze(["create"]),
  "homologacoes-de-fornecedor": Object.freeze(["create"]),
  "novas-cotacoes": Object.freeze(["create"]),
  orcamentos: Object.freeze(["create"]),
  investimentos: Object.freeze(["create"]),
  "instituicoes-emissoras": Object.freeze(["create"]),
  "tipos-de-investimento": Object.freeze(["create"]),
  rentabilidade: Object.freeze(["create"]),
  tributacoes: Object.freeze(["create"]),
});

const GALLERY_DEFAULT_SORTS = Object.freeze({
  "notas-pendentes": Object.freeze({ field: "ID", direction: "desc" }),
});

const GALLERY_DEFAULT_FILTERS = Object.freeze({
  "provisoes-de-pagamento": Object.freeze({
    STATUS: Object.freeze(["PAGAMENTO PREVISTO", "PAGAMENTO SEM DATA PREVISTA"]),
  }),
  "despesas-recorrentes": Object.freeze({ STATUS: "ATIVO" }),
  "cadastro-de-grupos": Object.freeze({ STATUS: "ATIVO" }),
  familias: Object.freeze({ STATUS: "ATIVO" }),
  "cadastro-de-subfamilias": Object.freeze({ STATUS: "ATIVO" }),
  produtos: Object.freeze({ STATUS: "ATIVO" }),
  "unidades-de-medida": Object.freeze({ STATUS: "ATIVO" }),
  "tipos-de-material": Object.freeze({ STATUS: "ATIVO" }),
  filiais: Object.freeze({ STATUS: "ATIVO" }),
});

const GALLERY_SEARCH_OVERRIDES = Object.freeze({
  "provisoes-de-pagamento": Object.freeze([
    Object.freeze({ kind: "contains", field: "DESCRICAO" }),
  ]),
});

const FALLBACK_FORM_VARIANT_IDS = Object.freeze({
  create: Object.freeze({
    "descricoes-de-presenca": "G17- HISTÓRICODEMONSTRATIVOPRESENCA.pa.yaml#Form20_2",
    "novas-cotacoes": "Screen12.pa.yaml#Form36",
    orcamentos: "Screen12_1.pa.yaml#Form36_2",
    investimentos: "Screen15.pa.yaml#Form45",
    "instituicoes-emissoras": "Screen16.pa.yaml#Form54",
    "tipos-de-investimento": "Screen16_1.pa.yaml#Form55",
    rentabilidade: "Screen16_2.pa.yaml#Form53",
    tributacoes: "Screen16_3.pa.yaml#Form53_1",
  }),
});

// Cada comando do portal representa uma operação do Power Apps. Quando o
// inventário contém referências históricas ao mesmo cadastro, esta tabela fixa
// o formulário operacional que deve abrir diretamente.
const PRIMARY_FORM_VARIANT_IDS = Object.freeze({
  create: Object.freeze({
    lancamentos: "F4 - CADASTRO LANCAMENTOS COMPRA.pa.yaml#FORMULÁRIO LANÇAMENTO",
    "provisoes-de-pagamento": "F3- CADASTRO PGTO PREV.pa.yaml#Form9",
    "despesas-recorrentes": "F21- CADASTRO DESPESA RECORRENTE.pa.yaml#Form1_36",
    "cadastro-de-grupos": "F12- CADASTRO GRUPO.pa.yaml#Form1",
    familias: "F42- CADASTRO FAMÍLIA.pa.yaml#Form1_1",
    "cadastro-de-subfamilias": "F43- CADASTRO SUBFAMÍLIA.pa.yaml#Form1_2",
    "unidades-de-medida": "F39- CADASTRO UNIDADEMEDIDA.pa.yaml#Form1_4",
    filiais: "F11- CADASTRO FILIAL.pa.yaml#Form3",
    imoveis: "F26- CADASTRO IMÓVEL.pa.yaml#Form1_30",
    cidades: "F40- CADASTRO CIDADE.pa.yaml#Form4",
    "tipos-de-material": "F38- CADASTRO TIPO MATERIAL.pa.yaml#Form1_3",
    imobilizados: "F18- CADASTRO LANÇAMENTO IMOBILIZADO.pa.yaml#Form1_38",
    fornecedores: "F10- CADASTRO FORNECEDOR.pa.yaml#Form2",
    "grupos-de-imobilizados": "F19- CADASTROGRUPOIMOBILIZADO.pa.yaml#Form1_37",
    "cadastro-de-imobilizados": "F20- CADASTRO PRODUTO IMOBILIZADO.pa.yaml#Form1_40",
    contas: "I10- GERAL SUPRIMENTOS.pa.yaml#Form52_1",
    produtos: "F37- CADASTRO PRODUTO.pa.yaml#Form1_5",
    "notas-pendentes": "F12- CADASTRO GRUPO_1.pa.yaml#Form42_7",
    "tipos-de-marco": "I7- GERAL COMERCIAL.pa.yaml#Form44",
    "demonstrativos-de-etapa": "F2- CADASTRODEMONSTRATIVOETAPA.pa.yaml#CADASTROASSOCIAÇÃO_6",
    "descricoes-de-medicao": "F33- CADASTRO HTML MEDIÇÃO UNITÁRIA.pa.yaml#Form18",
    "diarios-de-obras": "F41- CADASTRO DIÁRIO DE OBRAS.pa.yaml#Form4_1",
    "apontamentos-de-funcionarios": "F17- CADASTRO INCONSISTÊNCIAS.pa.yaml#Form1_45",
    "atividades-executadas": "F31- CADASTRO ATIVIDADE FUNCIONÁRIOS.pa.yaml#Form1_18",
    "documentos-operacionais": "F29- CADASTRO DOCUMENTOS_2.pa.yaml#Form42",
    inquilinos: "Screen1.pa.yaml#Form2_4",
    "grupos-de-imoveis": "Screen1.pa.yaml#Form3_6",
    "cadastro-de-imoveis-locacao": "Screen1.pa.yaml#Form3_10",
    "fornecedores-de-locacao": "Screen1.pa.yaml#Form51",
    "produtos-de-locacao": "Screen1.pa.yaml#Form50_1",
    "responsaveis-por-pagamento": "PREVISTO LOCAÇÕES E IARA.pa.yaml#Form48",
    "tipos-de-documento": "F28- CADASTROTIPODOCUMENTO.pa.yaml#Form1_28",
    "grupos-de-documentos-por-filial": "I8- GERAL AUDITORIA.pa.yaml#Form26",
  }),
  edit: Object.freeze({
    lancamentos: "E1- EDITAR LANÇAMENTO COMPRA.pa.yaml#EDITARLANCAMENTO",
    "notas-pendentes": "Screen10.pa.yaml#Form43",
    "provisoes-de-pagamento": "G28- HISTÓRICO PAG PREVISTO.pa.yaml#Form11",
    "despesas-recorrentes": "G19- HISTÓRICOLOCACOES.pa.yaml#Form1_39",
    "cadastro-de-grupos": "G10- HISTÓRICO GRUPO.pa.yaml#EDITARGRUPO_11",
    familias: "G8- HISTÓRICO FAMÍLIA.pa.yaml#EDITARFAMÍLIA_1",
    "cadastro-de-subfamilias": "G35- HISTÓRICO SUBFAMÍLIA.pa.yaml#EDITARSUBFAMÍLIA_1",
    produtos: "G38- HISTÓRICO PRODUTO.pa.yaml#EDITARGRUPO_12",
    "unidades-de-medida": "G41- HISTÓRICO UNIDADE MEDIDA.pa.yaml#Form23",
    contas: "GALERIACONTA.pa.yaml#Form52_2",
    filiais: "E4- EDITAR FILIAL.pa.yaml#EDITARFORNECEDOR_1",
    cidades: "G36- HISTÓRICO CIDADE.pa.yaml#Form32",
    "tipos-de-material": "G2- HISTÓRICO TIPO MATERIAL.pa.yaml#Form13",
    "grupos-de-imobilizados": "G13- HISTÓRICOGRUPOIMOBILIZADO.pa.yaml#Form15_1",
    "cadastro-de-imobilizados": "G14- HISTÓRICOIMOBILIZADO.pa.yaml#Form15",
    imobilizados: "G22- HISTÓRICOLANCAMENTOIMOBILIZADO.pa.yaml#Form16",
    fornecedores: "E2- EDITAR FORNECEDOR.pa.yaml#EDITARFORNECEDOR",
    "tarefas-delegadas": "G9- HISTÓRICO DELEGACAO.pa.yaml#FORM.TAREFA_4",
    "lancamentos-de-tarefas": "E11- EDITAR TAREFA.pa.yaml#FORM.TAREFA_1",
    receitas: "G44- HISTÓRICO LANÇAMENTOS COMERCIAL.pa.yaml#Form33_1",
    empreiteiros: "E12- EDITAR CONTRATO EMPREITEIRO.pa.yaml#Form1_8",
    "lancamentos-de-obras": "G17- HISTÓRICODEMONSTRATIVOPRESENCA.pa.yaml#EDITARGRUPO_16",
    imoveis: "G15- HISTÓRICO IMÓVEIS.pa.yaml#EDITARGRUPO_14",
    "cadastros-de-aluguel": "Screen9.pa.yaml#Form1_9",
    "homologacoes-de-locacao": "Screen4_1.pa.yaml#Form39_2",
    "grupos-de-documentos-por-filial": "G45- HISTÓRICO GRUPO.pa.yaml#Form32_1",
  }),
});

// Algumas telas publicadas contêm Galleries auxiliares ligadas à mesma lista.
// O portal deve abrir a Gallery operacional indicada pelo fluxo principal.
const PRIMARY_GALLERY_VARIANT_IDS = Object.freeze({
  lancamentos: "G1- HISTÓRICO LANÇAMENTOS.pa.yaml::G1- HISTÓRICO LANÇAMENTOS::Gallery1",
  "notas-pendentes": "Screen10.pa.yaml::Screen10::Gallery6",
  "provisoes-de-pagamento": "G28- HISTÓRICO PAG PREVISTO.pa.yaml::G28- HISTÓRICO PAG PREVISTO::Gallery2_19",
  "despesas-recorrentes": "G19- HISTÓRICOLOCACOES.pa.yaml::G19- HISTÓRICOLOCACOES::Gallery2_28",
  "cadastro-de-grupos": "G10- HISTÓRICO GRUPO.pa.yaml::G10- HISTÓRICO GRUPO::Gallery2_1",
  familias: "G8- HISTÓRICO FAMÍLIA.pa.yaml::G8- HISTÓRICO FAMÍLIA::Gallery2",
  "cadastro-de-subfamilias": "G35- HISTÓRICO SUBFAMÍLIA.pa.yaml::G35- HISTÓRICO SUBFAMÍLIA::Gallery2_2",
  produtos: "G38- HISTÓRICO PRODUTO.pa.yaml::G38- HISTÓRICO PRODUTO::Gallery2_3",
  "unidades-de-medida": "G41- HISTÓRICO UNIDADE MEDIDA.pa.yaml::G41- HISTÓRICO UNIDADE MEDIDA::Gallery2_4",
  contas: "GALERIACONTA.pa.yaml::GALERIACONTA::Gallery8",
  fornecedores: "G42- HISTÓRICO FORNECEDOR.pa.yaml::G42- HISTÓRICO FORNECEDOR::Gallery2_5",
  filiais: "G40- HISTÓRICO FILIAIS.pa.yaml::G40- HISTÓRICO FILIAIS::Gallery2_7",
  imoveis: "G15- HISTÓRICO IMÓVEIS.pa.yaml::G15- HISTÓRICO IMÓVEIS::Gallery2_18",
  cidades: "G36- HISTÓRICO CIDADE.pa.yaml::G36- HISTÓRICO CIDADE::Gallery2_6",
  "tipos-de-material": "G2- HISTÓRICO TIPO MATERIAL.pa.yaml::G2- HISTÓRICO TIPO MATERIAL::Gallery1_3",
  "grupos-de-imobilizados": "G13- HISTÓRICOGRUPOIMOBILIZADO.pa.yaml::G13- HISTÓRICOGRUPOIMOBILIZADO::Gallery2_29",
  "cadastro-de-imobilizados": "G14- HISTÓRICOIMOBILIZADO.pa.yaml::G14- HISTÓRICOIMOBILIZADO::Gallery2_30",
  imobilizados: "G22- HISTÓRICOLANCAMENTOIMOBILIZADO.pa.yaml::G22- HISTÓRICOLANCAMENTOIMOBILIZADO::Gallery2_27",
});

function canonicalFieldName(value) {
  return String(value || "")
    .replace(/_x([0-9a-f]{4})_/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^_+|_+$/g, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toLocaleUpperCase("pt-BR");
}

export function isTechnicalPowerAppsField(name) {
  return TECHNICAL_FIELDS.has(canonicalFieldName(name));
}

function freezeContract(contract = {}) {
  return Object.freeze({
    formFields: Object.freeze([...(contract.formFields ?? DEFAULT_CONTRACT.formFields)]),
    galleryColumns: Object.freeze([...(contract.galleryColumns || DEFAULT_CONTRACT.galleryColumns)]),
    filterFields: Object.freeze([...(contract.filterFields || [])]),
    searchFields: Object.freeze([...(contract.searchFields || [])]),
    hasForm: contract.hasForm === true,
    readOnly: contract.readOnly !== false,
    multiple: contract.multiple === true,
    dateFormat: contract.dateFormat === "shortDate" ? "shortDate" : DEFAULT_CONTRACT.dateFormat,
    mode: contract.mode === "edit" ? "edit" : "create",
    formVariant: contract.formVariant || null,
    formVariants: Object.freeze([...(contract.formVariants || [])]),
    formVariantConflict: contract.formVariantConflict === true,
    requiresVariantSelection: contract.requiresVariantSelection === true,
    galleryVariant: contract.galleryVariant || null,
    galleryVariants: Object.freeze([...(contract.galleryVariants || [])]),
    galleryVariantConflict: contract.galleryVariantConflict === true,
    requiresGallerySelection: contract.requiresGallerySelection === true,
  });
}

function variantsForMode(entityId, mode) {
  const variants = POWERAPPS_FORM_VARIANTS[entityId] || [];
  return variants.filter(variant => (
    (variant.modes || [variant.mode]).includes(mode)
    && variant.submitEvidence?.entityId === entityId
    && variant.submitEvidence?.actions?.includes(mode)
  ));
}

function selectedVariant(entityId, mode, formVariantId) {
  const candidates = variantsForMode(entityId, mode);
  if (!candidates.length) return { candidates, selected: null, conflict: false };
  const requested = candidates.find(variant => variant.id === formVariantId);
  if (requested) return { candidates, selected: requested, conflict: false };
  const primaryVariantId = PRIMARY_FORM_VARIANT_IDS[mode]?.[entityId];
  const primary = candidates.find(variant => variant.id === primaryVariantId);
  if (primary) return { candidates, selected: primary, conflict: false };
  const conflict = candidates.length > 1;
  return {
    candidates,
    selected: conflict ? null : candidates[0],
    conflict,
  };
}

export function powerAppsFormVariantLabel(variant = {}) {
  const artifact = String(variant.fileName || variant.submitEvidence?.artifact || "")
    .replace(/\.pa\.yaml$/i, "")
    .trim();
  const formName = String(variant.formName || variant.submitEvidence?.formName || "").trim();
  return [artifact, formName].filter(Boolean).join(" · ");
}

function galleryVariantId(contract = {}) {
  const identity = contract.identity || {};
  return [identity.fileName, identity.screenName, identity.galleryName]
    .map(value => String(value || "").trim())
    .join("::");
}

function readablePowerAppsName(value) {
  return String(value || "")
    .replace(/\.pa\.yaml$/iu, "")
    .replace(/^[A-Z]+\d+(?:_\d+)?\s*-\s*/iu, "")
    .replace(/[_-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .replace(/(^|\s)(\p{L})/gu, (_match, prefix, letter) => `${prefix}${letter.toLocaleUpperCase("pt-BR")}`);
}

export function powerAppsGalleryVariantLabel(variant = {}) {
  const identity = variant.identity || variant.contract?.identity || {};
  const screen = readablePowerAppsName(identity.screenName || identity.fileName);
  const gallery = String(identity.galleryName || "").trim();
  return screen || gallery || "Galeria do Power Apps";
}

function galleryVariantsForEntity(entityId, catalog) {
  const contracts = galleryUiContractsForEntity(entityId, catalog)
    .filter(contract => contract?.status === "resolved" && contract.visibleFields?.status === "resolved");
  const labels = contracts.map(powerAppsGalleryVariantLabel);
  const labelCounts = new Map(labels.map(label => [label, labels.filter(candidate => candidate === label).length]));
  return contracts.map((contract, index) => {
    const baseLabel = labels[index];
    const galleryName = String(contract.identity?.galleryName || "").trim();
    return Object.freeze({
      ...contract,
      id: galleryVariantId(contract),
      label: labelCounts.get(baseLabel) > 1 && galleryName ? `${baseLabel} · ${galleryName}` : baseLabel,
    });
  });
}

function selectedGalleryVariant(entityId, galleryVariantIdValue, catalog) {
  const candidates = galleryVariantsForEntity(entityId, catalog);
  const requested = candidates.find(variant => variant.id === galleryVariantIdValue);
  if (requested) return { candidates, selected: requested, conflict: false };
  const primaryVariantId = PRIMARY_GALLERY_VARIANT_IDS[entityId];
  const primary = candidates.find(variant => variant.id === primaryVariantId);
  if (primary) return { candidates, selected: primary, conflict: false };
  const conflict = candidates.length > 1;
  return {
    candidates,
    selected: candidates.length === 1 ? candidates[0] : null,
    conflict,
  };
}

export function getPowerAppsUiContract(entityId, options = {}) {
  const id = String(entityId || "");
  const mode = options.mode === "edit" ? "edit" : "create";
  let variant = selectedVariant(id, mode, String(options.formVariantId || ""));
  if (!variant.selected && (FALLBACK_FORM_MODES[id] || []).includes(mode)) {
    const fallbackVariantId = FALLBACK_FORM_VARIANT_IDS[mode]?.[id];
    const fallbackVariant = (POWERAPPS_FORM_VARIANTS[id] || []).find(candidate => candidate.id === fallbackVariantId);
    if (fallbackVariant) variant = { ...variant, selected: fallbackVariant, conflict: false };
  }
  if (id === "tarefas-recorrentes" && mode === "create" && !variant.selected) {
    const form14 = (POWERAPPS_FORM_VARIANTS[id] || []).find(candidate => candidate.formName === "Form14");
    if (form14) variant = { ...variant, selected: form14, conflict: false };
  }
  const galleryVariant = selectedGalleryVariant(
    id,
    String(options.galleryVariantId || ""),
    options.galleryCatalog || POWERAPPS_GALLERY_UI_CONTRACTS,
  );
  const fallbackAllowed = (FALLBACK_FORM_MODES[id] || []).includes(mode);
  const generatedFields = variant.selected
    ? variant.selected.formFields
    : fallbackAllowed
      ? [
        ...(POWERAPPS_FORM_FIELDS[id] || []),
        ...Object.keys(POWERAPPS_FORM_CONTROLS[id] || {}),
      ]
    : variant.candidates.length
      ? []
      : POWERAPPS_FORM_VARIANTS[id]?.length
        ? []
        : (FALLBACK_FORM_MODES[id] || ["create", "edit"]).includes(mode) ? [
          ...(POWERAPPS_FORM_FIELDS[id] || []),
          ...Object.keys(POWERAPPS_FORM_CONTROLS[id] || {}),
        ] : [];
  const supplierEditor = variant.selected?.id === PRIMARY_FORM_VARIANT_IDS.edit.fornecedores;
  const orderedFields = supplierEditor
    ? [...generatedFields.filter(fieldName => canonicalFieldName(fieldName) !== "EMAIL"), "EMAIL"]
    : generatedFields;
  const formFields = [...new Set(orderedFields)].filter(fieldName => (
    String(fieldName) === "{Attachments}" ? !variant.selected : !isTechnicalPowerAppsField(fieldName)
  ));
  const hasForm = variant.candidates.length > 0 || formFields.length > 0;
  const requiresVariantSelection = variant.conflict && !variant.selected;
  const usesGeneratedFallback = variant.candidates.length === 0 && formFields.length > 0;
  return freezeContract({
    ...DEFAULT_CONTRACT,
    ...(CONTRACTS[id] || {}),
    formFields: hasForm ? formFields : DEFAULT_CONTRACT.formFields,
    hasForm,
    readOnly: !hasForm || (!variant.selected && !usesGeneratedFallback),
    mode,
    formVariant: variant.selected,
    formVariants: variant.candidates,
    formVariantConflict: variant.conflict,
    requiresVariantSelection,
    galleryVariant: galleryVariant.selected,
    galleryVariants: galleryVariant.candidates,
    galleryVariantConflict: galleryVariant.conflict,
    requiresGallerySelection: galleryVariant.conflict && !galleryVariant.selected,
  });
}

function availableColumns(columns = []) {
  return (columns || []).filter(column => !column.hidden && !isTechnicalPowerAppsField(column.name));
}

function declarationAliases(entityId, declaration) {
  const aliases = GALLERY_FIELD_ALIASES[entityId]?.[canonicalFieldName(declaration)];
  return aliases || [declaration];
}

function selectColumns(columns, declarations, predicate = () => true, entityId = "") {
  const candidates = availableColumns(columns).filter(predicate);
  if ((declarations || []).includes("*")) return candidates;
  const byCanonicalName = new Map(candidates.map(column => [canonicalFieldName(column.name), column]));
  const selected = [];
  const seen = new Set();
  for (const declaration of declarations || []) {
    const column = declarationAliases(entityId, declaration)
      .map(alias => byCanonicalName.get(canonicalFieldName(alias)))
      .find(Boolean);
    if (column && !seen.has(column.name)) {
      selected.push(column);
      seen.add(column.name);
    }
  }
  return selected;
}

function selectFieldNames(columns, declarations, entityId) {
  return [...new Set((declarations || [])
    .map(declaration => galleryFieldName(columns, declaration, entityId))
    .filter(Boolean))];
}

function galleryColumnForDeclaration(columns, declaration, entityId) {
  const aliases = declarationAliases(entityId, declaration).map(canonicalFieldName);
  for (const alias of aliases) {
    const matches = (columns || []).filter(column => (
      column.hidden !== true
      && [column.name, column.label, column.displayName]
        .map(canonicalFieldName)
        .includes(alias)
    ));
    if (matches.length === 1) return matches[0];
  }
  return null;
}

function selectGalleryColumns(columns, declarations, entityId) {
  const selected = [];
  const seen = new Set();
  for (const declaration of declarations || []) {
    const column = galleryColumnForDeclaration(columns, declaration, entityId);
    if (column && !seen.has(column.name)) {
      selected.push(column);
      seen.add(column.name);
    }
  }
  return selected;
}

function galleryFieldName(columns, declaration, entityId) {
  return galleryColumnForDeclaration(columns, declaration, entityId)?.name || "";
}

function fallbackGalleryDeclarations(declared, entity) {
  return declared.galleryColumns.includes("*")
    ? POWERAPPS_FORM_FIELDS[String(entity.id || "")] || [...(entity.searchFields || ["Title"]), ...(entity.statusFields || [])]
    : declared.galleryColumns;
}

function safeGalleryFilters(galleryVariant, columns, entityId, fallbackFilters) {
  if (galleryVariant && !["resolved", "partial"].includes(galleryVariant?.filter?.status)) {
    return { fields: [], fixed: {}, definitions: [] };
  }
  if (!["resolved", "partial"].includes(galleryVariant?.filter?.status)) {
    return {
      fields: fallbackFilters,
      fixed: {},
      definitions: fallbackFilters.map(field => ({ kind: "equals", field })),
    };
  }
  const fields = [];
  const fixed = {};
  const definitions = [];
  const rangeFields = new Set();
  for (const clause of galleryVariant.filter.values || []) {
    const field = galleryFieldName(columns, clause.field, entityId);
    const column = columns.find(candidate => candidate.name === field);
    if (!field || !column) continue;
    if (clause.kind === "optional-equals") {
      fields.push(field);
      definitions.push({ kind: "equals", field });
    } else if (clause.kind === "optional-fixed") {
      definitions.push({ kind: "fixed-toggle", field, value: clause.value });
    } else if (clause.kind === "optional-in") {
      fields.push(field);
      definitions.push({ kind: "multiple", field });
    } else if (
      clause.kind === "optional-range"
      && ["date", "datetime-local"].includes(column.control)
      && ["gte", "lte"].includes(clause.operator)
    ) {
      rangeFields.add(field);
    } else if (
      clause.kind === "fixed-equals"
      && column.indexed === true
      && ["text", "select", "number", "currency"].includes(column.control)
    ) {
      fixed[field] = clause.value;
      definitions.push({ kind: "fixed-equals", field, value: clause.value });
    }
  }
  for (const field of rangeFields) definitions.push({ kind: "date-range", field });
  const uniqueDefinitions = [...new Map(definitions.map(definition => [
    `${definition.kind}:${definition.field}`,
    definition,
  ])).values()];
  return { fields: [...new Set(fields)], fixed, definitions: uniqueDefinitions };
}

function safeGallerySearch(galleryVariant, columns, entityId, fallbackSearch) {
  if (!["resolved", "partial"].includes(galleryVariant?.search?.status)) {
    return {
      fields: fallbackSearch,
      definitions: fallbackSearch.map(field => ({ kind: "starts-with", field })),
    };
  }
  const fields = [];
  const definitions = [];
  for (const clause of galleryVariant.search.values || []) {
    const field = galleryFieldName(columns, clause.field, entityId);
    const column = columns.find(candidate => candidate.name === field);
    if (!field || column?.indexed !== true || column.control !== "text" || !["starts-with", "contains"].includes(clause.kind)) continue;
    fields.push(field);
    definitions.push({ kind: clause.kind, field });
  }
  const uniqueDefinitions = [...new Map(definitions.map(definition => [
    `${definition.kind}:${definition.field}`,
    definition,
  ])).values()];
  return fields.length
    ? { fields: [...new Set(fields)], definitions: uniqueDefinitions }
    : {
      fields: fallbackSearch,
      definitions: fallbackSearch.map(field => ({ kind: "starts-with", field })),
    };
}

function overriddenGallerySearch(entityId, columns) {
  const declarations = GALLERY_SEARCH_OVERRIDES[entityId];
  if (!declarations) return null;
  const definitions = declarations
    .map(declaration => ({
      kind: declaration.kind,
      field: galleryFieldName(columns, declaration.field, entityId),
    }))
    .filter(definition => definition.field);
  if (!definitions.length) return null;
  return {
    fields: [...new Set(definitions.map(definition => definition.field))],
    definitions,
  };
}

function safeGallerySort(galleryVariant, columns, entityId) {
  if (galleryVariant?.sort?.status !== "resolved") return null;
  const field = galleryFieldName(columns, galleryVariant.sort.field, entityId);
  if (canonicalFieldName(galleryVariant.sort.field) === "ID") {
    return Object.freeze({
      field: "ID",
      direction: galleryVariant.sort.direction === "descending" ? "desc" : "asc",
    });
  }
  const column = columns.find(candidate => candidate.name === field);
  const compatible = ["text", "select", "number", "currency", "date", "datetime-local", "toggle"].includes(column?.control);
  if (!field || column?.indexed !== true || !compatible) return null;
  return Object.freeze({
    field,
    direction: galleryVariant.sort.direction === "descending" ? "desc" : "asc",
  });
}

function ambiguousPowerAppsFormControl(column, variants) {
  const fieldVariants = variants
    .filter(variant => variant.fields?.[column.name])
    .map(variant => Object.freeze({
      id: variant.id,
      mode: variant.mode,
      fileName: variant.fileName,
      formName: variant.formName,
      field: variant.fields[column.name],
    }));
  if (!fieldVariants.length) return column;
  const powerApps = Object.freeze({
    closed: true,
    failClosed: true,
    preserveCurrentValue: true,
    searchable: false,
    choices: Object.freeze([]),
    optionSources: Object.freeze([]),
    ambiguous: true,
    formVariants: Object.freeze(fieldVariants),
  });
  const optionSources = powerApps.optionSources || [];
  const preservesNativeRelation = (column.control === "lookup" || column.control === "person")
    && optionSources.length > 0
    && optionSources.every(source => source.kind === "person" || source.kind === "sharepoint-choice");
  if (preservesNativeRelation) {
    return Object.freeze({
      ...column,
      relation: Object.freeze({ ...(column.relation || {}), resolvable: false }),
      searchable: false,
      powerApps,
    });
  }
  return Object.freeze({ ...column, control: "select", choices: Object.freeze([]), searchable: false, powerApps });
}

function applyPowerAppsFormControl(column, powerApps) {
  if (!powerApps) return column;
  if (powerApps.sharedControlAnchor) {
    return Object.freeze({ ...column, hidden: true, editable: false, powerApps });
  }
  const label = powerApps.displayName || column.label;
  const allowMultipleValues = powerApps.allowMultipleValues === true || column.allowMultipleValues === true;
  const defaultExpression = powerApps.defaultSelection?.kind === "computed"
    ? powerApps.defaultSelection.expression
    : powerApps.defaultSelection?.kind === "unresolved"
      ? compilePowerAppsDefaultExpression(
        powerApps.defaultSelection.formula,
        [column.name, powerApps.displayName, column.label].filter(Boolean),
      )
      : undefined;
  const literalDefault = powerApps.defaultSelection?.kind === "literal"
    ? powerApps.defaultSelection.values || []
    : [];
  const defaultValue = literalDefault.length
    ? allowMultipleValues ? literalDefault : literalDefault[0]
    : column.defaultValue;
  if (powerApps.closed !== true) {
    const powerAppsControl = powerApps.powerAppsControl;
    const control = powerAppsControl === "DatePicker"
      ? "date"
      : powerAppsControl === "CheckBox" || powerAppsControl === "Toggle"
        ? "checkbox"
        : column.control;
    return Object.freeze({
      ...column,
      label,
      allowMultipleValues,
      control,
      choices: Object.freeze([]),
      searchable: false,
      ...(defaultValue === undefined ? {} : { defaultValue }),
      ...(defaultExpression === undefined ? {} : { defaultExpression }),
    });
  }
  const optionSources = powerApps.optionSources || [];
  const hasRemoteOptions = optionSources.some(source => (
    source.kind === "related" || source.kind === "filtered-list" || source.kind === "dependent"
  ));
  const searchable = (powerApps.searchable === true || hasRemoteOptions)
    && optionSources.some(source => source.kind !== "unresolved");
  const preservesNativeRelation = (column.control === "lookup" || column.control === "person")
    && optionSources.length > 0
    && optionSources.every(source => source.kind === "person" || source.kind === "sharepoint-choice");
  if (preservesNativeRelation) {
    return Object.freeze({
      ...column,
      label,
      allowMultipleValues,
      ...(defaultValue === undefined ? {} : { defaultValue }),
      ...(defaultExpression === undefined ? {} : { defaultExpression }),
      searchable,
      powerApps,
    });
  }
  const literalChoices = powerApps.choices || [];
  const choices = literalChoices.length
    ? literalChoices
    : column.control === "select"
      ? column.choices
      : Object.freeze([]);
  return Object.freeze({
    ...column,
    label,
    allowMultipleValues,
    ...(defaultValue === undefined ? {} : { defaultValue }),
    ...(defaultExpression === undefined ? {} : { defaultExpression }),
    control: "select",
    choices,
    searchable,
    powerApps,
  });
}

export function resolvePowerAppsUiContract(entity = {}, columns = [], options = {}) {
  const declared = getPowerAppsUiContract(entity.id, options);
  const variantFields = declared.formVariant?.fields || {};
  const supplierEditor = declared.formVariant?.id === PRIMARY_FORM_VARIANT_IDS.edit.fornecedores;
  const contractColumns = (columns || []).map(column => {
    const resolved = declared.formVariant
      ? applyPowerAppsFormControl(column, variantFields[column.name])
      : declared.formVariantConflict
        ? ambiguousPowerAppsFormControl(column, declared.formVariants)
        : column;
    if (supplierEditor && canonicalFieldName(column.name) === "EMAIL" && resolved.control === "text") {
      return Object.freeze({ ...resolved, label: "E-mail", control: "email", uppercase: false });
    }
    return resolved;
  });
  const fallbackSearch = declared.searchFields.length ? declared.searchFields : (entity.searchFields || ["Title"]);
  const fallbackFilters = declared.filterFields.length
    ? declared.filterFields
    : [...(entity.filterFields || []), ...(entity.statusFields || []), ...availableColumns(columns).filter(column => column.control === "select").map(column => column.name)];
  const entityId = String(entity.id || "");
  const fallbackDeclarations = fallbackGalleryDeclarations(declared, entity);
  const fallbackGalleryColumns = selectColumns(columns, fallbackDeclarations, () => true, entityId).slice(0, 8);
  const contractedGalleryColumns = declared.galleryVariant
    ? selectGalleryColumns(columns, declared.galleryVariant.visibleFields.values, entityId)
    : [];
  const galleryColumns = contractedGalleryColumns.length ? contractedGalleryColumns : fallbackGalleryColumns;
  const fallbackFilterFields = selectFieldNames(columns, fallbackFilters, entityId);
  const fallbackSearchFields = selectFieldNames(columns, fallbackSearch, entityId);
  const galleryFilters = safeGalleryFilters(declared.galleryVariant, columns, entityId, fallbackFilterFields);
  const gallerySearchOverride = overriddenGallerySearch(entityId, columns);
  const gallerySearch = gallerySearchOverride
    || safeGallerySearch(declared.galleryVariant, columns, entityId, fallbackSearchFields);
  const galleryDefaultFilters = Object.fromEntries(Object.entries(GALLERY_DEFAULT_FILTERS[entityId] || {})
    .map(([field, value]) => [
      galleryFieldName(columns, field, entityId),
      Array.isArray(value) ? JSON.stringify(value) : value,
    ])
    .filter(([field]) => Boolean(field)));
  const gallerySort = safeGallerySort(declared.galleryVariant, columns, entityId)
    || GALLERY_DEFAULT_SORTS[entityId]
    || null;
  // Orders edit their own date. Keep the historical payment/audit column out
  // of this editor rather than copying one date into the other stored field.
  const formFields = entityId === "notas-pendentes" && declared.mode === "edit"
    ? [...new Set(declared.formFields.map(field => field === "DATAPGTOEFETUADO" ? "DATAPEDIDO" : field))]
    : declared.formFields;
  const formColumns = selectColumns(contractColumns, formFields, column => column.editable === true);
  const signatureFields = (POWERAPPS_FORM_FIELDS[entityId] || [])
    .filter(field => canonicalFieldName(field) === "ASSINATURA");
  return Object.freeze({
    entityId,
    hasForm: declared.hasForm,
    readOnly: declared.readOnly,
    formColumns: Object.freeze(formColumns),
    signatureFields: Object.freeze(signatureFields),
    galleryColumns: Object.freeze(galleryColumns),
    filterFields: Object.freeze(galleryFilters.fields),
    searchFields: Object.freeze(gallerySearch.fields),
    gallerySearch: Object.freeze(gallerySearch.definitions.map(definition => Object.freeze({ ...definition }))),
    galleryFixedFilters: Object.freeze({ ...galleryFilters.fixed }),
    galleryDefaultFilters: Object.freeze(galleryDefaultFilters),
    galleryFilters: Object.freeze(galleryFilters.definitions.map(definition => Object.freeze({ ...definition }))),
    galleryFiltersProven: Boolean(declared.galleryVariant && ["resolved", "partial"].includes(declared.galleryVariant.filter?.status)),
    gallerySearchProven: Boolean(
      gallerySearchOverride
      || (declared.galleryVariant
      && ["resolved", "partial"].includes(declared.galleryVariant.search?.status)
      && declared.galleryVariant.search?.values?.length),
    ),
    gallerySort,
    multiple: declared.multiple,
    dateFormat: declared.dateFormat,
    mode: declared.mode,
    formVariant: declared.formVariant,
    formVariants: declared.formVariants,
    formVariantConflict: declared.formVariantConflict,
    requiresVariantSelection: declared.requiresVariantSelection,
    galleryVariant: declared.galleryVariant,
    galleryVariants: declared.galleryVariants,
    galleryVariantConflict: declared.galleryVariantConflict,
    requiresGallerySelection: declared.requiresGallerySelection,
  });
}

export default CONTRACTS;
