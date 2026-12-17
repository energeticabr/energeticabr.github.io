import { formatRhidMonthlyHours, rhidNameKey } from '../chat/rhid-monthly-model.js';
import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';

export function createRhidMonthlySigningView({document:doc=globalThis.document,data,signal,signedOnly=false,previewDate='',
  loadMonthlySummary=null,onOpenInconsistencies=()=>{},onPreviewOriginal=async()=>{},onPreviewSigned=async()=>{},onPreviewDraft=async()=>{},onAddSuppliers=async()=>{},onDownloadAll=null,onScanSigned=async()=>[],
  onSignDigital=null,onEditSignature=null,onChange=()=>{},onClose=()=>{}}={}){
  if(!doc?.body||typeof data?.loadMonth!=='function'||(!previewDate&&typeof (signedOnly?data.loadSignedMonths:data.saveSigned)!=='function'))throw new TypeError('Galeria RHID indisponível.');
  const element=doc.createElement('div');element.className='rhid-signing-overlay';element.hidden=true;
  const dialog=doc.createElement('section');dialog.className='rhid-signing-dialog';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',previewDate?'Prévia dos relatórios RHID':signedOnly?'Galeria RHID assinados':'Relatórios RHID para assinatura');dialog.tabIndex=-1;
  const canDeleteSigned = Boolean(previewDate && typeof data.deleteSigned === 'function');
  const deleteConfirmation = doc.createElement('dialog');
  deleteConfirmation.className = 'rhid-signing-delete-confirmation';
  deleteConfirmation.setAttribute('role', 'alertdialog');
  deleteConfirmation.setAttribute('aria-modal', 'true');
  deleteConfirmation.setAttribute('aria-labelledby', 'rhid-signing-delete-question');
  deleteConfirmation.innerHTML = `
    <h2 id="rhid-signing-delete-question">tem certeza que deseja deletar o documento assinado?</h2>
    <div class="rhid-signing-delete-actions">
      <button type="button" class="rhid-signing-action" data-rhid-cancel-delete autofocus>Não</button>
      <button type="button" class="rhid-signing-action rhid-signing-danger" data-rhid-confirm-delete>Sim</button>
    </div>`;
  element.append(dialog);
  if (canDeleteSigned) element.append(deleteConfirmation);
  doc.body.append(element);
  let deleteTarget = null;
  let month='',months=[],rows=[],busy=false,openingSigned=false,destroyed=false,returnFocus=null,app=null,oldInert=false,oldOverflow='',sourceChooserId='';
  let backdropPressed=false;
  let monthlySummary;
  const expandable = !signedOnly && typeof loadMonthlySummary === 'function';
  function inconsistencyLabel(row) {
    const name = rhidNameKey(row.supplier.name);
    const inconsistencyCounts = monthlySummary?.counts;
    const count = inconsistencyCounts?.has(name) ? inconsistencyCounts.get(name) : 0;
    const value = monthlySummary === undefined ? '…' : !inconsistencyCounts || count === null ? '—' : count;
    return `Inconsistências (${value})`;
  }
  function renderHours(id) {
    if (monthlySummary === undefined) return '<p>Consultando horas…</p>';
    const hours = monthlySummary?.hours?.get(id);
    if (!hours) return '<p>Comparação de horas indisponível.</p>';
    const { workedMinutes, expectedMonthMinutes, expectedPeriodMinutes, incompleteDays } = hours;
    const format = minutes => minutes === null ? 'Indisponível' : formatRhidMonthlyHours(minutes);
    const balance = workedMinutes - expectedPeriodMinutes;
    const difference = expectedPeriodMinutes === null ? 'Indisponível'
      : balance === 0 ? 'Dentro da meta'
        : `${format(Math.abs(balance))} ${balance < 0 ? 'abaixo' : 'acima'} da meta`;
    return `<dl>
      <div><dt>Horas trabalhadas</dt><dd>${format(workedMinutes)}</dd></div>
      <div><dt>Horas esperadas no mês</dt><dd>${format(expectedMonthMinutes)}</dd></div>
      ${previewDate ? `<div><dt>Horas esperadas na prévia</dt><dd>${format(expectedPeriodMinutes)}</dd></div>` : ''}
      <div><dt>${previewDate ? 'Saldo da prévia' : 'Saldo do mês'}</dt><dd>${difference}</dd></div>
    </dl>${incompleteDays ? '<p>Dias com batidas incompletas estão fora do total.</p>' : ''}
    ${expectedMonthMinutes === null ? '<p>Descritivo Presença indisponível para conferir feriados.</p>' : ''}`;
  }
  function setMonthlySummary(summary) {
    monthlySummary = summary;
    const suppliersById = new Map(rows.map(row => [String(row.id), row]));
    for (const button of dialog.querySelectorAll('[data-rhid-inconsistencies]')) {
      const row = suppliersById.get(button.dataset.rhidInconsistencies);
      button.textContent = inconsistencyLabel(row);
      button.setAttribute('aria-label', `${button.textContent} de ${row.supplier.name}`);
      button.disabled = busy;
    }
    for (const panel of dialog.querySelectorAll('[data-rhid-hours]')) {
      panel.innerHTML = renderHours(panel.dataset.rhidHours);
    }
  }
  let previewRevision=0;
  const drafts=new Map();
  let attachmentError=null;
  const canSign = row => !signedOnly && row.original && !row.signed && !row.signedAttachment
    && !drafts.has(row.id);
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function renderSupplier(row, expanded){
    const id=escape(row.id), name=escape(row.supplier.name);
    const signedPreview=previewDate && row.signed;
    const changedDates=row.changedDates || [];
    const divergent=signedPreview && (changedDates.length || row.changedSupplier);
    const dates=changedDates.map(date=>date.split('-').reverse().join('/')).join(', ');
    const discrepancy=divergent
      ? `Inconsistência: dados alterados após a assinatura.${dates ? ` Datas: ${dates}.` : ''}${row.changedSupplier ? ' O nome do fornecedor mudou.' : ''}`
      : row.comparisonUnavailable ? 'Não foi possível conferir os dados da prévia assinada.' : '';
    const disabled=busy||(!signedOnly&&!row.original)?' disabled':'';
    const preview=signedOnly||signedPreview?'Abrir PDF assinado':previewDate?'Abrir PDF da prévia':'Abrir PDF original';
    const previewAttribute=signedOnly?'data-rhid-preview-signed':'data-rhid-original';
    const status=signedPreview?'Prévia assinada':previewDate?'Prévia do relatório':row.signed?'PDF assinado recebido':row.signedAttachment?'PDF recebido; confirme o registro'
      :row.original?'PDF original pendente de assinatura':'PDF original ainda não disponível';
    const showingSources=sourceChooserId===String(row.id);
    const draft=drafts.get(row.id);
    const attachmentAction=previewDate?'<button type="button" class="rhid-signing-action" disabled>Anexar PDF assinado</button>':row.signed?'':row.signedAttachment
      ?`<button type="button" class="rhid-signing-action" data-rhid-confirm="${id}"${busy?' disabled':''}>Confirmar recebimento</button>`
      :draft?`<section class="rhid-signing-draft" aria-label="PDF selecionado de ${name}" data-rhid-draft="${id}">
        <button type="button" class="rhid-signing-draft-file" data-rhid-draft-preview="${id}"${disabled}>${PDF_ATTACHMENT_ICON}${escape(draft.name)}</button>
        <div class="rhid-signing-draft-actions">
          <button type="button" class="rhid-signing-action" data-rhid-submit="${id}"${disabled}>Submeter</button>
          <button type="button" class="rhid-signing-action" data-rhid-draft-cancel="${id}"${disabled}>Cancelar</button>
        </div>
      </section>`
      :`<div class="rhid-signing-attachment"><button type="button" class="rhid-signing-action" data-rhid-source-toggle="${id}" aria-expanded="${showingSources}" aria-controls="rhid-signing-sources-${id}"${disabled}>Anexar PDF assinado</button>
        <div class="rhid-signing-sources" id="rhid-signing-sources-${id}" role="group" aria-label="Origem do PDF assinado de ${name}" data-rhid-sources="${id}"${showingSources?'':' hidden'}>
          <button type="button" data-rhid-source-scan="${id}"${disabled}>Escanear</button>
          <label class="rhid-signing-action">Galeria de arquivos<input type="file" accept="application/pdf,.pdf" aria-label="Selecionar PDF assinado dos arquivos de ${name}" data-rhid-signed="${id}"${disabled}></label>
          <button type="button" data-rhid-source-cancel="${id}"${disabled}>Cancelar</button>
        </div></div>`;
    const controls = `
        ${expandable ? `<div class="rhid-signing-hours" data-rhid-hours="${id}" aria-live="polite">${renderHours(String(row.id))}</div>` : ''}
        <span>${status}</span>
        ${expandable ? `<button type="button" class="rhid-signing-action rhid-signing-inconsistencies" data-rhid-inconsistencies="${id}" aria-haspopup="dialog" aria-label="${inconsistencyLabel(row)} de ${name}"${busy||monthlySummary===undefined?' disabled':''}>${inconsistencyLabel(row)}</button>` : ''}
        ${onSignDigital && canSign(row) ? `<button type="button" class="rhid-signing-action rhid-signing-digital" data-rhid-sign-digital="${id}" aria-label="Assinar digitalmente o relatório de ${name}"${disabled}>✍️ Assinar digitalmente</button>` : ''}
        ${onEditSignature && signedPreview ? `<button type="button" class="rhid-signing-action" data-rhid-edit-signature="${id}" aria-label="Editar assinatura de ${name}"${disabled}>Editar assinatura</button>` : ''}
        ${canDeleteSigned && signedPreview ? `<button type="button" class="rhid-signing-action rhid-signing-danger" data-rhid-delete-signature="${id}" aria-haspopup="dialog" aria-label="Deletar assinatura de ${name}"${disabled}>Deletar assinatura</button>` : ''}
        ${attachmentAction}
        ${attachmentError?.id===row.id?`<p role="alert" class="rhid-signing-notice">${escape(attachmentError.message)}</p>`:''}`;
    return `<li class="${divergent?'is-divergent':row.comparisonUnavailable?'':row.signed?'is-signed':''}">
      <button type="button" class="rhid-signing-pdf" ${previewAttribute}="${id}" aria-label="${preview} de ${name}" title="${preview}"${disabled}>${PDF_ATTACHMENT_ICON}</button>
      ${expandable ? `<details class="rhid-signing-supplier" data-rhid-supplier-details="${id}"${expanded?' open':''}>
        <summary><strong>${name}</strong></summary>
        <div class="rhid-signing-supplier-body">${controls}</div>
      </details>` : `<div class="rhid-signing-supplier"><strong>${name}</strong>${controls}</div>`}
      ${discrepancy ? `<p class="rhid-signing-discrepancy">${escape(discrepancy)}</p>` : ''}
    </li>`;
  }
  function archiveFilter(){
    if(!months.length)return '';
    const choices=months.map(value=>`<option value="${escape(value)}"${value===month?' selected':''}>${escape(value.slice(5))}/${escape(value.slice(0,4))}</option>`).join('');
    return `<div class="rhid-monthly-form"><label>Competência<select data-rhid-signed-month${busy?' disabled':''}>${choices}</select></label></div>`;
  }
  function render(message='',error=false){
    const scrollTop=dialog.scrollTop;
    const expanded=new Set([...dialog.querySelectorAll('[data-rhid-supplier-details][open]')].map(node=>node.dataset.rhidSupplierDetails));
    const pending=rows.filter(row=>!row.signed);
    const hasExistingPdfs=rows.some(row=>row.original===true||row.signedAttachment===true);
    const status=previewDate
      ? !rows.length&&!message?'<p role="status">Nenhum fornecedor com registros RHID neste período.</p>':''
      : signedOnly
      ? !rows.length&&!message?'<p role="status">Nenhum PDF assinado encontrado nesta competência.</p>':''
      : !rows.length?'<p role="status">Nenhum documento RHID foi encontrado para esta competência.</p>'
        : !pending.length?'<p role="status">Todos os documentos foram assinados.</p>':'';
    dialog.innerHTML=`<header>
      <button type="button" data-rhid-close aria-label="Fechar galeria RHID">×</button>
      <h2>${signedOnly?'Galeria RHID assinados':`Relatórios RHID • ${escape(month)}`}</h2>
      ${signedOnly?'':`<div class="rhid-signing-header-actions">
        <button type="button" data-rhid-add${busy||previewDate?' disabled':''}>Adicionar fornecedores</button>
        <button type="button" data-rhid-download-all aria-label="Baixar todos os PDFs em um único arquivo" title="Abre os PDFs disponíveis em um único arquivo"${busy||!hasExistingPdfs||typeof onDownloadAll!=='function'?' disabled':''}>Baixar todos</button>
      </div>`}
    </header>
      ${previewDate?`<p class="rhid-signing-intro">Prévia de 01/12/2026 a ${escape(previewDate.split('-').reverse().join('/'))}. Consulta dos registros de presença.</p>`
        :signedOnly?archiveFilter():'<p class="rhid-signing-intro">Abra o PDF de cada fornecedor, recolha a assinatura e envie o documento assinado.</p>'}
      ${message?`<p role="${error?'alert':'status'}" class="rhid-signing-notice">${escape(message)}</p>`:''}
      ${status}
      <ul>${(signedOnly||previewDate?rows:pending).map(row=>renderSupplier(row,expanded.has(String(row.id)))).join('')}</ul>`;
    dialog.scrollTop=scrollTop;
  }
  async function loadRows(){
    const loaded=await data.loadMonth(month,signedOnly?{signal,signedOnly:true}:{signal});
    signal?.throwIfAborted();
    rows=signedOnly?loaded.filter(row=>row.signed===true):loaded;
    const pendingIds=new Set(rows.filter(row=>row.original&&!row.signed&&!row.signedAttachment).map(row=>row.id));
    for(const id of drafts.keys())if(!pendingIds.has(id))drafts.delete(id);
    if(!signedOnly&&!previewDate)onChange(rows);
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
    if(busy||signal?.aborted||element.hidden)return;
    busy=true;sourceChooserId='';attachmentError=null;
    render(`Enviando PDF assinado de ${record.supplier.name}…`);
    let failure='';
    try{
      await data.saveSigned(record,file,{signal});
      signal?.throwIfAborted();
      drafts.delete(record.id);
      await loadRows();
    }catch(error){
      if(!signal?.aborted)failure=error?.message||'Não foi possível enviar o PDF assinado.';
    }finally{
      busy=false;
      if(!signal?.aborted&&!element.hidden){
        if(failure)attachmentError={id:record.id,message:failure};
        render();
        if(failure)focusSupplierControl('data-rhid-submit',record.id);
      }
    }
  }
  function focusSupplierControl(attribute,id){
    [...dialog.querySelectorAll(`[${attribute}]:enabled`)].find(node=>node.getAttribute(attribute)===id)?.focus({preventScroll:true});
  }
  function dismissDeleteConfirmation(restoreFocus = false) {
    if (!deleteTarget) return;
    const { id } = deleteTarget;
    deleteTarget = null;
    dialog.inert = false;
    if (typeof deleteConfirmation.close === 'function') deleteConfirmation.close();
    else deleteConfirmation.removeAttribute('open');
    if (restoreFocus) focusSupplierControl('data-rhid-delete-signature', String(id));
  }
  async function deleteSigned() {
    const record = deleteTarget;
    if (!record || busy || signal?.aborted || element.hidden || !rows.includes(record)) return;
    busy = true;
    attachmentError = null;
    dismissDeleteConfirmation();
    render('Deletando documento assinado…');
    let deleted = false;
    try {
      const updated = await data.deleteSigned(record, { signal });
      signal?.throwIfAborted();
      if (element.hidden) return;
      rows = rows.map(row => row.id === record.id ? updated : row);
      deleted = true;
      onChange(rows);
    } catch (error) {
      if (!signal?.aborted) attachmentError = { id: record.id, message: error?.message || 'Não foi possível deletar o documento assinado.' };
    } finally {
      busy = false;
      if (!signal?.aborted && !element.hidden) {
        render(deleted ? 'Documento assinado deletado.' : '');
        focusSupplierControl(deleted ? 'data-rhid-original' : 'data-rhid-delete-signature', String(record.id));
      }
    }
  }
  deleteConfirmation.querySelector('[data-rhid-confirm-delete]').addEventListener('click', () => void deleteSigned());
  deleteConfirmation.querySelector('[data-rhid-cancel-delete]').addEventListener('click', () => dismissDeleteConfirmation(true));
  deleteConfirmation.addEventListener('cancel', event => {
    event.preventDefault();
    dismissDeleteConfirmation(true);
  });
  async function stageSigned(record,selectFile,readingMessage){
    if(busy||signal?.aborted||element.hidden)return;
    attachmentError=null;busy=true;render(readingMessage);
    const revision=++previewRevision;
    try{
      const file=await selectFile();
      if(!file)return;
      const header=await file.slice(0,1024).text();
      if(!/%PDF-\d\.\d/.test(header))throw new Error('Selecione um arquivo PDF válido.');
      signal?.throwIfAborted();
      if(revision!==previewRevision||element.hidden||!rows.includes(record))return;
      const name=file.name||'assinado.pdf';
      const pdfName=/\.pdf$/i.test(name)?name:`${name}.pdf`;
      drafts.set(record.id,file.type==='application/pdf'&&file.name===pdfName
        ?file:new File([file],pdfName,{type:'application/pdf',lastModified:file.lastModified}));
      sourceChooserId='';
    }catch(error){
      if(!signal?.aborted&&revision===previewRevision){
        attachmentError={id:record.id,message:error?.message||'Não foi possível ler o PDF assinado.'};
      }
    }finally{
      busy=false;
      if(!signal?.aborted&&!element.hidden){
        render();
        focusSupplierControl(drafts.has(record.id)?'data-rhid-draft-preview':'data-rhid-source-toggle',record.id);
      }
    }
  }
  function scanSigned(record){
    return stageSigned(record,async()=>{
      const selected=await onScanSigned(record,{signal});
      const files=Array.isArray(selected)?selected:selected?[selected]:[];
      if(files.length>1)throw new Error('Escaneie um PDF por fornecedor.');
      const [file]=files;
      if(file?.type!=='image/jpeg')return file;
      const {mergeAttachmentPdf}=await import('../web/append-attachment-pdf.js');
      return mergeAttachmentPdf([{blob:file,name:file.name}],file.name,{signal});
    },`Escaneando PDF assinado de ${record.supplier.name}…`);
  }
  function close(){
    if(element.hidden)return;
    dismissDeleteConfirmation();
    previewRevision++;drafts.clear();attachmentError=null;sourceChooserId='';
    backdropPressed=false;delete element.dataset.rhidSuspended;element.hidden=true;doc.body.style.overflow=oldOverflow;if(app)app.inert=oldInert;
    onClose();returnFocus?.focus?.({preventScroll:true});returnFocus=null;
  }
  dialog.addEventListener('click',event=>{
    if (deleteTarget) return;
    if(event.target.closest('[data-rhid-close]')){close();return;}
    if(event.target.closest('[data-rhid-add]')){if(!busy)void Promise.resolve(onAddSuppliers()).catch(error=>render(error?.message||'Não foi possível adicionar fornecedores.',true));return;}
    if(event.target.closest('[data-rhid-download-all]')){void downloadAll();return;}
    const deleteButton = event.target.closest('[data-rhid-delete-signature]');
    if (deleteButton) {
      if (!canDeleteSigned || busy || deleteButton.disabled || signal?.aborted || element.dataset.rhidSuspended) return;
      const record = rows.find(row => String(row.id) === deleteButton.dataset.rhidDeleteSignature && row.signed);
      if (!record) return;
      previewRevision++;
      deleteTarget = record;
      dialog.inert = true;
      if (typeof deleteConfirmation.showModal === 'function') deleteConfirmation.showModal();
      else deleteConfirmation.setAttribute('open', '');
      deleteConfirmation.querySelector('[data-rhid-cancel-delete]').focus({ preventScroll: true });
      return;
    }
    const inconsistency=event.target.closest('[data-rhid-inconsistencies]');
    if(inconsistency){
      if(!busy&&!inconsistency.disabled&&!element.dataset.rhidSuspended){
        const record=rows.find(row=>String(row.id)===inconsistency.dataset.rhidInconsistencies);
        if(record){previewRevision++;onOpenInconsistencies(record);}
      }
      return;
    }
    const toggle=event.target.closest('[data-rhid-source-toggle]');
    if(toggle){if(busy)return;const id=toggle.dataset.rhidSourceToggle;attachmentError=null;sourceChooserId=sourceChooserId===id?'':id;render();
      focusSupplierControl(sourceChooserId?'data-rhid-source-scan':'data-rhid-source-toggle',id);return;}
    const cancelSource=event.target.closest('[data-rhid-source-cancel]');
    if(cancelSource){if(busy)return;const id=cancelSource.dataset.rhidSourceCancel;attachmentError=null;sourceChooserId='';render();focusSupplierControl('data-rhid-source-toggle',id);return;}
    const scan=event.target.closest('[data-rhid-source-scan]');
    if(scan){if(busy)return;const record=rows.find(row=>row.id===scan.dataset.rhidSourceScan);if(record)void scanSigned(record);return;}
    const cancelDraft=event.target.closest('[data-rhid-draft-cancel]');
    if(cancelDraft){
      if(busy)return;
      const id=cancelDraft.dataset.rhidDraftCancel;
      drafts.delete(id);attachmentError=null;render();focusSupplierControl('data-rhid-source-toggle',id);return;
    }
    const submit=event.target.closest('[data-rhid-submit]');
    if(submit){
      const id=submit.dataset.rhidSubmit,file=drafts.get(id),record=rows.find(row=>row.id===id);
      if(file&&record?.original&&!record.signed&&!record.signedAttachment)void saveSigned(record,file);
      return;
    }
    const previewDraft=event.target.closest('[data-rhid-draft-preview]');
    if(previewDraft){
      const id=previewDraft.dataset.rhidDraftPreview,file=drafts.get(id);
      if(busy||!file||signal?.aborted)return;
      const isCurrent=()=>!element.hidden&&!signal?.aborted&&drafts.get(id)===file;
      void onPreviewDraft(file,{resolveReturnFocus:()=>isCurrent()&&previewDraft.isConnected?previewDraft:null}).catch(error=>{
        if(isCurrent()){
          attachmentError={id,message:error?.message||'Não foi possível abrir o PDF.'};
          render();
        }
      });
      return;
    }
    const confirm=event.target.closest('[data-rhid-confirm]');
    if(confirm){
      if(busy)return;
      const record=rows.find(row=>row.id===confirm.dataset.rhidConfirm);
      if(!record)return;
      busy=true;render(`Confirmando PDF de ${record.supplier.name}…`);
      void Promise.resolve(data.confirmSigned(record,{signal})).then(refresh).then(()=>{busy=false;render();}).catch(error=>{busy=false;if(!signal?.aborted)render(error?.message||'Não foi possível confirmar o PDF.',true);});
      return;
    }
    const trigger=event.target.closest('[data-rhid-original], [data-rhid-preview-signed], [data-rhid-sign-digital], [data-rhid-edit-signature]');
    if(!trigger||busy||trigger.disabled)return;
    const signNow=trigger.hasAttribute('data-rhid-sign-digital');
    const edit=trigger.hasAttribute('data-rhid-edit-signature');
    const id=trigger.dataset.rhidEditSignature??trigger.dataset.rhidSignDigital??trigger.dataset.rhidPreviewSigned??trigger.dataset.rhidOriginal;
    const record=rows.find(row=>String(row.id)===id);
    if(!record||openingSigned||(signNow&&(!onSignDigital||!canSign(record)))||(edit&&(!onEditSignature||!record.signed)))return;
    const revision=++previewRevision;
    const isCurrent=()=>revision===previewRevision&&!signal?.aborted&&!element.hidden&&rows.includes(record);
    const resolveReturnFocus=()=>!element.hidden&&(
      (trigger.isConnected?trigger:null)
      || [...dialog.querySelectorAll('[data-rhid-original]')].find(button=>button.dataset.rhidOriginal===id)
      || dialog.querySelector('[data-rhid-original]')
      || dialog.querySelector('[data-rhid-close]'));
    openingSigned=signedOnly||edit;
    const preview=signedOnly
      ?onPreviewSigned(record,{isCurrent,resolveReturnFocus})
      :(edit?onEditSignature:signNow?onSignDigital:onPreviewOriginal)(
        record,{isCurrent,resolveReturnFocus,canSign:()=>isCurrent()&&(edit||canSign(record))});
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
    void stageSigned(record,()=>file,`Lendo PDF assinado de ${record.supplier.name}…`);
  });
  element.addEventListener('pointerdown',event=>{backdropPressed=event.target===element;});
  element.addEventListener('pointercancel',()=>{backdropPressed=false;});
  element.addEventListener('click',event=>{
    // The tap that opens the gallery can deliver its later click to this backdrop.
    const dismiss=backdropPressed&&event.target===element;
    backdropPressed=false;
    if(dismiss&&!deleteTarget)close();
  });
  element.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    event.preventDefault();
    if(deleteTarget)dismissDeleteConfirmation(true);
    else close();
  });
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
      if(expandable&&rows.some(row=>previewDate||!row.signed)){
        void Promise.resolve().then(()=>loadMonthlySummary(rows)).catch(()=>null).then(summary=>{
          if(!signal?.aborted&&!element.hidden)setMonthlySummary(summary);
        });
      }
    }catch(error){if(!signal?.aborted)render(error?.message||'Não foi possível carregar a galeria.',true);throw error;}
  },close,refresh,suspend(){
    element.dataset.rhidSuspended='true';
    if(app)app.inert=oldInert;
  },resume(id,summary,updatedRows){
    if(element.hidden)return;
    if(updatedRows)rows=updatedRows;
    setMonthlySummary(summary);
    delete element.dataset.rhidSuspended;
    if(app)app.inert=true;
    if(updatedRows)render();
    focusSupplierControl('data-rhid-inconsistencies',String(id));
  },resumePdf(signedRecord){
    if(element.hidden)return;
    const suspended=Boolean(element.dataset.rhidSuspended);
    delete element.dataset.rhidSuspended;
    if(app)app.inert=true;
    if(signedRecord){
      rows=rows.map(row=>row.id===signedRecord.id?signedRecord:row);
      drafts.delete(signedRecord.id);
      onChange(rows);
    }
    if(suspended||signedRecord)render();
  },destroy(){if(destroyed)return;close();destroyed=true;element.remove();}});
}
