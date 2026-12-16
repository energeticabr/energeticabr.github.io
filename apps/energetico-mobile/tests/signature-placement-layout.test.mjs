import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withAttachmentBrowser } from './helpers/attachment-browser-driver.mjs';
import { createIsolatedViteServer } from './helpers/isolated-vite-server.mjs';

const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));

test('posicionamento exibe uma página A4 inteira e ajusta a escala ao redimensionar', { timeout: 90000 }, async t => {
  if (!browser) return t.skip('Chrome indisponível');
  const server = await createIsolatedViteServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/tests/fixtures/signature-placement-layout.html';

  await withAttachmentBrowser(browser, { width: 800, height: 1100 }, async ({ navigate, wait, evaluate, tap, command }) => {
    await navigate(url);
    await wait("document.querySelector('.signature-placement-pdf[data-rendered-pages]')");
    for (const [width, height] of [[800, 1100], [800, 870], [320, 740], [390, 844], [844, 390], [1100, 800], [1365, 768]]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height, mobile: width < 600, deviceScaleFactor: 2 });
      const layout = await evaluate(`(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const dialog = bounds('.signature-placement-dialog');
        const viewport = document.querySelector('.signature-placement-viewport');
        const view = viewport.getBoundingClientRect();
        const padding = getComputedStyle(viewport);
        const contentWidth = viewport.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
        const contentHeight = viewport.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
        const page = bounds('.signature-placement-canvas');
        const actions = bounds('.signature-placement-actions');
        const marker = bounds('.signature-placement-marker');
        return { dialog: dialog.height, pageWidth: page.width, ratio: page.width / page.height,
          maxWidth: Math.min(contentWidth, contentHeight * 595.28 / 841.89),
          fit: page.top >= view.top && page.bottom <= view.bottom && page.left >= view.left && page.right <= view.right,
          controlsFit: actions.top >= view.bottom && actions.bottom <= innerHeight && actions.left >= 0 && actions.right <= innerWidth,
          markerFit: marker.top >= page.top && marker.bottom <= page.bottom && marker.left >= page.left && marker.right <= page.right,
          scroll: viewport.scrollHeight - viewport.clientHeight };
      })()`);
      const description = width + 'x' + height + ' ' + JSON.stringify(layout);
      assert.equal(layout.fit && layout.controlsFit && layout.markerFit, true, description);
      assert.ok(layout.scroll <= 1, description);
      assert.ok(Math.abs(layout.ratio - 595.28 / 841.89) < 0.002, description);
      assert.ok(Math.abs(layout.pageWidth - layout.maxWidth) <= 2, description);
      if (width === 800) assert.ok(layout.dialog >= height - 24, description);
    }

    await tap('.signature-placement-canvas');
    await tap('[data-action="signature-placement-confirm"]');
    const point = await evaluate('window.placedSignature');
    assert.equal(point.page, 1);
    assert.ok(Math.abs(point.x - 0.5) < 0.01 && Math.abs(point.y - 0.5) < 0.01, JSON.stringify(point));

    await navigate(url + '?multipage');
    await wait("document.querySelector('.signature-placement-pdf[data-rendered-pages=\"2\"]')");
    await evaluate("document.querySelector('.signature-placement-viewport').scrollTop = 10000");
    const second = await evaluate(`(() => {
      const view = document.querySelector('.signature-placement-viewport').getBoundingClientRect();
      const page = document.querySelector('[data-page-number="2"] canvas').getBoundingClientRect();
      return { fits: page.top >= view.top && page.bottom <= view.bottom, ratio: page.width / page.height };
    })()`);
    assert.equal(second.fits, true, JSON.stringify(second));
    assert.ok(Math.abs(second.ratio - 841.89 / 595.28) < 0.002, JSON.stringify(second));
    await tap('[data-page-number="2"] canvas');
    await tap('[data-action="signature-placement-confirm"]');
    assert.equal(await evaluate('window.placedSignature.page'), 2);
  });
});
