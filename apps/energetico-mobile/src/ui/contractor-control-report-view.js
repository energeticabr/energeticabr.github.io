import { createContractFieldEditor, parseEstimatedValue } from './contractor-field-editor.js';
import { bindReportLandscape } from './report-landscape.js';
import { matchesOrderGallerySearch } from '../chat/order-gallery-search.js';
import { addReportCloseControl } from './report-close-control.js';
import { PDF_ATTACHMENT_ICON } from './report-pdf-attachment-icon.js';
import {contractorReport, documentCell, formatReportDate, formatReportMoney, isActiveMeasurement, PARTIAL_NOTES_LIMIT} from '../chat/contractor-report-model.js';
import {bindSearchableFilterSelects} from './searchable-filter-selects.js';

const LOGO = new URL('../../../../assets/logo-energetica-oficial.png', import.meta.url).href;
const FILTERS = [['id','NÚMERO CONTRATO'], ['branch','FILIAL'], ['supplier','FORNECEDOR'],
  ['stage','ETAPA'], ['activity','ATIVIDADE'], ['status','STATUS']];
const COLUMNS = [['id','ID'], ['startDate','DATA INÍCIO'], ['endDate','DATA FIM'], ['branch','FILIAL'],
  ['supplier','FORNECEDOR'], ['measurementType','TIPO MEDIÇÃO'], ['activity','ATIVIDADE EXECUTADA'],
  ['contractDocumentId','ID CONTRATO'], ['estimateDocumentId','ID ESTIMATIVA'],
  ['globalEstimatedValue','VALOR GLOBAL ESTIMADO'], ['totalValue','VALOR TOTAL'], ['totalMeasurements','TOTAL MEDIÇÕES'], ['status','STATUS']];
const WIDTHS = [4,7,7,6,12,8,12,6,6,9,8,8,7];
const CONTRACT_FIELDS = COLUMNS.slice(5,11);
const SCREEN_COLUMNS = [...COLUMNS.slice(0,5),...COLUMNS.slice(11)];
const SCREEN_WIDTHS = [11,12,12,16,25,14,10];
const text = value => String(value ?? '').trim() || 'PENDENTE';
const comparable = value => String(value ?? '').trim().normalize('NFC').toLocaleUpperCase('pt-BR');
const statusTone = (value, payment=false) => {
  const status = text(value).toUpperCase();
  return (payment?['PAGO','APROVADO']:['ATIVO']).includes(status) ? 'success'
    : !payment && status === 'INATIVO' ? 'danger' : status === 'PENDENTE' ? 'pending' : 'neutral';
};
const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
// Settle our lifecycle even if a data provider ignores AbortSignal.
function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(cancelled());
  let abort;
  const cancellation = new Promise((_,reject) => {abort=()=>reject(cancelled());signal.addEventListener('abort',abort,{once:true});});
  return Promise.race([promise,cancellation]).finally(()=>signal.removeEventListener('abort',abort));
}

export function createContractorControlReportView({document:doc=globalThis.document, data, onHome=()=>{}, onClose=()=>{}}={}) {
  if (!doc?.body || typeof data?.loadOverview !== 'function' || typeof data?.loadDetails !== 'function'
    || typeof onHome !== 'function' || typeof onClose !== 'function') throw new TypeError('O relatório requer documento e fonte de dados.');
  const win = doc.defaultView;
  const make = (tag, className='', value) => {
    const node=doc.createElement(tag);node.className=className;
    if (value !== undefined) node.textContent=String(value);
    return node;
  };
  const button = (className, label, value=label) => {
    const node=make('button',className,value);node.type='button';node.setAttribute('aria-label',label);return node;
  };
  const root=make('div','pl-overlay ccr-overlay');root.hidden=true;root.setAttribute('aria-busy','false');
  const panel=make('section','pl-dialog ccr-dialog');panel.tabIndex=-1;
  panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Controle de empreiteiros');
  const orientation=make('p','pl-orientation ccr-orientation','PARA VER O RELATÓRIO FAVOR POSICIONAR O TELEFONE NA HORIZONTAL.');orientation.setAttribute('role','status');
  const dismiss=button('ccr-close','Fechar relatório','❌');
  const report=make('div','pl-report ccr-report'),filters=make('div','pl-filters ccr-filters'),controls=new Map();
  const refresh=button('pl-refresh ccr-refresh','Atualizar controle de empreiteiros','⟳');filters.append(refresh);
  for (const [name,label] of FILTERS) {
    const holder=make('label','pl-filter ccr-filter'),control=make('select','ccr-filter-input');
    control.name=name;control.setAttribute('aria-label',label);
    holder.append(make('span','pl-filter-label ccr-filter-label',label),control);filters.append(holder);controls.set(name,control);
  }
  const notice=make('div','pl-notice ccr-notice');notice.hidden=true;
  const content=make('div','pl-table-scroll ccr-content');content.tabIndex=0;content.setAttribute('role','region');content.setAttribute('aria-label','Controle de empreiteiros e detalhes vinculados');
  const brand=make('div','ccr-brand'),logo=make('img');logo.src=LOGO;logo.alt='Logo Energética Construtora';brand.append(logo);
  const title=make('h1','ccr-title','CONTROLE DE EMPREITEIROS'),metrics=make('dl','ccr-metrics'),metricValues=new Map();
  for (const [name,label] of [['active','QTD ATIVOS'],['inactive','QTD INATIVOS'],['contracts','QTD TOTAL CONTRATOS'],['activeGlobalValue','VALOR TOTAL GLOBAL ATIVOS']]) {
    const card=make('div',`ccr-metric ccr-metric--${name}`),value=make('dd','','—');value.dataset.metric=name;
    card.append(make('dt','',label),value);metrics.append(card);metricValues.set(name,value);
  }
  const pendingSummary=make('div','ccr-pending-summary');pendingSummary.hidden=true;
  pendingSummary.setAttribute('aria-live','polite');pendingSummary.setAttribute('data-report-screen-only','');
  const showPending=make('button','ccr-pending-jump');showPending.type='button';showPending.dataset.action='show-contractor-pending';
  pendingSummary.append(showPending);
  const warnings=make('div','ccr-warnings');warnings.hidden=true;warnings.setAttribute('role','status');
  const mainScroll=make('div','ccr-table-scroll');
  let main=tableShell('ccr-main-table','Controle de empreiteiros',SCREEN_COLUMNS,SCREEN_WIDTHS);
  mainScroll.tabIndex=0;mainScroll.setAttribute('role','region');mainScroll.setAttribute('aria-label','Tabela de contratos');mainScroll.append(main.table);
  const detail=make('section','ccr-detail');detail.hidden=true;detail.tabIndex=-1;detail.setAttribute('aria-label','Detalhamento do contrato selecionado');
  content.append(brand,title,metrics,pendingSummary,warnings,mainScroll,detail);
  report.append(filters,notice,content);panel.append(orientation,report,dismiss);root.append(panel);doc.body.append(root);
  let snapshot=null,pickers=null,destroyed=false,overviewController=null,detailController=null;
  let overviewRevision=0,detailRevision=0,stateRevision=0,detailState='idle',detailId='',detailSnapshot=null,detailPromise=null,printRestore=null;
  let returnFocus=null,oldOverflow='',app=null,oldInert=false;
  let paymentAction = false, selectedContract = '', summaryRequest = null;
  let soleActiveContract = '';
  let launchQueue = null, launchRequest = null, launchQueueError = false;
  let linkTarget = null, orderPreview = null, measurementRefresh = null;
  let externalPicker = null, provisionRefreshTimer = null;
  const expandedOrders = new Set();
  const expandedPartials = new Set();
  const selectedOrdersForMeasurement = new Set();
  const linkedOrderIds = new Set(), linkedLaunchIds = new Set();
  const measurementFormVersions = new WeakMap();
  const orderModels = new WeakMap();
  const orderPdfRows = new WeakMap();
  const orderPdfAvailability = new Map(), confirmedPdfUploads = new Set();
  const confirmedPartialUploads = new Set();
  let pdfAvailabilityRequest = null;
  const failedMeasurementReads = new Map();
  const hasOrderMeasurements = () => Boolean(snapshot && Object.hasOwn(snapshot,'measurementsByContract'));
  const landscape = bindReportLandscape(root);
  addReportCloseControl({root, toolbar:filters, onClose:close, button:dismiss});
  const selected=()=>Object.fromEntries([...controls].map(([name,node])=>[name,node.value]));
  const withEstimate = row => {
    const total = snapshot?.measurementsByContract?.[row.id]?.globalEstimatedValue;
    return Number.isFinite(total) ? {...row,globalEstimatedValue:total,globalEstimatedValueKnownBlank:false} : row;
  };
  const result=()=>contractorReport((snapshot?.rows || []).map(withEstimate),selected());
  const confirmation=make('dialog','ccr-link-confirmation');
  confirmation.setAttribute('aria-label','Confirmar vinculação');
  confirmation.setAttribute('data-report-screen-only','');
  const confirmTitle=make('h2','','Confirmar vinculação');
  const confirmMessage=make('p');
  const confirmFeedback=make('p','ccr-payment-status');
  confirmFeedback.setAttribute('role','status');
  function setConfirmationFeedback(message, kind='status') {
    confirmFeedback.setAttribute('role',kind==='status'?'status':'alert');
    confirmFeedback.toggleAttribute('data-codex-error',kind==='technical');
    confirmFeedback.toggleAttribute('data-codex-business-status',kind==='business-warning');
    confirmFeedback.textContent=message;
  }
  const confirmActions=make('div','ccr-payment-actions');
  const cancelLink=button('ccr-action','Cancelar');
  cancelLink.dataset.action='cancel-contractor-link';
  const confirmLink=button('ccr-action ccr-action--primary','Confirmar vinculação');
  confirmLink.dataset.action='confirm-contractor-link';
  confirmActions.append(cancelLink,confirmLink);
  confirmation.append(confirmTitle,confirmMessage,confirmFeedback,confirmActions);
  panel.append(confirmation);
  const externalGallery=make('dialog','ccr-link-confirmation ccr-external-orders');
  externalGallery.hidden=true;
  const externalTitle='Vincular Pedido Externo';
  const provisionTitle='Vincular Descritivo Provisão Externo';
  externalGallery.setAttribute('aria-label',externalTitle);
  externalGallery.setAttribute('data-report-screen-only','');
  const externalSearch=Object.assign(make('input','ccr-external-search'),{type:'search',placeholder:'Pesquisar em todos os campos (ID, nome, descrição…)'});
  externalSearch.setAttribute('aria-label','Pesquisar em todos os campos dos pedidos externos');
  const externalResults=make('div','ccr-external-results');
  const externalClose=button('ccr-external-close','Fechar galeria','×');
  const externalHeader=make('header','ccr-external-header');
  externalHeader.append(make('h2','',externalTitle),externalClose);
  externalGallery.append(externalHeader,externalSearch,externalResults);
  panel.append(externalGallery);
  externalSearch.addEventListener('input',renderExternalOrders);
  externalClose.addEventListener('click',()=>closeExternalOrders());
  const isExternalBackdrop = event => {
    if (event.target!==externalGallery) return false;
    const {left,right,top,bottom}=externalGallery.getBoundingClientRect();
    return event.clientX<left || event.clientX>right || event.clientY<top || event.clientY>bottom;
  };
  let backdropPressed=false;
  externalGallery.addEventListener('pointerdown',event=>{backdropPressed=isExternalBackdrop(event);});
  externalGallery.addEventListener('click',event=>{
    if (backdropPressed && isExternalBackdrop(event) && !paymentAction) closeExternalOrders();
    backdropPressed=false;
  });
  externalGallery.addEventListener('cancel',event=>{
    event.preventDefault();
    if (!paymentAction) closeExternalOrders();
  });
  const contractEditor = createContractFieldEditor({doc, panel, data, onChanged:()=>void loadOverview()});
  const partialEditor = make('dialog','ccr-link-confirmation ccr-partial-editor');
  partialEditor.setAttribute('data-report-screen-only','');
  panel.append(partialEditor);
  partialEditor.addEventListener('cancel',event=>{
    event.preventDefault();
    if (!paymentAction) closePartialEditor();
  });
  function closePartialEditor() {
    if (typeof partialEditor.close==='function') partialEditor.close();
    else partialEditor.removeAttribute('open');
  }
  function closeLinkConfirmation(restoreFocus=true) {
    const target=linkTarget;
    linkTarget=null;
    if (typeof confirmation.close==='function') confirmation.close();
    else confirmation.removeAttribute('open');
    if (!restoreFocus || !target) return;
    const section=target.batch && detail.querySelector('.ccr-contract-unlinked');
    const focus=target.trigger.isConnected ? target.trigger :
      (section && (section.querySelector('[data-action=link-all-contractor-launches]') ?? section.querySelector('h2')));
    if (focus) focus.focus({preventScroll:true});
  }
  cancelLink.addEventListener('click',()=>closeLinkConfirmation());
  confirmation.addEventListener('cancel',event=>{
    event.preventDefault();
    if (!paymentAction) closeLinkConfirmation();
  });
  confirmation.addEventListener('keydown',event=>{
    if (event.key==='Escape') {
      event.preventDefault();
      if (!paymentAction) closeLinkConfirmation();
    }
  });
  confirmLink.addEventListener('click',async()=>{
    const target=linkTarget;
    if (paymentAction || !target || confirmLink.hidden) return;
    const {row,order,contractId,batch,externalOrderId}=target;
    if ((batch || externalOrderId) && contractId!==selectedContract) {
      closeLinkConfirmation();
      return;
    }
    startPaymentAction();
    confirmLink.disabled=cancelLink.disabled=true;
    setConfirmationFeedback(order?'Desvinculando…':'Vinculando…');
    try {
      if (batch) {
        await linkLaunchBatch(target);
        return;
      }
      let orderId;
      if (externalOrderId) {
        await data.linkOrder(contractId,externalOrderId);
        orderId=externalOrderId;
      } else if (order) await data.unlinkOrderLaunch(contractId,order.id,row.id);
      else if (row.inProgress) await data.createPaymentLines(contractId,row.id);
      else {
        const linked=await linkLaunchForOrder(contractId,row,target.options);
        orderId=linked?.orderId ?? row.orderId;
      }
      if (!root.hidden && !destroyed) {
        keepScroll(()=>{
          closeLinkConfirmation(!externalOrderId);
          if (externalOrderId) closeExternalOrders();
          if (!order) recordConfirmedLink(orderId,row?.inProgress ? row.id : undefined);
        });
        await refreshMeasurements(contractId,{openOrderId:orderId,refreshQueue:!order});
      }
    } catch (error) {
      if (linkTarget && !order && error?.linkedOrderId) {
        keepScroll(()=>{
          closeLinkConfirmation(!externalOrderId);
          if (externalOrderId) closeExternalOrders();
          recordConfirmedLink(error.linkedOrderId);
          showNotice(error.message);
        });
        void loadLaunchQueue({reload:true});
      } else if (linkTarget) {
        const message=String(error?.message ?? '');
        const businessWarning=/^(A filial|O fornecedor|O lançamento mudou|Este lançamento|Este pagamento|O pedido|Pedido ou contrato|A coluna)/.test(message);
        setConfirmationFeedback(businessWarning?message:order?'Não foi possível confirmar a desvinculação. Atualize o relatório e confira o lançamento.'
          :'Não foi possível confirmar a vinculação. Atualize o relatório e confira o lançamento.',businessWarning?'business-warning':'technical');
      }
    } finally {
      finishPaymentAction();
      confirmLink.disabled=cancelLink.disabled=false;
    }
  });
  function eligibleId() {
    if (!snapshot) return '';
    const visible = result().rows;
    const chosen = controls.get('id').value;
    if (chosen) return visible.some(row => String(row.id) === chosen) ? chosen : '';
    return visible.length === 1 ? String(visible[0].id) : '';
  }
  showPending.addEventListener('click',()=>{
    const section=detail.querySelector('.ccr-pending-payments');
    if (!section) return;
    section.scrollIntoView?.({block:'start'});
    section.querySelector('h2').focus({preventScroll:true});
  });
  function tableShell(className,label,columns,widths) {
    const table=make('table',`ccr-table ${className}`),cols=make('colgroup'),head=make('thead'),labels=make('tr'),body=make('tbody');table.setAttribute('aria-label',label);
    for (const [index,[,label]] of columns.entries()) {
      if (widths) {const col=make('col');col.style.width=`${widths[index]}%`;cols.append(col);}
      const th=make('th','',label);th.scope='col';labels.append(th);
    }
    head.append(labels);table.append(cols,head,body);return {table,body};
  }
  function appendCell(tr,name,value,tone='neutral') {
    const cell=make('td','',text(value));cell.dataset.column=name;cell.dataset.tone=cell.textContent==='PENDENTE'?'pending':tone;tr.append(cell);return cell;
  }
  function focusBeforeClear(node) {if (node.contains(doc.activeElement)) panel.focus({preventScroll:true});}
  function replaceBody(body) {focusBeforeClear(body);body.replaceChildren();}
  function updateBusy() {root.setAttribute('aria-busy',String(!root.hidden && (Boolean(overviewController) || detailState==='loading')));detail.setAttribute('aria-busy',String(detailState==='loading'));}
  function showNotice(message='',retry=false,scope='') {
    notice.replaceChildren();notice.hidden=!message;notice.setAttribute('role',retry?'alert':'status');
    notice.dataset.scope=scope;
    if (!message) return;
    notice.append(make('p','',message));
    if (retry) {
      const node=button('ccr-retry','Tentar novamente');
      node.addEventListener('click',typeof retry==='function'?retry:()=>void loadOverview());
      notice.append(node);
    }
  }
  function scrollPositions() {return [content,mainScroll].map(node=>({node,top:node.scrollTop,left:node.scrollLeft}));}
  function restoreScroll(positions) {for (const {node,top,left} of positions) {node.scrollTop=top;node.scrollLeft=left;}}
  function keepScroll(update) {
    const positions=scrollPositions();
    const rotated=root.dataset.reportPortrait==='true';
    const start=rect=>rotated?-rect.right:rect.top;
    const end=rect=>rotated?-rect.left:rect.bottom;
    const viewport=content.getBoundingClientRect(),top=start(viewport),bottom=end(viewport);
    const anchors=[];
    if (positions[0].top && bottom>top) {
      for (const node of content.querySelectorAll('[data-ccr-anchor]')) {
        if (!node.getClientRects().length) continue;
        const rect=node.getBoundingClientRect();
        if (end(rect)>top && start(rect)<bottom) anchors.push({key:node.dataset.ccrAnchor,position:start(rect)-top});
      }
      anchors.sort((a,b)=>Math.abs(a.position)-Math.abs(b.position));
    }
    try {return update();}
    finally {
      restoreScroll(positions);
      if (anchors.length) {
        const current=new Map([...content.querySelectorAll('[data-ccr-anchor]')].map(node=>[node.dataset.ccrAnchor,node]));
        const anchor=anchors.find(entry=>current.get(entry.key)?.getClientRects().length);
        if (anchor) content.scrollTop+=start(current.get(anchor.key).getBoundingClientRect())-
          start(content.getBoundingClientRect())-anchor.position;
      }
    }
  }
  function invalidatePrint() {printRestore?.();stateRevision++;}
  function cancelSummary() {summaryRequest?.controller.abort();summaryRequest=null;}
  function cancelOverview() {
    cancelSummary();launchRequest?.controller.abort();launchRequest=null;launchQueueError=false;
    measurementRefresh?.abort();measurementRefresh=null;
    overviewController?.abort();overviewController=null;overviewRevision++;
  }
  function startPaymentAction() {
    if (overviewController) cancelOverview();
    paymentAction=true;refresh.disabled=true;updateBusy();
  }
  function finishPaymentAction() {paymentAction=false;refresh.disabled=false;}
  function cancelDetails() {detailController?.abort();detailController=null;detailRevision++;detailPromise=null;}
  function clearDetails() {
    pdfAvailabilityRequest?.abort();pdfAvailabilityRequest=null;
    orderPdfAvailability.clear();
    if (externalGallery.open) closeExternalOrders(false);
    orderPreview?.controller.abort();orderPreview=null;
    cancelDetails();detailState='idle';detailId='';detailSnapshot=null;focusBeforeClear(detail);detail.replaceChildren();detail.hidden=true;
    focusBeforeClear(pendingSummary);pendingSummary.hidden=true;showPending.textContent='';updateBusy();
  }
  function contractField(row,name) {
    const value=row[name];
    if (name==='contractDocumentId' || name==='estimateDocumentId') {
      return documentCell(value,snapshot.documentStatuses[value]);
    }
    if (['globalEstimatedValue','totalValue','totalMeasurements'].includes(name)) return {text:formatReportMoney(value)};
    if (name==='startDate' || name==='endDate') return {text:formatReportDate(value)};
    return {text:value};
  }
  function renderContractFields(row) {
    row = withEstimate(row);
    const fields=make('dl','ccr-contract-fields');
    fields.setAttribute('data-report-screen-only','');
    for (const [name,label] of CONTRACT_FIELDS) {
      const field=make('div'),value=contractField(row,name),display=make('dd','',text(value.text));
      display.dataset.column=name;
      display.dataset.tone=value.tone ?? (display.textContent==='PENDENTE'?'pending':'neutral');
      const heading=make('dt','',label);
      if (['contractDocumentId','estimateDocumentId'].includes(name) && data.saveContractField) {
        const edit=button('ccr-field-edit',`Editar ${label}`,'✎');
        edit.title=edit.getAttribute('aria-label');
        edit.addEventListener('click',()=>contractEditor.open(row,name,label,edit));
        heading.append(edit);
      }
      field.append(heading,display);
      if (name==='contractDocumentId' || name==='estimateDocumentId') {
        const id=row[name],status=make('p','ccr-document-preview-status');
        status.setAttribute('role','status');
        const preview=orderPdfButton(data.previewDocumentAttachments,{
          kind:'document',className:'ccr-document-pdf',label:`Abrir anexos de ${label} ${id || ''}`.trim(),
          icon:PDF_ATTACHMENT_ICON,available:Boolean(data.previewDocumentAttachments && snapshot.documentAttachments?.[id]),
          empty:'Nenhum anexo disponível.',error:'Não foi possível abrir os anexos do documento.',
        },row.id,id,status);
        preview.dataset.documentId=id ?? '';
        display.replaceChildren(preview,make('span','',text(value.text)));
        display.classList.add('ccr-document-value');
        field.append(status);
      }
      fields.append(field);
    }
    return fields;
  }
  function renderMain(all=false) {
    const columns=all?COLUMNS:SCREEN_COLUMNS;
    const widths=all?WIDTHS:SCREEN_WIDTHS;
    if (main.body.contains(detail)) content.append(detail);
    if (main.table.tHead.rows[0].cells.length!==columns.length) {
      main=tableShell('ccr-main-table','Controle de empreiteiros',columns,widths);
      mainScroll.replaceChildren(main.table);
    }
    replaceBody(main.body);const view=snapshot?result():null;
    for (const [name,node] of metricValues) node.textContent=view ? name==='activeGlobalValue'?formatReportMoney(view.metrics[name]):String(view.metrics[name]) : '—';
    if (!view) return;
    const rows=view.rows;
    for (const row of rows) {
      const tr=make('tr');tr.dataset.rowId=String(row.id);tr.dataset.ccrAnchor=`contract:${row.id}`;
      const measurement = snapshot.measurementsByContract?.[row.id];
      const measurementPending = measurement?.pendingCount || measurement?.unresolvedLaunchIds?.length;
      if (measurementPending) tr.dataset.measurementPending = 'true';
      for (const [name] of columns) {
        let {text:value,tone}=contractField(row,name);
        if (name==='totalMeasurements' && hasOrderMeasurements()) {
          value=measurement?formatReportMoney(measurement.totalMeasurements):'A CONSULTAR';
        }
        if (name==='status') {
          const status=comparable(value);
          value=['ATIVO','INATIVO'].includes(status)?status:'';
          tone=statusTone(value);
        }
        const td=appendCell(tr,name,value,tone);
        if (name==='status' && !value) {td.textContent='';delete td.dataset.tone;}
        if (name==='id' && String(row.id??'').trim()) {
          const expanded=hasOrderMeasurements() && selectedContract===String(row.id);
          const select=button('ccr-select-row ccr-plus',`${expanded?'Recolher':'Detalhar'} contrato ID ${row.id}`,expanded?'−':'+');
          select.dataset.action='select-contractor';
          if (hasOrderMeasurements()) {
            select.setAttribute('aria-expanded',String(expanded));
            select.addEventListener('click',()=>{
              invalidatePrint();
              selectedContract = selectedContract===String(row.id) ? '' : String(row.id);
              expandedOrders.clear();expandedPartials.clear();selectedOrdersForMeasurement.clear();
              keepScroll(renderSelectedContract);
              main.body.querySelector(`tr[data-row-id="${row.id}"] button`)?.focus({preventScroll:true});
            });
          } else select.addEventListener('click',()=>{controls.get('id').value=String(row.id);pickers?.sync();filtersChanged();});
          const id=make('div','ccr-id');
          id.append(select,make('span','',String(row.id)));td.replaceChildren(id);
        }
      }
      main.body.append(tr);
      if (!all && hasOrderMeasurements() && String(row.id)===selectedContract) {
        const disclosure=make('tr','ccr-contract-disclosure');
        const cell=make('td');
        cell.colSpan=columns.length;
        cell.append(detail);disclosure.append(cell);main.body.append(disclosure);
      }
    }
    if (!view.rows.length) {const tr=make('tr'),td=make('td','ccr-empty','Nenhum empreiteiro corresponde aos filtros selecionados.');td.colSpan=columns.length;tr.append(td);main.body.append(tr);}
    if (!all && hasOrderMeasurements() && snapshot.measurementsByContract!==null && !measurementRefresh) void hydrateSummaries(rows);
  }

  function hydrateSummaries(rows) {
    const missing = rows.map(row=>String(row.id)).filter(id=>!snapshot.measurementsByContract?.[id]);
    if (!missing.length) return Promise.resolve(true);
    if (typeof data.loadMeasurementSummaries!=='function') return Promise.resolve(false);
    const key = missing.join(',');
    if (summaryRequest?.key===key) return summaryRequest.promise;
    cancelSummary();
    const controller = new AbortController();
    const request = summaryRequest = {key,controller,promise:null};
    request.promise = abortable(Promise.resolve().then(()=>data.loadMeasurementSummaries({
      contractIds:missing,signal:controller.signal,
    })),controller.signal).then(summaries=>{
      if (summaryRequest!==request || !missing.every(id=>Array.isArray(summaries?.[id]?.orders))) return false;
      summaryRequest=null;
      snapshot={...snapshot,measurementsByContract:{...snapshot.measurementsByContract,...summaries}};
      keepScroll(()=>{
        for (const id of missing) updateMeasurementTotal(id,summaries[id]);
        renderContractLaunches();
      });
      return true;
    }).catch(()=>false);
    return request.promise;
  }
  function updateMeasurementTotal(id, measurement) {
    const row=main.body.querySelector(`[data-row-id="${id}"]`);
    if (!row) return;
    row.querySelector('[data-column=totalMeasurements]').textContent=formatReportMoney(measurement.totalMeasurements);
    if (Number.isFinite(measurement.globalEstimatedValue)) {
      const total = formatReportMoney(measurement.globalEstimatedValue);
      const globalCell = row.querySelector('[data-column=globalEstimatedValue]');
      if (globalCell) globalCell.textContent = total;
      if (selectedContract === id) {
        const display = detail.querySelector('.ccr-contract-fields [data-column=globalEstimatedValue]');
        if (display) {display.textContent = total;display.dataset.tone='neutral';}
      }
      metricValues.get('activeGlobalValue').textContent = formatReportMoney(result().metrics.activeGlobalValue);
    }
    if (measurement.pendingCount || measurement.unresolvedLaunchIds?.length) row.dataset.measurementPending='true';
    else delete row.dataset.measurementPending;
  }

  function reportMeasurementReadbacks() {
    if (!failedMeasurementReads.size) {
      if (notice.dataset.scope==='measurement') showNotice();
      return;
    }
    showNotice('Não foi possível atualizar todos os pedidos após a gravação.',async event=>{
      event.currentTarget.disabled=true;
      for (const [id,options] of [...failedMeasurementReads]) await refreshMeasurements(id,options);
    },'measurement');
  }

  function clearReadbackFeedback(feedback) {
    const form=feedback?.isConnected ? feedback.closest('form') : null;
    if (!form?.dataset.readbackPending) return;
    delete form.dataset.readbackPending;
    if (!paymentAction) form.querySelector('[type=submit]').disabled=false;
    feedback.textContent='Pedidos atualizados.';
  }

  async function refreshMeasurements(contractId, options={}) {
    if (!snapshot || root.hidden || destroyed) return;
    cancelSummary();
    measurementRefresh?.abort();
    const controller=measurementRefresh=new AbortController(),signal=controller.signal;
    const current=()=>!signal.aborted && measurementRefresh===controller && !root.hidden && !destroyed;
    const {openOrderId,openPartialId,savedOrderId,refreshQueue,feedback,onReadback}=options;
    const work=refreshQueue ? loadLaunchQueue({reload:true}) : undefined;
    try {
      const summary=await abortable(Promise.resolve().then(async()=>{
        if (typeof data.loadMeasurementSummaries==='function') {
          return (await data.loadMeasurementSummaries({contractIds:[contractId],signal}))[contractId];
        }
        return data.loadDetails(contractId,{signal,measurementOrders:true});
      }),signal);
      if (!current()) return;
      if (!Array.isArray(summary?.orders)) throw new Error('Detalhamento incompleto.');
      invalidatePrint();
      keepScroll(()=>{
        snapshot={...snapshot,measurementsByContract:{...snapshot.measurementsByContract,[contractId]:summary}};
        updateMeasurementTotal(contractId,summary);
        if (selectedContract===contractId) {
          rememberExpandedOrders();
          if (openOrderId) expandedOrders.add(openOrderId);
          if (openPartialId) expandedPartials.add(openPartialId);
          const orders=detail.querySelector('.ccr-order-entries');
          if (orders) {
            syncMeasurementGroups(orders,summary,contractId,savedOrderId);
            refreshOrderPdfAvailability();
          }
          else renderSelectedContract();
          renderLinkWarning();
        }
        failedMeasurementReads.delete(contractId);
        clearReadbackFeedback(feedback);
        if (notice.dataset.scope==='measurement' || failedMeasurementReads.size) reportMeasurementReadbacks();
      });
      await work;
      if (current()) onReadback?.();
      return true;
    } catch {
      if (current()) keepScroll(()=>{
        failedMeasurementReads.set(contractId,options);
        if (feedback?.isConnected) {
          const form=feedback.closest('form');
          form.dataset.readbackPending='true';
          form.querySelector('[type=submit]').disabled=true;
          feedback.textContent='Alteração salva. Não foi possível atualizar os pedidos. ';
          const retry=button('ccr-detail-retry','Atualizar pedidos');
          retry.addEventListener('click',()=>{
            retry.disabled=true;void refreshMeasurements(contractId,options);
          });
          feedback.append(retry);
        }
        reportMeasurementReadbacks();
      });
    } finally {
      if (measurementRefresh===controller) {
        measurementRefresh=null;
        if (snapshot?.measurementsByContract) void hydrateSummaries(result().rows);
      }
    }
  }
  function populateFilters() {
    pickers?.destroy();pickers=null;const values=selected();
    for (const [name,node] of controls) {
      const source=name==='status'?['ATIVO','INATIVO']:[...snapshot.rows.map(row=>row[name]),values[name]];
      const options=[...new Set(source
        .filter(value=>String(value??'').trim()).map(String))].sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:name==='id'}));
      node.replaceChildren(Object.assign(make('option','','Todos'),{value:''}));
      for (const value of options) node.append(Object.assign(make('option','',value),{value}));node.value=values[name];
    }
    pickers=bindSearchableFilterSelects(filters,{report:true,placement:'below'});
  }
  function renderDetailTable(className,title,columns,rows,values,empty,decorateRow) {
    const section=make('section','ccr-detail-section');section.append(make('h2','ccr-detail-title',title));
    const table=tableShell(className,title,columns);
    for (const row of [...rows].sort((a,b)=>Number(b.id)-Number(a.id))) {
      const tr=make('tr');tr.dataset.ccrAnchor=`${title}:${row.id}`;
      for (const [index,[value,tone]] of values(row).entries()) appendCell(tr,columns[index][0],value,tone);
      decorateRow?.(tr,row);
      table.body.append(tr);
    }
    if (!rows.length) {const tr=make('tr'),td=make('td','ccr-empty',empty);td.colSpan=columns.length;tr.append(td);table.body.append(tr);}
    section.append(table.table);return section;
  }
  function selectSoleActiveContract({filterChanged=false}={}) {
    const visible=result().rows;
    const active=visible.filter(row=>comparable(row.status)==='ATIVO');
    const only=active.length===1 ? String(active[0].id) : '';
    const candidateChanged=only!==soleActiveContract;
    soleActiveContract=only;
    if (only && (filterChanged || candidateChanged) && !visible.some(row=>String(row.id)===selectedContract)) {
      selectedContract=only;
      expandedOrders.clear();expandedPartials.clear();selectedOrdersForMeasurement.clear();
    }
  }
  function renderSelectedContract({preserve=false,savedOrderId}={}) {
    if (selectedContract && !result().rows.some(row => String(row.id) === selectedContract)) {
      selectedContract = '';
      expandedOrders.clear();expandedPartials.clear();selectedOrdersForMeasurement.clear();
    }
    const contract=snapshot.measurementsByContract?.[selectedContract];
    const existing=preserve && contract && detail.dataset.contractId===selectedContract && detail.querySelector('.ccr-order-entries');
    if (existing) {
      rememberExpandedOrders();
      renderMain();
      detail.querySelector('.ccr-contract-fields').replaceWith(renderContractFields(snapshot.rows.find(row=>String(row.id)===selectedContract)));
      syncMeasurementGroups(existing,contract,selectedContract,savedOrderId);
      refreshOrderPdfAvailability();
      renderContractLaunches();
      return;
    }
    clearDetails();
    renderMain();
    if (!selectedContract) return;
    detail.hidden = false;
    detail.dataset.contractId=selectedContract;
    detail.append(make('h2','ccr-selected-title',`CONTRATO GLOBAL ${selectedContract}`));
    const row=snapshot.rows.find(row=>String(row.id)===selectedContract);
    detail.append(renderContractFields(row));
    const pending=typeof data.loadPendingPayments==='function'?make('section','ccr-contract-unlinked'):null;
    if (!contract) {
      void loadSelectedContract(selectedContract);
      if (pending) {
        detail.append(pending);
        renderContractLaunches();
        void loadLaunchQueue();
      }
      return;
    }
    const list = make('section','ccr-order-list');
    list.append(make('h2','ccr-detail-title','PEDIDOS E MEDIÇÕES'));
    if (data.loadOrderPdfAvailability && data.previewOrderAttachments) {
      const retry = button('ccr-detail-retry ccr-order-pdf-retry','Consultar anexos');
      retry.hidden = true;
      retry.setAttribute('data-report-screen-only','');
      retry.addEventListener('click',()=>refreshOrderPdfAvailability(true));
      list.append(retry);
    }
    const orders=make('div','ccr-order-entries');
    syncMeasurementGroups(orders,contract,selectedContract);
    list.append(orders);
    const warning = make('p','ccr-detail-notice ccr-order-link-warning');
    warning.setAttribute('role','status');
    warning.hidden=true;
    list.append(warning);
    if (data.linkOrder && data.loadPendingPayments) {
      const externalActions=make('div','ccr-external-actions');
      const externalLink = button('ccr-action ccr-external-order-trigger',externalTitle);
      externalLink.setAttribute('data-report-screen-only','');
      externalLink.addEventListener('click',()=>openExternalOrders(externalLink,row));
      externalActions.append(externalLink);
      if (data.loadExternalProvisions && data.linkProvision) {
        const provisionLink=button('ccr-action ccr-external-order-trigger',provisionTitle);
        provisionLink.setAttribute('data-report-screen-only','');
        provisionLink.addEventListener('click',()=>openExternalOrders(provisionLink,row,true));
        externalActions.append(provisionLink);
      }
      list.append(externalActions);
    }
    detail.append(list);
    refreshOrderPdfAvailability();
    if (pending) detail.append(pending);
    renderContractLaunches();
    if (pending) void loadLaunchQueue();
  }

  async function loadSelectedContract(contractId) {
    const controller = new AbortController();
    detailController = controller;
    detailState = 'loading';
    const status = make('p','ccr-detail-notice','Carregando pedidos do contrato…');
    status.setAttribute('role','status');
    detail.append(status);updateBusy();
    const current = () => !controller.signal.aborted && detailController===controller && selectedContract===contractId;
    try {
      const measurement = await abortable(Promise.resolve().then(()=>
        data.loadDetails(contractId,{signal:controller.signal,measurementOrders:true})
      ),controller.signal);
      if (!current()) return;
      if (!Array.isArray(measurement?.orders)) throw new Error('Detalhamento incompleto.');
      snapshot = {...snapshot, measurementsByContract:{...snapshot.measurementsByContract,[contractId]:measurement}};
      keepScroll(renderSelectedContract);
    } catch {
      if (!current()) return;
      status.textContent = 'Não foi possível carregar os pedidos deste contrato.';
      status.setAttribute('role','alert');
      const retry = button('ccr-detail-retry','Tentar novamente');
      retry.addEventListener('click',renderSelectedContract);
      status.after(retry);
      detailState = 'error';
    } finally {
      if (current()) {detailController=null;updateBusy();}
    }
  }

  function closeExternalOrders(restoreFocus=true) {
    const picker=externalPicker;
    picker?.controller?.abort();
    externalPicker=null;
    if (linkTarget?.externalOrderId) closeLinkConfirmation(false);
    if (typeof externalGallery.close==='function') externalGallery.close();
    else externalGallery.removeAttribute('open');
    externalGallery.hidden=true;
    externalResults.replaceChildren();
    if (restoreFocus && picker?.trigger.isConnected) picker.trigger.focus({preventScroll:true});
  }

  function openExternalOrders(trigger,contract,provision=false) {
    if (paymentAction || externalPicker || selectedContract!==String(contract.id)) return;
    externalPicker={trigger,contract,provision};
    const title=provision ? provisionTitle : externalTitle;
    externalGallery.setAttribute('aria-label',title);
    externalGallery.querySelector('h2').textContent=title;
    externalSearch.setAttribute('aria-label',provision ? 'Pesquisar em todos os campos dos descritivos externos' : 'Pesquisar em todos os campos dos pedidos externos');
    externalSearch.value='';
    backdropPressed=false;
    externalGallery.hidden=false;
    if (typeof externalGallery.showModal==='function') externalGallery.showModal();
    else externalGallery.setAttribute('open','');
    if (provision) void loadExternalProvisions();
    else if (Array.isArray(launchQueue?.externalOrders)) renderExternalOrders();
    else void loadExternalOrders();
    externalClose.focus();
  }

  async function loadExternalOrders() {
    const picker=externalPicker;
    if (!picker) return;
    externalResults.replaceChildren(make('p','ccr-launch-message','Carregando pedidos…'));
    await loadLaunchQueue({reload:Boolean(launchQueue) || launchQueueError});
    if (externalPicker!==picker) return;
    if (Array.isArray(launchQueue?.externalOrders)) renderExternalOrders();
    else {
      const retry=button('ccr-detail-retry','Tentar novamente');
      retry.addEventListener('click',()=>void loadExternalOrders());
      externalResults.replaceChildren(make('p','ccr-detail-error','Não foi possível carregar os pedidos externos.'),retry);
    }
  }

  async function loadExternalProvisions() {
    const picker=externalPicker;
    if (!picker?.provision) return;
    const controller=picker.controller=new AbortController();
    externalResults.replaceChildren(make('p','ccr-launch-message','Carregando descritivos de provisão…'));
    try {
      picker.provisions=await data.loadExternalProvisions({signal:controller.signal});
      if (externalPicker===picker && !controller.signal.aborted) renderExternalOrders();
    } catch {
      if (externalPicker!==picker || controller.signal.aborted) return;
      const retry=button('ccr-detail-retry','Tentar novamente');
      retry.addEventListener('click',()=>void loadExternalProvisions());
      externalResults.replaceChildren(make('p','ccr-detail-error','Não foi possível carregar os descritivos externos.'),retry);
    }
  }

  function renderExternalOrders() {
    if (externalPicker?.provision) {
      renderExternalProvisions();
      return;
    }
    if (!externalPicker || !Array.isArray(launchQueue?.externalOrders)) return;
    const {contract}=externalPicker;
    const branch=comparable(contract.branch),query=externalSearch.value.trim();
    const alreadyListed = new Set(Object.values(snapshot.measurementsByContract ?? {}).flatMap(entry=>entry?.orders?.map(order=>order.id) ?? []));
    const orders=launchQueue.externalOrders.filter(order=>branch && comparable(order.branch)===branch
      && !alreadyListed.has(order.id) && !linkedOrderIds.has(order.id)
      && matchesOrderGallerySearch(query,{id:order.id,fields:order.fields ?? {
        FORNECEDOR:order.supplier,FILIAL:order.branch,DATAPEDIDO:order.date,VALORTOTAL:order.total,STATUS:order.status,OBS:order.description,
      }}));
    if (!orders.length) {
      externalResults.replaceChildren(make('p','ccr-launch-message',query?'Nenhum pedido encontrado.':'Nenhum pedido externo disponível nesta filial.'));
      return;
    }
    const list=make('ul','ccr-external-order-list');
    for (const order of orders) {
      const item=make('li');
      const selectOrder=button('ccr-action ccr-external-order-option',`Selecionar pedido ${order.id}`,'');
      selectOrder.dataset.externalOrderId=order.id;
      selectOrder.append(make('strong','',`Pedido ${order.id}`),make('span','',text(order.supplier)),
        make('span','',formatReportDate(order.date)),make('strong','',formatReportMoney(order.total)));
      selectOrder.addEventListener('click',()=>{
        if (paymentAction || linkTarget || selectedContract!==String(contract.id)) return;
        linkTarget={trigger:selectOrder,externalOrderId:order.id,contractId:selectedContract};
        setConfirmationAction('Confirmar vinculação','confirm-external-contractor-link');
        confirmMessage.textContent=`Tem certeza que deseja vincular o pedido ${order.id} ao contrato ${contract.id}?`;
        setConfirmationFeedback('');
        openConfirmation(cancelLink);
      });
      item.append(selectOrder);
      list.append(item);
    }
    externalResults.replaceChildren(list);
  }

  function renderExternalProvisions() {
    const {contract,provisions}=externalPicker;
    if (!Array.isArray(provisions)) return;
    const query=externalSearch.value.trim(), branch=comparable(contract.branch);
    const available=provisions.filter(row=>branch && comparable(row.branch)===branch
      && matchesOrderGallerySearch(query,{id:row.provisionId,fields:{FORNECEDOR:row.supplier,FILIAL:row.branch,
        VENCIMENTO:row.date,VALOR:row.total,STATUS:row.status,
        PRODUTOS:row.provisions.map(provision=>provision.product),OBS:row.provisions.map(provision=>provision.observation)}}));
    if (!available.length) {
      externalResults.replaceChildren(make('p','ccr-launch-message',query?'Nenhum descritivo encontrado.':'Nenhum descritivo de provisão disponível nesta filial.'));
      return;
    }
    const list=make('ul','ccr-external-order-list');
    for (const row of available) {
      const item=make('li');
      const select=button('ccr-action ccr-external-order-option',`Selecionar descritivo provisão ${row.provisionId}`,'');
      select.append(make('strong','',`Descritivo provisão ${row.provisionId}`),make('span','',text(row.supplier)),
        make('span','',formatReportDate(row.date)),make('strong','',formatReportMoney(row.total)));
      select.addEventListener('click',()=>{
        if (paymentAction || selectedContract!==String(contract.id)) return;
        closeExternalOrders(false);
        openPartialEditor(String(contract.id),{orders:[row],externalProvision:true});
      });
      item.append(select);
      list.append(item);
    }
    externalResults.replaceChildren(list);
  }

  function syncMeasurementGroups(container, summary, contractId, savedOrderId) {
    if (!summary.partialMeasurements) {
      syncOrders(container,summary.orders,contractId,savedOrderId);
      return;
    }
    const existing = new Map([...container.querySelectorAll(':scope > details.ccr-partial')].map(node=>[node.dataset.partialId,node]));
    const unassigned = container.querySelector(':scope > .ccr-unassigned') ?? make('section','ccr-unassigned');
    const unassignedTitle = unassigned.querySelector('h3') ?? make('h3','ccr-unassigned-title','Pedidos sem medição');
    const unassignedOrders = unassigned.querySelector('.ccr-partial-orders') ?? make('div','ccr-partial-orders');
    unassigned.append(unassignedTitle,unassignedOrders);
    for (const stray of container.querySelectorAll(':scope > .ccr-order, :scope > .ccr-no-orders')) stray.remove();
    let next = container.firstElementChild;
    const assigned = new Map(summary.partialMeasurements.map(partial=>[partial.id,[]]));
    const pending = [];
    for (const order of summary.orders) {
      const group = !order.measurementConflict && assigned.get(order.measurementId);
      (group || pending).push(order);
    }
    const selectable = new Set(pending.filter(canSelectOrderForMeasurement).map(order=>order.id));
    for (const id of selectedOrdersForMeasurement) {
      if (!selectable.has(id)) selectedOrdersForMeasurement.delete(id);
    }
    for (const partial of summary.partialMeasurements) {
      const group = existing.get(partial.id) ?? make('details','ccr-partial');
      group.dataset.partialId = partial.id;
      group.open = expandedPartials.has(partial.id);
      group.ontoggle = ()=>group.open ? expandedPartials.add(partial.id) : expandedPartials.delete(partial.id);
      const oldHeader = group.querySelector(':scope > summary');
      if (oldHeader?.dataset.model!==JSON.stringify(partial)) {
        const header = renderPartialHeader(partial,contractId);
        if (oldHeader) oldHeader.replaceWith(header);
        else group.append(header);
      }
      const orders = group.querySelector(':scope > .ccr-partial-orders') ?? make('div','ccr-partial-orders');
      if (!orders.parentNode) group.append(orders);
      syncOrders(orders,assigned.get(partial.id),contractId,savedOrderId,true);
      if (group!==next) container.insertBefore(group,next);
      next = group.nextElementSibling;
      existing.delete(partial.id);
    }
    for (const group of existing.values()) group.remove();
    syncOrders(unassignedOrders,pending,contractId,savedOrderId,true);
    if (pending.length || !summary.partialMeasurements.length) {
      if (unassigned!==container.lastElementChild) container.append(unassigned);
    } else unassigned.remove();
  }

  function renderPartialHeader(partial, contractId) {
    const header = make('summary','ccr-order-summary ccr-partial-summary');
    header.dataset.model = JSON.stringify(partial);
    const active = isActiveMeasurement(partial.status,partial.endDate);
    const finalized = Boolean(partial.endDate) || ['INATIVO','FINALIZADO','ENCERRADO'].includes(partial.status);
    header.dataset.tone = active ? 'active' : finalized ? 'finalized' : 'neutral';
    header.dataset.ccrAnchor = `partial:${partial.id}`;
    header.append(make('span','ccr-plus ccr-disclosure-icon'));
    const status=make('span','ccr-order-preview-status');
    status.setAttribute('role','status');
    status.setAttribute('data-report-screen-only','');
    if (data.previewPartialMeasurementAttachments) {
      header.append(orderPdfButton(data.previewPartialMeasurementAttachments,{
        kind:'partial',className:'ccr-partial-attachment-icon',label:`Abrir anexos da medição ${partial.id}`,icon:PDF_ATTACHMENT_ICON,badge:'MEDIÇÃO',
        available:partial.hasAttachments===true || confirmedPartialUploads.has(partial.id),
        empty:'Nenhum anexo na medição.',error:'Não foi possível abrir os anexos da medição.',loading:'Consultando anexos…',
      },contractId,partial.id,status));
    }
    const paidTotal = Object.hasOwn(partial,'paidTotal') ? partial.paidTotal : partial.total;
    const matchesEstimate = Number.isFinite(paidTotal) && Number.isFinite(partial.estimatedValue)
      && Math.round(paidTotal*100)===Math.round(partial.estimatedValue*100);
    const valueTone = matchesEstimate ? 'success' : 'danger';
    const fields = [
      ['Medição',partial.id,'neutral'],
      ['Observação',partial.notes || '—','neutral'],
      ['Início',formatReportDate(partial.startDate),'success'],
      ['Fim',formatReportDate(partial.endDate),'danger'],
      ['Valor',formatReportMoney(paidTotal),valueTone],
      ['Valor estimado',formatReportMoney(partial.estimatedValue),valueTone],
      ['Status',active ? 'Ativo' : partial.status==='INATIVO' ? 'Inativo' : finalized ? 'Finalizada' : text(partial.status),
        active ? 'success' : finalized ? 'danger' : 'neutral'],
    ];
    for (const [label,value,tone] of fields) {
      const field = make('span',`ccr-order-field ccr-order-field--${tone}`);
      field.append(make('span','ccr-order-field-label',label),make('strong','',value));
      if (label==='Observação') field.classList.add('ccr-partial-note');
      if (label==='Valor estimado' && data.savePartialEstimatedValue) {
        field.classList.add('ccr-partial-estimate');
        const edit=button('ccr-action ccr-estimate-edit',`Editar valor estimado da medição ${partial.id}`,'✎');
        edit.title=edit.getAttribute('aria-label');
        edit.setAttribute('data-report-screen-only','');
        edit.addEventListener('click',event=>{
          event.preventDefault();
          openPartialEstimateEditor(contractId,partial);
        });
        field.append(edit);
      }
      header.append(field);
    }
    const actions=make('span','ccr-partial-actions');
    actions.setAttribute('data-report-screen-only','');
    if (data.savePartialMeasurementNotes || data.uploadPartialMeasurementAttachments) {
      const edit=button('ccr-action ccr-partial-edit',`Editar medição ${partial.id}`,'✎');
      edit.title=edit.getAttribute('aria-label');
      edit.addEventListener('click',event=>{
        event.preventDefault();
        openPartialDocumentsEditor(contractId,partial);
      });
      actions.append(edit);
    }
    if (active && data.finishPartialMeasurement) {
      const finish = button('ccr-action ccr-partial-action','Finalizar medição');
      finish.setAttribute('data-report-screen-only','');
      finish.addEventListener('click',event=>{
        event.preventDefault();
        openPartialEditor(contractId,{partial});
      });
      actions.append(finish);
    }
    if (actions.childElementCount) header.append(actions);
    header.append(status);
    return header;
  }

  function openPartialEstimateEditor(contractId,partial) {
    if (paymentAction || partialEditor.open) return;
    const title=`Valor estimado da medição ${partial.id}`;
    partialEditor.setAttribute('aria-label',title);
    const form=make('form','ccr-measurement-form');
    const label=make('label','','Valor estimado (R$)');
    const input=Object.assign(make('input'),{name:'estimatedValue',type:'text',inputMode:'decimal',
      value:Number.isFinite(partial.estimatedValue) ? new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(partial.estimatedValue) : ''});
    label.append(input);
    const feedback=make('p','ccr-payment-status');
    feedback.setAttribute('role','status');
    const actions=make('div','ccr-payment-actions');
    const cancel=button('ccr-action','Cancelar');
    cancel.addEventListener('click',closePartialEditor);
    const submit=button('ccr-action ccr-action--primary','Salvar');
    submit.type='submit';
    actions.append(cancel,submit);
    form.append(label,feedback,actions);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      void applyOrderAction(form,feedback,async()=>{
        const value=parseEstimatedValue(input.value);
        await data.savePartialEstimatedValue(contractId,partial.id,value,{previousValue:partial.estimatedValue ?? null});
        await refreshMeasurements(contractId,{feedback,onReadback:()=>{
          closePartialEditor();
          detail.querySelector(`[data-partial-id="${partial.id}"] .ccr-estimate-edit`)?.focus({preventScroll:true});
        }});
      });
    });
    partialEditor.replaceChildren(make('h2','',title),form);
    if (typeof partialEditor.showModal==='function') partialEditor.showModal();
    else partialEditor.setAttribute('open','');
    input.focus();
  }

  function openPartialDocumentsEditor(contractId,partial) {
    if (paymentAction || partialEditor.open) return;
    const title=`Editar medição ${partial.id}`;
    partialEditor.setAttribute('aria-label',title);
    const form=make('form','ccr-measurement-form ccr-partial-document-form');
    let previousNotes=partial.notes ?? '';
    const notes=Object.assign(make('textarea'),{name:'measurementNotes',rows:3,maxLength:PARTIAL_NOTES_LIMIT,value:previousNotes});
    if (data.savePartialMeasurementNotes) {
      const label=make('label','','Observações da medição');
      label.append(notes);form.append(label);
    }
    const files=Object.assign(make('input'),{name:'measurementAttachments',type:'file',multiple:true});
    if (data.uploadPartialMeasurementAttachments) {
      const label=make('label','','Adicionar anexos à medição');
      label.append(files);form.append(label);
    }
    const feedback=make('p','ccr-payment-status');
    feedback.setAttribute('role','status');
    const actions=make('div','ccr-payment-actions');
    const cancel=button('ccr-action','Cancelar');
    cancel.addEventListener('click',closePartialEditor);
    const submit=button('ccr-action ccr-action--primary','Submeter');
    submit.type='submit';
    actions.append(cancel,submit);
    form.append(feedback,actions);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if (!form.reportValidity()) return;
      void applyOrderAction(form,feedback,async()=>{
        if (data.savePartialMeasurementNotes && notes.value!==previousNotes) {
          previousNotes=await data.savePartialMeasurementNotes(contractId,partial.id,notes.value,{previousNotes});
          notes.value=previousNotes;
        }
        if (data.uploadPartialMeasurementAttachments && files.files.length) {
          feedback.textContent='Anexando arquivos…';
          try {
            const count=await data.uploadPartialMeasurementAttachments(contractId,partial.id,Array.from(files.files));
            if (count) {
              confirmedPartialUploads.add(partial.id);
              const icon=detail.querySelector(`[data-partial-id="${partial.id}"] .ccr-partial-attachment-icon`);
              if (icon) {
                icon.dataset.available='true';icon.disabled=icon.dataset.previewing==='true';
                icon.title=icon.getAttribute('aria-label');
              }
            }
          } catch (error) {
            await refreshMeasurements(contractId);
            const message=String(error?.message ?? '');
            feedback.textContent=/^(Selecione|O arquivo|O nome|A medição|Tipo de arquivo|O SharePoint não confirmou)/.test(message)
              ? message : 'Não foi possível confirmar os anexos. Submeta novamente os mesmos arquivos.';
            return;
          }
        }
        await refreshMeasurements(contractId);
        closePartialEditor();
        detail.querySelector(`[data-partial-id="${partial.id}"] .ccr-partial-edit`)?.focus({preventScroll:true});
      });
    });
    partialEditor.replaceChildren(make('h2','',title),form);
    if (typeof partialEditor.showModal==='function') partialEditor.showModal();
    else partialEditor.setAttribute('open','');
  }

  function canSelectOrderForMeasurement(order) {
    return !order.measurementId && !order.measurementConflict && !order.measurementPendingStart;
  }

  function openPartialEditor(contractId, {partial,orders=[],externalProvision=false}) {
    const order = orders[0];
    const multiple = orders.length>1;
    const remaining = new Set(orders.map(entry=>entry.id));
    let confirmedMeasurement = '';
    const title = partial ? `Finalizar medição ${partial.id}`
      : order?.provisionId && !multiple ? `Atribuir descritivo provisão ${order.provisionId} a uma medição`
        : `Atribuir ${multiple ? 'pedidos' : 'pedido'} ${[...remaining].join(', ')} a uma medição`;
    partialEditor.setAttribute('aria-label',title);
    const form = make('form','ccr-measurement-form');
    const feedback = make('p','ccr-payment-status');
    feedback.setAttribute('role','status');
    const date = Object.assign(make('input'),{type:'date',name:partial?'endDate':'startDate'});
    const dateLabel = make('label','',partial ? 'Data de fim' : 'Data de início');
    dateLabel.append(date);
    const resume = order?.measurementPendingStart || '';
    const sync = order?.measurementSyncPending;
    const selection = Object.assign(make('select'),{name:'measurementId'});
    if (partial) {
      date.min = partial.startDate.slice(0,10);
    } else if (!resume && !sync) {
      const label = make('label','','Medição');
      selection.required = true;
      const placeholder = make('option','','Selecione uma medição');
      placeholder.value = '';
      selection.append(placeholder);
      for (const candidate of snapshot.measurementsByContract[contractId].partialMeasurements ?? []) {
        if (!isActiveMeasurement(candidate.status,candidate.endDate)) continue;
        const period = candidate.startDate ? ` · ${formatReportDate(candidate.startDate)}` : '';
        const option = make('option','',`Medição ${candidate.id}${period}`);
        option.value = candidate.id;
        selection.append(option);
      }
      const create = make('option','','Criar nova medição');
      create.value = 'new';
      selection.append(create);
      label.append(selection);
      form.append(label);
    }
    const updateDate = ()=>{
      const visible = Boolean(partial || resume || selection.value==='new');
      dateLabel.hidden = !visible;
      date.required = visible;
    };
    selection.addEventListener('change',updateDate);
    date.value = resume;
    date.readOnly = Boolean(resume);
    updateDate();
    const actions = make('div','ccr-payment-actions');
    const cancel = button('ccr-action','Cancelar');
    cancel.addEventListener('click',closePartialEditor);
    const submit = button('ccr-action ccr-action--primary',partial ? 'Finalizar medição' : order?.provisionId && !multiple ? 'Vincular descritivo provisão' : multiple ? 'Vincular pedidos' : 'Vincular pedido');
    submit.type = 'submit';
    actions.append(cancel,submit);
    form.append(dateLabel,feedback,actions);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if (!form.reportValidity()) return;
      const options = resume || selection.value==='new' ? {startDate:date.value} : {measurementId:order?.measurementId || selection.value};
      void applyOrderAction(form,feedback,async ()=>{
        let id = partial?.id;
        if (partial) await data.finishPartialMeasurement(contractId,id,date.value);
        else {
          try {
            for (const orderId of remaining) {
              const assign=externalProvision ? data.linkProvision : data.assignOrderToPartial;
              confirmedMeasurement = await assign(contractId,orderId,
                confirmedMeasurement ? {measurementId:confirmedMeasurement} : options);
              remaining.delete(orderId);
              selectedOrdersForMeasurement.delete(orderId);
            }
          } catch (error) {
            if (remaining.size===orders.length) throw error;
            await refreshMeasurements(contractId,{openPartialId:confirmedMeasurement});
            const confirmedOrders = orders.filter(entry=>!remaining.has(entry.id)).map(entry=>entry.id).join(', ');
            feedback.textContent = `A medição ${confirmedMeasurement} já recebeu os pedidos ${confirmedOrders}. `+
              `Ainda faltam os pedidos ${[...remaining].join(', ')}. Clique em Vincular pedidos para continuar.`;
            return;
          }
          id = confirmedMeasurement;
        }
        await refreshMeasurements(contractId,{openPartialId:id,feedback,refreshQueue:externalProvision,onReadback:()=>{
          if (!form.isConnected || !partialEditor.open) return;
          closePartialEditor();
          detail.querySelector(`[data-partial-id="${id}"] > summary`)?.focus({preventScroll:true});
        }});
      }).finally(()=>{
        if (multiple && confirmedMeasurement && remaining.size) {
          selection.disabled = true;
          date.disabled = true;
        }
      });
    });
    partialEditor.replaceChildren(make('h2','',title),form);
    if (typeof partialEditor.showModal==='function') partialEditor.showModal();
    else partialEditor.setAttribute('open','');
  }

  function syncOrders(container, orders, contractId, savedOrderId, partialEnabled=false) {
    const previous=new Map([...container.querySelectorAll(':scope > .ccr-order')].map(node=>[node.dataset.orderId,node]));
    const empty=container.querySelector('.ccr-no-orders');
    if (orders.length) empty?.remove();
    else if (!empty) container.append(make('p','ccr-detail-notice ccr-no-orders','Nenhum pedido vinculado a este contrato.'));
    let next=container.firstElementChild;
    for (const order of orders) {
      const existing=previous.get(order.id);
      previous.delete(order.id);
      let row=existing;
      if (!existing || savedOrderId===order.id || orderModels.get(existing)!==JSON.stringify(order)) {
        const field=existing?.querySelector('textarea');
        const draft=field && !field.form.hidden && savedOrderId!==order.id
          ? {value:field.value,previousDescription:measurementFormVersions.get(field.form)} : null;
        const focused=existing?.contains(doc.activeElement);
        const activeAnchor=focused && doc.activeElement.closest('[data-ccr-anchor]')?.dataset.ccrAnchor;
        row=renderOrder(order,contractId,draft,partialEnabled);
        const upload=existing?.querySelector('.ccr-order-attachments');
        if (upload) row.querySelector('.ccr-order-attachments')?.replaceWith(upload);
        if (existing===next) next=existing?.nextElementSibling ?? null;
        existing?.remove();
        container.insertBefore(row,next);
        if (focused) {
          const currentRow=[...row.querySelectorAll('[data-ccr-anchor]')].find(node=>node.dataset.ccrAnchor===activeAnchor);
          (currentRow?.querySelector('button') || row.querySelector('summary')).focus({preventScroll:true});
        }
      } else if (row!==next) container.insertBefore(row,next);
      row.open=expandedOrders.has(order.id);
      next=row.nextElementSibling;
    }
    for (const row of previous.values()) row.remove();
  }

  function renderOrder(order, contractId, draft, partialEnabled) {
    if (order.provisionId) return renderProvision(order,contractId,partialEnabled);
    const panel = make('details','ccr-order');
    panel.dataset.orderId = order.id;
    orderModels.set(panel,JSON.stringify(order));
    panel.open = expandedOrders.has(order.id);
    const header = make('summary','ccr-order-summary');
    header.dataset.ccrAnchor=`order:${order.id}`;
    const identity = make('span','ccr-order-identity');
    const previewStatus = make('span','ccr-order-preview-status');
    previewStatus.setAttribute('role','status');
    previewStatus.setAttribute('data-report-screen-only','');
    const original = !order.provisionTransferPending && data.previewOrderAttachments && orderPdfButton(data.previewOrderAttachments,{
      kind:'original',className:'ccr-order-pdf--original',label:'Abrir anexos do pedido',badge:'PEDIDO',icon:PDF_ATTACHMENT_ICON,
      empty:'Nenhum anexo no pedido.',error:'Não foi possível abrir os anexos do pedido.',
    },contractId,order.id,previewStatus);
    if (original) { identity.append(original); orderPdfRows.set(panel,{order,original}); }
    identity.append(make('strong','',`Pedido ${order.id}`));
    const date = make('span','ccr-order-field ccr-order-field--date');
    date.append(make('span','ccr-order-field-label','Data'),make('strong','',formatReportDate(order.date)));
    const total = make('span','ccr-order-field ccr-order-field--total');
    total.append(make('span','ccr-order-field-label','Valor'),make('strong','',formatReportMoney(order.total)));
    const empty = !order.launches.length && order.excludedLaunchIds?.length;
    if (partialEnabled && data.assignOrderToPartial && canSelectOrderForMeasurement(order)) {
      const checkbox = Object.assign(make('input','ccr-order-select'),{type:'checkbox',checked:selectedOrdersForMeasurement.has(order.id)});
      checkbox.setAttribute('aria-label',`Selecionar pedido ${order.id}`);
      checkbox.setAttribute('data-report-screen-only','');
      checkbox.addEventListener('click',event=>event.stopPropagation());
      checkbox.addEventListener('change',()=>{
        if (checkbox.checked) selectedOrdersForMeasurement.add(order.id);
        else selectedOrdersForMeasurement.delete(order.id);
      });
      header.append(checkbox);
    }
    header.append(make('span','ccr-plus ccr-disclosure-icon'),identity,date,total);
    if (order.description) header.append(make('span','ccr-measurement-description',order.description));
    if (empty || !order.description) header.append(make('span','ccr-measurement-pending',
      empty ? 'Sem lançamentos na medição' : 'Detalhamento pendente'));
    header.append(previewStatus);
    if (order.measurementConflict) header.append(make('span','ccr-measurement-pending','Confira o vínculo de medição'));
    else if (partialEnabled && data.assignOrderToPartial && (!order.measurementId || order.measurementSyncPending)) {
      const label = order.measurementPendingStart || order.measurementSyncPending ? 'Concluir vinculação' : 'Atribuir a uma medição';
      const assign = button('ccr-action ccr-partial-action',label);
      assign.setAttribute('data-report-screen-only','');
      assign.addEventListener('click',event=>{
        event.preventDefault();
        const selected = canSelectOrderForMeasurement(order) && selectedOrdersForMeasurement.size
          ? snapshot.measurementsByContract[contractId].orders.filter(entry=>selectedOrdersForMeasurement.has(entry.id)
            && canSelectOrderForMeasurement(entry)) : [];
        openPartialEditor(contractId,{orders:selected.length ? selected : [order]});
      });
      header.append(assign);
    }
    panel.append(header);
    const body = make('div','ccr-order-body');
    body.append(make('p','ccr-order-status',`Status do pedido: ${order.status}`));
    body.append(renderLinkedLaunches(order.launches,`LANÇAMENTOS DO PEDIDO ${order.id}`,false,'Nenhum lançamento vinculado a esta medição.',
      !order.provisionTransferPending && typeof data.unlinkOrderLaunch === 'function' ? (tr,row)=>{
        const cell=tr.querySelector('[data-column=paymentStatus]'), control=button('ccr-plus ccr-unlink',`Desvincular lançamento ${row.id} da medição`,'−');
        control.title=control.getAttribute('aria-label');
        control.setAttribute('data-report-screen-only','');
        control.addEventListener('click',()=>askToUnlink(control,row,order,contractId));
        const cellContent=make('span','ccr-id');
        cellContent.append(make('span','',cell.textContent),control);
        cell.replaceChildren(cellContent);
      } : undefined));
    if (order.provisionTransferPending) body.append(make('p','ccr-detail-notice','Vínculo em atualização automática.'));
    else {
      if (typeof data.saveOrderMeasurement === 'function') body.append(renderMeasurementForm(order,contractId,draft));
      if (data.uploadOrderAttachments) body.append(renderOrderAttachments(order.id,contractId));
    }
    panel.append(body);
    return panel;
  }

  function renderProvision(order,contractId,partialEnabled) {
    const panel=make('details','ccr-order ccr-provision');
    panel.dataset.orderId=order.id;
    orderModels.set(panel,JSON.stringify(order));
    panel.open=expandedOrders.has(order.id);
    const header=make('summary','ccr-order-summary');
    header.dataset.ccrAnchor=`order:${order.id}`;
    const identity=make('span','ccr-order-identity');
    identity.append(make('strong','',`Descritivo ${order.provisionId}`),
      make('span','ccr-provision-badge','DESCRITIVO PROVISÃO'));
    const date=make('span','ccr-order-field ccr-order-field--date');
    date.append(make('span','ccr-order-field-label','Vencimento'),make('strong','',formatReportDate(order.date)));
    const total=make('span','ccr-order-field ccr-order-field--total');
    total.append(make('span','ccr-order-field-label','Valor'),make('strong','',formatReportMoney(order.total)));
    header.append(make('span','ccr-plus ccr-disclosure-icon'),identity,date,total);
    if (partialEnabled && data.assignOrderToPartial && !order.measurementId) {
      const assign=button('ccr-action ccr-partial-action',order.measurementPendingStart?'Concluir vinculação':'Atribuir a uma medição');
      assign.setAttribute('data-report-screen-only','');
      assign.addEventListener('click',event=>{
        event.preventDefault();
        openPartialEditor(contractId,{orders:[order]});
      });
      header.append(assign);
    }
    const body=make('div','ccr-order-body');
    body.append(make('p','ccr-order-status',text(order.supplier)));
    if (order.status==='BAIXA EM SINCRONIZAÇÃO') body.append(make('p','ccr-detail-notice','Baixa em sincronização.'));
    for (const row of order.provisions) {
      const details=make('div','ccr-provision-line');
      details.append(make('strong','',text(row.product)),make('span','',formatReportDate(row.dueDate)),
        make('strong','',formatReportMoney(row.total)));
      if (row.observation) details.append(make('span','',row.observation));
      body.append(details);
    }
    panel.append(header,body);
    return panel;
  }

  function refreshOrderPdfAvailability(interactive=false) {
    const retry = detail.querySelector('.ccr-order-pdf-retry');
    if (interactive && !pdfAvailabilityRequest) {
      for (const [id,value] of orderPdfAvailability) if (value===null) orderPdfAvailability.delete(id);
    }
    const pending = [];
    let failed = false;
    const setAvailable = (control,available)=>{
      if (!control) return;
      control.dataset.available=String(available);
      control.disabled=!available || control.dataset.previewing==='true';
      control.title=available ? control.getAttribute('aria-label') : control.dataset.unavailable;
    };
    for (const row of detail.querySelectorAll('.ccr-order')) {
      const entry=orderPdfRows.get(row);
      if (!entry) continue;
      const {order,original}=entry;
      const availability=orderPdfAvailability.get(order.id);
      setAvailable(original,confirmedPdfUploads.has(order.id) || availability?.original===true);
      if (confirmedPdfUploads.has(order.id) || order.hasAttachments===false) continue;
      if (availability===null) failed=true;
      if (availability===undefined) pending.push(order.id);
    }
    if (!retry) return;
    retry.hidden=!failed;
    if (pdfAvailabilityRequest || !pending.length) return;
    const request=pdfAvailabilityRequest=new AbortController();
    const batch=pending.slice(0,12);
    retry.disabled=true;
    void abortable(Promise.resolve().then(()=>data.loadOrderPdfAvailability(batch,{signal:request.signal,interactive})),request.signal)
      .then(result=>{
        if (pdfAvailabilityRequest!==request) return;
        for (const id of batch) orderPdfAvailability.set(id,result?.[id] ?? null);
      },()=>{
        if (pdfAvailabilityRequest!==request) return;
        for (const id of pending) orderPdfAvailability.set(id,null);
      }).finally(()=>{
        if (pdfAvailabilityRequest!==request) return;
        pdfAvailabilityRequest=null;
        retry.disabled=false;
        refreshOrderPdfAvailability();
      });
  }

  function orderPdfButton(open, config, contractId, orderId, status) {
    const preview=button(`ccr-action ccr-order-pdf ${config.className}`,config.label);
    preview.dataset.available=String(config.available===true);
    preview.disabled=!config.available;
    preview.dataset.unavailable=config.empty;
    preview.title=config.available?config.label:config.empty;
    preview.innerHTML=config.icon;
    if (config.badge) preview.append(make('span','ccr-order-pdf-badge',config.badge));
    preview.setAttribute('data-report-screen-only','');
    preview.addEventListener('click',async event=>{
      event.preventDefault();
      if (preview.disabled) return;
      if (orderPreview) {
        orderPreview.status.textContent='';
        orderPreview.controller.abort();
      }
      const controller=new AbortController();
      orderPreview={controller,status};
      const release=()=>{if (orderPreview?.controller===controller) orderPreview=null;};
      preview.disabled=true;
      preview.dataset.previewing='true';
      status.textContent=config.loading ?? 'Consultando anexos…';
      try {
        const opened=await open(contractId,orderId,{
          signal:controller.signal,onClose:release,resolveReturnFocus:()=>preview.isConnected?preview:panel,
        });
        if (!opened) release();
        if (!controller.signal.aborted) {
          status.textContent=opened?'':config.empty;
          if (!opened) {
            if (config.kind==='document') {
              snapshot={...snapshot,documentAttachments:{...snapshot.documentAttachments,[orderId]:false}};
              for (const control of detail.querySelectorAll('.ccr-document-pdf')) {
                if (control.dataset.documentId!==orderId) continue;
                control.dataset.available='false';
                control.disabled=true;
                control.title=config.empty;
              }
            }
            else if (config.kind==='partial') confirmedPartialUploads.delete(orderId);
            else {
              const availability=orderPdfAvailability.get(orderId);
              if (availability) orderPdfAvailability.set(orderId,{...availability,original:false});
              confirmedPdfUploads.delete(orderId);
            }
            preview.dataset.available='false';
            preview.title=config.empty;
          }
        }
      } catch {
        release();
        if (!controller.signal.aborted) status.textContent=config.error;
      } finally {
        delete preview.dataset.previewing;
        preview.disabled=preview.dataset.available!=='true';
      }
    });
    return preview;
  }

  function renderOrderAttachments(orderId, contractId) {
    const form=make('form','ccr-order-attachments');
    form.setAttribute('data-report-screen-only','');
    const status=make('p','ccr-payment-status');
    status.setAttribute('role','status');
    const label=make('label','','Adicionar anexos ao pedido');
    const input=Object.assign(make('input'),{name:'orderAttachments',type:'file',multiple:true});
    const upload=button('ccr-action ccr-action--primary','Anexar arquivos');
    upload.type='submit';
    upload.disabled=true;
    input.addEventListener('change',()=>{upload.disabled=!input.files.length;status.textContent='';});
    label.append(input);
    form.append(label,upload);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if (upload.disabled || !input.files.length) return;
      upload.disabled=input.disabled=true;
      status.textContent='Anexando arquivos…';
      try {
        const files=Array.from(input.files);
        const count=await data.uploadOrderAttachments(contractId,orderId,files);
        input.value='';
        status.textContent=count===1?'Arquivo anexado ao pedido.':`${count} arquivos anexados ao pedido.`;
        if (count && selectedContract===contractId && form.isConnected) {
          confirmedPdfUploads.add(orderId);
          refreshOrderPdfAvailability();
        }
      } catch (error) {
        const message=String(error?.message ?? '');
        status.textContent=/^(Selecione|O arquivo|O nome|O pedido|A medição|Tipo de arquivo|O SharePoint não confirmou)/.test(message)
          ? message : 'Não foi possível confirmar os anexos. Tente enviar os mesmos arquivos novamente.';
      } finally {
        input.disabled=false;
        upload.disabled=!input.files.length;
      }
    });
    form.append(status);
    return form;
  }

  function renderLinkedLaunches(rows,title,showContract,empty='Nenhum lançamento vinculado ao contrato.',decorateRow) {
    return renderDetailTable('ccr-launches',title,
      [['id','ID LANÇAMENTO'],['date','DATA'],['supplier','FORNECEDOR'],
        ...(showContract?[['contract','CONTRATO']]:[]),['total','VALOR TOTAL'],['paymentStatus','STATUS PAGAMENTO']],
      rows,row=>[[row.id],[formatReportDate(row.date)],[row.supplier],...(showContract?[[row.contract]]:[]),
        [formatReportMoney(row.total)],[row.paymentStatus,row.paymentTone ?? statusTone(row.paymentStatus,true)]],empty,decorateRow);
  }

  function renderMeasurementForm(order, contractId, draft) {
    const form = make('form','ccr-measurement-form');
    form.setAttribute('data-report-screen-only','');
    const previousDescription=draft?.previousDescription ?? order.description;
    measurementFormVersions.set(form,previousDescription);
    form.hidden = Boolean(order.description && !draft);
    const label = make('label','','Detalhamento da medição (obrigatório)');
    const field = Object.assign(make('textarea'),{name:'description',required:true,rows:3,maxLength:10000,value:draft?.value ?? order.description});
    label.append(field);
    const submit = button('ccr-action ccr-action--primary','Salvar detalhamento');
    submit.type = 'submit';
    const feedback = make('p','ccr-payment-status');
    feedback.setAttribute('role','status');
    form.append(label,submit,feedback);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const description = field.value.trim();
      if (!description) {feedback.textContent = 'Informe o detalhamento da medição.';field.focus();return;}
      void applyOrderAction(form,feedback,async()=>{
        await data.saveOrderMeasurement(contractId,order.id,description,{previousDescription});
        await refreshMeasurements(contractId,{savedOrderId:order.id,feedback});
      });
    });
    if (!order.description) return form;
    const editor = make('div');
    editor.setAttribute('data-report-screen-only','');
    const edit = button('ccr-action','Editar detalhamento');
    edit.hidden=Boolean(draft);
    edit.addEventListener('click',()=>{edit.hidden=true;form.hidden=false;field.focus();});
    editor.append(edit,form);
    return editor;
  }

  function rememberExpandedOrders() {
    for (const group of detail.querySelectorAll('.ccr-partial')) {
      if (group.open) expandedPartials.add(group.dataset.partialId);
      else expandedPartials.delete(group.dataset.partialId);
    }
    for (const panel of detail.querySelectorAll('.ccr-order')) {
      if (panel.open) expandedOrders.add(panel.dataset.orderId);
      else expandedOrders.delete(panel.dataset.orderId);
    }
  }

  async function applyOrderAction(form, feedback, action) {
    if (form.dataset.readbackPending) return;
    if (paymentAction) {
      feedback.textContent = 'Aguarde a conclusão da gravação em andamento.';
      return;
    }
    startPaymentAction();
    const enabled = [...form.elements].filter(control=>!control.disabled);
    for (const control of enabled) control.disabled = true;
    feedback.textContent = 'Salvando…';
    try {
      await action();
    } catch (error) {
      if (error?.linkedOrderId) {
        keepScroll(()=>recordConfirmedLink(error.linkedOrderId));
        void loadLaunchQueue({reload:true});
      }
      const message = String(error?.message ?? '');
      feedback.textContent = /^(Informe|Pedido ou contrato|O pedido|O fornecedor|A coluna|A filial|O detalhamento foi|A data de fim|A medição|A observação|O valor estimado)/.test(message)
        ? message : 'Não foi possível salvar. Atualize o relatório e tente novamente.';
    } finally {
      finishPaymentAction();
      for (const control of enabled) control.disabled = control.type==='submit' && Boolean(form.dataset.readbackPending);
    }
  }

  function linkLaunchForOrder(contractId,row,options) {
    const {supplier,branch,total,product,date,paidDate}=row;
    return data.linkLaunch(contractId,row.id,{
      ...options,expectedOrderId:row.orderId,expected:{supplier,branch,total,product,date,paidDate},
    });
  }

  async function linkLaunchBatch(target) {
    const {contractId,batch}=target;
    let linked=0;
    let technicalFailure=false;
    const failures=[];
    for (const {row,options} of batch) {
      if (linkTarget!==target) return;
      setConfirmationFeedback(`Vinculando pedido ${linked+failures.length+1} de ${batch.length}…`);
      try {
        const saved=await linkLaunchForOrder(contractId,row,options);
        linkedOrderIds.add(saved?.orderId ?? row.orderId);
        linked++;
      } catch (error) {
        if (error?.linkedOrderId) linkedOrderIds.add(error.linkedOrderId);
        const message=String(error?.message ?? '');
        const businessWarning=/^(A filial|O fornecedor|O lançamento|Este lançamento|Este pagamento|O pedido|Pedido ou contrato|A coluna)/.test(message);
        technicalFailure ||= !businessWarning;
        const reason=businessWarning?message:'Não foi possível confirmar o vínculo.';
        failures.push(`Pedido ${row.orderId}. ${reason}`);
      }
    }
    if (linkTarget!==target) return;
    keepScroll(()=>recordConfirmedLink());
    await refreshMeasurements(contractId,{refreshQueue:true});
    if (linkTarget!==target) return;
    confirmMessage.textContent=batch.length===1
      ? (linked?'1 pedido vinculado.':'Nenhum pedido vinculado.')
      : `${linked} de ${batch.length} pedidos vinculados.`;
    setConfirmationFeedback(failures.join(' '),technicalFailure?'technical':failures.length?'business-warning':'status');
    confirmLink.hidden=true;
    cancelLink.disabled=false;
    cancelLink.textContent='Fechar';
    cancelLink.focus();
  }

  function askToLinkAll(trigger,batch,contract) {
    if (!batch.length || paymentAction || linkTarget || selectedContract!==String(contract.id)) return;
    linkTarget={trigger,batch,contractId:selectedContract};
    setConfirmationAction('Confirmar vinculação em lote','confirm-all-contractor-links');
    setConfirmationFeedback('');
    const orders=batch.length===1?'1 pedido':`${batch.length} pedidos`;
    const count=batch.reduce((total,entry)=>total+entry.options.selectedLaunchIds.length,0);
    confirmMessage.textContent=`Vincular ${count===1?'1 lançamento selecionado':`${count} lançamentos selecionados`} de ${orders} ao contrato ${contract.id} (${contract.supplier})?`;
    openConfirmation(cancelLink);
  }

  function askToLink(trigger,row,contractId,options) {
    if (paymentAction || linkTarget) return;
    linkTarget={trigger,row,contractId,options};
    setConfirmationAction('Confirmar vinculação','confirm-contractor-link');
    setConfirmationFeedback('');
    confirmLink.disabled=false;
    const count=options?.selectedLaunchIds.length;
    confirmMessage.textContent=row.inProgress
      ? `Retomar o processamento do lançamento ${row.id} no contrato ${contractId}?`
      : `Vincular ${count===1?'1 lançamento selecionado':`${count} lançamentos selecionados`} do pedido ${row.orderId} ao contrato ${contractId}?`;
    openConfirmation(cancelLink);
  }

  function setConfirmationAction(label, action) {
    confirmation.setAttribute('aria-label',label);
    confirmTitle.textContent=confirmLink.textContent=label;
    confirmLink.setAttribute('aria-label',label);
    confirmLink.dataset.action=action;
    confirmLink.hidden=false;
    cancelLink.textContent='Cancelar';
  }

  function openConfirmation(firstControl) {
    if (typeof confirmation.showModal==='function') confirmation.showModal();
    else confirmation.setAttribute('open','');
    firstControl.focus();
  }

  function askToUnlink(trigger,row,order,contractId) {
    if (paymentAction || linkTarget) return;
    linkTarget={trigger,row,order,contractId};
    setConfirmationAction('Confirmar desvinculação','confirm-contractor-unlink');
    setConfirmationFeedback('');
    confirmLink.disabled=false;
    confirmMessage.textContent=`Desvincular o lançamento ${row.id} da medição do pedido ${order.id}?`;
    openConfirmation(cancelLink);
  }

  function renderUnlinkedLaunches(target, rows, contract) {
    const contractId=String(contract.id);
    focusBeforeClear(target);
    target.replaceChildren();
    const title='LANÇAMENTOS SEM VÍNCULO';
    const heading=make('h2','ccr-detail-title',title);
    heading.tabIndex=-1;
    target.append(heading);
    if (launchQueueError) {
      const error=make('p','ccr-detail-error','Não foi possível carregar os lançamentos sem vínculo.');
      error.setAttribute('role','alert');
      const retry=button('ccr-detail-retry','Tentar novamente');
      retry.addEventListener('click',()=>void loadLaunchQueue());
      target.append(error,retry);
      return;
    }
    if (!launchQueue || !rows.length) {
      const message=make('p','ccr-launch-message',launchQueue?'Nenhum lançamento sem vínculo.':'Carregando lançamentos…');
      message.setAttribute('role','status');
      target.append(message);
      return;
    }
    const groups=new Map();
    for (const row of rows) {
      const key=row.orderId && !row.inProgress && !row.linkBlocked ? `order:${row.orderId}` : `launch:${row.id}`;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(row);
    }
    const orderSelections=[];
    const actions=make('div','ccr-payment-actions');
    actions.setAttribute('data-report-screen-only','');
    const linkAll=button('ccr-action ccr-action--primary','Vincular todos');
    linkAll.dataset.action='link-all-contractor-launches';
    const batch=()=>orderSelections.map(selection=>selection()).filter(Boolean);
    const updateBulk=()=>{linkAll.disabled=!batch().length;};
    linkAll.addEventListener('click',()=>askToLinkAll(linkAll,batch(),contract));
    actions.append(linkAll);
    const table=tableShell('ccr-unlinked-table',title,[
      ['action','VINCULAR'],['id','ID'],['date','DATA'],['supplier','FORNECEDOR'],
      ['branch','FILIAL'],['product','PRODUTO'],['total','VALOR'],
    ],[15,8,12,19,14,18,14]);
    table.table.tHead.rows[0].cells[0].setAttribute('data-report-screen-only','');
    for (const [key,matchingRows] of groups) {
      const representative=matchingRows[0];
      const isOrder=key.startsWith('order:');
      const orderRows=isOrder ? (launchQueue.launchesByOrder?.[representative.orderId] ?? matchingRows) : matchingRows;
      const selections=new Map();
      const selected=()=>{
        const checked=[...selections].filter(([,checkbox])=>checkbox.checked).map(([row])=>row);
        return checked.length ? {row:checked[0],options:{selectedLaunchIds:checked.map(row=>row.id),
          expectedSelection:checked.map(({id,supplier,branch,total,product,date,paidDate})=>({id,supplier,branch,total,product,date,paidDate})),
          sameSupplierOnly:checked.every(row=>comparable(row.supplier)===comparable(contract.supplier))}} : null;
      };
      const addOrder=isOrder ? button('ccr-plus',`Vincular pedido ${representative.orderId}`,'+') : null;
      if (isOrder && typeof data.linkLaunch==='function') orderSelections.push(selected);
      for (const [index,row] of orderRows.entries()) {
        const tr=make('tr');tr.dataset.launchId=row.id;tr.dataset.ccrAnchor=`unlinked:${contractId}:${row.id}`;
        if (index===0) tr.classList.add('ccr-unlinked-order-start');
        const cell=appendCell(tr,'action','—');
        cell.setAttribute('data-report-screen-only','');
        if (isOrder) {
          const checkbox=Object.assign(make('input','ccr-launch-checkbox'),{type:'checkbox'});
          checkbox.setAttribute('aria-label',`Selecionar lançamento ${row.id} do pedido ${row.orderId}`);
          checkbox.disabled=Boolean(row.linkBlocked || row.inProgress || !row.contractIds.includes(contractId));
          checkbox.checked=!checkbox.disabled && comparable(row.supplier)===comparable(contract.supplier);
          if (!checkbox.disabled) selections.set(row,checkbox);
          checkbox.addEventListener('change',()=>{
            addOrder.disabled=!selected() || typeof data.linkLaunch!=='function';
            updateBulk();
          });
          cell.replaceChildren(checkbox);
          if (index===0) cell.append(addOrder,make('span','ccr-link-unavailable',`Pedido ${row.orderId}`));
          if (checkbox.disabled) cell.append(make('span','ccr-link-unavailable',row.linkBlocked || 'Filial incompatível'));
        } else {
          const label=row.inProgress?`Retomar processamento do lançamento ${row.id}`:`Vincular pedido ${row.orderId || ''}`.trim();
          const add=row.inProgress?button('ccr-action',label,'Retomar'):button('ccr-plus',label,'+');
          const blocked=row.inProgress?'':row.linkBlocked || (!row.orderId?'Lançamento sem pedido':'');
          add.disabled=Boolean(blocked) || typeof (row.inProgress?data.createPaymentLines:data.linkLaunch)!=='function';
          add.addEventListener('click',()=>askToLink(add,row,contractId));
          cell.replaceChildren(add);
          const caption=blocked || (row.orderId?`Pedido ${row.orderId}`:'');
          if (caption) cell.append(make('span','ccr-link-unavailable',caption));
        }
        appendCell(tr,'id',row.id);
        appendCell(tr,'date',formatReportDate(row.date || row.paidDate));
        appendCell(tr,'supplier',row.supplier);
        appendCell(tr,'branch',row.branch);
        appendCell(tr,'product',row.product);
        appendCell(tr,'total',formatReportMoney(row.total));
        table.body.append(tr);
      }
      if (isOrder) {
        addOrder.disabled=!selected() || typeof data.linkLaunch!=='function';
        addOrder.addEventListener('click',()=>{
          const choice=selected();
          if (choice) askToLink(addOrder,choice.row,contractId,choice.options);
        });
      }
    }
    if (orderSelections.length) {updateBulk();target.append(actions);}
    target.append(table.table);
  }

  function recordConfirmedLink(orderId,launchId) {
    if (root.hidden || destroyed) return;
    if (orderId) linkedOrderIds.add(orderId);
    if (launchId) linkedLaunchIds.add(launchId);
    invalidatePrint();
    renderContractLaunches();
  }

  function renderContractLaunches() {
    renderLinkWarning();
    const target=detail.querySelector('.ccr-contract-unlinked');
    if (!target) return;
    const contract=snapshot.rows.find(row=>String(row.id)===selectedContract);
    if (!contract) return;
    const branch=comparable(contract.branch),supplier=comparable(contract.supplier);
    const summarizedOrders=new Set();
    for (const summary of Object.values(snapshot.measurementsByContract ?? {})) {
      for (const order of summary?.orders ?? []) summarizedOrders.add(order.id);
    }
    const rows=(launchQueue?.pending ?? []).filter(row=>supplier && comparable(row.supplier)===supplier &&
      !linkedOrderIds.has(row.orderId) && !linkedLaunchIds.has(row.id) &&
      (row.inProgress || !summarizedOrders.has(row.orderId)) &&
      (row.contractIds.includes(selectedContract) ||
      (row.linkBlocked && branch && comparable(row.branch)===branch)));
    renderUnlinkedLaunches(target,rows,contract);
  }
  function renderLinkWarning() {
    const warning=detail.querySelector('.ccr-order-link-warning');
    const measurement=snapshot?.measurementsByContract?.[selectedContract];
    if (warning && measurement) {
      const accounted=new Set(measurement.orders.flatMap(order=>[...order.launches.map(row=>row.id),...(order.excludedLaunchIds ?? [])]));
      const legacy=launchQueue?.linkedByContract[selectedContract] ?? [];
      const unresolved=[...new Set([...(measurement.unresolvedLaunchIds ?? []),...legacy.map(row=>row.id)])]
        .filter(id=>!accounted.has(id)).sort((a,b)=>Number(b)-Number(a));
      warning.hidden=!unresolved.length;
      warning.textContent=unresolved.length?`Confira os vínculos antigos sem pedido associado a este contrato: ${unresolved.join(', ')}.`:'';
    }
  }

  function loadLaunchQueue({reload=false}={}) {
    if (reload) {launchRequest?.controller.abort();launchRequest=null;}
    if (launchRequest) return launchRequest.promise;
    if ((!reload && launchQueue) || typeof data.loadPendingPayments!=='function') return;
    const controller=new AbortController();
    launchQueueError=false;
    if (!launchQueue) keepScroll(renderContractLaunches);
    const promise=abortable(Promise.resolve().then(()=>data.loadPendingPayments({
      signal:controller.signal,includeLaunches:true,
    })),controller.signal).then(result=>{
      if (!Array.isArray(result?.pending) || !result.pending.every(row=>Array.isArray(row.contractIds))
        || !result.linkedByContract || typeof result.linkedByContract!=='object') throw new Error('Fila incompleta.');
      if (launchRequest?.controller===controller) launchQueue=result;
      if (launchRequest?.controller===controller && notice.dataset.scope==='queue') keepScroll(()=>showNotice());
    }).catch(()=>{
      if (launchRequest?.controller===controller) {
        if (launchQueue) keepScroll(()=>showNotice('Não foi possível atualizar os lançamentos sem vínculo.',
          ()=>void loadLaunchQueue({reload:true}),'queue'));
        else launchQueueError=true;
      }
    }).finally(()=>{
      if (launchRequest?.controller===controller) {
        launchRequest=null;
        keepScroll(renderContractLaunches);
      }
    });
    launchRequest={controller,promise};
    return promise;
  }

  async function applyPaymentAction(section, action) {
    if (paymentAction) return;
    const revision = detailRevision, id = detailId;
    const status = section.querySelector('.ccr-payment-status');
    const controls = [...section.querySelectorAll('button,input,select')].filter(control => !control.disabled);
    startPaymentAction();
    for (const control of controls) control.disabled = true;
    status.textContent = 'Salvando…';
    try {
      await action();
      if (detailRevision === revision) { invalidatePrint(); await loadDetails(id,{preserve:true}); }
    } catch (error) {
      if (detailRevision === revision) {
        const message = String(error?.message ?? '');
        status.textContent = /^(A soma|Preencha|Informe|Este pagamento|O valor do pagamento|A medição)/.test(message)
          ? message : 'Não foi possível concluir. Tente novamente ou atualize o relatório.';
      }
    } finally {
      finishPaymentAction();
      for (const control of controls) control.disabled = false;
    }
  }
  function openPaymentEditor(section, editor, row, contractId) {
    editor.replaceChildren();
    const form = make('form', 'ccr-payment-editor');
    const lines = make('div', 'ccr-payment-editor-lines');
    const actions = make('div', 'ccr-payment-actions');
    const measurements = make('select');
    measurements.name = 'measurementId';
    measurements.append(new win.Option('Vincular diretamente ao contrato', ''));
    for (const measurement of detailSnapshot.measurements) {
      if (measurement.contract === contractId && isActiveMeasurement(measurement.status,measurement.endDate)) {
        measurements.append(new win.Option(`Medição ${measurement.id}`, measurement.id));
      }
    }
    form.append(make('h3', '', `Lançamento ${row.id} · ${formatReportMoney(row.total)}`));
    const target = make('label', '', 'Medição existente');
    target.append(measurements);
    const add = button('ccr-action', 'Adicionar linha');
    add.dataset.action = 'add-contractor-measurement-line';
    const save = button('ccr-action ccr-action--primary', 'Salvar linhas de medição');
    save.type = 'submit';
    const cancel = button('ccr-action', 'Cancelar');
    cancel.addEventListener('click', () => editor.replaceChildren());
    function appendLine(activity = '', value = '') {
      if (lines.children.length >= 20) return;
      const group = make('div', 'ccr-payment-editor-line');
      const activityLabel = make('label', '', 'Atividade');
      const amountLabel = make('label', '', 'Valor (R$)');
      const activityInput = Object.assign(make('input'), { name: 'activity', required: true, maxLength: 255, value: activity });
      const amountInput = Object.assign(make('input'), { name: 'amount', inputMode: 'decimal', required: true, value });
      const remove = button('ccr-action', 'Remover linha');
      remove.addEventListener('click', () => { if (lines.children.length > 1) { group.remove(); add.disabled = false; } });
      activityLabel.append(activityInput);
      amountLabel.append(amountInput);
      group.append(activityLabel, amountLabel, remove);
      lines.append(group);
      add.disabled = lines.children.length >= 20;
      return activityInput;
    }
    add.addEventListener('click', () => appendLine()?.focus());
    actions.append(add, save, cancel);
    form.append(target, lines, actions);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const entries = [...lines.children].map(node => ({
        activity: node.querySelector('[name=activity]').value,
        amount: node.querySelector('[name=amount]').value,
      }));
      const measurementId = measurements.value;
      void applyPaymentAction(section, () => data.createPaymentLines(contractId, row.id, entries, { measurementId }));
    });
    editor.append(form);
    appendLine(row.product || '', Number(row.total).toFixed(2).replace('.', ',')).focus();
  }
  function renderPendingPayments(rows, contractId) {
    const section = make('section', 'ccr-detail-section ccr-pending-payments');
    const title = 'PAGAMENTOS PENDENTES DE VINCULAÇÃO';
    const table = tableShell('ccr-pending-table', title, [
      ['id', 'ID LANÇAMENTO'], ['date', 'DATA PGTO'],
      ['product', 'PRODUTO'],
      ['total', 'VALOR'], ['actions', 'AÇÕES'],
    ]);
    const editor = make('div');
    const status = make('p', 'ccr-payment-status');
    status.setAttribute('role', 'status');
    for (const row of rows) {
      const tr = make('tr');tr.dataset.ccrAnchor=`legacy-payment:${row.id}`;
      appendCell(tr, 'id', row.id);
      appendCell(tr, 'date', formatReportDate(row.paidDate));
      appendCell(tr, 'product', row.product);
      appendCell(tr, 'total', formatReportMoney(row.total));
      const cell = appendCell(tr, 'actions', '—');
      const actions = make('div', 'ccr-payment-actions');
      const create = button('ccr-action ccr-action--primary', row.inProgress ? 'Retomar vinculação' : 'Criar linhas de medição');
      create.dataset.action = 'create-contractor-measurement';
      create.disabled = typeof data.createPaymentLines !== 'function';
      create.addEventListener('click', () => {
        if (row.inProgress) void applyPaymentAction(section, () => data.createPaymentLines(contractId, row.id));
        else openPaymentEditor(section, editor, row, contractId);
      });
      const discard = button('ccr-action', 'Descartar lançamento');
      discard.dataset.action = 'discard-contractor-payment';
      discard.disabled = row.inProgress || typeof data.discardPayment !== 'function';
      discard.addEventListener('click', () => void applyPaymentAction(section, () => data.discardPayment(contractId, row.id)));
      actions.append(create, discard);
      cell.replaceChildren(actions);
      table.body.append(tr);
    }
    const heading=make('h2','ccr-detail-title',title);heading.tabIndex=-1;
    section.append(heading, table.table, editor, status);
    return section;
  }
  function renderDetails() {
    focusBeforeClear(detail);detail.replaceChildren();detail.hidden=false;
    pendingSummary.hidden=true;showPending.textContent='';
    if (detailId) {
      detail.append(make('h2','ccr-selected-title',`CONTRATO ID ${detailId}`));
      const row=snapshot?.rows.find(row=>String(row.id)===detailId);
      if (row) detail.append(renderContractFields(row));
    }
    if (detailState==='loading') {
      const node=make('p','ccr-detail-notice','Carregando lançamentos e medições…');
      node.setAttribute('role','status');detail.append(node);return;
    }
    if (detailState==='error') {
      const error=make('p','ccr-detail-error','Não foi possível carregar os lançamentos e medições completos. Tente novamente.');error.setAttribute('role','alert');
      const retry=button('ccr-detail-retry','Tentar novamente');retry.addEventListener('click',()=>{invalidatePrint();void loadDetails(eligibleId());});detail.append(error,retry);return;
    }
    if (!detailSnapshot) return;
    const linked=rows=>rows.filter(row=>String(row.contract??'').trim()===detailId);
    detail.append(renderLinkedLaunches(linked(detailSnapshot.launches),
      `LANÇAMENTOS VINCULADOS AO CONTRATO ID ${detailId}`,true,'Nenhum lançamento vinculado ao contrato.'));
    const pending = detailSnapshot.pendingPayments;
    if (pending?.length) {
      detail.append(renderPendingPayments(pending,detailId));
      const label=pending.length===1?'pagamento pendente':'pagamentos pendentes';
      showPending.textContent=`Ver ${pending.length} ${label} de vinculação`;
      pendingSummary.hidden=false;
    }
    detail.append(renderDetailTable('ccr-measurements',`MEDIÇÕES VINCULADAS AO CONTRATO ID ${detailId}`,
      [['id','ID MEDIÇÃO'],['supplier','FORNECEDOR'],['contract','Nº CONTRATO'],['status','STATUS']],
      linked(detailSnapshot.measurements),row=>[[row.id],[row.supplier],[row.contract],[row.status,row.statusTone??statusTone(row.status)]],'Nenhuma medição vinculada ao contrato.'));
    detail.hidden=!detail.childElementCount;
  }
  function loadDetails(id,{preserve=false}={}) {
    if (preserve) cancelDetails();
    else clearDetails();
    if (!id || root.hidden || destroyed || id!==eligibleId()) return Promise.resolve();
    const active=new AbortController(),current=detailRevision;detailController=active;detailId=id;detailState='loading';
    if (!preserve) renderDetails();
    updateBusy();
    const stale=()=>active.signal.aborted||current!==detailRevision||root.hidden||destroyed||id!==eligibleId();
    const pending=(async()=>{
      try {
        const contract = snapshot.rows.find(row => String(row.id) === id);
        const loaded=await abortable(Promise.resolve().then(()=>{
          if (active.signal.aborted) throw cancelled();
          return data.loadDetails(id,{signal:active.signal,contract});
        }),active.signal);
        if (stale()) return;
        if (!Array.isArray(loaded?.launches) || !Array.isArray(loaded?.measurements)) throw new Error('Detalhamento incompleto.');
        detailSnapshot=loaded;
        detailState='ready';keepScroll(()=>{
          if (notice.dataset.scope==='legacy') showNotice();
          renderDetails();
        });
      } catch {
        if (!stale()) {
          detailState='error';
          if (preserve) keepScroll(()=>showNotice('Não foi possível atualizar os lançamentos e medições.',
            ()=>void loadDetails(id,{preserve:true}),'legacy'));
          else {detailSnapshot=null;keepScroll(renderDetails);}
        }
      }
      finally {if (!stale()) {detailController=null;updateBusy();}}
    })();detailPromise=pending;return pending;
  }
  async function loadOverview() {
    if (root.hidden || destroyed || paymentAction) return;
    invalidatePrint();pickers?.close();
    pdfAvailabilityRequest?.abort();pdfAvailabilityRequest=null;
    orderPdfAvailability.clear();confirmedPdfUploads.clear();confirmedPartialUploads.clear();
    cancelOverview();cancelDetails();const active=new AbortController(),current=overviewRevision;overviewController=active;
    if (!snapshot) showNotice('Carregando controle de empreiteiros…');
    updateBusy();
    const stale=()=>active.signal.aborted||current!==overviewRevision||root.hidden||destroyed;
    try {
      const loaded=await abortable(Promise.resolve().then(()=>{if (active.signal.aborted) throw cancelled();return data.loadOverview({signal:active.signal,fresh:true});}),active.signal);
      if (stale()) return;
      if (!Array.isArray(loaded?.rows) || !loaded.documentStatuses || typeof loaded.documentStatuses!=='object' || !Array.isArray(loaded.warnings)) throw new Error('Relatório incompleto.');
      if (snapshot && loaded.complete===false) throw new Error('Atualização incompleta.');
      keepScroll(()=>{
        const savedOrderId=failedMeasurementReads.get(selectedContract)?.savedOrderId;
        snapshot=loaded;populateFilters();showNotice();
        for (const [id,options] of failedMeasurementReads) {
          if (Array.isArray(loaded.measurementsByContract?.[id]?.orders)) {
            failedMeasurementReads.delete(id);
            clearReadbackFeedback(options.feedback);
          }
        }
        if (failedMeasurementReads.size) reportMeasurementReadbacks();
        warnings.replaceChildren(...loaded.warnings.map(warning=>make('p','',warning)));warnings.hidden=!loaded.warnings.length;
        if (hasOrderMeasurements()) {
          selectSoleActiveContract();
          renderSelectedContract({preserve:true,savedOrderId});
          if (selectedContract) {
            if (!launchRequest) void loadLaunchQueue({reload:true});
          } else launchQueue=null;
        } else {
          renderMain();
          const id=eligibleId();
          void loadDetails(id,{preserve:!detail.hidden && detailId===id});
        }
      });
    } catch {if (!stale()) keepScroll(()=>showNotice('Não foi possível atualizar o controle de empreiteiros.',true));}
    finally {if (!stale()) {overviewController=null;updateBusy();}}
  }
  function filtersChanged(event) {
    if (root.hidden || destroyed) return;
    invalidatePrint();cancelSummary();
    if (hasOrderMeasurements() && event?.target?.name==='id') {
      const id=controls.get('id').value;
      if (selectedContract!==id) {expandedOrders.clear();expandedPartials.clear();selectedOrdersForMeasurement.clear();}
      selectedContract=id;
    }
    if (overviewController) {void loadOverview();return;}
    if (!snapshot) return;
    keepScroll(()=>{
      if (hasOrderMeasurements()) {
        selectSoleActiveContract({filterChanged:true});
        renderSelectedContract({preserve:true});
      } else {renderMain();void loadDetails(eligibleId());}
    });
  }
  function orientationChanged() { landscape.update(); }
  function close() {
    if (root.hidden) return;
    clearInterval(provisionRefreshTimer);provisionRefreshTimer=null;
    contractEditor.close({refresh:false});
    closeLinkConfirmation(false);
    confirmedPdfUploads.clear();confirmedPartialUploads.clear();
    soleActiveContract='';
    selectedContract='';expandedOrders.clear();expandedPartials.clear();selectedOrdersForMeasurement.clear();
    if (partialEditor.open) closePartialEditor();
    invalidatePrint();cancelOverview();clearDetails();pickers?.close();root.hidden=true;snapshot=null;launchQueue=null;
    failedMeasurementReads.clear();
    renderMain();showNotice();warnings.replaceChildren();warnings.hidden=true;updateBusy();
    doc.body.style.overflow=oldOverflow;if (app) app.inert=oldInert;
    const target=returnFocus?.isConnected?returnFocus:doc.querySelector('[data-action="open-contractor-control-report"]:not(:disabled)')||app;
    returnFocus=null;target?.focus?.({preventScroll:true});onClose();
  }
  function containFocus(event) {
    if (root.hidden || destroyed || root.contains(event.target)) return;
    if (event.target.closest?.('dialog[open],[role="dialog"][aria-modal="true"]')) return;
    panel.focus({preventScroll:true});
  }
  async function preparePrint() {
    printRestore?.();
    const current=stateRevision,id=eligibleId();
    const ready=()=>!root.hidden&&!destroyed&&snapshot&&!overviewController&&!paymentAction&&!notice.querySelector('.ccr-retry')
      && !failedMeasurementReads.size && current===stateRevision;
    if (!ready()) throw new Error('O relatório ainda não está pronto para impressão.');
    if (hasOrderMeasurements() && typeof data.loadMeasurementSummaries==='function' &&
        !await hydrateSummaries(result().rows)) {
      throw new Error('Não foi possível consultar todas as medições para imprimir.');
    }
    if (hasOrderMeasurements() && selectedContract && !snapshot.measurementsByContract?.[selectedContract]) {
      throw new Error('Aguarde o carregamento dos pedidos do contrato para imprimir.');
    }
    if (hasOrderMeasurements() && selectedContract && launchRequest) await launchRequest.promise;
    const needsDetail=!hasOrderMeasurements() && id;
    if (needsDetail && detailState==='loading') await detailPromise;
    if (!ready() || (needsDetail && (id!==eligibleId() || detailId!==id || detailState!=='ready'))) {
      throw new Error('O detalhamento ainda não está pronto para impressão.');
    }
    const positions=scrollPositions(),focus=doc.activeElement;let restored=false;
    pickers?.close();renderMain(true);
    const collapsedDetails=[...detail.querySelectorAll(':is(.ccr-partial,.ccr-order):not([open])')];
    for (const disclosure of collapsedDetails) disclosure.open=true;
    const restore=()=>{
      if (restored) return;restored=true;if (printRestore===restore) printRestore=null;
      for (const disclosure of collapsedDetails) disclosure.open=false;
      if (current!==stateRevision || root.hidden || destroyed) return;
      renderMain();restoreScroll(positions);
      if (focus?.isConnected && !focus.closest('[hidden]') && root.contains(focus)) focus.focus({preventScroll:true});
    };
    printRestore=restore;return restore;
  }
  for (const control of controls.values()) control.addEventListener('change',filtersChanged);
  refresh.addEventListener('click',()=>void loadOverview());
  root.addEventListener('click',event=>{if (event.target===root) close();});
  root.addEventListener('keydown',event=>{
    if (root.hidden || event.defaultPrevented) return;
    if (confirmation.open || partialEditor.open || externalGallery.open) return;
    if (event.key==='Escape') {event.preventDefault();close();return;}
    if (event.key!=='Tab') return;
    const nodes=[...panel.querySelectorAll('button,input,select,[tabindex="0"]')].filter(node=>!node.disabled&&!node.closest('[hidden]')&&node.tabIndex>=0),first=nodes[0],last=nodes.at(-1);
    if (event.shiftKey && (doc.activeElement===first || doc.activeElement===panel)) {event.preventDefault();last?.focus({preventScroll:true});}
    else if (!event.shiftKey && (doc.activeElement===last || doc.activeElement===panel)) {event.preventDefault();first?.focus({preventScroll:true});}
  });
  doc.addEventListener('focusin',containFocus);win?.addEventListener('resize',orientationChanged);win?.addEventListener('orientationchange',orientationChanged);
  return Object.freeze({element:root,async open() {
    if (destroyed) throw new Error('O relatório foi encerrado.');if (!root.hidden) return;
    returnFocus=doc.activeElement;oldOverflow=doc.body.style.overflow;app=doc.getElementById('app');oldInert=app?.inert||false;
    doc.body.style.overflow='hidden';if (app) app.inert=true;
    pickers?.destroy();pickers=null;stateRevision++;
    for (const [name,node] of controls) {
      const value=name==='status'?'ATIVO':'';node.replaceChildren(Object.assign(make('option','',value||'Todos'),{value}));node.value=value;
    }
    root.hidden=false;landscape.update();orientation.hidden=true;report.hidden=false;panel.classList.toggle('pl-dialog--portrait',false);
    updateBusy();panel.focus({preventScroll:true});content.scrollTop=0;content.scrollLeft=0;mainScroll.scrollLeft=0;await loadOverview();
    if (!root.hidden && data.loadExternalProvisions && !provisionRefreshTimer) {
      provisionRefreshTimer=setInterval(()=>{
        if (root.hidden || paymentAction || overviewController || summaryRequest || measurementRefresh || detailController
          || confirmation.open || partialEditor.open || contractEditor.active || externalGallery.open || orderPreview || printRestore || doc.hidden) return;
        const linked=Object.values(snapshot?.measurementsByContract ?? {}).some(summary=>summary?.orders?.some(order=>order.provisionId || order.provisionTransferPending));
        if (linked) void loadOverview();
      },60_000);
      provisionRefreshTimer.unref?.();
    }
  },close,preparePrint,destroy() {
    if (destroyed) return;close();destroyed=true;cancelOverview();clearDetails();pickers?.destroy();pickers=null;
    doc.removeEventListener('focusin',containFocus);win?.removeEventListener('resize',orientationChanged);win?.removeEventListener('orientationchange',orientationChanged);landscape.destroy();root.remove();
  }});
}
