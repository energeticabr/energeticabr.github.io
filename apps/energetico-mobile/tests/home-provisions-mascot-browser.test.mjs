import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { build, createServer } from 'vite';

test('mascote externo preserva largura de Pendências e abre provisões em celular/tablet/PC/PWA', {timeout:120000}, async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome'].find(p=>p&&existsSync(p));
  if(!browser)return t.skip('Chrome unavailable');
  const app=resolve(fileURLToPath(new URL('..',import.meta.url)));
  const built=await build({configFile:false,root:join(app,'pwa'),base:'/energetico/',logLevel:'silent',build:{write:false}});
  const css=built.output.filter(a=>a.type==='asset'&&a.fileName.endsWith('.css')).map(a=>a.source).join('\n');
  assert.match(css,/\.ov-table/,'PWA delivers validation table styles');
  assert.match(css,/\.ov-cards/,'PWA delivers six-card summary layout');
  assert.match(css,/\.pr-table/,'PWA preserves second provision report styles');
  assert.match(css,/\.as-daily/,'PWA delivers attendance summary table styles');
  assert.match(css,/\.sp-activities/,'PWA delivers stage activity table styles');
  assert.match(css,/\.gantt-bar/,'PWA delivers the GANTT timeline styles');
  assert.match(css,/\.cm-milestones/,'PWA delivers commercial milestones table styles');
  assert.match(css,/\.cd-properties/,'PWA delivers commercial document pending table styles');
  assert.match(css,/\.dcr-table/,'PWA delivers the document control table and status colors');
  const server=await createServer({root:app,server:{host:'127.0.0.1',port:0},logLevel:'silent'});
  const profile=mkdtempSync(join(tmpdir(),'home-provisions-'));
  const pending=new Map();let child,socket;
  try {
    await server.listen();
    child=spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--no-sandbox','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore',windowsHide:true});
    const portFile=join(profile,'DevToolsActivePort');
    for(let n=0;n<200&&!existsSync(portFile);n++)await delay(100);
    assert.ok(existsSync(portFile));
    const [port,path]=readFileSync(portFile,'utf8').trim().split(/\r?\n/);
    socket=new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise((done,fail)=>{socket.addEventListener('open',done,{once:true});socket.addEventListener('error',fail,{once:true});});
    let seq=0;
    socket.addEventListener('message',e=>{const r=JSON.parse(e.data),p=pending.get(r.id);if(!p)return;pending.delete(r.id);clearTimeout(p.timer);r.error?p.fail(new Error(r.error.message)):p.done(r.result);});
    const send=(method,params={},sessionId)=>new Promise((done,fail)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);fail(new Error(method+' timed out'));},15000);pending.set(id,{done,fail,timer});socket.send(JSON.stringify({id,method,params,sessionId}));});
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const evaluate=async (expression,awaitPromise=false)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise},sessionId);assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
    const clickAt = async ({ x, y }) => {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sessionId);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sessionId);
    };
    for(const [width,pwa] of [[320,false],[390,false],[768,false],[1365,false],[390,true]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
      await send('Page.navigate',{url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/home-provisions-mascot.html?width=${width}&pwa=${pwa}`},sessionId);
      let ready=false;for(let n=0;n<120&&!ready;n++){ready=await evaluate(`location.search==='?width=${width}&pwa=${pwa}'&&document.documentElement?.dataset.ready==='true'`);if(!ready)await delay(100);}
      assert.ok(ready,`fixture ${width}/${pwa}: ${JSON.stringify(await evaluate('({url:location.href,state:document.readyState,text:document.body.innerText.slice(0,500)})'))}`);
      if(pwa)await evaluate(`(()=>{document.querySelectorAll('style,link[rel=stylesheet]').forEach(n=>n.remove());const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.append(s);})()`);
      const layout=await evaluate(`(()=>{const m=document.querySelector('.chat-main-provisions-shortcut'),p=document.querySelector('[data-reply-id=group_pending]'),b=p.closest('.chat-bubble'),n=document.querySelector('[data-reply-id=group_supplies]'),i=m.querySelector('img'),transcript=document.querySelector('.chat-transcript');const rect=x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};return {m:rect(m),p:rect(p),b:rect(b),n:rect(n),i:rect(i),image:i.naturalWidth>0,external:!b.contains(m),overflow:document.documentElement.scrollWidth>innerWidth+1,transcriptOverflow:transcript.scrollWidth>transcript.clientWidth+1};})()`);
      assert.ok(layout.external,'mascote deve ficar fora do cartão branco');
      assert.ok(layout.m.right<=layout.b.x-4,'mascote não deve invadir o cartão');
      assert.ok(layout.m.bottom < layout.b.y,'provisões ocupa a faixa acima de Pendências');
      assert.ok(Math.abs(layout.p.width-layout.n.width)<=1,'Pendências ocupa a mesma largura dos demais botões: '+JSON.stringify(layout));
      if(width<=768)assert.ok(Math.abs(layout.p.x-layout.n.x)<=1,'botões móveis alinhados na mesma coluna');
      assert.ok(layout.m.x>=0&&layout.m.width>=44&&layout.m.height>=44&&!layout.overflow,JSON.stringify(layout));
      assert.equal(layout.transcriptOverflow,false,'área rolável sem overflow lateral');
      assert.ok(layout.image&&layout.i.x>=layout.m.x&&layout.i.right<=layout.m.right&&layout.i.bottom<=layout.m.bottom);
      const provisionAlert = await evaluate(`(() => {
        const shortcut = () => document.querySelector('[data-action=open-pending-provisions]');
        const fill = node => getComputedStyle(node).backgroundColor;
        const image = shortcut().querySelector('img').src;
        const blue = fill(shortcut());
        window.renderProvisionAlert(true);
        const active = {
          fill: fill(shortcut()),
          sicoob: fill(document.querySelector('[data-action=open-sicoob-transaction-report]')),
          label: shortcut().getAttribute('aria-label'),
          image: shortcut().querySelector('img').src,
          otherProvision: document.querySelector('[data-action=open-provision-report]').hasAttribute('data-provision-alert'),
        };
        window.renderProvisionAlert(false);
        return { blue, image, active, after: fill(shortcut()) };
      })()`);
      assert.equal(provisionAlert.blue, 'rgb(16, 59, 107)');
      assert.equal(provisionAlert.active.fill, 'rgb(165, 20, 42)');
      assert.equal(provisionAlert.active.fill, provisionAlert.active.sicoob);
      assert.match(provisionAlert.active.label, /provisões vencidas/);
      assert.equal(provisionAlert.active.image, provisionAlert.image);
      assert.equal(provisionAlert.active.otherProvision, false);
      assert.equal(provisionAlert.after, provisionAlert.blue);
      const shortcuts=await evaluate(`(()=>{const buttons=[...document.querySelectorAll('.chat-main-provisions-shortcut,.chat-main-payment-ledger-shortcut')];return buttons.map(b=>{const r=b.getBoundingClientRect();return {action:b.dataset.action,y:r.y,bottom:r.bottom,image:b.querySelector('img').naturalWidth>0};});})()`);
assert.deepEqual(shortcuts.map(s=>s.action),['open-pending-provisions','open-sicoob-transaction-report','open-nfe-report','open-dda-report','open-provision-report','open-payment-ledger','open-management-report','open-order-validation-report','open-depreciation-report','open-document-control-report','open-task-association-report']);
      assert.ok(shortcuts.every((s,i)=>s.image&&(!i||s.y>=shortcuts[i-1].bottom+4)),JSON.stringify(shortcuts));
      const lowerLeftShortcuts = shortcuts.slice(-5);
      const gaps = lowerLeftShortcuts.slice(1).map((shortcut, index) => shortcut.y - lowerLeftShortcuts[index].bottom);
      assert.ok(gaps.every(gap => Math.abs(gap - gaps[0]) <= 1), JSON.stringify(lowerLeftShortcuts));
      const depreciationHit=await evaluate(`(()=>{const button=document.querySelector('[data-action=open-depreciation-report]'),r=button.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-action]')?.dataset.action||'';})()`);
      assert.equal(depreciationHit,'open-depreciation-report','real touch on the seventh mascot must not hit an overlapping legacy avatar');
      const reportLayout=await evaluate(`(()=>{const r=document.querySelector('[data-action=open-payment-ledger]'),m=document.querySelector('.chat-main-provisions-shortcut'),b=document.querySelector('.chat-message--external-provisions .chat-bubble');if(!r)return null;const rr=r.getBoundingClientRect(),mr=m.getBoundingClientRect(),br=b.getBoundingClientRect(),i=r.querySelector('img');return {x:rr.x,y:rr.y,right:rr.right,bottom:rr.bottom,width:rr.width,height:rr.height,mascotBottom:mr.bottom,cardLeft:br.x,external:!b.contains(r),image:i.naturalWidth>0,fill:getComputedStyle(r).backgroundColor};})()`);
      assert.ok(reportLayout, 'novo relatório acessível na tela inicial');
      assert.ok(reportLayout.external&&reportLayout.y>=reportLayout.mascotBottom+4&&reportLayout.right<=reportLayout.cardLeft-4,JSON.stringify(reportLayout));
      assert.ok(reportLayout.width>=44&&reportLayout.height>=44&&reportLayout.x>=0&&reportLayout.image);
      assert.equal(reportLayout.fill,'rgb(0, 13, 75)');
      const holerite = await evaluate(`(() => {
        const button = document.querySelector('[data-action=open-holerite-report]');
        const r = button.getBoundingClientRect(), neighbor = button.previousElementSibling.getBoundingClientRect();
        const image = button.querySelector("img"), label = button.querySelector("span");
        return { x: r.x, y: r.y, right: r.right, width: r.width, height: r.height, neighborX: neighbor.x, neighborBottom: neighbor.bottom, imageLoaded: image?.naturalWidth > 0,
          labelBelow: label?.getBoundingClientRect().top >= image?.getBoundingClientRect().bottom,
          red: getComputedStyle(button).backgroundColor === getComputedStyle(document.querySelector(".chat-main-cargos-shortcut")).backgroundColor };
      })()`);
      assert.ok(holerite.width >= 44 && holerite.height >= 44 && holerite.right <= width);
      assert.ok(Math.abs(holerite.x - holerite.neighborX) < 1 && holerite.y >= holerite.neighborBottom + 8);
      assert.ok(holerite.imageLoaded && holerite.labelBelow && holerite.red, JSON.stringify(holerite));
      await clickAt({ x: holerite.x + holerite.width / 2, y: holerite.y + holerite.height / 2 });
      const payslip = await evaluate(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.hr-payslip-date-count')?.textContent.includes('50%'); i++)
          await new Promise(resolve => setTimeout(resolve, 25));
        const toggle = document.querySelector('[data-action=toggle-payslip-date]');
        const count = toggle.querySelector('.hr-payslip-date-count').textContent;
        const collapsed = toggle.getAttribute('aria-expanded');
        toggle.click();
        const cards = [...document.querySelectorAll('.hr-gallery-card--payslip')];
        const colors = cards.map(card => getComputedStyle(card).backgroundColor);
        const content = toggle.closest('.hr-gallery-content');
        const overflow = content.scrollWidth > content.clientWidth || cards.some(card => card.scrollWidth > card.clientWidth + 1);
        const overlay = toggle.closest('.hr-gallery-overlay');
        const title = overlay.querySelector('h1').textContent;
        const original = overlay.querySelector('[data-action=open-payslip-date]');
        const signed = overlay.querySelector('[data-action=open-signed-payslip-date]');
        const signedRect = signed.getBoundingClientRect();
        const signedAtRight = original.nextElementSibling === signed && signed.offsetLeft > original.offsetLeft;
        const signedReachable = document.elementFromPoint(signedRect.x + signedRect.width / 2, signedRect.y + signedRect.height / 2)?.closest('button') === signed;
        const green = getComputedStyle(signed.querySelector('svg')).color;
        if (signedReachable) signed.click();
        const date = overlay.parentElement.dataset.signedPdfDate;
        const compact = overlay.offsetWidth <= 880 && overlay.offsetHeight <= 720 && getComputedStyle(overlay).fontSize === '14px';
        const menu = document.querySelector('#app'), wasInert = menu.hasAttribute('inert');
        const blank = overlay.querySelector('[data-action=open-blank-payslips]');
        const blankRect = blank.getBoundingClientRect(), rotated = overlay.parentElement.dataset.reportPortrait === 'true';
        const axis = rotated ? 'top' : 'left';
        const blankInHeader = overlay.querySelector('h1').getBoundingClientRect()[axis] < blankRect[axis]
          && blankRect[axis] < overlay.querySelector('.gallery-refresh-button').getBoundingClientRect()[axis];
        const blankTextColor = getComputedStyle(blank).color;
        const blankReachable = document.elementFromPoint(blankRect.x + blankRect.width / 2, blankRect.y + blankRect.height / 2) === blank;
        blank.click();
        await Promise.resolve();
        const picker = overlay.querySelector('.hr-blank-payslip');
        const list = picker.querySelector('.hr-blank-payslip-list');
        const pickerFits = list.scrollWidth <= list.clientWidth + 1 && picker.scrollWidth <= picker.clientWidth + 1;
        const generate = picker.querySelector('[data-action=generate-blank-payslips]');
        const choices = list.querySelectorAll('input');
        choices[0].click();
        choices[1].click();
        generate.click();
        let preview;
        for (let i = 0; i < 100; i++) {
          preview = document.querySelector('.attachment-preview-dialog[open]');
          if (preview?.querySelectorAll('.attachment-preview-pdf-page canvas').length === 2
            && preview.querySelector('.attachment-preview-pdf')?.getAttribute('aria-busy') === 'false' && !generate.disabled) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const canForward = preview?.querySelector('[data-preview-action=export]:enabled')?.textContent.includes('ENCAMINHAR');
        if (canForward) preview.querySelector('[data-preview-action=export]').click();
        const forwardedBlank = overlay.parentElement.dataset.forwardedPayslip;
        const blankPages = preview?.querySelectorAll('.attachment-preview-pdf-page').length;
        const blankRendered = Boolean(preview?.querySelector('canvas'));
        preview?.querySelector('.attachment-preview-close').click();
        const blankRefocused = document.activeElement === generate;
        const pickerBack = picker.querySelector('.gallery-editor-back');
        pickerBack.click();
        const blankReturn = !picker.isConnected && document.activeElement === blank;
        const close = overlay.querySelector('.report-close-control'), rect = close.getBoundingClientRect();
        const closeReachable = document.elementFromPoint(rect.x + 22, rect.y + 22) === close;
        close.click();
        return { title, wasInert, closeReachable, count, collapsed, colors, overflow, compact, signedAtRight, signedReachable, green, date, blankInHeader, blankTextColor, blankReachable, pickerFits, canForward, forwardedBlank, blankPages, blankRendered, blankRefocused, blankReturn, closed: !overlay.isConnected,
          menuRestored: !menu.hasAttribute('inert') && menu.contains(document.activeElement) };
      })()`, true);
      assert.deepEqual(payslip, { title: 'Relatório de Holerites', wasInert: true, closeReachable: true, count: '1/2 (50%) enviados · 1 pendente', collapsed: 'false',
        colors: ['rgb(214, 239, 220)', 'rgb(251, 225, 226)'], overflow: false, compact: true,
        signedAtRight: true, signedReachable: true, green: 'rgb(32, 102, 56)', date: '2026-11-13',
        blankInHeader: true, blankTextColor: 'rgb(18, 60, 104)', blankReachable: true, pickerFits: true, canForward: true, forwardedBlank: 'Holerites-em-branco.pdf application/pdf', blankPages: 2, blankRendered: true, blankRefocused: true, blankReturn: true, closed: true, menuRestored: true });
      const ganttShortcut = await evaluate(`(() => {
        const button = document.querySelector('[data-action=open-stage-gantt]');
        const r = button.getBoundingClientRect(), holerite = button.previousElementSibling.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, aligned: r.x === holerite.x && r.y >= holerite.bottom + 8,
          label: button.textContent, hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === button };
      })()`);
      assert.ok(ganttShortcut.aligned && ganttShortcut.hit && ganttShortcut.label === 'GANTT', JSON.stringify(ganttShortcut));
      await clickAt(ganttShortcut);
      const gantt = await evaluate(`(() => {
        const report = document.querySelector('.gantt-overlay'), scroll = report.querySelector('.gantt-scroll');
        const order = [...report.querySelectorAll('.gantt-row--stage .gantt-name')].map(node => node.textContent);
        const firstStage = report.querySelector('.gantt-row--stage');
        const stage = [...report.querySelectorAll('.gantt-row--stage')].find(row => row.querySelector('.gantt-name').textContent === 'FUNDAÇÃO');
        const collapsed = !report.querySelector('.gantt-row--activity');
        const toggle = stage.querySelector('button[aria-expanded]');
        toggle.click();
        const child = stage.nextElementSibling, label = stage.querySelector('.gantt-label');
        const bounds = report.querySelector('[role=dialog]').getBoundingClientRect();
        const axis = report.dataset.reportPortrait === 'true' ? 'y' : 'x';
        const before = label.getBoundingClientRect()[axis];
        const currentStageVisible = firstStage.querySelector('.gantt-bar').getBoundingClientRect()[axis] < bounds[axis === 'y' ? 'bottom' : 'right'];
        const initialScroll = scroll.scrollLeft;
        scroll.scrollLeft = 160;
        const result = {
          order, collapsed, childName: child.querySelector('.gantt-name').textContent,
          colors: [stage, child].map(row => getComputedStyle(row.querySelector('.gantt-bar')).backgroundColor),
          currentStageVisible, moved: scroll.scrollLeft !== initialScroll, sticky: Math.abs(label.getBoundingClientRect()[axis] - before) < 1,
          fits: bounds.x >= 0 && bounds.right <= innerWidth && bounds.y >= 0 && bounds.bottom <= innerHeight,
        };
        report.querySelector('.report-close-control').click();
        return { ...result, closed: report.hidden };
      })()`);
      assert.deepEqual(gantt, { order: ['PINTURA', 'FUNDAÇÃO'], collapsed: true, childName: 'ESCAVAÇÃO', colors: ['rgb(170, 40, 57)', 'rgb(36, 114, 58)'],
        currentStageVisible: true, moved: true, sticky: true, fits: true, closed: true });
      const mascotFit=await evaluate(`(()=>{return [...document.querySelectorAll('.chat-message--external-provisions > button,.chat-message--external-cargos > button,.chat-main-commercial-shortcuts > button')].filter(b=>b.querySelector('img')).map(b=>{const i=b.querySelector('img'),r=b.getBoundingClientRect(),q=i.getBoundingClientRect(),s=getComputedStyle(i);return {action:b.dataset.action,top:r.top,source:i.naturalWidth,fit:s.objectFit,blend:s.mixBlendMode,transform:s.transform,inside:q.left>=r.left&&q.right<=r.right&&q.top>=r.top&&q.bottom<=r.bottom,fill:getComputedStyle(b).backgroundColor};});})()`);
      assert.equal(mascotFit.length,25);
      const commercialTop=await evaluate(`(()=>{const nav=document.querySelector('nav[aria-label="Relatórios comerciais"]'),bubble=document.querySelector('[data-reply-id=group_pending]').closest('.chat-bubble'),blue=document.querySelector('.chat-main-provisions-shortcut');const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};return nav?{row:rect(nav),bubble:rect(bubble),blue:rect(blue),external:!bubble.contains(nav),buttons:[...nav.querySelectorAll('button')].map(b=>({action:b.dataset.action,...rect(b)}))}:null;})()`);
      assert.ok(commercialTop,'os quatro mascotes comerciais devem ter uma faixa acima do menu');
      assert.equal(commercialTop.external,true);
      assert.deepEqual(commercialTop.buttons.map(b=>b.action),['open-commercial-receipts','open-commercial-milestones','open-commercial-documents','open-sac-pathologies']);
      assert.ok(commercialTop.row.bottom+8<=commercialTop.bubble.y,'o cartão branco desce para abrir espaço à faixa');
      assert.ok(Math.abs(commercialTop.buttons[0].x-commercialTop.blue.x-56)<=1,'primeiro laranja deslocado uma casa para a direita');
      assert.ok(Math.abs(commercialTop.buttons[0].y-commercialTop.blue.y)<=1,'provisões e laranjas na mesma faixa');
      assert.ok(Math.abs(shortcuts[1].y-layout.p.y)<=1,'Sicoob na vaga anterior, alinhada a Pendências');
      const sicoobFit = await evaluate(`(async () => {
        const button = document.querySelector('[data-action="open-sicoob-transaction-report"]');
        const hit = button.getBoundingClientRect();
        if (document.elementFromPoint(hit.x + hit.width / 2, hit.y + hit.height / 2)?.closest('button') !== button) return null;
        button.click();
        await new Promise(requestAnimationFrame);
        const report = document.querySelector('.sicoob-transaction-overlay');
        const content = report.querySelector('.ddr-content');
        const dialog = report.querySelector('[role="dialog"]').getBoundingClientRect();
        const table = report.querySelector('.sicoob-transaction-table');
        const summary = report.querySelector('.sicoob-transaction-summary');
        const tableBounds = table.getBoundingClientRect();
        const receipt = report.querySelector('.sicoob-transaction-receipt').getBoundingClientRect();
        const pencil = report.querySelector('.sicoob-transaction-link-pencil');
        const pencilBounds = pencil.getBoundingClientRect();
        const x = pencilBounds.x + pencilBounds.width / 2;
        const y = pencilBounds.y + pencilBounds.height / 2;
        const fit = {
          visible: !report.hidden && dialog.width > 0 && dialog.height > 0,
          portrait: report.dataset.reportPortrait,
          text: report.querySelector('tbody tr')?.textContent,
          transactionType: report.querySelector('tbody tr')?.cells[2].textContent,
          columns: [...table.querySelectorAll('th')].map(th => th.textContent),
          receiptSize: Math.min(receipt.width, receipt.height),
          pencilSize: Math.min(pencilBounds.width, pencilBounds.height),
          pencilHit: { x, y, hit: document.elementFromPoint(x, y)?.closest('button') === pencil },
          linkedOrder: report.querySelector('.sicoob-transaction-link').textContent,
          fits: content.clientHeight > 70 && content.scrollWidth <= content.clientWidth + 1,
          fullWidth: Math.abs(table.offsetWidth - content.clientWidth) <= 1
            && Math.abs(summary.offsetWidth - content.clientWidth) <= 1,
          edgesVisible: tableBounds.left >= dialog.left - 1 && tableBounds.right <= dialog.right + 1
            && (report.dataset.reportPortrait !== 'true'
              || (tableBounds.top >= dialog.top - 1 && tableBounds.bottom <= dialog.bottom + 1)),
        };
        return fit;
      })()`, true);
      if(width===390&&!pwa&&process.env.SICOOB_REPORT_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.SICOOB_REPORT_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      assert.ok(sicoobFit?.visible && sicoobFit.fits, JSON.stringify(sicoobFit));
      assert.ok(sicoobFit.fullWidth && sicoobFit.edgesVisible, 'Sicoob uses the full available width behind the arrows, with both edges visible: '+JSON.stringify(sicoobFit));
      assert.equal(sicoobFit.portrait, String(width < 844));
      assert.deepEqual(sicoobFit.columns, ['Data', 'Recebedor', 'Tipo', 'Contas e referência', 'Valor', 'VINCULAÇÃO']);
      assert.ok(sicoobFit.receiptSize >= 44 && sicoobFit.pencilSize >= 44 && sicoobFit.pencilHit.hit, JSON.stringify(sicoobFit));
      assert.equal(sicoobFit.linkedOrder, 'ID 11');
      assert.match(sicoobFit.text, /Loja Exemplo.*1\.250,99/);
      assert.equal(sicoobFit.transactionType, 'Pix');
      await clickAt(sicoobFit.pencilHit);
      const pickerFit = await evaluate(`(async () => {
        await new Promise(requestAnimationFrame);
        const report = document.querySelector('.sicoob-transaction-overlay');
        const picker = report.querySelector('.dda-provision-dialog');
        if (!picker) return null;
        const list = picker.querySelector('.dda-provision-options');
        const options = [...list.children];
        const search = picker.querySelector('.dda-provision-search');
        const cancel = picker.querySelector('.gallery-record-dialog-buttons button');
        const submit = picker.querySelector('.dda-provision-save');
        const { x, y, width, height } = cancel.getBoundingClientRect();
        const point = { x: x + width / 2, y: y + height / 2 };
        const listBounds = list.getBoundingClientRect();
        const inList = option => {
          const r = option.getBoundingClientRect();
          return r.left >= listBounds.left - 1 && r.right <= listBounds.right + 1
            && r.top >= listBounds.top - 1 && r.bottom <= listBounds.bottom + 1;
        };
        const firstOptionVisible = inList(options[0]);
        list.scrollTop = list.scrollHeight;
        const lastOptionReachable = inList(options.at(-1));
        list.scrollTop = 0;
        return {
          bounds: [picker, list, search, cancel, submit].map(element => {
            const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
            return { left, right, top, bottom, width, height };
          }),
          cancelHit: { ...point, hit: document.elementFromPoint(point.x, point.y)?.closest('button') === cancel },
          ids: options.map(option => option.querySelector('input').value),
          starred: options.map(option => Boolean(option.querySelector('.dda-provision-star'))),
          checked: picker.querySelector('input:checked')?.value,
          currentDisabled: submit.disabled,
          firstOptionVisible,
          lastOptionReachable,
        };
      })()`, true);
      assert.ok(pickerFit?.cancelHit.hit && pickerFit.bounds.every(r => r.width > 0 && r.height > 0
        && r.left >= -1 && r.right <= width + 1 && r.top >= -1 && r.bottom <= 845),
        `Sicoob picker ${width}/${pwa}: ${JSON.stringify(pickerFit)}`);
      assert.ok(pickerFit.firstOptionVisible && pickerFit.lastOptionReachable, JSON.stringify(pickerFit));
      assert.deepEqual(pickerFit.ids, ['14', '13', '12', '11']);
      assert.deepEqual(pickerFit.starred, [true, true, true, false]);
      assert.equal(pickerFit.checked, '11');
      assert.equal(pickerFit.currentDisabled, true);
      const selected = await evaluate(`(() => {
        const dialog = document.querySelector('.dda-provision-dialog');
        dialog.querySelector('input[value="14"]').click();
        return {
          ids: [...dialog.querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value),
          canSubmit: !dialog.querySelector('.dda-provision-save').disabled,
        };
      })()`);
      assert.deepEqual(selected, { ids: ['14', '11'], canSubmit: true });
      if (width === 390 && !pwa && process.env.SICOOB_ORDER_LINK_SCREENSHOT) {
        const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
        writeFileSync(process.env.SICOOB_ORDER_LINK_SCREENSHOT, Buffer.from(shot.data, 'base64'));
      }
      await clickAt(pickerFit.cancelHit);
      const sicoobCanceled = await evaluate(`(() => {
        const report = document.querySelector('.sicoob-transaction-overlay');
        const pencil = report.querySelector('.sicoob-transaction-link-pencil');
        return {
          reportVisible: !report.hidden,
          pickerClosed: !report.querySelector('.dda-provision-dialog'),
          focusRestored: document.activeElement === pencil,
          linkedOrder: pencil.parentElement.textContent,
        };
      })()`);
      assert.deepEqual(sicoobCanceled, { reportVisible: true, pickerClosed: true, focusRestored: true, linkedOrder: 'ID 11' });
      assert.equal(await evaluate(`(() => {
        const report = document.querySelector('.sicoob-transaction-overlay');
        report.querySelector('.report-close-control').click();
        return report.hidden;
      })()`), true);
      assert.ok(commercialTop.buttons.every((b,i)=>b.width>=44&&b.height>=44&&Math.abs(b.y-commercialTop.row.y)<=1&&b.x>=0&&b.right<=width&&(!i||b.x>=commercialTop.buttons[i-1].right+8)),JSON.stringify(commercialTop));
      const pinkActions=mascotFit.filter(m=>['open-cargos-table','open-attendance-summary','open-stage-progress','open-supplier-payroll-report','open-trancid-report','open-contractor-control-report','open-holerite-report','open-stage-gantt'].includes(m.action));
      assert.deepEqual(pinkActions.map(m=>m.action),['open-cargos-table','open-attendance-summary','open-stage-progress','open-supplier-payroll-report','open-trancid-report','open-contractor-control-report','open-holerite-report','open-stage-gantt']);
      assert.ok(pinkActions.every((mascot,i)=>!i||Math.abs(mascot.top-pinkActions[i-1].top-56)<=1),'the remaining pink shortcuts are evenly spaced');
      assert.ok(pinkActions.filter(m=>m.action!=='open-stage-progress').every(m=>m.fill==='rgb(207, 117, 122)'),'new contractor button preserves its neighboring pink report backgrounds');
      assert.ok(mascotFit.every(m=>m.source>=256&&m.fit==='contain'&&m.blend==='normal'&&m.transform==='none'&&m.inside),'sharp full-body mascots without cropping or color blending: '+JSON.stringify(mascotFit));
      assert.ok(mascotFit.filter(m=>m.action.startsWith('open-commercial-')||m.action==='open-sac-pathologies').every(m=>m.fill==='rgb(173, 62, 8)'),'orange fills remain uniform');
      assert.equal(mascotFit.find(m=>m.action==='open-task-association-report')?.fill,'rgb(97, 140, 37)');
      const rhidPosition=await evaluate(`(()=>{
        const rhid=document.querySelector('.chat-main-rhid-shortcut'), red=document.querySelector('.chat-main-cargos-shortcut');
        const r=rhid.getBoundingClientRect(),c=red.getBoundingClientRect();
        return {above:r.bottom<c.top,aligned:Math.abs(r.left-c.left)<1,label:rhid.textContent,
          hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===rhid};
      })()`);
      assert.deepEqual(rhidPosition,{above:true,aligned:true,label:'RHID',hit:true});
      const payrollShortcut = await evaluate(`(() => {
        const shortcut = document.querySelector('[data-action="open-pending-payroll-links"]');
        const rect = shortcut.getBoundingClientRect();
        const rhid = document.querySelector('.chat-main-rhid-shortcut').getBoundingClientRect();
        const cargos = document.querySelector('.chat-main-cargos-shortcut').getBoundingClientRect();
        return { x: rect.x + 22, y: rect.y + 22, width: rect.width, height: rect.height,
          aligned: Math.abs(rect.x - rhid.x) <= 1, between: rhid.bottom < rect.y && rect.bottom < cargos.y,
          hit: document.elementFromPoint(rect.x + 22, rect.y + 22)?.closest('button') === shortcut };
      })()`);
      assert.ok(payrollShortcut.aligned && payrollShortcut.between && payrollShortcut.hit
        && payrollShortcut.width === 44 && payrollShortcut.height === 44, JSON.stringify(payrollShortcut));
      await clickAt(payrollShortcut);
      const payrollFit = await evaluate(`(async () => {
        await new Promise(requestAnimationFrame);
        const panel = document.querySelector('[data-pending-payroll-links]');
        const card = panel.querySelector('.payroll-links-card');
        const bounds = panel.getBoundingClientRect();
        const edit = card.querySelector('[data-payroll-action="edit"]');
        edit.click();
        await new Promise(requestAnimationFrame);
        const search = panel.querySelector('[role="combobox"][aria-label="Fornecedor"]');
        search.focus();
        search.value = 'ana';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        const option = panel.querySelector('.sfs-popup:not([hidden]) [role="option"]');
        const rect = option.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, verticalFit: bounds.top >= 0 && bounds.bottom <= innerHeight,
          overflow: card.scrollWidth > card.clientWidth + 1, label: option.textContent,
          x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === option };
      })()`, true);
      assert.ok(payrollFit.left >= 0 && payrollFit.right <= width && payrollFit.verticalFit
        && !payrollFit.overflow && payrollFit.hit && payrollFit.label === 'Ána Alves', JSON.stringify(payrollFit));
      await clickAt(payrollFit);
      assert.equal(await evaluate(`document.querySelector('[data-pending-payroll-links] select[name="sheet"]')?.options[1]?.textContent`), 'IDFOLHA 28 · 11/2026 (mês atual)');
      const draftLayout = await evaluate(`(() => {
        const panel = document.querySelector('[data-pending-payroll-links]');
        for (const [name, value] of [['sheet', '28'], ['paymentType', 'SALÁRIO']]) {
          const select = panel.querySelector('select[name="' + name + '"]');
          select.value = value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        panel.querySelector('[data-payroll-action="partial"]').click();
        const amount = panel.querySelector('input[name="amount"]');
        amount.value = '10,23';
        amount.dispatchEvent(new Event('input', { bubbles: true }));
        panel.querySelector('[data-payroll-action="add"]').click();
        const row = panel.querySelector('[data-payroll-draft] li');
        const rect = row.getBoundingClientRect();
        return { hasSupplier: row.textContent.includes('Ána Alves'), hasAmount: row.querySelector('input').value === '10,23',
          fits: rect.left >= 0 && rect.right <= innerWidth && row.scrollWidth <= row.clientWidth + 1,
          confirm: !panel.querySelector('[data-payroll-action="confirm"]').disabled };
      })()`);
      assert.deepEqual(draftLayout, { hasSupplier: true, hasAmount: true, fits: true, confirm: true });
      await evaluate(`document.querySelector('[data-payroll-action="close"]').click()`);
      if (width === 320) {
        await send('Emulation.setDeviceMetricsOverride', {width,height:520,deviceScaleFactor:1,mobile:false}, sessionId);
        const compactPayroll = await evaluate(`(async () => {
          document.querySelector('[data-action="open-pending-payroll-links"]').click();
          await new Promise(requestAnimationFrame);
          const panel = document.querySelector('[data-pending-payroll-links]');
          panel.querySelector('[data-payroll-action="edit"]').click();
          await new Promise(requestAnimationFrame);
          const search = panel.querySelector('[role="combobox"][aria-label="Fornecedor"]');
          search.focus();
          const option = panel.querySelector('.sfs-popup:not([hidden]) [role="option"]:last-child');
          const rect = option.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === option;
          panel.querySelector('[data-payroll-action="close"]').click();
          return { height: rect.height, hit };
        })()`, true);
        assert.deepEqual(compactPayroll, { height: 44, hit: true }, 'short phone still allows choosing a supplier');
        await send('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:false}, sessionId);
      }
      await evaluate(`document.querySelector('.chat-main-rhid-shortcut').click()`);
      const rhidDayNav=await evaluate(`(()=>{
        const report=document.querySelector("[data-rhid-mascot-report]");
        const nav=report.querySelector(".chat-rhid-date-navigation");
        const [prev,next]=[...nav.querySelectorAll("button")].map(button=>button.getBoundingClientRect());
        const date=nav.querySelector("time"), label=date.getBoundingClientRect();
        const filters=report.querySelector(".chat-rhid-mascot__filters").getBoundingClientRect();
        return {date:date.textContent, ordered:prev.right<=label.left&&label.right<=next.left,
          above:nav.getBoundingClientRect().bottom<=filters.top, fits:prev.left>=report.getBoundingClientRect().left&&next.right<=report.getBoundingClientRect().right,
          touch:[prev,next].every(r=>r.width>=44&&r.height>=44)};
      })()`);
      assert.deepEqual(rhidDayNav,{date:"09/11/2026",ordered:true,above:true,fits:true,touch:true});
      await evaluate(`document.querySelector("[data-action=rhid-mascot-period]").click()`);
      assert.equal(await evaluate(`!document.querySelector("[data-rhid-mascot-report] .chat-rhid-date-navigation")`),true);
      const rhidFit=await evaluate(`(()=>{
        const report=document.querySelector('.chat-rhid-mascot'), transcript=document.querySelector('.chat-transcript');
        const composer=document.querySelector('.chat-composer'), adjusted=report.querySelector('.chat-rhid-attendance-card__cluster--added');
        const mismatch=report.querySelector('.chat-rhid-attendance-card--presence-mismatch');
        const pending=report.querySelector('.chat-rhid-attendance-card--presence-pending');
        const body=report.querySelector('.chat-rhid-mascot__body'), shell=report.closest('.chat-shell');
        const frame=report.getBoundingClientRect(), home=shell.getBoundingClientRect();
        return {noOverflow:body.scrollWidth<=body.clientWidth+1, color:getComputedStyle(adjusted).backgroundColor,
          mismatch:getComputedStyle(mismatch).backgroundColor,pending:getComputedStyle(pending).backgroundColor,
          homePreserved:!!transcript.querySelector('.chat-main-rhid-shortcut')&&composer.offsetHeight>0,
          panelInset:frame.top>home.top&&frame.bottom<home.bottom&&frame.left>home.left&&frame.right<home.right,
          homeInert:transcript.inert&&composer.inert, dates:report.querySelectorAll('input[type=date]').length,
          datesFit:[...report.querySelectorAll('input[type=date]')].every(input=>input.getBoundingClientRect().right<=report.getBoundingClientRect().right)};
      })()`);
      assert.deepEqual(rhidFit,{noOverflow:true,color:'rgb(185, 228, 246)',mismatch:'rgb(255, 240, 223)',
        pending:'rgb(255, 247, 207)',homePreserved:true,panelInset:true,homeInert:true,dates:2,datesFit:true});
      const confirmed=await evaluate(`(()=>{
        const report=document.querySelector('.chat-rhid-mascot');
        const card=[...report.querySelectorAll('.chat-rhid-attendance-card')].find(node=>node.querySelector('h3').textContent.startsWith('Fornecedor de teste 3'));
        const title=card.querySelector('h3'), badge=card.querySelector('.chat-rhid-mascot__comparison');
        const badgeRect=badge.getBoundingClientRect(), row=card.querySelector('.chat-rhid-attendance-card__person').getBoundingClientRect();
        return {heading:title.textContent, fullTitleVisible:title.scrollWidth<=title.clientWidth+1,
          cardFill:getComputedStyle(card).backgroundColor, badgeText:badge.textContent,
          badgeFill:getComputedStyle(badge).backgroundColor, onRight:Math.abs(badgeRect.right-row.right)<1,
          oldDescription:!!card.querySelector('p.chat-rhid-mascot__registration')};
      })()`);
      assert.deepEqual(confirmed,{heading:'Fornecedor de teste 3 (Servente de pedreiro - 004 - Edifício de exemplo/Imóvel de teste)',
        fullTitleVisible:true,cardFill:'rgb(231, 246, 235)',badgeText:'Presente no Descritivo',
        badgeFill:'rgb(207, 237, 217)',onRight:true,oldDescription:false});
      if(width===390&&!pwa&&process.env.RHID_MASCOT_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.RHID_MASCOT_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      assert.equal(await evaluate(`!document.querySelector('[data-rhid-mascot-report]') &&
        !document.querySelector('.chat-composer').inert && document.activeElement.matches('.chat-main-rhid-shortcut')`),true);
      if(width===390&&!pwa){
        const edge=await evaluate(`(()=>{
          document.querySelector('.chat-main-rhid-shortcut').click();
          const {left,top}=document.querySelector('.chat-rhid-mascot-backdrop').getBoundingClientRect();
          return {x:left+5,y:top+30};
        })()`);
        await send('Input.dispatchMouseEvent',{type:'mousePressed',...edge,button:'left',clickCount:1},sessionId);
        await send('Input.dispatchMouseEvent',{type:'mouseReleased',...edge,button:'left',clickCount:1},sessionId);
        assert.equal(await evaluate(`!document.querySelector('[data-rhid-mascot-report]')`),true);
      }
      await evaluate(`document.querySelector('[data-action=open-payment-ledger]').click()`);
      assert.equal(await evaluate('window.reportOpened'),1);
      if(width<844){
        assert.equal(await evaluate('window.reportLoads'),1,'vertical abre o relatório imediatamente');
        assert.equal(await evaluate(`document.querySelector('.pl-orientation').hidden`),true);
        assert.equal(await evaluate(`document.querySelector('.pl-report').hidden`),false);
        const landscape=width===320?{width:568,height:320}:width===768?{width:1024,height:768}:{width:844,height:390};
        await send('Emulation.setDeviceMetricsOverride',{...landscape,deviceScaleFactor:1,mobile:false},sessionId);
      }
      let loaded=false;for(let n=0;n<80&&!loaded;n++){loaded=await evaluate(`document.querySelectorAll('.pl-table tbody tr').length===10&&document.querySelector('.pl-overlay').dataset.reportPortrait==='false'`);if(!loaded)await delay(100);}
      assert.ok(loaded,'horizontal carrega relatório real');
      assert.equal(await evaluate('window.reportLoads'),1);
      assert.equal(await evaluate(`document.querySelector('.pl-table [data-column="supplierTotal"]').textContent.includes('543,23')`),true);
      const modal=await evaluate(`(()=>{const p=document.querySelector('.pl-dialog').getBoundingClientRect();return {x:p.x,right:p.right,y:p.y,bottom:p.bottom,overflow:document.documentElement.scrollWidth>innerWidth+1};})()`);
      assert.ok(modal.x>=8&&modal.right<=await evaluate('innerWidth')-8&&!modal.overflow,JSON.stringify(modal));
      assert.equal(await evaluate(`(()=>{const p=document.querySelector('.pl-dialog').getBoundingClientRect(),h=document.querySelector('.pl-table thead').getBoundingClientRect();return h.top>=p.top&&h.bottom<p.bottom;})()`),true,'cabeçalho da tabela visível sem rolar o relatório na horizontal');
      const fit=await evaluate(`(()=>{const panel=document.querySelector('.pl-dialog:not(.gm-dialog)'),p=panel.getBoundingClientRect(),f=[...panel.querySelectorAll('.pl-dates,.pl-filter')].map(n=>n.getBoundingClientRect()),s=panel.querySelector('.pl-table-scroll'),t=panel.querySelector('.pl-table'),logo=panel.querySelector('.pl-logo');return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:s.scrollWidth<=s.clientWidth+1,top:p.top,bottom:p.bottom,vh:innerHeight,logo:logo?.naturalWidth>0,red:getComputedStyle(t.querySelector('[data-column=supplierTotal]')).color,bold:getComputedStyle(t.querySelector('[data-column=total]')).fontWeight};})()`);
      assert.ok(fit.aligned&&fit.fits&&fit.logo,JSON.stringify(fit));
      if(await evaluate('innerHeight<=500'))assert.ok(fit.top<=1&&fit.bottom>=fit.vh-1,'relatório ocupa altura toda');
      assert.equal(fit.red,'rgb(255, 0, 0)'); assert.ok(Number(fit.bold)>=700);
      const dateFits=await evaluate(`(()=>{const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');return [...document.querySelectorAll('.pl-overlay:not([hidden]) .pl-date-display')].map(n=>{n.value='02/10/2026';const s=getComputedStyle(n);ctx.font=s.font;return {text:ctx.measureText(n.value).width,available:n.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),font:s.font,width:innerWidth};});})()`);
      assert.ok(dateFits.every(n=>n.text<=n.available),'datas dd/mm/yyyy preenchidas cabem integralmente: '+JSON.stringify(dateFits));
      await evaluate(`document.querySelector('.pl-date-display').focus()`);
      for(let tab=0;tab<2;tab++)for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9},sessionId);
      assert.equal(await evaluate(`document.activeElement.dataset.dateDisplay`),'endDate','Tab segue para a próxima data sem parada invisível');
      await evaluate(`document.querySelector('.pl-filter .sfs-arrow').click()`);
      const dropdown=await evaluate(`(()=>{const p=document.querySelector('.pl-filter .sfs-popup'),l=p.querySelector('.sfs-list'),o=[...l.children],r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:o.filter(x=>{const q=x.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(dropdown.placement,'expanded');assert.ok(dropdown.visible>=7,JSON.stringify(dropdown));
      await evaluate(`document.querySelector('.pl-filter .sfs-arrow').click()`);
      await evaluate(`document.querySelector('.pl-table td').click()`);
      assert.equal(await evaluate(`document.querySelector('.pl-overlay').hidden`),false,'clicar dentro preserva popup');
      if(width===390&&!pwa&&process.env.PAYMENT_LEDGER_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.PAYMENT_LEDGER_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.pl-overlay').hidden`),true,'clique fora fecha popup');
      const management=await evaluate(`(()=>{const m=document.querySelector('.chat-main-management-shortcut'),p=document.querySelector('[data-action=open-payment-ledger]'),b=document.querySelector('.chat-message--external-provisions .chat-bubble');const r=m.getBoundingClientRect(),q=p.getBoundingClientRect();return {external:!b.contains(m),x:r.x,right:r.right,y:r.y,bottom:q.bottom,fill:getComputedStyle(m).backgroundColor,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(management.external&&management.x>=0&&management.y>=management.bottom+4&&management.image,JSON.stringify(management));
      assert.equal(management.fill,'rgb(0, 13, 75)');
      await evaluate(`document.querySelector('.chat-main-management-shortcut').click()`);
      let managementReady=false;for(let n=0;n<80&&!managementReady;n++){managementReady=await evaluate(`document.querySelectorAll('.gm-table').length===7`);if(!managementReady)await delay(100);}
      assert.ok(managementReady,'novo relatório gerencial abre suas sete tabelas');
      const managementFit=await evaluate(`(()=>{const p=document.querySelector('.gm-dialog').getBoundingClientRect(),c=document.querySelector('.gm-content'),f=[...document.querySelectorAll('.gm-filters>.pl-filter,.gm-filters>.pl-dates')].map(n=>n.getBoundingClientRect());return {tables:[...document.querySelectorAll('.gm-table')].every(n=>{const r=n.getBoundingClientRect();return r.left>=p.left&&r.right<=p.right;}),aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),noOverflow:c.scrollWidth<=c.clientWidth+1,logo:document.querySelector('.gm-logo img').naturalWidth>0,paidColor:getComputedStyle(document.querySelector('.gm-money[data-column=paid]')).color,bold:getComputedStyle(document.querySelector('.gm-section-title')).fontWeight,month:document.querySelector('.gm-period-filter:nth-child(2) .sfs-trigger').value};})()`);
      assert.ok(managementFit.tables&&managementFit.aligned&&managementFit.noOverflow&&managementFit.logo,JSON.stringify(managementFit));
      assert.equal(await evaluate(`(()=>{const r=document.querySelector('.gm-dialog').getBoundingClientRect();return r.top<=1&&r.bottom>=innerHeight-1;})()`),true,'resumo gerencial ocupa toda a altura também no tablet/PC');
      assert.equal(managementFit.paidColor,'rgb(7, 94, 48)');assert.ok(Number(managementFit.bold)>=700);assert.equal(managementFit.month,'Outubro');
      await evaluate(`document.querySelector('.gm-period-filter:nth-child(2) .sfs-arrow').click()`);
      const gmDropdown=await evaluate(`(()=>{const p=document.querySelector('.gm-period-filter:nth-child(2) .sfs-popup'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(gmDropdown.placement,'expanded');assert.ok(gmDropdown.visible>=7,JSON.stringify(gmDropdown));
      await evaluate(`document.querySelector('.gm-period-filter:nth-child(2) .sfs-arrow').click()`);
      if(width===390&&!pwa&&process.env.MANAGEMENT_REPORT_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.MANAGEMENT_REPORT_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.gm-overlay').hidden`),true,'clique fora fecha novo relatório');
      await evaluate(`document.querySelector('[data-action=open-provision-report]').click()`);
      let provisionReady=false;for(let n=0;n<80&&!provisionReady;n++){provisionReady=await evaluate(`document.querySelectorAll('.pr-table').length===3`);if(!provisionReady)await delay(100);}
      assert.ok(provisionReady,'segundo mascote abre as três tabelas de provisões');
      const provisionFit=await evaluate(`(()=>{const c=document.querySelector('.pr-content'),f=[...document.querySelectorAll('.pr-filters .pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.pr-dialog').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,logo:document.querySelector('.pr-logo img').naturalWidth>0,columns:document.querySelector('[data-section=provisions] thead tr:last-child').children.length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,status:document.querySelector('.pr-filters [name=paymentStatus]').value};})()`);
      assert.ok(provisionFit.aligned&&provisionFit.fits&&provisionFit.logo&&provisionFit.fullHeight,JSON.stringify(provisionFit));
      assert.equal(provisionFit.columns,8);assert.equal(provisionFit.status,'PAGAMENTO PREVISTO');
      await evaluate(`document.querySelector('.pr-filters .sfs-arrow[aria-label="Abrir opções de FORNECEDOR"]').click()`);
      const provisionDropdown=await evaluate(`(()=>{const p=document.querySelector('.pr-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(provisionDropdown.placement,'expanded');assert.ok(provisionDropdown.visible>=7,JSON.stringify(provisionDropdown));
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.pr-overlay').hidden`),true,'clique fora fecha provisões');
      await evaluate(`document.querySelector('[data-action=open-order-validation-report]').click()`);
      let validationReady=false;for(let n=0;n<80&&!validationReady;n++){validationReady=await evaluate(`document.querySelectorAll('.ov-table tbody tr[data-id]').length===12`);if(!validationReady)await delay(100);}
      assert.ok(validationReady,'quinto mascote abre a validação dos pedidos');
      const validationFit=await evaluate(`(()=>{const c=document.querySelector('.ov-content'),f=[...document.querySelectorAll('.ov-filters>.pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.ov-dialog').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,logo:document.querySelector('.ov-logo img').naturalWidth>0,columns:document.querySelector('[data-section=orders] thead tr:last-child').children.length,cards:document.querySelectorAll('.ov-card').length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,status:document.querySelector('.ov-filters [name=status]').value};})()`);
      assert.ok(validationFit.aligned&&validationFit.fits&&validationFit.logo&&validationFit.fullHeight,JSON.stringify(validationFit));
      assert.equal(validationFit.columns,8);assert.equal(validationFit.cards,6);assert.equal(validationFit.status,'PENDENTE AUDITORIA');
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.ov-cards')).display`),'grid');
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.ov-tag')).color`),'rgb(153, 0, 0)');
      await evaluate(`document.querySelector('.ov-filters .sfs-arrow[aria-label="Abrir opções de ID"]').click()`);
      const validationDropdown=await evaluate(`(()=>{const p=document.querySelector('.ov-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(validationDropdown.placement,'expanded');assert.ok(validationDropdown.visible>=7,JSON.stringify(validationDropdown));
      await evaluate(`(()=>{const s=document.querySelector('.ov-filters select[name=id]');s.value='362';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.equal(await evaluate(`document.querySelectorAll('[data-section=detail]').length`),1);
      assert.equal(await evaluate(`document.querySelectorAll('[data-section=launches] tbody tr').length`),1);
      assert.equal(await evaluate(`document.querySelector('[data-section=alerts]').textContent.toLocaleUpperCase('pt-BR').includes('NOTA FISCAL')`),true);
      if(width===390&&!pwa&&process.env.ORDER_VALIDATION_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.ORDER_VALIDATION_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.ov-overlay').hidden`),true,'clique fora fecha validação');
      await evaluate(`document.querySelector('[data-action=open-attendance-summary]').click()`);
      let attendanceReady=false;for(let n=0;n<80&&!attendanceReady;n++){attendanceReady=await evaluate(`Boolean(document.querySelector('.as-overlay:not([hidden]) .as-daily tbody tr[data-date]'))`);if(!attendanceReady)await delay(100);}
      assert.ok(attendanceReady,'segundo mascote da direita abre a tabela diária de presenças');
      const attendanceFit=await evaluate(`(()=>{const c=document.querySelector('.as-content'),f=[...document.querySelectorAll('.as-filters>.pl-filter,.as-filters>.pl-dates')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.as-dialog').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,columns:document.querySelector('.as-daily thead tr').children.length,cards:document.querySelectorAll('.as-metric').length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,status:document.querySelector('.as-filters [name=supplierStatus]').value};})()`);
      assert.ok(attendanceFit.aligned&&attendanceFit.fits&&attendanceFit.fullHeight,JSON.stringify(attendanceFit));
      assert.equal(attendanceFit.cards,3);assert.equal(attendanceFit.columns,6);assert.equal(attendanceFit.status,'ATIVO');
      await evaluate(`document.querySelector('.as-filters [aria-label="Abrir opções de FORNECEDOR"]').click()`);
      const attendanceDropdown=await evaluate(`(()=>{const p=document.querySelector('.as-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(attendanceDropdown.placement,'expanded');assert.ok(attendanceDropdown.visible>=7,JSON.stringify(attendanceDropdown));
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.as-overlay').hidden`),true,'clique fora fecha presenças');
      await evaluate(`document.querySelector('[data-action=open-stage-progress]').click()`);
      let stageReady=false;for(let n=0;n<80&&!stageReady;n++){stageReady=await evaluate(`document.querySelectorAll('.sp-activities tbody tr').length===12`);if(!stageReady)await delay(100);}
      assert.ok(stageReady,'terceiro mascote da direita abre etapas e atividades');
      const stageFit=await evaluate(`(()=>{const c=document.querySelector('.sp-content'),f=[...document.querySelectorAll('.sp-filters>.pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.sp-dialog').getBoundingClientRect(),s=document.querySelector('.sp-stage-summary').getBoundingClientRect(),d=document.querySelector('.sp-details').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,columns:document.querySelector('.sp-activities thead tr').children.length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,sideBySide:s.right<=d.left+1,logo:document.querySelector('.sp-brand img').naturalWidth>0,status:document.querySelector('.sp-filters [name=status]').value,red:getComputedStyle(document.querySelector('.sp-start')).color,bold:getComputedStyle(document.querySelector('.sp-activities tbody td:nth-child(2)')).fontWeight};})()`);
      assert.ok(stageFit.aligned&&stageFit.fits&&stageFit.fullHeight&&stageFit.sideBySide&&stageFit.logo,JSON.stringify(stageFit));
      assert.equal(stageFit.columns,8);assert.equal(stageFit.status,'ATIVIDADE INICIADA');assert.equal(stageFit.red,'rgb(255, 0, 0)');assert.ok(Number(stageFit.bold)>=700);
      await evaluate(`document.querySelector('.sp-filters [aria-label="Abrir opções de COLABORADOR"]').click()`);
      const stageDropdown=await evaluate(`(()=>{const p=document.querySelector('.sp-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(stageDropdown.placement,'expanded');assert.ok(stageDropdown.visible>=7,JSON.stringify(stageDropdown));
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.sp-overlay').hidden`),true,'clique fora fecha etapas');
      await evaluate(`document.querySelector('[data-action=open-commercial-receipts]').click()`);
      let commercialReady=false;for(let n=0;n<80&&!commercialReady;n++){commercialReady=await evaluate(`document.querySelectorAll('.cr-properties tbody tr').length===13`);if(!commercialReady)await delay(100);}
      assert.ok(commercialReady,'quarto mascote da direita abre relatório comercial');
      const commercialFit=await evaluate(`(()=>{const c=document.querySelector('.cr-content'),f=[...document.querySelectorAll('.cr-filters>.pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.cr-dialog').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,columns:document.querySelector('.cr-properties thead tr').children.length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,logo:document.querySelector('.cr-brand img').naturalWidth>0,cards:document.querySelectorAll('.cr-indicators>.cr-card').length,red:getComputedStyle(document.querySelector('.cr-card[data-tone=danger]')).color,bold:getComputedStyle(document.querySelector('.cr-card>strong')).fontWeight};})()`);
      assert.ok(commercialFit.aligned&&commercialFit.fits&&commercialFit.fullHeight&&commercialFit.logo,JSON.stringify(commercialFit));assert.equal(commercialFit.columns,10);assert.equal(commercialFit.cards,4);assert.equal(commercialFit.red,'rgb(198, 40, 40)');assert.ok(Number(commercialFit.bold)>=700);
      await evaluate(`document.querySelector('.cr-filters [aria-label="Abrir opções de COMPRADOR"]').click()`);
      const commercialDropdown=await evaluate(`(()=>{const p=document.querySelector('.cr-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(commercialDropdown.placement,'expanded');assert.ok(commercialDropdown.visible>=7,JSON.stringify(commercialDropdown));
      await evaluate(`document.querySelector('.cr-filters [aria-label="Abrir opções de COMPRADOR"]').click()`);
      await evaluate(`(()=>{const s=document.querySelector('.cr-filters select[name=contractId]');s.value='10';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.equal(await evaluate(`document.querySelectorAll('.cr-contract').length`),1);assert.equal(await evaluate(`document.querySelectorAll('.cr-payments thead th').length`),8);
      assert.equal(await evaluate(`(()=>{const c=document.querySelector('.cr-content');return c.scrollWidth<=c.clientWidth+1;})()`),true,'detalhe comercial também cabe horizontalmente');
      if(width===390&&!pwa&&process.env.COMMERCIAL_REPORT_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.COMMERCIAL_REPORT_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.cr-overlay').hidden`),true,'clique fora fecha comercial');
      await evaluate(`document.querySelector('[data-action=open-commercial-milestones]').click()`);
      let milestonesReady=false;for(let n=0;n<80&&!milestonesReady;n++){milestonesReady=await evaluate(`document.querySelectorAll('.cm-milestones tbody tr').length===12`);if(!milestonesReady)await delay(100);}
      assert.ok(milestonesReady,'quinto mascote da direita abre últimos andamentos');
      const milestoneColors=await evaluate(`(()=>{const row=document.querySelector('.cm-milestones tbody tr[data-tone=danger]');return {description:getComputedStyle(row.querySelector('.cm-description')).color,buyer:getComputedStyle(row.querySelector('.cm-buyer')).color,due:getComputedStyle(row.querySelector('.cm-days[data-tone=danger]')).color};})()`);
      assert.deepEqual(milestoneColors,{description:'rgb(38, 55, 70)',buyer:'rgb(38, 55, 70)',due:'rgb(180, 35, 24)'},'vencimento não altera a cor normal dos textos da linha');
      const milestonesFit=await evaluate(`(()=>{const c=document.querySelector('.cm-content'),f=[...document.querySelectorAll('.cm-filters>.pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.cm-dialog').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,columns:document.querySelector('.cm-milestones thead tr').children.length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,logo:document.querySelector('.cm-brand img').naturalWidth>0,status:document.querySelector('.cm-filters [name=visualStatus]').value,green:getComputedStyle(document.querySelector('.cm-status[data-tone=success]')).color,bold:getComputedStyle(document.querySelector('.cm-type')).fontWeight};})()`);
      assert.ok(milestonesFit.aligned&&milestonesFit.fits&&milestonesFit.fullHeight&&milestonesFit.logo,JSON.stringify(milestonesFit));assert.equal(milestonesFit.columns,9);assert.equal(milestonesFit.status,'ATIVO');assert.equal(milestonesFit.green,'rgb(46, 107, 62)');assert.ok(Number(milestonesFit.bold)>=700);
      await evaluate(`document.querySelector('.cm-filters [aria-label="Abrir opções de COMPRADOR"]').click()`);
      const milestonesDropdown=await evaluate(`(()=>{const p=document.querySelector('.cm-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(milestonesDropdown.placement,'expanded');assert.ok(milestonesDropdown.visible>=7,JSON.stringify(milestonesDropdown));
      await evaluate(`document.querySelector('.cm-filters [aria-label="Abrir opções de COMPRADOR"]').click()`);
      await evaluate(`(()=>{const s=document.querySelector('.cm-filters select[name=contractId]');s.value='10';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.equal(await evaluate(`document.querySelectorAll('.cm-milestones tbody tr').length`),2);assert.equal(await evaluate(`document.querySelectorAll('.cm-milestones thead th').length`),9);
      assert.equal(await evaluate(`document.querySelector('.cm-milestones tbody .cm-property').rowSpan`),2);
      assert.equal(await evaluate(`document.querySelector('.cm-heading').textContent`),'DETALHAMENTO DOS CONTRATOS');
      assert.equal(await evaluate(`(()=>{const c=document.querySelector('.cm-content');return c.scrollWidth<=c.clientWidth+1;})()`),true,'histórico comercial cabe horizontalmente');
      if(width===390&&!pwa&&process.env.COMMERCIAL_MILESTONES_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.COMMERCIAL_MILESTONES_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.cm-overlay').hidden`),true,'clique fora fecha andamentos');
      await evaluate(`document.querySelector('[data-action=open-commercial-documents]').click()`);
      let documentsReady=false;for(let n=0;n<80&&!documentsReady;n++){documentsReady=await evaluate(`document.querySelectorAll('.cd-properties tbody tr').length===12`);if(!documentsReady)await delay(100);}
      assert.ok(documentsReady,'sexto mascote da direita abre pendências documentais');
      const documentsFit=await evaluate(`(()=>{const c=document.querySelector('.cd-content'),f=[...document.querySelectorAll('.cd-filters>.pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.cd-dialog').getBoundingClientRect();return {aligned:f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,columns:document.querySelector('.cd-properties thead tr').children.length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,logo:document.querySelector('.cd-brand img').naturalWidth>0,cards:document.querySelectorAll('.cd-card').length,status:document.querySelector('.cd-filters [name=saleStatus]').value,total:document.querySelector('[data-metric=total] strong').textContent,red:getComputedStyle(document.querySelector('[data-metric=bankContract]')).color,green:getComputedStyle(document.querySelector('[data-metric=proposal]')).color};})()`);
      assert.ok(documentsFit.aligned&&documentsFit.fits&&documentsFit.fullHeight&&documentsFit.logo,JSON.stringify(documentsFit));assert.equal(documentsFit.columns,13);assert.equal(documentsFit.cards,8);assert.equal(documentsFit.status,'');assert.equal(documentsFit.total,'48');assert.equal(documentsFit.red,'rgb(198, 40, 40)');assert.equal(documentsFit.green,'rgb(46, 125, 50)');
      await evaluate(`document.querySelector('.cd-filters [aria-label="Abrir opções de COMPRADOR"]').click()`);
      const documentsDropdown=await evaluate(`(()=>{const p=document.querySelector('.cd-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(documentsDropdown.placement,'expanded');assert.ok(documentsDropdown.visible>=7,JSON.stringify(documentsDropdown));
      await evaluate(`document.querySelector('.cd-filters [aria-label="Abrir opções de COMPRADOR"]').click()`);
      if(width===390&&!pwa&&process.env.COMMERCIAL_DOCUMENTS_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.COMMERCIAL_DOCUMENTS_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      await evaluate(`(()=>{const s=document.querySelector('.cd-filters select[name=contractId]');s.value='10';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.equal(await evaluate(`document.querySelectorAll('.cd-contract').length`),1);assert.equal(await evaluate(`document.querySelectorAll('.cd-payments thead th').length`),6);assert.equal(await evaluate(`document.querySelectorAll('.cd-properties').length`),0);
      assert.equal(await evaluate(`(()=>{const c=document.querySelector('.cd-content');return c.scrollWidth<=c.clientWidth+1;})()`),true,'detalhamento documental cabe horizontalmente');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.cd-overlay').hidden`),true,'clique fora fecha pendências documentais');
      await evaluate(`document.querySelector('[data-action=open-sac-pathologies]').click()`);
      let pathologiesReady=false;for(let n=0;n<30&&!pathologiesReady;n++){pathologiesReady=await evaluate(`document.querySelectorAll('.sap-table tbody tr').length===12`);if(!pathologiesReady)await delay(100);}
      assert.ok(pathologiesReady,'sétimo mascote da direita abre patologias');
      const pathologiesFit=await evaluate(`(()=>{const c=document.querySelector('.sap-content'),f=[...document.querySelectorAll('.sap-filters>.pl-filter')].map(n=>n.getBoundingClientRect()),p=document.querySelector('.sap-dialog').getBoundingClientRect();return {aligned:f.length===6&&f.every(r=>Math.abs(r.top-f[0].top)<1),fits:c.scrollWidth<=c.clientWidth+1,columns:document.querySelector('.sap-table thead tr').children.length,fullHeight:p.top<=1&&p.bottom>=innerHeight-1,logo:document.querySelector('.sap-brand img').naturalWidth>0,cards:document.querySelectorAll('.sap-card').length,status:document.querySelector('.sap-filters [name=status]').value,total:document.querySelector('.sap-card[data-metric=total] strong').textContent};})()`);
      assert.ok(pathologiesFit.aligned&&pathologiesFit.fits&&pathologiesFit.fullHeight&&pathologiesFit.logo,JSON.stringify(pathologiesFit));assert.equal(pathologiesFit.columns,8);assert.equal(pathologiesFit.cards,4);assert.equal(pathologiesFit.status,'ATIVO');assert.equal(pathologiesFit.total,'12');
      await evaluate(`document.querySelector('.sap-filters [aria-label="Abrir opções de CLIENTE"]').click()`);
      const pathologyDropdown=await evaluate(`(()=>{const p=document.querySelector('.sap-filters .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(pathologyDropdown.placement,'expanded');assert.ok(pathologyDropdown.visible>=7,JSON.stringify(pathologyDropdown));
      await evaluate(`document.querySelector('.sap-filters [aria-label="Abrir opções de CLIENTE"]').click()`);
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:2,y:2,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:2,y:2,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.sap-overlay').hidden`),true,'clique fora fecha patologias');
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
      const cargosShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-cargos-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=b.getBoundingClientRect();return {right:r.right,x:r.x,cardRight:q.right,image:m.querySelector('img').naturalWidth>0,fill:getComputedStyle(m).backgroundColor};})()`);
      assert.ok(cargosShortcut.x>=cargosShortcut.cardRight+4&&cargosShortcut.right<=width&&cargosShortcut.image,JSON.stringify(cargosShortcut));
      assert.equal(cargosShortcut.fill,'rgb(207, 117, 122)');
      const attendanceShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-attendance-summary-shortcut'),c=document.querySelector('.chat-main-cargos-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=c.getBoundingClientRect(),s=b.getBoundingClientRect();return {right:r.right,x:r.x,y:r.y,cargoBottom:q.bottom,cargoX:q.x,cardRight:s.right,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(attendanceShortcut.x>=attendanceShortcut.cardRight+4&&attendanceShortcut.right<=width&&attendanceShortcut.image&&attendanceShortcut.y>=attendanceShortcut.cargoBottom+4&&Math.abs(attendanceShortcut.x-attendanceShortcut.cargoX)<1,JSON.stringify(attendanceShortcut));
      const stageShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-stage-progress-shortcut'),a=document.querySelector('.chat-main-attendance-summary-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=a.getBoundingClientRect(),s=b.getBoundingClientRect();return {right:r.right,x:r.x,y:r.y,previousBottom:q.bottom,previousX:q.x,cardRight:s.right,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(stageShortcut.x>=stageShortcut.cardRight+4&&stageShortcut.right<=width&&stageShortcut.image&&stageShortcut.y>=stageShortcut.previousBottom+4&&Math.abs(stageShortcut.x-stageShortcut.previousX)<1,JSON.stringify(stageShortcut));
      const commercialShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-commercial-receipts-shortcut'),a=document.querySelector('.chat-main-provisions-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=a.getBoundingClientRect(),s=b.getBoundingClientRect();return {right:r.right,x:r.x,y:r.y,previousBottom:q.bottom,previousX:q.x,cardRight:s.right,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(commercialShortcut.right<=width&&commercialShortcut.image&&Math.abs(commercialShortcut.y+44-commercialShortcut.previousBottom)<=1&&Math.abs(commercialShortcut.x-commercialShortcut.previousX-56)<=1,JSON.stringify(commercialShortcut));
      const milestonesShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-commercial-milestones-shortcut'),a=document.querySelector('.chat-main-commercial-receipts-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=a.getBoundingClientRect(),s=b.getBoundingClientRect();return {right:r.right,x:r.x,y:r.y,previousBottom:q.bottom,previousX:q.right,cardRight:s.right,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(milestonesShortcut.right<=width&&milestonesShortcut.image&&Math.abs(milestonesShortcut.y+44-milestonesShortcut.previousBottom)<1&&milestonesShortcut.x>=milestonesShortcut.previousX+8,JSON.stringify(milestonesShortcut));
      const documentsShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-commercial-documents-shortcut'),a=document.querySelector('.chat-main-commercial-milestones-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=a.getBoundingClientRect(),s=b.getBoundingClientRect();return {right:r.right,x:r.x,y:r.y,previousBottom:q.bottom,previousX:q.right,cardRight:s.right,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(documentsShortcut.right<=width&&documentsShortcut.image&&Math.abs(documentsShortcut.y+44-documentsShortcut.previousBottom)<1&&documentsShortcut.x>=documentsShortcut.previousX+8,JSON.stringify(documentsShortcut));
      const pathologyShortcut=await evaluate(`(()=>{const m=document.querySelector('.chat-main-sac-pathologies-shortcut'),a=document.querySelector('.chat-main-commercial-documents-shortcut'),b=document.querySelector('.chat-message--external-cargos .chat-bubble');const r=m.getBoundingClientRect(),q=a.getBoundingClientRect(),s=b.getBoundingClientRect();return {right:r.right,x:r.x,y:r.y,previousBottom:q.bottom,previousX:q.right,cardRight:s.right,image:m.querySelector('img').naturalWidth>0};})()`);
      assert.ok(pathologyShortcut.right<=width&&pathologyShortcut.image&&Math.abs(pathologyShortcut.y+44-pathologyShortcut.previousBottom)<1&&pathologyShortcut.x>=pathologyShortcut.previousX+8,JSON.stringify(pathologyShortcut));
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
      await evaluate(`document.querySelector('[data-action=open-depreciation-report]').click()`);
      if(width<844){
        assert.equal(await evaluate('window.depreciationLoads'),1,'portrait depreciation loads immediately');
        assert.equal(await evaluate(`document.querySelector('.dr-orientation').hidden`),true);
        await send('Emulation.setDeviceMetricsOverride',width===320?{width:568,height:320,deviceScaleFactor:1,mobile:false}:{width:844,height:390,deviceScaleFactor:1,mobile:false},sessionId);
      }
      let depreciationReady=false;for(let n=0;n<80&&!depreciationReady;n++){depreciationReady=await evaluate(`document.querySelectorAll('.dr-table tbody tr').length===12&&document.querySelector('.dr-brand img')?.naturalWidth>0&&document.querySelector('.dr-overlay').dataset.reportPortrait==='false'`);if(!depreciationReady)await delay(100);}
      assert.ok(depreciationReady,'depreciation mascot opens live projection');
      const depreciationFit=await evaluate(`(()=>{const p=document.querySelector('.dr-dialog'),table=p.querySelector('table'),r=p.getBoundingClientRect(),last=table.querySelector('th:last-child').getBoundingClientRect(),c=p.querySelector('.dr-content'),cards=[...p.querySelectorAll('.dr-card')];return {top:r.top,bottom:r.bottom,height:innerHeight,last:last.right,right:r.right,columns:table.querySelectorAll('thead th').length,cardTops:cards.map(n=>n.getBoundingClientRect().top),cards:cards.length,overflow:c.scrollWidth>c.clientWidth+1,font:parseFloat(getComputedStyle(table).fontSize),dateOverdue:getComputedStyle(p.querySelector('.dr-date-overdue')).color,current:getComputedStyle(p.querySelector('.dr-current')).color};})()`);
      assert.ok(depreciationFit.top===0&&depreciationFit.bottom===depreciationFit.height&&!depreciationFit.overflow&&depreciationFit.last<=depreciationFit.right&&depreciationFit.font>=6,JSON.stringify(depreciationFit));
      assert.equal(depreciationFit.columns,11);assert.equal(depreciationFit.cards,7);assert.ok(depreciationFit.cardTops.every(value=>Math.abs(value-depreciationFit.cardTops[0])<1),'all seven cards in one row');
      assert.equal(depreciationFit.dateOverdue,'rgb(156, 0, 0)');assert.equal(depreciationFit.current,'rgb(39, 78, 19)');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:1,y:100,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:100,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.dr-overlay').hidden`),true,'outside tap closes report');
      const horizontalHit=await evaluate(`(()=>{const button=document.querySelector('[data-action=open-depreciation-report]');button.scrollIntoView({block:'center'});const r=button.getBoundingClientRect();return {action:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-action]')?.dataset.action||'',x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      assert.equal(horizontalHit.action,'open-depreciation-report','landscape touch must hit the depreciation mascot, not the legacy message avatar');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:horizontalHit.x,y:horizontalHit.y,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:horizontalHit.x,y:horizontalHit.y,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate(`document.querySelector('.dr-overlay').hidden`),false,'real coordinate tap opens depreciation popup');
      await evaluate(`document.querySelector('.dr-overlay').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
      await evaluate(`document.querySelector('[data-action=open-document-control-report]').click()`);
      if(width<844){
        assert.equal(await evaluate('window.documentControlLoads'),1,'portrait document control loads immediately');
        assert.equal(await evaluate(`document.querySelector('.dcr-orientation').hidden`),true);
        await send('Emulation.setDeviceMetricsOverride',width===320?{width:568,height:320,deviceScaleFactor:1,mobile:false}:{width:844,height:390,deviceScaleFactor:1,mobile:false},sessionId);
      }
      let documentReady=false;for(let n=0;n<80&&!documentReady;n++){documentReady=await evaluate(`document.querySelectorAll('.dcr-table tbody tr').length===12&&document.querySelector('.dcr-brand img')?.naturalWidth>0&&document.querySelector('.dcr-overlay').dataset.reportPortrait==='false'`);if(!documentReady)await delay(100);}
      assert.ok(documentReady,'eighth left mascot loads full document control report');
      const documentFit=await evaluate(`(()=>{const p=document.querySelector('.dcr-dialog'),table=p.querySelector('table'),r=p.getBoundingClientRect(),last=table.querySelector('th:last-child').getBoundingClientRect(),c=p.querySelector('.dcr-content'),filters=[...p.querySelectorAll('.dcr-filter,.dcr-sort')].map(n=>n.getBoundingClientRect()),cards=[...p.querySelectorAll('.dcr-card')];return {top:r.top,bottom:r.bottom,height:innerHeight,right:r.right,last:last.right,columns:table.querySelectorAll('thead th').length,filters:filters.length,aligned:filters.every(f=>Math.abs(f.top-filters[0].top)<1),cards:cards.length,cardAligned:cards.every(n=>Math.abs(n.getBoundingClientRect().top-cards[0].getBoundingClientRect().top)<1),overflow:c.scrollWidth>c.clientWidth+1,font:parseFloat(getComputedStyle(table).fontSize),id:getComputedStyle(p.querySelector('.dcr-id')).color,expired:getComputedStyle(p.querySelector('.dcr-expired')).backgroundColor};})()`);
      assert.ok(documentFit.top===0&&documentFit.bottom===documentFit.height&&!documentFit.overflow&&documentFit.last<=documentFit.right&&documentFit.aligned&&documentFit.cardAligned&&documentFit.font>=6,JSON.stringify(documentFit));assert.equal(documentFit.columns,11);assert.equal(documentFit.filters,8);assert.equal(documentFit.cards,5);assert.equal(documentFit.id,'rgb(151, 0, 0)');assert.equal(documentFit.expired,'rgb(254, 226, 226)');
      await evaluate(`document.querySelector('.dcr-filter .sfs-arrow').click()`);
      const documentDropdown=await evaluate(`(()=>{const p=document.querySelector('.dcr-filter .sfs-popup'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(documentDropdown.placement,'expanded');assert.ok(documentDropdown.visible>=7,JSON.stringify(documentDropdown));
      await evaluate(`document.querySelector('.dcr-filter .sfs-arrow').click()`);
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:1,y:100,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:100,button:'left',clickCount:1},sessionId);assert.equal(await evaluate(`document.querySelector('.dcr-overlay').hidden`),true);
      const docHit=await evaluate(`(()=>{const b=document.querySelector('[data-action=open-document-control-report]');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {action:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-action]')?.dataset.action||'',x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      assert.equal(docHit.action,'open-document-control-report','real landscape touch must reach document control');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:docHit.x,y:docHit.y,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:docHit.x,y:docHit.y,button:'left',clickCount:1},sessionId);assert.equal(await evaluate(`document.querySelector('.dcr-overlay').hidden`),false);await evaluate(`document.querySelector('.dcr-overlay').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
      await evaluate(`document.querySelector('[data-action=open-task-association-report]').click()`);
      if(width<844){
        assert.equal(await evaluate('window.taskAssociationLoads'),1,'portrait task report loads immediately');
        assert.equal(await evaluate(`document.querySelector('.tar-orientation').hidden`),true);
        await send('Emulation.setDeviceMetricsOverride',width===320?{width:568,height:320,deviceScaleFactor:1,mobile:false}:{width:844,height:390,deviceScaleFactor:1,mobile:false},sessionId);
      }
      let taskReady=false;for(let n=0;n<80&&!taskReady;n++){taskReady=await evaluate(`document.querySelectorAll('.tar-table tbody tr').length===12&&document.querySelector('.tar-brand img')?.naturalWidth>0&&document.querySelector('.tar-overlay').dataset.reportPortrait==='false'`);if(!taskReady)await delay(100);}
      assert.ok(taskReady,'task association mascot loads grouped tasks and keeps pending statuses initially selected');
      const taskFit=await evaluate(`(()=>{const p=document.querySelector('.tar-dialog'),table=p.querySelector('table'),r=p.getBoundingClientRect(),last=table.querySelector('th:last-child').getBoundingClientRect(),c=p.querySelector('.tar-content'),filters=[...p.querySelectorAll('.tar-filter')].map(n=>n.getBoundingClientRect()),cards=[...p.querySelectorAll('.tar-card')];return {top:r.top,bottom:r.bottom,height:innerHeight,right:r.right,last:last.right,columns:table.querySelectorAll('thead th').length,filters:filters.length,aligned:filters.every(f=>Math.abs(f.top-filters[0].top)<1),cards:cards.length,cardAligned:cards.every(n=>Math.abs(n.getBoundingClientRect().top-cards[0].getBoundingClientRect().top)<1),overflow:c.scrollWidth>c.clientWidth+1,font:parseFloat(getComputedStyle(table).fontSize),emergency:getComputedStyle(p.querySelector('[data-task-id="1"]')).backgroundColor,metrics:[...p.querySelectorAll('.tar-card strong')].map(n=>n.textContent)};})()`);
      assert.ok(taskFit.top===0&&taskFit.bottom===taskFit.height&&!taskFit.overflow&&taskFit.last<=taskFit.right&&taskFit.aligned&&taskFit.cardAligned&&taskFit.font>=6,JSON.stringify(taskFit));assert.equal(taskFit.columns,6);assert.equal(taskFit.filters,7);assert.equal(taskFit.cards,3);assert.equal(taskFit.emergency,'rgb(255, 205, 210)');assert.deepEqual(taskFit.metrics,['12','1','13']);
      await evaluate(`document.querySelector('[data-task-id="1"]').scrollIntoView({block:'center'})`);
      const pdfControl='.tar-id .tar-pdf-attachment';
      for(let n=0;n<50&&!await evaluate(`Boolean(document.querySelector(${JSON.stringify(pdfControl)}))`);n++)await delay(50);
      const pdfHit=await evaluate(`(()=>{const b=document.querySelector('${pdfControl}'),r=b.getBoundingClientRect(),id=b.previousElementSibling.getBoundingClientRect(),cell=b.parentElement.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,below:r.top>=id.bottom,inside:r.left>=cell.left&&r.right<=cell.right,hit:document.elementFromPoint(x,y)===b||b.contains(document.elementFromPoint(x,y)),count:document.querySelectorAll('${pdfControl}').length};})()`);
      assert.ok(pdfHit.below&&pdfHit.inside&&pdfHit.hit,JSON.stringify(pdfHit));
      assert.equal(pdfHit.count,1);
      if(width===320||width===1365||pwa){
        await clickAt(pdfHit);
        const isPreviewing=name=>evaluate(`document.querySelector('.attachment-preview-dialog[open] .attachment-preview-title')?.textContent===${JSON.stringify(name)}&&Boolean(document.querySelector('.attachment-preview-content canvas'))`);
        for(let n=0;n<100&&!await isPreviewing('Contrato.pdf');n++)await delay(50);
        assert.equal(await isPreviewing('Contrato.pdf'),true);
        await evaluate(`document.querySelector('.attachment-preview-collection-next').click()`);
        for(let n=0;n<100&&!await isPreviewing('Aditivo.pdf');n++)await delay(50);
        assert.equal(await isPreviewing('Aditivo.pdf'),true);
        await evaluate(`document.querySelector('.attachment-preview-back').click()`);
        assert.equal(await evaluate(`!document.querySelector('.tar-overlay').hidden&&document.activeElement===document.querySelector('${pdfControl}')`),true);
      }
      await evaluate(`document.querySelector('.tar-filter [aria-label="Abrir opções de FORNECEDOR"]').click()`);
      const taskDropdown=await evaluate(`(()=>{const p=document.querySelector('.tar-dialog .sfs-popup:not([hidden])'),l=p.querySelector('.sfs-list'),r=l.getBoundingClientRect();return {placement:p.dataset.placement,visible:[...l.children].filter(n=>{const q=n.getBoundingClientRect();return q.top>=r.top-1&&q.bottom<=r.bottom+1;}).length};})()`);
      assert.equal(taskDropdown.placement,'expanded');assert.ok(taskDropdown.visible>=7,JSON.stringify(taskDropdown));
      await evaluate(`document.querySelector('.tar-filter [aria-label="Abrir opções de FORNECEDOR"]').click()`);
      const finishTaskHit=await evaluate(`(()=>{const b=document.querySelector('[data-task-id="1"] .tar-finish-button');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:document.elementFromPoint(x,y)===b};})()`);
      assert.equal(finishTaskHit.hit,true);await clickAt(finishTaskHit);
      const finishPopup=()=>evaluate(`(()=>{const p=document.querySelector('.tar-finish-overlay'),f=p.querySelector('form'),r=f.getBoundingClientRect();return {open:!p.hidden,fits:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,date:f.querySelector('input').value};})()`);
      assert.deepEqual(await finishPopup(),{open:true,fits:true,date:'2026-10-06'});
      if(width<844){
        await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
        for(let n=0;n<20&&!await evaluate(`document.querySelector('.tar-overlay').dataset.reportPortrait==='true'`);n++)await delay(50);
        assert.deepEqual(await finishPopup(),{open:true,fits:true,date:'2026-10-06'});
        await send('Emulation.setDeviceMetricsOverride',width===320?{width:568,height:320,deviceScaleFactor:1,mobile:false}:{width:844,height:390,deviceScaleFactor:1,mobile:false},sessionId);
        for(let n=0;n<20&&!await evaluate(`document.querySelector('.tar-overlay').dataset.reportPortrait==='false'`);n++)await delay(50);
      }
      await evaluate(`document.querySelector('.tar-finish-cancel').click()`);
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:1,y:100,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:100,button:'left',clickCount:1},sessionId);assert.equal(await evaluate(`document.querySelector('.tar-overlay').hidden`),true);
      const taskHit=await evaluate(`(()=>{const b=document.querySelector('[data-action=open-task-association-report]');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {action:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-action]')?.dataset.action||'',x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      assert.equal(taskHit.action,'open-task-association-report','real landscape touch reaches the task association mascot');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:taskHit.x,y:taskHit.y,button:'left',clickCount:1},sessionId);await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:taskHit.x,y:taskHit.y,button:'left',clickCount:1},sessionId);assert.equal(await evaluate(`document.querySelector('.tar-overlay').hidden`),false);await evaluate(`document.querySelector('.tar-overlay').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false},sessionId);
      await evaluate(`document.querySelector('.chat-main-cargos-shortcut').click()`);
      const cargosFit=await evaluate(`(()=>{
        const panel=document.querySelector('.cargos-screen'),bounds=panel.getBoundingClientRect();
        const scroll=panel.querySelector('.cargos-scroll'),table=scroll.querySelector('table');
        return {top:bounds.top,bottom:bounds.bottom,rotated:getComputedStyle(panel.parentElement).transform!=='none',
          rows:table.querySelectorAll('[data-cargo]').length,groups:table.querySelectorAll('.cargos-group').length,
          columns:table.tHead.rows[0].cells.length,pan:scroll.scrollWidth>scroll.clientWidth+1,
          overflow:document.documentElement.scrollWidth>innerWidth+1};
      })()`);
      assert.ok(cargosFit.top>=8&&cargosFit.bottom<=836&&!cargosFit.overflow,JSON.stringify(cargosFit));
      assert.equal(cargosFit.rotated,width<844);
      assert.equal(cargosFit.pan,false,JSON.stringify(cargosFit));
      assert.equal(cargosFit.rows,7);
      assert.equal(cargosFit.groups,2);
      assert.equal(cargosFit.columns,6);
      await evaluate(`document.querySelector('.cargos-backdrop .report-close-control').click()`);
      if(width===390&&!pwa&&process.env.HOME_MASCOT_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(process.env.HOME_MASCOT_SCREENSHOT,Buffer.from(shot.data,'base64'));}
      // Earlier report checks scroll the longer mascot rail. Use the current hit target, not initial coordinates.
      const provisionsHit=await evaluate(`(()=>{const b=document.querySelector('.chat-main-provisions-shortcut');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {action:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-action]')?.dataset.action||'',x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      assert.equal(provisionsHit.action,'open-pending-provisions','provisions remains reachable after scrolling all mascots');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:provisionsHit.x,y:provisionsHit.y,button:'left',clickCount:1},sessionId);
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:provisionsHit.x,y:provisionsHit.y,button:'left',clickCount:1},sessionId);
      assert.equal(await evaluate('window.opened'),1);
      assert.deepEqual(await evaluate('window.selected'),[]);
      await evaluate(`document.querySelector('[data-reply-id=group_pending]').click()`);
      assert.deepEqual(await evaluate('window.selected'),['group_pending']);

      // Leave the swipe for last so its momentum cannot interfere with later clicks.
      await evaluate(`document.querySelector('.chat-main-rhid-shortcut').click()`);
      const rhidScroll = await evaluate(`(() => {
        const body = document.querySelector('.chat-rhid-mascot__body');
        const report = body.querySelector('.chat-rhid-attendance-report');
        const cards = report.querySelectorAll('.chat-rhid-attendance-card');
        const lastCard = cards[cards.length - 1].getBoundingClientRect();
        const clip = body.getBoundingClientRect();
        const firstCard = cards[0].getBoundingClientRect();
        return {
          count: cards.length,
          offscreen: lastCard.bottom > clip.bottom,
          clippedByReport: lastCard.bottom > report.getBoundingClientRect().bottom,
          maxScroll: body.scrollHeight - body.clientHeight,
          x: Math.round(firstCard.x + firstCard.width / 2),
          y: Math.round(Math.min(firstCard.bottom, clip.bottom) - 20),
        };
      })()`);
      assert.equal(rhidScroll.count, 8);
      assert.ok(rhidScroll.offscreen && !rhidScroll.clippedByReport && rhidScroll.maxScroll > 0,
        `os cartões fora da tela devem gerar rolagem no corpo do relatório: ${JSON.stringify(rhidScroll)}`);
      if (width <= 390) {
        await send('Emulation.setTouchEmulationEnabled', { enabled: true }, sessionId);
        const { x, y } = rhidScroll;
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }, sessionId);
        for (let step = 1; step <= 8; step++) {
          await send('Input.dispatchTouchEvent', {
            type: 'touchMove', touchPoints: [{ x, y: y - 30 * step }],
          }, sessionId);
        }
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
        await send('Emulation.setTouchEmulationEnabled', { enabled: false }, sessionId);
      } else {
        await send('Input.dispatchMouseEvent', {
          type: 'mouseWheel', x: rhidScroll.x, y: rhidScroll.y, deltaX: 0, deltaY: 240,
        }, sessionId);
      }
      let scrollTop = 0;
      for (let attempt = 0; attempt < 30 && scrollTop === 0; attempt++) {
        scrollTop = await evaluate(`document.querySelector('.chat-rhid-mascot__body').scrollTop`);
        if (scrollTop === 0) await delay(50);
      }
      assert.ok(scrollTop > 0, `o gesto deve rolar o relatório RHID em ${width}px`);
      const lastRhidCardVisible = await evaluate(`(() => {
        const body = document.querySelector('.chat-rhid-mascot__body');
        body.scrollTop = body.scrollHeight;
        const last = body.querySelector('.chat-rhid-attendance-card:last-child').getBoundingClientRect();
        const clip = body.getBoundingClientRect();
        return last.top >= clip.top && last.bottom <= clip.bottom;
      })()`);
      assert.ok(lastRhidCardVisible, 'o último fornecedor deve ficar totalmente visível ao final da rolagem');
    }
  } finally {
    for(const p of pending.values())clearTimeout(p.timer);socket?.close();
    if(child&&child.exitCode===null){const exited=new Promise(done=>child.once('exit',done));child.kill();await Promise.race([exited,delay(3000)]);}
    await server.close();
    try{rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:250});}catch(e){if(!['EPERM','EBUSY'].includes(e.code))throw e;}
  }
});
