import test from 'node:test';
import assert from 'node:assert/strict';
import { createRhidInconsistencyValidations } from '../src/chat/rhid-inconsistency-validations.js';

const key = 'a'.repeat(64);
const validation = { key, date: '2026-12-14', name: 'Pessoa de teste' };

test('the RHID validation store uses the indexed month and reads back an already saved key on retry', async () => {
  const signal = new AbortController().signal;
  const stored = [];
  const repository = {
    async resolveList(site, aliases, options) {
      assert.equal(site, 'personal');
      assert.deepEqual(aliases, ['RHID INCONSISTENCIAS VALIDADAS']);
      assert.equal(options.signal, signal);
      return { id: 'validations-id', status: 'resolved' };
    },
    async getItems(site, id, query, options) {
      assert.equal(site, 'personal');
      assert.equal(id, 'validations-id');
      assert.equal(options.signal, signal);
      if (query.includes('fields/COMPETENCIA')) {
        assert.match(query, /fields\/COMPETENCIA eq '2026-12'/);
        return stored;
      }
      assert.ok(query.includes(`fields/CHAVE eq '${key}'`));
      return stored;
    },
    async createItem(site, id, fields, options) {
      assert.equal(site, 'personal');
      assert.equal(id, 'validations-id');
      assert.equal(options.signal, signal);
      assert.deepEqual(fields, { Title: '2026-12-14 · Pessoa de teste', COMPETENCIA: '2026-12', CHAVE: key });
      if (stored.length) throw new Error('Duplicate key');
      stored.push({ fields });
      return { id: '1' };
    },
  };
  const store = createRhidInconsistencyValidations({ repository });
  assert.deepEqual(await store.loadMonth('2026-12', { signal }), new Set());
  await store.save(validation, { signal });
  await store.save(validation, { signal });
  assert.equal(stored.length, 1);
  assert.deepEqual(await store.loadMonth('2026-12', { signal }), new Set([key]));

  repository.createItem = async () => { throw new Error('Access denied'); };
  stored.length = 0;
  await assert.rejects(store.save(validation, { signal }), /Access denied/);
});
