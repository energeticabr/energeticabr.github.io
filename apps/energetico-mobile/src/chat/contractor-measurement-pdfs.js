import { validateAttachment } from './file-policy.js';
import { createAttachmentBlob } from '../../../../portal/ui/attachments-panel.js';

const SITE = 'personal';
const partialStoragePattern = /^ANEXO_[0-9a-f]{64}_(.+)$/i;
const storagePattern = /^MEDICAO_[0-9a-f]{64}_(.+\.pdf)$/i;

// Historically stored directly on NOTASPENDENTES, with a special filename.
export const isContractorMeasurementPdf = name => storagePattern.test(name);

async function sha256(bytes) {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes));
  return Array.from(hash,byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function createContractorMeasurementPdfs({repository,readLinkedOrder,resolveOrders,readPartialMeasurement,resolveDocuments}) {
  const names = async (list,id,signal,interactive) => (await repository.listAttachments(SITE,list,id,{
    signal,requireCollection:true,namesOnly:true,...(interactive===false ? {interactive} : {}),
  })).map(file=>file.name);
  const key = name=>name.normalize('NFC').toLowerCase();

  async function loadOrderPdfAvailability(orderIds,{signal,interactive=false}={}) {
    if (!Array.isArray(orderIds) || orderIds.some(id=>!/^[1-9]\d{0,14}$/.test(id))) {
      throw new Error('Informe pedidos válidos para consultar os anexos.');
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
          availability[id] = {original:(await names(list,id,signal,interactive)).length>0};
        } catch (error) {
          if (signal?.aborted || error?.code==='AUTH_REQUIRED') throw error;
          availability[id] = null;
        }
      }
    }));
    return availability;
  }

  async function loadOrderAttachments(contractId,orderId,{signal}={}) {
    const {list} = await readLinkedOrder(contractId,orderId,signal);
    return loadAttachments(list,orderId,storagePattern,signal);
  }

  async function loadAttachments(list,id,pattern,signal) {
    return (await names(list,id,signal)).map(name=>({
      fileName:pattern?.exec(name)?.[1] ?? name,
      async source({signal:downloadSignal,onProgress}={}) {
        signal?.throwIfAborted();
        const bytes = await repository.downloadAttachment(SITE,list,id,name,{signal:downloadSignal ?? signal,onProgress});
        return createAttachmentBlob(bytes,{name});
      },
    }));
  }

  async function uploadOrderAttachments(contractId,orderId,files,{signal}={}) {
    const {list} = await readLinkedOrder(contractId,orderId,signal);
    return uploadAttachments(list,orderId,files,signal,'MEDICAO_');
  }

  async function uploadAttachments(list,id,files,signal,legacyPrefix) {
    const selected = new Map();
    for (const file of files) {
      signal?.throwIfAborted();
      const name = validateAttachment(file).normalize('NFC');
      if (/["*:<>?\\/|\u0000-\u001f]/.test(name) || typeof file.arrayBuffer!=='function') {
        throw new Error('O nome ou o conteúdo do arquivo é inválido.');
      }
      const hash = await sha256(await file.arrayBuffer());
      selected.set(`${key(name)}:${hash}`,{name,file,hash});
    }
    const readNames = async()=>new Map((await names(list,id,signal)).map(name=>[key(name),name]));
    const sameContent = async(name,hash)=>sha256(await repository.downloadAttachment(SITE,list,id,name,{signal}))
      .then(actual=>actual===hash);
    for (const {name,file,hash} of selected.values()) {
      signal?.throwIfAborted();
      const existing = await readNames();
      // Preserve the ordinary name when available, and keep distinct files sharing a name.
      const dot = name.lastIndexOf('.');
      const suffix = `_${hash}`;
      const alternate = dot>0 ? `${name.slice(0,dot)}${suffix}${name.slice(dot)}` : `${name}${suffix}`;
      let target = name;
      const original = existing.get(key(name));
      if (original && !await sameContent(original,hash)) target = alternate;
      const legacy = legacyPrefix && existing.get(key(`${legacyPrefix}${hash}_${name}`));
      if (legacy && await sameContent(legacy,hash)) continue;
      const present = existing.get(key(target));
      if (present) {
        if (!await sameContent(present,hash)) throw new Error('O arquivo tem um nome já utilizado por outro conteúdo. Renomeie o arquivo.');
        continue;
      }
      try {
        await repository.uploadAttachment(SITE,list,id,file,target,{signal});
      } catch (error) {
        if (signal?.aborted) throw error;
        const confirmed = (await readNames()).get(key(target));
        if (!confirmed || !await sameContent(confirmed,hash)) throw error;
      }
      const confirmed = (await readNames()).get(key(target));
      if (!confirmed || !await sameContent(confirmed,hash)) {
        throw new Error('O SharePoint não confirmou todos os arquivos. Selecione os mesmos arquivos para tentar novamente.');
      }
    }
    return selected.size;
  }

  async function manageDocumentAttachments(id, operation, {files = [], name} = {}, {signal} = {}) {
    const list = await resolveDocuments(signal);
    const existing = await names(list,id,signal);
    if (["delete","replace","append"].includes(operation) && !existing.includes(name)) {
      throw new Error("O arquivo não está mais disponível. Atualize os anexos.");
    }
    if (operation === "add") await uploadAttachments(list,id,files,signal,null);
    if (operation === "replace" || operation === "append") {
      if (operation === "replace" && files.length !== 1) throw new Error("Selecione um arquivo para substituir.");
      const original = await repository.downloadAttachment(SITE,list,id,name,{signal});
      const originalHash = await sha256(original);
      let file = files[0];
      if (operation === "append") {
        const {appendAttachmentPdf} = await import("../web/append-attachment-pdf.js");
        const editName = name.replace(new RegExp(`_${originalHash}(?=\\.[^.]+$)`, "i"), "");
        file = await appendAttachmentPdf(createAttachmentBlob(original,{name}),editName,files,{signal});
      }
      const hash = await sha256(await file.arrayBuffer());
      // Keep the original until the replacement has been uploaded and verified.
      if (hash !== originalHash || key(file.name) !== key(name)) {
        await uploadAttachments(list,id,[file],signal,null);
        const fileName = validateAttachment(file).normalize('NFC');
        const dot = fileName.lastIndexOf('.');
        const alternate = dot>0 ? `${fileName.slice(0,dot)}_${hash}${fileName.slice(dot)}` : `${fileName}_${hash}`;
        const candidates = (await names(list,id,signal)).filter(candidate=>key(candidate)!==key(name)
          && [key(fileName),key(alternate)].includes(key(candidate)));
        let confirmed = false;
        for (const candidate of candidates) {
          if (await sha256(await repository.downloadAttachment(SITE,list,id,candidate,{signal})) === hash) confirmed = true;
        }
        if (!confirmed) throw new Error("O arquivo substituto não foi confirmado. O original foi preservado.");
        signal?.throwIfAborted();
        if (await sha256(await repository.downloadAttachment(SITE,list,id,name,{signal})) !== originalHash) {
          throw new Error("O arquivo original mudou. A substituição foi interrompida.");
        }
        await repository.deleteAttachment(SITE,list,id,name);
      }
    }
    if (operation === "delete") {
      signal?.throwIfAborted();
      await repository.deleteAttachment(SITE,list,id,name);
    }
    const current = operation === "list" ? existing : await names(list,id,signal);
    if (operation === "delete" && current.includes(name)) throw new Error("O SharePoint não confirmou a exclusão.");
    return current;
  }
  return {loadOrderPdfAvailability,loadOrderAttachments,uploadOrderAttachments,manageDocumentAttachments,
    async loadDocumentAttachments(_contractId,id,{signal}={}) {
      if (!/^[1-9]\d{0,14}$/.test(id)) throw new Error('O ID do documento é inválido.');
      const list=await resolveDocuments(signal);
      return loadAttachments(list,id,null,signal);
    },
    async loadPartialMeasurementAttachments(contractId,id,{signal}={}) {
      const {list}=await readPartialMeasurement(contractId,id,signal);
      return loadAttachments(list,id,partialStoragePattern,signal);
    },
    async uploadPartialMeasurementAttachments(contractId,id,files,{signal}={}) {
      const {list}=await readPartialMeasurement(contractId,id,signal);
      return uploadAttachments(list,id,files,signal,'ANEXO_');
    },
  };
}
