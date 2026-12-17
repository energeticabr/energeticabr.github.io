import { validateAttachment } from './file-policy.js';

const SITE = 'personal';
const STORAGE_PREFIX = 'MEDICAO_';
const storagePattern = /^MEDICAO_[0-9a-f]{64}_(.+\.pdf)$/i;
const partialStoragePattern = /^ANEXO_[0-9a-f]{64}_(.+)$/i;
const measurementSymbols = Object.freeze({
  '≥':'>=', '≤':'<=', '−':'-', '⌀':'Ø', '≠':'!=', '≈':'~', '→':'->', '←':'<-', '↔':'<->',
});
const measurementPdfCharacter = char => measurementSymbols[char] ?? `[U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')}]`;

export const isContractorMeasurementPdf = name => storagePattern.test(name);
const isPdf = name => /\.pdf$/i.test(name);

async function preparePdf(file) {
  const name = validateAttachment(file).normalize('NFC');
  if (!/\.pdf$/i.test(name) || name.length>180 || /["*:<>?\\/|\u0000-\u001f]/.test(name) || typeof file.arrayBuffer !== 'function') {
    throw new Error('Selecione apenas arquivos PDF com nomes válidos.');
  }
  const bytes = await file.arrayBuffer();
  if (!new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-')) {
    throw new Error(`O arquivo "${name}" não é um PDF válido.`);
  }
  return storedFile(file,name,bytes,STORAGE_PREFIX);
}

async function storedFile(file, name, bytes, prefix) {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes));
  const hex = Array.from(hash,byte=>byte.toString(16).padStart(2,'0')).join('');
  return {name:`${prefix}${hex}_${name}`,file};
}

async function preparePartialAttachment(file) {
  const name = validateAttachment(file).normalize('NFC');
  if (/["*:<>?\\/|\u0000-\u001f]/.test(name) || typeof file.arrayBuffer!=='function') {
    throw new Error('O nome ou o conteúdo do arquivo é inválido.');
  }
  return storedFile(file,name,await file.arrayBuffer(),'ANEXO_');
}

export function createContractorMeasurementPdfs({repository,readLinkedOrder,resolveOrders,readPartialMeasurement}) {
  const names = async (list,orderId,signal,interactive) => (await repository.listAttachments(SITE,list,orderId,{
    signal, requireCollection:true, namesOnly:true, ...(interactive===false ? {interactive} : {}),
  })).map(file=>file.name);

  async function loadOrderPdfAvailability(orderIds,{signal,interactive=false}={}) {
    if (!Array.isArray(orderIds) || orderIds.some(id=>!/^[1-9]\d{0,14}$/.test(id))) {
      throw new Error('Informe pedidos válidos para consultar os PDFs.');
    }
    const list = await resolveOrders(signal);
    const ids = [...new Set(orderIds)];
    const availability = {};
    let next = 0;
    await Promise.all(Array.from({length:Math.min(4,ids.length)},async()=>{
      while (next<ids.length) {
        signal?.throwIfAborted();
        const id = ids[next++];
        try {
          const stored = (await names(list,id,signal,interactive)).filter(isPdf);
          availability[id] = {original:stored.some(name=>!isContractorMeasurementPdf(name)),
            measurement:stored.some(isContractorMeasurementPdf)};
        } catch (error) {
          if (signal?.aborted || error?.code==='AUTH_REQUIRED') throw error;
          availability[id] = null;
        }
      }
    }));
    return availability;
  }

  async function loadPdfs(contractId,orderId,measurement,signal) {
    const {list,description} = await readLinkedOrder(contractId,orderId,signal);
    const stored = await names(list,orderId,signal);
    const items = [];
    if (measurement && description) {
      const title = `Detalhamento da medição — Pedido ${orderId}`;
      items.push({
        fileName:`${title}.pdf`,
        async source({signal:downloadSignal} = {}) {
          signal?.throwIfAborted();
          downloadSignal?.throwIfAborted();
          const {buildFilteredReportPdf} = await import('./filtered-report-pdf.js');
          const pdf = await buildFilteredReportPdf({
            title,filters:[{label:'Contrato',value:contractId}],
            pages:[{blocks:[{type:'text',runs:[{text:description}]}]}],
          },{unsupportedCharacter:measurementPdfCharacter});
          signal?.throwIfAborted();
          downloadSignal?.throwIfAborted();
          return pdf;
        },
      });
    }
    for (const name of stored) {
      const match = storagePattern.exec(name);
      if (!isPdf(name) || Boolean(match)!==measurement) continue;
      items.push({
        fileName:match?.[1] ?? name,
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

  async function uploadAttachments(list,id,files,prepare,signal) {
    const selected = new Map();
    for (const file of files) {
      signal?.throwIfAborted();
      const entry = await prepare(file);
      selected.set(entry.name.toLowerCase(),entry);
    }
    if (!selected.size) return 0;
    const readNames = async () => new Set((await names(list,id,signal)).map(name=>name.normalize('NFC').toLowerCase()));
    const existing = await readNames();
    for (const [key,{file,name}] of selected) {
      signal?.throwIfAborted();
      if (existing.has(key)) continue;
      try {
        await repository.uploadAttachment(SITE,list,id,file,name,{signal});
      } catch (error) {
        if (signal?.aborted || !(await readNames()).has(key)) throw error;
      }
    }
    const confirmed = await readNames();
    if ([...selected.keys()].some(key=>!confirmed.has(key))) {
      throw new Error('O SharePoint não confirmou todos os arquivos. Selecione os mesmos arquivos para tentar novamente.');
    }
    return selected.size;
  }

  return {
    loadOrderPdfAvailability,
    loadOrderOriginalPdfs:(contractId,orderId,{signal} = {}) => loadPdfs(contractId,orderId,false,signal),
    loadOrderMeasurementPdfs:(contractId,orderId,{signal} = {}) => loadPdfs(contractId,orderId,true,signal),
    async uploadOrderMeasurementPdfs(contractId,orderId,files,{signal} = {}) {
      const {list} = await readLinkedOrder(contractId,orderId,signal);
      return uploadAttachments(list,orderId,files,preparePdf,signal);
    },
    async loadPartialMeasurementAttachments(contractId,id,{signal} = {}) {
      const {list} = await readPartialMeasurement(contractId,id,signal);
      return (await names(list,id,signal)).map(name=>({
        fileName:partialStoragePattern.exec(name)?.[1] ?? name,
        async source({signal:downloadSignal,onProgress} = {}) {
          signal?.throwIfAborted();
          const bytes = await repository.downloadAttachment(SITE,list,id,name,{signal:downloadSignal ?? signal,onProgress});
          return bytes instanceof Blob ? bytes : new Blob([bytes]);
        },
      }));
    },
    async uploadPartialMeasurementAttachments(contractId,id,files,{signal} = {}) {
      const {list} = await readPartialMeasurement(contractId,id,signal);
      return uploadAttachments(list,id,files,preparePartialAttachment,signal);
    },
  };
}
