import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { openSwileView, parseSwileAmount } from '../src/ui/swile-view.js';
import { createChatClient } from '../src/chat/chat-client.js';

test('Swile groups the same employees by line and resumes the second boleto without resending the first', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const confirmations = [];
  const requests = [];
  const provisions = [];
  let instant = new Date('2026-11-18T23:55:00Z');
  let firstReceipt;
  let submitted;
  const view = openSwileView({ document, now: () => instant, request: async (operation, body) => {
    if (operation === 'directory') return [{ id:1, name:'Ana' }, { id:2, name:'Edgar' }];
    if (operation === 'preview') {
      submitted = body;
      requests.push(body);
      const orders = [body.items, body.additionalItems].map((items, index) => ({
        ...body, id: String(index + 1), items: items.map(item => ({ ...item, name: item.employeeId === 1 ? 'Ana' : 'Edgar' })),
        totalEmployees: items.length, creditCents: items.reduce((total, item) => total + item.amountCents, 0), paymentCents: 50000,
      }));
      if (firstReceipt) orders[0].receipt = firstReceipt;
      return { orders };
    }
    if (operation === 'confirm') {
      confirmations.push(body.id);
      if (confirmations.length === 2) throw new Error('Falha temporária');
      if (confirmations.length === 3) throw Object.assign(new Error('Resumo expirado'), { status: 400 });
      const receipt = { reference: body.id, orderCode: 'G' + body.id, status: 'WAITING_PAYMENT', creditCents: 22500,
        provisionAvailable: true };
      if (body.id === '1') firstReceipt = receipt;
      return receipt;
    }
    if (operation === 'provision') {
      provisions.push(body);
      if (!body.prepare) return { state:'queued' };
      const ana = { id:'10', name:'Ana', branch:'Obra A', amount:'225,00',
        sheets:[{ id:10, month:'2026-11' }, { id:11, month:'2026-12' }] };
      const edgar = { id:'20', name:'Edgar', branch:'Obra A', amount:'225,00',
        sheets:[{ id:21, month:'2026-12' }] };
      return { orderCode:'G' + body.reference, stages:{ 'Obra A':['Alvenaria', 'Acabamento'] },
        rubrics:['VALE REFEIÇÃO', 'VALE TRANSPORTE'], rows:body.reference === '1' ? [ana, edgar] : [ana] };
    }
    assert.fail(operation);
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const edit = (node, value) => {
    node.value = value;
    node.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const byLabel = label => document.querySelector(`[aria-label="${label}"]`);
  const click = text => [...document.querySelectorAll('button')].find(button => button.textContent === text).click();
  await settle();
  byLabel('Adicionar segunda linha para Ana').click();
  const extra = byLabel('Valor em reais para Ana no segundo pedido');
  assert.equal(document.activeElement, extra);
  assert.equal(extra.value, '');
  edit(extra, '225');
  edit(byLabel('Buscar colaboradores'), 'Edgar');
  byLabel('Adicionar segunda linha para Edgar').click();
  edit(byLabel('Buscar colaboradores'), '');
  assert.equal(byLabel('Valor em reais para Ana no segundo pedido').value, '225');
  assert.equal(document.querySelector('select').value, 'BANK_SLIP');
  click('Conferir pedido');
  await settle();
  assert.deepEqual(submitted.items, [{ employeeId: 1, amountCents: 22500 }, { employeeId: 2, amountCents: 22500 }]);
  assert.deepEqual(submitted.additionalItems, [{ employeeId: 1, amountCents: 22500 }]);
  assert.deepEqual([...document.querySelectorAll('.swile-summary h3')].map(heading => heading.textContent), ['Pedido 1', 'Pedido 2']);
  click('Enviar 2 pedidos à Swile');
  await settle();
  assert.match(document.body.textContent, /G1/);
  click('Retomar envio dos pedidos');
  await settle();
  instant = new Date('2026-11-19T00:20:00Z');
  click('Atualizar resumos');
  await settle();
  assert.deepEqual(requests[0], requests[1]);
  click('Retomar envio dos pedidos');
  await settle();
  assert.deepEqual(confirmations, ['1', '2', '2', '2']);
  assert.match(document.body.textContent, /G1/);
  assert.match(document.body.textContent, /G2/);
  const choose = (label, value) => {
    const field = [...document.querySelectorAll('label')].find(node => node.firstChild?.textContent === label);
    field.querySelector('select').value = value;
    field.querySelector('select').dispatchEvent(new window.Event('change'));
  };
  click('Cadastrar provisões dos dois pedidos'); await settle();
  assert.match(document.body.textContent, /Pedido 1 de 2 · G1/);
  choose('Etapa · Obra A', 'Alvenaria');
  click('Continuar');
  choose('Vínculo com folha', 'same');
  choose('Competência para todos', '2026-12');
  click('Continuar');
  choose('Rubrica', 'VALE REFEIÇÃO');
  assert.deepEqual(provisions, [{ reference:'1', prepare:true }]);
  click('Cadastrar e avançar para o próximo pedido'); await settle();
  assert.match(document.body.textContent, /Pedido 2 de 2 · G2/);
  choose('Etapa · Obra A', 'Acabamento');
  click('Continuar');
  choose('Vínculo com folha', 'individual');
  choose('Ana · R$ 225,00', '10');
  click('Continuar');
  choose('Rubrica', 'VALE TRANSPORTE');
  click('Cadastrar provisões'); await settle();
  assert.deepEqual(provisions, [
    { reference:'1', prepare:true },
    { reference:'1', assignments:{
      10:{ stage:'Alvenaria', sheetId:11, rubric:'VALE REFEIÇÃO' },
      20:{ stage:'Alvenaria', sheetId:21, rubric:'VALE REFEIÇÃO' },
    } },
    { reference:'2', prepare:true },
    { reference:'2', assignments:{ 10:{ stage:'Acabamento', sheetId:10, rubric:'VALE TRANSPORTE' } } },
  ]);
  assert.equal(document.querySelectorAll('.swile-summary h3').length, 2);
});

test('Swile recalculates linked employees across search and refresh while preserving individual and zero values', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const calls = [];
  let loads = 0;
  const view = openSwileView({ document, request: async (operation, body) => {
    calls.push([operation, body]);
    if (operation === 'directory') return [
      { id:1, name:'Ana' }, { id:2, name:'Edgar' }, { id:3, name:'Bernardo Notini' },
      ...(++loads === 2 ? [] : [{ id:4, name:'Helison' }]),
    ];
    return { ...body, items:[], totalEmployees:2, creditCents:31737, paymentCents:31737 };
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const edit = (node, value) => { node.value = value; node.dispatchEvent(new window.Event('input', { bubbles:true })); };
  const amount = name => document.querySelector(`[aria-label="Valor em reais para ${name}"]`);
  await settle();
  const unit = document.querySelector('[aria-label="Valor unitário em reais"]');
  const quantity = document.querySelector('[aria-label="Quantidade"]');
  assert.ok(unit, 'Valor Un: deve estar abaixo da busca');
  assert.ok(quantity);
  assert.equal(unit.value, '45');
  assert.equal(quantity.value, '5');
  edit(amount('Edgar'), '180');
  edit(amount('Helison'), '0,00');
  edit(unit, '45,79');
  assert.equal(amount('Ana').value, '228,95');
  assert.equal(amount('Edgar').value, '180');
  assert.equal(amount('Bernardo Notini').value, '');
  assert.equal(amount('Helison').value, '0,00');
  edit(document.querySelector('[type=search]'), 'Edgar');
  edit(quantity, '3');
  const sync = document.querySelector('[aria-label="Atualizar colaboradores"]');
  sync.click(); await settle();
  sync.click(); await settle();
  edit(document.querySelector('[type=search]'), '');
  assert.equal(amount('Ana').value, '137,37');
  assert.equal(amount('Edgar').value, '180');
  assert.equal(amount('Helison').value, '0,00');
  assert.match(document.querySelector('.swile-footer strong').textContent, /2 colaboradores.*317,37/);
  document.querySelector('select').value = 'PIX';
  for (const invalid of ['-1', '1,5', '1e2', '9007199254740992']) {
    edit(quantity, invalid);
    document.querySelector('.swile-footer button').click(); await settle();
    assert.equal(calls.some(([operation]) => operation === 'preview'), false, invalid);
    assert.equal(quantity.getAttribute('aria-invalid'), 'true');
  }
  edit(quantity, '3');
  for (const invalid of ['-45', '45,123', '1e2']) {
    edit(unit, invalid);
    document.querySelector('.swile-footer button').click(); await settle();
    assert.equal(calls.some(([operation]) => operation === 'preview'), false, invalid);
    assert.equal(unit.getAttribute('aria-invalid'), 'true');
  }
  edit(unit, '45,79');
  document.querySelector('.swile-footer button').click(); await settle();
  assert.deepEqual(calls.at(-1)[1].items, [{employeeId:1, amountCents:13737}, {employeeId:2, amountCents:18000}]);
  [...document.querySelectorAll('button')].find(node => node.textContent === 'Editar valores').click();
  assert.equal(unit.value, '45,79');
  assert.equal(quantity.value, '3');
  edit(quantity, '0');
  assert.equal(amount('Ana').value, '0');
  edit(quantity, '5');
  assert.equal(amount('Ana').value, '228,95');
  edit(unit, '0');
  assert.equal(amount('Ana').value, '0');
  assert.equal(amount('Edgar').value, '180');
});

test('Swile clears all amounts and accepts a manual recharge with factors and other recipients blank', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const previews = [];
  const view = openSwileView({ document, now: () => new Date('2026-11-16T14:00:00Z'), request: async (operation, body) => {
    if (operation === 'directory') return [{ id:1, name:'Ana' }, { id:2, name:'Edgar' }];
    previews.push(body);
    return { ...body, items:[], totalEmployees:1, creditCents:1234, paymentCents:1234 };
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const edit = (node, value) => { node.value = value; node.dispatchEvent(new window.Event('input', { bubbles:true })); };
  const amount = name => document.querySelector(`[aria-label="Valor em reais para ${name}"]`);
  await settle();
  const unit = document.querySelector('[aria-label="Valor unitário em reais"]');
  const quantity = document.querySelector('[aria-label="Quantidade"]');
  const clear = document.querySelector('[aria-label="Limpar valores da recarga"]');
  const search = document.querySelector('[type=search]');
  assert.ok(clear?.querySelector('svg'));
  assert.equal(quantity.closest('label').nextElementSibling, clear);
  assert.equal(amount('Ana').value, '225');
  edit(amount('Edgar'), '150');
  edit(search, 'Ana');
  clear.click();
  assert.deepEqual([unit.value, quantity.value, amount('Ana').value], ['', '', '']);
  edit(search, '');
  assert.equal(amount('Edgar').value, '');
  assert.match(document.querySelector('.swile-footer strong').textContent, /0 colaboradores/);
  document.querySelector('select').value = 'PIX';
  document.querySelector('.swile-footer button').click();
  await settle();
  assert.equal(previews.length, 0);
  assert.match(document.querySelector('[role=status]').textContent, /pelo menos um colaborador/);
  edit(amount('Ana'), '12,34');
  document.querySelector('.swile-footer button').click();
  await settle();
  assert.deepEqual(previews[0].items, [{ employeeId:1, amountCents:1234 }]);
});

test('Swile suggests 09:00, respects the Pix minimum and sends the edited Brasília time', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const previews = [];
  const view = openSwileView({ document, now: () => new Date('2026-11-18T15:53:00Z'), request: async (operation, body) => {
    if (operation === 'directory') return [{ id:1, name:'Ana' }];
    if (operation === 'confirm') return { ...previews.at(-1), reference:'local', status:'CREATED', creditCents:22500 };
    previews.push(body);
    return { ...body, items:[], totalEmployees:1, creditCents:22500, paymentCents:22500 };
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  const time = document.querySelector('input[type=time]');
  assert.equal(time?.value, '09:00');
  const payment = document.querySelector('select');
  payment.value = 'PIX';
  payment.dispatchEvent(new window.Event('change'));
  document.querySelector('.swile-credit-trigger').click();
  document.querySelector('[data-date="2026-11-19"]').click();
  assert.equal(time.value, '13:23');
  time.value = '14:15';
  time.dispatchEvent(new window.Event('input'));
  document.querySelector('.swile-footer button').click();
  await settle();
  assert.equal(previews[0].creditTime, '14:15');
  assert.match(document.querySelector('.swile-summary').textContent, /19\/11\/2026 às 14:15/);
  const click = text => [...document.querySelectorAll('button')].find(button => button.textContent === text).click();
  click('Enviar pedido à Swile');
  await settle();
  assert.match(document.querySelector('.swile-summary').textContent, /19\/11\/2026 às 14:15/);
  click('Voltar para recargas');
  assert.equal(time.value, '09:00');
});

test('Swile accepts positive BRL amounts with at most two decimal places', () => {
  for (const [input, expected] of [['225,05', 22505], ['0.1', 10], [' 25 ', 2500],
    ['', null], ['0,00', null], ['1,234', null], ['1e2', null], ['-1', null]]) {
    assert.equal(parseSwileAmount(input), expected, input);
  }
});

test('recarga direta confirmada solicita provisões somente após a escolha Sim', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const calls = [];
  const view = openSwileView({ document, now: () => new Date('2026-11-16T14:00:00Z'), request: async (operation, body) => {
    calls.push([operation, body]);
    if (operation === 'directory') return [{ id:1, name:'Ana Silva' }];
    if (operation === 'preview') return { id:'local-ref', ...body, dueDate:'2026-11-19',
      totalEmployees:1, paymentCents:22500, creditCents:22500, items:[{ name:'Ana Silva', amountCents:22500 }] };
    if (operation === 'confirm') return { reference:'local-ref', orderCode:'SWO123', status:'CREATED',
      creditCents:22500, creditDate:'2026-11-20', provisionAvailable:true };
    if (operation === 'provision') {
      if (body.prepare) return { orderCode:'SWO123', stages:{ 'Obra A':['Alvenaria'] }, rubrics:['VALE REFEIÇÃO'],
        rows:[{ id:'10', name:'Ana Silva', branch:'Obra A', sheets:[] }] };
      return { state:'queued', reference:'local-ref' };
    }
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const click = text => [...document.querySelectorAll('button')].find(button => button.textContent === text).click();
  await settle();
  assert.doesNotMatch(document.body.textContent, /cadastrar a provisão/);
  document.querySelector('select').value = 'PIX';
  click('Conferir pedido'); await settle();
  assert.match(document.body.textContent, /Pix com prazo previsto em 19\/11\/2026/);
  click('Enviar pedido à Swile'); await settle();
  assert.match(document.body.textContent, /Deseja cadastrar a provisão de pagamento desta recarga/);
  assert.equal(calls.at(-1)[0], 'confirm');
  click('Sim, cadastrar provisões'); await settle();
  assert.deepEqual(calls.at(-1), ['provision', { reference:'local-ref', prepare:true }]);
  const choose = value => { document.querySelector('.swile-provision-form select').value = value; };
  choose('Alvenaria'); click('Continuar');
  choose('none'); click('Continuar');
  choose('VALE REFEIÇÃO'); click('Cadastrar provisões'); await settle();
  assert.deepEqual(calls.at(-1), ['provision', { reference:'local-ref',
    assignments:{ 10:{ stage:'Alvenaria', sheetId:null, rubric:'VALE REFEIÇÃO' } } }]);
  assert.match(document.body.textContent, /Cadastro das provisões solicitado/);
});

test('recarga do vale usa apenas os colaboradores lançados e seus subtotais na conferência Swile', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const calls = [];
  let handled;
  const view = openSwileView({ document, now: () => new Date('2026-11-16T14:00:00Z'),
    mealItems: [{ name:'Ána Silva', subtotal:47.13 }, { name:'Rafael Souza', subtotal:90 }],
    onClose: value => { handled = value; },
    request: async (operation, body) => {
      calls.push([operation, body]);
      if (operation === 'directory') return [{ id:21, name:'ANA SILVA' }, { id:22, name:'Rafael Souza' }, { id:23, name:'Outro funcionário' }];
      if (operation === 'preview') return { id:'p1', ...body, items:[{name:'ANA SILVA', amountCents:4713},{name:'Rafael Souza', amountCents:9000}],
        totalEmployees:2, creditCents:13713, paymentCents:13800 };
      return { reference:'p1', orderCode:'SWO1', status:'WAITING_PAYMENT', creditCents:13713, creditDate:'2026-11-20' };
    },
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const click = text => [...document.querySelectorAll('button')].find(button => button.textContent === text).click();
  await settle();
  assert.deepEqual([...document.querySelectorAll('.swile-person strong')].map(node => node.textContent), ['ANA SILVA', 'Rafael Souza']);
  assert.ok([...document.querySelectorAll('.swile-person input')].every(input => input.readOnly));
  document.querySelector('select').value = 'BANK_SLIP';
  click('Conferir pedido'); await settle();
  assert.deepEqual(calls.at(-1), ['preview', { items:[{ employeeId:21, amountCents:4713 }, { employeeId:22, amountCents:9000 }],
    creditDate:'2026-11-20', creditTime:'09:00', paymentMethod:'BANK_SLIP', dueDate:'2026-11-18', source:'meal' }]);
  assert.equal(document.querySelector('textarea').value, '');
  document.querySelector('textarea').value = 'Vale alimentação da obra';
  click('Enviar pedido à Swile'); await settle();
  assert.deepEqual(calls.at(-1), ['confirm', { id:'p1', invoiceText:'Vale alimentação da obra' }]);
  click('Voltar ao lançamento');
  assert.equal(handled, true);
});

test('recarga do vale bloqueia todo o pedido se houver homônimo ou cadastro ausente na Swile', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  let calls = 0;
  const view = openSwileView({ document, mealItems:[{ name:'Ana Silva', subtotal:35 }, { name:'José Santos', subtotal:70 }],
    request: async operation => {
      calls++;
      assert.equal(operation, 'directory');
      return [{ id:21, name:'ANA SILVA' }, { id:22, name:'Ana Silva' }];
    },
  });
  t.after(() => { view.close(); window.close(); });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(document.querySelector('[role="status"]').textContent, /Ana Silva.*José Santos/s);
  assert.equal(document.querySelector('.swile-footer button').disabled, true);
  document.querySelector('.swile-footer button').click();
  assert.equal(calls, 1);
});

test('recarga do vale com resposta incerta só verifica a mesma referência', async t => {
  const { window } = new JSDOM('<body></body>'), { document } = window;
  const confirmations = [];
  const view = openSwileView({ document, now: () => new Date('2026-11-16T14:00:00Z'), mealItems:[{ name:'Ana', subtotal:50 }],
    request: async (operation, body) => {
      if (operation === 'directory') return [{ id:21, name:'Ana' }];
      if (operation === 'preview') return { id:'p1', ...body, items:[{ name:'Ana', amountCents:5000 }],
        totalEmployees:1, creditCents:5000, paymentCents:5000 };
      confirmations.push(body.id);
      if (confirmations.length === 1) throw new Error('Envio sem confirmação');
      return { reference:'p1', status:'WAITING_PAYMENT', creditCents:5000, creditDate:'2026-11-20' };
    },
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const button = text => [...document.querySelectorAll('button')].find(node => node.textContent === text);
  await settle();
  document.querySelector('select').value = 'PIX';
  button('Conferir pedido').click(); await settle();
  button('Enviar pedido à Swile').click(); await settle();
  assert.equal(button('Editar data e pagamento'), undefined);
  button('Verificar o mesmo envio').click(); await settle();
  assert.deepEqual(confirmations, ['p1', 'p1']);
  assert.match(document.body.textContent, /Aguardando pagamento/);
});

test('Swile keeps amounts across search and submits only after review', async () => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { document } = window;
  const calls = [];
  let directoryLoads = 0;
  const view = openSwileView({ document, now: () => new Date('2026-11-16T14:00:00Z'), request: async (operation, body) => {
    calls.push([operation, body]);
    if (operation === 'directory') {
      directoryLoads++;
      return [
        { id: 1, name: 'Pessoa A', hasActiveCard: true },
        ...(directoryLoads !== 2 ? [{ id: 2, name: 'Pessoa B', hasActiveCard: false }] : []),
        { id: 3, name: 'BERNARDO NOTINI MOREIRA BAHIA' },
        { id: 4, name: ' Rafael da Silva' },
        ...(directoryLoads > 1 ? [{ id: 5, name: 'Pessoa C' }] : []),
      ];
    }
    if (operation === 'preview') return {
      id: 'preview', items: [{ name: 'Pessoa A', amountCents: 1234 }, { name: 'Pessoa C', amountCents: 22500 }],
      totalEmployees: 2, creditCents: 23734, paymentCents: 23800,
      paymentMethod: 'PIX', creditDate: body.creditDate, creditTime: body.creditTime,
    };
    if (operation === 'confirm') return {
      reference: 'preview', orderCode: 'SWO123', status: 'WAITING_PAYMENT',
      creditCents: 23734, creditDate: '2026-12-02',
    };
    throw new Error(operation);
  } });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const click = text => [...document.querySelectorAll('button')].find(button => button.textContent === text).click();
  const input = (element, value) => {
    element.value = value;
    element.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  const amount = name => document.querySelector(`[aria-label="Valor em reais para ${name}"]`);
  try {
    await settle();
    assert.match(document.body.textContent, /Multibenefícios.*Cartão físico ativo/s);
    assert.equal(amount('Pessoa A').value, '225');
    assert.equal(amount('Pessoa B').value, '225');
    assert.equal(amount('BERNARDO NOTINI MOREIRA BAHIA').value, '');
    assert.equal(amount(' Rafael da Silva').value, '');
    assert.match(document.querySelector('.swile-footer [aria-live=polite]').textContent, /2 colaboradores · R\$\s*450$/);
    assert.equal([...document.querySelectorAll('button')].some(button => button.textContent === 'Pedidos enviados'), false);
    const sync = document.querySelector('header button[aria-label="Atualizar colaboradores"]');
    assert.ok(sync.querySelector('svg'));
    assert.equal(sync.nextElementSibling.textContent, 'Fechar');
    input(amount('Pessoa A'), '12,34');
    input(amount('Pessoa B'), '');
    input(document.querySelector('[type=search]'), 'Pessoa B');
    assert.equal(amount('Pessoa A'), null);
    sync.click();
    await settle();
    assert.equal(amount('Pessoa B'), null);
    sync.click();
    await settle();
    assert.equal(amount('Pessoa B').value, '');
    input(document.querySelector('[type=search]'), '');
    assert.equal(amount('Pessoa A').value, '12,34');
    assert.equal(amount('Pessoa C').value, '225');
    document.querySelector('.swile-credit-trigger').click();
    document.querySelector('[aria-label="Próximo mês"]').click();
    document.querySelector('[data-date="2026-12-02"]').click();
    document.querySelector('select').value = 'PIX';
    click('Conferir pedido');
    await settle();
    assert.deepEqual(calls, [
      ['directory', {}],
      ['directory', {}],
      ['directory', {}],
      ['preview', { items: [{ employeeId: 1, amountCents: 1234 }, { employeeId: 5, amountCents: 22500 }], creditDate: '2026-12-02', creditTime: '09:00', paymentMethod: 'PIX' }],
    ]);
    assert.match(document.body.textContent, /Total a pagar · R\$\s*238(?!,)/);
    const description = document.querySelector('label:has(textarea)');
    assert.match(description.textContent, /Descrição na nota fiscal/);
    const note = description.querySelector('textarea');
    assert.equal(note.value, 'CNO :90.025.44060/72 RUA ANTÔNIO TORRES DOS SANTOS NÚMERO 134');
    assert.equal(note.maxLength, 255);
    input(note, 'CNO da obra revisado');
    click('Editar valores');
    click('Conferir pedido');
    await settle();
    assert.equal(document.querySelector('textarea').value, 'CNO da obra revisado');
    assert.equal(calls.some(([operation]) => operation === 'confirm'), false);
    click('Enviar pedido à Swile');
    await settle();
    assert.deepEqual(calls.at(-1), ['confirm', { id: 'preview', invoiceText: 'CNO da obra revisado' }]);
    assert.match(document.body.textContent, /Aguardando pagamento.*SWO123/s);
    click('Voltar para recargas');
    assert.equal(amount('Pessoa B').value, '225');
    assert.equal(amount('BERNARDO NOTINI MOREIRA BAHIA').value, '');
  } finally {
    view.close();
    window.close();
  }
});

test('Swile schedules the nearest eligible Friday and recalculates the latest boleto due date', async t => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { document } = window;
  const calls = [];
  const view = openSwileView({
    document, now: () => new Date('2026-11-16T14:00:00Z'),
    request: async (operation, body) => {
      calls.push([operation, body]);
      if (operation === 'directory') return [{ id: 1, name: 'Pessoa A' }];
      return { ...body, items: [], totalEmployees: 1, creditCents: 22500, paymentCents: 22500 };
    },
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  const credit = document.querySelector('.swile-credit-trigger');
  const due = document.querySelector('output');
  const payment = document.querySelector('select');
  const setPayment = value => {
    payment.value = value;
    payment.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const click = text => [...document.querySelectorAll('button')].find(button => button.textContent === text).click();

  assert.equal(credit.textContent, '20/11/2026');
  setPayment('BANK_SLIP');
  assert.equal(due.textContent, '18/11/2026');
  credit.click();
  document.querySelector('[aria-label="Próximo mês"]').click();
  document.querySelector('[data-date="2026-12-01"]').click();
  assert.equal(due.textContent, '29/11/2026');
  setPayment('PIX');
  assert.equal(credit.textContent, '01/12/2026');
  assert.equal(due.closest('label').hidden, true);
  assert.equal(due.textContent, '');
  assert.match(document.querySelector('.swile-pix-deadline').textContent, /Pix.+30\/11\/2026/i);
  setPayment('BANK_SLIP');
  assert.equal(due.textContent, '29/11/2026');
  credit.click();
  document.querySelector('[aria-label="Mês anterior"]').click();
  document.querySelector('[data-date="2026-11-20"]').click();
  click('Conferir pedido');
  await settle();
  assert.deepEqual(calls.at(-1), ['preview', {
    items: [{ employeeId: 1, amountCents: 22500 }],
    creditDate: '2026-11-20', creditTime: '09:00', paymentMethod: 'BANK_SLIP', dueDate: '2026-11-18',
  }]);
  assert.match(document.body.textContent, /Boleto com vencimento em 18\/11\/2026/);
});

test('Swile advances the automatic Friday when boleto needs more time, preserving an eligible manual date', async t => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { document } = window;
  const view = openSwileView({
    document, now: () => new Date('2026-11-12T14:00:00Z'),
    request: async () => [{ id: 1, name: 'Pessoa A' }],
  });
  t.after(() => { view.close(); window.close(); });
  await new Promise(resolve => setImmediate(resolve));
  const credit = document.querySelector('.swile-credit-trigger');
  const due = document.querySelector('output');
  const payment = document.querySelector('select');
  const setPayment = value => {
    payment.value = value;
    payment.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  assert.equal(credit.textContent, '13/11/2026');
  setPayment('BANK_SLIP');
  assert.equal(credit.textContent, '20/11/2026');
  assert.equal(due.textContent, '18/11/2026');
  setPayment('PIX');
  assert.equal(credit.textContent, '13/11/2026');
  credit.click();
  document.querySelector('[data-date="2026-11-17"]').click();
  setPayment('BANK_SLIP');
  assert.equal(credit.textContent, '17/11/2026');
  assert.equal(due.textContent, '15/11/2026');
});

test('Swile refreshes an automatic date when the UTC cutoff changes before review', async t => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { document } = window;
  let instant = new Date('2026-11-11T23:58:00Z');
  let preview;
  const view = openSwileView({
    document, now: () => instant,
    request: async (operation, body) => {
      if (operation === 'directory') return [{ id: 1, name: 'Pessoa A' }];
      preview = body;
      return { ...body, items: [], totalEmployees: 1, creditCents: 22500, paymentCents: 22500 };
    },
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  const payment = document.querySelector('select');
  payment.value = 'BANK_SLIP';
  payment.dispatchEvent(new window.Event('change'));
  assert.equal(document.querySelector('.swile-credit-trigger').textContent, '13/11/2026');
  instant = new Date('2026-11-12T00:01:00Z');
  [...document.querySelectorAll('button')].find(button => button.textContent === 'Conferir pedido').click();
  await settle();
  assert.equal(preview?.creditDate, '2026-11-20');
  assert.equal(preview?.dueDate, '2026-11-18');
});

test('Swile disables unavailable dates in the calendar before they can be selected', async t => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { document } = window;
  const view = openSwileView({
    document, now: () => new Date('2026-11-16T14:00:00Z'),
    request: async () => [{ id: 1, name: 'Pessoa A' }],
  });
  t.after(() => { view.close(); window.close(); });
  await new Promise(resolve => setImmediate(resolve));
  const credit = document.querySelector('button[aria-label^="Data de crédito"]');
  const day = value => document.querySelector(`button[data-date="${value}"]`);
  const payment = document.querySelector('select');
  const setPayment = value => {
    payment.value = value;
    payment.dispatchEvent(new window.Event('change'));
  };

  assert.equal(document.querySelector('input[type=date]'), null);
  assert.equal(credit.getAttribute('aria-expanded'), 'false');
  credit.click();
  assert.equal(day('2026-11-15').disabled, true);
  assert.equal(day('2026-11-16').disabled, true);
  assert.equal(day('2026-11-17').disabled, false);
  assert.equal(document.querySelector('[aria-label="Mês anterior"]').disabled, true);

  setPayment('BANK_SLIP');
  assert.equal(day('2026-11-17').disabled, true);
  day('2026-11-17').click();
  assert.equal(credit.getAttribute('aria-expanded'), 'true');
  assert.match(credit.textContent, /20\/11\/2026/);
  assert.equal(day('2026-11-18').disabled, false);
  day('2026-11-18').click();
  assert.equal(credit.getAttribute('aria-expanded'), 'false');
  assert.match(credit.textContent, /18\/11\/2026/);
  assert.equal(document.querySelector('output').textContent, '16/11/2026');

  setPayment('PIX');
  credit.click();
  assert.equal(day('2026-11-17').disabled, false);
  day('2026-11-17').click();
  setPayment('BANK_SLIP');
  assert.match(credit.textContent, /20\/11\/2026/);
  assert.equal(document.querySelector('output').textContent, '18/11/2026');
  credit.click();
  document.querySelector('[aria-label="Próximo mês"]').click();
  assert.equal(day('2026-12-01').disabled, false);
  day('2026-12-01').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(credit.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, credit);
});

test('Swile prepares a cancellation request for each eligible open order only', async t => {
  const { window } = new JSDOM('<main id="app"></main>');
  const { document } = window;
  const order = { orderCode: 'G101', status: 'WAITING_PAYMENT', creditCents: 5500,
    documents: [{ orderCode: 'G101', kind: 'boleto' }] };
  const view = openSwileView({ document, gallery: true, request: async (_operation, body) =>
    body.gallery === 'history' ? [order] : [
      order,
      { orderCode: 'G202', status: 'PAID', creditCents: 135000 },
      { orderCode: 'G303', status: 'PROCESSING', creditCents: 5500 },
    ],
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const links = () => [...document.querySelectorAll('a')].filter(link =>
    link.textContent === 'Solicitar cancelamento');
  await settle();
  assert.equal(links().length, 2);
  for (const [index, code] of ['G101', 'G202'].entries()) {
    const link = links()[index];
    const url = new URL(link.href);
    assert.match(link.parentElement.textContent, new RegExp(code));
    assert.equal(link.getAttribute('aria-label'), `Solicitar cancelamento do pedido ${code} na Swile`);
    assert.equal(url.origin + url.pathname, 'https://ajuda.swile.com.br/hc/pt-br/requests/new');
    assert.equal(url.searchParams.get('tf_subject'), `Cancelamento do pedido ${code}`);
    assert.match(url.searchParams.get('tf_description'), new RegExp(code));
    assert.equal(link.rel, 'noopener noreferrer');
  }
  [...document.querySelectorAll('button')].find(button => button.textContent === 'Histórico').click();
  await settle();
  assert.equal(links().length, 0);
});

test('Swile gallery opens the PDF for the exact order and shows documents as they arrive', async t => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const { document } = window;
  const calls = [];
  const opened = [];
  let invoiceIssued = false;
  const view = openSwileView({ document, gallery: true,
    previewDocument: (blob, name, resolveReturnFocus) => opened.push([blob, name, resolveReturnFocus()]),
    request: async (operation, body) => {
      calls.push([operation, body]);
      if (body.document) return { fileName: 'Nota fiscal Swile A.pdf', base64: 'JVBERi0=' };
      if (!body.orderCode) return [{ orderCode: 'GROUP', status: 'WAITING_PAYMENT', creditCents: 10000 }];
      return { orderCode: 'GROUP', status: 'WAITING_PAYMENT', creditCents: 10000, items: [], documents: [
        { orderCode: 'A', kind: 'boleto' },
        ...(invoiceIssued ? [{ orderCode: 'A', kind: 'invoice' }] : []),
      ] };
    },
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const click = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text)).click();
  await settle();
  click('GROUP');
  await settle();
  assert.match(document.body.textContent, /Aguardando nota fiscal/);
  assert.ok([...document.querySelectorAll('button')].find(b => b.textContent === 'Boleto · A'));
  invoiceIssued = true;
  click('Voltar aos pedidos');
  await settle();
  click('Histórico');
  await settle();
  click('GROUP');
  await settle();
  click('Nota fiscal');
  await settle();
  assert.deepEqual(calls.at(-1), ['orders', { orderCode: 'GROUP', document: { orderCode: 'A', kind: 'invoice' } }]);
  assert.equal(opened[0][1], 'Nota fiscal Swile A.pdf');
  assert.equal(opened[0][2].textContent, 'Nota fiscal · A');
  assert.equal(await opened[0][0].text(), '%PDF-');
});

test('Swile opens the left PDF shortcut for the exact order in both gallery tabs', async t => {
  const { window } = new JSDOM('<main id="app"></main>');
  const { document } = window;
  const files = [{ orderCode: 'A', kind: 'boleto' }, { orderCode: 'B', kind: 'invoice' }];
  const calls = [];
  const opened = [];
  const view = openSwileView({
    document, gallery: true,
    previewDocument: async (blob, name, focus) => opened.push([await blob.text(), name, focus()]),
    previewDocuments: async (items, options) => {
      const selected = items[1];
      opened.push([await (await selected.source({ signal: options.signal })).text(), selected.label, options.resolveReturnFocus()]);
      assert.strictEqual(options.signal.aborted, false);
      options.onClose();
    },
    request: async (_, payload) => {
      calls.push(payload);
      if (payload.document) return { fileName: 'Swile.pdf', base64: 'JVBERi0=' };
      return [{ orderCode: 'GROUP', creditCents: 5000, documents: payload.gallery === 'history' ? [files[0]] : files },
        { orderCode: 'EMPTY', creditCents: 5000, documents: [] }];
    },
  });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  const buttons = document.querySelectorAll('.swile-gallery-pdf');
  assert.equal(buttons.length, 1);
  const button = buttons[0];
  assert.ok(button.nextElementSibling.matches('.swile-gallery-order'));
  button.click();
  await settle();
  assert.deepEqual(opened[0], ['%PDF-', 'Nota fiscal · B', button]);
  assert.deepEqual(calls, [{ gallery: 'pending', snapshot: true }, { orderCode: 'GROUP', document: files[1] }]);
  [...document.querySelectorAll('button')].find(b => b.textContent === 'Histórico').click();
  await settle();
  const historical = document.querySelector('.swile-gallery-pdf');
  historical.click();
  await settle();
  assert.deepEqual(opened[1], ['%PDF-', 'Swile.pdf', historical]);
  assert.deepEqual(calls.at(-1), { orderCode: 'GROUP', document: files[0] });
  assert.ok(document.querySelector('.swile-gallery-toolbar'));
});

test('Swile gallery is a separate screen and can open an older completed order', async t => {
  const { window } = new JSDOM('<!doctype html><body><main id="app"><button>Galeria Swile</button></main></body>');
  const { document } = window;
  const opener = document.querySelector('button');
  opener.focus();
  const order = { orderCode: 'SWO123', status: 'APPROVED_PARTIALLY', creditDate: '2026-11-17', creditCents: 22505 };
  const oldOrder = { orderCode: 'SWO90', status: 'APPROVED', requestDate: '2026-03-16', creditCents: 10000 };
  const calls = [];
  let pendingOrderClosed = false;
  let wentHome = false;
  const onHome = () => {
    assert.equal(document.querySelector('main.swile-gallery-page'), null);
    assert.equal(document.querySelector('#app').hasAttribute('inert'), false);
    wentHome = true;
  };
  const view = openSwileView({ document, gallery: true, onHome, request: async (operation, payload) => {
    calls.push([operation, payload]);
    if (payload.gallery === 'history') return payload.orderCode ? { ...oldOrder, items: [] } : [order, oldOrder];
    if (!payload.orderCode) return [order];
    if (pendingOrderClosed) throw Object.assign(new Error('Este pedido saiu dos pedidos em suspenso. Atualize a galeria.'), { status: 404 });
    return { ...order, items: [
      { name: 'Pessoa A', amountCents: 12505, status: 'APPROVED', creditDate: '2026-11-17' },
      { name: 'Pessoa B', amountCents: 10000, status: null, orderStatus: 'APPROVED_PARTIALLY', creditDate: '2026-11-18' },
    ] };
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  assert.equal(document.querySelector('dialog'), null);
  assert.ok(document.querySelector('#app').hasAttribute('inert'));
  const screen = document.querySelector('main.swile-gallery-page');
  const header = screen.querySelector('header');
  assert.equal(header.querySelector('h1.screen-navigation-title')?.textContent, 'Galeria Swile');
  const back = header.querySelector('nav button[aria-label="Voltar ao RH"]');
  assert.ok(back);
  const sync = header.querySelector(':scope > [data-gallery-refresh]');
  assert.ok(sync);
  const findButton = text => [...screen.querySelectorAll('button')].find(button => button.textContent.includes(text));
  assert.match(screen.textContent, /Galeria Swile.*Em aberto.*SWO123.*225,05/s);
  findButton('SWO123').click();
  await settle();
  assert.match(screen.textContent, /Pessoa A.*125,05.*Nº do cartão.*Não informado.*Crédito concluído.*17\/11\/2026.*Data efetuada.*Não informada/s);
  assert.match(screen.textContent, /Pessoa B.*100,00.*Status da cargaNão informado.*18\/11\/2026.*Status do pedidoCrédito parcial/s);
  pendingOrderClosed = true;
  sync.click();
  await settle();
  assert.match(screen.querySelector('.swile-note').textContent, /pedidos em aberto/);
  assert.equal(sync.disabled, false);
  findButton('Voltar aos pedidos').click();
  await settle();
  findButton('Histórico').click();
  await settle();
  assert.match(screen.textContent, /SWO90.*16\/03\/2026/s);
  findButton('SWO90').click();
  await settle();
  assert.match(screen.textContent, /Pedido SWO90.*Crédito concluído/s);
  sync.click();
  await settle();
  assert.match(screen.textContent, /Pedido SWO90.*Crédito concluído/s);
  findButton('Voltar aos pedidos').click();
  await settle();
  sync.click();
  await settle();
  assert.deepEqual(calls, [
    ['orders', { gallery: 'pending', snapshot: true }],
    ['orders', { gallery: 'pending', orderCode: 'SWO123' }],
    ['orders', { gallery: 'pending', orderCode: 'SWO123' }],
    ['orders', { gallery: 'pending', snapshot: true }],
    ['orders', { gallery: 'history', snapshot: true }],
    ['orders', { gallery: 'history', orderCode: 'SWO90' }],
    ['orders', { gallery: 'history', orderCode: 'SWO90' }],
    ['orders', { gallery: 'history', snapshot: true }],
    ['orders', { gallery: 'history', refresh: true }],
  ]);
  assert.equal(findButton('Atualizar pedidos'), undefined);
  back.click();
  assert.equal(screen.isConnected, false);
  assert.equal(document.querySelector('#app').hasAttribute('inert'), false);
  assert.equal(document.activeElement, opener);
  const reopened = openSwileView({ document, gallery: true, request: async () => [] });
  t.after(() => reopened.close());
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(document.querySelector('main.swile-gallery-page'), null);
  assert.equal(document.activeElement, opener);
  const homeView = openSwileView({ document, gallery: true, onHome, request: async () => [] });
  t.after(() => homeView.close());
  document.querySelector('.swile-gallery-page nav button[aria-label="Início"]').click();
  assert.equal(wentHome, true);
});

test('Swile keeps open orders visible and spins the sync icon until the direct query settles', async t => {
  const { window } = new JSDOM('<main id="app"></main>');
  const { document } = window;
  const order = { orderCode: 'SWO123', status: 'WAITING_PAYMENT', creditCents: 10000 };
  const pendingQueries = [];
  const view = openSwileView({ document, gallery: true, request: (operation, payload, { signal }) => {
    assert.deepEqual([operation, payload], ['orders', {
      gallery: 'pending', ...(pendingQueries.length ? { refresh: true } : { snapshot: true }),
    }]);
    const response = Promise.withResolvers();
    pendingQueries.push({ ...response, signal });
    return response.promise;
  } });
  t.after(() => { view.close(); window.close(); });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const screen = document.querySelector('.swile-gallery-page');
  const sync = screen.querySelector('header > [data-gallery-refresh]');
  assert.equal(sync.getAttribute('aria-label'), 'Sincronizar pedidos da Swile');
  assert.equal(sync.getAttribute('aria-busy'), null);
  pendingQueries[0].resolve([order]);
  await settle();

  sync.click();
  sync.click();
  assert.equal(sync.getAttribute('aria-busy'), 'true');
  assert.equal(sync.disabled, true);
  assert.equal(pendingQueries.length, 2);
  assert.match(screen.querySelector('.swile-order-list').textContent, /SWO123.*Aguardando pagamento/s);
  pendingQueries[1].reject(new Error('A Swile está indisponível.'));
  await settle();
  assert.equal(sync.getAttribute('aria-busy'), null);
  assert.equal(sync.disabled, false);
  assert.match(screen.textContent, /A Swile está indisponível.*Aguardando pagamento/s);

  sync.click();
  assert.equal(sync.getAttribute('aria-busy'), 'true');
  assert.equal(pendingQueries.length, 3);
  pendingQueries[2].resolve([{ ...order, status: 'PAID' }]);
  await settle();
  assert.match(screen.textContent, /Pagamento confirmado/);
  assert.doesNotMatch(screen.textContent, /Aguardando pagamento|A Swile está indisponível/);
  assert.equal(sync.getAttribute('aria-busy'), null);
  assert.equal(sync.disabled, false);

  sync.click();
  screen.querySelector('[aria-label="Voltar ao RH"]').click();
  assert.equal(pendingQueries[3].signal.aborted, true);
  pendingQueries[3].resolve([]);
  await settle();
  assert.equal(screen.isConnected, false);
});

test('Swile uses the portal token and demo mode never sends a request', async () => {
  const calls = [];
  const options = { apiBaseUrl: 'https://example.com', tokenProvider: async () => 'test-token', fetchImpl: async (url, init) => {
    calls.push([url, init]);
    return Response.json({ status: 'processed', messages: [], swile: [] });
  } };
  const client = createChatClient(options);
  assert.deepEqual(await client.swileRequest('directory'), []);
  assert.match(calls[0][0], /\/api\/portal-chat$/);
  assert.equal(calls[0][1].headers.Authorization, 'Bearer test-token');
  assert.deepEqual(JSON.parse(calls[0][1].body), { action: 'swile_directory' });
  await client.swileRequest('orders', { gallery: 'pending' });
  await client.swileRequest('orders', { gallery: 'pending' });
  for (const [, init] of calls.slice(1)) {
    assert.equal(init.cache, 'no-store');
    assert.deepEqual(JSON.parse(init.body), { action: 'swile_orders', gallery: 'pending' });
  }
  const demo = createChatClient({ ...options, apiPrefix: '/api/demo' });
  await assert.rejects(demo.swileRequest('confirm', { id: 'test' }), /ambiente da empresa/);
  assert.equal(calls.length, 3);
});
