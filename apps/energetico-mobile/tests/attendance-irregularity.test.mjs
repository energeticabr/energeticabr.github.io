import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceIrregularity } from '../src/chat/attendance-irregularity.js';
import { listUnjustifiedAttendance, readAttendanceIrregularity, saveAttendanceIrregularity } from '../src/chat/attendance-irregularity-data.js';
import { buildAttendanceRhidBadge } from '../src/chat/attendance-rhid-badges.js';

for (const date of ['2026-12-14', '2026-12-15']) {
  test(`${date}: jornada de 9h só exige justificativa acima de 30 minutos de variação`, () => {
    for (const minutes of [510, 511, 524, 525, 540, 569, 570]) {
      assert.equal(attendanceIrregularity({ date, minutes }), null, `${minutes} minutos dentro da tolerância`);
    }
    assert.deepEqual(attendanceIrregularity({ date, minutes: 509 }),
      { date, minutes: 509, limit: '8h30 a 9h30', duration: '8h29', direction: 'below', completePunches: false });
    assert.deepEqual(attendanceIrregularity({ date, minutes: 571 }),
      { date, minutes: 571, limit: '8h30 a 9h30', duration: '9h31', direction: 'above', completePunches: false });
  });
}

for (const date of ['2026-12-16', '2026-12-17', '2026-12-18']) {
  test(`${date}: jornada de 8h aceita inclusive 7h30 e 8h30 sem justificativa`, () => {
    for (const minutes of [450, 451, 459, 460, 480, 500, 501, 502, 509, 510]) {
      assert.equal(attendanceIrregularity({ date, minutes }), null, `${minutes} minutos dentro da tolerância`);
    }
    assert.deepEqual(attendanceIrregularity({ date, minutes: 449 }),
      { date, minutes: 449, limit: '7h30 a 8h30', duration: '7h29', direction: 'below', completePunches: false });
    assert.deepEqual(attendanceIrregularity({ date, minutes: 511 }),
      { date, minutes: 511, limit: '7h30 a 8h30', duration: '8h31', direction: 'above', completePunches: false });
  });
}

test('fim de semana e jornadas desconhecidas não disparam', () => {
  assert.equal(attendanceIrregularity({ date: '2026-10-17', minutes: 100 }), null);
  assert.equal(attendanceIrregularity({ date: '2026-10-18', minutes: 700 }), null);
  assert.equal(attendanceIrregularity({ date: '2026-10-12' }), null);
});

test('uma batida isolada exige justificativa pelos três horários faltantes', () => {
  const date = '2026-10-16';
  const badge = buildAttendanceRhidBadge({ presenceId: '2266', name: 'HELISON ROSA LUIS', date }, {
    date, rows: [{ Id: 'rhid-17', ID_PESSOA_RHID: '17', NOME_COLABORADOR: 'HELISON ROSA LUIS',
      DATA_REFERENCIA: date, BATIDAS_RHID: '06:52' }],
  });
  assert.equal(badge.status, 'inconsistent');
  assert.deepEqual(attendanceIrregularity(badge)?.missingPunches, ['S1', 'H2', 'S2']);
});

test('horários em branco exigem justificativa mesmo com minutos dentro da faixa', () => {
  assert.deepEqual(attendanceIrregularity({ date: '2026-10-16', minutes: 460, status: 'present',
    punches: { entry1: '07:00', exit1: '14:40', entry2: null, exit2: null } })?.missingPunches, ['H2', 'S2']);
  assert.deepEqual(attendanceIrregularity({ date: '2026-10-16', status: 'absent' })?.missingPunches,
    ['H1', 'S1', 'H2', 'S2']);
  assert.equal(attendanceIrregularity({ date: '2026-10-16', status: 'unavailable' }), null);
});

test('salva apenas IRREGULARIDADES no registro e data esperados, com ETag', async () => {
  const calls = [];
  const repository = {
    resolveList: async (...args) => { calls.push(['resolve', ...args]); return { status: 'resolved', id: 'list-id' }; },
    getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
    getItem: async () => ({ id: '2249', '@odata.etag': '"2"', fields: { DATA: '2026-10-12', PRESENCA: 'PENDENTE' } }),
    updateItem: async (...args) => { calls.push(['update', ...args]); return { id: '2249' }; },
  };
  await saveAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12', explanation: 'Saída autorizada.' });
  assert.deepEqual(calls[0].slice(1, 3), ['personal', ['DESCRITIVOPRESENCA']]);
  assert.deepEqual(calls[1].slice(1), ['personal', 'list-id', '2249', { IRREGULARIDADES: 'Saída autorizada.' }, { eTag: '"2"' }]);
});

for (const explanation of ['FERIADO', 'feriado', '  FeRiAdO  ']) {
  test(`submeter ${JSON.stringify(explanation)} grava ausência e motivo junto da justificativa, na mesma versão`, async () => {
    const writes = [];
    const repository = {
      resolveList: async () => ({ status: 'resolved', id: 'presence-list' }),
      getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
      getItem: async () => ({ id: '2389', '@odata.etag': '"2"', fields: {
        DATA: '2026-11-02T03:00:00Z', PRESENCA: 'PENDENTE', VLORDIARIO: '181', ATIVIDADEEXECUTADA: 'CONCRETAGEM LAJE',
      } }),
      updateItem: async (...args) => writes.push(args),
    };
    const result = await saveAttendanceIrregularity({ repository, id: '2389', date: '2026-11-02', explanation });
    assert.deepEqual(writes, [['personal', 'presence-list', '2389', {
      IRREGULARIDADES: explanation.trim(), PRESENCA: 'AUSENTE', MOTIVACAO: 'FERIADO',
    }, { eTag: '"2"' }]]);
    assert.deepEqual(result, { id: '2389', date: '2026-11-02', presence: 'AUSENTE' });
  });
}

for (const explanation of ['Não foi feriado', 'Feriado trabalhado', 'Véspera de feriado', 'Saída autorizada.', 'NADA A APONTAR']) {
  test(`justificativa ${JSON.stringify(explanation)} não altera presença nem motivação`, async () => {
    let saved;
    const repository = {
      resolveList: async () => ({ status: 'resolved', id: 'presence-list' }),
      getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
      getItem: async () => ({ id: '2389', '@odata.etag': '"2"', fields: { DATA: '2026-11-02' } }),
      updateItem: async (site, list, id, fields) => { saved = fields; },
    };
    const result = await saveAttendanceIrregularity({ repository, id: '2389', date: '2026-11-02', explanation });
    assert.deepEqual(saved, { IRREGULARIDADES: explanation });
    assert.deepEqual(result, { id: '2389', date: '2026-11-02' });
  });
}

test('conflito ao submeter feriado não publica sucesso nem repete uma escrita parcial', async () => {
  let writes = 0;
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'presence-list' }),
    getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
    getItem: async () => ({ id: '2389', '@odata.etag': '"2"', fields: { DATA: '2026-11-02', PRESENCA: 'PENDENTE' } }),
    updateItem: async () => { writes++; throw Object.assign(new Error('Versão alterada'), { status: 412 }); },
  };
  await assert.rejects(saveAttendanceIrregularity({ repository, id: '2389', date: '2026-11-02', explanation: 'FERIADO' }), /Versão alterada/);
  assert.equal(writes, 1);
});

for (const presence of ['PRESENTE', 'AUSENTE', undefined]) {
  test(`submeter feriado recusa sobrescrever presença atual ${presence ?? 'não consultada'}`, async () => {
    let writes = 0;
    const repository = {
      resolveList: async () => ({ status: 'resolved', id: 'presence-list' }),
      getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
      getItem: async () => ({ id: '2389', '@odata.etag': '"9"', fields: {
        DATA: '2026-11-02', PRESENCA: presence, MOTIVACAO: 'TRABALHOU',
      } }),
      updateItem: async () => { writes++; },
    };
    await assert.rejects(saveAttendanceIrregularity({ repository, id: '2389', date: '2026-11-02', explanation: 'FERIADO' }), /não está mais pendente/i);
    assert.equal(writes, 0);
  });
}

test('repetir submeter após feriado já gravado confirma o resultado sem nova escrita', async () => {
  let writes = 0;
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'presence-list' }),
    getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
    getItem: async () => ({ id: '2389', '@odata.etag': '"3"', fields: {
      DATA: '2026-11-02', PRESENCA: 'AUSENTE', MOTIVACAO: 'FERIADO', IRREGULARIDADES: 'FERIADO',
    } }),
    updateItem: async () => { writes++; },
  };
  assert.deepEqual(await saveAttendanceIrregularity({ repository, id: '2389', date: '2026-11-02', explanation: 'FERIADO' }),
    { id: '2389', date: '2026-11-02', presence: 'AUSENTE' });
  assert.equal(writes, 0);
});

test('bloqueia texto vazio, coluna ausente e registro de outra data', async () => {
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'list-id' }),
    getColumns: async () => [],
    getItem: async () => ({ id: '2249', '@odata.etag': '"2"', fields: { DATA: '2026-10-13', PRESENCA: 'PENDENTE' } }),
    updateItem: async () => { throw new Error('não deve escrever'); },
  };
  await assert.rejects(saveAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12', explanation: ' ' }), /justificativa/i);
  await assert.rejects(saveAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12', explanation: 'Teste' }), /IRREGULARIDADES/);
  repository.getColumns = async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }];
  await assert.rejects(saveAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12', explanation: 'Teste' }), /data/i);
});

test('consulta justificativa gravada somente no ID e dia corretos', async () => {
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'list-id' }),
    getItem: async () => ({ id: '2249', fields: { DATA: '2026-10-12', IRREGULARIDADES: '  Compensação já registrada.  ' } }),
  };
  assert.equal(await readAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12' }), 'Compensação já registrada.');
  repository.getItem = async () => ({ id: '2249', fields: { DATA: '2026-10-12', IRREGULARIDADES: '   ' } });
  assert.equal(await readAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12' }), '');
  repository.getItem = async () => ({ id: '2249', fields: { DATA: '2026-10-13', IRREGULARIDADES: 'Motivo antigo' } });
  await assert.rejects(readAttendanceIrregularity({ repository, id: '2249', date: '2026-10-12' }), /data/i);
});

test('consulta todas as páginas da data, preservando justificativas existentes e outras datas', async () => {
  const date = '2026-12-11', pages = [];
  const item = (id, extra = {}) => ({ id, fields: { DATA: `${date}T03:00:00Z`, FORNECEDOR: ` Pessoa ${id} `,
    PRESENCA: 'PENDENTE', ...extra } });
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'attendance' }),
    getItemsPage: async (site, list, query, { cursor }) => {
      pages.push(cursor);
      assert.equal(new URLSearchParams(query).get('$filter'),
        "fields/DATA ge '2026-12-11T00:00:00Z' and fields/DATA lt '2026-12-12T00:00:00Z'");
      return cursor ? { items: [item('4', { DATA: '2026-12-10' }), item('5')], hasMore: false }
        : { items: [item('1'), item('2', { IRREGULARIDADES: 'Motivo gravado' }), item('3', { PRESENCA: 'PRESENTE' })],
          hasMore: true, nextLink: 'page-2' };
    },
  };
  assert.deepEqual(await listUnjustifiedAttendance({ repository, date }),
    [{ id: '1', name: 'PESSOA 1', date }, { id: '5', name: 'PESSOA 5', date }]);
  assert.deepEqual(pages, [undefined, 'page-2']);
});

test('gravação em lote confere pessoa, data, pendência e motivo atuais antes de usar o ETag', async () => {
  const date = '2026-12-11', writes = [];
  const fields = { DATA: date, PRESENCA: 'PENDENTE', FORNECEDOR: 'Pessoa 1' };
  let current;
  const repository = {
    resolveList: async () => ({ status: 'resolved', id: 'attendance' }),
    getColumns: async () => [{ name: 'IRREGULARIDADES', text: { allowMultipleLines: true } }],
    getItem: async () => ({ id: '1', '@odata.etag': '"9"', fields: current }),
    updateItem: async (...args) => writes.push(args),
  };
  const input = { repository, id: '1', date, explanation: 'Motivo comum', pendingSupplier: 'PESSOA 1' };
  for (const extra of [{ DATA: '2026-12-10' }, { PRESENCA: 'PRESENTE' }, { FORNECEDOR: 'Outra Pessoa' },
    { IRREGULARIDADES: 'Justificativa concorrente' }]) {
    current = { ...fields, ...extra };
    assert.deepEqual(await saveAttendanceIrregularity(input), { id: '1', date, skipped: true });
  }
  assert.deepEqual(writes, []);
  current = fields;
  assert.deepEqual(await saveAttendanceIrregularity(input), { id: '1', date });
  assert.deepEqual(writes, [['personal', 'attendance', '1', { IRREGULARIDADES: 'Motivo comum' }, { eTag: '"9"' }]]);
  current = { ...fields, IRREGULARIDADES: 'Motivo comum' };
  assert.deepEqual(await saveAttendanceIrregularity(input), { id: '1', date });
  assert.equal(writes.length, 1);
});
