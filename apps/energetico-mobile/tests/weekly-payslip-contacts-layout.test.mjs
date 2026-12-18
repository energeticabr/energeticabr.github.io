import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createIsolatedViteServer } from './helpers/isolated-vite-server.mjs';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('contatos do holerite cabem junto aos documentos em celular e PC', { timeout: 120_000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome/Edge indisponível');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dependencies = ['decimal.js', '@capacitor/screen-orientation', '@capacitor/core'];
  const server = await createIsolatedViteServer({
    root, logLevel: 'error',
    resolve: { alias: Object.fromEntries(dependencies.map(id => [id, fileURLToPath(import.meta.resolve(id))])) },
    optimizeDeps: { noDiscovery: true },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, fs: { allow: [fileURLToPath(new URL('../../..', import.meta.url))] } },
  });
  t.after(() => server.close());
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/weekly-payslip-contacts-layout.html`;
  for (const [width, height] of [[320, 740], [390, 844], [1365, 900]]) {
    const { stdout, screenshot } = await runBrowserLayout(browser, {
      width, height, url, captureScreenshot: Boolean(process.env.WEEKLY_CONTACTS_SCREENSHOT_PREFIX),
    });
    const dom = new JSDOM(stdout);
    try {
      const layout = JSON.parse(dom.window.document.documentElement.dataset.layout);
      assert.equal(layout.length, 2);
      if (screenshot) writeFileSync(`${process.env.WEEKLY_CONTACTS_SCREENSHOT_PREFIX}-${width}.png`, screenshot);
      for (const card of layout) assert.deepEqual(card, { compact: true, fits: true, separate: true, ordered: true, rubrics: true },
        `${width}px: ${JSON.stringify(card)}`);
    } finally { dom.window.close(); }
  }
});
