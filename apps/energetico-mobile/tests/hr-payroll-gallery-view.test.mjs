import test from "node:test";
import { confirmPayrollProvisionEdit } from './helpers/payroll-provision-edit-review.mjs';
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { createHrPayrollGallery } from "../src/ui/hr-payroll-gallery-view.js";

function response(gallery, page = 1, rows = [], hasMore = false) {
  return { gallery, page, pageSize: 25, fields: [], rows, hasMore, nextCursor: hasMore ? "opaque-next-page" : null };
}

test('WhatsApp do holerite pré-seleciona o telefone verificado e mantém Não enviar disponível', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const row = { id: '9', FORNECEDOR: 'Ada Silva' };
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async kind => response(kind) });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  const phone = '5531999999999';
  const sent = [];
  const actions = {
    contact: async () => ({ phone, displayPhone: '+55 (31) 99999-9999' }),
    send: async destination => { sent.push(destination); return { status: 'queued' }; },
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const button = action => doc.querySelector(`[data-action="${action}-payslip-whatsapp"]`);

  gallery.confirmPayslipWhatsApp(row, actions);
  await settle();
  assert.equal(doc.querySelector('[data-payslip-dialog] h2').textContent,
    'DESEJA ENVIAR ESSE RECIBO POR WHATSAPP PARA Ada Silva?');
  const field = doc.querySelector('[data-payslip-dialog] input[type=tel]');
  assert.equal(field.value, '+55 (31) 99999-9999');
  assert.equal(field.readOnly, false);
  assert.equal(button('enable').checked, true);
  assert.equal(button('send').disabled, false);
  assert.equal(button('skip').disabled, false);
  assert.deepEqual([...button('skip').parentElement.children], [button('skip'), button('send')]);
  assert.ok(button('send').parentElement.classList.contains('hr-payslip-dialog-options--spread'));
  button('skip').click();
  assert.equal(doc.querySelector('[data-payslip-dialog]'), null);
  assert.deepEqual(sent, []);

  gallery.confirmPayslipWhatsApp(row, actions);
  await settle();
  assert.equal(button('enable').checked, true);
  button('enable').click();
  assert.equal(button('send').disabled, true);
  button('send').click();
  button('enable').click();
  assert.equal(button('send').disabled, false);
  button('send').click();
  button('send').click();
  await settle();
  assert.deepEqual(sent, [phone]);
  assert.match(doc.querySelector('[data-payslip-dialog] [role=status]').textContent, /ainda não confirmou/);
  button('skip').click();

  gallery.confirmPayslipWhatsApp(row, { ...actions, contact: async () => ({
    phone: null, displayPhone: '+55 (31) 99999-9999', reason: 'O WhatsApp não reconheceu o telefone cadastrado.',
  }) });
  await settle();
  assert.match(doc.querySelector('[data-payslip-dialog] [role=status]').textContent, /WhatsApp não reconheceu/);
  assert.equal(doc.querySelector('[data-payslip-dialog] input[type=tel]').value, '+55 (31) 99999-9999');
  assert.equal(doc.querySelector('[data-payslip-dialog] input[type=tel]').readOnly, false);
  assert.equal(button('enable').disabled, true);
  assert.equal(button('enable').checked, false);
  assert.equal(button('send').disabled, true);
  assert.equal(button('skip').disabled, false);
  button('skip').click();
});

for (const scenario of [
  { label: 'mostra a falha na confirmação aberta', status: 'failed', close: false },
  { label: 'avisa a falha na galeria após fechar a confirmação', status: 'failed', close: true },
  { label: 'só mostra sucesso após a confirmação do WhatsApp', status: 'sent', close: false },
]) test(`um recibo na fila ${scenario.label}`, async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async kind => response(kind) });
  const row = { id: '9', FORNECEDOR: 'Ada Silva' };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const button = action => doc.querySelector(`[data-action="${action}-payslip-whatsapp"]`);
  const tracked = Promise.withResolvers();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  gallery.confirmPayslipWhatsApp(row, {
    contact: async () => ({ phone: '5531999999999', displayPhone: '+55 (31) 99999-9999' }),
    send: async () => ({ status: 'queued' }),
    follow: ({ onStatus }) => tracked.promise.then(result => onStatus(result)),
  });
  await settle();
  button('send').click();
  await settle();
  assert.match(doc.querySelector('[data-payslip-dialog] [role=status]').textContent, /fila/);
  assert.doesNotMatch(doc.querySelector('[data-payslip-dialog]').textContent, /Recibo enviado/);
  if (scenario.close) button('skip').click();
  tracked.resolve({ status: scenario.status });
  await settle();
  const output = doc.querySelector(scenario.close ? '.hr-payslip-whatsapp-notices' : '[data-payslip-dialog]');
  if (scenario.status === 'failed') {
    assert.match(output.querySelector('[role=alert]')?.textContent || '', /Falha no envio/);
    assert.doesNotMatch(output.textContent, /Recibo enviado/);
  } else {
    assert.match(output.querySelector('[role=status]').textContent, /Recibo enviado/);
    assert.equal(output.querySelector('input, button'), null);
    t.mock.timers.tick(1499);
    assert.ok(output.isConnected);
    t.mock.timers.tick(1);
    assert.equal(output.isConnected, false);
  }
});

test('aviso compacto lista os dois envios confirmados e fecha após 1,5 segundo', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async kind => response(kind) });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const click = action => doc.querySelector(`[data-action="${action}"]`).click();
  const popup = () => doc.querySelector('[data-payslip-dialog]');
  const tracked = Promise.withResolvers();
  await gallery.open();
  gallery.confirmPayslipWhatsApp({ id: '9', FORNECEDOR: 'Ada Silva' }, {
    contact: async () => ({ phone: '5531999999999', displayPhone: '+55 (31) 99999-9999' }),
    emailContact: async () => ({ email: 'ada@example.test' }),
    send: async () => ({ status: 'queued' }),
    sendEmail: async () => ({ status: 'sent' }),
    follow: ({ onStatus }) => tracked.promise.then(onStatus),
  });
  await settle();
  click('send-payslip-whatsapp');
  await settle();
  t.mock.timers.tick(1_500);
  assert.ok(popup().querySelector('input[type=tel]'));
  assert.match(popup().textContent, /Recibo na fila/);
  tracked.resolve({ status: 'sent' });
  await settle();
  assert.equal(popup().getAttribute('aria-label'), 'Recibo enviado');
  assert.deepEqual([...popup().querySelector('[role=status]').children].map(line => line.textContent),
    ['Recibo enviado pelo WhatsApp.', 'Recibo enviado por e-mail.']);
  assert.equal(popup().querySelector('button'), null);
  assert.equal(doc.activeElement, popup());
  t.mock.timers.tick(1499);
  assert.ok(popup());
  t.mock.timers.tick(1);
  assert.equal(popup(), null);
});

test('holerite envia aos canais marcados e mantém disponível apenas o canal que falhou', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async kind => response(kind) });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const find = action => doc.querySelector(`[data-action="${action}"]`);
  const sent = [];
  const phone = '5531999999999';
  const email = 'ada@example.test';
  const row = { id: '9', FORNECEDOR: 'Ada Silva' };
  await gallery.open();
  const options = {
    contact: async () => ({ phone, displayPhone: '+55 (31) 99999-9999' }),
    send: async address => { sent.push(address); return { status: 'queued' }; },
    emailContact: async () => ({ email }),
    sendEmail: async address => {
      sent.push(address);
      if (sent.length < 3) throw Error('Falha no Outlook');
      return { status: 'sent' };
    },
  };

  const missingEmail = Promise.withResolvers();
  gallery.confirmPayslipWhatsApp(row, { ...options, emailContact: () => missingEmail.promise });
  await settle();
  assert.equal(find('enable-payslip-whatsapp').checked, true);
  assert.equal(find('enable-payslip-email').checked, false);
  assert.equal(find('send-payslip-whatsapp').disabled, true);
  missingEmail.resolve({ email: null, reason: 'O fornecedor não tem e-mail cadastrado.' });
  await settle();
  assert.equal(find('send-payslip-whatsapp').disabled, false);
  assert.equal(find('enable-payslip-email').disabled, true);
  assert.equal(find('enable-payslip-email').checked, false);
  assert.equal(find('enable-payslip-whatsapp').disabled, false);
  assert.equal(find('enable-payslip-whatsapp').checked, true);
  assert.match(doc.querySelector('[data-payslip-dialog]').textContent, /não tem e-mail cadastrado/);
  find('skip-payslip-whatsapp').click();
  assert.deepEqual(sent, []);

  gallery.confirmPayslipWhatsApp(row, { ...options, contact: async () => ({
    phone: null, displayPhone: '+55 (31) 99999-9999',
  }) });
  await settle();
  assert.equal(find('enable-payslip-whatsapp').checked, false);
  assert.equal(find('enable-payslip-email').checked, true);
  assert.equal(find('send-payslip-whatsapp').disabled, false);
  find('skip-payslip-whatsapp').click();
  assert.deepEqual(sent, []);

  gallery.confirmPayslipWhatsApp(row, options);
  await settle();
  const field = doc.querySelector('[data-payslip-dialog] input[type=email]');
  assert.equal(field.value, email);
  assert.equal(field.readOnly, false);
  assert.equal(find('enable-payslip-email').checked, true);
  assert.equal(find('enable-payslip-whatsapp').checked, true);
  assert.equal(find('send-payslip-whatsapp').disabled, false);
  find('send-payslip-whatsapp').click();
  find('send-payslip-whatsapp').click();
  await settle();
  assert.deepEqual(sent, [phone, email]);
  assert.match(doc.querySelector('[data-payslip-dialog]').textContent, /Falha no Outlook/);
  assert.equal(find('enable-payslip-whatsapp').disabled, true);
  assert.equal(find('enable-payslip-email').checked, false);
  find('enable-payslip-email').click();
  find('send-payslip-whatsapp').click();
  await settle();
  assert.deepEqual(sent, [phone, email, email]);
  assert.match(doc.querySelector('[data-payslip-dialog]').textContent, /Recibo enviado por e-mail/);
});

test('holerite pede uma decisão para cada contato novo antes de enviar', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async kind => response(kind) });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  const sent = [];
  gallery.confirmPayslipWhatsApp({ id: '9', FORNECEDOR: 'Ada Silva' }, {
    contact: async () => ({ phone: null }),
    emailContact: async () => ({ email: null }),
    send: async (value, { saveContact }) => { sent.push({ value, saveContact }); return { status: 'queued' }; },
    sendEmail: async (value, { saveContact }) => { sent.push({ value, saveContact }); return { status: 'sent' }; },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const find = action => doc.querySelector(`[data-action="${action}"]`);
  await settle();
  const phone = doc.querySelector('[data-payslip-dialog] input[type=tel]');
  const email = doc.querySelector('[data-payslip-dialog] input[type=email]');
  assert.equal(phone.readOnly, false);
  assert.equal(email.readOnly, false);
  assert.equal(find('enable-payslip-whatsapp').disabled, true);
  assert.equal(find('enable-payslip-email').disabled, true);
  assert.equal(find('enable-payslip-whatsapp').checked, false);
  assert.equal(find('enable-payslip-email').checked, false);
  assert.equal(find('send-payslip-whatsapp').disabled, true);
  phone.value = '(31) 98888-8888';
  email.value = 'ada@example.test';
  for (const field of [phone, email]) field.dispatchEvent(new dom.window.Event('input'));
  find('enable-payslip-whatsapp').click();
  find('enable-payslip-email').click();
  find('send-payslip-whatsapp').click();
  assert.match(doc.querySelector('[data-payslip-dialog] h2').textContent, /novo telefone/);
  find('save-payslip-contact').click();
  await settle();
  assert.match(doc.querySelector('[data-payslip-dialog] h2').textContent, /novo e-mail/);
  assert.deepEqual(sent, []);
  find('back-payslip-contact').click();
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(phone.value, '(31) 98888-8888');
  assert.equal(email.value, 'ada@example.test');
  find('send-payslip-whatsapp').click();
  find('save-payslip-contact').click();
  await settle();
  find('send-without-saving-payslip-contact').click();
  await settle();
  assert.deepEqual(sent, [
    { value: '(31) 98888-8888', saveContact: true },
    { value: 'ada@example.test', saveContact: false },
  ]);
});

test('holerite confirma apenas alterações nos contatos selecionados para o envio', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async kind => response(kind) });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const click = action => doc.querySelector(`[data-action="${action}"]`).click();
  const edit = (type, value) => {
    const field = doc.querySelector(`[data-payslip-dialog] input[type=${type}]`);
    field.value = value;
    field.dispatchEvent(new dom.window.Event('input'));
  };
  const heading = () => doc.querySelector('[data-payslip-dialog] h2').textContent;
  const sent = [];
  const phone = '5531999999999';
  const email = 'ada@example.test';
  const previousPhone = '(31) 99999-9999';
  const previousEmail = 'ada@EXAMPLE.TEST';
  const capture = status => async (value, { saveContact, previousContact }) => {
    sent.push({ value, saveContact, previousContact });
    return { status };
  };
  const options = {
    contact: async () => ({ phone, displayPhone: '+55 (31) 99999-9999', registeredContact: previousPhone }),
    emailContact: async () => ({ email, registeredContact: previousEmail }),
    send: capture('queued'), sendEmail: capture('sent'),
  };
  const row = { id: '9', FORNECEDOR: 'Ada Silva' };
  await gallery.open();
  gallery.confirmPayslipWhatsApp(row, options);
  await settle();
  edit('tel', previousPhone);
  edit('email', 'new@example.test');
  click('enable-payslip-email');
  click('send-payslip-whatsapp');
  await settle();
  assert.deepEqual(sent, [{ value: phone, saveContact: undefined, previousContact: undefined }]);
  click('skip-payslip-whatsapp');

  gallery.confirmPayslipWhatsApp(row, options);
  await settle();
  edit('tel', '(31) 98888-8888');
  edit('email', 'new@EXAMPLE.TEST');
  click('send-payslip-whatsapp');
  assert.equal(heading(), 'Deseja alterar o cadastro de WhatsApp do fornecedor?');
  click('save-payslip-contact');
  await settle();
  assert.equal(heading(), 'Deseja alterar o cadastro de e-mail do fornecedor?');
  assert.equal(sent.length, 1);
  click('back-payslip-contact');
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(doc.querySelector('input[type=tel]').value, '(31) 98888-8888');
  click('send-payslip-whatsapp');
  click('save-payslip-contact');
  await settle();
  click('send-without-saving-payslip-contact');
  await settle();
  assert.deepEqual(sent.slice(1), [
    { value: '(31) 98888-8888', saveContact: true, previousContact: previousPhone },
    { value: 'new@example.test', saveContact: false, previousContact: previousEmail },
  ]);
});

test('holerites semanais mostram e editam os contatos do fornecedor independentemente da assinatura', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const rows = [
    { id: '1', FORNECEDOR: 'Ada', IDFORNECEDOR: '29', pdfFileName: 'holerite-1.pdf', TOTAL: 500,
      rubrics: [{ rubrica: 'salary', total: 500 }], digitalPayslipTotal: 625,
      digitalPayslipRubrics: [{ rubrica: 'salary', total: 500 }, { rubrica: 'meal', total: 90 }, { rubrica: 'transport', total: 35 }] },
    { id: '2', FORNECEDOR: 'Bia', IDFORNECEDOR: '30', pdfFileName: 'holerite-2.pdf', TOTAL: 80,
      rubrics: [{ rubrica: 'meal', total: 80 }] },
    { id: '3', FORNECEDOR: 'Ada', IDFORNECEDOR: '29', pdfFileName: 'holerite-3.pdf' },
  ];
  const contacts = new Map([['29', { phone: '5531999999999', email: 'ada@example.test' }],
    ['30', { phone: '', email: '' }]]);
  const writes = [];
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async (kind, _page, _size, _cursor, { weeklyFriday }) =>
      ({ ...response(kind, 1, rows), dateGroups: [{ date: weeklyFriday, rows }] }),
    listSignedPayslips: async row => row.id === '1' ? [{ name: 'assinado.pdf' }] : [],
    loadPayslipContacts: async () => new Map(contacts),
    loadPayslipContact: async row => contacts.get(row.IDFORNECEDOR),
    savePayslipContact: async (row, kind, value, previous, { clear = false } = {}) => {
      writes.push([row.IDFORNECEDOR, kind, value, previous, clear]);
      const updated = { ...contacts.get(row.IDFORNECEDOR), [kind]: value };
      contacts.set(row.IDFORNECEDOR, updated);
      return updated;
    },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await gallery.open();
  await settle();
  const cards = [...doc.querySelectorAll('.hr-gallery-card--weekly-payslip')];
  const contact = (index, kind) => cards[index].querySelector(`[data-contact-kind="${kind}"]`).textContent;
  assert.equal(contact(0, 'phone'), '+55 (31) 99999-9999');
  assert.equal(cards[0].querySelector('[data-contact-kind="phone"]').tagName, 'STRONG');
  assert.equal(cards[0].querySelector('[data-contact-kind="email"]').tagName, 'STRONG');
  assert.equal(contact(0, 'email'), 'ada@example.test');
  assert.equal(contact(1, 'phone'), 'Não cadastrado');
  assert.equal(contact(1, 'email'), 'Não cadastrado');
  assert.deepEqual(cards.map(card => card.querySelector('.hr-payslip-upload-status').textContent),
    ['Via assinada', 'Pendente', 'Pendente']);
  const summaryValues = card => [...card.querySelectorAll('.hr-payslip-rubric-summary dd')].map(node => node.textContent.replace(/\s/g, ' '));
  assert.deepEqual([...cards[0].querySelectorAll('.hr-payslip-rubric-summary dt')].map(node => node.textContent),
    ['Salário', 'Vale alimentação', 'Vale transporte', 'Total']);
  assert.deepEqual(cards.map(summaryValues), [
    ['R$ 500,00', 'R$ 90,00', 'R$ 35,00', 'R$ 625,00'],
    ['R$ 0,00', 'R$ 80,00', 'R$ 0,00', 'R$ 80,00'],
    ['—', '—', '—', '—'],
  ]);
  cards[0].querySelector('[data-action="edit-weekly-payslip-phone"]').click();
  await settle();
  const form = () => doc.querySelector('[data-payslip-dialog] form');
  form().querySelector('input').value = '31988888888';
  form().dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(form(), null);
  assert.equal(contact(0, 'phone'), '+55 (31) 98888-8888');
  assert.equal(contact(2, 'phone'), '+55 (31) 98888-8888');
  assert.equal(contact(0, 'email'), 'ada@example.test');
  cards[1].querySelector('[data-action="edit-weekly-payslip-email"]').click();
  await settle();
  form().querySelector('input').value = 'bia@example.test';
  form().dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(contact(1, 'email'), 'bia@example.test');
  assert.equal(contact(1, 'phone'), 'Não cadastrado');
  const click = action => doc.querySelector(`[data-action="${action}"]`).click();
  cards[0].querySelector('[data-action="delete-weekly-payslip-phone"]').click();
  await settle();
  assert.match(doc.querySelector('[data-payslip-dialog]').textContent, /excluir o cadastro de telefone do fornecedor Ada/);
  assert.equal(writes.length, 2);
  click('cancel-delete-payslip-contact');
  assert.equal(contact(0, 'phone'), '+55 (31) 98888-8888');
  cards[0].querySelector('[data-action="delete-weekly-payslip-phone"]').click();
  await settle();
  click('confirm-delete-payslip-contact');
  await settle();
  assert.equal(contact(0, 'phone'), 'Não cadastrado');
  assert.equal(contact(2, 'phone'), 'Não cadastrado');
  assert.equal(contact(0, 'email'), 'ada@example.test');
  assert.equal(cards[0].querySelector('[data-action="delete-weekly-payslip-phone"]').disabled, true);
  cards[0].querySelector('[data-action="delete-weekly-payslip-email"]').click();
  await settle();
  assert.match(doc.querySelector('[data-payslip-dialog]').textContent, /excluir o cadastro de e-mail do fornecedor Ada/);
  click('confirm-delete-payslip-contact');
  await settle();
  assert.equal(contact(0, 'email'), 'Não cadastrado');
  assert.equal(contact(2, 'email'), 'Não cadastrado');
  assert.equal(contact(1, 'email'), 'bia@example.test');
  assert.deepEqual(writes, [
    ['29', 'phone', '31988888888', '5531999999999', false],
    ['30', 'email', 'bia@example.test', '', false],
    ['29', 'phone', '', '31988888888', true],
    ['29', 'email', '', 'ada@example.test', true],
  ]);
});

test('holerites semanais abrem na próxima sexta e atualizam só o fornecedor que enviou o documento', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const rows = ['Ada', 'Bia'].map((name, index) => ({
    id: String(index + 1), FORNECEDOR: name, pdfFileName: `holerite-${index + 1}.pdf`,
  }));
  const files = new Map();
  const opened = [];
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async (kind, _page, _size, _cursor, { weeklyFriday }) => {
      assert.equal(new Date(`${weeklyFriday}T12:00:00Z`).getUTCDay(), 5);
      return { ...response(kind, 1, rows), dateGroups: [{ date: weeklyFriday, rows }] };
    },
    pickSignedPayslip: async () => [new File(['%PDF-1.7'], 'assinado.pdf', { type: 'application/pdf' })],
    listSignedPayslips: async row => files.get(row.id) || [],
    uploadSignedPayslips: async (row, documents) => {
      assert.equal(row.id, '2');
      assert.equal(documents.length, 1);
      files.set(row.id, documents);
      return documents;
    },
    openSignedPayslip: async () => {},
    openPayslip: async (row, { signedOnly, resolveReturnFocus }) => {
      opened.push({ row, signedOnly, button: resolveReturnFocus() });
    },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await gallery.open();
  await settle();
  assert.equal(doc.querySelector('h1').textContent, 'Holerites Semanais');
  const cards = [...doc.querySelectorAll('.hr-gallery-card--weekly-payslip')];
  assert.equal(cards.length, 2);
  const shortcuts = cards.map(card => card.querySelector('[data-action="open-weekly-signed-payslip"]'));
  assert.ok(shortcuts.every(button => button.hidden));
  assert.deepEqual(cards.map(card => card.querySelector('.hr-payslip-upload-status').textContent), ['Pendente', 'Pendente']);
  cards[1].querySelector('[data-action="upload-payslip"]').click();
  await settle();
  doc.querySelector('[data-payslip-source="files"]').click();
  await settle();
  doc.querySelector('[data-action="confirm-signed-payslip"]').click();
  await settle();
  assert.deepEqual(cards.map(card => card.querySelector('.hr-payslip-upload-status').textContent), ['Pendente', 'Via assinada']);
  assert.equal(doc.querySelector('[data-action="confirm-signed-payslip"]').hidden, true);
  assert.ok(doc.querySelector('[data-action="open-signed-payslip"]'));
  doc.querySelector('[data-action="close-payslip-dialog"]').click();
  assert.deepEqual(shortcuts.map(button => button.hidden), [true, false]);
  assert.equal(shortcuts[1].nextElementSibling.querySelector('.hr-gallery-id').textContent, 'Bia');
  shortcuts[1].click();
  await settle();
  assert.deepEqual(opened, [{ row: rows[1], signedOnly: true, button: shortcuts[1] }]);
  assert.equal(doc.querySelector('[data-payslip-dialog]'), null);
});

test('holerites semanais só excluem após Sim e voltam para Pendente com o modelo disponível', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const row = { id: '47', FORNECEDOR: 'Ada', pdfFileName: 'holerite-47.pdf', digitalPayslipPdf: 'modelo.pdf' };
  const digest = 'a'.repeat(64);
  const file = { name: 'Holerite-2026-12-14-47-digital-assinado-' + digest + '.pdf' };
  let files = [file];
  let attempts = 0;
  const emailDelivery = { recipient: 'ada@example.test', sentAt: 1797310020 };
  let deliveryStatus = { status: 'delivered', displayPhone: '+55 (31) 98888-1020',
    phoneSuffix: '1020', sentAt: 1797309900, deliveredAt: 1797310000, emailDelivery };
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async (kind, _page, _size, _cursor, { weeklyFriday }) => {
      const rows = [row];
      return { ...response(kind, 1, rows), dateGroups: [{ date: weeklyFriday, rows }] };
    },
    pickSignedPayslip: async () => [],
    listSignedPayslips: async () => files,
    uploadSignedPayslips: async () => files,
    openSignedPayslip: async () => {},
    openPayslip: async () => {},
    loadDigitalPayslip: async () => ({ pdf: row.digitalPayslipPdf, lines: [] }),
    saveDigitalPayslip: async () => {},
    openDigitalPayslip: async () => {},
    payslipWhatsAppStatus: async (target, hash) => {
      assert.equal(target, row);
      assert.equal(hash, digest);
      return deliveryStatus;
    },
    deleteSignedPayslip: async (target, selected) => {
      assert.equal(target, row);
      assert.equal(selected, file);
      if (++attempts === 1) throw new Error('Exclusão não confirmada.');
      files = [];
      row.digitalPayslipSignedDeleted = true;
      return files;
    },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const action = name => doc.querySelector('[data-action="' + name + '"]');
  const badge = () => doc.querySelector('.hr-payslip-upload-status').textContent;
  await gallery.open();
  await settle();
  assert.equal(badge(), 'Via assinada');
  assert.equal(action('open-weekly-signed-payslip').hidden, false);
  action('payslip-document').click();
  await settle();
  const tracking = doc.querySelector('.hr-payslip-whatsapp-status').textContent;
  assert.match(tracking, /WhatsApp: \+55 \(31\) 98888-1020/);
  assert.match(tracking, /Enviado pelo WhatsApp/);
  assert.match(tracking, /Entregue ao destinatário/);
  assert.match(tracking, /Enviado por e-mail para ada@example\.test/);
  assert.doesNotMatch(tracking, /Aguardando|código|com final/);
  deliveryStatus = { status: 'untracked', emailDelivery };
  action('close-payslip-dialog').click();
  action('payslip-document').click();
  await settle();
  assert.equal(doc.querySelector('.hr-payslip-whatsapp-status').textContent, 'Enviado por e-mail para ada@example.test');
  const trash = action('delete-signed-payslip');
  assert.equal(trash.parentElement, action('open-signed-payslip').parentElement);
  trash.click();
  assert.match(doc.querySelector('[data-payslip-dialog]').textContent, /Tem certeza que deseja excluir o documento assinado\?/);
  assert.equal(doc.activeElement, action('cancel-delete-signed-payslip'));
  assert.equal(action('close-payslip-dialog').hidden, true);
  assert.deepEqual([...action('cancel-delete-signed-payslip').parentElement.children],
    [action('cancel-delete-signed-payslip'), action('confirm-delete-signed-payslip')]);
  assert.ok(action('confirm-delete-signed-payslip').classList.contains('hr-payslip-delete-confirm--affirmative'));
  action('cancel-delete-signed-payslip').click();
  assert.equal(action('close-payslip-dialog').hidden, false);
  assert.equal(doc.activeElement, trash);
  assert.equal(attempts, 0);

  trash.click();
  action('confirm-delete-signed-payslip').click();
  await settle();
  assert.match(doc.querySelector('[data-payslip-dialog] [role=status]').textContent, /Exclusão não confirmada/);
  assert.equal(badge(), 'Via assinada');
  action('confirm-delete-signed-payslip').click();
  action('confirm-delete-signed-payslip').click();
  await settle();
  assert.equal(attempts, 2);
  assert.equal(doc.querySelector('[data-payslip-dialog]'), null);
  assert.equal(badge(), 'Pendente');
  assert.equal(action('open-weekly-signed-payslip').hidden, true);
  assert.ok(doc.querySelector('.hr-gallery-card--weekly-payslip.hr-gallery-card--payslip-missing'));
  assert.equal(doc.querySelector('.hr-gallery-card--payslip-awaiting-signature'), null);
  assert.match(doc.querySelector('.hr-payslip-date-count').textContent, /0\/1 \(0%\) enviados · 1 pendente/);
  assert.equal(action('sign-digital-payslip').hidden, false);

  gallery.close();
  await gallery.open();
  await settle();
  assert.equal(badge(), 'Pendente');
});

test('Assinar digitalmente formata o CPF e aponta por que um valor inválido bloqueia o salvamento', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const row = { id: '9', FORNECEDOR: 'Ada', pdfFileName: 'Holerite-9.pdf', digitalPayslipPdf: 'modelo.pdf' };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const saved = [];
  const opened = [];
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async (kind, _page, _size, _cursor, { weeklyFriday }) => ({
      ...response(kind, 1, [row]), dateGroups: [{ date: weeklyFriday, rows: [row] }],
    }),
    loadDigitalPayslip: async () => ({ pdf: row.digitalPayslipPdf, lines: [], needsCpf: true }),
    saveDigitalPayslip: async (_row, _pdf, _lines, { cpf }) => {
      saved.push(cpf);
      return { pdf: row.digitalPayslipPdf };
    },
    openDigitalPayslip: async (_row, pdf) => { opened.push(pdf); },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  doc.querySelector('[data-action="sign-digital-payslip"]').click();
  await settle();

  const cpf = doc.querySelector('input[name="cpf"]');
  const error = doc.getElementById(cpf.getAttribute('aria-describedby'));
  const submit = cpf.form.querySelector('[type="submit"]');
  assert.equal(doc.activeElement, cpf);
  assert.equal(cpf.inputMode, 'numeric');
  assert.equal(error.getAttribute('role'), 'alert');
  assert.equal(submit.textContent, 'Salvar CPF e abrir holerite');
  submit.click();
  assert.equal(error.textContent, 'Informe o CPF do colaborador.');
  assert.equal(cpf.getAttribute('aria-invalid'), 'true');
  const update = (value, caret = value.length, inputType = 'insertText') => {
    cpf.value = value;
    cpf.setSelectionRange(caret, caret);
    cpf.dispatchEvent(new dom.window.InputEvent('input', { inputType, bubbles: true }));
  };
  for (const [digit, expected] of [
    ['0', '0'], ['1', '01'], ['2', '012'], ['3', '012.3'], ['4', '012.34'], ['5', '012.345'],
    ['6', '012.345.6'], ['7', '012.345.67'], ['8', '012.345.678'], ['9', '012.345.678-9'],
  ]) {
    update(cpf.value + digit);
    assert.equal(cpf.value, expected);
    assert.equal(cpf.selectionStart, expected.length);
  }
  update('012.345.678-', 12, 'deleteContentBackward');
  assert.equal(cpf.value, '012.345.678');
  update('012345.678', 3, 'deleteContentBackward');
  assert.equal(cpf.value, '012.345.678');
  assert.equal(cpf.selectionStart, 3);
  update('012345.678', 3, 'deleteContentForward');
  assert.equal(cpf.selectionStart, 4);
  assert.equal(error.textContent, '');
  submit.click();
  assert.match(error.textContent, /CPF incompleto/);

  for (const [value, expected] of [
    ['52998224725a', /apenas números/],
    ['529982247250', /exatamente 11 dígitos/],
    ['11111111111', /dígitos iguais/],
    ['52998224724', /dígitos verificadores/],
  ]) {
    update(value);
    assert.match(error.textContent, expected);
    assert.equal(cpf.getAttribute('aria-invalid'), 'true');
    assert.equal(cpf.validity.valid, false);
    submit.click();
    assert.match(error.textContent, expected);
  }
  await settle();
  assert.deepEqual(saved, []);
  assert.deepEqual(opened, []);

  update('52998224725', 11, 'insertFromPaste');
  assert.equal(cpf.value, '529.982.247-25');
  assert.equal(error.textContent, '');
  assert.equal(cpf.hasAttribute('aria-invalid'), false);
  submit.click();
  await settle();
  assert.deepEqual(saved, ['52998224725']);
  assert.deepEqual(opened, ['modelo.pdf']);
});

test('dispensa semanal exige confirmação, fica amarela e sai das pendências', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const row = { id: '9', FORNECEDOR: 'Ada', pdfFileName: 'Holerite-9.pdf' };
  let writes = 0;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async (kind, _page, _size, _cursor, { weeklyFriday }) => ({
      ...response(kind, 1, [row]), dateGroups: [{ date: weeklyFriday, rows: [row] }],
    }),
    listSignedPayslips: async () => [],
    loadDigitalPayslip: async () => ({}), saveDigitalPayslip: async () => {}, openDigitalPayslip: async () => {},
    waiveWeeklyPayslip: async selected => { assert.equal(selected.id, row.id); writes++; },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  await new Promise(resolve => setImmediate(resolve));
  const action = name => doc.querySelector('[data-action="' + name + '"]');
  const x = action('waive-weekly-payslip');
  assert.equal(x.hidden, false);
  assert.equal(x.nextElementSibling, action('payslip-document'));
  x.click();
  assert.equal(doc.querySelector('[data-payslip-dialog] h2').textContent,
    'Tem certeza que deseja tornar desnecessária a submissão desse holerite semanal?');
  action('cancel-weekly-waiver').click();
  assert.equal(writes, 0);
  x.click();
  action('confirm-weekly-waiver').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 1);
  assert.equal(x.hidden, true);
  assert.equal(doc.querySelector('.hr-gallery-card--payslip-waived .hr-payslip-upload-status').textContent, 'Envio dispensado');
  assert.match(doc.querySelector('.hr-payslip-date-count').textContent, /1\/1 .*0 pendentes/);
});

test('Documento exibe a tabela semanal com regras fixas, calcula os totais e reabre o PDF salvo para assinatura', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const row = { id: '9', FORNECEDOR: 'Ada', pdfFileName: 'Holerite-9.pdf', salaryUnitValueSuggestion: '987.65' };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  let saved = { pdf: null, lines: [], needsCpf: true };
  let signed = false;
  let saves = 0;
  let preview;
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'weekly',
    request: async (kind, _page, _size, _cursor, { weeklyFriday }) => {
      const rows = [{ ...row, digitalPayslipPdf: saved.pdf, digitalPayslipRubrics: saved.lines,
        digitalPayslipTotal: saved.pdf ? 1354 : undefined }];
      return { ...response(kind, 1, rows), dateGroups: [{ date: weeklyFriday, rows }] };
    },
    listSignedPayslips: async () => signed ? [{ name: 'assinado.pdf' }] : [],
    loadDigitalPayslip: async () => saved,
    saveDigitalPayslip: async (selected, expectedPdf, lines, { cpf }) => {
      saves++;
      assert.equal(selected.id, row.id);
      assert.equal(expectedPdf, null);
      assert.equal(cpf, '52998224725');
      assert.deepEqual(lines.map(line => [line.rubrica, line.quantity, line.unitValue, line.total]), [
        ['salary', '1', '1200.5', 1200.50],
        ['meal', '2', '45', 90],
        ['transport', '3', '11', 33],
        ['award', '2', '15.25', 30.50],
      ]);
      assert.deepEqual(lines.map(line => line.observation), ['Semana completa', 'Dois dias trabalhados', undefined, undefined]);
      return saved = { pdf: 'modelo.pdf', lines };
    },
    openDigitalPayslip: async (selected, pdf, { onSigned, onLegacySign, resolveReturnFocus }) => {
      assert.equal(selected.id, row.id);
      assert.equal(pdf, 'modelo.pdf');
      if (onLegacySign) {
        preview = { onSigned, resolveReturnFocus };
        return;
      }
      signed = true;
      onSigned();
    },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const get = selector => doc.querySelector(selector);
  const rubric = id => get(`[data-payslip-rubric="${id}"]`);
  const fill = (id, field, value) => {
    const input = rubric(id).querySelector(`[data-payslip-line="${field}"]`);
    input.value = value;
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  const subtotal = id => rubric(id).querySelector('[data-payslip-subtotal]').textContent;
  const sign = '[data-action="sign-digital-payslip"]';
  const pdfButton = '[data-action="preview-digital-payslip"]';
  const assertCardStatus = (label, stage) => {
    const card = get('.hr-gallery-card--weekly-payslip');
    assert.equal(card.querySelector('.hr-payslip-upload-status').textContent, label);
    for (const status of ['missing', 'awaiting-signature', 'signed']) {
      assert.equal(card.classList.contains(`hr-gallery-card--payslip-${status}`), status === stage);
    }
  };
  await gallery.open();
  await settle();
  assert.equal(get(sign).hidden, true);
  assert.equal(get(pdfButton).hidden, true);
  assertCardStatus('Pendente', 'missing');
  get('[data-action="payslip-document"]').click();
  await settle();
  const form = get('.hr-payslip-digital-form');
  assert.equal(form.hidden, false);
  const table = form.querySelector('table');
  assert.deepEqual([...table.tHead.rows[0].cells].map(cell => cell.textContent), ['Rubrica', 'Qtd', 'Valor unitário', 'Subtotal']);
  assert.deepEqual([...table.tBodies[0].querySelectorAll('[data-payslip-rubric]')].map(tr => tr.cells[0].textContent),
    ['Salário', 'Vale alimentação', 'Vale transporte', 'Prêmio', 'Ajuda de custo']);
  const observation = id => rubric(id).nextElementSibling.querySelector('[data-payslip-line="observation"]');
  assert.equal(observation('salary').getAttribute('aria-label'), 'Observação de Salário');
  assert.equal(observation('salary').closest('td').colSpan, 4);
  assert.equal(observation('salary').maxLength, 120);
  assert.equal(rubric('salary').cells[1].textContent, '1');
  const salaryInput = rubric('salary').querySelector('input');
  assert.equal(salaryInput.placeholder, '987,65');
  assert.equal(salaryInput.value, '');
  assert.match(subtotal('salary'), /^R\$\s0,00$/);
  assert.match(rubric('meal').cells[2].textContent, /^R\$\s45,00$/);
  assert.match(rubric('transport').cells[2].textContent, /^R\$\s11,00$/);
  const total = get('[data-payslip-total]');
  assert.match(total.textContent, /^R\$\s0,00$/);
  form.querySelector('[type="submit"]').click();
  await settle();
  assert.equal(saves, 0);
  fill('salary', 'unitValue', '1.200,50');
  fill('meal', 'quantity', '2');
  fill('transport', 'quantity', '3');
  fill('award', 'quantity', '2');
  assert.equal(subtotal('award'), '—');
  assert.equal(total.textContent, '—');
  fill('award', 'unitValue', '15,25');
  observation('salary').value = 'Semana completa';
  observation('meal').value = 'Dois dias trabalhados';
  observation('meal').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.match(subtotal('salary'), /^R\$\s1\.200,50$/);
  assert.match(subtotal('meal'), /^R\$\s90,00$/);
  assert.match(subtotal('transport'), /^R\$\s33,00$/);
  assert.match(subtotal('award'), /^R\$\s30,50$/);
  assert.match(subtotal('allowance'), /^R\$\s0,00$/);
  assert.match(total.textContent, /^R\$\s1\.354,00$/);
  const cpf = form.querySelector('[name="cpf"]');
  cpf.value = '529.982.247-24';
  form.querySelector('[type="submit"]').click();
  await settle();
  assert.match(cpf.validationMessage, /dígitos verificadores/);
  assert.equal(saves, 0);
  cpf.value = '529.982.247-25';
  cpf.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  form.querySelector('[type="submit"]').click();
  await settle();
  assert.equal(form.hidden, true);
  assert.equal(get(sign).hidden, false);
  assert.equal(get(pdfButton).hidden, false);
  assert.match(get(pdfButton).getAttribute('aria-label'), /Ver PDF do holerite de Ada/);
  assertCardStatus('Aguardando assinatura', 'awaiting-signature');
  const assertSummary = () => assert.deepEqual([...doc.querySelectorAll('.hr-payslip-rubric-summary dd')].map(node => node.textContent.replace(/\s/g, ' ')),
    ['R$ 1.200,50', 'R$ 90,00', 'R$ 33,00', 'R$ 1.354,00']);
  assertSummary();
  gallery.close();
  await gallery.open();
  await settle();
  assertSummary();
  assert.equal(get(sign).hidden, false);
  assertCardStatus('Aguardando assinatura', 'awaiting-signature');
  assert.equal(get(pdfButton).hidden, false);
  get('[data-action="payslip-document"]').click();
  await settle();
  assert.equal(get('[name="cpf"]'), null);
  assert.equal(rubric('salary').querySelector('input').value, '1200,5');
  assert.equal(rubric('meal').querySelector('input').value, '2');
  assert.equal(observation('salary').value, 'Semana completa');
  assert.equal(observation('meal').value, 'Dois dias trabalhados');
  assert.equal(observation('transport').value, '');
  assert.match(get('[data-payslip-total]').textContent, /^R\$\s1\.354,00$/);
  get(pdfButton).click();
  await settle();
  assert.equal(preview.resolveReturnFocus(), get(pdfButton));
  assert.equal(get('.hr-payslip-digital-form').hidden, true);
  assertCardStatus('Aguardando assinatura', 'awaiting-signature');
  signed = true;
  preview.onSigned();
  await settle();
  assert.equal(get(sign).hidden, true);
  assert.equal(get(pdfButton).hidden, true);
  assertCardStatus('Via assinada', 'signed');
});

test('holerite da contabilidade abre a última competência e recebe múltiplos documentos no mesmo fornecedor', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const row = { id: '2', FORNECEDOR: 'Ada', pdfFileName: 'Holerite-2027-01-01-44.pdf' };
  const previous = { ...row, id: '1', pdfFileName: 'Holerite-2026-12-01-44.pdf' };
  const calls = [];
  const files = new Map();
  const gallery = createHrPayrollGallery({ document: doc, gallery: 'HOLERITE', presentation: 'accounting',
    request: async (kind, _page, _size, _cursor, options) => {
      assert.equal(options.weeklyFriday, undefined);
      return { ...response(kind, 1, [row, previous]),
        dateGroups: [{ date: '2027-01-01', rows: [row] }, { date: '2026-12-01', rows: [previous] }] };
    },
    pickSignedPayslip: async () => ['folha', 'recibo'].map(name => new File(['%PDF-1.7'], `${name}.pdf`, { type: 'application/pdf' })),
    listSignedPayslips: async item => files.get(item.id) || [],
    uploadSignedPayslips: async (item, documents) => {
      calls.push([item.id, documents.length]);
      files.set(item.id, documents);
      return documents;
    },
    openSignedPayslip: async () => {},
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await gallery.open();
  await settle();
  assert.equal(doc.querySelector('h1').textContent, 'Holerite Contabilidade');
  const [current, archived] = doc.querySelectorAll('[data-action="toggle-payslip-date"]');
  assert.match(current.textContent, /^01\/2027/);
  assert.match(archived.textContent, /^12\/2026/);
  assert.equal(archived.getAttribute('aria-expanded'), 'false');
  doc.querySelector('[data-action="upload-payslip"]').click();
  await settle();
  doc.querySelector('[data-payslip-source="files"]').click();
  await settle();
  doc.querySelector('[data-action="confirm-signed-payslip"]').click();
  await settle();
  assert.deepEqual(calls, [['2', 2]]);
  assert.equal(doc.querySelector('.hr-payslip-upload-status').textContent, 'Enviado');
  assert.equal(doc.querySelectorAll('[data-action="open-signed-payslip"]').length, 2);
});

for (const presentation of ['gallery', 'report']) {
  test(`cria holerite por fornecedor a partir da apresentação ${presentation}`, async t => {
    const dom = new JSDOM('<main id="app"></main>');
    const doc = dom.window.document, root = doc.querySelector('main');
    const calls = [];
    const gallery = createHrPayrollGallery({ root, gallery: 'HOLERITE', presentation,
      request: async kind => ({ ...response(kind), dateGroups: [] }),
      loadPayslipSuppliers: async () => [{ id: '17', label: 'ADA', branch: 'MATRIZ' }, { id: '18', label: 'BIA' }],
      loadPayslipPayments: async id => {
        calls.push(id);
        return [{ id: 'launch:91', paidDate: '2026-11-13', label: 'Salário', rubric: 'salary', cents: 12500 }];
      },
      createPayslip: async draft => { calls.push(draft); return { id: '42', date: draft.date }; },
    });
    t.after(() => { gallery.destroy(); dom.window.close(); });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    await gallery.open();
    doc.querySelector('[data-action="create-manual-payslip"]').click();
    await settle();
    const screen = doc.querySelector('[role="dialog"][aria-label="Criar holerite"]');
    const cards = [...screen.querySelectorAll('details')];
    assert.deepEqual(cards.map(card => card.querySelector('summary').textContent), ['ADA', 'BIA']);
    assert.deepEqual(calls, []);
    cards[0].open = true;
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.deepEqual(calls, ['17']);
    assert.match(cards[0].textContent, /125,00/);
    screen.querySelector('input[type="date"]').value = '2026-11-13';
    assert.equal(cards[0].querySelector('input[type="checkbox"]').checked, false);
    assert.equal(cards[0].querySelector('input[aria-label="Descrição do item"]').value, 'VALE TRANSPORTE');
    assert.equal(cards[0].querySelector('input[aria-label="Valor do item"]').value, '55.00');
    cards[0].querySelector('.hr-manual-payslip-choices + button').click();
    assert.equal(cards[0].querySelectorAll('input[aria-label="Descrição do item"]').length, 2);
    cards[0].querySelectorAll('input[type="checkbox"]')[2].click();
    cards[0].querySelector('button[data-action="generate-manual-payslip"]').click();
    await settle();
    assert.deepEqual(calls[1], { supplierId: '17', date: '2026-11-13',
      selections: [{ id: 'launch:91', rubric: 'salary', paidDate: '2026-11-13', cents: 12500 }] });
    assert.match(screen.textContent, /Holerite de ADA gerado/);
  });
}

test('payroll filter edits cancel previous page reads before applying the final filters', async t => {
  const dom = new JSDOM('<main id="root"></main>');
  const root = dom.window.document.querySelector('#root'), work = [];
  const gallery = createHrPayrollGallery({ root, gallery: 'IDFOLHA', request: (kind, page, size, cursor, options) => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    work.push({ resolve, ...options }); return promise;
  } });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  dom.window.setTimeout = globalThis.setTimeout; dom.window.clearTimeout = globalThis.clearTimeout;
  const opening = gallery.open();
  const field = root.querySelector('input[name="id"]');
  assert.ok(field);
  field.value = '22'; field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(work[0].signal?.aborted, true);
  t.mock.timers.tick(0); await new Promise(resolve => setImmediate(resolve));
  assert.equal(work.length, 2);
  work[1].resolve(response('IDFOLHA', 1, [{ id: '22', FORNECEDOR: 'Final' }]));
  await new Promise(resolve => setImmediate(resolve));
  work[0].resolve(response('IDFOLHA', 1, [{ id: '99', FORNECEDOR: 'Antigo' }])); await opening;
  assert.match(root.querySelector('.hr-gallery-cards').textContent, /Final/);
  assert.doesNotMatch(root.querySelector('.hr-gallery-cards').textContent, /Antigo/);
  field.value = '23'; field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  t.mock.timers.tick(0); await new Promise(resolve => setImmediate(resolve));
  gallery.close(); assert.equal(work[2].signal?.aborted, true);
  work[2].resolve(response('IDFOLHA')); await new Promise(resolve => setImmediate(resolve));
});

test("holerites exibem funcionário, semana, PDF e lixeira sem criar folhas", async t => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const opened = [];
  const openedDates = [];
  const rows = [
    { id: "17", FORNECEDOR: "EDGAR", SEMANA_INICIO: "2026-11-09", SEMANA_FIM: "2026-11-15", TOTAL: "285", pdfFileName: "Holerite-2026-11-09-253.pdf" },
    { id: "18", FORNECEDOR: "FELICIANO", SEMANA_INICIO: "2026-11-09", SEMANA_FIM: "2026-11-15", TOTAL: "280", pdfFileName: "Holerite-2026-11-09-260.pdf" },
  ];
  const gallery = createHrPayrollGallery({
    root, gallery: "HOLERITE",
    request: async (kind, _page, _size, _cursor, options) => {
      assert.equal(options.groupByDate, true);
      return { ...response(kind, 1, rows), dateGroups: [{ date: "2026-11-13", rows }] };
    },
    openPayslip: row => { opened.push([row.id, row.pdfFileName]); },
    openDatePayslips: date => { openedDates.push(date); },
    loadEditor: () => assert.fail("read only"), deleteItem: () => assert.fail("read only"),
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  const group = root.querySelector(".hr-payslip-date");
  const toggle = group.querySelector("[data-action=toggle-payslip-date]");
  assert.match(toggle.textContent, /13\/11\/2026/);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  const datePdf = group.querySelector("[data-action=open-payslip-date]");
  assert.match(datePdf.getAttribute("aria-label"), /Abrir.*13\/11\/2026/);
  assert.equal(datePdf.textContent, "PDF");
  datePdf.click();
  await Promise.resolve();
  assert.deepEqual(openedDates, ["2026-11-13"]);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  const cards = [...root.querySelectorAll(".hr-gallery-card")];
  assert.match(cards[0].textContent, /EDGAR/);
  assert.match(cards[1].textContent, /FELICIANO[^]*09\/11\/2026[^]*15\/11\/2026[^]*280,00/);
  assert.deepEqual([...root.querySelectorAll("[data-gallery-action]")].map(action => action.dataset.galleryAction), ["trash", "trash"]);
  assert.equal(root.querySelector("[data-action=create-payroll-record]"), null);
  for (const card of cards) {
    const pdf = card.querySelector("[data-action=open-payslip-pdf]");
    assert.equal(card.firstElementChild, pdf);
    assert.equal(pdf.nextElementSibling, card.querySelector(".gallery-record-main"));
    assert.ok(pdf.querySelector('svg[aria-hidden="true"]'));
    assert.match(pdf.getAttribute("aria-label"), /Ver PDF do holerite/);
  }
  cards[0].querySelector("[data-action=open-payslip-pdf]").click();
  await Promise.resolve();
  assert.deepEqual(opened, [["17", "Holerite-2026-11-09-253.pdf"]]);
});

test('o relatório abre o PDF verde da data ao lado do PDF comum e cancela a leitura ao fechar', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const rows = [{ id: '17', pdfFileName: 'Holerite-17.pdf' }];
  const calls = [];
  let finish;
  const gallery = createHrPayrollGallery({ root, gallery: 'HOLERITE', presentation: 'report',
    request: async kind => ({ ...response(kind, 1, rows), dateGroups: [{ date: '2026-11-13', rows }] }),
    openDatePayslips: () => assert.fail('o ícone verde não abre o PDF comum'),
    openDateSignedPayslips: (date, options) => {
      calls.push([date, options]);
      return new Promise(resolve => { finish = resolve; });
    },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  const original = root.querySelector('[data-action=open-payslip-date]');
  const signed = root.querySelector('[data-action=open-signed-payslip-date]');
  assert.equal(original.nextElementSibling, signed);
  assert.ok(signed.querySelector('svg[aria-hidden="true"]'));
  assert.match(signed.getAttribute('aria-label'), /assinados.*13\/11\/2026/);
  signed.click();
  signed.click();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '2026-11-13');
  assert.equal(calls[0][1].resolveReturnFocus(), signed);
  assert.equal(signed.getAttribute('aria-busy'), 'true');
  gallery.close();
  assert.equal(calls[0][1].signal.aborted, true);
  finish();
});

test('o relatório abre o grupo de 13º salário como um período com suas vias assinadas', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const root = dom.window.document.querySelector('#app');
  const receipt = { id: '34', FORNECEDOR: 'Ana', pdfFileName: 'Holerite-34.pdf' };
  const weekly = { id: '35', FORNECEDOR: 'Bruno', pdfFileName: 'Holerite-35.pdf' };
  const settlement = { id: '36', FORNECEDOR: 'Carla', pdfFileName: 'Holerite-36.pdf' };
  const requests = [], exports = [];
  const gallery = createHrPayrollGallery({ root, gallery: 'HOLERITE', presentation: 'report',
    request: async (kind, _page, _size, _cursor, options) => {
      requests.push(options);
      return { ...response(kind, 1, [settlement, receipt, weekly]), dateGroups: [
        { date: 'acerto-13-salario', rows: [settlement] },
        { date: '13-salario', rows: [receipt] }, { date: '2026-11-30', rows: [weekly] },
      ] };
    },
    openDatePayslips: () => assert.fail('o grupo de 13º só abre as vias assinadas'),
    openDateSignedPayslips: (period, options) => exports.push([period, options.filters]),
    listSignedPayslips: async () => [{ name: 'assinado.pdf' }],
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const query = gallery.element.querySelector('input[type="search"]');
  query.value = 'Ana';
  await gallery.open();
  assert.equal(requests[0].separateThirteenth, true);
  const [acerto, thirteenth, normal] = root.querySelectorAll('.hr-payslip-date');
  const acertoToggle = acerto.querySelector('[data-action=toggle-payslip-date]');
  assert.match(acertoToggle.textContent, /^ACERTO 13 SALÁRIO/);
  assert.equal(acerto.querySelector('[data-action=open-payslip-date]'), null);
  acertoToggle.click();
  assert.match(acerto.querySelector('.hr-gallery-card').textContent, /Carla/);
  const toggle = thirteenth.querySelector('[data-action=toggle-payslip-date]');
  assert.match(toggle.textContent, /^13º SALÁRIO/);
  assert.equal(thirteenth.querySelector('[data-action=open-payslip-date]'), null);
  assert.ok(normal.querySelector('[data-action=open-payslip-date]'));
  toggle.click();
  assert.match(thirteenth.querySelector('.hr-gallery-card').textContent, /Ana/);
  assert.equal(normal.querySelector('.hr-gallery-card'), null);
  query.value = '';
  query.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  thirteenth.querySelector('[data-action=open-signed-payslip-date]').click();
  await Promise.resolve();
  acerto.querySelector('[data-action=open-signed-payslip-date]').click();
  assert.equal(requests[0].filters.search, 'Ana');
  assert.deepEqual(exports, [['13-salario', requests[0].filters], ['acerto-13-salario', requests[0].filters]]);
});

test('o total de cada holerite expande apenas suas próprias rubricas', async t => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector('#root');
  const rows = [{ id: '17', FORNECEDOR: 'Edgar', TOTAL: 133.38, rubrics: [
    { label: 'Salário', quantity: '3', unitValue: '41.125', total: 123.38, formaPgto: 'SWILE' },
    { label: 'Vale alimentação', quantity: '2', unitValue: '5', total: 10 },
  ] }, { id: '18', FORNECEDOR: 'Rafael', TOTAL: 75, rubrics: [] }];
  const gallery = createHrPayrollGallery({ root, gallery: 'HOLERITE', request: async kind => ({
    ...response(kind, 1, rows), dateGroups: [{ date: '2026-11-13', rows }],
  }) });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  root.querySelector('[data-action=toggle-payslip-date]').click();
  const [edgar, rafael] = root.querySelectorAll('.hr-gallery-card details');
  assert.equal(edgar.open, false);
  assert.equal(rafael.open, false);
  assert.match(edgar.querySelector('summary').textContent, /Total\s*R\$\s*133,38/);
  edgar.querySelector('summary').click();
  assert.equal(edgar.open, true);
  assert.equal(rafael.open, false);
  assert.match(edgar.textContent, /Salário.*123,38.*Quantidade3.*41,125.*SWILE/);
  assert.match(edgar.textContent, /Vale alimentação.*10,00/);
  assert.match(rafael.textContent, /Rubricas indisponíveis/);
  edgar.querySelector('summary').click();
  assert.equal(edgar.open, false);
});

test('datas recolhidas mostram os envios confirmados; erro de consulta não é uma pendência', async t => {
  const dom = new JSDOM('<main id="root"></main>');
  const root = dom.window.document.querySelector('#root');
  const [confirmed, missing, unavailable, older] = ['17', '18', '19', '20'].map(id => ({ id, pdfFileName: `Holerite-${id}.pdf` }));
  const calls = [];
  let confirm;
  const pending = new Promise(resolve => { confirm = resolve; });
  const gallery = createHrPayrollGallery({ root, gallery: 'HOLERITE', request: async kind => ({
    ...response(kind, 1, [confirmed, missing, unavailable, older]), dateGroups: [
      { date: '2026-11-13', rows: [confirmed, missing, unavailable] }, { date: '2026-11-06', rows: [older] },
    ],
  }), listSignedPayslips: async row => {
    calls.push(row.id);
    if (row === confirmed) return pending;
    if (row === unavailable) throw new Error('SharePoint indisponível');
    return [];
  } });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  const [latest, previous] = root.querySelectorAll('[data-action=toggle-payslip-date]');
  assert.match(latest.textContent, /13\/11\/2026.*Verificando/);
  assert.match(previous.textContent, /06\/11\/2026/);
  assert.equal(root.querySelectorAll('.hr-gallery-card').length, 0);
  confirm([{ name: 'via-assinada.jpg' }, { name: 'via-assinada.pdf' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(latest.textContent, /1\/3 \(33%\).*1 pendente.*1 não verificado/);
  assert.match(previous.textContent, /0\/1 \(0%\).*1 pendente/);
  latest.click();
  const [green, red, neutral] = root.querySelectorAll('.hr-gallery-card');
  assert.ok(green.classList.contains('hr-gallery-card--payslip-signed'));
  assert.ok(red.classList.contains('hr-gallery-card--payslip-missing'));
  assert.match(neutral.textContent, /Não verificado/);
  assert.ok(!neutral.classList.contains('hr-gallery-card--payslip-missing'));
  assert.equal(previous.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(calls, ['17', '18', '19', '20'], 'expandir não repete a consulta');
});

test("as ações por fornecedor enviam a via assinada e editam somente o holerite escolhido", async t => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const rows = [{ id: "17", FORNECEDOR: "Edgar", pdfFileName: "Holerite-edgar.pdf" },
    { id: "18", FORNECEDOR: "Rafael", pdfFileName: "Holerite-rafael.pdf" }];
  const signed = new Map([['17', [{ name: 'edgar-assinado.pdf' }]]]);
  const calls = [];
  const file = new File(["scan"], "assinado.pdf", { type: "application/pdf" });
  const gallery = createHrPayrollGallery({
    root, gallery: "HOLERITE",
    request: async kind => ({ ...response(kind, 1, rows), dateGroups: [{ date: "2026-11-13", rows }] }),
    pickSignedPayslip: async source => { calls.push(["pick", source]); return [file]; },
    listSignedPayslips: async row => signed.get(row.id) || [],
    uploadSignedPayslips: async (row, files) => {
      calls.push(["upload", row.id, files]);
      const saved = [{ name: "via-assinada.pdf" }];
      signed.set(row.id, saved);
      return saved;
    },
    openSignedPayslip: async (row, attachment) => calls.push(["open", row.id, attachment.name]),
    loadPayslipEditor: async row => ({ supplier: row.FORNECEDOR, branch: "Obra A", date: "2026-11-13",
      lines: [{ rubrica: 'salary', quantity: 1, unitValue: 20, formaPgto: 'PIX' }], total: 20,
      attachments: [{ name: 'recibo.pdf', label: 'Recibo da folha' }] }),
    savePayslipEditor: async (row, _context, draft) => {
      calls.push(["save", row.id, draft]); row.FORNECEDOR = draft.supplier;
    },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await gallery.open();
  const dateToggle = root.querySelector('[data-action="toggle-payslip-date"]');
  dateToggle.click();
  const cards = root.querySelectorAll(".hr-gallery-card");
  await settle();
  assert.equal(cards[0].classList.contains('hr-gallery-card--payslip-signed'), true);
  assert.equal(cards[1].classList.contains('hr-gallery-card--payslip-signed'), false);
  assert.match(dateToggle.textContent, /1\/2 \(50%\).*1 pendente/);
  assert.equal(root.querySelectorAll('[data-action="upload-payslip"]').length, 2);
  assert.equal(root.querySelectorAll('[data-action="edit-payslip"]').length, 2);
  cards[1].querySelector('[data-action="upload-payslip"]').click();
  await settle();
  for (const option of ["Enviar anexo", "Escanear", "Enviar foto"]) assert.match(root.querySelector('[data-payslip-dialog]').textContent, new RegExp(option));
  root.querySelector('[data-payslip-source="scan"]').click();
  await settle();
  assert.deepEqual(calls, [["pick", "scan"]]);
  assert.equal(cards[1].classList.contains('hr-gallery-card--payslip-signed'), false);
  root.querySelector('[data-action="confirm-signed-payslip"]').click();
  await settle();
  assert.deepEqual(calls.at(-1), ["upload", "18", [file]]);
  assert.equal(cards[1].classList.contains('hr-gallery-card--payslip-signed'), true);
  assert.equal(cards[1].classList.contains('hr-gallery-card--payslip-missing'), false);
  assert.match(dateToggle.textContent, /2\/2 \(100%\).*0 pendentes/);
  root.querySelector('[data-action="open-signed-payslip"]').click();
  await settle();
  assert.deepEqual(calls.at(-1), ["open", "18", "via-assinada.pdf"]);
  root.querySelector('[data-action="close-payslip-dialog"]').click();
  cards[0].querySelector('[data-action="edit-payslip"]').click();
  await settle();
  const form = root.querySelector('[data-payslip-dialog] form');
  form.elements.supplier.value = "Edgar da Silva";
  form.querySelector('[data-payslip-line="quantity"]').value = '3';
  form.querySelector('[data-payslip-line="unitValue"]').value = '41,125';
  form.querySelector('[data-payslip-line="unitValue"]').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.match(form.querySelector('[data-payslip-total]').textContent, /123,38/);
  form.querySelector('[data-action="remove-payslip-attachment"]').click();
  form.querySelector('[data-payslip-source="files"]').click();
  await settle();
  assert.deepEqual(calls.at(-1), ['pick', 'files']);
  form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(calls.at(-1), ["save", "17", { supplier: "Edgar da Silva", branch: "Obra A", date: "2026-11-13",
    lines: [{ rubrica: 'salary', quantity: '3', unitValue: '41,125', formaPgto: 'PIX' }], uploads: [file], removed: ['recibo.pdf'], restored: [] }]);
  assert.match(root.querySelector(".hr-gallery-cards").textContent, /Edgar da Silva/);
});

test('um envio parcial atualiza a situação do holerite e mantém o erro e a opção de tentar novamente', async t => {
  const dom = new JSDOM('<main id="root"></main>');
  const root = dom.window.document.querySelector('#root');
  const rows = [{ id: '17', pdfFileName: 'Holerite-17.pdf' }];
  let uploaded = [];
  const file = name => new File(['scan'], name, { type: 'application/pdf' });
  const gallery = createHrPayrollGallery({ root, gallery: 'HOLERITE', request: async kind => ({
    ...response(kind, 1, rows), dateGroups: [{ date: '2026-11-13', rows }],
  }), listSignedPayslips: async () => uploaded,
  pickSignedPayslip: async () => [file('1.pdf'), file('2.pdf')],
  openSignedPayslip: async () => {},
  uploadSignedPayslips: async () => {
    uploaded = [{ name: 'via-assinada.pdf' }];
    throw new Error('O segundo arquivo não foi salvo.');
  } });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  const toggle = root.querySelector('[data-action=toggle-payslip-date]');
  toggle.click();
  await settle();
  assert.match(toggle.textContent, /0\/1 \(0%\)/);
  root.querySelector('[data-action=upload-payslip]').click();
  root.querySelector('[data-payslip-source=files]').click();
  await settle();
  const submit = root.querySelector('[data-action=confirm-signed-payslip]');
  submit.click();
  await settle();
  assert.match(toggle.textContent, /1\/1 \(100%\)/);
  assert.ok(root.querySelector('.hr-gallery-card--payslip-signed'));
  assert.match(root.querySelector('[data-payslip-dialog]').textContent, /O segundo arquivo não foi salvo/);
  assert.equal(submit.disabled, false);
});

test('payroll mutation invalidates a pending background snapshot and refreshes saved values', async t => {
  const dom = new JSDOM('<main id="root"></main>');
  const document = dom.window.document;
  const oldFormData = globalThis.FormData; globalThis.FormData = dom.window.FormData;
  let reads = 0, resolveOld, date = '2026-09-28';
  const gallery = createHrPayrollGallery({ root: document.querySelector('#root'), gallery: 'FOLHAPGTO',
    request: async () => {
      reads++;
      if (reads === 2) return new Promise(resolve => { resolveOld = resolve; });
      return response('FOLHAPGTO', 1, [{ id: '3', DATA: date }]);
    },
    loadEditor: async id => ({ entity: { id: 'test', title: 'Folha' }, contract: { hasForm: true },
      columns: [{ name: 'DATA', label: 'Data', control: 'date', editable: true }], item: { id, fields: { DATA: date } } }),
    saveEditor: async (_context, fields) => { date = fields.DATA; return { id: '3', fields }; },
  });
  t.after(() => { gallery.destroy(); dom.window.close(); globalThis.FormData = oldFormData; });
  await gallery.open();
  dom.window.dispatchEvent(new dom.window.Event('focus'));
  document.querySelector('[data-gallery-action="edit"]').click();
  await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve));
  document.querySelector('[name=DATA]').value = '2026-09-29';
  document.querySelector('.gallery-record-dialog form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(date, '2026-09-28', 'first submit must not change saved payroll values');
  confirmPayrollProvisionEdit(document);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 3);
  resolveOld(response('FOLHAPGTO', 1, [{ id: '3', DATA: '2026-09-28' }]));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(document.querySelector('.hr-gallery-cards').textContent, /29\/09\/2026/);
});

test("galeria IDFOLHA apresenta mês e fornecedor e escapa os dados", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const gallery = createHrPayrollGallery({
    root,
    gallery: "IDFOLHA",
    request: async () => response("IDFOLHA", 1, [{ id: "12", MESREFERENCIA: "09/2026", FORNECEDOR: "<Edgar>" }]),
  });
  await gallery.open();
  assert.match(root.textContent, /09\/2026/);
  assert.match(root.textContent, /<Edgar>/);
  assert.equal(root.querySelector("script"), null);
  assert.match(root.textContent, /ID 12/);
  gallery.destroy();
  dom.window.close();
});

test("galeria FOLHAPGTO mostra campos previstos e navega páginas sem editar", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const requests = [];
  const gallery = createHrPayrollGallery({
    root,
    gallery: "FOLHAPGTO",
    request: async (id, page, pageSize, cursor) => {
      requests.push([id, page, pageSize, cursor]);
      return response(id, page, [{ id: "57", FORNECEDOR: "EDGAR", TIPOPGTO: "SALÁRIO", VALORUNITARIO: "1200", QTD: "1", DATA: "25/09/2026", IDFOLHA: "12", IDLANCAMENTO: "3456" }], page === 1);
    },
  });
  await gallery.open();
  for (const field of ["Fornecedor", "Tipo de pagamento", "Valor unitário", "Quantidade", "Data", "IDFOLHA", "ID do lançamento"]) {
    assert.match(root.textContent, new RegExp(field));
  }
  root.querySelector('[data-action="next-page"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(requests, [["FOLHAPGTO", 1, 25, null], ["FOLHAPGTO", 2, 25, "opaque-next-page"]]);
  assert.equal(root.querySelector('.gallery-record-dialog'), null);
  assert.ok(root.querySelector('input[type="search"]'));
  gallery.destroy();
  dom.window.close();
});

test("galeria apresenta estado de erro e permite fechar", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  let closed = 0;
  const gallery = createHrPayrollGallery({ root, gallery: "IDFOLHA", request: async () => { throw new Error("offline"); }, onClose() { closed++; } });
  await gallery.open();
  assert.match(root.textContent, /Não foi possível carregar/);
  root.querySelector('[data-action="close-hr-gallery"]').click();
  assert.equal(closed, 1);
  gallery.destroy();
  dom.window.close();
});

test("retry mantém a página e o cursor que falharam ao avançar", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const requests = [];
  let failSecondPage = true;
  const gallery = createHrPayrollGallery({
    root,
    gallery: "IDFOLHA",
    request: async (_gallery, page, _pageSize, cursor) => {
      requests.push([page, cursor]);
      if (page === 2 && failSecondPage) {
        failSecondPage = false;
        throw new Error("transient SharePoint failure");
      }
      return response("IDFOLHA", page, [{ id: String(page), MESREFERENCIA: "09/2026" }], page === 1);
    },
  });
  await gallery.open();
  root.querySelector('[data-action="next-page"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  root.querySelector(".hr-gallery-retry").click();
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(requests, [[1, null], [2, "opaque-next-page"], [2, "opaque-next-page"]]);
  assert.match(root.textContent, /Página 2/);
  assert.doesNotMatch(root.textContent, /Tentar novamente/);
  gallery.destroy();
  dom.window.close();
});

test("galeria pode ser fechada enquanto aguarda a resposta do SharePoint", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  let resolveRequest;
  const gallery = createHrPayrollGallery({
    root,
    gallery: "IDFOLHA",
    request: () => new Promise(resolve => { resolveRequest = resolve; }),
  });
  const opening = gallery.open();
  const close = root.querySelector('[data-action="close-hr-gallery"]');
  assert.equal(close.disabled, false);
  close.click();
  assert.equal(root.querySelector(".hr-gallery-overlay").hidden, true);
  resolveRequest(response("IDFOLHA"));
  await opening;
  gallery.destroy();
  dom.window.close();
});

test("IDFOLHA mostra o atalho de relatório à direita e abre a folha daquele cartão", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const reportRequests = [];
  const gallery = createHrPayrollGallery({
    root,
    gallery: "IDFOLHA",
    request: async () => response("IDFOLHA", 1, [{ id: "12", MESREFERENCIA: "09/2026", FORNECEDOR: "EDGAR" }]),
    requestReport: async id => {
      reportRequests.push(id);
      return [{ id: "81", TIPOPGTO: "SALÁRIO", VALORUNITARIO: 1200, QTD: 1, IDFOLHA: 12 }];
    },
  });

  await gallery.open();
  const actions = root.querySelector(".hr-gallery-card .gallery-record-actions");
  const button = actions.querySelector('[data-action="open-payroll-report"]');
  assert.ok(button);
  assert.equal(button.parentElement, actions);
  assert.equal(button.querySelector("img")?.alt, "");
  button.click();
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(reportRequests, ["12"]);
  assert.match(root.textContent, /relatório da folha/i);
  assert.match(root.textContent.replace(/\u00a0/g, " "), /R\$ 1\.200,00/);
  root.querySelector('[data-action="close-hr-payroll-report"]').click();
  assert.equal(root.querySelector(".hr-payroll-report-overlay").hidden, true);
  assert.equal(root.querySelector(".hr-gallery-overlay").hidden, false);
  gallery.destroy();
  dom.window.close();
});

test("galeria FOLHAPGTO não ganha o botão de relatório de IDFOLHA", async () => {
  const dom = new JSDOM("<main id='root'></main>");
  const root = dom.window.document.querySelector("#root");
  const gallery = createHrPayrollGallery({
    root,
    gallery: "FOLHAPGTO",
    request: async () => response("FOLHAPGTO", 1, [{ id: "81", TIPOPGTO: "SALÁRIO" }]),
    requestReport: async () => [],
  });

  await gallery.open();
  assert.equal(root.querySelector('[data-action="open-payroll-report"]'), null);
  gallery.destroy();
  dom.window.close();
});

test('o relatório permite selecionar fornecedores e abrir o PDF em branco mantendo a seleção', async t => {
  const dom = new JSDOM('<main id="app"></main>');
  const doc = dom.window.document;
  const suppliers = [{ id: '1', label: 'Ána', branch: 'Matriz' }, { id: '2', label: 'Bruno' }, { id: '3', label: 'Carla' }];
  const exports = [];
  const rows = [{ id: '11', FORNECEDOR: 'Ana', pdfFileName: 'Holerite-11.pdf' }];
  let rowSignal;
  const gallery = createHrPayrollGallery({ root: doc.querySelector('main'), gallery: 'HOLERITE', presentation: 'report',
    request: async kind => ({ ...response(kind, 1, rows), dateGroups: [{ date: '2026-11-13', rows }] }),
    openPayslip: (_row, { signal }) => {
      rowSignal = signal;
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    },
    loadBlankPayslipSuppliers: async () => suppliers,
    openBlankPayslips: async (selected, options) => exports.push([selected.map(({ id }) => id), options]),
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await gallery.open();
  const shortcut = doc.querySelector('[data-action="open-blank-payslips"]');
  assert.equal(shortcut.textContent, 'Gerar em branco');
  assert.equal(shortcut.previousElementSibling.textContent, 'Relatório de Holerites');
  assert.equal(shortcut.nextElementSibling.getAttribute('aria-label'), 'Sincronizar holerites');
  doc.querySelector('[data-action="toggle-payslip-date"]').click();
  doc.querySelector('[data-action="open-payslip-pdf"]').click();
  assert.equal(rowSignal.aborted, false);
  shortcut.click();
  await settle();
  assert.equal(rowSignal.aborted, true);
  const picker = doc.querySelector('[role="dialog"][aria-label="Gerar holerites em branco"]');
  const [ana, bruno, carla] = picker.querySelectorAll('input[type="checkbox"]');
  const generate = picker.querySelector('[data-action="generate-blank-payslips"]');
  assert.equal(generate.disabled, true);
  ana.click();
  const search = picker.querySelector('input[type="search"]');
  search.value = 'Carla';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.ok(ana.closest('[hidden]'));
  assert.ok(bruno.closest('[hidden]'));
  carla.click();
  generate.click();
  await settle();
  assert.deepEqual(exports.map(([ids]) => ids), [['1', '3']]);
  assert.equal(exports[0][1].resolveReturnFocus(), generate);
  assert.equal(ana.checked && carla.checked, true);
  picker.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(picker.isConnected, false);
  assert.equal(exports[0][1].signal.aborted, true);
  assert.equal(doc.activeElement, shortcut);
});

test('o relatório salva a competência contábil sem modificar a data da folha ou a revisão', async t => {
  const { createHrPayrollGalleryData } = await import('../src/chat/orders-gallery-data.js');
  const column = 'HOLERITE_MES_ANO_CONTABILIDADE';
  const dom = new JSDOM('<main></main>');
  const root = dom.window.document.querySelector('main');
  const fields = {
    CHAVE: 'manual-2026-12-10-254',
    IDFORNECEDOR: 254,
    FORNECEDOR: 'Maurício',
    SEMANA_INICIO: '2026-12-07',
    DATA_PAGAMENTO: '2026-12-10',
    SITUACAO: 'FECHADO',
  };
  const item = { id: '42', eTag: '"1"', fields: { ...fields } };
  const writes = [];
  const data = createHrPayrollGalleryData({ repository: {
    async resolveList() { return { status: 'resolved', id: 'holerites' }; },
    async getItemsPage(_site, _list, query) {
      assert.ok(query.includes(column));
      return { items: [structuredClone(item)] };
    },
    async getItem() { return structuredClone(item); },
    async updateItem(_site, _list, id, changes, { eTag }) {
      assert.equal(id, item.id);
      assert.equal(eTag, item.eTag);
      writes.push(changes);
      Object.assign(item.fields, changes);
      item.eTag = `"${writes.length + 1}"`;
    },
  } });
  const gallery = createHrPayrollGallery({
    root, gallery: 'HOLERITE', presentation: 'report',
    request: (kind, page, pageSize, _cursor, options) => data.loadFilteredPage(kind, { ...options, page, pageSize, groupByDate: true }),
    savePayslipAccountingMonth: data.savePayslipAccountingMonth,
  });
  t.after(() => { gallery.destroy(); dom.window.close(); });
  await gallery.open();
  root.querySelector('[data-action="toggle-payslip-date"]').click();

  const control = () => root.querySelector('[data-action="edit-payslip-accounting-month"]');
  const form = () => root.querySelector('[data-payslip-dialog] form');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(control().textContent, 'Preencher');
  control().click();
  form().elements[column].value = '13/2026';
  assert.equal(form().checkValidity(), false);
  await assert.rejects(() => data.savePayslipAccountingMonth({}, '00/2026'), /MM\/AAAA/);

  form().elements[column].value = '12/2026';
  form().requestSubmit();
  await flush();
  assert.equal(control().textContent, '12/2026');
  assert.deepEqual(writes, [{ [column]: '12/2026' }]);
  assert.deepEqual(item.fields, { ...fields, [column]: '12/2026' });

  const { dateGroups } = await data.loadFilteredPage('HOLERITE', { groupByDate: true, refresh: true });
  const [row] = dateGroups[0].rows;
  item.fields[column] = '11/2026';
  await assert.rejects(() => data.savePayslipAccountingMonth(row, '01/2027'), /competência contábil mudou/);
  assert.equal(writes.length, 1);
});
