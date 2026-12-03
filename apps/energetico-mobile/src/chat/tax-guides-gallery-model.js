export function taxGuideStatus(row) {
  return String(row?.fields?.STATUS ?? '').trim().toUpperCase();
}

export const TAX_GUIDES_GALLERY_MODEL = Object.freeze({
  title: 'GALERIA INSS E FGTS', listName: 'GUIASINSSFGTS', aliases: ['GUIASINSSFGTS'],
  nativeCard: true, showAttachments: true, allowCreate: false, recordActions: ['edit'],
  recordLabel: 'guia', recordArticle: 'a', searchPlaceholder: 'Pesquisar tipo, status, filial ou competência',
  sourceNotice: 'Duas solicitações mensais para a filial 004 - EDIFÍCIO XAVANTE, com vencimento dia 20 e competência no dia 20 do mês anterior. Pelo lápis, preencha o valor e submeta o anexo da guia.',
  fields: ['TIPO', 'VENCIMENTO', 'COMPETENCIA', 'FILIAL', 'VALOR', 'STATUS'],
  filterFields: ['TIPO', 'COMPETENCIA', 'FILIAL', 'STATUS'], dateFilterFields: ['COMPETENCIA'],
  metadataEditorFields: ['VENCIMENTO', 'COMPETENCIA', 'FILIAL', 'VALOR', 'TIPO', 'STATUS'],
  metadataEditorEntity: { id: 'tax-guides', title: 'Guias INSS e FGTS', siteKey: 'personal', immutableFields: [], messageFields: [] },
  readOnlyEditFields: ['COMPETENCIA', 'FILIAL', 'TIPO'],
  fieldLabels: { TIPO: 'Tipo', VENCIMENTO: 'Data vencimento', COMPETENCIA: 'Data competência', FILIAL: 'Filial', VALOR: 'Valor', STATUS: 'Status' },
  fieldTypes: { VENCIMENTO: 'date', COMPETENCIA: 'date', VALOR: 'currency' },
  fieldDefaults: { VENCIMENTO: 'A informar', VALOR: 'A informar' },
  sourceSort: [{ field: 'COMPETENCIA', direction: 'desc', type: 'date' }, { field: 'FILIAL', direction: 'asc', type: 'text' }, { field: 'TIPO', direction: 'asc', type: 'text' }],
});
