import Decimal from 'decimal.js';
import { includesSearchText, normalizeSearchText } from '../../../../portal/core/search-text.js';
import {REGISTRATION_GALLERY_MODELS,registrationRawField,registrationDateKey,registrationNumber} from './registration-gallery-data.js';
import {ddaTodayKey} from '../ui/dda-card.js';
import {ddaPaidManually} from './dda-payment-confirmation.js';
import {resolveDdaPaymentLine} from './dda-payment-line.js';
import {DDA_ORDER_FIELD,DDA_PROVISION_FIELD,DDA_PRIORITY_FIELD,DDA_REFUSED_FIELD,DDA_REFUSED_STATUS,DDA_UNLINKED_REVIEW_FIELD,ddaBankSchedule,ddaLinkId,isDdaOpenStatus,normalizeDdaStatus} from './dda-bank-status.js';
const Money=Decimal.clone({precision:40});
export {ddaSearchKey} from './dda-bank-status.js';
const text=value=>typeof value==='string'||typeof value==='number'?String(value).trim():'';
const auditTime=value=>/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value):NaN;
// Apply the rule to new SharePoint entries starting at 16:00 Brasília on 26/11/2026.
const DDA_SETTLED_LINK_START=Date.parse('2026-11-26T19:00:00Z');

function ddaWasScheduledAt(row,confirmedAt){
 const observedAt=auditTime(row.scheduledAt);
 return Number.isFinite(observedAt)&&observedAt<=auditTime(confirmedAt);
}

export function ddaSettlementPending(row,settledDdaIds){
 if(row.status!=='Pago')return false;
 if(row.requiresSettledLink){
  if(row.orderId)return Boolean(row.provisionId)||!settledDdaIds?.has(row.id);
  return !row.provisionId||!settledDdaIds?.has(row.id);
 }
 return Boolean(settledDdaIds
  &&(row.provisionId||(!row.orderId&&row.paidBySchedule))&&!settledDdaIds.has(row.id));
}

export async function readSettledDdaIds(rows,provisionLink,signal,{includeUnpaid=false,verifyDueInstallment=false}={}){
 const candidates=rows.filter(row=>row.status!==DDA_REFUSED_STATUS&&
  (row.provisionId?(includeUnpaid||row.status==='Pago'):row.requiresSettledLink&&row.orderId&&row.status==='Pago'));
 if(!candidates.length)return new Set();
 if(typeof provisionLink?.loadSettledDdaIds!=='function')return null;
 try{
  const settled=await provisionLink.loadSettledDdaIds(candidates,{signal,verifyDueInstallment});
  if(settled instanceof Set)return new Set(candidates.map(row=>row.id).filter(id=>settled.has(id)));
 }catch{/* Keep paid DDAs pending when SharePoint cannot verify settlement. */}
 return null;
}

function supplierCnpj(value){
 const key=text(value).toUpperCase().replace(/[\s./-]/g,'');
 // An opaque identity key, not a tax-document validation or name-based guess.
 return /^[A-Z0-9]{14}$/.test(key)&&!/^([A-Z0-9])\1+$/.test(key)?key:null;
}
export function normalizeDdaReportRows(snapshot){
 if(!Array.isArray(snapshot?.rows)||snapshot.hasMore===true||snapshot.complete===false)throw new TypeError('Consulta DDA incompleta.');
 const ids=new Set();
 const normalized=snapshot.rows.map(row=>{
  const id=text(row?.id);if(!/^\d+$/.test(id)||!row?.fields||typeof row.fields!=='object'||Array.isArray(row.fields)||ids.has(Number(id)))throw new TypeError('Registro DDA inválido.');ids.add(Number(id));
  const value=name=>registrationRawField(row.fields,name,REGISTRATION_GALLERY_MODELS.dda),number=registrationNumber(value('VALOR'));
  const amount=number!=null&&number>=0&&number<=Number.MAX_SAFE_INTEGER/100?new Money(number).toDecimalPlaces(2).toFixed(2):null;
  const paymentLine=resolveDdaPaymentLine(value('LINHA_DIGITAVEL'),value('CODIGO_BARRAS'));
  const schedule=Object.freeze(ddaBankSchedule(value));
  const scheduleLifecycle=text(value('DDA_CICLO_AGENDAMENTO'));
  const checkedAt=text(value('ULTIMA_CONSULTA')),statusCheckedAt=text(value('STATUS_CONSULTADO_EM'));
  const activeSchedule=(scheduleLifecycle==='AGENDADO'||normalizeDdaStatus(value('STATUS_DDA'))==='Agendado')
   &&auditTime(checkedAt)<=auditTime(statusCheckedAt);
  const scheduledAt=activeSchedule?statusCheckedAt:'';
  const paidManually=ddaPaidManually(value('PGTO_CONFIRMADO')),confirmedAt=text(value('PGTO_CONFIRMADO_EM'));
  const audited=paidManually&&text(value('PGTO_CONFIRMADO_POR'))&&Number.isFinite(auditTime(confirmedAt));
  const paidBySchedule=scheduleLifecycle==='PAGO_AGENDADO'||Boolean(audited&&ddaWasScheduledAt({scheduledAt},confirmedAt));
  const status=normalizeDdaStatus(value('SITUACAO'));
  const bankStatus=text(value('STATUS_DDA'));
  const canSchedule=status==='Em aberto'&&(!bankStatus||normalizeDdaStatus(bankStatus)==='Em aberto')
   &&!['AGENDADO','PAGO_AGENDADO'].includes(scheduleLifecycle)&&/^\d{44}$/.test(text(value('CODIGO_BARRAS')))
   &&!['BLOQUEADO',DDA_REFUSED_FIELD,'PGTO_CONFIRMADO'].some(field=>/^(sim|s|1|true)$/i.test(String(value(field)??'').trim()));
  const priorityDate=registrationDateKey(value(DDA_PRIORITY_FIELD));
  const created=value('Created')??value('Criado')??row.createdDateTime;
  const requiresSettledLink=auditTime(created)>=DDA_SETTLED_LINK_START;
  // Preserve legacy text for the write precondition even when it is not a usable link ID.
  const linkSnapshot=Object.freeze({
   provisionId:text(value(DDA_PROVISION_FIELD)),orderId:text(value(DDA_ORDER_FIELD)),
  });
  return {id,paymentLine,key:text(value('CHAVE_DDA')),canSchedule,paidManually,confirmedAt,paidBySchedule,scheduledAt,supplier:text(value('FORNECEDOR'))||'Fornecedor não informado',supplierCnpj:supplierCnpj(value('CNPJ_FORNECEDOR')),due:registrationDateKey(value('VENCIMENTO')),priorityDate,issued:registrationDateKey(value('EMISSAO')),amount,status:paidBySchedule&&status!==DDA_REFUSED_STATUS?'Pago':status,schedule,document:text(value('DOCUMENTO')),bank:text(value('BANCO')),payer:text(value('PAGADOR')),checkedAt,bankStatusCheckedAt:statusCheckedAt,provisionId:ddaLinkId(linkSnapshot.provisionId),orderId:ddaLinkId(linkSnapshot.orderId),linkSnapshot,linkReviewed:value(DDA_UNLINKED_REVIEW_FIELD)===true,requiresSettledLink};
 });
 const counts=new Map();
 for(const row of normalized)if(row.supplierCnpj)counts.set(row.supplierCnpj,(counts.get(row.supplierCnpj)||0)+1);
 return Object.freeze(normalized.map(row=>Object.freeze({...row,supplierDdaCount:row.supplierCnpj?counts.get(row.supplierCnpj):null})));
}
export function canReviewDdaUnlinked(row){
 return !row.provisionId&&!row.orderId&&!row.paidManually&&isDdaOpenStatus(row.status);
}
export function isDdaUnlinkedRegularized(row){
 return row.linkReviewed&&(!row.requiresSettledLink||canReviewDdaUnlinked(row));
}
export function hasDdaMenuAlert(rows,now=new Date()){
 const today=ddaTodayKey(now);
 return rows.some(row=>{
  const unlinked=!row.provisionId&&!row.orderId;
  if(row.requiresSettledLink&&row.status==='Pago'&&unlinked)return true;
  return row.due&&!row.paidManually&&isDdaOpenStatus(row.status)&&
   (row.due<=today||(unlinked&&(!row.linkReviewed||row.requiresSettledLink)));
 });
}
export function totalDdaAmount(rows){
 return rows.some(row=>row.amount==null)?null:rows.reduce((sum,row)=>sum.plus(row.amount),new Money(0)).toFixed(2);
}
export function forecastDdaBalance(balanceCents,payments){
 if(!Number.isSafeInteger(balanceCents)||payments.some(p=>!/^\d{4}-\d{2}-\d{2}$/.test(p.date||'')||p.amount==null))return undefined;
 let remaining=new Money(balanceCents);
 for(const payment of [...payments].sort((a,b)=>a.date.localeCompare(b.date))){
  remaining=remaining.minus(new Money(payment.amount).times(100));
  if(remaining.isNegative())return payment.date;
 }
 return null;
}
export function buildDdaReport(rows,{status='Em aberto',bank='',linkage='',search='',settledDdaIds}={},now=new Date()){
 const query=normalizeSearchText(search),today=ddaTodayKey(now);
 const seventhDay=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
 const openFilter=status==='Em aberto'||status==='Não pagos';
 const matchesStatus=row=>row.status===DDA_REFUSED_STATUS
  ? status===DDA_REFUSED_STATUS
  : !status||(openFilter?isDdaOpenStatus(row.status):row.status===status);
 const awaitingClosure=row=>openFilter&&row.status!==DDA_REFUSED_STATUS&&
  (ddaSettlementPending(row,settledDdaIds)||(status==='Em aberto'&&row.requiresSettledLink&&row.status!=='Pago'));
 const matchesLinkage=row=>{
  if(!linkage)return true;
  if(linkage==='linked')return Boolean(row.provisionId);
  if(row.provisionId||row.orderId)return false;
  return linkage===(isDdaUnlinkedRegularized(row)?'regularized':'pending');
 };
 const sortingDate=row=>row.priorityDate||row.due||'9999';
 const filtered=rows.filter(row=>(matchesStatus(row)||awaitingClosure(row))&&(!bank||row.bank===bank)&&matchesLinkage(row)
  &&(!query||includesSearchText(normalizeSearchText([row.id,row.supplier,row.document,row.bank].join(' ')),query)))
  .sort((a,b)=>sortingDate(a).localeCompare(sortingDate(b))||Number(a.id)-Number(b.id));
 const inStatus=filtered.filter(matchesStatus);
 const missingAmounts=inStatus.filter(row=>row.amount==null).length;
 const dueToday=inStatus.filter(row=>row.due===today);
 const dueWithin7Days=inStatus.filter(row=>row.due&&row.due>=today&&row.due<=seventhDay);
 return {rows:filtered,nominalRows:inStatus,total:totalDdaAmount(inStatus),missingAmounts,visibleOutsideStatus:filtered.length-inStatus.length,
  overdue:inStatus.filter(row=>row.due&&row.due<today).length,today:dueToday.length,
  dueWithin1Day:inStatus.filter(row=>row.due>=today&&row.due<=new Date(Date.parse(today+'T12:00:00Z')+86400000).toISOString().slice(0,10)).length,
  dueWithin4Days:inStatus.filter(row=>row.due>=today&&row.due<=new Date(Date.parse(today+'T12:00:00Z')+4*86400000).toISOString().slice(0,10)).length,
  dueWithin7Days:dueWithin7Days.length,totalDueWithin7Days:totalDdaAmount(dueWithin7Days),totalDueToday:totalDdaAmount(dueToday),
  statuses:[...new Set(['Em aberto','Não pagos',DDA_REFUSED_STATUS,...rows.map(row=>row.status)])].sort((a,b)=>a.localeCompare(b,'pt-BR')),
  banks:[...new Set(rows.map(row=>row.bank).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'))};
}
