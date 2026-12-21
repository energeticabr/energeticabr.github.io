import { createLaunchClusterData, createOrdersGalleryData, normalizeGalleryItem, loadDescriptionGroupWithProgress } from "./orders-gallery-data.js";
import { SHAREPOINT_SITES } from "../../../../portal/config.js";
import { createGraphClient } from "../../../../portal/data/graph-client.js";
import { createSharePointRepository } from "../../../../portal/data/sharepoint-repository.js";
import { createSharePointAttachmentTransport } from "../../../../portal/data/attachments.js";
import { createRegistrationGalleryFilterData } from "./registration-gallery-filter-data.js";
import { FINANCIAL_GALLERY_MODELS } from './financial-gallery-models.js';
import { TAX_GUIDES_GALLERY_MODEL } from './tax-guides-gallery-model.js';
import { ddaPaidManually } from './dda-payment-confirmation.js';
import { createDdaProvisionLink } from './dda-provision-link.js';
import { DDA_ORDER_FIELD, DDA_PRIORITY_FIELD, DDA_REFUSED_FIELD, DDA_REFUSED_STATUS, DDA_UNLINKED_REVIEW_FIELD } from './dda-bank-status.js';
import { createDdaPriority } from './dda-priority.js';
import { createDdaRefusal } from './dda-refusal.js';
import { createDdaUnlinkedReview } from './dda-unlinked-review.js';
import { createNfeOrderLink, NFE_ORDER_FIELD, NFE_PROVISION_DESCRIPTION_FIELD } from './nfe-order-link.js';
import { createSicoobOrderLink } from './sicoob-order-link.js';
import { createNfeProposalData } from './nfe-proposal-data.js';
import { createFinancialMovementEditor } from './financial-movement-editor.js';
import { createProvisionDescriptionEditor, loadProvisionDescriptionStatusOptions } from "../../../../portal/forms/provision-description-edit.js";
import { createAcquisitionProgress } from './acquisition-progress.js';
import { createAssetDepreciationSync } from './asset-depreciation-sync.js';
import { createWeeklyPayslipRecord, loadWeeklyPayslipLogo } from './weekly-payslip-record.js';

import { fiscalDocumentType, SEFAZ_RETENTION_FIELDS } from "./sefaz-withholding.js";

const FISCAL_COMMON_FIELDS = ["TIPO_FISCAL", "ORIGEM_FISCAL", "TOMADOR", "CNPJ_TOMADOR", "PAPEL_EMPRESA", "DESCRICAO_SERVICO", "MUNICIPIO_PRESTACAO", "CODIGO_SERVICO", "ISS", "VALOR_SERVICOS"];

const AUDIT_FIELDS = ["ID", "Criado por", "Criado", "Modificado", "Modificado por"];
const AUDIT_ALIASES = { Criado: ["Created"], Modificado: ["Modified"], "Criado por": ["Author"], "Modificado por": ["Editor"] };

const PRESENCE_DESCRIPTION_MODEL = Object.freeze({
    title: "GALERIA DESCRITIVO PRESENÇA", screen: "G17- HISTÓRICODEMONSTRATIVOPRESENCA",
    listName: "DESCRITIVOPRESENCA", aliases: ["DESCRITIVOPRESENCA", "DESCRITIVO PRESENCA"],
    nativeCard: true, showAttachments: true, recordLabel: "registro de presença", recordArticle: "o",
    searchPlaceholder: "Pesquisar fornecedor, atividade ou ID",
    fields: ["FORNECEDOR", "ID", "DATA", "FILIAL", "PROFISSAO", "ATIVIDADEEXECUTADA", "IDDESCRITIVOETAPA", "ETAPA", "IMOVEL", "PRESENCA", "STATUS", "IRREGULARIDADES", "HORÁRIO", "HORARIOSAIDA1", "HORARIOENTRADA2", "HORARIOSAIDA2", "VLORDIARIO", "OBSERVAÇÃO", ...AUDIT_FIELDS],
    filterFields: ["ID", "DATA", "FILIAL", "FORNECEDOR", "PRESENCA", "STATUS"],
    dateFilterFields: ["DATA"],
    fieldAliases: { ...AUDIT_ALIASES, "HORÁRIO": ["HOR_x00c1_RIO"], "OBSERVAÇÃO": ["OBSERVA_x00c7__x00c3_O"] },
    fieldLabels: { DATA: "Data", FILIAL: "Filial", FORNECEDOR: "Fornecedor", PROFISSAO: "Profissão", ATIVIDADEEXECUTADA: "Atividade executada", IDDESCRITIVOETAPA: "ID descritivo etapa", ETAPA: "Etapa", IMOVEL: "Imóvel", PRESENCA: "Presença", STATUS: "Status", IRREGULARIDADES: "Irregularidades", "HORÁRIO": "Entrada 1", HORARIOSAIDA1: "Saída 1", HORARIOENTRADA2: "Entrada 2", HORARIOSAIDA2: "Saída 2", VLORDIARIO: "Valor diário", "OBSERVAÇÃO": "Observação" },
    fieldTypes: { DATA: "date", VLORDIARIO: "currency" },
    sourceSort: { field: "ID", direction: "desc", type: "number" },
    editFormVariant: "G17- HISTÓRICODEMONSTRATIVOPRESENCA.pa.yaml#Form20",
});

// Lista e campos das galerias baseadas nas telas Power Apps.
export const REGISTRATION_GALLERY_MODELS = Object.freeze({
  taxGuides: TAX_GUIDES_GALLERY_MODEL,
  ...FINANCIAL_GALLERY_MODELS,
  notas_fiscais_sefaz: Object.freeze({
    title: "GALERIA NOTAS FISCAIS SEFAZ", listName: "NOTAS_FISCAIS_SEFAZ", aliases: ["NOTAS_FISCAIS_SEFAZ"], siteKey: "company",
    nativeCard: true, readOnly: true, readTransport: "rest", recordLabel: "nota fiscal", emptyValue: "Pendente",
    sourceNotice: "Fontes: SEFAZ para NF-e e CT-e; ADN nacional para NFS-e.",
    restReadFields: [...FISCAL_COMMON_FIELDS, NFE_ORDER_FIELD, NFE_PROVISION_DESCRIPTION_FIELD, "CARTAS_CORRECAO_JSON", "STATUS_RETENCOES", ...Object.keys(SEFAZ_RETENTION_FIELDS), "TOTAL_RETIDO", "ID", "Title", "CHAVE_ACESSO", "CNPJ_FORNECEDOR", "UF_FORNECEDOR", "NUMERO_NOTA", "SERIE", "DATA_EMISSAO", "DATA_EMISSAO_ORIGINAL", "VALOR_TOTAL_NOTA", "DESCONTOS", "VALOR_LIQUIDO", "ORIGEM_LIQUIDO", "SITUACAO", "STATUS_IMPORTACAO", "XML_URL", "ULTIMO_DOCUMENTO_URL", "DANFE_URL", "DIRECAO", "OBSERVACOES_NOTA", "INFORMACOES_FISCO", "NATUREZA_OPERACAO", "DESTINATARIO", "CNPJ_DESTINATARIO", "VALOR_PRODUTOS", "FRETE", "SEGURO", "OUTRAS_DESPESAS", "ICMS", "IPI", "PROTOCOLO", "MODELO", "STATUS_DANFE"],
    restExpandSystemFields: false,
    searchPlaceholder: "Pesquisar fornecedor, tomador, CNPJ, número, chave ou serviço",
    fieldVisibility: {
      ...Object.fromEntries(["TOMADOR", "CNPJ_TOMADOR", "PAPEL_EMPRESA"].map(field => [field, { field: "TIPO_FISCAL", includes: ["CT-e", "NFS-e"] }])),
      ...Object.fromEntries(["DESCRICAO_SERVICO", "MUNICIPIO_PRESTACAO", "CODIGO_SERVICO", "ISS", "VALOR_SERVICOS"].map(field => [field, { field: "TIPO_FISCAL", equals: "NFS-e" }])),
    },
    fields: ["FORNECEDOR", ...FISCAL_COMMON_FIELDS, "STATUS_RETENCOES", ...Object.keys(SEFAZ_RETENTION_FIELDS), "NUMERO_NOTA", "SERIE", "DATA_EMISSAO", "CNPJ_FORNECEDOR", "UF_FORNECEDOR", "VALOR_TOTAL_NOTA", "DESCONTOS", "VALOR_LIQUIDO", "OBSERVACOES_NOTA", "INFORMACOES_FISCO", "NATUREZA_OPERACAO", "DESTINATARIO", "CNPJ_DESTINATARIO", "VALOR_PRODUTOS", "FRETE", "SEGURO", "OUTRAS_DESPESAS", "ICMS", "IPI", "ORIGEM_LIQUIDO", "SITUACAO", "STATUS_IMPORTACAO", "DIRECAO", "CHAVE_ACESSO", "PROTOCOLO", "MODELO", "XML_URL", "ULTIMO_DOCUMENTO_URL", "DANFE_URL", "STATUS_DANFE", "ID"],
    filterFields: ["TIPO_FISCAL", "FORNECEDOR", "SITUACAO", "STATUS_IMPORTACAO", "DIRECAO"], dateRangeField: "DATA_EMISSAO",
    fieldAliases: { FORNECEDOR: ["Title"] },
    fieldTypes: { ISS: "currency", VALOR_SERVICOS: "currency", ...Object.fromEntries(Object.keys(SEFAZ_RETENTION_FIELDS).map(field => [field, "currency"])), DATA_EMISSAO: "date", VALOR_TOTAL_NOTA: "currency", DESCONTOS: "currency", VALOR_LIQUIDO: "currency", VALOR_PRODUTOS: "currency", FRETE: "currency", SEGURO: "currency", OUTRAS_DESPESAS: "currency", ICMS: "currency", IPI: "currency", XML_URL: "url", ULTIMO_DOCUMENTO_URL: "url", DANFE_URL: "url" },
    fieldLabels: { TIPO_FISCAL: "Tipo fiscal", ORIGEM_FISCAL: "Origem fiscal", TOMADOR: "Tomador", CNPJ_TOMADOR: "CPF/CNPJ tomador", PAPEL_EMPRESA: "Papel da empresa", DESCRICAO_SERVICO: "Descrição do serviço", MUNICIPIO_PRESTACAO: "Município da prestação", CODIGO_SERVICO: "Código do serviço", ISS: "ISS", VALOR_SERVICOS: "Valor dos serviços", ...SEFAZ_RETENTION_FIELDS, STATUS_RETENCOES: "Retenções no XML", NUMERO_NOTA: "Número da nota", SERIE: "Série", DATA_EMISSAO: "Data de emissão", CNPJ_FORNECEDOR: "CPF/CNPJ fornecedor", UF_FORNECEDOR: "UF do fornecedor", VALOR_TOTAL_NOTA: "Valor total da nota", DESCONTOS: "Descontos", VALOR_LIQUIDO: "Valor líquido", OBSERVACOES_NOTA: "Observações da nota", INFORMACOES_FISCO: "Informações ao fisco", NATUREZA_OPERACAO: "Natureza da operação", DESTINATARIO: "Destinatário", CNPJ_DESTINATARIO: "CPF/CNPJ destinatário", VALOR_PRODUTOS: "Valor dos produtos", FRETE: "Frete", SEGURO: "Seguro", OUTRAS_DESPESAS: "Outras despesas", ICMS: "ICMS", IPI: "IPI", ORIGEM_LIQUIDO: "Origem do valor líquido", SITUACAO: "Situação", STATUS_IMPORTACAO: "Importação", DIRECAO: "Direção", CHAVE_ACESSO: "Chave de acesso", PROTOCOLO: "Protocolo de autorização", MODELO: "Modelo", XML_URL: "XML da NF-e", ULTIMO_DOCUMENTO_URL: "Último documento SEFAZ", DANFE_URL: "DANFE PDF", STATUS_DANFE: "Situação do PDF" },
    sourceSort: { field: "DATA_EMISSAO", direction: "desc", type: "date" },
  }),
  dda: Object.freeze({
    title: "GALERIA DDA", listName: "DDAS SICOOB", aliases: ["DDAS SICOOB"],
    nativeCard: true, readOnly: true, readTransport: "rest", showAttachments: true, recordLabel: "DDA",
    restReadFields: ["ID", "Title", "Created", "CHAVE_DDA", "PGTO_CONFIRMADO", "PGTO_CONFIRMADO_EM", "PGTO_CONFIRMADO_POR", "VENCIMENTO", "EMISSAO", "VALOR", "SITUACAO", "STATUS_DDA", "STATUS_CONSULTADO_EM", "DDA_CICLO_AGENDAMENTO", "CNPJ_FORNECEDOR", "DOCUMENTO", "BANCO", "VALOR_PAGAMENTO", "NOSSO_NUMERO", "LINHA_DIGITAVEL", "CODIGO_BARRAS", "PAGADOR", "CNPJ_PAGADOR", "BLOQUEADO", "MENSAGEM", "ULTIMA_CONSULTA", "DESCRITIVOPROVIS_x00c3_O", DDA_ORDER_FIELD, DDA_UNLINKED_REVIEW_FIELD, DDA_REFUSED_FIELD, DDA_PRIORITY_FIELD],
    restExpandSystemFields: false,
    searchPlaceholder: "Pesquisar fornecedor, documento ou ID",
    fields: ["FORNECEDOR", "VENCIMENTO", "EMISSAO", "VALOR", "SITUACAO", "CNPJ_FORNECEDOR", "DOCUMENTO", "BANCO", "VALOR_PAGAMENTO", "NOSSO_NUMERO", "LINHA_DIGITAVEL", "CODIGO_BARRAS", "PAGADOR", "CNPJ_PAGADOR", "BLOQUEADO", "MENSAGEM", "ULTIMA_CONSULTA", "DESCRITIVOPROVIS_x00c3_O", "ID"],
    filterFields: ["FORNECEDOR", "SITUACAO", "BANCO"], dateRangeField: "VENCIMENTO",
    defaultFilters: { SITUACAO: "Em aberto" }, filterChoices: { SITUACAO: ["Em aberto", DDA_REFUSED_STATUS] }, resetFiltersOnOpen: ["SITUACAO"],
    fieldAliases: { FORNECEDOR: ["Title", "Fornecedor"] },
    fieldTypes: { VENCIMENTO: "date", EMISSAO: "date", VALOR: "currency", VALOR_PAGAMENTO: "currency", ULTIMA_CONSULTA: "datetime", BLOQUEADO: "boolean" },
    fieldLabels: { FORNECEDOR: "Fornecedor", VENCIMENTO: "Vencimento", EMISSAO: "Emissão", VALOR: "Valor nominal", SITUACAO: "Situação na última consulta", CNPJ_FORNECEDOR: "CPF/CNPJ fornecedor", DOCUMENTO: "Documento", BANCO: "Banco", VALOR_PAGAMENTO: "Valor para pagamento", NOSSO_NUMERO: "Nosso número", LINHA_DIGITAVEL: "Linha digitável", CODIGO_BARRAS: "Código de barras", PAGADOR: "Pagador", CNPJ_PAGADOR: "CPF/CNPJ pagador", BLOQUEADO: "Pagamento bloqueado", MENSAGEM: "Mensagem do banco", ULTIMA_CONSULTA: "Última consulta", DESCRITIVOPROVIS_x00c3_O: "Descritivo provisão" },
    sourceSort: {field:"VENCIMENTO",direction:"asc",type:"date"},
  }),
  presenceDescriptions: PRESENCE_DESCRIPTION_MODEL,
  provisionDescription: Object.freeze({
    title: "GALERIA DESCRITIVO PROVISÃO",
    listName: "DESCRITIVOPROVISAO", aliases: ["DESCRITIVOPROVISAO"],
    nativeCard: true, showAttachments: true, recordLabel: "descritivo de provisão", recordActions: ["edit"],
    metadataEditorFields: ["FILIAL", "FORNECEDOR", "STATUS", "VALORTOTAL", "DATAPGTOEFETUADO", "OBS", "FORMAPGTO", "PGTOAGENDADO", "DATAPGTOAGENDADO", "DATAEXECUCAOAGENDAMENTO", "DATAPREVISTOPGTO"],
    searchPlaceholder: "Pesquisar fornecedor, observação ou ID",
    fields: ["FORNECEDOR", "FILIAL", "STATUS", "VALORTOTAL", "DATA PREVISTO PGTO", "DATAPGTOEFETUADO", "FORMAPGTO", "OBS", "PGTOAGENDADO", "DATAPGTOAGENDADO", "DATAEXECUCAOAGENDAMENTO", ...AUDIT_FIELDS],
    filterFields: ["ID", "FILIAL", "FORNECEDOR", "FORMAPGTO", "STATUS"], defaultFilters: { STATUS: "PAGAMENTO PREVISTO" },
    fieldAliases: { ...AUDIT_ALIASES, "DATA PREVISTO PGTO": ["DATAPREVISTOPGTO"] },
    fieldLabels: { VALORTOTAL: "Valor total", "DATA PREVISTO PGTO": "Data previsto pgto", DATAPGTOEFETUADO: "Data pgto efetuado", FORMAPGTO: "Forma de pagamento", OBS: "Observação", PGTOAGENDADO: "Pgto agendado", DATAPGTOAGENDADO: "Data pgto agendado", DATAEXECUCAOAGENDAMENTO: "Data execução agendamento" },
    fieldTypes: { VALORTOTAL: "currency", "DATA PREVISTO PGTO": "date", DATAPGTOEFETUADO: "date", PGTOAGENDADO: "date", DATAPGTOAGENDADO: "date", DATAEXECUCAOAGENDAMENTO: "date" },
    dateRangeField: "DATA PREVISTO PGTO",
    sourceSort: [{ field: "DATA PREVISTO PGTO", direction: "asc", type: "date" }, { field: "ID", direction: "desc", type: "number" }],
    defaultSort: "due:asc", showSortOutsideFilters: true,
    sortOptions: [
      { value: "due:asc", label: "Vencidos e próximos primeiro", field: "DATA PREVISTO PGTO", direction: "asc", type: "date" },
      { value: "due:desc", label: "Vencimento: mais distante primeiro", field: "DATA PREVISTO PGTO", direction: "desc", type: "date" },
      { value: "ID:desc", label: "ID: maior primeiro", field: "ID", direction: "desc", type: "number" },
      { value: "ID:asc", label: "ID: menor primeiro", field: "ID", direction: "asc", type: "number" },
      { value: "supplier:asc", label: "Fornecedor: A a Z", field: "FORNECEDOR", direction: "asc", type: "text" },
      { value: "supplier:desc", label: "Fornecedor: Z a A", field: "FORNECEDOR", direction: "desc", type: "text" },
      { value: "amount:desc", label: "Valor total: maior primeiro", field: "VALORTOTAL", direction: "desc", type: "number" },
      { value: "amount:asc", label: "Valor total: menor primeiro", field: "VALORTOTAL", direction: "asc", type: "number" },
    ],
  }),
  group: Object.freeze({ title: "GALERIA GRUPO", screen: "G10- HISTÓRICO GRUPO", listName: "CADASTROGRUPO", aliases: ["CADASTROGRUPO", "CADASTRO GRUPO"], fields: ["GRUPO", "STATUS", "ID", "Criado por", "Criado", "Modificado", "Modificado por"], fieldAliases: { GRUPO: ["Title"] } }),
  family: Object.freeze({ title: "GALERIA FAMÍLIA", screen: "G8- HISTÓRICO FAMÍLIA", listName: "CADASTRO FAMÍLIA_1", aliases: ["CADASTRO FAMÍLIA_1", "CADASTRO FAMILIA_1"], fields: ["FAMÍLIA", "GRUPO", "STATUS", "ID", "Criado por", "Criado", "Modificado", "Modificado por"], fieldAliases: { "FAMÍLIA": ["field_1"], GRUPO: ["Title"] } }),
  subfamily: Object.freeze({ title: "GALERIA SUBFAMÍLIA", screen: "G35- HISTÓRICO SUBFAMÍLIA", listName: "CADASTROSUBFAMÍLIA", aliases: ["CADASTROSUBFAMÍLIA", "CADASTROSUBFAMILIA", "CADASTRO SUBFAMÍLIA", "CADASTRO SUBFAMILIA"], fields: ["SUBFAMÍLIAS CADASTRADAS", "FAMÍLIA", "UNIDADE", "TIPO", "STATUS", "ID", "Criado por", "Criado", "Modificado", "Modificado por"], fieldAliases: { "SUBFAMÍLIAS CADASTRADAS": ["field_1"], "FAMÍLIA": ["Title"], UNIDADE: ["field_2"], TIPO: ["field_3"] } }),
  product: Object.freeze({ title: "GALERIA PRODUTO", screen: "G38- HISTÓRICO PRODUTO", listName: "CADASTROPRODUTO", aliases: ["CADASTROPRODUTO", "CADASTRO PRODUTO"], fields: ["PRODUTO", "SUBFAMÍLIA", "UNIDADE", "TIPO", "TIPODESPESA", "GERADESEMBOLSO", "STATUS", "ID", "Criado por", "Criado", "Modificado", "Modificado por"], fieldAliases: { PRODUTO: ["field_1"], "SUBFAMÍLIA": ["Title"], STATUS: ["SATUS"] } }),
  supplier: Object.freeze({
    editFormVariant: "E2- EDITAR FORNECEDOR.pa.yaml#EDITARFORNECEDOR",
    title: "GALERIA FORNECEDOR", screen: "G42- HISTÓRICO FORNECEDOR", listName: "FORNECEDORES", aliases: ["FORNECEDORES"],
    nativeCard: true, showPdfAttachments: true, deleteConfirmedVersion: true, allowCreate: false, searchPlaceholder: "Pesquisar fornecedor, filial ou ID",
    fields: ["CADASTRO", "FILIAL", "EMPREITEIRO", "STATUS", "ID"], filterFields: ["STATUS", "FILIAL", "EMPREITEIRO"],
    fieldAliases: { CADASTRO: ["Title"] }, fieldLabels: { CADASTRO: "Fornecedor" },
    sourceSort: { field: "ID", direction: "desc", type: "number" },
  }),
  account: Object.freeze({
    editFormVariant: "GALERIACONTA.pa.yaml#Form52_2",
    title: "GALERIA CONTA", screen: "GALERIACONTA", listName: "CADASTROCONTA", aliases: ["CADASTROCONTA", "CADASTRO CONTA"],
    nativeCard: true, showPdfAttachments: true, deleteConfirmedVersion: true, allowCreate: false, searchPlaceholder: "Pesquisar conta ou ID",
    fields: ["CONTA", "STATUS", "ID"], filterFields: ["STATUS"], fieldAliases: { CONTA: ["Title"] },
  }),
  materialType: Object.freeze({
    editFormVariant: "G2- HISTÓRICO TIPO MATERIAL.pa.yaml#Form13",
    title: "GALERIA TIPO DE MATERIAL", screen: "G2- HISTÓRICO TIPO MATERIAL", listName: "CADASTROTIPOMATERIAL", aliases: ["CADASTROTIPOMATERIAL", "CADASTRO TIPO MATERIAL"],
    nativeCard: true, showPdfAttachments: true, deleteConfirmedVersion: true, allowCreate: false, searchPlaceholder: "Pesquisar tipo de material ou ID",
    fields: ["TIPO", "STATUS", "ID"], filterFields: ["STATUS"], fieldAliases: { TIPO: ["Title"] }, fieldLabels: { TIPO: "Tipo de material" },
  }),
  unitOfMeasure: Object.freeze({
    editFormVariant: "G41- HISTÓRICO UNIDADE MEDIDA.pa.yaml#Form23",
    title: "GALERIA UNIDADE DE MEDIDA", screen: "G41- HISTÓRICO UNIDADE MEDIDA", listName: "CADASTROUNIDADEMEDIDA", aliases: ["CADASTROUNIDADEMEDIDA", "CADASTRO UNIDADE MEDIDA"],
    nativeCard: true, showPdfAttachments: true, deleteConfirmedVersion: true, allowCreate: false, searchPlaceholder: "Pesquisar unidade de medida ou ID",
    fields: ["UNIDADE MEDIDA", "STATUS", "ID"], filterFields: ["STATUS"],
    fieldAliases: { "UNIDADE MEDIDA": ["Title"] }, fieldLabels: { "UNIDADE MEDIDA": "Unidade de medida" },
  }),
  branch: Object.freeze({
    editFormVariant: "E4- EDITAR FILIAL.pa.yaml#EDITARFORNECEDOR_1",
    title: "GALERIA DE FILIAIS", screen: "G40- HISTÓRICO FILIAIS", listName: "FILIAIS", aliases: ["FILIAIS"],
    nativeCard: true, showAttachments: true, deleteConfirmedVersion: true, allowCreate: false,
    recordLabel: "filial", recordArticle: "a", searchPlaceholder: "Pesquisar filial, cidade ou ID",
    fields: ["FILIAL", "STATUS", "CIDADE", "UN", "VALORVISITA", "ID"], filterFields: ["STATUS", "CIDADE"],
    fieldAliases: { FILIAL: ["Title"], UN: ["field_1"] },
    fieldLabels: { FILIAL: "Filial", CIDADE: "Cidade", VALORVISITA: "Valor da visita" },
    fieldTypes: { VALORVISITA: "currency" },
    sourceSort: { field: "FILIAL", direction: "asc", type: "text" },
  }),
  documents: Object.freeze({
    title: "GALERIA DOCUMENTOS",
    screen: "G47- HISTÓRICO DOCUMENTOS COMERCIAL_1",
    listName: "DOCUMENTOS_1",
    aliases: ["DOCUMENTOS_1"],
    searchPlaceholder: "Pesquisar documento ou ID",
    fields: ["PESSOARELACIONADA", "STATUS", "FILIAL", "IMOVEL", "TIPODOCUMENTO", "TIPOHOMOLOGACAO", "ETAPA", "TIPOMARCO", "OBS", "DATA", "DATAVALIDADE", "DATASUBMETIDO", "ID", "Criado por", "Criado", "Modificado por", "Modificado"],
    filterFields: ["TIPOHOMOLOGACAO", "FILIAL", "IMOVEL", "ETAPA", "ID", "TIPODOCUMENTO", "PESSOARELACIONADA", "STATUS"],
    fieldAliases: { PESSOARELACIONADA: ["PESSOA RELACIONADA"], IMOVEL: ["IMÓVEL"], DATASUBMETIDO: ["DATA SUBMETIDO"] },
    showAttachments: true,
  }),
  asset: Object.freeze({
    title: "GALERIA DE IMOBILIZADO", screen: "G22- HISTÓRICOLANCAMENTOIMOBILIZADO", listName: "IMOBILIZADOS", aliases: ["IMOBILIZADOS"],
    nativeCard: true, showAttachments: true, recordLabel: "imobilizado", searchPlaceholder: "Pesquisar imobilizado ou patrimônio",
    fields: ["IMOBILIZADO", "NÚMEROIMOBILIZADO", "FORNECEDOR", "FILIAL", "QTD", "VALOR ESTIMADO", "VALOR RESIDUAL", "VALOR DEPRECIADO", "DATA DEPRECIAÇÃO", "DATA CADASTRO", "DATA COMPRA", "DEPRECIAR", "STATUS", ...AUDIT_FIELDS],
    filterFields: ["NÚMEROIMOBILIZADO", "IMOBILIZADO", "FILIAL", "FORNECEDOR", "STATUS", "DEPRECIAR"],
    fieldAliases: { ...AUDIT_ALIASES, IMOBILIZADO: ["ITEM"], NÚMEROIMOBILIZADO: ["N_x00da_MEROIMOBILIZADO"], "VALOR ESTIMADO": ["VALORESTIMADO"], "VALOR RESIDUAL": ["VALORRESIDUAL"], "DATA CADASTRO": ["DATACADASTRO"], "DATA COMPRA": ["DATACOMPRA"], "DATA DEPRECIAÇÃO": ["DATADEPRECIA_x00c7__x00c3_O"] },
    fieldLabels: { NÚMEROIMOBILIZADO: "Número patrimônio", "VALOR ESTIMADO": "Valor compra", "DATA DEPRECIAÇÃO": "Próxima depreciação", QTD: "Quantidade" },
    fieldTypes: { QTD: "number", "VALOR ESTIMADO": "currency", "VALOR RESIDUAL": "currency", "VALOR DEPRECIADO": "currency", "DATA DEPRECIAÇÃO": "date", "DATA CADASTRO": "date", "DATA COMPRA": "date" },
    computedFields: { "VALOR DEPRECIADO": { subtract: ["VALOR ESTIMADO", "VALOR RESIDUAL"] } },
    sourceSort: { field: "VALOR RESIDUAL", direction: "desc", type: "number" },
  }),
  assetLaunches: Object.freeze({
    title: 'LANÇAMENTOS IMOBILIZADOS', listName: 'LANCAMENTOSIMOBILIZADOS', aliases: ['LANCAMENTOSIMOBILIZADOS'],
    nativeCard: true, readOnly: true, recordLabel: 'lançamento de imobilizado',
    defaultSort: 'name:asc', showSortOutsideFilters: true,
    sortOptions: [
      { value: 'name:asc', label: 'Nome (A–Z)', field: 'IMOBILIZADO', direction: 'asc', type: 'text' },
      { value: 'name:desc', label: 'Nome (Z–A)', field: 'IMOBILIZADO', direction: 'desc', type: 'text' },
      { value: 'recent:desc', label: 'Mais recentes', field: 'ID', direction: 'desc', type: 'number' },
      { value: 'date:desc', label: 'Data de depreciação', field: 'DATA DE DEPRECIAÇÃO', direction: 'desc', type: 'date' },
    ],
    fields: ['IMOBILIZADO', 'FILIAL', '% DEPRECIAÇÃO', 'DATA DE DEPRECIAÇÃO', 'VALOR DEPRECIAÇÃO', 'VALOR RESIDUAL', 'ID IMOBILIZADO', 'ID LANÇAMENTO', 'NÚMERO DO PEDIDO'],
    filterFields: ['ID IMOBILIZADO', 'FILIAL'], dateRangeField: 'DATA DE DEPRECIAÇÃO',
    fieldAliases: {
      IMOBILIZADO: ['Title'],
      '% DEPRECIAÇÃO': ['PERCENTUALDEPRECIACAO', '_x0025__x0020_DEPRECIA_x00c7__x0', 'OData__x0025__x0020_DEPRECIA_x00c7__x0'],
      'DATA DE DEPRECIAÇÃO': ['DATADEPRECIACAO', 'DATA_x0020_DE_x0020_DEPRECIA_x00'],
      'VALOR DEPRECIAÇÃO': ['VALORDEPRECIACAO', 'VALOR_x0020_DEPRECIA_x00c7__x00c'],
      'VALOR RESIDUAL': ['VALORRESIDUAL', 'VALOR_x0020_RESIDUAL'],
      'ID IMOBILIZADO': ['IDIMOBILIZADO', 'ID_x0020_IMOBILIZADO'],
      'ID LANÇAMENTO': ['IDLANCAMENTO'],
      'NÚMERO DO PEDIDO': ['IDPEDIDO'],
    },
    fieldTypes: { '% DEPRECIAÇÃO': 'percent', 'DATA DE DEPRECIAÇÃO': 'date', 'VALOR DEPRECIAÇÃO': 'currency', 'VALOR RESIDUAL': 'currency', 'ID IMOBILIZADO': 'number', 'ID LANÇAMENTO': 'number', 'NÚMERO DO PEDIDO': 'number' },
    sourceSort: [{ field: 'DATA DE DEPRECIAÇÃO', direction: 'desc', type: 'date' }, { field: 'ID', direction: 'desc', type: 'number' }],
  }),
  assetFunction: Object.freeze({
    title: "GALERIA DE FUNÇÃO DO IMOBILIZADO", listName: "FUNCAOIMOBILIZADO", aliases: ["FUNCAOIMOBILIZADO", "FUNÇÃO IMOBILIZADO"],
    nativeCard: true, showAttachments: true, recordLabel: "registro de função", fields: ["FUNCAO", ...AUDIT_FIELDS], filterFields: ["FUNCAO"], fieldAliases: AUDIT_ALIASES, fieldLabels: { FUNCAO: "Função" }, sourceSort: { field: "ID", direction: "desc", type: "number" }, metadataEditorFields: ["FUNCAO"],
  }),
  assetProduct: Object.freeze({
    title: "GALERIA DE PRODUTO IMOBILIZADO", screen: "G14- HISTÓRICOIMOBILIZADO", listName: "CADASTROIMOBILIZADO", aliases: ["CADASTROIMOBILIZADO", "CADASTRO IMOBILIZADO"],
    nativeCard: true, showAttachments: true, recordLabel: "produto imobilizado", fields: ["IMOBILIZADO", "GRUPOIMOBILIZADO", "FUNCAO", ...AUDIT_FIELDS], filterFields: ["GRUPOIMOBILIZADO", "FUNCAO", "IMOBILIZADO"], fieldAliases: AUDIT_ALIASES, fieldLabels: { GRUPOIMOBILIZADO: "Grupo imobilizado", FUNCAO: "Função" }, sourceSort: null,
  }),
  assetGroup: Object.freeze({
    title: "GALERIA DE GRUPO IMOBILIZADO", screen: "G13- HISTÓRICOGRUPOIMOBILIZADO", listName: "GRUPO IMOBILIZADOS", aliases: ["GRUPO IMOBILIZADOS", "GRUPOIMOBILIZADOS"],
    nativeCard: true, showAttachments: true, recordLabel: "grupo imobilizado", fields: ["GRUPOIMOBILIZADOS", ...AUDIT_FIELDS], filterFields: ["GRUPOIMOBILIZADOS"], fieldAliases: AUDIT_ALIASES, fieldLabels: { GRUPOIMOBILIZADOS: "Grupo imobilizado" }, sourceSort: { field: "ID", direction: "desc", type: "number" },
  }),
  workDiary: Object.freeze({
    title: "GALERIA DE DIÁRIO DE OBRAS", screen: "G39- HISTÓRICO DIÁRIO DE OBRAS", listName: "DIÁRIO DE OBRAS", aliases: ["DIÁRIO DE OBRAS", "DIARIO DE OBRAS"],
    nativeCard: true, showAttachments: true, recordLabel: "diário de obras", fields: ["DATA", "FILIAL", "STATUS", "INFORMAÇÕES CLIMÁTICAS", "TIPO", "ETAPA", "ATIVIDADES EXECUTADAS", "OBSERVAÇÕES", ...AUDIT_FIELDS], filterFields: ["FILIAL", "STATUS", "INFORMAÇÕES CLIMÁTICAS", "ID", "TIPO", "ETAPA"],
    fieldAliases: { ...AUDIT_ALIASES, "INFORMAÇÕES CLIMÁTICAS": ["INFORMA_x00c7__x00d5_ESCLIM_x00c"], "ATIVIDADES EXECUTADAS": ["ATIVIDADEEXECUTADA"], "OBSERVAÇÕES": ["OCORR_x00ca_NCIASEIMPREVISTOS", "OCORRÊNCIAS E IMPREVISTOS", "OBSERVACOES", "OBS"] },
    fieldLabels: { "ATIVIDADES EXECUTADAS": "Atividade executada", "OBSERVAÇÕES": "Observações" },
    fieldTypes: { DATA: "weekday-date" }, substringFilters: ["ETAPA"], dateRangeField: "DATA", sourceSort: { field: "ID", direction: "desc", type: "number" },
  }),
  quotes: Object.freeze({
    title: "GALERIA DE NOVA COTAÇÃO", screen: "G19- HISTÓRICOLOCACOES_2", listName: "NOVACOTACAO", aliases: ["NOVACOTACAO", "NOVA COTACAO"],
    nativeCard: true, showAttachments: true, recordLabel: "cotação", recordArticle: "a", searchPlaceholder: "Pesquisar descrição", searchFields: ["DESCRICAO"],
    fields: ["DESCRICAO", "FILIAL", "ETAPA", "FORNECEDOR", "STATUS", "Criado", "DATAFINALIZADO", "COTACOESVINCULADAS", "ORCAMENTOESCOLHIDO", "ID"], filterFields: ["ID", "FILIAL", "ETAPA", "STATUS"], fieldAliases: AUDIT_ALIASES,
    fieldLabels: { DESCRICAO: "Descrição", Criado: "Data início", DATAFINALIZADO: "Data finalização", COTACOESVINCULADAS: "Orçamentos vinculados à cotação", ORCAMENTOESCOLHIDO: "Orçamento escolhido" }, fieldTypes: { DATAFINALIZADO: "date" },
    sourceSort: { field: "Criado", direction: "desc", type: "date" },
    defaultSort: "ID:desc", defaultFilters: { STATUS: "ATIVO" }, filterChoices: { STATUS: ["ATIVO", "INATIVO"] },
    sortOptions: [
      { value: "Created:desc", label: "Criado mais recente", field: "Criado", direction: "desc", type: "date" },
      { value: "Created:asc", label: "Criado mais antigo", field: "Criado", direction: "asc", type: "date" },
      { value: "Modified:desc", label: "Modificado mais recente", field: "Modificado", direction: "desc", type: "date" },
      { value: "ID:desc", label: "Maior ID", field: "ID", direction: "desc", type: "number" },
      { value: "ID:asc", label: "Menor ID", field: "ID", direction: "asc", type: "number" },
    ],
  }),
  contracts: Object.freeze({
    title: "GALERIA DE CONTRATOS", screen: "G31- HISTÓRICO CONTRATOS", listName: "EMPREITEIRO", aliases: ["EMPREITEIRO", "EMPREITEIROS"],
    nativeCard: true, showAttachments: true, recordLabel: "contrato", fields: ["FORNECEDOR", "FILIAL", "STATUS", "CONTRATO", "ATIVIDADEEXECUTADA", "DESCRITIVOETAPA", "ACRÉSCIMO", "DATA INÍCIO", "DATA FIM", "DURAÇÃO", ...AUDIT_FIELDS],
    filterFields: ["FORNECEDOR", "STATUS", "ID", "ATIVIDADEEXECUTADA", "FILIAL"], defaultFilters: { STATUS: "ATIVO" }, filterChoices: { STATUS: ["ATIVO", "INATIVO"] }, dateRangeField: "DATA", dateRangeBothRequired: true,
    fieldAliases: { ...AUDIT_ALIASES, "ACRÉSCIMO": ["ACR_x00c9_SCIMO"], "DATA INÍCIO": ["DATAIN_x00cd_CIO"], "DATA FIM": ["DATAFIM"] }, fieldTypes: { "ACRÉSCIMO": "currency", "DATA INÍCIO": "date", "DATA FIM": "date", DURAÇÃO: "days" },
    fieldLabels: { ATIVIDADEEXECUTADA: "Atividade executada", DESCRITIVOETAPA: "ID demonstrativo etapa", "ACRÉSCIMO": "Acréscimo", "DATA INÍCIO": "Data início", "DATA FIM": "Data fim", DURAÇÃO: "Duração", CONTRATO: "Contrato" }, computedFields: { DURAÇÃO: { elapsedDays: ["DATA INÍCIO", "DATA FIM"] } }, sourceSort: { field: "ID", direction: "desc", type: "number" }, editFormVariant: "E12- EDITAR CONTRATO EMPREITEIRO.pa.yaml#Form1_8",
  }),
  contractLines: Object.freeze({
    title: "GALERIA DE LINHAS DE CONTRATO", screen: "G48 - HISTÓRICO LINHAS CONTRATO", listName: "LINHACONTRATO", aliases: ["LINHACONTRATO"],
    nativeCard: true, showAttachments: true, recordLabel: "linha do contrato", recordArticle: "a", fields: ["FORNECEDOR", "IDCONTRATO", "ETAPA", "FILIAL", "DATAINICIO", "TIPOMEDICAO", "VALORUNITARIO", "UNIDADE", "QTD", "DESCRICAO", "VALOR TOTAL", "TIPOLINHA", "ATIVIDADE", ...AUDIT_FIELDS], filterFields: ["FORNECEDOR", "IDCONTRATO", "FILIAL", "ATIVIDADE", "ID"],
    fieldAliases: { ...AUDIT_ALIASES, ETAPA: ["DEMONSTRATIVOETAPA"] }, fieldTypes: { DATAINICIO: "date", VALORUNITARIO: "currency", QTD: "number", "VALOR TOTAL": "currency" }, fieldLabels: { IDCONTRATO: "ID contrato", DATAINICIO: "Data início", TIPOMEDICAO: "Tipo de medição", VALORUNITARIO: "Valor unitário", UNIDADE: "Unidade", QTD: "Quantidade", DESCRICAO: "Descrição", "VALOR TOTAL": "Valor total", TIPOLINHA: "Tipo de linha", ATIVIDADE: "Atividade" },
    computedFields: { "VALOR TOTAL": { multiply: ["QTD", "VALORUNITARIO"] } }, sourceSort: [{ field: "IDCONTRATO", direction: "desc", type: "text" }, { field: "INDICELINHA", direction: "desc", type: "text" }], editFormVariant: "G48 - HISTÓRICO LINHAS CONTRATO.pa.yaml#EDITARGRUPO_18",
  }),
  measurements: Object.freeze({
    title: "GALERIA DE MEDIÇÕES", screen: "G6- HISTÓRICO DESCRITIVO MEDIÇÃO", listName: "DESCRICAOMEDICOES", aliases: ["DESCRICAOMEDICOES", "DESCRIÇÃO MEDIÇÕES"],
    nativeCard: true, showAttachments: true, recordLabel: "medição", recordArticle: "a", fields: ["FORNECEDOR", "FILIAL", "STATUS", "VALORTOTAL", "DATA FIM", "NUMEROCONTRATO", "ETAPA OBRA", "QTD", "OBSERVACAO", "PENDENCIAS", "IDLANCAMENTO", "VALORUNITARIO", ...AUDIT_FIELDS], filterFields: ["FORNECEDOR", "STATUS", "ID"], defaultFilters: { STATUS: "ATIVO" }, filterChoices: { STATUS: ["ATIVO", "INATIVO"] },
    fieldAliases: { ...AUDIT_ALIASES, "DATA FIM": ["DATAFIM"], "ETAPA OBRA": ["ETAPAOBRA"] }, fieldTypes: { VALORTOTAL: "currency", "DATA FIM": "date", QTD: "number", VALORUNITARIO: "currency" }, fieldLabels: { VALORTOTAL: "Valor lançamento atual", "DATA FIM": "Data pagamento", NUMEROCONTRATO: "Medição de contrato", "ETAPA OBRA": "Etapa obra", QTD: "Quantidade", OBSERVACAO: "Observações", PENDENCIAS: "Pendências", IDLANCAMENTO: "ID pagamento", VALORUNITARIO: "Valor unitário" }, sourceSort: { field: "DATA FIM", direction: "desc", type: "date" }, editFormVariant: "G6- HISTÓRICO DESCRITIVO MEDIÇÃO.pa.yaml#Form24",
  }),
  measurementLines: Object.freeze({
    title: "GALERIA DE LINHAS DE MEDIÇÃO", screen: "G49 - HISTÓRICO LINHAS MEDIÇÃO", listName: "LINHASMEDICAO", aliases: ["LINHASMEDICAO"],
    nativeCard: true, showAttachments: true, recordLabel: "linha de medição", recordArticle: "a", fields: ["Título", "NUMEROCONTRATO", "FORNECEDOR", "FILIAL", "IMOVEL", "DATAMEDICAO", "LINHACONTRATO", "ATIVIDADEEXECUTADA", "IDMEDICAO", "TIPOMEDICAO", "ETAPA", "VALORUNITARIO", "VALOR TOTAL", "QTD", "ALTURA", "LARGURA", "TIPO", "DATAPGTO", "STATUS", "IDPGTO", "OBSERVAÇÃO", ...AUDIT_FIELDS], filterFields: ["FORNECEDOR", "FILIAL", "NUMEROCONTRATO", "TIPO", "ID", "STATUS"], defaultFilters: { STATUS: "PENDENTE PGTO" }, filterChoices: { STATUS: ["PENDENTE PGTO", "PAGO", "ABATIDO"], TIPO: ["ACRÉSCIMO", "RETENÇÃO", "ABATIMENTO"] },
    fieldAliases: { ...AUDIT_ALIASES, Título: ["Title"], "OBSERVAÇÃO": ["OBSERVA_x00c7__x00c3_O"] }, fieldTypes: { DATAMEDICAO: "date", DATAPGTO: "date", VALORUNITARIO: "currency", "VALOR TOTAL": "currency", QTD: "rounded-number", ALTURA: "rounded-number", LARGURA: "rounded-number" }, fieldLabels: { NUMEROCONTRATO: "ID contrato", DATAMEDICAO: "Data medição", LINHACONTRATO: "Linha contrato", ATIVIDADEEXECUTADA: "Atividade executada", IDMEDICAO: "ID medição", TIPOMEDICAO: "Tipo de medição", VALORUNITARIO: "Valor unitário", "VALOR TOTAL": "Valor total", QTD: "Quantidade", ALTURA: "Altura", LARGURA: "Largura", DATAPGTO: "Data pagamento", IDPGTO: "ID pagamento", "OBSERVAÇÃO": "Observação" },
    fieldVisibility: { QTD: { field: "TIPOMEDICAO", equals: "MEDIÇÃO VALOR GLOBAL" }, ALTURA: { field: "TIPOMEDICAO", equals: "MEDIÇÃO VALOR UNITÁRIO" }, LARGURA: { field: "TIPOMEDICAO", equals: "MEDIÇÃO VALOR UNITÁRIO" }, IDPGTO: { field: "STATUS", includes: ["PAGO", "ABATIDO"] } },
    fieldDefaults: { IMOVEL: "TODOS" },
    computedFields: { "VALOR TOTAL": { when: { field: "TIPOMEDICAO", equals: "MEDIÇÃO VALOR GLOBAL", then: { multiply: ["VALORUNITARIO", "QTD"], roundInputs: 2 }, else: { multiply: ["ALTURA", "LARGURA", "VALORUNITARIO"] } } } }, sourceSort: { field: "ID", direction: "desc", type: "number" }, editFormVariant: "G49 - HISTÓRICO LINHAS MEDIÇÃO.pa.yaml#EDITARGRUPO_19",
  }),
  stageDemonstratives: Object.freeze({
    title: "GALERIA DE DEMONSTRATIVO ETAPA", screen: "G23- HISTÓRICO DESCRITIVO ETAPA", listName: "DEMONSTRATIVOETAPA", aliases: ["DEMONSTRATIVOETAPA", "DEMONSTRATIVO ETAPA"],
    nativeCard: true, showAttachments: true, recordLabel: "demonstrativo de etapa", fields: ["ATIVIDADEEXECUTADA", "FILIAL", "IMOVEL", "FORNECEDOR", "DATAEXECUTADO", "DATAPREVISTO", "STATUS", "ETAPA", "QTDEXECUTADA", "TOTAL", "PERCENTUAL EXECUTADO", "OBSERVACOESFINALIZACAO", ...AUDIT_FIELDS], filterFields: ["FILIAL", "ATIVIDADEEXECUTADA", "ETAPA", "FORNECEDOR", "STATUS"], defaultFilters: { STATUS: "ATIVIDADE INICIADA" }, filterChoices: { STATUS: ["ATIVIDADE FINALIZADA", "ATIVIDADE INICIADA"] }, fieldAliases: AUDIT_ALIASES,
    fieldTypes: { DATAEXECUTADO: "date", DATAPREVISTO: "date", QTDEXECUTADA: "number", TOTAL: "number", "PERCENTUAL EXECUTADO": "percent" }, fieldLabels: { ATIVIDADEEXECUTADA: "Atividade executada", DATAEXECUTADO: "Data início", DATAPREVISTO: "Data fim", QTDEXECUTADA: "Quantidade executada", TOTAL: "Quantidade total", "PERCENTUAL EXECUTADO": "Andamento", OBSERVACOESFINALIZACAO: "Observações" }, computedFields: { "PERCENTUAL EXECUTADO": { ratio: ["QTDEXECUTADA", "TOTAL"] } }, sourceSort: [{ field: "FILIAL", direction: "asc", type: "text" }, { field: "ATIVIDADEEXECUTADA", direction: "asc", type: "text" }], editFormVariant: "G23- HISTÓRICO DESCRITIVO ETAPA.pa.yaml#Form20_1",
  }),
  constructionStages: Object.freeze({
    title: "GALERIA DE ETAPA OBRA", screen: "G25- HISTÓRICO ETAPA OBRA", listName: "LANCAMENTOOBRA", aliases: ["LANCAMENTOOBRA"],
    nativeCard: true, showAttachments: true, recordLabel: "etapa de obra", recordArticle: "a", fields: ["ETAPA", "FILIAL", "GRUPO DE OBRA", "PERCENTUALEFETUADO", "INÍCIO", "DATA FATAL", "FIM", "STATUS", ...AUDIT_FIELDS], filterFields: ["TIPO", "FILIAL", "ETAPA", "STATUS"], defaultFilters: { TIPO: "ATIVIDADE COMUM", STATUS: "INICIADO" }, filterChoices: { STATUS: ["NÃO INICIADO", "INICIADO", "FINALIZADO"] },
    fieldAliases: { ...AUDIT_ALIASES, "GRUPO DE OBRA": ["Title"], TIPO: ["field_2"], ETAPA: ["field_3"], "INÍCIO": ["field_4"], FIM: ["field_5"], "DATA FATAL": ["DATAFATAL"] }, fieldTypes: { PERCENTUALEFETUADO: "percent", "INÍCIO": "date", "DATA FATAL": "date", FIM: "date" }, fieldLabels: { "GRUPO DE OBRA": "Grupo de obra", PERCENTUALEFETUADO: "Andamento", "INÍCIO": "Data início", "DATA FATAL": "Data fatal", FIM: "Data final" }, sourceSort: [{ field: "FILIAL", direction: "asc", type: "text" }, { field: "INDICE", direction: "asc", type: "number" }], editFormVariant: "E7- EDITAR ETAPA OBRA.pa.yaml#EDITARGRUPO_9",
  }),
  recurringTasks: Object.freeze({
    title: "GALERIA DE TAREFAS RECORRENTES", screen: "HISTORICOTAREFASRECORRENTES", listName: "TAREFASRECORRENTES", aliases: ["TAREFASRECORRENTES"],
    nativeCard: true, showAttachments: true, recordLabel: "tarefa recorrente", recordArticle: "a", searchPlaceholder: "Pesquisar descrição", searchFields: ["TAREFA"],
    fields: ["TAREFA", "ASSOCIAÇÃO", "FORNECEDOR", "FILIAL", "RECORRENCIA", "COBRAR", "PRIORITARIA", "STATUS", "DATA", "DATACRIARNOVAMENTE", "DATAVENCIMENTO", ...AUDIT_FIELDS],
    filterFields: ["FORNECEDOR", "FILIAL", "RECORRENCIA", "COBRAR", "PRIORITARIA", "STATUS", "ASSOCIAÇÃO"], fieldAliases: { ...AUDIT_ALIASES, "ASSOCIAÇÃO": ["ASSOCIA_x00c7__x00c3_O"] },
    fieldLabels: { TAREFA: "Descrição", RECORRENCIA: "Recorrência", PRIORITARIA: "Atividade prioritária", DATA: "Data início", DATACRIARNOVAMENTE: "Data próxima criação", DATAVENCIMENTO: "Data próximo vencimento" },
    fieldTypes: { DATA: "date", DATACRIARNOVAMENTE: "date", DATAVENCIMENTO: "date" }, defaultFilters: { STATUS: "ATIVO" },
    filterChoices: { STATUS: ["ATIVO", "INATIVO"], COBRAR: ["SIM", "NÃO"], PRIORITARIA: ["NÃO PRIORITÁRIA", "ATIVIDADE PRIORITÁRIA", "ATIVIDADE EMERGENCIAL"] },
    sourceSort: null, editFormVariant: "HISTORICOTAREFASRECORRENTES.pa.yaml#Form14_1",
  }),
  delegatedTasks: Object.freeze({
    title: "GALERIA DE TAREFAS DELEGADAS", screen: "G9- HISTÓRICO DELEGACAO", listName: "TAREFASDELEGADAS", aliases: ["TAREFASDELEGADAS", "TAREFAS DELEGADAS"],
    nativeCard: true, showAttachments: true, recordLabel: "tarefa delegada", recordArticle: "a", searchPlaceholder: "Pesquisar descrição ou número da tarefa", searchFields: ["ID 2", "TAREFA"],
    fields: ["TAREFA", "ID 2", "ASSOCIAÇÃO", "FILIAL", "RESPONSÁVEL", "PRIORITÁRIA", "CONCLUÍDO", "RECORRENCIA", "DATAIDENTIFICACAO", "DATA INÍCIO", "DATA FATAL", "DATA CONCLUSAO", "PONTUAÇÃO", "PRAZO", "TEMPO", ...AUDIT_FIELDS],
    filterFields: ["CONCLUÍDO", "ASSOCIAÇÃO", "DIFICULDADE", "PRIORITÁRIA", "DATA FATAL"], multiSelectFilters: ["CONCLUÍDO"], dateFilterFields: ["DATA FATAL"],
    fieldAliases: { ...AUDIT_ALIASES, "ID 2": ["OData__x0049_D2"], "ASSOCIAÇÃO": ["ASSOCIACAO", "ASSOCIA_x00c7__x00c3_O"], "RESPONSÁVEL": ["RESPONS_x00c1_VEL"], "PRIORITÁRIA": ["PRIORIT_x00c1_RIA"], "CONCLUÍDO": ["CONCLU_x00cd_DO"], "DATA FATAL": ["DATAFATAL"], "DATA INÍCIO": ["DATAIN_x00cd_CIO"], "DATA CONCLUSAO": ["DATACONCLUSAO0"] },
    fieldLabels: { "ID 2": "Número da tarefa", RECORRENCIA: "Recorrência", DATAIDENTIFICACAO: "Data identificação", "DATA CONCLUSAO": "Data conclusão" },
    fieldTypes: { DATAIDENTIFICACAO: "date", "DATA INÍCIO": "date", "DATA FATAL": "date", "DATA CONCLUSAO": "date", "PONTUAÇÃO": "number" },
    computedFields: {
      "PONTUAÇÃO": { priorityScore: [
        { field: "DIFICULDADE", weights: { "MUITO ALTA DIFICULDADE": 5, "ALTA DIFICULDADE": 4, "MÉDIA DIFICULDADE": 3, "BAIXA DIFICULDADE": 2, "MUITO BAIXA DIFICULDADE": 1 } },
        { field: "IMPACTO", weights: { "ALTO IMPACTO": 5, "MÉDIO IMPACTO": 3, "BAIXO IMPACTO": 1 } },
        { field: "URGENCIA", weights: { "ALTA URGÊNCIA": 5, "MÉDIA URGÊNCIA": 3, "BAIXA URGÊNCIA": 1 } },
      ] },
      PRAZO: { deadlineNotice: ["DATA FATAL", "DATA CONCLUSAO"] },
      TEMPO: { taskElapsed: ["DATA INÍCIO", "DATAIDENTIFICACAO", "DATA CONCLUSAO"] },
    },
    defaultFilters: { "CONCLUÍDO": ["ATIVIDADE CRIADA", "EM ATENDIMENTO"] }, filterChoices: { "CONCLUÍDO": ["CONCLUÍDO", "EM ATENDIMENTO", "ATIVIDADE CRIADA"], "PRIORITÁRIA": ["ATIVIDADE PRIORITÁRIA", "NÃO PRIORITÁRIA"] },
    sourceSort: [{ field: "PRIORITÁRIA", direction: "asc", type: "text" }, { field: "DATA FATAL", direction: "asc", type: "date" }], editFormVariant: "G9- HISTÓRICO DELEGACAO.pa.yaml#FORM.TAREFA_4",
  }),
});

export function registrationFieldKey(value) {
  return String(value || "").replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
}

export function registrationRawField(fields, name, model) {
  if (model === REGISTRATION_GALLERY_MODELS.notas_fiscais_sefaz && name === "TIPO_FISCAL") return fiscalDocumentType(fields);
  if (model === REGISTRATION_GALLERY_MODELS.notas_fiscais_sefaz && name === 'DATA_EMISSAO'
    && registrationDateKey(fields?.DATA_EMISSAO_ORIGINAL)) return fields.DATA_EMISSAO_ORIGINAL;
  if (model === REGISTRATION_GALLERY_MODELS.dda && name === 'SITUACAO') {
    if (fields?.[DDA_REFUSED_FIELD] === true) return DDA_REFUSED_STATUS;
    if (ddaPaidManually(registrationRawField(fields, 'PGTO_CONFIRMADO', model))) return 'Pago';
  }
  const accepted = [name, ...(model.fieldAliases?.[name] || [])].map(registrationFieldKey);
  return Object.entries(fields || {}).find(([key, value]) => value != null && accepted.includes(registrationFieldKey(key)))?.[1];
}

export function registrationNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let text = String(value ?? "").trim().replace(/R\$|\s/g, "");
  if (!text) return null;
  if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function registrationDateKey(value) {
  const text = String(value ?? "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  const local = text.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s.*)?$/);
  const date = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : local ? `${local[3]}-${local[2]}-${local[1]}` : "";
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : "";
}

export function sortRegistrationRows(rows, model, selectedSort) {
  const selected = selectedSort || model.sourceSort;
  if (!selected) return [...rows];
  const criteria = Array.isArray(selected) ? selected : [selected];
  const sortValue = (row, sort) => {
    const raw = sort.field === "ID" ? row.id : registrationRawField(row.fields, sort.field, model);
    if (sort.type === "number") return registrationNumber(raw);
    if (sort.type === "date") { const date = Date.parse(/^\d{2}\//.test(String(raw)) ? registrationDateKey(raw) : raw); return Number.isFinite(date) ? date : null; }
    return raw == null ? null : String(raw);
  };
  return [...rows].sort((left, right) => {
    for (const sort of criteria) {
      const a = sortValue(left, sort), b = sortValue(right, sort);
      if (a == null || b == null) { if (a != null || b != null) return a == null ? 1 : -1; continue; }
      const comparison = typeof a === "number" ? a - b : a.localeCompare(b, "pt-BR", { numeric: false });
      if (comparison) return sort.direction === "asc" ? comparison : -comparison;
    }
    return 0;
  });
}

function galleryRepository(options) {
  const siteConfig = options.siteConfig || SHAREPOINT_SITES;
  let repository = options.repository;
  if (!repository) {
    if (typeof options.tokenProvider !== "function") throw new TypeError("A consulta SharePoint requer a sessão Microsoft ativa.");
    const fetch = options.fetchImpl || globalThis.fetch;
    repository = createSharePointRepository(createGraphClient(options.tokenProvider, { fetch }), siteConfig, {
      attachmentTransport: createSharePointAttachmentTransport({ tokenProvider: options.tokenProvider, allowedSites: Object.values(siteConfig), fetch }),
    });
  }
  const columnCache = new Map();
  const pendingColumns = new Map();
  const columnsFor = (site, list, { signal } = {}) => {
    const key = `${site}:${list}`;
    if (columnCache.has(key)) return columnCache.get(key);
    const pending = pendingColumns.get(key);
    if (pending && pending.signal === signal) return pending.promise;
    const request = { signal };
    request.promise = Promise.resolve(repository.getColumns?.(site, list, signal ? { signal } : {}) ?? [])
      .then(columns => {
        if (!signal?.aborted) columnCache.set(key, columns);
        return columns;
      })
      .finally(() => { if (pendingColumns.get(key) === request) pendingColumns.delete(key); });
    pendingColumns.set(key, request);
    return request.promise;
  };
  // A frozen repository cannot be the Proxy target when returning adapters
  // for its methods. Forward through an empty facade to preserve invariants.
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (property === 'getSnapshotColumns') return columnsFor;
      if (property === 'getItem' && options.strictSnapshot) return (site, list, id, query, readOptions) =>
        repository.getItem(site, list, id, query, { ...readOptions, restrictedFields: siteConfig[site]?.restReadFields });
      if (property === "getItemsPage") return async (site, list, ...args) => {
        const [page, columns] = await Promise.all([repository.getItemsPage(site, list, ...args), columnsFor(site, list, args[1])]);
        // Financial totals must never silently omit malformed source records.
        // Other galleries retain their existing permissive normalization.
        if (options.strictSnapshot) {
          if (!Array.isArray(page?.items) || typeof page.hasMore !== "boolean"
            || (page.hasMore === false && page.nextLink)) throw new TypeError("Consulta DDA incompleta.");
          for (const item of page.items) {
            if (!item?.fields || typeof item.fields !== "object" || Array.isArray(item.fields)
              || !normalizeGalleryItem(item)) throw new TypeError("Registro DDA inválido.");
          }
        }
        if (page?.hasMore === true && (typeof page.nextLink !== "string" || !page.nextLink)) throw new Error("A paginação da galeria não retornou o próximo cursor.");
        if (!Array.isArray(page?.items)) return page;
        // Preserve collection markers that the deletion service uses to reject incomplete reads.
        if ([page, page.items].some(value => value.complete === false || value.partial || value.truncated)) return page;
        const items = page.items.map(item => {
          // Preserve invalid shapes so the complete-group reader can reject
          // them instead of treating a malformed response as an empty group.
          if (!item?.fields || typeof item.fields !== "object" || Array.isArray(item.fields)) return item;
          const fields = { ...item.fields };
          for (const column of Array.isArray(columns) ? columns : []) {
            if (column.name && column.displayName && Object.hasOwn(fields, column.name) && !Object.hasOwn(fields, column.displayName)) fields[column.displayName] = fields[column.name];
          }
          return { ...item, fields };
        });
        return { ...page, items };
      };
      const value = repository[property];
      return typeof value === "function" ? value.bind(repository) : value;
    },
  });
}

export function createRegistrationGalleryData({ kind, ...options } = {}) {
  const model = REGISTRATION_GALLERY_MODELS[kind];
  if (!model) throw new RangeError("Galeria de cadastro desconhecida.");
  if (model.siteKey) options = { ...options, siteKey: model.siteKey };
  const linkSiteConfig = options.siteConfig || SHAREPOINT_SITES;
  if (model.readTransport) {
    const siteKey = options.siteKey || "personal";
    const sites = options.siteConfig || SHAREPOINT_SITES;
    options = { ...options, siteConfig: { ...sites, [siteKey]: { ...sites[siteKey], readTransport: model.readTransport,
      ...(model.restReadFields ? { restReadFields: model.restReadFields, restExpandSystemFields: model.restExpandSystemFields } : {}),
    } } };
  }
  const repository = model.nativeCard ? galleryRepository({ ...options, strictSnapshot: kind === "dda" }) : options.repository;
  let assetReportService;
  const assetReport = ['asset', 'assetLaunches'].includes(kind) ? {
    async loadAssetReport(id, loadOptions) {
      options.assertSession?.();
      assetReportService ||= import('./asset-report-data.js').then(({ createAssetReportData }) => createAssetReportData({
        repository, siteKey: options.siteKey || 'personal', assertSession: options.assertSession,
      })).catch(error => { assetReportService = null; throw error; });
      return (await assetReportService).loadAssetReport(id, loadOptions);
    },
  } : {};
  const data = createOrdersGalleryData({
    ...options,
    ...(model.nativeCard ? { repository, snapshotColumns: true, preserveSourceOrder: model.sourceSort == null } : {}),
    listAliases: model.aliases,
    listName: model.listName,
    listMissingCode: `registration_${kind}_list_missing`,
  });
  if (!model.nativeCard) return data;
  if (model.readOnly) {
    const readOnlyData = {
      ...assetReport,
      async loadSnapshot(loadOptions) {
        const snapshot = await data.loadSnapshot(loadOptions);
        return Object.freeze({ ...snapshot, rows: Object.freeze(sortRegistrationRows(snapshot.rows, model)) });
      },
      listAttachments: data.listAttachments,
      downloadAttachment: data.downloadAttachment,
      ...(kind === 'notas_fiscais_sefaz' ? {
        async downloadDocument(rawUrl, downloadOptions = {}) {
          options.assertSession?.();
          const site = (options.siteConfig || SHAREPOINT_SITES)[model.siteKey];
          let path;
          try {
            const url = new URL(rawUrl);
            path = decodeURIComponent(url.pathname);
            if (url.protocol !== 'https:' || url.hostname !== site.host || url.port || url.username || url.password
              || !path.startsWith(`${site.path}/`) || /[\\\u0000-\u001f]/.test(path)
              || path.split('/').some(segment => segment === '.' || segment === '..')) throw new Error();
          } catch { throw new RangeError('O endereço do documento SEFAZ é inválido.'); }
          const transport = createSharePointAttachmentTransport({ tokenProvider: options.tokenProvider,
            allowedSites: [site], fetch: options.fetchImpl || globalThis.fetch });
          // The shared transport rejects encoded path separators. Preserve only
          // validated slashes while encoding filename spaces and OData quotes.
          const resourcePath = encodeURIComponent(path.replaceAll("'", "''")).replaceAll('%2F', '/');
          const result = await transport.request(site, `/_api/web/GetFileByServerRelativePath(decodedurl='${resourcePath}')/$value`,
            { ...downloadOptions, method: 'GET', responseType: 'blob', permission: 'read' });
          options.assertSession?.();
          return result;
        },
      } : {}),
      ...(kind === 'dda' ? { loadItem: data.loadItem, ...ddaReportActions() } : {}),
    };
    if (kind !== 'notas_fiscais_sefaz') return Object.freeze(readOnlyData);
    const fiscalSites = { ...options.siteConfig, company: {
      ...options.siteConfig.company, writeTransport:'rest', restReadFields:[],
    } };
    const fiscalRepository = galleryRepository({ ...options, siteConfig:fiscalSites });
    const proposalOptions = {
      repository:fiscalRepository, fiscalData:readOnlyData, siteConfig:fiscalSites,
      tokenProvider:options.tokenProvider, assertSession:options.assertSession,
      accountKey:options.accountKey, userEmail:options.userEmail,
    };
    return Object.freeze({
      ...readOnlyData,
      orderLink:createNfeOrderLink({ repository:fiscalRepository, assertSession:options.assertSession }),
      proposal:createNfeProposalData(proposalOptions),
      provisionProposal:createNfeProposalData({ ...proposalOptions, provision:true }),
    });
  }
  const filters = createRegistrationGalleryFilterData({ repository, siteKey: options.siteKey || "personal", kind });
  // Lists without an extracted edit form use only the model's proven fields
  // with their real SharePoint metadata in the metadata editor.
  let editorPromise;
  const siteKey = options.siteKey || 'personal';
  const { saveFromFinance: syncPayslipAmounts } = createWeeklyPayslipRecord({ repository, siteKey,
    assertSession: options.assertSession, loadLogo: options.loadHoleriteLogo
      || (input => loadWeeklyPayslipLogo({ ...input, fetchImpl: options.fetchImpl })) });
  const descriptionEditor = kind === 'provisionDescription'
    ? createProvisionDescriptionEditor({ repository, siteKey, assertSession: options.assertSession, syncPayslipAmounts }) : null;
  function metadataEditor() {
    return editorPromise ||= import("./gallery-record-data.js").then(({ createGalleryRecordData }) => {
      // Editor refreshes and gallery filter selections have independent request
      // generations: opening an editor must not cancel a visible filter load.
      const editorFilters = createRegistrationGalleryFilterData({ repository, siteKey: options.siteKey || "personal", kind });
      const editorRepository = new Proxy(Object.create(null), {
        get(_target, property) {
          if (property === "getColumns") return async (...args) => {
            const progress = createAcquisitionProgress(args[2], ['columns', 'catalogs'], options.assertSession);
            const columns = await repository.getColumns(...args);
            progress.step('columns');
            // The provision parent's Title is an idempotency token; display
            // labels must not grant fields outside its proven internal names.
            const allowed = (Array.isArray(columns) ? columns : []).filter(column => model.metadataEditorFields.some(field =>
              (kind === "provisionDescription" ? [column.name] : [column.name, column.displayName])
                .some(name => registrationFieldKey(name) === registrationFieldKey(field))));
            if (kind === 'investment' && allowed.some(column => registrationFieldKey(column.name) === 'instituicao')) {
              const institutions = await editorFilters.loadFilterOptions('INSTITUICAO', { refresh: true, signal: args[2]?.signal });
              progress.step('catalogs');
              const choices = institutions.map(option => option.value);
              return allowed.map(column => registrationFieldKey(column.name) === 'instituicao'
                ? { ...column, choice: { choices, allowTextEntry: false, allowMultipleValues: false } } : column);
            }
            if (['institution', 'investment_type', 'profitability'].includes(kind)) {
              progress.step('catalogs');
              return allowed.map(column => {
                const field = registrationFieldKey(column.name);
                const choices = field === 'status' ? ['ATIVO', 'INATIVO']
                  : kind === 'investment_type' && field === 'tipo' ? ['RENDA FIXA', 'RENDA VARIÁVEL'] : null;
                return choices ? { ...column, choice: { choices, allowTextEntry: false, allowMultipleValues: false } } : column;
              });
            }
            if (kind !== "provisionDescription") { progress.step('catalogs'); return allowed; }
            const catalogFields = ['filial', 'fornecedor', 'formapgto'];
            const editable = allowed.filter(column => !column.readOnly && !column.hidden);
            const fields = catalogFields.filter(field => editable.some(column => registrationFieldKey(column.name) === field));
            const hasStatus = editable.some(column => registrationFieldKey(column.name) === 'status');
            const totalCatalogs = fields.length + Number(hasStatus);
            let completedCatalogs = 0;
            const catalogs = await Promise.all(fields.map(async field => {
              const entries = await editorFilters.loadFilterOptions(field, { refresh: true, signal: args[2]?.signal });
              progress.units('catalogs', ++completedCatalogs, totalCatalogs, 'catálogos');
              return [field, entries];
            }));
            const optionsByField = new Map(catalogs.map(([field, entries]) => [field, entries.map(entry => entry.value)]));
            if (hasStatus) {
              optionsByField.set('status', await loadProvisionDescriptionStatusOptions({
                repository, siteKey: options.siteKey || 'personal', signal: args[2]?.signal,
              }));
              progress.units('catalogs', ++completedCatalogs, totalCatalogs, 'catálogos');
            }
            progress.step('catalogs');
            return allowed.map(column => {
              const choices = optionsByField.get(registrationFieldKey(column.name));
              return choices ? { ...column, choice: {
                choices, allowTextEntry: false, allowMultipleValues: false,
                preserveCurrentValue: true,
                filterableInEdit: catalogFields.includes(registrationFieldKey(column.name)),
              } } : column;
            });
          };
          const value = repository[property];
          return typeof value === "function" ? value.bind(repository) : value;
        },
      });
      const editor = createGalleryRecordData({ repository: editorRepository, siteKey: options.siteKey || "personal", listName: model.listName, listAliases: model.aliases, metadataOnly: true,assertSession:options.assertSession,
        readOnlyEditFields: model.readOnlyEditFields || [],
        ...(model.metadataEditorEntity ? { entity: model.metadataEditorEntity } : {}),
        ...(descriptionEditor ? {persistEdit:descriptionEditor.save} : {}),
        async resolveList(signal) {
          const list = await repository.resolveList(options.siteKey || "personal", model.aliases, signal ? { signal } : {});
          if (list?.status !== "resolved" || !list.id) throw new Error(`A lista ${model.listName} não está disponível nesta conta SharePoint.`);
          return list;
        },
      });
      return kind === 'financial_movement' ? createFinancialMovementEditor(editor, { repository,
        siteKey: options.siteKey || 'personal', assertSession: options.assertSession }) : editor;
    });
  }
  function ddaReportActions() {
    const siteKey = options.siteKey || 'personal';
    const siteConfig = { ...options.siteConfig, [siteKey]: {
      ...options.siteConfig[siteKey], readTransport: 'rest', writeTransport: 'rest',
      restReadFields: [], restExpandSystemFields: false,
    } };
    const writeOptions = { repository: galleryRepository({ ...options, siteConfig }), siteKey, assertSession: options.assertSession };
    const linkOptions = { ...writeOptions, repository: galleryRepository({ ...options, siteConfig: linkSiteConfig }) };
    const launchGroups = createLaunchClusterData(writeOptions);
    return {
      provisionLink: createDdaProvisionLink({
        ...linkOptions, directRepository: writeOptions.repository,
        loadOrderOptions: createSicoobOrderLink({ ...writeOptions, loadLaunchGroup: launchGroups.loadGroup }).loadOptions,
        loadLaunchGroup: launchGroups.loadGroup,
      }),
      unlinkedReview: createDdaUnlinkedReview(writeOptions),
      rejectDda: createDdaRefusal(writeOptions),
      prioritizeDda: createDdaPriority(writeOptions),
    };
  }
  function financialMovementOrderLink() {
    const siteKey = options.siteKey || 'personal';
    // Obtain the movement's ETag from the same transport that uses it.
    const siteConfig = { ...linkSiteConfig, [siteKey]: { ...linkSiteConfig[siteKey],
      readTransport:'rest', writeTransport:'rest', restReadFields:[], restExpandSystemFields:false,
    } };
    return createSicoobOrderLink({ repository:galleryRepository({ ...options, siteConfig }), orderRepository:repository,
      siteKey, assertSession:options.assertSession });
  }
  return Object.freeze({ ...data,
    ...assetReport,
    ...filters,
    ...(kind === 'asset' ? {
      syncDepreciation: createAssetDepreciationSync({ repository, assertSession: options.assertSession }),
    } : {}),
    ...(kind === 'financial_movement' ? { getFilterSource: () => null, orderLink:financialMovementOrderLink() } : {}),
    ...(descriptionEditor ? { loadDescriptionGroup: (id, loadOptions) => loadDescriptionGroupWithProgress({
      repository, siteKey: options.siteKey || 'personal', normalizeItem: normalizeGalleryItem,
      assertSession: options.assertSession || (() => {}),
    }, id, loadOptions) } : {}),
    ...(kind === "recurringTasks" ? { getFilterPolicy(field) {
      if (registrationFieldKey(field) !== "fornecedor") return null;
      const email = String(options.userEmail || "").trim().toLowerCase();
      return { disabled: email !== "bernardonotini@energeticabr.com", defaultValue: email === "arthurmarcos@energeticabr.com" ? "ARTHUR MARCOS SILVA ROCHA" : "" };
    } } : {}),
    ...(model.editFormVariant ? { loadEditor: async (id, loadOptions = {}) => {
      if (loadOptions.formVariantId && loadOptions.formVariantId !== model.editFormVariant) throw new Error("O formulário solicitado não pertence a esta galeria.");
      return data.loadEditor(id, { ...loadOptions, formVariantId: model.editFormVariant });
    } } : {}),
    ...(model.metadataEditorFields ? {
      loadEditor: async (id, options) => (await metadataEditor()).loadEditor(id, options),
      saveEditor: async (context, fields, saveOptions) => (await metadataEditor()).saveEditor(context, fields, saveOptions),
      deleteItem: async (id, options) => (await metadataEditor()).deleteItem(id, options),
    } : {}),
    async loadSnapshot(loadOptions) {
      const snapshot = await data.loadSnapshot(loadOptions);
      const rows = model.sourceSort ? sortRegistrationRows(snapshot.rows, model)
        : snapshot.rows;
      return Object.freeze({ ...snapshot, rows: Object.freeze(rows) });
    },
  });
}
