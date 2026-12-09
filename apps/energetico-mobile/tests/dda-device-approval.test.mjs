import assert from 'node:assert/strict';
import test from 'node:test';
import { createDdaDeviceScheduler } from '../src/chat/dda-device-approval.js';

const quoteId = 'a'.repeat(32);
const code = 'b'.repeat(64);
const reason = 'Autorizar R$ 530,42 para Fornecedor de teste em 04/12/2026';

test('approval binds the exact quote and never sends the local prompt text', async () => {
  const events = [];
  const schedule = createDdaDeviceScheduler({
    request: (...args) => { events.push(args); return { status: 'scheduled' }; },
    approval: { sign: async payload => { events.push(payload); return { signature: 'signed' }; } },
    assertSession() {},
  });
  assert.equal((await schedule('confirm', { quoteId, reason })).status, 'scheduled');
  assert.deepEqual(events, [
    { message: 'energetico-dda-schedule:v1:' + quoteId, reason },
    ['confirm', { quoteId, signature: 'signed' }, undefined],
  ]);
});

test('desktop, local biometric failure and cancellation cannot send a confirmation', async () => {
  const request = () => assert.fail('confirmation reached the server');
  const assertSession = () => {};
  const desktop = createDdaDeviceScheduler({ request, assertSession });
  await assert.rejects(desktop('confirm', { quoteId, reason }), { status: 422 });
  const failed = createDdaDeviceScheduler({
    request, assertSession, approval: { sign: async () => { throw new Error('User cancelled'); } },
  });
  await assert.rejects(failed('confirm', { quoteId, reason }), { status: 422 });
  const controller = new AbortController();
  const aborted = createDdaDeviceScheduler({
    request, assertSession, approval: { sign: async () => { controller.abort(); return { signature: 'signed' }; } },
  });
  await assert.rejects(aborted('confirm', { quoteId, reason }, { signal: controller.signal }), { name: 'AbortError' });
});

test('enrollment signs the one-time code and sends the device public key', async () => {
  const schedule = createDdaDeviceScheduler({
    assertSession() {},
    approval: {
      publicKey: async () => ({ publicKey: 'device-key' }),
      sign: async payload => {
        assert.equal(payload.message, 'energetico-dda-enroll:v1:' + code);
        return { signature: 'proof' };
      },
    },
    request: async (operation, payload) => {
      if (operation === 'device_status') {
        assert.deepEqual(payload, { publicKey: 'device-key' });
        return { status: 'device_enrollment_available' };
      }
      assert.equal(operation, 'device_enroll');
      assert.deepEqual(payload, { code, publicKey: 'device-key', signature: 'proof' });
      return { status: 'device_authorized' };
    },
  });
  assert.equal((await schedule('device_status')).status, 'device_enrollment_available');
  assert.equal((await schedule('device_enroll', { code })).status, 'device_authorized');
});
