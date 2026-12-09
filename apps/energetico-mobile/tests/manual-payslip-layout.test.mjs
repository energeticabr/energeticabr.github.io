import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createIsolatedViteServer } from './helpers/isolated-vite-server.mjs';
import { JSDOM } from 'jsdom';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('valor do item manual fica legível no holerite, inclusive com pouca altura', { timeout: 120_000 }, async t => {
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
  const url = `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/manual-payslip-layout.html`;
  for (const [width, height] of [[844, 220], [320, 560], [390, 650], [1365, 768]]) {
    const { stdout, screenshot } = await runBrowserLayout(browser, {
      width, height, url: `${url}?presentation=${width >= height ? 'report' : 'gallery'}`,
      captureScreenshot: Boolean(process.env.MANUAL_PAYSLIP_SCREENSHOT_PREFIX),
    });
    const dom = new JSDOM(stdout);
    try {
      const layout = JSON.parse(dom.window.document.documentElement.dataset.layout);
      assert.ok(!layout.error, layout.error);
      assert.equal(layout.measurements.length, 2, 'item sugerido e item acrescentado');
      for (const field of layout.measurements) {
        assert.ok(field.width >= 120 && field.height >= 44 && field.fontSize >= 16 && field.withinRow,
          `Campo de valor ilegível em ${width}×${height}: ${JSON.stringify(field)}`);
      }
      assert.equal(layout.value, '12345.67');
      assert.ok(layout.focused && layout.visible, `Valor focado e visível em ${width}×${height}`);
      assert.equal(layout.inputMode, 'decimal');
      const target = layout.includeTarget;
      assert.ok(target?.width >= 44 && target.height >= 44 && layout.canSelectItem,
        'a caixa de seleção tem uma área de toque e funciona independentemente do campo de valor');
      assert.match(layout.total, /12\.345,67/);
      if (screenshot) writeFileSync(`${process.env.MANUAL_PAYSLIP_SCREENSHOT_PREFIX}-${width}.png`, screenshot);
    } finally { dom.window.close(); }
  }
});
