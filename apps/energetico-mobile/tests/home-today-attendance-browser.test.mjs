import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';
test('attendance and its recharge reminders fit above diary on phones and desktop',{timeout:120000},async t=>{
  const browser=[process.env.CHROME_BIN,'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  if(!browser)return t.skip('Chrome unavailable');
  const server=await createServer({root:fileURLToPath(new URL('..',import.meta.url)),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
  try{
    await server.listen();
    for (const [width, withAttachment] of [[320, false], [390, false], [1280, false], [320, true], [390, true], [1280, true]]) {
      const query = withAttachment ? '?attachment' : '';
      const {stdout}=await runBrowserLayout(browser,{width,height:844,url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/home-today-attendance.html${query}`});
      const dom=new JSDOM(stdout);
      try{
        const l=JSON.parse(dom.window.document.documentElement.dataset.layout);
        assert.equal(l.question, null);
        assert.equal(l.pendingTop, l.bubbleContentTop);
        assert.equal(l.attachmentSummary, withAttachment ? '📎 Anexos' : null);
        assert.equal(l.text,'👷 PRESENÇAS (10)');
        assert.equal(l.background,'rgb(165, 39, 39)');
        assert.ok(l.height>=44);
        assert.deepEqual(l.reminders.map(reminder=>reminder.action), withAttachment
          ? ['action_hr_trancid_reminder', 'action_hr_swile_reminder']
          : ['action_hr_trancid_reminder', 'action_hr_swile_reminder', 'action_hr_weekly_payslips', 'action_hr_accounting_payslips']);
        assert.ok(l.reminders.every((r,index)=>(l.reminders[index-1]?.bottom ?? l.bottom)<=r.top) && l.reminders.at(-1).bottom<=l.diaryTop, JSON.stringify({width,l}));
        assert.ok(l.reminders.every(r=>r.left===l.choicesLeft && r.right===l.choicesRight && r.bottom-r.top>=44 && r.fits), JSON.stringify({width,l}));
        assert.ok(l.powerBiBottom<=l.camerasTop, JSON.stringify({width,l}));
        assert.equal(new Set(l.lines.map(r=>Math.round(r.top))).size,1,JSON.stringify({width,l}));
        assert.ok(l.lines.every(r=>r.left>=l.left&&r.right<=l.right),JSON.stringify({width,l}));
      }finally{dom.window.close();}
    }
  }finally{await server.close();}
});
