import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

test('Codex workspace fits mobile and desktop with a usable conversation menu and credit display', { timeout: 120000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' });
  try {
    await server.listen();
    for (const width of [320, 390, 1280]) {
      const result = await runBrowserLayout(browser, { width, height: 844,
        url: `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/codex-workspace.html`,
        captureScreenshot: Boolean(process.env.CODEX_CAPTURE_DIR) });
      const dom = new JSDOM(result.stdout);
      try {
        const layout = JSON.parse(dom.window.document.documentElement.dataset.layout);
        assert.ok(layout.controls.every(item => item.left >= -1 && item.right <= width + 1
          && item.top >= -1 && item.bottom <= 845), JSON.stringify(layout));
        assert.ok(layout.scrollWidth <= layout.paneWidth + 1, JSON.stringify(layout));
        assert.ok(layout.activityScrollWidth <= layout.activity.width + 1, JSON.stringify(layout));
        assert.ok(layout.activity.left >= -1 && layout.activity.right <= width + 1, JSON.stringify(layout));
        assert.ok(layout.sidebar.left >= -1 && layout.sidebar.right <= width + 1);
        assert.match(layout.credit, /41,80/);
        assert.equal(layout.hasChat, true);
        assert.equal(layout.photosDecoded, true);
        assert.equal(layout.viewerOpen, true);
        assert.equal(layout.viewerClosed, true);
        assert.ok(layout.viewer.width <= width + 1 && layout.viewer.height <= 845);
        if (process.env.CODEX_CAPTURE_DIR) {
          mkdirSync(process.env.CODEX_CAPTURE_DIR, { recursive: true });
          writeFileSync(`${process.env.CODEX_CAPTURE_DIR}/codex-${width}.png`, result.screenshot);
        }
      } finally { dom.window.close(); }
    }
  } finally { await server.close(); }
});
