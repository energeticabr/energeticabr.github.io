import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';

export function createRhidMonthlySigningView({document:doc=globalThis.document,data,signal,onPreviewOriginal=async()=>{},onAddSuppliers=async()=>{},onChange=()=>{},onClose=()=>{}}={}){
  if(!doc?.body||typeof data?.loadMonth!=='function'||typeof data?.saveSigned!=='function')throw new TypeError('Galeria RHID indisponível.');
  const element=doc.createElement('div');element.className='rhid-signing-overlay';element.hidden=true;
  const dialog=doc.createElement('section');dialog.className='rhid-signing-dialog';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label','Relatórios RHID para assinatura');dialog.tabIndex=-1;
  element.append(dialog);doc.body.append(element);
  let month='',rows=[],busy=false,destroyed=false,returnFocus=null,app=null,oldInert=false,oldOverflow='';
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function renderSupplier(row){
    const id=escape(row.id), name=escape(row.supplier.name);
    const disabled=busy||!row.original?' disabled':'';
    const status=row.signed?'PDF assinado recebido':row.signedAttachment?'PDF recebido; confirme o registro'
      :row.original?'PDF original pendente de assinatura':'PDF original ainda não disponível';
    const attachmentAction=row.signed?'':row.signedAttachment
      ?`<button type="button" class="rhid-signing-action" data-rhid-confirm="${id}"${busy?' disabled':''}>Confirmar recebimento</button>`
      :`<label class="rhid-signing-action">Anexar PDF assinado<input type="file" accept="application/pdf,.pdf" aria-label="Anexar PDF assinado de ${name}" data-rhid-signed="${id}"${disabled}></label>`;
    return `<li class="${row.signed?'is-signed':''}">
      <button type="button" class="rhid-signing-pdf" data-rhid-original="${id}" aria-label="Abrir PDF original de ${name}" title="Abrir PDF original"${disabled}>${PDF_ATTACHMENT_ICON}</button>
      <div class="rhid-signing-supplier">
        <strong>${name}</strong>
        <span>${status}</span>
        ${attachmentAction}
      </div>
    </li>`;
  }
  function render(message='',error=false){
    const pending=rows.filter(row=>!row.signed);
    dialog.innerHTML=`<header>
      <button type="button" data-rhid-close aria-label="Fechar galeria RHID">×</button>
      <h2>Relatórios RHID • ${escape(month)}</h2>
      <button type="button" data-rhid-add${busy?' disabled':''}>Adicionar fornecedores</button>
    </header>
      <p class="rhid-signing-intro">Abra o PDF de cada fornecedor, recolha a assinatura e envie o documento assinado.</p>
      ${message?`<p role="${error?'alert':'status'}" class="rhid-signing-notice">${escape(message)}</p>`:''}
      ${!rows.length?'<p role="status">Nenhum documento RHID foi encontrado para esta competência.</p>':!pending.length?'<p role="status">Todos os documentos foram assinados.</p>':''}
      <ul>${rows.map(renderSupplier).join('')}</ul>`;
  }
  async function refresh(){
    rows=await data.loadMonth(month,{signal});onChange(rows);render();return rows;
  }
  function close(){
    if(element.hidden)return;
    element.hidden=true;doc.body.style.overflow=oldOverflow;if(app)app.inert=oldInert;
    onClose();returnFocus?.focus?.({preventScroll:true});returnFocus=null;
  }
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-rhid-close]')){close();return;}
    if(event.target.closest('[data-rhid-add]')){if(!busy)void Promise.resolve(onAddSuppliers()).catch(error=>render(error?.message||'Não foi possível adicionar fornecedores.',true));return;}
    const confirm=event.target.closest('[data-rhid-confirm]');
    if(confirm){
      if(busy)return;
      const record=rows.find(row=>row.id===confirm.dataset.rhidConfirm);
      if(!record)return;
      busy=true;render(`Confirmando PDF de ${record.supplier.name}…`);
      void Promise.resolve(data.confirmSigned(record,{signal})).then(refresh).then(()=>{busy=false;render();}).catch(error=>{busy=false;if(!signal?.aborted)render(error?.message||'Não foi possível confirmar o PDF.',true);});
      return;
    }
    const trigger=event.target.closest('[data-rhid-original]');if(!trigger||busy)return;
    const record=rows.find(row=>row.id===trigger.dataset.rhidOriginal);
    if(record)void Promise.resolve(onPreviewOriginal(record)).catch(error=>render(error?.message||'Não foi possível abrir o PDF.',true));
  });
  dialog.addEventListener('change',event=>{
    const input=event.target.closest('[data-rhid-signed]');if(!input||busy)return;
    const file=input.files?.[0],record=rows.find(row=>row.id===input.dataset.rhidSigned);
    if(!record||!file)return;
    if(file.type!=='application/pdf'||!file.name.toLowerCase().endsWith('.pdf')){render('Selecione um PDF assinado.',true);return;}
    busy=true;render(`Enviando PDF assinado de ${record.supplier.name}…`);
    void Promise.resolve(data.saveSigned(record,file,{signal})).then(refresh).then(()=>{busy=false;render();}).catch(error=>{busy=false;if(!signal?.aborted)render(error?.message||'Não foi possível enviar o PDF assinado.',true);});
  });
  element.addEventListener('click',event=>{if(event.target===element)close();});
  element.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close();}});
  return Object.freeze({element,async open(selectedMonth){
    if(destroyed)throw new Error('Galeria RHID encerrada.');
    month=selectedMonth;returnFocus=doc.activeElement;app=doc.getElementById('app');oldInert=Boolean(app?.inert);oldOverflow=doc.body.style.overflow;
    doc.body.style.overflow='hidden';if(app)app.inert=true;element.hidden=false;render('Carregando documentos RHID…');dialog.focus();
    try{await refresh();}catch(error){render(error?.message||'Não foi possível carregar a galeria.',true);throw error;}
  },close,refresh,destroy(){if(destroyed)return;close();destroyed=true;element.remove();}});
}
