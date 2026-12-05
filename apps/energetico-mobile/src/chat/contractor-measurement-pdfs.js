import { validateAttachment } from './file-policy.js';

const SITE = 'personal';
const STORAGE_PREFIX = 'MEDICAO_';
const storagePattern = /^MEDICAO_[0-9a-f]{64}_(.+\.pdf)$/i;

export const isContractorMeasurementPdf = name => storagePattern.test(name);

async function preparePdf(file) {
  const name = validateAttachment(file).normalize('NFC');
  if (!/\.pdf$/i.test(name) || name.length>180 || /["*:<>?\\/|\u0000-\u001f]/.test(name) || typeof file.arrayBuffer !== 'function') {
    throw new Error('Selecione apenas arquivos PDF com nomes válidos.');
  }
  const bytes = await file.arrayBuffer();
  if (!new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-')) {
    throw new Error(`O arquivo "${name}" não é um PDF válido.`);
  }
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes));
  const hex = Array.from(hash,byte=>byte.toString(16).padStart(2,'0')).join('');
  return {name:`${STORAGE_PREFIX}${hex}_${name}`,file};
}

export function createContractorMeasurementPdfs({repository,validateLinkedOrder}) {
  const names = async (list,orderId,signal) => (await repository.listAttachments(SITE,list,orderId,{
    signal, requireCollection:true, namesOnly:true,
  })).map(file=>file.name);

  async function loadOrderMeasurementPdfs(contractId,orderId,{signal} = {}) {
    const list = await validateLinkedOrder(contractId,orderId,signal);
    const stored = await names(list,orderId,signal);
    const items = [];
    for (const name of stored) {
      const match = storagePattern.exec(name);
      if (!match) continue;
      items.push({
        fileName:match[1],
        async source({signal:downloadSignal,onProgress} = {}) {
          signal?.throwIfAborted();
          const bytes = await repository.downloadAttachment(SITE,list,orderId,name,{
            signal:downloadSignal ?? signal,onProgress,
          });
          return new Blob([bytes],{type:'application/pdf'});
        },
      });
    }
    return items;
  }

  async function uploadOrderMeasurementPdfs(contractId,orderId,files,{signal} = {}) {
    const list = await validateLinkedOrder(contractId,orderId,signal);
    const selected = new Map();
    for (const file of files) {
      signal?.throwIfAborted();
      const entry = await preparePdf(file);
      selected.set(entry.name.toLowerCase(),entry);
    }
    if (!selected.size) return 0;
    const readNames = async () => new Set((await names(list,orderId,signal)).map(name=>name.normalize('NFC').toLowerCase()));
    const existing = await readNames();
    for (const [key,{file,name}] of selected) {
      signal?.throwIfAborted();
      if (existing.has(key)) continue;
      try {
        await repository.uploadAttachment(SITE,list,orderId,file,name,{signal});
      } catch (error) {
        if (signal?.aborted || !(await readNames()).has(key)) throw error;
      }
    }
    const confirmed = await readNames();
    if ([...selected.keys()].some(key=>!confirmed.has(key))) {
      throw new Error('O SharePoint não confirmou todos os PDFs. Selecione os mesmos arquivos para tentar novamente.');
    }
    return selected.size;
  }

  return {loadOrderMeasurementPdfs,uploadOrderMeasurementPdfs};
}
