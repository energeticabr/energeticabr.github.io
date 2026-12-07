import {buildRhidMonthlyReport,isRhidReportMonth,isRhidReportDateRange,rhidMonthDateBounds} from '../chat/rhid-monthly-model.js';
import {bindSearchableFilterSelects} from './searchable-filter-selects.js';
import {addReportCloseControl} from './report-close-control.js';

const MONTHS=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
export function createRhidMonthlyReportView({document:doc=globalThis.document,data,now=()=>new Date(),fixedMonth='',onClose=()=>{},onReport=async()=>{}}={}){
 if(!doc?.body||typeof data?.loadSuppliers!=='function'||typeof data?.loadMonth!=='function')throw new TypeError('O relatório mensal requer uma sessão RHID e SharePoint.');
 const make=(tag,cls='',text)=>{const node=doc.createElement(tag);node.className=cls;if(text!==undefined)node.textContent=text;return node;};
 const button=(cls,text)=>Object.assign(make('button',cls,text),{type:'button'});
 const root=make('div','rhid-monthly-overlay');root.hidden=true;
 const panel=make('section','rhid-monthly-dialog');panel.tabIndex=-1;panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Relatório mensal de presenças RHID');
 const header=make('header','rhid-monthly-header'),closeButton=button('rhid-monthly-close','×');closeButton.setAttribute('aria-label','Fechar relatório mensal');
 header.append(make('h2','','Relatório mensal de presenças RHID'),closeButton);
 const form=make('form','rhid-monthly-form'),supplierLabel=make('label','rhid-monthly-supplier'),supplier=make('select');supplier.name='supplier';supplier.required=true;supplier.multiple=true;supplier.setAttribute('aria-label','Fornecedor');
 supplierLabel.append(make('span','','Funcionários / fornecedores'),supplier,make('small','rhid-monthly-selection-help','Marque um ou vários. Será gerada uma página por funcionário.'));
 const period=make('div','rhid-monthly-period'),monthLabel=make('label'),month=make('select');month.name='month';month.required=true;month.setAttribute('aria-label','Mês de referência');
 MONTHS.forEach((name,index)=>month.append(Object.assign(make('option','',name),{value:String(index+1).padStart(2,'0')})));monthLabel.append(make('span','','Mês de referência'),month);
 const yearLabel=make('label'),year=make('input');year.type='number';year.name='year';year.min='1000';year.max='9999';year.step='1';year.required=true;year.inputMode='numeric';year.setAttribute('aria-label','Ano de referência');yearLabel.append(make('span','','Ano'),year);period.append(monthLabel,yearLabel);
 const datePeriod=make('div','rhid-monthly-date-period'),startLabel=make('label'),startDate=make('input'),endLabel=make('label'),endDate=make('input');
 startDate.type=endDate.type='date';startDate.name='startDate';endDate.name='endDate';startDate.required=endDate.required=true;
 startDate.setAttribute('aria-label','Início do período base');endDate.setAttribute('aria-label','Fim do período base');
 startLabel.append(make('span','','Início do período'),startDate);endLabel.append(make('span','','Fim do período'),endDate);datePeriod.append(startLabel,endLabel);
 const actions=make('div','rhid-monthly-actions'),cancel=button('rhid-monthly-cancel','Cancelar'),submit=button('rhid-monthly-generate','Gerar relatório');submit.type='submit';actions.append(cancel,submit);
 const retry=button('rhid-monthly-refresh','Atualizar fornecedores'),notice=make('p','rhid-monthly-notice');notice.setAttribute('role','status');notice.hidden=true;
 const result=make('div','rhid-monthly-result');result.dataset.monthlyResult='true';result.hidden=true;
 form.append(supplierLabel,period,datePeriod,retry,actions);panel.append(header,form,notice,result);root.append(panel);doc.body.append(root);
 addReportCloseControl({root, toolbar:header, onClose:close, button:closeButton, inline:true});
 let destroyed=false,revision=0,controller=null,picker=null,options=[],busy=false,returnFocus=null,app=null,oldInert=false,oldOverflow='';
 function suspend(){if(destroyed||root.hidden)return;picker?.close();root.style.visibility='hidden';root.inert=true;if(app)app.inert=oldInert;}
 function resume(){if(destroyed||root.hidden)return;root.style.visibility='';root.inert=false;if(app)app.inert=true;}
 function status(text,error=false){notice.textContent=text;notice.hidden=!text;notice.setAttribute('role',error?'alert':'status');}
 function setBusy(value){busy=value;for(const control of [supplier,month,year,startDate,endDate,retry,submit])control.disabled=value||Boolean(fixedMonth&&[month,year,startDate,endDate].includes(control));picker?.sync();submit.disabled=value||!options.length;panel.setAttribute('aria-busy',String(value));}
 function resetDates(){
  const selectedMonth=`${year.value}-${month.value}`;
  const bounds=isRhidReportMonth(selectedMonth)?rhidMonthDateBounds(selectedMonth):{startDate:'',endDate:''};
  for(const input of [startDate,endDate]){input.min=bounds.startDate;input.max=bounds.endDate;}
  startDate.value=bounds.startDate;endDate.value=bounds.endDate;
 }
 function clearResult(){result.hidden=true;result.replaceChildren();}
 function begin(){controller?.abort();controller=new AbortController();const current=++revision;return {signal:controller.signal,current};}
 const currentRequest=request=>!destroyed&&!root.hidden&&!request.signal.aborted&&request.current===revision;
 function populate(rows){
  if(!Array.isArray(rows)||rows.some(row=>!row?.id||!row.name))throw new TypeError('Lista de fornecedores incompleta.');
  options=rows;supplier.replaceChildren(Object.assign(make('option','','Selecione o fornecedor'),{value:''}));
  for(const row of rows)supplier.append(Object.assign(make('option','',row.name),{value:String(row.id)}));picker?.destroy();picker=bindSearchableFilterSelects(supplierLabel,{report:true,selectionActions:{selectAllLabel:'Selecionar todos os fornecedores',confirmLabel:'Confirmar fornecedores'}});picker.sync();
 }
 async function loadSuppliers(){
  const request=begin();clearResult();options=[];setBusy(true);status('Carregando fornecedores ativos e empreiteiros…');
  try{const rows=await data.loadSuppliers({signal:request.signal});if(!currentRequest(request))return;populate(rows);status(rows.length?'':'Nenhum fornecedor com EMPREITEIRO = SIM e STATUS = ATIVO.');}
  catch(error){if(currentRequest(request)){populate([]);status(error?.message||'Não foi possível carregar os fornecedores. Tente atualizar.',true);}}
  finally{if(currentRequest(request))setBusy(false);}
 }
 async function generate(event){
  event.preventDefault();if(busy||root.hidden)return;
  const selectedIds=new Set([...supplier.selectedOptions].map(option=>option.value).filter(Boolean));
  const selected=options.filter(row=>selectedIds.has(String(row.id))),selectedMonth=`${year.value}-${month.value}`;
  if(!selected.length||!isRhidReportMonth(selectedMonth)){status('Selecione pelo menos um fornecedor, mês e ano válidos.',true);return;}
  const bounds=fixedMonth?rhidMonthDateBounds(fixedMonth):null;
  if(fixedMonth&&(selectedMonth!==fixedMonth||startDate.value!==bounds.startDate||endDate.value!==bounds.endDate)){status('A geração para assinatura exige a competência e o mês completos.',true);return;}
  if(!isRhidReportDateRange(selectedMonth,startDate.value,endDate.value)){status('Selecione datas válidas, dentro do mês de referência e em ordem para o período.',true);return;}
  const request=begin();clearResult();setBusy(true);status('Consultando presenças do mês…');
  try{
   const eligible=await data.loadSuppliers({signal:request.signal});if(!currentRequest(request))return;
   const confirmed=selected.map(row=>eligible.find(candidate=>String(candidate.id)===String(row.id)&&candidate.name===row.name));
   if(confirmed.some(row=>!row)){populate(eligible);throw new Error('Um dos fornecedores não está mais ativo e empreiteiro. Confira a seleção antes de gerar.');}
   const snapshot=await data.loadMonth(selectedMonth,{signal:request.signal});if(!currentRequest(request))return;
   const reports=confirmed.map(row=>buildRhidMonthlyReport({month:selectedMonth,supplier:row,snapshot,startDate:startDate.value,endDate:endDate.value}));
   clearResult();
   picker?.close();status(`Preparando PDF de ${reports.length} funcionário(s)…`);
   await onReport(reports.length===1?reports[0]:reports,{signal:request.signal,resolveReturnFocus:()=>!destroyed&&!root.hidden?closeButton:null});if(!currentRequest(request))return;
   status('');
  }catch(error){if(currentRequest(request))status(error?.message||'Não foi possível gerar o relatório mensal. Tente novamente.',true);}
  finally{if(currentRequest(request))setBusy(false);}
 }
 function close(){
  if(root.hidden)return;controller?.abort();revision++;picker?.close();clearResult();status('');root.hidden=true;root.style.visibility='';root.inert=false;doc.body.style.overflow=oldOverflow;if(app)app.inert=oldInert;onClose();
  const target=returnFocus?.isConnected?returnFocus:app?.querySelector('[data-action="open-rhid-monthly-report"]');target?.focus?.({preventScroll:true});returnFocus=null;
 }
 retry.addEventListener('click',()=>void loadSuppliers());cancel.addEventListener('click',close);form.addEventListener('submit',generate);
 form.addEventListener('change',event=>{if(!busy){if(event.target===month||event.target===year)resetDates();clearResult();status('');}});
 root.addEventListener('click',event=>{if(event.target===root)close();});
 root.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();if(root.querySelector('.sfs-popup:not([hidden])')){picker.close();return;}close();return;}
  if(event.key!=='Tab')return;
  const nodes=[...panel.querySelectorAll('button,input,select,[tabindex="0"]')].filter(n=>!n.disabled&&!n.closest('[hidden]')&&n.tabIndex>=0);
  const first=nodes[0],last=nodes.at(-1);
  if(event.shiftKey&&(doc.activeElement===first||doc.activeElement===panel)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&(doc.activeElement===last||doc.activeElement===panel)){event.preventDefault();first?.focus();}
 });
 return Object.freeze({element:root,async open({month:initialMonth}={}){
  if(destroyed)throw new Error('Relatório encerrado.');if(!root.hidden)return;
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(now()),reference=isRhidReportMonth(fixedMonth)?fixedMonth:isRhidReportMonth(initialMonth)?initialMonth:local;
  month.value=reference.slice(5);year.value=reference.slice(0,4);resetDates();returnFocus=doc.activeElement;app=doc.getElementById('app');oldInert=Boolean(app?.inert);oldOverflow=doc.body.style.overflow;
  doc.body.style.overflow='hidden';if(app)app.inert=true;root.hidden=false;panel.focus();await loadSuppliers();
 },close,suspend,resume,destroy(){if(destroyed)return;close();destroyed=true;controller?.abort();picker?.destroy();root.remove();}});
}
