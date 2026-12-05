import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPayrollProvisionView } from '../src/ui/payroll-provision-view.js';

test('date and competence lead to supplier rubrics, review and a resumable submission', async () => {
  const dom = new JSDOM('<body/>', { url: 'https://app.example' });
  const doc = dom.window.document;
  const storage = dom.window.localStorage;
  const supplier = { id: '1', label: 'Fornecedor A', branch: 'Obra A', sheet: { id: '19' } };
  let attempts = 0;
  const data = {
    async loadPayrollProvisionSuppliers(competence) {
      assert.equal(competence, '2026-11');
      return [supplier, { id: '2', label: 'Fornecedor B', issue: 'Sem IDFOLHA para o mês.' }];
    },
    async postPayrollProvisions(draft, _progress, { onStart }) {
      assert.equal(draft.date, '2026-12-12');
      assert.equal(draft.groups.length, 1);
      assert.equal(draft.groups[0].amounts.salary, '155,50');
      onStart();
      if (++attempts === 1) throw new Error('Resposta interrompida.');
      return [{ supplier, parentId: '30', provisions: [{ label: 'Salário', id: '45' }] }];
    },
  };
  const open = () => {
    const view = createPayrollProvisionView({ data, documentRef: doc, storage, sessionKey: 'test' });
    view.open();
    return view;
  };
  const fill = (input, value) => {
    input.value = value;
    input.dispatchEvent(new dom.window.Event('input'));
  };
  const click = async text => {
    const button = [...doc.querySelectorAll('button')].find(button => button.textContent.trim() === text);
    assert.ok(button, text);
    button.click();
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    const first = open();
    fill(doc.querySelector('input[type=date]'), '2026-12-12');
    fill(doc.querySelector('input[type=month]'), '2026-11');
    await click('Continuar');
    const sections = doc.querySelectorAll('details');
    assert.equal(sections.length, 2);
    assert.equal(sections[1].querySelectorAll('input').length, 0);
    assert.match(sections[1].textContent, /Sem IDFOLHA/);
    fill(sections[0].querySelector('input'), '155,50');
    await click('Revisar provisões');
    assert.match(doc.body.textContent, /IDFOLHA #19/);
    assert.equal(attempts, 0);
    await click('Criar provisões');
    assert.match(doc.querySelector('[role=alert]').textContent, /Resposta interrompida/);
    assert.equal(storage.length, 1);
    first.destroy();
    const resumed = open();
    await click('Retomar envio');
    assert.match(doc.body.textContent, /Descritivo #30/);
    assert.match(doc.body.textContent, /Provisão #45/);
    assert.equal(storage.length, 0);
    resumed.destroy();
  } finally { dom.window.close(); }
});
