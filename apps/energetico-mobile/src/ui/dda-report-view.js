import {normalizeDdaReportRows,buildDdaReport,ddaSettlementPending,readSettledDdaIds,canReviewDdaUnlinked,isDdaUnlinkedRegularized,totalDdaAmount,forecastDdaBalance} from '../chat/dda-report-model.js';
import {DDA_REFUSED_STATUS,canPrioritizeDda,isDdaOpenStatus} from '../chat/dda-bank-status.js';
import {registrationDateKey} from '../chat/registration-gallery-data.js';
import {ddaDueTone,ddaTodayKey} from './dda-card.js';
import {bindReportLandscape} from './report-landscape.js';
import {addReportCloseControl} from './report-close-control.js';
import {addDdaReportBarcode} from './dda-report-barcode.js';
import {createDdaProvisionPicker} from './dda-provision-picker.js';
import {provisionDescriptionIcon} from './provision-description-card.js';
import {createDdaSchedulingDialog} from './dda-scheduling-dialog.js';
import {createDdaCancelSchedulingDialog} from './dda-cancel-scheduling-dialog.js';
import {PDF_ATTACHMENT_ICON} from './report-pdf-attachment-icon.js';
import {confirmedFinancialTimestamp} from '../chat/financial-update-time.js';
import {createFinancialReportLastUpdate} from './financial-report-last-update.js';
import {createFinancialReportRefreshStatus} from './financial-report-refresh-status.js';
import {createSicoobBalanceMetric} from './sicoob-balance-metric.js';
const LOGO=new URL('../../../../assets/logo-energetica-oficial.png',import.meta.url).href;
const money=value=>value==null?'Não disponível':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value));
const date=value=>value?value.slice(8,10)+'/'+value.slice(5,7)+'/'+value.slice(0,4):'Não informado';
const weekday=new Intl.DateTimeFormat('pt-BR',{weekday:'long',timeZone:'UTC'});
const daysSince=(day,today)=>Math.round((Date.parse(`${today}T00:00:00Z`)-Date.parse(`${day}T00:00:00Z`))/86400000);
const ROW_CONTROLS=['data-dda-pdf','data-dda-provision-check','data-dda-provision-pencil','data-dda-provision-unlink','data-dda-report-create-provision','data-dda-settle-provision','data-dda-toggle-barcode','data-dda-copy-barcode','data-dda-unlinked-review','data-dda-refuse','data-dda-prioritize','data-dda-schedule','data-dda-cancel-schedule'];
const scheduleEnded=entry=>entry?.status==='cancelled'||entry?.status==='rejected';
const metricIcons = {
 bank: 'm2 8 10-5 10 5H2Zm2 11h16M2 22h20M6 11v6m6-6v6m6-6v6',
 barcode: 'M3 4v16M7 4v16M11 4v16M14 4v16M18 4v16M21 4v16',
 unscheduled: 'M3 4v16M7 4v16M11 4v16M15 4v4m0 8v4m5-16v4m0 8v4m-5-8h7',
 calendar: 'M3 6h18v15H3zM7 3v6m10-6v6M3 11h18M8 15h1m6 0h1m-8 3h1m6 0h1',
 layers: 'm12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5m-20 4 10 5 10-5',
 coins: 'M11 5a5 2.5 0 1 0 10 0 5 2.5 0 1 0-10 0Zm0 0v5m10-5v10c0 1.4-2.2 2.5-5 2.5H12m3-5c2.8 0 6-1.1 6-2.5M2 13a5 2.5 0 1 0 10 0 5 2.5 0 1 0-10 0Zm0 0v5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-5m-10 2.5C2 17 4.2 18 7 18s5-1 5-2.5',
 clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
 refresh: 'M21 4v6h-6M3 20v-6h6M4 9a8 8 0 0 1 13-4l4 5M3 14l4 5a8 8 0 0 0 13-4',
};
const svgNamespace = 'http://www.w3.org/2000/svg';

function addSummaryIcon(card, name) {
 const doc = card.ownerDocument;
 const icon = doc.createElementNS(svgNamespace, 'svg');
 icon.classList.add('ddr-metric-icon');
 icon.setAttribute('viewBox', '0 0 24 24');
 icon.setAttribute('aria-hidden', 'true');
 icon.setAttribute('data-report-screen-only', '');
 const path = doc.createElementNS(svgNamespace, 'path');
 path.setAttribute('d', metricIcons[name]);
 icon.append(path);
 card.firstElementChild.prepend(icon);
}

function rowControlSelector(element){
 const attribute=ROW_CONTROLS.find(name=>element?.hasAttribute(name));
 return attribute?`[${attribute}="${element.getAttribute(attribute)}"]`:null;
}
export function createDdaReportView({document:doc=globalThis.document,data,openMediaCollection,onStartSettlement,onStartProvision,syncMonitor,loadLatestUpdate,loadBalance,schedulePayment,scheduleDevice,copyText,onRowsChange=()=>{},onClose=()=>{},now=()=>new Date()}={}){
 if(!doc?.body||typeof data?.loadSnapshot!=='function')throw new TypeError('O relatório requer a sessão SharePoint.');
 const make=(tag,cls='',value)=>{const node=doc.createElement(tag);node.className=cls;if(value!==undefined)node.textContent=String(value);return node;};
 const makeSummaryMetric=(icon,label,value,{hint,tone,fitValue=false}={})=>{
  const card=make('div','ddr-metric');
  const amount=make('strong','',value);
  if(hint)card.title=hint;
  if(tone)card.dataset.ddaMetricTone=tone;
  if(fitValue){
   amount.dataset.ddaFitValue='';
   amount.style.setProperty('--dda-value-chars',String(value.length));
  }
  card.append(make('span','',label),amount);
  addSummaryIcon(card,icon);
  return card;
 };
 const button=(label,text=label)=>{const node=make('button','',text);node.type='button';node.setAttribute('aria-label',label);return node;};
 const root=make('div','pl-overlay ddr-overlay');root.hidden=true;root.tabIndex=-1;root.setAttribute('aria-busy','false');
 const panel=make('section','pl-dialog ddr-dialog');panel.tabIndex=-1;panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Relatório DDA');
 const report=make('div','pl-report ddr-report'),toolbar=make('div','pl-filters ddr-toolbar');
 const header=make('header','ddr-header-row'),logo=make('img','ddr-header-logo'),title=make('h2','ddr-header-title','RELATÓRIO DDA'),filters=make('div','ddr-filter-row');
 logo.src=LOGO;logo.alt='Energética Construtora';
 const refresh=button('Atualizar DDAs','⟳');refresh.className='pl-refresh';header.append(logo,refresh,title);toolbar.append(header,filters);
 const controls={};
 const option=(label,value)=>Object.assign(make('option','',label),{value});
 for(const [name,label,tag] of [
  ['status','Situação','select'],
  ['bank','Banco','select'],
  ['linkage','Vinculação','select'],
  ['search','Pesquisar fornecedor, documento ou ID','input'],
 ]){
  const holder=make('label','ddr-filter'),control=make(tag);control.name=name;control.setAttribute('aria-label',label);if(tag==='input'){control.type='search';control.placeholder='Fornecedor, documento ou ID';}
  holder.append(make('span','',label),control);filters.append(holder);controls[name]=control;
 }
 controls.linkage.append(option('\u00a0',''),option('VINCULADOS','linked'),
  option('PENDENTE VINCULAÇÃO','pending'),option('SEM VINCULAÇÃO','regularized'));
 controls.linkage.options[0].setAttribute('aria-label','Sem filtro de vinculação');
 const content=make('div','pl-table-scroll ddr-content');content.tabIndex=0;content.setAttribute('role','region');content.setAttribute('aria-label','DDAs da empresa');
 const notice=make('p','ddr-notice');notice.setAttribute('role','status');notice.hidden=true;
 report.append(toolbar,notice,content);panel.append(report);root.append(panel);doc.body.append(root);
 const landscape=bindReportLandscape(root);addReportCloseControl({root,toolbar,onClose:close});
 let rows=null,controller=null,revision=0,filterRevision=0,page=1,printAll=false,destroyed=false,returnFocus=null,app=null,oldInert=false,oldOverflow='';
 let bankRunning=Boolean(syncMonitor?.running),sourceRunning=Boolean(syncMonitor?.sourceRunning??bankRunning),startingBank=false,reloadPending=false,pdfRequest=null;
 const refreshStatus=createFinancialReportRefreshStatus(doc,{showLatestResult:true});
 const noteSuccessfulUpdate=completedAt=>refreshStatus.setLatestAttempt({status:'succeeded',completedAt});
 const lastUpdate=createFinancialReportLastUpdate(doc,{
  loadLatestUpdate:loadLatestUpdate&& (async options=>{
   const result=await loadLatestUpdate(options);
   const at=result?.lastSuccessfulAt??result;
   if(!options.signal.aborted){
    noteSuccessfulUpdate(at);
    if(result?.latestAttempt)refreshStatus.setLatestAttempt(result.latestAttempt);
   }
   return at;
  }),
  onAdvance:() => { if(rows) void reloadFromBank(); },
 });
 const summary=make('div','ddr-summary');summary.dataset.ddaSummary='';
 let currentBalance=null;
 const balanceMetric=loadBalance?createSicoobBalanceMetric(doc,loadBalance,'Saldo em conta corrente (Sicoob)',balance=>{currentBalance=balance;updateForecast();}):null;
 addSummaryIcon(lastUpdate.element, 'refresh');
 if(balanceMetric)addSummaryIcon(balanceMetric.element, 'bank');
 let settledDdaIds=new Set(),settlementVerified=false,settlementRequest=null,rowsRenderPending=false,settlementOpening=false;
 let schedulingAllowed=false,scheduleRevision=0;
 const scheduleEntries=new Map(),scheduleReceipts=new Map();
 const expandedBarcodes=new Set();
 let settlementDialog=null,decisionDialog=null,provisionRequest=null;
 function recordSchedule(receipt,cancellation=false){
  scheduleRevision++;
  const id=String(receipt.itemId);
  scheduleEntries.delete(id);
  if(['none','not_sent'].includes(receipt.status)||(receipt.status==='rejected'&&!cancellation)
   ||(receipt.status==='cancelled'&&!receipt.orderId))scheduleReceipts.delete(id);
  else scheduleReceipts.set(id,receipt);
  rowsRenderPending=true;renderPendingRows();
 }
 const scheduleDialog=typeof schedulePayment==='function' ? createDdaSchedulingDialog({
  document:doc,host:root,request:schedulePayment,device:scheduleDevice,onClose:resumeDeferredRefresh,onResult:recordSchedule,
 }) : null;
 const cancelScheduleDialog=createDdaCancelSchedulingDialog({
  document:doc,host:root,request:schedulePayment,onClose:resumeDeferredRefresh,onResult:receipt=>recordSchedule(receipt,true),
  resolveReturnFocus:trigger=>trigger.isConnected?trigger:replacementControl(trigger),
 });
 const provisionPicker=createDdaProvisionPicker({document:doc,host:root,service:data.provisionLink,onClose:resumeDeferredRefresh,resolveReturnFocus:replacementControl,onLinked:receipt=>{
  if(destroyed||root.hidden||!rows)return;
  const linkSnapshot=Object.freeze({provisionId:receipt.provisionId??'',orderId:receipt.orderId??''});
  const change={id:receipt.ddaId,...linkSnapshot,linkSnapshot};
  rows=rows.map(row=>row.id===change.id?Object.freeze({...row,...change}):row);
  settlementVerified=false;
  settledDdaIds.delete(receipt.ddaId);
  renderKeepingPosition();void recheckSettlement();
  if(receipt.dueAdjustmentNotice)showNotice(receipt.dueAdjustmentNotice);
  onRowsChange(rows,change);
 }});
 const selected=()=>Object.fromEntries(Object.entries(controls).map(([key,node])=>[key,node.value]));
 function recordedSchedule(row){
  const receipt=scheduleReceipts.get(row.id),entry=scheduleEntries.get(row.id);
  if(receipt?.key===row.key&&receipt.status==='effective')return receipt;
  const recorded=entry?.key===row.key?entry:receipt?.key===row.key?receipt:null;
  if(scheduleEnded(recorded)&&row.schedule.state==='scheduled'
   &&Date.parse(row.bankStatusCheckedAt)>Date.parse(recorded.observedAt))return null;
  return recorded;
 }
 function scheduleFor(row){
  return isDdaOpenStatus(row.status)?recordedSchedule(row):null;
 }
 const awaitingPayment=row=>!row.paidManually&&['Em aberto','Agendado','Vencido'].includes(row.status);
 function isScheduled(row,entry){
  return awaitingPayment(row)&&!scheduleEnded(entry)
   &&(row.schedule.state==='scheduled'||['scheduled','cancel_pending'].includes(entry?.status));
 }
 // A confirmed bank receipt updates the display and totals immediately. Writes,
 // linkage checks and settlement continue to use the original SharePoint row.
 function displayRows(){
  return rows.map(row=>{
   const entry=scheduleFor(row);
   if(entry?.status==='effective')return {...row,status:'Pago',paidBySchedule:true,sourceRow:row};
   if(scheduleEnded(entry)&&awaitingPayment(row))return {
    ...row,status:'Em aberto',schedule:{state:'unscheduled'},sourceRow:row,
   };
   return row;
  });
 }
 function updateForecast(){
  const value=summary.querySelector('[data-dda-balance-forecast] strong');
  if(!value||!rows)return;
  const today=ddaTodayKey(now());
  const payments=displayRows().filter(awaitingPayment).map(row=>{
   const entry=recordedSchedule(row);
   const scheduledDate=['scheduled','cancel_pending'].includes(entry?.status)?registrationDateKey(entry.date):'';
   const deadline=scheduledDate>=today&&(!row.due||scheduledDate<row.due)?scheduledDate:row.due;
   return {amount:row.amount,date:deadline&&deadline<today?today:deadline};
  });
  const day=scheduleDialog&&!schedulingAllowed?undefined:forecastDdaBalance(currentBalance?.balanceCents,payments);
  const count=day?Math.max(0,-daysSince(day,today)):0;
  value.textContent=day?date(day)+' ('+count+')':day===null?'Saldo suficiente':'Não disponível';
 }
 function populate(){
  const result=buildDdaReport(displayRows(),{},now());
  for(const [name,values] of [['status',result.statuses],['bank',result.banks]]){
   const current=controls[name].value;controls[name].replaceChildren(option('Todas',''),...[...new Set([...values,current].filter(Boolean))].map(value=>option(name==='status'&&value===DDA_REFUSED_STATUS?'Recusados':value,value)));controls[name].value=current;
  }
 }
 function showNotice(message=''){notice.textContent=message;notice.hidden=!message;}
 function syncRefreshButton(){refresh.disabled=startingBank||bankRunning||root.getAttribute('aria-busy')==='true';}
 function replacementControl(trigger){
  const selector=rowControlSelector(trigger);
  const unlinkId=trigger?.dataset.ddaProvisionUnlink;
  const replacement=(selector&&content.querySelector(selector))
   ||(unlinkId&&content.querySelector(`[data-dda-provision-pencil="${unlinkId}"]`));
  return replacement&&!replacement.disabled?replacement:panel;
 }
 function reportPosition(){return [content.scrollTop,content.scrollLeft,doc.activeElement];}
 function restoreReportPosition([top,left,focused]){
  content.scrollTop=top;content.scrollLeft=left;
  if(rowControlSelector(focused)&&[doc.body,panel].includes(doc.activeElement))replacementControl(focused).focus({preventScroll:true});
 }
 function renderKeepingPosition(){const position=reportPosition();render();restoreReportPosition(position);}
 function nestedViewOpen(){return settlementDialog||decisionDialog||scheduleDialog?.isOpen||cancelScheduleDialog.isOpen||provisionPicker.isOpen||pdfRequest||provisionRequest;}
 function renderPendingRows(){
  if(!rowsRenderPending||nestedViewOpen()||printAll)return;
  rowsRenderPending=false;populate();renderKeepingPosition();
 }
 function resumeDeferredRefresh(){
  if(reloadPending||rowsRenderPending)queueMicrotask(()=>{
   if(destroyed||root.hidden)return;
   if(reloadPending)void reloadFromBank();else renderPendingRows();
  });
 }
 async function startProvision(row,trigger){
  if(destroyed||root.hidden||printAll||nestedViewOpen()||settlementOpening
   ||root.getAttribute('aria-busy')==='true'||!trigger.isConnected||!rows?.includes(row))return;
  const request=provisionRequest=new AbortController();
  const current=()=>provisionRequest===request&&!request.signal.aborted;
  content.inert=true;
  showNotice('Preparando a provisão com os anexos do DDA…');
  try{
   const started=await onStartProvision({itemId:Number(row.id),key:row.key,signal:request.signal});
   if(!current())return;
   if(!started)throw new Error('Abertura não confirmada.');
   close();
  }catch{
   if(current())showNotice('Não foi possível abrir a provisão. Confira o vínculo do DDA e tente novamente.');
  }finally{
   if(current()){
    provisionRequest=null;content.inert=false;
    replacementControl(trigger).focus({preventScroll:true});
    resumeDeferredRefresh();
   }
  }
 }
 async function loadSchedules(signal,isCurrent){
  const current=scheduleRevision;
  let result;
  try{result=await schedulePayment('list',{includeCancellations:true}, {signal});}catch{/* Keep the report usable if scheduling is unavailable. */}
  if(!isCurrent()||current!==scheduleRevision)return;
  if(result?.status!=='available'||!Array.isArray(result.entries))return;
  schedulingAllowed=true;
  for(const entry of result.entries)scheduleEntries.set(String(entry.itemId),entry);
  rowsRenderPending=true;renderPendingRows();
 }
 function cancelSettlement(){settlementRequest?.abort();settlementRequest=null;rowsRenderPending=false;}
 async function recheckSettlement(){
  settlementRequest?.abort();
  const request=settlementRequest=new AbortController();
  const verified=await readSettledDdaIds(rows,data.provisionLink,request.signal,{includeUnpaid:true});
  if(request!==settlementRequest||request.signal.aborted||root.hidden||destroyed)return;
  settlementRequest=null;
  const settled=verified??settledDdaIds;
  if(settlementVerified===Boolean(verified)&&settled.size===settledDdaIds.size&&[...settled].every(id=>settledDdaIds.has(id)))return;
  settlementVerified=Boolean(verified);
  settledDdaIds=settled;rowsRenderPending=true;renderPendingRows();
 }
 function canStartSettlement(row){
  return settlementVerified&&row.status!==DDA_REFUSED_STATUS&&row.provisionId&&!row.orderId&&!settledDdaIds.has(row.id)
   &&Number.isSafeInteger(Number(row.id))&&Number(row.id)>0
   &&typeof onStartSettlement==='function'&&typeof data.loadItem==='function';
 }
 async function readSettlementItem(id,signal){
  signal.throwIfAborted();
  const lookup=new AbortController(),abort=()=>lookup.abort(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  const interrupted=new Promise((_,reject)=>lookup.signal.addEventListener('abort',()=>reject(lookup.signal.reason),{once:true}));
  const timeout=setTimeout(()=>lookup.abort(),30_000);
  try{return await Promise.race([data.loadItem(id,{signal:lookup.signal}),interrupted]);}
  finally{clearTimeout(timeout);signal.removeEventListener('abort',abort);}
 }
 async function startSettlement(row,trigger,{fromCheck=false,onError=showNotice}={}){
  const available=()=>canStartSettlement(row)&&(fromCheck||ddaSettlementPending(row,settledDdaIds));
  if(root.hidden||destroyed||settlementOpening||!rows?.includes(row)||!available())return false;
  const signal=controller.signal;
  const current=()=>!signal.aborted&&trigger.isConnected&&rows?.includes(row);
  settlementOpening=true;trigger.disabled=true;showNotice();
  try{
   const item=await readSettlementItem(row.id,signal);
   if(!current()||(!fromCheck&&nestedViewOpen()))return false;
   const live=item&&normalizeDdaReportRows({rows:[item]})[0];
   if(live?.id!==row.id||live.status===DDA_REFUSED_STATUS||live.provisionId!==row.provisionId||live.orderId||live.due!==row.due||live.key!==row.key||(!fromCheck&&live.status!=='Pago')){
    onError('O DDA ou seu vínculo mudou no SharePoint. Atualize o relatório antes de dar baixa.');
    return false;
   }
   if(!available())return false;
   if(await onStartSettlement(row.provisionId))return true;
   if(current())onError('Não foi possível abrir a baixa da provisão. Confira se há um rascunho ou outra operação em andamento.');
  }catch{
   if(current())onError('Não foi possível conferir o DDA ou abrir a baixa da provisão. Tente novamente.');
  }finally{
   settlementOpening=false;trigger.disabled=!available();
  }
  return false;
 }
 function closeSettlementDialog(){
  if(!settlementDialog)return;
  const {overlay,trigger}=settlementDialog;settlementDialog=null;
  overlay.remove();panel.inert=false;
  (trigger.isConnected&&!trigger.disabled?trigger:replacementControl(trigger)).focus({preventScroll:true});
  resumeDeferredRefresh();
 }
 function closeDecisionDialog(){
  if(!decisionDialog)return;
  const {overlay,trigger}=decisionDialog;decisionDialog=null;
  overlay.remove();panel.inert=false;
  replacementControl(trigger).focus({preventScroll:true});
  resumeDeferredRefresh();
 }
 function askUnlinkedReview(row,trigger){
  const reviewed=!row.linkReviewed;
  askDdaDecision(row,trigger,{
   question:reviewed?'Deseja tornar a não vinculação regular?':'Deseja reverter a não vinculação?',
   marker:'ddaUnlinkedDialog',
   errorMessage:'Não foi possível confirmar a alteração. Atualize o relatório e confira a vinculação.',
   async save(signal){
    const receipt=await data.unlinkedReview.save({row,reviewed,signal});
    if(receipt?.id!==row.id||receipt.reviewed!==reviewed)throw new Error('Confirmação inválida.');
    return {linkReviewed:reviewed};
   },
  });
 }
 function askRemoveProvision(row,trigger){
  askDdaDecision(row,trigger,{
   question:`Deseja mesmo retirar o vínculo com a provisão de pagamento ID ${row.provisionId}?`,
   marker:'ddaProvisionUnlinkDialog',
   errorMessage:'Não foi possível confirmar a retirada do vínculo. Atualize o relatório e confira a vinculação.',
   async save(signal){
    const receipt=await data.provisionLink.removeProvision({ddaId:row.id,expectedLink:row.linkSnapshot,signal});
    if(receipt?.ddaId!==row.id||receipt.provisionId!=='')throw new Error('Confirmação inválida.');
    const linkSnapshot=Object.freeze({...row.linkSnapshot,provisionId:''});
    return {provisionId:'',orderId:row.orderId,linkSnapshot};
   },
  });
 }
 function askRefusal(row,trigger){
  askDdaDecision(row,trigger,{
   question:'Deseja recusar esse boleto?',
   marker:'ddaRefuseDialog',
   errorMessage:'Não foi possível confirmar a recusa. Tente novamente ou atualize o relatório.',
   async save(signal){
    const receipt=await data.rejectDda({row,signal});
    if(receipt?.id!==row.id)throw new Error('Confirmação inválida.');
    return {status:DDA_REFUSED_STATUS};
   },
  });
 }
 function askPriority(row,trigger){
  const removing=Boolean(row.priorityDate);
  const input=removing?null:make('input','ddr-priority-date');
  if(input){
   input.type='date';input.required=true;input.max='9999-12-31';
   input.setAttribute('aria-label','Data de priorização');
  }
  askDdaDecision(row,trigger,{
   question:removing?'Tem certeza que deseja retirar a prioridade?':'Qual a data de priorização?',
   marker:'ddaPriorityDialog',
   input,cancelLabel:removing?'Não':'Cancelar',submitLabel:removing?'Sim':'Salvar',
   errorMessage:removing?'Não foi possível retirar a prioridade. Tente novamente ou atualize o relatório.'
    :'Não foi possível confirmar a priorização. Tente novamente ou atualize o relatório.',
   async save(signal){
    const priorityDate=input?input.value:null;
    const receipt=await data.prioritizeDda({row,priorityDate,signal});
    if(receipt?.id!==row.id||receipt.priorityDate!==(priorityDate??''))throw new Error('Confirmação inválida.');
    return {priorityDate:receipt.priorityDate};
   },
  });
 }
 function askDdaDecision(row,trigger,{question,marker,input,cancelLabel='Não',submitLabel='Sim',errorMessage,save}){
  if(destroyed||root.hidden||root.getAttribute('aria-busy')==='true'||nestedViewOpen()||settlementOpening||!rows?.includes(row))return;
  const overlay=make('div','gallery-record-overlay dda-payment-overlay');
  const dialog=make('section','gallery-record-dialog dda-payment-dialog');
  dialog.dataset[marker]='';dialog.tabIndex=-1;
  dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',question);
  const feedback=make('p','dda-payment-feedback');feedback.setAttribute('role','status');
  const form=make('form'),actions=make('div','gallery-record-dialog-buttons'),no=button(cancelLabel),yes=button(submitLabel);
  yes.type='submit';yes.className='dda-payment-yes';actions.append(no,yes);
  const first=input||no;
  if(input){
   // Let Tab move through the native date segments before wrapping the dialog.
   const start=make('span','sr-only');start.tabIndex=0;start.setAttribute('aria-hidden','true');
   start.addEventListener('focus',()=>(yes.disabled?dialog:yes).focus({preventScroll:true}));
   form.append(start,input);
  }
  form.append(feedback,actions);
  dialog.append(make('h2','',question),make('p','dda-payment-summary',row.supplier+' · DDA '+row.id),form);
  overlay.append(dialog);
  const entry=decisionDialog={overlay,trigger};
  no.addEventListener('click',closeDecisionDialog);
  form.addEventListener('submit',async event=>{
   event.preventDefault();
   if(yes.disabled||decisionDialog!==entry)return;
   for(const control of form.elements)control.disabled=true;
   feedback.setAttribute('role','status');feedback.textContent='Salvando no SharePoint…';dialog.focus();
   try{
    const change=await save(controller.signal);
    if(decisionDialog!==entry)return;
    if(change.status===DDA_REFUSED_STATUS)expandedBarcodes.delete(row.id);
    rows=rows.map(item=>item.id===row.id?Object.freeze({...item,...change}):item);
    if(change.linkSnapshot){
     settlementVerified=false;
     settledDdaIds.delete(row.id);
     void recheckSettlement();
    }
    renderKeepingPosition();closeDecisionDialog();onRowsChange(rows,{id:row.id,...change});
   }catch{
    if(decisionDialog!==entry)return;
    feedback.setAttribute('role','alert');feedback.textContent=errorMessage;
    for(const control of form.elements)control.disabled=false;
    (input||no).focus();
   }
  });
  overlay.addEventListener('keydown',event=>{
   if(event.key==='Escape'){
    event.preventDefault();event.stopPropagation();if(!no.disabled)closeDecisionDialog();
   }else if(event.key==='Tab'&&(!input||no.disabled||(!event.shiftKey&&doc.activeElement===yes))){
    event.preventDefault();event.stopPropagation();
    (no.disabled?dialog:doc.activeElement===yes?first:yes).focus();
   }
  });
  panel.inert=true;root.append(overlay);first.focus();
 }
 function askSettlement(row,trigger){
  if(root.hidden||destroyed||root.getAttribute('aria-busy')==='true'||nestedViewOpen()||settlementOpening
   ||!rows?.includes(row)||!canStartSettlement(row))return;
  const overlay=make('div','gallery-record-overlay dda-payment-overlay');
  const dialog=make('section','gallery-record-dialog dda-payment-dialog');dialog.dataset.ddaSettlementDialog='';
  const question='Deseja iniciar a baixa da provisão de pagamento vinculada?';
  dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',question);dialog.tabIndex=-1;
  const summary=make('p','dda-payment-summary',row.supplier+' · DDA '+row.id+'\nDescritivo de pagamento: ID '+row.provisionId);
  const feedback=make('p','dda-payment-feedback');feedback.setAttribute('role','status');
  const buttons=make('div','gallery-record-dialog-buttons');
  const no=button('Não'),yes=button('Sim');no.dataset.ddaSettlementNo='';yes.dataset.ddaSettlementYes='';yes.className='dda-payment-yes';
  buttons.append(no,yes);dialog.append(make('h2','',question),summary,feedback,buttons);overlay.append(dialog);
  const entry=settlementDialog={overlay,trigger};
  no.addEventListener('click',closeSettlementDialog);
  yes.addEventListener('click',async()=>{
   if(yes.disabled||settlementDialog!==entry)return;
   no.disabled=yes.disabled=true;feedback.setAttribute('role','status');feedback.textContent='Conferindo o vínculo e abrindo a baixa…';dialog.focus();
   const started=await startSettlement(row,trigger,{fromCheck:true,onError:message=>{
    feedback.setAttribute('role','alert');feedback.textContent=message;
   }});
   if(settlementDialog!==entry)return;
   if(started){closeSettlementDialog();return;}
   if(feedback.getAttribute('role')!=='alert'){
    feedback.setAttribute('role','alert');feedback.textContent='Não foi possível iniciar a baixa. Atualize o relatório e tente novamente.';
   }
   no.disabled=false;yes.disabled=!canStartSettlement(row);no.focus();
  });
  overlay.addEventListener('keydown',event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!no.disabled)closeSettlementDialog();}
   if(event.key==='Tab'){
    event.preventDefault();event.stopPropagation();
    const items=[no,yes].filter(node=>!node.disabled);
    if(items.length<2)(items[0]||dialog).focus();
    else (doc.activeElement===no?yes:no).focus();
   }
  });
  panel.inert=true;root.append(overlay);no.focus();
 }
 async function reloadFromBank(){
  if(destroyed||root.hidden){reloadPending=false;return;}
  if(nestedViewOpen()){reloadPending=true;return;}
  reloadPending=false;
  return load(undefined,reportPosition());
 }
 async function manualRefresh(){
  if(destroyed||root.hidden||refresh.disabled||(!syncMonitor&&nestedViewOpen()))return;
  refreshStatus.set('pending');
  if(!content.contains(summary)){
   summary.replaceChildren(lastUpdate.element,refreshStatus.element);
   content.prepend(summary);
  }
  void balanceMetric?.refresh();
  if(!syncMonitor){
   refreshStatus.beginRead();
   return reloadFromBank();
  }
  startingBank=true;syncRefreshButton();showNotice();
  try{const result=await syncMonitor.start();if(result?.startWarning&&!destroyed&&!root.hidden)showNotice(result.startWarning);}
  catch{refreshStatus.set('error');if(!destroyed&&!root.hidden)showNotice('Não foi possível iniciar a consulta ao Sicoob. Tente novamente.');}
  finally{startingBank=false;syncRefreshButton();}
 }
 function render(){
  if(content.contains(doc.activeElement))panel.focus({preventScroll:true});content.replaceChildren();if(!rows)return;
  const currentDate=now(),today=ddaTodayKey(currentDate),displayedRows=displayRows();
  const result=buildDdaReport(displayedRows,{...selected(),settledDdaIds},currentDate),pages=Math.max(1,Math.ceil(result.rows.length/50));page=Math.min(page,pages);
  summary.replaceChildren();
  summary.toggleAttribute('data-dda-print-layout',printAll);
  const nominal=makeSummaryMetric('coins','Valor nominal total',money(result.total),{tone:'nominal',fitValue:true});
  const scheduled=[],unscheduled=[];
  for(const row of result.nominalRows){
   const entry=scheduleFor(row);
   const confirmed=row.paidBySchedule||(!['pending','approval'].includes(entry?.status)&&isScheduled(row,entry));
   const group=confirmed?scheduled:unscheduled;
   group.push(row);
  }
  const counts=make('div','ddr-metric');
  counts.title='Quantidade com registro de agendamento confirmado / sem confirmação, conforme os filtros.';
  const countsValue=make('strong','ddr-counts');
  const scheduledValue=make('span','',scheduled.length);scheduledValue.dataset.ddaScheduledCount='';
  const unscheduledValue=make('span','',unscheduled.length);unscheduledValue.dataset.ddaUnscheduledCount='';
  const totalValue=make('span','ddr-count-total',`(TOTAL: ${scheduled.length+unscheduled.length})`);
  countsValue.append(scheduledValue,doc.createTextNode(' / '),unscheduledValue,doc.createTextNode(' '),totalValue);
  counts.append(make('span','','DDAs agendados / não agendados'),countsValue);
  addSummaryIcon(counts,'layers');

  if(!printAll)summary.append(nominal);
  if(balanceMetric)summary.append(balanceMetric.element);
  // The PDF measures the grid before omitting screen-only content.
  if(printAll){
   summary.append(counts,nominal);
  }else{
   const scheduledMetric=makeSummaryMetric('barcode','Boletos com pagamento agendado',money(totalDdaAmount(scheduled)),{
    hint:'Soma dos valores nominais dos boletos com agendamento confirmado, conforme os filtros.',fitValue:true,
   });
   scheduledMetric.dataset.ddaScheduledTotal='';
   scheduledMetric.dataset.reportScreenOnly='';
   const unscheduledMetric=makeSummaryMetric('unscheduled','Boletos não agendados',money(totalDdaAmount(unscheduled)),{
    hint:'Soma dos valores nominais dos boletos sem agendamento confirmado, conforme os filtros. Inclui agendamentos em processamento ou aguardando aprovação.',fitValue:true,
   });
   unscheduledMetric.dataset.reportScreenOnly='';
   const forecast=makeSummaryMetric('calendar','Saldo insuficiente em','Não disponível',{
    hint:'Primeira data em que os DDAs em aberto acumulados superam o saldo atual. Considera o vencimento ou um agendamento confirmado anterior. Boletos vencidos entram hoje.',
   });
   forecast.dataset.ddaBalanceForecast='';
   forecast.dataset.reportScreenOnly='';
   summary.append(scheduledMetric,unscheduledMetric,counts,forecast);
   updateForecast();
  }
  const weekHint='De hoje até daqui a 7 dias, inclusive, conforme os filtros.';
  const weekAmount=money(result.totalDueWithin7Days);
  const todayLabel=printAll?'Qtd DDA vencendo hoje / valor':'DDA vencendo hoje / valor';
  summary.append(
   makeSummaryMetric('calendar',todayLabel,`${result.today} / ${money(result.totalDueToday)}`,{
    tone:'today',hint:'Vencimento hoje, conforme os filtros.',fitValue:true,
   }),
  );
  if(printAll){
   summary.append(
    makeSummaryMetric('clock','Qtd DDA vencendo em 7d',result.dueWithin7Days,{hint:weekHint}),
    makeSummaryMetric('coins','Valor DDA vencendo em 7d',weekAmount,{hint:weekHint}),
   );
  }else{
   summary.append(makeSummaryMetric('clock','DDA vencendo em 7 dias / valor',`${result.dueWithin7Days} / ${weekAmount}`,{
    tone:'week',hint:weekHint,fitValue:true,
   }));
  }
  summary.append(lastUpdate.element,refreshStatus.element);content.append(summary);
  content.append(make('p','ddr-source','Situação bancária, pagamento confirmado ou recusa registrada pelo usuário. Ordenação pela data de priorização, quando indicada, ou pelo vencimento.'));
  if(result.visibleOutsideStatus)content.append(make('p','ddr-source',`${result.visibleOutsideStatus} DDA(s) em acompanhamento ficam fora dos totais da situação selecionada.`));
  if(result.missingAmounts)content.append(make('p','ddr-warning',`${result.missingAmounts} DDA(s) sem valor nominal válido. Total indisponível.`));
  if(!result.rows.length){content.append(make('p','ddr-empty','Nenhum DDA encontrado para os filtros selecionados.'));return;}
  const table=make('table','ddr-table');table.setAttribute('aria-label','DDAs da empresa');const head=make('thead'),tr=make('tr'),body=make('tbody');
  for(const label of ['ID','VENCIMENTO','FORNECEDOR','BANCO / BOLETO','VALOR NOMINAL','SITUAÇÃO','VINCULAÇÃO','AÇÕES']){const th=make('th','',label);th.scope='col';if(label==='AÇÕES')th.dataset.reportScreenOnly='';tr.append(th);}head.append(tr);table.append(head,body);
  for(const displayed of printAll?result.rows:result.rows.slice((page-1)*50,page*50)){
   const row=displayed.sourceRow??displayed;
   const refused=row.status===DDA_REFUSED_STATUS;
   const scheduleEntry=scheduleFor(displayed);
   const followSchedule=['pending','approval'].includes(scheduleEntry?.status);
   const line=make('tr');line.dataset.ddaId=row.id;
   line.toggleAttribute('data-dda-paid',displayed.status==='Pago');
   line.toggleAttribute('data-dda-prioritized',Boolean(row.priorityDate));
   const pastDue=Boolean(row.due&&row.due<today);
   const dueTone=pastDue?'overdue':ddaDueTone(row.due,currentDate);
   const due=make('td','ddr-due');due.dataset.dueTone=dueTone;
   const dueDate=make('span','ddr-due-date',date(row.due));
   if(row.due)dueDate.append(make('wbr'),make('span','ddr-due-weekday',`(${weekday.format(new Date(`${row.due}T00:00:00Z`))})`));
   due.append(dueDate);
   if(row.due)due.append(make('span','ddr-due-days',`${daysSince(today,row.due)} d`));
   const issuance=make('div','ddr-issuance');
   issuance.append(make('span','ddr-issued-label',row.issued?'Emitido em':'Emissão'));
   if(row.issued){
    const issued=make('time','ddr-issued-value',date(row.issued));
    issued.dateTime=row.issued;
    const issuedCluster=make('div','ddr-issued-cluster');
    issuedCluster.append(issued,make('small','ddr-issued-days',`${daysSince(row.issued,today)} d`));
    issuance.append(issuedCluster);
   }else issuance.append(make('span','ddr-issued-missing','Não informada'));
   due.append(issuance);
   const supplier=make('td','ddr-supplier'),status=make('td','ddr-status');status.dataset.status=displayed.status;
   const supplierCluster=make('div','ddr-supplier-cluster');
   supplierCluster.append(make('span','ddr-supplier-name',row.supplier));
   const history=make('div','ddr-supplier-count');history.dataset.ddaSupplierCount='';
   if(row.supplierDdaCount!=null){
    history.append(make('strong','',`${row.supplierDdaCount} ${row.supplierDdaCount===1?'DDA registrado':'DDA registrados'}`));
    history.title='Total histórico do mesmo CNPJ na lista DDAS SICOOB, incluindo todos os status e datas, antes dos filtros.';
   }else{
    history.dataset.countState='unknown';history.append(make('span','','CNPJ indisponível'));
    history.title='Contagem indisponível: o registro não possui um CNPJ utilizável. O nome do fornecedor não é usado para adivinhar vínculos.';
   }
   supplierCluster.append(history);supplier.append(supplierCluster);
   const overdue=displayed.status==='Vencido'||(displayed.status==='Em aberto'&&pastDue);
   const scheduled=isScheduled(displayed,scheduleEntry);
   const pendingSchedule=scheduleEntry?.status==='approval'?'Aguardando assinatura':scheduleEntry?.status==='pending'?'Aguardando confirmação':'';
   const itemId=Number(row.id);
   const canOpenCancellation=!printAll&&!refused&&scheduled&&!pendingSchedule;
   const openUnscheduled=displayed.schedule.state==='unscheduled'&&['Em aberto','Agendado','Vencido'].includes(displayed.status);
   const cluster=make(canOpenCancellation?'button':'div','ddr-status-cluster');
   cluster.dataset.statusTone=refused?'refused':displayed.status==='Pago'?'paid':scheduled?'scheduled':overdue?'overdue':openUnscheduled||displayed.status==='Em aberto'?'open':'neutral';
   cluster.append(make('strong','',pendingSchedule||(refused?DDA_REFUSED_STATUS:displayed.paidBySchedule?'PAGO POR AGENDAMENTO':scheduled?'AGENDADO':openUnscheduled?'Em aberto':displayed.status)));cluster.title=refused?'Recusado pelo usuário':row.paidManually?'Pagamento confirmado pelo usuário':displayed.paidBySchedule?'Pagamento por agendamento':'Situação na última consulta bancária: '+displayed.status;
   if(canOpenCancellation){
    const pending=scheduleEntry?.status==='cancel_pending';
    cluster.type='button';cluster.dataset.ddaCancelSchedule=row.id;
    cluster.title=pending?'Consultar o cancelamento do agendamento':'Cancelar agendamento do boleto';
    cluster.setAttribute('aria-label',cluster.title+' DDA '+row.id);
    cluster.addEventListener('click',()=>{
     if(destroyed||root.hidden||root.getAttribute('aria-busy')==='true'||nestedViewOpen()||settlementOpening
      ||!cluster.isConnected||!rows?.includes(row))return;
     cancelScheduleDialog.show({
      itemId,key:row.key,receipt:scheduleEntry,
      summary:[row.supplier,money(row.amount),scheduleEntry?.date&&'Pagamento em '+date(scheduleEntry.date)].filter(Boolean).join(' · '),
     },cluster);
    });
   }
   if(row.paidManually&&!refused)cluster.append(make('small','','Confirmado pelo usuário'));
   const statusDate=refused?'':row.paidManually?row.confirmedAt:row.checkedAt;
   if(statusDate){const checked=new Date(statusDate);if(Number.isFinite(checked.getTime()))cluster.append(make('small','',new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(checked)));}
   if(!refused&&(scheduled||displayed.paidBySchedule)){
    cluster.classList.add('ddr-schedule-cluster');
    cluster.dataset.scheduleState=displayed.paidBySchedule?'paid':'scheduled';
    if(scheduleEntry?.status==='cancel_pending')cluster.append(make('small','','Aguardando cancelamento'));
   }
   const pendingSettlement=ddaSettlementPending(row,settledDdaIds);
   const pendingLink=row.requiresSettledLink&&pendingSettlement&&!row.provisionId&&!row.orderId;
   if(pendingSettlement){
    const label=pendingLink?'Vinculação pendente':row.orderId&&!row.provisionId?'Lançamento pendente':'Baixa pendente';
    cluster.append(make('small','ddr-settlement-pending',label));
   }
   status.append(cluster);
   if(row.priorityDate){
    const priority=make('div','ddr-status-cluster ddr-priority-cluster');
    const day=make('time','',date(row.priorityDate));day.dateTime=row.priorityDate;
    priority.append(make('strong','','DATA PRIOR'),day);
    status.append(priority);
   }
   if(!printAll&&row.key&&(row.priorityDate||(!scheduled&&canPrioritizeDda(displayed.status)))&&typeof data.prioritizeDda==='function'){
    const action=row.priorityDate?'Não priorizar':'Priorizar';
    const prioritize=button(action+' DDA '+row.id,row.priorityDate?action:'PRIORIZAR');
    prioritize.className='ddr-prioritize';prioritize.dataset.ddaPrioritize=row.id;
    prioritize.addEventListener('click',()=>askPriority(row,prioritize));
    status.append(prioritize);
   }
   if(!printAll&&schedulingAllowed&&Number.isSafeInteger(itemId)&&itemId>0&&/^[a-f0-9]{64}$/.test(row.key)
    &&!scheduled&&(followSchedule||((!scheduleEntry||scheduleEnded(scheduleEntry))&&displayed.status==='Em aberto'&&row.canSchedule))){
    const schedule=button(followSchedule?'Acompanhar agendamento do DDA '+row.id:'Agendar pagamento do DDA '+row.id,
     followSchedule?'ACOMPANHAR':'AGENDAR');
    schedule.className='ddr-schedule-payment';schedule.dataset.ddaSchedule=row.id;schedule.dataset.reportScreenOnly='';
    if(!followSchedule&&!row.provisionId){
     schedule.disabled=true;
     schedule.title='Vincule um descritivo de provisão para agendar.';
     schedule.setAttribute('aria-label','Agendar pagamento do DDA '+row.id+'. '+schedule.title);
    }
    schedule.addEventListener('click',()=>{
     if(schedule.disabled||destroyed||root.hidden||root.getAttribute('aria-busy')==='true'||nestedViewOpen()||settlementOpening
      ||!schedule.isConnected||!rows?.includes(row))return;
     scheduleDialog.show({itemId,key:row.key,due:row.due,existing:followSchedule?scheduleEntry:null},schedule);
    });
    status.append(schedule);
   }
   const link=make('td','ddr-link');
   const linked=row.provisionId||row.orderId;
   const linkConflict=row.provisionId&&row.orderId;
   const reviewable=canReviewDdaUnlinked(displayed);
   const regularized=isDdaUnlinkedRegularized(displayed);
   const linkState=linked?'linked':regularized?'regularized':'missing';
   const canReview=!printAll&&reviewable&&Number.isSafeInteger(itemId)&&itemId>0&&typeof data.unlinkedReview?.save==='function';
   const linkLabel=linkConflict?`Descritivo ID ${row.provisionId} · Pedido ID ${row.orderId}`
    :row.provisionId?`ID ${row.provisionId}`:row.orderId?`Pedido ID ${row.orderId}`:regularized?'SEM VINCULAÇÃO':'N/A';
   const linkCluster=canReview?button(
    (regularized?'Reverter indicação de sem vinculação do DDA ':'Indicar sem vinculação para o DDA ')+row.id,
    regularized?linkLabel:'Indicar sem vinculação',
   ):make('span','',linkLabel);
   linkCluster.className='ddr-link-cluster';
   linkCluster.dataset.linkState=linkState;
   linkCluster.title=linkConflict?'Confirme qual vínculo deve ficar antes de dar baixa.'
    :row.provisionId?`Descritivo provisão vinculado: ID ${row.provisionId}`
    :row.orderId?`Pedido vinculado: ID ${row.orderId}`:regularized?'Ausência de vinculação regularizada':'Nenhum vínculo registrado';
   if(canReview){
    linkCluster.dataset.ddaUnlinkedReview=row.id;
    linkCluster.dataset.reportScreenOnly='';
    linkCluster.addEventListener('click',()=>askUnlinkedReview(row,linkCluster));
   }else link.append(linkCluster);
   const pencil=button('Vincular DDA '+row.id,'✎');pencil.className='ddr-provision-pencil';pencil.dataset.ddaProvisionPencil=row.id;
   pencil.dataset.linkState=linked?'linked':'missing';
   pencil.disabled=printAll||refused||!data.provisionLink||!Number.isSafeInteger(Number(row.id))||Number(row.id)<=0;
   pencil.addEventListener('click',()=>{if(destroyed||root.hidden||root.getAttribute('aria-busy')==='true')return;void provisionPicker.show(row,pencil);});
   const linkActions=make('div','ddr-link-actions');
   linkActions.dataset.reportScreenOnly='';
   linkActions.append(pencil);
   if(!printAll&&row.provisionId&&typeof data.provisionLink?.removeProvision==='function'&&Number.isSafeInteger(Number(row.id))&&Number(row.id)>0){
    const unlink=button(`Retirar vínculo com a provisão de pagamento ID ${row.provisionId} do DDA ${row.id}`,'');
    unlink.className='ddr-provision-unlink';
    unlink.dataset.ddaProvisionUnlink=row.id;
    unlink.append(provisionDescriptionIcon(doc,'trash'));
    unlink.addEventListener('click',()=>askRemoveProvision(row,unlink));
    linkActions.append(unlink);
   }
   link.append(linkActions);
   if(canReview)link.append(linkCluster);
   if(!printAll&&!linked&&!refused&&Number.isSafeInteger(itemId)&&itemId>0
    &&/^[a-f0-9]{64}$/i.test(row.key)&&typeof onStartProvision==='function'){
    const create=button(`Criar provisão para o DDA ${row.id}`,'Criar provisão');
    create.className='ddr-create-provision';
    create.dataset.ddaReportCreateProvision=row.id;
    create.dataset.reportScreenOnly='';
    create.addEventListener('click',()=>void startProvision(row,create));
    link.append(create);
   }
   if(!refused&&linkState==='missing'&&((!row.paidBySchedule&&displayed.schedule.state==='scheduled')||pendingSettlement)){
    line.classList.add('ddr-scheduled-unlinked');
    link.append(make('span','ddr-link-warning','ATENÇÃO'));
   }
   const bankDocument=make('td','ddr-bank-document'),bankCluster=make('div','ddr-bank-cluster'),documentCluster=make('div','ddr-document-details');
   bankCluster.dataset.ddaBankCluster='';documentCluster.dataset.ddaDocumentCluster='';
   bankCluster.append(make('small','','Banco emissor'),make('strong','',row.bank||'—'));
   documentCluster.append(make('small','','Nº boleto'),make('strong','',row.document||'—'));
   bankCluster.append(documentCluster);bankDocument.append(bankCluster);
   const checkLabel=linkConflict?'Confirme qual vínculo deve ficar antes de dar baixa'
    :row.provisionId?`Iniciar baixa da provisão ${row.provisionId} do DDA ${row.id}`
    :row.orderId?`DDA vinculado diretamente ao pedido ${row.orderId}`:`Vincule um descritivo de pagamento ao DDA ${row.id} para iniciar a baixa`;
   const files=make('td'),actions=make('div','ddr-row-actions'),check=button(checkLabel,'✓');
   check.className='ddr-provision-check';check.dataset.ddaProvisionCheck=row.id;
   check.disabled=printAll||!canStartSettlement(row);
   check.title=linkConflict?checkLabel:settledDdaIds.has(row.id)?'Sem baixa pendente para este boleto':row.provisionId&&!settlementVerified
    ?'A baixa fica disponível após a conferência da provisão no SharePoint.':check.getAttribute('aria-label');
   check.addEventListener('click',()=>askSettlement(row,check));
   actions.append(check);files.append(actions);
   if(!printAll&&!refused&&row.key&&typeof data.rejectDda==='function'){
    const refuse=button('Recusar boleto DDA '+row.id,'×');
    refuse.className='ddr-refuse';refuse.dataset.ddaRefuse=row.id;refuse.title='Recusar boleto';
    refuse.addEventListener('click',()=>askRefusal(row,refuse));actions.append(refuse);
   }
   if(!printAll&&pendingSettlement&&row.provisionId&&!row.orderId&&typeof onStartSettlement==='function'&&typeof data.loadItem==='function'){
    const settle=button(`Dar baixa na provisão ${row.provisionId} do DDA ${row.id}`,'Dar baixa');
    settle.className='ddr-settle-provision';settle.dataset.ddaSettleProvision=row.id;
    settle.disabled=!settlementVerified;
    if(settle.disabled)settle.title='A baixa fica disponível após a conferência da provisão no SharePoint.';
    settle.addEventListener('click',()=>void startSettlement(row,settle));actions.append(settle);
   }
    files.dataset.reportScreenOnly='';
    const id=make('td','ddr-id'),identity=make('div','ddr-row-identity');
    identity.append(make('span','ddr-id-cluster',row.id));id.append(identity);
   if(!printAll){
    const pdf=button('Abrir PDFs do DDA '+row.id,'');pdf.dataset.ddaPdf=row.id;pdf.className='ddr-open-pdf';pdf.title=pdf.getAttribute('aria-label');pdf.disabled=typeof data.listAttachments!=='function'||typeof data.downloadAttachment!=='function'||typeof openMediaCollection!=='function';
    pdf.innerHTML=PDF_ATTACHMENT_ICON;
    pdf.addEventListener('click',()=>void openPdfs(row,pdf));
     identity.append(pdf);
    }
   line.dataset.stripe=String(body.querySelectorAll('[data-dda-id]').length%2);
   const amount=make('td','ddr-money');amount.dataset.dueTone=dueTone;
   amount.append(make('div','ddr-money-cluster',money(row.amount)));
   line.append(id,due,supplier,bankDocument,amount,status,link,files);body.append(line);
   if(!printAll)addDdaReportBarcode({document:doc,row,line,actions,expanded:expandedBarcodes,copyText,isCurrent:()=>!destroyed&&!root.hidden&&root.getAttribute('aria-busy')!=='true'});
  }
  content.append(table);
  if (!printAll) {
   const pager = make('nav', 'ddr-pager');
   pager.setAttribute('aria-label', 'Páginas do relatório');
   const previous = button('Página anterior', '‹ Anterior');
   const next = button('Próxima página', 'Próxima ›');
   previous.disabled = page === 1;
   next.disabled = page === pages;
   next.dataset.pageNext = '';
   function changePage(targetPage) {
    page = targetPage;
    render();
    content.scrollTop = 0;
   }
   previous.addEventListener('click', () => { if (!previous.disabled) changePage(page - 1); });
   next.addEventListener('click', () => { if (!next.disabled) changePage(page + 1); });
   pager.append(previous, make('span', '', `Página ${page} de ${pages} • ${result.rows.length} DDA(s)`), next);
   content.append(pager);
  }
 }
 async function openPdfs(row,trigger){
  if(root.hidden||destroyed||!rows||pdfRequest||root.getAttribute('aria-busy')==='true')return;
  const request=pdfRequest={},signal=controller.signal;
  trigger.disabled=true;showNotice();
  const currentView=()=>pdfRequest===request&&!signal.aborted&&trigger.isConnected;
  const finish=()=>{if(pdfRequest===request){pdfRequest=null;resumeDeferredRefresh();}};
  let previewStarted=false;
  try{
   const attachments=await data.listAttachments(row.id,{signal});if(!currentView())return;
   if(!Array.isArray(attachments))throw new Error('INVALID_ATTACHMENTS');
   const files=attachments.filter(item=>typeof item?.fileName==='string'&&/\.pdf$/i.test(item.fileName));
   if(!files.length){showNotice('Este DDA ainda não possui PDF anexado.');return;}
   trigger.disabled=false;
   await openMediaCollection(files.map(({fileName})=>({fileName,source:options=>{
    signal.throwIfAborted();return data.downloadAttachment(row.id,fileName,{...options,signal:options?.signal??signal});
   }})),{layout:'dda-report-pdf',signal,onClose:finish,resolveReturnFocus:()=>trigger.isConnected?trigger:panel});
   previewStarted=true;
  }catch{if(currentView())showNotice('Não foi possível abrir os PDFs. Tente novamente.');}
  finally{if(trigger.isConnected&&!signal.aborted)trigger.disabled=false;if(!previewStarted)finish();}
 }
 async function load(initialSnapshot,position,initialSettledDdaIds){
  if(root.hidden||destroyed)return;
  closeSettlementDialog();closeDecisionDialog();scheduleDialog?.close();cancelScheduleDialog.close();provisionPicker.close();pdfRequest=null;controller?.abort();cancelSettlement();
  const current=++revision,active=controller=new AbortController(),filters=filterRevision;
  const isCurrent=()=>!active.signal.aborted&&current===revision&&!root.hidden&&!destroyed;
  schedulingAllowed=false;scheduleEntries.clear();
  rows=null;settledDdaIds=new Set();settlementVerified=false;printAll=false;
  root.setAttribute('aria-busy','true');refresh.disabled=true;showNotice();
  const loading=make('p','','Carregando DDAs do SharePoint…');
  loading.setAttribute('role','status');
  summary.replaceChildren(lastUpdate.element,refreshStatus.element);
  content.replaceChildren(summary,loading);
  try{
   const snapshot=initialSnapshot??await data.loadSnapshot({refresh:true,signal:active.signal});
   if(!isCurrent())return;
   const nextRows=normalizeDdaReportRows(snapshot);
   let verified=initialSettledDdaIds;
   // A supplied settlement snapshot can be limited to bank-paid DDAs.
   if(!verified||nextRows.some(row=>row.provisionId&&row.status!=='Pago')){
    if(nextRows.some(row=>row.provisionId||(row.requiresSettledLink&&row.orderId&&row.status==='Pago'))){
     loading.textContent='Conferindo baixas e lançamentos no SharePoint…';
    }
    verified=await readSettledDdaIds(nextRows,data.provisionLink,active.signal,{includeUnpaid:true});
   }
   if(!isCurrent())return;
   settledDdaIds=new Set(verified??initialSettledDdaIds);
   settlementVerified=Boolean(verified);
   rows=nextRows;
   for(const row of rows)lastUpdate.fallback(confirmedFinancialTimestamp(row.checkedAt));
   populate();render();onRowsChange(rows);
   if(position&&filters===filterRevision)restoreReportPosition(position);
   refreshStatus.finishRead(true);
   if(scheduleDialog)void loadSchedules(active.signal,isCurrent);
  }catch{
   if(!isCurrent())return;
   rows=null;
   const error=make('p','','Não foi possível carregar os DDAs. Tente atualizar.');
   error.setAttribute('role','alert');
   content.replaceChildren(summary,error);
   refreshStatus.finishRead(false);
  }
  finally{if(current===revision){root.setAttribute('aria-busy','false');syncRefreshButton();}}
 }
 function close(){if(root.hidden)return;lastUpdate.close();balanceMetric?.clear();expandedBarcodes.clear();reloadPending=false;pdfRequest=null;provisionRequest?.abort();provisionRequest=null;content.inert=false;closeSettlementDialog();closeDecisionDialog();scheduleDialog?.close();cancelScheduleDialog.close();schedulingAllowed=false;scheduleEntries.clear();provisionPicker.close();controller?.abort();cancelSettlement();revision++;rows=null;printAll=false;content.replaceChildren();showNotice();root.hidden=true;doc.body.style.overflow=oldOverflow;if(app)app.inert=oldInert;const target=returnFocus?.isConnected?returnFocus:doc.querySelector('[data-action="open-dda-report"]')||app;target?.focus?.();returnFocus=null;onClose();}
 const filter=()=>{filterRevision++;printAll=false;page=1;if(rows){render();content.scrollTop=0;}showNotice();};
 for(const control of [controls.status,controls.bank,controls.linkage])control.addEventListener('change',filter);
 controls.search.addEventListener('input',filter);refresh.addEventListener('click',()=>void manualRefresh());
 const unsubscribeBank=syncMonitor?.subscribe(state=>{
  if(destroyed)return;
  const active=Boolean(state.sourceRunning??state.running),finished=sourceRunning&&!active;
  sourceRunning=active;bankRunning=Boolean(state.running);
  lastUpdate.update(state.lastSuccessfulAt);
  noteSuccessfulUpdate(state.lastSuccessfulAt);
  if(state.latestAttempt)refreshStatus.setLatestAttempt(state.latestAttempt);
  refreshStatus.observe(state);
  if(finished)reloadFromBank();
  syncRefreshButton();
 });
 root.addEventListener('click',event=>{if(event.target===root)close();});
 root.addEventListener('keydown',event=>{if(root.hidden)return;if(event.key==='Escape'){event.preventDefault();close();return;}if(event.key!=='Tab')return;const nodes=[...panel.querySelectorAll('button,input,select,[tabindex="0"]')].filter(node=>!node.disabled&&!node.closest('[hidden]')),first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&(doc.activeElement===first||doc.activeElement===panel)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&(doc.activeElement===last||doc.activeElement===panel)){event.preventDefault();first?.focus();}});
 return Object.freeze({element:root,async open({automatic=false,initialSnapshot,initialSettledDdaIds,onShown}={}){
  if(destroyed)throw new Error('Relatório encerrado.');
  if(!root.hidden)return;
  returnFocus=doc.activeElement;app=doc.getElementById('app');oldInert=app?.inert||false;oldOverflow=doc.body.style.overflow;
  doc.body.style.overflow='hidden';
  if(app)app.inert=true;
  const initialStatus=automatic?'Não pagos':'Em aberto';
  controls.status.replaceChildren(option(initialStatus,initialStatus));
  controls.bank.replaceChildren(option('Todas',''));controls.linkage.value='';controls.search.value='';page=1;
  root.hidden=false;
  if(!initialSnapshot)lastUpdate.open();
  onShown?.();
  landscape.update();panel.focus();void balanceMetric?.refresh();
  await load(initialSnapshot,undefined,initialSettledDdaIds);
  if(initialSnapshot&&!root.hidden)lastUpdate.open();
 },close,
  async preparePrint(){if(root.hidden||destroyed||!rows||provisionRequest||decisionDialog||scheduleDialog?.isOpen||cancelScheduleDialog.isOpen||root.getAttribute('aria-busy')==='true')throw new Error('Não foi possível imprimir: aguarde a consulta completa dos DDAs.');const current=revision,filters=filterRevision,position=[content.scrollTop,content.scrollLeft],oldPage=page;printAll=true;render();return()=>{if(root.hidden||destroyed||current!==revision||filters!==filterRevision)return;printAll=false;page=oldPage;rowsRenderPending=false;render();[content.scrollTop,content.scrollLeft]=position;};},
  destroy(){if(destroyed)return;close();destroyed=true;unsubscribeBank?.();landscape.destroy();root.remove();}});
}
