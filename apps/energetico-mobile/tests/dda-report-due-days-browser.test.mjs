import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {createIsolatedViteServer} from './helpers/isolated-vite-server.mjs';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';

test('DDA date, nominal amount and linkage clusters fit on phones, desktop and print',{timeout:90000},async t=>{
 const browser=[process.env.CHROME_BIN,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
 if(!browser)return t.skip('Chrome unavailable');
 const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
 const server=await createIsolatedViteServer({root,
  optimizeDeps:{noDiscovery:true,include:['decimal.js']},
  server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[resolve(root,'../..')]}},logLevel:'silent'});
 try{
  await server.listen();
  for(const [width,height,mediaType] of [[320,740,'screen'],[390,844,'screen'],[844,390,'screen'],[1130,589,'screen'],[1365,900,'screen'],[1365,900,'print']]){
   const capture=process.env.DDA_DUE_DAYS_CAPTURE_DIR;
   const result=await runBrowserLayout(browser,{width,height,mediaType,captureScreenshot:Boolean(capture),url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/dda-report-due-days.html`});
   const dom=new JSDOM(result.stdout);
   try{
    const state=JSON.parse(dom.window.document.documentElement.dataset.dueDays);
    assert.equal(state.overflow,false,JSON.stringify({width,state}));
    if(mediaType==='screen'){
     assert.deepEqual(state.filters.map(filter=>filter.name),['status','bank','linkage','search']);
     assert.ok(state.filterRowFits&&state.filters.every(filter=>filter.fits&&filter.height>=40
      &&filter.top===state.filters[0].top),JSON.stringify({width,filters:state.filters}));
    }
    assert.deepEqual(state.linkRows.filter(row=>row.warning).map(row=>row.id),['2']);
    const unlinked=state.linkRows.find(row=>row.id==='2');
    assert.equal(unlinked.link,'Indicar sem vinculação');
    assert.equal(unlinked.createVisible,mediaType==='screen');
    if(mediaType==='screen')assert.ok(unlinked.createFits,JSON.stringify({width,unlinked}));
    assert.equal(state.linkRows.find(row=>row.id==='1').createVisible,false);
    assert.ok(unlinked.linkFits&&unlinked.wordsFit,JSON.stringify({width,unlinked}));
    assert.equal(unlinked.warning,'ATENÇÃO');
    assert.ok(unlinked.below&&unlinked.fits,JSON.stringify({width,unlinked}));
    assert.equal(unlinked.rowBackground,'rgb(255, 197, 204)');
    assert.equal(unlinked.dueDateColor,'rgb(113, 16, 30)');
    assert.ok(unlinked.warningBackgrounds.every(background=>background===unlinked.rowBackground));
    assert.equal(state.linkRows.find(row=>row.id==='1').link,'ID 8');
    const regularized=state.linkRows.find(row=>row.id==='4');
    assert.equal(regularized.link,'SEM VINCULAÇÃO');
    assert.equal(regularized.warning,null);
    assert.equal(regularized.linkBackground,'rgb(234, 248, 238)');
    assert.ok(regularized.linkFits&&regularized.wordsFit,JSON.stringify({width,regularized}));
    assert.ok(state.linkRows.filter(row=>row!==unlinked).every(row=>row.rowBackground!==unlinked.rowBackground));
    assert.deepEqual([...new Set(state.schedules.map(badge=>badge.text))].sort(),['AGENDADO','Em aberto']);
    for(const badge of state.schedules){
     assert.ok(badge.onlyCluster&&badge.fits,JSON.stringify({width,badge}));
     assert.equal(badge.printColorAdjust,'exact');
     if(badge.state==='scheduled'){
      assert.equal(badge.color,'rgb(23, 100, 63)');
      assert.equal(badge.background,'rgb(234, 248, 238)');
      assert.equal(badge.date,'04/11/2026, 15:15');
     }
    }
    const red=['rgb(255, 234, 237)','rgb(252, 221, 226)','rgb(183, 24, 42)'];
    const amountColors={
     1:red,2:['rgb(255, 240, 219)','rgb(250, 226, 197)','rgb(169, 75, 0)'],3:red,
     4:['rgb(234, 248, 238)','rgb(218, 239, 226)','rgb(23, 100, 63)'],
     5:['rgb(238, 238, 238)','rgb(225, 225, 225)','rgb(85, 85, 85)']
    };
    assert.equal(state.clusters.length,Object.keys(amountColors).length);
    for(const cluster of state.clusters){
     const [cell,fill,accent]=amountColors[cluster.id];
     assert.equal(cluster.moneyCellBackground,cell);
     if(cluster.id!==unlinked.id)assert.equal(cluster.moneyCellBackground,cluster.dueBackground);
     assert.equal(cluster.moneyBackground,fill);
     assert.equal(cluster.moneyColor,accent);
     assert.equal(cluster.moneyAccent,accent);
     assert.equal(cluster.moneyCellPrintColorAdjust,'exact');
     assert.equal(cluster.supplierBackground,'rgb(234, 242, 255)');
     assert.equal(cluster.bankBackground,'rgb(234, 242, 255)');
     assert.ok(cluster.bankContainsNumber&&cluster.fits,JSON.stringify({width,cluster}));
     if(mediaType==='screen')assert.ok(cluster.stacked&&cluster.centered,JSON.stringify({width,cluster}));
    }
    const screen=mediaType==='screen';
    assert.equal(state.metrics.length,screen?10:5);
    assert.equal(state.metrics.find(metric=>metric.label==='DDAs agendados / não agendados')?.value,'3 / 2 (TOTAL: 5)');
    if(screen){
     const [nominal,balance,scheduled,unscheduled,counts,forecast,today,,,status]=state.metrics;
     assert.equal(balance.value,'R$ 204,33');
     assert.equal(scheduled.label,'Boletos com pagamento agendado');
     assert.equal(scheduled.value,'R$ 7.500.000,00');
     assert.equal(scheduled.background,'rgb(24, 94, 150)');
     assert.equal(scheduled.valueColor,'rgb(255, 255, 255)');
     assert.equal(unscheduled.label,'Boletos não agendados');
     assert.equal(unscheduled.value,'R$ 5.000.000,00');
     assert.equal(balance.background,'rgb(8, 72, 121)');
     assert.equal(nominal.label,'Valor nominal total');
     assert.equal(nominal.background,'rgb(173, 29, 49)');
     assert.equal(nominal.valueColor,'rgb(255, 255, 255)');
     assert.equal(today.background,'rgb(237, 248, 237)');
     assert.equal(status.label,'SUCESSO EM ATUALIZAR');
     assert.ok(state.metrics.every(metric=>metric.visibleIcon));
     assert.ok(state.metrics.every(metric=>metric.amountUnbroken),JSON.stringify({width,metrics:state.metrics}));
     if(width>=844){
      assert.ok([nominal,scheduled,unscheduled,counts].every(metric=>metric.top===balance.top));
      assert.ok(nominal.left<balance.left&&balance.left<scheduled.left&&scheduled.left<unscheduled.left);
      assert.ok(state.metrics.slice(5).every(metric=>metric.top===forecast.top));
      assert.ok(forecast.top>balance.top);
     }
    }else{
     assert.ok(state.metrics.every(metric=>!metric.visibleIcon));
    }
    assert.equal(state.metrics.find(metric=>metric.label==='DDA vencendo em 7 dias / valor')?.value,'3 / R$ 7.500.000,00');
    assert.equal(state.metrics.find(metric=>metric.label==='DDA vencendo hoje / valor')?.value,'1 / R$ 2.500.000,00');
    for(const metric of state.metrics)assert.ok(metric.fits,JSON.stringify({width,metric}));
    assert.equal(state.missing,'Não informado');
    assert.deepEqual(state.rows.map(row=>row.text),['-1 d','0 d','1 d','5 d']);
    assert.deepEqual(state.rows.map(row=>row.dateText),['03/11/2026(terça-feira)','04/11/2026(quarta-feira)','05/11/2026(quinta-feira)','09/11/2026(segunda-feira)']);
    for(const row of state.rows){
     assert.ok(row.dateFits,JSON.stringify({width,row}));
     assert.ok(row.below&&row.fits&&row.centered,JSON.stringify({width,row}));
     assert.equal(row.background,row.dateColor);
     assert.equal(row.color,'rgb(255, 255, 255)');
     assert.equal(row.border,'rgb(255, 255, 255)');
     assert.ok(row.fontSize>10&&row.fontSize<12,'vencimento must be slightly smaller');
     assert.ok(row.height>=20&&row.height<24,'vencimento cluster must be slightly more compact');
     assert.equal(row.printColorAdjust,'exact');
    }
    assert.equal(state.rows[0].background,'rgb(183, 24, 42)');
    assert.equal(state.rows[1].background,state.rows[0].background);
    assert.equal(state.rows[2].background,'rgb(169, 75, 0)');
    assert.equal(state.rows[3].background,'rgb(23, 100, 63)');
    assert.equal(state.missingIssued,'Não informada');
    assert.equal(state.issued.length,4);
    assert.deepEqual([...new Set(state.rows.map(row=>row.dateAlign))],['center'],`due dates at ${width}px in ${mediaType}`);
    assert.deepEqual([...new Set(state.issued.map(row=>row.labelAlign))],['center'],`issuance labels at ${width}px in ${mediaType}`);
    for(const row of state.issued){
     assert.equal(row.text,'23/10/2026');
     assert.equal(row.age,'12 d');
     assert.equal(row.label,'Emitido em');
     assert.equal(row.divider,'1px');
     assert.equal(row.labelColor,'rgb(69, 99, 117)');
     assert.ok(row.below&&row.fits&&row.centered,JSON.stringify({width,row}));
     assert.ok(row.fontSize>10&&row.fontSize<12,'emissão must be slightly larger than before');
     assert.equal(row.background,'rgb(237, 241, 244)');
     assert.equal(row.color,'rgb(69, 99, 117)');
     assert.equal(row.printColorAdjust,'exact');
    }
    if(capture){mkdirSync(capture,{recursive:true});writeFileSync(join(capture,`dda-due-days-${width}-${mediaType}.png`),result.screenshot);}
   }finally{dom.window.close();}
  }
 }finally{await server.close();}
});
