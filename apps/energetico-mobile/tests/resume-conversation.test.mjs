import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { resumeConversation } from '../src/chat/resume-conversation.js';

test('reconnection retries only the empty current-question command, even without a parent signal', async () => {
  const bodies = [];
  const result = await resumeConversation({ sendText: async body => {
    bodies.push(body);
    if (bodies.length === 1) throw new TypeError('Load failed');
    return { status: 'processed', messages: [] };
  } }, { retryDelay: async () => {} });
  assert.equal(result.status, 'processed');
  assert.deepEqual(bodies, [{ text: '', replyId: 'input_continue' }, { text: '', replyId: 'input_continue' }]);
});

test('ordinary resume can skip the diary evidence preflight', async () => {
  let checks = 0, resumes = 0;
  const result = await resumeConversation({
    waitForDiaryEvidence: async () => { checks++; },
    sendText: async () => { resumes++; return 'menu'; },
  }, { checkDiaryEvidence: false });
  assert.equal(result, 'menu');
  assert.equal(checks, 0);
  assert.equal(resumes, 1);
});

test('an authorization failure in the optional PDF preflight does not lock conversation recovery', async () => {
  let checks = 0, resumes = 0;
  const result = await resumeConversation({
    waitForDiaryEvidence: async () => {
      checks++;
      throw Object.assign(new Error('Não foi possível acompanhar o PDF.'), { status: 403 });
    },
    sendText: async body => {
      resumes++;
      assert.deepEqual(body, { text: '', replyId: 'input_continue' });
      return 'menu';
    },
  }, { retryDelay: async () => {} });
  assert.equal(result, 'menu');
  assert.equal(checks, 1);
  assert.equal(resumes, 1);
});

test('a completed diary check leaves a fresh window to load the current question', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let finishCheck, finishQuestion, signal;
  const recovery = resumeConversation({
    waitForDiaryEvidence: () => new Promise(resolve => { finishCheck = resolve; }),
    sendText: (_body, options) => {
      signal = options.progressSignal;
      return new Promise(resolve => { finishQuestion = resolve; });
    },
  }).catch(error => error.code);
  t.mock.timers.tick(27_600);
  finishCheck();
  await new Promise(setImmediate);
  t.mock.timers.tick(34_300);
  await new Promise(setImmediate);
  assert.equal(signal.aborted, false);
  finishQuestion('menu');
  assert.equal(await recovery, 'menu');
});

test('authentication and throttling failures do not cause automatic reconnection retries', async () => {
  for (const status of [401, 403, 429]) {
    let requests = 0;
    const error = Object.assign(new Error('synthetic refusal'), { status });
    await assert.rejects(resumeConversation({ sendText: async () => { requests++; throw error; } }), value => value === error);
    assert.equal(requests, 1);
  }
});

test('advancing PDF evidence keeps the inactivity deadline alive and is followed by one resume', async () => {
  let resumes = 0, aborted = false;
  const result = await resumeConversation({
    waitForDiaryEvidence: async ({ signal, onProgress }) => {
      for (const percent of [10, 20, 30, 40]) {
        await delay(10); onProgress({ requestId: 'pdf', stage: 'photos', percent });
      }
      aborted = signal.aborted;
    },
    sendText: async () => { resumes++; return 'restored'; },
  }, { timeoutMs: 30, maxWaitMs: 30, retryDelay: async () => {} });
  assert.equal(result, 'restored');
  assert.equal(resumes, 1);
  assert.equal(aborted, false);
});

test('unchanged evidence cannot keep a hung preflight alive forever or dispatch a flow command', async () => {
  let reads = 0, commands = 0;
  const intervals = [];
  try {
    await assert.rejects(resumeConversation({
      waitForDiaryEvidence: ({ signal, onProgress }) => {
        reads++;
        const interval = setInterval(() => onProgress({ requestId: 'pdf', stage: 'photos', percent: 10 }), 5);
        intervals.push(interval); signal.addEventListener('abort', () => clearInterval(interval), { once: true });
        return new Promise(() => {});
      },
      sendText: async () => { commands++; },
    }, { timeoutMs: 20, retryDelay: async () => {} }), error => error.code === 'RESUME_CONNECTION_FAILED');
    assert.equal(reads, 3);
    assert.equal(commands, 0);
  } finally { intervals.forEach(clearInterval); }
});

test('sign-out during backoff cancels recovery immediately and cannot start another attempt', async () => {
  const abort = new AbortController(); let started, requests = 0;
  const waiting = new Promise(resolve => { started = resolve; });
  const pending = resumeConversation({ sendText: async () => { requests++; throw new TypeError('Load failed'); } }, {
    signal: abort.signal, retryDelay: () => { started(); return new Promise(() => {}); },
  });
  await waiting; abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('regressing PDF progress cannot extend the recovery watchdog indefinitely', async () => {
  const abort = new AbortController(); let reads = 0;
  const guard = setTimeout(() => abort.abort(), 500);
  try {
    await assert.rejects(resumeConversation({
      waitForDiaryEvidence: ({ signal, onProgress }) => {
        reads++; let alternate = false;
        const interval = setInterval(() => { alternate = !alternate; onProgress({ requestId: 'pdf', stage: 'photos', percent: alternate ? 10 : 11 }); }, 5);
        signal.addEventListener('abort', () => clearInterval(interval), { once: true });
        return new Promise(() => {});
      },
      sendText: async () => { throw new Error('must not reach the form'); },
    }, { signal: abort.signal, timeoutMs: 20, retryDelay: async () => {} }), error => error.code === 'RESUME_CONNECTION_FAILED');
    assert.equal(reads, 3);
  } finally { clearTimeout(guard); }
});

test('the total inactivity cap releases recovery when the VM request never settles', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let settled = false, signal;
  const pending = resumeConversation({ sendText: (_body, options) => {
    signal = options.progressSignal; return new Promise(() => {});
  } }).then(() => { settled = true; return 'unexpected success'; }, error => { settled = true; return error.code; });
  await new Promise(setImmediate);
  t.mock.timers.tick(59_999); await new Promise(setImmediate);
  assert.equal(settled, false);
  t.mock.timers.tick(1); await new Promise(setImmediate);
  assert.equal(settled, true, 'all attempts share the sixty-second inactivity budget');
  assert.equal(await pending, 'RESUME_TIMEOUT');
  assert.equal(signal.aborted, true);
});

test('the shared inactivity cap also cancels a pending retry delay', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let backoff = false, settled = false, requests = 0;
  const pending = resumeConversation({ sendText: () => { requests++; return new Promise(() => {}); } }, {
    timeoutMs: 20, maxWaitMs: 60, retryDelay: () => { backoff = true; return new Promise(() => {}); },
  }).catch(error => { settled = true; return error.code; });
  await new Promise(setImmediate); t.mock.timers.tick(20); await new Promise(setImmediate);
  assert.equal(backoff, true);
  assert.equal(settled, false);
  t.mock.timers.tick(40); await new Promise(setImmediate);
  assert.equal(settled, true);
  assert.equal(await pending, 'RESUME_TIMEOUT');
  assert.equal(requests, 1);
});

test('a slow healthy initial menu is not abandoned and queried again after fifteen seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0, finish, settled = false;
  const pending = resumeConversation({ sendText: () => {
    requests++; return new Promise(resolve => { finish = resolve; });
  } }).then(result => { settled = true; return result; });
  await new Promise(setImmediate);
  t.mock.timers.tick(16_000); await new Promise(setImmediate);
  t.mock.timers.tick(750); await new Promise(setImmediate);
  assert.equal(requests, 1);
  finish('menu'); await new Promise(setImmediate);
  assert.equal(await pending, 'menu');
  assert.equal(settled, true);
});

test('advancing operation progress extends recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let report, finish, signal;
  const pending = resumeConversation({ sendText: (_body, options) => {
    report = options.onOperationProgress; signal = options.progressSignal;
    return new Promise(resolve => { finish = resolve; });
  } }, { timeoutMs: 15_000, onOperationProgress() {} });
  await new Promise(setImmediate);
  t.mock.timers.tick(10_000); report({ percent: 40 });
  t.mock.timers.tick(10_000); await new Promise(setImmediate);
  assert.equal(signal.aborted, false);
  report({ percent: 50 });
  t.mock.timers.tick(10_000); await new Promise(setImmediate);
  assert.equal(signal.aborted, false);
  finish('menu'); assert.equal(await pending, 'menu');
});

test('unchanged operation progress and prepared animations cannot extend a hung recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let report, signal;
  const pending = resumeConversation({ sendText: (_body, options) => {
    report = options.onOperationProgress; signal = options.progressSignal;
    return new Promise(() => {});
  } }, { onOperationProgress() {} }).catch(error => error.code);
  await new Promise(setImmediate);
  report({ percent: 40 });
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(10_000); report({ percent: 40 }); report({ percent: 33 });
    await new Promise(setImmediate);
  }
  assert.equal(await pending, 'RESUME_TIMEOUT');
  assert.equal(signal.aborted, true);
});
