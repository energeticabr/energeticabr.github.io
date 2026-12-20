import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';
import { createIsolatedViteServer } from './helpers/isolated-vite-server.mjs';
test('the main menu fills equal-sized cells in reading order on phones and desktop',{timeout:120000},async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  if(!browser)return t.skip('Chrome unavailable');
  const server = await createIsolatedViteServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [
      '@capacitor/geolocation', '@capacitor/screen-orientation', 'decimal.js',
      'hls.js', 'pdfjs-dist/legacy/build/pdf.mjs', 'powerbi-client',
    ] },
    logLevel: 'silent',
  });
  try{
    await server.listen();
    for (const [width, mode] of [[320, 'all'], [320, 'attachment'], [390, 'all'], [390, 'zero'], [390, 'attachment'], [1280, 'trancid-only'], [1280, 'all'], [1280, 'zero'], [1280, 'attachment']]) {
      const withAttachment = mode === 'attachment';
      const weeklyVisible = !withAttachment && mode !== 'zero';
      const query = mode === 'all' ? '' : '?' + mode;
      const {stdout}=await runBrowserLayout(browser,{width,height:844,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/home-today-attendance.html${query}`});
      const dom=new JSDOM(stdout);
      try{
        const l=JSON.parse(dom.window.document.documentElement.dataset.layout);
        assert.equal(l.error, undefined);
        assert.equal(l.question, null);
        assert.equal(l.pendingTop, l.bubbleContentTop);
        assert.equal(l.attachmentSummary, withAttachment ? '📎 Anexos (1)' : null);
        assert.equal(l.text,'👷 PRESENÇAS (10)');
        assert.equal(l.background,'rgb(165, 39, 39)');
        assert.ok(l.height>=44);
        const powerBiIndex = l.choices.findIndex(choice => choice.action === 'action_powerbi_dashboard');
        assert.deepEqual(l.choices.slice(powerBiIndex).map(choice => choice.action), [
          'action_powerbi_dashboard', 'action_cameras', ...(withAttachment ? [] : ['action_codex']), 'start_today_pending_attendance',
          'action_hr_trancid_reminder',
          ...(mode === 'trancid-only' ? [] : ['action_hr_swile_reminder']),
          ...(weeklyVisible ? ['action_hr_weekly_payslips'] : []),
          ...(['all', 'zero'].includes(mode) ? ['action_hr_accounting_payslips'] : []),
          'start_pending_construction_diary',
        ]);
        assert.equal(l.choices.find(choice => choice.action === 'action_hr_weekly_payslips')?.text,
          weeklyVisible ? '📄 HOLERITES SEMANAIS (128)' : undefined);
        const columns = width >= 1280 ? 2 : 1;
        const first = l.choices[0];
        for (const [index, choice] of l.choices.entries()) {
          const context = `${choice.action} at ${width}px (${mode})`;
          assert.ok(Math.abs(choice.width - first.width) < 1, context);
          assert.ok(Math.abs(choice.height - first.height) < 1, context);
          assert.ok(choice.height >= 44 && choice.fits, context);
          if (index % columns === 0) {
            assert.equal(choice.left, l.choicesLeft, context);
            if (index > 0) assert.ok(choice.top > l.choices[index - 1].top, context);
          } else {
            assert.equal(choice.top, l.choices[index - 1].top, context);
            assert.equal(choice.right, l.choicesRight, context);
          }
        }
        assert.equal(new Set(l.lines.map(r=>Math.round(r.top))).size,1,JSON.stringify({width,l}));
        assert.ok(l.lines.every(r=>r.left>=l.left&&r.right<=l.right),JSON.stringify({width,l}));
      }finally{dom.window.close();}
    }
  }finally{await server.close();}
});
