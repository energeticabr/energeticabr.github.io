import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('Holerite shows a readable PDF and keeps attachment navigation in a compact footer', { timeout: 120_000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const server = await createServer({ root, server: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' });
  try {
    await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/payslip-report-pdf.html`;
    for (const [width, height, safeAreaInsets] of [
      [320, 568], [844, 390, { left: 59, right: 59, top: 0, bottom: 21 }], [1365, 900],
    ]) {
      const { stdout } = await runBrowserLayout(browser, { width, height, safeAreaInsets, url });
      const { window } = new JSDOM(stdout);
      try {
        const state = JSON.parse(window.document.documentElement.dataset.layout);
        const diagnostic = JSON.stringify({ width, height, state });
        assert.equal(state.error, undefined, diagnostic);
        assert.ok(state.widthRatio >= .95 && state.widthRatio <= 1, diagnostic);
        assert.ok(state.readingAreaRatio >= .60, diagnostic);
        for (const field of ['fitsScreen', 'scrolls', 'singleFooterRow', 'initialNavigation', 'finalNavigation', 'returnedToTop', 'returnedFocus']) {
          assert.equal(state[field], true, `${field}: ${diagnostic}`);
        }
        assert.deepEqual(state.exported, ['modelo.pdf'], diagnostic);
      } finally {
        window.close();
      }
    }
  } finally {
    await server.close();
  }
});
