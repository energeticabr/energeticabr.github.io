import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('opens paginated assistant table images with column borders and zoom on a phone', { timeout: 90_000 }, async t => {
  const browser = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(candidate => candidate && existsSync(candidate));
  if (!browser) return t.skip('Chrome unavailable');
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'silent',
  });
  try {
    await server.listen();
    const port = server.httpServer.address().port;
    const { stdout } = await runBrowserLayout(browser, {
      width: 390, height: 844, mobile: true, url: `http://127.0.0.1:${port}/tests/fixtures/assistant-table.html`,
    });
    const dom = new JSDOM(stdout);
    const result = JSON.parse(dom.window.document.documentElement.dataset.layout);
    dom.window.close();
    assert.equal(result.error, undefined);
    assert.equal(result.prompt, 'Monte uma tabela indicando todos os pagamentos que fiz para Alfa');
    assert.equal(result.records, 37);
    assert.equal(result.supplier, 'Empresa Alfa | Obras');
    assert.ok(result.pages > 1);
    assert.deepEqual(result.notes, ['Encontrei 37 registros.', 'Valores em reais.']);
    assert.deepEqual(result.columnBorder, [115, 148, 154, 255]);
    assert.notDeepEqual(result.rowBackground, result.columnBorder);
    assert.ok(result.open && result.download && result.zoom && result.closed);
  } finally {
    await server.close();
  }
});
