import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {JSDOM} from 'jsdom';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';

test('order and measurement PDFs keep one action row and reserve the rest for the document', {timeout:120000}, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const server = await createServer({
    root, cacheDir:'node_modules/.vite-contractor-order-pdf',
    optimizeDeps:{noDiscovery:true,include:['pdf-lib','pdfjs-dist']},
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null}, logLevel:'silent',
  });
  try {
    await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/contractor-order-pdf.html`;
    for (const [width, height, safeAreaInsets] of [
      [1280,589], [844,390,{left:47,right:47,bottom:21}], [568,320], [320,568], [390,844], [1365,900],
    ]) {
      const {stdout} = await runBrowserLayout(browser, {width,height,safeAreaInsets,url});
      const dom = new JSDOM(stdout);
      try {
        const state = JSON.parse(dom.window.document.documentElement.dataset.layout);
        const details = JSON.stringify({width,height,state});
        assert.equal(state.error, undefined, details);
        for (const layout of [state.order,state.measurement]) {
          assert.ok(layout.heightRatio >= .60 && layout.footerHeight <= 72, details);
          assert.ok(layout.aligned && layout.footerFits && layout.headerCompact && layout.fits, details);
        }
        assert.equal(state.order.actions, 2, details);
        assert.equal(state.measurement.actions, 4, details);
        assert.equal(state.count, '1 de 2', details);
        assert.deepEqual(state.exported, ['Medicao.pdf'], details);
        assert.ok(state.singleNoArrows && state.orderScrolled && state.previousWorked && state.orderFocused && state.measurementFocused, details);
      } finally {
        dom.window.close();
      }
    }
  } finally {
    await server.close();
  }
});

// Break: doubled safe-area margins or a needless two-row landscape toolbar waste report space;
// the brand banner regresses to pink, or the table/toolbar, picker, navigation or PDF clips.
test('contractor report fits tablet and Windows with phone scroll and complete colored PDF',{timeout:180000},async t=>{
  assert.ok(existsSync(fileURLToPath(new URL('../src/ui/contractor-control-report.css',import.meta.url))),'standalone contractor control CSS must exist');
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome'].find(path=>path&&existsSync(path));
  if(!browser)return t.skip('Chrome unavailable');
  const temporaryRoot=resolve(tmpdir()),cacheRoot=await mkdtemp(join(temporaryRoot,'contractor-control-vite-'));let server;
  try {
    server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),cacheDir:join(cacheRoot,'cache'),
      optimizeDeps:{noDiscovery:true,include:['decimal.js','pdf-lib']},server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'silent'});await server.listen();
    for(const [width,height,safeAreaInsets] of [[844,390],[844,390,{left:47,right:47,bottom:21}],[667,375],[640,360,{left:47,right:47,bottom:21}],[568,320],[1024,768],[1280,589],[1280,800],[390,844]]) {
      const {stdout}=await runBrowserLayout(browser,{width,height,safeAreaInsets,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/contractor-control-report-browser.html`});
      const dom=new JSDOM(stdout);let result;try{result=JSON.parse(dom.window.document.documentElement.dataset.layout);}finally{dom.window.close();}
      assert.equal(result.error,undefined,`${width}px: ${result.error}`);
      if(height>width){assert.equal(result.loads,1);assert.equal(result.warning,false);assert.equal(result.closeVisible,true);assert.equal(result.rows,61);continue;}
      assert.equal(result.loads,1);assert.equal(result.logoLoaded,true);assert.equal(result.documentOverflow,0);
      assert.ok(result.toolbarOverflow<=1,`${width}px toolbar overflow: ${result.toolbarOverflow}`);assert.ok(result.contentOverflow<=1,`${width}px content overflow: ${result.contentOverflow}`);
      assert.ok(result.contentHeight>80);assert.equal(result.rows,61);assert.equal(result.columns,7);assert.ok(parseFloat(result.fontSize)>=10.5);
      if(width>=1024)assert.ok(result.mainOverflow<=1,`${width}px tablet should fit all seven columns`);
      assert.equal(result.headerBackground,'rgb(217, 234, 247)');
      assert.equal(result.arrows.length,2);
      assert.ok(Math.abs(result.content.left-result.report.left)<=1,`${width}px: unused space on the left`);
      assert.ok(Math.abs(result.content.right-result.report.right)<=1,`${width}px: unused space on the right`);
      assert.ok(result.main.left<result.arrows[0].right,`${width}px: left arrow should overlay the report`);
      assert.ok(result.main.right>result.arrows[1].left,`${width}px: right arrow should overlay the report`);
      if(width>=667)assert.ok(result.contentHeight>=height*.7,`${width}px: report flattened by toolbar (${result.contentHeight}px of ${height}px)`);
      assert.equal(result.brandBackground,'rgb(221, 235, 247)');assert.equal(result.reportBackground,'rgb(255, 255, 255)');
      assert.deepEqual(result.tones,{pending:'rgb(244, 177, 131)',danger:'rgb(255, 199, 206)',success:'rgb(198, 239, 206)'});
      assert.deepEqual(result.capturedTables,[{columns:13,rows:62}]);assert.equal(result.firstCapturedId,'61');assert.equal(result.lastCapturedId,'1');
      assert.deepEqual(result.pdfColors.pending,[244/255,177/255,131/255]);assert.deepEqual(result.pdfColors.danger,[1,199/255,206/255]);assert.deepEqual(result.pdfColors.success,[198/255,239/255,206/255]);
      assert.equal(result.pdfHeader,'%PDF-');assert.ok(result.pdfPages>=2);assert.equal(result.restoredRows,61);assert.equal(result.restoredScroll,55);
      assert.equal(result.pdfTitle,'Controle de empreiteiros');assert.equal(result.reportAction,'open-contractor-control-report');
      assert.deepEqual(result.navigationActions,[{from:'open-contractor-control-report',direction:'previous'},{from:'open-contractor-control-report',direction:'next'}]);
      assert.ok(result.filterCaptions.some(f=>f.label==='STATUS'&&f.value==='ATIVO'));
      assert.deepEqual(result.actions.map(a=>a.label),['Abrir PDF do relatório','Atualizar controle de empreiteiros']);
      assert.ok(Math.abs(result.actions[0].top-result.actions[1].top)<1);for(const action of result.actions)assert.ok(action.width>=36&&action.height>=40);
      assert.equal(result.popup.placement,'expanded');assert.equal(result.popup.searchFocused,false);assert.equal(result.popup.color,'rgb(0, 0, 0)');assert.equal(result.popup.fontWeight,'400');
      assert.ok(result.popup.left>=0&&result.popup.right<=width);assert.ok(result.popup.height>150&&result.popup.height<=height);
      assert.equal(result.keyboard.focused,true);assert.equal(result.keyboard.height,result.popup.height);assert.equal(result.keyboard.width,result.popup.width);
      assert.equal(result.detailColumns.launches,6);assert.equal(result.detailColumns.measurements,4);assert.equal(result.unmatchedDetailHidden,true);assert.equal(result.unmatchedDetailTables,0);
      t.diagnostic(`${width}x${height}: 7 screen columns, 61 printed contracts, ${result.pdfPages} PDF pages; detail tables 6/4 columns`);
    }
  }finally {
    await server?.close();
    if(dirname(resolve(cacheRoot))!==temporaryRoot||!basename(cacheRoot).startsWith('contractor-control-vite-'))throw new Error('Cache fora do diretório temporário autorizado.');
    await rm(cacheRoot,{recursive:true,force:true,maxRetries:5,retryDelay:250});
  }
});

test('mouse wheel over the contracts table scrolls the report in both directions',{timeout:60000},async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome'].find(path=>path&&existsSync(path));
  if(!browser)return t.skip('Chrome unavailable');
  const temporaryRoot=resolve(tmpdir()),cacheRoot=await mkdtemp(join(temporaryRoot,'contractor-wheel-vite-'));let server;
  try {
    server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),cacheDir:join(cacheRoot,'cache'),
      optimizeDeps:{noDiscovery:true,include:['decimal.js','pdf-lib']},server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'silent'});await server.listen();
    const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/contractor-control-report-browser.html?wheel`;
    const {stdout,wheelResults}=await runBrowserLayout(browser,{width:1280,height:589,url,wheelProbes:[
      {overSelector:'.ccr-main-table td[data-column=supplier]',scrollSelector:'.ccr-content',deltaY:120},
      {overSelector:'.ccr-main-table td[data-column=supplier]',scrollSelector:'.ccr-content',deltaY:-120},
    ]});
    const dom=new JSDOM(stdout);
    try {
      const setup=JSON.parse(dom.window.document.documentElement.dataset.layout);
      assert.ok(setup.outerRange>0,JSON.stringify(setup));
      assert.equal(setup.tableRange,0,JSON.stringify(setup));
      assert.equal(wheelResults.length,2);
      assert.ok(wheelResults[0].scrollTop>0,JSON.stringify({setup,wheelResults}));
      assert.ok(wheelResults[1].scrollTop<wheelResults[0].scrollTop,JSON.stringify(wheelResults));
    } finally {dom.window.close();}
  } finally {
    await server?.close();
    if(dirname(resolve(cacheRoot))!==temporaryRoot||!basename(cacheRoot).startsWith('contractor-wheel-vite-'))throw new Error('Cache fora do diretório temporário autorizado.');
    await rm(cacheRoot,{recursive:true,force:true,maxRetries:5,retryDelay:250});
  }
});

// Break: the expanded measurement editor tracks the wide table instead of the visible phone viewport.
test('expanded measurement fits inside the landscape scroll viewport with safe area', {timeout:60000}, async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome'].find(path=>path&&existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const css=['payment-ledger.css','contractor-control-report.css'].map(file=>
    readFileSync(new URL('../src/ui/'+file,import.meta.url),'utf8')).join('\n');
  const html=`<!doctype html>
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <style>${css}</style>
  <div class="pl-overlay ccr-overlay" data-report-width-mode="compact" data-report-compact-height="true" style="--report-width:667px">
    <section class="pl-dialog ccr-dialog"><div class="ccr-content">
      <div class="ccr-table-scroll"><table class="ccr-table ccr-main-table"><tbody>
        <tr class="ccr-contract-disclosure"><td><section class="ccr-detail">
          <details class="ccr-order" open><summary>Pedido 627</summary>
            <div class="ccr-order-body"><form class="ccr-measurement-form"><label>Detalhamento<textarea></textarea></label></form></div>
          </details>
        </section></td></tr>
      </tbody></table></div>
    </div></section>
  </div>
  <script>
    const bounds=selector=>{const {left,right}=document.querySelector(selector).getBoundingClientRect();return {left,right};};
    requestAnimationFrame(()=>{document.documentElement.dataset.layout=JSON.stringify({
      field:bounds('textarea'),viewport:bounds('.ccr-table-scroll'),
    });});
  </script>`;
  const url='data:text/html;base64,'+Buffer.from(html).toString('base64');
  const {stdout}=await runBrowserLayout(browser,{width:667,height:375,safeAreaInsets:{left:38,right:38},url});
  const dom=new JSDOM(stdout);
  try {
    const {field,viewport}=JSON.parse(dom.window.document.documentElement.dataset.layout);
    assert.ok(field.left>=viewport.left && field.right<=viewport.right,JSON.stringify({field,viewport}));
  } finally {dom.window.close();}
});

test('the expanded contract and link and unlink confirmations fit on phone and desktop', {timeout:60000}, async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome'].find(path=>path&&existsSync(path));
  if(!browser)return t.skip('Chrome unavailable');
  const temporaryRoot=resolve(tmpdir()),cacheRoot=await mkdtemp(join(temporaryRoot,'contractor-confirm-vite-'));let server;
  try {
    server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),cacheDir:join(cacheRoot,'cache'),
      optimizeDeps:{noDiscovery:true,include:['decimal.js','pdf-lib']},
      server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'silent'});
    await server.listen();
    const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/contractor-control-report-browser.html?expanded`;
    for (const [width,height] of [[320,640],[390,844],[844,390],[1280,589]]) {
      const {stdout}=await runBrowserLayout(browser,{width,height,url});
      const dom=new JSDOM(stdout);
      try {
        const result=JSON.parse(dom.window.document.documentElement.dataset.layout);
        assert.equal(result.error,undefined,`${width}px: ${result.error}`);
        assert.deepEqual(result,{externalFits:true,externalScrolls:true,closedByX:true,dialogFits:true,focusInDialog:true,dialogRotated:height>width,cancelledWithoutWrite:true,linked:true,documentOverflow:0,
          detailFits:true,fields:6,linkedVisible:true,pdfFits:true,pendingVisible:false,
          orderFields:[['Data','02/10/2026'],['Valor','R$ 212,50']],orderFieldsFit:true,noteVisible:true,pdfBadges:['PEDIDO'],pdfBadgesFit:true,launchesBeforeDescription:true,
          pdfIconsFit:true,pdfIconsKeepOrderClosed:true,pdfCalls:[['pedido','1','625']],overviewReads:1,
          removeFits:true,unlinkDialogFits:true,unlinked:true},`${width}×${height}`);
      } finally {dom.window.close();}
    }
    for (const [width,height] of [[390,844],[1280,589]]) {
      const {stdout}=await runBrowserLayout(browser,{width,height,url:url+'&scroll'});
      const dom=new JSDOM(stdout);
      try {
        const result=JSON.parse(dom.window.document.documentElement.dataset.layout);
        assert.equal(result.error,undefined,result.error);
        assert.ok(result.initialScroll>100 && Math.abs(result.before-2)<2,JSON.stringify(result));
        assert.ok(Math.abs(result.before-result.after)<2 && result.finalScroll<result.initialScroll,JSON.stringify(result));
        assert.equal(result.overviewReads,1);
        assert.equal(result.orderOpen,true);
        assert.equal(result.removed,true);
      } finally {dom.window.close();}
    }
  } finally {
    await server?.close();
    if(dirname(resolve(cacheRoot))!==temporaryRoot||!basename(cacheRoot).startsWith('contractor-confirm-vite-'))throw new Error('Cache fora do diretório temporário autorizado.');
    await rm(cacheRoot,{recursive:true,force:true,maxRetries:5,retryDelay:250});
  }
});

test('descritivo de provisão aparece ao lado do vínculo externo e em laranja dentro da medição', {timeout:60000}, async t=>{
  const browser=[process.env.CHROME_BIN,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(path=>path&&existsSync(path));
  if(!browser)return t.skip('Chrome unavailable');
  const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),
    cacheDir:'node_modules/.vite-contractor-provision',optimizeDeps:{noDiscovery:true,include:['decimal.js','pdf-lib']},
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null},logLevel:'silent'});
  try {
    await server.listen();
    const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/contractor-control-report-browser.html?provision`;
    for(const [width,height,safeAreaInsets] of [[320,640],[390,844],[568,320],[844,390,{left:47,right:47,bottom:21}],[1280,589]]) {
      const {stdout}=await runBrowserLayout(browser,{width,height,safeAreaInsets,url});
      const dom=new JSDOM(stdout);let result;try{result=JSON.parse(dom.window.document.documentElement.dataset.layout);}finally{dom.window.close();}
      const detail=JSON.stringify({width,height,result});
      assert.equal(result.error,undefined,detail);
      assert.equal(result.documentOverflow,0,detail);
      assert.ok(result.galleryFits&&result.actionFits&&result.cardFits,detail);
      assert.equal(result.inMeasurement,'98',detail);
      assert.equal(result.badge,'DESCRITIVO PROVISÃO',detail);
      assert.equal(result.fill,'rgb(255, 219, 179)',detail);
      assert.equal(result.badgeFill,'rgb(169, 75, 9)',detail);
      assert.equal(result.partialsFit,true,detail);
      assert.equal(result.collapsedObservationVisible,true,detail);
      const green='rgb(225, 243, 231)',red='rgb(251, 227, 228)',white='rgb(255, 255, 255)';
      assert.deepEqual(result.partialFields,[
        [{label:'Medição',value:'98',fill:white},{label:'Observação',value:'SEGUNDA LAJE',fill:white},
          {label:'Início',value:'01/12/2026',fill:green},{label:'Fim',value:'PENDENTE',fill:red},
          {label:'Valor',value:'R$ 0,00',fill:red},{label:'Valor estimado',value:'R$ 212,50',fill:red},{label:'Status',value:'Ativo',fill:green}],
        [{label:'Medição',value:'97',fill:white},{label:'Observação',value:'Conferência de serviços executados na primeira laje, incluindo armação, escoramento e execução de formas.',fill:white},
          {label:'Início',value:'01/11/2026',fill:green},{label:'Fim',value:'30/11/2026',fill:red},
          {label:'Valor',value:'R$ 300,00',fill:green},{label:'Valor estimado',value:'R$ 300,00',fill:green},{label:'Status',value:'Inativo',fill:red}],
      ],detail);
      if(width>=844) {
        assert.equal(result.orderRect.top,result.provisionRect.top,detail);
        assert.ok(result.orderRect.right<result.provisionRect.left,detail);
      }
    }
  } finally {await server.close();}
});
