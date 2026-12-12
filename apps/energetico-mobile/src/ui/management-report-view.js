import { bindReportLandscape } from './report-landscape.js';
import { addReportCloseControl } from './report-close-control.js';
import {
  buildSpendingReport9, buildManagementProductDetail,
  buildManagementRankingBreakdown, buildManagementRankingLaunchMonths, buildManagementExpenseTypeDashboard,
  buildManagementRankingDashboard, buildManagementProductPurchaseAnalytics, buildManagementBranchDashboard,
} from '../chat/spending-reports-model.js';
import {
  createManagementProductDetailView, formatDetailDate, formatDetailQuantity, formatDetailUnit,
} from './management-product-detail-view.js';
import { formatReportMoney } from '../chat/contractor-report-model.js';
import { bindSearchableFilterSelects } from './searchable-filter-selects.js';
import { createManagementExpenseTypeDashboardView } from './management-expense-type-dashboard-view.js';

const LOGO = new URL('../../../../assets/logo-energetica-oficial.png', import.meta.url).href;
const FIELDS = [['year','Ano'],['month','Mês'],['branch','FILIAL'],['stage','ETAPA'],['product','PRODUTO'],['supplier','FORNECEDOR'],['disbursement','DESEMBOLSO']];
const MONTHS = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const money = value => Number.isFinite(value) ? formatReportMoney(value) : 'INCOMPLETO';
const number = value => Number.isFinite(value) ? new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(value) : 'INCOMPLETO';
const percent = value => `${number(value)}${Number.isFinite(value) ? '%' : ''}`;
const changePercent = value => {
  if(value===null)return '(INCOMPLETO)';
  const magnitude=Number.isFinite(value)?new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(Math.abs(value)):'∞';
  return `(${value>0?'+ ':value<0?'- ':''}${magnitude}%)`;
};

export function createManagementReportView({document:doc=globalThis.document,data,now=()=>new Date()}={}) {
  if (!doc?.body || typeof data?.loadSnapshot !== 'function') throw new TypeError('O resumo gerencial requer documento e sessão SharePoint.');
  const win=doc.defaultView;
  const make=(tag,className='',text)=>{const n=doc.createElement(tag);n.className=className;if(text!==undefined)n.textContent=text;return n;};
  const root=make('div','pl-overlay gm-overlay');root.hidden=true;
  const panel=make('section','pl-dialog gm-dialog');panel.tabIndex=-1;
  panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Resumo gerencial de gastos');
  const warning=make('p','pl-orientation','PARA VER O RELATÓRIO FAVOR POSICIONAR O TELEFONE NA HORIZONTAL.');warning.setAttribute('role','status');
  const report=make('div','pl-report gm-report');report.hidden=true;
  const filters=make('div','pl-filters gm-filters');
  const refresh=make('button','pl-refresh','⟳');refresh.type='button';refresh.setAttribute('aria-label','Atualizar resumo gerencial');
  const controls=new Map();const dates=make('div','pl-dates');dates.append(make('span','pl-filter-label','DATA'));
  const pair=make('div','gm-period-fields');dates.append(pair);filters.append(refresh,dates);
  for (const [name,label] of FIELDS) {
    const holder=make('label',name==='year'||name==='month'?'gm-period-filter':'pl-filter');
    if(name!=='year'&&name!=='month')holder.append(make('span','pl-filter-label',label));
    const select=make('select');select.name=name;select.setAttribute('aria-label',label);
    select.append(Object.assign(make('option','','Todos'),{value:''}));holder.append(select);controls.set(name,select);
    (name==='year'||name==='month'?pair:filters).append(holder);
  }
  const notice=make('p','pl-notice');notice.hidden=true;notice.setAttribute('role','status');
  const content=make('div','pl-table-scroll gm-content');content.tabIndex=0;content.setAttribute('role','region');content.setAttribute('aria-label','Tabelas de gastos por filial');
  report.append(filters,notice,content);panel.append(warning,report);root.append(panel);doc.body.append(root);
  let snapshot=null,controller=null,revision=0,pickers=null,destroyed=false,returnFocus=null,oldOverflow='',app=null,oldInert=false;
  const landscape = bindReportLandscape(root);
  addReportCloseControl({root, toolbar:filters, onClose:close});
  let reportPosition={top:0,left:0};
  const productDetail=createManagementProductDetailView({root,onClose(){
    content.scrollTop=reportPosition.top;content.scrollLeft=reportPosition.left;
  }});
  const spendingDashboard=createManagementExpenseTypeDashboardView({root,onClose(){
    content.scrollTop=reportPosition.top;content.scrollLeft=reportPosition.left;
  }});
  const showNotice=text=>{notice.textContent=text;notice.hidden=!text;};
  const selected=()=>Object.fromEntries([...controls].map(([name,n])=>[name,n.value]));
  function cell(tr,column,value,span=1,className='') {
    const td=make('td',className,String(value??'').trim()||'—');td.dataset.column=column;td.rowSpan=span;tr.append(td);return td;
  }
  function addExpansion(tr,nameCell,nameLabel,description,createRows,branchCell) {
    const label=make('div','gm-expense-label');
    const toggle=make('button','gm-expense-toggle');
    toggle.type='button';
    function setExpanded(expanded) {
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-label',`${expanded?'Recolher':'Detalhar'} ${description}`);
      toggle.textContent=expanded?'−':'+';
    }
    let details=[];
    setExpanded(false);
    toggle.addEventListener('click',()=>{
      if(toggle.getAttribute('aria-expanded')==='true'){
        for(const detail of details)detail.remove();
        if(branchCell)branchCell.rowSpan-=details.length;
        details=[];
        setExpanded(false);
      } else {
        details=createRows();
        tr.after(...details);
        if(branchCell)branchCell.rowSpan+=details.length;
        setExpanded(true);
      }
    });
    label.append(toggle,nameLabel);
    nameCell.replaceChildren(label);
  }
  function openSpendingDashboard(buildDashboard, group, button) {
    if(root.hidden||!snapshot||destroyed)return;
    reportPosition={top:content.scrollTop,left:content.scrollLeft};
    const source=snapshot, filters=selected(), openedAt=now();
    spendingDashboard.open((year,chartFilter,productLevel)=>buildDashboard(source,filters,{
      ...group,now:openedAt,year,chartFilter,productLevel,
    }),button);
  }
  function branchDashboardCell(tr,branch,{span=1,exactBranch=false}={}) {
    const td=cell(tr,'branch',branch,span,span>1?'gm-branch':'');
    const button=make('button','gm-branch-link',branch);button.type='button';
    button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-label',`Analisar gastos da filial ${branch}`);
    button.addEventListener('click',event=>{
      event.stopPropagation();
      openSpendingDashboard(buildManagementBranchDashboard,{branch,exactBranch},button);
    });
    td.replaceChildren(button);
    return td;
  }
  function productCell(tr,product,branch,kind) {
    const td=cell(tr,'name','');
    const button=make('button','gm-product-link',product);button.type='button';
    button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-label',`Detalhar produto ${product} — ${branch}`);
    td.replaceChildren(button);tr.classList.add('gm-selectable-product');
    tr.addEventListener('click',()=>{
      if(root.hidden||!snapshot||destroyed)return;
      reportPosition={top:content.scrollTop,left:content.scrollLeft};
      const source=snapshot, options={product,branch,kind,asOfDate:now()};
      productDetail.open(buildManagementProductDetail(source,selected(),options),button,
        chartFilter=>buildManagementProductPurchaseAnalytics(source,{...options,chartFilter}));
    });
    return td;
  }
  function table(section,title,labels,widths) {
    const table=tableWithColumns(`gm-table gm-table--${section}`,labels,widths);table.dataset.section=section;
    const titleRow=make('tr'),heading=make('th','gm-section-title',title);
    heading.colSpan=widths.length;titleRow.append(heading);table.tHead.prepend(titleRow);
    content.append(table);
    return table.createTBody();
  }
  function tableWithColumns(className,labels,widths) {
    const table=make('table',className);
    const colgroup=make('colgroup');for(const width of widths){const col=make('col');col.style.width=`${width}%`;colgroup.append(col);}table.append(colgroup);
    const tr=table.createTHead().insertRow();
    for(const label of labels){const th=make('th','',label);th.scope='col';tr.append(th);}
    return table;
  }
  function rankingDetailRow(table) {
    const row=make('tr','gm-ranking-detail-row'),container=make('td','gm-ranking-detail-cell');
    container.colSpan=4;
    container.append(table);
    row.append(container);
    return row;
  }
  function rankingLaunches(rows,description) {
    const table=tableWithColumns('gm-ranking-detail gm-ranking-launches',
      ['PRODUTO','DATA PGTO EFETUADO','QTD','VALOR UNITÁRIO','FRETE','TOTAL'],[27,18,11,16,13,15]);
    table.setAttribute('aria-label',`Lançamentos de ${description}`);
    for(const month of buildManagementRankingLaunchMonths(rows)) {
      const body=table.createTBody();
      for(const launch of month.rows) {
        const tr=body.insertRow();
        tr.dataset.launchId=launch.id??'';
        cell(tr,'product',launch.product);
        cell(tr,'paymentDate',formatDetailDate(launch.paymentDate));
        cell(tr,'quantity',formatDetailQuantity(launch.quantity));
        cell(tr,'unit',formatDetailUnit(launch.unit));
        cell(tr,'freight',money(launch.freight??0));
        cell(tr,'total',money(launch.total),1,'gm-money');
      }
      const total=body.insertRow();
      total.className='gm-ranking-subtotal';
      const label=make('th','',`TOTAL DO MÊS — ${month.period}`);
      label.scope='row';label.colSpan=2;total.append(label);
      cell(total,'quantity',formatDetailQuantity(month.subtotal.quantity));
      const spacer=make('td');spacer.colSpan=2;total.append(spacer);
      cell(total,'total',money(month.subtotal.total),1,'gm-money');
    }
    return table;
  }
  function rankingBreakdown(group,section,branch) {
    const byProduct=section==='stages';
    const heading=byProduct?'PRODUTO':'FORNECEDOR';
    const table=tableWithColumns('gm-ranking-detail gm-ranking-breakdown',
      [heading,'QTDE. LINHAS','QTD TOTAL','TOTAL GASTO'],[47,15,17,21]);
    table.setAttribute('aria-label',`${byProduct?'Produtos da etapa':'Fornecedores da conta'} ${group.name} — ${branch}`);
    const body=table.createTBody();
    for(const item of buildManagementRankingBreakdown(group,section)) {
      const tr=body.insertRow(),name=cell(tr,'name',item.name);
      const description=`${item.name} — ${group.name} — ${branch}`;
      addExpansion(tr,name,make('span','',item.name),`lançamentos: ${description}`,
        ()=>[rankingDetailRow(rankingLaunches(item.rows,description))]);
      cell(tr,'count',item.count);
      cell(tr,'quantity',formatDetailQuantity(item.quantity));
      cell(tr,'total',money(item.total),1,'gm-money');
    }
    return table;
  }
  function appendChange(target, amounts, comparisonPeriod) {
    if(Object.hasOwn(amounts,'change')){
      const change=make('span','gm-month-change',changePercent(amounts.change));
      change.dataset.direction=amounts.change===null?'incomplete':amounts.change>0?'up':amounts.change<0?'down':'same';
      change.title=`Comparação com ${comparisonPeriod}. Total anterior: ${money(amounts.previousTotal)}.`;
      target.append(change);
    }
  }
  function expenseAmounts(tr, amounts, comparisonPeriod) {
    cell(tr,'paid',money(amounts.paid),1,'gm-money');
    cell(tr,'forecast',money(amounts.forecast),1,'gm-money');
    cell(tr,'percentage',percent(amounts.percentage));
    const total=cell(tr,'total',money(amounts.total),1,'gm-money');
    if(Object.hasOwn(amounts,'change'))total.append(doc.createTextNode(' '));
    appendChange(total,amounts,comparisonPeriod);
  }
  function renderExpenses(branches, comparisonPeriod) {
    const body=table('expense','PERCENTUAL POR TIPO DE DESPESA POR FILIAL',
      ['FILIAL','TIPO DE DESPESA','PAGO','PREVISTO','% DA FILIAL','TOTAL GERAL'],[23,25,13,13,10,16]);
    for(const branch of branches) {
      let branchCell;
      branch.expenseTypes.forEach((group,index)=>{
        const tr=make('tr');
        if(index===0)branchCell=branchDashboardCell(tr,branch.name,{span:branch.expenseTypes.length+1});
        const nameCell=cell(tr,'name',group.name);
        const label=make('div','gm-expense-label');
        const toggle=make('button','gm-expense-toggle');toggle.type='button';
        toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label',`Detalhar produtos: ${group.name} — ${branch.name}`);toggle.textContent='+';
        let details=[];
        toggle.addEventListener('click',()=>{
          const expanded=toggle.getAttribute('aria-expanded')==='true';
          if(expanded){for(const detail of details)detail.remove();branchCell.rowSpan-=details.length;details=[];toggle.setAttribute('aria-expanded','false');toggle.textContent='+';}
          else {details=group.products.map(product=>{const detail=make('tr','gm-expense-product');productCell(detail,product.name,branch.name,'expense');expenseAmounts(detail,product,comparisonPeriod);return detail;});tr.after(...details);branchCell.rowSpan+=details.length;toggle.setAttribute('aria-expanded','true');toggle.textContent='−';}
        });
        const type=make('button','gm-expense-type-link',group.name);type.type='button';type.dataset.expenseType=group.name;
        type.setAttribute('aria-haspopup','dialog');type.setAttribute('aria-label',`Analisar despesas ${group.name} — ${branch.name}`);
        type.addEventListener('click',()=>openSpendingDashboard(
          buildManagementExpenseTypeDashboard,{branch:branch.name,expenseType:group.name},type));
        label.append(toggle,type);nameCell.replaceChildren(label);
        expenseAmounts(tr,group,comparisonPeriod);
        body.append(tr);
      });
      const total=make('tr','gm-total');
      cell(total,'label','TOTAL DA FILIAL');
      expenseAmounts(total,branch,comparisonPeriod);
      body.append(total);
    }
  }
  function render() {
    productDetail.close({restoreFocus:false});
    spendingDashboard.close({restoreFocus:false});
    content.replaceChildren();showNotice('');if(!snapshot)return;
    const result=buildSpendingReport9(snapshot,selected());
    const logoFrame=make('div','gm-logo'),logo=make('img');logo.src=LOGO;logo.alt='Logo Energética';logoFrame.append(logo);content.append(logoFrame);
    const summary=table('summary','RESUMO GERENCIAL DE GASTOS',
      ['PAGO','PREVISTO','ACUMULADO (TOTAL GERAL)','COMPARATIVO % MÊS ANTERIOR'],[24,24,26,26]);
    const metrics=make('tr');
    for(const field of ['paid','forecast','total'])cell(metrics,field,money(result.summary[field]),1,'gm-money').dataset.metric=field;
    const comparison=cell(metrics,'change','');comparison.dataset.metric='change';
    if(Object.hasOwn(result.summary,'change')){
      comparison.replaceChildren();appendChange(comparison,result.summary,result.comparisonPeriod);
      comparison.title=comparison.firstChild.title;
    }else comparison.textContent='—';
    summary.append(metrics);
    const period=make('tr');cell(period,'label','PERÍODO',1,'gm-label');const periodValue=cell(period,'period',result.period);periodValue.colSpan=3;periodValue.dataset.metric='period';summary.append(period);
    const branches=table('branches','TOTAL GASTO ACUMULADO POR FILIAL',
      ['FILIAL','PAGO','PREVISTO','% DO TOTAL DO MÊS','TOTAL GERAL'],[32,16,16,16,20]);
    for(const branch of result.expenseBranches){
      const tr=make('tr');branchDashboardCell(tr,branch.name);
      const share=branch.total==null||result.summary.total==null?null:result.summary.total===0?0:branch.total/result.summary.total*100;
      expenseAmounts(tr,{...branch,percentage:share},result.comparisonPeriod);branches.append(tr);
    }
    renderExpenses(result.expenseBranches,result.comparisonPeriod);
    for(const [section,title,label,field] of [
      ['products','PRODUTOS COM MAIOR GASTO POR FILIAL','PRODUTO','product'],
      ['stages','ETAPAS COM MAIOR GASTO POR FILIAL','ETAPA','stage'],
      ['suppliers','PRINCIPAIS FORNECEDORES POR FILIAL','FORNECEDOR','supplier'],
      ['accounts','MAIORES GASTOS POR CONTA POR FILIAL','CONTA','account'],
    ]) {
      const withQuantity=field==='product';
      const labels=['FILIAL',label,'QTDE. LINHAS',...(withQuantity?['QTD TOTAL']:[]),'TOTAL GASTO','% DO TOTAL DO MÊS'];
      const body=table(section,title,labels,withQuantity?[24,28,12,12,13,11]:[24,34,14,15,13]);
      for(const branch of result.branches) {
        const groups=branch[section];
        let branchCell;
        groups.forEach((group,index)=>{
          const tr=make('tr');
          if(index===0)branchCell=branchDashboardCell(tr,branch.name,{span:groups.length+1,exactBranch:true});
          if(withQuantity)productCell(tr,group.name,branch.name,'launches');
          else {
            const name=cell(tr,'name',group.name);
            const description=`${group.name} — ${branch.name}`;
            const detailType={suppliers:'lançamentos',stages:'produtos',accounts:'fornecedores'}[section];
            const button=make('button','gm-ranking-link',group.name);button.type='button';
            button.setAttribute('aria-haspopup','dialog');
            button.setAttribute('aria-label',`Analisar gastos de ${description}`);
            button.addEventListener('click',()=>openSpendingDashboard(
              buildManagementRankingDashboard,{branch:branch.name,field,name:group.name},button));
            addExpansion(tr,name,button,`${detailType}: ${description}`,()=>{
              const detail=section==='suppliers'?rankingLaunches(group.rows,description):rankingBreakdown(group,section,branch.name);
              return [rankingDetailRow(detail)];
            },branchCell);
          }
          cell(tr,'count',group.count);if(withQuantity)cell(tr,'quantity',number(group.quantity));
          cell(tr,'total',money(group.total),1,'gm-money');cell(tr,'percentage',percent(group.percentage));body.append(tr);
        });
        const total=make('tr','gm-total');cell(total,'label','TOTAL DA FILIAL');cell(total,'count',branch.count);
        if(withQuantity)cell(total,'quantity',number(branch.quantity));cell(total,'total',money(branch.total),1,'gm-money');
        cell(total,'percentage',percent(branch.percentage));body.append(total);
      }
    }
    if(result.incompleteCount)showNotice(`${result.incompleteCount} registro(s) com valores incompletos. Totais afetados aparecem como INCOMPLETO.`);
    else if(!result.count&&!result.expenseBranches.length)showNotice('Nenhum lançamento ou provisão corresponde aos filtros.');
  }
  function populate() {
    pickers?.destroy();pickers=null;
    for(const [name] of FIELDS) {
      const control=controls.get(name),current=control.value;
      const values=name==='year'?[String(now().getFullYear()),...snapshot.launches.flatMap(row=>
        [row.date,row.paymentDate].map(date=>date?.slice(0,4))),...snapshot.provisions.map(row=>row.dueDate?.slice(0,4))]
        :name==='month'?MONTHS.map((_,i)=>String(i+1)):[...snapshot.launches,...snapshot.provisions].map(row=>row[name]);
      const unique=[...new Set(values.filter(Boolean).map(String))].sort((a,b)=>name==='year'?Number(b)-Number(a):name==='month'?Number(a)-Number(b):a.localeCompare(b,'pt-BR'));
      control.replaceChildren(Object.assign(make('option','','Todos'),{value:''}));
      for(const value of unique)control.append(Object.assign(make('option','',name==='month'?MONTHS[Number(value)-1]:value),{value}));
      control.value=unique.includes(current)?current:'';
    }
    pickers=bindSearchableFilterSelects(filters,{placement:'below',report:true});
  }
  async function load() {
    if(root.hidden||destroyed)return;
    productDetail.close({restoreFocus:false});
    spendingDashboard.close({restoreFocus:false});
    pickers?.close();controller?.abort();const current=++revision,active=new AbortController();controller=active;snapshot=null;content.replaceChildren();
    showNotice('Carregando gastos do SharePoint…');report.setAttribute('aria-busy','true');refresh.disabled=true;
    try {
      const result=await data.loadSnapshot({reportNumber:9,signal:active.signal});
      if(active.signal.aborted||current!==revision||root.hidden||destroyed)return;
      if(![result?.launches,result?.productTypes,result?.provisions].every(Array.isArray))throw new Error('O SharePoint retornou dados incompletos para o resumo gerencial.');
      snapshot={...result,launches:result.launches.map(row=>({...row,disbursement:row.disbursement==='true'?'SIM':row.disbursement==='false'?'NÃO':row.disbursement}))};populate();render();
    } catch(error) {
      if(active.signal.aborted||current!==revision||root.hidden||destroyed)return;
      content.replaceChildren();showNotice(`Não foi possível carregar o relatório. Use Atualizar para tentar novamente. ${String(error?.message||'Falha na consulta.').replace(/https?:\/\/\S+/gi,'endereço SharePoint').replace(/Bearer\s+\S+/gi,'[oculto]').slice(0,240)}`);
    } finally {if(current===revision){report.setAttribute('aria-busy','false');refresh.disabled=false;}}
  }
  function orientationChanged() { landscape.update(); }
  function close() {
    productDetail.close({restoreFocus:false});spendingDashboard.close({restoreFocus:false});
    if(root.hidden)return;controller?.abort();revision++;snapshot=null;pickers?.close();content.replaceChildren();root.hidden=true;
    doc.body.style.overflow=oldOverflow;if(app)app.inert=oldInert;returnFocus?.focus?.();returnFocus=null;
  }
  root.addEventListener('click',event=>{if(event.target===root)close();});
  root.addEventListener('keydown',event=>{
    if(productDetail.isOpen||spendingDashboard.isOpen)return;
    if(root.hidden)return;if(event.key==='Escape'){event.preventDefault();close();return;}if(event.key!=='Tab')return;
    const nodes=[...panel.querySelectorAll('button,input,select,[tabindex="0"]')].filter(n=>!n.disabled&&!n.closest('[hidden]')&&n.tabIndex>=0),first=nodes[0],last=nodes.at(-1);
    if(event.shiftKey&&(doc.activeElement===first||doc.activeElement===panel)){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&(doc.activeElement===last||doc.activeElement===panel)){event.preventDefault();first?.focus();}
  });
  for(const control of controls.values())control.addEventListener('change',()=>{render();content.scrollTop=0;});
  refresh.addEventListener('click',()=>{void load();});win?.addEventListener('resize',orientationChanged);win?.addEventListener('orientationchange',orientationChanged);
  return Object.freeze({element:root,async open(){
    if(destroyed)throw new Error('O resumo gerencial foi encerrado.');if(!root.hidden)return;
    returnFocus=doc.activeElement;oldOverflow=doc.body.style.overflow;app=doc.getElementById('app');oldInert=app?.inert||false;doc.body.style.overflow='hidden';if(app)app.inert=true;
    pickers?.destroy();pickers=null;const date=now();
    for(const [name] of FIELDS){const control=controls.get(name);control.replaceChildren(Object.assign(make('option','','Todos'),{value:''}));const value=name==='year'?String(date.getFullYear()):name==='month'?String(date.getMonth()+1):'';if(value)control.append(Object.assign(make('option','',value),{value}));control.value=value;}
    root.hidden=false;landscape.update();warning.hidden=true;report.hidden=false;panel.classList.toggle('pl-dialog--portrait',false);panel.focus();await load();
  },close,destroy(){if(destroyed)return;close();destroyed=true;productDetail.destroy();spendingDashboard.destroy();pickers?.destroy();win?.removeEventListener('resize',orientationChanged);win?.removeEventListener('orientationchange',orientationChanged);landscape.destroy();root.remove();}});
}
