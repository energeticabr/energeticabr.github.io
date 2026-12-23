import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';

export function parseEstimatedValue(value) {
  const raw = value.trim().replace(/^R\$\s*/, '');
  if (!raw) return null;
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(raw)) {
    if (/^\d+\.\d{1,2}$/.test(raw)) return Number(raw);
    throw new Error('Informe um valor válido, por exemplo 3.386,08.');
  }
  const result = Number(raw.replaceAll('.', '').replace(',', '.'));
  if (!Number.isFinite(result)) throw new Error('Informe um valor válido.');
  return result;
}

export function createContractFieldEditor({doc, panel, data, onChanged}) {
  const make=(tag, cls='', text='')=>{
    const node=doc.createElement(tag); node.className=cls; node.textContent=text; return node;
  };
  const button=(label, text=label, cls='ccr-action')=>{
    const node=make('button',cls,text); node.type='button'; node.setAttribute('aria-label',label); return node;
  };
  const dialog=make('dialog','ccr-link-confirmation ccr-field-editor');
  dialog.setAttribute('data-report-screen-only','');
  panel.append(dialog);
  let session=null;

  const showModal=()=>{
    if (!dialog.open) {
      if (typeof dialog.showModal==='function') dialog.showModal();
      else dialog.setAttribute('open','');
    }
  };
  const hide=()=>{
    if (typeof dialog.close==='function') dialog.close();
    else dialog.removeAttribute('open');
  };
  function close({refresh=true}={}) {
    const old=session;
    if (!old) return;
    old.controller.abort();
    session=null;hide();dialog.replaceChildren();
    old.trigger?.focus({preventScroll:true});
    if (refresh && old.changed) onChanged();
  }
  dialog.addEventListener('cancel',event=>{
    event.preventDefault();
    if (!session?.busy) close();
  });

  function open(row,field,label,trigger) {
    if (session) return;
    const money=field==='globalEstimatedValue';
    const state={controller:new AbortController(),id:row.id,value:row[field],field,changed:false,busy:false,trigger};
    session=state;
    dialog.setAttribute('aria-label','Editar '+label);
    const heading=make('h2','','Editar '+label+' — contrato '+row.id);
    const form=make('form','ccr-field-form');
    const inputLabel=make('label','',money?'Valor global estimado (R$)':'IDDESCRITIVO');
    const input=make('input','ccr-external-search');
    input.type='text';input.inputMode=money?'decimal':'numeric';
    input.value=money && Number.isFinite(state.value)
      ? new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(state.value)
      : String(state.value??'');
    inputLabel.append(input);
    const save=button(money?'Salvar valor estimado':'Salvar ID','Salvar','ccr-action ccr-action--primary');
    save.type='submit';
    form.append(inputLabel,save);
    const tray=make('section','ccr-document-tray');
    const trayTitle=make('h3','','Anexos');
    const trayBody=make('div','ccr-document-tray-body');
    tray.append(trayTitle,trayBody);
    const feedback=make('p','ccr-payment-status');feedback.setAttribute('role','status');
    const done=button('Fechar edição','Fechar');
    const actions=make('div','ccr-payment-actions');actions.append(done);
    dialog.replaceChildren(heading,form,...(money?[]:[tray]),feedback,actions);
    function setBusy(busy) {
      state.busy=busy;
      for (const control of dialog.querySelectorAll('button,input')) control.disabled=busy;
      dialog.setAttribute('aria-busy',String(busy));
    }
    const current=()=>session===state && !state.controller.signal.aborted;
    async function run(operation,{modified=false}={}) {
      if (!current() || state.busy) return;
      setBusy(true);feedback.textContent='';
      if (modified) state.changed=true;
      try {await operation();}
      catch (error) {if (current()) feedback.textContent=error?.message || 'Não foi possível concluir a operação.';}
      finally {if (current()) setBusy(false);}
    }
    async function manage(operation,details={}) {
      const files=await data.manageContractDocument(state.id,state.field,state.value,operation,details,{signal:state.controller.signal});
      if (current()) renderTray(files);
    }
    function picker(caption,operation,name) {
      const select=make('input','ccr-document-file');select.type='file';select.multiple=operation!=='replace';
      select.hidden=true;
      const choose=button(name?caption+' '+name:caption,caption);
      choose.addEventListener('click',()=>select.click());
      select.addEventListener('change',()=>{
        const files=Array.from(select.files||[]);select.value='';
        if (files.length) void run(()=>manage(operation,{files,name}),{modified:true});
      });
      const container=make('span','ccr-document-picker');container.append(choose,select);
      return container;
    }
    function renderTray(files) {
      trayBody.replaceChildren();
      if (!state.value) {
        trayBody.append(make('p','','Salve o ID do descritivo para gerenciar os anexos.'));
        return;
      }
      const list=make('ul','ccr-document-tray-list');
      for (const name of files) {
        const item=make('li');
        const preview=button('Abrir '+name,'','ccr-document-file-open');
        preview.innerHTML=PDF_ATTACHMENT_ICON;
        preview.append(make('span','',name));preview.title=name;
        preview.addEventListener('click',()=>void run(async()=>{
          hide();
          try {
            const opened=await data.previewContractDocumentFile(state.id,state.value,name,{
              signal:state.controller.signal,
              onClose:()=>{if (current()) showModal();},
              resolveReturnFocus:()=>preview,
            });
            if (!opened) throw new Error('Arquivo indisponível.');
          } catch (error) {if (current()) showModal();throw error;}
        }));
        const remove=button('Excluir '+name,'×','ccr-document-remove');
        remove.addEventListener('click',()=>{
          const confirm=button('Confirmar exclusão de '+name,'Excluir');
          const cancel=button('Cancelar exclusão de '+name,'Cancelar');
          const controls=make('div','ccr-document-delete-actions');
          controls.append(confirm,cancel);remove.replaceWith(controls);
          confirm.addEventListener('click',()=>void run(()=>manage('delete',{name}),{modified:true}));
          cancel.addEventListener('click',()=>controls.replaceWith(remove));
        });
        const edit=button('Editar '+name,'Editar');
        const options=make('div','ccr-document-edit-actions');
        options.hidden=true;
        options.append(picker('Substituir arquivo','replace',name));
        if (/\.(pdf|jpe?g|png|webp|heic|heif|avif|bmp)$/i.test(name)) {
          options.append(picker('Acrescentar páginas','append',name));
        }
        edit.setAttribute('aria-expanded','false');
        edit.addEventListener('click',()=>{
          options.hidden=!options.hidden;
          edit.setAttribute('aria-expanded',String(!options.hidden));
        });
        const entry=make('div','ccr-document-tray-entry');
        entry.append(preview,edit,remove);item.append(entry,options);
        list.append(item);
      }
      if (!files.length) trayBody.append(make('p','','Nenhum anexo.'));
      const reload=button('Atualizar anexos','⟳');
      reload.addEventListener('click',()=>void run(loadTray));
      trayBody.append(list,picker('＋ Adicionar anexos','add'),reload);
    }
    async function loadTray() {
      if (!state.value) {renderTray([]);return;}
      if (!data.manageContractDocument) return;
      trayBody.replaceChildren(make('p','','Consultando anexos…'));
      try {await manage('list');}
      catch (error) {
        if (current()) {
          const retry=button('Atualizar anexos');
          retry.addEventListener('click',()=>void run(loadTray));
          trayBody.replaceChildren(retry);
        }
        throw error;
      }
    }
    form.addEventListener('submit',event=>{
      event.preventDefault();
      void run(async()=>{
        const value=money?parseEstimatedValue(input.value):input.value.trim();
        if (!money && value && !/^[1-9]\d{0,14}$/.test(value)) throw new Error('Informe um ID de descritivo válido.');
        state.changed=true;
        await data.saveContractField(state.id,field,state.value,value,{signal:state.controller.signal});
        if (!current()) return;
        state.value=value;
        if (money) close();
        else {await loadTray();feedback.textContent='ID salvo.';}
      });
    });
    done.addEventListener('click',()=>{if (!state.busy) close();});
    showModal();
    if (!money) void run(loadTray);
  }
  return {open,close,get active(){return session!==null;}};
}
