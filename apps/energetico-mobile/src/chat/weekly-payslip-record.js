import { validateAttachment } from '../../../../portal/data/attachments.js';
import { filterPayrollRows, isThirteenthPayslip, thirteenthPayslipPeriod, payrollGalleryDay,
  PAYSLIP_ACCOUNTING_MONTH_FIELD, PAYSLIP_ACCOUNTING_MONTH_PATTERN } from './payroll-gallery-filters.js';
import { weeklyPayslipLines, weeklyPayslipTotal } from './weekly-payslip-lines.js';
import { createWeeklyPayslipProvisionSync } from './weekly-payslip-provision-sync.js';
import { formatPayslipCpf, normalizePayslipCpf, weeklyPayslipSignatureSelection } from './weekly-payslip-signature.js';
import { normalizeRecipientEmail, normalizeRecipientPhone } from './weekly-payslip-contact.js';

const signedTypes = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const mimeFor = name => Object.hasOwn(signedTypes, name.split('.').at(-1)) ? signedTypes[name.split('.').at(-1)] : '';
const asBlob = (bytes, type) => new Blob([bytes], { type });
const weeklySignedName = stem => `${stem}-assinado-semanal.pdf`;
const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('');
const identity = fields => ({ supplier: String(fields.FORNECEDOR ?? ''), branch: String(fields.FILIAL ?? ''), date: payrollGalleryDay(fields.DATA_PAGAMENTO) });
const version = row => String(row?.eTag || row?.['@odata.etag'] || row?.['odata.etag'] || '').trim();
const sameIdentity = (a, b) => a.supplier === b.supplier && a.branch === b.branch && a.date === b.date;
const SIGNED_BATCH_LIMIT = 50 * 1024 * 1024;
const pdfLayoutVersion = 3;
const digitalLayout = `single-copy-a4-employee-v${pdfLayoutVersion}`;
const supplierCpfFields = ['CPF', 'DOCUMENTOFORNECEDOR', 'TIPODOCUMENTO'];
const supplierContactFields = ['TELEFONECONTATO', 'TELEFONE', 'EMAIL'];
const supplierContacts = fields => ({
  phone: String(fields.TELEFONECONTATO ?? '').trim() || String(fields.TELEFONE ?? '').trim(),
  email: String(fields.EMAIL ?? '').trim(),
});
const supplierDocumentType = fields => String(fields.TIPODOCUMENTO ?? '').trim().toUpperCase();
const registeredCpf = fields => normalizePayslipCpf(fields.CPF)
  || (!supplierDocumentType(fields) || supplierDocumentType(fields) === 'CPF' ? normalizePayslipCpf(fields.DOCUMENTOFORNECEDOR) : '');
export async function loadWeeklyPayslipLogo({ signal, fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl(new URL('../../../../assets/logo-energetica-oficial.png', import.meta.url), { signal });
  if (!response.ok) throw new Error('Não foi possível carregar a logo do holerite.');
  return new Uint8Array(await response.arrayBuffer());
}
const SOURCE_FIELDS = ['IDFORNECEDOR', 'FORNECEDOR', 'FILIAL', 'DATA_PAGAMENTO', 'SEMANA_INICIO', 'SEMANA_FIM', 'RUBRICAS', 'TOTAL',
  'TOTAL_JA_PAGO', 'TOTAL_PROVISOES', 'PROVISOES', 'IDFOLHA', 'PRODUTO', 'ETAPA', 'Title', 'OPERACAO', 'HOLERITE_REVISAO'];
const snapshot = fields => JSON.stringify(SOURCE_FIELDS.map(key => fields[key] ?? null));
const safeAttachmentName = name => typeof name === 'string' && name.length > 0 && name.length <= 400
  && !/[\\/\u0000-\u001f]/.test(name) && name !== '.' && name !== '..';

function generatedAttachment(name, stem, kind, extension = '[a-z]+') {
  const prefix = `${stem}-${kind}-`;
  return typeof name === 'string' && name.startsWith(prefix)
    && new RegExp(`^[a-f0-9]{64}\\.${extension}$`).test(name.slice(prefix.length));
}

function parseRevision(fields) {
  try { return JSON.parse(fields.HOLERITE_REVISAO || 'null'); }
  catch { return null; }
}

function digitalDocument(fields, name) {
  const draft = parseRevision(fields)?.digitalDocument;
  const stem = name.slice(0, -4);
  if (!generatedAttachment(draft?.pdf, stem, 'digital', 'pdf')) return null;
  return { ...draft, signed: generatedAttachment(draft.signed, stem, 'digital-assinado', 'pdf') ? draft.signed : null };
}
function signedFileHeader(type, bytes) {
  const data = new Uint8Array(bytes);
  const ascii = new TextDecoder('ascii').decode(data);
  if (type === 'application/pdf') return ascii.startsWith('%PDF-');
  if (type === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (type === 'image/png') return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => data[index] === byte);
  return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
}

export function weeklyPayslipName(fields) {
  const week = String(fields?.SEMANA_INICIO ?? '').slice(0, 10);
  const supplier = String(fields?.IDFORNECEDOR ?? '');
  const key = `${week}-${supplier}`;
  if (!/^\d{4}-\d{2}-\d{2}-[1-9]\d*$/.test(key)) return '';
  if (fields?.CHAVE === key) return `Holerite-${key}.pdf`;
  const day = payrollGalleryDay(fields?.DATA_PAGAMENTO);
  const manual = `manual-${day}-${supplier}`;
  const settlement = `manual-acerto-13-${day}-${supplier}`;
  if (day && fields?.CHAVE === settlement) return `Holerite-${settlement}.pdf`;
  return day && fields?.CHAVE === manual ? `Holerite-${manual}.pdf` : '';
}

function revision(fields, name) {
  if (!fields.HOLERITE_REVISAO) return null;
  try {
    const { supplier, branch, date, pdf, lines, total, removed, labels } = parseRevision(fields);
    const stem = name.slice(0, -4);
    if (typeof supplier === 'string' && supplier && typeof branch === 'string' && branch && date && payrollGalleryDay(date) === date
      && (pdf === name || generatedAttachment(pdf, stem, 'revisao', 'pdf'))) {
      const attachments = Array.isArray(labels) ? labels.filter(entry => Array.isArray(entry)
        && generatedAttachment(entry[0], stem, 'anexo') && safeAttachmentName(entry[1])) : [];
      return { supplier, branch, date, pdf, lines: Array.isArray(lines) && Number.isFinite(total) ? lines : undefined, total,
        removed: Array.isArray(removed) ? removed.filter(safeAttachmentName) : [], labels: attachments };
    }
  } catch { /* A malformed revision never selects an unverified attachment. */ }
  return null;
}

export function weeklyPayslipDisplay(fields, name) {
  const saved = name && revision(fields, name);
  const digital = name && digitalDocument(fields, name);
  let rubrics = [];
  try { rubrics = weeklyPayslipLines(saved?.lines ?? JSON.parse(fields.RUBRICAS || '[]')); }
  catch { /* A legacy record without readable rubrics can still show its total and PDF. */ }
  let digitalAmounts;
  if (digital) {
    try {
      const lines = weeklyPayslipLines(digital.lines);
      digitalAmounts = { digitalPayslipRubrics: lines, digitalPayslipTotal: weeklyPayslipTotal(lines) };
    }
    catch { /* Use the recorded rubrics if the digital document cannot be read. */ }
  }
  const salaryUnitValue = (digitalAmounts?.digitalPayslipRubrics ?? rubrics).find(line => line.rubrica === 'salary')?.unitValue;
  return { rubrics, ...(salaryUnitValue ? { salaryUnitValue } : {}), ...(digital ? { digitalPayslipPdf: digital.pdf } : {}),
    ...digitalAmounts,
    ...(saved ? { FORNECEDOR: saved.supplier, FILIAL: saved.branch, DATA_PAGAMENTO: saved.date,
    ...(saved.lines ? { TOTAL: saved.total } : {}) } : {}),
    ...(digital?.signedDeleted === true ? { digitalPayslipSignedDeleted: true } : {}) };
}

export function createWeeklyPayslipRecord({ repository, siteKey, resolveList, assertSession = () => {},
  loadLogo = loadWeeklyPayslipLogo, onSaved = () => {}, assertDateAvailable = () => {} }) {
  const contexts = new WeakMap();
  const finances = createWeeklyPayslipProvisionSync({ repository, siteKey, assertSession });
  const check = signal => { assertSession(); signal?.throwIfAborted(); };
  let supplierList;

  async function readSupplierRegistration(fields, signal, restrictedFields = supplierCpfFields) {
    check(signal);
    const id = String(fields.IDFORNECEDOR ?? '');
    if (!/^[1-9]\d{0,14}$/.test(id)) throw new Error('O holerite não informa o ID do colaborador.');
    supplierList ||= await repository.resolveList(siteKey, ['FORNECEDORES'], { signal });
    check(signal);
    if (!supplierList?.id) {
      supplierList = undefined;
      throw new Error('A lista FORNECEDORES não foi encontrada.');
    }
    const item = await repository.getItem(siteKey, supplierList.id, id, '', {
      restrictedFields, includeVersion: true, signal,
    });
    check(signal);
    if (String(item?.id) !== id || !item.fields) throw new Error('O cadastro do colaborador não foi encontrado.');
    return item;
  }

  async function loadPayslipContact(row, { signal } = {}) {
    return supplierContacts((await readSupplierRegistration(row, signal, supplierContactFields)).fields);
  }

  async function loadPayslipContacts(rows, { signal } = {}) {
    const suppliers = [...new Map(rows.filter(row => row.IDFORNECEDOR)
      .map(row => [String(row.IDFORNECEDOR), row])).values()];
    const contacts = new Map();
    for (let start = 0; start < suppliers.length; start += 4) {
      check(signal);
      await Promise.all(suppliers.slice(start, start + 4).map(async row => {
        try {
          contacts.set(String(row.IDFORNECEDOR), await loadPayslipContact(row, { signal }));
        } catch {
          check(signal);
        }
      }));
    }
    return contacts;
  }

  async function savePayslipContact(row, kind, input, previous, { signal, clear = false } = {}) {
    check(signal);
    if (!['phone', 'email'].includes(kind)) throw new Error('Tipo de contato inválido.');
    const raw = String(input ?? '').trim();
    const normalized = kind === 'phone' ? normalizeRecipientPhone(raw) : normalizeRecipientEmail(raw);
    const deleting = clear === true && raw === '';
    if (!normalized && !deleting) throw new Error(kind === 'phone' ? 'Informe um telefone válido com DDD.' : 'Informe um e-mail válido.');
    const value = deleting ? '' : kind === 'email' || normalized.startsWith('55') ? normalized : `+${normalized}`;
    const id = String(row.id ?? '');
    if (!/^[1-9]\d{0,14}$/.test(id)) throw new Error('Holerite inválido.');
    const list = await resolveList('HOLERITE');
    const current = await repository.getItem(siteKey, list.id, id, '', {
      restrictedFields: ['IDFORNECEDOR', 'SITUACAO'], signal,
    });
    check(signal);
    if (String(current?.id) !== id || current.fields?.SITUACAO !== 'FECHADO'
      || String(current.fields.IDFORNECEDOR ?? '') !== String(row.IDFORNECEDOR ?? ''))
      throw new Error('O vínculo do fornecedor mudou. Atualize a galeria.');
    const supplier = await readSupplierRegistration(row, signal, supplierContactFields);
    const contacts = supplierContacts(supplier.fields);
    if (contacts[kind] === value) return contacts;
    if (contacts[kind] !== previous) throw new Error('O contato mudou no cadastro. Reabra a edição para conferir.');
    const eTag = version(supplier);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão do cadastro do fornecedor.');
    const field = kind === 'phone' ? 'TELEFONECONTATO' : 'EMAIL';
    const patch = { [field]: value };
    // Clear the legacy phone too, since it would otherwise become the active contact again.
    if (deleting && kind === 'phone' && String(supplier.fields.TELEFONE ?? '').trim()) patch.TELEFONE = '';
    let failure;
    try {
      await repository.updateItem(siteKey, supplierList.id, supplier.id, patch, { eTag, signal });
    } catch (error) { failure = error; }
    const confirmed = await loadPayslipContact(row, { signal });
    if (confirmed[kind] === value) return confirmed;
    if (confirmed[kind] !== previous) throw new Error('O contato mudou no cadastro. Reabra a edição para conferir.');
    throw failure || new Error('Não foi possível confirmar o contato no cadastro do fornecedor.');
  }

  async function ensureSupplierCpf(fields, input, signal) {
    const item = await readSupplierRegistration(fields, signal);
    const stored = registeredCpf(item.fields);
    const cpf = normalizePayslipCpf(input);
    if (input != null && !cpf) throw new Error('Informe um CPF válido para o colaborador.');
    if (stored) {
      if (cpf && cpf !== stored) throw new Error('O CPF já foi preenchido no cadastro. Reabra Documento para usar o CPF cadastrado.');
      return stored;
    }
    if (!cpf) throw new Error('Informe o CPF do colaborador em Documento para gerar o holerite.');
    const eTag = version(item);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão do cadastro do colaborador.');
    const type = supplierDocumentType(item.fields);
    const hasOtherDocument = (type && type !== 'CPF') || String(item.fields.DOCUMENTOFORNECEDOR ?? '').trim();
    const patch = hasOtherDocument
      ? { CPF: formatPayslipCpf(cpf) }
      : { TIPODOCUMENTO: 'CPF', DOCUMENTOFORNECEDOR: formatPayslipCpf(cpf) };
    let failure;
    try {
      await repository.updateItem(siteKey, supplierList.id, item.id, patch, { eTag, signal });
    } catch (error) { failure = error; }
    const confirmed = registeredCpf((await readSupplierRegistration(fields, signal)).fields);
    if (confirmed === cpf) return cpf;
    if (confirmed) throw new Error('O CPF mudou no cadastro. Reabra Documento para usar o CPF cadastrado.');
    throw failure || new Error('Não foi possível confirmar o CPF no cadastro do colaborador.');
  }

  async function read(row, signal, list) {
    check(signal);
    const id = String(row?.id || '');
    if (!/^[1-9]\d{0,14}$/.test(id)) throw new RangeError('Holerite inválido.');
    list ||= await resolveList('HOLERITE');
    check(signal);
    const current = await repository.getItem(siteKey, list.id, id, '$expand=fields', { signal, includeVersion: true });
    check(signal);
    if (String(current?.id || '') !== id || current.fields?.SITUACAO !== 'FECHADO')
      throw new Error('Este holerite ainda não está fechado.');
    const name = weeklyPayslipName(current.fields);
    if (!name || name !== row.pdfFileName) throw new Error('O PDF do holerite não foi identificado. Atualize a galeria.');
    return { list, id, current, name, stem: name.slice(0, -4) };
  }

  async function listFiles(target, signal) {
    check(signal);
    const files = await repository.listAttachments(siteKey, target.list.id, target.id, { signal, requireCollection: true });
    check(signal);
    if (!Array.isArray(files)) throw new Error('Não foi possível consultar os anexos do holerite.');
    return files.map(file => ({ ...file, name: file.name ?? file.fileName }));
  }

  async function fileBlob(target, name, type, options = {}) {
    check(options.signal);
    const value = await repository.downloadAttachment(siteKey, target.list.id, target.id, name, options);
    check(options.signal);
    if (!(value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)))
      throw new Error('O arquivo não foi retornado pelo SharePoint.');
    return asBlob(value, type);
  }

  function revisionForPeriod(target, { expectedDate, expectedThirteenth, expectedThirteenthPeriod, expectedFilters } = {}) {
    const fields = target.current.fields;
    const saved = revision(fields, target.name);
    if (expectedDate && (saved?.date || payrollGalleryDay(fields.DATA_PAGAMENTO)) !== expectedDate)
      throw new Error('A data deste holerite mudou. Atualize a galeria.');
    if (expectedThirteenth !== undefined || expectedThirteenthPeriod || expectedFilters) {
      const row = { ...fields, id: target.id, ...weeklyPayslipDisplay(fields, target.name) };
      if (expectedThirteenth !== undefined && isThirteenthPayslip(row) !== expectedThirteenth)
        throw new Error('As rubricas deste holerite mudaram. Atualize o relatório.');
      if (expectedThirteenthPeriod && thirteenthPayslipPeriod(row) !== expectedThirteenthPeriod)
        throw new Error('O grupo deste recibo mudou. Atualize o relatório.');
      if (expectedFilters && !filterPayrollRows('HOLERITE', [row], expectedFilters).length)
        throw new Error('Este holerite deixou de corresponder aos filtros. Atualize o relatório.');
    }
    return saved;
  }

  async function downloadPayslip(row, options = {}) {
    const target = await read(row, options.signal);
    const saved = revisionForPeriod(target, options);
    const files = await listFiles(target, options.signal);
    const original = saved?.pdf || target.name;
    const name = files.some(file => file.name === original) ? original : digitalDocument(target.current.fields, target.name)?.pdf || original;
    if (files.filter(file => file.name === name).length !== 1)
      throw new Error('O PDF do holerite não foi encontrado nos anexos deste registro.');
    const pdf = await fileBlob(target, name, 'application/pdf', { signal: options.signal, onProgress: options.onProgress });
    if (await pdf.slice(0, 5).text() !== '%PDF-') throw new Error('O arquivo do holerite não é um PDF válido.');
    check(options.signal);
    return pdf;
  }

  function editableFiles(target, files) {
    const saved = revision(target.current.fields, target.name);
    const digital = digitalDocument(target.current.fields, target.name);
    const removed = new Set(saved?.removed);
    const labels = new Map(saved?.labels);
    return files.filter(({ name }) => safeAttachmentName(name) && name !== target.name && name !== saved?.pdf
      && !generatedAttachment(name, target.stem, 'revisao', 'pdf')
      && !generatedAttachment(name, target.stem, 'digital', 'pdf')
      && (!generatedAttachment(name, target.stem, 'digital-assinado', 'pdf') || name === digital?.signed || removed.has(name))
      && (!generatedAttachment(name, target.stem, 'anexo') || labels.has(name)))
      .map(({ name, size, uploadedAt }) => ({ name, label: labels.get(name) || name, size, uploadedAt, removed: removed.has(name),
        signed: generatedAttachment(name, target.stem, 'digital-assinado', 'pdf') || name === weeklySignedName(target.stem)
          || (generatedAttachment(name, target.stem, 'assinado') && !!mimeFor(name)) }));
  }

  const visibleFiles = (target, files) => editableFiles(target, files).filter(file => !file.removed);

  function signedFiles(target, files) {
    return visibleFiles(target, files).filter(file => file.signed)
      .map(({ name, size, uploadedAt }) => ({ name, size, uploadedAt }));
  }

  async function listSignedPayslips(row, options = {}) {
    const target = await read(row, options.signal);
    if (options.expectedDate || options.expectedThirteenth !== undefined || options.expectedThirteenthPeriod || options.expectedFilters) revisionForPeriod(target, options);
    return signedFiles(target, await listFiles(target, options.signal));
  }

  async function listPayslipPreviewFiles(row, options = {}) {
    const target = await read(row, options.signal);
    return visibleFiles(target, await listFiles(target, options.signal));
  }

  async function deleteSignedPayslip(row, attachment, { signal } = {}) {
    const name = attachment?.name;
    let target = await read(row, signal);
    if (name !== weeklySignedName(target.stem) && !generatedAttachment(name, target.stem, 'digital-assinado', 'pdf')
      && !(generatedAttachment(name, target.stem, 'assinado') && mimeFor(name)))
      throw new Error('A via assinada não pertence a este holerite.');

    let files = await listFiles(target, signal);
    function stillSelected() {
      const matches = files.filter(file => file.name === name);
      if (!matches.length) return false;
      const [file] = matches;
      if (matches.length !== 1 || !signedFiles(target, files).some(signed => signed.name === name)
        || file.size !== attachment.size || file.uploadedAt !== attachment.uploadedAt)
        throw new Error('A via assinada mudou. Reabra o documento para conferir o arquivo.');
      return true;
    }

    if (!stillSelected()) return signedFiles(target, files);
    const draft = digitalDocument(target.current.fields, target.name);
    if (draft && !draft.signedDeleted) {
      // Set the pending label before deletion. Existing signed attachments still count as sent.
      target = await writeDigitalDocument(target, row, { ...draft, signedDeleted: true }, signal);
      files = await listFiles(target, signal);
      if (!stillSelected()) { onSaved(); return signedFiles(target, files); }
    }

    check(signal);
    let failure;
    try { await repository.deleteAttachment(siteKey, target.list.id, target.id, name); }
    catch (error) { failure = error; }
    const fresh = await read(row, signal, target.list);
    files = await listFiles(fresh, signal);
    if (files.some(file => file.name === name))
      throw failure || new Error('O SharePoint ainda não confirmou a exclusão da via assinada.');

    onSaved();
    return signedFiles(fresh, files);
  }

  async function downloadSignedPayslip(row, attachment, options = {}) {
    const target = await read(row, options.signal);
    const matches = signedFiles(target, await listFiles(target, options.signal)).filter(file => file.name === attachment?.name);
    if (matches.length !== 1) throw new Error('A via assinada não foi encontrada neste holerite.');
    return verifiedSignedBlob(target, matches[0].name, options);
  }

  async function verifiedSignedBlob(target, name, options) {
    const blob = await fileBlob(target, name, mimeFor(name), options);
    if (name === weeklySignedName(target.stem)) {
      if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('A via assinada não é um PDF válido.');
      check(options.signal);
      return blob;
    }
    const expected = name.match(/([a-f0-9]{64})\.[a-z]+$/)?.[1];
    if (await sha256(await blob.arrayBuffer()) !== expected) throw new Error('Não foi possível verificar o conteúdo da via assinada.');
    check(options.signal);
    return blob;
  }

  async function* downloadSignedPayslips(row, options = {}) {
    const { signal } = options;
    const target = await read(row, signal);
    revisionForPeriod(target, options);
    const files = signedFiles(target, await listFiles(target, signal));
    files.sort((a, b) => (Date.parse(a.uploadedAt) || 0) - (Date.parse(b.uploadedAt) || 0) || a.name.localeCompare(b.name));
    const names = new Set();
    for (const { name } of files) {
      if (names.has(name)) throw new Error('A via assinada tem mais de um anexo com o mesmo nome.');
      names.add(name);
      yield { name, blob: await verifiedSignedBlob(target, name, { signal }) };
    }
  }

  async function downloadPayslipAttachment(row, attachment, options = {}) {
    const target = await read(row, options.signal);
    const matches = visibleFiles(target, await listFiles(target, options.signal)).filter(file => file.name === attachment?.name);
    if (matches.length !== 1) throw new Error('O anexo não foi encontrado neste holerite.');
    const { name } = matches[0];
    const blob = await fileBlob(target, name, mimeFor(name.toLowerCase()) || 'application/octet-stream', options);
    for (const kind of ['assinado', 'anexo', 'digital-assinado']) {
      if (!generatedAttachment(name, target.stem, kind)) continue;
      const expected = name.slice(`${target.stem}-${kind}-`.length).split('.')[0];
      if (await sha256(await blob.arrayBuffer()) !== expected) throw new Error('Não foi possível verificar o conteúdo do anexo.');
    }
    check(options.signal);
    return blob;
  }

  async function confirmFile(target, file, name, signal, present) {
    if (present) return;
    check(signal);
    let failure;
    try { await repository.uploadAttachment(siteKey, target.list.id, target.id, file, name, { signal }); }
    catch (error) { failure = error; }
    const files = await listFiles(target, signal);
    if (files.filter(entry => entry.name === name).length !== 1)
      throw failure || new Error('O SharePoint ainda não confirmou o arquivo. Tente enviar novamente.');
  }

  async function prepareAttachments(files, signal) {
    if (!Array.isArray(files) || files.length > 20) throw new Error('Selecione até 20 arquivos por envio.');
    const prepared = files.map(file => {
      const valid = validateAttachment(file);
      const extension = String(file?.name || '').split('.').at(-1).toLowerCase().replace(/^(jpeg|jfif)$/, 'jpg');
      if (!valid.valid) throw new Error(valid.message);
      if (!Object.hasOwn(signedTypes, extension)) throw new Error('Envie a via assinada como PDF ou imagem.');
      return { file, label: valid.name, extension, type: signedTypes[extension] };
    });
    if (files.reduce((sum, file) => sum + file.size, 0) > SIGNED_BATCH_LIMIT)
      throw new Error('Selecione até 50 MB por envio.');
    for (const { file, type } of prepared) {
      check(signal);
      if (typeof file.slice !== 'function' || !signedFileHeader(type, await file.slice(0, 12).arrayBuffer()))
        throw new Error(`O arquivo ${file.name} não é um PDF ou uma imagem válida.`);
    }
    return prepared;
  }

  async function stageAttachments(target, prepared, kind, files, signal, removed = new Set()) {
    const names = new Set(files.map(entry => entry.name));
    const staged = [];
    for (const { file, label, extension, type } of prepared) {
      check(signal);
      const bytes = await file.arrayBuffer();
      if (bytes.byteLength !== file.size) throw new Error('Não foi possível ler a via assinada. Selecione o arquivo novamente.');
      const hash = await sha256(bytes);
      check(signal);
      const name = `${target.stem}-${kind}-${hash}.${extension}`;
      if (removed.has(name)) throw new Error('Uma via idêntica foi retirada deste holerite. Adicione-a novamente pelo editor.');
      await confirmFile(target, asBlob(bytes, type), name, signal, names.has(name));
      names.add(name);
      staged.push([name, label]);
    }
    return staged;
  }

  async function uploadSignedPayslips(row, files, { signal, weekly = false } = {}) {
    const target = await read(row, signal);
    const prepared = await prepareAttachments(files, signal);
    if (!prepared.length) throw new Error('Selecione pelo menos um arquivo da via assinada.');
    const present = await listFiles(target, signal);
    const removed = new Set(revision(target.current.fields, target.name)?.removed);
    if (weekly) {
      if (prepared.length !== 1) throw new Error('Selecione um documento por fornecedor.');
      const name = weeklySignedName(target.stem);
      if (removed.has(name)) throw new Error('A via enviada foi retirada. Restaure-a no Relatório de Holerites.');
      const existing = signedFiles(target, present);
      if (existing.some(file => file.name !== name)) throw new Error('Já existe uma via assinada para este fornecedor.');
      const [{ file, type }] = prepared;
      let pdf = file;
      if (type !== 'application/pdf') {
        const { mergeAttachmentPdf } = await import('../web/append-attachment-pdf.js');
        pdf = await mergeAttachmentPdf([{ blob: file, name: file.name }], file.name, { signal });
      }
      if (pdf.size > SIGNED_BATCH_LIMIT) throw new Error('Selecione um documento de até 50 MB.');
      await confirmFile(target, pdf, name, signal, existing.length > 0);
      const stored = await verifiedSignedBlob(target, name, { signal });
      if (await sha256(await stored.arrayBuffer()) !== await sha256(await pdf.arrayBuffer()))
        throw new Error('Já existe outra via assinada para este fornecedor. Abra o documento salvo.');
      return signedFiles(target, await listFiles(target, signal));
    }
    await stageAttachments(target, prepared, 'assinado', present, signal, removed);
    return signedFiles(target, await listFiles(target, signal));
  }

  async function waiveWeeklyPayslip(row, { signal } = {}) {
    const target = await read(row, signal);
    if (!target.name.startsWith('Holerite-' + payrollGalleryDay(target.current.fields.SEMANA_INICIO) + '-'))
      throw new Error('Selecione um holerite semanal.');
    if (target.current.fields.DISPENSA_ENVIO_SEMANAL === true) return;
    const eTag = version(target.current);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão deste holerite.');
    if (signedFiles(target, await listFiles(target, signal)).length)
      throw new Error('Este holerite já possui via assinada. Atualize a lista.');
    check(signal);
    let failure;
    try {
      await repository.updateItem(siteKey, target.list.id, target.id, { DISPENSA_ENVIO_SEMANAL: true }, { eTag, signal });
    } catch (error) { failure = error; }
    const saved = await read(row, signal, target.list);
    if (saved.current.fields.DISPENSA_ENVIO_SEMANAL !== true)
      throw failure || new Error('Não foi possível confirmar a dispensa no SharePoint.');
    onSaved();
  }

  async function savePayslipAccountingMonth(row, input, { signal } = {}) {
    const month = String(input ?? '').trim();
    if (month && !new RegExp(`^${PAYSLIP_ACCOUNTING_MONTH_PATTERN}$`).test(month))
      throw new Error('Informe o mês e o ano no formato MM/AAAA.');
    const target = await read(row, signal);
    const stored = String(target.current.fields[PAYSLIP_ACCOUNTING_MONTH_FIELD] ?? '');
    if (stored === month) return;
    if (stored !== String(row[PAYSLIP_ACCOUNTING_MONTH_FIELD] ?? ''))
      throw new Error('A competência contábil mudou. Atualize o relatório antes de editar.');
    const eTag = version(target.current);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão deste holerite.');
    const fields = { [PAYSLIP_ACCOUNTING_MONTH_FIELD]: month || null };
    let failure;
    try { await repository.updateItem(siteKey, target.list.id, target.id, fields, { eTag, signal }); }
    catch (error) { failure = error; }
    const saved = await read(row, signal, target.list);
    if (String(saved.current.fields[PAYSLIP_ACCOUNTING_MONTH_FIELD] ?? '') !== month)
      throw failure || new Error('Não foi possível confirmar a competência contábil no SharePoint.');
    onSaved();
  }

  async function loadDigitalPayslip(row, { signal, forSigning = false } = {}) {
    const { current, name } = await read(row, signal);
    const draft = digitalDocument(current.fields, name);
    const pdf = draft?.pdf ?? null;
    const lines = draft ? weeklyPayslipLines(draft.lines) : weeklyPayslipDisplay(current.fields, name).rubrics;
    if (forSigning && draft?.layout === digitalLayout) return { pdf, lines };
    const supplier = await readSupplierRegistration(current.fields, signal);
    return { pdf, lines, ...(!registeredCpf(supplier.fields) ? { needsCpf: true } : {}) };
  }

  async function saveDigitalPayslip(row, expectedPdf, entries, { signal, cpf: cpfInput, forSigning = false } = {}) {
    const target = await read(row, signal);
    const { fields } = target.current;
    const files = await listFiles(target, signal);
    if (signedFiles(target, files).length) throw new Error('Já existe uma via assinada deste holerite.');
    if (forSigning) {
      const draft = digitalDocument(fields, target.name);
      if (!draft || (draft.pdf !== expectedPdf && draft.replaces !== expectedPdf))
        throw new Error('O modelo mudou no SharePoint. Atualize Holerites Semanais.');
      if (draft.layout === digitalLayout) return { pdf: draft.pdf, lines: weeklyPayslipLines(draft.lines) };
      return upgradeDigitalPayslip(target, row, draft, files, { signal, cpfInput });
    }
    const lines = weeklyPayslipLines(entries);
    const total = weeklyPayslipTotal(lines);
    const values = revision(fields, target.name) || identity(fields);
    const week = { start: payrollGalleryDay(fields.SEMANA_INICIO), end: payrollGalleryDay(fields.SEMANA_FIM) };
    if (!values.supplier || !values.date || !week.start || !week.end)
      throw new Error('O SharePoint não informou o funcionário ou as datas da folha.');
    const cpf = await ensureSupplierCpf(fields, cpfInput, signal);
    const contents = { layout: digitalLayout, supplier: values.supplier, branch: values.branch, date: values.date, week, lines, total };
    return persistDigitalPayslip(target, row, expectedPdf, contents, { signal, cpf, files });
  }

  async function upgradeDigitalPayslip(target, row, draft, files, { signal, cpfInput }) {
    const { supplier, branch, date, week, lines, total } = draft;
    const cpf = await ensureSupplierCpf(target.current.fields, cpfInput, signal);
    const contents = { layout: digitalLayout, supplier, branch, date, week, lines, total };
    return persistDigitalPayslip(target, row, draft.pdf, contents, { signal, cpf, files, replaces: draft.pdf });
  }

  async function persistDigitalPayslip(target, row, expectedPdf, contents, { signal, cpf, replaces, files }) {
    const { fields } = target.current;
    const draft = digitalDocument(fields, target.name);
    const hash = await sha256(new TextEncoder().encode(JSON.stringify({ ...contents, cpf })));
    const pdf = `${target.stem}-digital-${hash}.pdf`;
    if ((draft?.pdf ?? null) !== expectedPdf && draft?.pdf !== pdf)
      throw new Error('O modelo mudou no SharePoint. Reabra Documento para conferir a versão salva.');
    files ??= await listFiles(target, signal);
    if (signedFiles(target, files).length) throw new Error('Já existe uma via assinada deste holerite.');
    if (!files.some(file => file.name === pdf)) {
      const { buildSupplierHoleritePdf } = await import('./supplier-holerite-pdf.js');
      const supplier = { label: contents.supplier, branch: contents.branch, cpf };
      const logoBytes = await loadLogo({ signal });
      const bytes = await buildSupplierHoleritePdf({ ...contents, supplier }, { logoBytes, signal, singleCopy: true });
      await confirmFile(target, asBlob(bytes, 'application/pdf'), pdf, signal, false);
    }
    if (draft?.pdf !== pdf) {
      const fresh = await read(row, signal, target.list);
      const present = await listFiles(fresh, signal);
      if (signedFiles(fresh, present).length) throw new Error('Já existe uma via assinada deste holerite.');
      if (digitalDocument(fresh.current.fields, target.name)?.pdf !== pdf) {
        if (snapshot(fresh.current.fields) !== snapshot(fields))
          throw new Error('O holerite mudou no SharePoint. Reabra Documento para conferir a versão salva.');
        const nextDraft = { ...contents, pdf, ...(replaces ? { replaces } : {}) };
        if (replaces && draft?.signedDeleted === true) nextDraft.signedDeleted = true;
        await writeDigitalDocument(fresh, row, nextDraft, signal);
      }
    }
    onSaved();
    return { pdf, lines: contents.lines };
  }

  async function downloadDigitalPayslip(row, pdf, { signal, onProgress, forPreview = false } = {}) {
    const target = await read(row, signal);
    const draft = digitalDocument(target.current.fields, target.name);
    if (!draft || (draft.pdf !== pdf && draft.replaces !== pdf))
      throw new Error('O modelo mudou no SharePoint. Atualize Holerites Semanais.');
    const supplier = typeof draft.supplier === 'string' ? draft.supplier.trim() : '';
    if (!supplier) throw new Error('O modelo salvo não informa o nome do fornecedor.');
    const files = await listFiles(target, signal);
    if (signedFiles(target, files).length) throw new Error('Já existe uma via assinada deste holerite.');
    pdf = draft.pdf;
    const requiresUpgrade = draft.layout !== digitalLayout;
    if (requiresUpgrade && !forPreview) ({ pdf } = await upgradeDigitalPayslip(target, row, draft, files, { signal }));
    const blob = await fileBlob(target, pdf, 'application/pdf', { signal, onProgress });
    if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('O modelo salvo não é um PDF válido.');
    return { pdf, blob, supplier, signatureSelection: weeklyPayslipSignatureSelection(), requiresUpgrade: requiresUpgrade && forPreview };
  }

  async function saveSignedDigitalPayslip(row, pdf, blob, { signal, finalSha256 } = {}) {
    const target = await read(row, signal);
    const draft = digitalDocument(target.current.fields, target.name);
    if (draft?.pdf !== pdf) throw new Error('O modelo mudou no SharePoint. Abra a versão atual para assinar.');
    if (!(blob instanceof Blob) || blob.size > SIGNED_BATCH_LIMIT || await blob.slice(0, 5).text() !== '%PDF-')
      throw new Error('A via assinada precisa ser um PDF válido de até 50 MB.');
    if (await sha256(await blob.arrayBuffer()) !== finalSha256)
      throw new Error('O PDF assinado diverge do registro de integridade no servidor.');
    const signed = `${target.stem}-digital-assinado-${finalSha256}.pdf`;
    const files = await listFiles(target, signal);
    const present = files.some(file => file.name === signed);
    const alreadySaved = draft.signed === signed && present;
    if (!alreadySaved) {
      if (signedFiles(target, files).length) throw new Error('Já existe uma via assinada deste holerite.');
      await confirmFile(target, blob, signed, signal, present);
    }
    await verifiedSignedBlob(target, signed, { signal });
    if (!alreadySaved) {
      const fresh = await read(row, signal, target.list);
      const latest = digitalDocument(fresh.current.fields, target.name);
      if (latest?.pdf !== pdf) throw new Error('O modelo mudou no SharePoint. Abra a versão atual para assinar.');
      if (latest.signed !== signed) {
        if (signedFiles(fresh, await listFiles(fresh, signal)).length) throw new Error('Já existe uma via assinada deste holerite.');
        await writeDigitalDocument(fresh, row, { ...latest, signed }, signal);
      }
    }
    onSaved();
    return { name: signed };
  }

  async function writeDigitalDocument(target, row, digitalDocument, signal) {
    const saved = parseRevision(target.current.fields);
    if (saved?.financeLock || saved?.pendingAmounts)
      throw new Error('Há uma edição financeira pendente. Atualize o holerite antes de continuar.');
    const payload = JSON.stringify({ ...saved, digitalDocument });
    if (payload.length > 60_000) throw new Error('O holerite atingiu o limite de dados de revisão.');
    return writeRevision(target, row, payload, signal);
  }

  async function loadPayslipEditor(row, { signal } = {}) {
    const target = await resume(await read(row, signal), row, signal);
    const eTag = version(target.current);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão deste holerite. Atualize a galeria.');
    const fields = target.current.fields;
    const saved = revision(fields, target.name);
    const values = saved || identity(fields);
    const lines = weeklyPayslipLines(saved?.lines ?? JSON.parse(fields.RUBRICAS || '[]'));
    const available = editableFiles(target, await listFiles(target, signal));
    const attachments = available.filter(file => !file.removed);
    const removedAttachments = available.filter(file => file.removed);
    const context = Object.freeze({ supplier: values.supplier, branch: values.branch, date: values.date,
      ...(target.name.startsWith('Holerite-manual-') ? { dateEditable: false } : {}),
      lines, total: weeklyPayslipTotal(lines), attachments, removedAttachments });
    contexts.set(context, { id: target.id, name: target.name, fields: snapshot(fields),
      attachments: new Set(attachments.map(file => file.name)), removedAttachments: new Set(removedAttachments.map(file => file.name)) });
    return context;
  }

  async function stagePdf(target, values, week, lines, total, files, signal) {
    const hash = await sha256(new TextEncoder().encode(JSON.stringify([pdfLayoutVersion, values, week, lines, total])));
    const pdf = `${target.stem}-revisao-${hash}.pdf`;
    if (!files.some(file => file.name === pdf)) {
      const { buildSupplierHoleritePdf } = await import('./supplier-holerite-pdf.js');
      const bytes = await buildSupplierHoleritePdf({ supplier: { label: values.supplier, branch: values.branch },
        date: values.date, week, lines, total }, { logoBytes: await loadLogo({ signal }) });
      await confirmFile(target, asBlob(bytes, 'application/pdf'), pdf, signal, false);
    }
    return pdf;
  }

  async function writeRevision(target, row, payload, signal) {
    const eTag = version(target.current);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão deste holerite.');
    let failure;
    check(signal);
    try { await repository.updateItem(siteKey, target.list.id, target.id, { HOLERITE_REVISAO: payload }, { eTag, signal }); }
    catch (error) { failure = error; }
    const saved = await read(row, signal, target.list);
    if ((saved.current.fields.HOLERITE_REVISAO ?? null) !== payload) throw failure || new Error('A edição do holerite não foi confirmada.');
    return saved;
  }

  function financeLock(fields) {
    try {
      const lock = JSON.parse(fields.HOLERITE_REVISAO || 'null')?.financeLock;
      return lock && Number.isSafeInteger(lock.expires) ? lock : null;
    } catch { return null; }
  }

  async function underFinanceLock(target, row, signal, persist) {
    const fields = target.current.fields;
    const original = fields.HOLERITE_REVISAO ?? null;
    const existing = revision(fields, target.name);
    const reservation = { id: crypto.randomUUID(), expires: Date.now() + 180_000, previous: original };
    const lock = JSON.stringify({ ...(existing ?? {}), digitalDocument: parseRevision(fields)?.digitalDocument, financeLock: reservation });
    if (lock.length > 60_000) throw new Error('O holerite atingiu o limite de dados de revisão.');
    const ensure = async () => {
      const latest = await read(row, signal, target.list);
      if (Date.now() >= reservation.expires || latest.current.fields.HOLERITE_REVISAO !== lock)
        throw new Error('A reserva da edição financeira expirou. Reabra o registro.');
    };
    try {
      await writeRevision(target, row, lock, signal);
      return await persist(ensure);
    } finally {
      // Release after cancellation too. An interrupted session can recover the
      // previous revision after expiry. Only the owner may release its lock.
      const latest = await read(row, undefined, target.list);
      if (latest.current.fields.HOLERITE_REVISAO === lock) await writeRevision(latest, row, original, undefined);
    }
  }

  // Keep the visible revision active until all linked rows are confirmed. The
  // pending intent survives reloads and every financial write is conditional.
  async function commitRevision(target, row, payload, changes, signal) {
    const fields = target.current.fields;
    if (financeLock(fields)) throw new Error('Há uma edição financeira em andamento nesta folha. Tente novamente.');
    if (!changes.length) return writeRevision(target, row, payload, signal);
    const saved = revision(fields, target.name);
    const lines = weeklyPayslipLines(saved?.lines ?? JSON.parse(fields.RUBRICAS || '[]'));
    const visible = { ...(saved || identity(fields)), pdf: saved?.pdf || target.name, digitalDocument: parseRevision(fields)?.digitalDocument,
      lines, total: weeklyPayslipTotal(lines) };
    const pending = JSON.stringify({ ...visible, pendingAmounts: { payload, changes } });
    if (pending.length > 60_000) throw new Error('O holerite atingiu o limite de dados de revisão.');
    return resume(await writeRevision(target, row, pending, signal), row, signal);
  }

  async function resume(target, row, signal) {
    const fields = target.current.fields;
    const lock = financeLock(fields);
    if (lock && lock.expires <= Date.now()) {
      if (lock.previous !== null && typeof lock.previous !== 'string') throw new Error('A reserva financeira é inválida.');
      return resume(await writeRevision(target, row, lock.previous, signal), row, signal);
    }
    let pending;
    try { pending = JSON.parse(fields.HOLERITE_REVISAO || 'null')?.pendingAmounts; }
    catch { return target; }
    if (!pending) return target;
    const { payload, changes } = pending;
    try {
      const next = revision({ HOLERITE_REVISAO: payload }, target.name);
      if (!next?.lines || !Array.isArray(changes) || !changes.length
        || new Set(changes.map(change => change.rubric)).size !== changes.length) {
        throw new Error('A revisão pendente do holerite é inválida.');
      }
      const lines = weeklyPayslipLines(next.lines);
      if (weeklyPayslipTotal(lines) !== next.total || changes.some(change => {
        const line = lines.find(line => line.rubrica === change.rubric);
        return !line || line.quantity !== change.desired?.QTD || line.unitValue !== change.desired?.VALORTOTAL
          || (line.freight || '0') !== change.desired?.FRETE;
      })) throw new Error('Os valores da revisão pendente não conferem.');
      if ((await listFiles(target, signal)).filter(file => file.name === next.pdf).length !== 1)
        throw new Error('O PDF da revisão pendente não foi encontrado.');
      const ensureActive = async () => {
        const current = await read(row, signal, target.list);
        if (snapshot(current.current.fields) !== snapshot(fields)) throw new Error('A revisão pendente do holerite mudou.');
      };
      await finances.apply(fields, changes, ensureActive, signal);
      const fresh = await read(row, signal, target.list);
      if (fresh.current.fields.HOLERITE_REVISAO === payload) return fresh;
      if (snapshot(fresh.current.fields) !== snapshot(fields))
        throw new Error('O holerite mudou durante a sincronização.');
      const saved = await writeRevision(fresh, row, payload, signal);
      onSaved();
      return saved;
    } catch (cause) {
      if (signal?.aborted) throw cause;
      throw new Error(`A sincronização do holerite está pendente. Reabra o registro para retomar. ${cause.message}`, { cause });
    }
  }

  async function saveFromFinance(kind, item, patch, { signal, persist } = {}) {
    const request = await finances.fromFinance(kind, item, patch, signal);
    if (!request) return null;
    if (request.standalone) {
      if (!persist) return null;
      return { savedItem: await persist(request.ensure), amountNames: Object.keys(patch) };
    }
    const row = { id: request.row.id, pdfFileName: weeklyPayslipName(request.row.fields) };
    const list = { id: request.holeriteList };
    const target = await resume(await read(row, signal, list), row, signal);
    const fields = target.current.fields;
    if (financeLock(fields)) throw new Error('Há uma edição financeira em andamento nesta folha. Tente novamente.');
    if (!request.amountEdit) {
      if (!persist) return null;
      return { savedItem: await underFinanceLock(target, row, signal, persist), amountNames: Object.keys(patch) };
    }
    const { changes, line, amount, listId } = await request.prepare(fields);
    const saved = revision(fields, target.name);
    const values = saved || identity(fields);
    const currentLines = weeklyPayslipLines(saved?.lines ?? JSON.parse(fields.RUBRICAS || '[]'));
    if (!currentLines.some(existing => existing.rubrica === line.rubrica))
      throw new Error('A rubrica vinculada não foi encontrada no holerite.');
    const lines = currentLines.map(existing => existing.rubrica === line.rubrica
      ? { ...line, formaPgto: existing.formaPgto, ...(existing.observation ? { observation: existing.observation } : {}) } : existing);
    const total = weeklyPayslipTotal(lines);
    const week = { start: payrollGalleryDay(fields.SEMANA_INICIO), end: payrollGalleryDay(fields.SEMANA_FIM) };
    const newPdf = JSON.stringify(lines) !== JSON.stringify(currentLines);
    const pdf = newPdf ? await stagePdf(target, values, week, lines, total, await listFiles(target, signal), signal)
      : saved?.pdf || target.name;
    const payload = JSON.stringify({ supplier: values.supplier, branch: values.branch, date: values.date,
      pdf, lines, total, removed: saved?.removed || [], labels: saved?.labels || [],
      digitalDocument: parseRevision(fields)?.digitalDocument });
    const fresh = await read(row, signal, list);
    if (snapshot(fresh.current.fields) !== snapshot(fields)) throw new Error('O holerite mudou durante a edição da provisão.');
    // Even when the PDF already has the desired numbers, journal any financial
    // changes before writing them. A retry may otherwise lose the source intent.
    if (payload !== fields.HOLERITE_REVISAO || changes.some(change =>
      change.parentBefore !== change.parentDesired || JSON.stringify(change.before) !== JSON.stringify(change.desired))) {
      await commitRevision(fresh, row, payload, changes, signal);
    }
    onSaved();
    const savedItem = await repository.getItem(siteKey, listId, item.id, '$expand=fields', { signal, includeVersion: true });
    check(signal);
    return { savedItem, amountNames: Object.keys(amount) };
  }

  async function savePayslipEditor(row, context, draft, { signal } = {}) {
    const target = await resume(await read(row, signal), row, signal);
    if (financeLock(target.current.fields)) throw new Error('Há uma edição financeira em andamento nesta folha. Tente novamente.');
    const source = contexts.get(context);
    if (!source || source.id !== target.id || source.name !== target.name) throw new Error('Reabra a edição deste holerite.');
    if (!draft || Object.keys(draft).some(key => !['supplier', 'branch', 'date', 'lines', 'uploads', 'removed', 'restored'].includes(key)))
      throw new Error('A edição contém campos que não pertencem ao holerite.');
    const values = { supplier: String(draft.supplier || '').trim(), branch: String(draft.branch || '').trim(), date: draft.date };
    if ([values.supplier, values.branch].some(value => !value || value.length > 255 || /[\u0000-\u001f]/.test(value)))
      throw new Error('Informe o nome do funcionário e a filial, com até 255 caracteres cada.');
    const { fields } = target.current;
    const week = { start: payrollGalleryDay(fields.SEMANA_INICIO), end: payrollGalleryDay(fields.SEMANA_FIM) };
    if (!values.date || payrollGalleryDay(values.date) !== values.date || !week.start || !week.end
      || values.date < week.start || values.date > week.end)
      throw new Error('A data da folha deve estar dentro da semana deste holerite.');
    if (snapshot(fields) !== source.fields) {
      const pending = source.pending;
      if (pending && fields.HOLERITE_REVISAO === pending.payload && sameIdentity(values, pending.values)
        && JSON.stringify(draft.lines) === pending.lines && JSON.stringify(draft.removed ?? []) === pending.removed
        && JSON.stringify(draft.restored ?? []) === pending.restored
        && (draft.uploads ?? []).length === pending.uploads.length
        && pending.uploads.every((file, index) => file === draft.uploads[index])) { onSaved(); return values; }
      throw new Error('Este holerite foi alterado. Reabra a edição para conferir os dados.');
    }
    const saved = revision(fields, target.name);
    const currentValues = saved || identity(fields);
    if (values.date !== currentValues.date) {
      if (target.name.startsWith('Holerite-manual-')) throw new Error('A data do holerite avulso é definida na criação.');
      await assertDateAvailable(fields.IDFORNECEDOR, values.date);
      check(signal);
    }
    const currentLines = weeklyPayslipLines(saved?.lines ?? JSON.parse(fields.RUBRICAS || '[]'));
    const lines = draft.lines === undefined ? currentLines : weeklyPayslipLines(draft.lines).map(line => {
      const existing = currentLines.find(candidate => candidate.rubrica === line.rubrica);
      const { freight: _input, ...editable } = line;
      return weeklyPayslipLines([{ ...editable, freight: existing?.freight }])[0];
    });
    const financeChanges = await finances.fromPayslip(fields, currentLines, lines, signal);
    const total = weeklyPayslipTotal(lines);
    const removed = draft.removed ?? [];
    const restored = draft.restored ?? [];
    if (!Array.isArray(removed) || removed.some(name => !source.attachments.has(name))
      || !Array.isArray(restored) || restored.some(name => !source.removedAttachments.has(name)))
      throw new Error('Escolha apenas anexos que pertencem a este holerite.');
    const uploads = await prepareAttachments(draft.uploads ?? [], signal);
    const linesChanged = JSON.stringify(lines) !== JSON.stringify(currentLines);
    const updatePdf = !sameIdentity(currentValues, values) || linesChanged;
    if (!updatePdf && !removed.length && !restored.length && !uploads.length) { onSaved(); return values; }

    // Keep the signed and original attachments. The display revision points to a
    // new PDF only after the conditional write succeeds.
    const files = await listFiles(target, signal);
    if (restored.some(name => !files.some(file => file.name === name)))
      throw new Error('Um anexo selecionado para restaurar não está mais disponível.');
    let pdf = saved?.pdf || target.name;
    if (updatePdf) pdf = await stagePdf(target, values, week, lines, total, files, signal);
    const hidden = new Set([...(saved?.removed || []), ...removed]);
    for (const name of restored) hidden.delete(name);
    const labels = new Map(saved?.labels);
    for (const [name, label] of await stageAttachments(target, uploads, 'anexo', files, signal)) {
      labels.set(name, label);
      hidden.delete(name);
    }
    const payload = JSON.stringify({ ...values, pdf, lines, total, removed: [...hidden], labels: [...labels],
      digitalDocument: parseRevision(fields)?.digitalDocument });
    if (payload.length > 60_000) throw new Error('O holerite atingiu o limite de dados de revisão.');
    // An attachment upload can advance the item ETag. Adopt that ETag only when
    // the latest record still has the same payroll fields as the one just read.
    const fresh = await read(row, signal, target.list);
    const confirmedFiles = await listFiles(target, signal);
    if (confirmedFiles.filter(file => file.name === pdf).length !== 1)
      throw new Error('O PDF do holerite não está disponível para concluir a edição.');
    const available = new Set(confirmedFiles.map(file => file.name));
    if (restored.some(name => !available.has(name)) || [...labels.keys()].some(name => !hidden.has(name) && !available.has(name)))
      throw new Error('Um anexo da revisão não está mais disponível.');
    if (fresh.current.fields.HOLERITE_REVISAO === payload) { onSaved(); return values; }
    if (snapshot(fresh.current.fields) !== source.fields)
      throw new Error('Este holerite foi alterado. Reabra a edição para conferir os dados.');
    const eTag = version(fresh.current);
    if (!eTag || eTag === '*') throw new Error('Não foi possível confirmar a versão deste holerite.');
    source.pending = { payload, values, lines: JSON.stringify(draft.lines), removed: JSON.stringify(removed),
      restored: JSON.stringify(restored), uploads: draft.uploads ?? [] };
    await commitRevision(fresh, row, payload, financeChanges, signal);
    source.pending = undefined;
    onSaved();
    return values;
  }

  return { waiveWeeklyPayslip, downloadPayslip, listSignedPayslips, listPayslipPreviewFiles, deleteSignedPayslip, downloadSignedPayslip, downloadSignedPayslips, downloadPayslipAttachment, uploadSignedPayslips, loadPayslipEditor, savePayslipEditor, savePayslipAccountingMonth, saveFromFinance,
    loadDigitalPayslip, saveDigitalPayslip, downloadDigitalPayslip, saveSignedDigitalPayslip,
    loadPayslipContact, loadPayslipContacts, savePayslipContact };
}
