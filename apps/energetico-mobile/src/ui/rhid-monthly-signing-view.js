import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';

export function createRhidMonthlySigningView({document:doc=globalThis.document,data,signal,signedOnly=false,
  onPreviewOriginal=async()=>{},onPreviewSigned=async()=>{},onAddSuppliers=async()=>{},onDownloadAll=null,onScanSigned=async()=>[],onChange=()=>{},onClose=()=>{}}={}){
  if(!doc?.body||typeof data?.loadMonth!=='function'||typeof (signedOnly?data.loadSignedMonths:data.saveSigned)!=='function')throw new TypeError('Galeria RHID indisponível.');
  const element=doc.createElement('div');element.className='rhid-signing-overlay';element.hidden=true;
  const dialog=doc.createElement('section');dialog.className='rhid-signing-dialog';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',signedOnly?'Galeria RHID assinados':'Relatórios RHID para assinatura');dialog.tabIndex=-1;
  element.append(dialog);doc.body.append(element);
  let month='',months=[],rows=[],busy=false,openingSigned=false,destroyed=false,returnFocus=null,app=null,oldInert=false,oldOverflow='',sourceChooserId='';
  let backdropPressed=false;
  let previewRevision=0;
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function renderSupplier(row){
    const id=escape(row.id), name=escape(row.supplier.name);
    const disabled=busy||(!signedOnly&&!row.original)?' disabled':'';
    const preview=signedOnly?'Abrir PDF assinado':'Abrir PDF original';
    const previewAttribute=signedOnly?'data-rhid-preview-signed':'data-rhid-original';
    const status=row.signed?'PDF assinado recebido':row.signedAttachment?'PDF recebido; confirme o registro'
      :row.original?'PDF original pendente de assinatura':'PDF original ainda não disponível';
    const showingSources=sourceChooserId===String(row.id);
    const attachmentAction=row.signed?'':row.signedAttachment
      ?`<button type="button" class="rhid-signing-action" data-rhid-confirm="${id}"${busy?' disabled':''}>Confirmar recebimento</button>`
      :`<div class="rhid-signing-attachment"><button type="button" class="rhid-signing-action" data-rhid-source-toggle="${id}" aria-expanded="${showingSources}" aria-controls="rhid-signing-sources-${id}"${disabled}>Anexar PDF assinado</button>
        <div class="rhid-signing-sources" id="rhid-signing-sources-${id}" role="group" aria-label="Origem do PDF assinado de ${name}" data-rhid-sources="${id}"${showingSources?'':' hidden'}>
          <button type="button" data-rhid-source-scan="${id}"${disabled}>Escanear</button>
          <label class="rhid-signing-action">Galeria de arquivos<input type="file" accept="application/pdf,.pdf" aria-label="Selecionar PDF assinado dos arquivos de ${name}" data-rhid-signed="${id}"${disabled}></label>
          <button type="button" data-rhid-source-cancel="${id}"${disabled}>Cancelar</button>
        </div></div>`;
    return `<li class="${row.signed?'is-signed':''}">
      <button type="button" class="rhid-signing-pdf" ${previewAttribute}="${id}" aria-label="${preview} de ${name}" title="${preview}"${disabled}>${PDF_ATTACHMENT_ICON}</button>
      <div class="rhid-signing-supplier">
        <strong>${name}</strong>
        <span>${status}</span>
        ${attachmentAction}
      </div>
    </li>`;
  }
  function archiveFilter(){
    if(!months.length)return '';
    const choices=months.map(value=>`<option value="${escape(value)}"${value===month?' selected':''}>${escape(value.slice(5))}/${escape(value.slice(0,4))}</option>`).join('');
    return `<div class="rhid-monthly-form"><label>Competência<select data-rhid-signed-month${busy?' disabled':''}>${choices}</select></label></div>`;
  }
  function render(message='',error=false){
    const pending=rows.filter(row=>!row.signed);
    const hasExistingPdfs=rows.some(row=>row.original===true||row.signedAttachment===true);
    const status=signedOnly
      ? !rows.length&&!message?'<p role="status">Nenhum PDF assinado encontrado nesta competência.</p>':''
      : !rows.length?'<p role="status">Nenhum documento RHID foi encontrado para esta competência.</p>'
        : !pending.length?'<p role="status">Todos os documentos foram assinados.</p>':'';
    dialog.innerHTML=`<header>
      <button type="button" data-rhid-close aria-label="Fechar galeria RHID">×</button>
      <h2>${signedOnly?'Galeria RHID assinados':`Relatórios RHID • ${escape(month)}`}</h2>
      ${signedOnly?'':`<div class="rhid-signing-header-actions">
        <button type="button" data-rhid-add${busy?' disabled':''}>Adicionar fornecedores</button>
        <button type="button" data-rhid-download-all aria-label="Baixar todos os PDFs em um único arquivo" title="Abre os PDFs disponíveis em um único arquivo"${busy||!hasExistingPdfs||typeof onDownloadAll!=='function'?' disabled':''}>Baixar todos</button>
      </div>`}
    </header>
      ${signedOnly?archiveFilter():'<p class="rhid-signing-intro">Abra o PDF de cada fornecedor, recolha a assinatura e envie o documento assinado.</p>'}
      ${message?`<p role="${error?'alert':'status'}" class="rhid-signing-notice">${escape(message)}</p>`:''}
      ${status}
      <ul>${rows.map(renderSupplier).join('')}</ul>`;
  }
  async function loadRows(){
    const loaded=await data.loadMonth(month,signedOnly?{signal,signedOnly:true}:{signal});
    signal?.throwIfAborted();
    rows=signedOnly?loaded.filter(row=>row.signed===true):loaded;
    if(!signedOnly)onChange(rows);
  }
  async function refresh(){
    await loadRows();
    render();return rows;
  }
  async function downloadAll(){
    if(busy||signal?.aborted||!rows.some(row=>row.original===true||row.signedAttachment===true))return;
    previewRevision++;
    busy=true;sourceChooserId='';render('Preparando o PDF com todos os relatórios disponíveis…');
    let failure='';
    try{
      await onDownloadAll(rows.slice(), {
        resolveReturnFocus: () => element.hidden ? null : dialog.querySelector('[data-rhid-download-all]:enabled') || dialog,
      });
      signal?.throwIfAborted();
    }catch(error){
      if(!signal?.aborted)failure=error?.message||'Não foi possível abrir o PDF com os relatórios da galeria.';
    }finally{
      busy=false;
      if(!signal?.aborted&&!element.hidden)render(failure,Boolean(failure));
    }
  }
  async function saveSigned(record,file){
    if(busy||signal?.aborted)return;
    if(file.type!=='application/pdf'||!file.name.toLowerCase().endsWith('.pdf')){render('Selecione um PDF assinado.',true);return;}
    busy=true;sourceChooserId='';render(`Enviando PDF assinado de ${record.supplier.name}…`);
    let failure='';
    try{
      await data.saveSigned(record,file,{signal});
      signal?.throwIfAborted();
      await refresh();
    }catch(error){
      if(!signal?.aborted)failure=error?.message||'Não foi possível enviar o PDF assinado.';
    }finally{
      busy=false;
      if(!signal?.aborted&&!element.hidden)render(failure,Boolean(failure));
    }
  }
  async function scanSigned(record){
    if(busy||signal?.aborted)return;
    sourceChooserId='';busy=true;render(`Escaneando PDF assinado de ${record.supplier.name}…`);
    let failure='',uploadStarted=false;
    try{
      const selected=await onScanSigned(record,{signal});
      signal?.throwIfAborted();
      if(element.hidden)return;
      const files=Array.isArray(selected)?selected:selected?[selected]:[];
      if(files.length>1)throw new Error('Escaneie um PDF por fornecedor.');
      if(files.length){uploadStarted=true;busy=false;await saveSigned(record,files[0]);}
    }catch(error){
      if(!signal?.aborted)failure=error?.message||'Não foi possível escanear o PDF assinado.';
    }finally{
      if(!uploadStarted){busy=false;if(!signal?.aborted&&!element.hidden)render(failure,Boolean(failure));}
    }
  }
  function close(){
    if(element.hidden)return;
    backdropPressed=false;element.hidden=true;doc.body.style.overflow=oldOverflow;if(app)app.inert=oldInert;
    onClose();returnFocus?.focus?.({preventScroll:true});returnFocus=null;
  }
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-rhid-close]')){close();return;}
    if(event.target.closest('[data-rhid-add]')){if(!busy)void Promise.resolve(onAddSuppliers()).catch(error=>render(error?.message||'Não foi possível adicionar fornecedores.',true));return;}
    if(event.target.closest('[data-rhid-download-all]')){void downloadAll();return;}
    const toggle=event.target.closest('[data-rhid-source-toggle]');
    if(toggle){if(busy)return;const id=toggle.dataset.rhidSourceToggle;sourceChooserId=sourceChooserId===id?'':id;render();const focusable=sourceChooserId
      ?[...dialog.querySelectorAll('[data-rhid-source-scan]')].find(node=>node.dataset.rhidSourceScan===sourceChooserId)
      :[...dialog.querySelectorAll('[data-rhid-source-toggle]')].find(node=>node.dataset.rhidSourceToggle===id);focusable?.focus?.({preventScroll:true});return;}
    const cancelSource=event.target.closest('[data-rhid-source-cancel]');
    if(cancelSource){if(busy)return;const id=cancelSource.dataset.rhidSourceCancel;sourceChooserId='';render();[...dialog.querySelectorAll('[data-rhid-source-toggle]')].find(node=>node.dataset.rhidSourceToggle===id)?.focus?.({preventScroll:true});return;}
    const scan=event.target.closest('[data-rhid-source-scan]');
    if(scan){if(busy)return;const record=rows.find(row=>row.id===scan.dataset.rhidSourceScan);if(record)void scanSigned(record);return;}
    const confirm=event.target.closest('[data-rhid-confirm]');
    if(confirm){
      if(busy)return;
      const record=rows.find(row=>row.id===confirm.dataset.rhidConfirm);
      if(!record)return;
      busy=true;render(`Confirmando PDF de ${record.supplier.name}…`);
      void Promise.resolve(data.confirmSigned(record,{signal})).then(refresh).then(()=>{busy=false;render();}).catch(error=>{busy=false;if(!signal?.aborted)render(error?.message||'Não foi possível confirmar o PDF.',true);});
      return;
    }
    const trigger=event.target.closest('[data-rhid-original], [data-rhid-preview-signed]');if(!trigger||busy)return;
    const record=rows.find(row=>row.id===(signedOnly?trigger.dataset.rhidPreviewSigned:trigger.dataset.rhidOriginal));
    if(!record||openingSigned)return;
    const revision=++previewRevision;
    const isCurrent=()=>revision===previewRevision&&!signal?.aborted&&!element.hidden&&rows.includes(record);
    openingSigned=signedOnly;
    const preview=signedOnly
      ?onPreviewSigned(record,{isCurrent,resolveReturnFocus:()=>isCurrent()&&trigger.isConnected?trigger:null})
      :onPreviewOriginal(record,{isCurrent});
    void Promise.resolve(preview).catch(error=>{
      if(isCurrent())render(error?.message||'Não foi possível abrir o PDF.',true);
    }).finally(()=>{openingSigned=false;});
  });
  dialog.addEventListener('change',event=>{
    const competency=event.target.closest('[data-rhid-signed-month]');
    if(signedOnly&&competency){
      if(busy||!months.includes(competency.value))return;
      month=competency.value;rows=[];busy=true;render('Carregando PDFs assinados…');
      let message='';
      void loadRows().catch(error=>{message=error?.message||'Não foi possível carregar os PDFs assinados.';}).finally(()=>{
        busy=false;
        if(signal?.aborted||element.hidden)return;
        const restoreFocus=doc.activeElement===doc.body||doc.activeElement===dialog;
        render(message,Boolean(message));
        if(restoreFocus)dialog.querySelector('[data-rhid-signed-month]')?.focus();
      });
      return;
    }
    const input=event.target.closest('[data-rhid-signed]');if(!input||busy)return;
    const file=input.files?.[0],record=rows.find(row=>row.id===input.dataset.rhidSigned);
    if(!record||!file)return;
    void saveSigned(record,file);
  });
  element.addEventListener('pointerdown',event=>{backdropPressed=event.target===element;});
  element.addEventListener('pointercancel',()=>{backdropPressed=false;});
  element.addEventListener('click',event=>{
    // The tap that opens the gallery can deliver its later click to this backdrop.
    const dismiss=backdropPressed&&event.target===element;
    backdropPressed=false;
    if(dismiss)close();
  });
  element.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close();}});
  return Object.freeze({element,async open(selectedMonth){
    if(destroyed)throw new Error('Galeria RHID encerrada.');
    month=selectedMonth;returnFocus=doc.activeElement;app=doc.getElementById('app');oldInert=Boolean(app?.inert);oldOverflow=doc.body.style.overflow;
    doc.body.style.overflow='hidden';if(app)app.inert=true;element.hidden=false;render('Carregando documentos RHID…');dialog.focus();
    try{
      if(signedOnly){
        months=await data.loadSignedMonths({signal});
        signal?.throwIfAborted();
        month=months[0]||'';
        if(!month){render('Nenhum PDF assinado foi encontrado.');return;}
      }
      await refresh();
    }catch(error){if(!signal?.aborted)render(error?.message||'Não foi possível carregar a galeria.',true);throw error;}
  },close,refresh,destroy(){if(destroyed)return;close();destroyed=true;element.remove();}});
}
