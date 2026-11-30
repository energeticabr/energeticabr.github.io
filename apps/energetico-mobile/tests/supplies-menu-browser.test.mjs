import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createIsolatedViteServer } from './helpers/isolated-vite-server.mjs';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('Suprimentos remove a transferência Pix e preserva os atalhos no celular e no PC', { timeout: 120_000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const server = await createIsolatedViteServer({ root, logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: ['decimal.js', 'pdf-lib', 'pako', '@capacitor/core'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve(root, '../..')] } } });
  try {
    await server.listen();
    const url = 'http://127.0.0.1:' + server.httpServer.address().port
      + '/tests/fixtures/supplies-assets-gallery-button-browser.html?focusAssets=1';
    for (const width of [320, 390, 1365]) {
      const { stdout } = await runBrowserLayout(browser, { width, height: 850, url });
      const dom = new JSDOM(stdout);
      try {
        const measured = dom.window.document.documentElement.dataset.layout;
        assert.ok(measured, 'medições indisponíveis para ' + width);
        const layout = JSON.parse(measured);
        assert.equal(layout.overflow, false, 'menu ' + width);
        assert.equal(dom.window.document.querySelector('[data-action="open-pix-transfer"]'), null, 'atalho Pix ' + width);
        assert.equal(layout.sameRow, true, 'atalhos de imobilizados ' + width);
        assert.equal(layout.galleryInsideViewport, true, 'galeria ' + width);
        assert.equal(layout.usableTargets, true, 'alvos de toque ' + width);
        assert.equal(layout.hasDda, true, 'atalho DDA ' + width);
      } finally {
        dom.window.close();
      }
    }
  } finally {
    await server.close();
  }
});
