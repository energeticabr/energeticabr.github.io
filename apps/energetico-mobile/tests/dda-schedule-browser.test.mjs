import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createIsolatedViteServer } from './helpers/isolated-vite-server.mjs';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('DDA gallery and report fit the date, review and green success on narrow and desktop screens', { timeout: 120_000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const server = await createIsolatedViteServer({ root, logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: ['decimal.js', 'pdf-lib', 'pako', '@capacitor/core'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve(root, '../..')] } } });
  try {
    await server.listen();
    for (const [width, height] of [[320, 740], [390, 844], [1365, 900]]) {
      for (const fixture of ['dda-card-preview.html?schedule=1', 'dda-report.html?report=1&standalone=1&schedule=1']) {
        const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/tests/fixtures/' + fixture;
        const { stdout } = await runBrowserLayout(browser, { width, height, url });
        const dom = new JSDOM(stdout);
        try {
          const measured = dom.window.document.documentElement.dataset.layout;
          assert.ok(measured, 'missing browser measurements for ' + fixture);
          assert.deepEqual(JSON.parse(measured), {
            buttonFits: true, dateFits: true, dateFocused: true, reviewFits: true,
            reviewText: true, confirmationVisible: true,
            successColor: 'rgb(32, 92, 65)', successBackground: 'rgb(234, 248, 239)',
            finishGreen: true, closed: true,
          }, fixture + ' viewport ' + width);
        } finally {
          dom.window.close();
        }
      }
    }
  } finally {
    await server.close();
  }
});

test('the AGENDADO card and its cancellation popup fit narrow and wide reports', { timeout: 120_000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const server = await createIsolatedViteServer({ root, logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: ['decimal.js', 'pdf-lib', 'pako', '@capacitor/core'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve(root, '../..')] } } });
  try {
    await server.listen();
    const url = 'http://127.0.0.1:' + server.httpServer.address().port +
      '/tests/fixtures/dda-report.html?report=1&standalone=1&cancel-schedule=1';
    for (const [width, height] of [[320, 740], [390, 844], [1280, 589]]) {
      const { stdout } = await runBrowserLayout(browser, { width, height, url });
      const dom = new JSDOM(stdout);
      try {
        const measured = dom.window.document.documentElement.dataset.layout;
        assert.ok(measured, 'missing popup measurements at ' + width);
        assert.deepEqual(JSON.parse(measured), {
          cardFits: true, green: true, popupFits: true, backFocused: true,
          confirmed: true, closed: true, openStatus: true,
        }, 'viewport ' + width);
      } finally {
        dom.window.close();
      }
    }
  } finally {
    await server.close();
  }
});
