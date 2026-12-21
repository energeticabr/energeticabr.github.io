import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {JSDOM} from 'jsdom';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';

// Break caught: missing landscape rotation, clipped loads, footer navigation, or a dialog that stops short of the viewport.
test('Trancid report opens in landscape with all three load columns and tappable controls', {timeout:120000}, async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome'].find(path=>path&&existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const server=await createServer({root:resolve(fileURLToPath(new URL('..',import.meta.url))),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
  try {
    await server.listen();
    for (const [width,height,safeAreaInsets] of [[320,568],[390,844,{top:59,bottom:34,left:0,right:0}],[568,320],[844,390,{top:0,bottom:21,left:59,right:59}],[1280,1000]]) {
      const mobile=width<1000;
      const iPhone=mobile&&width!==568;
      const userAgent=iPhone?'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15':undefined;
      const {stdout,screenshot}=await runBrowserLayout(browser,{width,height,mobile,userAgent,safeAreaInsets,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/trancid-report-browser.html`,captureScreenshot:Boolean(process.env.TRANCID_SCREENSHOT_DIR)});
      if (screenshot) await writeFile(join(process.env.TRANCID_SCREENSHOT_DIR,`trancid-${width}.png`),screenshot);
      const dom=new JSDOM(stdout); let result;
      try { result=JSON.parse(dom.window.document.documentElement.dataset.layout); } finally { dom.window.close(); }
      assert.equal(result.error,undefined,`${width}px: ${result.error}`);
      assert.equal(result.rotated,height>width,`${width}px must use landscape`);
      assert.equal(result.transform==='none',height<=width);
      assert.equal(result.busy,'false'); assert.equal(result.loads,0); assert.equal(result.month,'11'); assert.equal(result.year,'2026');
      assert.ok(result.dialog.left>=0&&result.dialog.right<=Math.max(width,height)&&result.dialog.top>=0&&result.dialog.bottom<=Math.min(width,height),`${width}px dialog outside viewport`);
      const logicalWidth=Math.max(width,height);
      const logicalHeight=Math.min(width,height);
      assert.ok(Math.abs(result.dialog.top)<=1&&Math.abs(result.dialog.bottom-logicalHeight)<=1,`${width}px dialog must reach both vertical edges`);
      const safeBottom=(result.rotated?safeAreaInsets?.left:safeAreaInsets?.bottom)||0;
      assert.ok(result.dialog.bottom-result.body.bottom<=Math.max(3,safeBottom)+1,`${width}px only the safe area may sit below the scrolling body`);
      assert.ok(result.body.height>=80,`${width}px must leave room to scroll confirmed loads`);
      assert.equal(result.documentOverflow,0); assert.ok(result.bodyOverflow<=1); assert.ok(result.toolbarOverflow<=1);
      assert.equal(result.scrollable,true); assert.equal(result.rows.length,32);
      for (const row of result.rows) assert.ok(row.left>=result.dialog.left&&row.right<=result.dialog.right, width+'px row clipping');
      for (const control of result.controls) {
        assert.ok(control.width>=44&&control.height>=44, width+'px touch target '+control.label);
        assert.ok(control.left>=result.dialog.left&&control.right<=result.dialog.right);
      }
      assert.ok(result.tableOverflow<=1); assert.ok(result.table.left>=result.dialog.left&&result.table.right<=result.dialog.right);
      const headings=['Data do pedido','Data-base','Valor carregado'];
      const credit=['28/11/2026','14/12/2026 – 20/12/2026','R$ 220,00'];
      assert.deepEqual(result.headerCells.map(cell=>cell.text),headings);
      assert.deepEqual(result.rows.slice(0,2).map(row=>row.cells),[credit,credit]);
      assert.equal(result.cardSummaries.length,2);
      assert.deepEqual(result.cardSummaries.map(card=>card.open),[false,false]);
      assert.deepEqual(result.cardSummaries.map(card=>card.historyVisible),[false,false]);
      assert.match(result.cardSummaries[0].text,/Ana de Alcântara Silva Carvalho Martins de Andrade.*Cartão final 4216.*Saldo atual/);
      assert.match(result.cardSummaries[0].total,/R\$\s*123,45.*32 recargas/);
      assert.match(result.cardSummaries[1].total,/R\$\s*0,00.*1 recarga/);
      for (const card of result.cardSummaries) {
        assert.ok(card.rect.height>=44);
        assert.ok(card.totalRect.left>=card.rect.left&&card.totalRect.right<=card.rect.right);
        assert.ok(card.totalRect.top>=card.rect.top&&card.totalRect.bottom<=card.rect.bottom);
      }
      assert.equal(result.openCard,true);
      assert.deepEqual(result.cardHistory.slice(0,2),[headings,credit]);
      assert.equal(result.arrows.length,2); assert.equal(result.actions.length,2,'PDF and refresh must both be available');
      const [previous,next]=result.arrows;
      assert.ok(previous.right<=result.dialog.left, 'previous navigation must sit beside the panel');
      if(iPhone&&!result.rotated) {
        assert.equal(logicalWidth-result.dialog.right,30);
        assert.ok(result.table.right<=next.left&&next.right<=result.dialog.right, 'next navigation must clear card data');
      } else {
        assert.ok(next.left>=result.dialog.right, 'next navigation must sit beside the panel');
      }
      if (iPhone) {
        assert.ok(previous.left>=68,`${width}px previous arrow must clear the iPhone camera area even with zero insets`);
        if (!result.rotated) assert.ok(next.right<=logicalWidth-30,`${width}px next arrow must clear the rounded iPhone corners in landscape`);
      }
      for (const arrow of result.arrows) {
        assert.ok(arrow.width>=44&&arrow.height>=44,`${width}px navigation touch target`);
        assert.ok(Math.abs((arrow.top+arrow.bottom)/2-logicalHeight/2)<=1,`${width}px navigation must sit at mid-height`);
      }
      assert.deepEqual(result.arrowsAfterScroll,result.arrows);
      assert.ok(result.lastRowBottom<=result.body.bottom,`${width}px last load must be fully scrollable`);
      assert.deepEqual(result.destinations,['open-supplier-payroll-report','open-contractor-control-report']);
      assert.deepEqual(result.pdfFilters.map(filter=>filter.value),['Novembro','2026']);
      assert.deepEqual(result.pdfTables,[Array(33).fill(3),[3,3]],'PDF deve incluir as recargas dos dois cartões');
      t.diagnostic(`${width}x${height}: landscape, no overflow, three columns, all loads and touch targets visible`);
    }
  } finally { await server.close(); }
});
