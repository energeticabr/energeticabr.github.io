import {SHAREPOINT_SITES} from '../../../../portal/config.js';
import {createSharePointAttachmentTransport} from '../../../../portal/data/attachments.js';
import {createGraphClient} from '../../../../portal/data/graph-client.js';
import {createSharePointRepository} from '../../../../portal/data/sharepoint-repository.js';

const LIST='RHID RELATORIOS MENSAIS';
const monthPattern=/^\d{4}-(?:0[1-9]|1[0-2])$/;
const supplierPattern=/^[1-9]\d*$/;
const checked=signal=>{if(signal?.aborted)throw new DOMException('Consulta cancelada.','AbortError');};
const originalName=(month,id)=>`rhid-original-${month}-${id}.pdf`;
const signedName=(month,id)=>`rhid-assinado-${month}-${id}.pdf`;
const recordKey=(month,id)=>`${month}|${id}`;

export function rhidSigningMonth(now=new Date()){
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(now);
  const [year,month]=local.split('-').map(Number);
  const previous=new Date(Date.UTC(year,month-2,1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth()+1).padStart(2,'0')}`;
}

export function rhidSigningButtonState(month,records){
  if(!monthPattern.test(String(month||''))||!Array.isArray(records))return null;
  if(!records.length)return {mode:'generate',pending:0};
  const pending=records.filter(record=>record.signed!==true).length;
  if(records.some(record=>!record.original))return {mode:'generate',pending};
  return pending?{mode:'gallery',pending}:null;
}

export function createRhidMonthlySigningData({tokenProvider,repository:suppliedRepository}={}){
  let repository=suppliedRepository;
  if(!repository){
    if(typeof tokenProvider!=='function')throw new TypeError('Uma sessão Microsoft é necessária.');
    const attachmentTransport=createSharePointAttachmentTransport({tokenProvider,allowedSites:[SHAREPOINT_SITES.personal]});
    repository=createSharePointRepository(createGraphClient(tokenProvider),SHAREPOINT_SITES,{attachmentTransport});
  }
  let listId='';
  async function list(signal){
    checked(signal);
    if(listId)return listId;
    const resolved=await repository.resolveList('personal',[LIST],{signal});
    checked(signal);
    if(resolved?.status!=='resolved'||!resolved.id)throw new Error(`A lista ${LIST} não está disponível.`);
    listId=resolved.id;return listId;
  }
  async function allItems(signal){
    const id=await list(signal),rows=[],cursors=new Set();let cursor='';
    for(let pageNumber=1;pageNumber<=10000;pageNumber++){
      checked(signal);
      const page=await repository.getItemsPage('personal',id,'$expand=fields&$top=100',{signal,pageNumber:(pageNumber-1)%100+1,maxPages:100,...(cursor?{cursor}:{})});
      checked(signal);
      if(!Array.isArray(page?.items)||typeof page.hasMore!=='boolean'||page.partial||page.error||page.truncated||page.aborted)throw new Error('A lista RHID veio incompleta. Tente novamente.');
      const next=String(page.nextLink||'').trim();
      if(page.hasMore!==Boolean(next)||page.hasMore&&!page.items.length)throw new Error('A paginação RHID veio incompleta.');
      rows.push(...page.items);
      if(!page.hasMore)return rows;
      cursor=next;
      if(!cursor||cursors.has(cursor))throw new Error('A paginação RHID veio incompleta.');
      cursors.add(cursor);
    }
    throw new Error('A lista RHID excedeu o limite seguro de páginas.');
  }
  async function attachments(id,signal){
    const files=await repository.listAttachments('personal',await list(signal),id,{signal,requireCollection:true,namesOnly:true});
    checked(signal);
    return new Set(files.map(file=>String(file.name||'')));
  }
  async function loadSignedMonths({signal}={}){
    const rows=await allItems(signal);
    const months=rows.filter(row=>row?.fields?.STATUS==='ASSINADO').map(row=>String(row.fields.COMPETENCIA||''));
    return [...new Set(months.filter(month=>monthPattern.test(month)))].sort().reverse();
  }
  async function loadMonth(month,{signal,signedOnly=false}={}){
    if(!monthPattern.test(String(month||'')))throw new Error('Competência RHID inválida.');
    const rows=(await allItems(signal)).filter(row=>String(row?.fields?.COMPETENCIA||'')===month);
    const keys=new Set();
    const result=[];
    for(const row of rows){
      const id=String(row?.id||''),supplierId=String(row?.fields?.FORNECEDOR_ID||'');
      const key=recordKey(month,supplierId);
      if(!id||!supplierPattern.test(supplierId)||row.fields.Title!==key||keys.has(key))throw new Error('A lista RHID contém registros ambíguos.');
      keys.add(key);
      const statusSigned=String(row.fields.STATUS||'')==='ASSINADO';
      if(signedOnly&&!statusSigned)continue;
      const files=await attachments(id,signal);
      const signedAttachment=files.has(signedName(month,supplierId));
      if(signedOnly&&!signedAttachment)continue;
      result.push({id,month,supplier:{id:supplierId,name:String(row.fields.FORNECEDOR||'')},
        original:files.has(originalName(month,supplierId)),signedAttachment,signed:signedAttachment&&statusSigned});
    }
    return result.sort((a,b)=>a.supplier.name.localeCompare(b.supplier.name,'pt-BR'));
  }
  async function saveOriginals(entries,{signal}={}){
    if(!Array.isArray(entries)||!entries.length)throw new Error('Selecione ao menos um fornecedor RHID.');
    const month=String(entries[0]?.report?.month||''),supplierIds=new Set();
    for(const {report,pdf} of entries){
      const supplierId=String(report?.supplier?.id||''),name=String(report?.supplier?.name||'').trim();
      if(!monthPattern.test(month)||report?.month!==month||!supplierPattern.test(supplierId)||!name||supplierIds.has(supplierId)||pdf?.type!=='application/pdf'||!pdf.size)throw new Error('Relatório RHID inválido.');
      supplierIds.add(supplierId);
    }
    const id=await list(signal),rows=await loadMonth(month,{signal}),bySupplier=new Map(rows.map(row=>[row.supplier.id,row]));
    const confirmed=[];
    for(const {report,pdf} of entries){
      checked(signal);
      const supplierId=String(report.supplier.id),name=String(report.supplier.name).trim();
      let existing=bySupplier.get(supplierId);
      if(!existing){
        try{
          const created=await repository.createItem('personal',id,{Title:recordKey(month,supplierId),FORNECEDOR:name,FORNECEDOR_ID:supplierId,COMPETENCIA:month,STATUS:'PENDENTE'},{signal});
          if(!created?.id)throw new Error('O SharePoint não confirmou a linha RHID.');
          existing={id:String(created.id),month,supplier:{id:supplierId,name},original:false,signed:false};
        }catch(error){
          existing=(await loadMonth(month,{signal})).find(row=>row.supplier.id===supplierId);
          if(!existing)throw error;
        }
        bySupplier.set(supplierId,existing);
      }
      if(!existing.original){
        const fileName=originalName(month,supplierId);
        try{await repository.uploadAttachment('personal',id,existing.id,pdf,fileName,{signal});}
        catch(error){if(!(await attachments(existing.id,signal)).has(fileName))throw error;}
        if(!(await attachments(existing.id,signal)).has(fileName))throw new Error('O PDF original não foi confirmado no SharePoint.');
        existing={...existing,original:true};bySupplier.set(supplierId,existing);
      }
      confirmed.push(existing);
    }
    return confirmed;
  }
  async function saveOriginal(report,pdf,options={}){
    return (await saveOriginals([{report,pdf}],options))[0];
  }
  async function saveSigned(record,pdf,{signal}={}){
    if(!record?.id||!monthPattern.test(String(record.month||''))||!supplierPattern.test(String(record.supplier?.id||''))||pdf?.type!=='application/pdf'||!pdf.size)throw new Error('PDF assinado inválido.');
    const id=await list(signal),name=signedName(record.month,record.supplier.id);
    let current=(await loadMonth(record.month,{signal})).find(row=>row.id===record.id);
    if(current?.supplier.id!==String(record.supplier.id))throw new Error('O fornecedor RHID mudou. Atualize a galeria.');
    if(!current?.original)throw new Error('O PDF original não está disponível.');
    if(!current.signedAttachment){
      try{await repository.uploadAttachment('personal',id,record.id,pdf,name,{signal});}
      catch(error){if(!(await attachments(record.id,signal)).has(name))throw error;}
    }
    return confirmSigned(record,{signal});
  }
  async function confirmSigned(record,{signal}={}){
    if(!record?.id||!monthPattern.test(String(record.month||''))||!supplierPattern.test(String(record.supplier?.id||'')))throw new Error('Registro RHID inválido.');
    const id=await list(signal);
    let current=(await loadMonth(record.month,{signal})).find(row=>row.id===record.id);
    if(current?.supplier.id!==String(record.supplier.id))throw new Error('O fornecedor RHID mudou. Atualize a galeria.');
    if(!current?.original||!current.signedAttachment)throw new Error('O PDF assinado não foi confirmado no SharePoint.');
    if(current.signed)return current;
    const item=await repository.getItem('personal',id,record.id,'$expand=fields',{signal});
    if(String(item?.fields?.STATUS||'')!=='ASSINADO'){
      await repository.updateItem('personal',id,record.id,{STATUS:'ASSINADO'},{signal,eTag:item?.eTag||item?.['@odata.etag']});
    }
    current=(await loadMonth(record.month,{signal})).find(row=>row.id===record.id);
    if(!current?.signed)throw new Error('O estado assinado não foi confirmado no SharePoint.');
    return current;
  }
  async function downloadPdf(record,fileName,{signal}={}){
    const month=String(record?.month||''),supplierId=String(record?.supplier?.id||'');
    if(!monthPattern.test(month)||!supplierPattern.test(supplierId)||!record?.id)throw new Error('Relatório RHID inválido.');
    const bytes=await repository.downloadAttachment('personal',await list(signal),record.id,fileName(month,supplierId),{signal});
    checked(signal);
    return new Blob([bytes],{type:'application/pdf'});
  }
  async function downloadSigned(record,options){
    if(record?.signed!==true)throw new Error('O PDF assinado não foi confirmado no SharePoint.');
    return downloadPdf(record,signedName,options);
  }
  async function downloadSignedAttachment(record,options){
    if(record?.signedAttachment!==true)throw new Error('O anexo PDF assinado não está disponível.');
    return downloadPdf(record,signedName,options);
  }
  async function downloadExistingPdfs(records,{signal}={}){
    if(!Array.isArray(records)||!records.length)throw new Error('Nenhum fornecedor está listado na galeria RHID.');
    const month=String(records[0]?.month||'');
    if(!monthPattern.test(month)||records.some(record=>record?.month!==month))throw new Error('Os fornecedores não pertencem à mesma competência RHID.');
    const sources=[];
    for(const record of records){
      checked(signal);
      if(!record?.id||!supplierPattern.test(String(record.supplier?.id||'')))throw new Error('Registro RHID inválido.');
      if(record.original===true)sources.push({record,kind:'original'});
      if(record.signedAttachment===true)sources.push({record,kind:'assinado'});
    }
    if(!sources.length)throw new Error('Nenhum PDF existente está disponível nesta galeria.');
    const {PDFDocument}=await import('pdf-lib');
    const combined=await PDFDocument.create();
    combined.setTitle(`Relatórios RHID - ${month}`);
    for(const {record,kind} of sources){
      checked(signal);
      try{
        const blob=kind==='original'
          ?await downloadPdf(record,originalName,{signal})
          :await downloadSignedAttachment(record,{signal});
        checked(signal);
        const source=await PDFDocument.load(await blob.arrayBuffer(),{throwOnInvalidObject:true,updateMetadata:false});
        checked(signal);
        const indices=source.getPageIndices();
        if(!indices.length)throw new Error('O PDF não contém páginas.');
        const pages=await combined.copyPages(source,indices);
        checked(signal);
        for(const page of pages)combined.addPage(page);
      }catch(error){
        checked(signal);
        throw new Error(`Não foi possível incluir o PDF ${kind} de ${record.supplier.name}. ${error?.message||'Arquivo inválido.'}`,{cause:error});
      }
    }
    checked(signal);
    const bytes=await combined.save();
    checked(signal);
    return new Blob([bytes],{type:'application/pdf'});
  }
  return Object.freeze({loadMonth,loadSignedMonths,saveOriginal,saveOriginals,saveSigned,confirmSigned,
    downloadOriginal:(record,options)=>downloadPdf(record,originalName,options),downloadSigned,downloadExistingPdfs});
}
