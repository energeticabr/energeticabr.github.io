import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChatView } from '../src/ui/chat-view.js';

const attendance = {id:'start_today_pending_attendance', reply:'start_today_pending_attendance', label:'👷 PRESENÇAS (10)', tone:'danger'};
const diary = {id:'start_pending_construction_diary', reply:'start_pending_construction_diary', label:'📔 COMEÇAR DIÁRIO DE OBRAS (13/10/2026)'};
function render(t, extras, weeklyRechargeReminders, weeklyPayslipPendingCount) {
  const dom = new JSDOM('<main id="app"></main>');
  const view = createChatView(dom.window.document.querySelector('#app'));
  t.after(()=>{ view.destroy(); dom.window.close(); });
  view.render({sessionStatus:'authenticated', account:{name:'Teste'}, draft:'', pendingFiles:[], weeklyRechargeReminders, weeklyPayslipPendingCount, messages:[{
    id:'home',role:'assistant',type:'poll',question:'QUAL ÁREA VOCÊ DESEJA ACESSAR?',options:[
      {id:'group_pending',label:'⏳ PENDÊNCIAS (48)'}, ...extras,
      {id:'group_supplies',label:'📦 SUPRIMENTOS'},
      {id:'group_personal_expenses',label:'💰 GASTOS PESSOAIS'},
    ],
  }]});
  return {dom, view, buttons:[...dom.window.document.querySelectorAll('.chat-choice-list > button')]};
}
test('today shortcut is red immediately before diary and sends only its navigation reply', t=>{
  const {dom,view,buttons}=render(t,[diary,attendance]);
  const index=buttons.findIndex(b=>b.dataset.replyId===attendance.id);
  assert.equal(buttons[index+1]?.dataset.replyId,diary.id);
  assert.equal(buttons[index-3]?.dataset.replyId,'action_powerbi_dashboard');
  assert.equal(buttons[index-2]?.dataset.replyId,'action_cameras');
  assert.equal(buttons[index-1]?.dataset.replyId,'action_codex');
  const button=dom.window.document.querySelector(`[data-reply-id="${attendance.id}"]`);
  assert.ok(button.classList.contains('chat-choice-button--danger'));
  assert.equal(button.textContent,'👷 PRESENÇAS (10)');
  const replies=[];
  view.on('select-reply',reply=>replies.push(reply));
  button.click();
  assert.equal(replies.length,1);
  assert.equal(replies[0].replyId,attendance.id);
});
test('no server shortcut means no synthetic attendance count or button',t=>{
  const {dom}=render(t,[diary]);
  assert.equal(dom.window.document.querySelector(`[data-reply-id="${attendance.id}"]`),null);
});
test('shortcut remains last when there is no diary today',t=>{
  const {buttons}=render(t,[attendance]);
  assert.equal(buttons.at(-1).dataset.replyId,attendance.id);
});

test('recharge reminders and weekly payslips appear between attendance and diary', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T10:59:59Z') });
  const {buttons, view} = render(t, [diary, attendance], {Swile: true, Trancid: true}, 2);
  const attendanceIndex = buttons.findIndex(button => button.dataset.replyId === attendance.id);
  const [trancid, swile, weekly, next] = buttons.slice(attendanceIndex + 1);
  assert.deepEqual([trancid, swile, weekly, next].map(button => button?.dataset.replyId), [
    'action_hr_trancid_reminder', 'action_hr_swile_reminder', 'action_hr_weekly_payslips', diary.id,
  ]);
  const replies = [];
  view.on('select-reply', reply => replies.push(reply.replyId));
  for (const button of [trancid, swile]) {
    assert.ok(button.classList.contains('chat-choice-button--danger'));
    button.click();
  }
  assert.deepEqual(replies, ['action_hr_trancid_reminder', 'action_hr_swile_reminder']);
  assert.ok(!buttons.some(button => button.dataset.replyId === 'action_hr_accounting_payslips'));
});

test('weekly payslips follow Swile at the bottom when there is no attendance shortcut', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T10:59:59Z') });
  const {buttons} = render(t, [diary], {Swile: true, Trancid: false}, 2);
  assert.deepEqual(buttons.slice(-2).map(button => button.dataset.replyId), ['action_hr_swile_reminder', 'action_hr_weekly_payslips']);
  assert.ok(!buttons.some(button => button.dataset.replyId === 'action_hr_trancid_reminder'));
});

test('accounting payslips appear after the weekly shortcut at the first opening in São Paulo', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T11:00:00Z') });
  const hr = { id: 'group_human_resources', label: 'RECURSOS HUMANOS' };
  const { buttons, view } = render(t, [attendance, hr], undefined, 2);
  const weekly = buttons.findIndex(button => button.dataset.replyId === 'action_hr_weekly_payslips');
  assert.ok(weekly >= 0);
  const accounting = buttons[weekly + 1];
  assert.equal(accounting.textContent, 'HOLERITE CONTABILIDADE');
  const replies = [];
  view.on('select-reply', reply => replies.push(reply.replyId));
  accounting.click();
  assert.deepEqual(replies, ['action_hr_accounting_payslips']);
});

test('accounting shortcut opens on schedule even when the weekly payslip count is zero', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-30T10:59:59Z') });
  const hr = { id: 'group_human_resources', label: 'RECURSOS HUMANOS' };
  const {dom} = render(t, [attendance, hr], undefined, 0);
  const weekly = () => dom.window.document.querySelector('[data-reply-id="action_hr_weekly_payslips"]');
  const accounting = () => dom.window.document.querySelector('[data-reply-id="action_hr_accounting_payslips"]');
  assert.equal(weekly(), null);
  assert.equal(accounting(), null);
  t.mock.timers.tick(1000);
  assert.equal(weekly(), null);
  assert.equal(accounting()?.textContent, 'HOLERITE CONTABILIDADE');
});
