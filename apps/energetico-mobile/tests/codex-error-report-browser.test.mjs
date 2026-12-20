import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('a solicitação de correção fica clicável nos banners e na edição em celulares e desktop', { timeout: 120000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' });
  try {
    await server.listen();
    for (const width of [320, 390, 1280]) {
      const result = await runBrowserLayout(browser, { width, height: 844,
        url: `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/codex-error-report.html` });
      const dom = new JSDOM(result.stdout);
      try {
        const layout = JSON.parse(dom.window.document.documentElement.dataset.layout);
        assert.equal(layout.buttons.length, 2);
        assert.ok(layout.buttons.every(item => item.left >= -1 && item.right <= width + 1 && item.height >= 44), JSON.stringify(layout));
        assert.ok(layout.scrollWidth <= width + 1, JSON.stringify(layout));
        assert.equal(layout.calls, 1);
        assert.equal(layout.screen, 'Editar item de ID 653');
        assert.match(layout.status, /Correção solicitada/);
      } finally { dom.window.close(); }
    }
  } finally { await server.close(); }
});
